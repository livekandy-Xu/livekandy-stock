# StockInsight 复盘宝 — 业务逻辑全景与持久化优化设计

- **文档版本**：v1（分析 + 设计，不含代码）
- **作者**：架构师 高见远（software-architect）
- **日期**：2026-08-13
- **依据**：实地读取 `data_server.py`、`js/data.js`、`py-backend/*`、`archive_db.py`、`user_data.json`、`data/archive.db`、`data/stockinsight.db`、根 `stockinsight.db`、多用户化评估/基础 PRD、`.workbuddy/memory/MEMORY.md`
- **硬约束（全程遵守）**：no-build vanilla JS；数据诚信（仅公开免费源、绝不编造、缺失显式标 GAP、港股/A股仅数据源区分）；A股红涨绿跌（仅 UI 层）。

---

## 0. 核心结论（TL;DR）

1. **现状比直觉乐观，且已部分落地**：项目里**已经存在 3 个 SQLite 库**，其中 `data/archive.db`（182MB）正是「非结构化→文件 + 元数据/全文入 DB」的成熟范式（documents 表存 `pdf_path` + `text_content`，PDF 落 `data/pdf/{research|filings}/{symbol}/`）。约 6000 个 PDF **并非散存**，而是已被归档管线整齐管理。
2. **`user_data.json` 现状**：8.2MB（较记忆中 5MB 已增长），仅 2 个顶层键 `state`(8.03MB)+`savedAt`；`state` 内 20 个子键中 **99.63% 是共享市场数据**（`stockinsight_full_data` 56.8% + `stockinsight_custom_stocks` 42.7%），**私有仅 ~21KB**（watchlist/settings/notes/sotp_pe_*/buysell_* 等）。"私有/共享必须拆分"的判断成立。
3. **无需从零设计 DB**：多用户基础 PRD 已拍板「共享一份 + 私有按 user_id 行级隔离」，并在根 `stockinsight.db` 落地了 `users`/`sessions`/`user_state(user_id,key,value)`/`market_cache` 表。本设计在**复用既有决策与既有库**之上做整合，避免推倒重来。
4. **目标布局（推荐）**：3 个库职责清晰 —— `data/market.db`（共享结构化，单一真相源）、`data/archive.db`（非结构化 PDF/研报，沿用）、`data/user.db`（私有按用户）。`data_server.py`（stdlib 零依赖，契合 no-build）原地加持久化层即可，**不强制切 FastAPI**。
5. **迁移可平滑非破坏**：先双写（DB + 保留 `user_data.json` 作为兼容/回退），回填脚本幂等，soak 后再停双写。

---

## 1. 业务逻辑全景图

### 1.1 模块与数据流（文字 + ASCII）

```
                公开免费源（仅此一类，绝不收费）
   ┌──────────────────────────────────────────────────────────────┐
   │  A股: 腾讯/gtimg、新浪、巨潮、东财、akshare                      │
   │  港股: 腾讯自选股、港交所披露易 hkexnews、akshare(hk)            │
   └──────────────────────────────────────────────────────────────┘
                              │  fetch_*.py / gen_*.py / universe.py
                              ▼
   ┌───────────────────── 数据生产层（Python，离线/定时）────────────────────┐
   │  universe.py            → 股票宇宙（53A + 12HK = 65，一视同仁）           │
   │  fetch_cash_flow / *_quarterly / *_financials / *_hk_*                     │
   │  fetch_business_segments / gen_live_financials / fetch_research_*         │
   │  fetch_filings_archive / fetch_research_archive → archive.db + data/pdf   │
   │  产出：js/*.js 数据文件(静态提交) + archive.db(文档) + (未来) market.db    │
   └───────────────────────────────────────────────────────────────────────────┘
                              │  浏览器加载 index.html / prototype.html
                              ▼
   ┌───────────────────── 前端运行时（vanilla JS，无构建）───────────────────┐
   │  state.js 合并 extra_stocks + watchlist + 运行时股 → allStocks            │
   │  三面板: panels_tech(技术面) / panels_fund(基本面) / panels_sent(情绪面)  │
   │  分析引擎: sixgate(伯克希尔六关) sotp(SOTP估值) buysell(凯利/仓位)        │
   │            intrinsic(套利空间) policy(中/美政策) notes(Notes笔记)         │
   │  数据层: data_holistic(hxFacts 整体化事实) → provenance(逐条血缘/GAP)     │
   └───────────────────────────────────────────────────────────────────────────┘
                              │  js/data.js 猴补丁劫持 localStorage.setItem
                              ▼
   ┌───────────────────── 持久化层（当前）───────────────────────────────────┐
   │  localStorage(内存层 _bigStore 兜底配额) ──setItem 防抖──▶ /api/save_user_data
   │                                                  data_server.py ─▶ user_data.json(整份原子替换)
   │  读: 启动 pullUserStateFromServer() ◀── /api/load_user_data ◀── user_data.json
   └───────────────────────────────────────────────────────────────────────────┘
```

