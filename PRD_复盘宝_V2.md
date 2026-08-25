# 复盘宝 V2 — 产品规格文档 (PRD)

> **文档状态**：正式 v2.0  
> **创建日期**：2026-07-19  
> **产品经理**：产品通  
> **版本**：V2 个人本地版（原型 / 代码名 StockInsight）  
> **Git 标记**：`tag v2` @ `feature/stockinsight-panels`（V3 优化分支 `feature/stockinsight-v3` 从此切出）  
> **关联文档**：[`PRD_复盘宝_V1.md`](../../PRD_复盘宝_V1.md)（V1 规划，技术栈与原型实现已偏离，见 §七）

---

## 〇、V2 与 V1 的关系（必读）

V1 PRD 规划了一套 **React + TypeScript + Vite + FastAPI + SQLite + PyInstaller** 的技术栈，并计划覆盖宏观/言论/个股三维、策略与笔记。

V2 实际落地为一个**原生多文件、零构建的网页原型**（纯 HTML + 原生 JS + 一个轻量 Python Flask 数据服务），原因与取舍：

| 维度 | V1 规划 | V2 实际 | 说明 |
|------|---------|---------|------|
| 前端 | React + Vite | 原生 HTML/JS 多文件，顺序 `<script>` 加载 | 零构建、零 npm 依赖即可双击/本地服务打开，便于快速迭代验证 |
| 后端 | FastAPI + SQLite | Flask 风格 `data_server.py`，数据以 JSON 文件落地 | 本地原型阶段无需数据库，数据为静态文件 + 运行时合并 |
| 打包 | PyInstaller 桌面应用 | 未打包，本地 `python data_server.py` 或 `python -m http.server` 直接运行 | V2 仍属原型验证阶段 |
| 覆盖 | A股 + 港股 | A股 + 港股（全部 16 只样本股，含 2 只离线补全股） | 美股留待 V3（见路线图） |
| 测试 | 未规划 | vm 沙箱回归测试，10 套核心套件 ≈ 298 项断言全绿 | V2 建立质量门禁，防止后续改动破坏已有功能 |

**结论**：V1 是产品规划与愿景，V2 是把核心想法落成可运行、可回归、可演示的原型。本文档以"实际落地"为准描述功能，并把与 V1 的差异明确标注。

---

## 一、问题陈述

个人投资者在日常复盘时仍面临 V1 提出的三类痛点，V2 逐条回应：

1. **信息碎片化**：宏观、名人言论、财报、K线、舆论散落在不同网站与 App。→ V2 在一处聚合"宏观→政策→个股三维→买卖测算"。
2. **分析维度割裂**：价值面 / 舆论面 / 技术面不在同一屏。→ V2 个股详情页三面板同屏对照，并新增六关估值、SOTP、买卖测算做决策支撑。
3. **决策缺乏沉淀**：买卖逻辑事后记不清。→ V2 提供"买卖测算"（分红记录 + 未来部分估值 SOTP + 情景对比）+ 导出/导入 JSON 持久化，便于回溯。

一句话：**V2 把"复盘"从看盘升级为"估值 + 舆论 + 技术 + 买卖测算"一体化的个人决策辅助。**

---

## 二、V2 目标与达成情况

| # | 目标 | V1 衡量标准 | V2 达成情况 |
|---|------|------------|------------|
| G1 | 一处完成"宏观→个股→笔记"全流程 | 单次复盘不切换 >1 个外部工具 | ✅ 宏观/政策/个股三维/买卖测算同站；笔记类（V1 模块 E）V2 未实现，留 V3 |
| G2 | 个股三维数据同屏 | 三维均有卡片 | ✅ 价值/舆论/技术三面板；舆论面新增管理层言论、政策面、美股政策 |
| G3 | 回溯决策逻辑 | 交易关联笔记 | 🟡 部分：买卖测算 + 持久化可沉淀测算结果；完整交易笔记留 V3 |
| G4 | 启动即用、数据自动获取 | 30 秒内展示最新行情 | 🟡 部分：`data_server.py` 提供健康检查与 `/api/fetch`；纯 `file://` 打开时降级为内置静态数据 |

---

## 三、范围

### 3.1 V2 已实现（核心交付）

