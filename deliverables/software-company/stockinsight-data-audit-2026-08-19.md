# StockInsight（复盘宝）数据层审计 + 根因分析 + 重组设计

> 审计人：架构师 高见远（Gao / Bob）　|　日期：2026-08-19
> 范围：`D:/WorkBuddy/StockInsight/`　no-build 原生多文件 vanilla JS（脚本经 `js/loader.js` MANIFEST 顺序加载）
> 性质：**只读调查 + 设计产出**，未修改任何文件、未运行任何 fetch 脚本（仅静态读取 `fetch_*.py` 看逻辑）
> 铁律基线：`CONVENTIONS.md`「数据诚信铁律（最高优先级，一票否决）」+「股票一视同仁（文档级红线）」

---

## 0. 执行摘要（一页结论）

| # | 结论 | 关键证据 | 根因归类 |
|---|------|---------|---------|
| 1 | **脱水研报是「港股源」的系统属性，不是个别股票缺陷**：全部 12 只港股研报 100% 为 `dehydrated`（腾讯脱水源，无 pdfUrl/无原文），共 176 篇；携程(09961.HK) 17 篇、优必选(09880.HK) 5 篇**全部**脱水。 | `research_reports.js` meta(L1-14) + 全量统计；`js/_tx_hk_reports.json` 12 港 0 篇含原文 | 数据源属性 |
| 2 | **港股无「全文替代源」**：NeoData（`research_reports_neodata.js`）覆盖 37 只，**0 只港股**；东财 reportapi 仅 A 股。所以港股研报无法"替换为全文"，只能诚实标注「脱水·无原文链」。 | `research_reports_neodata.js` bySymbol=37，全 A 股 | 源可用性 |
| 3 | **情绪雷达维度参差的根本原因 = 维度喂给了「手写样本」而非「统一抓取管线」**：雷达的「研报评级/情绪趋势」读 `OPINION_DATA`（仅 6 只手写样本，含阿里 09988、不含腾讯 00700）；「成交活跃度」读 `HEAT_DATA`（仅 14 只部分快照，含阿里、不含腾讯）。阿里恰好在两样本中→维度多；腾讯不在→维度少。 | `opinion_data.js` L34-177；`panels_sent.js` L14/L37/L38；`panels_sent.js` L445-502；`heat_data.js` L1-8 | 原型遗留 / 未接管线 |
| 4 | **同股「研报跟踪卡」与「雷达研报评级」数据源打架**：研报卡读 `RESEARCH_REPORTS`（真实，00700 有 21 篇），雷达读 `OPINION_DATA`（样本，00700 缺失）→ 同一只腾讯"有些卡有、有些卡没有"。 | `research_track.js` L3/L319/L697 读 RESEARCH_REPORTS；`panels_sent.js` L38 读 OPINION_DATA | 口径不一致 |
| 5 | **缺失标注机制已存在但覆盖不全**：`hxRenderGap`（`provenance_ui.js` L281）、`isDemo`/`hxFact`（`data_holistic.js`）、`section_data_rigor.js` 已就绪；但「行情数据 vs 完整数据」的更新次序与"完整数据必须覆盖所有功能模块"尚未成文。 | `provenance_ui.js` L281；`data_holistic.js`；`section_data_rigor.js` | 流程缺口 |

**一句话设计方向**：把雷达/情绪/研报各维度**统一接到真实抓取管线**（NEWS_COUNT / RESEARCH_REPORTS / TURNOVER_5Y / GUBA_SENTIMENT / 派生情绪分），**干掉对 `OPINION_DATA`、`HEAT_DATA` 等"离线样本"的维度依赖**；脱水研报保留评级元数据但诚实标「脱水·无原文链」；缺失即 `GAP`/`—`，A/H 仅在数据源上区分。

---

## A. 脱水研报盘点（investigate）

### A.1 全局脱水分布（实算自 `js/research_reports.js`）

`research_reports.js` 顶部 meta（L1-14）声明：`total:65, covered:64, withPdf:3477, withCoreView:2, withRisk:4`。
逐条解析 `bySymbol` 共 **64 只**个股、**3653 篇**研报，按 `textKind` 统计：

| textKind | 篇数 | 含义 | 来源 | 是否有 pdfUrl/原文 |
|----------|------|------|------|-------------------|
| `abstract` | 3472 | 东财 reportapi 摘要（A 股） | 东财 | ✅ pdfUrl 有、coreView 极少 |
| `fulltext` | 5 | 东财全文（A 股） | 东财 | ✅ pdfUrl 有 |
| `dehydrated` | **176** | **腾讯脱水源（港股）** | 腾讯自选股 | ❌ pdfUrl=null、rawText=""、coreView=null |
| 其他 | 0 | — | — | — |

