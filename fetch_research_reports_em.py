#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""fetch_research_reports_em.py — 研报结构化抓取（东财 A股 + 腾讯自选股 港股）

数据源（均免费、公开）：
  · A股  ：东方财富 reportapi —— 结构化字段（机构/作者/评级/目标价/3年EPS预测）
            + 真实 PDF 原文深链 pdf.dfcfw.com/pdf/H3_{infoCode}_1.pdf
            + 用 pypdf 解析真实 PDF，提取 核心观点/风险点/观察点（诚实源自原文）
  · 港股  ：腾讯自选股（MCP）data_report 列表（机构/评级/日期/标题）
            + data_dehydrated 按 target 匹配（核心观点 invest_points + 原文链接 content_url）
            —— 港股数据由 agent 通过 MCP 拉取后落盘 js/_tx_hk_reports.json / js/_tx_hk_dehydrated.json，
               本脚本读取合并（腾讯自选股是 MCP 工具，Python 不能直接调）

输出：js/research_reports.js（全局 const RESEARCH_REPORTS，结构与旧文件兼容，新增 pdfUrl / observationPoints）

铁律：
  · 绝不编造：缺字段以 None / 空数组表示，前端标「—」
  · 代理坑：本机 HTTP_PROXY/HTTPS_PROXY=127.0.0.1:7897 会让出站请求失败，必须 pop 后直连
  · 出网失败 → 该股票跳过，不伪造
