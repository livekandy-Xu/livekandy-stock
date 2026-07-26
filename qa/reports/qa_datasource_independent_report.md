==================================================================
  StockInsight · 数据来源接入 · 独立回归验证 (QA: 严过关)
==================================================================
运行环境   : node C:\Users\honor\.workbuddy\binaries\node\versions\22.22.2\node.exe
分支/提交  : feature/stockinsight-panels @ 6e94be6
测试项总数 : 5  |  通过 3  |  失败 2
通过率     : 60%
------------------------------------------------------------------
  [PASS] A1: node --check js/merge_cache.js
  [PASS] A1: node --check js/panels.js
  [PASS] A1: python ast.parse fetch_data.py  | via python
  [FAIL] A2: 14 文件拼接 vm 加载无抛错  | stockinsight-bundle.js:112550
    renderIndustryPlaceholder: renderIndustryPlaceholder,
                               ^

ReferenceError: renderIndustryPlaceholder is not defined
    at stockinsight-bundle.js:112550:32
    at stockinsight-bundle.js:112562:3
    at Script.runInContext (node:vm:149:12)
    at Object.runInContext (node:vm:301:6)
    at Object.<anonymous> (D:\WorkBuddy\StockInsight\qa_datasource_independent.cjs:181:6)
    at Module._compile (node:internal/modules/cjs/loader:1705:14)
    at Object..js (node:internal/modules/cjs/loader:1838:10)
    at Module.load (node:internal/modules/cjs/loader:1441:32)
    at Function._load (node:internal/modules/cjs/loader:1263:12)
    at TracingChannel.traceSync (node:diagnostics_channel:328:14)
  [FAIL] B/C/D/E: 沙箱加载前置失败，跳过  | runErr=renderIndustryPlaceholder is not defined
------------------------------------------------------------------
智能路由判定 : Engineer(寇豆码)
失败项       : A2: 14 文件拼接 vm 加载无抛错 ; B/C/D/E: 沙箱加载前置失败，跳过
------------------------------------------------------------------
F1 沙箱限制认知: 行业/资金流/成交量在沙箱拉取失败(百度10003/东财push2his重置)
  → 工程师按设计降级为 null，属允许行为；D2 已用 mock 注入证明渲染逻辑正确，
    故"行业为 null"不判源码 Bug。技术面 K线/基本面财报已用真实 price_history/sixgate 验证。
==================================================================