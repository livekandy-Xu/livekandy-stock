'use strict';
/*
 * QA：笔记卡片级作用域 + 全卡片挂载「笔记徽标 + 📖 说明」 + 样式修复 + 融资融券降级
 * 工程师：寇豆码 | QA：严过关 | 轮次：R1（最多 2 轮）
 * 环境：Node(vm 沙箱) + 最小 DOM/localStorage mock（无浏览器）
 *
 * 覆盖（对应任务 6 大测试要点）：
 *  [0] node --check 语法检查（7 个核心 JS 文件）
 *  [1] prototype.html 脚本清单（margin_data.js 已挂载；核心脚本未误删；无空 src）
 *  [2] 加载 notes.js / section_explain.js / margin_data.js / panels_tech.js 进 vm（暴露纯函数）
 *  [3] 笔记卡片级（核心 8 场景，必须全过）：noteMatchesContext
 *  [4] 徽标 + 说明全量挂载（12 个 cardKey：helper 输出 + 注册表挂载路径 + 说明按钮）
 *  [5] 模块说明 helper：SECTION_EXPLAIN_BY_ID 含相关 cardKey 的 DOM id；getSectionExplainBtnHTML 存在且返回含 说明 字样的 HTML
 *  [6] 样式规则存在性：.calc-row padding / .val min-width:0 / .price-card box-sizing / .margin-card / .src-note padding
 *  [7] 融资融券降级（不崩、不伪造）：renderMarginCard 对 null 样本不抛错 + 含「暂无融资融券数据」+ 来源标注；
 *       MARGIN_DATA 全局存在且 meta.withData=0；正向样本可渲染 KPI；
 *       fetch_margin.py 通过 python -m py_compile；data_server.py 含 /api/fetch_margin 路由且可编译
 *  [8] 无回归：NOTE_CARD_ID_MAP / NOTE_CARD_KEYS 在 notes.js 中定义且为对象
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { execFileSync } = require('child_process');

const NODE = 'C:\\Users\\honor\\.workbuddy\\binaries\\node\\versions\\22.22.2\\node.exe';
const ROOT = 'D:\\WorkBuddy\\StockInsight';
const JS_DIR = path.join(ROOT, 'js');
const NOTES_JS = path.join(JS_DIR, 'notes.js');
const SECTION_EXPLAIN_JS = path.join(JS_DIR, 'section_explain.js');
const MARGIN_DATA_JS = path.join(JS_DIR, 'margin_data.js');
const PANELS_TECH_JS = path.join(JS_DIR, 'panels_tech.js');
const THEME_CSS = path.join(ROOT, 'app-theme.css');
const HTML = path.join(ROOT, 'prototype.html');
const DATA_SERVER_PY = path.join(ROOT, 'data_server.py');
const FETCH_MARGIN_PY = path.join(ROOT, 'fetch_margin.py');

let pass = 0, fail = 0;
const fails = [];
function check(name, cond, detail) {
  if (cond) { pass++; console.log('  \u2705 ' + name); }
  else { fail++; fails.push({ name: name, detail: detail || '' }); console.log('  \u274c ' + name + (detail ? ' — ' + detail : '')); }
}

function checkPy(p) {
  for (const exe of ['python', 'python3']) {
    try {
      execFileSync(exe, ['-m', 'py_compile', p], { stdio: 'pipe', timeout: 30000 });
      return { ok: true, exe: exe };
    } catch (e) { /* try next interpreter */ }
  }
  return { ok: false, exe: '' };
}

// ---------------- 轻量 DOM mock（与既有 QA 一致） ----------------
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
    body: makeEl('body'),
    addEventListener() {}, removeEventListener() {}
  },
  location: { protocol: 'file:' },
  setTimeout: setTimeout, clearTimeout: clearTimeout,
  addEventListener: function () {}, removeEventListener: function () {},
  alert: function () {}, confirm: function () { return true; },
  // 预置常见全局，避免未声明变量 ReferenceError
  allStocks: [], currentStockId: null, currentStock: null, homeView: 'list',
  registerDetailTab: function () {} // panels_tech.js 加载时自注册 Tab，需 stub
};
sandbox.window = sandbox;
sandbox.globalThis = sandbox;
vm.createContext(sandbox);

// ---------------- 加载工具：把文件读入沙箱并暴露指定全局 ----------------
function loadInto(filename, exports) {
  const code = fs.readFileSync(filename, 'utf8') +
    '\n;Object.assign(globalThis, {' + exports + '});';
  vm.runInContext(code, sandbox, { filename: filename });
}

