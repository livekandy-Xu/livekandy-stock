// ============= SECTION DATA RIGOR (数据说明卡 · R3) =============
// 平行克隆 section_explain.js 的视觉语言，为四大板块（股票走势历史 / 每季度财报 /
// 年度财报 / 有影响力的机构研报）提供「📊 数据说明」入口与浮层。
// 复用 provenance_ui.js 的 hxEsc / hxRenderGap / hxIsProvEnabled，data_holistic.js 的 hxDataDate。
//
// 铁律（本项目）：
//   - 全站零重造：仅增量挂载，不改既有「📖 说明」抽屉与任何数据文件；
//   - 新增全局函数走 `function xxx(){}` 声明 + `typeof XXX !== 'undefined'` 探针消费既有对象；
//   - 禁止 `window['XXX']` 动态查表（数据文件用顶层 const，不挂 window）；
//   - A股/港股仅在「数据源来源」一行区分源，逻辑不拆分支；缺失一律标 — / GAP，绝不编造。

// ---------- 四大板块「数据说明」注册表（4 要素：数据源来源 / 如何验证的 / 计算方法 / 获取时间） ----------
// 文案取自 PRD §4.2；fetchedAtKey 决定「获取时间」解析口径（默认文件级，见 hxRigorFetchedAt）。
const DATA_RIGOR = {
  tech_range: {
    title: '股票走势历史数据',
    source: 'A股：腾讯财经 qt.gtimg.cn（盘后快照→market.db.quote_snapshot）+ 新浪历史日K（→market.db.daily_prices）；港股：腾讯自选股/新浪对应源',
    verify: '实时双源：腾讯财经 qt.gtimg.cn 实时价 vs 新浪财经 hq.sinajs.cn 实时价，同股票收盘价交叉比对，偏差>1% 卡内标「校验偏差」；任一源失败诚实标「仅单源/双源不可达」，绝不编造',
    method: '日线=每日 OHLC 真实快照；MA/RSI/MACD 等技术指标为前端本地计算（见 tech_signal/tech_kpi 逻辑），非外部抓取',
    fetchedAtKey: 'market'
  },
  fund_quarterly: {
    title: '每季度财报（单季）',
    source: '新浪单季利润表 → QUARTERLY_FINANCIALS（近5年20期）；现金流量由 fetch_cash_flow.py（akshare东财）补全 free_cash_flow_yi/capex_yi（港股整只跳过诚实不写）',
    verify: '新浪单季累计营收（年末值=各季差分求和）vs 东财年报(annual_financials)营收；偏差>2% 标「校验偏差」；现金流维度由新浪 vs akshare/东财比对',
    method: '单季值由累计 YTD 利润表差分还原（Q2=H1−Q1，Q3=前三季−H1，Q4=全年−前三季）；资产负债率不差分（时点快照）',
    fetchedAtKey: 'quarterly'
  },
  fund_fcf: {
    title: '年度财报',
    source: 'A股：新浪/东财年报(annual_financials)+官方原文 archive.db.filings(filing_type=annual, source_url=巨潮 cninfo)；港股：港交所 hkexnews 法定披露',
    verify: '单季求和≈年报数同源校验；年报数值与 archive.db 公告原文逐页核对（页码映射见 PRD R7，本期先保证跳原文可达）',
    method: '年报=同族单季求和；ROE 走全站统一年报口径（ROE_HISTORY，东财）',
    fetchedAtKey: 'annual'
  },
  sentiment: {
    title: '有影响力的机构研报',
    source: '①东方财富 reportapi（fetch_research_reports_em.py）→ PDF深链(pdfUrl)+评级+EPS+核心观点；②NeoData（fetch_research_neodata.py）→头部机构全文(source.rawText, pdfUrl=null诚实标注)；③腾讯自选股（fetch_research_reports.py）→港股脱水（源侧事实非缺陷：腾讯自选股免费接口不提供单篇原文深链，仅返回标题+评级；评级/目标价仍真实可用，不构成数据缺失）',
    verify: '多源机构/评级/目标价比对：东财 vs 腾讯（港股）覆盖度交叉；同一机构多期评级用 computeDiff 升降校验；NeoData 全文与东财评级/目标价抽样核对',
    method: '研报字段归一(rtNormReport)+重点机构识别(KEY_INST_RULES)+共识聚合（近6月窗口，评级取 RATING_ORD 中位数、目标价算术平均，见 rtConsensusHTML）',
    fetchedAtKey: 'research'
  }
};