- 个股详情三维面板（价值 / 舆论 / 技术）同屏。
- 巴菲特六关 Checklist 估值（数据驱动 + 规则兜底叙述 + LLM 运行时叙述，失败优雅降级）。
- 情景版 SOTP「未来部分估值（SOTP）测算」：默认按财报填收入/利润率/板块PE，可手动覆盖，按 半年/1年/2年/3年/5年 测算每股价值。
- 买卖测算模块：近 5 年分红记录 + 未来部分估值 SOTP + 情景对比（SOTP 每股价值 vs 当前价）。
- 舆论面扩展：热度总览（异常放量实时算、港股单位修正、排名诚实降级）、公司管理层公开言论、国内政策面、美股政策面。
- 价值面扩展：财务趋势、盈利质量（六关）、行业赛道、业务板块行业判断、股息率、PE/PB/ROE。
- 技术面：K线（日/周/月）+ 成交量 + MA/MACD/RSI/KDJ + 技术信号。
- 宏观数据看板：GDP/CPI/PPI/PMI/LPR/MLF/M2/社融（静态数据 + 可刷新接入点）。
- 财经名人言论模块（14 只样本股覆盖）。
- 数据层：运行时合并（`data_cache.js` + 11 个独立全局数据文件）+ 后端 `data_server.py`（/api/health、/api/fetch、/api/llm）+ 离线补全 `extra_stocks.js`（600585/600036）。
- 持久化：localStorage + 导出/导入 JSON；首页"导出/导入数据"。
- 质量门禁：vm 沙箱回归测试，10 套核心套件 ≈ 298 项断言全绿。

### 3.2 V2 部分实现 / 已知缺陷（透明清单，详见 §十）

- 双 SOTP 共存（分红上方 `sotp.js` 块与分红下方 `buysell.js` 块同名，需统一）—— **P0 待合并**。
- 情绪面为静态快照，缺运行时刷新（需接人气榜/社媒源）。
- 4 只样本股缺 `BUSINESS_SEGMENTS`（002555/300274/09988.HK/01810.HK），业务板块行业判断降级显示。
- 纯 `file://` 打开时 localStorage 跨完整重启不持久，需用本地服务访问。
- 部分历史遗留 `qa_*.cjs` 回归文件与死代码（celebrity 部分、重复 escape）待清理。

### 3.3 V2 非目标（明确不做）

| # | 非目标 | 原因 / 去向 |
|---|--------|------------|
| N1 | 交易笔记 / 复盘日记完整系统 | V3 实现（G3 完整闭环） |
| N2 | 美股覆盖 | V3 扩展数据源 |
| N3 | 资金流向（北向/主力/龙虎榜） | 数据源复杂，V3 评估 |
| N4 | 自动推送 / 价格预警 | V3 考虑 |
| N5 | 多用户 / 云端 / 登录 | 本地原型阶段不做 |
| N6 | 移动端 / 小程序 | 桌面优先 |
| N7 | 券商交易对接 / 自动盈亏 | V3 之后 |

---

## 四、用户故事（V2 版）

### 宏观 & 政策
- **US1**：打开软件即看到关键宏观指标卡片（GDP/CPI/PMI/利率/M2/社融）及更新时间、环比方向。
- **US2**：查看国内政策动向与美股政策动向（作为外部变量）。
- **US3**：手动刷新宏观/行情数据（通过后端 `/api/fetch` 或重跑抓取脚本）。

### 个股分析（三维同屏）
- **US4**：查看个股价值面——PE/PB/ROE、财务趋势、盈利质量（六关）、行业赛道、业务板块行业判断、股息率。
- **US5**：查看个股舆论面——市场热度总览（异常放量、讨论度）、公司管理层公开言论（职务/时间/内容/链接）、关联政策。
- **US6**：查看个股技术面——K线 + 成交量 + MA/MACD/RSI/KDJ + 技术信号。
- **US7**：基于六关 Checklist 与 SOTP 对个股做估值判断，看到"AI/规则"叙述解释。

### 估值 & 买卖测算
- **US8**：查看近 5 年分红记录与股息率。
- **US9**：用情景版 SOTP 测算"未来部分估值"，按财报默认值或手动改收入/利润率/板块PE，得到 半年~5年 每股价值。
- **US10**：把 SOTP 每股价值与当前价做情景对比，辅助买卖决策。

### 言论 & 数据
- **US11**：浏览财经名人言论（覆盖样本股），附来源与标签。
- **US12**：缺失数据股（如 600585/600036）通过离线补全文件或后端抓取获得完整 K线/分红/财报。

---

## 五、功能需求（按实际模块，含代码映射）

### 5.1 个股分析台（三维同屏）—— `prototype.html` + `js/panels.js` + `js/detail.js`

