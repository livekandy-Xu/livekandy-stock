#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""StockInsight 历史数据归档仓（append-only + 增量水位）。

本模块是「财报/研报完整下载 + 增量积累」的公共地基，被
`fetch_research_archive.py`（东财研报）与 `fetch_filings_archive.py`
（巨潮 A 股 / 港交所港股财报）共同复用。

设计铁律
--------
1. **append-only**：历史行永不物理删除。同一份文档重复抓取时走 UPSERT，
   仅补全可变字段（如后补的 PDF、后抽取的文本），`first_seen_at` 一旦写入
   永不更新——历史只增不减。
2. **增量水位**：`fetch_watermark` 按 (scope, data_type) 记录抓取水位，
   下一轮只抓水位之后的新增，杜绝全量重抓。
3. **诚实缺失**：拿不到的字段一律留 NULL 并在 `*_status` 标注原因，
   绝不编造、不用近似值冒充（与项目整体化数据铁律一致）。
4. **幂等**：同一命令重复执行结果一致，不产生重复行、不重复下载 PDF。
5. **只用公开免费源**：东财研报 API / 巨潮资讯 / 港交所披露易，均为公开免费接口。

用法
----
    import archive_db as adb
    conn = adb.connect()
    adb.init_db(conn)
    wm = adb.get_watermark(conn, "600519.SH", "research")
    adb.upsert_document(conn, doc_id=..., ...)
    adb.set_watermark(conn, "600519.SH", "research", last_date="2026-08-08")
"""

from __future__ import annotations

import datetime
import hashlib
import os
import sqlite3

HERE = os.path.dirname(os.path.abspath(__file__))
DB_PATH = os.path.join(HERE, "data", "archive.db")
PDF_ROOT = os.path.join(HERE, "data", "pdf")

# 文档种类
KIND_RESEARCH = "research"
KIND_FILING = "filing"
KIND_EXTERNAL = "external"          # 用户录入的外部观点全文归档（评论/文章/视频转写等）

# 数据类型（水位维度）
DT_RESEARCH = "research"
DT_FILING_A = "filing_a"
DT_FILING_HK = "filing_hk"

SCHEMA = """
PRAGMA journal_mode=WAL;

