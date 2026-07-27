// ============= 基本面面板 (panels_fund.js) =============
// 从 panels.js 拆出：基本面/财务/六关/分红/行业卡。依赖 panels.js 共享层。
// 加载顺序：panels.js 之后、app.js 之前。本文件在加载时自注册 'fund' Tab。

function renderFundamentalPanel(s) {
  const el = document.getElementById('tab-fund');
  if (!el) return;
  const cur = s.currency || '¥';
  const isHK = isHKStock(s);
  const six = calcSixGate(s);   // 复用，不重算
  const fass = computeFundScore(s);

  const valuationHTML = renderValuationCard(s, cur, isHK);
  const forwardPEHTML = renderForwardPECard(s, cur, isHK);
  const financialsHTML = six.noData
    ? '<div class="panel-card"><div class="panel-card-title">财报质量（六关）</div>' +
      '<div class="placeholder-empty">六关财务数据缺失（港股 / 未拉取），财报质量卡暂不可渲染</div></div>'
    : renderSixgateQualityCard(six, cur);
  const linkageHTML = renderLinkageCard(s, six, cur);
  const dividendHTML = renderDividendCard(s, cur, isHK);

  el.innerHTML =
    renderSectionNav('fundNav', FUND_NAV_ITEMS) +
    '<div class="section-title">基本面</div>' +
    renderAssessmentGauge(fass.score, fass.label, fass.detail, '基本面评估') +
    // ① 公司概况与估值
    '<div class="fund-seg" id="fundOverview">' +
      '<div class="fund-seg-h"><span class="fund-seg-n">①</span>公司概况与估值</div>' +
      renderFundOverviewCard(s) +
      valuationHTML +
      '<div class="panel-card" id="fundForwardPE"><div class="panel-card-title">预期市盈率 · 倒推</div>' + forwardPEHTML + '</div>' +
      dividendHTML +
      linkageHTML +
    '</div>' +
    // ② 近四季营收 / 净利润 / 毛利率（年度 3 年趋势 + 近四季单季）
    '<div class="fund-seg" id="fundTrend">' +
      '<div class="fund-seg-h"><span class="fund-seg-n">②</span>近四季营收 / 净利润 / 毛利率</div>' +
      renderFinancialTrendCard(s, cur, isHK) +
      renderQuarterlyCard(s) +
    '</div>' +
    // ③ 关键财务指标（毛利率 / ROE / 负债率 …）
    '<div class="fund-seg" id="fundMetrics">' +
      '<div class="fund-seg-h"><span class="fund-seg-n">③</span>关键财务指标（毛利率 / ROE / 负债率 …）</div>' +
      renderProfitQualityCard(s, cur, isHK) +
      financialsHTML +
    '</div>' +
    // ④ 行情与主力资金
    '<div class="fund-seg" id="fundQuote">' +
      '<div class="fund-seg-h"><span class="fund-seg-n">④</span>行情与主力资金</div>' +
      renderFundRangeCard(s, cur) +
      renderFundLiveFundFlow(s) +
    '</div>' +
    // ⑤ 同业对比与行业赛道
    '<div class="fund-seg" id="fundIndustry">' +
      '<div class="fund-seg-h"><span class="fund-seg-n">⑤</span>同业对比与行业赛道</div>' +
      renderIndustryCard(s) +
      renderPolicyPlaceholder(s) +
    '</div>' +
    // ⑥ 投资亮点与风险
    '<div class="fund-seg" id="fundHighRisk">' +
      '<div class="fund-seg-h"><span class="fund-seg-n">⑥</span>投资亮点与风险</div>' +
      renderFundHighlightsRisks(s, six) +
    '</div>' +
    // ⑦ 综合评价（非投资建议）
    '<div class="fund-seg" id="fundVerdict">' +
      '<div class="fund-seg-h"><span class="fund-seg-n">⑦</span>综合评价（非投资建议）</div>' +
      renderFundVerdict(s, fass, six) +
    '</div>' +
    // ⑧ 深度研究融合模块（原买卖测算中的研究模块，已归位至基本面，去重每模块仅一份）
    '<div class="fund-seg" id="fundDeep">' +
      '<div class="fund-seg-h"><span class="fund-seg-n">⑧</span>深度研究（商业模式 / 财报体检 / 同业 / 一致预期 / 卖方）</div>' +
      '<div id="bizModelBox" class="section-box" style="margin-bottom:12px"></div>' +
      '<div id="earningsCheckBox" class="section-box" style="margin-bottom:12px"></div>' +
      '<div id="peerCompareBox" class="section-box" style="margin-bottom:12px"></div>' +
      '<div id="consensusBox" class="section-box" style="margin-bottom:12px"></div>' +
      '<div id="sellsideBox" class="section-box" style="margin-bottom:12px"></div>' +
    '</div>';
  rsRenderSubset(s, FUND_MODULES);
  initDetailNavSpy('fundNav', FUND_NAV_ITEMS);
}

// 段① 公司概况（真实）：名称/代码/市场/行业阶段/主营业务 + 已溯源行业锚点

function renderFundOverviewCard(s) {
  const ind = (typeof INDUSTRY_DATA !== 'undefined' && INDUSTRY_DATA[s.symbol]) ? INDUSTRY_DATA[s.symbol] : null;
  const industryName = ind ? ind.industry : (s.industry && s.industry.name ? s.industry.name : '—');
  const phase = ind ? ind.phase : '—';
  const phaseCls = ind && ind.phaseCls ? ind.phaseCls : 'neutral';
  const bs = (typeof BUSINESS_SEGMENTS !== 'undefined' && BUSINESS_SEGMENTS[s.symbol]) ? BUSINESS_SEGMENTS[s.symbol] : null;
  let biz = '';
  if (bs) {
    const segs = (bs.by_industry && bs.by_industry.length) ? bs.by_industry : (bs.by_product || []);
    if (segs.length) biz = segs[0].name || '';
  }
  let anchors = '';
  if (ind && ind.anchors && ind.anchors.length) {
    anchors = '<div class="cap-sub-label">行业增长锚点（真实·已溯源）</div>' +
      '<div class="ind-anchors">' + ind.anchors.map(function (a) {
        return '<div class="ind-anchor"><span class="ind-anchor-year">' + a.year + '</span>' +
          '<span class="ind-anchor-text">' + a.text + '</span>' +
          '<span class="ind-anchor-src">— ' + a.src + '</span></div>';
      }).join('') + '</div>';
  }
  return '<div class="panel-card" id="fundOverview">' +
    '<div class="panel-card-title">公司概况</div>' +
    '<div class="fo-head"><span class="fo-name">' + (s.name || s.symbol) + '</span>' +
      '<span class="fo-code">' + s.symbol + '</span>' +
      '<span class="fo-mkt fo-mkt-' + (isHKStock(s) ? 'hk' : 'a') + '">' + (isHKStock(s) ? '港股' : 'A股') + '</span></div>' +
    '<div class="fo-rows">' +
      '<div class="fo-row"><span class="fo-l">所属行业</span><span class="fo-v">' + industryName +
        ' · <span class="ind-phase ind-phase-' + phaseCls + '">' + phase + '</span></span></div>' +
      (biz ? '<div class="fo-row"><span class="fo-l">主营业务</span><span class="fo-v">' + biz + '</span></div>' : '') +
    '</div>' +
    anchors +
    '</div>';
}

