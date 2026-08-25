# 股票数据维度抓取说明

> 数据诚信铁律：只用公开免费数据源，绝不用收费源（Wind/恒生聚源/进门投研等）；数据源不可达则诚实标 GAP/「—」，绝不编造/估算，绝不 A 股冒充港股。

## 一、数据源总览（公开免费源）

| 数据源 | 用途 | 典型地址/方式 |
|---|---|---|
| 腾讯财经 | 实时行情（前端直拉） | `qt.gtimg.cn` |
| 新浪财经 | 行情、分红 | `hq.sinajs.cn`、`finance.sina.com.cn` |
| akshare | A股财报/六关/ROE/K线/分红/股东/北向/融资融券/宏观 | Python 库（无需 token） |
| 东方财富 | 研报、F10 业务分部、股吧情绪、事件 | `reportapi.eastmoney.com`、`search-api-web.eastmoney.com` |
| 同花顺 | 研报、分析师预测 | iwencai |
| NeoData | 分地区收入、金融搜索 | `copilot.tencent.com/agenttool/v1/neodata` |
| 巨潮 / 港交所 | 财报原文 PDF | 官方披露 |

## 二、数据维度清单

### A. 行情与市场数据

| 维度 | 数据源 | 抓取脚本 / 接口 | 存储 |
|---|---|---|---|
| 行情报价 | 腾讯财经 + 新浪/akshare | `fetch_quote()` | `quote_snapshot` 表 |
| 历史K线 | akshare | `fetch_prices_chunked()`；`/api/kline` | `daily_prices` 表（约 11.4 万条） |
| 5年换手率 | 换手率脚本 | `py-backend/fetch_turnover_5y.py`；`/api/fetch_turnover` | `turnover_daily` 表 |
| 成交活跃度 | 换手率派生 | （派生字段） | — |
| 融资融券 | akshare | `fetch_margin.py`；`/api/fetch_margin` | `margin_data` 表 |
| 市场融资融券 | — | `fetch_market_margin.py` | `market_margin` 表 |
| 北向资金 | akshare 沪深港通 | `/api/fetch_holders` | `northbound_holding` 表 |

### B. 财务与基本面

| 维度 | 数据源 | 抓取脚本 / 接口 | 存储 |
|---|---|---|---|
| 年报财务 / 六关 | akshare | `fetch_financials()` / `fetch_financials_hk()`；`/api/fetch_financials` | `quarterly_financials` / `live_financials` 表 |
| 单季财报 / FCF | akshare | `fetch_quarterly()`、`fetch_cash_flow.py` | `quarterly_financials` 表 |
| ROE 历史 | akshare | `fetch_roe_history.py`；`/api/fetch_roe` | `roe_history` 表 |
| 分红股息 | 新浪 / 港股 akshare | `fetch_dividends_sina()` / `fetch_dividends_hk()` | `dividends` 表 |
| 行业赛道 | akshare / INDUSTRY_DATA | `fetch_industry()` | — |
| 业务分部 | 东财 F10 | `fetch_business_segments.py`；`/api/fetch_segments` | `business_segments` 表 |
| 分地区收入（国内 vs 海外） | NeoData API | `fetch_region_split_neodata.py`；`/api/fetch_region_split` | `region_split` 表 |
| 财报原文 | 巨潮 / 港交所 PDF | `fetch_filings_archive.py`；`/api/fetch_filings`、`/api/archive/*` | `filings` 表 |

### C. 研报与分析

| 维度 | 数据源 | 抓取脚本 / 接口 | 存储 |
|---|---|---|---|
| 研报跟踪 | 东财 + 同花顺 | `fetch_research_reports.py` / `_em.py`；`/api/fetch_research` | `research_reports` 表 |
| 分析师预测 | akshare / 同花顺 iwencai | `fetch_analyst_forecast.py` / `fetch_consensus_forecast.py`；`/api/fetch_analyst_forecast` | `analyst_forecasts` 表 |

### D. 情绪与事件