**结论**：脱水 176 篇 = **全部 12 只港股**（腾讯源），A 股 0 篇脱水。脱水是「港股走腾讯源」的必然结果，非单股缺陷。

### A.2 12 只港股脱水清单（全部脱水）

| 股票 | 研报数 | 脱水数 | textKind | 是否有原文深链 | 处理建议 |
|------|-------:|-------:|----------|---------------|---------|
| 00700.HK 腾讯 | 21 | 21 | 全部 dehydrated | ❌ | 保留评级元数据 + 诚实标「脱水·无原文链」（见 D.1） |
| 01810.HK 小米 | 20 | 20 | 全部 dehydrated | ❌ | 同上 |
| 03690.HK 美团 | 20 | 20 | 全部 dehydrated | ❌ | 同上 |
| 09863.HK 零跑 | 20 | 20 | 全部 dehydrated | ❌ | 同上 |
| 09988.HK 阿里 | 19 | 19 | 全部 dehydrated | ❌ | 同上 |
| **09961.HK 携程** | **17** | **17** | **全部 dehydrated** | ❌ | 同上（用户点名，问题条目=17） |
| 09992.HK 泡泡玛特 | 16 | 16 | 全部 dehydrated | ❌ | 同上 |
| 01585.HK 雅迪 | 14 | 14 | 全部 dehydrated | ❌ | 同上 |
| 06049.HK 保利物业 | 9 | 9 | 全部 dehydrated | ❌ | 同上 |
| 09633.HK 农夫山泉 | 8 | 8 | 全部 dehydrated | ❌ | 同上 |
| 02097.HK 蜜雪冰城 | 7 | 7 | 全部 dehydrated | ❌ | 同上 |
| **09880.HK 优必选** | **5** | **5** | **全部 dehydrated** | ❌ | 同上（用户点名，问题条目=5） |

> 单股样例（携程 L103137-103214 / 优必选 L102992-103133）：每条均 `"pdfUrl":null, "textKind":"dehydrated", "coreView":null, "source":{"provider":"tencent","rawText":""}`。

### A.3 原始腾讯 HK 文件核对（`js/_tx_hk_reports.json`）

- 覆盖 **12 只**港股；`09961.HK` 17 篇、`09880.HK` 5 篇，字段仅 `id/title/time/tzpj`（评级），**无任何 rawText>50 的原文**（实测 0 篇含实质正文）。
- 证实：腾讯 HK 接口本就不返回单篇原文深链 → 脱水是**源侧事实**，前端无法"补水"。

### A.4 NeoData（全文替代源）可用性

`js/research_reports_neodata.js`：bySymbol 共 **37 只，全部 A 股（0 只港股）**，均 `textKind:"fulltext"`（头部机构全文，`pdfUrl:null` 诚实标注）。
→ **港股没有 NeoData 全文源**，用户"更新掉脱水"的诉求在港股上**无法靠换源达成**，只能：① 保留脱水条目的评级/Timestamp 元数据并诚实标 GAP；② 或移除整批港股脱水条目（但会丢失评级维度，与"腾讯也该有维度"诉求冲突）。**推荐①**（见 D.1）。

### A.5 前端对脱水的现有处理

- `research_track.js` L180：`textKind==="dehydrated"` → `confidence="mid"`；
- L282：`rtTextKindLabel` 标「脱水」；L987-988 / L1110-1111：渲染「脱水·无原文链」徽标；
- `panels_fund.js` L1109：注明「腾讯自选股脱水研报（港股）」。
→ **标注机制已存在**，问题是"港股全量脱水"让用户觉得"不合格数据堆在一起"，需配合 D.1 的治理决策与 D.3 的统一缺失标注。

---

## B. 情绪雷达维度参差根因（investigate）

### B.1 雷达维度 → 数据源映射表（`js/panels_sent.js` `computeSentimentDimensions` L445-502）

