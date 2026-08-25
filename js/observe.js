// ============= 首页「宏观经济」· 观察指标 Tab =============
// 纯加法扩展：在 js/buffett.js 之后加载。本文件只新增全局函数，不改动任何现有逻辑。
// 入口：renderObserve() —— 由 js/macro.js 的 renderMacroCategory() 在 macroCat==='observe' 时调用。
// 依赖：window.OBSERVE_DATA（observe_data.js）；renderBuffettIndicatorCard()（buffett.js）；
//       panelCard / escapeHTML / renderSparkline / macroToast（macro.js / 全局）。

// 取数据 + 安全兜底
function getObserveData() {
  return window.OBSERVE_DATA || {};
}

// 创新红利比图表周期：day=日 / week=周 / month=月（类 K线 日K/周K/月K）
// 选择状态持久于本模块变量，切 Tab 重渲染后保持用户选择。
var invCurrentPeriod = 'day';

// 创新红利比读数所在区域（用于解读 + 配色）
function innovationZoneOf(v, zones) {
  zones = zones || [];
  for (var i = 0; i < zones.length; i++) {
    if (v >= zones[i].from && v < zones[i].to) return zones[i];
  }
  return { label: '—', cls: 'inv-zone-fair' };
}

// ============= 观察指标 Tab 总装 =============
function renderObserve() {
  var d = getObserveData();
  if (!d || !d.current) return '<div class="placeholder-empty">暂无观察指标数据</div>';
  var html = '';
  var btnBuffett = '<button class="obs-refresh-btn" onclick="obsRefreshCard(\'buffett\',this)">🔄 刷新数据</button>';
  var btnCsi = '<button class="obs-refresh-btn" onclick="obsRefreshCard(\'csi\',this)">🔄 刷新数据</button>';
  var btnMargin = '<button class="obs-refresh-btn" onclick="obsRefreshCard(\'margin\',this)">🔄 刷新数据</button>';
  // 1) 巴菲特指数 · 中国A股（总市值 / GDP，含当前实时点）
  html += panelCard('📈 巴菲特指数 · A股（总市值 / GDP · 2011–2025 + 当前实时）', renderBuffettIndicatorCard(window.BUFFETT_DATA), btnBuffett);
  // 2) 巴菲特指数 · 美股（Wilshire 5000 / GDP · 年度序列）
  html += panelCard('🌎 巴菲特指数 · 美股（Wilshire 5000 / GDP · 2011–2025）', renderBuffettIndicatorCard(window.BUFFETT_US_DATA), btnBuffett);
  // 3) 中证红利观察指标(000922)：2015 年起月线 + 三根成长辅助线
  html += panelCard('🎯 中证红利观察指标(000922 · 2015 起 · 月线)', renderCSIDividendCard(), btnCsi);
  // 4) 创新红利比（图形化：区域带 + 阈值线 + 走势，与巴菲特指数同风格）
  html += panelCard('🔭 创新红利比（创业板指 / 中证红利）', renderInnovationDividendCard(), btnBuffett);
  // 5) A股融资融券余额（市场级：全A两融余额 / A股流通市值，含安全阈值带）
  html += panelCard('💰 A股融资融券余额（两融余额 / 流通市值）', renderMarketMarginCard(), btnMargin);
  return html;
}

