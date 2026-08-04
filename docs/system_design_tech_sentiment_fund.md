# 系统架构设计 + 任务分解 · 技术面/情绪面/基本面增量改造

> 架构师：高见远（StockInsight）
> 日期：2026-08-03
> 对应 PRD：`prd_tech_sentiment_fund_2026-08-02.md`
> 形态约束：**纯前端 vanilla JS（无构建）** + 后端 `data_server.py`（:8090）子进程抓取，结果写入全局 `const X` JS 文件。新增代码必须保持与现有全局函数/变量范式一致，不引入打包器/框架。

---

## 1. 实现方案 + 框架选型

### 框架选型结论
**保持纯 vanilla JS，不引入任何框架/打包器。**

理由（与现有代码保持一致，且最省风险）：
1. 现有 `js/*.js` 全部为全局函数/变量范式（如 `REAL_STOCK_DATA`、`RESEARCH_REPORTS`、`renderResearchTrackCard`），入口 `prototype.html` 用 `<script>` 顺序加载。引入 React/Vite 需重写全部面板，超出本次增量改造范围。
2. 数据层是 Python 脚本子进程写回的全局 `const` 文件（与 `fetch_research_reports.py` → `js/research_reports.js` 完全一致的模式）。本次 `NEWS_COUNT`、`QUARTERLY_FINANCIALS` 沿用同一 `render_js`（原子写 + `meta.generatedAt`）契约。
3. 动量因子是**纯前端计算**（输入 `s.price_history`，无新增抓取），可写成无 DOM 依赖的纯函数（Node 可单测），不依赖任何库。
4. 后端仅新增 1 个脚本 `fetch_news_count.py` 与 1 个端点 `/api/fetch_news_count`，复用既有 akshare（EastMoney 新闻）与 `subprocess` 模式，零新依赖。

### 技术面难点与对策
- **删除 K 线**：移除 `renderTechPanel` 中对 `TK.render(s)` / `#techKline` 的调用链路，删除 `js/techkline.js`（Canvas 引擎，仅 K 线使用；`buildCD` 对 `TK` 缺失已优雅降级），`prototype.html` 移除对应 `<script>`。技术面其余卡片（资金、技术方向、价格-基本面图）保留。
- **动量因子**：纯本地计算，输入 `price_history`（closes/highs/lows/vols），输出波动率/振幅/动量/量比 + 活性分档；数据不足时逐项降级为 `null` 并展示「—」。
- **量比依赖成交量**：当前 `price_history` 未存 `vols`，由 T8 扩展后端 `fetch_prices_chunked` 补抓；补抓前量比降级为「—」。

### 架构模式
沿用「**抓取脚本（Python，子进程）→ 全局数据文件（JS）→ 面板渲染函数（vanilla）**」单向数据流；新股票初始化沿用 `initResearchTrackForStock` 的「建空位 + best-effort 异步抓取」范式。

---

## 2. 文件列表（新增 / 修改，标注 A/M）

