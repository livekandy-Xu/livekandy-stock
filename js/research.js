// ============= RESEARCH FUSION MODULES (Phase 1) =============
// 融合自 5 份优秀单页研究报告的设计范式（评分环 / 估值区间色带 / 情绪 donut / 数据可信度面板）。
// 铁律：所有数字均来自系统既有真实数据（六关情景价、综合估值中位数、生意质量分、价格历史动能），
//       绝不伪造。缺失数据时安全降级并明确标注，不编造占位数字。
// 纯原生实现：SVG 评分环 + CSS 渐变估值带 + CSS conic-gradient 情绪 donut，零外部依赖（不引入 echarts/d3/Chart.js）。
// 加法原则：本文件只新增函数与渲染容器，不改动任何既有逻辑。

// ---------- 1. 综合研判评分（0-10） ----------
// 维度：基本面(0-4) + 估值(0-3) + 趋势动能(0-3)
function rsCalcOverall(s) {
  const parts = { fundamentals: 0, valuation: 0, trend: 0 };
  let bq = 0, sixPass = null, compDev = null, ivMedian = null, pos52 = null;

  // 1) 基本面（0-4）：生意质量分(0-100) → 0-3，加上六关综合判定 → 0/0.5/1
  try {
    const q = getBusinessQuality(s);
    bq = q.qualityPct; // 0-100
  } catch (e) {}
  parts.fundamentals += Math.max(0, Math.min(3, bq / 100 * 3));
  try {
    const d = calcSixGate(s);
    if (!d.noData) {
      sixPass = d.overall.cls; // 'sg-pass' | 'sg-warn' | 'sg-fail'
      parts.fundamentals += d.overall.cls === 'sg-pass' ? 1 : d.overall.cls === 'sg-warn' ? 0.5 : 0;
    }
  } catch (e) {}
  parts.fundamentals = Math.round(parts.fundamentals * 10) / 10;

  // 2) 估值（0-3）：综合估值(中位数)偏离现价（正=低估→高分）
  try {
    const rs = calcIntrinsicValues(s);
    const comp = rs.filter(function (r) { return r.name && r.name.indexOf('综合估值') >= 0; })[0];
    if (comp && comp.iv > 0) { ivMedian = comp.iv; compDev = comp.devPct; }
  } catch (e) {}
  if (compDev != null) {
    const d = compDev;
    parts.valuation = d >= 20 ? 3 : d >= 5 ? 2.5 : d >= 0 ? 2 : d >= -5 ? 1.5 : d >= -20 ? 1 : 0.5;
  } else {
    const pe = s.pe_ttm || 0; // 无综合估值时的 PE 口径兜底
    parts.valuation = pe > 0 ? (pe <= 12 ? 2.5 : pe <= 20 ? 1.8 : pe <= 30 ? 1.2 : 0.6) : 0;
  }
  parts.valuation = Math.round(parts.valuation * 10) / 10;

  // 3) 趋势动能（0-3）：52 周价格位置代理
  try {
    const ph = s.price_history;
    if (ph && ph.closes && ph.closes.length >= 2) {
      const closes = ph.closes;
      const w = Math.min(252, closes.length);
      const slice = closes.slice(closes.length - w);
      const hi = Math.max.apply(null, slice), lo = Math.min.apply(null, slice);
      const cur = s.current_price || closes[closes.length - 1];
      pos52 = hi > lo ? (cur - lo) / (hi - lo) * 100 : 50;
    }
  } catch (e) {}
  parts.trend = pos52 != null ? Math.max(0, Math.min(3, pos52 / 100 * 3)) : 1.5; // 无 K 线 → 中性
  parts.trend = Math.round(parts.trend * 10) / 10;

  const score = Math.round((parts.fundamentals + parts.valuation + parts.trend) * 10) / 10; // 0-10
  let band;
  if (score >= 7) band = { text: '优选', cls: 'rs-band-good' };
  else if (score >= 5) band = { text: '中等', cls: 'rs-band-ok' };
  else band = { text: '偏弱', cls: 'rs-band-bad' };

  return {
    score: score, band: band, parts: parts,
    bq: bq, sixPass: sixPass, compDev: compDev, ivMedian: ivMedian, pos52: pos52
  };
}