// ============= 创新红利比卡片（图形化：与巴菲特指数同风格的 region-line chart；日/周/月可切换） =============
function renderInnovationDividendCard() {
  var d = getObserveData();
  if (!d || !d.current) return '<div class="placeholder-empty">暂无创新红利比数据</div>';
  var cur = d.current;
  var ratio = cur.ratio;
  var thresholds = d.thresholds || [];
  var zones = d.zones || [];
  var hist = d.history || {};
  var zone = innovationZoneOf(ratio, zones);

  // 解读文案
  var readText;
  if (ratio <= 0.3) {
    readText = '创新红利比 ≈ <b>' + ratio.toFixed(3) + '</b>，创业板相对红利被<b class="inv-low">明显低估</b>（锚点 0.3 下方）。' +
      '历史上该比值越低，意味着成长 / 创业风格相对高股息红利风格越便宜、性价比越高，但也可能反映市场风险偏好极低。';
  } else if (ratio >= 0.7) {
    readText = '创新红利比 ≈ <b>' + ratio.toFixed(3) + '</b>，创业板相对红利被<b class="inv-high">极度高估</b>（锚点 0.7 上方）。' +
      '成长 / 创业风格相对红利风格的估值已显著透支，需注意回撤与风格切换风险。';
  } else {
    readText = '创新红利比 ≈ <b>' + ratio.toFixed(3) + '</b>，处于 0.3–0.7 的<b>相对合理</b>区间。' +
      '创业板与红利风格的相对估值未出现极端偏离，可结合近1年趋势判断风格强弱切换。';
  }

  // 周期切换条（日 / 周 / 月，类 K线 日K/周K/月K）
  var PERIODS = [['day', '日'], ['week', '周'], ['month', '月']];
  var periodBar = '<div class="period-bar">' + PERIODS.map(function (p) {
    return '<button class="period-btn' + (invCurrentPeriod === p[0] ? ' active' : '') + '" data-inv-period="' + p[0] + '" onclick="invSwitchPeriod(\'' + p[0] + '\')">' + p[1] + '</button>';
  }).join('') + '</div>';

  var legend = zones.map(function (z) {
    return '<span class="buffett-legend-item"><span class="buffett-legend-swatch ' + z.cls + '"></span>' + escapeHTML(z.label) + '</span>';
  }).join('');

  var html = '';
  html += '<div class="inv-head">';
  html += '<div class="inv-current">' +
    '<div class="inv-current-val">' + ratio.toFixed(3) + '</div>' +
    '<div class="inv-current-sub">' + escapeHTML(cur.date || '') + ' · ' + escapeHTML(zone.label || '') +
      ((d.meta && d.meta.updated) ? ' · akshare' : '') + '</div>' +
    '</div>';
  html += '<div class="inv-meta">' +
    '<div class="inv-meta-row"><span>创业板指(399006)</span><b>' + (cur.chuangye != null ? cur.chuangye : '—') + '</b></div>' +
    '<div class="inv-meta-row"><span>中证红利(000922)</span><b>' + (cur.hongli != null ? cur.hongli : '—') + '</b></div>' +
    '<div class="inv-meta-row"><span>口径</span><b>' + escapeHTML((d.meta && d.meta.calibre) || '创业板/中证红利') + '</b></div>' +
    '</div>';
  html += '</div>';

  // 图形化区域折线图（与巴菲特指数同风格），支持日 / 周 / 月切换
  if (hist.ratio && hist.ratio.length >= 2) {
    var series = invGetSeries(invCurrentPeriod);
    var winLabel = series.label + ' · 近1年 ' + series.count + (invCurrentPeriod === 'day' ? ' 交易日' : (invCurrentPeriod === 'week' ? ' 周' : ' 月'));
    html += '<div class="cap-sub-label">比值走势（' + escapeHTML(winLabel) + '）</div>';
    html += periodBar;
    html += '<div class="buffett-chart-wrap" id="invChartBox">' + renderInnovationRatioChart(series, d) + '</div>';
  }

  html += '<div class="buffett-legend">' + legend + '</div>';

  // 解读
  html += '<div class="inv-read">';
  html += '<div class="cap-sub-label">解读（锚点 0.3 / 0.7）</div>';
  html += '<div class="inv-read-text">' + readText + '</div>';
  html += '</div>';

  if (d.meta && d.meta.note) {
    html += '<div class="policy-disclaimer inv-note">' + escapeHTML(d.meta.note) + '</div>';
  }
  return html;
}

