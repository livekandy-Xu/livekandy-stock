// 股票标签管理回归测试（jsdom 运行时）
// 目标：
//   1) 单只标签增删：addStockTag / getStockDirectTags / removeStockTag
//   2) 整体标签管理：renameStockTagEverywhere（统一改名，所有股票同步）/ deleteStockTagEverywhere（统一删除）
//   3) countStocksWithTag 计数正确
//   4) openTagManager 弹窗渲染含「改名 / 删除」按钮与标签行
//   5) 入口接线：详情页 header 含 🏷 按钮、sidebar 含 openTagManager 入口与标签显示
// 运行：node qa/qa_stock_tags.cjs
const fs = require('fs');
const path = require('path');
const JSDOM = require(path.join(__dirname, '..', 'node_modules', 'jsdom')).JSDOM;

const ROOT = path.resolve(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

const SCRIPTS = [
  'real_data.js', 'extra_stocks.js', 'data_cache.js', 'business_segments.js',
  'policy_data.js', 'plan_data.js', 'us_policy_data.js', 'opinion_data.js',
  'heat_data.js', 'social_data.js', 'macro_data.js', 'buffett_data.js',
  'buffett_us_data.js', 'observe_data.js', 'macro_growth_data.js', 'celebrity_data.js', 'management_speech_data.js',
  'industry_data.js', 'js/fundamental_live.js',
  'js/state.js', 'js/stocktags.js', 'js/data.js', 'js/sidebar.js', 'js/list.js',
  'js/detail.js', 'js/panels.js', 'js/panels_tech.js', 'js/panels_fund.js',
  'js/panels_sent.js', 'js/techkline.js', 'js/policy.js', 'js/us_policy.js',
  'js/macro.js', 'js/buffett.js', 'js/observe.js', 'js/plan_diff.js', 'js/macro_growth.js',
  'js/celebrity.js', 'js/intrinsic.js', 'js/pe_history.js', 'js/sixgate.js', 'js/sotp.js',
  'js/buysell.js', 'js/notes.js', 'js/research.js', 'js/research2.js',
  'js/tooltips.js', 'js/keyboard.js', 'js/app.js', 'js/merge_cache.js'
];

const dom = new JSDOM(
  '<!DOCTYPE html><html><body>' +
  '<div class="app"><div class="sidebar" id="sidebarStocks"></div>' +
  '<div class="main" id="mainContent"></div>' +
  '<div id="macro-category-root"></div></div></body></html>',
  { runScripts: 'outside-only', url: 'http://localhost/' }
);
const win = dom.window;
win.fetch = (...args) => Promise.resolve({
  ok: true, status: 200,
  json: () => Promise.resolve({}),
  text: () => Promise.resolve(''),
});

const code = SCRIPTS.map(read).join('\n;\n') + `
;globalThis.__openTagManager = openTagManager;
globalThis.__closeTagManager = closeTagManager;
globalThis.__renameStockTagEverywhere = renameStockTagEverywhere;
globalThis.__deleteStockTagEverywhere = deleteStockTagEverywhere;
globalThis.__getAllStockTags = getAllStockTags;
globalThis.__getStockDirectTags = getStockDirectTags;
globalThis.__addStockTag = addStockTag;
globalThis.__removeStockTag = removeStockTag;
globalThis.__countStocksWithTag = countStocksWithTag;
globalThis.__loadStockTagsMap = loadStockTagsMap;
globalThis.__openStockTagEditor = openStockTagEditor;
globalThis.__closeStockTagEditor = closeStockTagEditor;
globalThis.__tmAddNew = tmAddNew;
globalThis.__addStockTagVocab = addStockTagVocab;
globalThis.__getStockTagVocab = getStockTagVocab;
// 桥接 let/const 顶层变量（不挂 globalThis）—— 用 getter 始终返回最新引用
Object.defineProperty(globalThis, '__allStocks', { get: function () { return (typeof allStocks !== 'undefined') ? allStocks : []; }, configurable: true });
Object.defineProperty(globalThis, '__REAL_STOCK_DATA', { get: function () { return (typeof REAL_STOCK_DATA !== 'undefined') ? REAL_STOCK_DATA : null; }, configurable: true });
Object.defineProperty(globalThis, '__init', { get: function () { return (typeof init === 'function') ? init : null; }, configurable: true });
Object.defineProperty(globalThis, '__renderSidebar', { get: function () { return (typeof renderSidebar === 'function') ? renderSidebar : null; }, configurable: true });
`;
win.eval(code);
const { document } = win;

let pass = 0, fail = 0;
const fails = [];
function ok(name, cond) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; fails.push(name); console.log('  ✗ ' + name); }
}

