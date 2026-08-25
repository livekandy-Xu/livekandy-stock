# 增量 PRD：StockInsight「原文可达 & 数据严谨性（数据说明卡）」

> **文档性质**：增量 PRD（仅描述本次变更，不重复既有 PRD / 团队 SOP）。
> **归属团队**：`software-stockinsight-datarigor`（见同目录 `team-software-stockinsight-datarigor.md`，F1 数据严谨性 / F2 研报全文阅视 / F3 财报原文溯源）。
> **主理人（回传对象）**：齐活林　**提出方**：Team Lead 寇豆码　**撰写（产品人设）**：许清楚（产品经理）
> **日期**：2026-08-15　**状态**：Draft，待 Team Lead 拍板「待确认问题」后转 Implement。
> **复用声明**：本 PRD 不重造既有能力——研报抽屉（`js/research_track.js`）、财报归档接口（`data_server.py` 的 `/api/archive/filings|/pdf` + `js/panels_fund.js:loadFundFilings`）、来源信封（`js/data_holistic.js` / `js/provenance_ui.js`）、区块说明（`js/section_explain.js`）均已存在，本次只做**增量挂载与字段补全**。

---

## 1. 产品目标（一句话）

让用户在应用内**直接看原文**（研报全文 / 财报公告 PDF）且对走势、单季、年报、研报四大板块**就地看到「数据源 / 验证方式 / 计算方法 / 获取时间」四要素**，使 StockInsight 的严谨性可见、可复核、可追溯。

---

## 2. 用户故事（覆盖本次 3 点需求）

- **US-1（研报原文查看）**：作为复盘用户，我点开一篇研报时，若它有 PDF 深链（东财），应直接跳官方原文 PDF；若它是 NeoData 头部机构全文（`source.rawText` 有、`pdfUrl=null`），应在抽屉/弹层内**直接渲染全文**。两种形态并存、互不替代——我的目的就是「看原文」，无论是通过原链接看还是直接看正文都接受。（对应需求 1）
- **US-2（财报原文可达）**：作为复盘用户，我在基本面面板能看到**每季度财报、年度财报、中报**的原始公告 PDF 入口，点「查看原文 ↗」跳巨潮（cninfo）/ 港交所（hkexnews）官方源，或本地已下 PDF；入口清晰、类型标注明确（年报/中报/一季报/三季报），不混为一谈。（对应需求 2）
- **US-3（数据严谨性·最高优先级）**：作为严谨型用户，我在每个关键板块的「说明」区能看到四项：①数据源来源 ②如何验证的（交叉验证方法）③计算方法 ④获取时间。我对「数据从哪来、怎么核对、怎么算、什么时候抓的」一目了然，缺失项显式标 GAP / 「—」。（对应需求 3）

---

## 3. 需求池（P0 / P1 / P2）

