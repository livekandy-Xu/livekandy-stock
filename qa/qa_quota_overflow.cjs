// 配额回归测试：验证「localStorage 5MB 配额溢出」场景下，大键内存层(hxGetBig/hxSetBig)
// 能保住完整数据，首页不再出现「9 只需补充」。
//
// 复现方式：用一个配额受限的 localStorage stub，喂入真实服务端 7.68MB state，
// 走 applyAllState -> init -> validateStockData 完整链路（与 qa/_diag_needfix.cjs 同源）。
//
// 断言：
//   a) 配额溢出场景下 allStocks 仍为 65 只，且「需补充(<60)」= 0 只（修复前为 9 只）
//   b) window.__hxQuotaDegraded['stockinsight_full_data'] === true（降级被如实记录，不假装成功）
//   c) collectAllState() 返回的 stockinsight_full_data 解析后是 65 只（而非 localStorage 残缺快照）
//   d) 不溢出场景（配额 20MB）下 a/c 同样成立，且 __hxQuotaDegraded 全 false（无副作用）
//
// 用法: node qa/qa_quota_overflow.cjs
const fs = require('fs');
const vm = require('vm');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
process.chdir(ROOT);

const SRC_FILES = [
  'real_data.js',
  'extra_stocks.js',
  'js/live_financials.js',
  'js/margin_data.js',
  'js/quarterly_financials.js',
  'js/data.js',
  'js/sixgate.js',
  'js/state.js',
  'js/sidebar.js'
];

// ---- 配额受限的 localStorage stub ----
// setItem 累计字符数，超过 quota 就抛出 QuotaExceededError（与浏览器语义一致：原子、不落盘）。
// seed 直接用对象初始化（绕过配额），用于模拟「浏览器此前已存了一份接近 5MB 的旧快照」。
function makeQuotaLS(quota, seed) {
  const store = Object.assign({}, seed);
  let used = 0;
  Object.keys(store).forEach(k => { used += String(store[k]).length; });
  return {
    getItem: k => (k in store ? store[k] : null),
    setItem: (k, v) => {
      v = String(v);
      const oldLen = (k in store) ? String(store[k]).length : 0;
      const newUsed = used - oldLen + v.length;
      if (newUsed > quota) {
        const e = new Error('QuotaExceededError');
        e.name = 'QuotaExceededError';
        throw e;
      }
      used = newUsed;
      store[k] = v;
    },
    removeItem: k => { if (k in store) { used -= String(store[k]).length; delete store[k]; } },
    get length() { return Object.keys(store).length; },
    key: i => Object.keys(store)[i] || null
  };
}

// 用 server state 造一份「浏览器旧快照」：full_data 砍掉 10 只 A 股（≈55 只，3.05MB），
// 模拟事故中 localStorage 卡在 5MB 时那份陈旧 55 只版本。custom_stocks/小键保持原样。
function buildOldBrowserState(state) {
  const old = {};
  Object.keys(state).forEach(k => { old[k] = state[k]; });
  try {
    const fd = JSON.parse(old['stockinsight_full_data']);
    const ashare = Object.keys(fd).filter(s => s.endsWith('.SH') || s.endsWith('.SZ')).sort();
    const drop = ashare.slice(0, 10);
    drop.forEach(s => delete fd[s]);
    old['stockinsight_full_data'] = JSON.stringify(fd);
  } catch (e) { /* 解析失败则原样返回 */ }
  return old;
}

function makeSandbox(quota, seed) {
  const ls = makeQuotaLS(quota, seed);
  const mainEl = { insertBefore: () => {}, firstChild: null, querySelector: () => null };
  const ctx = {
    console,  // 用真实 console：既让测试自身打印，也能看到 hxSetBig 的降级告警
    Math, Date, JSON, Array, Object, String, Number, RegExp,
    parseFloat, parseInt, isNaN, isFinite, encodeURIComponent, decodeURIComponent,
    setTimeout: () => {}, clearTimeout: () => {}, setInterval: () => {},
    alert: () => {}, fetch: () => Promise.reject(new Error('no network')),
    localStorage: ls,
    location: { href: 'http://localhost:8090/prototype.html', protocol: 'http:' },
    document: {
      getElementById: id => (id === 'mainContent' ? mainEl : null),
      createElement: () => ({ style: {}, setAttribute() {}, appendChild() {}, className: '', innerHTML: '' }),
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener: () => {},
      body: { appendChild() {} },
      visibilityState: 'visible'
    }
  };
  ctx.window = ctx;
  const src = SRC_FILES.map(f => fs.readFileSync(f, 'utf8')).join('\n');
  const stubs = 'function renderSidebar(){} function renderStockList(){} function renderDetail(){}' +
    ' function renderStockListWithSearch(){} function initResearchTrackForStock(){}' +
    ' function getTagsForStock(){return [];} function getNoteCountForStock(){return 0;}';
  const expose = 'globalThis.__api = { init: init, stocks: function(){ return allStocks; },' +
    ' validate: validateStockData, label: getDataStatusLabel,' +
    ' applyAllState: applyAllState, collectAllState: collectAllState };';
  vm.createContext(ctx);
  vm.runInContext(src + '\n' + stubs + '\n' + expose, ctx);
  return ctx;
}