// 段② 近四季营收/净利润/毛利率（真实季报，来自 FUNDAMENTAL_LIVE；缺数据诚实待接入）

function renderQuarterlyCard(s) {
  const fl = (typeof FUNDAMENTAL_LIVE !== 'undefined') ? (FUNDAMENTAL_LIVE[s.symbol] || FUNDAMENTAL_LIVE[String(s.symbol).replace(/\.\w+$/, '')] || null) : null;
  const q = fl && fl.quarterly;
  if (!q || !q.labels || q.labels.length < 2) {
    return '<div class="panel-card" id="fundQuarterly">' +
      '<div class="panel-card-title">近四季营收 / 净利润 / 毛利率</div>' +
      '<div class="placeholder-empty">近四季单季财报（交易所季报）· 待接入</div>' +
      '<div class="note">当前样本未接入季报真实数据，接入后自动渲染「营收柱 + 净利线 + 毛利率折线」组合图，绝不编造占位数字。</div></div>';
  }
  const labels = q.labels, rev = q.revenue, prof = q.profit, gm = q.gross_margin, nm = q.net_margin;
  const maxRev = Math.max.apply(null, rev.filter(function (v) { return v != null; })) || 1;
  const maxProf = Math.max.apply(null, prof.filter(function (v) { return v != null; })) || 1;
  const W = 360, H = 212, x0 = 46, x1 = 348, y0 = 16, y1 = 182;
  const n = labels.length, gap = (x1 - x0) / n, bw = Math.min(38, gap * 0.5);
  let bars = '', qHits = '';
  labels.forEach(function (lb, i) {
    const cx = x0 + gap * (i + 0.5);
    const rv = rev[i];
    const rh = rv != null ? Math.max(2, Math.round(rv / maxRev * (y1 - y0))) : 0;
    bars += '<rect x="' + (cx - bw / 2) + '" y="' + (y1 - rh) + '" width="' + bw + '" height="' + rh + '" class="fq-bar" data-tip="' + tipAttr(lb + ' 营收 ' + fmtNum(rv) + ' 亿') + '"/>';
    if (prof[i] != null) {
      const py = y1 - prof[i] / maxProf * (y1 - y0);
      bars += '<circle cx="' + cx + '" cy="' + py + '" r="3.6" class="fq-dot" data-tip="' + tipAttr(lb + ' 净利润 ' + fmtNum(prof[i]) + ' 亿') + '"/>';
    }
  });
  let pPts = '', gPts = '';
  prof.forEach(function (pv, i) {
    if (pv == null) return;
    const cx = x0 + gap * (i + 0.5);
    pPts += cx + ',' + (y1 - pv / maxProf * (y1 - y0)) + ' ';
  });
  (gm || []).forEach(function (gv, i) {
    if (gv == null) return;
    const cx = x0 + gap * (i + 0.5);
    const gy = y1 - (gv - 20) / 10 * (y1 - y0);
    gPts += cx + ',' + gy + ' ';
    qHits += '<circle cx="' + cx + '" cy="' + gy.toFixed(1) + '" r="8" fill="transparent" data-tip="' + tipAttr(labels[i] + ' 毛利率 ' + (gv > 0 ? '+' : '') + gv + '%') + '"/>';
  });
  let xlabels = '';
  labels.forEach(function (lb, i) {
    xlabels += '<text x="' + (x0 + gap * (i + 0.5)) + '" y="' + (y1 + 14) + '" class="fq-xl">' + lb + '</text>';
  });
  const svg = '<svg viewBox="0 0 ' + W + ' ' + H + '" class="fq-svg" preserveAspectRatio="xMidYMid meet">' +
    '<line x1="' + x0 + '" y1="' + y0 + '" x2="' + x0 + '" y2="' + y1 + '" class="fq-axis"/>' +
    '<line x1="' + x0 + '" y1="' + y1 + '" x2="' + x1 + '" y2="' + y1 + '" class="fq-axis"/>' +
    bars +
    (pPts ? '<polyline points="' + pPts + '" class="fq-line fq-line-prof" data-tip="' + tipAttr('净利润 (线 · 右轴)') + '"/>' : '') +
    (gPts ? '<polyline points="' + gPts + '" class="fq-line fq-line-gm" data-tip="' + tipAttr('毛利率 (线 · 20–30%)') + '"/>' : '') +
    qHits +
    xlabels +
    '<text x="' + (x0 - 6) + '" y="' + (y0 + 4) + '" class="fq-yl" text-anchor="end">营收(亿)</text>' +
    '<text x="' + (x1 + 6) + '" y="' + (y0 + 4) + '" class="fq-yl" text-anchor="start">净利(亿)</text>' +
    '</svg>';
  let tbl = '<div class="fq-table"><div class="fq-th"><span>季度</span><span>营收(亿)</span><span>净利润(亿)</span><span>毛利率</span><span>净利率</span></div>';
  labels.forEach(function (lb, i) {
    tbl += '<div class="fq-tr"><span class="fq-td-q">' + lb + '</span>' +
      '<span>' + (rev[i] != null ? fmtNum(rev[i]) : '—') + '</span>' +
      '<span class="up">' + (prof[i] != null ? fmtNum(prof[i]) : '—') + '</span>' +
      '<span>' + (gm && gm[i] != null ? gm[i] + '%' : '—') + '</span>' +
      '<span>' + (nm && nm[i] != null ? nm[i] + '%' : '—') + '</span></div>';
  });
  tbl += '</div>';
  const legend = '<div class="fq-legend"><span class="fq-lg fq-lg-rev">营收(柱)</span>' +
    '<span class="fq-lg fq-lg-prof">净利润(线·右轴)</span>' +
    '<span class="fq-lg fq-lg-gm">毛利率(线·20–30%)</span></div>';
  const src = fl.source
    ? '<div class="note">数据来源：' + fl.source + (fl.updated ? '（更新 ' + fl.updated + '）' : '') + '；季报为真实披露，单位：亿元 / %。</div>'
    : '<div class="note">数据来源：季报真实披露；单位：亿元 / %。</div>';
  return '<div class="panel-card" id="fundQuarterly">' +
    '<div class="panel-card-title">近四季营收 / 净利润 / 毛利率</div>' +
    svg + legend + tbl + src;
}

// 段④ 行情与 52 周区间（真实 price_history 收盘价；离线原型按近 252 交易日计算）

function computeRange52(s) {
  const ph = s.price_history;
  if (!ph || !ph.closes || !ph.closes.length) return null;
  const n = Math.min(ph.closes.length, 252);
  const win = ph.closes.slice(-n);
  let mn = Infinity, mx = -Infinity;
  win.forEach(function (v) { if (v < mn) mn = v; if (v > mx) mx = v; });
  const curP = win[win.length - 1];
  const pct = mx > mn ? Math.round((curP - mn) / (mx - mn) * 100) : 100;
  return { min: mn, max: mx, cur: curP, pct: pct };
}

