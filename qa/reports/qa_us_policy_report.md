==================================================================
  StockInsight · 首页「🇺🇸 美国政策」模块 · 独立回归验证 (QA: 严过关)
==================================================================
运行环境   : node C:\Users\honor\.workbuddy\binaries\node\versions\22.22.2\node.exe
加载范围   : policy_data.js + js/policy.js + us_policy_data.js + js/us_policy.js（不加载 real_data.js）
测试项总数 : 51  |  通过 51  |  失败 0
通过率     : 100%
------------------------------------------------------------------
  [PASS] SYNTAX: node --check us_policy_data.js
  [PASS] SYNTAX: node --check js/us_policy.js
  [PASS] LOAD: policy_data.js + js/policy.js + us_policy_data.js + js/us_policy.js 注入沙箱无抛错
  [PASS] CALL: showUSPolicy() 调用无抛错
  [PASS] RENDER: 模块标题含「美国政策」  | 命中=true
  [PASS] RENDER: 说明含「代表性示例数据」  | 命中=true
  [PASS] RENDER: 时间轴含「大选」
  [PASS] RENDER: 时间轴含「中期选举」
  [PASS] RENDER: 时间轴含「国情咨文」
  [PASS] RENDER: 时间轴含「FOMC」
  [PASS] RENDER: 时间轴含「预算&债务上限」
  [PASS] RENDER: 美联储区含「美联储」
  [PASS] RENDER: 美联储区含「联邦基金利率」
  [PASS] RENDER: 美联储区含「点阵图」或「宽松周期」
  [PASS] RENDER: 政党对比区含「民主党」
  [PASS] RENDER: 政党对比区含「共和党」
  [PASS] RENDER: 政党对比区含「TCJA」
  [PASS] RENDER: 国会立法区含「国会」
  [PASS] RENDER: 国会立法区含「芯片与科学法案」
  [PASS] RENDER: 政策引导方向区含「政策引导方向」
  [PASS] RENDER: 政策引导方向区含「国产替代」或「自主可控」
  [PASS] RENDER: 预告卡含「重大会议政策预告」
  [PASS] RENDER: 预告卡含「着重关注」维度
  [PASS] RENDER: 预告卡含「中期选举」
  [PASS] RENDER: 预告卡含「国情咨文」
  [PASS] RENDER: 货币政策卡含「联邦基金利率」
  [PASS] RENDER: 货币政策卡含「10Y 美债」
  [PASS] RENDER: 货币政策卡含「美元指数」或「DXY」
  [PASS] RENDER: 货币政策卡含「对 A股 / 港股传导」
  [PASS] RENDER: 货币政策卡含「北向资金」
  [PASS] RENDER: 入口副作用 homeView==='uspolicy'  | homeView="uspolicy"
  [PASS] DATA: window.US_POLICY_DATA 存在  | type=object
  [PASS] DATA: timeline 为非空数组 且 长度≥5  | len=7
  [PASS] DATA: partyCompare 为非空对象 且 dimensions 维度≥6  | isObject=true dimsLen=8
  [PASS] DATA: fomc 为非空数组 且 长度≥2  | len=3
  [PASS] DATA: congress 为非空数组 且 长度≥3  | len=4
  [PASS] DATA: directionThemes 为非空数组 且 长度≥4  | len=5
  [PASS] DATA: forecast 为非空数组 且 长度≥6  | len=8
  [PASS] DATA: monetaryPolicy 对象存在(非空对象,非数组)  | type=object
  [PASS] DATA: monetaryPolicy.series 为非空数组 且 长度≥6  | len=7
  [PASS] DATA: monetaryPolicy.transmission 非空（对A股/港股传导说明）
  [PASS] DATA: monetaryPolicy.watch 为非空数组  | len=4
  [PASS] DATA: timeline 覆盖核心 4 类 type（大选/中期选举/国情咨文/FOMC）  | found=["大选","中期选举","国情咨文","FOMC","预算&债务上限","大选","大选"]
  [PASS] REGRESS: js/list.js 含统一入口 showMacro（美国政策已并入宏观经济模块）
  [PASS] REGRESS: js/list.js 含「宏观经济」按钮文案
  [PASS] REGRESS: js/state.js 仍含 let homeView = 'list'（初始化逻辑未被破坏）
  [PASS] REGRESS: js/state.js 注释反映美国政策已并入宏观经济模块(macro)
  [PASS] REGRESS: prototype.html 含 us_policy_data.js 脚本标签
  [PASS] REGRESS: prototype.html 含 js/us_policy.js 脚本标签
  [PASS] REGRESS: js/policy.js 仍含 showNationalPolicy（国家政策入口未被破坏）
  [PASS] REGRESS: policy_data.js 仍含 NATIONAL_POLICY_DATA
------------------------------------------------------------------
智能路由判定 : NoOne
------------------------------------------------------------------
QA 自修备注  : 本模块为「国家政策」的平行镜像，复用 .policy-* 样式与 escapeHTML/signalClass/thermoBar
  工具函数；仅新增 .us-* 类型配色类，未改动 policy.js / policy_data.js / detail.js / app.js / state.js 核心逻辑。
==================================================================