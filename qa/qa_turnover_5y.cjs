'use strict';
/*
 * QA —「5 年换手率 · 热度」情绪面图表卡（StockInsight）
 * 工程师：寇豆码  |  QA：严过兲（Yan）  |  轮次：R1
 *
 * 覆盖范围（Node + vm 沙箱，与 qa_research_track_v3.cjs 同范式）：
 *   A. 数据形状   —— 加载真实 js/turnover_5y.js，校验 TURNOVER_5Y 条目结构（只承载事实，无结论）。
 *   B. 分位/rank  —— 用受控小样本（1..10）独立复算 p25/p50/p75/rankPct，断言与 turnover5yStats 一致（证明无硬编码结论）。
 *   C. 图表 HTML  —— 渲染卡片：svg / 标准换手率主线 / 25-75 分位带 / 当前值标注 / 当前分位 badge / provenance；
 *                  并验证自由流通换手率副线在「源可得」时出现、「源不可用」时不出现。
 *   D. 缺失诚实   —— freeTurnover=null 时卡片标注「源不可用 + 尝试过的源」，绝不画副线冒充；
 *                  symbol 完全缺失时走 hxRenderGap 空态，不渲染 svg。
 *   E. 冒烟       —— node --check 语法 + prototype.html 加载顺序（turnover_5y.js 先于 panels_sent.js）。
 *
 * 架构铁律校验：数据文件只放事实，分位/rank/冷热判定全在前端运行时算 → 本 QA 通过「独立复算 + 受控样本」验证。
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { execSync } = require('child_process');

process.env.NODE_PATH = process.env.NODE_PATH || 'C:/Users/honor/.workbuddy/binaries/node/workspace/node_modules';
const NODE = process.execPath;
const ROOT = process.env.STOCK_ROOT ? path.resolve(process.env.STOCK_ROOT) : path.resolve(__dirname, '..');
const JS_DIR = path.join(ROOT, 'js');
const SENT_SRC = path.join(JS_DIR, 'panels_sent.js');
const DATA_SRC = path.join(JS_DIR, 'turnover_5y.js');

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

// ---------------- 轻量 mock（只覆盖本卡用到的全局） ----------------
const sandbox = {
  console,
  // 加载时 self-register：registerDetailTab('sent', ...) —— 沙箱里是 no-op
  registerDetailTab: function () {},
  // 来源标注 / 空态（卡片以 typeof 守卫调用，沙箱里给真实桩）
  hxProvTag: function (prov) {
    prov = prov || {};
    return '<span class="hx-prov">' + (prov.type || '?') + ':' + (prov.ref || '') + '</span>';
  },
  hxRenderGap: function (fields, opts) {
    opts = opts || {};
    return '<div class="hx-render-gap">缺口:' + (fields || []).join(',') +
      (opts.note ? '（' + opts.note + '）' : '') + '</div>';
  },
  setTimeout, clearTimeout,
  requestAnimationFrame: function (cb) { try { cb(); } catch (e) {} },
  addEventListener() {}, removeEventListener() {}
};
sandbox.window = sandbox;
sandbox.globalThis = sandbox;

// ---------------- 加载源码（先 panels_sent.js 定义函数，再 turnover_5y.js 注入事实） ----------------
let loaded = true, loadErr = '';
let ctx = sandbox;
try {
  if (!fs.existsSync(SENT_SRC)) throw new Error('文件不存在: ' + SENT_SRC);
  if (!fs.existsSync(DATA_SRC)) throw new Error('数据文件不存在: ' + DATA_SRC);
  const sentCode = fs.readFileSync(SENT_SRC, 'utf8');
  const dataCode = fs.readFileSync(DATA_SRC, 'utf8');
  vm.createContext(sandbox);
  vm.runInContext(sentCode, sandbox, { filename: 'panels_sent.js' });
  vm.runInContext(dataCode, sandbox, { filename: 'turnover_5y.js' });
  ctx = sandbox;
  // 暴露本卡函数（sloppy 模式下顶层声明即 context 全局）
  ['turnover5yStats', 'turnover5ySVG', 'renderTurnover5yCard', 'to5yQuantile', 'to5yRankPct', 'to5yHeatLevel', 'to5ySampleIdx', 'to5yEsc']
    .forEach(function (fn) { ctx[fn] = ctx[fn]; });
} catch (e) {
  loaded = false; loadErr = e.message + '\n' + (e.stack || '');
}

function extract(re, s) { const m = re.exec(s); return m ? m[1] : null; }
function countStr(needle, s) { let n = 0, i = 0; while ((i = s.indexOf(needle, i)) >= 0) { n++; i += needle.length; } return n; }

// 独立复算（与产品同定义，但单独实现，用于交叉验证，避免「巧合一致」）
function indepQuantile(sorted, q) {
  if (!sorted.length) return null;
  if (sorted.length === 1) return sorted[0];
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos), hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}
function indepRankPct(values, v) {
  let lt = 0, eq = 0;
  for (let i = 0; i < values.length; i++) { if (values[i] < v) lt++; else if (values[i] === v) eq++; }
  return (lt + eq / 2) / values.length * 100;
}

// 构造受控合成数据（避免依赖真实数据再生漂移）
function mkDaily(valsArr) { return valsArr.map(function (v, i) { return { d: '2021-01-' + String(i + 1).padStart(2, '0'), t: v }; }); }

const SYN = {
  // B：分位/rank 基准样本 1..10
  SYN_Q: {
    name: '量纲基准', market: 'a', daily: mkDaily([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]),
    freeTurnover: null, multiplier: null,
    floatSnap: { circ: 1e9, free: null, asOf: '2021-01-10', circSrc: 'x', freeSrc: null, circTried: [], freeTried: [] },
    src: '合成源', srcTried: [], range: { from: '2021-01-01', to: '2021-01-10', days: 10 }
  },
  // C2：标准换手率 + 自由流通换手率（源可得）
  SYN_FREE: {
    name: '自由流通可用', market: 'a', daily: mkDaily([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]),
    freeTurnover: [1.5, 3, 4.5, 6, 7.5, 9, 10.5, 12, 13.5, 15], multiplier: 1.5,
    floatSnap: { circ: 1e9, free: 6e8, asOf: '2021-01-10', circSrc: '东财F10', freeSrc: '合成', circTried: [], freeTried: [{ src: 'akshare:stock_free_float' }] },
    src: '合成源', srcTried: [], range: { from: '2021-01-01', to: '2021-01-10', days: 10 }
  },
  // D1：自由流通股源不可用（诚实标注，不画副线）
  SYN_NOFREE: {
    name: '自由流通不可用', market: 'a', daily: mkDaily([2, 3, 4, 5, 6, 7, 8, 9, 10, 11]),
    freeTurnover: null, multiplier: null,
    floatSnap: { circ: 8e8, free: null, asOf: '2021-01-10', circSrc: '东财F10', freeSrc: null, circTried: [], freeTried: [{ src: 'akshare:stock_free_float' }, { src: '东财F10' }] },
    src: '合成源', srcTried: [], range: { from: '2021-01-01', to: '2021-01-10', days: 10 }
  }
};

console.log('\n================ QA: 5 年换手率 · 热度 图表卡 ================');
console.log('NODE: ' + NODE);
console.log('PROJECT_ROOT: ' + ROOT);

// ---------------- 冒烟：node --check + 引用顺序 ----------------
console.log('\n[冒烟] node --check + prototype.html 引用顺序');
let smokeOk = true, smokeMsg = '';
try { execSync('"' + NODE + '" --check "' + SENT_SRC + '"', { stdio: 'pipe' }); }
catch (e) { smokeOk = false; smokeMsg = (e.stderr || e.stdout || '').toString().split('\n')[0]; }
check('node --check js/panels_sent.js', smokeOk, smokeMsg);
try { execSync('"' + NODE + '" --check "' + DATA_SRC + '"', { stdio: 'pipe' }); }
catch (e) { smokeOk = false; smokeMsg = (e.stderr || e.stdout || '').toString().split('\n')[0]; }
check('node --check js/turnover_5y.js', smokeOk, smokeMsg);
let htmlOk = true, htmlMsg = '';
try {
  const html = fs.readFileSync(path.join(ROOT, 'prototype.html'), 'utf8');
  const iData = html.search(/<script[^>]+src=["']js\/turnover_5y\.js["']/i);
  const iSent = html.search(/<script[^>]+src=["']js\/panels_sent\.js["']/i);
  // panels_sent.js 内会读 TURNOVER_5Y 全局，必须在其之前加载
  htmlOk = iData >= 0 && iSent >= 0 && iData < iSent;
  if (!htmlOk) htmlMsg = 'prototype.html 需含两脚本且 turnover_5y 先于 panels_sent';
} catch (e) { htmlOk = false; htmlMsg = e.message; }
if (!htmlOk) smokeOk = false;
check('prototype.html 引用顺序 turnover_5y 先于 panels_sent', htmlOk, htmlMsg);

if (!loaded) {
  check('加载 panels_sent.js + turnover_5y.js 拼包', false, loadErr);
  console.log('\n⛔ 源码未加载，功能断言跳过。');
  console.log('\n================ QA 测试报告 ================');
  console.log('总用例: ' + (pass + fail) + ' | 通过: ' + pass + ' | 失败: ' + fail);
  process.exit(1);
}

// ---------------- A. 数据形状（真实 js/turnover_5y.js） ----------------
console.log('\n[A] 数据形状（真实 js/turnover_5y.js）');
const REAL = ctx.TURNOVER_5Y;
check('TURNOVER_5Y 为对象且非空', REAL && typeof REAL === 'object' && Object.keys(REAL).length > 0);
check('含 002594.SZ（比亚迪，东财/腾讯源真实抓取）', !!(REAL && REAL['002594.SZ']));
if (REAL) {
  const keys = Object.keys(REAL);
  let shapeOk = true, shapeMsg = '';
  for (const sym of keys) {
    const e = REAL[sym];
    if (!e || typeof e.name !== 'string' || typeof e.market !== 'string') { shapeOk = false; shapeMsg = sym + ' 缺 name/market'; break; }
    if (!Array.isArray(e.daily) || e.daily.length < 2) { shapeOk = false; shapeMsg = sym + ' daily 非数组或不足'; break; }
    const badRow = e.daily.find(function (r) { return !r || typeof r.d !== 'string' || typeof r.t !== 'number' || !isFinite(r.t); });
    if (badRow) { shapeOk = false; shapeMsg = sym + ' daily 含非法 {d,t}'; break; }
    if (typeof e.src !== 'string' || !e.src) { shapeOk = false; shapeMsg = sym + ' 缺 src'; break; }
    if (!e.range || typeof e.range.from !== 'string' || typeof e.range.to !== 'string') { shapeOk = false; shapeMsg = sym + ' 缺 range'; break; }
    if (e.freeTurnover !== null && (!Array.isArray(e.freeTurnover) || e.freeTurnover.length !== e.daily.length)) {
      shapeOk = false; shapeMsg = sym + ' freeTurnover 长度与 daily 不一致'; break;
    }
  }
  check('全部条目结构合规（name/market/daily{d,t}/src/range；freeTurnover 同源长度或 null）', shapeOk, shapeMsg + (shapeMsg ? '（共 ' + keys.length + ' 只）' : ''));
  check('数据文件只承载事实、不含结论性文案（无「偏热/中性/冷」硬编码）',
    !/偏热|中性偏|整体稳健|风险可控/.test(JSON.stringify(REAL).slice(0, 200000)));
  const meta = ctx.TURNOVER_5Y_META;
  check('TURNOVER_5Y_META 存在且声明 freeFloatAvailable 布尔', meta && typeof meta.freeFloatAvailable === 'boolean');
}

// ---------------- B. 分位/rank 计算（受控样本 1..10，独立复算交叉验证） ----------------
console.log('\n[B] 分位/rank 计算（受控样本 1..10，独立复算）');
ctx.TURNOVER_5Y = { SYN_Q: SYN.SYN_Q };
const stB = ctx.turnover5yStats('SYN_Q');
check('turnover5yStats(SYN_Q) available=true', stB.available === true);
if (stB.available) {
  const vals = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  const eP25 = indepQuantile(vals.slice().sort(function (a, b) { return a - b; }), 0.25);
  const eP50 = indepQuantile(vals.slice().sort(function (a, b) { return a - b; }), 0.50);
  const eP75 = indepQuantile(vals.slice().sort(function (a, b) { return a - b; }), 0.75);
  const eRank = indepRankPct(vals, 10); // 末值=10
  check('p25 与独立复算一致 = ' + eP25, Math.abs(stB.p25 - eP25) < 1e-9, '实际 ' + stB.p25);
  check('p50 与独立复算一致 = ' + eP50, Math.abs(stB.p50 - eP50) < 1e-9, '实际 ' + stB.p50);
  check('p75 与独立复算一致 = ' + eP75, Math.abs(stB.p75 - eP75) < 1e-9, '实际 ' + stB.p75);
  check('rankPct(末值10) 与独立复算一致 = ' + eRank, Math.abs(stB.rankPct - eRank) < 1e-9, '实际 ' + stB.rankPct);
  check('to5yQuantile/p25 自检一致', Math.abs(stB.p25 - ctx.to5yQuantile(vals, 0.25)) < 1e-9);
  check('to5yRankPct 自检一致', Math.abs(stB.rankPct - ctx.to5yRankPct(vals, 10)) < 1e-9);
  const lvl = ctx.to5yHeatLevel(stB.rankPct);
  check('rankPct=95 → 偏热（热度语义，非多空方向）', lvl.text === '偏热' && lvl.cls === 'hot', '实际 ' + lvl.text + '/' + lvl.cls);
  // 边界：rankPct 在 [20,80) → 中性
  const mid = ctx.to5yHeatLevel(50);
  check('rankPct=50 → 中性', mid.text === '中性' && mid.cls === 'mid');
  const cold = ctx.to5yHeatLevel(10);
  check('rankPct=10 → 冷', cold.text === '冷' && cold.cls === 'cold');
}

// ---------------- C. 图表 HTML ----------------
console.log('\n[C] 图表 HTML 渲染');
// C1：真实数据 002594.SZ（freeTurnover=null → 无副线）
ctx.TURNOVER_5Y = REAL; // 还原真实数据
const htmlReal = ctx.renderTurnover5yCard({ symbol: '002594.SZ', name: REAL['002594.SZ'].name });
check('C1 含 <svg viewBox 内联图', /<svg[^>]+viewBox=/.test(htmlReal));
check('C1 含 标准换手率主线 polyline.to5y-line', htmlReal.indexOf('class="to5y-line"') >= 0);
check('C1 含 25-75 分位带 rect.to5y-band', htmlReal.indexOf('class="to5y-band"') >= 0);
check('C1 含 当前值标注 circle.to5y-cur', htmlReal.indexOf('class="to5y-cur"') >= 0);
check('C1 含 当前分位 badge（当前 NN% 分位 · 偏热/中性/冷）', /当前 \d+% 分位 · (偏热|中性|冷)/.test(htmlReal), htmlReal.match(/当前 \d+% 分位 · (偏热|中性|冷)/) && '');
check('C1 含 provenance 标签（hxProvTag 注入）', htmlReal.indexOf('hx-prov') >= 0);
check('C1 含 流通股/自由流通股行（诚实呈现「源不可用」）', htmlReal.indexOf('流通股') >= 0 && htmlReal.indexOf('源不可用') >= 0);
check('C1 真实数据 freeTurnover=null → 不渲染副线 to5y-free', htmlReal.indexOf('class="to5y-free"') < 0);

// C2：合成 SYN_FREE（自由流通源可得 → 应渲染副线）
ctx.TURNOVER_5Y = { SYN_FREE: SYN.SYN_FREE };
const htmlFree = ctx.renderTurnover5yCard({ symbol: 'SYN_FREE', name: '自由流通可用' });
check('C2 自由流通源可得 → 渲染副线 polyline.to5y-free', htmlFree.indexOf('class="to5y-free"') >= 0);
check('C2 图例含「自由流通换手率」', htmlFree.indexOf('自由流通换手率') >= 0);
check('C2 multiplier 标注进图例（×1.50）', htmlFree.indexOf('×1.50') >= 0);

// ---------------- D. 缺失诚实 ----------------
console.log('\n[D] 缺失诚实（绝不编造、不近似冒充）');
// D1：freeTurnover=null 但尝试过源 → 标注源不可用 + 列出尝试源
ctx.TURNOVER_5Y = { SYN_NOFREE: SYN.SYN_NOFREE };
const htmlNo = ctx.renderTurnover5yCard({ symbol: 'SYN_NOFREE', name: '自由流通不可用' });
check('D1 freeTurnover=null → 标注「自由流通换手率：源不可用」', htmlNo.indexOf('自由流通换手率') >= 0 && htmlNo.indexOf('源不可用') >= 0);
check('D1 列出尝试过的源（akshare:stock_free_float、东财F10）', htmlNo.indexOf('akshare:stock_free_float') >= 0 && htmlNo.indexOf('东财F10') >= 0);
check('D1 明确「仅绘制标准换手率一条线，不以近似口径替代」', htmlNo.indexOf('仅绘制标准换手率一条线') >= 0);
check('D1 不渲染副线 to5y-free（宁缺毋滥）', htmlNo.indexOf('class="to5y-free"') < 0);

// D2：symbol 完全缺失 → hxRenderGap 空态，不渲染 svg
ctx.TURNOVER_5Y = { SYN_Q: SYN.SYN_Q };
const htmlMissing = ctx.renderTurnover5yCard({ symbol: 'SYN_MISSING.SZ', name: '无数据' });
check('D2 symbol 缺失 → 走 hxRenderGap 空态', htmlMissing.indexOf('hx-render-gap') >= 0);
check('D2 不渲染 <svg>（无数据不画空图）', htmlMissing.indexOf('<svg') < 0);
check('D2 提示运行 fetch_turnover_5y.py', htmlMissing.indexOf('fetch_turnover_5y.py') >= 0);

// ---------------- 汇总 + 路由 ----------------
const total = pass + fail;
const rate = total ? Math.round((pass / total) * 100) : 0;
console.log('\n================ QA 测试报告 ================');
console.log('总用例: ' + total + ' | 通过: ' + pass + ' | 失败: ' + fail + ' | 通过率: ' + rate + '%');
console.log('非阻塞 FINDING 数: ' + findings.length + (findings.length ? '（见下方）' : ''));
console.log('冒烟: ' + (smokeOk ? '全部 OK' : '存在异常'));

let routing;
if (fail === 0) routing = 'NoOne（5年换手率卡 QA 全部通过，无需返工）';
else if (!loaded || !smokeOk) routing = 'Engineer（寇豆码）— 源码缺失/语法错/挂载或数据形状异常';
else routing = 'Engineer（寇豆码）— 功能断言失败，见下方失败用例';

if (fail > 0) {
  console.log('\n[失败用例]');
  fails.forEach(f => console.log('  - ' + f.name + (f.detail ? '  | ' + f.detail : '')));
}
if (findings.length > 0) {
  console.log('\n[非阻塞 FINDING]');
  findings.forEach(f => console.log('  - ' + f.name + (f.detail ? '  | ' + f.detail : '')));
}
console.log('\n智能路由裁定: ' + routing);
process.exit(fail === 0 ? 0 : 1);