"""
import os
import re
import sys
import io
import json
import time
import argparse
import datetime
import urllib.request
import urllib.error

HERE = os.path.dirname(os.path.abspath(__file__))
OUT_PATH = os.path.join(HERE, "js", "research_reports.js")
TX_HK_REPORTS = os.path.join(HERE, "js", "_tx_hk_reports.json")
TX_HK_DEHYD = os.path.join(HERE, "js", "_tx_hk_dehydrated.json")

# 代理坑：必须直连，否则 127.0.0.1:7897 拦截出站
for _k in ("HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy", "ALL_PROXY", "all_proxy"):
    os.environ.pop(_k, None)


# ── HTTP ──────────────────────────────────────────────────────────────────────
def http_get(url, headers=None, timeout=30):
    req = urllib.request.Request(url, headers=headers or {"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read()


def http_get_text(url, headers=None, timeout=30):
    return http_get(url, headers, timeout).decode("utf-8", "ignore")


def http_get_json(url, headers=None, timeout=30):
    return json.loads(http_get_text(url, headers, timeout))


# ── 东财 A股 ───────────────────────────────────────────────────────────────
EM_LIST = "https://reportapi.eastmoney.com/report/list"
EM_PDF = "https://pdf.dfcfw.com/pdf/H3_{infoCode}_1.pdf"


def em_list(code, begin="2023-01-01", end=None, page_size=20, max_pages=6):
    end = end or time.strftime("%Y-%m-%d")
    items = []
    for page in range(1, max_pages + 1):
        ts = int(time.time() * 1000)
        url = (f"{EM_LIST}?industryCode=*&pageSize={page_size}&industry=*&rating=*"
               f"&ratingChange=*&beginTime={begin}&endTime={end}&pageNo={page}"
               f"&fields=&qType=0&orgCode=&code={code}&_={ts}")
        try:
            d = http_get_json(url)
        except Exception as e:
            sys.stderr.write(f"[em_list {code}] page {page} failed: {e!r}\n")
            break
        chunk = (d.get("data") or []) if isinstance(d, dict) else []
        if not chunk:
            break
        items.extend(chunk)
        if len(chunk) < page_size:
            break
        time.sleep(0.25)
    return items


def em_pdf_url(info):
    ic = info.get("infoCode")
    return EM_PDF.format(infoCode=ic) if ic else None


def _to_float(v):
    if v is None:
        return None
    try:
        f = float(str(v).strip())
        if f != f:  # nan
            return None
        return round(f, 4)
    except Exception:
        return None


def _authors(raw):
    if not raw:
        return ""
    if isinstance(raw, str):
        return raw
    if isinstance(raw, list):
        out = []
        for a in raw:
            s = str(a)
            # 形如 '11000175821.曾朵红' → 曾朵红
            if "." in s:
                s = s.split(".", 1)[1]
            s = s.strip()
            if s:
                out.append(s)
        return "、".join(out)
    return ""


# ── PDF 解析（pypdf，A股研报无 CID 乱码） ─────────────────────────────────────
def pdf_extract_text(pdf_bytes):
    try:
        from pypdf import PdfReader
    except Exception:
        return ""
    try:
        r = PdfReader(io.BytesIO(pdf_bytes))
        return "\n".join((pg.extract_text() or "") for pg in r.pages)
    except Exception:
        return ""


def _clean_lines(text):
    """去掉图表垃圾行（纯数字/百分比/坐标/短横），保留可读中文段落。"""
    out = []
    for line in text.splitlines():
        s = line.strip()
        if not s:
            continue
        # 去掉明显是图表坐标/刻度的行
        if re.fullmatch(r"[\d.\-–—+/%\s]+", s):
            continue
        if re.fullmatch(r"\d{4}[/-]\d{1,2}[/-]\d{1,2}", s):
            continue
        out.append(s)
    return out


# PDF 常见项目符号 / 控制字符（清理，避免混入展示）
_BULLET_RE = re.compile(r"[\u2022\u2023\u2043\u2219\u25aa\u25a0\u25cf\u25a1\u25b8\u25b6\u25c0\u25c4\u2756\u2b25\u2b26\u25ab\u25fe\u25fd\u25fc\u25fb\u25d8\u25d9\u25cf\u26ab\u275a\u275b\u275c\u275d\u275e\u2024\u2027\u204c\u204d\u204e\u204f\u2051\u2052\u26b9\u26ba\u26bb\u26bc\u26bd\u26be\u300a\u300b\u00b7\u00d7\u22c5\u2212\u25ac\u25ad\u25ae\u25af\u25b0\u25b1\u25b2\u25b3\u25b4\u25b5\u25b6\u25b7]+")
# 风险/观察点里需排除的纯垃圾（图表日期轴、章节标题等）
_JUNK_RE = re.compile(r"^\d{1,2}/\d{1,2}([/\s]\d{1,2})*$|^\d{4}/\d{1,2}|[\d./\-–—+%,% ]{6,}$")


def _strip_bullets(s):
    return _BULLET_RE.sub("", s).strip()


def _is_junk_point(p):
    if _JUNK_RE.search(p):
        return True
    if len(p) >= 4 and len(re.sub(r"[\u4e00-\u9fff]", "", p)) / max(1, len(p)) > 0.6:
        # 非中文占比过高（图表坐标/英文代号）
        return True
    # boilerplate / 章节标题 / 指数标签 / 财务表头（绝非风险点或观察点）
    _BOILER = ("沪深300", "上证指数", "深证成指", "恒生指数", "中信一级", "申万",
               "请务必", "阅读正文", "免责", "声明", "资料来源", "数据来源", "分析师",
               "适当性", "投资者", "获利能力", "评级说明", "财务数据", "盈利预测",
               "估值方法", "目标价", "资产负债表", "利润表", "相关报告", "特别声明",
               "信息披露", "重要声明", "公司评级", "市净率", "股息率", "市盈率",
               "每股净资产", "股价与", "财务摘要", "主要财务", "投资评级", "交易数据",
               "股价表现", "估值比率")
    if any(b in p for b in _BOILER):
        return True
    if " | " in p or "｜" in p or "乘用车" in p:
        return True
    if p in ("财务摘要和估值指标", "盈利预测与估值", "投资评级说明", "公司评级", "相关结论", "主要财务数据", "风险提示"):
        return True
    if p.endswith("指标") or "摘要" in p:
        return True
    return False


# 段边界：风险提示/投资建议 之后的早停词（避免吞掉免责声明、财务表、分析师承诺等 boilerplate）
_STOP_RE = re.compile(
    r"(免责声明|免责条款|重要声明|特别声明|分析师声明|分析师承诺|投资评级说明|"
    r"公司评级|相关结论|相关研究报告|资料来源|数据来源|信息披露|盈利预测[与和]?估值|"
    r"财务数据|财务摘要|主要财务|每股净资产|市净率|股息率|市盈率|估值比率|获利能力|"
    r"投资评级|交易数据|一年股价|股价表现|相关数据|阅读正文|请务必|本文内容来自|评级说明|分析师)"
)


def extract_core_view(text):
    """投资建议 / 核心观点 / 我们认为 → 一段核心观点（紧邻段落，早停）。"""
    pats = [r"投资建议[：:]", r"核心观点[：:]", r"投资逻辑[：:]", r"我们认为"]
    for pat in pats:
        m = re.search(pat, text)
        if not m:
            continue
        seg = text[m.end():]
        stop = _STOP_RE.search(seg)
        snippet = seg[:stop.start()] if stop else seg[:400]
        lines = _clean_lines(snippet)
        body = _strip_bullets(" ".join(lines))
        body = re.sub(r"\s+", " ", body).strip()
        if len(body) > 260:
            cut = re.search(r"[。；;]", body[:260])
            body = body[: cut.end()] if cut else body[:260]
        if len(body) >= 25:
            return body
    return None


def extract_risk_points(text):
    """风险提示 → 风险点列表（仅紧邻段落，早停 + 垃圾过滤）。"""
    m = re.search(r"风险提示[：:]\s*", text)
    if not m:
        return None
    seg = text[m.end():]
    stop = _STOP_RE.search(seg)
    seg = seg[:stop.start()] if stop else seg[:400]
    seg = seg.replace("\n", " ").replace("\r", " ")
    parts = re.split(r"[；;。]+", seg)
    out, seen = [], set()
    for p in parts:
        p = re.sub(r"^[\d]+[.、)）\s]*", "", p.strip(" 。.　-–—\t"))
        p = _strip_bullets(p)
        if not p:
            continue
        if not (4 <= len(p) <= 60):
            continue
        if re.fullmatch(r"[\d.+\-/%]+", p):
            continue
        if _is_junk_point(p):
            continue
        if p not in seen:
            seen.add(p)
            out.append(p)
    return out if out else None


def extract_observation_points(text):
    """观察点 / 关注点 / 未来展望 → 可选观察点列表（保守，避免噪声）。"""
    heads = [r"观察点[：:]", r"关注点[：:]", r"未来展望[：:]", r"后续关注[：:]"]
    for h in heads:
        m = re.search(h, text)
        if not m:
            continue
        seg = text[m.end():]
        stop = _STOP_RE.search(seg)
        seg = seg[:stop.start()] if stop else seg[:360]
        seg = seg.replace("\n", " ").replace("\r", " ")
        parts = re.split(r"[；;。]+", seg)
        out, seen = [], set()
        for p in parts:
            p = re.sub(r"^[\d]+[.、)）\s]*", "", p.strip(" 。.　-–—\t"))
            p = _strip_bullets(p)
            if 4 <= len(p) <= 60 and not re.fullmatch(r"[\d.+\-/%]+", p) and not _is_junk_point(p) and p not in seen:
                seen.add(p)
                out.append(p)
        if out:
            return out
    return None


# ── 构建单篇（东财） ────────────────────────────────────────────────────────
def build_em_report(item, symbol, parse_pdf=True, pdf_cap=9999, parsed_count=None):
    info = item.get("infoCode")
    pdf_url = em_pdf_url(item) if info else None
    rating = item.get("emRatingName") or None
    rc = item.get("ratingChange")
    rating_change = None
    if rc in (1, "1"):
        rating_change = "上调"
    elif rc in (2, "2"):
        rating_change = "下调"
    elif rc in (3, "3"):
        rating_change = "维持"
    tp_t = _to_float(item.get("indvAimPriceT"))
    tp_l = _to_float(item.get("indvAimPriceL"))
    tp_val = tp_t if tp_t is not None else (tp_l if tp_l is not None else None)
    eps = {
        "thisYear": _to_float(item.get("predictThisYearEps")),
        "nextYear": _to_float(item.get("predictNextYearEps")),
        "nextTwoYear": _to_float(item.get("predictNextTwoYearEps")),
    }
    rep = {
        "id": info or f"{symbol}-{item.get('title','')[:20]}",
        "symbol": symbol,
        "institution": item.get("orgName") or (item.get("orgSName") or ""),
        "author": _authors(item.get("author")),
        "publishDate": (item.get("publishDate") or "")[:10],
        "rating": rating,
        "ratingChange": rating_change,
        "targetPrice": {"value": tp_val, "currency": "CNY"} if tp_val is not None else None,
        "eps": eps,
        "coreView": None,
        "riskPoints": None,
        "observationPoints": None,
        "pdfUrl": pdf_url,
        "textKind": "abstract",
        "reportType": item.get("reportType") or "company",
        "source": {
            "title": item.get("title") or "",
            "url": pdf_url or "",
            "docId": info or "",
            "rawText": "",
            "provider": "eastmoney",
        },
    }
    # 解析真实 PDF（核心观点/风险点/观察点）
    if parse_pdf and pdf_url and parsed_count is not None and parsed_count[0] < pdf_cap:
        try:
            raw = http_get(pdf_url, headers={
                "User-Agent": "Mozilla/5.0",
                "Referer": "https://reportapi.eastmoney.com/",
            }, timeout=40)
            txt = pdf_extract_text(raw)
            if txt:
                rep["source"]["rawText"] = txt[:6000]
                rep["textKind"] = "fulltext"
                cv = extract_core_view(txt)
                if cv:
                    rep["coreView"] = {"text": cv, "confidence": "high"}
                rp = extract_risk_points(txt)
                if rp:
                    rep["riskPoints"] = rp
                op = extract_observation_points(txt)
                if op:
                    rep["observationPoints"] = op
                parsed_count[0] += 1
            time.sleep(0.2)
        except Exception as e:
            sys.stderr.write(f"[pdf {info}] failed: {e!r}\n")
    return rep


# ── 港股（腾讯自选股，MCP 落盘） ──────────────────────────────────────────────
def load_tx_hk():
    hk = {}
    if os.path.exists(TX_HK_REPORTS):
        try:
            hk = json.load(open(TX_HK_REPORTS, encoding="utf-8")) or {}
        except Exception as e:
            sys.stderr.write(f"[tx_hk] load reports failed: {e!r}\n")
    dehyd = {}
    if os.path.exists(TX_HK_DEHYD):
        try:
            dehyd = json.load(open(TX_HK_DEHYD, encoding="utf-8")) or {}
        except Exception as e:
            sys.stderr.write(f"[tx_hk] load dehydrated failed: {e!r}\n")
    return hk, dehyd


def build_tx_hk_report(raw, symbol, dehyd_map):
    """raw: data_report 列表项；dehyd_map: symbol -> dehydrated 匹配项（核心观点/原文链）。"""
    title = raw.get("title") or ""
    inst = raw.get("institution") or ""
    if not inst:
        # 从标题解析【机构】
        m = re.search(r"【([^】]+)】", title)
        if m:
            inst = m.group(1)
    rating = raw.get("rating") or raw.get("tzpj") or None
    rep = {
        "id": raw.get("id") or f"{symbol}-{title[:20]}",
        "symbol": symbol,
        "institution": inst,
        "author": raw.get("author") or "",
        "publishDate": (raw.get("time") or "")[:10],
        "rating": rating,
        "ratingChange": None,
        "targetPrice": None,
        "eps": {"thisYear": None, "nextYear": None, "nextTwoYear": None},
        "coreView": None,
        "riskPoints": None,
        "observationPoints": None,
        "pdfUrl": None,
        "textKind": "dehydrated",
        "reportType": raw.get("reportType") or "company",
        "source": {
            "title": title,
            "url": "",
            "docId": raw.get("id") or "",
            "rawText": "",
            "provider": "tencent",
        },
    }
    # 脱水研报匹配：核心观点 + 原文链接
    dh = dehyd_map.get(symbol)
    if dh:
        rep["textKind"] = "dehydrated"
        if dh.get("coreView"):
            rep["coreView"] = {"text": dh["coreView"], "confidence": "mid"}
        if dh.get("riskPoints"):
            rep["riskPoints"] = dh["riskPoints"]
        if dh.get("pdfUrl"):
            rep["pdfUrl"] = dh["pdfUrl"]
            rep["source"]["url"] = dh["pdfUrl"]
    return rep


# ── 渲染（兼容旧结构） ────────────────────────────────────────────────────────
def update_coverage(data, total_default=16):
    meta = data.setdefault("meta", {})
    by_symbol = data.setdefault("bySymbol", {})
    meta.setdefault("source", "Eastmoney+Tencent")
    meta.setdefault("generator", "fetch_research_reports_em.py")
    total = meta.get("coverage", {}).get("total") or total_default
    covered = 0
    empty = 0
    for sym, entry in by_symbol.items():
        reps = entry.get("reports") or []
        if reps:
            covered += 1
        if entry.get("empty") or not reps:
            empty += 1
    meta["coverage"] = {
        "total": total,
        "covered": covered,
        "empty": empty,
        "withPdf": sum(1 for e in by_symbol.values() for r in (e.get("reports") or []) if r.get("pdfUrl")),
        "withCoreView": sum(1 for e in by_symbol.values() for r in (e.get("reports") or []) if (r.get("coreView") or {}).get("text")),
        "withRisk": sum(1 for e in by_symbol.values() for r in (e.get("reports") or []) if r.get("riskPoints")),
    }


def render_js(data):
    meta = data.setdefault("meta", {})
    meta["generatedAt"] = datetime.datetime.now().isoformat(timespec="seconds")
    meta.setdefault("source", "Eastmoney+Tencent")
    meta.setdefault("generator", "fetch_research_reports_em.py")
    return ("const RESEARCH_REPORTS = " + json.dumps(data, ensure_ascii=False, indent=2) + ";\n")


# ── 主流程 ──────────────────────────────────────────────────────────────────
def main():
    ap = argparse.ArgumentParser(description="研报结构化抓取（东财A股 + 腾讯港股）")
    ap.add_argument("--symbol", default="", help="单只股票代码（如 002594.SZ / 00700.HK），测试用")
    ap.add_argument("--all", action="store_true", help="遍历全量宇宙")
    ap.add_argument("--begin", default="2023-01-01", help="东财起始日期")
    ap.add_argument("--pdf-cap", type=int, default=15, help="每只A股最多解析PDF篇数（默认15，平衡成本；pdfUrl 对所有篇都生成，仅核心观点等文本受此限）")
    ap.add_argument("--dry", action="store_true", help="只打印统计，不写文件")
    ap.add_argument("--merge", action="store_true", help="保留旧文件中本次未覆盖的股票（默认不合并，产出干净东财+腾讯数据）")
    args = ap.parse_args()

    # 载入宇宙
    try:
        import universe
        uni = universe.load_full_universe()
    except Exception as e:
        sys.stderr.write(f"load universe failed: {e!r}\n")
        uni = []
    if args.symbol:
        targets = [{"symbol": args.symbol, "name": args.symbol, "market": ("hk" if args.symbol.endswith(".HK") else "a"), "code": args.symbol.split(".")[0]}]
    else:
        targets = uni

    a_stocks = [t for t in targets if (t.get("market") or "a") == "a" and not str(t.get("symbol", "")).upper().endswith(".HK")]
    hk_stocks = [t for t in targets if str(t.get("symbol", "")).upper().endswith(".HK")]

    by_symbol = {}
    parsed_count = [0]

    # A股：东财
    for t in a_stocks:
        sym = t["symbol"]
        code = sym.split(".")[0]
        items = em_list(code, begin=args.begin)
        if not items:
            sys.stderr.write(f"[A] {sym} 东财无数据\n")
            continue
        reps = [build_em_report(it, sym, parse_pdf=True, pdf_cap=args.pdf_cap, parsed_count=parsed_count) for it in items]
        # 去重（同 infoCode）
        seen = set()
        uniq = []
        for r in reps:
            if r["id"] in seen:
                continue
            seen.add(r["id"])
            uniq.append(r)
        by_symbol[sym] = {"reports": uniq, "empty": len(uniq) == 0}
        print(f"[A] {sym} {t.get('name','')}: {len(uniq)} 篇（已解析PDF {parsed_count[0]}）")

    # 港股：腾讯（MCP 落盘）
    if hk_stocks:
        hk_raw, dehyd = load_tx_hk()
        # dehyd map: symbol -> {coreView, riskPoints, pdfUrl}
        dehyd_map = {}
        for sym, dh in (dehyd or {}).items():
            if dh:
                dehyd_map[sym] = dh
        for t in hk_stocks:
            sym = t["symbol"]
            raw_list = [r for r in ((hk_raw.get(sym) or {}).get("reports") or [])
                        if (r.get("tzpj") or r.get("rating"))]  # 过滤 rekSN 新闻/周报（无评级非研报）
            if not raw_list:
                sys.stderr.write(f"[HK] {sym} 腾讯无数据\n")
                continue
            reps = [build_tx_hk_report(r, sym, dehyd_map) for r in raw_list]
            by_symbol[sym] = {"reports": reps, "empty": len(reps) == 0}
            print(f"[HK] {sym} {t.get('name','')}: {len(reps)} 篇")

    # 合并已有数据（仅 --merge 时，保留本次未覆盖的股票；默认不合并，产出干净东财+腾讯数据）
    if args.merge and os.path.exists(OUT_PATH) and not args.dry:
        try:
            old = json.loads(re.search(r"const RESEARCH_REPORTS\s*=\s*(\{.*?\})\s*;",
                                       open(OUT_PATH, encoding="utf-8").read(), re.DOTALL).group(1))
            for sym, entry in (old.get("bySymbol") or {}).items():
                if sym not in by_symbol:
                    by_symbol[sym] = entry
        except Exception:
            pass

    data = {"meta": {}, "bySymbol": by_symbol}
    update_coverage(data, total_default=max(16, len(targets)))
    if args.dry:
        print(json.dumps(data["meta"]["coverage"], ensure_ascii=False, indent=2))
        return
    tmp = OUT_PATH + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        f.write(render_js(data))
    os.replace(tmp, OUT_PATH)
    print("WROTE", OUT_PATH, "| coverage:", json.dumps(data["meta"]["coverage"], ensure_ascii=False))


if __name__ == "__main__":
    main()
