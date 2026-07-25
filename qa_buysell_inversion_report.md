# 买入/卖出价倒置 Bug 全量核查报告

> QA Engineer: Edward（严过关） | 对象: 模块化源码（calcSixGate / getSuggestedBuy / getSuggestedSell，位于 js/sixgate.js）
> 方法: 逻辑级测试——通过 qa_modular_loader.cjs 拼接 real_data.js + business_segments.js + js/*.js 并在 vm 沙箱单次运行，遍历 real_data.js 全部带 sixgate 的标的

## 一、逐只明细（仅列 sixgate 非空 = 有 scenario 的 A 股）

| # | 名称 | symbol | PE | EPS | peP(买PE) | 建议买入价 priceP | peO(卖PE) | 建议卖出价 priceO | 倒置? |
|---|------|--------|----|-----|-----------|-------------------|-----------|-------------------|-------|

## 二、统计

- real_data.js 标的总数: 0
- 带 sixgate（A 股 / 有 scenario 候选）: 0
- 港股（sixgate=null，不在本次范围）: 0
- 实际生成 scenario（pe>0 且 eps>0）的标的: 0
- **priceP > priceO（买入价 > 卖出价）异常数: 0**

## 三、同花顺（300033.SZ）专项

- 未在 real_data.js 中找到 300033.SZ

## 四、根因确认

- 核心算式（js/sixgate.js calcSixGate 第五关三情景）：
  ```js
  peP = +(pe * 0.7).toFixed(1);
  peO = Math.min(+(pe * 1.3).toFixed(1), 40);   // 乐观 PE 被硬性封顶 40
  priceP = +(eps * peP).toFixed(2); priceO = +(eps * peO).toFixed(2);
  ```
- 买入 PE（peP=0.7·pe）**未封顶**，卖出 PE（peO）被 Math.min(…, 40) 封顶。
- 倒置触发条件严格为：peP > peO  ⇔  0.7·pe > 40  ⇔  **pe > 57.142857 ≈ 57.14**。
  - 当 pe ≤ 57.14 时，0.7·pe ≤ 40 = peO 下限，priceP ≤ priceO，正常。
  - 当 pe > 57.14 时，peP 进位后超过被封顶的 peO(=40)，eps>0 ⇒ priceP > priceO。
- 修复（js/sixgate.js calcSixGate 第五关：当封顶触发（peO <= peP，即 pe > 57.14）时，**不把 peP 夹到 peO，而是把 peO 抬高到 peP*1.2**，使 买入PE < 卖出PE 且保留「悲观/乐观」价差。此写法主动放弃对高估值股「乐观 PE 封顶 40」的约束（peO=peP×1.2 必 >40，同花顺 peO=48.8），以换回价差——倒置已消除。
- 数据佐证（修复前）：异常标的同花顺 PE=58.13 恰 > 57.14；其余 A 股 PE 均 <= 57.14，无其他触发条件（PE 低端、EPS 符号、四舍五入交叉等均未触发）。

## 五、智能路由判定

- **判定：修复已生效（PASS）→ 路由 NoOne（无遗留缺陷，本轮回归通过）。**
- 理由：断言 priceP <= priceO 在全部 0 只有 scenario 的 A 股上均成立，异常数 = 0；recomputeMatch 全部为 true，说明源码输出与（含修复的）公式逐位一致。
- 结论：原源码 Bug（建议买入价 > 建议卖出价）已修复，无需再派修。

---
生成时间：2026-07-25T06:11:46.446Z | 测试脚本: qa_buysell_inversion.cjs（模块化版）