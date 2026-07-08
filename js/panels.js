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
  kline: { note: '示例K线·待接入', period: '日', periods: ['日', '周', '月'], ma: [5, 10, 20], hasVolume: true },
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
}

// 4 个 Tab 按钮。技术面/基本面/情绪面带"示例"角标（P0 保留，v1 内部卡片已真实化/结构化）。
function renderDetailTabBar(active) {
  const tabs = [
    { key: 'trade', label: '买卖测算', example: false },
    { key: 'tech', label: '技术面', example: true },
    { key: 'fund', label: '基本面', example: true },
    { key: 'sent', label: '情绪面', example: true }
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
  const badge = o.badge === false ? '' : '<span class="example-badge">示例</span>';
  let body;
  if (o.empty === true || (o.empty !== false && !bodyHTML)) {
    body = '<div class="placeholder-empty">示例数据·待接入</div>';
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
    : '<div class="flow-fill" style="width:' + pct + '%;background:' + (color || '#4e9af1') + '"></div>';
  return '<div class="flow-row">' +
    '<span class="flow-label">' + label + '</span>' +
    '<div class="flow-track">' + fill + '</div>' +
    '<span class="flow-val">' + (pct === null ? '示例' : pct + '%') + '</span>' +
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
  return '<div class="skel-mini"><span class="skel-cap">' + (caption || '示例') + '</span></div>';
}

// 财报指标占位（含同比箭头占位）
function renderMetricPlaceholder(label, m) {
  const val = (m && m.val != null) ? m.val : '示例数据·待接入';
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

  // MA 折线（跳过 null，分段绘制）
  let maSvg = '';
  const maDefs = opts.ma ? [['ma5', opts.ma.ma5, '#e74c3c'], ['ma10', opts.ma.ma10, '#27ae60'], ['ma20', opts.ma.ma20, '#4e9af1']] : [];
  maDefs.forEach(def => {
    const arr = def[1];
    if (!Array.isArray(arr)) return;
    let seg = [];
    for (let i = 0; i < arr.length; i++) {
      const v = arr[i];
      if (v == null || isNaN(v)) { if (seg.length) { maSvg += maPoly(seg, def[2]); seg = []; } }
      else seg.push(x(i).toFixed(1) + ',' + y(v).toFixed(1));
    }
    if (seg.length) maSvg += maPoly(seg, def[2]);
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
    xLabels +
    '</svg>';
}

function maPoly(seg, color) {
  return '<polyline points="' + seg.join(' ') + '" fill="none" stroke="' + color + '" stroke-width="1.2" opacity="0.9"/>';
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

// 技术面入口（由 showDetailPane 调用，读 currentTechPeriod）
function renderTechPanel(s) {
  const el = document.getElementById('tab-tech');
  if (!el) return;
  const klineHTML = renderTechKline(s);
  const capitalHTML = renderCapitalCard(s);
  el.innerHTML =
    '<div class="section-title">技术面</div>' +
    '<div id="techKline">' + klineHTML + '</div>' +
    '<div id="techCapital">' + capitalHTML + '</div>';
}

// 内部：K线区 + 指标卡（周期切换时仅重绘此块）
function renderTechKline(s) {
  const ph = s.price_history;
  if (!ph || !Array.isArray(ph.closes) || ph.closes.length < 2) {
    return '<div class="panel-card"><div class="panel-card-title">K线走势</div>' +
      '<div class="placeholder-empty">暂无历史数据，K线无法绘制</div></div>' +
      '<div class="kline-volume"><div class="cap-sub-label">成交量（副图）</div>' +
      '<div class="placeholder-empty sm">成交量·待接入（预留 price_history.volumes 字段）</div></div>';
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
      '<div class="placeholder-empty sm">成交量·待接入</div></div>'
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
    // 灰卡：保留"待接入数据源"骨架；港股北向显 "—"（与 v1 一致）；MOCK 仅作降级骨架
    const c = MOCK_TECH.capital;
    return renderPlaceholderCard('买卖资金分析',
      '<div class="cap-row"><span class="cap-label">主力资金净流入</span>' +
        '<span class="cap-val placeholder-text">待接入数据源</span></div>' +
      '<div class="cap-sub"><div class="cap-sub-label">近5日主力净流入</div>' +
        renderSkeletonBars(c.last5Bars.length, '待接入') + '</div>' +
      '<div class="cap-row"><span class="cap-label">北向资金（陆股通）</span>' +
        '<span class="cap-val">' + (isHK ? '—' : '待接入数据源') + '</span></div>' +
      '<div class="cap-sub"><div class="cap-sub-label">资金流向占比（超大 / 大 / 中 / 小单）</div>' +
        renderPercentBar('超大单', c.flows.super) +
        renderPercentBar('大单', c.flows.big) +
        renderPercentBar('中单', c.flows.mid) +
        renderPercentBar('小单', c.flows.small) + '</div>' +
      '<div class="cap-row"><span class="cap-label">量价关系</span>' +
        '<span class="cap-val"><span class="price-vol-tag">待接入</span></span></div>' +
      '<div class="cap-sub-label">数据槽位：s.capital_flow（陆股通 / 主力资金，待接入）</div>',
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
      renderPercentBar('中单', pct[2], '#4e9af1') +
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
    const fill = (idx === n - 1) ? '#4e9af1' : '#9bbce0';
    bars += '<rect x="' + (idx * bw + bw * 0.1).toFixed(1) + '" y="' + y.toFixed(1) +
      '" width="' + (bw * 0.8).toFixed(1) + '" height="' + h.toFixed(1) + '" fill="' + fill + '"/>';
  });
  return '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" preserveAspectRatio="none" class="tech-vol-svg">' + bars + '</svg>';
}

// ============================================================================
// v1 基本面面板（真实估值 + 六关财报质量 + 六关联动 + 分红 + 行业/政策占位）
// ============================================================================

function renderFundamentalPanel(s) {
  const el = document.getElementById('tab-fund');
  if (!el) return;
  const cur = s.currency || '¥';
  const isHK = isHKStock(s);

  const valuationHTML = renderValuationCard(s, cur, isHK);

  const six = calcSixGate(s); // 复用，不重算
  const financialsHTML = six.noData
    ? '<div class="panel-card"><div class="panel-card-title">财报质量（六关）</div>' +
      '<div class="placeholder-empty">六关财务数据缺失（港股 / 未拉取），财报质量卡暂不可渲染</div></div>'
    : renderSixgateQualityCard(six, cur);

  const linkageHTML = renderLinkageCard(s, six, cur);
  const dividendHTML = renderDividendCard(s, cur, isHK);

  const industryHTML = renderIndustryPlaceholder(s);
  const policyHTML = renderPolicyPlaceholder(s);

  el.innerHTML =
    '<div class="section-title">基本面</div>' +
    '<div id="fundFinancials">' + valuationHTML + financialsHTML + linkageHTML + dividendHTML + '</div>' +
    '<div id="fundIndustry">' + industryHTML + '</div>' +
    '<div id="fundPolicy">' + policyHTML + '</div>';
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

// 行业赛道（结构化占位，预留 s.industry 槽位，不填估算）
function renderIndustryPlaceholder(s) {
  const ind = s.industry || null;
  const hasTags = ind && ind.tags && ind.tags.length > 0;
  const hasConcept = ind && ind.concept && ind.concept.length > 0;
  const hasPros = ind && ind.prosperity != null;
  const hasComp = ind && ind.comparables && ind.comparables.length > 0;
  let body = '<div class="cap-sub-label">行业标签</div>' +
    (hasTags ? ind.tags.map(t => '<span class="metric-tag">' + t + '</span>').join(' ')
             : '<div class="placeholder-empty sm">待接入（槽位 s.industry.tags）</div>') +
    '<div class="cap-sub-label">概念板块</div>' +
    (hasConcept ? ind.concept.map(t => '<span class="metric-tag concept">' + t + '</span>').join(' ')
                : '<div class="placeholder-empty sm">待接入（槽位 s.industry.concept）</div>') +
    '<div class="cap-sub-label">行业估值分位</div>' +
    renderPercentBar('PE分位', ind && ind.pePercentile != null ? ind.pePercentile : null) +
    renderPercentBar('PB分位', ind && ind.pbPercentile != null ? ind.pbPercentile : null) +
    '<div class="cap-sub-label">景气指数</div>' +
    (hasPros ? '<span class="metric-ph-val">' + ind.prosperity + '</span>' : '<div class="placeholder-empty sm">待接入（槽位 s.industry.prosperity）</div>') +
    '<div class="cap-sub-label">可比公司</div>' +
    (hasComp ? ind.comparables.map(c => '<div class="comparable-row">' + c + '</div>').join('')
             : '<div class="placeholder-empty sm">待接入（槽位 s.industry.comparables）</div>');
  return '<div class="panel-card" id="fundIndustryCard"><div class="panel-card-title">行业赛道</div>' + body + '</div>';
}

// 政策分析（结构化占位，预留 s.policy 槽位，不填估算）
function renderPolicyPlaceholder(s) {
  const pol = s.policy || null;
  const hasTimeline = pol && pol.timeline && pol.timeline.length > 0;
  let body = '<div class="cap-sub-label">政策事件时间线</div>' +
    (hasTimeline ? pol.timeline.map(ev =>
        '<div class="policy-item"><span class="policy-date">' + (ev.date || '') + '</span><span class="policy-text">' + (ev.text || '') + '</span></div>').join('')
      : '<div class="placeholder-empty sm">待接入（槽位 s.policy.timeline）</div>');
  const stance = pol && pol.stance ? pol.stance : '中性';
  body += '<div class="cap-sub-label">政策倾向</div><span class="stance-tag stance-' + stance + '">' + stance + '（待接入）</span>';
  return '<div class="panel-card" id="fundPolicyCard"><div class="panel-card-title">政策分析</div>' + body + '</div>';
}

// ============================================================================
// v1 情绪面面板（结构化占位：保留专业骨架 + 数据源槽位 s.news / s.heat；不编造假数字）
// ============================================================================

function renderSentimentPanel(s) {
  const el = document.getElementById('tab-sent');
  if (!el) return;
  const news = s.news || null;
  const heat = s.heat || null;

  // 新闻结构
  let newsBody;
  if (news && news.length) {
    newsBody = news.map(n =>
      '<div class="news-item">' +
        '<span class="news-sent news-' + sentClass(n.sentiment) + '">' + (n.sentiment || '中性') + '</span>' +
        '<span class="news-title">' + (n.title || '') + '</span>' +
        '<span class="news-time">' + (n.time || '') + '</span>' +
      '</div>').join('');
    const pos = news.filter(n => n.sentiment === '正面').length;
    const neu = news.filter(n => n.sentiment === '中性').length;
    const neg = news.filter(n => n.sentiment === '负面').length;
    const total = news.length || 1;
    newsBody += '<div class="cap-sub-label">新闻情绪分布</div>' +
      renderPercentBar('正面', pos / total * 100, '#27ae60') +
      renderPercentBar('中性', neu / total * 100, '#999') +
      renderPercentBar('负面', neg / total * 100, '#e74c3c');
  } else {
    newsBody = '<div class="cap-sub-label">新闻流</div><div class="placeholder-empty sm">待接入新闻源（槽位 s.news）</div>' +
      renderPercentBar('正面', null, '#27ae60') +
      renderPercentBar('中性', null, '#999') +
      renderPercentBar('负面', null, '#e74c3c');
  }
  const newsHTML = '<div class="panel-card" id="sentNews"><div class="panel-card-title">相关新闻</div>' + newsBody + '</div>';

  // 热度结构
  let heatBody;
  if (heat) {
    heatBody = '<div class="cap-sub-label">搜索热度趋势</div>' +
      (heat.searchTrend && heat.searchTrend.length ? renderMiniTrendSVG(heat.searchTrend) : renderSkeletonMini('待接入')) +
      '<div class="cap-sub-label">讨论热度趋势</div>' +
      (heat.discussTrend && heat.discussTrend.length ? renderMiniTrendSVG(heat.discussTrend) : renderSkeletonMini('待接入')) +
      '<div class="cap-sub-label">关注度排名</div>' +
      (heat.rank != null ? '<span class="metric-ph-val">' + heat.rank + '</span>' : '<div class="placeholder-empty sm">待接入（槽位 s.heat.rank）</div>') +
      '<div class="cap-sub-label">社媒多空情绪</div>' +
      renderPercentBar('看多', heat.socialBullBear ? heat.socialBullBear.bull : null, '#e74c3c') +
      renderPercentBar('看空', heat.socialBullBear ? heat.socialBullBear.bear : null, '#27ae60');
  } else {
    heatBody = '<div class="cap-sub-label">搜索热度趋势</div>' + renderSkeletonMini('待接入') +
      '<div class="cap-sub-label">讨论热度趋势</div>' + renderSkeletonMini('待接入') +
      '<div class="cap-sub-label">关注度排名</div><div class="placeholder-empty sm">待接入（槽位 s.heat.rank）</div>' +
      '<div class="cap-sub-label">社媒多空情绪</div>' +
      renderPercentBar('看多', null, '#e74c3c') +
      renderPercentBar('看空', null, '#27ae60');
  }
  const heatHTML = '<div class="panel-card" id="sentHeat"><div class="panel-card-title">热度</div>' + heatBody + '</div>';

  el.innerHTML = '<div class="section-title">情绪面</div>' + newsHTML + heatHTML;
}

function sentClass(x) {
  if (x === '正面' || x === '负面' || x === '中性') return x;
  return '中性';
}
