# StockInsight v5 系统架构设计 + 任务分解

- **文档版本**：v5 / 2026-08-02（架构设计稿）
- **作者**：高见远（软件架构师）
- **对应 PRD**：`docs/prd_stockinsight_v5_2026-08-02.md`
- **技术约束**：纯前端 vanilla JS（无构建、`<script>` 全局加载）；后端 `data_server.py`（:8090）子进程调用 `fetch_*.py`，结果写出为全局 const JS。后端 Python 脚本统一使用**系统 Python 3.12**（`C:\Users\honor\AppData\Local\Programs\Python\Python312\python.exe`）以访问 akshare。

---

## Part A：系统设计

### 1. 实现方案

#### 1.1 技术难点与框架选型

| 难点 | 方案 | 理由 |
|------|------|------|
| 融资融券历史数据（东财报表已下架） | **akshare** `stock_margin_detail_sse/szse(date)` 月度采样（近 3 年 ~36 个快照） | 主理人已确认 akshare 在系统 Python 3.12 可用；无需自建爬虫 |
| 财报 3 年现金流/负债 | 扩展现有新浪利润表解析 + 新浪现金流量表 + 资产负债表 | 复用 `fetch_financials.py` 的 `sina_quarterly_report` 解析骨架，字段补齐 |
| 研报重复（日报/周报淹没正式研报） | 在 `fetch_research_reports.py` 增加**类型识别 + 强去重** | NeoData 返回的是全部文档，需在抓取层过滤，前端只展示去重结果 |
| 新闻无链接 | 扩展 `fetch_news_count.py` 抓取 `url`（akshare `stock_news_em` / 东财搜索本就返回 url） | 复用现有 urllib 直连端点，仅补 `url` 字段 |
| 空模块干扰 | `panels_sent.js` 删除 `sentOverview`/`sentManual` 两块 | 纯前端减法，零风险 |
| 笔记跨卡片聚合 | `notes.js` 新增 `filterNotesByStock` + `openStockNoteDrawer` | 复用现有 `NOTE_CARD_KEYS`/`NOTE_MODULE_JUMP`，不破坏卡片级作用域 |

**框架决定**：沿用 vanilla JS + akshare/urllib，**不引入打包器/前端框架/Node 构建**。理由：项目已稳定运行于 `file://` 与 `data_server.py` 静态服务模式；引入 Vite/React 会破坏全局函数契约与 `<script>` 加载顺序，收益远低于重构成本。所有数据层仍为「Python 抓 → 写全局 const JS → 前端只读」三段式。

#### 1.2 架构范式

- **数据层（Python 脚本）**：`fetch_*.py` 各自负责一个数据源，原子写（`*.tmp` → `os.replace`）+ 保留其它 symbol。
- **契约层（全局 JS）**：`MARGIN_DATA` / `QUARTERLY_FINANCIALS` / `NEWS_COUNT` / `RESEARCH_REPORTS` 为前端只读契约对象。
- **视图层（vanilla JS）**：`panels_*.js` 中的 `render*Card(s)` 读契约对象渲染，缺失/降级均不伪造。
- **编排层**：`update_all_data.py` 按序串起各 fetch 脚本；`data_server.py` 的 `/api/fetch_*` 在 http 模式下触发单只抓取。

---

### 2. 文件列表（标注 A 新增 / M 修改）

