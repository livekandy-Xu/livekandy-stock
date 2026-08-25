// 事件追踪面板回归测试（jsdom 运行时）
// 目标：验证个股详情页「事件追踪」Tab 的三栏结构（关键事件时间线 / 未来预告&待办 / 我的跟踪清单），
//       EVENT_DATA 数据接入，未来倒计时派生逻辑，以及 Notes 的 tracking 子类型 CRUD + 状态循环。
// 运行：node qa/qa_event_tracking.cjs
const fs = require('fs');
const path = require('path');
const JSDOM = require(path.join(__dirname, '..', 'node_modules', 'jsdom')).JSDOM;

const ROOT = path.resolve(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

// 与 prototype.html 一致的脚本加载顺序（notes.js → events_data.js → panels_event.js）
const SCRIPTS = [
  'real_data.js', 'extra_stocks.js', 'data_cache.js', 'business_segments.js',
  'policy_data.js', 'plan_data.js', 'us_policy_data.js', 'opinion_data.js',
  'heat_data.js', 'social_data.js', 'macro_data.js', 'buffett_data.js',
  'macro_growth_data.js', 'celebrity_data.js', 'management_speech_data.js',
  'industry_data.js', 'js/fundamental_live.js',
  'js/state.js', 'js/stocktags.js', 'js/data.js', 'js/sidebar.js', 'js/list.js',
  'js/detail.js', 'js/panels.js', 'js/panels_tech.js', 'js/panels_fund.js',
  'js/panels_sent.js', 'js/policy.js', 'js/us_policy.js',
  'js/macro.js', 'js/buffett.js', 'js/plan_diff.js', 'js/macro_growth.js',
  'js/celebrity.js', 'js/intrinsic.js', 'js/pe_history.js', 'js/sixgate.js', 'js/sotp.js',
  'js/buysell.js', 'js/notes.js', 'js/events_data.js', 'js/panels_event.js',
  'js/research.js', 'js/research2.js',
  'js/tooltips.js', 'js/keyboard.js', 'js/app.js', 'js/merge_cache.js'
];

const dom = new JSDOM(
  '<!DOCTYPE html><html><body>' +
  '<div class="app"><div class="sidebar" id="sidebarStocks"></div>' +
  '<div class="main" id="mainContent"></div></div></body></html>',
  { runScripts: 'outside-only', url: 'http://localhost/' }
);
const win = dom.window;
win.fetch = (...args) => Promise.resolve({
  ok: true, status: 200,
  json: () => Promise.resolve({}),
  text: () => Promise.resolve(''),
});

const code = SCRIPTS.map(read).join('\n;\n') + `
;globalThis.__showDetail = showDetail;
globalThis.__switchDetailTab = switchDetailTab;
globalThis.__DETAIL_TABS = DETAIL_TABS;
globalThis.__NOTE_TYPE_TRACKING = NOTE_TYPE_TRACKING;
globalThis.__init = (typeof init === 'function') ? init : null;
globalThis.__getAllStocks = () => allStocks;
globalThis.__getStockById = (id) => allStocks.find(s => s.id === id);
// EVENT_DATA 为 const，eval 中不会挂到 window 全局对象，需显式导出供断言
globalThis.__EVENT_DATA = (typeof EVENT_DATA !== 'undefined') ? EVENT_DATA : null;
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
ok('DETAIL_TABS 含 event', keys.includes('event'));
const evt = tabs.find(t => t.key === 'event');
ok('event 注册 renderFn=renderEventPanel', evt && evt.renderFn === win.renderEventPanel);

// ---- 2. 关键函数与常量存在 ----
ok('renderEventPanel 已定义', typeof win.renderEventPanel === 'function');
ok('NOTE_TYPE_TRACKING === tracking', win.__NOTE_TYPE_TRACKING === 'tracking');
ok('eventRenderTrack 已定义', typeof win.eventRenderTrack === 'function');
ok('eventRenderHistory 已定义', typeof win.eventRenderHistory === 'function');
ok('eventRenderFuture 已定义', typeof win.eventRenderFuture === 'function');
ok('evtIsFuture 已定义', typeof win.evtIsFuture === 'function');
ok('evtDaysLeft 已定义', typeof win.evtDaysLeft === 'function');
ok('evtConsume 已定义', typeof win.evtConsume === 'function');
ok('openTrackingEditor 已定义', typeof win.openTrackingEditor === 'function');
ok('trackEditorSave 已定义', typeof win.trackEditorSave === 'function');
ok('cycleTrackStatus 已定义', typeof win.cycleTrackStatus === 'function');

// ---- 3. EVENT_DATA 数据接入 ----
ok('EVENT_DATA 全局已定义', !!win.__EVENT_DATA);
ok('EVENT_DATA.bySymbol 为对象', win.__EVENT_DATA && typeof win.__EVENT_DATA.bySymbol === 'object');
const symCount = win.__EVENT_DATA ? Object.keys(win.__EVENT_DATA.bySymbol).length : 0;
ok('EVENT_DATA 覆盖多只股票', symCount > 10, 'symCount=' + symCount);

// ---- 4. 倒计时派生逻辑（不依赖 DOM） ----
const today = new Date();
const yFuture = (today.getFullYear() + 1) + '-01-01';
const yPast = '2000-01-01';
ok('evtDaysLeft 未来日期 > 0', win.evtDaysLeft(yFuture) > 0);
ok('evtDaysLeft 过去日期 < 0', win.evtDaysLeft(yPast) < 0);
ok('evtDaysLeft 非法输入返回 null', win.evtDaysLeft('') === null);
ok('evtIsFuture 真实未来日期=true', win.evtIsFuture({ date: yFuture, type: '除权', future: true }) === true);
ok('evtIsFuture 过去分红=false', win.evtIsFuture({ date: yPast, type: '分红送配', future: false }) === false);
ok('evtIsFuture 回购实施中=true', win.evtIsFuture({ date: yPast, type: '回购', future: true, extra: { inProgress: true, progress: '实施中' } }) === true);
ok('evtIsFuture 回购完成实施=false（防御误标）', win.evtIsFuture({ date: yPast, type: '回购', future: true, extra: { inProgress: true, progress: '完成实施' } }) === false);
ok('evtIsFuture 预告前瞻=true', win.evtIsFuture({ date: yPast, type: '预告', future: true }) === true);

// ---- 5. 数据就绪 ----
const stocks = win.__getAllStocks() || [];
ok('init 后 allStocks 非空', stocks.length > 0, 'len=' + stocks.length);
if (stocks.length === 0) { console.log('\nFAILURES: ' + fail); process.exit(1); }

// ---- 6. 渲染三栏事件追踪面板 ----
try { win.__showDetail(stocks[0].id); } catch (e) { console.error('RENDER FAIL: ' + e.stack); process.exit(1); }
try { win.__switchDetailTab('event'); } catch (e) { console.error('EVENT RENDER FAIL: ' + e.stack); process.exit(1); }

const evtPane = win.document.getElementById('tab-event');
ok('存在 #tab-event', !!evtPane);
if (evtPane) {
  const h = evtPane.innerHTML;
  ok('面板含标题「事件追踪」', h.includes('事件追踪'));
  ok('含分组「关键事件时间线」', h.includes('关键事件时间线'));
  ok('含分组「未来预告 & 待办」', h.includes('未来预告'));
  ok('含分组「我的跟踪清单」', h.includes('我的跟踪清单'));
  ok('含「新增跟踪项」按钮', h.includes('新增跟踪项'));
  ok('三栏 nav 锚点 (event-history/event-future/event-track)',
    h.includes('event-history') && h.includes('event-future') && h.includes('event-track'));
}

// 历史时间线渲染（首个股票应有历史事件；若无则空态，不断言非空）
const histBox = win.document.getElementById('eventHistoryList');
ok('存在 #eventHistoryList 容器', !!histBox);
if (histBox) {
  const histRows = histBox.querySelectorAll('.event-row').length;
  const histEmpty = histBox.innerHTML.includes('note-empty');
  ok('历史时间线渲染（有事件行或空态）', histRows > 0 || histEmpty, 'rows=' + histRows);
}

// 未来预告：找一只确有未来事件的股票渲染，并验证倒计时卡
let futureSym = null;
for (const s of stocks) {
  const evs = win.evtConsume(s.symbol);
  if (evs.some(e => win.evtIsFuture(e))) { futureSym = s; break; }
}
ok('存在含未来事件的股票', !!futureSym, futureSym ? futureSym.symbol : 'none');
if (futureSym) {
  win.__showDetail(futureSym.id);
  win.__switchDetailTab('event');
  const futBox = win.document.getElementById('eventFutureList');
  const cntEl = win.document.getElementById('eventFutureCount');
  ok('存在 #eventFutureList 容器', !!futBox);
  ok('未来事件计数 > 0', cntEl && parseInt(cntEl.textContent, 10) > 0,
    cntEl ? 'count=' + cntEl.textContent : 'no count el');
  const cards = futBox ? futBox.querySelectorAll('.fut-card').length : 0;
  ok('未来卡渲染（.fut-card）', cards > 0, 'cards=' + cards);
  const hasCountdown = futBox ? futBox.querySelectorAll('.fut-countdown').length : 0;
  ok('未来卡含倒计时 chip（.fut-countdown）', hasCountdown > 0, 'countdowns=' + hasCountdown);
}

// ---- 7. Notes tracking 子类型：标签 / 卡片渲染 ----
ok("noteTypeLabel(tracking)='🎯 跟踪清单'", win.noteTypeLabel({ type: 'tracking' }) === '🎯 跟踪清单');
const tHtml = win.noteCardHTML({
  type: 'tracking', id: 't1', content: '海外业务下季度能否保持≥5%增长',
  target: '≥5%', dueQuarter: '2026Q3', source: '2026Q1 财报', status: '待验证', updatedAt: Date.now()
});
ok('noteCardHTML(tracking) 含「跟踪清单」徽标', tHtml.includes('跟踪清单'));
ok('noteCardHTML(tracking) 含目标值', tHtml.includes('≥5%'));
ok('noteCardHTML(tracking) 含到期季度', tHtml.includes('2026Q3'));
ok('noteCardHTML(tracking) 含状态切换入口', tHtml.includes('cycleTrackStatus'));
ok('noteCardHTML(tracking) 含编辑入口', tHtml.includes('openTrackingEditor'));

// ---- 8. 存储相关：写入 / 渲染 / 状态循环（依赖 localStorage） ----
let storageOk = true;
try { win.eval("localStorage.setItem('stockinsight_notes', '[]');");
  win.eval("(typeof rebuildNotesFromStorage==='function') && rebuildNotesFromStorage();"); }
catch (e) { storageOk = false; }

if (storageOk) {
  const sym = stocks[0].symbol;
  win.eval("(function(){ createNote({ id:'evtX', type:'tracking', symbol:'" + sym +
    "', stockName:'" + (stocks[0].name || sym) + "', content:'测试命题', target:'≥5%', " +
    "dueQuarter:'2026Q3', source:'src', status:'待验证', createdAt:Date.now(), updatedAt:Date.now() }); })();");
  win.eval("eventRenderTrack('" + sym + "')");
  const tl = win.document.getElementById('eventTrackList');
  ok('跟踪清单渲染含写入的命题', tl && tl.innerHTML.includes('测试命题'));
  win.eval("cycleTrackStatus('evtX')");
  const s1 = win.eval("(loadNotes().find(n=>n.id==='evtX')||{}).status");
  ok('cycleTrackStatus 待验证→达成', s1 === '达成', 'status=' + s1);
  win.eval("cycleTrackStatus('evtX')");
  const s2 = win.eval("(loadNotes().find(n=>n.id==='evtX')||{}).status");
  ok('cycleTrackStatus 达成→未达成', s2 === '未达成', 'status=' + s2);
  try { win.showNotes(); } catch (e) { console.error('SHOWNOTES FAIL: ' + e.stack); }
  win.eval("currentNotesFilter='tracking'; renderNotesList();");
  const nl = win.document.getElementById('notesList');
  ok('集中页 tracking 筛选命中命题', nl && nl.innerHTML.includes('测试命题'));
} else {
  console.log('SKIP 存储相关断言（jsdom localStorage 不可用）');
}

console.log('\n' + (fail === 0 ? ('ALL PASS (' + pass + ')') : ('FAILURES: ' + fail + ' / ' + pass)));
process.exit(fail === 0 ? 0 : 1);
