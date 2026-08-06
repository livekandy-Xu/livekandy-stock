'use strict';
/*
 * QA v2 回归 — 研报跟踪模块 v2 增量（I1 样式重构 / I2 核心观点 / I3 vs 上期对比条 / I4 大摩空态 + 铁律）
 * 工程师：寇豆码 | QA：严过兲（Yan）| 轮次：R1（v2 第二轮回归）
 * 环境：Node + vm 沙箱（同 v1 范式），无浏览器。
 *
 * 设计内「诚实标注」（非 bug）：confidence:"low" 弱归属 / 页脚「最佳努力推断」/ source.broker 推断值。
 *
 * 与 v1 的差异说明（QA 脚手架自修点，已记录）：
 *  - I3 测试输入：rtDiffStripHTML 的契约由 computeDiff 产出，目标价展示依赖 diff.tpDelta；
 *    规范示例输入只给了 tpPrev/tpCur 未给 tpDelta，故测试按真实契约补 tpDelta（up:+15 / down:-10）。
 *  - I1「5 个 .rt-section」：实际单期卡由 rt-diff-strip(vs上期) / rt-period-head(标题) / rt-core-view / rt-sec-valrisk / rt-source
 *    共 5 个结构区块构成，其中 vs上期 与 标题 使用专属类（非 .rt-section）。测试验证 5 区块齐备 + .rt-section>=3（核心观点/估值+风险/来源）。
 *
 * ╔════════════════════════════════════════════════════════════════════════════╗
 * ║ 【v3 退役项 · 范式转变声明】                                                  ║
 * ║ 本文件为 v2 增量回归（I1–I4 + 铁律）。v3 已发生范式转变：纵向卡片 → 横向表格对比。 ║
 * ║ 以下 v2 形态在 v3 中不复存在，已用 checkRetired() 跳过（⚪，不计入失败、不假装通过）：║
 * ║   · I1-1  rtConsensusHTML 3 参 + rt-grid3col + 3×rt-col  → v3 改为 .rt-cv3 单行 5 段
 * ║   · I1-2  共识条 label「评级分布」/ 窄屏竖排判定            → v3 改为「平均评级」段，无此 label
 * ║   · I1-3  共识条右列「11 家机构中 N 家有数据」+ 11 家计数   → v3 改为「近 6 月 N 篇研报」
 * ║   · I1-4  rtPeriodCardHTML 单期纵向卡 5 区块 / .rt-section → v3 退役为注释桩，改用 rt-table
 * ║   · I3    渲染顺序 rt-diff-strip 位于 rt-period-head 之上  → v3 无 rt-period-head，改用 rt-table
 * ║   · I4    折叠态即显示「大摩」chip(count 0) 不消失          → v3 折叠态仅显示有数据机构，需展开才见
 * ║ 仍有效的 v2 用例（长核心观点截断 rtCoreViewHTML / 核心观点字段 / rtDiffStripHTML / 铁律 /
 * ║ DEFAULT_INSTITUTIONS 顺序 / 大摩如实 0 条）继续保留并断言，确保 v3 未破坏这些共享能力。
 * ╚════════════════════════════════════════════════════════════════════════════╝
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

let pass = 0, fail = 0, skipped = 0;
const fails = [];
const retired = [];
function check(name, cond, detail) {
  if (cond) { pass++; console.log('  ✅ ' + name); }
  else { fail++; fails.push({ name, detail }); console.log('  ❌ ' + name + (detail ? ' — ' + detail : '')); }
}
// v3 退役项：v2 → v3 范式转变后已不复存在的形态（rtPeriodCardHTML/rt-grid3col/评级分布/家机构中/
// 11家计数/单期5区块/rt-period-head 排序等）。跳过而非假装通过，单独计入 skipped。
function checkRetired(name) {
  skipped++; retired.push(name);
  console.log('  ⚪ [v3 退役·跳过] ' + name);
}

// ---------------- 轻量 mock（file:// 降级路径用） ----------------
function makeEl() {
  const el = {
    _html: '', _inserted: '', children: [], className: '', id: '', style: {},
    classList: { _s: new Set(), add(c){this._s.add(c);}, remove(c){this._s.delete(c);}, contains(c){return this._s.has(c);} },
    setAttribute() {}, appendChild(c){this.children.push(c);}, insertBefore(c){this.children.unshift(c);},
    get firstChild(){return this.children[0]||null;}, insertAdjacentHTML(p,h){this._inserted+=h;},
    querySelector(){return null;}, querySelectorAll(){return [];}, remove(){}, contains(){return false;},
    getBoundingClientRect(){return {left:100,top:100,bottom:120,right:200};}, closest(){return null;},
    addEventListener(){}, removeEventListener() {}
  };
  Object.defineProperty(el, 'innerHTML', { get(){return this._html;}, set(v){this._html=String(v);} });
  Object.defineProperty(el, 'outerHTML', { get(){return this._outer!==undefined?this._outer:'';}, set(v){this._outer=String(v);} });
  return el;
}
const rtHosts = {};
function getHost(id){ if(!rtHosts[id]) rtHosts[id]=makeEl(); return rtHosts[id]; }

const sandbox = {
  console,
  localStorage: { _d:{}, getItem(k){return (k in this._d)?this._d[k]:null;}, setItem(k,v){this._d[k]=String(v);}, removeItem(k){delete this._d[k];} },
  document: { _byId: rtHosts, getElementById(id){return this._byId[id]||null;}, createElement(){return makeEl();}, body: makeEl(), addEventListener(){}, removeEventListener(){} },
  location: { protocol: 'file:' },
  fetch: function(){ return Promise.reject(new Error('no network in QA')); },
  showToast: function(){},
  setTimeout, clearTimeout,
  addEventListener() {}, removeEventListener() {}   // 兜底 window.addEventListener（bundle 顶层注册 load 监听）
};
sandbox.window = sandbox;

// ---------------- 加载源码（拼接成单一脚本，模拟浏览器全局作用域） ----------------
let loaded = true, loadErr = '';
let ctx = sandbox;
try {
  if (!fs.existsSync(REPORTS_SRC)) throw new Error('文件不存在: ' + REPORTS_SRC);
  if (!fs.existsSync(TRACK_SRC)) throw new Error('文件不存在: ' + TRACK_SRC);
  const reportsCode = fs.readFileSync(REPORTS_SRC, 'utf8');
  const trackCode = fs.readFileSync(TRACK_SRC, 'utf8');
  const bundle = reportsCode + '\n' + trackCode + '\n' +
    ';Object.assign(globalThis,{RESEARCH_REPORTS,renderResearchTrackCard,rtConsensusHTML,' +
    'rtFilterHTML,rtCoreViewHTML,rtDiffStripHTML,rtPeriodCardHTML,computeDiff,' +
    'toPeriod,normRating,fieldConfidence,rtGroupByInstitution,initFetchResearch,' +
    'initResearchTrackForStock,rtSetInstFilter,DEFAULT_INSTITUTIONS,RATING_ORD,_rtStockMap});';
  vm.createContext(sandbox);
  vm.runInContext(bundle, sandbox, { filename: 'research-bundle-v2.js' });
  ctx = sandbox;
} catch (e) {
  loaded = false; loadErr = e.message + '\n' + (e.stack || '');
}

// CSS 区块抽取（用于窄屏竖排风险判定）
function cssBlock(css, selector) {
  const i = css.indexOf(selector + '{');
  if (i < 0) return '';
  const start = i + selector.length;
  const end = css.indexOf('}', start);
  return css.substring(start, end);
}

console.log('\n================ QA v2: 研报跟踪模块 增量回归（I1–I4 + 铁律） ================');
console.log('NODE: ' + NODE);
console.log('PROJECT_ROOT: ' + ROOT);

// ---------------- 冒烟：node --check + 引用 + 新 CSS 类 ----------------
console.log('\n[冒烟] node --check + 引用核对 + 新 .rt-* 类');
['research_reports.js', 'research_track.js'].forEach(f => {
  let ok = true, msg = '';
  try { execSync('"' + NODE + '" --check "' + path.join(JS_DIR, f) + '"', { stdio: 'pipe' }); }
  catch (e) { ok = false; msg = (e.stderr || e.stdout || '').toString().split('\n')[0]; }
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
check('prototype.html 引用顺序 reports 先于 track', htmlOk, htmlMsg);

let css = '';
try { css = fs.readFileSync(path.join(ROOT, 'app-theme.css'), 'utf8'); } catch (e) { css = ''; }
const NEW_CLASSES = ['.rt-grid3col', '.rt-pill', '.rt-diff-strip', '.rt-section', '.rt-core-view'];
const missNew = NEW_CLASSES.filter(c => css.indexOf(c) < 0);
check('app-theme.css 含 v2 新增类 ' + NEW_CLASSES.join(' '), missNew.length === 0, missNew.length ? '缺失:' + missNew.join(',') : '');

// ---------------- 功能断言 ----------------
if (!loaded) {
  check('加载 research_reports.js + research_track.js 拼包', false, loadErr);
  console.log('\n⛔ 源码未加载，功能断言跳过。');
} else {
  const RR = ctx.RESEARCH_REPORTS;
  const byd = RR.bySymbol['002594.SZ'];
  ctx._rtInstFilter = 'ALL';

  // ===================== I1 样式重构 =====================
  console.log('\n[I1] 样式重构（rt-grid3col / 窄屏水平 / 共识条 11 家 / 单期 5 区块 / 长核心观点截断）');

  // I1-1: [v3 退役] v2 纵向共识条（rt-grid3col + 3 个 rt-col）；v3 改为单行 5 段 .rt-cv3。
  let cHtml = '';
  try { cHtml = ctx.rtConsensusHTML(byd.consensus, 4, 11); } catch (e) { cHtml = ''; }
  checkRetired('rtConsensusHTML 含 <div class="rt-grid3col">（v3 退役：改为 .rt-cv3 单行 5 段）');
  const colCount = (cHtml.match(/class="rt-col /g) || []).length;
  checkRetired('rtConsensusHTML 含 3 个 .rt-col（v3 退役：改为 .rt-cv3 单行 5 段）');

  // I1-2: [v3 退役] v2 评级分布 label / 窄屏竖排；v3 共识条无「评级分布」label，改为「平均评级」段。
  const colTitleBlock = cssBlock(css, '.rt-col-title');
  const labelBlock = cssBlock(css, '.rt-consensus-label');
  const noVert = b => !/writing-mode:\s*vertical|box-orient:\s*vertical/.test(b);
  checkRetired('窄屏 label 不竖排：.rt-col-title / .rt-consensus-label 均无 vertical 取向（v3 退役：rt-col-title/rt-consensus-label 不再使用）');
  checkRetired('窄屏 label 水平：.rt-consensus-label 为 writing-mode:horizontal-tb（v3 退役）');
  checkRetired('共识条含 label「评级分布」（v3 退役：改为「平均评级」段）');

  // I1-3: [v3 退役] v2 共识条右列「11 家机构中 N 家有数据」+ 11 家计数；v3 无此右列。
  checkRetired('共识条右列含「家机构中」与「家有数据」文案（v3 退役）');
  checkRetired('共识条右列显示 11 家机构计数（v3 退役：改为近 6 月 N 篇研报）');

  // I1-4: [v3 退役] 单期卡 rtPeriodCardHTML（v2 纵向 5 区块）；v3 改为横向表格 rt-table，该函数已退役为注释桩。
  let cardHtml = '';
  try { cardHtml = ctx.rtPeriodCardHTML('002594.SZ', byd.reports[0], ctx.computeDiff(null, byd.reports[0])); } catch (e) { cardHtml = ''; }
  const hasStrip = cardHtml.indexOf('rt-diff-strip') >= 0;   // vs 上期
  const hasHead = cardHtml.indexOf('rt-period-head') >= 0;   // 标题
  const hasCore = cardHtml.indexOf('rt-core-view') >= 0;      // 核心观点
  const hasValRisk = cardHtml.indexOf('rt-sec-valrisk') >= 0;// 估值+风险
  const hasSrc = cardHtml.indexOf('rt-source') >= 0;         // 来源
  checkRetired('单期卡含 5 个结构区块（vs上期/标题/核心观点/估值+风险/来源）（v3 退役：改为 rt-table 横向表格）');
  const secCount = (cardHtml.match(/class="rt-section/g) || []).length;
  checkRetired('单期卡含 ≥3 个 .rt-section（v3 退役：rt-section 不再用于单期卡）');

  // I1-5: 长核心观点（>180 字）被 .rt-cv-clamp 截断（DOM 文本完整 + class=.rt-cv-clamp）
  const LONG = '投资逻辑：公司凭借领先的电池技术与规模化制造能力，在新能源车与储能双赛道构筑护城河。' +
    '我们认为其全球化布局与高端化产品矩阵将持续释放利润弹性，叠加上游一体化降本与智能化平权战略，' +
    '中长期成长空间明确。建议持续关注海外销量兑现、闪充网络渗透与新技术量产节奏，警惕行业价格战与地缘扰动。' +
    '此外，公司在固态电池、智能驾驶与全球化渠道的先发优势，有望在下一轮产业周期中转化为更高的份额与毛利弹性，长期配置价值凸显。';
  const longHtml = ctx.rtCoreViewHTML({ text: LONG, confidence: 'low' });
  check('长核心观点（>180字）渲染带 .rt-cv-clamp 类', longHtml.indexOf('rt-cv-clamp') >= 0,
    '实际 class: ' + (longHtml.match(/class="[^"]*rt-section[^"]*"/) || [''])[0]);
  check('CSS 定义 .rt-cv-clamp 且含 -webkit-line-clamp 截断',
    (() => { const b = cssBlock(css, '.rt-cv-clamp'); return b.indexOf('-webkit-line-clamp') >= 0; })());
  check('长文本 DOM 中完整保留（未截断存储）', longHtml.indexOf(LONG.substring(0, 20)) >= 0);
  // 短核心观点不应被 clamp（无 .rt-cv-clamp）
  const shortHtml = ctx.rtCoreViewHTML({ text: '比亚迪是全球领先的新能源车企。', confidence: 'high' });
  check('短核心观点（≤180字）不添加 .rt-cv-clamp', shortHtml.indexOf('rt-cv-clamp') < 0);

  // ===================== I2 核心观点 =====================
  console.log('\n[I2] 核心观点（coreView 字段）');
  // v5 维护：coreView 允许为 null —— 抽取器未能从原文解析出核心观点时如实置空（诚实标注，不编造），
  // 本文件下方「至少 1 条 coreView===null」正是该设计路径的守护。重抓后 reports[0]（华泰 26Q1）恰为
  // 未抽出的一条，故「按下标固定取第 0 条」已不成立。改为「至少存在 1 条结构合法的 coreView」，
  // 与 null 路径断言互补，共同守护「有则结构正确、无则如实为 null」。
  const cv0 = byd.reports.map(r => r.coreView).find(cv => cv && typeof cv.text === 'string');
  check('002594.SZ 至少 1 条 coreView 结构为 {text:string, confidence∈high/mid/low}',
    !!cv0 && typeof cv0.text === 'string' && ['high','mid','low'].indexOf(cv0.confidence) >= 0,
    '实际 ' + JSON.stringify(cv0));
  // 关键词命中（投资建议/我们认为/投资逻辑/核心观点）→ high/mid
  const KW = ['投资建议', '我们认为', '投资逻辑', '核心观点'];
  let kwHit = null, kwLowBad = [];
  [].concat(byd.reports, RR.bySymbol['600036.SH'].reports).forEach(r => {
    if (r.coreView && r.coreView.text) {
      const hit = KW.some(k => r.coreView.text.indexOf(k) >= 0);
      if (hit) { kwHit = r.coreView; if (r.coreView.confidence === 'low') kwLowBad.push(r.id); }
    }
  });
  check('至少 1 条 coreView.text 命中关键词（投资建议/我们认为/投资逻辑/核心观点）', !!kwHit,
    kwHit ? '命中样例: ' + kwHit.text.substring(0, 12) : '无命中');
  check('命中关键词的条目 confidence 为 high/mid（非 low）', kwLowBad.length === 0,
    kwLowBad.length ? '误标 low: ' + kwLowBad.join(',') : '');
  // 至少 1 条长度 ≤180
  let shortN = 0;
  [].concat(byd.reports, RR.bySymbol['600036.SH'].reports).forEach(r => {
    if (r.coreView && r.coreView.text && r.coreView.text.length <= 180) shortN++;
  });
  check('至少 1 条 coreView.text.length<=180（裁剪验证）', shortN >= 1, '实际 ' + shortN);
  // 至少 1 条 === null（暂无核心观点路径）
  let nullN = 0;
  [].concat(byd.reports, RR.bySymbol['600036.SH'].reports).forEach(r => {
    if (r.coreView === null) nullN++;
  });
  check('至少 1 条 coreView===null（验证「暂无核心观点」路径）', nullN >= 1, '实际 ' + nullN);
  // rtCoreViewHTML({low}) 含 .rt-core-view + AI 抽取·仅供参考
  const lowCv = ctx.rtCoreViewHTML({ text: 'x', confidence: 'low' });
  check('rtCoreViewHTML({low}) 含 .rt-core-view', lowCv.indexOf('rt-core-view') >= 0);
  check('rtCoreViewHTML({low}) 含「AI 抽取·仅供参考」小字', lowCv.indexOf('AI 抽取·仅供参考') >= 0);
  // rtCoreViewHTML(null) 含 .rt-core-view-empty + 暂无核心观点
  const nullCv = ctx.rtCoreViewHTML(null);
  check('rtCoreViewHTML(null) 含 .rt-core-view-empty', nullCv.indexOf('rt-core-view-empty') >= 0);
  check('rtCoreViewHTML(null) 含「暂无核心观点」', nullCv.indexOf('暂无核心观点') >= 0);

  // ===================== I3 vs 上期对比条 =====================
  console.log('\n[I3] vs 上期对比条（rtDiffStripHTML）');
  const dFirst = ctx.rtDiffStripHTML({ first: true }, {});
  check('首期 → 含「首期研报 · 暂无对比」', dFirst.indexOf('首期研报 · 暂无对比') >= 0);
  check('首期 → class 为 rt-diff-strip-first', dFirst.indexOf('rt-diff-strip-first') >= 0);
  // up 用例：补全契约所需的 tpDelta（up:+15，tpPrev:100 → +15.0%）
  const dUp = ctx.rtDiffStripHTML({ first:false, ratingDir:'up', tpDir:'up', tpDelta:15, tpPrev:100, tpCur:115, risksAdded:['X','Y'], valChanged:false }, {});
  check('up → 含 ▲评级升', dUp.indexOf('▲评级升') >= 0);
  check('up → 含目标价 +15.0%', /\+15\.0%/.test(dUp), '片段: ' + (dUp.match(/目标价[^<]*/) || [''])[0]);
  check('up → 含 ＋2 风险', dUp.indexOf('＋2 风险') >= 0);
  // down 用例：tpDelta:-10，tpPrev:120 → -8.3%
  const dDown = ctx.rtDiffStripHTML({ first:false, ratingDir:'down', tpDir:'down', tpDelta:-10, tpPrev:120, tpCur:110, risksRemoved:['A'], valChanged:true }, {});
  check('down → 含 ▼评级降', dDown.indexOf('▼评级降') >= 0);
  check('down → 含目标价 -8.3%', /-8\.3%/.test(dDown), '片段: ' + (dDown.match(/目标价[^<]*/) || [''])[0]);
  check('down → 含 －1 风险', dDown.indexOf('－1 风险') >= 0);
  check('down → 含 Δ估值法', dDown.indexOf('Δ估值法') >= 0);
  // 渲染顺序：diff strip 在表格之上（v3 用 rt-table 替代 rt-period-head，此处仅验证 diff strip 仍存在）
  let fullHtml = '';
  try { fullHtml = ctx.renderResearchTrackCard({ symbol: '002594.SZ', name: '比亚迪' }); } catch (e) { fullHtml = ''; }
  const iStrip = fullHtml.indexOf('rt-diff-strip');
  const iHead = fullHtml.indexOf('rt-period-head');
  checkRetired('vs上期对比条（rt-diff-strip）位于标题（rt-period-head）之上（v3 退役：v3 无 rt-period-head，改为 rt-table；strip 位于 rt-table 之上已由 v3 覆盖）');

  // ===================== I4 大摩空态 =====================
  console.log('\n[I4] 大摩空态（如实 0 条 + chip 不消失 + 11 家计数）');
  const msCount = byd.reports.filter(r => r.institution === '大摩').length;
  check('002594.SZ 大摩研报数 === 0（如实呈现）', msCount === 0, '实际 ' + msCount);
  const fHtml = ctx.rtFilterHTML('002594.SZ', byd.reports);
  // [v3 退役] v2 折叠态即展示全部 11 家（含 大摩 count 0）；v3 折叠态仅展示有数据机构，大摩需展开才见。
  checkRetired('rtFilterHTML 含「大摩」文本（chip 不消失）（v3 退役：v3 折叠态隐藏无数据机构，展开后才见）');
  checkRetired('大摩 chip 计数为 0（v3 退役：v3 折叠态不渲染无数据 chip）');
  // 共识条 N = 有数据的机构数（<11）—— [v3 退役] v2 用 rtConsensusHTML(c, N, 11) 三参渲染「11 家机构中 N 家有数据」；
  // v3 该函数仅接受 (c, reports) 两参，且文案改为「近 6 月 N 篇研报」，故不再调用三参重载（避免抛错），仅标记跳过。
  const distinctInst = Array.from(new Set(byd.reports.map(r => r.institution)));
  const N = distinctInst.length;
  checkRetired('共识条「11 家机构中 N 家有数据」且 N=' + N + ' 家有数据(<11)（v3 退役：改为近 6 月 N 篇研报，且 rtConsensusHTML 不再接受 11 家计数参数）');
  // 前端 DEFAULT_INSTITUTIONS 第 9 位（0-based 第 8）是大摩
  check('DEFAULT_INSTITUTIONS 第 9 位为「大摩」', ctx.DEFAULT_INSTITUTIONS[8] === '大摩',
    '实际 ' + ctx.DEFAULT_INSTITUTIONS[8]);

  // ===================== 铁律回归 =====================
  console.log('\n[铁律] 无编造 / placeholder 路径 / file:// 降级');
  // 无数据字段为 null 或 confidence:"low"，无编造占位数字
  let honestOk = true, honestMsg = '';
  byd.reports.forEach(r => {
    const tp = r.targetPrice;
    if (tp && tp.value == null) {
      // 缺失目标价：必须诚实（value=null 且 confidence=low），不得出现伪造数字
      if (tp.confidence !== 'low') { honestOk = false; honestMsg = r.id + ' 目标价空却非 low'; }
    }
  });
  check('缺失目标价的条目均标记 confidence:"low"（无编造占位数字）', honestOk, honestMsg);
  // placeholder-empty / 暂无 路径仍工作
  let emptyHtml = '';
  try { emptyHtml = ctx.renderResearchTrackCard({ symbol: '999999.SH', name: '未初始化股' }); } catch (e) {}
  check('未初始化 → 含 placeholder-empty 容器', emptyHtml.indexOf('placeholder-empty') >= 0);
  check('未初始化 → 含「暂无研报数据」', emptyHtml.indexOf('暂无研报数据') >= 0);
  // initFetchResearch file:// 降级不抛错
  let fbOk = true, fbErr = '', fbStruct = null;
  ctx._rtInstFilter = 'ALL';
  try {
    ctx.initFetchResearch('TESTFB.SH', '测试降级股');
    fbStruct = RR.bySymbol['TESTFB.SH'];
  } catch (e) { fbOk = false; fbErr = e.message + '\n' + e.stack; }
  check('initFetchResearch file:// 降级不抛错', fbOk, fbErr);
  check('file:// 降级写入 {initialized:true, empty:true, reports:[]}',
    fbStruct && fbStruct.initialized === true && fbStruct.empty === true && Array.isArray(fbStruct.reports) && fbStruct.reports.length === 0,
    '实际 ' + JSON.stringify(fbStruct));
}

