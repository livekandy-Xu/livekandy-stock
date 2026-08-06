'use strict';
/*
 * QA 真实浏览器渲染回归 —— T03（叙事铺开）+ T04（次序与口径统一）
 *   QA：严过关（software-qa-engineer）  |  轮次：R1（最多 2 轮）
 *   驱动：playwright-core + 本机 Edge（Chromium 内核），真实渲染 + DOM 断言
 *   目标页：http://localhost:8090/prototype.html
 *   方案：docs/stockinsight-holistic-data-plan.md 第 8 节 T03/T04 验收标准
 *
 * 用例分组：
 *   A  基础健康（无异常 / 全局函数 / 7 个改动文件加载）
 *   B  T03 · research2 关键风险（>=5 条 / 逐条来源 / 无源兜底句清零）
 *   C  T03 · research2 一致预期摘要（真实数值 + 来源 + note 自洽）
 *   D  T03 · research_track 卖方观点（逐条来源 / 多研报聚合）
 *   E  T03 · panels_sent 新闻关注度结论（来源 / 规避利好利空）
 *   F  T03 · 无源结论扫描（三模块判断性文本无源数 = 0）
 *   G  T04 · ROE 单一口径（同页唯一值 / 不出现 11.9 或 13.7）
 *   H  T04 · intrinsic PB-ROE 口径标注 + 来源徽标
 *   I  T04 · business_structure 零变化（独立 oracle 对拍）
 *   J  T04 · panels_fund 无回归（季度 10 行 / 分部 3 项 / FCF 合法状态 / 图表）
 *   K  横切 · 来源标注全局开关
 *   L  横切 · 优雅降级（无 trendPoints / 无 polarity）
 *   M  横切 · 零回归（主要 tab 依次切换）
 *   N  横切 · 多标的抽样（研报稀少 / 无分部数据）
 *
 * 智能路由：源码 Bug → 工程师；测试脚本 Bug → 自修；全过 → NoOne。
 * 注意：本脚本为新建独立文件，不改动 qa/ 下任何既有文件。
 */

const fs = require('fs');
const path = require('path');
const PW = 'C:/Users/honor/.workbuddy/binaries/node/workspace/node_modules/playwright-core';
const { chromium } = require(PW);

const ROOT = 'D:\\WorkBuddy\\StockInsight';
const QA_DIR = path.join(ROOT, 'qa');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL = 'http://localhost:8090/prototype.html';

const SYM = '002594.SZ';          // 比亚迪：12 份研报 + 分部 + 季报 + 新闻（主验证标的）
const RISK_MIN = 5;               // T03 门禁：关键风险条目下限
const EXP_ROE = 13.24;            // 工程师实测 hxDerive('roe')
const EXP_ROE_SHOW = '13.2';      // 页面显示（1 位小数）
const ROE_FORBID = ['11.9', '13.7'];   // 旧口径残留值，出现即为口径未收口
const EXP_GROWTH = '\u221211.82%';     // U+2212 MINUS SIGN
const EXP_QUARTER_ROWS = 10;
const EXP_SEG_RATIOS = [0.8068, 0.1931, 0.0001];

// 改动的 7 个文件（断言其均被页面加载且无脚本错误）
const CHANGED_FILES = [
  'js/research2.js', 'js/research_track.js', 'js/panels_sent.js',
  'js/intrinsic.js', 'js/panels_fund.js', 'js/business_structure.js', 'js/data_holistic.js'
];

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
  await page.waitForTimeout(900);
}

// ---------- 页面侧通用工具（注入为字符串在 evaluate 内复用） ----------
const HELPERS = `
  var __vis = function (el) {
    return !!(el && (el.offsetWidth > 0 || el.offsetHeight > 0 || el.getClientRects().length));
  };
  var __txt = function (el) { return el ? el.textContent.trim() : null; };
  var __all = function (root, sel) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };
  var __hasProv = function (el) { return !!(el && el.querySelector('.hx-prov, .hx-prov-tag')); };
  var __provText = function (el) {
    if (!el) return '';
    return __all(el, '.hx-prov, .hx-prov-tag').map(function (p) { return p.textContent.trim(); }).join(' || ');
  };
`;

// ---------- 快照：基本面 tab 的 research2 模块（风险 / 一致预期 / ROE） ----------
const snapFundR2 = (page) => page.evaluate(new Function(HELPERS + `
  var narr = document.querySelector('.r2-biz-narr');
  var cons = document.querySelector('.r2-consensus-summary');
  var consBox = document.getElementById('consensusBox');
  var ecBox = document.getElementById('earningsCheckBox');
  var pcBox = document.getElementById('peerCompareBox');

  var riskItems = __all(document, '.r2-biz-risk-li').map(function (li) {
    return {
      text: __txt(li.querySelector('.r2-biz-risk-t')),
      weight: __txt(li.querySelector('.r2-biz-risk-w')),
      hasProv: __hasProv(li),
      provVisible: __all(li, '.hx-prov, .hx-prov-tag').filter(__vis).length,
      provText: __provText(li)
    };
  });

  // 深入商业分析四行（商业模式/盈利画像/增长画像/护城河推断）
  var narrRows = __all(document, '.r2-biz-narr-row').map(function (r) {
    var v = r.querySelector('.r2-biz-narr-v');
    var vText = v ? v.textContent.trim() : '';
    var provT = __provText(r);
    return {
      k: __txt(r.querySelector('.r2-biz-narr-k')),
      v: vText.replace(provT, '').trim(),
      rawV: vText,
      hasProv: __hasProv(r)
    };
  });

  var consKvs = cons ? __all(cons, '.r2-consensus-kv').map(function (e) { return e.textContent.trim(); }) : [];

  return {
    narrExists: !!narr,
    riskListExists: !!document.querySelector('.r2-biz-risk-list'),
    riskItems: riskItems,
    narrRows: narrRows,
    gapTexts: __all(document, '.hx-gap .hx-gap-t').map(function (e) { return e.textContent.trim(); }),
    consExists: !!cons,
    consHead: __txt(document.querySelector('.r2-consensus-h')),
    consKvs: consKvs,
    consHasProv: __hasProv(cons),
    consProvText: __provText(cons),
    consBoxText: consBox ? consBox.textContent : '',
    ecBoxText: ecBox ? ecBox.textContent : '',
    pcBoxText: pcBox ? pcBox.textContent : '',
    fundText: (document.getElementById('mainContent') || {}).textContent || '',
    provCount: __all(document, '.hx-prov').length,
    provTagCount: __all(document, '.hx-prov-tag').length,
    provVisibleCount: __all(document, '.hx-prov, .hx-prov-tag').filter(__vis).length,
    bodyProvOff: document.body.classList.contains('hx-prov-off')
  };
`));

// ---------- 快照：情绪面 tab（research_track 卖方观点 + panels_sent 新闻） ----------
const snapSent = (page) => page.evaluate(new Function(HELPERS + `
  var newsMod = document.getElementById('sentNewsModule');
  var newsText = newsMod ? newsMod.textContent : '';

  // 新闻关注结论块：cap-sub-label「新闻关注结论」+ 紧随的 src-note + prov
  var sentLabel = __all(newsMod || document, '.cap-sub-label').filter(function (e) {
    return e.textContent.indexOf('新闻关注结论') >= 0;
  })[0] || null;
  var sentNote = null, sentProv = 0;
  if (sentLabel) {
    var n = sentLabel.nextElementSibling;
    if (n && n.classList.contains('src-note')) sentNote = n.textContent.trim();
    // 结论块后续兄弟中的 prov chip
    var cur = sentLabel.nextElementSibling;
    while (cur) {
      if (cur.classList && (cur.classList.contains('hx-prov') || cur.classList.contains('hx-prov-tag'))) sentProv++;
      if (cur.querySelectorAll) sentProv += cur.querySelectorAll('.hx-prov, .hx-prov-tag').length;
      cur = cur.nextElementSibling;
    }
  }

  // research_track 核心观点单元格
  var cvCells = __all(document, 'tr.rt-tr-field').filter(function (tr) {
    var th = tr.querySelector('.rt-rowlabel');
    return th && th.textContent.indexOf('核心观点') >= 0;
  }).map(function (tr) {
    return __all(tr, 'td').map(function (td) {
      return { text: td.textContent.trim(), hasProv: __hasProv(td), provText: __provText(td) };
    });
  })[0] || [];

  var consensusEl = document.querySelector('.rt-consensus');
  var consensusProv = 0;
  if (consensusEl) {
    var sib = consensusEl.nextElementSibling;
    while (sib) {
      if (sib.classList && (sib.classList.contains('hx-prov') || sib.classList.contains('hx-prov-tag'))) consensusProv++;
      if (sib.querySelectorAll) consensusProv += sib.querySelectorAll('.hx-prov, .hx-prov-tag').length;
      sib = sib.nextElementSibling;
    }
  }

  return {
    newsExists: !!newsMod,
    newsText: newsText,
    sentLabelExists: !!sentLabel,
    sentNote: sentNote,
    sentProvCount: sentProv,
    cvCells: cvCells,
    consensusExists: !!consensusEl,
    consensusText: consensusEl ? consensusEl.textContent.trim() : '',
    consensusProvCount: consensusProv,
    sentTabText: (document.getElementById('mainContent') || {}).textContent || '',
    provCount: __all(document, '.hx-prov').length,
    provTagCount: __all(document, '.hx-prov-tag').length,
    provVisibleCount: __all(document, '.hx-prov, .hx-prov-tag').filter(__vis).length
  };
`));

// ---------- 快照：内在估值 tab（business_structure 零变化 + PB-ROE） ----------
const snapIntrinsic = (page) => page.evaluate(new Function(HELPERS + `
  var box = document.getElementById('bizStructureBox');
  var tableRows = box ? __all(box, '.bs-table tbody tr').map(function (tr) {
    var tds = __all(tr, 'td');
    return {
      name: __txt(tds[0]), income: __txt(tds[1]),
      ratio: tds[2] ? __txt(tds[2].querySelector('.bs-mono')) : null,
      margin: __txt(tds[3])
    };
  }) : [];
  return {
    bizExists: !!box,
    bizVisible: !!(box && box.offsetHeight > 0),
    tableRows: tableRows,
    growthRow: box ? __txt(box.querySelector('.bs-growth-row')) : null,
    growthK: box ? __txt(box.querySelector('.bs-growth-k')) : null,
    growthV: box ? __txt(box.querySelector('.bs-growth-v')) : null,
    riskCount: box ? __all(box, '.bs-hx-risk-list > li').length : 0,
    driveCount: box ? __all(box, '.bs-hx-drive-li').length : 0,
    mainText: (document.getElementById('mainContent') || {}).textContent || '',
    provCount: __all(document, '.hx-prov').length,
    provTagCount: __all(document, '.hx-prov-tag').length
  };
`));

