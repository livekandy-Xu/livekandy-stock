# StockInsight 调整优化方案（数据整体化 · 处理次序 · 来源标注）

> 状态：设计稿（不含实现）｜作者：高见远（架构师）｜日期：2026-08-05

---

## 1. 文档目的与范围

### 1.1 目的

本文是**架构调整设计方案 + 任务分解**，用于指导后续实现。**本文不包含业务实现代码**，所有代码块仅为接口契约示意（signature / 数据形状），不是可直接粘贴的实现。

### 1.2 覆盖范围

| 范围 | 内容 | 是否覆盖 |
|---|---|---|
| 数据整体化 | 把 ~30 个割裂全局对象收敛为「个股事实包」统一视图 | ✅ |
| 处理次序 | 建立「完整性 → 展示 → 派生 → 叙事」四步纪律 | ✅ |
| 来源标注 | 每条数据/每条结论携带 provenance，展示层统一渲染 | ✅ |
| 共享分析层 | `trendOf` / `synthesizeRisks` / `summarizeDrivers` 等只写一遍 | ✅ |
| 试点改造 | `business_structure.js`「业务特点与增长驱动」 | ✅ |
| 数据抓取脚本 | `fetch_*.py` 及其产出的数据文件 | ❌ **不改动** |
| 存储机制 | data.js 的 localStorage→user_data.json 自动同步 | ❌ **沿用，不重造** |
| 技术栈 | 引入构建工具 / 框架 / 模块系统 | ❌ **明确排除** |

### 1.3 技术约束（不可协商）

- 纯 vanilla JS，全局脚本按 `prototype.html` 顺序加载；无 `import/export`、无打包、无框架、无 jQuery。
- 新增函数一律 `function xxx(){}` 全局声明；新增文件即新增一行 `<script>`。
- 数据文件（`*_data.js` / `js/quarterly_financials.js` 等）为抓取脚本产物，**只读**。
- 所有动态文本必须经转义后拼接（沿用 `bsgEsc` / `noteEscape` 同口径），保持 XSS 安全基线。

---

## 2. 核心原则

### 2.1 用户原话要点

> - 个股各类基础数据和指标 + 官方每份财报 + 研究机构每份研报 + 新闻，**这些是整体功能的基石，应当被视为一个整体**；
> - **很多分析和判断性文字，都需要从这些数据中做整体分析来获取**，特别是财报和研报里有很多「问题分析 / 趋势分析」；
> - 功能处理应有次序——先确保数据完整性，优先做数据展示类功能，再结合历史数据 + 财报 + 研报 + 新闻产出表述性功能。

**反对的模式**：割裂式——某个模块单独获取数据、单独做处理。

### 2.2 五条调整方向（方向 1-4 已与用户对齐，方向 5 为用户新增硬要求）

| # | 方向 | 一句话 |
|---|---|---|
| 1 | 处理次序纪律化 | 任何功能 = ①完整性校验 → ②原样展示 → ③派生指标 → ④整体分析出文字，不跳步 |
| 2 | 叙事改「综合提取」 | 合并多份研报 riskPoints + 财报趋势信号 + 新闻情绪，去重排序后产出 |
| 3 | 共享分析助手 | `trendOf` / `synthesizeRisks` / `summarizeDrivers` 逻辑只写一遍，谁都能调 |
| 4 | 数据不完整明示 | 整体给「数据待补充」，而非各模块静默降级、各显各的空态 |
| 5 | **来源标注（provenance）** | **每条数据、每条结论都必须标注来源与依据** |

### 2.3 来源标注要求（方向 5 展开）

- **数据类**：「数据来源：财报 2025-12-31」「来源：中信证券 2026-03-15 研报」
- **叙事类**：「增长驱动：新能源车渗透率提升（来源：华泰证券 2026Q1 研报）」
- **含义**：统一分析层产出的**每个事实 / 每条结论**都必须携带 provenance 元数据（来源类型 / 出处引用 / 日期），**展示层负责渲染**这个来源标注。
- **推论**：provenance 不是"给文本拼个尾巴"，而是**贯穿 L0→L3 的一等公民字段**；派生结论必须能回溯到它所依赖的全部原始来源。

### 2.4 一条派生原则（本文新增，供评审）

> **禁止"无源结论"**：任何进入 UI 的判断性文字，若无法给出至少一个 provenance，则不允许展示——要么补源，要么标注为「待补充」。

这条是方向 4 与方向 5 的交集，也是验收时最容易检查的硬指标。

---

## 3. 现状诊断

### 3.1 割裂全局变量总览（抽样核对，非全量）

> 说明：以下"消费模块"由 `grep -ln` 实测得出，非推测。

| 全局变量 | 定义文件 | 抓取脚本 | 主要消费模块 | 割裂症状 |
|---|---|---|---|---|
| `REAL_STOCK_DATA` | `real_data.js` | `fetch_real_data.py` | 几乎全站（经 `state.js`） | 事实上的"主表"，但与其它 29 个源无关联 |
| `BUSINESS_SEGMENTS` | `business_segments.js` | `fetch_business_segments.py` | `business_structure` / `buysell` / `panels_fund` / `research2` / `section_explain` / `sotp`（**6 处**） | 6 个模块各自 `BUSINESS_SEGMENTS[sym]` 取数、各自判空、各自排序 |
| `QUARTERLY_FINANCIALS` | `js/quarterly_financials.js` | `fetch_financials.py` / `fetch_hk_financials.py` | `business_structure` / `panels_fund` / `report_notes` | 两种形态（`{meta,bySymbol}` 与直挂数组）各模块各自兼容 |
| `RESEARCH_REPORTS` | `js/research_reports.js` | `fetch_research_reports.py` | `business_structure` / `panels_fund` / `research_track` | 547 份研报，消费方只取 1 份（见 3.3） |
| `NEWS_COUNT` | `js/news_count.js` | `fetch_news_count.py` | **仅 `panels_sent`** | 新闻完全未参与任何叙事合成 |
| `ROE_HISTORY` | `js/roe_history.js` | `fetch_roe_history.py` | **仅 `pe_history`** | 真实 ROE 被闲置，别处用代理值（见 3.4） |
| `PE_HISTORY` | `js/pe_history.js` | — | `pe_history` | 自产自销 |
| `MARGIN_DATA` / `MARKET_MARGIN_DATA` | `js/margin_data.js` / `js/market_margin_data.js` | `fetch_margin.py` / `fetch_market_margin.py` | `panels_tech` / `observe` | 与基本面数据无交叉 |
| `HOLDERS_DATA` | `holders_data.js` | — | `holders` | 自产自销 |
| `LIVE_FINANCIALS` / `FUNDAMENTAL_LIVE` | `js/live_financials.js` / `js/fundamental_live.js` | — | `panels_fund` | 与 `QUARTERLY_FINANCIALS` 口径未统一 |
| `MACRO_DATA` / `policy_data` / `opinion_data` / `heat_data` / `social_data` / `buffett_data` / `celebrity_data` / `industry_data` / `management_speech_data` | 各自根目录文件 | 各自 | `macro` / `policy` / `panels_sent` / `buffett` / `celebrity` / `research2` 等 | 一源一模块，无横向复用 |

**结构性结论**：数据源与消费模块基本是 **1:1 或 1:N 的直连**，缺少任何一层"个股整体视图"。没有任何位置可以回答"这只股票我们一共掌握哪些事实、哪些缺失"。

### 3.2 载入顺序的隐藏约束（重要，直接决定架构选型）

`prototype.html` 的脚本分两个区：

```
第 7-29 行   ：约 20 个根目录数据文件（real_data / business_segments / ... / holders_data）
第 50-91 行  ：业务脚本 —— 但其中混入了 6 个数据文件：
   59  js/quarterly_financials.js   (数据)
   62  js/news_count.js             (数据)
   63  js/margin_data.js            (数据)
   64  js/market_margin_data.js     (数据)
   75  js/business_structure.js     (消费方) ← 注意位置
   76  js/roe_history.js            (数据)   ← 在消费方之后
   77  js/pe_history.js             (数据)
   85  js/research_reports.js       (数据)   ← 在消费方之后 10 行
```

**发现 A（当前无 bug，但是硬约束）**：`js/business_structure.js`（第 75 行）消费的 `RESEARCH_REPORTS` 定义在第 85 行、`ROE_HISTORY` 定义在第 76 行。当前不出错，**只是因为所有取数都发生在 render 时（用户点开个股）而非脚本加载时**。

> ⚠️ **架构推论**：新增的 L0 组装层**必须惰性构建（首次调用时组装 + 缓存），绝不能在脚本加载时立即执行组装**。否则一定读不到后加载的数据源。这是本方案最关键的实现约束。

**发现 B（限制注册表写法）**：数据文件几乎全部使用 `const XXX = {...}` 顶层声明。经典脚本中的顶层 `const` 进入**全局词法环境**，**不会挂到 `window` 上**：

| 声明方式 | 文件 | `window.X` 可读？ | 动态查找可行？ |
|---|---|---|---|
| `const REAL_STOCK_DATA` | `real_data.js` | ❌ | ❌ |
| `const BUSINESS_SEGMENTS` | `business_segments.js` | ❌ | ❌ |
| `const QUARTERLY_FINANCIALS` | `js/quarterly_financials.js` | ❌ | ❌ |
| `const RESEARCH_REPORTS` | `js/research_reports.js` | ❌ | ❌ |
| `const NEWS_COUNT` / `ROE_HISTORY` / `MARGIN_DATA` | 各自 | ❌ | ❌ |
| `window.MACRO_DATA` | `macro_data.js` | ✅ | ✅ |

> ⚠️ **架构推论**：数据源注册表**不能**写成 `window[name]` 或 `SOURCES.map(n => window[n])` 的动态查找，**必须为每个源写一个显式 `typeof X === 'undefined'` 探针函数**。现有 `bsgGetSegments` / `pe_history.js:213` 已是正确范式，L0 层应沿用并收口。

### 3.3 反例一（首要试点目标）：`js/business_structure.js` → `bsgRenderDriver`

**位置**：`js/business_structure.js:270-298`

**行为**：
```js
const rep = bsgLatestReport(symbol);   // ← 只取排序后的 reports[0]
const text = bsgDriverText(rep);       // ← 该单份研报 coreView 或 rawText 首段，截 200 字
const risks = rep.riskPoints;          // ← 该单份研报的风险点
```

**实测数据（002594.SZ 比亚迪）**：

| 指标 | 现状 |
|---|---|
| 该股研报总数 | **12 份** |
| 实际使用 | **1 份（reports[0]，华泰 2026-01-09）** |
| 研报利用率 | **8%（1/12）** |
| 展示的风险点 | 仅 2 条：`地缘政治冲突风险`、`行业竞争加剧风险` |
| 被丢弃的风险信息 | 其余 6 份含 riskPoints 的研报（高盛 ×2、华泰 ×4）全部丢弃 |

**全库统计（65 只个股 / 547 份研报）**：

