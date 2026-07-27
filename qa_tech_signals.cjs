// 技术方向判断 + 买卖资金(技术推算) + 新指标纯函数 冒烟测试
// 覆盖：calcBOLL / calcBOLLWidth / calcBIAS / calcADX / calcVolumeStatus /
//       calcPriceVol / calcSupportResist / calcMultiPeriod / deriveFlowProxy /
//       computeSignalBundle / renderTechSignals / renderCapitalCard / computeTechScore
// 加载方式：vm 沙箱 + 真实 TK 引擎(require techkline.js → API) 作为 sandbox.TK，
// 使 buildCD 走真实蜡烛构造（含合成量），对短序列/空序列健壮。
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = __dirname;

let pass = 0, fail = 0;
const fails = [];
function check(name, cond, extra) {
  if (cond) { pass++; }
  else { fail++; fails.push(name + (extra !== undefined ? ' :: ' + JSON.stringify(extra) : '')); }
}
function load(file, sandbox) {
  const code = fs.readFileSync(path.join(ROOT, file), 'utf8');
  vm.runInContext(code, sandbox, { filename: file });
}
function loadCapture(file, idName) {
  let code = fs.readFileSync(path.join(ROOT, file), 'utf8');
  code += '\n;globalThis.' + idName + ' = (typeof ' + idName + ' !== "undefined") ? ' + idName + ' : null;';
  vm.runInContext(code, sandbox, { filename: file });
}

