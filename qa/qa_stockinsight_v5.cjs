'use strict';
/*
 * QA：StockInsight v5 全量独立验证（T1–T14 八类要点）
 * 工程师：寇豆码 | QA：严过关 | 轮次：R1（最多 2 轮）
 * 环境：Node(vm 沙箱) + 最小 DOM/localStorage/Blob/URL mock（无浏览器）
 *
 * 覆盖：
 *  [A] 语法 & 编译（6 JS node --check + 6 PY py_compile）
 *  [B] 数据文件存在 & 全局 const & data_meta 时间戳 & prototype.html 挂载
 *  [C] T1 笔记整体聚合（filterNotesByStock / noteMatchesContext __all__ / openStockNoteDrawer / 卡片级不回归 / detail.js 按钮）
 *  [D] T2/T3 融资融券 3 年（MARGIN_DATA 结构 / renderMarginCard HTML / 空 series 降级）
 *  [E] T4/T5 财报 3 年对比（QUARTERLY_FINANCIALS / renderQuarterlyTrackCard / qtrackDownloadMD）
 *  [F] T6/T7 研报去重+完整（reportType/textKind 非空 / id 唯一 / 渲染与下载不抛错）
 *  [G] T8/T9 新闻合并（NEWS_COUNT 4 桶 / renderNewsModule 4 胶囊+列表+可点链接 / 旧函数已删）
 *  [H] T10 删空模块（sentOverview/sentManual/setManualSentiment/setManualNote 无残留 / renderSentimentPanel 仍含 sentHeat+renderNewsModule；
 *      c088a79 后 sentReports/sentEvents 无源样本卡应已删除，研报改由 renderResearchTrackCard 承载）
 *  [I] T13 样式无重叠（.nc-pills/.nc-item/.nc-item-title/.qtrack-table/.qtrack-rowlabel/.qtrack-col）
 *
 * 智能路由：源码 Bug → 工程师(寇豆码)；测试代码 Bug → 自修；全过 → NoOne。
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { execFileSync } = require('child_process');

const NODE = 'C:\\Users\\honor\\.workbuddy\\binaries\\node\\versions\\22.22.2\\node.exe';
const ROOT = 'D:\\WorkBuddy\\StockInsight';
const JS_DIR = path.join(ROOT, 'js');
const QA_DIR = path.join(ROOT, 'qa');
const THEME_CSS = path.join(ROOT, 'app-theme.css');
const HTML = path.join(ROOT, 'prototype.html');

let pass = 0, fail = 0;
const fails = [];
const infos = [];
function check(name, cond, detail) {
  if (cond) { pass++; console.log('  \u2705 ' + name); }
  else { fail++; fails.push({ name: name, detail: detail || '' }); console.log('  \u274c ' + name + (detail ? ' — ' + detail : '')); }
}
function info(msg) { infos.push(msg); console.log('  \u2139 ' + msg); }

function checkPy(p) {
  for (const exe of ['python', 'python3', 'py']) {
    try { execFileSync(exe, ['-m', 'py_compile', p], { stdio: 'pipe', timeout: 30000 }); return { ok: true, exe: exe }; }
    catch (e) { /* try next */ }
  }
  return { ok: false, exe: '' };
}

// ---------------- 轻量 DOM / Blob / URL mock ----------------
function makeEl(tag) {
  const el = {
    tagName: tag || 'div', _html: '', _outer: undefined, className: '', id: '', style: {},
    children: [], parentNode: null, _q: {}, _listeners: {}, _attrs: {},
    download: '', href: '', src: '',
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
    remove() {},
    getBoundingClientRect() { return { left: 100, top: 100, bottom: 120, right: 200 }; },
    closest() { return null; },
    click() { this._clicked = true; },
    scrollIntoView() {},
    addEventListener() {}, removeEventListener() {}
  };
  Object.defineProperty(el, 'innerHTML', { get() { return this._html; }, set(v) { this._html = String(v); } });
  Object.defineProperty(el, 'outerHTML', { get() { return this._outer !== undefined ? this._outer : ''; }, set(v) { this._outer = String(v); } });
  return el;
}

const localStorageMock = { _d: {}, getItem(k) { return (k in this._d) ? this._d[k] : null; }, setItem(k, v) { this._d[k] = String(v); }, removeItem(k) { delete this._d[k]; } };

