# StockInsight 模块化拆分 · 系统设计方案（架构师：高见远）

> **目标**：把单文件原型 `prototype.html`（约 2750 行）拆分为**原生多文件、无构建**的模块化结构，与原型行为 **100% 一致**（含已修的徽标切换、建议买入价/卖出价倒置修复）。**不做任何逻辑改动、不实现新功能（#5 三新板块不在范围内）。**
>
> **核心约束**：双击 HTML 或起任意静态服务即可打开；用 classic `<script src>` 顺序加载、共享全局作用域；**不使用 ES module、不使用构建工具**。

---

## 1. 实现方案 + 框架选型

### 1.1 为什么选 classic `<script src>` 共享全局作用域（non-module）

通过 Read 原型确认，内联脚本的所有逻辑都是**顶层函数声明 + 顶层 `let/const` 全局状态**，没有任何模块系统、没有 `import/export`、没有打包器。因此"拆分"天然等价于"把一段 `<script>` 按分节注释切到多个 `.js` 文件、再用多个 `<script src>` 顺序引入"——这是零逻辑改动的机械搬运。

关键技术结论（已逐项验证）：

| 机制 | 行为 | 对拆分的意义 |
|------|------|--------------|
| 顶层 `function foo(){}` | 成为 `window` 的属性（全局函数） | 跨文件函数调用在**调用时**解析；`onclick="addStockByCode()"` 这类内联事件处理器仍可命中全局函数 ✅ |
| 顶层 `let` / `const` | 进入**共享的全局词法环境**（script scope，不在 `window` 上，但所有 classic script 共享同一份） | `state.js` 声明的 `allStocks` 等，在 `detail.js`、`sixgate.js` 等任意文件中赋值/读取均生效 ✅ |
| 跨文件函数调用 | 在**运行时（调用点）**才解析标识符 | 只要"被调用函数"的定义在所有脚本加载完之前存在即可，文件间顺序**功能上不敏感** ✅ |
| 顶层立即执行代码 | 每个 `<script>` 自上而下执行；只有 `init();`（原 2747 行）是顶层执行 | 把 `init();` 放在最后加载的 `app.js` 末尾，即可保证调用 `init()` 时所有函数/全局状态已就绪 ✅ |
| `file://` 打开 | classic script **不受 CORS 限制** | 双击打开即可运行 ✅ |

### 1.2 为什么不用 ES module / 构建工具

- **ES module 在 `file://` 下被 CORS 拦截**（Chrome 等浏览器拒绝从 `file://` 加载 module script），双击打开会白屏 → 违背"双击即可打开"。
- **Vite/webpack 等构建器**需要 build 步骤，违背"无构建、起静态服务即可"。
- 现有代码已全量使用全局函数 + 全局 `let`，classic script 共享全局作用域是**改动面最小、回归风险最低**的方案，且能完美保持行为一致。

### 1.3 全局命名空间约定（推荐：不引入 namespace wrapper）

**推荐：继续沿用裸全局函数 + 裸全局 `let`，不引入 `window.SI` 包裹层。**

- 理由（取舍）：包裹 namespace 需要改写约 800+ 处调用点（如 `calcSixGate(...)` → `SI.calcSixGate(...)`），会产生巨大 diff、极高回归风险，直接破坏"纯搬运、行为 100% 一致"的硬要求。
- 安全性：原单文件中所有函数名已全局唯一；拆分不新增任何名字，不存在命名冲突。裸全局在此场景下是安全的。
- 代价（已知）：裸全局会污染 `window`；若未来做真正重构可再引入 namespace/ESM，但**不在本次范围**。

---

## 2. 文件列表及相对路径（目标目录结构）

原型 `prototype.html` 的 `<head>` 中已有两个外部脚本 `real_data.js`、`business_segments.js`，**保留不动**。拆分后目录结构：

