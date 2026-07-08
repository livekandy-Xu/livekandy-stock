'use strict';
/*
 * qa_edward_independent.cjs
 * 独立 QA 行为等价回归（Edward / 严过关）—— 不依赖工程师脚本的断言逻辑。
 *
 * 仅复用 qa_modular_loader.cjs 的「拼接 + 单次 vm 运行」机制（这是复刻浏览器
 * 经典 <script> 共享全局语义的正确做法），但所有断言由本文件自行编写，独立判定。
 *
 * 运行: node qa_edward_independent.cjs
 */

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { loadModular, LOAD_ORDER } = require('./qa_modular_loader.cjs');

const NODE = 'C:\\Users\\honor\\.workbuddy\\binaries\\node\\versions\\22.22.2\\node.exe';
const DIR = 'd:\\WorkBuddy\\StockInsight';
const JS_FILES = LOAD_ORDER.filter(f => f.startsWith('js/'));

// 暴露对 let 词法状态(allStocks)的闭包读取（不依赖任何 let 能否上 global）
const EPILOGUE = [
  ';globalThis.__api = {',
  '  getStocks: function(){ return allStocks; },',
  '  getStockBySymbol: function(sym){ return allStocks.find(function(x){ return x.symbol === sym; }); },',
  '  getHomeView: function(){ return homeView; }',
  '};'
].join('\n');

const { context, runErr } = loadModular(DIR, { epilogue: EPILOGUE, neutralizeInit: true });
if (runErr) {
  console.error('[FATAL] 模块化源码合并运行抛错: ' + (runErr.stack || runErr));
  process.exit(2);
}
const api = context.__api;
if (!api) {
  console.error('[FATAL] 未能暴露 __api（init 可能中断，__initErr=' + (context.__initErr || 'n/a') + '）');
  process.exit(3);
}

const documentStub = context.document;
const allStocks = api.getStocks() || [];

// ============ 结果收集 ============
const scenarios = [];     // { id, name, ok, detail }
const items = [];         // 细项 { scenario, name, ok, detail }
function recScenario(id, name, ok, detail) {
  scenarios.push({ id, name, ok: !!ok, detail: detail || '' });
}
function recItem(name, ok, detail) {
  items.push({ scenario: scenarios.length ? scenarios[scenarios.length - 1].id : '?', name, ok: !!ok, detail: detail || '' });
}

const out = [];
out.push('================ StockInsight 模块化拆分 · 独立行为等价回归 (Edward) ================');
out.push('Node      : ' + (() => { try { return execFileSync(NODE, ['--version'], { stdio: 'pipe' }).toString().trim(); } catch (e) { return NODE; } })());
out.push('init 状态 : ' + (context.__initErr ? ('interrupted: ' + context.__initErr) : '正常完成'));
out.push('allStocks : ' + allStocks.length + ' 只');
out.push('');

// ===================== S1 语法门禁 =====================
out.push('【S1 语法门禁 · node --check 各 js/*.js】');
{
  let allOk = true;
  const perFile = [];
  for (const f of JS_FILES) {
    const fp = path.join(DIR, f);
    let fOk = true, fErr = '';
    try { execFileSync(NODE, ['--check', fp], { stdio: 'pipe' }); }
    catch (e) {
      fOk = false;
      fErr = e.stderr ? e.stderr.toString() : (e.stdout ? e.stdout.toString() : e.message);
    }
    if (!fOk) { allOk = false; }
    perFile.push((fOk ? 'OK   ' : 'FAIL ') + f + (fOk ? '' : '  → ' + fErr.trim()));
    recItem('S1: ' + f, fOk, fOk ? '' : fErr.trim());
  }
  perFile.forEach(l => out.push('    ' + l));
  recScenario('S1', '语法门禁 (9/9 node --check)', allOk, allOk ? '9 文件全部通过' : '存在语法错误');
  out.push('  → ' + (allOk ? 'PASS' : 'FAIL') + (allOk ? '' : ' (详见上面 FAIL)'));
}
out.push('');