| 优先级 | 编号 | 需求 | 落点（既有代码/接口） | 说明 |
|---|---|---|---|---|
| **P0** | R1 | 研报全文弹层：NeoData 全文渲染 + 东财 PDF 深链并存 | `js/research_track.js`：`openResearchDrawer` / 表格「原文」行（L914-929） | 现状缺口：NeoData 仅有 `source.rawText` 但在抽屉里**只显示「数据备注：原文已存档」而未渲染正文**；「原文」行把 NeoData 当不可点的灰字。需让全文在抽屉内渲染，并把该行改为可点「查看全文」。 |
| **P0** | R2 | 财报原文可达：季报/年报/中报，入口清晰 | `js/panels_fund.js:loadFundFilings`（L1853）/ `renderFundFilingsList`（L1871）；`data_server.py` `filings` 表 `filing_type∈{annual,interim,q1,q3,other}` | 能力已覆盖（`data_server.py` 统计已含 `annual` 与 `interim/q1/q3`）。本次**确认可达性 + 类型标注显式化**（中报=interim 必须标「中报」而非笼统「季报」），头文案从「年报 / 季报」改为「年报 / 中报 / 季报」。 |
| **P0** | R3 | 四大板块「数据说明」卡片（4 字段 schema + 展示位） | 新建轻量组件，复用 `section_explain.js` 的「📖 说明」视觉语言 + `data_holistic.js` 信封 | 最高优先级。四板块：股票走势历史 / 每季度财报 / 年度财报 / 机构研报。新增**独立于「板块说明（逻辑/目的/参考价值）」的「数据说明」卡**，字段见 §4。 |
| **P1** | R4 | 数据说明卡默认折叠 + 全局开关 | `provenance_ui.js:hxSetProvEnabled` 同款 localStorage 开关 | 复用既有开关范式，避免信息过载；默认折叠，点击展开四要素。 |
| **P1** | R5 | 交叉验证失败的展示策略 | `provenance_ui.js:hxRenderGap` | 当单季求和≈年报数偏差超阈值、或腾讯/新浪走势收盘价不符时，卡内用「数据待补充 / 校验偏差」灰态提示，不静默。 |
| **P2** | R6 | 研报全文 Markdown 备份增强 | `js/research_track.js:rtDownloadDoc`（已有） | 已能下载含 `source.rawText` 的 Markdown；本次确认 NeoData 全文备份路径无缝复用，无需重写。 |
| **P2** | R7 | 财报原文页码定位 | `data_server.py` 文档表 `text_chars`/`text_status` | F3 进阶项：数字→年报页码映射（团队 SOP 已点名）。本期先保证「跳原文」可达，页码定位留待 Architect 设计。 |

---

## 4. 「数据说明」卡片内容规范（R3 详细 schema）

### 4.1 卡片字段契约（四要素，必填）

每张「数据说明」卡渲染如下 4 行（缺失则标 `—` / `GAP`，**绝不编造**）：

| 字段 | 含义 | 取值来源 |
|---|---|---|
| **(a) 数据源来源** | 真实公开免费源名 + 落库表/文件 | 见 4.2 各板块 |
| **(b) 如何验证的** | 交叉验证方法（另一条源/口径比对） | 见 4.2 各板块 |
| **(c) 计算方法** | 指标怎么算出来的 | 见 4.2 各板块 |
| **(d) 获取时间** | 本机抓取/入库时间（非数据自身日期） | `market.db.data_refresh_log.refreshed_at` 或数据文件 `meta.generatedAt` / `RESEARCH_REPORTS.meta.generatedAt` |

> 与既有信封 `hxSrc(type,ref,date,url,confidence)` 的关系：`date` 是**数据自身日期**（如年报 `-12-31`），`(d) 获取时间` 是**本机快照时间戳**——两者不同，卡片需并列呈现。

### 4.2 四大板块的具体数据源与交叉验证方案

#### 板块 A · 股票走势历史数据
- **(a) 数据源来源**：腾讯财经 `qt.gtimg.cn`（实时/盘后快照）→ 落 `market.db.quote_snapshot`（current_price / prev_close / pe_ttm / pb …）；新浪历史行情（日 K）→ 落 `market.db.daily_prices`（symbol / trade_date / open / high / low / close …）。
- **(b) 如何验证的**：**腾讯 vs 新浪交叉验证**——同交易日收盘价两源比对，偏差超阈值（如 >1%）在卡内标「校验偏差」灰态（`hxRenderGap` 同款）；缺失交易日显式 `—`。
- **(c) 计算方法**：日线 = 每日 OHLC 真实快照；技术指标（MA/RSI/MACD 等）为前端本地计算（见 `section_explain` 的 `tech_signal` / `tech_kpi` 逻辑说明），非外部抓取。
- **(d) 获取时间**：`market.db.data_refresh_log`（symbol + data_type='daily' / 'quote'）的 `refreshed_at`；无日志时回退 `DATA_META.generatedAt`。

