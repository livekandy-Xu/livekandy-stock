# StockInsight · 详情页三面板 v1 增量架构设计

> 架构师：高见远（Bob）｜ 增量设计（基于 P0 基线，复用 Tab 注入基础设施）
> 输入：PM 许清楚 `v1_panel_design.md` + 现有 `js/panels.js` / `detail.js` / `state.js` / `sixgate.js` / `intrinsic.js` + `real_data.js` 实测 + `styles.css`
> 技术栈：原生多文件 HTML 原型（classic `<script src>` 顺序加载，共享全局作用域，函数声明即全局函数）

---

## 0. 关键数据盘点修正（必读，已实测核实）

通过 Node 脚本实测 `real_data.js`（共 14 只）确认以下与 PM 设计文档口径**不一致**的关键事实，已在 §9 列明待确认项：

| 维度 | PM 文档假设（v1_panel_design.md §0.3） | 实测真实情况 | 影响 |
|---|---|---|---|
| `price_history` 字段 | 仅 `{dates:[], closes:[]}`，**无开高低量** | 全部 14 只实际含 `dates / closes / highs / lows`（高≥收≥低 恒成立，无 null/非正） | KDJ 应改用**真实 highs/lows**；周/月线聚合可得真实高低；主图仍按决策#1画收盘价线/面积图（不伪造 OHLC） |
| 贵州茅台 600519.SH | 作为"带 sixgate 的 A 股"举例 | **不在数据集** | 文中 A 股示例改用"比亚迪 002594.SZ" |
| 带 sixgate 的 A 股 | 12 只 | 实测 12 只（id 1-4,6-11,13,14；含比亚迪/中国平安/伊利/药明/恒瑞/同花顺/富安娜/三七/阳光电源等），均同时有 `price_history` | 基本面"财报质量卡"对这 12 只可全真实渲染 |
| 港股 | 阿里/小米，sixgate 缺失、pb=0 | 实测阿里 09988.HK、小米 01810.HK：`sixgate=null`、`pb=0`、`dps_ttm=0`、`dividend_yield=0`，但**有 price_history（含 highs/lows）**、`annual_financials`、`dividends` | 技术面港股可全真实；基本面财报质量卡灰卡、PB/分红显"—" |
| 成交量 | 无 | `price_history` 无 `volumes` 字段（实测 `has_volumes=false`） | 成交量副图灰卡"成交量·待接入"，预留 `s.price_history.volumes` |
| 行业/政策/资金/新闻/热度 | 无字段 | 全部未定义（`industry`/`policy`/`capital_flow`/`news`/`heat` 均不存在） | 纯占位 + 预留槽位，不编估算 |

**结论**：技术面（依赖 price_history）14 只均可真实渲染；基本面"财报质量/六关"仅 A 股真实、港股占位；情绪/行业/政策/资金全占位。

---

## 1. 实现方案 + 框架选型

### 1.1 框架选型
- **沿用原生栈**：无构建工具、无 npm、无打包。`prototype.html` 已按 `real_data.js → state.js → detail.js → sixgate.js → intrinsic.js → panels.js` 顺序 `<script src>` 加载；`panels.js` 在 `detail.js` 之后运行时包装 `showDetail`/`renderDetail`，注入 4 个 Tab。v1 不改动加载顺序、不引入任何依赖。
- **无图表库**：明确不引入 echarts/d3/highcharts。K线主图与迷你趋势图一律**内联 SVG 手绘**（坐标映射 + `<path>`/`<polyline>`/`<circle>` 自生成）。
- **复用优先（v1 不新建文件）**：所有新增逻辑落在 `js/panels.js` 内——新增计算函数 + SVG 工具 + 改造 `renderTechPanel`/`renderFundamentalPanel`/`renderSentimentPanel`；`styles.css` 仅追加少量 class；`prototype.html` 不动。