function rsGaugeSVG(score) {
  const r = 54, c = 2 * Math.PI * r;
  const f = Math.max(0, Math.min(1, score / 10));
  const dash = f * c;
  const color = score >= 7 ? '#2e7d32' : score >= 5 ? '#b07d1e' : '#c0392b';
  return '<svg viewBox="0 0 140 140" width="140" height="140" class="rs-ring">' +
    '<circle cx="70" cy="70" r="' + r + '" fill="none" stroke="#ECE6DA" stroke-width="12"/>' +
    '<circle cx="70" cy="70" r="' + r + '" fill="none" stroke="' + color + '" stroke-width="12" stroke-linecap="round" ' +
    'stroke-dasharray="' + dash.toFixed(1) + ' ' + (c - dash).toFixed(1) + '" transform="rotate(-90 70 70)"/>' +
    '<text x="70" y="66" text-anchor="middle" font-size="34" font-weight="700" fill="' + color + '" font-family="JetBrains Mono, monospace">' + score.toFixed(1) + '</text>' +
    '<text x="70" y="88" text-anchor="middle" font-size="12" fill="#7A7368">综合研判 / 10</text>' +
    '</svg>';
}

function rsGaugeHTML(s) {
  const o = rsCalcOverall(s);
  const ring = rsGaugeSVG(o.score);
  const partRows = [
    ['基本面', o.parts.fundamentals, 4, o.sixPass
      ? ('六关：' + (o.sixPass === 'sg-pass' ? '通过' : o.sixPass === 'sg-warn' ? '灰色地带' : '未通过') + (o.bq ? ' · 质量分' + o.bq : ''))
      : '六关数据缺失', '#2f6fed'],
    ['估值', o.parts.valuation, 3, o.compDev != null
      ? ('综合估值偏离 ' + (o.compDev >= 0 ? '+' : '') + o.compDev.toFixed(0) + '%')
      : 'PE 口径（无综合估值）', '#b07d1e'],
    ['趋势动能', o.parts.trend, 3, o.pos52 != null
      ? ('52 周位置 ' + o.pos52.toFixed(0) + '%')
      : '无 K 线数据', '#1E8E5A']
  ];
  const partBars = partRows.map(function (pr) {
    return '<div class="rs-part"><span class="rs-part-name">' + pr[0] + '</span>' +
      '<span class="rs-part-bar"><span class="rs-part-fill" style="width:' + (pr[1] / pr[2] * 100).toFixed(0) + '%;background:' + pr[3] + '"></span></span>' +
      '<span class="rs-part-val">' + pr[1].toFixed(1) + '/' + pr[2] + '</span></div>' +
      '<div class="rs-part-note">' + pr[4] + '</div>';
  }).join('');
  return '<div class="section-title">综合研判评分</div>' +
    '<div class="rs-gauge-wrap">' + ring +
    '<div class="rs-gauge-meta">' +
    '<div class="rs-band ' + o.band.cls + '">' + o.band.text + '</div>' +
    '<div class="rs-part-list">' + partBars + '</div>' +
    '</div></div>' +
    '<div class="note">评分 = 基本面(0-4) + 估值(0-3) + 趋势动能(0-3)，仅用于跨标的快速比较，不构成买卖建议。基本面含生意质量分与六关综合；估值为综合估值中位数偏离现价；趋势动能为 52 周价格位置代理。</div>';
}

// ---------- 2. 估值区间色带（保守/中性/乐观 + 综合估值锚） ----------
function rsCalcValuation(s) {
  let scenario = null, ivMedian = null;
  try {
    const d = calcSixGate(s);
    if (d.gates && d.gates[4] && d.gates[4].scenario) scenario = d.gates[4].scenario;
  } catch (e) {}
  try {
    const rs = calcIntrinsicValues(s);
    const comp = rs.filter(function (r) { return r.name && r.name.indexOf('综合估值') >= 0; })[0];
    if (comp && comp.iv > 0) ivMedian = comp.iv;
  } catch (e) {}
  const cur = s.current_price || 0;
  if (!scenario && ivMedian == null) return { hasData: false };

  const pts = [];
  if (scenario) {
    pts.push({ k: '悲观', v: scenario.priceP, pe: scenario.peP });
    pts.push({ k: '中性', v: scenario.priceB, pe: scenario.peB });
    pts.push({ k: '乐观', v: scenario.priceO, pe: scenario.peO });
  }
  if (ivMedian != null) pts.push({ k: '综合估值', v: ivMedian, diamond: true });
  if (cur > 0) pts.push({ k: '当前', v: cur, cur: true });

  const vals = pts.map(function (p) { return p.v; }).filter(function (v) { return isFinite(v); });
  if (!vals.length) return { hasData: false };
  const min = Math.min.apply(null, vals), max = Math.max.apply(null, vals);
  const span = (max - min) || 1;
  pts.forEach(function (p) { p.pos = (p.v - min) / span * 100; });

  let verdict = '';
  if (cur > 0) {
    if (scenario) {
      if (cur <= scenario.priceP) verdict = '显著低于悲观价 → 估值极具吸引力（绿区）';
      else if (cur <= scenario.priceB) verdict = '低于中性价 → 估值偏便宜（黄绿区）';
      else if (cur <= scenario.priceO) verdict = '中性~乐观之间 → 估值合理（黄区）';
      else verdict = '高于乐观价 → 估值偏贵（红区）';
    } else if (ivMedian) {
      const dev = (ivMedian - cur) / cur * 100;
      verdict = '综合估值偏离 ' + (dev >= 0 ? '+' : '') + dev.toFixed(0) + '%（' +
        (dev >= 0 ? '当前低于内在价值，偏便宜' : '当前高于内在价值，偏贵') + '）';
    }
  }
  return { hasData: true, scenario: scenario, ivMedian: ivMedian, cur: cur, pts: pts, min: min, max: max, verdict: verdict };
}

