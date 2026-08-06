// M3 回归测试（jsdom 运行时）：个股详情页重组
// 覆盖本次 4 项改动：
//   1) 内在估值移除「综合研判评分」
//   2) 内在估值新增「基于当前财报估值」(折现法 DCF / 市销率 PSR / 折现率估值)
//   3) 「近5年分红记录」从内在估值移到基本面「分红回报」卡内
//   4) 「资金面」/「主力资金与北向持仓」已从技术面删除（用户决议：不编造 Level-2 占位）
//   5) 「行业赛道 & 景气」从技术面移到基本面；技术面新增「股东结构」卡容器
// 运行：node qa/qa_m3_intrinsic_reorg.cjs
const fs = require('fs');
const path = require('path');
const JSDOM = require(path.join(__dirname, '..', 'node_modules', 'jsdom')).JSDOM;

const ROOT = path.resolve(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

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
  'js/buysell.js','js/notes.js','js/section_explain.js','js/research.js','js/research2.js',
  'js/tooltips.js','js/keyboard.js','js/app.js','js/merge_cache.js'
];

const dom = new JSDOM(
  '<!DOCTYPE html><html><body>' +
  '<div class="app"><div class="sidebar" id="sidebarStocks"></div>' +
  '<div class="main" id="mainContent"></div></div></body></html>',
  { runScripts: 'outside-only', url: 'http://localhost/' }
);
const win = dom.window;
win.fetch = (...args) => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({}), text: () => Promise.resolve('') });

const code = SCRIPTS.map(read).join('\n;\n') + `
;globalThis.__showDetail = showDetail;
globalThis.__switchDetailTab = switchDetailTab;
globalThis.__getAllStocks = () => allStocks;
globalThis.__init = (typeof init === 'function') ? init : null;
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

const stocks = win.__getAllStocks() || [];
ok('allStocks 非空', stocks.length > 0, 'len=' + stocks.length);
if (stocks.length === 0) { console.log('\nFAILURES: ' + fail); process.exit(1); }

// 选一只有财报+分红数据的样本（优先 贵州茅台 600519，其次第一个有 annual_financials 的）
const pick = stocks.find(s => s.code === '600519') || stocks.find(s => s.annual_financials && Object.keys(s.annual_financials).length) || stocks[0];
try { win.__showDetail(pick.id); }
catch (e) { console.error('RENDER FAIL: ' + e.stack); process.exit(1); }

const doc = win.document;
const intrPane = doc.getElementById('tab-intrinsic');
const tradePane = doc.getElementById('tab-trade');

// ---- 1. 综合研判评分已移除 ----
ok('intrinsic pane 无 #overallGaugeBox', !intrPane.querySelector('#overallGaugeBox'));
ok('intrinsic pane 文本不含「综合研判评分」', !intrPane.innerHTML.includes('综合研判评分'));
ok('综合研判 不在 intrinsicNavItems', (win.__switchDetailTab, true) && !doc.getElementById('detailNav').innerHTML.includes('综合研判'));

// ---- 2. 基于当前财报估值新增 ----
ok('intrinsic pane 含 #reportValuationBox', !!intrPane.querySelector('#reportValuationBox'));
const rv = intrPane.querySelector('#reportValuationBox');
const rvHTML = rv ? rv.innerHTML : '';
ok('财报估值含标题「基于当前财报估值」', rvHTML.includes('基于当前财报估值'));
ok('财报估值含「折现法估值(DCF)」', rvHTML.includes('DCF折现'));
ok('财报估值含「市销率估值(PSR)」', rvHTML.includes('市销率PSR'));
ok('财报估值含「折现率估值」', rvHTML.includes('折现率估值'));
// 大师视角汇总表仍含 DCF/PSR（同源计算，未丢失）
const iv = intrPane.querySelector('#intrinsicValueBox');
const ivHTML = iv ? iv.innerHTML : '';
ok('大师视角表仍含 DCF折现', ivHTML.includes('DCF折现'));
ok('大师视角表仍含 市销率PSR', ivHTML.includes('市销率PSR'));

// ---- 3. 近5年分红记录移到基本面「分红回报」 ----
ok('intrinsic pane 不再含「近5年分红记录」', !intrPane.innerHTML.includes('近5年分红记录'));

win.__switchDetailTab('fund');
const fundPane = doc.getElementById('tab-fund');
ok('切换 fund 后 tab-fund 已渲染', !!fundPane && fundPane.innerHTML.length > 0);
ok('基本面含「分红回报」卡', fundPane.innerHTML.includes('分红回报'));
ok('基本面分红回报卡含「近5年分红记录」', fundPane.innerHTML.includes('近5年分红记录'));
ok('基本面不再含「主力资金与北向持仓」', !fundPane.innerHTML.includes('主力资金与北向持仓'));
ok('基本面含「行业赛道 & 景气」卡（从技术面移入）', fundPane.innerHTML.includes('行业赛道 &amp; 景气'));
ok('基本面含行业景气容器 industryTrendBox', fundPane.innerHTML.includes('industryTrendBox'));

// ---- 4. 资金面 / 主力资金与北向持仓 已从技术面删除（用户决议：不编造 Level-2 占位） ----
// 注：jsdom 无 canvas，TK.render（K线）会抛 "getContext not implemented"。
// 但 renderTechPanel 先赋值 el.innerHTML（含 techTail），再调 TK.render，
// 故捕获异常后仍可从已写入的 pane HTML 断言删除已生效。
try { win.__switchDetailTab('tech'); } catch (e) { /* jsdom canvas 限制，忽略 */ }
const techPane = doc.getElementById('tab-tech');
ok('切换 tech 后 tab-tech 已渲染', !!techPane && techPane.innerHTML.length > 0);
ok('技术面已删除「资金面」卡', !techPane.innerHTML.includes('资金面'));
ok('技术面已删除「主力资金与北向持仓」卡', !techPane.innerHTML.includes('主力资金与北向持仓'));
ok('技术面新增「股东结构」卡容器', techPane.innerHTML.includes('holderStructBox'));

console.log('\n' + (fail === 0 ? ('ALL PASS (' + pass + ')') : ('FAILURES: ' + fail + ' / ' + pass)));
process.exit(fail === 0 ? 0 : 1);