const sandbox = {
  console,
  localStorage: localStorageMock,
  document: {
    _byId: {}, _listeners: {},
    getElementById(id) { if (!this._byId[id]) { const e = makeEl('div'); e.id = id; this._byId[id] = e; } return this._byId[id]; },
    createElement(tag) { return makeEl(tag); },
    head: makeEl('head'), body: makeEl('body'),
    addEventListener() {}, removeEventListener() {}
  },
  location: { protocol: 'file:' },
  setTimeout: function () { return 0; }, clearTimeout: function () {},
  requestAnimationFrame: function () { return 0; },
  addEventListener: function () {}, removeEventListener: function () {},
  alert: function () {}, confirm: function () { return true; },
  IntersectionObserver: function () { return { observe() {}, disconnect() {} }; },
  getComputedStyle: function () { return { overflowY: 'auto' }; },
  // Blob / URL 占位：捕获 markdown 内容供断言
  Blob: function (parts, opts) { this.parts = parts; this.type = (opts && opts.type) || ''; sandbox.__lastBlob = (parts || []).join(''); },
  URL: { createObjectURL: function () { return 'blob:fake'; }, revokeObjectURL: function () {} },
  // 预置常见全局，避免未声明变量 ReferenceError
  allStocks: [{ symbol: '002594.SZ', name: '比亚迪' }, { symbol: '600519.SH', name: '贵州茅台' }, { symbol: '600887.SH', name: '伊利股份' }],
  currentStockId: null, currentStock: null, homeView: 'list', real_data: {},
  registerDetailTab: function () {} // 面板自注册 Tab 需 stub
};
sandbox.window = sandbox;
sandbox.globalThis = sandbox;
vm.createContext(sandbox);

function loadInto(filename, exports) {
  const code = fs.readFileSync(filename, 'utf8') + '\n;Object.assign(globalThis, {' + exports + '});';
  vm.runInContext(code, sandbox, { filename: filename });
}
function clearStore() { localStorageMock._d = {}; }

// ============================================================================
// [A] node --check（6 JS）+ py_compile（6 PY）
// ============================================================================
console.log('\n[A] 语法 & 编译检查');
const CHECK_JS = ['notes.js', 'detail.js', 'panels_tech.js', 'panels_fund.js', 'research_track.js', 'panels_sent.js'];
CHECK_JS.forEach(function (f) {
  const p = path.join(JS_DIR, f);
  try { execFileSync(NODE, ['--check', p], { stdio: 'pipe', timeout: 30000 }); check('node --check 通过: js/' + f, true); }
  catch (e) { check('node --check 通过: js/' + f, false, (e.stderr || e.stdout || e.message || '').toString().slice(0, 300)); }
});
const CHECK_PY = ['fetch_margin.py', 'fetch_financials.py', 'fetch_research_reports.py', 'fetch_news_count.py', 'update_all_data.py', 'data_server.py'];
CHECK_PY.forEach(function (f) {
  const p = path.join(ROOT, f);
  const r = checkPy(p);
  check('python -m py_compile 通过: ' + f, r.ok, r.ok ? ('exe=' + r.exe) : 'python/python3/py 均不可用或编译失败');
});

// ============================================================================
// [B] 数据文件存在 & 全局 const & data_meta & prototype.html 挂载
// ============================================================================
console.log('\n[B] 数据文件存在 & 全局 const & 时间戳 & 挂载');
['js/quarterly_financials.js', 'js/research_reports.js', 'js/news_count.js', 'js/margin_data.js', 'js/data_meta.js'].forEach(function (rel) {
  check('数据文件存在: ' + rel, fs.existsSync(path.join(ROOT, rel)));
});

let loadedData = true, loadDataErr = '';
try {
  loadInto(path.join(JS_DIR, 'margin_data.js'), 'MARGIN_DATA');
  loadInto(path.join(JS_DIR, 'quarterly_financials.js'), 'QUARTERLY_FINANCIALS');
  loadInto(path.join(JS_DIR, 'news_count.js'), 'NEWS_COUNT');
  loadInto(path.join(JS_DIR, 'research_reports.js'), 'RESEARCH_REPORTS');
  loadInto(path.join(JS_DIR, 'data_meta.js'), 'DATA_META');
} catch (e) { loadedData = false; loadDataErr = (e && (e.stack || e.message)) || String(e); }
check('5 个数据 JS 加载并暴露全局 const', loadedData, loadDataErr);

const htmlTxt = fs.readFileSync(HTML, 'utf8');
['js/margin_data.js', 'js/quarterly_financials.js', 'js/news_count.js', 'js/research_reports.js', 'js/research_track.js', 'js/data_meta.js', 'js/panels_fund.js', 'js/panels_sent.js', 'js/panels_tech.js', 'js/notes.js', 'js/detail.js']
  .forEach(function (s) { check('prototype.html 挂载 ' + s + '（无误删）', htmlTxt.indexOf(s) >= 0); });
const emptySrc = (htmlTxt.match(/<script src="">/g) || []);
check('prototype.html 无空 src 的 <script>', emptySrc.length === 0, 'empty=' + emptySrc.length);

