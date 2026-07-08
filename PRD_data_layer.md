# StockInsight 数据层增量 PRD（v1.1 · 数据源接入）

> **增量说明**：本 PRD 仅描述相对 v1 新增的「数据层」——数据从哪里来、存成什么、怎么进原型。v1 三面板 UI、渲染骨架、占位槽位设计不重复；本文件是对 v1 占位槽位的「填充规格」。

---

## 0. 背景与硬约束（一句话对齐）

| 项 | 决策（已拍板） |
|---|---|
| 接入方式 | 预拉取脚本（Python）拉数据 → 生成 `data_cache.js` → 原型 `<script src>` 顺序加载。**不**运行时前端直连（file:// 下 CORS/风控挡死） |
| 覆盖范围 | A 股 + 港股 |
| 数据内容 | 财报三表 + 个股新闻 + 行业/概念板块 + 资金流向 |
| 技术约束 | 静态 HTML、`file://`、无后端、无构建；classic `<script>` 顺序加载；**加法原则**（detail.js/app.js/state.js 零改动，仅新增文件 + panels.js 扩展） |

---

## 1. 数据源映射矩阵

| 数据类 | 数据源 | 接口 / 端点 | 适用市场 | 返回关键字段 | 限流 / 注意事项 |
|---|---|---|---|---|---|
| 财报三表 | 新浪财经 `CompanyFinanceService` | `https://quotes.sina.cn/cn/api/openapi.php/CompanyFinanceService.getFinanceReport2022?paperCode=sh600519&source=lrb&type=0&page=1&num=N`（source 切换：`lrb`利润表 / `fzb`资产负债表 / `llb`现金流量表 —— 以 a-stock-data SKILL V3.2.1 实测端点为准，用错码（如 `zcbf`/`xjll`）会返回空） | **仅 A 股** | 报告期 + 各科目值（资产负债表/利润表/现金流量表） | paperCode 前拼 `sh`/`sz`；**港股不支持 → 灰卡** |
| 个股新闻 | 东财 `search-api-web` | `https://search-api-web.eastmoney.com/search/jsonp`（按代码搜） | **A 股 + 港股（尽力）** | `title` / `source` / `time` / `url` | 东财风控：**必须串行，间隔 ≥1s + 随机抖动**，禁并发 |
| 行业/概念板块 | 百度股市通 `getrelatedblock` | `https://finance.pae.baidu.com/api/getrelatedblock?code=600519&market=ab` | **仅 A 股**（market=ab） | 行业标签 `tags`、概念板块 `concept` | **港股不支持 → 灰卡** |
| 资金流向 | 东财 `push2his` fflow daykline | `https://push2his.eastmoney.com/api/qt/stock/fflow/daykline/get`（secid=`1.600519` SH / `0.002594` SZ） | **A 股（主）**，港股 secid 格式不同可能不支持 | 主力净流入 `main_net`、超大/大/中/小单净流入 `super`/`big`/`mid`/`small`、`last_date`（klines `f51`–`f56` 仅含日期 + 四单净流入，**无原始成交量**） | 东财风控：**串行限流**；**港股 → 灰卡** |

| 成交量 | 东财 `push2his` 行情日K | `https://push2his.eastmoney.com/api/qt/stock/kline/get`（secid 同 fflow，fields 取 `f56`=成交量(手)） | **A 股（主）**，港股 secid 格式不同可能不支持 | 日期 + 成交量(手) | 与 fflow / 新闻同属东财组，**并入同一串行限流**；**港股 → 灰卡** |

**修订说明（v1.1.1）**：依据 a-stock-data SKILL（V3.2.1 实测端点）与架构设计文档 §10 核对修正两处——① 新浪财报三表 `source` 码由 `zcbf`/`xjll` 改为 `fzb`/`llb`（用错码返回空）；② 成交量不从 fflow 取，改由东财行情日K `push2his.../kline/get`（`f56`）获取并并入东财串行限流组。

**港股可用性小结（09988.HK / 01810.HK）**：仅「新闻」走东财尽力搜；财报三表 / 行业 / 资金流向 / 成交量源均不支持 → 对应维度灰卡占位。

---

## 2. 数据缓存文件结构（`data_cache.js`）

### 2.1 形态

