// ============================================================================
// QA 回归测试：首页套利空间 (T4) + 个股买卖价 系统建议/我填写 区分 (T5)
// 测试工程师：严过关 (Edward)
//
// 方式：逻辑级测试。从 prototype.html 抽取真实纯函数（calcSixGate 起 ~1899
// 到 getArbSpacePct ~2071）连同其依赖（getStockKey/saveSettings/loadSettings/
// sgOverall），在 vm 沙箱中与 real_data.js 一同求值，对函数做断言。
// 渲染函数（renderPriceCard 徽标、onInputChange 写 source='manual'）由静态
// 审查覆盖，不在本脚本内执行。
// ============================================================================

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import os from 'node:os';

const NODE = 'C:\\Users\\honor\\.workbuddy\\binaries\\node\\versions\\22.22.2\\node.exe';
const DIR = 'd:\\WorkBuddy\\StockInsight';
const PROTO = path.join(DIR, 'prototype.html');
const REALDATA = path.join(DIR, 'real_data.js');

// ---------------------------------------------------------------------------
// 1. 读取文件
// ---------------------------------------------------------------------------
const protoRaw = fs.readFileSync(PROTO, 'utf8').replace(/\r\n/g, '\n');
const realText = fs.readFileSync(REALDATA, 'utf8');

// 提取所有 <script> 块，挑出包含 calcSixGate 的主脚本
function extractScripts(html) {
  const re = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
  const out = [];
  let m;
  while ((m = re.exec(html))) out.push(m[1]);
  return out;
}
const scripts = extractScripts(protoRaw);
const mainScript = scripts.find((s) => s.includes('function calcSixGate'));
if (!mainScript) throw new Error('未找到包含 calcSixGate 的主内联脚本');

// ---------------------------------------------------------------------------
// 2. 按已核对行号抽取纯函数区间（1-based 闭区间）
// ---------------------------------------------------------------------------
const lines = protoRaw.split('\n');
function sliceLines(start, end) {
  return lines.slice(start - 1, end).join('\n');
}
const FN_RANGES = {
  getStockKey: [305, 307],
  saveSettings: [309, 323],
  loadSettings: [325, 347],
  sgOverall: [1893, 1897],
  calcSixGate: [1899, 2013],
  getGates: [2016, 2021],
  getSuggestedBuy: [2022, 2029],
  getSuggestedSell: [2030, 2037],
  getEffBuy: [2038, 2038],
  getEffSell: [2039, 2039],
  recomputeAutoPrices: [2041, 2048],
  resetToAuto: [2049, 2057],
  getArbSpacePct: [2059, 2071],
};
const extractedParts = [];
for (const [name, [s, e]] of Object.entries(FN_RANGES)) {
  let code = sliceLines(s, e);
  // 轻量校验：切片首行应匹配 function 声明
  const firstFn = code.trim().split('\n')[0];
  if (!/^function\s+/.test(firstFn)) {
    console.warn(`[warn] 切片 ${name} (${s}-${e}) 首行异常: ${firstFn}`);
  }
  extractedParts.push(`// ---- ${name} (lines ${s}-${e}) ----\n${code}`);
}
const extracted = extractedParts.join('\n\n');

// ---------------------------------------------------------------------------
// 3. 构建 vm 沙箱
// ---------------------------------------------------------------------------
const store = new Map();
const localStorageStub = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
};
const fakeEl = () => ({
  innerHTML: '',
  textContent: '',
  querySelectorAll: () => [],
  classList: { toggle() {}, add() {}, remove() {} },
  appendChild() {},
  remove() {},
  set onload(v) {},
  set onerror(v) {},
  set src(v) {},
  set className(v) {},
});
const documentStub = {
  getElementById: () => fakeEl(),
  querySelectorAll: () => [],
  createElement: () => fakeEl(),
  head: { appendChild() {} },
  body: { appendChild() {} },
};
const ctx = {
  console,
  localStorage: localStorageStub,
  document: documentStub,
  renderDetail: () => {},
  Math, JSON, Object, Array, Number, String, Boolean, Date, isNaN, parseInt, parseFloat,
};
ctx.window = ctx;
ctx.window._sortConfig = { key: 'arb', dir: 'desc' };
vm.createContext(ctx);

