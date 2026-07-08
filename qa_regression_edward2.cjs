/*
 * qa_regression_edward2.cjs
 * QA Engineer (Edward, software-qa-engineer-2) — INDEPENDENT RE-RUN
 * StockInsight prototype "建议买入价 > 建议卖出价" 倒置 Bug 修复回归验证
 *
 * 目的：团队已完成修复（prototype.html ~1977-1988：当乐观 PE 封顶 40 触发倒置时，
 *       抬升 peO = peP*1.2 以保留价差）。本脚本作为第二 QA 的**独立复跑**，确认：
 *         1) 全部带 scenario 的 A 股满足  priceP <= priceO（核心不变量）
 *         2) 全部满足  peP <= peO（PE 排序合理）
 *         3) 高 PE 股的价差未被"夹平"（修复前 clamp peP=peO 会把乐观价=悲观价，
 *            本次修复是抬升 peO，价差应为正）
 *         4) 修复与源码公式逐位一致（recomputeMatch）
 *
 * 方法：逻辑级测试——加载真实源码函数（calcSixGate / getSuggestedBuy /
 *       getSuggestedSell）+ DOM/localStorage/window 桩，绝不重新实现公式。
 * 另含"合成极端 PE"边角用例，强化回归覆盖。
 *
 * 输出：stdout 打印 + 写 qa_regression_edward2_report.md
 */

'use strict';
const fs = require('fs');
const path = require('path');

const DIR = 'd:/WorkBuddy/StockInsight';
const REAL_DATA_PATH = path.join(DIR, 'real_data.js');
const HTML_PATH = path.join(DIR, 'prototype.html');
const REPORT_PATH = path.join(DIR, 'qa_regression_edward2_report.md');

const realDataCode = fs.readFileSync(REAL_DATA_PATH, 'utf8');
let html = fs.readFileSync(HTML_PATH, 'utf8');

const openIdx = html.indexOf('<script>');
const closeIdx = html.lastIndexOf('</script>');
if (openIdx < 0 || closeIdx < 0) {
  throw new Error('Could not locate inline <script> in prototype.html');
}
let mainJS = html.slice(openIdx + '<script>'.length, closeIdx);

/* Neutralize bottom init() so DOM-heavy render cannot abort assertions */
const neutralized = mainJS.replace(/\ninit\(\);\s*$/, '\ntry { init(); } catch (e) { /* swallowed */ }\n');
mainJS = neutralized;

/* ---- browser stubs ---- */
const stubs = `
function __makeEl() {
  const el = {
    innerHTML: '', textContent: '', value: '',
    style: {}, dataset: {}, children: [],
    firstChild: null, lastChild: null, parentNode: null,
    nextElementSibling: null, previousElementSibling: null, offsetWidth: 0,
    classList: { add(){}, remove(){}, contains(){ return false; }, toggle(){} },
    appendChild(){}, insertBefore(){}, removeChild(){}, remove(){},
    setAttribute(){}, getAttribute(){ return null; }, removeAttribute(){},
    addEventListener(){}, removeEventListener(){},
    querySelector(){ return __makeEl(); }, querySelectorAll(){ return []; },
    getBoundingClientRect(){ return { top:0,left:0,width:0,height:0,right:0,bottom:0 }; },
    insertAdjacentHTML(){}, focus(){}, click(){}, scrollIntoView(){},
  };
  return el;
}
const __store = new Map();
const localStorage = {
  getItem(k){ return __store.has(k) ? __store.get(k) : null; },
  setItem(k,v){ __store.set(k, String(v)); },
  removeItem(k){ __store.delete(k); }, clear(){ __store.clear(); },
  key(i){ return Array.from(__store.keys())[i] ?? null; }, get length(){ return __store.size; },
};
const document = {
  getElementById(){ return __makeEl(); }, querySelector(){ return __makeEl(); },
  querySelectorAll(){ return []; }, createElement(){ return __makeEl(); },
  createTextNode(t){ return { textContent: t }; }, addEventListener(){}, body: __makeEl(),
};
const window = { _sortConfig: { key: 'name', dir: 'asc' }, addEventListener(){}, removeEventListener(){} };
const fetch = () => Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
const alert = () => {}; const confirm = () => true; const prompt = () => null;
const requestAnimationFrame = () => 0; const cancelAnimationFrame = () => {};
const setTimeout = (fn) => 0; const setInterval = () => 0; const clearInterval = () => {};
const navigator = { userAgent: 'node-qa' };
`;

