// ============= PANELS · 共享层 (panels.js) =============
// 本文件仅保留跨面板共用的工具/卡片/导航/评分函数，以及详情页 Tab 的注册入口说明。
// 三大面板实现已拆出：js/panels_tech.js / js/panels_fund.js / js/panels_sent.js
// （按 P0 架构建议：物理拆分 172KB 单体，降低单点崩坏风险；各面板自注册 Tab）

let currentTechPeriod = '1y';

// 详情页 Tab 注册（P0：取代旧版运行时猴子补丁）。
// detail.js 拥有 DETAIL_TABS 注册表并负责 Tab 栏渲染/切换；本模块在加载时把
// 技术面 / 基本面 / 情绪面 三个面板注册进去，不再覆写全局 showDetail / renderDetail。

// ============= MOCK 数据（仅买卖资金占位 + 降级参考，其余面板已真实化） =============

function renderPlaceholderCard(title, bodyHTML, opts) {
  const o = opts || {};
  const badge = (o.badge && typeof o.badge === 'string') ? '<span class="example-badge">' + o.badge + '</span>' : '';
  let body;
  if (o.empty === true || (o.empty !== false && !bodyHTML)) {
    body = '<div class="placeholder-empty">数据·待接入</div>';
  } else {
    body = bodyHTML;
  }
  return (
    '<div class="panel-card">' +
      '<div class="panel-card-title">' + title + badge + '</div>' +
      body +
    '</div>'
  );
}

// ============= 通用骨架小工具 =============
// 占比条（val 为 0-100 数字或 null）。null → 灰色骨架占位。

function renderPercentBar(label, val, color) {
  const pct = (typeof val === 'number' && val >= 0) ? Math.min(100, Math.max(0, val)) : null;
  const fill = pct === null
    ? '<div class="flow-fill skel-fill"></div>'
    : '<div class="flow-fill" style="width:' + pct + '%;background:' + (color || 'var(--gold)') + '"></div>';
  return '<div class="flow-row">' +
    '<span class="flow-label">' + label + '</span>' +
    '<div class="flow-track">' + fill + '</div>' +
    '<span class="flow-val">' + (pct === null ? '—' : pct + '%') + '</span>' +
    '</div>';
}

// 近 N 日柱状占位骨架

function renderSkeletonBars(n, caption) {
  let bars = '';
  for (let i = 0; i < n; i++) bars += '<div class="skel-bar"></div>';
  return '<div class="skel-bars">' + bars + '</div>' +
    (caption ? '<div class="skel-cap">' + caption + '</div>' : '');
}

// 迷你趋势图占位

function renderSkeletonMini(caption) {
  return '<div class="skel-mini"><span class="skel-cap">' + (caption || '待接入') + '</span></div>';
}

// 财报指标占位（含同比箭头占位）

function renderMetricPlaceholder(label, m) {
  const val = (m && m.val != null) ? m.val : '数据·待接入';
  const yoy = (m && m.yoy != null) ? (m.yoy >= 0 ? '+' : '') + m.yoy + '%' : '—';
  return '<div class="metric-ph">' +
    '<span class="metric-ph-label">' + label + '</span>' +
    '<span class="metric-ph-val">' + val + '</span>' +
    '<span class="metric-ph-yoy">同比 ' + yoy + '</span>' +
    '</div>';
}

// ============================================================================
// v1 计算层（纯函数，入参为数组，对短序列/空序列健壮）
// ============================================================================

// 港股 / 无数据判定（沿用 P0 写法）

function isHKStock(s) {
  if (!s) return false;
  return String(s.market).toLowerCase() === 'hk' || String(s.symbol).toUpperCase().endsWith('.HK');
}

// 取数组最后一个非 null / 非 NaN 值

function lastVal(arr) {
  if (!Array.isArray(arr)) return null;
  for (let i = arr.length - 1; i >= 0; i--) {
    if (arr[i] != null && !isNaN(arr[i])) return arr[i];
  }
  return null;
}

// 数值格式化（2 位，null/NaN → "—"）