```
d:\WorkBuddy\StockInsight\
├── index.html              # 外壳：容器 div + <link styles.css> + 顺序 <script src> 列表（替代原 prototype.html）
├── styles.css              # 原 <style>（9–276 行）全文搬出
├── real_data.js            # 保留不动（外部文件，已在 head 引入）
├── business_segments.js    # 保留不动（外部文件，已在 head 引入）
├── js/
│   ├── state.js            # STATE(296–300) + LOCALSTORAGE(301–375) + INIT(377–445)
│   ├── data.js             # REFRESH DATA(447–558) + FETCH FULL DATA(559–698) + ADD STOCK(699–838)
│   ├── sidebar.js          # SIDEBAR(839–866) + DEVIATION JUDGMENT(867–904) + DATA VALIDATION(905–948) + DATA STATUS DISPLAY(2316–2343)
│   ├── list.js             # STOCK LIST PAGE(949–1066) + sortStocks + showHomeOverview(2087 段内 2096 起的部分总览渲染)
│   ├── detail.js           # DETAIL PAGE(1067–1198) + PRICE MODE & CALCULATION(1199–1294) + DEVIATION(1295–1338) + EVALUATION(1339–1561)
│   ├── intrinsic.js        # INTRINSIC VALUE(1562–1821) + FOUR MASTERS(1822–1892)
│   ├── sixgate.js          # SIX-GATE(1893–2028) + SUGGESTED PRICE HELPERS(2029–2086) + VIEW MODE TOGGLE(2087–2211) + LLM NARRATIVES(2212–2315) + 全局状态 sgNarrToken/sgNarrCache(2213–2214)
│   ├── sotp.js             # SOTP VALUATION(2344–2614) + DIVIDEND HISTORY(2615–2681)
│   └── app.js              # ALL UPDATES(2682–2738) + UTILS(2739–2745) + START 启动(init(); 原 2747)
└── docs/
    ├── system_design.md
    ├── sequence-diagram.mermaid
    └── class-diagram.mermaid
```

> 分组说明：`sidebar.js` 把分散在两处的"偏差判断/数据校验"与"数据状态显示(2316)"并入侧栏相关模块；`list.js` 的 `showHomeOverview` 原函数体在 VIEW MODE TOGGLE 段（2096 起），其与 `renderStockList` 同属"列表/总览"视图，归入 `list.js`，但其依赖的 `calcSixGate`/`renderSixGateOverview` 仍在 `sixgate.js`（运行时调用，安全）。其余分组与团队负责人给定方案一致。
>
> 注：原始 DETAIL PAGE 段的函数名为 `renderDetail`（非 `renderPriceCard`），实际拆分以原型真实函数名为准。

---

## 3. 加载顺序（依赖图）与安全性论证

`index.html` 中的 `<script>` 顺序（**全部置于 `</body>` 前，保证 DOM 已解析**）：

```html
<head>
  <script src="real_data.js"></script>          <!-- 定义全局 REAL_STOCK_DATA -->
  <script src="business_segments.js"></script>   <!-- 定义全局 BUSINESS_SEGMENTS -->
  <link rel="stylesheet" href="styles.css">
</head>
<body>
  <div class="app"> ...容器 div（含 #sidebarStocks/#mainContent/#addStockCode）... </div>

  <script src="js/state.js"></script>      <!-- 声明全局 let/const + 定义函数（init 仅定义不调用） -->
  <script src="js/data.js"></script>
  <script src="js/sidebar.js"></script>
  <script src="js/list.js"></script>
  <script src="js/detail.js"></script>
  <script src="js/intrinsic.js"></script>
  <script src="js/sixgate.js"></script>    <!-- 含全局 sgNarrToken/sgNarrCache 声明；定义 recomputeAutoPrices 等 -->
  <script src="js/sotp.js"></script>
  <script src="js/app.js"></script>        <!-- 最后：含 updateCalculations 等 + 末尾 init(); 启动 -->
</body>
```

**顺序安全性论证（关键点）：**

1. **唯一的硬约束**：`init();` 必须在所有函数/全局状态定义之后执行 → 放在 `app.js` 末尾（最后加载）即满足。
2. **数据文件先于 `app.js`**：`init()` 运行时引用 `REAL_STOCK_DATA`/`BUSINESS_SEGMENTS`（原 379 行 `typeof REAL_STOCK_DATA === 'undefined'` 保护），`real_data.js`/`business_segments.js` 在 head 最先加载，远早于 `app.js` → 满足。
3. **全局 `let/const` 声明早于使用**：4 个 STATE 全局在 `state.js`（最早加载的模块）；`sgNarrToken`/`sgNarrCache` 在 `sixgate.js`（早于 `app.js`）。这些绑定在执行到各自声明行即就绪，而所有对它们的赋值都发生在 `init()` 之后的运行时 → 满足，无 TDZ 风险。
4. **模块文件间顺序不敏感**：所有跨文件调用（如 `init()`→`recomputeAutoPrices`、`updateCalculations`→各模块、`showDetail`→`calcIntrinsicValues`）均在运行时解析；模块文件彼此之间谁先谁后不影响正确性。上面给出的顺序仅为可读性，非功能必需。
5. **`init()` 定义与调用分离**：`init` 函数体留在 `state.js`（与原型 378 行位置一致，**不移动函数定义**），仅把原型 2747 行的 `init();` 调用语句移到 `app.js` 末尾。这是"纯搬运"的最小改动点。
6. **内联 `onclick` 处理器**：`addStockCode` 按钮的 `onclick="addStockByCode()"` 依赖全局函数声明 → classic script 下 `function addStockByCode` 挂在 `window` 上，自动可用，无需改动。

