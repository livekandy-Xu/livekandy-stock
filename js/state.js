// ============= STATE =============
let currentStockId = null;
let sgViewMode = 'single';  // 'single' = 个股六关视图, 'overview' = 跨公司六关总览
let homeView = 'list';  // 'list' = 自选股列表, 'overview' = 跨公司六关总览首页视图
let allStocks = [];  // merged: REAL_STOCK_DATA + custom stocks from localStorage

// ============= LOCALSTORAGE =============
// Key: stockinsight_settings → { stockKey: { buy_price, buy_method, sell_price, sell_method } }
// Key: stockinsight_watchlist → [ { symbol, name, market, code, currency } ]
// Key: stockinsight_custom_stocks → { stockKey: { current_price, prev_close, pe_ttm, pb, eps_ttm, total_market_cap_yi, total_shares_yi, dps_ttm, dividend_yield } }

function getStockKey(symbol) {
  return symbol; // e.g. "002594.SZ", "09988.HK"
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
  localStorage.setItem('stockinsight_settings', JSON.stringify(settings));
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
  localStorage.setItem('stockinsight_watchlist', JSON.stringify(list));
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
      has_full_data: s.has_full_data || false
    };
    localStorage.setItem('stockinsight_custom_stocks', JSON.stringify(data));
  } catch(e) {}
}

// ============= INIT =============
function init() {
  if (typeof REAL_STOCK_DATA === 'undefined') {
    document.getElementById('mainContent').innerHTML = '<div style="padding:40px;color:#999;">正在加载真实数据...如果持续显示此消息，请确保 real_data.js 文件存在。</div>';
    return;
  }
  
  // Merge: start with REAL_STOCK_DATA (has history), then add custom stocks from localStorage
  allStocks = [...REAL_STOCK_DATA];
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
        if (item.is_custom && !allStocks.find(s => s.symbol === item.symbol)) {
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

  recomputeAutoPrices();

  // Ensure default stocks are always in watchlist
  saveWatchlist();
  
  loadSettings();
  renderSidebar();
  renderStockList();
}
