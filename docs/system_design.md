# StockInsight 详情页三面板（技术面 / 基本面 / 情绪面）增量架构设计 + 任务分解

> 范围：P0 纯前端占位框架。加法式扩展——**不改现有功能逻辑，只新增文件 + 外壳加一行 `<script>`**。
> 角色：架构师（高见远）。依据：PM 锁定的 P0 增量 PRD + 现有 `prototype.html` / `js/detail.js` / `js/app.js` / `js/state.js` / `styles.css`。

---

## Part A：系统设计方案

### 1. 实现方案 + 框架选型

**框架**：沿用现有**纯原生 JS**（classic `<script src>` 顺序加载、共享全局作用域、函数声明即全局函数）。**不引入任何构建工具或第三方依赖**（依赖包：无）。

**核心难点**：在不改动 `detail.js` 既有 `renderDetail()` 逻辑与样式的前提下，于详情页顶部注入 Tab 栏，把原有"买卖测算"单页内容包进一个 pane，并新增三个独立 Tab 视图（技术面 / 基本面 / 情绪面），点击切换整页内容。

#### Tab 注入方案选型（重点）

| 方案 | 做法 | 是否改动 detail.js | 优点 | 缺点 |
|---|---|---|---|---|
| **(A) 包装原函数（推荐）** | `js/panels.js` 在 `detail.js` 之后加载，运行时 `const _orig=renderDetail; renderDetail=function(){_orig(); injectTabsAndWrap();}`，同时包装 `showDetail` 以重置默认 Tab | **零改动**（仅新增文件 + 外壳一行 script） | 完全满足 PM"detail.js 不改动"约束；加法式、可一键回退（删 script 行即 100% 还原）；覆盖所有 `renderDetail` 调用点 | 函数运行时重赋值略"魔法"，需注释说明；每次 `renderDetail` 都重注入（幂等、开销可忽略） |
| (B) 外科手术式改 detail.js | 仅在该模板顶部加 Tab 栏 HTML，把原内容包进 `<div id="tab-trade" class="tab-pane">` | 改 1 处模板 | 直观、易维护、无魔法 | 违反 PM 偏好；与"只新增文件"原则冲突 |
| (C) 只包装 showDetail + 事件委托 | 不包装 renderDetail，靠 showDetail 后单独 DOM 插入 + 事件委托 | 零改动 | 比 A 少包装一个函数 | 仍需 DOM 重包原内容（同 A）；且**无法覆盖 `switchMode` 触发的重渲染 → Tab 栏会丢失，不可行** |

**推荐方案 (A)**，理由：
1. 严格遵守 PRD"不改现有功能逻辑、只新增文件 + 外壳加一行 script"的加法原则，PM 可一键回退（删 `js/panels.js` 那一行即还原）。
2. 覆盖所有 `renderDetail` 调用点：`showDetail` 与 `switchMode` 都经包装链工作；`onInputChange` / `back` 按钮本就不调用 `renderDetail`，买卖测算内部交互（输入、模式切换、resetToAuto）完全不受影响。
3. 包装幂等：每次重渲染都重新注入 Tab 栏并把原内容包进 `#tab-trade`，不依赖历史 DOM 状态。

**包装实现要点（供工程师）**——写在 `js/panels.js` 顶部（加载顺序位于 `detail.js` 之后）：
```js
const _origShowDetail = showDetail;
showDetail = function(id){ currentDetailTab = 'trade'; _origShowDetail(id); };

const _origRenderDetail = renderDetail;
renderDetail = function(){
  _origRenderDetail();   // 原逻辑零改动，写入 #mainContent
  injectDetailTabs();    // 注入 Tab 栏 + 包 pane + 应用当前 active
};
```
- `currentDetailTab` 为全局变量（默认 `'trade'`），在 `showDetail` 包装中重置为 `'trade'`（满足默认 Tab = 买卖测算）。
- `injectDetailTabs()`：读取 `#mainContent` 当前 innerHTML（即买卖测算整页），重排为 `Tab栏 + <div id="tab-trade">原内容</div> + 三个空 pane(#tab-tech/#tab-fund/#tab-sent)`，再按 `currentDetailTab` 控制显隐。
- **买卖测算永不因 Tab 切换而重渲染**：`switchDetailTab('trade')` 仅 `display` 切换 + `scrollTo(0,0)`，不重渲染 `#tab-trade`，因此输入框 / 模式 / reset 状态全部保留。
- 非买卖测算面板（`tech/fund/sent`）为无状态占位，每次点击 Tab 调用对应 `renderXxxPanel(s)` 重渲染（mock 常量，开销可忽略），并 `scrollTo(0,0)`（满足"不保留滚动位置"）。

