# StockInsight 原型 — 数据结构与功能整体检查 + 模块化优化建议

> 检查范围：`prototype.html` + `js/*.js` + 全部 `*_data.js` / `real_data.js`（纯前端、无构建步骤）。
> 已排除：TDesign 聊天 Agent 脚手架（`src/`、`server/`、`index.html`、`package.json`、`node_modules`，与本原型无关）。
> 方法：逐文件 grep/Read 验证 + 核心层（state/app/data）通读。所有结论均基于源码，无猜测。

---

## 0. 执行摘要（先给结论）

**最严重、最该先动的 3 件事（P0）：**

1. **`js/panels.js` 单体 172KB + 猴子补丁**。它通过运行时覆写 `showDetail`/`renderDetail` 注入 Tab，且把技术面/基本面/情绪面/行业/管理层/图表全塞进一个文件。这是整个项目最大的结构风险——任何对 `detail.js` 的模块化重构都会让详情页静默崩掉。
2. **两套"情绪"定义并存且互相打架**。`research.js::rsCalcSentiment` 本质是"价格动量代理"（52 周位置×0.8+20 日动量×0.2），却被命名为"情绪"；而 `panels.js::getSentimentData` 是"新闻/舆论/热度多源合并"。用户在两处看到"情绪"却口径完全不同。
3. **持久化键爆炸 + 无 schema 版本**。`localStorage` 里同时有 `stockinsight_settings/_watchlist/_custom_stocks/_quotes/_full_data/_notes/_stock_tags/_cel_*/_sotp*/_buysell*/_futuresotp*`，外加 `macro*`、`macro_growth_manual`。服务器同步直接拦截 `setItem` 全量推送，但没有版本号与迁移逻辑——数据结构一旦破坏性变更，旧用户数据无法平滑升级。

**数据真实性待澄清（P1）：**
- `OPINION_DATA` 文件自注为"代表样本数据 / representative sample"，却在情绪面当作准真实源呈现，UI 无强制"样本"标识。
- `SOCIAL_DATA` 全局恒为 `{}`（百度/小红书/抖音无脚本化 API），社交维度永远为空，情绪雷达缺一角却无降级提示。
- `techkline.js` 在 `price_history` 不足时**静默合成 K 线**（`tkSynthCandles` 确定性随机），与 `panels.js` 顶部"不编造假数字"的承诺存在张力。

---

## 1. 全局数据模型与持久化层

### 1.1 规范化个股对象 `s`
- **内置字段（`real_data.js`，14 个样本）**：`id/symbol/name/market/currency/current_price/prev_close/pe_ttm/pb/eps_ttm/total_market_cap_yi/total_shares_yi/dps_ttm/dividend_yield/buy_price/buy_method/sell_price/sell_method/dividends[]/annual_dividends{}/price_history{}`。
- **fetch 注入扩展字段**（`data.js` → `stockinsight_full_data`）：`price_history/dividends/annual_dividends/annual_financials/sixgate/news/opinion/has_full_data/lastFullDataFetched`。
- **用户态字段**：`s.opinion = { manualSentiment, manualScore, manualAt, manualNote, userMarks{ [newsIdx]: '利好'|'利空'|'中性' } }`（由 `panels.js` 写入）。

### 1.2 全局状态
- 内存：`allStocks`、`currentStockId`、`homeView`、`sgViewMode`（均在 `state.js`）。
- 排序/筛选散落全局：`window._sortConfig`、`window._tagFilter`（list.js）——无集中状态管理。

### 1.3 主要问题
| 问题 | 说明 |
|---|---|
| 全局命名空间 + 加载顺序即契约 | 所有 `<script>` 平铺全局；`us_policy.js` 依赖 `policy.js` 的 `escapeHTML`，`panels` 猴子补丁依赖 `detail` 全局名，顺序变动即 `ReferenceError`。 |
| 全局声明风格不一 | `REAL_STOCK_DATA`(const 隐式全局) / `window.OPINION_DATA` / `global.INDUSTRY_DATA` / `const BUSINESS_SEGMENTS` 混用，可读性差。 |
| 持久化键爆炸 | 见执行摘要，同步策略不统一。 |
| 服务器同步脆弱 | `setupServerSync` 拦截 `setItem` 推送后端；`file://` 无后端时，仅 quotes 走 localStorage 留存，full_data/笔记/标签依赖后端回拉，否则丢失。 |
| 无 schema 版本 | 数据结构破坏性变更无迁移路径。 |