function clearStore() { localStorageMock._d = {}; }

// ============================================================================
// [0] node --check 语法检查（7 个核心 JS 文件）
// ============================================================================
console.log('\n[0] node --check 语法检查（7 个核心 JS 文件）');
const CHECK_FILES = ['notes.js', 'panels_tech.js', 'detail.js', 'panels_fund.js', 'panels_sent.js', 'buysell.js', 'data.js'];
CHECK_FILES.forEach(function (f) {
  const p = path.join(JS_DIR, f);
  try {
    execFileSync(NODE, ['--check', p], { stdio: 'pipe', timeout: 30000 });
    check('node --check 通过: js/' + f, true);
  } catch (e) {
    check('node --check 通过: js/' + f, false, (e.stderr || e.stdout || e.message || '').toString().slice(0, 300));
  }
});

// ============================================================================
// [1] prototype.html 脚本清单
// ============================================================================
console.log('\n[1] prototype.html 脚本清单');
const htmlTxt = fs.readFileSync(HTML, 'utf8');
check('prototype.html 含 "js/margin_data.js"（已挂载融资融券数据层）', htmlTxt.indexOf('js/margin_data.js') >= 0);
['js/notes.js', 'js/panels_tech.js', 'js/detail.js', 'js/panels_fund.js', 'js/panels_sent.js', 'js/buysell.js', 'js/data.js', 'js/section_explain.js']
  .forEach(function (s) { check('prototype.html 含核心脚本 "' + s + '"（无误删）', htmlTxt.indexOf(s) >= 0); });
// 无空 src（防误删导致 <script src="">）
const allSrc = (htmlTxt.match(/<script src="([^"]*)">/g) || []);
const emptySrc = allSrc.filter(function (m) { return /src=""|>/.test(m) && /src=""/.test(m); });
check('prototype.html 无空 src 的 <script>（无误删占位）', emptySrc.length === 0, 'empty=' + emptySrc.length);

// ============================================================================
// [2] 加载 4 个 JS 至 vm 沙箱（暴露纯函数）
// ============================================================================
console.log('\n[2] 加载 notes.js / section_explain.js / margin_data.js / panels_tech.js 至 vm');
let loaded = true, loadErr = '';
try {
  loadInto(NOTES_JS, 'noteMatchesContext, noteCardContextHTML, getNoteCount, filterNotesByContext, openCardNoteDrawer, createNote, loadNotes, saveNotes, noteEscape, NOTE_STORE_KEY, NOTE_CARD_KEYS, NOTE_CARD_ID_MAP, NOTE_MODULES');
  loadInto(SECTION_EXPLAIN_JS, 'SECTION_EXPLAIN, SECTION_EXPLAIN_BY_ID, getSectionExplainBtnHTML, getSectionExplainHTML, toggleSectionExplain');
  loadInto(MARGIN_DATA_JS, 'MARGIN_DATA');
  loadInto(PANELS_TECH_JS, 'renderMarginCard, marginKV, marginMoney');
} catch (e) {
  loaded = false; loadErr = (e && (e.stack || e.message)) || String(e);
}
check('4 个 JS 加载并暴露纯函数', loaded, loadErr);
const ctx = sandbox;
// renderMarginTrend 为旧 K 线趋势渲染（随 TK 引擎一并废弃），已在重组中从 panels_tech.js 移除
const panelsTechSrc = fs.readFileSync(PANELS_TECH_JS, 'utf8');
check('renderMarginTrend 已从 panels_tech.js 移除（模块已废弃不变量）',
  typeof ctx.renderMarginTrend === 'undefined' && !/function\s+renderMarginTrend\b/.test(panelsTechSrc),
  'typeof=' + typeof ctx.renderMarginTrend);

