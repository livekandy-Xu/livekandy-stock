// ============= 首页「📊 宏观经济」统一模块（原生 JS 拼接 innerHTML，全局函数，无框架） =============
// 整合：原「国家政策」(policy.js) +「美国政策」(us_policy.js) 两个首页板块，叠加 3.1 宏观经济数据跟踪。
// 纯加法扩展：在 js/us_policy.js 之后加载。本文件只新增全局函数，不改动任何现有逻辑。
// 入口：showMacro(category) —— 由 js/list.js 列表头的「📊 宏观经济」按钮触发。
// 依赖：window.MACRO_DATA（macro_data.js）；
//       复用 policy.js 的 getNationalPolicyData()/escapeHTML()/各 render* 函数；
//       复用 us_policy.js 的 getUSPolicyData()/各 renderUS* 函数。

// ============= 模块级状态（原生全局作用域，单一真相源） =============
var macroCat = 'china';        // 'china' | 'global' | 'events' | 'observe'
var macroRange = '1y';         // '3m' | '6m' | '1y' | '3y' | 'custom'
var macroManualEvents = [];    // 用户手动录入的政策事件
var macroCalSubs = {};         // 经济日历订阅 { id: true }
var macroLastFetched = Date.now(); // 模拟"打开即拉取"的时间戳
// —— 近期关注筛选 + 实时指标覆盖（刷新后填充）——
var macroFocusFilter = 'all';  // 'all' | 'policy' | 'industry' | 'calendar'
var macroLiveIndicators = {};  // key -> {current,prev,yoy,spark,source,live}
var macroLiveAt = null;        // 真实拉取时间戳(ms)
var macroLiveSource = null;

var MACRO_MANUAL_KEY = 'macro_manual_events';
var MACRO_SUB_KEY = 'macro_cal_subs';

// ============= 取数据 + 加载持久化 =============
function getMacroData() {
  return window.MACRO_DATA || {};
}

function loadMacroPersisted() {
  try {
    const m = JSON.parse(stateGet(MACRO_MANUAL_KEY) || '[]');
    if (Array.isArray(m)) macroManualEvents = m;
  } catch (e) { macroManualEvents = []; }
  try {
    const s = JSON.parse(stateGet(MACRO_SUB_KEY) || '{}');
    if (s && typeof s === 'object') macroCalSubs = s;
  } catch (e) { macroCalSubs = {}; }
}

// ============= 入口 =============
function showMacro(category) {
  if (category) macroCat = category;
  homeView = 'macro';
  loadMacroPersisted();
  macroLastFetched = Date.now(); // 模拟"打开应用即拉取最新数据"
  const el = document.getElementById('mainContent');
  if (!el) return;
  el.innerHTML = renderMacroShell();
  // 惰性渲染当前分类
  renderMacroCategory();
}

// 外壳：返回按钮 + 标题 + 顶部操作(刷新/时间范围) + 三分类 Tab + 内容挂载点
function renderMacroShell() {
  const d = getMacroData();
  const meta = d.meta || {};
  return '' +
    '<button class="back-btn" onclick="homeView=\'list\';renderStockList();">← 返回列表</button>' +
    '<div class="list-header" style="margin-bottom:12px">' +
      '<h1>📊 宏观经济</h1>' +
      '<p>中国 + 全球关键宏观指标 · 政策事件 · 经济日历（整合国家政策 / 美国政策板块）</p>' +
      '<div class="policy-disclaimer">' + escapeHTML(meta.note || '') + '</div>' +
    '</div>' +
    // 顶部操作条：刷新数据 + 时间范围
    '<div class="macro-toolbar">' +
      '<button id="macroRefreshBtn" class="refresh-btn" style="background:#2f7ed8" onclick="refreshMacroData()">🔄 刷新数据</button>' +
      '<span class="macro-range-label">时间范围：</span>' +
      '<span class="macro-range-group">' +
        (d.rangeOptions || []).map(function (r) {
          return '<span class="macro-range-tag' + (r.key === macroRange ? ' active' : '') +
            '" onclick="setMacroRange(\'' + r.key + '\')">' + escapeHTML(r.label) + '</span>';
        }).join('') +
      '</span>' +
      '<span id="macroLiveBadge"></span>' +
      '<span class="macro-fetched" id="macroFetchedLabel">' + fetchedLabelHTML() + '</span>' +
    '</div>' +
    // 三分类 Tab
    '<div class="macro-tabs">' +
      macroTabBtn('china', '🇨🇳 中国宏观') +
      macroTabBtn('global', '🇺🇸 美国宏观') +
      macroTabBtn('events', '📌 政策事件') +
      macroTabBtn('observe', '🔭 观察指标') +
    '</div>' +
    '<div id="macro-category-root"></div>' +
    '<div id="macroModal" class="cel-modal-mask" style="display:none" onclick="if(event.target===this)closeMacroModal()"></div>';
}