### 1.2 复用清单（v1 必须复用，不重写）
- **Tab 基础设施**：`_origShowDetail` / `_origRenderDetail` / `injectDetailTabs` / `showDetailPane` / `switchDetailTab` / `currentDetailTab` —— 零改动。
- **P0 占位 helper**：`renderPlaceholderCard` / `renderPercentBar` / `renderSkeletonBars` / `renderSkeletonMini` / `renderMetricPlaceholder` —— 占位与骨架沿用。
- **既有计算（不重算）**：`calcSixGate(s)`（返回 `gates/overall/noData/...`）、`calcIntrinsicValues(s)`（返回含"综合估值(中位数)"的 `results` 数组）。v1 仅"取数"，不重实现六关/估值逻辑。
- **既有样式**：`.panel-card` `.detail-tab-btn` `.flow-row` `.news-*` `.stance-*` `.skel-*` `.ma-line.ma5/.ma10/.ma20` `.metric-tag` `.placeholder-empty` 等全部复用。

### 1.3 SVG 手绘方案（概述）
- K线主图 = **收盘价面积/折线图**：`x` 轴映射交易日序号，`y` 轴映射收盘价，自动标出区间最高/最低点（圆点+标签）、当前价水平参考线（虚线+右标签）、区间涨跌幅摘要。
- 周/月线由日线聚合（尾部切片或按周/月重采样），全量≈7 年（2019–2026）。
- MA5/10/20 真实滑动均值折线叠加（色：红/绿/蓝，复用 P0 legend 语义：MA5 `#e74c3c`、MA10 `#27ae60`、MA20 `#4e9af1`）。
- 涨跌配色沿用 A 股语义：`.up`=红(涨/高/正/低估)、`.down`=绿(跌/低/负/高估)、`.flat`=灰。
- 详细坐标映射公式见 §3.2。

---

## 2. 文件清单

| 文件 | 动作 | v1 改动说明 |
|---|---|---|
| `js/panels.js` | **改（核心）** | ① 新增计算层：`aggPeriod` `calcMA` `calcRSI` `calcMACD` `calcKDJ` `findExtremes`；② 新增 SVG 工具：`renderLineChartSVG` `renderMiniTrendSVG`；③ 新增交互：`switchTechPeriod(p)`；④ 改造 `renderTechPanel`/`renderFundamentalPanel`/`renderSentimentPanel`；⑤ 内部拆分 `renderTechKline(s)`（K线+指标+周期）便于周期切换局部重绘 |
| `styles.css` | **仅追加** | 新增少量 class：`.tech-kline-svg` 系列、`.period-bar/.period-btn/.period-btn.active`、`.indicator-card/.indicator-val/.indicator-tag/.rsi-overbought/.rsi-oversold/.macd-gold/.macd-dead`、`.ma-arrange`、`.div-mini-bar` 等（详见 §5 T5） |
| `prototype.html` | 不改 | Tab 注入基础设施已就位 |
| `js/detail.js` `js/state.js` `js/sixgate.js` `js/intrinsic.js` `real_data.js` | 不改 | 仅被调用，签名已对齐 |

**是否新建文件**：不新建。所有 v1 逻辑集中在 `panels.js` + `styles.css` 追加，理由：(a) 维持"单文件增量、共享全局作用域"的项目约定；(b) 计算函数均为纯函数、与渲染强耦合于同一面板，拆分反而增加跨文件协调成本；(c) 若未来 SVG 工具膨胀（>150 行）可考虑抽 `js/chart.js`，但 v1 规模不需要。

---

## 3. 数据结构 / 接口

### 3.1 计算函数签名（纯函数，入参为数组，返回对齐数组）

