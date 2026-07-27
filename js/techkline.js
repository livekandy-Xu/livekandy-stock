// ============= 技术面 · 全功能 K 线引擎（Canvas） =============
// 纯加法：本文件在 panels.js 之后加载，提供 renderTechPanelKline(s)。
// 设计原则：
//  - 纯计算函数（tk*）不依赖 DOM，可在 Node 沙箱单测；
//  - 所有 Canvas/DOM/事件逻辑隔离在渲染函数内，且均做能力探测（document/canvas 不存在时安全返回）。
//  - 行情数据优先复用 s.price_history（真实 dates/closes/highs/lows），
//    缺失时按 current_price 确定性合成 (seeded RNG)，保证原型可跑全量。
//  - 用户绘制线（支撑/阻力/趋势）默认存 localStorage（file:// 下 IndexedDB 多被禁用，localStorage 更稳），结构可平滑切换到 IndexedDB。

(function (global) {
  'use strict';

  // ---------- 着色（A股惯例：涨=红 跌=绿） ----------
  const UP = '#e74c3c', DOWN = '#27ae60', GRID = '#ececec', AXIS = '#9aa0a6';
  const MA_COLORS = { 5: '#e74c3c', 10: '#f0932b', 20: '#4e9af1', 60: '#8e44ad', 120: '#16a085', 250: '#2c3e50' };

  // ---------- 确定性 RNG（mulberry32） ----------
  function tkHash(str) {
    let h = 1779033703 ^ str.length;
    for (let i = 0; i < str.length; i++) {
      h = Math.imul(h ^ str.charCodeAt(i), 3432918353);
      h = (h << 13) | (h >>> 19);
    }
    return h >>> 0;
  }
  function tkRNG(seedStr) {
    let a = tkHash(String(seedStr || 'stockinsight'));
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // ============= 数据层 =============

  // 由 s 构建全量日线蜡烛 {dates,o,h,l,c,v,n}
  function tkBuildCandles(s) {
    s = s || {};
    const ph = s.price_history;
    if (ph && Array.isArray(ph.closes) && ph.closes.length >= 2) {
      const dates = ph.dates.slice();
      const c = ph.closes.slice();
      let h = Array.isArray(ph.highs) ? ph.highs.slice() : [];
      let l = Array.isArray(ph.lows) ? ph.lows.slice() : [];
      const n = c.length;
      while (h.length < n) h.push(null);
      while (l.length < n) l.push(null);
      const o = new Array(n);
      for (let i = 0; i < n; i++) {
        o[i] = i === 0 ? +(c[0] * (1 - 0.004)).toFixed(3) : c[i - 1];
        if (h[i] == null) h[i] = Math.max(o[i], c[i]);
        if (l[i] == null) l[i] = Math.min(o[i], c[i]);
        if (h[i] < Math.max(o[i], c[i])) h[i] = Math.max(o[i], c[i]);
        if (l[i] > Math.min(o[i], c[i])) l[i] = Math.min(o[i], c[i]);
      }
      const v = tkVolumeSrc(s, c, o, h, l, n);
      s.has_full_data = true;
      return { dates, o, h, l, c, v, n, real: true };
    }
    const sc = tkSynthCandles(s);
    s.has_full_data = false;
    return sc;
  }

  // 成交量来源：优先 s.volumes（[{vol}]），否则按振幅确定性合成
  function tkVolumeSrc(s, c, o, h, l, n) {
    if (Array.isArray(s.volumes) && s.volumes.length === n) {
      const ok = s.volumes.every(function (x) { return x && typeof x.vol === 'number'; });
      if (ok) return s.volumes.map(function (x) { return x.vol; });
    }
    return tkSynthVolumes(c, h, l, s.symbol || s.id || '');
  }

  function tkSynthVolumes(c, h, l, sym) {
    const rng = tkRNG('vol_' + sym);
    const n = c.length, v = new Array(n);
    for (let i = 0; i < n; i++) {
      const range = (h[i] - l[i]) / (c[i] || 1);
      const base = (0.4 + range * 30) * 1e6;
      v[i] = Math.round(base * (0.6 + 0.8 * rng()));
    }
    return v;
  }

  // 无历史数据：随机数游走合成 400 根日线，末值锚定 current_price
  function tkSynthCandles(s) {
    const rng = tkRNG('syn_' + (s.symbol || s.id || 'x'));
    const n = 420;
    const base = (typeof s.current_price === 'number' && s.current_price > 0) ? s.current_price
      : (typeof s.price === 'number' && s.price > 0) ? s.price : 20;
    const dates = [], c = new Array(n), o = new Array(n), h = new Array(n), l = new Array(n), v = new Array(n);
    let price = base * (0.7 + 0.3 * rng());
    const today = new Date('2026-07-15T00:00:00Z');
    for (let i = 0; i < n; i++) {
      const d = new Date(today.getTime() - (n - 1 - i) * 86400000);
      dates.push(d.toISOString().slice(0, 10));
      const drift = (base - price) * 0.002; // 向 base 回归
      const chg = (rng() - 0.5) * 0.04 + drift / price;
      o[i] = +price.toFixed(3);
      price = price * (1 + chg);
      c[i] = +price.toFixed(3);
      const wig = price * (0.005 + 0.02 * rng());
      h[i] = +(Math.max(o[i], c[i]) + wig).toFixed(3);
      l[i] = +(Math.min(o[i], c[i]) - wig).toFixed(3);
      const range = (h[i] - l[i]) / (c[i] || 1);
      v[i] = Math.round((0.4 + range * 30) * 1e6 * (0.6 + 0.8 * rng()));
    }
    // 末值对齐 current_price
    if (typeof s.current_price === 'number' && s.current_price > 0) {
      const k = s.current_price / c[n - 1];
      for (let i = 0; i < n; i++) { c[i] = +(c[i] * k).toFixed(3); o[i] = +(o[i] * k).toFixed(3); h[i] = +(h[i] * k).toFixed(3); l[i] = +(l[i] * k).toFixed(3); }
    }
    return { dates, o, h, l, c, v, n, real: false };
  }

  // 周期聚合：kind ∈ 'day' | 'week' | 'month'
  function tkAggregate(cd, kind) {
    if (kind === 'day' || !cd) return cd;
    const n = cd.n;
    const groups = [];
    let curKey = null, g = null;
    for (let i = 0; i < n; i++) {
      const key = kind === 'week' ? tkIsoWeek(cd.dates[i]) : cd.dates[i].slice(0, 7);
      if (key !== curKey) {
        if (g) groups.push(g);
        g = { items: [] };
        curKey = key;
      }
      g.items.push(i);
    }
    if (g) groups.push(g);
    const dates = [], o = [], h = [], l = [], c = [], v = [];
    groups.forEach(function (grp) {
      const first = grp.items[0], lastIdx = grp.items[grp.items.length - 1];
      let hi = -Infinity, lo = Infinity, vol = 0;
      grp.items.forEach(function (idx) { hi = Math.max(hi, cd.h[idx]); lo = Math.min(lo, cd.l[idx]); vol += cd.v[idx]; });
      dates.push(cd.dates[lastIdx]);
      o.push(cd.o[first]);
      h.push(hi);
      l.push(lo);
      c.push(cd.c[lastIdx]);
      v.push(vol);
    });
    return { dates: dates, o: o, h: h, l: l, c: c, v: v, n: dates.length };
  }

  function tkIsoWeek(dateStr) {
    const d = new Date(dateStr + 'T00:00:00Z');
    const day = (d.getUTCDay() + 6) % 7;
    d.setUTCDate(d.getUTCDate() - day + 3);
    const firstThu = new Date(Date.UTC(d.getUTCFullYear(), 0, 4));
    let week = 1 + Math.round(((d - firstThu) / 86400000 - 3 + ((firstThu.getUTCDay() + 6) % 7)) / 7);
    if (week < 1) week = 1;
    return d.getUTCFullYear() + '-W' + (week < 10 ? '0' + week : week);
  }

  // ============= 指标 =============

  function tkMA(arr, n) {
    if (!Array.isArray(arr) || arr.length === 0 || !n || n <= 0) return [];
    const out = [], sum = [];
    let s = 0;
    for (let i = 0; i < arr.length; i++) {
      s += arr[i];
      if (i >= n) s -= arr[i - n];
      sum.push(s);
      out.push(i >= n - 1 ? +(s / n).toFixed(3) : null);
    }
    return out;
  }

  function tkEMA(arr, n) {
    const out = new Array(arr.length).fill(null);
    if (arr.length === 0) return out;
    const k = 2 / (n + 1);
    let ema = arr[0];
    out[0] = ema;
    for (let i = 1; i < arr.length; i++) { ema = arr[i] * k + ema * (1 - k); out[i] = ema; }
    return out;
  }

  function tkMACD(closes, fast, slow, signal) {
    fast = fast || 12; slow = slow || 26; signal = signal || 9;
    if (!Array.isArray(closes) || closes.length === 0) return { dif: [], dea: [], macd: [] };
    const eF = tkEMA(closes, fast), eS = tkEMA(closes, slow);
    const dif = closes.map(function (_, i) { return +(eF[i] - eS[i]).toFixed(4); });
    const dea = tkEMA(dif, signal);
    const macd = dif.map(function (v, i) { return +((v - dea[i]) * 2).toFixed(4); });
    return { dif: dif, dea: dea, macd: macd };
  }

  function tkRSI(closes, n) {
    n = n || 14;
    const N = Array.isArray(closes) ? closes.length : 0;
    if (N < n + 1) return new Array(N).fill(null);
    const out = new Array(N).fill(null);
    let gain = 0, loss = 0;
    for (let i = 1; i <= n; i++) {
      const d = closes[i] - closes[i - 1];
      if (d >= 0) gain += d; else loss -= d;
    }
    let avgG = gain / n, avgL = loss / n;
    out[n] = +(avgL === 0 ? 100 : 100 - 100 / (1 + avgG / avgL)).toFixed(2);
    for (let i = n + 1; i < N; i++) {
      const d = closes[i] - closes[i - 1];
      const g = d >= 0 ? d : 0, l = d < 0 ? -d : 0;
      avgG = (avgG * (n - 1) + g) / n; avgL = (avgL * (n - 1) + l) / n;
      out[i] = +(avgL === 0 ? 100 : 100 - 100 / (1 + avgG / avgL)).toFixed(2);
    }
    return out;
  }

  function tkKDJ(o, h, l, c, n, kp, dp) {
    n = n || 9; kp = kp || 3; dp = dp || 3;
    const N = Array.isArray(c) ? c.length : 0;
    if (N < n) return { k: new Array(N).fill(null), d: new Array(N).fill(null), j: new Array(N).fill(null) };
    const K = new Array(N).fill(null), D = new Array(N).fill(null), J = new Array(N).fill(null);
    const HH = h || c, LL = l || c;
    for (let i = n - 1; i < N; i++) {
      let hi = -Infinity, lo = Infinity;
      for (let t = i - n + 1; t <= i; t++) { hi = Math.max(hi, HH[t]); lo = Math.min(lo, LL[t]); }
      const rsv = (hi === lo) ? 50 : 100 * (c[i] - lo) / (hi - lo);
      let kVal, dVal;
      if (i === n - 1) { kVal = (2 / 3) * 50 + (1 / 3) * rsv; dVal = (2 / 3) * 50 + (1 / 3) * kVal; }
      else { kVal = (2 / 3) * K[i - 1] + (1 / 3) * rsv; dVal = (2 / 3) * D[i - 1] + (1 / 3) * kVal; }
      K[i] = +kVal.toFixed(2); D[i] = +dVal.toFixed(2); J[i] = +(3 * kVal - 2 * dVal).toFixed(2);
    }
    return { k: K, d: D, j: J };
  }

  function tkBOLL(closes, n, k) {
    n = n || 20; k = k || 2;
    const out = { mid: new Array(closes.length).fill(null), upper: new Array(closes.length).fill(null), lower: new Array(closes.length).fill(null) };
    if (!Array.isArray(closes)) return out;
    for (let i = n - 1; i < closes.length; i++) {
      let sum = 0;
      for (let t = i - n + 1; t <= i; t++) sum += closes[t];
      const mid = sum / n;
      let ss = 0;
      for (let t = i - n + 1; t <= i; t++) ss += (closes[t] - mid) * (closes[t] - mid);
      const sd = Math.sqrt(ss / n);
      out.mid[i] = +mid.toFixed(3);
      out.upper[i] = +(mid + k * sd).toFixed(3);
      out.lower[i] = +(mid - k * sd).toFixed(3);
    }
    return out;
  }

  function tkLastVal(arr) {
    if (!Array.isArray(arr)) return null;
    for (let i = arr.length - 1; i >= 0; i--) if (arr[i] != null && !isNaN(arr[i])) return arr[i];
    return null;
  }

  // 均线多/空头排列判定
  function tkArrangement(mas) {
    const vals = [mas.ma5, mas.ma10, mas.ma20, mas.ma60, mas.ma120, mas.ma250];
    if (vals.some(function (v) { return v == null; })) return { kind: '交织', text: '均线交织（样本不足）' };
    let bull = true, bear = true;
    for (let i = 1; i < vals.length; i++) {
      if (!(vals[i - 1] >= vals[i] - 1e-9)) bull = false;
      if (!(vals[i - 1] <= vals[i] + 1e-9)) bear = false;
    }
    if (bull) return { kind: '多头', text: '多头排列（短期均线在长期上方）' };
    if (bear) return { kind: '空头', text: '空头排列（短期均线在长期下方）' };
    return { kind: '交织', text: '均线交织' };
  }

  // 技术形态：金叉/死叉（MACD & KDJ）+ 顶/底背离（MACD 柱）
  function tkDetectPatterns(cd, macd, kdj) {
    const marks = [];
    // MACD 金叉/死叉
    for (let i = 1; i < cd.n; i++) {
      const d0 = macd.dif[i - 1] - macd.dea[i - 1], d1 = macd.dif[i] - macd.dea[i];
      if (macd.dif[i - 1] == null || macd.dea[i - 1] == null || macd.dif[i] == null || macd.dea[i] == null) continue;
      if (d0 <= 0 && d1 > 0) marks.push({ type: 'gold', idx: i, label: 'MACD金叉', where: 'price' });
      else if (d0 >= 0 && d1 < 0) marks.push({ type: 'dead', idx: i, label: 'MACD死叉', where: 'price' });
    }
    // KDJ 金叉/死叉
    if (kdj && kdj.k && kdj.d) {
      for (let i = 1; i < cd.n; i++) {
        if (kdj.k[i - 1] == null || kdj.d[i - 1] == null || kdj.k[i] == null || kdj.d[i] == null) continue;
        const d0 = kdj.k[i - 1] - kdj.d[i - 1], d1 = kdj.k[i] - kdj.d[i];
        if (d0 <= 0 && d1 > 0) marks.push({ type: 'gold', idx: i, label: 'KDJ金叉', where: 'price' });
        else if (d0 >= 0 && d1 < 0) marks.push({ type: 'dead', idx: i, label: 'KDJ死叉', where: 'price' });
      }
    }
    // 顶/底背离（MACD 柱）：价格创新高但柱未创新高 = 顶背离；价格创新低但柱未创新低 = 底背离
    const win = Math.min(60, cd.n);
    if (win >= 20 && macd.macd[cd.n - 1] != null) {
      let pHi = -Infinity, pLo = Infinity, mHi = -Infinity, mLo = Infinity;
      for (let i = cd.n - win; i < cd.n; i++) {
        if (cd.c[i] > pHi) pHi = cd.c[i];
        if (cd.c[i] < pLo) pLo = cd.c[i];
        if (macd.macd[i] != null) { if (macd.macd[i] > mHi) mHi = macd.macd[i]; if (macd.macd[i] < mLo) mLo = macd.macd[i]; }
      }
      const lastP = cd.c[cd.n - 1], lastM = macd.macd[cd.n - 1];
      if (lastP >= pHi * 0.995 && lastM < mHi * 0.7) marks.push({ type: 'topdiv', idx: cd.n - 1, label: '顶背离', where: 'price' });
      else if (lastP <= pLo * 1.005 && lastM > mLo * 0.7) marks.push({ type: 'botdiv', idx: cd.n - 1, label: '底背离', where: 'price' });
    }
    return marks;
  }

  // 筹码分布：近 window 根量加权价格分布 → 获利/套牢比例 + 平均成本
  function tkChip(cd, curPrice, window) {
    const N = cd.n;
    const w = Math.max(20, Math.min(window || 120, N));
    const start = N - w;
    let lo = Infinity, hi = -Infinity;
    for (let i = start; i < N; i++) { if (cd.l[i] < lo) lo = cd.l[i]; if (cd.h[i] > hi) hi = cd.h[i]; }
    if (!isFinite(lo) || !isFinite(hi) || hi <= lo) { lo = Math.min.apply(null, cd.c); hi = Math.max.apply(null, cd.c); }
    const bins = 40;
    const dist = new Array(bins).fill(0);
    let totalVol = 0;
    for (let i = start; i < N; i++) {
      const tp = (cd.h[i] + cd.l[i] + cd.c[i]) / 3;
      let b = Math.floor((tp - lo) / (hi - lo + 1e-9) * bins);
      if (b < 0) b = 0; if (b >= bins) b = bins - 1;
      dist[b] += cd.v[i]; totalVol += cd.v[i];
    }
    let ws = 0, wv = 0, profitVol = 0;
    const distribution = dist.map(function (dv, b) {
      const price = lo + (b + 0.5) / bins * (hi - lo);
      ws += price * dv; wv += dv;
      if (price <= curPrice) profitVol += dv;
      return { price: +price.toFixed(3), pct: totalVol ? +(dv / totalVol * 100).toFixed(2) : 0, vol: dv };
    });
    const avgCost = wv ? ws / wv : curPrice;
    const profitPct = totalVol ? +(profitVol / totalVol * 100).toFixed(1) : 50;
    return {
      avgCost: +avgCost.toFixed(3),
      profitPct: profitPct,
      trappedPct: +(100 - profitPct).toFixed(1),
      distribution: distribution,
      lo: +lo.toFixed(3), hi: +hi.toFixed(3)
    };
  }

  // 关键价位：可见区间内近 N 根最高/最低
  function tkKeyLevels(cd, start, count) {
    let hi = -Infinity, lo = Infinity, hiI = start, loI = start;
    const end = Math.min(cd.n, start + count);
    for (let i = start; i < end; i++) {
      if (cd.h[i] > hi) { hi = cd.h[i]; hiI = i; }
      if (cd.l[i] < lo) { lo = cd.l[i]; loI = i; }
    }
    return { hi: hi, lo: lo, hiI: hiI, loI: loI };
  }

  // 暴露纯函数（供 QA 与内部使用）
  const API = {
    tkRNG: tkRNG, tkBuildCandles: tkBuildCandles, tkSynthCandles: tkSynthCandles, tkAggregate: tkAggregate,
    tkMA: tkMA, tkEMA: tkEMA, tkMACD: tkMACD, tkRSI: tkRSI, tkKDJ: tkKDJ, tkBOLL: tkBOLL,
    tkLastVal: tkLastVal, tkArrangement: tkArrangement, tkDetectPatterns: tkDetectPatterns,
    tkChip: tkChip, tkKeyLevels: tkKeyLevels, tkIsoWeek: tkIsoWeek,
    UP: UP, DOWN: DOWN, MA_COLORS: MA_COLORS
  };

  // 浏览器环境：注册渲染入口；Node 环境：挂到 module.exports
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = API;
  } else {
    global.TK = API;
    if (typeof global.renderTechPanelKline !== 'function') {
      global.renderTechPanelKline = function (s) { return TK.render(s); };
    }
  }

  // ---------- 仅浏览器：渲染层 ----------
  if (typeof document !== 'undefined') {
    TK.render = function (s) { return tkRender(s); };

    // 每行股票视图状态（切换 Tab 不丢失）
    const TK_VIEW = {};
    function getView(sym) {
      if (!TK_VIEW[sym]) {
        TK_VIEW[sym] = {
          period: 'day',
          mas: { 5: true, 10: true, 20: true, 60: true, 120: false, 250: false },
          sub1: 'MACD', sub2: 'none',
          start: null, count: null,
          hover: null,
          drag: null,
          lines: tkLoadLines(sym),
          pendingTrend: null
        };
      }
      return TK_VIEW[sym];
    }

    // ---------- 绘制线持久化（localStorage 优先，IndexedDB 可平滑替换） ----------
    function tkLineKey(sym) { return 'tk_lines_' + sym; }
    function tkLoadLines(sym) {
      try {
        const raw = global.localStorage && global.localStorage.getItem(tkLineKey(sym));
        if (raw) return JSON.parse(raw) || [];
      } catch (e) {}
      return [];
    }
    function tkSaveLines(sym, lines) {
      try {
        if (global.localStorage) global.localStorage.setItem(tkLineKey(sym), JSON.stringify(lines));
      } catch (e) {}
    }

    function tkRender(s) {
      const root = document.getElementById('tab-tech');
      if (!root) return;
      // 渲染目标隔离：优先写入 #tkInner 子容器（由 panels.js 注入的骨架）。
      // 这样周期/MA/副图切换重渲染时，只擦除 K线容器内部，
      // 不会误删同级的 #techCapital（买卖资金）与 #techSignals（技术方向）卡片。
      const el = document.getElementById('tkInner') || root;
      const cur = s.currency || '¥';
      const sym = s.symbol || (s.id);
      const view = getView(sym);
      const cd = tkBuildCandles(s);
      const isSynth = !cd.real;
      if (typeof s === 'object' && s) s.has_full_data = cd.real;
      const agg = tkAggregate(cd, view.period);

      // 默认可见窗口：日线近 6 个月(~126)，周/月全量
      if (view.start == null) {
        if (view.period === 'day') { view.count = Math.min(126, agg.n); view.start = agg.n - view.count; }
        else { view.count = agg.n; view.start = 0; }
      }

      // 指标（基于 agg 全量，绘制时切片）
      const ma5 = tkMA(agg.c, 5), ma10 = tkMA(agg.c, 10), ma20 = tkMA(agg.c, 20);
      const ma60 = tkMA(agg.c, 60), ma120 = tkMA(agg.c, 120), ma250 = tkMA(agg.c, 250);
      const macd = tkMACD(agg.c, 12, 26, 9);
      const rsi = tkRSI(agg.c, 14);
      const kdj = tkKDJ(agg.o, agg.h, agg.l, agg.c, 9, 3, 3);
      const boll = tkBOLL(agg.c, 20, 2);
      const vma5 = tkMA(agg.v, 5), vma10 = tkMA(agg.v, 10);
      const curPrice = (s.current_price != null) ? s.current_price
        : (s.price != null) ? s.price : tkLastVal(agg.c);

      // 多/空头排列
      const arr = tkArrangement({
        ma5: tkLastVal(ma5), ma10: tkLastVal(ma10), ma20: tkLastVal(ma20),
        ma60: tkLastVal(ma60), ma120: tkLastVal(ma120), ma250: tkLastVal(ma250)
      });
      const patterns = tkDetectPatterns(agg, macd, kdj);
      const key = tkKeyLevels(agg, view.start, view.count);
      const chip = tkChip(agg, curPrice, view.period === 'day' ? 120 : 250);

      // ---- 顶部标签 + 形态提示 ----
      const arrCls = arr.kind === '多头' ? 'tk-arr-up' : arr.kind === '空头' ? 'tk-arr-down' : 'tk-arr-flat';
      let patHTML = '';
      const patCount = {};
      patterns.forEach(function (p) { patCount[p.label] = (patCount[p.label] || 0) + 1; });
      Object.keys(patCount).forEach(function (k) {
        const cls = /金叉/.test(k) ? 'tk-pat-gold' : /死叉/.test(k) ? 'tk-pat-dead'
          : /顶背离/.test(k) ? 'tk-pat-top' : 'tk-pat-bot';
        patHTML += '<span class="tk-pat ' + cls + '">' + k + ' ×' + patCount[k] + '</span>';
      });
      const arrangeBar =
        '<div class="tk-arrange-bar">' +
        '<span class="tk-arrange ' + arrCls + '">' + arr.text + '</span>' +
        (patHTML || '<span class="tk-pat tk-pat-none">无明显形态信号</span>') +
        '</div>';

      // ---- 工具栏 ----
      const PERIODS = [['day', '日K'], ['week', '周K'], ['month', '月K']];
      const periodBtns = '<div class="tk-tb-group">' + PERIODS.map(function (p) {
        return '<button class="tk-btn' + (view.period === p[0] ? ' active' : '') + '" data-period="' + p[0] + '">' + p[1] + '</button>';
      }).join('') + '</div>';
      const MA_DEFS = [5, 10, 20, 60, 120, 250];
      const maToggles = '<div class="tk-tb-group">MA:' + MA_DEFS.map(function (m) {
        return '<button class="tk-btn tk-ma-btn' + (view.mas[m] ? ' active' : '') + '" data-ma="' + m + '" style="border-color:' + MA_COLORS[m] + '">' + m + '</button>';
      }).join('') + '</div>';
      const SUB_OPTS = [['MACD', 'MACD'], ['RSI', 'RSI'], ['KDJ', 'KDJ'], ['BOLL', 'BOLL'], ['none', '无']];
      function subSel(which, val) {
        return '<select class="tk-sel" data-sub="' + which + '">' + SUB_OPTS.map(function (o) {
          return '<option value="' + o[0] + '"' + (val === o[0] ? ' selected' : '') + '>' + (which === 'sub1' ? '副图1·' : '副图2·') + o[1] + '</option>';
        }).join('') + '</select>';
      }
      const toolbar =
        '<div class="tk-toolbar">' + periodBtns + maToggles +
        '<div class="tk-tb-group">副图：' + subSel('sub1', view.sub1) + subSel('sub2', view.sub2) + '</div>' +
        '<div class="tk-tb-group"><span class="tk-hint">滚轮缩放 · 拖拽平移 · 右键绘制支撑/阻力/趋势线</span></div>' +
        '</div>';

      el.innerHTML =
        '<div class="section-title">技术面' + (isSynth ? ' <span class="src-tag demo">演示数据（合成）</span>' : '') + '</div>' +
        arrangeBar + toolbar +
        '<div class="tk-chart-wrap" id="tkWrap">' +
        '<canvas id="tkCanvas"></canvas>' +
        '<div id="tkTip" class="tk-tip" style="display:none"></div>' +
        '<div id="tkMenu" class="tk-menu" style="display:none"></div>' +
        '</div>' +
        '<div class="tk-chip" id="tkChip"></div>' +
        '<div class="tk-legend" id="tkLegend"></div>';

      // 筹码分布（HTML）
      const chipEl = document.getElementById('tkChip');
      if (chipEl) chipEl.innerHTML = tkRenderChip(chip, curPrice, cur);

      // 图例
      const legendEl = document.getElementById('tkLegend');
      if (legendEl) legendEl.innerHTML = tkRenderLegend(view, { ma5: tkLastVal(ma5), ma10: tkLastVal(ma10), ma20: tkLastVal(ma20), ma60: tkLastVal(ma60), ma120: tkLastVal(ma120), ma250: tkLastVal(ma250) });

      // ---- Canvas 设置（含 DPR） ----
      const canvas = document.getElementById('tkCanvas');
      const wrap = document.getElementById('tkWrap');
      if (!canvas || !wrap) return;
      const cssW = Math.max(320, wrap.clientWidth || 760);
      const cssH = 560;
      const dpr = (global.devicePixelRatio || 1);
      canvas.width = Math.round(cssW * dpr);
      canvas.height = Math.round(cssH * dpr);
      canvas.style.width = cssW + 'px';
      canvas.style.height = cssH + 'px';
      const ctx = canvas.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      // 绘制主函数（闭包捕获所有数据）
      function draw() {
        ctx.clearRect(0, 0, cssW, cssH);
        const PAD = { l: 8, r: 62, t: 10, b: 22 };
        const plotW = cssW - PAD.l - PAD.r;
        const priceH = 320, volH = 96, indH = 104;
        const priceTop = PAD.t, priceBot = priceTop + priceH;
        const volTop = priceBot + 10, volBot = volTop + volH;
        const indTop = volBot + 10, indBot = indTop + indH;

        const start = view.start, count = view.count;
        const end = Math.min(agg.n, start + count);
        const cw = plotW / count;
        const bodyW = cw * 0.7;

        // 价格区间（含可见 MA / BOLL / 用户线 / 关键位）
        let pMin = Infinity, pMax = -Infinity;
        for (let i = start; i < end; i++) {
          if (agg.l[i] < pMin) pMin = agg.l[i];
          if (agg.h[i] > pMax) pMax = agg.h[i];
        }
        [ma5, ma10, ma20, ma60, ma120, ma250].forEach(function (ma) {
          if (!ma) return;
          for (let i = start; i < end; i++) if (ma[i] != null) { if (ma[i] < pMin) pMin = ma[i]; if (ma[i] > pMax) pMax = ma[i]; }
        });
        if (view.sub1 === 'BOLL' || view.sub2 === 'BOLL') {
          for (let i = start; i < end; i++) { if (boll.upper[i] != null && boll.upper[i] > pMax) pMax = boll.upper[i]; if (boll.lower[i] != null && boll.lower[i] < pMin) pMin = boll.lower[i]; }
        }
        // 用户线 / 关键位纳入范围
        view.lines.forEach(function (ln) {
          if (ln.type === 'trend') { [ln.p1[1], ln.p2[1]].forEach(function (v) { if (v < pMin) pMin = v; if (v > pMax) pMax = v; }); }
          else { if (ln.price < pMin) pMin = ln.price; if (ln.price > pMax) pMax = ln.price; }
        });
        const span = (pMax - pMin) || 1;
        pMin -= span * 0.04; pMax += span * 0.04;

        const xC = function (i) { return PAD.l + (i - start + 0.5) * cw; };
        const yP = function (v) { return priceTop + (1 - (v - pMin) / (pMax - pMin)) * priceH; };

        // 网格 + 右轴价格刻度
        ctx.strokeStyle = GRID; ctx.lineWidth = 1; ctx.fillStyle = AXIS; ctx.font = '10px sans-serif'; ctx.textAlign = 'left';
        const ticks = 5;
        for (let t = 0; t <= ticks; t++) {
          const v = pMin + (pMax - pMin) * t / ticks;
          const y = yP(v);
          ctx.beginPath(); ctx.moveTo(PAD.l, y); ctx.lineTo(PAD.l + plotW, y); ctx.stroke();
          ctx.fillText(cur + v.toFixed(2), PAD.l + plotW + 4, y + 3);
        }

        // 蜡烛
        for (let i = start; i < end; i++) {
          const x = xC(i);
          const up = agg.c[i] >= agg.o[i];
          ctx.strokeStyle = up ? UP : DOWN; ctx.fillStyle = up ? UP : DOWN;
          ctx.beginPath(); ctx.moveTo(x, yP(agg.h[i])); ctx.lineTo(x, yP(agg.l[i])); ctx.stroke();
          const yo = yP(agg.o[i]), yc = yP(agg.c[i]);
          const top = Math.min(yo, yc), bh = Math.max(1, Math.abs(yc - yo));
          ctx.fillRect(x - bodyW / 2, top, bodyW, bh);
        }

        // MA 叠加
        const maMap = { 5: ma5, 10: ma10, 20: ma20, 60: ma60, 120: ma120, 250: ma250 };
        MA_DEFS.forEach(function (m) {
          if (!view.mas[m]) return;
          tkPolyline(ctx, maMap[m], start, end, xC, yP, MA_COLORS[m], 1.3);
        });

        // 关键价位标注（近高/低）
        function keyLine(v, i, cls, label) {
          const y = yP(v);
          ctx.save();
          ctx.strokeStyle = cls === 'hi' ? UP : DOWN; ctx.setLineDash([4, 3]); ctx.lineWidth = 1;
          ctx.beginPath(); ctx.moveTo(PAD.l, y); ctx.lineTo(PAD.l + plotW, y); ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = cls === 'hi' ? UP : DOWN; ctx.font = '10px sans-serif'; ctx.textAlign = 'left';
          ctx.fillText(label + ' ' + cur + v.toFixed(2) + '（' + agg.dates[i] + '）', PAD.l + 4, y - 3);
          ctx.restore();
        }
        keyLine(key.hi, key.hiI, 'hi', '近高');
        keyLine(key.lo, key.loI, 'lo', '近低');

        // 用户绘制线
        view.lines.forEach(function (ln) {
          if (ln.type === 'trend') {
            const y1 = yP(ln.p1[1]), y2 = yP(ln.p2[1]);
            const x1 = xC(Math.max(start, Math.min(end - 1, ln.p1[0])));
            const x2 = xC(Math.max(start, Math.min(end - 1, ln.p2[0])));
            ctx.strokeStyle = '#2c3e50'; ctx.lineWidth = 1.4; ctx.setLineDash([6, 3]);
            ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke(); ctx.setLineDash([]);
          } else {
            const y = yP(ln.price);
            ctx.strokeStyle = ln.type === 'support' ? DOWN : UP; ctx.lineWidth = 1.2; ctx.setLineDash([5, 3]);
            ctx.beginPath(); ctx.moveTo(PAD.l, y); ctx.lineTo(PAD.l + plotW, y); ctx.stroke(); ctx.setLineDash([]);
            ctx.fillStyle = ln.type === 'support' ? DOWN : UP; ctx.font = '10px sans-serif'; ctx.textAlign = 'right';
            ctx.fillText((ln.type === 'support' ? '支撑 ' : '阻力 ') + cur + ln.price.toFixed(2), PAD.l + plotW - 2, y - 3);
          }
        });

        // 形态标记（金叉/死叉/背离）→ 价格区底部小三角
        patterns.forEach(function (p) {
          if (p.idx < start || p.idx >= end) return;
          const x = xC(p.idx), y = priceBot - 6;
          let col = p.type === 'gold' ? '#f1c40f' : p.type === 'dead' ? UP : p.type === 'topdiv' ? '#e67e22' : DOWN;
          ctx.fillStyle = col;
          ctx.beginPath(); ctx.moveTo(x, y - 6); ctx.lineTo(x - 4, y); ctx.lineTo(x + 4, y); ctx.closePath(); ctx.fill();
        });

        // 当前价横线
        if (curPrice != null) {
          const y = yP(curPrice);
          ctx.strokeStyle = '#555'; ctx.setLineDash([2, 2]); ctx.lineWidth = 1;
          ctx.beginPath(); ctx.moveTo(PAD.l, y); ctx.lineTo(PAD.l + plotW, y); ctx.stroke(); ctx.setLineDash([]);
          ctx.fillStyle = '#555'; ctx.textAlign = 'left'; ctx.font = '10px sans-serif';
          ctx.fillText('现价 ' + cur + curPrice.toFixed(2), PAD.l + plotW + 4, y + 3);
        }

        // ---- 成交量 ----
        let vMax = 0;
        for (let i = start; i < end; i++) if (agg.v[i] > vMax) vMax = agg.v[i];
        const yV = function (v) { return volTop + (1 - v / (vMax || 1)) * volH; };
        for (let i = start; i < end; i++) {
          const x = xC(i);
          const up = agg.c[i] >= agg.o[i];
          ctx.fillStyle = up ? 'rgba(231,76,60,0.55)' : 'rgba(39,174,96,0.55)';
          const h = (agg.v[i] / (vMax || 1)) * volH;
          ctx.fillRect(x - bodyW / 2, volBot - h, bodyW, h);
        }
        tkPolyline(ctx, vma5, start, end, xC, yV, '#e74c3c', 1);
        tkPolyline(ctx, vma10, start, end, xC, yV, '#4e9af1', 1);
        ctx.strokeStyle = GRID; ctx.beginPath(); ctx.moveTo(PAD.l, volTop); ctx.lineTo(PAD.l + plotW, volTop); ctx.stroke();
        ctx.fillStyle = AXIS; ctx.font = '10px sans-serif'; ctx.textAlign = 'left';
        ctx.fillText('VOL', PAD.l + 4, volTop + 12);
        ctx.fillText('量:' + (vMax ? (vMax / 1e4).toFixed(0) + '万手' : '—'), PAD.l + plotW + 4, volTop + 12);

        // ---- 副图指标（最多 2 个） ----
        const subs = [view.sub1, view.sub2].filter(function (x) { return x && x !== 'none'; });
        const panelH = indH / (subs.length || 1);
        subs.forEach(function (name, pi) {
          const top = indTop + pi * panelH;
          const bot = top + panelH;
          tkDrawIndicator(ctx, name, { macd: macd, rsi: rsi, kdj: kdj, boll: boll, agg: agg }, start, end, xC, top, bot, PAD, plotW, cur);
        });
        if (subs.length === 0) {
          ctx.fillStyle = AXIS; ctx.font = '11px sans-serif'; ctx.textAlign = 'center';
          ctx.fillText('未选择副图指标（工具栏可切换 MACD / RSI / KDJ / BOLL）', PAD.l + plotW / 2, indTop + indH / 2);
        }

        // ---- 底部日期轴 ----
        ctx.fillStyle = AXIS; ctx.font = '10px sans-serif'; ctx.textAlign = 'center';
        const xticks = 6;
        for (let t = 0; t <= xticks; t++) {
          const i = start + Math.round((count - 1) * t / xticks);
          if (i < start || i >= end) continue;
          const d = agg.dates[i] || '';
          ctx.fillText(d.length >= 10 ? d.slice(5) : d, xC(i), cssH - 6);
        }

        // ---- 十字光标 ----
        if (view.hover != null && view.hover >= start && view.hover < end) {
          const x = xC(view.hover);
          ctx.strokeStyle = '#888'; ctx.setLineDash([3, 3]); ctx.lineWidth = 1;
          ctx.beginPath(); ctx.moveTo(x, priceTop); ctx.lineTo(x, indBot); ctx.stroke(); ctx.setLineDash([]);
          // 当前价标签
          const hv = agg.c[view.hover];
          const y = yP(hv);
          ctx.strokeStyle = '#888'; ctx.beginPath(); ctx.moveTo(PAD.l, y); ctx.lineTo(PAD.l + plotW, y); ctx.stroke();
          tkTip(s, view, agg, { ma5: ma5, ma10: ma10, ma20: ma20, ma60: ma60, ma120: ma120, ma250: ma250, macd: macd, rsi: rsi, kdj: kdj, boll: boll, vma5: vma5, vma10: vma10 }, x, y, cur);
        }

        // 合成数据水印（仅当无真实行情、由 techkline 确定性合成时叠加）
        if (isSynth) {
          ctx.save();
          ctx.globalAlpha = 0.10;
          ctx.fillStyle = '#7A7368';
          ctx.font = 'bold 26px sans-serif';
          ctx.translate(cssW / 2, (priceTop + priceBot) / 2);
          ctx.rotate(-Math.PI / 7);
          ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          ctx.fillText('演示数据（合成）', 0, 0);
          ctx.restore();
        }
      }

      function tkPolyline(ctx, arr, start, end, xC, y, color, w) {
        if (!arr) return;
        ctx.strokeStyle = color; ctx.lineWidth = w || 1; ctx.beginPath();
        let started = false;
        for (let i = start; i < end; i++) {
          if (arr[i] == null || isNaN(arr[i])) { started = false; continue; }
          const x = xC(i), yv = y(arr[i]);
          if (!started) { ctx.moveTo(x, yv); started = true; } else ctx.lineTo(x, yv);
        }
        ctx.stroke();
      }

      function tkDrawIndicator(ctx, name, data, start, end, xC, top, bot, PAD, plotW, cur) {
        const h = bot - top;
        const agg = data.agg;
        ctx.strokeStyle = GRID; ctx.beginPath(); ctx.moveTo(PAD.l, top); ctx.lineTo(PAD.l + plotW, top); ctx.stroke();
        ctx.fillStyle = AXIS; ctx.font = '10px sans-serif'; ctx.textAlign = 'left';
        ctx.fillText(name, PAD.l + 4, top + 12);
        function scale(fn) {
          let mn = Infinity, mx = -Infinity;
          for (let i = start; i < end; i++) { const v = fn(i); if (v != null && !isNaN(v)) { if (v < mn) mn = v; if (v > mx) mx = v; } }
          if (!isFinite(mn)) { mn = 0; mx = 1; }
          const pad = (mx - mn) * 0.08 || 1; mn -= pad; mx += pad;
          return function (v) { return top + (1 - (v - mn) / (mx - mn)) * h; };
        }
        if (name === 'MACD') {
          const y = scale(function (i) { return data.macd.macd[i]; });
          for (let i = start; i < end; i++) {
            const v = data.macd.macd[i]; if (v == null) continue;
            const x = xC(i), yv = y(v);
            ctx.fillStyle = v >= 0 ? 'rgba(231,76,60,0.7)' : 'rgba(39,174,96,0.7)';
            const zero = y(0);
            ctx.fillRect(x - Math.max(0.5, (plotW / (end - start)) * 0.3), Math.min(yv, zero), Math.max(1, (plotW / (end - start)) * 0.6), Math.abs(yv - zero));
          }
          const yDif = scale(function (i) { return data.macd.dif[i]; });
          tkPolyline(ctx, data.macd.dif, start, end, xC, yDif, '#e74c3c', 1.2);
          tkPolyline(ctx, data.macd.dea, start, end, xC, yDif, '#4e9af1', 1.2);
        } else if (name === 'RSI') {
          const y = scale(function (i) { return data.rsi[i]; });
          ctx.strokeStyle = '#ccc'; ctx.setLineDash([3, 3]);
          [30, 70].forEach(function (lv) { const yy = y(lv); ctx.beginPath(); ctx.moveTo(PAD.l, yy); ctx.lineTo(PAD.l + plotW, yy); ctx.stroke(); });
          ctx.setLineDash([]);
          tkPolyline(ctx, data.rsi, start, end, xC, y, '#8e44ad', 1.4);
        } else if (name === 'KDJ') {
          const y = scale(function (i) { return data.kdj.j[i]; });
          tkPolyline(ctx, data.kdj.k, start, end, xC, y, '#e74c3c', 1.1);
          tkPolyline(ctx, data.kdj.d, start, end, xC, y, '#4e9af1', 1.1);
          tkPolyline(ctx, data.kdj.j, start, end, xC, y, '#16a085', 1.1);
        } else if (name === 'BOLL') {
          const y = scale(function (i) { return data.boll.upper[i]; });
          tkPolyline(ctx, data.boll.upper, start, end, xC, y, 'rgba(231,76,60,0.8)', 1);
          tkPolyline(ctx, data.boll.mid, start, end, xC, y, '#555', 1.2);
          tkPolyline(ctx, data.boll.lower, start, end, xC, y, 'rgba(39,174,96,0.8)', 1);
        }
      }

      function tkTip(s, view, agg, ind, x, y, cur) {
        const i = view.hover;
        const tip = document.getElementById('tkTip');
        if (!tip) return;
        const d = agg.dates[i] || '';
        const rows = [
          ['日期', d],
          ['开', cur + agg.o[i].toFixed(2)], ['高', cur + agg.h[i].toFixed(2)],
          ['低', cur + agg.l[i].toFixed(2)], ['收', cur + agg.c[i].toFixed(2)],
          ['涨跌幅', ((agg.c[i] / agg.o[i] - 1) * 100).toFixed(2) + '%'],
          ['量', (agg.v[i] / 1e4).toFixed(1) + '万手']
        ];
        const maDefs = [5, 10, 20, 60, 120, 250];
        let maTxt = '';
        maDefs.forEach(function (m) {
          if (!view.mas[m]) return;
          const v = ind['ma' + m][i];
          if (v != null) maTxt += 'MA' + m + ' ' + v.toFixed(2) + '　';
        });
        let subTxt = '';
        [view.sub1, view.sub2].forEach(function (nm) {
          if (!nm || nm === 'none') return;
          if (nm === 'MACD') subTxt += 'DIF ' + (ind.macd.dif[i] != null ? ind.macd.dif[i].toFixed(2) : '—') + ' / DEA ' + (ind.macd.dea[i] != null ? ind.macd.dea[i].toFixed(2) : '—') + '　';
          if (nm === 'RSI') subTxt += 'RSI ' + (ind.rsi[i] != null ? ind.rsi[i].toFixed(1) : '—') + '　';
          if (nm === 'KDJ') subTxt += 'K ' + (ind.kdj.k[i] != null ? ind.kdj.k[i].toFixed(1) : '—') + ' / D ' + (ind.kdj.d[i] != null ? ind.kdj.d[i].toFixed(1) : '—') + '　';
          if (nm === 'BOLL') subTxt += 'UB ' + (ind.boll.upper[i] != null ? ind.boll.upper[i].toFixed(2) : '—') + ' / LB ' + (ind.boll.lower[i] != null ? ind.boll.lower[i].toFixed(2) : '—') + '　';
        });
        tip.style.display = 'block';
        tip.style.left = (x + 14 > cssW - 180 ? x - 184 : x + 14) + 'px';
        tip.style.top = Math.max(8, y - 10) + 'px';
        tip.innerHTML = '<div class="tk-tip-row"><b>' + d + '</b></div>' +
          rows.slice(1).map(function (r) { return '<div class="tk-tip-row">' + r[0] + '：' + r[1] + '</div>'; }).join('') +
          (maTxt ? '<div class="tk-tip-row tk-tip-ma">' + maTxt + '</div>' : '') +
          (subTxt ? '<div class="tk-tip-row tk-tip-sub">' + subTxt + '</div>' : '');
      }

      function tkRenderChip(chip, curPrice, cur) {
        const maxPct = Math.max.apply(null, chip.distribution.map(function (d) { return d.pct; })) || 1;
        const bars = chip.distribution.map(function (d) {
          const isCost = Math.abs(d.price - chip.avgCost) < (chip.hi - chip.lo) / 80;
          const col = d.price <= curPrice ? 'rgba(231,76,60,0.8)' : 'rgba(39,174,96,0.8)';
          return '<div class="tk-chip-row" title="' + cur + d.price + '，占比' + d.pct + '%">' +
            '<span class="tk-chip-price">' + d.price.toFixed(2) + '</span>' +
            '<span class="tk-chip-bar" style="width:' + (d.pct / maxPct * 100).toFixed(1) + '%;background:' + col + (isCost ? ';box-shadow:0 0 0 1px #f1c40f' : '') + '"></span>' +
            '<span class="tk-chip-pct">' + d.pct.toFixed(1) + '%</span>' +
            '</div>';
        }).join('');
        const profitCls = chip.profitPct >= 50 ? 'tk-chip-up' : 'tk-chip-down';
        return '<div class="panel-card-title">筹码分布（近' + chip.distribution.length + '档）</div>' +
          '<div class="tk-chip-summary">' +
          '<span class="' + profitCls + '">获利盘 ' + chip.profitPct + '%</span>' +
          '<span class="' + (chip.profitPct >= 50 ? 'tk-chip-down' : 'tk-chip-up') + '">套牢盘 ' + chip.trappedPct + '%</span>' +
          '<span>平均成本 ' + cur + chip.avgCost.toFixed(2) + '</span>' +
          (curPrice > chip.avgCost ? '<span class="tk-chip-up">现价高于成本（偏强）</span>' : '<span class="tk-chip-down">现价低于成本（偏弱）</span>') +
          '</div>' +
          '<div class="tk-chip-bars">' + bars + '</div>';
      }

      function tkRenderLegend(view, mas) {
        const defs = [5, 10, 20, 60, 120, 250];
        return defs.map(function (m) {
          const v = mas['ma' + m];
          const dim = view.mas[m] ? '' : ' style="opacity:.35"';
          return '<span class="tk-leg"' + dim + '><span class="tk-leg-dot" style="background:' + MA_COLORS[m] + '"></span>MA' + m + ' ' + (v != null ? v.toFixed(2) : '—') + '</span>';
        }).join('');
      }

      // ---- 事件绑定 ----
      // 工具栏
      el.querySelectorAll('.tk-btn[data-period]').forEach(function (b) {
        b.addEventListener('click', function () {
          view.period = b.getAttribute('data-period');
          view.start = null; view.count = null; // 重置可见窗口
          tkRender(s);
        });
      });
      el.querySelectorAll('.tk-ma-btn').forEach(function (b) {
        b.addEventListener('click', function () {
          const m = +b.getAttribute('data-ma');
          view.mas[m] = !view.mas[m];
          tkRender(s);
        });
      });
      el.querySelectorAll('.tk-sel[data-sub]').forEach(function (sel) {
        sel.addEventListener('change', function () {
          const which = sel.getAttribute('data-sub');
          view[which] = sel.value;
          tkRender(s);
        });
      });

      // 滚轮缩放
      canvas.addEventListener('wheel', function (e) {
        e.preventDefault();
        const factor = e.deltaY > 0 ? 1.15 : 0.87;
        let newCount = Math.round(view.count * factor);
        newCount = Math.max(20, Math.min(agg.n, newCount));
        const center = view.start + view.count / 2;
        view.start = Math.max(0, Math.min(agg.n - newCount, Math.round(center - newCount / 2)));
        view.count = newCount;
        draw();
      }, { passive: false });

      // 拖拽平移
      canvas.addEventListener('mousedown', function (e) {
        view.drag = { x: e.offsetX, start: view.start };
        view.pendingTrend = null;
      });
      canvas.addEventListener('mousemove', function (e) {
        const rect = canvas.getBoundingClientRect();
        const x = e.clientX - rect.left;
        // 映射 x → candle index
        const PAD = { l: 8, r: 62 };
        const plotW = cssW - PAD.l - PAD.r;
        const cw = plotW / view.count;
        let idx = view.start + Math.floor((x - PAD.l) / cw);
        idx = Math.max(view.start, Math.min(view.start + view.count - 1, idx));
        view.hover = idx;
        if (view.drag) {
          const delta = Math.round((e.offsetX - view.drag.x) / cw);
          let ns = view.drag.start - delta;
          ns = Math.max(0, Math.min(agg.n - view.count, ns));
          view.start = ns;
        }
        draw();
      });
      canvas.addEventListener('mouseleave', function () { view.hover = null; view.drag = null; const tip = document.getElementById('tkTip'); if (tip) tip.style.display = 'none'; draw(); });
      canvas.addEventListener('mouseup', function () { view.drag = null; });

      // 右键菜单：绘制线
      canvas.addEventListener('contextmenu', function (e) {
        e.preventDefault();
        const rect = canvas.getBoundingClientRect();
        const x = e.clientX - rect.left, y = e.clientY - rect.top;
        const PAD = { l: 8, r: 62, t: 10 };
        const plotW = cssW - PAD.l - PAD.r;
        const priceH = 320;
        const cw = plotW / view.count;
        let idx = view.start + Math.floor((x - PAD.l) / cw);
        idx = Math.max(0, Math.min(agg.n - 1, idx));
        const pMinT = (function () { // 复用 draw 中的范围近似：用可见区间重算
          let mn = Infinity, mx = -Infinity;
          for (let i = view.start; i < Math.min(agg.n, view.start + view.count); i++) { if (agg.l[i] < mn) mn = agg.l[i]; if (agg.h[i] > mx) mx = agg.h[i]; }
          return { mn: mn, mx: mx };
        })();
        const span = (pMinT.mx - pMinT.mn) || 1;
        const price = pMinT.mn + (1 - (y - PAD.t) / priceH) * span;
        const menu = document.getElementById('tkMenu');
        menu.style.display = 'block';
        menu.style.left = (x + 6) + 'px';
        menu.style.top = (y + 6) + 'px';
        menu.innerHTML =
          '<div class="tk-menu-title">绘制（' + agg.dates[idx] + '）</div>' +
          '<div class="tk-menu-item" data-act="support">＋支撑线 @' + cur + price.toFixed(2) + '</div>' +
          '<div class="tk-menu-item" data-act="resistance">＋阻力线 @' + cur + price.toFixed(2) + '</div>' +
          '<div class="tk-menu-item" data-act="trend">＋趋势线（点两点）</div>' +
          '<div class="tk-menu-item tk-menu-del" data-act="clear">清除全部绘制线</div>';
        menu.querySelectorAll('.tk-menu-item').forEach(function (it) {
          it.addEventListener('click', function () {
            const act = it.getAttribute('data-act');
            if (act === 'support' || act === 'resistance') {
              view.lines.push({ type: act, price: +price.toFixed(3) });
              tkSaveLines(sym, view.lines);
            } else if (act === 'trend') {
              if (!view.pendingTrend) { view.pendingTrend = [idx, +price.toFixed(3)]; }
              else {
                view.lines.push({ type: 'trend', p1: view.pendingTrend, p2: [idx, +price.toFixed(3)] });
                view.pendingTrend = null; tkSaveLines(sym, view.lines);
              }
            } else if (act === 'clear') { view.lines = []; tkSaveLines(sym, view.lines); }
            menu.style.display = 'none';
            draw();
          });
        });
      });
      // 点击空白处关闭菜单
      canvas.addEventListener('click', function () { const m = document.getElementById('tkMenu'); if (m) m.style.display = 'none'; });

      draw();
    }
  }

})(typeof globalThis !== 'undefined' ? globalThis
  : (typeof window !== 'undefined' ? window
  : (typeof global !== 'undefined' ? global : this)));
