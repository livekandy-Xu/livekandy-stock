// ============= REFRESH DATA =============

// ============= 持久化 schema 版本（P0-3） =============
// 所有本项目键均以 stockinsight_ / macro_ 前缀（见 _isAppKey）。结构性变更时 bump 版本号，
// runSchemaMigrations() 在启动时按版本跑迁移，旧用户数据可平滑升级，避免破坏性变更导致无法解析。
const STOCKINSIGHT_SCHEMA_VERSION = 1;
const SCHEMA_KEY = 'stockinsight_schema_version';

// 启动时调用：比较本地存储的 schema 版本与当前版本，按需迁移或告警。
// 当前 v1 为首个纳入版本管理的版本，暂无破坏性迁移；后续升级在此写迁移分支。
function runSchemaMigrations() {
  let stored = 0;
  try {
    const raw = localStorage.getItem(SCHEMA_KEY);
    if (raw != null) stored = parseInt(raw, 10) || 0;
  } catch (e) {}
  if (stored === STOCKINSIGHT_SCHEMA_VERSION) return;
  if (stored > STOCKINSIGHT_SCHEMA_VERSION) {
    console.warn('[schema] 本地数据版本 v' + stored + ' 高于当前应用 v' + STOCKINSIGHT_SCHEMA_VERSION +
      '，可能存在不兼容，请更新应用或清空本地数据后重试。');
  } else {
    // 版本升级迁移：例如将来 v2 时写 if (stored < 2) { migrateV1ToV2(); }
    console.info('[schema] 本地数据迁移 v' + stored + ' → v' + STOCKINSIGHT_SCHEMA_VERSION);
  }
  try { localStorage.setItem(SCHEMA_KEY, String(STOCKINSIGHT_SCHEMA_VERSION)); } catch (e) {}
}

// 统一行情持久化：所有股票刷新后的实时价都写入 stockinsight_quotes
function persistStockQuote(s) {
  try {
    const raw = localStorage.getItem('stockinsight_quotes') || '{}';
    const map = JSON.parse(raw);
    map[s.symbol] = {
      current_price: s.current_price, prev_close: s.prev_close,
      pe_ttm: s.pe_ttm, pb: s.pb,
      total_market_cap_yi: s.total_market_cap_yi, total_shares_yi: s.total_shares_yi,
      eps_ttm: s.eps_ttm,
      lastRefreshed: Date.now()
    };
    localStorage.setItem('stockinsight_quotes', JSON.stringify(map));
  } catch(e) {}
}

function loadPersistedQuotes() {
  try { return JSON.parse(localStorage.getItem('stockinsight_quotes') || '{}'); }
  catch(e) { return {}; }
}

// 全量急存：把所有股票当前行情写入 stockinsight_quotes。
// 与 persistStockQuote(单只) 互补——用于页面隐藏/卸载时兜底保存最新内存状态，
// 覆盖"刷新成功但单只 persist 被跳过"或"非刷新途径改价"的场景。
// 注意：仅当价格与已存值一致时保留原 lastRefreshed，避免把未真正刷新的股票误标为"刚刚刷新"。
function persistAllQuotes() {
  if (typeof allStocks === 'undefined' || !Array.isArray(allStocks)) return;
  try {
    const raw = localStorage.getItem('stockinsight_quotes') || '{}';
    const map = JSON.parse(raw);
    allStocks.forEach(s => {
      if (!s || !s.symbol) return;
      const prev = map[s.symbol];
      const keepTs = prev && prev.current_price === s.current_price && prev.lastRefreshed ? prev.lastRefreshed : Date.now();
      map[s.symbol] = {
        current_price: s.current_price, prev_close: s.prev_close,
        pe_ttm: s.pe_ttm, pb: s.pb,
        total_market_cap_yi: s.total_market_cap_yi, total_shares_yi: s.total_shares_yi,
        eps_ttm: s.eps_ttm,
        lastRefreshed: keepTs
      };
    });
    localStorage.setItem('stockinsight_quotes', JSON.stringify(map));
  } catch(e) {}
}

// 探测浏览器本地存储是否真正可用（部分浏览器在 file:// 或隐私模式下会静默禁用，
// 导致刷新数据无法跨会话保存）。用 try 写读探针，避免被 SecurityError 等静默吞掉。
function isStorageOK() {
  try {
    const k = '__si_probe__';
    localStorage.setItem(k, '1');
    const ok = localStorage.getItem(k) === '1';
    localStorage.removeItem(k);
    return ok;
  } catch(e) { return false; }
}

