#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""研报完整归档抓取（东方财富公开研报 API -> data/archive.db + data/pdf/research）。

与既有 `fetch_research_reports.py` 的区别
----------------------------------------
`fetch_research_reports.py` 产出的是**前端展示层**（js/research_reports.js），
其正文来自数据源返回的**摘要**（实测中位数仅 887 字），且只覆盖近半年。
本脚本产出的是**归档层**：直接抓东财研报列表 API 拿到全部元数据，
再下载**研报 PDF 原件**并抽取全文，双存进 `data/archive.db`，
覆盖近 5 年、增量累积、永不删历史。两者并存，互不干扰。

数据源（公开免费，无需鉴权；项目红线：绝不接付费源）
--------------------------------------------------
1. 列表：https://reportapi.eastmoney.com/report/list
   参数 code 传**纯数字代码**（600519 / 002594），不带 .SH/.SZ 后缀；
   qType=0（个股研报）；分页由响应里的 TotalPage 决定。
2. PDF：https://pdf.dfcfw.com/pdf/H3_{infoCode}_1.pdf
   两者均需带 User-Agent 与 Referer，否则会被拦。

港股说明（诚实缺失）
------------------
实测东财该接口对港股（00700 / 09988 等）在 qType=0/1/2/3/4/5 下 hits 均为 0，
`/report/hkList` 返回 404 —— **该源不覆盖港股**。本脚本对 market='hk' 的标的
如实跳过，并把原因写进水位表 last_error，绝不用 A 股数据冒充、绝不编造。

设计要点
--------
- **增量**：每只股票一条水位 (symbol, 'research')。有水位则 beginTime = 水位日期
  往前重叠 `--overlap-days` 天（默认 1 天，防跨日边界漏抓）；无水位则回溯 `--years` 年。
- **幂等**：doc_id = `research:{infoCode}`；已入库且 pdf_status='ok' 的文档直接跳过，
  不重复下载。重复执行不产生重复行。
- **水位只在"抓全了"时推进**：被 `--max-per-stock` 截断或 `--no-pdf` 时标记 partial
  且不推进日期，避免旧研报被水位越过后永久丢失。
- **诚实**：PDF 下载失败记 pdf_status='failed'，扫描件抽不出字记 text_status='empty'，
  评级识别不了 rating_norm 留 None，目标价为空留 None —— 一律不猜、不编。

用法
----
    # 单只测试（只抓 3 篇）
    python fetch_research_archive.py --symbol 600519.SH --max-per-stock 3
    # 全量首次归档（近 5 年）
    python fetch_research_archive.py
    # 只抓元数据不下 PDF（快速验证）
    python fetch_research_archive.py --limit 5 --no-pdf
    # 补下历史遗留的 pending/failed PDF
    python fetch_research_archive.py --retry-pending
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

import archive_db as adb
import universe

# 去代理：本机 HTTP_PROXY/HTTPS_PROXY=127.0.0.1:7897 会让出站请求全部失败
os.environ.pop("HTTP_PROXY", None)
os.environ.pop("HTTPS_PROXY", None)

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8")

HERE = os.path.dirname(os.path.abspath(__file__))

LIST_API = "https://reportapi.eastmoney.com/report/list"
PDF_URL_TMPL = "https://pdf.dfcfw.com/pdf/H3_{info_code}_1.pdf"

HEADERS_API = {
    "User-Agent": ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                   "(KHTML, like Gecko) Chrome/122.0 Safari/537.36"),
    "Referer": "https://data.eastmoney.com/report/",
    "Accept": "*/*",
}
HEADERS_PDF = {
    "User-Agent": HEADERS_API["User-Agent"],
    "Referer": "https://data.eastmoney.com/",
    "Accept": "application/pdf,*/*",
}

PAGE_SIZE = 50
REQUEST_TIMEOUT = 30
PDF_TIMEOUT = 60
MAX_RETRY = 2          # 每个请求最多额外重试 2 次
MAX_PDF_BYTES = 60 * 1024 * 1024   # 单份 PDF 上限 60MB，超出视为异常

# 港股在本数据源无覆盖（已实测），统一的诚实说明文案
HK_NOTE = "东财研报API不覆盖港股（qType=0/1/2/3/4/5 实测 hits=0，/report/hkList 404）"


