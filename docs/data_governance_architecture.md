# StockInsight 数据治理架构（v2 · 拓扑与职责边界）

> **输入**：`docs/data_governance_prd.md`（铁律与验收标准）、当前代码事实（`db_mysql.py` / `gen_js_from_mysql.py` / `data_server.py` / `universe.py`）。
> **范围**：当前 MySQL 权威快照架构的数据流拓扑、模块职责边界、不变式。替代 `docs/data_layer_design.md` §0.3 已过时的静态 `data_cache.js` 数据流。
> **约束**：零编造 / 来源时间透明 / 只分港股A股 / 结构化持久化 MySQL（详见 PRD）。

---

## 0. 架构总览（一句话）

**Python fetch 脚本抓全量 → 落 MySQL 唯一权威快照 → gen_js_from_mysql 幂等重生成前端 JS → 前端零改动兼容加载。**

---

## 1. 拓扑图

```
┌─────────────────────────────────────────────────────────────────┐
│  数据获取层（Python venv: py-backend/.venv）                       │
│  universe.py::load_full_universe()  ← 67=54A+13港，单一事实源      │
│  fetch_*.py (行情/K线/财报/研报/分红/事件/融资融券/换手率/ROE/      │
│              分地区/分析师/用户自选/笔记/设置/SOTP/高管/关键人物/   │
│              宏观/政策)                                            │
│  ├─ 剔除代理 env (127.0.0.1:7897) 防出站失败                       │
│  └─ NeoData token 自刷新 (12h) → fetch_region_split_neodata       │
└───────────────────────────┬─────────────────────────────────────┘
                            │ 写
                            ▼
┌─────────────────────────────────────────────────────────────────┐
│  持久化层（唯一权威）：腾讯云 CDB 单库 sln（34 表）                 │
│  db_mysql.py：连接池 + CRUD + SQLiteCompatConn（?→%s 方言兼容）    │
│  ├─ 行情/历史：quote_snapshot / daily_prices(114K)                │
│  ├─ 财报类：quarterly_financials / roe_history / region_split /    │
│  │          business_segments / live_financials / dividends       │
│  ├─ 研报/事件：research_reports / filings / stock_events /         │
│  │          documents / analyst_forecasts / exec_remarks /         │
│  │          key_persons                                           │
│  ├─ 资金面：margin_data / market_margin / turnover_daily /         │
│  │          guba_sentiment / northbound_holding                   │
│  ├─ 宏观/政策：macro_indicators / policy_cards                    │
│  └─ 用户态：users / user_state / user_watchlist / user_notes /    │
│             user_settings / user_sotp_custom                       │
└───────────────────────────┬─────────────────────────────────────┘
                            │ 读
                            ▼
┌─────────────────────────────────────────────────────────────────┐
│  生成层：scripts/gen_js_from_mysql.py（幂等原子）                  │
│  从 MySQL 生成 13 个前端 JS 文件（含 data_holistic / provenance /  │
│  analysis / quarterly_financials / region_split_real 等）         │
│  不变式：前端零改动兼容层，loader.js 照常顺序加载                  │
└───────────────────────────┬─────────────────────────────────────┘
                            │ 产出 js/*.js
                            ▼
┌─────────────────────────────────────────────────────────────────┐
│  服务层：data_server.py :8090（FastAPI + stdlib 混合）            │
│  ├─ /api/fetch_*  (holders / analyst_forecast / financials /       │
│  │               region / margin / turnover / news / guba /       │
│  │               segments / roe / buffett / archive/filings /     │
│  │               archive/pdf)                                      │
│  ├─ refreshModule(type) 前端「刷新数据」按钮统一入口（#32 收口）    │
│  └─ 前端只读磁盘 js/*.js；MySQL 为唯一写源                         │
└───────────────────────────┬─────────────────────────────────────┘
                            │ HTTP 静态 + API
                            ▼
┌─────────────────────────────────────────────────────────────────┐
│  展示层：prototype.html / homepage.html（无构建 vanilla JS）       │
│  loader.js 顺序加载 js/*.js → 全局共享作用域 → 渲染三面板          │
│  localStorage 仅离线缓存（刷新后从 MySQL 恢复）                    │
└─────────────────────────────────────────────────────────────────┘
```