```js
// 周期聚合：返回 {dates, closes, highs?, lows?}（highs/lows 仅在源数据存在时返回，供 KDJ/周月聚合使用）
//   period ∈ '1m'(≈近21交易日) | '1y'(≈近250) | 'all'(全量) | 'week'(按周重采样) | 'month'(按月重采样)
//   切片类(1m/1y/all)直接尾部/全量切片并同步切 highs/lows；
//   周线：按 ISO 周分组，取每"最后交易日"收盘，周 high=组内 highs 最大、low=组内 lows 最小；
//   月线：按 YYYY-MM 分组，取每月最后交易日收盘，月 high/low 同理。
function aggPeriod(dates, closes, highs, lows, period) -> {dates:[], closes:[], highs?:[], lows?:[]}

// 简单移动均线：返回与 closes 等长数组，前 n-1 位为 null（warmup）
function calcMA(closes, n) -> number[]|null[]

// RSI(14)，Wilder 平滑：
//   d[i]=closes[i]-closes[i-1]；首 avgGain/avgLoss=前 n 个 d 的正/负均值；
//   递推 avgGain=(prev*(n-1)+max(d,0))/n；RSI=avgLoss==0?100:100-100/(1+avgGain/avgLoss)
function calcRSI(closes, n=14) -> number[]|null[]

// MACD(12,26,9)：
//   EMA(N)：k=2/(N+1)，EMA[i]=price[i]*k+EMA[i-1]*(1-k)，EMA[0]=price[0]
//   DIF=EMA(12)-EMA(26)；DEA=EMA(DIF,9)；BAR=2*(DIF-DEA)（标准 2×）
function calcMACD(closes, fast=12, slow=26, signal=9) -> {dif:[], dea:[], macd:[]}

// KDJ(9,3,3)：
//   若提供 highs/lows → RSV=100*(C_i-L_n)/(H_n-L_n)，L_n/H_n=窗口[n]内 lows/highs 极值（真实，推荐）；
//   若缺失 → 回退 RSV=100*(C_i-minC)/(maxC-minC)（窗口内 closes 极值近似，PM 文档口径，作为降级）；
//   K[i]=(2/3)*K[i-1]+(1/3)*RSV[i]（K[0]=50）；D[i]=(2/3)*D[i-1]+(1/3)*K[i]；J[i]=3*K[i]-2*D[i]
function calcKDJ(closes, n=9, k=3, d=3, highs?, lows?) -> {k:[], d:[], j:[]}

// 极值与区间统计（供 SVG 标注 + 区间涨跌幅）
//   返回 { max:{i,val,date}, min:{i,val,date}, latest:{i,val,date}, changePct:((末-首)/首*100) }
function findExtremes(closes, dates) -> {max,min,latest,changePct}
```

### 3.2 SVG 图工具签名 + 坐标映射公式

```js
// 主图：收盘价面积/折线图，内联 SVG 字符串（viewBox 680×240）
//   opts: { showMA?:{ma5,ma10,ma20}, title? }
//   返回 <svg ...>...</svg> 字符串（含 area path + line polyline + MA polylines +
//   最高/最低 circle+label + 当前价虚线 + y轴价格刻度 + x轴日期刻度）
function renderLineChartSVG({dates, closes, currency, period, highs?, lows?, opts?}) -> string

// 迷你趋势图（无坐标轴 sparkline），用于情绪面热度占位
//   values:number[]；返回 <svg viewBox="0 0 120 40"> 单 polyline 字符串
function renderMiniTrendSVG(values, opts?) -> string
```