if (loadedData) {
  check('MARGIN_DATA 全局定义', !!sandbox.MARGIN_DATA);
  check('QUARTERLY_FINANCIALS 全局定义', !!sandbox.QUARTERLY_FINANCIALS);
  check('NEWS_COUNT 全局定义', !!sandbox.NEWS_COUNT);
  check('RESEARCH_REPORTS 全局定义', !!sandbox.RESEARCH_REPORTS);
  const dm = sandbox.DATA_META && sandbox.DATA_META.generatedAt;
  check('DATA_META.generatedAt 为 2026-08-03 附近（非 null）', !!dm && typeof dm === 'string' && dm.slice(0, 10) === '2026-08-03', 'generatedAt=' + dm);
}

// ============================================================================
// [C] T1 笔记整体聚合
// ============================================================================
console.log('\n[C] T1 笔记整体聚合（filterNotesByStock / noteMatchesContext __all__ / openStockNoteDrawer / 卡片级不回归）');
let loadedNotes = true, notesErr = '';
try {
  loadInto(path.join(JS_DIR, 'notes.js'),
    'filterNotesByStock, openStockNoteDrawer, openCardNoteDrawer, noteMatchesContext, getNoteCount, getNoteCountForStock, loadNotes, saveNotes, noteEscape, NOTE_STORE_KEY, NOTE_CARD_KEYS, NOTE_CARD_ID_MAP, NOTE_MODULES, NOTE_TYPE_STOCK');
} catch (e) { loadedNotes = false; notesErr = (e && (e.stack || e.message)) || String(e); }
check('notes.js 加载并暴露纯函数', loadedNotes, notesErr);

let loadedDetail = true, detailErr = '', detailSrc = '';
try {
  detailSrc = fs.readFileSync(path.join(JS_DIR, 'detail.js'), 'utf8');
  // detail.js 仅函数/常量定义，vm 加载（不调用重渲染）验证可解析
  vm.runInContext(detailSrc, sandbox, { filename: 'detail.js' });
} catch (e) { loadedDetail = false; detailErr = (e && (e.stack || e.message)) || String(e); }
check('detail.js 可加载（vm 解析无异常）', loadedDetail, detailErr);

if (loadedNotes) {
  const SYM = '002594.SZ';
  const OTHER = '600519.SH';
  const testNotes = [
    { id: 'n1', type: 'stock', symbol: SYM, module: 'tech', cardId: 'tech:momentum', content: '动量笔记', updatedAt: 100 },
    { id: 'n2', type: 'stock', symbol: SYM, module: 'tech', cardId: 'tech:signal', content: '方向笔记', updatedAt: 200 },
    { id: 'n3', type: 'stock', symbol: SYM, module: 'fund', cardId: '', content: '板块级财报笔记', updatedAt: 300 },
    { id: 'n4', type: 'stock', symbol: SYM, module: 'sentiment', cardId: 'sent:news', content: '新闻笔记', updatedAt: 400 },
    { id: 'n5', type: 'stock', symbol: SYM, module: '', cardId: '', content: '老笔记无module无cardId', updatedAt: 500 },
    { id: 'n6', type: 'stock', symbol: OTHER, module: 'tech', cardId: 'tech:momentum', content: '其它股票', updatedAt: 600 }
  ];
  clearStore();
  sandbox.saveNotes(testNotes);

  const all = sandbox.filterNotesByStock(SYM);
  check('filterNotesByStock(002594.SZ) 返回该股全部笔记（=5）', all.length === 5, 'len=' + all.length);

  // 卡片级计数之和（仅含 cardId 命中的）：tech:momentum=1, tech:signal=1, sentiment:sent:news=1, fund 板块级=1(n3) => 4
  const cardSum =
    sandbox.getNoteCount('tech', SYM, 'tech:momentum') +
    sandbox.getNoteCount('tech', SYM, 'tech:signal') +
    sandbox.getNoteCount('sentiment', SYM, 'sent:news') +
    sandbox.getNoteCount('fund', SYM, '');
  check('filterNotesByStock 数量(5) ≥ 卡片级计数之和(4)', all.length >= cardSum, 'all=' + all.length + ' cardSum=' + cardSum);

  // noteMatchesContext module='__all__' && !cardId && symbol → 命中跨卡片笔记
  check('noteMatchesContext(__all__,002594.SZ,"") 命中 tech:momentum 笔记', sandbox.noteMatchesContext(testNotes[0], '__all__', SYM, '') === true);
  check('noteMatchesContext(__all__,002594.SZ,"") 命中 老笔记无module', sandbox.noteMatchesContext(testNotes[4], '__all__', SYM, '') === true);
  check('noteMatchesContext(__all__,002594.SZ,"") 不命中 其它股票', sandbox.noteMatchesContext(testNotes[5], '__all__', SYM, '') === false);
  check('noteMatchesContext(__all__,002594.SZ,"") 不命中 __all__ 通配 symbol', sandbox.noteMatchesContext(testNotes[0], '__all__', '__all__', '') === false);

  // openStockNoteDrawer 不抛错
  let drawerErr = '';
  try { sandbox.openStockNoteDrawer(SYM); } catch (e) { drawerErr = (e && e.stack) || String(e); }
  check('openStockNoteDrawer(002594.SZ) 不抛错', !drawerErr, drawerErr);

  // 卡片级（带 cardId）仍只显示本卡片（不回归）
  check('卡片级 getNoteCount(tech,002594.SZ,tech:momentum) == 1（不串卡片）', sandbox.getNoteCount('tech', SYM, 'tech:momentum') === 1);
  check('卡片级不含其它股票 tech:momentum', sandbox.getNoteCount('tech', SYM, 'tech:momentum') === 1 && sandbox.getNoteCount('tech', OTHER, 'tech:momentum') === 1);
  check('getNoteCountForStock(002594.SZ) == 5（detail 按钮计数）', sandbox.getNoteCountForStock(SYM) === 5, '=' + sandbox.getNoteCountForStock(SYM));
}
if (loadedDetail) {
  check('detail.js 含「全部笔记」按钮（📒/📝 全部笔记）', detailSrc.indexOf('全部笔记') >= 0);
  check('detail.js 按钮 onclick=openStockNoteDrawer', detailSrc.indexOf('openStockNoteDrawer(') >= 0);
}

