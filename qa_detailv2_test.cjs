'use strict';
/*
 * qa_detailv2_test.cjs
 * 逻辑级 + 语法级回归测试：验证 StockInsight prototype.html 的 4 项增量改动。
 * 运行: node qa_detailv2_test.cjs
 * 说明: 用托管 node 加载真实 real_data.js + 内联 <script>，提供 DOM/localStorage/window 桩，
 *       在 vm 沙箱中执行，抽取纯逻辑函数做断言（渲染函数由静态审查 + 桩调用覆盖）。
 */
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const { execFileSync } = require('child_process');

const NODE = 'C:\\Users\\honor\\.workbuddy\\binaries\\node\\versions\\22.22.2\\node.exe';
const DIR = 'd:\\WorkBuddy\\StockInsight';
const HTML_PATH = path.join(DIR, 'prototype.html');
const DATA_PATH = path.join(DIR, 'real_data.js');
const CHECK_TMP = path.join(DIR, 'qa_detailv2_script_check.cjs');

// ===================== 桩 (stubs) =====================
function makeEl(id) {
  return {
    id: id || '',
    innerHTML: '',
    textContent: '',
    value: '',
    className: '',
    style: {},
    classList: {
      _s: new Set(),
      add(c) { this._s.add(c); },
      remove(c) { this._s.delete(c); },
      toggle(c, f) {
        if (f === undefined) { this._s.has(c) ? this._s.delete(c) : this._s.add(c); }
        else { f ? this._s.add(c) : this._s.delete(c); }
      },
      contains(c) { return this._s.has(c); }
    },
    querySelectorAll() { return []; },
    querySelector() { return null; },
    appendChild() { return null; },
    removeChild() {},
    remove() {},
    addEventListener() {},
    setAttribute() {},
    getAttribute() { return null; },
    getContext() { return null; }
  };
}
const elCache = {};
const documentStub = {
  getElementById(id) { if (!elCache[id]) elCache[id] = makeEl(id); return elCache[id]; },
  createElement() { return makeEl(); },
  querySelector() { return null; },
  querySelectorAll() { return []; },
  addEventListener() {},
  body: makeEl('body')
};
const lsMap = new Map();
const localStorageStub = {
  getItem(k) { return lsMap.has(k) ? lsMap.get(k) : null; },
  setItem(k, v) { lsMap.set(k, String(v)); },
  removeItem(k) { lsMap.delete(k); },
  clear() { lsMap.clear(); }
};

// ===================== 构建沙箱 =====================
const sandbox = {
  document: documentStub,
  localStorage: localStorageStub,
  console: console,
  setTimeout: function () { return 0; },   // no-op：避免异步副作用（如 SOTP 画图）
  clearTimeout: function () {},
  // fetch 是浏览器全局；onInputChange 链路中的后端 API 调用依赖它。桩返回一个已 resolve 的响应。
  fetch: function () {
    return Promise.resolve({
      ok: true, status: 200,
      json: function () { return Promise.resolve({}); },
      text: function () { return Promise.resolve(''); }
    });
  },
  _sortConfig: { field: 'buydev', asc: true }
};
const context = vm.createContext(sandbox);
sandbox.window = sandbox; // window 指向全局，使 window._sortConfig 可用

// ===================== 读取并抽取脚本 =====================
const html = fs.readFileSync(HTML_PATH, 'utf8');
const dataJs = fs.readFileSync(DATA_PATH, 'utf8');

const inlineMatch = html.match(/<script>([\s\S]*?)<\/script>/);
if (!inlineMatch) {
  console.error('FATAL: 未能从 prototype.html 抽取内联 <script>');
  process.exit(2);
}
let mainScript = inlineMatch[1];

// 移除脚本末尾的自动 init(); 调用（改为由测试显式调用，便于捕获错误）
mainScript = mainScript.replace(/init\(\);\s*$/, '');

// 暴露对 let 状态(homeView/allStocks)与 init 的访问（闭包，共享同一词法作用域）
const EPILOGUE = [
  ';globalThis.__api = {',
  '  getHomeView: function(){ return homeView; },',
  '  getStocks: function(){ return allStocks; },',
  '  getStockBySymbol: function(sym){ return allStocks.find(function(x){ return x.symbol === sym; }); },',
  '  runInit: function(){ try { init(); } catch(e){ globalThis.__initErr = (e && e.message) || String(e); } }',
  '};'
].join('\n');

const combined = dataJs + '\n;\n' + mainScript + '\n;\n' + EPILOGUE;

let runErr = null;
try {
  vm.runInContext(combined, context, { filename: 'stockinsight_combined.js' });
} catch (e) {
  runErr = e;
}