---

## 4. 数据结构与接口（模块依赖 + 全局共享状态）

> 完整类图见 `docs/class-diagram.mermaid`。下图聚焦**模块依赖**与**全局共享状态**。

```mermaid
graph TD
  subgraph GLOBAL["全局共享状态（声明一次，处处可读写）"]
    G["currentStockId · sgViewMode · homeView · allStocks<br/>(state.js 声明)<br/>sgNarrToken · sgNarrCache (sixgate.js 声明)<br/>REAL_STOCK_DATA · BUSINESS_SEGMENTS (外部文件)"]
  end

  State["state.js<br/>getStockKey/saveSettings/loadSettings<br/>saveWatchlist/saveCustomStockData/init"]
  Data["data.js<br/>refreshAllStockData/fetchFullData<br/>autoFetchStockData/addStockByCode/removeStock"]
  Sidebar["sidebar.js<br/>renderSidebar/getBuyJudge/getSellJudge<br/>getIVJudge/validateStockData/getDataStatusLabel/updateDataStatus"]
  List["list.js<br/>renderStockList/sortStocks/showHomeOverview"]
  Detail["detail.js<br/>showDetail/renderDetail/switchMode<br/>updateCalcResults/updateDeviation/updateEvaluation"]
  Intrinsic["intrinsic.js<br/>calcIntrinsicValues/updateIntrinsicValue<br/>getBusinessQuality/dcfIV/reverseDCF/isParadigmIndustry"]
  SixGate["sixgate.js<br/>calcSixGate/getGates/getSuggestedBuy<br/>getSuggestedSell/recomputeAutoPrices<br/>setSgView/renderSixGateOverview/updateSixGateView<br/>buildNarrContext/generateSixGateNarratives"]
  SOTP["sotp.js<br/>updateSOTP/drawSOTPPieChart<br/>updateDividendHistory"]
  App["app.js<br/>updateCalculations/updateArrivalRatio<br/>formatMarketCap + init() 调用"]

  State --> G
  Data --> G
  Sidebar --> G
  List --> G
  Detail --> G
  Intrinsic --> G
  SixGate --> G
  SOTP --> G
  App --> G

  State -. "init() 运行时调用" .-> SixGate
  State -. "init() 运行时调用" .-> Sidebar
  State -. "init() 运行时调用" .-> List
  Data  -. "addStockByCode 运行时调用" .-> Sidebar
  Data  -. "addStockByCode 运行时调用" .-> List
  List  -. "showHomeOverview 运行时调用" .-> SixGate
  Detail -. "showDetail 运行时调用" .-> Intrinsic
  Detail -. "updateDeviation 运行时调用" .-> Sidebar
  Intrinsic -. "updateIntrinsicValue 运行时调用" .-> SixGate
  SixGate -. "getSuggestedBuy 运行时调用" .-> Intrinsic
  App -. "updateCalculations 编排全部" .-> State
  App -. "updateCalculations 编排全部" .-> Data
  App -. "updateCalculations 编排全部" .-> Sidebar
  App -. "updateCalculations 编排全部" .-> List
  App -. "updateCalculations 编排全部" .-> Detail
  App -. "updateCalculations 编排全部" .-> Intrinsic
  App -. "updateCalculations 编排全部" .-> SixGate
  App -. "updateCalculations 编排全部" .-> SOTP
```

> 图例：实线箭头 = 读/写全局共享状态；虚线箭头 = 运行时函数调用依赖（均安全，因调用发生在 `init()` 之后的运行时）。

---

## 5. 程序调用流程（时序图）

> 完整时序图见 `docs/sequence-diagram.mermaid`。

主链路：**打开页面 → 加载脚本（定义函数/全局） → `app.js` 末尾 `init()` → 渲染列表/侧栏**；以及**用户点击个股 → 渲染详情**。

