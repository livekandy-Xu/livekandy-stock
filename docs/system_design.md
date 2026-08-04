# StockInsight · 研报跟踪模块 — 系统架构设计 + 任务分解

> 设计师：架构师 高见远（Bob）　|　输入：PRD（许清楚）　|　日期：2026-07-31
> 约束：原生多文件、无构建 vanilla JS；入口 `prototype.html`；数据来自 NeoData 真实抓取，严禁伪造。

---

## Part A · 系统设计

### 1. 实现方案 + 框架选型

**核心难点**
1. **真实数据接入**：需从 NeoData 拉取「共识 + 单机构逐篇研报」，解析评级/目标价/估值方法/风险点，且解析失败必须标记缺失、绝不编造。
2. **多机构 × 多季度归并**：同一机构跨期对比（评级升降、目标价涨跌、风险增删、估值方法变化）。
3. **零构建约束**：沿用 `prototype.html` + `<script>` 顺序加载全局变量的既有范式，不能有打包/转译。
4. **新股票自动具备研报位**：接入流程里补一步初始化。

**框架选型结论**
- **前端：纯 vanilla JS + 内联 SVG，不引入任何框架/构建工具。** 理由：
  - 项目硬约束明确禁止 Vite/React/构建步骤；现有 `panels_sent.js`、`research.js` 等全部是全局函数 + 全局变量模式。
  - 卡片/徽章/时间轴/diff/估值散点全部用既有 CSS 变量 + 内联 SVG 即可实现（参考 `research.js` 的 `rsValuationHTML` 用纯 SVG/CSS，无 echarts/d3）。
  - 新增 JS **严格沿用现有全局函数/全局变量模式**，不引入模块系统。
- **数据层：生成式 `*_data.js` 全局对象（推荐 `RESEARCH_REPORTS`）**，匹配 `business_segments.js`/`buffett_data.js` 范式（见 OQ4）。
- **抓取层：Python 标准库 + 子进程调用 NeoData 技能 `query.py`**，复用其鉴权与 token 缓存，不自建鉴权。

**架构模式**：前端「数据文件只读 + 渲染函数」的单向流（与 `panels_sent.js` 一致）；后端「`data_server.py` 子进程代理抓取」（`/api/fetch` 同款）。

---

### 2. 文件列表（相对路径）

| 文件 | 动作 | 说明 |
|------|------|------|
| `js/research_reports.js` | **新增** | 生成的数据文件。全局 `const RESEARCH_REPORTS = {...}`（按 symbol 索引 → 共识快照 + 机构×季度报告数组）。**由抓取脚本写回，前端只读。** |
| `js/research_track.js` | **新增** | 前端渲染 + 挂载逻辑：`renderResearchTrackCard(s)`、`computeDiff()`、机构筛选、时间轴、空态、初始化触发、新股票挂载钩子。 |
| `fetch_research_reports.py` | **新增** | 抓取 + 解析 + 归季 + 写 `js/research_reports.js`。子进程调 `query.py`。支持 `--all` 与 `symbol name` 单只。 |
| `js/panels_sent.js` | **修改** | `renderSentimentPanel` 末尾拼接 `renderResearchTrackCard(s)`（置于现有情绪卡片之后，加法，不改既有逻辑）。 |
| `prototype.html` | **修改** | 在 `js/research2.js` 之后、`js/app.js` 之前追加两个 `<script>`（顺序见 §4/§7）。 |
| `app-theme.css` | **修改** | 在文件末尾追加 `.rt-*` 系列样式（卡片/徽章/时间轴/diff/低置信度），复用既有 CSS 变量。 |
| `js/data.js` | **修改** | `addStockByCode()`（line ~767）新增股票后调用 `initResearchTrackForStock(newStock)`（R5 挂载点）。 |
| `data_server.py` | **修改** | `do_POST` 新增 `/api/fetch_research`：子进程跑 `fetch_research_reports.py`，回传解析 JSON（参考 `_handle_fetch`）。 |
| `import_ths_watchlist.py` | **修改（可选）** | 批量导入自选股后，对每只调用一次抓取脚本（与 R5 同源扩展，T7 可后置）。 |

> 不新增任何前端依赖文件；`js/research.js`/`js/research2.js`（估值融合模块）与本模块无关，不改动。