| 字段 | 覆盖 | 占比 | 说明 |
|---|---|---|---|
| 研报总数 | 547 | — | 平均 8.4 份/股，最多 17 份，最少 0 份 |
| `source.rawText` 非空 | 547 | **100%** | 原文全都在，是最可靠的合成素材 |
| `coreView` 非空 | 370 | 67.6% | 约 1/3 缺失 → 现状会回退到 rawText 首段 |
| `riskPoints` 非空 | 177 | **32.4%** | **约 2/3 研报没有 riskPoints** |

> 💥 **关键推论**：`riskPoints` 覆盖率仅 32.4%，意味着现状"只取 reports[0].riskPoints"有约 **2/3 概率整个风险块静默消失**——用户看到的不是"这只股没风险"，而是"我们恰好抽中了一份没解析出风险的研报"。这正是"单点硬抽 + 静默降级"叠加造成的**信息误导**，也是必须优先修的原因。

### 3.4 反例二：`js/research2.js` → `r2BizNarrative`（商业模式 & 护城河）

**位置**：`js/research2.js:218-291`

三重问题：

| 问题 | 证据 | 影响 |
|---|---|---|
| **叙事完全不看研报/新闻** | 全函数仅用 `s.annual_financials`、`s.pe_ttm`、`s.pb`、`seg` | 547 份研报的定性分析 0 参与；「关键风险」是**阈值硬编码**产出（`topRatio>=0.7` → "业务集中"），与机构真实风险判断脱节 |
| **口径分歧（重复推导）** | `research2.js:229` `var roe = s.pb / s.pe_ttm * 100`<br>`intrinsic.js:22` `const roe = s.pb / s.pe_ttm * 100  // approximate ROE` | 两处各自推导**代理 ROE**，而真实 `ROE_HISTORY`（东财年报口径）就在库里，却只被 `pe_history.js` 使用 → **同一页面可能出现两个不同的 ROE** |
| **兜底句伪装成结论** | `risks.push('未见显著结构性风险（基于当前分部与盈利结构）')` | 数据不足时输出了**肯定性结论**，违反 2.4「禁止无源结论」 |

### 3.5 反例三：`js/research2.js` → `r2Consensus`（盈利一致预期）

**位置**：`js/research2.js:321-372`

```js
var fwdYears = ['2026E', '2027E', '2028E'];       // 硬编码前瞻列
return '<td class="r2-td-pending">待接入</td>';    // 永远"待接入"
```

而 `RESEARCH_REPORTS.bySymbol[sym].consensus` **实际已有数据**：
```json
"consensus": { "targetPrice": {"value":126.38,"confidence":"high"},
               "upside": {"value":0.3381,"confidence":"high"},
               "lastUpdated": "2026-08-05" }
```
**症状**：手里有数据，UI 却显示"待接入"——典型的**源与消费方失联**。

### 3.6 痛点归纳

#### 痛点 A：重复取数与重复推导

| 重复项 | 分散位置 | 应收敛为 |
|---|---|---|
| 分部数据取数 + 判空 + 按 income 排序 | 6 个模块各写一遍 | `hxFacts().segments` |
| 季度列表两种形态兼容 | `business_structure` / `panels_fund` / `report_notes` | `hxFacts().quarters` |
| 研报排序（按 `source.publishTime` 降序） | `business_structure:116` / `research_track` | `hxFacts().reports` |
| 营收同比取"最近非空季" | `business_structure:100` / `panels_fund:256` | `trendOf('revenue')` |
| ROE 推导 | `research2:229` / `intrinsic:22`（代理） vs `ROE_HISTORY`（真实） | `derive('roe')` 单一口径 |

#### 痛点 B：静默降级（各显各的空态）

各模块内 `暂无 / 待接入 / 未覆盖 / 缺失` 文案实测计数：

| 模块 | 空态文案数 |
|---|---|
| `js/panels_fund.js` | 34 |
| `js/research2.js` | 29 |
| `js/panels_sent.js` | 16 |
| `js/research_track.js` | 14 |
| `js/business_structure.js` | 4 |
| **合计（抽样 6 文件）** | **~97 处** |

97 处**各自措辞、各自阈值、各自判定**的降级路径 —— 用户无法区分"这只股没数据"与"这个模块恰好没取到"。这正是方向 4 要解决的。

#### 痛点 C：来源标注"有形无实"

现状**已有** ~28 处 `数据来源：...` 文案（`panels_fund` 12 处、`panels_sent` 4 处、`macro`/`macro_growth`/`observe`/`panels_tech` 等）。但它们是：

```js
// panels_fund.js:290 —— 硬编码散文，标注的是「数据集」不是「这条事实」
'<div class="src-note">数据来源：<b>新浪单季利润表 + 官方披露（CNInfo/HKEX）</b> · 同比=同季上一年；'
```

| 维度 | 现状 | 目标 |
|---|---|---|
| 粒度 | 整个面板一条脚注 | **每条事实 / 每条结论**一个来源 |
| 形态 | 硬编码字符串常量 | **数据绑定**的 `source` 对象 |
| 可回溯 | 只说"来自新浪"，无日期无出处 | 类型 + 出处 + 日期 + URL + 置信度 |
| 派生结论 | 无来源 | `basedOn: [...]` 多源可回溯 |

> **结论**：不是"从 0 加来源标注"，而是**把 28 处散文脚注升级为数据绑定的 provenance**，这降低了方向 5 的心理成本，但要求 L0 层必须携源。

---

## 4. 五条调整方向（问题 / 目标形态 / 对现有代码的影响）

### 方向 1：处理次序纪律化

| 项 | 内容 |
|---|---|
| **问题** | 模块想到哪写到哪：`bsgRenderDriver` 先出叙事文字，却从未校验研报完整性；`r2BizNarrative` 直接产出"护城河推断"，跳过了展示与派生两步 |
| **目标形态** | 每个渲染函数按固定四步骨架书写，次序不可颠倒：<br>① `hxFacts(sym).completeness` 校验 → ② 原样展示（表格/数值 + 来源）→ ③ 派生指标（`trendOf` 等）→ ④ 整体分析出文字（`summarize*`）<br>任何一步数据不足，**后续步骤降级但前序步骤照常展示** |
| **对现有代码的影响** | 不强制重写全部模块。**新功能必须遵循；存量模块在改动时顺带对齐**。提供 `hxStageGuard()` 骨架助手降低执行成本 |
| **验收** | Code Review 检查清单：渲染函数内是否出现"先叙事后校验"；是否存在裸读全局数据对象 |

### 方向 2：叙事功能改「综合提取」

| 项 | 内容 |
|---|---|
| **问题** | `bsgRenderDriver` 取 `reports[0]` 单点硬抽（利用率 8%）；`r2BizNarrative` 用阈值编故事；`r2Consensus` 有数据不用 |
| **目标形态** | 叙事 = **多份研报 riskPoints/coreView + 财报趋势信号 + 新闻情绪** 三路合并 → 归一化 → 去重 → 按「被提及次数 × 时效」排序 → 输出带 provenance 的结论列表 |
| **对现有代码的影响** | `bsgRenderDriver`（试点）、`r2BizNarrative`「关键风险」行、`r2Consensus` 前瞻列、`research_track` 观点汇总；均改为**调用 L3 助手**，自身只负责渲染 |
| **风险** | `riskPoints` 覆盖率仅 32.4% 且含噪声（见 9.3），归一化规则必须先行验证 |

### 方向 3：共享分析助手替代各模块重复推导

| 项 | 内容 |
|---|---|
| **问题** | 5 类推导散落多处（痛点 A），ROE 甚至出现两套口径 |
| **目标形态** | 新增 `js/analysis.js`，公开一组纯函数：`hxTrendOf` / `hxSynthesizeRisks` / `hxSummarizeDrivers` / `hxNewsSentiment` / `hxDerive`。**输入为 `hxFacts(sym)`，输出一律带 provenance**，无副作用、不碰 DOM |
| **对现有代码的影响** | 存量模块**逐步**把内联推导替换为调用；不做一次性大改。ROE 口径统一到 `ROE_HISTORY` 优先、代理值兜底且标 `confidence:'low'` |
| **约束** | `analysis.js` 只依赖 `data_holistic.js`，**不得直接读任何全局数据对象**（架构护栏） |

### 方向 4：数据不完整明示「待补充」

| 项 | 内容 |
|---|---|
| **问题** | ~97 处各自措辞的静默降级；`r2BizNarrative` 甚至在数据不足时输出肯定性结论 |
| **目标形态** | L0 统一产出 `completeness = { level, score, missing[], present[] }`；<br>UI 统一由 `hxRenderGap()` 渲染一致的「数据待补充」提示，**明确列出缺哪几类源**（如"缺：研报、分部业务"）；<br>整体级提示优先于模块级空态 |
| **对现有代码的影响** | 存量 97 处空态**不强制立即清理**；改造过的模块换用统一组件。`r2BizNarrative` 的"未见显著结构性风险"兜底句必须删除（违反 2.4） |
| **注意** | 「待补充」≠「无数据就不展示」。已有的部分仍要原样展示（方向 1 第②步），只是补一条整体提示 |

### 方向 5：来源标注规范（用户新增硬要求）

| 项 | 内容 |
|---|---|
| **问题** | 28 处来源标注是硬编码散文，标注数据集而非事实；派生结论完全无源 |
| **目标形态** | 统一 provenance 信封（见 5.3）贯穿 L0→L3；L1 展示层用 `hxProvTag()` / `hxProvTags()` 渲染；派生结论用 `basedOn[]` 记录全部依赖源 |
| **对现有代码的影响** | 新增 `js/provenance_ui.js` + 一小段 CSS；改造模块把散文脚注替换为数据绑定标签。**存量脚注可保留过渡**，避免一次性 28 处大改 |
| **UI 密度控制** | 见 10.3——默认 chip 折叠（`华泰 等3家 ▾`），hover/点击展开全部来源，避免每行拖一条长尾巴 |

---

## 5. 目标架构草图

### 5.1 分层总览

```mermaid
graph TD
    subgraph SRC["数据源层（只读 · 不改动 · fetch_*.py 产出）"]
        D1["REAL_STOCK_DATA"]
        D2["BUSINESS_SEGMENTS"]
        D3["QUARTERLY_FINANCIALS"]
        D4["RESEARCH_REPORTS<br/>547份"]
        D5["NEWS_COUNT"]
        D6["ROE_HISTORY / PE_HISTORY<br/>MARGIN_DATA / HOLDERS_DATA ..."]
        D7["用户自填<br/>report_notes / notes"]
    end

    subgraph L0["L0 数据组装与完整性 —— js/data_holistic.js"]
        A1["显式 typeof 探针<br/>(不可用 window[] 动态查找)"]
        A2["归一化 + 排序 + 形态兼容"]
        A3["包裹 provenance 信封"]
        A4["completeness 完整性评估"]
        A5["hxFacts(symbol) 惰性构建 + 缓存"]
    end

    subgraph L2["L2 派生指标 —— js/analysis.js"]
        C1["hxTrendOf(facts,'revenue')"]
        C2["hxDerive(facts,'roe') 单一口径"]
        C3["hxNewsSentiment(facts)"]
    end

    subgraph L3["L3 整体分析 / 叙事 —— js/analysis.js"]
        E1["hxSynthesizeRisks(facts)<br/>多研报归一去重排序"]
        E2["hxSummarizeDrivers(facts)<br/>财报趋势+研报+新闻"]
    end

    subgraph L1["L1 展示层 —— 各业务模块 + js/provenance_ui.js"]
        B1["hxProvTag / hxProvTags<br/>来源标签渲染"]
        B2["hxRenderGap 统一待补充"]
        B3["business_structure / panels_fund<br/>research2 / panels_sent ..."]
    end

    SRC --> L0
    L0 --> L2
    L0 --> L1
    L2 --> L3
    L0 --> L3
    L2 --> L1
    L3 --> L1

    style L0 fill:#e8f4ff,stroke:#3b82f6
    style L2 fill:#fff4e6,stroke:#f59e0b
    style L3 fill:#f3e8ff,stroke:#a855f7
    style L1 fill:#e8ffe8,stroke:#22c55e
```