# --------------------------------------------------------------------------- #
# 评级归一化
# --------------------------------------------------------------------------- #
RATING_BUCKETS = ("买入", "增持", "中性", "减持", "卖出")

# 关键词 -> 五档。**顺序敏感**，分两梯队：
#   第一梯队 = 具体且无歧义的表述，必须先匹配；
#   第二梯队 = 泛化英文词（bare buy/sell），只在第一梯队全不命中时兜底。
# 若把泛化的 `buy` 提前，会误吞 "买进(Buy)" / "区间操作(Tranding Buy)" 这类
# 带英文后缀的次级评级（实测它们分别对应 增持 / 持有，不是买入）。
#
# 映射依据：实测 400 篇样本中 sRatingName -> emRatingName（东财自身五档口径）的真实对应：
#   买入 / 买入(Buy) / BUY / 强烈推荐 / 推荐(30次) -> 买入
#   优于大市(27次) / 增持 / 买进(Buy)              -> 增持
#   区间操作(Tranding Buy)                         -> 持有（即中性）
_RATING_RULES = [
    # ---- 第一梯队：具体表述 ----
    ("中性", r"区间操作|中性|持有|观望|同步大市|与大市同步|neutral|\bhold\b|"
             r"market\s*perform|equal[\s-]*weight|\bin[\s-]*line\b"),
    ("增持", r"增持|谨慎推荐|审慎推荐|优于大市|强于大市|跑赢行业|跑赢大市|超配|"
             r"买进|outperform|overweight|accumulate"),
    ("减持", r"减持|弱于大市|跑输行业|跑输大市|回避|低配|underperform|underweight|reduce"),
    ("卖出", r"卖出|沽出|strong\s*sell"),
    ("买入", r"强烈推荐|强推|重点推荐|首推|强烈买入|strong\s*buy|买入|推荐"),
    # ---- 第二梯队：泛化英文词兜底 ----
    ("买入", r"\bbuy\b"),
    ("卖出", r"\bsell\b"),
]
_RATING_COMPILED = [(bucket, re.compile(pat, re.IGNORECASE)) for bucket, pat in _RATING_RULES]


def normalize_rating(*candidates: str | None) -> str | None:
    """把券商评级原文归一到 买入/增持/中性/减持/卖出 五档。

    按参数顺序依次尝试（调用方应把东财自身归一字段 emRatingName 放前面，
    它已经是五档口径，最可靠）。识别不了返回 None —— **不猜**。
    """
    for raw in candidates:
        if not raw:
            continue
        text = str(raw).strip()
        if not text:
            continue
        if text in RATING_BUCKETS:
            return text
        for bucket, rx in _RATING_COMPILED:
            if rx.search(text):
                return bucket
    return None


def parse_target_price(raw: str | None) -> float | None:
    """`indvAimPriceT` -> float。空串/非法/非正数一律返回 None（不编造）。"""
    if raw is None:
        return None
    # 去千分位（"1,430.50" 若不处理会被截成 1.0），中英文逗号都处理
    text = str(raw).replace(",", "").replace("，", "").strip()
    if not text:
        return None
    # 带上负号一起捕获：负数是脏数据，下面会被 <=0 过滤掉，而不是被误读成正数
    m = re.search(r"-?\d+(?:\.\d+)?", text)
    if not m:
        return None
    try:
        value = float(m.group(0))
    except (TypeError, ValueError):
        return None
    if value <= 0:
        return None
    return value


def normalize_report_type(raw) -> str | None:
    """东财 `reportType` -> 可读体裁。

    实测（600519/002594/601318 共 150 篇样本）qType=0 端点下 `reportType` 恒为 2，
    即"个股研报"；该端点**不提供**更细的体裁分类（点评 / 深度 / 首次覆盖），
    `column` 字段是东财内部频道 ID、无公开映射表。因此这里只把已确证的 2 映射为
    "个股研报"，其余取值原样保留字符串 —— **不臆造**未经验证的细分体裁。
    """
    if raw in (None, ""):
        return None
    text = str(raw).strip()
    if text == "2":
        return "个股研报"
    return text or None


def parse_date(raw: str | None) -> str | None:
    """'2026-07-23 00:00:00.000' -> '2026-07-23'。解析不出返回 None。"""
    if not raw:
        return None
    m = re.match(r"(\d{4})-(\d{2})-(\d{2})", str(raw).strip())
    if not m:
        return None
    return m.group(0)


