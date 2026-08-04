'use strict';
/*
 * QA：技术面·动量 / 情绪面·新闻量 / 基本面·财报跟踪 三模块改造验证
 * 工程师：寇豆码 | QA：严过关 | 轮次：R1
 * 环境：Node(vm 沙箱) + 最小 DOM/localStorage/URL/Blob mock（无浏览器）
 *       按 prototype.html 顺序拼接全部脚本为单包运行（const 跨文件可见，等同浏览器）。
 *
 * 覆盖：
 *  技术面·动量：computeMomentum / renderMomentumCard / renderTechPanel（K线移除断言）
 *  情绪面·新闻量：renderNewsCountCard / renderSentimentPanel（小红书/抖音待接入）
 *  基本面·财报跟踪：QUARTERLY_FINANCIALS 结构 / renderQuarterlyTrackCard / buildDisclosureLink / renderFundamentalPanel
 *  全局：prototype.html 脚本清单 / DATA_META.generatedAt / 新增 js node --check
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { execFileSync } = require('child_process');

const NODE = 'C:\\Users\\honor\\.workbuddy\\binaries\\node\\versions\\22.22.2\\node.exe';
const ROOT = 'D:\\WorkBuddy\\StockInsight';
const JS_DIR = path.join(ROOT, 'js');

// 按 prototype.html 顺序
const HEAD_FILES = [
  'real_data.js', 'extra_stocks.js', 'data_cache.js', 'business_segments.js',
  'policy_data.js', 'plan_data.js', 'us_policy_data.js', 'opinion_data.js',
  'heat_data.js', 'social_data.js', 'macro_data.js', 'buffett_data.js',
  'buffett_us_data.js', 'observe_data.js', 'macro_growth_data.js', 'stock_listing.js',
  'js/region_split_demo.js', 'celebrity_data.js', 'management_speech_data.js',
  'industry_data.js', 'js/fundamental_live.js', 'holders_data.js'
];
const BODY_FILES = [
  'js/state.js', 'js/stocktags.js', 'js/data.js', 'js/sidebar.js', 'js/list.js',
  'js/detail.js', 'js/panels.js', 'js/panels_tech.js', 'js/holders.js',
  'js/quarterly_financials.js', 'js/panels_fund.js', 'js/news_count.js',
  'js/panels_sent.js', 'js/policy.js', 'js/us_policy.js', 'js/macro.js',
  'js/buffett.js', 'js/observe.js', 'js/plan_diff.js', 'js/macro_growth.js',
  'js/celebrity.js', 'js/intrinsic.js', 'js/pe_history.js', 'js/sixgate.js',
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

// ---------------- 轻量 DOM mock ----------------
function makeEl(tag) {
  const el = {
    tagName: tag || 'div', _html: '', _outer: undefined, className: '', id: '', style: {},
    children: [], parentNode: null, _q: {}, _listeners: {}, _attrs: {},
    _clicked: false, download: '', href: '',
    classList: {
      _s: new Set(),
      add(c) { this._s.add(c); }, remove(c) { this._s.delete(c); },
      contains(c) { return this._s.has(c); },
      toggle(c) { if (this._s.has(c)) this._s.delete(c); else this._s.add(c); }
    },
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

const localStorageMock = {
  _d: {},
  getItem(k) { return (k in this._d) ? this._d[k] : null; },
  setItem(k, v) { this._d[k] = String(v); },
  removeItem(k) { delete this._d[k]; }
};

const bodyEl = makeEl('body');
const sandbox = {
  console,
  localStorage: localStorageMock,
  document: {
    _byId: {},
    _listeners: {},
    getElementById(id) {
      if (!this._byId[id]) { const e = makeEl('div'); e.id = id; this._byId[id] = e; }
      return this._byId[id];
    },
    createElement(tag) { return makeEl(tag); },
    head: makeEl('head'),
    body: bodyEl,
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
  // 预置常见全局，避免未声明变量 ReferenceError（加载文件会覆盖/补充）
  state: {}, allStocks: [], currentStock: null, STOCK_LIST: [],
  userNotes: {}, userMarks: {}, noteIndex: 0, renderedTabs: {},
  EXTRA_STOCKS: {}, DATA_CACHE: {}, CACHE: {}, SECTION_TITLES: {}
};
sandbox.window = sandbox;
sandbox.globalThis = sandbox;

// ---------------- 1. 新增 js 文件 node --check ----------------
console.log('\n[0] 新增 JS 文件语法检查（node --check）');
const NEW_JS = [
  'js/panels_tech.js', 'js/panels_sent.js', 'js/panels_fund.js',
  'js/quarterly_financials.js', 'js/news_count.js', 'js/data_meta.js'
];
NEW_JS.forEach(function (rel) {
  const f = path.join(ROOT, rel);
  try {
    execFileSync(NODE, ['--check', f], { stdio: 'pipe', timeout: 30000 });
    check('node --check 通过: ' + rel, true);
  } catch (e) {
    check('node --check 通过: ' + rel, false, (e.stderr || e.stdout || e.message || '').toString().slice(0, 300));
  }
});

// ---------------- 2. prototype.html / techkline 移除 ----------------
console.log('\n[0b] prototype.html 脚本清单 & techkline 删除断言');
const htmlPath = path.join(ROOT, 'prototype.html');
const htmlTxt = fs.readFileSync(htmlPath, 'utf8');
check('prototype.html 不含 "techkline.js"', htmlTxt.indexOf('techkline.js') < 0);
check('prototype.html 含 "quarterly_financials.js"', htmlTxt.indexOf('quarterly_financials.js') >= 0);
check('prototype.html 含 "news_count.js"', htmlTxt.indexOf('news_count.js') >= 0);
check('prototype.html 含 "data_meta.js"', htmlTxt.indexOf('data_meta.js') >= 0);
check('js/techkline.js 已删除', !fs.existsSync(path.join(JS_DIR, 'techkline.js')));

// ---------------- 3. 加载源码拼包 ----------------
let loaded = true, loadErr = '', ctx = sandbox;
const EXPORT_NAMES = [
  'computeMomentum', 'renderMomentumCard', 'renderTechPanel', 'renderNewsCountCard',
  'renderSentimentPanel', 'renderQuarterlyTrackCard', 'buildDisclosureLink',
  'renderFundamentalPanel', 'renderDataMetaBadge',
  'NEWS_COUNT', 'QUARTERLY_FINANCIALS', 'DATA_META', 'REAL_STOCK_DATA',
  'MANAGEMENT_SPEECHES', 'OPINION_DATA', 'HEAT_DATA'
];
try {
  const parts = [];
  HEAD_FILES.concat(BODY_FILES).forEach(function (rel) {
    const f = path.join(ROOT, rel);
    if (!fs.existsSync(f)) { throw new Error('文件不存在: ' + rel); }
    let code = fs.readFileSync(f, 'utf8');
    if (rel === 'js/app.js') {
      // 去掉 bootstrap() 自启动（避免重 init / 拉取后端），仅保留函数定义
      code = code.replace(/\nbootstrap\(\);\s*$/, '\n/* bootstrap stripped for QA */');
    }
    parts.push(code);
  });
  let bundle = parts.join('\n;\n');
  bundle += '\n;Object.assign(globalThis, {' + EXPORT_NAMES.join(',') + '});';
  vm.createContext(sandbox);
  vm.runInContext(bundle, sandbox, { filename: 'app-bundle.js' });
  ctx = sandbox;
} catch (e) {
  loaded = false; loadErr = (e && (e.stack || e.message)) || String(e);
}

