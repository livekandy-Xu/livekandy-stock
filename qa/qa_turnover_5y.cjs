'use strict';
/*
 * QA —「5 年换手率 · 成交额 · 热度」情绪面图表卡（StockInsight）
 * 工程师：寇豆码  |  QA：严过兲（Yan）  |  轮次：R2（自由流通换手率彻底下线 → 换成交额）
 *
 * 覆盖范围（Node + vm 沙箱，与 qa_research_track_v3.cjs 同范式）：
 *   A. 数据形状   —— 加载真实 js/turnover_5y.js，校验 TURNOVER_5Y 条目结构（只承载事实，无结论）：
 *                  每点含 d / t（换手率%）/ a（成交额，原始元，有限数或 null）；
 *                  并断言自由流通口径（freeTurnover / multiplier / floatSnap.free）已彻底清除。
 *   B. 分位/rank  —— 用受控小样本独立复算 p25/p50/p75/rankPct（换手率与成交额各一套），
 *                  断言与 turnover5yStats 一致（证明无硬编码结论）。
 *   C. 图表 HTML  —— 渲染卡片：双轴 svg / 换手率主线（左轴）/ 成交额副线（右轴）/ 25-75 分位带 /
 *                  当前值标注 / 换手率分位 badge / 成交额分位 badge / 成交额摘要（最新·日均·峰值，单位亿）/
 *                  双轴图例 / provenance（须提及成交额）。
 *   D. 缺失诚实   —— 成交额缺失时副线不画、摘要与右轴刻度显示「—」并标注源不可用，绝不估算冒充；
 *                  symbol 完全缺失时走 hxRenderGap 空态，不渲染 svg。
 *   E. 冒烟       —— node --check 语法 + prototype.html 加载顺序（turnover_5y.js 先于 panels_sent.js）。
 *
 * 架构铁律校验：数据文件只放事实（t/a + 来源），分位/rank/冷热判定/亿元换算全在前端运行时算
 *              → 本 QA 通过「独立复算 + 受控样本」验证，并逐项确认缺失显示「—」而非编造。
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
  ['turnover5yStats', 'turnover5ySVG', 'renderTurnover5yCard', 'to5yQuantile', 'to5yRankPct', 'to5yHeatLevel',
   'to5ySampleIdx', 'to5yEsc', 'to5yAmt', 'to5yAmtUnit', 'computeSentimentDimensions']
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
// amtsArr 与 valsArr 等长；元素为 null 表示该日源站无成交额（保留换手率、成交额断点）
function mkDaily(valsArr, amtsArr) {
  return valsArr.map(function (v, i) {
    const row = { d: '2021-01-' + String(i + 1).padStart(2, '0'), t: v };
    row.a = (amtsArr && amtsArr[i] != null) ? amtsArr[i] : null;
    return row;
  });
}

// 成交额受控样本：1亿..10亿（便于人工核对「X.XX亿」格式化与分位）
const AMT_1_10 = [1e8, 2e8, 3e8, 4e8, 5e8, 6e8, 7e8, 8e8, 9e8, 10e8];

const SYN = {
  // B：分位/rank 基准样本 —— 换手率 1..10、成交额 1亿..10亿
  SYN_Q: {
    name: '量纲基准', market: 'a', daily: mkDaily([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], AMT_1_10),
    floatSnap: { circ: 1e9, asOf: '2021-01-10', circSrc: 'x', circTried: [] },
    src: '合成源·换手率+成交额', srcTried: [],
    range: { from: '2021-01-01', to: '2021-01-10', days: 10, amountDays: 10 }
  },
  // C2：成交额部分缺失（10 日里 3 日无成交额）→ 副线仍画，但须诚实标注覆盖度
  SYN_PARTIAL: {
    name: '成交额部分缺失', market: 'a',
    daily: mkDaily([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], [1e8, null, 3e8, null, 5e8, 6e8, 7e8, null, 9e8, 10e8]),
    floatSnap: { circ: 1e9, asOf: '2021-01-10', circSrc: '东财F10', circTried: [] },
    src: '合成源·换手率+成交额', srcTried: [],
    range: { from: '2021-01-01', to: '2021-01-10', days: 10, amountDays: 7 }
  },
  // D1：成交额整列缺失（源不可用 → 不画副线、摘要与右轴一律「—」）
  SYN_NOAMT: {
    name: '成交额不可用', market: 'a', daily: mkDaily([2, 3, 4, 5, 6, 7, 8, 9, 10, 11], null),
    floatSnap: { circ: 8e8, asOf: '2021-01-10', circSrc: '东财F10', circTried: [] },
    src: '合成源·仅换手率',
    srcTried: [{ src: '腾讯财经 newfqkline（换手率+成交额）', ok: false, error: '成交额字段位缺失' },
               { src: 'akshare(东财) 成交额列', ok: false, error: 'ConnectionError' }],
    range: { from: '2021-01-01', to: '2021-01-10', days: 10, amountDays: 0 }
  }
};

console.log('\n============ QA: 5 年换手率 · 成交额 · 热度 图表卡 ============');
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
  let amtOk = true, amtMsg = '';
  let totalDays = 0, totalAmtDays = 0;
  for (const sym of keys) {
    const e = REAL[sym];
    if (!e || typeof e.name !== 'string' || typeof e.market !== 'string') { shapeOk = false; shapeMsg = sym + ' 缺 name/market'; break; }
    if (!Array.isArray(e.daily) || e.daily.length < 2) { shapeOk = false; shapeMsg = sym + ' daily 非数组或不足'; break; }
    const badRow = e.daily.find(function (r) { return !r || typeof r.d !== 'string' || typeof r.t !== 'number' || !isFinite(r.t); });
    if (badRow) { shapeOk = false; shapeMsg = sym + ' daily 含非法 {d,t}'; break; }
    if (typeof e.src !== 'string' || !e.src) { shapeOk = false; shapeMsg = sym + ' 缺 src'; break; }
    if (!e.range || typeof e.range.from !== 'string' || typeof e.range.to !== 'string') { shapeOk = false; shapeMsg = sym + ' 缺 range'; break; }
    // 成交额 a：必须存在该键；值为有限正数（原始元）或 null（诚实缺失），不允许 undefined/NaN/字符串
    for (const r of e.daily) {
      totalDays++;
      if (!Object.prototype.hasOwnProperty.call(r, 'a')) { amtOk = false; amtMsg = sym + ' ' + r.d + ' 缺 a 字段'; break; }
      if (r.a === null) continue;
      if (typeof r.a !== 'number' || !isFinite(r.a) || r.a <= 0) { amtOk = false; amtMsg = sym + ' ' + r.d + ' 的 a 非有限正数: ' + r.a; break; }
      totalAmtDays++;
    }
    if (!amtOk) break;
  }
  check('全部条目结构合规（name/market/daily{d,t}/src/range）', shapeOk, shapeMsg + (shapeMsg ? '（共 ' + keys.length + ' 只）' : ''));
  check('每个交易日均含成交额 a（有限正数，原始元）或诚实置 null', amtOk, amtMsg);
  check('成交额实际覆盖 > 0（证明源真的取到了金额，不是全 null 空壳）',
    totalAmtDays > 0, '交易日 ' + totalDays + '，含成交额 ' + totalAmtDays);
  // 成交额必须是「原始元」而非预除后的亿元：随机取一只的末值应远大于 1e4
  const probeSym = keys[0];
  const probeRows = REAL[probeSym].daily.filter(r => r.a != null);
  check('成交额为原始元未预除（末值量级 >= 1e4）',
    probeRows.length > 0 && probeRows[probeRows.length - 1].a >= 1e4,
    probeSym + ' 末值 a=' + (probeRows.length ? probeRows[probeRows.length - 1].a : 'n/a'));
  check('数据文件只承载事实、不含结论性文案（无「偏热/中性/冷」硬编码）',
    !/偏热|中性偏|整体稳健|风险可控/.test(JSON.stringify(REAL).slice(0, 200000)));
  // 自由流通口径已彻底下线：数据文件里不得再出现任何相关字段
  const rawData = fs.readFileSync(DATA_SRC, 'utf8');
  check('数据文件已彻底清除自由流通口径（freeTurnover/multiplier/free/freeSrc/freeTried/freeFloat）',
    !/freeTurnover|multiplier|"free"|freeSrc|freeTried|freeFloat/.test(rawData),
    (rawData.match(/freeTurnover|multiplier|"free"|freeSrc|freeTried|freeFloat/) || [''])[0]);
  check('前端源码已彻底清除自由流通口径（freeTurnover/freeAvailable/multiplier/to5y-free）',
    !/freeTurnover|freeAvailable|freeRows|multiplier|to5y-free|自由流通/.test(fs.readFileSync(SENT_SRC, 'utf8')),
    (fs.readFileSync(SENT_SRC, 'utf8').match(/freeTurnover|freeAvailable|freeRows|multiplier|to5y-free|自由流通/) || [''])[0]);
  const meta = ctx.TURNOVER_5Y_META;
  check('TURNOVER_5Y_META 存在且不再声明 freeFloatAvailable / freeFloatProbe',
    meta && typeof meta === 'object' && meta.freeFloatAvailable === undefined && meta.freeFloatProbe === undefined);
  check('TURNOVER_5Y_META 声明双指标（换手率 + 成交额）',
    !!(meta && Array.isArray(meta.metrics) && meta.metrics.length === 2 &&
       /换手率/.test(meta.metrics[0]) && /成交额/.test(meta.metrics[1])),
    meta && JSON.stringify(meta.metrics));
  check('provenance：src 注明换手率与成交额同源',
    keys.every(k => /换手率/.test(REAL[k].src) && /成交额/.test(REAL[k].src)),
    REAL[probeSym].src);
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

  // B2：成交额分位/日均/峰值 —— 用其自身真实序列独立复算（证明不是复用换手率结论、不硬编码）
  const av = AMT_1_10.slice();
  const avSorted = av.slice().sort(function (a, b) { return a - b; });
  const eAP25 = indepQuantile(avSorted, 0.25);
  const eAP50 = indepQuantile(avSorted, 0.50);
  const eAP75 = indepQuantile(avSorted, 0.75);
  const eARank = indepRankPct(av, 10e8);
  const eAAvg = av.reduce(function (x, y) { return x + y; }, 0) / av.length;
  check('成交额 amtAvailable=true 且 amtDays=10', stB.amtAvailable === true && stB.amtDays === 10, '实际 ' + stB.amtDays);
  check('成交额 p25 与独立复算一致 = ' + eAP25, Math.abs(stB.amtP25 - eAP25) < 1e-6, '实际 ' + stB.amtP25);
  check('成交额 p50 与独立复算一致 = ' + eAP50, Math.abs(stB.amtP50 - eAP50) < 1e-6, '实际 ' + stB.amtP50);
  check('成交额 p75 与独立复算一致 = ' + eAP75, Math.abs(stB.amtP75 - eAP75) < 1e-6, '实际 ' + stB.amtP75);
  check('成交额 rankPct(末值10亿) 与独立复算一致 = ' + eARank, Math.abs(stB.amtRankPct - eARank) < 1e-9, '实际 ' + stB.amtRankPct);
  check('成交额 5年日均 与独立复算一致 = ' + eAAvg, Math.abs(stB.amtAvg - eAAvg) < 1e-6, '实际 ' + stB.amtAvg);
  check('成交额 峰值 = 10亿（序列最大值）', Math.abs(stB.amtMax - 10e8) < 1e-6, '实际 ' + stB.amtMax);
  check('成交额与换手率分位相互独立（各按自身序列算，未串用）',
    stB.amtP50 !== stB.p50 && Math.abs(stB.amtP50 - 5.5e8) < 1e-6);
  // 金额格式化：a/1e8 两位小数 + 亿；缺失/0/负 一律「—」，绝不编造
  check('to5yAmt(3.3e9) = 33.00亿元', ctx.to5yAmt(3.3e9) === '33.00亿元', '实际 ' + ctx.to5yAmt(3.3e9));
  check('to5yAmt(null/0/NaN) 一律「—」',
    ctx.to5yAmt(null) === '—' && ctx.to5yAmt(0) === '—' && ctx.to5yAmt(NaN) === '—' && ctx.to5yAmt(undefined) === '—');
  check('to5yAmtUnit 按市场区分币种（a=亿元 / hk=亿港元）',
    ctx.to5yAmtUnit('a') === '亿元' && ctx.to5yAmtUnit('hk') === '亿港元');
}

// ---------------- C. 图表 HTML ----------------
console.log('\n[C] 图表 HTML 渲染（双轴：换手率左轴 + 成交额右轴）');
// C1：真实数据 002594.SZ
ctx.TURNOVER_5Y = REAL; // 还原真实数据
const htmlReal = ctx.renderTurnover5yCard({ symbol: '002594.SZ', name: REAL['002594.SZ'].name });
check('C1 含 <svg viewBox 内联图', /<svg[^>]+viewBox=/.test(htmlReal));
check('C1 含 标准换手率主线 polyline.to5y-line（左轴）', htmlReal.indexOf('class="to5y-line"') >= 0);
check('C1 含 成交额副线 polyline.to5y-amt（右轴）', htmlReal.indexOf('class="to5y-amt"') >= 0);
check('C1 含 25-75 分位带 rect.to5y-band', htmlReal.indexOf('class="to5y-band"') >= 0);
check('C1 含 换手率当前值标注 circle.to5y-cur', htmlReal.indexOf('class="to5y-cur"') >= 0);
check('C1 含 成交额当前值标注 circle.to5y-amt-cur', htmlReal.indexOf('class="to5y-amt-cur"') >= 0);
check('C1 含 左轴刻度（%）与右轴刻度（亿）', /class="to5y-ax-l"/.test(htmlReal) && /class="to5y-ax-r"[^>]*>[\d.]+亿</.test(htmlReal));
check('C1 含 换手率当前分位 badge（当前 NN% 分位 · 偏热/中性/冷）', /当前 \d+% 分位 · (偏热|中性|冷)/.test(htmlReal));
check('C1 含 成交额当前分位 badge（成交额 当前 NN% 分位（相对自身5年分布））',
  /成交额 当前 \d+% 分位（相对自身5年分布）/.test(htmlReal));
check('C1 含 成交额摘要（最新 X亿 / 5年日均 X亿 / 峰值 X亿）',
  /最新 [\d.]+亿元/.test(htmlReal) && /5年日均 [\d.]+亿元/.test(htmlReal) && /峰值 [\d.]+亿元/.test(htmlReal),
  (htmlReal.match(/最新 [^<]*/) || [''])[0]);