// 1) 单只标签增删
win.__addStockTag('T1.SZ', '核心仓');
ok('单只加标签后 getStockDirectTags 含「核心仓」', win.__getStockDirectTags('T1.SZ').indexOf('核心仓') >= 0);
win.__removeStockTag('T1.SZ', '核心仓');
ok('单只移除后不含「核心仓」', win.__getStockDirectTags('T1.SZ').indexOf('核心仓') < 0);

// 2) 整体改名（统一改名，所有股票同步）
win.__addStockTag('A.SZ', '旧标签X');
win.__addStockTag('B.SZ', '旧标签X');
const before = win.__getAllStockTags();
ok('改名前含「旧标签X」', before.indexOf('旧标签X') >= 0);
win.__renameStockTagEverywhere('旧标签X', '新标签Y');
const after = win.__getAllStockTags();
ok('改名后含「新标签Y」', after.indexOf('新标签Y') >= 0);
ok('改名后不含「旧标签X」', after.indexOf('旧标签X') < 0);
ok('A.SZ 同步更新为新名', win.__getStockDirectTags('A.SZ').indexOf('新标签Y') >= 0);
ok('B.SZ 同步更新为新名', win.__getStockDirectTags('B.SZ').indexOf('新标签Y') >= 0);
ok('countStocksWithTag(新标签Y) == 2', win.__countStocksWithTag('新标签Y') === 2);
ok('底存储所有股票同步（A/B 均无旧名）',
  win.__getStockDirectTags('A.SZ').indexOf('旧标签X') < 0 &&
  win.__getStockDirectTags('B.SZ').indexOf('旧标签X') < 0);

// 3) 整体删除（统一删除）
win.__deleteStockTagEverywhere('新标签Y');
const afterDel = win.__getAllStockTags();
ok('删除后不含「新标签Y」', afterDel.indexOf('新标签Y') < 0);
ok('A.SZ 已移除该标签', win.__getStockDirectTags('A.SZ').indexOf('新标签Y') < 0);
ok('B.SZ 已移除该标签', win.__getStockDirectTags('B.SZ').indexOf('新标签Y') < 0);

// 4) 整体标签管理弹窗渲染
win.__addStockTag('M.SZ', '管理标签Z');
win.__openTagManager();
const ov = document.querySelector('.tag-manager-overlay');
ok('openTagManager 渲染弹窗(.tag-manager-overlay)', !!ov);
ok('弹窗含「改名」按钮', ov && ov.innerHTML.indexOf('改名') >= 0);
ok('弹窗含「删除」按钮', ov && ov.innerHTML.indexOf('删除') >= 0);
ok('弹窗含标签行「管理标签Z」', ov && ov.innerHTML.indexOf('管理标签Z') >= 0);
ok('弹窗含「含 N 只」计数', ov && /含\s*\d+\s*只/.test(ov.innerHTML));
const tmClose = document.querySelector('.tm-close');
if (tmClose) tmClose.click();
win.__closeTagManager();
ok('关闭后弹窗移除', !document.querySelector('.tag-manager-overlay'));

// 4.5) 新增系统标签入口（标签管理内的「+ 添加新标签」）
win.__openTagManager();
const ovAdd = document.querySelector('.tag-manager-overlay');
ok('弹窗含「+ 添加新标签」按钮', ovAdd && ovAdd.innerHTML.indexOf('添加新标签') >= 0);
const tmInput = ovAdd && ovAdd.querySelector('#tmNewTagInput');
ok('新增标签输入框 #tmNewTagInput 存在', !!tmInput);
if (tmInput) tmInput.value = '系统标签N';
win.__tmAddNew();
const afterAdd = win.__getAllStockTags();
ok('添加后 getAllStockTags 含「系统标签N」', afterAdd.indexOf('系统标签N') >= 0);
const ovAfter = document.querySelector('.tag-manager-overlay');
ok('添加后弹窗重建并含「系统标签N」行', ovAfter && ovAfter.innerHTML.indexOf('系统标签N') >= 0);
win.__closeTagManager();

// 4.6) 系统词库标签的改名 / 删除 全局生效
win.__addStockTagVocab('VOCAB1');
win.__renameStockTagEverywhere('VOCAB1', 'VOCAB2');
ok('词库标签改名：含 VOCAB2', win.__getAllStockTags().indexOf('VOCAB2') >= 0);
ok('词库标签改名：不含 VOCAB1', win.__getAllStockTags().indexOf('VOCAB1') < 0);
ok('词库底层含 VOCAB2', win.__getStockTagVocab().indexOf('VOCAB2') >= 0);
win.__deleteStockTagEverywhere('VOCAB2');
ok('词库标签删除：不含 VOCAB2', win.__getAllStockTags().indexOf('VOCAB2') < 0);

