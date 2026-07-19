==================================================================
  StockInsight · 数据持久化修复 · 独立回归验证 (QA: 严过关)
==================================================================
运行环境   : node C:\Users\honor\.workbuddy\binaries\node\versions\22.22.2\node.exe
加载范围   : js/data.js + js/state.js + js/sixgate.js（沙箱，不加载 real_data.js）
测试项总数 : 37  |  通过 37  |  失败 0
通过率     : 100%
------------------------------------------------------------------
  [PASS] SYNTAX: node --check js/data.js
  [PASS] SYNTAX: node --check js/state.js
  [PASS] SYNTAX: node --check js/sixgate.js
  [PASS] REGRESS: data.js 含 function persistStockQuote
  [PASS] REGRESS: data.js 含 function loadPersistedQuotes
  [PASS] REGRESS: data.js 含 function refreshAgeText
  [PASS] REGRESS: data.js finishRefresh 内含 saveSettings()（recomputeAutoPrices 之后）
  [PASS] REGRESS: data.js refreshAllStockData onload 成功分支调 persistStockQuote(task.stock)
  [PASS] REGRESS: state.js init 合并 loadPersistedQuotes
  [PASS] REGRESS: state.js init 把 lastRefreshed 并入 s
  [PASS] REGRESS: state.js loadSettings 内部仍调 recomputeAutoPrices
  [PASS] REGRESS: sixgate.js recomputeAutoPrices 保留 manual buy
  [PASS] REGRESS: sixgate.js recomputeAutoPrices 仅 auto 重算 buy
  [PASS] REGRESS: list.js 含 dataAgeBadge 徽标
  [PASS] REGRESS: detail.js 含该股票 refreshAgeText 徽标
  [PASS] REGRESS: styles.css 含 .data-age / static / live / cached 四态
  [PASS] LOAD: data.js/state.js/sixgate.js 注入沙箱 + 关键函数暴露
  [PASS] A1: persistStockQuote 调用无抛错
  [PASS] A1: localStorage stockinsight_quotes 含 000001.SZ  | present=true
  [PASS] A1: current_price===12  | got=12
  [PASS] A1: lastRefreshed 为数字  | got=number
  [PASS] A2: init() 模拟刷新无抛错
  [PASS] A2: allStocks 含 000001.SZ  | found=true
  [PASS] A2: current_price===12（非静态 10，持久化复活成功）  | got=12
  [PASS] A2: lastRefreshed 存在且为数字  | got=number
  [PASS] B1: recompute 后 buy_price===9（manual 保留）  | got=9
  [PASS] B1: recompute 后 sell_price===15（manual 保留）  | got=15
  [PASS] B1: saveSettings 无抛错
  [PASS] B2: 刷新后 buy_price===9（未被建议价覆盖）  | got=9
  [PASS] B2: 刷新后 buy_source==='manual'  | got=manual
  [PASS] C: 构造双股 + recompute 无抛错
  [PASS] C: A(auto) buy_price≈20*0.85=17（被重算）  | got=17
  [PASS] C: B(manual) buy_price 保持 9（不被重算）  | got=9
  [PASS] D: null → cls=static  | got=static
  [PASS] D: Date.now() → cls=live  | got=live
  [PASS] D: -1h → cls=cached  | got=cached
  [PASS] D: -1h text 含「缓存」  | got=缓存（更新于 18:51）
------------------------------------------------------------------
智能路由判定 : NoOne
源码阅读结论 :
  ① data.js   : persistStockQuote/loadPersistedQuotes/refreshAgeText 齐备；
                refreshAllStockData onload 成功分支已调 persistStockQuote(task.stock)；
                finishRefresh 在 recomputeAutoPrices() 后新增 saveSettings()。 ✔
  ② state.js  : init 构建 allStocks（含自定义股）后、渲染前合并 loadPersistedQuotes
                （含 lastRefreshed）；loadSettings 后移，移除了原独立首个 recompute，无竞态。 ✔
  ③ sixgate.js: recomputeAutoPrices 已加固，manual 绝不覆盖，仅 auto 重算。 ✔
  ④ 徽标/样式: list.js 加 dataAgeBadge、detail.js 加个股新鲜度徽标、
                styles.css 增 .data-age 四态。 ✔
==================================================================