**坐标映射公式（renderLineChartSVG 内部）**：
```
常量：W=680, H=240, PAD_L=48, PAD_R=56, PAD_T=16, PAD_B=28
      PW = W-PAD_L-PAD_R = 576   (绘图区宽)
      PH = H-PAD_T-PAD_B = 196   (绘图区高)
N = closes.length
x(i) = PAD_L + (N<=1 ? 0 : i/(N-1) * PW)              // 交易日→x
vMin = min(closes); vMax = max(closes)
pad  = (vMax - vMin) * 0.06                           // 上下留白 6%
lo = vMin - pad; hi = vMax + pad
y(v) = PAD_T + (1 - (v - lo)/(hi - lo)) * PH          // 价格→y（高在上）
面积 path：M x(0) y(c0) L x(1) y(c1) … L x(N-1) y(cN-1)
           L x(N-1) (PAD_T+PH) L x(0) (PAD_T+PH) Z   → fill="url(#areaGrad)"
折线 polyline：points="x(0),y(c0) x(1),y(c1) …"
最高点：idxHi=argmax(closes) → <circle cx=x(idxHi) cy=y(max) r=3> + 文本"最高 ¥max"
最低点：idxLo=argmin(closes) → <circle …> + 文本"最低 ¥min"
当前价参考线：yCur=y(closes[N-1]) → 水平虚线 PAD_L→PAD_L+PW，右侧标签"现价 ¥cur"
y轴刻度：在 lo/mid/hi 三处画水平 gridline + 价格文本（保留 2 位小数，前缀 currency）
x轴刻度：首/25%/50%/75%/尾 5 个日期文本（YYYY-MM-DD 或 MM-DD）
MA 折线：对 ma5/ma10/ma20 分别计算 points（跳过 null），描边色 MA5=#e74c3c / MA10=#27ae60 / MA20=#4e9af1
```
> 注：主图严格按决策#1为"价格走势（基于收盘价）"，**不绘制 OHLC 蜡烛**；`highs/lows` 仅用于 KDJ 与周/月聚合，不在主图伪造影线（如需可二次确认增画"高-低区间带"，非必需）。

### 3.3 三面板渲染函数签名（改造后）

```js
// 技术面：真实 K线(SVG) + MA叠加 + 周期切换 + RSI/MACD/KDJ卡片 + 成交量占位 + 资金占位
function renderTechPanel(s)                       // 入口（由 showDetailPane 调用，读 currentTechPeriod）
function renderTechKline(s)                       // 内部：K线区 + 指标卡（周期切换时仅重绘此块）
function switchTechPeriod(period)                 // 周期按钮 onclick：置 currentTechPeriod 后 renderTechPanel(s)

// 基本面：真实估值卡 + sixgate财报质量(A股真实/港股占位) + 六关联动 + 分红 + 行业/政策占位
function renderFundamentalPanel(s)

// 情绪面：结构化占位（保留专业骨架 + 数据槽位 s.news / s.heat）
function renderSentimentPanel(s)
```

### 3.4 DOM 容器 id 与 v1 新增子区块

沿用 P0 容器，v1 仅在其内新增子区块（id 以 `v1-` 前缀避免与 P0 冲突）：

| 面板 | P0 容器（沿用） | v1 新增子区块 id / class | 说明 |
|---|---|---|---|
| 技术面 | `#tab-tech` → `#techKline` `#techCapital` | `#techKline` 内：`.kline-chart-wrap`(内嵌 `<svg>`)；`.period-bar`(5按钮，激活态 `.period-btn.active`)；`.kline-ma-legend`(复用 `.ma-line.ma5/10/20`)；`.kline-summary`(最高/最低/现价/区间涨跌%)；`.kline-indicators`(`.indicator-card`×3：RSI/MACD/KDJ)；`#techVolume`(成交量·待接入灰卡，预留 `s.price_history.volumes`) | 周期切换仅重绘 `#techKline` 内容 |
| 基本面 | `#tab-fund` → `#fundFinancials` `#fundIndustry` `#fundPolicy` | `#fundFinancials` 内：`#fundValuation`(PE/PB/EPS/股息率/市值 + 六关阈值达标态)、`#fundSixgate`(财报质量卡 A股真实/港股灰卡)、`#fundLinkage`(六关联动：综合内在价值偏离% + 安全边际verdict + 六关综合一句话 + 悲观价偏离)、`#fundDividend`(股息率/每股分红 + 近5年分红迷你柱状 `.div-mini-bar` + 连续分红N年) | `calcSixGate`/`calcIntrinsicValues` 仅取数 |
| 情绪面 | `#tab-sent` → `#sentNews` `#sentHeat` | `#sentNews`：保留 `news-item` 列表 + `.news-*` 分布占比条；`#sentHeat`：保留 `skel-mini` 趋势占位 + 排名占位 + 多空占比条；均加"待接入数据源"注释与槽位 `s.news`/`s.heat` | 未来接源即替换占位为真实渲染，结构不变 |