```js
window.STOCK_DATA_CACHE = {
  // 主键 = s.symbol 原样（"002594.SZ" / "09988.HK"），与 real_data.js 一致
  "002594.SZ": {
    symbol: "002594.SZ",   // 必填，合并主键
    market: "sz",          // 必填：'sh' | 'sz' | 'hk'，决定降级
    financials: {          // 财报三表（仅 A 股有值）
      balance: [ { 报告期, 科目: 值, ... } ],
      income:  [ { 报告期, 科目: 值, ... } ],
      cashflow:[ { 报告期, 科目: 值, ... } ]
    },                     // 缺失 → null（港股灰卡）
    news: [                // 个股新闻（A 股 + 港股尽力）
      { title, source, time, url, sentiment }  // sentiment 可选："正面"/"中性"/"负面"
    ],                     // 未命中 → []（空数组，非 null）
    industry: {            // 行业/概念（仅 A 股有值）
      tags: [], concept: []
    },                     // 缺失 → null
    capital_flow: {        // 资金流向（仅 A 股有值）
      main_net, super, big, mid, small, last_date
    },                     // 缺失 → null
    volumes: [             // 成交量（由东财行情日K push2his.../kline/get 取 f56=成交量(手)，并入东财串行限流组）
      { date, vol }        // 或简化为与 s.price_history.dates 对齐的 [vol,...]
    ]                      // 缺失 → null
  }
}
```

### 2.2 字段必填 / 缺失表示（Schema 约定）

| 字段 | 必填 | 缺失表示 | 说明 |
|---|---|---|---|
| `symbol` | 是 | — | 合并主键，必须与 real_data.js 的 symbol 完全一致 |
| `market` | 是 | — | 决定港股降级分支 |
| `financials` | A 股必填 / 港股 null | `null` | 港股置 null，面板走灰卡 |
| `news` | 否 | `[]`（空数组） | 未命中填 `[]`，**不**填 null（避免面板误判为「未接入」） |
| `industry` | A 股必填 / 港股 null | `null` | 港股置 null |
| `capital_flow` | A 股必填 / 港股 null | `null` | 港股置 null |
| `volumes` | 否 | `null` | 取不到则 null，副图走灰卡 |
| `news[].sentiment` | 否 | 默认 `"中性"` | 本次不调用情绪模型，留空或置中性（见 §7） |

**缺失表示总规则**：整维度缺失 → 该字段为 `null`（不写空对象），面板按 v1 灰卡逻辑显示「示例数据·待接入」；单条新闻缺 `sentiment` → 默认「中性」；数值类字段缺失 → `null`。

---

## 3. 原型加载与合并机制

### 3.1 加载位置（`prototype.html` 两处增量）

1. **定义全局**（无副作用，仅挂载 `window.STOCK_DATA_CACHE`）：在 `<head>` 中 `real_data.js` 之后插入一行
   ```html
   <script src="real_data.js"></script>
   <script src="data_cache.js"></script>   <!-- 新增 -->
   ```
2. **执行合并**（新增文件，置于 `js/app.js` 之后、作为最后一行）：
   ```html
   <script src="js/app.js"></script>
   <script src="js/merge_cache.js"></script>   <!-- 新增：合并 STOCK_DATA_CACHE → allStocks -->
   ```

### 3.2 合并逻辑（merge_cache.js，纯加法）

- 遍历 `allStocks`，按 `s.symbol` 取 `STOCK_DATA_CACHE[symbol]`，将 `financials` / `news` / `industry` / `capital_flow` / `volumes` **深合并**进 `s`（仅填数据，不触发重渲染）。
- **时序兜底**：`app.js` 的 `init()` 先注册 → `merge_cache.js` 后注册；若 `allStocks` 已就绪（init 同步）则立即合并，否则挂 `DOMContentLoaded` 在 `init()` 之后合并，监听器注册顺序保证合并晚于初始化。
- **不改动**：`detail.js` / `app.js` / `state.js` 逻辑零改动；合并只「填数据」。

### 3.3 面板读取接线（工程师在 `js/panels.js` 内扩展，不重写 UI）

| 面板 | 消费字段 | v1 现状 → 本次接线 |
|---|---|---|
| 技术面·买卖资金卡 | `s.capital_flow` | 现用 `MOCK_TECH.capital` 占位 → 改为读 `s.capital_flow` 真实值 |
| 技术面·成交量副图 | `s.volumes` | 现读 `price_history.volumes` 占位 → 统一读 `s.volumes`（挂载点见 §7 待确认 #6） |
| 基本面·行业赛道 | `s.industry` | 现读 `s.industry` 灰卡 → 填真实 `tags`/`concept` |
| 基本面·政策分析 | `s.policy` | **本次不接数据，保持 v1 灰卡**（无对应免费源，见 §6） |
| 情绪面·相关新闻 | `s.news` | 现读 `s.news` 灰卡 → 填真实新闻流（含 sentiment 分布） |
| 情绪面·热度 | `s.heat` | **本次不接数据，保持 v1 灰卡**（无对应免费源，见 §6） |