#### 板块 B · 每季度财报（单季）
- **(a) 数据源来源**：新浪单季利润表 → 落 `js/quarterly_financials.js` 的 `QUARTERLY_FINANCIALS`（近 5 年 20 期单季），同步 `market.db.quarterly_financials`；现金流量由 `fetch_cash_flow.py`（akshare 东财现金流量表）补全 `free_cash_flow_yi` / `capex_yi`（港股 `.HK` 整只跳过、诚实不写）。
- **(b) 如何验证的**：**单季求和 ≈ 年报数**——同族单季（Q1+Q2+Q3+Q4）求和与年报口径比对；现金流维度新浪 vs akshare 东财比对。偏差超阈值标「校验偏差」。
- **(c) 计算方法**：单季值由**累计 YTD 利润表差分还原**（Q2=H1−Q1，Q3=前三季−H1，Q4=全年−前三季），与同比口径一致；**资产负债率不差分**（时点快照）；年报口径 = 同族单季求和（`js/panels_fund.js` L1302-1303 已明确）。
- **(d) 获取时间**：`QUARTERLY_FINANCIALS` 文件 `meta.generatedAt` + `market.db.data_refresh_log`（data_type='quarterly'）`refreshed_at`。

#### 板块 C · 年度财报
- **(a) 数据源来源**：新浪/东财年报（`annual_financials`）+ **官方原文** `archive.db.filings`（`filing_type='annual'`，`source_url`=巨潮 cninfo / 港交所 hkexnews 法定披露，`pdf_path` 本地已下；现存约 1843 篇均有外链）。
- **(b) 如何验证的**：**单季求和 ≈ 年报数** 与板块 B 同源校验；年报数值与 `archive.db` 公告原文逐页核对（页码映射见 R7/P2，本期先保证跳原文可达）。
- **(c) 计算方法**：年报 = 同族单季求和，与板块 B 同口径；ROE 走全站统一年报口径（`ROE_HISTORY`，东财）。
- **(d) 获取时间**：`archive.db.fetch_runs` / `filings.ann_date`（公告日）+ `data_refresh_log`（data_type='filings'）`refreshed_at`。

#### 板块 D · 有影响力的机构研报
- **(a) 数据源来源**：① 东方财富 reportapi（`fetch_research_reports_em.py`）→ PDF 深链（`pdfUrl`）+ 评级 + EPS + 核心观点；② **NeoData**（`fetch_research_neodata.py`）→ 头部机构全文（`source.rawText`，`pdfUrl=null` 诚实标注）；③ 腾讯自选股（`fetch_research_reports.py`）→ 港股脱水（`textKind='dehydrated'`）。7 家头部机构（中信/中金/招商/华泰/国泰君安/国盛/天风/高盛/大摩/小摩/瑞银）优先 + NeoData 第三免费源补缺口。
- **(b) 如何验证的**：**多源机构 / 评级 / 目标价比对**——东财 vs 腾讯（港股）覆盖度交叉；同一机构多期评级用 `computeDiff` 做升降校验；NeoData 全文与东财评级/目标价一致性抽样核对。
- **(c) 计算方法**：研报字段归一（`rtNormReport`）+ 重点机构识别（`KEY_INST_RULES`）+ 共识聚合（近 6 月窗口，评级取 `RATING_ORD` 中位数、目标价取算术平均，见 `rtConsensusHTML`）。
- **(d) 获取时间**：数据文件 `RESEARCH_REPORTS.meta.generatedAt` / `entry.lastFetched`；NeoData 单独文件 `generatedAt`；缺失回退 `DATA_META.generatedAt`。

### 4.3 展示位置（挂载点）

