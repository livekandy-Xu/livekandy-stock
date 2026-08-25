// ============= PEG 与历史估值（推算） =============
// M2：在「内在估值」Tab 新增 PEG 展示行 + 历史 PE(TTM) 走势图。
//
// 数据源说明（诚实标注）：
//   经探查，当前 akshare 1.18.78 已移除历史估值接口（乐咕/新浪源失效），
//   东财直连亦取不到历史 PE 序列。故历史 PE 改用「真实价格 + 年报EPS」推算：
//     - 价格来自 price_history（腾讯源真实日频收盘价，需 has_full_data 为真）
//     - 年度 EPS = 年报归母净利润(亿元) ÷ 总股数(亿股)
//     - 年内线性插值得到每日 EPS，PE(t) = 收盘价(t) ÷ EPS(t)
//   仅当个股有 ≥2 个年度财报且价格真实抓取时才推算；否则标「暂无历史数据」。

// 基于真实价格与年报EPS推算历史 PE(TTM) 月度序列。
// 返回 [{date:'YYYY-MM-DD', close, pe}]（按月降采样），无法推算时返回 null。
function calcHistoryPE(s) {
  const ph = s.price_history;
  if (!ph || !ph.dates || !ph.closes || ph.dates.length < 120) return null;
  if (s.has_full_data !== true) return null; // 价格须为真实抓取（避免用合成价推算误导）
  const af = s.annual_financials;
  const shares = s.total_shares_yi;
  if (!af || !shares || shares <= 0) return null;

  const years = Object.keys(af).map(Number)
    .filter(function (y) { return af[y] && af[y].profit > 0; })
    .sort(function (a, b) { return a - b; });
  if (years.length < 2) return null; // 至少 2 年财报才能跨年插值

  const epsByYear = {};
  years.forEach(function (y) { epsByYear[y] = af[y].profit / shares; }); // 元/股
  const firstY = years[0], lastY = years[years.length - 1];

  function interpEps(dateStr) {
    const y = parseInt(dateStr.slice(0, 4), 10);
    const mo = parseInt(dateStr.slice(5, 7), 10);
    const da = parseInt(dateStr.slice(8, 10), 10);
    const dim = new Date(y, mo, 0).getDate();
    const frac = (mo - 1 + (da - 1) / dim) / 12; // 年内比例 0..1
    let eps;
    if (y <= firstY) eps = epsByYear[firstY];
    else if (y >= lastY) eps = epsByYear[lastY];
    else {
      let lo = firstY, hi = lastY;
      for (let k = 0; k < years.length - 1; k++) {
        if (years[k] < y && years[k + 1] >= y) { lo = years[k]; hi = years[k + 1]; break; }
      }
      const f = (y + frac - lo) / (hi - lo);
      eps = epsByYear[lo] + (epsByYear[hi] - epsByYear[lo]) * Math.max(0, Math.min(1, f));
    }
    return eps;
  }

  const daily = [];
  for (let i = 0; i < ph.dates.length; i++) {
    const eps = interpEps(ph.dates[i]);
    const close = ph.closes[i];
    const pe = eps > 0 ? close / eps : 0;
    daily.push({ date: ph.dates[i], close: close, pe: pe });
  }

  // 月度降采样：取每月最后一个交易日
  const byMonth = {};
  daily.forEach(function (r) {
    const m = r.date.slice(0, 7);
    if (!(m in byMonth) || r.date > byMonth[m].date) byMonth[m] = r;
  });
  const months = Object.keys(byMonth).sort();
  return months.map(function (m) { return byMonth[m]; });
}

