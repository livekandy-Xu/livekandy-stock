================ StockInsight 模块化拆分 · 独立行为等价回归 (Edward) ================
Node      : v22.22.2
init 状态 : 正常完成
allStocks : 14 只

【S1 语法门禁 · node --check 各 js/*.js】
    OK   js/state.js
    OK   js/data.js
    OK   js/sidebar.js
    OK   js/list.js
    OK   js/detail.js
    OK   js/intrinsic.js
    OK   js/sixgate.js
    OK   js/sotp.js
    OK   js/app.js
  → PASS

【S2 加载等价冒烟 · 拼接单串 + 单次 vm 运行 + init() 已执行】
    - allStocks 非空: PASS (length=14, 预期≈14)
    - 关键函数为 function: PASS (calcSixGate, getSuggestedBuy, getSuggestedSell, recomputeAutoPrices, renderStockList)
    - recomputeAutoPrices() 后有限 buy/sell 价条数: 28 → PASS
      示例: 002594.SZ buy=68.56 ; 002594.SZ sell=104.86 ; 601318.SH buy=42.1
  → PASS

【S3 买入价倒置等价 · 全部 A 股(sixgate) 建议买入价(priceP) ≤ 建议卖出价(priceO)】
    A 股(带 sixgate)数: 12 (预期≈12)
      ✓ 002594.SZ priceP=56.51 priceO=104.87
      ✓ 601318.SH priceP=34.49 priceO=64.57
      ✓ 600887.SH priceP=17.01 priceO=31.53
      ✓ 002027.SZ priceP=3.39 priceO=6.31
      ✓ 603259.SH priceP=87.69 priceO=162.57
      ✓ 600276.SH priceP=37.68 priceO=48.94
      ✓ 300033.SZ priceP=180.64 priceO=216.59
      ✓ 002416.SZ priceP=6.31 priceO=11.72
      ✓ 600133.SH priceP=5.59 priceO=10.4
      ✓ 002327.SZ priceP=4.26 priceO=7.94
      ✓ 002555.SZ priceP=13.41 priceO=24.92
      ✓ 300274.SZ priceP=96.07 priceO=177.76
    异常数 anomaly=0 → PASS
    同花顺 300033.SZ: priceP≈180.64 < priceO≈216.59 (预期 priceP≈180.64, priceO≈216.59)
      顺序 priceP<priceO: PASS | 量级吻合≈(180.64/216.59): YES
  → PASS

【S4 详情页 4 项等价】
    - S4-1 首页列表含「跨公司六关总览」按钮文本: PASS
    - S4-2 手动填买入价 → 卡片含「我填写的」徽标: PASS
    - S4-3 港股(09988.HK) sell=manual → 套利空间降级为「—」: PASS
    - S4-4 手动填卖出价 → 卡片含「建议卖出价」且套利空间为真实百分比("+30.4%"): PASS
  → PASS

------------------------------------------------------------------
场景级: 4/4 PASS
细项级: 18/18 PASS
------------------------------------------------------------------
各场景结果:
  [S1] 语法门禁 (9/9 node --check)  PASS  | 9 文件全部通过
  [S2] 加载等价冒烟  PASS  | allStocks=14, 关键函数齐备, 有限价=28
  [S3] 买入价倒置等价 (anomaly=0)  PASS  | A股数=12, anomaly=0
  [S4] 详情页 4 项等价  PASS  | 4/4 子项
------------------------------------------------------------------
智能路由判定 : NoOne
测试通过率   : 场景 100% / 细项 100%
已知问题数   : 0
==================================================================