# Team: `software-stockinsight-datarigor`

> **性质**：StockInsight 项目「数据严谨性方法论」增量开发团队（SOP 标准角色制）
> **工作分支（建议）**：`feature/data-rigor-methodology`（从 `feature/persistence-foundation` 切出）
> **建立日期**：2026-08-15
> **协作模型**：单人开发（Honor + AI agent）+ 标准 SOP 四角色；交付物落地 `deliverables/software-company/`，代码改动走原生 `js/*.js` 全局脚本（无构建）。
> **最高优先级铁律**：见 `CONVENTIONS.md` 第 1 节「数据诚信铁律」——本项目对「数据严谨性」一票否决，本团队主题即数据严谨性，须以身作则。

---

## 1. 团队身份与目标

本团队负责 StockInsight 的 **「数据严谨性方法论（Data Rigor Methodology）」增量特性**，包含三个子特性：

| 子特性 | 一句话目标 | 核心载体 |
|---|---|---|
| **F1 数据严谨性方法论** | 每个分析区块就地标注「数据源 / 核对方式 / 计算口径 / 获取时间」四要素，让严谨性可见、可复核 | 既有的 provenance 信封（`js/data_holistic.js`）+ 来源渲染层（`js/provenance_ui.js`）+ 区块说明（`js/section_explain.js`） |
| **F2 研报全文阅视** | 在应用内直接查看研报**全文**（非仅标题/机构/评级元数据） | `archive.db` 已存的研报原文 + `js/research_reports.js` / `js/research2.js` + `research_preview.html` |
| **F3 财报原文溯源** | 财务数据可一键跳到**原始年报/季报 PDF 原文并定位页码**（CONVENTIONS §1.3：官方年报/季报数据须标原文页码） | `fetch_filings_archive.py` 入库的公告/年报 + `js/quarterly_financials.js` + `archive.db`（PDF 范式） |

**为什么是增量**：F1 不重写既有产品，而是把已在 `docs/holistic-data-checklist.md` 里定义、但散落在代码里的「四步骨架 + 来源信封」体系，**显性化、区块级、可复核**地呈现给终端用户；F2/F3 是把 `archive.db` 里已经物理存在的原文，从「后台入库」升级为「前台可阅视溯源」。

---

## 2. SOP 标准角色（四角色 + 职责边界）

| 角色 | 职责 | 交付物形态 | 入口工件 |
|---|---|---|---|
| **product-manager（产品经理）** | 定义增量 PRD：用户故事、需求池（P0/P1/P2）、交互草图、待确认问题；对齐既有规约，不假定 UI 框架 | `prd-*.md`（参照 `prd_contextual_notes.md` 风格） | §3 特性上下文 |
| **software-architect（软件架构师）** | 设计落地方案：provenance 信封如何扩展「获取时间/核对方式」字段；区块级严谨性注记的数据模型与渲染挂载点；F2/F3 如何从 `archive.db` 取原文并渲染；新增持久化元数据（如有）落 `data/` 三库哪一层 | `*-design-*.md`（参照 `stockinsight-persistence-design-2026-08-13.md`） | §3 + `docs/holistic-data-checklist.md` |
| **software-engineer（软件工程师）** | 实现三子特性：F1 注记 UI + 信封扩展；F2 研报全文 viewer；F3 财报原文溯源 viewer；并产出 QA 自测脚手架 | 代码改动（`js/*.js`）+ `qa/*.cjs` harness | §4 实现约束 |
| **software-qa-engineer（软件测试工程师）** | 为三子特性补回归断言；保证 `scripts/hx-selfcheck.cjs` 基线（`35/2/30/0/23`）不劣化；真渲染核对（含缺数据个股） | `qa/qa_*.cjs` + 自查报告 | §5 验证门禁 |

> **角色协作次序（SOP）**：PM 出 PRD → Architect 出设计 → Engineer 实现 + 出 harness → QA 验收 + 回归。每阶段产物入 `deliverables/software-company/`，代码改动逐文件 `git add`（禁 `-A`/`.`，见 CONVENTIONS §3 工程纪律）。