// ============= A股融资融券余额卡（市场级：全A两融余额 / A股流通市值，含安全阈值带） =============
// 数据源：MARKET_MARGIN_DATA（fetch_market_margin.py 生成，akshare 市场级序列）。
// 主图：ratio = 两融余额 / 流通市值 折线，Y 轴【固定域】(yMin=0, yMax=max(11, dataMax*1.15))，
// 自适应 min-max 会让阈值线失去参照意义，故必须固定域；三条水平阈值虚线 + 右侧标签（3%绿/6%黄/10%红），
// 区域带配色（0–3%安全 / 3–6%关注 / 6–10%警戒 / >10%危险），左轴刻度 0/3/6/10(+顶部)。
// 逐点透明命中圆承载 data-tip，由全局 tooltips.js 事件委托接管（与个股融资融券主图同口径）。
function renderMarketMarginCard() {
  if (typeof MARKET_MARGIN_DATA === 'undefined' || !MARKET_MARGIN_DATA ||
      !MARKET_MARGIN_DATA.series || !MARKET_MARGIN_DATA.series.length) {
    return '<div class="placeholder-empty">暂无 A股两融数据（运行 python fetch_market_margin.py 抓取）</div>';
  }
  var D = MARKET_MARGIN_DATA;
  var latest = D.latest || {};
  var pts = (D.series || []).filter(function (p) { return p && p.ratio != null; });
  var n = pts.length;
  if (!n) {
    return '<div class="placeholder-empty">暂无可用两融占比数据（流通市值采样缺失）</div>';
  }

  // 所处区间标签（用于标题读数 + 配色）
  function mmZone(v) {
    if (v == null) return { label: '—', cls: 'mm-safe' };
    if (v < 3) return { label: '安全', cls: 'mm-safe' };
    if (v < 6) return { label: '关注', cls: 'mm-warn' };
    if (v < 10) return { label: '警戒', cls: 'mm-danger' };
    return { label: '危险', cls: 'mm-extreme' };
  }

  var dates = pts.map(function (p) { return p.date; });
  var ratios = pts.map(function (p) { return p.ratio; });
  var dataMax = Math.max.apply(null, ratios);
  var yMin = 0, yMax = Math.max(11, dataMax * 1.15);

  var W = 560, H = 190, pT = 16, pB = 26, pL = 34, pR = 56;
  var plotW = W - pL - pR, plotH = H - pT - pB;
  function xOf(i) { return pL + plotW * (n === 1 ? 0.5 : i / (n - 1)); }
  function yOf(v) { return pT + plotH * (1 - (v - yMin) / (yMax - yMin)); }

  // 区域带（固定域，画在折线之下）
  var bands = [
    { lo: 0, hi: 3, fill: 'rgba(31,142,90,0.10)' },
    { lo: 3, hi: 6, fill: 'rgba(243,156,18,0.10)' },
    { lo: 6, hi: 10, fill: 'rgba(192,57,43,0.10)' },
    { lo: 10, hi: yMax, fill: 'rgba(142,30,30,0.12)' }
  ];
  var thresholds = [
    { v: 3, label: '3% 安全线', color: '#1E8E5A' },
    { v: 6, label: '6% 警戒线', color: '#F39C12' },
    { v: 10, label: '10% 死亡红线', color: '#C0392B' }
  ];
  var axisTicks = [0, 3, 6, 10];
  var topTick = Math.round(yMax);
  if (topTick > 10 && axisTicks.indexOf(topTick) < 0) axisTicks.push(topTick);

  // 折线 + 面积（共用固定 Y 域，保证与命中圆坐标一致）
  var line = pts.map(function (p, i) {
    return (i === 0 ? 'M' : 'L') + xOf(i).toFixed(1) + ' ' + yOf(ratios[i]).toFixed(1);
  }).join(' ');
  var baseY = yOf(0).toFixed(1);
  var area = line + ' L' + (W - pR).toFixed(1) + ' ' + baseY + ' L' + pL.toFixed(1) + ' ' + baseY + ' Z';

  // 逐点透明命中圆：承载 data-tip，坐标映射必须与折线用同一套 Y 域公式
  var hits = pts.map(function (p, i) {
    var tip = p.date + ' 两融余额 ' + (p.total / 1e4).toFixed(2) + '万亿 · 占流通市值 ' +
      (p.ratio != null ? p.ratio.toFixed(2) : '—') + '%';
    return '<circle cx="' + xOf(i).toFixed(1) + '" cy="' + yOf(ratios[i]).toFixed(1) +
      '" r="9" fill="transparent" data-tip="' + escapeHTML(tip) + '"/>';
  }).join('');

  // 组装 SVG：区域带 → 面积 → 折线 → 阈值线+标签 → 左轴刻度 → 命中圆
  var svg = '<svg viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" class="margin-main-svg mm-chart-svg">';
  bands.forEach(function (b) {
    var yTop = yOf(Math.min(b.hi, yMax)), yBot = yOf(b.lo);
    svg += '<rect x="' + pL + '" y="' + yTop.toFixed(1) + '" width="' + plotW + '" height="' + (yBot - yTop).toFixed(1) + '" fill="' + b.fill + '"/>';
  });
  svg += '<path d="' + area + '" fill="rgba(192,57,43,.10)" stroke="none"/>';
  svg += '<path d="' + line + '" fill="none" stroke="var(--up,#C0392B)" stroke-width="1.8"/>';
  thresholds.forEach(function (t) {
    var y = yOf(t.v).toFixed(1);
    svg += '<line x1="' + pL + '" y1="' + y + '" x2="' + (W - pR) + '" y2="' + y +
      '" stroke="' + t.color + '" stroke-width="1" stroke-dasharray="5 4" opacity="0.85"/>';
    svg += '<text x="' + (W - pR - 3) + '" y="' + (yOf(t.v) - 3).toFixed(1) +
      '" text-anchor="end" class="mm-thr-label" fill="' + t.color + '">' + escapeHTML(t.label) + '</text>';
  });
  axisTicks.forEach(function (t) {
    var y = yOf(t).toFixed(1);
    svg += '<text x="' + (pL - 5) + '" y="' + (parseFloat(y) + 3).toFixed(1) +
      '" text-anchor="end" class="mm-axis-label">' + t + '</text>';
  });
  svg += hits + '</svg>';

  // 顶部读数
  var totalYi = (latest.total / 1e4).toFixed(2);
  var rzyeYi = ((latest.rzye != null ? latest.rzye : 0) / 1e4).toFixed(2);
  var rqyeYi = ((latest.rqye != null ? latest.rqye : 0) / 1e4).toFixed(2);
  var ratioTxt = (latest.ratio != null) ? latest.ratio.toFixed(2) : '—';
  var zone = mmZone(latest.ratio != null ? latest.ratio : null);
  var head = '<div class="mm-head">' +
    '<div class="mm-current">' +
      '<div class="mm-current-val">' + totalYi + ' <span class="mm-unit">万亿</span></div>' +
      '<div class="mm-current-sub">占流通市值 ' + ratioTxt + '% · ' + escapeHTML(latest.date || '') + ' · ' +
      '<span class="mm-zone ' + zone.cls + '">' + zone.label + '</span></div>' +
    '</div>' +
    '<div class="mm-meta">' +
      '<div class="mm-meta-row"><span>融资余额</span><b>' + rzyeYi + ' 万亿</b></div>' +
      '<div class="mm-meta-row"><span>融券余额</span><b>' + rqyeYi + ' 万亿</b></div>' +
      '<div class="mm-meta-row"><span>口径</span><b>(融资+融券) / (沪+深流通市值)</b></div>' +
    '</div></div>';

  var firstD = dates[0], midD = dates[Math.floor(n / 2)], lastD = dates[n - 1];
  var axisHtml = '<div class="margin-main-axis"><span>' + firstD + '</span><span>' + midD + '</span><span>' + lastD + '</span></div>';

  var srcNote = '<div class="src-note">数据来源：<b>akshare 全A两融账户信息（stock_margin_account_info）+ 沪深两市月末流通市值' +
    '（stock_sse_deal_daily / stock_szse_summary）</b> · 近36个月月末采样 · 口径 = (融资余额 + 融券余额) ÷ (沪流通市值 + 深流通市值)，未含北交所（量级可忽略）。</div>';

  return head + svg + axisHtml + srcNote;
}