// 双轴 SVG：左轴 PE（橙红），右轴价格（蓝）。
function renderPEChartSVG(series) {
  const W = 680, H = 240, PL = 46, PR = 52, PT = 16, PB = 30;
  const n = series.length;
  const pes = series.map(function (r) { return r.pe; });
  const cls = series.map(function (r) { return r.close; });
  let peMin = Math.min.apply(null, pes), peMax = Math.max.apply(null, pes);
  let cMin = Math.min.apply(null, cls), cMax = Math.max.apply(null, cls);
  if (peMax - peMin < 1e-6) { peMin -= 1; peMax += 1; }
  if (cMax - cMin < 1e-6) { cMin -= 1; cMax += 1; }

  function x(i) { return PL + (W - PL - PR) * (n <= 1 ? 0 : i / (n - 1)); }
  function yPe(v) { return PT + (H - PT - PB) * (1 - (v - peMin) / (peMax - peMin)); }
  function yC(v) { return PT + (H - PT - PB) * (1 - (v - cMin) / (cMax - cMin)); }

  let pePts = '', cPts = '';
  series.forEach(function (r, i) {
    pePts += x(i).toFixed(1) + ',' + yPe(r.pe).toFixed(1) + ' ';
    cPts += x(i).toFixed(1) + ',' + yC(r.close).toFixed(1) + ' ';
  });

  // 月份标签（约 6 个）
  let xlabels = '';
  const step = Math.max(1, Math.floor(n / 6));
  for (let i = 0; i < n; i += step) {
    xlabels += '<text x="' + x(i).toFixed(1) + '" y="' + (H - 10) + '" class="pe-axis-x" text-anchor="middle">' + series[i].date.slice(0, 7) + '</text>';
  }
  // 左轴 PE 刻度（橙红）
  let yl = '';
  [peMin, (peMin + peMax) / 2, peMax].forEach(function (v) {
    const yy = yPe(v).toFixed(1);
    yl += '<text x="' + (PL - 6) + '" y="' + (parseFloat(yy) + 3) + '" class="pe-axis-y pe-pe" text-anchor="end">' + v.toFixed(1) + '</text>';
  });
  // 右轴价格刻度（蓝）
  let yr = '';
  [cMin, (cMin + cMax) / 2, cMax].forEach(function (v) {
    const yy = yC(v).toFixed(1);
    yr += '<text x="' + (W - PR + 6) + '" y="' + (parseFloat(yy) + 3) + '" class="pe-axis-y pe-price" text-anchor="start">' + v.toFixed(2) + '</text>';
  });

  const lastX = x(n - 1).toFixed(1);
  const lastPeY = yPe(series[n - 1].pe).toFixed(1);
  const lastCY = yC(series[n - 1].close).toFixed(1);
  const tip = '历史PE(TTM) ' + peMin.toFixed(1) + '~' + peMax.toFixed(1) + '，当前 ' + series[n - 1].pe.toFixed(2);

  // 逐月全高命中列（悬停读数）：鼠标在绘图区任意高度时，按横轴月份显示该月全部数据（PE + 价格）
  const colW = Math.max(2, (W - PL - PR) / (n <= 1 ? 1 : (n - 1)));
  let colHits = '';
  series.forEach(function (r, i) {
    const cx = x(i);
    let rx = cx - colW / 2;
    if (rx < PL) rx = PL;
    if (rx + colW > W - PR) rx = W - PR - colW;
    colHits += '<rect x="' + rx.toFixed(1) + '" y="' + PT + '" width="' + colW.toFixed(1)
      + '" height="' + (H - PT - PB) + '" fill="transparent" class="svg-colhit" data-tip="'
      + peTipAttr(r.date.slice(0, 7) + '\nPE：' + r.pe.toFixed(2) + '\n价格：' + r.close.toFixed(2)) + '"/>';
  });

  return '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" preserveAspectRatio="xMidYMid meet" class="pe-chart-svg">'
    + '<line x1="' + PL + '" y1="' + PT + '" x2="' + PL + '" y2="' + (H - PB) + '" class="pe-grid"/>'
    + '<line x1="' + (W - PR) + '" y1="' + PT + '" x2="' + (W - PR) + '" y2="' + (H - PB) + '" class="pe-grid"/>'
    + yl + yr + xlabels
    + '<polyline points="' + cPts.trim() + '" fill="none" stroke="#4e9af1" stroke-width="1.3" opacity="0.85" data-tip="价格(右轴)"/>'
    + '<polyline points="' + pePts.trim() + '" fill="none" stroke="#e8743b" stroke-width="1.6" data-tip="' + tip + '"/>'
    + '<circle cx="' + lastX + '" cy="' + lastPeY + '" r="3" fill="#e8743b"/>'
    + '<circle cx="' + lastX + '" cy="' + lastCY + '" r="3" fill="#4e9af1"/>'
    + colHits
    + '</svg>';
}

