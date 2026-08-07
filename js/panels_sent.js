// ============= 情绪面面板 (panels_sent.js) =============
// 从 panels.js 拆出：舆情/社媒/雷达/管理言论。依赖 panels.js 共享层。
// 加载顺序：panels.js 之后、app.js 之前。本文件在加载时自注册 'sent' Tab。

function normSent(x) {
  if (x === '利好' || x === '正面') return '利好';
  if (x === '利空' || x === '负面') return '利空';
  return '中性';
}

// 合并多源数据：个股对象 s + 舆论样本 OPINION_DATA + 用户覆盖 s.opinion

function getSentimentData(s) {
  var base = (typeof OPINION_DATA !== 'undefined' && OPINION_DATA[s.symbol]) ? OPINION_DATA[s.symbol] : null;
  var ov = s.opinion || null;
  var sh = s.heat || null;
  var HD = (typeof HEAT_DATA !== 'undefined' && HEAT_DATA[s.symbol]) ? HEAT_DATA[s.symbol] : null;
  var SD = (typeof SOCIAL_DATA !== 'undefined' && SOCIAL_DATA[s.symbol]) ? SOCIAL_DATA[s.symbol] : null;
  var news = (s.news && s.news.length) ? s.news : (base ? base.news : []);
  var heat = null;
  if (sh || (base && base.heat) || HD) {
    var bh = (base && base.heat) || {};
    heat = {
      searchTrend: (sh && sh.searchTrend) || bh.searchTrend || null,
      discussTrend: (sh && sh.discussTrend) || bh.discussTrend || null,
      socialBullBear: (sh && sh.socialBullBear) || bh.socialBullBear || null,
      xueqiu: bh.xueqiu || (sh && sh.xueqiu) || null,
      guba: bh.guba || (sh && sh.guba) || null,
      // 异常放量日：优先用真实成交量序列实时计算（修复此前快照字段恒为空的缺陷）
      anomalies: (HD && HD.volTrend && HD.volTrend.length >= 8) ? computeVolumeAnomalies(HD.volTrend) : (bh.anomalies || (sh && sh.anomalies) || []),
      // 真实数据源（东方财富 人气榜 + 历史日K 成交量/换手率）
      rank: (HD && HD.rank != null) ? HD.rank : ((sh && sh.rank != null) ? sh.rank : (bh.rank != null ? bh.rank : null)),
      rankChg: (HD && HD.rankChg != null) ? HD.rankChg : null,
      rankChgStage: (HD && HD.rankChgStage != null) ? HD.rankChgStage : null,
      turnoverTrend: (HD && HD.turnoverTrend && HD.turnoverTrend.length) ? HD.turnoverTrend : null,
      volTrend: (HD && HD.volTrend && HD.volTrend.length) ? HD.volTrend : null,
      avgTurnover: (HD && HD.avgTurnover != null) ? HD.avgTurnover : null,
      realHeat: !!(HD && (HD.turnoverTrend || HD.rank != null))
    };
  }
  var sentiment = (ov && ov.sentiment) || (base && base.sentiment) || null;
  var reports = (base && base.reports) || [];
  var events = (base && base.events) || [];
  var celebrity = (base && base.celebrity_quotes) || [];
  var userMarks = (ov && ov.userMarks) || {};
  return { sentiment: sentiment, news: news, heat: heat, reports: reports, events: events, celebrity: celebrity, userMarks: userMarks, social: SD };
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
    band + yAxis + xAxis + med + mainLine + amtLine + cur + '</svg>';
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
    provHTML + '</div>';

  return head + summary + curReadout + amtSummary + turnover5ySVG(st) + legend + floatLine + amtNote + srcNote + '</div>';
}

// 计算多维度情绪/热度（方向性维度参与综合评分，热度维度仅展示关注度）

