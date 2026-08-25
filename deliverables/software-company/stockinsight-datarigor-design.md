# 增量架构设计 + 任务清单：StockInsight「原文可达 & 数据说明卡」

> **文档性质**：增量架构设计（仅描述本次变更），对应 PRD `deliverables/software-company/stockinsight-datarigor-prd.md`。
> **人设**：架构师 高见远（Gao）　**主理人（回传对象）**：齐活林　**提出方**：Team Lead 寇豆码
> **日期**：2026-08-15　**状态**：Draft，待 6 项待明确（§8）拍板后转 Implement。
> **设计原则**：全部增量、零重造；复用既有 `section_explain.js` 视觉 + `provenance_ui.js` 信封 + `loadFundFilings` / `openResearchDrawer`；严守 no-build vanilla、公开免费源、绝不编造。

---

## 0. 现有代码锚点（设计依据，已读真实代码）

| 能力 | 真实位置 | 现状 |
|---|---|---|
| 研报抽屉（380px 右侧） | `js/research_track.js:970 openResearchDrawer` | 已渲染「来源」区（`rt-drawer-src`）；NeoData 仅标「数据备注：原文已存档」**未渲染正文**（`research_track.js:1039`） |
| 研报表格「原文」行 | `js/research_track.js:913-929` | NeoData 分支为灰字「NeoData 全文」**不可点**（`research_track.js:921-922`） |
| NeoData 全文字段 | `js/research_reports_neodata.js` | `source.rawText` 含 **HTML 片段 + `<footer>免责</footer>` + markdown 表格**（如华泰比亚迪：`"<footer>1 </footer> # 比亚迪 ... <footer>免 责 声 明 ...</footer>"`） |
| 财报原文列表 | `js/panels_fund.js:1853 loadFundFilings` / `1871 renderFundFilingsList` | 后端 `/api/archive/filings` 已返回 `filing_type∈{annual,interim,q1,q3,other}`；列表 `type` 直接拼原始值（`:1875`），头文案「年报 / 季报」（`:1892`） |
| 后端归档接口 | `data_server.py:1987 _handle_archive`（`/filings` `:2023`、`/pdf` `:2051`） | `filings` 表 `JOIN documents` 返回 `filing_type/source_url/pdf_path/pdf_status/ann_date`（`archive_db.py:101-105`） |
| 来源信封 / 空态 | `js/provenance_ui.js`（`hxProvTag`/`hxRenderGap`/`hxIsProvEnabled`/`hxEsc`） | 现成可用，复用 |
| 板块说明抽屉 | `js/section_explain.js`（`.section-explain-drawer` 视觉 + `decorateSectionExplainDetailTab`） | 现成模板，本次平行克隆 |
| 整体化事实包 | `js/data_holistic.js`（`hxFacts`/`hxDataDate`/`HX_KEY_LABEL`） | `hxDataDate()` 取 `DATA_META.generatedAt`（`:134`） |
| 数据元信息 | `research_reports.js:13` / `research_reports_neodata.js:6` / `quarterly_financials.js:5` 均有 `meta.generatedAt` | 用作「获取时间」文件级默认 |

---

## 1. 实现方案 + 框架选型

- **框架选型：沿用 no-build vanilla JS，不引入任何构建工具**（webpack / vite / TS 编译均不使用）。本次所有新增 JS 走 `function xxx(){}` 全局声明，跨文件访问走 `typeof XXX !== 'undefined'` 探针；**禁止 `window['XXX']` 动态查表**（与 `data_holistic.js:8-9` 硬约束一致）。
- **零后端改动为主**：R1 / R3 纯前端；R2 仅前端 `filing_type` 标注映射（后端 `/api/archive/filings` 已返回正确 `filing_type`，**不改后端**）。
- **复用而非新建样式**：新抽屉复用 `.section-explain-drawer` 视觉语言；新卡片复用 `hxProvTag` / `hxRenderGap` / `hxEsc`；仅补极少量 CSS（抽屉内 4 行栅格、研报全文滚动容器）。
- **A股/港股一视同仁**：仅在「数据源来源」一行用「A股：… / 港股：…」区分源，不拆逻辑分支（呼应 PRD 铁律 3）。