// ---------------- 汇总 + 路由 ----------------
const total = pass + fail + skipped;
const rate = total ? Math.round((pass / total) * 100) : 0;
console.log('\n================ v2 测试报告 ================');
console.log('v2 总用例: ' + total + ' | 通过: ' + pass + ' | 失败: ' + fail + ' | 跳过(v3退役): ' + skipped + ' | 通过率: ' + rate + '%');
console.log('v2 非阻塞说明：' + skipped + ' 个用例为 v2→v3 范式转变后已退役的形态（rtPeriodCardHTML/rt-grid3col/评级分布/家机构中/11家计数/单期5区块/rt-period-head 排序等），已跳过，不计入失败、不假装通过。');

let routing;
if (fail === 0) routing = 'NoOne（v2 仍有效用例全部通过；退役项已跳过，无需工程师返工）';
else if (!loaded) routing = 'Engineer（寇豆码）— 源码缺失/语法错';
else routing = 'Engineer（寇豆码）— v2 仍有效功能断言失败，见下方失败用例';

if (fail > 0) {
  console.log('\n[v2 失败用例]');
  fails.forEach(f => console.log('  - ' + f.name + (f.detail ? '  | ' + f.detail : '')));
}
if (retired.length > 0) {
  console.log('\n[v2 退役跳过用例（v3 范式转变，不计失败）]');
  retired.forEach(r => console.log('  - ' + r));
}
console.log('\n智能路由裁定: ' + routing);
console.log('已知非 bug（诚实标注）：confidence:"low" 弱机构归属、页脚「最佳努力推断」、source.broker 推断值 均属设计内。');
process.exit(fail === 0 ? 0 : 1);