**分层职责与护栏**：

| 层 | 文件 | 职责 | 硬护栏 |
|---|---|---|---|
| L0 | `js/data_holistic.js` | 取数、归一、判完整性、**贴来源** | 不产生任何判断性文字；不碰 DOM |
| L2 | `js/analysis.js` | 数值派生（趋势 / 比率） | **不得直接读全局数据对象**，只吃 `hxFacts()` |
| L3 | `js/analysis.js` | 多源合成结论文字 | 每条结论必须带 `basedOn[]`，否则不得输出 |
| L1 | 各业务模块 + `js/provenance_ui.js` | 渲染 + 转义 + 来源标签 | 不做取数、不做推导 |

> **次序即分层**：方向 1 的四步（完整性→展示→派生→叙事）与 L0→L1→L2→L3 一一对应。次序纪律因此**由架构保证**，而非仅靠约定。

### 5.2 惰性构建（呼应 3.2 发现 A）

```js
// 契约示意，非实现
var HX_CACHE = {};                       // symbol -> facts
function hxFacts(symbol) {               // 首次调用时才组装
  if (HX_CACHE[symbol]) return HX_CACHE[symbol];
  // ... 此刻所有数据文件（含第 85 行的 RESEARCH_REPORTS）均已加载完毕
  return (HX_CACHE[symbol] = hxBuildFacts(symbol));
}
function hxInvalidate(symbol) { /* 行情刷新 / 用户笔记变更后清缓存 */ }
```

- **绝不**在 `data_holistic.js` 顶层执行组装。
- `<script src="js/data_holistic.js">` 的插入位置因此**不敏感**，但仍建议放在所有数据文件之后（第 86 行 `research_track.js` 之后）以求语义清晰。

### 5.3 Provenance 数据结构（方向 5 核心）

#### 单条事实信封

```js
// hxFact(value, source) 产出
{
  value: 8039.65,
  source: {
    type: 'financial_report',   // financial_report | research | news | market | derived | user
    ref:  '2025年报',            // 人类可读出处
    date: '2025-12-31',
    url:  null,
    confidence: 'high'          // high | medium | low
  }
}
```

#### 派生 / 叙事结论信封（多源可回溯）

```js
// hxConclusion(text, basedOn) 产出
{
  text: '海外市场开拓进展慢于预期',
  kind: 'risk',                 // risk | growth | financial | sentiment
  weight: 2,                    // 被提及次数，用于排序
  basedOn: [                    // ★ 必填，空数组则禁止展示（见 2.4）
    { type:'research', ref:'高盛 2026-03-02 研报', date:'2026-03-02', url:'gu.qq.com', confidence:'high' },
    { type:'research', ref:'高盛 2026-04-02 研报', date:'2026-04-02', url:'gu.qq.com', confidence:'high' }
  ]
}
```

#### 六种来源类型

| `type` | 含义 | `ref` 示例 | 典型来源 |
|---|---|---|---|
| `financial_report` | 官方财报 | `2025年报` / `26Q1季报` | `QUARTERLY_FINANCIALS`、`BUSINESS_SEGMENTS` |
| `research` | 机构研报 | `华泰 2026-04-28 研报` | `RESEARCH_REPORTS` |
| `news` | 新闻 | `财中社 2026-08-04` | `NEWS_COUNT.items` |
| `market` | 行情/市场数据 | `行情快照 2026-08-05` | `REAL_STOCK_DATA`、`MARGIN_DATA` |
| `derived` | 本地推导 | `本地计算（基于近8季营收）` | `analysis.js` 产出 |
| `user` | 用户自填 | `我的笔记 2026-07-30` | `report_notes` / `notes` |

#### provenance 如何贯穿各层

```mermaid
sequenceDiagram
    participant UI as L1 renderBusinessStructure
    participant L0 as L0 hxFacts
    participant L3 as L3 hxSynthesizeRisks
    participant P as L1 hxProvTags

    UI->>L0: hxFacts('002594.SZ')
    Note over L0: 取数时即贴 source<br/>{value, source:{type,ref,date}}
    L0-->>UI: facts（每条事实自带 source）

    UI->>UI: ① completeness 校验
    UI->>P: ② 展示数值 + hxProvTag(fact.source)
    P-->>UI: 「来源：2025年报」

    UI->>L3: ④ hxSynthesizeRisks(facts)
    Note over L3: 合并多研报 riskPoints<br/>每条结论累积 basedOn[]
    L3-->>UI: [{text, weight, basedOn:[s1,s2]}]
    UI->>P: hxProvTags(conclusion.basedOn)
    P-->>UI: 「高盛 等2份 ▾」
```

**关键点**：provenance 在 **L0 取数瞬间就贴上**，而不是在 L1 渲染时反查。L2/L3 的职责是**搬运并累积** `basedOn`，L1 只负责把它画出来。这样任何一条 UI 文字都能无损回溯到原始出处。

---

## 6. 文件清单与改动点

### 6.1 新增文件（3 个 JS + 1 段 CSS）

| 文件 | 层 | 说明 | `<script>` 插入位置 |
|---|---|---|---|
| `js/data_holistic.js` | L0 | 事实包组装 + 完整性 + provenance 贴源 | `prototype.html` 第 86 行 `research_track.js` **之后** |
| `js/analysis.js` | L2+L3 | 共享派生 + 叙事合成助手 | `data_holistic.js` 之后 |
| `js/provenance_ui.js` | L1 | 来源标签 / 待补充面板 渲染助手 | `analysis.js` 之后 |
| `app-theme.css`（追加） | L1 | `.hx-prov-*` / `.hx-gap-*` 样式 | 文件末尾追加 |

> 三个新文件均插在业务模块**之后**——因为惰性构建（5.2），加载顺序对正确性不敏感，此处仅取语义清晰。

#### `js/data_holistic.js` 函数清单（契约，非实现）

| 函数 | 签名 | 职责 |
|---|---|---|
| `hxFact` | `(value, source) -> {value, source}` | 包裹单条事实信封 |
| `hxSrc` | `(type, ref, date, url, confidence) -> source` | 构造 source 对象 |
| `hxProbe*` | `hxProbeSegments(sym)` / `hxProbeQuarters(sym)` / `hxProbeReports(sym)` / `hxProbeNews(sym)` / `hxProbeRoe(sym)` / `hxProbeBase(sym)` | **显式 `typeof` 探针**（呼应 3.2 发现 B），每源一个，缺失返回 `null` |
| `hxBuildFacts` | `(symbol) -> facts` | 调各探针 → 归一 → 排序 → 贴源 → 评完整性 |
| `hxFacts` | `(symbol) -> facts` | 惰性构建 + 缓存（对外唯一入口） |
| `hxInvalidate` | `(symbol?)` | 清缓存（行情刷新 / 笔记变更后调用） |
| `hxCompleteness` | `(facts) -> {level, score, missing[], present[]}` | 完整性评估 |
| `hxHas` | `(facts, key) -> boolean` | 便捷判断 |
| `hxStageGuard` | `(facts, requiredSources) -> {ok, missing, missingLabels, present}` | 阶段守卫（方向1 四步骨架第①步）：校验渲染所需源是否齐备，**不返回 HTML**（判定逻辑在 L0，见 `js/data_holistic.js:529`） |
| `hxTrendPointsOf` | `(report) -> points[]` | 由研报原文抽取趋势点序列（**L0 取数层产出**，供 L3 叙事 / 图表消费；**不在 `analysis.js`**） |

**`facts` 对象形状（契约示意）**：

```js
{
  symbol: '002594.SZ', name: '比亚迪',
  completeness: { level:'partial', score:0.75,
                  missing:['roe','holders'], present:['base','segments','quarters','reports','news'] },
  base:     { /* 行情/估值，逐字段 hxFact 包裹 */ },
  segments: { reportDate:'2025-12-31', items:[ hxFact({name,income,ratio,margin}, src) ] },
  quarters: [ hxFact({period,label,revenue_yi,yoy_revenue,...}, src) ],   // 已按 report_date 降序
  reports:  [ hxFact({institution,period,rating,riskPoints,coreView,rawText}, src) ], // 已按 publishTime 降序
  news:     { counts:{d7,d30,d90,d365}, trend:'up', items:[ hxFact({title,url,time,source}, src) ] },
  roe:      [ hxFact({year, roe}, src) ],
  user:     { reportNotes:[...], notes:[...] }
}
```

#### `js/analysis.js` 函数清单（契约，非实现）

| 层 | 函数 | 签名 | 职责 |
|---|---|---|---|
| L2 | `hxTrendOf` | `(facts, metric, opts) -> {direction, latest, streak, span, basedOn[]}` | 通用趋势：`direction ∈ up/down/flat/volatile` |
| L2 | `hxDerive` | `(facts, key) -> hxFact` | 单一口径派生（`roe` 优先 `ROE_HISTORY`，代理值标 `confidence:'low'`） |
| L2 | `hxNewsSentiment` | `(facts) -> {level, trend, basedOn[]}` | **仅基于报道量趋势**（见 10.2 限制） |
| L3 | `hxNormalizeRisk` | `(text) -> string` | 归一化：去序号 / 去 markdown 残渣 / 去尾标点 |
| L3 | `hxIsRiskLike` | `(text) -> boolean` | 语义白名单过滤（剔除误解析的公司名） |
| L3 | `hxSynthesizeRisks` | `(facts, opts) -> conclusion[]` | **多研报风险合并 + 去重 + 按 weight 排序** |
| L3 | `hxSummarizeDrivers` | `(facts, opts) -> conclusion[]` | **财报趋势 + 研报观点 + 新闻情绪 三路合成** |

#### `js/provenance_ui.js` 函数清单（契约，非实现）