---

## 2. 文件列表及相对路径（新建 / 修改 + 改动说明）

### 2.1 新建文件

| 文件 | 职责 | 改动说明 |
|---|---|---|
| `js/section_data_rigor.js` | **「📊 数据说明」卡组件（R3 承载）** | 平行克隆 `section_explain.js`：注册表 `DATA_RIGOR`（四板块四要素）、`getSectionDataRigorBtnHTML(moduleKey)`、`injectDataRigorInto(container,moduleKey)`、`openDataRigorDrawer(moduleKey,anchorEl)`、`decorateDataRigorDetailTab(tab)`、`hxRigorFetchedAt(moduleKey,symbol)`。复用 `.section-explain-drawer` 视觉，`sectionKey` 复用 `section_explain.js` 既有键（`tech_range`/`fund_quarterly`/`fund_fcf`/`sentiment`）。 |

### 2.2 修改文件

| 文件 | 行 | 改动 | 是否破坏现有功能 |
|---|---|---|---|
| `js/research_track.js` | `:1013-1042`（`openResearchDrawer` 来源区） | 新增「📄 研报全文」区块：当 `src.rawText` 存在时，调用 `rtSanitizeFullText()` 清洗后用 `.rt-drawer-fulltext` 滚动容器渲染；`field==='fulltext'` 时自动滚动到该区块。东财 `pdfUrl` 深链**完全不动**。 | 否（仅追加区块，条件渲染） |
| `js/research_track.js` | `:921-922`（表格「原文」行 NeoData 分支） | 灰字「NeoData 全文」改为可点 `<a onclick="openResearchDrawer('id','fulltext')">查看全文 ▾</a>`。 | 否（仅改该分支文案/事件） |
| `js/research_track.js` | 新增 `rtSanitizeFullText(raw)`（~L100 工具区） | 安全清洗 `rawText`：去 `<footer>…</footer>` / `<script>` / `<style>`；转义后做 markdown-lite（标题/表格/换行）；超 8000 字截断 + 「展开全部」。 | 否（纯新增函数） |
| `js/research_track.js` | `:267-270`（`renderResearchTrackCard` 标题行） | 在「📖 说明」按钮旁并列注入 `getSectionDataRigorBtnHTML('sentiment')`（机构研报卡数据说明入口）。 | 否（仅追加按钮 HTML） |
| `js/panels_fund.js` | `:1871-1894`（`renderFundFilingsList`） | ① `type` 经 `rtFilingTypeLabel(f.filing_type)` 映射（annual→年报 / interim→**中报** / q1→一季报 / q3→三季报 / other→其他）；②头文案「年报 / 季报」→「年报 / 中报 / 季报」；③列表项追加 `data-filing-type` 属性（供校验/样式）。 | 否（仅改标签文案与映射） |
| `js/panels_fund.js` | `:90` 之后 | 调用 `decorateDataRigorDetailTab('fund')`（注入「📊 数据说明」到 `fundQuarterlyTrack` / `freeCashFlowBox`）。 | 否（仅追加调用） |
| `js/panels_tech.js` | `:1434` 之后 | 调用 `decorateDataRigorDetailTab('tech')`（注入到 `fundRange` / `tech_range` 卡）。 | 否 |
| `js/panels_sent.js` | `:822` 之后 | 调用 `decorateDataRigorDetailTab('sent')`（仅对研报卡生效，因 `sentiment` 已在 `renderResearchTrackCard` 内联注入，此处去重跳过）。 | 否 |
| `app-theme.css` | 新增（约 L1993 后） | 追加 `.data-rigor-grid` / `.dr-row` / `.dr-key` / `.dr-val` / `.rt-drawer-fulltext`（max-height 滚动）/ `.ff-type[data-filing-type]` 等少量样式；复用 `.section-explain-drawer` 无需改。 | 否（仅追加） |
| `prototype.html` | `:96` 之后 | 新增 `<script src="js/section_data_rigor.js"></script>`（须排在 `section_explain.js` 之后、`research_track.js` 之前或之后均可，因均为全局函数声明，运行时解析）。 | 否 |

