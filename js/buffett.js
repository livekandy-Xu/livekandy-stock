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

// ============= 主渲染 =============
function renderBuffettIndicatorCard() {
  const d = getBuffettData();
  if (!d || !d.years || !d.years.length) return '<div class="placeholder-empty">暂无巴菲特指数数据</div>';
  const years = d.years;
  const ratio = d.ratio;
  const gdp = d.gdp || [];
  const meta = d.meta || {};
  const thresholds = d.thresholds || [];
  const zones = d.zones || [];

  const chart = renderBuffettChart(years, ratio, gdp, thresholds, zones);
  const last = ratio[ratio.length - 1];
  const lastYear = years[years.length - 1];
  const curZone = buffettZoneOf(last, zones);
  const mc = gdp.length ? buffettMarketCap(last, gdp[gdp.length - 1]) : null;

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
  html += '<div class="buffett-current">' +
    '<div class="buffett-current-val">' + last.toFixed(1) + '%</div>' +
    '<div class="buffett-current-sub">' + lastYear + ' 年 · ' + escapeHTML(curZone.label || '') + '</div>' +
    '</div>';
  html += '<div class="buffett-meta">' +
    (mc != null ? '<div class="buffett-meta-row"><span>估算A股总市值</span><b>≈' + mc + ' 万亿</b></div>' : '') +
    (gdp.length ? '<div class="buffett-meta-row"><span>当年名义GDP</span><b>≈' + gdp[gdp.length - 1] + ' 万亿</b></div>' : '') +
    '<div class="buffett-meta-row"><span>口径</span><b>' + escapeHTML(meta.calibre || 'A股') + '</b></div>' +
    '</div>';
  html += '</div>';

  html += '<div class="buffett-chart-wrap">' + chart + '</div>';

  html += '<div class="buffett-legend">' + legend + '</div>';

  // 解读
  html += '<div class="buffett-read">';
  html += '<div class="cap-sub-label">十五年位置与历史对比</div>';
  html += '<div class="buffett-read-text">当前 ' + last.toFixed(1) + '% 处于<b>合理区间</b>，明显低于 2007 年峰值（144%）与 2015 年杠杆牛（108%），' +
    '也低于美股（长期 200%+）。按 15 年序列（2011–2025），' +
    (last >= ratio[0]
      ? '近年估值中枢较 2011–2018 的低估区（40%–63%）明显抬升，'
      : '') +
    '反映 A股 总市值随经济证券化率提升而系统性上移。</div>';
  html += '<div class="buffett-ext-row">' + ext + '</div>';
  html += '</div>';

  if (meta.note) {
    html += '<div class="policy-disclaimer buffett-note">' + escapeHTML(meta.note) + '</div>';
  }
  return html;
}

// ============= 图表（手写 SVG，主题色走 CSS 类） =============
function renderBuffettChart(years, ratio, gdp, thresholds, zones) {
  const W = 680, H = 320, PAD_L = 44, PAD_R = 16, PAD_T = 16, PAD_B = 40;
  const PW = W - PAD_L - PAD_R, PH = H - PAD_T - PAD_B;
  const yMax = 150, yMin = 0;
  const n = years.length;
  const x = function (i) { return PAD_L + (n <= 1 ? 0 : i / (n - 1) * PW); };
  const y = function (v) { return PAD_T + (1 - (v - yMin) / (yMax - yMin)) * PH; };

  let svg = '';

  // 1) 区域带（最底层）
  (zones || []).forEach(function (z) {
    const yTop = y(Math.min(z.to, yMax));
    const yBot = y(Math.max(z.from, yMin));
    svg += '<rect x="' + PAD_L + '" y="' + yTop.toFixed(1) + '" width="' + PW + '" height="' + (yBot - yTop).toFixed(1) +
      '" class="' + z.cls + '"/>';
  });

  // 2) 网格 + y 轴刻度（0,50,100,150）
  [0, 50, 100, 150].forEach(function (t) {
    svg += '<line x1="' + PAD_L + '" y1="' + y(t).toFixed(1) + '" x2="' + (PAD_L + PW) + '" y2="' + y(t).toFixed(1) +
      '" stroke="#ECE6DA" stroke-width="1"/>';
    svg += '<text x="' + (PAD_L - 6) + '" y="' + (y(t) + 3).toFixed(1) + '" text-anchor="end" font-size="10" fill="#9b9384">'
      + t + '%</text>';
  });

  // 3) 阈值线（虚线 + 标签）
  (thresholds || []).forEach(function (th) {
    if (th.v > yMax) return;
    svg += '<line x1="' + PAD_L + '" y1="' + y(th.v).toFixed(1) + '" x2="' + (PAD_L + PW) + '" y2="' + y(th.v).toFixed(1) +
      '" class="buffett-thresh"/>';
    svg += '<text x="' + (PAD_L + PW) + '" y="' + (y(th.v) - 3).toFixed(1) + '" text-anchor="end" font-size="9" fill="#b9b1a2">'
      + escapeHTML(th.label) + '</text>';
  });

  // 4) 面积 + 线
  let pts = '';
  for (var i = 0; i < n; i++) pts += x(i).toFixed(1) + ',' + y(ratio[i]).toFixed(1) + ' ';
  const areaPath = 'M' + x(0).toFixed(1) + ',' + y(ratio[0]).toFixed(1) + ' ' +
    pts.trim().split(' ').map(function (p) { return 'L' + p; }).join(' ') + ' ' +
    'L' + x(n - 1).toFixed(1) + ',' + (PAD_T + PH).toFixed(1) + ' ' +
    'L' + x(0).toFixed(1) + ',' + (PAD_T + PH).toFixed(1) + ' Z';
  svg += '<path d="' + areaPath + '" class="buffett-area"/>';
  svg += '<polyline points="' + pts.trim() + '" class="buffett-line"/>';

  // 5) 数据点 + tooltip
  for (var j = 0; j < n; j++) {
    const mc = gdp.length ? buffettMarketCap(ratio[j], gdp[j]) : null;
    const tip = years[j] + '年：' + ratio[j] + '%' +
      (gdp.length ? ' ｜ GDP≈' + gdp[j] + '万亿 ｜ 市值≈' + mc + '万亿' : '');
    svg += '<circle cx="' + x(j).toFixed(1) + '" cy="' + y(ratio[j]).toFixed(1) + '" r="' + (j === n - 1 ? 4 : 2.5) +
      '" class="' + (j === n - 1 ? 'buffett-dot-last' : 'buffett-dot') + '"><title>' + escapeHTML(tip) + '</title></circle>';
  }

  // 6) 末值标注
  const lastLabel = '<text x="' + x(n - 1).toFixed(1) + '" y="' + (y(ratio[n - 1]) - 9).toFixed(1) +
    '" text-anchor="middle" font-size="11" class="buffett-last-label">' + ratio[n - 1] + '%</text>';
  svg += lastLabel;

  // 7) x 轴年份（每隔一个）
  for (var k = 0; k < n; k++) {
    if (k % 2 === 0 || k === n - 1) {
      svg += '<text x="' + x(k).toFixed(1) + '" y="' + (PAD_T + PH + 16) + '" text-anchor="middle" font-size="9" fill="#9b9384">'
        + years[k] + '</text>';
    }
  }

  return '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" preserveAspectRatio="xMidYMid meet" class="buffett-chart-svg">' + svg + '</svg>';
}