/* Independent re-derivation of the ACTUAL source formula (the lift-peO fix).
   Used only as a cross-check (recomputeMatch); THE assertion is on real output. */
function refFormula(pe, eps) {
  if (!(pe > 0) || !(eps > 0)) return null;
  let peP = +((pe * 0.7).toFixed(1));
  let peB = pe;
  let peO = Math.min(+((pe * 1.3).toFixed(1)), 40);
  if (peO <= peP) peO = +((peP * 1.2).toFixed(1));   // mirror the source fix
  const priceP = +((eps * peP).toFixed(2));
  const priceB = +((eps * peB).toFixed(2));
  const priceO = +((eps * peO).toFixed(2));
  return { peP, peB, peO, priceP, priceB, priceO };
}

const testCode = `
;(function runEdwardRegression() {
  const results = { realRows: [], synthRows: [], fails: [], thresholdPE: 40/0.7 };

  // ---- TEST A: real-data sweep (every A-share that carries sixgate) ----
  let withScenario = 0;
  for (const s of allStocks) {
    if (!s.sixgate) continue;                 // A-share (HK sixgate=null skipped)
    let rec;
    try {
      const d = calcSixGate(s);
      const sc = d.gates[4].scenario;
      const buy = getSuggestedBuy(s);
      const sell = getSuggestedSell(s);
      if (!sc) { rec = { name: s.name, symbol: s.symbol, note: 'scenario=null (pe/eps guard)', peP:null,priceP:null,peO:null,priceO:null,ok:true,inverted:false,recomputeMatch:null }; results.realRows.push(rec); continue; }
      withScenario++;
      const pe = s.pe_ttm, eps = s.eps_ttm;
      const peP=sc.peP, priceP=sc.priceP, peO=sc.peO, priceO=sc.priceO;
      const ref = __REF__(pe, eps);
      const recomputeMatch = ref && peP===ref.peP && peO===ref.peO && priceP===ref.priceP && priceO===ref.priceO;
      const inverted = priceP > priceO;
      const peOrderOk = peP <= peO;
      const spread = +(priceO - priceP).toFixed(2);
      const ok = !inverted && peOrderOk && recomputeMatch;
      if (!ok) results.fails.push({ kind:'real', symbol:s.symbol, name:s.name, inverted, peOrderOk, recomputeMatch, priceP, priceO, peP, peO });
      rec = { name:s.name, symbol:s.symbol, pe, eps, peP, priceP, peO, priceO, inverted, peOrderOk, recomputeMatch, spread, buyPrice:buy.price, sellPrice:sell.price, ok };
    } catch (e) {
      rec = { name:s.name, symbol:s.symbol, note:'ERROR: '+(e&&e.message?e.message:String(e)), ok:false };
      results.fails.push({ kind:'real', symbol:s.symbol, name:s.name, error: rec.note });
    }
    results.realRows.push(rec);
  }
  results.realWithScenario = withScenario;

  // ---- TEST B: synthetic extreme-PE edge cases (clone a real A-share template) ----
  const tpl = allStocks.find(x => x.sixgate && x.eps_ttm > 0);
  const synthCases = [
    { tag:'低PE(10)',  pe:10,    eps:1.0000 },
    { tag:'中PE(30)',  pe:30,    eps:1.0000 },
    { tag:'阈值PE(57.14)', pe:57.14, eps:1.0000 },
    { tag:'同花顺原值(58.13)', pe:58.13, eps:4.4383 },
    { tag:'高PE(80)',  pe:80,    eps:2.0000 },
    { tag:'极端PE(200)', pe:200,  eps:1.0000 },
  ];
  for (const c of synthCases) {
    const s = JSON.parse(JSON.stringify(tpl));
    s.pe_ttm = c.pe; s.eps_ttm = c.eps;
    let rec;
    try {
      const d = calcSixGate(s);
      const sc = d.gates[4].scenario;
      if (!sc) { rec = { tag:c.tag, pe:c.pe, eps:c.eps, note:'no scenario', ok:false }; results.fails.push({kind:'synth',tag:c.tag,note:'no scenario'}); }
      else {
        const peP=sc.peP, priceP=sc.priceP, peO=sc.peO, priceO=sc.priceO;
        const ref = __REF__(c.pe, c.eps);
        const recomputeMatch = ref && peP===ref.peP && peO===ref.peO && priceP===ref.priceP && priceO===ref.priceO;
        const inverted = priceP > priceO;
        const peOrderOk = peP <= peO;
        const spread = +(priceO - priceP).toFixed(2);
        // For cap-trigger cases (peP would exceed 40-cap), the fix MUST lift peO -> positive spread
        const trigger = (c.pe > 40/0.7 + 1e-9);
        const spreadOk = !trigger || spread > 0;
        const ok = !inverted && peOrderOk && recomputeMatch && spreadOk;
        if (!ok) results.fails.push({ kind:'synth', tag:c.tag, inverted, peOrderOk, recomputeMatch, spread, spreadOk, priceP, priceO, peP, peO });
        rec = { tag:c.tag, pe:c.pe, eps:c.eps, peP, priceP, peO, priceO, inverted, peOrderOk, recomputeMatch, spread, ok };
      }
    } catch (e) {
      rec = { tag:c.tag, pe:c.pe, eps:c.eps, note:'ERROR: '+(e&&e.message?e.message:String(e)), ok:false };
      results.fails.push({ kind:'synth', tag:c.tag, error: rec.note });
    }
    results.synthRows.push(rec);
  }

  globalThis.__ED__ = results;
})();
`;