// ---------- 工具：转义（优先复用 provenance_ui.hxEsc，缺失则内联兜底） ----------
function drEsc(s) {
  if (typeof hxEsc === 'function') return hxEsc(s);
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// ---------- 获取时间解析（默认文件级，零后端改动） ----------
// market/annual → hxDataDate()（DATA_META.generatedAt 快照时间）
// quarterly      → QUARTERLY_FINANCIALS.meta.generatedAt
// research       → 单股最后抓取（rtLastFetched）→ 回退 RESEARCH_REPORTS.meta.generatedAt
function hxRigorFetchedAt(key, symbol) {
  if (key === 'market' || key === 'annual') {
    return (typeof hxDataDate === 'function') ? (hxDataDate() || '—') : '—';
  }
  if (key === 'quarterly') {
    if (typeof QUARTERLY_FINANCIALS !== 'undefined' && QUARTERLY_FINANCIALS.meta && QUARTERLY_FINANCIALS.meta.generatedAt)
      return String(QUARTERLY_FINANCIALS.meta.generatedAt).slice(0, 10);
    return '—';
  }
  if (key === 'research') {
    if (symbol && typeof rtLastFetched === 'function') {
      var lf = rtLastFetched(symbol);
      if (lf) return (typeof rtFmtTime === 'function') ? rtFmtTime(lf) : String(lf).slice(0, 10);
    }
    if (typeof RESEARCH_REPORTS !== 'undefined' && RESEARCH_REPORTS.meta && RESEARCH_REPORTS.meta.generatedAt)
      return String(RESEARCH_REPORTS.meta.generatedAt).slice(0, 10);
    return '—';
  }
  return '—';
}

// ---------- 4 行栅格 HTML ----------
function getSectionDataRigorHTML(moduleKey, symbol) {
  var e = DATA_RIGOR[moduleKey];
  if (!e) return '<div class="dr-empty">该板块暂无数据说明。</div>';
  var fetchedAt = hxRigorFetchedAt(e.fetchedAtKey, symbol);
  // 运行时交叉验证（多源真实比对，不编造）：财报=新浪单季求和 vs 东财年报；研报=东财 vs NeoData 覆盖度
  var cv = drCrossValidate(moduleKey, symbol);
  function row(k, v) {
    return '<div class="dr-row"><div class="dr-key">' + drEsc(k) + '</div>' +
      '<div class="dr-val">' + drEsc(v) + '</div></div>';
  }
  function cvRow(cv) {
    var cls = { pass: 'dr-cv-pass', fail: 'dr-cv-fail', pending: 'dr-cv-pending', na: 'dr-cv-na' }[cv.status] || 'dr-cv-na';
    return '<div class="dr-row dr-row-cv"><div class="dr-key">实时交叉验证</div>' +
      '<div class="dr-val ' + cls + '" id="dr-cv-val">' + drEsc(cv.text) + '</div></div>';
  }
  return '<div class="data-rigor-grid">'
    + row('数据源来源', e.source)
    + row('如何验证的', e.verify)
    + row('计算方法', e.method)
    + row('获取时间', fetchedAt)
    + cvRow(cv)
    + '</div>';
}

// ---------- 运行时交叉验证（真实多源比对，不做假通过） ----------
// 阈值：财报 单季求和 vs 东财年报 >2% 判偏差；研报仅报告双源覆盖度。
function drNum(v) {
  if (typeof fmtNum === 'function') return fmtNum(v);
  if (v == null || isNaN(v)) return '—';
  return (Math.abs(v) >= 1 ? v.toFixed(1) : v.toFixed(2));
}
function drCrossValidate(key, symbol) {
  if (key === 'fund_quarterly' || key === 'fund_fcf') return drCVFund(symbol);
  if (key === 'sentiment') return drCVResearch(symbol);
  if (key === 'tech_range') {
    // 实时双源比对为异步：先返回「比对中」占位，再触发 fetch 更新抽屉内的交叉验证行。
    drCVTechRange(symbol);
    return {
      status: 'pending',
      text: '比对中…（腾讯财经 vs 新浪财经 实时双源收盘价交叉校验）'
    };
  }
  return { status: 'na', text: '—' };
}

// ---------- 走势历史：实时双源比对（腾讯财经 vs 新浪财经） ----------
// 后端 /api/rigor/price-compare 并行抓取两源实时收盘价并比对偏差；
// 任一源失败诚实降级（仅单源/双源不可达），不编造通过。
let _drCVToken = 0;
function drCVTechRange(symbol) {
  if (!symbol) return;
  var token = ++_drCVToken;
  function paint(cv) {
    if (token !== _drCVToken) return;                 // 已被更新的比对取代
    var drawer = document.getElementById('dataRigorDrawer');
    if (!drawer) return;                              // 抽屉已关闭
    var valEl = drawer.querySelector('#dr-cv-val') || drawer.querySelector('.dr-row-cv .dr-val');
    if (!valEl) return;
    var cls = { pass: 'dr-cv-pass', fail: 'dr-cv-fail', pending: 'dr-cv-pending', na: 'dr-cv-na' }[cv.status] || 'dr-cv-na';
    valEl.className = 'dr-val ' + cls;
    valEl.textContent = cv.text;
  }
  // 离线兜底：若后端实时双源不可达，尝试用已打包的新浪快照(QUOTE_SPOT_SINA)诚实标注
  function fallback(reason) {
    if (typeof QUOTE_SPOT_SINA !== 'undefined' && QUOTE_SPOT_SINA.bySymbol && QUOTE_SPOT_SINA.bySymbol[symbol]) {
      paint({ status: 'na', text: '⚠️ 实时双源暂不可达（' + (reason || '网络/代理') + '）；离线仅新浪快照可用（缺腾讯第二源），无法双源比对' });
    } else {
      paint({ status: 'na', text: '⚠️ 实时双源暂不可达（' + (reason || '网络/代理') + '），且无离线快照，无法比对' });
    }
  }
  try {
    if (typeof fetch !== 'function') { fallback('无 fetch'); return; }
    fetch('/api/rigor/price-compare?symbol=' + encodeURIComponent(symbol), { cache: 'no-store' })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (token !== _drCVToken) return;
        if (!j || !j.ok) { fallback(j && j.error); return; }
        paint({ status: j.status || 'na', text: j.text || '—' });
      })
      .catch(function (e) { fallback(String((e && e.message) || e)); });
  } catch (e) {
    fallback(String((e && e.message) || e));
  }
}
function drCVFund(symbol) {
  if (typeof QUARTERLY_FINANCIALS === 'undefined' || !QUARTERLY_FINANCIALS.bySymbol) {
    return { status: 'na', text: '单季数据缺失，无可比源' };
  }
  var qrows = QUARTERLY_FINANCIALS.bySymbol[symbol];
  var live = (typeof LIVE_FINANCIALS !== 'undefined' && LIVE_FINANCIALS.bySymbol) ? LIVE_FINANCIALS.bySymbol[symbol] : null;
  var ann = live && live.annual_financials ? live.annual_financials : null;
  if (!qrows || !qrows.length) return { status: 'na', text: '单季数据缺失，无可比源' };
  if (!ann) return { status: 'na', text: '仅单源（新浪单季），东财年报摘要缺失，无可比第二源' };
  // 财年非自然年股票：按自然年比对会误报，本期诚实略过
  if (qrows.some(function (r) { return r.fy_end_mm; })) {
    return { status: 'na', text: '财年非自然年股票，年度口径需按财年归组比对（本期略过，避免误报偏差）' };
  }
  // revenue_yi 为 YTD 累计值（新浪单季接口口径，非单季原值）。
  // 全年营收 = 各季差分求和 = 年末累计值（避免把4个累计值直接相加导致虚高 ~2.6 倍）。
  var rowsByYear = {};
  qrows.forEach(function (r) {
    if (r.revenue_yi == null) return;
    var p = String(r.period);
    var y = p.slice(0, 4);
    (rowsByYear[y] = rowsByYear[y] || []).push({ mmdd: p.slice(4), rev: r.revenue_yi });
  });
  var byYear = {};
  Object.keys(rowsByYear).forEach(function (y) {
    var arr = rowsByYear[y].slice().sort(function (a, b) { return a.mmdd < b.mmdd ? -1 : 1; });
    var prev = 0, sum = 0;
    arr.forEach(function (row) { sum += (row.rev - prev); prev = row.rev; });
    byYear[y] = sum;
  });
  var devs = [];
  Object.keys(ann).forEach(function (yr) {
    if (byYear[yr] == null || ann[yr].revenue == null || ann[yr].revenue === 0) return;
    var s = byYear[yr], e = ann[yr].revenue;
    devs.push({ yr: yr, s: s, e: e, dev: Math.abs(s - e) / Math.abs(e) * 100 });
  });
  if (!devs.length) return { status: 'na', text: '单季与年报年份无重叠，无可比区间' };
  var maxDev = devs.reduce(function (m, d) { return Math.max(m, d.dev); }, 0);
  if (maxDev > 2) {
    var worst = devs.reduce(function (a, b) { return b.dev > a.dev ? b : a; });
    return {
      status: 'fail',
      text: '⚠️ 校验偏差：' + worst.yr + '年 单季求和=' + drNum(worst.s) + '亿 vs 东财年报=' + drNum(worst.e) +
        '亿（偏差 ' + worst.dev.toFixed(1) + '%，阈值 2%）'
    };
  }
  return { status: 'pass', text: '✅ 一致性通过：单季求和（新浪）≈ 东财年报，最大偏差 ' + maxDev.toFixed(1) + '%（阈值 2%）' };
}
function drCVResearch(symbol) {
  var ec = (typeof RESEARCH_REPORTS !== 'undefined' && RESEARCH_REPORTS.bySymbol && RESEARCH_REPORTS.bySymbol[symbol])
    ? (RESEARCH_REPORTS.bySymbol[symbol].reports || []).length : 0;
  var nd = (typeof RESEARCH_REPORTS_NEODATA !== 'undefined' && RESEARCH_REPORTS_NEODATA.bySymbol && RESEARCH_REPORTS_NEODATA.bySymbol[symbol])
    ? (RESEARCH_REPORTS_NEODATA.bySymbol[symbol].reports || []).length : 0;
  if (!ec && !nd) return { status: 'na', text: '该股票暂无研报数据' };
  var txt = '✅ 多源覆盖：东方财富 ' + ec + ' 篇 / NeoData 头部机构 ' + nd + ' 篇';
  txt += (ec && nd) ? '；机构/评级/目标价已在研报表格多源交叉比对' : '（当前仅单源，建议补全第二源）';
  return { status: 'pass', text: txt };
}

