// ============= L2/L3 · 共享派生与整体分析层 (analysis.js) =============
// L2（派生指标）：hxTrendOf / hxDerive / hxNewsSentiment —— 数值派生，单一口径，收口各模块重复推导。
// L3（整体分析）：hxNormalizeRisk / hxIsRiskLike / hxSynthesizeRisks / hxSummarizeDrivers —— 多源合成结论文字。
//
// ⚠️ 架构护栏（方案 5.1 表格，Review 必查）：
//   本文件**不得直接读取任何全局数据对象**（RESEARCH_REPORTS / NEWS_COUNT / QUARTERLY_FINANCIALS /
//   BUSINESS_SEGMENTS / ROE_HISTORY / REAL_STOCK_DATA …），只能消费 hxFacts(symbol) 返回的 facts 包。
//   本文件也不碰 DOM、不产出 HTML。
// ⚠️ 无源结论禁令（方案 2.4）：L3 每条结论必须带 basedOn[]，为空则不输出。
// ⚠️ 优雅降级：report.trendPoints 与 newsItem.polarity 当前数据源尚未提供（方案 10.1 / 10.2），
//   本文件一律「字段存在才用，不存在则回退」，绝不假设字段一定有。

// ---------- 常量 ----------

// 趋势判定：同比变动小于该阈值（百分点）视为持平
const HX_TREND_EPS = 1.0;
// 趋势默认取样窗口（季）
const HX_TREND_SPAN = 8;
// 叙事文本截断长度
const HX_NARRATIVE_MAX = 180;
// 研报观点路默认取用条数
const HX_DRIVER_RESEARCH_MAX = 3;
// 风险合成默认时间窗（月）；超窗降权不剔除（方案 10.4 第 1 条）
const HX_RISK_WINDOW_MONTHS = 12;
// 超窗研报的权重折扣
const HX_RISK_STALE_FACTOR = 0.5;

// 可派生的季度指标口径表（单一口径，禁止各模块另立）
const HX_METRIC_MAP = {
  revenue: { valueKey: 'revenueYi', yoyKey: 'yoyRevenue', label: '营收', unit: '亿' },
  profit: { valueKey: 'netProfitYi', yoyKey: 'yoyProfit', label: '归母净利', unit: '亿' },
  // fcf 无现成同比字段（数据源不提供），改由 yoyCalc 就地现算年度同比（口径见 hxaFcfAnnualYoy）
  fcf: { valueKey: 'freeCashFlowYi', yoyKey: null, yoyCalc: hxaFcfAnnualYoy, label: '自由现金流', unit: '亿' }
};

// 风险语义白名单（方案 9.3 实测校验：可剔除「理想汽车 / 长安汽车 / 产品战略」等误解析项）
const HX_RISK_KEYWORDS = [
  '风险', '不及预期', '低于预期', '慢于预期', '加剧', '波动', '下滑', '放缓',
  '政策', '竞争', '短缺', '减值', '汇率', '地缘', '低于', '慢于', '承压', '下降',
  '亏损', '压力', '不确定', '受阻', '延后', '涨价', '摩擦', '制裁', '诉讼'
];
// 风险项最短长度（方案 9.3：长度 ≥4 且命中关键词）
const HX_RISK_MIN_LEN = 4;

// 叙事段落黑名单前缀（研报封面 / 免责声明 / 风险提示等非观点段）
const HX_NARRATIVE_BAD_PREFIX = [
  '风险提示', '免责声明', '免责条款', '分析师声明', '证券研究报告', '重要声明', '法律声明',
  '特别声明', '特别提示', '投资评级', '评级说明', '评级定义', '公司研究', '行业研究',
  '相关研究', '相关报告', '联系人', '版权所有', '数据来源', '资料来源'
];
// 叙事段落黑名单子串（命中即判定为声明/合规段落）
const HX_NARRATIVE_BAD_SUBSTR = [
  '免责', '评级定义', '投资者应', '请务必阅读', '本报告的版权', '不构成投资建议',
  '分析师声明', '证券投资咨询业务资格'
];
// 段落最少中文字数（低于此值视为标题 / 表头 / 机构名，不作为叙事素材）
const HX_NARRATIVE_MIN_CJK = 8;

// ---------- 内部小工具（不依赖 L0 之外的任何全局数据） ----------

/** 数值归一（与 L0 hxNum 同口径；此处独立实现，避免层间隐式耦合） */
function hxaNum(v) {
  if (v == null || v === '') return null;
  const n = Number(v);
  return isFinite(n) ? n : null;
}

/** 带符号百分比字符串：3.46 -> '+3.46%' */
function hxaSignedPct(v, digits) {
  const n = hxaNum(v);
  if (n === null) return '—';
  const d = (digits == null) ? 2 : digits;
  const sign = n > 0 ? '+' : (n < 0 ? '−' : '');
  return sign + Math.abs(n).toFixed(d) + '%';
}

