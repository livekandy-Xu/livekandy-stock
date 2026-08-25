// ============= 情绪面面板 (panels_sent.js) =============
// 从 panels.js 拆出：舆情/社媒/雷达/管理言论。依赖 panels.js 共享层。
// 加载顺序：panels.js 之后、app.js 之前。本文件在加载时自注册 'sent' Tab。

function normSent(x) {
  if (x === '利好' || x === '正面') return '利好';
  if (x === '利空' || x === '负面') return '利空';
  return '中性';
}

// 合并多源数据：个股对象 s + 舆论样本 OPINION_DATA + 用户覆盖 s.opinion

// 合并多源数据：个股对象 s + 实时抓取 s.news/s.heat + 用户覆盖 s.opinion。
// T2/T3/T4（数据层审计整改）：维度数据全面接入真实管线，移除对离线样本 OPINION_DATA、
// 以及 HEAT_DATA 作为「雷达维度源」的依赖。OPINION_DATA 不再作为任何维度的喂入源；
// HEAT_DATA 仅用于「热度总览」卡片展示（真实换手率/成交量快照），雷达「成交活跃度」维度
// 已由 TURNOVER_5Y 派生。A/H 唯一差异=数据源不同（港股走腾讯源），绝不对个股特判。
function getSentimentData(s) {
  var ov = s.opinion || null;
  var sh = s.heat || null;
  // 热度序列：优先实时抓取 s.heat，其次 HEAT_DATA（真实东财换手率/成交量/人气榜快照）。
  // 注意：HEAT_DATA 仅用于「热度总览」卡片；雷达「成交活跃度」维度见 computeSentimentDimensions（改由 TURNOVER_5Y 派生）。
  var HD = (typeof HEAT_DATA !== 'undefined' && HEAT_DATA[s.symbol]) ? HEAT_DATA[s.symbol] : null;
  // T3：新闻情绪维度源 = 实时抓取 s.news（利好/利空极性由后端/NEWS_COUNT 承载）。
  //     不再回退到 OPINION_DATA[s].news 手写样本（避免维度参差、避免以样本冒充全量）。
  var news = (s.news && s.news.length) ? s.news : [];
  var heat = null;
  if (sh || HD) {
    var bh = (sh && typeof sh === 'object') ? sh : {};
    heat = {
      xueqiu: bh.xueqiu || null,
      guba: bh.guba || null,
      // 异常放量日：优先用真实成交量序列实时计算（修复此前快照字段恒为空的缺陷）
      anomalies: (HD && HD.volTrend && HD.volTrend.length >= 8) ? computeVolumeAnomalies(HD.volTrend) : (bh.anomalies || []),
      // 真实数据源（东方财富 人气榜 + 历史日K 成交量/换手率）
      rank: (HD && HD.rank != null) ? HD.rank : (sh && sh.rank != null ? sh.rank : null),
      rankChg: (HD && HD.rankChg != null) ? HD.rankChg : null,
      rankChgStage: (HD && HD.rankChgStage != null) ? HD.rankChgStage : null,
      turnoverTrend: (HD && HD.turnoverTrend && HD.turnoverTrend.length) ? HD.turnoverTrend : null,
      volTrend: (HD && HD.volTrend && HD.volTrend.length) ? HD.volTrend : null,
      avgTurnover: (HD && HD.avgTurnover != null) ? HD.avgTurnover : null,
      realHeat: !!(HD && (HD.turnoverTrend || HD.rank != null))
    };
  }
  // T3：情绪趋势分值由新闻极性派生（NEWS_COUNT / s.news 利好利空），不再读 OPINION_DATA.sentiment。
  var trendScore = sentimentScoreFromNews(s.symbol);
  var sentiment = (trendScore != null) ? { score: trendScore, derived: true } : null;
  // T2：研报评级维度源 = RESEARCH_REPORTS（真实管线，含港股脱水评级，textKind 维持 dehydrated），
  //     不再读 OPINION_DATA[s].reports（仅 6 股手写样本，含 09988 不含 00700）。
  var reports = [];
  var rr = (typeof RESEARCH_REPORTS !== 'undefined' && RESEARCH_REPORTS.bySymbol && RESEARCH_REPORTS.bySymbol[s.symbol]) ? RESEARCH_REPORTS.bySymbol[s.symbol] : null;
  if (rr && rr.reports && rr.reports.length) reports = rr.reports;
  var events = [];
  // 名人言论：真实数据源 = key_persons（关键人物）+ exec_remarks（新闻提及）+ 用户自录（celebrity.js）。
  // 不读取任何（示例）假样本，所有股票走同一真实通道，绝不以 A 股口径冒充港股。
  var celebrity = [];
  var userMarks = (ov && ov.userMarks) || {};
  return { sentiment: sentiment, news: news, heat: heat, reports: reports, events: events, celebrity: celebrity, userMarks: userMarks };
}

// 极性 → 0-100（看多/利好偏红、看空/利空偏绿）

function sentScoreFromPolar(bull, bear, total) {
  if (!total) return null;
  return Math.round(50 + (bull - bear) / total * 50);
}

// 热度序列的"当前活跃度"0-100：取末值在区间内的相对位置

function heatLevel(values) {
  if (!Array.isArray(values) || values.length < 2) return null;
  var mn = Math.min.apply(null, values), mx = Math.max.apply(null, values);
  if (mx === mn) return 60;
  var last = values[values.length - 1];
  return Math.round((last - mn) / (mx - mn) * 100);
}

// T3：情绪趋势分值 —— 由新闻极性派生（NEWS_COUNT / 实时 s.news 的利好/利空）；
//     算法透明、可复现：统计利好(bull)/利空(bear) 净多空映射到 0-100（50=中性），
//     中性与无极性条目计入 total 但不偏多空；无任何极性数据则诚实返回 null（维度标 GAP，绝不编造）。
function sentimentScoreFromNews(sym) {
  if (!sym) return null;
  var bull = 0, bear = 0, neu = 0, total = 0;
  // ① 优先 NEWS_COUNT.bySymbol[sym].items 的 polarity / sentiment 极性字段
  //   （fetch 若产出极性，或单测桩注入；仅看字段，不按 A/H 或个股分叉）。
  var nc = (typeof NEWS_COUNT !== 'undefined' && NEWS_COUNT && NEWS_COUNT.bySymbol) ? NEWS_COUNT.bySymbol[sym] : null;
  var ncItems = (nc && Array.isArray(nc.items)) ? nc.items : [];
  for (var i = 0; i < ncItems.length; i++) {
    var p = ncItems[i];
    var raw = p && (p.sentiment || p.polarity);
    if (!raw) continue;
    var x = normSent(String(raw).replace('pos', '利好').replace('neg', '利空').replace('neu', '中性'));
    if (x === '利好') bull++; else if (x === '利空') bear++; else neu++;
    total++;
  }
  // ② 退一步：全局个股 news（运行时后端抓取，含 .sentiment 利好/利空/中性）
  if (total === 0 && typeof allStocks !== 'undefined' && allStocks) {
    var sObj = null;
    for (var k = 0; k < allStocks.length; k++) {
      if (allStocks[k] && allStocks[k].symbol === sym) { sObj = allStocks[k]; break; }
    }
    if (!sObj && typeof REAL_STOCK_DATA !== 'undefined' && REAL_STOCK_DATA) {
      for (var m = 0; m < REAL_STOCK_DATA.length; m++) {
        if (REAL_STOCK_DATA[m] && REAL_STOCK_DATA[m].symbol === sym) { sObj = REAL_STOCK_DATA[m]; break; }
      }
    }
    if (sObj && sObj.news && sObj.news.length) {
      for (var j = 0; j < sObj.news.length; j++) {
        var ns = sObj.news[j] && sObj.news[j].sentiment;
        if (!ns) continue;
        var x2 = normSent(ns);
        if (x2 === '利好') bull++; else if (x2 === '利空') bear++; else neu++;
        total++;
      }
    }
  }
  if (total === 0) return null;                 // 无任何极性数据 → 诚实 GAP
  if (bull === 0 && bear === 0) return 50;       // 仅中性数据 → 中性分（非 GAP，诚实标注无方向）
  return Math.round(50 + (bull - bear) / total * 50);
}

// T4：成交活跃度分值 —— 由真实管线 TURNOVER_5Y（5 年换手率日序列）派生，全量含港股。
//     口径：近 30 日平均换手率在自身 5 年分布区间 [min,max] 内的相对位置映射为 0-100 活跃度水平；
//     与「换手率分位」维（rankPct 百分位）口径不同但同源，可并存不冲突。缺失则返回 null（维度标 GAP）。
function activityScoreFromTurnover(sym) {
  if (!sym) return null;
  var st = turnover5yStats(sym);
  if (!st || !st.available || st.rankPct == null) return null;
  if (st.min == null || st.max == null || st.max <= st.min) return Math.round(st.rankPct); // 退化情形用分位兜底
  var rows = st.rows || [];
  var tail = rows.slice(Math.max(0, rows.length - 30));
  if (!tail.length) return Math.round(st.rankPct);
  var sum = 0;
  for (var i = 0; i < tail.length; i++) sum += tail[i].t;
  var avg = sum / tail.length;
  var score = (avg - st.min) / (st.max - st.min) * 100;
  return Math.round(Math.max(0, Math.min(100, score)));
}

// T6：维度对象工厂 + GAP 标记。固定维度集，缺源即标 gap=true（score=null），绝不隐藏轴。
function mkSentDim(key, label, type, score, gapReason) {
  return { key: key, label: label, type: type, score: score, gap: !!gapReason, gapReason: gapReason || null };
}

// T6：维度 provenance hover 文案（源 + 获取时间）。复用 DATA_META.generatedAt / rtLastFetched。
function sentDimProvenance(d, sym) {
  var srcs = {
    news: '新闻极性（EastMoney·实时抓取）',
    report: '研报评级（东方财富/腾讯自选股·RESEARCH_REPORTS）',
    celeb: '名人言论（关键人物/新闻提及）',
    trend: '情绪趋势（NEWS_COUNT 极性派生）',
    activity: '成交活跃度（TURNOVER_5Y 换手率）',
    turnover5y: '换手率分位（TURNOVER_5Y）',
    gubaFocus: '股吧热度（东财股吧·A股专属）',
    gubaScore: '股吧评分（东财股吧·A股专属）',
    gubaInst: '机构参与度（东财股吧·A股专属）',
    manual: '我的研判（用户录入）'
  };
  var src = srcs[d.key] || '数据源';
  var t = (typeof DATA_META !== 'undefined' && DATA_META && DATA_META.generatedAt) ? DATA_META.generatedAt : '';
  if (d.key === 'report' && typeof rtLastFetched === 'function') {
    var lf = rtLastFetched(sym);
    if (lf) t = lf;
  }
  return '源：' + src + (t ? ' · 获取 ' + t : '') + (d.gap ? ' · 状态：GAP（' + (d.gapReason || '源不可达') + '）' : '');
}