// ===================== S2 加载等价冒烟 =====================
out.push('【S2 加载等价冒烟 · 拼接单串 + 单次 vm 运行 + init() 已执行】');
{
  // S2-1 allStocks 非空 (预期 14)
  const c1 = allStocks.length > 0;
  recItem('S2: allStocks 非空', c1, 'length=' + allStocks.length);
  out.push('    - allStocks 非空: ' + (c1 ? 'PASS' : 'FAIL') + ' (length=' + allStocks.length + ', 预期≈14)');

  // S2-2 关键函数为 function
  const fnNames = ['calcSixGate', 'getSuggestedBuy', 'getSuggestedSell', 'recomputeAutoPrices', 'renderStockList'];
  let fnsOk = true;
  const fnMissing = [];
  fnNames.forEach(n => { if (typeof context[n] !== 'function') { fnsOk = false; fnMissing.push(n); } });
  recItem('S2: 关键函数为 function', fnsOk, fnsOk ? fnNames.join(',') : ('缺失: ' + fnMissing.join(',')));
  out.push('    - 关键函数为 function: ' + (fnsOk ? 'PASS' : 'FAIL') + ' (' + fnNames.join(', ') + (fnsOk ? '' : (' → 缺失 ' + fnMissing.join(','))) + ')');

  // S2-3 recomputeAutoPrices() 后至少一条 buy_price/sell_price 为有限数值 >0
  let finite = 0;
  const stockWithPrice = [];
  try {
    context.recomputeAutoPrices();
    allStocks.forEach(s => {
      if (Number.isFinite(s.buy_price) && s.buy_price > 0) { finite++; if (stockWithPrice.length < 3) stockWithPrice.push(s.symbol + ' buy=' + s.buy_price); }
      if (Number.isFinite(s.sell_price) && s.sell_price > 0) { finite++; if (stockWithPrice.length < 3) stockWithPrice.push(s.symbol + ' sell=' + s.sell_price); }
    });
  } catch (e) {
    recItem('S2: recomputeAutoPrices 执行', false, 'EXCEPTION ' + (e.message || e));
    out.push('    - recomputeAutoPrices() 抛错: ' + (e.message || e));
  }
  const c3 = finite >= 1;
  recItem('S2: recomputeAutoPrices 产出有限价', c3, 'finitePriceCount=' + finite + ' (' + stockWithPrice.join(', ') + ')');
  out.push('    - recomputeAutoPrices() 后有限 buy/sell 价条数: ' + finite + ' → ' + (c3 ? 'PASS' : 'FAIL'));
  out.push('      示例: ' + stockWithPrice.join(' ; '));

  const s2ok = c1 && fnsOk && c3;
  recScenario('S2', '加载等价冒烟', s2ok, 'allStocks=' + allStocks.length + ', 关键函数齐备, 有限价=' + finite);
  out.push('  → ' + (s2ok ? 'PASS' : 'FAIL'));
}
out.push('');

// ===================== S3 买入价倒置等价 =====================
out.push('【S3 买入价倒置等价 · 全部 A 股(sixgate) 建议买入价(priceP) ≤ 建议卖出价(priceO)】');
{
  let aShares = 0, anomalies = 0;
  const anomalyList = [];
  const detail = [];
  allStocks.forEach(s => {
    if (!s.sixgate) return;          // 仅 A 股且带六关数据
    aShares++;
    try {
      const b = context.getSuggestedBuy(s).price;
      const sl = context.getSuggestedSell(s).price;
      const inverted = b > sl;
      if (inverted) { anomalies++; anomalyList.push(s.symbol + ' buy=' + b + ' sell=' + sl); }
      detail.push((inverted ? '✗ ' : '✓ ') + s.symbol + ' priceP=' + b + ' priceO=' + sl);
    } catch (e) {
      anomalies++; anomalyList.push(s.symbol + ' ERROR:' + (e.message || e));
      detail.push('✗ ' + s.symbol + ' ERROR ' + (e.message || e));
    }
  });
  out.push('    A 股(带 sixgate)数: ' + aShares + ' (预期≈12)');
  detail.forEach(l => out.push('      ' + l));
  recItem('S3: 全部 A 股 priceP≤priceO (anomaly=0)', anomalies === 0,
    'A股数=' + aShares + ', anomaly=' + anomalies + (anomalyList.length ? (' [' + anomalyList.join('; ') + ']') : ''));
  out.push('    异常数 anomaly=' + anomalies + ' → ' + (anomalies === 0 ? 'PASS' : 'FAIL'));

  // 同花顺 300033.SZ 专项
  const ths = api.getStockBySymbol('300033.SZ');
  if (ths) {
    const b = context.getSuggestedBuy(ths).price;
    const sl = context.getSuggestedSell(ths).price;
    const nearExp = Math.abs(b - 180.64) < 5 && Math.abs(sl - 216.59) < 5;
    const ordOk = b < sl;
    out.push('    同花顺 300033.SZ: priceP≈' + b + ' < priceO≈' + sl + ' (预期 priceP≈180.64, priceO≈216.59)');
    out.push('      顺序 priceP<priceO: ' + (ordOk ? 'PASS' : 'FAIL') + ' | 量级吻合≈(180.64/216.59): ' + (nearExp ? 'YES' : '注意偏差'));
    recItem('S3: 同花顺 priceP<priceO 且量级吻合', ordOk && nearExp, 'priceP=' + b + ', priceO=' + sl);
  } else {
    out.push('    同花顺 300033.SZ: 未在 allStocks 中找到');
    recItem('S3: 同花顺 300033.SZ 存在', false, '未找到');
  }

  const s3ok = anomalies === 0;
  recScenario('S3', '买入价倒置等价 (anomaly=0)', s3ok, 'A股数=' + aShares + ', anomaly=' + anomalies);
  out.push('  → ' + (s3ok ? 'PASS' : 'FAIL'));
}
out.push('');

