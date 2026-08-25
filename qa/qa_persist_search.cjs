// 数据持久化 + 自选股搜索栏 回归测试（jsdom 运行时）
// 目标：
//   A) 持久化根因修复：boot 拉取服务端状态时，本地存在更新的未落盘改动应保留本地（不被陈旧快照冲掉）。
//      - setupServerSync 在每次应用键写入时推进本地水印 stockinsight_local_savedat
//      - shouldKeepLocalState(serverSavedAt) 据此判定是否保留本地
//      - pullUserStateFromServer 在水印更新时不再 applyAllState 覆盖
//   B) 首页侧边栏状态相关：
//      - 列表视图(currentStockId 为空)：顶部为自选股搜索栏(sidebarWatchSearch)，无"返回列表"按钮
//      - 详情视图(currentStockId 非空)：顶部为"返回列表"按钮，无搜索栏
//      - onSidebarWatchSearch 支持中文名/代码/ symbol 联想，联想项可直达详情 / 代码可加自选
// 运行：node qa/qa_persist_search.cjs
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
  'js/panels_sent.js', 'js/policy.js', 'js/us_policy.js',
  'js/macro.js', 'js/buffett.js', 'js/observe.js', 'js/plan_diff.js', 'js/macro_growth.js',
  'js/celebrity.js', 'js/intrinsic.js', 'js/pe_history.js', 'js/sixgate.js', 'js/sotp.js',
  'js/buysell.js', 'js/notes.js', 'js/research.js', 'js/research2.js',
  'js/tooltips.js', 'js/keyboard.js', 'js/app.js', 'js/merge_cache.js'
];

const dom = new JSDOM(
  '<!DOCTYPE html><html><body>' +
  '<div class="app"><div class="sidebar" id="sidebarStocks"></div>' +
  '<div class="main" id="mainContent"></div></div></body></html>',
  { runScripts: 'outside-only', url: 'http://localhost/' }
);
const win = dom.window;
// 默认 fetch mock：返回空 state（不触发 applyAllState）
win.fetch = (...args) => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({}) });

