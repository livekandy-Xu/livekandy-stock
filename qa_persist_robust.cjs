// 健壮持久化回归测试：persistAllQuotes / isStorageOK / 导出导入 / 存储不可用降级
const fs = require('fs');
const vm = require('vm');

const realDataSrc = fs.readFileSync('real_data.js', 'utf8');
const dataSrc = fs.readFileSync('js/data.js', 'utf8');
const sixgateSrc = fs.readFileSync('js/sixgate.js', 'utf8');
const stateSrc = fs.readFileSync('js/state.js', 'utf8');

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('  PASS  ' + name); }
  else { fail++; console.log('  FAIL  ' + name + (extra ? '  -> ' + extra : '')); }
}

// 构造一个 vm 上下文。store 可注入（模拟 localStorage）；broken=true 时 localStorage 写操作抛错（模拟不可用）。
function makeCtx(store, broken) {
  const ls = broken ? {
    getItem: k => (k in store ? store[k] : null),
    setItem: () => { throw new Error('QuotaExceeded'); },
    removeItem: k => { delete store[k]; }
  } : {
    getItem: k => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); },
    removeItem: k => { delete store[k]; }
  };
  const captured = { warnHTML: null, mainChildren: [] };
  const mainEl = {
    insertBefore: (node) => { if (node && node.className === 'storage-warn') captured.warnHTML = node.innerHTML; captured.mainChildren.push(node); },
    firstChild: null,
    querySelector: () => null
  };
  const ctx = {
    console,
    Math, Date, JSON, Array, Object, String, Number, parseFloat, parseInt, isNaN,
    Blob: function(){}, URL: { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} },
    FileReader: function(){ this.readAsText = () => {}; },
    alert: () => {},
    setTimeout: () => {}, clearTimeout: () => {},
    localStorage: ls,
    document: {
      getElementById: id => (id === 'mainContent' ? mainEl : null),
      createElement: () => { const el = { style:{}, setAttribute(){}, appendChild(){}, remove(){}, click(){}, className:'' }; Object.defineProperty(el, 'innerHTML', { get(){ return el._html || ''; }, set(v){ el._html = v; } }); return el; },
      addEventListener: () => {},
      body: { appendChild(){} },
      visibilityState: 'visible'
    }
  };
  ctx.window = ctx;
  const stubs = `function renderSidebar(){} function renderStockList(){} function renderDetail(){} function renderStockListWithSearch(){}`;
  const exposure = `globalThis.__api = {
    init: init, persistAllQuotes: persistAllQuotes, isStorageOK: isStorageOK,
    buildExportPayload: buildExportPayload, applyImportPayload: applyImportPayload,
    getStock: function(sym){ return allStocks.find(function(x){ return x.symbol === sym; }); },
    allCount: function(){ return allStocks.length; },
    _captured: null
  };`;
  const full = realDataSrc + '\n' + dataSrc + '\n' + sixgateSrc + '\n' + stateSrc + '\n' + stubs + '\n' + exposure;
  vm.createContext(ctx);
  vm.runInContext(full, ctx);
  ctx.__captured = captured;
  return ctx;
}

console.log('=== 用例1：persistAllQuotes 全量落盘（含未刷新的内置股）===');
{
  const store = {};
  const c = makeCtx(store, false);
  c.__api.init();
  const n = c.__api.allCount();
  c.__api.getStock('002594.SZ').current_price = 333.33;
  c.__api.persistAllQuotes();
  const q = JSON.parse(store['stockinsight_quotes'] || '{}');
  check('stockinsight_quotes 含全部 ' + n + ' 只股', Object.keys(q).length === n, '实际 ' + Object.keys(q).length);
  check('002594.SZ 价格已急存为 333.33', q['002594.SZ'] && q['002594.SZ'].current_price === 333.33);
  check('每只股都带 lastRefreshed 时间戳', Object.values(q).every(x => typeof x.lastRefreshed === 'number'));
}

console.log('=== 用例2：isStorageOK 探测 ===');
{
  const store = {};
  const okCtx = makeCtx(store, false);
  okCtx.__api.init();
  check('正常 localStorage → isStorageOK() === true', okCtx.__api.isStorageOK() === true);
  const brokenCtx = makeCtx({}, true); // setItem 抛错
  brokenCtx.__api.init();
  check('写入抛错 → isStorageOK() === false', brokenCtx.__api.isStorageOK() === false);
}

console.log('=== 用例3：导出负载 / 导入合并（localStorage 被清空后仍能恢复）===');
{
  // Session A：刷新并导出
  const storeA = {};
  const cA = makeCtx(storeA, false);
  cA.__api.init();
  cA.__api.getStock('002594.SZ').current_price = 333.33;
  cA.__api.persistAllQuotes();
  const payload = cA.__api.buildExportPayload();
  check('导出负载含 quotes', !!payload.quotes && !!payload.quotes['002594.SZ']);
  check('导出负载含 watchlist', Array.isArray(payload.watchlist) && payload.watchlist.length > 0);

  // Session B：模拟 localStorage 被彻底清空（如 file:// 重启），仅依赖导入文件恢复
  const storeB = {}; // 空，模拟全新/被清
  const cB = makeCtx(storeB, false);
  cB.__api.init();
  check('清空后 002594.SZ 回到默认(非 333.33)', cB.__api.getStock('002594.SZ').current_price !== 333.33);
  cB.__api.applyImportPayload(payload); // 模拟导入
  cB.__api.init(); // 重新加载
  check('导入后 002594.SZ 恢复为 333.33', cB.__api.getStock('002594.SZ').current_price === 333.33, '实际 ' + cB.__api.getStock('002594.SZ').current_price);
}

console.log('=== 用例4：存储不可用时 init 注入警告横幅 ===');
{
  const store = {};
  const c = makeCtx(store, true); // broken
  c.__api.init();
  check('isStorageOK() 为 false 时注入 .storage-warn 横幅', !!c.__captured.warnHTML, 'captured=' + c.__captured.warnHTML);
  check('警告文案含"本地存储不可用"', c.__captured.warnHTML && c.__captured.warnHTML.indexOf('本地存储不可用') >= 0);
}

console.log('=== 用例5：存储可用时不注入警告 ===');
{
  const store = {};
  const c = makeCtx(store, false);
  c.__api.init();
  check('存储可用时不注入警告', c.__captured.warnHTML === null);
}

console.log('\n=== 结果: ' + pass + ' 通过, ' + fail + ' 失败 ===');
process.exit(fail === 0 ? 0 : 1);