| 板块 | 挂载面板 / section | 触发形态 |
|---|---|---|
| A 股票走势 | 技术面 Tab（tech）+ 行情相关卡（如 `fundRange` / `tech_range`） | 卡片标题栏「📖 数据说明」按钮（复用 `section_explain` 视觉） |
| B 每季度财报 | 基本面 Tab「财报跟踪（单季）」卡（`fundQuarterlyTrack`） | 同上 |
| C 年度财报 | 基本面 Tab「财务趋势 / 财报原文」卡（`fund_fcf` / `fundFilingsBox` 区） | 同上 |
| D 机构研报 | 情绪面 Tab「研报跟踪」卡（`rtCard_*`） | 同上，与既有「📖 说明」并列 |

> 复用而非新建样式：新建 `openDataRigorDrawer(sectionKey)` 与 `getSectionExplainBtnHTML` 同级，外观沿用 `.section-explain-drawer` 视觉语言；卡片内容用 4 行定宽栅格（字段名左、内容右），低置信源用 `hx-prov-low` 弱化色。

---

## 5. UI 设计稿（文字描述）

### 5.1 「数据说明」卡片（R3）
- **形态**：与既有「📖 说明」抽屉同款浮层（`section-explain-drawer`，右侧固定、金色竖条、×/遮罩/ESC 关闭）。标题形如「📊 数据说明 · 股票走势历史数据」。
- **内容布局**：四行定宽栅格——左列字段标签（数据源来源 / 如何验证的 / 计算方法 / 获取时间），右列内容；右列内可含 `hxProvTag` 来源 chip（带外链）与 `hxRenderGap` 灰态（缺失/偏差）。
- **默认态**：卡片标题栏出现「📊 数据说明」按钮（与「📖 说明」并排，去重）；抽屉**默认折叠**，点击展开；受全局开关控制（同 `hxSetProvEnabled` 范式，P1/R4）。
- **A股/港股同卡**：仅在「数据源来源」一行用「A股：… / 港股：…」区分源，不拆两张卡（铁律：一视同仁，仅在数据源区分）。

### 5.2 研报全文弹层（R1）
- **现状**：`openResearchDrawer` 已有右侧 380px 抽屉；来源区（`rt-drawer-src`）当前仅渲染 `orgUrl`（pdfUrl/source.url）的「🔗 查看研报原文 ↗」与「⬇ 下载 Markdown 摘要备份」。
- **变更**：
  - 当 `pdfUrl` 存在（东财）→ 保持「查看研报原文 ↗」深链（**不变**）。
  - 当 `pdfUrl=null` 但 `source.rawText` 存在（NeoData）→ 来源区新增「📄 研报全文」区块，把 `source.rawText` 转义后渲染为可滚动正文（`rt-drawer-fulltext`，含基础排版：段落、换行保留、长文 max-height + 滚动）。同时表格「原文」行（L914-929）把原灰字「NeoData 全文」改为可点「查看全文 ▾」，点击 `openResearchDrawer(id,'fulltext')` 直达该区块。
  - 两者**并存**：同一抽屉按字段有无自适应显示「深链」或「全文」，不互斥。
- **诚实降级**：若 `rawText` 与 `pdfUrl` 皆无（如腾讯脱水）→ 维持现「脱水·无原文链」灰态，不编造。

### 5.3 财报原文入口（R2）
- **形态**：`fundFilingsBox` 区（`loadFundFilings` 异步回填）现有列表项 `ff-item`：`ff-type`（类型）+ `ff-title` + `ff-date` + `ff-links`（查看原文 ↗ / 本地PDF）。
- **变更**：`renderFundFilingsList` 的 `type` 标签由原始 `filing_type` 映射为中文——`annual→年报`、`interim→中报`、`q1→一季报`、`q3→三季报`、`other→其他`，确保**中报不被笼统归为「季报」**；卡片头文案由「财报原文（年报 / 季报）」改为「财报原文（年报 / 中报 / 季报）· 来源巨潮 / 港交所法定披露」。入口本身已清晰可达，本次重在**类型标注显式化 + 确认三类均覆盖**。

---

## 6. 项目铁律（写进实现的约束，PRD 层固化）

