// ============= RESEARCH FUSION MODULES (Phase 2/3) =============
// 阶段2 = 需新增数据接入（资金面 / 一致预期 / BEAT-MISS / 卖方评级）
// 阶段3 = 结构型新增（KPI 快照条 / 月线红绿 / 同业对比 / 商业模式&护城河 / 行业景气）
// 设计范式融合自 5 份优秀单页研究报告（阳光电源/阿里财报点评等）。
//
// 铁律（与项目一致，不可妥协）：所有数字必须来自系统既有真实数据——
//   annual_financials / sixgate / BUSINESS_SEGMENTS / INDUSTRY_DATA /
//   price_history / allStocks 样本分位（computeSampleStats + percentileRank）。
// 缺少外部数据源的模块（资金面 / 一致预期前瞻 / 卖方评级 / 行业双轴时序）
// 只搭视觉框架并明确标注「待接入」，绝不编造任何占位数字。
// 纯原生实现：CSS 条形 / SVG / 内联样式，零外部依赖（不引入 echarts/d3/Chart.js）。
// 加法原则：本文件只新增函数与渲染容器，不改动任何既有逻辑。

// ---------- 小工具 ----------
function r2esc(x) {
  return String(x == null ? '' : x).replace(/[&<>]/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c];
  });
}
function r2pct(v, d) {
  if (v == null || isNaN(v)) return '—';
  d = d == null ? 1 : d;
  return (v >= 0 ? '+' : '') + v.toFixed(d) + '%';
}
function r2f2(v) {
  if (v == null || isNaN(v)) return '—';
  return v.toFixed(2);
}
function r2section(title, body, extraNote) {
  return '<div class="section-title">' + r2esc(title) + '</div>' + body +
    (extraNote ? '<div class="note">' + extraNote + '</div>' : '');
}
// 横向分位条：value 为实际值，rank 为 0-100 百分位，goodHigh=true 表示越高越好
function r2HBar(label, valueText, rank, goodHigh, accent) {
  rank = Math.max(0, Math.min(100, rank == null ? 0 : rank));
  // 颜色语义：goodHigh 时高=红(好)、低=绿(差)；反之为低=绿(好)、高=红(差)
  var color;
  if (accent) color = accent;
  else if (goodHigh) color = rank >= 66 ? 'var(--up)' : rank >= 33 ? 'var(--gold)' : 'var(--down)';
  else color = rank <= 33 ? 'var(--down)' : rank <= 66 ? 'var(--gold)' : 'var(--up)';
  return '<div class="r2-hbar-row">' +
    '<span class="r2-hbar-label">' + r2esc(label) + '</span>' +
    '<span class="r2-hbar-track"><span class="r2-hbar-fill" style="width:' + rank.toFixed(0) + '%;background:' + color + '"></span></span>' +
    '<span class="r2-hbar-val">' + r2esc(valueText) + '</span>' +
    '<span class="r2-hbar-rank">' + rank.toFixed(0) + '分位</span>' +
    '</div>';
}

// 样本统计（真实，全部自选股 allStocks 的真实 pe_ttm / sixgate 指标）
function r2Sample() {
  try {
    if (typeof computeSampleStats === 'function') return computeSampleStats();
  } catch (e) {}
  return null;
}
function r2MedianOf(sorted) {
  if (!sorted || !sorted.length) return null;
  var n = sorted.length, m = Math.floor(n / 2);
  return n % 2 ? sorted[m] : (sorted[m - 1] + sorted[m]) / 2;
}

// ---------- T03 · 整体化数据层桥接（L0/L2/L3 → L1） ----------
// 「关键风险」最多展示条数（其余低频风险不展开，避免叙事块过长）
var R2_RISK_MAX = 8;
// 纪律（见 docs/stockinsight-holistic-data-plan.md 方向 1/3/5）：
//   · 惰性取数：hxFacts 只在渲染函数内部调用，绝不在脚本加载时执行；
//   · 只读 facts：新增的分析逻辑一律走 facts，不裸读 RESEARCH_REPORTS / ROE_HISTORY 等全局；
//   · 无源结论禁令：判断性文字必须携带 basedOn，否则改出「数据待补充」。
// 地基未加载时全部静默回退，保证页面不白屏（旧行为不变）。

// 惰性取事实包；L0 缺席或抛错返回 null
function r2Facts(s) {
  if (!s || !s.symbol || typeof hxFacts !== 'function') return null;
  try { return hxFacts(s.symbol); } catch (e) { return null; }
}

// 多来源折叠 chip
function r2Prov(basedOn) {
  if (typeof hxProvTags !== 'function') return '';
  return hxProvTags(basedOn);
}

// 单来源标签
function r2ProvOne(source, prefix) {
  if (typeof hxProvTag !== 'function') return '';
  return hxProvTag(source, { prefix: (prefix == null ? '来源：' : prefix) });
}

// 统一「数据待补充（缺：XXX）」空态
function r2Gap(missing, note) {
  if (typeof hxRenderGap === 'function') return hxRenderGap(missing, note ? { note: note } : null);
  var labels = (Array.isArray(missing) ? missing : [missing]).map(function (k) {
    return (typeof HX_KEY_LABEL !== 'undefined' && HX_KEY_LABEL && HX_KEY_LABEL[k]) ? HX_KEY_LABEL[k] : k;
  }).filter(Boolean);
  if (!labels.length) return '';
  return '<div class="hx-gap"><span class="hx-gap-ic" aria-hidden="true">◍</span>' +
    '<span class="hx-gap-t">数据待补充（缺：' + r2esc(labels.join('、')) + '）</span></div>';
}

// 事实信封拆包
function r2Unwrap(fact) {
  if (typeof hxValueOf === 'function') return hxValueOf(fact);
  return (fact && typeof fact === 'object' && 'value' in fact) ? fact.value : fact;
}

// 构造一条来源对象（L0 缺席时退化为普通对象，供 provenance 渲染消费）
function r2Src(type, ref, date, url, confidence) {
  if (typeof hxSrc === 'function') return hxSrc(type, ref, date, url, confidence);
  return { type: type, ref: ref, date: date || null, url: url || null, confidence: confidence || 'medium' };
}

// 年报口径来源：s.annual_financials 尚未纳入 hxFacts（见文件末「已知限制」），
// 此处显式声明其真实出处，避免「盈利画像 / 增长画像」成为无源结论。
function r2AnnualSrc(year) {
  return r2Src('financial_report', (year ? year + ' ' : '') + '年报（annual_financials）',
    year ? (year + '-12-31') : null, null, 'high');
}

// ★ ROE 单一口径收口（方案 3.4 / 痛点 A）
// 优先 hxDerive('roe')：真实年报 ROE（ROE_HISTORY 东财口径）→ 无则 PB/PE 代理值（低置信）。
// 回退链仅在 L2 缺席时启用，保证「同一页面只出现一个 ROE 值」。
// 返回 {value, source, available}
function r2Roe(s, facts) {
  var f = facts || r2Facts(s);
  if (f && typeof hxDerive === 'function') {
    var d = hxDerive(f, 'roe');
    if (d && d.value != null) return { value: d.value, source: d.source, available: true };
  }
  // L2 缺席时的降级：六关 ROE → PB/PE 代理值
  if (s && s.sixgate && s.sixgate.roe != null) {
    return {
      value: s.sixgate.roe,
      source: r2Src('financial_report', '六关财务 ROE' + (s.sixgate.fetched_period ? '（' + s.sixgate.fetched_period + '）' : ''), null, null, 'high'),
      available: true
    };
  }
  if (s && s.pe_ttm > 0 && s.pb > 0) {
    return {
      value: Math.round(s.pb / s.pe_ttm * 100 * 100) / 100,
      source: r2Src('derived', '本地代理值 PB/PE（非年报口径）', null, null, 'low'),
      available: true
    };
  }
  return { value: null, source: null, available: false };
}

// =====================================================================
// 模块1：KPI 快照条（阶段3 — 真实字段 + 年报）
// =====================================================================
function r2KpiStrip(s) {
  var items = [];
  items.push({ k: '现价', v: s.currency + r2f2(s.current_price) });
  items.push({ k: 'PE(TTM)', v: r2f2(s.pe_ttm) });
  items.push({ k: 'PB', v: r2f2(s.pb) });
  items.push({ k: '股息率', v: (s.dividend_yield != null ? s.dividend_yield.toFixed(2) : '—') + '%' });
  items.push({ k: '总市值', v: r2f2(s.total_market_cap_yi) + '亿' });

  // 最新年报营收 / 净利（真实 annual_financials）
  var af = s.annual_financials;
  if (af) {
    var yrs = Object.keys(af).sort();
    if (yrs.length) {
      var ly = yrs[yrs.length - 1], d = af[ly];
      if (d.revenue != null) items.push({ k: '营收(' + ly + ')', v: r2f2(d.revenue) + '亿' });
      if (d.profit != null) items.push({ k: '净利(' + ly + ')', v: r2f2(d.profit) + '亿' });
    }
  }
  // 估值锚（综合估值中位数，真实程序化估算）
  try {
    var rs = calcIntrinsicValues(s);
    var comp = rs.filter(function (r) { return r.name && r.name.indexOf('综合估值') >= 0; })[0];
    if (comp && comp.iv > 0) items.push({ k: '估值锚(中位)', v: s.currency + r2f2(comp.iv) });
  } catch (e) {}

  var cells = items.map(function (it) {
    return '<div class="r2-kpi"><span class="r2-kpi-k">' + r2esc(it.k) + '</span><span class="r2-kpi-v">' + r2esc(it.v) + '</span></div>';
  }).join('');
  return '<div class="r2-kpi-strip">' + cells + '</div>' +
    '<div class="note">KPI 来自实时行情字段与年报真实数据（营收/净利单位：亿元）；估值锚为六模型综合估值中位数（程序化估算，非目标价）。</div>';
}