function macroTabBtn(cat, label) {
  return '<span class="macro-tab' + (cat === macroCat ? ' active' : '') +
    '" data-cat="' + cat + '" onclick="switchMacroTab(\'' + cat + '\')">' + escapeHTML(label) + '</span>';
}

// Tab 切换
function switchMacroTab(cat) {
  macroCat = cat;
  const el = document.getElementById('mainContent');
  if (!el) return;
  // 仅重渲染 Tab 高亮 + 内容区，保留外壳
  const tabs = el.querySelectorAll('.macro-tab');
  if (tabs && tabs.length) {
    tabs.forEach(function (t) {
      const c = t.getAttribute('data-cat');
      t.classList.toggle('active', c === cat);
    });
  }
  renderMacroCategory();
}

// 时间范围切换
function setMacroRange(range) {
  macroRange = range;
  const el = document.getElementById('mainContent');
  if (el) {
    el.querySelectorAll('.macro-range-tag').forEach(function (t) {
      const k = t.getAttribute('data-range');
      t.classList.toggle('active', k === range);
    });
  }
  renderMacroCategory(); // 重渲染指标卡 sparkline
}

// 刷新数据：重排 + 触发真实拉取（有后端则覆盖实时指标）
function refreshMacroData() {
  macroLastFetched = Date.now();
  var btn = document.getElementById('macroRefreshBtn');
  if (btn) { btn.disabled = true; btn.textContent = '🔄 刷新中…'; }
  renderMacroCategory(); // 立即重排（不等待网络）
  fetchMacroLive();
  if (typeof fetchObserveLive === 'function') fetchObserveLive();
}

// 时间戳展示：有实时数据则标"实时更新于"，否则"更新于"
function fetchedLabelHTML() {
  if (macroLiveAt) return '实时更新于 ' + fmtTime(macroLiveAt);
  return '更新于 ' + fmtTime(macroLastFetched);
}

function updateMacroFetchedLabel() {
  var el = document.getElementById('macroFetchedLabel');
  if (el) el.innerHTML = fetchedLabelHTML();
  var badge = document.getElementById('macroLiveBadge');
  if (badge) badge.innerHTML = macroLiveAt ? '<span class="macro-live-badge">● 实时</span>' : '';
}

// 轻量 toast（无外部依赖）
function macroToast(msg) {
  var t = document.getElementById('macroToast');
  if (!t) {
    t = document.createElement('div');
    t.id = 'macroToast';
    t.className = 'macro-toast';
    document.body.appendChild(t);
  }
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(macroToast._t);
  macroToast._t = setTimeout(function () { t.classList.remove('show'); }, 2600);
}

// 调用后端 /api/fetch_macro 拉取实时指标；失败/离线则保持示例数据
function fetchMacroLive() {
  function restoreBtn() {
    var btn = document.getElementById('macroRefreshBtn');
    if (btn) { btn.disabled = false; btn.textContent = '🔄 刷新数据'; }
  }
  try {
    fetch('/api/fetch_macro', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({})
    })
      .then(function (r) { return r.json(); })
      .then(function (d) {
        restoreBtn();
        if (d && d.indicators && Object.keys(d.indicators).length) {
          macroLiveIndicators = d.indicators;
          macroLiveAt = d.fetchedAt || Date.now();
          macroLiveSource = d.source || 'akshare';
          updateMacroFetchedLabel();
          if (macroCat === 'china' || macroCat === 'global' || macroCat === 'observe') renderMacroCategory();
          macroToast('已更新实时宏观指标（' + (d.coverage || Object.keys(d.indicators).length) + '）');
        } else {
          updateMacroFetchedLabel();
          macroToast('暂无可用的实时宏观数据，使用示例数据');
        }
      })
      .catch(function () {
        restoreBtn();
        updateMacroFetchedLabel();
        // file:// 或无后端：静默保持示例数据
      });
  } catch (e) {
    restoreBtn();
    updateMacroFetchedLabel();
  }
}

// ============= 分类内容渲染 =============
function renderMacroCategory() {
  const root = document.getElementById('macro-category-root');
  if (!root) return;
  if (macroCat === 'china') root.innerHTML = renderChinaMacro();
  else if (macroCat === 'global') root.innerHTML = renderGlobalMacro();
  else if (macroCat === 'observe') root.innerHTML = renderObserve();
  else root.innerHTML = renderPolicyEvents();
  // 上下文笔记：宏观视图挂卡片级「📝」徽标（模块级 rail 在此跳过，避免与卡片级重复）
  setTimeout(function () { noteDecorateMacroView(macroCat, true); }, 0);
  // 板块说明：宏观视图卡片标题注入「📖 说明」入口（模块级 rail 在此跳过）
  setTimeout(function () { decorateSectionExplainMacro(macroCat, true); }, 0);
}