关键序列（节选）：
1. 浏览器解析 `index.html`，head 加载 `real_data.js`/`business_segments.js`（定义 `REAL_STOCK_DATA` 等）。
2. 顺序加载各 `js/*.js`，仅**定义**函数与全局状态，无顶层执行。
3. `app.js` 末尾执行 `init()`：
   - 检查 `REAL_STOCK_DATA`；把 `REAL_STOCK_DATA` 合并进 `allStocks`（含 localStorage 自定义股）；
   - 调 `recomputeAutoPrices()`（sixgate.js）→ 计算建议买卖价；
   - `saveWatchlist()`；`loadSettings()`（内部再次 `recomputeAutoPrices`）；
   - `renderSidebar()`（sidebar.js）→ 填充 `#sidebarStocks`；
   - `renderStockList()`（list.js）→ 渲染 `#mainContent` 列表页。
4. 用户点击列表/侧栏某股 → `showDetail()`（detail.js）→ 调 `renderDetail` + `updateCalcResults` + `updateDeviation` + `updateEvaluation` + `calcIntrinsicValues`(intrinsic) + `updateIntrinsicValue` + `updateSixGateView`(sixgate) + `updateSOTP`(sotp) + `updateDividendHistory` + `updateDataStatus`，完成详情页全部刷新。

---

## 6. 任务列表（有序、含依赖、按实现顺序）

> ⚠️ **与 Bob 默认「≤5 任务」规则的偏离说明**：Bob 系统默认单任务上限为 5，但本次是**机械式"纯搬运"抽取**，团队负责人明确要求按文件粒度拆任务，以便在每一步都能独立 `node --check` 并跑 QA 回归、保证"纯搬运、不改逻辑"可逐步验证。因此本方案按文件拆为 12 个任务（每个任务明确标注"纯搬运，不改逻辑"），这是对显式上级指令的有意偏离，请负责人知悉。所有任务均为**搬运型**，不含任何逻辑变更。

| 任务 | 名称 | 源文件（新建/改写） | 依赖 | 优先级 | 性质 |
|------|------|---------------------|------|--------|------|
| **T1** | 抽取 `styles.css` | `styles.css`（原 `<style>` 9–276 行全文搬出） | 无 | P0 | 纯搬运，不改逻辑 |
| **T2** | 抽取 `js/state.js` | `js/state.js`（STATE 296–300 + LOCALSTORAGE 301–375 + INIT 377–445，含 `init` **定义**但不调用） | T1 | P0 | 纯搬运，不改逻辑 |
| **T3** | 抽取 `js/data.js` | `js/data.js`（REFRESH 447–558 + FETCH 559–698 + ADD STOCK 699–838） | T2 | P0 | 纯搬运，不改逻辑 |
| **T4** | 抽取 `js/sidebar.js` | `js/sidebar.js`（SIDEBAR 839–866 + DEVIATION JUDGMENT 867–904 + DATA VALIDATION 905–948 + DATA STATUS DISPLAY 2316–2343） | T2 | P0 | 纯搬运，不改逻辑 |
| **T5** | 抽取 `js/list.js` | `js/list.js`（STOCK LIST PAGE 949–1066 + `sortStocks` + `showHomeOverview` 2096 起） | T2 | P0 | 纯搬运，不改逻辑 |
| **T6** | 抽取 `js/detail.js` | `js/detail.js`（DETAIL 1067–1198 + PRICE MODE 1199–1294 + DEVIATION 1295–1338 + EVALUATION 1339–1561） | T2 | P0 | 纯搬运，不改逻辑 |
| **T7** | 抽取 `js/intrinsic.js` | `js/intrinsic.js`（INTRINSIC 1562–1821 + FOUR MASTERS 1822–1892） | T2 | P0 | 纯搬运，不改逻辑 |
| **T8** | 抽取 `js/sixgate.js` | `js/sixgate.js`（SIX-GATE 1893–2028 + SUGGESTED PRICE HELPERS 2029–2086 + VIEW MODE TOGGLE 2087–2211 + LLM NARRATIVES 2212–2315 + 全局 `sgNarrToken`/`sgNarrCache` 2213–2214） | T2 | P0 | 纯搬运，不改逻辑 |
| **T9** | 抽取 `js/sotp.js` | `js/sotp.js`（SOTP 2344–2614 + DIVIDEND HISTORY 2615–2681） | T2 | P0 | 纯搬运，不改逻辑 |
| **T10** | 抽取 `js/app.js` | `js/app.js`（ALL UPDATES 2682–2738 + UTILS 2739–2745 + **START：`init();` 调用**，即原 2747） | T2–T9 | P0 | 纯搬运；仅把 2747 行 `init();` 移入本文件末尾 |
| **T11** | 编写 `index.html` 外壳并移除内联 | `index.html`（新建，含容器 div + 顺序 `<script src>` + `<link>`）；改写 `prototype.html` 删除 `<style>`(9–276) 与内联 `<script>`(294–2748)，或将 `prototype.html` 重命名为 `index.html` 后清空内联 | T1–T10 | P0 | 纯搬运；仅做"外壳化"，删内联，不改动任何逻辑 |
| **T12** | 更新 QA 测试加载方式 | `qa_buysell_inversion.cjs` / `qa_detailv2_test.cjs` / `qa_fix_verify.cjs`（改写加载逻辑，见 §8 + §9） | T11 | P1 | 测试脚手架适配（不改被测逻辑） |

