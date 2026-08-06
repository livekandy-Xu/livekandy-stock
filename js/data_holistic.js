// ============= L0 · 整体化数据组装层 (data_holistic.js) =============
// 职责：把散落的全局数据对象组装成「单只个股的整体事实包（facts）」，逐条贴上来源（provenance），
//       并给出完整性评估。本层**只取数、只归一、只贴源**，不产生任何判断性文字，也不碰 DOM。
//
// ⚠️ 三条硬约束（详见 docs/stockinsight-holistic-data-plan.md 第 3.2 / 5.2 节）：
//   1) 惰性构建：绝不在脚本加载时组装。数据文件（research_reports.js / roe_history.js 等）在
//      prototype.html 中排在本文件之后，只有 render 期（用户点开个股）调用 hxFacts() 时才保证已就位。
//   2) 显式 typeof 探针：数据文件普遍用顶层 `const X = {...}` 声明，const 进入全局词法环境
//      **不会挂到 window 上**，因此禁止 window['X'] / SOURCES.map 动态查表，每个源必须写死一个探针。
//   3) 只读：本层绝不写回任何全局数据对象，也绝不改动 fetch_*.py 产出的数据文件。
//
// 对外入口：hxFacts(symbol) —— 惰性构建 + 缓存；hxInvalidate(symbol?) —— 清缓存。

// ---------- 常量 ----------

// 六种来源类型（方向 5 · 方案 5.3）
const HX_SRC_TYPE = {
  FINANCIAL: 'financial_report',  // 官方财报
  RESEARCH: 'research',           // 机构研报
  NEWS: 'news',                   // 新闻
  MARKET: 'market',               // 行情 / 市场数据
  DERIVED: 'derived',             // 本地推导
  USER: 'user'                    // 用户自填
};

// 参与完整性打分的「核心源类」（6 类）。holders / user 为附加探针，不计分（详见 hxCompleteness 注释）。
const HX_CORE_KEYS = ['base', 'segments', 'quarters', 'reports', 'news', 'roe'];

// 源类中文名（用于「数据待补充（缺：XXX）」文案，全站统一口径）
const HX_KEY_LABEL = {
  base: '行情快照',
  segments: '分部业务',
  quarters: '季度财报',
  reports: '机构研报',
  news: '新闻报道',
  roe: 'ROE 历史',
  holders: '股东结构',
  user: '我的笔记',
  riskPoints: '研报风险点',
  coreView: '研报核心观点'
};

// 完整性阈值（方案 10.4 第 5 条：≥0.8 full，>0 partial，=0 empty；阈值待评审）
const HX_COMPLETE_FULL = 0.8;

// facts 缓存：symbol -> facts。绝不在加载时预热。
const HX_FACTS_CACHE = {};

// ---------- provenance 信封 ----------

/**
 * 构造 source 对象（单条来源描述）。
 * @param {string} type 六种来源类型之一，见 HX_SRC_TYPE
 * @param {string} ref 人类可读出处，如「华泰 2026-01-09 研报」
 * @param {string|null} date 出处日期 YYYY-MM-DD
 * @param {string|null} url 可回溯链接
 * @param {string} confidence high | medium | low
 * @returns {{type:string, ref:string, date:(string|null), url:(string|null), confidence:string}}
 */
function hxSrc(type, ref, date, url, confidence) {
  const t = String(type == null ? HX_SRC_TYPE.DERIVED : type);
  const c = String(confidence == null ? 'medium' : confidence);
  return {
    type: t,
    ref: String(ref == null ? '' : ref),
    date: (date == null || date === '') ? null : String(date),
    url: (url == null || url === '') ? null : String(url),
    confidence: (c === 'high' || c === 'medium' || c === 'low') ? c : 'medium'
  };
}

/**
 * 包裹单条事实信封。value 允许为 null（表示「已知缺失」，仍带来源可回溯）。
 * @param {*} value 事实值
 * @param {object} source hxSrc() 产物
 * @returns {{value:*, source:object}}
 */