| 维度(中文) | key | 评分来源 | 读取路径（代码） | 真实可用性（全量 65） |
|-----------|-----|---------|----------------|---------------------|
| 新闻情绪 | news | NEWS_COUNT 利好/利空极性 | `sd.news` ← `s.news`/`OPINION_DATA[s].news`（`panels_sent.js` L18/L448） | ✅ **65/65**（00700、09988 均有 30 条） |
| 研报评级 | report | RESEARCH_REPORTS 评级 | `sd.reports` ← **`OPINION_DATA[s].reports`**（`panels_sent.js` L38/L457） | ❌ **仅 6 只样本有**（阿里在、腾讯不在） |
| 情绪趋势 | trend | 当前情绪水平 score | `sd.sentiment` ← **`OPINION_DATA[s].sentiment`**（`panels_sent.js` L37/L476） | ❌ **仅 6 只样本有** |
| 成交活跃度 | activity | 热度 turnoverTrend | `sd.heat.turnoverTrend` ← **`HEAT_DATA[s]`**（`panels_sent.js` L31/L481） | ❌ **仅 14 只**（阿里在、腾讯不在） |
| 换手率分位 | turnover5y | 自身 5 年分布百分位 | `TURNOVER_5Y[s].rankPct`（`panels_sent.js` L497） | ✅ **66/65**（全量+meta） |
| 股吧热度/评分/机构参与度 | guba* | 东财股吧 0-100 | `GUBA_SENTIMENT[s]`（`panels_sent.js` L486） | ⚠️ **仅 A 股 53 只，0 港股（设计性 GAP）** |
| 名人言论 | celeb | 关键人物/新闻提及 | `key_persons`+`exec_remarks`+`celebrity`（`panels_sent.js` L467） | ⚠️ 取决于抓取，非全量保证 |
| 我的研判 | manual | 用户手动录入 | `s.opinion.manualScore`（`panels_sent.js` L479） | 仅用户填过的有 |

> **致命点**：「研报评级」「情绪趋势」两个方向性维度，喂给的是 `OPINION_DATA` 这个**手写 6 股样本**，而不是真实管线 `RESEARCH_REPORTS`；「成交活跃度」喂给的是 `HEAT_DATA` 这个**14 股部分快照**。

### B.2 腾讯(00700) vs 阿里(09988) 维度差异根因

| 维度 | 腾讯 00700 | 阿里 09988 | 差异根因（代码/数据证据） |
|------|-----------|-----------|------------------------|
| 新闻情绪 | ✅ 有（NEWS_COUNT 30 条） | ✅ 有 | 一致（NEWS_COUNT 全量） |
| 研报评级 | ❌ **缺** | ✅ 有 | 00700 **不在** `OPINION_DATA`（手写 6 股仅含 09988）；`RESEARCH_REPORTS['00700.HK']` 真实有 21 篇但雷达**不读它**（读 OPINION_DATA） |
| 情绪趋势 | ❌ **缺** | ✅ 有 | 同上，`OPINION_DATA['00700.HK']` 不存在 → `sd.sentiment=null` |
| 成交活跃度 | ❌ **缺** | ✅ 有 | `HEAT_DATA` 仅 14 股且 `00700.HK` **MISSING**（`heat_data.js` 实测无 00700）；`09988.HK` 有 turnoverTrend |
| 换手率分位 | ✅ 有 | ✅ 有 | 一致（TURNOVER_5Y 全量） |
| 股吧* | ❌ 缺（港股天然无） | ❌ 缺（港股天然无） | 一致（GUBA 0 港股，设计正确） |

**根因一句话**：阿里(09988)被随手写进了 `OPINION_DATA`（L153-173）和 `HEAT_DATA`（L166 股吧热度样本），腾讯(00700)没被写进这两个"离线样本" → 阿里维度多、腾讯维度少。**这是原型 demo 遗留，与脱水无关、与 fetch 是否成功无关**，纯属"维度接错了数据源"。

### B.3 同股"研报卡 vs 雷达"口径打架（用户诉求 3.⑤ 的直接证据）

- `research_track.js` L3/L319/L697：**研报跟踪卡**读 `RESEARCH_REPORTS`（真实管线）→ 腾讯 00700 能列出 21 篇研报。
- `panels_sent.js` L38：**雷达研报评级**读 `OPINION_DATA`（样本）→ 腾讯 00700 该维度为空。
→ 同一只腾讯，"研报跟踪卡有数据、雷达研报评级没数据"，正是用户说的"自选股列表里有些有有些没有"。

### B.4 雷达数据供给类图（Mermaid）