> **加法原则校验**：现有 PDF 深链（`research_track.js:1018-1022`、`:918-920`）、现有研报表格（行 1-7）、现有「📖 说明」抽屉均不被触碰；R2 仅改 `filing_type` 中文标签，不改后端与跳转行为。

---

## 3. 数据结构 / 接口

### 3.1 「数据说明」卡内容 schema（4 字段，必填，缺失标 `—` / `GAP`）

```js
// js/section_data_rigor.js
// 每条记录四要素；fetchedAt 为动态解析（见 §3.1.1），其余为静态文案（含 A股/港股源区分）。
const DATA_RIGOR = {
  tech_range: {
    title: '股票走势历史数据',
    source: 'A股：腾讯财经 qt.gtimg.cn（盘后快照→market.db.quote_snapshot）+ 新浪历史日K（→market.db.daily_prices）；港股：腾讯自选股/新浪对应源',
    verify: '腾讯 vs 新浪 同交易日收盘价交叉比对，偏差>1% 卡内标「校验偏差」；缺失交易日显式 —',
    method: '日线=每日 OHLC 真实快照；MA/RSI/MACD 等技术指标为前端本地计算（见 tech_signal/tech_kpi 逻辑），非外部抓取',
    fetchedAtKey: 'market'   // → hxRigorFetchedAt
  },
  fund_quarterly: {
    title: '每季度财报（单季）',
    source: '新浪单季利润表 → QUARTERLY_FINANCIALS（近5年20期）；现金流量由 fetch_cash_flow.py（akshare东财）补全 free_cash_flow_yi/capex_yi（港股整只跳过诚实不写）',
    verify: '单季求和≈年报数比对（Q1+Q2+Q3+Q4）；现金流维新浪 vs akshare东财比对；超阈值标「校验偏差」',
    method: '单季值由累计 YTD 利润表差分还原（Q2=H1−Q1，Q3=前三季−H1，Q4=全年−前三季）；资产负债率不差分（时点快照）',
    fetchedAtKey: 'quarterly'
  },
  fund_fcf: {
    title: '年度财报',
    source: 'A股：新浪/东财年报(annual_financials)+官方原文 archive.db.filings(filing_type=annual, source_url=巨潮 cninfo)；港股：港交所 hkexnews 法定披露',
    verify: '单季求和≈年报数同源校验；年报数值与 archive.db 公告原文逐页核对（页码映射见 PRD R7，本期先保证跳原文可达）',
    method: '年报=同族单季求和；ROE 走全站统一年报口径（ROE_HISTORY，东财）',
    fetchedAtKey: 'annual'
  },
  sentiment: {
    title: '有影响力的机构研报',
    source: '①东方财富 reportapi（fetch_research_reports_em.py）→ PDF深链(pdfUrl)+评级+EPS+核心观点；②NeoData（fetch_research_neodata.py）→头部机构全文(source.rawText, pdfUrl=null诚实标注)；③腾讯自选股（fetch_research_reports.py）→港股脱水',
    verify: '多源机构/评级/目标价比对：东财 vs 腾讯（港股）覆盖度交叉；同一机构多期评级用 computeDiff 升降校验；NeoData 全文与东财评级/目标价抽样核对',
    method: '研报字段归一(rtNormReport)+重点机构识别(KEY_INST_RULES)+共识聚合（近6月窗口，评级取 RATING_ORD 中位数、目标价算术平均，见 rtConsensusHTML）',
    fetchedAtKey: 'research'
  }
};
```

