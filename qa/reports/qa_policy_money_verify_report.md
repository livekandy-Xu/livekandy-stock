==================================================================
  StockInsight · 第 4 张「货币政策」卡 · 独立回归验证 (QA: 严过关)
==================================================================
运行环境   : node C:\Users\honor\.workbuddy\binaries\node\versions\22.22.2\node.exe
加载范围   : policy_data.js + js/policy.js（不加载 real_data.js）
测试项总数 : 29  |  通过 29  |  失败 0
通过率     : 100%
------------------------------------------------------------------
  [PASS] M1: node --check policy_data.js
  [PASS] M1: node --check js/policy.js
  [PASS] M2: policy_data.js + js/policy.js 注入沙箱无抛错
  [PASS] M2: showNationalPolicy() 调用无抛错
  [PASS] M3: renderMonetaryPolicy 为全局函数  | typeof=function
  [PASS] M3: showNationalPolicy 为全局函数  | typeof=function
  [PASS] M3: getNationalPolicyData 为全局函数  | typeof=function
  [PASS] M4: 7 张卡标题全部渲染且严格按序(时间轴→…→货币政策(4th)→…→预告)  | idxs=[373,4203,6737,9204,13934,14980,18595]
  [PASS] M4: 货币政策卡确为第 4 张（中央经济工作会议基调 < 货币政策 < 两会落实）  | cewc@6737 money@9204 lianghui@13934
  [PASS] M10: 源码 function renderMonetaryPolicy 定义存在  | at=7820
  [PASS] M10: 源码 showNationalPolicy 接线 renderMonetaryPolicy(data.monetaryPolicy)  | cewcBlock@1623 moneyCall@1809 lianghuiBlock@1920
  [PASS] M11: showNationalPolicy 调用全部 7 个 render（含既有的6个未被破坏）  | missing=[]
  [PASS] M11: 原 6 个 render 函数定义仍在 js/policy.js（未被删/改名）  | missingDefs=[]
  [PASS] M5: getNationalPolicyData() 返回对象  | type=object
  [PASS] M5: getNationalPolicyData().monetaryPolicy 存在
  [PASS] M9: monetaryPolicy 对象存在  | type=object
  [PASS] M9: monetaryPolicy.series 长度≥6 且每条含 7 字段(非空)  | len=7
  [PASS] M9: monetaryPolicy.indicators 为非空数组  | len=5
  [PASS] M9: monetaryPolicy.watch 为非空数组  | len=4
  [PASS] M6: 渲染含「货币政策」
  [PASS] M6: 渲染含「LPR」
  [PASS] M6: 渲染含「存款准备金」或「存准率」  | 存款准备金=true 存准率=true
  [PASS] M6: 渲染含「汇率」或「USD/CNY」  | 汇率=true USD/CNY=true
  [PASS] M6: 渲染含「适度宽松」
  [PASS] M7: 渲染含 ≥6 个 series 日期（共 7 条，命中 7）  | dates=["2026-06","2025-12","2025-05","2024-10","2024-02","2023-12","2023-06"] hit=7
  [PASS] M8: 渲染含「指标概览」（指标概览条）
  [PASS] M8: 渲染含指标名「1年期 LPR」
  [PASS] M8: 渲染含 watch 芯片文本「每月20日 LPR 报价是否调降」
  [PASS] M8: 渲染含 watch 芯片文本「人民币汇率在 7.0–7.3 区间的边界」
------------------------------------------------------------------
智能路由判定 : NoOne
------------------------------------------------------------------
聚焦范围     : 仅第 4 张「货币政策（利率/汇率变化）」卡增量 + 既有 6 张卡不回归
独立立场     : 不采信工程师 IS_PASS=YES/50-50 自测，本脚本自建 vm 沙箱+DOM 桩重判
==================================================================