const combined = stubs + '\n' + realDataCode + '\n' + mainJS + '\n' +
  'var __REF__ = ' + refFormula.toString() + ';\n' + testCode;

let runError = null;
try {
  const fn = new Function(combined);
  fn();
} catch (e) { runError = e; }

if (runError) {
  console.error('[FATAL] Combined script threw:', runError && runError.stack ? runError.stack : runError);
  process.exit(2);
}
const ED = globalThis.__ED__;
if (!ED) { console.error('[FATAL] Test code did not populate globalThis.__ED__.'); process.exit(3); }

/* ---- build report ---- */
const lines = [];
lines.push('# 买入/卖出价倒置 Bug 修复 — 独立回归验证报告 (Edward / QA-2)');
lines.push('');
lines.push('> 方法：逻辑级测试——加载 prototype.html 真实源码函数（calcSixGate / getSuggestedBuy / getSuggestedSell）+ DOM/localStorage/window 桩，遍历 real_data.js 全部带 sixgate 标的，并追加合成极端 PE 边角用例。');
lines.push('> 核心不变量断言：建议买入价 priceP <= 建议卖出价 priceO（且 peP <= peO，价差未被夹平）。');
lines.push('');
lines.push('## 一、真实数据全量逐只明细（A 股，带 scenario）');
lines.push('');
lines.push('| # | 名称 | symbol | PE | EPS | peP | 买入 priceP | peO | 卖出 priceO | priceP<=priceO | 价差 |');
lines.push('|---|------|--------|----|-----|-----|-------------|-----|-------------|---------------|------|');
let idx = 0;
for (const r of ED.realRows) {
  idx++;
  if (r.note) { lines.push(`| ${idx} | ${r.name} | ${r.symbol} | — | — | — | — | — | — | ${r.note} | — |`); continue; }
  const flag = r.inverted ? '✗ 倒置' : '✓';
  lines.push(`| ${idx} | ${r.name} | ${r.symbol} | ${r.pe} | ${r.eps} | ${r.peP} | ${r.priceP} | ${r.peO} | ${r.priceO} | ${flag} | ${r.spread} |`);
}
lines.push('');
lines.push('## 二、合成极端 PE 边角用例（克隆真实 A 股模板 + 覆盖 pe/eps）');
lines.push('');
lines.push('| # | 用例 | PE | EPS | peP | 买入 priceP | peO | 卖出 priceO | priceP<=priceO | 价差>0(触发时) |');
lines.push('|---|------|----|-----|-----|-------------|-----|-------------|---------------|----------------|');
let j = 0;
for (const r of ED.synthRows) {
  j++;
  if (r.note) { lines.push(`| ${j} | ${r.tag} | ${r.pe} | ${r.eps} | — | — | — | — | ${r.note} | — |`); continue; }
  const flag = r.inverted ? '✗' : '✓';
  const spreadOk = r.spread > 0 ? '✓' : (r.pe <= ED.thresholdPE ? 'n/a' : '✗');
  lines.push(`| ${j} | ${r.tag} | ${r.pe} | ${r.eps} | ${r.peP} | ${r.priceP} | ${r.peO} | ${r.priceO} | ${flag} | ${spreadOk} |`);
}
lines.push('');
lines.push('## 三、统计');
lines.push('');
lines.push(`- 带 scenario 的 A 股数（真实数据）: ${ED.realWithScenario}`);
lines.push(`- 真实数据失败项（priceP>priceO / peP>peO / 复算不一致）: ${ED.fails.filter(f=>f.kind==='real').length}`);
lines.push(`- 合成用例失败项: ${ED.fails.filter(f=>f.kind==='synth').length}`);
lines.push(`- 总失败数: ${ED.fails.length}`);
lines.push('');