### 1.4 优化建议
- **抽一个 `utils.js`（最早加载）**，把 `escapeHTML`/`signalClass`/`thermoBar`/`normSent` 等公共函数集中，消除跨文件隐式依赖与加载顺序脆弱性。
- **统一全局数据声明风格**：全部改为 `window.X` 显式挂载，或用一个 `DATA` 命名空间对象，杜绝 `global.`/`const`/隐式三者混用。
- **引入 schema 版本 + 迁移**：`localStorage` 顶层增加一个 `stockinsight_schema_version`，启动时按版本跑迁移；`user_data.json` 后端侧同步版本。
- **收敛状态**：把 `window._sortConfig/_tagFilter` 收进 `state.js` 的轻量状态对象，或干脆用一个 `UIState` 单例。

---

## 2. 自选股列表 `js/list.js` + 标签体系

### 目标
在 `#mainContent` 渲染自选股表格（买卖价差、PE、股息率、市值、标签 chip、图例），支持标签筛选、排序。

### 数据结构
- IN：`s.current_price/prev_close/buy_price/sell_price/pe_ttm/dividend_yield/total_market_cap_yi`、`getArbSpacePct(s)`、`getTagsForStock(s)`、`validateStockData(s)`。
- 标签来源有**两套并存**：笔记标签（`stockinsight_notes`）+ 个股直接标签（`stockinsight_stock_tags`，`stocktags.js`），合并且在 `notes.getTagsForStock`。

### 主要问题
- **双标签体系让用户困惑**：同一只股票可能同时有"笔记标签"和"直接标签"，两者持久化键不同，筛选时实时合并，心智模型不清。
- 排序/筛选状态在全局 `window._sortConfig/_tagFilter`。

### 优化建议
- **统一标签为单一真相源**：让 `stocktags.js` 成为标签的唯一 owner（按 symbol 存数组）；笔记只引用 symbol 的标签，而非各自维护一套。合并点从 `getTagsForStock` 改为直接读 `stocktags` 存储。
- 列表行内 🏷 按钮体验已不错，保留；建议加"批量标签管理"面板（一次性看全部标签 + 改名/合并/删除）。

---

## 3. 个股详情 + 估值测算

文件：`js/detail.js`、`js/panels.js`、`js/intrinsic.js`、`js/sixgate.js`、`js/sotp.js`、`js/buysell.js`。

### 目标
个股主视图：买卖测算（到达率/凯利/评价）、估值中枢（内在价值 8 模型、六关、SOTP、未来 SOTP）、技术/基本面/情绪三 Tab。

### 数据结构
- `detail.js` 构建 DOM 骨架 → 调 `updateCalculations(s)` + `rsRenderModules(s)`。
- `panels.js` 猴子补丁：`const _origShowDetail=showDetail; showDetail=function(id){currentDetailTab='trade';_origShowDetail(id);}`，`injectDetailTabs()` 把原 HTML 重排成 4 个 pane。
- 估值输入：`s.eps_ttm/dps_ttm/current_price/pe_ttm/pb/annual_financials/annual_dividends/total_shares_yi`。
- SOTP：`BUSINESS_SEGMENTS[symbol].by_product`，每段 PE 存 `stockinsight_sotp_pe_<symbol>_<seg>`；情景买卖价存 `stockinsight_buysell_<symbol>` / `stockinsight_futuresotp_<symbol>`。

### 主要问题
- **`panels.js` 172KB 单体 + 猴子补丁**（P0）：单文件职责过载，且强依赖 `detail.js` 函数为全局可重写。
- **`intrinsic.js` 硬编码映射表**：`getCapexRatio`（按代码/名称：601318/600036/…=0.02；300033/…=0.05；002594/…=0.12；else 0.08）、`isParadigmIndustry`（按名称：比亚迪/宁德=2.5；腾讯/阿里=2.0…）。新增股票需手工补表，否则落默认 0.08/通用倍数。
- **六关 LLM 叙事缓存 `sgNarrCache` 内存态**：刷新即丢，重复调 `/api/llm`。
- **持久化键三类并存**：`stockinsight_sotp_*`、`bs_*`、`fs_*`，命名/同步策略不统一。