check('C1 图例含 换手率（左轴）+ 成交额（右轴）+ 分位带 三项',
  /换手率（左轴/.test(htmlReal) && /成交额（右轴/.test(htmlReal) && /25–75 分位带/.test(htmlReal));
check('C1 图例 swatch 与轴线颜色对应（to5y-sw main / amt / band）',
  htmlReal.indexOf('to5y-sw main') >= 0 && htmlReal.indexOf('to5y-sw amt') >= 0 && htmlReal.indexOf('to5y-sw band') >= 0);
check('C1 含 provenance 标签（hxProvTag 注入）', htmlReal.indexOf('hx-prov') >= 0);
check('C1 provenance 提及 成交额 + 腾讯财经 + 区间/交易日数 + 实时计算',
  /成交额/.test(htmlReal) && /腾讯财经/.test(htmlReal) &&
  /个交易日，其中含成交额 \d+ 日/.test(htmlReal) && /实时计算/.test(htmlReal),
  (htmlReal.match(/数据来源：[\s\S]{0,220}/) || [''])[0]);
check('C1 含 流通股行（仅供口径核对，不参与分位计算）', /流通股 [\d.]+ 亿股/.test(htmlReal));
check('C1 已无自由流通副线/图例/注记', htmlReal.indexOf('to5y-free') < 0 && htmlReal.indexOf('自由流通') < 0);
// 交叉复核：卡片上的成交额数字必须能由真实序列独立复算出来（证明未硬编码）
const realRows = REAL['002594.SZ'].daily.filter(r => r.a != null);
const realAmts = realRows.map(r => r.a);
const expLast = (realAmts[realAmts.length - 1] / 1e8).toFixed(2);
const expAvg = (realAmts.reduce((x, y) => x + y, 0) / realAmts.length / 1e8).toFixed(2);
const expPeak = (Math.max.apply(null, realAmts) / 1e8).toFixed(2);
const expRank = indepRankPct(realAmts, realAmts[realAmts.length - 1]).toFixed(0);
check('C1 成交额「最新」= 真实序列末值独立复算 ' + expLast + '亿', htmlReal.indexOf('最新 ' + expLast + '亿元') >= 0);
check('C1 成交额「5年日均」= 真实序列均值独立复算 ' + expAvg + '亿', htmlReal.indexOf('5年日均 ' + expAvg + '亿元') >= 0);
check('C1 成交额「峰值」= 真实序列最大值独立复算 ' + expPeak + '亿', htmlReal.indexOf('峰值 ' + expPeak + '亿元') >= 0);
check('C1 成交额分位 = 真实序列独立复算 ' + expRank + '%', htmlReal.indexOf('成交额 当前 ' + expRank + '% 分位') >= 0);