### 1.2 关键数据流要点

- **数据生于 Python，死于 JSON 文件 + 浏览器 localStorage**：fetch 脚本产出 `js/*.js` 数据常量（如 `QUARTERLY_FINANCIALS`、`LIVE_FINANCIALS`、`BUSINESS_SEGMENTS`、`REAL_STOCK_DATA`），`data_server.py` 也会在 `/api/fetch` 后**现场生成** `js/live_financials.js`、`js/quarterly_financials.js`。
- **UI 状态经猴补丁收敛到 `user_data.json`**：`setupServerSync()`（js/data.js:340）重写 `localStorage.setItem`，任何持久化写入防抖推 `/api/save_user_data`；`_merge_full_data_protected()` 对 `full_data`/`custom_stocks` 取并集防覆盖。这正是 MEMORY 所说"私有数据已收敛到 2 接口 + ~100 行前端"。
- **股票一视同仁**：`universe.py::load_full_universe()` 去重得全量宇宙，唯一区分只在数据源（港股走 hk 接口、A股走 A股接口）。

---

## 2. 当前持久化盘点（Inventory）

### 2.1 `data_server.py` 的 12 个 `/api/*` 落盘实况

| 端点 | 落盘动作 | 落点 |
|---|---|---|
| `/api/fetch` | 抓取单股行情/K线/分红/财报/六关/新闻 | 仅回传前端（前端再写 localStorage→`user_data.json`）；同时**生成** `js/live_financials.js`、`js/quarterly_financials.js` |
| `/api/save_user_data` (POST) | `_handle_save_user_data`：整份 `state` 原子写盘（pid+线程 tmp + `os.replace`）+ 私有 watchlist 固化 | **`user_data.json`**（非 DB） |
| `/api/load_user_data` (GET) | `_handle_load_user_data`：整份读回 | 从 **`user_data.json`** 读 |
| `/api/fetch_macro` `/api/fetch_celebrity` | 抓取宏观/名人言论（静态快照提示） | 回传前端 |
| `/api/fetch_observe` `/api/fetch_key_persons` `/api/fetch_exec_remarks` `/api/fetch_analyst_forecast` | 抓取观察/关键人/管理层言论/一致预期 | 回传前端 |
| `/api/fetch_research` `/api/fetch_news_count` `/api/fetch_margin` | 研报/新闻量/融资融券 | 回传前端 |
| `/api/extract_url` | URL 正文抽取 | 回传 |
| `/api/archive/store` `/api/archive/{stats,reports,filings,doc,pdf}` | 归档读写 | **`data/archive.db`** + `data/pdf/**` |
| `/api/data_inventory` | 数据血缘/清单 | 扫描 js 模块 + `archive.db` |

**关键事实**：`data_server.py` 主流程**不使用 SQLite** 存用户态——`user_data.json` 是其唯一磁盘落点。SQLite 仅出现在**另一套已存在的后端**（见 2.5）。

### 2.2 `js/data.js` 猴补丁劫持现状（已确认）

- `setupServerSync()`（:340）重写 `localStorage.setItem`，对每个 `stockinsight_*`/`macro_*` 键防抖（`scheduleServerPush`，400ms）推 `/api/save_user_data`；`pagehide`/`beforeunload` 用 `sendBeacon` flush。
- `_isAppKey(k)`（:161）只收集本项目前缀键，避免污染其它 file:// 页面。
- 大键 `stockinsight_full_data`/`stockinsight_custom_stocks` 走内存层 `_bigStore`（`hxGetBig`/`hxSetBig`），绕开 5MB 配额——但**最终仍序列化进 `user_data.json`**（这也是它涨到 8MB 的原因）。
- `pullUserStateFromServer()`（:313）启动拉取并 `applyAllState` 应用。