// =====================================================================
// 模块2：股价月线红绿 mini（阶段3 — 真实 price_history，涨红跌绿）
// =====================================================================
function r2MonthlyMini(s) {
  var ph = s.price_history;
  if (!ph || !ph.dates || !ph.closes || ph.dates.length < 2) {
    return '<div class="note">暂无 K 线数据，无法生成月线涨跌图。</div>';
  }
  // 按月聚合：取每月首/末收盘价，计算月度涨跌幅
  var byMonth = {};
  for (var i = 0; i < ph.dates.length; i++) {
    var ym = String(ph.dates[i]).slice(0, 7);
    var c = ph.closes[i];
    if (!byMonth[ym]) byMonth[ym] = { first: c, last: c };
    else byMonth[ym].last = c;
  }
  var months = Object.keys(byMonth).sort();
  if (months.length < 2) return '<div class="note">K 线数据不足 2 个月，无法生成月线图。</div>';
  // 取最近 30 个月
  if (months.length > 30) months = months.slice(months.length - 30);
  var maxAbs = 1;
  var data = months.map(function (ym) {
    var o = byMonth[ym];
    var pct = o.first > 0 ? (o.last - o.first) / o.first * 100 : 0;
    if (Math.abs(pct) > maxAbs) maxAbs = Math.abs(pct);
    return { ym: ym, pct: pct };
  });
  var bars = data.map(function (d) {
    var h = Math.min(100, Math.abs(d.pct) / maxAbs * 100);
    var color = d.pct >= 0 ? 'var(--up)' : 'var(--down)'; // 涨红跌绿
    var ymShort = d.ym.slice(2); // YY-MM
    return '<div class="r2-mm-col" title="' + d.ym + ' ' + r2pct(d.pct) + '">' +
      '<span class="r2-mm-pct">' + (d.pct >= 0 ? '+' : '') + d.pct.toFixed(0) + '</span>' +
      '<span class="r2-mm-bar" style="height:' + h.toFixed(0) + '%;background:' + color + '"></span>' +
      '<span class="r2-mm-lab">' + ymShort + '</span></div>';
  }).join('');
  return '<div class="r2-mm-chart">' + bars + '</div>' +
    '<div class="note">月线涨跌 = 每月末收盘价相对月初的涨跌幅；<b>红=涨、绿=跌</b>（A股惯例）。基于日线收盘价按月聚合，非独立月线数据源。</div>';
}

// =====================================================================
// 模块3：同业对比（阶段3 — 真实样本分位 + INDUSTRY_DATA 同业名）
// =====================================================================
function r2PeerCompare(s) {
  var stats = r2Sample();
  var ind = (typeof INDUSTRY_DATA !== 'undefined' && INDUSTRY_DATA[s.symbol]) ? INDUSTRY_DATA[s.symbol] : null;
  if (!stats) return '<div class="note">样本统计不可用，无法计算同业分位。</div>';

  var rows = [];
  // PE：越低越便宜（goodHigh=false）
  if (s.pe_ttm != null && s.pe_ttm > 0) {
    rows.push(r2HBar('PE(TTM)', r2f2(s.pe_ttm), percentileRank(stats.pe.sorted, s.pe_ttm), false));
  }
  // ROE：越高越好。★ 单一口径——与「深入商业分析」同走 r2Roe（hxDerive），
  // 避免同一页面出现两个不同的 ROE 值（方案 3.4 口径分歧）。
  var roeU = r2Roe(s);
  if (roeU.available) {
    rows.push(r2HBar('ROE', r2f2(roeU.value) + '%', percentileRank(stats.roe.sorted, roeU.value), true));
  }
  // 营收增速：越高越好
  if (s.sixgate && s.sixgate.revenue_growth != null) {
    rows.push(r2HBar('营收增速', r2pct(s.sixgate.revenue_growth), percentileRank(stats.rg.sorted, s.sixgate.revenue_growth), true));
  }
  // 负债率：越低越好（goodHigh=false，越低越绿）
  if (s.sixgate && s.sixgate.debt_ratio != null) {
    rows.push(r2HBar('负债率', r2f2(s.sixgate.debt_ratio) + '%', percentileRank(stats.dr.sorted, s.sixgate.debt_ratio), false));
  }

  var peersHtml = '';
  if (ind && ind.peers && ind.peers.length) {
    peersHtml = '<div class="r2-peer-list"><span class="r2-peer-h">同业对标：</span>' +
      ind.peers.map(function (p) { return '<span class="r2-peer-tag">' + r2esc(p) + '</span>'; }).join('') + '</div>';
  }
  // ROE 口径标注：数值走统一口径，分位样本仍为 sixgate 口径，此处如实说明差异（不静默降级）
  var roeSrcHtml = roeU.available
    ? '<div class="note">ROE 口径：' + r2ProvOne(roeU.source) +
      '（全站统一口径，与下方「深入商业分析」同源）；其分位样本为各股 sixgate ROE，口径与本值不完全一致，仅作相对参考。</div>'
    : '';
  return '<div class="r2-hbar-list">' + rows.join('') + '</div>' + peersHtml + roeSrcHtml +
    '<div class="note">分位基于当前全部自选股（共 ' + (stats.pe.n || 0) + ' 只含有效指标）真实 pe_ttm / sixgate 指标实时计算，反映个股在样本中的相对贵贱/强弱，<b>非全市场分位</b>。同业对标公司名来自 INDUSTRY_DATA（真实公开信息）。</div>';
}

// =====================================================================
// 模块4：商业模式 & 护城河（阶段3 — BUSINESS_SEGMENTS 真实 + 六关护城河星）
// =====================================================================
function r2BizModel(s) {
  var seg = (typeof BUSINESS_SEGMENTS !== 'undefined' && BUSINESS_SEGMENTS[s.symbol]) ? BUSINESS_SEGMENTS[s.symbol] : null;
  // 护城河（六关第三关，真实程序化打分）
  var d = null;
  try { d = calcSixGate(s); } catch (e) {}
  var moatStars = (d && d.gates && d.gates[2]) ? d.gates[2].stars : null;
  var moat = moatStars != null ? { stars: moatStars, verdict: (d.gates[2].verdict ? d.gates[2].verdict.text : '') } : null;

  var segHtml;
  if (!seg || !seg.by_product || !seg.by_product.length) {
    segHtml = '<div class="note">该个股暂无业务收入分段数据（BUSINESS_SEGMENTS 未覆盖），商业模式分段待接入。</div>';
  } else {
    var maxRatio = 0.0001;
    seg.by_product.forEach(function (p) { if (p.ratio > maxRatio) maxRatio = p.ratio; });
    var bars = seg.by_product.map(function (p) {
      var w = p.ratio / maxRatio * 100;
      var pm = p.profit_margin != null ? (p.profit_margin * 100).toFixed(1) + '%' : '—';
      return '<div class="r2-seg-row">' +
        '<span class="r2-seg-name" title="' + r2esc(p.name) + '">' + r2esc(p.name) + '</span>' +
        '<span class="r2-seg-track"><span class="r2-seg-fill" style="width:' + w.toFixed(0) + '%"></span></span>' +
        '<span class="r2-seg-ratio">' + (p.ratio * 100).toFixed(1) + '%</span>' +
        '<span class="r2-seg-pm">利润率' + pm + '</span>' +
        '</div>';
    }).join('');
    segHtml = '<div class="r2-seg-list">' + bars + '</div>' +
      '<div class="note">收入占比基于 BUSINESS_SEGMENTS 真实财报分部数据（' + (seg.report_date || '最新年报') + '），利润率=分部利润/分部收入。这是客观业务结构，护城河定性需结合能力圈独立判断。</div>';
  }

  var moatHtml;
  if (!moat) {
    moatHtml = '<div class="r2-moat"><span class="r2-moat-h">护城河</span><span class="note" style="margin:0">六关护城河评分不可用（港股或未拉取年报）。</span></div>';
  } else {
    var starStr = '★★★★★'.slice(0, Math.max(0, Math.min(5, moat.stars))) + '☆☆☆☆☆'.slice(0, Math.max(0, 5 - Math.min(5, moat.stars)));
    moatHtml = '<div class="r2-moat"><span class="r2-moat-h">护城河</span>' +
      '<span class="r2-moat-stars">' + starStr + '</span>' +
      '<span class="r2-moat-verdict">' + r2esc(moat.verdict) + '</span></div>' +
      '<div class="note">护城河评分来自六关第三关（ROE 等财务代理 + 程序化打分），星标=达标项数量。定性护城河类型与趋势需 LLM 生成或人工研判。</div>';
  }
  return segHtml + moatHtml + r2BizNarrative(s, seg, moatStars);
}

