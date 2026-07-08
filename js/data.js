// ============= REFRESH DATA =============
function refreshAllStockData() {
  // Show overlay
  const overlay = document.createElement('div');
  overlay.className = 'refresh-overlay';
  overlay.id = 'refreshOverlay';
  overlay.innerHTML = `
    <div class="refresh-overlay-box">
      <div class="spinner"></div>
      <div style="font-size:16px;font-weight:600;margin-bottom:6px">正在刷新实时行情数据</div>
      <div style="font-size:12px;color:#888;margin-bottom:8px">（股息率和历史价格需重新运行数据获取脚本）</div>
      <div id="refreshProgress" style="font-size:13px;color:#888">0 / ${allStocks.length} 完成</div>
    </div>
  `;
  document.body.appendChild(overlay);
  
  // Build list of stocks to refresh
  const tasks = allStocks.map(s => {
    const prefix = s.market === 'hk' ? 'hk' : s.market === 'sz' ? 'sz' : 'sh';
    const code = s.code || s.symbol.split('.')[0];
    return { stock: s, prefix, code, varName: 'v_' + prefix + code };
  });
  
  let completed = 0;
  const total = tasks.length;
  const TIMEOUT_MS = 15000; // 15 second timeout per stock
  
  tasks.forEach(task => {
    const scriptEl = document.createElement('script');
    scriptEl.src = `https://qt.gtimg.cn/q=${task.prefix}${task.code}`;
    
    // Timeout handling
    const timer = setTimeout(() => {
      completed++;
      scriptEl.remove();
      updateRefreshProgress(completed, total);
      if (completed === total) finishRefresh();
    }, TIMEOUT_MS);
    
    scriptEl.onload = function() {
      clearTimeout(timer);
      try {
        const rawStr = window[task.varName];
        if (rawStr && rawStr.length > 10) {
          const parts = rawStr.split('~');
          const newPrice = parseFloat(parts[3]) || 0;
          const newPrevClose = parseFloat(parts[4]) || 0;
          const newPE = parseFloat(parts[39]) || 0;
          const newPB = parseFloat(parts[46]) || 0;
          const newMC = task.stock.market === 'hk' ? parseFloat(parts[44]) || 0 : parseFloat(parts[45]) || 0;
          const newYield = parseFloat(parts[parts.length - 4]) || 0;
          
          if (newPrice > 0) {
            task.stock.current_price = newPrice;
            task.stock.prev_close = newPrevClose;
            task.stock.pe_ttm = newPE;
            task.stock.pb = newPB;
            task.stock.total_market_cap_yi = newMC;
            task.stock.total_shares_yi = newPrice > 0 ? newMC / newPrice : 0;
            task.stock.eps_ttm = newPE > 0 ? newPrice / newPE : 0;
            task.stock.dividend_yield = newYield;
            task.stock.dps_ttm = newYield > 0 ? newPrice * newYield / 100 : 0;
            
            if (task.stock.is_custom) {
              saveCustomStockData(task.stock);
            }
          }
        }
      } catch(e) { console.warn('Refresh error for', task.stock.symbol, e); }
      
      completed++;
      scriptEl.remove();
      updateRefreshProgress(completed, total);
      if (completed === total) finishRefresh();
    };
    
    scriptEl.onerror = function() {
      clearTimeout(timer);
      completed++;
      scriptEl.remove();
      updateRefreshProgress(completed, total);
      if (completed === total) finishRefresh();
    };
    
    document.head.appendChild(scriptEl);
  });
}

function updateRefreshProgress(completed, total) {
  const progEl = document.getElementById('refreshProgress');
  if (progEl) {
    progEl.textContent = `${completed} / ${total} 完成`;
  }
}

function finishRefresh() {
  // Remove overlay
  const overlay = document.getElementById('refreshOverlay');
  if (overlay) overlay.remove();

  recomputeAutoPrices();

  // Update display
  saveWatchlist();
  renderSidebar();
  if (currentStockId) {
    renderDetail();
  } else {
    renderStockList();
  }
}