function hxFact(value, source) {
  return {
    value: (value === undefined) ? null : value,
    source: source || hxSrc(HX_SRC_TYPE.DERIVED, '未标注来源', null, null, 'low')
  };
}

/** 是否为事实信封 */
function hxIsFact(x) {
  return !!(x && typeof x === 'object' && 'value' in x && 'source' in x);
}

/** 取值：传入事实信封则解包，传入裸值则原样返回 */
function hxValueOf(x) {
  return hxIsFact(x) ? x.value : x;
}

/** 事实是否有可用值（null / '' 视为无值；0 与 false 是合法值） */
function hxHasValue(x) {
  const v = hxValueOf(x);
  return !(v === null || v === undefined || v === '');
}

/** 从任意混合数组中收集去重后的 source 列表（供 basedOn 累积） */
function hxCollectSources(list) {
  const out = [];
  const seen = {};
  const arr = Array.isArray(list) ? list : [];
  for (let i = 0; i < arr.length; i++) {
    const s = hxIsFact(arr[i]) ? arr[i].source : arr[i];
    if (!s || typeof s !== 'object' || !s.type) continue;
    const key = s.type + '|' + s.ref + '|' + (s.date || '');
    if (seen[key]) continue;
    seen[key] = true;
    out.push(s);
  }
  return out;
}

// ---------- 内部小工具 ----------

/** 数值归一：非法/空值统一返回 null（0 是合法值） */
function hxNum(v) {
  if (v == null || v === '') return null;
  const n = Number(v);
  return isFinite(n) ? n : null;
}

/** 报告期类型：以 -12-31 结尾视为年报，否则季报 */
function hxPeriodKind(reportDate) {
  const d = String(reportDate == null ? '' : reportDate).trim();
  if (!d) return '报告期';
  return /-12-31$/.test(d) ? '年报' : '季报';
}

/** 全局数据文件的生成时间（DATA_META 缺失时返回 null） */
function hxDataDate() {
  if (typeof DATA_META === 'undefined' || !DATA_META || !DATA_META.generatedAt) return null;
  return String(DATA_META.generatedAt).slice(0, 10);
}

/** 'YYYY-MM-DD' 字符串转 Date；不可解析返回 null */
function hxParseDate(s) {
  const t = String(s == null ? '' : s).trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(t)) return null;
  const d = new Date(t + 'T00:00:00');
  return isNaN(d.getTime()) ? null : d;
}

/** 带市场后缀的 symbol → 裸代码（'002594.SZ' -> '002594'），供裸代码为 key 的数据源使用 */
function hxBareCode(symbol) {
  return String(symbol == null ? '' : symbol).split('.')[0];
}

// ---------- 显式 typeof 探针（每源一个，缺失一律返回 null） ----------
// ⚠️ 禁止改写为 window[name] 动态查找：数据文件用顶层 const 声明，不挂 window（方案 3.2 发现 B）。

/**
 * 探针①：行情 / 估值基础盘。优先 state.js 的 allStocks（已合并自选与自定义），
 * 回退 REAL_STOCK_DATA、EXTRA_STOCKS。
 */
function hxProbeBase(symbol) {
  const sym = String(symbol == null ? '' : symbol);
  if (!sym) return null;
  let hit = null;
  if (typeof allStocks !== 'undefined' && Array.isArray(allStocks)) {
    for (let i = 0; i < allStocks.length; i++) {
      if (allStocks[i] && allStocks[i].symbol === sym) { hit = allStocks[i]; break; }
    }
  }
  if (!hit && typeof REAL_STOCK_DATA !== 'undefined' && Array.isArray(REAL_STOCK_DATA)) {
    for (let i = 0; i < REAL_STOCK_DATA.length; i++) {
      if (REAL_STOCK_DATA[i] && REAL_STOCK_DATA[i].symbol === sym) { hit = REAL_STOCK_DATA[i]; break; }
    }
  }
  if (!hit && typeof EXTRA_STOCKS !== 'undefined' && Array.isArray(EXTRA_STOCKS)) {
    for (let i = 0; i < EXTRA_STOCKS.length; i++) {
      if (EXTRA_STOCKS[i] && EXTRA_STOCKS[i].symbol === sym) { hit = EXTRA_STOCKS[i]; break; }
    }
  }
  return hit || null;
}

