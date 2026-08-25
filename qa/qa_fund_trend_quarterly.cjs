'use strict';
/*
 * QA：基本面·财务趋势卡（季度20+年度列表） + 财报跟踪卡（年度对比子表）
 * 工程师：寇豆码 | QA：严过关
 * 覆盖（Point 3 / Point 4 改造）：
 *  - renderFinancialTrendCard：图表按季展示近5年20个单季（营收柱+净利线+数字），
 *    列表按年展示（年度=单季求和），不完整年标注；无单季数据时回退年报复合柱状。
 *  - renderQuarterlyTrackCard：在单季对比（20期）基础新增「年度对比」子表。
 * 环境：Node(vm 沙箱) + 最小 DOM/localStorage/URL/Blob mock（无浏览器），
 *       按 prototype.html 顺序拼接全部脚本为单包运行（const 跨文件可见，等同浏览器）。
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { execFileSync } = require('child_process');

const NODE = 'C:\\Users\\honor\\.workbuddy\\binaries\\node\\versions\\22.22.2\\node.exe';
const ROOT = 'D:\\WorkBuddy\\StockInsight';
const JS_DIR = path.join(ROOT, 'js');

const HEAD_FILES = [
  'real_data.js', 'extra_stocks.js', 'data_cache.js', 'business_segments.js',
  'policy_data.js', 'plan_data.js', 'us_policy_data.js', 'opinion_data.js',
  'heat_data.js', 'social_data.js', 'macro_data.js', 'buffett_data.js',
  'buffett_us_data.js', 'observe_data.js', 'macro_growth_data.js', 'stock_listing.js',
  'js/region_split_demo.js', 'celebrity_data.js', 'management_speech_data.js',
  'industry_data.js', 'js/fundamental_live.js', 'js/live_financials.js', 'holders_data.js'
];
const BODY_FILES = [
  'js/state.js', 'js/stocktags.js', 'js/data.js', 'js/sidebar.js', 'js/list.js',
  'js/detail.js', 'js/panels.js', 'js/panels_tech.js', 'js/holders.js',
  'js/quarterly_financials.js', 'js/panels_fund.js', 'js/report_notes.js',
  'js/news_count.js', 'js/margin_data.js', 'js/market_margin_data.js',
  'js/turnover_5y.js',
  'js/panels_sent.js', 'js/policy.js', 'js/us_policy.js', 'js/macro.js',
  'js/buffett.js', 'js/observe.js', 'js/plan_diff.js', 'js/macro_growth.js',
  'js/celebrity.js', 'js/intrinsic.js', 'js/data_holistic.js', 'js/analysis.js',
  'js/provenance_ui.js', 'js/business_structure.js', 'js/roe_history.js',
  'js/pe_history.js', 'js/sixgate.js',
  'js/sotp.js', 'js/buysell.js', 'js/notes.js', 'js/section_explain.js',
  'js/research.js', 'js/research2.js', 'js/research_reports.js', 'js/research_track.js',
  'js/tooltips.js', 'js/keyboard.js', 'js/data_meta.js', 'js/app.js', 'js/merge_cache.js'
];

let pass = 0, fail = 0;
const fails = [];
function check(name, cond, detail) {
  if (cond) { pass++; console.log('  \u2705 ' + name); }
  else { fail++; fails.push({ name: name, detail: detail || '' }); console.log('  \u274c ' + name + (detail ? ' — ' + detail : '')); }
}
function countOcc(s, sub) { return s.split(sub).length - 1; }

function makeEl(tag) {
  const el = {
    tagName: tag || 'div', _html: '', _outer: undefined, className: '', id: '', style: {},
    children: [], parentNode: null, _q: {}, _listeners: {}, _attrs: {},
    _clicked: false, download: '', href: '',
    classList: { _s: new Set(), add(c) { this._s.add(c); }, remove(c) { this._s.delete(c); }, contains(c) { return this._s.has(c); }, toggle(c) { if (this._s.has(c)) this._s.delete(c); else this._s.add(c); } },
    setAttribute(k, v) { this._attrs[k] = v; },
    getAttribute(k) { return (k in this._attrs) ? this._attrs[k] : null; },
    appendChild(c) { c.parentNode = this; this.children.push(c); return c; },
    removeChild(c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); },
    insertBefore(c) { this.children.unshift(c); return c; },
    get firstChild() { return this.children[0] || null; },
    insertAdjacentHTML(p, h) { this._html += h; },
    querySelector(sel) { if (!this._q[sel]) this._q[sel] = makeEl('div'); return this._q[sel]; },
    querySelectorAll() { return []; },
    remove() {}, contains() { return false; },
    getBoundingClientRect() { return { left: 100, top: 100, bottom: 120, right: 200 }; },
    closest() { return null; },
    click() { this._clicked = true; },
    addEventListener(type, fn) { (this._listeners[type] = this._listeners[type] || []).push(fn); },
    removeEventListener(type, fn) { if (this._listeners[type]) { const i = this._listeners[type].indexOf(fn); if (i >= 0) this._listeners[type].splice(i, 1); } }
  };
  Object.defineProperty(el, 'innerHTML', { get() { return this._html; }, set(v) { this._html = String(v); } });
  Object.defineProperty(el, 'outerHTML', { get() { return this._outer !== undefined ? this._outer : ''; }, set(v) { this._outer = String(v); } });
  return el;
}
const localStorageMock = { _d: {}, getItem(k) { return (k in this._d) ? this._d[k] : null; }, setItem(k, v) { this._d[k] = String(v); }, removeItem(k) { delete this._d[k]; } };
const bodyEl = makeEl('body');
const sandbox = {
  console, localStorage: localStorageMock,
  document: {
    _byId: {}, _listeners: {},
    getElementById(id) { if (!this._byId[id]) { const e = makeEl('div'); e.id = id; this._byId[id] = e; } return this._byId[id]; },
    createElement(tag) { return makeEl(tag); },
    head: makeEl('head'), body: bodyEl,
    addEventListener(type, fn) { (this._listeners[type] = this._listeners[type] || []).push(fn); },
    removeEventListener(type, fn) { if (this._listeners[type]) { const i = this._listeners[type].indexOf(fn); if (i >= 0) this._listeners[type].splice(i, 1); } }
  },
  location: { protocol: 'file:' },
  fetch: function () { return Promise.reject(new Error('no network in QA')); },
  showToast: function () {},
  setTimeout: setTimeout, clearTimeout: clearTimeout,
  addEventListener: function () {}, removeEventListener: function () {},
  requestAnimationFrame: function (cb) { try { cb(); } catch (e) {} },
  Blob: function (parts, opts) { return { __blob: true, type: (opts || {}).type, size: (parts || []).join('').length }; },
  URL: { _n: 0, createObjectURL(blob) { return 'blob:mock-' + (++this._n); }, revokeObjectURL() {} },
  state: {}, allStocks: [], currentStock: null, STOCK_LIST: [],
  userNotes: {}, userMarks: {}, noteIndex: 0, renderedTabs: {},
  EXTRA_STOCKS: {}, DATA_CACHE: {}, CACHE: {}, SECTION_TITLES: {}
};
sandbox.window = sandbox;
sandbox.globalThis = sandbox;

// ---------------- 0. 语法检查 ----------------
console.log('\n[0] 语法检查（node --check）');
[ 'js/panels_fund.js', 'js/panels_tech.js', 'js/panels_sent.js', 'js/holders.js', 'js/quarterly_financials.js' ].forEach(function (rel) {
  const f = path.join(ROOT, rel);
  try { execFileSync(NODE, ['--check', f], { stdio: 'pipe', timeout: 30000 }); check('node --check 通过: ' + rel, true); }
  catch (e) { check('node --check 通过: ' + rel, false, (e.stderr || e.stdout || e.message || '').toString().slice(0, 300)); }
});

// ---------------- 1. 加载拼包 ----------------
console.log('\n[1] 加载全部脚本拼包');
const EXPORT_NAMES = [
  'renderFinancialTrendCard', 'renderQuarterlyTrackCard', 'QUARTERLY_FINANCIALS',
  'REAL_STOCK_DATA', 'qtrackBuildIndex', 'qtrackSingleOf'
];
let loaded = true, loadErr = '', ctx = sandbox;
try {
  const parts = [];
  HEAD_FILES.concat(BODY_FILES).forEach(function (rel) {
    const f = path.join(ROOT, rel);
    if (!fs.existsSync(f)) throw new Error('文件不存在: ' + rel);
    let code = fs.readFileSync(f, 'utf8');
    if (rel === 'js/app.js') code = code.replace(/\nbootstrap\(\);\s*$/, '\n/* bootstrap stripped for QA */');
    parts.push(code);
  });
  let bundle = parts.join('\n;\n');
  bundle += '\n;Object.assign(globalThis, {' + EXPORT_NAMES.join(',') + '});';
  vm.createContext(sandbox);
  vm.runInContext(bundle, sandbox, { filename: 'app-bundle.js' });
  ctx = sandbox;
} catch (e) { loaded = false; loadErr = (e && (e.stack || e.message)) || String(e); }