// 导出数据备份为 JSON 文件（行情+买卖设置+自定义股+自选列表）。
// 这是 file:// 或存储不可用环境下的"必保险"——文件在磁盘上，跨重启/跨浏览器都在。
function exportDataFile() {
  try {
    if (typeof persistAllQuotes === 'function') persistAllQuotes();
    const payload = buildExportPayload();
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'stockinsight-data-' + new Date().toISOString().slice(0, 10) + '.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    alert('已导出数据备份文件。下次打开页面后用「导入数据」即可恢复本次刷新结果。');
  } catch(e) { alert('导出失败: ' + (e && e.message ? e.message : e)); }
}

// 构造导出负载（与 DOM 解耦，便于测试与复用）。
function buildExportPayload() {
  return {
    app: 'StockInsight',
    version: 1,
    schemaVersion: STOCKINSIGHT_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    quotes: loadPersistedQuotes(),
    settings: JSON.parse(localStorage.getItem('stockinsight_settings') || '{}'),
    customStocks: JSON.parse(localStorage.getItem('stockinsight_custom_stocks') || '{}'),
    watchlist: JSON.parse(localStorage.getItem('stockinsight_watchlist') || '[]'),
    notes: JSON.parse(localStorage.getItem('stockinsight_notes') || '[]')
  };
}

// 从导出的 JSON 文件恢复数据：合并写入各 localStorage 键，然后重新初始化整个应用。
function importDataFile(file) {
  if (!file) return;
  const reader = new FileReader();
  reader.onload = function() {
    try {
      applyImportPayload(JSON.parse(reader.result));
      alert('导入成功，正在重新加载页面数据...');
      if (typeof init === 'function') init();
    } catch(e) { alert('导入失败: ' + (e && e.message ? e.message : e)); }
  };
  reader.readAsText(file);
}

// 把导入负载合并写入各 localStorage 键（与文件读取/DOM 解耦，便于测试）。
function applyImportPayload(data) {
  if (!data) return false;
  if (data.quotes) localStorage.setItem('stockinsight_quotes', JSON.stringify(data.quotes));
  if (data.settings) localStorage.setItem('stockinsight_settings', JSON.stringify(data.settings));
  if (data.customStocks) localStorage.setItem('stockinsight_custom_stocks', JSON.stringify(data.customStocks));
  if (data.watchlist) localStorage.setItem('stockinsight_watchlist', JSON.stringify(data.watchlist));
  if (data.notes) localStorage.setItem('stockinsight_notes', JSON.stringify(data.notes));
  if (typeof data.schemaVersion === 'number') localStorage.setItem(SCHEMA_KEY, String(data.schemaVersion));
  return true;
}

// ============= 服务端磁盘持久化（彻底解决 file:// 重启丢数据） =============
// 思路：浏览器 localStorage 在 file:// 双击打开时，重启后会被清空（行情/买卖价/笔记全丢）。
// 这里把"本项目相关的所有持久化键"实时同步到 data_server 的磁盘文件 user_data.json。
// 只要后端在运行，数据就活在服务器本地文件里，跨浏览器重启、跨 file:// 与 localhost 都保留。
// 拦截 localStorage.setItem：任何一次持久化写入都会防抖推送到后端（彻底，无需逐个函数改）。
var _serverSyncTimer = null;
var _serverSyncWrapped = false;

// 仅收集本项目键，避免把其它 file:// 页面的 localStorage 也备份进来。
function _isAppKey(k) {
  return typeof k === 'string' && (k.indexOf('stockinsight_') === 0 || k.indexOf('macro_') === 0);
}

function collectAllState() {
  var state = {};
  try {
    for (var i = 0; i < localStorage.length; i++) {
      var k = localStorage.key(i);
      if (k == null) continue;
      if (_isAppKey(k)) {
        try { state[k] = localStorage.getItem(k); } catch (e) {}
      }
    }
  } catch (e) {}
  return state;
}

function applyAllState(state) {
  if (!state || typeof state !== 'object') return false;
  try {
    for (var k in state) {
      if (!Object.prototype.hasOwnProperty.call(state, k)) continue;
      if (_isAppKey(k)) {
        try { localStorage.setItem(k, state[k]); } catch (e) {}
      }
    }
    return true;
  } catch (e) { return false; }
}