function computeSentimentDimensions(s, sd) {
  var dims = [];
  // 1. 新闻情绪
  if (sd.news && sd.news.length) {
    var nb = 0, ne = 0;
    sd.news.forEach(function (n) {
      var x = normSent(n.sentiment);
      if (x === '利好') nb++; else if (x === '利空') ne++;
    });
    dims.push({ key: 'news', label: '新闻情绪', score: sentScoreFromPolar(nb, ne, nb + ne), type: 'sent' });
  }
  // 2. 社媒多空
  if (sd.heat && sd.heat.socialBullBear) {
    var b = sd.heat.socialBullBear.bull || 0, r = sd.heat.socialBullBear.bear || 0;
    dims.push({ key: 'social', label: '社媒多空', score: sentScoreFromPolar(b, r, b + r), type: 'sent' });
  }
  // 3. 研报评级
  if (sd.reports && sd.reports.length) {
    var sum = 0, cnt = 0;
    sd.reports.forEach(function (rp) {
      var rt = rp.rating;
      if (rt === '买入' || rt === '增持') sum += 1;
      else if (rt === '减持' || rt === '卖出') sum -= 1;
      cnt++;
    });
    dims.push({ key: 'report', label: '研报评级', score: Math.round(50 + (sum / cnt) * 50), type: 'sent' });
  }
  // 4. 名人言论（样本 + 名人模块关联，去重）
  var celebMerged = (typeof getCelebrityQuotesForStock === 'function')
    ? sd.celebrity.concat(getCelebrityQuotesForStock(s.symbol))
    : sd.celebrity.slice();
  var seen = {};
  celebMerged = celebMerged.filter(function (c) { if (seen[c.quote]) return false; seen[c.quote] = 1; return true; });
  var agg = (typeof aggregateCelebritySentiment === 'function') ? aggregateCelebritySentiment(celebMerged) : null;
  if (agg && agg.total > 0) dims.push({ key: 'celeb', label: '名人言论', score: sentScoreFromPolar(agg.bull, agg.bear, agg.total), type: 'sent' });
  // 5. 情绪趋势（当前情绪水平）
  if (sd.sentiment && sd.sentiment.score != null) dims.push({ key: 'trend', label: '情绪趋势', score: sd.sentiment.score, type: 'sent' });
  else if (sd.sentiment && sd.sentiment.trend && sd.sentiment.trend.length) dims.push({ key: 'trend', label: '情绪趋势', score: sd.sentiment.trend[sd.sentiment.trend.length - 1], type: 'sent' });
  // 5b. 我的手动情绪研判（手动录入，纳入综合评分，权重同趋势 0.20）
  if (s.opinion && s.opinion.manualScore != null) dims.push({ key: 'manual', label: '我的研判', score: s.opinion.manualScore, type: 'sent' });
  // 6/7. 热度维度（关注度，非方向性）
  if (sd.heat && sd.heat.turnoverTrend) dims.push({ key: 'activity', label: '成交活跃度', score: heatLevel(sd.heat.turnoverTrend), type: 'heat' });
  if (sd.heat && sd.heat.searchTrend) dims.push({ key: 'search', label: '搜索热度', score: heatLevel(sd.heat.searchTrend), type: 'heat' });
  // 8. 5 年换手率分位（热度维度）：近30日的「成交活跃度」看的是短期相对位置，
  //    这一维给的是当前换手率在自身 5 年分布中的百分位，长短周期互补、并存不冲突。
  //    与上面两维一样是 type:'heat'（关注度），不参与 computeSentScore 的方向性加权。
  //    注：同卡的「成交额」与换手率量纲不同（金额 vs 比率），不做归一也不接入任何维度评分，
  //        只在卡片内并列展示作为热度参考 —— 避免把两种量纲混进同一个 0-100 分。
  var to5 = turnover5yStats(s && s.symbol);
  if (to5.available && to5.rankPct != null) {
    dims.push({ key: 'turnover5y', label: '换手率分位', score: Math.round(to5.rankPct), type: 'heat' });
  }
  return { dims: dims, celebMerged: celebMerged, agg: agg };
}

// 多维情绪/热度雷达图（SVG，六~七轴）