// ---------- 快照：基本面 tab 的 panels_fund（季度 / 分部 / FCF / 图表） ----------
const snapFund = (page) => page.evaluate(new Function(HELPERS + `
  var qTable = document.querySelector('.qtrack-table');
  var qRows = qTable ? __all(qTable, '.qtrack-row').map(function (r) {
    return __txt(r.querySelector('.qtrack-rowlabel'));
  }) : [];
  var qCols = qTable ? __all(qTable, '.qtrack-head .qtrack-col').map(function (c) { return c.textContent.trim(); }) : [];

  var segRows = __all(document, '.bs-row').map(function (r) {
    return {
      name: __txt(r.querySelector('.bs-name')),
      ratio: __txt(r.querySelector('.bs-ratio')),
      margin: __txt(r.querySelector('.bs-margin'))
    };
  });

  var fcf = document.getElementById('fundFCF');
  var canvases = __all(document, '#mainContent canvas, #mainContent svg').length;

  return {
    qTableExists: !!qTable,
    qRowLabels: qRows,
    qCols: qCols,
    segRows: segRows,
    fcfExists: !!fcf,
    fcfText: fcf ? fcf.textContent.trim() : '',
    fcfHasGap: !!(fcf && fcf.querySelector('.hx-gap')),
    fcfGapText: fcf && fcf.querySelector('.hx-gap .hx-gap-t') ? fcf.querySelector('.hx-gap .hx-gap-t').textContent.trim() : '',
    fcfHasChart: !!(fcf && fcf.querySelector('svg')),
    fcfBarCount: fcf ? __all(fcf, 'svg rect').length : 0,
    fcfPlaceholder: fcf && fcf.querySelector('.placeholder-empty') ? fcf.querySelector('.placeholder-empty').textContent.trim() : '',
    chartCount: canvases,
    gapTexts: __all(document, '.hx-gap .hx-gap-t').map(function (e) { return e.textContent.trim(); }),
    mainText: (document.getElementById('mainContent') || {}).textContent || '',
    mainLen: ((document.getElementById('mainContent') || {}).textContent || '').length
  };
`));

// ---------- ROE 全页扫描：抓取所有「ROE 标签 + 百分数」展示点 ----------
const scanRoe = (page) => page.evaluate(new Function(HELPERS + `
  var hits = [];
  var els = __all(document.getElementById('mainContent') || document, '*');
  els.forEach(function (el) {
    if (el.children.length > 4) return;                 // 只看接近叶子的展示单元
    var t = (el.textContent || '').replace(/\\s+/g, ' ').trim();
    if (!t || t.length > 260) return;
    if (t.indexOf('ROE') < 0) return;
    // 形如「ROE 13.24%」「ROE≈13.2%」「ROE：13.2%」「ROE 优秀（11.9%）」
    var re = /ROE[^0-9%]{0,10}(-?\\d+(?:\\.\\d+)?)\\s*%/g;
    var m;
    while ((m = re.exec(t)) !== null) {
      // 剔除误报：公式说明「V=BVPS×(ROE/r)²，r=10%」中的 r（要求回报率），
      // 判据：ROE 与数值之间的间隔含 / ) ² 或 「r=」，说明该百分数不是 ROE 本身
      var gap = m[0].slice(3, m[0].length - (m[1].length + 1));
      if (/[\\/)\\u00b2]|r\\s*=/.test(gap)) continue;
      hits.push({ raw: m[0], value: m[1], ctx: t.slice(0, 90), tag: el.className || el.tagName });
    }
  });
  // 去重（同一数值 + 同一上下文只记一次）
  var seen = {}, out = [];
  hits.forEach(function (h) {
    var k = h.value + '|' + h.ctx;
    if (seen[k]) return; seen[k] = 1; out.push(h);
  });
  return out;
`));

// ---------- 独立 oracle：business_structure 期望值（不调用被测函数） ----------
const oracleBiz = (page, sym) => page.evaluate(function (s) {
  var num = function (v) { if (v == null || v === '') return null; var n = Number(v); return isFinite(n) ? n : null; };
  var yi = function (v) { var n = num(v); return n === null ? '\u2014' : (n / 1e8).toFixed(1); };
  var pct = function (v) { var n = num(v); return n === null ? '\u2014' : (n * 100).toFixed(1) + '%'; };
  var seg = (typeof BUSINESS_SEGMENTS !== 'undefined' && BUSINESS_SEGMENTS) ? BUSINESS_SEGMENTS[s] : null;
  var list = (seg && Array.isArray(seg.by_product)) ? seg.by_product.slice() : [];
  list = list.filter(function (it) { return it && typeof it === 'object'; })
    .sort(function (a, b) {
      var ia = num(a.income), ib = num(b.income);
      return (ib === null ? -Infinity : ib) - (ia === null ? -Infinity : ia);
    });
  var products = list.map(function (p) {
    return { name: p.name || '\u2014', income: yi(p.income), ratio: pct(p.ratio), margin: pct(p.profit_margin) };
  });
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
    if (n === null) return '\u2014';
    var sign = n > 0 ? '+' : (n < 0 ? '\u2212' : '');
    return sign + Math.abs(n).toFixed(2) + '%';
  };
  return {
    products: products,
    growth: yv === null ? '\u2014' : sp(yv),
    growthMeta: hit ? [hit.label || '', hit.report_date || ''].filter(Boolean).join(' \u00b7 ') : '',
    quarterCount: q.length,
    segRaw: seg ? (seg.by_industry && seg.by_industry.length ? seg.by_industry : (seg.by_product || [])).map(function (x) {
      return { name: x.name, ratio: x.ratio };
    }) : []
  };
}, sym);

