// ============= 首页「宏观经济」· 巴菲特指数（总市值/GDP）卡片 =============
// 纯加法扩展：在 js/macro.js 之后加载。本文件只新增全局函数，不改动任何现有逻辑。
// 入口：renderBuffettIndicatorCard() —— 由 js/macro.js 的 renderChinaMacro() 调用。
// 依赖：window.BUFFETT_DATA（buffett_data.js）。

// 取数据 + 安全兜底
function getBuffettData() {
  return window.BUFFETT_DATA || {};
}

// 当前值所在区域（用于解读文案）
function buffettZoneOf(v, zones) {
  zones = zones || [];
  for (var i = 0; i < zones.length; i++) {
    if (v >= zones[i].from && v < zones[i].to) return zones[i];
  }
  if (v >= 100) return { label: '偏高/泡沫' };
  if (v >= 90) return { label: '合理上沿' };
  if (v >= 50) return { label: '合理偏低' };
  return { label: '深度低估' };
}

// 计算 A股总市值（万亿元）= ratio% × GDP
function buffettMarketCap(ratioPct, gdpYi) {
  return Math.round(ratioPct / 100 * gdpYi * 10) / 10;
}

// ============= 通用区域折线图（手写 SVG，主题色走 CSS 类） =============
// 巴菲特指数 与 创新红利比 共用：区域带色带 + 阈值虚线 + 面积折线 + 末值/当前标注 + 数据点 tooltip。
// cfg: { years, ratio, gdp?, thresholds, zones, curIdx?, yMax, yMin?, yTicks, yUnit?('%'|''), mcapUnit?, marketCapFn?, xLabelEvery? }
function renderZoneLineChart(cfg) {
  const years = cfg.years || [];
  const ratio = cfg.ratio || [];
  const gdp = cfg.gdp || null;
  const thresholds = cfg.thresholds || [];
  const zones = cfg.zones || [];
  const curIdx = (cfg.curIdx == null ? -1 : cfg.curIdx);
  const yMax = (cfg.yMax != null ? cfg.yMax : 150);
  const yMin = (cfg.yMin != null ? cfg.yMin : 0);
  const yTicks = cfg.yTicks || [0, 50, 100, 150];
  const yUnit = (cfg.yUnit != null ? cfg.yUnit : '%');
  const mcapUnit = (cfg.mcapUnit != null ? cfg.mcapUnit : '万亿');
  const marketCapFn = cfg.marketCapFn || buffettMarketCap;
  const xLabelEvery = (cfg.xLabelEvery != null ? cfg.xLabelEvery : 2);

  const W = 680, H = 320, PAD_L = 44, PAD_R = 16, PAD_T = 16, PAD_B = 40;
  const PW = W - PAD_L - PAD_R, PH = H - PAD_T - PAD_B;
  const n = years.length;
  const x = function (i) { return PAD_L + (n <= 1 ? 0 : i / (n - 1) * PW); };
  const y = function (v) { return PAD_T + (1 - (v - yMin) / (yMax - yMin)) * PH; };
  const fmtX = function (t) {
    if (typeof t === 'number') return '' + t;
    const s = '' + t;
    if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.substring(5); // YYYY-MM-DD → MM-DD
    return s;
  };
  const fmtVal = function (v) {
    return yUnit === '%' ? (Math.round(v * 10) / 10) + '%' : (Math.round(v * 1000) / 1000);
  };
  // 每个数据点信息（供鼠标悬停 tooltip 使用）
  const pts = [];

  let svg = '';

  // 1) 区域带（最底层）
  (zones || []).forEach(function (z) {
    const yTop = y(Math.min(z.to, yMax));
    const yBot = y(Math.max(z.from, yMin));
    svg += '<rect x="' + PAD_L + '" y="' + yTop.toFixed(1) + '" width="' + PW + '" height="' + (yBot - yTop).toFixed(1) +
      '" class="' + z.cls + '"/>';
  });

  // 2) 网格 + y 轴刻度
  (yTicks || []).forEach(function (t) {
    if (t < yMin || t > yMax) return;
    svg += '<line x1="' + PAD_L + '" y1="' + y(t).toFixed(1) + '" x2="' + (PAD_L + PW) + '" y2="' + y(t).toFixed(1) +
      '" stroke="#ECE6DA" stroke-width="1"/>';
    svg += '<text x="' + (PAD_L - 6) + '" y="' + (y(t) + 3).toFixed(1) + '" text-anchor="end" font-size="10" fill="#9b9384">'
      + t + yUnit + '</text>';
  });

  // 3) 阈值线（虚线 + 标签）
  (thresholds || []).forEach(function (th) {
    if (th.v > yMax || th.v < yMin) return;
    svg += '<line x1="' + PAD_L + '" y1="' + y(th.v).toFixed(1) + '" x2="' + (PAD_L + PW) + '" y2="' + y(th.v).toFixed(1) +
      '" class="buffett-thresh"/>';
    svg += '<text x="' + (PAD_L + PW) + '" y="' + (y(th.v) - 3).toFixed(1) + '" text-anchor="end" font-size="9" fill="#b9b1a2">'
      + escapeHTML(th.label) + '</text>';
  });

  // 4) 面积 + 线
  if (n > 0) {
    let pts = '';
    for (let i = 0; i < n; i++) pts += x(i).toFixed(1) + ',' + y(ratio[i]).toFixed(1) + ' ';
    const areaPath = 'M' + x(0).toFixed(1) + ',' + y(ratio[0]).toFixed(1) + ' ' +
      pts.trim().split(' ').map(function (p) { return 'L' + p; }).join(' ') + ' ' +
      'L' + x(n - 1).toFixed(1) + ',' + (PAD_T + PH).toFixed(1) + ' ' +
      'L' + x(0).toFixed(1) + ',' + (PAD_T + PH).toFixed(1) + ' Z';
    svg += '<path d="' + areaPath + '" class="buffett-area"/>';
    svg += '<polyline points="' + pts.trim() + '" class="buffett-line"/>';
  }

  // 5) 数据点 + 收集悬停信息
  for (let j = 0; j < n; j++) {
    const mc = (gdp && gdp.length) ? marketCapFn(ratio[j], gdp[j]) : null;
    const isCur = (j === curIdx);
    const isLastAnnual = (j === n - 1 && curIdx < 0);
    const ylabel = (typeof years[j] === 'number') ? (years[j] + '年') : years[j];
    const label = (isCur && typeof years[j] !== 'number') ? '当前' : ylabel;
    const sub = (mc != null) ? ('GDP≈' + gdp[j] + mcapUnit + ' ｜ 市值≈' + mc + mcapUnit) : '';
    pts.push({ xb: +x(j).toFixed(1), yb: +y(ratio[j]).toFixed(1), label: label, val: '' + fmtVal(ratio[j]), sub: sub });
    const cls = isCur ? 'buffett-dot-cur' : (isLastAnnual ? 'buffett-dot-last' : 'buffett-dot');
    const r = isCur ? 4.5 : (isLastAnnual ? 4 : 2.5);
    svg += '<circle cx="' + x(j).toFixed(1) + '" cy="' + y(ratio[j]).toFixed(1) + '" r="' + r +
      '" class="' + cls + '"/>';
  }

  // 6) 末值 / 当前标注
  if (n > 0) {
    const lastJ = n - 1;
    const ly = (curIdx === lastJ) ? y(ratio[lastJ]) + 16 : y(ratio[lastJ]) - 9;
    const lblCls = (curIdx === lastJ) ? 'buffett-cur-label' : 'buffett-last-label';
    svg += '<text x="' + x(lastJ).toFixed(1) + '" y="' + ly.toFixed(1) +
      '" text-anchor="middle" font-size="11" class="' + lblCls + '">' +
      (curIdx === lastJ ? '当前 ' : '') + fmtVal(ratio[lastJ]) + '</text>';
  }

  // 7) x 轴标签
  for (let k = 0; k < n; k++) {
    if (k % xLabelEvery === 0 || k === n - 1) {
      let lbl = fmtX(years[k]);
      if (k === curIdx && typeof years[k] !== 'number') lbl = '当前';
      svg += '<text x="' + x(k).toFixed(1) + '" y="' + (PAD_T + PH + 16) + '" text-anchor="middle" font-size="9" fill="#9b9384">'
        + escapeHTML(lbl) + '</text>';
    }
  }

  // 8) 悬停辅助元素（默认隐藏，由全局委托事件激活）
  svg += '<line class="buffett-crosshair" x1="0" y1="' + PAD_T + '" x2="0" y2="' + (PAD_T + PH) + '" style="display:none"/>';
  svg += '<circle class="buffett-hover-dot" r="4.5" style="display:none"/>';

  // 数据点信息（data-pts）供鼠标悬停 tooltip 取用
  const encAttr = function (s) {
    return s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  };
  const ptsAttr = encAttr(JSON.stringify(pts));

  return '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" preserveAspectRatio="xMidYMid meet" class="buffett-chart-svg" data-pts="' + ptsAttr + '">' + svg + '</svg>';
}