| ID | 需求 | 优先级 | 实现 | 文件 |
|----|------|--------|------|------|
| C1 | 价值面核心指标 | P0 | PE(静态/TTM)/PB/ROE/营收增速/净利润率/资产负债率/eps | `real_data.js` + `panels.js` |
| C2 | 财务趋势（近数年） | P0 | `renderFinancialTrendCard(annual_financials)` | `js/panels.js` |
| C3 | 盈利质量（六关） | P0 | `renderProfitQualityCard(sixgate)`；缺失时降级"缺失" | `js/panels.js` + `js/sixgate.js` |
| C4 | 行业赛道判断 | P0 | `renderIndustryCard(INDUSTRY_DATA + 样本分位)` | `js/panels.js` + `industry_data.js` |
| C5 | 业务板块行业判断 | P0 | `renderBizSegments(BUSINESS_SEGMENTS)` | `js/panels.js` + `business_segments.js` |
| C6 | 舆论热度总览 | P0 | 异常放量实时算、港股单位、排名诚实降级 | `js/panels.js` + `heat_data.js` |
| C7 | 管理层公开言论 | P0 | `renderManagementSpeeches`；职务/时间/内容/东财检索链接 | `js/panels.js` + `management_speech_data.js` |
| C8 | 政策面（国内） | P1 | `renderPolicy`（去槽位泄露、联动 INDUSTRY_DATA.phase） | `js/policy.js` + `policy_data.js` |
| C9 | 美股政策面 | P1 | `renderUsPolicy` | `js/us_policy.js` + `us_policy_data.js` |
| C10 | K线 + 成交量 | P0 | 日/周/月，含成交量 | `js/techkline.js` |
| C11 | 技术指标 | P0 | MA5/10/20/60/120、MACD、RSI、KDJ | `js/techkline.js` + `js/panels.js` |
| C12 | 技术信号 | P1 | 金叉/死叉/超买超卖等 | `js/panels.js`（信号渲染） |

### 5.2 六关估值（巴菲特 Checklist）—— `js/sixgate.js` + `js/intrinsic.js`

| ID | 需求 | 优先级 | 实现 |
|----|------|--------|------|
| S1 | 六关数据驱动骨架 | P0 | `calcSixGate` 计算六关指标（quality/growth/price 等 gate） |
| S2 | 规则兜底叙述 | P0 | `buildRuleBasedNarratives` / `fallbackNarrative`：LLM 失败也显示基于财务的自动解读，面板永不空 |
| S3 | LLM 运行时叙述 | P1 | 后端 `/api/llm` 代理；失败优雅降级为"💡 AI 解读暂不可用（网络错误）" |
| S4 | 内在价值估算 | P1 | `js/intrinsic.js`（`calcIntrinsicValues`） |

### 5.3 买卖测算 —— `js/buysell.js`

| ID | 需求 | 优先级 | 实现 |
|----|------|--------|------|
| B1 | 近 5 年分红记录 | P0 | 表 + 股息率 |
| B2 | 未来部分估值（SOTP）测算 | P0 | `bsRenderFragment` 情景版；`bsDefaultSegments` 按 `BUSINESS_SEGMENTS` 真实年报填 收入(亿)/利润率%/板块PE(默认15)；基准估值=收入×利润率%×板块PE；5 时间列默认=基准且可手动覆盖（auto 标记） |
| B3 | 情景对比 | P0 | SOTP 每股价值 vs 当前价；原"未来分部估值（SOTP）"冗余块已删除，其测算结果 + 收入占比内联保留于 B2 改名块 |
| B4 | 关联数据保留 | P0 | `fsLoadModel` / `fsCalc` 数据模型保留；`fsSummaryHTML`(测算结果) + `fsPieHTML`(收入占比) 内联进改名块 |

### 5.4 SOTP 分部估值（独立块）—— `js/sotp.js`

| ID | 需求 | 优先级 | 实现 / 状态 |
|----|------|--------|------------|
| T1 | 分红上方 SOTP 块 | P1 | `#sotpBox` 独立渲染；**与 §5.3 B2 同名"分部估值（SOTP）"存在双 SOTP 共存问题，P0 待合并统一**（见 §十） |

### 5.5 宏观 & 言论 & 名人 —— `js/macro.js` / `js/celebrity.js` + 数据文件