| 文件 | 状态 | 说明 |
|---|---|---|
| `js/panels_tech.js` | M | 移除 `TK.render`/`#techKline`/`renderTechKline` 调用链与死代码；新增 `computeMomentum()` + `renderMomentumCard()` 并接入 `renderTechPanel` |
| `js/techkline.js` | **A（删除）** | Canvas K 线引擎，改造后无任何引用，整体删除；`prototype.html` 同步移除 `<script>` |
| `prototype.html` | M | 移除 `<script src="js/techkline.js">`；新增 `<script src="js/news_count.js">`、`<script src="js/quarterly_financials.js">`、`<script src="js/data_meta.js">`；新增「数据更新于」徽标容器 |
| `fetch_news_count.py` | A | 调 EastMoney 新闻（akshare `stock_news_em`），统计近 30/90 天报道数 + 抽样 3–5 条，写 `js/news_count.js` |
| `js/news_count.js` | A | 全局 `const NEWS_COUNT = {meta, bySymbol}`（前端只读） |
| `data_server.py` | M | 新增 `do_POST` 分支 `/api/fetch_news_count`（subprocess 跑脚本回传）；扩展 `fetch_prices_chunked` 捕获 `vols` 写入 `price_history` |
| `js/panels_sent.js` | M | 新增 `renderNewsCountCard(s)` 读取 `NEWS_COUNT`，接入 `renderSentimentPanel`；小红书/抖音保留「待接入」 |
| `fetch_financials.py` | M | 扩展 `sina_profit_report` 解析单季利润表（不再仅过滤 12-31），写 `QUARTERLY_FINANCIALS.bySymbol`；保留年度 `real_data.js` 行为 |
| `js/quarterly_financials.js` | A | 全局 `const QUARTERLY_FINANCIALS = {meta, bySymbol}` |
| `fetch_hk_financials.py` | M | 复用其 fetch 逻辑，扩展输出港股单季（best-effort）到 `QUARTERLY_FINANCIALS.bySymbol` |
| `js/panels_fund.js` | M | 新增 `renderQuarterlyTrackCard(s)` 读取 `QUARTERLY_FINANCIALS` + 环比 diff + `buildDisclosureLink()`，替换「近四季单季财报·待接入」占位 |
| `js/data.js` | M | 新增 `initNewsCountForStock` / `initQuarterlyForStock`，在 `addStockByCode` 中与 `initResearchTrackForStock` 并列调用 |
| `update_all_data.py` | A | 统一入口：依次跑 `fetch_financials.py`（含季度）、`fetch_research_reports.py --all`、`fetch_news_count.py --all`；写 `js/data_meta.js`（`DATA_META.generatedAt`） |
| `js/data_meta.js` | A | 全局 `const DATA_META = {generatedAt, source}`（前端「数据更新于」读取） |
| `js/app.js` 或 `js/data.js` | M | 启动时读取 `DATA_META.generatedAt` 渲染「数据更新于 YYYY-MM-DD」徽标 |

---

## 3. 数据结构与接口

### 3.1 动量因子（`computeMomentum` 输出，纯前端计算）

```jsonc
// computeMomentum(price_history, opts) -> MomentumResult
{
  "ready": true,                 // 是否有任一有效指标
  "reasons": [],                 // 降级原因数组，如 ["无成交量→量比降级"]
  "volatility": 28.4,            // 日收益波动率(%)：std(pct_change)*√252（年化）；基础为日 std
  "amplitude": 3.1,              // 平均振幅(%)：mean((high-low)/prev_close*100)
  "momentum20": 6.2,             // 近20日区间收益率(%) = (close[N-1]/close[N-20]-1)*100
  "momentum60": 14.5,            // 近60日区间收益率(%)
  "volRatio": 1.3,               // 量比 = mean(vols[N-5:])/mean(vols[N-10:N-5])；缺 vols 时为 null
  "activity": "中",              // 活性分档：高/中/低（综合分映射）
  "activityScore": 58            // 0-100 综合活性分（加权）
}
```

**函数签名**
```js
function computeMomentum(ph, opts) { /* ph = s.price_history; opts={n20:20, n60:60, weights:ACTIVITY_WEIGHTS} */ }
function renderMomentumCard(s) { /* 调用 computeMomentum，返回 HTML 字符串 */ }
```

**边界/降级**（务必实现，避免崩溃）
- `closes.length < 2` → `ready:false`，全部指标 `null`，活性 `null`。
- 波动率/振幅：需 `closes`（振幅还需 `highs/lows`）；样本不足 20 日时按实际长度计算并 `reasons` 标注。
- 动量 N 日：实际窗口 `w = min(N, len-1)`；若 `w < 5` → 该指标 `null`。
- 量比：需 `vols` 且 `len >= 10`；否则 `null` 并标注「无成交量数据」（T8 补抓后自动生效）。
- 活性分档：综合分 = 各子指标归一化按 `ACTIVITY_WEIGHTS` 加权；某子指标 `null` 时按权重剔除后归一化。