/** 统计中文字符数 */
function hxaCjkCount(s) {
  const m = String(s == null ? '' : s).match(/[\u4e00-\u9fa5]/g);
  return m ? m.length : 0;
}

/** 'YYYY-MM-DD' -> Date；不可解析返回 null */
function hxaDate(s) {
  const t = String(s == null ? '' : s).trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(t)) return null;
  const d = new Date(t + 'T00:00:00');
  return isNaN(d.getTime()) ? null : d;
}

/** 事实信封解包（facts 内元素统一为 {value, source}） */
function hxaVal(f) {
  return (f && typeof f === 'object' && 'value' in f) ? f.value : f;
}

/** 从事实信封数组收集去重 source */
function hxaSources(list) {
  const out = [];
  const seen = {};
  const arr = Array.isArray(list) ? list : [];
  for (let i = 0; i < arr.length; i++) {
    const s = (arr[i] && arr[i].source) ? arr[i].source : arr[i];
    if (!s || typeof s !== 'object' || !s.type) continue;
    const key = s.type + '|' + s.ref + '|' + (s.date || '');
    if (seen[key]) continue;
    seen[key] = true;
    out.push(s);
  }
  return out;
}

/** 构造一条 derived 来源（L2 派生结论用） */
function hxaDerivedSrc(ref, confidence) {
  return {
    type: 'derived',
    ref: String(ref == null ? '本地计算' : ref),
    date: null,
    url: null,
    confidence: confidence || 'medium'
  };
}

/**
 * 构造结论信封（方案 5.3）。basedOn 为空时返回 null —— 无源结论一律不产出。
 * @param {string} text 结论文字
 * @param {string} kind risk | growth | financial | sentiment
 * @param {object[]} basedOn 来源数组
 * @param {object} extra 额外字段（weight / route / confidence 等）
 * @returns {object|null}
 */
function hxConclusion(text, kind, basedOn, extra) {
  const t = String(text == null ? '' : text).trim();
  const srcs = Array.isArray(basedOn) ? basedOn.filter(Boolean) : [];
  if (!t || !srcs.length) return null;          // ★ 无源结论禁令
  const out = {
    text: t,
    kind: kind || 'financial',
    weight: 1,
    confidence: 'medium',
    basedOn: srcs
  };
  if (extra && typeof extra === 'object') {
    const keys = Object.keys(extra);
    for (let i = 0; i < keys.length; i++) out[keys[i]] = extra[keys[i]];
  }
  return out;
}

// ---------- L2：趋势 ----------

/**
 * 自由现金流「年度同比」现算（数据源无 yoy 字段，故就地派生）。
 * 口径与 panels_fund.js renderFreeCashFlowCard 同源：取年报期（period 末 4 位 == '1231'）的
 * freeCashFlowYi，按期升序取最近两年，同比 = (今年 − 上年) / |上年| × 100。
 * ⚠️ 仅从 facts.quarters 取数，不裸读 QUARTERLY_FINANCIALS（本文件架构护栏）。
 * @param {object} facts hxFacts 产物
 * @param {object} [q] 待标注的季度对象；给定时只有「最新年报那一期」返回数值，其余返回 null，
 *                     避免把年度同比错挂到季度粒度的行上。省略则直接返回最新年度同比。
 * @returns {number|null} 同比百分数；样本不足 / 上年基数为 0 → null（不编造）
 */
function hxaFcfAnnualYoy(facts, q) {
  if (!facts || !Array.isArray(facts.quarters)) return null;
  const annual = facts.quarters
    .map(function (f) { return hxaVal(f) || {}; })
    .filter(function (r) {
      return r.period && String(r.period).slice(-4) === '1231' && hxaNum(r.freeCashFlowYi) !== null;
    })
    .map(function (r) { return { period: String(r.period), val: hxaNum(r.freeCashFlowYi) }; })
    .sort(function (a, b) { return a.period < b.period ? -1 : (a.period > b.period ? 1 : 0); });
  if (annual.length < 2) return null;
  const cur = annual[annual.length - 1];
  const prev = annual[annual.length - 2];
  if (prev.val === 0) return null;
  if (q && String(q.period == null ? '' : q.period) !== cur.period) return null;
  return ((cur.val - prev.val) / Math.abs(prev.val)) * 100;
}

/**
 * 通用季度趋势。
 * @param {object} facts hxFacts 产物
 * @param {string} metric 'revenue' | 'profit' | 'fcf'
 * @param {object} [opts] { span:8 }
 * @returns {{metric,label,direction,latest,latestLabel,prev,prevLabel,streak,span,series,basedOn,available,text}}
 */