### 2.3 `user_data.json` 真实结构（实测）

```
user_data.json (8,214,823 bytes)
└─ state (8,035,887 chars)            ← 实际承载所有键
   ├─ stockinsight_full_data       56.79%  SHARED  K线/分红/财报/六关/新闻(全宇宙)
   ├─ stockinsight_custom_stocks    42.67%  SHARED  自定义股完整数据(公开源抓取)
   ├─ stockinsight_quotes            0.18%  SHARED  实时行情快照
   ├─ stockinsight_settings          0.13%  PRIVATE UI/计算偏好
   ├─ stockinsight_watchlist         0.10%  PRIVATE 自选股列表
   ├─ stockinsight_execremarks      0.08%  PRIVATE 管理层言论标注
   ├─ stockinsight_stock_tags        0.02%  PRIVATE 个股标签
   ├─ stockinsight_reportnotes      0.01%  PRIVATE 研报跟踪笔记
   ├─ stockinsight_buysell_<SYM>    0.01%×N PRIVATE 买卖目标价/方法(按股)
   ├─ stockinsight_notes            0.00%  PRIVATE 上下文笔记
   ├─ macro_*_manual                  ~     PRIVATE 宏观手工覆盖值
   ├─ stockinsight_sotp_pe_<SYM>     ~     PRIVATE SOTP 手工分部估值(按股)
   ├─ stockinsight_tag_vocab / provenance / schema_version   PRIVATE/系统
   └─ (共 20 子键)
└─ savedAt
```
**占比**：共享 99.63% / 私有 0.24%（私有约 21KB，与 MEMORY「99.6% 共享、私有 ~22KB」一致，记忆未过时）。

### 2.4 `js/*.js` 数据文件的产出方（实测映射）

| 数据文件 | JS 变量 | 产出脚本 |
|---|---|---|
| `js/quarterly_financials.js` | `QUARTERLY_FINANCIALS` | `fetch_cash_flow.py`(FCF) + `fetch_hk_quarterly.py` + `fetch_financials.py` + `fetch_hk_financials.py`；`data_server.py`(:631)现场生成 |
| `js/live_financials.js` | `LIVE_FINANCIALS` | `gen_live_financials.py`(akshare 六关+年度)；`data_server.py`(:547)生成 |
| `business_segments.js`(root) | `BUSINESS_SEGMENTS` | `fetch_business_segments.py`(T5) + `fetch_missing_segments.py` |
| `buffett_data.js` / `buffett_us_data.js` | (常量) | 六关参考/阈值（半静态） |
| `policy_data.js` / `us_policy_data.js` | (常量) | 中/美政策卡片（半静态，部分手录） |
| `real_data.js`(`REAL_STOCK_DATA`) | `REAL_STOCK_DATA` | `build_westock_*.py` + `gen_extra_stocks.py` + `universe.py` |
| `macro_data.js` / `macro_growth_data.js` | (常量) | 宏观指标（半静态 + `macro_*_manual` 覆盖） |
| `js/data_holistic.js` | `hxFacts` | 整体化事实聚合（L0） |
| `js/analyst_forecast.js`(`ANALYST_FORECASTS`) / `js/roe_history.js` / `js/margin_data.js` / `js/news_count.js` / `js/northbound_data.js` / `js/holders.js`(`HOLDERS_LIVE`) / `js/pe_history.js` | 各模块常量 | 对应 `fetch_*.py` 脚本 |
| `data/pdf/**` | — | `fetch_filings_archive.py`(巨潮/港交所) + `fetch_research_archive.py`(东财) → `archive_db.py` |

### 2.5 已存在的三个 SQLite 库（关键发现）

