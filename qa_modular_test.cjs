/*
 * qa_modular_test.cjs
 * 统一模块化回归测试（verbatim extraction 后的核心保全网）。
 * 运行: node qa_modular_test.cjs
 *
 * 通过 qa_modular_loader.cjs 把 real_data.js + business_segments.js + js/*.js
 * 合并为单一字符串，在 vm 沙箱里单次运行（复刻浏览器经典 <script> 共享全局
 * 语义），跑四组断言：
 *   ① 语法：node --check 每个 js/*.js
 *   ② 冒烟：allStocks 非空；关键函数存在；recomputeAutoPrices() 产出 ≥1 个有限 buy_price/sell_price
 *   ③ 倒置：全部 A 股（带 sixgate）getSuggestedBuy().price <= getSuggestedSell().price（anomaly=0）
 *   ④ 详情页 3 项增量：首页「跨公司六关总览」入口 / 「我填写的」徽标 / 港股套利空间降级「—」
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { loadModular, LOAD_ORDER } = require('./qa_modular_loader.cjs');

const NODE = 'C:\\Users\\honor\\.workbuddy\\binaries\\node\\versions\\22.22.2\\node.exe';
const DIR = 'd:\\WorkBuddy\\StockInsight';
const JS_FILES = LOAD_ORDER.filter(f => f.startsWith('js/'));

// 暴露对 let 状态(allStocks/homeView)的读取（闭包，共享同一词法作用域）
const EPILOGUE = [
  ';globalThis.__api = {',
  '  getStocks: function(){ return allStocks; },',
  '  getHomeView: function(){ return homeView; },',
  '  getStockBySymbol: function(sym){ return allStocks.find(function(x){ return x.symbol === sym; }); }',
  '};'
].join('\n');

const { context, runErr, combined } = loadModular(DIR, { epilogue: EPILOGUE, neutralizeInit: true });
if (runErr) {
  console.error('[FATAL] 模块化源码合并运行抛错: ' + (runErr.stack || runErr));
  process.exit(2);
}
const api = context.__api;
if (!api) {
  console.error('[FATAL] 未能暴露 __api（init 可能中断）');
  process.exit(3);
}

const documentStub = context.document;
const allStocks = api.getStocks() || [];
const out = [];
let pass = true;
function check(name, ok, detail) {
  if (!ok) pass = false;
  out.push('  ' + (ok ? 'PASS' : 'FAIL') + '  ' + name + (detail ? '  | ' + detail : ''));
}

out.push('================ StockInsight 模块化统一回归 ================');
out.push('Node      : ' + (() => { try { return require('child_process').execFileSync(NODE, ['--version'], { stdio: 'pipe' }).toString().trim(); } catch (e) { return NODE; } })());
out.push('allStocks : ' + allStocks.length + ' 只' + (runErr ? '' : ''));
out.push('');

// ===================== ① 语法：node --check 每个 js/*.js =====================
out.push('【① 语法检查 node --check 各 js/*.js】');
let syntaxOk = true;
const syntaxDetail = [];
for (const f of JS_FILES) {
  const fp = path.join(DIR, f);
  let fPass = true, fErr = '';
  try { execFileSync(NODE, ['--check', fp], { stdio: 'pipe' }); }
  catch (e) {
    fPass = false;
    fErr = e.stderr ? e.stderr.toString() : (e.stdout ? e.stdout.toString() : e.message);
  }
  if (!fPass) { syntaxOk = false; syntaxDetail.push(f + ' → ' + fErr.trim()); }
  else syntaxDetail.push(f + ' OK');
}
JS_FILES.forEach((f, i) => out.push('    - ' + syntaxDetail[i]));
check('所有 js/*.js node --check 通过', syntaxOk, syntaxOk ? '' : syntaxDetail.filter(d => d.indexOf('OK') < 0).join(' ; '));
out.push('');

// ===================== ② 冒烟 =====================
out.push('【② 冒烟 eval】');
check('allStocks 非空', allStocks.length > 0, 'length=' + allStocks.length);
const fnNames = ['calcSixGate', 'getSuggestedBuy', 'getSuggestedSell', 'recomputeAutoPrices', 'renderStockList'];
let fnsOk = true;
const fnMissing = [];
fnNames.forEach(n => { if (typeof context[n] !== 'function') { fnsOk = false; fnMissing.push(n); } });
check('关键函数为 function', fnsOk, fnsOk ? fnNames.join(',') : ('缺失: ' + fnMissing.join(',')));

// recomputeAutoPrices() 产出的有限 buy_price/sell_price 数量
try {
  context.recomputeAutoPrices();
} catch (e) {}
let finitePrices = 0;
allStocks.forEach(s => {
  if (Number.isFinite(s.buy_price) && s.buy_price > 0) finitePrices++;
  if (Number.isFinite(s.sell_price) && s.sell_price > 0) finitePrices++;
});
check('recomputeAutoPrices() 产出 ≥1 个有限 buy/sell 价', finitePrices >= 1, 'finitePriceCount=' + finitePrices);
out.push('');

// ===================== ③ 倒置 anomaly = 0 =====================
out.push('【③ 买入价 ≤ 卖出价（A 股 sixgate）】');
let aShares = 0, anomalies = 0;
const anomalyList = [];
allStocks.forEach(s => {
  if (!s.sixgate) return;            // 港股/无六关数据不在范围
  aShares++;
  try {
    const b = context.getSuggestedBuy(s).price;
    const sl = context.getSuggestedSell(s).price;
    if (b > sl) { anomalies++; anomalyList.push(s.symbol + ' buy=' + b + ' sell=' + sl); }
  } catch (e) {
    anomalies++; anomalyList.push(s.symbol + ' ERROR:' + (e.message || e));
  }
});
check('全部 A 股(带 sixgate) 建议买入价 ≤ 建议卖出价 (anomaly=0)', anomalies === 0,
  'A股数=' + aShares + ', anomaly=' + anomalies + (anomalyList.length ? (' [' + anomalyList.join('; ') + ']') : ''));
out.push('');

// ===================== ④ 详情页 3 项增量 =====================
out.push('【④ 详情页增量】');
// ④-1 首页「跨公司六关总览」入口按钮
try {
  const mainEl = documentStub.getElementById('mainContent');
  mainEl.innerHTML = '';
  context.renderStockList();
  const html = documentStub.getElementById('mainContent').innerHTML;
  check('首页含「跨公司六关总览」入口按钮', html.indexOf('跨公司六关总览') !== -1,
    '命中=' + (html.indexOf('跨公司六关总览') !== -1));
} catch (e) {
  check('首页含「跨公司六关总览」入口按钮', false, 'EXCEPTION: ' + (e.message || e));
}

// ④-2 手动填写徽标「我填写的」
const pa = api.getStockBySymbol('601318.SH');
if (pa) {
  try {
    pa.buy_source = 'manual';
    const card = context.renderPriceCard(pa, 'buy');
    check('手动(manual)买入卡片含「我填写的」徽标', card.indexOf('我填写的') !== -1,
      '命中=' + (card.indexOf('我填写的') !== -1));
  } catch (e) {
    check('手动(manual)买入卡片含「我填写的」徽标', false, 'EXCEPTION: ' + (e.message || e));
  }
} else {
  check('手动(manual)买入卡片含「我填写的」徽标', false, '未取得 601318.SH');
}

// ④-3 港股套利空间降级「—」
const hk = api.getStockBySymbol('09988.HK');
if (hk) {
  try {
    hk.sell_source = 'manual';
    const card = context.renderPriceCard(hk, 'sell');
    const hit = card.indexOf('套利空间 <b>—</b>') !== -1;
    check('港股卖出卡片套利空间降级为「—」', hit, '命中=' + hit);
  } catch (e) {
    check('港股卖出卡片套利空间降级为「—」', false, 'EXCEPTION: ' + (e.message || e));
  }
} else {
  check('港股卖出卡片套利空间降级为「—」', false, '未取得 09988.HK');
}
out.push('');

out.push('------------------------------------------------------------------');
out.push(pass ? 'RESULT: IS_PASS = YES' : 'RESULT: IS_PASS = NO');
out.push('==================================================================');

const report = out.join('\n');
console.log(report);
try { fs.writeFileSync(path.join(DIR, 'qa_modular_test_report.md'), report, 'utf8'); } catch (e) {}

process.exit(pass ? 0 : 1);