| 函数 | 签名 | 职责 |
|---|---|---|
| `hxProvTag` | `(source) -> html` | 单来源标签「来源：2025年报」 |
| `hxProvTags` | `(basedOn[], maxVisible) -> html` | 多来源 chip，超出折叠为「等 N 份 ▾」 |
| `hxProvTitle` | `(basedOn[]) -> string` | hover 提示全文（含日期/URL） |
| `hxRenderGap` | `(completeness, needKeys[]) -> html` | 统一「数据待补充」面板，列出缺失源 |
| `hxRenderStageGuard` | `(facts, requiredSources, opts?) -> {ok, missing, missingLabels, html}` | `hxStageGuard`（L0）的渲染封装：把守卫结果画成 HTML，判定逻辑仍在 L0（见 `js/provenance_ui.js:306`） |
| `hxEsc` | `(v) -> string` | 转义（与 `bsgEsc` 同口径，收口复用） |

### 6.2 改造文件（分批，非一次性）

| 批次 | 文件 | 改造点 | 改动量 |
|---|---|---|---|
| **试点** | `js/business_structure.js` | `bsgRenderDriver` 改调 `hxSynthesizeRisks` + `hxSummarizeDrivers`；`bsgGetSegments`/`bsgQuarterList`/`bsgSortedReports` 改调 `hxFacts`；全块加 provenance | 中（~120 行重写，见第 9 节） |
| **试点** | `prototype.html` | 新增 3 行 `<script>` | 极小 |
| **试点** | `app-theme.css` | 追加 `.hx-prov-*` / `.hx-gap-*` | 小 |
| 铺开 1 | `js/research2.js` | `r2BizNarrative` 关键风险行改调 `hxSynthesizeRisks`；删除"未见显著结构性风险"兜底句；ROE 改调 `hxDerive` | 中 |
| 铺开 1 | `js/research2.js` | `r2Consensus` 接入 `RESEARCH_REPORTS.consensus`（经 `hxFacts`），前瞻列去"待接入" | 中 |
| 铺开 2 | `js/research_track.js` | 卖方观点汇总改用统一 reports 视图 + provenance | 中 |
| 铺开 2 | `js/panels_sent.js` | 新闻模块产出 `hxNewsSentiment`，供叙事复用 | 小 |
| 铺开 3 | `js/panels_fund.js` | 季度/分部取数改调 `hxFacts`；12 处散文脚注升级为 provenance | 大（建议最后） |
| 铺开 3 | `js/intrinsic.js` | 代理 ROE 改调 `hxDerive`，统一口径 | 小 |

### 6.3 明确不改动

| 对象 | 原因 |
|---|---|
| 所有 `fetch_*.py` 与其产出的数据文件 | 用户明确要求；且 L0 层的形态兼容已吸收差异 |
| `js/data.js` 的 localStorage 拦截 / user_data.json 同步 | 既有机制可用，不重造轮子；`hxFacts` 的 `user` 分支只读不写 |
| `js/report_notes.js` / `js/notes.js` 的存储键 | `stockinsight_reportnotes` / `stockinsight_notes` 保持不变 |
| 存量 ~97 处空态、~28 处散文脚注 | **不做一次性清理**，随模块改造顺带对齐，避免大范围回归风险 |

---

## 7. 依赖图与实现顺序

```mermaid
graph LR
    T1["T01 地基<br/>data_holistic + analysis<br/>+ provenance_ui + CSS + script标签"]
    T2["T02 试点<br/>business_structure<br/>业务特点与增长驱动"]
    T3["T03 叙事铺开<br/>research2 + research_track<br/>+ panels_sent"]
    T4["T04 次序与空态统一<br/>panels_fund + intrinsic<br/>+ ROE口径收口"]
    T5["T05 规范固化<br/>检查清单 + 文档 + 回归自查"]

    T1 --> T2
    T2 -->|"模式验证通过<br/>★ 门禁"| T3
    T1 --> T4
    T3 --> T5
    T4 --> T5

    style T1 fill:#e8f4ff,stroke:#3b82f6
    style T2 fill:#fff4e6,stroke:#f59e0b,stroke-width:3px
    style T3 fill:#f3e8ff,stroke:#a855f7
    style T4 fill:#e8ffe8,stroke:#22c55e
    style T5 fill:#f5f5f5,stroke:#888
```

**顺序理由**：

1. **T01 必须最先**：L0/L2/L3/UI 助手是一切的前提，且三文件同属"地基"，拆开无意义。
2. **T02 是门禁**：试点先行——用一个真实模块验证「provenance 信封 + 多源合成 + 归一化规则」是否成立。**T02 不通过则不许铺开**（避免错误模式复制到 8 个模块）。
3. **T03 / T04 可并行**：T03 攻叙事（依赖 T02 验证的合成模式），T04 攻取数与口径（只依赖 T01）。
4. **T05 收口**：把验证过的模式写成检查清单，防止回潮。

---

## 8. 任务分解

> 共 **5 个任务**，按实现顺序排列。每个任务覆盖多个相关文件，按层次/功能分组。

### T01 · 地基：整体化数据层 + 共享分析层 + 来源标注渲染层

| 项 | 内容 |
|---|---|
| **优先级** | **P0** |
| **依赖** | 无 |
| **文件** | `js/data_holistic.js`（新增）、`js/analysis.js`（新增）、`js/provenance_ui.js`（新增）、`prototype.html`（+3 行 script）、`app-theme.css`（追加样式） |
| **交付** | ① provenance 信封 `hxFact/hxSrc`；② 6 个 `typeof` 探针 + `hxBuildFacts/hxFacts` 惰性缓存；③ `hxCompleteness`；④ `hxTrendOf/hxDerive/hxNewsSentiment`；⑤ `hxNormalizeRisk/hxIsRiskLike/hxSynthesizeRisks/hxSummarizeDrivers`；⑥ `hxProvTag/hxProvTags/hxRenderGap/hxStageGuard` |
| **验收** | 控制台 `hxFacts('002594.SZ')` 返回完整事实包，`completeness.present` 含 5 类源；`hxSynthesizeRisks` 对 BYD 返回 ≥8 条去重风险且每条 `basedOn.length ≥ 1`；**不改任何现有渲染，页面行为零变化** |
| **风险** | 归一化规则需按 9.3 实测校验；`analysis.js` 不得直接读全局数据对象（架构护栏，Review 检查） |

### T02 · 试点：「业务特点与增长驱动」改综合提取 + 来源标注 ★门禁

| 项 | 内容 |
|---|---|
| **优先级** | **P0** |
| **依赖** | T01 |
| **文件** | `js/business_structure.js`（改造 `bsgRenderDriver` + 取数三函数改接 `hxFacts`）、`app-theme.css`（微调）、`docs/`（试点结论追加） |
| **交付** | 详见**第 9 节完整设计**：多研报风险合并、三路驱动合成、逐条 provenance、四步次序骨架、统一待补充 |
| **验收** | BYD 研报利用率 **8% → 58%（7/12 含风险的研报全部纳入）**；风险条目 2 → **≥8 条带提及次数**；每条结论可见来源标签；`riskPoints` 全空的个股显示「数据待补充（缺：研报风险点）」而非静默消失 |
| **门禁** | 本任务通过评审后方可启动 T03；若归一化/UI 密度不达预期，在此任务内迭代，**不外扩** |

### T03 · 叙事铺开：研报 / 观点 / 情绪类模块接入综合提取

| 项 | 内容 |
|---|---|
| **优先级** | **P1** |
| **依赖** | T02（门禁通过） |
| **文件** | `js/research2.js`（`r2BizNarrative` 关键风险 + `r2Consensus` 前瞻列 + `r2BizModel` / `r2IndustryTrend` 来源标注）、`js/research_track.js`（卖方观点汇总）、`js/panels_sent.js`（新闻情绪产出对外复用） |
| **交付** | ① 删除 `r2BizNarrative` 的"未见显著结构性风险"无源兜底句，改调 `hxSynthesizeRisks`；② `r2Consensus` 接入 `consensus.targetPrice/upside`，有数据不再显示"待接入"；③ 观点汇总按多源合并 + provenance |
| **验收** | 三个模块的判断性文字 100% 带 `basedOn`；无源结论数为 0 |

### T04 · 次序与口径统一：取数收口 + ROE 单一口径 + 空态统一

| 项 | 内容 |
|---|---|
| **优先级** | **P1** |
| **依赖** | T01（可与 T03 并行） |
| **文件** | `js/panels_fund.js`（季度/分部取数改 `hxFacts`，12 处脚注升级）、`js/intrinsic.js`（代理 ROE 改 `hxDerive`）、`js/business_structure.js`（`bsgLatestQuarterWithYoy` 改 `hxTrendOf`，与 T02 同文件需协调） |
| **交付** | ① 消除 ROE 双口径（`research2:229` / `intrinsic:22` 收口）；② 季度列表两形态兼容逻辑从 3 处收敛到 L0；③ 改造模块的空态换用 `hxRenderGap` |
| **验收** | 全站 ROE 单一来源；同一页面不再出现两个 ROE 值；改造模块空态文案统一 |
| **注意** | `panels_fund.js` 体量大（74KB / 34 处空态），建议**只改取数与脚注，不动图表逻辑**，控制回归面 |

### T05 · 规范固化：检查清单 + 文档 + 回归自查

| 项 | 内容 |
|---|---|
| **优先级** | **P2** |
| **依赖** | T03、T04 |
| **文件** | `docs/stockinsight-holistic-data-plan.md`（回填实测结论）、`DEVELOPMENT.md`（追加"四步次序 + 来源标注"开发约定）、`docs/` 新增检查清单 |
| **交付** | ① 新功能开发四步骨架模板；② Code Review 检查清单（无源结论 / 裸读全局 / 静默降级 三项）；③ 已改造 vs 待改造模块台账 |
| **验收** | 新增功能可按模板落地；台账覆盖全部存量模块，标明改造状态 |

### 任务总览

| ID | 任务 | 优先级 | 依赖 | 文件数 | 关键产出 |
|---|---|---|---|---|---|
| T01 | 地基三层 | P0 | — | 5 | `hxFacts` / `analysis` / `provenance_ui` |
| T02 | 试点改造 ★门禁 | P0 | T01 | 3 | 研报利用率 8%→58% |
| T03 | 叙事铺开 | P1 | T02 | 3 | 无源结论清零 |
| T04 | 次序与口径统一 | P1 | T01 | 3 | ROE 口径收口 |
| T05 | 规范固化 | P2 | T03,T04 | 3 | 检查清单 + 台账 |

---

## 9. 试点改造设计（重点）

**目标模块**：`js/business_structure.js` → `bsgRenderDriver`（「业务特点与增长驱动」块）
**选它的理由**：它是最典型的"单点硬抽"（研报利用率 8%）、影响面可控（单块 UI）、三类源齐全（研报/财报/新闻），验证价值最高。

### 9.1 现状行为拆解

```js
// js/business_structure.js:270-298（现状）
function bsgRenderDriver(symbol) {
  const rep = bsgLatestReport(symbol);          // ① 只取 reports[0]
  if (!rep) return '...暂无研报数据';            // ② 静默降级
  const meta = bsgReportMeta(rep);              // ③ 整块一条来源（非逐条）
  const text = bsgDriverText(rep);              // ④ 单份 coreView/rawText 首段，截200字
  const risks = rep.riskPoints;                 // ⑤ 单份风险点（32.4% 概率为空 → 整块消失）
  return head + meta + body + riskHtml;
}
```