**渲染形态**：复用 `.section-explain-drawer`，标题 `📊 数据说明 · <title>`；body 为 4 行定宽栅格（`.dr-row`：左 `.dr-key` 字段名、右 `.dr-val` 内容）。`.dr-val` 内可内嵌 `hxProvTag`（带外链）与 `hxRenderGap`（缺失/偏差灰态）。低置信源加 `hx-prov-low` 弱化色。

#### 3.1.1 获取时间解析 `hxRigorFetchedAt(key, symbol)`（默认**文件级**）

```js
function hxRigorFetchedAt(key, symbol) {
  if (key === 'market'  || key === 'annual') {        // A/C：文件级快照时间
    return (typeof hxDataDate === 'function') ? hxDataDate() : '—';
  }
  if (key === 'quarterly') {                           // B：QUARTERLY_FINANCIALS.meta.generatedAt
    if (typeof QUARTERLY_FINANCIALS !== 'undefined' && QUARTERLY_FINANCIALS.meta && QUARTERLY_FINANCIALS.meta.generatedAt)
      return String(QUARTERLY_FINANCIALS.meta.generatedAt).slice(0, 10);
    return '—';
  }
  if (key === 'research') {                            // D：RESEARCH_REPORTS.meta.generatedAt（单股优先 rtLastFetched）
    if (symbol && typeof rtLastFetched === 'function') {
      var lf = rtLastFetched(symbol);
      if (lf) return rtFmtTime ? rtFmtTime(lf) : String(lf).slice(0,10);
    }
    if (typeof RESEARCH_REPORTS !== 'undefined' && RESEARCH_REPORTS.meta && RESEARCH_REPORTS.meta.generatedAt)
      return String(RESEARCH_REPORTS.meta.generatedAt).slice(0, 10);
    return '—';
  }
  return '—';
}
```

> 说明：PRD §4.2(d) 提到 `market.db.data_refresh_log.refreshed_at`，但当前**无 JS 读取该表的接口**（grep 已确认 `data_refresh_log` 仅后端 `db_market.py` 写入、前端未消费）。为最小改动、避免新增后端端点，默认采用**文件级** `meta.generatedAt`（与既有 `hxDataDate()` 同口径）。如需更精确逐 symbol 抓取时间，列为**可选增强**（见 §8.1），不在本期强制。

### 3.2 研报抽屉全文渲染：从 `source.rawText` 安全渲染（R1）

**核心风险**：`rawText` 含 HTML 片段（`<footer>` 免责声明、markdown 表格 `|..|`）与可能的 script/style 残留 → 直接 `innerHTML` 有 XSS + 版式混乱风险。

**清洗策略 `rtSanitizeFullText(raw)`（新增于 `js/research_track.js`）**：

1. **去噪**：`raw.replace(/<footer[\s\S]*?<\/footer>/gi, '')`；`/<script[\s\S]*?<\/script>/gi`、`/<style[\s\S]*?<\/style>/gi` 一并剔除（NeoData 实测含 `<footer>1 </footer>` 前置噪声与尾部免责 `<footer>`）。
2. **转义**：整体 `hxEsc()`（与 `provenance_ui.js:36` 同口径）后再做 markdown-lite，确保**任何残留标签都不会被执行**。
3. **markdown-lite（在已转义文本上）**：
   - `^##\s+` / `^#\s+` → `<h5>`/`<h4>`；
   - 含 `|` 的连续行 → 包成 `<pre class="rt-ft-table">`（保留表格对齐感，不解析单元格避免误渲染）；
   - 其余 `\n` → `<br>`。
