// QA：验证 (1) 三 Tab 页卡快捷跳转导航存在且锚点 target 均有对应 id；(2) PSR 进入 calcIntrinsicValues；(3) 深入商业分析卡渲染。
const fs = require('fs');
const vm = require('vm');

function makeEl() {
  return {
    _html: '',
    set innerHTML(v) { this._html = v; },
    get innerHTML() { return this._html; },
    querySelector: () => null,
    querySelectorAll: () => [],
    classList: { add() {}, remove() {}, toggle() {} },
    insertAdjacentHTML() {},
    scrollIntoView() {},
    getAttribute: () => null,
    setAttribute() {},
    dataset: {},
    style: {},
    appendChild() {},
    addEventListener() {},
  };
}
const els = {};
const documentStub = {
  getElementById: (id) => { if (!els[id]) els[id] = makeEl(); return els[id]; },
  querySelector: () => null,
  querySelectorAll: () => [],
  createElement: () => makeEl(),
};

const ctx = {
  console,
  document: documentStub,
  window: {},
  getComputedStyle: () => ({ overflowY: 'auto' }),
  IntersectionObserver: function () { this.observe = function () {}; this.disconnect = function () {}; },
  // 补齐受限沙箱缺失的浏览器/应用全局，使面板渲染在 initDetailNavSpy 不再抛错后能完整跑完：
  // - setTimeout：holders.js 的 fetchHoldersLive / notes 装饰逻辑会用到；
  // - decorateSectionExplainDetailTab：定义于 js/section_explain.js（本套件未加载），
  //   此处以 no-op 兜底，避免 renderTechPanel/renderFundamentalPanel/renderSentimentPanel 在
  //   initDetailNavSpy 之后的装饰步骤抛 ReferenceError（qa 套件仅校验导航锚点渲染，不依赖其副作用）。
  setTimeout: function (cb, ms) { return 0; },
  decorateSectionExplainDetailTab: function () {},
  localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
  alert: () => {}, confirm: () => true,
  getIVJudge: (d) => ({ text: d > 0 ? '低估' : (d < 0 ? '高估' : '合理'), cls: '' }),
  getBuyJudge: () => ({ text: '', cls: '' }),
  getSellJudge: () => ({ text: '', cls: '' }),
  getArbSpacePct: () => null,
  getSuggestedBuy: () => ({ basis: 'fallback', price: 0 }),
  getSuggestedSell: () => ({ basis: 'fallback', price: 0 }),
  saveSettings: () => {},
  Math, JSON, Date, Object, Array, String, Number, RegExp, isNaN, parseInt, parseFloat,
};
ctx.window = ctx;
ctx.globalThis = ctx;
vm.createContext(ctx);

// 仅加载函数型模块（避开 app.js / data.js 的加载期副作用），并按 prototype.html 依赖顺序
const dataFiles = [
  'real_data.js', 'extra_stocks.js', 'data_cache.js', 'business_segments.js', 'policy_data.js',
  'us_policy_data.js', 'opinion_data.js', 'heat_data.js', 'social_data.js', 'macro_data.js',
  'macro_growth_data.js', 'celebrity_data.js', 'management_speech_data.js', 'industry_data.js',
  'js/fundamental_live.js'
];
const jsFiles = [
  'js/state.js', 'js/detail.js', 'js/panels.js', 'js/panels_tech.js', 'js/panels_fund.js', 'js/panels_sent.js', 'js/intrinsic.js', 'js/sixgate.js', 'js/sotp.js',
  'js/buysell.js', 'js/notes.js', 'js/research.js', 'js/research2.js', 'js/macro_growth.js',
  'js/policy.js', 'js/us_policy.js', 'js/macro.js', 'js/celebrity.js'
];
function load(f) {
  try { vm.runInContext(fs.readFileSync(f, 'utf8') + '\n', ctx); }
  catch (e) { console.log('LOAD FAIL', f, e.message); }
}
dataFiles.concat(jsFiles).forEach(load);