function renderFundRangeCard(s, cur) {
  const r = computeRange52(s);
  if (!r) {
    return '<div class="panel-card" id="fundRange"><div class="panel-card-title">行情与 52 周区间</div>' +
      '<div class="placeholder-empty">价格序列缺失，区间暂不可计算</div></div>';
  }
  const posCls = r.pct >= 50 ? 'up' : 'down';
  return '<div class="panel-card" id="fundRange"><div class="panel-card-title">行情与 52 周区间</div>' +
    '<div class="fr-price"><span class="fr-cur">' + fmtNum(r.cur) + ' 元</span>' +
      '<span class="fr-sub">近 252 交易日区间</span></div>' +
    '<div class="fr-bar"><div class="fr-track"></div>' +
      '<div class="fr-fill" style="width:' + r.pct + '%"></div>' +
      '<div class="fr-dot" style="left:' + r.pct + '%"></div></div>' +
    '<div class="fr-scale"><span class="fr-lo">低 ' + fmtNum(r.min) + '</span>' +
      '<span class="fr-pos ' + posCls + '">当前位于 ' + r.pct + '% 分位</span>' +
      '<span class="fr-hi">高 ' + fmtNum(r.max) + '</span></div>' +
    '<div class="note">区间基于 price_history 近 252 交易日真实收盘价计算（离线原型，非交易所实时 52 周）。</div></div>';
}

// 段④ 主力资金与北向（真实 Level-2 快照，来自 FUNDAMENTAL_LIVE；缺数据诚实待接入）

function renderFundLiveFundFlow(s) {
  const fl = (typeof FUNDAMENTAL_LIVE !== 'undefined') ? (FUNDAMENTAL_LIVE[s.symbol] || FUNDAMENTAL_LIVE[String(s.symbol).replace(/\.\w+$/, '')] || null) : null;
  const ff = fl && fl.fundFlow;
  if (!ff) {
    return '<div class="panel-card" id="fundLiveFlow"><div class="panel-card-title">主力资金与北向持仓</div>' +
      '<div class="placeholder-empty">主力净流入 / 分单拆解 / 北向持仓 · 待接入</div>' +
      '<div class="r2-ff-contract"><b>数据接入契约</b>（单位：净流入 亿元；正=净流入/红，负=净流出/绿）：' +
      '<code>FUNDAMENTAL_LIVE[symbol].fundFlow = { date, main_net, breakdown:{ultra,big,mid,small}, main_5d, main_10d, main_20d, northbound:{shares,pct,holder,asof} }</code>' +
      '接数后自动点亮，绝不编造占位数字。</div></div>';
  }
  const bd = ff.breakdown;
  const breakdownHTML = (bd && typeof r2ffBreakdown === 'function') ? r2ffBreakdown(bd) : '';
  const mainCls = ff.main_net >= 0 ? 'up' : 'down';
  const mainTxt = (ff.main_net >= 0 ? '+' : '') + fmtNum(ff.main_net) + ' 亿';
  let trend = '';
  if (ff.main_5d != null || ff.main_10d != null || ff.main_20d != null) {
    trend = '<div class="flf-trend">';
    [['5日', ff.main_5d], ['10日', ff.main_10d], ['20日', ff.main_20d]].forEach(function (p) {
      if (p[1] == null) return;
      const c = p[1] >= 0 ? 'up' : 'down';
      trend += '<span class="flf-trend-item">主力' + p[0] + ' <b class="' + c + '">' + (p[1] >= 0 ? '+' : '') + fmtNum(p[1]) + '亿</b></span>';
    });
    trend += '</div>';
  }
  let north = '';
  if (ff.northbound) {
    const nb = ff.northbound;
    north = '<div class="flf-nb"><div class="flf-nb-h">北向（陆股通）持仓</div>' +
      '<div class="flf-nb-row"><span>持股数</span><b>' + fmtNum(nb.shares) + ' 亿股</b></div>' +
      '<div class="flf-nb-row"><span>占流通股</span><b>' + fmtNum(nb.pct) + '%</b></div>' +
      (nb.holder ? '<div class="flf-nb-note">口径：' + nb.holder + (nb.asof ? '（' + nb.asof + '）' : '') + '</div>' : '') +
      '</div>';
  }
  const src = fl.source
    ? '<div class="note">数据来源：' + fl.source + (ff.date ? '（' + ff.date + '）' : '') + '；主力净流入单位 亿元（正=净流入/红，负=净流出/绿）。</div>'
    : '<div class="note">数据来源：真实资金流快照；单位 亿元。</div>';
  return '<div class="panel-card" id="fundLiveFlow"><div class="panel-card-title">主力资金与北向持仓</div>' +
    '<div class="flf-main">当日主力净流入 <b class="' + mainCls + '">' + mainTxt + '</b></div>' +
    trend +
    '<div class="flf-bd-box"><div class="r2-ff-h">分单净流入拆解（当日）</div><div class="r2-ff-bd">' + breakdownHTML + '</div></div>' +
    north + src +
    '</div>';
}

// 段⑥ 投资亮点与风险（由 sixgate 真实指标 + 六关安全边际 verdict 程序化推导，非研报观点）