### 3.5 数据结构契约（取值来源）

```js
// A) price_history（实测含 highs/lows，v1 主图只用 closes，KDJ/聚合用 highs/lows）
s.price_history = { dates:[str], closes:[num], highs:[num], lows:[num], volumes?:[num] /*预留*/ }

// B) 六关联动取数（复用 calcSixGate / calcIntrinsicValues，不重算）
const six = calcSixGate(s);
  six.noData            // bool：港股/未拉取 → true
  six.overall           // {text:'通过'|'灰色地带'|'未通过', cls:'sg-pass'|'sg-warn'|'sg-fail'}
  six.gates[4]          // 第五关安全边际：.verdict.text('便宜'|'偏贵') .verdict.cls .scenario{pP,pB,pO}(悲观/中性/乐观价偏离%)
  six.gates[1].metrics  // 第二关：ROE/毛利率/净利率/OCF/资本开支/负债率（含 .status: pass|warn|fail|na，供财报质量卡着色）
  six.gates[4].metrics  // 第五关：PE/PB/股息率/FCF收益率（status 供估值卡"六关阈值达标态"着色）
const ivs = calcIntrinsicValues(s);
  const comp = ivs.find(r => r.name.includes('综合估值'));  // { iv, devPct, verdict:{text,cls} }

// C) 情绪面数据槽位（v1 全空，仅预留）
s.news  = [{title, sentiment:'正面'|'中性'|'负面', time, url}]   // 未来 a-stock-data / westock
s.heat  = { searchTrend:[num], discussTrend:[num], rank:num, socialBullBear:{bull:num,bear:num} }

// D) 行业/政策槽位
s.industry = { tags:[str], pePercentile?, pbPercentile?, prosperity?, comparables:[str] }  // 预留
s.policy   = { timeline:[{date,text}], stance:'利好'|'中性'|'利空' }                        // 预留
```

### 3.6 结构图（Mermaid classDiagram，另存 `class-diagram.mermaid`）

```mermaid
classDiagram
    class TechCompute {
        +aggPeriod(dates, closes, highs, lows, period) dict
        +calcMA(closes, n) num[]
        +calcRSI(closes, n) num[]
        +calcMACD(closes, fast, slow, signal) dict
        +calcKDJ(closes, n, k, d, highs, lows) dict
        +findExtremes(closes, dates) dict
    }
    class SVGChart {
        +renderLineChartSVG(opts) string
        +renderMiniTrendSVG(values, opts) string
    }
    class Panels {
        +renderTechPanel(s)
        +renderTechKline(s)
        +switchTechPeriod(period)
        +renderFundamentalPanel(s)
        +renderSentimentPanel(s)
        -currentTechPeriod: string
    }
    class PriceHistory {
        dates: string[]
        closes: number[]
        highs: number[]
        lows: number[]
        volumes: number$ optional$
    }
    class SixGateResult {
        noData: bool
        overall: dict
        gates: Gate[6]
    }
    class IntrinsicResult {
        results: Model[]
        +find(综合估值)
    }
    class SentimentSlots {
        news: News[]
        heat: Heat
    }
    Panels ..> TechCompute : 调用
    Panels ..> SVGChart : 调用
    Panels ..> SixGateResult : calcSixGate(s)
    Panels ..> IntrinsicResult : calcIntrinsicValues(s)
    Panels ..> SentimentSlots : 读取槽位
    PriceHistory <.. TechCompute : 输入
```

---

## 4. 程序调用流程（时序）

### 4.1 时序图（另存 `sequence-diagram.mermaid`）