// ---- 中国宏观 ----
function renderChinaMacro() {
  const d = getMacroData();
  let html = renderIndicatorSection(d.chinaIndicators || [], '中国宏观指标', 'cn');
  // 复用原「国家政策」7 张卡（仅内部渲染，无独立 header/返回）
  const np = getNationalPolicyData();
  html +=
    panelCard('政策事件时间轴', renderPolicyTimeline(np.timeline)) +
    panelCard('五年规划对比（' + escapeHTML(np.fiveYearPlans.compare || '') + '）', renderFiveYearPlanCompare(np.fiveYearPlans)) +
    panelCard('📜 重点规划逐字对比（十二五→十三五→十四五 · 15年）', renderPlanLiteralDiff()) +
    panelCard('中央经济工作会议基调', renderCewc(np.cewc)) +
    panelCard('💰 货币政策 · 利率与汇率变化', renderMonetaryPolicy(np.monetaryPolicy)) +
    panelCard('两会落实', renderLiangHui(np.lianghui)) +
    panelCard('政策引导方向 · 投资主题映射', renderPolicyDirection(np.directionThemes)) +
    panelCard('📅 重大会议政策预告（未来12个月）', renderPolicyForecast(np.forecast));
  return html;
}

// ---- 全球指标 ----
function renderGlobalMacro() {
  const d = getMacroData();
  let html = renderIndicatorSection(d.globalIndicators || [], '全球 / 美国指标', 'us');
  // 复用原「美国政策」7 张卡
  const up = getUSPolicyData();
  html +=
    panelCard('🇺🇸 美国政策事件时间轴', renderUSTimeline(up.timeline)) +
    panelCard('政党政策对比（' + escapeHTML(up.partyCompare.compare || '') + '）', renderUSPartyCompare(up.partyCompare)) +
    panelCard('美联储政策定调', renderUSFomc(up.fomc)) +
    panelCard('国会立法落实', renderUSCongress(up.congress)) +
    panelCard('政策引导方向 · 投资主题映射（A股/港股/全球）', renderUSDirection(up.directionThemes)) +
    panelCard('📅 重大会议政策预告（未来12个月）', renderUSForecast(up.forecast)) +
    panelCard('💵 美国货币政策变化', renderUSMonetary(up.monetaryPolicy));
  return html;
}

function panelCard(title, inner, actionHTML) {
  var action = actionHTML ? '<div class="panel-card-action">' + actionHTML + '</div>' : '';
  return '<div class="panel-card"><div class="panel-card-title">' + escapeHTML(title) + action + '</div>' + (inner || '') + '</div>';
}

// ============= 指标卡区（sparkline + 当前值/前值/同比 + 更新蓝点） =============
function renderIndicatorSection(indicators, title, region) {
  const d = getMacroData();
  const order = d.categoryOrder || ['增长', '通胀', '流动性', '外部环境'];
  const titles = d.categoryTitles || {};
  // 按子类别分组
  const groups = {};
  indicators.forEach(function (it) {
    const c = it.category || '其他';
    (groups[c] = groups[c] || []).push(it);
  });

  let html = '<div class="panel-card"><div class="panel-card-title">' + escapeHTML(title) +
    ' · 指标卡（当前值 / 前值 / 同比 / 近12月趋势）</div>';

  order.forEach(function (cat) {
    const list = groups[cat];
    if (!list || !list.length) return;
    html += '<div class="cap-sub-label">' + escapeHTML(titles[cat] || cat) + '</div>';
    html += '<div class="macro-ind-grid">';
    list.forEach(function (it) {
      html += renderIndicatorCard(it, region);
    });
    html += '</div>';
  });
  // 其它未列在 order 中的类别
  Object.keys(groups).forEach(function (cat) {
    if (order.indexOf(cat) >= 0) return;
    html += '<div class="cap-sub-label">' + escapeHTML(cat) + '</div><div class="macro-ind-grid">';
    groups[cat].forEach(function (it) { html += renderIndicatorCard(it, region); });
    html += '</div>';
  });

  html += '<div class="src-note">数据来源：<b>国家统计局 / 央行 / 海关总署 等公开宏观指标</b>，基线为静态样本（<code>macro_data.js</code>，已整理至最近可得月份）；点击页内「刷新数据」按钮触发 <code>/api/fetch_macro</code>（akshare）拉取实时值并覆盖当前值/前值/趋势。未刷新时显示静态样本，非实时。</div>';
  html += '</div>';
  return html;
}