// ============= FETCH FULL DATA FOR CUSTOM STOCKS =============
function fetchFullData(stockId, code, market, name) {
  // Show overlay
  let overlay = document.getElementById('refreshOverlay');
  if (!overlay) {
    overlay = document.createElement('div');
    overlay.id = 'refreshOverlay';
    overlay.className = 'refresh-overlay';
    overlay.innerHTML = `
      <div class="refresh-overlay-box">
        <div class="spinner"></div>
        <div id="fetchProgressText" style="margin: 12px 0; font-size: 14px; color: #333">正在连接后端服务...</div>
        <div style="font-size: 12px; color: #888">数据获取包含: 实时行情、5年K线、分红记录</div>
        <div style="font-size: 12px; color: #e74c3c; margin-top: 8px">预计需要 3-5 秒，请勿关闭页面</div>
      </div>
    `;
    document.body.appendChild(overlay);
  }
  
  const progressEl = document.getElementById('fetchProgressText');
  if (progressEl) progressEl.textContent = '正在连接后端服务...';
  
  // Call backend API
  const apiUrl = '/api/fetch';
  fetch(apiUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: code, market: market, name: name })
  })
  .then(response => {
    if (!response.ok) {
      return response.json().then(err => { throw new Error(err.error || '服务器返回错误: ' + response.status); });
    }
    if (progressEl) progressEl.textContent = '正在解析数据...';
    return response.json();
  })
  .then(data => {
    if (progressEl) progressEl.textContent = '正在保存数据到本地...';
    
    // Find and update the stock in allStocks
    const s = allStocks.find(x => x.id === stockId);
    if (s) {
      // Update all fields from fetched data
      s.current_price = data.current_price;
      s.prev_close = data.prev_close;
      s.pe_ttm = data.pe_ttm;
      s.pb = data.pb;
      s.eps_ttm = data.eps_ttm;
      s.total_market_cap_yi = data.total_market_cap_yi;
      s.total_shares_yi = data.total_shares_yi;
      s.dps_ttm = data.dps_ttm;
      s.dividend_yield = data.dividend_yield;
      s.dividends = data.dividends || [];
      s.annual_dividends = data.annual_dividends || {};
      s.price_history = data.price_history || null;
      s.has_full_data = true;
      
      // Default buy/sell prices if not set
      if (!s.buy_price || s.buy_price === 0) { s.buy_price = parseFloat((data.current_price * 0.85).toFixed(2)); s.buy_source = 'auto'; }
      if (!s.sell_price || s.sell_price === 0) { s.sell_price = parseFloat((data.current_price * 1.3).toFixed(2)); s.sell_source = 'auto'; }
      
      // Save to localStorage
      saveCustomStockData(s);
      saveSettings();
      saveWatchlist();
    }
    
    // Remove overlay and refresh
    const ov = document.getElementById('refreshOverlay');
    if (ov) ov.remove();
    
    renderDetail();
    renderSidebar();
  })
  .catch(err => {
    const ov = document.getElementById('refreshOverlay');
    if (ov && document.getElementById('fetchProgressText')) {
      document.getElementById('fetchProgressText').textContent = '获取失败: ' + err.message;
      // Add close button using DOM API to avoid quote escaping issues
      var btn = document.createElement('button');
      btn.textContent = '关闭';
      btn.style.cssText = 'margin-top:12px;padding:6px 20px;border:1px solid #ddd;border-radius:6px;background:#fff;cursor:pointer;font-size:13px';
      btn.onclick = function() { ov.remove(); };
      var box = ov.querySelector('.refresh-overlay-box');
      if (box) { box.appendChild(document.createElement('br')); box.appendChild(btn); }
    } else if (ov) {
      ov.remove();
    }
    console.error('Fetch full data failed:', err);
  });
}

function autoFetchStockData(stock, name, symbol) {
  // Silently try to fetch full historical data from backend
  // If data_server.py is running, this will get K-line + dividends
  // If not, the stock stays with basic real-time data only
  
  fetch('/api/fetch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: stock.code, market: stock.market, name: name })
  })
  .then(response => {
    if (!response.ok) throw new Error('Server error');
    return response.json();
  })
  .then(data => {
    // Update the stock with full data
    const s = allStocks.find(x => x.id === stock.id);
    if (!s) return;
    
    s.current_price = data.current_price;
    s.prev_close = data.prev_close;
    s.pe_ttm = data.pe_ttm;
    s.pb = data.pb;
    s.eps_ttm = data.eps_ttm;
    s.total_market_cap_yi = data.total_market_cap_yi;
    s.total_shares_yi = data.total_shares_yi;
    s.dps_ttm = data.dps_ttm;
    s.dividend_yield = data.dividend_yield;
    s.dividends = data.dividends || [];
    s.annual_dividends = data.annual_dividends || {};
    s.price_history = data.price_history || null;
    s.has_full_data = true;
    
    saveCustomStockData(s);
    saveSettings();
    saveWatchlist();
    
    // Refresh display with full data
    renderSidebar();
    renderStockList();
  })
  .catch(() => {
    // Silent failure - stock works fine with basic data
    // The user can still manually click "获取完整历史数据" later
    console.log('Auto-fetch for ' + symbol + ' not available. Run data_server.py for full data.');
  });
}