// ============================================================================
// [D] T2/T3 融资融券 3 年
// ============================================================================
console.log('\n[D] T2/T3 融资融券 3 年（MARGIN_DATA / renderMarginCard / 降级）');
let loadedTech = true, techErr = '';
try {
  loadInto(path.join(JS_DIR, 'panels_tech.js'), 'renderMarginCard, marginExchangeTag, marginKV, marginMoney');
} catch (e) { loadedTech = false; techErr = (e && (e.stack || e.message)) || String(e); }
check('panels_tech.js 加载并暴露 renderMarginCard', loadedTech, techErr);

if (loadedData && loadedTech) {
  const entry = sandbox.MARGIN_DATA.bySymbol && sandbox.MARGIN_DATA.bySymbol['002594.SZ'];
  check('MARGIN_DATA.bySymbol["002594.SZ"] 存在', !!entry);
  if (entry) {
    check('series.length ≥ 30（3 年月度采样）', Array.isArray(entry.series) && entry.series.length >= 30, 'len=' + (entry.series ? entry.series.length : 'n/a'));
    const rz = entry.latest && entry.latest.rz_ratio;
    check('latest.rz_ratio 为数值且 2.25 附近（1.5~3.0）', typeof rz === 'number' && isFinite(rz) && rz > 1.5 && rz < 3.0, 'rz_ratio=' + rz);
    check('series 元素含 rz_ratio 字段', entry.series.some(function (p) { return p.rz_ratio != null; }));
  }
  // 正向渲染
  let html = '', err = '';
  try { html = sandbox.renderMarginCard({ symbol: '002594.SZ' }); } catch (e) { err = (e && e.stack) || String(e); }
  check('renderMarginCard(002594.SZ) 不抛错', !err, err);
  check('renderMarginCard HTML 含「融资余额占流通市值比例」', html.indexOf('融资余额占流通市值比例') >= 0, 'len=' + html.length);
  check('renderMarginCard HTML 含「akshare」来源标注', html.indexOf('akshare') >= 0);
  check('renderMarginCard HTML 含 margin-kpis 容器', html.indexOf('margin-kpis') >= 0);
  // 无数据降级
  let noData = '';
  try { noData = sandbox.renderMarginCard({ symbol: '999999.X' }); } catch (e) { noData = 'ERR:' + (e && e.message); }
  check('renderMarginCard(无数据 symbol) 不抛错并降级', !String(noData).startsWith('ERR') && noData.indexOf('暂无融资融券数据') >= 0);
  // 空 series 降级不崩
  if (entry) {
    const orig = sandbox.MARGIN_DATA.bySymbol['002594.SZ'];
    sandbox.MARGIN_DATA.bySymbol['002594.SZ'] = { latest: orig.latest, series: [], fetchedAt: 'x' };
    let deg = '';
    try { deg = sandbox.renderMarginCard({ symbol: '002594.SZ' }); } catch (e) { deg = 'ERR:' + (e && e.message); }
    check('renderMarginCard(空 series) 不抛错（降级）', !String(deg).startsWith('ERR'), deg);
    sandbox.MARGIN_DATA.bySymbol['002594.SZ'] = orig;
  }
}

