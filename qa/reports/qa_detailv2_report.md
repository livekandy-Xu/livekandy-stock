================ StockInsight detailv2 模块化回归测试报告 ================
测试脚本 : qa_detailv2_test.cjs
Node      : v22.22.2
数据条数  : allStocks = 14  (init 正常)
加载方式  : qa_modular_loader.cjs 拼接 real_data.js + business_segments.js + js/*.js 单次 vm 运行

[场景 A] 首页「跨公司六关总览」入口  PASS  (3 子项)
    - PASS A1 showHomeOverview→homeView=overview 且 homeOverviewBox 写入标题  | homeView="overview", 标题命中=true
    - PASS A2 renderSixGateOverview(targetId) 接受参数并能写入标题  | 命中标题=true
    - PASS A3 renderStockList 含「跨公司六关总览」入口按钮  | 按钮文本命中=true
[场景 B] 详情页 sg-toggle 已删除(合并JS静态审查)  PASS  (2 子项)
    - PASS B1 合并 JS 源码中已无 id="sgToggle"  | no id="sgToggle"=true
    - PASS B2 详情模板无 setSgView('overview') 调用（且 setSgView 仅定义无调用）  | 无 overview 调用=true, setSgView仅定义=true
[场景 C] 手动展示建议买入/卖出价+套利空间  PASS  (2 子项)
    - PASS C1 平安 buy=manual 卡片含「建议买入价」+ sugText(¥34.49)  | basis=analysis, sugText匹配=true
    - PASS C2 平安 sell=manual 卡片含「建议卖出价」+ 非「—」套利空间(+30.4%)  | basis=analysis, 套利空间命中=true
[场景 D] 来源徽标切换(#4修复)  PASS  (3 子项)
    - PASS D1 buy=manual → 徽标「我填写的」  | 我填写的=true, 系统建议=false
    - PASS D2 buy=auto → 徽标「系统建议」  | 系统建议=true, 我填写的=false
    - PASS D3 onInputChange 改值置 manual 后 priceGrid 重渲染不抛错且 buy_source=manual  | 抛错=false, buy_source=manual, priceGrid已写=true
[场景 E] 港股 sugArb 降级为「—」  PASS  (1 子项)
    - PASS E1 09988.HK sell=manual 套利空间=fallback→「—」(不泄漏假数)  | basis=fallback, 命中「套利空间 <b>—</b>」=true, sixgate=null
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
场景汇总 : 6/6 场景 PASS (子项 21/21)
通过率   : 100%
智能路由 : NoOne
已知问题 : 0
==================================================================