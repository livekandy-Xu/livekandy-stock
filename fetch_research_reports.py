#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""研报跟踪抓取脚本（fetch_research_reports.py）

从 NeoData 拉取「机构评级目标价共识 + 单篇券商研报」，解析 评级 / 目标价 / 估值方法 / 风险点，
归季（toPeriod）、机构归一化、置信度评级，原子写回 js/research_reports.js（保留其它 symbol）。

关键事实（实测校准）：
- NeoData 返回的 docData 没有显式 institution 字段，且按机构名查询并不会过滤文档
  （同一只股票的 11 家机构查询返回完全一致的 doc 池）。本脚本遵循架构锁定策略：
  对每只股票 × 每家 11 家默认机构分别查询，把该次返回的 docList 全部归属为该机构，
  按 docId 全局去重（首归机构认领）。
- 同时做【内容 / docId 前缀】机构识别覆盖：如 docId 前缀 "HB-COMPANY-RESEARCH" → 高盛；
  正文/标题命中券商关键词 → 归到对应机构。其余无法识别的文档归属到查询机构，并标记
  confidence="low"（前端以 ".rt-low-conf" 角标提示「机构归属不确定」）。绝不编造机构或数字。
- 共识层（apiRecall）只取一次（各机构查询都返回相同共识文本），type 实测为 "市场观点"，
  其 content 含「综合目标价 / 上涨空间 / 机构评级按月分布」。解析失败一律置 null，不编造。