// ===================== 断言基础设施 =====================
const results = [];
function record(scenario, sub, pass, detail) {
  results.push({ scenario, sub, pass: !!pass, detail: detail || '' });
}
function scenarioPass(name) {
  return results.filter(r => r.scenario === name && !r.pass).length === 0;
}

// 基础可用性检查
const api = context.__api;
const ready = !!api && typeof context.showHomeOverview === 'function'
  && typeof context.renderPriceCard === 'function'
  && typeof context.renderSixGateOverview === 'function'
  && typeof context.getSuggestedBuy === 'function'
  && typeof context.getSuggestedSell === 'function'
  && typeof context.onInputChange === 'function'
  && typeof context.renderStockList === 'function';

if (!ready) {
  console.error('FATAL: 沙箱未正确暴露函数定义。runErr=' + (runErr ? (runErr.message || runErr) : 'none'));
  process.exit(2);
}

// 显式初始化（填充 allStocks）
try { api.runInit(); } catch (e) { /* runInit 内部已捕获 */ }
const initErr = context.__initErr || (runErr ? (runErr.message || String(runErr)) : null);
const allStocks = api.getStocks() || [];

// helper：构造/查找测试标的
function findStock(sym) { return api.getStockBySymbol(sym); }

// ===================== 场景 A：首页入口 =====================
try {
  // A1: showHomeOverview 设置 homeView='overview' 且触发 renderSixGateOverview('homeOverviewBox') 写入标题
  const hov = documentStub.getElementById('homeOverviewBox');
  hov.innerHTML = '';
  context.showHomeOverview();
  const homeAfter = api.getHomeView();
  const hovHtml = documentStub.getElementById('homeOverviewBox').innerHTML;
  const a1 = homeAfter === 'overview'
    && hovHtml.length > 0
    && hovHtml.indexOf('巴菲特六关 · 跨公司总览') !== -1;
  record('A', 'A1 showHomeOverview→homeView=overview 且 homeOverviewBox 写入标题', a1,
    'homeView=' + JSON.stringify(homeAfter) + ', 标题命中=' + (hovHtml.indexOf('巴菲特六关 · 跨公司总览') !== -1));

  // A2: renderSixGateOverview('homeOverviewBox') 接受 targetId 不报错，桩元素写入标题
  const el2 = documentStub.getElementById('homeOverviewBox2');
  el2.innerHTML = '';
  context.renderSixGateOverview('homeOverviewBox2');
  const a2 = documentStub.getElementById('homeOverviewBox2').innerHTML.indexOf('巴菲特六关 · 跨公司总览') !== -1;
  record('A', 'A2 renderSixGateOverview(targetId) 接受参数并能写入标题', a2,
    '命中标题=' + a2);

  // A3: renderStockList 模板含「跨公司六关总览」按钮
  const mainEl = documentStub.getElementById('mainContent');
  mainEl.innerHTML = '';
  context.renderStockList();
  const a3 = mainEl.innerHTML.indexOf('跨公司六关总览') !== -1;
  record('A', 'A3 renderStockList 含「跨公司六关总览」入口按钮', a3,
    '按钮文本命中=' + a3);
} catch (e) {
  record('A', 'A1/A2/A3 执行异常', false, 'EXCEPTION: ' + (e.message || e));
}

