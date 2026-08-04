# 增量架构设计 + 任务分解：上下文笔记系统（StockInsight）

> 范围：仅「上下文笔记系统」变更。技术栈：原生 JS（无框架）。
> 设计人：高见远（架构师）。交付对象：工程师（Carol）。
> 依据：产品经理许清楚的《增量 PRD》、现有代码 `js/notes.js` `js/data.js` `js/detail.js` `js/panels*.js` `js/macro*.js` `js/observe.js` `js/buffett.js` `js/holders.js` `js/state.js` `js/sidebar.js` 及 `prototype.html`。

---

## 1. 实现方案 + 框架选型

**技术栈**：沿用现有架构——原生 JS、无框架、无构建工具。所有脚本由 `prototype.html` 按序以 `<script>` 标签直接加载，共享全局作用域（函数即全局函数）。

**为何不引入框架/构建工具**：
- 现有 30+ 个 `js/*.js` 均为「全局函数 + 全局状态」的扁平结构，引入 React/Vite 会触发整体重构，违背「增量、最小变更」原则。
- 笔记系统本质是对 `localStorage` 中 `stockinsight_notes` 数组的增删改查 + UI 挂载，纯原生 DOM 操作即可，无需响应式框架。
- 后端持久化已由 `js/data.js` 的 `setupServerSync()` 拦截 `localStorage.setItem` 统一推送，笔记无需任何新接口。

**核心改造策略**：
- **单一真相源**：所有模块键常量、查询/计数/搜索函数集中在 `js/notes.js` 扩展；卡片入口统一调用 `notes.js` 暴露的函数，保持各 panel 文件「只挂调用、不写逻辑」。
- **优先扩展、不新增文件**：PRD 要求最小变更。除样式追加到既有 `app-theme.css` 外，逻辑全部并入 `js/notes.js` 与各 panel 文件。**不新增 `js/notes_context.js`**（避免加载顺序与全局依赖复杂度）。
- **旧数据兼容**：旧笔记无 `module` 字段 → 查询时视为「该股任意模块 / 全局」，无需迁移脚本。

---

## 2. 文件列表及相对路径（改动性质）