```mermaid
classDiagram
    class computeSentimentDimensions {
        +sd : SentimentBundle
        +dims[] : Dimension
        +news  ← NEWS_COUNT(65)
        +report ← OPINION_DATA(6)  %% BUG: 应接 RESEARCH_REPORTS
        +trend ← OPINION_DATA(6)   %% BUG: 应接派生情绪分
        +activity ← HEAT_DATA(14)  %% BUG: 应接统一热度源
        +turnover5y ← TURNOVER_5Y(66)
        +guba ← GUBA_SENTIMENT(53A/0HK)
    }
    class RESEARCH_REPORTS {
        bySymbol[sym].reports[]
        textKind: fulltext|abstract|dehydrated
        rating / targetPrice  %% 港股脱水也有评级
    }
    class OPINION_DATA {
        <<手写6股样本>>
        002027 601318 300274 002594 600887 09988
        %% 00700 不在！
    }
    class HEAT_DATA {
        <<部分快照14股>>
        09988在 / 00700不在
        turnoverTrend
    }
    class NEWS_COUNT { bySymbol 65 }
    class TURNOVER_5Y { bySymbol 66 }
    class GUBA_SENTIMENT { 53A / 0HK }

    computeSentimentDimensions ..> OPINION_DATA : report/trend (错接)
    computeSentimentDimensions ..> HEAT_DATA : activity (错接)
    computeSentimentDimensions ..> NEWS_COUNT : news (正确)
    computeSentimentDimensions ..> TURNOVER_5Y : turnover5y (正确)
    computeSentimentDimensions ..> GUBA_SENTIMENT : guba (正确,港股GAP)
    RESEARCH_REPORTS ..> computeSentimentDimensions : 应接 report (待改)
```

---

## C. 模块 × 数据源地图（design）

> 全量宇宙 `universe.py::load_full_universe()` = **65 只（53 A + 12 港）**，所有 fetch 应以此为准（`universe.py` L190-208；`CONVENTIONS.md` §5）。
> A/H 唯一区分 = **数据源不同**；下表逐模块标注源差异与当前门禁/缺失表现。

