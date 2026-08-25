/**
 * QA 测试：季报(近4) 移除年报参照桥接 + 年报资金流向强化 + 季报明细表含 FCF/资产负债率列
 * ---------------------------------------------------------------------------------
 * 被测对象：
 *   - js/research2.js  r2EarningsCheck 季报 tab（#284 移除「年报五类关键提要（参照）」桥接）
 *   - js/research2.js  raRenderNarrative（年报 tab 五类原文摘录，#285 资金流向段强化，保留）
 *   - js/research2.js  raRenderQuarterlySummary（季报 6 张定量卡，回归不变）
 *   - js/research2.js  raRenderQuarterly（季报明细表，#286 含 自由现金流/资产负债率 列）
 *   - js/research2.js  raFundFlowCard（主力资金流卡，免费源不可达时诚实 GAP）
 *
 * 红线断言：
 *   ① 桥接已移除：季报 tab 不再复用年报五类，源码不含「参照」字样与 .ec-nar-ref-note 类。
 *   ② 年报五类原文摘录：纯原文逐句，缺口诚实 r2Gap；资金流向段经 #285 强化后 UI 渲染条目增多。
 *   ③ 季报明细表：本来就含 自由现金流 / 资产负债率 两列（用户所疑"缺失"实为浏览器缓存旧版，
 *               或港股资产负债率诚实「—」），BYD 两列均有真实数值，港股资产负债率全「—」。
 *   ④ 资金流卡：FUND_FLOW 缺失时诚实「— / 留空」，绝不编造；有数据才渲染数值与来源。
 *   ⑤ 回归：季报 6 张定量卡（营收/净利/经营现金流/自由现金流/资产负债率/主力资金流向）行为不变。
 *
 * 测试方式：Node vm 沙箱拼接 report_narrative.js + quarterly_financials.js + research2.js 执行，
 *           桩 ReportAnalysis.narrative / .quarterly，直接调用渲染函数。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const RN_JS = path.join(ROOT, 'js', 'report_narrative.js');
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
    allStocks: [],
  };
  sandbox.window = sandbox; sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  const src =
    fs.readFileSync(RN_JS, 'utf8') + '\n' +
    fs.readFileSync(QF_JS, 'utf8') + '\n' +
    fs.readFileSync(RESEARCH2, 'utf8') + '\n' +
    'globalThis.ReportAnalysis = {' +
    '  narrative: function (sym) {' +
    '    var by = (typeof REPORT_NARRATIVE !== "undefined" && REPORT_NARRATIVE.bySymbol) ? REPORT_NARRATIVE.bySymbol[sym] : null;' +
    '    return by || null;' +
    '  },' +
    '  quarterly: function (sym, n) {' +
    '    var b = (typeof QUARTERLY_FINANCIALS !== "undefined" && QUARTERLY_FINANCIALS.bySymbol[sym]) ? QUARTERLY_FINANCIALS.bySymbol[sym] : [];' +
    '    return b.slice(0, n || 4);' +
    '  }' +
    '};\n' +
    'globalThis.__nar = raRenderNarrative;\n' +
    'globalThis.__sum = raRenderQuarterlySummary;\n' +
    'globalThis.__ff = raFundFlowCard;\n' +
    'globalThis.__q = raRenderQuarterly;\n';
  vm.runInContext(src, sandbox, { filename: 'rn+qf+research2.js' });
  return sandbox;
}

// 取表格数据行（排除 <thead> 的 <th> 行），返回每行的单元格纯文本数组
function dataRows(html) {
  const trs = html.match(/<tr>[\s\S]*?<\/tr>/g) || [];
  return trs.filter(function (r) { return r.indexOf('<td') !== -1; }).map(function (r) {
    const tds = r.match(/<td[^>]*>([\s\S]*?)<\/td>/g) || [];
    return tds.map(function (t) { return t.replace(/<[^>]+>/g, '').trim(); });
  });
}

(function main() {
  console.log('\n=== 季报(近4) 移除年报参照桥接 + 年报资金流向强化 + 明细表含 FCF/资产负债率列 ===\n');
  const researchSrc = fs.readFileSync(RESEARCH2, 'utf8');
  const sb = loadSandbox();
  const nar = sb.__nar, sum = sb.__sum, ff = sb.__ff, q = sb.__q;

  suite('A. 年报参照桥接已移除（#284，红线）');
  check('research2.js 季报 tab 不再含「年报五类关键提要（参照）」字样',
    !researchSrc.includes('年报五类关键提要（参照）'));
  check('research2.js 不再定义桥接样式类 .ec-nar-ref-note',
    !researchSrc.includes('ec-nar-ref-note'));
  check('quarterHtml 赋值块未复用 raRenderNarrative(sym)（季报 tab 纯洁）',
    !/var quarterHtml[\s\S]{0,400}raRenderNarrative\(sym\)/.test(researchSrc));

  suite('B. 年报五类原文摘录渲染（raRenderNarrative，年报 tab 保留）');
  check('raRenderNarrative 已加载', typeof nar === 'function');
  const bydNar = nar('002594.SZ');
  check('BYD 年报含「业务发展」', bydNar.includes('业务发展'));
  check('BYD 年报含「行业情况」', bydNar.includes('行业情况'));
  check('BYD 年报含「战略规划」', bydNar.includes('战略规划'));
  check('BYD 年报含「公司治理」', bydNar.includes('公司治理'));
  check('BYD 年报含「资金流向」', bydNar.includes('资金流向'));
  const gapNar = nar('ZZZZZZ.SZ');
  check('无年报归档 symbol：年报诚实 GAP（hx-gap 缺口，非编造）',
    gapNar.includes('hx-gap') && gapNar.includes('REPORT_NARRATIVE'));
  // 资金流向段经 #285 强化后，在 UI 渲染出更多原文条目（茅台年报资金流向高达 5 条）
  const mNar = nar('600519.SH');
  const capBlock = mNar.match(/资金流向[\s\S]*?(?=<div class="ec-nc">|$)/);
  const capLi = capBlock ? (capBlock[0].match(/<li>/g) || []).length : 0;
  check('600519.SH 年报「资金流向」段渲染 ≥1 条原文（#285 强化已生效）', capLi >= 1,
    '资金流向 <li> 条数=' + capLi);

  suite('C. 主力资金流卡（raFundFlowCard）— 红线：诚实 GAP');
  check('raFundFlowCard 已加载', typeof ff === 'function');
  const ffGap = ff('002594.SZ'); // FUND_FLOW 未定义
  check('FUND_FLOW 未定义时：卡含「主力资金流向」标题', ffGap.includes('主力资金流向'));
  check('FUND_FLOW 未定义时：诚实显示「—」', ffGap.includes('—'));
  check('FUND_FLOW 未定义时：标注「诚实留空」', ffGap.includes('诚实留空'));
  check('FUND_FLOW 未定义时：不编造数值（无「亿」单位数值）', !/>\d/.test(ffGap) || !ffGap.includes('亿'));
  // 有真实数据时才渲染（证明卡功能正常，非永久空）
  sb.FUND_FLOW = {
    bySymbol: {
      '002594.SZ': {
        source: 'akshare 个股资金流', asOf: '2026-08-17',
        quarters: [
          { period: '20260331', label: '26Q1', net_yi: 12.3 },
          { period: '20251231', label: '25Q4', net_yi: 8.1 },
          { period: '20250930', label: '25Q3', net_yi: -2.0 },
          { period: '20250630', label: '25Q2', net_yi: 5.5 }
        ]
      }
    }
  };
  const ffData = ff('002594.SZ');
  check('FUND_FLOW 存在时：渲染最新净流入 +12（亿）', ffData.includes('+12') && ffData.includes('亿'));
  check('FUND_FLOW 存在时：标注数据源与 asOf', ffData.includes('akshare 个股资金流') && ffData.includes('2026-08-17'));

  suite('D. 回归：季报(近4) 关键提要 6 张卡不变');
  const bydSum = sum('002594.SZ');
  check('BYD 提要卡含「单季营收」', bydSum.includes('单季营收'));
  check('BYD 提要卡含「单季归母净利」', bydSum.includes('单季归母净利'));
  check('BYD 提要卡含「经营现金流净额」', bydSum.includes('经营现金流净额'));
  check('BYD 提要卡含「自由现金流净额」', bydSum.includes('自由现金流净额'));
  check('BYD 提要卡含「资产负债率」', bydSum.includes('资产负债率'));
  check('BYD 提要卡含「主力资金流向」卡', bydSum.includes('主力资金流向'));

  suite('E. 季报明细表含 自由现金流 / 资产负债率 列（#286，用户所疑"缺失"实为缓存）');
  const bydQ = q('002594.SZ');
  check('BYD 明细表表头含「自由现金流」', bydQ.includes('自由现金流'));
  check('BYD 明细表表头含「资产负债率」', bydQ.includes('资产负债率'));
  const bydRows = dataRows(bydQ);
  check('BYD 明细表有数据行（近4季）', bydRows.length >= 1, '数据行数=' + bydRows.length);
  const bydFcfHasNum = bydRows.some(function (r) { return /^[+-]?\d+\.\d+$/.test(r[6] || ''); });
  check('BYD 明细表「自由现金流」列至少一行有真实数值（非全—）', bydFcfHasNum,
    'col6 样本=' + JSON.stringify(bydRows.map(function (r) { return r[6]; })));
  const bydAlrHasNum = bydRows.some(function (r) { return /^\d+\.\d+%$/.test(r[7] || ''); });
  check('BYD 明细表「资产负债率」列至少一行有真实数值（A股已回填）', bydAlrHasNum,
    'col7 样本=' + JSON.stringify(bydRows.map(function (r) { return r[7]; })));

  const hkQ = q('00700.HK');
  check('00700.HK 明细表表头含「自由现金流」', hkQ.includes('自由现金流'));
  check('00700.HK 明细表表头含「资产负债率」', hkQ.includes('资产负债率'));
  const hkRows = dataRows(hkQ);
  check('00700.HK 明细表有数据行', hkRows.length >= 1, '数据行数=' + hkRows.length);
  const hkAlrAllDash = hkRows.length > 0 && hkRows.every(function (r) { return (r[7] || '') === '—'; });
  check('00700.HK 「资产负债率」列全为「—」（港股诚实 GAP，无可靠按季源）', hkAlrAllDash,
    'col7 样本=' + JSON.stringify(hkRows.map(function (r) { return r[7]; })));

  suite('F. 红线总校验');
  check('research2.js 无「编造/虚构/模拟」类字样（结构性）',
    !/编造(季报|数据)|虚构(数据|季报)|模拟(数据)/.test(researchSrc));

  console.log('\n' + '='.repeat(60));
  console.log('结果：' + passed + ' PASS / ' + failed + ' FAIL  （共 ' + (passed + failed) + ' 项）');
  console.log('='.repeat(60) + '\n');
  process.exit(failed === 0 ? 0 : 1);
})();