// 深入商业分析：A=真实营收分部 + B=护城河定性 的"文本版"叙事卡（离线无 LLM 时由真实财报代理程序化推断）
// 仅使用真实可得字段（分部集中度 / 净利率 / 营收CAGR / ROE / 六关护城河星），不编造定性结论，并明确标注"程序化推断"。
function r2BizNarrative(s, seg, moatStars) {
  var fin = s.annual_financials || {};
  var years = Object.keys(fin).map(Number).sort();
  var revCagr = null, netMargin = null;
  if (years.length >= 2) {
    var first = fin[years[0]], lastY = fin[years[years.length - 1]];
    if (first.revenue > 0 && lastY.revenue > 0) {
      revCagr = (Math.pow(lastY.revenue / first.revenue, 1 / (years.length - 1)) - 1) * 100;
    }
    if (lastY.revenue > 0) netMargin = lastY.profit / lastY.revenue * 100;
  }
  // ★ ROE 改走单一口径 hxDerive（真实年报优先 / 代理值兜底），不再就地推导 pb/pe（方案 3.4）
  var facts = r2Facts(s);
  var roeU = r2Roe(s, facts);
  var roe = roeU.value;
  // 业务结构集中度（真实分部）
  var topRatio = 0, topName = '';
  if (seg && seg.by_product && seg.by_product.length) {
    seg.by_product.forEach(function (p) { if (p.ratio > topRatio) { topRatio = p.ratio; topName = p.name; } });
  }
  // 商业模式类型（基于真实分部结构推断）
  var archetype;
  if (topRatio >= 0.7) archetype = '核心主业聚焦型（' + (topName || '单一主业') + ' 占营收 ' + (topRatio * 100).toFixed(0) + '%）';
  else if (topRatio >= 0.45) archetype = '主航道 + 延展型（核心业务占 ' + (topRatio * 100).toFixed(0) + '%）';
  else archetype = '多元业务组合型（主业分散、无单一主导）';
  // 盈利画像
  var profTxt = netMargin != null
    ? (netMargin >= 30 ? '高毛利（净利率 ' + netMargin.toFixed(1) + '%）'
      : netMargin >= 15 ? '中高毛利（' + netMargin.toFixed(1) + '%）'
      : netMargin >= 5 ? '中等毛利（' + netMargin.toFixed(1) + '%）'
      : netMargin >= 0 ? '低毛利（' + netMargin.toFixed(1) + '%）'
      : '阶段性亏损（净利率 ' + netMargin.toFixed(1) + '%）')
    : '净利率数据缺失';
  // 增长画像
  var growTxt = revCagr != null
    ? (revCagr >= 20 ? '高成长（营收 CAGR ' + revCagr.toFixed(1) + '%）'
      : revCagr >= 10 ? '稳健成长（' + revCagr.toFixed(1) + '%）'
      : revCagr >= 0 ? '低速增长（' + revCagr.toFixed(1) + '%）'
      : '营收下滑（' + revCagr.toFixed(1) + '%）')
    : '增长数据缺失';
  // 护城河推断（结合真实 ROE + 净利率 + 六关星，程序化）
  var moatType = '待研判';
  if (roe != null && netMargin != null) {
    if (roe >= 20 && netMargin >= 20) moatType = '品牌 / 定价权（高 ROE + 高净利，强壁垒特征）';
    else if (roe >= 15 && netMargin >= 10) moatType = '规模 / 成本壁垒（中高 ROE + 中高净利）';
    else if (topRatio >= 0.7 && (roe >= 10 || netMargin >= 10)) moatType = '主业专注 + 效率壁垒';
    else if (roe >= 10 || netMargin >= 10) moatType = '效率型壁垒（中等 ROE/净利）';
    else moatType = '壁垒较弱（低 ROE / 低净利）';
  }
  var moatStarTxt = moatStars != null ? ('（六关护城河 ' + moatStars + '★）') : '';

  // ---------- 关键风险：多研报综合提取（方向 2） ----------
  // 原实现为「分部/净利率阈值硬编码 + 无源兜底句」，现改为：
  //   ① 机构风险：hxSynthesizeRisks 归一→白名单→去重→计次→排序，每条自带 basedOn；
  //   ② 结构风险：一律从 facts 派生（分部集中度 / 营收趋势），同样携带来源；
  //   ③ 二者皆空：出统一「数据待补充（缺：研报风险点）」，**不再输出任何无源断言**。
  var riskItems = [];   // {text, prov, weight}

  // ① 机构风险（多研报合成）
  if (facts && typeof hxSynthesizeRisks === 'function') {
    var synth = hxSynthesizeRisks(facts, { window: '12m', minWeight: 1, maxItems: R2_RISK_MAX });
    for (var ri = 0; ri < synth.length; ri++) {
      var c = synth[ri];
      if (!c.basedOn || !c.basedOn.length) continue;   // 无源结论禁令（双保险）
      riskItems.push({
        text: c.text,
        weight: c.weight || 1,
        prov: r2Prov(c.basedOn)
      });
    }
  }

  // ② 结构性风险（只从 facts 派生，保证可回溯）
  if (facts && typeof hxDerive === 'function') {
    var topD = hxDerive(facts, 'top_segment_ratio');
    if (topD && topD.value != null && topD.value >= 0.7) {
      var segTop = (facts.segments && facts.segments.items && facts.segments.items.length)
        ? (r2Unwrap(facts.segments.items[0]) || {}) : {};
      riskItems.push({
        text: '业务集中：' + (segTop.name || topName || '核心主业') + ' 占营收 ' +
          (topD.value * 100).toFixed(0) + '%，单一行业/客户波动敏感',
        weight: 1,
        prov: r2Prov([topD.source])
      });
    }
  }
  if (facts && typeof hxTrendOf === 'function') {
    var trR = hxTrendOf(facts, 'revenue');
    if (trR && trR.available && trR.direction === 'down' && trR.basedOn && trR.basedOn.length) {
      riskItems.push({ text: '营收承压：' + trR.text, weight: 1, prov: r2Prov(trR.basedOn) });
    }
    var trP = hxTrendOf(facts, 'profit');
    if (trP && trP.available && trP.direction === 'down' && trP.basedOn && trP.basedOn.length) {
      riskItems.push({ text: '盈利承压：' + trP.text, weight: 1, prov: r2Prov(trP.basedOn) });
    }
  }

  // ③ 渲染：有则逐条挂来源，无则统一待补充（绝不输出「未见显著结构性风险」这类无源断言）
  var riskHtml;
  if (riskItems.length) {
    riskHtml = '<ul class="r2-biz-risk-list">' + riskItems.map(function (it) {
      var w = (it.weight > 1) ? '<span class="r2-biz-risk-w">提及 ' + it.weight + ' 次</span>' : '';
      return '<li class="r2-biz-risk-li">' +
        '<span class="r2-biz-risk-t">' + r2esc(it.text) + '</span>' + w + it.prov +
        '</li>';
    }).join('') + '</ul>';
  } else {
    riskHtml = r2Gap(['riskPoints'], '该股研报未解析出风险点，且分部/季报未触发结构性风险信号');
  }

  // ---------- 其余画像行：逐行挂来源（无源不得进 UI） ----------
  var lastYear = years.length ? years[years.length - 1] : null;
  var annSrc = r2AnnualSrc(lastYear);
  var segSrcHtml = (facts && facts.segments && facts.segments._src)
    ? r2Prov([facts.segments._src])
    : (seg && seg.report_date ? r2Prov([r2Src('financial_report', seg.report_date + '分部披露', seg.report_date, null, 'high')]) : '');
  var annProvHtml = (lastYear != null) ? r2Prov([annSrc]) : '';
  var roeProvHtml = roeU.available ? r2Prov([roeU.source]) : '';

  // [标签, 文本, 来源HTML]；来源为空的行说明其依赖数据缺失，文本本身已是「数据缺失」提示
  var rows = [
    ['商业模式', archetype, segSrcHtml],
    ['盈利画像', profTxt, (netMargin != null ? annProvHtml : '')],
    ['增长画像', growTxt, (revCagr != null ? annProvHtml : '')],
    ['护城河推断', moatType + moatStarTxt, roeProvHtml]
  ];
  return '<div class="r2-biz-narr">' +
    '<div class="r2-biz-narr-h">深入商业分析（程序化定性 · 真实数据驱动）</div>' +
    '<div class="r2-biz-narr-grid">' + rows.map(function (r) {
      return '<div class="r2-biz-narr-row"><span class="r2-biz-narr-k">' + r2esc(r[0]) + '</span>' +
        '<span class="r2-biz-narr-v">' + r2esc(r[1]) + (r[2] || '') + '</span></div>';
    }).join('') +
      '<div class="r2-biz-narr-row"><span class="r2-biz-narr-k">关键风险</span>' +
      '<span class="r2-biz-narr-v">' + riskHtml + '</span></div>' +
    '</div>' +
    '<div class="note">商业模式 / 盈利画像 / 增长画像 / 护城河为基于真实财报分部、净利率、营收 CAGR 与统一口径 ROE 的程序化推断（非 LLM 生成），不构成投资建议。' +
    '关键风险来自多份机构研报的风险点合成（归一去重后按被提及次数排序）与财报派生信号，每条均可点击来源回溯。' +
    '护城河具体类型（品牌/网络/转换成本/规模）与战略趋势建议接入 LLM 或人工深度研判。</div>' +
    '</div>';
}