function pushUserStateToServer() {
  if (typeof fetch !== 'function') return;
  var payload = { state: collectAllState(), savedAt: Date.now() };
  try {
    fetch('/api/save_user_data', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }).catch(function(){});
  } catch (e) {}
}

// 卸载前兜底：优先用 sendBeacon（浏览器保证发出），失败回退普通 fetch。
function flushUserStateToServer() {
  if (typeof fetch !== 'function') return;
  var payload = JSON.stringify({ state: collectAllState(), savedAt: Date.now() });
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
      try {
        var blob = new Blob([payload], { type: 'application/json' });
        if (navigator.sendBeacon('/api/save_user_data', blob)) return;
      } catch (e) {}
    }
  } catch (e) {}
  pushUserStateToServer();
}

function pullUserStateFromServer(cb) {
  var done = function() { if (typeof cb === 'function') cb(); };
  if (typeof fetch !== 'function') { done(); return; }
  fetch('/api/load_user_data', { method: 'GET', headers: { 'Content-Type': 'application/json' } })
    .then(function(r) { return r && r.ok ? r.json() : null; })
    .then(function(j) {
      if (j && j.ok && j.data && j.data.state) applyAllState(j.data.state);
    })
    .catch(function(){})
    .then(done, done);
}

function scheduleServerPush() {
  if (typeof fetch !== 'function') return;
  if (_serverSyncTimer) return;
  _serverSyncTimer = setTimeout(function() {
    _serverSyncTimer = null;
    pushUserStateToServer();
  }, 400);
}

// 拦截 setItem：任何持久化写入都防抖推送到后端；并在页面卸载前 flush 一次。
// 注：上下文笔记系统（js/notes.js）写入的 localStorage 键 'stockinsight_notes'
// 同样经此拦截统一推送到 /api/save_user_data（落 user_data.json）；
// buildExportPayload / applyImportPayload 也已含 notes（N5/N10 直接复用）。
// 因此「上下文笔记系统」无需任何后端改动或新增接口。
function setupServerSync() {
  if (typeof fetch !== 'function' || _serverSyncWrapped) return;
  if (!localStorage || typeof localStorage.setItem !== 'function') return;
  _serverSyncWrapped = true;
  var orig = localStorage.setItem.bind(localStorage);
  localStorage.setItem = function(k, v) {
    orig(k, v);
    scheduleServerPush();
  };
  var onHide = function() { flushUserStateToServer(); };
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('pagehide', onHide);
    window.addEventListener('beforeunload', onHide);
  }
}

// 页面隐藏/卸载时兜底急存，最大化"关闭前那一刻的最新行情"被保留的概率。
if (typeof window !== 'undefined' && window.addEventListener) {
  const saveOnExit = function() { if (typeof persistAllQuotes === 'function') persistAllQuotes(); };
  window.addEventListener('pagehide', saveOnExit);
  window.addEventListener('beforeunload', saveOnExit);
  if (typeof document !== 'undefined' && document.addEventListener) {
    document.addEventListener('visibilitychange', function() {
      if (document.visibilityState === 'hidden') saveOnExit();
    });
  }
}

// 统一股息率推导：dividend_yield 由 dps_ttm（每股分红，来自分红记录）与现价推导，
// 作为股息率的唯一权威来源，避免多路径抓取（腾讯接口末尾列/加股猜测列）不一致导致失真。
function syncDividendYield(s) {
  if (s && s.dps_ttm > 0 && s.current_price > 0) {
    s.dividend_yield = s.dps_ttm / s.current_price * 100;
  }
  return s && s.dividend_yield ? s.dividend_yield : 0;
}

// 数据新鲜度文本
function refreshAgeText(ts) {
  if (!ts) return { text: '静态数据（点刷新更新）', cls: 'static' };
  const diff = Date.now() - ts;
  if (diff < 5 * 60 * 1000) return { text: '实时', cls: 'live' };
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return { text: '缓存（更新于 ' + hh + ':' + mm + '）', cls: 'cached' };
}