function renderFundHighlightsRisks(s, six) {
  const sg = s.sixgate;
  const hl = [], rk = [];
  if (six && !six.noData && six.gates && six.gates[4]) {
    const v = six.gates[4].verdict;
    if (v && v.text === '便宜') hl.push('估值处于六关安全边际「便宜」区，价格相对内在价值有缓冲。');
    else if (v && v.text === '偏贵') rk.push('估值偏贵，六关安全边际显示价格已不便宜，注意追高。');
  }
  if (sg) {
    if (sg.roe != null && sg.roe >= 15) hl.push('ROE 优秀（' + sg.roe + '%），股东回报能力强。');
    if (sg.gross_margin != null && sg.gross_margin >= 40) hl.push('毛利率突出（' + sg.gross_margin + '%），生意属性好、护城河深。');
    if (sg.ocf_to_profit != null && sg.ocf_to_profit >= 1) hl.push('经营现金流/利润 ' + sg.ocf_to_profit.toFixed(2) + 'x，利润含金量高。');
    if (sg.revenue_growth != null && sg.revenue_growth >= 10) hl.push('营收高速增长（' + sg.revenue_growth + '%），需求景气。');
    if (sg.profit_growth != null && sg.profit_growth >= 10) hl.push('利润高速增长（' + sg.profit_growth + '%），盈利弹性强。');
    if (sg.profit_growth != null && sg.profit_growth < 0) rk.push('利润负增长（' + sg.profit_growth + '%），关注降本与需求。');
    if (sg.ocf_to_profit != null && sg.ocf_to_profit < 1) rk.push('经营现金流低于净利润（' + sg.ocf_to_profit.toFixed(2) + 'x），利润含金量偏弱。');
    if (sg.debt_ratio != null && sg.debt_ratio > 65) rk.push('资产负债率偏高（' + sg.debt_ratio + '%），财务结构偏激进。');
    if (sg.revenue_growth != null && sg.revenue_growth < 0) rk.push('营收负增长（' + sg.revenue_growth + '%）。');
  }
  if (six && !six.noData && six.overall) {
    if (six.overall.cls === 'good' || six.overall.cls === 'fav') hl.push('六关综合判断「' + six.overall.text + '」，财务质量整体过关。');
    if (six.overall.cls === 'bad' || six.overall.cls === 'unfav') rk.push('六关综合判断「' + six.overall.text + '」，财务质量存在短板。');
  }
  const hlHTML = hl.length ? hl.map(function (t) { return '<div class="fnd-item fnd-hl">✓ ' + t + '</div>'; }).join('')
    : '<div class="placeholder-empty sm">基于现有真实指标暂未发现明确亮点</div>';
  const rkHTML = rk.length ? rk.map(function (t) { return '<div class="fnd-item fnd-rk">⚠ ' + t + '</div>'; }).join('')
    : '<div class="placeholder-empty sm">基于现有真实指标暂未发现明确风险点</div>';
  return '<div class="panel-card" id="fundHighlightsRisks">' +
    '<div class="panel-card-title">投资亮点与风险</div>' +
    '<div class="fnd-cols">' +
      '<div class="fnd-col"><div class="fnd-col-h fnd-col-h-hl">亮点（真实指标推导）</div>' + hlHTML + '</div>' +
      '<div class="fnd-col"><div class="fnd-col-h fnd-col-h-rk">风险（真实指标推导）</div>' + rkHTML + '</div>' +
    '</div>' +
    '<div class="note">亮点/风险由 sixgate 真实财务指标 + 六关安全边际 verdict 程序化推导，<b>非主观研报观点</b>，不构成投资建议。</div></div>';
}

// 段⑦ 综合评价（程序化多维汇总：基本面评分 + 六关 + 内在价值偏离，非投资建议）

function renderFundVerdict(s, fass, six) {
  let devTxt = '估值与内在价值接近';
  try {
    const ivs = calcIntrinsicValues(s);
    const comp = ivs.find(function (r) { return r.name && r.name.indexOf('综合估值') >= 0; });
    if (comp && comp.devPct != null) {
      devTxt = comp.devPct > 0 ? '当前价格低于内在价值约 ' + comp.devPct.toFixed(0) + '%（低估）'
        : comp.devPct < 0 ? '当前价格高于内在价值约 ' + Math.abs(comp.devPct).toFixed(0) + '%（高估）'
        : '估值与内在价值接近';
    }
  } catch (e) { /* calcIntrinsicValues 不可用时忽略 */ }
  const sixTxt = (six && !six.noData && six.overall) ? six.overall.text : '（港股六关数据缺失）';
  const verdict = '综合基本面评分「' + fass.label + '」（' + fass.score + ' 分）；六关综合判断「' + sixTxt + '」；' + devTxt + '。' + (fass.detail ? fass.detail : '');
  return '<div class="panel-card" id="fundVerdict"><div class="panel-card-title">综合评价</div>' +
    '<div class="fv-verdict">' + verdict + '</div>' +
    '<div class="note">以上为程序化多维汇总（基本面评分 + 六关 + 内在价值偏离），基于真实字段推导，<b>不构成任何投资建议</b>。市场有风险，决策需谨慎。</div></div>';
}

// 核心估值卡（真实）：PE/PB/EPS/股息率/总市值 + 六关安全边际阈值速览（复用 sixgate 判定上色）

function renderValuationCard(s, cur, isHK) {
  const pe = s.pe_ttm || 0, pb = s.pb || 0, eps = s.eps_ttm || 0, dy = s.dividend_yield || 0, mcap = s.total_market_cap_yi || 0;
  const tags =
    '<span class="metric-tag"><span class="label">PE(TTM)</span><span class="val">' + fmtNum(pe) + '</span></span>' +
    (isHK || pb === 0
      ? '<span class="metric-tag"><span class="label">PB</span><span class="val">—</span></span>'
      : '<span class="metric-tag"><span class="label">PB</span><span class="val">' + fmtNum(pb) + '</span></span>') +
    '<span class="metric-tag"><span class="label">EPS</span><span class="val">' + cur + fmtNum(eps) + '</span></span>' +
    '<span class="metric-tag"><span class="label">股息率</span><span class="val">' + fmtNum(dy) + '%</span></span>' +
    '<span class="metric-tag"><span class="label">总市值</span><span class="val">' + fmtNum(mcap) + '亿</span></span>';

  const six = calcSixGate(s);
  const g5 = six.gates[4]; // 第五关安全边际 metrics: [PE, PB, 股息率, FCF收益率]
  const thresholdHTML = '<div class="cap-sub-label">六关安全边际阈值速览</div>' +
    thresholdRow('PE &lt; 15（便宜）', g5.metrics[0]) +
    thresholdRow('PB &lt; 1.5（便宜）', g5.metrics[1]) +
    thresholdRow('股息率 &gt; 3%', g5.metrics[2]);

  return '<div class="panel-card" id="fundValuation">' +
    '<div class="panel-card-title">核心估值</div>' +
    '<div class="detail-metrics">' + tags + '</div>' +
    thresholdHTML +
    '</div>';
}

// 预期市盈率子卡「内部内容」（外层 .panel-card 由 renderFundamentalPanel 包，标题「预期市盈率 · 倒推」）。
// 基于 calcForwardPE 的透明推导，与静态市盈率对照，不编造假数字。