// =====================================================================
// 模块5：行业景气（阶段3 — INDUSTRY_DATA 真实锚点；双轴图待接入）
// =====================================================================
function r2IndustryTrend(s) {
  var ind = (typeof INDUSTRY_DATA !== 'undefined' && INDUSTRY_DATA[s.symbol]) ? INDUSTRY_DATA[s.symbol] : null;
  if (!ind) return '<div class="note">该个股暂无行业赛道数据（INDUSTRY_DATA 未覆盖）。</div>';

  var phaseCls = ind.phaseCls || 'neutral';
  var anchorsHtml = '';
  if (ind.anchors && ind.anchors.length) {
    anchorsHtml = '<div class="r2-anchor-list">' + ind.anchors.map(function (a) {
      return '<div class="r2-anchor"><span class="r2-anchor-year">' + (a.year || '') + '</span>' +
        '<span class="r2-anchor-text">' + r2esc(a.text) + '</span>' +
        '<span class="r2-anchor-src">来源：' + r2esc(a.src || '公开披露') + '</span></div>';
    }).join('') + '</div>';
  }
  // 双轴景气图（装机量柱 + 价格线）：无时间序列数据 → 待接入框架
  var chartHtml = '<div class="r2-axis-frame">' +
    '<div class="r2-axis-title">行业景气双轴图（装机量柱 + 价格线）</div>' +
    '<div class="r2-axis-pending">📡 待接入真实行业时序数据源（如乘联会月度零售量、光伏组件价格等）。接入后此处渲染真实柱状+折线双轴图。</div>' +
    '</div>';

  return '<div class="r2-phase"><span class="r2-phase-tag r2-phase-' + phaseCls + '">' + r2esc(ind.industry || '') + '</span>' +
    '<span class="r2-phase-stage">' + r2esc(ind.phase || '') + '</span></div>' +
    anchorsHtml + chartHtml +
    '<div class="note">行业阶段与增长锚点来自 INDUSTRY_DATA（真实公开披露，均标注来源年份）；双轴时序图待接入真实数据源，绝不编造百分比。</div>';
}

// =====================================================================
// 模块6：一致预期表（阶段2 — 年报实际真实；前瞻待接入）
// =====================================================================
function r2Consensus(s) {
  var af = s.annual_financials;
  if (!af) return '<div class="note">暂无年报数据，无法生成一致预期表。</div>';
  // 惰性事实包（仅渲染期调用，不裸读全局）；一致预期来自研报聚合，需逐条标来源
  var facts = r2Facts(s);
  var yrs = Object.keys(af).sort();
  var shares = s.total_shares_yi || (s.total_market_cap_yi && s.current_price ? s.total_market_cap_yi / s.current_price : null);

  // 实际年份列：长历史个股（年份多）限展示最近 MAX_ACTUAL_YEARS 年，
  // 避免列过多被父容器挤压导致文字叠加；年数 ≤ 阈值的个股展示全部年份，视觉不变。
  var MAX_ACTUAL_YEARS = 8;
  var shownYears = yrs.slice(Math.max(0, yrs.length - MAX_ACTUAL_YEARS));
  var actualCols = shownYears.map(function (y) {
    var d = af[y];
    var eps = (shares && d.profit != null) ? d.profit / shares : null;
    var prev = af[String(Number(y) - 1)];
    var yoy = (prev && prev.profit) ? (d.profit - prev.profit) / prev.profit * 100 : null;
    return { tag: y + 'A', revenue: d.revenue, profit: d.profit, eps: eps, yoy: yoy, actual: true };
  });
  // 前瞻年份列：接真实逐年一致预期（A股同花顺 / 港股经济通，EPS）；净利 = EPS × 总股本（与实际列同口径）；营收逐年无免费源→待接入
  var symKey = s.symbol || s.id;
  var fwdYears = ['2026E', '2027E', '2028E'];
  var fwdYearMap = { '2026E': '2026', '2027E': '2027', '2028E': '2028' };
  var cf = (typeof CONSENSUS_FORECAST !== 'undefined' && CONSENSUS_FORECAST[symKey]) ? CONSENSUS_FORECAST[symKey] : null;
  var lastActualProfit = actualCols.length ? actualCols[actualCols.length - 1].profit : null;
  var fwdCols = fwdYears.map(function (y) {
    var d = cf && cf[fwdYearMap[y]] ? cf[fwdYearMap[y]] : null;
    if (!d || d.eps == null) return { tag: y, actual: false, hasData: false };
    var profit = (shares && d.eps != null) ? d.eps * shares : null;  // 亿（元/A 或 港元/HK）
    return { tag: y, actual: false, hasData: true, eps: d.eps, profit: profit, inst: d.inst || null };
  });
  // 前瞻 YoY：2026E vs 最新实际年；2027E vs 2026E；2028E vs 2027E
  for (var fi = 0; fi < fwdCols.length; fi++) {
    if (fwdCols[fi].hasData && fwdCols[fi].profit != null) {
      var prev = (fi === 0) ? lastActualProfit : (fwdCols[fi - 1].hasData ? fwdCols[fi - 1].profit : null);
      fwdCols[fi].yoy = (prev != null) ? (fwdCols[fi].profit - prev) / prev * 100 : null;
    }
  }

  var allCols = actualCols.concat(fwdCols);
  // cell：实际列按真实值渲染；前瞻列有数据则渲染（EPS/净利/YoY），营收无免费源走「待接入」
  function cell2(c, field, unit) {
    if (c.actual) {
      var v = c[field];
      if (v == null) return '<td>—</td>';
      return '<td>' + (unit === '%' ? r2pct(v) : r2f2(v)) + (unit === '亿' ? '亿' : '') + '</td>';
    }
    if (c.hasData && c[field] != null) {
      return '<td>' + (unit === '%' ? r2pct(c[field]) : r2f2(c[field])) + (unit === '亿' ? '亿' : '') + '</td>';
    }
    return '<td class="r2-td-pending">待接入</td>';
  }
  var headCells = allCols.map(function (c) {
    var cls = c.actual ? 'r2-th-actual' : (c.hasData ? 'r2-th-forecast' : 'r2-th-pending');
    var sub = (c.hasData && c.inst != null) ? '<div class="r2-th-sub">' + c.inst + '家</div>' : '';
    return '<th class="' + cls + '">' + c.tag + sub + '</th>';
  }).join('');
  var revRow = '<tr><td class="r2-row-h">营收(亿)</td>' + allCols.map(function (c) {
    return cell2(c, 'revenue', '亿');
  }).join('') + '</tr>';
  var profRow = '<tr><td class="r2-row-h">净利(亿)</td>' + allCols.map(function (c) {
    return cell2(c, 'profit', '亿');
  }).join('') + '</tr>';
  var epsRow = '<tr><td class="r2-row-h">EPS</td>' + allCols.map(function (c) {
    return cell2(c, 'eps');
  }).join('') + '</tr>';
  var yoyRow = '<tr><td class="r2-row-h">净利YoY</td>' + allCols.map(function (c) {
    return cell2(c, 'yoy', '%');
  }).join('') + '</tr>';

  // 一致预期摘要：从 hxFacts 研报源探测真实一致预期字段（目标价 / 空间 / 评级），逐条标来源；
  // 逐年营收/净利/EPS 预测不在当前数据集中，保留「待接入」（绝不编造）。
  var consHtml = '';
  if (facts && facts.consensus) {
    var c0 = facts.consensus;
    var repN = (facts.reports && facts.reports.length) ? facts.reports.length : 0;
    var cConf = (c0.targetPrice && c0.targetPrice.confidence) ? c0.targetPrice.confidence : 'medium';
    var cSrc = r2Src('research_report', '研报一致预期（聚合 ' + repN + ' 份机构研报）', c0.lastUpdated || null, null, cConf);
    var tp = (c0.targetPrice && c0.targetPrice.value != null)
      ? '<span class="r2-consensus-kv"><b>一致目标价</b>' + s.currency + r2f2(c0.targetPrice.value) + '</span>'
      : '';
    var up = (c0.upside && c0.upside.value != null)
      ? '<span class="r2-consensus-kv"><b>预期空间</b>' + r2pct(c0.upside.value * 100) + '</span>'
      : '';
    var rating = (c0.ratingDist && c0.ratingDist.length)
      ? '<span class="r2-consensus-kv"><b>评级分布</b>' + c0.ratingDist.map(function (r) { return r.label + ' ' + r.weight + '%'; }).join(' / ') + '</span>'
      : '<span class="r2-consensus-kv"><b>评级分布</b>暂无</span>';
    var updated = c0.lastUpdated ? ('，截至 ' + c0.lastUpdated) : '';
    consHtml = '<div class="r2-consensus-summary">' +
      '<div class="r2-consensus-h">一致预期摘要（真实研报聚合）</div>' +
      '<div class="r2-consensus-kvs">' + tp + up + rating + '</div>' +
      '<div class="note">目标价 / 预期空间来自研报一致预期聚合（' + repN + ' 份机构研报' + updated + '）。前瞻逐年 EPS 已接入真实一致预期（A股同花顺 / 港股经济通，截至 ' + (typeof CONSENSUS_FORECAST_ASOF !== 'undefined' ? CONSENSUS_FORECAST_ASOF : '') + '），净利=一致预期EPS×总股本推算；营收逐年无免费源，保留「待接入」。</div>' +
      r2Prov([cSrc]) +
      '</div>';
  }

  return '<div class="r2-table-wrap"><table class="r2-table"><thead><tr><th>指标</th>' + headCells + '</tr></thead>' +
    '<tbody>' + revRow + profRow + epsRow + yoyRow + '</tbody></table></div>' +
    '<div class="note">实际列（A）来自年报真实营收/净利，EPS=净利/总股本，YoY 为同比。前瞻列（E）的 EPS 为真实逐年一致预期（A股同花顺 / 港股经济通，截至 ' + (typeof CONSENSUS_FORECAST_ASOF !== 'undefined' ? CONSENSUS_FORECAST_ASOF : '') + '），净利=一致预期EPS×总股本（推算，与实际列同口径）；<b>营收逐年无免费源，保留「待接入」</b>。一致预期含分析师乐观偏差，仅供参考，不构成投资建议。</div>' +
    consHtml;
}