| 文件 | 相对路径 | 改动性质 |
|---|---|---|
| 笔记核心模块（扩展） | `js/notes.js` | **主要改造对象**。新增 `NOTE_MODULES` 常量、`noteMatchesContext`/`filterNotesByContext`/`getNoteCount(module,symbol)`/`notesApplySearch`/`getCardNoteBadgeHTML`/`openCardNoteDrawer`/`renderCardNotes`/`noteCardContextHTML`/`noteJumpToContext`；扩展 `showNotes(filterSymbol, filterModule, keyword)`；`createNote`/`noteFormSave` 补 `module`；卡片内轻量编辑器 + 空状态引导。 |
| 数据持久化（确认，不改） | `js/data.js` | **只读确认**：`setupServerSync()` 已拦截 `stockinsight_notes`；`buildExportPayload`/`applyImportPayload` 已含 notes → N5/N10 复用，无需改动（仅加注释确认）。 |
| 详情页（挂入各盒子标题） | `js/detail.js` | 修改：在 `renderDetail` 的各盒子（`intrinsicValueBox`/`reportValuationBox`/`peValuationBox`/`masterValueBox`/`sotpBox`/`valuationRangeBox`/`provenanceBox`/`priceGrid`/`deviationBox`/`evaluationBox`/`arrivalRatioBox`）标题注入 `noteCardContextHTML(module, symbol)`；「📝 笔记(sym)」头部按钮保持。 |
| 技术面面板 | `js/panels_tech.js` | 修改：`renderTechPanel` 各 `panel-card` 标题挂 badge+按钮；`holderStructBox`（股东结构）单独挂 `holders` 模块。 |
| 基本面面板 | `js/panels_fund.js` | 修改：`renderFundamentalPanel` 各卡（公司概况/核心估值/分红/行业/投资亮点风险/综合评价/`fundSixgate`/`fundPolicyCard` 等）标题挂 badge+按钮；`fundSixgate`→`sixgate`，`fundPolicyCard`→`policy`。 |
| 情绪面面板 | `js/panels_sent.js` | 修改：`renderSentimentPanel` 各卡（情绪概览/新闻/研报/舆论事件/关联名人/管理层/热度）标题挂 badge+按钮→`sentiment`。 |
| 共享面板工具 | `js/panels.js` | 修改：`renderPlaceholderCard` 通用标题区支持注入 `noteCardContextHTML`（供各 panel 复用，减少重复）。 |
| 宏观总览 | `js/macro.js` | 修改：`renderChinaMacro`/`renderUSMacro`/`renderEvents` 卡标题挂 `macro`/`macro_growth`/`us_policy` badge；宏观察觉条加搜索/模块入口。 |
| 宏观增长 | `js/macro_growth.js` | 修改：`indGrowthCard_`/`techCpi` 卡标题挂 `macro_growth` badge。 |
| 观察指标 | `js/observe.js` | 修改：`renderObserve` 各卡（巴菲特指数/创新红利比）挂 `observe`/`buffett` badge。 |
| 财经名人 | `js/celebrity.js` | 修改：`showCelebrity` 视图挂 `celebrity` 入口（全局）。 |
| 六关总览 | `js/list.js` | 修改：`overview` 模式（homeView='overview'）挂 `overview` 入口（全局）。 |
| 样式 | `app-theme.css` | 修改：追加 `.note-card-badge`/`.note-card-badge.has`/`.note-card-write`/`.note-card-drawer`/`.note-inline-input`/`.note-inline-save`/空状态样式（与 `.panel-card`/`.note-card` 同源，走 CSS 变量主题）。**不新建 CSS 文件**。 |
| 入口（已确认，不改） | `prototype.html` | 不改（脚本加载顺序已含 notes.js，位于 detail/panels 之前）。 |

> 不改动 `data_server.py`（N5 复用现有 `save_user_data`/`load_user_data`）。

---

## 3. 数据结构和接口

### 3.1 Note 对象 JSON Schema（扩展后）

```jsonc
{
  "id": "string",          // noteGenId() 生成，唯一
  "type": "stock|market|thought",
  "symbol": "string|null", // 个股 symbol（market/thought 为 null）
  "stockName": "string|null",
  "tag": "buy|sell|null",  // 仅 type=stock 可用
  "tags": ["string"],      // 自由多标签
  "content": "string",     // 纯文本（\n 换行）
  "createdAt": 1710000000000,
  "updatedAt": 1710000000000,
  "module": "valuation|buysell|tech|holders|fundamental|sixgate|sotp|sentiment|policy|us_policy|macro|macro_growth|observe|buffett|celebrity|overview|global"
                           // ★新增字段；旧数据缺省 = ''（兼容：视作「该股任意模块/全局」）
}
```

### 3.2 模块枚举常量（落在 `js/notes.js` 顶部，唯一真相源）

```js
const NOTE_MODULES = {
  valuation:'估值', buysell:'买卖测算', tech:'技术面', holders:'股东结构',
  fundamental:'基本面', sixgate:'六关', sotp:'SOTP', sentiment:'情绪面',
  policy:'政策分析', us_policy:'美国政策', macro:'宏观经济', macro_growth:'宏观增长',
  observe:'观察指标', buffett:'巴菲特指数', celebrity:'财经名人', overview:'六关总览', global:'全局'
};
// 跳转路由：module -> {view, tab?, sectionId?}
const NOTE_MODULE_JUMP = {
  valuation:   {fn:'showDetail', tab:'intrinsic', section:'intrinsicValueBox'},
  buysell:     {fn:'showDetail', tab:'trade'},
  tech:        {fn:'showDetail', tab:'tech'},
  holders:     {fn:'showDetail', tab:'tech', section:'holderStructBox'},
  fundamental: {fn:'showDetail', tab:'fund'},
  sixgate:     {fn:'showDetail', tab:'fund', section:'fundSixgate'},
  sotp:        {fn:'showDetail', tab:'intrinsic', section:'sotpBox'},
  sentiment:   {fn:'showDetail', tab:'sent'},
  policy:      {fn:'showDetail', tab:'fund', section:'fundPolicyCard'},
  us_policy:   {fn:'showUSPolicy'},
  macro:       {fn:'showMacro'},
  macro_growth:{fn:'showMacro', arg:'china'},
  observe:     {fn:'showMacro', arg:'observe'},
  buffett:     {fn:'showMacro', arg:'observe'},           // 巴菲特指数卡在 observe tab 内
  celebrity:   {fn:'showCelebrity'},
  overview:    {fn:'showOverview'},                        // list.js overview 模式
  global:      {fn:'showNotes'}                            // 回集中页
};
```

