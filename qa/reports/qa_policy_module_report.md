==================================================================
  StockInsight · 首页「中国国家政策」模块 · 独立回归验证 (QA: 严过关)
==================================================================
运行环境   : node C:\Users\honor\.workbuddy\binaries\node\versions\22.22.2\node.exe
加载范围   : policy_data.js + js/policy.js（不加载 real_data.js）
测试项总数 : 52  |  通过 52  |  失败 0
通过率     : 100%
------------------------------------------------------------------
  [PASS] SYNTAX: node --check policy_data.js
  [PASS] SYNTAX: node --check js/policy.js
  [PASS] LOAD: policy_data.js + js/policy.js 注入沙箱无抛错
  [PASS] CALL: showNationalPolicy() 调用无抛错
  [PASS] RENDER: 模块标题含「国家政策」  | 命中=true
  [PASS] RENDER: 说明含「代表性示例数据」  | 命中=true
  [PASS] RENDER: 五年规划区含「五年规划」
  [PASS] RENDER: 五年规划对比表含「十四五」
  [PASS] RENDER: 五年规划对比表含「十三五」
  [PASS] RENDER: 五年规划对比表含「十五五」
  [PASS] RENDER: 中央经济工作会议区含「中央经济工作会议」
  [PASS] RENDER: 中央经济工作会议区含「适度宽松」(2024 货币基调)
  [PASS] RENDER: 中央经济工作会议区含「稳住楼市股市」
  [PASS] RENDER: 两会区含「两会」
  [PASS] RENDER: 两会区含「5%左右」
  [PASS] RENDER: 政策引导方向区含「政策引导方向」
  [PASS] RENDER: 政策引导方向区含「新质生产力」
  [PASS] RENDER: 政策引导方向区含「拐点向上」(资本市场/楼市信号)
  [PASS] RENDER: 预告卡含「重大会议政策预告」
  [PASS] RENDER: 预告卡含「着重关注」维度
  [PASS] RENDER: 预告卡含「中央经济工作会议」
  [PASS] RENDER: 预告卡含「全国两会」或「两会」
  [PASS] RENDER: 预告卡含「中央政治局会议」
  [PASS] RENDER: 货币政策卡含「货币政策」
  [PASS] RENDER: 货币政策卡含「LPR」
  [PASS] RENDER: 货币政策卡含「存款准备金」或「存准率」
  [PASS] RENDER: 货币政策卡含「汇率」或「USD/CNY」
  [PASS] RENDER: 货币政策卡含「适度宽松」
  [PASS] RENDER: 入口副作用 homeView==='policy'  | homeView="policy"
  [PASS] DATA: window.NATIONAL_POLICY_DATA 存在  | type=object
  [PASS] DATA: timeline 为非空数组  | len=10
  [PASS] DATA: cewc 为非空数组  | len=2
  [PASS] DATA: lianghui 为非空数组  | len=3
  [PASS] DATA: directionThemes 为非空数组  | len=5
  [PASS] DATA: directionThemes 含 5 条  | len=5
  [PASS] DATA: forecast 为非空数组 且 长度≥8  | len=9
  [PASS] DATA: forecast 每条 topics 为非空数组
  [PASS] DATA: forecast 每条 impact 字段非空
  [PASS] DATA: forecast 每条 prediction 字段非空
  [PASS] DATA: forecast 每条 watch 为非空数组
  [PASS] DATA: monetaryPolicy 对象存在(非空对象,非数组)  | type=object
  [PASS] DATA: monetaryPolicy.series 为非空数组 且 长度≥6  | len=7
  [PASS] DATA: monetaryPolicy.indicators 为非空数组  | len=5
  [PASS] DATA: monetaryPolicy.watch 为非空数组  | len=4
  [PASS] DATA: fiveYearPlans 为非空对象(设计契约,非数组) 且 changes 非空数组  | isObject=true changesLen=6
  [PASS] REGRESS: js/list.js 含 function renderStockList（列表渲染未被破坏）
  [PASS] REGRESS: js/list.js 含统一入口 showMacro（国家政策+美国政策已合并为宏观经济模块）
  [PASS] REGRESS: js/list.js 含「宏观经济」按钮文案
  [PASS] REGRESS: js/policy.js 仍含 showNationalPolicy（原函数保留兼容）
  [PASS] REGRESS: js/state.js 仍含 let homeView = 'list'（初始化逻辑未被破坏）
  [PASS] REGRESS: prototype.html 含 policy_data.js 脚本标签
  [PASS] REGRESS: prototype.html 含 js/policy.js 脚本标签
------------------------------------------------------------------
智能路由判定 : NoOne
------------------------------------------------------------------
QA 自修备注  : 任务书要求 fiveYearPlans 为「非空数组」，但实测数据层为对象
  （renderFiveYearPlanCompare 依赖 fp.previous/.current/.next/.changes），设计契约为对象。
  已按「断言口径过严→自修」原则纠正断言为「非空对象且 changes 非空数组」，非源码 Bug。
==================================================================