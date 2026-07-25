// 验证：完整数据刷新（全量开放 + 跨会话持久化 + 首页全量更新）
//  - 个股页「获取/更新完整数据」按钮已对全部股票开放（移除 is_custom 网关）
//  - fetchFullData 对内置股也落盘到 stockinsight_full_data，且内置股不污染 custom map
//  - saveFullData / loadFullDataMap / mergeFullData 往返：刷新结果重启后仍有效
//  - refreshAllFullData 批量刷新所有个股并各自持久化
//  - data_server.py 增加 /api/fetch_macro、/api/fetch_celebrity 静态端点
//  - list.js 增加「更新全量数据」按钮；app.js 横幅改为紧凑可关闭小条
const vm = require('vm');
const fs = require('fs');
const path = require('path');
const ROOT = __dirname;

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra !== undefined ? '  => ' + JSON.stringify(extra) : '')); }
}
const flush = () => new Promise(r => setTimeout(r, 30));

// ---- 最小 DOM 桩 ----
function makeNode(id) {
  return {
    id, innerHTML: '', _html: '',
    classList: { toggle(){}, add(){}, remove(){}, contains(){ return false; } },
    dataset: {}, style: {}, setAttribute(){}, getAttribute(){ return null; },
    querySelector(){ return makeNode('q'); }, querySelectorAll(){ return []; },
    insertAdjacentHTML(pos, html){ this._html += html; }, getElementById(id){ return getNode(id); },
    appendChild(){}, remove(){}
  };
}
function getNode(id){ if (!nodes[id]) nodes[id] = makeNode(id); return nodes[id]; }
const nodes = {};
const documentStub = {
  getElementById: getNode,
  querySelector(){ return makeNode('main'); },
  createElement(){ return makeNode('el'); },
  body: { appendChild(){} }
};

const sandbox = {
  console, document: documentStub,
  localStorage: (() => { const m = new Map(); return { getItem: k => m.has(k)?m.get(k):null, setItem:(k,v)=>m.set(k,String(v)), removeItem:k=>m.delete(k) }; })(),
  alert: () => {}, confirm: () => true, window: {},
  // 外部引用（由其它文件提供，QA 中以桩替代，避免加载整棵依赖树）
  recomputeAutoPrices: () => {}, renderSidebar: () => {}, renderDetail: () => {},
  renderStockList: () => {}, showDetail: () => {}
};
sandbox.window = sandbox; sandbox.globalThis = sandbox;
sandbox.fetch = function(url, opts) {
  // 桩：对任意 /api/fetch 返回一份完整假数据；对 macro/celebrity 也返回 ok
  return Promise.resolve({
    ok: true,
    json: () => Promise.resolve({
      current_price: 99, prev_close: 98, pe_ttm: 10, pb: 1, eps_ttm: 9,
      total_market_cap_yi: 1000, total_shares_yi: 1, dps_ttm: 1, dividend_yield: 1,
      dividends: [], annual_dividends: {}, price_history: { dates: ['2020-01-01'], closes: [10] },
      annual_financials: { 2023: { revenue: 1, profit: 1 } }, sixgate: { roe: 20 }, has_full_data: true
    })
  });
};
vm.createContext(sandbox);

function load(f, bridge) {
  let code = fs.readFileSync(path.join(ROOT, f), 'utf8');
  if (bridge) code += '\n;' + bridge;
  vm.runInContext(code, sandbox, { filename: f });
}

load('real_data.js', 'if (typeof REAL_STOCK_DATA !== "undefined") globalThis.REAL_STOCK_DATA = REAL_STOCK_DATA;');
load('js/state.js');
load('js/data.js');

// 用内置样本构造可变 allStocks（避免使用真实数据被测试污染）
vm.runInContext('allStocks = REAL_STOCK_DATA.map(function(s){ return JSON.parse(JSON.stringify(s)); });', sandbox);
function getStocks(){ return vm.runInContext('allStocks', sandbox); }

// 跟踪 saveCustomStockData 调用，用于验证「内置股不污染 custom map」
let customCalls = 0;
sandbox.saveCustomStockData = function(){ customCalls++; };

