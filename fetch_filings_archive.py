#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""StockInsight 定期报告（财报）完整归档抓取。

数据源（均为公开免费的法定披露源，项目红线：绝不接付费源）
------------------------------------------------------------
* **A 股** —— 巨潮资讯网 cninfo（证监会指定披露平台）
  - 检索：POST http://www.cninfo.com.cn/new/hisAnnouncement/query
  - orgId：POST http://www.cninfo.com.cn/new/information/topSearch/query
  - PDF  ：http://static.cninfo.com.cn/{adjunctUrl}
* **港股** —— 港交所披露易 hkexnews（法定披露源）
  - stockId：GET https://www1.hkexnews.hk/search/prefix.do
  - 检索   ：GET https://www1.hkexnews.hk/search/titleSearchServlet.do
  - PDF    ：https://www1.hkexnews.hk{FILE_LINK}

设计要点
--------
1. **增量**：按 (symbol, data_type) 读写水位，只抓水位之后的新增；重叠 1 天防边界丢失。
2. **幂等**：已入库且 pdf_status='ok' 的文档跳过重复下载；重复运行新增数为 0。
3. **诚实**：抓不到就留 NULL + note 标注，绝不编造、绝不用 A 股口径冒充港股。
4. **一视同仁**：A 股与港股同等对待，区别仅在数据源，不在覆盖深度。

用法
----
    python fetch_filings_archive.py --symbol 600519.SH --years 5
    python fetch_filings_archive.py --market a --limit 10
    python fetch_filings_archive.py --no-text          # 只下 PDF，跳过慢速文本抽取
