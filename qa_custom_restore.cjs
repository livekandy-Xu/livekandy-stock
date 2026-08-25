// 自定义股恢复回归测试（一视同仁显示）
// 场景：用户历史添加的 49 只自选/自定义股只存在于 stockinsight_custom_stocks（dict 形态，
// 且曾被双重 JSON.stringify），watchlist 里没有对应 is_custom 条目 —— 修复前这些股票
// 完全不出现在 allStocks（表现为「数据没了」）。本测试用真实 user_data.json 快照驱动 init()，
// 校验：全部恢复显示 / 不重复 / 名称与币种正确 / 离线深度数据按 symbol 挂上 /
//       原 watchlist-is_custom 路径与 removed 过滤无回归。
const fs = require('fs');
const vm = require('vm');

const SRC_FILES = [
  'real_data.js',
  'extra_stocks.js',
  'js/live_financials.js',
  'js/margin_data.js',
  'js/quarterly_financials.js',
  'js/data.js',
  'js/sixgate.js',
  'js/state.js'
];

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('  PASS  ' + name); }
  else { fail++; console.log('  FAIL  ' + name + (extra ? '  -> ' + extra : '')); }
}

/** 读取 user_data.json 的 state 作为 localStorage 快照（值均为字符串，保持原样，不做预解析）。 */
function loadUserState() {
  const raw = fs.readFileSync('user_data.json', 'utf8');
  const obj = JSON.parse(raw);
  const state = obj.state || obj;
  const store = {};
  Object.keys(state).forEach(k => {
    const v = state[k];
    store[k] = (typeof v === 'string') ? v : JSON.stringify(v);
  });
  return store;
}

/** 深解析（与 state.js 的 loadCustomStocksMap 同口径），用于构造期望值。 */
function parseDeep(v) {
  let depth = 0;
  while (typeof v === 'string' && depth < 4) { v = JSON.parse(v); depth++; }
  return v;
}

function run(store, srcOverride) {
  const SRC_USED = srcOverride || SRC_FILES;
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
      addEventListener: () => {},
      body: { appendChild() {} },
      visibilityState: 'visible'
    }
  };
  ctx.window = ctx;
  const src = SRC_USED.map(f => fs.readFileSync(f, 'utf8')).join('\n');
  const stubs = 'function renderSidebar(){} function renderStockList(){} function renderDetail(){}' +
    ' function renderStockListWithSearch(){} function initResearchTrackForStock(){}';
  const expose = 'globalThis.__api = { init: init, stocks: function(){ return allStocks; },' +
    ' buildFromDetail: buildStockFromCustomDetail, loadCustomMap: loadCustomStocksMap };';
  vm.createContext(ctx);
  vm.runInContext(src + '\n' + stubs + '\n' + expose, ctx);
  ctx.__api.init();
  return { stocks: ctx.__api.stocks(), api: ctx.__api };
}

console.log('=== 自定义股恢复回归测试 ===');

const baseStore = loadUserState();
const customMap = parseDeep(baseStore['stockinsight_custom_stocks']);
const customSyms = Object.keys(customMap);
const watchSyms = parseDeep(baseStore['stockinsight_watchlist']).map(w => w.symbol);

// ---- 场景 1：真实快照（49 只自定义股仅存在于 custom_stocks） ----
const run1 = run(Object.assign({}, baseStore));
const stocks = run1.stocks;
const bySym = {};
stocks.forEach(s => { bySym[s.symbol] = (bySym[s.symbol] || 0) + 1; });

check('custom_stocks 解析出 49 只', customSyms.length === 49, 'got ' + customSyms.length);
const missing = customSyms.filter(s => !bySym[s]);
check('49 只自定义股全部进入 allStocks', missing.length === 0, 'missing ' + JSON.stringify(missing));
const missingDefault = watchSyms.filter(s => !bySym[s]);
check('全部 16 只未丢失', missingDefault.length === 0, 'missing ' + JSON.stringify(missingDefault));
const dup = Object.keys(bySym).filter(k => bySym[k] > 1);
check('无 symbol 重复', dup.length === 0, JSON.stringify(dup));
check('allStocks 总数 = 全部 16 + 自定义 49 = 65', stocks.length === 65, 'got ' + stocks.length);

