# StockInsight · 阿里(09988.HK) 财报数据补齐 + 北向接入（T120–T122）

## 目标
用户选「全量接入为优先源」：用「腾讯自选股 WeStock」技能补齐两处缺口——
① 阿里近四季营收/净利/毛利率 + FCF（原因财年非自然年被 skipped）；
② 北向(陆股通)持仓 current 数据（原 akshare 卡在 2024-08）。

## 关键改动
1. **`js/quarterly_financials.js`（T120）**
   - 新增 `bySymbol['09988.HK']` 8 期单季行（由 `fetch_westock.py` 按财年组内预差分生成）。
   - 每行带 `preSingle:true` / `currency:"HKD"` / `is_annual` / `fy_end_mm:"0331"`。
   - `meta.hkQuarterly.skipped` 清空、`covered` 11→12、source 注明 WeStock。
2. **`js/panels_fund.js`（T118）**
   - `qtrackSingleOf` 新增 **preSingle 分支**：见标志直接取存储单季值，禁止再走日历季度二次差分（否则会把单季值当累计值错算）。
   - `renderFreeCashFlowCard`：FCF 筛选新增 `is_annual===true` 识别（阿里财年末 03-31 年报 FCF 现可入图）；单位按货币显示「亿港元 / 亿元」。
   - `renderQuarterlyTrackCard` 年度对比子表改为**财年感知归组**（财年末 `fy_end_mm` 驱动），阿里不再被自然年错位；加「财年对比 / 港元」标注。
   - `qtrackDownloadMD` 加财年/WeStock 口径说明。
3. **`js/holders.js`（T121）**
   - `renderHolderStructCard` 北向缺失时回退读静态 `NORTHBOUND_DATA`（WeStock，asof 2026-06-30）。
   - 删除「免费源停更于 2024-08」旧口径文案，改为动态标注数据来源。
4. **`prototype.html`**：新增 `<script src="js/northbound_data.js">`。
5. **新增生成器 `fetch_westock.py` + `js/northbound_data.js`**：52 只 A 股北向（全部 asof=2026-06-30）。

## QA 结果（聚焦回归）
`qa/_tmp_qa_ali.cjs` + `qa/_tmp_qa_track.cjs`：**23/23 PASS**
- 阿里 8 期单季值经 `qtrackDiffSingle` 正确透传（2954.77 / 3212.28 / 2715.63 / 2590.81…）。
- FCF 卡识别 is_annual 行，渲染「亿港元」且含阿里年报 FCF -564.58 / +840.21。
- 比亚迪 FCF 仍按原「亿元」口径不受影响。
- 北向无 2024 数据，比亚迪北向 asof=2026-06-30、pct=4.86。
- `skipped` 已清空。
- `preview_ali_finance.html` 真实渲染阿里两张卡无异常。

## 预览
- 独立预览：`preview_ali_finance.html`（调真实渲染函数 + 真实样式）。
- 应用预览：http://127.0.0.1:8091/prototype.html （点「阿里巴巴」→ 基本面 → ②近四季）。

## 待办
- 所有改动**尚未 commit**（含前序 state.js/data_server.py/holders.js/panels_fund.js/app.js + 本轮）。等用户拍板后提交。
- `fetch_westock.py` 可重跑刷新数据（剔除系统代理 + 重试，已固化）。