### 3.3 关键函数签名（新增/修改）

| 函数 | 签名 | 说明 |
|---|---|---|
| `noteMatchesContext` | `(note, module, symbol) -> bool` | 单条匹配：新数据精确匹配 `module+symbol`；旧数据（`module===''`）若 `type==='stock' && symbol` 匹配则纳入；`global` 模块匹配 `module==='global' \|\| (type!=='stock')`。 |
| `filterNotesByContext` | `(module, symbol) -> Note[]` | 返回该上下文笔记，按 `updatedAt` 倒序（含旧数据兼容）。 |
| `getNoteCount` | `(module, symbol) -> int` | 该 `(module,symbol)` 笔记数（即时 `loadNotes().filter`，无缓存）。 |
| `notesApplySearch` | `(keyword, notes) -> Note[]` | 关键字搜索 `content` + `tags`（不区分大小写）。 |
| `getCardNoteBadgeHTML` | `(module, symbol) -> string` | 返回 `📝 N` 徽标 HTML；`N>0` 加 `has` class 高亮。 |
| `noteCardContextHTML` | `(module, symbol) -> string` | 返回标题区「徽标 + ✍️ 写笔记」片段，供各 panel 注入。 |
| `openCardNoteDrawer` | `(module, symbol) -> void` | 打开卡片内浮层：列出本上下文笔记 + 轻量内联输入 + 「完整编辑」入口。 |
| `renderCardNotes` | `(module, symbol, containerEl) -> void` | 渲染浮层内的笔记列表（只读项 + 编辑/删除）。 |
| `showNotes` | `(filterSymbol?, filterModule?, keyword?) -> void` | 扩展：增加模块筛选条 + 关键字搜索框；三档视图（仅股→该股全部；股+模块→本上下文；全空→全局全部）。 |
| `noteJumpToContext` | `(note) -> void` | N7 跳转：依 `note.module` 查 `NOTE_MODULE_JUMP` 路由。 |
| `createNote` | `(note) -> bool` | 修改：写入时补 `module`（调用方未传则默认 `''`）；保留旧 `updatedAt` 逻辑。 |
| `noteFormSave` | `() -> void` | 修改：从 `noteEditor.module` 取值写入（卡片入口/集中页入口预填）。 |
| `openCardNoteEditor` | `(module, symbol, preset?) -> void` | 卡片轻量写入口：预填 `type=stock, symbol, module`；保存走 `createNote` 直落库；「完整编辑」调 `noteShowEditor(id)`。 |

### 3.4 类图（mermaid）

> 见 `docs/notes_context_class.mermaid`

---

## 4. 程序调用流程（时序图）

> 见 `docs/notes_context_sequence.mermaid`（含两条链路：A=卡片写笔记→保存→后端同步→徽标刷新；B=集中页搜索+跳转）。

链路 A（卡片内写笔记 → 落盘 → 徽标刷新）：
1. 用户点卡片「✍️ 写笔记」→ `openCardNoteDrawer(module, symbol)` 打开浮层（预填 `symbol`+`module`）。
2. 用户在轻量 `textarea` 输入 `content` 点保存 → `openCardNoteEditor`/`createNote` 组装 `{type:'stock', symbol, module, content}`。
3. `createNote` → `saveNotes` → `localStorage.setItem('stockinsight_notes', …)`。
4. `setupServerSync` 拦截 `setItem` → `scheduleServerPush()` 防抖 → `POST /api/save_user_data`（落 `user_data.json`）。
5. 保存成功后重渲染当前卡片徽标 `getNoteCount(module, symbol)` → 更新 `📝 N`（>0 高亮）。

