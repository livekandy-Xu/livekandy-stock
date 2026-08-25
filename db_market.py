"""market.db — 共享结构化数据单一真相源（StockInsight 持久化地基 T01）。

原生 sqlite3，WAL 模式，零第三方依赖。仅负责建表、连接与通用幂等 upsert，
不读取/修改任何现有功能代码，不破坏 data_server.py / fetch 脚本 / 前端。

DB 文件落 data/market.db（被 .gitignore 忽略，由迁移/抓取脚本生成与维护）。
"""
import os
import sqlite3
from datetime import datetime

HERE = os.path.dirname(os.path.abspath(__file__))
MARKET_DB_PATH = os.path.join(HERE, "data", "market.db")

SCHEMA = """
CREATE TABLE IF NOT EXISTS stocks (
  symbol TEXT PRIMARY KEY,
  name TEXT,
  market TEXT NOT NULL,
  code TEXT,
  currency TEXT,
  industry TEXT,
  listing_date TEXT,
  is_custom INTEGER DEFAULT 0,
  data_source TEXT,
  last_full_fetch TEXT,
  created_at TEXT,
  updated_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_stocks_market ON stocks(market);

CREATE TABLE IF NOT EXISTS quote_snapshot (
  symbol TEXT PRIMARY KEY,
  current_price REAL, prev_close REAL, pe_ttm REAL, pb REAL,
  eps_ttm REAL, total_market_cap_yi REAL, total_shares_yi REAL,
  dps_ttm REAL, dividend_yield REAL,
  refreshed_at TEXT
);

CREATE TABLE IF NOT EXISTS daily_prices (
  symbol TEXT NOT NULL, trade_date TEXT NOT NULL,
  open REAL, high REAL, low REAL, close REAL,
  volume REAL, turnover REAL,
  PRIMARY KEY (symbol, trade_date)
);
CREATE INDEX IF NOT EXISTS idx_daily_symbol ON daily_prices(symbol, trade_date DESC);

CREATE TABLE IF NOT EXISTS dividends (
  symbol TEXT NOT NULL, year INTEGER, ex_dividend_date TEXT,
  dividend_per_share REAL, dividend_yield REAL, dividend_type TEXT,
  PRIMARY KEY (symbol, year, ex_dividend_date)
);

CREATE TABLE IF NOT EXISTS quarterly_financials (
  symbol TEXT NOT NULL, period TEXT NOT NULL,
  revenue REAL, net_profit REAL, ops_cashflow REAL, fcf REAL,
  gross_margin REAL, source TEXT, gap_flags TEXT,
  PRIMARY KEY (symbol, period)
);

CREATE TABLE IF NOT EXISTS business_segments (
  symbol TEXT NOT NULL, period TEXT NOT NULL,
  segment_kind TEXT NOT NULL, segment_name TEXT NOT NULL,
  revenue REAL, ratio REAL, source TEXT,
  PRIMARY KEY (symbol, period, segment_kind, segment_name)
);

CREATE TABLE IF NOT EXISTS live_financials (
  symbol TEXT NOT NULL, report_date TEXT NOT NULL,
  annual_revenue REAL, annual_net_profit REAL,
  roe REAL, debt_ratio REAL, fcf_yield REAL,
  source TEXT, gap_flags TEXT,
  PRIMARY KEY (symbol, report_date)
);

CREATE TABLE IF NOT EXISTS six_gate (
  symbol TEXT PRIMARY KEY,
  gate1_pass INTEGER, gate2_pass INTEGER, gate3_pass INTEGER,
  gate4_pass INTEGER, gate5_pass INTEGER, gate6_pass INTEGER,
  notes TEXT, updated_at TEXT
);

CREATE TABLE IF NOT EXISTS policy_cards (
  id TEXT PRIMARY KEY, region TEXT NOT NULL,
  category TEXT, title TEXT, summary TEXT,
  pub_date TEXT, source TEXT, manual_override INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_policy_region ON policy_cards(region, category);

CREATE TABLE IF NOT EXISTS macro_indicators (
  key TEXT NOT NULL, period TEXT NOT NULL,
  value REAL, source TEXT, is_manual INTEGER DEFAULT 0,
  PRIMARY KEY (key, period)
);

CREATE TABLE IF NOT EXISTS data_refresh_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT, symbol TEXT, data_type TEXT,
  start_date TEXT, end_date TEXT, rows_fetched INTEGER,
  status TEXT, error_message TEXT, refreshed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_refresh_symbol ON data_refresh_log(symbol, refreshed_at DESC);
"""


def get_market_conn():
    os.makedirs(os.path.dirname(MARKET_DB_PATH), exist_ok=True)
    conn = sqlite3.connect(MARKET_DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode = WAL")
    conn.execute("PRAGMA busy_timeout = 5000")
    return conn


def init_market_db():
    conn = get_market_conn()
    try:
        conn.executescript(SCHEMA)
        conn.commit()
    finally:
        conn.close()


def upsert_rows(conn, table, pk_cols, cols, rows):
    """通用幂等 upsert。rows: list[dict]，键须覆盖 pk_cols + cols。可重跑。"""
    if not rows:
        return 0
    all_cols = list(dict.fromkeys(pk_cols + cols))
    col_defs = ", ".join(all_cols)
    placeholders = ", ".join("?" for _ in all_cols)
    update_cols = [c for c in all_cols if c not in pk_cols]
    if update_cols:
        update_clause = ", ".join(f"{c}=excluded.{c}" for c in update_cols)
    else:
        update_clause = f"{pk_cols[0]}=excluded.{pk_cols[0]}"
    sql = (f"INSERT INTO {table} ({col_defs}) VALUES ({placeholders}) "
           f"ON CONFLICT({', '.join(pk_cols)}) DO UPDATE SET {update_clause}")
    params = [tuple(r.get(c) for c in all_cols) for r in rows]
    cur = conn.executemany(sql, params)
    conn.commit()
    return cur.rowcount


def count_rows(conn, table):
    return conn.execute(f"SELECT COUNT(*) AS n FROM {table}").fetchone()["n"]


if __name__ == "__main__":
    init_market_db()
    print("market.db initialized at", MARKET_DB_PATH)
