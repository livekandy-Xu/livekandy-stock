==================================================================
  StockInsight · 「🇺🇸 美国政策」独立渲染断言 (QA: 严过关 / Yan)
==================================================================
运行环境   : node C:\Users\honor\.workbuddy\binaries\node\versions\22.22.2\node.exe
加载范围   : policy_data.js + js/policy.js + us_policy_data.js + js/us_policy.js
测试项总数 : 27  |  通过 27  |  失败 0
通过率     : 100%
------------------------------------------------------------------
  [PASS] SYNTAX: node --check us_policy_data.js
  [PASS] SYNTAX: node --check js/us_policy.js
  [PASS] LOAD/CALL: 四文件注入 + showUSPolicy() 调用无抛错
  [PASS] RENDER-A: 含「美国政策」
  [PASS] RENDER-A: 含「代表性」说明字样
  [PASS] RENDER-B: 含「大选」type 标签
  [PASS] RENDER-B: 含「中期选举」type 标签
  [PASS] RENDER-B: 含「国情咨文」type 标签
  [PASS] RENDER-B: 含「FOMC」type 标签
  [PASS] RENDER-C: 含「美联储」
  [PASS] RENDER-C: 含「联邦基金利率」
  [PASS] RENDER-C: 含「美元指数」或「DXY」
  [PASS] RENDER-D: 含「政策引导方向」
  [PASS] RENDER-D: forecast 含「中期选举」
  [PASS] RENDER-D: forecast 含「国情咨文」
  [PASS] RENDER-E: 含传导说明(中美利差/北向资金/估值 任一)
  [PASS] STRUCT: 恰好 7 张 .panel-card  | count=7
  [PASS] STRUCT: 7 张卡顺序正确(时间轴→政党对比→美联储→国会→引导方向→预告→货币政策)  | lastIdx=17975
  [PASS] SIDE-EFFECT: 入口副作用 homeView==='uspolicy'  | homeView="uspolicy"
  [PASS] DATA: window.US_POLICY_DATA 存在  | type=object
  [PASS] DATA: timeline 为非空数组 且 长度≥5  | len=7
  [PASS] DATA: partyCompare 为非空对象 且 dimensions 维度≥6  | isObject=true dimsLen=8
  [PASS] DATA: fomc 为非空数组 且 长度≥2  | len=3
  [PASS] DATA: congress 为非空数组 且 长度≥3  | len=4
  [PASS] DATA: directionThemes 为非空数组 且 长度≥4  | len=5
  [PASS] DATA: forecast 为非空数组 且 长度≥6  | len=8
  [PASS] DATA: monetaryPolicy 为对象 且 series 长度≥6  | isObject=true seriesLen=7
------------------------------------------------------------------
智能路由判定 : NoOne
------------------------------------------------------------------
注：本脚本为独立验证，加载顺序复刻浏览器；依赖 policy.js 工具函数已一并注入。
==================================================================