```mermaid
sequenceDiagram
    participant U as 用户
    participant T as switchDetailTab
    participant P as showDetailPane
    participant TP as renderTechPanel/renderTechKline
    participant C as TechCompute(aggPeriod/MA/RSI/MACD/KDJ)
    participant S as SVGChart(renderLineChartSVG)
    participant FP as renderFundamentalPanel
    participant G as calcSixGate/calcIntrinsicValues

    U->>T: switchDetailTab('tech')
    T->>P: showDetailPane('tech', s)
    P->>TP: renderTechPanel(s)  %% 读 currentTechPeriod(默认'1y')
    TP->>C: aggPeriod(dates,closes,highs,lows,'1y')
    C-->>TP: {dates,closes,highs,lows}(切片)
    TP->>C: calcMA(×3) / calcRSI / calcMACD / calcKDJ(highs,lows)
    C-->>TP: MA[]/RSI[]/MACD{}/KDJ{}
    TP->>S: renderLineChartSVG({dates,closes,currency,period,highs,lows})
    S-->>TP: SVG字符串
    TP-->>P: 写入 #techKline(.kline-chart-wrap/.kline-indicators)
    P-->>U: 技术面渲染完成

    Note over U,TP: 周期切换（仅重算重绘 K线区，不破坏买卖测算）
    U->>TP: switchTechPeriod('week')  %% 按钮 onclick
    TP->>C: aggPeriod(...,'week')
    C-->>TP: 周线聚合
    TP->>C: 重算 MA/RSI/MACD/KDJ
    TP->>S: renderLineChartSVG(周线)
    TP-->>P: 重写 #techKline 内容（当前激活按钮高亮）

    U->>T: switchDetailTab('fund')
    T->>P: showDetailPane('fund', s)
    P->>FP: renderFundamentalPanel(s)
    FP->>G: calcSixGate(s) → six
    FP->>G: calcIntrinsicValues(s) → ivs
    G-->>FP: six.overall / six.gates[4].verdict / comp.devPct
    FP-->>P: 写入 #fundValuation/#fundSixgate/#fundLinkage/#fundDividend

    Note over T,P: 不变量：切回 'trade' 仅 display 切换 + scrollTop=0，永不重渲染买卖测算
```

### 4.2 关键流程说明
1. **技术面调用链**：`switchDetailTab('tech')` → `showDetailPane` → `renderTechPanel(s)`（读全局 `currentTechPeriod`，默认 `'1y'`）→ `aggPeriod` 切片 → `calcMA`/`calcRSI`/`calcMACD`/`calcKDJ` → `renderLineChartSVG` 生成主图 → 写 `#techKline`。
2. **周期切换重算**：周期按钮 `onclick="switchTechPeriod('week')"` → 置 `currentTechPeriod` → 调 `renderTechPanel(s)` 整体重渲染（指标随周期变化，符合直觉；面板无状态）。**可优化**（非必需）：仅重绘 `#techKline` 子块（`renderTechKline`），资金卡不变。
3. **基本面联动**：`renderFundamentalPanel(s)` 调 `calcSixGate(s)` 取 `overall`/`gates[4]`（安全边际 verdict + 三情景 `pP`）、`gates[1].metrics`（财报质量着色）、`gates[4].metrics`（估值阈值着色）；调 `calcIntrinsicValues(s)` 取 `comp=find('综合估值')` 的 `devPct`。**不重渲染六关全表**（决策#4）。
4. **复用不变量**：`switchDetailTab('trade')` 只做 `display` 显隐 + `scrollTop=0`，`renderDetail` 不重跑，`buy_price/sell_price/模式/reset` 状态由 DOM 直接保留（P0 约定，v1 严守）。

---

## 5. 任务列表（有序 + 依赖 + 优先级）

> 说明：本增量方案为**单文件扩展**（仅改 `panels.js` + 追加 `styles.css`），无构建/脚手架，故通用"≤5 任务/每任务≥3 文件"的绿野规则在此**不适用**，按主理人指定的功能模块拆 T1–T7，每个任务对应一个内聚模块。