function renderForwardPECard(s, cur, isHK) {
  const r = calcForwardPE(s);
  if (!r.hasData) {
    return '<div class="placeholder-empty">财报数据缺失，预期市盈率暂不可计算</div>';
  }

  // 1. 两个核心指标并排：预期市盈率（未来12月）vs 静态市盈率（TTM）
  const fpeVal = r.forwardPE != null ? fmtNum(r.forwardPE) : '—';
  const ttmPEVal = s.pe_ttm != null ? fmtNum(s.pe_ttm) : '—';
  const core =
    '<div class="detail-metrics">' +
      '<span class="metric-tag"><span class="label">预期市盈率（未来12月）</span><span class="val">' + fpeVal + '</span></span>' +
      '<span class="metric-tag"><span class="label">静态市盈率（TTM）</span><span class="val">' + ttmPEVal + '</span></span>' +
    '</div>' +
    '<div class="cap-sub-label">预期市盈率 = 市值 ÷ 未来12月预期净利润</div>' +
    '<div class="cap-sub-label">静态市盈率（交叉验证 市值÷净利润 ≈ ' + (r.trailingPEcalc != null ? fmtNum(r.trailingPEcalc) : '—') + '）</div>';

  // 两者差值提示
  let cmpHint = '';
  if (r.forwardPE != null && s.pe_ttm != null) {
    const txt = r.forwardPE < s.pe_ttm
      ? '预期盈利增长，前瞻估值低于静态'
      : '前瞻估值高于静态';
    cmpHint = '<div class="forward-pe-hint">' + txt + '</div>';
  }

  // 2. 盈利增长假设 g（方向色 + 来源徽标）
  const gSign = r.g > 0 ? '+' : '';
  const gDirCls = r.g > 0 ? 'up' : (r.g < 0 ? 'down' : 'flat');
  const srcCls = r.gSource === '分析师一致预期' ? 'src-analyst' : 'src-fin';
  const gRow =
    '<div class="cap-sub-label">盈利增长假设 g</div>' +
    '<div class="growth-badge-row">' +
      '<span class="growth-badge ' + gDirCls + '">' + gSign + fmtNum(r.g) + '%</span>' +
      '<span class="growth-badge ' + srcCls + '">' + r.gSource + '</span>' +
    '</div>';

  // 3. 推导明细行
  const detail =
    '<div class="cap-sub-label">推导明细</div>' +
    '<div class="flow-row"><span class="cap-label">总市值</span><span class="cap-val">' + fmtNum(r.mcap) + ' 亿</span></div>' +
    '<div class="flow-row"><span class="cap-label">最新年报净利润（' + r.latestY + '）</span><span class="cap-val">' + fmtNum(r.ttmProfit) + ' 亿</span></div>' +
    '<div class="flow-row"><span class="cap-label">未来12月预期净利润</span><span class="cap-val">' + fmtNum(r.forwardProfit12M) + ' 亿</span></div>' +
    '<div class="flow-row"><span class="cap-label">未来半年预期净利润（参考）</span><span class="cap-val">' + fmtNum(r.forwardProfit6M) + ' 亿</span></div>';

  // 4. 透明公式说明框
  let note = '<div class="forward-pe-note">预期市盈率 = 总市值 ÷ 未来12个月预期归母净利润；未来12月净利润 = 最新年报净利润 × (1 + 增长假设)。增长假设优先取分析师一致预期，无则取财报最新同比（profit_growth）。';
  if (r.extreme) {
    note += '<br><span class="warn">⚠ 盈利增长假设波动较大（≤-50% 或 ≥100%），预期市盈率仅作方向参考。</span>';
  }
  note += '</div>';

  // 5. 无分析师一致预期时的灰字说明
  let finNote = '';
  if (r.gSource === '财报同比') {
    finNote = '<div class="cap-sub-label">当前无分析师一致预期数据源，已用财报同比倒推；接入一致预期后将自动优先采用。</div>';
  }

  return core + cmpHint + gRow + detail + note + finNote;
}


function thresholdRow(label, m) {
  const st = m && m.status ? m.status : 'na';
  const cls = st === 'pass' ? 'sg-pass' : st === 'warn' ? 'sg-warn' : st === 'fail' ? 'sg-fail' : 'sg-na';
  const txt = statusText(st);
  return '<div class="flow-row"><span class="flow-label">' + label + '</span>' +
    '<span class="sg-verdict ' + cls + '">' + txt + '</span>' +
    '<span class="flow-val">' + (m ? m.value : '—') + '</span></div>';
}

// 财报质量卡（A股真实）：取六关第二关（好生意）指标上色

function renderSixgateQualityCard(six, cur) {
  const g2 = six.gates[1]; // 第二关 好生意 metrics
  const rows = g2.metrics.map(m =>
    '<div class="cap-row"><span class="cap-label">' + m.label + '</span>' +
    '<span class="cap-val">' + m.value + '</span>' +
    '<span class="sg-verdict sg-' + m.status + '">' + statusText(m.status) + '</span></div>'
  ).join('');
  return '<div class="panel-card" id="fundSixgate">' +
    '<div class="panel-card-title">财报质量（六关·好生意指标）</div>' +
    rows +
    '<div class="cap-sub-label">数据期 ' + (six.sg ? six.sg.fetched_period : '—') + '</div>' +
    '</div>';
}

// 六关联动卡（价值投资核心，真实复用 calcSixGate + calcIntrinsicValues，不重算、不重复渲染六关全表）

function renderLinkageCard(s, six, cur) {
  const ivs = calcIntrinsicValues(s);
  const comp = ivs.find(r => r.name.indexOf('综合估值') >= 0);
  const devPct = comp ? comp.devPct : null;
  const devCls = devPct > 0 ? 'up' : devPct < 0 ? 'down' : 'flat'; // 正数红=低估
  const devTxt = devPct > 0 ? '低估（内在价值高于现价）' : devPct < 0 ? '高估（内在价值低于现价）' : '—';

  const g5 = six.gates[4]; // 第五关安全边际
  const verdict = g5.verdict; // {text:'便宜'/'偏贵', cls}
  const sc = g5.scenario;
  const pP = sc ? sc.pP : null;

  let html =
    '<div class="linkage-row"><span class="cap-label">综合内在价值偏离</span>' +
    '<span class="cap-val ' + devCls + '">' + (devPct != null ? (devPct >= 0 ? '+' : '') + devPct.toFixed(1) + '%' : '—') + '</span>' +
    '<span class="linkage-sub">' + devTxt + '</span></div>' +
    '<div class="linkage-row"><span class="cap-label">安全边际</span>' +
    '<span class="sg-verdict ' + verdict.cls + '">' + verdict.text + '</span></div>' +
    '<div class="linkage-row"><span class="cap-label">六关综合判断</span>' +
    '<span class="sg-verdict ' + six.overall.cls + '">' + six.overall.text + '</span></div>';
  if (pP != null) {
    html += '<div class="linkage-row"><span class="cap-label">悲观价偏离</span>' +
      '<span class="cap-val ' + (pP < 0 ? 'down' : 'up') + '">' + (pP >= 0 ? '+' : '') + pP + '%</span>' +
      '<span class="linkage-sub">基于六关三情景（悲观PE×EPS）</span></div>';
  }
  const note = six.noData
    ? '数据取自 calcIntrinsicValues 综合估值中位数偏离% 与 calcSixGate 安全边际 verdict；港股六关财务缺失，综合判断仅基于价格指标。'
    : '数据取自 calcIntrinsicValues 综合估值中位数偏离% 与 calcSixGate 安全边际 verdict，不重算六关全表。';
  return '<div class="panel-card" id="fundLinkage">' +
    '<div class="panel-card-title">六关联动（价值投资视角）</div>' +
    html +
    '<div class="note">' + note + '</div>' +
    '</div>';
}

// 分红回报卡（真实）：股息率/每股分红 + 近5年分红迷你柱状 + 连续分红N年；dps=0 → "—" 并注 DDM 不适用

