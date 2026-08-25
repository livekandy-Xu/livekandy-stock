#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""从归档年报全文抽取五类关键提要，生成 js/report_narrative.js。

做什么
------
读 data/archive.db 里已归档的**年报正文全文**（filing_type='annual' 且
text_status='ok'），按章节定位抽取五类关键提要：

    业务发展 / 战略规划 / 行业情况 / 公司治理 / 资金流向

铁律
----
1. **纯原文摘录**：只做「定位章节 -> 切句 -> 挑信息句」，一个字都不改写、不概括、
   不生成。任何一条提要都能在原文里逐字搜到，并附带字符偏移量供核对。
2. **抽不到就留空**：章节定位不到、文本乱码、PDF 未归档，一律如实标 gap，
   绝不用别处内容顶替，也绝不"合理推测"。
3. **一视同仁**：A 股与港股跑同一套抽取逻辑，区别只在简繁两套章节模式；
   港股因 PDF 常为 CID 乱码而抽不到时，如实标注，不降级成"没有该模块"。

用法
----
    python gen_report_narrative.py                 # 全宇宙
    python gen_report_narrative.py --symbol 002594.SZ
    python gen_report_narrative.py --dry-run       # 只打印不写文件
"""

from __future__ import annotations

import argparse
import datetime
import json
import os
import re
import sys

os.environ.pop("HTTP_PROXY", None)
os.environ.pop("HTTPS_PROXY", None)
sys.stdout.reconfigure(encoding="utf-8")

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

import archive_db as adb  # noqa: E402
import universe  # noqa: E402

OUT_JS = os.path.join(HERE, "js", "report_narrative.js")

# --------------------------------------------------------------------------- #
# 五类提要 <- 年报章节映射（简体为 A 股沪深主板年报标准结构，繁体为港股年报常见结构）
# --------------------------------------------------------------------------- #
SECTION_DEFS = [
    ("bizDev", "业务发展", [
        r"[一二三四五六七八九十]+、\s*报告期内公司从事的主要业务",
        r"[一二三四五六七八九十]+、\s*主营业务分析",
        r"[一二三四五六七八九十]+、\s*报告期内公司所从事的主要业务",
        r"[一二三四五六七八九十]+、\s*核心竞争力分析",
        r"業務回顧", r"業務概覽", r"管理層討論與分析",
    ]),
    ("industry", "行业情况", [
        r"[一二三四五六七八九十]+、\s*报告期内公司所处行业情况",
        r"[一二三四五六七八九十]+、\s*行业格局和趋势",
        r"公司所处行业情况",
        r"行業概覽", r"行業回顧", r"市場回顧",
        # 港股年报常见繁体「行业情况」章节标题（基于 archive.db 实测出现，仅加真实变体）
        r"我們所處的行業", r"我們所處行業",
        r"行業概況", r"行業分析", r"行業趨勢", r"行業發展",
        r"行業背景", r"行業的特點", r"我們所處行業的特點",
    ]),
    ("strategy", "战略规划", [
        r"[一二三四五六七八九十]+、\s*公司未来发展的展望",
        r"[一二三四五六七八九十]+、\s*公司未来发展战略",
        r"公司未来发展的展望", r"未来发展战略",
        r"展望", r"未來展望", r"發展策略",
    ]),
    ("governance", "公司治理", [
        r"[一二三四五六七八九十]+、\s*(?:报告期内)?公司治理的基本状况",
        r"第[一二三四五六七八九十]+节\s*公司治理(?:、环境和社会|、环境与社会)?",
        r"公司治理概况",
        r"企業管治報告", r"企業管治",
    ]),
    ("capital", "资金流向", [
        r"\d{1,2}[、.]\s*现金流(?:量)?(?:表)?(?:相关(?:科目|数据))?",
        r"现金流量表相关(?:科目|数据)",
        r"[一二三四五六七八九十]+、\s*资产及负债状况分析",
        r"[一二三四五六七八九十]+、\s*投资状况分析",
        r"[一二三四五六七八九十]+、\s*募集资金.{0,10}使用情况",
        # 资金变动相关章节（强化「资金流向」关于资金变动的原文摘要）
        r"[一二三四五六七八九十]+、\s*资金(?:变动|运用|周转|状况|使用)分析",
        r"资金(?:变动|运用|周转|状况|使用)情况?",
        r"现金及现金等价物",
        r"流动性(?:风险|分析|管理)?",
        r"融资(?:情况|结构|成本)?分析",
        r"经营(?:活动)?(?:产生的)?现金流量", r"投资(?:活动)?(?:产生的)?现金流量",
        r"筹资(?:活动)?(?:产生的)?现金流量",
        r"流動資金.{0,6}財務資源", r"財務回顧", r"資本開支", r"融資活動",
        r"資金變動", r"資金運用", r"資金狀況", r"現金流量", r"資金流量",
    ]),
]

# 每类抽取条数上限（默认 4）；「资金流向」专项提高到 8，强化资金变动原文摘要。
DEFAULT_LIMIT = 4
SECTION_LIMITS = {"capital": 8}

# 「资金流向」专项关键词：仅保留真正涉及资金变动的原文句，
# 剔除业务回顾 / 成本变动说明等离题内容（仍是年报原文，只是与资金无关才不列入）。
CAPITAL_KW = re.compile(
    r"现金流|资金|流[入出動动]|融资(?!['’']?产)|资本|负债|投资活动|筹资|借款|"
    r"股息|分[红紅]|募[集資]|流动性|現金|資金|資本|負債|現金流|資金流"
)

# 资金流向专项负向过滤：纯会计政策套话（外币折算/交易日/金融资产定义等）虽含「现金流」字眼，
# 但并非资金变动叙述；以及 PDF 表格单元格被粘连成的长碎片（如「96.8%…5.保险资金…6.49万亿元」）。
CAPITAL_POLICY_NOISE = re.compile(
    r"即期汇率|资产负债表日|交易日，是指|常规方式买卖|终止确认金融资产|"
    r"金融资产（或金融资产的一部分|金融工具|会计政策|外币报表折算"
)
CAPITAL_RUNON = re.compile(r"\d+[.．]\s*[一-龥]")  # 句中「5.保险」「7.综合金融」类表格列表碎片

# 章节结束标记：下一个同级标题
_NEXT_HEAD = re.compile(
    r"(?:第[一二三四五六七八九十]+节\s*[\u4e00-\u9fa5]{2,20}"
    r"|[一二三四五六七八九十]{1,3}、\s*[\u4e00-\u9fa5]{3,25})")

# 强章节标题：命中即视为真实章节（非目录残留），跳过低 CJK 窗口的误杀判定。
# 港股年报常为双语（中文密度低），目录已被 min_pos 排除，故强标题不应因局部中文少被跳过。
_STRONG_HEADS = re.compile(
    r"業務回顧|業務概覽|管理層討論與分析|管理層討論|企業管治|現金流|資產及負債|募集"
    r"|行業概覽|行業回顧|市場回顧|未來展望|發展策略|公司治理|主營業務|核心競爭力"
    r"|營業收入|利潤總額|經營情況|業務概況|業務回顧"
    # 港股行业章节强标题（与 industry patterns 对应，避免双语/低密度正文被误杀）
    r"|我們所處|行業的特點|行業分析|行業趨勢|行業發展|行業背景|行業概況")

# 页眉页脚：「XX 股份有限公司 2025年年度报告全文 123」
_HEADER = re.compile(
    r"[^\n]{0,40}?(?:年度报告|年度報告|年報|年报)(?:全文)?\s*\d{1,4}(?=\s|$)")
# 目录点线行
_TOC = re.compile(r"[^\n]{0,60}?\.{4,}\s*\d{1,4}")
# 勾选框 / 适用性声明等表单噪声
_NOISE = re.compile(
    r"√|□|■|☑|适用\s*不适用|不适用\s*适用|是\s*否\s*不适用|"
    r"本公司(?:董事会|全体董事)保证|所载资料不存在|承担个别及连带责任|"
    r"公司需遵守.{0,60}?披露要求|参见.{0,20}第[一二三四五六七八九十]+节|"
    r"详见本报告|具体内容详见|单位[:：]\s*(?:元|万元|亿元|股)")

_SENT_SPLIT = re.compile(r"(?<=[。！？；])")


def clean_text(raw: str) -> str:
    """去页眉页脚 / 目录点线，保留正文结构。"""
    t = _TOC.sub(" ", raw)
    t = _HEADER.sub(" ", t)
    t = re.sub(r"[ \t\u00a0]+", " ", t)
    t = re.sub(r"\n{2,}", "\n", t)
    return t


def cjk_ratio(s: str) -> float:
    if not s:
        return 0.0
    cjk = sum(1 for ch in s if "\u4e00" <= ch <= "\u9fff")
    return cjk / len(s)


def is_informative(sent: str) -> bool:
    """判定是否为「可读的信息句」：过滤表格残渣、编号列表、声明套话。"""
    s = sent.strip()
    if not (24 <= len(s) <= 300):
        return False
    if cjk_ratio(s) < 0.45:
        return False
    if _NOISE.search(s):
        return False
    # 数字/符号密度过高 -> 多半是表格被抽成的一行
    digits = sum(1 for ch in s if ch.isdigit() or ch in ".,%-—")
    if digits / len(s) > 0.35:
        return False
    # 纯罗列（顿号过多且无谓语）
    if s.count("、") >= 6 and "。" not in s:
        return False
    if re.match(r"^[\d\s.、%－—-]+$", s):
        return False
    # 以编号开头的短残句（如「（ii）约人民币19,697百万元用于海外业务扩展；」）
    # 是被切碎的清单项，脱离上下文没有信息量
    if re.match(r"^[（(]\s*(?:[ivxIVX]{1,4}|[0-9]{1,2}|[a-z])\s*[）)]", s) and len(s) < 70:
        return False
    return True


def find_sections(text: str, patterns: list[str], min_pos: int = 0
                  ) -> list[tuple[int, int, str]]:
    """定位该类别的**全部**候选章节，返回 [(start, end, 标题原文)]（按位置升序）。

    单章节常常整段是表格（如「资产及负债状况分析」几乎全是数字），
    因此按 pattern 优先级收集多个章节，下游依次抽句直到凑够条数——
    这是「在原文里多找几处」，不是编造，摘录仍逐字来自年报。
    """
    hits: list[tuple[int, int, str]] = []
    seen: set[int] = set()
    for pat in patterns:
        for m in re.finditer(pat, text):
            if m.start() < min_pos or m.start() in seen:
                continue
            # 标题后若几乎没有中文，多半是目录残留或索引引用，跳过。
            # 但强章节标题（業務回顧/管理層討論與分析/企業管治…）即便局部中文少
            # 也视为真实章节（港股双语年报常见），不再误杀。目录已被 min_pos 排除。
            if not _STRONG_HEADS.search(m.group(0)) \
               and cjk_ratio(text[m.end():m.end() + 800]) < 0.04:
                continue
            seen.add(m.start())
            head = m.group(0)
            nxt = _NEXT_HEAD.search(text, m.start() + len(head) + 40)
            end = nxt.start() if nxt else min(len(text), m.start() + 12000)
            if end - m.start() < 120:
                end = min(len(text), m.start() + 4000)
            hits.append((m.start(), end, head.strip()))
            break       # 每个 pattern 只取首个正文命中
    hits.sort(key=lambda x: x[0])
    return hits


def extract_points(text: str, start: int, end: int, head_len: int,
                   limit: int, exist: list[dict]) -> list[dict]:
    """从章节区间抽取原文信息句，附字符偏移供核对。

    从标题之后开始切句，避免把章节标题本身当成提要内容。
    """
    begin = start + head_len
    seg = text[begin:end]
    points: list[dict] = []
    cursor = 0
    for sent in _SENT_SPLIT.split(seg):
        raw = sent
        s = sent.strip()
        cursor += len(raw)
        if not is_informative(s):
            continue
        s = re.sub(r"\s+", "", s)
        if any(s[:20] == p["text"][:20] for p in points + exist):
            continue
        points.append({"text": s, "offset": begin + cursor - len(raw)})
        if len(points) >= limit:
            break
    return points


def build_narrative(text: str, limits: dict | None = None) -> tuple[dict, list[str]]:
    """跑完五类抽取，返回 (sections, 未命中的类别 key 列表)。

    limits: 每类抽取条数上限；缺省用 SECTION_LIMITS（资金流向=8，其余=DEFAULT_LIMIT）。
    """
    limits = limits or SECTION_LIMITS
    body = clean_text(text)
    # 目录通常在前 5%，正文定位从其后开始，避免抓到目录行
    min_pos = min(len(body) // 20, 6000)
    sections: dict = {}
    missing: list[str] = []
    for key, label, pats in SECTION_DEFS:
        lim = limits.get(key, DEFAULT_LIMIT)
        hits = find_sections(body, pats, min_pos=min_pos)
        if not hits:
            sections[key] = {"label": label, "status": "not_found",
                             "heading": None, "points": []}
            missing.append(key)
            continue
        # 资金流向：先按 3×lim 抽取候选句，再用关键词筛掉离题内容（业务回顾/成本变动等），
        # 最后截断到 lim——既保证「更多资金变动原文」，又只保留真正相关的句。
        cand_limit = lim * 3 if key == "capital" else lim
        pts: list[dict] = []
        heads: list[str] = []
        for st, en, head in hits:
            if len(pts) >= cand_limit:
                break
            got = extract_points(body, st, en, len(head), cand_limit - len(pts), pts)
            if got:
                heads.append(re.sub(r"\s+", "", head))
                pts.extend(got)
        if key == "capital":
            pts = [p for p in pts
                   if CAPITAL_KW.search(p["text"])
                   and not CAPITAL_POLICY_NOISE.search(p["text"])
                   and not CAPITAL_RUNON.search(p["text"])]
            pts = pts[:lim]
        sections[key] = {
            "label": label,
            "status": "ok" if pts else "empty",
            "heading": " / ".join(heads) if heads
                       else re.sub(r"\s+", "", hits[0][2]),
            "points": pts,
        }
        if not pts:
            missing.append(key)
    return sections, missing


# --------------------------------------------------------------------------- #
# 数据装配
# --------------------------------------------------------------------------- #
def latest_annual(conn, symbol: str) -> dict | None:
    """取该股票最近一份年报（优先有可用正文的；都没有则返回最近一份元数据）。"""
    row = conn.execute(
        """SELECT d.doc_id, d.title, d.source, d.source_url, d.text_content,
                  d.text_status, d.text_chars, d.note,
                  f.ann_date, f.period, f.market
             FROM documents d JOIN filings f USING(doc_id)
            WHERE f.symbol=? AND f.filing_type='annual' AND d.text_status='ok'
            ORDER BY f.ann_date DESC LIMIT 1""", (symbol,)).fetchone()
    if row:
        return dict(row)
    row = conn.execute(
        """SELECT d.doc_id, d.title, d.source, d.source_url, d.text_content,
                  d.text_status, d.text_chars, d.note,
                  f.ann_date, f.period, f.market
             FROM documents d JOIN filings f USING(doc_id)
            WHERE f.symbol=? AND f.filing_type='annual'
            ORDER BY f.ann_date DESC LIMIT 1""", (symbol,)).fetchone()
    return dict(row) if row else None


def filing_index(conn, symbol: str, limit: int = 24) -> list[dict]:
    """该股票的定期报告原文索引（年报/半年报/季报），供前端「查看原文」。"""
    rows = conn.execute(
        """SELECT f.filing_type, f.period, f.ann_date, d.title, d.source,
                  d.source_url, d.text_status
             FROM filings f JOIN documents d USING(doc_id)
            WHERE f.symbol=? AND f.filing_type IN ('annual','interim','q1','q3')
            ORDER BY f.ann_date DESC LIMIT ?""", (symbol, limit)).fetchall()
    return [{
        "type": r["filing_type"],
        "period": r["period"],
        "annDate": r["ann_date"],
        "title": r["title"],
        "source": r["source"],
        "url": r["source_url"],
        "hasText": r["text_status"] == "ok",
    } for r in rows]


GAP_BY_STATUS = {
    "garbled": "年报 PDF 字体缺 Unicode 映射，抽取文本为乱码，无法摘录正文（已提供原文链接）",
    "empty": "年报 PDF 为扫描件、无文字层，无法摘录正文（已提供原文链接）",
    "failed": "年报 PDF 解析失败，无法摘录正文（已提供原文链接）",
    None: "年报 PDF 尚未归档到本地，无法摘录正文",
}


def process(conn, stock: dict, limits: dict | None = None) -> tuple[dict, str | None]:
    symbol = stock["symbol"]
    idx = filing_index(conn, symbol)
    doc = latest_annual(conn, symbol)
    if not doc:
        return ({"symbol": symbol, "name": stock.get("name"),
                 "market": stock.get("market"), "sections": {}, "filings": idx,
                 "status": "no_filing"},
                "未检索到该股票的年报归档记录")
    base = {
        "symbol": symbol,
        "name": stock.get("name"),
        "market": doc.get("market") or stock.get("market"),
        "title": doc.get("title"),
        "annDate": doc.get("ann_date"),
        "period": doc.get("period"),
        "source": doc.get("source"),
        "sourceUrl": doc.get("source_url"),
        "textChars": doc.get("text_chars"),
        "filings": idx,
    }
    if doc.get("text_status") != "ok" or not doc.get("text_content"):
        base["status"] = "no_text"
        base["sections"] = {}
        return base, GAP_BY_STATUS.get(doc.get("text_status"),
                                       GAP_BY_STATUS[None])
    sections, missing = build_narrative(doc["text_content"], limits)
    base["status"] = "ok"
    base["sections"] = sections
    gap = None
    if len(missing) == len(SECTION_DEFS):
        gap = "年报正文已归档，但五类章节均未能定位（该公司年报结构非标准）"
    return base, gap


def atomic_write(path: str, content: str) -> None:
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8", newline="\n") as f:
        f.write(content)
    os.replace(tmp, path)


def main() -> int:
    ap = argparse.ArgumentParser(description="年报五类关键提要抽取 -> js/report_narrative.js")
    ap.add_argument("--symbol", default="", help="只处理指定股票（逗号分隔）")
    ap.add_argument("--limit-points", type=int, default=4, help="每类最多抽几条（默认 4；capital 由 --limit-capital 覆盖）")
    ap.add_argument("--limit-capital", type=int, default=8, help="资金流向专项条数上限（默认 8，强化资金变动原文摘要）")
    ap.add_argument("--dry-run", action="store_true", help="只打印统计，不写文件")
    args = ap.parse_args()

    conn = adb.connect()
    adb.init_db(conn)
    stocks = universe.load_full_universe()
    if args.symbol:
        want = {s.strip().upper() for s in args.symbol.split(",") if s.strip()}
        stocks = [s for s in stocks if s["symbol"].upper() in want]

    # 每类条数上限：默认 4，capital 由 --limit-capital 覆盖（强化资金变动原文摘要）
    limits = {k: args.limit_points for k, _, _ in SECTION_DEFS}
    limits["capital"] = args.limit_capital

    by_symbol: dict = {}
    gaps: dict = {}
    stat = {"ok": 0, "no_text": 0, "no_filing": 0, "points": 0}
    for st in stocks:
        rec, gap = process(conn, st, limits)
        by_symbol[st["symbol"]] = rec
        if gap:
            gaps[st["symbol"]] = gap
        stat[rec["status"]] = stat.get(rec["status"], 0) + 1
        stat["points"] += sum(len(v.get("points") or [])
                              for v in (rec.get("sections") or {}).values())
    conn.close()

    payload = {
        "generated_at": datetime.datetime.now().isoformat(timespec="seconds"),
        "source": "年报原文（A股=巨潮资讯网 cninfo，港股=港交所披露易 hkexnews）",
        "method": "章节定位后逐句原文摘录，未做任何改写或概括；offset 为清洗后正文字符偏移",
        "sections": [{"key": k, "label": lb} for k, lb, _ in SECTION_DEFS],
        "coverage": stat,
        "gaps": gaps,
        "bySymbol": by_symbol,
    }
    js = ("// 由 gen_report_narrative.py 自动生成，请勿手改。\n"
          "// 内容为年报原文逐句摘录（不改写、不概括），抽不到的一律留空并在 gaps 标注。\n"
          "window.REPORT_NARRATIVE = "
          + json.dumps(payload, ensure_ascii=False, indent=1) + ";\n")

    print(json.dumps({"stocks": len(stocks), **stat,
                      "gaps": len(gaps), "bytes": len(js)},
                     ensure_ascii=False, indent=2))
    if args.dry_run:
        for sym, rec in list(by_symbol.items())[:3]:
            print("\n---", sym, rec.get("status"), rec.get("title"))
            for k, v in (rec.get("sections") or {}).items():
                print(f"  [{v['label']}] {v['status']} 标题={v.get('heading')}")
                for p in v["points"][:2]:
                    print("     ·", p["text"][:110])
        return 0
    os.makedirs(os.path.dirname(OUT_JS), exist_ok=True)
    atomic_write(OUT_JS, js)
    print("已写入", OUT_JS)
    return 0


if __name__ == "__main__":
    sys.exit(main())