function hxTrendOf(facts, metric, opts) {
  const o = opts || {};
  const key = HX_METRIC_MAP[metric] ? metric : 'revenue';
  const conf = HX_METRIC_MAP[key];
  const span = hxaNum(o.span) || HX_TREND_SPAN;
  const empty = {
    metric: key, label: conf.label, direction: 'unknown', latest: null, latestLabel: '',
    prev: null, prevLabel: '', streak: 0, span: 0, series: [], basedOn: [], available: false, text: ''
  };
  if (!facts || !Array.isArray(facts.quarters) || !facts.quarters.length) return empty;

  // facts.quarters 已按 report_date 降序
  const picked = facts.quarters.slice(0, span);
  const series = picked.map(function (f) {
    const q = hxaVal(f) || {};
    return {
      label: q.label || q.period || '',
      date: q.reportDate || null,
      value: hxaNum(q[conf.valueKey]),
      yoy: conf.yoyCalc ? hxaNum(conf.yoyCalc(facts, q)) : (conf.yoyKey ? hxaNum(q[conf.yoyKey]) : null),
      source: f.source
    };
  });
  const valid = series.filter(function (p) { return p.yoy !== null; });
  if (!valid.length) {
    // 同比缺失时退化为「仅有最新值」，仍带来源，供 UI 原样展示
    const first = series.find(function (p) { return p.value !== null; }) || null;
    if (!first) return empty;
    return {
      metric: key, label: conf.label, direction: 'unknown',
      latest: first.value, latestLabel: first.label, prev: null, prevLabel: '',
      streak: 0, span: series.length, series: series,
      basedOn: hxaSources([{ source: first.source }]).concat([hxaDerivedSrc('本地计算（基于季报数值）', 'medium')]),
      available: true,
      text: conf.label + '最新 ' + first.value + conf.unit + '（' + first.label + '），同比数据缺失'
    };
  }

  // deltas[i] = 新一期同比 − 上一期同比（valid 为降序，故 i 比 i+1 新）
  const deltas = [];
  for (let i = 0; i + 1 < valid.length; i++) deltas.push(valid[i].yoy - valid[i + 1].yoy);

  let direction = 'flat';
  let streak = 0;
  if (deltas.length) {
    let ups = 0, downs = 0;
    for (let i = 0; i < deltas.length; i++) {
      if (deltas[i] > HX_TREND_EPS) ups++;
      else if (deltas[i] < -HX_TREND_EPS) downs++;
    }
    if (ups === 0 && downs === 0) direction = 'flat';
    else if (ups > 0 && downs > 0 && Math.min(ups, downs) / deltas.length >= 0.4) direction = 'volatile';
    else direction = (ups >= downs) ? 'up' : 'down';
    // 连续同向季数（从最新一期往回数）
    const sign0 = deltas[0] > HX_TREND_EPS ? 1 : (deltas[0] < -HX_TREND_EPS ? -1 : 0);
    if (sign0 !== 0) {
      streak = 1;
      for (let i = 1; i < deltas.length; i++) {
        const s = deltas[i] > HX_TREND_EPS ? 1 : (deltas[i] < -HX_TREND_EPS ? -1 : 0);
        if (s !== sign0) break;
        streak++;
      }
    }
  } else {
    direction = 'unknown';
  }

  const latest = valid[0];
  const prev = valid.length > 1 ? valid[1] : null;
  const dirWord = { up: '走高', down: '回落', flat: '基本持平', volatile: '波动', unknown: '' };
  let text = conf.label + '增速';
  if (direction === 'up' || direction === 'down') {
    text += (streak >= 2 ? '连续 ' + streak + ' 季' : '') + dirWord[direction];
  } else if (direction === 'flat') {
    text += dirWord.flat;
  } else if (direction === 'volatile') {
    text += '近 ' + valid.length + ' 季' + dirWord.volatile;
  } else {
    text += '数据不足';
  }
  text += '（' + latest.label + ' ' + hxaSignedPct(latest.yoy) +
    (prev ? '，' + prev.label + ' ' + hxaSignedPct(prev.yoy) : '') + '）';

  const basedOn = hxaSources([{ source: latest.source }].concat(prev ? [{ source: prev.source }] : []))
    .concat([hxaDerivedSrc('本地计算（基于近 ' + valid.length + ' 季同比）', 'high')]);

  return {
    metric: key,
    label: conf.label,
    direction: direction,
    latest: latest.yoy,
    latestLabel: latest.label,
    prev: prev ? prev.yoy : null,
    prevLabel: prev ? prev.label : '',
    streak: streak,
    span: valid.length,
    series: series,
    basedOn: basedOn,
    available: true,
    text: text
  };
}

// ---------- L2：派生指标（单一口径） ----------

