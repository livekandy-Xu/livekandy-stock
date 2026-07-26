// ============= DETAIL TABS · 技术面 / 基本面 / 情绪面 =============
// 纯加法扩展：本文件在 detail.js 之后加载，通过"运行时包装"在不改动 detail.js 任何逻辑的前提下，
// 为详情页注入 4 个 Tab（买卖测算 / 技术面 / 基本面 / 情绪面）。
// 关键不变量：Tab 切换只做 display 显隐 + scrollTop=0，买卖测算面板 (trade) 永不因 Tab 切换而重渲染，
// 因此输入值 / 模式 / reset 状态全部保留。
//
// v1（增量升级）：
//   - 技术面：真实 K线（内联 SVG 手绘）+ MA5/10/20 叠加 + RSI/MACD/KDJ 真实指标 + 周期切换；
//             成交量 / 买卖资金为结构化占位（预留槽位）。
//   - 基本面：真实核心估值卡 + 六关财报质量（A股真实 / 港股灰卡）+ 六关联动（复用 calcSixGate/calcIntrinsicValues）
//             + 真实分红回报；行业 / 政策为结构化占位。
//   - 情绪面：结构化占位（保留专业骨架 + 数据源槽位 s.news / s.heat），不编造假数字。

// 当前激活的详情 Tab：'trade' | 'tech' | 'fund' | 'sent'
let currentDetailTab = 'trade';

// 技术面当前周期：'1m'(≈21) | '1y'(≈250) | 'all' | 'week' | 'month'，默认近1年
let currentTechPeriod = '1y';

// ---- 运行时包装 showDetail / renderDetail（detail.js 零改动） ----
const _origShowDetail = showDetail;
showDetail = function (id) {
  currentDetailTab = 'trade'; // 从列表/总览点进任意股，默认停在买卖测算
  _origShowDetail(id);
};

const _origRenderDetail = renderDetail;
renderDetail = function () {
  _origRenderDetail(); // 原逻辑零改动：重建 #mainContent 为完整买卖测算内容，并调用 updateCalculations(s)
  injectDetailTabs();  // 读 #mainContent 原内容 → 重排为 Tab 栏 + 4 个 pane → 按 currentDetailTab 显隐
};

// ============= MOCK 数据（仅买卖资金占位 + 降级参考，其余面板已真实化） =============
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

// ============= Tab 注入与切换 =============
// 读 #mainContent 原内容 → 重排为 Tab 栏 + 4 个 pane（原内容包进 #tab-trade，其余 3 个空 pane）→ 按 currentDetailTab 显隐
function injectDetailTabs() {
  const mainEl = document.getElementById('mainContent');
  if (!mainEl) return;
  const s = allStocks.find(x => x.id === currentStockId);
  if (!s) return;

  // 1) 抓取 _origRenderDetail 写好的完整买卖测算内容
  const tradeHTML = mainEl.innerHTML;

  // 2) 重排为 Tab 栏 + 4 个 pane
  mainEl.innerHTML =
    '<div id="detailTabBar">' + renderDetailTabBar(currentDetailTab) + '</div>' +
    '<div id="tab-trade" class="detail-tab-pane">' + tradeHTML + '</div>' +
    '<div id="tab-tech" class="detail-tab-pane"></div>' +
    '<div id="tab-fund" class="detail-tab-pane"></div>' +
    '<div id="tab-sent" class="detail-tab-pane"></div>';

  // 3) 按当前 Tab 显隐（非 trade 时惰性渲染对应面板）
  showDetailPane(currentDetailTab, s);
  // 4) 将 SOTP 情景测算 + 未来 SOTP 并入「买卖测算」Tab（与原始买卖测算面板共存）
  const tradePane = document.getElementById('tab-trade');
  if (tradePane && typeof bsRenderFragment === 'function') {
    tradePane.insertAdjacentHTML('beforeend', bsRenderFragment(s));
  }
}

// 4 个 Tab 按钮。技术面/基本面/情绪面带"示例"角标（P0 保留，v1 内部卡片已真实化/结构化）。
function renderDetailTabBar(active) {
  const tabs = [
    { key: 'trade', label: '买卖测算', example: false },
    { key: 'tech', label: '技术面', example: false },
    { key: 'fund', label: '基本面', example: false },
    { key: 'sent', label: '情绪面', example: false }
  ];
  return tabs.map(t => {
    const cls = 'detail-tab-btn' + (t.key === active ? ' active' : '');
    const badge = t.example ? '<span class="example-badge">示例</span>' : '';
    return '<div class="' + cls + '" data-tab="' + t.key + '" onclick="switchDetailTab(\'' + t.key + '\')">' +
      t.label + badge + '</div>';
  }).join('');
}