4. **长度上限（默认 8000 字，见 §8.6）**：`raw.length > 8000` → 截取前 8000 字 + 「…（已截断，点此展开全部 N 字）」按钮，点击后 `textContent` 全量替换（仍走已转义路径，无 XSS）。
5. **容器**：`<div class="rt-drawer-fulltext">` 设 `max-height: 60vh; overflow:auto;`（避免无限撑高抽屉）。

**挂载点（在 `openResearchDrawer` 来源区）**：

```js
// 在 :1013 var src = r.source||{}; 之后追加
if (hasRaw) {
  var ftHTML = rtSanitizeFullText(src.rawText);
  html += '<div class="rt-drawer-sec rt-drawer-fulltext" id="rtFulltext_'+rtEsc(r.id)+'">'
        + '<h4>📄 研报全文（NeoData 头部机构原文）</h4>'
        + '<div class="rt-ft-body">'+ ftHTML +'</div></div>';
}
```
- 东财 `pdfUrl` 存在时 `hasRaw` 为 false（NeoData 才 `rawText`），两者**并存**：有深链显示「🔗 查看研报原文 ↗」，有全文显示「📄 研报全文」，互不替代。
- `field==='fulltext'` 入参：抽屉打开后 `drawerBody.scrollIntoView` 到 `#rtFulltext_<id>`。
- 诚实降级：`rawText` 与 `pdfUrl` 皆无（如腾讯脱水）→ 维持现「脱水·无原文链」灰态，**不编造**。

### 3.3 filings 类型标注映射（R2）

```js
// js/panels_fund.js 新增（或置于 research_track.js 工具区复用）
function rtFilingTypeLabel(t) {
  return ({ annual:'年报', interim:'中报', q1:'一季报', q3:'三季报', other:'其他' })[t] || (t || '其他');
}
```

- `renderFundFilingsList` 中 `var type = rtFilingTypeLabel(f.filing_type || f.period);`（原 `:1875`）。
- 头文案改为：`财报原文（年报 / 中报 / 季报）· 来源巨潮 / 港交所法定披露`（原 `:1892`）。
- 每项是 `ff-type` 标签 + 列表项加 `data-filing-type="<原始值>"`，便于后续校验样式。
- **中报显式标注**：`interim` 必须输出「中报」，不得笼统归「季报」（PRD R2 铁点）。
- 入口已存在（`查看原文 ↗`→`source_url` 巨潮/港交所；`本地PDF`→`/api/archive/pdf?id=`），**不改变可达性**，仅补类型标签。

---

## 4. 程序调用流程

### 4.1 详情页加载 → 各 panel 挂载数据说明卡（R3）

```
用户点开个股 → 各 tab 渲染（renderFundamentalPanel / renderTechPanel / renderSentimentPanel）
   ├─ panels_fund.js:90   decorateSectionExplainDetailTab('fund')   ← 既有 📖 说明
   ├─ panels_fund.js:90+  decorateDataRigorDetailTab('fund')         ← 新增 📊 数据说明
   │     └─ 在 fundQuarterlyTrack(fund_quarterly) / freeCashFlowBox(fund_fcf) 标题注入按钮
   ├─ panels_tech.js:1434   decorateDataRigorDetailTab('tech')      ← 新增 → fundRange(tech_range)
   └─ panels_sent.js:822    decorateDataRigorDetailTab('sent')      ← 新增（去重，研报卡已由内联注入）
        研报卡：renderResearchTrackCard(:270) 直接内联 getSectionDataRigorBtnHTML('sentiment')

点击「📊 数据说明」→ openDataRigorDrawer(moduleKey, anchorEl)
   └─ 复用 .section-explain-drawer 视觉，body = getSectionDataRigorHTML(moduleKey)
         ├─ source/verify/method：静态文案（DATA_RIGOR[moduleKey]）
         └─ fetchedAt：hxRigorFetchedAt(key, symbol) 解析（文件级默认）
```

### 4.2 研报行点击 → 抽屉全文区块（R1）