function renderIndicatorCard(it, region) {
  region = region || 'china';
  // 实时覆盖：刷新后若后端返回该指标，则使用实时值
  var live = (typeof macroLiveIndicators !== 'undefined' && macroLiveIndicators[it.key]) || null;
  var current = live ? live.current : it.current;
  var prev = live ? live.prev : it.prev;
  var yoy = live ? live.yoy : it.yoy;
  var spark = (live && live.spark && live.spark.length) ? live.spark : it.spark;
  var dot = live ? '<span class="macro-live-dot" title="实时数据 (akshare)"></span>' : '';
  // 同比配色
  var yoyCls = /[↑+]|利好|走强|宽松|放量|净流入|回落|降温|走弱/.test(yoy) ? 'macro-yoy-up' :
                 (/[↓-]/.test(yoy) ? 'macro-yoy-down' : 'macro-yoy-flat');
  var sliced = sliceTrend(spark || [], macroRange);
  var sparkSvg = renderSparkline(sliced);
  var note = (live ? 'akshare 实时' : it.source) ? '<div class="macro-ind-src">' + escapeHTML(live ? 'akshare 实时' : it.source) + '</div>' : '';
  return '<div class="macro-ind-card macro-ind-clickable' + (live ? ' macro-ind-live' : '') + '" onclick="showMacroIndicatorDetail(\'' + region + '\',\'' + it.key + '\')" title="点击查看 12 个月趋势与时间点细节">' +
    dot +
    '<div class="macro-ind-name">' + escapeHTML(it.name) + '</div>' +
    '<div class="macro-ind-current">' + escapeHTML(current) + '</div>' +
    '<div class="macro-ind-row"><span class="macro-ind-k">前值</span><span>' + escapeHTML(prev) + '</span></div>' +
    '<div class="macro-ind-row"><span class="macro-ind-k">同比</span><span class="' + yoyCls + '">' + escapeHTML(yoy) + '</span></div>' +
    '<div class="macro-ind-spark">' + sparkSvg + '</div>' +
    note +
    '<div class="macro-ind-more">查看 12 月趋势详情 ›</div>' +
  '</div>';
}

// ============= 指标卡详情弹层（点击查看：当前值/前值/同比 + 近12月趋势大图 + 时间点明细表） =============
function showMacroIndicatorDetail(region, key) {
  region = region || 'china';
  const list = region === 'global' ? (getMacroData().globalIndicators || []) : (getMacroData().chinaIndicators || []);
  const it = list.filter(function (x) { return x.key === key; })[0];
  if (!it) return;
  const modal = document.getElementById('macroModal');
  if (!modal) return;
  modal.innerHTML = renderMacroIndicatorDetailHTML(it);
  modal.style.display = 'flex';
}

function closeMacroModal() {
  const m = document.getElementById('macroModal');
  if (m) m.style.display = 'none';
}

function renderMacroIndicatorDetailHTML(it) {
  const d = getMacroData();
  // 实时覆盖
  const live = (typeof macroLiveIndicators !== 'undefined' && macroLiveIndicators[it.key]) || null;
  if (live) {
    it = Object.assign({}, it, {
      current: live.current, prev: live.prev, yoy: live.yoy,
      spark: (live.spark && live.spark.length) ? live.spark : it.spark,
      source: 'akshare 实时'
    });
  }
  const labels = d.monthLabels || [];
  const history = (it.spark || []).map(function (v, i) {
    return { date: labels[i] || ('M' + (i + 1)), value: v };
  });
  const unit = it.unit || '';
  const yoyCls = /[↑+]|利好|走强|宽松|放量|净流入|回落|降温|走弱/.test(it.yoy) ? 'macro-yoy-up' :
                 (/[↓-]/.test(it.yoy) ? 'macro-yoy-down' : 'macro-yoy-flat');
  return '<div class="cel-modal">' +
    '<div class="cel-modal-head"><b>' + escapeHTML(it.name) + '</b>' +
      '<span class="cel-modal-close" onclick="closeMacroModal()">✕</span></div>' +
    '<div class="cap-sub-label">当前值</div>' +
    '<div class="macro-detail-current">' + escapeHTML(it.current) + ' <span class="macro-detail-unit">' + escapeHTML(unit) + '</span></div>' +
    '<div class="macro-detail-rows">' +
      '<div class="macro-detail-row"><span class="macro-detail-k">前值</span><span>' + escapeHTML(it.prev) + '</span></div>' +
      '<div class="macro-detail-row"><span class="macro-detail-k">同比</span><span class="' + yoyCls + '">' + escapeHTML(it.yoy) + '</span></div>' +
      '<div class="macro-detail-row"><span class="macro-detail-k">分类</span><span>' + escapeHTML(it.category || '') + '</span></div>' +
    '</div>' +
    '<div class="cap-sub-label">近 12 个月趋势（点击图中数据点查看具体月份）</div>' +
    '<div class="macro-detail-chart">' + renderMacroDetailChart(history) + '</div>' +
    '<div class="cap-sub-label">细节时间点指标（近 12 个月）</div>' +
    renderMacroDetailTable(history) +
    (it.source ? '<div class="macro-ind-src">来源：' + escapeHTML(it.source) + '</div>' : '') +
  '</div>';
}

