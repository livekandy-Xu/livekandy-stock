'use strict';
/*
 * 工程师自测（寇豆码）：
 *   改动1 — 笔记徽标计数 BUG 修复（js/notes.js updateCardBadge 漏传 cardId）
 *   改动2 — 融资融券图表逐点 hover（js/panels_tech.js 加 data-tip 命中圆）
 * 环境：Node 22 vm 沙箱 + 最小 DOM / localStorage mock（无浏览器）
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = 'D:\\WorkBuddy\\StockInsight';
const JS_DIR = path.join(ROOT, 'js');

let pass = 0, fail = 0;
const fails = [];
function check(name, cond, detail) {
  if (cond) { pass++; console.log('  \u2705 ' + name); }
  else { fail++; fails.push(name + (detail ? ' — ' + detail : '')); console.log('  \u274c ' + name + (detail ? ' — ' + detail : '')); }
}

// ---------------- 最小 DOM mock（够 notes.js 徽标路径用） ----------------
function makeEl(tag) {
  const el = {
    tagName: (tag || 'div').toUpperCase(),
    _attrs: {},
    _classes: {},
    textContent: '',
    innerHTML: '',
    style: {},
    children: [],
    parentNode: null,
    id: '',
    className: '',
    getAttribute(k) { return Object.prototype.hasOwnProperty.call(this._attrs, k) ? this._attrs[k] : null; },
    setAttribute(k, v) { this._attrs[k] = String(v); },
    removeAttribute(k) { delete this._attrs[k]; },
    appendChild(c) { this.children.push(c); c.parentNode = this; return c; },
    insertBefore(c) { this.children.unshift(c); c.parentNode = this; return c; },
    removeChild(c) { this.children = this.children.filter(x => x !== c); return c; },
    remove() { if (this.parentNode) this.parentNode.removeChild(this); },
    insertAdjacentHTML(pos, html) { this.innerHTML += html; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    addEventListener() {},
    focus() {}
  };
  el.classList = {
    add(c) { el._classes[c] = true; },
    remove(c) { delete el._classes[c]; },
    contains(c) { return !!el._classes[c]; },
    toggle(c, on) { if (on) el._classes[c] = true; else delete el._classes[c]; return !!el._classes[c]; }
  };
  return el;
}

// 注册表：测试用「已挂载徽标」集合，document.querySelectorAll 从中按属性过滤
const REGISTERED_BADGES = [];
function makeBadge(module, symbol, cardId) {
  const b = makeEl('span');
  b.className = 'note-card-badge';
  b.setAttribute('data-note-module', module);
  b.setAttribute('data-note-symbol', symbol);
  b.setAttribute('data-note-card', cardId);
  REGISTERED_BADGES.push(b);
  return b;
}

// 解析形如 .note-card-badge[data-note-module="x"][data-note-symbol="y"] 的选择器
function selectBadges(sel) {
  if (sel.indexOf('.note-card-badge') < 0) return [];
  const want = {};
  const re = /\[([a-z-]+)="([^"]*)"\]/g;
  let m;
  while ((m = re.exec(sel)) !== null) want[m[1]] = m[2];
  return REGISTERED_BADGES.filter(b => Object.keys(want).every(k => (b.getAttribute(k) || '') === want[k]));
}

const store = {};
const localStorageMock = {
  getItem(k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
  setItem(k, v) { store[k] = String(v); },
  removeItem(k) { delete store[k]; },
  clear() { Object.keys(store).forEach(k => delete store[k]); }
};

const documentMock = {
  head: makeEl('head'),
  body: makeEl('body'),
  createElement: makeEl,
  getElementById() { return null; },
  querySelector() { return null; },
  querySelectorAll(sel) { const r = selectBadges(sel); r.forEach = Array.prototype.forEach.bind(r); return r; },
  addEventListener() {}
};

const sandbox = {
  console, document: documentMock, localStorage: localStorageMock,
  setTimeout, clearTimeout, Math, Date, JSON, isNaN, Number, String, Array, Object,
  alert() {}, confirm() { return true; }
};
sandbox.window = sandbox;
sandbox.globalThis = sandbox;
vm.createContext(sandbox);

function loadInto(file, exposeList) {
  const src = fs.readFileSync(file, 'utf8');
  const tail = exposeList
    ? '\n;(function(){[' + exposeList.split(',').map(s => "'" + s.trim() + "'").join(',') +
      '].forEach(function(n){ try { if (typeof eval(n) !== "undefined") globalThis[n] = eval(n); } catch(e){} });})();'
    : '';
  vm.runInContext(src + tail, sandbox, { filename: file });
}

console.log('=== 工程师自测：笔记徽标计数修复 + 融资融券 hover ===');

// ============================================================================
// [0] 语法检查
// ============================================================================
console.log('\n[0] node --check 语法检查');
const { execFileSync } = require('child_process');
['notes.js', 'panels_tech.js', 'tooltips.js', 'panels.js'].forEach(function (f) {
  let ok = true, err = '';
  try { execFileSync(process.execPath, ['--check', path.join(JS_DIR, f)], { stdio: 'pipe' }); }
  catch (e) { ok = false; err = String(e.stderr || e.message).slice(0, 200); }
  check('语法 OK: js/' + f, ok, err);
});

// ============================================================================
// [1] 改动1：笔记徽标 cardId 维度计数
// ============================================================================
console.log('\n[1] 改动1 — updateCardBadge / refreshNoteBadges 按 cardId 计数');
let ok1 = true, err1 = '';
try {
  loadInto(path.join(JS_DIR, 'notes.js'),
    'updateCardBadge, refreshNoteBadges, getNoteCount, noteQuickSave, loadNotes, saveNotes, ' +
    'noteCardContextHTML, noteMatchesContext, NOTE_STORE_KEY, createNote, renderNotesList');
} catch (e) { ok1 = false; err1 = (e && (e.stack || e.message)) || String(e); }
check('notes.js 加载成功', ok1, err1);

if (ok1) {
  const M = 'detail', SYM = 'X.SH';
  const CARD_A = 'detail:priceBuy', CARD_B = 'detail:priceSell';

  // 同一 (module, symbol) 下两个不同 cardId，各写 1 条笔记
  sandbox.noteQuickSave(M, SYM, '买点笔记 A', [], CARD_A);
  sandbox.noteQuickSave(M, SYM, '卖点笔记 B', [], CARD_B);

  const all = sandbox.loadNotes();
  check('两条笔记已写入存储（总数 2）', all.length === 2, 'len=' + all.length);
  check('getNoteCount 卡片维度 A=1', sandbox.getNoteCount(M, SYM, CARD_A) === 1, String(sandbox.getNoteCount(M, SYM, CARD_A)));
  check('getNoteCount 卡片维度 B=1', sandbox.getNoteCount(M, SYM, CARD_B) === 1, String(sandbox.getNoteCount(M, SYM, CARD_B)));
  check('getNoteCount 模块维度(无 cardId)=2（合计口径，作为对照）', sandbox.getNoteCount(M, SYM, '') === 2, String(sandbox.getNoteCount(M, SYM, '')));

  // 挂两个卡片级徽标 + 一个模块级徽标
  const badgeA = makeBadge(M, SYM, CARD_A);
  const badgeB = makeBadge(M, SYM, CARD_B);
  const badgeMod = makeBadge(M, SYM, '');
  const badgeOther = makeBadge('tech', SYM, 'tech:momentum'); // 不应被选中

  sandbox.refreshNoteBadges(M, SYM);

  check('徽标 A 显示本卡片计数「📝 1」（修复前会是 2）', badgeA.textContent === '📝 1', 'got=' + badgeA.textContent);
  check('徽标 B 显示本卡片计数「📝 1」（修复前会是 2）', badgeB.textContent === '📝 1', 'got=' + badgeB.textContent);
  check('徽标 A/B 互不串数', badgeA.textContent === badgeB.textContent && badgeA.textContent !== '📝 2', 'A=' + badgeA.textContent + ' B=' + badgeB.textContent);
  check('模块级徽标（无 cardId）仍为合计「📝 2」', badgeMod.textContent === '📝 2', 'got=' + badgeMod.textContent);
  check('异模块徽标未被误刷新', badgeOther.textContent === '', 'got=' + badgeOther.textContent);
  check('徽标 A title 为「该卡片笔记（1）」', badgeA.getAttribute('title') === '该卡片笔记（1）', 'got=' + badgeA.getAttribute('title'));
  check('模块级徽标 title 保持「该模块笔记（2）」', badgeMod.getAttribute('title') === '该模块笔记（2）', 'got=' + badgeMod.getAttribute('title'));
  check('有笔记时加 has class', badgeA.classList.contains('has') === true);

  // 再往 A 写一条 → A=2, B 仍 1
  sandbox.noteQuickSave(M, SYM, '买点笔记 A2', [], CARD_A);
  sandbox.refreshNoteBadges(M, SYM);
  check('再写 A 一条后：A=📝 2 / B=📝 1（增量只落本卡片）',
    badgeA.textContent === '📝 2' && badgeB.textContent === '📝 1',
    'A=' + badgeA.textContent + ' B=' + badgeB.textContent);

  // 与「刷新页面」口径（noteCardContextHTML）一致性对齐
  const htmlA = sandbox.noteCardContextHTML(M, SYM, CARD_A);
  const htmlB = sandbox.noteCardContextHTML(M, SYM, CARD_B);
  check('静态注入口径 A 含「📝 2」（与 refresh 后一致）', htmlA.indexOf('>📝 2</span>') > 0, htmlA);
  check('静态注入口径 B 含「📝 1」（与 refresh 后一致）', htmlB.indexOf('>📝 1</span>') > 0, htmlB);
  check('静态注入 HTML 带 data-note-card（refresh 依赖它读 cardId）', htmlA.indexOf('data-note-card="' + CARD_A + '"') > 0);

  // 空徽标元素不崩
  let noThrow = true;
  try { sandbox.updateCardBadge(M, SYM, null); } catch (e) { noThrow = false; }
  check('updateCardBadge(null) 不抛异常', noThrow);
}

// ============================================================================
// [2] 改动2：融资融券 hover data-tip
// ============================================================================
console.log('\n[2] 改动2 — 融资融券图表逐点 data-tip');

// 独立沙箱：仅加载 panels_tech.js（复现既有 QA 的单文件加载方式，验证无 tipAttr 依赖崩溃）
const sb2 = { console, Math, Date, JSON, isNaN, Number, String, Array, Object, document: documentMock };
sb2.window = sb2; sb2.globalThis = sb2;
// 文件底部的注册副作用（非本次改动范围）——给最小 stub，聚焦验证 margin 渲染
sb2.registerDetailTab = function () {};
sb2.setTimeout = setTimeout;
vm.createContext(sb2);

function loadInto2(file, exposeList) {
  const src = fs.readFileSync(file, 'utf8');
  const tail = '\n;(function(){[' + exposeList.split(',').map(s => "'" + s.trim() + "'").join(',') +
    '].forEach(function(n){ try { if (typeof eval(n) !== "undefined") globalThis[n] = eval(n); } catch(e){} });})();';
  vm.runInContext(src + tail, sb2, { filename: file });
}

// 合成 MARGIN_DATA：12 个月末采样
const MONTHS = ['2025-02-28', '2025-03-31', '2025-04-30', '2025-05-30', '2025-06-30', '2025-07-31',
  '2025-08-29', '2025-09-30', '2025-10-31', '2025-11-28', '2025-12-31', '2026-01-30'];
const series = MONTHS.map(function (d, i) {
  return {
    date: d,
    rzye: 1.2e9 + i * 5.5e7,
    rqye: 3.1e7 + i * 1.1e6,
    rzmre: 2.4e8 + i * 9e6,
    rzche: 2.2e8 + i * 8e6,
    rqyl: 1.5e6 + i * 4e4,
    rqmcl: 3.3e5 + i * 7e3,
    rqchl: 3.1e5 + i * 6e3,
    rz_ratio: 2.31 + i * 0.07
  };
});
const latest = series[series.length - 1];

let ok2 = true, err2 = '';
try {
  loadInto2(path.join(JS_DIR, 'panels_tech.js'),
    'renderMarginCard, renderMarginRatioMainChart, renderMarginMiniMulti, marginKV, marginMoney, marginTipAttr, _marginLine');
} catch (e) { ok2 = false; err2 = (e && (e.stack || e.message)) || String(e); }
check('panels_tech.js 单文件加载成功（无 panels.js 时不崩）', ok2, err2);

if (ok2) {
  sb2.MARGIN_DATA = { bySymbol: { 'X.SH': { series: series, latest: latest, fetchedAt: '2026-02-01' } }, meta: { withData: 1 } };

  let html = '', threw = '';
  try { html = sb2.renderMarginCard({ symbol: 'X.SH' }); } catch (e) { threw = String(e && (e.stack || e.message)); }
  check('renderMarginCard 不抛异常', threw === '', threw);

  const tipCount = (html.match(/data-tip="/g) || []).length;
  // 期望：主图 12 + miniA 2×12 + miniB 3×12 + KPI 6 = 78
  check('data-tip 总数达预期（主图12 + miniA24 + miniB36 + KPI6 = 78）', tipCount === 78, 'got=' + tipCount);

  const circleCount = (html.match(/<circle[^>]*fill="transparent"[^>]*data-tip="/g) || []).length;
  check('透明命中圆数量 = 72（12 + 24 + 36）', circleCount === 72, 'got=' + circleCount);

  // 主图文案：日期 + 指标 + 百分比
  check('主图逐点文案含「日期 + 融资余额/流通市值 + 百分比」',
    html.indexOf('data-tip="2026-01-30 融资余额/流通市值 3.08%"') > 0,
    'sample missing');
  check('主图首点文案正确（2025-02-28 2.31%）',
    html.indexOf('data-tip="2025-02-28 融资余额/流通市值 2.31%"') > 0);

  // mini 图文案：日期 + label + 金额
  ['融资买入', '融资偿还', '融券余量', '融券卖出', '融券偿还'].forEach(function (lbl) {
    const re = new RegExp('data-tip="\\d{4}-\\d{2}-\\d{2} ' + lbl + ' [^"]+"');
    check('mini 图含「' + lbl + '」逐点文案（日期+数值）', re.test(html));
  });

  // KPI 格
  check('KPI 格带 data-tip（融资余额）', /class="margin-kpi" data-tip="融资余额 [^"]+"/.test(html));
  check('KPI 格带 data-tip（融资余额\\/流通市值）', html.indexOf('data-tip="融资余额/流通市值 +3.08%"') > 0);

  // 命中圆坐标与折线一致性：主图第 0 点 / 末点 x 应为 pL / W-pR
  // 阈值模式 pL 已从 10 增至 34（给左侧竖轴刻度留位），故首点 cx=34.0
  check('主图首点 cx=34.0（= 阈值模式 pL）', html.indexOf('<circle cx="34.0"') > 0);
  check('主图末点 cx=550.0（= W-pR）', html.indexOf('<circle cx="550.0"') > 0);

  // 命中圆必须画在折线之后（paint order → 可命中）
  const iPath = html.indexOf('stroke-width="1.8"');
  const iHit = html.indexOf('<circle', iPath);
  check('主图命中圆位于折线 path 之后（不被遮挡）', iPath > 0 && iHit > iPath);

  // 降级路径：无 rz_ratio → 主图改显融资余额，文案随之切换
  const s2 = series.map(function (p) { const q = Object.assign({}, p); q.rz_ratio = null; return q; });
  const lv2 = Object.assign({}, latest, { rz_ratio: null });
  sb2.MARGIN_DATA.bySymbol['Y.SZ'] = { series: s2, latest: lv2, fetchedAt: '2026-02-01' };
  let html2 = '', threw2 = '';
  try { html2 = sb2.renderMarginCard({ symbol: 'Y.SZ' }); } catch (e) { threw2 = String(e && (e.stack || e.message)); }
  check('降级路径（无 rz_ratio）不抛异常', threw2 === '', threw2);
  check('降级路径主图文案切为「融资余额」', /data-tip="2026-01-30 融资余额 [\d.]+ 亿"/.test(html2), 'missing');
  check('降级路径仍标注「比例暂不可用」', html2.indexOf('比例暂不可用') > 0);

  // 缺值点不产生 tooltip
  const s3 = series.map(function (p, i) { const q = Object.assign({}, p); if (i % 2 === 0) q.rqyl = null; return q; });
  sb2.MARGIN_DATA.bySymbol['Z.SH'] = { series: s3, latest: latest, fetchedAt: '2026-02-01' };
  const html3 = sb2.renderMarginCard({ symbol: 'Z.SH' });
  const rqylTips = (html3.match(/data-tip="[^"]*融券余量 [^"]*"/g) || []).length;
  check('缺值点不生成 data-tip（融券余量 12→6 个 + 1 个 KPI = 7）', rqylTips === 7, 'got=' + rqylTips);

  // 无数据 / 空 symbol 降级不回归
  check('无 entry 时降级文案保留', sb2.renderMarginCard({ symbol: 'NOPE.SH' }).indexOf('暂无融资融券数据') > 0);
  check('空 s 时降级文案保留', sb2.renderMarginCard(null).indexOf('暂无数据') > 0);

  // data-tip 转义
  check('marginTipAttr 正确转义引号/尖括号',
    sb2.marginTipAttr('a"b<c>&d') === 'a&quot;b&lt;c&gt;&amp;d', sb2.marginTipAttr('a"b<c>&d'));

  // 单点 series 不崩（n===1 分支）
  sb2.MARGIN_DATA.bySymbol['S1.SH'] = { series: [series[0]], latest: series[0], fetchedAt: '2026-02-01' };
  let threw4 = '';
  try { sb2.renderMarginCard({ symbol: 'S1.SH' }); } catch (e) { threw4 = String(e && e.message); }
  check('单点 series 不抛异常', threw4 === '', threw4);
}

// ============================================================================
// [3] tooltips.js 未被改动 + 委托机制可接住新 data-tip
// ============================================================================
console.log('\n[3] tooltips.js 未改动 / 委托机制兼容');
const tipSrc = fs.readFileSync(path.join(JS_DIR, 'tooltips.js'), 'utf8');
check('tooltips.js 仍用 [data-tip] 事件委托（无需改动）', tipSrc.indexOf('data-tip') > 0 && /closest\(|getAttribute\('data-tip'\)|matches\(/.test(tipSrc));
const htmlTxt = fs.readFileSync(path.join(ROOT, 'prototype.html'), 'utf8');
const iPanels = htmlTxt.indexOf('js/panels.js');
const iTech = htmlTxt.indexOf('js/panels_tech.js');
check('prototype.html 中 panels.js 先于 panels_tech.js（tipAttr 可用）', iPanels > 0 && iTech > iPanels, iPanels + '/' + iTech);

// ============================================================================
// [3b] .section-title.has-inline-entries 对齐修复回归（CSS 规则静态检查）
// ============================================================================
console.log('\n[3b] 标题内联入口对齐 — .has-inline-entries CSS 修复');
const cssSrc = fs.readFileSync(path.join(ROOT, 'app-theme.css'), 'utf8');
const alignBlock = cssSrc.match(/\/\*[\s\S]*?标题内联入口对齐[\s\S]*?\*\/([\s\S]*?)\.panel-card-title\.has-inline-entries/);
check('.has-inline-entries 对齐规则块存在', !!alignBlock && alignBlock[1].length > 50,
  'len=' + (alignBlock ? alignBlock[1].length : 0));
if (alignBlock) {
  const rule = alignBlock[1];
  check('section-title.has-inline-entries 使用 display:flex',
    /display\s*:\s*flex/.test(rule), 'missing display:flex');
  check('section-title.has-inline-entries 使用 align-items:center',
    /align-items\s*:\s*center/.test(rule), 'missing align-items:center');
  check('gap >= 8px（间距舒适）',
    /gap\s*:\s*(\d+)px/.exec(rule) && parseInt(RegExp.$1) >= 8,
    'gap=' + (/gap\s*:\s*(\d+)px/.exec(rule) ? RegExp.$1 : '?'));
  check('子元素强制 inline-flex（含 !important）',
    /inline-flex\s*!important/.test(rule), 'missing inline-flex !important');
  check('子元素统一 height:22px',
    /height\s*:\s*22px/.test(rule), 'missing height:22px');
  check('子元素 box-sizing:border-box',
    /box-sizing\s*:\s*border-box/.test(rule), 'missing box-sizing:border-box');
}

// ============================================================================
// [4] 真实 margin_data.js 全量回归（不只合成样本）
// ============================================================================
console.log('\n[4] 真实 MARGIN_DATA 全量渲染回归');
const sb3 = { console, Math, Date, JSON, isNaN, Number, String, Array, Object, document: documentMock };
sb3.window = sb3; sb3.globalThis = sb3; sb3.registerDetailTab = function () {}; sb3.setTimeout = setTimeout;
vm.createContext(sb3);
function loadInto3(file, exposeList) {
  const src = fs.readFileSync(file, 'utf8');
  vm.runInContext(src + '\n;(function(){[' + exposeList.split(',').map(s => "'" + s.trim() + "'").join(',') +
    '].forEach(function(n){ try { if (typeof eval(n) !== "undefined") globalThis[n] = eval(n); } catch(e){} });})();',
    sb3, { filename: file });
}
let ok3 = true, err3 = '';
try {
  loadInto3(path.join(JS_DIR, 'margin_data.js'), 'MARGIN_DATA');
  loadInto3(path.join(JS_DIR, 'panels_tech.js'), 'renderMarginCard');
} catch (e) { ok3 = false; err3 = (e && (e.stack || e.message)) || String(e); }
check('margin_data.js + panels_tech.js 加载成功', ok3, err3);

if (ok3) {
  const bySym = (sb3.MARGIN_DATA && sb3.MARGIN_DATA.bySymbol) || {};
  // 注意：真实 bySymbol 中存在 null 条目（抓取失败的个股），renderMarginCard 以真值判断兜底
  const nullEntries = Object.keys(bySym).filter(k => !bySym[k]);
  const syms = Object.keys(bySym).filter(k => bySym[k] && (bySym[k].series || []).length > 2);
  if (nullEntries.length) console.log('    (null 条目 ' + nullEntries.length + ' 个，走「暂无数据」降级)');
  check('null 条目走降级不抛错', nullEntries.every(function (k) {
    try { return sb3.renderMarginCard({ symbol: k }).indexOf('暂无融资融券数据') > 0; } catch (e) { return false; }
  }), 'nullEntries=' + nullEntries.length);
  console.log('    (有效样本个股数: ' + syms.length + ')');
  let bad = 0, badDetail = '';
  syms.forEach(function (sym) {
    let h = '';
    try { h = sb3.renderMarginCard({ symbol: sym }); }
    catch (e) { bad++; badDetail += sym + ':抛错(' + e.message + ') '; return; }
    const tips = (h.match(/data-tip="/g) || []).length;
    // data-tip 属性值必须被引号正确闭合（转义正确性）
    if (/data-tip="[^"]*"[^\s>\/]/.test(h)) { bad++; badDetail += sym + ':属性截断 '; return; }
    if (tips < 10) { bad++; badDetail += sym + ':tips=' + tips + ' '; }
  });
  check('真实数据集全部个股渲染无抛错 / 无属性截断 / tooltip 充足',
    syms.length > 0 && bad === 0, 'bad=' + bad + ' ' + badDetail.slice(0, 200));

  if (syms.length) {
    const s0 = syms[0];
    const h0 = sb3.renderMarginCard({ symbol: s0 });
    const n0 = (bySym[s0].series || []).length;
    const tips0 = (h0.match(/data-tip="/g) || []).length;
    console.log('    (样本 ' + s0 + ': series=' + n0 + ' → data-tip=' + tips0 + ')');
    check('真实样本主图逐点 tooltip 覆盖全序列（>= series 长度）', tips0 >= n0, 'tips=' + tips0 + ' series=' + n0);
    check('真实样本 tooltip 文案含日期', /data-tip="\d{4}-\d{2}-\d{2} /.test(h0));
  }
}

console.log('\n===== 结果：' + pass + ' passed, ' + fail + ' failed =====');
if (fail) { fails.forEach(f => console.log('  - ' + f)); process.exit(1); }