```
研报表格「原文」行 NeoData 分支（:921） 点击 → openResearchDrawer(id,'fulltext')
   └─ openResearchDrawer(:970)
         ├─ 有 pdfUrl（东财）→ 维持「🔗 查看研报原文 ↗」深链（不变）
         └─ 有 src.rawText（NeoData）→ 渲染「📄 研报全文」区块（rtSanitizeFullText 清洗）
              field==='fulltext' → 抽屉打开后滚动至 #rtFulltext_<id>
```

### 4.3 财报原文列表（R2，无新增流程）

```
fundamental tab 渲染 → loadFundFilings(s) (:1853) → fetch /api/archive/filings
   → renderFundFilingsList(items) (:1871) → type 经 rtFilingTypeLabel 映射（年报/中报/季报）
```
（后端 `/api/archive/filings` 已返回正确 `filing_type`，**不改后端、不改跳转**）

---

## 5. 任务清单（有序 · 含依赖 · 按实现顺序）

> 约定：每个任务验收点都含「现功能不回归」核查（尤其现有 PDF 深链、现有研报表格 1-7 行、现有 📖 说明抽屉）。

| # | 任务 | 文件 + 动作 | 依赖 | 验收点 |
|---|---|---|---|---|
| **T1** | 新增数据说明卡组件骨架 | `js/section_data_rigor.js`：建 `DATA_RIGOR` 注册表、`getSectionDataRigorBtnHTML`、`injectDataRigorInto`、`openDataRigorDrawer`、`decorateDataRigorDetailTab`、`hxRigorFetchedAt`；复用 `.section-explain-drawer` 视觉 | — | 文件加载无报错；`typeof openDataRigorDrawer==='function'`；抽屉可开闭（×/遮罩/ESC） |
| **T2** | 注册四板块四要素文案 | `js/section_data_rigor.js`：`DATA_RIGOR` 填 `tech_range`/`fund_quarterly`/`fund_fcf`/`sentiment` 的 source/verify/method（取自 PRD §4.2，A股/港股仅在 source 行区分） | T1 | 四板块抽屉各显 4 行；缺失项显示 `—`；不出现占位数字 |
| **T3** | 挂载装饰调用（fund/tech/sent） | `panels_fund.js:90`、`panels_tech.js:1434`、`panels_sent.js:822` 之后各加 `decorateDataRigorDetailTab('<tab>')`；`prototype.html:96` 后加 `<script src="js/section_data_rigor.js">` | T1 | 四个目标卡标题出现「📊 数据说明」按钮，且与「📖 说明」并排去重；港股个股同逻辑生效 |
| **T4** | 研报卡内联数据说明入口 | `js/research_track.js:270` 在「📖 说明」旁注入 `getSectionDataRigorBtnHTML('sentiment')` | T1 | 研报跟踪卡标题出现「📊 数据说明」；点击打开 sentiment 四要素 |
| **T5** | `rtFilingTypeLabel` + 列表标注 | `js/panels_fund.js` 新增映射函数；`renderFundFilingsList` 的 `type` 与头文案改写（`:1875`、`:1892`） | — | 列表项 `annual→年报 / interim→中报 / q1→一季报 / q3→三季报`；头文案含「中报」；中报不被归为季报；PDF 深链/本地PDF 跳转不变 |
| **T6** | `rtSanitizeFullText` 清洗函数 | `js/research_track.js` 新增：去 `<footer>/<script>/<style>`、转义后 markdown-lite、8000 字截断+展开 | — | 单测：华泰比亚迪 rawText 去噪后无水印/免责残留；XSS 片段被转义不执行；超长截断可展开 |
| **T7** | 抽屉全文区块挂载 | `js/research_track.js:1013+` 在来源区追加「📄 研报全文」区块（条件 `hasRaw`）；`field==='fulltext'` 滚动定位 | T6 | NeoData 研报抽屉出现全文；东财研报只显深链（不变）；脱水研报仍灰态 |
| **T8** | 表格「原文」行 NeoData 可点 | `js/research_track.js:921-922` 改灰字为 `onclick="openResearchDrawer(id,'fulltext')"` 的「查看全文 ▾」 | T7 | 点 NeoData 行的「查看全文 ▾」直达抽屉全文区块；东财行深链不变 |
| **T9** | 补充 CSS | `app-theme.css` 追加 `.data-rigor-grid/.dr-row/.dr-key/.dr-val`、`.rt-drawer-fulltext`（max-height 滚动）、`.ff-type` 标注色 | T1,T7 | 卡片 4 行栅格对齐；全文容器可滚动不撑高；全局开关 `hx-prov-off` 下数据说明 chip 同 📖 受控隐藏（复用 body class 机制，可选） |
| **T10** | 回归与诚实降级核查 | 手测 + 浏览器控制台：现有 PDF 深链、研报表格 1-7 行、📖 说明抽屉、loadFundFilings 无 data_server 时降级提示均不受影响 | T1-T9 | 全部既有功能零回归；缺失源一律 `—`/`GAP`，无编造 |