function renderSentimentRadar(dims) {
  if (!dims || dims.length < 3) return '<div class="placeholder-empty sm">维度不足，暂无法绘制雷达</div>';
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
    labels += '<text x="' + lp[0].toFixed(1) + '" y="' + (lp[1] + 3).toFixed(1) + '" text-anchor="' + anchor + '" font-size="11" fill="#7A7368">' + dims[i].label + '</text>';
  }
  var dp = [];
  for (var j = 0; j < n; j++) { var r = (dims[j].score == null ? 50 : dims[j].score) / 100 * R; var q = pt(j, r); dp.push(q[0].toFixed(1) + ',' + q[1].toFixed(1)); }
  var poly = '<polygon points="' + dp.join(' ') + '" class="sent-radar-fill" stroke-width="2"/>';
  var dots = '';
  for (var k = 0; k < n; k++) { var r2 = (dims[k].score == null ? 50 : dims[k].score) / 100 * R; var q2 = pt(k, r2); dots += '<circle cx="' + q2[0].toFixed(1) + '" cy="' + q2[1].toFixed(1) + '" r="5" class="sent-radar-dot" data-tip="' + tipAttr(dims[k].label + ' ' + (dims[k].score == null ? '—' : dims[k].score) + ' / 100') + '"/>'; }
  return '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" height="' + H + '" class="sent-radar-svg">' + rings + axes + poly + dots + labels + '</svg>';
}

// 维度判定：看多/看空/中性

function dimVerdict(sc) {
  if (sc == null) return { t: '待接入', c: 'sent-dim-mid' };
  if (sc >= 60) return { t: '看多', c: 'sent-dim-bull' };
  if (sc <= 40) return { t: '看空', c: 'sent-dim-bear' };
  return { t: '中性', c: 'sent-dim-mid' };
}

// 小红书 / 抖音 / 百度 单个社媒平台讨论热度卡片
// 数据：sd.social[tag] = { discussTrend:[近30天讨论量], bull, bear, heatScore, fetchedAt }（真实快照·非实时）
// 无数据（平台无免费接口或未抓取）：诚实渲染「待接入」骨架，不编造数字