| 文件 | 大小 | 由谁建 | 表 |
|---|---|---|---|
| **根 `stockinsight.db`** | 7.8MB | `server_fastapi.py`（多用户后端） | `users`,`sessions`,**`user_state(user_id,key,value)`**,`market_cache`,`llm_quota` |
| **`data/stockinsight.db`** | 159KB | `py-backend/main.py`+`db.py`（FastAPI 数据层+计算引擎） | `stocks`(含 buy_price/sell_price/notes **私有字段混入**),`stock_daily_prices`,`stock_dividends`,`stock_financial`,`stock_pe_history`,`data_refresh_log`,`sessions`,`messages` |
| **`data/archive.db`** | 182MB | `archive_db.py` | `documents`(pdf_path+text_content),`research_reports`,`filings`,`fetch_watermark`,`fetch_runs` |

> ⚠️ **歧义点**：两个同名 `stockinsight.db`（根 vs `data/`）职责重叠，且 `data/stockinsight.db.stocks` 把私有字段（buy_price/notes）和共享字段混在一张表里——这正是本设计要修正的反模式。

### 2.6 `data/pdf/` 与 localStorage / sessionStorage 使用点

- **PDF**：`data/pdf/research/<SYM>/` 与 `data/pdf/filings/<SYM>/`，**共 6096 个文件**，已被 `archive.db.documents.pdf_path` 索引，元数据/全文入库。**并非散存**。
- **localStorage**：`js/data.js` 全套劫持；另 `state.js` 读过 `stockinsight_watchlist` 等。
- **sessionStorage**：全仓未发现使用（grep 无命中），可忽略。

---

## 3. 结构化 vs 非结构化分类

| 数据类别 | 是否结构化 | 建议落点 | 理由 |
|---|---|---|---|
| 股票宇宙/主表（symbol,name,market,industry…） | 是 | **market.db.`stocks`** | 强 schema、按 symbol 查询 |
| 实时行情快照 | 是 | market.db.`quote_snapshot` | 键值型时序，按 symbol 索引 |
| 日 K 线 | 是（时序） | market.db.`daily_prices` | 多维数值，按 (symbol,date) |
| 分红记录 | 是 | market.db.`dividends` | 规整年/除权结构 |
| 单季财报（营收/净利/OCF/FCF） | 是 | market.db.`quarterly_financials` | 规整期次结构 |
| 业务分部 | 是 | market.db.`business_segments` | (symbol,period,segment) 三元 |
| 实时财务/六关指标 | 是 | market.db.`live_financials`+`six_gate` | 固定字段集 |
| 中/美政策卡片 | 半（小、查询用） | market.db.`policy_cards` | 需按 region/category 过滤 |
| 宏观指标 + 手工覆盖 | 半 | market.db.`macro_indicators` | 维度固定，覆盖值标 is_manual |
| SOTP 计算结果（派生） | 是（派生） | 运行时算 / market.db 缓存 | 可由输入重算，非必须持久 |
| **PDF 年报/季报/研报** | **否** | **文件 `data/pdf/**` + archive.db(documents/research_reports/filings)** | 二进制 + 长文本，已是正确范式 |
| 抽取全文（搜索用） | 半（长文本） | archive.db.`documents.text_content` | 入库便于检索，保留原文路径 |
| 生成报告 HTML（SOTP/叙事） | 否（派生） | 文件 `data/reports/<SYM>/*.html` | 可由数据重生成，存文件即可 |
| 图片/图表导出 | 否 | 文件 `data/assets/` | 二进制 |
| **自选股/watchlist** | 是（私有） | **user.db.`user_state`** | 按 user_id 隔离 |
| **买卖目标价/方法** | 是（私有） | user.db.`user_state`(或 `user_buysell` 表) | 私有、按股 |
| **Notes 笔记** | 半（私有） | user.db.`user_state`(或 `notes` 表) | 私有、按股+用户 |
| **SOTP 手工分部估值** | 是（私有输入） | user.db.`user_state`(或 `sotp_inputs` 表) | 私有输入 |
| **个股标签/研报笔记/管理层标注** | 半（私有） | user.db.`user_state` | 私有键值 |
| **UI 偏好/宏手动覆盖** | 是（私有） | user.db.`user_state` | 私有键值 |

**判定原则**：能用固定字段 + 稳定主键（symbol/date/user_id）描述、需多维查询/聚合 → **结构化入 DB**；二进制、长自由文本、可由数据重生成 → **文件 + DB 元数据**。

