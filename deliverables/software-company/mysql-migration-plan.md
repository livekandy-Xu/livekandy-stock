# StockInsight MySQL 迁移实施计划 v2（已确认决策）

> 制定：2026-08-20 | 状态：待最终确认 | 专家：SoftwareCompany

## 用户确认决策

| # | 决策 | 内容 |
|---|---|---|
| 1 | MySQL 部署 | **远程 MySQL**，配置文件由用户填写（`mysql_config.json`） |
| 2 | 前端策略 | Phase 4（前端改 API）暂缓，本轮仅做 P1-P3（前端零改动） |
| 3 | localStorage | **全迁移到 MySQL**（不保留 localStorage 作降级） |
| 4 | SQLite 迁移范围 | **archive.db + market.db + user.db 全部迁 MySQL** |
| 5 | 优先级 | 三库同时迁（一次性完成） |

---

## 1. 远程 MySQL 连接方案

### 1.1 配置文件

用户填写 `mysql_config.json`（模板已生成 `mysql_config.template.json`）：

```json
{
  "host": "your-remote-mysql-host",
  "port": 3306,
  "user": "stockinsight",
  "password": "your-password",
  "charset": "utf8mb4",
  "databases": {
    "market": "stockinsight_market",
    "archive": "stockinsight_archive",
    "user": "stockinsight_user"
  },
  "pool_size": 5,
  "pool_recycle": 3600,
  "connect_timeout": 10
}
```

### 1.2 Python 连接模块（db_mysql.py）

```python
import pymysql, json, os, queue, threading

_CONFIG = None
_POOLS = {}

def _load_config():
    global _CONFIG
    if _CONFIG: return _CONFIG
    path = os.path.join(os.path.dirname(__file__), 'mysql_config.json')
    with open(path, 'r', encoding='utf-8') as f:
        _CONFIG = json.load(f)
    return _CONFIG

def get_conn(db_name='market'):
    """获取指定 database 的连接（从连接池）"""
    cfg = _load_config()
    db = cfg['databases'][db_name]
    return pymysql.connect(
        host=cfg['host'], port=cfg['port'],
        user=cfg['user'], password=cfg['password'],
        database=db, charset=cfg['charset'],
        connect_timeout=cfg.get('connect_timeout', 10),
        cursorclass=pymysql.cursors.DictCursor,
        ssl=cfg.get('ssl', {}).get('enabled') and cfg['ssl'] or None
    )
```

### 1.3 远程连接考量

| 问题 | 方案 |
|---|---|
| 网络延迟 | 连接池（pool_size=5）+ 长连接（recycle 1h） |
| archive.db 178MB 迁移 | 批量 INSERT（每 1000 行事务）+ `LOAD DATA INFILE`（如 MySQL 允许） |
| fetch 脚本写远程 | 改为批量 INSERT（收集后一次提交，不逐行写） |
| 离线/断网 | 后端 try-except → 降级到 SQLite（过渡期双写） |
| SSL/TLS | 配置文件支持 ssl.ca/cert/key |

---

## 2. MySQL Schema（完整 DDL）

### 2.1 stockinsight_market（行情/财报/宏观，~21 表）

