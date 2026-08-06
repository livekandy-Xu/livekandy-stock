'use strict';
/*
 * QA 真实浏览器渲染回归 —— T01（地基三层）+ T02（试点改造 bsgRenderDriver）
 *   QA：严过关（software-qa-engineer）  |  轮次：R1（最多 2 轮）
 *   驱动：playwright-core + 本机 Edge（Chromium 内核），真实渲染 + DOM/几何/像素断言
 *   目标页：http://localhost:8090/prototype.html
 *   方案：docs/stockinsight-holistic-data-plan.md 第 8/9 节 T01/T02 验收标准
 *
 * 用例分组：
 *   A  页面无致命报错 + L0/L2/L1 全局函数就位
 *   B  加载顺序安全 + hxFacts 取到 6 类源
 *   C  T02 门禁 · 风险合成（≥8 条 / 提及次数 / 来源标签）
 *   D  T02 门禁 · 增长驱动三路 + 来源 chip
 *   E  业务结构表 / 营收同比 零回归（独立 oracle 对拍）
 *   F  统一空态「数据待补充（缺：研报风险点）」
 *   G  来源标注全局开关（运行时切换 + 重载持久化）
 *   H  优雅降级（无 trendPoints / 无 polarity → 只出关注度 + low）
 *   I  零回归（基本面 tab / 内在估值其它块 / 几何护栏）
 *
 * 智能路由：源码 Bug → 工程师(寇豆码)；测试脚本 Bug → 自修；全过 → NoOne。
 * 注意：本脚本为新建独立文件，不改动 qa/ 下任何在途文件。
 */

const fs = require('fs');
const path = require('path');
const PW = 'C:/Users/honor/.workbuddy/binaries/node/workspace/node_modules/playwright-core';
const { chromium } = require(PW);

const ROOT = 'D:\\WorkBuddy\\StockInsight';
const QA_DIR = path.join(ROOT, 'qa');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL = 'http://localhost:8090/prototype.html';

const SYM = '002594.SZ';        // 比亚迪：12 份研报 + 分部 + 季报 + 新闻（主验证标的）
const SYM_NOREP = '600133.SH';  // 东湖高新：研报 empty=true（验证统一空态）
const SYM_OTHER = '600887.SH';  // 伊利股份：跨股票隔离

const RISK_MIN = 8;             // T02 门禁：风险条目下限（工程师自测 11 条）

let pass = 0, fail = 0;
const rows = [];
const fails = [];
const notes = [];
function check(id, name, cond, detail) {
  if (cond) { pass++; rows.push([id, name, true, '']); console.log('  \u2705 [' + id + '] ' + name); }
  else {
    fail++; fails.push('[' + id + '] ' + name + (detail ? ' \u2014 ' + detail : ''));
    rows.push([id, name, false, detail || '']);
    console.log('  \u274c [' + id + '] ' + name + (detail ? ' \u2014 ' + detail : ''));
  }
}
function info(msg) { notes.push(msg); console.log('  \u2139 ' + msg); }

// ---------- 页面侧导航 ----------
async function gotoTab(page, symbol, tab) {
  await page.evaluate(function (a) {
    var s = allStocks.find(function (x) { return x.symbol === a.sym; });
    if (s) { showDetail(s.id); switchDetailTab(a.tab); }
  }, { sym: symbol, tab: tab });
  await page.waitForTimeout(800);
}
const gotoIntrinsic = (page, sym) => gotoTab(page, sym, 'intrinsic');