// T6：把 provenance 文案挂到维度对象上（供雷达 chip / 明细悬浮展示）。
function withProv(d, sym) { d.prov = sentDimProvenance(d, sym); return d; }

// T6：维度 GAP 徽标复用 provenance_ui.js::hxRenderGap（缺源即「数据待补充」），
//     以 inline 形态嵌入雷达维度 chip；并存 provenance 文案供悬浮。
function sentDimGapBadge(d) {
  if (typeof hxRenderGap === 'function') {
    return hxRenderGap([d.label], { inline: true, note: d.gapReason || '源不可达' });
  }
  return '<span class="sent-dim-gap-badge">—/GAP</span>';
}

// 异常放量日：成交量相对其前序滚动均线（最多 20 日、至少 5 日）放大 >= 2.0 倍。
// 用真实 volume 序列实时计算，避免依赖快照里的静态字段（此前快照 anomalies 恒为空）。

function computeVolumeAnomalies(vol) {
  if (!Array.isArray(vol) || vol.length < 8) return [];
  var out = [];
  for (var i = 6; i < vol.length; i++) {
    var win = Math.min(20, i);            // 取前 win 日做基线
    if (win < 5) continue;
    var sum = 0;
    for (var j = i - win; j < i; j++) sum += vol[j];
    var ma = sum / win;
    if (ma > 0 && vol[i] >= 2.0 * ma) out.push(i);
  }
  return out;
}

// ============= 5 年换手率 · 成交额 · 热度（情绪面） =============
// 数据：js/turnover_5y.js 全局 TURNOVER_5Y[symbol]，只承载**事实**
//       （daily[i] = { d 交易日, t 换手率%, a 成交额（原始元，缺失为 null） } / 流通股快照 / 来源 / 区间）。
// 分位数、当前分位 rank、冷热判定、亿元换算等一切派生与结论都在本文件运行时计算：
//       透明、可重算、可被 QA 用同一口径独立复核，数据文件里不预置任何结论。
// 语义约束：换手率与成交额都是**关注度/活跃度**（热度），不是多空方向。
//       只有「换手率分位」作为 type:'heat' 维度接入综合热度；成交额与换手率量纲不同，
//       不进任何加权评分，仅作并列展示与热度参考。

// 属性/文本转义（卡片自包含，不依赖 panels.js 的 opEsc，便于沙箱单测）