function fmtNum(v) {
  if (v == null || isNaN(v)) return '—';
  return (Math.round(v * 100) / 100).toString();
}

// ============= 统一「数据缺失 / 数据不足」诚实标注组件 =============
// 用于把"取不到数据 / 年份不够"明确告知用户，而非干巴巴的"缺失"。
// level: 'warn'   橙色，需主动告知（如某维度确无数据 / 年份不足）
//        'info'   暖金，说明性补充（如口径提示）
//        'missing' 灰，缺数据（已查询但无返回，区别于未加载）
// title 可选小标题；body 说明文案（可含 HTML）。
function dataNote(body, level, title) {
  level = level || 'warn';
  var ic = level === 'missing' ? '⊘' : (level === 'info' ? 'ⓘ' : '⚠');
  var html = '<div class="data-note data-note-' + level + '">' +
    '<span class="dn-ic" aria-hidden="true">' + ic + '</span>' +
    '<div class="dn-body">';
  if (title) html += '<div class="dn-t">' + title + '</div>';
  html += '<div class="dn-b">' + body + '</div></div></div>';
  return html;
}

// 六关状态 → 中文

function statusText(st) {
  if (st === 'pass') return '达标';
  if (st === 'warn') return '关注';
  if (st === 'fail') return '未达标';
  return '—';
}

// 预期市盈率：基于真实财报净利润 + 增长假设倒推未来盈利，再算预期市盈率，与静态市盈率对照。
// 纯函数，对空数据健壮；增长假设 g 优先分析师一致预期，无则财报最新同比，再退回多年 CAGR。

function calcForwardPE(s) {
  const mcap = s.total_market_cap_yi || 0;
  const af = s.annual_financials;
  const years = af
    ? Object.keys(af)
        .filter(y => af[y] && typeof af[y].profit === 'number')
        .map(Number)
        .sort((a, b) => a - b)
    : [];
  if (!mcap || years.length === 0) return { hasData: false };

  const latestY = years[years.length - 1];
  const ttmProfit = af[latestY].profit; // 最新年报归母净利润（亿），TTM 代理

  // 增长假设 g（%）
  let g = null;
  let gSource = '财报同比';
  if (s.analyst_forecast && typeof s.analyst_forecast.net_profit_growth === 'number') {
    g = s.analyst_forecast.net_profit_growth;
    gSource = '分析师一致预期';
  } else if (s.sixgate && typeof s.sixgate.profit_growth === 'number') {
    g = s.sixgate.profit_growth;
  }
  if (g == null && years.length >= 2) {
    // 退回：多年复合增速 CAGR
    const firstP = af[years[0]].profit;
    if (firstP > 0) g = (Math.pow(ttmProfit / firstP, 1 / (years.length - 1)) - 1) * 100;
  }
  if (g == null) return { hasData: false };

  const gRate = g / 100;
  const forwardProfit12M = ttmProfit * (1 + gRate); // 未来12个月预期归母净利润（亿）
  const forwardProfit6M = (ttmProfit / 2) * (1 + gRate / 2); // 未来半年预期净利润（参考）
  const forwardPE = forwardProfit12M > 0 ? mcap / forwardProfit12M : null;
  const trailingPEcalc = ttmProfit > 0 ? mcap / ttmProfit : null; // 用市值÷净利润交叉验证
  const extreme = (g <= -50 || g >= 100); // 极端假设风险提示

  return {
    hasData: true,
    mcap, ttmProfit, latestY, g, gSource,
    forwardProfit12M, forwardProfit6M, forwardPE, trailingPEcalc, extreme
  };
}

// 周期聚合：返回 {dates, closes, highs?, lows?}
//   period ∈ '1m'(≈近21) | '1y'(≈近250) | 'all'(全量) | 'week'(按周重采样) | 'month'(按月重采样)
//   切片类(1m/1y/all)直接尾部/全量切片并同步切 highs/lows；
//   周线：按 ISO 周分组，取每"最后交易日"收盘，周 high=组内 highs 最大、low=组内 lows 最小；
//   月线：按 YYYY-MM 分组，取每月最后交易日收盘，月 high/low 同理。