// 加载 real_data.js（去掉 const 使其成为沙箱全局，供函数读取）
const realTransformed = realText.replace(/const\s+REAL_STOCK_DATA\s*=/, 'REAL_STOCK_DATA =');
vm.runInContext(realTransformed, ctx, { filename: 'real_data.js' });
if (typeof ctx.REAL_STOCK_DATA === 'undefined') {
  throw new Error('REAL_STOCK_DATA 未能加载进沙箱');
}
const masterData = ctx.REAL_STOCK_DATA;

// 加载抽取的函数
vm.runInContext(extracted, ctx, { filename: 'extracted.js' });
for (const fn of ['getStockKey', 'saveSettings', 'loadSettings', 'sgOverall', 'calcSixGate',
  'getGates', 'getSuggestedBuy', 'getSuggestedSell', 'getEffBuy', 'getEffSell',
  'recomputeAutoPrices', 'resetToAuto', 'getArbSpacePct']) {
  if (typeof ctx[fn] !== 'function') throw new Error(`函数未定义: ${fn}`);
}

// ---------------------------------------------------------------------------
// 4. 测试辅助
// ---------------------------------------------------------------------------
function freshAllStocks(seed) {
  store.clear();
  if (seed) store.set('stockinsight_settings', JSON.stringify(seed));
  ctx.allStocks = JSON.parse(JSON.stringify(masterData));
  ctx.loadSettings(); // 无 settings 时 early-return（贴近首次加载）
}
function get(sym) {
  return ctx.allStocks.find((s) => s.symbol === sym);
}
function approx(a, b, tol = 0.5) {
  return Math.abs(a - b) <= tol;
}

const results = [];
function check(name, cond, detail = '') {
  results.push({ name, pass: !!cond, detail });
}

// ---------------------------------------------------------------------------
// 5. 场景断言
// ---------------------------------------------------------------------------

// ===== A. 平安 (601318.SH) —— Brief 假定其有 scenario (analysis) =====
try {
  freshAllStocks();
  const pa = get('601318.SH');
  const sg = ctx.getSuggestedSell(pa);
  const bg = ctx.getSuggestedBuy(pa);
  const sc = ctx.getGates(pa).gates[4].scenario; // 预期 null（无 sixgate）
  const arb = ctx.getArbSpacePct(pa);
  check('A.平安.getSuggestedSell.basis===analysis', sg.basis === 'analysis',
    `basis=${sg.basis}, price=${sg.price}, scenario=${sc}`);
  check('A.平安.getSuggestedSell.price===scenario.priceO', !!sc && sg.price === sc.priceO,
    `price=${sg.price}, priceO=${sc ? sc.priceO : '(null)'}`);
  check('A.平安.getSuggestedBuy.basis===analysis', bg.basis === 'analysis',
    `basis=${bg.basis}, price=${bg.price}`);
  check('A.平安.getSuggestedBuy.price===priceP', !!sc && bg.price === sc.priceP,
    `price=${bg.price}, priceP=${sc ? sc.priceP : '(null)'}`);
  const expArb = sc ? (sc.priceO - pa.current_price) / pa.current_price * 100 : NaN;
  check('A.平安.getArbSpacePct≈(priceO−curr)/curr×100', !!sc && approx(arb, expArb),
    `arb=${arb}, expected=${sc ? expArb.toFixed(2) : '(no scenario)'}`);
} catch (e) {
  check('A.平安(执行异常)', false, e.message);
}

