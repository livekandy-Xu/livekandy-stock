// 观察指标回归测试（jsdom 运行时）：宏观 Tab 改名/新增 + 巴菲特移入 + 创新红利比
// 目标：
//   1) 宏观外壳：原「全球指标」→「美国宏观」；新增「观察指标」Tab；两个 Tab 带 data-cat（高亮切换修正）
//   2) 「中国宏观」不再含巴菲特指数卡片
//   3) renderObserve（observe Tab）含「巴菲特指数」+「创新红利比」两张卡
//   4) 巴菲特卡：含当前实时点（88.5%）+ buffett-dot-cur 标记
//   5) 创新红利比：当前比值≈0.604、0.3/0.7 锚点、近1年 SVG 走势
//   6) 离线数据完整性：OBSERVE_DATA.history.count==243、current.ratio 在合理区间
// 运行：node qa/qa_observe.cjs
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
;globalThis.__renderMacroShell = renderMacroShell;
globalThis.__renderChinaMacro = renderChinaMacro;
globalThis.__renderObserve = renderObserve;
globalThis.__renderMacroCategory = renderMacroCategory;
globalThis.__renderInnovationDividendCard = renderInnovationDividendCard;
globalThis.__renderInnovationRatioChart = renderInnovationRatioChart;
globalThis.__invGetSeries = invGetSeries;
globalThis.__invResample = invResample;
globalThis.__invSwitchPeriod = invSwitchPeriod;
globalThis.__renderBuffettIndicatorCard = renderBuffettIndicatorCard;
globalThis.__renderBuffettCard = renderBuffettCard;
globalThis.__setMacroCat = (c) => { macroCat = c; };
globalThis.__OBSERVE_DATA = OBSERVE_DATA;
globalThis.__BUFFETT_DATA = BUFFETT_DATA;
globalThis.__BUFFETT_US_DATA = BUFFETT_US_DATA;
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

// ---- 1) 宏观外壳：改名 + 新增 Tab + data-cat ----
const shell = win.__renderMacroShell();
ok('外壳含「美国宏观」(原全球指标改名)', shell.indexOf('美国宏观') >= 0);
ok('外壳不再显示「全球指标」旧名', shell.indexOf('全球指标') < 0);
ok('外壳含「观察指标」Tab', shell.indexOf('观察指标') >= 0);
ok('观察指标 Tab 带 data-cat="observe"', shell.indexOf('data-cat="observe"') >= 0);
ok('美国宏观 Tab 带 data-cat="global"', shell.indexOf('data-cat="global"') >= 0);

// ---- 2) 中国宏观不含巴菲特 ----
const china = win.__renderChinaMacro();
ok('中国宏观不含巴菲特指数卡', china.indexOf('巴菲特指数') < 0);

// ---- 3) observe Tab 含两张巴菲特卡 + 创新红利比 ----
const observe = win.__renderObserve();
ok('观察指标含「巴菲特指数」卡(A股)', observe.indexOf('巴菲特指数') >= 0);
ok('观察指标含「巴菲特指数」美股卡(Wilshire)', observe.indexOf('Wilshire') >= 0 || observe.indexOf('美股') >= 0);
ok('观察指标同时含 A股与美股两张巴菲特卡', (observe.indexOf('A股') >= 0) && (observe.indexOf('美股') >= 0));
ok('观察指标含「创新红利比」卡', observe.indexOf('创新红利比') >= 0);

// ---- 4) 巴菲特卡（A股默认）含当前实时点 ----
const buffett = win.__renderBuffettIndicatorCard();
ok('巴菲特卡含当前读数 88.5%', buffett.indexOf('88.5') >= 0);
ok('巴菲特卡含当前实时点标记 buffett-dot-cur', buffett.indexOf('buffett-dot-cur') >= 0);
ok('巴菲特卡含「当前」标注', buffett.indexOf('当前 ') >= 0 || buffett.indexOf('实时') >= 0);