### 3.2 `NEWS_COUNT`（情绪面·新闻量代理，EastMoney）

```jsonc
// const NEWS_COUNT = { meta, bySymbol }
{
  "meta": { "generatedAt": "2026-08-03T10:20:00", "source": "EastMoney 新闻搜索", "total": 16, "withData": 12, "empty": 4 },
  "bySymbol": {
    "002594.SZ": {
      "count30": 12,            // 近30天报道数
      "count90": 35,            // 近90天报道数
      "trend": "up",            // 30天日均 vs 90天日均：up/down/flat
      "samples": [              // 抽样 3–5 条
        { "title": "比亚迪…", "date": "2026-07-28", "source": "证券时报" }
      ],
      "fetchedAt": "2026-08-03"
    }
  }
}
```

### 3.3 `QUARTERLY_FINANCIALS`（基本面·财报跟踪）

```jsonc
// const QUARTERLY_FINANCIALS = { meta, bySymbol }
{
  "meta": { "generatedAt": "2026-08-03T10:18:00", "source": "新浪单季利润表 / 港股财报" },
  "bySymbol": {
    "002594.SZ": [
      { "period": "2026-03-31", "label": "26Q1", "revenue_yi": 1234.5, "profit_yi": 45.6,
        "yoy_revenue": 12.3, "yoy_profit": 8.9, "report_date": "2026-03-31" },
      { "period": "2025-12-31", "label": "25Q4", "revenue_yi": 1100.0, "profit_yi": 40.1,
        "yoy_revenue": 9.0, "yoy_profit": 6.5, "report_date": "2025-12-31" }
      // 降序（最新在前）；yoy = 同比（同季上年）
    ]
  }
}
```

> `yoy_revenue/yoy_profit` 由脚本按「同季上一年」配对计算（如 26Q1 对比 25Q1）；无法配对时 `null`。`report_date` 取报告期（精确披露日需额外接口，先用报告期）。

### 3.4 下载链接函数签名

```js
// 返回 { url, label }；A股走 CNInfo，港股走 HKEX 披露易
function buildDisclosureLink(symbol) {
  // A股：https://www.cninfo.com.cn/new/disclosure/stock?stockCode=<rawcode>（如 002594）
  // 港股：https://www1.hkexnews.hk/search/titlesearch.xhtml?stockId=<hk5>（如 09988）
}
```

### 3.5 新增 /api 接口

`POST /api/fetch_news_count`（`data_server.py` 新增）：
- 入参：`{ symbol, name }`（单只）或 `{ all: true }`。
- 行为：subprocess 跑 `fetch_news_count.py`，捕获其 stdout 写回的 `NEWS_COUNT.bySymbol[symbol]`（单只模式）或直接跑 `--all`（全量模式）。
- 回传（对齐 `_handle_fetch_research` 风格）：`{ ok, symbol, data }` 或 `{ ok:false, error }`。

> 季报**不新增** API：由离线 `fetch_financials.py` 直接写 `js/quarterly_financials.js`；新股票季报在下次 `update_all_data.py` 补齐（详见 T7）。

---

## 4. 程序调用流程（时序图）

### 4.1 新闻量：抓取 → 写文件 → 前端渲染
```mermaid
sequenceDiagram
  participant U as 用户/定时
  participant UA as update_all_data.py
  participant NC as fetch_news_count.py
  participant EM as EastMoney(akshare)
  participant FS as news_count.js
  participant FE as panels_sent.js
  U->>UA: 运行统一刷新
  UA->>NC: subprocess 跑 --all
  loop 每只股票
    NC->>EM: stock_news_em(code)
    EM-->>NC: 新闻列表(时间/来源/标题)
    NC->>NC: 统计30/90天 + 抽样3-5条
    NC->>FS: 原子写 NEWS_COUNT.bySymbol[code]
  end
  FE->>FS: 读取 NEWS_COUNT.bySymbol[sym]
  FE->>FE: renderNewsCountCard(s)
  Note over FE: 展示报道数+趋势箭头+抽样标题+来源标注
```