// 数据刷新说明：问号帮助图标。hover 或键盘聚焦（focus）时显示说明浮层。
// title=小标题，body=HTML 说明内容（可含 <b> 等内联标签）。
function helpQ(title, body) {
  return '<span class="help-q" tabindex="0" role="button" aria-label="数据刷新说明：' + title + '">?'
    + '<span class="help-pop"><span class="hp-title">' + title + '</span>' + body + '</span>'
    + '</span>';
}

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
          // 注意：股息率/dps 不在此处刷新——分红数据来源于完整历史获取(data_server.py)，
          // 日级行情刷新不会改变分红。直接用存储的 dps_ttm 推导股息率，使其随现价更新，
          // 避免抓取腾讯接口末尾不可靠列导致股息率失真（曾把中国平安 5.47% 覆盖成乱值）。
          
          if (newPrice > 0) {
            task.stock.current_price = newPrice;
            task.stock.prev_close = newPrevClose;
            task.stock.pe_ttm = newPE;
            task.stock.pb = newPB;
            task.stock.total_market_cap_yi = newMC;
            task.stock.total_shares_yi = newPrice > 0 ? newMC / newPrice : 0;
            task.stock.eps_ttm = newPE > 0 ? newPrice / newPE : 0;
            // 股息率由每股分红推导（有完整分红数据时），否则保留原值（不覆盖为错误列）
            syncDividendYield(task.stock);
            
            persistStockQuote(task.stock);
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
  saveSettings();
  if (typeof persistAllQuotes === 'function') persistAllQuotes();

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
      // 情绪面新闻：后端实时抓取（东方财富），前端面板据此渲染新闻情绪维度
      s.news = data.news || [];
      // 财报（年度营收/净利）与六关指标：后端若抓到则写入，前端面板即可展示基本面
      if (data.annual_financials) s.annual_financials = data.annual_financials;
      if (data.sixgate) s.sixgate = data.sixgate;
      s.has_full_data = true;
      s.lastFullDataFetched = Date.now();

      // Default buy/sell prices if not set
      if (!s.buy_price || s.buy_price === 0) { s.buy_price = parseFloat((data.current_price * 0.85).toFixed(2)); s.buy_source = 'auto'; }
      if (!s.sell_price || s.sell_price === 0) { s.sell_price = parseFloat((data.current_price * 1.3).toFixed(2)); s.sell_source = 'auto'; }

      // 持久化：所有股票的完整数据统一写入 stockinsight_full_data，
      // 使刷新结果跨会话存活；custom 股额外写入 custom map（保持原行为）。
      if (s.is_custom) saveCustomStockData(s);
      saveFullData(s);
      saveSettings();
      saveWatchlist();
    }
    
    // Remove overlay and refresh
    const ov = document.getElementById('refreshOverlay');
    if (ov) ov.remove();
    
    renderDetail();
    renderSidebar();
    // 完整数据范围扩展：同步刷新该股的研报 / 融资融券 / 新闻量 / 股东结构
    if (s) {
      refreshStockSupplementary(s).then(function () { renderDetail(); renderSidebar(); });
    }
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

// ============= FULL DATA PERSISTENCE =============
// 完整数据（K线/分红/财报/六关）持久化：所有股票统一落盘到
// stockinsight_full_data 键，使「获取/更新完整数据」结果跨会话存活
// （saveCustomStockData 仅作自定义股冗余备份；所有股票的完整数据均以 stockinsight_full_data 为准）。
function saveFullData(s) {
  if (!s || !s.symbol) return;
  try {
    const raw = localStorage.getItem('stockinsight_full_data') || '{}';
    const map = JSON.parse(raw);
    map[s.symbol] = {
      price_history: s.price_history || null,
      dividends: s.dividends || [],
      annual_dividends: s.annual_dividends || {},
      annual_financials: s.annual_financials || null,
      sixgate: s.sixgate || null,
      dps_ttm: s.dps_ttm || 0,
      dividend_yield: s.dividend_yield || 0,
      // 情绪面：后端抓取的实时新闻 + 用户手动录入的情绪/舆论（含逐条标注与整体研判）
      news: s.news || [],
      opinion: s.opinion || null,
      has_full_data: s.has_full_data || false,
      lastFullDataFetched: s.lastFullDataFetched || Date.now()
    };
    localStorage.setItem('stockinsight_full_data', JSON.stringify(map));
  } catch(e) {}
}

function loadFullDataMap() {
  try { return JSON.parse(localStorage.getItem('stockinsight_full_data') || '{}'); }
  catch(e) { return {}; }
}