// =====================================================================
// 模块7：财报体检 BEAT/MISS（#134/#136 — 年报五类提要 + 季报三大报表 + 双基准）
// 分析逻辑在 js/report_analysis.js（ReportAnalysis）；本段只负责组装 HTML。
// 年报：BEAT/MISS 双基准徽章 + 业务发展/行业情况/战略规划/公司治理/资金流向 五类原文提要（原文入口统一归集至底部「财报原文」）。
// 季报：近 4 季 利润表/现金流量表/资产负债表 关键指标（原文入口统一归集至底部「财报原文」）。
// 铁律：所有数字来自系统真实数据；抽不到/缺数据走 hxRenderGap（r2Gap）诚实留空，绝不编造。
// =====================================================================

// 五类提要顺序与中文标签（与 gen_report_narrative.py SECTION_DEFS 一致）
var RA_SECTION_ORDER = ['bizDev', 'industry', 'strategy', 'governance', 'capital'];
var RA_SECTION_LABELS = {
  bizDev: '业务发展', industry: '行业情况', strategy: '战略规划',
  governance: '公司治理', capital: '资金流向'
};

// 单枚 BEAT/MISS 基准徽章
function raVerdictBadge(label, actual, bench, verdict, sub) {
  var vcls = verdict === 'beat' ? 'ec-bm-beat' : verdict === 'miss' ? 'ec-bm-miss'
    : verdict === 'inline' ? 'ec-bm-mid' : 'ec-bm-na';
  var vtxt = verdict === 'beat' ? '超预期' : verdict === 'miss' ? '不及预期'
    : verdict === 'inline' ? '基本持平' : '基准缺失';
  var fmt = function (v) {
    if (v == null) return '—';
    return (v >= 0 ? '+' : '') + v.toFixed(1) + '%';
  };
  return '<div class="ec-bm-card">' +
    '<div class="ec-bm-k">' + r2esc(label) + '</div>' +
    '<div class="ec-bm-v ' + (actual != null && actual >= 0 ? 'up' : 'down') + '">' + fmt(actual) + '</div>' +
    '<div class="ec-bm-bench">基准 ' + fmt(bench) + '</div>' +
    '<div class="ec-bm-verdict ' + vcls + '">' + vtxt + '</div>' +
    (sub ? '<div class="ec-bm-sub">' + r2esc(sub) + '</div>' : '') +
    '</div>';
}

// 年报五类关键提要（纯原文摘录）
function raRenderNarrative(sym) {
  var nar = (typeof ReportAnalysis !== 'undefined') ? ReportAnalysis.narrative(sym) : null;
  if (!nar) return r2Gap('REPORT_NARRATIVE', '该股票年报原文尚未归档，五类提要暂不可生成');
  if (nar.status === 'no_filing') return r2Gap('年报归档', '未检索到该股票年报归档记录');
  if (nar.status === 'no_text') {
    var g = (typeof REPORT_NARRATIVE !== 'undefined' && REPORT_NARRATIVE.gaps)
      ? REPORT_NARRATIVE.gaps[sym] : '';
    return r2Gap('年报正文', g || '年报已归档但正文不可用（PDF 扫描件 / 乱码 / 解析失败）');
  }
  var parts = [];
  var meta = '';
  if (nar.title) meta += '《' + r2esc(nar.title) + '》';
  if (nar.annDate) meta += '（披露 ' + r2esc(nar.annDate) + '）';
  if (meta) parts.push('<div class="ec-nar-meta">' + meta +
    (nar.source ? ' · 来源：' + r2esc(nar.source) : '') + '</div>');

  RA_SECTION_ORDER.forEach(function (key) {
    var sec = nar.sections ? nar.sections[key] : null;
    var label = RA_SECTION_LABELS[key] || key;
    var body;
    if (!sec || sec.status !== 'ok' || !sec.points || !sec.points.length) {
      var why = sec ? sec.status : 'not_found';
      body = r2Gap(key, '年报该章节未定位或未归档（' + r2esc(why) + '）');
    } else {
      body = (sec.heading ? '<div class="ec-pts-src">原文章节：' + r2esc(sec.heading) + '</div>' : '') +
        '<ul class="ec-pts">' + sec.points.map(function (p) {
          return '<li>' + r2esc(p.text) + '</li>';
        }).join('') + '</ul>';
    }
    parts.push('<div class="ec-nc"><div class="ec-nc-h">' + r2esc(label) + '</div>' + body + '</div>');
  });
  return parts.join('');
}