// ============================================================================
// [E] T4/T5 财报 3 年对比
// ============================================================================
console.log('\n[E] T4/T5 财报 3 年对比（QUARTERLY_FINANCIALS / renderQuarterlyTrackCard / qtrackDownloadMD）');
let loadedFund = true, fundErr = '';
try {
  // panels.js 提供 fmtNum/opEsc 等共享工具；research_track.js 提供 rtEsc
  loadInto(path.join(JS_DIR, 'panels.js'), 'fmtNum, opEsc, renderPlaceholderCard');
  loadInto(path.join(JS_DIR, 'research_track.js'), 'rtEsc');
  loadInto(path.join(JS_DIR, 'panels_fund.js'), 'renderQuarterlyTrackCard, qtrackDownloadMD, buildDisclosureLink, yoyCls, _qtrackNarr, qtrackToggleMode');
} catch (e) { loadedFund = false; fundErr = (e && (e.stack || e.message)) || String(e); }
check('panels_fund.js 加载并暴露渲染函数', loadedFund, fundErr);

if (loadedData && loadedFund) {
  const qf = sandbox.QUARTERLY_FINANCIALS.bySymbol && sandbox.QUARTERLY_FINANCIALS.bySymbol['002594.SZ'];
  check('QUARTERLY_FINANCIALS.bySymbol["002594.SZ"] 为数组', Array.isArray(qf));
  if (Array.isArray(qf) && qf.length) {
    const r0 = qf[0];
    check('财报元素含 net_profit_yi', 'net_profit_yi' in r0);
    check('财报元素含 yoy_revenue', 'yoy_revenue' in r0);
    check('财报元素含 yoy_profit', 'yoy_profit' in r0);
    check('财报元素含 op_cf 字段（允许 null）', 'net_cash_flow_operate_yi' in r0);
    check('财报元素含 asset_liab_ratio（允许 null）', 'asset_liab_ratio' in r0);
    check('财报元素含 period & report_date', 'period' in r0 && 'report_date' in r0, 'period=' + r0.period);
  }
  let html = '', err = '';
  try { html = sandbox.renderQuarterlyTrackCard({ symbol: '002594.SZ' }); } catch (e) { err = (e && e.stack) || String(e); }
  check('renderQuarterlyTrackCard(002594.SZ) 不抛错', !err, err);
  check('HTML 含每期「营收(亿)」', html.indexOf('营收(亿)') >= 0);
  check('HTML 含「净利润(亿)」', html.indexOf('净利润(亿)') >= 0);
  check('HTML 含同比% 标记（含 "%"）', html.indexOf('%') >= 0);
  check('HTML 含对比表容器 .qtrack-table', html.indexOf('qtrack-table') >= 0);
  // 按钮 onclick 与 qtrackDownloadMD 签名一致
  const m = html.match(/qtrackDownloadMD\('002594\.SZ','([^']+)'\)/);
  check('renderQuarterlyTrackCard 生成 qtrackDownloadMD(符号,期) 按钮', !!m, 'match=' + (m ? m[0] : 'none'));

  // qtrackDownloadMD 生成 .md（stub Blob 捕获）
  if (m && qf && qf.length) {
    const period = m[1];
    let dlErr = '';
    sandbox.__lastBlob = '';
    try { sandbox.qtrackDownloadMD('002594.SZ', period); } catch (e) { dlErr = (e && e.stack) || String(e); }
    check('qtrackDownloadMD(符号,期) 不抛错', !dlErr, dlErr);
    const md = sandbox.__lastBlob || '';
    check('qtrackDownloadMD 生成 markdown 含「营收」', md.indexOf('营收') >= 0, 'md.len=' + md.length);
    check('qtrackDownloadMD 生成 markdown 含「净利润」', md.indexOf('净利润') >= 0);
    check('qtrackDownloadMD 生成 markdown 含「现金流」', md.indexOf('现金流') >= 0);
    check('qtrackDownloadMD 生成 markdown 含「资产负债率」', md.indexOf('资产负债率') >= 0);
  }
}

// ============================================================================
// [F] T6/T7 研报去重+完整
// ============================================================================
console.log('\n[F] T6/T7 研报去重+完整（reportType/textKind 非空 / id 唯一 / 渲染与下载）');
let loadedRT = true, rtErr = '';
try {
  // research_track.js 已在 [E] 加载（提供 rtEsc / renderResearchTrackCard / rtInstitutionGroupHTML / rtDownloadDoc）
} catch (e) { loadedRT = false; rtErr = String(e); }
check('research_track.js 已加载（renderResearchTrackCard 等可用）', typeof sandbox.renderResearchTrackCard === 'function' && typeof sandbox.rtInstitutionGroupHTML === 'function' && typeof sandbox.rtDownloadDoc === 'function', rtErr);

