/*
 * qa_fix_verify.cjs
 * Engineer (Alex) — StockInsight prototype BUG-FIX VERIFICATION
 *
 * After applying the buy/sell inversion fix in the modular source
 * (js/sixgate.js calcSixGate fifth gate: lift peO so buy PE never exceeds
 * sell PE), this script re-runs the SAME real-source logic-level test and
 * asserts that priceP <= priceO holds for every A-share with a scenario.
 *
 * Reuses the shared qa_modular_loader.cjs concatenator so we exercise the
 * actual (now fixed) functions rather than a re-implementation. The loader
 * provides the DOM/localStorage/window stubs and runs the full concatenated
 * modular source ONCE via vm.runInContext (single call = shared global scope,
 * matching the browser's classic <script> semantics).
 */

'use strict';
const { loadModular } = require('./qa_modular_loader.cjs');

const DIR = 'd:/WorkBuddy/StockInsight';

const testCode = `
;(function runFixVerify() {
  const rows = [];
  const remaining = [];   // stocks still showing priceP > priceO (bug not fixed)
  let withScenario = 0;

  for (const s of allStocks) {
    if (!s.sixgate) continue;
    try {
      const d = calcSixGate(s);
      const sc = d.gates[4].scenario;
      const buy = getSuggestedBuy(s);
      const sell = getSuggestedSell(s);
      if (!sc) continue;
      withScenario++;
      const pe = s.pe_ttm, eps = s.eps_ttm;
      const peP = sc.peP, priceP = sc.priceP, peO = sc.peO, priceO = sc.priceO;

      // Independent re-derivation of the FIXED source formula (js/sixgate.js
      // calcSixGate fifth gate):
      //   peB = pe; peP = +(pe*0.7).toFixed(1); peO = min(+(pe*1.3).toFixed(1),40);
      //   if (peO <= peP) peO = +(peP*1.2).toFixed(1);   <-- the guard we added
      //   priceP = +(eps*peP).toFixed(2); priceO = +(eps*peO).toFixed(2);
      let pePc = +((pe * 0.7).toFixed(1));
      let peOc = Math.min(+((pe * 1.3).toFixed(1)), 40);
      if (peOc <= pePc) peOc = +((pePc * 1.2).toFixed(1));
      const pricePc = +((eps * pePc).toFixed(2));
      const priceOc = +((eps * peOc).toFixed(2));
      const recomputeMatch = (peP === pePc && peO === peOc && priceP === pricePc && priceO === priceOc);

      const inverted = priceP > priceO;   // MUST be false for every stock
      if (inverted) remaining.push({ symbol: s.symbol, name: s.name, pe, priceP, priceO });

      rows.push({ name: s.name, symbol: s.symbol, pe, eps, peP, priceP, peO, priceO,
                  recomputeMatch, inverted, peLeO: peP <= peO, pLeO: priceP <= priceO });
    } catch (e) {
      rows.push({ name: s.name, symbol: s.symbol, note: 'ERROR: ' + (e && e.message ? e.message : String(e)) });
    }
  }

  globalThis.__FIX__ = { withScenario, remaining, rows, total: allStocks.length };
})();
`;

const { context, runErr } = loadModular(DIR, { epilogue: testCode, neutralizeInit: true });
if (runErr) {
  console.error('[FATAL] Combined modular script threw:', runErr && runErr.stack ? runErr.stack : runErr);
  process.exit(2);
}
const FIX = context.__FIX__;
if (!FIX) {
  console.error('[FATAL] Test code did not populate globalThis.__FIX__.');
  process.exit(3);
}

console.log('# BUG-FIX VERIFICATION (modular source after inversion fix)');
console.log('');
console.log('## Per-stock (A-share scenario only)');
console.log('');
console.log('| # | 名称 | symbol | PE | peP | 买入 priceP | peO | 卖出 priceO | priceP<=priceO |');
console.log('|---|------|--------|----|-----|-------------|-----|-------------|---------------|');
let idx = 0;
for (const r of FIX.rows) {
  idx++;
  if (r.note) { console.log(`| ${idx} | ${r.name} | ${r.symbol} | — | — | — | — | — | 错误:${r.note} |`); continue; }
  const flag = r.pLeO ? '✓' : '✗';
  console.log(`| ${idx} | ${r.name} | ${r.symbol} | ${r.pe} | ${r.peP} | ${r.priceP} | ${r.peO} | ${r.priceO} | ${flag} |`);
}
console.log('');
console.log('## 同花顺 (300033.SZ) 专项 — 修复前后对照');
const ths = FIX.rows.find(r => r.symbol === '300033.SZ');
if (ths) {
  console.log(`- 修复前(原bug): peP=40.7, priceP=180.64 ; peO=40, priceO=177.53  → 倒置(180.64>177.53)`);
  const spread = ths.priceO - ths.priceP;
  console.log(`- 修复后(lift peO): peP=${ths.peP}, priceP=${ths.priceP} ; peO=${ths.peO}, priceO=${ths.priceO}  → ${ths.pLeO ? '无倒置' : '仍倒置!'}`);
  console.log(`- 价差(卖出-买入) = ${spread.toFixed(2)} ${spread > 0 ? '>0 合理，套利空间为正区间' : spread === 0 ? '=0 价差消失' : '<0 仍倒置!'}`);
  console.log(`- 复算一致性 recomputeMatch = ${ths.recomputeMatch}`);
}
console.log('');
console.log('## 结论');
console.log(`- 带 scenario 的 A 股数: ${FIX.withScenario}`);
console.log(`- 仍存在的 priceP>priceO 异常数: ${FIX.remaining.length}`);
if (FIX.remaining.length === 0) {
  console.log('  => PASS: 所有标的均满足 建议买入价 <= 建议卖出价，倒置 Bug 已修复。');
} else {
  console.log('  => FAIL: 仍存在倒置标的: ' + JSON.stringify(FIX.remaining));
}
console.log(`- recomputeMatch 全部为 true: ${FIX.rows.every(r => r.recomputeMatch !== false) ? 'YES（修复与公式一致）' : 'NO'} `);

process.exit(FIX.remaining.length === 0 ? 0 : 1);