if (!loaded) {
  check('加载全部脚本拼包', false, loadErr);
} else {
  check('加载全部脚本拼包（' + (HEAD_FILES.length + BODY_FILES.length) + ' 个文件）', true);

  // 取样本股
  const RSD = ctx.REAL_STOCK_DATA || [];
  const byd = RSD.filter(function (s) { return s.symbol === '002594.SZ'; })[0];
  check('REAL_STOCK_DATA 命中样本股 002594.SZ', !!byd);
  const BYD_PH = byd && byd.price_history;
  check('002594.SZ 含 price_history.closes', !!(BYD_PH && Array.isArray(BYD_PH.closes) && BYD_PH.closes.length >= 20));

  // ============ 技术面·动量 ============
  console.log('\n[1] 技术面·动量（computeMomentum / renderMomentumCard / renderTechPanel）');

  // 1.1 computeMomentum 对 002594.SZ
  let m, mErr = '';
  try { m = ctx.computeMomentum(BYD_PH); } catch (e) { mErr = e.message + '\n' + (e.stack || ''); }
  check('computeMomentum(002594.SZ.price_history) 不抛错', !mErr, mErr);
  if (m) {
    check('computeMomentum 返回对象含 volatility(number)', typeof m.volatility === 'number');
    check('computeMomentum 返回对象含 amplitude(number)', typeof m.amplitude === 'number');
    check('computeMomentum 返回对象含 momentum20(number)', typeof m.momentum20 === 'number');
    check('computeMomentum 返回对象含 momentum60(number)', typeof m.momentum60 === 'number');
    check('computeMomentum.volRatio 为 null 或 number', m.volRatio === null || typeof m.volRatio === 'number', 'volRatio=' + m.volRatio);
    check('computeMomentum.activity ∈ {高,中,低}', ['高', '中', '低'].indexOf(m.activity) >= 0, 'activity=' + m.activity);
    check('computeMomentum.activityScore 为 0-100 的数值', typeof m.activityScore === 'number' && m.activityScore >= 0 && m.activityScore <= 100, 'activityScore=' + m.activityScore);
    check('computeMomentum.ready === true（样本有数据）', m.ready === true);
  }

  // 1.2 renderMomentumCard 不抛错且含关键字样
  let momHtml = '', momErr = '';
  try { momHtml = ctx.renderMomentumCard(byd); } catch (e) { momErr = e.message + '\n' + (e.stack || ''); }
  check('renderMomentumCard(002594.SZ) 不抛错', !momErr, momErr);
  check('renderMomentumCard HTML 含「动量因子」', momHtml.indexOf('动量因子') >= 0);
  check('renderMomentumCard HTML 含「活性」', momHtml.indexOf('活性') >= 0);
  check('renderMomentumCard HTML 含「前端本地计算」', momHtml.indexOf('前端本地计算') >= 0);

  // 1.3 renderTechPanel 不抛错 + K线移除断言
  let techErr = '';
  try { ctx.renderTechPanel(byd); } catch (e) { techErr = e.message + '\n' + (e.stack || ''); }
  check('renderTechPanel(002594.SZ) 不抛错', !techErr, techErr);
  const techHtml = sandbox.document._byId['tab-tech'] ? sandbox.document._byId['tab-tech'].innerHTML : '';
  check('renderTechPanel 产物不含「K线」', techHtml.indexOf('K线') < 0);
  check('renderTechPanel 产物不含「techkline」', techHtml.toLowerCase().indexOf('techkline') < 0);
  check('renderTechPanel 产物不含「TK.render」', techHtml.indexOf('TK.render') < 0);
  check('renderTechPanel 产物含动量卡「动量因子」', techHtml.indexOf('动量因子') >= 0);

  // 1.4 无 price_history → 不崩，合理降级
  const noPh = { symbol: '999999.SZ', name: '无数据股', price_history: undefined };
  let m2, m2Err = '';
  try { m2 = ctx.computeMomentum(noPh.price_history); } catch (e) { m2Err = e.message; }
  check('computeMomentum(无 price_history) 不抛错', !m2Err, m2Err);
  if (m2) {
    check('无 price_history → ready:false', m2.ready === false);
    check('无 price_history → activityScore 降级为 null', m2.activityScore === null);
  }
  let mom2Err = '';
  try { ctx.renderMomentumCard(noPh); } catch (e) { mom2Err = e.message; }
  check('renderMomentumCard(无 price_history) 不抛错', !mom2Err, mom2Err);

  // ============ 情绪面·新闻量 ============
  console.log('\n[2] 情绪面·新闻量（renderNewsCountCard / renderSentimentPanel）');

  const nc = (ctx.NEWS_COUNT && ctx.NEWS_COUNT.bySymbol) ? ctx.NEWS_COUNT.bySymbol['002594.SZ'] : null;
  check('NEWS_COUNT.bySymbol["002594.SZ"] 存在', !!nc);
  check('NEWS_COUNT.bySymbol["600036.SH"] 存在', !!(ctx.NEWS_COUNT && ctx.NEWS_COUNT.bySymbol && ctx.NEWS_COUNT.bySymbol['600036.SH']));

  let ncHtml = '', ncErr = '';
  try { ncHtml = ctx.renderNewsCountCard(byd); } catch (e) { ncErr = e.message + '\n' + (e.stack || ''); }
  check('renderNewsCountCard(002594.SZ) 不抛错', !ncErr, ncErr);
  if (nc) {
    check('新闻量卡含 count30 数字(' + nc.count30 + ')', ncHtml.indexOf(String(nc.count30)) >= 0);
    check('新闻量卡含 count90 数字(' + nc.count90 + ')', ncHtml.indexOf(String(nc.count90)) >= 0);
  }
  check('新闻量卡含趋势箭头(▲/▼/—)', /[▲▼—]/.test(ncHtml));
  check('新闻量卡含来源标注「新闻聚合（EastMoney），非百度官方指数」', ncHtml.indexOf('新闻聚合（EastMoney），非百度官方指数') >= 0);
  check('新闻量卡含抽样标题（若有）', ncHtml.indexOf('nc-sample') >= 0 || ncHtml.indexOf('抽样标题') >= 0);

  let sentErr = '';
  try { ctx.renderSentimentPanel(byd); } catch (e) { sentErr = e.message + '\n' + (e.stack || ''); }
  check('renderSentimentPanel(002594.SZ) 不抛错', !sentErr, sentErr);
  const sentHtml = sandbox.document._byId['tab-sent'] ? sandbox.document._byId['tab-sent'].innerHTML : '';
  check('情绪面含小红书区「小红书」', sentHtml.indexOf('小红书') >= 0);
  check('情绪面含抖音区「抖音」', sentHtml.indexOf('抖音') >= 0);
  check('小红书/抖音区显示「待接入」', sentHtml.indexOf('待接入') >= 0);

  // ============ 基本面·财报跟踪 ============
  console.log('\n[3] 基本面·财报跟踪（QUARTERLY_FINANCIALS / renderQuarterlyTrackCard / buildDisclosureLink / renderFundamentalPanel）');

  const qf = ctx.QUARTERLY_FINANCIALS;
  check('QUARTERLY_FINANCIALS 存在', !!qf);
  const qfByd = qf && qf.bySymbol && qf.bySymbol['002594.SZ'];
  check('QUARTERLY_FINANCIALS.bySymbol["002594.SZ"] 为数组', Array.isArray(qfByd));
  if (qfByd && qfByd.length) {
    const e0 = qfByd[0];
    check('财报元素含 period', 'period' in e0);
    check('财报元素含 label', 'label' in e0);
    check('财报元素含 revenue_yi', 'revenue_yi' in e0);
    check('财报元素含 profit_yi', 'profit_yi' in e0);
    check('财报元素含 yoy_revenue', 'yoy_revenue' in e0);
    check('财报元素含 yoy_profit', 'yoy_profit' in e0);
  }

  let qtHtml = '', qtErr = '';
  try { qtHtml = ctx.renderQuarterlyTrackCard(byd); } catch (e) { qtErr = e.message + '\n' + (e.stack || ''); }
  check('renderQuarterlyTrackCard(002594.SZ) 不抛错', !qtErr, qtErr);
  if (qfByd && qfByd.length) {
    check('财报卡含首期营收(' + qfByd[0].revenue_yi + '亿)', qtHtml.indexOf(String(qfByd[0].revenue_yi)) >= 0);
    check('财报卡含首期净利(' + qfByd[0].profit_yi + '亿)', qtHtml.indexOf(String(qfByd[0].profit_yi)) >= 0);
    check('财报卡含同比%字样', qtHtml.indexOf('同比营收') >= 0 && qtHtml.indexOf('同比净利') >= 0);
    check('财报卡含环比列(环比营收/环比净利)', qtHtml.indexOf('环比营收') >= 0 && qtHtml.indexOf('环比净利') >= 0);
    check('财报卡含涨/跌 class(up/down)', qtHtml.indexOf('qtrack-yoy up') >= 0 || qtHtml.indexOf('qtrack-yoy down') >= 0);
    check('财报卡含下载链接(A股→cninfo.com.cn)', qtHtml.indexOf('cninfo.com.cn') >= 0);
    check('财报卡含来源标注「新浪单季利润表」', qtHtml.indexOf('新浪单季利润表') >= 0);
  }

  // buildDisclosureLink
  let dlA, dlHk1, dlHk2;
  try { dlA = ctx.buildDisclosureLink('002594.SZ'); } catch (e) { dlA = { url: '', label: '' }; }
  try { dlHk1 = ctx.buildDisclosureLink('00700.HK'); } catch (e) { dlHk1 = { url: '', label: '' }; }
  try { dlHk2 = ctx.buildDisclosureLink('09988.HK'); } catch (e) { dlHk2 = { url: '', label: '' }; }
  check('buildDisclosureLink(002594.SZ).url 含 cninfo.com.cn', dlA.url.indexOf('cninfo.com.cn') >= 0, 'url=' + dlA.url);
  check('buildDisclosureLink(00700.HK).url 含 hkexnews.hk', dlHk1.url.indexOf('hkexnews.hk') >= 0, 'url=' + dlHk1.url);
  check('buildDisclosureLink(09988.HK).url 含 hkexnews.hk', dlHk2.url.indexOf('hkexnews.hk') >= 0, 'url=' + dlHk2.url);

  // 港股样本：QUARTERLY_FINANCIALS 若为空 → 卡片如实降级不崩
  let hkHtml = '', hkErr = '';
  try { hkHtml = ctx.renderQuarterlyTrackCard({ symbol: '00700.HK', name: '腾讯控股' }); } catch (e) { hkErr = e.message + '\n' + (e.stack || ''); }
  check('renderQuarterlyTrackCard(00700.HK) 不抛错（港股降级）', !hkErr, hkErr);
  check('00700.HK 财报卡如实降级（含「待接入」）', hkHtml.indexOf('待接入') >= 0 || hkHtml.indexOf('暂无') >= 0);

  let fundErr = '';
  try { ctx.renderFundamentalPanel(byd); } catch (e) { fundErr = e.message + '\n' + (e.stack || ''); }
  check('renderFundamentalPanel(002594.SZ) 不抛错', !fundErr, fundErr);

  // ============ 全局：DATA_META + renderDataMetaBadge ============
  console.log('\n[4] 全局：DATA_META / renderDataMetaBadge');
  check('DATA_META.generatedAt 存在（非 null）', !!(ctx.DATA_META && ctx.DATA_META.generatedAt));
  let badgeErr = '';
  try { ctx.renderDataMetaBadge(); } catch (e) { badgeErr = e.message; }
  check('renderDataMetaBadge() 不抛错', !badgeErr, badgeErr);
  const badgeHtml = sandbox.document._byId['dataMetaBadge'] ? sandbox.document._byId['dataMetaBadge'].innerHTML : '';
  check('数据徽标含「数据更新于」', badgeHtml.indexOf('数据更新于') >= 0, 'badgeHtml=' + badgeHtml.slice(0, 80));
}

function finish() {
  const total = pass + fail;
  const rate = total ? Math.round((pass / total) * 100) : 0;
  console.log('\n================ 测试报告 ================');
  console.log('总用例: ' + total + ' | 通过: ' + pass + ' | 失败: ' + fail + ' | 通过率: ' + rate + '%');
  let routing;
  if (fail === 0) routing = 'NoOne（全部通过，无需返工）';
  else if (!loaded) routing = 'Engineer（寇豆码）— 源码拼包加载失败（语法/运行期错误）';
  else routing = 'Engineer（寇豆码）— 功能断言失败，见下方失败用例';
  if (fail > 0) {
    console.log('\n[失败用例]');
    fails.forEach(function (f) { console.log('  - ' + f.name + (f.detail ? '  | ' + f.detail : '')); });
  }
  console.log('\n智能路由裁定: ' + routing);
  process.exit(fail === 0 ? 0 : 1);
}
finish();