| 维度 | 数据源 | 抓取脚本 / 接口 | 存储 |
|---|---|---|---|
| 新闻 / 情绪 | 新闻源 | `fetch_news()` | 前端 news 字段 |
| 新闻量 | — | `fetch_news_count.py`；`/api/fetch_news_count` | `news_count` |
| 情绪趋势 | NEWS_COUNT 极性聚合（派生） | — | — |
| 股吧情绪 | 东财股吧 | `py-backend/fetch_social_sentiment.py`；`/api/fetch_guba` | `guba_sentiment` 表 |
| 重大事件 | 东财 / 同花顺 | `fetch_events.py`；`/api/fetch_events` | `stock_events` 表 |
| 名人 / 高管言论 | — | `fetch_exec_remarks.py`；`/api/fetch_exec_remarks` | `exec_remarks` 表 |

### E. 宏观与政策

| 维度 | 数据源 | 抓取脚本 / 接口 | 存储 |
|---|---|---|---|
| 宏观指标 | akshare | `fetch_macro_indicators`；`/api/fetch_macro` | `macro_indicators` 表 |
| 政策卡片（中/美） | — | `/api/fetch_policy`、`/api/fetch_us_policy` | `policy_cards` 表 |
| 观察仓 | — | `fetch_observe_data`；`/api/fetch_observe` | — |

### F. 股东与关键人物

| 维度 | 数据源 | 抓取脚本 / 接口 | 存储 |
|---|---|---|---|
| 股东人数 / 机构持仓 | akshare | `fetch_key_persons.py`；`/api/fetch_holders` | — |
| 关键人物 | — | `fetch_key_persons.py`；`/api/fetch_key_persons` | `key_persons` 表 |

### G. 估值与用户数据

| 维度 | 数据源 | 存储 |
|---|---|---|
| 估值测算 / SOTP（六关 + 内在估值 + 套利空间） | 前端本地计算 | `user_sotp_custom` 表 |
| 自选 / 笔记 / 设置 | 用户操作 | `user_state` / `user_watchlist` / `user_notes` / `user_settings` |

## 三、抓取入口与数据流

### 3.1 个股「更新完整数据」
- 前端 `fetchFullData()` → `POST /api/fetch` → 后端 `fetch_stock_full_data(code, market)`
- **基础 7 类**：行情、分红、K线、年报/六关、单季/FCF、新闻、行业
- **16 gap 模块**（`_GAP_MODULE_META`）：研报、新闻量、情绪趋势、5年换手率、成交活跃度、股吧情绪、融资融券、宏观、观察仓、股东人数、重大事件、北向资金、ROE、名人言论、业务分部、分析师预测
- 返回 `data_coverage`（各模块 covered/gap 状态）
- 前端再异步调 `refreshStockSupplementary()` 刷新 **12 补充模块**：研报、融资融券、新闻量、股东结构、重大事件、业务分部 SOTP、换手率、股吧热度、ROE、财报原文、分析师一致预期、分地区收入

### 3.2 「全量数据更新」
- `update_all_data.py` 覆盖：宏观经济 + 名人言论 + 全部个股所有数据 + 全部功能数据（含 16 gap 模块）

### 3.3 单维度刷新
- 各 `POST /api/fetch_*` 接口触发对应脚本，回读 js 数据文件（`_JSFILE_FETCH_SPECS` 配置表）

## 四、存储架构

- **MySQL（远程 CDB，单库 `sln`，约 34 表）是唯一结构化数据源**：行情/K线/财报/分红/研报/事件/融资融券/换手率/ROE/分地区/分析师/宏观/政策 + 用户自选/笔记/设置等。
- **JS 静态文件**（`js/*.js`）由 `scripts/gen_js_from_mysql.py` 从 MySQL 生成，是**前端零改动兼容层**；前端 `loader` 照常加载，刷新后从 MySQL 恢复。
- **用户私有数据**：`user_state` 表 blob（按 uid 隔离），`localStorage` 仅作离线缓存。

## 五、关键约定

1. **数据源只分 A股 / 港股两套逻辑**：差异仅源于数据源接口（A股接口 vs 港股接口）与展示币种（元 vs 港元），个股一视同仁，禁止任何特判。
2. **能用 API 获取的不要读财报 PDF**：分地区收入走 NeoData API；PDF 仅在 API 不可达时兜底。
3. **代理坑**：`127.0.0.1:7897` 代理会导致出站失败，fetch 脚本需 `os.environ.pop('HTTP_PROXY', None)` + `requests.Session(trust_env=False)`。
4. **PDF CID 乱码**：pypdf + pymupdf(fitz) 按 alien_ratio 低者胜；个别损坏 PDF 流（01810/03690）需 OCR 并诚实标 GAP。
