# StockInsight 数据治理 PRD（v2 · 数据严谨性方法论）

> **定位**：本文是 StockInsight 数据相关开发的**最高优先级约束文档**，固化「数据诚信铁律」与「只分港股/A股两套逻辑」红线。所有数据接入、展示、持久化、QA 工作均须以本文为准绳。
> **演进关系**：`PRD_data_layer.md` 与 `docs/data_layer_design.md` 描述的是 v1.1 静态 `data_cache.js` 方案；本项目已迁移至 **MySQL 权威快照 + `gen_js_from_mysql.py` 重生成** 架构（见 `docs/data_layer_design.md` 尚未覆盖的迁移事实），本文对齐**当前架构**。
> **制定依据**：用户寇豆码（Team Lead，QA「严过关」）在多轮开发（2026-08 起）中反复拍板的红线，经 working_memory 固化。

---

## 0. 一句话总纲

**数据真实、来源透明、口径统一、持久可靠、港股 A 股一视同仁。**

---

## 1. 数据诚信铁律（最高优先级，违反即打回）

| # | 铁律 | 含义 | 违规示例（红线） |
|---|---|---|---|
| G1 | **零编造** | 绝不编造、估算、插值任何数据点；不可达即诚实标 GAP / 「—」 | 源不可达却填估算值；以 A 股口径冒充港股 |
| G2 | **来源透明** | 每个数据点须标注**数据来源**（公开免费源名）与**最后更新时间** | 卡片只显示数值无来源/时间；用「示例数据」冒充真实 |
| G3 | **时间透明** | 所有结构化数据带 `updated_at` 时间戳；前端展示「数据截至 YYYY-MM-DD」 | 数据陈旧却不标注时间 |
| G4 | **免费源唯一** | 只用公开免费源（akshare / 巨潮 / 港交所 / 新浪 / 东财 / 腾讯财经 / 腾讯自选股 / NeoData）；**绝不**用收费源（Wind / 恒生聚源 / 进门投研 / 东财妙想付费档） | 接入付费 API |
| G5 | **降级诚实** | 免费源不可达 → 降级 / 诚实标 GAP；不隐瞒、不伪造 | 源失败却显示旧数据不提示 |
| G6 | **官方锚定** | 官方年报/季报数据标原文页码；PDF 抽取遇 CID 乱码须多引擎比对（pypdf + pymupdf），失败则 OCR / GAP | 不标页码、乱码当正常文本 |

---

## 2. 股票一视同仁红线（与 G 系同优先级）

> 用户 2026-08-07 / 08-15 两度强调，违者打回。

| # | 规则 | 禁止 |
|---|---|---|
| E1 | **唯一合法区分 = 数据源 + 展示单位** | 为某股写 `if(sym==='XXXX')` 特判 / 常量表 / 白名单 / 固定排序位 / 优先渲染 |
| E2 | **只分港股 / A 股两套逻辑** | 对任何个股特判；PRD/方案/注释出现「默认股 / 14只默认 / EXTRA_STOCKS 特殊」等表述 |
| E3 | **差异仅源于源不同** | 港股接口 vs A 股接口的数据差异以外，前端呈现尽量一致（单位：港元 vs 元） |

**代码格式铁律**：A 股 `^\d{6}\.(SZ|SH)$`；港股 `^\d{5}\.HK$`（**港股 5 位代码**！正则须 `^\d{5,6}\.(SZ|SH|HK|BJ)$`，误用 `\d{6}` 会把 13 只港股当非法 key 删光）。

---

## 3. 数据更新与呈现规约（用户 2026-08-19 固化）

### 3.1 零编造 + 来源/时间透明
- 每个数据点标注**数据来源** + **最后更新时间**；不可达诚实标 GAP/「—」。
- 结构化数据必须持久化到 **MySQL**（见 §4），localStorage 仅作前端离线缓存（刷新后从 MySQL 恢复）。

### 3.2 首页「全量数据更新」范围（缺一不可）
① 宏观经济 ② 名人言论 ③ 全部个股所有数据 ④ 全部功能所需数据（含 16 gap 模块）。

### 3.3 个股「完整更新数据」范围（不可遗漏）
行情数据、历史K线、财报、研报、买卖测算、内在估值、技术面、基本面、情绪面、事件追踪——个股功能所需的**全部数据**一次性完整刷新；不得少抓、不得出现「无数据」空卡。

