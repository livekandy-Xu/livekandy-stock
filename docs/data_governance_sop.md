# StockInsight 数据治理子特性 SOP（#233–#238 总览）

> **输入**：`docs/data_governance_prd.md`（铁律）、`docs/data_governance_architecture.md`（拓扑）。
> **定位**：把 #233–#238 六个子特性的方法论、对应 QA 实践、铁律映射系统化，作为后续数据开发的可执行 SOP。
> **原则**：不重复造文档/脚手架——QA 脚手架范式已在 `qa/*.cjs` 成熟（`vm` 沙箱 + 最小 DOM mock + `globalThis` 暴露），本文提炼其规则并映射子特性。

---

## 1. 子特性 ↔ 铁律 ↔ QA 映射

| 编号 | 子特性 | 对应铁律 | 现有 QA 实践 | SOP 要点 |
|---|---|---|---|---|
| #233 | QA 脚手架 | G1–G6 / E1–E3 | `qa/*.cjs`（80+ 套件，vm 沙箱范式） | 统一回归范式（见 §2） |
| #234 | F3 财报溯源 | G2 来源透明 / G6 官方锚定 | `qa_data_rigor.cjs` R2（财报类型标注） | 页码锚定 + 来源标注（见 §3） |
| #235 | F2 研报阅视 | G1 零编造 / G4 免费源 | `qa_data_rigor.cjs` R1（研报全文弹层 sanitize） | 脱水 + 全文弹层 + 来源（见 §4） |
| #236 | F1 区块注记 | G2/G3 来源时间透明 | `qa_p1_data_trust.cjs`（数据可信度面板） | 每块数据带来源+时间戳（见 §5） |
| #237 | 集成评审 | 全部 | `run-holistic-regression.cjs` + p0 架构门禁 | 门禁清单（见 §6） |
| #238 | 台账 | G3 时间透明 | `fetch_runs` 表 + `fetch_watermark` | 抓取运行台账（见 §7） |

---

## 2. #233 QA 脚手架 SOP（统一回归范式）

**范式**（已在 `qa_tech_holders.cjs` / `qa_fund_trend_quarterly.cjs` 验证）：

1. **加载**：按 `prototype.html` 顺序拼接 HEAD_FILES + BODY_FILES 为单包，`vm.runInContext` 模拟浏览器共享全局作用域。
2. **暴露**：`const` 顶层声明不挂 ctx，须在包尾 `Object.assign(globalThis, {fn1, fn2})` 显式暴露。
3. **DOM mock**：最小 `makeEl` + `localStorageMock` + `document.getElementById` 返回 stub；`fetch` 默认 reject（无网络）。
4. **断言**：`check(name, cond, detail)` / `ok(name, cond)`；不通过的 FAIL 收集进 `fails[]`，结尾 `process.exitCode=1`。
5. **红线**：不得为过测放宽断言（如编造 PDF 链接）；数据缺口须如实标 GAP，由补抓任务闭环（见 `qa_fund_filings_e2e.cjs` mock 验证逻辑）。

**新增 QA 必做**：
- 语法检查 `node --check` 先行（HEAD/BODY 文件清单）。
- 覆盖「渲染不抛错」+「关键字段/来源标签存在」+「降级路径不崩」。
- 异步分发（如 `refreshModule`）用 stub 计数 + `setTimeout` 收尾（见 `qa_tech_holders.cjs` Section 7）。

---

## 3. #234 F3 财报溯源 SOP

**要求**（G2/G6）：
- 官方年报/季报数据须标**原文页码**（如「2025 年报 P.88 利润表」）。
- PDF 抽取遇 CID 乱码：pypdf + pymupdf(fitz) 按 `alien_ratio` 低者胜；4 只（01810/03690）PDF 流损坏需 OCR，诚实 GAP。
- 能用 API 获取的（分地区收入）不读 PDF（NeoData `fetch_region_split_neodata`）。

**QA 实践**（`qa_data_rigor.cjs` R2）：财报类型标注（年度/单季/中报）正确、不完整年标注、口径说明（单季差分）可追。

