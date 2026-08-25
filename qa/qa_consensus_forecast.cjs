/**
 * QA 回归测试：B 方案「盈利一致预期」真实接入（CONSENSUS_FORECAST 接线 + 渲染）
 * ---------------------------------------------------------------------------
 * 被测对象：
 *   - js/consensus_forecast.js   const CONSENSUS_FORECAST / CONSENSUS_FORECAST_ASOF
 *   - js/research2.js            r2Consensus(s) 读取真实逐年一致预期 EPS → 净利/YoY
 *   - prototype.html             js/consensus_forecast.js 必须在 analyst_forecast.js 之后、
 *                                report_narrative.js 之前加载
 *   - app-theme.css              .r2-th-forecast（前瞻列头高亮）/ .r2-th-sub（机构数小字）
 *
 * 铁律断言：
 *   ① 一视同仁：A 股（同花顺）/ 港股（经济通）走同一套 r2Consensus 渲染，只差数据源。
 *   ② 诚实降级：symbol 不在 CONSENSUS_FORECAST → 前瞻列「待接入」，绝不编造。
 *   ③ 诚实缺口：09988.HK 无 2026E 数据 → 2026E 列诚实「待接入」，不编造 2026E。
 *   ④ 不编造：净利 = 一致预期EPS × 总股本（与实际列同口径），有迹可循。
 *
 * 测试方式：Node vm 沙箱一次性拼接 consensus_forecast.js + research2.js 执行，
 *           直接调用 r2Consensus(mockStock) 校验真实渲染产物。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const RESEARCH2 = path.join(ROOT, 'js', 'research2.js');
const CONSENSUS = path.join(ROOT, 'js', 'consensus_forecast.js');
const HTML = path.join(ROOT, 'prototype.html');
const CSS = path.join(ROOT, 'app-theme.css');

// ---------------------------------------------------------------- 测试框架 --
let passed = 0;
let failed = 0;
function check(name, cond, detail) {
  if (cond) {
    passed += 1;
    console.log('  ✓ PASS  ' + name);
  } else {
    failed += 1;
    console.log('  ✗ FAIL  ' + name);
    if (detail !== undefined) console.log('          ' + detail);
  }
}
function suite(name) { console.log('\n# ' + name); }

// ---------------------------------------------------------------- 沙箱加载 --
// consensus_forecast.js（const 数据）+ research2.js（函数）一次性拼接执行，
// 模拟浏览器「同一全局词法作用域」共享；r2Facts 在 hxFacts 缺失时返回 null，故
// 一致预期研报聚合块（可选）被跳过，主表仍直接读 CONSENSUS_FORECAST 渲染，无需全图。
function loadSandbox() {
  const sandbox = {
    console: console,
    Math: Math,
    JSON: JSON,
    setTimeout: setTimeout,
    document: { getElementById: function () { return null; }, querySelectorAll: function () { return []; } },
    localStorage: { getItem: function () { return null; }, setItem: function () {} },
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  const src =
    fs.readFileSync(CONSENSUS, 'utf8') + '\n' +
    fs.readFileSync(RESEARCH2, 'utf8') + '\n' +
    'globalThis.__r2Consensus = r2Consensus;\n' +
    'globalThis.__ASOF = CONSENSUS_FORECAST_ASOF;\n';
  vm.runInContext(src, sandbox, { filename: 'consensus+research2.js' });
  return sandbox;
}

// mock 个股工厂
function mockStock(over) {
  return Object.assign({
    symbol: '002594.SZ',
    currency: '¥',
    total_shares_yi: 100,
    annual_financials: { 2024: { profit: 100 }, 2025: { profit: 120 } },
  }, over || {});
}

// ================================================================== 执行 ===
(function main() {
  console.log('\n=== StockInsight B 方案「盈利一致预期」真实接入 回归测试 (consensus_forecast) ===\n');

  const htmlSrc = fs.readFileSync(HTML, 'utf8');
  const cssSrc = fs.readFileSync(CSS, 'utf8');
  const researchSrc = fs.readFileSync(RESEARCH2, 'utf8');

  suite('A. 接线（prototype.html / app-theme.css）');

  const iAnalyst = htmlSrc.indexOf('js/analyst_forecast.js');
  const iConsensus = htmlSrc.indexOf('js/consensus_forecast.js');
  const iReport = htmlSrc.indexOf('js/report_narrative.js');
  check('prototype.html 已引入 js/consensus_forecast.js', iConsensus > -1);
  check('consensus_forecast.js 在 analyst_forecast.js 之后加载（依赖顺序正确）',
    iAnalyst > -1 && iConsensus > -1 && iConsensus > iAnalyst,
    'iAnalyst=' + iAnalyst + ', iConsensus=' + iConsensus);
  check('consensus_forecast.js 在 report_narrative.js 之前加载',
    iConsensus > -1 && iReport > -1 && iConsensus < iReport,
    'iConsensus=' + iConsensus + ', iReport=' + iReport);

  check('app-theme.css 已定义 .r2-th-forecast（前瞻列头高亮）', /\.r2-th-forecast\s*\{/.test(cssSrc));
  check('app-theme.css 已定义 .r2-th-sub（机构数小字）', /\.r2-th-sub\s*\{/.test(cssSrc));

  check('research2.js 一致预期摘要已同步为「EPS 已接入真实一致预期」',
    /前瞻逐年 EPS 已接入真实一致预期/.test(researchSrc));

  suite('B. 真实渲染（vm 执行 r2Consensus）');

  const sb = loadSandbox();
  const r2 = sb.__r2Consensus;
  check('r2Consensus 已从 js/research2.js 成功加载', typeof r2 === 'function', 'typeof=' + typeof r2);
  check('CONSENSUS_FORECAST_ASOF 已暴露（' + sb.__ASOF + '）', typeof sb.__ASOF === 'string');

  // ---- A 股：BYD 002594.SZ -------------------------------------------
  const byd = r2(mockStock({ symbol: '002594.SZ', total_shares_yi: 100, annual_financials: { 2024: { profit: 100 }, 2025: { profit: 120 } } }));
  check('BYD 2026E EPS=4.52 已渲染（真实同花顺一致预期）', byd.includes('4.52'));
  check('BYD 前瞻列头 class=r2-th-forecast 已高亮', byd.includes('r2-th-forecast'));
  check('BYD 机构数 35家 已渲染', byd.includes('35家'));
  check('BYD 2026E 净利 = 4.52×100 = 452.00亿（与实际列同口径推算）', byd.includes('452.00亿'));
  check('BYD 含 2027E/2028E 前瞻列（逐年一致预期）', byd.includes('2027E') && byd.includes('2028E'));

  // ---- 港股：腾讯 00700.HK（一视同仁）---------------------------------
  const tx = r2(mockStock({ symbol: '00700.HK', currency: 'HK$', total_shares_yi: 100, annual_financials: { 2024: { profit: 800 }, 2025: { profit: 900 } } }));
  check('腾讯 2026E EPS≈26.67 已渲染（港股经济通口径，一视同仁）', tx.includes('26.67'));
  check('腾讯 前瞻列头 class=r2-th-forecast（港股同套渲染）', tx.includes('r2-th-forecast'));
  check('腾讯 机构数 19家 已渲染', tx.includes('19家'));

  // ---- 诚实降级：不在 CONSENSUS_FORECAST 的 symbol --------------------
  const none = r2(mockStock({ symbol: '999999.SZ', total_shares_yi: 100, annual_financials: { 2024: { profit: 100 }, 2025: { profit: 120 } } }));
  check('无一致预期 symbol：2026E 等前瞻列诚实「待接入」', none.includes('待接入'));
  check('无一致预期 symbol：前瞻列头为 r2-th-pending 而非 r2-th-forecast（不编造）',
    none.includes('r2-th-pending') && !none.includes('r2-th-forecast'));

  // ---- 诚实缺口：09988.HK 有 2027/2028/2029 但无 2026E ----------------
  const bbhk = r2(mockStock({ symbol: '09988.HK', currency: 'HK$', total_shares_yi: 100, annual_financials: { 2024: { profit: 800 }, 2025: { profit: 900 } } }));
  check('09988.HK 含 2027E/2028E（真实逐年一致预期已渲染）', bbhk.includes('2027E') && bbhk.includes('2028E'));
  check('09988.HK 无 2026E：2026E 列诚实「待接入」（不编造 2026E）',
    bbhk.includes('待接入') && bbhk.includes('r2-th-forecast'));

  // ---------------------------------------------------------------- 汇总 --
  console.log('\n' + '='.repeat(60));
  console.log('结果：' + passed + ' PASS / ' + failed + ' FAIL  （共 ' + (passed + failed) + ' 项）');
  console.log('='.repeat(60) + '\n');
  process.exit(failed === 0 ? 0 : 1);
})();
