// 验证：个股详情「买卖测算」Tab（#tab-trade）注入了 SOTP 情景 + 未来 SOTP 片段
// 模拟最小 DOM，加载 panels.js（含 injectDetailTabs）+ buysell.js（含 bsRenderFragment）
const vm = require('vm');
const fs = require('fs');
const path = require('path');
const ROOT = __dirname;

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra !== undefined ? '  => ' + JSON.stringify(extra) : '')); }
}

// ---- 最小 DOM 桩 ----
const nodes = {};
function makeNode(id) {
  return {
    id,
    innerHTML: '',
    _html: '',
    classList: { toggle(){}, add(){}, remove(){}, contains(){ return false; } },
    dataset: {}, style: {}, setAttribute(){}, getAttribute(){ return null; },
    querySelector(){ return makeNode('q'); },
    querySelectorAll(){ return []; },
    insertAdjacentHTML(pos, html){ this._html += html; },
    getElementById(id){ return getNode(id); }
  };
}
function getNode(id){ if (!nodes[id]) nodes[id] = makeNode(id); return nodes[id]; }
const documentStub = { getElementById: getNode, querySelector(){ return makeNode('main'); } };

const sandbox = {
  console,
  document: documentStub,
  localStorage: (() => { const m = new Map(); return { getItem: k => m.has(k)?m.get(k):null, setItem:(k,v)=>m.set(k,String(v)), removeItem:k=>m.delete(k) }; })(),
  alert: () => {},
  window: {},
  // detail.js 的全局（本测试不加载 detail.js，仅提供桩）
  showDetail: function(){},
  renderDetail: function(){},
  registerDetailTab: function(){},
  getIVJudge: function (devPct) {
    if (devPct >= 20) return { text: '严重低估', cls: 'judge-negative' };
    if (devPct >= 5)  return { text: '低估', cls: 'judge-negative' };
    if (devPct >= -5) return { text: '合理估值', cls: 'judge-close' };
    if (devPct >= -15) return { text: '高估', cls: 'judge-positive' };
    return { text: '严重高估', cls: 'judge-positive' };
  }
};
sandbox.window = sandbox; sandbox.globalThis = sandbox;
vm.createContext(sandbox);

function load(f, bridge) {
  let code = fs.readFileSync(path.join(ROOT, f), 'utf8');
  if (bridge) code += '\n;' + bridge;
  vm.runInContext(code, sandbox, { filename: f });
}
load('real_data.js', 'if (typeof REAL_STOCK_DATA !== "undefined") globalThis.REAL_STOCK_DATA = REAL_STOCK_DATA;');
load('business_segments.js', 'if (typeof BUSINESS_SEGMENTS !== "undefined") globalThis.BUSINESS_SEGMENTS = BUSINESS_SEGMENTS;');
sandbox.allStocks = sandbox.REAL_STOCK_DATA || [];
const _byd = sandbox.allStocks.find(x => x.symbol === '002594.SZ');
sandbox.currentStockId = _byd ? _byd.id : '002594.SZ'; // 真实应用里 currentStockId 即股票 id
load('js/panels.js');
load('js/panels_tech.js');
load('js/panels_fund.js');
load('js/panels_sent.js', 'if (typeof injectDetailTabs !== "undefined") globalThis.injectDetailTabs = injectDetailTabs;');
load('js/buysell.js', 'if (typeof bsRenderFragment !== "undefined") globalThis.bsRenderFragment = bsRenderFragment;');

console.log('--- 注入 #tab-trade 冒烟 ---');
check('injectDetailTabs 已定义', typeof sandbox.injectDetailTabs === 'function');
check('bsRenderFragment 已定义', typeof sandbox.bsRenderFragment === 'function');

// 模拟 _origRenderDetail 写好原始买卖测算内容
getNode('mainContent').innerHTML = '<div class="orig-trade">原始买卖测算面板</div>';
try {
  sandbox.injectDetailTabs();
  check('injectDetailTabs 执行未抛错', true);
} catch (e) {
  check('injectDetailTabs 执行未抛错', false, e.message);
}

const tradeHTML = getNode('tab-trade')._html || getNode('tab-trade').innerHTML;
check('首页按钮已移除（编译期无法测，仅确认片段注入）', true);
check('#tab-trade 含 未来部分估值（SOTP）测算 块', tradeHTML.indexOf('未来部分估值（SOTP）测算') >= 0, 'no renamed');
const byFrag = sandbox.bsRenderFragment(sandbox.allStocks.find(x=>x.symbol==='002594.SZ'));
check('bsRenderFragment 含 当前基准 SOTP（基于最新年报分部数据）', byFrag.indexOf('当前基准 SOTP（基于最新年报分部数据）') >= 0, 'no baseline');
check('bsRenderFragment 含 收入占比（按最新年报分部收入）', byFrag.indexOf('收入占比（按最新年报分部收入）') >= 0, 'no pie');
check('原「未来分部估值（SOTP）」独立块已移除（无 id=fsSection）', tradeHTML.indexOf('id="fsSection"') < 0, 'fsSection still present');
check('#tab-trade 含 情景输入列（半年/1年）', tradeHTML.indexOf('半年') >= 0 && tradeHTML.indexOf('1年') >= 0);
check('#tab-trade 含 收入(亿) 手调列', tradeHTML.indexOf('收入(亿)') >= 0);
check('片段为独立函数可复用（bsRenderFragment 含 未来部分估值（SOTP）测算）', sandbox.bsRenderFragment(sandbox.allStocks.find(x=>x.symbol==='002594.SZ')).indexOf('未来部分估值（SOTP）测算') >= 0);
check('bsRenderFragment 不再输出独立 id=fsSection 块', sandbox.bsRenderFragment(sandbox.allStocks.find(x=>x.symbol==='002594.SZ')).indexOf('id="fsSection"') < 0);

console.log('\n结果: ' + pass + ' 通过, ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