链路 B（集中页搜索 + 跳转回上下文）：
1. 用户进入「全部笔记」→ `showNotes()` 渲染（全空→全局全部）。
2. 选「股票 + 模块」或输入关键字 → `notesApplyFilter`/`notesApplySearch` → `filterNotesByContext` + `notesApplySearch` → 按 `updatedAt` 倒序渲染列表。
3. 点某条「跳转」→ `noteJumpToContext(note)` → 按 `NOTE_MODULE_JUMP` 路由到 `showDetail(+switchDetailTab+scrollToSection)` / `showMacro` / `showUSPolicy` / `showCelebrity` / `showOverview`。

---

## 5. 任务列表（有序、含依赖、按实现顺序）

> 验收点均以「浏览器实际渲染 + 跨重启数据保留」为准。

### T01 · 数据模型扩展 + 共享常量 + 旧数据兼容查询
- **文件**：`js/notes.js`
- **内容**：新增 `NOTE_MODULES`、`NOTE_MODULE_JUMP` 常量；`createNote` 补 `module`；新增 `noteMatchesContext` / `filterNotesByContext` / `getNoteCount(module, symbol)`（覆盖旧数据 `module===''` 兼容）。
- **依赖**：无
- **验收**：旧 note（无 `module`）在 `filterNotesByContext('valuation', sym)` 仍被纳入；`getNoteCount('valuation', sym)` 正确计数；新写 note 带 `module`。

### T02 · 核心查询/计数/搜索/上下文筛选 + 集中页扩展骨架
- **文件**：`js/notes.js`
- **内容**：`notesApplySearch(keyword)`；扩展 `showNotes(filterSymbol, filterModule, keyword)` 增加模块筛选条 + 搜索框 + 三档视图；`noteJumpToContext(note)`；声明 `getCardNoteBadgeHTML`/`noteCardContextHTML`/`openCardNoteDrawer`/`renderCardNotes` 占位（实现见 T03）。
- **依赖**：T01
- **验收**：集中页「全空→全局全部」「仅股→该股全部」「股+模块→本上下文」三档正确；关键字搜索命中 `content`+`tags`。

### T03 · 卡片浮层 UI（写 + 查 + 编辑 + 删除 + 空状态）
- **文件**：`js/notes.js`
- **内容**：实现 `openCardNoteDrawer`（内联浮层：列出本上下文笔记 + 轻量 `textarea` 保存 + 复用 `noteShowEditor` 做完整编辑 + `deleteNote`）；`renderCardNotes`；`noteCardContextHTML`；`getCardNoteBadgeHTML`；空状态引导文案。
- **依赖**：T02
- **验收**：点卡片「✍️ 写笔记」开浮层，预填 `symbol`+`module`；保存后列表与徽标更新；空上下文显示引导。

### T04 · 各 panel-card 挂载入口 + 计数徽标（N3/N9）
- **文件**：`js/detail.js`、`js/panels.js`、`js/panels_tech.js`、`js/panels_fund.js`、`js/panels_sent.js`、`js/macro.js`、`js/macro_growth.js`、`js/observe.js`、`js/celebrity.js`、`js/list.js`
- **内容**：在各目标卡片/盒子标题注入 `noteCardContextHTML(module, symbol)`；统一调用 T03 函数。模块映射：详情盒子→`valuation/buysell/tech/holders/fundamental/sixgate/sotp/sentiment/policy`；宏观卡→`macro/macro_growth/observe/buffett/us_policy`；名人/总览→`celebrity/overview`。
- **依赖**：T02、T03（badge/drawer 函数就绪）
- **验收**：每个目标卡片标题栏显示 `📝 N`；`N>0` 高亮；点击开浮层；模块隔离正确。