def safe_filename(name: str) -> str:
    """清洗成 Windows/Linux 都合法的文件名。"""
    cleaned = re.sub(r"[\\/:*?\"<>|\r\n\t]+", "_", str(name)).strip(" .")
    return cleaned[:120] or "unnamed"


# --------------------------------------------------------------------------- #
# HTTP
# --------------------------------------------------------------------------- #
def build_session() -> requests.Session:
    session = requests.Session()
    session.headers.update(HEADERS_API)
    return session


def http_get(session: requests.Session, url: str, params: dict | None = None,
             headers: dict | None = None, timeout: int = REQUEST_TIMEOUT,
             retries: int = MAX_RETRY, sleep: float = 0.6) -> requests.Response | None:
    """带重试的 GET。全部尝试失败返回 None（由调用方如实标注失败）。"""
    last_err: Exception | None = None
    for attempt in range(retries + 1):
        try:
            resp = session.get(url, params=params, headers=headers, timeout=timeout)
            if resp.status_code == 200:
                return resp
            last_err = RuntimeError("HTTP %d" % resp.status_code)
            # 404 视为确定性缺失，不再重试
            if resp.status_code in (403, 404):
                return None
        except KeyboardInterrupt:
            raise
        except Exception as exc:  # 网络超时 / 连接重置等
            last_err = exc
        if attempt < retries:
            time.sleep(max(sleep, 0.5) * (attempt + 1))
    if last_err is not None:
        sys.stderr.write("[warn] GET 失败 %s: %s\n" % (url, last_err))
    return None


def parse_jsonp(text: str) -> dict | None:
    """解析响应体（cb 为空时是纯 JSON；带 JSONP 包裹时剥壳）。失败返回 None。"""
    body = (text or "").strip()
    if not body:
        return None
    if not body.startswith("{"):
        start = body.find("(")
        end = body.rfind(")")
        if start >= 0 and end > start:
            body = body[start + 1:end]
    try:
        data = json.loads(body)
    except (ValueError, TypeError):
        return None
    return data if isinstance(data, dict) else None


# --------------------------------------------------------------------------- #
# 研报列表抓取
# --------------------------------------------------------------------------- #
def fetch_report_list(session: requests.Session, code: str, begin_date: str,
                      end_date: str, max_items: int = 0,
                      sleep: float = 0.6) -> tuple[list[dict], bool, str | None]:
    """抓取 [begin_date, end_date] 区间内某只 A 股的全部研报元数据。

    返回 (records, incomplete, reason)：
      - records：按接口返回顺序（新 -> 旧）的原始 dict 列表
      - incomplete：True 表示本次**没把窗口抓全**（被 max_items 截断，或中途翻页失败），
        调用方据此**不推进水位**，避免旧研报被水位越过后永久丢失
      - reason：incomplete 的原因说明（供水位表 last_error 留痕）；抓全时为 None

    首页就失败 -> 抛异常（这只股票本轮完全没数据可用，由主循环记 error 并继续）；
    翻页途中失败 -> 保留已抓到的页并标记 incomplete（首次 5 年全量常有 10+ 页，
    不能因为一页抖动就把前面几百条白抓）。
    """
    records: list[dict] = []
    page = 1
    total_page = 1
    incomplete = False
    reason: str | None = None

    while page <= total_page:
        params = {
            "cb": "",
            "pageSize": PAGE_SIZE,
            "beginTime": begin_date,
            "endTime": end_date,
            "pageNo": page,
            "qType": 0,
            "code": code,
        }
        resp = http_get(session, LIST_API, params=params, sleep=sleep)
        data = parse_jsonp(resp.text) if resp is not None else None
        if data is None:
            message = "研报列表第 %d 页请求/解析失败（code=%s）" % (page, code)
            if page == 1:
                raise RuntimeError(message)
            incomplete = True
            reason = message + "，已保留前 %d 页结果" % (page - 1)
            break

        items = data.get("data") or []
        if not isinstance(items, list):
            items = []
        records.extend(item for item in items if isinstance(item, dict))

        try:
            total_page = max(1, int(data.get("TotalPage") or 1))
        except (TypeError, ValueError):
            total_page = page

        if max_items and len(records) >= max_items:
            if len(records) > max_items or page < total_page:
                incomplete = True
                reason = "被 --max-per-stock=%d 截断" % max_items
            records = records[:max_items]
            break
        if not items:
            break
        page += 1
        if page <= total_page:
            time.sleep(sleep)

    return records, incomplete, reason