| 文件 | 状态 | 改动要点 |
|------|------|----------|
| `js/notes.js` | M | 新增 `filterNotesByStock(symbol)`、`openStockNoteDrawer(symbol)`；微调 `noteMatchesContext` 支持 `module='__all__'&&cardId=''` 命中该股全部笔记；新增股票级抽屉 HTML/CSS 钩子 |
| `js/detail.js` | M | 个股详情 header 增加「📝 全部笔记(N)」按钮，调 `openStockNoteDrawer(s.symbol)`（保留原 `showNotes` 按钮） |
| `styles.css` / `app-theme.css` | M | 复用 `.note-card-drawer` 样式，新增股票级聚合抽屉分组样式（`.stock-note-group` 等），量小 |
| `fetch_margin.py` | M（重写） | 改用 akshare `tool_trade_date_hist_sina` + `stock_margin_detail_sse/szse`，近 3 年月末交易日采样；计算 `rz_ratio`；输出 3 年 `series` |
| `js/panels_tech.js` | M | `renderMarginCard(s)` 升级为 3 年折线（主：融资余额/流通市值比例；辅：融资买入/偿还、融券余量/卖出/偿还 mini 图）；降级显示 |
| `fetch_financials.py` | M | `sina_quarterly_report` 扩展解析新浪现金流量表（经营/投资/筹资）+ 资产负债表（资产负债率）；`fetch_hk_financials.py` 同步补现金流 |
| `fetch_hk_financials.py` | M | 港股现金流/负债字段补齐，对齐 A 股 schema |
| `js/panels_fund.js` | M | `renderQuarterlyTrackCard(s)` 升级为「报告期为列、指标为行」对比表；新增「资金去向」三类现金流行；叙述区从研报 `coreView`/`riskPoints` 提炼；每行报告期下载链接 |
| `fetch_research_reports.py` | M | `build_report` 增加 `reportType` 识别；`process_one` 增加类型过滤 + 标题归一去重 + 同日同机构同类型合并；探查 NeoData 全文（`textKind`） |
| `js/research_track.js` | M | 去重后展示（同机构同季度一条）；`reportType` 标签；`textKind` 标注「原文摘要 / 全文」+ 下载提示 |
| `fetch_news_count.py` | M | `fetch_em_news_*` 抓取 `url`；`compute_news_count` 增加 d7/d30/d90/d365 四桶 + `items[{title,url,time,source}]` |
| `js/panels_sent.js` | M | 新增 `renderNewsModule(s)` 合并 `renderNewsCountCard`+`sentNews`；删除 `overviewHTML`/`manualHTML`（sentOverview/sentManual）拼接与依赖 |
| `update_all_data.py` | M | 统一用 `SYSTEM_PYTHON` 调 akshare 脚本；顺序 financials→research→news→margin→holders；失败项标记不中断 |
| `data_server.py` | M | 增加 `SYSTEM_PYTHON` 常量，akshare 相关脚本（margin/news）改用系统 Python 调用 |
| `js/quarterly_financials.js`、`js/margin_data.js`、`js/news_count.js`、`js/research_reports.js` | A（生成） | 由对应 fetch 脚本自动写出，工程师不手改，仅需确认 schema 落地 |

> 不需新增模块文件（如 `notes_stock.js`）——聚合逻辑并入 `notes.js` 以保持上下文注册表单一真相源。

---

### 3. 数据结构与接口

#### 3.1 JSON Schema（契约层）

**MARGIN_DATA**（由 `fetch_margin.py` 写出）
```json
{
  "meta": { "generatedAt": "ISO", "source": "akshare", "total": N, "withData": N, "empty": N },
  "bySymbol": {
    "<sym>": {
      "latest": { "date":"YYYY-MM-DD", "rzye":float, "rzmre":float, "rzche":float,
                  "rqye":float, "rqyl":float, "rz_ratio":float|null },
      "series": [ { "date","rzye","rzmre","rzche","rqye","rqyl","rz_ratio" } ]  // 升序 ~36 点
    } | null
  }
}
```
`rz_ratio = 融资余额 / (流通股本 × 现价) × 100%`。流通股本取 `s.circulating_shares`→`s.float_shares`→`s.total_shares_yi×0.8`（亿股×1e8）；现价取 `s.current_price`；任一缺失→`null`（前端降级显示原始融资余额）。

**QUARTERLY_FINANCIALS**（扩展，由 `fetch_financials.py` 写出）
```json
{
  "meta": { "generatedAt", "source" },
  "bySymbol": {
    "<sym>": [
      { "period":"20260331", "label":"26Q1",
        "revenue_yi":float, "net_profit_yi":float,
        "yoy_revenue":float|null, "yoy_profit":float|null,
        "op_cf_yi":float|null, "invest_cf_yi":float|null, "fin_cf_yi":float|null,
        "asset_liab_ratio":float|null, "report_date":"2026-03-31", "unconfirmed":false }
    ]  // 降序，近 3 年每季度 + 年报
  }
}
```
> 字段命名对齐 PRD：原 `profit_yi` 统一更名 `net_profit_yi`（T4/T5 同步改 fetch 与 render）。

