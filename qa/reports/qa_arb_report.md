# QA 回归测试报告
## 范围
- 首页套利空间 (T4) + 个股买卖价 系统建议/我填写 区分 (T5)
- 类型：逻辑级测试（vm 沙箱加载 prototype.html 真实纯函数 + real_data.js；渲染函数静态审查覆盖）
## 场景结果
- **[A] 平安(601318.SH) 分析路径 [Brief 假定有 scenario]**: 5/5
  - PASS A.平安.getSuggestedSell.basis===analysis — basis=analysis, price=64.57, scenario=[object Object]
  - PASS A.平安.getSuggestedSell.price===scenario.priceO — price=64.57, priceO=64.57
  - PASS A.平安.getSuggestedBuy.basis===analysis — basis=analysis, price=34.49
  - PASS A.平安.getSuggestedBuy.price===priceP — price=34.49, priceP=34.49
  - PASS A.平安.getArbSpacePct≈(priceO−curr)/curr×100 — arb=30.36543508984452, expected=30.37
- **[A*] 比亚迪(002594.SZ) 分析路径 [对照验证]**: 5/5
  - PASS A*.比亚迪.getSuggestedSell.basis===analysis — basis=analysis
  - PASS A*.比亚迪.getSuggestedSell.price===priceO — price=104.87, priceO=104.87
  - PASS A*.比亚迪.getSuggestedBuy.basis===analysis — basis=analysis
  - PASS A*.比亚迪.getSuggestedBuy.price===priceP — price=56.51, priceP=56.51
  - PASS A*.比亚迪.getArbSpacePct≈(priceO−curr)/curr×100 — arb=30.014877262583695, expected=30.01
- **[B] 港股(09988.HK) fallback + 套利空间 null**: 3/3
  - PASS B.09988.getSuggestedSell.basis===fallback — basis=fallback, price=120.7
  - PASS B.09988.getArbSpacePct===null (首次加载 source=undefined) — arb=null（非 null → 泄漏假套利空间）
  - PASS B.09988.getArbSpacePct===null (归一化 source=auto) — arb=null
- **[C] recomputeAutoPrices auto重算/manual保持**: 2/2
  - PASS C.auto股.recompute后buy_price=建议价 — buy_price=34.49, expected=34.49
  - PASS C.manual股.recompute后buy_price不变 — buy_price=123.45
- **[D] 旧数据迁移 manual/auto 判定**: 2/2
  - PASS D.平安(偏离>2%).buy_source===manual — buy_source=manual, buy_price=47.05
  - PASS D.港股(≈默认).buy_source===auto — buy_source=auto, buy_price=78.92
- **[E] resetToAuto 重置回 auto**: 2/2
  - PASS E.resetToAuto后.buy_source===auto — buy_source=auto
  - PASS E.resetToAuto后.buy_price=建议价 — buy_price=56.51, expected=56.51
- **[F] 语法 node --check**: 1/1
  - PASS F.prototype.html 内联脚本 node --check 通过
## 汇总
- 总断言: 20 | 通过: 20 | 失败: 0 | 通过率: 100.0%
- 源码逻辑断言: 20/20
## 智能路由判定
- NoOne
## 已知问题
- 数量: 0