# --------------------------------------------------------------------------- #
# PDF 下载 + 文本抽取
# --------------------------------------------------------------------------- #
def download_pdf(session: requests.Session, info_code: str,
                 sleep: float = 0.6) -> tuple[bytes | None, str, str]:
    """下载研报 PDF。返回 (内容, 状态, 说明)；状态 ok / failed。"""
    url = PDF_URL_TMPL.format(info_code=info_code)
    resp = http_get(session, url, headers=HEADERS_PDF, timeout=PDF_TIMEOUT, sleep=sleep)
    if resp is None:
        return None, "failed", "PDF 下载失败（网络错误或 404）"
    content = resp.content or b""
    if not content:
        return None, "failed", "PDF 响应为空"
    if len(content) > MAX_PDF_BYTES:
        return None, "failed", "PDF 超过 %dMB 上限" % (MAX_PDF_BYTES // 1048576)
    if not content[:5].startswith(b"%PDF"):
        return None, "failed", "响应不是 PDF（可能被反爬拦截页替换）"
    return content, "ok", ""


def store_pdf_and_text(symbol: str, publish_date: str | None, info_code: str,
                       content: bytes) -> dict:
    """落盘 PDF 并抽取文本，返回可直接展开进 upsert_document 的字段字典。"""
    filename = safe_filename("%s_%s.pdf" % (publish_date or "unknown-date", info_code))
    rel_path, size, sha256 = adb.save_pdf(adb.KIND_RESEARCH, symbol, filename, content)
    text, text_status = adb.extract_pdf_text(rel_path)
    return {
        "pdf_path": rel_path,
        "pdf_bytes": size,
        "pdf_sha256": sha256,
        "pdf_status": "ok",
        "text_content": text,
        "text_chars": len(text) if text else 0,
        "text_status": text_status,
    }


# --------------------------------------------------------------------------- #
# 单篇研报入库
# --------------------------------------------------------------------------- #
def ingest_record(conn, session: requests.Session, symbol: str, record: dict,
                  want_pdf: bool = True, sleep: float = 0.6) -> dict:
    """把一条研报元数据（含 PDF）写入归档库。

    返回统计 dict：{new_doc, new_pdf, new_text, skipped, failed}
    幂等：已入库且 pdf_status='ok' 的文档不重复下载；仅缺文本时用本地 PDF 重抽。
    """
    result = {"new_doc": 0, "new_pdf": 0, "new_text": 0, "skipped": 0, "failed": 0}

    info_code = (record.get("infoCode") or "").strip()
    if not info_code:
        result["failed"] = 1
        return result

    doc_id = "research:%s" % info_code
    publish_date = parse_date(record.get("publishDate"))
    title = (record.get("title") or "").strip() or None
    source_url = PDF_URL_TMPL.format(info_code=info_code)

    existing = adb.get_document(conn, doc_id)
    pdf_fields: dict = {}
    note: str | None = None
    downloaded = False   # 本轮是否真的发了 PDF 请求（决定要不要限流等待）

    if existing and existing.get("pdf_status") == "ok":
        # 已有 PDF：只在文本缺失时，用本地文件补抽一次（不重新下载）
        if existing.get("text_status") not in ("ok", "empty") and existing.get("pdf_path"):
            text, text_status = adb.extract_pdf_text(existing["pdf_path"])
            pdf_fields = {
                "text_content": text,
                "text_chars": len(text) if text else 0,
                "text_status": text_status,
            }
            if text_status == "ok":
                result["new_text"] = 1
        else:
            result["skipped"] = 1
    elif want_pdf:
        downloaded = True
        content, status, reason = download_pdf(session, info_code, sleep=sleep)
        if status == "ok" and content is not None:
            pdf_fields = store_pdf_and_text(symbol, publish_date, info_code, content)
            result["new_pdf"] = 1
            if pdf_fields.get("text_status") == "ok":
                result["new_text"] = 1
            elif pdf_fields.get("text_status") == "empty":
                note = "PDF 无文字层（疑似扫描件），未抽取到正文"
            else:
                note = "PDF 文本抽取失败"
        else:
            pdf_fields = {"pdf_status": "failed"}
            note = reason
            result["failed"] = 1
    else:
        pdf_fields = {"pdf_status": "pending", "text_status": "pending"}
        note = "--no-pdf 模式：仅抓取元数据，PDF 待补"

    is_new = adb.upsert_document(
        conn,
        doc_id=doc_id,
        doc_kind=adb.KIND_RESEARCH,
        symbol=symbol,
        title=title,
        publish_date=publish_date,
        source="eastmoney",
        source_url=source_url,
        note=note,
        commit=False,
        **pdf_fields,
    )
    if is_new:
        result["new_doc"] = 1

    rating_raw = (record.get("sRatingName") or "").strip() or None
    em_rating = (record.get("emRatingName") or "").strip() or None
    org_short = (record.get("orgSName") or "").strip() or None
    org_name = (record.get("orgName") or "").strip() or None
    author = (record.get("researcher") or "").strip() or None
    report_type = normalize_report_type(record.get("reportType"))

    adb.upsert_research(
        conn,
        doc_id=doc_id,
        symbol=symbol,
        publish_date=publish_date,
        org_name=org_name,
        org_short=org_short,
        author=author,
        rating_raw=rating_raw,
        rating_norm=normalize_rating(em_rating, rating_raw),
        target_price=parse_target_price(record.get("indvAimPriceT")),
        report_type=report_type,
        info_code=info_code,
        commit=False,
    )

    # 限流等待放在**两次 upsert 之后**：sleep 是最可能接到 Ctrl+C 的阻塞点，
    # 若夹在「PDF 已落盘」与「DB 行已写」之间，中断会留下有文件无记录的孤儿 PDF。
    # 放到最后可保证磁盘与数据库始终同步（实测修复：中断后不再产生孤儿文件）。
    if downloaded and sleep > 0:
        time.sleep(sleep)
    return result


def retry_pending_pdfs(conn, session: requests.Session, symbol: str,
                       limit: int = 0, sleep: float = 0.6) -> dict:
    """补下该股票历史上 pdf_status != 'ok' 的研报 PDF（自愈：修复 --no-pdf / 截断留下的空洞）。"""
    stats = {"new_pdf": 0, "new_text": 0, "failed": 0}
    sql = ("SELECT doc_id, publish_date FROM documents "
           "WHERE symbol=? AND doc_kind=? AND (pdf_status IS NULL OR pdf_status<>'ok') "
           "ORDER BY publish_date DESC")
    rows = conn.execute(sql, (symbol, adb.KIND_RESEARCH)).fetchall()
    if limit:
        rows = rows[:limit]
    for row in rows:
        doc_id = row["doc_id"]
        info_code = doc_id.split(":", 1)[1] if ":" in doc_id else doc_id
        content, status, reason = download_pdf(session, info_code, sleep=sleep)
        if status == "ok" and content is not None:
            fields = store_pdf_and_text(symbol, row["publish_date"], info_code, content)
            adb.upsert_document(conn, doc_id=doc_id, doc_kind=adb.KIND_RESEARCH,
                                symbol=symbol, commit=False, **fields)
            stats["new_pdf"] += 1
            if fields.get("text_status") == "ok":
                stats["new_text"] += 1
        else:
            adb.upsert_document(conn, doc_id=doc_id, doc_kind=adb.KIND_RESEARCH,
                                symbol=symbol, pdf_status="failed", note=reason,
                                commit=False)
            stats["failed"] += 1
        time.sleep(sleep)
    return stats


# --------------------------------------------------------------------------- #
# 单只股票处理
# --------------------------------------------------------------------------- #
def process_symbol(conn, session: requests.Session, stock: dict, args) -> dict:
    """处理一只股票的研报归档。异常向上抛出，由主循环记 error 并继续。"""
    symbol = stock["symbol"]
    code = stock.get("code") or symbol.split(".")[0]
    summary = {"symbol": symbol, "name": stock.get("name") or symbol,
               "new_docs": 0, "new_pdfs": 0, "new_texts": 0,
               "skipped": 0, "failed": 0, "listed": 0, "status": "ok", "note": None}

    # 港股：本数据源确认无覆盖，如实跳过并留痕（绝不用其它市场数据冒充）
    if stock.get("market") == "hk" or symbol.endswith(".HK"):
        summary["status"] = "skipped_hk"
        summary["note"] = HK_NOTE
        adb.set_watermark(conn, symbol, adb.DT_RESEARCH, last_date=None,
                          added=0, status="skipped", error=HK_NOTE)
        return summary

    today = datetime.date.today()
    end_date = today.isoformat()
    watermark = adb.get_watermark(conn, symbol, adb.DT_RESEARCH)
    last_date = watermark.get("last_date")
    if last_date:
        try:
            base = datetime.date.fromisoformat(last_date)
        except ValueError:
            base = today - datetime.timedelta(days=365 * args.years)
        begin = base - datetime.timedelta(days=max(0, args.overlap_days))
    else:
        begin = today - datetime.timedelta(days=365 * args.years)
    begin_date = begin.isoformat()

    records, incomplete, incomplete_reason = fetch_report_list(
        session, code, begin_date, end_date,
        max_items=args.max_per_stock, sleep=args.sleep)
    summary["listed"] = len(records)

    max_publish = None
    for record in records:
        stats = ingest_record(conn, session, symbol, record,
                              want_pdf=not args.no_pdf, sleep=args.sleep)
        summary["new_docs"] += stats["new_doc"]
        summary["new_pdfs"] += stats["new_pdf"]
        summary["new_texts"] += stats["new_text"]
        summary["skipped"] += stats["skipped"]
        summary["failed"] += stats["failed"]
        pdate = parse_date(record.get("publishDate"))
        if pdate and (max_publish is None or pdate > max_publish):
            max_publish = pdate

    if args.retry_pending:
        extra = retry_pending_pdfs(conn, session, symbol,
                                   limit=args.max_per_stock, sleep=args.sleep)
        summary["new_pdfs"] += extra["new_pdf"]
        summary["new_texts"] += extra["new_text"]
        summary["failed"] += extra["failed"]

    conn.commit()   # 每只股票一提交：中途中断也不丢已抓数据

    # 水位只在「本轮把窗口抓全了」时推进。被 --max-per-stock 截断或 --no-pdf
    # 时标记 partial 且不推进日期，避免旧研报被水位越过后永久丢失。
    if incomplete:
        status, advance, err = ("partial", None,
                                incomplete_reason or "本轮未抓全窗口，水位不推进")
    elif args.no_pdf:
        status, advance, err = "partial", None, "--no-pdf 元数据模式，PDF 待补，水位不推进"
    elif summary["failed"] > 0:
        status, advance, err = ("partial", max_publish,
                                "%d 篇 PDF 下载/抽取失败" % summary["failed"])
    else:
        status, advance, err = "ok", max_publish, None
    summary["status"] = status
    summary["note"] = err
    adb.set_watermark(conn, symbol, adb.DT_RESEARCH, last_date=advance,
                      added=summary["new_docs"], status=status, error=err)
    return summary


# --------------------------------------------------------------------------- #
# 主入口
# --------------------------------------------------------------------------- #
def select_stocks(args) -> list[dict]:
    """按命令行参数挑选待处理股票（默认全量宇宙，一视同仁）。"""
    stocks = universe.load_full_universe()
    if args.symbol:
        wanted = {s.strip().upper() for s in args.symbol.split(",") if s.strip()}
        picked = [s for s in stocks if s["symbol"].upper() in wanted]
        found = {s["symbol"].upper() for s in picked}
        for sym in sorted(wanted - found):
            # 宇宙里没有的代码也允许抓（便于临时验证），market 按后缀推断
            picked.append({"symbol": sym, "name": sym,
                           "market": "hk" if sym.endswith(".HK") else "a",
                           "code": sym.split(".")[0]})
        stocks = picked
    if args.limit and args.limit > 0:
        stocks = stocks[:args.limit]
    return stocks


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="研报完整归档抓取（东财研报 API -> data/archive.db + PDF 原件 + 抽取文本）")
    parser.add_argument("--symbol", default="",
                        help="只处理指定股票（如 600519.SH；逗号分隔可传多只）")
    parser.add_argument("--limit", type=int, default=0, help="限制处理的股票数量（0=不限）")
    parser.add_argument("--years", type=int, default=5, help="首次抓取回溯年数（默认 5）")
    parser.add_argument("--no-pdf", action="store_true",
                        help="只抓元数据不下载 PDF（快速验证；不推进水位）")
    parser.add_argument("--max-per-stock", type=int, default=0,
                        help="每只股票最多处理 N 篇（0=不限；截断时不推进水位）")
    parser.add_argument("--sleep", type=float, default=0.6, help="请求间隔秒数（默认 0.6）")
    parser.add_argument("--overlap-days", type=int, default=1,
                        help="增量抓取时相对水位往前重叠的天数（默认 1，防跨日边界漏抓）")
    parser.add_argument("--retry-pending", action="store_true",
                        help="额外补下历史上 pdf_status != 'ok' 的研报 PDF")
    return parser