/** 探针②：分部业务（BUSINESS_SEGMENTS） */
function hxProbeSegments(symbol) {
  if (typeof BUSINESS_SEGMENTS === 'undefined' || !BUSINESS_SEGMENTS) return null;
  const seg = BUSINESS_SEGMENTS[symbol];
  if (!seg || typeof seg !== 'object') return null;
  if (!Array.isArray(seg.by_product) || !seg.by_product.length) return null;
  return seg;
}

/** 探针③：单季财报（QUARTERLY_FINANCIALS，兼容 {meta,bySymbol} 与直挂数组两种形态） */
function hxProbeQuarters(symbol) {
  if (typeof QUARTERLY_FINANCIALS === 'undefined' || !QUARTERLY_FINANCIALS) return null;
  const byS = QUARTERLY_FINANCIALS.bySymbol;
  if (byS && Array.isArray(byS[symbol]) && byS[symbol].length) return byS[symbol];
  if (Array.isArray(QUARTERLY_FINANCIALS[symbol]) && QUARTERLY_FINANCIALS[symbol].length) {
    return QUARTERLY_FINANCIALS[symbol];
  }
  return null;
}

/** 探针④：机构研报（RESEARCH_REPORTS），返回整个 entry（含 consensus） */
function hxProbeReports(symbol) {
  if (typeof RESEARCH_REPORTS === 'undefined' || !RESEARCH_REPORTS || !RESEARCH_REPORTS.bySymbol) return null;
  const entry = RESEARCH_REPORTS.bySymbol[symbol];
  if (!entry || typeof entry !== 'object') return null;
  if (entry.initialized === false || entry.empty === true) return null;
  if (!Array.isArray(entry.reports) || !entry.reports.length) return null;
  return entry;
}

/** 探针⑤：新闻报道量（NEWS_COUNT） */
function hxProbeNews(symbol) {
  if (typeof NEWS_COUNT === 'undefined' || !NEWS_COUNT || !NEWS_COUNT.bySymbol) return null;
  const entry = NEWS_COUNT.bySymbol[symbol];
  if (!entry || typeof entry !== 'object') return null;
  if (entry.initialized === false || entry.empty === true) return null;
  const hasItems = Array.isArray(entry.items) && entry.items.length > 0;
  const hasCounts = !!(entry.counts && typeof entry.counts === 'object');
  if (!hasItems && !hasCounts) return null;
  return entry;
}

/** 探针⑥：年度 ROE 历史（ROE_HISTORY，兼容 bySymbol 与直挂两种形态） */
function hxProbeRoe(symbol) {
  if (typeof ROE_HISTORY === 'undefined' || !ROE_HISTORY) return null;
  let arr = null;
  if (ROE_HISTORY.bySymbol && Array.isArray(ROE_HISTORY.bySymbol[symbol])) arr = ROE_HISTORY.bySymbol[symbol];
  else if (Array.isArray(ROE_HISTORY[symbol])) arr = ROE_HISTORY[symbol];
  if (!arr || !arr.length) return null;
  return arr;
}

/**
 * 探针⑦（附加，不计分）：股东结构（HOLDERS_DATA，裸代码为 key）。
 * 现库内全部为 isDemo 合成数据，为避免把演示数据当事实，isDemo 一律视为缺失。
 */