### 9.2 目标数据流

```mermaid
graph LR
    F["hxFacts(sym)"]
    R["reports[] 12份"]
    Q["quarters[] 季报"]
    N["news 报道量+标题"]

    S1["hxSynthesizeRisks<br/>归一→过滤→去重→计次→排序"]
    S2["hxTrendOf('revenue')<br/>hxTrendOf('profit')"]
    S3["hxNewsSentiment<br/>报道量趋势"]
    M["hxSummarizeDrivers<br/>三路合并"]
    UI["渲染 + hxProvTags"]

    F --> R --> S1
    F --> Q --> S2
    F --> N --> S3
    S1 --> M
    S2 --> M
    S3 --> M
    M --> UI
    S1 --> UI

    style S1 fill:#f3e8ff,stroke:#a855f7
    style M fill:#f3e8ff,stroke:#a855f7
    style UI fill:#e8ffe8,stroke:#22c55e
```

### 9.3 风险归一化规则（已用真实数据验证）

原始 `riskPoints` 存在三类脏数据（实测样本）：

| 脏数据类型 | 实例 | 处理 |
|---|---|---|
| 序号前缀 | `(1)电动汽车市场竞争加剧` | 正则剥离 `^[（(]?\d+[）)]?[、.]?` 及 `^[①-⑤]` |
| markdown 残渣 | `(3)电池外供销量低于预期。  ##` | 剥离尾部 `[#\s]+$` 与尾标点 |
| **误解析非风险项** | `理想汽车`、`长安汽车`、`产品战略` | **语义白名单过滤**：长度 ≥4 且命中关键词表 |

**关键词白名单（初版）**：`风险 / 不及预期 / 加剧 / 波动 / 下滑 / 放缓 / 政策 / 竞争 / 短缺 / 减值 / 汇率 / 地缘 / 低于 / 慢于 / 承压 / 下降`

**BYD 实测效果**：19 条原始 → 剥离噪声 4 条（`理想汽车`/`产品战略`/`理想汽车`/`长安汽车`）→ 保留 15 条 → 去重后 **12 条**。

### 9.4 综合提取实测结果（002594.SZ 比亚迪）

按上述规则跑真实数据，产出：

| 排序 | 风险结论 | 被提及 | 来源机构 |
|---|---|---|---|
| 1 | 电动汽车市场竞争加剧 | **2×** | 高盛 |
| 2 | 海外市场开拓进展慢于预期 | **2×** | 高盛 |
| 3 | 电池外供销量低于预期 | **2×** | 高盛 |
| 4 | 地缘政治冲突风险 | 1× | 华泰 |
| 5 | 行业竞争加剧风险 | 1× | 华泰 |
| 6 | 全球贸易政策风险 | 1× | 华泰 |
| 7 | 消费需求不及预期，供应链短缺 | 1× | 华泰 |
| 8 | 出海销量不及预期，新车销量不及预期 | 1× | 华泰 |
| 9 | 新能源汽车渗透率不及预期 | 1× | 华泰 |
| 10 | 新品发布不及预期 | 1× | 华泰 |
| 11 | 汽车行业竞争加剧 | 1× | 华泰 |
| 12 | 行业竞争加剧 | 1× | 华泰 |

> ⚠️ **实测暴露的新问题（须在 T02 内解决）**：第 1/5/11/12 条语义高度重叠（"电动汽车市场竞争加剧" / "行业竞争加剧风险" / "汽车行业竞争加剧" / "行业竞争加剧"）。**精确去重不够，需加近似去重**：
> - **包含式合并**：短串被长串包含则合并（`行业竞争加剧` ⊂ `汽车行业竞争加剧`），保留较长者为展示文本，`weight` 累加、`basedOn` 合并。
> - 预期效果：12 条 → **约 8-9 条**，"竞争加剧"类合并后 `weight` 升至 **5×**，自然排到首位——**这恰恰是"整体分析"应有的效果：被最多机构反复提及的风险浮到最上面**。
> - 中文分词/同义词归并**不在本期范围**（见 10.1），仅做包含式 + 精确去重。

### 9.5 「增长驱动」三路合成设计

| 来源路 | 取数 | 产出结论示例 | provenance |
|---|---|---|---|
| **财报趋势** | `hxTrendOf(facts,'revenue')` 近 8 季 `yoy_revenue` | 「营收增速连续 2 季回落（26Q1 −11.8%，25Q4 +3.5%）」 | `{type:'financial_report', ref:'26Q1季报', date:'2026-03-31'}` |
| **研报观点** | 全部 `coreView.text` / `rawText` 首段（覆盖率 67.6%/100%） | 「技术落地、出海加速兑现，2026 年蓄势待发」 | `{type:'research', ref:'华泰 2026-01-09 研报', url:'gu.qq.com'}` |
| **新闻情绪** | `NEWS_COUNT.counts` + `trend` | 「近 7 日报道量 17 条，30 日 51 条，关注度上行」 | `{type:'news', ref:'EastMoney 报道量', date:'2026-08-05', confidence:'low'}` |

> **新闻路的诚实边界**：`NEWS_COUNT` **无情绪极性字段**（实测全库 items 仅 `title/url/time/source` 四字段，文件头亦自述"仅聚合量，不区分正负面"）。因此本期新闻路**只输出"关注度趋势"，不输出"利好/利空"**，且 `confidence:'low'`。详见 10.2。

### 9.6 改造后的四步骨架（呼应方向 1）

```js
// 契约示意，非实现
function bsgRenderDriver(symbol) {
  const facts = hxFacts(symbol);

  // ① 完整性校验
  const guard = hxStageGuard(facts, ['reports', 'quarters']);
  // guard.ok === false 时展示 hxRenderGap 输出，但不 return —— 已有部分仍需展示

  // ② 原样展示（研报列表概览：N 份 / 机构分布 / 最近日期，每项带来源）
  // ③ 派生指标（hxTrendOf 营收/利润趋势）
  // ④ 整体分析出文字
  const risks   = hxSynthesizeRisks(facts, { window: '12m', minWeight: 1 });
  const drivers = hxSummarizeDrivers(facts);

  // 渲染：每条结论后跟 hxProvTags(item.basedOn)
}
```

### 9.7 改造前后对比

| 维度 | 改造前 | 改造后 |
|---|---|---|
| **研报利用率（BYD）** | 1/12 = **8%** | 含风险的 7/12 = **58%**；含观点的 12/12 = **100%** |
| **风险条目数** | 2 条 | **≥8 条**（近似去重后），带被提及次数 |
| **风险排序** | 无（原样输出单份） | **按被提及次数 × 时效**排序，共识风险置顶 |
| **风险块消失概率** | **~2/3**（riskPoints 覆盖率仅 32.4%） | 接近 0（12 份中只要 1 份有即可）；全空时显式「待补充」 |
| **增长驱动来源** | 单份研报首段（截 200 字） | **财报趋势 + 多研报观点 + 新闻关注度** 三路 |
| **来源标注粒度** | 整块一行「来源研报：华泰 · 26Q1 · 2026-01-09」 | **每条结论**一组 chip「高盛 等2份 ▾」，hover 见日期/URL |
| **数据缺失表现** | 静默消失（`暂无研报数据`） | 统一「数据待补充（缺：研报风险点）」，明示缺什么 |
| **无源结论** | 存在（首段可能是无关文字） | **0**（`basedOn` 为空则不输出） |
| **处理次序** | 直接出文字 | 完整性 → 展示 → 派生 → 叙事 |

### 9.8 UI 渲染示意（结构，非最终视觉）

```
业务特点与增长驱动                      [数据完整性：部分 · 缺 ROE]

增长驱动
  • 技术落地、出海加速兑现，2026年蓄势待发     [华泰 2026-01-09 ▾]
  • 营收增速连续2季回落（26Q1 −11.8%）        [26Q1季报 ▾]
  • 近7日报道量17条，关注度上行               [EastMoney ▾ 低置信]

关注风险 / 特点（按机构提及频次排序）
  • 行业竞争加剧          5×   [高盛/华泰 等5份 ▾]
  • 海外市场开拓慢于预期   2×   [高盛 等2份 ▾]
  • 电池外供销量低于预期   2×   [高盛 等2份 ▾]
  • 地缘政治冲突风险      1×   [华泰 ▾]
  ...                          [展开全部 12 条]
```

---

## 10. 待明确事项 / 风险

### 10.1 研报原文结构化程度（**最高风险**）

| 项 | 现状实测 | 影响 | 建议 |
|---|---|---|---|
| `rawText` 覆盖 | 100%（547/547） | 素材充足 | ✅ 可靠基础 |
| `coreView` 覆盖 | 67.6%（370/547） | 1/3 需回退 rawText 首段 | 可接受 |
| `riskPoints` 覆盖 | **32.4%（177/547）** | 单点抽取必失效；合成后大幅缓解 | ✅ 合成是正解 |
| `riskPoints` 纯净度 | 含误解析（`理想汽车`/`长安汽车`） | 需白名单过滤 | 9.3 已给规则 |
| **能否自动抽"趋势分析"** | ✅ **已授权抽取** | 用户特别提到"财报和研报里有很多问题分析/趋势分析" | 见下方授权说明 |

> ✅ **已授权（用户 2026-08-05）**：允许在 `fetch_research_reports.py` 侧（Python，可用 LLM/规则）**预抽取研报原文的趋势分析为结构化字段**（如 `report.trendPoints`），前端 `hxSummarizeDrivers` 在 `trendPoints` 存在时作为第三路补充来源消费；`hxTrendOf` 仍优先财报数值派生。
> ⚠️ **实施约束（门禁步骤）**：`fetch_research_reports.py` 及其生成的 `research_reports.js` 当前存在并发在途变更（107 行 / 20k+ 行 diff），**本回合不改动 Python 也不再生数据文件**，避免覆盖他人工作。前端先以"优雅降级"方式消费 `report.trendPoints`（无则回退 `coreView`/`rawText`），待在途变更落库后再单列步骤做 Python 抽取 + 再生。

### 10.2 新闻数据粒度（**明确限制**）

| 项 | 实测 |
|---|---|
| 字段 | 全库 items 仅 `{title, url, time, source}` |
| 极性 | **无**（文件头自述"仅聚合量，不区分正负面"） |
| 量 | 平均 29.4 条/股（最少 6，最多 30） |
| 聚合值 | `counts.d7/d30/d90/d365` + `trend: up/down/flat` |

> ✅ **已授权（用户 2026-08-05）**：允许在 `fetch_news_count.py` 侧为每条新闻**补极性字段**（如 `item.polarity ∈ {pos,neu,neg}`）。前端 `hxNewsSentiment` 在 `polarity` 存在时升级为"利好/利空"判定；否则仅输出关注度趋势并标 `confidence:'low'`。
> ⚠️ **实施约束（门禁步骤）**：`fetch_news_count.py` 及其生成的 `news_count.js` 当前存在并发在途变更（10 行 / 10k+ 行 diff），**本回合不改动 Python 也不再生数据文件**。前端先以优雅降级方式消费 `item.polarity`（无则仅关注度），待在途变更落库后单列步骤做 Python 抽取 + 再生。