// 渲染 #peValuationBox：PEG 行 + 历史 PE 走势图 + 当前估值指标。
function updatePEValuation(s) {
  const el = document.getElementById('peValuationBox');
  if (!el) return;

  const pe = s.pe_ttm || 0;
  const g = estimateGrowthRate(s);
  const peg = (pe > 0 && g > 0) ? pe / g : null;

  // PEG 判断（林奇阈值）
  let pegText = '—', pegCls = 'peg-mid';
  if (peg != null) {
    if (peg < 0.5) { pegText = '严重低估'; pegCls = 'peg-low'; }
    else if (peg < 1) { pegText = '低估'; pegCls = 'peg-low'; }
    else if (peg < 1.5) { pegText = '合理'; pegCls = 'peg-mid'; }
    else { pegText = '偏高'; pegCls = 'peg-high'; }
  }

  // g 口径说明
  const fin = s.annual_financials || {};
  const years = Object.keys(fin).map(Number).sort();
  let gNote;
  if (years.length >= 2) gNote = 'g 取近3年利润/营收复合增长(CAGR，财报)';
  else if (s.pb > 0 && s.pe_ttm > 0) gNote = 'g 取 ROE×留存率推算';
  else if (Object.keys(s.annual_dividends || {}).length >= 2) gNote = 'g 取分红增长率';
  else gNote = 'g 取默认 8%';

  // 推算历史 PE 序列
  const series = calcHistoryPE(s);
  let chartHtml, statHtml = '';
  if (series && series.length >= 6) {
    chartHtml = renderPEChartSVG(series);
    const pes = series.map(function (r) { return r.pe; });
    const peMin = Math.min.apply(null, pes), peMax = Math.max.apply(null, pes);
    const cur = pes[pes.length - 1];
    const below = pes.filter(function (v) { return v >= cur; }).length;
    const pct = below / pes.length * 100;
    statHtml = '<div class="note">区间 PE ' + peMin.toFixed(1) + '–' + peMax.toFixed(1)
      + '，当前 ' + cur.toFixed(2) + '；历史分位约 ' + pct.toFixed(0) + '%（越低越便宜）。'
      + '推算口径：年报归母净利润÷总股数得年度EPS，年内线性插值，PE=收盘价÷EPS。仅供参考，非官方历史PE。</div>';
  } else {
    chartHtml = '<div class="placeholder-empty">暂无历史估值数据（需先获取完整历史数据，且个股至少有 2 个年度财报，方可基于真实价格与年报EPS推算 PE 历史）</div>';
  }

  // 当前 PS(TTM) 估算（市值÷最新年报营收）
  let psText = '—';
  if (years.length) {
    const rev = fin[years[years.length - 1]].revenue;
    if (rev > 0 && s.total_market_cap_yi > 0) psText = (s.total_market_cap_yi / rev).toFixed(2);
  }

  el.innerHTML = ''
    + '<div class="section-title">PEG 与历史估值（推算）</div>'
    + '<div class="peg-row">'
    +   '<div class="peg-main"><span class="peg-label">PEG</span><span class="peg-val">' + (peg != null ? peg.toFixed(2) : '—') + '</span>'
    +   '<span class="peg-sub">PE(TTM) ' + pe.toFixed(2) + ' ÷ g ' + g.toFixed(1) + '%</span></div>'
    +   '<div class="peg-judge ' + pegCls + '">' + pegText + '</div>'
    + '</div>'
    + '<div class="note">' + gNote + '。PEG&lt;1 通常低估，≈1 合理，&gt;1.5 偏高（林奇规则）。</div>'
    + '<div class="pe-chart-block">'
    +   '<div class="pe-chart-title">历史 PE(TTM) 走势（橙线·左轴）　价格（蓝线·右轴）　基于真实价格与年报EPS推算</div>'
    +   chartHtml
    + '</div>'
    + '<div class="pe-current-metrics">'
    +   '<span class="metric-tag"><span class="label">当前 PE</span><span class="val">' + pe.toFixed(2) + '</span></span>'
    +   '<span class="metric-tag"><span class="label">当前 PB</span><span class="val">' + (s.pb ? s.pb.toFixed(2) : '—') + '</span></span>'
    +   '<span class="metric-tag"><span class="label">估算 PS</span><span class="val">' + psText + '</span></span>'
    + '</div>'
    + statHtml;
}