仅使用标准库：subprocess / json / re / os / sys / datetime / argparse / concurrent.futures。
鉴权完全复用 NeoData 技能 query.py（自带 token 缓存 12h）。
"""

import argparse
import datetime
import json
import os
import re
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor

# 去代理：本机 HTTP_PROXY/HTTPS_PROXY=127.0.0.1:7897 会让出站请求全部失败
os.environ.pop("HTTP_PROXY", None)
os.environ.pop("HTTPS_PROXY", None)

HERE = os.path.dirname(os.path.abspath(__file__))
QUERY_PY = r"C:\Users\honor\.workbuddy\skills\neodata-financial-search\scripts\query.py"
PY = sys.executable

# 11 家默认关注机构：(归一化显示名, 查询用全称)
DEFAULT_INSTITUTIONS = [
    ("中信", "中信证券"),
    ("中金", "中金公司"),
    ("华泰", "华泰证券"),
    ("国泰君安", "国泰君安证券"),
    ("招商", "招商证券"),
    ("国盛", "国盛证券"),
    ("天风", "天风证券"),
    ("高盛", "高盛"),
    ("大摩", "摩根士丹利"),
    ("小摩", "摩根大通"),
    ("瑞银", "瑞银证券"),
]

# 归一化机构名 -> 正则（命中正文/标题即归属该机构）
INST_KEYWORDS = {
    "中信": r"中信(?!建投)(证券)?",
    "中金": r"中金(公司|证券)?",
    "华泰": r"华泰(证券)?",
    "国泰君安": r"国泰君安(证券)?",
    "招商": r"招商证券",
    "国盛": r"国盛证券",
    "天风": r"天风证券",
    "高盛": r"高盛",
    "大摩": r"摩根士丹利|大摩|\bMS\b",
    "小摩": r"摩根大通|小摩",
    "瑞银": r"瑞银(证券)?",
}

# 评级归一化（与前端 RATING_ORD 对应）
RATING_RE = re.compile(r"买入|增持|中性|减持|卖出|推荐|强推|重点推荐|谨慎推荐|中性评级|观望", re.IGNORECASE)


# --------------------------------------------------------------------------- #
# 基础工具
# --------------------------------------------------------------------------- #
def parse_publish_time(raw):
    """将 NeoData 的 publishTime 统一解析为 datetime。兼容三种格式：
    - Unix 秒/毫秒时间戳（int 或字符串）
    - 8 位整数 YYYYMMDD（如 20260529）
    - 日期字符串 YYYY-MM-DD / YYYY/MM/DD（可带时分秒）
    解析失败返回 None。

    历史坑：NeoData 曾返回 Unix 秒级时间戳，后改为 YYYYMMDD 整数；
    旧代码用 int(publishTime) 直接 fromtimestamp()，会把 20260529 误算成
    公元 1970 年，导致全部研报被 '无效时间' 过滤丢弃、抓取结果为 0。
    """
    if raw is None:
        return None
    try:
        s = str(raw).strip()
    except Exception:
        return None
    if not s:
        return None
    # 1) 日期字符串 YYYY-MM-DD[ HH:MM[:SS]]
    m = re.match(r"^(\d{4})[-/](\d{1,2})[-/](\d{1,2})", s)
    if m:
        try:
            return datetime.datetime(int(m.group(1)), int(m.group(2)), int(m.group(3)))
        except Exception:
            return None
    # 2) 8 位整数 YYYYMMDD
    if re.fullmatch(r"\d{8}", s):
        try:
            return datetime.datetime.strptime(s, "%Y%m%d")
        except Exception:
            return None
    # 3) 纯数字：Unix 时间戳（秒，或毫秒）
    try:
        n = int(s)
    except Exception:
        return None
    if n <= 0:
        return None
    if n > 1e12:          # 毫秒
        n = n / 1000.0
    if n < 1e9:           # 非合理时间戳（如 YYYYMMDD 若漏判）直接放弃
        return None
    try:
        return datetime.datetime.fromtimestamp(n)
    except Exception:
        return None


def to_period(publish_time):
    """publishTime -> 'YYQn'（如 2026-04 -> '26Q2'）。失败返回 None。"""
    dt = parse_publish_time(publish_time)
    if dt is None:
        return None
    q = (dt.month - 1) // 3 + 1
    return "%dQ%d" % (dt.year % 100, q)


def ym_to_period(ym):
    """'202607' -> '26Q3'。"""
    try:
        y = int(ym[:4])
        m = int(ym[4:6])
    except Exception:
        return None
    q = (m - 1) // 3 + 1
    return "%dQ%d" % (y % 100, q)


def norm_rating(raw):
    """原始评级文本 -> (归一化枚举, 序数)。"""
    if not raw:
        return ("中性", 3)
    s = raw
    if re.search(r"买入|buy|强推|strong\s*buy|推荐|重点推荐|谨慎推荐", s, re.IGNORECASE):
        return ("买入", 5)
    if re.search(r"增持|overweight|add|加配|上调", s, re.IGNORECASE):
        return ("增持", 4)
    if re.search(r"中性|hold|neutral|持有|equal[\s.]*weight|观望", s, re.IGNORECASE):
        return ("中性", 3)
    if re.search(r"减持|underweight|reduce", s, re.IGNORECASE):
        return ("减持", 2)
    if re.search(r"卖出|sell|strong\s*sell", s, re.IGNORECASE):
        return ("卖出", 1)
    return ("中性", 3)


def detect_institution(doc):
    """内容 / docId 前缀识别机构；返回归一化机构名或 None。"""
    doc_id = doc.get("docId", "") or ""
    title = doc.get("title", "") or ""
    content = doc.get("content", "") or ""
    text = title + "\n" + content
    # 1) docId 前缀（高盛内部研报）
    if doc_id.startswith("HB-COMPANY-RESEARCH"):
        return "高盛"
    # 2) 券商关键词命中
    hits = []
    for inst, pat in INST_KEYWORDS.items():
        if re.search(pat, text):
            hits.append(inst)
    if len(hits) == 1:
        return hits[0]
    if len(hits) > 1:
        # 多个命中：优先取在文本中更靠前出现的
        best = None
        best_pos = 10 ** 9
        for inst in hits:
            m = re.search(INST_KEYWORDS[inst], text)
            if m and m.start() < best_pos:
                best_pos = m.start()
                best = inst
        return best
    return None


# --------------------------------------------------------------------------- #
# T6 研报类型识别 / 标题归一 / 去重
# --------------------------------------------------------------------------- #
# 保留的研报类型（命中其一即归类）
REPORT_TYPE_POSITIVE = {
    "季报点评": r"季报|一季报|中报|半年报|三季报|业绩点评|业绩预告点评|财报点评",
    "年报点评": r"年报点评|年报",
    "深度报告": r"深度报告|深度研究|深度点评|深度跟踪",
    "首次覆盖": r"首次覆盖|初次覆盖|首次评级|覆盖报告",
    "盈利预测": r"盈利预测",
    "跟踪点评": r"跟踪报告|跟踪点评|事项点评|事件点评|动态跟踪",
}
# 剔除的噪音类型（日报/晨报/周报/快评/资讯等）
REPORT_TYPE_DROP = [
    r"日报", r"晨报", r"早报", r"午评", r"收评", r"周报", r"月报",
    r"快评", r"事件快评", r"资讯", r"会议纪要", r"行业周报", r"策略周报", r"每日", r"速递",
]


def detect_report_type(title):
    """按标题识别研报类型。命中剔除类返回 None（调用方剔除）；否则返回类型名或 '其它'。"""
    if not title:
        return None
    for pat in REPORT_TYPE_DROP:
        if re.search(pat, title):
            return None
    for typ, pat in REPORT_TYPE_POSITIVE.items():
        if re.search(pat, title):
            return typ
    return "其它"


def normalize_title(title):
    """标题归一：去括号内容、去冒号后副标题、去空白与标点，转小写。用于去重合并。"""
    if not title:
        return ""
    t = title
    t = re.sub(r"[\(（].*?[\)）]", "", t)   # 去半角/全角括号内容（含混用）
    t = re.sub(r"[：:].*$", "", t)
    t = re.sub(r"\s+", "", t)
    t = re.sub(r"[^\w一-鿿]", "", t)
    return t.lower()


def _report_completeness(r):
    """评估研报字段完整度（用于去重时取更完整者）。"""
    score = 0
    if r.get("rating"):
        score += 2
    tp = r.get("targetPrice") or {}
    if tp.get("value") is not None:
        score += 2
    cv = r.get("coreView") or {}
    if cv.get("text"):
        score += 2
    score += min(len(r.get("riskPoints") or []), 5)
    if r.get("valuationMethod"):
        score += 1
    if r.get("source", {}).get("rawText"):
        score += 1
    return score


def _more_complete(a, b):
    """返回 a/b 中字段更完整的那份。"""
    return a if _report_completeness(a) >= _report_completeness(b) else b


def _dedup_secondary_key(r):
    """规范次级去重键：`机构|发布日|类型|归一标题`。

    去重主键永远是 source.docId（权威）；本函数产出的是**次级键**，
    仅用于「无 docId 兜底」与「同篇合并」两个场景。

    历史上该键在 build_report / enrich_report_type / dedup_reports 三处各写一遍，
    且混用了 period（财报覆盖期，如 "26Q1"）与 publishTime（实际发布日），
    导致同一篇研报在不同代码路径下「是否算重复」结论不一致。此函数为唯一定义处。
    """
    r = r or {}
    src = r.get("source") or {}
    return "|".join([
        r.get("institution") or "",
        src.get("publishTime") or "",
        r.get("reportType") or "",
        normalize_title(src.get("title", "")),
    ])


def dedup_reports(reports):
    """研报去重（T6）：
    1) 主键 docId 唯一（无 docId 时用次级键兜底）；
    2) 次级键 = 机构|发布日(publishTime)|类型(reportType)|归一标题 合并为一条，
       取字段更完整者。

    两阶段与 build_report 存储的 `dedupKey` 共用 `_dedup_secondary_key()`，
    保证存储键与实际合并粒度语义完全一致。
    """
    if not reports:
        return []
    # 1) docId 唯一（缺 docId 用规范次级键兜底）
    by_doc = {}
    for r in reports:
        src = r.get("source") or {}
        did = src.get("docId")
        if not did:
            key = _dedup_secondary_key(r)
            by_doc[key] = _more_complete(by_doc.get(key, r), r) if key in by_doc else r
            continue
        by_doc[did] = _more_complete(by_doc.get(did, r), r) if did in by_doc else r
    # 2) 规范次级键合并：机构|发布日|类型|归一标题
    merged = {}
    for r in by_doc.values():
        key = _dedup_secondary_key(r)
        merged[key] = _more_complete(merged.get(key, r), r) if key in merged else r
    return list(merged.values())


def probe_fulltext(doc_id, content):
    """粗判 textKind：基于已抓正文长度（长正文→fulltext，否则 summary）。
    真实全文探测需有效 NeoData token 调接口；当前默认按正文长度判定，缺失→summary。
    """
    if content and len(content) > 2000:
        return "fulltext"
    return "summary"


def reparse_report(r):
    """离线重解析：基于现有 report.source.rawText 重新提取评级/目标价/估值方法/风险点/核心观点。

    保留 id/institution/period/source 等身份字段，仅更新解析派生字段。
    用于修复解析器 bug 后不必重抓 NeoData（避免 token/网络依赖）。
    """
    if not r:
        return r
    src = r.get("source") or {}
    content = src.get("rawText") or ""
    title = src.get("title") or ""
    if not content:
        return r
    symbol = (r.get("id") or "").split("_")[0]

    rating_raw = parse_rating(content)
    rating, _ord = norm_rating(rating_raw) if rating_raw else (None, 3)
    tp_info = parse_target_price(content)
    vm = parse_valuation_method(content)
    risks = parse_risk_points(content)
    core_view = parse_core_view(content)

    if tp_info is None:
        tp_value = None
        tp_currency = "HK$" if symbol.endswith(".HK") else "¥"
        tp_conf = "low"
        tp_raw = None
    else:
        tp_value = tp_info["value"]
        tp_currency = {"CNY": "¥", "HKD": "HK$", "USD": "$"}.get(tp_info["currency"], "¥")
        tp_conf = "high"
        tp_raw = tp_info.get("raw")

    has_rating = bool(rating_raw)
    has_target = tp_value is not None
    has_src = bool(src.get("docId") and src.get("publishTime"))
    if has_rating and has_target and has_src:
        field_conf = "high"
    elif has_rating and (has_target or has_src):
        field_conf = "mid"
    else:
        field_conf = "low"

    report_type = detect_report_type(title)
    r["rating"] = rating
    r["ratingRaw"] = rating_raw
    r["targetPrice"] = {"value": tp_value, "currency": tp_currency, "confidence": tp_conf, "raw": tp_raw}
    r["valuationMethod"] = vm
    r["riskPoints"] = risks if risks else []
    r["coreView"] = core_view
    r["reportType"] = report_type
    r["dedupKey"] = _dedup_secondary_key(r)
    r["textKind"] = probe_fulltext(src.get("docId"), content)
    # 机构归属置信度没有单独持久化，重解析后以字段置信度为准（不再混合已不存在的 attr_conf）
    r["confidence"] = field_conf
    return r


def enrich_report_type(r):
    """为既有可能缺 reportType/dedupKey/textKind 的研报补算（供 --reprocess 使用）。"""
    if not r:
        return r
    src = r.get("source") or {}
    if not r.get("reportType"):
        r["reportType"] = detect_report_type(src.get("title", ""))
    # 无条件刷新为规范次级键：机构|发布日|类型|归一标题（与 dedup_reports 同源）
    # 旧三段键（机构|期|归一标题）在此被覆盖，确保存量研报 --reprocess 后键格式统一。
    r["dedupKey"] = _dedup_secondary_key(r)
    if not r.get("textKind"):
        r["textKind"] = probe_fulltext(r.get("dedupKey"), src.get("rawText") or "")
    return r


# --------------------------------------------------------------------------- #
# 单篇研报解析
# --------------------------------------------------------------------------- #
KNOWN_RATING = r"(买入|增持|中性|减持|卖出|推荐|强推|重点推荐|谨慎推荐)"


def parse_rating(content):
    """仅匹配已知评级关键词，避免吞入长文本。返回原始评级词或 None。"""
    if not content:
        return None
    m = re.search(r'维持[“"\'’]?' + KNOWN_RATING + r'[”"\'’]?\s*评级', content)
    if not m:
        m = re.search(r'评级[为是:：]+\s*[“"\'’]?' + KNOWN_RATING + r'[”"\'’]?', content)
    if not m:
        m = re.search(r'[“"\'’]' + KNOWN_RATING + r'[”"\'’]\s*评级', content)
    if not m:
        m = re.search(KNOWN_RATING + r'\s*评级', content)
    if not m:
        if re.search(r'重点推荐|强推', content):
            return "推荐"
        return None
    return m.group(1)


def parse_target_price(content):
    """解析单篇研报正文中的目标价（K2 增强）。

    覆盖写法（中英文，单位可前置/后置/省略）：
      目标价 / 目标价格 / 目标价位 / 合理价值 / 合理价格 / 合理价值为 /
      12个月目标价 / 12 个月目标价格 / 12-month price target / 12-month target price
    单位：人民币/元/RMB/CNY（A 股）· 港元/港币/HKD/$（港股）· 美元/USD
    多目标价：优先取「合理价值/综合目标价」语义数字；否则取首个出现数字；
    区间（如 120-150 元）取中值。
    返回 {value:float, currency:"CNY"|"HKD"|"USD", confidence:"high"|"mid"|"low", raw:匹配串}；
    解析失败一律返回 None（绝不编造数字/币种）。
    """
    if not content:
        return None

    # 标签后接：「为/是/：」可选 + 英文 of 可选 + 连接词 + 数字(+可选区间) + 后置单位
    cand_re = re.compile(
        r"(?P<label>"
        r"(?:(?:12\s*个月|12-month)\s*)?(?:目标价格?|目标价位|合理价值|合理价格为|合理价格)"
        r"|12-month\s+(?:price\s+target|target\s+price)"
        r")"
        r"(?P<mid>\s*[为是:：]?\s*(?:of\s+)?.{0,30}?)"
        r"(?P<n1>\d+(?:\.\d+)?)"
        r"(?:\s*[-~—to]\s*(?P<n2>\d+(?:\.\d+)?))?"
        r"(?P<tail>\s*[元股港元港币美元/RMBCNYHKD$ ]{0,10})",
        re.IGNORECASE | re.DOTALL)

    prefer_re = re.compile(r"合理价值|合理价格为|合理价格|综合目标价")

    def detect_currency(text):
        if re.search(r"人民币|RMB|CNY|元", text):
            return "CNY"
        if re.search(r"港元|港币|HKD", text):
            return "HKD"
        if "$" in text:
            return "HKD"  # 港股 $/港元
        if re.search(r"美元|USD", text):
            return "USD"
        return None

    candidates = []
    for m in cand_re.finditer(content):
        n1 = float(m.group("n1"))
        n2 = m.group("n2")
        value = (n1 + float(n2)) / 2.0 if n2 is not None else n1
        window = (m.group("mid") or "") + (m.group("tail") or "")
        currency = detect_currency(window)
        prefer = bool(prefer_re.search(m.group("label")))
        candidates.append({
            "value": value,
            "currency": currency,  # 无单位时为 None（上层按 symbol 回退）
            "prefer": prefer,
            "has_range": n2 is not None,  # 区间（如 120-150）→ 中值，标记歧义
            "raw": m.group(0).strip(),
        })

    if not candidates:
        return None

    # 优先「合理价值/综合目标价」语义；否则取首个出现数字
    pref = [c for c in candidates if c["prefer"]]
    chosen = pref[0] if pref else candidates[0]

    cur = chosen["currency"] or "CNY"  # 无单位回退 CNY（A 股为主）
    raw = chosen["raw"] or ""
    # confidence：区间或多目标价（歧义）取 mid；单值取 high；解析失败在外层返回 None
    confidence = "mid" if (chosen["has_range"] or len(candidates) > 1) else "high"
    return {
        "value": round(chosen["value"], 2),
        "currency": cur,
        "confidence": confidence,
        "raw": raw,
    }


def _truncate_raw(content, limit=6000):
    """K1：原研报正文存档，截断到 limit 字（取前 limit 字，超长追加 …[截断]）。

    无正文返回 None（绝不编造占位文本）。
    """
    if not content:
        return None
    if len(content) <= limit:
        return content
    return content[:limit] + "…[截断]"


def parse_valuation_method(content):
    if not content:
        return None
    methods = []
    if re.search(r'贴现现金流|DCF|现金流折现', content):
        methods.append("DCF（现金流折现）")
    if re.search(r'FCFF', content):
        methods.append("FCFF")
    if re.search(r'(\d+(?:\.\d+)?)\s*倍\s*PE', content) or re.search(r'PE\s*(分别为|估值|相对)', content) or re.search(r'PE估值|相对估值', content):
        methods.append("PE相对估值")
    if re.search(r'PB|市净率', content):
        methods.append("PB估值")
    if not methods:
        return None
    return "、".join(methods)


def parse_risk_points(content):
    if not content:
        return None
    # 风险段落终止符：空行、常见后续章节标题、表格/研报标题、附录、页脚、另一篇研报标题
    stop = r'(?:\n\s*\n|目标价格|估值方法|盈利预测|投资观点|我们认为|投资建议|核心观点|相关研究|《[^》]{3,}》|##|附录|单位/|footer|敬请关注|数据来源：)'
    m = re.search(r'风险提示[：:]\s*(.+?)(?=' + stop + r'|\Z)', content, re.DOTALL)
    if not m:
        m = re.search(r'下行风险[：:]\s*(.+?)(?=' + stop + r'|\Z)', content, re.DOTALL)
    if not m:
        m = re.search(r'风险[：:]\s*(.+?)(?=' + stop + r'|\Z)', content, re.DOTALL)
    if not m:
        return None
    seg = m.group(1)[:300]
    parts = re.split(r'[；;、\n]', seg)
    out = []
    seen = set()
    for p in parts:
        p = re.sub(r'^[\d]+[.、)）\s]*', '', p.strip())
        p = p.strip('。. \t')
        # 过滤过短 / 过长 / 非风险点的估值或评级语句
        if not p or len(p) < 4 or len(p) > 60:
            continue
        if re.search(r'估值方法|评级为|目标价|盈利预测|加权资本|永续增长', p):
            continue
        if p in seen:
            continue
        seen.add(p)
        out.append(p)
    return out if out else None


def parse_core_view(content):
    """抽取核心观点文本。按优先级扫描段落关键词；失败返回 None（绝不编造）。

    优先级：1) 投资建议[：:] 段落  2) 我们认为 段落  3) 投资逻辑 段落
            4) 核心观点 段落  5) 兜底取正文首段非空非标题的前 80-180 字
    每段截 80-180 字（裁到句号/分号）。confidence 按"是否命中关键词"分级：
    命中 投资建议/我们认为 -> high；命中 投资逻辑/核心观点 -> mid；兜底 -> low。
    """
    if not content:
        return None

    # 段落切分：NeoData 正文常以「  >」「  《」「## 」等作为视觉分隔而非空行，
    # 优先按这些分隔符切分，再退化到空行/单行。
    delims = r"(?:\n\s*\n|  >|  《|## |<footer>|  风险提示|  下行风险|  免责声明)"
    paras = re.split(delims, content)
    if len(paras) <= 1:
        paras = re.split(r"\n\s*\n", content)
    if len(paras) <= 1:
        paras = content.split("\n")
    paras = [re.sub(r"\s+", " ", p).strip() for p in paras if p and p.strip()]

    def clip(seg, min_len=25):
        # 合并空白后截到 180 字内，优先在句号/分号处断；兜底时保证不少于 min_len
        seg = seg.strip()
        if len(seg) <= 180:
            return seg
        m = re.search(r"[。；;]", seg[:180])
        if m and m.end() >= min_len:
            return seg[:m.end()]
        return seg[:180]

    # 关键词优先级（含置信度）
    HITS = [
        (r"投资建议[：:]", "high"),
        (r"投资评级[：:]", "high"),
        (r"我们认为", "high"),
        (r"投资逻辑", "mid"),
        (r"核心观点", "mid"),
        (r"盈利预测[：:]", "mid"),
    ]
    for pat, conf in HITS:
        for p in paras:
            m = re.search(pat, p)
            if m:
                # 从关键词所在位置开始截取（而非段落开头），避免整段无前导空行时
                # 误把段首无关内容当作核心观点。
                seg = p[m.start():]
                text = clip(seg)
                # 最小长度门槛：避免「投资建议：」这类仅含关键词的空壳段落（如不达标，继续往后找）
                if text and len(text) >= 25:
                    return {"text": text, "confidence": conf}
    # 兜底：正文首段非空非标题，≥80 字；跳过免责声明/风险提示/表格/纯 footnote
    skip_prefix = re.compile(r"^(风险提示|下行风险|风险：|免责声明|分析师声明|投资评级说明|注：|资料来源|数据来源|Ratings\s+Definitions|##\s*比亚迪\()")
    for p in paras:
        if len(p) < 80:
            continue
        if skip_prefix.search(p):
            continue
        # 跳过 Markdown 表格行（大量 | 分隔符）
        if p.count("|") >= 4 and p.count("---") >= 1:
            continue
        # 跳过 footnote/页脚行
        if p.startswith("<footer>") or p.count("<footer>") >= 1:
            continue
        # 跳过 mostly markup
        if len(re.findall(r"[\|\-]{3,}", p)) > 3:
            continue
        text = clip(p, min_len=80)
        if len(text) >= 80:
            return {"text": text, "confidence": "low"}
    return None


def norm_source_url(u):
    """规范化 NeoData 返回的 source.url。

    NeoData 对研报类 doc 只返回裸主机名（如 'gu.qq.com'，无协议头/路径），
    浏览器会当作相对路径解析成坏链接（http://localhost:8090/gu.qq.com）。
    统一规范为绝对 URL：
      - 空 / '#' / '/'             -> ''（无可用链接）
      - 已有 http(s)://            -> 原样保留
      - '//host...'                -> 'https:' + u
      - 裸主机名 'gu.qq.com'        -> 'https://gu.qq.com/'
      - 'host/path'                -> 'https://host/path'
    """
    if u is None:
        return ""
    u = str(u).strip()
    if u in ("", "#", "/"):
        return ""
    if re.match(r"^[a-z][a-z0-9+.-]*://", u, re.I):
        return u
    if u.startswith("//"):
        return "https:" + u
    host = u.lstrip("/")
    # 裸主机名（无路径）补尾斜杠，与历史已规范化数据保持一致
    if "/" not in host:
        return "https://" + host + "/"
    return "https://" + host


def build_report(doc, symbol, inst, attr_conf):
    """解析单篇文档为 Report dict；解析不到任何有效字段则返回 None（不编造）。"""
    doc_id = doc.get("docId")
    if not doc_id:
        return None
    content = doc.get("content", "") or ""
    title = doc.get("title", "") or ""
    publish_time = doc.get("publishTime")
    url = norm_source_url(doc.get("url", "") or "")
    period = to_period(publish_time)

    rating_raw = parse_rating(content)
    rating, _ord = norm_rating(rating_raw) if rating_raw else (None, 3)
    tp_info = parse_target_price(content)
    vm = parse_valuation_method(content)
    risks = parse_risk_points(content)
    core_view = parse_core_view(content)

    # 至少解析到一项有效信号才保留（真实文档但完全无法解析则跳过）
    if not (rating_raw or tp_info is not None or vm or risks):
        return None

    # 目标价解析增强（K2）：保留旧 confidence 逻辑（有值即 high，无值即 low）
    if tp_info is None:
        tp_value = None
        tp_currency = "HK$" if symbol.endswith(".HK") else "¥"
        tp_conf = "low"
        tp_raw = None
    else:
        tp_value = tp_info["value"]
        tp_currency = {"CNY": "¥", "HKD": "HK$", "USD": "$"}.get(tp_info["currency"], "¥")
        tp_conf = "high"
        tp_raw = tp_info.get("raw")

    source = {
        "title": title,
        "docId": doc_id,
        "url": url,
        "publishTime": (parse_publish_time(publish_time).strftime("%Y-%m-%d")
                        if parse_publish_time(publish_time) else None),
        "broker": inst,
        "rawText": _truncate_raw(content),  # K1：原研报正文存档（截断 6000 字）
    }

    # 字段置信度（评级+目标价+来源齐全 -> high；评级明确但缺其一 -> mid；否则 low）
    has_rating = bool(rating_raw)
    has_target = tp_value is not None
    has_src = bool(source["docId"] and source["publishTime"])
    if has_rating and has_target and has_src:
        field_conf = "high"
    elif has_rating and (has_target or has_src):
        field_conf = "mid"
    else:
        field_conf = "low"

    # 机构归属置信度（内容识别 -> mid；查询归属 -> low）取两者较低
    levels = {"high": 3, "mid": 2, "low": 1}
    overall = "high"
    for c in (field_conf, attr_conf):
        if levels.get(c, 1) < levels[overall]:
            overall = c

    short_id = re.sub(r'[^A-Za-z0-9]', '', str(doc_id))[-8:]
    rid = "%s_%s_%s_%s" % (symbol, inst, period or "NA", short_id)

    report_type = detect_report_type(title)
    # 规范次级去重键：机构|发布日|类型|归一标题（唯一定义在 _dedup_secondary_key）
    dedup_key = _dedup_secondary_key({
        "institution": inst,
        "reportType": report_type,
        "source": source,
    })
    text_kind = probe_fulltext(doc_id, content)

    return {
        "id": rid,
        "institution": inst,
        "institutionRaw": inst,
        "period": period,
        "reportType": report_type,       # T6：研报类型（None=剔除类）
        "dedupKey": dedup_key,           # T6：次级去重键（机构|发布日|类型|归一标题）
        "textKind": text_kind,           # T6：'summary'（默认）/ 'fulltext'
        "rating": rating,
        "ratingRaw": rating_raw,
        "targetPrice": {"value": tp_value, "currency": tp_currency, "confidence": tp_conf, "raw": tp_raw},
        "valuationMethod": vm,
        "riskPoints": risks if risks else [],
        "coreView": core_view,  # {text, confidence} 或 None（解析失败不编造）
        "highlights": [],
        "source": source,
        "confidence": overall,
    }


# --------------------------------------------------------------------------- #
# 共识层解析
# --------------------------------------------------------------------------- #
def parse_consensus(api_recall, symbol):
    block = None
    for a in (api_recall or []):
        c = a.get("content", "") or ""
        if "综合目标价" in c or "上涨空间" in c:
            block = c
            break
    if not block:
        return None

    target = None
    m = re.search(r'综合目标价为\s*([\d.]+)\s*元', block)
    if not m:
        m = re.search(r'最新预测目标价为\s*([\d.]+)\s*元', block)
    if m:
        try:
            target = float(m.group(1))
        except Exception:
            target = None

    upside = None
    m = re.search(r'上涨空间为\s*([\d.]+)\s*%', block)
    if not m:
        m = re.search(r'最新预测目标涨幅\s*([\d.]+)\s*%', block)
    if m:
        try:
            upside = float(m.group(1)) / 100.0
        except Exception:
            upside = None

    months = []
    for mm in re.finditer(
        r'(\d{6})月(?:份)?有\s*(\d+)\s*家机构发布观点，其中'
        r'买入或增持观点机构占比\s*([\d.]+)%，持有观点机构占比\s*([\d.]+)%，'
        r'减持或卖出观点机构占比\s*([\d.]+)%。', block):
        ym, total, ba, ho, rs = mm.groups()
        months.append({
            "period": ym_to_period(ym),
            "total": int(total),
            "buyAddPct": float(ba),
            "holdPct": float(ho),
            "redSellPct": float(rs),
        })
    months.sort(key=lambda x: (x["period"] or ""))
    trend = [{"period": x["period"], "buyPct": x["buyAddPct"]} for x in months]

    dist = []
    if months:
        lm = months[-1]
        ba_c = round(lm["total"] * lm["buyAddPct"] / 100.0)
        ho_c = round(lm["total"] * lm["holdPct"] / 100.0)
        rs_c = round(lm["total"] * lm["redSellPct"] / 100.0)
        dist = [
            {"rating": "买入", "count": ba_c},
            {"rating": "中性", "count": ho_c},
            {"rating": "减持", "count": rs_c},
            {"rating": "卖出", "count": 0},
        ]

    currency = "HK$" if symbol.endswith(".HK") else "¥"
    return {
        "targetPrice": {"value": target, "currency": currency,
                        "confidence": "high" if target is not None else "low"},
        "upside": {"value": upside, "confidence": "high" if upside is not None else "low"},
        "ratingDist": dist,
        "ratingTrend": trend,
        "lastUpdated": datetime.date.today().isoformat(),
    }


# --------------------------------------------------------------------------- #
# 查询（子进程调 query.py，复用其鉴权与 token 缓存）
# --------------------------------------------------------------------------- #
def run_query(q, timeout=45):
    for attempt in range(2):
        try:
            proc = subprocess.run(
                [PY, QUERY_PY, "--query", q, "--data-type", "all"],
                capture_output=True, text=True, timeout=timeout, encoding="utf-8")
            if proc.returncode != 0:
                err = (proc.stderr or "").strip()
                if "TOKEN_EXPIRED" in err or "TOKEN_MISSING" in err:
                    sys.stderr.write("TOKEN_EXPIRED\n")
                    sys.exit(2)
                if attempt == 0:
                    continue
                return None
            out = proc.stdout.strip()
            if not out:
                return None
            return json.loads(out)
        except subprocess.TimeoutExpired:
            if attempt == 0:
                continue
            return None
        except Exception:
            if attempt == 0:
                continue
            return None
    return None


def extract_doclist(raw):
    out = []
    if not raw:
        return out
    for b in raw.get("data", {}).get("docData", {}).get("docRecall", []) or []:
        for d in b.get("docList", []) or []:
            out.append(d)
    return out


def _concat_docraw(*raws):
    """将多个 NeoData 返回里的 docList 合并成一个伪 raw（仅保留 docData 部分）。

    用于把「Morgan Stanley」英文变体查询的文档并入 results["大摩"]，配合后续
    按 docId 全局去重，不破坏跨机构去重逻辑。
    """
    merged = {"data": {"docData": {"docRecall": []}}}
    for raw in raws:
        if not raw:
            continue
        for b in raw.get("data", {}).get("docData", {}).get("docRecall", []) or []:
            merged["data"]["docData"]["docRecall"].append(b)
    return merged


# --------------------------------------------------------------------------- #
# 单只股票处理
# --------------------------------------------------------------------------- #
def _pub_year(publish_time):
    dt = parse_publish_time(publish_time)
    return dt.year if dt else None


def _doc_relevant(doc, name, code):
    """文档须真正关于目标股票：标题或正文提及股票名或代码，否则视为跨股票噪音（如券商自身研报）。"""
    title = doc.get("title", "") or ""
    content = doc.get("content", "") or ""
    text = title + "\n" + content
    if name and name in text:
        return True
    if code and code in text:
        return True
    return False


def process_one(symbol, name):
    code = symbol.split(".")[0]
    sys.stderr.write("[fetch] %s %s (%s)\n" % (symbol, name, code))

    # 共识：来自【干净的股票定向查询】（不带机构名）。实测机构名查询会返回该券商
    # 自身股票的共识（如 "中信 比亚迪" 返回中信证券 600030 的共识），故共识须单独取。
    stock_query = "%s %s 研报 评级 目标价 估值方法 风险提示" % (name, code)
    stock_raw = run_query(stock_query)
    consensus = None
    if stock_raw:
        consensus = parse_consensus(
            stock_raw.get("data", {}).get("apiData", {}).get("apiRecall", []), symbol)

    # 11 家机构并行查询（遵循锁定策略，跨机构去重 + 内容/前缀识别覆盖）
    queries = {inst: "%s %s %s 研报 评级 目标价 估值方法 风险提示" % (full, name, code)
               for inst, full in DEFAULT_INSTITUTIONS}
    # I4：额外加一次大摩英文变体查询（Morgan Stanley），结果并入 results["大摩"]，
    # 由后续 detect_institution + 内容识别归并；仍按 docId 全局去重，不破坏跨机构去重。
    ms_query = "%s %s %s 研报 评级 目标价 估值方法 风险提示" % ("Morgan Stanley", name, code)
    results = {}
    with ThreadPoolExecutor(max_workers=6) as ex:
        fut = {inst: ex.submit(run_query, q) for inst, q in queries.items()}
        fut["__MS__"] = ex.submit(run_query, ms_query)
        for inst, f in fut.items():
            try:
                if inst == "__MS__":
                    continue
                results[inst] = f.result()
            except Exception:
                results[inst] = None
    # 合并 Morgan Stanley 变体结果到大摩（去重前合并 docList）
    try:
        ms_raw = fut["__MS__"].result()
    except Exception:
        ms_raw = None
    if ms_raw:
        results["大摩"] = _concat_docraw(results.get("大摩"), ms_raw)

    # 文档：跨机构去重，首归机构认领；内容/前缀识别覆盖。
    # 过滤：(1) 必须关于目标股票（否则为跨股票噪音）；(2) 发布时间须合理（>=2020）。
    seen = {}  # docId -> (report, seen_by_set)
    skipped = 0
    for inst, full in DEFAULT_INSTITUTIONS:
        raw = results.get(inst)
        if not raw:
            continue
        for d in extract_doclist(raw):
            did = d.get("docId")
            if not did:
                continue
            if not _doc_relevant(d, name, code):
                skipped += 1
                continue
            yr = _pub_year(d.get("publishTime"))
            if yr is None or yr < 2020:
                skipped += 1
                continue
            if did in seen:
                seen[did][1].add(inst)
                continue
            detected = detect_institution(d)
            final_inst = detected if detected else inst
            attr_conf = "mid" if detected else "low"
            rep = build_report(d, symbol, final_inst, attr_conf)
            if rep:
                seen[did] = (rep, {inst})
            else:
                skipped += 1

    reports = [r for r, _ in seen.values()]
    # T6：去重（docId 唯一 + 标题归一 + 同日同机构同类型合并）+ 类型过滤（剔除 日报/晨报/周报/快评/资讯）
    reports = dedup_reports(reports)
    reports = [r for r in reports if r.get("reportType")]
    # 归季后按 (period, publishTime) 排序，便于前端时间轴
    reports.sort(key=lambda r: (r.get("period") or "", r.get("source", {}).get("publishTime") or ""))

    if consensus and consensus.get("ratingTrend"):
        # 同季度去重：保留该季度最近一个月的买入占比
        by_period = {}
        for t in consensus["ratingTrend"]:
            by_period[t["period"]] = t["buyPct"]
        consensus["ratingTrend"] = [{"period": p, "buyPct": by_period[p]}
                                    for p in sorted(by_period.keys())]

    sys.stderr.write("[fetch]   -> %d 篇研报（跳过 %d 篇跨股票/无效时间）\n" % (len(reports), skipped))
    return {
        "initialized": True,
        "empty": len(reports) == 0,
        "consensus": consensus,
        "reports": reports,
        # 最后抓取时间：每次实抓都刷新，供前端「最后抓取」展示与 diff 判断。
        "lastFetched": datetime.datetime.now().isoformat(timespec="seconds"),
    }


# --------------------------------------------------------------------------- #
# 文件读写（原子写回，保留其它 symbol）
# --------------------------------------------------------------------------- #
def load_existing(path):
    if not os.path.exists(path):
        return {"meta": {}, "bySymbol": {}}
    try:
        with open(path, "r", encoding="utf-8") as f:
            text = f.read()
        i = text.find("const RESEARCH_REPORTS")
        if i < 0:
            return {"meta": {}, "bySymbol": {}}
        j = text.find("{", i)
        if j < 0:
            return {"meta": {}, "bySymbol": {}}
        k = text.rfind("}")
        data = json.loads(text[j:k + 1])
        data.setdefault("meta", {})
        data.setdefault("bySymbol", {})
        return data
    except Exception as e:
        sys.stderr.write("[warn] 解析现有 %s 失败，将重建: %s\n" % (path, e))
        return {"meta": {}, "bySymbol": {}}


def update_coverage(data, total_default=16):
    meta = data.get("meta") or {}
    data["meta"] = meta
    by_symbol = data.get("bySymbol", {})
    total = meta.get("coverage", {}).get("total") or total_default
    with_data = 0
    empty = 0
    for sym, entry in by_symbol.items():
        if not entry:
            continue
        if entry.get("empty"):
            empty += 1
        elif entry.get("initialized") and entry.get("reports"):
            with_data += 1
        elif entry.get("initialized"):
            empty += 1
    uninit = total - len(by_symbol)
    if uninit < 0:
        uninit = 0
    meta["coverage"] = {
        "total": total,
        "withData": with_data,
        "empty": empty,
        "uninitialized": uninit,
    }


def render_js(data):
    meta = data.setdefault("meta", {})
    meta["generatedAt"] = datetime.datetime.now().isoformat(timespec="seconds")  # 直接赋值：每次重抓都刷新时间戳
    meta.setdefault("source", "NeoData")
    meta.setdefault("generator", "fetch_research_reports.py")
    meta.setdefault("defaultInstitutions",
                    ["中信", "中金", "华泰", "国泰君安", "招商", "国盛", "天风", "高盛", "大摩", "小摩", "瑞银"])
    return ("// ============= 研报跟踪数据层（由 fetch_research_reports.py 自动生成，前端只读） =============\n"
            "// 数据来源：NeoData 真实研报。解析失败一律标记缺失/低置信度，绝不编造。\n"
            "const RESEARCH_REPORTS = " + json.dumps(data, ensure_ascii=False, indent=2) + ";\n")


def write_research(symbol, stock_research, path, max_retry=15):
    data = load_existing(path)
    data.setdefault("bySymbol", {})[symbol] = stock_research
    update_coverage(data)
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        f.write(render_js(data))
    # Windows 下后端进程可能正服务该静态文件，os.replace 覆盖会触发 WinError 32（文件被占用）。
    # 加重试退避，避免偶发锁导致整体失败；仍失败则直接覆盖写（牺牲原子性保数据落盘）。
    last_err = None
    for attempt in range(max_retry):
        try:
            os.replace(tmp, path)
            return
        except OSError as e:
            last_err = e
            if attempt < max_retry - 1:
                time.sleep(0.2)
    try:
        with open(path, "w", encoding="utf-8") as f:
            f.write(render_js(data))
    except OSError:
        raise last_err


# --------------------------------------------------------------------------- #
# 股票列表（从 real_data.js + extra_stocks.js 解析，不硬编码）
# --------------------------------------------------------------------------- #
def load_stock_list():
    stocks = []
    seen = set()
    for fname in ("real_data.js", "extra_stocks.js"):
        fpath = os.path.join(HERE, fname)
        if not os.path.exists(fpath):
            continue
        try:
            with open(fpath, "r", encoding="utf-8", errors="replace") as f:
                text = f.read()
        except Exception:
            continue
        for m in re.finditer(r'"symbol"\s*:\s*"([^"]+)"', text):
            sym = m.group(1)
            after = text[m.end(): m.end() + 200]
            nm = re.search(r'"name"\s*:\s*"([^"]+)"', after)
            name = nm.group(1) if nm else sym
            if sym in seen:
                continue
            seen.add(sym)
            stocks.append((sym, name))
    # 全量宇宙：补充自选股 / 自定义股（同花顺导入等），确保覆盖全量股票（不再只刷部分）
    try:
        from universe import load_watchlist_from_user_data
        for w in load_watchlist_from_user_data():
            if w["symbol"] in seen:
                continue
            seen.add(w["symbol"])
            stocks.append((w["symbol"], w["name"]))
    except Exception as _e:
        sys.stderr.write("[universe] 补充自选股失败: %s\n" % _e)
    return stocks


# --------------------------------------------------------------------------- #
# 主入口
# --------------------------------------------------------------------------- #
def main():
    ap = argparse.ArgumentParser(description="研报跟踪抓取（NeoData -> js/research_reports.js）")
    ap.add_argument("symbol", nargs="?", default="", help="股票代码（如 002594.SZ）")
    ap.add_argument("name", nargs="?", default="", help="股票名称（如 比亚迪）")
    ap.add_argument("--all", action="store_true", help="遍历 real_data.js + extra_stocks.js 全部自选股")
    ap.add_argument("--reprocess", action="store_true",
                    help="离线重处理现有 js/research_reports.js：补算类型/去重键 + 类型过滤 + 去重，原子重写（不重抓）")
    ap.add_argument("--reparse", action="store_true",
                    help="离线重解析：基于现有 js/research_reports.js 的 source.rawText 重新提取字段（修复解析器 bug 后不必重抓）")
    args = ap.parse_args()

    out_path = os.path.join(HERE, "js", "research_reports.js")

    # T6：离线重处理（不依赖重抓，应对 NeoData token 过期场景）
    if args.reprocess or args.reparse:
        data = load_existing(out_path)
        changed = 0
        for sym, entry in (data.get("bySymbol") or {}).items():
            if not entry or not entry.get("reports"):
                continue
            reps = entry["reports"]
            before = len(reps)
            if args.reparse:
                reps = [reparse_report(r) for r in reps]
            reps = [enrich_report_type(r) for r in reps]
            reps = dedup_reports(reps)
            reps = [r for r in reps if r.get("reportType")]
            entry["reports"] = reps
            entry["empty"] = len(reps) == 0
            changed += (before - len(reps))
        update_coverage(data)
        tmp = out_path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            f.write(render_js(data))
        os.replace(tmp, out_path)
        print(json.dumps({"ok": True, "mode": "reparse" if args.reparse else "reprocess", "dropped": changed}, ensure_ascii=False))
        return

    if args.all:
        stocks = load_stock_list()
        sys.stderr.write("[fetch] --all: %d 只股票\n" % len(stocks))
        processed = []
        for sym, nm in stocks:
            try:
                sr = process_one(sym, nm)
                write_research(sym, sr, out_path)
                processed.append((sym, len(sr["reports"])))
            except SystemExit:
                raise
            except Exception as e:
                sys.stderr.write("[warn] %s 失败: %s\n" % (sym, e))
        # 汇总输出到 stdout（JSON）
        print(json.dumps({
            "ok": True,
            "mode": "all",
            "count": len(processed),
            "symbols": [{"symbol": s, "reports": n} for s, n in processed],
        }, ensure_ascii=False))
        return

    if not args.symbol or not args.name:
        sys.stderr.write("用法: python fetch_research_reports.py <code.symbol> <名称>  |  --all\n")
        sys.exit(1)

    sr = process_one(args.symbol, args.name)
    # 单只：先把数据输出到 stdout（供 data_server.py 捕获回传前端），再 best-effort 落盘。
    # 顺序调换可避免「落盘偶发失败（如 Windows 文件锁）把已抓到的数据也弄丢」。
    print(json.dumps({"symbol": args.symbol, "data": sr}, ensure_ascii=False))
    try:
        write_research(args.symbol, sr, out_path)
    except Exception as e:
        sys.stderr.write("[warn] 写盘失败（不影响回传前端）: %s\n" % e)


if __name__ == "__main__":
    main()