### T05 · 集中页升级（搜索 / 模块筛选 / 跳转）+ 入口串联（N6/N7/N8）
- **文件**：`js/notes.js`（T02 已扩展）、`js/detail.js`（头部「📝 笔记(sym)」保留）、各视图入口
- **内容**：集中页每条笔记加「跳转」→ `noteJumpToContext`；N8 卡片入口默认带 `module+symbol`，集中页入口保持手工；`noteFormSave` 读取 `noteEditor.module`。
- **依赖**：T02、T03
- **验收**：集中页跳转回对应 Tab/盒子/视图；卡片入口写出的笔记自动带 `module`。

### T06 · 空状态 / 迁移 / 导出确认 + 样式
- **文件**：`js/notes.js`（空状态）、`app-theme.css`（徽标/浮层/内联输入样式）、`js/data.js`（注释确认 N5/N10）
- **内容**：追加 `.note-card-badge`/`.note-card-badge.has`/`.note-card-write`/`.note-card-drawer`/`.note-inline-input`/`.note-inline-save` 样式（CSS 变量主题）；确认 `buildExportPayload`/`applyImportPayload` 已含 notes（无需改动）。
- **依赖**：T03、T04
- **验收**：空上下文显示引导；导出/导入保留 notes；徽标与浮层样式正确。

### T07 · 联调（全模块）
- **文件**：跨文件
- **内容**：卡片写→保存→徽标→集中页搜索→跳转→刷新后保留（file:// 或 localhost）。
- **依赖**：T01–T06
- **验收**：跨重启数据保留（`stockinsight_notes` 经 `setupServerSync` 落 `user_data.json`）；模块隔离正确；旧数据正常纳入。

---

## 6. 依赖包列表

**无。** 纯原生 JS，无任何 npm 第三方依赖。后端 `data_server.py` 复用现有 `save_user_data`/`load_user_data`，不新增接口。

---

## 7. 共享知识（跨文件约定）

- **模块键唯一真相源**：`NOTE_MODULES` / `NOTE_MODULE_JUMP` 仅定义在 `js/notes.js` 顶部；任何卡片需可读标签或跳转路由，统一从这里取，禁止各 panel 自行硬编码键名。
- **卡片入口统一调用**：标题区注入 `noteCardContextHTML(module, symbol)`，返回「徽标 + ✍️ 写笔记」片段；点击触发 `openCardNoteDrawer(module, symbol)`。各 panel 文件**只挂调用、不写笔记逻辑**。
- **symbol 取值约定**：个股上下文卡用当前股 `symbol`（`allStocks.find(id===currentStockId).symbol`）；全局卡（`macro_growth`/`observe`/`buffett`/`celebrity`/`us_policy`/`overview`）`symbol` 传 `''`/`null`，笔记不绑个股。
- **徽标 / 浮层 DOM class 命名**（统一，便于样式与选择器）：
  - `.note-card-badge`（基础），`.note-card-badge.has`（>0 高亮）
  - `.note-card-write`（写笔记触发）
  - `.note-card-drawer`（卡片浮层容器）
  - `.note-inline-input`（轻量内联 textarea），`.note-inline-save`（内联保存按钮）
- **CSS 落点**：`app-theme.css`（与 `.panel-card`/`.note-card`/`.note-editor` 同源，走 `var(--card)`/`var(--border)` 等主题变量）；**不新建 CSS 文件**。
- **module 缺省/兼容**：新写笔记一律带 `module`；旧数据 `module===''` → 查询视作「该股任意模块 / 全局」（由 `noteMatchesContext` 处理）。`createNote` 写入时若调用方未传 `module`，默认 `''`（保持旧结构兼容），但卡片入口/集中页入口都会显式传 `module`。
- **后端同步零改动**：`stockinsight_notes` 已被 `setupServerSync` 拦截 `setItem` 防抖推送至 `/api/save_user_data`；导出/导入（`buildExportPayload`/`applyImportPayload`）已含 notes → N5/N10 直接复用。
- **跳转锚点**：`noteJumpToContext` 依 `NOTE_MODULE_JUMP` 路由；个股 module 调 `switchDetailTab(tab)` + `scrollToSection(sectionId)`（锚点 id 与各盒子现有 `id` 一致）。