/**
 * 单一口径派生。返回事实信封 {value, source}；无法派生时 value 为 null 且 confidence='low'。
 * 支持 key：
 *   'roe'                  年度 ROE —— 优先真实 ROE_HISTORY（经 facts.roe），回退 pb/pe 代理值并标低置信
 *   'revenue_yoy'          最近非空季营收同比
 *   'profit_yoy'           最近非空季净利同比
 *   'top_segment_ratio'    第一大分部收入占比（业务集中度）
 *   'blended_margin'       分部收入加权毛利率
 * @param {object} facts
 * @param {string} key
 * @returns {{value:*, source:object}}
 */
function hxDerive(facts, key) {
  const na = function (why) {
    return { value: null, source: hxaDerivedSrc('无法派生（' + why + '）', 'low') };
  };
  if (!facts) return na('缺少事实包');

  if (key === 'roe') {
    // 口径①：真实年报 ROE（东财口径），取最近一年
    if (Array.isArray(facts.roe) && facts.roe.length) {
      for (let i = facts.roe.length - 1; i >= 0; i--) {
        const r = hxaVal(facts.roe[i]) || {};
        if (hxaNum(r.roe) !== null) {
          return { value: hxaNum(r.roe), source: facts.roe[i].source };
        }
      }
    }
    // 口径②：代理值 pb / pe_ttm × 100（收口 research2.js:229 与 intrinsic.js:22 的重复推导）
    const b = facts.base;
    const pb = b ? hxaNum(hxaVal(b.pb)) : null;
    const pe = b ? hxaNum(hxaVal(b.peTtm)) : null;
    if (pb !== null && pe !== null && pe !== 0) {
      return {
        value: Math.round((pb / pe) * 100 * 100) / 100,
        source: hxaDerivedSrc('本地代理值 PB/PE（非年报口径）', 'low')
      };
    }
    return na('无 ROE 历史且无 PB/PE');
  }

  if (key === 'revenue_yoy' || key === 'profit_yoy') {
    const field = (key === 'revenue_yoy') ? 'yoyRevenue' : 'yoyProfit';
    if (!Array.isArray(facts.quarters) || !facts.quarters.length) return na('无季报');
    for (let i = 0; i < facts.quarters.length; i++) {
      const q = hxaVal(facts.quarters[i]) || {};
      if (hxaNum(q[field]) !== null) {
        return { value: hxaNum(q[field]), source: facts.quarters[i].source };
      }
    }
    return na('季报同比全为空');
  }

  if (key === 'top_segment_ratio') {
    if (!facts.segments || !Array.isArray(facts.segments.items) || !facts.segments.items.length) {
      return na('无分部数据');
    }
    const top = hxaVal(facts.segments.items[0]) || {};
    if (hxaNum(top.ratio) === null) return na('分部占比缺失');
    return { value: hxaNum(top.ratio), source: facts.segments.items[0].source };
  }

  if (key === 'blended_margin') {
    if (!facts.segments || !Array.isArray(facts.segments.items) || !facts.segments.items.length) {
      return na('无分部数据');
    }
    let inc = 0, prof = 0, used = 0;
    for (let i = 0; i < facts.segments.items.length; i++) {
      const it = hxaVal(facts.segments.items[i]) || {};
      const a = hxaNum(it.income), p = hxaNum(it.profit);
      if (a === null || p === null) continue;
      inc += a; prof += p; used++;
    }
    if (!used || inc === 0) return na('分部收入/利润缺失');
    return {
      value: Math.round((prof / inc) * 10000) / 10000,
      source: hxaDerivedSrc('本地计算（分部收入加权毛利率，基于 ' + used + ' 个分部）', 'medium')
    };
  }

  return na('未知派生项 ' + key);
}

// ---------- L2：新闻情绪 / 关注度 ----------

/**
 * 新闻侧派生。**当前数据源无极性字段**（方案 10.2），因此默认只输出「关注度趋势」并标 confidence='low'；
 * 一旦 item.polarity 出现（Python 侧再生后），自动升级为利好/利空判定（confidence='medium'）。
 * @param {object} facts
 * @returns {{available,level,levelLabel,trend,trendLabel,counts,confidence,text,basedOn,polarity}}
 */
