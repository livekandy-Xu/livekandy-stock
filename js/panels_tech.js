// ============= 技术面面板 (panels_tech.js) =============
// 从 panels.js 拆出：技术面渲染 + 技术指标计算。依赖 panels.js 共享层（全局函数）。
// 加载顺序：必须在 panels.js 之后、app.js 之前。本文件在加载时自注册 'tech' Tab。

const MOCK_TECH = {
  kline: { note: 'K线·待接入', period: '日', periods: ['日', '周', '月'], ma: [5, 10, 20], hasVolume: true },
  capital: {
    mainNetInflow: null,
    last5Bars: [null, null, null, null, null],
    northbound: null, // 实际由 s 决定：港股显 "—"
    flows: { super: null, big: null, mid: null, small: null },
    priceVolLabel: null
  }
};

// ============= 详情页 Tab 注册（脚本加载时执行） =============
// 把本模块的三个面板注册到 detail.js 的 DETAIL_TABS 注册表。
// trade Tab 由 detail.js 自身注册；Tab 栏渲染与切换全部由 detail.js 负责。
// 三个渲染函数均为函数声明（hoisted），此处调用注册时即可引用。

// ============= 统一占位卡 =============
// 标题 + "示例"角标 + 主体。主体为空 (empty=true) 时统一呈"示例数据·待接入"灰色占位。

function aggPeriod(dates, closes, highs, lows, period) {
  if (!Array.isArray(closes) || closes.length === 0) {
    return { dates: [], closes: [], highs: [], lows: [] };
  }
  const N = closes.length;
  const hasHL = Array.isArray(highs) && highs.length === N && Array.isArray(lows) && lows.length === N;

  if (period === 'week' || period === 'month') {
    return groupByPeriod(dates, closes, hasHL ? highs : null, hasHL ? lows : null, period);
  }

  // 切片类
  let sel;
  if (period === '1m') sel = lastNIdx(N, 21);
  else if (period === '1y') sel = lastNIdx(N, 250);
  else sel = rangeIdx(N); // 'all'

  const out = { dates: [], closes: [], highs: [], lows: [] };
  sel.forEach(i => {
    out.dates.push(dates[i]);
    out.closes.push(closes[i]);
    if (hasHL) { out.highs.push(highs[i]); out.lows.push(lows[i]); }
  });
  return out;
}


function rangeIdx(N) {
  const a = [];
  for (let i = 0; i < N; i++) a.push(i);
  return a;
}

function lastNIdx(N, n) {
  if (n >= N) return rangeIdx(N);
  const a = [];
  for (let i = N - n; i < N; i++) a.push(i);
  return a;
}

// ISO 周键（YYYY-Www），用于周线聚合的稳定分组

function isoWeekKey(dateStr) {
  const d = new Date(dateStr + 'T00:00:00Z');
  const day = (d.getUTCDay() + 6) % 7; // 周一=0
  d.setUTCDate(d.getUTCDate() - day + 3); // 最近周四
  const firstThu = new Date(Date.UTC(d.getUTCFullYear(), 0, 4));
  let week = 1 + Math.round(((d - firstThu) / 86400000 - 3 + ((firstThu.getUTCDay() + 6) % 7)) / 7);
  if (week < 1) week = 1;
  return d.getUTCFullYear() + '-W' + (week < 10 ? '0' + week : week);
}


function groupByPeriod(dates, closes, highs, lows, kind) {
  const n = dates.length;
  const groups = [];
  let curKey = null, group = null;
  for (let i = 0; i < n; i++) {
    const key = (kind === 'week') ? isoWeekKey(dates[i]) : dates[i].slice(0, 7); // YYYY-MM
    if (key !== curKey) {
      if (group) groups.push(group);
      group = { items: [] };
      curKey = key;
    }
    group.items.push(i);
  }
  if (group) groups.push(group);

  const out = { dates: [], closes: [], highs: [], lows: [] };
  groups.forEach(g => {
    const lastIdx = g.items[g.items.length - 1];
    out.dates.push(dates[lastIdx]);
    out.closes.push(closes[lastIdx]);
    if (highs && lows) {
      let hi = -Infinity, lo = Infinity;
      g.items.forEach(idx => { hi = Math.max(hi, highs[idx]); lo = Math.min(lo, lows[idx]); });
      out.highs.push(hi);
      out.lows.push(lo);
    }
  });
  return out;
}

// 简单移动均线：返回与 closes 等长数组，前 n-1 位为 null（warmup）

function calcMA(closes, n) {
  if (!Array.isArray(closes) || closes.length === 0 || !n || n <= 0) return [];
  const out = [];
  let sum = 0;
  for (let i = 0; i < closes.length; i++) {
    sum += closes[i];
    if (i >= n) sum -= closes[i - n];
    if (i >= n - 1) out.push(+(sum / n).toFixed(3));
    else out.push(null);
  }
  return out;
}

// RSI(n)，Wilder 平滑

function calcRSI(closes, n) {
  n = n || 14;
  if (!Array.isArray(closes) || closes.length < n + 1) {
    return new Array(closes ? closes.length : 0).fill(null);
  }
  const out = new Array(closes.length).fill(null);
  let gain = 0, loss = 0;
  for (let i = 1; i <= n; i++) {
    const d = closes[i] - closes[i - 1];
    if (d >= 0) gain += d; else loss -= d;
  }
  let avgGain = gain / n, avgLoss = loss / n;
  let rs = avgLoss === 0 ? 100 : avgGain / avgLoss;
  let rsi = avgLoss === 0 ? 100 : 100 - 100 / (1 + rs);
  out[n] = +rsi.toFixed(2);
  for (let i = n + 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    const g = d >= 0 ? d : 0, l = d < 0 ? -d : 0;
    avgGain = (avgGain * (n - 1) + g) / n;
    avgLoss = (avgLoss * (n - 1) + l) / n;
    rs = avgLoss === 0 ? 100 : avgGain / avgLoss;
    rsi = avgLoss === 0 ? 100 : 100 - 100 / (1 + rs);
    out[i] = +rsi.toFixed(2);
  }
  return out;
}

// EMA 辅助

function calcEMA(arr, n) {
  const out = new Array(arr.length).fill(null);
  if (arr.length === 0) return out;
  const k = 2 / (n + 1);
  let ema = arr[0];
  out[0] = ema;
  for (let i = 1; i < arr.length; i++) {
    ema = arr[i] * k + ema * (1 - k);
    out[i] = ema;
  }
  return out;
}

// MACD(fast, slow, signal)：DIF=EMA(fast)-EMA(slow)；DEA=EMA(DIF,signal)；macd=2*(DIF-DEA)（标准 2×）

function calcMACD(closes, fast, slow, signal) {
  fast = fast || 12; slow = slow || 26; signal = signal || 9;
  if (!Array.isArray(closes) || closes.length === 0) return { dif: [], dea: [], macd: [] };
  const emaFast = calcEMA(closes, fast);
  const emaSlow = calcEMA(closes, slow);
  const dif = closes.map((_, i) => +(emaFast[i] - emaSlow[i]).toFixed(4));
  const dea = calcEMA(dif, signal);
  const macd = dif.map((v, i) => +((v - dea[i]) * 2).toFixed(4));
  return { dif, dea, macd };
}

// KDJ(n, k, d)：主理人拍板 → 用收盘价窗口极值近似 RSV（H_n/L_n 取窗口内 closes 极值）。
//   K[i]=(2/3)*K[i-1]+(1/3)*RSV[i]（K[0]=50）；D[i]=(2/3)*D[i-1]+(1/3)*K[i]；J[i]=3*K[i]-2*D[i]

function calcKDJ(closes, n, k, d, highs, lows) {
  n = n || 9; k = k || 3; d = d || 3;
  const N = Array.isArray(closes) ? closes.length : 0;
  if (N < n) return { k: new Array(N).fill(null), d: new Array(N).fill(null), j: new Array(N).fill(null) };
  const K = new Array(N).fill(null), D = new Array(N).fill(null), J = new Array(N).fill(null);
  for (let i = n - 1; i < N; i++) {
    // 收盘价窗口极值近似（主理人决策：无真实开高低，用 closes 极值）
    let hi = -Infinity, lo = Infinity;
    for (let t = i - n + 1; t <= i; t++) { hi = Math.max(hi, closes[t]); lo = Math.min(lo, closes[t]); }
    const rsv = (hi === lo) ? 50 : 100 * (closes[i] - lo) / (hi - lo);
    let kVal, dVal;
    if (i === n - 1) { kVal = (2 / 3) * 50 + (1 / 3) * rsv; dVal = (2 / 3) * 50 + (1 / 3) * kVal; }
    else { kVal = (2 / 3) * K[i - 1] + (1 / 3) * rsv; dVal = (2 / 3) * D[i - 1] + (1 / 3) * kVal; }
    K[i] = +kVal.toFixed(2);
    D[i] = +dVal.toFixed(2);
    J[i] = +(3 * kVal - 2 * dVal).toFixed(2);
  }
  return { k: K, d: D, j: J };
}

// 极值与区间统计（供 SVG 标注 + 区间涨跌幅）
//   返回 { max:{i,val,date}, min:{i,val,date}, latest:{i,val,date}, changePct:((末-首)/首*100) }

function findExtremes(closes, dates) {
  if (!Array.isArray(closes) || closes.length === 0) return null;
  let maxI = 0, minI = 0;
  for (let i = 1; i < closes.length; i++) {
    if (closes[i] > closes[maxI]) maxI = i;
    if (closes[i] < closes[minI]) minI = i;
  }
  const first = closes[0], last = closes[closes.length - 1];
  const changePct = first ? ((last - first) / first * 100) : 0;
  return {
    max: { i: maxI, val: closes[maxI], date: dates && dates[maxI] ? dates[maxI] : '' },
    min: { i: minI, val: closes[minI], date: dates && dates[minI] ? dates[minI] : '' },
    latest: { i: closes.length - 1, val: last, date: dates && dates[dates.length - 1] ? dates[dates.length - 1] : '' },
    changePct: +changePct.toFixed(2)
  };
}

// ============================================================================
// 技术指标扩展（纯函数，入参数组；对短序列/空序列健壮；不依赖 TK，便于 Node 单测）
//   buildCD / calcBOLL / calcBOLLWidth / calcBIAS / calcADX / calcVolumeStatus /
//   calcPriceVol / calcSupportResist / calcMultiPeriod / deriveFlowProxy /
//   computeSignalBundle / renderTechSignals
// ============================================================================

// 构造蜡烛数据（优先 TK 真实引擎含合成量；否则用 price_history 降级）