**NEWS_COUNT**（扩展，由 `fetch_news_count.py` 写出）
```json
{
  "meta": { "generatedAt", "source":"EastMoney", "total", "withData", "empty" },
  "bySymbol": {
    "<sym>": {
      "initialized": true, "empty": bool, "fetchedAt":"YYYY-MM-DD",
      "counts": { "d7":int, "d30":int, "d90":int, "d365":int },
      "items": [ { "title":str, "url":str, "time":"YYYY-MM-DD", "source":str } ]  // 降序，上限 ~100
    }
  }
}
```

**RESEARCH_REPORTS**（扩展每条 report，由 `fetch_research_reports.py` 写出）
```json
{
  "bySymbol": { "<sym>": {
    "initialized": true, "empty": bool, "consensus": {...},
    "reports": [ {
      "institution":str, "period":"26Q2", "reportType":"季报点评|年报点评|深度报告|首次覆盖|盈利预测|跟踪点评",
      "rating":str, "targetPrice":{value,currency,confidence}, "valuationMethod":str,
      "riskPoints":[str], "coreView":str,
      "source": { "title":str, "docId":str, "url":str, "publishTime":"ISO", "rawText":str },
      "textKind": "summary|full", "confidence":"high|mid|low"
    } ]
  } }
}
```
`reportType`：标题含「季报点评/年报点评/深度报告/首次覆盖/盈利预测/跟踪点评」→ 保留；含「日报/晨报/周报/快评/事件」→ 剔除（但「季报点评」等保留）。`textKind='full'` 仅当确认 NeoData 支持按 docId 拉全文，否则为 `summary`（明确「原文摘要」）。

#### 3.2 关键函数签名（前端）

```js
// notes.js —— 股票级聚合
function filterNotesByStock(symbol) -> Note[]          // 该股全部笔记（跨 module/cardId），updatedAt 降序
function openStockNoteDrawer(symbol)                   // 渲染股票级聚合抽屉（按 cardId 分组）
function noteMatchesContext(note, module, symbol, cardId) -> bool  // 微调：module='__all__'&&!cardId&&symbol→该股 STOCK 笔记

// panels_tech.js
function renderMarginCard(s) -> HTMLString            // 3 年折线 + mini 图 + 降级
function renderMarginTrend(series) -> SVGString

// panels_fund.js
function renderQuarterlyTrackCard(s) -> HTMLString    // 对比表（报告期列 × 指标行）+ 叙述 + 下载链接

// panels_sent.js
function renderNewsModule(s) -> HTMLString            // 4 胶囊计数 + 可点新闻列表（合并原 NewsCount+News）

// research_track.js
function rtInstitutionGroupHTML(sym, inst, list)      // 去重后同机构同季度一条 + reportType 标签 + textKind 标注
```

#### 3.3 研报类型过滤 + 去重函数签名（Python，`fetch_research_reports.py`）

```python
def detect_report_type(title: str) -> str | None
    # 返回 '季报点评'|'年报点评'|'深度报告'|'首次覆盖'|'盈利预测'|'跟踪点评'；
    # 命中「日报/晨报/周报/快评/事件」或无法识别 → None（剔除）

def normalize_title(title: str) -> str
    # 去机构前缀（中信/高盛…）、去空格/标点/大小写归一，用于标题去重键

def dedup_reports(reports: list[dict]) -> list[dict]
    # 1) docId 唯一；2) 归一标题唯一；3) 同日同机构同 reportType 合并取最新/最完整
    # 返回去重后列表（同机构同季度至多一条）

def probe_fulltext(docId: str) -> bool
    # 探查 NeoData 是否支持按 docId 拉全文 → True 则 textKind='full'
```

#### 3.4 类图（mermaid，见 `docs/class-diagram.mermaid`）

---

### 4. 程序调用流程（时序图）

见 `docs/sequence-diagram.mermaid`。覆盖四条主链路：

