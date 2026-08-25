-- StockInsight MySQL Schema — 3 databases, 36 tables
-- 执行方式：mysql -u <user> -p < scripts/mysql_schema.sql
-- 或 Python: db_mysql.py 中的 init_schema() 函数

-- ============================================================
-- 1. stockinsight_market（行情/财报/宏观，21 表）
-- ============================================================
CREATE DATABASE IF NOT EXISTS stockinsight_market CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE stockinsight_market;

CREATE TABLE IF NOT EXISTS stocks (
  symbol VARCHAR(12) PRIMARY KEY,
  name VARCHAR(50) NOT NULL,
  market ENUM('sh','sz','hk','bj') NOT NULL,
  code VARCHAR(10) NOT NULL,
  currency VARCHAR(8) DEFAULT '¥',
  industry VARCHAR(100),
  listing_date DATE,
  is_custom TINYINT(1) DEFAULT 0
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS quote_snapshot (
  symbol VARCHAR(12) PRIMARY KEY,
  current_price DECIMAL(12,4),
  prev_close DECIMAL(12,4),
  pe_ttm DECIMAL(10,2),
  pb DECIMAL(10,2),
  eps_ttm DECIMAL(12,4),
  total_market_cap_yi DECIMAL(14,2),
  total_shares_yi DECIMAL(14,4),
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS daily_prices (
  symbol VARCHAR(12) NOT NULL,
  trade_date DATE NOT NULL,
  `open` DECIMAL(12,4), high DECIMAL(12,4),
  `low` DECIMAL(12,4), `close` DECIMAL(12,4),
  volume BIGINT, turnover DECIMAL(16,2),
  PRIMARY KEY (symbol, trade_date),
  INDEX idx_date (trade_date)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS dividends (
  symbol VARCHAR(12) NOT NULL,
  year INT NOT NULL,
  ex_dividend_date DATE,
  dividend_per_share DECIMAL(10,4),
  dividend_yield DECIMAL(6,2),
  dividend_type VARCHAR(20),
  INDEX idx_symbol (symbol)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS quarterly_financials (
  symbol VARCHAR(12) NOT NULL,
  period VARCHAR(8) NOT NULL,
  label VARCHAR(8),
  revenue_yi DECIMAL(14,2),
  net_profit_yi DECIMAL(14,2),
  yoy_revenue DECIMAL(8,2),
  yoy_profit DECIMAL(8,2),
  net_cash_flow_operate_yi DECIMAL(14,2),
  net_cash_flow_invest_yi DECIMAL(14,2),
  capex_yi DECIMAL(14,2),
  free_cash_flow_yi DECIMAL(14,2),
  asset_liab_ratio DECIMAL(6,2),
  report_date DATE,
  source VARCHAR(50),
  PRIMARY KEY (symbol, period)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS business_segments (
  symbol VARCHAR(12) NOT NULL,
  period VARCHAR(8) NOT NULL,
  segment_kind VARCHAR(20),
  segment_name VARCHAR(100),
  revenue DECIMAL(16,2),
  ratio DECIMAL(6,2),
  profit_margin DECIMAL(6,2),
  source VARCHAR(50),
  INDEX idx_symbol (symbol, period)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS live_financials (
  symbol VARCHAR(12) PRIMARY KEY,
  report_date DATE,
  annual_revenue DECIMAL(16,2),
  annual_net_profit DECIMAL(16,2),
  roe DECIMAL(6,2),
  debt_ratio DECIMAL(6,2),
  fcf_yield DECIMAL(6,2),
  gross_margin DECIMAL(6,2),
  net_margin DECIMAL(6,2),
  revenue_growth DECIMAL(8,2),
  profit_growth DECIMAL(8,2),
  ocf_to_profit DECIMAL(8,2),
  fetched_period VARCHAR(20),
  source VARCHAR(50)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS margin_data (
  symbol VARCHAR(12) NOT NULL,
  `date` DATE NOT NULL,
  rzye DECIMAL(16,2),
  rzmre DECIMAL(16,2),
  rzche DECIMAL(16,2),
  rqyl DECIMAL(16,2),
  rqmcl DECIMAL(16,2),
  rqchl DECIMAL(16,2),
  rz_ratio DECIMAL(6,2),
  PRIMARY KEY (symbol, `date`)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS turnover_daily (
  symbol VARCHAR(12) NOT NULL,
  trade_date DATE NOT NULL,
  turnover_rate DECIMAL(8,4),
  amount DECIMAL(18,2),
  PRIMARY KEY (symbol, trade_date)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS guba_sentiment (
  symbol VARCHAR(12) PRIMARY KEY,
  posts INT, replies INT,
  sentiment_score DECIMAL(6,2),
  heat_rank INT,
  fetched_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS northbound_holding (
  symbol VARCHAR(12) PRIMARY KEY,
  hold_shares BIGINT,
  hold_ratio DECIMAL(6,2),
  hold_market_cap DECIMAL(16,2),
  `date` DATE,
  source VARCHAR(50)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS roe_history (
  symbol VARCHAR(12) NOT NULL,
  year INT NOT NULL,
  roe DECIMAL(8,2),
  roe_weighted DECIMAL(8,2),
  PRIMARY KEY (symbol, year)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS analyst_forecasts (
  symbol VARCHAR(12) PRIMARY KEY,
  consensus_rating VARCHAR(20),
  consensus_target_price DECIMAL(12,2),
  eps_this_year DECIMAL(10,2),
  eps_next_year DECIMAL(10,2),
  eps_next_two_year DECIMAL(10,2),
  report_count INT,
  fetched_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS region_split (
  symbol VARCHAR(12) NOT NULL,
  year INT NOT NULL,
  status VARCHAR(20),
  overseas_pct DECIMAL(6,2),
  overseas_rev DECIMAL(16,2),
  domestic_rev DECIMAL(16,2),
  domestic_pct DECIMAL(6,2),
  total_rev DECIMAL(16,2),
  ann_date DATE,
  source_url TEXT,
  page INT,
  method VARCHAR(50),
  PRIMARY KEY (symbol, year)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS stock_events (
  symbol VARCHAR(12) NOT NULL,
  event_date DATE NOT NULL,
  event_type VARCHAR(50),
  title VARCHAR(500),
  description TEXT,
  source VARCHAR(50),
  INDEX idx_symbol_date (symbol, event_date)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS market_margin (
  trade_date DATE PRIMARY KEY,
  market_rzye DECIMAL(16,2),
  market_rqye DECIMAL(16,2),
  source VARCHAR(50)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS policy_cards (
  id INT AUTO_INCREMENT PRIMARY KEY,
  region VARCHAR(10),
  category VARCHAR(50),
  title VARCHAR(200),
  summary TEXT,
  pub_date DATE,
  source VARCHAR(100),
  manual_override TINYINT(1) DEFAULT 0
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS macro_indicators (
  indicator_key VARCHAR(50) NOT NULL,
  period VARCHAR(20) NOT NULL,
  value DECIMAL(16,4),
  source VARCHAR(100),
  is_manual TINYINT(1) DEFAULT 0,
  PRIMARY KEY (indicator_key, period)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS celebrity_remarks (
  id INT AUTO_INCREMENT PRIMARY KEY,
  person VARCHAR(100),
  remark TEXT,
  remark_date DATE,
  source VARCHAR(100),
  category VARCHAR(50)
) ENGINE=InnoDB;

-- ============================================================
-- 2. stockinsight_archive（研报/年报原文，5 表）
-- ============================================================
CREATE DATABASE IF NOT EXISTS stockinsight_archive CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE stockinsight_archive;

CREATE TABLE IF NOT EXISTS documents (
  doc_id VARCHAR(64) PRIMARY KEY,
  doc_kind VARCHAR(30),
  symbol VARCHAR(12),
  title VARCHAR(500),
  publish_date DATE,
  source VARCHAR(100),
  source_url TEXT,
  pdf_path VARCHAR(500),
  text_status VARCHAR(20),
  text_content LONGTEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_symbol (symbol),
  INDEX idx_kind_date (doc_kind, publish_date)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS research_reports (
  doc_id VARCHAR(64) PRIMARY KEY,
  symbol VARCHAR(12) NOT NULL,
  publish_date DATE,
  org_name VARCHAR(100),
  org_short VARCHAR(50),
  author VARCHAR(200),
  rating_raw VARCHAR(20),
  rating_norm VARCHAR(20),
  target_price DECIMAL(12,2),
  eps_forecast TEXT,
  risk_points TEXT,
  observation_points TEXT,
  text_kind VARCHAR(20),
  confidence VARCHAR(20),
  INDEX idx_symbol_date (symbol, publish_date)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS filings (
  doc_id VARCHAR(64) PRIMARY KEY,
  symbol VARCHAR(12) NOT NULL,
  ann_date DATE,
  title VARCHAR(500),
  filing_type VARCHAR(30),
  period VARCHAR(8),
  announcement_id VARCHAR(50),
  org_id VARCHAR(50),
  INDEX idx_symbol (symbol),
  INDEX idx_type_date (filing_type, ann_date)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS fetch_watermark (
  scope VARCHAR(50) NOT NULL,
  data_type VARCHAR(50) NOT NULL,
  last_date DATE,
  last_id VARCHAR(100),
  total_fetched INT,
  last_run_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  last_status VARCHAR(20),
  last_error TEXT,
  PRIMARY KEY (scope, data_type)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS fetch_runs (
  id INT AUTO_INCREMENT PRIMARY KEY,
  data_type VARCHAR(50),
  scope VARCHAR(50),
  started_at TIMESTAMP,
  finished_at TIMESTAMP,
  new_docs INT DEFAULT 0,
  new_pdfs INT DEFAULT 0,
  new_texts INT DEFAULT 0
) ENGINE=InnoDB;

-- ============================================================
-- 3. stockinsight_user（用户/自选/笔记，10 表）
-- ============================================================
CREATE DATABASE IF NOT EXISTS stockinsight_user CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE stockinsight_user;

CREATE TABLE IF NOT EXISTS users (
  id INT AUTO_INCREMENT PRIMARY KEY,
  username VARCHAR(50) UNIQUE NOT NULL,
  email VARCHAR(100),
  password_hash VARCHAR(200),
  role VARCHAR(20) DEFAULT 'user',
  status VARCHAR(20) DEFAULT 'active',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  last_login_at TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS sessions (
  token VARCHAR(200) PRIMARY KEY,
  user_id INT NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  expires_at TIMESTAMP,
  user_agent VARCHAR(500),
  ip VARCHAR(50)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS user_state (
  user_id INT NOT NULL,
  `key` VARCHAR(100) NOT NULL,
  `value` LONGTEXT,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, `key`)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS user_settings (
  user_id INT NOT NULL,
  symbol VARCHAR(12) NOT NULL,
  buy_price DECIMAL(12,4),
  buy_source VARCHAR(20),
  sell_price DECIMAL(12,4),
  sell_source VARCHAR(20),
  buy_method VARCHAR(20) DEFAULT 'direct',
  sell_method VARCHAR(20) DEFAULT 'direct',
  PRIMARY KEY (user_id, symbol)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS user_watchlist (
  user_id INT NOT NULL,
  symbol VARCHAR(12) NOT NULL,
  sort_order INT DEFAULT 0,
  pinned TINYINT(1) DEFAULT 0,
  group_id VARCHAR(50),
  note TEXT,
  added_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, symbol)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS user_notes (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  symbol VARCHAR(12),
  category VARCHAR(50),
  tags VARCHAR(200),
  content TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_user_symbol (user_id, symbol)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS user_sotp_custom (
  user_id INT NOT NULL,
  symbol VARCHAR(12) NOT NULL,
  segment_name VARCHAR(100) NOT NULL,
  revenue DECIMAL(16,2),
  ratio DECIMAL(6,2),
  profit_margin DECIMAL(6,2),
  pe DECIMAL(8,2),
  PRIMARY KEY (user_id, symbol, segment_name)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS key_persons (
  symbol VARCHAR(12) NOT NULL,
  person_name VARCHAR(100) NOT NULL,
  title VARCHAR(100),
  age INT,
  education VARCHAR(200),
  tenure_start DATE,
  shares_held BIGINT,
  PRIMARY KEY (symbol, person_name)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS exec_remarks (
  symbol VARCHAR(12) NOT NULL,
  person_name VARCHAR(100) NOT NULL,
  remark TEXT,
  remark_date DATE,
  source VARCHAR(200),
  PRIMARY KEY (symbol, person_name)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS user_removed (
  user_id INT NOT NULL,
  symbol VARCHAR(12) NOT NULL,
  removed_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, symbol)
) ENGINE=InnoDB;

-- ============================================================
-- 完成：3 库 36 表
-- ============================================================