function hxProbeHolders(symbol) {
  if (typeof HOLDERS_DATA === 'undefined' || !HOLDERS_DATA) return null;
  const entry = HOLDERS_DATA[hxBareCode(symbol)] || HOLDERS_DATA[symbol];
  if (!entry || typeof entry !== 'object') return null;
  if (entry.isDemo === true) return null;
  return entry;
}

/**
 * 探针⑧（附加，不计分）：用户自填（report_notes / notes）。只读，本期不参与叙事合成（方案 10.4 第 6 条）。
 */
function hxProbeUser(symbol) {
  const out = { reportNotes: [], notes: [] };
  try {
    if (typeof loadReportNotes === 'function') {
      const rn = loadReportNotes(symbol);
      if (Array.isArray(rn)) out.reportNotes = rn;
    }
  } catch (e) { out.reportNotes = []; }
  try {
    if (typeof loadNotes === 'function') {
      const all = loadNotes();
      if (Array.isArray(all)) {
        out.notes = all.filter(function (n) {
          return n && (n.symbol === symbol || n.symbol === hxBareCode(symbol));
        });
      }
    }
  } catch (e) { out.notes = []; }
  if (!out.reportNotes.length && !out.notes.length) return null;
  return out;
}

// ---------- 归一化 + 贴源（各源一个 build 函数） ----------

/** 行情基础盘 → 逐字段 hxFact */
function hxBuildBase(symbol, raw) {
  if (!raw) return null;
  const d = hxDataDate();
  const src = hxSrc(HX_SRC_TYPE.MARKET, '行情快照' + (d ? ' ' + d : ''), d, null, 'high');
  return {
    name: raw.name || '',
    currency: raw.currency || '',
    market: raw.market || '',
    price: hxFact(hxNum(raw.current_price), src),
    prevClose: hxFact(hxNum(raw.prev_close), src),
    peTtm: hxFact(hxNum(raw.pe_ttm), src),
    pb: hxFact(hxNum(raw.pb), src),
    epsTtm: hxFact(hxNum(raw.eps_ttm), src),
    marketCapYi: hxFact(hxNum(raw.total_market_cap_yi), src),
    dividendYield: hxFact(hxNum(raw.dividend_yield), src),
    _src: src
  };
}

/** 分部业务 → 排序（income 降序）+ 贴源 */
function hxBuildSegments(raw) {
  if (!raw) return null;
  const reportDate = raw.report_date || null;
  const kind = hxPeriodKind(reportDate);
  const src = hxSrc(HX_SRC_TYPE.FINANCIAL, (reportDate || '') + kind, reportDate, null, 'high');
  const items = raw.by_product
    .filter(function (it) { return it && typeof it === 'object'; })
    .slice()
    .sort(function (a, b) {
      const ia = hxNum(a.income), ib = hxNum(b.income);
      return (ib === null ? -Infinity : ib) - (ia === null ? -Infinity : ia);
    })
    .map(function (it) {
      return hxFact({
        name: it.name || '—',
        income: hxNum(it.income),
        cost: hxNum(it.cost),
        profit: hxNum(it.profit),
        ratio: hxNum(it.ratio),
        margin: hxNum(it.profit_margin)
      }, src);
    });
  if (!items.length) return null;
  return { reportDate: reportDate, kind: kind, items: items, raw: raw, _src: src };
}

/**
 * 单季财报 → 按 report_date 降序 + 贴源。
 * 形态兼容（{meta,bySymbol} / 直挂数组）已在 hxProbeQuarters 收口，调用方一律不再自行判形态。
 * ⚠️ value.raw 为**原始行对象的引用**（T04 追加，只增不改）：归一化字段只覆盖常用项，
 *    现金流量（net_cash_flow_*_yi / capex_yi / free_cash_flow_yi）等长尾字段不逐个搬运，
 *    图表类消费方（panels_fund）经 raw 读原始行即可，避免 L1 回到裸读全局。
 */