function renderDividendCard(s, cur, isHK) {
  const dy = s.dividend_yield || 0, dps = s.dps_ttm || 0;
  const tags =
    '<span class="metric-tag"><span class="label">股息率</span><span class="val">' + fmtNum(dy) + '%</span></span>' +
    (dps === 0
      ? '<span class="metric-tag"><span class="label">每股分红</span><span class="val">—</span></span>'
      : '<span class="metric-tag"><span class="label">每股分红</span><span class="val">' + cur + fmtNum(dps) + '</span></span>');

  const ad = s.annual_dividends || {};
  const years = Object.keys(ad).map(Number).sort().slice(-5);
  let maxDps = 0;
  years.forEach(y => { if (ad[y] > maxDps) maxDps = ad[y]; });
  let bars;
  if (years.length && maxDps > 0) {
    bars = '<div class="div-mini-bars">';
    years.forEach(y => {
      const h = ad[y] > 0 ? Math.round(ad[y] / maxDps * 100) : 0;
      bars += '<div class="div-mini-bar-wrap"><div class="div-mini-bar" style="height:' + h + '%"></div><div class="div-mini-yr">' + ('' + y).slice(2) + '</div></div>';
    });
    bars += '</div>';
  } else {
    bars = '<div class="placeholder-empty sm">近5年分红数据缺失</div>';
  }
  const paidYears = years.filter(y => ad[y] > 0).length;
  const ddmNote = (dps === 0) ? '<div class="cap-sub-label">DDM 不适用（每股分红为 0）</div>' : '';

  return '<div class="panel-card" id="fundDividend">' +
    '<div class="panel-card-title">分红回报</div>' +
    '<div class="detail-metrics">' + tags + '</div>' +
    '<div class="cap-sub-label">近5年每股分红（DPS）</div>' + bars +
    '<div class="cap-sub-label">连续分红 ' + (paidYears > 0 ? paidYears + ' 年' : '—') + '</div>' +
    ddmNote +
    '</div>';
}

// 财务趋势图（真实 annual_financials）：营收/净利润 3 年柱状 + 同比增速

function renderFinancialTrendCard(s, cur, isHK) {
  const af = s.annual_financials;
  if (!af || !Object.keys(af).length) {
    return '<div class="panel-card"><div class="panel-card-title">财务趋势（营收 / 净利润）</div>' +
      '<div class="placeholder-empty">年度财务数据缺失，趋势图暂不可渲染</div></div>';
  }
  const years = Object.keys(af).sort();
  const rev = years.map(function (y) { return af[y].revenue; });
  const prof = years.map(function (y) { return af[y].profit; });
  const revYoY = rev.map(function (v, i) { return i === 0 ? null : (rev[i - 1] ? (v - rev[i - 1]) / rev[i - 1] * 100 : null); });
  const profYoY = prof.map(function (v, i) { return i === 0 ? null : (prof[i - 1] ? (v - prof[i - 1]) / prof[i - 1] * 100 : null); });
  const maxRev = Math.max.apply(null, rev.filter(function (v) { return v != null; })) || 1;
  const maxProf = Math.max.apply(null, prof.filter(function (v) { return v != null; })) || 1;

  let bars = '<div class="ft-chart">';
  years.forEach(function (y, i) {
    const rh = rev[i] != null ? Math.max(2, Math.round(rev[i] / maxRev * 100)) : 0;
    const ph = prof[i] != null ? Math.max(2, Math.round(prof[i] / maxProf * 100)) : 0;
    bars += '<div class="ft-col">' +
      '<div class="ft-bars">' +
        '<div class="ft-bar ft-rev" style="height:' + rh + '%" data-tip="' + tipAttr(y + ' 营收 ' + fmtNum(rev[i]) + ' 亿') + '"></div>' +
        '<div class="ft-bar ft-prof" style="height:' + ph + '%" data-tip="' + tipAttr(y + ' 净利润 ' + fmtNum(prof[i]) + ' 亿') + '"></div>' +
      '</div>' +
      '<div class="ft-yr">' + y + '</div>' +
    '</div>';
  });
  bars += '</div>';

  let tbl = '<div class="ft-table"><div class="ft-th"><span>年份</span><span>营收(亿)</span><span>营收YoY</span><span>净利润(亿)</span><span>净利YoY</span></div>';
  years.forEach(function (y, i) {
    const rY = revYoY[i], pY = profYoY[i];
    tbl += '<div class="ft-tr">' +
      '<span class="ft-td-yr">' + y + '</span>' +
      '<span>' + fmtNum(rev[i]) + '</span>' +
      '<span class="' + yoyCls(rY) + '">' + (rY == null ? '—' : (rY >= 0 ? '+' : '') + rY.toFixed(1) + '%') + '</span>' +
      '<span>' + fmtNum(prof[i]) + '</span>' +
      '<span class="' + yoyCls(pY) + '">' + (pY == null ? '—' : (pY >= 0 ? '+' : '') + pY.toFixed(1) + '%') + '</span>' +
    '</div>';
  });
  tbl += '</div>';

  const legend = '<div class="ft-legend"><span class="ft-lg ft-lg-rev">营收</span><span class="ft-lg ft-lg-prof">净利润</span></div>';
  return '<div class="panel-card" id="fundTrend">' +
    '<div class="panel-card-title">财务趋势（营收 / 净利润）</div>' +
    legend + bars + tbl +
    '<div class="note">柱高按各自年度最大值归一化（营收/净利润量级差异大，不可直接跨色比较）；绝对额与同比增速见下表。数据来源：real_data.js · annual_financials（单位：亿元）</div>' +
  '</div>';
}

// 同比增速着色：涨（红）/ 跌（绿），与全局红涨绿跌一致

function yoyCls(v) {
  if (v == null) return '';
  return v >= 0 ? 'up' : 'down';
}

// 盈利与质量（真实 sixgate）：毛利率/净利率/ROE/负债率/增速/现金流质量 + 衍生提示