-- 文档主表：研报 PDF / 财报 PDF 统一存档（一行 = 一份原始文档）
CREATE TABLE IF NOT EXISTS documents (
    doc_id        TEXT PRIMARY KEY,   -- 全局唯一：research:{infoCode} / filing:{annId}
    doc_kind      TEXT NOT NULL,      -- research | filing
    symbol        TEXT NOT NULL,
    title         TEXT,
    publish_date  TEXT,               -- YYYY-MM-DD
    source        TEXT,               -- eastmoney | cninfo | hkex
    source_url    TEXT,               -- 原始 PDF 链接
    pdf_path      TEXT,               -- 本地相对路径；NULL = 尚未下载
    pdf_bytes     INTEGER,
    pdf_sha256    TEXT,
    pdf_status    TEXT,               -- ok | pending | failed | skipped
    text_content  TEXT,               -- 抽取的全文；NULL = 尚未抽取
    text_chars    INTEGER,
    text_status   TEXT,               -- ok | empty | failed | pending
    note          TEXT,               -- 降级/异常说明（诚实标注）
    first_seen_at TEXT NOT NULL,      -- append-only：首次入库时间，永不更新
    updated_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_doc_symbol_date ON documents(symbol, publish_date DESC);
CREATE INDEX IF NOT EXISTS idx_doc_kind        ON documents(doc_kind, symbol);
CREATE INDEX IF NOT EXISTS idx_doc_pdf_status  ON documents(pdf_status);
CREATE INDEX IF NOT EXISTS idx_doc_text_status ON documents(text_status);

-- 研报元数据
CREATE TABLE IF NOT EXISTS research_reports (
    doc_id        TEXT PRIMARY KEY,
    symbol        TEXT NOT NULL,
    publish_date  TEXT,
    org_name      TEXT,               -- 机构全称
    org_short     TEXT,               -- 机构简称
    author        TEXT,
    rating_raw    TEXT,               -- 评级原文
    rating_norm   TEXT,               -- 归一：买入/增持/中性/减持/卖出
    target_price  REAL,
    report_type   TEXT,
    info_code     TEXT,
    first_seen_at TEXT NOT NULL,
    updated_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_rr_symbol_date ON research_reports(symbol, publish_date DESC);
CREATE INDEX IF NOT EXISTS idx_rr_org         ON research_reports(org_short);

-- 财报（定期报告）公告元数据
CREATE TABLE IF NOT EXISTS filings (
    doc_id          TEXT PRIMARY KEY,
    symbol          TEXT NOT NULL,
    ann_date        TEXT,             -- 公告日 YYYY-MM-DD
    title           TEXT,
    filing_type     TEXT,             -- annual | interim | q1 | q3 | other
    period          TEXT,             -- 报告期 YYYYMMDD（可空）
    announcement_id TEXT,
    org_id          TEXT,
    market          TEXT,             -- a | hk
    first_seen_at   TEXT NOT NULL,
    updated_at      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_fl_symbol_date ON filings(symbol, ann_date DESC);
CREATE INDEX IF NOT EXISTS idx_fl_type        ON filings(filing_type);

-- 增量水位：下一轮只抓水位之后的新增
CREATE TABLE IF NOT EXISTS fetch_watermark (
    scope          TEXT NOT NULL,     -- symbol，或 '_global'
    data_type      TEXT NOT NULL,     -- research | filing_a | filing_hk
    last_date      TEXT,              -- 已覆盖到的最新日期 YYYY-MM-DD
    last_id        TEXT,
    total_fetched  INTEGER DEFAULT 0, -- 累计入库条数（历史累计，只增）
    last_run_at    TEXT,
    last_status    TEXT,              -- ok | partial | failed
    last_error     TEXT,
    PRIMARY KEY (scope, data_type)
);

-- 运行日志：每次抓取留痕，便于追溯「历史是怎么积累起来的」
CREATE TABLE IF NOT EXISTS fetch_runs (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    data_type   TEXT,
    scope       TEXT,
    started_at  TEXT,
    finished_at TEXT,
    new_docs    INTEGER DEFAULT 0,
    new_pdfs    INTEGER DEFAULT 0,
    new_texts   INTEGER DEFAULT 0,
    errors      INTEGER DEFAULT 0,
    note        TEXT
);
"""


# --------------------------------------------------------------------------- #
# 连接与初始化
# --------------------------------------------------------------------------- #
def now_iso() -> str:
    return datetime.datetime.now().isoformat(timespec="seconds")


def connect(db_path: str = DB_PATH):
    """打开归档库连接（MySQL 后端，兼容 sqlite3.Connection API）。"""
    import db_mysql
    return db_mysql.get_compat_conn('archive')


def init_db(conn: sqlite3.Connection) -> None:
    """建表（幂等，可重复调用）。"""
    conn.executescript(SCHEMA)
    conn.commit()


# --------------------------------------------------------------------------- #
# 增量水位
# --------------------------------------------------------------------------- #
def get_watermark(conn: sqlite3.Connection, scope: str, data_type: str) -> dict:
    """读取水位；从未抓过则返回 last_date=None（调用方据此走首次全量）。"""
    row = conn.execute(
        "SELECT * FROM fetch_watermark WHERE scope=? AND data_type=?",
        (scope, data_type),
    ).fetchone()
    if not row:
        return {"scope": scope, "data_type": data_type, "last_date": None,
                "last_id": None, "total_fetched": 0, "last_run_at": None,
                "last_status": None, "last_error": None}
    return dict(row)


def set_watermark(conn: sqlite3.Connection, scope: str, data_type: str,
                  last_date: str | None = None, last_id: str | None = None,
                  added: int = 0, status: str = "ok",
                  error: str | None = None) -> None:
    """推进水位。

    `last_date` 只进不退（防止某次抓取失败把水位回拨导致重复抓取）；
    `total_fetched` 为历史累计，只增不减。
    """
    cur = get_watermark(conn, scope, data_type)
    old_date = cur.get("last_date")

    def _as_date(x):
        if isinstance(x, datetime.date):
            return x
        try:
            return datetime.date.fromisoformat(str(x))
        except (ValueError, TypeError):
            return None

    old_d = _as_date(old_date)
    new_d = _as_date(last_date)
    # 水位只进不退：新值早于旧值则保留旧水位
    if old_d and new_d and new_d < old_d:
        new_date = old_date
    elif not last_date:
        new_date = old_date
    else:
        new_date = last_date

    conn.execute(
        "INSERT INTO fetch_watermark (scope, data_type, last_date, last_id, total_fetched, last_run_at, last_status, last_error) "
        "VALUES (%s,%s,%s,%s,%s,%s,%s,%s) "
        "ON DUPLICATE KEY UPDATE last_date=VALUES(last_date), last_id=COALESCE(VALUES(last_id), fetch_watermark.last_id), "
        "total_fetched=fetch_watermark.total_fetched + VALUES(total_fetched), last_run_at=VALUES(last_run_at), "
        "last_status=VALUES(last_status), last_error=VALUES(last_error)",
        (scope, data_type, new_date, last_id, int(added or 0),
         now_iso(), status, error),
    )
    conn.commit()


# --------------------------------------------------------------------------- #
# 文档写入（append-only 语义）
# --------------------------------------------------------------------------- #
def document_exists(conn: sqlite3.Connection, doc_id: str) -> bool:
    return conn.execute(
        "SELECT 1 FROM documents WHERE doc_id=?", (doc_id,)
    ).fetchone() is not None


def get_document(conn: sqlite3.Connection, doc_id: str) -> dict | None:
    row = conn.execute("SELECT * FROM documents WHERE doc_id=?", (doc_id,)).fetchone()
    return dict(row) if row else None


def upsert_document(conn: sqlite3.Connection, doc_id: str, doc_kind: str,
                    symbol: str, title: str | None = None,
                    publish_date: str | None = None, source: str | None = None,
                    source_url: str | None = None, pdf_path: str | None = None,
                    pdf_bytes: int | None = None, pdf_sha256: str | None = None,
                    pdf_status: str | None = None, text_content: str | None = None,
                    text_chars: int | None = None, text_status: str | None = None,
                    note: str | None = None, commit: bool = True) -> bool:
    """写入/补全一份文档。返回 True 表示这是**新增**文档。

    append-only 语义：已存在的行只补全「当前为空」的字段（COALESCE 保留旧值优先
    于 NULL 覆盖），`first_seen_at` 永不更新。因此重复抓取不会丢失历史，
    后补的 PDF / 文本会被合并进同一行。
    """
    is_new = not document_exists(conn, doc_id)
    ts = now_iso()
    conn.execute(
        """INSERT INTO documents
             (doc_id, doc_kind, symbol, title, publish_date, source, source_url,
              pdf_path, pdf_bytes, pdf_sha256, pdf_status,
              text_content, text_chars, text_status, note,
              first_seen_at, updated_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
           ON CONFLICT(doc_id) DO UPDATE SET
             title        = COALESCE(excluded.title,        documents.title),
             publish_date = COALESCE(excluded.publish_date, documents.publish_date),
             source_url   = COALESCE(excluded.source_url,   documents.source_url),
             pdf_path     = COALESCE(excluded.pdf_path,     documents.pdf_path),
             pdf_bytes    = COALESCE(excluded.pdf_bytes,    documents.pdf_bytes),
             pdf_sha256   = COALESCE(excluded.pdf_sha256,   documents.pdf_sha256),
             pdf_status   = COALESCE(excluded.pdf_status,   documents.pdf_status),
             text_content = COALESCE(excluded.text_content, documents.text_content),
             text_chars   = COALESCE(excluded.text_chars,   documents.text_chars),
             text_status  = COALESCE(excluded.text_status,  documents.text_status),
             note         = COALESCE(excluded.note,         documents.note),
             updated_at   = excluded.updated_at""",
        (doc_id, doc_kind, symbol, title, publish_date, source, source_url,
         pdf_path, pdf_bytes, pdf_sha256, pdf_status,
         text_content, text_chars, text_status, note, ts, ts),
    )
    if commit:
        conn.commit()
    return is_new


def upsert_external(conn: sqlite3.Connection, doc_id: str | None, symbol: str,
                    title: str | None = None, source: str | None = None,
                    source_url: str | None = None, text_content: str | None = None,
                    note: str | None = None, commit: bool = True) -> tuple[str, bool]:
    """外部观点全文归档（T6）。复用 documents 表，doc_kind=KIND_EXTERNAL。

    入参 doc_id 可空：空则按 (symbol, source_url) 派生稳定 id 以实现天然去重；
    有 source_url → external:{sha1(url)[:16]}；无 URL（手动粘贴）→ external:{symbol}:{ts}。
    返回 (doc_id, is_new)。
    """
    if not doc_id:
        import time as _time
        if source_url:
            h = hashlib.sha1(source_url.encode("utf-8")).hexdigest()[:16]
            doc_id = "external:" + h
        else:
            doc_id = "external:%s:%d" % (symbol, int(_time.time() * 1000))
    text_chars = len(text_content) if text_content else 0
    is_new = upsert_document(
        conn, doc_id=doc_id, doc_kind=KIND_EXTERNAL, symbol=symbol,
        title=title, source=source, source_url=source_url,
        text_content=text_content, text_chars=text_chars,
        text_status="ok" if text_content else "empty", note=note, commit=commit,
    )
    return doc_id, is_new


def upsert_research(conn: sqlite3.Connection, doc_id: str, symbol: str,
                    publish_date: str | None = None, org_name: str | None = None,
                    org_short: str | None = None, author: str | None = None,
                    rating_raw: str | None = None, rating_norm: str | None = None,
                    target_price: float | None = None, report_type: str | None = None,
                    info_code: str | None = None, commit: bool = True) -> None:
    ts = now_iso()
    conn.execute(
        """INSERT INTO research_reports
             (doc_id, symbol, publish_date, org_name, org_short, author,
              rating_raw, rating_norm, target_price, report_type, info_code,
              first_seen_at, updated_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)
           ON CONFLICT(doc_id) DO UPDATE SET
             publish_date = COALESCE(excluded.publish_date, research_reports.publish_date),
             org_name     = COALESCE(excluded.org_name,     research_reports.org_name),
             org_short    = COALESCE(excluded.org_short,    research_reports.org_short),
             author       = COALESCE(excluded.author,       research_reports.author),
             rating_raw   = COALESCE(excluded.rating_raw,   research_reports.rating_raw),
             rating_norm  = COALESCE(excluded.rating_norm,  research_reports.rating_norm),
             target_price = COALESCE(excluded.target_price, research_reports.target_price),
             report_type  = COALESCE(excluded.report_type,  research_reports.report_type),
             info_code    = COALESCE(excluded.info_code,    research_reports.info_code),
             updated_at   = excluded.updated_at""",
        (doc_id, symbol, publish_date, org_name, org_short, author,
         rating_raw, rating_norm, target_price, report_type, info_code, ts, ts),
    )
    if commit:
        conn.commit()


def upsert_filing(conn: sqlite3.Connection, doc_id: str, symbol: str,
                  ann_date: str | None = None, title: str | None = None,
                  filing_type: str | None = None, period: str | None = None,
                  announcement_id: str | None = None, org_id: str | None = None,
                  market: str | None = None, commit: bool = True) -> None:
    ts = now_iso()
    conn.execute(
        """INSERT INTO filings
             (doc_id, symbol, ann_date, title, filing_type, period,
              announcement_id, org_id, market, first_seen_at, updated_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?)
           ON CONFLICT(doc_id) DO UPDATE SET
             ann_date        = COALESCE(excluded.ann_date,        filings.ann_date),
             title           = COALESCE(excluded.title,           filings.title),
             filing_type     = COALESCE(excluded.filing_type,     filings.filing_type),
             period          = COALESCE(excluded.period,          filings.period),
             announcement_id = COALESCE(excluded.announcement_id, filings.announcement_id),
             org_id          = COALESCE(excluded.org_id,          filings.org_id),
             market          = COALESCE(excluded.market,          filings.market),
             updated_at      = excluded.updated_at""",
        (doc_id, symbol, ann_date, title, filing_type, period,
         announcement_id, org_id, market, ts, ts),
    )
    if commit:
        conn.commit()


# --------------------------------------------------------------------------- #
# 运行日志
# --------------------------------------------------------------------------- #
def start_run(conn: sqlite3.Connection, data_type: str, scope: str) -> int:
    cur = conn.execute(
        "INSERT INTO fetch_runs (data_type, scope, started_at) VALUES (?,?,?)",
        (data_type, scope, now_iso()),
    )
    conn.commit()
    return cur.lastrowid


def finish_run(conn: sqlite3.Connection, run_id: int, new_docs: int = 0,
               new_pdfs: int = 0, new_texts: int = 0, errors: int = 0,
               note: str | None = None) -> None:
    conn.execute(
        """UPDATE fetch_runs SET finished_at=?, new_docs=?, new_pdfs=?,
             new_texts=?, errors=?, note=? WHERE id=?""",
        (now_iso(), new_docs, new_pdfs, new_texts, errors, note, run_id),
    )
    conn.commit()


# --------------------------------------------------------------------------- #
# PDF 存储与文本抽取
# --------------------------------------------------------------------------- #
def pdf_dir(doc_kind: str, symbol: str) -> str:
    sub = "research" if doc_kind == KIND_RESEARCH else "filings"
    d = os.path.join(PDF_ROOT, sub, symbol)
    os.makedirs(d, exist_ok=True)
    return d


def save_pdf(doc_kind: str, symbol: str, filename: str, content: bytes) -> tuple[str, int, str]:
    """原子落盘 PDF，返回 (相对路径, 字节数, sha256)。"""
    d = pdf_dir(doc_kind, symbol)
    path = os.path.join(d, filename)
    tmp = path + ".tmp"
    with open(tmp, "wb") as f:
        f.write(content)
    os.replace(tmp, path)
    rel = os.path.relpath(path, HERE).replace("\\", "/")
    return rel, len(content), hashlib.sha256(content).hexdigest()


def text_quality(text: str) -> dict:
    """评估抽取文本的可用性，识别「CID 乱码」。

    部分 PDF（多见于港股年报等图形化排版）嵌入字体子集却缺 ToUnicode CMap，
    pypdf 会把汉字错映射成泰文/天城文等异域码位（如「業務概覽」-> 「ุਕ฿ᚎ」）。
    这类文本表面「抽取成功」，内容却完全不可用，比抽不出更危险——必须识别出来，
    否则下游提要会拿垃圾当原文摘录，直接违反「不编造」铁律。

    判据：异域字母占比（任何非 ASCII、非 CJK 统一表意的「字母类」字符，包括
    希腊文、老挝文、泰卢固文、埃塞俄比亚文、西里尔文等 CID 乱码常见落点）。
    实测正常中文年报该比例 ≈ 0.000，CID 乱码 ≈ 0.34，区分度极高。
    真实双语年报（繁体中文 + ASCII 英文）的异域占比同样 ≈ 0，不会被误判；
    英文年报的字母均为 ASCII，不计入 alien。
    """
    cjk = alien = ascii_alnum = 0
    for ch in text:
        if "\u4e00" <= ch <= "\u9fff":
            cjk += 1
        elif ch.isascii():
            if ch.isalnum():
                ascii_alnum += 1
        elif ch.isalpha():
            alien += 1
    total = cjk + alien + ascii_alnum
    return {
        "chars": len(text),
        "cjk": cjk,
        "alien": alien,
        "cjk_ratio": round(cjk / total, 4) if total else 0.0,
        "alien_ratio": round(alien / total, 4) if total else 0.0,
        "garbled": bool(total > 500 and (alien / total) > 0.05),
    }


def _extract_with_pypdf(abspath: str, max_pages: int) -> str | None:
    """pypdf 后端：返回拼接全文（可能为空/乱码），失败返回 None。"""
    try:
        from pypdf import PdfReader
    except ImportError:
        return None
    try:
        reader = PdfReader(abspath)
        parts = []
        for i, page in enumerate(reader.pages):
            if i >= max_pages:
                break
            try:
                parts.append(page.extract_text() or "")
            except Exception:
                continue
        return "\n".join(p for p in parts if p).strip()
    except Exception:
        return None


def _extract_with_pymupdf(abspath: str, max_pages: int) -> str | None:
    """pymupdf(fitz) 救援后端：对「缺 ToUnicode CMap」的港股/图形化年报，
    pymupdf 常能正确解出 CID→Unicode（pypdf 却映射成老挝/泰文等乱码）。

    pymupdf 为**可选依赖**（未安装则跳过，绝不影响主流程）；逐页抽取控制内存。
    静默 MuPDF 的 C 层告警（某些流 zlib 头损坏时会刷屏），不影响结果判定。
    """
    try:
        import fitz  # pymupdf
    except ImportError:
        return None
    try:
        try:
            fitz.TOOLS.mupdf_display_errors(False)
        except Exception:
            pass
        doc = fitz.open(abspath)
        parts = []
        for i, page in enumerate(doc):
            if i >= max_pages:
                break
            try:
                parts.append(page.get_text() or "")
            except Exception:
                continue
        doc.close()
        return "\n".join(p for p in parts if p).strip()
    except Exception:
        return None


def extract_pdf_text(path: str, max_pages: int = 400) -> tuple[str | None, str]:
    """抽取 PDF 文本，返回 (文本, 状态)。

    状态：ok / garbled（抽到了但是 CID 乱码，不可用）/ empty（扫描件无文字层）
    / failed（解析失败）。抽不出或抽坏了都如实标注，绝不编造内容。
    garbled 时仍返回原文本，便于排查与后续换解析器重试，但下游禁止当正文使用。

    双后端策略：先用 pypdf（快、对 A 股干净）；若 pypdf 抽取为空/乱码，再用
    pymupdf 救援（对港股缺 CMap 的年报常能解出正确繁体中文）。两者都抽到时按
    **异域字母占比更低者**取胜；两者都乱码则返回较优者并诚实标 garbled。
    A 股走 pypdf 干净路径时行为与旧版完全一致（不触发 pymupdf）。
    """
    abspath = path if os.path.isabs(path) else os.path.join(HERE, path)

    text_a = _extract_with_pypdf(abspath, max_pages)
    # pypdf 干净可用：直接返回（保持旧行为，避免对 A 股引入额外解析开销）
    if text_a and not text_quality(text_a)["garbled"]:
        return text_a, "ok"

    # pypdf 抽不出或乱码 → pymupdf 救援
    text_b = _extract_with_pymupdf(abspath, max_pages)

    cands = []  # (alien_ratio, is_garbled, text)
    for t in (text_a, text_b):
        if t:
            q = text_quality(t)
            cands.append((q["alien_ratio"], q["garbled"], t))

    if not cands:
        # 两后端都没抽到任何文字层：区分「解析失败」与「扫描件无文字」
        # pypdf/pymupdf 任一能打开但无文字 → empty；都打不开 → failed
        if text_a is None and text_b is None:
            return None, "failed"
        return None, "empty"

    # 取异域字母占比最低者（最干净）；平手时优先未判定为乱码的
    cands.sort(key=lambda c: (c[0], c[1]))
    best_ar, best_garbled, best_text = cands[0]
    if best_garbled:
        return best_text, "garbled"
    return best_text, "ok"


# --------------------------------------------------------------------------- #
# 统计
# --------------------------------------------------------------------------- #
def stats(conn: sqlite3.Connection) -> dict:
    def one(sql, *a):
        r = conn.execute(sql, a).fetchone()
        if not r:
            return 0
        # 兼容两种返回：SQLite 返回 tuple，MySQL(DictCursor) 返回 dict
        if isinstance(r, dict):
            return list(r.values())[0]
        return r[0]

    return {
        "documents": one("SELECT COUNT(*) FROM documents"),
        "research": one("SELECT COUNT(*) FROM research_reports"),
        "filings": one("SELECT COUNT(*) FROM filings"),
        "pdf_ok": one("SELECT COUNT(*) FROM documents WHERE pdf_status='ok'"),
        "text_ok": one("SELECT COUNT(*) FROM documents WHERE text_status='ok'"),
        "text_empty": one("SELECT COUNT(*) FROM documents WHERE text_status='empty'"),
        "text_garbled": one("SELECT COUNT(*) FROM documents WHERE text_status='garbled'"),
        "symbols": one("SELECT COUNT(DISTINCT symbol) FROM documents"),
        "earliest": str(one("SELECT MIN(publish_date) FROM documents WHERE publish_date IS NOT NULL") or ""),
        "latest": str(one("SELECT MAX(publish_date) FROM documents WHERE publish_date IS NOT NULL") or ""),
        "pdf_mb": round((one("SELECT COALESCE(SUM(pdf_bytes),0) FROM documents") or 0) / 1048576, 1),
        "watermarks": one("SELECT COUNT(*) FROM fetch_watermark"),
    }


if __name__ == "__main__":
    import json
    c = connect()
    init_db(c)
    print(json.dumps(stats(c), ensure_ascii=False, indent=2))