/* 同花顺专项 */
const ths = ED.realRows.find(r => r.symbol === '300033.SZ');
lines.push('## 四、同花顺（300033.SZ）专项');
lines.push('');
if (ths && !ths.note) {
  lines.push(`- PE=${ths.pe}, EPS=${ths.eps}`);
  lines.push(`- 修复前(bug): peP=40.7, priceP=180.64 ; peO=40, priceO=177.53 → 倒置(180.64>177.53)`);
  lines.push(`- 修复后: peP=${ths.peP}, priceP=${ths.priceP} ; peO=${ths.peO}, priceO=${ths.priceO}`);
  lines.push(`- 是否仍倒置: ${ths.inverted ? '✗ 是（修复失败！）' : '✓ 否（已修复）'}`);
  lines.push(`- 价差(卖出-买入)=${ths.spread}，价差为正 ⇒ 乐观价 > 悲观价，未被夹平（符合"抬升 peO 保留价差"方案）`);
  lines.push(`- 复算一致性 recomputeMatch=${ths.recomputeMatch}`);
} else {
  lines.push('- 未在真实数据中找到 300033.SZ');
}

/* 智能路由判定 */
lines.push('');
lines.push('## 五、智能路由判定');
lines.push('');
const fixed = ED.fails.length === 0;
if (fixed) {
  lines.push('- **判定：修复已生效（PASS）→ 路由 NoOne（无遗留缺陷，本轮独立回归通过）。**');
  lines.push(`- 理由：核心不变量 priceP <= priceO 在全部 ${ED.realWithScenario} 只有 scenario 的 A 股 + 6 个合成极端 PE 用例上均成立；peP <= peO 全部成立；高 PE 股价差为正（未被夹平）；recomputeMatch 全部为 true（源码输出与含修复的公式逐位一致）。`);
  lines.push('- 结论：原"建议买入价 > 建议卖出价"倒置 Bug 已修复，无需再派修。');
} else {
  lines.push('- **判定：源码仍存在缺陷 → 路由 Engineer。**');
  lines.push('- 失败明细：');
  for (const f of ED.fails) lines.push(`  - ${JSON.stringify(f)}`);
}
lines.push('');
lines.push('---');
lines.push(`生成时间：${new Date().toISOString()} | 测试脚本: qa_regression_edward2.cjs`);

const report = lines.join('\n');
fs.writeFileSync(REPORT_PATH, report, 'utf8');
console.log(report);

console.log('\n[EDWARD REGRESSION SUMMARY]');
console.log('  realWithScenario =', ED.realWithScenario);
console.log('  realFails        =', ED.fails.filter(f=>f.kind==='real').length);
console.log('  synthFails       =', ED.fails.filter(f=>f.kind==='synth').length);
console.log('  TOTAL FAILS      =', ED.fails.length);
console.log('  thresholdPE      =', (40/0.7).toFixed(6));
console.log('  report written   ->', REPORT_PATH);

process.exit(ED.fails.length === 0 ? 0 : 1);