// 首页「更新全量数据」：批量刷新所有个股的完整数据（K线/分红/财报/六关），
// 完成后提示宏观经济/名人言论为静态快照。需要 data_server.py 后端运行。
function refreshAllFullData() {
  let overlay = document.getElementById('refreshOverlay');
  if (!overlay) {
    overlay = document.createElement('div');
    overlay.id = 'refreshOverlay';
    overlay.className = 'refresh-overlay';
    overlay.innerHTML = '<div class="refresh-overlay-box"><div class="spinner"></div>' +
      '<div id="fetchProgressText" style="margin:12px 0;font-size:14px;color:#333">正在更新全量数据...</div>' +
      '<div style="font-size:12px;color:#888">包含：所有个股 K线 / 分红 / 财报 / 研报 / 融资融券 / 股东结构 / 新闻量</div></div>';
    document.body.appendChild(overlay);
  }
  const progEl = document.getElementById('fetchProgressText');
  const stocks = allStocks.slice();
  const total = stocks.length;
  let cursor = 0, active = 0, okCount = 0, failCount = 0;
  const CONCURRENCY = 2;
  function setProg(i){ if (progEl) progEl.textContent = '正在更新完整数据 ' + i + ' / ' + total; }
  function maybeFinish(){ if (cursor >= total && active === 0) finish(); }
  function finish(){
    const ov = document.getElementById('refreshOverlay'); if (ov) ov.remove();
    recomputeAutoPrices(); saveSettings();
    if (typeof persistAllQuotes === 'function') persistAllQuotes();
    renderSidebar();
    if (currentStockId) renderDetail(); else renderStockList();
    refreshStaticSources(function(staticNote){
      alert('已更新 ' + okCount + ' / ' + total + ' 只个股完整数据' +
        (failCount ? '；失败 ' + failCount + ' 只（可能被限流，可稍后重试）' : '') +
        '（K线 / 分红 / 财报 / 研报 / 融资融券 / 股东结构 / 新闻量）。' + (staticNote || ''));
    });
  }
  function runOne(s, cb){
    setProg(cursor + 1);
    const MAX_ATTEMPTS = 3;
    let attempts = 0;
    function attempt(){
      attempts++;
      fetch('/api/fetch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: s.code, market: s.market, name: s.name })
      })
      .then(r => r.ok ? r.json() : Promise.reject(new Error('HTTP ' + r.status)))
      .then(data => {
        const st = allStocks.find(x => x.id === s.id);
        if (st) {
          st.current_price = data.current_price; st.prev_close = data.prev_close;
          st.pe_ttm = data.pe_ttm; st.pb = data.pb; st.eps_ttm = data.eps_ttm;
          st.total_market_cap_yi = data.total_market_cap_yi; st.total_shares_yi = data.total_shares_yi;
          st.dps_ttm = data.dps_ttm; st.dividend_yield = data.dividend_yield;
          st.dividends = data.dividends || []; st.annual_dividends = data.annual_dividends || {};
          st.price_history = data.price_history || null;
          st.news = data.news || [];
          if (data.annual_financials) st.annual_financials = data.annual_financials;
          if (data.sixgate) st.sixgate = data.sixgate;
          if (data.industry) st.industry = data.industry;
          if (data.quarterly && data.quarterly.length) st.quarterly = data.quarterly;
          st.has_full_data = true; st.lastFullDataFetched = Date.now();
          if (st.is_custom) saveCustomStockData(st);
          saveFullData(st);
          okCount++;
          // 完整数据范围扩展：同步刷新该股研报 / 融资融券 / 新闻量 / 股东结构（best-effort，不阻塞批量流程）
          try { refreshStockSupplementary(st); } catch (e) {}
        }
        cb();
      })
      .catch(err => {
        if (attempts < MAX_ATTEMPTS) {
          console.warn('全量刷新重试', s.symbol, 'attempt', attempts, err.message);
          setTimeout(attempt, 1200 * attempts);
        } else {
          console.warn('全量刷新失败', s.symbol, err.message);
          failCount++;
          cb();
        }
      });
    }
    attempt();
  }
  function pump(){
    while (active < CONCURRENCY && cursor < total) {
      active++;
      const s = stocks[cursor++];
      runOne(s, function(){ active--; maybeFinish(); pump(); });
    }
  }
  pump();
}

