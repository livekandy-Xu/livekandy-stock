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
// T04 取数收口：改由 L0 hxFacts + L2 hxTrendOf(facts,'revenue') 供数（排序与形态兼容都在 L0/L2 完成），
// 本函数只做「挑第一条同比非空」并把结果还原成调用方期望的原始行形态（yoy_revenue / label / report_date）。
// ★ 纯重构：返回值语义与改造前逐字一致，bsgRenderGrowthRow 的渲染结果零变化。
// span 传 facts.quarters.length 是为了与旧实现「扫描全部季度」对齐（hxTrendOf 默认只看近 8 季）。
function bsgLatestQuarterWithYoy(symbol) {
  if (typeof hxFacts === 'function' && typeof hxTrendOf === 'function') {
    let facts = null;
    try { facts = hxFacts(symbol); } catch (e) { facts = null; }
    if (facts && Array.isArray(facts.quarters) && facts.quarters.length) {
      const trend = hxTrendOf(facts, 'revenue', { span: facts.quarters.length });
      const pts = (trend && Array.isArray(trend.series)) ? trend.series : [];
      for (let i = 0; i < pts.length; i++) {
        if (bsgNum(pts[i].yoy) !== null) {
          return { yoy_revenue: pts[i].yoy, label: pts[i].label, report_date: pts[i].date };
        }
      }
      return null;
    }
    if (facts) return null;   // facts 可用但无季报 → 与旧实现的「空列表」同义
  }
  // 降级：L0/L2 未加载时沿用原实现，行为不变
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

// ============= 业务特点与增长驱动（T02 试点改造） =============
// 改造要点（对照《调整优化方案》方向 1 / 9.5 / 9.6）：
//   · 数据来源由「reports[0] 单份研报」升级为 hxFacts(symbol) 全量事实包（12 份研报 + 季报 + 新闻）；
//   · 四步骨架：① 完整性守卫 → ② 原始展示 → ③ 派生指标 → ④ 叙事结论；
//   · 每条结论必须携带来源（hxProvTags / hxProvTag），无源结论在 L3 已被拦截；
//   · 统一空态：任一来源缺失都出「数据待补充（缺：XXX）」，绝不静默消失。
// 降级策略：L0/L2/L3 未加载（或 hxFacts 抛错）时回退到旧版单研报渲染 bsgRenderDriverLegacy，不白屏。

// 本区块声明依赖的源类（第①步完整性守卫用）
const BSG_DRIVER_SOURCES = ['reports', 'quarters', 'news'];
// 第②步「原始展示」最多直接列出的研报条数（其余仍参与下方合成）
const BSG_REPORT_PREVIEW = 4;
// 第④步研报观点最多取几条
const BSG_DRIVER_RESEARCH_MAX = 3;
// 第④步风险清单最多展示条数
const BSG_RISK_MAX = 12;
// 研报标题在原始展示行内的截断长度
const BSG_REP_TITLE_MAX = 42;
// 趋势方向 → 中文措辞 / 涨跌配色类（复用既有 bs-pos / bs-neg / bs-flat）
const BSG_DIR_WORD = { up: '走高', down: '回落', flat: '基本持平', volatile: '震荡', unknown: '趋势不明' };
const BSG_DIR_CLASS = { up: 'bs-pos', down: 'bs-neg', flat: 'bs-flat', volatile: 'bs-flat', unknown: 'bs-flat' };

// ---------- L1 桥接（L1 缺席时静默降级，不影响主流程） ----------

// 多来源折叠 chip；开关关闭或无源时返回空串
function bsgProv(basedOn) {
  if (typeof hxProvTags !== 'function') return '';
  return hxProvTags(basedOn);
}

// 单来源标签
function bsgProvOne(source, prefix) {
  if (typeof hxProvTag !== 'function') return '';
  return hxProvTag(source, { prefix: (prefix == null ? '来源：' : prefix) });
}

// 统一「数据待补充」空态；L1 缺席时用同文案的本地实现兜底
function bsgGap(missing, note) {
  if (typeof hxRenderGap === 'function') return hxRenderGap(missing, note ? { note: note } : null);
  const labels = (Array.isArray(missing) ? missing : []).map(function (k) {
    return (typeof HX_KEY_LABEL !== 'undefined' && HX_KEY_LABEL && HX_KEY_LABEL[k]) ? HX_KEY_LABEL[k] : k;
  }).filter(function (x) { return !!x; });
  if (!labels.length) return '';
  return '<div class="hx-gap"><span class="hx-gap-ic" aria-hidden="true">◍</span>' +
    '<span class="hx-gap-t">数据待补充（缺：' + bsgEsc(labels.join('、')) + '）</span>' +
    (note ? '<span class="hx-gap-note">' + bsgEsc(note) + '</span>' : '') + '</div>';
}

// 事实信封拆包（L0 缺席时按裸值处理）
function bsgUnwrap(fact) {
  if (typeof hxValueOf === 'function') return hxValueOf(fact);
  return (fact && typeof fact === 'object' && 'value' in fact) ? fact.value : fact;
}

// ---------- 第②步：原始展示（研报原文口径，每条注明来源） ----------

function bsgRenderRepOverview(facts) {
  const h = '<div class="bs-hx-h">机构研报（原始口径）</div>';
  const reps = Array.isArray(facts.reports) ? facts.reports : [];
  if (!reps.length) return '<div class="bs-hx-block">' + h + bsgGap(['reports']) + '</div>';

  // 汇总：份数 / 机构数 / 发布日期区间
  const insts = [];
  let latest = '', earliest = '';
  for (let i = 0; i < reps.length; i++) {
    const r = bsgUnwrap(reps[i]) || {};
    if (r.institution && insts.indexOf(r.institution) < 0) insts.push(r.institution);
    const pt = String(r.publishTime || '');
    if (pt) {
      if (!latest || pt > latest) latest = pt;
      if (!earliest || pt < earliest) earliest = pt;
    }
  }
  const range = (earliest && latest)
    ? (earliest === latest ? latest : earliest + ' ~ ' + latest)
    : '发布日期缺失';
  const summary = '<div class="bs-hx-sum">共 ' + reps.length + ' 份 · ' + insts.length + ' 家机构 · ' +
    bsgEsc(range) + '</div>';

  // 明细行：评级 / 报告期 / 标题，来源信息交给 provenance chip（避免与机构名重复）
  const rows = reps.slice(0, BSG_REPORT_PREVIEW).map(function (f) {
    const r = bsgUnwrap(f) || {};
    const rating = r.rating
      ? '<span class="bs-hx-rep-rt">' + bsgEsc(r.rating) + '</span>'
      : '<span class="bs-hx-rep-rt bs-hx-na">评级未披露</span>';
    const period = r.period ? '<span class="bs-hx-rep-pd">' + bsgEsc(r.period) + '</span>' : '';
    const title = r.title
      ? bsgEsc(bsgTruncate(String(r.title), BSG_REP_TITLE_MAX))
      : bsgEsc(r.institution || '未署名机构') + ' 研报';
    return '<li class="bs-hx-rep">' +
      rating + period +
      '<span class="bs-hx-rep-tt">' + title + '</span>' +
      bsgProvOne(f.source) +
      '</li>';
  }).join('');

  const rest = reps.length - Math.min(reps.length, BSG_REPORT_PREVIEW);
  const more = rest > 0
    ? '<div class="bs-hx-more">另有 ' + rest + ' 份已纳入下方风险与驱动合成</div>'
    : '';
  return '<div class="bs-hx-block">' + h + summary +
    '<ul class="bs-hx-rep-list">' + rows + '</ul>' + more + '</div>';
}

// ---------- 第③步：派生指标（本地计算，营收 / 归母净利近 8 季趋势） ----------

function bsgRenderTrendMetrics(facts) {
  const h = '<div class="bs-hx-h">财报派生指标（本地计算）</div>';
  if (typeof hxTrendOf !== 'function') return '';
  if (!Array.isArray(facts.quarters) || !facts.quarters.length) {
    return '<div class="bs-hx-block">' + h + bsgGap(['quarters']) + '</div>';
  }
  const metrics = ['revenue', 'profit'];
  const rows = [];
  for (let i = 0; i < metrics.length; i++) {
    const tr = hxTrendOf(facts, metrics[i]);
    if (!tr || !tr.available) continue;
    const cls = BSG_DIR_CLASS[tr.direction] || 'bs-flat';
    const val = (tr.latest === null) ? '—' : bsgSignedPct(tr.latest);
    const dirWord = BSG_DIR_WORD[tr.direction] || '';
    const dir = ((tr.direction === 'up' || tr.direction === 'down') && tr.streak >= 2)
      ? ('连续 ' + tr.streak + ' 季' + dirWord)
      : dirWord;
    rows.push('<li class="bs-hx-metric">' +
      '<span class="bs-hx-m-k">' + bsgEsc(tr.label) + '同比</span>' +
      '<span class="bs-hx-m-v bs-mono ' + cls + '">' + bsgEsc(val) + '</span>' +
      '<span class="bs-hx-m-x">' + bsgEsc(tr.latestLabel || '') + '</span>' +
      '<span class="bs-hx-m-d">' + bsgEsc(dir) + '（近 ' + tr.span + ' 季）</span>' +
      bsgProv(tr.basedOn) +
      '</li>');
  }
  if (!rows.length) {
    return '<div class="bs-hx-block">' + h + bsgGap(['quarters'], '季报缺少同比字段，无法计算趋势') + '</div>';
  }
  return '<div class="bs-hx-block">' + h + '<ul class="bs-hx-metric-list">' + rows.join('') + '</ul></div>';
}

// ---------- 第④步之一：增长驱动（三路合成，每条带来源） ----------

function bsgRenderDriverList(facts) {
  const h = '<div class="bs-hx-h">增长驱动（研报观点 / 财报趋势 / 新闻关注度）</div>';
  if (typeof hxSummarizeDrivers !== 'function') return '';
  const list = hxSummarizeDrivers(facts, { maxResearch: BSG_DRIVER_RESEARCH_MAX });
  if (!list.length) {
    // 三路全空：明说缺哪些源，而不是静默消失
    const miss = [];
    if (!(Array.isArray(facts.reports) && facts.reports.length)) miss.push('reports');
    if (!(Array.isArray(facts.quarters) && facts.quarters.length)) miss.push('quarters');
    if (!facts.news) miss.push('news');
    return '<div class="bs-hx-block">' + h + bsgGap(miss.length ? miss : ['coreView']) + '</div>';
  }
  const items = list.map(function (c) {
    const route = String(c.route || 'other');
    return '<li class="bs-hx-drive-li">' +
      '<span class="bs-hx-route bs-hx-route-' + bsgEsc(route) + '">' + bsgEsc(c.routeLabel || '') + '</span>' +
      '<span class="bs-hx-drive-t">' + bsgEsc(c.text) + '</span>' +
      bsgProv(c.basedOn) +
      '</li>';
  }).join('');

  // 明示未覆盖的路径（方向 4：缺什么要说出来）
  const got = {};
  for (let i = 0; i < list.length; i++) got[String(list[i].route || '')] = true;
  const lack = [];
  if (!got.research) lack.push('研报观点');
  if (!got.financial) lack.push('财报趋势');
  if (!got.news) lack.push('新闻关注度');
  const lackHtml = lack.length
    ? '<div class="bs-hx-more">未覆盖路径：' + bsgEsc(lack.join('、')) + '（对应来源暂缺）</div>'
    : '';
  return '<div class="bs-hx-block">' + h +
    '<ul class="bs-hx-drive-list">' + items + '</ul>' + lackHtml + '</div>';
}

// ---------- 第④步之二：风险合成（多研报去重 + 提及次数 + 排序） ----------

function bsgRenderRiskList(facts) {
  const h = '<div class="bs-risk-h">关注风险 / 特点（多研报合成）</div>';
  if (typeof hxSynthesizeRisks !== 'function') return '';
  const list = hxSynthesizeRisks(facts, { window: '12m', minWeight: 1 });
  if (!list.length) {
    // 统一空态：固定文案「数据待补充（缺：研报风险点）」
    return '<div class="bs-risk">' + h + bsgGap(['riskPoints']) + '</div>';
  }
  const shown = list.slice(0, BSG_RISK_MAX);
  const items = shown.map(function (c) {
    const w = bsgNum(c.weight) || 1;
    const wCls = w > 1 ? 'bs-hx-w bs-hx-w-hot' : 'bs-hx-w';
    const stale = c.stale ? '<span class="bs-hx-stale" title="全部提及均早于近 12 个月窗口">较早</span>' : '';
    return '<li>' +
      '<span class="bs-hx-risk-t">' + bsgEsc(c.text) + '</span>' +
      '<span class="' + wCls + '">提及 ' + w + ' 次</span>' +
      stale +
      bsgProv(c.basedOn) +
      '</li>';
  }).join('');
  const rest = list.length - shown.length;
  const more = rest > 0 ? '<div class="bs-hx-more">另有 ' + rest + ' 条低频风险未展开</div>' : '';
  return '<div class="bs-risk">' + h +
    '<ul class="bs-risk-list bs-hx-risk-list">' + items + '</ul>' + more + '</div>';
}

// ---------- 主体：四步骨架编排 ----------

function bsgRenderDriver(symbol) {
  const head = '<div class="bs-sub-h">业务特点与增长驱动</div>';
  // 依赖守卫：L0 未加载则回退旧版渲染
  if (typeof hxFacts !== 'function') return bsgRenderDriverLegacy(symbol);
  let facts = null;
  try { facts = hxFacts(symbol); } catch (e) { facts = null; }
  if (!facts) return bsgRenderDriverLegacy(symbol);

  const body = [];

  // ① 完整性守卫
  const guardNote = { note: '以下各分块会逐项标明缺口' };
  let guard = { ok: true, missing: [], html: '' };
  if (typeof hxRenderStageGuard === 'function') {
    guard = hxRenderStageGuard(facts, BSG_DRIVER_SOURCES, guardNote);
  } else if (typeof hxStageGuard === 'function') {
    const g = hxStageGuard(facts, BSG_DRIVER_SOURCES);
    guard = { ok: g.ok, missing: g.missing, html: g.ok ? '' : bsgGap(g.missing, guardNote.note) };
  }
  if (!guard.ok && guard.html) body.push(guard.html);
  if (typeof hxCompleteness === 'function' && typeof hxRenderCompleteness === 'function') {
    const badge = hxRenderCompleteness(hxCompleteness(facts));
    if (badge) body.push('<div class="bs-hx-badge">' + badge + '</div>');
  }

  // ② 原始展示 → ③ 派生指标 → ④ 叙事结论
  body.push(bsgRenderRepOverview(facts));
  body.push(bsgRenderTrendMetrics(facts));
  body.push(bsgRenderDriverList(facts));
  body.push(bsgRenderRiskList(facts));

  const inner = body.filter(function (x) { return !!x; }).join('');
  return '<div class="bs-subsection">' + head +
    (inner || '<div class="bs-empty-sm">暂无可展示内容</div>') +
    '</div>';
}

// ---------- 旧版渲染（降级路径，保持 T01 之前的行为不变） ----------

// 业务特点与增长驱动（公司级，取自最新一条研报）
function bsgRenderDriverLegacy(symbol) {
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