function hxBuildQuarters(raw) {
  if (!raw) return null;
  const list = raw.filter(function (r) { return r && typeof r === 'object'; });
  if (!list.length) return null;
  const sorted = list.slice().sort(function (a, b) {
    const ka = String(a.report_date || a.period || '');
    const kb = String(b.report_date || b.period || '');
    return kb.localeCompare(ka);
  });
  return sorted.map(function (q) {
    const label = q.label || q.period || '';
    const rd = q.report_date || null;
    const src = hxSrc(HX_SRC_TYPE.FINANCIAL, label + hxPeriodKind(rd), rd, null,
      q.unconfirmed ? 'medium' : 'high');
    return hxFact({
      period: q.period || '',
      label: label,
      reportDate: rd,
      revenueYi: hxNum(q.revenue_yi),
      netProfitYi: hxNum(q.net_profit_yi),
      yoyRevenue: hxNum(q.yoy_revenue),
      yoyProfit: hxNum(q.yoy_profit),
      freeCashFlowYi: hxNum(q.free_cash_flow_yi),
      assetLiabRatio: hxNum(q.asset_liab_ratio),
      unconfirmed: q.unconfirmed === true,
      raw: q
    }, src);
  });
}

/** coreView：兼容 string 与 {text, confidence} 两种形态 */
function hxCoreViewRaw(report) {
  if (!report) return '';
  const cv = report.coreView;
  if (cv == null) return '';
  if (typeof cv === 'string') return cv;
  if (typeof cv === 'object' && cv.text) return String(cv.text);
  return '';
}

/** rawText：兼容顶层 rawText 与 source.rawText（真实数据为后者） */
function hxRawTextOf(report) {
  if (!report) return '';
  if (report.rawText) return String(report.rawText);
  if (report.source && report.source.rawText) return String(report.source.rawText);
  return '';
}

/**
 * trendPoints 归一（优雅降级：字段当前不存在，Python 侧再生后自动点亮 —— 方案 10.1）。
 * 兼容 ['文本'] 与 [{text}] 两种形态；缺失返回空数组。
 */
function hxTrendPointsOf(report) {
  if (!report) return [];
  const tp = report.trendPoints;
  if (!Array.isArray(tp)) return [];
  const out = [];
  for (let i = 0; i < tp.length; i++) {
    const it = tp[i];
    if (it == null) continue;
    if (typeof it === 'string') { if (it.trim()) out.push(it.trim()); continue; }
    if (typeof it === 'object' && it.text && String(it.text).trim()) out.push(String(it.text).trim());
  }
  return out;
}

/** 研报 → 按 source.publishTime 降序（无日期的排在其后）+ 贴源 */
function hxBuildReports(entry) {
  if (!entry) return null;
  const reports = entry.reports.filter(Boolean);
  if (!reports.length) return null;
  const dated = reports.filter(function (r) { return r.source && r.source.publishTime; });
  const undated = reports.filter(function (r) { return !(r.source && r.source.publishTime); });
  dated.sort(function (a, b) {
    return String(b.source.publishTime).localeCompare(String(a.source.publishTime));
  });
  return dated.concat(undated).map(function (r) {
    const rs = r.source || {};
    const inst = r.institution || rs.broker || '未署名机构';
    const pt = rs.publishTime || null;
    const src = hxSrc(
      HX_SRC_TYPE.RESEARCH,
      inst + (pt ? ' ' + pt : '') + ' 研报',
      pt,
      rs.url || null,
      r.confidence || 'medium'
    );
    return hxFact({
      id: r.id || '',
      institution: inst,
      period: r.period || '',
      rating: r.rating || '',
      targetPrice: hxNum(r.targetPrice),
      publishTime: pt,
      title: rs.title || '',
      url: rs.url || null,
      riskPoints: Array.isArray(r.riskPoints) ? r.riskPoints.slice() : [],
      coreViewRaw: hxCoreViewRaw(r),
      rawText: hxRawTextOf(r),
      trendPoints: hxTrendPointsOf(r)
    }, src);
  });
}

