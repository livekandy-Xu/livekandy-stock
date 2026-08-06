// ============= STATE =============
let currentStockId = null;
let sgViewMode = 'single';  // 'single' = 个股六关视图, 'overview' = 跨公司六关总览
let homeView = 'list';  // 'list' = 自选股列表, 'overview' = 跨公司六关总览首页视图, 'macro' = 宏观经济统一视图, 'celebrity' = 财经名人言论模块(3.2)
let allStocks = [];  // merged: REAL_STOCK_DATA + custom stocks from localStorage

// ============= LOCALSTORAGE =============
// Key: stockinsight_settings → { stockKey: { buy_price, buy_method, sell_price, sell_method } }
// Key: stockinsight_watchlist → [ { symbol, name, market, code, currency } ]
// Key: stockinsight_custom_stocks → { stockKey: { current_price, prev_close, pe_ttm, pb, eps_ttm, total_market_cap_yi, total_shares_yi, dps_ttm, dividend_yield } }

function getStockKey(symbol) {
  return symbol; // e.g. "002594.SZ", "09988.HK"
}

// 用户从自选宇宙移除的个股（含初始内置股）。所有股票一视同仁：
// 不论内置样本还是自行添加，均可移除且跨重启保留，直到再次手动添加。
function loadRemovedSet() {
  try {
    const raw = localStorage.getItem('stockinsight_removed');
    const arr = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(arr) ? arr : []);
  } catch (e) { return new Set(); }
}
function saveRemovedSet(set) {
  try { localStorage.setItem('stockinsight_removed', JSON.stringify(Array.from(set))); } catch (e) {}
}

function saveSettings() {
  const settings = {};
  allStocks.forEach(s => {
    const key = getStockKey(s.symbol);
    settings[key] = {
      buy_price: s.buy_price,
      buy_method: s.buy_method,
      sell_price: s.sell_price,
      sell_method: s.sell_method,
      buy_source: s.buy_source,
      sell_source: s.sell_source
    };
  });
  try { localStorage.setItem('stockinsight_settings', JSON.stringify(settings)); }
  catch(e) { /* 存储不可用时静默跳过，不影响渲染 */ }
}

function loadSettings() {
  const raw = localStorage.getItem('stockinsight_settings');
  if (!raw) return;
  try {
    const settings = JSON.parse(raw);
    allStocks.forEach(s => {
      const key = getStockKey(s.symbol);
      if (settings[key]) {
        s.buy_price = settings[key].buy_price;
        s.buy_method = settings[key].buy_method || 'direct';
        s.sell_price = settings[key].sell_price;
        s.sell_method = settings[key].sell_method || 'direct';
        s.buy_source = settings[key].buy_source || 'auto';
        s.sell_source = settings[key].sell_source || 'auto';
        // 迁移启发式：旧数据无 source 字段时，若价格明显偏离默认推算值则判定为手动填写
        const c = s.current_price || 0;
        if (s.buy_source === 'auto' && c > 0 && Math.abs(s.buy_price - c * 0.85) > c * 0.02) s.buy_source = 'manual';
        if (s.sell_source === 'auto' && c > 0 && Math.abs(s.sell_price - c * 1.3) > c * 0.02) s.sell_source = 'manual';
      }
    });
  } catch(e) { console.warn('loadSettings error', e); }
  recomputeAutoPrices();
}

function saveWatchlist() {
  const list = allStocks.map(s => ({
    symbol: s.symbol, name: s.name, market: s.market, code: s.code, currency: s.currency, is_custom: s.is_custom || false
  }));
  try { localStorage.setItem('stockinsight_watchlist', JSON.stringify(list)); }
  catch(e) { /* 存储不可用时静默跳过，不影响渲染 */ }
}

function saveCustomStockData(s) {
  const raw = localStorage.getItem('stockinsight_custom_stocks') || '{}';
  try {
    const data = JSON.parse(raw);
    const key = getStockKey(s.symbol);
    data[key] = {
      current_price: s.current_price, prev_close: s.prev_close,
      pe_ttm: s.pe_ttm, pb: s.pb, eps_ttm: s.eps_ttm,
      total_market_cap_yi: s.total_market_cap_yi, total_shares_yi: s.total_shares_yi,
      dps_ttm: s.dps_ttm, dividend_yield: s.dividend_yield,
      // Full data fields (populated after fetch)
      price_history: s.price_history || null,
      dividends: s.dividends || null,
      annual_dividends: s.annual_dividends || null,
      news: s.news || null,
      opinion: s.opinion || null,
      has_full_data: s.has_full_data || false
    };
    localStorage.setItem('stockinsight_custom_stocks', JSON.stringify(data));
  } catch(e) {}
}