// 切换 Tab：设置全局状态 → 显隐 pane → 非 trade 渲染对应面板 → 滚动归零。
// 注意：切回 trade 时【绝不】重渲染买卖测算面板，仅 display 切换 + scrollTop=0，输入/模式/reset 状态全部保留。
function switchDetailTab(tab) {
  currentDetailTab = tab;
  const s = allStocks.find(x => x.id === currentStockId);
  if (!s) return;
  showDetailPane(tab, s);
}

// 按 tab 显隐 pane，并在非 trade 时渲染面板（每次切换都重渲染，开销可忽略、无状态）。
function showDetailPane(tab, s) {
  // Tab 按钮 active 态
  const bar = document.getElementById('detailTabBar');
  if (bar) {
    bar.querySelectorAll('.detail-tab-btn').forEach(btn => {
      btn.classList.toggle('active', btn.getAttribute('data-tab') === tab);
    });
  }
  // pane 显隐
  ['trade', 'tech', 'fund', 'sent'].forEach(t => {
    const pane = document.getElementById('tab-' + t);
    if (pane) pane.classList.toggle('active', t === tab);
  });
  // 非 trade：惰性渲染（trade 永不在此重渲染，状态由 DOM 直接保留）
  if (tab === 'tech') renderTechPanel(s);
  else if (tab === 'fund') renderFundamentalPanel(s);
  else if (tab === 'sent') renderSentimentPanel(s);
  // 滚动归零
  const main = document.querySelector('.main');
  if (main) main.scrollTop = 0;
}

// ============= 统一占位卡 =============
// 标题 + "示例"角标 + 主体。主体为空 (empty=true) 时统一呈"示例数据·待接入"灰色占位。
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
function renderSectionNav(navId, items) {
  return '<nav class="detail-nav detail-nav--pane" id="' + navId + '">' +
    items.map(function (it) {
      return '<a href="javascript:void(0)" data-target="' + it[0] + '" onclick="scrollToSection(\'' + it[0] + '\')">' + it[1] + '</a>';
    }).join('') + '</nav><div class="detail-nav-spacer"></div>';
}

const TECH_NAV_ITEMS = [
  ['techGauge', '评估'], ['techKline', 'K线'], ['techCapital', '资金'], ['techSignals', '信号'],
  ['techPriceFund', '价格vs营收'], ['techPriceInd', '价格vs通胀'], ['techGrowth', '行业增速'],
  ['industryTrendBox', '行业景气'], ['kpiStripBox', 'KPI'], ['fundFlowBox', '资金面']
];
const FUND_NAV_ITEMS = [
  ['fundOverview', '①概况估值'], ['fundTrend', '②营收趋势'], ['fundMetrics', '③财务指标'],
  ['fundQuote', '④行情资金'], ['fundIndustry', '⑤同业行业'], ['fundHighRisk', '⑥亮点风险'],
  ['fundDeep', '⑧深度研究'], ['fundVerdict', '⑦综合评价']
];
const SENT_NAV_ITEMS = [
  ['sentOverview', '概览'], ['sentRadar', '雷达'], ['sentHeat', '热度'], ['sentNews', '新闻'],
  ['sentReports', '研报'], ['sentEvents', '事件'], ['sentCeleb', '名人'], ['sentMgmt', '管理层']
];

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
function fmtMoney(v, cur) {
  cur = cur || '¥';
  if (v == null || isNaN(v)) return '—';
  const a = Math.abs(v);
  if (a >= 1e8) return cur + (v / 1e8).toFixed(2) + '亿';
  if (a >= 1e4) return cur + (v / 1e4).toFixed(2) + '万';
  return cur + Math.round(v);
}

// 成交量迷你柱状（vol=[{date,vol(手)}] → 内联 SVG，底部对齐）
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
    '<div class="cap-sub-label">样本内相对位置（项目内置 14 只 A 股真实指标分位）</div>' +
    cmp +
    '<div class="note">分位基于 allStocks 真实 pe_ttm / sixgate 计算，反映个股在样本中的相对贵贱/强弱，非全市场分位。</div>' +
  '</div>';
}