---

### 3. 数据结构与接口（`RESEARCH_REPORTS`）

**加载方式（OQ4 推荐方案）**：`const RESEARCH_REPORTS = {...}` 写在 `js/research_reports.js`，由 `prototype.html` 以 `<script>` 顺序加载，前端**只读**。匹配现有 `*_data.js` 范式（如 `business_segments.js` 的 `const BUSINESS_SEGMENTS`）；避免 fetch/跨域/CORS，符合 no-build；抓取脚本写回即可全员即时可见。

**JSON Schema（按股票代码索引）**

```js
const RESEARCH_REPORTS = {
  meta: {
    generatedAt: "2026-07-31T12:00:00",
    source: "NeoData",
    generator: "fetch_research_reports.py",
    defaultInstitutions: ["中信","中金","华泰","国泰君安","招商","国盛","天风","高盛","大摩","小摩","瑞银"],
    coverage: { total: 16, withData: 3, empty: 2, uninitialized: 11 }
  },
  bySymbol: {
    "600519.SH": {
      initialized: true,
      empty: false,                 // true=已抓但无数据
      consensus: {                  // 共识快照（抓取脚本计算；渲染时缺失则前端从 reports 重算）
        targetPrice: { value: 2100, currency: "¥", confidence: "high" },  // 综合目标价(中值)
        upside: { value: 0.18, confidence: "high" },                       // 上涨空间=(综合目标价-现价)/现价
        ratingDist: [ { rating:"买入", count:12 }, { rating:"增持", count:5 }, { rating:"中性", count:1 } ],
        ratingTrend: [ { period:"25Q4", buyPct:70 }, { period:"26Q1", buyPct:72 } ], // 近6月评级分布趋势
        lastUpdated: "2026-07-31"
      },
      reports: [   // 按机构×季度逐篇
        {
          id: "600519.SH_中信_26Q1",
          institution: "中信",            // 归一化显示名
          institutionRaw: "中信证券",
          period: "26Q1",                 // 归季 YYYYQn
          rating: "买入",                 // 归一化枚举：买入/增持/中性/减持/卖出
          ratingRaw: "Buy",
          targetPrice: { value: 2200, currency: "¥", confidence: "high" },
          valuationMethod: "PE 相对估值 + DCF 绝对估值",
          riskPoints: ["行业需求波动","原材料成本上行"],
          highlights: ["营收超预期","毛利率提升"],
          source: { title:"贵州茅台2025年报点评", docId:"xxx", url:"https://...", publishTime:"2026-04-12", broker:"中信证券" },
          confidence: "high"              // 整体置信度 high/mid/low
        }
      ]
    },
    "000858.SZ": { initialized: false }   // 未初始化 → 前端空态「点击初始化」
  }
};
```

**对象关系图（mermaid classDiagram）**
> 见 `docs/class-diagram.mermaid`（同仓）。要点：`ResearchReports` → `Meta` + `bySymbol{StockResearch}`；`StockResearch` → `Consensus?` + `Report[]`；`Report` → `Source` + `Money(targetPrice)`；`Consensus` → `Money` + `RatingDist[]` + `RatingTrend[]`。

**前端只读契约**：`RESEARCH_REPORTS.bySymbol[symbol]` 可能为 `undefined`（视为未初始化）或 `{initialized:false}`（未初始化）或 `{initialized:true, empty:true/false, reports:[...]}`。

---

### 4. 程序调用流程（时序）

> 见 `docs/sequence-diagram.mermaid`（同仓）。三流程：A 后端抓取写文件 / B 前端读取归并渲染 / C 初始化按钮触发抓取。

**① 抓取脚本**（`fetch_research_reports.py`）
- 对每只股票：子进程 `python query.py --query "{name} {code} 研报 评级 目标价 估值方法 风险提示" --data-type all`。
- 解析返回（consensus + docData[]）：用正则/关键词抽取 评级、目标价、估值方法、风险点；`toPeriod(publishTime)` 归季；`normRating` 机构/评级归一化；`fieldConfidence` 给每条打 high/mid/low。
- 解析失败 → 该字段置 `null` 或整体标记低置信度，**不编造**。
- 原子写回 `js/research_reports.js`（保留其他 symbol 的数据，仅替换当前 symbol）。