(async function main() {
  console.log('--- 源码层面：按钮全量开放 ---');
  const detailSrc = fs.readFileSync(path.join(ROOT, 'js/detail.js'), 'utf8');
  const listSrc = fs.readFileSync(path.join(ROOT, 'js/list.js'), 'utf8');
  const appSrc = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');
  const pySrc = fs.readFileSync(path.join(ROOT, 'data_server.py'), 'utf8');

  check('个股页完整数据按钮含 fetchFullBtn', detailSrc.indexOf('id="fetchFullBtn"') >= 0);
  check('个股页按钮已移除 is_custom 网关', detailSrc.split('fetchFullBtn')[0].indexOf('s.is_custom ?') < 0);
  check('list.js 增加「更新全量数据」按钮', listSrc.indexOf('refreshAllFullData()') >= 0 && listSrc.indexOf('更新全量数据') >= 0);
  check('app.js 横幅改为紧凑小条', appSrc.indexOf('data-banner compact') >= 0 && !appSrc.includes('完整数据服务未启动'));
  check('data_server 增加 /api/fetch_macro', pySrc.indexOf('/api/fetch_macro') >= 0);
  check('data_server 增加 /api/fetch_celebrity', pySrc.indexOf('/api/fetch_celebrity') >= 0);
  check('data_server 实现 _handle_static_source', pySrc.indexOf('_handle_static_source') >= 0);

  console.log('--- fetchFullData：内置股全量刷新 + 持久化 ---');
  const S = getStocks()[0];
  S.price_history = null; S.has_full_data = false;
  customCalls = 0;
  sandbox.fetchFullData(S.id, S.code, S.market, S.name);
  await flush();
  check('fetchFullData 更新内置股 price_history', !!(S.price_history && S.price_history.closes));
  check('fetchFullData 设置 has_full_data=true', S.has_full_data === true);
  check('fetchFullData 设置 lastFullDataFetched', typeof S.lastFullDataFetched === 'number');
  let fullMap = JSON.parse(sandbox.localStorage.getItem('stockinsight_full_data') || '{}');
  check('saveFullData 内置股已写入 stockinsight_full_data', !!fullMap[S.symbol]);
  check('内置股不调用 saveCustomStockData（不污染 custom map）', customCalls === 0, customCalls);

  console.log('--- fetchFullData：自定义股调用 saveCustomStockData ---');
  const C = { id: 'custom_test.HK', symbol: 'test.HK', name: '测试自定义', market: 'hk', code: 'test', is_custom: true, price_history: null, has_full_data: false };
  getStocks().push(C);
  customCalls = 0;
  sandbox.fetchFullData(C.id, C.code, C.market, C.name);
  await flush();
  check('自定义股 fetchFullData 调用 saveCustomStockData', customCalls === 1, customCalls);
  fullMap = JSON.parse(sandbox.localStorage.getItem('stockinsight_full_data') || '{}');
  check('自定义股也写入 stockinsight_full_data', !!fullMap[C.symbol]);

  console.log('--- mergeFullData：重启后恢复持久化完整数据 ---');
  sandbox.localStorage.removeItem('stockinsight_full_data');
  const target = getStocks()[3];
  const fakePH = { dates: ['2021-06-01'], closes: [123.45] };
  const fm = {}; fm[target.symbol] = { price_history: fakePH, dividends: [{date:'2021-06-01',dps:1,year:2021}], annual_dividends: {2021:1}, annual_financials: {2021:{revenue:1,profit:1}}, sixgate: {roe:15}, dps_ttm: 1, dividend_yield: 1, has_full_data: true, lastFullDataFetched: 111 };
  sandbox.localStorage.setItem('stockinsight_full_data', JSON.stringify(fm));
  target.price_history = null; target.has_full_data = false; target.sixgate = null;
  sandbox.mergeFullData();
  check('mergeFullData 恢复 price_history', !!(target.price_history && target.price_history.closes[0] === 123.45));
  check('mergeFullData 恢复 has_full_data', target.has_full_data === true);
  check('mergeFullData 恢复 sixgate', !!(target.sixgate && target.sixgate.roe === 15));

  console.log('--- refreshAllFullData：首页全量更新批量刷新 ---');
  sandbox.localStorage.removeItem('stockinsight_full_data');
  getStocks().forEach(s => { s.has_full_data = false; });
  let finished = false;
  sandbox.alert = function(msg){ finished = true; sandbox._lastAlert = msg; };
  sandbox.refreshAllFullData();
  for (let i = 0; i < 120 && !finished; i++) await flush();
  check('refreshAllFullData 已完成（alert 触发）', finished === true);
  const all = getStocks();
  check('所有个股 has_full_data 置为 true', all.every(s => s.has_full_data === true), all.filter(s => !s.has_full_data).length);
  fullMap = JSON.parse(sandbox.localStorage.getItem('stockinsight_full_data') || '{}');
  check('stockinsight_full_data 覆盖全部个股', Object.keys(fullMap).length === all.length, Object.keys(fullMap).length + ' vs ' + all.length);

  console.log('\n结果: ' + pass + ' 通过, ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})();