| Task | 名称 | 源文件 | 依赖 | 优先级 | 交付要点 |
|---|---|---|---|---|---|
| **T1** | 计算层 + SVG 图工具 | `js/panels.js` | 无 | **P0** | 实现 `aggPeriod`/`calcMA`/`calcRSI`/`calcMACD`/`calcKDJ`/`findExtremes` + `renderLineChartSVG`/`renderMiniTrendSVG`；`currentTechPeriod` 全局变量；单元可在 Node 直接验证 |
| **T2** | 技术面 `renderTechPanel` 真实化 | `js/panels.js` + `styles.css`(T5 配合) | T1 | **P0** | `renderTechKline`：SVG K线(最高/最低/现价线/区间涨跌%) + MA5/10/20叠加 + 周期5按钮(`switchTechPeriod`) + RSI/MACD/KDJ 卡片(金叉/死叉/超买超卖) + 成交量灰卡 + 资金结构占位(港股北向"—") |
| **T3** | 基本面 `renderFundamentalPanel` 真实化 | `js/panels.js` | 无（复用 `calcSixGate`/`calcIntrinsicValues`） | **P0** | `#fundValuation`(PE/PB/EPS/股息率/市值+六关阈值达标态) + `#fundSixgate`(A股真实/港股灰卡) + `#fundLinkage`(devPct+verdict+overall+pP) + `#fundDividend`(股息率/每股分红+近5年迷你柱状+连续N年) + `#fundIndustry`/`#fundPolicy` 占位槽位 |
| **T4** | 情绪面 `renderSentimentPanel` 结构化占位增强 | `js/panels.js` | 无 | P1 | 保留 `news-item`/`.news-*` 分布/热度骨架；加 `s.news`/`s.heat` 槽位读取（有则渲染、无则占位）；不编估算 |
| **T5** | 样式补充 | `styles.css` | T1,T2 | P1 | 追加：SVG 图样式(`.tech-kline-svg` 及 area/line/dot/ref-line/axis)、`.period-bar/.period-btn(.active)`、`.indicator-card/.indicator-val/.indicator-tag/.rsi-overbought/.rsi-oversold/.macd-gold/.macd-dead`、`.ma-arrange`(多/空头排列)、`.div-mini-bar` |
| **T6** | 港股 / 无数据降级验证 | `js/panels.js`(逻辑) + 手测 | T2,T3 | P1 | 阿里/小米：sixgate 缺失→财报质量灰卡；`pb=0`→PB 项"—"；`dps=0`→分红"—"+DDM不适用；北向"—"；技术面港股 K线/指标全真实；custom 股无 `price_history`→"暂无历史数据，K线无法绘制"灰卡 |
| **T7** | 接线验证 | 浏览器/Node | T2,T3,T4,T5,T6 | **P0** | 验证 `switchDetailTab`→`renderXxxPanel` 调用链；周期切换重算；买卖测算不被破坏；全程无 console error |

---

## 6. 任务依赖图（Mermaid graph）

```mermaid
graph TD
    T1[T1 计算层+SVG工具]
    T2[T2 技术面真实化]
    T3[T3 基本面真实化]
    T4[T4 情绪面占位增强]
    T5[T5 样式补充]
    T6[T6 港股/无数据降级]
    T7[T7 接线验证]

    T1 --> T2
    T1 --> T5
    T2 --> T5
    T2 --> T6
    T3 --> T6
    T4 --> T7
    T5 --> T7
    T6 --> T7
    T2 --> T7
    T3 --> T7
```

---

## 7. 依赖包列表

**无。** 纯 vanilla JS（含内联 SVG 手绘），不引入任何第三方库/构建工具。

---

## 8. 共享知识（跨文件约定）