| ID | 需求 | 优先级 | 实现 |
|----|------|--------|------|
| A1 | 宏观指标卡片 | P0 | `macro_data.js`（GDP/CPI/PPI/PMI/LPR/MLF/M2/社融） |
| M1 | 财经名人言论 | P0 | `celebrity_data.js`（14 只样本股覆盖），`js/celebrity.js` 渲染 |
| O1 | 舆论面结构化数据 | P1 | `opinion_data.js` |

### 5.6 数据层 & 后端 —— `data_server.py` / `fetch_data.py` / `data_cache.js` / `merge_cache.js` / `extra_stocks.js` / `js/state.js` / `js/data.js` / `js/app.js`

| ID | 需求 | 优先级 | 实现 |
|----|------|--------|------|
| D1 | 运行时数据合并 | P0 | `data_cache.js` 合并进 `s.xxx` + 11 个独立全局文件按 `xxx[symbol]` 查表；`js/state.js` 合并 `allStocks = REAL_STOCK_DATA + 自定义 + EXTRA_STOCKS`（按 symbol 去重，完整数据优先） |
| D2 | 后端数据服务 | P0 | `data_server.py`：/api/health（健康检查横幅）、/api/fetch（K线+分红+行情+财报）、/api/llm（叙述代理） |
| D3 | 财报抓取 | P0 | `fetch_stock_full_data` 调 akshare 取 `annual_financials` + `sixgate` |
| D4 | 离线补全缺数据股 | P0 | `extra_stocks.js`（由 `gen_extra_stocks.py` 生成）含 600585/600036 全量（行情+分红+1828天K线+annual_financials+sixgate） |
| D5 | 前端拉取 | P0 | `js/data.js` `fetchFullData()` → `/api/fetch`，映射 `annual_financials`+`sixgate` |
| D6 | 启动健康检查 | P0 | `js/app.js` init 后调用 /api/health，横幅提示正确用法（`python data_server.py 8090`） |

### 5.7 持久化 —— `js/app.js` / `js/data.js`

| ID | 需求 | 优先级 | 实现 |
|----|------|--------|------|
| P1 | localStorage | P0 | 运行时状态；`file://` 下跨完整重启不持久（已知限制） |
| P2 | 导出/导入 JSON | P0 | 首页"导出/导入数据"，根治 file:// 持久化问题 |

### 5.8 质量保障（QA）—— `qa_*.cjs` / `qa/`

| ID | 需求 | 优先级 | 实现 |
|----|------|--------|------|
| Q1 | 回归测试体系 | P0 | vm 沙箱 + 假 DOM，加载原型脚本断言；10 套核心套件 ≈ 298 项断言全绿（`node --check` 通过） |
| Q2 | 套件示例 | — | `qa_fundamental`(59) `qa_opinion_tab`(40) `qa_tech_signals`(41) `qa_techkline`(37) `qa_panel_gauge`(27) `qa_futuresotp`(26) `qa_buysell_sotp_scenario`(25) `qa_management_speech`(16) `qa_detail_buysell_inject`(12) `qa_extra_stocks`(15) |
| Q3 | 历史回归集 | — | 另有 `qa_regression_edward2` / `qa_modular_*` / `qa_v1_panels` 等遗留文件用于回归，待清理归档 |

---

## 六、页面结构（实际）

```
复盘宝 V2 页面结构（原生多文件原型）
├── 首页（prototype.html）
│   ├── 跨公司六关总览对比表（🟢🟡🔴）
│   ├── 套利空间 / 买卖价建议（手动价 vs 建议价区分 T1-T5）
│   ├── 个股列表（allStocks：14 内置 + 2 补全）
│   └── 导出 / 导入数据（JSON 持久化）
├── 个股详情（prototype.html 内 Tab 切换，detail.js 驱动）
│   ├── 价值面面板：核心指标 / 财务趋势 / 盈利质量(六关) / 行业赛道 / 业务板块 / 股息率
│   ├── 舆论面面板：热度总览 / 管理层公开言论 / 国内政策 / 美股政策
│   ├── 技术面面板：K线+成交量 / 技术指标 / 技术信号
│   ├── 六关估值（sixgate + intrinsic）
│   ├── 买卖测算：分红记录 / 未来部分估值(SOTP)测算 / 情景对比
│   └── SOTP 分部估值（sotp.js，待与买卖测算块合并）
├── 宏观看板（macro）
├── 财经名人言论（celebrity）
└── 数据服务（python data_server.py：/api/health / /api/fetch / /api/llm）
```

---

## 七、数据架构（实际）