function renderSectionNav(navId, items) {
  // 统一为每个导航项自动追加序号前缀，保持基本面/技术面/情绪面/买卖测算/内在估值一致。
  const nums = ['①','②','③','④','⑤','⑥','⑦','⑧','⑨','⑩','⑪','⑫'];
  return '<nav class="detail-nav detail-nav--pane" id="' + navId + '">' +
    items.map(function (it, idx) {
      const label = (nums[idx] || '') + it[1];
      return '<a href="javascript:void(0)" data-target="' + it[0] + '" onclick="scrollToSection(\'' + it[0] + '\')">' + label + '</a>';
    }).join('') + '</nav><div class="detail-nav-spacer"></div>';
}


const TECH_NAV_ITEMS = [
  ['techGauge', '评估'], ['kpiStripBox', 'KPI'],
  ['techRange', '52周区间'], ['monthlyMiniBox', '月线'], ['techPeBox', '5年PE'],
  ['momentumCard', '动量'], ['techSignals', '信号'],
  ['marginBox', '融资融券'], ['techCapital', '资金'], ['holderStructBox', '股东结构'],
  ['techPriceFund', '价格vs营收'], ['techPriceInd', '价格vs通胀'], ['techGrowth', '行业增速'], ['techCpi', 'CPI通胀']
];

// 基本面段序：原④「行情」已随「行情与 52 周区间」卡迁往技术面，后续各段顺序上移一位。
// 序号由 renderSectionNav 统一注入，避免各面板手动维护不一致。
// 【顺序铁律】本数组必须严格等于 renderFundamentalPanel 里的**页面 DOM 出现顺序**
// （含嵌在段内的子卡：fundRegion 在 fundTrend 内、industryTrendBox 在 fundIndustry 内、
//  earningsCheckBox/peerCompareBox 在 fundDeep 内）。顺序一旦与页面不符，菜单序号会与
//  页面段落序号错位（点⑧却亮④，用户实测已复现）。改这里请同步改 panels_fund.js 的 .fund-seg-n。
const FUND_NAV_ITEMS = [
  ['fundVerdict', '综合评价'],
  ['fundOverview', '概览'],
  ['fundTrend', '趋势'],
  ['fundRegion', '国内外'],
  ['earningsCheckBox', '财报体检'],
  ['fundMetrics', '关键指标'],
  ['fundIndustry', '行业赛道'],
  ['industryTrendBox', '行业景气'],
  ['peerCompareBox', '同业对比'],
  ['fundHighRisk', '亮点风险'],
  ['fundDeep', '深度研究'],
  ['fundReportNotes', '点评']
];

const SENT_NAV_ITEMS = [
  ['sentRadar', '雷达'], ['sentHeat', '热度'], ['sentNews', '新闻'],
  ['sentCeleb', '名人'], ['sentMgmt', '管理层'], ['sentExternal', '外部观点']
];