**② 前端渲染**（`research_track.js`）
- `renderResearchTrackCard(s)` 被 `panels_sent.js` 调用；读 `RESEARCH_REPORTS.bySymbol[s.symbol]`。
- 未初始化 → 空态卡（图标 + 「暂无研报数据」+「点击初始化」按钮）。
- 有数据 → 按 `institution` 分组；组内按 `period` 升序；`computeDiff`（同机构最近一期，OQ1）算评级升降/目标价涨跌/风险增删/估值方法变化；渲染共识条 + 横向时间轴 + 每期卡 + diff 箭头（▲▼—）。

**③ 初始化触发抓取（方案推荐）**
- 点「初始化/抓取」→ `POST /api/fetch_research {symbol,name}`。
- `data_server.py` 以子进程 `subprocess.run([sys.executable, "fetch_research_reports.py", symbol, name])` 跑抓取（**与 `_handle_fetch` 同款范式**），捕获 stdout JSON 回传前端。
- 前端拿到数据：写入内存 `RESEARCH_REPORTS[symbol]` 并 **立即 re-render**，无需刷新页面。
- **降级（file:// 无后端）**：直接建空结构 `RESEARCH_REPORTS[symbol]={initialized:true,empty:true,reports:[]}`，弹 toast「请运行 `python fetch_research_reports.py <code> <name>` 后刷新」。
- 新股票接入（`addStockByCode`）：调用 `initResearchTrackForStock(newStock)` → 建空结构（使卡片显示「已初始化·暂无研报」而非「未初始化」）+ 后端可用时 best-effort 异步触发抓取，不阻塞加股流程。

**`prototype.html` 脚本加载顺序（关键）**
```html
  <script src="js/research.js"></script>
  <script src="js/research2.js"></script>
  <script src="js/research_reports.js"></script>   <!-- 数据：先于渲染逻辑 -->
  <script src="js/research_track.js"></script>      <!-- 渲染：定义 renderResearchTrackCard -->
  <script src="js/tooltips.js"></script>
  ...
  <script src="js/app.js"></script>
```
理由：`research_reports.js` 必须 **在 `research_track.js` 之前**（后者读取前者，虽然在渲染时才读，但顺序保证语义清晰）；两者都必须在 `app.js` 引导之前加载完。调用点 `renderResearchTrackCard` 在 `panels_sent.js` 内，但只在 Tab 渲染时执行（晚于所有脚本加载），故 `panels_sent.js` 与 `research_track.js` 的相对顺序不影响运行。

---

### 5. 待明确事项（OQ1–OQ4 推荐 + 需拍板点）

| 项 | 推荐方案 | 说明 |
|----|----------|------|
| **OQ1** diff「上期」定义 | **同机构季度轴上最近一期**（按 `period` 升序的前一条） | 直觉一致；首期显示「首期暂无对比」。 |
| **OQ2** 抓取频率/触发方 | **按需 + 可选定期** | 单只：`/api/fetch_research`（按钮触发）；全量：`python fetch_research_reports.py --all`（手动或 cron）。不在前端定时轮询。 |
| **OQ3** 风险去重 | **P2 阶段先做文本精确去重**（strip 后全等/包含才合并）；语义级去重后置 | R12 跨机构/跨期聚合去重先走精确匹配，避免误并。 |
| **OQ4** 数据落盘位置 | **`js/research_reports.js`（全局 `RESEARCH_REPORTS`）** | 匹配 `*_data.js` 范式；前端 `<script>` 只读，无 CORS/无构建；抓取脚本写回即全员可见。不落 `user_data.json`（那是用户编辑态，非生成研报）。 |

**需 PM/用户拍板**
- NeoData 返回的真实字段名（consensus/docData 具体 key）需在 T2 用 1–2 只样本股实拉一次后最终敲定解析路径（设计已按「共识 + docData 列表」防御式解析，字段名偏差由 T2 校准）。
- 机构默认关注集 11 家是否扩展到全部（R9 默认集 + 可切「全部」已设计；默认集已固化在 `meta.defaultInstitutions`）。
- 综合目标价取「中值」还是「均值」——推荐**中值**（抗极值），可在 `fetch_research_reports.py` 一行切换。