// 详情大图：带数值 y 轴 + 月份 x 轴 + 数据点 + 末值标注
function renderMacroDetailChart(history) {
  if (!history || history.length < 2) return '<svg class="macro-spark" viewBox="0 0 120 32"></svg>';
  const W = 680, H = 260, PAD_L = 46, PAD_R = 18, PAD_T = 14, PAD_B = 34;
  const PW = W - PAD_L - PAD_R, PH = H - PAD_T - PAD_B;
  const vals = history.map(function (h) { return h.value; });
  let vMin = Math.min.apply(null, vals), vMax = Math.max.apply(null, vals);
  if (vMin === vMax) { vMin -= 1; vMax += 1; }
  const pad = (vMax - vMin) * 0.08;
  const lo = vMin - pad, hi = vMax + pad;
  const x = function (i) { return PAD_L + (history.length <= 1 ? 0 : i / (history.length - 1) * PW); };
  const y = function (v) { return PAD_T + (1 - (v - lo) / (hi - lo)) * PH; };
  const fmtV = function (v) { return (Math.round(v * 100) / 100).toString(); };

  let grid = '';
  [lo, (lo + hi) / 2, hi].forEach(function (t) {
    grid += '<line x1="' + PAD_L + '" y1="' + y(t).toFixed(1) + '" x2="' + (PAD_L + PW) + '" y2="' + y(t).toFixed(1) + '" stroke="#eee" stroke-width="1"/>';
    grid += '<text x="' + (PAD_L - 6) + '" y="' + (y(t) + 3).toFixed(1) + '" text-anchor="end" font-size="10" fill="#999">' + fmtV(t) + '</text>';
  });

  let pts = '';
  history.forEach(function (h, i) { pts += x(i).toFixed(1) + ',' + y(h.value).toFixed(1) + ' '; });
  const up = history[history.length - 1].value >= history[0].value;
  const stroke = up ? '#e74c3c' : '#27ae60';

  let xl = '';
  history.forEach(function (h, i) {
    if (i % 2 === 0 || i === history.length - 1) {
      xl += '<text x="' + x(i).toFixed(1) + '" y="' + (PAD_T + PH + 16) + '" text-anchor="middle" font-size="9" fill="#999">' + escapeHTML(h.date || '') + '</text>';
    }
  });

  let dots = '';
  history.forEach(function (h, i) {
    dots += '<circle cx="' + x(i).toFixed(1) + '" cy="' + y(h.value).toFixed(1) + '" r="2.5" fill="' + stroke + '"><title>' + escapeHTML(h.date || '') + '：' + fmtV(h.value) + '</title></circle>';
  });
  const last = history[history.length - 1];
  const lastLabel = '<text x="' + x(history.length - 1).toFixed(1) + '" y="' + (y(last.value) - 7).toFixed(1) + '" text-anchor="middle" font-size="10" fill="' + stroke + '">' + fmtV(last.value) + '</text>';

  return '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" preserveAspectRatio="xMidYMid meet" class="macro-detail-svg">' +
    grid + dots +
    '<polyline points="' + pts.trim() + '" fill="none" stroke="' + stroke + '" stroke-width="1.8"/>' +
    xl + lastLabel +
    '</svg>';
}

// 时间点明细表（倒序，最新=当前值 高亮）
function renderMacroDetailTable(history) {
  if (!history || !history.length) return '<div class="placeholder-empty sm">暂无时间点数据</div>';
  const fmtV = function (v) { return (Math.round(v * 100) / 100).toString(); };
  const rows = history.slice().reverse().map(function (h, i) {
    const isCur = i === 0;
    return '<tr class="' + (isCur ? 'macro-detail-row-cur' : '') + '">' +
      '<td>' + escapeHTML(h.date || '') + '</td>' +
      '<td class="macro-detail-tval">' + fmtV(h.value) + '</td></tr>';
  }).join('');
  return '<div class="macro-detail-table-wrap"><table class="macro-detail-table">' +
    '<thead><tr><th>月份</th><th>数值</th></tr></thead><tbody>' + rows + '</tbody></table></div>';
}

// 时间范围 → 截取趋势数组
function sliceTrend(arr, range) {
  if (!arr || !arr.length) return [];
  let n = arr.length;
  if (range === '3m') n = Math.min(3, arr.length);
  else if (range === '6m') n = Math.min(6, arr.length);
  else if (range === '1y' || range === 'custom') n = arr.length; // 样本仅12月
  else if (range === '3y') n = arr.length; // 样本不足36月，取全部
  return arr.slice(arr.length - n);
}