function buildCD(s) {
  if (typeof TK !== 'undefined' && TK && TK.tkBuildCandles) {
    try { return TK.tkBuildCandles(s); } catch (e) {}
  }
  const ph = (s && s.price_history) || {};
  const c = ph.closes || [];
  const n = c.length;
  const h = (Array.isArray(ph.highs) && ph.highs.length === n) ? ph.highs : c.slice();
  const l = (Array.isArray(ph.lows) && ph.lows.length === n) ? ph.lows : c.slice();
  const v = (Array.isArray(s && s.volumes) && s.volumes.length === n)
    ? s.volumes.map(function (x) { return (x && typeof x.vol === 'number') ? x.vol : 0; })
    : c.map(function () { return 1; });
  return { dates: ph.dates || [], o: c.slice(), h: h, l: l, c: c, v: v, n: n };
}

// BOLL(period,k)：返回 { upper, mid, lower } 数组（前 period-1 为 null）

function calcBOLL(closes, period, k) {
  period = period || 20; k = (k == null) ? 2 : k;
  const n = Array.isArray(closes) ? closes.length : 0;
  const mid = calcMA(closes, period);
  const upper = new Array(n).fill(null), lower = new Array(n).fill(null);
  for (let i = 0; i < n; i++) {
    if (mid[i] == null) continue;
    let sum = 0, cnt = 0;
    for (let j = i - period + 1; j <= i; j++) {
      const c = closes[j];
      if (c != null && !isNaN(c)) { const d = c - mid[i]; sum += d * d; cnt++; }
    }
    const sd = cnt ? Math.sqrt(sum / cnt) : 0;
    upper[i] = +(mid[i] + k * sd).toFixed(3);
    lower[i] = +(mid[i] - k * sd).toFixed(3);
  }
  return { upper: upper, mid: mid, lower: lower };
}

// BOLL 带宽（挤压/扩张）+ 价格相对布林带位置（0=下轨,1=上轨）

function calcBOLLWidth(closes, period, k, lookback) {
  lookback = lookback || 20;
  const b = calcBOLL(closes, period, k);
  const n = b.mid.length;
  const wp = function (i) {
    if (b.mid[i] == null || b.upper[i] == null || b.lower[i] == null || b.mid[i] === 0) return null;
    return (b.upper[i] - b.lower[i]) / b.mid[i] * 100;
  };
  const ws = [];
  for (let i = 0; i < n; i++) { const w = wp(i); if (w != null) ws.push(w); }
  let squeeze = false, expand = false;
  if (ws.length > lookback) {
    const recent = ws.slice(-lookback);
    const recentAvg = recent.reduce(function (a, x) { return a + x; }, 0) / lookback;
    const priorAvg = ws.slice(-2 * lookback, -lookback).reduce(function (a, x) { return a + x; }, 0) / lookback;
    const minR = Math.min.apply(null, recent);
    const lastW = wp(n - 1);
    if (lastW != null) {
      squeeze = lastW <= minR * 1.02;                 // 接近近期最低 → 挤压·变盘在即
      expand = lastW > recentAvg * 1.12 && lastW > priorAvg; // 明显扩张 → 趋势延续
    }
  }
  let pos = null;
  if (n) {
    const i = n - 1;
    if (b.upper[i] != null && b.lower[i] != null && b.upper[i] !== b.lower[i]) {
      pos = (closes[i] - b.lower[i]) / (b.upper[i] - b.lower[i]);
    }
  }
  return { upper: b.upper, mid: b.mid, lower: b.lower, width: wp(n - 1), pos: pos, squeeze: squeeze, expand: expand };
}

// BIAS 乖离率（%）：close 相对 MA(period) 的偏离

function calcBIAS(closes, period) {
  const n = Array.isArray(closes) ? closes.length : 0;
  const ma = calcMA(closes, period);
  const out = new Array(n).fill(null);
  for (let i = 0; i < n; i++) {
    if (ma[i] != null && ma[i] !== 0 && closes[i] != null) {
      out[i] = +((closes[i] - ma[i]) / ma[i] * 100).toFixed(2);
    }
  }
  return out;
}

// ADX(period)：趋势强度（Wilder 平滑）。返回 { adx, plusDI, minusDI }

function calcADX(highs, lows, closes, period) {
  period = period || 14;
  const n = Array.isArray(closes) ? closes.length : 0;
  const plusDI = new Array(n).fill(null), minusDI = new Array(n).fill(null), adx = new Array(n).fill(null);
  if (n < period + 1) return { adx: adx, plusDI: plusDI, minusDI: minusDI };
  const TR = new Array(n).fill(0), pDM = new Array(n).fill(0), mDM = new Array(n).fill(0);
  for (let i = 1; i < n; i++) {
    const pc = closes[i - 1];
    const hl = highs[i] - lows[i];
    const hc = Math.abs(highs[i] - pc);
    const lc = Math.abs(lows[i] - pc);
    TR[i] = Math.max(hl, hc, lc);
    const up = highs[i] - highs[i - 1];
    const dn = lows[i - 1] - lows[i];
    pDM[i] = (up > dn && up > 0) ? up : 0;
    mDM[i] = (dn > up && dn > 0) ? dn : 0;
  }
  function wilder(arr) {
    const out = new Array(n).fill(null);
    let s = 0;
    for (let i = 1; i <= period; i++) s += arr[i];
    out[period] = s / period;
    for (let i = period + 1; i < n; i++) out[i] = (out[i - 1] * (period - 1) + arr[i]) / period;
    return out;
  }
  const atr = wilder(TR), spDM = wilder(pDM), smDM = wilder(mDM);
  for (let i = period; i < n; i++) {
    const trv = atr[i]; if (!trv) continue;
    plusDI[i] = +(100 * spDM[i] / trv).toFixed(2);
    minusDI[i] = +(100 * smDM[i] / trv).toFixed(2);
  }
  const dx = new Array(n).fill(null);
  for (let i = period; i < n; i++) {
    const p = plusDI[i], m = minusDI[i];
    if (p == null || m == null) continue;
    const sum = p + m; if (!sum) continue;
    dx[i] = +(100 * Math.abs(p - m) / sum).toFixed(2);
  }
  let prev = null;
  for (let i = period; i < n; i++) {
    if (dx[i] == null) continue;
    prev = (prev == null) ? dx[i] : (prev * (period - 1) + dx[i]) / period;
    adx[i] = +prev.toFixed(2);
  }
  return { adx: adx, plusDI: plusDI, minusDI: minusDI };
}

// 量能状态：量比 = 当日量 / 近5日均量；状态 放量/缩量/温和

function calcVolumeStatus(cd) {
  const v = cd.v, n = cd.n;
  if (!Array.isArray(v) || n < 6) return { ratio: null, state: '样本不足', trend: null };
  const last = v[n - 1];
  let sum = 0; for (let i = n - 5; i < n; i++) sum += v[i];
  const avg5 = sum / 5;
  const ratio = avg5 ? last / avg5 : null;
  let state = '温和';
  if (ratio != null) { if (ratio > 1.5) state = '放量'; else if (ratio < 0.7) state = '缩量'; }
  let sumPrev = 0; for (let i = Math.max(0, n - 10); i < n - 5; i++) sumPrev += v[i];
  const prevAvg = (n > 10) ? sumPrev / 5 : null;
  const trend = (prevAvg && avg5) ? +(avg5 / prevAvg).toFixed(2) : null;
  return { ratio: ratio == null ? null : +ratio.toFixed(2), state: state, trend: trend };
}

// 量价配合：近一日涨跌方向 × 量能 vs 均量

function calcPriceVol(cd) {
  const c = cd.c, v = cd.v, n = cd.n;
  if (n < 2) return { tag: '样本不足', dir: 'neutral' };
  const chg = c[n - 1] - c[n - 2];
  let avg = 0; for (let i = Math.max(0, n - 6); i < n - 1; i++) avg += v[i];
  avg = avg / Math.max(1, n - 1 - Math.max(0, n - 6));
  const upVol = v[n - 1] >= avg;
  if (chg > 0) return upVol ? { tag: '价涨量增（看多确认）', dir: 'bull' } : { tag: '价涨量缩（动能不足）', dir: 'neutral' };
  if (chg < 0) return upVol ? { tag: '价跌量增（派发·偏空）', dir: 'bear' } : { tag: '价跌量缩（抛压减轻）', dir: 'neutral' };
  return { tag: '平量横盘', dir: 'neutral' };
}

// 关键价位：近高/近低（近 win 根）+ 经典枢轴 R1/S1/R2/S2（含距现价 %）

function calcSupportResist(cd, curPrice, win) {
  win = win || 60;
  const n = cd.n;
  const start = Math.max(0, n - win);
  let hi = -Infinity, lo = Infinity;
  for (let i = start; i < n; i++) {
    if (cd.h[i] > hi) hi = cd.h[i];
    if (cd.l[i] < lo) lo = cd.l[i];
  }
  const H = cd.h[n - 1], L = cd.l[n - 1], C = cd.c[n - 1];
  const PP = (H + L + C) / 3;
  const R1 = 2 * PP - L, S1 = 2 * PP - H, R2 = PP + (H - L), S2 = PP - (H - L);
  const pct = function (lvl) { return (curPrice != null && curPrice) ? +((lvl - curPrice) / curPrice * 100).toFixed(2) : null; };
  return {
    nearHigh: hi, nearHighPct: pct(hi), nearLow: lo, nearLowPct: pct(lo),
    pivot: PP, R1: R1, S1: S1, R2: R2, S2: S2, R1Pct: pct(R1), S1Pct: pct(S1)
  };
}

// 多周期共振：日/周/月 末价是否站上各自 MA20

function calcMultiPeriod(s) {
  const ph = s.price_history;
  if (!ph || !Array.isArray(ph.closes) || ph.closes.length < 30) {
    return { has: false, day: null, week: null, month: null, resonance: null };
  }
  function aboveMA(period) {
    const agg = aggPeriod(ph.dates, ph.closes, ph.highs, ph.lows, period);
    if (!agg.closes || agg.closes.length < 21) return null;
    const ma = lastVal(calcMA(agg.closes, 20));
    const last = agg.closes[agg.closes.length - 1];
    if (ma == null) return null;
    return last > ma;
  }
  const day = aboveMA('1y'), week = aboveMA('week'), month = aboveMA('month');
  let resonance = null;
  if (day != null && week != null && month != null) {
    if (day && week && month) resonance = '多头';
    else if (!day && !week && !month) resonance = '空头';
    else resonance = '分歧';
  }
  return { has: true, day: day, week: week, month: month, resonance: resonance };
}

// 资金推算（无真实资金流时）：基于价量推算主力相对强度 + 量能结构占比