1. **抓取 → 写文件 → 前端渲染（以融资融券为例）**：`update_all_data.py` → `fetch_margin.py`(akshare) → 写 `margin_data.js` → 页面刷新 → `renderMarginCard` 读 `MARGIN_DATA`。
2. **新增股票初始化**：`addStockByCode` → `initMarginForStock/initNewsCountForStock/...` → http 模式 `fetch('/api/fetch_margin')` → `data_server` 调 `fetch_margin.py` → 写回 JS → 下次渲染显示。
3. **整体笔记聚合**：个股详情 header「📝 全部笔记(N)」→ `openStockNoteDrawer(symbol)` → `filterNotesByStock(symbol)` → 抽屉按 `cardId` 分组、显示卡片名+时间+正文、点击 `noteJumpToContext` 跳回原卡片。
4. **新闻合并**：`fetch_news_count.py` 抓 `items[].url` → 写 `news_count.js` → `renderNewsModule(s)` 渲染 4 胶囊 + 可点列表。

---

### 5. 待明确事项（仅真正需确认）

1. **akshare 运行环境**：确认全量刷新与日常抓取统一用系统 Python 3.12 跑 akshare（已在 `data_server.py`/`update_all_data.py` 引入 `SYSTEM_PYTHON` 常量解决；但需确认该环境可联网访问 SSE/SZSE）。
2. **NeoData 全文可得性（影响 P2 走向）**：需实测确认 NeoData 是否支持按 `docId` 拉完整研报全文。若支持 → `textKind='full'` 接入全文；若否 → 走「摘要+链接」（`textKind='summary'`，明确「原文摘要，点击链接看完整」）。**这是 P2 的唯一分叉点**，需工程师在 T6 第一步实测。
3. **新浪现金流/负债字段名**：需 `fetch_financials.py` 实测新浪现金流量表/资产负债表接口字段名与单位（经营/投资/筹资现金流、资产负债率），确认 A 股/港股差异。属 T4 实施期探查，非阻塞。
4. **融资占比口径**：`circulating_shares` **在 `real_data.js` 中确认不存在**（已 grep 无匹配），故 `rz_ratio` 分母降级为 `total_shares_yi × 0.8`（沿用现有 `fetch_margin.py` 兜底）。如需精确流通股本，需另接数据源——列为待确认优化项，不影响本期交付（降级显示即可）。
5. **16 只股票范围**：`update_all_data.py --all` 遍历 `real_data.js`+`extra_stocks.js` 全部 A 股（跳过 `.HK`），即当前股票池；与 PRD「全量 16 只」一致，无需额外确认。

---

## Part B：任务分解

### 6. 依赖包

- **Python（系统 Python 3.12）**：`akshare`（已装，用于 margin/news/现金流）；标准库 `urllib`/`json`/`subprocess`（无需新装）。
- **前端**：无新依赖（纯 vanilla JS + 现有 `styles.css`/`app-theme.css`）。

### 7. 任务列表（有序、含依赖、按实现顺序排列）

> 优先级：P0 必须 / P1 应当 / P2 可延后。依赖指「需先完成方可联调/测试」。

**T1 笔记整体聚合视图（前端）** — 优先级 P0
- 源文件：`js/notes.js`(M)、`js/detail.js`(M)、`styles.css`(M)
- 依赖：无
- 内容：① `noteMatchesContext` 微调（module=`__all__` 且 cardId 空且 symbol 给定 → 命中该股 STOCK 笔记）；② 新增 `filterNotesByStock(symbol)`；③ 新增 `openStockNoteDrawer(symbol)`（按 cardId 分组、显示卡片名 `NOTE_CARD_KEYS`+时间+正文、点击 `noteJumpToContext` 跳回）；④ `detail.js` header 加「📝 全部笔记(N)」按钮（`N=getNoteCountForStock(symbol)`）。卡片级交互不变。

**T2 融资融券 3 年抓取重写（akshare）** — 优先级 P0
- 源文件：`fetch_margin.py`(M)
- 依赖：无
- 内容：改用 akshare `tool_trade_date_hist_sina()` 生成近 3 年月末交易日（~36，失败 try 邻近交易日）；按交易所（`60/68/90`→SSE，`00/30/002`→SZSE，港股跳过）调 `stock_margin_detail_sse/szse(date)` 过滤代码；计算 `rz_ratio`（分母取 `circulating_shares`→`float_shares`→`total_shares_yi*0.8`，现价 `current_price`，缺失→null）；输出 3 年 `series`；保留原子写+其它 symbol 逻辑。

