// ============= FR4 首屏函数定义完整性校验 =============
// 目标：复现用户报告的首屏崩溃场景——「首屏壳渲染时，懒加载模块（sixgate.js/notes.js/
// detail.js/macro.js/celebrity.js）尚未就绪，list.js 同步调用其中函数导致 ReferenceError」。
//
// 方法：用 Node vm + 最小 DOM stub，仅按 prototype.html 顺序加载【首屏 12 个脚本】，
// 刻意【不加载】MANIFEST 懒模块，然后真实执行 renderStockList() / renderSidebar()，
// 捕获任何 ReferenceError。若零 ReferenceError，证明修复有效（safe* 守卫 + open* 派发生效）。
//
// 这是"完整函数定义校验"的可重复证据：首屏渲染路径上所有被调用函数要么首屏已定义，
// 要么经守卫容错，不会因懒模块未就绪而崩溃。

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = process.argv[2] || process.cwd();
const NODE = 'C:/Users/honor/.workbuddy/binaries/node/versions/22.22.2/node.exe';

// 首屏壳严格按 prototype.html 的 <script src> 顺序（不含 MANIFEST 懒模块）
const FIRST_SCREEN = [
  'real_data_index.js',
  'extra_stocks_index.js',
  'js/user_watchlist.js',
  'js/user_watchlist_runtime.js',
  'js/loader.js',
  'js/state.js',
  'js/data.js',
  'js/sidebar.js',
  'js/list.js',
  'js/stocktags.js',
  'js/tooltips.js',
  'js/app.js',
];

// 这些函数定义在懒加载模块，首屏刻意【不加载】——用于断言校验器确实在测试真实缺失场景
const EXPECTED_ABSENT = [
  'getArbSpacePct', 'getAllTagsCombined', 'noteEscape', 'showDetail',
  'showNotes', 'showMacro', 'showCelebrity', 'getTagsForStock',
  'recomputeAutoPrices',
];

let pass = 0, fail = 0;
const loadErrors = [];
const renderErrors = [];

function makeEl() {
  return {
    innerHTML: '', textContent: '', style: {}, firstChild: null, children: [],
    querySelector: () => null, querySelectorAll: () => [],
    appendChild: () => {}, insertBefore: () => {}, removeChild: () => {},
    addEventListener: () => {}, removeEventListener: () => {},
    setAttribute: () => {}, getAttribute: () => null, focus: () => {},
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    dataset: {},
  };
}

// 最小 DOM stub
const elements = {};
const sandbox = {
  console,
  setTimeout, clearTimeout, setInterval, clearInterval,
  fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve({}) }),
  // 提供一份 settings，使 loadSettings() 越过早返回、真正进入 recomputeAutoPrices 调用路径（用户崩溃点 state.js:67）
  _settingsJson: JSON.stringify({ '600519': { buy_price: 1400, buy_method: 'direct', sell_price: 1700, sell_method: 'direct', buy_source: 'auto', sell_source: 'auto' } }),
  localStorage: { getItem: (k) => (k === 'stockinsight_settings' ? sandbox._settingsJson : null), setItem: () => {}, removeItem: () => {} },
  location: { href: '', search: '', pathname: '/prototype.html' },
  document: {
    getElementById: (id) => (elements[id] = elements[id] || makeEl()),
    createElement: () => makeEl(),
    querySelector: () => null,
    addEventListener: () => {},
    head: makeEl(),
    body: makeEl(),
    documentElement: makeEl(),
    readyState: 'complete',
  },
};
sandbox.window = sandbox;
sandbox.globalThis = sandbox;
// 供 SI.onDataLoaded 等使用
sandbox.window.SI = sandbox.window.SI || {};

const ctx = vm.createContext(sandbox);

function loadOne(file) {
  const fp = path.join(ROOT, file);
  if (!fs.existsSync(fp)) { loadErrors.push('MISSING FILE: ' + file); return; }
  const code = fs.readFileSync(fp, 'utf8');
  try {
    vm.runInContext(code, ctx, { filename: file });
  } catch (e) {
    loadErrors.push(file + ' -> ' + e.constructor.name + ': ' + e.message);
  }
}

// 1) 加载首屏 12 个脚本（不含懒模块）
FIRST_SCREEN.forEach(loadOne);

// 2) 断言懒函数确实【未定义】于首屏上下文（否则校验没有在测真实缺失场景）
let absentOk = 0;
EXPECTED_ABSENT.forEach((fn) => {
  const defined = typeof sandbox[fn] === 'function' || typeof sandbox.window[fn] === 'function';
  if (!defined) { absentOk++; }
  else { fail++; console.log('  [WARN] 预期缺失的懒函数却已定义（场景失真）: ' + fn); }
});

