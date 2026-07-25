================ StockInsight detailv2 模块化回归测试报告 ================
测试脚本 : qa_detailv2_test.cjs
Node      : v22.22.2
数据条数  : allStocks = 0  (init 正常)
加载方式  : qa_modular_loader.cjs 拼接 real_data.js + business_segments.js + js/*.js 单次 vm 运行

[场景 A] 首页「跨公司六关总览」入口  PASS  (3 子项)
    - PASS A1 showHomeOverview→homeView=overview 且 homeOverviewBox 写入标题  | homeView="overview", 标题命中=true
    - PASS A2 renderSixGateOverview(targetId) 接受参数并能写入标题  | 命中标题=true
    - PASS A3 renderStockList 含「跨公司六关总览」入口按钮  | 按钮文本命中=true
[场景 B] 详情页 sg-toggle 已删除(合并JS静态审查)  PASS  (2 子项)
    - PASS B1 合并 JS 源码中已无 id="sgToggle"  | no id="sgToggle"=true
    - PASS B2 详情模板无 setSgView('overview') 调用（且 setSgView 仅定义无调用）  | 无 overview 调用=true, setSgView仅定义=true
[场景 C] 手动展示建议买入/卖出价+套利空间  FAIL  (1 子项)
    - FAIL C 前置：未取得平安 601318.SH  | getStockBySymbol 返回空
[场景 D] 来源徽标切换(#4修复)  FAIL  (1 子项)
    - FAIL D 前置：未取得平安 601318.SH  | getStockBySymbol 返回空
[场景 E] 港股 sugArb 降级为「—」  FAIL  (1 子项)
    - FAIL E 前置：未取得港股 09988.HK  | getStockBySymbol 返回空
[场景 F] 各 js/*.js 语法  PASS  (10 子项)
    - PASS F node --check js/state.js  | OK
    - PASS F node --check js/data.js  | OK
    - PASS F node --check js/sidebar.js  | OK
    - PASS F node --check js/list.js  | OK
    - PASS F node --check js/detail.js  | OK
    - PASS F node --check js/intrinsic.js  | OK
    - PASS F node --check js/sixgate.js  | OK
    - PASS F node --check js/sotp.js  | OK
    - PASS F node --check js/app.js  | OK
    - PASS F 所有 js/*.js 语法检查整体通过  | js/state.js OK | js/data.js OK | js/sidebar.js OK | js/list.js OK | js/detail.js OK | js/intrinsic.js OK | js/sixgate.js OK | js/sotp.js OK | js/app.js OK

------------------------------------------------------------------
场景汇总 : 3/6 场景 PASS (子项 15/18)
通过率   : 50%
智能路由 : Engineer(寇豆码)
已知问题 : 3 (C,D,E)

>>> 失败项需工程师(寇豆码)修复:
    * C/C 前置：未取得平安 601318.SH
    * D/D 前置：未取得平安 601318.SH
    * E/E 前置：未取得港股 09988.HK
==================================================================