### 10.3 来源标注 UI 密度（**体验风险**）

| 风险 | 每条结论都挂来源 → 页面被标签淹没，可读性反降 |
|---|---|
| **缓解设计** | ① 默认折叠：`[高盛 等2份 ▾]`，仅显首个来源 + 计数；② 完整来源放 `title` hover；③ 同一区块来源相同则提升为区块级标注，不逐行重复；④ 低置信来源用弱化色 |
| ✅ **已授权（用户 2026-08-05）** | 来源标注**默认全局显示**；提供设置项（开关）可全局隐藏。Provenance 渲染层 `js/provenance_ui.js` 暴露 `hxSetProvEnabled(bool)` 与持久化开关，默认开 |

### 10.4 其它待确认事项

| # | 事项 | 说明 | 建议默认 |
|---|---|---|---|
| 1 | **研报时间窗** | 合成时纳入多久内的研报？全部 12 份还是近 12 个月？ | 近 **12 个月**，超窗降权不剔除 |
| 2 | **近似去重激进度** | 9.4 暴露"竞争加剧"4 条重叠；包含式合并可能误合语义不同项 | 仅**包含式**合并，不做同义词 |
| 3 | **风险展示条数** | 12 条全展开过长 | 默认 **5 条 + 展开全部** |
| 4 | **缓存失效时机** | `hxFacts` 缓存何时清？ | 行情刷新 / 用户笔记写入 / 切换个股时 `hxInvalidate` |
| 5 | **`completeness` 阈值** | `full/partial/empty` 如何界定？ | 按源类数占比：≥0.8 full，>0 partial，=0 empty；**阈值需评审** |
| 6 | **用户自填参与叙事？** | `report_notes`/`notes` 是否纳入合成（`type:'user'`）？ | 本期**只读展示不参与合成**，避免主观污染机构观点 |
| 7 | **港股/美股适配** | `QUARTERLY_FINANCIALS` 港股为 best-effort，字段缺失更多 | `completeness` 天然覆盖，无需特判 |
| 8 | **性能** | `research_reports.js` 1.6MB、`news_count.js` 512KB；`hxFacts` 单股组装 | 惰性 + 缓存已足够；如有卡顿再上分片 |

### 10.5 实施风险与对策

| 风险 | 等级 | 对策 |
|---|---|---|
| L0 层在脚本加载时执行组装 → 读不到后加载的数据源 | **高** | 5.2 强制惰性；T01 验收项明确检查 |
| 用 `window['XXX']` 动态查表 → 全部 `undefined`（const 不挂 window） | **高** | 3.2 发现 B 已定性；强制显式 `typeof` 探针 |
| 错误模式在验证前铺开到 8 个模块 | **高** | T02 设为**门禁**，不通过不铺开 |
| `panels_fund.js`（74KB/34 空态）大改引发回归 | 中 | T04 限定"只改取数与脚注，不动图表" |
| 近似去重误合并语义不同的风险 | 中 | 仅包含式合并；保留原文可展开核对 |
| 新闻"情绪"被误读为正负面 | 中 | 措辞限定"关注度"，标低置信 |
| 存量 97 处空态与新统一空态并存，风格不一 | 低 | 接受过渡期；T05 建台账追踪 |

---

## 11. 实施结果回填（T01~T05 实测）

> 本节由工程实施方在各任务完成后回填，数字均来自真实渲染回归，非估算。
> 回填时间：2026-08-05｜回填人：寇豆码（工程师）

### 11.1 任务完成情况总表

| ID | 任务 | 状态 | 提交 | 实际落地文件 | 实测结果 |
|---|---|---|---|---|---|
| T01 | 地基三层 | ✅ 完成 | `f03d200` | 新增 `js/data_holistic.js` / `js/analysis.js` / `js/provenance_ui.js`；`prototype.html` +3 行 script；`app-theme.css` 追加样式 | `hxFacts('002594.SZ')` 返回完整事实包；页面行为零变化 |
| T02 | 试点改造 ★门禁 | ✅ 完成（门禁通过） | `f03d200` | `js/business_structure.js` → `bsgRenderDriver` 四步骨架重写 | 研报利用率 **8% → 58%**；风险条目 **2 → 11 条**（验收要求 ≥8） |
| T03 | 叙事铺开 | ✅ 完成 | `ddf3fea` | `js/research2.js` / `js/research_track.js` / `js/panels_sent.js` | 无源兜底句清零；新增 `r2Consensus` 一致预期摘要块 |
| T04 | 次序与口径统一 | ✅ 完成 | `ddf3fea` | `js/sixgate.js` / `js/intrinsic.js` / `js/panels_fund.js` / `js/business_structure.js` / `js/data_holistic.js` / `js/section_explain.js` | 全站 ROE 收敛为唯一值 **13.24%**（BYD） |
| T05 | 规范固化 | ✅ 完成 | 本次 | `docs/holistic-data-checklist.md`（新建）、`DEVELOPMENT.md`（末尾追加章节）、本文第 11 / 12 节 | 台账覆盖 `js/` 全部 **48** 个文件 |

### 11.2 各任务落地明细

**T01 · 地基三层（`f03d200`）**

| 文件 | 落地内容 |
|---|---|
| `js/data_holistic.js` | `hxFacts(symbol)` 惰性事实包（首次调用才组装，规避加载序）；六类源 `base / quarters / reports / news / segments / roe`（另带 `holders` 原始源、`user` 探针）；`hxCompleteness` / `hxStageGuard` / `hxInvalidate` / `hxTrendPointsOf`（趋势点序列，L0 取数层产出，供 L3 叙事 / 图表消费）；事实信封 `{value, source:{type, ref, date}}` |
| `js/analysis.js` | `hxTrendOf` / `hxDerive` / `hxNewsSentiment` / `hxSynthesizeRisks` / `hxSummarizeDrivers` / `hxConclusion`；**只读 facts，禁止裸读全局** |
| `js/provenance_ui.js` | `hxProvTag` / `hxProvTags` 折叠式来源 chip；`hxRenderGap` 统一空态；`hxIsProvEnabled` / `hxSetProvEnabled`，localStorage 键 `stockinsight_provenance`，**默认开** |

**T02 · 试点门禁（`f03d200`）**
`bsgRenderDriver` 成为四步骨架范本：完整性守卫 → 原样展示 → 派生指标 → 叙事结论 + 逐条 provenance。
实测：研报利用率 **8% → 58%**，风险条目 **2 → 11 条**（超出方案 9.4 预估的 8-9 条，因包含式近似去重后仍保留了低频独立风险）。

**T03 · 叙事铺开（`ddf3fea`）**

| 文件 | 改动 |
|---|---|
| `js/research2.js` | 删除无源兜底文案（含 `if (risks.length === 0) risks.push('未见显著结构性风险…')`）；关键风险改由 `hxSynthesizeRisks` 合成并逐条挂 provenance，全空走 `hxRenderGap`；新增 `r2Consensus` 一致预期摘要块 |
| `js/research_track.js` | 新增 `rtReportSrc(r)`，由单篇研报 `source.broker / publishTime` 构造来源信封 |
| `js/panels_sent.js` | 新闻模块追加 `hxNewsSentiment` 结论块，`confidence: 'low'`（只讲关注度，不做利好利空定性） |

**T04 · 次序与口径统一（`ddf3fea`）**

| 文件 | 改动 |
|---|---|
| `js/sixgate.js` | 新增 `sgRoe(s)`，五处 ROE 收口到 `hxDerive` |
| `js/intrinsic.js` | 新增 `ivRoe` / `ivRoeCaliber` / `ivRoeProvTag`，两处 ROE 收口；**PB-ROE 估值 ¥35.89 → ¥44.60**（口径修正带来的估值变化） |
| `js/panels_fund.js` | 新增 `getQuarterlyRowsBySymbol` / `fundQuarterProvTag` / `fundSegmentsFacts` / `fundGap`；季度与分部取数收口到 `hxFacts`；4 处空态换 `hxRenderGap`；**图表逻辑刻意未动**（按方案 T04「注意」项控制回归面） |
| `js/business_structure.js` | `bsgLatestQuarterWithYoy` 改走 `hxTrendOf` |
| `js/data_holistic.js` | `hxBuildOneQuarter` 的 fact value 追加 `raw` 原始记录 |
| `js/section_explain.js` | 一致预期说明文案与实际接入状态对齐（原文案与 `r2Consensus` 实际能力不符） |

### 11.3 QA 实测数据

> 真实渲染回归，playwright-core 驱动 Edge，脚本 `qa/qa_holistic_t01t02.cjs` / `qa/qa_holistic_t03t04.cjs`。

| 轮次 | 断言总数 | 结果 |
|---|---|---|
| T01 + T02 回归 | 80 | **80/80 全通过** |
| T03 + T04 回归 · Round 1 | 121 | 114/121（7 失败：ROE 双口径 5 处 + note 自相矛盾 2 处） |
| T03 + T04 回归 · Round 2（修复后） | 121 | **121/121 全通过** |

关键收敛指标：**全站 ROE 收敛为唯一值 13.24%（BYD）**，同一页面不再出现两个 ROE 值。

### 11.4 已知副作用（须知悉，非缺陷）

分位样本 `stats.roe` 由 `js/panels.js:242` 的 `computeSampleStats()` 汇总各股 `sixgate.roe` 得到。ROE 口径收口后，**BYD 的 ROE 分位由「高于半数」变为「38 分位」**。

- 该结果与 `r2PeerCompare` 的同业对比一致，**页面自洽**，不是显示错误；
- 根因是 `panels.js` 的分位样本仍走 `x.sixgate.roe` 而非 `hxDerive`，属于口径收口尚未覆盖到的最后一处；
- `js/panels.js` **存在他人在途改动，本回合禁改**，已记入第 12 节台账待办，待在途变更落库后单列步骤处理。

### 11.5 与原方案的偏差说明

| 项 | 方案预期 | 实际 | 说明 |
|---|---|---|---|
| 风险条目数（BYD） | ≥8 条（近似去重后约 8-9） | **11 条** | 包含式合并生效，但低频独立风险保留更多，符合「共识风险置顶」目标 |
| T03 文件数 | 3 个 | 3 个 | 一致 |
| T04 文件数 | 3 个 | **6 个** | 额外触及 `business_structure.js`（`hxTrendOf` 收口）、`data_holistic.js`（`raw` 字段）、`section_explain.js`（文案对齐），均为口径统一的必要连带改动 |
| 研报 `trendPoints` / 新闻 `polarity` | 授权抽取（10.1 / 10.2） | **未实施** | 抓取脚本 `fetch_*.py` 与数据文件仍有并发在途改动，按门禁约束延后；前端已按优雅降级方式预留消费路径 |

---

## 12. 模块改造台账

> 覆盖 `js/` 下全部 **48** 个文件（`ls js/*.js` 实测）。
> 每条改造状态均有可复现的 grep 依据，判定口径见 12.1；开发规范见 [`docs/holistic-data-checklist.md`](./holistic-data-checklist.md)。
> 扫描时间：2026-08-05（`ddf3fea` 之后）。