function renderProfitQualityCard(s, cur, isHK) {
  const sg = s.sixgate;
  if (!sg) {
    return '<div class="panel-card"><div class="panel-card-title">盈利与质量</div>' +
      '<div class="placeholder-empty">六关财务数据缺失（港股 / 未拉取），盈利质量卡暂不可渲染</div></div>';
  }
  const rows = [
    { label: '毛利率', val: sg.gross_margin, unit: '%', good: sg.gross_margin >= 30, warn: sg.gross_margin >= 15 },
    { label: '净利率', val: sg.net_margin, unit: '%', good: sg.net_margin >= 10, warn: sg.net_margin >= 5 },
    { label: 'ROE', val: sg.roe, unit: '%', good: sg.roe >= 12, warn: sg.roe >= 8 },
    { label: '资产负债率', val: sg.debt_ratio, unit: '%', good: sg.debt_ratio <= 50, warn: sg.debt_ratio <= 65, lowerBetter: true },
    { label: '营收增速', val: sg.revenue_growth, unit: '%', good: sg.revenue_growth >= 10, warn: sg.revenue_growth >= 0 },
    { label: '利润增速', val: sg.profit_growth, unit: '%', good: sg.profit_growth >= 10, warn: sg.profit_growth >= 0 },
    { label: '经营现金流/利润', val: sg.ocf_to_profit, unit: 'x', good: sg.ocf_to_profit >= 1, warn: sg.ocf_to_profit >= 0.8 }
  ];
  function statusOf(r) {
    if (r.lowerBetter) {
      if (r.good) return { t: '优', c: 'good' };
      if (r.warn) return { t: '良', c: 'warn' };
      return { t: '警', c: 'bad' };
    }
    if (r.good) return { t: '优', c: 'good' };
    if (r.warn) return { t: '良', c: 'warn' };
    return { t: '警', c: 'bad' };
  }
  let html = '<div class="pq-grid">';
  rows.forEach(function (r) {
    const st = statusOf(r);
    const valTxt = (r.val == null) ? '—' : (r.unit === 'x' ? r.val.toFixed(2) + 'x' : fmtNum(r.val) + r.unit);
    html += '<div class="pq-cell">' +
      '<div class="pq-label">' + r.label + '</div>' +
      '<div class="pq-val">' + valTxt + '</div>' +
      '<span class="pq-tag pq-' + st.c + '">' + st.t + '</span>' +
    '</div>';
  });
  html += '</div>';

  const notes = [];
  if (sg.ocf_to_profit != null && sg.ocf_to_profit < 1) notes.push('盈利质量预警：经营现金流低于净利润（' + sg.ocf_to_profit.toFixed(2) + 'x），利润含金量偏弱。');
  if (sg.debt_ratio != null && sg.debt_ratio > 70) notes.push('高杠杆：资产负债率 ' + sg.debt_ratio + '%，财务结构偏激进。');
  if (sg.profit_growth != null && sg.profit_growth < 0) notes.push('利润负增长（' + sg.profit_growth + '%），关注降本与需求。');
  if (sg.revenue_growth != null && sg.revenue_growth < 0) notes.push('营收负增长（' + sg.revenue_growth + '%）。');
  if (sg.roe != null && sg.roe >= 15) notes.push('ROE 优秀（' + sg.roe + '%），股东回报能力强。');
  if (sg.gross_margin != null && sg.gross_margin >= 40) notes.push('毛利率突出（' + sg.gross_margin + '%），生意属性好。');

  let noteHtml = '';
  if (notes.length) {
    noteHtml = '<div class="pq-notes">' + notes.map(function (n) { return '<div class="pq-note">· ' + n + '</div>'; }).join('') + '</div>';
  }
  return '<div class="panel-card" id="fundProfitQuality">' +
    '<div class="panel-card-title">盈利与质量（六关真实快照）</div>' +
    html + noteHtml +
    '<div class="note">数据来源：real_data.js · sixgate（数据期 ' + (sg.fetched_period || '—') + '）；"优/良/警"为相对阈值判断，非投资建议。</div>' +
  '</div>';
}

// 业务板块构成与行业判断：基于 BUSINESS_SEGMENTS 真实营收拆分，
// 给出主业集中度（top 占比 + HHI）判断，并联动 INDUSTRY_DATA 行业标签/阶段。
// 不编造假数字：板块名/占比/毛利率均来自真实财报拆分；by_industry 缺省时回退 by_product。

function renderBizSegments(s) {
  var bs = (typeof BUSINESS_SEGMENTS !== 'undefined' && BUSINESS_SEGMENTS[s.symbol]) ? BUSINESS_SEGMENTS[s.symbol] : null;
  if (!bs) {
    return '<div class="cap-sub-label">业务板块构成与行业判断</div>' +
      '<div class="placeholder-empty sm">业务板块数据待接入真实财报拆分（如 westockdata 主营构成）</div>';
  }
  var useInd = !!(bs.by_industry && bs.by_industry.length);
  var segs = useInd ? bs.by_industry : (bs.by_product || []);
  if (!segs.length) return '';
  // 仅保留占比 >= 1% 的板块用于判断与展示
  var main = segs.filter(function (x) { return (x.ratio || 0) >= 0.01; })
                 .slice().sort(function (a, b) { return (b.ratio || 0) - (a.ratio || 0); });
  if (!main.length) main = segs.slice().sort(function (a, b) { return (b.ratio || 0) - (a.ratio || 0); });
  var top = main[0];
  var topRatio = top ? (top.ratio || 0) : 0;
  // 集中度判断
  var verdict, vcls;
  if (topRatio >= 0.7) { verdict = '高度集中于主业'; vcls = 'fav'; }
  else if (topRatio >= 0.5) { verdict = '以主业为主、辅以多元业务'; vcls = 'fav'; }
  else { verdict = '业务多元 / 跨行业布局'; vcls = 'unfav'; }
  // HHI（赫芬达尔指数，反映业务集中/分散度）
  var hhi = 0;
  segs.forEach(function (x) { var r = x.ratio || 0; hhi += r * r; });
  // 板块行
  var rows = main.map(function (x) {
    var r = x.ratio || 0;
    var pm = (x.profit_margin != null) ? (Math.round(x.profit_margin * 1000) / 10) + '%' : '—';
    return '<div class="bs-row">' +
      '<span class="bs-name" title="' + (x.name || '') + '">' + (x.name || '—') + '</span>' +
      '<div class="bs-bar"><div class="bs-fill" style="width:' + Math.round(r * 100) + '%"></div></div>' +
      '<span class="bs-ratio">' + (Math.round(r * 1000) / 10) + '%</span>' +
      '<span class="bs-margin">毛利 ' + pm + '</span>' +
      '</div>';
  }).join('');
  var minorCount = segs.length - main.length;
  // 联动 INDUSTRY_DATA 给出行业判断
  var ind = (typeof INDUSTRY_DATA !== 'undefined' && INDUSTRY_DATA[s.symbol]) ? INDUSTRY_DATA[s.symbol] : null;
  var headJudge = '基于 ' + (bs.report_date || '最新') + ' 年报真实营收拆分，公司「主业」为「' + (top ? top.name : '—') + '」';
  var tailJudge = '';
  if (ind) {
    tailJudge = '结合行业标签「' + ind.industry + '」（阶段：' + ind.phase + '），' +
      (topRatio >= 0.5 ? '主业景气度为该股核心变量。' : '需分板块评估各自景气，整体受多行业共同影响。');
  }
  return '<div class="cap-sub-label">业务板块构成与行业判断 ' +
      '<span class="src-tag">' + (useInd ? '真实·营收拆分' : '真实·产品拆分') + '</span></div>' +
    '<div class="bs-verdict ' + vcls + '">' + verdict + '（主业占比 ' + (Math.round(topRatio * 1000) / 10) + '% · HHI ' + (Math.round(hhi * 1000) / 10) + '）</div>' +
    '<div class="bs-judge">' + headJudge + '。' + tailJudge + '</div>' +
    '<div class="bs-rows">' + rows + '</div>' +
    (minorCount > 0 ? '<div class="placeholder-empty sm">另有 ' + minorCount + ' 个占比 &lt;1% 的细分板块未列入</div>' : '');
}

// 行业景气度 + 同业对比（真实数据）：行业归属/阶段/锚点 + 样本内指标分位