// ============= 年度 ROE 历史（叠加到 5 年 PE 图，独立右轴） =============
// 数据源：js/roe_history.js（fetch_roe_history.py 抓取 akshare
//   stock_financial_analysis_indicator 的『净资产收益率(%)』年报口径）。
// 该文件缺失 / 该股无数据时全部走降级分支，绝不编造占位值。

// data-tip 转义：优先复用全局 tipAttr（panels.js），在 node/vm 等无该全局的环境下本地兜底。
function peTipAttr(v) {
  if (typeof tipAttr === 'function') return tipAttr(v);
  return String(v == null ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// 读取个股年度 ROE 历史 → [{year, roe, roeWeighted}]（按年升序，已过滤非法值）。
// 无数据统一返回 []（前端据此降级）。
function getRoeHistory(s) {
  if (!s || !s.symbol) return [];
  var store = null;
  if (typeof ROE_HISTORY !== 'undefined' && ROE_HISTORY) store = ROE_HISTORY;
  else if (typeof globalThis !== 'undefined' && globalThis.ROE_HISTORY) store = globalThis.ROE_HISTORY;
  if (!store || !store.bySymbol) return [];
  var raw = store.bySymbol[s.symbol];
  if (!raw || !raw.length) return [];
  var out = [];
  for (var i = 0; i < raw.length; i++) {
    var r = raw[i];
    if (!r) continue;
    var year = parseInt(r.year, 10);
    var roe = typeof r.roe === 'number' ? r.roe : parseFloat(r.roe);
    if (!isFinite(year) || !isFinite(roe)) continue; // 缺失年份直接跳过，不插值补位
    var w = (r.roeWeighted == null) ? null : parseFloat(r.roeWeighted);
    out.push({ year: year, roe: roe, roeWeighted: isFinite(w) ? w : null });
  }
  out.sort(function (a, b) { return a.year - b.year; });
  return out;
}

// 把年度 ROE 映射到月度 PE 序列的 x 索引上。
// 规则：取该年份在窗口内出现的最后一个月（≈年末 12 月）；该年完全不在窗口内则丢弃。
function mapRoeToSeriesIndex(series, roeList) {
  if (!series || !series.length || !roeList || !roeList.length) return [];
  var idxByYear = {};
  for (var i = 0; i < series.length; i++) {
    var y = parseInt(String(series[i].date).slice(0, 4), 10);
    if (isFinite(y)) idxByYear[y] = i; // 后写覆盖前写 → 落在该年最后一个月
  }
  var pts = [];
  for (var k = 0; k < roeList.length; k++) {
    var r = roeList[k];
    var idx = idxByYear[r.year];
    if (idx === undefined) continue;
    pts.push({ i: idx, year: r.year, roe: r.roe, roeWeighted: r.roeWeighted, date: series[idx].date, pe: series[idx].pe });
  }
  pts.sort(function (a, b) { return a.i - b.i; });
  return pts;
}

// 1/2/5×10^k 的「整齐」刻度步长
function peNiceStep(span, targetTicks) {
  var ticks = targetTicks > 0 ? targetTicks : 4;
  var raw = (span > 0 ? span : 1) / ticks;
  var mag = Math.pow(10, Math.floor(Math.log(raw) / Math.LN10));
  if (!isFinite(mag) || mag <= 0) mag = 1;
  var norm = raw / mag;
  var mult = norm <= 1 ? 1 : (norm <= 2 ? 2 : (norm <= 5 ? 5 : 10));
  return mult * mag;
}

// ROE 右轴范围：正值区间以 0 为基线更直观；含负值（亏损年）时向下取整到整步长。
function peRoeAxis(vals) {
  var lo = Math.min.apply(null, vals);
  var hi = Math.max.apply(null, vals);
  if (lo > 0) lo = 0;
  if (hi < 0) hi = 0;
  if (hi - lo < 1e-6) { hi = lo + 1; }
  var step = peNiceStep(hi - lo, 4);
  lo = Math.floor(lo / step) * step;
  hi = Math.ceil(hi / step) * step;
  if (hi - lo < 1e-6) hi = lo + step;
  var ticks = [];
  for (var v = lo; v <= hi + step * 0.001 && ticks.length < 8; v += step) {
    ticks.push(Math.round(v * 1e6) / 1e6);
  }
  return { lo: lo, hi: hi, step: step, ticks: ticks };
}

// ============= 技术面 5 年 PE 走势图 + 平均 PE（+ ROE 叠加） =============
// 与「内在估值」Tab 的 peValuationBox（双轴：PE+价格）侧重不同：
//   此处只看 PE 单线（5 年），加平均 PE 水平线 + 5y 区间低/高/平均/当前分位统计带，
//   并叠加真实年度 ROE 走势（紫线·独立右轴，百分比）。
// 数据源：PE 由 calcHistoryPE 推算（真实价格 + 年报EPS 年内插值）；
//         ROE 取 ROE_HISTORY.bySymbol[symbol]（东方财富年报口径，真实抓取）。
// 5 年窗口裁剪：取月度序列最后 60 个月，< 6 月则标 placeholder。
function renderTechPE5y(s) {
  const fullSeries = calcHistoryPE(s);
  if (!fullSeries || fullSeries.length < 6) {
    return '<div class="placeholder-empty">暂无 5 年 PE 数据（需先获取完整历史价格，且个股至少有 2 个年度财报）</div>';
  }
  const series = fullSeries.slice(-60); // 最近 60 月（≈5 年）
  const pes = series.map(function (r) { return r.pe; });
  const peMin = Math.min.apply(null, pes);
  const peMax = Math.max.apply(null, pes);
  const peAvg = pes.reduce(function (a, b) { return a + b; }, 0) / pes.length;
  const cur = pes[pes.length - 1];
  // 当前分位 = 历史上 ≤ 当前的占比
  const belowOrEq = pes.filter(function (v) { return v <= cur; }).length;
  const pct = belowOrEq / pes.length * 100;
  const pctCls = pct <= 20 ? 'up' : pct >= 80 ? 'down' : 'flat';
  const avgCls = cur < peAvg * 0.8 ? 'up' : (cur > peAvg * 1.2 ? 'down' : 'flat');

  // ROE 叠加：先算出可落在 5y 窗口内的年度点，据此决定右轴留白宽度
  const roeAll = getRoeHistory(s);
  const roePts = mapRoeToSeriesIndex(series, roeAll);
  const hasRoe = roePts.length >= 1;
  const roeAxis = hasRoe ? peRoeAxis(roePts.map(function (p) { return p.roe; })) : null;

  // 复用 renderPEChartSVG 画 PE（这里只关心 PE 走势，价格轴不展示 = 传 close = pe 占位以复用布局）
  // 改：在 5y 图里不显示价格线（聚焦 PE），自己手写一个更紧凑版本
  const W = 680, H = 220, PL = 46, PR = hasRoe ? 44 : 18, PT = 14, PB = 28;
  const n = series.length;
  if (peMax - peMin < 1e-6) { /* 不会发生,但护一下 */ }
  function x(i) { return PL + (W - PL - PR) * (n <= 1 ? 0 : i / (n - 1)); }
  function yPe(v) { return PT + (H - PT - PB) * (1 - (v - peMin) / (peMax - peMin)); }

  // PE 折线
  let pePts = '';
  series.forEach(function (r, i) {
    pePts += x(i).toFixed(1) + ',' + yPe(r.pe).toFixed(1) + ' ';
  });
  // 平均 PE 水平线
  const avgY = yPe(peAvg).toFixed(1);
  // 月份标签（约 6 个）
  let xlabels = '';
  const step = Math.max(1, Math.floor(n / 6));
  for (let i = 0; i < n; i += step) {
    xlabels += '<text x="' + x(i).toFixed(1) + '" y="' + (H - 8) + '" class="pe-axis-x" text-anchor="middle">' + series[i].date.slice(0, 7) + '</text>';
  }
  // 左轴 PE 刻度
  let yl = '';
  [peMin, (peMin + peMax) / 2, peMax].forEach(function (v) {
    const yy = yPe(v).toFixed(1);
    yl += '<text x="' + (PL - 6) + '" y="' + (parseFloat(yy) + 3) + '" class="pe-axis-y pe-pe" text-anchor="end">' + v.toFixed(1) + '</text>';
  });
  // 数据点 tips
  let hits = '';
  series.forEach(function (r, i) {
    hits += '<circle cx="' + x(i).toFixed(1) + '" cy="' + yPe(r.pe).toFixed(1) + '" r="9" fill="transparent" data-tip="'
      + peTipAttr(r.date + ' PE ' + r.pe.toFixed(2)) + '"/>';
  });
  const lastX = x(n - 1).toFixed(1);
  const lastY = yPe(cur).toFixed(1);

  // ---- ROE 叠加层（紫线·右轴百分比） ----
  const ROE_COLOR = '#8E44AD';
  let roeAxisLabels = '', roeLine = '', roeDots = '', roeHits = '';
  if (hasRoe) {
    const yRoe = function (v) {
      return PT + (H - PT - PB) * (1 - (v - roeAxis.lo) / (roeAxis.hi - roeAxis.lo));
    };
    const dec = roeAxis.step < 1 ? 1 : 0;
    roeAxis.ticks.forEach(function (v) {
      roeAxisLabels += '<text x="' + (W - PR + 6) + '" y="' + (yRoe(v) + 3).toFixed(1)
        + '" class="pe-axis-y pe-roe" text-anchor="start">' + v.toFixed(dec) + '%</text>';
    });
    if (roePts.length >= 2) {
      let rp = '';
      roePts.forEach(function (p) { rp += x(p.i).toFixed(1) + ',' + yRoe(p.roe).toFixed(1) + ' '; });
      const roeSpanTip = 'ROE 走势（右轴）：' + roePts[0].year + '–' + roePts[roePts.length - 1].year
        + ' 年报净资产收益率，' + roePts[0].roe.toFixed(2) + '% → ' + roePts[roePts.length - 1].roe.toFixed(2) + '%';
      roeLine = '<polyline points="' + rp.trim() + '" fill="none" stroke="' + ROE_COLOR
        + '" stroke-width="1.8" opacity="0.9" data-tip="' + peTipAttr(roeSpanTip) + '"/>';
    }
    roePts.forEach(function (p) {
      roeDots += '<circle cx="' + x(p.i).toFixed(1) + '" cy="' + yRoe(p.roe).toFixed(1) + '" r="3.2" fill="' + ROE_COLOR + '"/>';
      let tip = p.year + ' 年报　ROE ' + p.roe.toFixed(2) + '%\n'
        + 'ROE 口径：净资产收益率（摊薄，东方财富年报）';
      if (p.roeWeighted != null) tip += '\n加权 ROE：' + p.roeWeighted.toFixed(2) + '%';
      tip += '\n对应 PE：' + p.pe.toFixed(2) + '（' + p.date + '）';
      roeHits += '<circle cx="' + x(p.i).toFixed(1) + '" cy="' + yRoe(p.roe).toFixed(1)
        + '" r="9" fill="transparent" data-tip="' + peTipAttr(tip) + '"/>';
    });
  }

  const svg = '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" preserveAspectRatio="xMidYMid meet" class="pe-chart-svg">'
    + '<line x1="' + PL + '" y1="' + PT + '" x2="' + PL + '" y2="' + (H - PB) + '" class="pe-grid"/>'
    + '<line x1="' + (W - PR) + '" y1="' + PT + '" x2="' + (W - PR) + '" y2="' + (H - PB) + '" class="pe-grid"/>'
    + yl + roeAxisLabels + xlabels
    + '<line x1="' + PL + '" y1="' + avgY + '" x2="' + (W - PR) + '" y2="' + avgY + '" stroke="#888" stroke-width="1" stroke-dasharray="4 3" data-tip="5年平均 PE ' + peAvg.toFixed(2) + '"/>'
    + '<text x="' + (W - PR - 4) + '" y="' + (parseFloat(avgY) - 4) + '" text-anchor="end" font-size="10" fill="#888">avg ' + peAvg.toFixed(1) + '</text>'
    + '<polyline points="' + pePts.trim() + '" fill="none" stroke="#e8743b" stroke-width="1.6" data-tip="5年 PE 走势 ' + peMin.toFixed(1) + '~' + peMax.toFixed(1) + '，当前 ' + cur.toFixed(2) + '"/>'
    + '<circle cx="' + lastX + '" cy="' + lastY + '" r="3.5" fill="#e8743b"/>'
    + roeLine + roeDots
    + hits + roeHits
    + '</svg>';

  // 图例 / 指标区 / 口径说明（有无 ROE 两套文案，绝不编造占位数据）
  const roeLatest = hasRoe ? roePts[roePts.length - 1] : null;
  const titleHtml = '5 年 PE(TTM) 走势（橙线·左轴，基于真实价格与年报EPS推算）'
    + (hasRoe ? '　ROE 净资产收益率（紫线·右轴，年度·东方财富）' : '');
  const roeTagHtml = roeLatest
    ? '<span class="metric-tag"><span class="label">最新 ROE（' + roeLatest.year + '）</span>'
      + '<span class="val" style="color:' + ROE_COLOR + '">' + roeLatest.roe.toFixed(2) + '%</span></span>'
    : '';
  let roeNoteHtml;
  if (hasRoe) {
    roeNoteHtml = '<div class="note">ROE 走势（紫线·右轴）：'
      + roePts[0].year + '–' + roePts[roePts.length - 1].year + ' 年报「净资产收益率(%)」（摊薄口径，来源东方财富，真实抓取非推算），'
      + '按年份定位到该年末所在月份；右轴为独立百分比刻度（'
      + roeAxis.lo.toFixed(roeAxis.step < 1 ? 1 : 0) + '%~' + roeAxis.hi.toFixed(roeAxis.step < 1 ? 1 : 0) + '%）。'
      + 'PE 下行而 ROE 保持/上行，通常意味着「盈利能力未变差但估值变便宜」。</div>'
      + '<div class="note src-tag-warn">口径说明：此处 ROE 为<b>年度口径</b>。'
      + '季度 ROE 数据源暂缺——单季利润表（新浪）不含净资产字段，无法计算单季 ROE；'
      + '季度净利率代理亦不可得：单季利润表营收/净利为<b>累计同比值</b>，二者相除得到的是累计净利率而非单季净利率，若展示会误导，故不展示。'
      + '如需季度盈利节奏，请参考「财报跟踪（单季）」卡的营收/净利同比列。</div>';
  } else if (roeAll.length) {
    roeNoteHtml = '<div class="note">ROE 走势：暂无数据（年度 ROE 未落在近 5 年窗口内）</div>';
  } else {
    roeNoteHtml = '<div class="note">ROE 走势：暂无数据（数据源未提供）</div>';
  }

  return '<div class="pe-chart-block">'
    + '<div class="pe-chart-title">' + titleHtml + '</div>'
    + svg
    + '<div class="pe-current-metrics">'
    +   '<span class="metric-tag"><span class="label">5年平均 PE</span><span class="val">' + peAvg.toFixed(2) + '</span></span>'
    +   '<span class="metric-tag"><span class="label">5年最低</span><span class="val">' + peMin.toFixed(2) + '</span></span>'
    +   '<span class="metric-tag"><span class="label">5年最高</span><span class="val">' + peMax.toFixed(2) + '</span></span>'
    +   '<span class="metric-tag"><span class="label">当前 PE</span><span class="val ' + avgCls + '">' + cur.toFixed(2) + '</span></span>'
    +   '<span class="metric-tag"><span class="label">5年分位</span><span class="val ' + pctCls + '">' + pct.toFixed(0) + '%</span></span>'
    +   roeTagHtml
    + '</div>'
    + '<div class="note">分位 = 5 年月度 PE 中 ≤ 当前 PE 的占比，越低越便宜（≤20% 低估区间；≥80% 高估区间）。'
    + '平均 PE 虚线为 5 年算术平均；当前 vs 平均的偏离度可作估值温度参考。'
    + '推算口径：年报归母净利润÷总股数得年度EPS，年内线性插值得到每日 EPS，PE = 收盘价 ÷ EPS。仅供参考，非官方历史PE。'
    + '数据来源：价格取自实时行情快照（price_history）；ROE 取自真实年报（东方财富，经 /api/fetch_roe 抓取落 MySQL `roe_history`）。</div>'
    + roeNoteHtml
    + '<div class="mod-refresh-row"><button class="mod-refresh-btn" onclick="refreshModule(\'roe\', \'' + s.symbol + '\', \'' + opEsc((s && s.name) || '') + '\', this)">🔄 刷新ROE</button>'
    + '<span class="mod-refresh-hint">后端 /api/fetch_roe（东方财富年报ROE重抓）</span></div>'
    + '</div>';
}