function to5yEsc(v) {
  return String(v == null ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// 线性插值分位数（与 numpy 默认 'linear' 口径一致）。sorted 必须已升序。

function to5yQuantile(sorted, q) {
  if (!Array.isArray(sorted) || !sorted.length) return null;
  if (sorted.length === 1) return sorted[0];
  var qq = q < 0 ? 0 : (q > 1 ? 1 : q);
  var pos = (sorted.length - 1) * qq;
  var lo = Math.floor(pos), hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

// 百分位 rank：v 在样本中的位置（0-100）。
// 口径 = (严格小于 v 的个数 + 等于 v 的个数 / 2) / n × 100（中位秩），避免端点被强行钉在 0/100。

function to5yRankPct(values, v) {
  if (!Array.isArray(values) || !values.length || v == null || !isFinite(v)) return null;
  var lt = 0, eq = 0;
  for (var i = 0; i < values.length; i++) {
    if (values[i] < v) lt++;
    else if (values[i] === v) eq++;
  }
  return (lt + eq / 2) / values.length * 100;
}

// 冷热判定（阈值写在这里，卡片与热度维度共用同一口径）

function to5yHeatLevel(rankPct) {
  if (rankPct == null) return { text: '—', cls: 'mid' };
  if (rankPct >= 80) return { text: '偏热', cls: 'hot' };
  if (rankPct < 20) return { text: '冷', cls: 'cold' };
  return { text: '中性', cls: 'mid' };
}

// 成交额格式化：原始元 → 「X.XX亿元 / 亿港元」。缺失 / 0 / 非有限值一律「—」，绝不编造。

function to5yAmt(v, unit) {
  if (v == null || typeof v !== 'number' || !isFinite(v) || v <= 0) return '—';
  return (v / 1e8).toFixed(2) + (unit || '亿元');
}

// 成交额计价单位：A 股人民币、港股港元（源站原币种，不做汇率换算）

function to5yAmtUnit(market) {
  return market === 'hk' ? '亿港元' : '亿元';
}

// 均匀抽稀出的下标（只影响绘图密度，分位/rank 一律用全量样本计算）

function to5ySampleIdx(n, maxPts) {
  if (n <= maxPts) {
    var all = [];
    for (var i = 0; i < n; i++) all.push(i);
    return all;
  }
  var out = [], step = (n - 1) / (maxPts - 1);
  for (var k = 0; k < maxPts; k++) out.push(Math.round(k * step));
  out[out.length - 1] = n - 1;
  return out;
}

// 读取事实 + 现场派生：卡片与热度维度的唯一入口

function turnover5yStats(symbol) {
  var store = (typeof TURNOVER_5Y !== 'undefined' && TURNOVER_5Y) ? TURNOVER_5Y : null;
  var e = (store && symbol) ? store[symbol] : null;
  if (!e || !Array.isArray(e.daily) || e.daily.length < 2) {
    return { available: false, entry: e || null };
  }
  var rows = e.daily.filter(function (r) { return r && r.t != null && Number.isFinite(r.t); });
  if (rows.length < 2) return { available: false, entry: e };

  var values = rows.map(function (r) { return r.t; });
  var sorted = values.slice().sort(function (a, b) { return a - b; });
  var last = rows[rows.length - 1];
  var rankPct = to5yRankPct(values, last.t);

  // —— 成交额（右轴副线）：与换手率同源同行，用行下标 i 与主线共享 X 轴，逐日严格对齐。
  //    某日源站无成交额（a=null/0）时直接跳过该点，既不插值也不补零，UI 显示「—」。
  var amtPts = [];
  for (var i = 0; i < rows.length; i++) {
    var av = rows[i].a;
    if (av != null && Number.isFinite(av) && av > 0) amtPts.push({ i: i, d: rows[i].d, a: av });
  }
  var amtValues = amtPts.map(function (p) { return p.a; });
  var amtSorted = amtValues.slice().sort(function (a, b) { return a - b; });
  var amtAvailable = amtPts.length >= 2;
  var amtSum = 0;
  for (var k = 0; k < amtValues.length; k++) amtSum += amtValues[k];
  var amtLast = amtAvailable ? amtPts[amtPts.length - 1] : null;

  return {
    available: true,
    entry: e,
    market: e.market || 'a',
    amtUnit: to5yAmtUnit(e.market),
    rows: rows,
    values: values,
    p25: to5yQuantile(sorted, 0.25),
    p50: to5yQuantile(sorted, 0.50),
    p75: to5yQuantile(sorted, 0.75),
    min: sorted[0],
    max: sorted[sorted.length - 1],
    last: last,
    rankPct: rankPct,
    level: to5yHeatLevel(rankPct),
    // 成交额：分位 / 均值 / 峰值全部按其自身真实序列现场计算，不硬编码、不复用换手率结论
    amtPts: amtPts,
    amtValues: amtValues,
    amtAvailable: amtAvailable,
    amtDays: amtPts.length,
    amtP25: amtAvailable ? to5yQuantile(amtSorted, 0.25) : null,
    amtP50: amtAvailable ? to5yQuantile(amtSorted, 0.50) : null,
    amtP75: amtAvailable ? to5yQuantile(amtSorted, 0.75) : null,
    amtMin: amtAvailable ? amtSorted[0] : null,
    amtMax: amtAvailable ? amtSorted[amtSorted.length - 1] : null,
    amtAvg: amtAvailable ? amtSum / amtValues.length : null,
    amtLast: amtLast,
    amtRankPct: amtAvailable ? to5yRankPct(amtValues, amtLast.a) : null,
    floatSnap: e.floatSnap || null,
    src: e.src || '',
    range: e.range || { from: rows[0].d, to: last.d, days: rows.length }
  };
}

// 双轴折线（内联 SVG）：
//   左轴 = 换手率%（主线 + 25/75 分位带 + 中位线 + 当前值标注）
//   右轴 = 成交额（亿，副线 + 当前值标注）
// 两条线共用同一 X 轴（行下标），成交额缺失日直接断点，不插值。

function turnover5ySVG(st) {
  var W = 680, H = 268, PL = 50, PR = 58, PT = 16, PB = 30;
  var plotW = W - PL - PR, plotH = H - PT - PB;
  var rows = st.rows, n = rows.length;
  // 换手率全量样本（用于逐点分位计算；与抽稀绘图点无关）
  var values = rows.map(function (r) { return r.t; });

  // 左轴范围：换手率样本 ∪ 分位带，下沿收到 0，上沿留 8% 余量
  var lo = Math.min(st.min, st.p25);
  var hi = Math.max(st.max, st.p75);
  var span = hi - lo;
  if (!(span > 0)) span = Math.abs(hi) || 1;
  var yMin = Math.max(0, lo - span * 0.06);
  var yMax = hi + span * 0.08;
  var yRange = (yMax - yMin) || 1;

  // 右轴范围：0 ~ 成交额峰值 ×1.08（金额天然以 0 为基准，故不做下沿裁剪）
  var aTop = (st.amtAvailable && st.amtMax > 0) ? st.amtMax * 1.08 : 1;

  function X(i) { return PL + (n === 1 ? plotW / 2 : i / (n - 1) * plotW); }
  function Y(v) { return PT + (1 - (v - yMin) / yRange) * plotH; }
  function YA(v) { return PT + (1 - v / aTop) * plotH; }

  // ① 分位带（P25–P75）+ 中位线（均属左轴/换手率）
  var yb1 = Y(st.p75), yb2 = Y(st.p25);
  var band = '<rect class="to5y-band" x="' + PL.toFixed(1) + '" y="' + yb1.toFixed(1) +
    '" width="' + plotW.toFixed(1) + '" height="' + Math.max(1, yb2 - yb1).toFixed(1) +
    '" fill="#E8A33D" fill-opacity="0.14"/>';
  var med = '<line class="to5y-med" x1="' + PL.toFixed(1) + '" y1="' + Y(st.p50).toFixed(1) +
    '" x2="' + (PL + plotW).toFixed(1) + '" y2="' + Y(st.p50).toFixed(1) +
    '" stroke="#C08A3E" stroke-width="1" stroke-dasharray="5 4"/>';

  // ② 左右双 Y 轴刻度（4 档共用同一批网格线：第 g 档位于自底 g/3 高度处）
  var yAxis = '';
  for (var g = 0; g <= 3; g++) {
    var frac = g / 3;
    var yy = PT + (1 - frac) * plotH;
    yAxis += '<line x1="' + PL + '" y1="' + yy.toFixed(1) + '" x2="' + (PL + plotW).toFixed(1) +
      '" y2="' + yy.toFixed(1) + '" stroke="#EFEBE1" stroke-width="1"/>' +
      '<text class="to5y-ax-l" x="' + (PL - 6) + '" y="' + (yy + 3.5).toFixed(1) +
      '" text-anchor="end" font-size="10" fill="#C0392B">' + (yMin + yRange * frac).toFixed(2) + '%</text>';
    // 右轴：成交额（亿）。源不可用时刻度写「—」，不画假数字
    var rTxt = st.amtAvailable ? (aTop * frac / 1e8).toFixed(2) + '亿' : '—';
    yAxis += '<text class="to5y-ax-r" x="' + (PL + plotW + 6).toFixed(1) + '" y="' + (yy + 3.5).toFixed(1) +
      '" text-anchor="start" font-size="10" fill="#2F6DB4">' + rTxt + '</text>';
  }

  // ③ X 轴年份刻度（年份切换处打点）
  var xAxis = '', prevYear = '';
  for (var i = 0; i < n; i++) {
    var yr = String(rows[i].d).slice(0, 4);
    if (yr !== prevYear) {
      if (prevYear !== '') {
        xAxis += '<line x1="' + X(i).toFixed(1) + '" y1="' + PT + '" x2="' + X(i).toFixed(1) +
          '" y2="' + (PT + plotH).toFixed(1) + '" stroke="#EFEBE1" stroke-width="1"/>';
      }
      xAxis += '<text x="' + X(i).toFixed(1) + '" y="' + (H - 10) +
        '" text-anchor="middle" font-size="10" fill="#9A9287">' + yr + '</text>';
      prevYear = yr;
    }
  }

  // ④ 换手率主线（抽稀仅为绘图密度，分位统计仍用全量）
  var idx = to5ySampleIdx(n, 520);
  var mainPts = idx.map(function (i) { return X(i).toFixed(1) + ',' + Y(rows[i].t).toFixed(1); }).join(' ');
  var mainLine = '<polyline class="to5y-line" points="' + mainPts +
    '" fill="none" stroke="#C0392B" stroke-width="1.4" stroke-linejoin="round"/>';

  // ⑤ 成交额副线（右轴）：源可得才画；不可得就是没有这条线，不猜不补
  var amtLine = '';
  if (st.amtAvailable) {
    var m = st.amtPts.length;
    var aidx = to5ySampleIdx(m, 520);
    var aPts = aidx.map(function (k) {
      var p = st.amtPts[k];
      return X(p.i).toFixed(1) + ',' + YA(p.a).toFixed(1);
    }).join(' ');
    amtLine = '<polyline class="to5y-amt" points="' + aPts +
      '" fill="none" stroke="#2F6DB4" stroke-width="1.1" stroke-opacity="0.78" stroke-linejoin="round"/>';
  }

  // ⑦ 逐点悬停：主线（换手率）抽稀点 + 副线（成交额）抽稀点各带透明命中圈，
  //    data-tip 显示 时间 / 换手率 / 分位（成交额另含金额 / 成交额分位）。
  //    解决此前仅末点有 tooltip、鼠标移到图表中段无反馈的问题。
  var hitCircles = '';
  idx.forEach(function (i) {
    var r = rows[i];
    var rp = to5yRankPct(values, r.t);
    hitCircles += '<circle cx="' + X(i).toFixed(1) + '" cy="' + Y(r.t).toFixed(1) +
      '" r="7" fill="transparent" data-tip="' +
      to5yEsc(r.d + ' 换手率 ' + r.t.toFixed(2) + '% · ' + rp.toFixed(0) + '分位') + '"/>';
  });
  if (st.amtAvailable) {
    var m2 = st.amtPts.length;
    var aidx2 = to5ySampleIdx(m2, 520);
    aidx2.forEach(function (k) {
      var p = st.amtPts[k];
      var arp = to5yRankPct(st.amtValues, p.a);
      hitCircles += '<circle cx="' + X(p.i).toFixed(1) + '" cy="' + YA(p.a).toFixed(1) +
        '" r="7" fill="transparent" data-tip="' +
        to5yEsc(p.d + ' 成交额 ' + to5yAmt(p.a, st.amtUnit) + ' · ' + arp.toFixed(0) + '分位') + '"/>';
    });
  }

  // ⑧ 全高命中列（悬停读数）：鼠标在绘图区任意高度时，按横轴日期显示该日全部数据
  //    （换手率 + 5年分位 + 成交额/成交额分位）。列按抽稀点平铺覆盖整个绘图区宽度；
  //    成交额按行下标对齐换手率当日值，缺失日标「—」，不插值不编造。
  var amtByI = {};
  if (st.amtAvailable) st.amtPts.forEach(function (p) { amtByI[p.i] = p; });
  var colW = idx.length ? plotW / idx.length : plotW;
  var colHits = idx.map(function (i) {
    var r = rows[i];
    var rp = to5yRankPct(values, r.t);
    var cx = X(i);
    var rx = Math.max(PL, Math.min(cx - colW / 2, PL + plotW - colW));
    var lines = [r.d, '换手率：' + r.t.toFixed(2) + '% · ' + rp.toFixed(0) + '分位'];
    var ap = amtByI[i];
    lines.push('成交额：' + (ap
      ? to5yAmt(ap.a, st.amtUnit) + ' · ' + to5yRankPct(st.amtValues, ap.a).toFixed(0) + '分位'
      : '—'));
    return '<rect x="' + rx.toFixed(1) + '" y="' + PT + '" width="' + Math.max(1, colW).toFixed(1)
      + '" height="' + plotH + '" fill="transparent" class="svg-colhit" data-tip="'
      + to5yEsc(lines.join('\n')) + '"/>';
  }).join('');

  // ⑥ 当前值标注（换手率红点 + 成交额蓝点，各自锚在自己的轴上）
  var cx = X(n - 1), cy = Y(st.last.t);
  var cur = '<line x1="' + cx.toFixed(1) + '" y1="' + PT + '" x2="' + cx.toFixed(1) + '" y2="' +
    (PT + plotH).toFixed(1) + '" stroke="#C0392B" stroke-width="1" stroke-dasharray="3 3" stroke-opacity="0.5"/>' +
    '<circle class="to5y-cur" cx="' + cx.toFixed(1) + '" cy="' + cy.toFixed(1) +
    '" r="4" fill="#C0392B" stroke="#fff" stroke-width="1.5" data-tip="' +
    to5yEsc(st.last.d + ' 换手率 ' + st.last.t.toFixed(2) + '%') + '"/>';
  if (st.amtAvailable) {
    cur += '<circle class="to5y-amt-cur" cx="' + X(st.amtLast.i).toFixed(1) + '" cy="' + YA(st.amtLast.a).toFixed(1) +
      '" r="3.5" fill="#2F6DB4" stroke="#fff" stroke-width="1.5" data-tip="' +
      to5yEsc(st.amtLast.d + ' 成交额 ' + to5yAmt(st.amtLast.a, st.amtUnit)) + '"/>';
  }

  return '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" height="' + H + '" class="to5y-svg" role="img" ' +
    'aria-label="近5年换手率（左轴）与成交额（右轴）走势，含换手率25至75分位带">' +
    band + yAxis + xAxis + med + mainLine + amtLine + cur + hitCircles + colHits + '</svg>';
}

// 5 年换手率卡片（情绪面 · 热度组）

function renderTurnover5yCard(s) {
  var sym = (s && typeof s === 'object') ? s.symbol : s;
  var head = '<div class="panel-card" id="sentTurnover5y">' +
    '<div class="panel-card-title">5年换手率 · 成交额 · 热度 <span class="src-tag">真实数据·日频换手率+成交额</span></div>';
  var st = turnover5yStats(sym);

  if (!st.available) {
    var gap = (typeof hxRenderGap === 'function')
      ? hxRenderGap(['5年换手率日序列', '5年成交额日序列'], { note: '运行 py-backend/fetch_turnover_5y.py 生成 js/turnover_5y.js 后即可展示' })
      : '<div class="to5y-note">5年换手率/成交额日序列尚未生成（运行 py-backend/fetch_turnover_5y.py）</div>';
    return head + gap + '</div>';
  }

  var snap = st.floatSnap || {};
  var unit = st.amtUnit;
  var srcText = st.src + ' · 快照 ' + (snap.asOf || st.range.to);
  var provSrc = {
    type: 'market',
    ref: st.src,
    date: snap.asOf || st.range.to,
    confidence: 'high'
  };
  var provHTML = (typeof hxProvTag === 'function') ? hxProvTag(provSrc) : '';

  // ① 换手率（左轴）：热度主信号 —— 分位 badge + 末值 + 5 年分位带阈值
  var lvl = st.level;
  var summary =
    '<div class="to5y-summary">' +
      '<span class="to5y-badge ' + lvl.cls + '">当前 ' + st.rankPct.toFixed(0) + '% 分位 · ' + lvl.text + '</span>' +
      '<span class="metric-ph-val">换手率末值 ' + st.last.t.toFixed(2) + '%（' + to5yEsc(st.last.d) + '）</span>' +
      '<span class="metric-ph-val">5年分位 P25 ' + st.p25.toFixed(2) + '% · 中位 ' + st.p50.toFixed(2) +
        '% · P75 ' + st.p75.toFixed(2) + '%</span>' +
    '</div>';

  // #7 当前点读数：最新日期的换手率 / 成交额 / 分位一行展示
  var curReadout =
    '<div class="to5y-cur-readout">' +
      '<span class="cap-sub-label">最新读数（' + to5yEsc(st.last.d) + '）</span>' +
      '<span class="metric-ph-val">换手率 <b>' + st.last.t.toFixed(2) + '%</b></span>' +
      '<span class="metric-ph-val">分位 <b>' + st.rankPct.toFixed(0) + '%</b></span>' +
      (st.amtAvailable
        ? '<span class="metric-ph-val">成交额 <b>' + to5yAmt(st.amtLast.a, unit) + '</b>（' + to5yEsc(st.amtLast.d) + ' · ' + st.amtRankPct.toFixed(0) + '% 分位）</span>'
        : '<span class="metric-ph-val">成交额 <b>—</b>（源不可用）</span>') +
    '</div>';

  // ② 成交额（右轴）：并列热度参考 —— 分位 badge 相对其自身 5 年分布，量纲不同故不进加权评分
  var amtBadge = st.amtAvailable
    ? '<span class="to5y-badge amt">成交额 当前 ' + st.amtRankPct.toFixed(0) + '% 分位（相对自身5年分布）</span>'
    : '<span class="to5y-badge amt na">成交额 当前 — 分位（源不可用）</span>';
  var amtSummary =
    '<div class="to5y-summary to5y-amt-summary">' + amtBadge +
      '<span class="metric-ph-val">最新 ' + to5yAmt(st.amtAvailable ? st.amtLast.a : null, unit) +
        (st.amtAvailable ? '（' + to5yEsc(st.amtLast.d) + '）' : '') + '</span>' +
      '<span class="metric-ph-val">5年日均 ' + to5yAmt(st.amtAvg, unit) + '</span>' +
      '<span class="metric-ph-val">峰值 ' + to5yAmt(st.amtMax, unit) + '</span>' +
    '</div>';

  var legend =
    '<div class="to5y-legend">' +
      '<span class="to5y-lg"><i class="to5y-sw main"></i>换手率（左轴·% · 成交量÷流通股）</span>' +
      '<span class="to5y-lg"><i class="to5y-sw amt"></i>成交额（右轴·' + to5yEsc(unit) + '）</span>' +
      '<span class="to5y-lg"><i class="to5y-sw band"></i>换手率 5年 25–75 分位带</span>' +
    '</div>';

  var floatLine =
    '<div class="cap-sub-label">流通股 ' +
      (snap.circ ? (snap.circ / 1e8).toFixed(2) + ' 亿股' : '源不可用') +
      ' · 快照日 ' + to5yEsc(snap.asOf || st.range.to) + '（仅供口径核对，不参与分位计算）</div>';

  // 成交额缺失：诚实标注 + 列出尝试过的源，绝不用估算值冒充
  var amtNote = '';
  if (!st.amtAvailable) {
    var triedList = (st.entry && st.entry.srcTried ? st.entry.srcTried : [])
      .map(function (t) { return t && t.src; }).filter(Boolean);
    amtNote = '<div class="to5y-note">成交额：源不可用' +
      (triedList.length ? '（已尝试：' + to5yEsc(triedList.join('、')) + '）' : '') +
      '。右轴与摘要一律显示「—」，不以成交量×均价等估算口径替代。</div>';
  } else if (st.amtDays < st.rows.length) {
    amtNote = '<div class="to5y-note">成交额覆盖 ' + st.amtDays + ' / ' + st.rows.length +
      ' 个交易日，缺失日在副线上断点处理（不插值、不补零）。</div>';
  }

  var srcNote = '<div class="src-note">数据来源：<b>' + to5yEsc(srcText) + '</b>' +
    ' · 区间 ' + to5yEsc(st.range.from) + ' ~ ' + to5yEsc(st.range.to) +
    '（' + st.rows.length + ' 个交易日，其中含成交额 ' + st.amtDays + ' 日）' +
    ' · 换手率与成交额的分位、当前分位、日均/峰值均由本函数按上述真实样本实时计算，数据文件不预置结论。' +
    provHTML + '</div>' +
    '<div class="mod-refresh-row"><button class="mod-refresh-btn" onclick="refreshModule(\'turnover\', \'' + to5yEsc(sym) + '\', \'' + to5yEsc((s && s.name) || '') + '\', this)">🔄 刷新数据</button>' +
    '<span class="mod-refresh-hint">后端 /api/fetch_turnover（腾讯财经 newfqkline 日频序列重抓）</span></div>';

  return head + summary + curReadout + amtSummary + turnover5ySVG(st) + legend + floatLine + amtNote + srcNote + '</div>';
}

// 计算多维度情绪/热度（方向性维度参与综合评分，热度维度仅展示关注度）

// T6：情绪/热度雷达维度 —— 固定为统一 8 轴集合，绝不因某维度缺源而隐藏轴。
// 顺序固定：新闻情绪 / 研报评级 / 情绪趋势 / 成交活跃度 / 换手率分位 / 股吧热度 / 名人言论 / 我的研判。
// 任一维度源不可达（如港股无东财股吧）时，该轴仍保留：score=null 且 gap=true，渲染为灰色「—/GAP」徽标；
// 源可达但暂无数据（如暂无研报/暂无新闻极性）时，score=null 且 gap=false，渲染为「—」中性占位，亦不隐藏轴。
// A/H 唯一差异=数据源不同，绝不对个股特判（港股走腾讯源、股吧港股恒为 GAP 源侧事实）。
function computeSentimentDimensions(s, sd) {
  var sym = s && s.symbol;
  var dims = [];

  // ① 新闻情绪（sent）：实时抓取 s.news 的利好/利空极性
  var nb = 0, ne = 0;
  if (sd.news && sd.news.length) {
    sd.news.forEach(function (n) {
      var x = normSent(n.sentiment);
      if (x === '利好') nb++; else if (x === '利空') ne++;
    });
  }
  var newsScore = (nb + ne) ? sentScoreFromPolar(nb, ne, nb + ne) : null;
  dims.push(withProv(mkSentDim('news', '新闻情绪', 'sent', newsScore, null), sym));

  // ② 研报评级（sent）：RESEARCH_REPORTS 真实管线（含港股脱水评级，rating 真实可用，textKind 维持 dehydrated）
  var rsum = 0, rcnt = 0;
  if (sd.reports && sd.reports.length) {
    sd.reports.forEach(function (rp) {
      var rt = rp.rating;
      if (rt === '买入' || rt === '增持') rsum += 1;
      else if (rt === '减持' || rt === '卖出') rsum -= 1;
      rcnt++;
    });
  }
  var repScore = rcnt ? Math.round(50 + (rsum / rcnt) * 50) : null;
  dims.push(withProv(mkSentDim('report', '研报评级', 'sent', repScore, null), sym));

  // ③ 情绪趋势（sent）：由新闻极性派生 sentimentScoreFromNews（NEWS_COUNT / 实时 s.news）
  var trendScore = (sd.sentiment && sd.sentiment.score != null) ? sd.sentiment.score : null;
  dims.push(withProv(mkSentDim('trend', '情绪趋势', 'sent', trendScore, null), sym));

  // ④ 成交活跃度（heat）：由 TURNOVER_5Y 近30日换手率相对自身5年分布派生（全量含港股，非 HEAT_DATA 14股快照）
  var actScore = activityScoreFromTurnover(sym);
  dims.push(withProv(mkSentDim('activity', '成交活跃度', 'heat', actScore, null), sym));

  // ⑤ 换手率分位（heat）：当前换手率在自身 5 年分布中的百分位（与 ④ 同源但口径不同，可并存）
  var to5 = turnover5yStats(sym);
  var to5Score = (to5 && to5.available && to5.rankPct != null) ? Math.round(to5.rankPct) : null;
  dims.push(withProv(mkSentDim('turnover5y', '换手率分位', 'heat', to5Score, null), sym));

  // ⑥ 股吧热度（heat）：东财股吧（A股专属）。港股(.HK)无股吧数据 → 诚实 GAP，绝不冒充；
  //     仅单轴（此前 gubaFocus/gubaScore/gubaInst 三轴冗余已合并，消除维度参差根因）。
  var gu = (typeof GUBA_SENTIMENT !== 'undefined' && GUBA_SENTIMENT[sym]) ? GUBA_SENTIMENT[sym] : null;
  if (gu && gu.focus != null) {
    dims.push(withProv(mkSentDim('gubaFocus', '股吧热度', 'heat', Math.round(gu.focus), null), sym));
  } else {
    var isHK = sym && sym.indexOf('.HK') >= 0;
    var gapReason = isHK
      ? '东财股吧未覆盖港股(.HK)，A股股吧口径不冒充'
      : '东财股吧未覆盖该个股';
    dims.push(withProv(mkSentDim('gubaFocus', '股吧热度', 'heat', null, gapReason), sym));
  }

  // ⑦ 名人言论（sent）：关键人物/新闻提及/用户自录，去重合并（真实通道，无样本冒充）
  var celebMerged = (typeof getCelebrityQuotesForStock === 'function')
    ? sd.celebrity.concat(getCelebrityQuotesForStock(sym))
    : sd.celebrity.slice();
  var seen = {};
  celebMerged = celebMerged.filter(function (c) { if (seen[c.quote]) return false; seen[c.quote] = 1; return true; });
  var agg = (typeof aggregateCelebritySentiment === 'function') ? aggregateCelebritySentiment(celebMerged) : null;
  var celebScore = (agg && agg.total > 0) ? sentScoreFromPolar(agg.bull, agg.bear, agg.total) : null;
  dims.push(withProv(mkSentDim('celeb', '名人言论', 'sent', celebScore, null), sym));

  // ⑧ 我的研判（sent）：用户手动录入
  var manualScore = (s.opinion && s.opinion.manualScore != null) ? s.opinion.manualScore : null;
  dims.push(withProv(mkSentDim('manual', '我的研判', 'sent', manualScore, null), sym));

  return { dims: dims, celebMerged: celebMerged, agg: agg };
}

// 多维情绪/热度雷达图（SVG，六~七轴）

function renderSentimentRadar(dims) {
  if (!dims || !dims.length) return '<div class="placeholder-empty sm">维度不足，暂无法绘制雷达</div>';
  if (dims.length < 3) {
    // 稀疏维度（1~2 个）：降级为条形清单，避免整块空白；维度不足亦可见其一二（诚实）
    var bars = dims.map(function (d) {
      var v = d.score == null ? 0 : Math.max(0, Math.min(100, d.score));
      var barColor = d.type === 'sent'
        ? (v >= 60 ? 'var(--up,#C0392B)' : v <= 40 ? 'var(--down,#1E8E5A)' : '#C9A24B')
        : '#5B8DB8';
      return '<div style="display:flex;align-items:center;gap:8px;margin:6px 0;font-size:12px;">' +
        '<span style="flex:0 0 72px;text-align:right;color:#7A7368">' + d.label + '</span>' +
        '<span style="flex:1;height:10px;background:#EDE8DD;border-radius:5px;overflow:hidden;">' +
        '<span style="display:block;height:100%;width:' + v + '%;background:' + barColor + ';border-radius:5px;"></span></span>' +
        '<span style="flex:0 0 30px;color:#5A5249">' + (d.score == null ? '—' : d.score) + '</span></div>';
    }).join('');
    return '<div class="radar-sparse-wrap"><div style="font-size:12px;color:var(--muted,#888);margin-bottom:4px;">维度较少（' + dims.length + ' 个），以条形呈现：</div>' + bars + '</div>';
  }
  var W = 280, H = 252, cx = W / 2, cy = H / 2 + 6, R = 86;
  var n = dims.length;
  function ang(i) { return -Math.PI / 2 + i * 2 * Math.PI / n; }
  function pt(i, r) { return [cx + r * Math.cos(ang(i)), cy + r * Math.sin(ang(i))]; }
  var rings = '';
  [0.25, 0.5, 0.75, 1].forEach(function (f) {
    var p = [];
    for (var i = 0; i < n; i++) { var q = pt(i, R * f); p.push(q[0].toFixed(1) + ',' + q[1].toFixed(1)); }
    rings += '<polygon points="' + p.join(' ') + '" fill="none" stroke="#e6e2d8" stroke-width="1"/>';
  });
  var axes = '', labels = '';
  for (var i = 0; i < n; i++) {
    var o = pt(i, R);
    axes += '<line x1="' + cx + '" y1="' + cy + '" x2="' + o[0].toFixed(1) + '" y2="' + o[1].toFixed(1) + '" stroke="#e6e2d8" stroke-width="1"/>';
    var lp = pt(i, R + 18);
    var anchor = Math.abs(lp[0] - cx) < 6 ? 'middle' : (lp[0] < cx ? 'end' : 'start');
    var lblFill = dims[i].gap ? '#B9B2A6' : '#7A7368';
    labels += '<text x="' + lp[0].toFixed(1) + '" y="' + (lp[1] + 3).toFixed(1) + '" text-anchor="' + anchor + '" font-size="11" fill="' + lblFill + '">' + dims[i].label + '</text>';
  }
  var dp = [];
  for (var j = 0; j < n; j++) { var r = (dims[j].score == null ? 50 : dims[j].score) / 100 * R; var q = pt(j, r); dp.push(q[0].toFixed(1) + ',' + q[1].toFixed(1)); }
  var poly = '<polygon points="' + dp.join(' ') + '" class="sent-radar-fill" stroke-width="2"/>';
  var dots = '';
  for (var k = 0; k < n; k++) {
    var r2 = (dims[k].score == null ? 50 : dims[k].score) / 100 * R; var q2 = pt(k, r2);
    var dotCls = 'sent-radar-dot' + (dims[k].gap ? ' sent-radar-dot-gap' : '');
    var tipTxt = dims[k].label + ' ' + (dims[k].gap ? 'GAP' : (dims[k].score == null ? '—' : dims[k].score)) + ' / 100';
    dots += '<circle cx="' + q2[0].toFixed(1) + '" cy="' + q2[1].toFixed(1) + '" r="5" class="' + dotCls + '" data-tip="' + tipAttr(tipTxt) + '"/>';
  }
  return '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" height="' + H + '" class="sent-radar-svg">' + rings + axes + poly + dots + labels + '</svg>';
}

// 维度判定：看多/看空/中性

function dimVerdict(d) {
  if (d && d.gap) return { t: 'GAP', c: 'sent-dim-gap' };
  var sc = (d && d.score != null) ? d.score : null;
  if (sc == null) return { t: '待接入', c: 'sent-dim-mid' };
  if (sc >= 60) return { t: '看多', c: 'sent-dim-bull' };
  if (sc <= 40) return { t: '看空', c: 'sent-dim-bear' };
  return { t: '中性', c: 'sent-dim-mid' };
}

// 合并后的情绪面主面板

// ============= 新闻量 + 报道列表 合并卡片（情绪面） =============
// 读取 NEWS_COUNT.bySymbol[sym]：counts 四桶（d7/d30/d90/d365）+ items（含 url）。
// 强制来源标注「新闻聚合（EastMoney），非百度官方指数」；不区分正负面。
function renderNewsModule(s) {
  var sym = s && s.symbol;
  var entry = (typeof NEWS_COUNT !== 'undefined' && NEWS_COUNT && NEWS_COUNT.bySymbol)
    ? NEWS_COUNT.bySymbol[sym] : null;
  var title = '<div class="panel-card-title">新闻量 · 报道列表 <span class="src-tag">EastMoney 新闻聚合</span></div>';

  var counts = (entry && entry.counts) || {};
  if (!entry || entry.empty || !entry.counts ||
      ((counts.d30 || 0) === 0 && (counts.d90 || 0) === 0 && (counts.d365 || 0) === 0)) {
    return '<div class="panel-card" id="sentNewsModule">' + title +
      '<div class="placeholder-empty">新闻量·待接入（运行 fetch_news_count.py 或后端实时抓取 EastMoney 新闻）</div>' +
      '<div class="src-note">数据来源：<b>新闻聚合（EastMoney），非百度官方指数</b></div></div>';
  }

  var trend = entry.trend || 'flat';
  var arrow = trend === 'up' ? '▲' : trend === 'down' ? '▼' : '—';
  var trendCls = trend === 'up' ? 'up' : trend === 'down' ? 'down' : 'flat';

  // 四桶胶囊：7 / 30 / 90 / 365 天报道数 + 趋势
  var pills = [
    { label: '7天内', val: counts.d7 || 0 },
    { label: '30天内', val: counts.d30 || 0 },
    { label: '90天内', val: counts.d90 || 0 },
    { label: '365天内', val: counts.d365 || 0 }
  ].map(function (p) {
    return '<span class="nc-pill"><b>' + opEsc(p.label) + '</b><em>' + p.val + '</em></span>';
  }).join('') +
    '<span class="nc-pill nc-pill-trend"><b>30天 vs 90天</b><em class="' + trendCls + '">' + arrow + '</em></span>';

  // 报道列表（含原文链接）
  var items = entry.items || [];
  var listHTML;
  if (items.length) {
    listHTML = '<div class="cap-sub-label">报道列表（' + items.length + ' 条 · 不区分正负面' +
      (items.length >= 30 ? ' · 仅展示最近 30 条' : '') + '）</div>' +
      '<div class="nc-list">' + items.map(function (n) {
        var url = n.url || '';
        var titleHTML = url
          ? '<a class="nc-item-title" href="' + opEsc(url) + '" target="_blank" rel="noopener noreferrer">' + opEsc(n.title || '') + '</a>'
          : '<span class="nc-item-title">' + opEsc(n.title || '') + '</span>';
        return '<div class="nc-item">' + titleHTML +
          '<span class="nc-item-meta">' + opEsc(n.time || '') + ' · ' + opEsc(n.source || '未知来源') + '</span>' +
          '</div>';
      }).join('') + '</div>';
  } else {
    listHTML = '<div class="placeholder-empty sm">近 7 / 30 / 90 / 365 天均有报道量，但无具体标题明细</div>';
  }

  // 新闻关注结论：复用 hxNewsSentiment（仅关注度/热度趋势，无极性数据时低置信；绝不写利好/利空）
  var sentHtml = '';
  if (typeof hxFacts === 'function' && typeof hxNewsSentiment === 'function') {
    try {
      var f = hxFacts(sym);
      var sent = hxNewsSentiment(f);
      if (sent && sent.available && sent.text) {
        var sProv = (sent.basedOn && sent.basedOn.length && typeof hxProvTags === 'function') ? hxProvTags(sent.basedOn) : '';
        sentHtml = '<div class="cap-sub-label">新闻关注结论（程序化 · 仅聚合报道量）</div>' +
          '<div class="src-note">关注度结论：' + opEsc(sent.text) + '（置信度：' + (sent.confidence || 'low') +
          '）。数据未含正负面极性，仅作关注度描述，不作多空方向判定。</div>' + sProv;
      }
    } catch (e) {}
  }

  // #8 月度趋势：按 items.time 聚合到 YYYY-MM（来源 EastMoney 新闻聚合）
  var monthlyHTML = '';
  var itemsAll = entry.items || [];
  if (itemsAll.length) {
    var byMonth = {};
    itemsAll.forEach(function (n) {
      var m = (n.time || '').slice(0, 7); // YYYY-MM
      if (/^\d{4}-\d{2}$/.test(m)) byMonth[m] = (byMonth[m] || 0) + 1;
    });
    var months = Object.keys(byMonth).sort();
    if (months.length) {
      var maxM = Math.max.apply(null, months.map(function (m) { return byMonth[m]; }));
      var bars = months.map(function (m) {
        var c = byMonth[m];
        var h = maxM > 0 ? Math.max(2, Math.round(c / maxM * 100)) : 2;
        return '<div class="nc-mbar-wrap"><div class="nc-mbar" style="height:' + h + '%" data-tip="' + opEsc(m + '：' + c + ' 条') + '"></div>' +
          '<div class="nc-mlabel">' + opEsc(m.slice(2)) + '</div></div>';
      }).join('');
      monthlyHTML = '<div class="cap-sub-label">新闻量月度趋势（按报道时间聚合 · 共 ' + itemsAll.length + ' 条 · EastMoney 新闻聚合）</div>' +
        '<div class="nc-monthly">' + bars + '</div>';
    } else {
      monthlyHTML = '<div class="cap-sub-label">新闻量月度趋势</div><div class="placeholder-empty sm">报道时间字段缺失，月度趋势：待接入</div>';
    }
  } else {
    monthlyHTML = '<div class="cap-sub-label">新闻量月度趋势</div><div class="placeholder-empty sm">月度趋势：待接入（无报道明细）</div>';
  }

  return '<div class="panel-card" id="sentNewsModule">' + title +
    '<div class="nc-pills">' + pills + '</div>' +
    listHTML +
    monthlyHTML +
    '<div class="src-note">数据来源：<b>新闻聚合（EastMoney），非百度官方指数</b> · 仅聚合报道量，不区分正负面。</div>' +
    sentHtml +
    '<div class="mod-refresh-row"><button class="mod-refresh-btn" onclick="refreshModule(\'news\', \'' + opEsc(sym) + '\', \'' + opEsc((s && s.name) || '') + '\', this)">🔄 刷新数据</button>' +
    '<span class="mod-refresh-hint">后端 /api/fetch_news_count（EastMoney 个股新闻实时重抓）</span></div>' +
    '</div>';
}

function renderSentimentPanel(s) {
  var el = document.getElementById('tab-sent');
  if (!el) return;
  var ss = computeSentScore(s);
  var dims = ss.dims || [];
  var sd = ss.sd;
  var mgmtList = getManagementSpeeches(s.symbol);
  // 样本/实时判定：news 若来自个股实时抓取(s.news)则非样本，否则取自 OPINION_DATA 样本
  var newsIsLive = !!(s.news && s.news.length);
  var sampleBadge = '<span class="src-tag sample">样本</span>';
  // 外部观点（用户录入）也算「有数据」，避免仅有外部观点时整面板被误判为待接入
  var hasExternal = (typeof loadExternalViews === 'function') && loadExternalViews(s.symbol).length > 0;
  // 无数据降级
  if (!dims.length && !sd.news.length && !sd.reports.length && !sd.celebrity.length && !sd.heat && !mgmtList.length && !hasExternal) {
    el.innerHTML = '<div class="section-title">情绪面</div>' +
      renderPlaceholderCard('市场情绪与舆论聚合', '<div class="placeholder-empty">数据·待接入</div>', {});
    return;
  }

  // 已移除「情绪概览(sentOverview)」「我的情绪/舆论记录(sentManual)」两张空模块卡片（2026 决策 E）：
  // 综合情绪分已由雷达 + 多维分解卡片承载，手动研判/备注超出当前范围。保留 sentHeat / sentNews / 研报等。

  // 2. 情绪/热度雷达 + 多维分解
  var chips = dims.map(function (d) {
    var v = dimVerdict(d);
    var suffix = d.type === 'heat' ? ' · 热度' : '';
    var valHtml;
    if (d.gap) {
      // T6：缺源维度 → 灰色「—/GAP」徽标（复用 hxRenderGap），轴不隐藏
      valHtml = sentDimGapBadge(d);
    } else {
      valHtml = '<span class="sent-dim-val">' + (d.score == null ? '—' : d.score) + '</span>';
    }
    var titleAttr = d.prov ? ' title="' + to5yEsc(d.prov) + '"' : '';
    return '<div class="sent-dim-chip ' + v.c + '"' + titleAttr + '><span class="sent-dim-label">' + d.label + suffix + '</span>' +
      valHtml +
      '<span class="sent-dim-verdict">' + v.t + '</span></div>';
  }).join('');
  var radarHTML =
    '<div class="panel-card" id="sentRadar"><div class="panel-card-title">市场情绪 · 多维度雷达</div>' +
      '<div class="sent-radar-wrap">' + renderSentimentRadar(dims) + '</div>' +
      '<div class="sent-dim-chips">' + chips + '</div>' +
    '</div>';

  // 3. 热度总览（真实数据源：东财 历史日K 成交量/换手率 + 人气榜）
  var hd = sd.heat;
  var isHK = s.symbol && s.symbol.indexOf('.HK') >= 0;
  var volUnit = isHK ? '股' : '手';
  var heatHTML = '<div class="panel-card" id="sentHeat"><div class="panel-card-title">热度总览 <span class="src-tag">真实数据·东财</span></div>';
  if (hd) {
    // 成交活跃度（换手率%）：全市场通用的真实热度主指标，覆盖全部样本
    heatHTML += '<div class="cap-sub-label">成交活跃度（换手率%） <span class="src-tag">东财·真实</span></div>';
    heatHTML += (hd.turnoverTrend ? renderMiniTrendSVG(hd.turnoverTrend) : renderSkeletonMini('待接入'));
    if (hd.avgTurnover != null) {
      var lastTO = (hd.turnoverTrend && hd.turnoverTrend.length) ? hd.turnoverTrend[hd.turnoverTrend.length - 1] : null;
      heatHTML += '<span class="metric-ph-val">近30日均值 ' + hd.avgTurnover + '%' + (lastTO != null ? ' · 末值 ' + lastTO + '%' : '') + '</span>';
    }
    // 成交量趋势（真实 · 单位按市场：A股=手 / 港股=股）
    heatHTML += '<div class="cap-sub-label">成交量趋势（' + volUnit + '） <span class="src-tag">东财·真实</span></div>';
    heatHTML += (hd.volTrend ? renderMiniTrendSVG(hd.volTrend) : renderSkeletonMini('待接入'));
    // 异常放量日（真实 · 成交量相对前序滚动均线放大 >= 2 倍，运行时计算）
    var anoms = hd.anomalies || [];
    if (hd.volTrend) {
      heatHTML += '<div class="cap-sub-label">异常放量日（近30日，成交量 ≥ 前序 2 倍）</div>';
      if (anoms.length) {
        heatHTML += '<div class="op-anomaly-note">⚠️ ' + anoms.map(function (d) { return 'D' + (d + 1); }).join('、') + '</div>';
      } else {
        heatHTML += '<div class="placeholder-empty sm">近30日无异常放量</div>';
      }
    }
    // 市场关注度排名（东财人气榜，仅覆盖高关注个股，排名缺失≠数据缺失）
    heatHTML += '<div class="cap-sub-label">市场关注度排名 <span class="src-tag">东财人气榜</span></div>';
    if (hd.rank != null) {
      heatHTML += '<span class="metric-ph-val">全市场第 ' + hd.rank + ' 名</span>';
      if (hd.rankChg != null) {
        var hotUp = hd.rankChg >= 0;
        heatHTML += ' <span class="' + (hotUp ? 'op-lvl-bull' : 'op-lvl-bear') + '">' + (hotUp ? '↑升温 ' : '↓降温 ') + Math.abs(hd.rankChg) + '</span>';
      }
    } else {
      heatHTML += '<div class="placeholder-empty sm">未进入东财人气榜 TOP（非数据缺失，该榜仅覆盖高关注个股）</div>';
    }
    // 东方财富股吧真实情绪（替代原「社媒多空」死维：heat_data.js 无 socialBullBear 字段，恒不渲染）
    var gdat = (typeof GUBA_SENTIMENT !== 'undefined' && GUBA_SENTIMENT[s.symbol]) ? GUBA_SENTIMENT[s.symbol] : null;
    if (gdat) {
      heatHTML += '<div class="cap-sub-label">股吧情绪 <span class="src-tag">东方财富股吧</span></div>' +
        renderPercentBar('关注指数', Math.round(gdat.focus), '#5B8DB8') +
        renderPercentBar('个股评分', Math.round(gdat.score), 'var(--up,#C0392B)') +
        renderPercentBar('机构参与度', Math.round(gdat.inst), '#5B8DB8');
    }
  } else {
    heatHTML += renderSkeletonMini('待接入（暂无热度序列数据）');
  }
  heatHTML += '</div>';

  // 5. 管理层及名人言论（合并：公司管理层公开言论 + 关联名人言论，去重合并为一个模块，避免数据重复）
  var mgmtCelebHTML = renderMgmtAndCelebHTML(s, mgmtList, ss);

  // 6.1 外部观点（用户录入链接 + AI 提炼；落点 = 段⑥ sentExternal，DOM 须在 sentMgmt 之后）
  var externalHTML = (typeof renderExternalViewCard === 'function') ? renderExternalViewCard(s) : '';

  var realGroupHTML =
    '<div class="detail-group real">' +
      '<div class="detail-group-h">真实组 <span class="gh-sub">实时 / 有源数据</span></div>' +
      heatHTML + renderTurnover5yCard(s) + renderNewsModule(s) +
      (typeof renderResearchTrackCard === 'function' ? renderResearchTrackCard(s) : '') +
    '</div>';
  var sampleGroupHTML =
    '<div class="detail-group sample">' +
      '<div class="detail-group-h">样本组 <span class="gh-sub">样本 · 非实时（公开报道整理）</span></div>' +
      mgmtCelebHTML + externalHTML +
    '</div>';
  el.innerHTML = renderSectionNav('sentNav', SENT_NAV_ITEMS) +
    '<div class="section-title">情绪面</div>' +
    '<div class="src-note">数据来源：<b>新闻（部分实时·东财）/ 名人言论</b> 取自样本舆论（<code>OPINION_DATA</code>·离线）· <b>热度</b> 取自真实数据（东方财富·换手率/成交量/人气榜）· <b>研报</b> 见「研报跟踪」（真实）· <b>外部观点</b> 为用户录入 + AI 提炼</div>' +
    '<div class="mod-refresh-row"><button class="mod-refresh-btn" onclick="refreshModule(\'guba\', \'' + opEsc(s.symbol) + '\', \'' + opEsc((s && s.name) || '') + '\', this)">🔄 刷新股吧情绪</button>' +
    '<span class="mod-refresh-hint">后端 /api/fetch_guba（股吧发帖量·情感，A股）</span></div>' +
    '<div class="detail-group"><div class="detail-group-h">概览 <span class="gh-sub">情绪雷达</span></div>' + radarHTML + '</div>' +
    realGroupHTML + sampleGroupHTML;
  initDetailNavSpy('sentNav', SENT_NAV_ITEMS);
  // 外部观点：填充列表并绑定事件（卡片外壳已随 el.innerHTML 重建，元素全新无残留监听）
  if (typeof renderExternalView === 'function') renderExternalView(s);
  // 上下文笔记：在情绪面各卡片标题注入徽标 + 写笔记入口
  noteDecorateDetailTab('sent');
  // 板块说明：在情绪面各卡片标题注入「📖 说明」入口（与写笔记并排）
  decorateSectionExplainDetailTab('sent');
  // 数据说明（R3）：研报卡已在 renderResearchTrackCard 内联注入，此处去重跳过为 no-op
  if (typeof decorateDataRigorDetailTab === 'function') decorateDataRigorDetailTab('sent');
  // 真实化（B2e）：进入个股初始化抓取一次关键人物新闻提及言论（命中缓存不重抓）
  if (typeof initSentimentRealData === 'function') initSentimentRealData(s);
}

// 公司管理层公开言论（数据：window.MANAGEMENT_SPEECHES，基于公开报道整理）

function getManagementSpeeches(symbol) {
  if (typeof MANAGEMENT_SPEECHES === 'undefined') return [];
  var list = MANAGEMENT_SPEECHES[symbol];
  return (list && list.length) ? list.slice() : [];
}


function mgmtDetailLink(sp, companyName) {
  if (sp.link) return sp.link;
  var q = sp.query || ((sp.speaker || '') + ' ' + (companyName || ''));
  return 'https://so.eastmoney.com/news/s?keyword=' + encodeURIComponent(q);
}


function renderManagementSpeeches(s, list) {
  var html = '<div class="panel-card" id="sentMgmt"><div class="panel-card-title">公司管理层公开言论 <span class="src-tag">公开报道整理</span></div>' +
    '<div id="sentMgmtBody">';
  // 一视同仁：静态策展未覆盖的公司，自动降级到同一条运行时真实通道
  //（公司资料关键人物名单 → 东财新闻检索），绝不用假样本填空。
  if (!list || !list.length) {
    html += '<div class="kc-fallback-note">本公司暂无人工核对的策展发言，已自动切换到运行时真实通道：' +
      '按公司资料关键人物在东财新闻的公开提及整理，每条标注来源与原文链接。</div>' +
      (typeof renderExecRemarksHTML === 'function' ? renderExecRemarksHTML(s.symbol) : '') +
      '</div></div>';
    return html;
  }
  var items = list.map(function (sp) {
    var link = mgmtDetailLink(sp, s.name);
    var provTag = (typeof hxProvTag === 'function')
      ? hxProvTag({ type: 'news', ref: sp.source || '公开报道', date: sp.date, url: link, confidence: sp.confidence || 'medium' }, { prefix: '' })
      : '';
    return '<div class="mgmt-item">' +
      '<div class="mgmt-head">' +
        '<span class="mgmt-speaker">' + opEsc(sp.speaker) + '</span>' +
        '<span class="mgmt-title">' + opEsc(sp.title) + '</span>' +
        '<span class="mgmt-date">' + opEsc(sp.date) + '</span>' +
      '</div>' +
      '<div class="mgmt-sum">' + opEsc(sp.summary) + '</div>' +
      '<div class="mgmt-foot">' +
        '<span class="mgmt-source">来源：' + opEsc(sp.source || '') + '</span>' +
        provTag +
        '<a class="mgmt-link" href="' + opEsc(link) + '" target="_blank" rel="noopener noreferrer">查看详情（东财核验）›</a>' +
      '</div>' +
    '</div>';
  }).join('');
  html += items + '</div></div>';  // 闭合 #sentMgmtBody + .panel-card
  return html;
}

// ---------------- 管理层及名人言论（合并模块） ----------------
// 把「公司管理层公开言论」与「关联名人言论」两个数据源合并为单一卡片，避免重复展示。
// 结构：① 公司管理层公开言论（MANAGEMENT_SPEECHES 策展 ∪ 运行时东财新闻提及降级）② 关联名人言论（关键人物名单 + 新闻提及言论 + 用户自录）。
// 去重：以言论标题(title)/说话人(speaker/name)组合为 key，剔除跨两源完全相同的条目。

function _mgmtSpeechKey(it) {
  var who = (it && (it.speaker || it.name || '')) || '';
  var what = (it && (it.title || it.quote || '')) || '';
  return String(who).trim() + '|' + String(what).trim();
}

function renderMgmtAndCelebHTML(s, mgmtList, ss) {
  var parts = [];
  // ① 公司管理层公开言论
  var mgmtHTML = renderManagementSpeeches(s, mgmtList);
  // renderManagementSpeeches 返回完整 panel-card（#sentMgmt，含标题与 #sentMgmtBody），
  // 直接采用其标题「公司管理层公开言论」并将外壳标题改为合并标题，故此处剥离其外层包裹、沿用内部内容。
  // 简化处理：保留原 panel-card 结构，仅在外层包一个合并容器，标题由合并卡片统一给出。
  // 为避免双标题，提取 sentMgmtBody 内容（管理层言论条目）后由合并卡统一出标题。
  var mgmtBodyInner = '';
  var mgmtMatch = mgmtHTML.match(/<div id="sentMgmtBody">([\s\S]*?)<\/div>\s*<\/div>\s*$/);
  if (mgmtMatch) {
    mgmtBodyInner = mgmtMatch[1];
  } else {
    // 兜底：拿不到 body 则整段放入（含原标题，接受轻微重复）
    mgmtBodyInner = mgmtHTML;
  }

  // ② 关联名人言论（renderSentimentCelebHTML 返回的是 body 内部片段，无外层 panel-card）
  var celebInner = renderSentimentCelebHTML(s);

  // 合并卡片外壳
  var card =
    '<div class="panel-card" id="sentMgmtCeleb">' +
      '<div class="panel-card-title">管理层及名人言论 <span class="src-tag">公开报道整理 · 真实数据</span></div>' +
      '<div class="cap-sub-label">公司管理层公开言论 <span class="src-tag">公开报道整理</span></div>' +
      '<div id="sentMgmtBody">' + mgmtBodyInner + '</div>' +
      '<div class="cap-sub-label" style="margin-top:14px;">关联名人言论 <span class="src-tag">真实数据·公开资料</span></div>' +
      '<div id="sentCelebBody">' + celebInner + '</div>' +
    '</div>';
  return card;
}

// ---------------- 关联名人言论：真实化渲染（B2e） ----------------
// 数据来源：KEY_PERSONS(静态种子∪抓取缓存∪手动增补) + exec_remarks(新闻提及) + 用户自录。
// 一视同仁：所有股票走同一渲染与抓取路径，不在代码/文案上区分股票。绝不显示假样本。

function _readJSON(key) {
  try { var r = stateGet(key); return r ? JSON.parse(r) : null; } catch (e) { return null; }
}

function renderSentimentCelebHTML(s) {
  var symbol = s.symbol;
  var parts = [];

  // 1) 关键人物名单
  var kps = (typeof getMergedKeyPersons === 'function') ? getMergedKeyPersons(symbol) : [];
  parts.push('<div class="kc-sub-h">关键人物名单 <span class="src-tag">公开资料·可修正</span></div>');
  if (kps.length) {
    var list = kps.map(function (p) {
      var conf = (p.provenance && p.provenance.confidence) || 'low';
      var roleTag = p.roleType ? '<span class="kc-role">' + opEsc(p.roleType) + '</span>' : '';
      var prov = (p.provenance && p.provenance.ref)
        ? '<span class="kc-prov kc-conf-' + conf + '" title="' + opEsc(p.provenance.ref) + '">' + opEsc(p.provenance.ref) + '</span>'
        : '';
      var del = p.manual
        ? '<button type="button" class="kc-del" onclick="removeKeyPersonOverride(\'' + opEsc(symbol) + '\',\'' + opEsc(p.name) + '\')" title="删除">✕</button>'
        : '';
      return '<div class="kc-item kc-conf-' + conf + '">' +
        '<span class="kc-name">' + opEsc(p.name) + '</span>' + roleTag +
        (p.role ? '<span class="kc-role-text">' + opEsc(p.role) + '</span>' : '') +
        prov + del + '</div>';
    }).join('');
    parts.push('<div class="kc-list">' + list + '</div>');
    parts.push('<button type="button" class="kc-add-btn" onclick="kcOpenAdd(\'' + opEsc(symbol) + '\')">+ 添加关键人物</button>');
  } else {
    parts.push('<div class="placeholder-empty sm">关键人物名单待补充（可手动添加）</div>');
    parts.push('<button type="button" class="kc-add-btn" onclick="kcOpenAdd(\'' + opEsc(symbol) + '\')">+ 添加关键人物</button>');
  }

  // 2) 新闻提及言论
  parts.push(renderExecRemarksHTML(symbol));

  // 3) 用户自录真实言论（来自名人模块，标「用户录入」）
  var userQ = (typeof getCelebrityQuotesForStock === 'function') ? getCelebrityQuotesForStock(symbol) : [];
  if (userQ.length) {
    parts.push('<div class="kc-sub-h">用户录入的真实言论 <span class="src-tag user">用户录入</span></div>');
    parts.push('<div class="kc-user-quotes">' + userQ.map(function (c) {
      return '<div class="op-celeb-item"><div class="op-celeb-quote">“' + opEsc(c.quote) + '”</div>' +
        '<div class="op-celeb-meta"><b>' + opEsc(c.name) + '</b> · ' + opEsc(c.title) + ' · ' + opEsc(c.date) + '</div></div>';
    }).join('') + '</div>');
  }

  return parts.join('');
}

// 言说信号 → 展示标签与样式类（与 fetch_exec_remarks.classify_signal 对齐）
function kcSignalLabel(sig) {
  if (sig === 'speech') return { text: '本人言辞', cls: 'kc-tag-speech' };
  if (sig === 'activity') return { text: '公开活动', cls: 'kc-tag-activity' };
  return { text: '新闻提及', cls: 'kc-tag-mention' };
}

// 「只看本人言辞」筛选开关：仅影响本次会话的渲染，不落盘、不改数据。
var _kcSpeechOnly = false;

function kcToggleSpeechOnly(symbol) {
  _kcSpeechOnly = !_kcSpeechOnly;
  refreshSentimentCeleb(symbol);
}

function renderExecRemarksHTML(symbol) {
  var data = _readJSON('stockinsight_execremarks') || {};
  var entry = data[symbol];
  var html = '<div class="kc-sub-h">公开言论（新闻提及） <span class="src-tag">东财新闻·诚实标注</span>' +
    '<label class="kc-speech-toggle"><input type="checkbox" ' + (_kcSpeechOnly ? 'checked ' : '') +
    'onchange="kcToggleSpeechOnly(\'' + opEsc(symbol) + '\')">只看本人言辞</label>' +
    '<button type="button" class="kc-fetch-btn" onclick="kcFetchRemarks(\'' + opEsc(symbol) + '\')">抓取言论</button>' +
    '<button type="button" class="kc-fetch-btn" onclick="kcFetchRemarks(\'' + opEsc(symbol) + '\',true)">刷新</button></div>';
  if (!entry || !entry.remarks || !Object.keys(entry.remarks).length) {
    html += '<div class="placeholder-empty sm">暂无抓取到该关键人物的公开言论（可点「抓取言论」或手动录入）</div>';
    return html;
  }
  var persons = Object.keys(entry.remarks);
  var blocks = persons.map(function (person) {
    var all = entry.remarks[person];
    if (!Array.isArray(all)) all = [];
    // 旧缓存可能没有 speech_signal 字段：筛选时保守剔除，不筛选时按「新闻提及」渲染。
    var list = _kcSpeechOnly
      ? all.filter(function (r) { return r && r.speech_signal === 'speech'; })
      : all;
    if (!list.length) {
      return '<div class="kc-person-group"><div class="kc-person-name">' + opEsc(person) + '</div>' +
        '<div class="kc-speech-none">（该人物暂无本人言辞，可在上方取消筛选查看全部）</div></div>';
    }
    var items = list.map(function (r) {
      var link = (r.url && /^https?:/i.test(r.url))
        ? '<a class="ev-link" href="' + opEsc(r.url) + '" target="_blank" rel="noopener noreferrer">查看原文 ›</a>' : '';
      var summary = (r.llm && r.summary)
        ? '<div class="kc-ai-summary">AI 归纳·非原话：' + opEsc(r.summary) + '</div>' : '';
      // 原话为 LLM 从新闻正文「抽取」所得（非生成），显式标注来源与性质，原文链接照旧保留。
      var quotes = (Array.isArray(r.quotes) && r.quotes.length)
        ? '<div class="kc-quotes">原文引述·经 AI 抽取（源自新闻正文，非生成）：' +
          r.quotes.map(function (q) { return '<div class="kc-quote">“' + opEsc(q) + '”</div>'; }).join('') +
          '</div>'
        : '';
      var sig = kcSignalLabel(r.speech_signal);
      return '<div class="kc-remark' + (sig.cls === 'kc-tag-speech' ? ' kc-remark-speech' : '') + '">' +
        '<div class="kc-remark-head">' + opEsc(r.title || '') + '</div>' +
        '<div class="kc-remark-meta">' + opEsc(r.source || '') + (r.date ? ' · ' + opEsc(r.date) : '') +
        ' · <span class="' + sig.cls + '">' + sig.text + '</span>' +
        ' · <span class="kc-tag-raw">原文待核</span>' + (r.stance ? ' · ' + opEsc(r.stance) : '') + '</div>' +
        (r.snippet ? '<div class="kc-remark-snip">' + opEsc(r.snippet) + '</div>' : '') +
        summary + quotes + link + '</div>';
    }).join('');
    return '<div class="kc-person-group"><div class="kc-person-name">' + opEsc(person) + '</div>' + items + '</div>';
  }).join('');
  html += blocks;
  return html;
}

// 局部重渲 sentCeleb 言论区（不整页重渲，避免滚动位置丢失）
// 同时刷新 sentMgmt 的降级区（静态未策展的公司走同一份运行时言论）。
function refreshSentimentCeleb(symbol) {
  var body = document.getElementById('sentCelebBody');
  if (body) body.innerHTML = renderSentimentCelebHTML({ symbol: symbol });
  var mgmtBody = document.getElementById('sentMgmtBody');
  if (mgmtBody && mgmtBody.querySelector('.kc-fallback-note')) {
    mgmtBody.innerHTML =
      '<div class="kc-fallback-note">本公司暂无人工核对的策展发言，已自动切换到运行时真实通道：' +
      '按公司资料关键人物在东财新闻的公开提及整理，每条标注来源与原文链接。</div>' +
      renderExecRemarksHTML(symbol);
  }
}

// 公司简称：用于新闻共现过滤，压同名人物噪音（拿不到就传空串，后端只做宽松过滤）
function _kcCompanyName(symbol) {
  try {
    if (typeof allStocks !== 'undefined' && allStocks && allStocks.length) {
      var hit = allStocks.find(function (x) { return x.symbol === symbol; });
      if (hit && hit.name) return String(hit.name).replace(/-W$|-S$|-WD$|\s+/g, '');
    }
  } catch (e) {}
  return '';
}

function _kcPersonNames(symbol) {
  var kps = (typeof getMergedKeyPersons === 'function') ? getMergedKeyPersons(symbol) : [];
  var seen = {};
  return kps.map(function (p) { return (p && p.name) ? String(p.name).trim() : ''; })
    .filter(function (n) { if (!n || seen[n]) return false; seen[n] = 1; return true; });
}

// 抓取关键人物名单（唯一的「区分」在数据源：A股走巨潮、港股走港交所，均为公开免费源）
function kcFetchKeyPersons(symbol) {
  return fetch('/api/fetch_key_persons', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ symbol: symbol })
  })
    .then(function (r) { return r.json(); })
    .then(function (res) {
      if (!res || !res.ok || !res.persons || !res.persons.length) return [];
      var store = _readJSON('stockinsight_keypersons_cache') || {};
      store[symbol] = { persons: res.persons, updatedAt: new Date().toISOString() };
      try { stateSet('stockinsight_keypersons_cache', JSON.stringify(store)); } catch (e) {}
      return res.persons;
    })
    .catch(function (e) { console.warn('[kc] 抓取关键人物网络错误：', e); return []; });
}