### 7.1 数据源
- **运行时读取**：`real_data.js` 中 `const REAL_STOCK_DATA`（14 只样本，唯一真相源）。
- **独立全局数据文件**（按 `window.X[symbol]` 查表）：
  `BUSINESS_SEGMENTS` `HEAT_DATA` `INDUSTRY_DATA` `MANAGEMENT_SPEECHES` `CELEBRITY_DATA` `MACRO_DATA` `POLICY_DATA` `US_POLICY_DATA` `OPINION_DATA` `EXTRA_STOCKS` `DATA_CACHE`（合并进 `s.xxx`）。
- **后端抓取**：`data_server.py` + `akshare`（财报/宏观，`py-backend/.venv`）+ 新浪接口（行情/分红/K线）。

### 7.2 运行时数据层
- `js/state.js`：`allStocks = [...REAL_STOCK_DATA] + 自定义股 + EXTRA_STOCKS`，按 symbol 去重，完整数据优先。
- `js/data.js`：`fetchFullData()` 调 `/api/fetch` 并映射 `annual_financials` + `sixgate`。
- `js/panels.js` / `js/sixgate.js` 等：读合并后的 `s.xxx` 与独立全局表渲染。

### 7.3 与 V1 规划的技术栈差异（重要）
- V1 设想 React+FastAPI+SQLite；V2 实际为**零构建原生 HTML/JS + Flask 风格数据服务 + JSON 静态数据**。
- 取舍：原型阶段追求"打开即用、快速验证、易回归"，牺牲了组件化与可扩展性；V3 若上云/做完整产品，需评估是否迁移到 V1 规划的工程化栈，或在此原型上增量工程化。

---

## 八、质量保障（QA）运行方式

```bash
# 在 StockInsight 仓库根目录
node qa_fundamental.cjs            # 单套运行
node qa_opinion_tab.cjs
# 全量回归（10 套核心套件，约 298 项断言）
for f in qa_fundamental qa_opinion_tab qa_tech_signals qa_techkline qa_panel_gauge \
         qa_futuresotp qa_buysell_sotp_scenario qa_management_speech \
         qa_detail_buysell_inject qa_extra_stocks; do node $f.cjs; done
# 语法检查
node --check js/buysell.js && node --check js/panels.js
```

- 机制：Node `vm` 沙箱加载原型脚本，注入假 DOM 与必要桩函数（如 `showDetail`），对渲染输出与计算逻辑断言。
- 约定：每次功能改动须跑全量回归；新增模块同步补对应 `qa_*.cjs`。

---

## 九、成功指标（V2）

| 指标 | 定义 | V2 目标 / 现状 |
|------|------|---------------|
| 数据覆盖率 | 样本股 K线/分红/财报/技术/基本/情绪可用比例 | 14/14 内置 + 2/2 补全股全量可用 |
| 回归绿率 | 核心 QA 套件断言通过率 | 298/298 = 100% |
| 三维同屏完整度 | 单股一次打开可见价值/舆论/技术 | 已实现 |
| 估算闭环 | SOTP 每股价值可对比当前价 | 已实现（情景版） |
| 持久化可用性 | 导出/导入 JSON 可恢复 | 已实现；file:// 本地持久为已知限制 |

---

## 十、待解决问题 / 已知缺陷（透明清单）

| # | 问题 | 严重度 | 状态 | 备注 |
|---|------|--------|------|------|
| Q1 | 双 SOTP 共存：分红上方 `sotp.js` `#sotpBox` 与分红下方 `buysell.js` 块同名"分部估值（SOTP）"，改名会破 QA | **P0** | 待合并 | V3 统一为单入口 |
| Q2 | 情绪面为静态快照，无运行时刷新 | P1 | 待接人气榜/社媒源 | 需重跑抓取脚本或接 API |
| Q3 | 4 只样本股缺 `BUSINESS_SEGMENTS`（002555/300274/09988.HK/01810.HK） | P1 | 降级显示 | 业务板块行业判断降级 |
| Q4 | 纯 `file://` 打开 localStorage 跨完整重启不持久 | P1 | 已知限制 | 用本地服务或导出/导入规避 |
| Q5 | 历史遗留 `qa_*.cjs` 与死代码（celebrity 部分、重复 escape、`fsRenderSection` 死函数） | P2 | 待清理 | 不影响运行，增加维护成本 |
| Q6 | 宏观数据为静态（`macro_data.js`），未接运行时刷新 | P2 | 部分 | D2/D5 已留接入点 |
| Q7 | 港股（09988.HK/01810.HK）`sixgate` 为 null，盈利质量卡显示"缺失" | P3 | 已知 | 数据缺失非 bug |