// ============= Sparkline（SVG 迷你趋势图） =============
function renderSparkline(values) {
  if (!values || values.length < 2) return '<svg class="macro-spark" viewBox="0 0 120 32"></svg>';
  const W = 120, H = 32, pad = 3;
  const min = Math.min.apply(null, values);
  const max = Math.max.apply(null, values);
  const span = (max - min) || 1;
  const stepX = (W - pad * 2) / (values.length - 1);
  const pts = values.map(function (v, i) {
    const x = pad + i * stepX;
    const y = pad + (H - pad * 2) * (1 - (v - min) / span);
    return x.toFixed(1) + ',' + y.toFixed(1);
  });
  const last = pts[pts.length - 1].split(',');
  const up = values[values.length - 1] >= values[0];
  const color = up ? '#2e9e5b' : '#d6453d';
  return '<svg class="macro-spark" viewBox="0 0 ' + W + ' ' + H + '">' +
    '<polyline points="' + pts.join(' ') + '" fill="none" stroke="' + color + '" stroke-width="1.5"/>' +
    '<circle cx="' + last[0] + '" cy="' + last[1] + '" r="2" fill="' + color + '"/>' +
  '</svg>';
}

// ============= 政策事件 Tab =============
function renderPolicyEvents() {
  const d = getMacroData();
  let html = '';

  // 1) 近期关注（优先：未来即将发生 + 近半年已发生，按时间排序）
  html += '<div class="panel-card"><div class="panel-card-title">📌 近期关注（未来即将发生 + 近半年已发生，按时间排序）</div>';
  html += renderNearTermFocus();
  html += '</div>';

  // 2) 全部事件时间线（政策 + 行业论坛 + 手动，倒序）
  html += '<div class="panel-card"><div class="panel-card-title">全部事件时间线（中国政策 + 美国政策 + 行业论坛 + 手动）</div>';
  html += renderCombinedEvents();
  html += '</div>';

  // 3) 用户手动录入
  html += '<div class="panel-card"><div class="panel-card-title">➕ 手动录入政策 / 行业事件</div>';
  html += renderManualEntryForm();
  html += '</div>';

  // 4) 经济日历（未来 7-30 天）
  html += '<div class="panel-card"><div class="panel-card-title">📅 经济日历（未来发布）</div>';
  html += renderEconomicCalendar(d.economicCalendar || []);
  html += '</div>';

  return html;
}

// 日期解析：'YYYY-MM' / 'YYYY-MM-DD' → 时间戳；范围(如 2026-2030)或非日期 → null
function parseYM(s) {
  if (!s || typeof s !== 'string') return null;
  s = s.trim();
  if (s === '待定' || s === '') return null;
  const m = s.match(/^(\d{4})[-/](\d{1,2})(?:[-/](\d{1,2}))?/);
  if (!m) return null;
  const y = +m[1], mo = (+m[2]) - 1, dd = m[3] ? +m[3] : 1;
  if (mo < 0 || mo > 11 || dd < 1 || dd > 31) return null;
  const t = new Date(y, mo, dd).getTime();
  return isNaN(t) ? null : t;
}

// 计算事项状态：即将 / 近半年已发生 / 已发生(更早)
function macroItemStatus(dateStr) {
  const t = parseYM(dateStr);
  if (!t) return { isFuture: false, status: 'past', ts: 0 };
  const now = Date.now();
  const half = 182 * 24 * 3600 * 1000;
  if (t > now) return { isFuture: true, status: 'soon', ts: t };
  if (now - t <= half) return { isFuture: false, status: 'recent', ts: t };
  return { isFuture: false, status: 'past', ts: t };
}