// 抓取关键人物新闻提及言论（命中缓存不重抓；force=true 忽略 TTL）
// 两段式：名单为空则先补名单（公司资料源）→ 再按人名检索新闻。抓不到就诚实留空，不编造。
function kcFetchRemarks(symbol, force) {
  if (!symbol) return;
  var cur = _readJSON('stockinsight_execremarks') || {};
  if (!force && cur[symbol] && cur[symbol].ttlUntil && new Date(cur[symbol].ttlUntil).getTime() > Date.now()) {
    return; // 缓存新鲜
  }
  var names = _kcPersonNames(symbol);
  var ready = names.length
    ? Promise.resolve(names)
    : kcFetchKeyPersons(symbol).then(function () { return _kcPersonNames(symbol); });

  ready.then(function (persons) {
    if (!persons || !persons.length) {
      console.warn('[kc] 无关键人物名单，跳过言论抓取：', symbol);
      refreshSentimentCeleb(symbol);
      return;
    }
    return fetch('/api/fetch_exec_remarks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        symbol: symbol,
        company: _kcCompanyName(symbol),
        persons: persons,
        force: !!force
      })
    })
      .then(function (r) { return r.json(); })
      .then(function (res) {
        if (!res || !res.ok) { console.warn('[kc] 抓取言论失败：', res && res.error); return; }
        var store = _readJSON('stockinsight_execremarks') || {};
        store[symbol] = {
          updatedAt: new Date().toISOString(),
          ttlUntil: new Date(Date.now() + 7 * 86400000).toISOString(),
          remarks: res.remarks || {}
        };
        try { stateSet('stockinsight_execremarks', JSON.stringify(store)); } catch (e) {}
        refreshSentimentCeleb(symbol);
      });
  }).catch(function (e) { console.warn('[kc] 抓取言论网络错误：', e); });
}