// 宏观经济 / 财经名人言论为静态快照（无实时源），后端返回 static 标志时给出诚实提示。
function refreshStaticSources(cb) {
  let pending = 2, note = '';
  function dec(n){ if (n) note = n; if (--pending === 0) cb(note); }
  fetch('/api/fetch_macro').then(r => r.json()).then(d => dec(d && d.static ? ' 宏观经济 / 名人言论为静态快照，需重新生成数据文件后刷新页面即可更新。' : '')).catch(() => dec(''));
  fetch('/api/fetch_celebrity').then(r => r.json()).then(d => dec('')).catch(() => dec(''));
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
    s.news = data.news || [];
    s.has_full_data = true;
    saveCustomStockData(s);
    saveFullData(s);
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

// ============= 完整数据·补充抓取编排 =============
// 「更新完整数据 / 更新全量数据」此前只覆盖行情/分红/K线/财报/六关/新闻，
// 不触及 研报 / 融资融券 / 新闻量 / 股东结构。现统一编排，保证一次点击即全量刷新。
// 返回 Promise：四个子抓取全部 settle 后 resolve（best-effort，任一失败不影响其余）。
function refreshStockSupplementary(stock) {
  return new Promise(function (resolveAll) {
    if (!stock || !stock.symbol) { resolveAll(); return; }
    var symbol = stock.symbol, name = stock.name || '', market = stock.market || '';
    var remaining = 4;
    function settle() { if (--remaining <= 0) resolveAll(); }
    function rerenderCurrent() {
      if (typeof currentStockId !== 'undefined' && currentStockId && stock.id === currentStockId) {
        if (typeof renderDetail === 'function') renderDetail();
        if (typeof renderSidebar === 'function') renderSidebar();
      }
    }

    // ① 研报（initFetchResearch 内部已更新 RESEARCH_REPORTS 并局部重渲染研报卡）
    if (typeof initFetchResearch === 'function') {
      try { initFetchResearch(symbol, name, true); } catch (e) {}
    }
    settle();

    // ② 融资融券
    if (typeof fetchMarginForStock === 'function') {
      try {
        var pm = fetchMarginForStock(symbol, name);
        if (pm && typeof pm.then === 'function') pm.then(function () { rerenderCurrent(); settle(); }, function () { settle(); });
        else settle();
      } catch (e) { settle(); }
    } else settle();

    // ③ 新闻量
    if (typeof fetchNewsCountForStock === 'function') {
      try {
        var pn = fetchNewsCountForStock(symbol, name);
        if (pn && typeof pn.then === 'function') pn.then(function () { rerenderCurrent(); settle(); }, function () { settle(); });
        else settle();
      } catch (e) { settle(); }
    } else settle();

    // ④ 股东结构（fetchHoldersLive 实时回填 HOLDERS_LIVE，经 cb 同步）
    if (typeof fetchHoldersLive === 'function') {
      try { fetchHoldersLive(symbol, market, function () { rerenderCurrent(); settle(); }); } catch (e) { settle(); }
    } else settle();
  });
}

// 新闻量：http 模式下触发后端抓取，并把结果写回内存 NEWS_COUNT（无需刷新页面即可显示真实数据）。
function fetchNewsCountForStock(symbol, name) {
  if (typeof fetch !== 'function') return Promise.resolve();
  return fetch('/api/fetch_news_count', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ symbol: symbol, name: name || '' })
  }).then(function (r) { return r && r.ok ? r.json() : null; })
    .then(function (j) {
      if (typeof NEWS_COUNT !== 'undefined') {
        if (!NEWS_COUNT.bySymbol) NEWS_COUNT.bySymbol = {};
        NEWS_COUNT.bySymbol[symbol] = (j && j.ok) ? j.data : NEWS_COUNT.bySymbol[symbol];
      }
      return j;
    }).catch(function () { return null; });
}

// 融资融券：http 模式下触发后端抓取，并把结果写回内存 MARGIN_DATA（无需刷新页面即可显示真实数据）。
function fetchMarginForStock(symbol, name) {
  if (typeof fetch !== 'function') return Promise.resolve();
  return fetch('/api/fetch_margin', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ symbol: symbol, name: name || '' })
  }).then(function (r) { return r && r.ok ? r.json() : null; })
    .then(function (j) {
      if (typeof MARGIN_DATA !== 'undefined') {
        if (!MARGIN_DATA.bySymbol) MARGIN_DATA.bySymbol = {};
        MARGIN_DATA.bySymbol[symbol] = (j && j.ok) ? j.data : MARGIN_DATA.bySymbol[symbol];
      }
      return j;
    }).catch(function () { return null; });
}