### 4.2 新股票初始化时序
```mermaid
sequenceDiagram
  participant UI as addStockByCode
  participant RT as initResearchTrackForStock
  participant NQ as initNewsCountForStock
  participant QF as initQuarterlyForStock
  participant API as /api/fetch_*
  participant G as 全局数据对象
  UI->>UI: 解析代码/市场/创建 stock
  UI->>RT: 建研报空位 + best-effort 异步抓
  UI->>NQ: 建 NEWS_COUNT 空位 + 异步抓(/api/fetch_news_count)
  UI->>QF: 建 QUARTERLY 空位(下次统一刷新补齐)
  NQ->>API: POST /api/fetch_news_count(若 http)
  API-->>G: 回填 NEWS_COUNT.bySymbol[sym]
  Note over G: 下次渲染即显示真实新闻量；季报待 update_all_data.py 补齐
```

---

## 5. 任务列表（按实现顺序，含依赖）

> 注：以下按 PRD 明确枚举的 **T1–T9** 任务分解（刻意超出默认 ≤5 上限以匹配需求粒度）。优先级 P0=必须，P1=应做。

### T1 · 技术面：移除 K 线 + 动量计算函数  【P0】
- **源文件**：`js/panels_tech.js`(M)、`js/techkline.js`(删除)、`prototype.html`(M)
- **依赖**：无
- **内容**：
  - 删除 `renderTechPanel` 中 `if (typeof TK !== 'undefined' && TK.render)` 分支及 `#techKline` 容器；删除死代码 `renderTechKline` / `switchTechPeriod` / `renderIndicatorRSI/MACD/KDJ` / `indicatorCard` / `renderPriceVolHint` / `renderVolumeBars` / `periodLabel`（仅 K 线使用）。
  - 删除 `js/techkline.js` 文件，`prototype.html` 移除对应 `<script>`。
  - 新增纯函数 `computeMomentum(ph, opts)`（见 §3.1，含边界降级）。

### T2 · 技术面：动量卡片渲染  【P0】
- **源文件**：`js/panels_tech.js`(M)
- **依赖**：T1
- **内容**：新增 `renderMomentumCard(s)`（指标数值 + 色阶/分档标签 + 活性分档常量 `ACTIVITY_TIERS`）；在 `renderTechPanel` 中用动量卡替换原 K 线块（资金卡/技术方向卡/价格-基本面图保留）；来源标注「前端本地计算（基于 price_history）」。

### T3 · 情绪面：fetch_news_count.py + 端点  【P0】
- **源文件**：`fetch_news_count.py`(A)、`js/news_count.js`(A)、`data_server.py`(M)
- **依赖**：无（后端）
- **内容**：脚本复用 akshare `stock_news_em`（EastMoney 源），统计近 30/90 天报道数、趋势、抽样 3–5 条；按 `render_js` 契约原子写 `js/news_count.js`（`const NEWS_COUNT = {meta, bySymbol}`）；`data_server.py` 新增 `do_POST` `/api/fetch_news_count`，subprocess 跑脚本回传（对齐 `_handle_fetch_research`）。

### T4 · 情绪面：新闻量卡片  【P0】
- **源文件**：`js/panels_sent.js`(M)
- **依赖**：T3
- **内容**：新增 `renderNewsCountCard(s)` 读取 `NEWS_COUNT`，展示近30/90天报道数 + 趋势箭头 + 抽样标题；**强制来源标注「数据来源：新闻聚合（EastMoney），非百度官方指数」**；小红书/抖音卡保留「待接入（需登录签名反爬）」说明（可折叠，避免误读为已接入）。

