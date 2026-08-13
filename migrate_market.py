#!/usr/bin/env python3
"""migrate_market.py — 把现有 JS 数据文件 + user_data.json 共享部分幂等回填进 data/market.db。

StockInsight 持久化地基 T02。原生 sqlite3，零依赖，可重跑（ON CONFLICT UPDATE）。
不触碰 data_server.py / fetch 脚本 / 前端；不改写现有数据文件与 user_data.json。

数据源映射：
  real_data.js(REAL_STOCK_DATA) + universe.py(load_full_universe) -> stocks / quote_snapshot / dividends
  user_data.json.stockinsight_quotes / stockinsight_custom_stocks         -> quote_snapshot
  user_data.json.stockinsight_full_data / stockinsight_custom_stocks      -> daily_prices / dividends / live_financials
  js/quarterly_financials.js(QUARTERLY_FINANCIALS)                         -> quarterly_financials
  business_segments.js(BUSINESS_SEGMENTS)                                 -> business_segments
  js/live_financials.js(LIVE_FINANCIALS) + full_data.annual_financials    -> live_financials
  policy_data.js / us_policy_data.js (timeline)                           -> policy_cards
  macro_data.js(chinaIndicators/usIndicators)                            -> macro_indicators

用法: python migrate_market.py
"""
import os
import sys
import json
import subprocess
import re
from datetime import datetime

os.environ.pop("HTTP_PROXY", None)
os.environ.pop("HTTPS_PROXY", None)
os.environ.pop("http_proxy", None)
os.environ.pop("https_proxy", None)

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import db_market
import universe

NODE = r"C:/Users/honor/.workbuddy/binaries/node/versions/22.22.2/node.exe"
if not os.path.exists(NODE):
    NODE = "node"
JS_HELPER = os.path.join(HERE, "js_extract.cjs")


def extract_js(file, expr):
    if not os.path.exists(file):
        print(f"  [skip] file not found: {file}")
        return None
    try:
        r = subprocess.run([NODE, JS_HELPER, file, expr], capture_output=True,
                           text=True, timeout=180)
        if r.returncode != 0:
            print(f"  [warn] node failed {os.path.basename(file)} ({expr}): {r.stderr.strip()[:200]}")
            return None
        return json.loads(r.stdout)
    except Exception as e:
        print(f"  [warn] extract {os.path.basename(file)} ({expr}) error: {e}")
        return None


def deep(x):
    d = 0
    while isinstance(x, str) and d < 5:
        try:
            x = json.loads(x)
        except Exception:
            break
        d += 1
    return x


def safe(a, i):
    try:
        return a[i] if a and i < len(a) else None
    except Exception:
        return None


def arr_of(ph, k):
    a = ph.get(k + "s")
    if a is None:
        a = ph.get(k)
    return a or []


def now():
    return datetime.now().isoformat()


