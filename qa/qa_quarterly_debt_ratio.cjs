/**
 * QA 回归测试：季报(近4) 关键提要 资产负债率回填（#275 实施 + #274 评估结论落地）
 * ---------------------------------------------------------------------------
 * 被测对象：
 *   - js/quarterly_financials.js   asset_liab_ratio（A股已按报告期回填，百分比；港股保持 null）
 *   - js/research2.js             raRenderQuarterlySummary / raRenderQuarterly（季报近4 关键提要 + 明细表）
 *
 * 铁律断言：
 *   ① 一视同仁：A 股走同花顺 stock_financial_debt_ths（合并报表 负债/资产），港股无可靠免费按季源→诚实 null。
 *   ② 诚实降级：港股 asset_liab_ratio 全为 null → 提要卡显示「未接入」，不编造。
 *   ③ 口径一致：asset_liab_ratio 存储为「百分比数值」（如 70.94 表示 70.94%），
 *               提要卡(alrLatest.toFixed(1)+'%') 与 明细表(toFixed(1)+'%') 均直接渲染，不再 ×100。
 *   ④ 不编造：源缺失/解析失败一律保留 null；数值来自真实合并报表。
 *
 * 测试方式：Node vm 沙箱拼接 quarterly_financials.js + research2.js 执行，
 *           桩 ReportAnalysis.quarterly 指向 QUARTERLY_FINANCIALS.bySymbol 切片，直接调用渲染函数。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const QF_JS = path.join(ROOT, 'js', 'quarterly_financials.js');
const RESEARCH2 = path.join(ROOT, 'js', 'research2.js');

let passed = 0, failed = 0;
function check(name, cond, detail) {
  if (cond) { passed += 1; console.log('  ✓ PASS  ' + name); }
  else { failed += 1; console.log('  ✗ FAIL  ' + name); if (detail !== undefined) console.log('          ' + detail); }
}
function suite(name) { console.log('\n# ' + name); }

function loadSandbox() {
  const sandbox = {
    console: console, Math: Math, JSON: JSON, setTimeout: setTimeout,
    document: { getElementById: function () { return null; }, querySelectorAll: function () { return []; } },
    localStorage: { getItem: function () { return null; }, setItem: function () {} },
  };
  sandbox.window = sandbox; sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  const src =
    fs.readFileSync(QF_JS, 'utf8') + '\n' +
    fs.readFileSync(RESEARCH2, 'utf8') + '\n' +
    'globalThis.ReportAnalysis = { quarterly: function (sym, n) {' +
    '  var b = (typeof QUARTERLY_FINANCIALS !== "undefined" && QUARTERLY_FINANCIALS.bySymbol[sym]) ? QUARTERLY_FINANCIALS.bySymbol[sym] : [];' +
    '  return b.slice(0, n);' +
    '} };\n' +
    'globalThis.__sum = raRenderQuarterlySummary;\n' +
    'globalThis.__tbl = raRenderQuarterly;\n';
  vm.runInContext(src, sandbox, { filename: 'qf+research2.js' });
  return sandbox;
}

(function main() {
  console.log('\n=== 季报(近4) 资产负债率回填 回归测试 (quarterly_debt_ratio) ===\n');

  const qfSrc = fs.readFileSync(QF_JS, 'utf8');
  const researchSrc = fs.readFileSync(RESEARCH2, 'utf8');
  const sb = loadSandbox();
  const sum = sb.__sum, tbl = sb.__tbl;

  suite('A. 数据层（quarterly_financials.js）');
  check('quarterly_financials.js meta.assetLiabRatio 已记录回填信息',
    /"assetLiabRatio"/.test(qfSrc) && /stock_financial_debt_ths/.test(qfSrc));
  const filledInFile = (qfSrc.match(/"asset_liab_ratio":\s*([\d.]+)/g) || []).length;
  check('A 股 asset_liab_ratio 已回填（文件中出现非 null 数值 ' + filledInFile + ' 处）', filledInFile > 1000,
    'filled=' + filledInFile);
  const hkNull = (qfSrc.match(/"00700\.HK"[\s\S]*?"asset_liab_ratio": null/g) || []).length;
  check('港股(00700.HK) 资产负债率保持诚实 null（未编造）', hkNull > 0, 'hkNull=' + hkNull);

  suite('B. 渲染（raRenderQuarterlySummary / raRenderQuarterly）');
  check('raRenderQuarterlySummary 已加载', typeof sum === 'function');
  check('raRenderQuarterly 已加载', typeof tbl === 'function');

  // A 股：BYD 002594.SZ，最新 alr = 70.94 → 提要卡显示 70.9%
  const bydSum = sum('002594.SZ');
  check('BYD 提要卡含「资产负债率」标题', bydSum.includes('资产负债率'));
  check('BYD 提要卡渲染最新资产负债率 70.9%（百分比，非 ×100）', bydSum.includes('70.9'), 'snippet=' + bydSum.match(/资产负债率[\s\S]{0,120}/)[0].replace(/\n/g, ' '));
  check('BYD 提要卡资产负债率带 % 单位（数值 + ec-qm-unit 单位 span）',
    bydSum.includes('70.9') && /ec-qm-unit">%/.test(bydSum));

  const bydTbl = tbl('002594.SZ');
  check('BYD 明细表渲染资产负债率 70.9%（与提要卡口径一致）', bydTbl.includes('70.9%'));

  // 港股：腾讯 00700.HK，alr 全 null → 诚实「未接入」
  const hkSum = sum('00700.HK');
  check('港股(腾讯) 提要卡诚实显示「未接入」（无可靠免费按季源）', hkSum.includes('未接入'),
    'snippet=' + (hkSum.match(/资产负债率[\s\S]{0,120}/) || [''])[0].replace(/\n/g, ' '));

  suite('C. 口径修正（research2.js）');
  check('research2.js 明细表不再对 asset_liab_ratio ×100（口径已统一为百分比）',
    !/asset_liab_ratio \* 100/.test(researchSrc));
  check('research2.js 降级说明已更新为「A股已按报告期回填 / 港股保持—」',
    /A股.*已按报告期回填/.test(researchSrc) && /港股暂无可靠免费按季源/.test(researchSrc));

  console.log('\n' + '='.repeat(60));
  console.log('结果：' + passed + ' PASS / ' + failed + ' FAIL  （共 ' + (passed + failed) + ' 项）');
  console.log('='.repeat(60) + '\n');
  process.exit(failed === 0 ? 0 : 1);
})();