---

## Part B · 任务分解

### 6. 依赖包

**前端**：无新增依赖。纯 vanilla JS + 内联 SVG（估值散点/时间轴均 SVG，参考 `research.js` 零依赖范式）。

**Python 侧**（`fetch_research_reports.py`）：
- 仅 **标准库**：`subprocess`、`json`、`re`、`os`、`sys`、`datetime`、`argparse`。
- **复用** NeoData 技能脚本 `C:\Users\honor\.workbuddy\skills\neodata-financial-search\scripts\query.py`（子进程调用，自带 token 缓存 12h + requests 自动安装/urllib 退化）。
- **无需新增任何 pip 包**。若需更稳网络，`query.py` 内部已自管理 `requests`，调用方零感知。

---

### 7. 任务列表（有序 · 含依赖 · 优先级）

| Task | 名称 | 源文件 | 依赖 | 优先级 |
|------|------|--------|------|--------|
| **T1** | 定义 schema + 建空 `research_reports.js` + 归一化/归季工具函数 | `js/research_reports.js`（空壳）、`js/research_track.js`（基础工具 `toPeriod`/`normRating`/`fieldConfidence`/`DEFAULT_INSTITUTIONS`） | — | P0 |
| **T2** | 写 `fetch_research_reports.py`（共识+doc 解析+归季+写文件），在 1–2 只样本股（如 600519 / 000858）验证真实数据 | `fetch_research_reports.py`、`js/research_reports.js`（被写回） | T1 | P0 |
| **T3** | `research_track.js` 渲染卡片 + 按机构分组 + 每期卡（机构/季度/评级徽章/目标价/估值方法/风险点/highlights）+ 共识条 | `js/research_track.js` | T1 | P0 |
| **T4** | diff 计算（评级升降/目标价涨跌/风险增删/估值方法变化；首期 placeholder） | `js/research_track.js` | T3 | P0 |
| **T5** | 机构筛选（11 家默认集 + 全部）+ 季度横向时间轴（可滚动）+ 空态 + 初始化引导按钮 | `js/research_track.js` | T3 | P1 |
| **T6** | `panels_sent.js` 挂载调用 + `prototype.html` 脚本顺序 + `app-theme.css` 样式（`.rt-*`） | `js/panels_sent.js`、`prototype.html`、`app-theme.css` | T3,T4,T5 | P0 |
| **T7** | 新股票接入初始化挂载（`addStockByCode` 钩子 + 可选 `import_ths_watchlist.py`）+ 后端 `/api/fetch_research` 接口 | `js/data.js`、`data_server.py`、`js/research_track.js` | T2,T3,T6 | P0 |
| **T8** | QA 测试（16 只均有入口、空态可初始化、≥3 家机构逐期 + diff、数据 100% 真实、新股票自动具备研报位） | `qa/qa_research_track.*`（新增/复用） | T6,T7 | P0 |

> 执行顺序建议：T1 → T2（并行校准真实数据）→ T3 → T4/T5 → T6 → T7 → T8。T4、T5 可并行（均只依赖 T3）。

---

### 8. 共享知识 / 跨文件约定

**全局变量**
- `RESEARCH_REPORTS`（数据文件，`const`，只读）；`DEFAULT_INSTITUTIONS` 常量放 `research_track.js` 顶部并同步进 `RESEARCH_REPORTS.meta.defaultInstitutions`。

**period 归季算法**（`toPeriod`）
```js
function toPeriod(publishTime){
  var d = (typeof publishTime === 'number') ? new Date(publishTime) : new Date(publishTime);
  if (isNaN(d.getTime())) return null;
  var y = d.getFullYear(), m = d.getMonth() + 1, q = Math.ceil(m / 3);
  return (y % 100) + 'Q' + q;   // 2026-04 → "26Q1"
}
```