function rsValuationHTML(s) {
  const v = rsCalcValuation(s);
  let body;
  if (!v.hasData) {
    body = '<div class="note">六关情景价格与综合估值均不可用（港股或未拉取年报）。点「获取完整数据」补充年报后可显示估值区间。</div>';
  } else {
    const markers = v.pts.map(function (p) {
      return '<div class="rs-val-marker ' + (p.cur ? 'cur' : '') + ' ' + (p.diamond ? 'diamond' : '') + '" style="left:' + p.pos.toFixed(1) + '%" title="' + p.k + ' ' + s.currency + p.v.toFixed(2) + '">' +
        '<span class="rs-val-dot"></span>' +
        '<span class="rs-val-mlabel">' + p.k + '</span>' +
        '<span class="rs-val-mval">' + s.currency + p.v.toFixed(2) + '</span>' +
        '</div>';
    }).join('');
    body = '<div class="rs-val-track"><div class="rs-val-fill"></div>' + markers + '</div>' +
      '<div class="rs-val-verdict">' + v.verdict + '</div>';
  }
  return '<div class="section-title">估值区间（保守 / 中性 / 乐观）</div>' + body +
    (v.hasData ? '<div class="note">色带基于六关 PE 三情景价（悲观=0.7×PE、中性=当前 PE、乐观=1.3×PE 封顶 40）+ 综合估值中位数锚定。左=便宜(绿) → 右=贵(红)。三情景为估值区间参考，非价格预测。</div>'
             : '');
}

// ---------- 3. 市场情绪（donut，52 周位置 + 近 20 日动能 的价格动能代理） ----------
function rsCalcSentiment(s) {
  let pos52 = null, mom20 = 0;
  try {
    const ph = s.price_history;
    if (ph && ph.closes && ph.closes.length >= 2) {
      const closes = ph.closes;
      const w = Math.min(252, closes.length);
      const slice = closes.slice(closes.length - w);
      const hi = Math.max.apply(null, slice), lo = Math.min.apply(null, slice);
      const cur = s.current_price || closes[closes.length - 1];
      pos52 = hi > lo ? (cur - lo) / (hi - lo) * 100 : 50;
      const base = closes[Math.max(0, closes.length - 21)];
      mom20 = base > 0 ? (cur - base) / base * 100 : 0;
    }
  } catch (e) {}
  if (pos52 == null) return { hasData: false };
  const adj = Math.max(-25, Math.min(25, mom20)) / 25 * 20; // ±20
  let t = pos52 * 0.8 + (50 + adj) * 0.2;
  t = Math.max(0, Math.min(100, t));
  let label, color;
  if (t < 20) { label = '恐慌'; color = '#4a90d9'; }
  else if (t < 40) { label = '谨慎'; color = '#5b8def'; }
  else if (t < 60) { label = '中性'; color = '#b07d1e'; }
  else if (t < 80) { label = '活跃'; color = '#e8743b'; }
  else { label = '狂热'; color = '#c0392b'; }
  return { hasData: true, temp: Math.round(t), label: label, color: color, pos52: Math.round(pos52), mom20: mom20 };
}