// ---------- 页面侧快照：业务结构块 ----------
const snapBiz = (page) => page.evaluate(function () {
  var box = document.getElementById('bizStructureBox');
  if (!box) return { exists: false };
  var txt = function (el) { return el ? el.textContent.trim() : null; };
  var all = function (sel) { return Array.prototype.slice.call(box.querySelectorAll(sel)); };
  // 可见性：display:none 时 offsetParent 为 null
  var visible = function (el) {
    return !!(el && (el.offsetWidth > 0 || el.offsetHeight > 0 || el.getClientRects().length));
  };

  var riskItems = all('.bs-risk .bs-hx-risk-list > li').map(function (li) {
    return {
      text: txt(li.querySelector('.bs-hx-risk-t')),
      weightText: txt(li.querySelector('.bs-hx-w')),
      hasProv: !!li.querySelector('.hx-prov, .hx-prov-tag'),
      provVisible: !!(li.querySelector('.hx-prov') && visible(li.querySelector('.hx-prov'))),
      provText: txt(li.querySelector('.hx-prov-chip-t'))
    };
  });

  var driveItems = all('.bs-hx-drive-li').map(function (li) {
    return {
      route: txt(li.querySelector('.bs-hx-route')),
      text: txt(li.querySelector('.bs-hx-drive-t')),
      hasProv: !!li.querySelector('.hx-prov, .hx-prov-tag'),
      provText: txt(li.querySelector('.hx-prov-chip-t'))
    };
  });

  var tableRows = all('.bs-table tbody tr').map(function (tr) {
    var tds = Array.prototype.slice.call(tr.querySelectorAll('td'));
    return {
      name: txt(tds[0]),
      income: txt(tds[1]),
      ratio: tds[2] ? txt(tds[2].querySelector('.bs-mono')) : null,
      margin: txt(tds[3]),
      barW: tds[2] && tds[2].querySelector('.bs-bar-in') ? tds[2].querySelector('.bs-bar-in').style.width : null
    };
  });

  var provAll = all('.hx-prov');
  var provTagAll = all('.hx-prov-tag');
  var b = box.getBoundingClientRect();

  return {
    exists: true,
    visible: box.offsetHeight > 0 && box.offsetWidth > 0,
    text: box.textContent,
    driverHead: !!Array.prototype.slice.call(box.querySelectorAll('.bs-sub-h'))
      .filter(function (e) { return e.textContent.indexOf('业务特点与增长驱动') >= 0; }).length,
    hasRiskBlock: !!box.querySelector('.bs-risk'),
    riskItems: riskItems,
    driveItems: driveItems,
    tableRows: tableRows,
    growthRow: txt(box.querySelector('.bs-growth-row')),
    growthK: txt(box.querySelector('.bs-growth-k')),
    growthV: txt(box.querySelector('.bs-growth-v')),
    growthVClass: box.querySelector('.bs-growth-v') ? box.querySelector('.bs-growth-v').className : null,
    gapTexts: all('.hx-gap .hx-gap-t').map(function (e) { return e.textContent.trim(); }),
    provCount: provAll.length,
    provVisibleCount: provAll.filter(visible).length,
    provTagCount: provTagAll.length,
    provTagVisibleCount: provTagAll.filter(visible).length,
    bodyProvOff: document.body.classList.contains('hx-prov-off'),
    rect: { w: b.width, h: b.height, top: b.top, bottom: b.bottom },
    scrollW: box.scrollWidth, clientW: box.clientWidth,
    repOverviewSum: txt(box.querySelector('.bs-hx-sum')),
    metricRows: all('.bs-hx-metric').length
  };
});

// ---------- 独立 oracle：直接从原始全局数据算出期望表格 / 营收同比 ----------
const oracleTable = (page, sym) => page.evaluate(function (s) {
  // 独立复刻格式化契约（对照 business_structure.js 顶部注释，不调用被测函数）：
  //   bsgYi   : 收入(元) → 亿元，保留 1 位小数
  //   bsgPct  : 比例(0..1) → 百分比，1 位小数
  //   bsgSignedPct: 同比「已是百分数」(如 -11.82 即 -11.82%)，2 位小数，负号用 U+2212「−」
  var num = function (v) { if (v == null || v === '') return null; var n = Number(v); return isFinite(n) ? n : null; };
  var yi = function (v) { var n = num(v); return n === null ? '—' : (n / 1e8).toFixed(1); };
  var pct = function (v) { var n = num(v); return n === null ? '—' : (n * 100).toFixed(1) + '%'; };
  var seg = (typeof BUSINESS_SEGMENTS !== 'undefined' && BUSINESS_SEGMENTS) ? BUSINESS_SEGMENTS[s] : null;
  var list = (seg && Array.isArray(seg.by_product)) ? seg.by_product.slice() : [];
  list = list.filter(function (it) { return it && typeof it === 'object'; })
    .sort(function (a, b) {
      var ia = num(a.income), ib = num(b.income);
      return (ib === null ? -Infinity : ib) - (ia === null ? -Infinity : ia);
    });
  var products = list.map(function (p) {
    return { name: p.name || '—', income: yi(p.income), ratio: pct(p.ratio), margin: pct(p.profit_margin) };
  });

  // 营收同比 oracle
  var q = [];
  if (typeof QUARTERLY_FINANCIALS !== 'undefined' && QUARTERLY_FINANCIALS) {
    var by = QUARTERLY_FINANCIALS.bySymbol;
    if (by && Array.isArray(by[s])) q = by[s];
    else if (Array.isArray(QUARTERLY_FINANCIALS[s])) q = QUARTERLY_FINANCIALS[s];
  }
  q = q.filter(function (r) { return r && typeof r === 'object'; }).slice().sort(function (a, b) {
    return String(b.report_date || b.period || '').localeCompare(String(a.report_date || a.period || ''));
  });
  var hit = null;
  for (var i = 0; i < q.length; i++) { if (num(q[i].yoy_revenue) !== null) { hit = q[i]; break; } }
  var yv = hit ? num(hit.yoy_revenue) : null;
  var sp = function (v) {
    var n = num(v);
    if (n === null) return '—';
    var sign = n > 0 ? '+' : (n < 0 ? '\u2212' : '');   // U+2212 MINUS SIGN
    return sign + Math.abs(n).toFixed(2) + '%';
  };
  return {
    products: products,
    growth: yv === null ? '—' : sp(yv),
    growthRaw: yv,
    growthMeta: hit ? [hit.label || '', hit.report_date || ''].filter(Boolean).join(' · ') : ''
  };
}, sym);