**评级归一化映射**（`normRating` → 枚举 + 序数，用于 diff 升降判定）
```js
var RATING_ORD = { '买入':5, '增持':4, '中性':3, '减持':2, '卖出':1 };
function normRating(raw){
  if(!raw) return {rating:'中性', ord:3};
  if(/买入|buy|强推|strong ?buy|推荐/.test(raw)) return {rating:'买入',ord:5};
  if(/增持|overweight|add|加配/.test(raw))      return {rating:'增持',ord:4};
  if(/中性|hold|neutral|持有|equal.?weight/.test(raw)) return {rating:'中性',ord:3};
  if(/减持|underweight|reduce/.test(raw))       return {rating:'减持',ord:2};
  if(/卖出|sell|strong ?sell/.test(raw))        return {rating:'卖出',ord:1};
  return {rating:'中性',ord:3};
}
```

**置信度规则**（`fieldConfidence`，R7）
- `high`：评级+目标价均明确解析 且 `source.docId`+`source.publishTime` 齐全。
- `mid`：评级明确，目标价或来源缺其一。
- `low`：仅靠模糊正则弱匹配（如「看好/谨慎」），或来源缺 `publishTime`/`url`。
- 渲染：`low` 字段加 `.rt-low-conf`（虚线边框/斜体/「?」徽标）视觉区分。

**CSS 类名前缀约定**：统一 `.rt-*`（research-track），如 `.rt-card` `.rt-badge` `.rt-timeline` `.rt-period-card` `.rt-diff-up` `.rt-diff-down` `.rt-diff-flat` `.rt-low-conf` `.rt-filter` `.rt-consensus`。**复用既有 CSS 变量**：`var(--up,#C0392B)`（看好/红）、`var(--down,#1E8E5A)`（看空/绿）、`var(--gold)`；卡片直接复用现有 `.panel-card` / `.panel-card-title` / `.src-tag` / `.placeholder-empty` 类，保证深浅主题统一。

**数据真实性铁律**：解析失败一律标记缺失/低置信度，绝不补占位数字；与 `research2.js` 的「诚实待接入」原则一致。

**后端接口契约**：`POST /api/fetch_research` body `{symbol, name}`；成功回 `{ok:true, data:<该 symbol 的 ResearchReports.bySymbol[symbol]>}`；失败回 `{ok:false, error}`，前端退化为空结构 + 提示。

---

### 9. 任务依赖图

```mermaid
graph TD
  T1[T1 schema+空数据+工具函数]
  T2[T2 fetch脚本+样本验证]
  T3[T3 渲染卡片+分组+共识条]
  T4[T4 diff 计算]
  T5[T5 筛选+时间轴+空态+初始化]
  T6[T6 挂载+脚本顺序+CSS]
  T7[T7 新股票挂载+/api接口]
  T8[T8 QA 测试]

  T1 --> T2
  T1 --> T3
  T2 -.写回数据.-> T3
  T3 --> T4
  T3 --> T5
  T4 --> T6
  T5 --> T6
  T2 --> T7
  T3 --> T7
  T6 --> T7
  T6 --> T8
  T7 --> T8
```

---

## 附：抓取脚本伪代码（T2 落地参考）

```python
# fetch_research_reports.py（核心片段）
QUERY_PY = r"C:\Users\honor\.workbuddy\skills\neodata-financial-search\scripts\query.py"

def fetch_one(symbol, name):
    q = f"{name} {symbol.split('.')[0]} 研报 评级 目标价 估值方法 风险提示"
    out = subprocess.run([sys.executable, QUERY_PY, "--query", q, "--data-type", "all"],
                         capture_output=True, text=True, timeout=60, encoding="utf-8")
    raw = json.loads(out.stdout)  # {consensus, docData[]}
    reports = []
    for doc in raw.get("docData", []):
        rp = parse_doc(doc)        # 正则抽 rating/targetPrice/valuationMethod/riskPoints
        if rp: reports.append(rp)  # 解析失败则跳过/标 low，不编造
    return build_stock_research(symbol, reports)

def build_stock_research(symbol, reports):
    # 归季、分组、置信度、consensus（中值目标价/上涨空间/近6月评级分布）
    return {"initialized": True, "empty": not reports, "consensus": calc_consensus(reports), "reports": reports}

# 全量：遍历 real_data 的 16 只 → 合并写 js/research_reports.js（原子替换单 symbol）
```

> 字段抽取对 NeoData 真实返回结构做防御式解析（`raw.get(...)` + 正则），T2 用样本股实拉后校准具体 key 名。
