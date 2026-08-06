// P1 数据可信度回归测试（vm + 桩）：验证三件事
//   P1-1: 情绪 Tab 顶部含「数据来源说明」，且样本舆论(OPINION_DATA)相关卡片打「样本」徽标；
//         并按 c088a79「详情页信息架构分层重排 + 删除无源样本模块」核对分层与迁出口径：
//           · 研报：已迁出情绪面样本卡，改由真实「研报跟踪」承载（src-note 指向「研报跟踪」）
//           · 舆论事件标注：属无源样本模块，已整体删除（不得复现）
//           · 信任分层：真实组（实时 / 有源数据） vs 样本组（样本 · 非实时）分组标注
//   P1-2: TK K线引擎已在重组中有意移除 —— 改为不变量断言 sandbox/window.TK 均未定义（无残留旧 K 线入口）
//   P1-3: 社交模块已随 c088a79 整体移除（renderSocialPlatformCard 成为未被调用的死代码）；
//         「不重复三张待接入卡」的守护意图以更强形式满足 —— 情绪面不渲染任何社交平台卡（0 张）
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
  NOTE_MODULES: {}, // notes.js / section_explain.js 装饰函数兜底（typeof 守卫依赖）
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
  'js/notes.js', // renderSentimentPanel 内调用 noteDecorateDetailTab（情绪面 Tab 注入笔记徽标），沙箱需加载 notes.js
  'js/section_explain.js', // noteDecorateDetailTab 内调用 decorateSectionExplainDetailTab，沙箱需加载 section_explain.js
].forEach((f) => run(read(f) + '\n;' + (BRIDGE[f] || '') + '\n;globalThis.__L="' + f + '";', f));

sandbox.allStocks = sandbox.REAL_STOCK_DATA;
let pass = 0, fail = 0;
const fails = [];
function check(n, c, e) { if (c) pass++; else { fail++; fails.push(n + (e !== undefined ? ' :: ' + JSON.stringify(e) : '')); } }

// ---- P1-2: TK K线引擎已在 c088a79 / 6a8093d 重组中有意移除（无真实行情合成路径）----
// TK 模块（含 tkBuildCandles / window.TK）全仓已删除；panels_tech.js 仅保留对 TK 的防御性引用（typeof TK !== 'undefined'）。
// 不变量：沙箱与 window 上均不得残留旧 K 线引擎入口（避免误以为 K 线可用而触发崩溃）。
check('P1-2 不变量：全局 TK 引擎已移除（sandbox.TK === undefined）', sandbox.TK === undefined, sandbox.TK);
check('P1-2 不变量：window.TK 未定义', sandbox.window.TK === undefined, sandbox.window.TK);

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
// 研报：c088a79 起不再以「研报摘要」样本卡出现在情绪面，改由真实「研报跟踪」承载，
// src-note 明确「<b>研报</b> 见「研报跟踪」（真实）」。守护意图不变：研报不得被当作样本数据呈现。
check('P1-1 研报改由真实「研报跟踪」承载（样本卡已迁出，不得复现「研报摘要」）',
  captured.indexOf('研报跟踪') >= 0 && captured.indexOf('研报摘要') < 0);
// 舆论事件标注：无源样本模块，c088a79 已整体删除。守护意图不变：无源模块不得回归。
check('P1-1 无源「舆论事件标注」模块已移除（c088a79 删除无源样本模块，不得复现）',
  captured.indexOf('舆论事件标注') < 0);
check('P1-1 名人样本徽标', captured.indexOf('关联名人言论') >= 0 && captured.indexOf('样本') >= 0);
// 徽标口径升级为分组级：真实组 / 样本组 分层标注（替代逐卡徽标的信任披露）
check('P1-1 信任分层：真实组（实时 / 有源数据）与样本组（样本 · 非实时）并存',
  captured.indexOf('真实组') >= 0 && captured.indexOf('实时 / 有源数据') >= 0 &&
  captured.indexOf('样本组') >= 0 && captured.indexOf('样本 · 非实时') >= 0);

// P1-3: 社交模块已整体移除 -> 情绪面不渲染任何社交平台卡（比「合并占位」更强：0 张待接入卡）
check('P1-3 社交模块已整体移除（无 sentSocial_ 卡、无「讨论热度」占位）',
  captured.indexOf('sentSocial_') < 0 && captured.indexOf('讨论热度') < 0);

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