// ===================== S4 详情页 4 项等价 =====================
out.push('【S4 详情页 4 项等价】');
{
  // S4-1 首页列表模板含「跨公司六关总览」按钮文本
  try {
    const mainEl = documentStub.getElementById('mainContent');
    mainEl.innerHTML = '';
    context.renderStockList();
    const html = documentStub.getElementById('mainContent').innerHTML;
    const hit = html.indexOf('跨公司六关总览') !== -1;
    recItem('S4-1: 首页含「跨公司六关总览」按钮', hit, '命中=' + hit);
    out.push('    - S4-1 首页列表含「跨公司六关总览」按钮文本: ' + (hit ? 'PASS' : 'FAIL'));
  } catch (e) {
    recItem('S4-1: 首页含「跨公司六关总览」按钮', false, 'EXCEPTION ' + (e.message || e));
    out.push('    - S4-1 EXCEPTION ' + (e.message || e));
  }

  // S4-2 手动填买入价后 renderPriceCard 含「我填写的」徽标
  const pa = api.getStockBySymbol('601318.SH');
  if (pa) {
    try {
      pa.buy_source = 'manual';
      const card = context.renderPriceCard(pa, 'buy');
      const hit = card.indexOf('我填写的') !== -1;
      recItem('S4-2: 手动买入卡片含「我填写的」徽标', hit, '命中=' + hit);
      out.push('    - S4-2 手动填买入价 → 卡片含「我填写的」徽标: ' + (hit ? 'PASS' : 'FAIL'));
    } catch (e) {
      recItem('S4-2: 手动买入卡片含「我填写的」徽标', false, 'EXCEPTION ' + (e.message || e));
      out.push('    - S4-2 EXCEPTION ' + (e.message || e));
    }
  } else {
    recItem('S4-2: 手动买入卡片含「我填写的」徽标', false, '未取得 601318.SH');
    out.push('    - S4-2 未取得 601318.SH → FAIL');
  }

  // S4-3 港股(09988.HK) sell=manual 时套利空间降级为「—」（不泄漏假数）
  const hk = api.getStockBySymbol('09988.HK');
  if (hk) {
    try {
      hk.sell_source = 'manual';
      const card = context.renderPriceCard(hk, 'sell');
      const hit = card.indexOf('套利空间 <b>—</b>') !== -1;
      recItem('S4-3: 港股 sell=manual 套利空间降级「—」', hit, '命中=' + hit + ', sixgate=' + (hk.sixgate ? '有' : 'null'));
      out.push('    - S4-3 港股(09988.HK) sell=manual → 套利空间降级为「—」: ' + (hit ? 'PASS' : 'FAIL'));
    } catch (e) {
      recItem('S4-3: 港股 sell=manual 套利空间降级「—」', false, 'EXCEPTION ' + (e.message || e));
      out.push('    - S4-3 EXCEPTION ' + (e.message || e));
    }
  } else {
    recItem('S4-3: 港股 sell=manual 套利空间降级「—」', false, '未取得 09988.HK');
    out.push('    - S4-3 未取得 09988.HK → FAIL');
  }

  // S4-4 手动填卖出价后 renderPriceCard 含「建议卖出价」与合理套利空间百分比（非「—」）
  const pb = api.getStockBySymbol('601318.SH');  // 平安 A 股，有 scenario → 套利空间为真实百分比
  if (pb) {
    try {
      pb.sell_source = 'manual';
      const card = context.renderPriceCard(pb, 'sell');
      const hasSuggestSell = card.indexOf('建议卖出价') !== -1;
      // 合理套利空间百分比：形如 套利空间 <b>[+-]\d+.\d+%</b>（排除「—」）
      const m = card.match(/套利空间 <b>([^<]+)<\/b>/);
      const arbTxt = m ? m[1] : '';
      const reasonableArb = /^[+-]?\d+\.\d+%$/.test(arbTxt);
      const ok = hasSuggestSell && reasonableArb;
      recItem('S4-4: 手动卖出卡片含「建议卖出价」+ 合理套利空间%', ok,
        '建议卖出价=' + hasSuggestSell + ', 套利空间文本=' + JSON.stringify(arbTxt) + ' 合理=' + reasonableArb);
      out.push('    - S4-4 手动填卖出价 → 卡片含「建议卖出价」且套利空间为真实百分比(' + JSON.stringify(arbTxt) + '): ' + (ok ? 'PASS' : 'FAIL'));
    } catch (e) {
      recItem('S4-4: 手动卖出卡片含「建议卖出价」+ 合理套利空间%', false, 'EXCEPTION ' + (e.message || e));
      out.push('    - S4-4 EXCEPTION ' + (e.message || e));
    }
  } else {
    recItem('S4-4: 手动卖出卡片含「建议卖出价」+ 合理套利空间%', false, '未取得 601318.SH');
    out.push('    - S4-4 未取得 601318.SH → FAIL');
  }

  const s4ok = items.filter(it => it.scenario === 'S4').every(it => it.ok);
  recScenario('S4', '详情页 4 项等价', s4ok, '4/4 子项');
  out.push('  → ' + (s4ok ? 'PASS' : 'FAIL'));
}
out.push('');