// ============= FULL DATA MERGE =============
// 把持久化的完整数据（stockinsight_full_data）合并回内存个股，
// 使「获取/更新完整数据」的结果在重启后仍然有效（所有股票均适用）。
function mergeFullData() {
  const map = (typeof loadFullDataMap === 'function') ? loadFullDataMap() : {};
  if (!map || !Object.keys(map).length) return;
  allStocks.forEach(s => {
    const d = map[s.symbol];
    if (!d) return;
    if (d.price_history) s.price_history = d.price_history;
    if (d.dividends && d.dividends.length) s.dividends = d.dividends;
    if (d.annual_dividends) s.annual_dividends = d.annual_dividends;
    if (d.annual_financials) s.annual_financials = d.annual_financials;
    if (d.sixgate) s.sixgate = d.sixgate;
    if (d.dps_ttm != null) s.dps_ttm = d.dps_ttm;
    if (d.dividend_yield != null) s.dividend_yield = d.dividend_yield;
    if (d.news && d.news.length) s.news = d.news;
    if (d.opinion) s.opinion = d.opinion;
    if (d.has_full_data) s.has_full_data = true;
    if (d.lastFullDataFetched) s.lastFullDataFetched = d.lastFullDataFetched;
  });
}

// 离线兜底：把 data_server.py 抓取时持久化到 js/live_financials.js 的
// 六关 / 年报 / 行业 合并进内存个股。在 mergeFullData()（localStorage 持久化）之前调用，
// 作为刷新后无需重抓的兜底来源；若 localStorage 已有更新数据，后续会被覆盖。
function mergeLiveFinancials() {
  if (typeof LIVE_FINANCIALS === 'undefined' || !LIVE_FINANCIALS || !LIVE_FINANCIALS.bySymbol) return;
  const by = LIVE_FINANCIALS.bySymbol;
  allStocks.forEach(s => {
    const e = by[s.symbol];
    if (!e) return;
    if (!s.sixgate && e.sixgate) s.sixgate = e.sixgate;
    if (!s.annual_financials && e.annual_financials) s.annual_financials = e.annual_financials;
    if (!s.industry && e.industry) s.industry = e.industry;
  });
}