/** 新闻 → counts / trend / items 贴源（无极性字段则仅报道量，见方案 10.2） */
function hxBuildNews(entry) {
  if (!entry) return null;
  const asof = String(entry.fetchedAt || hxDataDate() || '').slice(0, 10) || null;
  const aggSrc = hxSrc(HX_SRC_TYPE.NEWS, 'EastMoney 报道量' + (asof ? ' ' + asof : ''), asof, null, 'low');
  const rawItems = Array.isArray(entry.items) ? entry.items : [];
  const items = rawItems.filter(function (it) { return it && it.title; }).map(function (it) {
    const src = hxSrc(HX_SRC_TYPE.NEWS, (it.source || '新闻') + (it.time ? ' ' + it.time : ''),
      it.time || null, it.url || null, 'low');
    // polarity 为可选字段：存在才带，不存在保持 null（优雅降级，见方案 10.2）
    return hxFact({
      title: String(it.title),
      url: it.url || null,
      time: it.time || null,
      source: it.source || '',
      polarity: (it.polarity === 'pos' || it.polarity === 'neu' || it.polarity === 'neg') ? it.polarity : null
    }, src);
  });
  const c = entry.counts || {};
  return {
    counts: {
      d7: hxNum(c.d7), d30: hxNum(c.d30), d90: hxNum(c.d90), d365: hxNum(c.d365)
    },
    trend: entry.trend || null,
    asof: asof,
    hasPolarity: items.some(function (f) { return f.value.polarity !== null; }),
    items: items,
    _src: aggSrc
  };
}

/** 年度 ROE → 升序 + 贴源 */
function hxBuildRoe(raw) {
  if (!raw) return null;
  const list = raw
    .filter(function (r) { return r && hxNum(r.year) !== null; })
    .slice()
    .sort(function (a, b) { return hxNum(a.year) - hxNum(b.year); });
  if (!list.length) return null;
  return list.map(function (r) {
    const y = hxNum(r.year);
    const src = hxSrc(HX_SRC_TYPE.FINANCIAL, y + '年报 ROE（东财口径）', y + '-12-31', null, 'high');
    return hxFact({ year: y, roe: hxNum(r.roe), roeWeighted: hxNum(r.roeWeighted) }, src);
  });
}

// ---------- 完整性评估 ----------

/**
 * 完整性评估。仅按 HX_CORE_KEYS 六类核心源打分（holders / user 为附加探针不计分，
 * 因其分别是合成演示数据与主观笔记，计入会失真）。
 * @param {object} facts hxBuildFacts 产物（可为半成品，只需带核心源字段）
 * @returns {{level:string, levelLabel:string, score:number, present:string[], missing:string[],
 *            presentLabels:string[], missingLabels:string[], total:number}}
 */
function hxCompleteness(facts) {
  const present = [];
  const missing = [];
  for (let i = 0; i < HX_CORE_KEYS.length; i++) {
    const k = HX_CORE_KEYS[i];
    const v = facts ? facts[k] : null;
    const ok = Array.isArray(v) ? v.length > 0 : !!v;
    if (ok) present.push(k); else missing.push(k);
  }
  const total = HX_CORE_KEYS.length;
  const score = total ? (present.length / total) : 0;
  let level = 'empty';
  if (score >= HX_COMPLETE_FULL) level = 'full';
  else if (score > 0) level = 'partial';
  const labelOf = function (k) { return HX_KEY_LABEL[k] || k; };
  // 措辞校准：达到 full 阈值但仍缺源时说「基本完整」，避免出现「完整 · 缺 XXX」这种自相矛盾的文案
  let levelLabel = '无';
  if (level === 'full') levelLabel = missing.length ? '基本完整' : '完整';
  else if (level === 'partial') levelLabel = '部分';
  return {
    level: level,
    levelLabel: levelLabel,
    score: Math.round(score * 100) / 100,
    total: total,
    present: present,
    missing: missing,
    presentLabels: present.map(labelOf),
    missingLabels: missing.map(labelOf)
  };
}