**T3 融资融券卡片升级（前端）** — 优先级 P0
- 源文件：`js/panels_tech.js`(M)
- 依赖：T2（需 `series`+`rz_ratio`）
- 内容：`renderMarginCard` 升级为 3 年折线——主图「融资余额占流通市值比例」(`rz_ratio`)，副图融资买入/偿还、融券余量/卖出/偿还 mini 图；来源标注「akshare·月度采样」；`rz_ratio` 为 null 时降级显示原始融资余额并标注「比例暂不可用」。

**T4 财报 3 年扩展（现金流/负债，Python）** — 优先级 P1
- 源文件：`fetch_financials.py`(M)、`fetch_hk_financials.py`(M)
- 依赖：无
- 内容：`sina_quarterly_report` 扩展解析新浪现金流量表（经营/投资/筹资现金流 → `op_cf_yi/invest_cf_yi/fin_cf_yi`）+ 资产负债表（资产负债率 → `asset_liab_ratio`）；字段 `profit_yi`→`net_profit_yi`；港股 `fetch_hk_financials.py` 同步补现金流/负债，对齐 schema。

**T5 财报对比卡升级（前端）** — 优先级 P1
- 源文件：`js/panels_fund.js`(M)
- 依赖：T4
- 内容：`renderQuarterlyTrackCard` 升级为对比表（报告期为列、指标为行：营收/净利含同比/三类现金流/资产负债率）；每行「数值/同比」切换；右侧「叙述」区从研报 `coreView`/`riskPoints` 提炼（无则「见研报原文」）；每行报告期提供下载按钮跳 CNInfo/HKEX（复用 `buildDisclosureLink`）。

**T6 研报去重 + 完整化（Python）** — 优先级 P0（去重）+ P2（完整化）
- 源文件：`fetch_research_reports.py`(M)
- 依赖：无（P2 分叉需先实测 NeoData 全文支持）
- 内容：① `detect_report_type` 类型识别（保留正式研报类型，剔除日报/周报/快评/事件）；② `normalize_title` + `dedup_reports` 强去重（docId 唯一 + 标题归一 + 同日同机构同类型合并）；③ `build_report` 写 `reportType`/`dedupKey`；④ 实测 `probe_fulltext(docId)` 决定 `textKind`（`full`/`summary`）；⑤ P2：若支持全文则存 `fullText`，否则 `rawText` 标注摘要。

**T7 研报前端去重展示 + 完整标注** — 优先级 P0（展示）+ P2（标注）
- 源文件：`js/research_track.js`(M)
- 依赖：T6（需 `reportType`/`textKind` 字段）
- 内容：去重后按机构+季度分组（同机构同季度一条）；每条显示 `reportType` 标签 + 原始链接；`textKind` 标注「原文摘要 / 全文」，摘要条明确「原文摘要，点击链接看完整」；下载/链接文案区分。

**T8 新闻量扩展（含 url，Python）** — 优先级 P0
- 源文件：`fetch_news_count.py`(M)
- 依赖：无
- 内容：`fetch_em_news_akshare`/`fetch_em_news_urllib` 抓取每条 `url`；`compute_news_count` 增加 d7/d30/d90/d365 四桶计数 + `items[{title,url,time,source}]`（降序、上限 ~100）；保留原子写。

**T9 新闻合并卡（前端）** — 优先级 P0
- 源文件：`js/panels_sent.js`(M)
- 依赖：T8（需 `counts`+`items.url`）
- 内容：新增 `renderNewsModule(s)` 合并 `renderNewsCountCard`+`sentNews`——顶部 4 胶囊（7/30/90/365 天，可点切换）+ 新闻列表（title+url+time+source，可点开 url）；`NEWS_COUNT` 空时降级到样本 `sentNews`。