**依赖链**：T1 →（T2 并行起 T3–T9）→ T10（依赖 T2–T9 定义齐备）→ T11（依赖全部 js 就绪）→ T12（依赖 T11 的 index.html 顺序）。

---

## 7. 依赖包列表

**无。** 纯原生（vanilla）HTML/CSS/JS，无第三方包、无 npm 依赖、无构建步骤。

---

## 8. 共享知识（跨文件约定）

- **全局命名空间**：沿用裸全局函数 + 裸全局 `let/const`（不引入 `window.SI` wrapper，理由见 §1.3）。所有文件处于同一共享全局词法环境。
- **全局可变状态（必须仅声明一次，处处可读写）**：
  - `state.js` 声明：`currentStockId`、`sgViewMode`、`homeView`、`allStocks`
  - `sixgate.js` 声明：`sgNarrToken`（let，会被自增）、`sgNarrCache`（const Map，绑定不变、内容可变）
  - 外部文件：`REAL_STOCK_DATA`、`BUSINESS_SEGMENTS`
  - ⚠️ 禁止在多个文件中重复 `let/const` 同一名字（否则抛 "already declared"）；其他文件一律只引用、不重新声明。
- **`real_data.js` 加载顺序要求**：必须最先加载（head 中第一位），因其定义 `REAL_STOCK_DATA` 全局，被 `init()` 运行时引用。
- **localStorage key 约定不变**：
  - `stockinsight_settings` → `{ stockKey: { buy_price, buy_method, sell_price, sell_method, buy_source, sell_source } }`
  - `stockinsight_watchlist` → `[ { symbol, name, market, code, currency, is_custom } ]`
  - `stockinsight_custom_stocks` → `{ stockKey: { current_price, prev_close, pe_ttm, pb, eps_ttm, total_market_cap_yi, total_shares_yi, dps_ttm, dividend_yield, price_history, dividends, annual_dividends, has_full_data } }`
- **DOM 容器 id 约定不变**：`#sidebarStocks`、`#mainContent`、`#addStockCode`（保留在 `index.html`，供 `renderSidebar`/`renderStockList`/内联 `onclick` 使用）。
- **行为等价红线**：已修复的"徽标切换"与"建议买入价/卖出价倒置"逻辑必须**原样保留**，任何搬运都不得改变这两处。

---

## 9. 待明确事项 / 工程师需警惕的坑

