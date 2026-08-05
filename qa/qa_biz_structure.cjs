'use strict';
/*
 * QA 真实浏览器渲染回归 —— 核心业务结构与增长概览（内在估值 Tab / js/business_structure.js）
 *   QA：严过关（software-qa-engineer）
 *   驱动：playwright-core + 本机 Edge（Chromium 内核）；真实渲染 + DOM 断言 + 几何/像素护栏
 *   目标页：http://localhost:8090/prototype.html → 002594.SZ 比亚迪 → 内在估值 Tab → 分项估值层
 *
 * 用例：
 *   C1 模块存在 / 标题 / 副标题 / 挂载位置
 *   C2 业务结构表（表头、行数、逐行数值、占比条几何）
 *   C3 增长概览行（数值、来源、正负语义色 像素级）
 *   C4 业务特点与增长驱动（来源研报、正文、风险点）
 *   C5 空态（无分部 / 无研报 / 运行时抽数据 / 空入参）
 *   C6 跨股票数据隔离与正确性
 *   C7 XSS 转义安全
 *   C8 控制台无本模块 JS 报错
 *   G  几何护栏（不溢出、不重叠、不裁剪）
 */

const fs = require('fs');
const path = require('path');
const PW = 'C:/Users/honor/.workbuddy/binaries/node/workspace/node_modules/playwright-core';
const { chromium } = require(PW);

const ROOT = 'D:\\WorkBuddy\\StockInsight';
const QA_DIR = path.join(ROOT, 'qa');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL = 'http://localhost:8090/prototype.html';

const SYM = '002594.SZ';       // 比亚迪：有分部 + 有研报 + yoy 为负
const SYM_OTHER = '600887.SH'; // 伊利：有分部 + 有研报 + yoy 为正（跨股票 & 正数绿色）
const SYM_NOREP = '600133.SH'; // 东湖高新：有分部、研报 empty=true
const SYM_NOSEG = '600519.SH'; // 贵州茅台：BUSINESS_SEGMENTS 无此 key

// 主题涨跌色（app-theme.css: --up:#C0392B 红 / --down:#1E8E5A 绿）
const RED = 'rgb(192, 57, 43)';
const GREEN = 'rgb(30, 142, 90)';

let pass = 0, fail = 0;
const rows = [];
const fails = [];
function check(id, name, cond, detail) {
  if (cond) { pass++; rows.push([id, name, true, '']); console.log('  \u2705 [' + id + '] ' + name); }
  else {
    fail++; fails.push('[' + id + '] ' + name + (detail ? ' \u2014 ' + detail : ''));
    rows.push([id, name, false, detail || '']);
    console.log('  \u274c [' + id + '] ' + name + (detail ? ' \u2014 ' + detail : ''));
  }
}
const near = (a, b, tol) => Math.abs(a - b) <= (tol == null ? 1.5 : tol);

// ---------- 页面侧工具 ----------

// 切到某股票的内在估值 Tab
async function gotoIntrinsic(page, symbol) {
  await page.evaluate((sym) => {
    const s = allStocks.find(x => x.symbol === sym);
    if (s) { showDetail(s.id); switchDetailTab('intrinsic'); }
  }, symbol);
  await page.waitForTimeout(700);
}