---

## 4. 目标持久化架构设计

### 4.1 数据库选型

**强烈建议 SQLite（WAL）**，理由（与既有评估一致）：
- 项目已评估过多用户化用 FastAPI + SQLite(WAL) + Caddy；vanilla 前端无需重客户端。
- 单文件、零运维、可 `git` 忽略 + 备份脚本；WAL 支持并发读 + 单写者，足够 ≤5 人。
- 已有 `archive.db`(182MB)/`data/stockinsight.db` 实证可行；Python 标准库 `sqlite3` 零依赖，契合 no-build。
- 未来如需更强并发，SQLite→Postgres 迁移路径平滑（ORM 可选）。

### 4.2 推荐文件布局（3 库清晰分离）

```
data/
├─ market.db          # 共享结构化（单一真相源，fetch 脚本维护）
├─ user.db            # 私有按用户（user_state / users / sessions）
├─ archive.db         # 非结构化归档（沿用，已 182MB）
├─ pdf/
│  ├─ research/<SYM>/<doc_id>.pdf
│  └─ filings/<SYM>/<doc_id>.pdf
├─ reports/<SYM>/<type>_<date>.html   # 生成的 SOTP/叙事报告（派生）
├─ assets/            # 图片/图表导出
└─ exports/           # 用户导出备份（现有 exportDataFile）
```

> **整合建议**：将现有根 `stockinsight.db` 的 `user_state`/`users`/`sessions` 迁到 `data/user.db`；将 `data/stockinsight.db` 的 `stocks/daily_prices/dividends/financial` 等迁到 `data/market.db` 并**剥离私有字段**（buy_price/notes 移入 user.db）。消除"两个 stockinsight.db"歧义。

### 4.3 核心表结构草案（market.db — 共享）

```sql
-- 股票主表（宇宙 + 共享元数据；绝不存私有字段）
CREATE TABLE stocks (
  symbol          TEXT PRIMARY KEY,        -- 600519.SH / 00700.HK
  name            TEXT,
  market          TEXT NOT NULL,           -- a | hk | sz | sh
  code            TEXT,
  currency        TEXT,                    -- ¥ | HK$
  industry        TEXT,
  listing_date    TEXT,
  is_custom       INTEGER DEFAULT 0,
  data_source     TEXT,                    -- 腾讯/新浪/akshare(仅区分源)
  last_full_fetch TEXT,
  created_at      TEXT, updated_at TEXT
);
CREATE INDEX idx_stocks_market ON stocks(market);

-- 实时行情快照（替代 stockinsight_quotes）
CREATE TABLE quote_snapshot (
  symbol          TEXT PRIMARY KEY,
  current_price   REAL, prev_close REAL, pe_ttm REAL, pb REAL,
  eps_ttm         REAL, total_market_cap_yi REAL, total_shares_yi REAL,
  dps_ttm         REAL, dividend_yield REAL,
  refreshed_at    TEXT
);

-- 日 K 线（替代 full_data.price_history）
CREATE TABLE daily_prices (
  symbol      TEXT NOT NULL, trade_date TEXT NOT NULL,
  open REAL, high REAL, low REAL, close REAL,
  volume REAL, turnover REAL,
  PRIMARY KEY (symbol, trade_date)
);
CREATE INDEX idx_daily_symbol ON daily_prices(symbol, trade_date DESC);

-- 分红
CREATE TABLE dividends (
  symbol TEXT NOT NULL, year INTEGER, ex_dividend_date TEXT,
  dividend_per_share REAL, dividend_yield REAL, dividend_type TEXT,
  PRIMARY KEY (symbol, year, ex_dividend_date)
);

-- 单季财报
CREATE TABLE quarterly_financials (
  symbol TEXT NOT NULL, period TEXT NOT NULL,   -- YYYYQ1.. 或 YYYY-MM
  revenue REAL, net_profit REAL, ops_cashflow REAL, fcf REAL,
  gross_margin REAL, source TEXT, gap_flags TEXT,  -- GAP 显式标注
  PRIMARY KEY (symbol, period)
);

-- 业务分部
CREATE TABLE business_segments (
  symbol TEXT NOT NULL, period TEXT NOT NULL, segment_name TEXT NOT NULL,
  revenue REAL, ratio REAL, source TEXT,
  PRIMARY KEY (symbol, period, segment_name)
);

-- 实时财务 / 六关
CREATE TABLE live_financials (
  symbol TEXT NOT NULL, report_date TEXT NOT NULL,
  annual_revenue REAL, annual_net_profit REAL,
  roe REAL, debt_ratio REAL, fcf_yield REAL,
  source TEXT, gap_flags TEXT,
  PRIMARY KEY (symbol, report_date)
);
CREATE TABLE six_gate (
  symbol TEXT PRIMARY KEY,
  gate1_pass INTEGER, gate2_pass INTEGER, gate3_pass INTEGER,
  gate4_pass INTEGER, gate5_pass INTEGER, gate6_pass INTEGER,
  notes TEXT, updated_at TEXT
);

-- 政策卡片
CREATE TABLE policy_cards (
  id TEXT PRIMARY KEY, region TEXT NOT NULL,   -- cn | us
  category TEXT, title TEXT, summary TEXT,
  pub_date TEXT, source TEXT, manual_override INTEGER DEFAULT 0
);
CREATE INDEX idx_policy_region ON policy_cards(region, category);

-- 宏观指标（手工覆盖标 is_manual）
CREATE TABLE macro_indicators (
  key TEXT NOT NULL, period TEXT NOT NULL,
  value REAL, source TEXT, is_manual INTEGER DEFAULT 0,
  PRIMARY KEY (key, period)
);

-- 刷新日志（复用 py-backend 设计）
CREATE TABLE data_refresh_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT, symbol TEXT, data_type TEXT,
  start_date TEXT, end_date TEXT, rows_fetched INTEGER,
  status TEXT, error_message TEXT, refreshed_at TEXT
);
CREATE INDEX idx_refresh_symbol ON data_refresh_log(symbol, refreshed_at DESC);
```