### 优化建议
- **拆分 `panels.js`**：按 Tab/主题拆成 `panels_tech.js` / `panels_fund.js` / `panels_sent.js` / `panels_industry.js` / `panels_charts.js`，各自导出 `renderXxx(s, container)`。把"注入 Tab"从猴子补丁改为**显式注册**：`detail.js` 暴露 `registerDetailTab(id, label, renderFn)`，各面板模块在加载时注册（顺序无关、无全局覆写风险）。
- **估值硬编码表外置**：把 capex/paradigm 行业倍数挪到 `industry_data.js` 或新建 `valuation_config.js`，按"行业 → 参数"映射 + 合理默认；新增股票只补行业标签即可，不必改函数。
- **六关叙事缓存落盘**：`sgNarrCache` 改为 `localStorage` 键（按 symbol + `s.sixgate` 内容哈希），带 TTL（如 7 天），减少后端调用。
- **SOTP 存储收敛**：把 `bs_*`/`fs_*`/`sotp_pe_*` 合并进统一的 `stockinsight_sotp_<symbol>` 一个对象（含 custom segments / 各段 PE / 情景），减少键数量。

---

## 4. 技术面 `js/techkline.js`

### 目标
真实/合成 K 线 + 成交量，供详情技术面 Tab 渲染。

### 数据结构
- IN：`s.price_history{dates,closes,highs,lows,volumes}`；缺失时用 `tkSynthCandles`（mulberry32 确定性 RNG 合成）+ `tkVolumeSrc` 合成。

### 主要问题
- **合成数据未提示**：当 `price_history` 缺失/不足时静默合成 K 线，界面无明显"演示数据/合成"标识，与"不编造假数字"承诺张力。

### 优化建议
- 合成 K 线必须在图上打**明确水印/徽标**（如右上角"演示数据（合成）"），并让 `s.has_full_data` 真正驱动"是否真实"的展示态。

---

## 5. 基本面 / 研报 `js/panels.js` + `js/research.js` + `js/research2.js`

### 目标
- `research.js`：综合评分 + 估值区间 + 情绪代理 + 数据溯源卡。
- `research2.js`：按容器 ID 注入研报级模块（KPI 条、月线、同业对比、商业模式、行业景气、资金流、卖方共识）。

### 数据结构
- `rsCalcOverall` 加权（fb 0.30 / tr 0.30 / tc 0.20 / se 0.20）。
- `rsRenderSubset(s, map)`：`FUND_MODULES`/`TECH_MODULES` 按 `getElementById(id)` 注入；若容器 ID 改名则静默跳过。
- 数据源：`annual_financials`、`sixgate`、`INDUSTRY_DATA`、`BUSINESS_SEGMENTS`、`price_history`。

### 主要问题
- **`rsCalcSentiment` 是价格动量代理，却叫"情绪"**（P0 第 2 条）：与 `panels.getSentimentData` 真实多源情绪口径冲突。
- **多处骨架占位待接入**：`r2FundFlow`/`r2Sellside`/`r2ff*`、`r2Consensus`(前瞻年)、`r2IndustryTrend`(双轴时序) 均硬标"待接入"，但框架已搭好。
- `rsRenderSubset` 依赖容器 ID 存在，改名即静默失败。

### 优化建议
- **重命名或统一情绪口径**：把 `rsCalcSentiment` 改名为 `rsCalcPriceMomentum`（或"技术情绪代理"），在 UI 明确"此为价格动量，非新闻舆情"；或干脆复用 `panels.getSentimentData` 作为唯一情绪源，research 评分只引用、不再自己算一套。
- **待接入模块优雅降级**：占位卡统一渲染"数据源待接入"样式，不要留半成品表格；一旦后端接入，按字段开关显示。
- `rsRenderSubset` 用 `data-module` 属性 + 注册表替代硬编码 `getElementById`，避免 ID 改名静默失败。

---

## 6. 情绪 / 舆情（多源合并 `panels.js::getSentimentData`）

### 目标
把新闻 / 舆论样本 / 热度 / 社交 / 用户研判聚合成情绪分与雷达。

### 数据结构
- IN：`s.news`(fetch) + `s.opinion`(用户) + `OPINION_DATA[symbol]`(样本) + `HEAT_DATA[symbol]`(真实快照) + `SOCIAL_DATA[symbol]`(恒空)。
- 归一化由 `normSent()` 完成（兼容 `正面/负面` 与 `利好/利空`）。
- OUT：DOM + `s.opinion` 内存态（随 `saveFullData` 持久化）。