// C1x 双轴几何反解（QA 严过兲 R2 补强）：
//   仅断言「两条 polyline 都存在」无法证明两轴标度独立 —— 若把 YA() 误写成复用左轴 Y()，
//   上面的用例会全绿而图形已经错了（成交额被当成百分比钉在换手率刻度上）。
//   这里从 SVG 里把点坐标反解回业务值：主线必须用【左轴】还原出换手率，副线必须用【右轴】还原出成交额。
{
  const stG = ctx.turnover5yStats('002594.SZ');
  const svgG = ctx.turnover5ySVG(stG);
  const W = 680, H = 268, PL = 50, PR = 58, PT = 16, PB = 30;
  const plotW = W - PL - PR, plotH = H - PT - PB;
  const mMain = /<polyline class="to5y-line" points="([^"]+)"/.exec(svgG);
  const mAmt = /<polyline class="to5y-amt" points="([^"]+)"/.exec(svgG);
  check('C1x SVG 可解析出换手率主线与成交额副线坐标', !!(mMain && mAmt));
  if (mMain && mAmt) {
    // 左轴标度（与 turnover5ySVG 同定义，独立重算）
    const loG = Math.min(stG.min, stG.p25), hiG = Math.max(stG.max, stG.p75);
    let spanG = hiG - loG; if (!(spanG > 0)) spanG = Math.abs(hiG) || 1;
    const yMinG = Math.max(0, loG - spanG * 0.06);
    const yRangeG = ((hiG + spanG * 0.08) - yMinG) || 1;
    const aTopG = stG.amtMax * 1.08;
    const pMain = mMain[1].split(' ').map(p => p.split(',').map(Number));
    const pAmt = mAmt[1].split(' ').map(p => p.split(',').map(Number));
    const lastMain = pMain[pMain.length - 1], lastAmt = pAmt[pAmt.length - 1];
    const invT = yMinG + (1 - (lastMain[1] - PT) / plotH) * yRangeG;
    const invA = (1 - (lastAmt[1] - PT) / plotH) * aTopG;
    check('C1x 主线末点按【左轴】反解 = 真实换手率 ' + stG.last.t.toFixed(2) + '%',
      Math.abs(invT - stG.last.t) < 0.01, '反解得 ' + invT.toFixed(4));
    check('C1x 副线末点按【右轴】反解 = 真实成交额 ' + (stG.amtLast.a / 1e8).toFixed(2) + '亿',
      Math.abs(invA - stG.amtLast.a) / stG.amtLast.a < 0.001, '反解得 ' + (invA / 1e8).toFixed(4) + '亿');
    check('C1x 两轴标度确不共用（成交额未被钉在换手率刻度上）',
      Math.abs((yMinG + (1 - (lastAmt[1] - PT) / plotH) * yRangeG) - stG.amtLast.a) > 1);
    check('C1x 主线与副线共用同一 X 轴（末点 x 对齐）',
      Math.abs(lastMain[0] - lastAmt[0]) < 0.05, lastMain[0] + ' vs ' + lastAmt[0]);
  }
}