// ============= 悬停 tooltip 内容渲染 =============
// p.label/p.val/p.sub：旧三图（巴菲特A股/美股、创新红利比）原有三行结构，保持兼容。
// p.rows = [[标签, 值, 可选样式类]]：多数值明细（如 K 线的开高低收 + 辅助线），样式类白名单化。
function buffettTipHTML(p) {
  if (!p) return '';
  var html = '<div class="buffett-tip-label">' + escapeHTML(p.label) + '</div>' +
    '<div class="buffett-tip-val">' + escapeHTML(p.val) + '</div>';
  if (p.sub) html += '<div class="buffett-tip-sub">' + escapeHTML(p.sub) + '</div>';
  var CLS_OK = { up: 1, down: 1, sep: 1, dim: 1 };
  if (p.rows && p.rows.length) {
    html += '<div class="buffett-tip-rows">';
    for (var r = 0; r < p.rows.length; r++) {
      var row = p.rows[r] || [];
      var cls = CLS_OK[row[2]] ? (' buffett-tip-row-' + row[2]) : '';
      html += '<div class="buffett-tip-row' + cls + '">' +
        '<span>' + escapeHTML(String(row[0] == null ? '' : row[0])) + '</span>' +
        '<b>' + escapeHTML(String(row[1] == null ? '—' : row[1])) + '</b>' +
        '</div>';
    }
    html += '</div>';
  }
  return html;
}

