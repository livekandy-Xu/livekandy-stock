'use strict';
/*
 * qa_forward_pe.cjs
 * ----------------------------------------------------------------------------
 * StockInsight「预期市盈率（Forward P/E）」子卡 · 单元回归验证（工程师自测 + 复用沙箱语义）
 *
 * 仅加载 js/panels.js（加法原则：不依赖其他文件），在 vm 沙箱中桩好其依赖的全局
 * （document / allStocks / currentStockId / calcSixGate / calcIntrinsicValues /
 *  showDetail / renderDetail），独立验证：
 *   - calcForwardPE(s) 算法（4 个用例：财报同比 / 分析师优先 / 缺失数据 / 极端 g）
 *   - renderForwardPECard(s,cur,isHK) 输出（占位降级 + 真实渲染 + 来源标注）
 *   - renderFundamentalPanel 集成（新卡已接入 tab-fund）
 *
 * 运行：node qa_forward_pe.cjs   （在 StockInsight 根目录）
 * ----------------------------------------------------------------------------
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname);
const NODE = process.execPath;
const PANELS = path.join(ROOT, 'js/panels.js');
const SELF = path.join(ROOT, 'qa_forward_pe.cjs');

// ===================== 语法门禁 =====================
function nodeCheck(fp) {
  try { execFileSync(NODE, ['--check', fp], { stdio: 'pipe' }); return { ok: true, err: '' }; }
  catch (e) { return { ok: false, err: (e.stderr || e.stdout || e.message).toString().trim() }; }
}

// ===================== 最小 DOM 桩 =====================
function makeEl(id) {
  const el = {
    id: id || '',
    _innerHTML: '',
    classList: {
      _s: new Set(),
      add(c) { this._s.add(c); },
      remove(c) { this._s.delete(c); },
      contains(c) { return this._s.has(c); },
      toggle(c, f) {
        if (f === undefined) { this._s.has(c) ? this._s.delete(c) : this._s.add(c); }
        else { f ? this._s.add(c) : this._s.delete(c); }
        return this._s.has(c);
      }
    },
    style: {}, dataset: {}, scrollTop: 0, value: '', textContent: '',
    get innerHTML() { return this._innerHTML; },
    set innerHTML(v) { this._innerHTML = String(v); },
    appendChild() {}, removeChild() {}, remove() {},
    setAttribute() {}, getAttribute() { return null; }, addEventListener() {},
    querySelector() { return makeEl('q'); }, querySelectorAll() { return []; },
    getContext() { return new Proxy({}, { get: () => () => {}, set: () => true }); }
  };
  return el;
}
const store = new Map();
const documentStub = {
  getElementById(id) { if (!store.has(id)) store.set(id, makeEl(id)); return store.get(id); },
  querySelector(sel) { const k = 'sel:' + sel; if (!store.has(k)) store.set(k, makeEl(k)); return store.get(k); },
  querySelectorAll() { return []; },
  createElement() { return makeEl('created'); },
  addEventListener() {},
  body: makeEl('body')
};

// ===================== 依赖桩 =====================
// 注意：calcSixGate 返回的 stub 必须结构完整（gates[4] 含 metrics/verdict/scenario），
// 否则 renderValuationCard / renderLinkageCard 在拼接 innerHTML 时会抛错，导致面板集成测试无法成形。
// 这里提供一个"不崩溃"的六关 stub（noData:true → 财报质量卡走灰卡分支，不调用 renderSixgateQualityCard）。
function stubSixGate() {
  const metric = { status: 'na', value: '—' };
  const gate = { status: 'na', metrics: [metric, metric, metric] };
  const g5 = {
    status: 'na',
    metrics: [metric, metric, metric],
    verdict: { text: '—', cls: '' },
    scenario: { pP: null }
  };
  return { gates: [gate, gate, gate, gate, g5], overall: { cls: '', text: '' }, noData: true, sg: null };
}

const sandbox = {
  console: console,
  document: documentStub,
  // 顶层读取（panels.js 第21/27行 const _orig = showDetail/renderDetail）
  showDetail: function () {},
  renderDetail: function () {},
  // 渲染依赖
  allStocks: [],
  currentStockId: null,
  calcSixGate: stubSixGate,
  calcIntrinsicValues: function () { return []; },
  setTimeout: function () { return 0; },
  clearTimeout: function () {},
  encodeURIComponent: encodeURIComponent,
  decodeURIComponent: decodeURIComponent,
  escapeHTML: function (s) { return String(s == null ? '' : s); },
  localStorage: { _m: {}, getItem(k) { return (k in this._m) ? this._m[k] : null; }, setItem(k, v) { this._m[k] = v; } }
};
const context = vm.createContext(sandbox);
sandbox.window = sandbox; sandbox.globalThis = sandbox;

// ===================== 加载 js/panels.js =====================
let loadErr = null;
try {
  const src = fs.readFileSync(PANELS, 'utf8');
  vm.runInContext(src, context, { filename: 'js/panels.js' });
} catch (e) {
  loadErr = e;
}

// 面板集成（renderFundamentalPanel）依赖 research2(r2*/rsRenderSubset) 与详情页锚点导航(detail.js)；
// 其 research 模块运行时又依赖 INDUSTRY_DATA/BUSINESS_SEGMENTS/FUNDAMENTAL_LIVE（与 qa_fundamental 一致）。
// 加法原则：仅补充加载，不改动 panels.js 本身。
function _qaLoad(file) {
  const code = fs.readFileSync(path.join(ROOT, file), 'utf8');
  vm.runInContext(code + '\n;globalThis.__D = (typeof REAL_STOCK_DATA !== "undefined") ? REAL_STOCK_DATA : null;', context, { filename: file });
}
try {
  _qaLoad('industry_data.js');
  _qaLoad('business_segments.js');
  _qaLoad('js/fundamental_live.js');
  _qaLoad('js/research2.js');
  _qaLoad('js/detail.js');
  // 拆分后渲染函数移入 panels_fund/tech/sent.js；须在 detail.js 之后加载（registerDetailTab 来源）
  _qaLoad('js/panels_fund.js');
  _qaLoad('js/panels_tech.js');
  _qaLoad('js/panels_sent.js');
} catch (e) { /* 任一模块缺失不阻断 forward PE 单测 */ }