---

## 十一、版本路线图

```
V1（规划）            V2（当前，本快照 v2）        V3（优化分支 feature/stockinsight-v3）
│                     │                            │
├─ React 规划         ├─ 零构建原生原型落地         ├─ 合并双 SOTP（Q1 P0）
├─ 愿景文档           ├─ 三维 + 六关 + SOTP         ├─ 情绪面运行时刷新（Q2）
├─ A股+港股规划       ├─ 买卖测算闭环              ├─ 补全 4 股 BUSINESS_SEGMENTS（Q3）
└─ 笔记规划           ├─ 宏观/政策/名人/管理层言论  ├─ 死代码清理 + QA 归档（Q5）
                      ├─ 数据层 + 后端 + 持久化     ├─ 美股覆盖（N7）
                      └─ 298 项断言回归门禁         ├─ 交易笔记完整闭环（G3/N1）
                                                   ├─ 资金流向评估（N3）
                                                   └─ 工程化栈评估（§7.3）
```

---

## 十二、风险 & 注意事项

| 风险 | 影响 | 缓解措施 |
|------|------|---------|
| 数据源不稳定 | akshare/新浪接口变动致抓取失败 | 健康检查横幅 + 离线补全 `extra_stocks.js` + 优雅降级文案 |
| 双 SOTP 命名冲突 | 改动易破 QA | V3 前不改名，统一方案见 Q1 |
| file:// 持久化缺失 | 用户误以为数据丢失 | 明确提示用本地服务 + 导出/导入 |
| 原型可扩展性 | 零构建多文件后期维护成本 | V3 评估增量工程化（§7.3） |
| 静态数据时效 | 宏观/情绪过期 | D2/D5 留刷新接入点，V3 接实时源 |

---

## 附录

### A. 主要文件清单（V2 快照）
- 入口：`prototype.html`、`homepage.html`、`app-theme.css`（浅色主题覆盖）、`styles.css`
- 脚本（`js/`）：`app.js` `detail.js` `list.js` `sidebar.js` `state.js` `data.js` `panels.js` `sixgate.js` `intrinsic.js` `buysell.js` `sotp.js` `techkline.js` `macro.js` `policy.js` `us_policy.js` `celebrity.js` `merge_cache.js`
- 数据（根）：`real_data.js` `business_segments.js` `heat_data.js` `industry_data.js` `management_speech_data.js` `celebrity_data.js` `macro_data.js` `policy_data.js` `us_policy_data.js` `opinion_data.js` `extra_stocks.js` `data_cache.js`
- 后端：`data_server.py` `fetch_data.py` `gen_extra_stocks.py`
- 测试：`qa_*.cjs`（35+ 文件，其中 10 套核心 ≈ 298 断言）+ `qa/`
- 文档：`PRD_复盘宝_V2.md`（本文件）

### B. 股票覆盖（V2）
- 全部 16 只样本股（A股 + 港股）：002594.SZ 比亚迪、601318.SH 中国平安、600887.SH 伊利股份、002027.SZ 分众传媒、09988.HK 阿里巴巴、603259.SH 药明康德、600276.SH 恒瑞医药、300033.SZ 同花顺、002416.SZ 爱施德、600133.SH 东湖高新、002327.SZ 富安娜、01810.HK 小米集团-W、002555.SZ 三七互娱、300274.SZ 阳光电源
- 2 只离线补全股：`extra_stocks.js` → 600585（海螺水泥）、600036（招商银行），含全量行情/分红/1828天K线/财报/六关
- 合计运行时 `allStocks` = 16 只

### C. 核心 QA 套件（10 套，≈298 断言全绿）
`qa_fundamental`(59) · `qa_opinion_tab`(40) · `qa_tech_signals`(41) · `qa_techkline`(37) · `qa_panel_gauge`(27) · `qa_futuresotp`(26) · `qa_buysell_sotp_scenario`(25) · `qa_management_speech`(16) · `qa_detail_buysell_inject`(12) · `qa_extra_stocks`(15)

### D. Git 版本信息
- 当前快照分支：`feature/stockinsight-panels`
- 版本标签：`v2`（annotated，标记本 PRD 对应代码状态）
- 后续优化分支：`feature/stockinsight-v3`（从 `v2` 切出，承载 §十/§十一 的 V3 工作）
- 提交约定：功能改动须过全量 QA；新模块同步补 `qa_*.cjs`
