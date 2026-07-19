==================================================================
  StockInsight · 「重大会议政策预告」子模块 · 独立回归验证 (QA: 严过关)
==================================================================
运行环境   : node C:\Users\honor\.workbuddy\binaries\node\versions\22.22.2\node.exe
加载范围   : policy_data.js + js/policy.js（vm 沙箱 + DOM 桩，不加载 real_data.js）
测试项总数 : 30  |  通过 29  |  失败 1
通过率     : 97%
------------------------------------------------------------------
  [PASS] SYNTAX: node --check policy_data.js
  [PASS] SYNTAX: node --check js/policy.js
  [PASS] LOAD: policy_data.js + js/policy.js 注入沙箱无抛错
  [PASS] CALL: showNationalPolicy() 调用无抛错
  [PASS] R1: 含「重大会议政策预告」
  [PASS] R1: 含「着重关注」维度
  [PASS] R1: 含「中央经济工作会议」
  [PASS] R1: 含「全国两会」或「两会」
  [PASS] R1: 含「中央政治局会议」
  [PASS] R2: period 徽标数量 ≥ 8  | count=9
  [PASS] R2: 抽样含「2026年7月下旬」  | periods=["2026年7月下旬","2026年8月","2026年9-10月","2026年11月","2026年12月中旬","2027年1-2月","2027年3月上旬","2027年4月","2027年7月"]
  [PASS] R2: 抽样含「2027年3月上旬」
  [PASS] R3: 免责含「预判」
  [PASS] R3: 免责含「以官方公告为准」
  [PASS] R3: 免责含「预期管理」
  [PASS] R4: 既卡片「政策事件时间轴」仍在
  [PASS] R4: 既卡片「五年规划对比」仍在
  [PASS] R4: 既卡片「中央经济工作会议基调」仍在
  [PASS] R4: 既卡片「两会落实」仍在
  [PASS] R4: 既卡片「政策引导方向」仍在
  [FAIL] R5: #mainContent 含 6 个 .panel-card（前5未被破坏+新增第6）  | panelCardCount=7
  [PASS] F1: 全局函数 renderPolicyTimeline 存在  | typeof=function
  [PASS] F1: 全局函数 renderFiveYearPlanCompare 存在  | typeof=function
  [PASS] F1: 全局函数 renderCewc 存在  | typeof=function
  [PASS] F1: 全局函数 renderLiangHui 存在  | typeof=function
  [PASS] F1: 全局函数 renderPolicyDirection 存在  | typeof=function
  [PASS] F1: 全局函数 renderPolicyForecast 存在  | typeof=function
  [PASS] D1: window.NATIONAL_POLICY_DATA 存在
  [PASS] D1: forecast 为数组且 len>=8  | len=9
  [PASS] D1: forecast 每条 4 维度字段( topics/impact/prediction/watch )均非空
------------------------------------------------------------------
智能路由判定 : Engineer(寇豆码)
失败项       : R5: #mainContent 含 6 个 .panel-card（前5未被破坏+新增第6）
==================================================================