### 主要问题
- **`OPINION_DATA` 自注"代表样本数据"却当准真实源**呈现，UI 无强制"样本"标识（P1）。
- **`SOCIAL_DATA` 全局恒 `{}`**：社交维度永远为空，雷达缺一角，无降级提示。
- **`s.news` 仅 fetch 后存在**：14 个内置样本均无，无后端时情绪面大量依赖 `OPINION_DATA` 样本。
- 与 `research.js` 情绪口径冲突（见 §5）。

### 优化建议
- 在情绪 Tab 顶部加**醒目"数据来源说明"**：区分"实时新闻（fetch）""样本舆论（OPINION_DATA）""热度快照（HEAT_DATA）""社交（待接入）"，并给样本打"样本"徽标。
- `SOCIAL_DATA` 维度：要么移除雷达中的社交轴，要么显示"暂无数据"占位，避免空洞。
- 后端 `classify_sentiment`（akshare 新闻关键词粗分类）应如实标注为"关键词分类，非模型研判"，不误导用户以为有 NLP 模型。

---

## 7. 宏观经济 `js/macro.js` / `js/buffett.js` / `js/plan_diff.js` / `js/macro_growth.js`

### 目标
巴菲特指标 + 图表、五年规划逐字 diff、行业景气增速卡、近期关注（政策+行业论坛+日历，近半年优先）。

### 数据结构
- `BUFFETT_DATA`、`NATIONAL_PLANS`、`MACRO_GROWTH`、`macro_data.js`（含 `industryEvents`）。
- `fetchMacroLive` → `/api/fetch_macro`（静态快照兜底）；`macro_growth_manual` 为独立手动覆盖键。

### 主要问题
- 全静态数据文件，`fetch_macro` 仅在有后端时生效；"手动刷新"按钮可能让用户误以为所有指标实时。
- `macro_growth_manual` 独立键未与其他状态合并，易与服务器同步冲突。

### 优化建议
- UI 明确标注每个宏观指标的"实时/静态"状态（接入 `fetch_macro` 的 10 个指标标"实时"，其余标"静态快照"）。
- 把 `macro_growth_manual` 纳入统一状态层（或直接写 `MACRO_GROWTH` 的用户覆盖副本并随服务器同步），避免双写冲突。

---

## 8. 政策 `js/policy.js` / `js/us_policy.js`

### 目标
国内外政策时间线 / 对比可视化。

### 数据结构
- `NATIONAL_POLICY_DATA` / `US_POLICY_DATA`；`us_policy.js` 复用 `policy.js` 的 `escapeHTML`/`signalClass`/`thermoBar`。

### 主要问题
- **隐式依赖加载顺序**：`us_policy.js` 依赖 `policy.js` 先加载并提供全局函数，无 import 校验。

### 优化建议
- 把 `escapeHTML`/`signalClass`/`thermoBar` 提到 `utils.js`（见 §1.4），两个政策模块都从 `utils.js` 取，消除顺序耦合。

---

## 9. 财经名人言论 `js/celebrity.js`

### 目标
展示/收藏名人语录，支持用户增补，标注方向（看多/看空/中性）。

### 数据结构
- IN：`window.CELEBRITY_DATA` + 用户 localStorage（`stockinsight_cel_*`）；`CEL_KEYS={people,quotes,links,favs,themes}`。
- OUT：DOM + `stockinsight_cel_*`。

### 主要问题
- 用户语录与内置数据仅在读取时合并，写入时各自独立键；`celDedupCheck` 仅内存判断。

### 优化建议
- 写入时也做去重 + 与服务器同步（其余用户态数据已有同步，名人模块应补齐）。
- 方向（stance）字段已加，建议把"方向总览"也做成可筛选（按看多/看空过滤名人）。

---

## 10. 笔记 `js/notes.js`

### 目标
用户笔记 CRUD + 标签（已去标题字段，仅内容 + 标签）。

### 数据结构
- `NOTE_STORE_KEY='stockinsight_notes'`；类型 stock/market/thought；股票可带 buy/sell 标签。
- 标签与 `stocktags.js` 合并（`getTagsForStock`）。