// 近期关注：合并 政策 + 行业论坛 + 经济日历，仅保留「即将 + 近半年已发生」，按时间排序
function renderNearTermFocus() {
  const d = getMacroData();
  const np = getNationalPolicyData();
  const up = getUSPolicyData();
  let items = [];
  (np.timeline || []).forEach(function (e) {
    items.push({ kind: 'policy', region: 'cn', date: e.date, type: e.type, name: e.name, summary: e.summary });
  });
  (up.timeline || []).forEach(function (e) {
    items.push({ kind: 'policy', region: 'us', date: e.date, type: e.type, name: e.name, summary: e.summary });
  });
  (d.industryEvents || []).forEach(function (e) {
    items.push({ kind: 'industry', region: e.region || 'cn', date: e.date, type: e.type || '论坛', name: e.name, summary: e.summary, tags: e.tags });
  });
  (d.economicCalendar || []).forEach(function (c) {
    items.push({ kind: 'calendar', region: c.region || 'cn', date: c.date, type: c.type, name: c.event, summary: c.note });
  });

  // 过滤：仅 即将 + 近半年已发生；并按 kind 过滤
  items = items.filter(function (it) {
    const st = macroItemStatus(it.date);
    if (st.status === 'past') return false;
    if (macroFocusFilter !== 'all' && it.kind !== macroFocusFilter) return false;
    return true;
  });

  // 排序：即将(升序) → 近半年已发生(降序)
  items.sort(function (a, b) {
    const sa = macroItemStatus(a.date), sb = macroItemStatus(b.date);
    const fa = sa.isFuture ? 0 : 1, fb = sb.isFuture ? 0 : 1;
    if (fa !== fb) return fa - fb;
    if (fa === 0) return sa.ts - sb.ts;   // 即将：越早越靠前
    return sb.ts - sa.ts;                  // 已发生：越新越靠前
  });

  const chips = [['all', '全部'], ['policy', '政策'], ['industry', '行业论坛'], ['calendar', '经济日历']];
  const chipHtml = '<div class="macro-focus-chips">' + chips.map(function (c) {
    return '<span class="macro-focus-chip' + (c[0] === macroFocusFilter ? ' active' : '') +
      '" onclick="setMacroFocusFilter(\'' + c[0] + '\')">' + escapeHTML(c[1]) + '</span>';
  }).join('') + '</div>';

  if (!items.length) return chipHtml + '<div class="placeholder-empty">当前筛选下暂无近期关注事项</div>';

  const list = items.map(function (it) {
    const st = macroItemStatus(it.date);
    const badgeCls = st.isFuture ? 'mf-soon' : 'mf-recent';
    const badgeTxt = st.isFuture ? '即将' : '近半年已发生';
    const rc = it.region === 'cn' ? 'me-cn' : it.region === 'us' ? 'me-us' : it.region === 'global' ? 'me-global' : 'me-manual';
    const kindTxt = it.kind === 'policy' ? '政策' : it.kind === 'industry' ? '行业' : '日历';
    const tags = (it.tags || []).map(function (t) {
      return '<span class="macro-ev-tag">' + escapeHTML(t) + '</span>';
    }).join('');
    return '<div class="macro-focus-item">' +
      '<span class="mf-badge ' + badgeCls + '">' + badgeTxt + '</span>' +
      '<div class="macro-focus-body">' +
        '<div class="macro-focus-head">' +
          '<span class="mf-kind mf-kind-' + it.kind + '">' + kindTxt + '</span>' +
          '<span class="macro-ev-name">' + escapeHTML(it.name) + '</span>' +
          '<span class="macro-ev-date">' + escapeHTML(it.date) + '</span>' +
        '</div>' +
        (it.summary ? '<div class="macro-ev-summary">' + escapeHTML(it.summary) + '</div>' : '') +
        (tags ? '<div class="macro-ev-tags">' + tags + '</div>' : '') +
      '</div>' +
    '</div>';
  }).join('');
  return chipHtml + '<div class="macro-focus-list">' + list + '</div>';
}

function setMacroFocusFilter(f) {
  macroFocusFilter = f;
  const root = document.getElementById('macro-category-root');
  if (root) renderMacroCategory();
}

// 合并中国 + 美国政策时间轴 + 行业论坛 + 手动 为统一事件列表
function renderCombinedEvents() {
  const np = getNationalPolicyData();
  const up = getUSPolicyData();
  const d = getMacroData();
  let events = [];
  (np.timeline || []).forEach(function (e) {
    events.push({ kind: 'policy', region: 'cn', regionLabel: '中国', date: e.date, type: e.type, name: e.name, summary: e.summary });
  });
  (up.timeline || []).forEach(function (e) {
    events.push({ kind: 'policy', region: 'us', regionLabel: '美国', date: e.date, type: e.type, name: e.name, summary: e.summary });
  });
  (d.industryEvents || []).forEach(function (e) {
    events.push({ kind: 'industry', region: e.region || 'cn', regionLabel: ({ cn: '中国', us: '美国', global: '全球' })[e.region] || '全球', date: e.date, type: e.type || '论坛', name: e.name, summary: e.summary, tags: e.tags });
  });
  // 手动事件
  macroManualEvents.forEach(function (e) {
    events.push({ kind: 'manual', region: 'manual', regionLabel: '手动', date: e.date || '—', type: e.impact || '中性', name: e.title, summary: e.summary, tags: e.tags });
  });
  // 按日期倒序
  events.sort(function (a, b) { return String(b.date) > String(a.date) ? 1 : -1; });

  if (!events.length) return '<div class="placeholder-empty">暂无数据</div>';
  const items = events.map(function (ev) {
    const rc = ev.region === 'cn' ? 'me-cn' : ev.region === 'us' ? 'me-us' : ev.region === 'global' ? 'me-global' : 'me-manual';
    const kindTxt = ev.kind === 'policy' ? '政策' : ev.kind === 'industry' ? '行业' : '手动';
    const tags = (ev.tags || []).map(function (t) {
      return '<span class="macro-ev-tag">' + escapeHTML(t) + '</span>';
    }).join('');
    return '<div class="macro-ev-item">' +
      '<span class="macro-ev-dot ' + rc + '"></span>' +
      '<div class="macro-ev-body">' +
        '<div class="macro-ev-head">' +
          '<span class="mf-kind mf-kind-' + ev.kind + '">' + kindTxt + '</span>' +
          '<span class="macro-ev-region ' + rc + '">' + escapeHTML(ev.regionLabel) + '</span>' +
          '<span class="macro-ev-type">' + escapeHTML(ev.type) + '</span>' +
          '<span class="macro-ev-name">' + escapeHTML(ev.name) + '</span>' +
          '<span class="macro-ev-date">' + escapeHTML(ev.date) + '</span>' +
        '</div>' +
        (ev.summary ? '<div class="macro-ev-summary">' + escapeHTML(ev.summary) + '</div>' : '') +
        (tags ? '<div class="macro-ev-tags">' + tags + '</div>' : '') +
      '</div>' +
    '</div>';
  }).join('');
  return '<div class="macro-ev-list">' + items + '</div>';
}

