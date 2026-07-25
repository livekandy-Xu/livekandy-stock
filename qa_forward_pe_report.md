==================================================================
  StockInsight · 预期市盈率（Forward P/E）子卡 · 单元回归验证
==================================================================
运行环境   : node C:\Users\honor\.workbuddy\binaries\node\versions\22.22.2\node.exe
测试项总数 : 24  |  通过 24  |  失败 0
通过率     : 100%
------------------------------------------------------------------
  [PASS] S0: node --check js/panels.js
  [PASS] S0: node --check qa_forward_pe.cjs
  [PASS] L0: js/panels.js vm 加载无抛错且新函数已暴露
  [PASS] A: hasData===true  | hasData=true
  [PASS] A: g===10  | g=10
  [PASS] A: gSource==="财报同比"  | gSource=财报同比
  [PASS] A: forwardProfit12M≈121  | fwd12=121.00000000000001
  [PASS] A: forwardPE≈8.26 (1000/121)  | fwdPE=8.264462809917354
  [PASS] A: trailingPEcalc≈9.09 (1000/110)  | ttmPE=9.090909090909092
  [PASS] A: extreme===false  | extreme=false
  [PASS] B: g===20  | g=20
  [PASS] B: gSource==="分析师一致预期"  | gSource=分析师一致预期
  [PASS] B: forwardPE≈7.58 (1000/132)  | fwdPE=7.575757575757576
  [PASS] B: extreme===false  | extreme=false
  [PASS] C: hasData===false  | hasData=false
  [PASS] D: extreme===true  | extreme=true
  [PASS] D: forwardPE===25 (1000/40，任务书"2.5"为笔误)  | fwdPE=25
  [PASS] R-A: renderForwardPECard(用例A)  | len=1217
  [PASS] R-B: renderForwardPECard(用例B)  | len=1152
  [PASS] R-C: renderForwardPECard(用例C)  | len=54
  [PASS] P: tab-fund innerHTML 含「预期市盈率」  | len=12298
  [PASS] P: tab-fund innerHTML 含 8.26（新卡已接入面板）  | 命中8.26=true
  [PASS] P: tab-fund innerHTML 含「核心估值」（既有估值卡未被破坏）
  [PASS] P: tab-fund innerHTML 含「分红回报」（既有分红卡未被破坏）
------------------------------------------------------------------
说明       : 用例D需求笔误 "forwardPE≈2.5（1000/40）"，实际 1000/40=25；本测试按透明公式断言 25。
==================================================================