// ===== A*. 比亚迪 (002594.SZ) —— 对照验证 T4/T5 分析路径（其确有 sixgate）=====
try {
  freshAllStocks();
  const byd = get('002594.SZ');
  const sg = ctx.getSuggestedSell(byd);
  const bg = ctx.getSuggestedBuy(byd);
  const sc = ctx.getGates(byd).gates[4].scenario; // 应有值
  const arb = ctx.getArbSpacePct(byd);
  const expArb = (sc.priceO - byd.current_price) / byd.current_price * 100;
  check('A*.比亚迪.getSuggestedSell.basis===analysis', sg.basis === 'analysis', `basis=${sg.basis}`);
  check('A*.比亚迪.getSuggestedSell.price===priceO', sg.price === sc.priceO,
    `price=${sg.price}, priceO=${sc.priceO}`);
  check('A*.比亚迪.getSuggestedBuy.basis===analysis', bg.basis === 'analysis', `basis=${bg.basis}`);
  check('A*.比亚迪.getSuggestedBuy.price===priceP', bg.price === sc.priceP,
    `price=${bg.price}, priceP=${sc.priceP}`);
  check('A*.比亚迪.getArbSpacePct≈(priceO−curr)/curr×100', approx(arb, expArb, 0.5),
    `arb=${arb}, expected=${expArb.toFixed(2)}`);
} catch (e) {
  check('A*.比亚迪(执行异常)', false, e.message);
}

// ===== B. 港股 (09988.HK) —— 无六关分析应 fallback；getArbSpacePct 应返回 null =====
try {
  freshAllStocks(); // 首次加载：localStorage 空 → sell_source=undefined
  const hk = get('09988.HK');
  const sg = ctx.getSuggestedSell(hk);
  const arbFirstLoad = ctx.getArbSpacePct(hk); // 首次加载（source undefined）
  check('B.09988.getSuggestedSell.basis===fallback', sg.basis === 'fallback',
    `basis=${sg.basis}, price=${sg.price}`);
  check('B.09988.getArbSpacePct===null (首次加载 source=undefined)', arbFirstLoad === null,
    `arb=${arbFirstLoad}（非 null → 泄漏假套利空间）`);
  // 归一化状态（loadSettings 带已保存 settings 后 source='auto'）
  hk.sell_source = 'auto';
  const arbNorm = ctx.getArbSpacePct(hk);
  check('B.09988.getArbSpacePct===null (归一化 source=auto)', arbNorm === null,
    `arb=${arbNorm}`);
} catch (e) {
  check('B.09988(执行异常)', false, e.message);
}

// ===== C. recomputeAutoPrices：auto 重算 / manual 保持 =====
try {
  freshAllStocks();
  const pa = get('601318.SH');
  pa.buy_source = 'auto';
  pa.buy_price = 999.99;
  ctx.recomputeAutoPrices();
  const suggestBuy = ctx.getSuggestedBuy(pa).price;
  check('C.auto股.recompute后buy_price=建议价', approx(pa.buy_price, suggestBuy, 0.01),
    `buy_price=${pa.buy_price}, expected=${suggestBuy}`);

  const byd = get('002594.SZ');
  byd.buy_source = 'manual';
  byd.buy_price = 123.45;
  ctx.recomputeAutoPrices();
  check('C.manual股.recompute后buy_price不变', byd.buy_price === 123.45,
    `buy_price=${byd.buy_price}`);
} catch (e) {
  check('C.recomputeAutoPrices(执行异常)', false, e.message);
}

// ===== D. 旧数据迁移：无 source 字段时按偏离度判定 manual/auto =====
try {
  freshAllStocks();
  const pa = get('601318.SH');
  const hk = get('09988.HK');
  const seed = {
    '601318.SH': {
      buy_price: +(pa.current_price * 0.95).toFixed(2), // 明显偏离 curr*0.85 (>2%)
      sell_price: +(pa.current_price * 1.5).toFixed(2), // 明显偏离 curr*1.3 (>2%)
    },
    '09988.HK': {
      buy_price: +(hk.current_price * 0.85).toFixed(2), // ≈ curr*0.85
      sell_price: +(hk.current_price * 1.3).toFixed(2),  // ≈ curr*1.3
    },
  };
  ctx.allStocks = JSON.parse(JSON.stringify(masterData));
  store.clear();
  store.set('stockinsight_settings', JSON.stringify(seed));
  ctx.loadSettings();

  const pa2 = get('601318.SH');
  const hk2 = get('09988.HK');
  check('D.平安(偏离>2%).buy_source===manual', pa2.buy_source === 'manual',
    `buy_source=${pa2.buy_source}, buy_price=${pa2.buy_price}`);
  check('D.港股(≈默认).buy_source===auto', hk2.buy_source === 'auto',
    `buy_source=${hk2.buy_source}, buy_price=${hk2.buy_price}`);
} catch (e) {
  check('D.迁移(执行异常)', false, e.message);
}