def main() -> int:
    args = build_parser().parse_args()
    if args.years <= 0:
        args.years = 5
    if args.sleep < 0:
        args.sleep = 0.0

    started = time.time()
    conn = adb.connect()
    adb.init_db(conn)
    session = build_session()

    stocks = select_stocks(args)
    scope = args.symbol if args.symbol else "_all"
    run_id = adb.start_run(conn, adb.DT_RESEARCH, scope)

    totals = {"stocks": 0, "new_docs": 0, "new_pdfs": 0, "new_texts": 0,
              "skipped_docs": 0, "skipped_hk": 0, "errors": 0}
    per_stock: list[dict] = []
    interrupted = False

    print("[research-archive] 待处理 %d 只股票（回溯 %d 年，%s）"
          % (len(stocks), args.years, "仅元数据" if args.no_pdf else "PDF+文本"))

    for index, stock in enumerate(stocks, start=1):
        label = "[%d/%d] %s %s" % (index, len(stocks), stock["symbol"],
                                   stock.get("name") or "")
        try:
            summary = process_symbol(conn, session, stock, args)
        except KeyboardInterrupt:
            interrupted = True
            conn.commit()
            print("\n[research-archive] 收到中断信号，已提交当前进度，安全退出。")
            break
        except Exception as exc:
            conn.commit()
            totals["errors"] += 1
            message = "%s: %s" % (type(exc).__name__, exc)
            per_stock.append({"symbol": stock["symbol"], "status": "error", "error": message})
            adb.set_watermark(conn, stock["symbol"], adb.DT_RESEARCH, last_date=None,
                              added=0, status="failed", error=message[:300])
            print("%s -> 失败：%s" % (label, message))
            continue

        totals["stocks"] += 1
        totals["new_docs"] += summary["new_docs"]
        totals["new_pdfs"] += summary["new_pdfs"]
        totals["new_texts"] += summary["new_texts"]
        totals["skipped_docs"] += summary["skipped"]
        if summary["status"] == "skipped_hk":
            totals["skipped_hk"] += 1
            print("%s -> 跳过（%s）" % (label, HK_NOTE))
            continue
        if summary["failed"]:
            totals["errors"] += summary["failed"]
        print("%s -> 列表 %d 篇，新增文档 %d，新增PDF %d，抽取成功 %d，已存在跳过 %d%s"
              % (label, summary["listed"], summary["new_docs"], summary["new_pdfs"],
                 summary["new_texts"], summary["skipped"],
                 ("，失败 %d" % summary["failed"]) if summary["failed"] else ""))
        per_stock.append(summary)

    elapsed = round(time.time() - started, 1)
    adb.finish_run(conn, run_id, new_docs=totals["new_docs"], new_pdfs=totals["new_pdfs"],
                   new_texts=totals["new_texts"], errors=totals["errors"],
                   note="interrupted" if interrupted else None)
    db_stats = adb.stats(conn)
    conn.commit()
    conn.close()

    report = {
        "ok": not interrupted,
        "interrupted": interrupted,
        "mode": "metadata_only" if args.no_pdf else "pdf+text",
        "stocks_processed": totals["stocks"],
        "stocks_skipped_hk": totals["skipped_hk"],
        "new_documents": totals["new_docs"],
        "new_pdfs": totals["new_pdfs"],
        "new_texts": totals["new_texts"],
        "already_archived_skipped": totals["skipped_docs"],
        "errors": totals["errors"],
        "elapsed_sec": elapsed,
        "db": db_stats,
    }
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return 130 if interrupted else 0


if __name__ == "__main__":
    sys.exit(main())