---

## 4. 港股降级策略

判定依据：`s.market === 'hk'`（`isHKStock()` 在 panels.js 已存在）或 `symbol.endsWith('.HK')`。

| 维度 | 09988.HK / 01810.HK 处理 |
|---|---|
| 财报三表 | 源不支持 → `financials: null`，面板显示「示例数据·待接入」（与 v1 港股 sixgate 缺失降级一致） |
| 行业/概念 | 源不支持 → `industry: null`，灰卡 |
| 资金流向 / 成交量 | 源不支持（secid 格式不同）→ `capital_flow: null` / `volumes: null`，灰卡 |
| 新闻 | 东财 search 按代码尽力搜；命中则填 `news`，未命中则 `news: []` 占位 |

降级一致性：沿用 v1「港股维度缺失 → 灰卡」的视觉与逻辑，不编造假数字。

---

## 5. 拉取脚本（`fetch_data.py`）职责边界

- **输入**：14 只股票清单（A 股 12：SH=601318/600887/603259/600276/600133，SZ=002594/002027/300033/002416/002327/002555/300274；港股 2：09988.HK/01810.HK），每只带 `market`/`symbol`/`code`。
- **流程**：
  1. 按市场分流：A 股走「新浪财报 + 百度行业 + 东财 fflow（资金流）+ 东财行情日K（volumes）+ 东财新闻」，东财三类接口并入同一串行限流组；港股仅走「东财新闻」。
  2. 东财接口（新闻 + fflow + 行情日K）**必须串行**，请求间隔 ≥1s + 随机抖动（如 0.3–0.8s），**禁并发**（风控会封）。
  3. 每维度失败 → 该维度置 `null` / `[]`，记日志，**不中断整体拉取**。
  4. 组装 `STOCK_DATA_CACHE`，写出 `data_cache.js`（含 `window.STOCK_DATA_CACHE = {...}`）。
- **产出物**：`data_cache.js` + `fetch_log.json`（或 `.txt`）：每只 × 每维度的状态（ok / fail / skipped）、耗时、命中条数、失败原因。
- **复用**：a-stock-data 工具包已验证的端点写法（无 key 免费 HTTP 接口）。

---

## 6. 范围边界（Non-goals）

- 不接实时行情（已有 `price_history` + 腾讯可后续）。
- 不做定时自动刷新（本次为**一次性预拉取**，重跑脚本即更新）。
- 不引入图表库 / 后端 / 构建工具。
- 不改买卖测算功能（`trade` 面板与 `calcSixGate` / `calcIntrinsicValues` 零改动）。
- 本次**不接** `s.heat`（热度）/ `s.policy`（政策）——无对应免费数据源，保持 v1 灰卡占位。

---

## 7. 待确认口径决策（含默认推荐）

| # | 决策点 | 默认推荐 | 备选 |
|---|---|---|---|
| 1 | 财报三表取最近几期 | 最近 **4 期**（约近两年年报 + 中报），`num=8` 留余量 | 取 8 期做同比 |
| 2 | 新闻取几条 | 最新 **20 条** | 10 / 30 条 |
| 3 | 资金流取最近多少交易日 | 最近 **60 个交易日**（约一季） | 30 / 120 |
| 4 | 拉取失败单只如何处理 | 维度级降级（该维 null），整只保留 | 整只跳过 |
| 5 | `data_cache.js` 放哪 | 项目根目录（与 `prototype.html`、`real_data.js` 并列） | `data/` 子目录（需同步改 prototype.html 路径） |
| 6 | 成交量 `volumes` 挂载点 | `s.volumes`（与 §1 槽位一致） | `s.price_history.volumes`（v1 代码现状，需统一） |
| 7 | `news.sentiment` 是否计算 | 本次不计算，默认「中性」，留空 | 后续接轻量情感词典 |
| 8 | 新闻时间格式 | 统一为 `YYYY-MM-DD HH:mm` | 保留接口原始格式 |

---

**设计结论：数据层增量 PRD 已就绪，可进入架构设计。**