/** 便捷判断：facts 是否含某类源 */
function hxHas(facts, key) {
  if (!facts || !key) return false;
  const v = facts[key];
  return Array.isArray(v) ? v.length > 0 : !!v;
}

/**
 * 阶段守卫（方向 1 四步骨架的第①步）：校验渲染所需的源是否齐备。
 * @param {object} facts hxFacts 产物
 * @param {string[]} requiredSources 需要的源类 key，如 ['reports','quarters']
 * @returns {{ok:boolean, missing:string[], missingLabels:string[], present:string[]}}
 */
function hxStageGuard(facts, requiredSources) {
  const need = Array.isArray(requiredSources) ? requiredSources : [];
  const missing = [];
  const present = [];
  for (let i = 0; i < need.length; i++) {
    if (hxHas(facts, need[i])) present.push(need[i]); else missing.push(need[i]);
  }
  return {
    ok: missing.length === 0,
    missing: missing,
    missingLabels: missing.map(function (k) { return HX_KEY_LABEL[k] || k; }),
    present: present
  };
}

// ---------- 组装入口 ----------

/**
 * 组装单只个股的整体事实包。**调用时**才读取全局数据（呼应硬约束 1）。
 * @param {string} symbol 带市场后缀的代码，如 '002594.SZ'
 * @returns {object} facts
 */
function hxBuildFacts(symbol) {
  const sym = String(symbol == null ? '' : symbol);
  const rawBase = hxProbeBase(sym);
  const rawSeg = hxProbeSegments(sym);
  const rawQ = hxProbeQuarters(sym);
  const rawRep = hxProbeReports(sym);
  const rawNews = hxProbeNews(sym);
  const rawRoe = hxProbeRoe(sym);
  const rawHolders = hxProbeHolders(sym);
  const rawUser = hxProbeUser(sym);

  const facts = {
    symbol: sym,
    name: (rawBase && rawBase.name) ? rawBase.name : '',
    builtAt: new Date().toISOString(),
    dataDate: hxDataDate(),
    base: hxBuildBase(sym, rawBase),
    segments: hxBuildSegments(rawSeg),
    quarters: hxBuildQuarters(rawQ),
    reports: hxBuildReports(rawRep),
    consensus: (rawRep && rawRep.consensus) ? rawRep.consensus : null,
    news: hxBuildNews(rawNews),
    roe: hxBuildRoe(rawRoe),
    holders: rawHolders,
    user: rawUser || { reportNotes: [], notes: [] },
    completeness: null
  };
  facts.completeness = hxCompleteness(facts);
  return facts;
}

/**
 * 对外唯一入口：惰性构建 + 缓存。
 * @param {string} symbol
 * @returns {object} facts（永远返回对象，缺数据时各源为 null / []）
 */
function hxFacts(symbol) {
  const sym = String(symbol == null ? '' : symbol);
  if (!sym) return hxBuildFacts('');
  if (Object.prototype.hasOwnProperty.call(HX_FACTS_CACHE, sym)) return HX_FACTS_CACHE[sym];
  HX_FACTS_CACHE[sym] = hxBuildFacts(sym);
  return HX_FACTS_CACHE[sym];
}

/**
 * 清缓存。行情刷新 / 用户笔记写入 / 数据重载后调用。
 * @param {string} [symbol] 省略则清空全部
 */
function hxInvalidate(symbol) {
  if (symbol == null || symbol === '') {
    const keys = Object.keys(HX_FACTS_CACHE);
    for (let i = 0; i < keys.length; i++) delete HX_FACTS_CACHE[keys[i]];
    return;
  }
  delete HX_FACTS_CACHE[String(symbol)];
}