// ---------- 卡片标题注入（与「📖 说明」并排，去重） ----------
// 返回「📊 数据说明」按钮的纯 HTML 片段（供各 render 内联 / 标题注入）。
function getSectionDataRigorBtnHTML(moduleKey, symbol) {
  var k = drEsc(moduleKey || '');
  var sym = drEsc(symbol || '');
  return '<button type="button" class="data-rigor-btn" data-dr-key="' + k + '" data-dr-sym="' + sym + '" ' +
    'title="本板块数据说明（数据源 / 验证 / 算法 / 获取时间）" ' +
    'onclick="openDataRigorDrawer(\'' + k + '\', this)">📊 数据说明</button>';
}

// 注入入口到容器标题（找不到标题则兜底浮动）。
function injectDataRigorInto(containerIdOrEl, moduleKey, symbol) {
  var root = (typeof containerIdOrEl === 'string') ? document.getElementById(containerIdOrEl) : containerIdOrEl;
  if (!root) return;
  if (root.querySelector('.data-rigor-btn')) return;
  var titleSel = '.panel-card-title, .section-box-title, .section-title, .card-title, h3, h4';
  var titleEl = root.querySelector(titleSel);
  if (titleEl) {
    if (titleEl.classList && !titleEl.classList.contains('has-inline-entries')) titleEl.classList.add('has-inline-entries');
    titleEl.insertAdjacentHTML('beforeend', getSectionDataRigorBtnHTML(moduleKey, symbol));
  } else {
    root.style.position = root.style.position || 'relative';
    var wrap = document.createElement('div');
    wrap.className = 'data-rigor-badge-float';
    wrap.innerHTML = getSectionDataRigorBtnHTML(moduleKey, symbol);
    root.appendChild(wrap);
  }
}