### T5 · 基本面：fetch_financials 扩展 + 港股  【P0】
- **源文件**：`fetch_financials.py`(M)、`js/quarterly_financials.js`(A)、`fetch_hk_financials.py`(M)
- **依赖**：无（后端）
- **内容**：扩展 `sina_profit_report` 不再仅过滤 `12-31`，解析全部 `report_list` 周期 → 单季 `{period, revenue_yi, profit_yi, yoy_revenue, yoy_profit, report_date}`，写入 `QUARTERLY_FINANCIALS.bySymbol`；保留 `real_data.js` 年度行为（不回归）；`fetch_hk_financials.py` 复用逻辑输出港股单季（best-effort）。

### T6 · 基本面：财报跟踪卡片 + 下载链接  【P0】
- **源文件**：`js/panels_fund.js`(M)
- **依赖**：T5
- **内容**：新增 `renderQuarterlyTrackCard(s)` 读取 `QUARTERLY_FINANCIALS`，每期展示报告期/营收/净利润/同比%，与上期 **环比 diff（绿涨红跌着色）**；新增 `buildDisclosureLink(symbol)` 生成 A股 CNInfo / 港股 HKEX 链接按钮；替换 `renderFundamentalPanel` 中「近四季单季财报·待接入」占位；来源标注「新浪单季利润表 + 官方披露（CNInfo/HKEX）」。

### T7 · 新股票自动初始化  【P1】
- **源文件**：`js/data.js`(M)
- **依赖**：T3、T5（建空位即可，真实数据随刷新补齐）
- **内容**：新增 `initNewsCountForStock(s)` / `initQuarterlyForStock(s)`（仿 `initResearchTrackForStock`：建 `{initialized:true, empty:true}` 空位，http 下 best-effort 异步抓新闻量）；在 `addStockByCode` 中与 `initResearchTrackForStock` 并列调用，覆盖 16 只 + 新股票。

### T8 · 整体数据更新入口 + 时间戳  【P0/P1】
- **源文件**：`update_all_data.py`(A)、`js/data_meta.js`(A)、`data_server.py`(M)、`prototype.html`(M)、`js/app.js`(M)
- **依赖**：T3、T5（统一跑它们）
- **内容**：
  - `update_all_data.py` 依次 subprocess 跑 `fetch_financials.py`、`fetch_research_reports.py --all`、`fetch_news_count.py --all`（holders 由 `/api/fetch_holders` 实时，纳入提示）。
  - 扩展 `data_server.fetch_prices_chunked` 捕获 `vols` 写入 `price_history`（使 T1 量比在重跑后生效；重跑前量比降级）。
  - 写 `js/data_meta.js`（`const DATA_META = {generatedAt, source}`），前端启动读 `DATA_META.generatedAt.slice(0,10)` 渲染「数据更新于 YYYY-MM-DD」徽标。

### T9 · QA 联调  【P1】
- **源文件**：无新增（联调）
- **依赖**：T1–T8
- **内容**：验证四模块卡片渲染、来源标注准确性、下载链接可达、时间戳展示、新股票初始化空位、`file://` 与 `localhost` 双模式降级；补抓 `vols` 后复核量比。

### 任务依赖图
```mermaid
graph TD
  T1[T1 移除K线+动量函数] --> T2[T2 动量卡片]
  T3[T3 fetch_news_count+端点] --> T4[T4 新闻量卡片]
  T5[T5 财报扩展+港股] --> T6[T6 财报跟踪卡+链接]
  T3 --> T7[T7 新股票初始化]
  T5 --> T7
  T3 --> T8[T8 统一刷新+时间戳]
  T5 --> T8
  T1 --> T9[T9 QA联调]
  T2 --> T9
  T4 --> T9
  T6 --> T9
  T7 --> T9
  T8 --> T9
```