---

## 3. 增量特性上下文（供各角色起手）

### 3.1 F1 · 数据严谨性方法论（per-section data-source / verification / calculation / acquisition-time）

**现状底数（已具备，须复用，禁止重造）**
- 事实信封：`js/data_holistic.js` 的 `hxFact(value, source)` / `hxSrc(type, ref, date, url, confidence)` 已定义信封 `{ value, source: { type, ref, date, url, confidence } }`。`type ∈ financial_report|research|news|market|derived|user`；`confidence ∈ high|mid|low`。
- 来源渲染：`js/provenance_ui.js` 的 `hxProvTag(source)` / `hxProvTags(basedOn)` / `hxRenderGap` / `hxRenderCompleteness` / 全局开关 `stockinsight_provenance`（默认开）。
- 四步骨架：① 完整性守卫 → ② 原样展示 → ③ 派生指标 → ④ 叙事结论（见 `docs/holistic-data-checklist.md` 第 A 节）。
- 区块说明：`js/section_explain.js` 已有「区块说明」概念，但当前含 **6 处空态未接 `hxRenderGap`**（清单 B.3 里点名），是 F1 的天然挂载点。

**F1 要补的缺口**
1. **获取时间（acquisition-time）**：信封 `source` 已有 `date`（数据自身日期），但缺「本机抓取/入库时间」。需 Architect 决定：扩展 `hxSrc` 增加 `fetchedAt` 字段，还是由 `archive.db`/fetch 日志派生。这是 F1 相对既有信封的最大新增点。
2. **核对方式（verification）**：目前无显式「如何核对」字段。可考虑在区块级注记里增加人工/自动核对说明（如「与巨潮原文逐页核对」「akshare 与腾讯交叉验证」）。
3. **四要素区块级呈现**：每个 `panel-card` 标题栏或卡片底部，统一渲染「数据源 / 核对 / 口径 / 获取时间」微型注记条（可折叠），与既有 `hxProvTag` chip 风格一致。

### 3.2 F2 · 研报全文阅视

**现状底数**
- 抓取：`fetch_research_reports.py` / `fetch_research_reports_em.py` / `fetch_research_neodata.py` 已抓研报原文（含 PDF/文本）入库 `archive.db`（非结构化原文范式）。
- 元数据展示：`js/research_reports.js` / `js/research2.js` / `js/research_track.js` 展示标题/机构/日期/评级/摘要，但**全文**在 `archive.db` 未在前台暴露。
- 已有预览雏形：`research_preview.html`（1155 字节，极简），可作 viewer 起点参考。

**F2 要做的**
- 研报列表每条增加「查看全文」入口 → 拉 `archive.db` 原文（PDF 用内嵌 viewer / 文本用格式化渲染）→ 支持翻页/搜索/来源标注回链。

### 3.3 F3 · 财报原文溯源

**现状底数**
- 入库：`fetch_filings_archive.py` 抓公告/年报/季报原文入 `archive.db`；`fetch_financials.py` 抓财务数据。
- 展示：`js/quarterly_financials.js` 出季度财务趋势卡；CONVENTIONS §1.3 明确要求「官方年报/季报数据标原文页码」——当前未系统落实。
- `archive.db` 已是「非结构化原文范式（不变）」库（CONVENTIONS §4）。

**F3 要做的**
- 财务卡每个关键数字（营收/利润/分红等）可点击 → 跳到对应年报/季报 PDF 原文 + 定位页码（需 Architect 设计「数字→页码」映射，可能复用 `fetch_financials.py` 已抽的页码或新增索引）。

---

## 4. 实现约束（software-engineer 必读）

