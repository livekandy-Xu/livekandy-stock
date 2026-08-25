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

// ============= 动量因子常量（活性分档 / 权重） =============
// 活性分档区间：综合活性分 0-100 映射到 高/中/低（与 §7 共享约定一致）。
const ACTIVITY_TIERS = { 高: [66, 100], 中: [33, 65], 低: [0, 32] };
// 子指标权重（四项合计=1）：波动率35% / 振幅25% / 近60日动量25% / 量比15%。
const ACTIVITY_WEIGHTS = { volatility: 0.35, amplitude: 0.25, momentum60: 0.25, volRatio: 0.15 };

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
  let macdDir = 'neutral', macdNote = 'MACD 未出现交叉';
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
    return renderPlaceholderCard('技术方向判断 <span class="src-tag src-tag-local">本地计算</span>', '<div class="placeholder-empty">暂无足够历史K线，无法生成技术方向信号</div>', { empty: false });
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

  return renderPlaceholderCard('技术方向判断 <span class="src-tag src-tag-local">本地计算</span>',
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

// ============= 动量因子：纯前端本地计算（输入 s.price_history） =============
// 不新增任何外部抓取；数据不足时逐项降级为 null，绝不崩溃。
// 输出 MomentumResult：{ ready, reasons, volatility, amplitude, momentum20, momentum60, volRatio, activity, activityScore }

// 简单工具：均值 / 四舍五入2位 / 夹取[0,1]
function mean(arr) {
  if (!arr || !arr.length) return 0;
  var s = 0;
  for (var i = 0; i < arr.length; i++) s += (arr[i] || 0);
  return s / arr.length;
}
function round2(x) { return Math.round((x || 0) * 100) / 100; }
function clamp01(x) { return Math.max(0, Math.min(1, x)); }

// 近 N 日区间收益率(%)：实际窗口 w=min(N, len-1)；窗口<5 → 降级为 null
function calcMomentumN(closes, N) {
  var len = closes.length;
  var w = Math.min(N, len - 1);
  if (w < 5) return null;
  var base = closes[len - 1 - w];
  var last = closes[len - 1];
  if (!base || base === 0) return null;
  return round2((last / base - 1) * 100);
}

// 综合活性分：各子指标按权重加权；某项 null 时按权重剔除后重新归一化。
// 归一化映射（经验上限）：波动率 0~60% → 0~100；振幅 0~8% → 0~100；
// 动量 ±50% → 0~100；量比 0.5~2.0 → 0~100。
function calcActivityScore(parts, weights) {
  function normVol(v) { return clamp01(v / 60) * 100; }
  function normAmp(v) { return clamp01(v / 8) * 100; }
  function normMom(v) { return clamp01((v + 50) / 100) * 100; }
  function normVolR(v) { return clamp01((v - 0.5) / 1.5) * 100; }
  var items = [
    { val: parts.volatility, w: weights.volatility, norm: normVol },
    { val: parts.amplitude, w: weights.amplitude, norm: normAmp },
    { val: parts.momentum60, w: weights.momentum60, norm: normMom },
    { val: parts.volRatio, w: weights.volRatio, norm: normVolR }
  ];
  var wSum = 0, acc = 0, present = 0;
  for (var i = 0; i < items.length; i++) {
    var it = items[i];
    if (it.val == null || isNaN(it.val)) continue; // 降级项按权重剔除
    acc += it.norm(it.val) * it.w;
    wSum += it.w;
    present++;
  }
  if (wSum <= 0) return { score: null, tier: null, present: present };
  var score = Math.round(acc / wSum);
  score = Math.max(0, Math.min(100, score));
  var tier = null;
  for (var t in ACTIVITY_TIERS) {
    if (!Object.prototype.hasOwnProperty.call(ACTIVITY_TIERS, t)) continue;
    var rng = ACTIVITY_TIERS[t];
    if (score >= rng[0] && score <= rng[1]) { tier = t; break; }
  }
  if (tier == null) tier = score < 33 ? '低' : (score < 66 ? '中' : '高'); // 边界兜底
  return { score: score, tier: tier, present: present };
}

// 主入口：动量因子计算
function computeMomentum(ph, opts) {
  opts = opts || {};
  var n20 = opts.n20 || 20;
  var n60 = opts.n60 || 60;
  var weights = opts.weights || ACTIVITY_WEIGHTS;
  var res = {
    ready: false, reasons: [],
    volatility: null, amplitude: null, momentum20: null, momentum60: null,
    volRatio: null, activity: null, activityScore: null
  };
  // 输入校验：收盘价序列
  if (!ph || !Array.isArray(ph.closes) || ph.closes.length < 2) {
    res.reasons.push('收盘价样本不足（<2 日），无法计算动量');
    return res;
  }
  var closes = [];
  for (var i = 0; i < ph.closes.length; i++) {
    var v = ph.closes[i];
    if (typeof v === 'number' && !isNaN(v)) closes.push(v);
  }
  var N = closes.length;
  if (N < 2) { res.reasons.push('有效收盘价不足（<2 日）'); return res; }
  res.ready = true;

  // 日收益序列（用于年化波动率）
  var pct = [];
  for (var k = 1; k < N; k++) {
    var prev = closes[k - 1];
    if (prev && prev !== 0) pct.push((closes[k] - prev) / prev);
  }
  if (pct.length >= 2) {
    var mv = mean(pct);
    var varv = 0;
    for (var p = 0; p < pct.length; p++) varv += (pct[p] - mv) * (pct[p] - mv);
    var stdv = Math.sqrt(varv / pct.length);
    res.volatility = round2(stdv * Math.sqrt(252) * 100); // 年化波动率(%)
    if (N < 20) res.reasons.push('样本不足 20 日，波动率按实际 ' + N + ' 日样本计算');
  } else {
    res.reasons.push('日收益样本不足，波动率降级');
  }

  // 平均振幅(%)：mean((high-low)/prev_close*100)
  if (Array.isArray(ph.highs) && Array.isArray(ph.lows) &&
      ph.highs.length >= N && ph.lows.length >= N) {
    var ampSum = 0, ampCnt = 0;
    for (var j = 1; j < N; j++) {
      var pc = closes[j - 1];
      if (!pc || pc === 0) continue;
      var h = ph.highs[j], l = ph.lows[j];
      if (typeof h !== 'number' || typeof l !== 'number' || isNaN(h) || isNaN(l)) continue;
      ampSum += (h - l) / pc * 100;
      ampCnt++;
    }
    if (ampCnt > 0) res.amplitude = round2(ampSum / ampCnt);
    else res.reasons.push('高低价样本缺失，振幅降级');
  } else {
    res.reasons.push('缺高低价序列，振幅降级');
  }

  // 动量 N 日
  res.momentum20 = calcMomentumN(closes, n20);
  res.momentum60 = calcMomentumN(closes, n60);

  // 量比：mean(vols[近5]) / mean(vols[前5])；需 vols 且样本>=10
  if (Array.isArray(ph.vols) && ph.vols.length >= N && N >= 10) {
    var vols = [];
    for (var vi = 0; vi < N; vi++) {
      var vv = ph.vols[vi];
      if (typeof vv === 'number' && !isNaN(vv) && vv > 0) vols.push(vv);
    }
    if (vols.length >= 10) {
      var recent5 = vols.slice(-5), prev5 = vols.slice(-10, -5);
      var mr = mean(recent5), mp = mean(prev5);
      if (mp > 0) res.volRatio = round2(mr / mp);
      else res.reasons.push('前期成交量均值为0，量比降级');
    } else {
      res.reasons.push('成交量有效样本不足，量比降级');
    }
  } else {
    res.reasons.push('未接入成交量（price_history.vols 缺失）→ 量比降级「—」');
  }

  // 活性综合分 + 分档
  var comp = calcActivityScore({
    volatility: res.volatility, amplitude: res.amplitude,
    momentum60: res.momentum60, volRatio: res.volRatio
  }, weights);
  res.activityScore = comp.score;
  res.activity = comp.tier;
  return res;
}

// 动量因子卡片：4 指标数值 + 色阶条 + 活性分档 + 来源标注
function renderMomentumCard(s) {
  var ph = s && s.price_history;
  var m = computeMomentum(ph);

  function fmtPct(v) {
    if (v == null || isNaN(v)) return '—';
    return (v >= 0 ? '+' : '') + v.toFixed(2) + '%';
  }
  function fmtNum2(v) {
    if (v == null || isNaN(v)) return '—';
    return v.toFixed(2);
  }
  // 强度色阶条（0-100 → 红/金/绿，复用全局红涨绿跌约定）
  function strengthBar(raw, normFn) {
    if (raw == null || isNaN(raw)) {
      return '<div class="mom-bar"><span class="mom-bar-fill" style="width:0%"></span></div>';
    }
    var pct = Math.max(2, Math.min(100, normFn(raw)));
    var color = pct >= 66 ? 'var(--up,#C0392B)' : pct >= 33 ? 'var(--gold,#E1A100)' : 'var(--down,#1E8E5A)';
    return '<div class="mom-bar"><span class="mom-bar-fill" style="width:' + pct.toFixed(1) + '%;background:' + color + '"></span></div>';
  }

  var actRaw = m.activityScore;
  var actPct = (actRaw == null) ? 0 : Math.max(2, Math.min(100, actRaw));
  var actColor = m.activity == null ? '#999' :
    (m.activity === '高' ? 'var(--up,#C0392B)' : m.activity === '中' ? 'var(--gold,#E1A100)' : 'var(--down,#1E8E5A)');

  var rows =
    '<div class="mom-row"><span class="mom-name">日收益波动率<small>年化</small></span>' +
      '<span class="mom-val">' + fmtPct(m.volatility) + '</span>' +
      strengthBar(m.volatility, function (v) { return clamp01(v / 60) * 100; }) +
      '<span class="mom-w">权重35%</span></div>' +
    '<div class="mom-row"><span class="mom-name">平均振幅<small>%</small></span>' +
      '<span class="mom-val">' + fmtPct(m.amplitude) + '</span>' +
      strengthBar(m.amplitude, function (v) { return clamp01(v / 8) * 100; }) +
      '<span class="mom-w">权重25%</span></div>' +
    '<div class="mom-row"><span class="mom-name">近20日动量</span>' +
      '<span class="mom-val">' + fmtPct(m.momentum20) + '</span>' +
      strengthBar(m.momentum20, function (v) { return clamp01((v + 50) / 100) * 100; }) +
      '<span class="mom-w">—</span></div>' +
    '<div class="mom-row"><span class="mom-name">近60日动量</span>' +
      '<span class="mom-val">' + fmtPct(m.momentum60) + '</span>' +
      strengthBar(m.momentum60, function (v) { return clamp01((v + 50) / 100) * 100; }) +
      '<span class="mom-w">权重25%</span></div>' +
    '<div class="mom-row"><span class="mom-name">量比<small>volRatio</small></span>' +
      '<span class="mom-val">' + fmtNum2(m.volRatio) + '</span>' +
      strengthBar(m.volRatio, function (v) { return clamp01((v - 0.5) / 1.5) * 100; }) +
      '<span class="mom-w">权重15%</span></div>';

  var reasonHTML = (m.reasons && m.reasons.length)
    ? '<div class="cap-sub-label">计算说明</div><div class="mom-reasons">' +
      m.reasons.map(function (r) { return '<span class="price-vol-tag">' + r + '</span>'; }).join(' ') + '</div>'
    : '';

  var scoreText = (actRaw == null) ? '—' : (actRaw + ' / 100');

  return '<div class="panel-card" id="momentumCard">' +
    '<div class="panel-card-title">动量因子 · 股票活性 <span class="src-tag src-tag-local">本地计算</span></div>' +
    '<div class="mom-activity">' +
      '<span class="mom-act-label">活性分档</span>' +
      '<span class="mom-act-tier" style="color:' + actColor + '">' + (m.activity || '—') + '</span>' +
      '<span class="mom-act-score">综合活性分 ' + scoreText + '</span>' +
      '<span class="mom-act-bar"><span class="mom-act-fill" style="width:' + actPct + '%;background:' + actColor + '"></span></span>' +
    '</div>' +
    '<div class="mom-list">' + rows + '</div>' +
    reasonHTML +
    '<div class="src-note">数据来源：<b>前端本地计算（基于 price_history）</b> · 波动率/振幅/动量/量比纯前端推导，无外部抓取；量比待后端补抓成交量后生效。</div>' +
    '</div>';
  }

// ============= 融资融券卡（T4） =============
// 单条 KPI：标签 + 数值（数值右对齐、可断行）
// data-tip 转义：优先复用 panels.js 的全局 tipAttr（与其它图表口径一致）；
// panels_tech.js 被 QA vm 沙箱单独加载（未带 panels.js）时退化为等价的本地转义，避免 ReferenceError。
function marginTipAttr(s) {
  if (typeof tipAttr === 'function') return tipAttr(s);
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// KPI 格：带 data-tip，悬浮由全局 tooltips.js 显示「标签 + 数值」（长标签/被截断时可看全）。
function marginKV(label, val) {
  var v = (val == null ? '—' : val);
  return '<div class="margin-kpi" data-tip="' + marginTipAttr(String(label) + ' ' + String(v)) + '">' +
    '<span class="margin-kpi-label">' + label + '</span>' +
    '<span class="margin-kpi-val">' + v + '</span>' +
    '</div>';
}

// 金额格式化：元 → 亿/万（融资余额/融券余额等单位为元）
function marginMoney(v) {
  if (v == null || isNaN(v)) return '—';
  var abs = Math.abs(v);
  if (abs >= 1e8) return (v / 1e8).toFixed(2) + ' 亿';
  if (abs >= 1e4) return (v / 1e4).toFixed(2) + ' 万';
  return v.toFixed(2);
}

// 交易所标签：沪/深（融资融券接口分流依据）
function marginExchangeTag(symbol) {
  if (!symbol) return 'A';
  if (symbol.endsWith('.SH')) return '沪';
  if (symbol.endsWith('.SZ')) return '深';
  return 'A';
}

// 通用折线 path 生成器（vals 已为数值数组）
function _marginLine(vals, W, H, pT, pB, pL, pR) {
  var n = vals.length;
  if (n === 0) return '';
  var max = Math.max.apply(null, vals);
  var min = Math.min.apply(null, vals);
  var rng = (max - min) || 1;
  return vals.map(function (v, i) {
    var x = pL + (W - pL - pR) * (n === 1 ? 0.5 : i / (n - 1));
    var y = H - pB - (H - pT - pB) * ((v - min) / rng);
    return (i === 0 ? 'M' : 'L') + x.toFixed(1) + ' ' + y.toFixed(1);
  }).join(' ');
}

// 主图：融资余额占流通市值比例(rz_ratio) 3 年折线；
// 若全部缺失（缺流通市值）→ 降级显示融资余额(rzye) 走势，并标注「比例暂不可用」。
// 阈值模式（仅 useRatio 可用时启用）：Y 轴改为【固定域】，叠加 5/10/15/20/25% 安全竖轴
// （阈值带 + 水平阈值虚线 + 右侧标签 + 左轴刻度 + 顶部当前状态徽标）。
// 固定域是阈值线有意义的必要前提——自适应 min-max 会让阈值线失去参照。
function renderMarginRatioMainChart(series, hasCap) {
  if (!series || series.length < 2) return '';
  var W = 560, H = 168, pT = 14, pB = 22, pR = 10;
  var useRatio = !!(hasCap && series.some(function (p) { return p.rz_ratio != null; }));
  var key = useRatio ? 'rz_ratio' : 'rzye';
  var unit = useRatio ? '%' : '元';
  var n = series.length;
  var vals = series.map(function (p) { var v = p[key]; return (v == null ? 0 : v); });

  // 阈值模式：固定 Y 域（yMin=0, yMax=max(26, dataMax*1.15)）；否则沿用原 min-max 自适应域。
  var thresholdMode = useRatio;
  var pL = thresholdMode ? 34 : 10;
  var yMin = 0;
  var dataMax = Math.max.apply(null, vals);
  var yMax = thresholdMode ? Math.max(26, dataMax * 1.15) : 0;
  var vMin = thresholdMode ? 0 : Math.min.apply(null, vals);
  var vRng = thresholdMode ? (yMax - yMin) : ((Math.max.apply(null, vals) - vMin) || 1);
  // 折线 / 命中圆共用同一套 Y 域公式，避免命中圆与折线错位（v5x2 回归保护）。
  // 折线 / 命中圆 / 区域带 / 阈值线 全部共用同一 yOf。
  // 关键：必须减 vMin 而非写死的 yMin(=0)。阈值模式下 vMin=0 与 yMin 等价；
  // 降级模式（hasCap=false，画 rzye）vMin=min，减 0 会把整条折线/命中圆顶出画布上方（v5x2 回归 bug）。
  function yOf(v) { return H - pB - (H - pT - pB) * ((v - vMin) / vRng); }
  function xOf(i) { return pL + (W - pL - pR) * (n === 1 ? 0.5 : i / (n - 1)); }

  // 折线 + 面积（共用固定/自适应 Y 域）
  var line = vals.map(function (v, i) {
    return (i === 0 ? 'M' : 'L') + xOf(i).toFixed(1) + ' ' + yOf(v).toFixed(1);
  }).join(' ');
  // 面积基线：阈值模式 vMin=0 → yOf(0)=H-pB（底部，ratio 从 0 起）；
  // 降级模式 vMin=min → yOf(vMin)=H-pB（数据底部），避免面积延伸出画布下方。两模式均落在画布底边，行为一致。
  var baseY = yOf(vMin).toFixed(1);
  var area = line + ' L' + (W - pR).toFixed(1) + ' ' + baseY + ' L' + pL.toFixed(1) + ' ' + baseY + ' Z';

  // 逐点透明命中圆：承载 data-tip，由全局 tooltips.js（事件委托）统一接管悬浮显示。
  // 坐标映射必须与折线完全一致（cy 用同一 yOf），否则命中圆会与折线错位。
  var tipLabel = useRatio ? '融资余额/流通市值' : '融资余额';
  var hits = series.map(function (p, i) {
    var cx = xOf(i);
    var cy = yOf(vals[i]);
    var raw = p[key];
    var valTxt = (raw == null || isNaN(raw)) ? '—'
      : (useRatio ? (Number(raw).toFixed(2) + '%') : marginMoney(raw));
    return '<circle cx="' + cx.toFixed(1) + '" cy="' + cy.toFixed(1) + '" r="9" fill="transparent" data-tip="' +
      marginTipAttr((p.date || '') + ' ' + tipLabel + ' ' + valTxt) + '"/>';
  }).join('');

  // 全高命中列（悬停读数）：按横轴月份显示该月全部数据（融资余额 + 占流通市值比例）
  var colW = (W - pL - pR) / (n === 1 ? 1 : (n - 1));
  var colHits = series.map(function (p, i) {
    var cx = xOf(i);
    var rx = Math.max(pL, Math.min(cx - colW / 2, W - pR - colW));
    var lines = [p.date || ''];
    lines.push('融资余额：' + ((p.rzye == null || isNaN(p.rzye)) ? '—' : marginMoney(p.rzye)));
    if (p.rz_ratio != null && !isNaN(p.rz_ratio)) {
      lines.push('占流通市值：' + Number(p.rz_ratio).toFixed(2) + '%');
    }
    return '<rect x="' + rx.toFixed(1) + '" y="' + pT + '" width="' + colW.toFixed(1)
      + '" height="' + (H - pT - pB) + '" fill="transparent" class="svg-colhit" data-tip="'
      + marginTipAttr(lines.join('\n')) + '"/>';
  }).join('');

  // 阈值带 + 阈值线 + 左轴刻度（仅阈值模式，固定域才有意义）
  var thrBand = '', thrLine = '', axisTick = '';
  if (thresholdMode) {
    var bands = [
      { lo: 0,  hi: 5,  fill: 'rgba(31,142,90,0.10)' },
      { lo: 5,  hi: 10, fill: 'rgba(243,156,18,0.10)' },
      { lo: 10, hi: 15, fill: 'rgba(192,57,43,0.10)' },
      { lo: 15, hi: 20, fill: 'rgba(142,30,30,0.12)' },
      { lo: 20, hi: yMax, fill: 'rgba(142,68,173,0.12)' }
    ];
    bands.forEach(function (b) {
      var yT = yOf(Math.min(b.hi, yMax)), yB = yOf(b.lo);
      thrBand += '<rect x="' + pL + '" y="' + yT.toFixed(1) + '" width="' + (W - pL - pR) +
        '" height="' + (yB - yT).toFixed(1) + '" fill="' + b.fill + '"/>';
    });
    var thresholds = [
      { v: 5,  label: '5% 安全线',    color: '#1E8E5A' },
      { v: 10, label: '10% 警戒线',   color: '#F39C12' },
      { v: 15, label: '15% 死亡红线', color: '#C0392B' },
      { v: 20, label: '20% 随时爆',   color: '#7E1E1E' },
      { v: 25, label: '25% 监管干预', color: '#8E44AD' }
    ];
    thresholds.forEach(function (t) {
      if (t.v > yMax) return;
      var y = yOf(t.v).toFixed(1);
      thrLine += '<line x1="' + pL + '" y1="' + y + '" x2="' + (W - pR) + '" y2="' + y +
        '" stroke="' + t.color + '" stroke-width="1" stroke-dasharray="5 4" opacity="0.85"/>';
      thrLine += '<text x="' + (W - pR - 3) + '" y="' + (yOf(t.v) - 3).toFixed(1) +
        '" text-anchor="end" class="mm-thr-label" fill="' + t.color + '">' + t.label + '</text>';
    });
    [0, 5, 10, 15, 20, 25].forEach(function (t) {
      if (t > yMax) return;
      var y = yOf(t).toFixed(1);
      axisTick += '<text x="' + (pL - 5) + '" y="' + (parseFloat(y) + 3).toFixed(1) +
        '" text-anchor="end" class="mm-axis-label">' + t + '</text>';
    });
  }

  // 顶部当前状态徽标（仅阈值模式）：当前值 + 所处区间，颜色跟随区间
  var statusBadge = '';
  if (thresholdMode) {
    var curV = null;
    for (var k = n - 1; k >= 0; k--) { if (series[k].rz_ratio != null) { curV = series[k].rz_ratio; break; } }
    function mmZoneOf(v) {
      if (v == null) return { label: '—', cls: 'mm-safe' };
      if (v < 5) return { label: '安全', cls: 'mm-safe' };
      if (v < 10) return { label: '警戒', cls: 'mm-warn' };
      if (v < 15) return { label: '危险', cls: 'mm-danger' };
      if (v < 20) return { label: '随时爆', cls: 'mm-deep' };
      return { label: '监管干预', cls: 'mm-extreme' };
    }
    var z = mmZoneOf(curV);
    statusBadge = '<div class="margin-main-status">当前 ' + (curV != null ? curV.toFixed(2) : '—') +
      '% · <span class="' + z.cls + '">' + z.label + '</span></div>';
  }

  // 首/中/尾日期标签
  var first = series[0].date || '', mid = series[Math.floor(n / 2)].date || '', last = series[n - 1].date || '';
  var note = useRatio ? '' :
    '<div class="margin-main-note">⚠️ 比例暂不可用（缺流通市值），主图改显融资余额走势</div>';
  return '<div class="margin-main-chart">' +
    '<div class="margin-main-cap">' + (useRatio ? '融资余额占流通市值比例' : '融资余额走势') +
    ' <span class="margin-main-unit">(' + unit + ')</span></div>' +
    statusBadge +
    '<svg viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" class="margin-main-svg">' +
    thrBand +
    '<path d="' + area + '" fill="rgba(192,57,43,.10)" stroke="none"/>' +
    '<path d="' + line + '" fill="none" stroke="var(--up,#C0392B)" stroke-width="1.8"/>' +
    thrLine + axisTick +
    hits + colHits +
    '</svg>' +
    '<div class="margin-main-axis"><span>' + first + '</span><span>' + mid + '</span><span>' + last + '</span></div>' +
    note + '</div>';
}

// 迷你多线图：近 12 月，defs=[{key,color,label}]
function renderMarginMiniMulti(series, defs, title) {
  if (!series || !series.length || !defs || !defs.length) return '';
  var tail = series.slice(-12);
  if (!tail.length) return '';
  var W = 270, H = 72, pT = 6, pB = 12, pL = 4, pR = 4;
  var all = [];
  defs.forEach(function (d) {
    tail.forEach(function (p) { var v = p[d.key]; if (v != null) all.push(v); });
  });
  if (!all.length) return '';
  var max = Math.max.apply(null, all), min = Math.min.apply(null, all), rng = (max - min) || 1;
  function pathOf(key) {
    var vals = tail.map(function (p) { var v = p[key]; return (v == null ? min : v); });
    return _marginLine(vals, W, H, pT, pB, pL, pR);
  }
  var paths = defs.map(function (d) {
    return '<path d="' + pathOf(d.key) + '" fill="none" stroke="' + d.color + '" stroke-width="1.4"/>';
  }).join('');
  // 逐点透明命中圆（每条线 × 每个数据点）：坐标映射同 pathOf / _marginLine。
  // 迷你图仅 72px 高且叠 2~3 条线，命中半径收敛到 6 以降低相邻线互相遮挡。
  var nT = tail.length;
  var hits = defs.map(function (d) {
    return tail.map(function (p, i) {
      var raw = p[d.key];
      if (raw == null || isNaN(raw)) return ''; // 缺值点不给 tooltip（折线按 min 兜底绘制，不代表真实数据）
      var cx = pL + (W - pL - pR) * (nT === 1 ? 0.5 : i / (nT - 1));
      var cy = H - pB - (H - pT - pB) * ((raw - min) / rng);
      return '<circle cx="' + cx.toFixed(1) + '" cy="' + cy.toFixed(1) + '" r="6" fill="transparent" data-tip="' +
        marginTipAttr((p.date || '') + ' ' + d.label + ' ' + marginMoney(raw)) + '"/>';
    }).join('');
  }).join('');
  // 全高命中列（悬停读数）：按横轴月份显示该月全部系列数据（各 defs 一行，缺值标「—」不编造）
  var colW = (W - pL - pR) / (nT === 1 ? 1 : (nT - 1));
  var colHits = tail.map(function (p, i) {
    var cx = pL + (W - pL - pR) * (nT === 1 ? 0.5 : i / (nT - 1));
    var rx = Math.max(pL, Math.min(cx - colW / 2, W - pR - colW));
    var lines = [p.date || ''];
    defs.forEach(function (d) {
      var v = p[d.key];
      lines.push(d.label + '：' + ((v == null || isNaN(v)) ? '—' : marginMoney(v)));
    });
    return '<rect x="' + rx.toFixed(1) + '" y="' + pT + '" width="' + colW.toFixed(1)
      + '" height="' + (H - pT - pB) + '" fill="transparent" class="svg-colhit" data-tip="'
      + marginTipAttr(lines.join('\n')) + '"/>';
  }).join('');
  var legend = defs.map(function (d) {
    return '<span style="color:' + d.color + '">■ ' + d.label + '</span>';
  }).join(' ');
  return '<div class="margin-mini"><div class="margin-mini-cap">' + title + '</div>' +
    '<svg viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" class="margin-mini-svg">' + paths + hits + colHits + '</svg>' +
    '<div class="margin-mini-legend">' + legend + '</div></div>';
}

// 融资融券卡（T3 升级）：读取 MARGIN_DATA.bySymbol[symbol]；无数据/源不可达时优雅降级（绝不伪造）。
// 主图：rz_ratio（融资余额占流通市值比例）3 年折线；mini 图：融资买入/偿还、融券余量/卖出/偿还。
// rz_ratio 全缺失时降级显示融资余额走势并标注「比例暂不可用」。
// 标题的「笔记徽标」由 noteDecorateDetailTab('tech') 经 NOTE_CARD_ID_MAP[marginBox] 注入，
// 「📖 说明」由 decorateSectionExplainDetailTab('tech') 以默认模块 'tech' 注入。
function renderMarginCard(s) {
  if (!s || !s.symbol) {
    return '<div class="panel-card margin-card" id="marginBox">' +
      '<div class="panel-card-title">💰 融资融券</div>' +
      '<div class="src-note">暂无数据</div></div>';
  }
  var entry = null;
  if (typeof MARGIN_DATA !== 'undefined' && MARGIN_DATA.bySymbol && MARGIN_DATA.bySymbol[s.symbol]) {
    entry = MARGIN_DATA.bySymbol[s.symbol];
  }
  var title = '💰 融资融券 <span class="src-tag">' + marginExchangeTag(s.symbol) + ' · akshare·月度采样</span>';
  if (!entry) {
    return '<div class="panel-card margin-card" id="marginBox">' +
      '<div class="panel-card-title">' + title + '</div>' +
      '<div class="src-note">暂无融资融券数据（外部数据源暂不可达，刷新页面试试；运行 ' +
      '<code>python fetch_margin.py ' + s.symbol + '</code> 可主动抓取）。</div></div>';
  }
  var series = entry.series || [];
  var lv = entry.latest || {};
  var hasCap = series.some(function (p) { return p.rz_ratio != null; });
  function pct(v) {
    if (v == null || isNaN(v)) return '—';
    return (v >= 0 ? '+' : '') + v.toFixed(2) + '%';
  }
  var kpis =
    marginKV('融资余额', marginMoney(lv.rzye)) +
    marginKV('融券余额', marginMoney(lv.rqye)) +
    marginKV('融资买入', marginMoney(lv.rzmre)) +
    marginKV('融资偿还', marginMoney(lv.rzche)) +
    marginKV('融券余量', marginMoney(lv.rqyl)) +
    marginKV('融资余额/流通市值', hasCap ? pct(lv.rz_ratio) : '比例暂不可用');
  var mainChart = renderMarginRatioMainChart(series, hasCap);
  var miniA = renderMarginMiniMulti(series, [
    { key: 'rzmre', color: 'var(--up,#C0392B)', label: '融资买入' },
    { key: 'rzche', color: 'var(--down,#1E8E5A)', label: '融资偿还' }
  ], '融资买入 / 偿还（近12月）');
  var miniB = renderMarginMiniMulti(series, [
    { key: 'rqyl', color: '#8E44AD', label: '融券余量' },
    { key: 'rqmcl', color: '#2980B9', label: '融券卖出' },
    { key: 'rqchl', color: '#E67E22', label: '融券偿还' }
  ], '融券余量 / 卖出 / 偿还（近12月）');
  var dateStr = lv.date || entry.fetchedAt || '';
  var sampleCount = series.length;
  return '<div class="panel-card margin-card" id="marginBox">' +
    '<div class="panel-card-title">' + title + '</div>' +
    '<div class="margin-kpis">' + kpis + '</div>' +
    mainChart +
    '<div class="margin-mini-row">' + miniA + miniB + '</div>' +
    '<div class="src-note">数据来源：<b>akshare 个股融资融券明细（' + sampleCount + ' 个月末采样）</b> · 截至 ' + dateStr +
    ' · 比例 = 融资余额 ÷ 流通市值（流通市值缺口时显示「比例暂不可用」）。</div>' +
    '<div class="mod-refresh-row"><button class="mod-refresh-btn" onclick="refreshModule(\'margin\', \'' + s.symbol + '\', \'' + opEsc((s && s.name) || '') + '\', this)">🔄 刷新数据</button>' +
    '<span class="mod-refresh-hint">后端 /api/fetch_margin（akshare 融资融券实时重抓）</span></div>' +
    '</div>';
}

function renderTechPanel(s) {
  var el = document.getElementById('tab-tech');
  if (!el) return;
  var t = computeTechScore(s);
  var gaugeHTML = renderAssessmentGauge(t.score, t.label, t.detail, '技术面评估');
  // 技术面研究融合模块盒子（归位自买卖测算）+ 股东结构 + 两张价格对比组合图（真实数据驱动）
  var techTail =
    '<div id="kpiStripBox" class="section-box" style="margin-bottom:12px"></div>' +
    '<div id="monthlyMiniBox" class="section-box" style="margin-bottom:12px"></div>' +
    '<div id="techPeBox" class="section-box" style="margin-bottom:12px"></div>' +
    '<div id="holderStructBox" class="section-box" style="margin-bottom:12px"></div>' +
    '<div id="techPriceFund">' + renderTechPriceFundChart(s) + '</div>' +
    '<div id="techPriceInd">' + renderTechPriceIndustryChart(s) + '</div>' +
    '<div id="techGrowth">' + renderIndustryGrowthCard(s) + '</div>' +
    '<div id="techCpi">' + ((typeof renderCPICard === 'function') ? renderCPICard(s) : '') + '</div>';
  // 技术面主体：温度计 + 动量因子卡（替换原 K 线） + 买卖资金卡 + 技术方向卡。
  // K 线（TK.render / renderTechKline）已按计划移除，动量因子为纯前端本地计算。
  var momentumHTML = renderMomentumCard(s);
  var capitalHTML = renderCapitalCard(s);
  var signalsHTML = renderTechSignals(s);
  // 「行情与 52 周区间」卡：自基本面迁入技术面（价格/动量之后，融资融券之前）。
  // 卡片实现仍保留在 panels_fund.js 的 renderFundRangeCard —— 该文件虽在本文件之后加载，
  // 但两者均为全局函数，renderTechPanel 只在用户切到技术面时才执行，届时已就绪；
  // 仍做 typeof 兜底，保证 QA 沙箱单独加载 panels_tech.js 时不抛错。
  var rangeHTML = (typeof renderFundRangeCard === 'function')
    ? '<div id="techRange">' + renderFundRangeCard(s, s.currency || '¥') + '</div>'
    : '';
  el.innerHTML =
    renderSectionNav('techNav', TECH_NAV_ITEMS) +
    '<div class="section-title">技术面</div>' +
    // 评估层
    '<div class="detail-group">' +
      '<div class="detail-group-h">评估 <span class="gh-sub">总体技术评估</span></div>' +
      '<div id="techGauge">' + gaugeHTML + '</div>' +
      '<div id="kpiStripBox" class="section-box" style="margin-bottom:12px"></div>' +
    '</div>' +
    // 价格层
    '<div class="detail-group">' +
      '<div class="detail-group-h">价格层 <span class="gh-sub">52周区间 · 月线 · 5年PE</span></div>' +
      rangeHTML +
      '<div id="monthlyMiniBox" class="section-box" style="margin-bottom:12px"></div>' +
      '<div id="techPeBox" class="section-box" style="margin-bottom:12px"></div>' +
    '</div>' +
    // 指标层
    '<div class="detail-group">' +
      '<div class="detail-group-h">指标层 <span class="gh-sub">动量 · 技术方向信号</span></div>' +
      '<div id="momentumCard">' + momentumHTML + '</div>' +
      '<div id="techSignals">' + signalsHTML + '</div>' +
    '</div>' +
    // 资金层
    '<div class="detail-group">' +
      '<div class="detail-group-h">资金层 <span class="gh-sub">融资融券 · 买卖资金 · 股东结构</span></div>' +
      '<div id="marginBox">' + renderMarginCard(s) + '</div>' +
      '<div id="techCapital">' + capitalHTML + '</div>' +
      '<div id="holderStructBox" class="section-box" style="margin-bottom:12px"></div>' +
      '<div class="mod-refresh-row">' +
        '<button class="mod-refresh-btn" onclick="refreshModule(\'holders\', \'' + s.symbol + '\', \'' + opEsc((s && s.name) || '') + '\', this)">🔄 刷新股东结构</button>' +
        '<span class="mod-refresh-hint">后端 /api/fetch_holders（akshare 股东户数/机构持仓/北向，A股；港股为港股通）</span>' +
      '</div>' +
    '</div>' +
    // 基本面映射层
    '<div class="detail-group">' +
      '<div class="detail-group-h">基本面映射 <span class="gh-sub">价格vs营收净利 · 价格vs行业增长/通胀 · 行业增长 · CPI</span></div>' +
      '<div id="techPriceFund">' + renderTechPriceFundChart(s) + '</div>' +
      '<div id="techPriceInd">' + renderTechPriceIndustryChart(s) + '</div>' +
      '<div id="techGrowth">' + renderIndustryGrowthCard(s) + '</div>' +
      '<div id="techCpi">' + ((typeof renderCPICard === 'function') ? renderCPICard(s) : '') + '</div>' +
    '</div>';
  rsRenderSubset(s, TECH_MODULES);
  // 股东结构卡（技术面新增）：演示数据先同步渲染，再异步尝试真实 akshare 回填
  var hsBox = document.getElementById('holderStructBox');
  if (hsBox && typeof renderHolderStructCard === 'function') {
    try {
      hsBox.innerHTML = r2section('股东结构（户数 / 股价 / 机构持仓）', renderHolderStructCard(s));
    } catch (e) {
      hsBox.innerHTML = '<div class="note">股东结构渲染失败：' + (typeof r2esc === 'function' ? r2esc(e.message) : e.message) + '</div>';
    }
    try {
      var hMkt = s.market || (s.currency === 'HK$' ? 'hk' : 'a');
      fetchHoldersLive(s.symbol, hMkt, function (real) {
        if (real) {
          var b = document.getElementById('holderStructBox');
          if (b && typeof renderHolderStructCard === 'function') {
            try { b.innerHTML = r2section('股东结构（户数 / 股价 / 机构持仓）', renderHolderStructCard(s)); }
            catch (e) { /* 重渲染失败静默 */ }
          }
        }
      });
    } catch (e) { /* 离线时静默回落演示数据 */ }
  }
  initDetailNavSpy('techNav', TECH_NAV_ITEMS);
  // 上下文笔记：在技术面各卡片标题注入徽标 + 写笔记入口
  noteDecorateDetailTab('tech');
  // 板块说明：在技术面各卡片标题注入「📖 说明」入口（与写笔记并排）
  decorateSectionExplainDetailTab('tech');
  // 数据说明（R3）：在技术面各卡片标题注入「📊 数据说明」入口（与「📖 说明」并列双按钮）
  if (typeof decorateDataRigorDetailTab === 'function') decorateDataRigorDetailTab('tech');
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
  var isHK = (s.currency === 'HK$');
  var ph = s.price_history;
  // 优先季度（5 年 = 20 期单季）；季度不足则回退年报年度口径（保留原实现）
  var qRows = (typeof getQuarterlyRows === 'function') ? getQuarterlyRows(s) : null;
  if (qRows && qRows.length) {
    var qAsc = qRows.slice().sort(function (a, b) {
      var pa = String(a.period), pb = String(b.period);
      return pa < pb ? -1 : (pa > pb ? 1 : 0);
    });
    var sel = qAsc.slice(-20); // 最近 20 期 ≈ 5 年单季
    if (sel.length >= 4) {
      return tpfRenderQuarterly(s, ph, qRows, sel, isHK);
    }
  }
  return tpfRenderAnnual(s, ph, isHK);
}

// 由报告期(YYYYMMDD)推出季度序号 1..4（按自然月：0331→Q1, 0630→Q2, 0930→Q3, 1231→Q4）
function tpfQuarterOf(period) {
  var mm = parseInt(String(period).slice(4, 6), 10);
  if (!isFinite(mm) || mm < 1 || mm > 12) return 1;
  return Math.floor((mm - 1) / 3) + 1;
}

// 股价按自然季聚合为均值：'YYYYQn' -> 均价（与 renderTechPriceIndustryChart 同口径）
function tpfQuarterPriceMap(ph) {
  var map = {};
  if (ph && ph.dates && ph.closes) {
    for (var i = 0; i < ph.dates.length; i++) {
      var d = String(ph.dates[i]);
      var y = parseInt(d.slice(0, 4), 10);
      var mo = parseInt(d.slice(5, 7), 10);
      if (!(y >= 1900 && mo >= 1 && mo <= 12)) continue;
      var key = y + 'Q' + (Math.floor((mo - 1) / 3) + 1);
      if (!map[key]) map[key] = { sum: 0, n: 0 };
      map[key].sum += ph.closes[i];
      map[key].n += 1;
    }
  }
  var out = {};
  Object.keys(map).forEach(function (k) { out[k] = map[k].sum / map[k].n; });
  return out;
}

// 年报年度口径（原实现，作为季度数据不足时的回退）
function tpfRenderAnnual(s, ph, isHK) {
  var af = s.annual_financials;
  if (!af || !Object.keys(af).length) {
    return '<div class="panel-card" id="techPriceFund"><div class="panel-card-title">价格 vs 营收 / 净利润</div>' +
      '<div class="placeholder-empty">年报财务数据缺失，无法绘制价格-基本面对比</div></div>';
  }
  // —— 上市日期 / 数据起始（用于「上市未满 5 年」标注）——
  var listingDate = (typeof STOCK_LISTING !== 'undefined' && STOCK_LISTING[s.symbol]) ? STOCK_LISTING[s.symbol] : null;
  var phFirst = (ph && ph.dates && ph.dates.length) ? ph.dates[0] : null;
  if (!listingDate && phFirst) listingDate = phFirst; // 无上市日则用数据起始近似
  var allYears = Object.keys(af).filter(function (y) { return /^\d{4}$/.test(y); }).sort();
  var maxYear = allYears.length ? +allYears[allYears.length - 1] : null;
  var years = allYears.slice(-5); // 近 5 个年度
  // 上市 / 数据起始距最新年度 < 5 年 → 徽标提示
  var listingBadge = '';
  if (listingDate && maxYear != null) {
    var ly = +String(listingDate).slice(0, 4);
    if ((maxYear - ly) < 5) {
      listingBadge = '<span class="src-tag src-tag-warn">上市 ' + listingDate + '（未满 5 年，仅 ' + years.length + ' 年数据）</span>';
    }
  }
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
      valLabels += '<text x="' + (cx - 12) + '" y="' + (yL(prof[i]) - 3) + '" class="tpf-vl tpf-vl-prof" text-anchor="end">' + tpfFmtNum(prof[i]) + '</text>';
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
  // 全高命中列（悬停读数）：按横轴年度显示该年全部数据（营收 + 净利润 + 股价年均），缺值标「—」
  var colHitsA = years.map(function (y, i) {
    var cx = x0 + gap * (i + 0.5);
    var rx = Math.max(x0, Math.min(cx - gap / 2, x1 - gap));
    var unitTxt = isHK ? '（港元）' : '（亿元）';
    var lines = [String(y)];
    lines.push('营收：' + (rev[i] != null ? tpfFmtNum(rev[i]) + unitTxt : '—'));
    lines.push('净利润：' + (prof[i] != null ? tpfFmtNum(prof[i]) + unitTxt : '—'));
    lines.push('股价年均：' + (price[i] != null ? price[i].toFixed(2) + (isHK ? ' HK$' : ' 元') : '—'));
    return '<rect x="' + rx.toFixed(1) + '" y="' + y0 + '" width="' + gap.toFixed(1)
      + '" height="' + (y1 - y0) + '" fill="transparent" class="svg-colhit" data-tip="'
      + tipAttr(lines.join('\n')) + '"/>';
  }).join('');
  var svg = '<svg viewBox="0 0 ' + W + ' ' + H + '" class="tpf-svg" preserveAspectRatio="xMidYMid meet">' +
    grid +
    bars +
    (profPts ? '<polyline points="' + profPts + '" class="tpf-line tpf-line-prof"/>' : '') +
    (pricePts ? '<polyline points="' + pricePts + '" class="tpf-line tpf-line-price"/>' : '') +
    lineHits +
    valLabels +
    xl + rAxis +
    '<text x="' + (x0 - 6) + '" y="' + (y0 - 9) + '" class="tpf-yl" text-anchor="end">营收/净利(亿)</text>' +
    '<text x="' + (x1 + 6) + '" y="' + (y0 - 9) + '" class="tpf-yr" text-anchor="start">股价(元)</text>' +
    colHitsA +
    '</svg>';
  var legend = '<div class="tpf-legend"><span class="tpf-lg tpf-lg-rev">营收(柱·左轴)</span>' +
    '<span class="tpf-lg tpf-lg-prof">净利润(线·左轴)</span>' +
    '<span class="tpf-lg tpf-lg-price">股价年均(线·右轴)</span></div>';
  var curNote = isHK ? '（港股营收/净利单位：港元）' : '';
  var listingNote = listingBadge ? ' 该股票上市未满 5 年，仅展示可用的 ' + years.length + ' 个年度数据（上市时间：' + listingDate + '）。' : '';
  var src = '<div class="note">营收/净利来自年报（真实披露，单位：亿元）' + curNote + '；股价为该年 price_history 收盘价均值（单位：元）。展示最近 ' + years.length + ' 个年度（' + years[0] + '–' + years[years.length - 1] + '），观察股价与基本面（营收、净利）是否背离。' + listingNote + '</div>';
  return '<div class="panel-card" id="techPriceFund"><div class="panel-card-title">价格 vs 营收 / 净利润 <span class="src-tag">真实·年报 · 近 ' + years.length + ' 年</span>' + (listingBadge ? ' ' + listingBadge : '') + '</div>' +
    svg + legend + src + '</div>';
}

// 季度口径（5 年 · 20 期单季）：营收/净利为累计 YTD 差分所得单季值；股价为该季均价
function tpfRenderQuarterly(s, ph, qRows, sel, isHK) {
  var labels = sel.map(function (r) {
    return r.label || (String(r.period).slice(0, 4) + 'Q' + tpfQuarterOf(r.period));
  });
  var rev = [], prof = [], price = [];
  var priceMap = tpfQuarterPriceMap(ph);
  sel.forEach(function (r) {
    var single = (typeof qtrackDiffSingle === 'function')
      ? qtrackDiffSingle(qRows, r.period)
      : { revenue: null, netProfit: null };
    rev.push(single.revenue != null ? single.revenue : null);
    prof.push(single.netProfit != null ? single.netProfit : null);
    var yq = String(r.period).slice(0, 4) + 'Q' + tpfQuarterOf(r.period);
    price.push(priceMap[yq] != null ? priceMap[yq] : null);
  });
  var W = 920, H = 340, x0 = 60, x1 = W - 56, y0 = 24, y1 = H - 44;
  var n = labels.length, gap = (x1 - x0) / n;
  var revN = rev.filter(function (v) { return v != null; });
  var profN = prof.filter(function (v) { return v != null; });
  var maxRev = revN.length ? Math.max.apply(null, revN) : 1;
  var maxProf = profN.length ? Math.max.apply(null, profN) : 1;
  var leftMax = (Math.max(maxRev, maxProf) * 1.12) || 1;
  var pv = price.filter(function (v) { return v != null; });
  var maxP = pv.length ? Math.max.apply(null, pv) : 1;
  var minP = pv.length ? Math.min.apply(null, pv) : 0;
  var pRange = (maxP - minP) || 1;
  var pMin = Math.max(0, minP - pRange * 0.15);
  var pMax = maxP + pRange * 0.15;
  var yL = function (v) { return y1 - (v / leftMax) * (y1 - y0); };
  var yR = function (v) { return y1 - ((v - pMin) / (pMax - pMin || 1)) * (y1 - y0); };
  var bars = '', profPts = '', priceSegs = '', lineHits = '', xl = '';
  labels.forEach(function (lab, i) {
    var cx = x0 + gap * (i + 0.5);
    var bw = Math.min(18, gap * 0.5);
    var rv = rev[i];
    if (rv != null) {
      var yTop = yL(rv);
      bars += '<rect x="' + (cx - bw / 2) + '" y="' + yTop + '" width="' + bw + '" height="' + (y1 - yTop) + '" class="tpf-bar" data-tip="' + tipAttr(lab + ' 营收(单季) ' + tpfFmtNum(rv) + (isHK ? ' (港元)' : ' (亿元)')) + '"/>';
    }
    if (prof[i] != null) {
      profPts += cx + ',' + yL(prof[i]) + ' ';
      lineHits += '<circle cx="' + cx + '" cy="' + yL(prof[i]).toFixed(1) + '" r="7" fill="transparent" data-tip="' + tipAttr(lab + ' 净利润(单季) ' + tpfFmtNum(prof[i]) + (isHK ? ' (港元)' : ' (亿元)')) + '"/>';
    }
    if (price[i] != null) {
      lineHits += '<circle cx="' + cx + '" cy="' + yR(price[i]).toFixed(1) + '" r="7" fill="transparent" data-tip="' + tipAttr(lab + ' 股价季均 ' + price[i].toFixed(2) + (isHK ? ' HK$' : ' 元')) + '"/>';
    }
    xl += '<text x="' + cx + '" y="' + (y1 + 15) + '" class="tpf-xl">' + lab + '</text>';
  });
  // 股价按段连线，跳过缺失季度，避免跨缺口误连
  for (var k = 1; k < n; k++) {
    if (price[k] != null && price[k - 1] != null) {
      priceSegs += '<polyline points="' +
        (x0 + gap * (k - 1 + 0.5)).toFixed(1) + ',' + yR(price[k - 1]).toFixed(1) + ' ' +
        (x0 + gap * (k + 0.5)).toFixed(1) + ',' + yR(price[k]).toFixed(1) + '" class="tpf-line tpf-line-price"/>';
    }
  }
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
  // 全高命中列（悬停读数）：按横轴季度显示该季全部数据（单季营收 + 单季净利润 + 股价季均），缺值标「—」
  var colHitsQ = labels.map(function (lab, i) {
    var cx = x0 + gap * (i + 0.5);
    var rx = Math.max(x0, Math.min(cx - gap / 2, x1 - gap));
    var unitTxt = isHK ? '（港元）' : '（亿元）';
    var lines = [String(lab)];
    lines.push('营收(单季)：' + (rev[i] != null ? tpfFmtNum(rev[i]) + unitTxt : '—'));
    lines.push('净利润(单季)：' + (prof[i] != null ? tpfFmtNum(prof[i]) + unitTxt : '—'));
    lines.push('股价季均：' + (price[i] != null ? price[i].toFixed(2) + (isHK ? ' HK$' : ' 元') : '—'));
    return '<rect x="' + rx.toFixed(1) + '" y="' + y0 + '" width="' + gap.toFixed(1)
      + '" height="' + (y1 - y0) + '" fill="transparent" class="svg-colhit" data-tip="'
      + tipAttr(lines.join('\n')) + '"/>';
  }).join('');
  var svg = '<svg viewBox="0 0 ' + W + ' ' + H + '" class="tpf-svg" preserveAspectRatio="xMidYMid meet">' +
    grid +
    bars +
    (profPts ? '<polyline points="' + profPts + '" class="tpf-line tpf-line-prof"/>' : '') +
    priceSegs +
    lineHits +
    xl + rAxis +
    '<text x="' + (x0 - 6) + '" y="' + (y0 - 9) + '" class="tpf-yl" text-anchor="end">营收/净利(亿)</text>' +
    '<text x="' + (x1 + 6) + '" y="' + (y0 - 9) + '" class="tpf-yr" text-anchor="start">股价(元)</text>' +
    colHitsQ +
    '</svg>';
  var legend = '<div class="tpf-legend"><span class="tpf-lg tpf-lg-rev">营收(柱·左轴·单季)</span>' +
    '<span class="tpf-lg tpf-lg-prof">净利润(线·左轴·单季)</span>' +
    '<span class="tpf-lg tpf-lg-price">股价季均(线·右轴)</span></div>';
  var curNote = isHK ? '（港股营收/净利单位：港元）' : '';
  var src = '<div class="note">营收/净利为<b>单季值</b>（累计 YTD 差分所得，单位：亿元）' + curNote +
    '；股价为该季度 price_history 收盘价<b>均值</b>（单位：元）。展示最近 ' + n + ' 个季度（约 5 年，' +
    labels[0] + '–' + labels[n - 1] + '），观察股价与单季基本面（营收、净利）是否背离。' +
    (n < 20 ? '（季度数据不足 5 年，仅展示可用的 ' + n + ' 期）' : '') + '</div>';
  return '<div class="panel-card" id="techPriceFund"><div class="panel-card-title">价格 vs 营收 / 净利润 <span class="src-tag">真实·单季 · 近 ' + n + ' 期</span></div>' +
    svg + legend + src + '</div>';
}


// 图③ 价格 vs 行业增长 / 通胀（真实价格年均值 + 真实 CPI + 真实行业营收增速 / 手动位，>=5 年）

function renderTechPriceIndustryChart(s) {
  var ph = s.price_history;
  var cur = s.currency || '¥';
  // —— 1) 季度聚合：按 YYYY-Qn 求收盘价均值（真实股价季线）——
  var qMap = {};
  if (ph && ph.dates && ph.closes) {
    for (var i = 0; i < ph.dates.length; i++) {
      var d = String(ph.dates[i]);
      var y = +d.slice(0, 4);
      var mo = +d.slice(5, 7);
      if (!(y >= 1900 && mo >= 1 && mo <= 12)) continue;
      var q = Math.floor((mo - 1) / 3) + 1;
      var key = y + 'Q' + q;
      if (!qMap[key]) qMap[key] = { year: y, q: q, sum: 0, n: 0 };
      qMap[key].sum += ph.closes[i];
      qMap[key].n += 1;
    }
  }
  var qKeys = Object.keys(qMap).sort();
  if (!qKeys.length) {
    return '<div class="panel-card"><div class="panel-card-title">价格 vs 行业增长 / 通胀（季度）</div>' +
      '<div class="placeholder-empty">价格序列缺失，无法绘制</div></div>';
  }
  var quarters = qKeys.map(function (k) {
    var o = qMap[k];
    return { key: k, year: o.year, q: o.q, price: o.sum / o.n };
  });
  var n = quarters.length;
  var P0 = quarters[0].price; // 初始值 = 最早季度真实均价

  // —— 2) 行业增速（按年，缺省 10%/年）——
  var yearsInRange = [];
  quarters.forEach(function (qb) { if (yearsInRange.indexOf(qb.year) < 0) yearsInRange.push(qb.year); });
  yearsInRange.sort(function (a, b) { return a - b; });
  var growthByYear = (typeof MacroGrowth !== 'undefined')
    ? MacroGrowth.getAllIndustryGrowthYears(s.symbol, yearsInRange)
    : {};
  yearsInRange.forEach(function (y) { if (growthByYear[y] == null) growthByYear[y] = 10; });

  // —— 3) 三条线：真实季均 / CPI 投影 / 行业增速投影（同价轴）——
  var qf = (typeof tpiQuarterFactor === 'function') ? tpiQuarterFactor : function (a) { return Math.pow(1 + (a == null ? 0 : a) / 100, 0.25) - 1; };
  var cpiLine = [], indLine = [], cpiPctQ = [], indPctQ = [];
  var cpiAcc = 1, indAcc = 1;
  for (var j = 0; j < n; j++) {
    var qy = quarters[j].year;
    var cpiPct = (typeof MacroGrowth !== 'undefined') ? MacroGrowth.getCPIClamped(qy) : 2.0;
    var indPct = (growthByYear[qy] != null) ? growthByYear[qy] : 10;
    cpiPctQ.push(cpiPct); indPctQ.push(indPct);
    // 逐季复利：每季 = 上季结果 ×(1+当季 CPI/行业增速)；首季即计入当季增速，起点为 P0。
    cpiAcc *= (1 + qf(cpiPct)); indAcc *= (1 + qf(indPct));
    cpiLine.push(P0 * cpiAcc); indLine.push(P0 * indAcc);
  }

  // —— 4) 轴范围（覆盖真实 + 两条投影）——
  var W = 760, H = 360, x0 = 60, x1 = W - 30, y0 = 24, y1 = H - 48;
  var gap = (x1 - x0) / n;
  var allVals = [P0];
  cpiLine.forEach(function (v) { allVals.push(v); });
  indLine.forEach(function (v) { allVals.push(v); });
  // #4 防溢出：把各季度真实股价点也纳入轴范围，否则真实价高于投影线时数据点溢出绘图区
  quarters.forEach(function (qb) { allVals.push(qb.price); });
  var maxV = Math.max.apply(null, allVals);
  var minV = Math.min.apply(null, allVals);
  var vRange = (maxV - minV) || 1;
  var pMin = Math.max(0, minV - vRange * 0.12);
  var pMax = maxV + vRange * 0.12;
  var yP = function (v) { return y1 - ((v - pMin) / (pMax - pMin || 1)) * (y1 - y0); };

  var pricePts = '', cpiPts = '', indPts = '', lineHits = '', xl = '', valLabels = '';
  quarters.forEach(function (qb, j) {
    var cx = x0 + gap * (j + 0.5);
    pricePts += cx.toFixed(1) + ',' + yP(qb.price).toFixed(1) + ' ';
    cpiPts += cx.toFixed(1) + ',' + yP(cpiLine[j]).toFixed(1) + ' ';
    indPts += cx.toFixed(1) + ',' + yP(indLine[j]).toFixed(1) + ' ';
    lineHits += '<circle cx="' + cx.toFixed(1) + '" cy="' + yP(qb.price).toFixed(1) + '" r="7" fill="transparent" data-tip="' + tipAttr(qb.key + ' 真实股价季均 ' + qb.price.toFixed(2) + cur) + '"/>';
    lineHits += '<circle cx="' + cx.toFixed(1) + '" cy="' + yP(cpiLine[j]).toFixed(1) + '" r="7" fill="transparent" data-tip="' + tipAttr(qb.key + ' CPI 通胀投影 ' + cpiLine[j].toFixed(2) + cur + '（季复利年化 ' + cpiPctQ[j] + '%）') + '"/>';
    lineHits += '<circle cx="' + cx.toFixed(1) + '" cy="' + yP(indLine[j]).toFixed(1) + '" r="7" fill="transparent" data-tip="' + tipAttr(qb.key + ' 行业增速投影 ' + indLine[j].toFixed(2) + cur + '（年化 ' + indPctQ[j] + '%）') + '"/>';
    xl += '<text x="' + cx.toFixed(1) + '" y="' + (y1 + 14) + '" class="tpf-xl" text-anchor="middle">' + (qb.q === 1 ? qb.year : ('Q' + qb.q)) + '</text>';
  });
  var last = n - 1;
  valLabels += '<text x="' + (x0 + gap * (last + 0.5)).toFixed(1) + '" y="' + (yP(indLine[last]) - 4) + '" class="tpf-vl tpf-vl-ind" text-anchor="middle">行业投影 ' + indLine[last].toFixed(0) + '</text>';
  valLabels += '<text x="' + (x0 + gap * (last + 0.5)).toFixed(1) + '" y="' + (yP(cpiLine[last]) + 12) + '" class="tpf-vl tpf-vl-cpi" text-anchor="middle">CPI投影 ' + cpiLine[last].toFixed(0) + '</text>';

  var grid = '';
  [0, 0.25, 0.5, 0.75, 1].forEach(function (f) {
    var yy = y0 + (y1 - y0) * f;
    var pv2 = pMax - (pMax - pMin) * f;
    grid += '<line x1="' + x0 + '" y1="' + yy + '" x2="' + x1 + '" y2="' + yy + '" class="tpf-grid"/>';
    grid += '<text x="' + (x0 - 6) + '" y="' + (yy + 3) + '" class="tpf-yl" text-anchor="end">' + pv2.toFixed(0) + '</text>';
  });
  // 全高命中列（悬停读数）：按横轴季度显示该季全部数据（真实股价 + CPI 投影 + 行业增速投影）
  var colHitsI = quarters.map(function (qb, j) {
    var cx = x0 + gap * (j + 0.5);
    var rx = Math.max(x0, Math.min(cx - gap / 2, x1 - gap));
    var lines = [qb.key];
    lines.push('真实股价季均：' + qb.price.toFixed(2) + cur);
    lines.push('CPI 投影：' + cpiLine[j].toFixed(2) + cur + '（年化 ' + cpiPctQ[j] + '%）');
    lines.push('行业增速投影：' + indLine[j].toFixed(2) + cur + '（年化 ' + indPctQ[j] + '%）');
    return '<rect x="' + rx.toFixed(1) + '" y="' + y0 + '" width="' + gap.toFixed(1)
      + '" height="' + (y1 - y0) + '" fill="transparent" class="svg-colhit" data-tip="'
      + tipAttr(lines.join('\n')) + '"/>';
  }).join('');
  var svg = '<svg viewBox="0 0 ' + W + ' ' + H + '" class="tpf-svg" preserveAspectRatio="xMidYMid meet">' +
    grid +
    '<polyline points="' + cpiPts + '" class="tpf-line tpf-line-cpi" data-tip="' + tipAttr('CPI 通胀投影（季复利）') + '"/>' +
    '<polyline points="' + indPts + '" class="tpf-line tpf-line-ind" data-tip="' + tipAttr('行业增速投影（季复利，默认/手动年化）') + '"/>' +
    '<polyline points="' + pricePts + '" class="tpf-line tpf-line-price" data-tip="' + tipAttr('真实股价季度均价') + '"/>' +
    lineHits + valLabels + xl +
    '<text x="' + (x0 - 6) + '" y="' + (y0 - 9) + '" class="tpf-yl" text-anchor="end">股价(' + cur + ')</text>' +
    colHitsI +
    '</svg>';
  var legend = '<div class="tpf-legend"><span class="tpf-lg tpf-lg-price">真实股价季均(金·实线)</span>' +
    '<span class="tpf-lg tpf-lg-cpi">CPI 通胀投影(蓝)</span>' +
    '<span class="tpf-lg tpf-lg-ind">行业增速投影(紫)</span></div>';

  // —— 5) 底部可调控件：逐年度行业增速（缺省 10%）——
  var ctrlRows = yearsInRange.map(function (y) {
    return '<label class="tpi-item"><span class="tpi-year">' + y + '</span>' +
      '<input class="tpi-input" id="tpi_g_' + s.symbol + '_' + y + '" value="' + growthByYear[y] + '" onchange="MacroGrowth.tpiApplyGrowth(\'' + s.symbol + '\')"></label>';
  }).join('');
  var ctrl = '<div class="tpi-ctrl">' +
    '<div class="tpi-ctrl-title">行业增速（年化 %）— 缺省 10%/年，可逐年度调整；<b>改动即重绘投影线</b>（手动值覆盖真实序列，存本地）</div>' +
    '<div class="tpi-ctrl-row">' + ctrlRows + '</div>' +
    '<div class="tpi-ctrl-foot"><button class="refresh-btn" style="background:#8895a7" onclick="MacroGrowth.tpiResetGrowth(\'' + s.symbol + '\')">重置为真实/默认</button>' +
    '<span class="macro-form-hint">真实 NBS 序列优先；无序列或手动覆盖时按 10% 计。保存到账户，联网后刷新保留。</span></div>' +
    '</div>';

  // —— 5b) 对比表（解决同轴偏移：真实股价在轴上被压缩成近直线时，逐季列出精确值）——
  var realVals = quarters.map(function (q) { return q.price; });
  var realMax = Math.max.apply(null, realVals);
  var realMin = Math.min.apply(null, realVals);
  var realSpan = realMax - realMin;
  var axisSpan = (pMax - pMin) || 1;
  var deviated = axisSpan > 0 && realSpan < axisSpan * 0.15; // 真实线在轴上被压成近直线 → 提示看表
  var tableRows = quarters.map(function (qb, j) {
    return '<tr><td class="tpi-td-q">' + qb.key + '</td>' +
      '<td class="tpi-td-num tpi-price">' + qb.price.toFixed(2) + '</td>' +
      '<td class="tpi-td-num tpi-cpi">' + cpiLine[j].toFixed(2) + '</td>' +
      '<td class="tpi-td-num tpi-ind">' + indLine[j].toFixed(2) + '</td></tr>';
  }).join('');
  var devBanner = deviated ?
    '<div class="src-tag-warn tpi-dev">⚠ 真实股价在股价轴上被压缩成近直线（波动仅占约 ' +
    (realSpan / axisSpan * 100).toFixed(0) + '%），同轴下细节难以分辨；下表按各季给出精确数值便于对照。</div>' : '';
  var table = '<div class="tpi-table-wrap"><table class="tpi-table"><thead><tr>' +
    '<th>季度</th><th>真实股价季均(' + cur + ')</th><th>CPI 投影</th><th>行业增速投影</th></tr></thead>' +
    '<tbody>' + tableRows + '</tbody></table></div>';

  // —— 5c) CPI 可调控件：逐年度覆盖（真实国家统计局序列优先）——
  var cpiRows = yearsInRange.map(function (y) {
    var def = (typeof MacroGrowth !== 'undefined') ? MacroGrowth.getCPIClamped(y) : 2.0;
    return '<label class="tpi-item"><span class="tpi-year">' + y + '</span>' +
      '<input class="tpi-input" id="tpi_c_' + s.symbol + '_' + y + '" value="' + def + '" onchange="MacroGrowth.tpiApplyCPI(\'' + s.symbol + '\')"></label>';
  }).join('');
  var cpiCtrl = '<div class="tpi-ctrl tpi-ctrl-cpi">' +
    '<div class="tpi-ctrl-title">CPI 通胀（年化 %）— 真实国家统计局序列，可逐年度覆盖；<b>改动即重绘 CPI 投影线</b>（手动值存本地）</div>' +
    '<div class="tpi-ctrl-row">' + cpiRows + '</div>' +
    '<div class="tpi-ctrl-foot"><button class="refresh-btn" style="background:#8895a7" onclick="MacroGrowth.tpiResetCPI(\'' + s.symbol + '\')">重置为真实/最新</button>' +
    '<span class="macro-form-hint">真实国家统计局 CPI 优先；越界年回落最新真实值，不编造。保存到账户，联网后刷新保留。</span></div>' +
    '</div>';

  var hasReal = (typeof MacroGrowth !== 'undefined') && !!MacroGrowth.getIndustryGrowthSeries(s.symbol);
  var srcTag = hasReal ? '真实·国家统计局 + 投影' : '真实价格 + 投影';
  var note = '<div class="note">三条线均在<b>股价轴</b>上：① 真实股价季度均价（市场真实走势）；② 以最早季度真实均价 ' + P0.toFixed(2) + cur + ' 为基准，按<b>每个季度</b>的 CPI 季复利外推的「仅随通胀增长」价位（蓝）——首季即计入当季 CPI，之后每季 = 上季结果 ×(1+当季 CPI)；③ 同基准按行业增速季复利外推的「仅随行业增长」价位（紫），算法相同（首季计入当季增速，逐季连乘）。' +
    '行业增速缺省 10%/年、CPI 为真实年度序列（国家统计局，越界年回落最新值，不编造），两者均可<b>逐年度手动调整</b>（图③底部）。' +
    '因真实股价量级常与投影起点差异大，同轴下真实线可能贴近底部——下方<b>对比表</b>按各季列出精确数值避免误读。' +
    '数据覆盖 ' + quarters[0].key + '–' + quarters[last].key + '（共 ' + n + ' 个季度）；受数据源限制未编造 10 年，按全部可用季度展示。</div>';
  return '<div class="panel-card"><div class="panel-card-title">价格 vs 行业增长 / 通胀（季度 · ' + n + ' 季）</div>' +
    '<span class="src-tag">' + srcTag + '</span>' +
    svg + legend + devBanner + table + ctrl + cpiCtrl + note + '</div>';
}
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
      return renderPlaceholderCard('买卖资金分析 <span class="src-tag src-tag-local">本地计算</span>',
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
    return renderPlaceholderCard('买卖资金分析 <span class="src-tag src-tag-local">本地计算</span>',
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

  return renderPlaceholderCard('买卖资金分析 <span class="src-tag src-tag-local">本地计算</span>',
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


// ============================================================================
// v1 基本面面板（真实估值 + 六关财报质量 + 六关联动 + 分红 + 行业/政策占位）
// ============================================================================

// 基本面面板 · 按「宁德时代(300750)基本面分析报告」7 段结构重组：
// ① 公司概况与估值 ② 近四季营收/净利/毛利率 ③ 关键财务指标
// ④ 行情与主力资金 ⑤ 同业对比与行业赛道 ⑥ 投资亮点与风险 ⑦ 综合评价
// 能填真实数据的做实，缺数据的（段②季报 / 段④主力资金）回落结构化「待接入」骨架，绝不编造。

registerDetailTab('tech', '技术面', renderTechPanel);