// =====================================================================
(async function main() {
  console.log('\n================ QA \u00b7 T03+T04 \u771f\u5b9e\u6d4f\u89c8\u5668\u6e32\u67d3\u56de\u5f52\uff08R1\uff09 ================');
  console.log('\u76ee\u6807\uff1a' + URL + '   \u4e3b\u6807\u7684\uff1a' + SYM + '\n');

  const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ['--force-device-scale-factor=1'] });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1200 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();

  const pageErrors = [];
  const consoleErrors = [];
  const failedReq = [];
  page.on('pageerror', e => pageErrors.push(String(e && e.message ? e.message : e)));
  page.on('console', m => { if (m.type() === 'error') consoleErrors.push(m.text()); });
  page.on('response', r => { if (r.status() >= 400) failedReq.push(r.status() + ' ' + r.url()); });

  const shots = [];
  const shot = async (sel, name) => {
    const p = path.join(QA_DIR, '_shot_t03t04_' + name + '.png');
    try {
      const el = sel ? await page.$(sel) : null;
      if (el) await el.screenshot({ path: p }); else await page.screenshot({ path: p });
      shots.push(p);
    } catch (e) { info('\u622a\u56fe\u5931\u8d25 ' + name + ': ' + e.message); }
  };

  // 保证开关初始为开
  await page.goto(URL, { waitUntil: 'load', timeout: 60000 });
  await page.evaluate(function () { try { localStorage.setItem('stockinsight_provenance', '1'); } catch (e) {} });
  const resp = await page.goto(URL, { waitUntil: 'load', timeout: 60000 });
  await page.waitForTimeout(2400);

  // ==================================================================
  console.log('\n[A] \u57fa\u7840\u5065\u5eb7');
  check('A1', 'HTTP 200 \u52a0\u8f7d\u6210\u529f', resp && resp.status() === 200, resp ? ('status=' + resp.status()) : 'no response');
  check('A2', '\u9875\u9762\u52a0\u8f7d\u540e\u65e0\u672a\u6355\u83b7\u5f02\u5e38\uff08pageerror=0\uff09', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));
  const fatal1 = consoleErrors.filter(t => !/favicon|Failed to load resource/i.test(t));
  check('A3', 'console \u65e0\u81f4\u547d\u9519\u8bef', fatal1.length === 0, fatal1.slice(0, 3).join(' | '));

  const coreFns = ['hxFacts', 'hxDerive', 'hxSynthesizeRisks', 'hxNewsSentiment', 'hxProvTags', 'hxRenderGap'];
  const fnTypes = await page.evaluate(function (names) {
    var o = {};
    names.forEach(function (n) { try { o[n] = typeof window[n]; } catch (e) { o[n] = 'undefined'; } });
    return o;
  }, coreFns.concat([
    'hxTrendOf', 'hxProvTag', 'hxSetProvEnabled', 'hxIsProvEnabled', 'hxSummarizeDrivers',
    'r2Roe', 'r2Gap', 'r2Prov', 'rtReportSrc', 'rtConsensusHTML',
    'ivRoe', 'ivRoeCaliber', 'ivRoeProvTag',
    'getQuarterlyRowsBySymbol', 'fundQuarterProvTag', 'fundSegmentsFacts', 'fundGap',
    'bsgLatestQuarterWithYoy'
  ]));
  coreFns.forEach(function (n, i) {
    check('A' + (4 + i), n + ' \u4e3a function', fnTypes[n] === 'function', 'typeof=' + fnTypes[n]);
  });
  const newFns = ['r2Roe', 'rtReportSrc', 'ivRoe', 'ivRoeCaliber', 'ivRoeProvTag',
    'getQuarterlyRowsBySymbol', 'fundQuarterProvTag', 'fundSegmentsFacts', 'fundGap'];
  const missNew = newFns.filter(n => fnTypes[n] !== 'function');
  check('A10', 'T03/T04 \u65b0\u589e\u51fd\u6570\u5747\u5c31\u4f4d\uff089 \u4e2a\uff09', missNew.length === 0, '\u7f3a\u5931: ' + missNew.join(','));

  // 7 个改动文件均被加载且 HTTP 正常
  const loaded = await page.evaluate(function (files) {
    var srcs = Array.prototype.slice.call(document.querySelectorAll('script[src]'))
      .map(function (s) { return s.getAttribute('src'); });
    var perf = performance.getEntriesByType('resource').map(function (e) { return e.name; });
    return files.map(function (f) {
      return { f: f, inHtml: srcs.indexOf(f) >= 0, fetched: perf.some(function (u) { return u.indexOf(f) >= 0; }) };
    });
  }, CHANGED_FILES);
  const notLoaded = loaded.filter(x => !x.inHtml || !x.fetched);
  check('A11', '7 \u4e2a\u6539\u52a8\u6587\u4ef6\u5747\u5df2\u5f15\u5165\u5e76\u6210\u529f\u62c9\u53d6', notLoaded.length === 0,
    JSON.stringify(notLoaded));
  const badJs = failedReq.filter(u => /\.js(\?|$)/.test(u));
  check('A12', '\u65e0 JS \u8d44\u6e90\u52a0\u8f7d\u5931\u8d25\uff08>=400\uff09', badJs.length === 0, badJs.slice(0, 3).join(' | '));

  // T04 地基：hxBuildOneQuarter 的 fact.value.raw
  const rawProbe = await page.evaluate(function (sym) {
    var f = hxFacts(sym);
    var q0 = f && f.quarters && f.quarters.length ? f.quarters[0] : null;
    var v = q0 && q0.value ? q0.value : null;
    return {
      hasQuarters: !!(f && f.quarters && f.quarters.length),
      hasRaw: !!(v && v.raw && typeof v.raw === 'object'),
      rawKeys: v && v.raw ? Object.keys(v.raw).length : 0,
      keptKeys: v ? Object.keys(v).filter(function (k) { return k !== 'raw'; }).length : 0
    };
  }, SYM);
  check('A13', 'hxBuildOneQuarter fact.value \u8ffd\u52a0 raw\uff08\u53ea\u589e\u4e0d\u6539\uff09',
    rawProbe.hasRaw && rawProbe.keptKeys > 3,
    JSON.stringify(rawProbe));
  info('quarters[0].value: \u539f\u6709\u5b57\u6bb5 ' + rawProbe.keptKeys + ' \u4e2a + raw(' + rawProbe.rawKeys + ' \u5b57\u6bb5)');

  // ==================================================================
  console.log('\n[B] T03 \u00b7 research2 \u5173\u952e\u98ce\u9669\uff08\u65e0\u6e90\u7ed3\u8bba\u6e05\u96f6\uff09');
  await gotoTab(page, SYM, 'fund');
  let r2 = await snapFundR2(page);
  check('B1', '\u300c\u6df1\u5165\u5546\u4e1a\u5206\u6790\u300d\u5757\u5b58\u5728', r2.narrExists);
  check('B2', '\u5173\u952e\u98ce\u9669\u5217\u8868\uff08.r2-biz-risk-list\uff09\u5b58\u5728', r2.riskListExists,
    'gap=' + JSON.stringify(r2.gapTexts));
  check('B3', '\u5173\u952e\u98ce\u9669\u6761\u76ee >= ' + RISK_MIN + ' \u6761',
    r2.riskItems.length >= RISK_MIN, '\u5b9e\u9645 ' + r2.riskItems.length + ' \u6761');
  const riskNoProv = r2.riskItems.filter(x => !x.hasProv);
  check('B4', '\u6bcf\u6761\u98ce\u9669\u5747\u5e26\u6765\u6e90\u6807\u7b7e',
    r2.riskItems.length > 0 && riskNoProv.length === 0,
    '\u7f3a\u6e90 ' + riskNoProv.length + ' \u6761: ' + riskNoProv.slice(0, 3).map(x => x.text).join(' / '));
  const riskEmpty = r2.riskItems.filter(x => !x.text || x.text.length < 3);
  check('B5', '\u6bcf\u6761\u98ce\u9669\u6b63\u6587\u975e\u7a7a', riskEmpty.length === 0, '\u7a7a ' + riskEmpty.length + ' \u6761');
  const riskProvVisible = r2.riskItems.filter(x => x.provVisible > 0);
  check('B6', '\u98ce\u9669\u6765\u6e90\u6807\u7b7e\u5b9e\u9645\u53ef\u89c1\uff08\u975e display:none\uff09',
    riskProvVisible.length === r2.riskItems.length,
    '\u53ef\u89c1 ' + riskProvVisible.length + '/' + r2.riskItems.length);

  const banned = '\u672a\u89c1\u663e\u8457\u7ed3\u6784\u6027\u98ce\u9669';
  check('B7', '\u57fa\u672c\u9762 tab \u6587\u672c\u4e0d\u5b58\u5728\u300c' + banned + '\u300d',
    (r2.fundText || '').indexOf(banned) < 0, '\u547d\u4e2d\u65e0\u6e90\u515c\u5e95\u53e5');

  const synth = await page.evaluate(function (sym) {
    var l = hxSynthesizeRisks(hxFacts(sym), { window: '12m', minWeight: 1, maxItems: 12 });
    return { n: l.length, noSrc: l.filter(function (c) { return !c.basedOn || !c.basedOn.length; }).length,
      top: l.slice(0, 3).map(function (c) { return c.text.slice(0, 24) + '(\u00d7' + c.weight + ')'; }) };
  }, SYM);
  check('B8', 'L3 hxSynthesizeRisks \u8fd4\u56de >= ' + RISK_MIN + ' \u6761', synth.n >= RISK_MIN, '\u5b9e\u9645 ' + synth.n);
  check('B9', 'L3 \u98ce\u9669\u6761\u76ee\u5747\u643a\u5e26 basedOn\uff08\u65e0\u6e90\u6761\u76ee=0\uff09', synth.noSrc === 0, '\u65e0\u6e90 ' + synth.noSrc + ' \u6761');

  // 空数据路径：全空 → r2Gap(['riskPoints'])
  const gapProbe = await page.evaluate(function () {
    var fake = { symbol: 'TEST', reports: [], quarters: [], news: null, segments: null };
    return {
      risks: hxSynthesizeRisks(fake, { window: '12m', minWeight: 1 }).length,
      gapHtml: (typeof r2Gap === 'function') ? r2Gap(['riskPoints']) : hxRenderGap(['riskPoints'])
    };
  });
  check('B10', '\u5168\u7a7a\u65f6 r2Gap([riskPoints]) \u8f93\u51fa\u300c\u6570\u636e\u5f85\u8865\u5145\uff08\u7f3a\uff1a\u7814\u62a5\u98ce\u9669\u70b9\uff09\u300d',
    /\u6570\u636e\u5f85\u8865\u5145\uff08\u7f3a\uff1a.*\u7814\u62a5\u98ce\u9669\u70b9/.test(gapProbe.gapHtml || '') && gapProbe.risks === 0,
    'risks=' + gapProbe.risks + ' html=' + String(gapProbe.gapHtml).slice(0, 120));
  info('\u98ce\u9669 TOP3: ' + synth.top.join(' | ') + '\uff08\u6e32\u67d3 ' + r2.riskItems.length + ' \u6761 / L3 ' + synth.n + ' \u6761\uff09');

  // ==================================================================
  console.log('\n[C] T03 \u00b7 \u4e00\u81f4\u9884\u671f\u6458\u8981');
  check('C1', '\u300c\u4e00\u81f4\u9884\u671f\u6458\u8981\u300d\u5757\u5b58\u5728', r2.consExists && /\u4e00\u81f4\u9884\u671f\u6458\u8981/.test(r2.consHead || ''),
    'head=' + r2.consHead);
  const consText = r2.consKvs.join(' | ');
  check('C2', '\u542b\u771f\u5b9e\u4e00\u81f4\u76ee\u6807\u4ef7\u6570\u503c\uff08126.38\uff09', /126\.38/.test(consText), 'kvs=' + consText);
  check('C3', '\u542b\u9884\u671f\u7a7a\u95f4\u5b57\u6bb5', /\u9884\u671f\u7a7a\u95f4/.test(consText), 'kvs=' + consText);
  check('C4', '\u4e00\u81f4\u9884\u671f\u5757\u5e26\u6765\u6e90\u6807\u7b7e', r2.consHasProv, 'prov=' + r2.consProvText);

  const consFacts = await page.evaluate(function (sym) {
    var f = hxFacts(sym);
    var c = f && f.consensus;
    return c ? {
      tp: c.targetPrice ? c.targetPrice.value : null,
      up: c.upside ? c.upside.value : null,
      lastUpdated: c.lastUpdated || null,
      hasSrc: !!(c.targetPrice && c.targetPrice.source)
    } : null;
  }, SYM);
  check('C5', 'facts.consensus.targetPrice \u4e0e\u9875\u9762\u663e\u793a\u4e00\u81f4',
    consFacts && consFacts.tp != null && consText.indexOf(String(consFacts.tp.toFixed ? consFacts.tp.toFixed(2) : consFacts.tp)) >= 0,
    JSON.stringify(consFacts));

  // note 自洽：不得再宣称「一致预期数据源（尚）未接入 / 待接入」这类全称否定
  const contradictions = await page.evaluate(function () {
    var bad = [];
    var pats = [
      /\u4e00\u81f4\u9884\u671f\u6570\u636e\u6e90\u5f85\u63a5\u5165/,
      /\u4e00\u81f4\u9884\u671f\u6570\u636e\u6e90\u672a\u63a5\u5165/,
      /\u5c1a\u672a\u63a5\u5165\u4e00\u81f4\u9884\u671f\u6570\u636e\u6e90/,
      /\u672a\u63a5\u5165\u4e00\u81f4\u9884\u671f\u6570\u636e\u6e90/
    ];
    var main = document.getElementById('mainContent');
    Array.prototype.slice.call(main.querySelectorAll('.note, .src-note, .placeholder-empty')).forEach(function (el) {
      var t = el.textContent.replace(/\s+/g, ' ').trim();
      pats.forEach(function (p) { if (p.test(t)) bad.push(t.slice(0, 140)); });
    });
    return bad;
  });
  check('C6', '\u9875\u9762 note \u4e0d\u518d\u5ba3\u79f0\u300c\u4e00\u81f4\u9884\u671f\u6570\u636e\u6e90\u672a/\u5f85\u63a5\u5165\u300d\uff08\u4e0e\u5df2\u6e32\u67d3\u76ee\u6807\u4ef7\u81ea\u76f8\u77db\u76fe\uff09',
    contradictions.length === 0, contradictions.slice(0, 2).join(' \u2551 '));
  // 关联文件（section_explain.js）：板块说明抽屉同样宣称「尚未接入一致预期数据源」
  const seContradiction = await page.evaluate(function () {
    if (typeof SECTION_EXPLAIN === 'undefined' || !SECTION_EXPLAIN.consensus) return null;
    var e = SECTION_EXPLAIN.consensus;
    var joined = [e.logic, e.purpose, e.value].join(' ');
    var hit = /\u5c1a\u672a\u63a5\u5165\u4e00\u81f4\u9884\u671f\u6570\u636e\u6e90|\u4e00\u81f4\u9884\u671f\u6570\u636e\u6e90\u5f85\u63a5\u5165/.test(joined);
    return { hit: hit, snippet: hit ? joined.match(/.{0,40}\u4e00\u81f4\u9884\u671f\u6570\u636e\u6e90.{0,20}/)[0] : '' };
  });
  check('C7', '\u677f\u5757\u8bf4\u660e\u62bd\u5c49\uff08SECTION_EXPLAIN.consensus\uff09\u4e0d\u518d\u5ba3\u79f0\u300c\u5c1a\u672a\u63a5\u5165\u4e00\u81f4\u9884\u671f\u6570\u636e\u6e90\u300d',
    seContradiction && seContradiction.hit === false,
    seContradiction ? seContradiction.snippet : 'SECTION_EXPLAIN.consensus \u7f3a\u5931');
  info('\u4e00\u81f4\u9884\u671f: ' + consText);
  await shot('#consensusBox', 'consensus');

  // ==================================================================
  console.log('\n[D] T03 \u00b7 research_track \u5356\u65b9\u89c2\u70b9');
  await gotoTab(page, SYM, 'sent');
  let st = await snapSent(page);
  check('D1', 'research_track \u5171\u8bc6\u884c\uff08.rt-consensus\uff09\u5b58\u5728', st.consensusExists, st.consensusText.slice(0, 80));
  check('D2', 'rtConsensusHTML \u8ffd\u52a0\u4e86 hxProvTags \u6765\u6e90', st.consensusProvCount > 0,
    'prov=' + st.consensusProvCount);
  check('D3', '\u6838\u5fc3\u89c2\u70b9\u884c\u5b58\u5728\u4e14\u6709\u5355\u5143\u683c', st.cvCells.length > 0, '\u5355\u5143\u683c ' + st.cvCells.length);
  const cvWithText = st.cvCells.filter(c => c.text && c.text.length > 4);
  const cvNoProv = cvWithText.filter(c => !c.hasProv);
  check('D4', '\u6bcf\u4e2a\u6709\u5185\u5bb9\u7684\u6838\u5fc3\u89c2\u70b9\u5355\u5143\u683c\u5747\u6302\u6765\u6e90\u6807\u7b7e',
    cvWithText.length > 0 && cvNoProv.length === 0,
    '\u7f3a\u6e90 ' + cvNoProv.length + '/' + cvWithText.length + ': ' + cvNoProv.slice(0, 2).map(c => c.text.slice(0, 30)).join(' / '));

  const rtSrc = await page.evaluate(function (sym) {
    // 数据源真相：js/research_reports.js 的全局 RESEARCH_REPORTS.bySymbol（见 research_track.js:166）
    var e = (typeof RESEARCH_REPORTS !== 'undefined' && RESEARCH_REPORTS.bySymbol)
      ? RESEARCH_REPORTS.bySymbol[sym] : null;
    var reports = (e && e.reports) ? e.reports : [];
    var srcs = reports.map(function (r) { return rtReportSrc(r); }).filter(Boolean);
    var refs = {};
    srcs.forEach(function (x) { if (x && x.ref) refs[x.ref] = 1; });
    var html = (typeof rtConsensusHTML === 'function') ? rtConsensusHTML(sym, e && e.consensus, reports) : '';
    return {
      reportCount: reports.length, srcCount: srcs.length, distinctRefs: Object.keys(refs).length,
      sample: srcs.slice(0, 3).map(function (x) { return x.ref; }),
      htmlHasProv: /hx-prov/.test(html)
    };
  }, SYM);
  check('D5', 'rtReportSrc \u4e3a\u6bcf\u7bc7\u7814\u62a5\u751f\u6210\u5408\u6cd5\u6765\u6e90\uff08\u975e\u4ec5 reports[0]\uff09',
    rtSrc.srcCount === rtSrc.reportCount && rtSrc.reportCount > 1,
    'reports=' + rtSrc.reportCount + ' srcs=' + rtSrc.srcCount);
  check('D6', '\u6765\u6e90\u6570 > 1\uff08\u591a\u673a\u6784\u805a\u5408\uff09', rtSrc.distinctRefs > 1,
    'distinct=' + rtSrc.distinctRefs + ' \u6837\u4f8b: ' + rtSrc.sample.join(' / '));
  check('D7', 'rtConsensusHTML \u8f93\u51fa\u542b hx-prov \u6807\u8bb0', rtSrc.htmlHasProv === true);
  const collapsed = st.cvCells.filter(c => /\u7b49\s*\d+\s*\u4efd/.test(c.provText || ''));
  check('D8', '\u5b58\u5728\u591a\u6e90\u6298\u53e0\u6216\u591a\u4e2a\u72ec\u7acb\u6765\u6e90\u6807\u7b7e',
    collapsed.length > 0 || rtSrc.distinctRefs > 1,
    '\u6298\u53e0 ' + collapsed.length + ' / distinct ' + rtSrc.distinctRefs);
  info('\u5356\u65b9: \u7814\u62a5 ' + rtSrc.reportCount + ' \u4efd / \u53bb\u91cd\u673a\u6784\u6765\u6e90 ' + rtSrc.distinctRefs + ' \u4e2a');

  // ==================================================================
  console.log('\n[E] T03 \u00b7 panels_sent \u65b0\u95fb\u5173\u6ce8\u5ea6\u7ed3\u8bba');
  check('E1', '#sentNewsModule \u5b58\u5728', st.newsExists);
  check('E2', '\u300c\u65b0\u95fb\u5173\u6ce8\u7ed3\u8bba\u300d\u5757\u5b58\u5728', st.sentLabelExists, 'label missing');
  check('E3', '\u7ed3\u8bba\u5757\u542b\u300c\u5173\u6ce8\u5ea6\u300d\u8868\u8ff0', /\u5173\u6ce8\u5ea6/.test(st.sentNote || ''), 'note=' + st.sentNote);
  check('E4', '\u7ed3\u8bba\u5757\u5e26\u6765\u6e90\u6807\u7b7e', st.sentProvCount > 0, 'prov=' + st.sentProvCount);
  check('E5', '\u7ed3\u8bba\u5757\u6807\u6ce8\u7f6e\u4fe1\u5ea6', /\u7f6e\u4fe1\u5ea6\uff1a(low|medium|high)/.test(st.sentNote || ''), 'note=' + st.sentNote);
  const BAD_WORDS = /\u5229\u597d|\u5229\u7a7a/;
  check('E6', '\u65b0\u95fb\u6a21\u5757\u533a\u57df\u4e0d\u51fa\u73b0\u300c\u5229\u597d\u300d\u300c\u5229\u7a7a\u300d',
    !BAD_WORDS.test(st.newsText || ''),
    '\u547d\u4e2d\u7247\u6bb5: ' + (st.newsText || '').split(/\s+/).filter(w => BAD_WORDS.test(w)).slice(0, 3).join(' / '));
  const nsRaw = await page.evaluate(function (sym) {
    var ns = hxNewsSentiment(hxFacts(sym));
    return { text: ns.text, conf: ns.confidence, pol: ns.polarity, src: (ns.basedOn || []).length, avail: ns.available };
  }, SYM);
  check('E7', 'hxNewsSentiment \u8fd4\u56de\u5e26\u6765\u6e90\u4e14 confidence=low', nsRaw.src > 0 && nsRaw.conf === 'low',
    JSON.stringify(nsRaw));
  check('E8', 'hxNewsSentiment \u6587\u6848\u65e0\u786c\u5224\u5b9a\u8bcd', !/\u5229\u597d|\u5229\u7a7a|\u770b\u591a|\u770b\u7a7a|\u504f\u6b63\u9762|\u504f\u8d1f\u9762/.test(nsRaw.text || ''),
    'text=' + nsRaw.text);
  info('\u65b0\u95fb\u7ed3\u8bba: ' + nsRaw.text + '\uff08conf=' + nsRaw.conf + ' src=' + nsRaw.src + '\uff09');
  await shot('#sentNewsModule', 'news');

  // ==================================================================
  console.log('\n[F] T03 \u00b7 \u65e0\u6e90\u7ed3\u8bba\u626b\u63cf\uff08\u4e09\u6a21\u5757\uff09');
  // F1 research2 深入商业分析：判断性行（非「数据缺失」「待研判」）必须有源
  const narrConclusive = r2.narrRows.filter(r => r.v && !/\u6570\u636e\u7f3a\u5931|\u5f85\u7814\u5224|^\u2014$/.test(r.v));
  const narrNoSrc = narrConclusive.filter(r => !r.hasProv);
  check('F1', 'r2BizNarrative \u5224\u65ad\u6027\u884c\u65e0\u6e90\u6570 = 0',
    narrConclusive.length > 0 && narrNoSrc.length === 0,
    '\u65e0\u6e90 ' + narrNoSrc.length + '/' + narrConclusive.length + ': ' +
    narrNoSrc.map(r => r.k + '=' + (r.v || '').slice(0, 26)).join(' / '));
  check('F2', 'r2BizNarrative \u98ce\u9669\u6761\u76ee\u65e0\u6e90\u6570 = 0', riskNoProv.length === 0, '\u65e0\u6e90 ' + riskNoProv.length);
  check('F3', 'research_track \u6838\u5fc3\u89c2\u70b9\u65e0\u6e90\u6570 = 0', cvNoProv.length === 0, '\u65e0\u6e90 ' + cvNoProv.length);
  check('F4', 'panels_sent \u5173\u6ce8\u5ea6\u7ed3\u8bba\u65e0\u6e90\u6570 = 0',
    !st.sentLabelExists || st.sentProvCount > 0, 'prov=' + st.sentProvCount);
  const totalNoSrc = narrNoSrc.length + riskNoProv.length + cvNoProv.length +
    ((st.sentLabelExists && st.sentProvCount === 0) ? 1 : 0);
  check('F5', '\u4e09\u6a21\u5757\u65e0\u6e90\u7ed3\u8bba\u603b\u6570 = 0', totalNoSrc === 0, '\u603b\u8ba1 ' + totalNoSrc + ' \u6761');
  info('\u65e0\u6e90\u626b\u63cf: \u5546\u4e1a\u5206\u6790 ' + narrConclusive.length + ' \u884c / \u98ce\u9669 ' + r2.riskItems.length +
    ' \u6761 / \u6838\u5fc3\u89c2\u70b9 ' + cvWithText.length + ' \u6761 \u2192 \u65e0\u6e90 ' + totalNoSrc);

  // ==================================================================
  console.log('\n[G] T04 \u00b7 ROE \u5355\u4e00\u53e3\u5f84');
  const roeCore = await page.evaluate(function (sym) {
    var f = hxFacts(sym);
    var d = hxDerive(f, 'roe');
    var s = allStocks.find(function (x) { return x.symbol === sym; });
    return {
      derive: d ? d.value : null,
      deriveSrc: d && d.source ? d.source.ref : null,
      deriveConf: d && d.source ? d.source.confidence : null,
      sixgateRoe: s && s.sixgate ? s.sixgate.roe : null,
      r2Roe: (typeof r2Roe === 'function') ? r2Roe(s).value : null,
      ivRoe: (typeof ivRoe === 'function') ? ivRoe(s).value : null,
      ivCaliber: (typeof ivRoe === 'function' && typeof ivRoeCaliber === 'function') ? ivRoeCaliber(ivRoe(s)) : null,
      ivIsReal: (typeof ivRoe === 'function') ? !!ivRoe(s).isReal : null
    };
  }, SYM);
  check('G1', 'hxDerive(roe) = ' + EXP_ROE, Math.abs((roeCore.derive || 0) - EXP_ROE) < 0.01,
    'derive=' + roeCore.derive + ' src=' + roeCore.deriveSrc);
  check('G2', 'r2Roe / ivRoe / hxDerive \u4e09\u8005\u540c\u503c\uff08\u5355\u4e00\u53e3\u5f84\uff09',
    roeCore.derive != null && roeCore.r2Roe === roeCore.derive && roeCore.ivRoe === roeCore.derive,
    'derive=' + roeCore.derive + ' r2=' + roeCore.r2Roe + ' iv=' + roeCore.ivRoe);
  info('ROE: hxDerive=' + roeCore.derive + '\uff08' + roeCore.deriveSrc + ' / ' + roeCore.deriveConf +
    '\uff09  sixgate.roe=' + roeCore.sixgateRoe);

  // 基本面 tab 全页 ROE 展示扫描
  await gotoTab(page, SYM, 'fund');
  const roeFund = await scanRoe(page);
  const fundVals = Array.from(new Set(roeFund.map(h => Number(h.value).toFixed(1))));
  check('G3', '\u57fa\u672c\u9762 tab \u5b58\u5728 ROE \u5c55\u793a\u70b9', roeFund.length > 0, '\u547d\u4e2d ' + roeFund.length + ' \u5904');
  check('G4', '\u57fa\u672c\u9762 tab ROE \u663e\u793a\u503c\u552f\u4e00\uff08\u671f\u671b ' + EXP_ROE_SHOW + '\uff09',
    fundVals.length === 1 && fundVals[0] === EXP_ROE_SHOW,
    '\u51fa\u73b0 ' + fundVals.length + ' \u4e2a\u503c: ' + fundVals.join(' / ') + '  \u5904\u6240: ' +
    roeFund.map(h => h.value + '%@' + h.ctx.slice(0, 34)).join('  \u2551  '));

  // 内在估值 tab
  await gotoTab(page, SYM, 'intrinsic');
  const roeIv = await scanRoe(page);
  const ivVals = Array.from(new Set(roeIv.map(h => Number(h.value).toFixed(1))));
  check('G5', '\u5185\u5728\u4f30\u503c tab ROE \u663e\u793a\u503c\u552f\u4e00\uff08\u671f\u671b ' + EXP_ROE_SHOW + '\uff09',
    ivVals.length === 1 && ivVals[0] === EXP_ROE_SHOW,
    '\u51fa\u73b0 ' + ivVals.length + ' \u4e2a\u503c: ' + ivVals.join(' / ') + '  \u5904\u6240: ' +
    roeIv.map(h => h.value + '%@' + h.ctx.slice(0, 34)).join('  \u2551  '));

  const allRoeVals = Array.from(new Set(fundVals.concat(ivVals)));
  check('G6', '\u5168\u9875\u9762\uff08\u57fa\u672c\u9762+\u5185\u5728\u4f30\u503c\uff09ROE \u53ea\u6709\u4e00\u4e2a\u6570\u503c',
    allRoeVals.length === 1, '\u503c\u96c6\u5408: ' + allRoeVals.join(' / '));
  ROE_FORBID.forEach(function (v, i) {
    const hitF = roeFund.filter(h => Number(h.value).toFixed(1) === v);
    const hitI = roeIv.filter(h => Number(h.value).toFixed(1) === v);
    check('G' + (7 + i), '\u65e7\u53e3\u5f84\u6b8b\u7559\u503c ' + v + '% \u672a\u51fa\u73b0\u5728\u4efb\u4f55 ROE \u5c55\u793a',
      hitF.length === 0 && hitI.length === 0,
      '\u547d\u4e2d: ' + hitF.concat(hitI).map(h => h.ctx.slice(0, 60)).join(' \u2551 '));
  });
  // 定位「未收口」的展示点，供工程师直接改（按上下文归组，去重）
  const stale = roeFund.concat(roeIv)
    .filter(h => Number(h.value).toFixed(1) !== EXP_ROE_SHOW);
  const staleGroups = {};
  stale.forEach(h => { const k = h.value + '% | ' + h.ctx.slice(0, 46); staleGroups[k] = (staleGroups[k] || 0) + 1; });
  check('G9', '\u65e0\u300c\u672a\u6536\u53e3\u300dROE \u5c55\u793a\u70b9\uff08\u975e ' + EXP_ROE_SHOW + '\uff09',
    stale.length === 0, '\u672a\u6536\u53e3 ' + stale.length + ' \u5904 / \u53bb\u91cd ' + Object.keys(staleGroups).length + ' \u7c7b');
  info('ROE \u5c55\u793a\u70b9 \u57fa\u672c\u9762 ' + roeFund.length + ' \u5904 / \u5185\u5728\u4f30\u503c ' + roeIv.length + ' \u5904 \u2192 \u503c\u96c6\u5408 ' + allRoeVals.join(','));
  Object.keys(staleGroups).forEach(k => info('  \u26a0 \u672a\u6536\u53e3 ROE \u2190 ' + k));

  // ==================================================================
  console.log('\n[H] T04 \u00b7 intrinsic PB-ROE \u53e3\u5f84\u6807\u6ce8 + \u6765\u6e90\u5fbd\u6807');
  const pbRoe = await page.evaluate(function (sym) {
    var s = allStocks.find(function (x) { return x.symbol === sym; });
    var models = (typeof calcIntrinsicModels === 'function') ? calcIntrinsicModels(s)
      : (typeof getIntrinsicModels === 'function' ? getIntrinsicModels(s) : null);
    var out = { found: false };
    if (models && models.length) {
      var m = models.filter(function (x) { return /PB-ROE/.test(x.name || x.label || ''); })[0];
      if (m) out = { found: true, name: m.name || m.label, params: m.params || '', reasoning: m.reasoning || '' };
    }
    // DOM 兜底：在内在估值 tab 里找 PB-ROE 卡。
    // 注意：'PB-ROE' 会命中一串嵌套祖先，取「最小」的那个才是真正的 params/reasoning 单元；
    // 来源徽标挂在 params 行（含 'ROE≈'）内，故 prov 统计需覆盖所有 ROE≈ 单元取最大值。
    var domTxt = '', domProv = 0;
    var els = Array.prototype.slice.call(document.querySelectorAll('#mainContent *'));
    var cands = els.filter(function (e) {
      var t = e.textContent || '';
      return t.indexOf('PB-ROE') >= 0 && t.length < 1200;
    }).sort(function (a, b) { return a.textContent.length - b.textContent.length; });
    // 取包含完整 params+reasoning 的最小容器（长度 >= 60 过滤掉纯标题节点）
    var pick = cands.filter(function (e) { return e.textContent.length >= 60; })[0] || cands[0];
    if (pick) domTxt = pick.textContent.replace(/\s+/g, ' ').trim();
    els.forEach(function (e) {
      var t = e.textContent || '';
      if (t.indexOf('ROE\u2248') < 0 || t.length > 400) return;
      var n = e.querySelectorAll('.hx-prov, .hx-prov-tag').length;
      if (n > domProv) domProv = n;
    });
    return { model: out, domTxt: domTxt, domProv: domProv,
      ivRoeProvHtml: (typeof ivRoeProvTag === 'function' && typeof ivRoe === 'function') ? ivRoeProvTag(ivRoe(s)) : '' };
  }, SYM);
  const CAL = /\u771f\u5b9e\u5e74\u62a5\u53e3\u5f84|PB\/PE\u63a8\u7b97/;
  check('H1', 'ivRoeCaliber \u8fd4\u56de\u53e3\u5f84\u6807\u8bc6', CAL.test(roeCore.ivCaliber || ''), 'caliber=' + roeCore.ivCaliber);
  check('H2', 'BYD ROE \u4e3a\u300c\u771f\u5b9e\u5e74\u62a5\u53e3\u5f84\u300d', roeCore.ivCaliber === '\u771f\u5b9e\u5e74\u62a5\u53e3\u5f84' && roeCore.ivIsReal === true,
    'caliber=' + roeCore.ivCaliber + ' isReal=' + roeCore.ivIsReal);
  check('H3', 'ivRoeProvTag \u8f93\u51fa\u5e26 hx-prov \u5fbd\u6807', /hx-prov/.test(pbRoe.ivRoeProvHtml || ''),
    String(pbRoe.ivRoeProvHtml).slice(0, 100));
  check('H4', 'PB-ROE \u5361\u5728 DOM \u4e2d\u6e32\u67d3', !!pbRoe.domTxt, 'domTxt empty');
  check('H5', 'PB-ROE params/reasoning \u542b\u53e3\u5f84\u6807\u6ce8', CAL.test(pbRoe.domTxt || ''),
    'dom=' + (pbRoe.domTxt || '').slice(0, 160));
  check('H6', 'PB-ROE \u5361\u5185\u5e26\u6765\u6e90\u5fbd\u6807', pbRoe.domProv > 0, 'prov=' + pbRoe.domProv);
  info('PB-ROE: ' + (pbRoe.domTxt || '').slice(0, 150));
  await shot('#mainContent', 'intrinsic_pbroe');

  // ==================================================================
  console.log('\n[I] T04 \u00b7 business_structure \u96f6\u53d8\u5316\uff08\u72ec\u7acb oracle \u5bf9\u62cd\uff09');
  const iv = await snapIntrinsic(page);
  const orc = await oracleBiz(page, SYM);
  check('I1', '#bizStructureBox \u5b58\u5728\u4e14\u53ef\u89c1', iv.bizExists && iv.bizVisible);
  check('I2', '\u8425\u6536\u540c\u6bd4\u884c\u6807\u7b7e = \u516c\u53f8\u6574\u4f53\u8425\u6536\u540c\u6bd4', iv.growthK === '\u516c\u53f8\u6574\u4f53\u8425\u6536\u540c\u6bd4', 'k=' + iv.growthK);
  check('I3', '\u8425\u6536\u540c\u6bd4\u6570\u503c = ' + EXP_GROWTH + '\uff08T02 \u540e\u57fa\u51c6\uff09', iv.growthV === EXP_GROWTH,
    'DOM=' + iv.growthV + ' \u671f\u671b=' + EXP_GROWTH);
  check('I4', '\u8425\u6536\u540c\u6bd4\u4e0e\u72ec\u7acb oracle \u4e00\u81f4', iv.growthV === orc.growth,
    'DOM=' + iv.growthV + ' oracle=' + orc.growth);
  check('I5', '\u8425\u6536\u540c\u6bd4\u51fa\u5904\u5c0f\u5b57\u542b 26Q1 / 2026-03-31',
    /26Q1/.test(iv.growthRow || '') && /2026-03-31/.test(iv.growthRow || ''), 'row=' + iv.growthRow);
  check('I6', 'by_product \u8868\u683c 4 \u884c', iv.tableRows.length === 4, '\u5b9e\u9645 ' + iv.tableRows.length + ' \u884c');
  let rowDiff = [];
  for (let i = 0; i < Math.min(iv.tableRows.length, orc.products.length); i++) {
    const a = iv.tableRows[i], b = orc.products[i];
    if (a.name !== b.name || a.income !== b.income || a.ratio !== b.ratio || a.margin !== b.margin) {
      rowDiff.push('#' + i + ' DOM[' + [a.name, a.income, a.ratio, a.margin].join('|') +
        '] vs SRC[' + [b.name, b.income, b.ratio, b.margin].join('|') + ']');
    }
  }
  check('I7', '\u8868\u683c\u9010\u884c\u6570\u503c\u4e0e\u6e90\u6570\u636e\u5b8c\u5168\u4e00\u81f4', rowDiff.length === 0 && iv.tableRows.length === orc.products.length,
    rowDiff.slice(0, 2).join(' ; '));
  const bsgTrend = await page.evaluate(function (sym) {
    var f = hxFacts(sym);
    var t = (typeof hxTrendOf === 'function') ? hxTrendOf(f, 'revenue') : null;
    // bsgLatestQuarterWithYoy(symbol) 接收 symbol 字符串（business_structure.js:105）
    var q = (typeof bsgLatestQuarterWithYoy === 'function') ? bsgLatestQuarterWithYoy(sym) : null;
    return { trend: t ? { avail: t.available, dir: t.direction, src: (t.basedOn || []).length } : null,
      quarter: q ? { label: q.label, date: q.report_date, yoy: q.yoy_revenue } : null };
  }, SYM);
  check('I8', 'bsgLatestQuarterWithYoy \u7ecf hxTrendOf \u540e\u4ecd\u8fd4\u56de 26Q1 / 2026-03-31 / -11.82',
    bsgTrend.quarter && bsgTrend.quarter.label === '26Q1' && bsgTrend.quarter.date === '2026-03-31' &&
    Math.abs(Number(bsgTrend.quarter.yoy) + 11.82) < 0.005,
    JSON.stringify(bsgTrend.quarter));
  check('I9', 'T02 \u98ce\u9669/\u9a71\u52a8\u6761\u76ee\u4ecd\u5728\uff08\u98ce\u9669>=8 \u4e14\u9a71\u52a8>0\uff09',
    iv.riskCount >= 8 && iv.driveCount > 0, '\u98ce\u9669 ' + iv.riskCount + ' / \u9a71\u52a8 ' + iv.driveCount);
  info('\u8425\u6536\u540c\u6bd4: ' + iv.growthV + '\uff08' + orc.growthMeta + '\uff09');
  info('by_product: ' + iv.tableRows.map(r => r.name + ' ' + r.income + '\u4ebf/' + r.ratio).join('  \u00b7  '));
  await shot('#bizStructureBox', 'biz_structure');

  // ==================================================================
  console.log('\n[J] T04 \u00b7 panels_fund \u65e0\u56de\u5f52');
  await gotoTab(page, SYM, 'fund');
  const fd = await snapFund(page);
  check('J1', '\u5b63\u5ea6\u8ffd\u8e2a\u8868\uff08.qtrack-table\uff09\u5b58\u5728', fd.qTableExists);
  // 「10 行」= 数据层季报期数（getQuarterlyRowsBySymbol）；UI 侧 renderQuarterlyTrackCard
  // 只渲染最近 8 期（rows.slice(0,8)，panels_fund.js:272）× 6 个指标行 —— 这是 T04 之前就有的既定行为。
  const qRows = await page.evaluate(function (sym) {
    var a = (typeof getQuarterlyRowsBySymbol === 'function') ? getQuarterlyRowsBySymbol(sym) : null;
    var raw = (typeof QUARTERLY_FINANCIALS !== 'undefined' && QUARTERLY_FINANCIALS &&
      QUARTERLY_FINANCIALS.bySymbol && Array.isArray(QUARTERLY_FINANCIALS.bySymbol[sym]))
      ? QUARTERLY_FINANCIALS.bySymbol[sym] : [];
    return {
      n: a ? a.length : -1, rawN: raw.length,
      keys: a && a[0] ? Object.keys(a[0]).length : 0,
      identical: !!(a && a.length === raw.length && a.every(function (r, i) { return r === raw[i]; })),
      periods: (a || []).map(function (r) { return r.period; })
    };
  }, SYM);
  check('J2', 'getQuarterlyRowsBySymbol \u8fd4\u56de\u5b63\u62a5\u671f\u6570 = ' + EXP_QUARTER_ROWS,
    qRows.n === EXP_QUARTER_ROWS, '\u5b9e\u9645 ' + qRows.n + ' \u671f: ' + qRows.periods.join(','));
  check('J3', '\u6536\u53e3\u540e\u53d6\u6570\u4e0e\u539f\u59cb QUARTERLY_FINANCIALS \u9010\u9879\u540c\u5f15\u7528\uff08raw \u900f\u4f20\u96f6\u5931\u771f\uff09',
    qRows.identical === true, 'L0=' + qRows.n + ' raw=' + qRows.rawN + ' identical=' + qRows.identical);
  check('J4', '\u5b63\u5ea6\u8868\u6307\u6807\u884c 6 \u884c + \u5217\u6570 = min(\u671f\u6570,8)\uff08\u65e2\u5b9a\u884c\u4e3a\u672a\u53d8\uff09',
    fd.qRowLabels.length === 6 && fd.qCols.length === Math.min(qRows.n, 8),
    '\u6307\u6807\u884c ' + fd.qRowLabels.length + ' / \u5217 ' + fd.qCols.length + '\uff08\u671f\u671b ' + Math.min(qRows.n, 8) + '\uff09');

  // 分部：renderBizSegments 用 by_industry(优先) 并过滤 ratio>=1%（panels_fund.js:1167）——
  // 独立 oracle 复刻该契约，证明 T04 取数收口后渲染结果逐项零变化。
  const segOracle = await page.evaluate(function (sym) {
    var bs = (typeof BUSINESS_SEGMENTS !== 'undefined' && BUSINESS_SEGMENTS) ? BUSINESS_SEGMENTS[sym] : null;
    if (!bs) return null;
    var segs = (bs.by_industry && bs.by_industry.length) ? bs.by_industry : (bs.by_product || []);
    var main = segs.filter(function (x) { return (x.ratio || 0) >= 0.01; })
      .slice().sort(function (a, b) { return (b.ratio || 0) - (a.ratio || 0); });
    if (!main.length) main = segs.slice().sort(function (a, b) { return (b.ratio || 0) - (a.ratio || 0); });
    return {
      allCount: segs.length,
      allRatios: segs.map(function (x) { return x.ratio; }),
      rows: main.map(function (x) {
        return {
          name: x.name || '\u2014',
          ratio: (Math.round((x.ratio || 0) * 1000) / 10) + '%',
          margin: '\u6bdb\u5229 ' + (x.profit_margin != null ? (Math.round(x.profit_margin * 1000) / 10) + '%' : '\u2014')
        };
      })
    };
  }, SYM);
  check('J5', '\u6e90\u6570\u636e\u5206\u90e8 3 \u9879\u4e14 ratios \u2248 0.8068/0.1931/0.0001',
    segOracle && segOracle.allCount === 3 &&
    EXP_SEG_RATIOS.every((r, i) => segOracle.allRatios[i] != null && Math.abs(segOracle.allRatios[i] - r) < 0.0002),
    'count=' + (segOracle && segOracle.allCount) + ' ratios=' + JSON.stringify(segOracle && segOracle.allRatios));
  check('J6', '\u5206\u90e8\u6e32\u67d3\u884c\u4e0e\u72ec\u7acb oracle \u9010\u9879\u4e00\u81f4\uff08\u540d\u79f0/\u5360\u6bd4/\u6bdb\u5229\uff09',
    segOracle && JSON.stringify(fd.segRows) === JSON.stringify(segOracle.rows),
    'DOM=' + JSON.stringify(fd.segRows) + '\n      SRC=' + JSON.stringify(segOracle && segOracle.rows));
  info('\u5206\u90e8\u6e90 ' + (segOracle ? segOracle.allCount : '?') + ' \u9879 \u2192 \u8fc7\u6ee4 <1% \u540e\u6e32\u67d3 ' +
    fd.segRows.length + ' \u884c\uff08\u65e2\u5b9a\u5951\u7ea6\uff0c\u975e T04 \u56de\u5f52\uff09');
  check('J7', 'FCF \u5361\u5b58\u5728', fd.fcfExists);
  // J8：FCF 卡只允许两种合法状态，二者互斥且都不得为空白/编造：
  //   (a) 有现金流量数据 → 渲染真实年度 FCF 柱状图（svg + rect）
  //   (b) 无现金流量数据 → 统一降级态：.placeholder-empty「不适用（无现金流量数据）」
  //       或 .hx-gap「数据待补充（缺：XXX）」
  // 注：panels_fund.js 对本卡刻意用「不适用」而非「待补充」——capex/经营净额未接入属指标不适用，
  //     与「数据待补充」语义不同，不能强行统一（详见 panels_fund.js:534-539 注释）。
  const fcfDegraded = (fd.fcfHasGap && /\u6570\u636e\u5f85\u8865\u5145\uff08\u7f3a\uff1a/.test(fd.fcfGapText || '')) ||
    /\u4e0d\u9002\u7528\uff08\u65e0\u73b0\u91d1\u6d41\u91cf\u6570\u636e\uff09/.test(fd.fcfPlaceholder || '');
  const fcfCharted = fd.fcfHasChart && fd.fcfBarCount > 0;
  check('J8', 'FCF \u5361\u5904\u4e8e\u5408\u6cd5\u72b6\u6001\uff08\u771f\u5b9e\u56fe\u8868 \u6216 \u7edf\u4e00\u964d\u7ea7\u6001\uff0c\u4e8c\u8005\u4e92\u65a5\u3001\u975e\u7a7a\u767d\uff09',
    (fcfCharted !== fcfDegraded) && (fd.fcfText || '').length > 0,
    'chart=' + fcfCharted + '(bars=' + fd.fcfBarCount + ') degraded=' + fcfDegraded +
    ' gapText=' + fd.fcfGapText + ' placeholder=' + fd.fcfPlaceholder);
  check('J9', '\u56fe\u8868\u5bb9\u5668\u5b58\u5728\uff08canvas/svg\uff09', fd.chartCount > 0, '\u6570\u91cf ' + fd.chartCount);
  const fundProv = await page.evaluate(function (sym) {
    return {
      qTag: (typeof fundQuarterProvTag === 'function') ? fundQuarterProvTag(sym, '\u6700\u65b0\u4e00\u671f\uff1a') : '',
      segFacts: (typeof fundSegmentsFacts === 'function') ? !!fundSegmentsFacts(sym) : null,
      gapHtml: (typeof fundGap === 'function') ? fundGap(['segments']) : ''
    };
  }, SYM);
  check('J10', 'fundQuarterProvTag \u8f93\u51fa\u5e26 hx-prov \u5fbd\u6807', /hx-prov/.test(fundProv.qTag || ''),
    String(fundProv.qTag).slice(0, 100));
  check('J11', 'fundSegmentsFacts \u53d6\u5230\u5206\u90e8\u4e8b\u5b9e', fundProv.segFacts === true);
  check('J12', 'fundGap \u8f93\u51fa\u7edf\u4e00\u7a7a\u6001\u6587\u6848', /\u6570\u636e\u5f85\u8865\u5145\uff08\u7f3a\uff1a/.test(fundProv.gapHtml || ''),
    String(fundProv.gapHtml).slice(0, 100));
  check('J13', '\u57fa\u672c\u9762 tab \u65e0\u65b0\u589e pageerror', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));
  info('\u5b63\u5ea6\u884c: ' + fd.qRowLabels.join(' / '));
  info('\u5206\u90e8: ' + fd.segRows.map(r => r.name + ' ' + r.ratio + ' ' + r.margin).join('  \u00b7  '));
  info('FCF: ' + (fd.fcfText || '').slice(0, 90));
  await shot('#fundFCF', 'fcf_gap');

  // ==================================================================
  console.log('\n[K] \u6a2a\u5207 \u00b7 \u6765\u6e90\u6807\u6ce8\u5168\u5c40\u5f00\u5173');
  await gotoTab(page, SYM, 'fund');
  const kOn = await snapFundR2(page);
  check('K1', '\u9ed8\u8ba4\u5f00\u542f\uff1achip \u5df2\u6e32\u67d3\u4e14\u53ef\u89c1',
    (kOn.provCount + kOn.provTagCount) > 0 && kOn.provVisibleCount > 0,
    'prov=' + kOn.provCount + ' tag=' + kOn.provTagCount + ' visible=' + kOn.provVisibleCount);
  check('K2', '\u9ed8\u8ba4\u5f00\u542f\uff1abody \u65e0 hx-prov-off', kOn.bodyProvOff === false);

  const offRet = await page.evaluate(function () { return hxSetProvEnabled(false); });
  await page.waitForTimeout(400);
  const kOff = await snapFundR2(page);
  check('K3', 'hxSetProvEnabled(false) \u8fd4\u56de false \u4e14 body \u52a0 hx-prov-off',
    offRet === false && kOff.bodyProvOff === true, 'ret=' + offRet + ' off=' + kOff.bodyProvOff);
  check('K4', '\u5173\u95ed\u540e\u53ef\u89c1 chip \u6570\u91cf = 0', kOff.provVisibleCount === 0, 'visible=' + kOff.provVisibleCount);
  check('K5', '\u5173\u95ed\u540e\u6b63\u6587\u5b8c\u6574\uff08\u98ce\u9669\u6761\u76ee\u6570\u4e0d\u53d8\uff09',
    kOff.riskItems.length === kOn.riskItems.length, kOn.riskItems.length + ' -> ' + kOff.riskItems.length);
  check('K6', '\u5173\u95ed\u540e\u4e00\u81f4\u9884\u671f\u5757\u4ecd\u5728\u4e14\u542b\u76ee\u6807\u4ef7',
    kOff.consExists && /126\.38/.test(kOff.consKvs.join(' ')), 'kvs=' + kOff.consKvs.join(' | '));
  const kOffFund = await snapFund(page);
  // K7：关来源标注只应隐藏 chip，不得改变 FCF 卡的正文/图表/降级态（与开启时逐项同构）
  check('K7', '\u5173\u95ed\u540e FCF \u5361\u72b6\u6001\u4e0d\u53d8\uff08\u6b63\u6587/\u56fe\u8868/\u964d\u7ea7\u6001\u4e0d\u53d7\u6765\u6e90\u5f00\u5173\u5f71\u54cd\uff09',
    kOffFund.fcfExists === fd.fcfExists &&
    kOffFund.fcfHasChart === fd.fcfHasChart &&
    kOffFund.fcfBarCount === fd.fcfBarCount &&
    kOffFund.fcfHasGap === fd.fcfHasGap &&
    (kOffFund.fcfPlaceholder || '') === (fd.fcfPlaceholder || ''),
    'chart=' + kOffFund.fcfHasChart + '/' + fd.fcfHasChart +
    ' bars=' + kOffFund.fcfBarCount + '/' + fd.fcfBarCount +
    ' gap=' + kOffFund.fcfHasGap + '/' + fd.fcfHasGap +
    ' ph=' + kOffFund.fcfPlaceholder + '/' + fd.fcfPlaceholder);
  check('K8', '\u5173\u95ed\u540e\u5b63\u5ea6\u884c / \u5206\u90e8\u884c\u6570\u4e0d\u53d8',
    kOffFund.qRowLabels.length === fd.qRowLabels.length && kOffFund.segRows.length === fd.segRows.length,
    'q=' + kOffFund.qRowLabels.length + ' seg=' + kOffFund.segRows.length);
  await shot('#mainContent', 'prov_off');

  const onRet = await page.evaluate(function () { return hxSetProvEnabled(true); });
  await page.waitForTimeout(400);
  const kBack = await snapFundR2(page);
  check('K9', 'hxSetProvEnabled(true) \u6062\u590d\u4e14 chip \u91cd\u73b0',
    onRet === true && kBack.bodyProvOff === false && kBack.provVisibleCount > 0,
    'ret=' + onRet + ' off=' + kBack.bodyProvOff + ' visible=' + kBack.provVisibleCount);
  check('K10', '\u6062\u590d\u540e chip \u6570\u91cf\u4e0e\u521d\u59cb\u4e00\u81f4',
    kBack.provVisibleCount === kOn.provVisibleCount, kOn.provVisibleCount + ' -> ' + kBack.provVisibleCount);

  // ==================================================================
  console.log('\n[L] \u6a2a\u5207 \u00b7 \u4f18\u96c5\u964d\u7ea7');
  const deg = await page.evaluate(function (sym) {
    var f = hxFacts(sym);
    var val = function (x) { return (x && typeof x === 'object' && 'value' in x) ? x.value : x; };
    var withTP = 0;
    (f.reports || []).forEach(function (r) {
      var v = val(r) || {};
      if (Array.isArray(v.trendPoints) && v.trendPoints.length) withTP++;
    });
    var ns = hxNewsSentiment(f);
    return {
      reports: (f.reports || []).length, withTP: withTP,
      hasPolarity: !!(f.news && f.news.hasPolarity),
      nsConf: ns.confidence, nsPol: ns.polarity, nsText: ns.text
    };
  }, SYM);
  check('L1', '\u73b0\u7f51\u6570\u636e\u786e\u65e0 report.trendPoints\uff08\u964d\u7ea7\u524d\u63d0\u6210\u7acb\uff09', deg.withTP === 0,
    '\u6709 trendPoints \u7684\u7814\u62a5 ' + deg.withTP + '/' + deg.reports);
  check('L2', '\u73b0\u7f51\u6570\u636e\u786e\u65e0 newsItem.polarity', deg.hasPolarity === false, 'hasPolarity=' + deg.hasPolarity);
  check('L3', '\u65e0\u6781\u6027\u65f6 hxNewsSentiment polarity=null \u4e14 confidence=low',
    deg.nsPol === null && deg.nsConf === 'low', 'pol=' + JSON.stringify(deg.nsPol) + ' conf=' + deg.nsConf);
  check('L4', '\u65b0\u95fb\u8def\u53ea\u8f93\u51fa\u5173\u6ce8\u5ea6\u7c7b\u8868\u8ff0', /\u5173\u6ce8\u5ea6/.test(deg.nsText || '') &&
    !/\u5229\u597d|\u5229\u7a7a|\u770b\u591a|\u770b\u7a7a/.test(deg.nsText || ''), 'text=' + deg.nsText);
  check('L5', '\u964d\u7ea7\u8def\u5f84\u4e0b\u5168\u7a0b\u65e0 pageerror', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));

  // ==================================================================
  console.log('\n[M] \u6a2a\u5207 \u00b7 \u96f6\u56de\u5f52\uff08\u4e3b\u8981 tab \u4f9d\u6b21\u5207\u6362\uff09');
  const tabs = await page.evaluate(function () {
    return (typeof DETAIL_TABS !== 'undefined' ? DETAIL_TABS : []).map(function (t) { return { k: t.key, l: t.label }; });
  });
  info('\u5df2\u6ce8\u518c tab: ' + tabs.map(t => t.k + '(' + t.l + ')').join(' / '));
  let mi = 1;
  for (const t of tabs) {
    const before = pageErrors.length, ceBefore = consoleErrors.length;
    await gotoTab(page, SYM, t.k);
    const state = await page.evaluate(function () {
      var m = document.getElementById('mainContent');
      return { len: (m.textContent || '').length, html: m.innerHTML.length };
    });
    const newErr = pageErrors.slice(before);
    const newCe = consoleErrors.slice(ceBefore).filter(x => !/favicon|Failed to load resource/i.test(x));
    check('M' + (mi++), 'tab\u300c' + t.l + '\u300d\u6e32\u67d3\u6b63\u5e38\u4e14\u65e0\u65b0\u589e\u9519\u8bef',
      state.len > 500 && newErr.length === 0 && newCe.length === 0,
      'textLen=' + state.len + ' pageerr=' + newErr.join('|') + ' console=' + newCe.join('|'));
  }

  // ==================================================================
  console.log('\n[N] \u6a2a\u5207 \u00b7 \u591a\u6807\u7684\u62bd\u6837');
  const cands = await page.evaluate(function (mainSym) {
    var out = [];
    allStocks.forEach(function (s) {
      var rt = (typeof RESEARCH_REPORTS !== 'undefined' && RESEARCH_REPORTS.bySymbol)
        ? RESEARCH_REPORTS.bySymbol[s.symbol] : null;
      var nRep = (rt && rt.reports) ? rt.reports.length : 0;
      var seg = (typeof BUSINESS_SEGMENTS !== 'undefined' && BUSINESS_SEGMENTS) ? BUSINESS_SEGMENTS[s.symbol] : null;
      out.push({ sym: s.symbol, name: s.name, reports: nRep, hasSeg: !!seg, isHK: /\.HK$/i.test(s.symbol) });
    });
    var hk = out.filter(function (x) { return x.isHK; });
    var noSeg = out.filter(function (x) { return !x.hasSeg && x.sym !== mainSym; });
    var sparse = out.filter(function (x) { return x.reports === 0 && x.sym !== mainSym; });
    return { total: out.length, hk: hk.slice(0, 3), noSeg: noSeg.slice(0, 3), sparse: sparse.slice(0, 3) };
  }, SYM);
  info('\u5019\u9009\u6c60: \u5171 ' + cands.total + ' \u53ea | \u6e2f\u80a1 ' + JSON.stringify(cands.hk.map(x => x.sym)) +
    ' | \u65e0\u5206\u90e8 ' + JSON.stringify(cands.noSeg.map(x => x.sym)) +
    ' | \u7814\u62a5\u7a00\u5c11 ' + JSON.stringify(cands.sparse.map(x => x.sym)));

  const picks = [];
  if (cands.sparse.length) picks.push({ ...cands.sparse[0], why: '\u7814\u62a5\u7a00\u5c11' });
  if (cands.hk.length) picks.push({ ...cands.hk[0], why: '\u6e2f\u80a1' });
  else if (cands.noSeg.length) picks.push({ ...cands.noSeg[0], why: '\u65e0\u5206\u90e8\u6570\u636e' });
  while (picks.length < 2 && cands.noSeg.length > picks.length) {
    const c = cands.noSeg[picks.length];
    if (!picks.some(p => p.sym === c.sym)) picks.push({ ...c, why: '\u65e0\u5206\u90e8\u6570\u636e' });
    else break;
  }
  let ni = 1;
  for (const p of picks) {
    info('\u62bd\u6837: ' + p.sym + ' ' + p.name + '\uff08' + p.why + ' / \u7814\u62a5 ' + p.reports + ' \u4efd / \u5206\u90e8 ' + p.hasSeg + '\uff09');
    for (const tk of ['fund', 'intrinsic', 'sent']) {
      const before = pageErrors.length;
      await gotoTab(page, p.sym, tk);
      const state = await page.evaluate(function () {
        var m = document.getElementById('mainContent');
        var gaps = Array.prototype.slice.call(m.querySelectorAll('.hx-gap .hx-gap-t'))
          .map(function (e) { return e.textContent.trim(); });
        return { len: (m.textContent || '').length, gaps: gaps,
          hasEmptyPh: m.querySelectorAll('.placeholder-empty, .hx-gap').length };
      });
      const ne = pageErrors.slice(before);
      check('N' + (ni++), p.sym + ' \u00b7 ' + tk + ' \u4e0d\u5d29\u6e83\u4e14\u65e0 pageerror',
        state.len > 300 && ne.length === 0, 'len=' + state.len + ' err=' + ne.join('|'));
      if (tk === 'fund') {
        check('N' + (ni++), p.sym + ' \u00b7 \u7f3a\u6570\u636e\u5904\u663e\u793a\u7edf\u4e00\u7a7a\u6001\uff08\u975e\u9759\u9ed8\u6d88\u5931\uff09',
          state.hasEmptyPh > 0, '\u7a7a\u6001\u5143\u7d20 ' + state.hasEmptyPh + ' \u4e2a; gaps=' + JSON.stringify(state.gaps.slice(0, 3)));
        const gapFmtBad = state.gaps.filter(g => !/^\u6570\u636e\u5f85\u8865\u5145\uff08\u7f3a\uff1a/.test(g));
        check('N' + (ni++), p.sym + ' \u00b7 hx-gap \u6587\u6848\u7edf\u4e00\u4e3a\u300c\u6570\u636e\u5f85\u8865\u5145\uff08\u7f3a\uff1aXXX\uff09\u300d',
          gapFmtBad.length === 0, '\u4e0d\u5408\u89c4: ' + JSON.stringify(gapFmtBad.slice(0, 2)));
        info('  ' + p.sym + ' \u7a7a\u6001: ' + JSON.stringify(state.gaps.slice(0, 4)));
      }
    }
    await shot('#mainContent', 'sample_' + p.sym.replace('.', '_'));
  }

  // 收尾整体健康
  check('Z1', '\u5168\u6d41\u7a0b pageerror \u7d2f\u8ba1 = 0', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));
  const fatalAll = consoleErrors.filter(t => !/favicon|Failed to load resource/i.test(t));
  check('Z2', '\u5168\u6d41\u7a0b console \u65e0\u81f4\u547d\u9519\u8bef', fatalAll.length === 0, fatalAll.slice(0, 3).join(' | '));
  const badAll = failedReq.filter(u => !/favicon/i.test(u));
  check('Z3', '\u5168\u6d41\u7a0b\u65e0 >=400 \u8d44\u6e90\u8bf7\u6c42', badAll.length === 0, badAll.slice(0, 3).join(' | '));

  await gotoTab(page, SYM, 'fund');
  await shot('#mainContent', 'final_fund');
  await browser.close();

  // ==================================================================
  const total = pass + fail;
  console.log('\n================ \u6c47\u603b ================');
  console.log('\u65ad\u8a00\u603b\u6570: ' + total + ' | \u901a\u8fc7: ' + pass + ' | \u5931\u8d25: ' + fail +
    ' | \u901a\u8fc7\u7387: ' + (total ? (pass / total * 100).toFixed(1) : '0') + '%');
  if (fails.length) {
    console.log('\n\u5931\u8d25\u660e\u7ec6:');
    fails.forEach(f => console.log('  - ' + f));
  }
  console.log('\n\u622a\u56fe:\n  ' + shots.filter(p => fs.existsSync(p)).join('\n  '));
  console.log('\n\u8def\u7531\u5224\u5b9a: ' + (fail === 0 ? 'NoOne\uff08\u5168\u90e8\u901a\u8fc7\uff09' : 'Engineer\uff08\u6e90\u7801 Bug\uff0c\u89c1\u5931\u8d25\u660e\u7ec6\uff09'));
  try {
    fs.writeFileSync(path.join(QA_DIR, '_t03t04_result.json'),
      JSON.stringify({ total, pass, fail, fails, notes, rows }, null, 2), 'utf8');
  } catch (e) { /* ignore */ }
  process.exit(fail === 0 ? 0 : 1);
})().catch(function (e) {
  console.error('\n\u811a\u672c\u5f02\u5e38: ' + (e && e.stack ? e.stack : e));
  process.exit(2);
});