function deriveFlowProxy(cd, win) {
  win = win || 20;
  const n = cd.n, c = cd.c, v = cd.v;
  if (n < 2) return { has: false, net: null, norm: null, daily: [], volStruct: null };
  let maxV = 0; for (let i = 1; i < n; i++) if (v[i] > maxV) maxV = v[i];
  const daily = [];
  let upBig = 0, downBig = 0, upSmall = 0, downSmall = 0;
  for (let i = 1; i < n; i++) {
    const chg = c[i] - c[i - 1];
    const vw = maxV ? v[i] / maxV : 0;
    const dir = chg > 0 ? 1 : chg < 0 ? -1 : 0;
    daily.push(dir * vw);
    const big = vw >= 0.6;
    if (dir > 0) { if (big) upBig++; else upSmall++; }
    else if (dir < 0) { if (big) downBig++; else downSmall++; }
  }
  const recent = daily.slice(-win);
  const net = recent.reduce(function (a, x) { return a + x; }, 0);
  const norm = net / win;
  const total = upBig + downBig + upSmall + downSmall || 1;
  return {
    has: true,
    net: +net.toFixed(2),
    norm: +norm.toFixed(3),
    daily: recent,
    volStruct: {
      upBig: Math.round(upBig / total * 100), downBig: Math.round(downBig / total * 100),
      upSmall: Math.round(upSmall / total * 100), downSmall: Math.round(downSmall / total * 100)
    }
  };
}

// 关键价位行（距现价 % 着色：涨红跌绿反转——支撑在下、阻力在上，距离为正/负按相对现价）

function techKeyRow(label, val, pct, cur) {
  if (val == null) return '';
  const pctTxt = (pct != null) ? ((pct >= 0 ? '+' : '') + pct + '%') : '';
  const pcls = (pct == null) ? '' : (pct >= 0 ? 'up' : 'down');
  return '<div class="tech-kl-row">' +
    '<span class="tech-kl-label">' + label + '</span>' +
    '<span class="tech-kl-val">' + (cur || '¥') + fmtNum(val) + '</span>' +
    '<span class="tech-kl-pct ' + pcls + '">' + pctTxt + '</span>' +
    '</div>';
}

// 12 维技术信号聚合：返回维度信号数组 + 综合方向/强度/分数

function computeSignalBundle(s) {
  const ph = s.price_history;
  const cd = buildCD(s);
  const closes = cd.c, highs = cd.h, lows = cd.l, cLen = cd.n;
  const cur = (s.current_price != null) ? s.current_price
    : (s.price != null ? s.price : (cLen ? closes[cLen - 1] : null));
  if (!ph || !Array.isArray(ph.closes) || cLen < 30) {
    return { ready: false, signals: [], dir: 'neutral', label: '震荡', strength: 0, score: 50, keyLevels: null };
  }
  const signals = [];

  // 1. 均线排列
  const m5 = lastVal(calcMA(closes, 5)), m10 = lastVal(calcMA(closes, 10)), m20 = lastVal(calcMA(closes, 20));
  const m60 = lastVal(calcMA(closes, 60)), m120 = lastVal(calcMA(closes, 120));
  let arrangeDir = 'neutral', arrangeNote = '均线交织';
  if (m5 != null && m10 != null && m20 != null && m60 != null && m120 != null) {
    if (m5 > m10 && m10 > m20 && m20 > m60 && m60 > m120) { arrangeDir = 'bull'; arrangeNote = '多头排列（MA5>10>20>60>120）'; }
    else if (m5 < m10 && m10 < m20 && m20 < m60 && m60 < m120) { arrangeDir = 'bear'; arrangeNote = '空头排列（MA5<10<20<60<120）'; }
    else arrangeNote = '均线纠缠·方向不明';
  }
  signals.push({ dim: '均线排列', dir: arrangeDir, note: arrangeNote, weight: 12 });

  // 2. 价格位置
  const lastC = closes[cLen - 1];
  let posDir = 'neutral';
  if (m20 != null && m60 != null) {
    if (lastC > m20 && lastC > m60) posDir = 'bull';
    else if (lastC < m20 && lastC < m60) posDir = 'bear';
  }
  const posNote = posDir === 'bull' ? '站上 MA20/MA60（中期强势）'
    : posDir === 'bear' ? '跌破 MA20/MA60（中期弱势）' : '介于 MA20 与 MA60 之间';
  signals.push({ dim: '价格位置', dir: posDir, note: posNote, weight: 8 });

  // 3. RSI(14)
  const rsi = lastVal(calcRSI(closes, 14));
  let rsiDir = 'neutral', rsiNote = 'RSI 中性区';
  if (rsi != null) {
    if (rsi > 70) { rsiDir = 'bear'; rsiNote = 'RSI ' + rsi.toFixed(0) + ' 超买（短期回落风险）'; }
    else if (rsi < 30) { rsiDir = 'bull'; rsiNote = 'RSI ' + rsi.toFixed(0) + ' 超卖（短期反弹机会）'; }
    else if (rsi >= 55) { rsiDir = 'bull'; rsiNote = 'RSI ' + rsi.toFixed(0) + ' 偏强'; }
    else if (rsi <= 45) { rsiDir = 'bear'; rsiNote = 'RSI ' + rsi.toFixed(0) + ' 偏弱'; }
    else rsiNote = 'RSI ' + rsi.toFixed(0) + ' 中性区';
  }
  signals.push({ dim: 'RSI(14)', dir: rsiDir, note: rsiNote, weight: 8 });

  // 4. MACD
  const macd = calcMACD(closes, 12, 26, 9);
  let macdDir = 'neutral', macdNote = 'MACD 无明显交叉';
  let prevDif = null, prevDea = null, lastDif = null, lastDea = null;
  for (let i = macd.dif.length - 1; i >= 0; i--) { if (macd.dif[i] != null && macd.dea[i] != null) { lastDif = macd.dif[i]; lastDea = macd.dea[i]; break; } }
  for (let j = macd.dif.length - 2; j >= 0; j--) { if (macd.dif[j] != null && macd.dea[j] != null) { prevDif = macd.dif[j]; prevDea = macd.dea[j]; break; } }
  if (lastDif != null && lastDea != null) {
    const pd = (prevDif != null) ? prevDif - prevDea : null, ld = lastDif - lastDea;
    if (pd != null && pd <= 0 && ld > 0) { macdDir = 'bull'; macdNote = 'MACD 金叉（看多）'; }
    else if (pd != null && pd >= 0 && ld < 0) { macdDir = 'bear'; macdNote = 'MACD 死叉（看空）'; }
    else if (ld > 0) { macdDir = 'bull'; macdNote = 'MACD 多头（DIF>DEA）'; }
    else if (ld < 0) { macdDir = 'bear'; macdNote = 'MACD 空头（DIF<DEA）'; }
  }
  signals.push({ dim: 'MACD', dir: macdDir, note: macdNote, weight: 10 });

  // 5. KDJ
  const kdj = calcKDJ(closes, 9, 3, 3);
  const k = lastVal(kdj.k), d = lastVal(kdj.d), j = lastVal(kdj.j);
  let kdjDir = 'neutral', kdjNote = 'KDJ 无交叉';
  if (k != null && d != null) {
    let pk = null, pdk = null;
    for (let i = kdj.k.length - 2; i >= 0; i--) { if (kdj.k[i] != null && kdj.d[i] != null) { pk = kdj.k[i]; pdk = kdj.d[i]; break; } }
    const ld = k - d;
    if (pk != null) {
      const pdiff = pk - pdk;
      if (pdiff <= 0 && ld > 0) { kdjDir = 'bull'; kdjNote = 'KDJ 金叉（看多）'; }
      else if (pdiff >= 0 && ld < 0) { kdjDir = 'bear'; kdjNote = 'KDJ 死叉（看空）'; }
    }
    if (j != null) {
      if (j > 100 && kdjDir !== 'bull') { kdjDir = 'bear'; kdjNote = 'J ' + j.toFixed(0) + ' 超买'; }
      else if (j < 0 && kdjDir !== 'bear') { kdjDir = 'bull'; kdjNote = 'J ' + j.toFixed(0) + ' 超卖'; }
      else if (kdjDir === 'neutral') kdjNote = 'K ' + k.toFixed(0) + ' / D ' + d.toFixed(0) + ' 中性';
    }
  }
  signals.push({ dim: 'KDJ', dir: kdjDir, note: kdjNote, weight: 6 });

  // 6. BOLL 带宽
  const bw = calcBOLLWidth(closes, 20, 2, 20);
  let bwDir = 'neutral', bwNote = 'BOLL 带宽中性';
  if (bw.squeeze) { bwNote = 'BOLL 挤压·变盘在即'; }
  else if (bw.expand) {
    if (bw.pos != null && bw.pos > 0.7) { bwDir = 'bull'; bwNote = 'BOLL 扩张·突破上轨'; }
    else if (bw.pos != null && bw.pos < 0.3) { bwDir = 'bear'; bwNote = 'BOLL 扩张·跌破下轨'; }
    else bwNote = 'BOLL 扩张·趋势延续';
  } else if (bw.pos != null) {
    if (bw.pos > 0.85) { bwDir = 'neutral'; bwNote = '触及上轨·短期超买'; }
    else if (bw.pos < 0.15) { bwDir = 'neutral'; bwNote = '触及下轨·短期超卖'; }
  }
  signals.push({ dim: 'BOLL带宽', dir: bwDir, note: bwNote, weight: 8 });

  // 7. BIAS(6) 乖离率
  const bias = lastVal(calcBIAS(closes, 6));
  let biasDir = 'neutral', biasNote = 'BIAS(6) 贴近均线';
  if (bias != null) {
    if (bias > 8) { biasDir = 'bear'; biasNote = 'BIAS +' + bias.toFixed(1) + '% 偏离过大（回落风险）'; }
    else if (bias < -8) { biasDir = 'bull'; biasNote = 'BIAS ' + bias.toFixed(1) + '% 超卖（反弹机会）'; }
    else if (bias >= 0) { biasDir = 'bull'; biasNote = 'BIAS +' + bias.toFixed(1) + '% 多头偏离'; }
    else { biasDir = 'bear'; biasNote = 'BIAS ' + bias.toFixed(1) + '% 空头偏离'; }
  }
  signals.push({ dim: 'BIAS(6)', dir: biasDir, note: biasNote, weight: 6 });

  // 8. 量能·量比
  const vol = calcVolumeStatus(cd);
  let volDir = 'neutral', volNote = '量能温和';
  if (vol.ratio != null) {
    if (vol.ratio > 1.5) { volDir = 'bull'; volNote = '量比 ' + vol.ratio + ' 放量（活跃）'; }
    else if (vol.ratio < 0.7) { volDir = 'bear'; volNote = '量比 ' + vol.ratio + ' 缩量（低迷）'; }
    else volNote = '量比 ' + vol.ratio + ' 温和';
  }
  signals.push({ dim: '量能·量比', dir: volDir, note: volNote, weight: 6 });

  // 9. 量价配合
  const pv = calcPriceVol(cd);
  signals.push({ dim: '量价配合', dir: pv.dir, note: pv.tag, weight: 10 });

  // 10. ADX 趋势强度
  const adx = calcADX(highs, lows, closes, 14);
  const adxV = lastVal(adx.adx), pDI = lastVal(adx.plusDI), mDI = lastVal(adx.minusDI);
  let adxDir = 'neutral', adxNote = 'ADX 无趋势（震荡）';
  if (adxV != null) {
    if (adxV >= 25) {
      if (pDI != null && mDI != null && pDI > mDI) { adxDir = 'bull'; adxNote = 'ADX ' + adxV.toFixed(0) + ' 强趋势·多头'; }
      else if (pDI != null && mDI != null && pDI < mDI) { adxDir = 'bear'; adxNote = 'ADX ' + adxV.toFixed(0) + ' 强趋势·空头'; }
      else adxNote = 'ADX ' + adxV.toFixed(0) + ' 趋势强';
    } else if (adxV < 20) { adxNote = 'ADX ' + adxV.toFixed(0) + ' 弱势震荡'; }
    else adxNote = 'ADX ' + adxV.toFixed(0) + ' 趋势初成';
  }
  signals.push({ dim: 'ADX趋势', dir: adxDir, note: adxNote, weight: 12 });

  // 11. 多周期共振
  const mp = calcMultiPeriod(s);
  let mpDir = 'neutral', mpNote = '多周期分歧';
  if (mp.resonance === '多头') { mpDir = 'bull'; mpNote = '日/周/月 共振看多'; }
  else if (mp.resonance === '空头') { mpDir = 'bear'; mpNote = '日/周/月 共振看空'; }
  else if (mp.has) mpNote = '日/周/月 方向分歧';
  signals.push({ dim: '多周期共振', dir: mpDir, note: mpNote, weight: 12 });

  // 12. 关键价位
  const kl = calcSupportResist(cd, cur, 60);
  let klDir = 'neutral', klNote = '价位居中';
  if (cur != null && kl.nearLow != null && kl.nearHigh != null) {
    const toLow = (cur - kl.nearLow) / cur, toHigh = (kl.nearHigh - cur) / cur;
    if (toLow >= 0 && toLow < 0.03) { klDir = 'bull'; klNote = '贴近近低支撑'; }
    else if (toHigh >= 0 && toHigh < 0.03) { klDir = 'bear'; klNote = '贴近近高阻力'; }
  }
  signals.push({ dim: '关键价位', dir: klDir, note: klNote, weight: 6 });

  // 聚合 → 方向 / 强度 / 分数
  let net = 0;
  signals.forEach(function (x) { const w = x.weight || 1; if (x.dir === 'bull') net += w; else if (x.dir === 'bear') net -= w; });
  const totalW = signals.reduce(function (a, x) { return a + (x.weight || 1); }, 0) || 1;
  const norm = net / totalW;
  let dir = 'neutral', label = '震荡';
  if (norm >= 0.18) { dir = 'bull'; label = '看多'; }
  else if (norm <= -0.18) { dir = 'bear'; label = '看空'; }
  const strength = Math.round(Math.abs(norm) * 100);
  return {
    ready: true, signals: signals, dir: dir, label: label, strength: strength,
    score: Math.round(50 + norm * 50), keyLevels: kl, cur: cur
  };
}