// ============= INIT =============
function init() {
  if (typeof REAL_STOCK_DATA === 'undefined') {
    document.getElementById('mainContent').innerHTML = '<div style="padding:40px;color:#999;">正在加载真实数据...如果持续显示此消息，请确保 real_data.js 文件存在。</div>';
    return;
  }
  
  // Merge: start with REAL_STOCK_DATA (has history), then add EXTRA_STOCKS
  // (补充样本，如 600585/600036 全量真实数据)，再追加本地存储中的自选股。
  // 自定义股去重按 symbol：若已被 REAL/EXTRA 覆盖（完整数据），空自定义条目自动跳过。
  allStocks = [...REAL_STOCK_DATA];
  if (typeof EXTRA_STOCKS !== 'undefined' && Array.isArray(EXTRA_STOCKS)) {
    EXTRA_STOCKS.forEach(e => {
      if (e && e.symbol && !allStocks.find(s => s.symbol === e.symbol)) allStocks.push(e);
    });
  }
  // 用户主动移除的个股（内置股与自选股一视同仁）跨重启保留
  const removed = loadRemovedSet();
  if (removed.size) allStocks = allStocks.filter(s => !removed.has(s.symbol));
  // Ensure each stock has a 'code' field (derived from symbol if missing)
  allStocks.forEach(s => {
    if (!s.code) {
      // Derive code from symbol: "002594.SZ" → "002594", "09988.HK" → "09988"
      s.code = s.symbol.split('.')[0];
    }
  });
  
  // Load custom stocks from watchlist
  const wlRaw = localStorage.getItem('stockinsight_watchlist');
  if (wlRaw) {
    try {
      const wl = JSON.parse(wlRaw);
      wl.forEach(item => {
        if (item.is_custom && !allStocks.find(s => s.symbol === item.symbol) && !removed.has(item.symbol)) {
          // Load custom stock data
          const csRaw = localStorage.getItem('stockinsight_custom_stocks') || '{}';
          try {
            const csData = JSON.parse(csRaw);
            const csKey = getStockKey(item.symbol);
            const d = csData[csKey] || {};
            allStocks.push({
              id: 'custom_' + item.symbol,
              symbol: item.symbol, name: item.name, market: item.market,
              code: item.code, currency: item.currency,
              is_custom: true,
              current_price: d.current_price || 0,
              prev_close: d.prev_close || 0,
              pe_ttm: d.pe_ttm || 0, pb: d.pb || 0,
              eps_ttm: d.eps_ttm || 0,
              total_market_cap_yi: d.total_market_cap_yi || 0,
              total_shares_yi: d.total_shares_yi || 0,
              dps_ttm: d.dps_ttm || 0,
              dividend_yield: d.dividend_yield || 0,
              buy_price: d.current_price * 0.85 || 0,
              buy_method: 'direct',
              sell_price: d.current_price * 1.3 || 0,
              sell_method: 'direct',
              buy_source: 'auto',
              sell_source: 'auto',
              dividends: d.dividends || [],
              annual_dividends: d.annual_dividends || {},
              price_history: d.price_history || null,
              has_full_data: d.has_full_data || false
            });
          } catch(e) {}
        }
      });
    } catch(e) {}
  }

  // Merge persisted live quotes so built-in (non-custom) refreshed prices survive reload
  const pq = (typeof loadPersistedQuotes === 'function') ? loadPersistedQuotes() : {};
  allStocks.forEach(s => {
    const q = pq[s.symbol];
    if (q) {
      if (q.current_price != null) s.current_price = q.current_price;
      if (q.prev_close != null) s.prev_close = q.prev_close;
      if (q.pe_ttm != null) s.pe_ttm = q.pe_ttm;
      if (q.pb != null) s.pb = q.pb;
      if (q.total_market_cap_yi != null) s.total_market_cap_yi = q.total_market_cap_yi;
      if (q.total_shares_yi != null) s.total_shares_yi = q.total_shares_yi;
      if (q.eps_ttm != null) s.eps_ttm = q.eps_ttm;
      if (q.lastRefreshed) s.lastRefreshed = q.lastRefreshed;
    }
  });

  // 合并离线兜底完整数据（六关 / 年报 / 行业，来自 js/live_financials.js，覆盖全部股票），
  // 在 localStorage 持久化数据之前注入，作为刷新后无需重抓的兜底来源。
  mergeLiveFinancials();

  // 合并已持久化的完整数据（K线/分红/财报/六关），使刷新结果跨会话存活
  mergeFullData();

  // 统一推导股息率（dividend_yield = dps_ttm / 现价），保证与分红、现价一致，
  // 杜绝刷新/持久化快照复活被污染的历史股息率值。
  allStocks.forEach(s => syncDividendYield(s));

  // Ensure default stocks are always in watchlist
  saveWatchlist();

  // 兜底急存：把"合并持久化行情后的最新状态"落盘，确保即使刷新路径的
  // 单只 persist 被跳过，合并结果也已持久化（配合 pagehide 双保险）。
  if (typeof persistAllQuotes === 'function') persistAllQuotes();

  // 存储可用性探测：file:// 双击打开 / 隐私模式 / 浏览器清退出时 localStorage 可能不可用，
  // 此时刷新数据无法自动跨会话保存——明确告知用户并给出可行方案。
  if (typeof isStorageOK === 'function' && !isStorageOK()) {
    const mc = document.getElementById('mainContent');
    if (mc && !mc.querySelector('.storage-warn')) {
      const warn = document.createElement('div');
      warn.className = 'storage-warn';
      warn.innerHTML = '⚠️ <b>本地存储不可用</b>：当前浏览器环境（常见于直接双击打开 HTML 文件、隐私/无痕模式，或浏览器设置了退出时清除站点数据）无法保存刷新后的行情，关闭后再打开会回到默认数据。' +
        '推荐方案：启动本地数据服务——在项目目录运行 <code>python data_server.py 8090</code>，再访问 <code>http://localhost:8090/prototype.html</code>；行情/买卖价/笔记等会自动存到本地文件 <code>user_data.json</code>，跨重启、跨 file:// 与 localhost 都保留。';
      mc.insertBefore(warn, mc.firstChild);
    }
  }

  loadSettings();
  renderSidebar();
  renderStockList();
}
