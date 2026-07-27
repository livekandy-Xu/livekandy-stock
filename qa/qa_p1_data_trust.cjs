// P1 数据可信度回归测试（vm + 桩）：验证三件事
//   P1-1: 情绪 Tab 顶部含「数据来源说明」，且样本舆论(OPINION_DATA)相关卡片打「样本」徽标
//   P1-2: 无真实行情(K线合成)时 tkBuildCandles 标记 real:false 且写入 s.has_full_data=false
//   P1-3: SOCIAL_DATA 三平台全空时合并展示「暂无社交数据」占位（不重复三张待接入卡）
// 运行：node qa/qa_p1_data_trust.cjs
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

function fakeEl() {
  return {
    _html: '', className: '', style: {}, scrollTop: 0,
    set innerHTML(v) { this._html = v; }, get innerHTML() { return this._html; },
    classList: { toggle() {}, add() {}, remove() {} },
    querySelectorAll() { return []; }, querySelector() { return null; },
    insertAdjacentHTML() {}, getAttribute() { return null; }, addEventListener() {},
    getContext() { return null; }, clientWidth: 760, width: 0, height: 0,
  };
}
const store = new Map();
const localStorage = {
  getItem(k) { return store.has(k) ? store.get(k) : null; },
  setItem(k, v) { store.set(k, String(v)); },
  removeItem(k) { store.delete(k); },
};
const sandbox = {
  console, localStorage, setTimeout, clearTimeout, Date, Math, JSON, parseInt, parseFloat, isNaN,
  String, Number, Array, Object, RegExp, devicePixelRatio: 1,
  document: {
    getElementById() { return fakeEl(); },
    querySelector() { return null; },
    createElement() { return fakeEl(); },
    addEventListener() {},
  },
  window: {}, navigator: { sendBeacon() { return false; } },
  tipAttr: (s) => s,
};
sandbox.globalThis = sandbox; sandbox.window = sandbox;
vm.createContext(sandbox);

function run(code, label) {
  try { vm.runInContext(code, sandbox, { filename: label }); }
  catch (e) { console.error('LOAD FAIL ' + label + ': ' + e.message); process.exit(1); }
}

// 加载顺序参照 prototype.html（detail 在 panels 前）
// 注意：HEAT/OPINION/SOCIAL/CELEBRITY/MANAGEMENT 均为 window.X=（vm 下已落到 sandbox），无需桥接；
// 仅 REAL_STOCK_DATA 为 const 需显式桥接。
const BRIDGE = {
  'real_data.js': 'globalThis.REAL_STOCK_DATA = REAL_STOCK_DATA;',
};
[
  'real_data.js', 'opinion_data.js', 'heat_data.js', 'social_data.js',
  'celebrity_data.js', 'management_speech_data.js', 'industry_data.js',
  'macro_growth_data.js', 'business_segments.js',
  'js/detail.js', 'js/panels.js', 'js/panels_tech.js', 'js/panels_fund.js', 'js/panels_sent.js',
  'js/techkline.js',
].forEach((f) => run(read(f) + '\n;' + (BRIDGE[f] || '') + '\n;globalThis.__L="' + f + '";', f));

sandbox.allStocks = sandbox.REAL_STOCK_DATA;
let pass = 0, fail = 0;
const fails = [];
function check(n, c, e) { if (c) pass++; else { fail++; fails.push(n + (e !== undefined ? ' :: ' + JSON.stringify(e) : '')); } }

// ---- P1-2: tkBuildCandles real 标志 ----
const byd = sandbox.allStocks.find((x) => x.symbol === '002594.SZ'); // 有真实 price_history
const fake = sandbox.allStocks.find((x) => x.symbol === '300750.SZ') || sandbox.allStocks[0];
const noHist = Object.assign({}, fake, { price_history: null });

const cdReal = sandbox.TK.tkBuildCandles(byd);
check('P1-2 真实行情 real:true', cdReal.real === true, cdReal.real);
check('P1-2 真实行情 has_full_data=true', byd.has_full_data === true, byd.has_full_data);
const cdSynth = sandbox.TK.tkBuildCandles(noHist);
check('P1-2 合成行情 real:false', cdSynth.real === false, cdSynth.real);
check('P1-2 合成行情写 has_full_data=false', noHist.has_full_data === false, noHist.has_full_data);
check('P1-2 合成行情 420 根', cdSynth.n === 420, cdSynth.n);

// ---- P1-1 / P1-3: renderSentimentPanel 输出 ----
// 选一只 OPINION_DATA 样本股（分众传媒 002027.SZ 在 OPINION_DATA 中）
const sampleStock = sandbox.allStocks.find((x) => x.symbol === '002027.SZ') || sandbox.allStocks[0];
const s2 = Object.assign({}, sampleStock, { opinion: {} }); // 无实时 news -> 走样本
// 捕获 tab-sent 的 innerHTML
let captured = '';
const origGet = sandbox.document.getElementById;
sandbox.document.getElementById = (id) => {
  if (id === 'tab-sent') { const el = fakeEl(); const origSet = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'innerHTML'); return new Proxy(el, { set(t, k, v) { if (k === 'innerHTML') captured = v; t._html = v; return true; }, get(t, k) { return t[k]; } }); }
  return fakeEl();
};
try { sandbox.renderSentimentPanel(s2); } catch (e) { check('P1-1/3 renderSentimentPanel 不抛错', false, '' + e); }
sandbox.document.getElementById = origGet;

check('P1-1 含数据来源说明(src-note)', captured.indexOf('src-note') >= 0);
check('P1-1 说明提及 OPINION_DATA', captured.indexOf('OPINION_DATA') >= 0);
check('P1-1 新闻样本徽标(无实时news)', captured.indexOf('相关新闻') >= 0 && captured.indexOf('样本') >= 0);
check('P1-1 研报样本徽标', captured.indexOf('研报摘要') >= 0 && captured.indexOf('样本') >= 0);
check('P1-1 事件样本徽标', captured.indexOf('舆论事件标注') >= 0 && captured.indexOf('样本') >= 0);
check('P1-1 名人样本徽标', captured.indexOf('关联名人言论') >= 0 && captured.indexOf('样本') >= 0);

// P1-3: 全无社交数据 -> 合并占位
check('P1-3 社交全空合并占位', captured.indexOf('社交平台') >= 0 && captured.indexOf('均无可用数据') >= 0);

// P1-1 反向: 有实时 news 时新闻不标样本
const liveStock = Object.assign({}, sampleStock, { news: [{ title: 't', summary: 's', sentiment: '利好', time: '2026-01-01', source: 'x' }], opinion: {} });
let cap2 = '';
sandbox.document.getElementById = (id) => {
  if (id === 'tab-sent') { return new Proxy(fakeEl(), { set(t, k, v) { if (k === 'innerHTML') cap2 = v; return true; }, get(t, k) { return t[k]; } }); }
  return fakeEl();
};
try { sandbox.renderSentimentPanel(liveStock); } catch (e) { check('P1-1 实时news渲染不抛错', false, '' + e); }
sandbox.document.getElementById = origGet;
// 新闻卡标题处不带「样本」徽标（研报/事件/名人仍带）
const newsCardIdx = cap2.indexOf('相关新闻');
const afterNews = cap2.slice(newsCardIdx, newsCardIdx + 60);
check('P1-1 实时news新闻卡不标样本', afterNews.indexOf('样本') < 0, afterNews);

console.log('P1 数据可信度: PASS ' + pass + ' / FAIL ' + fail);
if (fail) { console.log('失败项:'); fails.forEach((f) => console.log('  - ' + f)); process.exit(1); }
console.log('✅ 全部通过');
