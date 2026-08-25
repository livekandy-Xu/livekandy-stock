#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
fetch_research_neodata.py — 从 NeoData(腾讯系免费金融搜索) 抓取 7 家头部券商研报，补 A股免费东财档缺口。

为什么需要它：
  东财 reportapi 免费档返回的 A股研报几乎全是区域/中小券商(东吴/国信/民生…)，
  中信/中金/招商/华泰/海通/广发/申万/大摩/高盛 这 7+2 家头部机构 A股研报缺失。
  NeoData 是腾讯提供的自然语言聚合搜索(免费、自动鉴权)，实测可跨源召回上述头部机构的
  真实全文研报(含机构/评级/目标价/风险点)。

输出：
  js/research_reports_neodata.js  ->  const RESEARCH_REPORTS_NEODATA = { meta, bySymbol }

铁律：
  - 只用公开免费源(NeoData 属免费 connector，非 Wind/聚源/进门/东财妙想付费档)。
  - 绝不编造：解析不到的字段一律 null；pdfUrl 诚实置 null(NeoData 无独立 PDF 深链)。
  - 代理坑：本机 HTTP_PROXY=127.0.0.1:7897 会让出站失败，须 pop 直连。

依赖：复用 ~/.workbuddy/skills/neodata-financial-search/scripts/query.py 做鉴权与查询。
"""
import os
import re
import sys
import json
import time
import subprocess
import argparse
import datetime

# ── 路径 ───────────────────────────────────────────────────────────────
HERE = os.path.dirname(os.path.abspath(__file__))
NEODATA_QUERY = os.path.join(
    os.path.expanduser("~"),
    ".workbuddy", "skills", "neodata-financial-search", "scripts", "query.py"
)
PY = r"C:/Users/honor/.workbuddy/binaries/python/versions/3.13.12/python.exe"
EXISTING_JS = os.path.join(HERE, "js", "research_reports.js")
OUT_JS = os.path.join(HERE, "js", "research_reports_neodata.js")

# ── 7 家头部机构：匹配 token -> 规范展示名(含 KEY_INST_RULES 子串) ───────
# 顺序即优先级；用全词匹配避免「招商银行」误命中「招商」。
KEY_INSTITUTIONS = [
    ("中信证券", "中信证券"),
    ("CITIC", "中信证券"),
    ("中金公司", "中金公司"),
    ("中国国际金融", "中金公司"),
    ("招商证券", "招商证券"),
    ("华泰证券", "华泰证券"),
    ("华泰研究", "华泰证券"),
    ("海通证券", "海通证券"),
    ("广发证券", "广发证券"),
    ("申万宏源", "申万宏源"),
    ("申万", "申万宏源"),
    ("摩根士丹利", "摩根士丹利(大摩)"),
    ("大摩", "摩根士丹利(大摩)"),
    ("Morgan Stanley", "摩根士丹利(大摩)"),
    ("高盛", "高盛"),
    ("Goldman", "高盛"),
    ("GoldmanSachs", "高盛"),
]

# 评级归一化映射
RATING_MAP = [
    ("强推", "买入"),
    ("强烈推荐", "买入"),
    ("推荐", "买入"),
    ("买入", "买入"),
    ("增持", "增持"),
    ("优于大市", "增持"),
    ("谨慎增持", "增持"),
    ("中性", "中性"),
    ("持有", "持有"),
    ("减持", "减持"),
    ("卖出", "卖出"),
    ("回避", "减持"),
]

# 股票名(用于排除「招商银行」等误命中)
STOCK_NAME_GUARD = {
    "600036.SH": ["招商银行"],
    "601318.SH": ["中国平安", "平安银行"],
    "600519.SH": ["贵州茅台"],
    "300750.SZ": ["宁德时代"],
    "002594.SZ": ["比亚迪"],
}


def _clean_env():
    env = dict(os.environ)
    env.pop("HTTP_PROXY", None)
    env.pop("HTTPS_PROXY", None)
    return env


def neodata_query(query, timeout=60):
    """调用 skill 的 query.py 取 NeoData 结果，返回 docList([])。"""
    if not os.path.exists(NEODATA_QUERY):
        print("[WARN] query.py 不存在:", NEODATA_QUERY, file=sys.stderr)
        return []
    try:
        proc = subprocess.run(
            [PY, NEODATA_QUERY, "--query", query, "--data-type", "doc"],
            capture_output=True, text=True, timeout=timeout,
            env=_clean_env(), cwd=os.path.dirname(NEODATA_QUERY),
        )
    except Exception as e:
        print("[ERR] subprocess:", e, file=sys.stderr)
        return []
    if proc.returncode != 0:
        print("[ERR] query.py rc=", proc.returncode, proc.stderr[:300], file=sys.stderr)
        return []
    try:
        d = json.loads(proc.stdout)
    except Exception as e:
        print("[ERR] json:", e, file=sys.stderr)
        return []
    if d.get("code") != "200" or not d.get("suc"):
        print("[ERR] NeoData:", d.get("msg"), file=sys.stderr)
        return []
    dl = (d.get("data") or {}).get("docData", {}).get("docRecall", []) or []
    docs = []
    for g in dl:
        docs.extend(g.get("docList", []) or [])
    return docs


def detect_institution(text, symbol):
    """从标题/正文识别头部机构。返回规范名或 None。"""
    guards = STOCK_NAME_GUARD.get(symbol, [])
    # 1) 标题【机构】括号
    m = re.search(r"【([^】]{2,20})】", text)
    if m:
        cand = m.group(1)
        if any(cand in tok for tok, _ in KEY_INSTITUTIONS):
            for tok, name in KEY_INSTITUTIONS:
                if tok in cand:
                    return name
    # 2) 正文关键词
    for tok, name in KEY_INSTITUTIONS:
        if tok in text:
            # 排除股票自身名误命中(如 招商银行 含 招商)
            if any(g in text and g != tok for g in guards) and tok in guards:
                continue
            return name
    return None


def extract_rating(text):
    for kw, std in RATING_MAP:
        # 优先「评级为X」/「X评级」/标题含 X
        if re.search(r"评级[为:：]?\s*" + kw, text) or re.search(r"维持[“\"]?" + kw, text) \
           or re.search(r"给予.*?" + kw, text) or re.search(r"给予.*?" + kw, text):
            return std
    # 退而求其次：出现即取(避免漏)
    for kw, std in RATING_MAP:
        if kw in text:
            return std
    return None


def extract_target_price(text):
    # 目标价 120.01元 / 目标价格:人民币137元 / 目标价上调至1667元 / 目标价为人民币137元
    for m in re.finditer(r"目标价[格为:：]?\D{0,10}?([\d]{2,6}(?:\.\d+)?)\s*元", text):
        val = float(m.group(1))
        if 1 < val < 100000:
            return round(val, 2)
    return None


def extract_publish_date(publish_time):
    if not publish_time:
        return None
    s = str(publish_time)
    if len(s) == 8:
        return f"{s[0:4]}-{s[4:6]}-{s[6:8]}"
    return None


def extract_risk_points(text):
    """抽取正文「风险提示/下行风险」段落在前 3 条。"""
    pts = []
    # 找风险段起始
    m = re.search(r"(?:风险提示|下行风险|风险因素|风险分析)[：: ]*\n?", text)
    seg = text[m.start():] if m else ""
    # 行内 • / - / 数字 列表
    for line in re.split(r"[\n\r]", seg):
        line = line.strip().lstrip("•·-–*0123456789.、）) ").strip()
        if not line:
            continue
        if any(k in line for k in ["风险", "下行", "竞争", "不及预期", "波动", "政策", "贬值", "流失"]):
            if len(line) > 4 and len(line) < 80:
                pts.append(line)
        if len(pts) >= 3:
            break
    return pts[:3] if pts else None


def load_existing_keys():
    """返回 {symbol: set((institution, publishDate, title_norm))} 用于去重。"""
    keys = {}
    if not os.path.exists(EXISTING_JS):
        return keys
    try:
        with open(EXISTING_JS, "r", encoding="utf-8") as f:
            src = f.read()
    except Exception:
        return keys
    m = re.search(r"const RESEARCH_REPORTS\s*=\s*(\{.*?\});\s*(//|const|var|function|$)", src, re.S)
    if not m:
        return keys
    try:
        obj = eval(m.group(1))
    except Exception:
        return keys
    for sym, blk in (obj.get("bySymbol") or {}).items():
        sset = set()
        for r in (blk.get("reports") or []):
            inst = (r.get("institution") or "").replace("(大摩)", "")
            pd = r.get("publishDate") or ""
            ti = re.sub(r"\s+", "", r.get("title") or "")[:40]
            sset.add((inst, pd, ti))
        keys[sym] = sset
    return keys


def build_report(doc, symbol):
    title = doc.get("title") or ""
    content = doc.get("content") or ""
    text = title + "\n" + content
    inst = detect_institution(text, symbol)
    if not inst:
        return None
    rating = extract_rating(text)
    tp = extract_target_price(text)
    pd = extract_publish_date(doc.get("publishTime"))
    risks = extract_risk_points(content)
    raw_url = doc.get("url") or None
    rep = {
        "id": "neo_" + (doc.get("docId") or ""),
        "symbol": symbol,
        "title": title,
        "institution": inst,
        "author": None,
        "publishDate": pd,
        "rating": rating,
        "ratingChange": None,
        "targetPrice": ({"value": tp, "currency": "CNY"} if tp is not None else None),
        "eps": None,  # 首轮诚实留空，后续可补
        "coreView": None,
        "riskPoints": risks,
        "observationPoints": None,
        "pdfUrl": None,  # NeoData 无独立 PDF 深链，诚实标 null
        "textKind": "fulltext",
        "reportType": "equity",
        "source": {
            "title": title,
            "url": raw_url,
            "docId": doc.get("docId"),
            "rawText": content,
            "provider": "neodata",
        },
    }
    return rep


def fetch_symbol(symbol, name, existing_keys, max_queries=3):
    queries = [
        f"{name} {symbol} 深度研报 评级 目标价 盈利预测",
        f"{name} {symbol} 研报 投资建议 风险提示",
        f"{name} {symbol} 公司研究 买入 增持",
    ][:max_queries]
    seen_docids = set()
    reports = []
    exist = existing_keys.get(symbol, set())
    for q in queries:
        docs = neodata_query(q)
        for doc in docs:
            did = doc.get("docId")
            if did in seen_docids:
                continue
            seen_docids.add(did)
            rep = build_report(doc, symbol)
            if not rep:
                continue
            key = (rep["institution"].replace("(大摩)", ""), rep["publishDate"] or "",
                   re.sub(r"\s+", "", rep["title"])[:40] if rep["title"] else "")
            if key in exist:
                continue  # 与现有东财数据重复，跳过
            reports.append(rep)
        time.sleep(0.5)
    return reports


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--symbols", default="002594.SZ,600519.SH,300750.SZ,600036.SH,601318.SH")
    ap.add_argument("--max-queries", type=int, default=3)
    ap.add_argument("--dry", action="store_true", help="只打印不落盘")
    args = ap.parse_args()

    # 离线名称兜底：从既有抓取文件/同花顺导入清单解析真实公司名(绝不编造)
    try:
        from universe import resolve_name as _resolve_name
    except Exception:
        _resolve_name = None

    pairs = []
    for s in args.symbols.split(","):
        s = s.strip()
        if not s:
            continue
        # 取股票名(粗映射，仅用于 query 文案；不影响解析)
        name = {"002594.SZ": "比亚迪", "600519.SH": "贵州茅台", "300750.SZ": "宁德时代",
                "600036.SH": "招商银行", "601318.SH": "中国平安"}.get(s, s)
        if _resolve_name:
            name = _resolve_name(s, name)
        pairs.append((s, name))

    existing_keys = load_existing_keys()
    by_symbol = {}
    total = 0
    for sym, name in pairs:
        reps = fetch_symbol(sym, name, existing_keys, args.max_queries)
        if reps:
            by_symbol[sym] = {"reports": reps}
            total += len(reps)
        inst_cnt = {}
        for r in reps:
            inst_cnt[r["institution"]] = inst_cnt.get(r["institution"], 0) + 1
        print(f"[OK] {sym} {name}: {len(reps)} 篇 -> {inst_cnt}")

    out = {
        "meta": {
            "source": "NeoData",
            "generatedAt": datetime.datetime.now().strftime("%Y-%m-%dT%H:%M:%S"),
            "note": "7家头部券商 A股研报(东财免费档缺)，全文来自 NeoData 真实搜索；pdfUrl=null 诚实标注",
        },
        "bySymbol": by_symbol,
    }
    print(f"\n合计新增头部机构研报: {total} 篇，覆盖 {len(by_symbol)} 只")
    if args.dry:
        print(json.dumps(out, ensure_ascii=False, indent=2)[:1500])
        return
    with open(OUT_JS, "w", encoding="utf-8") as f:
        f.write("// 自动生成：fetch_research_neodata.py（NeoData 头部券商研报 enrichment）\n")
        f.write("// 与 research_reports.js 并存，前端 rtMergeNeodata() 运行时并入。\n")
        f.write("const RESEARCH_REPORTS_NEODATA = ")
        json.dump(out, f, ensure_ascii=False, indent=1)
        f.write(";\n")
    print("已写出:", OUT_JS)


if __name__ == "__main__":
    main()