if (loadedData && typeof sandbox.renderResearchTrackCard === 'function') {
  const RR = sandbox.RESEARCH_REPORTS;
  let allReports = [];
  let badType = 0, badKind = 0, badDedup = 0, dupId = 0;
  const tqMultiplicity = {};
  Object.keys(RR.bySymbol).forEach(function (sym) {
    const ent = RR.bySymbol[sym];
    const arr = (ent && ent.reports) || [];
    const ids = {};
    arr.forEach(function (r) {
      allReports.push({ sym: sym, r: r });
      if (!r.reportType || !String(r.reportType).trim()) badType++;
      if (!r.textKind || !String(r.textKind).trim()) badKind++;
      const dk = r.dedupKey || '';
      const p = dk.split('|');
      const ik = p[0] + '|' + (p[1] || '?');
      tqMultiplicity[sym + ' ' + ik] = (tqMultiplicity[sym + ' ' + ik] || 0) + 1;
      if (!r.id) badDedup++;
      else { if (ids[r.id]) dupId++; ids[r.id] = 1; }
    });
  });
  check('全部研报 reportType 非空', badType === 0, 'bad=' + badType);
  check('全部研报 textKind 非空（原文摘要/全文标注）', badKind === 0, 'bad=' + badKind);
  check('研报 id 唯一（无同一 report 重复存储）', dupId === 0, 'dupId=' + dupId);

  // 样本股研报覆盖（数据感知化断言）
  // 原断言写死「002594.SZ 含天风 / 600887.SH 含高盛」——那是 0868617「全量宇宙数据再生」
  // 之前的快照事实。再生后覆盖从 16 只扩到 65 只，且 publishTime 解析 bug 修复使召回集变化，
  // 各股实际命中的机构组合随抓取结果浮动（实测 002594.SZ = 华泰/高盛/中金/招商/小摩，
  // 600887.SH = 中信/瑞银/大摩）。把自动生成数据的某一版快照钉死在断言里，每次重抓都会假红，
  // 故改为校验「结构不变量」：有数据、机构落在白名单内、关键字段齐全；实际机构组合仅记录不断言。
  const e2594 = RR.bySymbol['002594.SZ'] ? RR.bySymbol['002594.SZ'].reports : [];
  const e600887 = RR.bySymbol['600887.SH'] ? RR.bySymbol['600887.SH'].reports : [];
  const instWhitelist = (RR.meta && RR.meta.defaultInstitutions) || [];
  check('RESEARCH_REPORTS.meta.defaultInstitutions 为非空机构白名单', instWhitelist.length > 0,
    'whitelist=' + JSON.stringify(instWhitelist));

  [['002594.SZ', e2594], ['600887.SH', e600887]].forEach(function (pair) {
    const sym = pair[0], list = pair[1];
    check(sym + ' 研报非空', list.length > 0, 'count=' + list.length);
    if (!list.length) return;
    const insts = list.map(function (r) { return r.institution; }).filter(Boolean);
    check(sym + ' 每条研报均有 institution', insts.length === list.length,
      '缺 institution 条数=' + (list.length - insts.length));
    const outside = insts.filter(function (i) { return instWhitelist.indexOf(i) < 0; });
    check(sym + ' 机构均落在 defaultInstitutions 白名单内', outside.length === 0,
      '白名单外: ' + JSON.stringify(Array.from(new Set(outside))));
    check(sym + ' 每条研报均有 period 与 id',
      list.every(function (r) { return !!r.period && !!r.id; }));
    info(sym + ' 实际命中机构（随抓取浮动，仅记录不断言）: ' +
      JSON.stringify(Array.from(new Set(insts))));
  });

  // 渲染不抛错 + source.url 存在时 HTML 含链接
  let rHtml = '', rErr = '';
  try { rHtml = sandbox.renderResearchTrackCard({ symbol: '002594.SZ' }); } catch (e) { rErr = (e && e.stack) || String(e); }
  check('renderResearchTrackCard(002594.SZ) 不抛错', !rErr, rErr);
  check('renderResearchTrackCard HTML 含「研报跟踪」标题', rHtml.indexOf('研报跟踪') >= 0);

  // source.url 链接在研报详情抽屉（openResearchDrawer）内渲染：取一条带 url 的研报，打开抽屉并校验 DOM 含 a href=url
  const linkReport = e2594.filter(function (r) { return r.source && r.source.url; })[0] || e2594[0];
  let drawerErr = '';
  sandbox.document.body.children = sandbox.document.body.children.filter(function (c) { return c.className !== 'rt-drawer' && c.className !== 'rt-drawer-overlay'; });
  try { sandbox.openResearchDrawer(linkReport); } catch (e) { drawerErr = (e && e.stack) || String(e); }
  check('openResearchDrawer(带 url 研报) 不抛错', !drawerErr, drawerErr);
  const drawer = sandbox.document.body.children.filter(function (c) { return c.className === 'rt-drawer'; })[0];
  const di = drawer ? drawer.innerHTML : '';
  check('source.url 存在时抽屉 HTML 含可点链接（a href）', di.indexOf('href="') >= 0, 'di.len=' + di.length);
  if (linkReport && linkReport.source && linkReport.source.url) {
    check('抽屉链接指向 source.url', di.indexOf(linkReport.source.url) >= 0, 'url=' + linkReport.source.url);
  }
  // 机构分组渲染：取该股实际存在的第一个机构（原写死「天风」，再生后 002594.SZ 已无天风，
  // 会退化成对空数组渲染、断言形同虚设）。
  const grpInst = (e2594.filter(function (r) { return !!r.institution; })[0] || {}).institution || '';
  const grpList = e2594.filter(function (r) { return r.institution === grpInst; });
  check('002594.SZ 可取到用于分组渲染的机构样本', !!grpInst && grpList.length > 0, 'inst=' + grpInst + ' n=' + grpList.length);
  let gHtml = '', gErr = '';
  try { gHtml = sandbox.rtInstitutionGroupHTML('002594.SZ', grpInst, grpList); } catch (e) { gErr = (e && e.stack) || String(e); }
  check('rtInstitutionGroupHTML(' + grpInst + ') 不抛错', !gErr, gErr);
  check('rtInstitutionGroupHTML 产物含该机构名', gHtml.indexOf(grpInst) >= 0, 'inst=' + grpInst);

  // rtDownloadDoc 生成 .md 不抛错（stub Blob/URL）
  let dErr = '';
  sandbox.__lastBlob = '';
  try { sandbox.rtDownloadDoc(e2594[0]); } catch (e) { dErr = (e && e.stack) || String(e); }
  check('rtDownloadDoc(report) 不抛错（stub Blob/URL）', !dErr, dErr);

  // 设计层去重语义说明（informational）：按 (机构,季度) 的 multiplicity
  // 举例键改为按实际重复数取 Top3（原写死 600887.SH 高盛|26Q2 / 002594.SZ 天风|25Q4，
  // 数据再生后这两个组合已不存在，恒打印 0，读者会误以为"没有重复"）。
  const multKeys = Object.keys(tqMultiplicity);
  const maxMult = multKeys.length ? Math.max.apply(null, multKeys.map(function (k) { return tqMultiplicity[k]; })) : 0;
  const topMult = multKeys.sort(function (a, b) { return tqMultiplicity[b] - tqMultiplicity[a]; }).slice(0, 3)
    .map(function (k) { return k + '=' + tqMultiplicity[k]; }).join('、');
  info('研报去重语义：fetch_research_reports.py 按 (机构|期|归一标题)+同docId 去重，保留同一机构同季度的不同研报；' +
    '当前 (机构,季度) 最大重复数=' + maxMult + '（Top3：' + (topMult || '无') + '）。' +
    '注：团队稿期望「同机构同季度仅 1 条」较此更严格，需确认是否要改 fetch 去重键。');
}