// ============= 周期重采样：把日线序列聚合成 周 / 月（取每桶末值，类 K线 周K/月K 收盘） =============
function invMondayOf(dateStr) {
  var dt = new Date(dateStr + 'T00:00:00');
  var day = dt.getDay();                       // 0=周日 .. 6=周六
  var diff = (day === 0 ? -6 : 1 - day);       // 平移到当周周一
  dt.setDate(dt.getDate() + diff);
  var y = dt.getFullYear(), m = dt.getMonth() + 1, dd = dt.getDate();
  return y + '-' + (m < 10 ? '0' + m : m) + '-' + (dd < 10 ? '0' + dd : dd);
}
function invResample(dates, ratio, period) {
  if (period === 'day' || !dates || !dates.length) {
    return { dates: (dates || []).slice(), ratio: (ratio || []).slice() };
  }
  var buckets = {}, order = [];
  for (var i = 0; i < dates.length; i++) {
    var key = (period === 'week') ? invMondayOf(dates[i]) : dates[i].slice(0, 7); // 月: YYYY-MM
    if (!buckets[key]) { buckets[key] = []; order.push(key); }
    buckets[key].push({ date: dates[i], v: ratio[i] });
  }
  var nd = [], nr = [];
  order.forEach(function (k) {
    var arr = buckets[k];
    var last = arr[arr.length - 1];
    nd.push(period === 'month' ? k : last.date);  // 月标签用 YYYY-MM，周/日用末交易日
    nr.push(last.v);
  });
  return { dates: nd, ratio: nr };
}
function invGetSeries(period) {
  var d = getObserveData();
  var hist = d.history || {};
  var ratio = hist.ratio || [];
  var dates = (hist.dates && hist.dates.length === ratio.length) ? hist.dates : [];
  if (!dates.length) dates = ratio.map(function (_, i) { return '' + (i + 1); });
  var s = invResample(dates, ratio, period);
  var label = period === 'day' ? '日K' : (period === 'week' ? '周K' : '月K');
  return { dates: s.dates, ratio: s.ratio, label: label, count: s.ratio.length };
}

