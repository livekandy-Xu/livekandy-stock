// ============= DETAIL PAGE =============

// 个股详情页锚点导航：点击平滑滚动定位 + 滚动时高亮当前区块
// 仅保留「买卖测算」Tab 内真实存在的区块（研究模块已迁至基本面/技术面 Tab，导航同步收敛）
const detailNavItems = [
  ['overallGaugeBox', '综合研判'],
  ['priceGrid', '买卖设定'],
  ['deviationBox', '偏离度'],
  ['evaluationBox', '买卖评估'],
  ['arrivalRatioBox', '触底概率'],
  ['intrinsicValueBox', '内在价值'],
  ['masterValueBox', '四大师'],
  ['sotpBox', 'SOTP'],
  ['valuationRangeBox', '估值色带'],
  ['dividendBox', '分红'],
  ['provenanceBox', '数据可信度']
];

function scrollToSection(id) {
  const el = document.getElementById(id);
  if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

var _navObservers = {};
function initDetailNavSpy(navId, items) {
  const nav = document.getElementById(navId);
  if (!nav || !('IntersectionObserver' in window)) return;
  if (_navObservers[navId]) { try { _navObservers[navId].disconnect(); } catch (e) {} }
  const scroller = document.getElementById('mainContent');
  const cs = scroller ? getComputedStyle(scroller) : null;
  const root = (cs && (cs.overflowY === 'auto' || cs.overflowY === 'scroll')) ? scroller : null;
  const links = Array.from(nav.querySelectorAll('a[data-target]'));
  const map = {};
  links.forEach(a => { map[a.getAttribute('data-target')] = a; });
  const obs = new IntersectionObserver((entries) => {
    entries.forEach(en => {
      if (!en.isIntersecting) return;
      const a = map[en.target.id];
      if (!a) return;
      links.forEach(l => l.classList.remove('active'));
      a.classList.add('active');
    });
  }, { root: root, rootMargin: root ? '0px' : '-15% 0px -75% 0px', threshold: 0 });
  items.forEach(([id]) => { const t = document.getElementById(id); if (t) obs.observe(t); });
  _navObservers[navId] = obs;
}

// ---- 详情页 Tab 注册表（P0：取代 panels.js 的运行时猴子补丁注入） ----
// detail.js 拥有唯一真相源：DETAIL_TABS + registerDetailTab()。
// 各面板模块（panels.js 等）在加载时注册自己的 Tab，从而与 detail.js 解耦，
// 消除“覆写全局 showDetail/renderDetail”导致的重构静默崩坏风险。
let currentDetailTab = 'trade';
const DETAIL_TABS = [];
function registerDetailTab(key, label, renderFn) {
  const ex = DETAIL_TABS.find(t => t.key === key);
  if (ex) { ex.label = label; ex.renderFn = renderFn; }
  else DETAIL_TABS.push({ key: key, label: label, renderFn: renderFn });
}
// 买卖测算：静态面板，渲染一次后永不重渲染（输入/模式/reset 状态由 DOM 直接保留）。
registerDetailTab('trade', '买卖测算', null);

function wrapDetailTabs(s) {
  const mainEl = document.getElementById('mainContent');
  if (!mainEl) return;
  const tradeHTML = mainEl.innerHTML;
  const tabBar = DETAIL_TABS.map(t => {
    const cls = 'detail-tab-btn' + (t.key === currentDetailTab ? ' active' : '');
    return '<div class="' + cls + '" data-tab="' + t.key + '" onclick="switchDetailTab(\'' + t.key + '\')">' + t.label + '</div>';
  }).join('');
  let panes = '<div id="tab-trade" class="detail-tab-pane">' + tradeHTML + '</div>';
  DETAIL_TABS.forEach(t => {
    if (t.key !== 'trade') panes += '<div id="tab-' + t.key + '" class="detail-tab-pane"></div>';
  });
  mainEl.innerHTML = '<div id="detailTabBar">' + tabBar + '</div>' + panes;
  // 把 SOTP 情景测算 + 未来 SOTP 并入「买卖测算」Tab（与原始买卖测算面板共存）
  const tradePane = document.getElementById('tab-trade');
  if (tradePane && typeof bsRenderFragment === 'function') {
    tradePane.insertAdjacentHTML('beforeend', bsRenderFragment(s));
  }
  showDetailPane(currentDetailTab, s);
}

function showDetailPane(tab, s) {
  const bar = document.getElementById('detailTabBar');
  if (bar) {
    bar.querySelectorAll('.detail-tab-btn').forEach(btn => {
      btn.classList.toggle('active', btn.getAttribute('data-tab') === tab);
    });
  }
  DETAIL_TABS.forEach(t => {
    const pane = document.getElementById('tab-' + t.key);
    if (pane) pane.classList.toggle('active', t.key === tab);
  });
  const t = DETAIL_TABS.find(x => x.key === tab);
  if (t && typeof t.renderFn === 'function') t.renderFn(s);
  const main = document.querySelector('.main');
  if (main) main.scrollTop = 0;
}

function switchDetailTab(tab) {
  currentDetailTab = tab;
  const s = allStocks.find(x => x.id === currentStockId);
  if (s) showDetailPane(tab, s);
}

function showDetail(id) {
  currentStockId = id;
  sgViewMode = 'single';  // 从列表/总览点进任意股都回到单股六关视图
  currentDetailTab = 'trade'; // 默认停在买卖测算 Tab
  renderSidebar();
  renderDetail();
}

function renderDetail() {
  const s = allStocks.find(x => x.id === currentStockId);
  if (!s) return;
  const el = document.getElementById('mainContent');
  
  const curr = s.current_price;
  const change = curr - s.prev_close;
  const changePct = s.prev_close > 0 ? change / s.prev_close * 100 : 0;
  const cls = change > 0 ? 'up' : change < 0 ? 'down' : 'flat';
  const sign = change > 0 ? '+' : '';
  
  // Header gap metrics
  const buyDevPctH = curr > 0 ? (s.buy_price - curr) / curr * 100 : 0;
  const sellDevPctH = curr > 0 ? (s.sell_price - curr) / curr * 100 : 0;
  const buyClsH = buyDevPctH > 0 ? 'up' : 'down';
  const sellClsH = sellDevPctH > 0 ? 'up' : 'down';
  const buyJH = getBuyJudge(buyDevPctH);
  const sellJH = getSellJudge(sellDevPctH);
  const arb = getArbSpacePct(s);
  const buyDevPct2 = curr > 0 ? (s.buy_price - curr) / curr * 100 : 0;
  const sellDevPct2 = curr > 0 ? (s.sell_price - curr) / curr * 100 : 0;
  const buyCls2 = buyDevPct2 > 0 ? 'up' : 'down';
  const sellCls2 = sellDevPct2 > 0 ? 'up' : 'down';

  const detailNavHtml = '<nav class="detail-nav" id="detailNav">' + detailNavItems.map(([id,label]) =>
    '<a href="javascript:void(0)" data-target="' + id + '" onclick="scrollToSection(\'' + id + '\')">' + label + '</a>'
  ).join('') + '</nav>';

  el.innerHTML = `
    ${detailNavHtml}
    <button class="back-btn" style="margin-top:50px" onclick="currentStockId=null;renderSidebar();renderStockList();">← 返回列表</button>
    <button class="refresh-btn" id="refreshBtnDetail" onclick="refreshAllStockData()">🔄 刷新行情</button>${helpQ('刷新行情', '仅更新<b>实时股价、涨跌幅、PE/PB、市值</b>。数据源：腾讯财经行情接口（qt.gtimg.cn），浏览器直接拉取，<b>无需后端</b>。不会更新 K线、历史分红、年度财报、六关护城河——这些需点「获取/更新完整数据」（需先启动 data_server.py）。<span class="hp-note">刷新结果写入本地缓存；file:// 直接打开时重启可能不保留，建议用 http://localhost 访问或「导出数据」。</span>')}
    <button class="refresh-btn" id="fetchFullBtn" style="background:#27ae60;margin-left:4px" onclick="fetchFullData('${s.id}','${s.code}','${s.market}','${s.name}')">${s.has_full_data ? '🔄 更新完整数据' : '📊 获取完整数据'}</button>${helpQ('获取完整数据', '通过本地后端 <b>data_server.py</b> 抓取<b>该个股</b>：5 年 K线、历史分红、年度财报（营收/净利）、六关护城河指标，并写入本地缓存。<b>需先在终端运行</b> <code>python data_server.py 8090</code> 启动后端，否则提示「获取失败」。<span class="hp-note">若该股为内置样本且暂无真实财报，相关字段显示「不适用」（不编造假数据）。</span>')}
    <button class="refresh-btn" style="background:#2f7ed8;margin-left:4px" onclick="showNotes('${s.symbol}')">📝 笔记(${getNoteCountForStock(s.symbol)})</button>

    <!-- Header -->
    <div class="detail-header">
      <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap">
        <h2>${s.name}</h2>
        <span class="symbol">${s.symbol}</span>
        ${s.is_custom ? '<span style="font-size:11px;color:#4e9af1">自添加</span>' : ''}
      </div>
      <div class="detail-price-row">
        <span class="price-large ${cls}">${s.currency}${curr.toFixed(2)}</span>
        <span class="price-change ${cls}">${sign}${change.toFixed(2)} (${sign}${changePct.toFixed(2)}%)</span>
      </div>
      <div class="detail-gap-row">
        <span>目标买入 <b>${s.currency}${s.buy_price.toFixed(2)}</b> → 距现价 <span class="${buyCls2}" style="font-weight:600">${buyDevPct2>=0?'+':''}${buyDevPct2.toFixed(1)}%</span> <span class="${getBuyJudge(buyDevPct2).cls}" style="font-size:11px;padding:1px 5px;border-radius:3px">${getBuyJudge(buyDevPct2).text}</span></span>
        <span style="color:#ccc">|</span>
        <span>目标卖出 <b>${s.currency}${s.sell_price.toFixed(2)}</b> → 距现价 <span class="${sellCls2}" style="font-weight:600">${sellDevPct2>=0?'+':''}${sellDevPct2.toFixed(1)}%</span> <span class="${getSellJudge(sellDevPct2).cls}" style="font-size:11px;padding:1px 5px;border-radius:3px">${getSellJudge(sellDevPct2).text}</span></span>
        <span style="color:#ccc">|</span>
        <span>套利空间 <b style="color:#4e9af1">${arb==null?'—':'+'+arb.toFixed(1)+'%'}</b></span>
      </div>
      <div class="detail-metrics">
        <div class="metric-tag"><span class="label">PE TTM</span><span class="val">${s.pe_ttm.toFixed(2)}</span></div>
        <div class="metric-tag"><span class="label">股息率</span><span class="val">${s.dividend_yield.toFixed(2)}%</span></div>
        <div class="metric-tag"><span class="label">总市值</span><span class="val">${formatMarketCap(s.total_market_cap_yi)}</span></div>
      </div>
    </div>

    <!-- Data Status -->
    <div id="dataStatusBox" class="section-box" style="margin-bottom:12px"></div>

    <!-- 综合研判评分环 (Phase 1 融合模块) -->
    <div id="overallGaugeBox" class="section-box" style="margin-bottom:12px"></div>
    

    <!-- Buy/Sell Price Setting -->
    <div class="price-grid" id="priceGrid">
      ${renderPriceCard(s, 'buy')}
      ${renderPriceCard(s, 'sell')}
    </div>
    
    <!-- Deviation -->
    <div class="deviation-box" id="deviationBox"></div>
    
    <!-- Evaluation (merged: arrival ratio + Kelly) -->
    <div class="section-box" id="evaluationBox"></div>
    
    <!-- Historical Price Contact Ratio -->
    <div class="section-box" id="arrivalRatioBox"></div>
    
    <!-- Intrinsic Value -->
    <div class="section-box" id="intrinsicValueBox"></div>

    <!-- Four Masters Intrinsic Value (AI伯克希尔框架) -->
    <div class="section-box" id="masterValueBox"></div>

    <!-- SOTP Valuation -->
    <div class="section-box" id="sotpBox"></div>

    <!-- 估值区间色带 (Phase 1 融合模块) -->
    <div id="valuationRangeBox" class="section-box" style="margin-bottom:12px"></div>

    <!-- Dividend History -->
    <div class="section-box" id="dividendBox"></div>

    <!-- 数据可信度面板 (Phase 1 融合模块) -->
    <div id="provenanceBox" class="section-box" style="margin-bottom:12px"></div>

  `;

  updateCalculations(s);
  rsRenderModules(s);
  initDetailNavSpy('detailNav', detailNavItems);
  wrapDetailTabs(s); // 把买卖测算内容包进 Tab 框架（trade 静态；tech/fund/sent 惰性渲染）
}

function renderPriceCard(s, side) {
  const isBuy = side === 'buy';
  const price = isBuy ? s.buy_price : s.sell_price;
  const mode = isBuy ? s.buy_method : s.sell_method;
  const source = isBuy ? s.buy_source : s.sell_source;
  const srcLabel = source === 'manual' ? '我填写的' : '系统建议';
  const srcCls = source === 'manual' ? 'src-manual' : 'src-auto';
  const age = refreshAgeText(s.lastRefreshed || null);
  const sug = isBuy ? getSuggestedBuy(s) : getSuggestedSell(s);
  const sugText = sug.basis === 'analysis' ? (s.currency + sug.price.toFixed(2)) : '—';
  const arbHtml = isBuy ? '' : (() => { const a = getArbSpacePct(s); return a==null ? '—' : '+' + a.toFixed(1) + '%'; })();
  const sugArb = isBuy ? '' : (() => { const ss = getSuggestedSell(s); if (ss.basis === 'fallback' || !(s.current_price > 0)) return '—'; const pct = (ss.price - s.current_price) / s.current_price * 100; return (pct >= 0 ? '+' : '') + pct.toFixed(1) + '%'; })();
  const modes = [
    {key:'direct', label:'价格'}, {key:'pe', label:'目标PE'},
    {key:'yield', label:'股息率'}, {key:'marketcap', label:'总市值'}
  ];
  return `
    <div class="price-card ${side}">
      <div class="price-card-title">
        ${isBuy ? '买入价设定' : '卖出价设定'}
        <span class="tag ${side}-tag">${isBuy ? '买' : '卖'}</span>
        <span class="src-badge ${srcCls}">${srcLabel}</span>
        <span class="data-age ${age.cls}" style="margin-left:8px;font-size:11px">${age.text}</span>
      </div>
      <div class="src-note ${srcCls}">
        ${source === 'auto'
          ? `分析建议价 <b>${sugText}</b>${isBuy ? '' : ` · 套利空间 <b>${arbHtml}</b>`} <span class="reset-link" onclick="resetToAuto('${s.id}','${side}')">↺ 重新计算</span>`
          : `已手动填写 · <span class="reset-link" onclick="resetToAuto('${s.id}','${side}')">↺ 恢复建议价</span> · ${isBuy ? '建议买入价' : '建议卖出价'} <b>${sugText}</b>${isBuy ? '' : ` · 套利空间 <b>${sugArb}</b>`}`}
      </div>
      <div class="mode-switch">
        ${modes.map(m => `<div class="mode-btn ${mode === m.key ? 'active' : ''}" onclick="switchMode('${s.id}','${side}','${m.key}')">${m.label}</div>`).join('')}
      </div>
      <div class="input-group" id="${side}-input-area"></div>
      <div class="calc-results" id="${side}-calc-results"></div>
    </div>
  `;
}

// ============= PRICE MODE & CALCULATION =============
function switchMode(id, side, mode) {
  const s = allStocks.find(x => x.id === id);
  if (!s) return;
  if (side === 'buy') s.buy_method = mode;
  else s.sell_method = mode;
  saveSettings();
  renderDetail();
}

function getInputConfig(s, side, mode) {
  const isBuy = side === 'buy';
  const price = isBuy ? s.buy_price : s.sell_price;
  switch(mode) {
    case 'direct':
      return {label: `${isBuy ? '买入' : '卖出'}价 (${s.currency})`, value: price.toFixed(2), step: '0.01'};
    case 'pe':
      return {label: '目标 PE (倍)', value: s.eps_ttm > 0 ? (price / s.eps_ttm).toFixed(2) : '0.00', step: '0.1'};
    case 'yield':
      return {label: '目标股息率 (%)', value: s.dps_ttm > 0 ? (s.dps_ttm / price * 100).toFixed(2) : '0.00', step: '0.1'};
    case 'marketcap':
      return {label: '目标总市值 (亿)', value: (price * s.total_shares_yi).toFixed(2), step: '1'};
  }
}

function updateInputArea(s, side) {
  const mode = side === 'buy' ? s.buy_method : s.sell_method;
  const cfg = getInputConfig(s, side, mode);
  const el = document.getElementById(`${side}-input-area`);
  el.innerHTML = `
    <label>${cfg.label}</label>
    <input type="number" value="${cfg.value}" step="${cfg.step}" 
           onchange="onInputChange('${s.id}','${side}','${mode}',this.value)">
  `;
}

function onInputChange(id, side, mode, value) {
  const s = allStocks.find(x => x.id === id);
  if (!s) return;
  const v = parseFloat(value);
  if (isNaN(v) || v <= 0) return;
  
  let price;
  switch(mode) {
    case 'direct': price = v; break;
    case 'pe': price = v * s.eps_ttm; break;
    case 'yield': price = s.dps_ttm > 0 ? s.dps_ttm / (v / 100) : 0; break;
    case 'marketcap': price = v / s.total_shares_yi; break;
  }
  
  if (price <= 0) return;
  if (side === 'buy') { s.buy_price = price; s.buy_source = 'manual'; }
  else { s.sell_price = price; s.sell_source = 'manual'; }
  
  saveSettings();
  updateCalcResults(s, 'buy');
  updateCalcResults(s, 'sell');
  updateInputArea(s, 'buy');
  updateInputArea(s, 'sell');
  updateDeviation(s);
  updateEvaluation(s);
  updateArrivalRatio(s);
  updateIntrinsicValue(s);
  updateSixGateView(s);
  updateSOTP(s);
  updateDividendHistory(s);
  renderSidebar();
  // #4 FIX: 重新渲染价格卡，使来源徽标(系统建议/我填写的)随手动输入切换
  const pg = document.getElementById('priceGrid');
  if (pg) { pg.innerHTML = renderPriceCard(s, 'buy') + renderPriceCard(s, 'sell'); updateInputArea(s, 'buy'); updateInputArea(s, 'sell'); }
}

function updateCalcResults(s, side) {
  const mode = side === 'buy' ? s.buy_method : s.sell_method;
  const price = side === 'buy' ? s.buy_price : s.sell_price;
  const pe = s.eps_ttm > 0 ? price / s.eps_ttm : 0;
  const yieldPct = s.dps_ttm > 0 ? s.dps_ttm / price * 100 : 0;
  const mcap = price * s.total_shares_yi;
  
  const el = document.getElementById(`${side}-calc-results`);
  let rows = '';
  if (mode !== 'direct') {
    rows += `<div class="calc-row"><span class="label">价格</span><span class="val">${s.currency}${price.toFixed(2)}</span></div>`;
  }
  if (mode !== 'pe') {
    rows += `<div class="calc-row"><span class="label">PE TTM</span><span class="val">${pe.toFixed(2)}</span></div>`;
  }
  if (mode !== 'yield') {
    rows += `<div class="calc-row"><span class="label">股息率</span><span class="val">${yieldPct.toFixed(2)}%</span></div>`;
  }
  if (mode !== 'marketcap') {
    rows += `<div class="calc-row"><span class="label">总市值</span><span class="val">${formatMarketCap(mcap)}</span></div>`;
  }
  el.innerHTML = `<div class="calc-results-title">反算结果</div>${rows}`;
}

// ============= DEVIATION =============
function updateDeviation(s) {
  const buyP = s.buy_price;
  const sellP = s.sell_price;
  const curr = s.current_price;
  
  // 1. Arbitrage space
  const arbAbs = sellP - buyP;
  const arbPct = buyP > 0 ? arbAbs / buyP * 100 : 0;
  const arbValid = buyP < sellP;
  
  // 2. 距目标买入价: (buy - current) / current * 100
  //    正数(红) = 买入价高于现价 → 便宜(现价低于目标)
  //    负数(绿) = 买入价低于现价 → 偏高(现价高于目标)
  const buyDevPct = curr > 0 ? (buyP - curr) / curr * 100 : 0;
  const buyDevAbs = buyP - curr;
  const buyCls = buyDevPct > 0 ? 'up' : buyDevPct < 0 ? 'down' : 'flat';
  const buyJ = getBuyJudge(buyDevPct);
  
  // 3. 距目标卖出价: (sell - current) / current * 100
  //    正数(红) = 卖出价高于现价 → 未达(现价还没到卖出目标)
  //    负数(绿) = 卖出价低于现价 → 已超(现价已超过卖出目标)
  const sellDevPct = curr > 0 ? (sellP - curr) / curr * 100 : 0;
  const sellDevAbs = sellP - curr;
  const sellCls = sellDevPct > 0 ? 'up' : sellDevPct < 0 ? 'down' : 'flat';
  const sellJ = getSellJudge(sellDevPct);
  
  const el = document.getElementById('deviationBox');
  el.innerHTML = `
    <div class="dev-row arbitrage">
      <span class="dev-label">目标买卖价差 (${s.currency}${buyP.toFixed(2)} → ${s.currency}${sellP.toFixed(2)})</span>
      <span class="dev-val">${arbValid ? `${s.currency}${arbAbs.toFixed(2)} (+${arbPct.toFixed(2)}%)` : '<span class="judge-invalid">设定不合理：买入价 ≥ 卖出价</span>'}</span>
    </div>
    <div class="dev-row">
      <span class="dev-label">距目标买入价 (${s.currency}${buyP.toFixed(2)} → ${s.currency}${sellP.toFixed(2)})</span>
      <span class="dev-val ${buyCls}">${buyDevAbs >= 0 ? '+' : '-'}${s.currency}${Math.abs(buyDevAbs).toFixed(2)} (${buyDevPct >= 0 ? '+' : ''}${buyDevPct.toFixed(2)}%) <span class="dev-judge ${buyJ.cls}">${buyJ.text}</span></span>
    </div>
    <div class="dev-row">
      <span class="dev-label">距目标卖出价 (现价 ${s.currency}${curr.toFixed(2)} vs ${s.currency}${sellP.toFixed(2)})</span>
      <span class="dev-val ${sellCls}">${sellDevAbs >= 0 ? '+' : '-'}${s.currency}${Math.abs(sellDevAbs).toFixed(2)} (${sellDevPct >= 0 ? '+' : ''}${sellDevPct.toFixed(2)}%) <span class="dev-judge ${sellJ.cls}">${sellJ.text}</span></span>
    </div>
  `;
}

// ============= EVALUATION (离散信号 + 持有期胜率 + 期望收益) =============
function addDaysToDate(dateStr, days) {
  const d = new Date(dateStr);
  d.setDate(d.getDate() + days);
  return d.toISOString().split('T')[0];
}

function calcSignalWinRate(s, holdDays) {
  // Count discrete buy signals: each time price drops from ABOVE buyP to BELOW buyP,
  // check if within holdDays it reaches sellP.
  // This gives a realistic win-rate based on historical precedent.
  if (!s.price_history || !s.price_history.closes) {
    return { signals: 0, wins: 0, winRate: -1 };
  }
  
  const closes = s.price_history.closes;
  const dates = s.price_history.dates;
  const buyP = s.buy_price;
  const sellP = s.sell_price;
  const todayIdx = dates.length - 1;
  
  let signals = 0, wins = 0;
  let recoveryDays = [];
  
  for (let i = 1; i <= todayIdx; i++) {
    // Buy signal: price was above buyP yesterday, below/at buyP today
    const wasAbove = closes[i-1] > buyP;
    const isBelow = closes[i] <= buyP;
    
    if (!wasAbove || !isBelow) continue;
    
    signals++;
    
    // Check if reaches sellP within holdDays from signal date
    const signalDate = dates[i];
    const deadline = addDaysToDate(signalDate, holdDays);
    let recovered = false;
    
    for (let j = i + 1; j <= todayIdx; j++) {
      if (dates[j] > deadline) break;
      if (closes[j] >= sellP) {
        recovered = true;
        const d1 = new Date(signalDate + 'T00:00:00');
        const d2 = new Date(dates[j] + 'T00:00:00');
        recoveryDays.push(Math.round((d2 - d1) / 86400000));
        break;
      }
    }
    
    if (recovered) wins++;
  }
  
  return {
    signals: signals,
    wins: wins,
    winRate: signals > 0 ? wins / signals * 100 : 0,
    avgRecoveryDays: recoveryDays.length > 0 ? Math.round(recoveryDays.reduce((a,b)=>a+b,0) / recoveryDays.length) : -1
  };
}

function calcArrivalRatio(s, windowDays) {
  // Legacy function: keep for reference, but now used just for buy/sell price contact ratio
  if (!s.price_history || !s.price_history.closes) {
    return { buyPct: -1, sellPct: -1, total: 0, avgReboundDays: -1 };
  }
  const closes = s.price_history.closes;
  const dates = s.price_history.dates;
  const buyP = s.buy_price;
  const sellP = s.sell_price;
  const todayStr = dates[dates.length - 1];
  const today = new Date(todayStr);
  const cutoff = new Date(today);
  cutoff.setDate(cutoff.getDate() - windowDays);
  const cutoffStr = cutoff.toISOString().split('T')[0];
  
  let total = 0, buyCount = 0, sellCount = 0;
  for (let i = 0; i < dates.length; i++) {
    if (dates[i] < cutoffStr || dates[i] > todayStr) continue;
    total++;
    if (closes[i] <= buyP) buyCount++;
    if (closes[i] >= sellP) sellCount++;
  }
  
  // rebound: simple count of cross-unders that recovered
  let reboundSamples = 0, reboundDaysSum = 0;
  let wasAboveBuy = true;
  for (let i = 0; i < dates.length; i++) {
    if (dates[i] < cutoffStr || dates[i] > todayStr) continue;
    if (closes[i] <= buyP && wasAboveBuy) {
      wasAboveBuy = false;
      for (let j = i + 1; j < closes.length; j++) {
        if (closes[j] >= sellP) {
          const dd = Math.round((new Date(dates[j]) - new Date(dates[i])) / 86400000);
          if (dd <= windowDays) { reboundSamples++; reboundDaysSum += dd; }
          break;
        }
        if (closes[j] > buyP) { wasAboveBuy = true; break; }
      }
    } else if (closes[i] > buyP) {
      wasAboveBuy = true;
    }
  }
  
  return {
    buyPct: total > 0 ? buyCount / total * 100 : 0,
    sellPct: total > 0 ? sellCount / total * 100 : 0,
    total,
    avgReboundDays: reboundSamples > 0 ? Math.round(reboundDaysSum / reboundSamples) : -1,
    reboundSamples
  };
}

function getEvalAssess(winRate3yr, winRate1yr) {
  // 1年胜率为近期主参考（贴近"现在按此买入价交易"的实际意义），
  // 3年胜率仅作长期辅助背书。原规则以3年胜率>=60为主门槛，导致任何有波动的
  // 股票在3年维度几乎总能回到卖出价 → 综合评估对买入价极不敏感、普遍"极佳机会"。
  if (winRate1yr >= 50 && winRate3yr >= 60) return { text: '极佳机会', cls: 'eval-assess-good' };
  if (winRate1yr >= 25 && winRate3yr >= 40) return { text: '好机会', cls: 'eval-assess-good' };
  if (winRate1yr >= 15) return { text: '尚可', cls: 'eval-assess-ok' };
  if (winRate1yr >= 5) return { text: '轻仓试探', cls: 'eval-assess-ok' };
  if (winRate1yr < 5 && winRate3yr < 5) return { text: '胜率极低', cls: 'eval-assess-bad' };
  return { text: '观望', cls: 'eval-assess-ok' };
}

function calcKellyPosition(wr, odds, signals) {
  // wr: 3yr win rate (%), odds: (sell-buy)/buy, signals: total signal count
  const p = wr / 100;
  
  // Not enough data
  if (signals < 5) return { pct: 0, text: '信号不足(<5)', cls: 'eval-assess-na' };
  if (p < 0.05) return { pct: 0, text: '胜率极低', cls: 'eval-assess-bad' };
  if (odds <= 0) return { pct: 0, text: '设定无效', cls: 'eval-assess-na' };
  
  // Kelly: f* = p - (1-p)/b, half-Kelly = f*/2, max 25%
  const kelly = p - (1 - p) / odds;
  const halfKelly = kelly > 0 ? kelly * 50 : 0;
  const suggest = Math.round(Math.min(Math.max(halfKelly, 0), 25));
  
  // Ensure consistency with getEvalAssess thresholds
  if (wr >= 60) {
    return { pct: Math.max(suggest, 15), text: Math.max(suggest, 15) + '%', cls: 'eval-assess-good' };
  }
  if (wr >= 40) {
    return { pct: Math.max(suggest, 10), text: Math.max(suggest, 10) + '%', cls: 'eval-assess-ok' };
  }
  if (wr >= 25) {
    return { pct: Math.max(suggest, 5), text: Math.max(suggest, 5) + '%~' + Math.max(suggest, 15) + '%', cls: 'eval-assess-ok' };
  }
  if (wr >= 10) {
    return { pct: Math.max(suggest, 3), text: Math.max(suggest, 3) + '%轻仓', cls: 'eval-assess-ok' };
  }
  if (suggest > 0) return { pct: suggest, text: suggest + '%试探', cls: 'eval-assess-ok' };
  return { pct: 0, text: '不建议', cls: 'eval-assess-bad' };
}

function updateEvaluation(s) {
  if (!s.price_history || !s.price_history.closes) {
    document.getElementById('evaluationBox').innerHTML =
      '<div class="section-title">价值评估参考</div><div class="note">暂无历史数据，评估无法计算。</div>';
    return;
  }
  
  const buyP = s.buy_price;
  const sellP = s.sell_price;
  const isValid = buyP < sellP;
  const odds = isValid ? (sellP - buyP) / buyP : 0;
  
  // Discrete signal win rates by holding period
  const holds = [
    {label: '6个月', days: 180},
    {label: '1年', days: 365},
    {label: '2年', days: 730},
    {label: '3年', days: 1095},
  ];
  
  const signalResults = holds.map(h => calcSignalWinRate(s, h.days));
  const arrivalResult = calcArrivalRatio(s, 1095); // 3yr price contact
  // 护栏：买入价 >= 卖出价时该组合无意义（买入即亏损），综合评估直接判"设定无效"，
  // 绝不再输出"极佳机会"。此情形赔率=0、仓位建议=不建议，三者保持一致。
  const assess = !isValid
    ? { text: '设定无效（买入价须低于卖出价）', cls: 'eval-assess-na' }
    : getEvalAssess(signalResults[3].winRate, signalResults[1].winRate);
  
  const rows = holds.map((h, idx) => {
    const r = signalResults[idx];
    const hasSignal = r.signals > 0;
    const wr = hasSignal ? r.winRate : 0;
    const expReturn = hasSignal && odds > 0 ? (wr/100 * odds * 100 - (1-wr/100) * 100) : 0;
    
    return '<tr>' +
      '<td>' + h.label + '</td>' +
      '<td class="num">' + (hasSignal ? r.signals + '次' : '—') + '</td>' +
      '<td class="num">' + (hasSignal ? r.wins + '次' : '—') + '</td>' +
      '<td class="num"><span class="' + (wr >= 30 ? 'up' : wr >= 10 ? 'flat' : 'down') + '">' + (hasSignal ? wr.toFixed(0) + '%' : 'N/A') + '</span></td>' +
      '<td class="num">' + (hasSignal && r.avgRecoveryDays > 0 ? r.avgRecoveryDays + '天' : '—') + '</td>' +
      '<td class="num"><span class="' + (expReturn > 0 ? 'up' : 'down') + '">' + (hasSignal ? (expReturn >= 0 ? '+' : '') + expReturn.toFixed(1) + '%' : '—') + '</span></td>' +
      '</tr>';
  }).join('');
  
  // 3yr Kelly
  const wr3yr = signalResults[3].winRate;
  const kelly = calcKellyPosition(wr3yr, odds, signalResults[3].signals);
  
  const el = document.getElementById('evaluationBox');
  el.innerHTML =
    '<div class="section-title">价值评估参考（离散信号 + 持有期胜率）</div>' +
    '<table class="eval-table"><thead><tr>' +
      '<th>持有期</th><th class="num">买入信号</th><th class="num">成功到达</th><th class="num">胜率</th><th class="num">平均恢复</th><th class="num">期望收益</th>' +
    '</tr></thead><tbody>' + rows + '</tbody></table>' +
    '<div style="margin-top:12px;display:flex;gap:16px;flex-wrap:wrap">' +
      '<div style="padding:8px 14px;background:#f8f9fa;border-radius:6px;flex:1;min-width:200px">' +
        '<span style="font-size:12px;color:#888">综合评估</span><br>' +
        '<span class="eval-assess ' + assess.cls + '" style="font-size:16px;font-weight:600">' + assess.text + '</span>' +
      '</div>' +
      '<div style="padding:8px 14px;background:#f8f9fa;border-radius:6px;flex:1;min-width:200px">' +
        '<span style="font-size:12px;color:#888">仓位建议（半凯利×3年胜率）</span><br>' +
        '<span class="eval-assess ' + kelly.cls + '" style="font-size:16px;font-weight:600">' + kelly.text + '</span>' +
      '</div>' +
      '<div style="padding:8px 14px;background:#f8f9fa;border-radius:6px;flex:1;min-width:200px">' +
        '<span style="font-size:12px;color:#888">赔率 b</span><br>' +
        '<span style="font-size:16px;font-weight:600">' + (isValid ? odds.toFixed(2) : '无效') + '</span>' +
      '</div>' +
    '</div>' +
    '<div style="margin-top:8px;padding:8px 12px;background:#f8f9fa;border-radius:6px;font-size:12px;color:#666">' +
      '<strong>核心方法论</strong>：每次股价从买入价上方跌穿买入价计为一次"买入信号"，检查该信号后持有期内是否到达卖出价。胜率 = 成功次数/总信号次数。期望收益 = 胜率×赔率 - (1-胜率)×1。<br>' +
      '<strong>优于天数占比法</strong>：天数占比法将连续低迷期的每一天都独立计数，严重高估或低估概率。离散信号法只计算"实际可操作的买入点"，更贴近真实交易。' +
    '</div>' +
    (buyP > (s.current_price || 0)
      ? '<div class="note" style="color:#c62828">⚠️ 买入价 ' + buyP.toFixed(2) + ' 高于当前价 ' + (s.current_price || 0).toFixed(2) + '，安全边际为负，回测胜率不反映真实下行风险，请谨慎。</div>'
      : '') +
    '<div class="note">信号数过少(＜5)时胜率统计意义有限。持有期越长 → 价值回归概率越高 → 胜率越高（红利股尤为明显）。评估以1年胜率为主参考、3年胜率为长期背书。</div>';
}