### 4.4 核心表结构草案（user.db — 私有）

```sql
-- 复用根 stockinsight.db 已验证 schema
CREATE TABLE users (
  id INTEGER PRIMARY KEY, username TEXT UNIQUE, email TEXT,
  password_hash TEXT, role TEXT, status TEXT,
  created_at TEXT, last_login_at TEXT
);
CREATE TABLE sessions (
  token TEXT PRIMARY KEY, user_id INTEGER, created_at TEXT,
  expires_at TEXT, user_agent TEXT, ip TEXT
);
-- 私有状态：按 key 增量 upsert（22KB/人；迁移期 Kandy 含全量）
CREATE TABLE user_state (
  user_id    INTEGER NOT NULL,
  key        TEXT NOT NULL,     -- stockinsight_watchlist / buysell_xxx / sotp_pe_xxx / notes / settings ...
  value      TEXT,
  updated_at TEXT,
  PRIMARY KEY (user_id, key)
);
-- 可选规范化（未来细化，迁移期先用 KV）：
-- CREATE TABLE notes (user_id, symbol, body, tags, created_at, updated_at);
-- CREATE TABLE user_buysell (user_id, symbol, buy_price, buy_method, sell_price, sell_method, ...);
```

### 4.5 文件存储与元数据约定

- **PDF**：`data/pdf/{research|filings}/{symbol}/{doc_id}.pdf`；`documents.pdf_path` 仅存相对路径，绝不把 PDF 二进制塞进 DB（全文 `text_content` 存 DB 仅供搜索，按 `text_status` 诚实标注 ok/empty/garbled/failed）。
- **生成报告**：`data/reports/{symbol}/{type}_{YYYYMMDD}.html`，纯派生，可重算，不入 DB（仅路径可被 UI 引用）。
- **图片/导出**：`data/assets/`、`data/exports/`。
- **命名**：`<doc_id>` 稳定（`research:{infoCode}`/`filing:{annId}`/`external:{sha1}`），保证幂等去重。

### 4.6 数据完整性约束（项目铁律落地）