// 技术方向判断卡：综合方向 banner + 12 维信号网格 + 关键价位

function renderTechSignals(s) {
  const b = computeSignalBundle(s);
  if (!b.ready) {
    return renderPlaceholderCard('技术方向判断', '<div class="placeholder-empty">暂无足够历史K线，无法生成技术方向信号</div>', { empty: false });
  }
  const dcls = b.dir === 'bull' ? 'ts-bull' : b.dir === 'bear' ? 'ts-bear' : 'ts-neutral';
  const dirBanner =
    '<div class="tech-dir ' + dcls + '">' +
      '<div class="tech-dir-head">' +
        '<span class="tech-dir-label">' + b.label + '</span>' +
        '<span class="tech-dir-strength">综合强度 ' + b.strength + '</span>' +
      '</div>' +
      '<div class="tech-dir-bar"><span class="tech-dir-fill" style="width:' + b.strength + '%"></span></div>' +
      '<div class="tech-dir-score">技术综合分 ' + b.score + ' / 100 · 12 维指标</div>' +
    '</div>';

  const grid = '<div class="tech-sig-grid">' + b.signals.map(function (x) {
    const c = x.dir === 'bull' ? 'ts-bull' : x.dir === 'bear' ? 'ts-bear' : 'ts-neutral';
    return '<div class="tech-sig-chip ' + c + '">' +
      '<div class="tech-sig-dim">' + x.dim + '</div>' +
      '<div class="tech-sig-note">' + x.note + '</div>' +
      '</div>';
  }).join('') + '</div>';

  const kl = b.keyLevels;
  const cur = s.currency || '¥';
  const khtml = kl ? '<div class="tech-key-levels">' +
    '<div class="cap-sub-label">关键价位（支撑 / 阻力 · 距现价）</div>' +
    techKeyRow('近高', kl.nearHigh, kl.nearHighPct, cur) +
    techKeyRow('近低', kl.nearLow, kl.nearLowPct, cur) +
    techKeyRow('枢轴R1', kl.R1, kl.R1Pct, cur) +
    techKeyRow('枢轴S1', kl.S1, kl.S1Pct, cur) +
    '</div>' : '';

  return renderPlaceholderCard('技术方向判断',
    '<span class="derived-badge">技术推算</span>' + dirBanner + grid + khtml,
    { empty: false });
}

// ============================================================================
// v1 SVG 图工具（内联 SVG 字符串，无第三方库）
// ============================================================================

// 主图：收盘价面积/折线图，内联 SVG 字符串（viewBox 680×240）
//   opts: { dates, closes, currency, period, highs, lows, ma:{ma5,ma10,ma20} }
//   坐标映射：
//     W=680,H=240,PAD_L=48,PAD_R=56,PAD_T=16,PAD_B=28 → PW=576, PH=196
//     x(i)=PAD_L + i/(N-1)*PW ；y(v)=PAD_T + (1-(v-lo)/(hi-lo))*PH
//     lo=vMin-6%跨度, hi=vMax+6%跨度

function renderLineChartSVG(opts) {
  if (!opts || !Array.isArray(opts.closes) || opts.closes.length < 2) return '';
  const closes = opts.closes;
  const dates = (Array.isArray(opts.dates) && opts.dates.length === closes.length) ? opts.dates : closes.map((_, i) => '' + i);
  const cur = opts.currency || '¥';
  const W = 680, H = 240, PAD_L = 48, PAD_R = 56, PAD_T = 16, PAD_B = 28;
  const PW = W - PAD_L - PAD_R, PH = H - PAD_T - PAD_B;
  const N = closes.length;

  let vMin = closes[0], vMax = closes[0];
  for (let i = 1; i < N; i++) { if (closes[i] < vMin) vMin = closes[i]; if (closes[i] > vMax) vMax = closes[i]; }
  if (vMin === vMax) { vMin -= 1; vMax += 1; }
  const pad = (vMax - vMin) * 0.06;
  const lo = vMin - pad, hi = vMax + pad;
  const x = i => PAD_L + (N <= 1 ? 0 : i / (N - 1) * PW);
  const y = v => PAD_T + (1 - (v - lo) / (hi - lo)) * PH;
  const fmt = v => cur + (Math.round(v * 100) / 100).toFixed(2);

  // 面积 path
  let area = 'M' + x(0).toFixed(1) + ' ' + y(closes[0]).toFixed(1);
  for (let i = 1; i < N; i++) area += 'L' + x(i).toFixed(1) + ' ' + y(closes[i]).toFixed(1);
  area += 'L' + x(N - 1).toFixed(1) + ' ' + (PAD_T + PH) + 'L' + x(0).toFixed(1) + ' ' + (PAD_T + PH) + 'Z';

  // 折线 points
  let line = '';
  for (let i = 0; i < N; i++) line += x(i).toFixed(1) + ',' + y(closes[i]).toFixed(1) + ' ';

  // 极值 + 当前价
  let maxI = 0, minI = 0;
  for (let i = 1; i < N; i++) { if (closes[i] > closes[maxI]) maxI = i; if (closes[i] < closes[minI]) minI = i; }
  const yCur = y(closes[N - 1]);
  const up = (closes[N - 1] - closes[0]) >= 0;
  const lineColor = up ? '#e74c3c' : '#27ae60';

  // y 轴 gridlines (lo / mid / hi)
  let yGrid = '';
  [lo, (lo + hi) / 2, hi].forEach(t => {
    yGrid += '<line x1="' + PAD_L + '" y1="' + y(t).toFixed(1) + '" x2="' + (PAD_L + PW) + '" y2="' + y(t).toFixed(1) + '" stroke="#eee" stroke-width="1"/>';
    yGrid += '<text x="' + (PAD_L - 6) + '" y="' + (y(t) + 3).toFixed(1) + '" text-anchor="end" font-size="10" fill="#999">' + fmt(t) + '</text>';
  });

  // x 轴 labels (首/25%/50%/75%/尾)
  let xLabels = '';
  [0, 0.25, 0.5, 0.75, 1].forEach(f => {
    const i = f >= 1 ? N - 1 : Math.round(f * (N - 1));
    const d = dates[i] || '';
    const label = d.length >= 10 ? d.slice(5) : d; // MM-DD
    xLabels += '<text x="' + x(i).toFixed(1) + '" y="' + (PAD_T + PH + 18) + '" text-anchor="middle" font-size="10" fill="#999">' + label + '</text>';
  });

  // 折线每个数据点：透明命中圆，悬浮显示 日期 + 收盘价
  let hits = '';
  for (let i = 0; i < N; i++) {
    const dt = (dates[i] && dates[i].length >= 10) ? dates[i].slice(0, 10) : (dates[i] || ('#' + i));
    hits += '<circle cx="' + x(i).toFixed(1) + '" cy="' + y(closes[i]).toFixed(1) + '" r="9" fill="transparent" data-tip="' + tipAttr(dt + '\n收盘价 ' + fmt(closes[i])) + '"/>';
  }

  // MA 折线（跳过 null，分段绘制）
  let maSvg = '';
  const maDefs = opts.ma ? [['ma5', opts.ma.ma5, '#e74c3c'], ['ma10', opts.ma.ma10, '#27ae60'], ['ma20', opts.ma.ma20, '#B07D1E', 'ma-ma20']] : [];
  maDefs.forEach(def => {
    const arr = def[1];
    if (!Array.isArray(arr)) return;
    let seg = [];
    for (let i = 0; i < arr.length; i++) {
      const v = arr[i];
      if (v == null || isNaN(v)) { if (seg.length) { maSvg += maPoly(seg, def[2], def[0]); seg = []; } }
      else seg.push(x(i).toFixed(1) + ',' + y(v).toFixed(1));
    }
    if (seg.length) maSvg += maPoly(seg, def[2], def[0], def[3]);
  });

  return '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" preserveAspectRatio="xMidYMid meet" class="tech-kline-svg">' +
    '<defs><linearGradient id="areaGrad" x1="0" y1="0" x2="0" y2="1">' +
    '<stop offset="0%" stop-color="' + lineColor + '" stop-opacity="0.18"/>' +
    '<stop offset="100%" stop-color="' + lineColor + '" stop-opacity="0.02"/>' +
    '</linearGradient></defs>' +
    yGrid +
    '<path d="' + area + '" fill="url(#areaGrad)" stroke="none"/>' +
    '<polyline points="' + line.trim() + '" fill="none" stroke="' + lineColor + '" stroke-width="1.6"/>' +
    maSvg +
    // 当前价参考线（虚线 + 右标签）
    '<line x1="' + PAD_L + '" y1="' + yCur.toFixed(1) + '" x2="' + (PAD_L + PW) + '" y2="' + yCur.toFixed(1) + '" stroke="#888" stroke-width="1" stroke-dasharray="4 3"/>' +
    '<text x="' + (PAD_L + PW + 4) + '" y="' + (yCur + 3).toFixed(1) + '" font-size="10" fill="#555">现价 ' + fmt(closes[N - 1]) + '</text>' +
    // 最高点
    '<circle cx="' + x(maxI).toFixed(1) + '" cy="' + y(closes[maxI]).toFixed(1) + '" r="3" fill="#e74c3c"/>' +
    '<text x="' + x(maxI).toFixed(1) + '" y="' + (y(closes[maxI]) - 6).toFixed(1) + '" text-anchor="middle" font-size="10" fill="#e74c3c">最高 ' + fmt(closes[maxI]) + '</text>' +
    // 最低点
    '<circle cx="' + x(minI).toFixed(1) + '" cy="' + y(closes[minI]).toFixed(1) + '" r="3" fill="#27ae60"/>' +
    '<text x="' + x(minI).toFixed(1) + '" y="' + (y(closes[minI]) + 12).toFixed(1) + '" text-anchor="middle" font-size="10" fill="#27ae60">最低 ' + fmt(closes[minI]) + '</text>' +
    hits +
    xLabels +
    '</svg>';
}


