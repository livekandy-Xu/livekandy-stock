// ============= 核心业务结构与增长概览 (business_structure.js) =============
// 内在估值 Tab · 只读展示模块。渲染容器 id：bizStructureBox（由 js/detail.js 提供）。
//
// 数据源（三者均为全局只读变量，本模块只读不写，绝不改动数据文件）：
//   1) BUSINESS_SEGMENTS[symbol]              —— business_segments.js
//        { report_date:'YYYY-MM-DD', by_product:[{ name, income(元), cost, profit, ratio(0..1), profit_margin(0..1) }] }
//   2) QUARTERLY_FINANCIALS.bySymbol[symbol]  —— js/quarterly_financials.js
//        [{ period, label, report_date, yoy_revenue(number|null), ... }]（真实结构为 {meta,bySymbol}，
//         本模块同时兼容 QUARTERLY_FINANCIALS[symbol] 直挂数组的写法）
//   3) RESEARCH_REPORTS.bySymbol[symbol]      —— js/research_reports.js
//        { initialized, empty, consensus, reports:[{ institution, period, rating, riskPoints[],
//          coreView(string|{text,confidence}|null), source:{ title,url,publishTime,broker,rawText } }] }
//        注：真实数据里 rawText 挂在 source 下、coreView 为对象；本模块两种形态都兼容。
//
// 展示三件事：①分部业务收入结构（收入/占比/毛利率）②公司整体营收同比 ③研报口径的业务特点与增长驱动。
// 约定：全局脚本（无模块系统 / 无框架），原生 DOM；所有动态文本一律经 bsgEsc() 转义后再拼接（XSS 安全）。

// 研报摘要截断长度（字符）
const BSG_SUMMARY_MAX = 200;

// ---------- 基础工具 ----------