**SOP 步骤**：
1. 抓取层：fetch 脚本记录每条数据的 `source` + `report_page` + `updated_at` → 落 MySQL。
2. 展示层：`src-note` 标注「数据来源：X（年报 P.N）· 截至 YYYY-MM-DD」。
3. QA：断言 `src-note` 含来源名 + 页码/时间（不达标 FAIL）。

---

## 4. #235 F2 研报阅视 SOP

**要求**（G1/G4）：
- 研报来自免费源（东财/同花顺/iwencai/NeoData），绝不付费源。
- 脱水：剔除免责声明/营销话术；全文弹层 `rtSanitizeFullText` 防 XSS（`qa_data_rigor.cjs` R1）。
- 目标价/评级须标注来源与日期，不编造。

**QA 实践**（`qa_data_rigor.cjs` R1）：`rtSanitizeFullText` 函数存在、`<script>` 被剥离、超长文本截断。
**SOP 步骤**：
1. fetch 研报 → `RESEARCH_REPORTS` + `RESEARCH_REPORTS_NEODATA`（MySQL）。
2. 渲染：脱水摘要卡 + 「查看全文」弹层（sanitize 后）。
3. QA：断言 sanitize 函数就位 + 来源/日期标签存在 + 无内联脚本残留。

---

## 5. #236 F1 区块注记 SOP

**要求**（G2/G3）：每个数据区块（卡片/子表）须带来源 + 最后更新时间注记。
**QA 实践**（`qa_p1_data_trust.cjs` 数据可信度面板）：展示「数据可信度」行（来源/时间/缺口标记）。
**SOP 步骤**：
1. 数据层：`updated_at` 时间戳随 MySQL 写入。
2. 展示层：区块右下角 `src-note` / 可信度面板统一呈现「来源 · 截至」。
3. QA：断言关键卡片含来源标签 + 时间（如 `qa_fund_trend_quarterly.cjs` 断言「新浪单季利润表」存在）。

---

## 6. #237 集成评审 SOP（门禁）

**门禁清单**（每次源码改动后由 QA「严过关」执行）：
1. `node --check` 全部改动 JS 文件。
2. 相关 `qa/*.cjs` 套件全绿（如动 panels_fund 跑 `qa_fund_trend_quarterly` + `qa_fund_filings_e2e`）。
3. `qa_p0_architecture.cjs` 架构门禁（Tab 注册/猴子补丁移除/命名）。
4. `run-holistic-regression.cjs` 整体回归（如适用）。
5. G1–G6 / E1–E3 静态审查（无个股特判、无编造、来源时间可追）。
6. 不达标即打回，最多 2 轮修复。

---

## 7. #238 台账 SOP

**要求**（G3）：所有抓取运行留痕。
**实现**：MySQL `fetch_runs`（每次运行记录：时间/范围/状态/耗时/命中数）+ `fetch_watermark`（数据新鲜度标记）。
**SOP 步骤**：
1. 每个 fetch 脚本结束写 `fetch_runs` 一行。
2. 前端「全量更新」后刷新 `fetch_watermark`，展示「数据截至 YYYY-MM-DD HH:mm」。
3. QA：断言 `fetch_runs` 有记录 + watermark 时间戳合理。

---

## 8. 与 #231/#232 衔接

- #231 铁律 → 本文 §1 映射表（每个子特性绑定具体铁律）。
- #232 拓扑 → 本文 §2 脚手架（vm 沙箱）落在「展示层 QA」职责；§7 台账落在「持久化层 fetch_runs」。
- 后续新数据模块：先过 #231 铁律 → 落 MySQL（#232）→ 写对应 QA（#233 范式）→ 标来源时间（#236）→ 溯源页码（#234）/ 研报脱水（#235）→ 门禁（#237）→ 记台账（#238）。

**SOP 结论：数据治理六子特性方法论已与现有 QA 实践对齐，可作为后续数据开发的执行清单与验收基线。**