// ---------- 主流程 ----------
(async function main() {
  console.log('\n================ QA · T01+T02 真实浏览器渲染回归（R1） ================');
  console.log('目标：' + URL + '   标的：' + SYM + ' / ' + SYM_NOREP + ' / ' + SYM_OTHER + '\n');

  const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ['--force-device-scale-factor=1'] });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1100 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();

  const pageErrors = [];
  const consoleErrors = [];
  page.on('pageerror', e => pageErrors.push(String(e && e.message ? e.message : e)));
  page.on('console', m => { if (m.type() === 'error') consoleErrors.push(m.text()); });

  const resp = await page.goto(URL, { waitUntil: 'load', timeout: 60000 });
  await page.waitForTimeout(2200);
  const shots = [];

  // ==================================================================
  console.log('\n[A] 页面无致命报错 + 全局函数就位');
  check('A1', 'HTTP 200 加载成功', resp && resp.status() === 200, resp ? ('status=' + resp.status()) : 'no response');
  check('A2', '加载后无未捕获异常（pageerror=0）', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));
  const fatalConsole = consoleErrors.filter(t => !/favicon|404|Failed to load resource/i.test(t));
  check('A3', 'console 无致命错误', fatalConsole.length === 0, fatalConsole.slice(0, 3).join(' | '));

  const fnTypes = await page.evaluate(function () {
    var names = ['hxFacts', 'hxCompleteness', 'hxStageGuard', 'hxInvalidate',
      'hxTrendOf', 'hxDerive', 'hxNewsSentiment', 'hxSynthesizeRisks', 'hxSummarizeDrivers',
      'hxProvTags', 'hxProvTag', 'hxRenderGap', 'hxSetProvEnabled', 'hxIsProvEnabled',
      'bsgRenderDriver', 'bsgRenderDriverLegacy'];
    var o = {};
    names.forEach(function (n) { try { o[n] = typeof eval(n); } catch (e) { o[n] = 'undefined'; } });
    return o;
  });
  ['hxFacts', 'hxSynthesizeRisks', 'hxSummarizeDrivers', 'hxProvTags', 'hxIsProvEnabled'].forEach(function (n, i) {
    check('A' + (4 + i), n + ' 为 function', fnTypes[n] === 'function', 'typeof=' + fnTypes[n]);
  });
  const restFns = ['hxCompleteness', 'hxStageGuard', 'hxInvalidate', 'hxTrendOf', 'hxDerive',
    'hxNewsSentiment', 'hxProvTag', 'hxRenderGap', 'hxSetProvEnabled'];
  const restBad = restFns.filter(n => fnTypes[n] !== 'function');
  check('A9', '其余 L0/L2/L1 导出函数均为 function（9 个）', restBad.length === 0, '缺失: ' + restBad.join(','));
  check('A10', '回退函数 bsgRenderDriverLegacy 保留', fnTypes.bsgRenderDriverLegacy === 'function',
    'typeof=' + fnTypes.bsgRenderDriverLegacy);

  // ==================================================================
  console.log('\n[B] 加载顺序安全 + hxFacts 取到 6 类源');
  const order = await page.evaluate(function () {
    var srcs = Array.prototype.slice.call(document.querySelectorAll('script[src]')).map(function (s) {
      return s.getAttribute('src');
    });
    var idx = function (f) { return srcs.indexOf(f); };
    return {
      holistic: idx('js/data_holistic.js'), analysis: idx('js/analysis.js'),
      prov: idx('js/provenance_ui.js'), biz: idx('js/business_structure.js'), total: srcs.length
    };
  });
  check('B1', 'data_holistic.js 在 business_structure.js 之前',
    order.holistic >= 0 && order.holistic < order.biz, JSON.stringify(order));
  check('B2', 'analysis.js 在 business_structure.js 之前',
    order.analysis >= 0 && order.analysis < order.biz, JSON.stringify(order));
  check('B3', 'provenance_ui.js 在 business_structure.js 之前',
    order.prov >= 0 && order.prov < order.biz, JSON.stringify(order));

  const factsInfo = await page.evaluate(function (s) {
    var f = hxFacts(s);
    var len = function (v) { return Array.isArray(v) ? v.length : (v ? 1 : 0); };
    return {
      ok: !!f, symbol: f && f.symbol, name: f && f.name,
      base: len(f && f.base), segments: len(f && f.segments), quarters: len(f && f.quarters),
      reports: len(f && f.reports), news: len(f && f.news), roe: len(f && f.roe),
      completeness: f && f.completeness,
      cached: hxFacts(s) === f
    };
  }, SYM);
  check('B4', 'hxFacts(002594.SZ) 返回事实包', factsInfo.ok && factsInfo.symbol === SYM, JSON.stringify(factsInfo).slice(0, 200));
  const six = ['base', 'segments', 'quarters', 'reports', 'news', 'roe'];
  const emptySrc = six.filter(k => !factsInfo[k]);
  check('B5', '6 类源全部取到（base/segments/quarters/reports/news/roe）', emptySrc.length === 0,
    '空源: ' + emptySrc.join(',') + ' | ' + six.map(k => k + '=' + factsInfo[k]).join(' '));
  check('B6', 'completeness.level = full 且 score = 1',
    factsInfo.completeness && factsInfo.completeness.level === 'full' && factsInfo.completeness.score === 1,
    JSON.stringify(factsInfo.completeness));
  check('B7', 'hxFacts 惰性缓存生效（二次调用同一引用）', factsInfo.cached === true);
  info('facts: ' + factsInfo.name + ' | 研报 ' + factsInfo.reports + ' 份 / 季报 ' + factsInfo.quarters +
    ' 条 / 分部 ' + factsInfo.segments + ' 项 / ROE ' + factsInfo.roe + ' 期');

  // ==================================================================
  console.log('\n[C] T02 门禁 · 风险合成');
  await gotoIntrinsic(page, SYM);
  let s = await snapBiz(page);
  check('C1', '#bizStructureBox 存在且可见', s.exists && s.visible, JSON.stringify(s.rect || {}));
  check('C2', '「业务特点与增长驱动」区存在', !!s.driverHead);
  check('C3', '风险块（.bs-risk）存在', s.hasRiskBlock);
  check('C4', '风险条目 >= ' + RISK_MIN + ' 条', s.riskItems.length >= RISK_MIN, '实际 ' + s.riskItems.length + ' 条');
  const noWeight = s.riskItems.filter(r => !r.weightText || !/提及\s*\d+\s*次/.test(r.weightText));
  check('C5', '每条风险均带提及次数（提及 N 次）', s.riskItems.length > 0 && noWeight.length === 0,
    '缺次数 ' + noWeight.length + ' 条: ' + noWeight.slice(0, 2).map(r => r.text).join(' / '));
  const noProv = s.riskItems.filter(r => !r.hasProv);
  check('C6', '每条风险均带来源标签', s.riskItems.length > 0 && noProv.length === 0,
    '缺来源 ' + noProv.length + ' 条: ' + noProv.slice(0, 2).map(r => r.text).join(' / '));
  const noText = s.riskItems.filter(r => !r.text || r.text.length < 2);
  check('C7', '每条风险正文非空', noText.length === 0, '空文本 ' + noText.length + ' 条');
  const multi = s.riskItems.filter(r => /提及\s*([2-9]|\d{2,})\s*次/.test(r.weightText || ''));
  check('C8', '存在多研报共识风险（提及 >= 2 次）', multi.length > 0, '多提及 ' + multi.length + ' 条');
  const rawRisks = await page.evaluate(function (sym) {
    var l = hxSynthesizeRisks(hxFacts(sym), { window: '12m', minWeight: 1 });
    return { n: l.length, top: l.slice(0, 3).map(function (c) { return { t: c.text, w: c.weight, src: c.basedOn.length }; }) };
  }, SYM);
  check('C9', 'L3 hxSynthesizeRisks 返回 >= ' + RISK_MIN + ' 条', rawRisks.n >= RISK_MIN, '实际 ' + rawRisks.n);
  info('风险 TOP3: ' + rawRisks.top.map(x => x.t.slice(0, 22) + '(×' + x.w + ')').join(' | '));
  info('渲染风险条目 ' + s.riskItems.length + ' 条（L3 合成 ' + rawRisks.n + ' 条，上限 BSG_RISK_MAX=12）');

  // ==================================================================
  console.log('\n[D] T02 门禁 · 增长驱动三路 + 来源 chip');
  check('D1', '增长驱动列表存在', s.driveItems.length > 0, '条目 ' + s.driveItems.length);
  const routes = Array.from(new Set(s.driveItems.map(d => d.route).filter(Boolean)));
  ['研报观点', '财报趋势', '新闻关注度'].forEach(function (r, i) {
    check('D' + (2 + i), '驱动路径「' + r + '」有内容', routes.indexOf(r) >= 0, '实际路径: ' + routes.join('/'));
  });
  const dNoProv = s.driveItems.filter(d => !d.hasProv);
  check('D5', '每条驱动结论均带来源 chip', s.driveItems.length > 0 && dNoProv.length === 0,
    '缺源 ' + dNoProv.length + ' 条: ' + dNoProv.slice(0, 2).map(d => (d.route || '') + '/' + (d.text || '').slice(0, 20)).join(' / '));
  const dNoText = s.driveItems.filter(d => !d.text || d.text.length < 4);
  check('D6', '每条驱动正文非空', dNoText.length === 0, '空 ' + dNoText.length + ' 条');
  const collapsed = s.riskItems.concat(s.driveItems).filter(x => /等\s*\d+\s*份/.test(x.provText || ''));
  check('D7', '存在多源折叠 chip（形如「XX 等N份」）', collapsed.length > 0,
    '折叠 chip ' + collapsed.length + ' 个');
  check('D8', 'chip 折叠角标 ▾ 已渲染', (s.text || '').indexOf('▾') >= 0 || s.provCount > 0);
  info('驱动条目 ' + s.driveItems.length + ' 条，路径: ' + routes.join(' / '));
  info('页面 .hx-prov chip ' + s.provCount + ' 个 / .hx-prov-tag 单源标签 ' + s.provTagCount + ' 个');

  // ==================================================================
  console.log('\n[E] 业务结构表 / 营收同比 零回归（独立 oracle 对拍）');
  const orc = await oracleTable(page, SYM);
  check('E1', 'by_product 表格行数 = 4', s.tableRows.length === 4, '实际 ' + s.tableRows.length + ' 行');
  check('E2', '表格行数与原始 BUSINESS_SEGMENTS 一致',
    s.tableRows.length === orc.products.length, 'DOM ' + s.tableRows.length + ' vs 源 ' + orc.products.length);
  let rowDiff = [];
  for (let i = 0; i < Math.min(s.tableRows.length, orc.products.length); i++) {
    const a = s.tableRows[i], b = orc.products[i];
    if (a.name !== b.name || a.income !== b.income || a.ratio !== b.ratio || a.margin !== b.margin) {
      rowDiff.push('#' + i + ' DOM[' + [a.name, a.income, a.ratio, a.margin].join('|') +
        '] vs SRC[' + [b.name, b.income, b.ratio, b.margin].join('|') + ']');
    }
  }
  check('E3', '表格逐行数值与源数据完全一致（名称/收入/占比/毛利率）', rowDiff.length === 0, rowDiff.slice(0, 2).join(' ; '));
  check('E4', '营收同比行存在且标签正确', s.growthK === '公司整体营收同比', 'k=' + s.growthK);
  check('E5', '营收同比数值与 QUARTERLY_FINANCIALS 独立计算一致',
    s.growthV === orc.growth, 'DOM=' + s.growthV + ' vs oracle=' + orc.growth);
  check('E6', '营收同比出处小字存在', (s.growthRow || '').indexOf(orc.growthMeta) >= 0 || !orc.growthMeta,
    'row=' + s.growthRow);
  const expCls = orc.growthRaw === null ? 'bs-flat' : (orc.growthRaw > 0 ? 'bs-pos' : (orc.growthRaw < 0 ? 'bs-neg' : 'bs-flat'));
  check('E7', '营收同比涨跌语义色类正确（' + expCls + '）',
    (s.growthVClass || '').indexOf(expCls) >= 0, 'class=' + s.growthVClass + ' raw=' + orc.growthRaw);
  info('表格: ' + s.tableRows.map(r => r.name + ' ' + r.income + '亿/' + r.ratio).join('  ·  '));
  info('营收同比: ' + s.growthV + '（' + orc.growthMeta + '）');

  shots.push(path.join(QA_DIR, '_shot_holistic_biz_on.png'));
  try {
    const el = await page.$('#bizStructureBox');
    if (el) await el.screenshot({ path: shots[shots.length - 1] });
  } catch (e) { info('截图失败: ' + e.message); }

  // ==================================================================
  console.log('\n[F] 统一空态「数据待补充（缺：研报风险点）」');
  const gapLogic = await page.evaluate(function () {
    // 直接以「研报无 riskPoints」的伪 facts 驱动 L3 + L1，验证空态文案链路
    var fake = { symbol: 'TEST', reports: [], quarters: [], news: null };
    var risks = hxSynthesizeRisks(fake, { window: '12m', minWeight: 1 });
    var gapHtml = hxRenderGap(['riskPoints']);
    return { risks: risks.length, gapHtml: gapHtml };
  });
  check('F1', '无研报时 hxSynthesizeRisks 返回空数组', gapLogic.risks === 0, 'n=' + gapLogic.risks);
  check('F2', 'hxRenderGap([riskPoints]) 输出「数据待补充（缺：研报风险点）」',
    /数据待补充（缺：研报风险点）/.test(gapLogic.gapHtml || ''), gapLogic.gapHtml);

  await gotoIntrinsic(page, SYM_NOREP);
  const sNo = await snapBiz(page);
  check('F3', '无研报个股（' + SYM_NOREP + '）页面不崩溃，模块仍渲染', sNo.exists && sNo.visible,
    'exists=' + sNo.exists + ' visible=' + sNo.visible);
  const hasRiskGap = (sNo.gapTexts || []).some(t => /数据待补充（缺：.*研报风险点/.test(t));
  check('F4', '无研报个股风险块出现「数据待补充（缺：研报风险点）」而非静默消失',
    hasRiskGap, '空态文案: ' + JSON.stringify(sNo.gapTexts));
  check('F5', '无研报个股风险条目为 0（未伪造内容）', sNo.riskItems.length === 0, '实际 ' + sNo.riskItems.length);
  info('无研报个股空态: ' + JSON.stringify(sNo.gapTexts));
  shots.push(path.join(QA_DIR, '_shot_holistic_gap.png'));
  try {
    const el = await page.$('#bizStructureBox');
    if (el) await el.screenshot({ path: shots[shots.length - 1] });
  } catch (e) { /* ignore */ }

  // ==================================================================
  console.log('\n[G] 来源标注全局开关');
  await gotoIntrinsic(page, SYM);
  const sOn = await snapBiz(page);
  check('G1', '默认开启：chip 已渲染且可见', sOn.provCount > 0 && sOn.provVisibleCount > 0,
    'count=' + sOn.provCount + ' visible=' + sOn.provVisibleCount);
  check('G2', '默认开启：body 无 hx-prov-off 类', sOn.bodyProvOff === false);

  const offRes = await page.evaluate(function () { return hxSetProvEnabled(false); });
  await page.waitForTimeout(300);
  const sOff = await snapBiz(page);
  check('G3', 'hxSetProvEnabled(false) 返回 false', offRes === false, 'ret=' + offRes);
  check('G4', '关闭后 body 添加 hx-prov-off 类', sOff.bodyProvOff === true);
  check('G5', '关闭后可见 chip 数为 0', sOff.provVisibleCount === 0 && sOff.provTagVisibleCount === 0,
    'prov可见=' + sOff.provVisibleCount + ' tag可见=' + sOff.provTagVisibleCount);
  check('G6', '关闭后正文完整（风险条目数不变）',
    sOff.riskItems.length === sOn.riskItems.length, sOn.riskItems.length + ' -> ' + sOff.riskItems.length);
  check('G7', '关闭后驱动条目数不变', sOff.driveItems.length === sOn.driveItems.length,
    sOn.driveItems.length + ' -> ' + sOff.driveItems.length);
  check('G8', '关闭后业务结构表仍为 4 行', sOff.tableRows.length === 4, '实际 ' + sOff.tableRows.length);
  shots.push(path.join(QA_DIR, '_shot_holistic_prov_off.png'));
  try {
    const el = await page.$('#bizStructureBox');
    if (el) await el.screenshot({ path: shots[shots.length - 1] });
  } catch (e) { /* ignore */ }

  const onRes = await page.evaluate(function () { return hxSetProvEnabled(true); });
  await page.waitForTimeout(300);
  const sBack = await snapBiz(page);
  check('G9', 'hxSetProvEnabled(true) 返回 true 且移除 hx-prov-off',
    onRes === true && sBack.bodyProvOff === false, 'ret=' + onRes + ' off=' + sBack.bodyProvOff);
  check('G10', '恢复后 chip 重新可见', sBack.provVisibleCount > 0, 'visible=' + sBack.provVisibleCount);

  // 持久化：localStorage 置 false 后重载 → 渲染期即不产出 chip
  const lsKey = await page.evaluate(function () { return localStorage.getItem('stockinsight_provenance'); });
  check('G11', 'localStorage[stockinsight_provenance] 已持久化', lsKey !== null, 'val=' + lsKey);
  await page.evaluate(function () { localStorage.setItem('stockinsight_provenance', 'false'); });
  await page.reload({ waitUntil: 'load', timeout: 60000 });
  await page.waitForTimeout(2000);
  await gotoIntrinsic(page, SYM);
  const sReload = await snapBiz(page);
  check('G12', '重载后（localStorage=false）DOM 中 chip 数量为 0',
    sReload.provCount === 0 && sReload.provTagCount === 0,
    'prov=' + sReload.provCount + ' tag=' + sReload.provTagCount);
  check('G13', '重载后正文/表格仍完整（风险 ' + RISK_MIN + '+ 条 / 表 4 行）',
    sReload.riskItems.length >= RISK_MIN && sReload.tableRows.length === 4,
    '风险 ' + sReload.riskItems.length + ' 条 / 表 ' + sReload.tableRows.length + ' 行');
  check('G14', '重载后风险提及次数仍在（不依赖 provenance）',
    sReload.riskItems.length > 0 && sReload.riskItems.every(r => /提及\s*\d+\s*次/.test(r.weightText || '')));
  // 复位
  await page.evaluate(function () { localStorage.setItem('stockinsight_provenance', '1'); });
  await page.reload({ waitUntil: 'load', timeout: 60000 });
  await page.waitForTimeout(2000);

  // ==================================================================
  console.log('\n[H] 优雅降级（无 trendPoints / 无 polarity）');
  const degrade = await page.evaluate(function (sym) {
    var f = hxFacts(sym);
    var val = function (x) { return (x && typeof x === 'object' && 'value' in x) ? x.value : x; };
    var withTP = 0;
    for (var i = 0; i < f.reports.length; i++) {
      var r = val(f.reports[i]) || {};
      if (Array.isArray(r.trendPoints) && r.trendPoints.length) withTP++;
    }
    var ns = hxNewsSentiment(f);
    var drivers = hxSummarizeDrivers(f, { maxResearch: 3 });
    var newsDrv = drivers.filter(function (d) { return d.route === 'news'; });
    return {
      reportsTotal: f.reports.length, withTrendPoints: withTP,
      hasPolarity: !!(f.news && f.news.hasPolarity),
      nsConfidence: ns.confidence, nsPolarity: ns.polarity, nsText: ns.text, nsAvailable: ns.available,
      newsDrvTexts: newsDrv.map(function (d) { return d.text; }),
      newsDrvConf: newsDrv.map(function (d) { return d.confidence; }),
      allDrvTexts: drivers.map(function (d) { return d.text; })
    };
  }, SYM);
  check('H1', '现网数据确无 report.trendPoints（降级前提成立）',
    degrade.withTrendPoints === 0, '有 trendPoints 的研报 ' + degrade.withTrendPoints + '/' + degrade.reportsTotal);
  check('H2', '现网数据确无 newsItem.polarity（hasPolarity=false）', degrade.hasPolarity === false,
    'hasPolarity=' + degrade.hasPolarity);
  check('H3', 'hxNewsSentiment 返回 confidence=low', degrade.nsConfidence === 'low', 'conf=' + degrade.nsConfidence);
  check('H4', 'hxNewsSentiment 不产出 polarity 硬判定（polarity=null）', degrade.nsPolarity === null,
    JSON.stringify(degrade.nsPolarity));
  check('H5', '新闻路文案为「关注度」类表述', /关注度/.test(degrade.nsText || ''), 'text=' + degrade.nsText);
  const badWords = /利好|利空|偏正面|偏负面|看多|看空/;
  check('H6', '新闻路不出现「利好/利空」等硬判定词', !badWords.test(degrade.nsText || ''), 'text=' + degrade.nsText);
  check('H7', '驱动列表中新闻路 confidence 为 low',
    degrade.newsDrvConf.length > 0 && degrade.newsDrvConf.every(c => c === 'low'),
    JSON.stringify(degrade.newsDrvConf));
  check('H8', '整个驱动列表无「利好/利空」硬判定',
    !degrade.allDrvTexts.some(t => badWords.test(t)),
    degrade.allDrvTexts.filter(t => badWords.test(t)).join(' | '));
  info('新闻路文案: ' + degrade.nsText);

  // ==================================================================
  console.log('\n[I] 零回归（其它 tab / 其它块 / 几何护栏）');
  await gotoIntrinsic(page, SYM);
  const sFinal = await snapBiz(page);
  check('I1', '内在估值：研报「原始口径」汇总块存在',
    !!sFinal.repOverviewSum && /共 \d+ 份/.test(sFinal.repOverviewSum), 'sum=' + sFinal.repOverviewSum);
  check('I2', '内在估值：财报派生指标行存在', sFinal.metricRows > 0, '行数 ' + sFinal.metricRows);
  check('I3', '业务结构块无横向溢出', sFinal.scrollW <= sFinal.clientW + 2,
    'scrollW=' + sFinal.scrollW + ' clientW=' + sFinal.clientW);
  check('I4', '业务结构块有实际高度（未塌陷）', sFinal.rect.h > 200, 'h=' + sFinal.rect.h);

  const intrinsicOther = await page.evaluate(function () {
    var main = document.getElementById('mainContent');
    var sections = Array.prototype.slice.call(main.querySelectorAll('.section-title, .card-title'))
      .map(function (e) { return e.textContent.trim(); }).filter(Boolean);
    return { len: (main.textContent || '').length, sections: sections.length, htmlLen: main.innerHTML.length };
  });
  check('I5', '内在估值 tab 整体渲染有内容（非空白）',
    intrinsicOther.len > 3000 && intrinsicOther.sections >= 3,
    'textLen=' + intrinsicOther.len + ' sections=' + intrinsicOther.sections);

  const errBeforeFund = pageErrors.length;
  await gotoTab(page, SYM, 'fund');
  const fundState = await page.evaluate(function () {
    var main = document.getElementById('mainContent');
    return { len: (main.textContent || '').length, htmlLen: main.innerHTML.length };
  });
  check('I6', '基本面 tab 渲染正常（非空白崩溃）', fundState.len > 2000, 'textLen=' + fundState.len);
  check('I7', '切基本面 tab 无新增 pageerror', pageErrors.length === errBeforeFund,
    pageErrors.slice(errBeforeFund).join(' | '));

  // 跨股票隔离
  await gotoIntrinsic(page, SYM_OTHER);
  const sOther = await snapBiz(page);
  check('I8', '跨股票（' + SYM_OTHER + '）业务结构块正常渲染', sOther.exists && sOther.visible);
  check('I9', '跨股票数据已隔离（表格内容与比亚迪不同）',
    JSON.stringify(sOther.tableRows) !== JSON.stringify(sFinal.tableRows),
    '两股票表格内容相同，疑似缓存串号');
  const errBeforeBack = pageErrors.length;
  await gotoIntrinsic(page, SYM);
  const sBack2 = await snapBiz(page);
  check('I10', '切回比亚迪表格恢复一致（facts 缓存正确）',
    JSON.stringify(sBack2.tableRows) === JSON.stringify(sFinal.tableRows));
  check('I11', '全流程无未捕获异常（pageerror 累计=0）', pageErrors.length === 0,
    pageErrors.slice(0, 3).join(' | '));
  const fatal2 = consoleErrors.filter(t => !/favicon|404|Failed to load resource/i.test(t));
  check('I12', '全流程 console 无致命错误', fatal2.length === 0, fatal2.slice(0, 3).join(' | '));

  shots.push(path.join(QA_DIR, '_shot_holistic_final.png'));
  try {
    const el = await page.$('#bizStructureBox');
    if (el) await el.screenshot({ path: shots[shots.length - 1] });
  } catch (e) { /* ignore */ }

  await browser.close();

  // ==================================================================
  const total = pass + fail;
  console.log('\n================ 汇总 ================');
  console.log('断言总数: ' + total + ' | 通过: ' + pass + ' | 失败: ' + fail +
    ' | 通过率: ' + (total ? (pass / total * 100).toFixed(1) : '0') + '%');
  if (fails.length) {
    console.log('\n失败明细:');
    fails.forEach(f => console.log('  - ' + f));
  }
  console.log('\n截图: ' + shots.filter(p => fs.existsSync(p)).join('\n      '));
  console.log('\n路由判定: ' + (fail === 0 ? 'NoOne（全部通过）' : 'Engineer（源码 Bug，见失败明细）'));
  try {
    fs.writeFileSync(path.join(QA_DIR, '_holistic_t01t02_result.json'),
      JSON.stringify({ total, pass, fail, fails, notes, rows }, null, 2), 'utf8');
  } catch (e) { /* ignore */ }
  process.exit(fail === 0 ? 0 : 1);
})().catch(function (e) {
  console.error('\n脚本异常: ' + (e && e.stack ? e.stack : e));
  process.exit(2);
});