// 进入个股时初始化抓取一次（拍板 Q2：按需 + 进入个股初始化一次）
function initSentimentRealData(s) {
  if (!s || !s.symbol) return;
  kcFetchRemarks(s.symbol, false);
}

// 手动添加关键人物（模态）
function kcOpenAdd(symbol) {
  var existing = document.getElementById('kcAddModal');
  if (existing && existing.parentNode) existing.parentNode.removeChild(existing);
  var m = document.createElement('div');
  m.id = 'kcAddModal';
  m.className = 'kc-modal-mask';
  m.innerHTML = '<div class="kc-modal">' +
    '<div class="kc-modal-h">添加关键人物 <span class="src-tag">公开认知·可修正</span></div>' +
    '<label class="kc-field">姓名<input id="kcAddName" class="ev-input" type="text" placeholder="如 王传福"></label>' +
    '<label class="kc-field">职务<input id="kcAddRole" class="ev-input" type="text" placeholder="如 创始人 / 董事长"></label>' +
    '<label class="kc-field">角色类型<select id="kcAddRoleType" class="ev-input">' +
      '<option value="创始人">创始人</option><option value="董事长">董事长</option>' +
      '<option value="总经理/CEO">总经理/CEO</option><option value="法定代表人">法定代表人</option>' +
      '<option value="董秘/公司秘书">董秘/公司秘书</option><option value="核心高管" selected>核心高管</option>' +
    '</select></label>' +
    '<div class="kc-modal-actions"><button type="button" class="ev-submit" onclick="kcSubmitAdd(\'' + opEsc(symbol) + '\')">保存</button>' +
    '<button type="button" class="ev-cancel" onclick="kcCloseAdd()">取消</button></div>' +
    '</div>';
  document.body.appendChild(m);
  var nameInput = document.getElementById('kcAddName');
  if (nameInput) nameInput.focus();
}
function kcCloseAdd() {
  var m = document.getElementById('kcAddModal');
  if (m && m.parentNode) m.parentNode.removeChild(m);
}
function kcSubmitAdd(symbol) {
  var nameEl = document.getElementById('kcAddName');
  var roleEl = document.getElementById('kcAddRole');
  var rtEl = document.getElementById('kcAddRoleType');
  var name = nameEl ? nameEl.value.trim() : '';
  var role = roleEl ? roleEl.value.trim() : '';
  var roleType = rtEl ? rtEl.value : '核心高管';
  if (!name) { if (nameEl) nameEl.focus(); return; }
  if (typeof addKeyPersonOverride === 'function') {
    addKeyPersonOverride(symbol, { name: name, role: role, roleType: roleType });
  }
  kcCloseAdd();
  refreshSentimentCeleb(symbol);
}


