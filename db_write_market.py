#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""db_write_market.py — 抓取/生成脚本并网写入 data/market.db 的桥梁（持久化地基 T05）。

复用 migrate_market.py 的「JS -> market.db」映射口径，保证 fetch/gen 脚本在写完对应 JS 文件后，
把同一份数据幂等 upsert 进 market.db，与迁移脚本保持一致、零回归。

设计要点：
- 每个 sync_* 函数对应一张共享表；抓取脚本在写完对应 JS 文件后调用（best-effort，
  DB 失败绝不中断抓取流程）。
- 解析 JS 常量复用 js_extract.cjs（与 migrate_market.py 同路径、同逻辑），避免重复造映射。
- 原生 sqlite3，零第三方依赖；market.db 被 .gitignore 忽略。

用法（在 fetch 脚本内，写盘 JS 之后）：
    try:
        import db_write_market
        db_write_market.sync_quarterly_financials()
    except Exception as _e:
        print(f"  [warn] market.db 同步失败（不影响 JS 落盘）: {_e}")
"""
import os
import sys
import json
import subprocess

# 去除系统代理：本机 127.0.0.1:7897 会强塞公网请求导致失败（data_server.py 同款处理）。
os.environ.pop("HTTP_PROXY", None)
os.environ.pop("HTTPS_PROXY", None)
os.environ.pop("http_proxy", None)
os.environ.pop("https_proxy", None)

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import db_market

NODE = r"C:/Users/honor/.workbuddy/binaries/node/versions/22.22.2/node.exe"
if not os.path.exists(NODE):
    NODE = "node"
JS_HELPER = os.path.join(HERE, "js_extract.cjs")


def _extract_js(file, expr):
    if not os.path.exists(file):
        print(f"  [db_write_market][skip] file not found: {os.path.basename(file)}")
        return None
    try:
        r = subprocess.run([NODE, JS_HELPER, file, expr], capture_output=True,
                           text=True, timeout=180)
        if r.returncode != 0:
            print(f"  [db_write_market][warn] node extract failed {os.path.basename(file)} ({expr}): {r.stderr.strip()[:160]}")
            return None
        return json.loads(r.stdout)
    except Exception as e:
        print(f"  [db_write_market][warn] extract {os.path.basename(file)} ({expr}) error: {e}")
        return None


def _now():
    from datetime import datetime
    return datetime.now().isoformat()


def sync_quarterly_financials():
    """js/quarterly_financials.js -> quarterly_financials 表（幂等 upsert 全量）。"""
    qf = _extract_js(os.path.join(HERE, "js", "quarterly_financials.js"), "QUARTERLY_FINANCIALS") or {}
    rows = []
    for sym, lst in (qf.get("bySymbol") or {}).items():
        if not isinstance(lst, list):
            continue
        for it in lst:
            rows.append({"symbol": sym, "period": it.get("period"), "revenue": it.get("revenue_yi"),
                         "net_profit": it.get("net_profit_yi"), "ops_cashflow": it.get("net_cash_flow_operate_yi"),
                         "fcf": it.get("free_cash_flow_yi"), "gross_margin": None,
                         "source": (qf.get("meta") or {}).get("source"), "gap_flags": None})
    conn = db_market.get_market_conn()
    try:
        db_market.init_market_db()
        db_market.upsert_rows(conn, "quarterly_financials", ["symbol", "period"],
            ["revenue", "net_profit", "ops_cashflow", "fcf", "gross_margin", "source", "gap_flags"], rows)
    finally:
        conn.close()
    print(f"  [db_write_market] quarterly_financials upserted {len(rows)} rows")


def sync_business_segments():
    """business_segments.js -> business_segments 表（幂等 upsert 全量）。"""
    bs = _extract_js(os.path.join(HERE, "business_segments.js"), "BUSINESS_SEGMENTS") or {}
    rows = []
    for sym, e in bs.items():
        if not isinstance(e, dict):
            continue
        period = e.get("report_date")
        for kind in ("by_product", "by_industry"):
            for seg in (e.get(kind) or []):
                rows.append({"symbol": sym, "period": period, "segment_kind": kind,
                             "segment_name": seg.get("name"), "revenue": seg.get("income"),
                             "ratio": seg.get("ratio"), "source": "SOTP business segments"})
    conn = db_market.get_market_conn()
    try:
        db_market.init_market_db()
        db_market.upsert_rows(conn, "business_segments", ["symbol", "period", "segment_kind", "segment_name"],
            ["revenue", "ratio", "source"], rows)
    finally:
        conn.close()
    print(f"  [db_write_market] business_segments upserted {len(rows)} rows")


def sync_live_financials():
    """js/live_financials.js -> live_financials 表（幂等 upsert 全量）。"""
    lf = _extract_js(os.path.join(HERE, "js", "live_financials.js"), "LIVE_FINANCIALS") or {}
    lf_map = {}

    def add_lf(sym, year, revenue, profit, roe, debt_ratio, source):
        if not sym or not year:
            return
        lf_map[(sym, str(year))] = {"symbol": sym, "report_date": str(year), "annual_revenue": revenue,
            "annual_net_profit": profit, "roe": roe, "debt_ratio": debt_ratio, "fcf_yield": None,
            "source": source, "gap_flags": None}

    for sym, d in (lf.get("bySymbol") or {}).items():
        af = d.get("annual_financials") or {}
        six = d.get("sixgate") or {}
        if af:
            yr = max(af.keys())
            a = af[yr]
            add_lf(sym, yr, a.get("revenue"), a.get("profit"), six.get("roe"), six.get("debt_ratio"), d.get("source"))
    conn = db_market.get_market_conn()
    try:
        db_market.init_market_db()
        db_market.upsert_rows(conn, "live_financials", ["symbol", "report_date"],
            ["annual_revenue", "annual_net_profit", "roe", "debt_ratio", "fcf_yield", "source", "gap_flags"],
            list(lf_map.values()))
    finally:
        conn.close()
    print(f"  [db_write_market] live_financials upserted {len(lf_map)} rows")


if __name__ == "__main__":
    sync_quarterly_financials()
    sync_business_segments()
    sync_live_financials()
    print("DONE market.db sync from JS.")