// ============= 创新红利比 区域折线图（复用 renderZoneLineChart） =============
function renderInnovationRatioChart(series, d) {
  d = d || getObserveData();
  var cur = d.current || {};
  var years = series.dates, ratio = series.ratio;
  var yearsD = years.slice(), ratioD = ratio.slice();
  var curIdx = -1;
  if (cur.ratio != null && ratioD.length) {
    if (Math.abs(ratioD[ratioD.length - 1] - cur.ratio) < 1e-6) {
      curIdx = ratioD.length - 1;            // 末值即当前
    } else {
      curIdx = ratioD.length;
      yearsD.push(cur.date || '当前');
      ratioD.push(cur.ratio);
    }
  }
  var n = ratio.length;
  var xLabelEvery = Math.max(1, Math.floor(n / 12));
  return renderZoneLineChart({
    years: yearsD, ratio: ratioD, gdp: null,
    thresholds: (d.thresholds || []).map(function (t) { return { v: t.v, label: t.label }; }),
    zones: d.zones || [],
    curIdx: curIdx, yMax: 1.0, yMin: 0,
    yTicks: [0, 0.25, 0.5, 0.75, 1.0], yUnit: '', xLabelEvery: xLabelEvery
  });
}

// 周期切换：仅重渲染图表容器（#invChartBox），保留当前点标注；选择态持久于 invCurrentPeriod（切 Tab 不丢失）
function invSwitchPeriod(p) {
  if (p !== 'day' && p !== 'week' && p !== 'month') return;
  invCurrentPeriod = p;
  var d = getObserveData();
  var box = (typeof document !== 'undefined') ? document.getElementById('invChartBox') : null;
  if (box) box.innerHTML = renderInnovationRatioChart(invGetSeries(p), d);
  if (typeof document !== 'undefined') {
    document.querySelectorAll('.period-btn[data-inv-period]').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-inv-period') === p);
    });
  }
}

// ============= 实时刷新（后端 /api/fetch_observe） =============
function fetchObserveLive() {
  try {
    fetch('/api/fetch_observe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({})
    })
      .then(function (r) { return r.json(); })
      .then(function (d) {
        if (d && d.ok && d.innovation) {
          if (!window.OBSERVE_DATA) window.OBSERVE_DATA = {};
          window.OBSERVE_DATA.current = d.innovation.current;
          if (d.innovation.history) window.OBSERVE_DATA.history = d.innovation.history;
          if (d.buffett && window.BUFFETT_DATA) {
            window.BUFFETT_DATA.current = d.buffett.current || d.buffett;
          }
          if (macroCat === 'observe') renderMacroCategory();
          var r2 = (d.innovation.current.ratio != null) ? d.innovation.current.ratio.toFixed(3) : '';
          macroToast('已更新观察指标（创新红利比 ' + r2 + '）');
        }
      })
      .catch(function () { /* 离线静默，保留快照 */ });
  } catch (e) { /* 忽略 */ }
}