// ---- 假 DOM ----
function makeEl() {
  const el = {
    _html: '',
    set innerHTML(v) { this._html = v; },
    get innerHTML() { return this._html; },
    appendChild(c) { this._html += (c && c._html ? c._html : ''); },
    insertBefore(node) { const h = node && node._html ? node._html : ''; this._html = h + this._html; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
  };
  return el;
}
const els = {};
const document = {
  getElementById(id) { if (!els[id]) els[id] = makeEl(); return els[id]; },
  createElement() { return makeEl(); },
};

const sandbox = {
  console, document,
  showDetail: function () {}, renderDetail: function () {},
  calcSixGate: function () { return { noData: true }; },
  calcIntrinsicValues: function () { return []; },
  getIVJudge: function () { return { text: '', cls: '' }; },
  escapeHTML: function (s) { return String(s == null ? '' : s); },
  saveSettings: function () {},
  localStorage: { _m: {}, getItem(k) { return (k in this._m) ? this._m[k] : null; }, setItem(k, v) { this._m[k] = v; } },
};
sandbox.window = sandbox; sandbox.globalThis = sandbox;
vm.createContext(sandbox);

loadCapture('real_data.js', 'REAL_STOCK_DATA');
sandbox.allStocks = sandbox.REAL_STOCK_DATA;
// 真实 TK 引擎（vm 加载 → 设置 sandbox.TK = API，含 tkBuildCandles）供 buildCD 使用；
// 但因沙箱无真实 Canvas，禁用 TK.render 使面板走 SVG 回退路径，避免渲染崩溃。
try {
  load('js/techkline.js', sandbox);
  if (sandbox.TK && sandbox.TK.render) sandbox.TK.render = undefined;
} catch (e) { sandbox.TK = undefined; }
const techStock = sandbox.allStocks.find(function (x) {
  return x.price_history && Array.isArray(x.price_history.closes) && x.price_history.closes.length >= 60;
});
const anyStock = sandbox.allStocks[0];
sandbox.currentStockId = (techStock || anyStock).id;
// 技术面板集成（renderTechPanel）依赖：图③ 行业增长/通胀(macro_growth.js) +
// 研究融合 tech 模块(rsRenderSubset, js/research2.js) + 锚点导航(initDetailNavSpy, js/detail.js)；
// research2 模块运行时依赖 INDUSTRY_DATA/BUSINESS_SEGMENTS/FUNDAMENTAL_LIVE（与 qa_fundamental 一致）。
loadCapture('industry_data.js', 'INDUSTRY_DATA');
loadCapture('business_segments.js', 'BUSINESS_SEGMENTS');
loadCapture('js/fundamental_live.js', 'FUNDAMENTAL_LIVE');
loadCapture('macro_growth_data.js', 'MACRO_GROWTH');
load('js/macro_growth.js', sandbox);
load('js/detail.js', sandbox);
load('js/research2.js', sandbox);
load('js/panels.js', sandbox);
load('js/panels_tech.js', sandbox);
load('js/panels_fund.js', sandbox);
load('js/panels_sent.js', sandbox);

const P = sandbox;
const S = techStock || anyStock;

// ---- 1. 纯函数：基础不变量 ----
const ph = S.price_history;
const closes = ph.closes;
const boll = P.calcBOLL(closes, 20, 2);
check('calcBOLL 返回三数组', Array.isArray(boll.upper) && Array.isArray(boll.mid) && Array.isArray(boll.lower));
check('calcBOLL 末值上轨>中轨>下轨', (function () {
  const n = closes.length - 1;
  return boll.upper[n] > boll.mid[n] && boll.mid[n] > boll.lower[n];
})());
check('calcBOLL 前19个为 null', boll.mid.slice(0, 19).every(function (x) { return x == null; }));

const bw = P.calcBOLLWidth(closes, 20, 2, 20);
check('calcBOLLWidth 末带宽有限', typeof bw.width === 'number' && isFinite(bw.width));
check('calcBOLLWidth pos∈[0,1]', bw.pos == null || (bw.pos >= 0 && bw.pos <= 1), bw.pos);

const bias = P.calcBIAS(closes, 6);
const lastBias = P.lastVal ? P.lastVal(bias) : bias.filter(function (x) { return x != null; }).pop();
check('calcBIAS 末值有限', typeof lastBias === 'number' && isFinite(lastBias), lastBias);

const cd = P.buildCD(S);
check('buildCD 返回完整蜡烛', cd.n === closes.length && cd.h.length === cd.n && cd.l.length === cd.n && cd.c.length === cd.n);

const adx = P.calcADX(cd.h, cd.l, closes, 14);
check('calcADX 返回三数组', Array.isArray(adx.adx) && Array.isArray(adx.plusDI) && Array.isArray(adx.minusDI));
const adxLast = adx.adx.filter(function (x) { return x != null; }).pop();
check('calcADX 末值∈[0,100]', typeof adxLast === 'number' && adxLast >= 0 && adxLast <= 100, adxLast);

const vol = P.calcVolumeStatus(cd);
check('calcVolumeStatus 返回对象', vol && typeof vol === 'object');
check('calcVolumeStatus 量比有限', vol.ratio == null || (isFinite(vol.ratio) && vol.ratio > 0), vol.ratio);

const pv = P.calcPriceVol(cd);
check('calcPriceVol 含方向', ['bull', 'bear', 'neutral'].indexOf(pv.dir) >= 0, pv);

const kl = P.calcSupportResist(cd, closes[closes.length - 1], 60);
check('calcSupportResist 含 R1/S1', typeof kl.R1 === 'number' && typeof kl.S1 === 'number');
check('calcSupportResist R1>枢轴>S1', kl.R1 > kl.pivot && kl.pivot > kl.S1, [kl.R1, kl.pivot, kl.S1]);

const mp = P.calcMultiPeriod(S);
check('calcMultiPeriod 返回共振判定', mp && (mp.resonance === null || ['多头', '空头', '分歧'].indexOf(mp.resonance) >= 0), mp.resonance);

const fp = P.deriveFlowProxy(cd, 20);
check('deriveFlowProxy 有量能结构', fp.has && fp.volStruct && typeof fp.volStruct.upBig === 'number', fp.volStruct);

// ---- 2. computeSignalBundle ----
const bundle = P.computeSignalBundle(S);
check('computeSignalBundle ready', bundle.ready === true, bundle);
check('computeSignalBundle 12 维信号', bundle.signals.length === 12, bundle.signals.length);
check('computeSignalBundle 方向合法', ['bull', 'bear', 'neutral'].indexOf(bundle.dir) >= 0, bundle.dir);
check('computeSignalBundle 标签合法', ['看多', '看空', '震荡'].indexOf(bundle.label) >= 0, bundle.label);
check('computeSignalBundle 分数∈[0,100]', bundle.score >= 0 && bundle.score <= 100, bundle.score);
check('computeSignalBundle 强度∈[0,100]', bundle.strength >= 0 && bundle.strength <= 100, bundle.strength);
// 每个信号含必要字段
check('信号字段完整', bundle.signals.every(function (x) {
  return x.dim && x.note && ['bull', 'bear', 'neutral'].indexOf(x.dir) >= 0 && typeof x.weight === 'number';
}));

// ---- 3. renderTechSignals ----
const sigHTML = P.renderTechSignals(S);
check('renderTechSignals 含标题', sigHTML.indexOf('技术方向判断') >= 0);
check('renderTechSignals 含技术推算徽标', sigHTML.indexOf('技术推算') >= 0);
check('renderTechSignals 含方向标签', sigHTML.indexOf(bundle.label) >= 0);
check('renderTechSignals 含信号网格', sigHTML.indexOf('tech-sig-grid') >= 0 && sigHTML.indexOf('tech-sig-chip') >= 0);
check('renderTechSignals 含关键价位', sigHTML.indexOf('tech-key-levels') >= 0 && sigHTML.indexOf('近高') >= 0);
check('renderTechSignals 不含“示例”', sigHTML.indexOf('示例') < 0);

// ---- 4. renderCapitalCard（无真实数据的技术推算路径）----
const capHTML = P.renderCapitalCard(S);
check('renderCapitalCard 含标题', capHTML.indexOf('买卖资金分析') >= 0);
check('renderCapitalCard 含技术推算徽标', capHTML.indexOf('技术推算') >= 0);
check('renderCapitalCard 含量价配合', capHTML.indexOf('量价配合') >= 0);
check('renderCapitalCard 含量能结构', capHTML.indexOf('量能结构') >= 0);
check('renderCapitalCard 不含“示例”', capHTML.indexOf('示例') < 0);

// ---- 5. computeTechScore 纳入新指标 ----
const t = P.computeTechScore(S);
check('computeTechScore 分数∈[0,100]', t.score >= 0 && t.score <= 100, t.score);
check('computeTechScore 含 BOLL/BIAS/ADX 解读', t.detail.indexOf('BOLL带宽') >= 0 && t.detail.indexOf('ADX') >= 0, t.detail);
const tEmpty = P.computeTechScore({ price_history: { closes: [1, 2] } });
check('无K线→50·数据不足', tEmpty.score === 50 && tEmpty.label.indexOf('数据不足') >= 0, tEmpty);

// ---- 6. renderTechPanel 全路径（SVG 回退，TK 无 render）----
try {
  els['tab-tech'] = makeEl();
  P.renderTechPanel(S);
  const html = els['tab-tech'].innerHTML;
  check('renderTechPanel 含温度计', html.indexOf('技术面评估') >= 0);
  check('renderTechPanel 含资金卡', html.indexOf('买卖资金分析') >= 0);
  check('renderTechPanel 含方向卡', html.indexOf('技术方向判断') >= 0);
  check('renderTechPanel 不含“示例”', html.indexOf('示例') < 0);
} catch (e) {
  check('renderTechPanel 不报错', false, e.message);
}

console.log('\n==== qa_tech_signals ====');
console.log('PASS ' + pass + ' / FAIL ' + fail);
if (fail) { console.log('FAILURES:'); fails.forEach(function (f) { console.log('  - ' + f); }); process.exit(1); }
else console.log('ALL OK');
