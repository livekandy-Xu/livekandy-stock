/**
 * QA 独立回归测试：财报跟踪（单季）卡片「同比 / 环比」口径切换
 * ------------------------------------------------------------------
 * 被测源码：js/panels_fund.js
 *   qtrackPrevQuarterPeriod / qtrackDiffSingle / qtrackYoyPct
 *   qtrackSetBasis / qtrackRerender / renderQuarterlyTrackCard / _qtrackBasis
 *
 * 测试原则（Edward · QA）：
 *   1. 期望值由**本文件内独立编写的参考实现 refXxx** 从原始 YTD 数据算出，
 *      不复用被测源码的任何 helper（避免"用 bug 验证 bug"）。
 *   2. 关键样本另加**手工笔算硬编码值**双保险（防参考实现与被测实现同错）。
 *   3. 只读业务源码，不修改任何业务文件。
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');

let pass = 0, fail = 0;
const fails = [];
function check(name, cond, extra) {
  if (cond) { pass++; console.log('  ✅ ' + name); }
  else { fail++; fails.push(name + (extra !== undefined ? ' :: ' + JSON.stringify(extra) : '')); console.log('  ❌ ' + name + (extra !== undefined ? ' :: ' + JSON.stringify(extra) : '')); }
}
function near(a, b, tol) {
  if (a == null || b == null) return false;
  return Math.abs(a - b) <= (tol == null ? 1e-6 : tol);
}
function section(t) { console.log('\n=== ' + t + ' ==='); }

// ---------------------------------------------------------------- 假 DOM
const rerenderLog = [];      // 记录每次 outerHTML 替换的 HTML
function makeEl(id) {
  let html = '';
  return {
    id: id,
    get outerHTML() { return html; },
    set outerHTML(v) { html = v; rerenderLog.push(v); },
    get innerHTML() { return html; },
    set innerHTML(v) { html = v; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    appendChild() {},
  };
}
const els = {};
const documentStub = {
  getElementById(id) {
    // 只有卡片容器存在；其余 id 返回 null，模拟真实页面
    if (id === 'fundQuarterlyTrack') { if (!els[id]) els[id] = makeEl(id); return els[id]; }
    return null;
  },
  createElement() { return makeEl('tmp'); },
};

// ---------------------------------------------------------------- 沙箱
const sandbox = {
  console,
  document: documentStub,
  // 真实工具函数（与生产实现逐字一致，避免桩失真）
  fmtNum: function (v) { if (v == null || isNaN(v)) return '—'; return (Math.round(v * 100) / 100).toString(); },
  rtEsc: function (s) {
    if (s == null) return '';
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  },
  allStocks: [],
  // 页面装配桩（本测试只关心财报跟踪卡，不驱动 tab 注册）
  registerDetailTab: function () {},
  addEventListener: function () {},
  setTimeout: setTimeout, clearTimeout: clearTimeout,
  requestAnimationFrame: function (cb) { return 0; },
  localStorage: { _m: {}, getItem(k) { return (k in this._m) ? this._m[k] : null; }, setItem(k, v) { this._m[k] = String(v); }, removeItem(k) { delete this._m[k]; } },
};
sandbox.window = sandbox; sandbox.globalThis = sandbox;
vm.createContext(sandbox);

function load(file) {
  const code = fs.readFileSync(path.join(ROOT, file), 'utf8');
  vm.runInContext(code, sandbox, { filename: file });
}
load('js/quarterly_financials.js');   // const QUARTERLY_FINANCIALS（同 context 词法可见）
load('js/panels_fund.js');            // 被测源码

// 把 const 声明的数据集捞出来供测试读取
const QF = vm.runInContext('QUARTERLY_FINANCIALS', sandbox);
const call = (fnName, ...args) =>
  vm.runInContext('(' + fnName + ')', sandbox).apply(sandbox, args);

// ------------------------------------------------- QA 独立参考实现（不复用源码）
const refNum = v => { if (v == null || v === '') return null; const n = Number(v); return isFinite(n) ? n : null; };
const refNp = r => { const a = refNum(r.net_profit_yi); return a != null ? a : refNum(r.profit_yi); };
function refIndex(rows) { const m = {}; (rows || []).forEach(r => { if (r && r.period != null && m[String(r.period)] === undefined) m[String(r.period)] = r; }); return m; }
function refSingle(idx, period) {
  const p = String(period == null ? '' : period);
  if (p.length !== 8) return { rev: null, np: null };
  const cur = idx[p];
  if (!cur) return { rev: null, np: null };
  const mmdd = p.slice(4, 8);
  if (mmdd === '0331') return { rev: refNum(cur.revenue_yi), np: refNp(cur) };
  const PREV = { '0630': '0331', '0930': '0630', '1231': '0930' };
  const pm = PREV[mmdd];
  if (!pm) return { rev: null, np: null };
  const prev = idx[p.slice(0, 4) + pm];
  if (!prev) return { rev: null, np: null };
  const sub = (a, b) => (a == null || b == null) ? null : Math.round((a - b) * 1e6) / 1e6;
  return { rev: sub(refNum(cur.revenue_yi), refNum(prev.revenue_yi)), np: sub(refNp(cur), refNp(prev)) };
}
function refPrevQuarter(period) {
  const p = String(period == null ? '' : period);
  if (p.length !== 8) return '';
  const y = parseInt(p.slice(0, 4), 10);
  if (!isFinite(y)) return '';
  const mmdd = p.slice(4, 8);
  if (mmdd === '0331') return String(y - 1) + '1231';   // 跨年：Q1 的上一季 = 去年 Q4
  if (mmdd === '0630') return String(y) + '0331';
  if (mmdd === '0930') return String(y) + '0630';
  if (mmdd === '1231') return String(y) + '0930';
  return '';
}
// 诚实红线：基数缺失 / 0 / 负 → null（显「—」）
function refPct(cur, prev) {
  if (cur == null || prev == null) return null;
  if (prev <= 0) return null;
  const v = (cur - prev) / Math.abs(prev) * 100;
  return isFinite(v) ? v : null;
}

// ------------------------------------------------- HTML 抽取工具
function extractRows(html) {
  const out = {};
  const trRe = /<tr class="qtrack-row2">([\s\S]*?)<\/tr>/g;
  let m;
  while ((m = trRe.exec(html)) !== null) {
    const inner = m[1];
    const lm = /<td class="qtrack-rowlabel2">([\s\S]*?)<\/td>/.exec(inner);
    const label = lm ? lm[1] : '?';
    const cells = [];
    const tdRe = /<td class="qtrack-col2[^"]*">([\s\S]*?)<\/td>/g;
    let t;
    while ((t = tdRe.exec(inner)) !== null) cells.push(t[1]);
    out[label] = cells;
  }
  return out;
}
function cellPct(cellHTML) {
  // 数值模式：`1502.25 <small class="down">-11.8%</small>`；增速模式：`-11.8%` 或 `—`
  const sm = /<small class="[^"]*">([^<]*)<\/small>/.exec(cellHTML);
  const txt = sm ? sm[1] : cellHTML.trim();
  if (txt === '—' || txt === '') return null;
  const n = parseFloat(txt.replace('%', '').replace('+', ''));
  return isFinite(n) ? n : null;
}
function headerPeriods(html) {
  const out = [];
  const re = /<th class="qtrack-col2">([^<]*)</g;
  let m; while ((m = re.exec(html)) !== null) out.push(m[1]);
  return out;
}
function basisActive(html) {
  const yoy = /class="qtrack-basis-btn active"[^>]*onclick="qtrackSetBasis\([^)]*'yoy'\)">同比/.test(html);
  const qoq = /class="qtrack-basis-btn active"[^>]*onclick="qtrackSetBasis\([^)]*'qoq'\)">环比/.test(html);
  return { yoy, qoq };
}

// ================================================================= T1 语法/加载
section('T1 加载与全局初始状态');
check('js/panels_fund.js 可加载（无语法/运行时错误）', typeof vm.runInContext('typeof renderQuarterlyTrackCard', sandbox) === 'string' && vm.runInContext('typeof renderQuarterlyTrackCard', sandbox) === 'function');
check('QUARTERLY_FINANCIALS 数据集可用', !!(QF && QF.bySymbol && Object.keys(QF.bySymbol).length > 0), QF && QF.bySymbol ? Object.keys(QF.bySymbol).length : null);
check('默认 _qtrackBasis === "yoy"（默认同比）', vm.runInContext('_qtrackBasis', sandbox) === 'yoy', vm.runInContext('_qtrackBasis', sandbox));
['qtrackPrevQuarterPeriod', 'qtrackDiffSingle', 'qtrackYoyPct', 'qtrackSetBasis', 'qtrackRerender'].forEach(fn => {
  check('函数存在：' + fn, vm.runInContext('typeof ' + fn, sandbox) === 'function');
});

// ================================================================= T2 qtrackPrevQuarterPeriod
section('T2 qtrackPrevQuarterPeriod 上一季映射（含跨年边界）');
const prevCases = [
  ['20260630', '20260331', 'Q2 → 同年 Q1'],
  ['20260930', '20260630', 'Q3 → 同年 Q2'],
  ['20261231', '20260930', 'Q4 → 同年 Q3'],
  ['20260331', '20251231', '★跨年 Q1 → 去年 Q4'],
  ['20200331', '20191231', '★跨年 Q1 → 去年 Q4（另一年份）'],
  ['20260430', '', '非规范 MMDD → ""'],
  ['20261130', '', '非规范 MMDD → ""'],
  ['2026Q1', '', '非 YYYYMMDD 格式 → ""'],
  ['', '', '空串 → ""'],
  [null, '', 'null → ""'],
  [undefined, '', 'undefined → ""'],
  ['abcd0331', '', '年份非数字 → ""'],
];
prevCases.forEach(([inp, exp, desc]) => {
  const got = call('qtrackPrevQuarterPeriod', inp);
  check('prevQuarter(' + JSON.stringify(inp) + ') = ' + JSON.stringify(exp) + '  [' + desc + ']', got === exp, { got, exp });
});
// 数字型入参（防御性）
check('prevQuarter(20260331 数字) = "20251231"', call('qtrackPrevQuarterPeriod', 20260331) === '20251231', call('qtrackPrevQuarterPeriod', 20260331));
// 与参考实现全量交叉验证
let prevMismatch = [];
['20240331', '20240630', '20240930', '20241231', '20250331', '20250630', '20250930', '20251231', '20260331'].forEach(p => {
  const g = call('qtrackPrevQuarterPeriod', p), e = refPrevQuarter(p);
  if (g !== e) prevMismatch.push({ p, g, e });
});
check('prevQuarter 与 QA 参考实现全量一致', prevMismatch.length === 0, prevMismatch);

// ================================================================= T3 真实数据环比数值核对
section('T3 真实数据：环比数值 vs QA 独立参考实现');
const SYMS = ['002594.SZ', '600519.SH'];
SYMS.forEach(sym => {
  const rows = QF.bySymbol[sym];
  const idx = refIndex(rows);
  const periods = rows.slice(0, 8).map(r => r.period);
  const diffs = [];
  periods.forEach(p => {
    const got = call('qtrackDiffSingle', rows, p);
    const curS = refSingle(idx, p);
    const prevP = refPrevQuarter(p);
    const prevS = prevP ? refSingle(idx, prevP) : { rev: null, np: null };
    const expRevQoq = refPct(curS.rev, prevS.rev);
    const expNpQoq = refPct(curS.np, prevS.np);
    const okRev = (expRevQoq == null) ? (got.revQoq == null) : near(got.revQoq, expRevQoq, 1e-9);
    const okNp = (expNpQoq == null) ? (got.npQoq == null) : near(got.npQoq, expNpQoq, 1e-9);
    if (!okRev || !okNp) diffs.push({ p, prevP, got: { revQoq: got.revQoq, npQoq: got.npQoq }, exp: { revQoq: expRevQoq, npQoq: expNpQoq } });
    // 同时确认单季值本身正确
    if (curS.rev != null && !near(got.revenue, curS.rev, 1e-6)) diffs.push({ p, single: 'rev', got: got.revenue, exp: curS.rev });
    if (curS.np != null && !near(got.netProfit, curS.np, 1e-6)) diffs.push({ p, single: 'np', got: got.netProfit, exp: curS.np });
  });
  check(sym + ' 全部 8 期 revQoq/npQoq 与参考实现一致', diffs.length === 0, diffs);
});

// --- 手工笔算硬编码双保险（数据来自 js/quarterly_financials.js，笔算见 QA 报告） ---
section('T3b 手工笔算样本（防"参考实现与被测实现同错"）');
const byd = QF.bySymbol['002594.SZ'];
const mao = QF.bySymbol['600519.SH'];
const manual = [
  // [rows, period, 字段, 期望值, 说明]
  [byd, '20260331', 'revQoq', -36.7999, 'BYD 26Q1 营收环比：(1502.25 − (8039.65−5662.66)=2376.99)/2376.99 = −36.80%'],
  [byd, '20260331', 'npQoq', -57.1309, 'BYD 26Q1 净利环比：(40.85 − (337.61−242.32)=95.29)/95.29 = −57.13%'],
  [byd, '20260331', 'revYoy', -11.8191, 'BYD 26Q1 营收同比：(1502.25 − 1703.60)/1703.60 = −11.82%'],
  [byd, '20251231', 'revQoq', 21.9062, 'BYD 25Q4 营收环比：(2376.99 − 1949.85)/1949.85 = +21.91%'],
  [byd, '20251231', 'npQoq', 16.3066, 'BYD 25Q4 净利环比：(95.29 − 81.93)/81.93 = +16.31%'],
  [byd, '20250930', 'revQoq', -2.9544, 'BYD 25Q3 营收环比：(1949.85 − 2009.21)/2009.21 = −2.95%'],
  [byd, '20250630', 'npQoq', -30.1494, 'BYD 25Q2 净利环比：(65.96 − 94.43)/94.43 = −30.15%'],
  [byd, '20250331', 'revQoq', -38.0173, 'BYD 25Q1 营收环比（跨年基期 24Q4=2748.51）：(1703.60−2748.51)/2748.51 = −38.02%'],
  [mao, '20260331', 'revQoq', 33.4914, '茅台 26Q1 营收环比：(539.09 − (1688.38−1284.54)=403.84)/403.84 = +33.49%'],
  [mao, '20260331', 'npQoq', 52.9195, '茅台 26Q1 净利环比：(281.54 − (853.10−668.99)=184.11)/184.11 = +52.92%'],
  [mao, '20260331', 'revYoy', 6.5375, '茅台 26Q1 营收同比：(539.09 − 506.01)/506.01 = +6.54%'],
];
manual.forEach(([rows, p, field, exp, desc]) => {
  const got = call('qtrackDiffSingle', rows, p)[field];
  check(desc, near(got, exp, 0.01), { got, exp });
});

// --- ★ 跨年边界防回归：26Q1 环比基期必须是 25Q4，不得是 25Q1 ---
section('T3c ★跨年边界防回归（常见 bug：Q1 环比误取去年 Q1）');
[['002594.SZ', byd, -36.7999, -11.8191], ['600519.SH', mao, 33.4914, 6.5375]].forEach(([sym, rows, qoqExp, yoyExp]) => {
  const d = call('qtrackDiffSingle', rows, '20260331');
  check(sym + ' 26Q1 revQoq = 对 25Q4 的环比 (' + qoqExp.toFixed(2) + '%)', near(d.revQoq, qoqExp, 0.01), d.revQoq);
  check(sym + ' 26Q1 revQoq ≠ 去年同季同比值 (' + yoyExp.toFixed(2) + '%)  ← bug 判别', !near(d.revQoq, yoyExp, 0.01), { revQoq: d.revQoq, yoyVal: yoyExp });
  check(sym + ' 26Q1 revYoy 仍为同比 (' + yoyExp.toFixed(2) + '%)（环比不污染同比）', near(d.revYoy, yoyExp, 0.01), d.revYoy);
});

// ================================================================= T4 合成数据边界
section('T4 合成数据：基数 0 / 负 / 缺失 → null（显「—」）+ Q4 基期口径');
function synth(list) { return list.map(o => ({ period: o.p, label: o.p, revenue_yi: o.rev, net_profit_yi: o.np })); }

// (a) 环比基数 = 0
const rowsZero = synth([
  { p: '20260331', rev: 100, np: 10 },
  { p: '20251231', rev: 500, np: 50 },   // Q4 单季 = 500-500 = 0
  { p: '20250930', rev: 500, np: 50 },
  { p: '20250630', rev: 300, np: 30 },
  { p: '20250331', rev: 100, np: 10 },
]);
let d = call('qtrackDiffSingle', rowsZero, '20260331');
check('基数=0 → revQoq === null（显「—」，不是 0/Infinity）', d.revQoq === null, d.revQoq);
check('基数=0 → npQoq === null', d.npQoq === null, d.npQoq);

// (b) 环比基数为负
const rowsNeg = synth([
  { p: '20260331', rev: 100, np: 10 },
  { p: '20251231', rev: 400, np: 40 },   // Q4 单季 = 400-500 = -100
  { p: '20250930', rev: 500, np: 50 },
  { p: '20250630', rev: 300, np: 30 },
  { p: '20250331', rev: 100, np: 10 },
]);
d = call('qtrackDiffSingle', rowsNeg, '20260331');
check('基数<0 → revQoq === null（不给误导性符号反转的增长率）', d.revQoq === null, d.revQoq);

// (c) 上一季报告期整体缺失
const rowsMissing = synth([{ p: '20260331', rev: 100, np: 10 }]);
d = call('qtrackDiffSingle', rowsMissing, '20260331');
check('上一季缺失 → revQoq === null', d.revQoq === null, d.revQoq);
check('上一季缺失 → npQoq === null', d.npQoq === null, d.npQoq);
check('上一季缺失 → 本期单季值仍正常（100）', d.revenue === 100, d.revenue);

// (d) 上一季存在但差分前置期缺失（25Q4 需要 25Q3 累计）
const rowsHalf = synth([
  { p: '20260331', rev: 100, np: 10 },
  { p: '20251231', rev: 800, np: 80 },   // 缺 20250930 → Q4 单季不可得
]);
d = call('qtrackDiffSingle', rowsHalf, '20260331');
check('基期差分前置期缺失 → revQoq === null（不用 YTD 冒充单季）', d.revQoq === null, d.revQoq);

// (e) Q4 环比基期必须是 Q3 **单季**，不是 Q3 累计
const rowsQ4 = synth([
  { p: '20251231', rev: 700, np: 70 },   // Q4 单季 = 700-450 = 250
  { p: '20250930', rev: 450, np: 45 },   // Q3 单季 = 450-250 = 200
  { p: '20250630', rev: 250, np: 25 },
  { p: '20250331', rev: 100, np: 10 },
]);
d = call('qtrackDiffSingle', rowsQ4, '20251231');
check('Q4 环比基期 = Q3 单季(200) → +25%（不是对 Q3 累计 450 的 −44.4%）', near(d.revQoq, 25, 1e-9), d.revQoq);
d = call('qtrackDiffSingle', rowsQ4, '20250630');
check('Q2 环比基期 = Q1 单季(100)：(150−100)/100 = +50%', near(d.revQoq, 50, 1e-9), d.revQoq);
d = call('qtrackDiffSingle', rowsQ4, '20250930');
check('Q3 环比基期 = Q2 单季(150)：(200−150)/150 = +33.33%', near(d.revQoq, 100 / 3, 1e-9), d.revQoq);

// (f) qtrackYoyPct 直调
section('T4b qtrackYoyPct 纯函数边界');
[[120, 100, 20], [80, 100, -20], [100, 0, null], [100, -50, null], [null, 100, null], [100, null, null], [0, 100, -100]]
  .forEach(([c, p, e]) => {
    const g = call('qtrackYoyPct', c, p);
    check('qtrackYoyPct(' + c + ',' + p + ') = ' + e, (e === null) ? g === null : near(g, e, 1e-9), g);
  });

// ================================================================= T5 渲染 / 切换行为
section('T5 渲染与切换行为');
const SYM = '002594.SZ';
const stock = { symbol: SYM, name: '比亚迪' };

// 5.1 默认同比
vm.runInContext('_qtrackBasis = "yoy"; _qtrackMode = "value";', sandbox);
const htmlYoy = call('renderQuarterlyTrackCard', stock);
check('默认渲染：根节点 id="fundQuarterlyTrack"（保证 outerHTML 替换可反复切换）', /^<div class="panel-card" id="fundQuarterlyTrack">/.test(htmlYoy));
check('默认渲染：「同比」按钮 active、「环比」未 active', basisActive(htmlYoy).yoy && !basisActive(htmlYoy).qoq, basisActive(htmlYoy));
check('默认渲染：pill 组含两个 qtrackSetBasis 按钮', (htmlYoy.match(/qtrackSetBasis\(/g) || []).length === 2);
check('默认渲染：脚注为同比口径说明', htmlYoy.indexOf('同比=同季上一年') >= 0 && htmlYoy.indexOf('环比=本季单季') < 0);
const hdr = headerPeriods(htmlYoy);
check('表头 8 期且首列为 26Q1', hdr.length === 8 && hdr[0] === '26Q1', hdr);
const rYoy = extractRows(htmlYoy);
check('同比模式 26Q1 营收增速 ≈ −11.8%（同比）', near(cellPct(rYoy['营收(亿)'][0]), -11.8191, 0.05), cellPct(rYoy['营收(亿)'][0]));
check('同比模式 26Q1 净利增速 ≈ −56.7%（同比）', near(cellPct(rYoy['净利润(亿)'][0]), -56.7405, 0.05), cellPct(rYoy['净利润(亿)'][0]));
check('同比模式 25Q4 营收增速 ≈ −13.5%（同比）', near(cellPct(rYoy['营收(亿)'][1]), -13.5171, 0.05), cellPct(rYoy['营收(亿)'][1]));

// 5.2 切换到环比
rerenderLog.length = 0;
call('qtrackSetBasis', SYM, 'qoq');
check('qtrackSetBasis(sym,"qoq") 后 _qtrackBasis === "qoq"', vm.runInContext('_qtrackBasis', sandbox) === 'qoq', vm.runInContext('_qtrackBasis', sandbox));
check('切换触发了 1 次卡片重渲染（局部替换 #fundQuarterlyTrack）', rerenderLog.length === 1, rerenderLog.length);
const htmlQoq = rerenderLog[0] || '';
check('重渲染 HTML 根节点仍带 id="fundQuarterlyTrack"（可反复切换）', /^<div class="panel-card" id="fundQuarterlyTrack">/.test(htmlQoq));
check('环比渲染：「环比」按钮 active、「同比」未 active', basisActive(htmlQoq).qoq && !basisActive(htmlQoq).yoy, basisActive(htmlQoq));
check('环比渲染：脚注切换为环比口径说明', htmlQoq.indexOf('环比=本季单季 vs 上一季单季') >= 0 && htmlQoq.indexOf('同比=同季上一年') < 0);
const rQoq = extractRows(htmlQoq);
check('环比模式 26Q1 营收增速 ≈ −36.8%（vs 25Q4，非 −11.8%）', near(cellPct(rQoq['营收(亿)'][0]), -36.7999, 0.05), cellPct(rQoq['营收(亿)'][0]));
check('环比模式 26Q1 净利增速 ≈ −57.1%（vs 25Q4）', near(cellPct(rQoq['净利润(亿)'][0]), -57.1309, 0.05), cellPct(rQoq['净利润(亿)'][0]));
check('环比模式 25Q4 营收增速 ≈ +21.9%（vs 25Q3）', near(cellPct(rQoq['营收(亿)'][1]), 21.9062, 0.05), cellPct(rQoq['营收(亿)'][1]));
check('环比模式 25Q1 营收增速 ≈ −38.0%（跨年 vs 24Q4）', near(cellPct(rQoq['营收(亿)'][4]), -38.0173, 0.05), cellPct(rQoq['营收(亿)'][4]));
// 数值列不受口径影响
check('切换口径不改变单季数值列（营收 26Q1 = 1502.25）', rQoq['营收(亿)'][0].indexOf('1502.25') === 0 && rYoy['营收(亿)'][0].indexOf('1502.25') === 0);

// 5.3 现金流 / 资产负债率行在环比口径下无增速（显「—」/无 <small>）
['经营现金流(亿)', '投资现金流(亿)', '筹资现金流(亿)', '资产负债率(%)'].forEach(lb => {
  const cellsQ = rQoq[lb] || [];
  const cellsY = rYoy[lb] || [];
  check('环比口径下「' + lb + '」行无增速小字（与同比行为一致）',
    cellsQ.length === 8 && cellsQ.every(c => c.indexOf('<small') < 0) && cellsY.every(c => c.indexOf('<small') < 0),
    { qoq: cellsQ.slice(0, 2), yoy: cellsY.slice(0, 2) });
});
check('资产负债率全期为「—」（源数据 alr 均为 null，诚实降级）', (rQoq['资产负债率(%)'] || []).every(c => c.trim() === '—'), (rQoq['资产负债率(%)'] || []).slice(0, 3));

// 5.4 幂等：重复点击当前项
rerenderLog.length = 0;
let threw = null;
try { call('qtrackSetBasis', SYM, 'qoq'); } catch (e) { threw = String(e); }
check('重复点击「环比」不抛错', threw === null, threw);
check('重复点击「环比」不改变状态（仍为 qoq）', vm.runInContext('_qtrackBasis', sandbox) === 'qoq');
check('重复点击「环比」为幂等空操作（未触发重渲染）', rerenderLog.length === 0, rerenderLog.length);
// 连点 3 次后渲染结果与首次一致
call('qtrackSetBasis', SYM, 'qoq'); call('qtrackSetBasis', SYM, 'qoq');
const htmlQoq2 = call('renderQuarterlyTrackCard', stock);
check('连点 3 次后再渲染，输出与首次环比渲染完全一致', htmlQoq2 === htmlQoq);

// 5.5 切回同比
rerenderLog.length = 0;
call('qtrackSetBasis', SYM, 'yoy');
check('切回同比：_qtrackBasis === "yoy" 且触发 1 次重渲染', vm.runInContext('_qtrackBasis', sandbox) === 'yoy' && rerenderLog.length === 1, { basis: vm.runInContext('_qtrackBasis', sandbox), n: rerenderLog.length });
const htmlBack = rerenderLog[0] || '';
check('切回同比：渲染结果与初始同比渲染一致（无状态残留）', htmlBack === htmlYoy);

// 5.6 非法 basis 入参 → 归一为 yoy
vm.runInContext('_qtrackBasis = "qoq";', sandbox);
rerenderLog.length = 0;
threw = null;
try { call('qtrackSetBasis', SYM, 'xxx'); } catch (e) { threw = String(e); }
check('非法 basis 入参不抛错', threw === null, threw);
check('非法 basis 入参归一为 "yoy"', vm.runInContext('_qtrackBasis', sandbox) === 'yoy', vm.runInContext('_qtrackBasis', sandbox));
threw = null;
try { call('qtrackSetBasis', SYM, undefined); } catch (e) { threw = String(e); }
check('basis=undefined 不抛错且归一为 yoy', threw === null && vm.runInContext('_qtrackBasis', sandbox) === 'yoy', threw);

// 5.7 未知 symbol / 容器缺失 → 静默不抛错
threw = null;
try { call('qtrackSetBasis', 'NOT_EXIST.XX', 'qoq'); } catch (e) { threw = String(e); }
check('未知 symbol 调用 qtrackSetBasis 不抛错（静默降级）', threw === null, threw);
vm.runInContext('_qtrackBasis = "yoy";', sandbox);

// 5.8 与「数值/增速」模式切换的组合
vm.runInContext('_qtrackBasis = "qoq"; _qtrackMode = "yoy";', sandbox);
const htmlQoqPctOnly = call('renderQuarterlyTrackCard', stock);
const rp = extractRows(htmlQoqPctOnly);
check('「只看增速」+ 环比：营收单元格只剩百分比 −36.8%', rp['营收(亿)'][0].trim() === '-36.8%', rp['营收(亿)'][0]);
check('「只看增速」+ 环比：现金流行全为「—」', (rp['经营现金流(亿)'] || []).every(c => c.trim() === '—'), (rp['经营现金流(亿)'] || []).slice(0, 3));
vm.runInContext('_qtrackBasis = "yoy"; _qtrackMode = "value";', sandbox);

// 5.9 港股 / 缺口径样本不崩
section('T6 其它标的鲁棒性（全量 symbol 渲染冒烟）');
let renderErr = [];
Object.keys(QF.bySymbol).forEach(sym => {
  ['yoy', 'qoq'].forEach(b => {
    vm.runInContext('_qtrackBasis = "' + b + '";', sandbox);
    try {
      const h = call('renderQuarterlyTrackCard', { symbol: sym, name: sym });
      if (typeof h !== 'string' || h.indexOf('fundQuarterlyTrack') < 0) renderErr.push({ sym, b, reason: 'bad html' });
      if (/NaN|undefined|Infinity/.test(h)) renderErr.push({ sym, b, reason: 'NaN/undefined/Infinity 泄漏' });
    } catch (e) { renderErr.push({ sym, b, reason: String(e) }); }
  });
});
check('全部 ' + Object.keys(QF.bySymbol).length + ' 个 symbol × 2 口径渲染无异常、无 NaN/undefined/Infinity 泄漏', renderErr.length === 0, renderErr.slice(0, 6));
vm.runInContext('_qtrackBasis = "yoy";', sandbox);

// ================================================================= 汇总
console.log('\n================ 汇总 ================');
console.log('PASS: ' + pass + '   FAIL: ' + fail);
if (fails.length) { console.log('\n失败用例：'); fails.forEach(f => console.log('  - ' + f)); }
process.exit(fail === 0 ? 0 : 1);