function renderIndustryCard(s) {
  const ind = (typeof INDUSTRY_DATA !== 'undefined' && INDUSTRY_DATA[s.symbol]) ? INDUSTRY_DATA[s.symbol] : null;
  const industryName = ind ? ind.industry : (s.industry && s.industry.name ? s.industry.name : '—');
  const phase = ind ? ind.phase : '—';
  const phaseCls = ind && ind.phaseCls ? ind.phaseCls : 'neutral';
  const peers = ind && ind.peers ? ind.peers : [];
  const anchors = ind && ind.anchors ? ind.anchors : [];

  const stats = computeSampleStats();
  const metrics = [
    { key: 'pe', label: 'PE(TTM)', val: s.pe_ttm, dist: stats.pe, lowerBetter: true },
    { key: 'roe', label: 'ROE', val: (s.sixgate ? s.sixgate.roe : null), dist: stats.roe, lowerBetter: false },
    { key: 'rg', label: '营收增速', val: (s.sixgate ? s.sixgate.revenue_growth : null), dist: stats.rg, lowerBetter: false },
    { key: 'dr', label: '负债率', val: (s.sixgate ? s.sixgate.debt_ratio : null), dist: stats.dr, lowerBetter: true }
  ];
  let cmp = '<div class="ind-cmp">';
  metrics.forEach(function (m) {
    if (m.val == null || !m.dist || m.dist.n < 2) {
      cmp += '<div class="ind-cmp-row"><span class="ind-cmp-label">' + m.label + '</span><span class="ind-cmp-val">—</span></div>';
      return;
    }
    const pct = percentileRank(m.dist.sorted, m.val);
    const higher = m.lowerBetter ? pct <= 50 : pct >= 50;
    const rel = m.lowerBetter
      ? (pct <= 25 ? '低于 75% 样本（低估位）' : pct <= 50 ? '低于半数样本' : pct <= 75 ? '高于半数样本' : '高于 75% 样本（高位）')
      : (pct >= 75 ? '高于 75% 样本（领先）' : pct >= 50 ? '高于半数样本' : pct >= 25 ? '低于半数样本' : '低于 75% 样本（落后）');
    const valTxt = m.key === 'pe' ? fmtNum(m.val) : fmtNum(m.val) + '%';
    cmp += '<div class="ind-cmp-row">' +
      '<span class="ind-cmp-label">' + m.label + '</span>' +
      '<span class="ind-cmp-val">' + valTxt + '</span>' +
      '<div class="ind-cmp-bar"><div class="ind-cmp-fill ' + (higher ? 'fav' : 'unfav') + '" style="width:' + Math.round(pct) + '%"></div></div>' +
      '<span class="ind-cmp-rel ' + (higher ? 'fav' : 'unfav') + '">' + rel + '</span>' +
    '</div>';
  });
  cmp += '</div>';

  const peerTags = peers.length
    ? peers.map(function (p) { return '<span class="metric-tag">' + p + '</span>'; }).join(' ')
    : '<div class="placeholder-empty sm">暂无同业标杆标签</div>';

  const anchorHtml = anchors.length
    ? '<div class="cap-sub-label">行业增长锚点（真实·已溯源）</div>' +
      '<div class="ind-anchors">' + anchors.map(function (a) {
        return '<div class="ind-anchor"><span class="ind-anchor-year">' + a.year + '</span>' +
          '<span class="ind-anchor-text">' + a.text + '</span>' +
          '<span class="ind-anchor-src">— ' + a.src + '</span></div>';
      }).join('') + '</div>'
    : '<div class="cap-sub-label">行业增长锚点</div><div class="placeholder-empty sm">行业增长数据待接入真实数据源（如 westockdata 板块行情）</div>';

  return '<div class="panel-card" id="fundIndustryCard">' +
    '<div class="panel-card-title">行业赛道 · 趋势与同业</div>' +
    '<div class="ind-head"><span class="ind-name">' + industryName + '</span>' +
      '<span class="ind-phase phase-' + phaseCls + '">' + phase + '</span></div>' +
    renderBizSegments(s) +
    '<div class="cap-sub-label">同业标杆（真实公司；指标以样本内对比为准）</div>' +
    '<div class="ind-peers">' + peerTags + '</div>' +
    anchorHtml +
    '<div class="cap-sub-label">样本内相对位置（全部自选股真实指标分位，共 ' + allStocks.length + ' 只）</div>' +
    cmp +
    '<div class="note">分位基于 allStocks 真实 pe_ttm / sixgate 计算，反映个股在样本中的相对贵贱/强弱，非全市场分位。</div>' +
  '</div>';
}

// 计算样本（allStocks）关键指标分布，供同业横向对比

function renderPolicyPlaceholder(s) {
  const pol = s.policy || null;
  const hasTimeline = pol && pol.timeline && pol.timeline.length > 0;
  const ind = (typeof INDUSTRY_DATA !== 'undefined' && INDUSTRY_DATA[s.symbol]) ? INDUSTRY_DATA[s.symbol] : null;
  let body = '<div class="cap-sub-label">政策事件时间线</div>';
  if (hasTimeline) {
    body += pol.timeline.map(function (ev) {
      return '<div class="policy-item"><span class="policy-date">' + (ev.date || '') + '</span><span class="policy-text">' + (ev.text || '') + '</span></div>';
    }).join('');
  } else {
    body += '<div class="placeholder-empty sm">该个股暂无政策事件时间线数据（行业政策环境见「行业赛道」卡）</div>';
  }
  // 政策倾向：仅在确有真实研判时展示，否则诚实标注未单独评估（不暴露内部槽位名）
  let stanceHTML;
  if (pol && pol.stance && pol.stance !== '中性') {
    stanceHTML = '<div class="cap-sub-label">政策倾向</div><span class="stance-tag stance-' + pol.stance + '">' + pol.stance + '</span>';
  } else {
    stanceHTML = '<div class="cap-sub-label">政策倾向</div><span class="stance-tag stance-中性">中性</span>' +
      '<div class="cap-sub-label" style="margin-top:4px">未单独评估个股政策倾向（离线原型未接入个股级政策研判）</div>';
  }
  // 关联行业阶段（真实数据锚点，指向行业赛道卡的增长锚点）
  let indHTML = '';
  if (ind && ind.phase) {
    indHTML = '<div class="cap-sub-label" style="margin-top:8px">关联行业阶段</div>' +
      '<span class="ind-phase ind-phase-' + (ind.phaseCls || 'neutral') + '">' + ind.phase + '</span>' +
      '<div class="cap-sub-label" style="margin-top:4px">政策驱动因素见「行业赛道」卡的增长锚点</div>';
  }
  return '<div class="panel-card" id="fundPolicyCard"><div class="panel-card-title">政策分析</div>' + body + stanceHTML + indHTML + '</div>';
}

// ============================================================================
// ============================================================================
// 情绪面模块（合并原「情绪面」+「舆论面」：反馈市场各方面对此个股的情绪与热度）
// 数据：s.news / s.heat（个股对象） + window.OPINION_DATA[symbol]（舆论样本） + s.opinion（用户覆盖/标注）
// 颜色语义：看多·利好·乐观 = 红(--up)，看空·利空·悲观 = 绿(--down)（与「涨红跌绿」一致）
// ============================================================================

// 归一化情绪标签 → 利好/利空/中性（兼容 s.news 的 正面/负面 与 OPINION_DATA 的 利好/利空）

registerDetailTab('fund', '基本面', renderFundamentalPanel);