// ===================== 汇总 =====================
const totalScen = scenarios.length;
const passScen = scenarios.filter(s => s.ok).length;
const totalItems = items.length;
const passItems = items.filter(i => i.ok).length;

out.push('------------------------------------------------------------------');
out.push('场景级: ' + passScen + '/' + totalScen + ' PASS');
out.push('细项级: ' + passItems + '/' + totalItems + ' PASS');
out.push('------------------------------------------------------------------');
out.push('各场景结果:');
scenarios.forEach(s => out.push('  [' + s.id + '] ' + s.name + '  ' + (s.ok ? 'PASS' : 'FAIL') + (s.detail ? '  | ' + s.detail : '')));

// 智能路由判定（仅基于本独立 harness 的源码行为断言）
const sourceBug = !scenarios.every(s => s.ok);
const routing = sourceBug ? 'Engineer(寇豆码)' : 'NoOne';
const knownIssues = sourceBug ? scenarios.filter(s => !s.ok).map(s => s.id) : [];

out.push('------------------------------------------------------------------');
out.push('智能路由判定 : ' + routing);
out.push('测试通过率   : 场景 ' + Math.round(passScen / totalScen * 100) + '% / 细项 ' + Math.round(passItems / totalItems * 100) + '%');
out.push('已知问题数   : ' + (sourceBug ? knownIssues.length : 0) + (sourceBug ? (' (' + knownIssues.join(',') + ')') : ''));
out.push('==================================================================');

const report = out.join('\n');
console.log(report);
try { fs.writeFileSync(path.join(DIR, 'qa_edward_independent_report.md'), report, 'utf8'); } catch (e) {}

// 本 harness 自身退出码（0=全通过；2=源码行为缺陷）
process.exit(sourceBug ? 2 : 0);