> 依赖关系：T1 是所有 UI 任务地基；T6 是 T7/T8 地基；T3/T4 依赖 T1；T9 依赖 T1/T7 的 class 名。T5 独立，可与 T1 并行。

---

## 6. 依赖包

- **无新增依赖**。纯 vanilla JS + 现有 CSS；后端复用 `data_server.py` 既有 `/api/archive/filings|/pdf`（不改动），如需运行归档抓取用既有 `py-backend` venv（`update_archive.py` / `fetch_filings_archive.py`），不引入新包。

---

## 7. 共享知识（跨文件约定）

- **CSS class 命名**：新类统一前缀 `.dr-`（data-rigor）与复用 `.section-explain-*`、`.rt-drawer-*`；filing 标注用 `data-filing-type` 属性（非 class 拼接，避免 `window['X']` 风）。
- **探针守卫**：所有跨文件调用走 `typeof XXX === 'function'`（如 `renderResearchTrackCard:269-270` 已用 `getSectionExplainBtnHTML` 探针）。新增消费 `hxDataDate`/`QUARTERLY_FINANCIALS`/`RESEARCH_REPORTS` 同此范式。
- **时间格式化复用**：`hxRigorFetchedAt` 复用既有 `hxDataDate()`（取 `DATA_META.generatedAt`）与 `rtLastFetched`/`rtFmtTime`（研报单股抓取时间），不新造时间函数。
- **转义复用**：全文清洗与卡片内容均复用 `hxEsc()`（`provenance_ui.js:36`），不另写转义。
- **A股/港股铁律**：只在 `source` 文案一行用「A股：… / 港股：…」区分，逻辑不分叉（PRD 铁律 3）。
- **全局开关复用**：数据说明 chip 如需受全局开关控制，复用 `hxIsProvEnabled()` + body `hx-prov-off` 机制（PRD R4/P1，可选；默认本期常驻按钮，折叠抽屉）。

---

## 8. 待明确事项：架构师对 PRD §7 六项的默认建议

> 以下为架构师**默认建议值**，供齐活林 / 寇豆码拍板；拍板后直接落到 T1/T2/T6 实现，无需再设计。

