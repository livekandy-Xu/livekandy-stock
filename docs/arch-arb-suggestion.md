# 架构评审：首页「套利空间」+ 个股建议买卖价（增量前端）

> 评审人：高见远（架构师）｜基于主理人已核实的 prototype.html 代码事实

## 一、对你方案的关键纠正

**1. 套利空间必须恒用 priceO，不能用 getEffSell（最重要）**
需求#1 明确定义「建议卖出价 = 六关乐观价 priceO」，与用户是否手动填卖价无关。因此：
- 首页/侧边栏/列表/详情头部的「套利空间」= `(getSuggestedSell(s).price − curr)/curr`，其中 `getSuggestedSell` **恒返 priceO**（或 fallback），**不读 manual**。
- `getEffSell`/`getEffBuy`（按 manual/auto 取价）**仅用于偏离面板的「目标买卖价差」及交易参考**，不用于套利空间指标。
- UI 提示：套利空间旁加小字「基于乐观情景价」，避免用户误以为是「我的卖价空间」。

**2. buy_source/sell_source 新维度：必要且正确**
已核实 `buy_method`/`sell_method` 是输入方式（direct/pe/yield/marketcap，1139-1144），与「系统/手动」正交，必须新增维度。命名同意。

**3. 港股 fallback 的 30% 是假值**
`scenario=null` 时 `getSuggestedSell` 返 `current×1.3` → 套利空间恒显 30%，每只港股一模一样，误导。建议：`basis==='fallback'` 时套利空间显示「—/分析不可用」，而非假 30%。

**4. 命名冲突范围已确认（仅 2 处）**
grep 确认全文件仅 `1088`（详情头部）与 `1284`（偏离面板）含「套利空间」。方案无误：详情头部旧 `(sell−buy)/buy` → 新 `(priceO−curr)/curr`；偏离面板 `1284` → 改名「目标买卖价差」保留 `(sell−buy)/buy`（改用 `getEffBuy/getEffSell`）。

**5. analysis/fallback 徽标**
统一用「系统建议」单徽标即可，无需在徽标上区分；但 fallback 时套利空间显示「—」（见第3点）。

## 二、风险清单

- **[P0] calcSixGate 无缓存**：已核实返回 `{gates:[g1..g6]}`，无 `s._gates`（grep `_gates` 无结果）。renderStockList 排序+渲染对 14+ 股每轮调 `getSuggestedSell` = 数十次完整六关重算/次绘制。→ 新增 `getGates(s)` 缓存（`s._gates`，数据变更时失效），`getSuggestedX` 只读缓存。
- **[P0] NaN 防护**：`priceO` 在 `scenario` 存在时必为数字，但 `curr=0/undefined` 仍需守卫；fallback 的 `current×1.3` 也需 `curr>0` 守卫。
- **[P1] 老 localStorage 迁移**：旧数据无 source 字段，默认 `'auto'`+recompute 会**覆盖用户旧手动价**（旧 UI 无 manual 概念）。建议迁移启发式：存价 ≈ `0.85/1.3×current` → `'auto'`；明显不同 → `'manual'`（保留用户意图）。
- **[P1] recompute 误覆盖 manual**：你的 `source==='auto'` 守卫正确；但需保证 recompute **不在数据就绪前**跑（否则 auto 股永久停留 fallback 30%）；`resetToAuto` 后要对该股重跑 recompute。
- **[P1] recompute 调用遗漏**：须覆盖 4 条路径 + 自定义股创建 + resetToAuto，漏一即陈旧价。
- **[P2] 加载闪烁**：loadSettings 时 recompute 可能用陈旧分析→先显 30%，刷新后纠正。可接受，post-fetch 再 recompute 即可。
- **[P2] 偏离面板须用 getEffBuy/getEffSell**：确认 `updateDeviation` 的 `buyP/sellP`（1284 附近）改用 `getEff*` 而非裸 `s.buy_price`。

## 三、有序任务清单

**T1 字段与迁移** ｜ prototype.html:303-332(saveSettings/loadSettings)、392-412、595-596、754-768
saveSettings/loadSettings 增读写 `buy_source`/`sell_source`（默认 `'auto'`）；三处默认创建补 `buy_source:'auto',sell_source:'auto'`；loadSettings 加迁移启发式（见 P1 风险）。依赖：无。

**T2 六关缓存 + 建议价函数** ｜ 新增于 calcSixGate(1974) 后 / renderSidebar(816) 前
新增 `getGates(s)`（缓存 `s._gates`，数据变失效）；`getSuggestedBuy/Sell(s)`（scenario 取 priceP/priceO，否则 `current×0.85/1.3`，含 curr/priceO 守卫，返 `{price,basis}`）；`getEffBuy/Sell(s)`（manual→`s.x_price`，否则 getSuggestedX）。依赖：T1。

**T3 recomputeAutoPrices + 调用时机** ｜ 调用点：loadSettings 末尾、refreshAllStockData 完成、autoFetchStockData 完成、自定义股创建(392/754)、resetToAuto
仅对 `source==='auto'` 重写 `x_price`；manual 不动。依赖：T1, T2。

**T4 套利空间三处接入 + 排序 + 改名** ｜ renderSidebar:816-840、renderStockList:925-987(加列+case 'arb')、renderDetail:1060/1065/1088(改新口径)、updateDeviation:1284(改名「目标买卖价差」改用 getEff*)
统一 `arbPct = cur>0 ? (getSuggestedSell(s).price−cur)/cur*100 : 0`；fallback 显「—」。依赖：T2。

**T5 价格卡片 UI 区分 + 恢复 + CSS** ｜ renderPriceCard:1135-1159、onInputChange:1197-1228、renderDetail 目标买入/卖出(1084-1086)
onInputChange 写入置 `source='manual'`；`source==='auto'` 显「系统建议」徽标+预填建议价，`'manual'` 显「我填写」+「恢复系统建议」(resetToAuto→recompute→重渲染)；详情头部目标买入/卖出加小徽标；CSS 增 `.target-arb`/`.price-src(.auto/.manual)`/`.restore-btn`。依赖：T2, T3。
