// M1 回归测试（jsdom 运行时）：新增「内在估值」聚合 Tab
// 目标：真实渲染个股详情页，确认 trade / intrinsic 两个静态 pane 正确分区，
//       框架估值盒子（六关/内在价值/SOTP/估值色带/数据可信度/财报估值）只进 intrinsic，
//       个人设置盒子（买卖设定/偏离度/买卖评估/触底概率）只进 trade。
// 运行：node qa/qa_m1_intrinsic_tab.cjs
const fs = require('fs');
const path = require('path');
const JSDOM = require(path.join(__dirname, '..', 'node_modules', 'jsdom')).JSDOM;

const ROOT = path.resolve(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

// 与 prototype.html 一致的脚本加载顺序
const SCRIPTS = [
  'real_data.js','extra_stocks.js','data_cache.js','business_segments.js',
  'policy_data.js','plan_data.js','us_policy_data.js','opinion_data.js',
  'heat_data.js','social_data.js','macro_data.js','buffett_data.js',
  'macro_growth_data.js','celebrity_data.js','management_speech_data.js',
  'industry_data.js','js/fundamental_live.js',
  'js/state.js','js/stocktags.js','js/data.js','js/sidebar.js','js/list.js',
  'js/detail.js','js/panels.js','js/panels_tech.js','js/panels_fund.js',
  'js/panels_sent.js','js/policy.js','js/us_policy.js',
  'js/macro.js','js/buffett.js','js/plan_diff.js','js/macro_growth.js',
  'js/celebrity.js','js/intrinsic.js','js/pe_history.js','js/sixgate.js','js/sotp.js',
  'js/buysell.js','js/notes.js','js/research.js','js/research2.js',
  'js/tooltips.js','js/keyboard.js','js/app.js','js/merge_cache.js'
];

const dom = new JSDOM(
  '<!DOCTYPE html><html><body>' +
  '<div class="app"><div class="sidebar" id="sidebarStocks"></div>' +
  '<div class="main" id="mainContent"></div></div></body></html>',
  { runScripts: 'outside-only', url: 'http://localhost/' }
);
const win = dom.window;
// jsdom 窗口默认无 fetch：详情渲染中六关叙事等会调 fetch，补一个成功桩（不触发真实网络）。
win.fetch = (...args) => Promise.resolve({
  ok: true, status: 200,
  json: () => Promise.resolve({}),
  text: () => Promise.resolve(''),
});

const code = SCRIPTS.map(read).join('\n;\n') + `
;globalThis.__showDetail = showDetail;
globalThis.__switchDetailTab = switchDetailTab;
globalThis.__DETAIL_TABS = DETAIL_TABS;
globalThis.__init = (typeof init === 'function') ? init : null;
globalThis.__getAllStocks = () => allStocks;
`;
try { win.eval(code); }
catch (e) { console.error('EVAL FAIL: ' + e.stack); process.exit(1); }

if (typeof win.__init === 'function') {
  try { win.__init(); } catch (e) { console.error('INIT FAIL: ' + e.stack); process.exit(1); }
}

let pass = 0, fail = 0;
const ok = (name, cond, extra) => {
  if (cond) { pass++; console.log('PASS ' + name); }
  else { fail++; console.log('FAIL ' + name + (extra ? '  >> ' + extra : '')); }
};

// ---- 1. 注册表 ----
const tabs = win.__DETAIL_TABS;
const keys = tabs.map(t => t.key);
ok('DETAIL_TABS 含 intrinsic', keys.includes('intrinsic'));
const intr = tabs.find(t => t.key === 'intrinsic');
ok('intrinsic 为静态面板（renderFn=null）', intr && intr.renderFn === null);
ok('Tab 顺序为 trade/intrinsic/tech/fund/sent',
   JSON.stringify(keys) === JSON.stringify(['trade','intrinsic','tech','fund','sent']));

// ---- 2. 数据就绪 ----
const stocks = (typeof win.__getAllStocks === 'function') ? (win.__getAllStocks() || []) : [];
ok('init 后 allStocks 非空', stocks.length > 0, 'len=' + stocks.length);
if (stocks.length === 0) { console.log('\nFAILURES: ' + fail); process.exit(1); }

// ---- 3. 渲染详情页 ----
const id = stocks[0].id;
try { win.__showDetail(id); }
catch (e) { console.error('RENDER FAIL: ' + e.stack); process.exit(1); }

const main = win.document.getElementById('mainContent');
const tradePane = win.document.getElementById('tab-trade');
const intrPane = win.document.getElementById('tab-intrinsic');
ok('mainContent 内存在 #tab-trade', !!tradePane);
ok('mainContent 内存在 #tab-intrinsic', !!intrPane);
if (!tradePane || !intrPane) { console.log('\nFAILURES: ' + fail); process.exit(1); }

const has = (pane, sel) => !!pane.querySelector(sel);
const TRADE_BOXES = ['#priceGrid','#deviationBox','#evaluationBox','#arrivalRatioBox'];
const INTR_BOXES = ['#dataStatusBox','#intrinsicValueBox','#reportValuationBox',
  '#masterValueBox','#peValuationBox','#sotpBox','#valuationRangeBox','#provenanceBox'];

TRADE_BOXES.forEach(b => ok('trade pane 含 ' + b, has(tradePane, b), tradePane.innerHTML.slice(0,80)));
INTR_BOXES.forEach(b => ok('intrinsic pane 含 ' + b, has(intrPane, b), intrPane.innerHTML.slice(0,80)));

// 反向断言：分区互斥
TRADE_BOXES.forEach(b => ok('intrinsic pane 不含 ' + b, !has(intrPane, b)));
INTR_BOXES.forEach(b => ok('trade pane 不含 ' + b, !has(tradePane, b)));

// ---- 4. 导航随 Tab 切换 ----
const nav = win.document.getElementById('detailNav');
const tradeNavCount = nav ? nav.querySelectorAll('a[data-target]').length : -1;
ok('trade 态导航为 4 项（个人设置）', tradeNavCount === 4, 'count=' + tradeNavCount);

win.__switchDetailTab('intrinsic');
const nav2 = win.document.getElementById('detailNav');
const intrNavCount = nav2 ? nav2.querySelectorAll('a[data-target]').length : -1;
ok('intrinsic 态导航为 8 项（数据状态/六关/综合内在价值/财报估值/PEG·PE走势/SOTP/估值色带/数据可信度）', intrNavCount === 8, 'count=' + intrNavCount);

console.log('\n' + (fail === 0 ? ('ALL PASS (' + pass + ')') : ('FAILURES: ' + fail + ' / ' + pass)));
process.exit(fail === 0 ? 0 : 1);