// 5) 入口接线（文件源码断言）
const detailSrc = read('js/detail.js');
ok('详情页 header 含 🏷 标签按钮(openStockTagEditor)', detailSrc.indexOf("openStockTagEditor('${s.symbol}')") >= 0);
ok('详情页含 renderDetailTags 标签显示函数', detailSrc.indexOf('function renderDetailTags(') >= 0);
const sidebarSrc = read('js/sidebar.js');
ok('sidebar 含「返回列表」入口(goToListFromSidebar)', sidebarSrc.indexOf('goToListFromSidebar()') >= 0);
ok('sidebar 已替换标签管理入口(无 sidebar-tag-manage)', sidebarSrc.indexOf('sidebar-tag-manage') < 0);
ok('sidebar 已不再渲染个股标签 chip(无 getTagsForStock 行内调用)', sidebarSrc.indexOf('const stTags = getTagsForStock(s.symbol)') < 0 && sidebarSrc.indexOf('${tagHtml}') < 0);
ok('sidebar 保留 🏷 标签管理入口(仍调 openStockTagEditor)', sidebarSrc.indexOf('openStockTagEditor(') >= 0);
const listSrc = read('js/list.js');
ok('股票列表头部含整体「标签管理」入口(openTagManager)', listSrc.indexOf('openTagManager()') >= 0 && listSrc.indexOf('标签管理') >= 0);
const detailSrc2 = read('js/detail.js');
ok('详情页已删除「返回列表」按钮(无 back-btn onclick return-to-list)', detailSrc2.indexOf("currentStockId=null;renderSidebar();renderStockList();") < 0);

// 6) 单只编辑器可唤起且含添加/移除
win.__openStockTagEditor('M.SZ');
const sed = document.querySelector('.stock-tag-overlay');
ok('openStockTagEditor 唤起单只编辑器弹窗', !!sed);
ok('单只编辑器含输入框(添加标签)', sed && sed.innerHTML.indexOf('stockTagInput') >= 0);
const sedClose = document.querySelector('.stock-tag-close');
if (sedClose) sedClose.click();
win.__closeStockTagEditor();
ok('单只编辑器可关闭', !document.querySelector('.stock-tag-overlay'));

// 7) 运行时验证：renderSidebar 渲染后 HTML 不含个股标签 chip
//    至少为一只股票打 1 个标签，渲染后断言 .sidebar-tag 元素 0 个
// init() 把 REAL_STOCK_DATA merge 进 allStocks（用桥接 getter 取最新引用）
try { if (win.__init) win.__init(); } catch (e) { /* localStorage 在 jsdom 下不可用,部分功能可能跳过,不影响本断言 */ }
win.__addStockTag('002594', '行业龙头');
win.__addStockTag('002594', '重点关注');
win.__addStockTag('09988', '海外拓展');
// 触发 sidebar 渲染
try { if (win.__renderSidebar) win.__renderSidebar(); } catch (e) {}
const sbEl = document.getElementById('sidebarStocks');
const sbHtml = sbEl ? sbEl.innerHTML : '';
ok('sidebar 渲染含「← 返回列表」按钮', sbHtml.indexOf('sidebar-back-btn') >= 0 && sbHtml.indexOf('← 返回列表') >= 0);
ok('sidebar 渲染不含 .sidebar-tag 个股标签 chip', (sbHtml.match(/class="sidebar-tag"/g) || []).length === 0);
ok('sidebar 渲染不含 .sidebar-tags 容器', (sbHtml.match(/class="sidebar-tags"/g) || []).length === 0);
ok('sidebar 仍保留 🏷 标签管理入口(.sidebar-tag-add)', (sbHtml.match(/class="sidebar-tag-add"/g) || []).length >= 1);
ok('sidebar-back-btn 含 goToListFromSidebar onclick', sbHtml.indexOf('goToListFromSidebar()') >= 0);
// 清理测试标签
win.__removeStockTag('002594', '行业龙头');
win.__removeStockTag('002594', '重点关注');
win.__removeStockTag('09988', '海外拓展');

// 8) CSS 验证：.sidebar 自身 sticky + .sidebar-back-btn sticky top:0
const cssText = read('app-theme.css');
ok('CSS: .sidebar 容器 position:sticky (主内容滚动时整侧栏钉住)', /^\.sidebar\s*\{[\s\S]*?position\s*:\s*sticky/m.test(cssText));
ok('CSS: .sidebar 含 max-height:100vh + overflow-y:auto (内部列表独立滚动)', /\.sidebar\s*\{[\s\S]*?max-height\s*:\s*100vh[\s\S]*?overflow-y\s*:\s*auto/.test(cssText));
ok('CSS: .sidebar-back-btn position:sticky + top:0 (按钮固定在侧栏顶部)', /\.sidebar-back-btn\s*\{[\s\S]*?position\s*:\s*sticky[\s\S]*?top\s*:\s*0/.test(cssText));

console.log('\n==== QA 股票标签：' + pass + ' 通过, ' + fail + ' 失败 ====');
if (fail) { console.log('失败项：' + fails.join(' | ')); process.exit(1); }