### 12.1 判定口径（可复现）

| 类型 | 判定依据 |
|---|---|
| **地基** | `js/data_holistic.js` / `js/analysis.js` / `js/provenance_ui.js` 三件套本体 |
| **数据** | 文件内容为抓取脚本 / 构建期生成的数据对象（`const XXX_DATA = {...}`），前端只读 |
| **工具** | 状态、持久化、导航、快捷键、提示等基础设施，不产出投资判断 |
| **渲染/分析** | 产出投资判断性文案 / 研判类展示的业务模块（典型特征：含 `innerHTML` 拼接研判结论，或承载研报·财报·估值·风险展示）；纯前端基础设施即使含 `innerHTML` 也归「工具」 —— **台账重点** |

改造状态（仅对「渲染/分析」与「地基」判定）：

```bash
# 已改造：文件内出现 hxFacts( 调用
grep -l "hxFacts(" js/*.js
# 部分改造：出现 hx 辅助 API 但无 hxFacts(
comm -13 <(grep -l "hxFacts(" js/*.js | sort) \
         <(grep -lE "hxProvTag|hxRenderGap|hxDerive|hxTrendOf" js/*.js | sort)
# 待改造：以上均无，且文件含渲染逻辑
```

> **计数口径（重要）**：本台账所有「`hxXxx × N`」= `grep -c "hxXxx" <file>`（**不带括号**）的命中**行数**（含注释行；一行内多次出现只计 1 行），是静态扫描行数，**不等于去重后的函数调用点数**——真实调用点数（按 `hxXxx(` 计）通常 ≤ 该值（例：`business_structure.js` 的 `hxFacts` 命中 **7 行**，真实调用点仅 **2 个**（`:108` / `:498`））。
> 「N 处空态」= `grep -cE "placeholder-empty|>暂无|无数据|待接入" <file>`（即 B.3-A 口径）；其中 `research2` 的「5 处」= `placeholder-empty`(1) + `>暂无`(4)，口径同此。
> 4 个模块（见各行）的空态数直接采 B.3 脚本输出，口径一致。
> ⚠️ 本台账为 **2026-08-05 扫描快照**；若某文件当前存在他人在途改动（台账已标 ⚠️），其实时 `grep` 计数可能与快照不同，属预期，不视为台账错误。

实测输出：

```
$ grep -l "hxFacts(" js/*.js
js/analysis.js            js/business_structure.js  js/data_holistic.js
js/intrinsic.js           js/panels_fund.js         js/panels_sent.js
js/research_track.js      js/research2.js           js/sixgate.js
→ 9 个文件

$ comm -13 <(grep -l "hxFacts(" js/*.js | sort) \
           <(grep -lE "hxProvTag|hxRenderGap|hxDerive|hxTrendOf" js/*.js | sort)
js/provenance_ui.js
→ 1 个文件
```

> **口径说明**：`grep -l "hxFacts("` 命中 **9** 个文件；第 10 个 `js/provenance_ui.js` 只出现 hx 辅助 API、不调 `hxFacts`，机械口径归「部分改造」，但它本身就是 **L1 地基本体**（纯渲染层，不取数属设计如此），故台账中归入「地基 · 已改造（本体）」。
> 因此：**已改造 10 = 9（含 hxFacts）+ 1（provenance_ui.js 本体）**，渲染/分析类「部分改造」为 **0**。

### 12.2 统计汇总

| 类型 | 已改造 | 部分改造 | 待改造 | 不适用 | 小计 |
|---|---|---|---|---|---|
| 地基 | 3 | 0 | 0 | 0 | **3** |
| 渲染/分析 | 7 | 0 | 21 | 0 | **28** |
| 数据 | 0 | 0 | 0 | 10 | **10** |
| 工具 | 0 | 0 | 0 | 7 | **7** |
| **合计** | **10** | **0** | **21** | **17** | **48** |

> 渲染/分析模块改造覆盖率：7 / 28 = **25%**。
> 存量空态对齐进度：23 个逻辑文件仍有未走 `hxRenderGap` 的空态（含 4 个已改造模块的残留），详见各行待办。

### 12.3 地基层（3 个）

| 模块文件 | 类型 | 改造状态 | 说明 / 待办 |
|---|---|---|---|
| `js/data_holistic.js` | 地基 | **已改造**（本体） | L0 整体化数据层。`hxFacts` 惰性事实包 + `hxCompleteness` / `hxStageGuard` / `hxInvalidate`。待办：`holders` 源目前以裸对象挂入（`hxBuildFacts:574`），未做信封化，`hxBuildHolders` 尚缺；宏观 / 市场级事实包未建设 |
| `js/analysis.js` | 地基 | **已改造**（本体） | L2/L3 共享分析层。规则二实测 **0 命中**（剔除注释行），架构护栏成立。待办：`hxDerive` 目前仅 5 个 key（`roe` / `revenue_yoy` / `profit_yoy` / `top_segment_ratio` / `blended_margin`），技术面与股东结构派生尚未纳入 |
| `js/provenance_ui.js` | 地基 | **已改造**（本体） | L1 来源标注渲染层。含 `hxProvTag` / `hxProvTags` / `hxRenderGap` / `hxRenderStageGuard` / `hxRenderCompleteness` + 全局开关。无 `hxFacts` 调用属**设计如此**（纯渲染层） |

### 12.4 渲染 / 分析模块 · 已改造（7 个）

| 模块文件 | 类型 | 改造状态 | 说明 / 待办 |
|---|---|---|---|
| `js/business_structure.js` | 渲染/分析 | **已改造** | T02 试点范本，`hxFacts` × 7。四步骨架完整，含 legacy 降级路径。**新功能以本文件 `bsgRenderDriver` 为模板**。无遗留待办 |
| `js/panels_fund.js` | 渲染/分析 | **已改造** | T04，`hxFacts` × 14、`hxDerive` × 7。季度 / 分部取数已收口。待办①：无 `basedOn` 的判断性结论（规则一真命中）共 **19 处**——字面量 push 2 处（`panels_fund.js:677-678`，B.1-A 已覆盖）+ 拼接型 push 17 处（`panels_fund.js:684-692`、`695-696` 亮点/风险块 11 处 + `panels_fund.js:1158-1163`「盈利与质量」卡片 notes 块 6 处，B.1-C 新增覆盖）；均需补 `basedOn`（改调 L2 合成）或改走 `hxRenderGap`。待办②：15 处空态仍未走 `hxRenderGap`；待办③：图表逻辑按 T04 约束刻意未动，后续单列 |
| `js/research2.js` | 渲染/分析 | **已改造** | T03，`hxFacts` × 5、`hxDerive` × 8、`hxSynthesizeRisks` × 3。无源兜底句已清零。待办①：`research2.js:334` 的 `archetype = '多元业务组合型（无明显单一主业）'` 由分部占比实算但未挂来源；待办②：5 处空态未走 `hxRenderGap` |
| `js/sixgate.js` | 渲染/分析 | **已改造** | T04，`hxFacts` × 4、`hxDerive` × 9，新增 `sgRoe(s)`，五处 ROE 收口。待办：1 处空态未走 `hxRenderGap`（`intrinsic` 侧同类） |
| `js/intrinsic.js` | 渲染/分析 | **已改造** | T04，`hxFacts` × 4、`hxDerive` × 5，新增 `ivRoe` / `ivRoeCaliber` / `ivRoeProvTag`。待办：`intrinsic.js:501` 「暂无可计算的财报估值方法」未走 `hxRenderGap`，未说明缺哪一类源 |
| `js/research_track.js` | 渲染/分析 | **已改造** | T03，`hxFacts` × 3、`hxProvTag`（单源标签）× 2（`:791`/`:845`）、`hxProvTags`（多源 chip，不同函数）× 1（`:312`，`typeof` 探针保护），新增 `rtReportSrc(r)`。待办：7 处空态未走 `hxRenderGap`（`:212/:218` 「暂无研报数据」、`:239` 「该机构暂无研报数据」、`:466` 「暂无核心观点」） |
| `js/panels_sent.js` | 渲染/分析 | **已改造** | T03，`hxFacts` × 2、`hxNewsSentiment` × 3。待办：**17 处空态**未走 `hxRenderGap`，为已改造模块中最多；其中 `:164/:176/:179` 社媒热度「待接入」为真实能力边界（无免费接口），应升级为 `hxRenderGap` + note 而非自维护文案 |

### 12.5 渲染 / 分析模块 · 待改造（21 个）

> 说明列的待办均来自实际阅读文件后的具体发现，含行号。
> ⚠️ 标记 = 该文件当前存在**他人未提交的在途改动**，改造需排期避让。

**个股维度（`hxFacts` 可直接覆盖，优先级高）**