// HTML 转义（与 notes.js noteEscape / report_notes.js rnEsc 同口径，额外转义单引号）
function bsgEsc(v) {
  return String(v == null ? '' : v)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// 数值归一：非法/空值统一返回 null（注意 0 是合法值，不能用真值判断）
function bsgNum(v) {
  if (v == null || v === '') return null;
  const n = Number(v);
  return isFinite(n) ? n : null;
}

// 收入（元）→ 亿元，保留 1 位小数
function bsgYi(income) {
  const n = bsgNum(income);
  return n === null ? '—' : (n / 1e8).toFixed(1);
}

// 比例（0..1）→ 百分比字符串
function bsgPct(ratio, digits) {
  const n = bsgNum(ratio);
  if (n === null) return '—';
  const d = (digits == null) ? 1 : digits;
  return (n * 100).toFixed(d) + '%';
}

// 同比（已是百分数，如 3.46 表示 +3.46%）→ 带符号百分比字符串
function bsgSignedPct(v, digits) {
  const n = bsgNum(v);
  if (n === null) return '—';
  const d = (digits == null) ? 2 : digits;
  const sign = n > 0 ? '+' : (n < 0 ? '−' : '');
  return sign + Math.abs(n).toFixed(d) + '%';
}

// 报告期类型：以 -12-31 结尾视为年报，否则季报
function bsgReportKind(reportDate) {
  const d = String(reportDate == null ? '' : reportDate).trim();
  if (!d) return '';
  return /-12-31$/.test(d) ? '年报' : '季报';
}

// ---------- 数据源读取（全部带 typeof 守卫，缺数据不崩） ----------

// 分部业务数据；无数据返回 null
function bsgGetSegments(symbol) {
  if (typeof BUSINESS_SEGMENTS === 'undefined' || !BUSINESS_SEGMENTS) return null;
  const seg = BUSINESS_SEGMENTS[symbol];
  if (!seg || typeof seg !== 'object') return null;
  return seg;
}

// by_product 列表：过滤脏项 + 按 income 降序（数据侧已排序，此处防御性再排一次）
function bsgSortedProducts(seg) {
  const list = (seg && Array.isArray(seg.by_product)) ? seg.by_product.slice() : [];
  return list
    .filter(function (it) { return it && typeof it === 'object'; })
    .sort(function (a, b) {
      const ia = bsgNum(a.income), ib = bsgNum(b.income);
      return (ib === null ? -Infinity : ib) - (ia === null ? -Infinity : ia);
    });
}

// 单季列表（兼容 {meta,bySymbol} 与 直挂数组 两种形态）
function bsgQuarterList(symbol) {
  if (typeof QUARTERLY_FINANCIALS === 'undefined' || !QUARTERLY_FINANCIALS) return [];
  const byS = QUARTERLY_FINANCIALS.bySymbol;
  if (byS && Array.isArray(byS[symbol])) return byS[symbol];
  if (Array.isArray(QUARTERLY_FINANCIALS[symbol])) return QUARTERLY_FINANCIALS[symbol];
  return [];
}

// 公司整体营收同比：按 report_date 降序取第一条 yoy_revenue 非 null 的季度；全 null 返回 null
function bsgLatestQuarterWithYoy(symbol) {
  const list = bsgQuarterList(symbol).filter(function (r) { return r && typeof r === 'object'; });
  if (!list.length) return null;
  const sorted = list.slice().sort(function (a, b) {
    const ka = String(a.report_date || a.period || '');
    const kb = String(b.report_date || b.period || '');
    return kb.localeCompare(ka);
  });
  for (let i = 0; i < sorted.length; i++) {
    if (bsgNum(sorted[i].yoy_revenue) !== null) return sorted[i];
  }
  return null;
}

// 研报列表：按 source.publishTime 降序；无 publishTime 的保持原序排在其后；无数据返回 []
function bsgSortedReports(symbol) {
  if (typeof RESEARCH_REPORTS === 'undefined' || !RESEARCH_REPORTS || !RESEARCH_REPORTS.bySymbol) return [];
  const entry = RESEARCH_REPORTS.bySymbol[symbol];
  if (!entry || typeof entry !== 'object') return [];
  if (entry.initialized === false || entry.empty === true) return [];
  const reports = Array.isArray(entry.reports) ? entry.reports.filter(Boolean) : [];
  if (!reports.length) return [];
  const dated = reports.filter(function (r) { return r.source && r.source.publishTime; });
  const undated = reports.filter(function (r) { return !(r.source && r.source.publishTime); });
  dated.sort(function (a, b) {
    return String(b.source.publishTime).localeCompare(String(a.source.publishTime));
  });
  return dated.concat(undated);
}

// 最新一条研报（均无 publishTime 时即 reports[0]）；无数据返回 null
function bsgLatestReport(symbol) {
  const list = bsgSortedReports(symbol);
  return list.length ? list[0] : null;
}

// ---------- 研报正文抽取 ----------

// 噪声行判定：markdown 表格行 / <footer> / 「>数据来源：」/ ## 标题 / 空行
function bsgIsNoiseLine(line) {
  const t = String(line == null ? '' : line).trim();
  if (!t) return true;
  if (t.charAt(0) === '|') return true;
  if (t.indexOf('|---') >= 0) return true;
  if (t.indexOf('<footer>') === 0) return true;
  if (t.charAt(0) === '>') return true;
  if (t.indexOf('##') === 0) return true;
  // 增强①：以《开头的行是「相关研究/往期报告」标题列表，非业务观点，直接跳过
  if (t.charAt(0) === '《') return true;
  return false;
}

// 单行清洗：剥掉行内 HTML 标签（含 <footer>…</footer>）、截断行内 markdown 表格片段、压缩空白
function bsgCleanLine(line) {
  let t = String(line == null ? '' : line);
  t = t.replace(/<[^>]*>/g, ' ');
  const bar = t.indexOf('|');
  if (bar >= 0) t = t.slice(0, bar);
  return t.replace(/\s+/g, ' ').trim();
}

// 超长截断
function bsgTruncate(text, max) {
  const t = String(text == null ? '' : text);
  const lim = (max == null) ? BSG_SUMMARY_MAX : max;
  return t.length > lim ? (t.slice(0, lim) + '…') : t;
}

// 从整段文本抽取「首段干净文本」：过滤噪声行 → 取第一个非空行 → 清洗 → 截断
function bsgExtractSummary(text) {
  const raw = String(text == null ? '' : text);
  if (!raw) return '';
  const lines = raw.split('\n');
  for (let i = 0; i < lines.length; i++) {
    if (bsgIsNoiseLine(lines[i])) continue;
    const clean = bsgCleanLine(lines[i]);
    if (clean) return bsgTruncate(clean, BSG_SUMMARY_MAX);
  }
  return '';
}

// coreView：兼容 string 与 { text, confidence } 两种形态（真实数据为后者）
function bsgCoreViewText(report) {
  if (!report) return '';
  const cv = report.coreView;
  if (cv == null) return '';
  if (typeof cv === 'string') return bsgExtractSummary(cv);
  if (typeof cv === 'object' && cv.text) return bsgExtractSummary(cv.text);
  return '';
}

// rawText：兼容顶层 rawText 与 source.rawText（真实数据为后者）
function bsgRawText(report) {
  if (!report) return '';
  if (report.rawText) return String(report.rawText);
  if (report.source && report.source.rawText) return String(report.source.rawText);
  return '';
}

// 业务特点与增长驱动正文：优先 coreView，缺失/为空则回退 rawText 首段
function bsgDriverText(report) {
  const cv = bsgCoreViewText(report);
  if (cv) return cv;
  return bsgExtractSummary(bsgRawText(report));
}

// 研报出处小字：机构 · 报告期 · 发布日期
function bsgReportMeta(report) {
  if (!report) return '';
  const src = report.source || {};
  return [report.institution || src.broker || '', report.period || '', src.publishTime || '']
    .filter(function (x) { return !!x; })
    .join(' · ');
}

// ---------- 分块渲染 ----------

// 增长概览行：公司整体营收同比
function bsgRenderGrowthRow(symbol) {
  const q = bsgLatestQuarterWithYoy(symbol);
  const v = q ? bsgNum(q.yoy_revenue) : null;
  let cls = 'bs-flat';
  let txt = '—';
  if (v !== null) {
    cls = v > 0 ? 'bs-pos' : (v < 0 ? 'bs-neg' : 'bs-flat');
    txt = bsgSignedPct(v);
  }
  const meta = q ? [q.label || '', q.report_date || ''].filter(function (x) { return !!x; }).join(' · ') : '';
  const tail = (v === null)
    ? '<span class="bs-growth-meta">暂无营收同比数据</span>'
    : (meta ? '<span class="bs-growth-meta">' + bsgEsc(meta) + '</span>' : '');
  return '<div class="bs-growth-row">' +
    '<span class="bs-growth-k">公司整体营收同比</span>' +
    '<span class="bs-growth-v ' + cls + '">' + bsgEsc(txt) + '</span>' +
    tail +
    '</div>';
}

// 业务结构表：业务/产品 | 收入(亿) | 收入占比 | 毛利率
function bsgRenderTable(products) {
  const rows = products.map(function (p) {
    const ratio = bsgNum(p.ratio);
    const barW = (ratio === null) ? 0 : Math.max(0, Math.min(100, ratio * 100));
    return '<tr>' +
      '<td class="bs-name">' + bsgEsc(p.name || '—') + '</td>' +
      '<td class="bs-num bs-mono">' + bsgEsc(bsgYi(p.income)) + '</td>' +
      '<td class="bs-num">' +
        '<span class="bs-ratio-cell">' +
          '<span class="bs-mono">' + bsgEsc(bsgPct(p.ratio)) + '</span>' +
          '<span class="bs-bar"><span class="bs-bar-in" style="width:' + barW.toFixed(1) + '%"></span></span>' +
        '</span>' +
      '</td>' +
      '<td class="bs-num bs-mono">' + bsgEsc(bsgPct(p.profit_margin)) + '</td>' +
      '</tr>';
  }).join('');
  return '<div class="bs-table-wrap">' +
    '<table class="bs-table">' +
      '<thead><tr>' +
        '<th>业务/产品</th>' +
        '<th class="bs-num">收入(亿)</th>' +
        '<th class="bs-num">收入占比</th>' +
        '<th class="bs-num">毛利率</th>' +
      '</tr></thead>' +
      '<tbody>' + rows + '</tbody>' +
    '</table>' +
    '</div>';
}

// 业务特点与增长驱动（公司级，取自最新一条研报）
function bsgRenderDriver(symbol) {
  const head = '<div class="bs-sub-h">业务特点与增长驱动</div>';
  const rep = bsgLatestReport(symbol);
  if (!rep) {
    return '<div class="bs-subsection">' + head + '<div class="bs-empty-sm">暂无研报数据</div></div>';
  }
  const meta = bsgReportMeta(rep);
  const text = bsgDriverText(rep);
  const body = text
    ? '<div class="bs-drive-text">' + bsgEsc(text) + '</div>'
    : '<div class="bs-empty-sm">该研报未提供可展示的核心观点摘要</div>';
  const risks = Array.isArray(rep.riskPoints)
    ? rep.riskPoints.filter(function (r) { return r != null && String(r).trim() !== ''; })
    : [];
  const riskHtml = risks.length
    ? '<div class="bs-risk">' +
        '<div class="bs-risk-h">关注风险 / 特点</div>' +
        '<ul class="bs-risk-list">' +
          risks.map(function (r) { return '<li>' + bsgEsc(String(r).trim()) + '</li>'; }).join('') +
        '</ul>' +
      '</div>'
    : '';
  return '<div class="bs-subsection">' +
    head +
    (meta ? '<div class="bs-src">来源研报：' + bsgEsc(meta) + '</div>' : '') +
    body +
    riskHtml +
    '</div>';
}

// ---------- 主入口 ----------

// s: 股票对象（含 symbol / code / name）。所有数据一律用 s.symbol 取。
function renderBusinessStructure(s) {
  const el = document.getElementById('bizStructureBox');
  if (!el) return;
  if (!s || !s.symbol) { el.innerHTML = ''; return; }

  const symbol = s.symbol;
  const title = '<div class="section-title">核心业务结构与增长概览</div>';

  const seg = bsgGetSegments(symbol);
  const products = seg ? bsgSortedProducts(seg) : [];
  if (!seg || !products.length) {
    el.innerHTML = title + '<div class="bs-empty">暂无分部业务数据</div>';
    return;
  }

  const kind = bsgReportKind(seg.report_date);
  const sub = '<div class="bs-sub">基于最新财报：' + bsgEsc(seg.report_date || '—') +
    (kind ? '（' + bsgEsc(kind) + '）' : '') + '</div>';

  el.innerHTML = title + sub +
    bsgRenderGrowthRow(symbol) +
    bsgRenderTable(products) +
    bsgRenderDriver(symbol);
}