def main():
    db_market.init_market_db()
    conn = db_market.get_market_conn()

    state = {}
    ud = os.path.join(HERE, "user_data.json")
    if os.path.exists(ud):
        state = deep(json.load(open(ud, encoding="utf-8")).get("state", {}))
        if not isinstance(state, dict):
            state = {}

    # ---------- 1. stocks ----------
    print("[1] stocks ...")
    real = extract_js(os.path.join(HERE, "real_data.js"), "REAL_STOCK_DATA") or []
    real_syms = {r["symbol"] for r in real if isinstance(r, dict)}
    name_map = {r["symbol"]: r.get("name") for r in real if isinstance(r, dict)}
    full = deep(state.get("stockinsight_full_data")) or {}
    custom = deep(state.get("stockinsight_custom_stocks")) or {}
    quotes = deep(state.get("stockinsight_quotes")) or {}
    uni = universe.load_full_universe()
    uni_map = {s["symbol"]: s for s in uni}

    syms = set()
    for s in uni:
        if s.get("symbol"):
            syms.add(s["symbol"])
    for r in real:
        if isinstance(r, dict) and r.get("symbol"):
            syms.add(r["symbol"])
    syms.update(custom.keys(), full.keys(), quotes.keys())

    stock_rows = []
    for sym in syms:
        name = (name_map.get(sym)
                or (custom.get(sym) or {}).get("name")
                or (full.get(sym) or {}).get("name")
                or uni_map.get(sym, {}).get("name")
                or sym)
        market = uni_map.get(sym, {}).get("market") or ("hk" if sym.endswith(".HK") else "a")
        is_custom = 1 if (sym in custom and sym not in real_syms) else 0
        stock_rows.append({
            "symbol": sym, "name": name, "market": market, "code": sym.split(".")[0],
            "currency": "HK$" if market == "hk" else "¥", "industry": None,
            "listing_date": None, "is_custom": is_custom, "data_source": "universe",
            "last_full_fetch": None, "created_at": now(), "updated_at": now(),
        })
    db_market.upsert_rows(conn, "stocks", ["symbol"],
        ["name", "market", "code", "currency", "industry", "listing_date",
         "is_custom", "data_source", "last_full_fetch", "created_at", "updated_at"],
        stock_rows)
    print(f"    stocks: {db_market.count_rows(conn, 'stocks')}")

    # ---------- 2. quote_snapshot ----------
    print("[2] quote_snapshot ...")
    qs_rows = []

    def q_row(sym, q):
        return {"symbol": sym, "current_price": q.get("current_price"), "prev_close": q.get("prev_close"),
                "pe_ttm": q.get("pe_ttm"), "pb": q.get("pb"), "eps_ttm": q.get("eps_ttm"),
                "total_market_cap_yi": q.get("total_market_cap_yi"), "total_shares_yi": q.get("total_shares_yi"),
                "dps_ttm": q.get("dps_ttm"), "dividend_yield": q.get("dividend_yield"),
                "refreshed_at": str(q.get("lastRefreshed")) if q.get("lastRefreshed") else None}

    for sym, q in quotes.items():
        if isinstance(q, dict):
            qs_rows.append(q_row(sym, q))
    for sym, c in custom.items():
        if isinstance(c, dict):
            qs_rows.append(q_row(sym, c))
    db_market.upsert_rows(conn, "quote_snapshot", ["symbol"],
        ["current_price", "prev_close", "pe_ttm", "pb", "eps_ttm",
         "total_market_cap_yi", "total_shares_yi", "dps_ttm", "dividend_yield", "refreshed_at"],
        qs_rows)
    print(f"    quote_snapshot: {db_market.count_rows(conn, 'quote_snapshot')}")

    # ---------- 3. daily_prices ----------
    print("[3] daily_prices ...")
    dp_rows = []

    def ph_rows(sym, ph):
        if not isinstance(ph, dict):
            return
        dates = ph.get("dates") or []
        if not dates:
            return
        opens = arr_of(ph, "open"); highs = arr_of(ph, "high"); lows = arr_of(ph, "low")
        closes = arr_of(ph, "close"); vols = arr_of(ph, "volume"); turns = arr_of(ph, "turnover")
        for i, d in enumerate(dates):
            dp_rows.append({"symbol": sym, "trade_date": d, "open": safe(opens, i),
                            "high": safe(highs, i), "low": safe(lows, i), "close": safe(closes, i),
                            "volume": safe(vols, i), "turnover": safe(turns, i)})

    for sym, e in full.items():
        if isinstance(e, dict):
            ph_rows(sym, e.get("price_history"))
    for sym, c in custom.items():
        if isinstance(c, dict):
            ph_rows(sym, c.get("price_history"))
    db_market.upsert_rows(conn, "daily_prices", ["symbol", "trade_date"],
        ["open", "high", "low", "close", "volume", "turnover"], dp_rows)
    print(f"    daily_prices: {db_market.count_rows(conn, 'daily_prices')}")

    # ---------- 4. dividends ----------
    print("[4] dividends ...")
    div_rows = []

    def div_rows_for(sym, lst):
        for d in (lst or []):
            if isinstance(d, dict):
                div_rows.append({"symbol": sym, "year": d.get("year"), "ex_dividend_date": d.get("date"),
                                 "dividend_per_share": d.get("dps"), "dividend_yield": None, "dividend_type": None})

    for sym, e in full.items():
        if isinstance(e, dict):
            div_rows_for(sym, e.get("dividends"))
    for sym, c in custom.items():
        if isinstance(c, dict):
            div_rows_for(sym, c.get("dividends"))
    for r in real:
        if isinstance(r, dict):
            div_rows_for(r["symbol"], r.get("dividends"))
    db_market.upsert_rows(conn, "dividends", ["symbol", "year", "ex_dividend_date"],
        ["dividend_per_share", "dividend_yield", "dividend_type"], div_rows)
    print(f"    dividends: {db_market.count_rows(conn, 'dividends')}")

    # ---------- 5. quarterly_financials ----------
    print("[5] quarterly_financials ...")
    qf = extract_js(os.path.join(HERE, "js", "quarterly_financials.js"), "QUARTERLY_FINANCIALS") or {}
    qf_rows = []
    for sym, lst in (qf.get("bySymbol") or {}).items():
        if not isinstance(lst, list):
            continue
        for it in lst:
            qf_rows.append({"symbol": sym, "period": it.get("period"), "revenue": it.get("revenue_yi"),
                            "net_profit": it.get("net_profit_yi"), "ops_cashflow": it.get("net_cash_flow_operate_yi"),
                            "fcf": it.get("free_cash_flow_yi"), "gross_margin": None,
                            "source": (qf.get("meta") or {}).get("source"), "gap_flags": None})
    db_market.upsert_rows(conn, "quarterly_financials", ["symbol", "period"],
        ["revenue", "net_profit", "ops_cashflow", "fcf", "gross_margin", "source", "gap_flags"], qf_rows)
    print(f"    quarterly_financials: {db_market.count_rows(conn, 'quarterly_financials')}")

    # ---------- 6. business_segments ----------
    print("[6] business_segments ...")
    bs = extract_js(os.path.join(HERE, "business_segments.js"), "BUSINESS_SEGMENTS") or {}
    bs_rows = []
    for sym, e in bs.items():
        if not isinstance(e, dict):
            continue
        period = e.get("report_date")
        for kind in ("by_product", "by_industry"):
            for seg in (e.get(kind) or []):
                bs_rows.append({"symbol": sym, "period": period, "segment_kind": kind,
                                "segment_name": seg.get("name"), "revenue": seg.get("income"),
                                "ratio": seg.get("ratio"), "source": "SOTP business segments"})
    db_market.upsert_rows(conn, "business_segments", ["symbol", "period", "segment_kind", "segment_name"],
        ["revenue", "ratio", "source"], bs_rows)
    print(f"    business_segments: {db_market.count_rows(conn, 'business_segments')}")

    # ---------- 7. live_financials ----------
    print("[7] live_financials ...")
    lf = extract_js(os.path.join(HERE, "js", "live_financials.js"), "LIVE_FINANCIALS") or {}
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
    for sym, e in full.items():
        if not isinstance(e, dict):
            continue
        af = e.get("annual_financials") or {}
        if af:
            yr = max(af.keys())
            if (sym, str(yr)) not in lf_map:
                a = af[yr]
                six = e.get("sixgate") or {}
                add_lf(sym, yr, a.get("revenue"), a.get("profit"), six.get("roe"), six.get("debt_ratio"), "full_data")
    db_market.upsert_rows(conn, "live_financials", ["symbol", "report_date"],
        ["annual_revenue", "annual_net_profit", "roe", "debt_ratio", "fcf_yield", "source", "gap_flags"],
        list(lf_map.values()))
    print(f"    live_financials: {db_market.count_rows(conn, 'live_financials')}")

    # ---------- 8. policy_cards ----------
    print("[8] policy_cards ...")
    npd = extract_js(os.path.join(HERE, "policy_data.js"), "window.NATIONAL_POLICY_DATA") or {}
    upd = extract_js(os.path.join(HERE, "us_policy_data.js"), "window.US_POLICY_DATA") or {}
    pc_rows = []

    def add_pc(region, ev):
        if not isinstance(ev, dict):
            return
        pcid = f"{region}:{ev.get('type')}:{ev.get('date')}:{ev.get('name')}"
        pc_rows.append({"id": pcid, "region": region, "category": ev.get("type"), "title": ev.get("name"),
                        "summary": ev.get("summary"), "pub_date": ev.get("date"),
                        "source": ("NATIONAL_POLICY_DATA" if region == "cn" else "US_POLICY_DATA"),
                        "manual_override": 0})

    for ev in (npd.get("timeline") or []):
        add_pc("cn", ev)
    for ev in (upd.get("timeline") or []):
        add_pc("us", ev)
    db_market.upsert_rows(conn, "policy_cards", ["id"],
        ["region", "category", "title", "summary", "pub_date", "source", "manual_override"], pc_rows)
    print(f"    policy_cards: {db_market.count_rows(conn, 'policy_cards')}")

    # ---------- 9. macro_indicators ----------
    print("[9] macro_indicators ...")
    md = extract_js(os.path.join(HERE, "macro_data.js"), "window.MACRO_DATA") or {}
    mi_rows = []

    def parse_val(s):
        if s is None:
            return None
        m = re.search(r"-?\d+\.?\d*", str(s))
        return float(m.group()) if m else None

    for ind in (md.get("chinaIndicators") or []) + (md.get("usIndicators") or []):
        if not isinstance(ind, dict):
            continue
        mi_rows.append({"key": ind.get("key"), "period": "current", "value": parse_val(ind.get("current")),
                        "source": ind.get("source"), "is_manual": 0})
    db_market.upsert_rows(conn, "macro_indicators", ["key", "period"],
        ["value", "source", "is_manual"], mi_rows)
    print(f"    macro_indicators: {db_market.count_rows(conn, 'macro_indicators')}")

    conn.close()
    print("DONE market.db migration.")


if __name__ == "__main__":
    main()