---

### 2. 文件列表及相对路径

**新增文件（仅 1 个 JS）**：
- `js/panels.js` —— 承载：全局状态 `currentDetailTab`、两个原函数包装、`injectDetailTabs()`、`renderDetailTabBar()`、`switchDetailTab(tab)`、`renderTechPanel(s)`、`renderFundamentalPanel(s)`、`renderSentimentPanel(s)`、`renderPlaceholderCard()` 工具，以及内嵌 mock 常量 `MOCK_TECH` / `MOCK_FUNDAMENTAL` / `MOCK_SENTIMENT`。

**外壳改动（prototype.html，仅加 1 行）**：
- 在 `<script src="js/detail.js"></script>`（第 31 行）**之后**、`<script src="js/intrinsic.js"></script>`（第 32 行）之前，新增：
  ```html
  <script src="js/panels.js"></script>
  ```
  理由：必须晚于 `detail.js` 以完成包装；早于 `app.js` 的 `init()`（且 `init()` 不触发 `renderDetail`，顺序安全）。

**样式改动（styles.css，仅新增少量 class，不碰既有）**：
- 新增 `.detail-tabbar` / `.detail-tab-btn` / `.detail-tab-btn.active` / `.detail-tab-pane` / `.example-badge` / `.panel-card` 等；复用既有 `section-box` / `section-title` / `metric-tag` / `note` / `up`/`down`/`flat`。

**不改动**：`detail.js`、`app.js`、`state.js`、`js/intrinsic.js`、`js/sixgate.js`、`js/sotp.js`、`sidebar.js`、`list.js` 一律不动。

---

### 3. 数据结构与接口

#### 3.1 全局状态
| 变量 | 类型 | 默认 | 说明 |
|---|---|---|---|
| `currentDetailTab` | string | `'trade'` | 当前详情 Tab：`'trade' \| 'tech' \| 'fund' \| 'sent'`，声明于 `js/panels.js` 顶部 |

#### 3.2 核心函数签名
```js
// 包装（js/panels.js 加载时执行一次）
showDetail = function(id) { currentDetailTab='trade'; _origShowDetail(id); };
renderDetail = function() { _origRenderDetail(); injectDetailTabs(); };

// 注入与切换
function injectDetailTabs();                     // 读 #mainContent 原内容→重排为 Tab栏+4 pane，按 currentDetailTab 显隐
function renderDetailTabBar(active) -> string;   // 返回 4 个 Tab 按钮 HTML（onclick="switchDetailTab('x')"，带"示例"角标）
function switchDetailTab(tab);                   // 设 currentDetailTab；切换 pane 显隐；非 trade 调对应 renderXxxPanel(s)；scrollTo(0,0)
function renderPlaceholderCard(title, bodyHTML, {empty}) -> string; // 统一"示例数据·待接入"占位卡 + 示例角标

// 三面板渲染（统一接收 s，写入各自容器 id）
function renderTechPanel(s);          // 填充 #tab-tech
function renderFundamentalPanel(s);   // 填充 #tab-fund
function renderSentimentPanel(s);     // 填充 #tab-sent
```

#### 3.3 DOM 容器 ID
| ID | 位置 | 说明 |
|---|---|---|
| `#detailTabBar` | #mainContent 顶部 | Tab 导航栏 |
| `#tab-trade` | #mainContent | 买卖测算（原 renderDetail 内容，包入此 pane） |
| `#tab-tech` / `#tab-fund` / `#tab-sent` | #mainContent | 三块新面板 pane（默认 `display:none`） |
| `#techKline` / `#techCapital` | #tab-tech 内 | 技术面子模块容器 |
| `#fundFinancials` / `#fundIndustry` / `#fundPolicy` | #tab-fund 内 | 基本面子模块容器 |
| `#sentNews` / `#sentHeat` | #tab-sent 内 | 情绪面子模块容器 |