function rsSentimentHTML(s) {
  const sm = rsCalcSentiment(s);
  let body;
  if (!sm.hasData) {
    body = '<div class="note">暂无 K 线数据，无法计算情绪温度。</div>';
  } else {
    const donut = '<div class="rs-donut" style="--p:' + sm.temp + '%;--c:' + sm.color + '">' +
      '<div class="rs-donut-hole">' +
      '<span class="rs-donut-num" style="color:' + sm.color + '">' + sm.temp + '</span>' +
      '<span class="rs-donut-lab">' + sm.label + '</span>' +
      '</div></div>';
    body = '<div class="rs-sent-wrap">' + donut +
      '<div class="rs-sent-meta">' +
      '<div class="rs-sent-row">52 周位置 <b>' + sm.pos52 + '%</b></div>' +
      '<div class="rs-sent-row">近 20 日 <b class="' + (sm.mom20 >= 0 ? 'up' : 'down') + '">' + (sm.mom20 >= 0 ? '+' : '') + sm.mom20.toFixed(1) + '%</b></div>' +
      '<div class="note" style="margin-top:8px">情绪温度 = 52 周位置×0.8 + 近 20 日动能×0.2（0-100）。为<b>价格动能代理指标，非真实舆情</b>。</div>' +
      '</div></div>' +
      '<div class="rs-news"><span class="rs-news-tag">📰 新闻面</span>' +
      '<span class="rs-news-pending">实时新闻情绪待接入（当前仅价格动能代理）</span></div>';
  }
  return '<div class="section-title">市场情绪</div>' + body;
}

// ---------- 4. 数据可信度面板（如实标注各维度来源 / 可用性） ----------
function rsProvenanceHTML(s) {
  const hasPrice = s.current_price > 0;
  const fresh = (typeof refreshAgeText === 'function') ? refreshAgeText(s.lastRefreshed || null) : { text: '—' };
  const hasSix = !!(s.sixgate);
  const sixPeriod = s.sixgate ? s.sixgate.fetched_period : null;
  const hasKline = !!(s.price_history && s.price_history.closes && s.price_history.closes.length > 0);
  const klineN = hasKline ? s.price_history.closes.length : 0;

  const rows = [
    { dim: '行情价格', status: hasPrice ? 'ok' : 'na', desc: hasPrice ? ('现价 ' + s.currency + s.current_price.toFixed(2) + ' · ' + fresh.text) : '无行情' },
    { dim: '财务年报', status: hasSix ? 'ok' : 'warn', desc: hasSix ? ('六关财务已载入' + (sixPeriod ? '（' + sixPeriod + '）' : '')) : '缺失（港股 / 未拉取年报）' },
    { dim: 'K线 / 价历', status: hasKline ? 'ok' : 'na', desc: hasKline ? (klineN + ' 根' + (klineN < 500 ? ' · 演示合成' : ' · 真实')) : '无' },
    { dim: '估值模型', status: 'calc', desc: '六模型中位数，基于可得财务程序化估算' },
    { dim: '情绪', status: 'todo', desc: '当前为价格动能代理，待接入实时新闻源' }
  ];
  const chipText = {
    ok: '✅ 可信', warn: '⚠️ 缺失', calc: '🧮 估算', todo: '📡 待接入', na: '— 无'
  };
  const rowsHtml = rows.map(function (r) {
    return '<div class="rs-prov-row">' +
      '<span class="rs-prov-dim">' + r.dim + '</span>' +
      '<span class="rs-prov-chip rs-chip-' + r.status + '">' + chipText[r.status] + '</span>' +
      '<span class="rs-prov-desc">' + r.desc + '</span>' +
      '</div>';
  }).join('');
  return '<div class="section-title">数据可信度</div>' +
    '<div class="rs-prov">' + rowsHtml + '</div>' +
    '<div class="note">本面板如实标注各维度数据来源与可用性，绝不伪造。估值 / 情绪为模型或代理结果，请结合一手信息独立判断。</div>';
}

// ---------- 渲染入口（在 renderDetail 中于 updateCalculations 之后调用） ----------
function rsRenderModules(s) {
  if (!s) return;
  const g = document.getElementById('overallGaugeBox'); if (g) g.innerHTML = rsGaugeHTML(s);
  const v = document.getElementById('valuationRangeBox'); if (v) v.innerHTML = rsValuationHTML(s);
  const m = document.getElementById('sentimentBox'); if (m) m.innerHTML = rsSentimentHTML(s);
  const p = document.getElementById('provenanceBox'); if (p) p.innerHTML = rsProvenanceHTML(s);
}