| 模块文件 | 类型 | 改造状态 | 说明 / 待办 |
|---|---|---|---|
| `js/panels.js` ⚠️ | 渲染/分析 | **待改造** | 详情页共享层（评分 / 卡片 / 分位）。待办①：`panels.js:242` `computeSampleStats()` 汇总 `x.sixgate.roe` 生成分位样本，**未走 `hxDerive`，是 11.4 已知副作用的根因**；待办②：`:19/:64` 「数据·待接入」、`:311` 「数据不足·中性」为无源结论 + 静默占位，9 处空态未走 `hxRenderGap` |
| `js/panels_tech.js` ⚠️ | 渲染/分析 | **待改造** | 技术面面板（1813 行）。待办①：K 线 / 成交量未纳入 `hxFacts`，需先扩 L0；待办②：`:543` `macdNote = 'MACD 无明显交叉'`、`:668` 「技术方向判断」为实算结论但无 provenance；待办③：**10 处 `return ''`** 静默降级 + 10 处空态未走 `hxRenderGap` |
| `js/holders.js` | 渲染/分析 | **待改造** | 股东结构卡。待办①：直接读 `HOLDERS_LIVE` / `HOLDERS_DATA`（`:165-166`），未经 `hxFacts`——L0 已有 `hxProbeHolders` 且 `facts.holders` 已挂载，但**未信封化**，需先补 `hxBuildHolders`；待办②：`:168/:182/:243` 「暂无股东结构数据」「北向数据待接入」为自维护文案，3 处空态未走 `hxRenderGap` |
| `js/sotp.js` | 渲染/分析 | **待改造** | 分部估值（SOTP）。待办①：`sotp.js:23` 直接读全局 `BUSINESS_SEGMENTS`，而 `panels_fund.js` 的 `fundSegmentsFacts` 已收口到 `hxFacts().segments`——**同页两处分部口径可能不一致，属高优先**；待办②：`:54` 「该股票暂无分部业务数据」未走 `hxRenderGap` |
| `js/buysell.js` | 渲染/分析 | **待改造** | 买卖测算 · SOTP 情景估值。待办①：分部取数同 `sotp.js`，未走 `hxFacts().segments`；待办②：`:118` 「该股票暂无业务分部数据，请在下方手动添加板块」未走 `hxRenderGap`；待办③：情景表「判断」列（`:177`）为结论列，无 provenance |
| `js/pe_history.js` | 渲染/分析 | **待改造** | PEG 与历史 PE 走势。待办①：PE / PEG 为**推算值**，需按事实信封标 `confidence:'low'` 并挂 `type:'derived'` 来源；待办②：`:166/:291/:406/:408` 共 6 处空态未走 `hxRenderGap`；待办③：ROE 走势独立取数，未收口到 `hxDerive(facts,'roe')`，与 T04 全站 13.24% 口径存在漂移风险 |
| `js/research.js` | 渲染/分析 | **待改造** | 研究融合模块（评分环 / 可信度面板）。待办①：`:170-195` 自建的「数据可信度」面板是 provenance 雏形，与 L1 `hxProvTag` **两套口径并存**，应收口到 `hxCompleteness` + `hxRenderCompleteness`；待办②：`:162/:181` 「实时新闻情绪待接入」与 T03 已接入的 `hxNewsSentiment` **文案自相矛盾**，须同步；待办③：4 处空态未走 `hxRenderGap` |
| `js/detail.js` ⚠️ | 渲染/分析 | **待改造** | 详情页框架与 Tab 编排。待办：`:637` 「暂无历史数据，评估无法计算。」未走 `hxRenderGap`。整体改造面小，但**他人在途改动多，需排期** |
| `js/list.js` ⚠️ | 渲染/分析 | **待改造** | 自选股列表页。待办：无判断性结论；`:123` 提示文案中的「不适用」与 `hxRenderGap` 口径不一致，1 处 `return ''`。低优先 |
| `js/section_explain.js` | 渲染/分析 | **待改造** | 全站板块说明（📖 说明浮层）。待办：说明文案为**静态字符串**，7 处含「待接入」字样（`:38/:44/:48/:50/:66/:116`），T04 已手工对齐「一致预期」一节，但机制上仍会随实现漂移；建议为高频变动条目引入运行时状态探针（如读 `hxCompleteness`）自动生成 |
| `js/report_notes.js` | 渲染/分析 | **待改造** | 财报&研报点评（用户自填）。待办：`:235` `rn-empty` 空态自维护，2 处 `return ''`。按 10.4 第 6 条，用户内容**只读展示不参与合成**，本模块只需对齐空态口径，无需接入 `hxFacts` |
| `js/notes.js` ⚠️ | 渲染/分析 | **待改造** | 笔记模块。待办：`:473` 「暂无笔记。点击右上角…」空态自维护，2 处 `return ''`。同上，只需对齐空态口径 |
| `js/stocktags.js` | 渲染/分析 | **待改造** | 个股标签。待办：`:282` 「暂无标签…」空态自维护。无判断性结论，低优先 |

**宏观 / 市场维度（`hxFacts` 目前仅个股维度，需先扩 L0，优先级低）**

| 模块文件 | 类型 | 改造状态 | 说明 / 待办 |
|---|---|---|---|
| `js/macro.js` | 渲染/分析 | **待改造** | 首页宏观经济统一模块（709 行）。待办①：宏观级事实包未建设，`hxFacts` 覆盖不到；待办②：`:184` 「暂无可用的实时宏观数据，使用示例数据」以 toast 提示后**静默切换示例数据**，属高风险静默降级；待办③：`:416/:555/:610/:676` 共 4 处空态未走 `hxRenderGap` |
| `js/policy.js` | 渲染/分析 | **待改造** | 中国国家政策模块。待办：`:66/:86/:138/:186/:295/:315` 等 **7 处清一色 `<div class="placeholder-empty">暂无数据</div>`**，不说缺什么；需宏观级 `hxRenderGap` 支持 |
| `js/us_policy.js` | 渲染/分析 | **待改造** | 美国政策模块。待办：同 `policy.js`，`:74/:108/:129/:162/:180/:203` 等 7 处裸「暂无数据」 |
| `js/observe.js` | 渲染/分析 | **待改造** | 宏观观察指标 Tab。待办：`:28/:44/:121/:128` 4 处空态未走 `hxRenderGap`；`:121` 已附「运行 python fetch_market_margin.py 抓取」的补数提示，可作为宏观空态 note 的范本 |
| `js/buffett.js` | 渲染/分析 | **待改造** | 巴菲特指数卡。待办：`:234` 「暂无巴菲特指数数据」未走 `hxRenderGap`；指数高低的估值判断无 provenance（需标 GDP / 总市值采样口径与日期） |
| `js/macro_growth.js` | 渲染/分析 | **待改造** | CPI + 行业增速数据层。待办：`:162` / `:202` 两处渲染函数出口 `if (!s) return '';`，**整卡静默消失**（规则三违规形态一），应改 `hxRenderGap` 明示 |
| `js/plan_diff.js` | 渲染/分析 | **待改造** | 五年规划逐字对比。待办：`:100` 「暂无规划数据」未走 `hxRenderGap`。纯文本对比，无判断性结论，低优先 |
| `js/celebrity.js` | 渲染/分析 | **待改造** | 名人言论模块。待办①：`:156` 标注「示例数据·待接入」，口径应写入 provenance（`type:'user'` 或独立 demo 类型）而非角标；待办②：`:422` 「暂无关联言论」未走 `hxRenderGap`，2 处 `return ''` |

### 12.6 数据文件（10 个 · 不适用）

> 均为抓取脚本 / 构建期产物，前端**只读**。方案 1.2 明确不改动；`fetch_*.py` 侧的字段扩展见 10.1 / 10.2（延后门禁步骤）。

| 模块文件 | 类型 | 改造状态 | 说明 |
|---|---|---|---|
| `js/research_reports.js` | 数据 | 不适用 | 研报数据层（19372 行），由 `fetch_research_reports.py` 生成。经 `hxProbeReports` 进入 facts |
| `js/news_count.js` | 数据 | 不适用 | 新闻量数据层（12377 行），由 `fetch_news_count.py` 生成。**无极性字段**，故新闻路只输出关注度 |
| `js/margin_data.js` | 数据 | 不适用 | 个股融资融券（12158 行），由 `fetch_margin.py` 生成 |
| `js/quarterly_financials.js` | 数据 | 不适用 | 季度财报（8596 行），由 `fetch_financials.py` / `fetch_hk_financials.py` 生成。经 `hxProbeQuarters` 进入 facts |
| `js/roe_history.js` | 数据 | 不适用 | 年度 ROE 历史（1994 行），由 `fetch_roe_history.py` 生成。经 `hxProbeRoe` 进入 facts，是 `hxDerive(facts,'roe')` 的口径① |
| `js/market_margin_data.js` | 数据 | 不适用 | 市场级两融（301 行），由 `fetch_market_margin.py` 生成 |
| `js/region_split_demo.js` | 数据 | 不适用 | 国内/海外营收拆分（80 行）。**示意性拆分**，非真实分部披露；仅向 `panels_fund.js:1053` 提供 `getRegionSplit`，无渲染逻辑。真实分部数据已由 `facts.segments` 提供，本文件为演示兜底 |
| `js/fundamental_live.js` | 数据 | 不适用 | 近四季季报/主力资金/北向快照（61 行），构建期烘焙 |
| `js/live_financials.js` | 数据 | 不适用 | 六关 / 年报 / 行业实时快照（45 行），自动生成 |
| `js/data_meta.js` | 数据 | 不适用 | 数据刷新时间戳（6 行），供「数据更新于」徽标读取 |

### 12.7 工具 / 基础设施（7 个 · 不适用）

> 不产出投资判断，不涉及事实包取数。仅在涉及空态渲染时需对齐规则三口径。

| 模块文件 | 类型 | 改造状态 | 说明 |
|---|---|---|---|
| `js/state.js` ⚠️ | 工具 | 不适用 | 全局状态（`currentStockId` / 视图模式等） |
| `js/data.js` ⚠️ | 工具 | 不适用 | 数据刷新 + localStorage/user_data.json 同步 + 持久化 schema 版本。方案 6.3 明确沿用不重造。备注：含 1 处空态文案，若后续触及可顺带对齐 |
| `js/app.js` | 工具 | 不适用 | 全站更新编排入口（`updateArrivalRatio` 等）。备注：含 1 处空态文案 |
| `js/sidebar.js` | 工具 | 不适用 | 侧边栏渲染 + 数据质量自检（`:96-115` 的 `issues.push` 为数据质量项，非投资结论，规则一放行） |
| `js/merge_cache.js` | 工具 | 不适用 | 数据层合并（`STOCK_DATA_CACHE` → `allStocks`），纯加法 |
| `js/tooltips.js` | 工具 | 不适用 | 全局图表 hover 提示 |
| `js/keyboard.js` | 工具 | 不适用 | 键盘快捷键，纯加法绑定 |

### 12.8 后续改造建议次序

| 批次 | 模块 | 理由 |
|---|---|---|
| **P0** | `js/sotp.js` + `js/buysell.js` | 分部取数未收口，与已改造的 `panels_fund.js` **同页两套口径**，是最可能出现「同一页面两个数」的地方 |
| **P0** | `js/panels.js` | 消除 11.4 已知副作用（分位样本 ROE 口径）。**须等他人在途改动落库** |
| **P1** | `js/research.js` | 自建可信度面板与 L1 双轨并存；且新闻情绪文案与 T03 实现自相矛盾 |
| **P1** | `js/holders.js` + L0 `hxBuildHolders` | 事实包已挂 `holders` 裸源，补齐信封化即可收口 |
| **P1** | `js/pe_history.js` | 推算值需 `confidence` 标注；ROE 走势存在与 13.24% 口径漂移的风险 |
| **P2** | `js/panels_tech.js` | 体量最大（1813 行）、10 处 `return ''`，需先扩 L0 支持 K 线源，建议单列任务 |
| **P2** | 已改造模块的空态清尾 | `panels_sent.js`(17) / `panels_fund.js`(15) / `research_track.js`(7) / `research2.js`(5) 的残留空态换 `hxRenderGap` |
| **P3** | 宏观类 7 个模块 | 需先建设宏观级事实包，收益低于个股维度，最后做 |
| **P3** | 用户内容类 3 个模块 | `notes.js` / `report_notes.js` / `stocktags.js` 仅需对齐空态口径 |

---

## 附录 A：核心结论速查

| 问题 | 答案 |
|---|---|
| 新增几个文件？ | 3 个 JS（`data_holistic` / `analysis` / `provenance_ui`）+ 1 段 CSS |
| 改几个文件？ | 试点 3 个，铺开 6 个，分 3 批 |
| 数据文件改吗？ | **改（已授权）**：`fetch_research_reports.py` 补趋势、`fetch_news_count.py` 补极性。但因当前存在并发在途变更，**数据再生单列门禁步骤延后**；前端先以优雅降级方式消费新字段，再生后自动点亮 |
| 引入框架吗？ | **不引入**，纯 vanilla 全局脚本 |
| 最关键的技术约束？ | L0 必须**惰性构建**；探针必须**显式 `typeof`**（const 不挂 window） |
| 最关键的流程约束？ | **T02 试点门禁**——不通过不铺开 |
| 试点收益？ | 研报利用率 8%→58%，风险条目 2→≥8，风险块消失概率 2/3→~0 |