---

## 6. 依赖包列表

- **Python（后端，无新增包）**：
  - `akshare`（既有依赖，EastMoney 新闻/财报来源）
  - `requests`（既有，`fetch_all_real_data.py` 用）
  - 标准库：`urllib` / `json` / `re` / `os` / `subprocess` / `datetime`（均已在用）
- **前端（无新依赖）**：保持 vanilla JS，无 npm/构建。

---

## 7. 共享知识（跨文件约定）

- **全局变量命名**：`const NEWS_COUNT` / `const QUARTERLY_FINANCIALS` / `const DATA_META`（大写蛇形 + 语义后缀），与 `REAL_STOCK_DATA` / `RESEARCH_REPORTS` 一致；前端只读，后端写。
- **`render_js` 写入模式**（每个独立数据文件必须遵守，参考 `fetch_research_reports.py`）：
  1. `load_existing(path)`：定位 `const X =` → 首个 `{` 到最后一个 `}` 解析 JSON，保留 `bySymbol` 其它 symbol；
  2. 更新 `bySymbol[sym]`；
  3. `meta.generatedAt = datetime.now().isoformat(timespec='seconds')`；
  4. 原子写（`tmp` + `os.replace`）。
- **价格历史字段名**：`s.price_history = { dates, closes, highs, lows, raw_closes, vols? }`；动量读取 `closes/highs/lows/vols`，缺失即降级（不报错）。
- **活性分档常量**（前端 `js/panels_tech.js` 顶部）：
  - `ACTIVITY_TIERS = { 高:[66,100], 中:[33,65], 低:[0,32] }`
  - `ACTIVITY_WEIGHTS = { volatility:0.35, amplitude:0.25, momentum60:0.25, volRatio:0.15 }`
- **红涨绿跌**：全局 `--up`(红)/`--down`(绿)；动量/财报 diff 共用 `up`/`down` class 着色，与既有 `fmtNum`/`yoyCls` 一致。
- **时间戳约定**：后端统一 `meta.generatedAt = isoformat(timespec='seconds')`；前端展示 `DATA_META.generatedAt.slice(0,10)` → `YYYY-MM-DD`。
- **新股票初始化范式**：仿 `initResearchTrackForStock`——建空位（不阻塞加股），`http` 下 best-effort 异步抓；`file://` 仅建空位提示跑脚本。

---

## 8. 待明确事项（需用户/工程师确认，不含 PRD 已决策项）

1. **动量权重 & N 取值**：默认 N=20/60、权重 `ACTIVITY_WEIGHTS` 如上；是否调整？（PRD 开放问题 2）
2. **量比数据前提**：量比依赖 `price_history.vols`，当前后端未抓成交量。方案：T8 扩展 `fetch_prices_chunked` 补抓 `vols`，重跑后生效；重跑前量比降级「—」。是否接受「先降级、随 T8 重跑补齐」？
3. **港股单季可获取性**：港股单季利润表（westock/HKEX）可靠性待实测；若单季不可靠，先以财年报告期填充 `QUARTERLY_FINANCIALS` 并标注「港股单季口径待确认」。（PRD 开放问题 8）
4. **财报下载链接精度**：A股 CNInfo 给到**股票披露页**（精确公告需 `announcementId`，成本高）；港股 HKEX 披露易**标题搜索**链接。是否接受「股票/披露页级」链接而非精确到单份公告？
5. **新闻量是否区分正负面**：EastMoney 返回 `source` 字段直接展示；默认**不区分正负面**，仅作聚合量（诚实标注为「新闻聚合」）。是否需加极性分类？
6. **K 线移除后 `js/techkline.js` 处理**：本设计决定**删除文件 + 移除 `<script>`**（`buildCD` 对 `TK` 缺失已优雅降级，无其它引用）。列为决策项供确认。（PRD 开放问题 6）