const code = SCRIPTS.map(read).join('\n;\n') + `
;globalThis.__init = (typeof init === 'function') ? init : null;
globalThis.__renderSidebar = renderSidebar;
globalThis.__onSidebarWatchSearch = onSidebarWatchSearch;
globalThis.__onSidebarWatchSearchKey = onSidebarWatchSearchKey;
globalThis.__sidebarGotoStock = sidebarGotoStock;
globalThis.__sidebarAddByQuery = sidebarAddByQuery;
globalThis.__shouldKeepLocalState = shouldKeepLocalState;
globalThis.__bumpLocalWatermark = bumpLocalWatermark;
globalThis.__setupServerSync = setupServerSync;
globalThis.__pullUserStateFromServer = pullUserStateFromServer;
globalThis.__allStocks = allStocks;
globalThis.__setCurrentStock = (id) => { currentStockId = id; };
globalThis.__getLocalWatermark = () => window.__localSavedAtWatermark;
globalThis.__setLocalWatermark = (v) => { window.__localSavedAtWatermark = v; };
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

// ============ A) 持久化：最后写入者胜 ============
(async function () {
  // A1) shouldKeepLocalState 决策矩阵
  win.__setLocalWatermark(0);
  ok('A1a 双方为空→采用服务端(不保留本地)', win.__shouldKeepLocalState(0) === false);
  win.__setLocalWatermark(1000);
  ok('A1c 本地更新(1000) > 服务端(500)→保留本地', win.__shouldKeepLocalState(500) === true);
  win.__setLocalWatermark(500);
  ok('A1d 本地(500) < 服务端(1000)→采用服务端', win.__shouldKeepLocalState(1000) === false);
  win.__setLocalWatermark(1000);
  ok('A1e 本地(1000) > 服务端(0/无)→保留本地', win.__shouldKeepLocalState(0) === true);

  // A2) bumpLocalWatermark：推进本地水印并落 localStorage（setupServerSync 在应用键写入时调用）
  win.__setLocalWatermark(0);
  win.localStorage.setItem('stockinsight_local_savedat', '0');
  win.__bumpLocalWatermark();
  const after = win.__getLocalWatermark();
  ok('A2a bumpLocalWatermark 推进水印(非零时间戳)', typeof after === 'number' && after > 0, 'after=' + after);
  ok('A2b 水印已落 localStorage(stockinsight_local_savedat)', Number(win.localStorage.getItem('stockinsight_local_savedat') || 0) === after);

  // A3) pullUserStateFromServer：本地更新时不覆盖本地 watchlist
  // 本地放一个"未保存"的 watchlist（含新增股 Z.SH）
  const localWL = JSON.stringify([{ symbol: 'Z.SH', name: '本地新增股', market: 'A', code: 'Z', currency: '¥', is_custom: true }]);
  win.localStorage.setItem('stockinsight_watchlist', localWL);
  win.__setLocalWatermark(Date.now());           // 本地有更新的未落盘改动
  const serverWL = JSON.stringify([{ symbol: 'OLD.SH', name: '服务端旧股', market: 'A', code: 'OLD', currency: '¥', is_custom: true }]);
  // 让 fetch 返回服务端"陈旧"状态(savedAt 更早)
  win.fetch = () => Promise.resolve({
    ok: true, status: 200,
    json: () => Promise.resolve({ ok: true, data: { state: { stockinsight_watchlist: serverWL }, savedAt: 12345 } })
  });
  await new Promise(function (res) {
    win.__pullUserStateFromServer(function () { res(); });
  });
  const afterPull = win.localStorage.getItem('stockinsight_watchlist');
  ok('A3 本地新增股 Z.SH 在 pull 后仍保留(未被陈旧服务端覆盖)', afterPull.indexOf('Z.SH') >= 0 && afterPull.indexOf('OLD.SH') < 0, 'afterPull=' + afterPull);

  // A4) pullUserStateFromServer：服务端更新时采用服务端
  win.__setLocalWatermark(100);                  // 本地水印更早
  win.fetch = () => Promise.resolve({
    ok: true, status: 200,
    json: () => Promise.resolve({ ok: true, data: { state: { stockinsight_watchlist: serverWL }, savedAt: 999999 } })
  });
  await new Promise(function (res) {
    win.__pullUserStateFromServer(function () { res(); });
  });
  const afterPull2 = win.localStorage.getItem('stockinsight_watchlist');
  ok('A4 服务端更新(999999)时采用服务端 OLD.SH', afterPull2.indexOf('OLD.SH') >= 0 && afterPull2.indexOf('Z.SH') < 0, 'afterPull2=' + afterPull2);

  // ============ B) 侧边栏状态相关搜索栏 ============
  // B1) 列表视图(currentStockId 空) → 搜索栏，无"返回列表"
  win.__setCurrentStock(null);
  win.__renderSidebar();
  const listHtml = win.document.getElementById('sidebarStocks').innerHTML;
  ok('B1a 列表视图含搜索栏 sidebarWatchSearch', listHtml.indexOf('sidebarWatchSearch') >= 0);
  ok('B1b 列表视图无"返回列表"按钮', listHtml.indexOf('返回列表') < 0);

  // B2) 详情视图(currentStockId 非空) → "返回列表"，无搜索栏
  const sampleId = (win.__allStocks && win.__allStocks[0] && win.__allStocks[0].id) || 'custom_002594.SZ';
  win.__setCurrentStock(sampleId);
  win.__renderSidebar();
  const detailHtml = win.document.getElementById('sidebarStocks').innerHTML;
  ok('B2a 详情视图含"返回列表"按钮', detailHtml.indexOf('返回列表') >= 0);
  ok('B2b 详情视图无搜索栏', detailHtml.indexOf('sidebarWatchSearch') < 0);

  // B3) onSidebarWatchSearch 中文名联想
  win.__setCurrentStock(null);
  win.__renderSidebar();
  // 找一个真实中文名（如 比亚迪 / 贵州茅台 / 小米）
  const nameToTry = (win.__allStocks || []).map(function (s) { return s.name || ''; })
    .filter(function (n) { return n.length >= 2; })[0] || '比亚迪';
  win.__onSidebarWatchSearch(nameToTry);
  const box = win.document.getElementById('sidebarWatchSuggest');
  ok('B3a 中文搜索弹出联想下拉', box && box.style.display === 'block', 'name=' + nameToTry);
  ok('B3b 联想项含匹配股票名', box && box.innerHTML.indexOf(nameToTry) >= 0);
  ok('B3c 联想项带 data-goto(可直达详情)', box && box.innerHTML.indexOf('data-goto=') >= 0);

  // B4) onSidebarWatchSearch 代码联想（取一个真实 symbol 的数字部分）
  const symStock = (win.__allStocks || []).find(function (s) { return s && s.symbol && /\.(SH|SZ|HK)$/i.test(s.symbol); });
  if (symStock) {
    const codePart = symStock.symbol.replace(/\.(SH|SZ|HK)$/i, '');
    win.__onSidebarWatchSearch(codePart);
    const box2 = win.document.getElementById('sidebarWatchSuggest');
    ok('B4 代码搜索(' + codePart + ')弹出联想且命中', box2 && box2.style.display === 'block' && box2.innerHTML.indexOf(symStock.symbol) >= 0, 'sym=' + symStock.symbol);
  } else {
    ok('B4 代码搜索(无样本跳过)', true);
  }

  // B5) 疑似代码且不在自选股 → 提供"添加自选股"
  win.__onSidebarWatchSearch('999999');
  const box3 = win.document.getElementById('sidebarWatchSuggest');
  ok('B5 疑似代码不在自选→提示"添加自选股"', box3 && box3.style.display === 'block' && box3.innerHTML.indexOf('添加自选股') >= 0 && box3.innerHTML.indexOf('data-add=') >= 0);

  // B6) 空查询收起
  win.__onSidebarWatchSearch('');
  const box4 = win.document.getElementById('sidebarWatchSuggest');
  ok('B6 空查询收起联想', box4 && box4.style.display === 'none');

  console.log('\n==== 持久化 + 搜索栏 QA 结果: ' + pass + ' 通过 / ' + fail + ' 失败 ====');
  process.exit(fail ? 1 : 0);
})();
