// P0 架构重构回归测试（vm + 桩）：验证三件事
//   P0-1: detail.js 拥有 DETAIL_TABS 注册表，panels.js 注册 tech/fund/sent，猴子补丁已移除
//   P0-2: research.js 价格动能代理重命名为 rsCalcPriceMomentum，UI 口径不再叫"情绪"
//   P0-3: data.js 引入 STOCKINSIGHT_SCHEMA_VERSION + runSchemaMigrations，并随服务器同步收集
// 运行：node qa/qa_p0_architecture.cjs
const fs = require('fs');
const vm = require('vm');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

function fakeEl() {
  return {
    innerHTML: '', className: '', style: {}, scrollTop: 0,
    classList: { toggle() {}, add() {}, remove() {} },
    querySelectorAll() { return []; },
    querySelector() { return null; },
    insertAdjacentHTML() {},
    getAttribute() { return null; },
    addEventListener() {},
  };
}
const store = new Map();
const localStorage = {
  getItem(k) { return store.has(k) ? store.get(k) : null; },
  setItem(k, v) { store.set(k, String(v)); },
  removeItem(k) { store.delete(k); },
  get length() { return store.size; },
  key(i) { return Array.from(store.keys())[i] || null; },
};
const window = { addEventListener() {} };
const document = {
  getElementById() { return fakeEl(); },
  querySelector() { return fakeEl(); },
  createElement() { return fakeEl(); },
  addEventListener() {},
};
const sandbox = {
  window, document, localStorage, console,
  setTimeout, clearTimeout, Date, Math, JSON, parseInt, parseFloat, isNaN,
  String, Number, Array, Object, RegExp,
  tipAttr: (s) => s,
  navigator: { sendBeacon() { return false; } },
};
sandbox.globalThis = sandbox;
vm.createContext(sandbox);

function run(code, label) {
  try { vm.runInContext(code, sandbox, { filename: label }); }
  catch (e) { console.error('LOAD FAIL ' + label + ': ' + e.message); process.exit(1); }
}

// 顺序：data → detail(暴露__TABS) → panels(注册 tech/fund/sent) → research
run(read('js/data.js') + '\n;globalThis.__SCHEMA = STOCKINSIGHT_SCHEMA_VERSION;', 'data.js');
run(read('js/detail.js') + '\n;globalThis.__TABS = DETAIL_TABS;', 'detail.js');
run(read('js/panels.js') + read('js/panels_tech.js') + read('js/panels_fund.js') + read('js/panels_sent.js'), 'panels.js');
run(read('js/research.js'), 'research.js');

let pass = 0, fail = 0;
const ok = (name, cond) => { if (cond) { pass++; console.log('PASS ' + name); } else { fail++; console.log('FAIL ' + name); } };

// ===== P0-3 schema =====
ok('STOCKINSIGHT_SCHEMA_VERSION === 1', sandbox.__SCHEMA === 1);
sandbox.runSchemaMigrations();
ok('runSchemaMigrations 写入 stockinsight_schema_version', localStorage.getItem('stockinsight_schema_version') === '1');
const st = sandbox.collectAllState();
ok('collectAllState 收集到 schema 键（随服务器同步）', 'stockinsight_schema_version' in st);
store.delete('stockinsight_schema_version');
store.set('stockinsight_schema_version', '99'); // 模拟“将来更高版本”
let warned = false; const _w = console.warn; console.warn = () => { warned = true; };
sandbox.runSchemaMigrations();
console.warn = _w;
ok('版本回退/升级告警路径不抛错', warned === true);

// ===== P0-1 registry =====
const tabs = sandbox.__TABS;
const keys = tabs.map((t) => t.key);
ok('注册了 5 个 Tab（trade/intrinsic/tech/fund/sent）', tabs.length === 5);
ok('Tab 顺序为 trade/intrinsic/tech/fund/sent', JSON.stringify(keys) === JSON.stringify(['trade', 'intrinsic', 'tech', 'fund', 'sent']));
ok('trade 为静态面板（renderFn=null，永不重渲染）', tabs[0].renderFn === null);
ok('intrinsic 为静态面板（renderFn=null，聚合框架估值）', tabs.find((t) => t.key === 'intrinsic').renderFn === null);
ok('tech/fund/sent 均绑定渲染函数', tabs.filter((t) => ['tech', 'fund', 'sent'].includes(t.key)).every((t) => typeof t.renderFn === 'function'));
ok('猴子补丁符号已移除（无 _origShowDetail）', typeof sandbox._origShowDetail === 'undefined');
ok('猴子补丁符号已移除（无 injectDetailTabs）', typeof sandbox.injectDetailTabs === 'undefined');

// 派发验证：换上 spy 后切到 fund，确认调用了对应 renderFn
let fundCalls = 0;
const fundTab = tabs.find((t) => t.key === 'fund');
const origFund = fundTab.renderFn;
fundTab.renderFn = function () { fundCalls++; };
sandbox.currentStockId = 'TEST';
sandbox.allStocks = [{ id: 'TEST', current_price: 10, prev_close: 9 }];
sandbox.switchDetailTab('fund');
ok('switchDetailTab 正确派发到 fund 渲染函数', fundCalls === 1);
fundTab.renderFn = origFund;

// ===== P0-2 情绪口径 =====
ok('rsCalcPriceMomentum 已定义', typeof sandbox.rsCalcPriceMomentum === 'function');
ok('旧名 rsCalcSentiment 已移除', typeof sandbox.rsCalcSentiment === 'undefined');
const stock = { price_history: { closes: Array.from({ length: 300 }, (_, i) => 10 + i * 0.1) }, current_price: 40 };
const html = sandbox.rsSentimentHTML(stock);
ok('rsSentimentHTML 标注为“价格动能”', html.indexOf('价格动能') !== -1);
ok('rsSentimentHTML 不再使用“市场情绪”', html.indexOf('市场情绪') === -1);
const prov = sandbox.rsProvenanceHTML(stock);
ok('数据可信度面板“价格动能”行', prov.indexOf('价格动能') !== -1);

console.log('\n' + (fail === 0 ? ('ALL PASS (' + pass + ')') : ('FAILURES: ' + fail + ' / ' + pass)));
process.exit(fail === 0 ? 0 : 1);