// C2：港股 → 成交额单位应为亿港元（原币种，不做汇率换算）
const hkSym = Object.keys(REAL).find(k => REAL[k].market === 'hk');
if (hkSym) {
  const htmlHK = ctx.renderTurnover5yCard({ symbol: hkSym, name: REAL[hkSym].name });
  check('C2 港股成交额单位为「亿港元」（不做汇率换算）', /[\d.]+亿港元/.test(htmlHK) && htmlHK.indexOf('亿元</span>') < 0, hkSym);
} else {
  find('C2 样本中无港股，跳过币种断言');
}

// C3：成交额部分缺失 → 仍画副线，但须标注覆盖度（断点不插值）
ctx.TURNOVER_5Y = { SYN_PARTIAL: SYN.SYN_PARTIAL };
const htmlPart = ctx.renderTurnover5yCard({ symbol: 'SYN_PARTIAL', name: '成交额部分缺失' });
check('C3 部分缺失仍渲染成交额副线', htmlPart.indexOf('class="to5y-amt"') >= 0);
check('C3 标注覆盖度「成交额覆盖 7 / 10 个交易日」', htmlPart.indexOf('成交额覆盖 7 / 10 个交易日') >= 0);
check('C3 明确断点处理（不插值、不补零）', /不插值、不补零/.test(htmlPart));
check('C3 分位按 7 个有效点算（峰值 10.00亿元，日均 5.86亿元）',
  htmlPart.indexOf('峰值 10.00亿元') >= 0 && htmlPart.indexOf('5年日均 5.86亿元') >= 0,
  (htmlPart.match(/5年日均 [^<]*/) || [''])[0]);