// 抓取 bizStructureBox 的结构化快照（DOM + 几何）
const snap = (page) => page.evaluate(() => {
  const box = document.getElementById('bizStructureBox');
  if (!box) return { exists: false };
  const txt = el => el ? el.textContent.trim() : null;
  const r = el => { if (!el) return null; const b = el.getBoundingClientRect();
    return { x: b.x, y: b.y, w: b.width, h: b.height, top: b.top, bottom: b.bottom, left: b.left, right: b.right }; };
  const gv = box.querySelector('.bs-growth-v');
  const table = box.querySelector('.bs-table');
  return {
    exists: true,
    html: box.innerHTML,
    text: box.textContent,
    visible: box.offsetHeight > 0 && box.offsetWidth > 0,
    rect: r(box),
    scrollW: box.scrollWidth, clientW: box.clientWidth,
    title: txt(box.querySelector('.section-title')),
    sub: txt(box.querySelector('.bs-sub')),
    empty: txt(box.querySelector('.bs-empty')),
    growth: gv ? {
      k: txt(box.querySelector('.bs-growth-k')),
      v: gv.textContent.trim(),
      cls: gv.className,
      color: getComputedStyle(gv).color,
      meta: txt(box.querySelector('.bs-growth-meta')),
      rect: r(box.querySelector('.bs-growth-row'))
    } : null,
    thead: table ? Array.from(table.querySelectorAll('thead th')).map(th => th.textContent.trim()) : null,
    theadRect: table ? r(table.querySelector('thead tr')) : null,
    body: table ? Array.from(table.querySelectorAll('tbody tr')).map(tr => {
      const tds = Array.from(tr.querySelectorAll('td'));
      const bar = tr.querySelector('.bs-bar');
      const barIn = tr.querySelector('.bs-bar-in');
      return {
        cells: tds.map(td => td.textContent.trim()),
        name: txt(tr.querySelector('.bs-name')),
        income: tds[1] ? tds[1].textContent.trim() : null,
        ratio: tds[2] ? tds[2].querySelector('.bs-mono').textContent.trim() : null,
        margin: tds[3] ? tds[3].textContent.trim() : null,
        rect: r(tr),
        barW: bar ? bar.getBoundingClientRect().width : null,
        barInW: barIn ? barIn.getBoundingClientRect().width : null,
        barInStyle: barIn ? barIn.getAttribute('style') : null,
        barRight: bar ? bar.getBoundingClientRect().right : null
      };
    }) : null,
    sub2: (function () {
      const ss = box.querySelector('.bs-subsection');
      if (!ss) return null;
      return {
        h: txt(ss.querySelector('.bs-sub-h')),
        src: txt(ss.querySelector('.bs-src')),
        drive: txt(ss.querySelector('.bs-drive-text')),
        emptySm: txt(ss.querySelector('.bs-empty-sm')),
        riskH: txt(ss.querySelector('.bs-risk-h')),
        risks: Array.from(ss.querySelectorAll('.bs-risk-list li')).map(li => li.textContent.trim()),
        rect: r(ss)
      };
    })(),
    // 邻居盒（挂载位置校验）
    prevId: box.previousElementSibling ? box.previousElementSibling.id : null,
    nextId: box.nextElementSibling ? box.nextElementSibling.id : null,
    groupHead: (function () {
      const g = box.closest('.detail-group');
      const h = g ? g.querySelector('.detail-group-h') : null;
      return h ? h.textContent.trim() : null;
    })(),
    rvRect: r(document.getElementById('reportValuationBox')),
    peRect: r(document.getElementById('peValuationBox'))
  };
});

// 读全局数据源事实（期望值由数据源现推，不写死）
const truth = (page, sym) => page.evaluate((s) => {
  const seg = (typeof BUSINESS_SEGMENTS !== 'undefined' && BUSINESS_SEGMENTS[s]) || null;
  const qlist = (typeof QUARTERLY_FINANCIALS !== 'undefined' &&
    ((QUARTERLY_FINANCIALS.bySymbol && QUARTERLY_FINANCIALS.bySymbol[s]) || QUARTERLY_FINANCIALS[s])) || [];
  const q = qlist.slice().sort((a, b) => String(b.report_date || '').localeCompare(String(a.report_date || '')))
    .find(x => x && x.yoy_revenue != null) || null;
  const ent = (typeof RESEARCH_REPORTS !== 'undefined' && RESEARCH_REPORTS.bySymbol) ? RESEARCH_REPORTS.bySymbol[s] : null;
  let rep = null;
  if (ent && ent.empty !== true && Array.isArray(ent.reports) && ent.reports.length) {
    const list = ent.reports.filter(Boolean);
    const dated = list.filter(x => x.source && x.source.publishTime)
      .sort((a, b) => String(b.source.publishTime).localeCompare(String(a.source.publishTime)));
    rep = (dated[0] || list.filter(x => !(x.source && x.source.publishTime))[0]) || null;
  }
  return {
    hasSeg: !!seg,
    reportDate: seg ? seg.report_date : null,
    products: seg ? (seg.by_product || []).map(p => ({
      name: p.name,
      incomeYi: (p.income / 1e8).toFixed(1),
      ratioPct: (p.ratio * 100).toFixed(1) + '%',
      ratioNum: p.ratio * 100,
      marginPct: p.profit_margin == null ? '\u2014' : (p.profit_margin * 100).toFixed(1) + '%'
    })) : [],
    yoy: q ? q.yoy_revenue : null,
    qLabel: q ? q.label : null,
    qDate: q ? q.report_date : null,
    repMeta: rep ? [rep.institution || (rep.source || {}).broker || '', rep.period || '', (rep.source || {}).publishTime || '']
      .filter(Boolean).join(' \u00b7 ') : null,
    repRisks: rep && Array.isArray(rep.riskPoints)
      ? rep.riskPoints.filter(x => x != null && String(x).trim() !== '').map(x => String(x).trim()) : []
  };
}, sym);