function hxNewsSentiment(facts) {
  const empty = {
    available: false, level: 'unknown', levelLabel: '—', trend: null, trendLabel: '',
    counts: null, confidence: 'low', text: '', basedOn: [], polarity: null
  };
  if (!facts || !facts.news) return empty;
  const n = facts.news;
  const c = n.counts || {};
  const d7 = hxaNum(c.d7), d30 = hxaNum(c.d30), d90 = hxaNum(c.d90);
  const trendMap = { up: '上行', down: '回落', flat: '平稳' };
  const trendLabel = trendMap[n.trend] || '';

  // 关注度分级：近 7 日日均 vs 近 30 日日均
  let level = 'unknown';
  if (d7 !== null && d30 !== null && d30 > 0) {
    const ratio = (d7 / 7) / (d30 / 30);
    if (ratio >= 1.3) level = 'high';
    else if (ratio <= 0.7) level = 'low';
    else level = 'normal';
  } else if (d7 !== null) {
    level = d7 > 0 ? 'normal' : 'low';
  }
  const levelMap = { high: '升温', normal: '平稳', low: '降温', unknown: '—' };

  const basedOn = [];
  if (n._src) basedOn.push(n._src);
  if (!basedOn.length) return empty;

  const parts = [];
  if (d7 !== null) parts.push('近 7 日报道量 ' + d7 + ' 条');
  if (d30 !== null) parts.push('30 日 ' + d30 + ' 条');
  if (!parts.length && d90 !== null) parts.push('近 90 日 ' + d90 + ' 条');
  if (!parts.length) return empty;

  // 优雅降级分支：有极性字段才做正负面判定
  let polarity = null;
  let confidence = 'low';
  let text = parts.join('，') + '，关注度' + (trendLabel || levelMap[level]);
  if (n.hasPolarity && Array.isArray(n.items) && n.items.length) {
    let pos = 0, neg = 0, neu = 0;
    for (let i = 0; i < n.items.length; i++) {
      const it = hxaVal(n.items[i]) || {};
      if (it.polarity === 'pos') pos++;
      else if (it.polarity === 'neg') neg++;
      else if (it.polarity === 'neu') neu++;
    }
    const tot = pos + neg + neu;
    if (tot > 0) {
      polarity = { pos: pos, neg: neg, neu: neu, net: Math.round(((pos - neg) / tot) * 100) / 100 };
      const tone = polarity.net >= 0.15 ? '偏正面' : (polarity.net <= -0.15 ? '偏负面' : '中性');
      confidence = 'medium';
      text = parts.join('，') + '，关注度' + (trendLabel || levelMap[level]) +
        '，报道口径' + tone + '（正 ' + pos + ' / 负 ' + neg + ' / 中 ' + neu + '）';
    }
  }

  return {
    available: true,
    level: level,
    levelLabel: levelMap[level],
    trend: n.trend || null,
    trendLabel: trendLabel,
    counts: { d7: d7, d30: d30, d90: d90, d365: hxaNum(c.d365) },
    confidence: confidence,
    text: text,
    basedOn: basedOn,
    polarity: polarity
  };
}

// ---------- L3：风险归一化 ----------

/**
 * 风险文本归一化（方案 9.3 实测规则）：
 *   ① 剥离序号前缀「(1) / （1） / 1. / 1、 / ①」
 *   ② 剥离 markdown 残渣（首尾 # 、列表符、尾部 '## '）
 *   ③ 压缩空白（含全角空格）、剥离尾部标点
 * @param {string} text
 * @returns {string} 归一后文本（不可用返回空串）
 */