#### 3.4 Mock 数据对象形状（内嵌 `js/panels.js`，与 state/data 解耦）
```js
const MOCK_TECH = {
  kline:   { note:'示例K线·待接入', period:'日', periods:['日','周','月'], ma:[5,10,20], hasVolume:true },
  capital: {
    mainNetInflow: null,                 // null→占位"示例数据·待接入"
    last5Bars: [null,null,null,null,null],
    northbound: 'A',                     // 'A'→显示占位数字; 实际渲染时由 s.market 决定：HK→"—"
    flows: { super:null, big:null, mid:null, small:null },  // 占比占位
    priceVolLabel: '量价关系·示例'
  }
};

const MOCK_FUNDAMENTAL = {
  financials: { revenue:{val:null,yoy:null}, netProfit:{val:null,yoy:null}, grossMargin:{val:null}, roe:{val:null} },
  reports: { income:[], balance:[], cashflow:[] },                 // 三张报表摘要占位表（空→示例）
  capability: { scores:{盈利:null,成长:null,偿债:null,运营:null} },
  industry: { tags:[], pePercentile:null, pbPercentile:null, prosperity:null, comparables:[] },
  policy: { timeline:[], stance:'利好' }                          // 利好/利空/中性 示例标签
};

const MOCK_SENTIMENT = {
  news: [ {title:'示例新闻标题', sentiment:'中性', time:'示例'} ],   // 标"示例"
  newsSentimentDist: { pos:null, neu:null, neg:null },
  heat: { searchTrend:[], discussTrend:[], rank:null, socialBullBear:{ bull:null, bear:null } }
};
```
> 说明：所有字段为 `null` 或空数组时，渲染统一呈现"示例数据·待接入"灰色占位；未来接真数据只需替换这些常量对象，面板函数不变（落位槽位已就绪）。

#### 3.5 类图（Mermaid）
```mermaid
classDiagram
    class Globals {
        <<global var>>
        +string currentDetailTab = 'trade'
        +function showDetail(id)
        +function renderDetail()
    }
    class PanelsModule {
        <<js/panels.js>>
        +injectDetailTabs()
        +renderDetailTabBar(active) string
        +switchDetailTab(tab)
        +renderPlaceholderCard(title, bodyHTML, opts) string
        +renderTechPanel(s)
        +renderFundamentalPanel(s)
        +renderSentimentPanel(s)
    }
    class MockTech {
        <<const MOCK_TECH>>
        +kline: {note, period, periods[], ma[]}
        +capital: {mainNetInflow, last5Bars[], northbound, flows{}, priceVolLabel}
    }
    class MockFundamental {
        <<const MOCK_FUNDAMENTAL>>
        +financials: {revenue, netProfit, grossMargin, roe}
        +reports: {income[], balance[], cashflow[]}
        +capability: {scores{}}
        +industry: {tags[], pePercentile, pbPercentile, prosperity, comparables[]}
        +policy: {timeline[], stance}
    }
    class MockSentiment {
        <<const MOCK_SENTIMENT>>
        +news: {title, sentiment, time}[]
        +newsSentimentDist: {pos, neu, neg}
        +heat: {searchTrend[], discussTrend[], rank, socialBullBear{}}
    }
    class DOMContainers {
        <<ids in #mainContent>>
        +#detailTabBar
        +#tab-trade
        +#tab-tech / #tab-fund / #tab-sent
        +#techKline / #techCapital
        +#fundFinancials / #fundIndustry / #fundPolicy
        +#sentNews / #sentHeat
    }
    Globals <.. PanelsModule : 包装 showDetail/renderDetail
    PanelsModule ..> MockTech : 读取
    PanelsModule ..> MockFundamental : 读取
    PanelsModule ..> MockSentiment : 读取
    PanelsModule ..> DOMContainers : 写入
```