// 近 4 季关键提要（横向对比，派生自三大报表真实数据；缺口诚实留空）
// 与年报「五类关键提要」呼应：年报是原文摘录，季报是数值轨迹扫描，二者形态不同但都提供「一眼看懂」的速读层。
function raRenderQuarterlySummary(sym) {
  var qs = (typeof ReportAnalysis !== 'undefined') ? ReportAnalysis.quarterly(sym, 4) : [];
  if (!qs.length) return r2Gap('QUARTERLY_FINANCIALS', '该股票季报三大报表数据暂缺');

  function qv(getter) { return qs.map(getter); }
  var rev = qv(function (q) { return q.revenue_yi; });
  var revYoy = qv(function (g) { return g.yoy_revenue; });
  var np = qv(function (q) { return q.net_profit_yi; });
  var npYoy = qv(function (g) { return g.yoy_profit; });
  var ocf = qv(function (q) { return q.net_cash_flow_operate_yi; });
  var fcf = qv(function (q) { return q.free_cash_flow_yi; });
  var alr = qv(function (q) { return q.asset_liab_ratio; });

  function sum(a) { var s = 0, c = 0; a.forEach(function (v) { if (v != null) { s += v; c++; } }); return c ? s : null; }
  function chip(p, t, cls) { return '<span class="ec-qchip ' + (cls || '') + '">' + r2esc(p) + ' ' + t + '</span>'; }
  function yoyChips(arr) {
    return arr.map(function (y, i) {
      var p = qs[i] ? (qs[i].label || qs[i].period || '') : '';
      return chip(p, y == null ? '—' : (y >= 0 ? '+' : '') + y.toFixed(1) + '%', y == null ? 'na' : (y >= 0 ? 'up' : 'down'));
    });
  }
  function valChips(arr) {
    return arr.map(function (v, i) {
      var p = qs[i] ? (qs[i].label || qs[i].period || '') : '';
      return chip(p, v == null ? '—' : v.toFixed(0), v == null ? 'na' : (v >= 0 ? 'up' : 'down'));
    });
  }
  function metricCard(title, latest, latestYoy, chips, cum, cumLabel) {
    return '<div class="ec-qmetric">' +
      '<div class="ec-qm-h">' + r2esc(title) + '</div>' +
      '<div class="ec-qm-val">' + (latest == null ? '—' : latest.toFixed(1)) + '<span class="ec-qm-unit">亿</span></div>' +
      (latestYoy != null ? '<div class="ec-qm-yoy ' + (latestYoy >= 0 ? 'up' : 'down') + '">单季同比 ' + (latestYoy >= 0 ? '+' : '') + latestYoy.toFixed(1) + '%</div>' : '') +
      '<div class="ec-qm-traj">' + chips.join('') + '</div>' +
      (cum != null ? '<div class="ec-qm-cum">' + r2esc(cumLabel || '近4季合计') + ' ' + cum.toFixed(1) + ' 亿</div>' : '') +
      '</div>';
  }

  var cards = [
    metricCard('单季营收', rev[0], revYoy[0], yoyChips(revYoy), sum(rev), '近4季合计'),
    metricCard('单季归母净利', np[0], npYoy[0], yoyChips(npYoy), sum(np), '近4季合计'),
    metricCard('经营现金流净额', ocf[0], null, valChips(ocf), sum(ocf), '近4季合计'),
    metricCard('自由现金流净额', fcf[0], null, valChips(fcf), sum(fcf), '近4季合计')
  ];

  var alrLatest = null;
  for (var i = 0; i < alr.length; i++) { if (alr[i] != null) { alrLatest = alr[i]; break; } }
  var alrCard = '<div class="ec-qmetric">' +
    '<div class="ec-qm-h">资产负债率</div>' +
    (alrLatest != null
      ? '<div class="ec-qm-val">' + alrLatest.toFixed(1) + '<span class="ec-qm-unit">%</span></div><div class="ec-qm-cum">单季资产负债表时点值</div>'
      : '<div class="ec-qm-val">未接入</div><div class="ec-qm-note">单季负债率暂未抓取（时点值，季报口径缺源）</div>') +
    '</div>';

  var readLine = '单季营收同比 ' + (revYoy[0] == null ? '—' : (revYoy[0] >= 0 ? '+' : '') + revYoy[0].toFixed(1) + '%') +
    '；单季归母净利同比 ' + (npYoy[0] == null ? '—' : (npYoy[0] >= 0 ? '+' : '') + npYoy[0].toFixed(1) + '%') +
    '；自由现金流近4季合计 ' + (sum(fcf) == null ? '—' : (sum(fcf) >= 0 ? '+' : '') + sum(fcf).toFixed(0) + ' 亿') + '。';

  var ffCard = raFundFlowCard(sym);
  return '<div class="ec-qsum">' + cards.join('') + alrCard + ffCard + '</div>' +
    '<div class="ec-qread">速读：' + r2esc(readLine) + '</div>';
}

// 主力资金流向卡（市场数据；免费源不可达时诚实留空，绝不编造）
function raFundFlowCard(sym) {
  var ff = (typeof FUND_FLOW !== 'undefined' && FUND_FLOW && FUND_FLOW.bySymbol)
    ? FUND_FLOW.bySymbol[sym] : null;
  if (!ff || !ff.quarters || !ff.quarters.length) {
    return '<div class="ec-qmetric"><div class="ec-qm-h">主力资金流向</div>' +
      '<div class="ec-qm-val">—</div>' +
      '<div class="ec-qm-note">免费源(akshare 个股资金流)当前环境不可达 / 港股无个股函数，诚实留空</div></div>';
  }
  function chip(p, v) {
    return '<span class="ec-qchip ' + (v == null ? 'na' : (v >= 0 ? 'up' : 'down')) + '">' +
      r2esc(p) + ' ' + (v == null ? '—' : (v >= 0 ? '+' : '') + v.toFixed(0)) + '</span>';
  }
  var qs = ff.quarters;
  var chips = qs.map(function (q) { return chip(q.label || q.period || '', q.net_yi); });
  var latest = qs[0] ? qs[0].net_yi : null;
  return '<div class="ec-qmetric"><div class="ec-qm-h">主力资金流向(近4季净流入)</div>' +
    '<div class="ec-qm-val">' + (latest == null ? '—' : (latest >= 0 ? '+' : '') + latest.toFixed(0)) +
    '<span class="ec-qm-unit">亿</span></div>' +
    '<div class="ec-qm-traj">' + chips.join('') + '</div>' +
    '<div class="ec-qm-note">数据源：' + r2esc(ff.source || 'akshare 个股资金流') +
    (ff.asOf ? ' · ' + r2esc(ff.asOf) : '') + '</div></div>';
}

// 近 4 季三大报表关键指标表
function raRenderQuarterly(sym) {
  var qs = (typeof ReportAnalysis !== 'undefined') ? ReportAnalysis.quarterly(sym, 4) : [];
  if (!qs.length) return r2Gap('QUARTERLY_FINANCIALS', '该股票季报三大报表数据暂缺');
  var head = '<tr><th>报告期</th><th>营收(亿)</th><th>归母净利(亿)</th>' +
    '<th>经营现金流</th><th>投资现金流</th><th>筹资现金流</th><th>自由现金流</th><th>资产负债率</th></tr>';
  var rows = qs.map(function (q) {
    function cell(v, yoy) {
      var t = (v == null) ? '—' : (v >= 0 ? '+' : '') + v.toFixed(1);
      var y = (yoy == null) ? '' :
        '<span class="ec-yoy ' + (yoy >= 0 ? 'up' : 'down') + '">' + (yoy >= 0 ? '+' : '') + yoy.toFixed(1) + '%</span>';
      return '<td>' + t + (y ? ' ' + y : '') + '</td>';
    }
    return '<tr>' +
      '<td class="ec-q-period">' + r2esc(q.label || q.period || '') + '</td>' +
      cell(q.revenue_yi, q.yoy_revenue) +
      cell(q.net_profit_yi, q.yoy_profit) +
      cell(q.net_cash_flow_operate_yi) +
      cell(q.net_cash_flow_invest_yi) +
      cell(q.net_cash_flow_finance_yi) +
      cell(q.free_cash_flow_yi) +
      '<td>' + (q.asset_liab_ratio == null ? '—' : q.asset_liab_ratio.toFixed(1) + '%') + '</td>' +
      '</tr>';
  }).join('');
  return '<div class="ec-qtable-wrap"><table class="ec-qtable"><thead>' + head + '</thead><tbody>' + rows +
    '</tbody></table>' +
    '<div class="note">季报三大报表关键指标来自 QUARTERLY_FINANCIALS（数值来源：新浪单季利润表（营收/净利）+ akshare 东财现金流量表（现金流/FCF）；原始定期报告归集于底部「财报原文 · 巨潮/港交所法定披露」）。' +
    '经营 / 投资 / 筹资现金流与自由现金流单位：亿元；资产负债率取自单季资产负债表。营收 / 净利同比为单季 vs 去年同期。' +
    '诚实降级：资产负债率(A股) 已按报告期回填（同花顺合并报表 负债合计÷资产合计，来源 akshare stock_financial_debt_ths，时点快照）；<b>港股暂无可靠免费按季源，保持「—」</b>；<b>港股部分报告期</b>的现金流 / 自由现金流无源亦显示「—」；以上均不编造占位。</div></div>';
}

// 原文入口（披露页 / 定期报告归档直链）已统一归集至基本面底部「财报原文」（fundFilingsBox），
// 财报体检卡不再重复注入，避免堆叠拥挤。