"""

from __future__ import annotations

import argparse
import datetime
import json
import os
import re
import sys
import time

import requests

# 去代理：本机 HTTP_PROXY/HTTPS_PROXY=127.0.0.1:7897 会让出站请求全部失败
os.environ.pop("HTTP_PROXY", None)
os.environ.pop("HTTPS_PROXY", None)

sys.stdout.reconfigure(encoding="utf-8")

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

import archive_db as adb  # noqa: E402
import universe  # noqa: E402

# --------------------------------------------------------------------------- #
# 常量
# --------------------------------------------------------------------------- #
UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36")

CNINFO_SEARCH = "http://www.cninfo.com.cn/new/information/topSearch/query"
CNINFO_QUERY = "http://www.cninfo.com.cn/new/hisAnnouncement/query"
CNINFO_PDF = "http://static.cninfo.com.cn/"

HKEX_PREFIX = "https://www1.hkexnews.hk/search/prefix.do"
HKEX_QUERY = "https://www1.hkexnews.hk/search/titleSearchServlet.do"
HKEX_HOST = "https://www1.hkexnews.hk"

CNINFO_HEADERS = {
    "User-Agent": UA,
    "Content-Type": "application/x-www-form-urlencoded",
    "Referer": "http://www.cninfo.com.cn/",
    "Accept": "application/json, text/plain, */*",
    "Accept-Language": "zh-CN,zh;q=0.9",
}

HKEX_HEADERS = {
    "User-Agent": UA,
    "Referer": "https://www1.hkexnews.hk/search/titlesearch.xhtml?lang=zh",
    "Accept": "application/json, text/plain, */*",
    "Accept-Language": "zh-CN,zh;q=0.9",
}

# 巨潮定期报告分类（实测仅对 A 股 column=sse/szse 生效；港股 column=hke 会忽略 category）
CNINFO_CATEGORIES = ("category_ndbg_szsh;category_bndbg_szsh;"
                     "category_yjdbg_szsh;category_sjdbg_szsh")

# 港交所「财务报表/环境、社会及管治资料」大类 —— 覆盖年报 + 中期报告
HKEX_T1CODE = "40000"

MAX_RETRY = 2
PAGE_SIZE = 30          # 巨潮实测硬上限 30，传更大值无效
MAX_PAGES = 60          # 单只股票翻页安全上限，防死循环

# 非正文定期报告的排除关键词（摘要/英文版/更正/取消/审计报告单行本等）
_EXCLUDE_PAT = re.compile(
    r"摘要|英文版|英文|English|更正|更新后|已取消|取消|補充|补充|"
    r"提示性公告|说明|說明|附件|单行本|單行本|ESG|環境、社會|环境、社会|"
    r"社會責任|社会责任|可持續|可持续",
    re.IGNORECASE,
)

# 定期报告正文识别（A 股简体 / 港股繁体两套口径）
_ANNUAL_PAT = re.compile(r"年度报告|年度報告|年报|年報|財務年度報告|财务年度报告|Annual\s*Report", re.I)
_INTERIM_PAT = re.compile(r"半年度报告|半年度報告|半年报|半年報|中期报告|中期報告|Interim\s*Report", re.I)
_Q1_PAT = re.compile(r"第一季度报告|第一季度報告|一季度报告|一季度報告|第一季報|一季报", re.I)
_Q3_PAT = re.compile(r"第三季度报告|第三季度報告|三季度报告|三季度報告|第三季報|三季报", re.I)

_INTERRUPTED = False


# --------------------------------------------------------------------------- #
# 通用工具
# --------------------------------------------------------------------------- #
def log(msg: str) -> None:
    """带时间戳的进度输出（立即 flush，便于长任务观察）。"""
    print(f"[{datetime.datetime.now():%H:%M:%S}] {msg}", flush=True)


def ts_to_date(ms) -> str | None:
    """巨潮毫秒时间戳 -> YYYY-MM-DD；无法解析返回 None（不猜）。"""
    try:
        return datetime.datetime.fromtimestamp(int(ms) / 1000).strftime("%Y-%m-%d")
    except Exception:
        return None


def hkex_dt_to_date(s: str) -> str | None:
    """港交所 'DD/MM/YYYY HH:MM' -> YYYY-MM-DD；无法解析返回 None。"""
    if not s:
        return None
    m = re.match(r"(\d{2})/(\d{2})/(\d{4})", str(s).strip())
    if not m:
        return None
    d, mo, y = m.groups()
    try:
        return datetime.date(int(y), int(mo), int(d)).isoformat()
    except ValueError:
        return None


def safe_filename(name: str, maxlen: int = 90) -> str:
    """把标题净化成合法文件名（去除路径分隔符与控制字符）。"""
    cleaned = re.sub(r'[\\/:*?"<>|\r\n\t]+', "_", str(name or "")).strip(" ._")
    cleaned = re.sub(r"_{2,}", "_", cleaned)
    return (cleaned or "untitled")[:maxlen]


def http_post(url: str, data: dict, headers: dict, timeout: int = 30):
    """带重试的 POST；全部失败返回 None（由调用方如实标注失败）。"""
    for attempt in range(MAX_RETRY + 1):
        if _INTERRUPTED:
            return None
        try:
            resp = requests.post(url, data=data, headers=headers, timeout=timeout)
            if resp.status_code == 200:
                return resp
            log(f"    HTTP {resp.status_code} (第 {attempt + 1} 次) {url}")
        except Exception as exc:
            log(f"    请求异常 (第 {attempt + 1} 次): {type(exc).__name__} {exc}")
        if attempt < MAX_RETRY:
            time.sleep(1.5 * (attempt + 1))
    return None


def http_get(url: str, headers: dict, params: dict | None = None, timeout: int = 30):
    """带重试的 GET；全部失败返回 None。"""
    for attempt in range(MAX_RETRY + 1):
        if _INTERRUPTED:
            return None
        try:
            resp = requests.get(url, params=params, headers=headers, timeout=timeout)
            if resp.status_code == 200:
                return resp
            log(f"    HTTP {resp.status_code} (第 {attempt + 1} 次) {url}")
        except Exception as exc:
            log(f"    请求异常 (第 {attempt + 1} 次): {type(exc).__name__} {exc}")
        if attempt < MAX_RETRY:
            time.sleep(1.5 * (attempt + 1))
    return None


# --------------------------------------------------------------------------- #
# 标题解析：filing_type 归类 + period 推断
# --------------------------------------------------------------------------- #
def classify_filing(title: str) -> str:
    """从公告标题识别定期报告类型。

    返回 annual | interim | q1 | q3 | other。

    策略说明：摘要 / 英文版 / 更正 / ESG 等**非正文**一律归为 'other'（仍然归档，
    保留完整披露轨迹），下游按 filing_type != 'other' 即可拿到「财报正文」。
    这样既不丢历史，也不会让摘要污染正文口径。
    """
    t = str(title or "").strip()
    if not t:
        return "other"
    if _EXCLUDE_PAT.search(t):
        return "other"
    # 季报要先判：标题里同时含「2025年第三季度报告」这类年份+季度
    if _Q1_PAT.search(t):
        return "q1"
    if _Q3_PAT.search(t):
        return "q3"
    if _INTERIM_PAT.search(t):
        return "interim"
    if _ANNUAL_PAT.search(t):
        return "annual"
    return "other"


def _extract_year(title: str, ann_date: str | None) -> int | None:
    """从标题抽取**报告期年份**（4 位数字）。

    年报标题里的年份是报告期年份而非公告年份（如「2025年年度报告」于 2026-04 公告）。
    标题里没有年份则回退到公告日推断；都推不出返回 None（不猜）。
    """
    years = [int(y) for y in re.findall(r"(20\d{2})", str(title or ""))]
    if years:
        # 多个年份时取最小（如「2025年年度报告（2026年修订）」应取 2025）
        return min(years)
    return None


def infer_period(title: str, filing_type: str, ann_date: str | None,
                 market: str = "a") -> str | None:
    """推断报告期 YYYYMMDD；推断不了返回 None（诚实留空，绝不猜）。

    港股例外：各公司财年截止日不同（如阿里 2026 财年实为 2025-04~2026-03），
    标题只给「XX 财务年度」，**无法从标题可靠推断截止日** -> 一律返回 None，
    下游排序改用公告日 ann_date。硬凑 1231 属于编造，违反项目数据铁律。
    """
    if filing_type not in ("annual", "interim", "q1", "q3"):
        return None
    if market == "hk":
        return None
    year = _extract_year(title, ann_date)
    if year is None:
        # 标题无年份：用公告日回推。年报/一季报通常次年或当年 Q1~Q2 披露。
        if not ann_date:
            return None
        try:
            ad = datetime.date.fromisoformat(ann_date)
        except ValueError:
            return None
        if filing_type == "annual":
            # 年报在报告期次年 1-6 月披露 -> 报告期为上一年
            year = ad.year - 1 if ad.month <= 6 else ad.year
        elif filing_type == "q1":
            year = ad.year
        elif filing_type == "interim":
            year = ad.year
        elif filing_type == "q3":
            year = ad.year
        else:
            return None
    suffix = {"annual": "1231", "interim": "0630", "q1": "0331", "q3": "0930"}
    tail = suffix.get(filing_type)
    if not tail:
        return None
    return f"{year}{tail}"


def build_session() -> requests.Session:
    """统一 Session：关闭 trust_env，彻底规避本机代理污染。"""
    s = requests.Session()
    s.trust_env = False
    return s


# --------------------------------------------------------------------------- #
# A 股：巨潮资讯网 cninfo
# --------------------------------------------------------------------------- #
def cninfo_org_id(session: requests.Session, code: str) -> tuple[str | None, str]:
    """查询巨潮内部 orgId；查不到返回 (None, column)。

    column 由代码前缀判定：0/3 开头 -> szse（深市），其余 -> sse（沪市）。
    """
    column = "szse" if str(code).startswith(("0", "3")) else "sse"
    resp = http_post(CNINFO_SEARCH, {"keyWord": code, "maxNum": 10},
                     CNINFO_HEADERS)
    if resp is None:
        return None, column
    try:
        items = resp.json()
    except Exception:
        return None, column
    if not isinstance(items, list) or not items:
        return None, column
    for it in items:
        if str(it.get("code")) == str(code):
            return it.get("orgId"), column
    return items[0].get("orgId"), column


def cninfo_list(session: requests.Session, code: str, org_id: str, column: str,
                begin_date: str, end_date: str, sleep: float
                ) -> tuple[list[dict], bool, str | None]:
    """翻页拉取 A 股定期报告列表。

    返回 (records, incomplete, reason)。任何一页失败即标 incomplete，
    水位不推进，下轮重抓（宁可重复也不丢历史）。
    """
    records: list[dict] = []
    incomplete = False
    reason = None
    seen: set[str] = set()
    page = 1
    while page <= MAX_PAGES:
        if _INTERRUPTED:
            return records, True, "用户中断"
        payload = {
            "stock": f"{code},{org_id}",
            "tabName": "fulltext",
            "pageSize": PAGE_SIZE,
            "pageNum": page,
            "column": column,
            "category": CNINFO_CATEGORIES,
            "plate": "",
            "seDate": f"{begin_date}~{end_date}",
            "searchkey": "",
            "secid": "",
            "sortName": "",
            "sortType": "",
            "isHLtitle": "true",
        }
        resp = http_post(CNINFO_QUERY, payload, CNINFO_HEADERS)
        if resp is None:
            incomplete = True
            reason = f"第 {page} 页请求失败"
            break
        try:
            data = resp.json()
        except Exception:
            incomplete = True
            reason = f"第 {page} 页响应非 JSON"
            break
        anns = data.get("announcements") or []
        for a in anns:
            ann_id = str(a.get("announcementId") or "").strip()
            adj = (a.get("adjunctUrl") or "").strip()
            if not ann_id or not adj or ann_id in seen:
                continue
            seen.add(ann_id)
            title = re.sub(r"<[^>]+>", "", str(a.get("announcementTitle") or "")).strip()
            records.append({
                "ann_id": ann_id,
                "title": title,
                "ann_date": ts_to_date(a.get("announcementTime")),
                "pdf_url": CNINFO_PDF + adj.lstrip("/"),
                "org_id": org_id,
            })
        if not data.get("hasMore") or not anns:
            break
        page += 1
        time.sleep(sleep)
    else:
        incomplete = True
        reason = f"翻页超过安全上限 {MAX_PAGES} 页"
    return records, incomplete, reason


# --------------------------------------------------------------------------- #
# 港股：港交所披露易 hkexnews
# --------------------------------------------------------------------------- #
def hkex_stock_id(session: requests.Session, code: str) -> str | None:
    """把港股代码换成披露易内部 stockId；查不到返回 None。"""
    code5 = str(code).zfill(5)
    resp = http_get(HKEX_PREFIX, HKEX_HEADERS, params={
        "callback": "callback", "lang": "ZH", "type": "A",
        "name": code5, "market": "SEHK",
    })
    if resp is None:
        return None
    text = resp.text.strip()
    m = re.search(r"\{.*\}", text, re.S)
    if not m:
        return None
    try:
        data = json.loads(m.group(0))
    except Exception:
        return None
    for item in data.get("stockInfo") or []:
        if str(item.get("code") or "").zfill(5) == code5:
            return str(item.get("stockId"))
    infos = data.get("stockInfo") or []
    return str(infos[0].get("stockId")) if infos else None


def hkex_list(session: requests.Session, stock_id: str, begin_date: str,
              end_date: str) -> tuple[list[dict], bool, str | None]:
    """拉取港股定期报告列表（t1code=40000 财务报表大类）。"""
    # 实测：日期参数名必须是 fromDate/toDate（写成 from/to 会被忽略，只返回最近数条）；
    # t1code=40000（财务报表大类）可一次覆盖年报+中期报告，t2Gcode 必须留 -2（填具体子类返回 0 条）。
    params = {
        "lang": "ZH",
        "category": "0",
        "market": "SEHK",
        "searchType": "1",
        "documentType": "-1",
        "t1code": HKEX_T1CODE,
        "t2Gcode": "-2",
        "t2code": "-2",
        "stockId": stock_id,
        "fromDate": begin_date.replace("-", ""),
        "toDate": end_date.replace("-", ""),
        "sortDir": "0",
        "sortByOptions": "DateTime",
        "title": "",
        "rowRange": "100",
    }
    resp = http_get(HKEX_QUERY, HKEX_HEADERS, params=params)
    if resp is None:
        return [], True, "披露易检索请求失败"
    try:
        payload = resp.json()
        if isinstance(payload, str):
            payload = json.loads(payload)
    except Exception:
        return [], True, "披露易响应非 JSON"
    raw = payload.get("result")
    if isinstance(raw, str):
        try:
            rows = json.loads(raw)
        except Exception:
            return [], True, "披露易 result 解析失败"
    else:
        rows = raw or []
    records = []
    for r in rows:
        link = (r.get("FILE_LINK") or "").strip()
        news_id = str(r.get("NEWS_ID") or "").strip()
        if not link:
            continue
        title = re.sub(r"<[^>]+>", "", str(r.get("TITLE") or "")).strip()
        records.append({
            "ann_id": news_id or re.sub(r"\W+", "", link)[-20:],
            "title": title,
            "ann_date": hkex_dt_to_date(r.get("DATE_TIME")),
            "pdf_url": HKEX_HOST + link if link.startswith("/") else link,
            "org_id": stock_id,
        })
    # 披露易 hasNextRow 为 True 说明还有更多（rowRange=100 通常已足够覆盖 5 年定期报告）
    more = bool(payload.get("hasNextRow"))
    return records, more, ("披露易结果被 rowRange 截断" if more else None)


# --------------------------------------------------------------------------- #
# 单条公告入库
# --------------------------------------------------------------------------- #
def want_this(filing_type: str, scope: str) -> bool:
    """按 scope 判断是否需要下载 PDF / 抽取文本。

    scope: none（都不要）| annual（只要年报正文）| body（年报+半年报+季报正文）| all（含 other）
    """
    if scope == "none":
        return False
    if scope == "all":
        return True
    if scope == "body":
        return filing_type in ("annual", "interim", "q1", "q3")
    return filing_type == "annual"


def ingest_filing(conn, session: requests.Session, symbol: str, market: str,
                  rec: dict, pdf_scope: str, text_scope: str,
                  sleep: float) -> dict:
    """归档单份定期报告。

    始终写入元数据（即便不下 PDF），保证前端至少能给出**原文链接**；
    PDF / 文本按 scope 决定是否落地。任何失败都如实标注，绝不编造。
    """
    st = {"new_doc": 0, "new_pdf": 0, "new_text": 0, "skipped": 0, "failed": 0}
    doc_id = "filing:%s:%s" % (market, rec["ann_id"])
    title = rec.get("title") or ""
    ftype = classify_filing(title)
    period = infer_period(title, ftype, rec.get("ann_date"), market=market)
    source = "cninfo" if market == "a" else "hkex"

    existing = adb.get_document(conn, doc_id)
    is_new = adb.upsert_document(
        conn, doc_id=doc_id, doc_kind=adb.KIND_FILING, symbol=symbol,
        title=title, publish_date=rec.get("ann_date"), source=source,
        source_url=rec.get("pdf_url"), commit=False)
    adb.upsert_filing(conn, doc_id=doc_id, symbol=symbol,
                      ann_date=rec.get("ann_date"), title=title,
                      filing_type=ftype, period=period,
                      announcement_id=rec["ann_id"], org_id=rec.get("org_id"),
                      market=market, commit=False)
    st["new_doc"] = 1 if is_new else 0

    need_pdf = want_this(ftype, pdf_scope)
    need_text = want_this(ftype, text_scope)
    have_pdf = bool(existing and existing.get("pdf_status") == "ok"
                    and existing.get("pdf_path"))
    have_text = bool(existing and existing.get("text_status") == "ok")

    if not need_pdf and not need_text:
        st["skipped"] = 1
        conn.commit()
        return st
    if have_pdf and (have_text or not need_text):
        st["skipped"] = 1
        conn.commit()
        return st

    pdf_path = existing.get("pdf_path") if have_pdf else None
    if not have_pdf:
        resp = http_get(rec["pdf_url"], {"User-Agent": UA,
                                         "Referer": "http://www.cninfo.com.cn/"
                                         if market == "a" else HKEX_HOST},
                        timeout=180)
        if resp is None or not resp.content[:5].startswith(b"%PDF"):
            adb.upsert_document(conn, doc_id=doc_id, doc_kind=adb.KIND_FILING,
                                symbol=symbol, pdf_status="failed",
                                note="PDF 下载失败或返回非 PDF 内容", commit=True)
            st["failed"] = 1
            return st
        fname = safe_filename("%s_%s_%s" % (rec.get("ann_date") or "nodate",
                                            ftype, title)) + ".pdf"
        pdf_path, nbytes, sha = adb.save_pdf(adb.KIND_FILING, symbol, fname,
                                             resp.content)
        adb.upsert_document(conn, doc_id=doc_id, doc_kind=adb.KIND_FILING,
                            symbol=symbol, pdf_path=pdf_path, pdf_bytes=nbytes,
                            pdf_sha256=sha, pdf_status="ok", commit=False)
        st["new_pdf"] = 1
        time.sleep(sleep)

    if need_text and not have_text and pdf_path:
        text, status = adb.extract_pdf_text(pdf_path, max_pages=400)
        notes = {
            "ok": None,
            "garbled": "PDF 字体缺 ToUnicode 映射，抽取文本为 CID 乱码，正文不可用（仅保留原文链接）",
            "empty": "PDF 无文字层（扫描件），无法抽取正文",
            "failed": "pypdf 解析失败（加密或文件损坏）",
        }
        adb.upsert_document(
            conn, doc_id=doc_id, doc_kind=adb.KIND_FILING, symbol=symbol,
            text_content=text, text_chars=len(text) if text else 0,
            text_status=status, note=notes.get(status), commit=False)
        if status == "ok":
            st["new_text"] = 1
        elif status != "garbled":
            # garbled 是该 PDF 的固有属性（重抓也一样），不计失败、不阻塞水位推进，
            # 否则每轮都会白重抽同一份坏文件。
            st["failed"] = 1
    conn.commit()
    return st


# --------------------------------------------------------------------------- #
# 单只股票处理
# --------------------------------------------------------------------------- #
def process_symbol(conn, session: requests.Session, stock: dict, args) -> dict:
    """处理一只股票的定期报告归档。A 股走巨潮，港股走披露易，一视同仁。"""
    symbol = stock["symbol"]
    code = stock.get("code") or symbol.split(".")[0]
    market = "hk" if (stock.get("market") == "hk" or symbol.endswith(".HK")) else "a"
    data_type = adb.DT_FILING_A if market == "a" else adb.DT_FILING_HK
    summary = {"symbol": symbol, "name": stock.get("name") or symbol,
               "market": market, "listed": 0, "new_docs": 0, "new_pdfs": 0,
               "new_texts": 0, "skipped": 0, "failed": 0,
               "status": "ok", "note": None}

    today = datetime.date.today()
    end_date = today.isoformat()
    wm = adb.get_watermark(conn, symbol, data_type)
    last_date = wm.get("last_date")
    if last_date:
        try:
            # 兼容两种返回：MySQL DATE 列直接返回 datetime.date 对象，或 SQLite/字符串
            base = last_date if isinstance(last_date, datetime.date) else datetime.date.fromisoformat(str(last_date))
        except (ValueError, TypeError):
            base = today - datetime.timedelta(days=365 * args.years)
        begin = base - datetime.timedelta(days=max(0, args.overlap_days))
    else:
        begin = today - datetime.timedelta(days=365 * args.years)
    begin_date = begin.isoformat()

    if market == "a":
        org_id, column = cninfo_org_id(session, code)
        if not org_id:
            note = "巨潮未检索到 orgId（代码 %s）" % code
            adb.set_watermark(conn, symbol, data_type, last_date=None,
                              added=0, status="failed", error=note)
            summary.update(status="failed", note=note)
            return summary
        records, incomplete, reason = cninfo_list(
            session, code, org_id, column, begin_date, end_date, args.sleep)
    else:
        sid = hkex_stock_id(session, code)
        if not sid:
            note = "披露易未检索到 stockId（代码 %s）" % code
            adb.set_watermark(conn, symbol, data_type, last_date=None,
                              added=0, status="failed", error=note)
            summary.update(status="failed", note=note)
            return summary
        records, incomplete, reason = hkex_list(session, sid, begin_date, end_date)

    summary["listed"] = len(records)

    # 年报按公告日倒序。PDF 与全文都只对最近 N 份年报做：
    #   * 单份年报 PDF 约 5-10MB，全宇宙 5 年会到 GB 级；
    #   * pypdf 抽全文单份约 20-30s。
    # 未下载的历史年报仍写入元数据与 source_url，前端照样能给出原文链接（不缺功能）。
    annuals = [r for r in records if classify_filing(r.get("title") or "") == "annual"]
    annuals.sort(key=lambda r: r.get("ann_date") or "", reverse=True)
    pdf_allow = {id(r) for r in annuals[:max(0, args.max_annual_pdf)]} \
        if args.pdf_scope == "annual" else None
    text_allow = {id(r) for r in annuals[:max(0, args.max_annual_text)]} \
        if args.text_scope == "annual" else None

    max_date = None
    for rec in records:
        if _INTERRUPTED:
            incomplete = True
            reason = "用户中断"
            break
        pscope = args.pdf_scope
        if pdf_allow is not None and id(rec) not in pdf_allow:
            pscope = "none"
        tscope = args.text_scope
        if text_allow is not None and id(rec) not in text_allow:
            tscope = "none"
        stt = ingest_filing(conn, session, symbol, market, rec,
                            pdf_scope=pscope, text_scope=tscope,
                            sleep=args.sleep)
        summary["new_docs"] += stt["new_doc"]
        summary["new_pdfs"] += stt["new_pdf"]
        summary["new_texts"] += stt["new_text"]
        summary["skipped"] += stt["skipped"]
        summary["failed"] += stt["failed"]
        d = rec.get("ann_date")
        if isinstance(d, datetime.date):
            d = d.isoformat()
        if d and (max_date is None or d > max_date):
            max_date = d

    conn.commit()

    if incomplete:
        status, advance, err = "partial", None, reason or "本轮未抓全窗口，水位不推进"
    elif summary["failed"]:
        status, advance, err = ("partial", max_date,
                                "%d 份 PDF 下载/抽取失败" % summary["failed"])
    else:
        status, advance, err = "ok", max_date, None
    summary["status"] = status
    summary["note"] = err
    adb.set_watermark(conn, symbol, data_type, last_date=advance,
                      added=summary["new_docs"], status=status, error=err)
    return summary


# --------------------------------------------------------------------------- #
# 主入口
# --------------------------------------------------------------------------- #
def select_stocks(args) -> list[dict]:
    """默认全量宇宙（A 股 + 港股一视同仁），区别只在数据源。"""
    stocks = universe.load_full_universe()
    if args.symbol:
        wanted = {s.strip().upper() for s in args.symbol.split(",") if s.strip()}
        picked = [s for s in stocks if s["symbol"].upper() in wanted]
        found = {s["symbol"].upper() for s in picked}
        for sym in sorted(wanted - found):
            picked.append({"symbol": sym, "name": sym,
                           "market": "hk" if sym.endswith(".HK") else "a",
                           "code": sym.split(".")[0]})
        stocks = picked
    if args.market in ("a", "hk"):
        stocks = [s for s in stocks
                  if (s.get("market") or ("hk" if s["symbol"].endswith(".HK") else "a"))
                  == args.market]
    if args.limit and args.limit > 0:
        stocks = stocks[:args.limit]
    return stocks


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(
        description="定期报告完整归档（巨潮 A 股 + 披露易港股 -> archive.db + PDF + 全文）")
    p.add_argument("--symbol", default="", help="只处理指定股票（逗号分隔）")
    p.add_argument("--market", default="", choices=["", "a", "hk"], help="只处理某市场")
    p.add_argument("--limit", type=int, default=0, help="限制股票数量（0=不限）")
    p.add_argument("--years", type=int, default=5, help="首次抓取回溯年数（默认 5）")
    p.add_argument("--pdf-scope", default="annual",
                   choices=["none", "annual", "body", "all"],
                   help="下载哪些 PDF（默认 annual：只下年报正文；元数据与原文链接始终入库）")
    p.add_argument("--text-scope", default="annual",
                   choices=["none", "annual", "body", "all"],
                   help="对哪些 PDF 抽全文（默认 annual）")
    p.add_argument("--max-annual-pdf", type=int, default=1,
                   help="pdf-scope=annual 时只下最近 N 份年报（默认 1，单份约 5-10MB）")
    p.add_argument("--max-annual-text", type=int, default=1,
                   help="text-scope=annual 时只抽最近 N 份年报（默认 1，单份约 20-30s）")
    p.add_argument("--no-text", action="store_true", help="等价于 --text-scope none")
    p.add_argument("--sleep", type=float, default=0.6, help="请求间隔秒（默认 0.6）")
    p.add_argument("--overlap-days", type=int, default=1, help="增量重叠天数（默认 1）")
    return p


def main() -> int:
    args = build_parser().parse_args()
    if args.no_text:
        args.text_scope = "none"
    if args.years <= 0:
        args.years = 5
    if args.sleep < 0:
        args.sleep = 0.0

    started = time.time()
    conn = adb.connect()
    adb.init_db(conn)
    session = build_session()

    stocks = select_stocks(args)
    scope = args.symbol or (args.market or "_all")
    run_id = adb.start_run(conn, "filing", scope)

    totals = {"stocks": 0, "listed": 0, "new_docs": 0, "new_pdfs": 0,
              "new_texts": 0, "skipped": 0, "errors": 0}
    interrupted = False
    log("[filings-archive] 待处理 %d 只（回溯 %d 年，pdf=%s text=%s）"
        % (len(stocks), args.years, args.pdf_scope, args.text_scope))

    for i, stock in enumerate(stocks, 1):
        label = "[%d/%d] %s %s" % (i, len(stocks), stock["symbol"],
                                   stock.get("name") or "")
        try:
            s = process_symbol(conn, session, stock, args)
        except KeyboardInterrupt:
            interrupted = True
            conn.commit()
            log("收到中断，已提交当前进度")
            break
        except Exception as exc:
            conn.commit()
            totals["errors"] += 1
            msg = "%s: %s" % (type(exc).__name__, exc)
            adb.set_watermark(conn, stock["symbol"],
                              adb.DT_FILING_HK if stock["symbol"].endswith(".HK")
                              else adb.DT_FILING_A,
                              last_date=None, added=0, status="failed",
                              error=msg[:300])
            log("%s -> 失败：%s" % (label, msg))
            continue
        totals["stocks"] += 1
        for k in ("listed", "new_docs", "new_pdfs", "new_texts", "skipped"):
            totals[k] += s[k]
        totals["errors"] += s["failed"]
        log("%s -> 列表 %d，新增文档 %d，PDF %d，全文 %d，跳过 %d%s"
            % (label, s["listed"], s["new_docs"], s["new_pdfs"], s["new_texts"],
               s["skipped"], ("，失败 %d" % s["failed"]) if s["failed"] else ""))

    elapsed = round(time.time() - started, 1)
    adb.finish_run(conn, run_id, new_docs=totals["new_docs"],
                   new_pdfs=totals["new_pdfs"], new_texts=totals["new_texts"],
                   errors=totals["errors"],
                   note="interrupted" if interrupted else None)
    db_stats = adb.stats(conn)
    conn.commit()
    conn.close()
    print(json.dumps({
        "ok": not interrupted,
        "interrupted": interrupted,
        "pdf_scope": args.pdf_scope,
        "text_scope": args.text_scope,
        "stocks_processed": totals["stocks"],
        "listed": totals["listed"],
        "new_documents": totals["new_docs"],
        "new_pdfs": totals["new_pdfs"],
        "new_texts": totals["new_texts"],
        "skipped": totals["skipped"],
        "errors": totals["errors"],
        "elapsed_sec": elapsed,
        "db": db_stats,
    }, ensure_ascii=False, indent=2))
    return 130 if interrupted else 0


if __name__ == "__main__":
    sys.exit(main())