function maPoly(seg, color, name, cls) {
  const tip = name ? ' data-tip="' + tipAttr('MA' + String(name).slice(2).toUpperCase() + ' 均线') + '"' : '';
  const strokeAttr = cls ? 'class="' + cls + '"' : 'stroke="' + color + '"';
  return '<polyline points="' + seg.join(' ') + '" fill="none" ' + strokeAttr + ' stroke-width="1.2" opacity="0.9"' + tip + '/>';
}

// 迷你趋势图（无坐标轴 sparkline）。values:number[]；返回 <svg viewBox="0 0 120 40"> 单 polyline 字符串

function renderMiniTrendSVG(values, opts) {
  if (!Array.isArray(values) || values.length < 2) return '';
  const W = 120, H = 40, P = 3;
  let mn = values[0], mx = values[0];
  for (let i = 1; i < values.length; i++) { if (values[i] < mn) mn = values[i]; if (values[i] > mx) mx = values[i]; }
  if (mn === mx) { mn -= 1; mx += 1; }
  const x = i => P + i / (values.length - 1) * (W - 2 * P);
  const y = v => P + (1 - (v - mn) / (mx - mn)) * (H - 2 * P);
  let p = '';
  for (let i = 0; i < values.length; i++) p += x(i).toFixed(1) + ',' + y(values[i]).toFixed(1) + ' ';
  const up = values[values.length - 1] >= values[0];
  const stroke = up ? '#e74c3c' : '#27ae60';
  return '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" height="40" preserveAspectRatio="none" class="tech-mini-svg">' +
    '<polyline points="' + p.trim() + '" fill="none" stroke="' + stroke + '" stroke-width="1.5"/>' +
    '</svg>';
}

// ============================================================================
// v1 技术面面板（真实 K线 + MA叠加 + 周期切换 + RSI/MACD/KDJ + 成交量/资金占位）
// ============================================================================

// 技术面入口（由 showDetailPane 调用）。
// 优先使用全功能 Canvas K 线引擎（js/techkline.js，tkRender 覆盖整块 #tab-tech），
// 其下追加「买卖资金分析」卡；引擎缺失时回退到 v1 SVG 折线图。
// ============= 页卡快捷跳转导航（参考买卖测算 detail-nav） =============
// 每个 Tab 顶部加一个区块锚点导航（sticky），列出该 Tab 自身的主要 section，点击平滑滚动定位。

function renderTechPanel(s) {
  var el = document.getElementById('tab-tech');
  if (!el) return;
  var t = computeTechScore(s);
  var gaugeHTML = renderAssessmentGauge(t.score, t.label, t.detail, '技术面评估');
  // 技术面研究融合模块盒子（归位自买卖测算）+ 两张价格对比组合图（真实数据驱动）
  var techTail =
    '<div id="kpiStripBox" class="section-box" style="margin-bottom:12px"></div>' +
    '<div id="monthlyMiniBox" class="section-box" style="margin-bottom:12px"></div>' +
    '<div id="industryTrendBox" class="section-box" style="margin-bottom:12px"></div>' +
    '<div id="fundFlowBox" class="section-box" style="margin-bottom:12px"></div>' +
    '<div id="techPriceFund">' + renderTechPriceFundChart(s) + '</div>' +
    '<div id="techPriceInd">' + renderTechPriceIndustryChart(s) + '</div>' +
    '<div id="techGrowth">' + renderIndustryGrowthCard(s) + '</div>';
  if (typeof TK !== 'undefined' && TK && TK.render) {
    // 骨架：温度计置顶 + K线容器(#tkInner，由 TK.render 填充且不擦除同级卡)
    //       + 买卖资金卡 + 技术方向卡（周期/MA/副图切换重渲染只擦 #tkInner 内部）
    el.innerHTML =
      renderSectionNav('techNav', TECH_NAV_ITEMS) +
      '<div id="techGauge">' + gaugeHTML + '</div>' +
      '<div id="techKline"><div id="tkInner"></div></div>' +
      '<div id="techCapital"></div>' +
      '<div id="techSignals"></div>' + techTail;
    TK.render(s); // 写入 #tkInner（保护 #techCapital / #techSignals 不被覆盖）
    var cap = document.getElementById('techCapital');
    if (cap) cap.innerHTML = renderCapitalCard(s);
    var sig = document.getElementById('techSignals');
    if (sig) sig.innerHTML = renderTechSignals(s);
  } else {
    var klineHTML = renderTechKline(s);
    var capitalHTML = renderCapitalCard(s);
    var signalsHTML = renderTechSignals(s);
    el.innerHTML = renderSectionNav('techNav', TECH_NAV_ITEMS) +
      '<div id="techGauge">' + gaugeHTML + '</div>' +
      '<div class="section-title">技术面</div>' +
      '<div id="techKline">' + klineHTML + '</div>' +
      '<div id="techCapital">' + capitalHTML + '</div>' +
      '<div id="techSignals">' + signalsHTML + '</div>' + techTail;
  }
  rsRenderSubset(s, TECH_MODULES);
  initDetailNavSpy('techNav', TECH_NAV_ITEMS);
}


function tpfFmtNum(v) {
  if (v == null) return '';
  var a = Math.abs(v);
  if (a >= 10000) return (v / 10000).toFixed(2) + '万';
  if (a >= 100) return v.toFixed(0);
  return v.toFixed(1);
}

// ---------- 全局图表 tooltip 助手（被各 SVG 图表用于生成 data-tip 属性） ----------
// 浏览器端浮层逻辑在 js/tooltips.js（事件委托读取 data-tip）；本段仅负责生成属性字符串，
// 故在 node（gen/qa 抽取片段）中亦可安全调用，不会因缺 DOM 而崩溃。