// ---- 4b) 巴菲特卡（美股）渲染正确 ----
const buffettUs = win.__renderBuffettCard(win.__BUFFETT_US_DATA);
ok('美股巴菲特卡含 Wilshire 口径', buffettUs.indexOf('Wilshire') >= 0);
ok('美股巴菲特卡含美股总市值单位(万亿美元)', buffettUs.indexOf('万亿美元') >= 0);
ok('美股巴菲特卡含末值 198%(2025)', buffettUs.indexOf('198.0') >= 0 || buffettUs.indexOf('198%') >= 0);
ok('美股巴菲特卡用区域带色带(buffett-zone-bubble)', buffettUs.indexOf('buffett-zone-bubble') >= 0);
ok('A股巴菲特图含悬停数据 data-pts', buffett.indexOf('data-pts=') >= 0);
ok('美股巴菲特图含悬停数据 data-pts', buffettUs.indexOf('data-pts=') >= 0);

// ---- 4c) 美股巴菲特卡「当前读数」方案 B：2025 年度快照 · 非实时 ----
ok('美股 current 字段存在且标记 non-realtime', win.__BUFFETT_US_DATA.current && win.__BUFFETT_US_DATA.current.realtime === false);
ok('美股 current.ratio 取自 2025 真实年度值(198)', win.__BUFFETT_US_DATA.current && win.__BUFFETT_US_DATA.current.ratio === 198);
ok('美股 current 不向图表追加重复点(chartPoint=false)', win.__BUFFETT_US_DATA.current && win.__BUFFETT_US_DATA.current.chartPoint === false);
ok('美股卡显示「年度·非实时」标签', buffettUs.indexOf('年度·非实时') >= 0);
ok('美股卡不冒充实时(无纯「实时」标签)', buffettUs.indexOf('>实时</span>') < 0);
ok('美股卡用年度快照样式类', buffettUs.indexOf('buffett-live-tag-annual') >= 0);
ok('美股卡读数区含「2025 年度」', buffettUs.indexOf('2025 年度') >= 0);

// ---- 5) 创新红利比（图形化：区域带 + 阈值线，与巴菲特同风格） ----
const inv = win.__renderInnovationDividendCard();
const r = win.__OBSERVE_DATA.current.ratio;
ok('创新红利比当前比值渲染(3位)', inv.indexOf(r.toFixed(3)) >= 0, 'ratio=' + r);
ok('创新红利比图表含 0.3 阈值线', inv.indexOf('0.30') >= 0 || inv.indexOf('0.3') >= 0);
ok('创新红利比图表含 0.7 阈值线', inv.indexOf('0.70') >= 0 || inv.indexOf('0.7') >= 0);
ok('创新红利比图表含区域带(buffett-zone-low)', inv.indexOf('buffett-zone-low') >= 0);
ok('创新红利比图表含区域带(buffett-zone-fair)', inv.indexOf('buffett-zone-fair') >= 0);
ok('创新红利比图表含区域带(buffett-zone-bubble)', inv.indexOf('buffett-zone-bubble') >= 0);
ok('创新红利比含 SVG 走势图', inv.indexOf('<svg') >= 0);
ok('创新红利比含解读(明显低估/极度高估)', inv.indexOf('明显低估') >= 0 && inv.indexOf('极度高估') >= 0);
ok('创新红利比不再用旧计量条(inv-gauge)', inv.indexOf('inv-gauge') < 0);
ok('创新红利比图表含悬停数据 data-pts', inv.indexOf('data-pts=') >= 0);