- **命名**：计算/渲染函数 camelCase；常量 UPPER_CASE（`PERIOD_1M='1m'` 等）；SVG 工具函数统一**返回字符串**（直接 `.innerHTML =` 注入）。
- **港股判定**：`const isHK = String(s.market).toLowerCase()==='hk' || String(s.symbol).toUpperCase().endsWith('.HK');`（沿用 P0 `renderTechPanel` 写法）。
- **涨跌配色（A股语义）**：`.up`=红(涨/高/正/低估) `.down`=绿(跌/低/负/高估) `.flat`=灰；MA 色 MA5=#e74c3c / MA10=#27ae60 / MA20=#4e9af1（复用 `.ma5/.ma10/.ma20`）。
- **复用 helper**：占位/骨架一律走 `renderPlaceholderCard`/`renderPercentBar`/`renderSkeletonBars`/`renderSkeletonMini`/`renderMetricPlaceholder`；降级风格"示例数据·待接入"/"—"与 P0 一致。
- **不编造假数字**：所有【结构化占位】项仅显示结构骨架 + "待接入"，不得填估算值（决策#7、PM §3）。
- **联动取数不重算**：六关/内在价值一律经 `calcSixGate(s)`/`calcIntrinsicValues(s)` 取，禁止在 v1 内重新实现六关逻辑或估值模型。
- **周期常量**：`currentTechPeriod` 合法值 `'1m'|'1y'|'all'|'week'|'month'`，默认 `'1y'`。
- **无 price_history 降级**：`!s.price_history || !s.price_history.closes || closes.length<2` → 灰卡"暂无历史数据，K线无法绘制"（决策#2）。

---

## 9. 待明确事项（需 PM / 用户拍板）

1. **【高优先级·数据口径冲突】`highs`/`lows` 是否启用？** PM 文档 §0.3 写"无开高低量"，但实测全部 14 只 `price_history` 均含真实 `highs`/`lows`。我的默认设计：**K线主图仍按决策#1画收盘价线/面积图（不伪造 OHLC）**，但 **KDJ 的 RSV 改用真实 highs/lows（更准）**、**周/月线聚合取真实周/月高低**，并在 `calcKDJ` 保留"closes 极值近似"作为 highs/lows 缺失时的回退。请确认是否接受此增强（推荐），还是严格坚持纯 closes（则 KDJ 用近似、周月聚合高低缺失）。
2. **示例标的更正**：文中 A 股示例由"贵州茅台 600519.SH"（不在数据集）改为"比亚迪 002594.SZ"（带 sixgate + price_history 的真实 A 股）。
3. **主图是否增画"高-低区间带"？** 决策#1定为收盘价线/面积图。若希望主图叠加半透明竖线表示每日高-低区间（用真实 highs/lows，非蜡烛），需确认；默认不做（保持简洁、避免与"基于收盘价"标签冲突）。
4. **MA 多/空头排列提示口径**：默认用最后一根 MA5/MA10/MA20 大小关系（MA5>MA10>MA20→多头排列；相反→空头；其余→交织），仅作展示标签，是否需标注"粘合"待确认。
5. **周期切换重绘范围**：默认"周期切换 → 整体重渲染技术面板"（指标随周期变化，符合直觉，面板无状态）。若希望"仅重绘 K线子块、指标固定用全量"需确认（不推荐）。
6. **六关联动卡是否展示三情景价格**：默认仅"综合内在价值偏离% + 安全边际 verdict + 六关综合一句话 + 悲观价偏离(pP)"（决策#4，不重绘六关全表）。如需把中性/乐观价也放进联动卡需确认。

---

## 设计结论

**v1 增量方案已就绪，可进入工程师实现。** 技术面（依赖 price_history，14 只全真实）、基本面（估值/六关联动/分红真实，港股财报质量占位）、情绪面（结构化占位+槽位）三块模块设计、SVG 手绘坐标公式、技术指标核心公式、DOM 容器与子区块 id、任务分解 T1–T7 及依赖均已明确；唯一阻塞项为 §9-1（highs/lows 启用口径，建议采用真实 H/L 增强 KDJ/聚合），待 PM 拍板后即可开工。