---

## 8. 待明确事项 —— 回答 PRD §6 的 5 个问题（逐项裁定，不反问）

### Q1 · 模块 key 清单（逐一对应到具体卡片/入口）

裁定：**沿用 PRD 提出的 17 个键**，并通过读代码逐条映射如下（含跳转目标）：

| module 键 | 对应卡片 / 入口（代码裁定） | 跳转目标 |
|---|---|---|
| `valuation` | 详情「内在估值」tab 估值盒子群：`intrinsicValueBox`(内在价值)/`reportValuationBox`(财报估值)/`peValuationBox`(PEG·PE)/`valuationRangeBox`(估值色带)/`provenanceBox`(数据可信度) | `showDetail`+`intrinsic`+`scroll(intrinsicValueBox)` |
| `buysell` | 详情「买卖测算」tab：`priceGrid`/`deviationBox`/`evaluationBox`/`arrivalRatioBox`/`bsRenderFragment` | `showDetail`+`trade` |
| `tech` | 详情「技术面」tab（`renderTechPanel` 各卡：K线、价格vs营收等，**不含** holderStructBox） | `showDetail`+`tech` |
| `holders` | 技术面 tab 内 `holderStructBox`（股东结构/北向，`panels_tech.js:850`） | `showDetail`+`tech`+`scroll(holderStructBox)` |
| `fundamental` | 详情「基本面」tab（`renderFundamentalPanel` 各卡：公司概况/核心估值/分红/行业/投资亮点风险/综合评价） | `showDetail`+`fund` |
| `sixgate` | 六关卡片：基本面 `fundSixgate`(财报质量六关)+ 内在估值 `masterValueBox`(六关，`intrinsicNavItems` 标签=六关、`updateSixGateView` 填充) | `showDetail`+`fund`+`scroll(fundSixgate)` |
| `sotp` | 内在估值 `sotpBox`（SOTP 分部估值） | `showDetail`+`intrinsic`+`scroll(sotpBox)` |
| `sentiment` | 详情「情绪面」tab（`renderSentimentPanel` 各卡） | `showDetail`+`sent` |
| `policy` | 基本面 `fundPolicyCard`（政策分析，个股政策上下文） | `showDetail`+`fund`+`scroll(fundPolicyCard)` |
| `us_policy` | 顶层 `showUSPolicy()`（美国政策，全局） | `showUSPolicy()` |
| `macro` | 顶层 `showMacro()`（中国/美国宏观 + 政策事件类别） | `showMacro()` |
| `macro_growth` | 宏观「中国宏观」类别内增长卡：`indGrowthCard_`/`techCpi`（`macro_growth.js`） | `showMacro('china')` |
| `observe` | 宏观「观察指标」tab：`renderObserve()` | `showMacro('observe')` |
| `buffett` | observe tab 内「巴菲特指数」卡：`renderBuffettIndicatorCard()`（`buffett.js`/`observe.js`） | `showMacro('observe')`+滚动巴菲特卡 |
| `celebrity` | 顶层 `showCelebrity()`（财经名人言论，全局） | `showCelebrity()` |
| `overview` | 顶层六关总览（`list.js` `homeView='overview'`，跨公司六关对比） | `showOverview()`（overview 模式） |
| `global` | `market`/`thought` 类型笔记的统一 module（无个股） | `showNotes()` 回集中页 |