// ============= 全局委托：鼠标悬停图表显示当时数值（含十字线 + 浮动 tooltip） =============
// 三张图（A股/美股 巴菲特指数 + 创新红利比）共用 renderZoneLineChart，结构一致，故一处接管。
(function wireBuffettHoverTip() {
  if (window.__buffettHoverTipWired) return;
  window.__buffettHoverTipWired = true;

  function chartOf(el) {
    while (el && el !== document) {
      if (el.classList && el.classList.contains('buffett-chart-svg')) return el;
      el = el.parentNode;
    }
    return null;
  }
  function ensureTip(svg) {
    const wrap = svg.parentNode;
    if (!wrap) return null;
    let tip = wrap.querySelector(':scope > .buffett-tip');
    if (!tip) {
      tip = document.createElement('div');
      tip.className = 'buffett-tip';
      tip.style.display = 'none';
      wrap.appendChild(tip);
    }
    return tip;
  }
  function parsePts(svg) {
    // 缓存到元素上：mousemove 高频触发，K 线图 data-pts 可达数十 KB，
    // 每次重复 JSON.parse 会导致明显卡顿。卡片重渲染会生成新 svg 元素，缓存自动失效。
    if (svg.__ptsCache !== undefined) return svg.__ptsCache;
    try { svg.__ptsCache = JSON.parse(svg.getAttribute('data-pts')); } catch (e) { svg.__ptsCache = null; }
    return svg.__ptsCache;
  }
  let shown = false;
  function hideAll() {
    // 鼠标在页面任何位置移动都会走到这里，加显隐标志避免每次都做三次全局查询
    if (!shown) return;
    shown = false;
    const cs = document.querySelectorAll('.buffett-crosshair');
    for (let i = 0; i < cs.length; i++) cs[i].style.display = 'none';
    const ds = document.querySelectorAll('.buffett-hover-dot');
    for (let i = 0; i < ds.length; i++) ds[i].style.display = 'none';
    const ts = document.querySelectorAll('.buffett-tip');
    for (let i = 0; i < ts.length; i++) ts[i].style.display = 'none';
  }
  function onMove(e) {
    const svg = (e.target && e.target.nodeType === 1) ? chartOf(e.target) : null;
    if (!svg) { hideAll(); return; }
    const pts = parsePts(svg);
    if (!pts || !pts.length) { hideAll(); return; }
    const rect = svg.getBoundingClientRect();
    if (!rect.width) return;
    const W = 680, Hh = 320;
    const vx = (e.clientX - rect.left) / rect.width * W;
    let best = 0, bd = Infinity;
    for (let i = 0; i < pts.length; i++) {
      const dx = pts[i].xb - vx, dist = dx * dx;
      if (dist < bd) { bd = dist; best = i; }
    }
    const p = pts[best];
    const cross = svg.querySelector('.buffett-crosshair');
    const dot = svg.querySelector('.buffett-hover-dot');
    if (cross) { cross.setAttribute('x1', p.xb); cross.setAttribute('x2', p.xb); cross.style.display = ''; }
    if (dot) { dot.setAttribute('cx', p.xb); dot.setAttribute('cy', p.yb); dot.style.display = ''; }
    shown = true;
    const tip = ensureTip(svg);
    if (tip) {
      tip.innerHTML = buffettTipHTML(p);
      tip.className = 'buffett-tip' + ((p.rows && p.rows.length) ? ' buffett-tip-rich' : '');
      tip.style.display = '';
      const wrap = svg.parentNode;
      const px = (svg.offsetLeft || 0) + p.xb / W * rect.width;
      const py = (svg.offsetTop || 0) + p.yb / Hh * rect.height;
      const tw = tip.offsetWidth, th = tip.offsetHeight;
      let left = px + 14;
      if (left + tw > wrap.clientWidth) left = px - tw - 14;
      if (left < 0) left = 2;
      let top = py - th - 12;
      if (top < 0) top = py + 14;
      tip.style.left = left + 'px';
      tip.style.top = top + 'px';
    }
  }
  document.addEventListener('mousemove', onMove, true);
  document.addEventListener('mouseleave', hideAll);
  window.addEventListener('blur', hideAll);
})();