// ============= 单卡刷新按钮分发：每个观察指标卡片「说明」后挂一个「🔄 刷新数据」 =============
// type: 'buffett'（巴菲特A股+美股）| 'csi'（中证红利 000922）| 'margin'（A股两融余额）
// 各自调用真实存在的后端端点，刷新后重渲染整个 observe 视图（保持其他卡不变）。
function obsRefreshCard(type, btn) {
  if (btn) { btn.disabled = true; btn.textContent = '刷新中…'; }
  var ep, payload = {};
  if (type === 'csi') { ep = '/api/fetch_csi_dividend'; }
  else if (type === 'margin') { ep = '/api/fetch_margin'; payload = { all: true }; }
  else { ep = '/api/fetch_observe'; }   // buffett / 创新红利比 走 observe 聚合端点
  try {
    fetch(ep, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    })
      .then(function (r) { return r.json(); })
      .then(function (d) {
        if (btn) { btn.disabled = false; btn.textContent = '🔄 刷新数据'; }
        if (!d || !d.ok) {
          macroToast('刷新失败：' + ((d && d.error) || '未知错误'));
          return;
        }
        if (type === 'csi' && window.CSI_DIVIDEND_DATA) {
          window.CSI_DIVIDEND_DATA.__fetchedAt = Date.now();
        }
        if (type === 'margin' && window.MARKET_MARGIN_DATA) {
          window.MARKET_MARGIN_DATA.__fetchedAt = Date.now();
        }
        if (macroCat === 'observe') renderMacroCategory();
        var label = type === 'csi' ? '中证红利' : (type === 'margin' ? '两融余额' : '巴菲特指数 / 创新红利比');
        macroToast('已刷新：' + label);
      })
      .catch(function () {
        if (btn) { btn.disabled = false; btn.textContent = '🔄 刷新数据'; }
        macroToast('刷新失败：网络错误');
      });
  } catch (e) {
    if (btn) { btn.disabled = false; btn.textContent = '🔄 刷新数据'; }
  }
}