const calcForwardPE = context.calcForwardPE;
const renderForwardPECard = context.renderForwardPECard;
const renderFundamentalPanel = context.renderFundamentalPanel;

// ===================== 结果收集 =====================
const results = [];
function check(name, cond, detail) {
  results.push({ name, pass: !!cond, detail: detail || '' });
  return !!cond;
}
function approx(a, b, eps) { return Math.abs(a - b) <= (eps == null ? 1e-6 : eps); }

// ===================== 语法门禁 =====================
const ckPanels = nodeCheck(PANELS);
const ckSelf = nodeCheck(SELF);
check('S0: node --check js/panels.js', ckPanels.ok, ckPanels.ok ? '' : ckPanels.err);
check('S0: node --check qa_forward_pe.cjs', ckSelf.ok, ckSelf.ok ? '' : ckSelf.err);

if (loadErr) {
  check('L0: js/panels.js vm 加载无抛错', false, (loadErr && (loadErr.stack || loadErr.message)) || String(loadErr));
} else if (!calcForwardPE || !renderForwardPECard || !renderFundamentalPanel) {
  check('L0: 全局函数 calcForwardPE / renderForwardPECard / renderFundamentalPanel 已暴露', false,
    'calc=' + !!calcForwardPE + ' renderCard=' + !!renderForwardPECard + ' renderPanel=' + !!renderFundamentalPanel);
} else {
  check('L0: js/panels.js vm 加载无抛错且新函数已暴露', true, '');

  // ===================== 1. 直接测 calcForwardPE — 4 个用例 =====================
  const caseA = {
    id: 'T1', market: 'sh', currency: '¥', total_market_cap_yi: 1000,
    annual_financials: { '2024': { revenue: 100, profit: 100 }, '2025': { revenue: 120, profit: 110 } },
    sixgate: { profit_growth: 10, fetched_period: '20251231' }, pe_ttm: 9.09
  };
  const caseB = JSON.parse(JSON.stringify(caseA));
  caseB.id = 'T2';
  caseB.analyst_forecast = { net_profit_growth: 20 };
  const caseC = { id: 'T3', market: 'sh', total_market_cap_yi: 1000 }; // 无 annual_financials
  const caseD = {
    id: 'T4', market: 'sh', total_market_cap_yi: 1000,
    annual_financials: { '2025': { profit: 100 } }, sixgate: { profit_growth: -60 }
  };

  // 用例 A（财报同比）
  const rA = calcForwardPE(caseA);
  check('A: hasData===true', rA.hasData === true, 'hasData=' + rA.hasData);
  check('A: g===10', rA.g === 10, 'g=' + rA.g);
  check('A: gSource==="财报同比"', rA.gSource === '财报同比', 'gSource=' + rA.gSource);
  check('A: forwardProfit12M≈121', approx(rA.forwardProfit12M, 121), 'fwd12=' + rA.forwardProfit12M);
  check('A: forwardPE≈8.26 (1000/121)', approx(rA.forwardPE, 1000 / 121), 'fwdPE=' + rA.forwardPE);
  check('A: trailingPEcalc≈9.09 (1000/110)', approx(rA.trailingPEcalc, 1000 / 110), 'ttmPE=' + rA.trailingPEcalc);
  check('A: extreme===false', rA.extreme === false, 'extreme=' + rA.extreme);

  // 用例 B（分析师优先）
  const rB = calcForwardPE(caseB);
  check('B: g===20', rB.g === 20, 'g=' + rB.g);
  check('B: gSource==="分析师一致预期"', rB.gSource === '分析师一致预期', 'gSource=' + rB.gSource);
  check('B: forwardPE≈7.58 (1000/132)', approx(rB.forwardPE, 1000 / 132), 'fwdPE=' + rB.forwardPE);
  check('B: extreme===false', rB.extreme === false, 'extreme=' + rB.extreme);

  // 用例 C（缺失数据）
  const rC = calcForwardPE(caseC);
  check('C: hasData===false', rC.hasData === false, 'hasData=' + rC.hasData);

  // 用例 D（极端 g）
  const rD = calcForwardPE(caseD);
  check('D: extreme===true', rD.extreme === true, 'extreme=' + rD.extreme);
  // 注：任务书写作 "forwardPE≈2.5（1000/40）"，但 1000/40=25；此处按公式断言正确值 25，并标注需求笔误。
  check('D: forwardPE===25 (1000/40，任务书"2.5"为笔误)', approx(rD.forwardPE, 25), 'fwdPE=' + rD.forwardPE);

  // ===================== 2. 测 renderForwardPECard 输出 =====================
  function assertRender(name, s, mustContain) {
    let html = '';
    try { html = renderForwardPECard(s, '¥', false); }
    catch (e) { check(name + ' [无异常]', false, (e && e.message) || String(e)); return; }
    let ok = true; let miss = [];
    mustContain.forEach(t => { if (html.indexOf(t) < 0) { ok = false; miss.push(t); } });
    check(name, ok, ok ? ('len=' + html.length) : ('缺失:' + JSON.stringify(miss)));
  }
  // 数据用例：必须含「预期市盈率」「未来12月预期净利润」+ 各自特定 token
  assertRender('R-A: renderForwardPECard(用例A)', caseA,
    ['预期市盈率', '未来12月预期净利润', '8.26', '财报同比']);
  assertRender('R-B: renderForwardPECard(用例B)', caseB,
    ['预期市盈率', '未来12月预期净利润', '分析师一致预期']);
  // 缺失用例：灰卡占位
  assertRender('R-C: renderForwardPECard(用例C)', caseC,
    ['预期市盈率', '财报数据缺失']);

  // ===================== 3. 面板集成（轻量） =====================
  try {
    // 构造一个 #tab-fund 元素并调用面板
    documentStub.getElementById('tab-fund'); // 确保 store 中有该元素
    renderFundamentalPanel(caseA);
    const fundHTML = store.get('tab-fund') ? store.get('tab-fund')._innerHTML : '';
    check('P: tab-fund innerHTML 含「预期市盈率」', fundHTML.indexOf('预期市盈率') >= 0, 'len=' + fundHTML.length);
    check('P: tab-fund innerHTML 含 8.26（新卡已接入面板）', fundHTML.indexOf('8.26') >= 0,
      '命中8.26=' + (fundHTML.indexOf('8.26') >= 0));
    check('P: tab-fund innerHTML 含「核心估值」（既有估值卡未被破坏）', fundHTML.indexOf('核心估值') >= 0, '');
    check('P: tab-fund innerHTML 含「分红回报」（既有分红卡未被破坏）', fundHTML.indexOf('分红回报') >= 0, '');
  } catch (e) {
    check('P: renderFundamentalPanel(用例A) 无异常', false, (e && e.stack || e.message) || String(e));
  }
}