| 模块 | 数据文件（js/*） | 抓取脚本 | A 股源 / 港股源 | 当前门禁 / 缺失表现 |
|------|----------------|---------|----------------|-------------------|
| **行情快照**（实时价/PE/PB/市值） | `js/quote_spot_sina.js`(QUOTE_SPOT_SINA)、`js/westock_quote.js`(WESTOCK_QUOTE)、`market.db.quote_snapshot` | `fetch_quote_sina.py`(新浪基准)、`build_westock_quote.py`(腾讯校验,MCP手动)、`data_server.fetch_quote` | A/H 同源（新浪 hq.sinajs / 腾讯自选股） | 双源不可达→诚实标「仅单源/双源不可达」(`section_data_rigor.js` L18) |
| **K 线历史**（技术面） | `market.db.daily_prices` | `data_server.fetch_prices_chunked` | A/H 同源 | 缺失→走势卡 GAP |
| **机构研报**（跟踪/评级/共识） | `js/research_reports.js`(RESEARCH_REPORTS)、`js/_tx_hk_reports.json`、`js/research_reports_neodata.js`(NeoData,A only) | `fetch_research_reports_em.py`(东财A)、`fetch_research_reports.py`(腾讯HK脱水)、`fetch_research_neodata.py`(A only) | **A=东财(有pdf/全文)；HK=腾讯(脱水,无原文)**；NeoData 0 港股 | 港股全脱水(`textKind=dehydrated`)，标「脱水·无原文链」(`research_track.js` L282) |
| **新闻量/新闻情绪** | `js/news_count.js`(NEWS_COUNT) | `fetch_news_count.py`(EastMoney) | A/H 同源(EastMoney) | **65/65 全量 ✅** |
| **情绪趋势**（当前情绪水平） | ⚠️ 仅 `OPINION_DATA[s].sentiment`（6 股手写样本） | **无真实抓取管线** | — | 仅 6 股有；应改为 NEWS_COUNT 极性派生 score |
| **成交活跃度**（热度） | `heat_data.js`(HEAT_DATA, `window.`, **仅 14 股**) | ⚠️ 无自动化 fetch（仅注释"重新抓取"）东财人气榜+kline | 港股东财覆盖有限 | 00700/09880/09961 **MISSING**；仅 09988/01810 等少数有 |
| **换手率分位** | `js/turnover_5y.js`(TURNOVER_5Y) | `py-backend/fetch_turnover_5y.py` | A/H 同源 | **65/65 全量 ✅** |
| **股吧情绪/热度** | `js/guba_sentiment.js`(GUBA_SENTIMENT, 53A/0HK) | `py-backend/fetch_social_sentiment.py` | 东财股吧 **仅 A 股** | 港股天然无→缺席即诚实 GAP（设计正确） |
| **基本面/FCF（单季）** | `js/quarterly_financials.js`(QUARTERLY_FINANCIALS) | `data_server.fetch_quarterly`(新浪单季)+`fetch_cash_flow.py`(akshare东财FCF) | A=新浪/东财；港股→`fetch_hk_quarterly.py`（FCF 整只跳过诚实不写） | 港股 FCF GAP 诚实(`section_data_rigor.js` L24) |
| **基本面/年报** | `js/live_financials.js`(LIVE_FINANCIALS)、`archive.db.filings` | `gen_live_financials.py`、巨潮(A)/港交所(HK) | A=巨潮；HK=hkexnews | 年报数值跳原文可达 |
| **资金面/融资融券** | `js/margin_data.js`(MARGIN_DATA)、`js/market_margin_data.js` | `fetch_margin.py`、`fetch_market_margin.py` | **仅 A 股** | 港股无融资融券→GAP（设计正确） |
| **分红** | `market.db`/派息 | `fetch_dividends_sina`(A)、`fetch_dividends_hk`(akshare) | A=新浪；HK=akshare | 源不同，一致 |
| **行业** | `js/industry_data.js`(INDUSTRY_DATA) | `data_server.fetch_industry` | A/H 同源 | 缺失→行业卡 GAP |
| **宏观** | `js/macro_data.js` | `data_server.fetch_macro_indicators` | 全局 | — |
| **观察点** | `js/observe_data.js`(OBSERVE_DATA) | `data_server.fetch_observe_data` | A/H 同源 | — |
| **名人言论** | `js/celebrity_data.js`+`js/key_persons.js`+exec_remarks | `fetch_keywords`/`fetch_key_persons.py`/`fetch_exec_remarks.py` | A/H 同源 | 取决于抓取覆盖 |
| **北向资金** | `js/northbound_data.js` | — | **仅 A 股** | 港股 GAP |
| **ROE 历史** | `js/roe_history.js` | `fetch_roe_history.py` | A/H 同源 | — |
| **分析师预测/共识** | `js/analyst_forecast.js`/`js/consensus_forecast.js` | `fetch_analyst_forecast.py`/`fetch_consensus_forecast.py` | A/H 同源 | — |
| **业务分部** | `js/business_segments.js` | `fetch_business_segments.py`/`fetch_missing_segments.py` | A/H 同源 | — |
| **股东/持仓** | `js/holders_data.js` | `data_server.fetch_holders` | A/H 同源 | — |
| **事件** | `js/events_data.js` | `fetch_events.py` | A/H 同源 | — |
| **政策** | `js/policy_data.js`/`js/macro_*` | — | 全局 | — |

**地图读出的三类问题**：
1. **维度接错源**（B 节根因）：`OPINION_DATA`(6)、`HEAT_DATA`(14) 是"离线样本快照"，却被雷达维度依赖。
2. **生成 provenance 不清**：`heat_data.js` 无对应 `fetch_*.py`（注释式"重新抓取"），覆盖仅 14/65，是数据诚信风险点。
3. **完整数据 orchestrator 缺模块**：`data_server.fetch_stock_full_data`（L1150-1268）只串 quote→dividends→prices→financials→news→industry→quarterly，**漏抓研报/融资融券/股吧/换手率/观察/名人/北向/ROE/事件** → 当前"完整数据更新"并不覆盖所有功能模块（用户诉求 3.⑦ 直指此）。

---

## D. 重组设计方案（design）

> 设计原则（铁律约束）：A/H 一视同仁；唯一区分=数据源；缺失=降级/诚实 GAP/**绝不编造、绝不以 A 股口径冒充港股**；禁止个股特判/白名单/常量表。

### D.1 脱水数据治理（落地规则）

**决策**：**保留脱水条目 + 诚实标注**，而非整批移除。
- 理由：① 港股**无全文替代源**（NeoData 0 港股、东财仅 A）；② 脱水条目仍含真实 `rating`/`targetPrice`/`institution`/`publishDate`，是"研报评级"维度的合法输入；③ 整批移除会反过来制造"腾讯无研报维度"，与用户"腾讯也该有维度"诉求冲突。
- 落地规则（给工程师）：
  1. 脱水条目保留 `institution/rating/targetPrice/publishDate`，`textKind` 维持 `dehydrated`。
  2. 渲染层统一徽标「脱水·无原文链」（已有 `research_track.js` L282/L987）；**禁止**把脱水条目的 `coreView/riskPoints` 当真实内容展示（目前均为 null，安全）。
  3. 共识聚合（rtConsensusHTML）对脱水条目照常纳入评级/目标价统计（其评级字段真实）。
  4. **移除条件**（仅当）：某股脱水条目既无评级也无目标价（纯空壳）→ 移除；但 09961/09880 当前均含评级，**不移除**。
  5. 提供 `DATA_RIGOR.sentiment` 文案已声明三源（东财/NeoData/腾讯脱水），无需改；可在 `section_data_rigor.js` L36-42 增补"港股脱水=源侧无原文，非缺陷"说明。

### D.2 雷达维度统一规则（所有热门股同维度集）

**定义一套"维度集"（A/H 一视同仁）**，任一维度"源不可达"→ 诚实标 `GAP`/`—`（徽标或缺轴），**绝不静默少维**：

| 维度 | 统一数据源（改造后） | 港股表现 |
|------|------------------|---------|
| 新闻情绪 | `NEWS_COUNT`（65✅） | 正常 |
| 研报评级 | **改接 `RESEARCH_REPORTS`**（真实，含港股脱水评级） | 正常（脱水评级仍可用） |
| 情绪趋势 | **改为 NEWS_COUNT 利好/利空极性派生 score**（新管线，非 OPINION_DATA） | 正常 |
| 成交活跃度 | **改接 `TURNOVER_5Y` 派生 / 或统一 heat 源**（非 HEAT_DATA 14股样本） | 正常（TURNOVER_5Y 全量） |
| 换手率分位 | `TURNOVER_5Y`（65✅） | 正常 |
| 股吧热度/评分/机构参与度 | `GUBA_SENTIMENT`（A only） | **港股诚实 GAP**（设计正确，不冒充） |
| 名人言论 | `key_persons`+`exec_remarks`+`celebrity` | 取决于抓取 |
| 我的研判 | 用户 manualScore | 仅用户录入 |

→ 改造后：腾讯(00700) 与阿里(09988) 维度集一致（新闻/研报/情绪趋势/成交活跃度/换手率分位齐全；股吧均 GAP）。**彻底消除"维度参差"**。

### D.3 缺失数据统一标注机制

复用既有、补齐闭环（不重复造）：
- **卡片/维度级**：`hxRenderGap(missing, opts)`（`provenance_ui.js` L281）渲染「⚠️ 未获取到 / GAP」徽标；雷达稀疏维度已降级为条形（`panels_sent.js` L507-521）。
- **事实信封**：`data_holistic.js` 的 `isDemo`/`hxFact`/`hxSrc` 把"样本/估算/真实"标记进数据本体 → 渲染时据 `isDemo` 显式标「示意/估算/缺失」。
- **数据说明抽屉**：`section_data_rigor.js` 四板块「📊 数据说明」已含源/验证/算法/获取时间 + 实时交叉验证（`drCVResearch` L210 报告东财/NeoData 覆盖度）。
- **统一约定（新增）**：
  1. 每只股票维度轴**固定**（D.2 集合），缺失轴渲染为灰色 `—` 而非隐藏 → 自选股列表各股维度外观一致（用户诉求 3.⑤）。
  2. provenance 提示：每条数据带 `source`+`fetchedAt`（已有 `DATA_META.generatedAt` / `rtLastFetched`），UI hover 显示「源：东财/腾讯脱水/港股 gap」。
  3. 港股维度若源天然缺席（股吧/融资融券/北向）→ 固定标「港股无此源·GAP」，不静默。

### D.4 行情数据 vs 完整数据 拆分（范围 + 顺序）

**行情数据（Quote Tier，先行/常刷）**——轻、快、决定首屏：
- 实时价/PE/PB/EPS/市值：`fetch_quote_sina.py`(新浪基准) + `build_westock_quote.py`(腾讯校验) + `data_server.fetch_quote`
- K 线历史：`data_server.fetch_prices_chunked` → `daily_prices`
- **A/H 同源**，一次遍历 `universe` 全量 65。

**完整数据（Full Tier，后跑/低频）**——必须**覆盖所有功能模块**（用户诉求 3.⑦）：

| 功能模块 | 对应 fetch 脚本（须全部串入 orchestrator） | 备注 |
|---------|------------------------------------------|------|
| 研报 | `fetch_research_reports_em.py` + `fetch_research_reports.py` + `fetch_research_neodata.py` | 港股脱水照常 |
| 新闻/情绪 | `fetch_news_count.py` | 65✅ |
| 情绪趋势派生 | （新）NEWS_COUNT 极性聚合，无独立 fetch | 见 D.2 |
| 成交活跃度 | `py-backend/fetch_turnover_5y.py`（复用 TURNOVER_5Y 派生）或补 `fetch_heat` | 替换 HEAT_DATA 14 股样本 |
| 换手率 | `py-backend/fetch_turnover_5y.py` | 65✅ |
| 股吧 | `py-backend/fetch_social_sentiment.py` | A only→港股 GAP |
| 单季/FCF | `data_server.fetch_quarterly` + `fetch_cash_flow.py` + `fetch_hk_quarterly.py` | 港股 FCF 诚实跳过 |
| 年报 | `gen_live_financials.py` + 巨潮/港交所归档 | — |
| 融资融券 | `fetch_margin.py` + `fetch_market_margin.py` | A only→港股 GAP |
| 分红 | `fetch_dividends_sina` + `fetch_dividends_hk` | — |
| 行业/宏观/观察/股东/事件/北向/ROE/名人/业务分部/分析师 | `fetch_industry`/`fetch_macro_indicators`/`fetch_observe_data`/`fetch_holders`/`fetch_events.py`/`fetch_roe_history.py`/`fetch_key_persons.py`/`fetch_exec_remarks.py`/`fetch_business_segments.py`/`fetch_analyst_forecast.py`/`fetch_consensus_forecast.py` | 逐模块全量 |

> **完整数据覆盖范围清单**（逐项勾选，须 100% 命中上述模块，缺一项即不算"完整更新"）：
> ☑研报 ☑新闻 ☑情绪趋势(派生) ☑成交活跃度 ☑换手率 ☑股吧(A) ☑单季/FCF ☑年报 ☑融资融券(A) ☑分红 ☑行业 ☑宏观 ☑观察 ☑股东 ☑事件 ☑北向(A) ☑ROE ☑名人 ☑业务分部 ☑分析师预测
> **当前 `fetch_stock_full_data` 仅覆盖：行情/分红/单季/年报/新闻/行业 → 缺口=研报/融资融券/股吧/换手率/观察/股东/事件/北向/ROE/名人/业务分部/分析师**（即"完整数据"名不副实）。

**获取顺序建议**：① 行情数据（全 65，A/H 同源）→ ② 完整数据（按上表逐模块，A/H 各自走对应接口）→ ③ 缺失汇总报告（哪些股哪些模块 GAP）→ ④ 诚实标注渲染。

### D.5 完整数据更新时序图（Mermaid）

```mermaid
sequenceDiagram
    participant U as 用户/调度
    participant O as Orchestrator(完整数据)
    participant UU as universe.load_full_universe()
    participant F as 各 fetch_*.py
    participant J as js/*_data.js / market.db
    participant R as 缺失汇总(GAP 报告)

    U->>O: 触发完整数据更新
    O->>UU: 取全量 65(53A+12HK)
    UU-->>O: [sym,market] 列表
    loop 每只股票 × 每个模块
        O->>F: fetch_*(sym, market)  %% A走A接口/HK走HK接口
        alt 免费源可达
            F-->>J: 写 js/*_data.js / market.db
        else 免费源不可达
            F-->>R: 记 GAP(sym, 模块, 源)
        end
    end
    O->>R: 生成缺失报告
    R-->>U: 标注「—/GAP/脱水·无原文链」
    note over O: 禁止编造 / 禁止A股口径冒充港股 / 禁止个股特判
```

---

## E. 任务清单（design，供工程师落地）

> 约束（贯穿所有任务）：**不编造、不写个股特判/白名单/常量表、免费源不可达诚实标 GAP、A 股港股唯一区分=数据源、git 沙箱禁止 push（仅本地提交）**。
> 依赖基于"先调查后改造、先统一源后接维度、先行情后完整"的顺序。

| ID | 目标 | 涉及文件 | 验收标准 | A/H 注意点 | 依赖 |
|----|------|---------|---------|-----------|------|
| **T1** | **盘点与冻结现状**（只读交付基线） | 本审计报告 + `js/research_reports.js`、`opinion_data.js`、`heat_data.js`、`panels_sent.js`、`research_track.js` | 脱水清单(12港176篇)、雷达错接源(OPINION_DATA 6/HEAT_DATA 14)、完整数据缺口清单已登记 | 全量宇宙 65 仅作参照，不改 | — |
| **T2** | **统一研报评级维度数据源**：雷达改读 `RESEARCH_REPORTS`（真实，含港股脱水评级） | `js/panels_sent.js` L38/L456-466 | 腾讯00700 雷达出现「研报评级」维度（取 RESEARCH_REPORTS['00700.HK'] 21 篇评级聚合）；与研报卡口径一致 | 港股脱水条目评级仍参与聚合（真实字段）；`textKind` 维持 dehydrated 标注 | T1 |
| **T3** | **情绪趋势维度接真实管线**：由 NEWS_COUNT 利好/利空极性派生 score（新增派生函数，替换 OPINION_DATA 样本依赖） | `js/panels_sent.js` L37/L475-477 + 新增 `sentimentScoreFromNews()` | 腾讯00700/阿里09988 均得「情绪趋势」；无 OPINION_DATA 依赖 | A/H 同源(EastMoney)，无差异 | T1 |
| **T4** | **成交活跃度维度去样本化**：改由 TURNOVER_5Y 派生（替换 HEAT_DATA 14 股样本依赖） | `js/panels_sent.js` L31/L481；可选补 `py-backend/fetch_turnover_5y.py` 复用 | 腾讯00700 等全量港股得「成交活跃度」；HEAT_DATA 不再作为维度唯一源 | TURNOVER_5Y 全量含港股，无需特判 | T1 |
| **T5** | **脱水研报治理落地**：保留评级元数据 + 统一「脱水·无原文链」徽标；补 `section_data_rigor.js` 说明 | `js/research_track.js`(已有 L282/L987)、`js/section_data_rigor.js` L36-42 | 09961(17)/09880(5) 等脱水条目保留评级、标注脱水；无空壳条目误展示 | 港股 12 只统一处理，零特判 | T1 |
| **T6** | **缺失统一标注闭环**：固定维度轴集合，缺失=灰色「—/GAP」；provenance hover 显示源+获取时间 | `js/panels_sent.js`(雷达轴固定 L523-545)、`js/provenance_ui.js`(hxRenderGap L281)、`js/data_holistic.js`(isDemo) | 自选股列表各股维度外观一致（不再"有些有有些没有"）；港股股吧/融资融券固定标 GAP | 港股天然缺源→固定 GAP，不静默、不冒充 | T2,T3,T4 |
| **T7** | **行情数据 vs 完整数据 拆分落地**：新增/改造 orchestrator，完整数据覆盖 D.4 全部模块 | `data_server.py`(`fetch_stock_full_data` L1150 扩展) 或新增 `refresh_full.py`；`universe.py` | 完整数据更新后，65 只 × 全部模块均有数据或显式 GAP；输出缺失报告 | 每只股票 A/H 各自走对应接口，单一 universe 驱动 | T1 |
| **T8** | **HEAT_DATA 生成 provenance 修复**：补自动化 fetch（东财人气榜+kline）或正式退役，纳入 T7 orchestrator | `heat_data.js`(改 `window.HEAT_DATA`)、新增 `py-backend/fetch_heat.py` 或并入 TURNOVER_5Y 派生 | heat 数据全量 65 或明确退役且不进维度；覆盖与生成 provenance 清晰可溯 | 港股东财覆盖有限→诚实标缺失，不编造 | T4,T7 |
| **T9** | **回归与一致性校验**：腾讯 vs 阿里维度集对齐、研报卡 vs 雷达口径一致、全量 GAP 报告核实 | `js/panels_sent.js`、`js/research_track.js`、`data_inventory.html`、`section_data_rigor.js` | 00700 与 09988 维度集相同（股吧均 GAP）；无单股特判；双源校验通过 | 全量 65 跑通，港股维度不再系统性缺失 | T2-T8 |

**禁止动作红线（所有任务）**：
- 🚫 不编造评级/目标价/原文（脱水条目 `coreView/riskPoints` 为 null 时不得填充）。
- 🚫 不为 00700/09988/09961/09880 等个股写 if/白名单/常量表；差异只能来自"数据源"字段。
- 🚫 不以 A 股口径（股吧/融资融券/北向）冒充港股；港股缺源一律 GAP。
- 🚫 git 沙箱不 `push`、不写 ref/branch（仅本地提交，push 由用户本机执行）。
- 🚫 不删除脱水研报条目来"解决"维度问题（会反造维度缺失）；按 T5 治理。

---

## 附：关键证据索引

- 脱水统计：`js/research_reports.js` L1-14(meta)、全量解析 bySymbol(64 股/3653 篇/脱水176)
- 携程/优必选脱水：`js/research_reports.js` L103137-103214(09961)、L102992-103133(09880)；`js/_tx_hk_reports.json`(12港0原文)
- NeoData 0 港股：`js/research_reports_neodata.js`(bySymbol 37，全 A)
- 雷达维度逻辑：`js/panels_sent.js` L13-45(getSentimentData)、L445-502(computeSentimentDimensions)
- 错接样本源：`opinion_data.js` L34-177(仅6股，含09988不含00700)、`heat_data.js` L1-8(14股，00700 MISSING)
- 研报卡 vs 雷达口径打架：`research_track.js` L3/L319/L697(读RESEARCH_REPORTS) vs `panels_sent.js` L38(读OPINION_DATA)
- 现有标注机制：`provenance_ui.js` L281(hxRenderGap)、`data_holistic.js`(isDemo/hxFact)、`section_data_rigor.js`(四板块说明+交叉验证)
- 完整数据 orchestrator 缺口：`data_server.py` L1150-1268(fetch_stock_full_data 仅串 7 步，漏研报/融资/股吧/换手率/观察/股东/事件等)
- 宇宙与铁律：`universe.py` L190-208(65=53A+12HK)、`CONVENTIONS.md` §1(铁律)/§2(一视同仁)/§5(数据流)