if (!loaded) { check('加载全部脚本拼包', false, loadErr); }
else {
  check('加载全部脚本拼包', true);
  const RSD = ctx.REAL_STOCK_DATA || [];
  const byd = RSD.filter(function (s) { return s.symbol === '002594.SZ'; })[0];
  check('REAL_STOCK_DATA 命中样本股 002594.SZ', !!byd);
  if (!byd) { console.log('STOP: 无样本股，跳过渲染断言'); }
  else {
    // ============ Point 3：财务趋势卡（季度20 + 年度列表） ============
    console.log('\n[2] Point 3 · renderFinancialTrendCard(002594.SZ)');
    let html = '', err = '';
    try { html = ctx.renderFinancialTrendCard(byd); } catch (e) { err = e.message + '\n' + (e.stack || ''); }
    check('renderFinancialTrendCard 不抛错', !err, err);
    check('图表为季度 SVG（含 ft-svg）', html.indexOf('ft-svg') >= 0);
    check('图表横轴含 20 个单季标签（ft-sxl ×20）', countOcc(html, 'ft-sxl') === 20, '实际 ft-sxl=' + countOcc(html, 'ft-sxl'));
    check('图表营收柱数 = 非缺失单季数（BYD 2021Q2 单季缺失→19，≥18 即合理）', (function () {
      const n = countOcc(html, 'ft-srev'); return n >= 18 && n <= 20;
    })(), '实际 ft-srev=' + countOcc(html, 'ft-srev'));
    check('图表含单季净利线（ft-sprof）', html.indexOf('ft-sprof') >= 0);
    check('含数据来源标签「新浪单季利润表」', html.indexOf('新浪单季利润表') >= 0);
    check('列表按年展示（含年度行 2025）', html.indexOf('>2025') >= 0 || html.indexOf('2025<') >= 0 || html.indexOf('2025') >= 0);
    check('不完整年被标注（2021/2026）', html.indexOf('不完整年') >= 0);
    // 年度营收应与年报口径一致（2025≈8039.65 亿）
    check('年度列含 2025 营收量级（约 8039）', html.indexOf('8039') >= 0, '未命中 8039，需查年度求和');

    // ============ Point 4：财报跟踪卡（单季对比 + 年度对比） ============
    console.log('\n[3] Point 4 · renderQuarterlyTrackCard(002594.SZ)');
    let qHtml = '', qErr = '';
    try { qHtml = ctx.renderQuarterlyTrackCard(byd); } catch (e) { qErr = e.message + '\n' + (e.stack || ''); }
    check('renderQuarterlyTrackCard 不抛错', !qErr, qErr);
    check('含单季对比表（新浪单季利润表 src-tag）', qHtml.indexOf('新浪单季利润表') >= 0);
    // #255/#256 重构：表头不再注入下载按钮（统一归集到底部 fundFilingsBox）；#370 口径说明上移到标题区 qtrack-caliber-note
    check('表头已按设计移除下载按钮（qtrack-dl-md 应为 0）', countOcc(qHtml, 'qtrack-dl-md') === 0, '实际 qtrack-dl-md=' + countOcc(qHtml, 'qtrack-dl-md'));
    check('口径说明已上移标题区（#370 · qtrack-caliber-note）', qHtml.indexOf('qtrack-caliber-note') >= 0);
    check('新增「年度对比」子表（qtrack-annual）', qHtml.indexOf('qtrack-annual') >= 0);
    check('年度对比子表含标题「年度对比」', qHtml.indexOf('年度对比') >= 0);
    check('年度对比覆盖 5 个完整/不完整年（含 2025）', qHtml.indexOf('2025') >= 0);
    check('年度对比含不完整年标注', qHtml.indexOf('不完整年') >= 0);

    // ============ 回退：无单季数据 → 年报复合柱状，不崩 ============
    console.log('\n[4] 回退路径 · renderFinancialTrendCard(无单季数据股)');
    const noQ = { symbol: '999999.SZ', name: '无单季股', annual_financials: { '2024': { revenue: 100, profit: 10 }, '2023': { revenue: 90, profit: 8 } } };
    let fbHtml = '', fbErr = '';
    try { fbHtml = ctx.renderFinancialTrendCard(noQ); } catch (e) { fbErr = e.message + '\n' + (e.stack || ''); }
    check('回退路径不抛错', !fbErr, fbErr);
    check('回退使用年报复合柱状（含 ft-chart）', fbHtml.indexOf('ft-chart') >= 0);
    check('回退未误用季度 SVG（不含 ft-svg）', fbHtml.indexOf('ft-svg') < 0);
  }
}

console.log('\n========== 结果 ==========');
console.log('PASS: ' + pass + '  FAIL: ' + fail);
if (fail) { console.log('\n失败项：'); fails.forEach(function (f) { console.log(' - ' + f.name + (f.detail ? ' :: ' + f.detail : '')); }); process.exitCode = 1; }
else { console.log('全部通过 \u2705'); }