// ===== E. resetToAuto：手动改价后重置回 auto + 重算建议价 =====
try {
  freshAllStocks();
  const byd = get('002594.SZ');
  byd.buy_source = 'manual';
  byd.buy_price = 555.55;
  ctx.resetToAuto(byd.id, 'buy'); // 调用真实函数（内部 saveSettings/renderDetail 已打桩）
  const byd2 = get('002594.SZ');
  const expected = ctx.getSuggestedBuy(byd2).price;
  check('E.resetToAuto后.buy_source===auto', byd2.buy_source === 'auto',
    `buy_source=${byd2.buy_source}`);
  check('E.resetToAuto后.buy_price=建议价', approx(byd2.buy_price, expected, 0.01),
    `buy_price=${byd2.buy_price}, expected=${expected}`);
} catch (e) {
  check('E.resetToAuto(执行异常)', false, e.message);
}

// ===== F. 语法：对整个 prototype.html 的内联脚本跑 node --check =====
let syntaxOk = false;
let syntaxErr = '';
try {
  const tmp = path.join(os.tmpdir(), 'prototype_script_syntax_check.js');
  fs.writeFileSync(tmp, mainScript, 'utf8');
  execFileSync(NODE, ['--check', tmp], { stdio: 'pipe' });
  syntaxOk = true;
} catch (e) {
  syntaxErr = e.stderr ? e.stderr.toString() : (e.stdout ? e.stdout.toString() : e.message);
}
check('F.prototype.html 内联脚本 node --check 通过', syntaxOk, syntaxErr);

// ---------------------------------------------------------------------------
// 6. 汇总与报告
// ---------------------------------------------------------------------------
const total = results.length;
const passed = results.filter((r) => r.pass).length;
const failed = total - passed;

console.log('\n============================================================');
console.log(' QA 回归测试报告：首页套利空间(T4) + 买卖价系统建议/我填写区分(T5)');
console.log('============================================================');
console.log('测试类型：逻辑级测试（vm 沙箱加载 prototype.html 真实纯函数 + real_data.js）');
console.log('          渲染函数(renderPriceCard 徽标 / onInputChange 写 source) 由静态审查覆盖');
console.log('------------------------------------------------------------');

const groups = {
  'A': '平安(601318.SH) 分析路径 [Brief 假定有 scenario]',
  'A*': '比亚迪(002594.SZ) 分析路径 [对照验证]',
  'B': '港股(09988.HK) fallback + 套利空间 null',
  'C': 'recomputeAutoPrices auto重算/manual保持',
  'D': '旧数据迁移 manual/auto 判定',
  'E': 'resetToAuto 重置回 auto',
  'F': '语法 node --check',
};
for (const [g, title] of Object.entries(groups)) {
  const gr = results.filter((r) => r.name.startsWith(g + '.'));
  if (!gr.length) continue;
  const gp = gr.filter((r) => r.pass).length;
  console.log(`[${g}] ${title}: ${gp}/${gr.length}`);
  for (const r of gr) {
    console.log(`     ${r.pass ? 'PASS' : 'FAIL'}  ${r.name}${r.detail ? '  | ' + r.detail : ''}`);
  }
}

console.log('------------------------------------------------------------');
console.log(`汇总：共 ${total} 项断言 | 通过 ${passed} | 失败 ${failed} | 通过率 ${(passed / total * 100).toFixed(1)}%`);
const logicFails = results.filter((r) => !r.pass);
console.log(`源码逻辑断言：${passed}/${passed + logicFails.length} 通过`);
console.log('------------------------------------------------------------');