// ============= 主渲染（支持中国A股 / 美股两套数据） =============
// d: window.BUFFETT_DATA 或 window.BUFFETT_US_DATA（结构一致：meta/years/ratio/gdp/thresholds/zones/extremes，可选 current）
function renderBuffettCard(d) {
  if (!d || !d.years || !d.years.length) return '<div class="placeholder-empty">暂无巴菲特指数数据</div>';
  const years = d.years;
  const ratio = d.ratio;
  const gdp = d.gdp || [];
  const meta = d.meta || {};
  const thresholds = d.thresholds || [];
  const zones = d.zones || [];

  // 当前实时快照（前端刷新 / 后端覆盖）：追加为图表最后一个点
  const cur = d.current || null;
  const yearsD = years.slice();
  const ratioD = ratio.slice();
  const gdpD = (gdp || []).slice();
  let curIdx = -1;
  if (cur && cur.ratio != null) {
    // chartPoint=false：当前读数即最新年度点（如美股 2025），不向图表追加重复点
    if (cur.chartPoint !== false) {
      curIdx = yearsD.length;
      yearsD.push(cur.label || '当前');
      ratioD.push(cur.ratio);
      gdpD.push(cur.gdp != null ? cur.gdp : (gdpD.length ? gdpD[gdpD.length - 1] : null));
    }
  }

  const unit = meta.unit || '万亿';
  const chart = renderZoneLineChart({
    years: yearsD, ratio: ratioD, gdp: gdpD, thresholds: thresholds, zones: zones,
    curIdx: curIdx, yMax: d.chartMax || 150, yMin: 0,
    yTicks: d.chartTicks || [0, 50, 100, 150], yUnit: '%', mcapUnit: unit
  });

  const last = ratio[ratio.length - 1];
  const lastYear = years[years.length - 1];
  const curZone = buffettZoneOf(last, zones);
  const mc = gdp.length ? buffettMarketCap(last, gdp[gdp.length - 1]) : null;

  // 展示读数：优先当前实时快照
  const dispVal = (cur && cur.ratio != null) ? cur.ratio : last;
  const dispYear = (cur && cur.ratio != null) ? (cur.date || '当前') : (lastYear + ' 年');
  const dispZone = (cur && cur.ratio != null) ? buffettZoneOf(cur.ratio, zones) : curZone;
  let dispMc;
  if (cur && cur.mcap != null) dispMc = cur.mcap;
  else if (cur && cur.ratio != null && cur.gdp != null) dispMc = Math.round(cur.ratio / 100 * cur.gdp * 10) / 10;
  else dispMc = mc;
  const dispGdp = (cur && cur.gdp != null) ? cur.gdp : (gdp.length ? gdp[gdp.length - 1] : null);

  // 关键历史对比（取极值）
  const ext = (d.extremes || []).map(function (e) {
    const cls = e.ratio >= 120 ? 'buffett-ext-bubble' : e.ratio >= 100 ? 'buffett-ext-high' : 'buffett-ext-low';
    return '<span class="buffett-ext ' + cls + '">' + e.year + '：' + e.ratio + '%<span class="buffett-ext-note">' + escapeHTML(e.note) + '</span></span>';
  }).join('');

  const legend = zones.map(function (z) {
    return '<span class="buffett-legend-item"><span class="buffett-legend-swatch ' + z.cls + '"></span>' + escapeHTML(z.label) + '</span>';
  }).join('');

  let html = '';
  html += '<div class="buffett-head">';
  const liveTag = (cur && cur.ratio != null)
    ? (cur.realtime === false
        ? ' · <span class="buffett-live-tag buffett-live-tag-annual">年度·非实时</span>'
        : ' · <span class="buffett-live-tag">实时</span>')
    : '';
  html += '<div class="buffett-current">' +
    '<div class="buffett-current-val">' + dispVal.toFixed(1) + '%</div>' +
    '<div class="buffett-current-sub">' + escapeHTML(dispYear) + ' · ' + escapeHTML(dispZone.label || '') + liveTag + '</div>' +
    '</div>';
  html += '<div class="buffett-meta">' +
    (dispMc != null ? '<div class="buffett-meta-row"><span>' + escapeHTML(meta.mcapLabel || '估算总市值') + '</span><b>≈' + dispMc + ' ' + escapeHTML(unit) + '</b></div>' : '') +
    (dispGdp != null ? '<div class="buffett-meta-row"><span>当年名义GDP</span><b>≈' + dispGdp + ' ' + escapeHTML(unit) + '</b></div>' : '') +
    '<div class="buffett-meta-row"><span>口径</span><b>' + escapeHTML(meta.calibre || 'A股') + '</b></div>' +
    '</div>';
  html += '</div>';

  html += '<div class="buffett-chart-wrap">' + chart + '</div>';

  html += '<div class="buffett-legend">' + legend + '</div>';

  // 解读（A股 / 美股 分支）
  html += '<div class="buffett-read">';
  html += '<div class="cap-sub-label">位置与历史对比</div>';
  if (meta.us) {
    html += '<div class="buffett-read-text">当前 ' + dispVal.toFixed(1) + '%（' + escapeHTML(dispYear) + '）处于<b>' + escapeHTML(dispZone.label || '偏高') + '</b>。' +
      '美股该比值长期高于 100%：2009 年金融危机谷底约 50%（严重低估），2000 年科网泡沫与 2021 年流动性牛市均一度 &gt;200%（极端高估）。' +
      '与 A股 结构不同，美股证券化率系统性更高，巴菲特指数在此主要用于判断美股自身估值水位与泡沫程度，并与 A股 跨市场对照。</div>';
  } else {
    html += '<div class="buffett-read-text">当前 ' + dispVal.toFixed(1) + '%（' + escapeHTML(dispYear) + '）处于<b>' + escapeHTML(dispZone.label || '合理区间') + '</b>，明显低于 2007 年峰值（144%）与 2015 年杠杆牛（108%），' +
      '也低于美股（长期 200%+）。按 15 年序列（2011–' + lastYear + '），' +
      (last >= ratio[0]
        ? '近年估值中枢较 2011–2018 的低估区（40%–63%）明显抬升，'
        : '') +
      '反映 A股 总市值随经济证券化率提升而系统性上移。</div>';
  }
  html += '<div class="buffett-ext-row">' + ext + '</div>';
  html += '</div>';

  if (meta.note) {
    html += '<div class="policy-disclaimer buffett-note">' + escapeHTML(meta.note) + '</div>';
  }
  html += '<div class="src-note">数据来源：<b>总市值 / GDP 年度序列（2011–' + escapeHTML(String(lastYear)) + '）</b>来自公开数据整理样本（<code>buffett_data.js</code> / <code>buffett_us_data.js</code>，雪球 / Longtermtrends 等逐年披露，非实时）；当前实时值由 <code>/api/fetch_observe</code> 覆盖（点观察指标页「🔄 刷新数据」）。' +
    '<div class="mod-refresh-row"><button class="mod-refresh-btn" onclick="refreshModule(\'buffett\', \'\', \'\', this)">🔄 刷新年度序列</button>' +
    '<span class="mod-refresh-hint">后端 /api/fetch_buffett（重整理总市值/GDP 年度序列并落 MySQL buffett_indicator）</span></div></div>';
  return html;
}

// 向后兼容入口：默认渲染中国A股；可传 window.BUFFETT_US_DATA 渲染美股
function renderBuffettIndicatorCard(d) {
  d = d || getBuffettData();
  return renderBuffettCard(d);
}