1. **只用公开免费源**：akshare / 巨潮 / 港交所 / 新浪 / 东财 / 腾讯财经 / 腾讯自选股 / NeoData；**绝不编造 / 估算**；缺失显式标 `GAP` / 「—」。
2. **代理坑**：所有出网脚本须 `os.environ.pop('HTTP_PROXY',None)` + `os.environ.pop('HTTPS_PROXY',None)` 直连（参照 `fetch_cash_flow.py` L28-29 已落地，新增脚本必须沿用）。
3. **A股/港股一视同仁**：仅在「数据源来源」一行区分源，不拆逻辑分支、不做差别对待（呼应 `research_track.js` 2026-08-04 取消分层重构）。
4. **no-build vanilla JS 纪律**：新增函数走全局声明 `function xxx(){}`；跨文件访问用 `typeof XXX !== 'undefined'` 探针（参照 `data_holistic.js` 八枚探针范式）；**禁止 `window['XXX']` 动态查表**。
5. **绝不抛错白屏**：所有地基 API 前置 `typeof` 探针 + 降级分支（如 `data_server` 未启动 → `loadFundFilings` 已诚实降级提示）。
6. **数据诚信一票否决**：本团队主题即数据严谨性，须以身作则；任何「数据说明」四要素缺失不得用占位数字填充。

---

## 7. 待确认问题（需 Team Lead 寇豆码 / 主理人齐活林 拍板）

1. **获取时间精度**：四要素里的「(d) 获取时间」按**文件级**（`meta.generatedAt`，一条数据同时间戳）还是**每条数据级**（`data_refresh_log.refreshed_at` 逐 symbol/data_type）？——影响 UI 密度与是否需要扩展信封 `fetchedAt` 字段（团队 SOP F1 已点名此为最大新增点）。
2. **交叉验证失败展示策略**：当单季求和≠年报数、或腾讯/新浪走势收盘价偏差超阈值时，是 (a) 卡内标「校验偏差」灰态并继续显示两值，还是 (b) 直接 `GAP` 隐藏可疑值？默认建议 (a) 透明展示，但需拍板阈值与文案。
3. **数据说明卡默认折叠还是常驻**：默认建议**折叠**（全局开关复用 `hxSetProvEnabled` 范式，R4/P1），避免信息过载；是否默认展开「年度财报 / 机构研报」两张高频卡需确认。
4. **卡片与既有「📖 说明」的关系**：本次新增「📊 数据说明」（四要素：源/验证/算法/时间）与既有「📖 说明」（逻辑/目的/参考价值）**并列双按钮**还是**合并为单抽屉的双 Tab**？默认建议并列双按钮（职责清晰、改动最小）。
5. **中报覆盖范围**：确认 `interim`（中报）当前入库量是否充足；若部分港股中报缺失，是否在卡内标 `GAP` 而非强行展示（呼应铁律 1）。
6. **NeoData 全文渲染上限**：头部机构全文可能较长，抽屉内是否做 `max-height` 滚动 + 「展开全部」而非无限撑高？默认建议滚动容器（见 5.2）。

---

> **回传主理人摘要（齐活林）**：本次增量三件事——① 研报抽屉让 NeoData 全文（`source.rawText`）在弹层内直接渲染、与东财 PDF 深链并存（R1/P0，仅前端挂载，不改数据层）；② 财报原文入口确认覆盖年报/中报/季报且类型标注显式化（R2/P0，能力已具备，重标注与确认）；③ 四大板块新增「数据说明」卡，四要素（数据源/验证/算法/获取时间）复用 `section_explain` + `data_holistic` 信封（R3/P0 最高优先级）。全部增量、零重造，严守公开免费源 + 不编造 + vanilla 纪律。6 项待确认问题（获取时间精度、校验失败策略、默认折叠/常驻、双按钮 vs 合并、中报覆盖、全文渲染上限）需您与寇豆码拍板后即可转 Architect 设计。