// 手动录入表单
function renderManualEntryForm() {
  return '<div class="macro-form">' +
    '<input id="meTitle" class="macro-input" placeholder="事件标题（如：央行降准）" />' +
    '<input id="meDate" class="macro-input" placeholder="日期（如 2026-07-20 或 待定）" />' +
    '<textarea id="meSummary" class="macro-input macro-textarea" placeholder="摘要说明"></textarea>' +
    '<div class="macro-form-row">' +
      '<span class="macro-form-label">影响判断：</span>' +
      '<select id="meImpact" class="macro-input">' +
        '<option value="利好">利好</option>' +
        '<option value="利空">利空</option>' +
        '<option value="中性" selected>中性</option>' +
      '</select>' +
      '<input id="meTags" class="macro-input" placeholder="关联行业/个股标签(逗号分隔)" />' +
    '</div>' +
    '<button class="refresh-btn" style="background:#2f7ed8" onclick="addManualMacroEvent()">添加事件</button>' +
    '<span class="macro-form-hint">手动事件将保存到您的账户（服务端），联网后刷新仍保留。</span>' +
  '</div>';
}

// 手动事件提交
function addManualMacroEvent() {
  const title = (document.getElementById('meTitle') || {}).value || '';
  const date = (document.getElementById('meDate') || {}).value || '待定';
  const summary = (document.getElementById('meSummary') || {}).value || '';
  const impact = (document.getElementById('meImpact') || {}).value || '中性';
  const tagsRaw = (document.getElementById('meTags') || {}).value || '';
  if (!title.trim()) {
    alert('请填写事件标题');
    return;
  }
  const tags = tagsRaw.split(/[,，]/).map(function (t) { return t.trim(); }).filter(Boolean);
  macroManualEvents.unshift({ title: title.trim(), date: date, summary: summary.trim(), impact: impact, tags: tags });
  try { stateSet(MACRO_MANUAL_KEY, JSON.stringify(macroManualEvents)); } catch (e) {}
  // 重渲染事件 Tab
  macroCat = 'events';
  renderMacroCategory();
}

// 经济日历
function renderEconomicCalendar(list) {
  if (!list || !list.length) return '<div class="placeholder-empty">暂无数据</div>';
  const items = list.map(function (c) {
    const rc = c.region === 'cn' ? 'me-cn' : c.region === 'us' ? 'me-us' : 'me-manual';
    const sub = macroCalSubs[c.id] ? '已订阅 ✅' : '订阅提醒';
    return '<div class="macro-cal-item">' +
      '<span class="macro-cal-dot ' + rc + '"></span>' +
      '<div class="macro-cal-body">' +
        '<div class="macro-cal-head">' +
          '<span class="macro-cal-date">' + escapeHTML(c.date) + '</span>' +
          '<span class="macro-cal-region ' + rc + '">' + escapeHTML(c.type) + '</span>' +
          '<span class="macro-cal-event">' + escapeHTML(c.event) + '</span>' +
        '</div>' +
        (c.note ? '<div class="macro-cal-note">' + escapeHTML(c.note) + '</div>' : '') +
      '</div>' +
      '<button class="macro-cal-sub" onclick="subscribeCalItem(\'' + c.id + '\')">' + sub + '</button>' +
    '</div>';
  }).join('');
  return '<div class="macro-cal-list">' + items + '</div>';
}

// 日历订阅切换
function subscribeCalItem(id) {
  if (macroCalSubs[id]) delete macroCalSubs[id];
  else macroCalSubs[id] = true;
  try { stateSet(MACRO_SUB_KEY, JSON.stringify(macroCalSubs)); } catch (e) {}
  renderMacroCategory();
}

// ============= 工具 =============
function fmtTime(ts) {
  const dt = new Date(ts);
  const p = function (n) { return (n < 10 ? '0' : '') + n; };
  return dt.getFullYear() + '-' + p(dt.getMonth() + 1) + '-' + p(dt.getDate()) + ' ' + p(dt.getHours()) + ':' + p(dt.getMinutes());
}