**关键边缘裁定**：
- **research / research2 是否独立？** → **否，不独立成模块键**。`research.js` 的 `rsRenderModules` 仅向 `valuationRangeBox`(估值色带)/`sentimentBox`(情绪维度)/`provenanceBox`(数据可信度) 注入内容；`research2.js` 同理。它们不是独立卡片，产物归属 `valuation`(估值色带/数据可信度) 与 `sentiment`(情绪维度)。故不新增 `research` 键。
- **sotp / sixgate 是否合并？** → **否，保持独立**。SOTP（分部加总估值）与六关（好生意/护城河质量清单）分析含义不同、卡片不同（`sotpBox` vs `fundSixgate`/`masterValueBox`），独立键利于上下文隔离。
- **macro / macro_growth 是否拆分？** → **是，拆分**。`macro_growth` 是宏观「中国宏观」类别下独立的增长/通胀指标卡（行业增长、技术CPI），主题独立，单列模块键。
- **两处「六关」(fundSixgate + masterValueBox) 统一归 `sixgate`**（同一分析概念）；跳转优先定位 `fundSixgate` 卡以稳定滚动锚点。注：`masterValueBox` 的注释曾写「四大师」，但 `intrinsicNavItems` 标签与 `updateSixGateView` 填充函数均表明它是六关 → 以 nav 标签 + 填充函数为准归 `sixgate`；若后续确认 `masterValueBox` 实为四大师视角，则改挂 `buffett`（已在共享知识标注，便于校正，不影响本期实现）。

### Q2 · type 与 module

裁定：**`market`（大势判断）与 `thought`（投资感想）两类无个股笔记，一律 `module='global'`**。`symbol` 保持 `null`。理由：二者本就不绑个股，归入 `global` 便于集中页「全局全部」视图统一呈现，且避免无 symbol 的笔记散落到各股票模块造成割裂。`filterNotesByContext('global', '')` 匹配 `module==='global' || type!=='stock'`（旧 market/thought 缺 module 也纳入）。

### Q3 · 卡片内编辑器形态

裁定：**采用「轻量内联输入（content）即可保存」，完整标签/类型编辑复用 `noteShowEditor`**。
- 卡片浮层内放一个 `textarea`（`.note-inline-input`）+ 保存按钮（`.note-inline-save`）；保存走 `createNote` 直落库（预填 `type='stock', symbol, module`）。
- 需要打标签/改类型/改关联股时，点「完整编辑」→ 调用现有 `noteShowEditor(id)` 打开全套编辑器。
- 理由：卡片场景核心是「随手记」，降低摩擦；标签/类型低频，避免卡片内塞入复杂表单破坏 `panel-card` 布局。实现见 T03。

### Q4 · 富文本 vs 纯文本

裁定：**维持纯文本**（与现有 `noteEscape` + `\n`→`<br>` 一致）。理由：笔记以短句/要点为主，纯文本足够；富文本需引入编辑器依赖（与「无框架、最小变更」冲突），且 `noteEscape` 已转义，纯文本无 XSS 风险。不引入任何富文本库。

### Q5 · 计数徽标性能

裁定：**沿用 `loadNotes().filter` 即时计算 + 笔记增删改后重渲染当前卡片徽标，无需额外缓存**。理由：笔记量小（单股单模块通常个位数），`filter` 成本可忽略；引入缓存需维护失效逻辑，得不偿失。仅做一处微优化建议（非必需）：渲染大量徽标时一次性 `loadNotes()` 传入闭包复用，避免每卡重复 `JSON.parse`。本期不实现缓存。

---

## 9. 风险与假设

- **假设**：`masterValueBox` 按 `intrinsicNavItems` 标签与 `updateSixGateView` 填充判定为「六关」→ 归 `sixgate`；若代码实际为四大师，则改挂 `buffett`（不影响本期接口与任务划分）。
- **假设**：`overview` 总览笔记以 `module='overview'`、`symbol=''`（全局）存储；如需按行绑股，后续可扩展，本期不强制。
- **风险**：`prototype.html` 为 `file://` 直开时 localStorage 可能被清空 → 已依赖 `setupServerSync` + `data_server.py` 兜底；笔记与行情同机制，无新增风险。
- **风险**：各 panel 卡片众多，挂载入口（T04）工作量大但机械；统一用 `noteCardContextHTML` 注入，降低出错面。