function renderTechPriceFundChart(s) {
  var af = s.annual_financials;
  var ph = s.price_history;
  if (!af || !Object.keys(af).length) {
    return '<div class="panel-card" id="techPriceFund"><div class="panel-card-title">价格 vs 营收 / 净利润</div>' +
      '<div class="placeholder-empty">年报财务数据缺失，无法绘制价格-基本面对比</div></div>';
  }
  var isHK = (s.currency === 'HK$');
  var years = Object.keys(af).filter(function (y) { return /^\d{4}$/.test(y); }).sort();
  var priceByYear = {};
  if (ph && ph.dates && ph.closes) {
    for (var i = 0; i < ph.dates.length; i++) {
      var y = String(ph.dates[i]).slice(0, 4);
      if (!priceByYear[y]) priceByYear[y] = [];
      priceByYear[y].push(ph.closes[i]);
    }
  }
  var rev = years.map(function (y) { return af[y].revenue; });
  var prof = years.map(function (y) { return af[y].profit; });
  var price = years.map(function (y) {
    var arr = priceByYear[y];
    if (!arr || !arr.length) return null;
    var sum = 0; arr.forEach(function (v) { sum += v; }); return sum / arr.length;
  });
  var W = 720, H = 340, x0 = 60, x1 = W - 56, y0 = 24, y1 = H - 44;
  var n = years.length, gap = (x1 - x0) / n;
  var maxRev = Math.max.apply(null, rev) || 1;
  var maxProf = Math.max.apply(null, prof.filter(function (v) { return v != null; })) || 1;
  var leftMax = (Math.max(maxRev, maxProf) * 1.12) || 1;
  var pv = price.filter(function (v) { return v != null; });
  var maxP = pv.length ? Math.max.apply(null, pv) : 1;
  var minP = pv.length ? Math.min.apply(null, pv) : 0;
  var pRange = (maxP - minP) || 1;
  var pMin = Math.max(0, minP - pRange * 0.15);
  var pMax = maxP + pRange * 0.15;
  var yL = function (v) { return y1 - (v / leftMax) * (y1 - y0); };
  var yR = function (v) { return y1 - ((v - pMin) / (pMax - pMin || 1)) * (y1 - y0); };
  var bars = '', profPts = '', pricePts = '', valLabels = '', xl = '', lineHits = '';
  years.forEach(function (y, i) {
    var cx = x0 + gap * (i + 0.5);
    var bw = Math.min(34, gap * 0.46);
    var rv = rev[i];
    var yTop = yL(rv);
    bars += '<rect x="' + (cx - bw / 2) + '" y="' + yTop + '" width="' + bw + '" height="' + (y1 - yTop) + '" class="tpf-bar" data-tip="' + tipAttr(y + ' 营收 ' + tpfFmtNum(rv) + (isHK ? ' (港元)' : ' (亿元)')) + '"/>';
    valLabels += '<text x="' + cx + '" y="' + (yTop - 4) + '" class="tpf-vl" text-anchor="middle">' + tpfFmtNum(rv) + '</text>';
    if (prof[i] != null) {
      profPts += cx + ',' + yL(prof[i]) + ' ';
      lineHits += '<circle cx="' + cx + '" cy="' + yL(prof[i]).toFixed(1) + '" r="8" fill="transparent" data-tip="' + tipAttr(y + ' 净利润 ' + tpfFmtNum(prof[i]) + (isHK ? ' (港元)' : ' (亿元)')) + '"/>';
    }
    if (price[i] != null) {
      pricePts += cx + ',' + yR(price[i]) + ' ';
      valLabels += '<text x="' + (cx + 11) + '" y="' + (yR(price[i]) - 3) + '" class="tpf-vl tpf-vl-price" text-anchor="start">' + price[i].toFixed(0) + '</text>';
      lineHits += '<circle cx="' + cx + '" cy="' + yR(price[i]).toFixed(1) + '" r="8" fill="transparent" data-tip="' + tipAttr(y + ' 股价年均 ' + price[i].toFixed(2) + (isHK ? ' HK$' : ' 元')) + '"/>';
    }
    xl += '<text x="' + cx + '" y="' + (y1 + 15) + '" class="tpf-xl">' + y + '</text>';
  });
  var grid = '';
  [0, 0.25, 0.5, 0.75, 1].forEach(function (f) {
    var yy = y0 + (y1 - y0) * f;
    var lv = leftMax * (1 - f);
    grid += '<line x1="' + x0 + '" y1="' + yy + '" x2="' + x1 + '" y2="' + yy + '" class="tpf-grid"/>';
    grid += '<text x="' + (x0 - 6) + '" y="' + (yy + 3) + '" class="tpf-yl" text-anchor="end">' + tpfFmtNum(lv) + '</text>';
  });
  var rAxis = '';
  [0, 0.5, 1].forEach(function (f) {
    var yy = y0 + (y1 - y0) * f;
    var pv2 = pMax - (pMax - pMin) * f;
    rAxis += '<text x="' + (x1 + 6) + '" y="' + (yy + 3) + '" class="tpf-yr" text-anchor="start">' + pv2.toFixed(0) + '</text>';
  });
  var svg = '<svg viewBox="0 0 ' + W + ' ' + H + '" class="tpf-svg" preserveAspectRatio="xMidYMid meet">' +
    grid +
    (profPts ? '<polyline points="' + profPts + '" class="tpf-line tpf-line-prof"/>' : '') +
    (pricePts ? '<polyline points="' + pricePts + '" class="tpf-line tpf-line-price"/>' : '') +
    bars +
    lineHits +
    valLabels +
    xl + rAxis +
    '<text x="' + (x0 - 6) + '" y="' + (y0 - 9) + '" class="tpf-yl" text-anchor="end">营收/净利(亿)</text>' +
    '<text x="' + (x1 + 6) + '" y="' + (y0 - 9) + '" class="tpf-yr" text-anchor="start">股价(元)</text>' +
    '</svg>';
  var legend = '<div class="tpf-legend"><span class="tpf-lg tpf-lg-rev">营收(柱·左轴)</span>' +
    '<span class="tpf-lg tpf-lg-prof">净利润(线·左轴)</span>' +
    '<span class="tpf-lg tpf-lg-price">股价年均(线·右轴)</span></div>';
  var curNote = isHK ? '（港股营收/净利单位：港元）' : '';
  var src = '<div class="note">营收/净利来自年报（真实披露，单位：亿元）' + curNote + '；股价为该年 price_history 收盘价均值（单位：元）。覆盖 ' + years.length + ' 个年度，观察股价与基本面（营收、净利）是否背离。</div>';
  return '<div class="panel-card" id="techPriceFund"><div class="panel-card-title">价格 vs 营收 / 净利润 <span class="src-tag">真实·年报 · ' + years.length + '年</span></div>' +
    svg + legend + src + '</div>';
}


// 图③ 价格 vs 行业增长 / 通胀（真实价格年均值 + 真实 CPI + 真实行业营收增速 / 手动位，>=5 年）

function renderTechPriceIndustryChart(s) {
  var ph = s.price_history;
  var priceByYear = {};
  if (ph && ph.dates && ph.closes) {
    for (var i = 0; i < ph.dates.length; i++) {
      var y = String(ph.dates[i]).slice(0, 4);
      if (!priceByYear[y]) priceByYear[y] = [];
      priceByYear[y].push(ph.closes[i]);
    }
  }
  var years = Object.keys(priceByYear).sort();
  if (!years.length) {
    return '<div class="panel-card" id="techPriceInd"><div class="panel-card-title">价格 vs 行业增长 / 通胀</div>' +
      '<div class="placeholder-empty">价格序列缺失，无法绘制</div></div>';
  }
  // 行业增速：优先真实 NBS 序列，其次手动填写
  var growthObj = {};
  var growthSrc = '';
  if (typeof MacroGrowth !== 'undefined') {
    var ser = MacroGrowth.getIndustryGrowthSeries(s.symbol);
    if (ser && ser.length) {
      ser.forEach(function (d) { growthObj[d.year] = d.value; });
      growthSrc = '国家统计局 分行业营收同比（真实）';
    } else {
      var manual = MacroGrowth.getManualIndustryGrowth(s.symbol);
      if (manual && manual.length) {
        manual.forEach(function (d) { growthObj[d.year] = d.value; });
        growthSrc = '手动填写（本地）';
      }
    }
  }
  var price = years.map(function (y) {
    var arr = priceByYear[y];
    if (!arr || !arr.length) return null;
    var sum = 0; arr.forEach(function (v) { sum += v; }); return sum / arr.length;
  });
  var cpi = years.map(function (y) { return (typeof MacroGrowth !== 'undefined') ? MacroGrowth.getCPI(+y) : 3.5; });
  var gv = years.map(function (y) { return (growthObj[y] != null) ? growthObj[y] : null; });
  var W = 720, H = 340, x0 = 60, x1 = W - 56, y0 = 24, y1 = H - 44;
  var n = years.length, gap = (x1 - x0) / n;
  var pv = price.filter(function (v) { return v != null; });
  var maxP = pv.length ? Math.max.apply(null, pv) : 1;
  var minP = pv.length ? Math.min.apply(null, pv) : 0;
  var pRange = (maxP - minP) || 1;
  var pMin = Math.max(0, minP - pRange * 0.15);
  var pMax = maxP + pRange * 0.15;
  var allPct = [];
  gv.forEach(function (v) { if (v != null) allPct.push(v); });
  cpi.forEach(function (v) { allPct.push(v); });
  var maxPct = allPct.length ? Math.max.apply(null, allPct) : 10;
  var minPct = allPct.length ? Math.min.apply(null, allPct) : -5;
  var pctRange = (maxPct - minPct) || 1;
  var yR = function (v) { return y1 - ((v - pMin) / (pMax - pMin || 1)) * (y1 - y0); };
  var yPct = function (v) { return y1 - ((v - minPct) / pctRange) * (y1 - y0); };
  var pricePts = '', gPts = '', cpiPts = '', labels = '', xl = '', lineHits = '';
  years.forEach(function (y, i) {
    var cx = x0 + gap * (i + 0.5);
    if (price[i] != null) {
      pricePts += cx + ',' + yR(price[i]) + ' ';
      lineHits += '<circle cx="' + cx + '" cy="' + yR(price[i]).toFixed(1) + '" r="8" fill="transparent" data-tip="' + tipAttr(y + ' 股价年均 ' + price[i].toFixed(2) + (s.currency || '¥')) + '"/>';
    }
    if (gv[i] != null) {
      gPts += cx + ',' + yPct(gv[i]) + ' ';
      labels += '<text x="' + cx + '" y="' + (yPct(gv[i]) - 4) + '" class="tpf-vl tpf-vl-grow" text-anchor="middle">' + (gv[i] > 0 ? '+' : '') + gv[i] + '%</text>';
      lineHits += '<circle cx="' + cx + '" cy="' + yPct(gv[i]).toFixed(1) + '" r="8" fill="transparent" data-tip="' + tipAttr(y + ' 行业营收增速 ' + (gv[i] > 0 ? '+' : '') + gv[i] + '%') + '"/>';
    }
    if (cpi[i] != null) {
      cpiPts += cx + ',' + yPct(cpi[i]) + ' ';
      lineHits += '<circle cx="' + cx + '" cy="' + yPct(cpi[i]).toFixed(1) + '" r="8" fill="transparent" data-tip="' + tipAttr(y + ' CPI 通胀 ' + cpi[i].toFixed(1) + '%') + '"/>';
    }
    xl += '<text x="' + cx + '" y="' + (y1 + 15) + '" class="tpf-xl">' + y + '</text>';
  });
  var grid = '';
  [0, 0.25, 0.5, 0.75, 1].forEach(function (f) {
    var yy = y0 + (y1 - y0) * f;
    var pv2 = minPct + pctRange * (1 - f);
    grid += '<line x1="' + x0 + '" y1="' + yy + '" x2="' + x1 + '" y2="' + yy + '" class="tpf-grid"/>';
    grid += '<text x="' + (x1 + 6) + '" y="' + (yy + 3) + '" class="tpf-yr" text-anchor="start">' + pv2.toFixed(0) + '%</text>';
  });
  var lAxis = '';
  [0, 0.5, 1].forEach(function (f) {
    var yy = y0 + (y1 - y0) * f;
    var pv3 = pMax - (pMax - pMin) * f;
    lAxis += '<text x="' + (x0 - 6) + '" y="' + (yy + 3) + '" class="tpf-yl" text-anchor="end">' + pv3.toFixed(0) + '</text>';
  });
  var svg = '<svg viewBox="0 0 ' + W + ' ' + H + '" class="tpf-svg" preserveAspectRatio="xMidYMid meet">' +
    grid +
    (gPts ? '<polyline points="' + gPts + '" class="tpf-line tpf-line-grow" data-tip="' + tipAttr('行业营收增速 (线 · 右轴)') + '"/>' : '') +
    (cpiPts ? '<polyline points="' + cpiPts + '" class="tpf-line tpf-line-cpi" data-tip="' + tipAttr('CPI 通胀 (线 · 右轴)') + '"/>' : '') +
    (pricePts ? '<polyline points="' + pricePts + '" class="tpf-line tpf-line-price" data-tip="' + tipAttr('股价年均 (线 · 左轴)') + '"/>' : '') +
    lineHits +
    labels + xl + lAxis +
    '<text x="' + (x0 - 6) + '" y="' + (y0 - 9) + '" class="tpf-yl" text-anchor="end">股价(元)</text>' +
    '<text x="' + (x1 + 6) + '" y="' + (y0 - 9) + '" class="tpf-yr" text-anchor="start">增速(%)</text>' +
    '</svg>';
  var ind = (typeof INDUSTRY_DATA !== 'undefined' && INDUSTRY_DATA[s.symbol]) ? INDUSTRY_DATA[s.symbol] : null;
  var phaseBadge = ind ? '<span class="ind-phase ind-phase-' + (ind.phaseCls || 'neutral') + '">' + (ind.phase || '—') + '</span>' : '';
  var legend = '<div class="tpf-legend"><span class="tpf-lg tpf-lg-price">股价年均(线·左轴)</span>' +
    (gPts ? '<span class="tpf-lg tpf-lg-grow">行业营收增速(线·右轴)</span>' : '') +
    (cpiPts ? '<span class="tpf-lg tpf-lg-cpi">CPI通胀(线·右轴)</span>' : '') +
    '</div>';
  var hasGrowth = !!gPts;
  var growthNote = hasGrowth
    ? ' 行业增速来源：' + growthSrc + '。'
    : ' 行业增速：该股票属服务业 / 平台等，无 NBS 工业序列，请在下方「行业增速数据源」卡手动填写后展示。';
  var note = '<div class="note">股价为该年收盘价均值（真实，' + (s.currency || '¥') + '）；CPI 为真实年度序列（国家统计局，缺失年份按 3.5% 兜底）。' + growthNote +
    ' 2023 行业增速为 1—9 月累计同比（趋势代理）。观察股价与行业景气度、通胀的背离。</div>';
  var status = '<div class="cap-sub-label">已接入：CPI 通胀（真实·全样本）' + (hasGrowth ? ' · 行业营收增速（' + growthSrc + '）' : ' · 行业增速（待手动填写）') + '</div>';
  return '<div class="panel-card" id="techPriceInd"><div class="panel-card-title">价格 vs 行业增长 / 通胀 <span class="src-tag">' + (hasGrowth ? '真实·国家统计局' : '部分真实') + '</span></div>' +
    (phaseBadge ? '<div class="tpf-phase">' + phaseBadge + '</div>' : '') +
    svg + legend + note + status + '</div>';
}