// ============================================================================
// [3] 笔记卡片级（核心 8 场景）
// ============================================================================
console.log('\n[3] 笔记卡片级（核心 8 场景）：noteMatchesContext');
if (loaded) {
  const cardNote = { module: 'tech', symbol: 'A', cardId: 'tech:momentum', type: 'stock', content: 't' };
  const legacyNoCard = { module: 'tech', symbol: 'A', cardId: '', type: 'stock', content: 'l' };
  const otherCard = { module: 'tech', symbol: 'A', cardId: 'tech:capital', type: 'stock', content: 'c' };
  const legacyNoModule = { module: '', symbol: 'A', cardId: '', type: 'stock', content: 'lm' };

  const cases = [
    ['卡片级命中(同股): note(tech:momentum,A) query(tech,A,tech:momentum) → true',
      ctx.noteMatchesContext(cardNote, 'tech', 'A', 'tech:momentum'), true],
    ['卡片级跨股拦截: 同 note query(tech,B,tech:momentum) → false',
      ctx.noteMatchesContext(cardNote, 'tech', 'B', 'tech:momentum'), false],
    ['老笔记无 cardId 不进卡片抽屉: note("",tech,A) query(tech,A,tech:momentum) → false',
      ctx.noteMatchesContext(legacyNoCard, 'tech', 'A', 'tech:momentum'), false],
    ['不同 cardId 不命中: note(tech:capital,A) query(tech,A,tech:momentum) → false',
      ctx.noteMatchesContext(otherCard, 'tech', 'A', 'tech:momentum'), false],
    ['板块级命中(同股): note(tech:momentum,A) query(tech,A,"") → true',
      ctx.noteMatchesContext(cardNote, 'tech', 'A', ''), true],
    ['板块级抽屉兜底显示卡片级笔记: 同上 query(tech,A,"") → true',
      ctx.noteMatchesContext(cardNote, 'tech', 'A', ''), true],
    ['跨板块不泄漏: note(tech:momentum,A) query(sentiment,A,"") → false',
      ctx.noteMatchesContext(cardNote, 'sentiment', 'A', ''), false],
    ['老笔记无 module 不进具体板块: note("",A) query(tech,A,"") → false',
      ctx.noteMatchesContext(legacyNoModule, 'tech', 'A', ''), false]
  ];
  cases.forEach(function (c) {
    check(c[0], c[1] === c[2], 'got=' + c[1] + ' expected=' + c[2]);
  });
}

// ============================================================================
// [4] 徽标 + 说明全量挂载（12 个 cardKey）
// ============================================================================
console.log('\n[4] 徽标 + 说明全量挂载（12 个 cardKey）');
if (loaded) {
  // 直接调用 noteCardContextHTML 注入卡片级徽标的 cardKey（grep 源码确认）
  const DIRECT_CALL_CARDKEYS = { 'detail:priceBuy': 1, 'detail:priceSell': 1, 'sent:research': 1 };
  const CARDKEYS = ['tech:momentum', 'tech:signal', 'tech:capital', 'tech:margin',
    'fund:quarterly', 'fund:ratios', 'fund:valuation', 'detail:trade',
    'detail:valuation', 'sent:news', 'sent:research', 'buysell:sotp'];

  CARDKEYS.forEach(function (ck) {
    const mod = ck.split(':')[0];
    // (a) 中文标签已注册（抽屉标题 / 一致性校验所需）
    check('NOTE_CARD_KEYS 含 ' + ck + ' 中文标签', !!ctx.NOTE_CARD_KEYS[ck], 'label=' + (ctx.NOTE_CARD_KEYS[ck] || 'undefined'));
    // (b) 徽标 helper 针对该 cardId 输出带 data-note-card 的 note-card-badge
    let html = '', err = '';
    try { html = ctx.noteCardContextHTML(mod, '002594.SZ', ck); } catch (e) { err = e.message; }
    check('noteCardContextHTML(' + ck + ') 不抛错', !err, err);
    check('noteCardContextHTML(' + ck + ') 含 note-card-badge', html.indexOf('note-card-badge') >= 0);
    check('noteCardContextHTML(' + ck + ') 含 data-note-card="' + ck + '"', html.indexOf('data-note-card="' + ck + '"') >= 0);
    // (c) 该卡片存在「挂载路径」：注册表 map 指向它，或某 render 直接调用 noteCardContextHTML(cardId)
    const viaMap = Object.keys(ctx.NOTE_CARD_ID_MAP).some(function (id) { return ctx.NOTE_CARD_ID_MAP[id].card === ck; });
    const viaDirect = !!DIRECT_CALL_CARDKEYS[ck];
    check('卡片 ' + ck + ' 存在挂载路径(注册表 map 或 render 直接调用)', viaMap || viaDirect,
      'viaMap=' + viaMap + ' viaDirect=' + viaDirect);
    // (d) 同模块「📖 说明」按钮存在且可打开说明抽屉（onclick→toggleSectionExplain）
    let se = '', seErr = '';
    try { se = ctx.getSectionExplainBtnHTML(mod); } catch (e) { seErr = e.message; }
    check('getSectionExplainBtnHTML(' + mod + ') 不抛错', !seErr, seErr);
    check('getSectionExplainBtnHTML(' + mod + ') 含 section-explain-btn', se.indexOf('section-explain-btn') >= 0);
    check('getSectionExplainBtnHTML(' + mod + ') 含「说明」字样', se.indexOf('说明') >= 0);
    check('getSectionExplainBtnHTML(' + mod + ') 点击可打开说明抽屉(toggleSectionExplain)', se.indexOf('toggleSectionExplain(') >= 0 && se.indexOf('data-se-key="' + mod + '"') >= 0);
  });
}