```sql
-- 股票基础信息
CREATE TABLE stocks (
  symbol VARCHAR(12) PRIMARY KEY,
  name VARCHAR(50) NOT NULL,
  market ENUM('sh','sz','hk','bj') NOT NULL,
  code VARCHAR(10) NOT NULL,
  currency VARCHAR(8) DEFAULT '¥',
  industry VARCHAR(100),
  listing_date DATE,
  is_custom TINYINT(1) DEFAULT 0
);

-- 实时行情快照
CREATE TABLE quote_snapshot (
  symbol VARCHAR(12) PRIMARY KEY,
  current_price DECIMAL(12,4),
  prev_close DECIMAL(12,4),
  pe_ttm DECIMAL(10,2),
  pb DECIMAL(10,2),
  eps_ttm DECIMAL(12,4),
  total_market_cap_yi DECIMAL(14,2),
  total_shares_yi DECIMAL(14,4),
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

-- 日 K 线（~112K 行）
CREATE TABLE daily_prices (
  symbol VARCHAR(12) NOT NULL,
  trade_date DATE NOT NULL,
  open DECIMAL(12,4), high DECIMAL(12,4),
  low DECIMAL(12,4), close DECIMAL(12,4),
  volume BIGINT, turnover DECIMAL(16,2),
  PRIMARY KEY (symbol, trade_date),
  INDEX idx_date (trade_date)
);

-- 分红记录
CREATE TABLE dividends (
  symbol VARCHAR(12) NOT NULL,
  year INT NOT NULL,
  ex_dividend_date DATE,
  dividend_per_share DECIMAL(10,4),
  dividend_yield DECIMAL(6,2),
  dividend_type VARCHAR(20),
  INDEX idx_symbol (symbol)
);

-- 季度财报（~1.3K 行）
CREATE TABLE quarterly_financials (
  symbol VARCHAR(12) NOT NULL,
  period VARCHAR(8) NOT NULL,  -- YYYYMMDD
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
);

-- 业务分部
CREATE TABLE business_segments (
  symbol VARCHAR(12) NOT NULL,
  period VARCHAR(8) NOT NULL,
  segment_kind VARCHAR(20),  -- by_product / by_industry / by_region
  segment_name VARCHAR(100),
  revenue DECIMAL(16,2),
  ratio DECIMAL(6,2),
  profit_margin DECIMAL(6,2),
  source VARCHAR(50),
  INDEX idx_symbol (symbol, period)
);

-- 六关指标
CREATE TABLE live_financials (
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
);

-- 融资融券（~2K 行）
CREATE TABLE margin_data (
  symbol VARCHAR(12) NOT NULL,
  date DATE NOT NULL,
  rzye DECIMAL(16,2),  -- 融资余额
  rzmre DECIMAL(16,2),  -- 融资买入
  rzche DECIMAL(16,2),  -- 融资偿还
  rqyl DECIMAL(16,2),   -- 融券余量
  rqmcl DECIMAL(16,2),  -- 融券卖出
  rqchl DECIMAL(16,2),  -- 融券偿还
  rz_ratio DECIMAL(6,2),
  PRIMARY KEY (symbol, date)
);

-- 5年换手率日序列（~85K 行）
CREATE TABLE turnover_daily (
  symbol VARCHAR(12) NOT NULL,
  trade_date DATE NOT NULL,
  turnover_rate DECIMAL(8,4),
  amount DECIMAL(18,2),
  PRIMARY KEY (symbol, trade_date)
);

-- 股吧热度
CREATE TABLE guba_sentiment (
  symbol VARCHAR(12) PRIMARY KEY,
  posts INT, replies INT,
  sentiment_score DECIMAL(6,2),
  heat_rank INT,
  fetched_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

-- 北向资金
CREATE TABLE northbound_holding (
  symbol VARCHAR(12) PRIMARY KEY,
  hold_shares BIGINT,
  hold_ratio DECIMAL(6,2),
  hold_market_cap DECIMAL(16,2),
  date DATE,
  source VARCHAR(50)
);

-- ROE 历史
CREATE TABLE roe_history (
  symbol VARCHAR(12) NOT NULL,
  year INT NOT NULL,
  roe DECIMAL(8,2),
  roe_weighted DECIMAL(8,2),
  PRIMARY KEY (symbol, year)
);

-- 分析师一致预期
CREATE TABLE analyst_forecasts (
  symbol VARCHAR(12) PRIMARY KEY,
  consensus_rating VARCHAR(20),
  consensus_target_price DECIMAL(12,2),
  eps_this_year DECIMAL(10,2),
  eps_next_year DECIMAL(10,2),
  eps_next_two_year DECIMAL(10,2),
  report_count INT,
  fetched_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

-- 分地区收入
CREATE TABLE region_split (
  symbol VARCHAR(12) NOT NULL,
  year INT NOT NULL,
  status VARCHAR(20),  -- ok / not_found / no_overseas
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
);

-- 重大事件
CREATE TABLE stock_events (
  symbol VARCHAR(12) NOT NULL,
  event_date DATE NOT NULL,
  event_type VARCHAR(50),
  title VARCHAR(500),
  description TEXT,
  source VARCHAR(50),
  INDEX idx_symbol_date (symbol, event_date)
);

-- 全市场融资融券
CREATE TABLE market_margin (
  trade_date DATE PRIMARY KEY,
  market_rzye DECIMAL(16,2),
  market_rqye DECIMAL(16,2),
  source VARCHAR(50)
);

-- 政策卡片
CREATE TABLE policy_cards (
  id INT AUTO_INCREMENT PRIMARY KEY,
  region VARCHAR(10),  -- cn / us
  category VARCHAR(50),
  title VARCHAR(200),
  summary TEXT,
  pub_date DATE,
  source VARCHAR(100),
  manual_override TINYINT(1) DEFAULT 0
);

-- 宏观指标
CREATE TABLE macro_indicators (
  indicator_key VARCHAR(50) NOT NULL,
  period VARCHAR(20) NOT NULL,
  value DECIMAL(16,4),
  source VARCHAR(100),
  is_manual TINYINT(1) DEFAULT 0,
  PRIMARY KEY (indicator_key, period)
);

-- 名人言论
CREATE TABLE celebrity_remarks (
  id INT AUTO_INCREMENT PRIMARY KEY,
  person VARCHAR(100),
  remark TEXT,
  remark_date DATE,
  source VARCHAR(100),
  category VARCHAR(50)
);
```

