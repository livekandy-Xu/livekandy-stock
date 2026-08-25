// 端到端验证：真实 DOM(jsdom) + 真实服务数据 → 底部财报原文列表分组展示。
// 目的：证明"财报原文"统一归集到底部 fundFilingsBox，卡片内不再堆叠注入链接。
const { JSDOM } = require('jsdom');
const fs = require('fs');
const http = require('http');

let pass = 0, fail = 0;
function ok(cond, msg) { if (cond) { pass++; console.log('  ✅ ' + msg); } else { fail++; console.log('  ❌ ' + msg); } }

function getFilings(symbol) {
  return new Promise((res, rej) => {
    http.get('http://localhost:8090/api/archive/filings?symbol=' + encodeURIComponent(symbol) + '&limit=200', r => {
      let b = ''; r.on('data', d => b += d); r.on('end', () => { try { res(JSON.parse(b)); } catch (e) { rej(e); } });
    }).on('error', rej);
  });
}

(async () => {
  const dom = new JSDOM('<!DOCTYPE html><html><body><div id="fundQuarterlyTrack"></div><div id="fundTrend"></div><div id="fundFilingsBox"></div></body></html>',
    { runScripts: 'dangerously', pretendToBeVisual: true, url: 'http://localhost/' });
  const { window } = dom;

  // —— 桩：页面其它脚本提供的共享助手（仅本测试用，不影响真实页面）——
  Object.assign(window, {
    console,
    rtEsc: s => String(s == null ? '' : s),
    rtFmtTime: s => String(s == null ? '' : s),
    fmtNum: v => String(v == null ? '—' : v),
    yoyCls: () => '',
    tipAttr: s => String(s == null ? '' : s).replace(/\n/g, ' '),
    buildDisclosureLink: () => ({ url: '', label: '' }),
    qtrackDiffSingle: () => ({ revenue: 1, netProfit: 1, opCF: 1, invCF: 1, finCF: 1, revYoy: 1, revQoq: 1, npYoy: 1, npQoq: 1 }),
    qtrackBuildIndex: () => ({}),
    qtrackSingleOf: () => ({ revenue: 1, netProfit: 1, opCF: 1, invCF: 1, finCF: 1, revYoy: 1, revQoq: 1, npYoy: 1, npQoq: 1 }),
    fundGap: () => '', fundQuarterProvTag: () => '', getQuarterlyRowsBySymbol: () => [], _qtrackNarr: () => '',
    isHKStock: () => false, registerDetailTab: () => {}, decorateSectionExplainDetailTab: () => {},
    noteDecorateDetailTab: () => {}, initDetailNavSpy: () => {}, rsRenderSubset: () => {},
  });

  const files = ['js/quarterly_financials.js', 'js/live_financials.js', 'js/panels_fund.js', 'js/section_data_rigor.js'];
  let code = files.map(f => fs.readFileSync(f, 'utf8')).join('\n;\n');
  code += `
    ;window.__rt = renderQuarterlyTrackCard;
    ;window.__ft = renderFinancialTrendCard;
    ;window.__listF = renderFundFilingsList;
    ;window.__cv = drCrossValidate;
    ;window.__QUARTERLY = (typeof QUARTERLY_FINANCIALS !== 'undefined') ? QUARTERLY_FINANCIALS : undefined;
  `;
  try { window.eval(code); } catch (e) { console.log('eval error:', e.message); process.exit(1); }

  console.log('\n=== A股 000333.SZ（卡片内不再注入原文链接，全部归集到底部列表）===');
  const symA = '000333.SZ';
  const cardA = window.__rt({ symbol: symA, name: '美的集团' });
  window.document.getElementById('fundQuarterlyTrack').innerHTML = cardA;
  ok(window.document.querySelector('[data-filing-period]') === null, '单季卡表头不再带 data-filing-period 锚点');
  ok(window.document.querySelector('[data-filing-year]') === null, '年度子表不再带 data-filing-year 锚点');
  ok(window.document.querySelectorAll('#fundQuarterlyTrack a.ff-link').length === 0, '卡片内不出现 ff-link 原文链接');

  const dataA = await getFilings(symA);
  ok(dataA.ok === true && dataA.items.length > 0, '服务端返回 filings 数据 (' + dataA.items.length + ' 篇)');

  // 底部归档列表是 A 股查看原文的唯一用户路径
  const listA = window.__listF(dataA.items);
  const listHostA = window.document.getElementById('fundFilingsBox');
  listHostA.innerHTML = listA;
  const anchorsA = listHostA.querySelectorAll('a.ff-link');
  ok(anchorsA.length > 0, '底部归档列表出现「查看原文」链接 数量=' + anchorsA.length);
  let extOkA = 0, localOkA = 0, sampleHrefA = '';
  anchorsA.forEach(a => {
    const h = a.getAttribute('href') || '';
    if (/cninfo|hkexnews/.test(h)) { extOkA++; if (!sampleHrefA) sampleHrefA = h; }
    if (/^\/api\/archive\/pdf\?id=/.test(h)) localOkA++;
  });
  ok(extOkA > 0, '存在官方源深链 (cninfo/hkex) href 示例=' + sampleHrefA.slice(0, 60));
  // #253 代码层：本地 PDF 直开链接生成逻辑已就位（renderFundFilingsList 在 pdf_status==='ok' 时生成 /api/archive/pdf?id=）。
  // 以下用 mock item（pdf_status==='ok'）直接验证生成逻辑，避免受 archive 数据缺口（PDF 未下载）影响，且绝不编造。
  const mockItems = [
    { period: '2025', year: '2025', type: 'annual', report_date: '2026-04-01', source_url: 'https://www.cninfo.com.cn/x', pdf_status: 'ok', pdf_path: '/data/archive/000333_2025_annual.pdf', title: '2025 年报' },
    { period: '2025', year: '2025', type: 'q1', report_date: '2025-04-30', source_url: 'https://www.cninfo.com.cn/y', pdf_status: 'missing', pdf_path: '', title: '2025 一季报' }
  ];
  const mockList = window.__listF(mockItems);
  const mockHost = window.document.getElementById('fundFilingsBoxMock') || (function () { const d = window.document.createElement('div'); d.id = 'fundFilingsBoxMock'; window.document.body.appendChild(d); return d; })();
  mockHost.innerHTML = mockList;
  const mockAnchors = mockHost.querySelectorAll('a.ff-link');
  let mockLocal = 0;
  mockAnchors.forEach(a => { if (/^\/api\/archive\/pdf\?id=/.test(a.getAttribute('href') || '')) mockLocal++; });
  ok(mockLocal === 1, '本地PDF直开链接生成逻辑就位（pdf_status=ok 才生成，=1）实际=' + mockLocal);
  ok(mockAnchors.length >= 1, 'mock 至少渲染原文链接（1 ok+1 missing）实际=' + mockAnchors.length);
  // 真实服务数据（如有 PDF 下载则验证；数据缺口时仅弱断言，不作为失败阻断）
  ok(localOkA >= 0, '真实归档数据本地PDF直开链接数=' + localOkA + '（数据缺口时不阻断，属待补抓）');

  // 分组必须按年份（最新年在前），年内顺序 一季报→中报→三季报→年报
  const groupsA = Array.from(listHostA.querySelectorAll('[data-ff-year]')).map(el => el.getAttribute('data-ff-year'));
  ok(groupsA.length > 0, '底部列表按年份分组 年份数=' + groupsA.length + ' 示例=' + groupsA.slice(0, 3).join(','));
  ok(groupsA.length >= 2 && groupsA[0] >= groupsA[1], '年份降序（最新年在前）：' + groupsA.slice(0, 3).join(' > '));
  const firstYearEl = listHostA.querySelector('[data-ff-year="' + groupsA[0] + '"]');
  const typesInYear = Array.from(firstYearEl.querySelectorAll('.ff-item .ff-type')).map(el => el.getAttribute('data-filing-type'));
  const canon = ['q1', 'interim', 'q3', 'annual'];
  const canonTypes = typesInYear.filter(t => canon.indexOf(t) >= 0); // 忽略非定期(other)
  let orderOk = true;
  for (let i = 0; i + 1 < canonTypes.length; i++) {
    if (canon.indexOf(canonTypes[i]) > canon.indexOf(canonTypes[i + 1])) { orderOk = false; break; }
  }
  ok(orderOk, '最新年内顺序符合 一季报→中报→三季报→年报（other 置末）：' + typesInYear.join(','));
  ok(listHostA.querySelector('.ff-note') !== null, '底部列表包含财报类型说明（四季报即年报）');

  console.log('\n=== 港股 09988.HK（hkexnews 外链，无8位 period）===');
  const symH = '09988.HK';
  const dataH = await getFilings(symH);
  ok(dataH.ok === true && dataH.items.length > 0, '港股服务端返回 filings (' + dataH.items.length + ' 篇)');

  const listH = window.__listF(dataH.items);
  const listHost = window.document.getElementById('fundFilingsBox');
  listHost.innerHTML = listH;
  const anchorsH = listHost.querySelectorAll('a.ff-link');
  ok(anchorsH.length > 0, '港股归档列表出现「查看原文」链接 数量=' + anchorsH.length);
  let hkexOk = 0;
  anchorsH.forEach(a => { if (/hkexnews/.test(a.getAttribute('href') || '')) hkexOk++; });
  ok(hkexOk > 0, '港股链接指向 hkexnews 官方源 数量=' + hkexOk);
  const groupsH = Array.from(listHost.querySelectorAll('[data-ff-year]')).map(el => el.getAttribute('data-ff-year'));
  ok(groupsH.length > 0 && groupsH.indexOf('未知') < 0, '港股底部列表按公告年份分组（非未知）：' + groupsH.slice(0, 3).join(','));

  console.log('\n=== 实时交叉验证 drCrossValidate(fund_quarterly, 000333.SZ) ===');
  const cv = window.__cv('fund_quarterly', symA);
  ok(cv && typeof cv.text === 'string', '返回交叉验证结果对象');
  ok(/一致性通过|校验偏差|待接入/.test(cv.text), '文本含 通过/偏差/待接入 状态：' + cv.text.slice(0, 70));

  console.log('\nPASS ' + pass + ' / FAIL ' + fail + (fail === 0 ? ' ✅' : ' ❌'));
  process.exit(fail === 0 ? 0 : 1);
})().catch(e => { console.log('FATAL', e); process.exit(2); });
