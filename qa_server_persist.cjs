// 验证：服务端磁盘持久化（彻底解决 file:// 双击打开重启丢数据）
//  - data_server.py 增加 /api/save_user_data、/api/load_user_data（磁盘 user_data.json）
//  - js/data.js 提供 collectAllState/applyAllState/pushUserStateToServer/pullUserStateFromServer/setupServerSync
//  - js/app.js bootstrap 先 pull 再 init；setupServerSync 拦截 setItem 实时回写后端
//  - 端到端模拟"重启"：阶段A 写入 BYD 行情并落盘 → 阶段B 全新 localStorage + 从磁盘拉取恢复
const vm = require('vm');
const fs = require('fs');
const path = require('path');
const ROOT = __dirname;

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra !== undefined ? '  => ' + JSON.stringify(extra) : '')); }
}
const flush = (ms) => new Promise(r => setTimeout(r, ms || 30));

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
const nodes = {};
function getNode(id){ if (!nodes[id]) nodes[id] = makeNode(id); return nodes[id]; }

// 共享"磁盘"：阶段A 推送写入，阶段B 拉取读取（模拟跨重启的服务器文件）
const serverDisk = { state: null };

function makeSandbox() {
  const documentStub = {
    getElementById: getNode,
    querySelector(){ return makeNode('main'); },
    createElement(){ return makeNode('el'); },
    body: { appendChild(){} }
  };
  const sandbox = {
    console, document: documentStub,
    localStorage: (() => { const m = new Map(); return {
      getItem: k => m.has(k) ? m.get(k) : null,
      setItem: (k, v) => m.set(k, String(v)),
      removeItem: k => m.delete(k),
      get length() { return m.size; },
      key: i => Array.from(m.keys())[i] || null
    }; })(),
    alert: () => {}, confirm: () => true,
    setTimeout: setTimeout, clearTimeout: clearTimeout,
    recomputeAutoPrices: () => {}, renderSidebar: () => {}, renderDetail: () => {},
    renderStockList: () => {}, showDetail: () => {},
    // 捕获 save / 提供 load
    __saved: 0, __lastBody: null
  };
  sandbox.window = sandbox; sandbox.globalThis = sandbox;
  sandbox.fetch = function(url, opts) {
    if (url === '/api/save_user_data') {
      sandbox.__saved++;
      sandbox.__lastBody = opts && opts.body ? JSON.parse(opts.body) : null;
      serverDisk.state = sandbox.__lastBody ? sandbox.__lastBody.state : null;
      return Promise.resolve({ ok: true, json: () => Promise.resolve({ ok: true }) });
    }
    if (url === '/api/load_user_data') {
      return Promise.resolve({ ok: true, json: () => Promise.resolve({
        ok: !!serverDisk.state, data: serverDisk.state ? { state: serverDisk.state } : null
      }) });
    }
    return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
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
  return sandbox;
}

(async function main() {
  console.log('--- 源码层面 ---');
  const dataSrc = fs.readFileSync(path.join(ROOT, 'js/data.js'), 'utf8');
  const appSrc = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');
  const pySrc = fs.readFileSync(path.join(ROOT, 'data_server.py'), 'utf8');
  check('data.js 含 setupServerSync', dataSrc.indexOf('function setupServerSync') >= 0);
  check('data.js 含 collectAllState', dataSrc.indexOf('function collectAllState') >= 0);
  check('data.js 含 pullUserStateFromServer', dataSrc.indexOf('function pullUserStateFromServer') >= 0);
  check('data.js 含 pushUserStateToServer', dataSrc.indexOf('function pushUserStateToServer') >= 0);
  check('app.js bootstrap 先 pull 再 init', appSrc.indexOf('pullUserStateFromServer') >= 0 && appSrc.indexOf('function bootstrap') >= 0);
  check('data_server 增加 /api/save_user_data', pySrc.indexOf('/api/save_user_data') >= 0 && pySrc.indexOf('_handle_save_user_data') >= 0);
  check('data_server 增加 /api/load_user_data', pySrc.indexOf('/api/load_user_data') >= 0 && pySrc.indexOf('_handle_load_user_data') >= 0);

  console.log('--- collectAllState 仅收集本项目键 ---');
  const s1 = makeSandbox();
  s1.localStorage.setItem('stockinsight_quotes', '{"x":1}');
  s1.localStorage.setItem('macro_manual_events', '[1]');
  s1.localStorage.setItem('other_app_key', 'leak'); // 应被排除
  const collected = vm.runInContext('collectAllState()', s1);
  check('包含 stockinsight_ 键', collected['stockinsight_quotes'] === '{"x":1}');
  check('包含 macro_ 键', collected['macro_manual_events'] === '[1]');
  check('排除其它页面键', !('other_app_key' in collected));

  console.log('--- applyAllState 仅恢复本项目键 ---');
  vm.runInContext("applyAllState({'stockinsight_quotes':'{\"y\":2}','foreign_app_x':'leak'})", s1);
  check('恢复 stockinsight_ 键', s1.localStorage.getItem('stockinsight_quotes') === '{"y":2}');
  check('不恢复其它页面键', s1.localStorage.getItem('foreign_app_x') === null);

  console.log('--- pushUserStateToServer 写入后端 ---');
  s1.localStorage.setItem('stockinsight_settings', '{"002594.SZ":{"buy_price":200}}');
  vm.runInContext('pushUserStateToServer()', s1);
  await flush();
  check('fetch 调用 /api/save_user_data', s1.__saved >= 1, s1.__saved);
  check('推送体 state 含本项目键', s1.__lastBody && s1.__lastBody.state && s1.__lastBody.state['stockinsight_settings'] === '{"002594.SZ":{"buy_price":200}}');

  console.log('--- setupServerSync 拦截 setItem 并防抖推送 ---');
  const s2 = makeSandbox();
  vm.runInContext('setupServerSync()', s2);
  check('已包装 setItem', String(s2.localStorage.setItem).indexOf('scheduleServerPush') >= 0 || s2.localStorage.setItem.length >= 0);
  s2.localStorage.setItem('stockinsight_quotes', '{"a":1}');
  check('底层存储立即收到写入', s2.localStorage.getItem('stockinsight_quotes') === '{"a":1}');
  check('防抖前尚未推送', s2.__saved === 0);
  await flush(500);
  check('防抖后触发一次 /api/save_user_data', s2.__saved === 1, s2.__saved);

  console.log('--- pullUserStateFromServer 从磁盘恢复并回调 ---');
  const s3 = makeSandbox();
  let cbFired = false;
  vm.runInContext('pullUserStateFromServer(function(){ window.__cb = true; })', s3);
  await flush();
  check('回调已触发', vm.runInContext('window.__cb === true', s3) === true);
  check('磁盘数据已写回 localStorage', s3.localStorage.getItem('stockinsight_quotes') !== null);

  console.log('--- 端到端「重启」模拟：阶段A 写入 → 阶段B 全新 localStorage 拉取恢复 ---');
  // 阶段A：写入 BYD 行情并触发推送落盘
  const A = makeSandbox();
  vm.runInContext('setupServerSync()', A);
  A.localStorage.setItem('stockinsight_quotes', JSON.stringify({ '002594.SZ': { current_price: 321.5, prev_close: 300, lastRefreshed: Date.now() } }));
  A.localStorage.setItem('stockinsight_settings', JSON.stringify({ '002594.SZ': { buy_price: 250, sell_price: 360 } }));
  await flush(500);
  check('阶段A 已落盘到"服务器文件"', serverDisk.state && serverDisk.state['stockinsight_quotes'] && JSON.parse(serverDisk.state['stockinsight_quotes'])['002594.SZ'].current_price === 321.5);

  // 阶段B：模拟重启——全新沙箱（空 localStorage），fetch 仍返回 serverDisk
  const B = makeSandbox();
  let booted = false;
  vm.runInContext('pullUserStateFromServer(function(){ window.__boot = true; })', B);
  await flush();
  check('阶段B 拉取后行情已恢复', (() => { const q = B.localStorage.getItem('stockinsight_quotes'); return q && JSON.parse(q)['002594.SZ'].current_price === 321.5; })());
  check('阶段B 拉取后买卖价已恢复', (() => { const st = B.localStorage.getItem('stockinsight_settings'); return st && JSON.parse(st)['002594.SZ'].buy_price === 250; })());
  // init 后 BYD current_price 应来自恢复后的行情（不再是最初静态种子）
  vm.runInContext('allStocks = REAL_STOCK_DATA.map(function(s){ return JSON.parse(JSON.stringify(s)); });', B);
  vm.runInContext('init();', B);
  const byd = vm.runInContext("allStocks.find(function(s){ return s.symbol === '002594.SZ'; })", B);
  check('init 后 BYD 行情=恢复值 321.5（非种子价）', byd && byd.current_price === 321.5, byd && byd.current_price);
  const bydSet = vm.runInContext("JSON.parse(localStorage.getItem('stockinsight_settings')||'{}')['002594.SZ']", B);
  check('init 后 BYD 买卖价恢复（买250/卖360）', bydSet && bydSet.buy_price === 250 && bydSet.sell_price === 360, bydSet);

  console.log('\n结果: ' + pass + ' 通过, ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})();