1. **纯 vanilla 纪律**：新增函数一律 `function xxx(){}` 全局声明；跨文件访问用 `typeof XXX !== 'undefined'` 探针；禁止 `window['XXX']` 动态查表（CONVENTIONS §3）。
2. **四步骨架不可跳级/换序**（docs/holistic-data-checklist.md A.1）。任何「分析/判断/结论」块必须经 `hxFacts(symbol)` 取数，结论带 `basedOn`，空态走 `hxRenderGap`。
3. **加载序**：若新增 `<script>`，必须排在 `prototype.html:78` 的 `provenance_ui.js` 之后（改前先 `git status` 确认，只加自己一行）。
4. **绝不抛错白屏**：所有地基 API 前置 `typeof` 探针 + 降级分支（L0 缺席 → 回退旧渲染或返回空块）。
5. **转义**：动态文本统一走 `noteEscape` / `bsgEsc` / 骨架 `xxxEsc` 桥接封装，**禁止裸调 `hxEsc`** 而不加探针。
6. **数据诚信铁律**：只用公开免费源；缺失即降级标 `GAP`；**绝不编造/估算/以 A 股口径冒充港股**；PDF CID 乱码按 `text_quality` 救援（CONVENTIONS §1）。
7. **持久化分层**：结构化落 `data/market.db`（共享）/ `data/user.db`（私有 KV）；原文落 `data/archive.db`；`data/` 与 `*.db` 已被 `.gitignore` 忽略，**永不入库**（CONVENTIONS §4）。F1 如需新增用户注记（核对方式等），走 `user.db` 私有键，复用 `data_server.py` 双写机制（参照 `stockinsight-persistence-design-2026-08-13.md`）。
8. **并发在途**：`git add` 禁 `-A`/`.`，逐文件 add；改 `prototype.html` 只加自己那一行（CONVENTIONS §3）。

---

## 5. 验证门禁（software-qa-engineer 必读）

1. **`scripts/hx-selfcheck.cjs` 基线不可劣化**（CONVENTIONS + holistic-data-checklist B.4）：
   | 指标 | 基线 | 含义 |
   |---|---|---|
   | R1-A 无源兜底句（字面量 push） | 35 | 真命中 2，余假阳性 |
   | R1-B 结论型措辞硬编码 | 2 | 有源缺标注，记台账 |
   | R1-C 拼接型无源结论 | 30 | 真命中 17（panels_fund.js） |
   | R2 分析层裸读全局 | 0 | 架构护栏，必须为 0 |
   | R3 有空态但无 hxRenderGap 文件数 | 23 | F1 改造 `section_explain.js` 时应让此数下降 |
   - 新提交不得让 R2 从 0 变正；不得让 R1-A/B/C、R3 真命中数增加。提交前跑 `node scripts/hx-selfcheck.cjs --precommit`。
2. **真渲染核对**：起本地页面，开目标个股，逐项肉眼核对：来源 chip 出现；缺数据个股（港股常缺六关财务）显示「数据待补充（缺：XXX）」而非空白；F2 研报全文可打开；F3 财报数字可溯源到 PDF 页码。
3. **回归断言**：参照 `qa/qa_holistic_t01t02.cjs` / `qa/qa_holistic_t03t04.cjs`（playwright-core 驱动 Edge）为三子特性补断言，至少覆盖：区块存在且非空；有结论时每条带 `.hx-prov` 来源节点；缺数据个股出现 `.hx-gap` 空态；F2/F3 viewer 打开成功、原文非空。

---

## 6. 关键引用索引

- 数据诚信铁律 / 工程纪律 / 持久化架构：`CONVENTIONS.md`
- 四步骨架 + 来源信封 + 自查清单：`docs/holistic-data-checklist.md`
- 既有上下文笔记系统增量 PRD（同 SOP 风格范本）：`prd_contextual_notes.md`
- 持久化设计（user.db 双写机制）：`deliverables/software-company/stockinsight-persistence-design-2026-08-13.md`
- 既有 SOP 交付物根目录：`deliverables/software-company/`
- 内部追记/坑：`.workbuddy/memory/MEMORY.md`

---

## 7. 任务看板（role-assigned）

见项目任务列表（TaskCreate）：PM→PRD / Architect→设计 / Engineer→三子特性实现+harness / QA→回归验收。任务 owner 字段对应本节四角色。
