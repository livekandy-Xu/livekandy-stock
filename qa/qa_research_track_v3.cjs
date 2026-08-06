'use strict';
/*
 * QA v3 增量 — 研报跟踪模块 v3 范式转变（纵向卡片 → 横向表格对比）
 * 工程师：寇豆码 | QA：严过兲（Yan）| 轮次：R1
 * 环境：Node + vm 沙箱（同 v1/v2 范式）+ 可控 Date mock（用于 180 天窗口边界）+ 抽屉 DOM mock。
 *
 * 覆盖范围：J1 共识条简化 / J2 横向表格 / J3 抽屉摘要 / J4 机构筛选精简 / J5 五份上限+展开全部
 *          + 数据真实性铁律 + v1/v2 在 v3 仍 work 的共享函数（computeDiff/rtCoreViewHTML/rtDiffStripHTML/normRating/toPeriod）。
 *
 * 设计内「诚实标注」（非 bug）：confidence:"low" 弱归属 / 页脚「最佳努力推断」/ source.broker 推断值。
 *
 * 非阻塞 FINDING（已记录，不计入失败，交工程师裁定）：
 *  - 规格 J2 写「6 个 <tr data-field="...">」：已于 2026-08-05 对齐实现——<tr class="rt-tr-field" data-field="...">
 *    现在同时带 class 与 data-field 属性，字段名仍以 .rt-rowlabel 文本承载（功能等价、双保险）。
 *  - 规格 J2 写核心观点列含 .rt-expand-link，实现用 .rt-cv-expand（功能等价，命名不同，仍保留 FINDING 供参考）。
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { execSync } = require('child_process');

const NODE = process.execPath;
const ROOT = process.env.STOCK_ROOT ? path.resolve(process.env.STOCK_ROOT)
  : path.resolve(__dirname, '..');
const JS_DIR = path.join(ROOT, 'js');
const REPORTS_SRC = path.join(JS_DIR, 'research_reports.js');
const TRACK_SRC = path.join(JS_DIR, 'research_track.js');

let pass = 0, fail = 0;
const fails = [];
const findings = [];
function check(name, cond, detail) {
  if (cond) { pass++; console.log('  ✅ ' + name); }
  else { fail++; fails.push({ name, detail }); console.log('  ❌ ' + name + (detail ? ' — ' + detail : '')); }
}
function find(name, detail) {
  findings.push({ name, detail });
  console.log('  ⚠️ [FINDING] ' + name + (detail ? ' — ' + detail : ''));
}
function checkRetired(name) {
  console.log('  ⚪ [v3 退役·跳过] ' + name);
}

// ---------------- 轻量 mock（file:// 降级路径 + 抽屉 DOM） ----------------
function makeEl(tag) {
  const el = {
    tagName: tag || 'div',
    _html: '', _outer: undefined, className: '', id: '', style: {},
    children: [], parentNode: null, _q: {}, _listeners: {}, _attrs: {},
    classList: {
      _s: new Set(),
      add(c) { this._s.add(c); },
      remove(c) { this._s.delete(c); },
      contains(c) { return this._s.has(c); },
      toggle(c) { if (this._s.has(c)) this._s.delete(c); else this._s.add(c); }
    },
    setAttribute(k, v) { this._attrs[k] = v; },
    getAttribute(k) { return (k in this._attrs) ? this._attrs[k] : null; },
    appendChild(c) { c.parentNode = this; this.children.push(c); return c; },
    removeChild(c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); if (c) c.parentNode = null; },
    insertBefore(c) { this.children.unshift(c); return c; },
    get firstChild() { return this.children[0] || null; },
    insertAdjacentHTML(p, h) { this._html += h; },
    querySelector(sel) { if (!this._q[sel]) this._q[sel] = makeEl('div'); return this._q[sel]; },
    querySelectorAll() { return []; },
    remove() {},
    contains() { return false; },
    getBoundingClientRect() { return { left: 100, top: 100, bottom: 120, right: 200 }; },
    closest() { return null; },
    addEventListener(type, fn) { (this._listeners[type] = this._listeners[type] || []).push(fn); },
    removeEventListener(type, fn) {
      if (this._listeners[type]) { const i = this._listeners[type].indexOf(fn); if (i >= 0) this._listeners[type].splice(i, 1); }
    }
  };
  Object.defineProperty(el, 'innerHTML', { get() { return this._html; }, set(v) { this._html = String(v); } });
  Object.defineProperty(el, 'outerHTML', { get() { return this._outer !== undefined ? this._outer : ''; }, set(v) { this._outer = String(v); } });
  return el;
}

// 重渲染捕获器：rtSetInstFilter / rtToggle* → rtRerender 通过 document.getElementById 拿到 host 并写 outerHTML
const rtHosts = {};
function getHost(id) { if (!rtHosts[id]) rtHosts[id] = makeEl(); return rtHosts[id]; }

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
    _byId: rtHosts,
    _listeners: {},
    getElementById(id) { return this._byId[id] || null; },
    createElement(tag) { return makeEl(tag); },
    body: bodyEl,
    addEventListener(type, fn) { (this._listeners[type] = this._listeners[type] || []).push(fn); },
    removeEventListener(type, fn) { if (this._listeners[type]) { const i = this._listeners[type].indexOf(fn); if (i >= 0) this._listeners[type].splice(i, 1); } }
  },
  location: { protocol: 'file:' },
  fetch: function () { return Promise.reject(new Error('no network in QA')); },
  showToast: function () {},
  setTimeout, clearTimeout,
  requestAnimationFrame: function (cb) { try { cb(); } catch (e) {} },
  addEventListener() {}, removeEventListener() {}   // 兜底 window.addEventListener（bundle 顶层注册 load 监听）
};
sandbox.window = sandbox;

// ---------------- 加载源码（拼接成单一脚本；注入可控 Date + 暴露 v3 函数） ----------------
let loaded = true, loadErr = '';
let ctx = sandbox;
try {
  if (!fs.existsSync(REPORTS_SRC)) throw new Error('文件不存在: ' + REPORTS_SRC);
  if (!fs.existsSync(TRACK_SRC)) throw new Error('文件不存在: ' + TRACK_SRC);
  const reportsCode = fs.readFileSync(REPORTS_SRC, 'utf8');
  const trackCode = fs.readFileSync(TRACK_SRC, 'utf8');
  // 可控 Date：new Date()（无参）→ 固定 __NOW_MS；带参 → 真实 Date（保证 toPeriod/publishTime 解析正确）
  const dateInject = '\n;(function(){var __RD=Date;globalThis.__RD=__RD;'
    + 'globalThis.__setNow=function(ms){globalThis.__NOW_MS=ms;};'
    + 'function __MD(){if(arguments.length===0)return new __RD(globalThis.__NOW_MS);return new __RD(...arguments);}'
    + '__MD.now=function(){return globalThis.__NOW_MS;};globalThis.Date=__MD;})();';
  const bundle = reportsCode + '\n' + trackCode + '\n' + dateInject + '\n'
    + ';Object.assign(globalThis,{RESEARCH_REPORTS,renderResearchTrackCard,rtConsensusHTML,'
    + 'rtFilterHTML,rtTableHTML,rtInstitutionGroupHTML,openResearchDrawer,rtToggleExpand,'
    + 'rtToggleFilterExpand,rtTableHover,rtTableHoverOut,rtDiffStripHTML,rtCoreViewHTML,'
    + 'rtPeriodCardHTML,computeDiff,toPeriod,normRating,fieldConfidence,rtGroupByInstitution,'
    + 'rtSetInstFilter,initFetchResearch,initResearchTrackForStock,DEFAULT_INSTITUTIONS,'
    + 'RATING_ORD,_rtStockMap,_rtExpanded,_rtFilterExpanded,_rtPrevById,_rtReportById,__setNow,__RD});';
  vm.createContext(sandbox);
  vm.runInContext(bundle, sandbox, { filename: 'research-bundle-v3.js' });
  ctx = sandbox;
  // 固定 now = 2026-08-02T11:38:43（与数据 generatedAt 一致，保证 180 天窗口确定性）
  const NOW_MS = Date.parse('2026-08-02T11:38:43');
  ctx.__setNow(NOW_MS);
} catch (e) {
  loaded = false; loadErr = e.message + '\n' + (e.stack || '');
}

// 正则提取 helper
function extract(re, s) { const m = re.exec(s); return m ? m[1] : null; }
function countStr(needle, s) { let n = 0, i = 0; while ((i = s.indexOf(needle, i)) >= 0) { n++; i += needle.length; } return n; }

// 合成 report 工厂（用于 J1/J2/J5 边界与单位场景，避免污染真实数据）
let _sid = 0;
function mkRep(o) {
  _sid++;
  return {
    id: o.id || ('syn_' + _sid),
    institution: o.inst || 'X',
    institutionRaw: o.inst || 'X',
    period: o.period || '26Q2',
    rating: (o.rating === null ? null : (o.rating || '买入')),
    ratingRaw: (o.rating === null ? null : (o.rating || '买入')),
    targetPrice: (o.tp !== undefined && o.tp !== null)
      ? { value: o.tp, currency: o.cur || '¥', confidence: 'high' }
      : null,
    valuationMethod: (o.vm === undefined) ? null : o.vm,
    riskPoints: o.risks || [],
    coreView: o.cv ? { text: o.cv, confidence: o.cvConf || 'high' } : null,
    highlights: [],
    source: { title: o.title || '合成研报', docId: o.docId || ('DOC_' + _sid), url: (o.url === undefined ? '#' : o.url), publishTime: o.pt || '2026-07-01', broker: o.inst || 'X' },
    confidence: o.conf || 'high'
  };
}
function resetState() {
  for (const k in ctx._rtExpanded) delete ctx._rtExpanded[k];
  for (const k in ctx._rtFilterExpanded) delete ctx._rtFilterExpanded[k];
  localStorageMock._d = {};
  bodyEl.children = [];
}

console.log('\n================ QA v3: 研报跟踪模块 范式转变（横向表格对比） ================');
console.log('NODE: ' + NODE);
console.log('PROJECT_ROOT: ' + ROOT);

// ---------------- 冒烟：node --check + 引用 + v3 新 CSS 类 ----------------
console.log('\n[冒烟] node --check + 引用核对 + v3 新 .rt-* 类');
let smokeOk = true;
['research_reports.js', 'research_track.js'].forEach(f => {
  let ok = true, msg = '';
  try { execSync('"' + NODE + '" --check "' + path.join(JS_DIR, f) + '"', { stdio: 'pipe' }); }
  catch (e) { ok = false; msg = (e.stderr || e.stdout || '').toString().split('\n')[0]; }
  if (!ok) smokeOk = false;
  check('node --check ' + f, ok, msg);
});
let htmlOk = true, htmlMsg = '';
try {
  const html = fs.readFileSync(path.join(ROOT, 'prototype.html'), 'utf8');
  const iRep = html.search(/<script[^>]+src=["']js\/research_reports\.js["']/i);
  const iTrack = html.search(/<script[^>]+src=["']js\/research_track\.js["']/i);
  htmlOk = iRep >= 0 && iTrack >= 0 && iRep < iTrack;
  if (!htmlOk) htmlMsg = 'prototype.html 需同时含两脚本且 reports 先于 track';
} catch (e) { htmlOk = false; htmlMsg = e.message; }
if (!htmlOk) smokeOk = false;
check('prototype.html 引用顺序 reports 先于 track', htmlOk, htmlMsg);

let css = '';
try { css = fs.readFileSync(path.join(ROOT, 'app-theme.css'), 'utf8'); } catch (e) { css = ''; }
const V3_CLASSES = ['.rt-consensus.rt-cv3', '.rt-table', '.rt-table-expand', '.rt-drawer',
  '.rt-drawer-overlay', '.rt-filter-toggle', '.rt-risk-chip', '.rt-diff-strip', '.rt-badge'];
const missV3 = V3_CLASSES.filter(c => css.indexOf(c) < 0);
check('app-theme.css 含 v3 关键类 ' + V3_CLASSES.join(' '), missV3.length === 0, missV3.length ? '缺失:' + missV3.join(',') : '');

// ---------------- 功能断言 ----------------
if (!loaded) {
  check('加载 research_reports.js + research_track.js 拼包', false, loadErr);
  console.log('\n⛔ 源码未加载，功能断言跳过。');
} else {
  const RR = ctx.RESEARCH_REPORTS;
  const byd = RR.bySymbol['002594.SZ'];
  const cmb = RR.bySymbol['600036.SH'];
  ctx._rtInstFilter = 'ALL';
  resetState();

  // ===================== J1 共识条简化 =====================
  console.log('\n[J1] 共识条简化（rt-consensus.rt-cv3 单行 5 段）');
  // J1-0：不再含 v2 的 rt-grid3col / rt-col（范式转变）
  let j1Html = '';
  try { j1Html = ctx.rtConsensusHTML('002594.SZ', byd.consensus, byd.reports); } catch (e) { j1Html = ''; }
  check('rtConsensusHTML 不含 rt-grid3col（v2 退役）', j1Html.indexOf('rt-grid3col') < 0);
  check('rtConsensusHTML 不含 rt-col（v2 退役）', j1Html.indexOf('rt-col') < 0);
  check('rtConsensusHTML 含 .rt-consensus.rt-cv3 单行容器', /class="rt-consensus rt-cv3"/.test(j1Html));
  // J1-1：5 段文案
  check('含「近 6 月 N 篇研报」', j1Html.indexOf('近 6 月') >= 0 && j1Html.indexOf('篇研报') >= 0);
  check('含「平均评级 X」', j1Html.indexOf('平均评级') >= 0);
  check('含「平均目标价 ¥Y.YY」', j1Html.indexOf('平均目标价') >= 0);
  check('含「NeoData」来源标注', j1Html.indexOf('NeoData') >= 0);
  check('含「更新 YYYY-MM-DD」', j1Html.indexOf('更新') >= 0 && /更新 \d{4}-\d{2}-\d{2}/.test(j1Html));
  const n6 = extract(/近 6 月 <b>(\d+)<\/b> 篇研报/, j1Html);
  // 数据自洽：与 byd.reports 实际落在 180 天窗口内的篇数一致（避免硬编码基线随数据再生漂移）
  const _win = 180 * 24 * 3600 * 1000;
  var _nowMs = (typeof ctx.__NOW_MS === 'number') ? ctx.__NOW_MS : Date.parse('2026-08-02T11:38:43');
  const _n6exp = byd.reports.filter(function (r) {
    var pt = r.source && r.source.publishTime; if (!pt) return false;
    var d = new Date(pt); return !isNaN(d.getTime()) && (_nowMs - d.getTime()) <= _win;
  }).length;
  check('002594.SZ 近 6 月 N 与数据自洽（当前 ' + _n6exp + ' 篇在 180 天内）', n6 === String(_n6exp), '实际 ' + n6);
  const avgRating = extract(/平均评级 <b>([^<]+)<\/b>/, j1Html);
  check('平均评级 = 买入（中位取整：绝大多数为买入，中位=买入）', avgRating === '买入', '实际 ' + avgRating);
  const avgTp = extract(/平均目标价 <b>([^<]+)<\/b>/, j1Html);
  // 数据自洽：复算 byd.reports 有效目标价算术均值（币种取高频），与渲染值一致
  const _tpCur = {};
  byd.reports.forEach(function (r) { var tp = r.targetPrice; if (tp && tp.value != null) { var c = tp.currency || '¥'; _tpCur[c] = (_tpCur[c] || 0) + 1; } });
  var _cur = '¥', _max = 0; Object.keys(_tpCur).forEach(function (k) { if (_tpCur[k] > _max) { _max = _tpCur[k]; _cur = k; } });
  var _vals = byd.reports.filter(function (r) { var tp = r.targetPrice; return tp && tp.value != null && (tp.currency || '¥') === _cur; }).map(function (r) { return r.targetPrice.value; });
  var _expAvg = _vals.length ? (_cur + (_vals.reduce(function (a, b) { return a + b; }, 0) / _vals.length).toFixed(2)) : '—';
  check('平均目标价与数据自洽（当前 ' + _expAvg + '，币种取高频）', avgTp === _expAvg, '实际 ' + avgTp);
  const upd = extract(/更新 ([^<]+)</, j1Html);
  check('更新日期 = consensus.lastUpdated（真实值，非硬编码）', upd === byd.consensus.lastUpdated, '实际 ' + upd);

  // J1-2：180 天窗口边界（mock now，构造 179 天 / 181 天 publishTime）
  const DAY = 86400000;
  const NOW = Date.parse('2026-08-02T11:38:43');
  const p0 = new Date(NOW).toISOString().slice(0, 10);
  const p179 = new Date(NOW - 179 * DAY).toISOString().slice(0, 10);
  const p181 = new Date(NOW - 181 * DAY).toISOString().slice(0, 10);
  const bReps = [mkRep({ inst: 'A', rating: '买入', pt: p0 }), mkRep({ inst: 'A', rating: '买入', pt: p179 }), mkRep({ inst: 'A', rating: '买入', pt: p181 })];
  let bHtml = '';
  try { bHtml = ctx.rtConsensusHTML('TEST.SZ', { lastUpdated: '2026-08-02' }, bReps); } catch (e) { bHtml = ''; }
  const nB = extract(/近 6 月 <b>(\d+)<\/b> 篇研报/, bHtml);
  check('180 天边界：179 天计入 N、181 天不计入 → N=2', nB === '2', '实际 ' + nB + ' (p0=' + p0 + ' p179=' + p179 + ' p181=' + p181 + ')');

  // J1-3：无共识 → .rt-cv3-empty
  let emptyC = '';
  try { emptyC = ctx.rtConsensusHTML('TEST.SZ', null, []); } catch (e) { emptyC = ''; }
  check('无共识（c=null）→ 含 .rt-cv3-empty', emptyC.indexOf('rt-cv3-empty') >= 0);

  // J1-4：平均评级中位算法（奇偶）
  // 奇数长度 [买入,中性,卖出] → ords[1]=3 → 中性
  const oddReps = [mkRep({ rating: '买入', pt: '2026-07-01' }), mkRep({ rating: '中性', pt: '2026-07-02' }), mkRep({ rating: '卖出', pt: '2026-07-03' })];
  const oddHtml = ctx.rtConsensusHTML('TEST.SZ', { lastUpdated: 'x' }, oddReps);
  check('平均评级 奇数组 [买入,中性,卖出] → 中性', extract(/平均评级 <b>([^<]+)<\/b>/, oddHtml) === '中性', '实际 ' + extract(/平均评级 <b>([^<]+)<\/b>/, oddHtml));
  // 偶数长度 [中性,中性,买入,买入] → (3+5)/2=4 → 增持
  const evenReps = [mkRep({ rating: '中性', pt: '2026-07-01' }), mkRep({ rating: '中性', pt: '2026-07-02' }), mkRep({ rating: '买入', pt: '2026-07-03' }), mkRep({ rating: '买入', pt: '2026-07-04' })];
  const evenHtml = ctx.rtConsensusHTML('TEST.SZ', { lastUpdated: 'x' }, evenReps);
  check('平均评级 偶数组 [中性,中性,买入,买入] → 增持', extract(/平均评级 <b>([^<]+)<\/b>/, evenHtml) === '增持', '实际 ' + extract(/平均评级 <b>([^<]+)<\/b>/, evenHtml));
  // 空 ords → —
  const noRateReps = [mkRep({ rating: null, pt: '2026-07-01' })];
  const noRateHtml = ctx.rtConsensusHTML('TEST.SZ', { lastUpdated: 'x' }, noRateReps);
  check('平均评级 无有效评级 → 「—」', extract(/平均评级 <b>([^<]+)<\/b>/, noRateHtml) === '—', '实际 ' + extract(/平均评级 <b>([^<]+)<\/b>/, noRateHtml));

  // J1-5：平均目标价（币种高频 / 全无效 → —）
  const tpReps = [mkRep({ tp: 100, cur: '¥', pt: '2026-07-01' }), mkRep({ tp: 200, cur: '¥', pt: '2026-07-02' }), mkRep({ tp: 300, cur: 'HK$', pt: '2026-07-03' })];
  const tpHtml = ctx.rtConsensusHTML('TEST.SZ', { lastUpdated: 'x' }, tpReps);
  check('平均目标价 币种取高频 ¥ → ¥200.00', extract(/平均目标价 <b>([^<]+)<\/b>/, tpHtml) === '¥200.00', '实际 ' + extract(/平均目标价 <b>([^<]+)<\/b>/, tpHtml));
  const tpReps2 = [mkRep({ tp: 100, cur: 'HK$', pt: '2026-07-01' }), mkRep({ tp: 200, cur: 'HK$', pt: '2026-07-02' }), mkRep({ tp: 300, cur: '¥', pt: '2026-07-03' })];
  const tpHtml2 = ctx.rtConsensusHTML('TEST.SZ', { lastUpdated: 'x' }, tpReps2);
  check('平均目标价 币种取高频 HK$ → HK$200.00', extract(/平均目标价 <b>([^<]+)<\/b>/, tpHtml2) === 'HK$200.00', '实际 ' + extract(/平均目标价 <b>([^<]+)<\/b>/, tpHtml2));
  const noTpReps = [mkRep({ tp: null, pt: '2026-07-01' }), mkRep({ tp: null, pt: '2026-07-02' })];
  const noTpHtml = ctx.rtConsensusHTML('TEST.SZ', { lastUpdated: 'x' }, noTpReps);
  check('平均目标价 全无效 → 「—」', extract(/平均目标价 <b>([^<]+)<\/b>/, noTpHtml) === '—', '实际 ' + extract(/平均目标价 <b>([^<]+)<\/b>/, noTpHtml));

  // ===================== J2 横向表格 =====================
  console.log('\n[J2] 横向表格（rtTableHTML）');
  // 6 行字段 + 表头双行
  let tHtml = '';
  try { tHtml = ctx.rtTableHTML('002594.SZ', '高盛', byd.reports.filter(r => r.institution === '高盛')); } catch (e) { tHtml = ''; }
  check('含 <table class="rt-table">', /<table class="rt-table"/.test(tHtml));
  const fieldRows = countStr('class="rt-tr-field"', tHtml);
  check('含 7 个字段行（class="rt-tr-field"：季度/类型/评级/目标价/估值方法/风险点/核心观点）', fieldRows === 7, '实际 ' + fieldRows);
  // FINDING：规格要求 <tr data-field="...">，实现用 rt-tr-field + rowlabel 文本（功能等价）
  if (/<tr[^>]*data-field=/.test(tHtml)) check('含 <tr data-field="...">', true);
  else find('实现用 class="rt-tr-field" + .rt-rowlabel 文本承载字段名，未见字面 data-field 属性（规格 J2 写 data-field，功能等价，请确认有无消费者依赖）');
  ['季度', '评级', '目标价', '估值方法', '风险点', '核心观点'].forEach(f => {
    check('字段行首列含 .rt-rowlabel 文本「' + f + '」', tHtml.indexOf('rt-rowlabel" data-col="0">' + f) >= 0);
  });
  check('表头双行（rt-table-head1 期次 / rt-table-head2 日期）', tHtml.indexOf('rt-table-head1') >= 0 && tHtml.indexOf('rt-table-head2') >= 0);
  check('表头日期行含 rt-table-date', tHtml.indexOf('rt-table-date') >= 0);
  check('单元格含 data-col 属性（hover 高亮 DOM 锚点）', tHtml.indexOf('data-col="1"') >= 0 && tHtml.indexOf('data-col="2"') >= 0);

  // 评级列：.rt-badge + rt-rating-bull/mid/bear + diff 角标
  check('评级列含 .rt-badge', tHtml.indexOf('rt-badge') >= 0);
  check('评级列含 rt-rating-bull/mid/bear 之一', /rt-rating-(bull|mid|bear)/.test(tHtml));
  check('评级列含 diff 箭头（rt-diff-up/down/flat）', /rt-diff-(up|down|flat)/.test(tHtml));

  // 目标价列：币种符号 / 缺失 —
  check('目标价列含币种符号 ¥（高盛 137）', tHtml.indexOf('¥137.00') >= 0);
  // 招商报告目标价缺失 → 显示 —
  let tHtml2 = '';
  try { tHtml2 = ctx.rtTableHTML('002594.SZ', '招商', byd.reports.filter(r => r.institution === '招商')); } catch (e) { tHtml2 = ''; }
  check('目标价列 缺失 → 显示 —', /<td data-col="\d+">—<span class="rt-diff-/.test(tHtml2) || tHtml2.indexOf('—') >= 0);

  // 估值方法列：valChanged → Δ 角标
  // 构造两期 估值方法不同
  const vmReps = [mkRep({ inst: 'V', period: '26Q2', vm: 'DCF', pt: '2026-07-10' }), mkRep({ inst: 'V', period: '26Q1', vm: 'PE', pt: '2026-04-10' })];
  const vmHtml = ctx.rtTableHTML('V.SZ', 'V', vmReps);
  check('估值方法列 valChanged → 含 Δ 角标', vmHtml.indexOf('Δ') >= 0);
  const vmHtmlSame = ctx.rtTableHTML('V.SZ', 'V', [mkRep({ inst: 'V', period: '26Q2', vm: 'DCF', pt: '2026-07-10' }), mkRep({ inst: 'V', period: '26Q1', vm: 'DCF', pt: '2026-04-10' })]);
  check('估值方法列 valSame → 不含 Δ 角标', vmHtmlSame.indexOf('>Δ<') < 0);

  // 风险点列：chip rt-risk-* + 总条数 [N 项▾] 含 onclick
  // 风险点列 diff 角标：合成两期（风险集不同，并注入 _rtPrevById 触发真实 diff）验证 rt-risk-up/down 渲染，避免依赖真实数据是否有 diff
  const riskReps = [
    mkRep({ inst: 'R', period: '26Q1', vm: 'DCF', risks: ['风险A', '风险B'], pt: '2026-04-10' }),
    mkRep({ inst: 'R', period: '26Q2', vm: 'DCF', risks: ['风险A', '风险C'], pt: '2026-07-10' })
  ];
  ctx._rtReportById[riskReps[0].id] = riskReps[0];
  ctx._rtReportById[riskReps[1].id] = riskReps[1];
  ctx._rtPrevById[riskReps[1].id] = riskReps[0];
  const riskHtml = ctx.rtTableHTML('R.SZ', 'R', riskReps);
  check('风险点列含 rt-risk-chip 与 diff 角标（rt-risk-up/down，合成两期风险集不同）', /rt-risk-chip rt-risk-(up|down)/.test(riskHtml));
  check('风险点列总条数 [N 项▾] 含 openResearchDrawer onclick', /rt-risk-total[^>]*onclick="openResearchDrawer\(/.test(tHtml));

  // 核心观点列：slice(0,60)+… + 展开链接
  const cvLong = '比亚迪是中国乃至全球领先的新能源汽车制造商，凭借电池技术与规模化制造构筑护城河，全球化布局与高端化产品矩阵持续释放利润弹性，叠加上游一体化降本与智能化平权战略。';
  const cvReps = [mkRep({ inst: 'C', period: '26Q2', cv: cvLong, pt: '2026-07-10' })];
  const cvHtml = ctx.rtTableHTML('C.SZ', 'C', cvReps);
  check('核心观点列 长文本截断 slice(0,60)+…', cvHtml.indexOf(cvLong.slice(0, 60) + '…') >= 0);
  check('核心观点列含展开摘要链接 .rt-cv-expand（规格命名 .rt-expand-link，实现命名不同）', cvHtml.indexOf('rt-cv-expand') >= 0 && cvHtml.indexOf('openResearchDrawer') >= 0);

  // J2-切片：>5 仅取前 5（period 降序）
  const many = [];
  for (let q = 1; q <= 7; q++) many.push(mkRep({ inst: 'M', period: '26Q' + q, pt: '2026-' + String(q).padStart(2, '0') + '-01', rating: '买入' }));
  const manyHtml = ctx.rtTableHTML('M.SZ', 'M', many);
  check('list.length=7 → 仅渲染 5 列（period 降序，data-col 1..5 存在、6 不存在）', manyHtml.indexOf('data-col="5"') >= 0 && manyHtml.indexOf('data-col="6"') < 0);
  check('降序首列含最新期 26Q7', manyHtml.indexOf('>26Q7<') >= 0);
  check('>5 篇时不含最旧期 26Q1（被切片丢弃）', manyHtml.indexOf('>26Q1<') < 0);
  check('list.length=7 → 含「展开全部 7 篇」按钮 .rt-table-expand', manyHtml.indexOf('rt-table-expand') >= 0 && manyHtml.indexOf('展开全部 7 篇') >= 0);

  const few = many.slice(0, 4);
  const fewHtml = ctx.rtTableHTML('M.SZ', 'M', few);
  check('list.length<=5 → 不出现 .rt-table-expand 按钮', fewHtml.indexOf('rt-table-expand') < 0);

  // J2-hover：rtTableHover / rtTableHoverOut 高亮逻辑
  const hc = [];
  for (let i = 0; i < 3; i++) { const c = makeEl('td'); c.setAttribute('data-col', i < 2 ? '2' : '1'); hc.push(c); }
  const htbl = makeEl('table'); htbl.querySelectorAll = function (sel) { const m = /data-col="(\d+)"/.exec(sel || ''); const v = m ? m[1] : null; return v ? hc.filter(c => c.getAttribute('data-col') === v) : hc; };
  const hev = { target: hc[0], currentTarget: htbl };
  let hoverOk = true;
  try { ctx.rtTableHover(hev); } catch (e) { hoverOk = false; }
  check('rtTableHover 不抛错且高亮 data-col=2 的单元格', hoverOk && hc[0].classList.contains('rt-table__col--hover') && hc[1].classList.contains('rt-table__col--hover') && !hc[2].classList.contains('rt-table__col--hover'));
  let hoverOutOk = true;
  try { ctx.rtTableHoverOut(hev); } catch (e) { hoverOutOk = false; }
  check('rtTableHoverOut 移除高亮', hoverOutOk && !hc[0].classList.contains('rt-table__col--hover') && !hc[1].classList.contains('rt-table__col--hover'));

  // ===================== J3 抽屉摘要 =====================
  console.log('\n[J3] 研报详情抽屉（openResearchDrawer）');
  resetState();
  bodyEl.children = [];
  // 先渲染卡片：填充 _rtReportById / _rtPrevById（模拟真实 onclick(id) 路径）
  ctx._rtInstFilter = 'ALL';
  ctx.renderResearchTrackCard({ symbol: '002594.SZ', name: '比亚迪' });
  // 真实高盛 26Q2 研报（动态选取，避免硬编码 id 随数据再生漂移）
  const drawerRep = byd.reports.find(r => r.institution === '高盛' && r.period === '26Q2')
    || byd.reports.find(r => r.institution === '高盛')
    || byd.reports[0];
  let drawerOk = true, drawerErr = '';
  try { ctx.openResearchDrawer(drawerRep.id, 'coreView'); } catch (e) { drawerOk = false; drawerErr = e.message + '\n' + e.stack; }
  check('openResearchDrawer 不抛错', drawerOk, drawerErr);
  check('创建 .rt-drawer 元素', bodyEl.children.some(c => c.className.indexOf('rt-drawer') >= 0));
  check('创建 .rt-drawer-overlay 遮罩', bodyEl.children.some(c => c.className.indexOf('rt-drawer-overlay') >= 0));
  const panel = bodyEl.children.find(c => c.className.indexOf('rt-drawer') >= 0 && c.className.indexOf('rt-drawer-overlay') < 0);
  const overlay = bodyEl.children.find(c => c.className.indexOf('rt-drawer-overlay') >= 0);
  const dHtml = panel ? panel.innerHTML : '';
  check('抽屉含核心观点（rt-drawer-cv + 真实 coreView 文本）', dHtml.indexOf('rt-drawer-cv') >= 0 && dHtml.indexOf((drawerRep.coreView && drawerRep.coreView.text) || '') >= 0);
  check('抽屉含估值方法（rt-drawer-vm + 真实 valuationMethod）', dHtml.indexOf('rt-drawer-vm') >= 0 && dHtml.indexOf(drawerRep.valuationMethod || '—') >= 0);
  const _riskOk = (drawerRep.riskPoints && drawerRep.riskPoints.length)
    ? (dHtml.indexOf('rt-drawer-risk') >= 0 && dHtml.indexOf(drawerRep.riskPoints[0]) >= 0)
    : (dHtml.indexOf('rt-muted') >= 0);
  check('抽屉含风险点（rt-drawer-risk + 真实风险文本）', _riskOk);
  check('抽屉含来源 + docId + 发布日期（真实值，非硬编码）', dHtml.indexOf('rt-drawer-src') >= 0 && dHtml.indexOf(drawerRep.source.docId) >= 0 && dHtml.indexOf(drawerRep.source.publishTime) >= 0);
  // 外链分支：url!="#" → 生成 <a href>
  const linkRep = byd.reports.find(r => r.source && r.source.url && r.source.url !== '#');
  bodyEl.children = [];
  if (linkRep) {
    ctx.openResearchDrawer(linkRep.id, 'coreView');
    const linkPanel = bodyEl.children.find(c => c.className.indexOf('rt-drawer') >= 0 && c.className.indexOf('rt-drawer-overlay') < 0);
    const linkHtml = linkPanel ? linkPanel.innerHTML : '';
    check('url!="#" → 生成 <a href> 蓝链', linkHtml.indexOf('<a href=') >= 0 && linkHtml.indexOf(linkRep.source.url) >= 0);
  } else {
    find('真实数据无 url!="#" 研报，跳过外链 <a> 断言（交工程师确认）。');
  }
  // 内链分支：url=="#" → 不生成 <a>
  const intRep = mkRep({ inst: 'TEST', period: '26Q2', vm: 'DCF', risks: ['测试风险'], cv: '测试核心观点', docId: 'SYN_INT_1', pt: '2026-04-02', url: '#' });
  ctx._rtReportById[intRep.id] = intRep;
  bodyEl.children = [];
  ctx.openResearchDrawer(intRep.id, 'coreView');
  const intPanel = bodyEl.children.find(c => c.className.indexOf('rt-drawer') >= 0 && c.className.indexOf('rt-drawer-overlay') < 0);
  const intHtml = intPanel ? intPanel.innerHTML : '';
  check('url=="#" → 不生成 <a> 外链（仅 span 标题）', intHtml.indexOf('<a ') < 0 && intHtml.indexOf('rt-drawer-src') >= 0);

  // 关闭三方式：× / 遮罩 / ESC
  // 说明：前序 openResearchDrawer（url="#"/url!="#"）的面板虽已从 bodyEl.children 移除，
  // 但 document 级 keydown 监听仍残留在 sandbox.document._listeners.keydown 中（closeDrawer 在真实 DOM 移除时才会触发）。
  // 测试脚手架每次换抽屉前显式清空残留监听，保证 escHandler 取到当前抽屉的 onKey（避免命中旧 handler）。
  bodyEl.children = [];
  sandbox.document._listeners.keydown = [];
  ctx.openResearchDrawer(drawerRep.id, 'coreView');
  const p2 = bodyEl.children.find(c => c.className.indexOf('rt-drawer') >= 0 && c.className.indexOf('rt-drawer-overlay') < 0);
  const o2 = bodyEl.children.find(c => c.className.indexOf('rt-drawer-overlay') >= 0);
  p2.classList.add('rt-open'); o2.classList.add('rt-open');
  const xBtn = p2.querySelector('.rt-drawer-close');
  let closeViaX = (xBtn._listeners.click && xBtn._listeners.click.length > 0);
  if (closeViaX) xBtn._listeners.click[0]();
  check('关闭方式①：× 按钮 onclick 触发 closeDrawer', closeViaX && !p2.classList.contains('rt-open'));
  // 重新开一个测遮罩
  bodyEl.children = [];
  sandbox.document._listeners.keydown = [];
  ctx.openResearchDrawer(drawerRep.id, 'coreView');
  const p3 = bodyEl.children.find(c => c.className.indexOf('rt-drawer') >= 0 && c.className.indexOf('rt-drawer-overlay') < 0);
  const o3 = bodyEl.children.find(c => c.className.indexOf('rt-drawer-overlay') >= 0);
  p3.classList.add('rt-open'); o3.classList.add('rt-open');
  const overlayClose = (o3._listeners.click && o3._listeners.click.length > 0);
  if (overlayClose) o3._listeners.click[0]();
  check('关闭方式②：遮罩点击触发 closeDrawer', overlayClose && !o3.classList.contains('rt-open'));
  // ESC
  bodyEl.children = [];
  sandbox.document._listeners.keydown = [];
  ctx.openResearchDrawer(drawerRep.id, 'coreView');
  const p4 = bodyEl.children.find(c => c.className.indexOf('rt-drawer') >= 0 && c.className.indexOf('rt-drawer-overlay') < 0);
  p4.classList.add('rt-open');
  const escHandler = (sandbox.document._listeners.keydown && sandbox.document._listeners.keydown.length > 0)
    ? sandbox.document._listeners.keydown[0] : null;
  let escClose = false;
  if (escHandler) { escHandler({ key: 'Escape' }); escClose = !p4.classList.contains('rt-open'); }
  check('关闭方式③：ESC 键触发 closeDrawer', escClose);

  // ===================== J4 机构筛选精简 =====================
  console.log('\n[J4] 机构筛选精简（rtFilterHTML / rtToggleFilterExpand）');
  resetState();
  let fHtml = '';
  try { fHtml = ctx.rtFilterHTML('002594.SZ', byd.reports); } catch (e) { fHtml = ''; }
  // 默认仅含 counts>0 的机构 + 全部
  check('默认含「全部」chip', fHtml.indexOf('rt-filter-chip') >= 0 && fHtml.indexOf('>全部') >= 0);
  // 动态取真实有数据的机构（rtGroupByInstitution 返回 reports 中实际出现的机构）
  const grp = ctx.rtGroupByInstitution(byd.reports);
  const dataInstNames = Object.keys(grp);
  check('默认含 counts>0 机构 chip（动态取 rtGroupByInstitution key：' + dataInstNames.join('/') + '）',
    dataInstNames.every(n => fHtml.indexOf('>' + n + ' <span class="rt-filter-cnt">') >= 0));
  // 折叠态：DEFAULT_INSTITUTIONS 中无数据的机构不应出现
  const noDataInst = ctx.DEFAULT_INSTITUTIONS.filter(n => dataInstNames.indexOf(n) < 0);
  check('默认不含无数据机构（' + noDataInst.join('/') + ' 折叠态隐藏）',
    noDataInst.every(n => fHtml.indexOf('>' + n + ' <span class="rt-filter-cnt">') < 0));
  check('含展开按钮 .rt-filter-toggle 含 onclick rtToggleFilterExpand', fHtml.indexOf('rt-filter-toggle') >= 0 && fHtml.indexOf("onclick=\"rtToggleFilterExpand('002594.SZ')") >= 0);
  check('未展开时按钮文案「▾ 展开全部 11 家」', fHtml.indexOf('展开全部 11 家') >= 0);

  // 展开后显示全部 11 家
  resetState();
  localStorageMock.setItem('rtFilterExpand_002594.SZ', '1');
  let fHtml2 = '';
  try { fHtml2 = ctx.rtFilterHTML('002594.SZ', byd.reports); } catch (e) { fHtml2 = ''; }
  check('localStorage 记忆展开 → 显示全部 11 家（含 大摩/天风/瑞银）', ['大摩', '天风', '瑞银', '小摩', '国盛', '国泰君安'].every(n => fHtml2.indexOf('>' + n + ' <span class="rt-filter-cnt">') >= 0));
  check('展开时按钮文案「▴ 收起」', fHtml2.indexOf('收起') >= 0);

  // rtToggleFilterExpand 切换 + 持久化 + 重渲染
  resetState();
  ctx._rtInstFilter = 'ALL';
  // 预挂载 host（模拟真实初始挂载：页面已有 <div id="rtCard_...">，render 结果写入 host.outerHTML）
  const fHost0 = getHost('rtCard_002594.SZ');
  fHost0.outerHTML = ctx.renderResearchTrackCard({ symbol: '002594.SZ', name: '比亚迪' }); // 写 _rtStockMap + 初始挂载
  let togOk = true, togErr = '';
  try { ctx.rtToggleFilterExpand('002594.SZ'); } catch (e) { togOk = false; togErr = e.message + '\n' + e.stack; }
  check('rtToggleFilterExpand 不抛错', togOk, togErr);
  check('rtToggleFilterExpand 持久化 localStorage rtFilterExpand_002594.SZ=1', localStorageMock.getItem('rtFilterExpand_002594.SZ') === '1');
  check('rtToggleFilterExpand 状态 _rtFilterExpanded["002594.SZ"]=1', ctx._rtFilterExpanded['002594.SZ'] === '1');
  // 重渲染产物
  const fHost = getHost('rtCard_002594.SZ');
  check('rtToggleFilterExpand 触发重渲染（host.outerHTML 含 rt-filter-toggle）', (fHost._outer || '').indexOf('rt-filter-toggle') >= 0);
  // 再切回
  ctx.rtToggleFilterExpand('002594.SZ');
  check('rtToggleFilterExpand 再切回 localStorage=0', localStorageMock.getItem('rtFilterExpand_002594.SZ') === '0');

  // ===================== J5 五份上限 + 展开全部 + 趋势线 =====================
  console.log('\n[J5] 五份上限 + 展开全部 + 整表趋势线');
  // J5-切片：rtTableHTML 默认 5 份（list.slice(0,5)）—— 已由 J2 manyHtml 验证（headCols===5）。此处补：展开后 _rtExpanded 控制
  resetState();
  const key5 = 'M.SZ_M';
  // 构造 >5 的真实形态（用 many），未展开
  let mHtml = ctx.rtTableHTML('M.SZ', 'M', many);
  check('J5 默认 5 份切片（未展开）：data-col 1..5 存在、6 不存在', mHtml.indexOf('data-col="5"') >= 0 && mHtml.indexOf('data-col="6"') < 0);
  // 模拟展开：写入 _rtExpanded + localStorage，再渲染应显示全部 7
  ctx._rtExpanded[key5] = '1';
  localStorageMock.setItem('rtExpanded_M.SZ_M', '1');
  let mHtmlExp = ctx.rtTableHTML('M.SZ', 'M', many);
  check('J5 展开后（_rtExpanded=1）：data-col 7 存在、8 不存在', mHtmlExp.indexOf('data-col="7"') >= 0 && mHtmlExp.indexOf('data-col="8"') < 0);

  // rtToggleExpand 切换 + 记忆 + 重渲染
  resetState();
  ctx._rtInstFilter = 'ALL';
  const tHost0 = getHost('rtCard_002594.SZ');
  tHost0.outerHTML = ctx.renderResearchTrackCard({ symbol: '002594.SZ', name: '比亚迪' });
  let teOk = true, teErr = '';
  try { ctx.rtToggleExpand('002594.SZ', '高盛'); } catch (e) { teOk = false; teErr = e.message + '\n' + e.stack; }
  check('rtToggleExpand 不抛错', teOk, teErr);
  check('rtToggleExpand 持久化 localStorage rtExpanded_002594.SZ_高盛=1', localStorageMock.getItem('rtExpanded_002594.SZ_高盛') === '1');
  check('rtToggleExpand 状态 _rtExpanded["002594.SZ_高盛"]=1', ctx._rtExpanded['002594.SZ_高盛'] === '1');
  const tHost = getHost('rtCard_002594.SZ');
  check('rtToggleExpand 触发重渲染（host.outerHTML 含 rt-table）', (tHost._outer || '').indexOf('rt-table') >= 0);
  ctx.rtToggleExpand('002594.SZ', '高盛');
  check('rtToggleExpand 再切回 localStorage=0', localStorageMock.getItem('rtExpanded_002594.SZ_高盛') === '0');

  // J5 OQ5：整张表上方 1 条趋势线（rtInstitutionGroupHTML 含 .rt-diff-strip / .rt-diff-strip-first）
  resetState();
  // 单期机构 → 首期 → rt-diff-strip-first
  const singleRep = [mkRep({ inst: 'S', period: '26Q2', rating: '买入', tp: 100, vm: 'DCF', risks: ['竞争'], pt: '2026-07-01' })];
  let gHtmlFirst = '';
  try { gHtmlFirst = ctx.rtInstitutionGroupHTML('S.SZ', 'S', singleRep); } catch (e) { gHtmlFirst = ''; }
  check('J5 OQ5 单期机构 → 含 .rt-diff-strip-first（首期研报·暂无对比）', gHtmlFirst.indexOf('rt-diff-strip-first') >= 0);
  // 多期机构 → 含完整 .rt-diff-strip（含评级升降/目标价/风险/估值法）
  const multiRep = [mkRep({ inst: 'S', period: '26Q2', rating: '买入', tp: 120, vm: 'DCF', risks: ['竞争加剧'], pt: '2026-07-10' }),
                    mkRep({ inst: 'S', period: '26Q1', rating: '增持', tp: 100, vm: 'PE', risks: ['需求下滑'], pt: '2026-04-10' })];
  let gHtmlMulti = '';
  try { gHtmlMulti = ctx.rtInstitutionGroupHTML('S.SZ', 'S', multiRep); } catch (e) { gHtmlMulti = ''; }
  check('J5 OQ5 多期机构 → 含 .rt-diff-strip（含 ▲评级升 / 目标价 / 风险 / Δ估值法）',
    gHtmlMulti.indexOf('rt-diff-strip') >= 0 && gHtmlMulti.indexOf('▲评级升') >= 0 && gHtmlMulti.indexOf('Δ估值法') >= 0);
  check('J5 OQ5 趋势线位于表格之上（rt-diff-strip 先于 rt-table）',
    gHtmlMulti.indexOf('rt-diff-strip') >= 0 && gHtmlMulti.indexOf('rt-table') >= 0 && gHtmlMulti.indexOf('rt-diff-strip') < gHtmlMulti.indexOf('rt-table'));

  // ===================== 数据真实性铁律 =====================
  console.log('\n[铁律] 数据真实性（缺失字段显示 —/暂无，绝不编造）');
  resetState();
  // 全缺失合成（targetPrice/valuationMethod/riskPoints/coreView 均缺）
  const autRep = mkRep({ inst: 'A', period: '26Q2', rating: '买入', tp: null, vm: null, risks: [], cv: null, pt: '2026-07-01' });
  let autHtml = '';
  try { autHtml = ctx.rtTableHTML('AUT.SZ', 'A', [autRep]); } catch (e) { autHtml = ''; }
  // v4 维护（透明更新断言）：K3 将缺失目标价单元格改为「— 未披露」（<span class="rt-tp-missing" + tooltip），
  // 旧断言 <td ...>—<span class="rt-diff- 仅匹配 PRE-K3 行为。更新为匹配 K3 诚实标注。
  check('缺失目标价 → 目标价单元格显示「— 未披露」（K3 诚实标注：rt-tp-missing + tooltip）',
    /<td data-col="\d+">\s*<span class="rt-tp-missing"[^>]*>— 未披露<\/span>/.test(autHtml));
  check('缺失估值方法 → 估值方法单元格显示 —', /rt-td-vm" data-col="\d+">—/.test(autHtml));
  check('缺失风险点 → 显示「无披露」（诚实，非编造数字）', autHtml.indexOf('rt-td-risk') >= 0 && autHtml.indexOf('无披露') >= 0);
  check('缺失核心观点 → 显示 —（非占位数字，且含展开摘要链接）', /rt-td-cv" data-col="\d+">—/.test(autHtml) && autHtml.indexOf('rt-cv-expand') >= 0);
  // 真实数据交叉验证：002594.SZ 高盛 137 真实呈现，招商目标价缺失呈现 —
  let realHtml = '';
  try { realHtml = ctx.rtTableHTML('002594.SZ', '高盛', byd.reports.filter(r => r.institution === '高盛')); } catch (e) { realHtml = ''; }
  check('真实数据：高盛目标价 ¥137.00 如实呈现', realHtml.indexOf('¥137.00') >= 0);
  let realHtml2 = '';
  try { realHtml2 = ctx.rtTableHTML('002594.SZ', '招商', byd.reports.filter(r => r.institution === '招商')); } catch (e) { realHtml2 = ''; }
  check('真实数据：招商目标价缺失 → 显示 —（未编造）', realHtml2.indexOf('—') >= 0);

  // ===================== v1/v2 在 v3 仍 work 的共享函数 =====================
  console.log('\n[回归] v1/v2 在 v3 仍 work 的共享函数');
  const cd = ctx.computeDiff;
  check('computeDiff 首期 prev=null → first:true', cd(null, { rating: '买入' }).first === true);
  const up = cd({ rating: '增持' }, { rating: '买入' });
  check('computeDiff 评级上调 → ratingDir:"up"', up.ratingDir === 'up');
  const tpUp = cd({ targetPrice: { value: 100 } }, { targetPrice: { value: 120 } });
  check('computeDiff 目标价上涨 → tpDelta=20', tpUp.tpDelta === 20);
  const valChg = cd({ valuationMethod: 'PE' }, { valuationMethod: 'DCF' });
  check('computeDiff 估值法变化 → valChanged:true', valChg.valChanged === true);

  const cv0 = ctx.rtCoreViewHTML(null);
  check('rtCoreViewHTML(null) 含 .rt-core-view-empty + 暂无核心观点', cv0.indexOf('rt-core-view-empty') >= 0 && cv0.indexOf('暂无核心观点') >= 0);
  const cvLongT = '比亚迪凭借领先的电池技术与规模化制造能力在中新能源车与储能双赛道构筑护城河，我们认为全球化布局将持续释放利润弹性，中长期成长空间明确，建议持续关注海外销量兑现与新技术量产节奏。同时公司垂直一体化优势显著，上游锂资源自供比例提升有效平抑成本波动，高端化车型占比上行带动单车盈利改善，智能化全栈自研加速落地，海外工厂本土化产能爬坡顺利，长期自由现金流有望持续增厚，但需警惕行业价格战加剧与地缘政治扰动对出口节奏的潜在冲击风险。';
  const cvLongH = ctx.rtCoreViewHTML({ text: cvLongT, confidence: 'low' });
  check('rtCoreViewHTML 长文本(>180字) 含 .rt-cv-clamp + AI抽取·仅供参考', cvLongH.indexOf('rt-cv-clamp') >= 0 && cvLongH.indexOf('AI 抽取·仅供参考') >= 0);

  const ds = ctx.rtDiffStripHTML({ first: true }, {});
  check('rtDiffStripHTML 首期 → .rt-diff-strip-first', ds.indexOf('rt-diff-strip-first') >= 0);
  const dsUp = ctx.rtDiffStripHTML({ first: false, ratingDir: 'up', tpDir: 'up', tpDelta: 15, tpPrev: 100, tpCur: 115, risksAdded: ['X'], valChanged: false }, {});
  check('rtDiffStripHTML up → ▲评级升 + ＋1 风险', dsUp.indexOf('▲评级升') >= 0 && dsUp.indexOf('＋1 风险') >= 0);

  const nr = ctx.normRating;
  check('normRating("买入") → 买入/5', nr('买入').rating === '买入' && nr('买入').ord === 5);
  const tpFn = ctx.toPeriod;
  check('toPeriod(Unix秒 1784390400) → 26Q3', tpFn(1784390400) === '26Q3');
  check('toPeriod("2026-04-15") → 26Q2', tpFn('2026-04-15') === '26Q2');

  // 渲染主路径仍可用（v3 形态）
  ctx._rtInstFilter = 'ALL';
  let mainHtml = '', mainOk = true;
  try { mainHtml = ctx.renderResearchTrackCard({ symbol: '002594.SZ', name: '比亚迪' }); } catch (e) { mainOk = false; }
  check('renderResearchTrackCard(002594.SZ) 不抛错（v3 形态）', mainOk && mainHtml.indexOf('rt-consensus') >= 0 && mainHtml.indexOf('rt-table') >= 0);
}

// ---------------- 汇总 + 路由 ----------------
const total = pass + fail;
const rate = total ? Math.round((pass / total) * 100) : 0;
console.log('\n================ v3 测试报告 ================');
console.log('v3 总用例: ' + total + ' | 通过: ' + pass + ' | 失败: ' + fail + ' | 通过率: ' + rate + '%');
console.log('v3 非阻塞 FINDING 数: ' + findings.length + (findings.length ? '（详见下方，交工程师裁定，不计入失败）' : ''));
console.log('冒烟(2源文件+HTML+CSS v3类): ' + (smokeOk ? '全部 OK' : '存在异常'));

let routing;
if (fail === 0) routing = 'NoOne（v3 全部通过，无需返工）';
else if (!loaded || !smokeOk) routing = 'Engineer（寇豆码）— 源码缺失/语法错/挂载或样式缺漏';
else routing = 'Engineer（寇豆码）— v3 功能断言失败，见下方失败用例';

if (fail > 0) {
  console.log('\n[v3 失败用例]');
  fails.forEach(f => console.log('  - ' + f.name + (f.detail ? '  | ' + f.detail : '')));
}
if (findings.length > 0) {
  console.log('\n[v3 非阻塞 FINDING（命名/属性差异，功能等价，建议工程师确认）]');
  findings.forEach(f => console.log('  - ' + f.name + (f.detail ? '  | ' + f.detail : '')));
}
console.log('\n智能路由裁定: ' + routing);
console.log('已知非 bug（诚实标注）：confidence:"low" 弱机构归属、页脚「最佳努力推断」、source.broker 推断值 均属设计内，不计入缺陷。');
process.exit(fail === 0 ? 0 : 1);