// ---------------- D. 缺失诚实 ----------------
console.log('\n[D] 缺失诚实（绝不编造、不估算冒充）');
// D1：成交额整列缺失 → 不画副线、摘要与右轴一律「—」、列出尝试源
ctx.TURNOVER_5Y = { SYN_NOAMT: SYN.SYN_NOAMT };
const htmlNo = ctx.renderTurnover5yCard({ symbol: 'SYN_NOAMT', name: '成交额不可用' });
check('D1 成交额缺失 → 标注「成交额：源不可用」', htmlNo.indexOf('成交额：源不可用') >= 0);
check('D1 列出尝试过的源（腾讯 newfqkline、akshare 东财）',
  htmlNo.indexOf('腾讯财经 newfqkline') >= 0 && htmlNo.indexOf('akshare(东财) 成交额列') >= 0);
check('D1 摘要三项一律「—」（最新/日均/峰值），绝不填 0 或估算值',
  htmlNo.indexOf('最新 —') >= 0 && htmlNo.indexOf('5年日均 —') >= 0 && htmlNo.indexOf('峰值 —') >= 0);
check('D1 成交额 badge 显示「当前 — 分位（源不可用）」', htmlNo.indexOf('成交额 当前 — 分位（源不可用）') >= 0);
check('D1 右轴刻度显示「—」而非假数字', /class="to5y-ax-r"[^>]*>—</.test(htmlNo) && !/class="to5y-ax-r"[^>]*>[\d.]+亿</.test(htmlNo));
check('D1 不渲染成交额副线 to5y-amt（宁缺毋滥）', htmlNo.indexOf('class="to5y-amt"') < 0);
check('D1 明确「不以成交量×均价等估算口径替代」', htmlNo.indexOf('不以成交量×均价等估算口径替代') >= 0);
check('D1 换手率主线/分位带/当前分位 badge 不受成交额缺失影响（仍正常）',
  htmlNo.indexOf('class="to5y-line"') >= 0 && htmlNo.indexOf('class="to5y-band"') >= 0 &&
  /当前 \d+% 分位 · (偏热|中性|冷)/.test(htmlNo));