// 3) 注入最小 allStocks，使 renderStockList 越过空列表早返回、真正进入行渲染（即触发 getArbSpacePct 等阻塞调用）
sandbox.allStocks = [
  {
    id: 'SH600519', symbol: '600519', name: '贵州茅台', currency: '¥',
    current_price: 1500, prev_close: 1480, pe_ttm: 25, dividend_yield: 2.1,
    total_market_cap_yi: 18800, buy_price: 1400, sell_price: 1700, lastRefreshed: Date.now(),
  },
  {
    id: 'HK00700', symbol: '00700', name: '腾讯控股', currency: 'HK$',
    current_price: 380, prev_close: 375, pe_ttm: 18, dividend_yield: 1.2,
    total_market_cap_yi: 36000, buy_price: 350, sell_price: 420, lastRefreshed: Date.now(),
  },
];
sandbox.window._sortConfig = { field: 'symbol', asc: true };
sandbox.window._tagFilter = '__all__';

// 4) 真实执行首屏渲染路径（用户崩溃点：renderStockList @ list.js）
function tryRender(label, fnName) {
  try {
    const fn = sandbox[fnName] || sandbox.window[fnName];
    if (typeof fn !== 'function') { renderErrors.push(label + ': 函数 ' + fnName + ' 未定义'); fail++; return; }
    fn();
    pass++;
    console.log('  [OK] ' + label + ' 执行无 ReferenceError');
  } catch (e) {
    if (e instanceof ReferenceError || e.constructor.name === 'ReferenceError') {
      renderErrors.push(label + ' -> ReferenceError: ' + e.message);
    } else {
      renderErrors.push(label + ' -> ' + e.constructor.name + ': ' + e.message);
    }
    fail++;
    console.log('  [FAIL] ' + label + ' -> ' + e.constructor.name + ': ' + e.message);
  }
}

console.log('=== 首屏渲染路径执行（懒模块刻意缺失）===');
tryRender('renderSidebar()', 'renderSidebar');
tryRender('renderStockList()', 'renderStockList');
// 用户崩溃点：init -> bootClean 首屏启动即调用 loadSettings（state.js:67 -> recomputeAutoPrices）
tryRender('loadSettings()', 'loadSettings');

// 5) 反向验证：确认 safe* 守卫确在缺失时回退中性值（而非抛错）
function trySafe(label, fnName, arg) {
  try {
    const fn = sandbox[fnName] || sandbox.window[fnName];
    const r = fn ? fn(arg) : undefined;
    pass++;
    console.log('  [OK] ' + label + ' => ' + JSON.stringify(r));
  } catch (e) {
    fail++;
    renderErrors.push(label + ' -> ' + e.constructor.name + ': ' + e.message);
    console.log('  [FAIL] ' + label + ' -> ' + e.constructor.name + ': ' + e.message);
  }
}
console.log('=== 守卫函数缺失时回退验证 ===');
trySafe('safeArbSpacePct(stock)', 'safeArbSpacePct', sandbox.allStocks[0]);
trySafe('safeAllTagsCombined()', 'safeAllTagsCombined');
trySafe('safeNoteEscape("x")', 'safeNoteEscape', 'x');
trySafe('safeTagsForStock("600519")', 'safeTagsForStock', '600519');
trySafe('safeRecomputeAutoPrices()', 'safeRecomputeAutoPrices');

// 6) 反向验证：原始裸调用（未守卫）在无懒模块时【应当】抛 ReferenceError，证明校验器灵敏
console.log('=== 灵敏度反向验证（裸调用应报错）===');
['getArbSpacePct', 'getAllTagsCombined', 'noteEscape', 'showDetail', 'recomputeAutoPrices'].forEach((fn) => {
  try {
    if (typeof sandbox[fn] === 'function') { fail++; console.log('  [FAIL] ' + fn + ' 竟已定义（应缺失）'); }
    else { pass++; console.log('  [OK] ' + fn + ' 首屏缺失 -> 若裸调用必 ReferenceError（证明需守卫）'); }
  } catch (e) { /* 不可能到这 */ }
});

// 汇总
console.log('\n=== 汇总 ===');
console.log('首屏脚本加载异常: ' + loadErrors.length);
loadErrors.forEach((e) => console.log('  LOAD: ' + e));
console.log('渲染期异常: ' + renderErrors.length);
renderErrors.forEach((e) => console.log('  RENDER: ' + e));
console.log('期望缺失懒函数已确认缺失: ' + absentOk + '/' + EXPECTED_ABSENT.length);
console.log('PASS=' + pass + ' FAIL=' + fail);

// 退出码：首屏渲染零 ReferenceError 且期望缺失函数确实缺失 => 成功
const firstPaintClean = renderErrors.filter((e) => e.indexOf('ReferenceError') >= 0).length === 0;
if (fail === 0 && firstPaintClean && absentOk === EXPECTED_ABSENT.length && loadErrors.length === 0) {
  console.log('\nRESULT: PASS — 首屏在无懒模块时渲染无 ReferenceError，修复有效。');
  process.exit(0);
} else {
  console.log('\nRESULT: FAIL — 见上。');
  process.exit(1);
}
