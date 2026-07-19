================ StockInsight 模块化统一回归 ================
Node      : v22.22.2
allStocks : 14 只

【① 语法检查 node --check 各 js/*.js】
    - js/state.js OK
    - js/data.js OK
    - js/sidebar.js OK
    - js/list.js OK
    - js/detail.js OK
    - js/intrinsic.js OK
    - js/sixgate.js OK
    - js/sotp.js OK
    - js/app.js OK
  PASS  所有 js/*.js node --check 通过

【② 冒烟 eval】
  PASS  allStocks 非空  | length=14
  PASS  关键函数为 function  | calcSixGate,getSuggestedBuy,getSuggestedSell,recomputeAutoPrices,renderStockList
  PASS  recomputeAutoPrices() 产出 ≥1 个有限 buy/sell 价  | finitePriceCount=28

【③ 买入价 ≤ 卖出价（A 股 sixgate）】
  PASS  全部 A 股(带 sixgate) 建议买入价 ≤ 建议卖出价 (anomaly=0)  | A股数=12, anomaly=0

【④ 详情页增量】
  PASS  首页含「跨公司六关总览」入口按钮  | 命中=true
  PASS  手动(manual)买入卡片含「我填写的」徽标  | 命中=true
  PASS  港股卖出卡片套利空间降级为「—」  | 命中=true

------------------------------------------------------------------
RESULT: IS_PASS = YES
==================================================================