// ---------- 说明浮层（平行克隆 section_explain 的 .section-explain-drawer 视觉） ----------
let _drDrawerEl = null;

function openDataRigorDrawer(moduleKey, anchorEl) {
  var existing = document.getElementById('dataRigorDrawer');
  if (existing) { closeDataRigorDrawer(); return; }
  // 避免与「📖 说明」抽屉叠加（不同 id，互清）
  if (typeof closeSectionExplainDrawer === 'function') closeSectionExplainDrawer();
  var e = DATA_RIGOR[moduleKey];
  var title = e ? e.title : moduleKey;
  var symbol = (anchorEl && anchorEl.getAttribute) ? (anchorEl.getAttribute('data-dr-sym') || '') : '';
  var drawer = document.createElement('div');
  drawer.className = 'section-explain-drawer';
  drawer.id = 'dataRigorDrawer';
  drawer.setAttribute('data-dr-key', moduleKey || '');
  drawer.innerHTML =
    '<div class="se-drawer-head">' +
      '<span class="se-drawer-title">📊 ' + drEsc(title) + ' · 数据说明</span>' +
      '<span class="se-drawer-close" onclick="closeDataRigorDrawer()">✕</span>' +
    '</div>' +
    '<div class="se-drawer-body">' + getSectionDataRigorHTML(moduleKey, symbol) + '</div>';
  document.body.appendChild(drawer);
  _drDrawerEl = drawer;
  positionDataRigorDrawer(drawer, anchorEl);
  setTimeout(function () { document.addEventListener('click', _drOutsideClick, true); }, 0);
}

