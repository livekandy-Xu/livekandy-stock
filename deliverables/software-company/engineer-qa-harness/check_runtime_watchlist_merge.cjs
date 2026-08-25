// 临时自检：验证 js/state.js 对 USER_WATCHLIST_RUNTIME 的合并（一视同仁 / 去重 / removed 生效）。
// 复用 qa_custom_restore.cjs 的 vm 沙箱口径。用后即删。
const fs = require('fs');
const vm = require('vm');

const SRC_FILES = [
  'real_data.js', 'extra_stocks.js', 'js/live_financials.js', 'js/margin_data.js',
  'js/quarterly_financials.js', 'js/data.js', 'js/sixgate.js', 'js/state.js'
];

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('  PASS  ' + name); }
  else { fail++; console.log('  FAIL  ' + name + (extra ? '  -> ' + extra : '')); }
}

function run(store, srcOverride, runtimeSrc) {
  const ls = {
    getItem: k => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); },
    removeItem: k => { delete store[k]; }
  };
  const mainEl = { insertBefore: () => {}, firstChild: null, querySelector: () => null };
  const ctx = {
    console: { log: () => {}, warn: () => {}, error: () => {} },
    Math, Date, JSON, Array, Object, String, Number, RegExp,
    parseFloat, parseInt, isNaN, isFinite,
    setTimeout: () => {}, clearTimeout: () => {},
    alert: () => {}, fetch: () => Promise.reject(new Error('no network in QA')),
    localStorage: ls,
    document: {
      getElementById: id => (id === 'mainContent' ? mainEl : null),
      createElement: () => ({ style: {}, setAttribute() {}, appendChild() {}, className: '', innerHTML: '' }),
      addEventListener: () => {}, body: { appendChild() {} }, visibilityState: 'visible'
    }
  };
  ctx.window = ctx;
  let src = (srcOverride || SRC_FILES).map(f => fs.readFileSync(f, 'utf8')).join('\n');
  if (runtimeSrc != null) src = runtimeSrc + '\n' + src;   // 模拟 prototype.html 的加载顺序
  const stubs = 'function renderSidebar(){} function renderStockList(){} function renderDetail(){}' +
    ' function renderStockListWithSearch(){} function initResearchTrackForStock(){}';
  const expose = 'globalThis.__api = { init: init, stocks: function(){ return allStocks; } };';
  vm.createContext(ctx);
  vm.runInContext(src + '\n' + stubs + '\n' + expose, ctx);
  ctx.__api.init();
  return ctx.__api.stocks();
}

console.log('=== 运行时自选股基线合并测试 ===');

const SEED = 'js/user_watchlist.js';
const withSeed = SRC_FILES.concat([SEED]);

// 基准：仅种子（当前仓库真实状态：runtime 文件为空数组）
const realRuntime = fs.readFileSync('js/user_watchlist_runtime.js', 'utf8');
const base = run({}, withSeed, realRuntime);
check('空 runtime 文件不改变基线（16 内置 + 49 种子 = 65）', base.length === 65, 'got ' + base.length);

// 场景 1：runtime 有 3 只新股（1 只与种子重复、1 只与内置重复、2 只全新）
const rt = 'window.USER_WATCHLIST_RUNTIME = [' +
  '{"symbol":"601127.SH","name":"赛力斯","market":"sh","is_custom":true},' +
  '{"symbol":"09888.HK","name":"09888.HK","market":"hk","is_custom":true},' +
  '{"symbol":"600519.SH","name":"贵州茅台","market":"sh","is_custom":true},' +   // 与种子重复
  '{"symbol":"002594.SZ","name":"比亚迪","market":"sz","is_custom":true}' +      // 与内置重复
  '];';
const s1 = run({}, withSeed, rt);
const by1 = {}; s1.forEach(s => { by1[s.symbol] = (by1[s.symbol] || 0) + 1; });
check('运行时新增 2 只全新股进入 allStocks（65 + 2 = 67）', s1.length === 67, 'got ' + s1.length);
check('与种子/内置重复的不重复添加', Object.keys(by1).filter(k => by1[k] > 1).length === 0,
  JSON.stringify(Object.keys(by1).filter(k => by1[k] > 1)));
const wx = s1.find(s => s.symbol === '601127.SH');
check('运行时股名称正确', !!wx && wx.name === '赛力斯', wx && wx.name);
check('运行时股与种子股同构：is_custom / code / 买卖价字段齐备',
  !!wx && wx.is_custom === true && wx.code === '601127' && wx.buy_source === 'auto' && wx.sell_method === 'direct',
  wx && JSON.stringify({ is_custom: wx.is_custom, code: wx.code, buy_source: wx.buy_source, sell_method: wx.sell_method }));
check('A股币种 ¥', !!wx && wx.currency === '¥', wx && wx.currency);
const hk = s1.find(s => s.symbol === '09888.HK');
check('港股币种 HK$ 且 market=hk', !!hk && hk.currency === 'HK$' && hk.market === 'hk');
check('名称查不到时如实显示代码本身（不编造）', !!hk && hk.name === '09888.HK', hk && hk.name);
check('内置股 600519/002594 仍来自权威源（未被运行时条目降级覆盖）',
  s1.filter(s => s.symbol === '600519.SH').length === 1 && s1.find(s => s.symbol === '002594.SZ').current_price > 0);

// 场景 2：用户主动移除的运行时股保持移除
const s2 = run({ stockinsight_removed: JSON.stringify(['601127.SH']) }, withSeed, rt);
check('removed 对运行时股同样生效', !s2.find(s => s.symbol === '601127.SH') && s2.length === 66, 'got ' + s2.length);

// 场景 3：runtime 文件缺失（未加载）时安全降级
const s3 = run({}, withSeed, null);
check('未加载 runtime 文件时不抛错、结果不变', s3.length === 65, 'got ' + s3.length);

// 场景 4：runtime 为脏值（非数组）时安全降级
const s4 = run({}, withSeed, 'window.USER_WATCHLIST_RUNTIME = "not-an-array";');
check('runtime 脏值时安全降级', s4.length === 65, 'got ' + s4.length);
const s5 = run({}, withSeed, 'window.USER_WATCHLIST_RUNTIME = [null, {}, {"symbol":""}];');
check('runtime 含空条目时跳过不污染', s5.length === 65, 'got ' + s5.length);

console.log('\n结果: PASS ' + pass + ' / FAIL ' + fail);
process.exit(fail === 0 ? 0 : 1);