// D2：symbol 完全缺失 → hxRenderGap 空态，不渲染 svg
ctx.TURNOVER_5Y = { SYN_Q: SYN.SYN_Q };
const htmlMissing = ctx.renderTurnover5yCard({ symbol: 'SYN_MISSING.SZ', name: '无数据' });
check('D2 symbol 缺失 → 走 hxRenderGap 空态', htmlMissing.indexOf('hx-render-gap') >= 0);
check('D2 不渲染 <svg>（无数据不画空图）', htmlMissing.indexOf('<svg') < 0);
check('D2 提示运行 fetch_turnover_5y.py', htmlMissing.indexOf('fetch_turnover_5y.py') >= 0);
check('D2 空态缺口字段含换手率与成交额两项',
  htmlMissing.indexOf('5年换手率日序列') >= 0 && htmlMissing.indexOf('5年成交额日序列') >= 0);

// D3：热度维度接入 —— 换手率分位进 heat 维度，成交额不进任何评分
ctx.TURNOVER_5Y = { SYN_Q: SYN.SYN_Q };
const dimRes = ctx.computeSentimentDimensions({ symbol: 'SYN_Q' }, { news: [], reports: [], celebrity: [], heat: null, userMarks: {} });
const to5Dim = (dimRes.dims || []).find(d => d.key === 'turnover5y');
check('D3 换手率分位以 type:heat 维度接入综合热度', !!to5Dim && to5Dim.type === 'heat', JSON.stringify(to5Dim));
check('D3 该维度分值 = 换手率 rankPct 四舍五入（95）', !!to5Dim && to5Dim.score === 95, to5Dim && to5Dim.score);
check('D3 成交额未生成任何维度（量纲不同，不进加权评分）',
  !(dimRes.dims || []).some(d => /amount|amt|成交额/i.test(d.key + '|' + d.label)));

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