function r2EarningsCheck(s) {
  // 整体包 try/catch：任何子模块异常都降级为诚实占位，绝不让整卡消失
  // （标题由 rsRenderSubset 统一加，本函数只返回 body + note，避免双重 section-title）。
  try {
    var sym = s.symbol;
    var ra = (typeof ReportAnalysis !== 'undefined') ? ReportAnalysis : null;
    var bm = { hasData: false };
    try { if (ra) bm = ra.beatMiss(s) || { hasData: false }; } catch (e) { bm = { hasData: false }; }
    // BEAT/MISS 双基准徽章（需六关财务；缺 sixgate 时仅展示年报原文提要）
    var badges = '';
    var baseLabel;
    if (bm.hasData) {
      if (bm.consensus) {
        badges += raVerdictBadge('净利 vs 一致预期', bm.actualProf, bm.consensus.value, bm.consensus.verdict,
          '一致预期 ' + (bm.consensus.source || '') + (bm.consensus.asOf ? ' · ' + bm.consensus.asOf : ''));
      } else {
        badges += raVerdictBadge('净利 vs 一致预期', bm.actualProf, null, 'na', '一致预期暂无');
      }
      if (bm.profitMedian) {
        badges += raVerdictBadge('净利 vs 全样本中位', bm.actualProf, bm.profitMedian.value, bm.profitMedian.verdict,
          '样本 n=' + bm.profitMedian.n);
      }
      if (bm.revenueMedian) {
        badges += raVerdictBadge('营收 vs 全样本中位', bm.actualRev, bm.revenueMedian.value, bm.revenueMedian.verdict,
          '样本 n=' + bm.revenueMedian.n);
      }
      baseLabel = bm.baseYear ? ('数据基准期：' + bm.baseYear + ' 年报') : '数据基准期：最新年报';
    } else {
      baseLabel = 'BEAT/MISS 需六关财务（本股暂缺），以下仅展示年报原文提要 + 季报三大报表';
    }

    var annualHtml =
      (bm.hasData ? '<div class="ec-bm">' + badges + '</div>' : '') +
      '<div class="ec-base">' + baseLabel + '</div>' +
      '<div class="ec-sec-title">年报五类关键提要（原文摘录）</div>' +
      raRenderNarrative(sym);

    var quarterHtml =
      '<div class="ec-sec-title">近 4 季关键提要（横向对比）</div>' +
      raRenderQuarterlySummary(sym) +
      '<div class="ec-sec-title">近 4 季三大报表关键指标（明细）</div>' +
      raRenderQuarterly(sym);

    var body =
      '<div class="ec-tabs">' +
        '<button type="button" class="ec-tab ec-tab-active" data-ec="annual" onclick="r2EcTab(\'annual\')">年报</button>' +
        '<button type="button" class="ec-tab" data-ec="quarter" onclick="r2EcTab(\'quarter\')">季报(近4)</button>' +
      '</div>' +
      '<div id="ecAnnual" class="ec-pane ec-pane-active">' + annualHtml + '</div>' +
      '<div id="ecQuarterly" class="ec-pane">' + quarterHtml + '</div>';

    var note = '「超预期/不及预期」为<b>双基准</b>判定（阈值 ±2pct）：① 实际净利增速 vs 分析师一致预期' +
      '（ANALYST_FORECASTS，真实研报聚合）；② 实际净利 / 营收增速 vs 全样本中位数（allStocks 六关）。' +
      '年报五类提要为年报原文逐句摘录（不改写），抽不到的章节诚实留空；季报三大报表来自 QUARTERLY_FINANCIALS。' +
      '仅供横向比较，不构成买卖建议。';
    // 返回 body + note（标题由 rsRenderSubset 统一加），避免双重 section-title；
    // 数据源缺失均走 r2Gap 诚实占位，整卡永远可见。
    return body + '<div class="note">' + note + '</div>';
  } catch (e) {
    // 兜底：即便内部任意子渲染异常，也返回可见占位而非抛错令 rsRenderSubset 降级为「模块渲染失败」无标题。
    return '<div class="note">财报体检模块渲染发生异常，已降级展示：' + r2esc(e && e.message ? e.message : String(e)) + '</div>';
  }
}

// 年报 / 季报 分段切换（全局，供 onclick 调用）
function r2EcTab(which) {
  var tabs = document.querySelectorAll('.ec-tab');
  for (var i = 0; i < tabs.length; i++) {
    tabs[i].classList.toggle('ec-tab-active', tabs[i].getAttribute('data-ec') === which);
  }
  var a = document.getElementById('ecAnnual'), q = document.getElementById('ecQuarterly');
  if (a) a.classList.toggle('ec-pane-active', which === 'annual');
  if (q) q.classList.toggle('ec-pane-active', which === 'quarter');
}

// =====================================================================
// 模块8：资金面（阶段2 — 诚实待接入框架；若 s.fund_flow 已接入真实数据则渲染真实图）
// ---------------------------------------------------------------------
// 数据接入契约（供数据连接器填充，单位：净流入 亿元；正=净流入/红，负=净流出/绿）：
//   s.fund_flow = {
//     intraday: [ {t:'09:30', main_net:-1.2, ultra_net:-0.8}, ... ],  // 全天分时，单位 亿元
//     daily:    [ {d:'07-18', main_net:3.5, ultra_net:2.1}, ... ],     // 近 N 日，单位 亿元
//     breakdown:{ ultra:-0.8, big:1.0, mid:0.3, small:-0.5 }           // 当日分单净流入，亿元
//   }
function r2ffNum(v) { return (v == null || isNaN(v)) ? null : Number(v); }

// 分时：主力/超大单净流入 折线 + 零轴填充面积（无数据时为待接入骨架）
function r2ffIntradaySVG(rows) {
  var W = 340, H = 150, pl = 36, pr = 8, pt = 12, pb = 22, x0 = pl, x1 = W - pr, y0 = pt, y1 = H - pb, ymid = (y0 + y1) / 2;
  var f = '<svg viewBox="0 0 ' + W + ' ' + H + '" class="r2-ff-svg" preserveAspectRatio="xMidYMid meet">';
  f += '<line x1="' + x0 + '" y1="' + y0 + '" x2="' + x1 + '" y2="' + y0 + '" class="r2-ff-grid"/>';
  f += '<line x1="' + x0 + '" y1="' + ymid + '" x2="' + x1 + '" y2="' + ymid + '" class="r2-ff-zero"/>';
  f += '<line x1="' + x0 + '" y1="' + y1 + '" x2="' + x1 + '" y2="' + y1 + '" class="r2-ff-grid"/>';
  f += '<text x="' + (x0 - 4) + '" y="' + (y0 + 4) + '" class="r2-ff-yl">+亿</text>';
  f += '<text x="' + (x0 - 4) + '" y="' + (ymid + 4) + '" class="r2-ff-yl">0</text>';
  f += '<text x="' + (x0 - 4) + '" y="' + (y1 + 4) + '" class="r2-ff-yl">-亿</text>';
  if (rows && rows.length >= 2) {
    var clean = rows.map(function (r) { return [r2ffNum(r.main_net), r2ffNum(r.ultra_net)]; })
      .reduce(function (a, b) { return a.concat(b); }, [])
      .map(function (v) { return v == null ? 0 : v; });
    var span = Math.max(0.0001, Math.max.apply(null, clean.map(Math.abs)));
    function Y(v) { return ymid - (v / span) * ((y1 - y0) / 2); }
    function X(i) { return x0 + (x1 - x0) * (i / (rows.length - 1)); }
    var pMain = rows.map(function (r, i) { return X(i) + ',' + Y(r2ffNum(r.main_net)); }).join(' ');
    var pUltra = rows.map(function (r, i) { return X(i) + ',' + Y(r2ffNum(r.ultra_net)); }).join(' ');
    f += '<polygon points="' + x0 + ',' + ymid + ' ' + pMain + ' ' + x1 + ',' + ymid + '" class="r2-ff-area"/>';
    f += '<polyline points="' + pMain + '" class="r2-ff-line r2-ff-main" data-tip="' + tipAttr('主力净流入 (分时)') + '"/>';
    f += '<polyline points="' + pUltra + '" class="r2-ff-line r2-ff-ultra" data-tip="' + tipAttr('超大单净流入 (分时)') + '"/>';
    [0, Math.floor(rows.length / 2), rows.length - 1].forEach(function (i) {
      f += '<text x="' + X(i) + '" y="' + (y1 + 14) + '" class="r2-ff-xl">' + r2esc(rows[i].t || '') + '</text>';
    });
  } else {
    f += '<text x="' + ((x0 + x1) / 2) + '" y="' + ymid + '" class="r2-ff-wm">📡 待接入真实主力/超大单净流入分时数据</text>';
  }
  return f + '</svg>';
}