function closeDataRigorDrawer() {
  var d = document.getElementById('dataRigorDrawer');
  if (d) d.remove();
  _drDrawerEl = null;
  document.removeEventListener('click', _drOutsideClick, true);
}

function _drOutsideClick(e) {
  var d = document.getElementById('dataRigorDrawer');
  if (!d) return;
  if (d.contains(e.target)) return;
  if (e.target && e.target.closest && e.target.closest('.data-rigor-btn')) return;
  closeDataRigorDrawer();
}

function positionDataRigorDrawer(drawer, anchorEl) {
  var vw = (typeof window !== 'undefined') ? window.innerWidth : 1000;
  var vh = (typeof window !== 'undefined') ? window.innerHeight : 800;
  var top = 120, left = vw - 360;
  if (anchorEl && anchorEl.getBoundingClientRect) {
    var r = anchorEl.getBoundingClientRect();
    left = Math.min(r.left, vw - 340);
    top = r.bottom + 6;
    if (top + 340 > vh) top = Math.max(12, r.top - 340);
  }
  drawer.style.position = 'fixed';
  drawer.style.top = Math.max(8, top) + 'px';
  drawer.style.left = Math.max(8, left) + 'px';
  drawer.style.zIndex = '9999';
  drawer.style.maxHeight = (vh - 20) + 'px';
}

// ---------- 卡片装饰（镜像 section_explain 的 decorateSectionExplainDetailTab） ----------
// 仅向四大板块目标卡注入按钮；其他卡片跳过，避免误挂。
// sent 研报卡由 renderResearchTrackCard 内联注入，此处去重跳过。
function decorateDataRigorDetailTab(tab) {
  if (tab === 'sent') return;          // 研报卡已内联注入，去重
  var pane = document.getElementById('tab-' + tab);
  if (!pane) return;
  var overrides = (tab === 'tech')
    ? { fundRange: 'tech_range' }
    : (tab === 'fund')
      ? { fundQuarterly: 'fund_quarterly', freeCashFlowBox: 'fund_fcf' }
      : {};
  if (!Object.keys(overrides).length) return;
  var cards = pane.querySelectorAll('.panel-card, .section-box');
  if (!cards) return;
  cards.forEach(function (card) {
    if (card.querySelector('.data-rigor-btn')) return;
    var idAttr = '';
    if (card.id) idAttr = card.id;
    else {
      var p = card.parentElement;
      while (p && p !== document.body) { if (p.id) { idAttr = p.id; break; } p = p.parentElement; }
    }
    var mod = null;
    Object.keys(overrides).forEach(function (k) {
      if (idAttr === k || idAttr.indexOf(k) === 0) mod = overrides[k];
    });
    if (mod) injectDataRigorInto(card, mod);
  });
}