// ============= 中证红利观察指标(000922) 月线 K 线图 =============
// 默认展示 2015 年起月线，叠加三根辅助线：
//   line1: 从 3360 点起按年 4% 复合增长
//   line2: line1 × 1.10
//   line3: line2 × 1.10
function renderCSIDividendCard() {
  var D = (typeof window !== 'undefined' && window.CSI_DIVIDEND_DATA) ? window.CSI_DIVIDEND_DATA : null;
  if (!D || !D.candles || !D.candles.length) {
    return '<div class="placeholder-empty">暂无中证红利(000922)月线数据（运行 python py-backend/fetch_csi_dividend.py 抓取）</div>';
  }
  var candles = D.candles;
  var meta = D.meta || {};
  var latest = D.latest || candles[candles.length - 1];

  // SVG 尺寸
  var W = 680, H = 320, PAD_L = 54, PAD_R = 16, PAD_T = 18, PAD_B = 44;
  var PW = W - PAD_L - PAD_R, PH = H - PAD_T - PAD_B;
  var n = candles.length;

  // Y 域：取 K 线高低 + 辅助线最大最小值，留 5% 边距
  var allVals = [];
  candles.forEach(function (c) { allVals.push(c.high, c.low, c.line1, c.line2, c.line3); });
  var vMax = Math.max.apply(null, allVals);
  var vMin = Math.min.apply(null, allVals);
  var pad = (vMax - vMin) * 0.05;
  var yMax = vMax + pad, yMin = Math.max(0, vMin - pad);
  if (yMax === yMin) { yMax += 1; yMin -= 1; }

  function xOf(i) { return PAD_L + (n <= 1 ? PW / 2 : i / (n - 1) * PW); }
  function yOf(v) { return PAD_T + (1 - (v - yMin) / (yMax - yMin)) * PH; }

  var bodyW = Math.max(1.2, (PW / n) * 0.55);

  var svg = '';

  // 网格 + Y 轴刻度（取 5 个均匀刻度）
  var yTicks = 5;
  for (var k = 0; k <= yTicks; k++) {
    var tv = yMin + (yMax - yMin) * (k / yTicks);
    var yv = yOf(tv);
    svg += '<line x1="' + PAD_L + '" y1="' + yv.toFixed(1) + '" x2="' + (PAD_L + PW) + '" y2="' + yv.toFixed(1) + '" stroke="#ECE6DA" stroke-width="1"/>';
    svg += '<text x="' + (PAD_L - 6) + '" y="' + (yv + 3).toFixed(1) + '" text-anchor="end" font-size="10" fill="#9b9384">' + tv.toFixed(0) + '</text>';
  }

  // 辅助线（line1=基准 4%，line2=+10%，line3=+10%）
  var lineColors = ['#2F5C8F', '#7B9EBD', '#B0C4DE'];
  var lineLabels = ['4% 成长线', '+10% 线', '再 +10% 线'];
  ['line1', 'line2', 'line3'].forEach(function (key, idx) {
    var pts = candles.map(function (c, i) {
      return (i === 0 ? 'M' : 'L') + xOf(i).toFixed(1) + ',' + yOf(c[key]).toFixed(1);
    }).join(' ');
    var color = lineColors[idx];
    svg += '<path d="' + pts + '" fill="none" stroke="' + color + '" stroke-width="1.4" stroke-dasharray="' + (idx === 0 ? '0' : '5 4') + '"/>';
    // 右侧标签只标最后一根
    var lastC = candles[candles.length - 1];
    var lx = xOf(n - 1) + 4;
    var ly = yOf(lastC[key]) - 4;
    svg += '<text x="' + lx.toFixed(1) + '" y="' + ly.toFixed(1) + '" font-size="9" fill="' + color + '">' + lineLabels[idx] + '</text>';
  });

  // 蜡烛图
  candles.forEach(function (c, i) {
    var x = xOf(i);
    var yOpen = yOf(c.open);
    var yClose = yOf(c.close);
    var yHigh = yOf(c.high);
    var yLow = yOf(c.low);
    var up = c.close >= c.open; // A股：红涨绿跌
    var color = up ? '#C0392B' : '#27AE60';
    var top = Math.min(yOpen, yClose);
    var h = Math.max(Math.abs(yOpen - yClose), 0.8);
    // 影线
    svg += '<line x1="' + x.toFixed(1) + '" y1="' + yHigh.toFixed(1) + '" x2="' + x.toFixed(1) + '" y2="' + yLow.toFixed(1) + '" stroke="' + color + '" stroke-width="1"/>';
    // 实体
    svg += '<rect x="' + (x - bodyW / 2).toFixed(1) + '" y="' + top.toFixed(1) + '" width="' + bodyW.toFixed(1) + '" height="' + h.toFixed(1) + '" fill="' + color + '"/>';
  });

  // X 轴标签：每年 12 月显示年份
  for (var j = 0; j < n; j++) {
    var d = candles[j].date;
    if (d && d.length >= 7 && d.substring(5, 7) === '12') {
      var lbl = d.substring(0, 4);
      svg += '<text x="' + xOf(j).toFixed(1) + '" y="' + (H - PAD_B + 16) + '" text-anchor="middle" font-size="9" fill="#9b9384">' + lbl + '</text>';
    }
  }

  // 悬停辅助元素（默认隐藏，由 js/buffett.js 的全局委托事件激活）
  svg += '<line class="buffett-crosshair" x1="0" y1="' + PAD_T + '" x2="0" y2="' + (PAD_T + PH) + '" style="display:none"/>';
  svg += '<circle class="buffett-hover-dot" r="4.5" style="display:none"/>';

  // 悬停数值：该月全部 K 线数值 + 三根辅助线数值（data-pts 供全局 hover tooltip 取用）
  function fmtP(v) { return (v == null || isNaN(v)) ? '—' : Number(v).toFixed(2); }
  function fmtPct(v) { return (v == null || isNaN(v)) ? '—' : ((v > 0 ? '+' : '') + Number(v).toFixed(2) + '%'); }
  function dirCls(v) { return (v == null || isNaN(v)) ? '' : (v >= 0 ? 'up' : 'down'); }
  var pts = candles.map(function (c, i) {
    var mPct = (c.open ? (c.close - c.open) / c.open * 100 : null);
    var devPct = (c.line1 ? (c.close - c.line1) / c.line1 * 100 : null);
    var volTxt = (c.volume == null || isNaN(c.volume)) ? '—' : (c.volume / 1e8).toFixed(2) + ' 亿';
    return {
      xb: Number(xOf(i).toFixed(1)),
      yb: Number(yOf(c.close).toFixed(1)),
      label: c.date + ' · 月线',
      val: fmtP(c.close),
      sub: '收盘价',
      rows: [
        ['开盘', fmtP(c.open)],
        ['最高', fmtP(c.high)],
        ['最低', fmtP(c.low)],
        ['月涨跌', fmtPct(mPct), dirCls(mPct)],
        ['成交量', volTxt, 'dim'],
        ['4% 成长线', fmtP(c.line1), 'sep'],
        ['+10% 线', fmtP(c.line2)],
        ['再 +10% 线', fmtP(c.line3)],
        ['距成长线', fmtPct(devPct), dirCls(devPct)]
      ]
    };
  });
  var ptsAttr = JSON.stringify(pts)
    .replace(/&/g, '&amp;').replace(/"/g, '&quot;')
    .replace(/</g, '&lt;').replace(/>/g, '&gt;');

  var chartSvg = '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" preserveAspectRatio="xMidYMid meet" class="buffett-chart-svg" data-pts="' + ptsAttr + '">' + svg + '</svg>';

  // 头部读数
  var up = latest.close >= latest.open;
  var changePct = ((latest.close - latest.open) / latest.open * 100);
  var changeStr = (up ? '+' : '') + changePct.toFixed(2) + '%';
  var colorCls = up ? 'buffett-ext-high' : 'buffett-ext-low';

  var html = '';
  html += '<div class="buffett-head">';
  html += '<div class="buffett-current">' +
    '<div class="buffett-current-val">' + latest.close.toFixed(2) + '</div>' +
    '<div class="buffett-current-sub">' + escapeHTML(latest.date) + ' · 中证红利(000922) · 月线</div>' +
    '</div>';
  html += '<div class="buffett-meta">' +
    '<div class="buffett-meta-row"><span>月开盘</span><b>' + latest.open.toFixed(2) + '</b></div>' +
    '<div class="buffett-meta-row"><span>月最高</span><b>' + latest.high.toFixed(2) + '</b></div>' +
    '<div class="buffett-meta-row"><span>月最低</span><b>' + latest.low.toFixed(2) + '</b></div>' +
    '<div class="buffett-meta-row"><span>月涨跌</span><b class="' + colorCls + '">' + changeStr + '</b></div>' +
    '</div>';
  html += '</div>';

  html += '<div class="buffett-chart-wrap">' + chartSvg + '</div>';

  // 说明
  html += '<div class="buffett-read">';
  html += '<div class="cap-sub-label">辅助线与观察说明</div>';
  html += '<div class="buffett-read-text">' +
    '中证红利(000922)长期年化成长约 <b>4%</b>，历史波动约 <b>±20%</b>。' +
    '图中<b style="color:#2F5C8F">蓝色实线</b>为从 3360 点起按 4% 年化的成长轨道；' +
    '<b style="color:#7B9EBD">虚线</b>为其 +10% 与再 +10% 的估值上沿。' +
    '当指数接近或突破上方虚线时，意味着相对成长轨道已进入偏贵区域；' +
    '回落至蓝色实线附近则为成长轨道中枢。数据来源：' + escapeHTML(meta.source || '腾讯财经公开接口') + '，更新于 ' + escapeHTML(meta.updated || '') + '。' +
    '</div>';
  html += '</div>';

  if (meta.note) {
    html += '<div class="policy-disclaimer buffett-note">' + escapeHTML(meta.note) + '</div>';
  }

  return html;
}