// ============================================================================
// [G] T8/T9 新闻合并
// ============================================================================
console.log('\n[G] T8/T9 新闻合并（NEWS_COUNT 4 桶 / renderNewsModule / 旧函数已删）');
let loadedSent = true, sentErr = '';
try {
  loadInto(path.join(JS_DIR, 'panels_sent.js'), 'renderNewsModule, renderSentimentPanel');
} catch (e) { loadedSent = false; sentErr = (e && (e.stack || e.message)) || String(e); }
check('panels_sent.js 加载并暴露渲染函数', loadedSent, sentErr);

if (loadedData && loadedSent) {
  const nc = sandbox.NEWS_COUNT.bySymbol && sandbox.NEWS_COUNT.bySymbol['002594.SZ'];
  check('NEWS_COUNT.bySymbol["002594.SZ"] 存在', !!nc);
  if (nc && nc.counts) {
    const c = nc.counts;
    check('counts 四桶 d7/d30/d90/d365 齐全且为数值',
      typeof c.d7 === 'number' && typeof c.d30 === 'number' && typeof c.d90 === 'number' && typeof c.d365 === 'number',
      JSON.stringify(c));
    check('items 含 url 字段', Array.isArray(nc.items) && nc.items.length > 0 && !!nc.items[0].url, 'items=' + (nc.items ? nc.items.length : 0));
  }
  let html = '', err = '';
  try { html = sandbox.renderNewsModule({ symbol: '002594.SZ' }); } catch (e) { err = (e && e.stack) || String(e); }
  check('renderNewsModule(002594.SZ) 不抛错', !err, err);
  check('HTML 含 4 胶囊（7天内/30天内/90天内/365天内）',
    html.indexOf('7天内') >= 0 && html.indexOf('30天内') >= 0 && html.indexOf('90天内') >= 0 && html.indexOf('365天内') >= 0);
  check('HTML 含新闻列表 .nc-list', html.indexOf('nc-list') >= 0);
  check('HTML 含可点原文链接（a href）', html.indexOf('href=') >= 0);
  check('HTML 含 .nc-pills 容器', html.indexOf('nc-pills') >= 0);
  check('renderNewsModule 输出含新闻模块卡片 id="sentNewsModule"', html.indexOf('id="sentNewsModule"') >= 0);

  // 旧函数已删：renderNewsCountCard 不再定义
  const sentSrc = fs.readFileSync(path.join(JS_DIR, 'panels_sent.js'), 'utf8');
  check('panels_sent.js 不再定义 renderNewsCountCard', !/function\s+renderNewsCountCard\s*\(/.test(sentSrc));
}

// ============================================================================
// [H] T10 删空模块
// ============================================================================
console.log('\n[H] T10 删空模块（sentOverview/sentManual/setManualSentiment/setManualNote 无残留 / renderSentimentPanel 仍含三模块）');
if (loadedSent) {
  const sentSrc = fs.readFileSync(path.join(JS_DIR, 'panels_sent.js'), 'utf8');
  // 仅匹配「函数定义/调用」（开括号），忽略注释中的中文提及（如「情绪概览(sentOverview)」）
  check('panels_sent.js 无 sentOverview 定义/调用残留', !/sentOverview\s*\(/.test(sentSrc));
  check('panels_sent.js 无 sentManual 定义/调用残留', !/sentManual\s*\(/.test(sentSrc));
  check('panels_sent.js 无 setManualSentiment 定义/调用残留', !/setManualSentiment\s*\(/.test(sentSrc));
  check('panels_sent.js 无 setManualNote 定义/调用残留', !/setManualNote\s*\(/.test(sentSrc));
  check('renderSentimentPanel 函数定义存在', typeof sandbox.renderSentimentPanel === 'function');
  check('renderSentimentPanel 仍含 热度总览(sentHeat)', sentSrc.indexOf('id="sentHeat"') >= 0);
  check('renderSentimentPanel 仍含 renderNewsModule(s) 新闻模块', sentSrc.indexOf('renderNewsModule(s)') >= 0);
  // c088a79「删除无源样本模块」已移除 sentReports 研报摘要样本卡（理由：无真实卖方数据源，
  // 真实研报统一走底部「研报跟踪」renderResearchTrackCard）。原「仍含 sentReports」断言随之
  // 反转为「不得再有」，防止无源样本卡回流冒充实时能力。
  check('renderSentimentPanel 不再含 研报摘要样本卡(sentReports)', sentSrc.indexOf('id="sentReports"') < 0);
  check('renderSentimentPanel 不再含 舆论事件样本卡(sentEvents)', sentSrc.indexOf('id="sentEvents"') < 0);
  check('研报改由「研报跟踪」真实模块承载(renderResearchTrackCard)', sentSrc.indexOf('renderResearchTrackCard') >= 0);
}

// ============================================================================
// [I] T13 样式无重叠
// ============================================================================
console.log('\n[I] T13 样式无重叠（app-theme.css）');
const css = fs.readFileSync(THEME_CSS, 'utf8');
check('.nc-pills 含 flex-wrap（换行不溢出）', /\.nc-pills\{[^}]*flex-wrap/.test(css));
check('.nc-item 含 justify-content:space-between（标题/元信息两端对齐）', /\.nc-item\{[^}]*justify-content:space-between/.test(css));
check('.nc-item-title 含 min-width:0（断词安全）', /\.nc-item-title\{[^}]*min-width:0/.test(css));
check('.qtrack-table 含 overflow-x:auto（横向滚动）', /\.qtrack-table\{[^}]*overflow-x:auto/.test(css));
check('.qtrack-rowlabel 含 position:sticky;left:0（首列固定）', /\.qtrack-rowlabel\{[^}]*position:sticky/.test(css));
check('.qtrack-col 含 min-width:96px（列宽一致）', /\.qtrack-col\{[^}]*min-width:96px/.test(css));

// ============================================================================
// 收尾 & 路由裁定
// ============================================================================
function finish() {
  const total = pass + fail;
  const rate = total ? Math.round((pass / total) * 100) : 0;
  console.log('\n================ 测试报告 ================');
  console.log('总用例: ' + total + ' | 通过: ' + pass + ' | 失败: ' + fail + ' | 通过率: ' + rate + '%');
  infos.forEach(function (m) { console.log('  \u2139 ' + m); });

  let routing = 'NoOne（全部通过，无需返工）';
  if (fail > 0) {
    console.log('\n[失败用例]');
    fails.forEach(function (f) { console.log('  - ' + f.name + (f.detail ? '  | ' + f.detail : '')); });
    routing = 'Engineer（寇豆码）— 见上方失败用例（均为源码应按设计实现的行为）';
  }
  console.log('\n智能路由裁定: ' + routing);
  console.log(fail === 0
    ? '\n结论：笔记聚合 / 融资融券3年 / 财报对比 / 研报去重 / 新闻合并 / 删空模块 / 样式无重叠 / 全量数据 均验证通过。'
    : '\n结论：存在源码侧失败，已路由至工程师修复（测试代码本身经 vm 加载与纯函数调用自校验无异常）。');
  process.exit(fail === 0 ? 0 : 1);
}
finish();