**T10 删除空模块（前端）** — 优先级 P0
- 源文件：`js/panels_sent.js`(M)
- 依赖：无
- 内容：删除 `renderSentimentPanel` 中 `overviewHTML`(sentOverview 情绪概览占位) 与 `manualHTML`(sentManual 手动录入) 的拼接，及对应 `setManualSentiment`/`setManualNote` 调用依赖（若这些函数仅服务于 sentManual 可一并清理）；保留 `sentHeat`(热度总览，真实数据)。

**T11 全量刷新串联** — 优先级 P0
- 源文件：`update_all_data.py`(M)、`data_server.py`(M)
- 依赖：T2、T4、T6、T8（确保刷新实际调用新脚本）
- 内容：`update_all_data.py`/`data_server.py` 引入 `SYSTEM_PYTHON = r"C:\Users\honor\AppData\Local\Programs\Python\Python312\python.exe"`，akshare 脚本（margin/news）改走系统 Python；顺序 financials(3年)→research(去重+全量)→news(含url)→margin(akshare 3年)→holders(实时，提示)；失败项标记不中断；写回各全局 JS + `data_meta.js`。

**T12 QA 联调** — 优先级 P0
- 源文件：（无新增，回归测试）
- 依赖：T1–T11
- 内容：回归 7 条需求；重点验证——笔记聚合分组/跳回、margin 3 年曲线与降级、财报对比表与下载链接、研报去重后无重复、新闻 url 可点、空模块已删、全量刷新日志与失败不中断。

### 8. 共享知识（跨文件约定）

- **全局变量命名**：`MARGIN_DATA` / `QUARTERLY_FINANCIALS` / `NEWS_COUNT` / `RESEARCH_REPORTS` 为前端只读契约；`REAL_STOCK_DATA` 经 `allStocks` 访问，按 `s.symbol` 取个股（含 `current_price`、`total_shares_yi`）。
- **原子写模式**：所有 `fetch_*.py` 写 JS 一律 `tmp = path + ".tmp"; write; os.replace(tmp, path)`；解析现有文件用 `text.find("const XXX")` + `json.loads(text[j:k+1])`，保留其它 symbol。
- **交易所判定（统一函数，建议放 `fetch_margin.py` 并复用）**：`60xxxx/68xxxx/90xxxx`→SSE；`00xxxx/30xxxx/002xxx`→SZSE；`.HK`→跳过。
- **笔记 stock 聚合上下文约定**：`openStockNoteDrawer(symbol)` 调 `filterNotesByStock(symbol)`；卡片名查 `NOTE_CARD_KEYS[cardId]`，跳回用 `noteJumpToContext(id)`（依赖 `NOTE_MODULE_JUMP`）。
- **日期格式化**：所有日期统一 `YYYY-MM-DD`（ISO 片段）；`rz_ratio`/`asset_liab_ratio` 为百分比数值（带 `%` 显示由前端负责）；缺失值一律 `null`（非 `0`/`""`），前端判 `null` 降级。
- **数据源标注**：前端每张卡必须带 `src-tag` 标注真实来源（akshare / 新浪 / EastMoney / NeoData），不标「真实」的视为样本/待接入。

### 9. 任务依赖图（mermaid，见 `docs/sequence-diagram.mermaid` 同目录）

（另见下方内联图）

```mermaid
graph TD
  T1[T1 笔记聚合·前端 P0]
  T2[T2 fetch_margin 重写 P0]
  T3[T3 融资融券卡升级 P0]
  T4[T4 财报扩展 P1]
  T5[T5 财报对比卡 P1]
  T6[T6 研报去重 P0/P2]
  T7[T7 研报前端展示 P0/P2]
  T8[T8 新闻url扩展 P0]
  T9[T9 新闻合并卡 P0]
  T10[T10 删空模块 P0]
  T11[T11 全量刷新串联 P0]
  T12[T12 QA 联调 P0]

  T2 --> T3
  T4 --> T5
  T6 --> T7
  T8 --> T9
  T2 --> T11
  T4 --> T11
  T6 --> T11
  T8 --> T11
  T1 --> T12
  T3 --> T12
  T5 --> T12
  T7 --> T12
  T9 --> T12
  T10 --> T12
  T11 --> T12
```