function renderSocialPlatformCard(name, tag, data) {
  var has = data && Array.isArray(data.discussTrend) && data.discussTrend.length;
  var tagTxt = has ? '快照·非实时' : '待接入';
  var html = '<div class="panel-card" id="sentSocial_' + tag + '"><div class="panel-card-title">' + name + ' 讨论热度 <span class="src-tag">' + tagTxt + '</span></div>';
  if (!has) {
    html += '<div class="placeholder-empty sm">该平台无可脚本化的个股热度接口：百度指数明确屏蔽金融类关键词，小红书/抖音需登录签名且反爬。暂以「待接入」呈现；真实数据需后端抓取或官方数据合作后写入 social_data.js（与 heat_data.js 同模式）。</div></div>';
    return html;
  }
  html += '<div class="cap-sub-label">讨论量趋势（近30天）</div>' + renderOpinionTrendSVG(data.discussTrend);
  if (data.heatScore != null) html += '<span class="metric-ph-val">热度值 ' + data.heatScore + ' / 100</span>';
  if (data.bull != null && data.bear != null) {
    html += '<div class="cap-sub-label">多空情绪（样本讨论极性）</div>' +
      renderPercentBar('看多', data.bull, 'var(--up,#C0392B)') +
      renderPercentBar('看空', data.bear, 'var(--down,#1E8E5A)');
  }
  if (data.fetchedAt) html += '<div class="cap-sub-label">快照抓取于 ' + opEsc(data.fetchedAt) + ' · 非实时</div>';
  html += '</div>';
  return html;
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
  // 无数据降级
  if (!dims.length && !sd.news.length && !sd.reports.length && !sd.celebrity.length && !sd.heat && !mgmtList.length) {
    el.innerHTML = '<div class="section-title">情绪面</div>' +
      renderPlaceholderCard('市场情绪与舆论聚合', '<div class="placeholder-empty">数据·待接入</div>', {});
    return;
  }

  // 已移除「情绪概览(sentOverview)」「我的情绪/舆论记录(sentManual)」两张空模块卡片（2026 决策 E）：
  // 综合情绪分已由雷达 + 多维分解卡片承载，手动研判/备注超出当前范围。保留 sentHeat / sentNews / 研报等。

  // 2. 情绪/热度雷达 + 多维分解
  var chips = dims.map(function (d) {
    var v = dimVerdict(d.score);
    var suffix = d.type === 'heat' ? ' · 热度' : '';
    return '<div class="sent-dim-chip ' + v.c + '"><span class="sent-dim-label">' + d.label + suffix + '</span>' +
      '<span class="sent-dim-val">' + (d.score == null ? '—' : d.score) + '</span>' +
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
    // 社媒多空
    if (hd.socialBullBear) {
      heatHTML += '<div class="cap-sub-label">社媒多空情绪</div>' +
        renderPercentBar('看多', hd.socialBullBear.bull, 'var(--up,#C0392B)') +
        renderPercentBar('看空', hd.socialBullBear.bear, 'var(--down,#1E8E5A)');
    }
  } else {
    heatHTML += renderSkeletonMini('待接入（暂无热度序列数据）');
  }
  heatHTML += '</div>';

  // 4. 相关新闻（含手动标注）
  var newsSorted = (sd.news || []).slice().sort(function (a, b) { return (b.time || '').localeCompare(a.time || ''); });
  var userMarks = sd.userMarks;
  var newsItems = newsSorted.map(function (n, i) {
    var cur = userMarks[i];
    var btns = ['利好', '利空', '中性'].map(function (m) {
      var active = cur === m ? ' active' : '';
      var c = m === '利好' ? 'op-mk-bull' : m === '利空' ? 'op-mk-bear' : 'op-mk-mid';
      return '<span class="op-mark-btn ' + c + active + '" onclick="markNewsSentiment(\'' + s.symbol + '\',' + i + ',\'' + m + '\')">' + m + '</span>';
    }).join('');
    return '<div class="op-news-item">' +
      '<div class="op-news-head"><span class="op-news-sent ' + opNewsSentClass(normSent(n.sentiment)) + '">' + opEsc(normSent(n.sentiment)) + '</span>' +
      '<span class="op-news-title">' + opEsc(n.title) + '</span>' +
      '<span class="op-news-time">' + opEsc(n.time) + '</span></div>' +
      '<div class="op-news-sum">' + opEsc(n.summary || '') + '</div>' +
      '<div class="op-news-foot"><span class="op-news-src">来源：' + opEsc(n.source || '') + '</span>' +
      '<span class="op-news-marks">我的标注：' + btns + '</span></div></div>';
  }).join('');
  var newsHTML = '<div class="panel-card" id="sentNews"><div class="panel-card-title">相关新闻' + (newsIsLive ? '' : sampleBadge) + '</div>' +
    (newsItems || '<div class="placeholder-empty sm">待接入新闻源</div>') + '</div>';

  // 5. 关联名人言论（样本 + 名人模块关联）
  var agg = ss.agg; var celebMerged = ss.celebMerged || [];
  var vclsShort = agg ? agg.vcls.replace('cel-agg-', '') : 'none';
  var aggHTML = '';
  if (agg) {
    aggHTML = '<div class="op-celeb-agg ' + vclsShort + '">' +
      '<div class="op-celeb-agg-head"><span class="op-celeb-agg-verdict">' + opEsc(agg.verdict) + '</span>' +
      '<span class="op-celeb-agg-count">共 ' + agg.total + ' 条关联言论</span></div>' +
      '<div class="op-celeb-bar"><span class="op-celeb-bar-seg bull" style="width:' + agg.bullPct + '%"></span>' +
      '<span class="op-celeb-bar-seg neu" style="width:' + agg.neuPct + '%"></span>' +
      '<span class="op-celeb-bar-seg bear" style="width:' + agg.bearPct + '%"></span></div>' +
      '<div class="op-celeb-agg-legend">利好 ' + agg.bull + ' · 中性 ' + agg.neutral + ' · 利空 ' + agg.bear + '</div>' +
      (agg.total > 0 ? '<div class="op-celeb-agg-note">注：对「' + opEsc(s.name) + '」关联言论的主动汇总，仅作信息参考，不构成投资建议。</div>' : '') +
      '</div>';
  }
  var celebItems = celebMerged.map(function (c) {
    var stCls = (c.stance === '看多' || c.stance === '中性偏多') ? 'op-sent-bull'
      : (c.stance === '看空' || c.stance === '中性偏空') ? 'op-sent-bear' : 'op-sent-mid';
    var stTag = c.stance ? ' · <span class="' + stCls + '">方向:' + opEsc(c.stance) + '</span>' : '';
    return '<div class="op-celeb-item"><div class="op-celeb-quote">“' + opEsc(c.quote) + '”</div>' +
      '<div class="op-celeb-meta"><b>' + opEsc(c.name) + '</b> · ' + opEsc(c.title) + ' · ' + opEsc(c.date) + ' · ' +
      '<span class="' + opNewsSentClass(c.sentiment) + '">' + opEsc(c.sentiment) + '</span>' + stTag + '</div></div>';
  }).join('');
  var celebHTML = '<div class="panel-card" id="sentCeleb"><div class="panel-card-title">关联名人言论<span class="example-badge">来自名人模块</span>' + sampleBadge + '</div>' +
    aggHTML + (celebItems || '<div class="placeholder-empty sm">暂无关联到该股票的名人观点</div>') + '</div>';

  // 6. 公司管理层公开言论（数据：window.MANAGEMENT_SPEECHES）
  var mgmtHTML = renderManagementSpeeches(s, mgmtList);

  var realGroupHTML =
    '<div class="detail-group real">' +
      '<div class="detail-group-h">真实组 <span class="gh-sub">实时 / 有源数据</span></div>' +
      heatHTML + renderTurnover5yCard(s) + renderNewsModule(s) + newsHTML +
      (typeof renderResearchTrackCard === 'function' ? renderResearchTrackCard(s) : '') +
    '</div>';
  var sampleGroupHTML =
    '<div class="detail-group sample">' +
      '<div class="detail-group-h">样本组 <span class="gh-sub">样本 · 非实时（公开报道整理）</span></div>' +
      celebHTML + mgmtHTML +
    '</div>';
  el.innerHTML = renderSectionNav('sentNav', SENT_NAV_ITEMS) +
    '<div class="section-title">情绪面</div>' +
    '<div class="src-note">数据来源：<b>新闻（部分实时·东财）/ 名人言论</b> 取自样本舆论（<code>OPINION_DATA</code>·离线）· <b>热度</b> 取自真实数据（东方财富·换手率/成交量/人气榜）· <b>研报</b> 见「研报跟踪」（真实）</div>' +
    '<div class="detail-group"><div class="detail-group-h">概览 <span class="gh-sub">情绪雷达</span></div>' + radarHTML + '</div>' +
    realGroupHTML + sampleGroupHTML;
  initDetailNavSpy('sentNav', SENT_NAV_ITEMS);
  // 上下文笔记：在情绪面各卡片标题注入徽标 + 写笔记入口
  noteDecorateDetailTab('sent');
  // 板块说明：在情绪面各卡片标题注入「📖 说明」入口（与写笔记并排）
  decorateSectionExplainDetailTab('sent');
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
  var html = '<div class="panel-card" id="sentMgmt"><div class="panel-card-title">公司管理层公开言论 <span class="src-tag">公开报道整理</span></div>';
  if (!list || !list.length) {
    html += '<div class="placeholder-empty sm">暂无该公司管理层公开言论样本（可由 IR / 新闻源实时接入）</div></div>';
    return html;
  }
  var items = list.map(function (sp) {
    var link = mgmtDetailLink(sp, s.name);
    return '<div class="mgmt-item">' +
      '<div class="mgmt-head">' +
        '<span class="mgmt-speaker">' + opEsc(sp.speaker) + '</span>' +
        '<span class="mgmt-title">' + opEsc(sp.title) + '</span>' +
        '<span class="mgmt-date">' + opEsc(sp.date) + '</span>' +
      '</div>' +
      '<div class="mgmt-sum">' + opEsc(sp.summary) + '</div>' +
      '<div class="mgmt-foot">' +
        '<span class="mgmt-source">来源：' + opEsc(sp.source || '') + '</span>' +
        '<a class="mgmt-link" href="' + opEsc(link) + '" target="_blank" rel="noopener noreferrer">查看详情 ›</a>' +
      '</div>' +
    '</div>';
  }).join('');
  html += items + '</div>';
  return html;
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