// ---- 5b) 创新红利比 日/周/月 周期切换（类 K线） ----
ok('创新红利比卡片含日周期按钮', inv.indexOf('data-inv-period="day"') >= 0);
ok('创新红利比卡片含周周期按钮', inv.indexOf('data-inv-period="week"') >= 0);
ok('创新红利比卡片含月周期按钮', inv.indexOf('data-inv-period="month"') >= 0);
const sDay = win.__invGetSeries('day');
const sWeek = win.__invGetSeries('week');
const sMonth = win.__invGetSeries('month');
ok('日线序列≈243点', sDay.ratio.length >= 200 && sDay.ratio.length <= 260, 'n=' + sDay.ratio.length);
ok('周线序列明显少于日线(40~60)', sWeek.ratio.length >= 40 && sWeek.ratio.length <= 60, 'n=' + sWeek.ratio.length);
ok('月线序列≈12~14点', sMonth.ratio.length >= 11 && sMonth.ratio.length <= 15, 'n=' + sMonth.ratio.length);
const cDay = win.__renderInnovationRatioChart(sDay, win.__OBSERVE_DATA);
const cWeek = win.__renderInnovationRatioChart(sWeek, win.__OBSERVE_DATA);
const cMonth = win.__renderInnovationRatioChart(sMonth, win.__OBSERVE_DATA);
['svg', 'buffett-zone-low', 'buffett-zone-fair', 'buffett-zone-bubble', 'buffett-thresh'].forEach(function (must) {
  ok('日线图含 ' + must, cDay.indexOf(must) >= 0);
  ok('周线图含 ' + must, cWeek.indexOf(must) >= 0);
  ok('月线图含 ' + must, cMonth.indexOf(must) >= 0);
});
// 周/月 x 轴标签应为 末交易日(MM-DD) / 年月(YYYY-MM)，不应是纯序号
ok('周线图 x 轴含 MM-DD 标签', /(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])/.test(cWeek));
ok('月线图 x 轴含 YYYY-MM 标签', cMonth.indexOf('2026-07') >= 0 || cMonth.indexOf('2025-') >= 0);
ok('日/周/月三图均含悬停数据 data-pts', cDay.indexOf('data-pts=') >= 0 && cWeek.indexOf('data-pts=') >= 0 && cMonth.indexOf('data-pts=') >= 0);
// 切换不抛错（jsdom 下无 #invChartBox，仅验证函数可调用）
let switchOk = true; try { win.__invSwitchPeriod('week'); win.__invSwitchPeriod('month'); win.__invSwitchPeriod('day'); } catch (e) { switchOk = false; }
ok('invSwitchPeriod(week/month/day) 不抛错', switchOk);
// 末值=当前值(0.6041)时标记为「当前」
ok('日线图末值标「当前」', cDay.indexOf('当前 ') >= 0 || cDay.indexOf('当前') >= 0);

// ---- 6) 离线数据完整性 ----
ok('OBSERVE_DATA.history.count == 243', win.__OBSERVE_DATA.history.count === 243, 'count=' + win.__OBSERVE_DATA.history.count);
ok('OBSERVE_DATA.current.ratio 在 0.4~0.8', r > 0.4 && r < 0.8, 'ratio=' + r);
ok('OBSERVE_DATA 含 thresholds/zones', Array.isArray(win.__OBSERVE_DATA.thresholds) && Array.isArray(win.__OBSERVE_DATA.zones));
ok('BUFFETT_DATA.current 存在(比值~88.5)', win.__BUFFETT_DATA.current && Math.abs(win.__BUFFETT_DATA.current.ratio - 88.5) < 1.5);
ok('BUFFETT_US_DATA 存在(15年序列+美股口径)', win.__BUFFETT_US_DATA && win.__BUFFETT_US_DATA.years && win.__BUFFETT_US_DATA.years.length === 15 && win.__BUFFETT_US_DATA.meta && win.__BUFFETT_US_DATA.meta.us === true);

// ---- 7) renderMacroCategory 派发到 observe ----
win.__setMacroCat('observe');
win.__renderMacroCategory();
const rootHtml = win.document.getElementById('macro-category-root').innerHTML;
ok('renderMacroCategory(observe) 渲染创新红利比', rootHtml.indexOf('创新红利比') >= 0);
ok('renderMacroCategory(observe) 渲染巴菲特指数', rootHtml.indexOf('巴菲特指数') >= 0);

console.log('\n==== 观察指标 QA 结果: ' + pass + ' 通过 / ' + fail + ' 失败 ====');
process.exit(fail ? 1 : 0);