// ============================================================================
(async () => {
  console.log('=== QA 真渲染回归：核心业务结构与增长概览（bizStructureBox）===');
  console.log('    Edge(Chromium) via playwright-core | ' + URL + ' | 主用例股票 ' + SYM + '\n');

  const browser = await chromium.launch({ executablePath: EDGE, headless: true });
  const page = await browser.newPage({ viewport: { width: 1600, height: 1500 } });

  const jsErrors = [], resErrors = [];
  page.on('pageerror', e => jsErrors.push({ kind: 'pageerror', msg: e.message, stack: String(e.stack || '') }));
  page.on('console', m => {
    if (m.type() !== 'error') return;
    const t = m.text();
    if (/Failed to load resource/i.test(t)) {
      const loc = (typeof m.location === 'function' ? m.location() : null) || {};
      resErrors.push((loc.url || '?') + ' :: ' + t);
    } else jsErrors.push({ kind: 'console', msg: t, stack: '' });
  });

  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(
    () => typeof allStocks !== 'undefined' && Array.isArray(allStocks) && allStocks.length > 0
      && typeof renderBusinessStructure === 'function',
    null, { timeout: 60000 });
  await page.waitForTimeout(2500);

  const errAtLoad = jsErrors.slice();

  // ==========================================================================
  console.log('\n---- C1 模块存在 / 标题 / 挂载位置 ----');
  await gotoIntrinsic(page, SYM);
  const T = await truth(page, SYM);
  let S = await snap(page);

  check('C1.1', '#bizStructureBox 存在于 DOM', S.exists === true);
  check('C1.2', '模块真实可见（offsetW/H > 0）', S.visible === true,
    S.exists ? ('rect=' + JSON.stringify(S.rect)) : 'box 不存在');
  check('C1.3', '标题为「核心业务结构与增长概览」', S.title === '核心业务结构与增长概览', 'got=' + S.title);
  check('C1.4', '副标题为「基于最新财报：' + T.reportDate + '（年报）」',
    S.sub === '基于最新财报：' + T.reportDate + '（年报）', 'got=' + S.sub);
  check('C1.5', '副标题日期与 BUSINESS_SEGMENTS.report_date 一致',
    !!T.reportDate && String(S.sub || '').includes(T.reportDate), 'truth=' + T.reportDate + ' sub=' + S.sub);
  check('C1.6', '紧跟在 #reportValuationBox 之后（DOM 顺序）', S.prevId === 'reportValuationBox', 'prev=' + S.prevId);
  check('C1.7', '下一个兄弟为 #peValuationBox', S.nextId === 'peValuationBox', 'next=' + S.nextId);
  check('C1.8', '位于「分项估值层」detail-group 内',
    !!S.groupHead && S.groupHead.indexOf('分项估值层') === 0, 'groupHead=' + S.groupHead);
  check('C1.9', '几何上位于财报估值下方（top 更大）',
    !!S.rvRect && S.rect.top >= S.rvRect.bottom - 1,
    'biz.top=' + (S.rect && S.rect.top) + ' rv.bottom=' + (S.rvRect && S.rvRect.bottom));

  // ==========================================================================
  console.log('\n---- C2 业务结构表 ----');
  check('C2.1', '表头四列为 业务/产品 | 收入(亿) | 收入占比 | 毛利率',
    JSON.stringify(S.thead) === JSON.stringify(['业务/产品', '收入(亿)', '收入占比', '毛利率']),
    'got=' + JSON.stringify(S.thead));
  check('C2.2', '行数 = BUSINESS_SEGMENTS[' + SYM + '].by_product.length (' + T.products.length + ')',
    !!S.body && S.body.length === T.products.length,
    'dom=' + (S.body ? S.body.length : 'null') + ' truth=' + T.products.length);
  check('C2.3', '预期 4 行（比亚迪年报分部）', T.products.length === 4 && S.body && S.body.length === 4,
    'truth=' + T.products.length);

  const p0 = T.products[0] || {}, b0 = (S.body && S.body[0]) || {};
  check('C2.4', '首行业务名 =「汽车、汽车相关产品及其他产品」',
    b0.name === '汽车、汽车相关产品及其他产品' && b0.name === p0.name, 'got=' + b0.name);
  check('C2.5', '首行收入(亿) = 6486.5（income/1e8 toFixed(1)）',
    b0.income === '6486.5' && b0.income === p0.incomeYi, 'dom=' + b0.income + ' truth=' + p0.incomeYi);
  check('C2.6', '首行收入占比 = 80.7%（ratio*100 toFixed(1)）',
    b0.ratio === '80.7%' && b0.ratio === p0.ratioPct, 'dom=' + b0.ratio + ' truth=' + p0.ratioPct);
  check('C2.7', '首行毛利率 = 20.5%',
    b0.margin === '20.5%' && b0.margin === p0.marginPct, 'dom=' + b0.margin + ' truth=' + p0.marginPct);

  let rowOk = true, rowBad = [];
  (S.body || []).forEach((b, i) => {
    const t = T.products[i] || {};
    const ok = b.name === t.name && b.income === t.incomeYi && b.ratio === t.ratioPct && b.margin === t.marginPct;
    if (!ok) { rowOk = false; rowBad.push('#' + i + ' dom=' + JSON.stringify([b.name, b.income, b.ratio, b.margin]) +
      ' truth=' + JSON.stringify([t.name, t.incomeYi, t.ratioPct, t.marginPct])); }
  });
  check('C2.8', '全部 4 行数值与数据源逐行一致（含降序）', rowOk, rowBad.join(' | '));

  const barsOk = (S.body || []).every(b => b.barW !== null && b.barInW !== null);
  check('C2.9', '每行占比列均含内联占比条 .bs-bar/.bs-bar-in', barsOk);
  let barGeoOk = true, barGeoBad = [];
  (S.body || []).forEach((b, i) => {
    const t = T.products[i] || {};
    const expect = b.barW * Math.max(0, Math.min(100, t.ratioNum)) / 100;
    if (!near(b.barInW, expect, 1.0)) { barGeoOk = false;
      barGeoBad.push('#' + i + ' inW=' + b.barInW.toFixed(2) + ' expect=' + expect.toFixed(2)); }
  });
  check('C2.10', '占比条像素宽度 ≈ ratio×轨道宽（几何校验）', barGeoOk, barGeoBad.join(' | '));
  check('C2.11', '占比条宽度随占比单调递减（首行 > 末行）',
    S.body && S.body[0].barInW > S.body[S.body.length - 1].barInW,
    'first=' + (S.body && S.body[0].barInW) + ' last=' + (S.body && S.body[S.body.length - 1].barInW));

  // ==========================================================================
  console.log('\n---- C3 增长概览行 ----');
  check('C3.1', '存在 .bs-growth-row 且标签为「公司整体营收同比」',
    !!S.growth && S.growth.k === '公司整体营收同比', 'got=' + (S.growth && S.growth.k));
  const expYoy = '\u2212' + Math.abs(T.yoy).toFixed(2) + '%';
  check('C3.2', '同比数值 = ' + expYoy + '（来自 QUARTERLY_FINANCIALS 最新非 null yoy_revenue=' + T.yoy + '）',
    !!S.growth && S.growth.v === expYoy, 'dom=' + (S.growth && S.growth.v) + ' truth=' + T.yoy);
  check('C3.3', '负增长应用 .bs-neg 类', !!S.growth && /\bbs-neg\b/.test(S.growth.cls), 'cls=' + (S.growth && S.growth.cls));
  check('C3.4', '负增长计算色为红 ' + RED + '（像素级）', !!S.growth && S.growth.color === RED,
    'got=' + (S.growth && S.growth.color));
  check('C3.5', '同比出处小字 = 「' + T.qLabel + ' · ' + T.qDate + '」',
    !!S.growth && S.growth.meta === T.qLabel + ' \u00b7 ' + T.qDate, 'got=' + (S.growth && S.growth.meta));

  // ==========================================================================
  console.log('\n---- C4 业务特点与增长驱动 ----');
  check('C4.1', '存在 .bs-subsection 且小标题为「业务特点与增长驱动」',
    !!S.sub2 && S.sub2.h === '业务特点与增长驱动', 'got=' + (S.sub2 && S.sub2.h));
  check('C4.2', '来源研报 = 「' + T.repMeta + '」（RESEARCH_REPORTS 最新 publishTime）',
    !!S.sub2 && S.sub2.src === '来源研报：' + T.repMeta, 'dom=' + (S.sub2 && S.sub2.src) + ' truth=' + T.repMeta);
  check('C4.3', '风险点条数 = ' + T.repRisks.length + '（与 riskPoints 一致）',
    !!S.sub2 && S.sub2.risks.length === T.repRisks.length,
    'dom=' + (S.sub2 && S.sub2.risks.length) + ' truth=' + T.repRisks.length);
  check('C4.4', '风险点文案逐条与数据源一致',
    !!S.sub2 && JSON.stringify(S.sub2.risks) === JSON.stringify(T.repRisks),
    'dom=' + JSON.stringify(S.sub2 && S.sub2.risks));
  check('C4.5', '驱动块内容非空（正文或风险点至少其一，比亚迪应有风险点）',
    !!S.sub2 && ((S.sub2.drive && S.sub2.drive.length > 0) || S.sub2.risks.length > 0),
    'drive=' + (S.sub2 && S.sub2.drive) + ' risks=' + (S.sub2 && S.sub2.risks.length));
  check('C4.6', '驱动正文不泄漏原始 HTML 标签（<footer> 等已清洗/转义）',
    !S.sub2 || !S.sub2.drive || !/<\s*(footer|script|img|div)/i.test(S.sub2.drive),
    'drive=' + (S.sub2 && String(S.sub2.drive).slice(0, 120)));
  // 观察项：比亚迪最新研报 rawText 为单行《相关研究》列表，正文被噪声规则整段判空
  const bydDriveEmpty = !!S.sub2 && !S.sub2.drive && S.sub2.emptySm === '该研报未提供可展示的核心观点摘要';
  console.log('     (观察) 比亚迪驱动正文为空并降级为提示语: ' + bydDriveEmpty +
    ' | emptySm=' + (S.sub2 && S.sub2.emptySm));

  // ==========================================================================
  console.log('\n---- G 几何 / 像素护栏 ----');
  check('G1', '模块无横向溢出（scrollWidth ≤ clientWidth+1）', S.scrollW <= S.clientW + 1,
    'scrollW=' + S.scrollW + ' clientW=' + S.clientW);
  check('G2', '与上方财报估值盒不重叠', !!S.rvRect && S.rect.top >= S.rvRect.bottom - 1);
  check('G3', '与下方 PEG/PE 盒不重叠', !!S.peRect && S.peRect.top >= S.rect.bottom - 1,
    'biz.bottom=' + S.rect.bottom + ' pe.top=' + (S.peRect && S.peRect.top));
  check('G4', '表头与首行不重叠', !!S.theadRect && S.body[0].rect.top >= S.theadRect.bottom - 1,
    'thead.bottom=' + (S.theadRect && S.theadRect.bottom) + ' row0.top=' + S.body[0].rect.top);
  let rowsVisible = (S.body || []).every(b => b.rect.h > 8 && b.rect.w > 100);
  check('G5', '所有数据行有实际高度/宽度（未被裁剪）', rowsVisible,
    JSON.stringify((S.body || []).map(b => [b.rect.w.toFixed(0), b.rect.h.toFixed(0)])));
  let noOverlapRows = true;
  for (let i = 1; i < (S.body || []).length; i++) {
    if (S.body[i].rect.top < S.body[i - 1].rect.bottom - 1) noOverlapRows = false;
  }
  check('G6', '表格各行之间无纵向重叠', noOverlapRows);
  check('G7', '占比条右边界不超出模块右边界',
    (S.body || []).every(b => b.barRight <= S.rect.right + 1),
    'boxRight=' + S.rect.right);
  check('G8', '增长概览行在表格上方（视觉顺序：同比 → 表格）',
    !!S.growth && S.growth.rect.bottom <= S.body[0].rect.top + 1,
    'growth.bottom=' + (S.growth && S.growth.rect.bottom) + ' row0.top=' + S.body[0].rect.top);
  check('G9', '驱动子块在表格下方', !!S.sub2 && S.sub2.rect.top >= S.body[S.body.length - 1].rect.bottom - 1);

  // ---- 截图①：主用例特写 ----
  await page.evaluate(() => {
    const el = document.getElementById('bizStructureBox');
    if (el) el.scrollIntoView({ block: 'center' });
  });
  await page.waitForTimeout(400);
  await page.locator('#bizStructureBox').screenshot({
    path: path.join(QA_DIR, '_shot_biz_structure_main.png')
  });
  console.log('  \ud83d\udcf7 已保存 qa/_shot_biz_structure_main.png（主用例特写）');

  // ==========================================================================
  console.log('\n---- C6 跨股票数据隔离与正确性（' + SYM_OTHER + ' 伊利）----');
  await gotoIntrinsic(page, SYM_OTHER);
  const T2 = await truth(page, SYM_OTHER);
  const S2 = await snap(page);
  check('C6.1', '切换后行数 = 伊利 by_product.length (' + T2.products.length + ')',
    !!S2.body && S2.body.length === T2.products.length,
    'dom=' + (S2.body && S2.body.length) + ' truth=' + T2.products.length);
  check('C6.2', '首行业务名 = 「' + (T2.products[0] || {}).name + '」（液体乳）',
    !!S2.body && S2.body[0].name === (T2.products[0] || {}).name && S2.body[0].name === '液体乳',
    'got=' + (S2.body && S2.body[0].name));
  let rowOk2 = true, bad2 = [];
  (S2.body || []).forEach((b, i) => {
    const t = T2.products[i] || {};
    if (!(b.name === t.name && b.income === t.incomeYi && b.ratio === t.ratioPct && b.margin === t.marginPct)) {
      rowOk2 = false; bad2.push('#' + i + ' dom=' + JSON.stringify([b.name, b.income, b.ratio, b.margin]));
    }
  });
  check('C6.3', '伊利全部行数值与其数据源一致', rowOk2, bad2.join(' | '));
  check('C6.4', '不残留比亚迪业务名（数据隔离）',
    S2.text.indexOf('汽车、汽车相关产品') < 0 && S2.text.indexOf('手机部件') < 0);
  check('C6.5', '副标题换为伊利 report_date=' + T2.reportDate,
    String(S2.sub || '').includes(T2.reportDate), 'sub=' + S2.sub);
  const expYoy2 = '+' + Math.abs(T2.yoy).toFixed(2) + '%';
  check('C6.6', '正增长数值 = ' + expYoy2 + '（yoy=' + T2.yoy + '）',
    !!S2.growth && S2.growth.v === expYoy2, 'got=' + (S2.growth && S2.growth.v));
  check('C6.7', '正增长应用 .bs-pos 且计算色为绿 ' + GREEN + '（像素级，正绿负红）',
    !!S2.growth && /\bbs-pos\b/.test(S2.growth.cls) && S2.growth.color === GREEN,
    'cls=' + (S2.growth && S2.growth.cls) + ' color=' + (S2.growth && S2.growth.color));
  check('C6.8', '伊利驱动块来源研报 = 「' + T2.repMeta + '」',
    !!S2.sub2 && S2.sub2.src === '来源研报：' + T2.repMeta, 'got=' + (S2.sub2 && S2.sub2.src));
  check('C6.9', '伊利驱动正文非空（该股研报可抽出核心观点）',
    !!S2.sub2 && !!S2.sub2.drive && S2.sub2.drive.length > 20,
    'drive=' + (S2.sub2 && String(S2.sub2.drive).slice(0, 60)));
  check('C6.10', '伊利模块同样无横向溢出', S2.scrollW <= S2.clientW + 1,
    'scrollW=' + S2.scrollW + ' clientW=' + S2.clientW);

  // 切回比亚迪：无残留
  await gotoIntrinsic(page, SYM);
  const S1b = await snap(page);
  check('C6.11', '切回比亚迪数据完全复原（首行 + 行数 + 同比）',
    S1b.body.length === 4 && S1b.body[0].name === '汽车、汽车相关产品及其他产品' &&
    S1b.growth.v === expYoy && S1b.text.indexOf('液体乳') < 0,
    'rows=' + S1b.body.length + ' first=' + S1b.body[0].name + ' yoy=' + S1b.growth.v);

  // ==========================================================================
  console.log('\n---- C5 空态 ----');
  await gotoIntrinsic(page, SYM_NOREP);
  const T3 = await truth(page, SYM_NOREP);
  const S3 = await snap(page);
  check('C5.1', SYM_NOREP + ' 有分部数据故表格正常渲染（' + T3.products.length + ' 行）',
    !!S3.body && S3.body.length === T3.products.length && T3.products.length > 0);
  check('C5.2', SYM_NOREP + ' 研报 empty=true → 驱动块显示「暂无研报数据」',
    !!S3.sub2 && S3.sub2.emptySm === '暂无研报数据', 'got=' + (S3.sub2 && S3.sub2.emptySm));
  check('C5.3', '无研报时不显示「来源研报」小字与风险点',
    !!S3.sub2 && !S3.sub2.src && S3.sub2.risks.length === 0);

  await gotoIntrinsic(page, SYM_NOSEG);
  const T4 = await truth(page, SYM_NOSEG);
  const S4 = await snap(page);
  check('C5.4', SYM_NOSEG + ' 在 BUSINESS_SEGMENTS 中确实无数据（前置事实）', T4.hasSeg === false);
  check('C5.5', '无分部数据 → 显示「暂无分部业务数据」', S4.empty === '暂无分部业务数据', 'got=' + S4.empty);
  check('C5.6', '空态下仍保留标题', S4.title === '核心业务结构与增长概览', 'got=' + S4.title);
  check('C5.7', '空态下不渲染表格 / 增长行 / 驱动块',
    S4.body === null && S4.growth === null && S4.sub2 === null,
    'table=' + (S4.body !== null) + ' growth=' + (S4.growth !== null) + ' sub2=' + (S4.sub2 !== null));
  check('C5.8', '空态块可见且无横向溢出', S4.visible && S4.scrollW <= S4.clientW + 1);

  // 运行时抽掉数据 → 空态；恢复 → 复原（验证模块只读、无副作用）
  await gotoIntrinsic(page, SYM);
  const mutate = await page.evaluate((sym) => {
    const backup = BUSINESS_SEGMENTS[sym];
    delete BUSINESS_SEGMENTS[sym];
    const s = allStocks.find(x => x.symbol === sym);
    renderBusinessStructure(s);
    const afterDel = document.querySelector('#bizStructureBox .bs-empty');
    const delTxt = afterDel ? afterDel.textContent.trim() : null;
    BUSINESS_SEGMENTS[sym] = backup;
    renderBusinessStructure(s);
    const rowsBack = document.querySelectorAll('#bizStructureBox .bs-table tbody tr').length;
    // 空入参 / null 入参 不应抛错
    let nullOk = true, nullHtml = null;
    try { renderBusinessStructure(null); nullHtml = document.getElementById('bizStructureBox').innerHTML; }
    catch (e) { nullOk = false; nullHtml = 'THROW: ' + e.message; }
    let emptyObjOk = true;
    try { renderBusinessStructure({}); } catch (e) { emptyObjOk = false; }
    renderBusinessStructure(s);
    const rowsFinal = document.querySelectorAll('#bizStructureBox .bs-table tbody tr').length;
    // 数据源未被模块改写
    const segLen = (BUSINESS_SEGMENTS[sym].by_product || []).length;
    return { delTxt, rowsBack, nullOk, nullHtml, emptyObjOk, rowsFinal, segLen };
  }, SYM);
  check('C5.9', '运行时移除 BUSINESS_SEGMENTS[sym] → 「暂无分部业务数据」',
    mutate.delTxt === '暂无分部业务数据', 'got=' + mutate.delTxt);
  check('C5.10', '恢复数据后重渲染完全复原（4 行）', mutate.rowsBack === 4, 'rows=' + mutate.rowsBack);
  check('C5.11', 'renderBusinessStructure(null) 不抛错并清空容器',
    mutate.nullOk === true && mutate.nullHtml === '', 'html=' + JSON.stringify(mutate.nullHtml));
  check('C5.12', 'renderBusinessStructure({}) 不抛错', mutate.emptyObjOk === true);
  check('C5.13', '模块只读：渲染后数据源 by_product 未被改写（仍 4 项）', mutate.segLen === 4, 'len=' + mutate.segLen);

  // ==========================================================================
  console.log('\n---- C7 XSS 转义安全 ----');
  const xss = await page.evaluate((sym) => {
    window.__xssFired = 0;
    window.__xssHit = function () { window.__xssFired++; };
    const P = '<img src=x onerror="window.__xssHit()">';
    const SC = '<script>window.__xssHit()<\/script>';
    const segBak = JSON.parse(JSON.stringify(BUSINESS_SEGMENTS[sym]));
    const ent = RESEARCH_REPORTS.bySymbol[sym];
    const repBak = JSON.parse(JSON.stringify(ent.reports));

    BUSINESS_SEGMENTS[sym].report_date = '2025-12-31' + SC;
    BUSINESS_SEGMENTS[sym].by_product[0].name = 'EVIL' + P + SC + '"onmouseover="window.__xssHit()';
    // 命中「最新研报」= publishTime 最大的一条
    const dated = ent.reports.filter(r => r.source && r.source.publishTime)
      .sort((a, b) => String(b.source.publishTime).localeCompare(String(a.source.publishTime)));
    const target = dated[0] || ent.reports[0];
    target.riskPoints = ['RISK' + P, 'RISK2' + SC];
    target.institution = 'INST' + P;
    target.coreView = { text: 'CORE' + P + ' 正常观点文本', confidence: 'low' };
    if (target.source) target.source.rawText = 'RAW' + P;

    const s = allStocks.find(x => x.symbol === sym);
    renderBusinessStructure(s);

    const box = document.getElementById('bizStructureBox');
    const res = {
      scriptCount: box.querySelectorAll('script').length,
      imgCount: box.querySelectorAll('img').length,
      onerrorCount: box.querySelectorAll('[onerror]').length,
      onmouseoverCount: box.querySelectorAll('[onmouseover]').length,
      fired: window.__xssFired,
      textHasEvil: box.textContent.indexOf('EVIL<img src=x onerror=') >= 0,
      textHasRisk: box.textContent.indexOf('RISK<img src=x onerror=') >= 0,
      htmlEscaped: box.innerHTML.indexOf('&lt;img src=x onerror=') >= 0,
      rawScriptTagInHtml: /<script/i.test(box.innerHTML),
      firstName: (box.querySelector('.bs-name') || {}).textContent || null,
      subText: (box.querySelector('.bs-sub') || {}).textContent || null
    };
    // 还原
    BUSINESS_SEGMENTS[sym] = segBak;
    ent.reports = repBak;
    renderBusinessStructure(s);
    res.restoredRows = box.querySelectorAll('.bs-table tbody tr').length;
    res.restoredFirst = (box.querySelector('.bs-name') || {}).textContent || null;
    return res;
  }, SYM);
  check('C7.1', '恶意载荷后模块内无 <script> 元素', xss.scriptCount === 0, 'count=' + xss.scriptCount);
  check('C7.2', '模块内无 <img> 元素（img onerror 未被解析）', xss.imgCount === 0, 'count=' + xss.imgCount);
  check('C7.3', '模块内无 [onerror] / [onmouseover] 属性',
    xss.onerrorCount === 0 && xss.onmouseoverCount === 0,
    'onerror=' + xss.onerrorCount + ' onmouseover=' + xss.onmouseoverCount);
  check('C7.4', 'innerHTML 中不含裸 <script 串', xss.rawScriptTagInHtml === false);
  check('C7.5', 'XSS 回调从未被触发（window.__xssFired === 0）', xss.fired === 0, 'fired=' + xss.fired);
  check('C7.6', '业务名恶意串以纯文本呈现（textContent 保留原文）', xss.textHasEvil === true,
    'name=' + String(xss.firstName).slice(0, 80));
  check('C7.7', '风险点恶意串以纯文本呈现', xss.textHasRisk === true);
  check('C7.8', 'innerHTML 中尖括号已实体化为 &lt;', xss.htmlEscaped === true);
  check('C7.9', '还原数据后渲染恢复正常（4 行 + 正确首行）',
    xss.restoredRows === 4 && xss.restoredFirst === '汽车、汽车相关产品及其他产品',
    'rows=' + xss.restoredRows + ' first=' + xss.restoredFirst);

  // ==========================================================================
  console.log('\n---- C8 控制台报错归因 ----');
  const isOurs = (e) => {
    const blob = (e.msg || '') + ' ' + (e.stack || '');
    return /business_structure|bsg[A-Z]|renderBusinessStructure|bizStructureBox/.test(blob);
  };
  const ours = jsErrors.filter(isOurs);
  const others = jsErrors.filter(e => !isOurs(e));
  check('C8.1', '全程无本模块相关 JS 报错（business_structure / bsg* / bizStructureBox）',
    ours.length === 0, ours.map(e => e.kind + ':' + e.msg).join(' | '));
  check('C8.2', '页面加载至内在估值 Tab 期间无 pageerror（含他人改动，仅记录）',
    jsErrors.filter(e => e.kind === 'pageerror').length === 0,
    jsErrors.filter(e => e.kind === 'pageerror').map(e => e.msg).slice(0, 3).join(' | '));
  check('C8.3', '本模块相关资源加载正常（js/business_structure.js 无 404）',
    !resErrors.some(u => /business_structure/.test(u)), resErrors.join(' | '));
  console.log('     (记录) 全部 console/page error 共 ' + jsErrors.length + ' 条，其中本模块 ' + ours.length +
    ' 条，其他 ' + others.length + ' 条');
  others.slice(0, 8).forEach(e => console.log('       · [其他] ' + e.kind + ': ' + String(e.msg).slice(0, 180)));
  resErrors.slice(0, 8).forEach(u => console.log('       · [资源] ' + String(u).slice(0, 180)));

  // ---- 截图②：全量用例总览（比亚迪 分项估值层 上下文）----
  await gotoIntrinsic(page, SYM);
  await page.evaluate(() => {
    const el = document.getElementById('reportValuationBox');
    if (el) el.scrollIntoView({ block: 'start' });
  });
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(QA_DIR, '_shot_biz_structure_full.png'), fullPage: false });
  console.log('  \ud83d\udcf7 已保存 qa/_shot_biz_structure_full.png（全量用例上下文）');

  await browser.close();

  // ==========================================================================
  const total = pass + fail;
  console.log('\n================ 汇总 ================');
  console.log('  断言总数 ' + total + ' | 通过 ' + pass + ' | 失败 ' + fail +
    ' | 通过率 ' + (total ? (pass / total * 100).toFixed(1) : '0') + '%');
  if (fail) { console.log('\n  失败明细：'); fails.forEach(f => console.log('   - ' + f)); }
  fs.writeFileSync(path.join(QA_DIR, '_bs_result.json'),
    JSON.stringify({ pass, fail, total, rows, fails, jsErrors, resErrors }, null, 2), 'utf8');
  console.log('\n  明细已写入 qa/_bs_result.json');
  process.exit(fail === 0 ? 0 : 1);
})().catch(e => { console.error('RUNNER FAIL: ' + (e && e.stack || e)); process.exit(2); });