// 内部：K线区 + 指标卡（周期切换时仅重绘此块）

function renderTechKline(s) {
  const ph = s.price_history;
  if (!ph || !Array.isArray(ph.closes) || ph.closes.length < 2) {
    return '<div class="panel-card"><div class="panel-card-title">K线走势</div>' +
      '<div class="placeholder-empty">暂无历史数据，K线无法绘制</div></div>' +
      '<div class="kline-volume"><div class="cap-sub-label">成交量（副图）</div>' +
      '<div class="placeholder-empty sm">成交量数据未接入（price_history 未含成交量序列）</div></div>';
  }
  const cur = s.currency || '¥';
  const agg = aggPeriod(ph.dates, ph.closes, ph.highs, ph.lows, currentTechPeriod);
  if (!agg.closes || agg.closes.length < 2) {
    return renderPlaceholderCard('K线走势', '', { empty: true });
  }

  const ma5 = calcMA(agg.closes, 5);
  const ma10 = calcMA(agg.closes, 10);
  const ma20 = calcMA(agg.closes, 20);
  const rsi = calcRSI(agg.closes, 14);
  const macd = calcMACD(agg.closes, 12, 26, 9);
  const kdj = calcKDJ(agg.closes, 9, 3, 3); // 主理人拍板：收盘价窗口极值近似

  const svg = renderLineChartSVG({
    dates: agg.dates, closes: agg.closes, currency: cur, period: currentTechPeriod,
    highs: agg.highs, lows: agg.lows, ma: { ma5, ma10, ma20 }
  });

  // 周期切换按钮
  const PERIODS = [['1m', '近1月'], ['1y', '近1年'], ['all', '全量'], ['week', '周线'], ['month', '月线']];
  const periodBar = '<div class="period-bar">' + PERIODS.map(p =>
    '<button class="period-btn' + (currentTechPeriod === p[0] ? ' active' : '') + '" onclick="switchTechPeriod(\'' + p[0] + '\')">' + p[1] + '</button>'
  ).join('') + '</div>';

  // MA 图例 + 多/空头排列
  const m5 = lastVal(ma5), m10 = lastVal(ma10), m20 = lastVal(ma20);
  let arrange = '交织';
  if (m5 != null && m10 != null && m20 != null) {
    if (m5 > m10 && m10 > m20) arrange = '多头排列';
    else if (m5 < m10 && m10 < m20) arrange = '空头排列';
  }
  const arrangeCls = arrange === '多头排列' ? 'up' : arrange === '空头排列' ? 'down' : 'flat';
  const legend = '<div class="kline-ma-legend">' +
    '<span class="ma-line ma5">MA5 ' + (m5 != null ? m5.toFixed(2) : '—') + '</span>' +
    '<span class="ma-line ma10">MA10 ' + (m10 != null ? m10.toFixed(2) : '—') + '</span>' +
    '<span class="ma-line ma20">MA20 ' + (m20 != null ? m20.toFixed(2) : '—') + '</span>' +
    '<span class="ma-arrange ' + arrangeCls + '">' + arrange + '</span>' +
    '</div>';

  // 极值摘要
  const ex = findExtremes(agg.closes, agg.dates);
  const chgCls = ex.changePct >= 0 ? 'up' : 'down';
  const summary = '<div class="kline-summary">' +
    '<span>区间最高 <b class="up">' + cur + ex.max.val.toFixed(2) + '</b>（' + ex.max.date + '）</span>' +
    '<span>区间最低 <b class="down">' + cur + ex.min.val.toFixed(2) + '</b>（' + ex.min.date + '）</span>' +
    '<span>区间涨跌 <b class="' + chgCls + '">' + (ex.changePct >= 0 ? '+' : '') + ex.changePct + '%</b></span>' +
    '</div>';

  // 技术指标卡
  const indicators = '<div class="kline-indicators">' +
    renderIndicatorRSI(rsi) +
    renderIndicatorMACD(macd) +
    renderIndicatorKDJ(kdj) +
    '</div>';

  // 成交量副图（真实数据优先：读 s.volumes 数组；null→灰卡）
  const vol = s.volumes;
  const volume = (!vol || !Array.isArray(vol) || vol.length === 0)
    ? '<div class="kline-volume"><div class="cap-sub-label">成交量（副图）</div>' +
      '<div class="placeholder-empty sm">成交量数据未接入</div></div>'
    : '<div class="kline-volume"><div class="cap-sub-label">成交量（副图·近' + vol.length + '日·单位手）</div>' +
      renderVolumeBars(vol) + '</div>';
  const pvHint = renderPriceVolHint(agg.closes, ma20, ex);

  return '<div class="panel-card">' +
    '<div class="panel-card-title">K线走势（收盘价 · ' + periodLabel(currentTechPeriod) + '）</div>' +
    '<div class="kline-chart-wrap">' + svg + '</div>' +
    periodBar + legend + summary + indicators + volume + pvHint +
    '</div>';
}


function periodLabel(p) {
  return { '1m': '近1月', '1y': '近1年', 'all': '全量', 'week': '周线', 'month': '月线' }[p] || p;
}

// 周期按钮 onclick：置 currentTechPeriod 后仅重绘 K线子块（买卖资金卡不变）

function switchTechPeriod(period) {
  currentTechPeriod = period;
  const s = allStocks.find(x => x.id === currentStockId);
  if (!s) return;
  const klineEl = document.getElementById('techKline');
  if (klineEl) klineEl.innerHTML = renderTechKline(s);
}

// ---- 技术指标子卡 ----

function renderIndicatorRSI(rsi) {
  const last = lastVal(rsi);
  if (last == null) return indicatorCard('RSI(14)', '—', '', '样本不足');
  const v = last.toFixed(1);
  let tag = '', cls = '';
  if (last > 70) { tag = '超买'; cls = 'rsi-overbought'; }
  else if (last < 30) { tag = '超卖'; cls = 'rsi-oversold'; }
  return '<div class="indicator-card">' +
    '<div class="indicator-name">RSI(14)</div>' +
    '<div class="indicator-val">' + v + '</div>' +
    '<div class="indicator-tag ' + cls + '">' + (tag || '中性区') + '</div>' +
    '</div>';
}


function renderIndicatorMACD(macd) {
  const lastDif = lastVal(macd.dif), lastDea = lastVal(macd.dea);
  if (lastDif == null || lastDea == null) return indicatorCard('MACD(12,26,9)', '—', '', '样本不足');
  let cross = '', cls = '';
  let prevDif = null, prevDea = null;
  for (let i = macd.dif.length - 2; i >= 0; i--) {
    if (macd.dif[i] != null && macd.dea[i] != null) { prevDif = macd.dif[i]; prevDea = macd.dea[i]; break; }
  }
  if (prevDif != null) {
    const prevDiff = prevDif - prevDea, lastDiff = lastDif - lastDea;
    if (prevDiff <= 0 && lastDiff > 0) { cross = '金叉'; cls = 'macd-gold'; }
    else if (prevDiff >= 0 && lastDiff < 0) { cross = '死叉'; cls = 'macd-dead'; }
  }
  return '<div class="indicator-card">' +
    '<div class="indicator-name">MACD(12,26,9)</div>' +
    '<div class="indicator-val">DIF ' + lastDif.toFixed(2) + '</div>' +
    '<div class="indicator-sub">DEA ' + lastDea.toFixed(2) + '</div>' +
    '<div class="indicator-tag ' + cls + '">' + (cross || '—') + '</div>' +
    '</div>';
}