// ===================== 场景 B：详情页 sg-toggle 已删除（静态审查） =====================
try {
  const noSgToggleId = !/id="sgToggle"/.test(html);          // 无 HTML 属性 id="sgToggle"
  const noOverviewCall = !/setSgView\(['"]overview['"]\)/.test(html); // 无 setSgView('overview') 调用
  const setSgViewOnlyDefined = (html.match(/function\s+setSgView\s*\(/g) || []).length === 1
    && (html.match(/setSgView\s*\(/g) || []).length === 1;   // setSgView 仅定义、无任何调用
  const b1 = noSgToggleId;
  const b2 = noOverviewCall && setSgViewOnlyDefined;
  record('B', 'B1 文件中已无 id="sgToggle"', b1, 'no id="sgToggle"=' + b1);
  record('B', 'B2 detail 模板无 setSgView(\'overview\') 调用（且 setSgView 仅定义无调用）', b2,
    '无 overview 调用=' + noOverviewCall + ', setSgView仅定义=' + setSgViewOnlyDefined);
} catch (e) {
  record('B', 'B1/B2 执行异常', false, 'EXCEPTION: ' + (e.message || e));
}

// ===================== 场景 C/D/E：手动展示 + 徽标 + 港股降级 =====================
const pa = findStock('601318.SH');          // 平安 A股，is_financial:true 有 scenario
const hk = findStock('09988.HK');           // 港股，sixgate=null

// ---- C: 手动展示建议买入/卖出价 + 套利空间 ----
try {
  if (!pa) {
    record('C', 'C 前置：未取得平安 601318.SH', false, 'getStockBySymbol 返回空');
  } else {
    // C1 buy manual
    pa.buy_source = 'manual';
    const buyCard = context.renderPriceCard(pa, 'buy');
    const sugB = context.getSuggestedBuy(pa);
    const expSugText = pa.currency + sugB.price.toFixed(2);
    const c1 = buyCard.indexOf('建议买入价') !== -1 && buyCard.indexOf(expSugText) !== -1;
    record('C', 'C1 平安 buy=manual 卡片含「建议买入价」+ sugText(' + expSugText + ')', c1,
      'basis=' + sugB.basis + ', sugText匹配=' + (buyCard.indexOf(expSugText) !== -1));

    // C2 sell manual（含套利空间，应为非 '—' 的 analysis 百分比）
    pa.sell_source = 'manual';
    const sellCard = context.renderPriceCard(pa, 'sell');
    const sugS = context.getSuggestedSell(pa);
    let expSugArb;
    if (sugS.basis === 'fallback' || !(pa.current_price > 0)) expSugArb = '—';
    else {
      const pct = (sugS.price - pa.current_price) / pa.current_price * 100;
      expSugArb = (pct >= 0 ? '+' : '') + pct.toFixed(1) + '%';
    }
    const c2 = sellCard.indexOf('建议卖出价') !== -1
      && sellCard.indexOf('套利空间 <b>' + expSugArb + '</b>') !== -1
      && expSugArb !== '—'
      && sugS.basis === 'analysis';
    record('C', 'C2 平安 sell=manual 卡片含「建议卖出价」+ 非「—」套利空间(' + expSugArb + ')', c2,
      'basis=' + sugS.basis + ', 套利空间命中=' + (sellCard.indexOf('套利空间 <b>' + expSugArb + '</b>') !== -1));
  }
} catch (e) {
  record('C', 'C 执行异常', false, 'EXCEPTION: ' + (e.message || e));
}

// ---- D: 来源徽标切换 ----
try {
  if (!pa) {
    record('D', 'D 前置：未取得平安 601318.SH', false, 'getStockBySymbol 返回空');
  } else {
    // D1 manual → 我填写的
    pa.buy_source = 'manual';
    const d1card = context.renderPriceCard(pa, 'buy');
    const d1 = d1card.indexOf('我填写的') !== -1 && d1card.indexOf('系统建议') === -1;
    record('D', 'D1 buy=manual → 徽标「我填写的」', d1,
      '我填写的=' + (d1card.indexOf('我填写的') !== -1) + ', 系统建议=' + (d1card.indexOf('系统建议') !== -1));

    // D2 auto → 系统建议
    pa.buy_source = 'auto';
    const d2card = context.renderPriceCard(pa, 'buy');
    const d2 = d2card.indexOf('系统建议') !== -1 && d2card.indexOf('我填写的') === -1;
    record('D', 'D2 buy=auto → 徽标「系统建议」', d2,
      '系统建议=' + (d2card.indexOf('系统建议') !== -1) + ', 我填写的=' + (d2card.indexOf('我填写的') !== -1));

    // D3 onInputChange 改值置 manual 后 priceGrid 重渲染不抛错，且 buy_source 变 manual（#4 修复路径）
    const s = pa;
    const val = (s.current_price > 0 ? (s.current_price * 0.9).toFixed(2) : '10');
    const pgBefore = documentStub.getElementById('priceGrid');
    pgBefore.innerHTML = '';
    let threw = false, d3err = '';
    try { context.onInputChange(s.id, 'buy', 'direct', val); }
    catch (e) { threw = true; d3err = e.message || String(e); }
    const pgAfter = documentStub.getElementById('priceGrid');
    const d3 = !threw && s.buy_source === 'manual' && pgAfter.innerHTML.length > 0;
    record('D', 'D3 onInputChange 改值置 manual 后 priceGrid 重渲染不抛错且 buy_source=manual', d3,
      '抛错=' + threw + (threw ? (' (' + d3err + ')') : '') + ', buy_source=' + s.buy_source + ', priceGrid已写=' + (pgAfter.innerHTML.length > 0));
  }
} catch (e) {
  record('D', 'D 执行异常', false, 'EXCEPTION: ' + (e.message || e));
}

// ---- E: 港股 sugArb 降级为 '—'（不泄漏假数） ----
try {
  if (!hk) {
    record('E', 'E 前置：未取得港股 09988.HK', false, 'getStockBySymbol 返回空');
  } else {
    hk.sell_source = 'manual';
    const hkCard = context.renderPriceCard(hk, 'sell');
    const hkSug = context.getSuggestedSell(hk);
    const e1 = hkSug.basis === 'fallback' && hkCard.indexOf('套利空间 <b>—</b>') !== -1;
    record('E', 'E1 09988.HK sell=manual 套利空间=' + hkSug.basis + '→「—」(不泄漏假数)', e1,
      'basis=' + hkSug.basis + ', 命中「套利空间 <b>—</b>」=' + (hkCard.indexOf('套利空间 <b>—</b>') !== -1) + ', sixgate=' + JSON.stringify(hk.sixgate));
  }
} catch (e) {
  record('E', 'E 执行异常', false, 'EXCEPTION: ' + (e.message || e));
}

// ===================== 场景 F：整段 <script> 语法检查 =====================
try {
  fs.writeFileSync(CHECK_TMP, mainScript, 'utf8');
  let fPass = true, fErr = '';
  try {
    execFileSync(NODE, ['--check', CHECK_TMP], { stdio: 'pipe' });
  } catch (e) {
    fPass = false;
    fErr = e.stderr ? e.stderr.toString() : (e.stdout ? e.stdout.toString() : e.message);
  }
  record('F', 'F 整段内联 <script> node --check 语法通过', fPass, fPass ? 'OK' : fErr.trim());
} catch (e) {
  record('F', 'F 执行异常', false, 'EXCEPTION: ' + (e.message || e));
}

// ===================== 汇总 & 路由判定 =====================
const scenarios = ['A', 'B', 'C', 'D', 'E', 'F'];
let totalSub = results.length, passSub = 0, failSubs = [];
results.forEach(r => { if (r.pass) passSub++; else failSubs.push(r.scenario + '/' + r.sub); });

const scenStatus = {};
scenarios.forEach(s => {
  const subs = results.filter(r => r.scenario === s);
  const ok = subs.length > 0 && subs.every(r => r.pass);
  scenStatus[s] = { pass: ok, subCount: subs.length };
});
let passScen = 0, failScen = [];
scenarios.forEach(s => { if (scenStatus[s].pass) passScen++; else failScen.push(s); });

const allPass = failScen.length === 0;
// 智能路由判定：本测试仅验证源码行为；失败即视为源码 Bug → 反馈工程师。
// （若失败由桩/测试脚本自身引起，应在交付前于本文件内自修；此处假设脚本已自洽。）
const routing = allPass ? 'NoOne' : 'Engineer(寇豆码)';

// ===================== 报告 =====================
function line(s) { return s; }
const out = [];
out.push('================ StockInsight detailv2 回归测试报告 ================');
out.push('测试脚本 : qa_detailv2_test.cjs');
out.push('Node      : ' + (() => { try { return require('child_process').execFileSync(NODE, ['--version'], { stdio: 'pipe' }).toString().trim(); } catch (e) { return NODE; } })());
out.push('数据条数  : allStocks = ' + allStocks.length + (initErr ? '  (init 提示: ' + initErr + ')' : '  (init 正常)'));
out.push('');
const names = { A: '首页「跨公司六关总览」入口', B: '详情页 sg-toggle 已删除', C: '手动展示建议买入/卖出价+套利空间', D: '来源徽标切换(#4修复)', E: '港股 sugArb 降级为「—」', F: '整段 <script> 语法' };
scenarios.forEach(s => {
  const st = scenStatus[s];
  out.push('[场景 ' + s + '] ' + names[s] + '  ' + (st.pass ? 'PASS' : 'FAIL') + '  (' + st.subCount + ' 子项)');
  results.filter(r => r.scenario === s).forEach(r => {
    out.push('    - ' + (r.pass ? 'PASS' : 'FAIL') + ' ' + r.sub + (r.detail ? '  | ' + r.detail : ''));
  });
});
out.push('');
out.push('------------------------------------------------------------------');
out.push('场景汇总 : ' + passScen + '/' + scenarios.length + ' 场景 PASS (子项 ' + passSub + '/' + totalSub + ')');
out.push('通过率   : ' + Math.round(passScen / scenarios.length * 100) + '%');
out.push('智能路由 : ' + routing);
out.push('已知问题 : ' + (allPass ? 0 : failScen.length) + (allPass ? '' : (' (' + failScen.join(',') + ')')));
if (!allPass) {
  out.push('');
  out.push('>>> 失败项需工程师(寇豆码)修复:');
  failSubs.forEach(f => out.push('    * ' + f));
}
out.push('==================================================================');

const report = out.join('\n');
console.log(report);

// 清理临时语法检查文件
try { fs.unlinkSync(CHECK_TMP); } catch (e) {}

process.exit(allPass ? 0 : 1);