function opRatingClass(r) {
  if (r === '买入' || r === '增持') return 'op-rating-bull';
  if (r === '减持' || r === '卖出') return 'op-rating-bear';
  return 'op-rating-mid';
}


function opNewsSentClass(sent) {
  if (sent === '利好') return 'op-sent-bull';
  if (sent === '利空') return 'op-sent-bear';
  return 'op-sent-mid';
}

// 用户在新闻上的手动标注 → 计算"用户个人判断"子指标

function opUserJudgement(s, od) {
  var marks = (s.opinion && s.opinion.userMarks) || {};
  var bull = 0, bear = 0, neu = 0;
  Object.keys(marks).forEach(function (k) {
    var m = marks[k];
    if (m === '利好') bull++; else if (m === '利空') bear++; else if (m === '中性') neu++;
  });
  var total = bull + bear + neu;
  if (total === 0) return { has: false, text: '暂无手动标注', cls: 'op-judge-none', bull: bull, bear: bear };
  // 净多空：利好-利空 映射到 0-100（50 为中性）
  var net = Math.round(50 + (bull - bear) / total * 50);
  var lvl = net >= 60 ? '偏乐观' : net <= 40 ? '偏悲观' : '中性';
  var cls = net >= 60 ? 'op-judge-bull' : net <= 40 ? 'op-judge-bear' : 'op-judge-mid';
  return { has: true, text: lvl + '（利好' + bull + '/利空' + bear + '/中性' + neu + '）', cls: cls, score: net, bull: bull, bear: bear, neu: neu };
}

// 用户点击新闻的 利好/利空/中性 按钮

function markNewsSentiment(symbol, idx, mark) {
  var s = null;
  if (typeof allStocks !== 'undefined') s = allStocks.find(function (x) { return x.symbol === symbol; });
  if (!s && typeof currentStockId !== 'undefined') s = allStocks.find(function (x) { return x.id === currentStockId; });
  if (!s) return;
  if (!s.opinion) s.opinion = {};
  if (!s.opinion.userMarks) s.opinion.userMarks = {};
  if (s.opinion.userMarks[idx] === mark) delete s.opinion.userMarks[idx];
  else s.opinion.userMarks[idx] = mark;
  // 逐条标注属用户情绪/舆论数据，须与 news 一起持久化（此前仅 saveSettings 会丢失）
  if (typeof saveFullData === 'function') saveFullData(s);
  renderSentimentPanel(s);
}

// 手动录入整体情绪研判（利好/利空/中性），纳入综合情绪评分

// （原 renderOpinionPanel 已合并至 renderSentimentPanel —— 2026-07-19 情绪面/舆论面合并）



registerDetailTab('sent', '情绪面', renderSentimentPanel);