1. **顶层立即执行代码**：已 grep 确认内联脚本中**唯一的**顶层执行为 `init();`（原 2747 行）。无 IIFE、无 `addEventListener`/`setInterval` 顶层调用、无 `REAL_STOCK_DATA` 顶层引用。**结论**：`init();` 必须归入 `app.js` 末尾；其余所有内容均为函数/状态定义，按分节搬运即可。
2. **`init()` 定义 ≠ 调用**：`init` 函数体在 `state.js`（与原型 378 行一致），但**调用**在 `app.js` 末尾。由于 `init()` 运行时调用 `recomputeAutoPrices`（sixgate.js）等，需确保 `sixgate.js` 在 `app.js` 之前加载（顺序已定，安全）。不要在 `state.js` 里保留 `init();` 调用，否则会提前执行且 sixgate 未加载。
3. **跨文件 `let` 重赋值**：`allStocks` 在 `init()` 中被重新赋值（`allStocks = [...REAL_STOCK_DATA]`），并在各文件读/写。`sgViewMode`/`homeView`/`currentStockId` 在 `setSgView`/`showHomeOverview`/`showDetail` 等处重赋值。因是共享全局 `let`，跨文件重赋值合法；**切勿**把任一文件里的 `allStocks = ...` 改成 `const` 或局部变量。
4. **`const sgNarrCache = new Map()` 的"可变性"**：绑定是 `const`（不可重赋值），但 `Map` 内容（`set`/`get`/`clear`）可变——这正是原型用法，搬运时保持 `const` 即可，不要误改为 `let` 也不要冻结。
5. **🔴 QA 测试加载机制必须重写（最关键）**：现有 `qa_*.cjs` 是"抽取 `prototype.html` 的 `<script>` 到临时 `.cjs` 再跑"。拆分后失效。工程师在 T12 必须改为：
   - **按 `index.html` 的 script 顺序**，把 `real_data.js` + `business_segments.js` + `js/state.js` + `js/data.js` + `js/sidebar.js` + `js/list.js` + `js/detail.js` + `js/intrinsic.js` + `js/sixgate.js` + `js/sotp.js` + `js/app.js` **拼接成一个字符串**，用**单次** `vm.runInContext(combinedSource, context)` 执行（不能逐文件分别 `runInContext`！）。
   - **为什么必须单次拼接**：在 Node 的 `vm` 中，每次 `runInContext` 调用有**独立的词法作用域**，顶层 `let/const` **不会**跨调用共享（只有 `var`/`function`/挂到 global 的对象才跨调用共享）。只有把全部文件拼成**一个脚本**一次性执行，才能让顶层 `let/const`/`function` 共享同一词法作用域——这与浏览器 classic script 行为完全一致。逐文件分别 eval 会因 `allStocks`/`sgViewMode` 等 `let` 不可见而报错。
   - 拼接后**末尾的 `init();` 会立即执行**，需在执行前注入 DOM/localStorage 桩（如 `context.document = { getElementById: () => fakeNode }`、`context.localStorage = inMemoryMap`、`context.window = context`）。或在拼接时**剔除末尾 `init();` 这一行**，仅对纯计算函数（`calcSixGate`/`getSuggestedBuy`/`getSuggestedSell` 等）做单测。两种方式皆可，T12 自行选一并在注释中说明。
   - `real_data.js`/`business_segments.js` 必须包含在拼接源中（提供 `REAL_STOCK_DATA`/`BUSINESS_SEGMENTS`），否则 `init`/计算函数会因 `typeof REAL_STOCK_DATA === 'undefined'` 走空分支。
6. **`node --check` 逐文件语法校验**：每个 `js/*.js` 独立 `node --check` 必须通过（仅语法，不涉及全局共享，安全）。
7. **`real_data.js`/`business_segments.js` 不搬运**：已在 `index.html` 的 head 以 `<script src>` 引入，保持原文件不动。

---

## 10. 验证 / 交付门禁（行为等价标准）

拆分后必须满足以下全部，方可视为"行为 100% 一致"：

1. **语法门禁**：对 `js/` 下每个 `.js` 执行 `node --check`，全部通过（无语法错误）。
2. **现有 QA 回归（改造加载方式后必须仍全绿）**：
   - `qa_buysell_inversion.cjs`：`anomaly === 0`（买入价/卖出价倒置修复保持）。
   - `qa_detailv2_test.cjs`：详情页 4 项断言保持通过。
   - `qa_fix_verify.cjs`：修复验证保持通过。
3. **冒烟断言（新增）**：按 §9.5 的"单次拼接 + `vm.runInContext`"方式执行全部 js 后，断言：
   - 上下文能取到 `allStocks` 且为非空数组；
   - `typeof calcSixGate === 'function'`、`typeof getSuggestedBuy === 'function'`、`typeof getSuggestedSell === 'function'`、`typeof recomputeAutoPrices === 'function'`、`typeof renderStockList === 'function'` 均为 `true`；
   - 调用 `recomputeAutoPrices()` 后，`allStocks` 中至少一条记录的 `buy_price`/`sell_price` 为有限数值（验证六关建议价链路可用）。
4. **渲染等价（人工/可选 jsdom diff）**：对同一只股票，模块化版本与单文件原型在列表页、详情页、六关视图、SOTP、分红历史渲染出的 DOM 结构/文本应一致（含徽标切换行为）。
5. **打开方式验证**：直接 `file://` 双击 `index.html` 与起静态服务（`python -m http.server`）两种方式均可正常加载、无 CORS/模块错误。