function tipAttr(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
// pts: [{x, y, tip}] → 透明可悬浮命中圆，承载 data-tip（用于折线/曲线上每个数据点）

function svgHits(pts) {
  if (!pts || !pts.length) return '';
  return pts.map(function (p) {
    return '<circle cx="' + p.x.toFixed(1) + '" cy="' + p.y.toFixed(1) + '" r="9" fill="transparent" data-tip="' + tipAttr(p.tip) + '"/>';
  }).join('');
}

// 图② 价格 vs 营收 / 净利润（真实年报 + 真实价格年均值，双轴组合图，>=5 年）

function fmtMoney(v, cur) {
  cur = cur || '¥';
  if (v == null || isNaN(v)) return '—';
  const a = Math.abs(v);
  if (a >= 1e8) return cur + (v / 1e8).toFixed(2) + '亿';
  if (a >= 1e4) return cur + (v / 1e4).toFixed(2) + '万';
  return cur + Math.round(v);
}

// 成交量迷你柱状（vol=[{date,vol(手)}] → 内联 SVG，底部对齐）

function computeSampleStats() {
  const list = (typeof allStocks !== 'undefined' && Array.isArray(allStocks)) ? allStocks : [];
  const pe = [], roe = [], rg = [], dr = [];
  list.forEach(function (x) {
    if (x.pe_ttm != null && x.pe_ttm > 0) pe.push(x.pe_ttm);
    if (x.sixgate) {
      if (x.sixgate.roe != null) roe.push(x.sixgate.roe);
      if (x.sixgate.revenue_growth != null) rg.push(x.sixgate.revenue_growth);
      if (x.sixgate.debt_ratio != null) dr.push(x.sixgate.debt_ratio);
    }
  });
  return { pe: distOf(pe), roe: distOf(roe), rg: distOf(rg), dr: distOf(dr) };
}

function distOf(arr) {
  const sorted = arr.slice().sort(function (a, b) { return a - b; });
  return { sorted: sorted, n: sorted.length, min: sorted[0], max: sorted[sorted.length - 1] };
}
// 返回 value 在已排序升序数组中的百分位（0-100），越大表示越"高"

function percentileRank(sorted, v) {
  if (!sorted.length) return 50;
  let cnt = 0;
  for (let i = 0; i < sorted.length; i++) if (sorted[i] <= v) cnt++;
  return Math.round(cnt / sorted.length * 100);
}

// 政策分析（离线原型未接入个股级政策研判；真实行业阶段来自 INDUSTRY_DATA）

function opEsc(x) {
  if (x == null) return '';
  return String(x).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// 情绪温度计（横向 bar）：0-100，红→灰→绿三档

function opThermoBar(score, level) {
  score = Math.max(0, Math.min(100, score || 0));
  // 颜色语义：乐观=红(--up)，悲观=绿(--down)（与「涨红跌绿」一致）
  var col = level === '乐观' ? '#c0392b' : level === '悲观' ? '#1e8e5a' : '#999';
  return '<div class="op-thermo">' +
    '<div class="op-thermo-track">' +
      '<div class="op-thermo-fill" style="width:' + score + '%;background:linear-gradient(90deg,#27ae60,#f1c40f 50%,#e74c3c)"></div>' +
      '<div class="op-thermo-needle" style="left:' + score + '%;background:' + col + '"></div>' +
    '</div>' +
    '<div class="op-thermo-zones"><span>悲观</span><span>中性</span><span>乐观</span></div>' +
  '</div>';
}

// ============= 板块基本评估温度计（技术面 / 基本面 / 情绪面 共用） =============
// 复用 舆论面 的 opThermoBar + op-gauge CSS，给出 0-100 评估分 + 标签 + 解读，
// 让三个面板像舆论面「市场情绪温度计」一样有一张直观的整体评估图。

function renderAssessmentGauge(score, label, detailHTML, titleText) {
  score = Math.max(0, Math.min(100, Math.round(score || 0)));
  var level = score >= 60 ? '乐观' : (score <= 40 ? '悲观' : '中性');
  var lcls = score >= 60 ? 'op-lvl-bull' : (score <= 40 ? 'op-lvl-bear' : 'op-lvl-mid');
  return '<div class="panel-card" id="assessGauge">' +
    '<div class="panel-card-title">' + (titleText || '板块基本评估') + '</div>' +
    '<div class="op-gauge-row">' +
      '<div class="op-gauge-left">' +
        opThermoBar(score, level) +
        '<div class="op-gauge-meta"><span class="op-level ' + lcls + '">' + (label || '中性') + '</span>' +
        '<span class="op-score">评估分 ' + score + '</span></div>' +
      '</div>' +
      (detailHTML ? '<div class="op-gauge-right">' + detailHTML + '</div>' : '') +
    '</div>' +
  '</div>';
}

// 技术面评估：均线排列 + 收盘价相对 MA + RSI + MACD + BOLL带宽 + BIAS + ADX

function computeTechScore(s) {
  var ph = s.price_history;
  if (!ph || !Array.isArray(ph.closes) || ph.closes.length < 30) {
    return { score: 50, label: '数据不足·中性', detail: '<div class="cap-sub-label">暂无足够历史K线，无法评估技术面</div>' };
  }
  var cd = buildCD(s);
  var closes = ph.closes;
  var m5 = lastVal(calcMA(closes, 5)), m10 = lastVal(calcMA(closes, 10)), m20 = lastVal(calcMA(closes, 20));
  var m60 = lastVal(calcMA(closes, 60));
  var rsi = lastVal(calcRSI(closes, 14));
  var macd = calcMACD(closes, 12, 26, 9);
  var score = 50;
  if (m5 != null && m10 != null && m20 != null) {
    if (m5 > m10 && m10 > m20) score += 18; else if (m5 < m10 && m10 < m20) score -= 18;
  }
  var last = closes[closes.length - 1];
  if (m20 != null) score += (last > m20 ? 6 : -6);
  if (m60 != null) score += (last > m60 ? 4 : -4);
  if (rsi != null) {
    if (rsi > 70) score -= 8; else if (rsi < 30) score += 8;
    else if (rsi >= 55) score += 5; else if (rsi <= 45) score -= 5;
  }
  var prevDif = null, prevDea = null, lastDif = null, lastDea = null;
  for (var i = macd.dif.length - 1; i >= 0; i--) { if (macd.dif[i] != null && macd.dea[i] != null) { lastDif = macd.dif[i]; lastDea = macd.dea[i]; break; } }
  for (var j = macd.dif.length - 2; j >= 0; j--) { if (macd.dif[j] != null && macd.dea[j] != null) { prevDif = macd.dif[j]; prevDea = macd.dea[j]; break; } }
  if (prevDif != null && lastDif != null) {
    var pd = prevDif - prevDea, ld = lastDif - lastDea;
    if (pd <= 0 && ld > 0) score += 8; else if (pd >= 0 && ld < 0) score -= 8;
  }
  // BOLL 带宽：挤压/扩张 + 价格位置
  var bw = calcBOLLWidth(closes, 20, 2, 20);
  if (bw.squeeze) score += 2;
  else if (bw.expand) {
    if (bw.pos != null && bw.pos > 0.7) score += 4; else if (bw.pos != null && bw.pos < 0.3) score -= 4;
  }
  // BIAS(6)：偏离过大反向修正
  var bias = lastVal(calcBIAS(closes, 6));
  if (bias != null) {
    if (bias > 8) score -= 4; else if (bias < -8) score += 4;
    else if (bias >= 0) score += 2; else score -= 2;
  }
  // ADX 趋势强度
  var adx = calcADX(cd.h, cd.l, closes, 14);
  var adxV = lastVal(adx.adx), pDI = lastVal(adx.plusDI), mDI = lastVal(adx.minusDI);
  if (adxV != null) {
    if (adxV >= 25 && pDI != null && mDI != null) {
      if (pDI > mDI) score += 6; else if (pDI < mDI) score -= 6;
    }
  }
  score = Math.max(0, Math.min(100, Math.round(score)));
  var label = score >= 70 ? '强势看多' : score >= 60 ? '偏多' : score > 40 ? '震荡' : score > 30 ? '偏空' : '弱势看空';
  return { score: score, label: label, detail: '<div class="cap-sub-label">综合 均线排列 / RSI / MACD / BOLL带宽 / BIAS / ADX</div>' };
}

// 基本面评估：六关安全边际 + 综合内在价值偏离 + 预期市盈率

function computeFundScore(s) {
  var six = calcSixGate(s);
  var score = 50;
  if (six && six.overall) {
    if (six.overall.cls === 'pass' || six.overall.text === '便宜') score += 15;
    else if (six.overall.cls === 'fail') score -= 15;
    else if (six.overall.cls === 'warn') score -= 3;
  }
  var ivs = calcIntrinsicValues(s);
  var comp = ivs.filter(function (r) { return r.name.indexOf('综合估值') >= 0; })[0];
  if (comp && typeof comp.devPct === 'number') score += Math.max(-20, Math.min(20, comp.devPct / 2));
  var fpe = calcForwardPE(s);
  if (fpe.hasData && s.pe_ttm != null && fpe.forwardPE != null) { if (fpe.forwardPE < s.pe_ttm) score += 4; else score -= 2; }
  score = Math.max(0, Math.min(100, Math.round(score)));
  var label = score >= 70 ? '明显低估' : score >= 60 ? '偏低估' : score > 40 ? '估值合理' : score > 30 ? '偏贵' : '明显高估';
  var detail = (six && six.noData)
    ? '<div class="cap-sub-label">港股六关财务缺失，仅基于价格/估值指标</div>'
    : '<div class="cap-sub-label">综合 六关安全边际 + 内在价值偏离 + 预期市盈率</div>';
  return { score: score, label: label, detail: detail };
}

// 情绪面综合评分：方向性维度（新闻/社媒/研报/名人/趋势）按权重加权；热度维度仅展示不计入

function computeSentScore(s) {
  var sd = getSentimentData(s);
  var res = computeSentimentDimensions(s, sd);
  var dims = res.dims;
  var sentDims = dims.filter(function (d) { return d.type === 'sent'; });
  var wmap = { news: 0.25, social: 0.20, report: 0.20, celeb: 0.15, trend: 0.20 };
  var wsum = 0, acc = 0, valid = 0;
  sentDims.forEach(function (d) {
    if (d.score == null) return;
    var w = wmap[d.key] != null ? wmap[d.key] : 0.2;
    acc += d.score * w; wsum += w; valid++;
  });
  var score = wsum > 0 ? Math.round(acc / wsum) : 50;
  var label = score >= 60 ? '情绪偏乐观' : score <= 40 ? '情绪偏悲观' : '情绪中性';
  if (valid === 0) label = '中性·待接入';
  var detail = valid
    ? '<div class="cap-sub-label">综合 ' + sentDims.map(function (d) { return d.label; }).join(' / ') + '</div>'
    : '<div class="cap-sub-label">暂无新闻/社媒/研报/名人情绪数据</div>';
  return { score: score, label: label, detail: detail, dims: dims, sd: sd, celebMerged: res.celebMerged, agg: res.agg };
}

// 近 N 日情绪趋势（带面积填充，较大尺寸）

function renderOpinionTrendSVG(values) {
  if (!Array.isArray(values) || values.length < 2) return renderSkeletonMini('待接入');
  var W = 300, H = 70, P = 4;
  var mn = Math.min.apply(null, values), mx = Math.max.apply(null, values);
  if (mn === mx) { mn -= 1; mx += 1; }
  var x = function (i) { return P + i / (values.length - 1) * (W - 2 * P); };
  var y = function (v) { return P + (1 - (v - mn) / (mx - mn)) * (H - 2 * P); };
  var pts = '', area = 'M' + x(0).toFixed(1) + ',' + (H - P) + ' ';
  for (var i = 0; i < values.length; i++) { pts += x(i).toFixed(1) + ',' + y(values[i]).toFixed(1) + ' '; area += x(i).toFixed(1) + ',' + y(values[i]).toFixed(1) + ' '; }
  area += 'L' + x(values.length - 1).toFixed(1) + ',' + (H - P) + ' Z';
  var up = values[values.length - 1] >= values[0];
  var stroke = up ? '#e74c3c' : '#27ae60';
  var hits = '';
  for (var i = 0; i < values.length; i++) { hits += '<circle cx="' + x(i).toFixed(1) + '" cy="' + y(values[i]).toFixed(1) + '" r="7" fill="transparent" data-tip="' + tipAttr('舆情情绪值 ' + values[i].toFixed(0) + ' / 100') + '"/>'; }
  return '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" height="' + H + '" preserveAspectRatio="none" class="op-trend-svg">' +
    '<path d="' + area + '" fill="' + stroke + '" opacity="0.08"/>' +
    '<polyline points="' + pts.trim() + '" fill="none" stroke="' + stroke + '" stroke-width="1.6"/>' +
    hits +
  '</svg>';
}