// 字段映射：与种子股同构
const sample = stocks.find(s => s.symbol === '000333.SZ');
check('自定义股映射出行情字段（000333.SZ 现价 > 0）', !!sample && sample.current_price > 0,
  sample ? String(sample.current_price) : 'not found');
check('自定义股 is_custom 标记正确', !!sample && sample.is_custom === true);
check('自定义股买卖价来源为 auto 且有效', !!sample && sample.buy_source === 'auto' &&
  sample.sell_source === 'auto' && sample.buy_price > 0 && sample.sell_price > sample.buy_price,
  sample ? sample.buy_price + '/' + sample.sell_price : 'not found');
// 兜底映射本身按 0.85/1.3（init 末尾 recomputeAutoPrices 会按估值再算，属既有行为）
const rawMapped = run1.api.buildFromDetail('000333.SZ', run1.api.loadCustomMap()['000333.SZ']);
check('buildStockFromCustomDetail 买卖价按 0.85/1.3 兜底',
  Math.abs(rawMapped.buy_price - rawMapped.current_price * 0.85) < 1e-6 &&
  Math.abs(rawMapped.sell_price - rawMapped.current_price * 1.3) < 1e-6,
  rawMapped.buy_price + '/' + rawMapped.sell_price);
check('buildStockFromCustomDetail 完整映射快照字段',
  ['pe_ttm', 'pb', 'eps_ttm', 'total_market_cap_yi', 'total_shares_yi', 'dps_ttm',
    'dividend_yield', 'prev_close'].every(k => rawMapped[k] !== undefined));

const hk = stocks.find(s => s.symbol === '00700.HK');
check('港股 market/currency 正确（00700.HK → hk / HK$）',
  !!hk && hk.market === 'hk' && hk.currency === 'HK$', hk ? hk.market + '/' + hk.currency : 'not found');
const ash = stocks.find(s => s.symbol === '600519.SH');
check('A 股 market/currency 正确（600519.SH → sh / ¥）',
  !!ash && ash.market === 'sh' && ash.currency === '¥', ash ? ash.market + '/' + ash.currency : 'not found');

// 名称解析：凡离线文件里有名称的，必须解析出来；解析不到则如实回落为代码（不编造）
const lfNames = JSON.parse(fs.readFileSync('js/live_financials.js', 'utf8')
  .split('const LIVE_FINANCIALS = ')[1].replace(/;\s*$/, '')).bySymbol;
const resolvable = customSyms.filter(s => lfNames[s] && lfNames[s].name);
const badName = resolvable.filter(s => stocks.find(x => x.symbol === s).name !== lfNames[s].name);
check('离线文件有名称的自定义股全部正确解析（' + resolvable.length + ' 只）',
  badName.length === 0, JSON.stringify(badName));
const unnamed = customSyms.filter(s => stocks.find(x => x.symbol === s).name === s);
check('无名称来源时如实回落为代码（不编造），当前 ' + unnamed.length + ' 只：' + JSON.stringify(unnamed),
  unnamed.every(s => !lfNames[s] || !lfNames[s].name));

// 离线深度数据按 symbol 挂载（一视同仁）
const lf = JSON.parse(fs.readFileSync('js/live_financials.js', 'utf8')
  .split('const LIVE_FINANCIALS = ')[1].replace(/;\s*$/, ''));