1. **仅公开免费源**：腾讯/gtimg、新浪、巨潮、东财、港交所、akshare；绝不 Wind/恒生聚源/付费档。
2. **绝不编造**：缺字段留 `NULL` 并在 `gap_flags`/`*_status` 标原因；港股缺 CMap 乱码由 `text_quality` 识别标 `garbled`，下游禁用。
3. **GAP 显式**：前端 `data_holistic.js` / `provenance_ui.js` 已逐条标注来源与缺失，DB 层用 `gap_flags` 列承接。
4. **港股/A股仅数据源区分**：`stocks.data_source` + `market` 字段区分，逻辑一视同仁。
5. **归档 append-only**：`archive_db.py` 已落地（首见即 `first_seen_at` 永不变、水位只进不退、`pdf_sha256` 校验）。
6. **A股红涨绿跌**：仅 CSS（`.up{color:red}`），与数据层无关。
7. **并发安全**：WAL + `busy_timeout` + 单写者（fetch 脚本/写接口串行）；`os.replace` 原子落盘。

---

## 5. 迁移方案（平滑、非破坏、幂等）

```mermaid
flowchart TD
  A[备份 user_data.json + 现有3库 git tag] --> B[T01 建 market.db/user.db schema]
  B --> C[T02 migrate_market.py: JS数据文件+user_data共享部分 → market.db]
  B --> D[T03 migrate_user.py: user_data 私有键 → user.db user_state 默认 kandy]
  C --> E[T04 data_server 接入: 共享读market.db(回退JS) 私有读写user.db 双写user_data.json]
  D --> E
  E --> F[T05 fetch脚本兼写market.db; soak回归]
  F --> G[停双写 user_data.json; 保留 archive.db/PDF 不动]
```

- **M0 备份**：`cp user_data.json user_data.json.bak_$(date)` + git tag。
- **M1 schema**：新增 `db_market.py`/`db_user.py`（复用 `py-backend/db.py` 的 WAL 连接范式）。
- **M2 共享回填**：`migrate_market.py` 读 `js/quarterly_financials.js`/`business_segments.js`/`live_financials.js`/`buffett_data.js`/`policy_data.js`/`macro_data.js`/`real_data.js` 及 `user_data.json` 的 `full_data`/`custom_stocks`/`quotes` → upsert `market.db`。**幂等**（按自然主键 `ON CONFLICT UPDATE`），可重跑；跑后比对行数。
- **M3 私有拆分**：`migrate_user.py` 读 `user_data.json.state` 私有键（watchlist/settings/notes/sotp_pe_*/buysell_*/tags/reportnotes/execremarks/macro_manual）→ `user.db.user_state`（默认用户 `kandy`，`user_id` 预留多用户）。幂等。
- **M4 双写接入**：`data_server.py` 增加读路径——共享数据优先 `market.db`（JS 文件作回退，保证零回归）；`/api/save_user_data`+`/api/load_user_data` 改为读写 `user.db`，**同时保留写 `user_data.json`**（双写兼容，回退用）。
- **M5 并网**：`fetch_*.py`/`gen_*.py` 在落 JS 文件的同时 upsert `market.db`（单一真相源逐步转移）。soak 数日、回归套件通过后，**停止双写 `user_data.json`**，仅留 `archive.db`+PDF 不动。
- **不破坏现有功能**：JS 文件始终作为离线/提交快照保留，`data_server` 读路径回退保证任何一步失败都可降级。

---

## 6. 任务清单（工程师用，有序 + 依赖）

| ID | 任务 | 源文件 | 依赖 | 优先级 |
|---|---|---|---|---|
| **T01** | 持久化基础：建 `db_market.py`/`db_user.py` + `market.db`/`user.db` schema（含索引、WAL 连接、复用 archive.db）；输出 schema 说明 | `db_market.py`,`db_user.py`,`db_schema.sql` | — | P0 |
| **T02** | 共享数据回填：写 `migrate_market.py`，把 `js/*.js` 数据常量 + `user_data.json` 共享部分幂等 upsert 入 `market.db`；附行数校验 | `migrate_market.py` | T01 | P0 |
| **T03** | 私有拆分回填：写 `migrate_user.py`，把 `user_data.json` 私有键迁 `user.db.user_state`（默认用户 kandy，预留 user_id） | `migrate_user.py` | T01 | P0 |
| **T04** | `data_server` 读写接入：共享读 `market.db`(回退 JS)；`/api/save|load_user_data` 读写 `user.db` 并双写 `user_data.json` 兼容 | `data_server.py`,`js/data.js` | T01,T02,T03 | P1 |
| **T05** | 抓取管线并网 + 去 `user_data.json` 化 + 回归：fetch/gen 脚本兼写 `market.db`；soak 后停双写；更新 DEVELOPMENT.md/README；整合两个同名 stockinsight.db | `fetch_*.py`,`gen_*.py`,`DEVELOPMENT.md` | T04 | P1 |