### 3.4 新增个股流程
① 加股后立即**自动抓取行情数据**（至少先有报价）；② 用户点「更新完整数据」后按 3.3 完整范围刷新该股全部功能数据。

---

## 4. 持久化地基（MySQL 远程库，2026-08-20 迁移完成）

> **唯一数据源**：腾讯云 CDB 单库 `sln`（34 表）。SQLite 3 库已归档（`data/*.db` 保留只读）。

| 职责 | 模块 | 说明 |
|---|---|---|
| 连接池 + CRUD | `db_mysql.py` | 含 `SQLiteCompatConn` 包装类（模拟 sqlite3 API，自动转 `?`→`%s` + 方言），`db_user.py`/`archive_db.py` 改用 MySQL |
| 前端兼容层 | `scripts/gen_js_from_mysql.py` | 从 MySQL 生成 13 个前端 JS 文件（前端零改动，loader.js 照常加载） |
| 静态文件生成 | `js/*.js` | 由 gen 脚本生成，不得手工编辑持久化数据 |

**MySQL 表清单（25 有数据 + 2 运行时空表）**：stocks / quote_snapshot / daily_prices(114K) / dividends / quarterly_financials / roe_history / region_split / analyst_forecasts / stock_events / business_segments / live_financials / macro_indicators / policy_cards / margin_data / market_margin / turnover_daily / guba_sentiment / northbound_holding + documents / research_reports / filings / fetch_watermark / fetch_runs + users / user_state / user_watchlist / user_notes / user_settings / user_sotp_custom / exec_remarks / key_persons。

**新增功能模块铁律**：须同时建 MySQL 表 + 后端读写接口，不得引入新的纯 localStorage/JS 文件数据存储。

---

## 5. 数据流与工具（当前架构）

```
[全量宇宙 universe.py::load_full_universe()]  (67=54A+13港，一视同仁)
        │
        ▼  fetch 脚本基于它抓全量（不用硬编码清单）
   [Python fetch_*.py] ──剔除代理 env──▶ [MySQL sln 库] (唯一权威快照)
        │                                        │
        │                              gen_js_from_mysql.py (幂等原子)
        ▼                                        ▼
   [data_server.py :8090] ◀──读── [js/*.js 前端兼容文件]
        │                              (loader.js 顺序加载，前端零改动)
        ▼
   浏览器前端 (prototype.html / homepage.html)
```

**能用 API 获取的不要读财报 PDF**（用户红线）：分地区收入走 NeoData API（`fetch_region_split_neodata` → `copilot.tencent.com/agenttool/v1/neodata` 查「主营业务构成」），不读 PDF。token 从 `~/.workbuddy/skills/.neodata_token` 读（12h 有效，过期返 TOKEN_EXPIRED 让前端提示刷新）。

---

## 6. 代理与网络铁律

- 代理 `127.0.0.1:7897` 致出站失败 → fetch 脚本 `os.environ.pop('HTTP_PROXY', None); os.environ.pop('HTTPS_PROXY', None)` 或 `requests.Session(trust_env=False)`。
- 免费源不可达 → 降级 / 诚实 GAP，绝不编造。

---

## 7. 验收标准（QA「严过关」）

- 每个数据点来源/时间可追；G1–G6 任一违反即 FAIL。
- E1–E3 任一违反（个股特判 / 白名单 / 固定排序）即打回。
- 结构化数据未落 MySQL 即 FAIL（不得仅 localStorage/JS 文件）。
- 全量更新缺任一项（§3.2）即不合格；个股完整更新缺任一项（§3.3）即不合格。
- QA 不得为过测放宽断言（如编造 PDF 链接）；数据缺口须如实标 GAP，由补抓任务闭环。

---

## 8. 与既有文档关系

| 文档 | 状态 | 关系 |
|---|---|---|
| `PRD_data_layer.md` | v1.1 静态方案 | 本文 G/E 系铁律的「数据接入」前身；本文对齐 MySQL 新架构 |
| `docs/data_layer_design.md` | v1.1 静态方案 | 同上；其 §0.3 数据流已过时，以本文 §5 为准 |
| `working_memory` 项目记忆 | 持续固化 | 本文的权威来源；本文是其结构化沉淀 |

**设计结论：数据治理 PRD（v2）已固化铁律与验收标准，可作为后续数据开发的最高优先级约束与 #232 架构、#233–#238 子特性 QA 的输入。**