// ============= ADD STOCK =============
function addStockByCode() {
  const codeInput = document.getElementById('addStockCode');
  let code = codeInput.value.trim();
  if (!code || code.length < 5) {
    alert('请输入股票代码，如 600519、002594、09988、1810');
    return;
  }
  
  // Determine market by code format
  let market, symbol, prefix, hkCode;
  if (code.length === 4 || code.length === 5) {
    // 4-5 digit codes → HK stock (e.g., 01810, 09988, 00700, 1810)
    // Pad to 5 digits for API (Tencent requires 5-digit HK codes)
    market = 'hk'; prefix = 'hk';
    hkCode = code.padStart(5, '0');
    symbol = hkCode + '.HK';
  } else if (code.length === 6 && (code.startsWith('0') || code.startsWith('3'))) {
    // 6-digit starting with 0 or 3 → SZ market
    market = 'sz'; prefix = 'sz'; symbol = code + '.SZ';
  } else if (code.length === 6 && code.startsWith('6')) {
    // 6-digit starting with 6 → SH market
    market = 'sh'; prefix = 'sh'; symbol = code + '.SH';
  } else {
    alert('无法识别股票代码格式。A股6位(如600519/002594)，港股5位(如09988)');
    return;
  }
  
  // Check if already exists
  if (allStocks.find(s => s.symbol === symbol)) {
    alert('该股票已在自选列表中');
    codeInput.value = '';
    return;
  }
  
  // For API calls, use the correctly formatted code
  const apiCode = hkCode || code;
  
  // Fetch data via Tencent Finance API (script tag injection)
  const varName = 'v_' + prefix + apiCode;
  const scriptEl = document.createElement('script');
  scriptEl.src = `https://qt.gtimg.cn/q=${prefix}${apiCode}`;
  scriptEl.onload = function() {
    try {
      const rawStr = window[varName];
      if (!rawStr || rawStr.length < 10) {
        alert('未找到该股票数据，请检查代码是否正确');
        return;
      }
      // Parse: response format v_xxxx="1~name~code~price~..."
      const parts = rawStr.split('~');
      const name = parts[1] || '未知';
      const current_price = parseFloat(parts[3]) || 0;
      const prev_close = parseFloat(parts[4]) || 0;
      const pe_ttm = parseFloat(parts[39]) || 0;
      const pb = parseFloat(parts[46]) || 0;
      const total_mc = market === 'hk' ? parseFloat(parts[44]) || 0 : parseFloat(parts[45]) || 0;
      const total_shares = current_price > 0 ? total_mc / current_price : 0;
      const eps_ttm = pe_ttm > 0 ? current_price / pe_ttm : 0;
      // DPS: approximate from dividend yield if available
      // Try multiple positions for dividend yield (varies by market)
      let dividend_yield_val = parseFloat(parts[37]) || 0;
      if (dividend_yield_val === 0 || dividend_yield_val > 20) {
        dividend_yield_val = parseFloat(parts[38]) || 0;
      }
      if (dividend_yield_val === 0 || dividend_yield_val > 20) {
        dividend_yield_val = parseFloat(parts[40]) || 0;
      }
      const dps_ttm = dividend_yield_val > 0 ? current_price * dividend_yield_val / 100 : 0;
      
      if (current_price <= 0) {
        alert('该股票数据异常（价格为0），请检查代码');
        return;
      }
      
      const currency = market === 'hk' ? 'HK$' : '¥';
      
      const newStock = {
        id: 'custom_' + symbol,
        symbol, name, market, code: apiCode, currency,
        is_custom: true,
        current_price, prev_close, pe_ttm, pb, eps_ttm,
        total_market_cap_yi: total_mc,
        total_shares_yi: total_shares,
        dps_ttm, dividend_yield: dividend_yield_val,
        buy_price: current_price * 0.85,
        buy_method: 'direct',
        sell_price: current_price * 1.3,
        sell_method: 'direct',
        buy_source: 'auto',
        sell_source: 'auto',
        dividends: [],
        price_history: null
      };
      
      allStocks.push(newStock);
      saveWatchlist();
      saveSettings();
      saveCustomStockData(newStock);
      recomputeAutoPrices();
      renderSidebar();
      renderStockList();
      codeInput.value = '';
      
      // Auto-fetch full historical data from backend
      autoFetchStockData(newStock, name, symbol);
      
    } catch(e) {
      alert('解析数据失败：' + e.message);
    }
    // Clean up script
    scriptEl.remove();
  };
  scriptEl.onerror = function() {
    alert('获取数据失败，请检查网络或股票代码');
    scriptEl.remove();
  };
  document.head.appendChild(scriptEl);
}

function removeStock(symbol) {
  if (!confirm(`确认删除 ${symbol}？`)) return;
  allStocks = allStocks.filter(s => s.symbol !== symbol);
  // Also remove from localStorage
  try {
    const csRaw = localStorage.getItem('stockinsight_custom_stocks') || '{}';
    const csData = JSON.parse(csRaw);
    delete csData[getStockKey(symbol)];
    localStorage.setItem('stockinsight_custom_stocks', JSON.stringify(csData));
  } catch(e) {}
  
  if (currentStockId && allStocks.find(s => s.id === currentStockId)?.symbol === symbol) {
    currentStockId = null;
  }
  saveWatchlist();
  saveSettings();
  renderSidebar();
  renderStockList();
}