function initNewsCountForStock(stock) {
  if (!stock || !stock.symbol) return;
  if (typeof NEWS_COUNT === 'undefined') return;
  if (!NEWS_COUNT.bySymbol) NEWS_COUNT.bySymbol = {};
  if (!NEWS_COUNT.bySymbol[stock.symbol]) {
    NEWS_COUNT.bySymbol[stock.symbol] = { initialized: true, empty: true, count30: 0, count90: 0, trend: 'flat', samples: [] };
    if (typeof location !== 'undefined' && location.protocol.indexOf('http') === 0) {
      try { fetchNewsCountForStock(stock.symbol, stock.name || ''); } catch (e) {}
    }
  }
}

function initQuarterlyForStock(stock) {
  if (!stock || !stock.symbol) return;
  if (typeof QUARTERLY_FINANCIALS === 'undefined') return;
  if (!QUARTERLY_FINANCIALS.bySymbol) QUARTERLY_FINANCIALS.bySymbol = {};
  if (!QUARTERLY_FINANCIALS.bySymbol[stock.symbol]) {
    // 空列表占位，待 update_all_data.py 统一补齐（财报不实时，需离线抓取）
    QUARTERLY_FINANCIALS.bySymbol[stock.symbol] = [];
  }
}

// 融资融券：把离线抓取的 MARGIN_DATA 同步到个股对象（best-effort，失败不阻塞）。
function initMarginForStock(stock) {
  if (!stock || !stock.symbol) return;
  if (typeof MARGIN_DATA === 'undefined') return;
  if (!MARGIN_DATA.bySymbol) MARGIN_DATA.bySymbol = {};
  // 以 bySymbol 中的 entry（可能为 null=已抓取但无数据）为准；缺失才在 http 模式下触发抓取
  stock.margin = MARGIN_DATA.bySymbol[stock.symbol];
  if (stock.margin === undefined && typeof fetchMarginForStock === 'function' &&
      typeof location !== 'undefined' && location.protocol.indexOf('http') === 0) {
    try { fetchMarginForStock(stock.symbol, stock.name || ''); } catch (e) {}
  }
}

// ============= ADD STOCK =============
function addStockByCode() {
  const codeInput = document.getElementById('addStockCode');
  let code = codeInput.value.trim();
  if (!code || code.length < 4) {
    alert('请输入股票代码：A股6位(如 600519/002594)，港股4-5位(如 1810/00700)');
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
    alert('无法识别股票代码格式。A股6位(如600519/002594)，港股4-5位(如1810/00700)');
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
      // 腾讯接口未提供可靠的每股分红/股息率列（列位置随版本变化），
      // 自定义股票暂不以猜测值填充股息率，待“获取完整历史数据”(data_server.py)回填准确值。
      const dps_ttm = 0;
      const dividend_yield_val = 0;
      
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
      { const rm = loadRemovedSet(); if (rm.delete(symbol)) saveRemovedSet(rm); }
      saveWatchlist();
      saveSettings();
      saveCustomStockData(newStock);
      recomputeAutoPrices();
      renderSidebar();
      renderStockList();
      codeInput.value = '';
      
      // Auto-fetch full historical data from backend
      autoFetchStockData(newStock, name, symbol);

      // 研报跟踪（新增）：为新股票建立研报位（best-effort，失败不阻塞加股流程）
      if (typeof initResearchTrackForStock === 'function') {
        try { initResearchTrackForStock(newStock); } catch (e) { /* 静默，不阻塞加股 */ }
      }

      // 新闻量 / 财报跟踪：为新股票建立空位（best-effort，失败不阻塞加股流程）
      if (typeof initNewsCountForStock === 'function') {
        try { initNewsCountForStock(newStock); } catch (e) {}
      }
      if (typeof initQuarterlyForStock === 'function') {
        try { initQuarterlyForStock(newStock); } catch (e) {}
      }
      if (typeof initMarginForStock === 'function') {
        try { initMarginForStock(newStock); } catch (e) {}
      }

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
  // 无论内置样本还是自选股，移除后跨重启保留（统一待遇）
  const rm = loadRemovedSet(); rm.add(symbol); saveRemovedSet(rm);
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