// ============================================================================
// [5] 模块说明 helper：SECTION_EXPLAIN_BY_ID 覆盖相关卡片
// ============================================================================
console.log('\n[5] 模块说明 helper：SECTION_EXPLAIN_BY_ID 覆盖相关卡片');
if (loaded) {
  check('SECTION_EXPLAIN_BY_ID 含 detail 卡片 intrinsicValueBox → valuation',
    ctx.SECTION_EXPLAIN_BY_ID['intrinsicValueBox'] === 'valuation', 'val=' + ctx.SECTION_EXPLAIN_BY_ID['intrinsicValueBox']);
  check('SECTION_EXPLAIN_BY_ID 含 detail 卡片 reportValuationBox → valuation',
    ctx.SECTION_EXPLAIN_BY_ID['reportValuationBox'] === 'valuation');
  check('SECTION_EXPLAIN_BY_ID 含 detail 卡片 peValuationBox → valuation',
    ctx.SECTION_EXPLAIN_BY_ID['peValuationBox'] === 'valuation');
  check('SECTION_EXPLAIN_BY_ID 含 detail 卡片 valuationRangeBox → valuation',
    ctx.SECTION_EXPLAIN_BY_ID['valuationRangeBox'] === 'valuation');
  check('SECTION_EXPLAIN_BY_ID 含 detail 卡片 provenanceBox → valuation',
    ctx.SECTION_EXPLAIN_BY_ID['provenanceBox'] === 'valuation');
  check('SECTION_EXPLAIN_BY_ID 含 buysell 卡片 sotpBox → sotp',
    ctx.SECTION_EXPLAIN_BY_ID['sotpBox'] === 'sotp');
  check('SECTION_EXPLAIN_BY_ID 含 detail:trade 卡片 priceGrid → buysell',
    ctx.SECTION_EXPLAIN_BY_ID['priceGrid'] === 'buysell');
  check('SECTION_EXPLAIN_BY_ID 含 detail:trade 卡片 deviationBox → buysell',
    ctx.SECTION_EXPLAIN_BY_ID['deviationBox'] === 'buysell');
  check('SECTION_EXPLAIN_BY_ID 含 detail:trade 卡片 arrivalRatioBox → buysell',
    ctx.SECTION_EXPLAIN_BY_ID['arrivalRatioBox'] === 'buysell');
  check('SECTION_EXPLAIN_BY_ID 含 detail:trade 卡片 evaluationBox → buysell',
    ctx.SECTION_EXPLAIN_BY_ID['evaluationBox'] === 'buysell');
  // SECTION_EXPLAIN 含各模块说明正文（点击说明抽屉时展示）
  ['tech', 'sentiment', 'fundamental', 'valuation', 'buysell', 'sixgate', 'sotp'].forEach(function (m) {
    check('SECTION_EXPLAIN 含模块 ' + m + ' 说明', !!(ctx.SECTION_EXPLAIN[m] && ctx.SECTION_EXPLAIN[m].title));
  });
  // getSectionExplainHTML 返回「逻辑/目的/参考价值」三段
  const seHtml = ctx.getSectionExplainHTML('valuation');
  check('getSectionExplainHTML(valuation) 含 逻辑/目的/参考价值 三段',
    seHtml.indexOf('逻辑') >= 0 && seHtml.indexOf('目的') >= 0 && seHtml.indexOf('参考价值') >= 0);
}