### 2.2 stockinsight_archive（研报/年报原文，~5 表）

```sql
-- 文档主表（~7.8K 行）
CREATE TABLE documents (
  doc_id VARCHAR(64) PRIMARY KEY,
  doc_kind ENUM('research_report','filing','announcement'),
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
);

-- 研报明细（~6K 行）
CREATE TABLE research_reports (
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
);

-- 财报 filing（~1.8K 行）
CREATE TABLE filings (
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
);

-- 抓取水位
CREATE TABLE fetch_watermark (
  scope VARCHAR(50) NOT NULL,
  data_type VARCHAR(50) NOT NULL,
  last_date DATE,
  last_id VARCHAR(100),
  total_fetched INT,
  last_run_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  last_status VARCHAR(20),
  last_error TEXT,
  PRIMARY KEY (scope, data_type)
);

-- 抓取批次
CREATE TABLE fetch_runs (
  id INT AUTO_INCREMENT PRIMARY KEY,
  data_type VARCHAR(50),
  scope VARCHAR(50),
  started_at TIMESTAMP,
  finished_at TIMESTAMP,
  new_docs INT DEFAULT 0,
  new_pdfs INT DEFAULT 0,
  new_texts INT DEFAULT 0
);
```

### 2.3 stockinsight_user（用户/自选/笔记，~10 表）