---

## 2. 模块职责边界（不变式）

| 层 | 模块 | 职责 | 禁止 |
|---|---|---|---|
| 获取 | `universe.py` | 单一事实源，导出全量 67 股清单 | 硬编码清单分叉 |
| 获取 | `fetch_*.py` | 抓全量 → 写 MySQL；剔除代理；NeoData token 自刷新 | 前端直连；编造；写 JS 文件代替 MySQL |
| 持久化 | `db_mysql.py` | 连接池 + CRUD + 方言兼容 | 直接裸 SQL 拼字符串（用参数化） |
| 生成 | `gen_js_from_mysql.py` | MySQL → 13 个前端 JS；幂等原子 | 手工编辑生成的 js/*.js 持久化数据 |
| 服务 | `data_server.py` | 提供 /api/fetch_* 与静态文件；refreshModule 分发 | 把 MySQL 当缓存（MySQL 是权威，非缓存） |
| 展示 | `js/*.js` + `loader.js` | 只读磁盘 JS，渲染 | 运行时写 MySQL（只读消费） |

---

## 3. 关键不变式（架构红线）

1. **MySQL 是唯一权威**：所有结构化数据必须落 MySQL；JS 文件只是生成产物（可重建），localStorage 仅离线缓存。
2. **全量基于 universe**：所有 fetch 脚本必须基于 `load_full_universe()` 抓全量，禁用硬编码清单（防 13 港股被当非法 key 删光）。
3. **港股 A 股只分两套逻辑**：差异仅源于数据源（港股接口 vs A 股接口）+ 展示单位（港元 vs 元）；任何 `if(sym===...)` 特判即违反 E1。
4. **生成幂等**：`gen_js_from_mysql.py` 可重复运行、结果一致；批量/单只写数据前必须 `cp` 备份（防 `fetch_events.py` 式整体覆盖破坏性 Bug）。
5. **合并用平衡括号或 json.loads**：禁用贪婪正则切分 JS 数据文件（前序 65→1 整体覆盖教训）。
6. **代理隔离**：出站 fetch 必须剔除 `HTTP_PROXY/HTTPS_PROXY` 或 `trust_env=False`，否则 127.0.0.1:7897 致失败。

---

## 4. 与旧架构的演进说明

| 项 | v1.1（`PRD_data_layer.md` / `data_layer_design.md`） | 当前 v2（本文） |
|---|---|---|
| 数据载体 | `data_cache.js`（静态全局） | MySQL 权威快照 + gen 重生成 JS |
| 合并机制 | `merge_cache.js` 深合并到 allStocks | 前端零改动，loader 直接加载 gen 产物 |
| 持久化 | 无（仅文件） | MySQL（34 表），结构数据必落库 |
| 更新入口 | 一次性预拉取 | `refreshModule` 统一刷新入口（#32）+ 全量/个股完整更新 |
| 港股处理 | 维度级降级灰卡 | 同降级，但只分两套逻辑、禁止特判 |

**迁移结论**：v1.1 文档的「数据流 §0.3」与「merge_cache 机制」已过时；本文 §1/§3 为当前事实。新数据开发以本文 + PRD 为准。

---

## 5. 风险与待补（诚实 GAP）

- `qa_tech_holders` 3 项（20 季度渲染）为 holders 渲染层前序问题，非架构缺陷，待另立任务修。
- archive 库部分个股 PDF 未下载（`pdf_status≠ok`），致 `/api/archive/pdf?id=` 为空——由 `fetch_filings_archive.py` 补抓闭环（不编造）。
- `db_mysql.py` 连接池在沙箱/容器重启后需重连；服务进程死须托管重拉（#201 supervisor+systemd 已由 Docker restart=always 覆盖）。

**架构结论：当前 MySQL 权威快照架构拓扑与职责边界已文档化，可作为 #233–#238 子特性 QA 脚手架与数据溯源的方法论基座。**