---

### 4. 程序调用流程（时序）

```mermaid
sequenceDiagram
    participant U as 用户
    participant SD as showDetail(包装)
    participant RD as renderDetail(包装)
    participant ORD as _origRenderDetail
    participant IT as injectDetailTabs
    participant ST as switchDetailTab
    participant TP as renderTechPanel(s)

    Note over SD: currentDetailTab='trade'
    U->>SD: 点击股票
    SD->>RD: _origShowDetail(id)
    RD->>ORD: 原逻辑写 #mainContent
    ORD-->>RD: 买卖测算整页HTML
    RD->>IT: 注入Tab栏+包pane
    IT->>IT: #tab-trade=原内容; 建3个空pane
    IT->>IT: 按 currentDetailTab 显隐(→trade)

    U->>ST: 点击"技术面"
    ST->>ST: currentDetailTab='tech'
    ST->>ST: 隐藏#tab-trade; 显示#tab-tech
    ST->>TP: renderTechPanel(s)
    TP->>TP: 用 MOCK_TECH 填 #tab-tech
    ST->>ST: scrollTo(0,0)

    U->>ST: 点击"买卖测算"
    ST->>ST: currentDetailTab='trade'
    ST->>ST: 显示#tab-trade(不重渲染,保留输入)
    ST->>ST: scrollTo(0,0)

    Note over U,TP: switchMode(id,side,mode) 也经 renderDetail 包装链<br/>重渲染后 currentDetailTab 仍为'trade'，买卖测算交互无影响
```

**关键不变量**：
- 进入任意股票（`showDetail`）→ 默认停在"买卖测算"Tab。
- 切到 `tech/fund/sent` → 仅显隐 + 渲染对应面板（无状态 mock）。
- 切回 `trade` → **不重渲染**，仅显示并滚动到顶部，买卖测算内部输入框 / 模式 / reset 全部保留。
- `onInputChange` / `back` 按钮不调用 `renderDetail`，Tab 栏与买卖测算状态均不受影响。

---

### 5. 任务列表（有序、含依赖）—— 见 Part B

### 6. 依赖包列表
**无**（纯 vanilla JS，沿用现有栈，无 npm 包 / 无 CDN）。

### 7. 共享知识（跨文件约定）
- **全局变量命名**沿用 camelCase：`currentDetailTab`（类比 `currentStockId` / `sgViewMode` / `homeView`）。
- **Mock 常量命名**沿用 UPPER_CASE：`MOCK_TECH` / `MOCK_FUNDAMENTAL` / `MOCK_SENTIMENT`（类比 `REAL_STOCK_DATA`）。
- **面板渲染函数**统一签名 `renderXxxPanel(s)`，接收当前股票 `s`（`allStocks.find(x => x.id === currentStockId)`），写入指定容器 id——与现有 `updateXxx(s)` 模式一致。
- **示例角标 css class 约定**：`.example-badge`（灰色小角标，文案"示例"）；空态 / 无数据统一正文"示例数据·待接入"。
- **港股判定**：`s.market === 'HK'`（PRD 字段为 `'A' | 'HK'`，symbol 以 `.HK` 结尾）→ 北向资金显示"—"。
- **Tab 切换滚动行为**：`switchDetailTab` 统一 `document.querySelector('.main').scrollTop = 0`（`.main` 是滚动容器，class `.main` 有 `overflow-y:auto`）——满足"不保留滚动位置 / 切回买卖测算回到顶部"。
- **子模块全部平铺不折叠**（决策⑥）；**K线周期 / 指标控件渲染为 `disabled` 示例态**（决策⑦）。
- **降级风格**：与现有"港股显 —"一致，克制、不报错不弹窗，灰色占位 + 角标。