// ===================== 汇总 =====================
const total = results.length;
const passed = results.filter(r => r.pass).length;
const failed = results.filter(r => !r.pass);
const passRate = total ? Math.round(passed / total * 100) : 0;

const out = [];
out.push('==================================================================');
out.push('  StockInsight · 预期市盈率（Forward P/E）子卡 · 单元回归验证');
out.push('==================================================================');
out.push('运行环境   : node ' + NODE);
out.push('测试项总数 : ' + total + '  |  通过 ' + passed + '  |  失败 ' + failed.length);
out.push('通过率     : ' + passRate + '%');
out.push('------------------------------------------------------------------');
results.forEach(r => {
  out.push('  [' + (r.pass ? 'PASS' : 'FAIL') + '] ' + r.name + (r.detail ? '  | ' + r.detail : ''));
});
if (failed.length) {
  out.push('------------------------------------------------------------------');
  out.push('失败项     : ' + failed.map(r => r.name).join(' ; '));
}
out.push('------------------------------------------------------------------');
out.push('说明       : 用例D需求笔误 "forwardPE≈2.5（1000/40）"，实际 1000/40=25；本测试按透明公式断言 25。');
out.push('==================================================================');

const report = out.join('\n');
console.log(report);
try { fs.writeFileSync(path.join(ROOT, 'qa_forward_pe_report.md'), report, 'utf8'); } catch (e) {}

process.exit(failed.length === 0 ? 0 : 2);
