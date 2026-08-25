/**
 * QA 回归测试：分析师一致预期净利润增速 → 前瞻市盈率（calcForwardPE 优先级①通道）
 * ---------------------------------------------------------------------------
 * 被测对象：
 *   - js/panels.js               calcForwardPE 的增长假设优先级：
 *                                ① analyst_forecast.net_profit_growth（gSource='分析师一致预期'）
 *                                ② sixgate.profit_growth（gSource 保持 '财报同比'）
 *                                ③ 多年 CAGR 回退（gSource 保持 '财报同比'）
 *   - js/state.js                mergeAnalystForecasts 必须存在且在 init 里被调用
 *   - prototype.html             js/analyst_forecast.js 必须在 js/state.js 之前加载
 *   - data_server.py             /api/fetch_analyst_forecast 路由必须已接线
 *
 * 铁律断言：
 *   ① 一视同仁：合并逻辑按 symbol 无差别匹配，不区分默认股/自选股，港股 A 股只差数据源。
 *   ② 诚实降级：拿不到一致预期就走回退分支，绝不伪造 gSource。
 *   ③ 类型守卫：net_profit_growth 非 number（如字符串）时不得走分析师分支。
 *
 * 测试方式：Node vm 沙箱加载未修改的 js/panels.js（纯 mock，无网络、无 DOM 依赖）。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const PANELS_JS = path.join(ROOT, 'js', 'panels.js');
const STATE_JS = path.join(ROOT, 'js', 'state.js');
const PROTOTYPE_HTML = path.join(ROOT, 'prototype.html');
const DATA_SERVER_PY = path.join(ROOT, 'data_server.py');

// ---------------------------------------------------------------- 测试框架 --
let passed = 0;
let failed = 0;
function check(name, cond, detail) {
  if (cond) {
    passed += 1;
    console.log('  \u2713 PASS  ' + name);
  } else {
    failed += 1;
    console.log('  \u2717 FAIL  ' + name);
    if (detail !== undefined) console.log('          ' + detail);
  }
}
function suite(name) { console.log('\n# ' + name); }

// ---------------------------------------------------------------- 沙箱加载 --
// panels.js 顶层只有 const/let 声明与函数声明，不触碰 DOM，最小桩即可。
function loadPanels() {
  const sandbox = {
    console: console,
    document: { getElementById: function () { return null; }, querySelectorAll: function () { return []; } },
    localStorage: { getItem: function () { return null; }, setItem: function () {} },
    setTimeout: setTimeout,
    Math: Math,
    JSON: JSON,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(PANELS_JS, 'utf8'), sandbox, { filename: 'panels.js' });
  return sandbox;
}

// mock 个股工厂：市值 1000 亿，2024 年报净利 100 亿
function mockStock(over) {
  return Object.assign({
    symbol: '000000.SZ',
    total_market_cap_yi: 1000,
    annual_financials: { 2024: { profit: 100 } },
  }, over || {});
}

function readSrc(p) { return fs.readFileSync(p, 'utf8'); }

// ================================================================== 执行 ===
(function main() {
  console.log('\n=== StockInsight 分析师一致预期 → 前瞻市盈率 回归测试 (analyst_forecast) ===\n');

  const sandbox = loadPanels();
  const calcForwardPE = sandbox.calcForwardPE;

  suite('A. calcForwardPE 增长假设优先级');

  check('calcForwardPE 已从 js/panels.js 成功加载',
    typeof calcForwardPE === 'function',
    'typeof = ' + typeof calcForwardPE);

  // ---- ① 分析师一致预期优先 --------------------------------------------
  const r1 = calcForwardPE(mockStock({
    analyst_forecast: { net_profit_growth: 15, source: '同花顺一致预期(EPS)', method: 'eps_consensus_yoy' },
    sixgate: { profit_growth: 10 },
  }));
  check('① 有 analyst_forecast.net_profit_growth=15 时 gSource 为「分析师一致预期」',
    r1.hasData === true && r1.gSource === '分析师一致预期',
    'hasData=' + r1.hasData + ', gSource=' + r1.gSource);
  check('① g 取分析师值 15（而非 sixgate 的 10）',
    r1.g === 15, 'g=' + r1.g);
  check('① forwardPE 为有限数（1000 / (100*1.15) ≈ 8.70）',
    typeof r1.forwardPE === 'number' && isFinite(r1.forwardPE) && Math.abs(r1.forwardPE - 1000 / 115) < 1e-9,
    'forwardPE=' + r1.forwardPE);

  // ---- ② 无 analyst → sixgate 同比 --------------------------------------
  const r2 = calcForwardPE(mockStock({ sixgate: { profit_growth: 10 } }));
  check('② 无 analyst_forecast 但有 sixgate.profit_growth=10 时 g=10',
    r2.hasData === true && r2.g === 10, 'hasData=' + r2.hasData + ', g=' + r2.g);
  check('② sixgate 分支不改写 gSource，保持「财报同比」',
    r2.gSource === '财报同比', 'gSource=' + r2.gSource);

  // ---- ③ 既无 analyst 又无 sixgate → CAGR 回退 --------------------------
  const r3 = calcForwardPE(mockStock({
    annual_financials: { 2022: { profit: 100 }, 2024: { profit: 121 } },
  }));
  check('③ 无 analyst 无 sixgate、有两年年报时回退 CAGR（100→121，g=21）',
    r3.hasData === true && Math.abs(r3.g - 21) < 1e-9, 'g=' + r3.g);
  check('③ CAGR 回退时 gSource 仍为「财报同比」',
    r3.gSource === '财报同比', 'gSource=' + r3.gSource);

  // ---- ④ 类型守卫：非 number 不得走分析师分支 ---------------------------
  const r4 = calcForwardPE(mockStock({
    analyst_forecast: { net_profit_growth: '15' },
    sixgate: { profit_growth: 10 },
  }));
  check('④ net_profit_growth 为字符串时不走分析师分支（typeof 守卫生效）',
    r4.gSource !== '分析师一致预期', 'gSource=' + r4.gSource);
  check('④ 字符串场景正确降级到 sixgate（g=10, gSource=财报同比）',
    r4.g === 10 && r4.gSource === '财报同比', 'g=' + r4.g + ', gSource=' + r4.gSource);

  const r5 = calcForwardPE(mockStock({ analyst_forecast: { net_profit_growth: null } }));
  check('④ net_profit_growth 为 null 且无其他来源、无两年年报时诚实返回 hasData:false',
    r5.hasData === false, 'hasData=' + r5.hasData);

  // ---- 港股 / A 股一视同仁 ----------------------------------------------
  const rHK = calcForwardPE(mockStock({
    symbol: '00700.HK',
    analyst_forecast: { net_profit_growth: 11.36, source: '经济通一致预期(纯利)', method: 'netprofit_consensus_yoy' },
  }));
  check('⑤ 港股与 A 股走同一套 calcForwardPE 逻辑（唯一区别是数据源）',
    rHK.gSource === '分析师一致预期' && rHK.g === 11.36,
    'gSource=' + rHK.gSource + ', g=' + rHK.g);

  suite('B. 数据接线（state.js / prototype.html / data_server.py）');

  const stateSrc = readSrc(STATE_JS);
  check('mergeAnalystForecasts 函数已在 js/state.js 中定义',
    /function\s+mergeAnalystForecasts\s*\(/.test(stateSrc));
  check('mergeAnalystForecasts 做了 typeof 防御（脚本缺失时不报错）',
    /typeof\s+ANALYST_FORECASTS\s*===\s*'undefined'/.test(stateSrc));
  check('init() 中 mergeLiveFinancials() 之后紧接调用 mergeAnalystForecasts()',
    /mergeLiveFinancials\(\);\s*\n\s*mergeAnalystForecasts\(\);/.test(stateSrc));

  const htmlSrc = readSrc(PROTOTYPE_HTML);
  const idxForecast = htmlSrc.indexOf('js/analyst_forecast.js');
  const idxState = htmlSrc.indexOf('js/state.js');
  check('prototype.html 已引入 js/analyst_forecast.js', idxForecast > -1);
  check('analyst_forecast.js 在 state.js 之前加载（init 时变量已就绪）',
    idxForecast > -1 && idxState > -1 && idxForecast < idxState,
    'idxForecast=' + idxForecast + ', idxState=' + idxState);

  const pySrc = readSrc(DATA_SERVER_PY);
  check('data_server.py 已定义 _handle_fetch_analyst_forecast',
    /def\s+_handle_fetch_analyst_forecast\s*\(/.test(pySrc));
  check('data_server.py 已接线 /api/fetch_analyst_forecast 路由',
    /"\/api\/fetch_analyst_forecast"/.test(pySrc) &&
    /self\._handle_fetch_analyst_forecast\(\)/.test(pySrc));

  // ---------------------------------------------------------------- 汇总 --
  console.log('\n' + '='.repeat(60));
  console.log('结果：' + passed + ' PASS / ' + failed + ' FAIL  （共 ' + (passed + failed) + ' 项）');
  console.log('='.repeat(60) + '\n');
  process.exit(failed === 0 ? 0 : 1);
})();