function renderIndicatorKDJ(kdj) {
  const k = lastVal(kdj.k), d = lastVal(kdj.d), j = lastVal(kdj.j);
  if (k == null || d == null) return indicatorCard('KDJ(9,3,3)', '—', '', '样本不足');
  let cross = '', cls = '';
  let prevK = null, prevD = null;
  for (let i = kdj.k.length - 2; i >= 0; i--) {
    if (kdj.k[i] != null && kdj.d[i] != null) { prevK = kdj.k[i]; prevD = kdj.d[i]; break; }
  }
  if (prevK != null) {
    const prevDiff = prevK - prevD, lastDiff = k - d;
    if (prevDiff <= 0 && lastDiff > 0) { cross = 'K上穿D·金叉'; cls = 'macd-gold'; }
    else if (prevDiff >= 0 && lastDiff < 0) { cross = 'K下穿D·死叉'; cls = 'macd-dead'; }
  }
  return '<div class="indicator-card">' +
    '<div class="indicator-name">KDJ(9,3,3)</div>' +
    '<div class="indicator-val">K ' + k.toFixed(1) + ' / D ' + d.toFixed(1) + '</div>' +
    '<div class="indicator-sub">J ' + (j != null ? j.toFixed(1) : '—') + '</div>' +
    '<div class="indicator-tag ' + cls + '">' + (cross || '—') + '</div>' +
    '</div>';
}


function indicatorCard(name, val, sub, tag) {
  return '<div class="indicator-card">' +
    '<div class="indicator-name">' + name + '</div>' +
    '<div class="indicator-val">' + val + '</div>' +
    (sub ? '<div class="indicator-sub">' + sub + '</div>' : '') +
    '<div class="indicator-tag">' + tag + '</div>' +
    '</div>';
}

// 量价关系提示（仅价侧规则，不编数字；显式标注"量能数据待接入"）

function renderPriceVolHint(closes, ma20, ex) {
  const last = closes[closes.length - 1];
  const m20 = lastVal(ma20);
  const hints = [];
  if (m20 != null) hints.push(last >= m20 ? '站上 MA20（中期强势）' : '跌破 MA20（中期弱势）');
  if (closes.length >= 20) {
    const base = closes[closes.length - 20];
    if (base) { const chg20 = (last - base) / base * 100; hints.push('近20日 ' + (chg20 >= 0 ? '+' : '') + chg20.toFixed(1) + '%'); }
  }
  hints.push('量能数据待接入');
  return '<div class="kline-pv-hint">' +
    '<div class="cap-sub-label">量价关系（仅价侧规则）</div>' +
    hints.map(h => '<span class="price-vol-tag">' + h + '</span>').join(' ') +
    '</div>';
}

// 买卖资金分析卡（真实数据优先：读 s.capital_flow 数组形态；港股/失败→灰卡 MOCK 兜底）

function renderCapitalCard(s) {
  const isHK = isHKStock(s);
  const cf = s.capital_flow;   // 真实值（可能为 null）
  // 数据校验：需为数组形态且含主力净流入序列，且 dates/main_net 等长
  const valid = cf && Array.isArray(cf.main_net) && cf.main_net.length > 0
    && Array.isArray(cf.dates) && cf.dates.length === cf.main_net.length
    && Array.isArray(cf.super) && Array.isArray(cf.big)
    && Array.isArray(cf.mid) && Array.isArray(cf.small);
  if (!valid) {
    // 技术推算路径（无真实资金流）：基于价量推算主力相对强度 + 量能结构与量价配合，明确标注"技术推算"
    const cd = buildCD(s);
    const fp = deriveFlowProxy(cd, 20);
    const pv = calcPriceVol(cd);
    const vol = calcVolumeStatus(cd);
    if (!fp.has) {
      return renderPlaceholderCard('买卖资金分析',
        '<div class="cap-row"><span class="cap-label">主力资金净流入</span>' +
          '<span class="cap-val placeholder-text">未接入（离线原型）</span></div>' +
        '<div class="cap-sub-label">实时资金流（陆股通 / 主力资金）为离线原型未接入的实时数据</div>',
        { empty: false });
    }
    const netPct = +(fp.norm * 100).toFixed(1);
    const netUp = netPct >= 0;
    const last5 = fp.daily.slice(-5);
    const maxAbs = Math.max(0.001, Math.max.apply(null, last5.map(function (v) { return Math.abs(v); })));
    let bars = '';
    last5.forEach(function (v) {
      const h = Math.max(4, Math.round(Math.abs(v) / maxAbs * 100));
      bars += '<div class="cap5-bar ' + ((v >= 0) ? 'up' : 'down') + '" style="height:' + h + '%"></div>';
    });
    const vs = fp.volStruct;
    return renderPlaceholderCard('买卖资金分析',
      '<span class="derived-badge">技术推算</span>' +
      '<div class="cap-row"><span class="cap-label">主力净流入（技术推算）</span>' +
        '<span class="cap-val ' + (netUp ? 'up' : 'down') + '">' + (netUp ? '+' : '') + netPct + ' <small>相对强度</small></span></div>' +
      '<div class="cap-sub"><div class="cap-sub-label">近5日主力净流入（技术推算·相对强度）</div>' +
        '<div class="cap5-bars">' + bars + '</div></div>' +
      '<div class="cap-row"><span class="cap-label">量价配合</span>' +
        '<span class="cap-val"><span class="price-vol-tag ' + (pv.dir === 'bull' ? 'pv-bull' : pv.dir === 'bear' ? 'pv-bear' : '') + '">' + pv.tag + '</span></span></div>' +
      '<div class="cap-row"><span class="cap-label">量能状态（量比）</span>' +
        '<span class="cap-val">' + (vol.ratio != null ? vol.ratio + ' · ' + vol.state : '—') + '</span></div>' +
      '<div class="cap-sub"><div class="cap-sub-label">量能结构（技术推算·近20日占比）</div>' +
        renderPercentBar('上涨放量', vs.upBig, '#e74c3c') +
        renderPercentBar('下跌放量', vs.downBig, '#27ae60') +
        renderPercentBar('上涨缩量', vs.upSmall, '#f0932b') +
        renderPercentBar('下跌缩量', vs.downSmall, '#5BBF8A') + '</div>' +
      '<div class="cap-row"><span class="cap-label">北向资金（陆股通）</span>' +
        '<span class="cap-val">' + (isHK ? '—' : '未接入（离线原型）') + '</span></div>' +
      '<div class="cap-sub-label">真实北向/主力资金为离线原型未接入的实时数据</div>',
      { empty: false });
  }

  const i = cf.main_net.length - 1;
  const lastMain = cf.main_net[i];                 // 最新主力净流入（元）
  const last5 = cf.main_net.slice(-5);             // 近5日主力净流入（元）
  const lastDate = cf.dates[i];
  const cur = s.currency || '¥';
  const up = lastMain >= 0;

  // 单日超/大/中/小净流入（元）→ 占 |合计| 比例（资金流占比条）
  const ss = [cf.super[i], cf.big[i], cf.mid[i], cf.small[i]];
  const totAbs = ss.reduce(function (a, b) { return a + Math.abs(b || 0); }, 0) || 1;
  const pct = ss.map(function (v) { return Math.abs(v || 0) / totAbs * 100; });

  // 近5日主力净流入迷你柱状（红涨绿跌）
  const maxAbs = Math.max(1, Math.max.apply(null, last5.map(function (v) { return Math.abs(v || 0); })));
  let bars = '';
  last5.forEach(function (v) {
    const h = Math.round(Math.abs(v || 0) / maxAbs * 100);
    const cls = (v || 0) >= 0 ? 'up' : 'down';
    bars += '<div class="cap5-bar ' + cls + '" style="height:' + h + '%"></div>';
  });

  return renderPlaceholderCard('买卖资金分析',
    '<div class="cap-row"><span class="cap-label">主力资金净流入（' + (lastDate || '') + '）</span>' +
      '<span class="cap-val ' + (up ? 'up' : 'down') + '">' + fmtMoney(lastMain, cur) + '</span></div>' +
    '<div class="cap-sub"><div class="cap-sub-label">近5日主力净流入</div>' +
      '<div class="cap5-bars">' + bars + '</div></div>' +
    '<div class="cap-row"><span class="cap-label">北向资金（陆股通）</span>' +
      '<span class="cap-val">' + (isHK ? '—' : '待接入数据源') + '</span></div>' +
    '<div class="cap-sub"><div class="cap-sub-label">资金流向占比（超大 / 大 / 中 / 小单）</div>' +
      renderPercentBar('超大单', pct[0], '#e74c3c') +
      renderPercentBar('大单', pct[1], '#f0932b') +
      renderPercentBar('中单', pct[2], 'var(--gold)') +
      renderPercentBar('小单', pct[3], '#27ae60') + '</div>' +
    '<div class="cap-row"><span class="cap-label">量价关系</span>' +
      '<span class="cap-val"><span class="price-vol-tag">数据已接入</span></span></div>',
    { empty: false });
}

// 金额格式化（元 → 亿/万，前端展示用）

function renderVolumeBars(vol) {
  if (!Array.isArray(vol) || vol.length < 2) return '';
  const W = 680, H = 120, PAD_B = 16;
  let maxV = 0;
  vol.forEach(function (v) { const x = v.vol || 0; if (x > maxV) maxV = x; });
  if (maxV <= 0) return '';
  const n = vol.length;
  const bw = W / n;
  let bars = '';
  vol.forEach(function (v, idx) {
    const x = v.vol || 0;
    const h = Math.max(1, Math.round(x / maxV * (H - PAD_B)));
    const y = H - h;
    const fill = (idx === n - 1) ? 'vol-bar-last' : 'vol-bar-muted';
    const volTxt = (x >= 1e4) ? (x / 1e4).toFixed(1) + '万手' : Math.round(x) + '手';
    bars += '<rect x="' + (idx * bw + bw * 0.1).toFixed(1) + '" y="' + y.toFixed(1) +
      '" width="' + (bw * 0.8).toFixed(1) + '" height="' + h.toFixed(1) + '" class="' + fill +
      '" data-tip="' + tipAttr((v.date || '') + ' 成交量 ' + volTxt) + '"/>';
  });
  return '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" preserveAspectRatio="none" class="tech-vol-svg">' + bars + '</svg>';
}

// ============================================================================
// v1 基本面面板（真实估值 + 六关财报质量 + 六关联动 + 分红 + 行业/政策占位）
// ============================================================================

// 基本面面板 · 按「宁德时代(300750)基本面分析报告」7 段结构重组：
// ① 公司概况与估值 ② 近四季营收/净利/毛利率 ③ 关键财务指标
// ④ 行情与主力资金 ⑤ 同业对比与行业赛道 ⑥ 投资亮点与风险 ⑦ 综合评价
// 能填真实数据的做实，缺数据的（段②季报 / 段④主力资金）回落结构化「待接入」骨架，绝不编造。

registerDetailTab('tech', '技术面', renderTechPanel);