### 主要问题
- 与 `stocktags.js` 双标签体系并存（见 §2）。

### 优化建议
- 标签统一交给 `stocktags.js`（见 §2 建议）。

---

## 11. 行业 / 业务 `industry_data.js` / `business_segments.js`

### 目标
提供同业分位、商业模式叙事、SOTP 业务拆分的数据底座。

### 数据结构
- `INDUSTRY_DATA[symbol]`：`{industry, phase, phaseCls, peers, anchors}`（用 `global.` 挂载）。
- `BUSINESS_SEGMENTS[symbol]`：`{by_product, by_industry, report_date}`（用 `const`）。

### 主要问题
- **全局声明不一致**：`INDUSTRY_DATA` 用 `global.`，`BUSINESS_SEGMENTS` 用 `const`，其余用 `window.`。
- **双口径**：`by_product`（SOTP 用）与 `by_industry`（行业卡用）同一公司可能两种板块划分，易让用户困惑。

### 优化建议
- 统一全局声明风格（见 §1.4）。
- 在 `business_segments.js` 顶部注释清楚 `by_product` 与 `by_industry` 的用途与优先级，或衍生一个权威口径给 SOTP + 行业卡共用。

---

## 12. 侧边栏 `js/sidebar.js`

### 目标
左侧股票导航 + 买/卖/内在价值研判徽标 + 数据完整度评分。

### 数据结构
- IN：`allStocks` 全量；`validateStockData(s)` 0–100 分（`<100 根 K 线` 扣 40）。

### 主要问题
- `validateStockData` 的"<100 根"阈值硬编码，对港股/新股可能恒判低分；与 `panels` 内 `computeXxxScore` 评分体系独立，两处口径不一。

### 优化建议
- 阈值改为相对或按市场区分（港股/新股容忍更短历史），或把"数据完整度"与"估值质量分"区分展示，避免混为一谈。

---

## 13. 后端数据获取 `data_server.py`（简要）

### 现状
- akshare 实时抓分红/财报/新闻；`fetch_macro_indicators` 10 指标（按 per-indicator `order` 修正 akshare 时序方向 bug）；`classify_sentiment` 关键词粗分类。
- 覆盖率缺口：北向/成交额/DXY/美债/原油/黄金仍 sample-fallback。

### 优化建议
- `classify_sentiment` 前端如实标注"关键词分类"。
- 逐步补宏观实时源（北向资金、美元指数、美债收益率、原油/黄金），消除 sample-fallback。
- HK 除净日/财政年度解析已修，建议加单测防回归（akshare 列名变更是主要风险）。

---

## 14. 跨模块共性优化路线图（按优先级）

### P0（结构风险，先动）
1. 拆分 `panels.js`（172KB 单体 → 多文件 + 显式 `registerDetailTab` 注册，去掉猴子补丁）。
2. 统一"情绪"口径：`rsCalcSentiment` 改名/改引用，消除与 `getSentimentData` 的冲突。
3. 收敛持久化键 + 引入 `stockinsight_schema_version` 迁移。

### P1（数据真实性，必做）
4. `OPINION_DATA` 样本打"样本"徽标 + 情绪 Tab 数据源说明。
5. `techkline` 合成 K 线加"演示数据"水印。
6. `SOCIAL_DATA` 空维度优雅降级（移除轴或"暂无数据"）。
7. 抽 `utils.js` 公共函数，统一全局声明风格 / 消除加载顺序耦合。

### P2（可维护性）
8. 标签双体系合并为单一真相源（`stocktags.js` owner）。
9. `intrinsic.js` 硬编码 capex/paradigm 表外置到行业配置。
10. 六关叙事缓存落盘 + TTL。
11. SOTP 三类存储键合并。
12. 侧边栏评分阈值按市场区分。
13. 后端补宏观实时源，消除 sample-fallback。

---

## 15. 一句话总评
StockInsight 功能面已经相当完整（估值/六关/SOTP/技术/基本面/情绪/宏观/政策/名人/笔记/标签），**数据流与持久化基本跑通**。当前最大短板不在"功能缺失"，而在**架构债务**：`panels.js` 单体 + 猴子补丁、两套情绪定义、持久化键爆炸、以及多处"样本/合成/待接入"数据未被诚实标注。按 P0→P1→P2 推进上述建议，可显著降低后续改版时的隐性崩坏风险，并提升数据可信度。