// ---- 载入真实服务端 state（user_data.json 即服务端磁盘镜像）----
const ud = JSON.parse(fs.readFileSync('user_data.json', 'utf8'));
const serverState = ud.state;  // 与 /api/load_user_data 返回的 data.state 同构（值为字符串）
console.log('服务端 state 键数=' + Object.keys(serverState).length);

const oldBrowser = buildOldBrowserState(serverState);

function runScenario(name, quota, seed) {
  const ctx = makeSandbox(quota, seed);
  ctx.applyAllState(serverState);   // 模拟 pullUserStateFromServer 把服务端完整数据 apply 下来
  ctx.init();                       // 渲染首页列表
  const stocks = ctx.__api.stocks();
  const rows = stocks.map(s => ctx.__api.validate(s));
  const bad = rows.filter(v => v.score < 60);
  const collected = ctx.collectAllState();
  let fdKeys = -1;
  try {
    const fd = JSON.parse(collected['stockinsight_full_data']);
    fdKeys = (fd && typeof fd === 'object' && !Array.isArray(fd)) ? Object.keys(fd).length : -1;
  } catch (e) { fdKeys = -1; }
  const degradedFD = ctx.__hxQuotaDegraded && ctx.__hxQuotaDegraded['stockinsight_full_data'];
  const degradedCS = ctx.__hxQuotaDegraded && ctx.__hxQuotaDegraded['stockinsight_custom_stocks'];
  return { name, count: stocks.length, bad: bad.length, fdKeys, degradedFD, degradedCS };
}

// ============ 断言 ============
let PASS = 0, FAIL = 0;
function check(cond, label, detail) {
  if (cond) { PASS++; console.log('  [PASS] ' + label); }
  else { FAIL++; console.log('  [FAIL] ' + label + (detail ? ' :: ' + detail : '')); }
}

console.log('\n=== 场景一：配额 5MB（溢出，模拟事故）===');
const s1 = runScenario('overflow-5MB', 5 * 1024 * 1024, oldBrowser);
console.log('  allStocks=' + s1.count + '  需补充(<60)=' + s1.bad +
  '  collectAllState.full_data键数=' + s1.fdKeys +
  '  degraded.full_data=' + s1.degradedFD + '  degraded.custom_stocks=' + s1.degradedCS);
check(s1.count === 65, 'a) allStocks 仍为 65 只', '实际 ' + s1.count);
check(s1.bad === 0, 'a) 需补充(<60) = 0 只（修复前为 9 只）', '实际 ' + s1.bad);
check(s1.degradedFD === true, 'b) __hxQuotaDegraded[full_data] === true', '实际 ' + s1.degradedFD);
check(s1.fdKeys === 65, 'c) collectAllState 的 full_data 解析为 65 只（非残缺快照）', '实际 ' + s1.fdKeys);
check(s1.degradedCS === true, 'b+) __hxQuotaDegraded[custom_stocks] === true', '实际 ' + s1.degradedCS);

console.log('\n=== 场景二：配额 20MB（不溢出，验证无副作用）===');
const s2 = runScenario('no-overflow-20MB', 20 * 1024 * 1024, {});
console.log('  allStocks=' + s2.count + '  需补充(<60)=' + s2.bad +
  '  collectAllState.full_data键数=' + s2.fdKeys +
  '  degraded.full_data=' + s2.degradedFD + '  degraded.custom_stocks=' + s2.degradedCS);
check(s2.count === 65, 'a) allStocks 仍为 65 只', '实际 ' + s2.count);
check(s2.bad === 0, 'a) 需补充(<60) = 0 只', '实际 ' + s2.bad);
check(s2.fdKeys === 65, 'c) collectAllState 的 full_data 解析为 65 只', '实际 ' + s2.fdKeys);
check(s2.degradedFD === false && s2.degradedCS === false, 'd) 无溢出时 __hxQuotaDegraded 全 false（无副作用）',
  'full_data=' + s2.degradedFD + ' custom_stocks=' + s2.degradedCS);

console.log('\n==== 配额回归结果: PASS=' + PASS + ' FAIL=' + FAIL + ' ====');
process.exit(FAIL ? 1 : 0);