```sql
-- 用户账号
CREATE TABLE users (
  id INT AUTO_INCREMENT PRIMARY KEY,
  username VARCHAR(50) UNIQUE NOT NULL,
  email VARCHAR(100),
  password_hash VARCHAR(200),
  role VARCHAR(20) DEFAULT 'user',
  status VARCHAR(20) DEFAULT 'active',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  last_login_at TIMESTAMP
);

-- 会话
CREATE TABLE sessions (
  token VARCHAR(200) PRIMARY KEY,
  user_id INT NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  expires_at TIMESTAMP,
  user_agent VARCHAR(500),
  ip VARCHAR(50)
);

-- 用户设置（买卖价等）
CREATE TABLE user_settings (
  user_id INT NOT NULL,
  symbol VARCHAR(12) NOT NULL,
  buy_price DECIMAL(12,4),
  buy_source VARCHAR(20),
  sell_price DECIMAL(12,4),
  sell_source VARCHAR(20),
  buy_method VARCHAR(20) DEFAULT 'direct',
  sell_method VARCHAR(20) DEFAULT 'direct',
  PRIMARY KEY (user_id, symbol)
);

-- 自选股
CREATE TABLE user_watchlist (
  user_id INT NOT NULL,
  symbol VARCHAR(12) NOT NULL,
  sort_order INT DEFAULT 0,
  pinned TINYINT(1) DEFAULT 0,
  group_id VARCHAR(50),
  note TEXT,
  added_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, symbol)
);

-- 笔记
CREATE TABLE user_notes (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  symbol VARCHAR(12),
  category VARCHAR(50),  -- stock / market_view / investment_thought
  tags VARCHAR(200),     -- buy / sell / ...
  content TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_user_symbol (user_id, symbol)
);

-- SOTP 自定义估值
CREATE TABLE user_sotp_custom (
  user_id INT NOT NULL,
  symbol VARCHAR(12) NOT NULL,
  segment_name VARCHAR(100),
  revenue DECIMAL(16,2),
  ratio DECIMAL(6,2),
  profit_margin DECIMAL(6,2),
  pe DECIMAL(8,2),
  PRIMARY KEY (user_id, symbol, segment_name)
);

-- 关键人
CREATE TABLE key_persons (
  symbol VARCHAR(12) NOT NULL,
  person_name VARCHAR(100) NOT NULL,
  title VARCHAR(100),
  age INT,
  education VARCHAR(200),
  tenure_start DATE,
  shares_held BIGINT,
  PRIMARY KEY (symbol, person_name)
);

-- 高管言论
CREATE TABLE exec_remarks (
  symbol VARCHAR(12) NOT NULL,
  person_name VARCHAR(100) NOT NULL,
  remark TEXT,
  remark_date DATE,
  source VARCHAR(200),
  PRIMARY KEY (symbol, person_name)
);

-- 已删除股票
CREATE TABLE user_removed (
  user_id INT NOT NULL,
  symbol VARCHAR(12) NOT NULL,
  removed_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, symbol)
);
```

---

## 3. localStorage → MySQL 迁移映射

| localStorage 键 | → MySQL 表 | 迁移方式 |
|---|---|---|
| `stockinsight_quotes` | quote_snapshot | 读取 → 批量 INSERT |
| `stockinsight_settings` | user_settings | 解析 JSON → 逐股 INSERT |
| `stockinsight_watchlist` | user_watchlist | 数组 → 逐股 INSERT |
| `stockinsight_notes` | user_notes | 数组 → 逐条 INSERT |
| `stockinsight_custom_stocks` | stocks (is_custom=1) | 解析 → INSERT |
| `stockinsight_removed` | user_removed | 数组 → 逐股 INSERT |
| `stockinsight_sotp_custom_*` | user_sotp_custom | 逐键解析 → INSERT |
| `stockinsight_keypersons_cache` | key_persons | 解析 → INSERT |
| `stockinsight_execremarks` | exec_remarks | 解析 → INSERT |
| `stockinsight_full_data` | — (废弃，数据已在 MySQL 各表) | 不迁移 |

### 迁移脚本流程

```
1. 前端导出 localStorage 为 JSON（新增 /api/export_localStorage 端点）
2. 后端接收 JSON → 逐表 INSERT 到 MySQL
3. 前端清除 localStorage（切换为 API 读取）
4. 验证：MySQL 查询行数 vs localStorage 键数对齐
```

---

## 4. 分阶段实施（修订版）

### Phase 1：MySQL 环境 + Schema（~2h）

| # | 任务 | 产出 |
|---|---|---|
| 1.1 | 用户填写 `mysql_config.json` | 远程连接凭据 |
| 1.2 | `pip install pymysql` | Python MySQL 驱动 |
| 1.3 | 创建 `db_mysql.py`（连接池 + get_conn） | 连接模块 |
| 1.4 | 执行 `scripts/mysql_schema.sql`（3 库 ~36 张表 DDL） | 表结构就绪 |
| 1.5 | 连接测试（`SELECT 1`） | 远程连通验证 |

### Phase 2：数据迁移（~4h）