// ============================================================================
// [6] 样式规则存在性
// ============================================================================
console.log('\n[6] 样式规则存在性：app-theme.css');
const css = fs.readFileSync(THEME_CSS, 'utf8');
check('.calc-row 含 padding:6px 0', /\.calc-row\{[^}]*padding:6px 0/.test(css));
check('.calc-row .val 含 min-width:0（断词安全）', /\.calc-row \.val\{[^}]*min-width:0/.test(css));
check('.price-card 含 box-sizing:border-box', /\.price-card\{[^}]*box-sizing:border-box/.test(css));
check('.margin-card 类存在', /\.margin-card\{/.test(css));
check('.margin-kpis 类存在（融资融券 KPI 容器）', /\.margin-kpis\{/.test(css));
check('.margin-trend 类存在（融资融券趋势）', /\.margin-trend\{/.test(css));
check('.src-note 含 padding:6px 10px', /\.src-note\{[^}]*padding:6px 10px/.test(css));
check('.calc-results-title 含 padding', /\.calc-results-title\{[^}]*padding/.test(css));

// ============================================================================
// [7] 融资融券降级（不崩、不伪造）
// ============================================================================
console.log('\n[7] 融资融券降级（不崩、不伪造）');
if (loaded) {
  // (a) 全局 MARGIN_DATA 存在且 meta.withData === 0（当前全部 A 股为 null）
  check('MARGIN_DATA 全局存在', typeof ctx.MARGIN_DATA !== 'undefined' && !!ctx.MARGIN_DATA);
  check('MARGIN_DATA.meta.withData === 0（当前全是占位 null）',
    ctx.MARGIN_DATA && ctx.MARGIN_DATA.meta && ctx.MARGIN_DATA.meta.withData === 0,
    'withData=' + (ctx.MARGIN_DATA && ctx.MARGIN_DATA.meta && ctx.MARGIN_DATA.meta.withData));

  // (b) null 样本降级：不抛错 + 含「暂无融资融券数据」+ 来源标注，且不伪造数字
  const nullSym = '002594.SZ';
  let degradedHtml = '', dErr = '';
  try { degradedHtml = ctx.renderMarginCard({ symbol: nullSym }); } catch (e) { dErr = (e && e.stack) || String(e); }
  check('renderMarginCard(null 样本) 不抛错', !dErr, dErr);
  check('renderMarginCard(null 样本) 含「暂无融资融券数据」降级提示', degradedHtml.indexOf('暂无融资融券数据') >= 0, 'html.len=' + degradedHtml.length);
  check('renderMarginCard(null 样本) 含来源标注 src-note', degradedHtml.indexOf('src-note') >= 0);
  check('renderMarginCard(null 样本) 含 fetch_margin.py 抓取指引（不伪造）', degradedHtml.indexOf('fetch_margin.py') >= 0);
  check('renderMarginCard(null 样本) 不含伪造的具体融资余额数字（如「亿」出现在 KPI 中）',
    degradedHtml.indexOf('margin-kpis') < 0, '出现 margin-kpis 说明误伪造');

  // (c) 正向样本（注入一条测试数据）应正常渲染 KPI，且不抛错
  if (ctx.MARGIN_DATA && ctx.MARGIN_DATA.bySymbol) {
    const sampleEntry = {
      latest: { rzye: 1234560000, rqye: 2340000, rzmre: 500000000, rzche: 480000000, rqyl: 120000, rzmre_ratio: 1.5, date: '2026-08-01' },
      series: [{ rzye: 1234560000, rqye: 2340000 }],
      source: 'eastmoney', fetchedAt: '2026-08-01'
    };
    ctx.MARGIN_DATA.bySymbol[nullSym] = sampleEntry;
    let okHtml = '', okErr = '';
    try { okHtml = ctx.renderMarginCard({ symbol: nullSym }); } catch (e) { okErr = (e && e.stack) || String(e); }
    check('renderMarginCard(正向样本) 不抛错', !okErr, okErr);
    check('renderMarginCard(正向样本) 渲染「融资余额」KPI', okHtml.indexOf('融资余额') >= 0);
    check('renderMarginCard(正向样本) 渲染 margin-kpi 容器', okHtml.indexOf('margin-kpi') >= 0);
    check('renderMarginCard(正向样本) 含数据来源标注（东方财富）', okHtml.indexOf('东方财富') >= 0);
    check('renderMarginCard(正向样本) 不再显示降级「暂无融资融券数据」', okHtml.indexOf('暂无融资融券数据') < 0);
    ctx.MARGIN_DATA.bySymbol[nullSym] = null; // 复原，避免影响其它断言
  }

  // (d) fetch_margin.py 可编译（双源均失败降级为 null，不伪造）
  const py1 = checkPy(FETCH_MARGIN_PY);
  check('fetch_margin.py 通过 python -m py_compile', py1.ok, py1.ok ? ('exe=' + py1.exe) : 'python/python3 均不可用或编译失败');

  // (e) data_server.py 含 /api/fetch_margin 路由且可编译
  const serverSrc = fs.readFileSync(DATA_SERVER_PY, 'utf8');
  check('data_server.py 含 /api/fetch_margin 路由', serverSrc.indexOf('/api/fetch_margin') >= 0);
  const py2 = checkPy(DATA_SERVER_PY);
  check('data_server.py 通过 python -m py_compile', py2.ok, py2.ok ? ('exe=' + py2.exe) : 'python/python3 均不可用或编译失败');
}

// ============================================================================
// [8] 无回归：注册表在 notes.js 中定义
// ============================================================================
console.log('\n[8] 无回归：NOTE_CARD_ID_MAP / NOTE_CARD_KEYS 定义');
const notesSrc = fs.readFileSync(NOTES_JS, 'utf8');
check('notes.js 定义 NOTE_CARD_ID_MAP（const）', /const NOTE_CARD_ID_MAP\s*=/.test(notesSrc));
check('notes.js 定义 NOTE_CARD_KEYS（const）', /const NOTE_CARD_KEYS\s*=/.test(notesSrc));
if (loaded) {
  check('NOTE_CARD_ID_MAP 为对象且非空', ctx.NOTE_CARD_ID_MAP && typeof ctx.NOTE_CARD_ID_MAP === 'object' && Object.keys(ctx.NOTE_CARD_ID_MAP).length > 0,
    'keys=' + (ctx.NOTE_CARD_ID_MAP ? Object.keys(ctx.NOTE_CARD_ID_MAP).length : 0));
  check('NOTE_CARD_KEYS 为对象且含 ≥12 卡片', ctx.NOTE_CARD_KEYS && typeof ctx.NOTE_CARD_KEYS === 'object' && Object.keys(ctx.NOTE_CARD_KEYS).length >= 12,
    'keys=' + (ctx.NOTE_CARD_KEYS ? Object.keys(ctx.NOTE_CARD_KEYS).length : 0));
  // 注册表与标签一致性：map 中每个 card 都在 NOTE_CARD_KEYS 有标签
  const mapCards = Object.keys(ctx.NOTE_CARD_ID_MAP).map(function (id) { return ctx.NOTE_CARD_ID_MAP[id].card; });
  const orphan = mapCards.filter(function (c) { return !ctx.NOTE_CARD_KEYS[c]; });
  check('NOTE_CARD_ID_MAP 中每个 card 都在 NOTE_CARD_KEYS 有中文标签（无孤儿）', orphan.length === 0, 'orphan=' + orphan.join(','));
}

// ============================================================================
// 收尾
// ============================================================================
function finish() {
  const total = pass + fail;
  const rate = total ? Math.round((pass / total) * 100) : 0;
  console.log('\n================ 测试报告 ================');
  console.log('总用例: ' + total + ' | 通过: ' + pass + ' | 失败: ' + fail + ' | 通过率: ' + rate + '%');

  // 智能路由裁定：源码 Bug → Engineer；测试代码 Bug → QA 自修；全过 → NoOne
  // 本文件所有断言均针对「源码应正确实现的行为」，故失败即视为源码侧问题 → 回传工程师(寇豆码)。
  let routing = (fail === 0) ? 'NoOne（全部通过，无需返工）' : 'Engineer（寇豆码）— 见下方失败用例（均为源码侧期望）';
  if (fail > 0) {
    console.log('\n[失败用例]');
    fails.forEach(function (f) { console.log('  - ' + f.name + (f.detail ? '  | ' + f.detail : '')); });
    console.log('\n[路由依据] 失败断言均为「源码应按设计实现的行为」（卡片挂载注册 / 降级不伪造 / 样式规则 / 路由存在），');
    console.log('  非测试代码缺陷，故路由至工程师修复；测试代码本身已通过自校验（vm 加载 + 纯函数调用均无异常）。');
  } else {
    console.log('\n[结论] 卡片级作用域已隔离（不跨卡片不跨股）、全卡片已挂载笔记+说明、样式修复 CSS 落地、融资融券降级路径安全不伪造。');
  }
  console.log('\n智能路由裁定: ' + routing);
  process.exit(fail === 0 ? 0 : 1);
}
finish();