// 暴露 REAL_STOCK_DATA 并构造 allStocks / currentStockId
vm.runInContext('globalThis.__D = (typeof REAL_STOCK_DATA !== "undefined") ? REAL_STOCK_DATA : null;', ctx);
ctx.allStocks = ctx.__D;
const sample = ctx.allStocks[0];
ctx.currentStockId = sample.id;

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra ? '  -> ' + extra : '')); }
}

function navTargets(html) {
  const nav = html.match(/<nav class="detail-nav detail-nav--pane" id="(\w+)">([\s\S]*?)<\/nav>/);
  if (!nav) return null;
  const targets = [];
  const re = /data-target="(\w+)"/g; let m;
  while ((m = re.exec(nav[2]))) targets.push(m[1]);
  return targets;
}
function allIds(html) {
  const ids = new Set();
  const re = /\sid="(\w+)"/g; let m;
  while ((m = re.exec(html))) ids.add(m[1]);
  return ids;
}

console.log('=== 1) PSR 进入 calcIntrinsicValues（买卖测算 内在价值）===');
const iv = ctx.calcIntrinsicValues(sample);
const psr = iv.find(r => r.name === '市销率PSR');
const dr = iv.find(r => r.name === '折现率估值');
check('calcIntrinsicValues 含 市销率PSR', !!psr);
check('calcIntrinsicValues 含 折现率估值', !!dr);
const _hasDDM = iv.some(r => r.name === 'DDM股息折现' && r.iv > 0);
const _expected = _hasDDM ? 9 : 8;
check('方法总数正确(' + _expected + '=格雷厄姆/林奇/DDM/DCF/巴菲特/PB-ROE/PSR/折现率+综合)', iv.length === _expected, '实际=' + iv.length);
check('PSR 对样本给出数值或诚实标不适用', !!psr && (psr.iv > 0 || psr.verdict.text === '不适用'));
check('折现率估值 对样本给出数值或诚实标不适用', !!dr && (dr.iv > 0 || dr.verdict.text === '不适用'));

console.log('=== 2) 深入商业分析 叙事卡（基本面 ⑧ 商业模式&护城河）===');
const biz = ctx.r2BizModel(sample);
check('r2BizModel 含 深入商业分析 卡', biz.indexOf('深入商业分析') >= 0);
check('含 商业模式/护城河推断 定性', biz.indexOf('商业模式') >= 0 && biz.indexOf('护城河推断') >= 0);
check('含 关键风险 与 程序化推断 标注', biz.indexOf('关键风险') >= 0 && biz.indexOf('程序化推断') >= 0);

console.log('=== 3) 三 Tab 页卡快捷跳转导航 ===');
function renderPanel(fnName, elId) {
  try {
    vm.runInContext(fnName + '(globalThis.__S);', ctx);
    return els[elId] ? els[elId]._html : '';
  } catch (e) { console.log('  render error ' + fnName + ': ' + e.message); return ''; }
}
ctx.__S = sample; // 供 render 函数使用（其签名接收 s）

const techHTML = renderPanel('renderTechPanel', 'tab-tech');
const fundHTML = renderPanel('renderFundamentalPanel', 'tab-fund');
const sentHTML = renderPanel('renderSentimentPanel', 'tab-sent');

[['技术面', techHTML], ['基本面', fundHTML], ['情绪面', sentHTML]].forEach(([label, html]) => {
  const targets = navTargets(html);
  check(label + ' 顶部含 detail-nav--pane 导航', !!targets);
  if (targets) {
    const ids = allIds(html);
    const missing = targets.filter(t => !ids.has(t));
    check(label + ' 所有锚点 target 均有对应 id', missing.length === 0, '缺失=' + missing.join(','));
    console.log('     导航锚点: ' + targets.join(', '));
  }
});

console.log('\n结果: ' + pass + ' 通过, ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