> 前端 70 JS **无需重构**（猴补丁已收敛私有数据）；任务重心在 Python 持久化层与回填脚本。

---

## 7. 待主理人/用户拍板的开放问题

1. **ORM vs 原生**：用原生 `sqlite3` + 小封装（与既有 `db.py`/`archive_db.py` 一致），还是引入 SQLAlchemy（多一层依赖，与 no-build 精神略悖）？**建议原生**。
2. **DB 文件布局**：接受 3 文件（`market.db`/`user.db`/`archive.db`），还是合并进单一 `stockinsight.db` 三个 namespace？是否借机清理"两个根同名 stockinsight.db"的歧义？**建议 3 文件清晰分离 + 整合既有表**。
3. **服务端选型**：沿用 `data_server.py`（stdlib 零依赖，最契合 no-build），还是切 `server_fastapi.py`（已存在但引入 uvicorn 依赖）？**建议沿用 data_server，FastAPI 作未来可选**。
4. **私有/共享拆分粒度**：`buysell_*`/`sotp_pe_*`/`notes` 先用 `user_state` KV 大杂烩（迁移最快），还是直接规范化成 `notes`/`user_buysell`/`sotp_inputs` 独立表（查询更优、改动略多）？
5. **多用户时机**：现在就启用 `users`/`sessions` 鉴权（≤5 人），还是先单默认用户 `kandy`、schema 预留 `user_id` 待后续？**建议先单默认用户、预留多用户**。
6. **PDF 全文入库**：`archive.db` 已 182MB 且随抓取增长，全文继续存 DB（便于搜索）可接受，还是全文移文件、DB 仅留路径？**建议全文留 DB（搜索价值高）**。
7. **JS 数据文件未来定位**：DB 成为唯一真相源后，`js/*.js` 数据常量保留为「离线/提交快照 + 回退」，还是逐步废弃由 `/api/*` 动态供给？

---

## 附录 A：既有三库 schema 速查（实测）

- **根 `stockinsight.db`**：`users(id,username,email,password_hash,role,status,created_at,last_login_at)`；`sessions(token,user_id,created_at,expires_at,user_agent,ip)`；`user_state(user_id,key,value,updated_at)`；`market_cache(key,value,updated_at)`；`llm_quota(user_id,day,used)`。
- **`data/stockinsight.db`**：`stocks`(含私有 buy_price/sell_price/notes — 需剥离)；`stock_daily_prices`；`stock_dividends`；`stock_financial`；`stock_pe_history`；`data_refresh_log`；`sessions`；`messages`。
- **`data/archive.db`**（沿用，非结构化范式标杆）：`documents(doc_id,doc_kind,symbol,title,publish_date,source,source_url,pdf_path,pdf_bytes,pdf_sha256,pdf_status,text_content,text_chars,text_status,note,first_seen_at,updated_at)`；`research_reports`；`filings`；`fetch_watermark(scope,data_type,last_date,last_id,total_fetched,last_run_at,last_status,last_error)`；`fetch_runs`。

## 附录 B：本设计可直接复用的既有资产

- `archive_db.py`：append-only + 水位 + 诚实缺失 + 双后端 PDF 抽取（pypdf/pymupdf + `text_quality` 乱码识别）——**非结构化存储的黄金样板，原样沿用**。
- `py-backend/db.py`：WAL 连接、upsert 辅助（`upsert_daily_prices`/`upsert_dividends`/`upsert_financial`/`log_refresh`）——**结构化写入范式直接复用**。
- `js/data.js` 猴补丁 + 多用户基础 PRD 的「共享一份 / 私有按 user_id」决策——**私有拆分边界已定，无需重议**。