// 计算样本（allStocks）关键指标分布，供同业横向对比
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
function renderSentimentPanel(s) {
  var el = document.getElementById('tab-sent');
  if (!el) return;
  var ss = computeSentScore(s);
  var dims = ss.dims || [];
  var sd = ss.sd;
  var mgmtList = getManagementSpeeches(s.symbol);
  // 无数据降级
  if (!dims.length && !sd.news.length && !sd.reports.length && !sd.celebrity.length && !sd.heat && !mgmtList.length) {
    el.innerHTML = '<div class="section-title">情绪面</div>' +
      renderPlaceholderCard('市场情绪与舆论聚合', '<div class="placeholder-empty">数据·待接入</div>', {});
    return;
  }

  // 1. 情绪概览：综合分 + 温度计 + 30天趋势 + 用户个人判断
  var sent = sd.sentiment || { level: '中性', score: ss.score, trend: [] };
  var judge = opUserJudgement(s, sd);
  var lvlCls = ss.score >= 60 ? 'op-lvl-bull' : ss.score <= 40 ? 'op-lvl-bear' : 'op-lvl-mid';
  var overviewHTML =
    '<div class="panel-card" id="sentOverview"><div class="panel-card-title">情绪概览</div>' +
      '<div class="sent-overview-top">' +
        '<div class="sent-score-big ' + lvlCls + '">' + ss.score + '</div>' +
        '<div class="sent-overview-right">' +
          opThermoBar(ss.score, ss.score >= 60 ? '乐观' : ss.score <= 40 ? '悲观' : '中性') +
          '<div class="op-gauge-meta"><span class="op-level ' + lvlCls + '">' + opEsc(ss.label) + '</span></div>' +
        '</div>' +
      '</div>' +
      '<div class="cap-sub-label">近 30 天情绪趋势</div>' +
      renderOpinionTrendSVG(sent.trend && sent.trend.length ? sent.trend : []) +
      '<div class="cap-sub-label">我的个人判断</div>' +
      '<div class="op-judge ' + judge.cls + '">' + opEsc(judge.text) + '</div>' +
      (judge.has ? opThermoBar(judge.score, judge.score >= 60 ? '乐观' : judge.score <= 40 ? '悲观' : '中性') : '') +
    '</div>';

  // 1b. 我的情绪 / 舆论记录（手动录入：整体研判 + 自由备注，纳入综合情绪评分）
  var ov = s.opinion || {};
  var mSent = ov.manualSentiment || null;
  var mNote = ov.manualNote || '';
  var mAt = ov.manualAt || null;
  var mScore = (mSent === '利好') ? 80 : (mSent === '利空') ? 20 : (mSent === '中性') ? 50 : null;
  var manualMarks = ['利好', '利空', '中性'].map(function (m) {
    var active = mSent === m ? ' active' : '';
    var c = m === '利好' ? 'op-mk-bull' : m === '利空' ? 'op-mk-bear' : 'op-mk-mid';
    return '<span class="op-mark-btn ' + c + active + '" onclick="setManualSentiment(\'' + s.symbol + '\',\'' + m + '\')">' + m + '</span>';
  }).join('');
  var manualHTML =
    '<div class="panel-card" id="sentManual"><div class="panel-card-title">我的情绪 / 舆论记录 <span class="src-tag">手动录入</span></div>' +
      '<div class="cap-sub-label">手动研判（纳入综合情绪评分）</div>' +
      '<div class="op-news-marks">' + manualMarks + '</div>' +
      (mScore != null ? '<div class="cap-sub-label">手动情绪分：' + mScore + ' / 100' + (mAt ? ' · 记录于 ' + opEsc(mAt) : '') + '</div>' : '') +
      '<div class="cap-sub-label">舆论备注（自由文本，仅本地保存）</div>' +
      '<textarea id="manualNote_' + s.symbol + '" class="op-note-area" placeholder="例如：雪球大V看多业绩修复；机构调研反馈订单饱满；港股通减持明显…" onblur="setManualNote(\'' + s.symbol + '\', this.value)">' + opEsc(mNote) + '</textarea>' +
      '<div class="op-note-hint">备注仅保存在本地（localStorage / user_data.json），不会上传；刷新或重启后保留。</div>' +
    '</div>';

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
    // 雪球/股吧帖子量（样本数据，非真实源，明确标注）
    if (hd.xueqiu) { heatHTML += '<div class="cap-sub-label">雪球帖子量（近30天·样本） <span class="src-tag sample">样本</span></div>' + renderOpinionTrendSVG(hd.xueqiu); }
    if (hd.guba) { heatHTML += '<div class="cap-sub-label">东方财富股吧帖子量（近30天·样本） <span class="src-tag sample">样本</span></div>' + renderOpinionTrendSVG(hd.guba); }
    // 小红书 / 抖音 / 百度 社媒平台热度（真实快照·非实时；无免费接口则待接入，见 social_data.js）
    // 注意：键名须与 social_data.js 的 schema 对齐（xiaohongshu / douyin / baidu）
    heatHTML += renderSocialPlatformCard('小红书', 'xhs', sd.social && sd.social.xiaohongshu);
    heatHTML += renderSocialPlatformCard('抖音', 'dy', sd.social && sd.social.douyin);
    heatHTML += renderSocialPlatformCard('百度', 'bd', sd.social && sd.social.baidu);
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
  var newsHTML = '<div class="panel-card" id="sentNews"><div class="panel-card-title">相关新闻</div>' +
    (newsItems || '<div class="placeholder-empty sm">待接入新闻源</div>') + '</div>';

  // 5. 研报摘要
  var reportItems = (sd.reports || []).slice().sort(function (a, b) { return (b.date || '').localeCompare(a.date || ''); }).map(function (r) {
    return '<div class="op-report-item"><div class="op-report-head"><span class="op-rating ' + opRatingClass(r.rating) + '">' + opEsc(r.rating) + '</span>' +
      '<span class="op-report-title">' + opEsc(r.title) + '</span></div>' +
      '<div class="op-report-meta">机构：' + opEsc(r.broker) + ' · 目标价：' + (r.target_price != null ? '¥' + r.target_price : '—') + ' · ' + opEsc(r.date) + '</div>' +
      '<div class="op-report-sum">' + opEsc(r.summary || '') + '</div></div>';
  }).join('');
  var reportHTML = '<div class="panel-card" id="sentReports"><div class="panel-card-title">研报摘要（近 30 天）</div>' +
    (reportItems || '<div class="placeholder-empty sm">待接入券商研报</div>') + '</div>';

  // 6. 舆论事件标注
  var eventItems = (sd.events || []).slice().sort(function (a, b) { return (b.date || '').localeCompare(a.date || ''); }).map(function (e) {
    var sev = e.severity === 'high' ? 'op-ev-high' : 'op-ev-mid';
    return '<div class="op-event-item ' + sev + '"><span class="op-event-date">' + opEsc(e.date) + '</span>' +
      '<span class="op-event-type">' + opEsc(e.type) + '</span>' +
      '<span class="op-event-title">' + opEsc(e.title) + '</span></div>';
  }).join('');
  var eventHTML = '<div class="panel-card" id="sentEvents"><div class="panel-card-title">舆论事件标注</div>' +
    (eventItems || '<div class="placeholder-empty sm">暂无重大舆论事件</div>') + '</div>';

  // 7. 关联名人言论（样本 + 名人模块关联）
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
  var celebHTML = '<div class="panel-card" id="sentCeleb"><div class="panel-card-title">关联名人言论<span class="example-badge">来自名人模块</span></div>' +
    aggHTML + (celebItems || '<div class="placeholder-empty sm">暂无关联到该股票的名人观点</div>') + '</div>';

  // 8. 公司管理层公开言论（数据：window.MANAGEMENT_SPEECHES）
  var mgmtHTML = renderManagementSpeeches(s, mgmtList);

  el.innerHTML = renderSectionNav('sentNav', SENT_NAV_ITEMS) +
    '<div class="section-title">情绪面</div>' +
    overviewHTML + manualHTML + radarHTML + heatHTML + newsHTML + reportHTML + eventHTML + celebHTML + mgmtHTML;
  initDetailNavSpy('sentNav', SENT_NAV_ITEMS);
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
function setManualSentiment(symbol, val) {
  var s = null;
  if (typeof allStocks !== 'undefined') s = allStocks.find(function (x) { return x.symbol === symbol; });
  if (!s) return;
  if (!s.opinion) s.opinion = {};
  if (s.opinion.manualSentiment === val) {
    delete s.opinion.manualSentiment;
    delete s.opinion.manualScore;
  } else {
    s.opinion.manualSentiment = val;
    s.opinion.manualScore = val === '利好' ? 80 : val === '利空' ? 20 : 50;
    s.opinion.manualAt = new Date().toISOString().slice(0, 10);
  }
  if (typeof saveFullData === 'function') saveFullData(s);
  renderSentimentPanel(s);
}

// 手动录入舆论备注（自由文本），失焦即持久化
function setManualNote(symbol, val) {
  var s = null;
  if (typeof allStocks !== 'undefined') s = allStocks.find(function (x) { return x.symbol === symbol; });
  if (!s) return;
  if (!s.opinion) s.opinion = {};
  s.opinion.manualNote = val;
  if (!s.opinion.manualAt) s.opinion.manualAt = new Date().toISOString().slice(0, 10);
  if (typeof saveFullData === 'function') saveFullData(s);
  // 不重渲染：textarea 已失焦，避免跳动；备注已写入状态，下次渲染自动体现
}

// （原 renderOpinionPanel 已合并至 renderSentimentPanel —— 2026-07-19 情绪面/舆论面合并）