// 日间：主力/超大单净流入 分组柱（涨红跌绿；无数据时为待接入骨架）
function r2ffDailySVG(rows) {
  var W = 340, H = 150, pl = 36, pr = 8, pt = 12, pb = 22, x0 = pl, x1 = W - pr, y0 = pt, y1 = H - pb, ymid = (y0 + y1) / 2;
  var f = '<svg viewBox="0 0 ' + W + ' ' + H + '" class="r2-ff-svg" preserveAspectRatio="xMidYMid meet">';
  f += '<line x1="' + x0 + '" y1="' + y0 + '" x2="' + x1 + '" y2="' + y0 + '" class="r2-ff-grid"/>';
  f += '<line x1="' + x0 + '" y1="' + ymid + '" x2="' + x1 + '" y2="' + ymid + '" class="r2-ff-zero"/>';
  f += '<line x1="' + x0 + '" y1="' + y1 + '" x2="' + x1 + '" y2="' + y1 + '" class="r2-ff-grid"/>';
  f += '<text x="' + (x0 - 4) + '" y="' + (y0 + 4) + '" class="r2-ff-yl">+亿</text>';
  f += '<text x="' + (x0 - 4) + '" y="' + (ymid + 4) + '" class="r2-ff-yl">0</text>';
  f += '<text x="' + (x0 - 4) + '" y="' + (y1 + 4) + '" class="r2-ff-yl">-亿</text>';
  if (rows && rows.length >= 1) {
    var clean = rows.map(function (r) { return [r2ffNum(r.main_net), r2ffNum(r.ultra_net)]; })
      .reduce(function (a, b) { return a.concat(b); }, [])
      .map(function (v) { return v == null ? 0 : v; });
    var span = Math.max(0.0001, Math.max.apply(null, clean.map(Math.abs)));
    function Y(v) { return v >= 0 ? ymid - (v / span) * ((y1 - y0) / 2) : ymid + (Math.abs(v) / span) * ((y1 - y0) / 2); }
    var n = rows.length, gw = (x1 - x0) / n, bw = Math.min(9, gw * 0.30);
    rows.forEach(function (r, i) {
      var cx = x0 + gw * (i + 0.5);
      [['main_net', 'r2-ff-bar-main'], ['ultra_net', 'r2-ff-bar-ultra']].forEach(function (pair, k) {
        var v = r2ffNum(r[pair[0]]);
        if (v == null) return;
        var y = Y(v), h = Math.abs(y - ymid), bx = cx + (k === 0 ? -bw - 1 : 1);
        var lbl = pair[0] === 'main_net' ? '主力净流入' : '超大单净流入';
        f += '<rect x="' + bx + '" y="' + Math.min(y, ymid) + '" width="' + bw + '" height="' + h + '" class="' + pair[1] + (v >= 0 ? ' r2-ff-pos' : ' r2-ff-neg') + '" data-tip="' + tipAttr((r.d || '') + ' ' + lbl + ' ' + r2f2(v) + ' 亿') + '"/>';
      });
      f += '<text x="' + cx + '" y="' + (y1 + 14) + '" class="r2-ff-xl">' + r2esc(r.d || '') + '</text>';
    });
  } else {
    f += '<text x="' + ((x0 + x1) / 2) + '" y="' + ymid + '" class="r2-ff-wm">📡 待接入真实主力/超大单净流入日间数据</text>';
  }
  return f + '</svg>';
}

// 分单净流入拆解：超大单/大单/中单/小单 双向发散条（正红负绿；无数据时为待接入）
function r2ffBreakdown(bd) {
  if (!bd) return '<div class="r2-ff-bd-pending">📡 待接入真实分单净流入数据（超大单 / 大单 / 中单 / 小单）</div>';
  var rows = [['超大单', 'ultra'], ['大单', 'big'], ['中单', 'mid'], ['小单', 'small']];
  var vals = rows.map(function (r) { return r2ffNum(bd[r[1]]); });
  var span = Math.max(0.0001, Math.max.apply(null, vals.map(function (v) { return v == null ? 0 : Math.abs(v); })));
  return rows.map(function (r, i) {
    var v = vals[i] == null ? 0 : vals[i];
    var pct = Math.abs(v) / span * 100;
    var side = v >= 0 ? 'r2-ff-pos' : 'r2-ff-neg';
    return '<div class="r2-ff-bd-row">' +
      '<span class="r2-ff-bd-label">' + r[0] + '</span>' +
      '<div class="r2-ff-bd-track"><div class="r2-ff-bd-center"></div>' +
      '<div class="r2-ff-bd-fill ' + side + '" style="width:' + pct.toFixed(1) + '%"></div></div>' +
      '<span class="r2-ff-bd-val">' + r2f2(v) + ' 亿</span>' +
      '</div>';
  }).join('');
}

function r2FundFlow(s) {
  var ff = s && s.fund_flow;
  var intraday = ff && ff.intraday, daily = ff && ff.daily, bd = ff && ff.breakdown;
  var hasData = !!(intraday && intraday.length) || !!(daily && daily.length) || !!bd;
  var mainHtml =
    '<div class="r2-ff-wrap">' +
      '<div class="r2-ff-col">' +
        '<div class="r2-ff-h">主力 / 超大单净流入 · 分时</div>' +
        r2ffIntradaySVG(intraday) +
        '<div class="r2-ff-legend"><span class="r2-ff-lg r2-ff-lg-main">主力净流入</span><span class="r2-ff-lg r2-ff-lg-ultra">超大单净流入</span></div>' +
      '</div>' +
      '<div class="r2-ff-col">' +
        '<div class="r2-ff-h">主力 / 超大单净流入 · 日间（近 ' + (daily ? daily.length : 'N') + ' 日）</div>' +
        r2ffDailySVG(daily) +
        '<div class="r2-ff-legend"><span class="r2-ff-lg r2-ff-lg-main">主力净流入</span><span class="r2-ff-lg r2-ff-lg-ultra">超大单净流入</span></div>' +
      '</div>' +
    '</div>' +
    '<div class="r2-ff-breakdown-box">' +
      '<div class="r2-ff-h">分单净流入拆解（当日）</div>' +
      '<div class="r2-ff-bd">' + r2ffBreakdown(bd) + '</div>' +
    '</div>' +
    '<div class="r2-ff-contract"><b>数据接入契约</b>（供数据连接器填充，单位：净流入 亿元；正=净流入/红，负=净流出/绿）：' +
    '<code>s.fund_flow = {\n  intraday: [{t, main_net, ultra_net}],\n  daily:    [{d, main_net, ultra_net}],\n  breakdown:{ ultra, big, mid, small }\n}</code>' +
    '接入真实数据后，上述三图将自动渲染真实曲线 / 柱 / 条，<b>无需改动渲染逻辑</b>。</div>';
  var sideCards =
    '<div class="r2-pending-grid" style="margin-top:10px">' +
      '<div class="r2-pending-card"><div class="r2-pc-h">北向资金持仓</div><div class="r2-pc-body">📡 待接入（陆股通/港股通：持股数、持股占比、近 N 日增减）</div></div>' +
      '<div class="r2-pending-card"><div class="r2-pc-h">机构持仓</div><div class="r2-pc-body">📡 待接入（基金/社保/QFII 持仓市值与季度变动）</div></div>' +
    '</div>';
  var note = '<div class="note">资金面为主力/超大单净流入等 <b>Level-2 资金流数据</b>，当前系统<b>无真实数据源</b>。' +
    (hasData ? '已检测到 s.fund_flow 真实数据，已渲染真实图。' : '上方为结构化视觉框架与坐标骨架，<b>未展示任何编造数字</b>；接入真实数据契约后即自动点亮。') +
    '绝不伪造占位数据。</div>';
  return mainHtml + sideCards + note;
}

// [已移除] r2Sellside（卖方观点汇总）：无真实卖方数据源，2026-08-04 按用户决定删除。

// 模块子集分发：把研究融合模块按维度归位到各 Tab（去重，每模块仅一份）
// 基本面：商业模式 / 财报体检 / 同业对比 / 一致预期 / 行业赛道&景气
var FUND_MODULES = {
  bizModelBox: r2BizModel,
  earningsCheckBox: r2EarningsCheck,
  peerCompareBox: r2PeerCompare,
  consensusBox: r2Consensus,
  industryTrendBox: r2IndustryTrend
};
// 技术面：KPI快照 / 月线 / 5年PE走势+平均（行业赛道&景气已归位基本面；资金面/主力北向已删除）
var TECH_MODULES = {
  kpiStripBox: r2KpiStrip,
  monthlyMiniBox: r2MonthlyMini,
  techPeBox: r2TechPE
};
// 5 年 PE 走势图模块：直接复用 pe_history.js 的 renderTechPE5y 输出完整 HTML
function r2TechPE(s) {
  if (typeof renderTechPE5y !== 'function') {
    return '<div class="placeholder-empty">5年PE走势图模块未加载（pe_history.js 缺失 renderTechPE5y）</div>';
  }
  try { return renderTechPE5y(s); }
  catch (e) { return '<div class="note">5年PE走势渲染失败：' + r2esc(e.message) + '</div>'; }
}
function rsRenderSubset(s, map) {
  if (!s || !map) return;
  for (var id in map) {
    if (!map.hasOwnProperty(id)) continue;
    var el = document.getElementById(id);
    if (el) {
      try { el.innerHTML = r2section(SECTION_TITLES[id] || id, map[id](s)); }
      catch (e) { el.innerHTML = '<div class="note">模块渲染失败：' + r2esc(e.message) + '</div>'; }
    }
  }
}

// 各容器标题（与 detail.js 中 section-box 对应）
var SECTION_TITLES = {
  kpiStripBox: 'KPI 快照',
  monthlyMiniBox: '股价月线涨跌（近 30 月）',
  techPeBox: '5 年 PE 走势 + 平均 PE',
  peerCompareBox: '同业对比（样本分位）',
  bizModelBox: '商业模式 & 护城河',
  industryTrendBox: '行业赛道 & 景气',
  consensusBox: '盈利一致预期',
  earningsCheckBox: '财报体检（BEAT / MISS）'
};