| # | 任务 | 数据量 | 方法 |
|---|---|---|---|
| 2.1 | market.db 11 表 → MySQL market | 16MB / 112K+ 行 | 批量 INSERT（1000行/批） |
| 2.2 | archive.db 5 表 → MySQL archive | 178MB / 7.8K+ 行 | `LOAD DATA` 或批量 INSERT |
| 2.3 | user.db 3 表 → MySQL user | 264KB / 18 行 | 直接 INSERT |
| 2.4 | JS 数据文件 13 个 → MySQL 对应表 | 7.5MB | Python 解析 JS → INSERT |
| 2.5 | localStorage 10 键 → MySQL user 表 | ~250KB | 前端导出 JSON → 后端导入 |
| 2.6 | 行数核对 + 抽样验证 | — | 每表 `SELECT COUNT(*)` vs 源 |

### Phase 3：后端切换（~4h）

| # | 任务 | 改动 |
|---|---|---|
| 3.1 | `db_mysql.py` 实现完整 CRUD 接口 | 替代 db_market / db_user / archive_db |
| 3.2 | data_server.py 全部 `sqlite3.connect` → `db_mysql.get_conn` | ~20 处替换 |
| 3.3 | fetch_*.py 脚本改写 MySQL | 写 MySQL 不再写 SQLite/JS |
| 3.4 | 新增 `gen_js_from_mysql.py` | 从 MySQL 生成 13 个 JS 文件（前端兼容） |
| 3.5 | API 端点验证 | 每个 /api/* 返回正确数据 |
| 3.6 | 前端清除 localStorage | 切换为 pullUserStateFromServer（已有） |

### Phase 4：验证 + 清理（~2h）

| # | 任务 |
|---|---|
| 4.1 | 端到端测试：新增股票 → 更新完整数据 → 所有模块渲染 |
| 4.2 | 慢查询排查 + 索引优化 |
| 4.3 | SQLite 文件归档到 `data/_sqlite_backup/` |
| 4.4 | `mysqldump` 备份策略 |
| 4.5 | `.gitignore` 更新（mysql_config.json 不入库） |

---

## 5. 新增文件清单

| 文件 | 用途 |
|---|---|
| `mysql_config.json` | 用户填写远程 MySQL 凭据（gitignore） |
| `mysql_config.template.json` | 模板（已生成） |
| `db_mysql.py` | MySQL 连接池 + CRUD 接口 |
| `scripts/mysql_schema.sql` | 3 库 36 表 DDL |
| `scripts/migrate_sqlite_to_mysql.py` | SQLite → MySQL 迁移脚本 |
| `scripts/migrate_js_to_mysql.py` | JS 数据文件 → MySQL 迁移脚本 |
| `scripts/migrate_localStorage.py` | localStorage → MySQL 迁移脚本 |
| `scripts/gen_js_from_mysql.py` | 从 MySQL 生成 JS 文件（前端兼容层） |

---

## 6. 风险与缓解

| 风险 | 等级 | 缓解 |
|---|---|---|
| 远程 MySQL 网络延迟 | 中 | 连接池 + 批量操作 + 本地缓存 |
| archive.db 178MB 迁移慢 | 中 | 批量 INSERT 1000行/事务 + 进度条 |
| fetch 脚本写远程慢 | 中 | 改批量 INSERT（收集后一次提交） |
| 前端 63 处 JS 全局断裂 | 低 | `gen_js_from_mysql.py` 生成兼容 JS 文件 |
| localStorage 数据丢失 | 低 | 先导出 JSON 备份再清除 |
| 过渡期双写一致性 | 中 | Phase 3 期间 SQLite + MySQL 双写 → 验证后停 SQLite |
| 远程 MySQL 不可达 | 中 | try-except 降级 + 重连逻辑 |

---

## 7. 等待用户最终确认

1. ✅ 远程 MySQL — 配置文件由用户填写
2. ✅ localStorage 全迁移到 MySQL
3. ✅ archive.db + market.db + user.db 全迁 MySQL
4. ⏳ 用户填写 `mysql_config.json` 后开始 Phase 1

**请确认：**
- 是否同意此计划？确认后我开始实施 Phase 1。
- 请填写 `mysql_config.json`（模板在 `mysql_config.template.json`）。