### 8. 待明确事项
1. **方案 A 是否可接受**：本设计采用运行时包装 `renderDetail` / `showDetail`（零改动 detail.js）。若 PM 不接受"魔法式包装"，降级为方案 B（改 detail.js 模板 1 处）——风险低、易维护，但违反"只新增文件"原则。请 PM 拍板。
2. **港股字段**：默认用 `s.market === 'HK'` 判港股北向"—"。若 real_data 实际字段名不同，请告知。
3. **示例角标文案**：建议卡片内小角标统一写"示例"，空态正文写"示例数据·待接入"（分别对应决策⑧与①）。如要统一为单一文案请确认。
4. **非买卖测算面板是否每次点击重渲染**：本设计建议"是"（无状态、开销可忽略，且保证示例数据一致）。如要求首次渲染后缓存 DOM 请告知。

---

## Part B：任务分解（T1–T8，按实现顺序）

### T1 基础设施：全局 Tab 状态 + 外壳 script 行
- **Source Files**：`prototype.html`（第 31 行 `js/detail.js` 之后加 `<script src="js/panels.js"></script>`）、`js/panels.js`（新建骨架：声明 `let currentDetailTab = 'trade';` + 两个原函数包装占位 + 文件头注释）
- **Dependencies**：无
- **Priority**：P0

### T2 Tab 栏渲染 + switchDetailTab + 注入逻辑
- **Source Files**：`js/panels.js`（`injectDetailTabs()`、`renderDetailTabBar(active)`、`switchDetailTab(tab)`、包装 `showDetail` / `renderDetail`）
- **Dependencies**：T1
- **Priority**：P0

### T3 技术面面板 + mock
- **Source Files**：`js/panels.js`（`MOCK_TECH`、`renderTechPanel(s)`、K线占位区 + 买卖资金分析子模块）
- **Dependencies**：T2
- **Priority**：P1

### T4 基本面面板 + mock
- **Source Files**：`js/panels.js`（`MOCK_FUNDAMENTAL`、`renderFundamentalPanel(s)`、财报 / 行业 / 政策子模块）
- **Dependencies**：T2
- **Priority**：P1

### T5 情绪面面板 + mock
- **Source Files**：`js/panels.js`（`MOCK_SENTIMENT`、`renderSentimentPanel(s)`、新闻 / 热度子模块）
- **Dependencies**：T2
- **Priority**：P1

### T6 降级 / 空态 / 示例角标统一
- **Source Files**：`js/panels.js`（`renderPlaceholderCard()` 统一工具 + 港股北向"—" + 全站示例角标接入 T3/T4/T5）
- **Dependencies**：T3, T4, T5
- **Priority**：P1

### T7 样式补充
- **Source Files**：`styles.css`（新增 `.detail-tabbar` / `.detail-tab-btn` / `.detail-tab-btn.active` / `.detail-tab-pane` / `.example-badge` / `.panel-card` 等；复用 `section-box` / `section-title` / `metric-tag` / `note`）
- **Dependencies**：T2（可与 T3–T5 并行）
- **Priority**：P2

### T8 接线验证
- **Source Files**：`prototype.html`（浏览器验证；如需微调回 `js/panels.js` / `styles.css`）
- **Dependencies**：T3, T4, T5, T6, T7
- **Priority**：P0
- **验证清单**：① 默认进入买卖测算且 Tab 栏在顶部 ② 点技术面 / 基本面 / 情绪面切换整页、买卖测算输入 / 模式 / reset 不受影响 ③ 切回买卖测算回到顶部且输入保留 ④ 空态显示"示例数据·待接入" ⑤ 港股（09988.HK / 01810.HK）北向显示"—"

### 任务依赖图（Mermaid）
```mermaid
graph TD
    T1[T1 基础设施: 全局Tab状态+外壳script] --> T2[T2 Tab栏+switchDetailTab+注入]
    T2 --> T3[T3 技术面面板+mock]
    T2 --> T4[T4 基本面面板+mock]
    T2 --> T5[T5 情绪面面板+mock]
    T2 --> T7[T7 样式补充]
    T3 --> T6[T6 降级/空态/示例角标统一]
    T4 --> T6
    T5 --> T6
    T6 --> T8[T8 接线验证]
    T7 --> T8
```

---

## 设计结论
增量方案已就绪，可进入工程师实现。（推荐方案 A：运行时包装 `showDetail`/`renderDetail` 注入 Tab 栏，detail.js 零改动；若 PM 不接受包装魔法则降级方案 B。）