const lfSyms = Object.keys(lf.bySymbol);
const customWithLF = customSyms.filter(s => lfSyms.indexOf(s) >= 0);
const merged = customWithLF.filter(s => {
  const st = stocks.find(x => x.symbol === s);
  return st && st.sixgate && st.annual_financials;
});
check('离线六关/年报已挂到自定义股（' + merged.length + '/' + customWithLF.length + '）',
  merged.length === customWithLF.length,
  JSON.stringify(customWithLF.filter(s => merged.indexOf(s) < 0)));

// ---- 场景 2：removed 过滤仍生效 ----
const store2 = Object.assign({}, baseStore);
store2['stockinsight_removed'] = JSON.stringify(['000333.SZ', '00700.HK']);
const stocks2 = run(store2).stocks;
check('removed 名单中的自定义股不显示',
  !stocks2.find(s => s.symbol === '000333.SZ') && !stocks2.find(s => s.symbol === '00700.HK'),
  String(stocks2.length));
check('removed 后其余股票不受影响', stocks2.length === 63, 'got ' + stocks2.length);

// ---- 场景 3：原 watchlist-is_custom 路径无回归 ----
const store3 = Object.assign({}, baseStore);
const wl = parseDeep(baseStore['stockinsight_watchlist']).slice();
wl.push({ symbol: '000333.SZ', name: '美的集团(来自watchlist)', market: 'sz', code: '000333', currency: '¥', is_custom: true });
store3['stockinsight_watchlist'] = JSON.stringify(wl);
const stocks3 = run(store3).stocks;
const viaWl = stocks3.find(s => s.symbol === '000333.SZ');
check('watchlist-is_custom 路径优先且不被重复追加',
  !!viaWl && viaWl.name === '美的集团(来自watchlist)' &&
  stocks3.filter(s => s.symbol === '000333.SZ').length === 1,
  viaWl ? viaWl.name : 'not found');
check('watchlist 路径下总数仍为 65', stocks3.length === 65, 'got ' + stocks3.length);

// ---- 场景 4：custom_stocks 被双重 stringify 时仍能解析 ----
const store4 = Object.assign({}, baseStore);
store4['stockinsight_custom_stocks'] = JSON.stringify(baseStore['stockinsight_custom_stocks']);
const stocks4 = run(store4).stocks;
check('双重 JSON.stringify 的 custom_stocks 仍能恢复 49 只', stocks4.length === 65, 'got ' + stocks4.length);

// ---- 场景 5：损坏/缺失数据时安全降级（不抛错、不臆造） ----
const store5 = Object.assign({}, baseStore);
store5['stockinsight_custom_stocks'] = '{not-json';
const stocks5 = run(store5).stocks;
check('custom_stocks 损坏时降级为仅基础股（不抛错）', stocks5.length === 16, 'got ' + stocks5.length);

// ---- 场景 6：持久化基线（仅受 git 跟踪的 user_watchlist.js，无 localStorage/user_data.json）----
// 验证：换机器 / 清浏览器缓存后，49 只自选股仍恒在（不依赖 user_data.json / localStorage）。
const seedSyms = [...fs.readFileSync('js/user_watchlist.js', 'utf8')
  .matchAll(/"symbol"\s*:\s*"([^"]+)"/g)].map(m => m[1]);
const persistSrc = SRC_FILES.concat(['js/user_watchlist.js']);
const stocks6 = run({}, persistSrc).stocks;           // 空 store：无 watchlist / custom_stocks
const bySym6 = {}; stocks6.forEach(s => bySym6[s.symbol] = (bySym6[s.symbol] || 0) + 1);
const miss6 = seedSyms.filter(s => !bySym6[s]);
check('持久化基线：仅受跟踪文件(无localStorage)，49 只自选股全部出现',
  miss6.length === 0 && stocks6.length === 65, JSON.stringify(miss6) + ' total=' + stocks6.length);
check('持久化基线：无 symbol 重复', Object.keys(bySym6).filter(k => bySym6[k] > 1).length === 0);

console.log('\n结果: PASS ' + pass + ' / FAIL ' + fail);
process.exit(fail === 0 ? 0 : 1);