function hxNormalizeRisk(text) {
  let t = String(text == null ? '' : text);
  t = t.replace(/[\u3000\t\r\n]+/g, ' ');
  t = t.replace(/<[^>]*>/g, ' ');
  t = t.replace(/\s+/g, ' ').trim();
  if (!t) return '';
  // 尾部 markdown 残渣与井号
  t = t.replace(/[#\s]+$/g, '');
  // 首部 markdown 标题/列表符
  t = t.replace(/^[#>*\-·•\s]+/g, '');
  // 序号前缀：(1) （1） 1. 1、 ①-⑳ 一、
  t = t.replace(/^[（(]\s*\d+\s*[）)]\s*/, '');
  t = t.replace(/^\d+\s*[）)、.．]\s*/, '');
  t = t.replace(/^[\u2460-\u2473]\s*/, '');
  t = t.replace(/^[一二三四五六七八九十]+\s*[、.．]\s*/, '');
  // 「风险提示：」这类引导词
  t = t.replace(/^风险(提示|因素)\s*[：:]\s*/, '');
  t = t.replace(/\s+/g, ' ').trim();
  // 尾部标点
  t = t.replace(/[。；;，,、.\s]+$/g, '');
  return t.trim();
}

/**
 * 语义白名单过滤：剔除误解析进 riskPoints 的公司名 / 栏目名（如「理想汽车」「产品战略」）。
 * @param {string} text 建议先经 hxNormalizeRisk
 * @returns {boolean}
 */
function hxIsRiskLike(text) {
  const t = String(text == null ? '' : text).trim();
  if (t.length < HX_RISK_MIN_LEN) return false;
  for (let i = 0; i < HX_RISK_KEYWORDS.length; i++) {
    if (t.indexOf(HX_RISK_KEYWORDS[i]) >= 0) return true;
  }
  return false;
}

/** 去重比较键：去掉所有空白与常见标点，便于精确/包含式比对 */
function hxaRiskKey(text) {
  return String(text == null ? '' : text).replace(/[\s。；;，,、.：:（）()【】\[\]"'"'']/g, '');
}

/**
 * 多研报风险合成：归一 → 白名单过滤 → 精确去重 → 包含式合并 → 计次 → 排序。
 * 包含式合并规则（方案 9.4）：短串被长串包含则并入长串，保留较长者为展示文本，weight 累加、basedOn 合并。
 * 时间窗：以「最新研报日期」为锚点回溯 window 个月，超窗**降权不剔除**（方案 10.4 第 1 条）。
 * @param {object} facts hxFacts 产物
 * @param {object} [opts] { window:'12m'|12, minWeight:1, maxItems:0 }
 * @returns {object[]} 结论数组，按 score / weight / 时效 降序；每条必带 basedOn（长度 ≥1）
 */
function hxSynthesizeRisks(facts, opts) {
  const o = opts || {};
  if (!facts || !Array.isArray(facts.reports) || !facts.reports.length) return [];

  // 时间窗解析：'12m' / 12 / null
  let months = HX_RISK_WINDOW_MONTHS;
  if (typeof o.window === 'number' && isFinite(o.window)) months = o.window;
  else if (typeof o.window === 'string') {
    const m = o.window.match(/^(\d+)\s*m$/i);
    if (m) months = parseInt(m[1], 10);
  }
  const minWeight = (hxaNum(o.minWeight) === null) ? 1 : hxaNum(o.minWeight);

  // 锚点：全部研报中最新的发布日（避免依赖运行时系统时间导致全部超窗）
  let anchor = null;
  for (let i = 0; i < facts.reports.length; i++) {
    const d = hxaDate((hxaVal(facts.reports[i]) || {}).publishTime);
    if (d && (!anchor || d > anchor)) anchor = d;
  }
  let cutoff = null;
  if (anchor && months > 0) {
    cutoff = new Date(anchor.getTime());
    cutoff.setMonth(cutoff.getMonth() - months);
  }

  // ① 逐条归一 + 过滤，落成候选桶
  const buckets = [];        // {text, key, weight, score, basedOn[], dates[], institutions[]}
  const index = {};          // key -> bucket

  for (let i = 0; i < facts.reports.length; i++) {
    const fact = facts.reports[i];
    const rep = hxaVal(fact) || {};
    const pts = Array.isArray(rep.riskPoints) ? rep.riskPoints : [];
    if (!pts.length) continue;
    const pd = hxaDate(rep.publishTime);
    const stale = !!(cutoff && pd && pd < cutoff);
    const inc = stale ? HX_RISK_STALE_FACTOR : 1;

    // 同一份研报内部先去重，避免单份重复项虚增 weight
    const seenInReport = {};
    for (let j = 0; j < pts.length; j++) {
      const norm = hxNormalizeRisk(pts[j]);
      if (!norm || !hxIsRiskLike(norm)) continue;
      const key = hxaRiskKey(norm);
      if (!key || seenInReport[key]) continue;
      seenInReport[key] = true;

      if (index[key]) {
        const b = index[key];
        b.weight += 1;
        b.score += inc;
        b.basedOn.push(fact.source);
        if (rep.publishTime) b.dates.push(rep.publishTime);
        if (rep.institution && b.institutions.indexOf(rep.institution) < 0) b.institutions.push(rep.institution);
        if (stale) b.staleCount += 1;
      } else {
        const b = {
          text: norm,
          key: key,
          weight: 1,
          score: inc,
          basedOn: [fact.source],
          dates: rep.publishTime ? [rep.publishTime] : [],
          institutions: rep.institution ? [rep.institution] : [],
          staleCount: stale ? 1 : 0
        };
        index[key] = b;
        buckets.push(b);
      }
    }
  }
  if (!buckets.length) return [];

  // ② 包含式合并：按 key 长度降序，短串并入首个包含它的长串（仅包含式，不做同义词归并）
  const byLenDesc = buckets.slice().sort(function (a, b) { return b.key.length - a.key.length; });
  const merged = [];
  const absorbed = {};
  for (let i = 0; i < byLenDesc.length; i++) {
    const cur = byLenDesc[i];
    if (absorbed[cur.key]) continue;
    let host = null;
    for (let k = 0; k < merged.length; k++) {
      if (merged[k].key.length > cur.key.length && merged[k].key.indexOf(cur.key) >= 0) { host = merged[k]; break; }
    }
    if (host) {
      absorbed[cur.key] = true;
      host.weight += cur.weight;
      host.score += cur.score;
      host.basedOn = host.basedOn.concat(cur.basedOn);
      host.dates = host.dates.concat(cur.dates);
      host.staleCount += cur.staleCount;
      for (let m = 0; m < cur.institutions.length; m++) {
        if (host.institutions.indexOf(cur.institutions[m]) < 0) host.institutions.push(cur.institutions[m]);
      }
      if (!host.mergedFrom) host.mergedFrom = [];
      host.mergedFrom.push(cur.text);
    } else {
      merged.push(cur);
    }
  }

  // ③ 排序：score 降序 → weight 降序 → 最新日期降序 → 文本长度降序（保证稳定可复现）
  merged.sort(function (a, b) {
    if (b.score !== a.score) return b.score - a.score;
    if (b.weight !== a.weight) return b.weight - a.weight;
    const da = a.dates.length ? a.dates.slice().sort().pop() : '';
    const db = b.dates.length ? b.dates.slice().sort().pop() : '';
    if (da !== db) return String(db).localeCompare(String(da));
    return b.text.length - a.text.length;
  });

  // ④ 出结论（basedOn 为空一律不输出）
  const out = [];
  for (let i = 0; i < merged.length; i++) {
    const b = merged[i];
    if (b.weight < minWeight) continue;
    const latest = b.dates.length ? b.dates.slice().sort().pop() : null;
    const c = hxConclusion(b.text, 'risk', hxaSources(b.basedOn), {
      weight: b.weight,
      score: Math.round(b.score * 100) / 100,
      institutions: b.institutions.slice(),
      latestDate: latest,
      stale: b.staleCount > 0 && b.staleCount === b.weight,
      mergedFrom: b.mergedFrom || [],
      confidence: b.weight >= 2 ? 'high' : 'medium'
    });
    if (c) out.push(c);
  }
  const maxItems = hxaNum(o.maxItems);
  return (maxItems && maxItems > 0) ? out.slice(0, maxItems) : out;
}

// ---------- L3：叙事文本抽取 ----------

/** 段落是否可用作叙事素材 */
function hxaIsUsableSegment(seg) {
  const t = String(seg == null ? '' : seg).trim();
  if (!t) return false;
  if (t.charAt(0) === '《') return false;
  if (hxaCjkCount(t) < HX_NARRATIVE_MIN_CJK) return false;
  for (let i = 0; i < HX_NARRATIVE_BAD_PREFIX.length; i++) {
    if (t.indexOf(HX_NARRATIVE_BAD_PREFIX[i]) === 0) return false;
  }
  for (let i = 0; i < HX_NARRATIVE_BAD_SUBSTR.length; i++) {
    if (t.indexOf(HX_NARRATIVE_BAD_SUBSTR[i]) >= 0) return false;
  }
  return true;
}

/**
 * 研报原文 → 首个可用观点段。
 * 处理：剥 HTML/footer → 按换行与 markdown 标题切段 → 每段截到首个表格竖线 → 去引用书名号列表
 *      → 去小标题引导词 → 黑名单过滤 → 截断。
 * @param {string} text
 * @param {number} [maxLen]
 * @returns {string} 抽取结果（无可用段落返回空串）
 */
function hxCleanNarrative(text, maxLen) {
  const lim = hxaNum(maxLen) || HX_NARRATIVE_MAX;
  let raw = String(text == null ? '' : text);
  if (!raw) return '';
  raw = raw.replace(/\r\n?/g, '\n');
  raw = raw.replace(/<footer>[\s\S]*?<\/footer>/gi, ' ');
  raw = raw.replace(/<[^>]*>/g, ' ');
  raw = raw.replace(/[\u3000]/g, ' ');

  const segs = raw.split(/\n+|#{1,6}/);
  for (let i = 0; i < segs.length; i++) {
    let s = segs[i];
    if (s == null) continue;
    const bar = s.indexOf('|');
    if (bar >= 0) s = s.slice(0, bar);           // 截掉 markdown 表格片段
    s = s.replace(/\s+/g, ' ').trim();
    if (!s) continue;
    s = s.replace(/^[>*\-·•\s]+/, '');
    // 连续的《相关研究》引用列表：逐条剥离，直到露出正文
    let guard = 0;
    while (/^《[^》]*》/.test(s) && guard < 20) {
      s = s.replace(/^《[^》]*》\s*[\d./年月日-]*\s*/, '').trim();
      guard++;
    }
    // 小标题引导词
    s = s.replace(/^(投资观点|核心观点|投资建议|核心逻辑|主要观点|观点|摘要|事件|点评|结论)\s*[：:]?\s+/, '');
    s = s.replace(/^(投资观点|核心观点|投资建议|核心逻辑|主要观点|摘要)[：:]\s*/, '');
    // 「风险提示」尾巴归风险块管辖：整段是风险提示则跳过，段尾带风险提示则截断，
    // 避免同一句话在「增长驱动」与「关注风险」两处重复出现。
    const riskTail = s.search(/风险提示|风险因素|风险警示/);
    if (riskTail === 0) continue;
    if (riskTail > 0) s = s.slice(0, riskTail).replace(/[。；;，,、\s]+$/, '');
    if (!hxaIsUsableSegment(s)) continue;
    return s.length > lim ? (s.slice(0, lim) + '…') : s;
  }
  return '';
}

// ---------- L3：增长驱动三路合成 ----------

/**
 * 「增长驱动」三路合成（方案 9.5）：
 *   路①财报趋势：hxTrendOf 营收 / 归母净利近 8 季同比
 *   路②研报观点：优先 report.trendPoints（暂缺，Python 再生后自动点亮）→ coreView → rawText 首段
 *   路③新闻关注度：hxNewsSentiment（**无极性字段时只讲关注度，不讲利好利空**，标低置信）
 * 每条结论必带 basedOn；三路均无源时返回空数组（由 UI 出统一「待补充」）。
 * @param {object} facts
 * @param {object} [opts] { maxResearch:3, span:8 }
 * @returns {object[]} 结论数组
 */
function hxSummarizeDrivers(facts, opts) {
  const o = opts || {};
  const out = [];
  if (!facts) return out;

  // —— 路②：研报观点（放最前，符合「机构观点优先」的阅读预期） ——
  const maxResearch = hxaNum(o.maxResearch) || HX_DRIVER_RESEARCH_MAX;
  if (Array.isArray(facts.reports) && facts.reports.length) {
    // 分层取用：trendPoints > coreView > rawText，层内按发布时间降序（facts.reports 已降序）
    const tierTrend = [], tierCore = [], tierRaw = [];
    for (let i = 0; i < facts.reports.length; i++) {
      const fact = facts.reports[i];
      const rep = hxaVal(fact) || {};
      if (Array.isArray(rep.trendPoints) && rep.trendPoints.length) {
        for (let j = 0; j < rep.trendPoints.length; j++) {
          const tp = hxCleanNarrative(rep.trendPoints[j]);
          if (tp) tierTrend.push({ text: tp, source: fact.source, origin: 'trendPoints' });
        }
        continue;
      }
      const cv = hxCleanNarrative(rep.coreViewRaw);
      if (cv) { tierCore.push({ text: cv, source: fact.source, origin: 'coreView' }); continue; }
      const rt = hxCleanNarrative(rep.rawText);
      if (rt) tierRaw.push({ text: rt, source: fact.source, origin: 'rawText' });
    }
    const candidates = tierTrend.concat(tierCore).concat(tierRaw);

    // 近似去重：以前 30 字为指纹，重复者并入首条并累积 basedOn（多机构同一观点 → 多源 chip）
    const picked = [];
    const fpIndex = {};
    for (let i = 0; i < candidates.length && picked.length < maxResearch; i++) {
      const cd = candidates[i];
      const fp = hxaRiskKey(cd.text).slice(0, 30);
      if (fpIndex[fp]) { fpIndex[fp].basedOn.push(cd.source); continue; }
      const rec = { text: cd.text, basedOn: [cd.source], origin: cd.origin };
      fpIndex[fp] = rec;
      picked.push(rec);
    }
    // 已入选条目之后的重复项也应并入（补一轮扫描，只累积来源不新增条目）
    for (let i = 0; i < candidates.length; i++) {
      const fp = hxaRiskKey(candidates[i].text).slice(0, 30);
      const rec = fpIndex[fp];
      if (rec && rec.basedOn.indexOf(candidates[i].source) < 0 && picked.indexOf(rec) >= 0) {
        rec.basedOn.push(candidates[i].source);
      }
    }
    for (let i = 0; i < picked.length; i++) {
      const c = hxConclusion(picked[i].text, 'growth', hxaSources(picked[i].basedOn), {
        route: 'research',
        routeLabel: '研报观点',
        origin: picked[i].origin,
        confidence: picked[i].origin === 'rawText' ? 'medium' : 'high'
      });
      if (c) out.push(c);
    }
  }

  // —— 路①：财报趋势 ——
  const metrics = ['revenue', 'profit'];
  for (let i = 0; i < metrics.length; i++) {
    const tr = hxTrendOf(facts, metrics[i], { span: hxaNum(o.span) || HX_TREND_SPAN });
    if (!tr.available || !tr.text) continue;
    const c = hxConclusion(tr.text, 'growth', tr.basedOn, {
      route: 'financial',
      routeLabel: '财报趋势',
      metric: tr.metric,
      direction: tr.direction,
      confidence: 'high'
    });
    if (c) out.push(c);
  }

  // —— 路③：新闻关注度（低置信，措辞限定「关注度」） ——
  const ns = hxNewsSentiment(facts);
  if (ns.available && ns.text) {
    const c = hxConclusion(ns.text, 'sentiment', ns.basedOn, {
      route: 'news',
      routeLabel: '新闻关注度',
      confidence: ns.confidence,
      level: ns.level
    });
    if (c) out.push(c);
  }

  return out;
}