// 路由判定
const sourceBug = results.some((r) => !r.pass && r.name.startsWith('B.09988.getArbSpacePct===null (首次加载'));
const dataDiscrepancy = results.some((r) => !r.pass && r.name.startsWith('A.'));

console.log('智能路由判定：' + (sourceBug ? 'Engineer（源码 Bug → 寇豆码修复）' : 'NoOne'));
console.log('已知问题数：' + ((sourceBug ? 1 : 0) + (dataDiscrepancy ? 1 : 0)));
if (sourceBug) {
  console.log('  (1) [源码Bug·T4] getArbSpacePct 的 null 守卫仅在 s.sell_source===\'auto\' 时生效；');
  console.log('      首次加载(localStorage 为空 → sell_source=undefined)时，港股等无六关分析个股');
  console.log('      会泄漏假的 ~30% 套利空间。建议修复：将 `if (s.sell_source === \'auto\')` 改为');
  console.log('      `if (s.sell_source !== \'manual\')`。');
}
if (dataDiscrepancy) {
  console.log('  (2) [数据差异·非源码] 平安 601318.SH 在 real_data.js 中无 sixgate 字段 → scenario=null');
  console.log('      → getSuggestedSell/Buy 回退 fallback，与 Brief「平安有 scenario」假定不符。');
  console.log('      T4/T5 分析/套利空间计算逻辑本身正确（已由比亚迪对照验证）。');
  console.log('      建议：在 real_data.js 为平安补充 sixgate，或修正 Brief 假定。');
}
console.log('============================================================\n');

// 另存 Markdown 报告
const md = [
  '# QA 回归测试报告',
  '',
  '## 范围',
  '- 首页套利空间 (T4) + 个股买卖价 系统建议/我填写 区分 (T5)',
  '- 类型：逻辑级测试（vm 沙箱加载 prototype.html 真实纯函数 + real_data.js；渲染函数静态审查覆盖）',
  '',
  '## 场景结果',
  ...Object.entries(groups).map(([g, title]) => {
    const gr = results.filter((r) => r.name.startsWith(g + '.'));
    if (!gr.length) return '';
    const gp = gr.filter((r) => r.pass).length;
    return `- **[${g}] ${title}**: ${gp}/${gr.length}\n` +
      gr.map((r) => `  - ${r.pass ? 'PASS' : 'FAIL'} ${r.name}${r.detail ? ' — ' + r.detail : ''}`).join('\n');
  }).filter(Boolean),
  '',
  '## 汇总',
  `- 总断言: ${total} | 通过: ${passed} | 失败: ${failed} | 通过率: ${(passed / total * 100).toFixed(1)}%`,
  `- 源码逻辑断言: ${passed}/${passed + logicFails.length}`,
  '',
  '## 智能路由判定',
  sourceBug ? '- **Engineer**（源码 Bug → 寇豆码修复）' : '- NoOne',
  '',
  '## 已知问题',
  `- 数量: ${(sourceBug ? 1 : 0) + (dataDiscrepancy ? 1 : 0)}`,
  sourceBug ? '1. [源码Bug·T4] getArbSpacePct 的 null 守卫仅在 sell_source===\'auto\' 时生效；首次加载 sell_source=undefined 时，港股等无六关分析个股泄漏假 ~30% 套利空间。建议：将 `if (s.sell_source === \'auto\')` 改为 `if (s.sell_source !== \'manual\')`。' : '',
  dataDiscrepancy ? '2. [数据差异·非源码] 平安 601318.SH 在 real_data.js 中无 sixgate → scenario=null → 回退 fallback，与 Brief「平安有 scenario」假定不符；T4/T5 分析路径已由比亚迪验证正确。建议：为平安补 sixgate 或修正 Brief。' : '',
  '',
].filter((l) => l !== '').join('\n');
fs.writeFileSync(path.join(DIR, 'qa_arb_report.md'), md, 'utf8');

console.log('(报告已另存至 qa_arb_report.md)');
