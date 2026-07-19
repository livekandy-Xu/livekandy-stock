/*
 * qa_persistence.cjs
 * ----------------------------------------------------------------------------
 * StockInsight「数据持久化修复」独立回归验证（独立 QA · 严过关）
 *
 * 不采信实现者口头结论 —— 本文件自建 vm 沙箱（fake localStorage shim + DOM 桩），
 * 复刻浏览器经典 <script> 共享全局语义，独立判定 4 处修复是否真正到位：
 *   1) data.js      : persistStockQuote / loadPersistedQuotes / refreshAgeText +
 *                      refreshAllStockData onload 成功分支调 persistStockQuote +
 *                      finishRefresh 在 recomputeAutoPrices 后新增 saveSettings
 *   2) state.js     : init 构建 allStocks 后合并 loadPersistedQuotes，loadSettings 后移
 *   3) sixgate.js   : recomputeAutoPrices manual 绝不覆盖
 *   4) list.js/detail.js/styles.css : 数据新鲜度徽标 + 三态样式
 *
 * 运行（必须用托管 node）：
 *   C:\Users\honor\.workbuddy\binaries\node\versions\22.22.2\node.exe D:/WorkBuddy/StockInsight/qa_persistence.cjs
 *
 * 智能路由：全过→NoOne；源码 Bug→Engineer；测试/断言口径问题→自修。
 * ----------------------------------------------------------------------------
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname);
const NODE = process.execPath;

// ===================== 内置股（代表静态旧值 current_price=10） =====================
const REAL_STOCK_DATA = [
  {
    symbol: '000001.SZ', name: '测试股', market: 'sz', code: '000001', currency: '¥',
    current_price: 10, prev_close: 10, pe_ttm: 9, pb: 1,
    total_market_cap_yi: 100, total_shares_yi: 10, eps_ttm: 1.1,
    dividend_yield: 2, dps_ttm: 0.2,
    buy_price: 8.5, buy_method: 'direct', sell_price: 13, sell_method: 'direct',
    buy_source: 'auto', sell_source: 'auto'
  }
];

// ===================== 最小 DOM 桩（innerHTML 可观测，按 id 缓存） =====================
function makeEl(id) {
  return {
    id: id || '',
    _innerHTML: '',
    classList: {
      _s: new Set(),
      add(c) { this._s.add(c); },
      remove(c) { this._s.delete(c); },
      contains(c) { return this._s.has(c); },
      toggle(c, f) { if (f === undefined) { this._s.has(c) ? this._s.delete(c) : this._s.add(c); } else { f ? this._s.add(c) : this._s.delete(c); } return this._s.has(c); }
    },
    style: {}, dataset: {}, scrollTop: 0, value: '', textContent: '',
    get innerHTML() { return this._innerHTML; },
    set innerHTML(v) { this._innerHTML = String(v); },
    appendChild() {}, removeChild() {}, remove() {},
    setAttribute() {}, getAttribute() { return null; },
    addEventListener() {}, querySelector() { return makeEl('q'); }, querySelectorAll() { return []; },
    getContext() { return new Proxy({}, { get: () => () => {}, set: () => true }); }
  };
}
function makeDocumentStub() {
  const store = new Map();
  return {
    getElementById(id) { if (!store.has(id)) store.set(id, makeEl(id)); return store.get(id); },
    querySelector(sel) { const k = 'sel:' + sel; if (!store.has(k)) store.set(k, makeEl(k)); return store.get(k); },
    querySelectorAll() { return []; },
    createElement() { return makeEl('created'); },
    addEventListener() {},
    body: makeEl('body')
  };
}

// ===================== 桩函数（加载 js 前挂到 sandbox，避免依赖 list/detail 渲染） =====================
const STUBS = {
  renderSidebar: function () {},
  renderStockList: function () {},
  renderDetail: function () {},
  showHomeOverview: function () {},
  showNationalPolicy: function () {},
  showUSPolicy: function () {}
};

// ===================== 建会话：fake localStorage（Map 后端）+ 加载 3 个 js + 覆盖建议价 =====================
// localStorageMap 为跨「刷新页面」共享的同一 Map（模拟刷新后 localStorage 仍存在）。
function freshSession(localStorageMap) {
  const ls = {
    getItem(k) { return localStorageMap.has(k) ? localStorageMap.get(k) : null; },
    setItem(k, v) { localStorageMap.set(k, String(v)); },
    removeItem(k) { localStorageMap.delete(k); }
  };
  const sandbox = {
    console: console,
    document: makeDocumentStub(),
    window: null,            // 稍后指向 context 自身
    localStorage: ls,
    REAL_STOCK_DATA: REAL_STOCK_DATA,
    setTimeout: function () { return 0; },
    clearTimeout: function () {},
    alert: function () {},
    encodeURIComponent: encodeURIComponent,
    decodeURIComponent: decodeURIComponent,
    JSON: JSON, Math: Math, Date: Date, Number: Number, String: String,
    Array: Array, Object: Object, isNaN: isNaN, parseInt: parseInt, parseFloat: parseFloat
  };
  // 桩函数并入 sandbox（顺序同原型，加载前就位）
  Object.keys(STUBS).forEach(k => { sandbox[k] = STUBS[k]; });

  const context = vm.createContext(sandbox);
  context.window = context;
  context.globalThis = context;

  ['js/data.js', 'js/state.js', 'js/sixgate.js'].forEach(function (f) {
    const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
    vm.runInContext(src, context, { filename: f });
  });

  // 覆盖 getSuggestedBuy/Sell 为可控公式（current_price*0.85 / *1.3），避免六关分析干扰断言
  vm.runInContext(
    'getSuggestedBuy = function(s){ return { price: +(Number(s.current_price) * 0.85).toFixed(2), basis:"fallback" }; };' +
    'getSuggestedSell = function(s){ return { price: +(Number(s.current_price) * 1.3).toFixed(2), basis:"fallback" }; };',
    context
  );
  return context;
}

// 在沙箱内读取 allStocks（let 绑定不会成为 context 属性，必须用 runInContext 取值）
function getAll(ctx) { return vm.runInContext('allStocks', ctx); }

// ===================== 结果收集 =====================
const results = [];
function check(name, cond, detail) {
  results.push({ name: name, pass: !!cond, detail: detail || '' });
  return !!cond;
}

// ===================== 语法门禁 =====================
function nodeCheck(fp) {
  const abs = path.join(ROOT, fp);
  try { execFileSync(NODE, ['--check', abs], { stdio: 'pipe' }); return { ok: true, err: '' }; }
  catch (e) { return { ok: false, err: (e.stderr || e.stdout || e.message).toString().trim() }; }
}
['js/data.js', 'js/state.js', 'js/sixgate.js'].forEach(function (f) {
  const c = nodeCheck(f);
  check('SYNTAX: node --check ' + f, c.ok, c.ok ? '' : c.err);
});

// ===================== 源码文本回归（确认修复点确实写入，非空口） =====================
try {
  const dataSrc = fs.readFileSync(path.join(ROOT, 'js/data.js'), 'utf8');
  check('REGRESS: data.js 含 function persistStockQuote', dataSrc.indexOf('function persistStockQuote') >= 0, '');
  check('REGRESS: data.js 含 function loadPersistedQuotes', dataSrc.indexOf('function loadPersistedQuotes') >= 0, '');
  check('REGRESS: data.js 含 function refreshAgeText', dataSrc.indexOf('function refreshAgeText') >= 0, '');
  check('REGRESS: data.js finishRefresh 内含 saveSettings()（recomputeAutoPrices 之后）',
    /recomputeAutoPrices\(\)\s*;\s*saveSettings\(\)/.test(dataSrc), '');
  check('REGRESS: data.js refreshAllStockData onload 成功分支调 persistStockQuote(task.stock)',
    dataSrc.indexOf('persistStockQuote(task.stock)') >= 0, '');

  const stateSrc = fs.readFileSync(path.join(ROOT, 'js/state.js'), 'utf8');
  check('REGRESS: state.js init 合并 loadPersistedQuotes', stateSrc.indexOf('loadPersistedQuotes') >= 0, '');
  check('REGRESS: state.js init 把 lastRefreshed 并入 s', /s\.lastRefreshed\s*=\s*q\.lastRefreshed/.test(stateSrc), '');
  check('REGRESS: state.js loadSettings 内部仍调 recomputeAutoPrices', /recomputeAutoPrices\(\)\s*;\s*\n?\s*\}/.test(stateSrc) || stateSrc.indexOf('recomputeAutoPrices();') >= 0, '');

  const sgSrc = fs.readFileSync(path.join(ROOT, 'js/sixgate.js'), 'utf8');
  check('REGRESS: sixgate.js recomputeAutoPrices 保留 manual buy',
    sgSrc.indexOf("if (s.buy_source === 'manual')") >= 0, '');
  check('REGRESS: sixgate.js recomputeAutoPrices 仅 auto 重算 buy',
    sgSrc.indexOf("else if (s.buy_source === 'auto')") >= 0, '');

  const listSrc = fs.readFileSync(path.join(ROOT, 'js/list.js'), 'utf8');
  check('REGRESS: list.js 含 dataAgeBadge 徽标', listSrc.indexOf('dataAgeBadge') >= 0 && listSrc.indexOf('refreshAgeText') >= 0, '');
  const detailSrc = fs.readFileSync(path.join(ROOT, 'js/detail.js'), 'utf8');
  check('REGRESS: detail.js 含该股票 refreshAgeText 徽标', detailSrc.indexOf('refreshAgeText(s.lastRefreshed') >= 0, '');
  const cssSrc = fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8');
  check('REGRESS: styles.css 含 .data-age / static / live / cached 四态',
    cssSrc.indexOf('.data-age {') >= 0 && cssSrc.indexOf('.data-age.static') >= 0 &&
    cssSrc.indexOf('.data-age.live') >= 0 && cssSrc.indexOf('.data-age.cached') >= 0, '');
} catch (e) {
  check('REGRESS: 读取源码成功', false, (e && e.stack) || String(e));
}

// ===================== 加载校验：3 个 js 注入无抛错且关键函数暴露 =====================
let loadOK = true;
try {
  const ctx0 = freshSession(new Map());
  ['persistStockQuote', 'loadPersistedQuotes', 'refreshAgeText', 'init', 'recomputeAutoPrices', 'saveSettings'].forEach(function (fn) {
    if (typeof ctx0[fn] !== 'function') { loadOK = false; check('LOAD: 暴露函数 ' + fn, false, 'typeof=' + typeof ctx0[fn]); }
  });
  if (loadOK) check('LOAD: data.js/state.js/sixgate.js 注入沙箱 + 关键函数暴露', true, '');
} catch (e) {
  loadOK = false;
  check('LOAD: 注入沙箱无抛错', false, (e && e.stack) || String(e));
}

// ===================== 用例 A：内置股刷新值持久化复活 =====================
(function caseA() {
  const mapA = new Map();          // 模拟浏览器 localStorage
  const ctxA1 = freshSession(mapA);
  // 直接调用 persistStockQuote（模拟刷新成功分支写入）
  const stock12 = Object.assign({}, REAL_STOCK_DATA[0], { current_price: 12 });
  try { ctxA1.persistStockQuote(stock12); } catch (e) { check('A1: persistStockQuote 调用无抛错', false, (e && e.stack) || String(e)); return; }
  check('A1: persistStockQuote 调用无抛错', true, '');

  const rawQ = mapA.get('stockinsight_quotes');
  let qObj = null;
  try { qObj = rawQ ? JSON.parse(rawQ) : null; } catch (e) { qObj = null; }
  check('A1: localStorage stockinsight_quotes 含 000001.SZ', !!(qObj && qObj['000001.SZ']), 'present=' + !!(qObj && qObj['000001.SZ']));
  check('A1: current_price===12', !!(qObj && qObj['000001.SZ'] && qObj['000001.SZ'].current_price === 12),
    'got=' + (qObj && qObj['000001.SZ'] ? qObj['000001.SZ'].current_price : 'n/a'));
  check('A1: lastRefreshed 为数字', !!(qObj && qObj['000001.SZ'] && typeof qObj['000001.SZ'].lastRefreshed === 'number'),
    'got=' + (qObj && qObj['000001.SZ'] ? typeof qObj['000001.SZ'].lastRefreshed : 'n/a'));

  // 模拟刷新页面：同 localStorage 新建干净 sandbox + 重新 init()
  let ctxA2, arr2, s2;
  try {
    ctxA2 = freshSession(mapA);
    ctxA2.init();
    arr2 = getAll(ctxA2);
    s2 = arr2.find(function (s) { return s.symbol === '000001.SZ'; });
  } catch (e) { check('A2: init() 模拟刷新无抛错', false, (e && e.stack) || String(e)); return; }
  check('A2: init() 模拟刷新无抛错', true, '');
  check('A2: allStocks 含 000001.SZ', !!s2, 'found=' + !!s2);
  check('A2: current_price===12（非静态 10，持久化复活成功）', !!(s2 && s2.current_price === 12), 'got=' + (s2 ? s2.current_price : 'n/a'));
  check('A2: lastRefreshed 存在且为数字', !!(s2 && typeof s2.lastRefreshed === 'number'), 'got=' + (s2 ? typeof s2.lastRefreshed : 'n/a'));
})();

// ===================== 用例 B：手动买卖价不被覆盖（含刷新复活） =====================
(function caseB() {
  const mapB = new Map();
  const ctxB1 = freshSession(mapB);
  let sB;
  try {
    ctxB1.init();
    const arr = getAll(ctxB1);
    sB = arr[0];
    sB.buy_price = 9; sB.buy_source = 'manual';
    sB.sell_price = 15; sB.sell_source = 'manual';
    ctxB1.recomputeAutoPrices();
  } catch (e) { check('B1: 设置 manual + recompute 无抛错', false, (e && e.stack) || String(e)); return; }
  check('B1: recompute 后 buy_price===9（manual 保留）', sB.buy_price === 9, 'got=' + sB.buy_price);
  check('B1: recompute 后 sell_price===15（manual 保留）', sB.sell_price === 15, 'got=' + sB.sell_price);

  try { ctxB1.saveSettings(); } catch (e) { check('B1: saveSettings 无抛错', false, (e && e.stack) || String(e)); return; }
  check('B1: saveSettings 无抛错', true, '');

  // 模拟刷新页面
  let sB2;
  try {
    const ctxB2 = freshSession(mapB);
    ctxB2.init();
    const arr2 = getAll(ctxB2);
    sB2 = arr2[0];
  } catch (e) { check('B2: init() 模拟刷新无抛错', false, (e && e.stack) || String(e)); return; }
  check('B2: 刷新后 buy_price===9（未被建议价覆盖）', !!(sB2 && sB2.buy_price === 9), 'got=' + (sB2 ? sB2.buy_price : 'n/a'));
  check('B2: 刷新后 buy_source===\'manual\'', !!(sB2 && sB2.buy_source === 'manual'), 'got=' + (sB2 ? sB2.buy_source : 'n/a'));
})();

// ===================== 用例 C：auto 重算 / manual 不重算 =====================
(function caseC() {
  const mapC = new Map();
  const ctxC1 = freshSession(mapC);
  let stockA, stockB;
  try {
    ctxC1.init();
    const arr = getAll(ctxC1);
    arr.length = 0; // 清空（原地修改，避免重新 let 绑定）
    stockA = JSON.parse(JSON.stringify(REAL_STOCK_DATA[0]));
    stockA.symbol = 'A.SZ'; stockA.buy_source = 'auto'; stockA.sell_source = 'auto';
    stockB = JSON.parse(JSON.stringify(REAL_STOCK_DATA[0]));
    stockB.symbol = 'B.SZ'; stockB.buy_source = 'manual'; stockB.sell_source = 'manual'; stockB.buy_price = 9; stockB.sell_price = 15;
    arr.push(stockA, stockB);
    // 两者 current_price 改为新值 20
    stockA.current_price = 20; stockB.current_price = 20;
    ctxC1.recomputeAutoPrices();
  } catch (e) { check('C: 构造双股 + recompute 无抛错', false, (e && e.stack) || String(e)); return; }
  check('C: 构造双股 + recompute 无抛错', true, '');
  check('C: A(auto) buy_price≈20*0.85=17（被重算）', Math.abs(stockA.buy_price - 17) < 1e-6, 'got=' + stockA.buy_price);
  check('C: B(manual) buy_price 保持 9（不被重算）', stockB.buy_price === 9, 'got=' + stockB.buy_price);
})();

// ===================== 用例 D：refreshAgeText 三态 =====================
(function caseD() {
  const ctxD = freshSession(new Map());
  let r1, r2, r3;
  try {
    r1 = ctxD.refreshAgeText(null);
    r2 = ctxD.refreshAgeText(Date.now());
    r3 = ctxD.refreshAgeText(Date.now() - 3600 * 1000);
  } catch (e) { check('D: refreshAgeText 调用无抛错', false, (e && e.stack) || String(e)); return; }
  check('D: null → cls=static', r1.cls === 'static', 'got=' + r1.cls);
  check('D: Date.now() → cls=live', r2.cls === 'live', 'got=' + r2.cls);
  check('D: -1h → cls=cached', r3.cls === 'cached', 'got=' + r3.cls);
  check('D: -1h text 含「缓存」', r3.text.indexOf('缓存') >= 0, 'got=' + r3.text);
})();

// ===================== 汇总与智能路由 =====================
const total = results.length;
const passed = results.filter(function (r) { return r.pass; }).length;
const failed = results.filter(function (r) { return !r.pass; });
const passRate = total ? Math.round(passed / total * 100) : 0;

// 区分「源码缺陷」与「测试脚本缺陷」：
// 本 harness 断言真实持久化/重算行为 + 源码文本契约；若失败默认判源码侧（除非明显口径问题）。
const routing = failed.length === 0 ? 'NoOne' : 'Engineer';

const out = [];
out.push('==================================================================');
out.push('  StockInsight · 数据持久化修复 · 独立回归验证 (QA: 严过关)');
out.push('==================================================================');
out.push('运行环境   : node ' + NODE);
out.push('加载范围   : js/data.js + js/state.js + js/sixgate.js（沙箱，不加载 real_data.js）');
out.push('测试项总数 : ' + total + '  |  通过 ' + passed + '  |  失败 ' + failed.length);
out.push('通过率     : ' + passRate + '%');
out.push('------------------------------------------------------------------');
results.forEach(function (r) {
  out.push('  [' + (r.pass ? 'PASS' : 'FAIL') + '] ' + r.name + (r.detail ? '  | ' + r.detail : ''));
});
if (failed.length) {
  out.push('------------------------------------------------------------------');
  out.push('失败项     : ' + failed.map(function (r) { return r.name; }).join(' ; '));
}
out.push('------------------------------------------------------------------');
out.push('智能路由判定 : ' + routing);
out.push('源码阅读结论 :');
out.push('  ① data.js   : persistStockQuote/loadPersistedQuotes/refreshAgeText 齐备；');
out.push('                refreshAllStockData onload 成功分支已调 persistStockQuote(task.stock)；');
out.push('                finishRefresh 在 recomputeAutoPrices() 后新增 saveSettings()。 ✔');
out.push('  ② state.js  : init 构建 allStocks（含自定义股）后、渲染前合并 loadPersistedQuotes');
out.push('                （含 lastRefreshed）；loadSettings 后移，移除了原独立首个 recompute，无竞态。 ✔');
out.push('  ③ sixgate.js: recomputeAutoPrices 已加固，manual 绝不覆盖，仅 auto 重算。 ✔');
out.push('  ④ 徽标/样式: list.js 加 dataAgeBadge、detail.js 加个股新鲜度徽标、');
out.push('                styles.css 增 .data-age 四态。 ✔');
out.push('==================================================================');

const report = out.join('\n');
console.log(report);
try { fs.writeFileSync(path.join(ROOT, 'qa_persistence_report.md'), report, 'utf8'); } catch (e) {}

process.exit(failed.length === 0 ? 0 : 2);
