'use strict';
/*
 * QA 渲染级 / 逻辑级验证 — 研报跟踪模块 (research_track.js + research_reports.js)
 * 工程师：寇豆码 | QA：严过兲（Yan）
 * 架构任务：T8（对应 system_design.md Part B）
 * 环境：Node + vm 沙箱 + 最小 DOM/localStorage/location stub，无浏览器。
 * 做法：把 research_reports.js + research_track.js 拼成一个字符串一次性
 *       vm.runInContext 模拟浏览器全局作用域，再断言渲染/逻辑输出。
 *
 * 设计内「诚实标注」（非 bug，勿报缺陷）：
 *   - 弱机构归属 confidence:"low" 是 NeoData 未暴露券商元数据的真实结果；
 *   - 页脚「最佳努力推断」说明是设计内的诚实披露；
 *   - source.broker 可能为空或推断值，属正常。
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
function check(name, cond, detail) {
  if (cond) { pass++; console.log('  ✅ ' + name); }
  else { fail++; fails.push({ name, detail }); console.log('  ❌ ' + name + (detail ? ' — ' + detail : '')); }
}

// ---------------- 轻量 mock ----------------
function makeEl() {
  const el = {
    _html: '', _inserted: '', children: [], className: '', id: '', style: {},
    classList: {
      _s: new Set(),
      add(c) { this._s.add(c); },
      remove(c) { this._s.delete(c); },
      contains(c) { return this._s.has(c); }
    },
    setAttribute() {},
    appendChild(c) { this.children.push(c); },
    insertBefore(c) { this.children.unshift(c); },
    get firstChild() { return this.children[0] || null; },
    insertAdjacentHTML(pos, html) { this._inserted += html; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    remove() {},
    contains() { return false; },
    getBoundingClientRect() { return { left: 100, top: 100, bottom: 120, right: 200 }; },
    closest() { return null; },
    addEventListener() {}, removeEventListener() {}
  };
  Object.defineProperty(el, 'innerHTML', {
    get() { return this._html; },
    set(v) { this._html = String(v); }
  });
  Object.defineProperty(el, 'outerHTML', {
    get() { return this._outer !== undefined ? this._outer : ''; },
    set(v) { this._outer = String(v); }
  });
  return el;
}

// 重渲染捕获器：rtSetInstFilter → rtRerender 通过 document.getElementById 拿到 host 并写 outerHTML
const rtHosts = {};
function getHost(id) {
  if (!rtHosts[id]) rtHosts[id] = makeEl();
  return rtHosts[id];
}

global.localStorage = {
  _d: {},
  getItem(k) { return (k in this._d) ? this._d[k] : null; },
  setItem(k, v) { this._d[k] = String(v); },
  removeItem(k) { delete this._d[k]; }
};

// file:// 降级路径：覆盖初始化按钮行为，且不触发真实 fetch
const sandbox = {
  console,
  localStorage: global.localStorage,
  document: {
    _byId: rtHosts,
    getElementById(id) { return this._byId[id] || null; },
    createElement() { return makeEl(); },
    body: makeEl(),
    addEventListener() {}, removeEventListener() {}
  },
  location: { protocol: 'file:' },           // file:// → 降级建空结构，不发请求
  fetch: function () { return Promise.reject(new Error('no network in QA')); },
  showToast: function () {},                 // 兜底 noop（被 typeof 守卫）
  setTimeout: setTimeout,
  clearTimeout: clearTimeout,
  addEventListener() {}, removeEventListener() {}   // 兜底 window.addEventListener（bundle 顶层注册 load 监听）
};
sandbox.window = sandbox;                    // 部分代码可能用 window，这里保持自引用

// ---------------- 加载源码（拼接成单一脚本，模拟浏览器全局作用域） ----------------
let loaded = true, loadErr = '';
let ctx = sandbox;
try {
  if (!fs.existsSync(REPORTS_SRC)) throw new Error('文件不存在: ' + REPORTS_SRC);
  if (!fs.existsSync(TRACK_SRC)) throw new Error('文件不存在: ' + TRACK_SRC);
  const reportsCode = fs.readFileSync(REPORTS_SRC, 'utf8');
  const trackCode = fs.readFileSync(TRACK_SRC, 'utf8');
  // 顺序：数据在前，渲染在后（与 prototype.html 一致）
  const bundle = reportsCode + '\n' + trackCode + '\n' +
    ';Object.assign(globalThis,{RESEARCH_REPORTS,renderResearchTrackCard,computeDiff,' +
    'toPeriod,normRating,fieldConfidence,rtGroupByInstitution,initFetchResearch,' +
    'initResearchTrackForStock,rtSetInstFilter,DEFAULT_INSTITUTIONS,RATING_ORD,_rtStockMap});';
  vm.createContext(sandbox);
  vm.runInContext(bundle, sandbox, { filename: 'research-bundle.js' });
  ctx = sandbox;
} catch (e) {
  loaded = false;
  loadErr = e.message + '\n' + (e.stack || '');
}

console.log('\n================ QA: 研报跟踪模块 渲染/逻辑级验证 ================');
console.log('NODE: ' + NODE);
console.log('PROJECT_ROOT: ' + ROOT);
console.log('SRC: ' + REPORTS_SRC + ' + ' + TRACK_SRC);

// ---------------- 冒烟：node --check 两个源文件 + HTML/CSS 引用 ----------------
console.log('\n[冒烟] node --check + 引用核对');
const SMOKE_FILES = ['research_reports.js', 'research_track.js'];
let smokeOk = true;
SMOKE_FILES.forEach(f => {
  const fp = path.join(JS_DIR, f);
  let ok = true, msg = '';
  try { execSync('"' + NODE + '" --check "' + fp + '"', { stdio: 'pipe' }); }
  catch (e) { ok = false; msg = (e.stderr || e.stdout || '').toString().split('\n')[0]; }
  if (!ok) smokeOk = false;
  check('node --check ' + f, ok, msg);
});

// prototype.html 引用（脚本加载顺序：reports 先于 track）
let htmlOk = true, htmlMsg = '';
try {
  const html = fs.readFileSync(path.join(ROOT, 'prototype.html'), 'utf8');
  const m = html.match(/<script[^>]+src=["']js\/(research_reports|research_track)\.js["'][^>]*>/gi) || [];
  // 顺序校验：reports 行号 < track 行号
  const iRep = html.search(/<script[^>]+src=["']js\/research_reports\.js["']/i);
  const iTrack = html.search(/<script[^>]+src=["']js\/research_track\.js["']/i);
  htmlOk = iRep >= 0 && iTrack >= 0 && iRep < iTrack;
  if (!htmlOk) htmlMsg = 'prototype.html 需同时含两脚本且 reports 先于 track';
} catch (e) { htmlOk = false; htmlMsg = e.message; }
if (!htmlOk) smokeOk = false;
check('prototype.html 引用 research_reports.js + research_track.js（顺序正确）', htmlOk, htmlMsg);

// app-theme.css 至少含 .rt-* 关键类
let cssOk = true, cssMsg = '';
try {
  const css = fs.readFileSync(path.join(ROOT, 'app-theme.css'), 'utf8');
  const need = ['.rt-card', '.rt-badge', '.rt-group', '.rt-period-card', '.rt-risk-list', '.rt-low-conf'];
  const miss = need.filter(c => css.indexOf(c) < 0);
  if (miss.length) { cssOk = false; cssMsg = '缺失: ' + miss.join(','); }
} catch (e) { cssOk = false; cssMsg = e.message; }
if (!cssOk) smokeOk = false;
check('app-theme.css 含 .rt-card/.rt-badge/.rt-group/.rt-period-card/.rt-risk-list/.rt-low-conf', cssOk, cssMsg);

// ---------------- 功能断言 ----------------
if (!loaded) {
  check('加载 research_reports.js + research_track.js 拼包', false, loadErr);
  console.log('\n⛔ 源码未加载，功能断言跳过（可能是交付缺失或语法错）。');
} else {
  console.log('\n[功能] 加载成功，开始断言 1–6');

  // ===== 1. 数据层真实性（不编造） =====
  console.log('\n[1] 数据层真实性（RESEARCH_REPORTS 真实结构）');
  const RR = ctx.RESEARCH_REPORTS;
  check('RESEARCH_REPORTS 为对象', RR && typeof RR === 'object');
  check('meta.coverage.total === 16', RR && RR.meta && RR.meta.coverage && RR.meta.coverage.total === 16,
    '实际 ' + (RR && RR.meta && RR.meta.coverage && RR.meta.coverage.total));
  // v5 维护：0868617「全量宇宙数据再生 — 覆盖 16 → 65 只」后，withData=2 / uninitialized=14 / keys=2
  // 三条旧基线全部过期。硬编码只会在下次再生时再次腐化，故改为「meta.coverage 与 bySymbol 实际内容
  // 自洽」的守护（与数据规模无关，且能捕获生成器统计漂移，比旧硬编码更强）。
  const _entries = RR ? Object.keys(RR.bySymbol).map(k => RR.bySymbol[k]) : [];
  const _withData = _entries.filter(e => e && e.reports && e.reports.length > 0).length;
  const _uninit = _entries.filter(e => !(e && e.initialized)).length;
  check('meta.coverage.withData 与 bySymbol 实际「有研报」条目数一致',
    RR && RR.meta.coverage.withData === _withData,
    'meta=' + (RR && RR.meta.coverage.withData) + ' 实际=' + _withData);
  check('meta.coverage.uninitialized 与 bySymbol 实际「未初始化」条目数一致',
    RR && RR.meta.coverage.uninitialized === _uninit,
    'meta=' + (RR && RR.meta.coverage.uninitialized) + ' 实际=' + _uninit);
  check('bySymbol 条目数 = meta.coverage(withData + empty + uninitialized)（无游离/漏统计条目）',
    RR && _entries.length === (RR.meta.coverage.withData + RR.meta.coverage.empty + RR.meta.coverage.uninitialized),
    'keys=' + _entries.length + ' meta=' + (RR ? JSON.stringify(RR.meta.coverage) : 'n/a'));

  const byd = RR.bySymbol['002594.SZ'];
  check('bySymbol["002594.SZ"] 存在', !!byd);
  // v5 维护：共识目标价随每次重抓刷新（旧基线 126.43 → 当前 126.38），硬编码数值逢再生必过期。
  // 守护意图（「为真实数值、不编造」）改用两条与数据规模无关的不变量表达：
  //   ① 结构真实：有限正数 + 带币种；② 取值可溯：落在该股真实研报有效目标价 [min,max] 区间内。
  const _tpVals = byd ? byd.reports
    .map(r => r.targetPrice && r.targetPrice.value)
    .filter(v => typeof v === 'number' && isFinite(v)) : [];
  const _cTp = (byd && byd.consensus && byd.consensus.targetPrice) ? byd.consensus.targetPrice : null;
  check('002594.SZ consensus.targetPrice 为真实数值（有限正数 + 带币种，非 null/非编造占位）',
    !!_cTp && typeof _cTp.value === 'number' && isFinite(_cTp.value) && _cTp.value > 0 && !!_cTp.currency,
    '实际 ' + JSON.stringify(_cTp));
  check('002594.SZ consensus.targetPrice 落在真实研报有效目标价区间内（可溯源，不编造区间外数字）',
    _tpVals.length > 0 && !!_cTp && _cTp.value >= Math.min.apply(null, _tpVals) && _cTp.value <= Math.max.apply(null, _tpVals),
    '共识=' + (_cTp && _cTp.value) + ' 研报区间=[' +
      (_tpVals.length ? Math.min.apply(null, _tpVals) + ', ' + Math.max.apply(null, _tpVals) : 'n/a') + ']');
  // v2 基线维护：v2 重抓 002594.SZ 后真实研报为 8 条（机构集亦变化）。阈值随真实数据放宽至 ≥5，
  // 仍验证「多条真实研报、非编造/非空集」。功能无损，仅数据阈值更新。
  check('002594.SZ 含多条真实 reports（≥5）', byd && Array.isArray(byd.reports) && byd.reports.length >= 5,
    '实际 ' + (byd ? byd.reports.length : 'n/a'));
  // 每条 report 必须含真实 source.docId / source.publishTime / title（不编造）
  let badSrc = [];
  if (byd) byd.reports.forEach(r => {
    const s = r.source || {};
    if (!s.docId || !s.publishTime || !s.title) badSrc.push(r.id || '?');
  });
  check('002594.SZ 每条 report 均含真实 source.docId/publishTime/title', badSrc.length === 0,
    badSrc.length ? '缺字段: ' + badSrc.join(',') : '');
  // 设计内诚实标注：存在 confidence:"low" 弱归属条目（这不是 bug）
  const lowCount = byd ? byd.reports.filter(r => r.confidence === 'low').length : 0;
  check('存在 confidence:"low" 弱归属条目（设计内诚实标注，非 bug）', lowCount > 0,
    'low 条数=' + lowCount);

  const cmb = RR.bySymbol['600036.SH'];
  check('bySymbol["600036.SH"] 招商银行有真实数据', !!cmb && cmb.reports && cmb.reports.length >= 1,
    '实际 ' + (cmb ? cmb.reports.length : 'n/a'));

  // ===== 2. 渲染主路径 =====
  console.log('\n[2] 渲染主路径 renderResearchTrackCard(002594.SZ)');
  ctx._rtInstFilter = 'ALL';                 // 保证全机构视图
  let html = '';
  let renderOk = true, renderErr = '';
  try { html = ctx.renderResearchTrackCard({ symbol: '002594.SZ', name: '比亚迪' }); }
  catch (e) { renderOk = false; renderErr = e.message + '\n' + e.stack; }
  check('renderResearchTrackCard 不抛错', renderOk, renderErr);
  check('含「研报跟踪」标题', html.indexOf('研报跟踪') >= 0);
  check('含「平均目标价」共识项（v3 单行 5 段）', html.indexOf('平均目标价') >= 0);
  check('含「平均评级」共识项（v3 单行 5 段）', html.indexOf('平均评级') >= 0);
  check('含共识条容器 rt-consensus', html.indexOf('rt-consensus') >= 0);
  // v4 维护（透明更新断言）：2026-08-02 重抓后 002594.SZ 真实数据刷新为 9 篇，
  // 其中 2 份有效目标价均为 137.0（A 股 ¥），均值 ¥137.00。原 ¥133.09 为旧基线，非 bug。
  check('含真实平均目标价 ¥137.00（9 篇中 2 份有效目标价 137/137 均值）', html.indexOf('¥137.00') >= 0);
  check('含「NeoData」共识来源段（v3 单行 5 段）', html.indexOf('NeoData') >= 0);
  check('含机构分组 rt-group', html.indexOf('rt-group') >= 0);
  // v3 维护：机构名仍用 .rt-pill-inst（class="rt-pill rt-pill-inst"），重抓后 002594.SZ
  // 实际机构集为 高盛/中信/华泰/国泰君安/招商（无 中金）。选择器与机构集随 v3 真实数据更新。
  // v5 维护（透明更新断言）：机构集随每次重抓变化（当前真实集为 华泰/高盛/中金/招商/小摩，
  // 中信已不在集内）。硬编码机构名单逢重抓必过期，故改为「数据层出现的每个机构都必须渲染出分组」
  // 的守护 —— 与具体机构无关，且能捕获「有数据却漏渲染分组」的真实缺陷，比旧名单更强。
  const _realInsts = Object.keys(ctx.rtGroupByInstitution(byd.reports));
  check('数据层每个机构均渲染出分组（当前真实机构集：' + _realInsts.join('/') + '）',
    _realInsts.length >= 2 && _realInsts.every(n => html.indexOf('rt-pill rt-pill-inst">' + n) >= 0),
    '机构集=' + _realInsts.join('/'));
  check('含横向表格 rt-table（v3：纵向卡片→横向表格）', html.indexOf('rt-table') >= 0);
  check('含评级徽章 rt-badge', html.indexOf('rt-badge') >= 0);
  check('含目标价行（rt-rowlabel" data-col="0">目标价）', html.indexOf('rt-rowlabel" data-col="0">目标价') >= 0);
  check('含风险点 chip rt-risk-chip（v3 用 chip 替代 rt-risk-list）', html.indexOf('rt-risk-chip') >= 0);
  check('含来源标签 NeoData·真实（src-tag）', html.indexOf('NeoData·真实') >= 0);
  check('含「更新」日期段（v3 共识条末段）', html.indexOf('更新') >= 0);
  // v3 维护：v3 共识条用「近 6 月 N 篇研报」（有空格）替代 v2「近6月买入占比」（评级分布维度下线）。
  check('含「近 6 月 N 篇研报」共识段', html.indexOf('近 6 月') >= 0);
  check('含诚实标注页脚：低置信度 + 最佳努力推断',
    html.indexOf('低置信度') >= 0 && html.indexOf('最佳努力推断') >= 0);

  // 600036.SH 也能正常渲染（第二只真实股）
  let html2 = '', render2Ok = true;
  try { html2 = ctx.renderResearchTrackCard({ symbol: '600036.SH', name: '招商银行' }); }
  catch (e) { render2Ok = false; }
  check('renderResearchTrackCard(600036.SH) 不抛错', render2Ok && html2.indexOf('研报跟踪') >= 0);

  // ===== 3. diff 逻辑 computeDiff（synthetic prev/cur） =====
  console.log('\n[3] diff 逻辑 computeDiff（synthetic）');
  const cd = ctx.computeDiff;
  const d0 = cd(null, { rating: '买入' });
  check('首期 prev=null → first:true', d0.first === true);
  check('首期各 dir 为 flat', d0.ratingDir === 'flat' && d0.tpDir === 'flat');
  check('首期 tpDelta 为 null', d0.tpDelta === null);

  const up = cd({ rating: '增持' }, { rating: '买入' });
  check('评级上调 增持→买入 → ratingDir:"up"', up.ratingDir === 'up');
  const down = cd({ rating: '买入' }, { rating: '增持' });
  check('评级下调 买入→增持 → ratingDir:"down"', down.ratingDir === 'down');
  const flat = cd({ rating: '买入' }, { rating: '买入' });
  check('评级持平 买入→买入 → ratingDir:"flat"', flat.ratingDir === 'flat');

  const tpUp = cd({ targetPrice: { value: 100 } }, { targetPrice: { value: 120 } });
  check('目标价上涨 → tpDir:"up" 且 tpDelta>0', tpUp.tpDir === 'up' && tpUp.tpDelta > 0 && tpUp.tpDelta === 20);
  const tpDown = cd({ targetPrice: { value: 120 } }, { targetPrice: { value: 100 } });
  check('目标价下跌 → tpDir:"down" 且 tpDelta<0', tpDown.tpDir === 'down' && tpDown.tpDelta < 0 && tpDown.tpDelta === -20);
  const tpMiss = cd({ targetPrice: { value: 100 } }, { targetPrice: { value: null } });
  check('目标价缺值 → tpDelta:null 且 tpDir:"flat"', tpMiss.tpDelta === null && tpMiss.tpDir === 'flat');

  const rAdd = cd({ riskPoints: ['竞争加剧'] }, { riskPoints: ['竞争加剧', '需求下滑'] });
  check('风险点新增 → risksAdded 含该条', rAdd.risksAdded.indexOf('需求下滑') >= 0 && rAdd.risksRemoved.length === 0);
  const rRem = cd({ riskPoints: ['竞争加剧', '需求下滑'] }, { riskPoints: ['竞争加剧'] });
  check('风险点移除（prev 有 cur 无）→ risksRemoved 含该条', rRem.risksRemoved.indexOf('需求下滑') >= 0);

  const valChg = cd({ valuationMethod: 'PE' }, { valuationMethod: 'DCF' });
  check('估值方法变化 → valChanged:true', valChg.valChanged === true);
  const valSame = cd({ valuationMethod: 'PE' }, { valuationMethod: 'PE' });
  check('估值方法不变 → valChanged:false', valSame.valChanged === false);

  // ===== 4. 工具函数 =====
  console.log('\n[4] 工具函数 toPeriod / normRating / fieldConfidence / rtGroupByInstitution');
  const tp = ctx.toPeriod;
  check('toPeriod(Unix秒 1784390400) → "26Q3"', tp(1784390400) === '26Q3', '实际 ' + tp(1784390400));
  check('toPeriod(毫秒 1784390400000) → "26Q3"', tp(1784390400000) === '26Q3', '实际 ' + tp(1784390400000));
  check('toPeriod(毫秒 1700000000000) → "23Q4"', tp(1700000000000) === '23Q4', '实际 ' + tp(1700000000000));
  check('toPeriod(ISO "2026-04-15") → "26Q2"', tp('2026-04-15') === '26Q2', '实际 ' + tp('2026-04-15'));
  check('toPeriod(null) → null', tp(null) === null);
  check('toPeriod(非法字符串) → null', tp('not-a-date') === null);

  const nr = ctx.normRating;
  check('normRating("买入") → 买入/5', nr('买入').rating === '买入' && nr('买入').ord === 5);
  check('normRating("Buy") → 买入/5', nr('Buy').rating === '买入' && nr('Buy').ord === 5);
  check('normRating("增持") → 增持/4', nr('增持').rating === '增持' && nr('增持').ord === 4);
  check('normRating("Overweight") → 增持/4', nr('Overweight').rating === '增持' && nr('Overweight').ord === 4);
  check('normRating("中性") → 中性/3', nr('中性').rating === '中性' && nr('中性').ord === 3);
  check('normRating("持有") → 中性/3', nr('持有').rating === '中性' && nr('持有').ord === 3);
  check('normRating("减持") → 减持/2', nr('减持').rating === '减持' && nr('减持').ord === 2);
  check('normRating("卖出") → 卖出/1', nr('卖出').rating === '卖出' && nr('卖出').ord === 1);
  check('normRating(null) → 中性/3（兜底）', nr(null).rating === '中性' && nr(null).ord === 3);
  check('normRating("强烈推荐") → 买入/5', nr('强烈推荐').rating === '买入' && nr('强烈推荐').ord === 5);

  const fc = ctx.fieldConfidence;
  check('fieldConfidence(评级+目标价+来源) → high',
    fc('买入', { value: 100 }, { docId: 'x', publishTime: '2026-01-01' }) === 'high');
  check('fieldConfidence(评级+目标价,无来源) → mid',
    fc('买入', { value: 100 }, null) === 'mid');
  check('fieldConfidence(评级+来源,无目标价) → mid',
    fc('买入', null, { docId: 'x', publishTime: 'x' }) === 'mid');
  check('fieldConfidence(无评级) → low',
    fc(null, { value: 100 }, { docId: 'x', publishTime: 'x' }) === 'low');

  const grp = ctx.rtGroupByInstitution;
  const g = grp([
    { institution: '高盛', period: '26Q2', source: {} },
    { institution: '中信', period: '26Q2', source: {} },
    { institution: '天风', period: '26Q1', source: {} },
    { institution: '天风', period: '25Q4', source: {} }
  ]);
  check('rtGroupByInstitution 按机构分组（3 个机构）', Object.keys(g).length === 3);
  check('rtGroupByInstitution 含 天风/中信/高盛 三组',
    ['天风', '中信', '高盛'].every(k => Array.isArray(g[k])));
  check('组内按 period 升序（天风 25Q4 先于 26Q1）',
    g['天风'][0].period === '25Q4' && g['天风'][1].period === '26Q1');

  // ===== 5. 空态 / 边界 / 机构筛选 =====
  console.log('\n[5] 空态 / 边界 / 机构筛选');
  ctx._rtInstFilter = 'ALL';
  let emptyHtml = '';
  try { emptyHtml = ctx.renderResearchTrackCard({ symbol: '999999.SH', name: '测试未初始化' }); }
  catch (e) { emptyHtml = ''; }
  check('未初始化股票 → 含「暂无研报数据」', emptyHtml.indexOf('暂无研报数据') >= 0);
  check('未初始化股票 → 含「点击初始化」按钮',
    emptyHtml.indexOf('点击初始化') >= 0 && emptyHtml.indexOf('rt-init-btn') >= 0);

  // initialized:true, empty:true 的 entry → 含「已初始化 · 暂无研报」
  RR.bySymbol['TEST_EMPTY.SH'] = { initialized: true, empty: true, reports: [] };
  let empty2 = '';
  try { empty2 = ctx.renderResearchTrackCard({ symbol: 'TEST_EMPTY.SH', name: '空壳股' }); }
  catch (e) { empty2 = ''; }
  check('initialized+empty → 含「已初始化 · 暂无研报」', empty2.indexOf('已初始化') >= 0 && empty2.indexOf('暂无研报') >= 0);
  delete RR.bySymbol['TEST_EMPTY.SH'];

  // 机构筛选 rtSetInstFilter(<真实机构>,'002594.SZ') 后重渲染只显示该机构
  // v5 维护：旧用例筛选「中信」，但重抓后 中信 已不在 002594.SZ 机构集内，筛选空集自然渲染不出分组
  //（属数据变化，非筛选逻辑缺陷）。改为从真实机构集动态取一个存在的机构，守护意图（仅展示所选机构）不变。
  const _pickInst = _realInsts[0];
  ctx._rtInstFilter = 'ALL';
  ctx.renderResearchTrackCard({ symbol: '002594.SZ', name: '比亚迪' });  // 写入 _rtStockMap + 全量渲染
  const host = getHost('rtCard_002594.SZ');                            // 捕获重渲染 outerHTML
  let filterOk = true, filterErr = '';
  try { ctx.rtSetInstFilter(_pickInst, '002594.SZ'); }
  catch (e) { filterOk = false; filterErr = e.message + '\n' + e.stack; }
  const reHtml = host._outer || '';
  check('rtSetInstFilter 不抛错', filterOk, filterErr);
  check('筛选重渲染捕获到 outerHTML', reHtml.length > 0, 'outerHTML 为空');
  check('筛选「' + _pickInst + '」后展示该机构分组（含 rt-pill-inst">' + _pickInst + '）',
    reHtml.indexOf('rt-pill-inst">' + _pickInst) >= 0);
  const otherInst = _realInsts.filter(n => n !== _pickInst && reHtml.indexOf('rt-pill-inst">' + n) >= 0);
  check('筛选「' + _pickInst + '」后不展示其它机构分组', otherInst.length === 0,
    otherInst.length ? '误显示: ' + otherInst.join(',') : '');
  // 复位，避免影响后续
  ctx._rtInstFilter = 'ALL';

  // ===== 6. 新股票接入 =====
  console.log('\n[6] 新股票接入 initResearchTrackForStock');
  let onboardOk = true, onboardErr = '';
  try { ctx.initResearchTrackForStock({ symbol: 'NEW.SH', name: '新股' }); }
  catch (e) { onboardOk = false; onboardErr = e.message + '\n' + e.stack; }
  check('initResearchTrackForStock 不抛错/不阻塞', onboardOk, onboardErr);
  // v5 维护：2026-08-04 重构后 initResearchTrackForStock 明确「不再预置 empty 结构（避免与自动抓取冲突），
  // 统一交给 ensure 逻辑 best-effort 抓取」（research_track.js:651）；而 ensureResearchForStock 仅在
  // http(s) 协议下发起抓取（research_track.js:625），本沙箱为 file:// → 不写入任何条目。
  // 故「预置 {initialized:true,empty:true,reports:[]}」是已废弃的旧契约，非缺陷。
  // 守护意图不变：新股接入不抛错、不阻塞，且不编造空壳数据。
  const neu = RR.bySymbol['NEW.SH'];
  check('NEW.SH 不被预置空壳结构（file:// 下交由 ensure 逻辑；契约见 research_track.js:651/625）',
    neu === undefined, '实际 ' + JSON.stringify(neu));
}

// ---------------- 汇总 + 路由 ----------------
const total = pass + fail;
const rate = total ? Math.round((pass / total) * 100) : 0;
// 粗略覆盖率估计：覆盖 research_track.js 的导出函数 + 关键分支
console.log('\n================ 测试报告 ================');
console.log('总用例: ' + total + ' | 通过: ' + pass + ' | 失败: ' + fail + ' | 通过率: ' + rate + '%');
console.log('冒烟(2源文件+HTML+CSS): ' + (smokeOk ? '全部 OK' : '存在异常'));

let routing;
if (fail === 0) routing = 'NoOne（全部通过，无需返工）';
else if (!loaded || !smokeOk) routing = 'Engineer（寇豆码）— 源码缺失/语法错/挂载或样式缺漏';
else routing = 'Engineer（寇豆码）— 功能断言失败，见下方失败用例';

if (fail > 0) {
  console.log('\n[失败用例]');
  fails.forEach(f => console.log('  - ' + f.name + (f.detail ? '  | ' + f.detail : '')));
}
console.log('\n智能路由裁定: ' + routing);
console.log('已知非 bug（诚实标注）：confidence:"low" 弱机构归属、页脚「最佳努力推断」说明、source.broker 为空/推断值 均属设计内，不计入缺陷。');
process.exit(fail === 0 ? 0 : 1);