1. **获取时间精度**：默认 **文件级**（`meta.generatedAt` / `hxDataDate()`）。理由：零后端改动、UI 密度可控；逐 symbol 级 `data_refresh_log` 需新增端点，列为**可选增强**（T10 后可评估）。
2. **交叉验证失败展示策略**：默认 **(a) 透明展示**——卡内「如何验证的」行用 `hxRenderGap` 灰态显「校验偏差」并继续显示两值（单季求和 vs 年报、腾讯 vs 新浪收盘价），不静默、不隐藏。阈值建议：单季求和与年报偏差 >2%、两源收盘价偏差 >1% 即标偏差（阈值后续可常量化）。
3. **卡片默认折叠还是常驻**：默认 **折叠**——四个板块标题栏均出现「📊 数据说明」按钮（并列双按钮），点击展开抽屉；复用 `hxSetProvEnabled` 范式做全局开关（R4/P1）。**不**默认展开高频卡，避免信息过载（如拍板需常驻，仅改 `openDataRigorDrawer` 初态）。
4. **与既有「📖 说明」关系**：默认 **并列双按钮**（「📖 说明」=逻辑/目的/参考价值；「📊 数据说明」=源/验证/算法/时间），职责清晰、改动最小。抽屉各自独立（`sectionExplainDrawer` / `dataRigorDrawer` 不同 id），不合并单抽屉双 Tab。
5. **中报覆盖范围**：确认 `interim` 入库量（后端统计已含 `interim`，`data_server.py:2231` 计入 `interim/q1/q3`）；若个别港股中报缺失，卡片「数据源来源」行标 `GAP`、**不强行展示空列表**；列表项本身仅在有数据时出现，故天然不编造。
6. **NeoData 全文渲染上限**：默认 **8000 字截断 + 「展开全部」**（T6 实现）；抽屉内 `.rt-drawer-fulltext` 容器 `max-height:60vh` 滚动，不无限撑高。超长截断后保留「展开全部 N 字」按钮（全量仍走已转义路径，无 XSS）。

---

## 9. 风险与回退

- **XSS**：`rtSanitizeFullText` 先 `hxEsc` 再 markdown-lite，任何残留标签不执行（T6 单测覆盖）。
- **抽屉堆叠**：`dataRigorDrawer` 与 `sectionExplainDrawer` 用不同 id，开新抽屉先 `closeSectionExplainDrawer()`/`closeDataRigorDrawer()` 互清，避免浮层叠加。
- **探针缺失**：所有新函数消费既有全局对象前均 `typeof` 探针；`data_server` 未启动 → `loadFundFilings` 现有降级提示不变（T10 核查）。
- **不回归保证**：T10 手测清单明确覆盖现有 PDF 深链、研报表格 1-7 行、📖 说明抽屉、财报原文降级提示。

---

> **回传主理人（齐活林）摘要**：本次为 StockInsight「原文可达 & 数据说明卡」增量，三件事全部**增量、零重造**，严守 no-build vanilla + 公开免费源 + 不编造铁律——
> ① **研报全文弹层（R1/P0）**：NeoData 头部机构 `source.rawText` 经 `rtSanitizeFullText`（去 `<footer>`/转义/markdown-lite/8000字截断）在 `openResearchDrawer` 内渲染「📄 研报全文」区块，与东财 `pdfUrl` 深链**并存**；表格「原文」行 NeoData 分支改为可点「查看全文 ▾」。纯前端，不改数据层。
> ② **财报原文可达（R2/P0）**：能力已具备，本次仅前端 `rtFilingTypeLabel` 把 `annual/interim/q1/q3` 显式标为「年报/中报/一季报/三季报」（中报不再笼统归季报），头文案加「中报」；不改后端、不改跳转。
> ③ **数据说明卡（R3/P0 最高优先级）**：新建 `js/section_data_rigor.js`，平行克隆 `section_explain.js` 视觉，为股票走势/单季财报/年度财报/机构研报四大板块各挂「📊 数据说明」按钮，抽屉内 4 行栅格呈现「数据源来源 / 如何验证的 / 计算方法 / 获取时间」，复用 `hxProvTag`/`hxRenderGap`/`hxEsc`。
> 任务清单 T1–T10（含依赖与验收），无新增依赖包。六项待明确（§8）已给架构师默认建议（获取时间=文件级、校验失败=透明标偏差、卡片=折叠、双按钮并列、中报缺失=GAP、全文=8000字截断+展开），待您与寇豆码拍板后即可转 Implement。
