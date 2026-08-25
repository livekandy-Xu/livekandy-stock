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
// 不论何种来源，均可移除且跨重启保留，直到再次手动添加。
function loadRemovedSet() {
  try {
    const raw = stateGet('stockinsight_removed');
    const arr = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(arr) ? arr : []);
  } catch (e) { return new Set(); }
}
function saveRemovedSet(set) {
  try { stateSet('stockinsight_removed', JSON.stringify(Array.from(set))); } catch (e) {}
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
  try { stateSet('stockinsight_settings', JSON.stringify(settings)); }
  catch(e) { /* 存储不可用时静默跳过，不影响渲染 */ }
}

function loadSettings() {
  const raw = stateGet('stockinsight_settings');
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
  try { stateSet('stockinsight_watchlist', JSON.stringify(list)); }
  catch(e) { /* 存储不可用时静默跳过，不影响渲染 */ }
}

function saveCustomStockData(s) {
  // 归一化读取：loadCustomStocksMap 循环解析，兼容历史上双重 stringify 留下的字符串，
  // 保证 data 一定是对象，杜绝写端把字符串再包一层（复利恶化的根因）。
  const data = loadCustomStocksMap();
  try {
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
    // 大键走内存层：避免 5MB 配额溢出把自定义股详情静默吞掉（详见 data.js hxSetBig）。
    if (typeof hxSetBig === 'function') hxSetBig('stockinsight_custom_stocks', JSON.stringify(data));
    else {
      // 仅当 hxSetBig 因加载顺序未定义时的回退；写失败显式告警，禁止静默吞。
      try { stateSet('stockinsight_custom_stocks', JSON.stringify(data)); }
      catch (e) {
        if (typeof console !== 'undefined' && console.warn) {
          console.warn('[StockInsight] saveCustomStockData 回退写入失败（hxSetBig 不可用）: ' + (e && e.name));
        }
      }
    }
  } catch(e) {}
}

// ============= CUSTOM STOCKS (LOCAL) =============
// 健壮读取 stockinsight_custom_stocks：
//  · 正常形态为 dict { symbol: {行情快照字段} }；
//  · 历史上曾被双重 JSON.stringify（parse 一层后仍是字符串），故循环解析直到拿到对象；
//  · 兼容早期 list 形态（[{symbol,...}]），统一归一成 dict。
// 解析失败一律返回空对象——宁可不显示，绝不臆造数据。
function loadCustomStocksMap() {
  let v = null;
  try { v = (typeof hxGetBig === 'function') ? hxGetBig('stockinsight_custom_stocks') : stateGet('stockinsight_custom_stocks'); } catch (e) { return {}; }
  let depth = 0;
  while (typeof v === 'string' && depth < 4) {
    try { v = JSON.parse(v); } catch (e) { return {}; }
    depth++;
  }
  if (!v || typeof v !== 'object') return {};
  if (Array.isArray(v)) {
    const map = {};
    v.forEach(it => { if (it && it.symbol) map[it.symbol] = it; });
    return map;
  }
  return v;
}

// 名称解析：自定义股快照本身不含 name，按「快照 → 离线抓取文件」顺序回落。
// 全部来自真实抓取结果；都查不到时如实显示代码本身，绝不编造公司名。
function resolveStockName(symbol, detail) {
  if (detail && detail.name) return detail.name;
  try {
    if (typeof LIVE_FINANCIALS !== 'undefined' && LIVE_FINANCIALS && LIVE_FINANCIALS.bySymbol) {
      const e = LIVE_FINANCIALS.bySymbol[symbol];
      if (e && e.name) return e.name;
    }
  } catch (e) { /* 数据文件缺失时忽略 */ }
  try {
    if (typeof MARGIN_DATA !== 'undefined' && MARGIN_DATA && MARGIN_DATA.bySymbol) {
      const e = MARGIN_DATA.bySymbol[symbol];
      if (e && e.name) return e.name;
    }
  } catch (e) { /* 数据文件缺失时忽略 */ }
  return symbol;
}

// 由 symbol 推导市场与币种（唯一按市场区分的两处：数据源与展示币种）。
function marketOfSymbol(symbol) {
  if (/\.HK$/i.test(symbol)) return 'hk';
  if (/\.SH$/i.test(symbol)) return 'sh';
  return 'sz';
}

// 把 stockinsight_custom_stocks 的一条快照映射成与内置股同构的个股对象。
function buildStockFromCustomDetail(symbol, d) {
  const detail = d || {};
  const market = marketOfSymbol(symbol);
  const price = detail.current_price || 0;
  return {
    id: 'custom_' + symbol,
    symbol: symbol,
    name: resolveStockName(symbol, detail),
    market: market,
    code: symbol.split('.')[0],
    currency: market === 'hk' ? 'HK$' : '¥',
    is_custom: true,
    current_price: price,
    prev_close: detail.prev_close || 0,
    pe_ttm: detail.pe_ttm || 0,
    pb: detail.pb || 0,
    eps_ttm: detail.eps_ttm || 0,
    total_market_cap_yi: detail.total_market_cap_yi || 0,
    total_shares_yi: detail.total_shares_yi || 0,
    dps_ttm: detail.dps_ttm || 0,
    dividend_yield: detail.dividend_yield || 0,
    buy_price: price * 0.85 || 0,
    buy_method: 'direct',
    sell_price: price * 1.3 || 0,
    sell_method: 'direct',
    buy_source: 'auto',
    sell_source: 'auto',
    dividends: detail.dividends || [],
    annual_dividends: detail.annual_dividends || {},
    price_history: detail.price_history || null,
    has_full_data: detail.has_full_data || false
  };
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
    // 股本/总市值：从持久化恢复，供 5 年 PE 推算（EPS）使用；此前缺失导致刷新后空图。
    if (typeof d.total_shares_yi === 'number' && d.total_shares_yi > 0) s.total_shares_yi = d.total_shares_yi;
    if (typeof d.total_market_cap_yi === 'number') s.total_market_cap_yi = d.total_market_cap_yi;
    // 派生 has_full_data：价格历史(>=120 根真实收盘价) + 年报财务存在 ⇒ 视为完整数据，
    // 不依赖被污染/为 null 的持久化标志（中创智领 601717 刷新后标志丢失的修复）。
    if (s.price_history && Array.isArray(s.price_history.closes) &&
        s.price_history.closes.length >= 120 && s.annual_financials) {
      s.has_full_data = true;
    }
    // 季度财报（FCF/营收/净利）：重建整体化只读层，使 hxFacts 驱动的近四季/FCF/财报体检
    // 在刷新/重开后仍可见（无需离线脚本事先生成）。与 injectHolisticFromFetch 对称。
    if (d.quarterly && d.quarterly.length) {
      s.quarterly = d.quarterly;
      if (typeof QUARTERLY_FINANCIALS !== 'undefined') {
        if (!QUARTERLY_FINANCIALS.bySymbol) QUARTERLY_FINANCIALS.bySymbol = {};
        QUARTERLY_FINANCIALS.bySymbol[s.symbol] = d.quarterly;
      }
      if (typeof hxInvalidate === 'function') hxInvalidate(s.symbol);
    }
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
    if (!s.industry && e.industry) s.industry = e.industry;
    // 年报按年 union 合并：localStorage 若只含部分年份（如旧污染服务器落盘的 3 年），
    // 用 live 文件补齐缺失年份，保证图表始终展示 5 年（除非股票上市不足 5 年）。
    // 只补「缺失年份」、不覆盖已存在年份，避免倒退用户已抓取的新数据。
    if (e.annual_financials) {
      if (!s.annual_financials || typeof s.annual_financials !== 'object') {
        s.annual_financials = JSON.parse(JSON.stringify(e.annual_financials));
      } else {
        for (const y in e.annual_financials) {
          if (!(y in s.annual_financials)) s.annual_financials[y] = e.annual_financials[y];
        }
      }
    }
  });
}

// 离线兜底：把 fetch_analyst_forecast.py 抓取的分析师一致预期净利润增速并入内存个股，
// 供 calcForwardPE 优先采用（gSource='分析师一致预期'）。全部股票一视同仁，港股/A股仅数据源不同。
function mergeAnalystForecasts() {
  if (typeof ANALYST_FORECASTS === 'undefined' || !ANALYST_FORECASTS || !ANALYST_FORECASTS.bySymbol) return;
  const by = ANALYST_FORECASTS.bySymbol;
  allStocks.forEach(s => {
    const e = by[s.symbol];
    if (!e) return;
    s.analyst_forecast = Object.assign({}, s.analyst_forecast, e);
  });
}

// ============= INIT =============
function init() {
  if (typeof REAL_STOCK_DATA === 'undefined') {
    document.getElementById('mainContent').innerHTML = '<div style="padding:40px;color:#999;">正在加载真实数据...如果持续显示此消息，请确保 real_data.js 文件存在。</div>';
    return;
  }
  
  // ============ 纯自选股列表（2026-08-24 用户拍板）============
  // 左侧列表 = 自选股列表，唯一数据源 = 服务端 stockinsight_watchlist（+ custom_stocks 兜底）。
  // 内置股 REAL_STOCK_DATA / EXTRA_STOCKS 不再无条件进列表，而是降级为「数据补全字典」：
  // 仅当某只自选股恰好是内置股时，才用内置股的完整历史数据补全它（K线/PE/历史等）。
  // 静态种子 USER_WATCHLIST / USER_WATCHLIST_RUNTIME 仅作「离线兜底」：
  // 仅当服务端未应用数据、且未确认空（= 服务端不可达）、且无任何自选时，才注入作离线基线。
  // 全部股票一视同仁：仅港股/A股数据源接口 + 展示币种有别，是否显示完全平等。
  const builtinMap = {};
  if (Array.isArray(REAL_STOCK_DATA)) {
    REAL_STOCK_DATA.forEach(s => { if (s && s.symbol) builtinMap[s.symbol] = s; });
  }
  if (typeof EXTRA_STOCKS !== 'undefined' && Array.isArray(EXTRA_STOCKS)) {
    EXTRA_STOCKS.forEach(s => { if (s && s.symbol && !builtinMap[s.symbol]) builtinMap[s.symbol] = s; });
  }

  const removed = loadRemovedSet();
  const serverApplied = (typeof window !== 'undefined' && window.__serverStateApplied === true);
  const serverConfirmedEmpty = (typeof window !== 'undefined' && window.__serverStateConfirmedEmpty === true);
  // 服务端 state 拉取进行中（bootstrap 首帧尚未返回）：此时服务端状态未知，禁止触发离线
  // 种子注入，否则新账号首次加载会被误判为「离线」而注入种子并固化到服务端（P0-1 时序回归）。
  const serverStatePending = (typeof window !== 'undefined' && window.__serverStatePending === true);

  // 1) 从自选股构建 allStocks（真相源 = 服务端 watchlist）
  allStocks = [];
  const wlRaw = stateGet('stockinsight_watchlist');
  if (wlRaw) {
    try {
      const wl = JSON.parse(wlRaw);
      if (Array.isArray(wl)) {
        wl.forEach(item => {
          if (!item || !item.symbol || removed.has(item.symbol)) return;
          if (allStocks.find(s => s.symbol === item.symbol)) return;
          if (builtinMap[item.symbol]) {
            // 命中内置股：用内置股完整数据补全（K线/PE/历史等），保留 is_custom 标记
            allStocks.push(Object.assign({}, builtinMap[item.symbol], { is_custom: !!item.is_custom }));
          } else if (item.is_custom) {
            // 自定义股：用 custom 快照补全（快照可能为空，行情由下方 loadPersistedQuotes 补全）
            const csData = loadCustomStocksMap();
            const d = csData[item.symbol] || {};
            const stk = buildStockFromCustomDetail(item.symbol, d);
            if (item.name) stk.name = item.name;
            if (item.market) stk.market = item.market;
            allStocks.push(stk);
          } else {
            // 非内置、非自定义的元信息条目：构建基础对象（名称/市场/币种）
            const stk = buildStockFromCustomDetail(item.symbol, {});
            if (item.name) stk.name = item.name;
            if (item.market) { stk.market = item.market; stk.currency = item.market === 'hk' ? 'HK$' : '¥'; }
            allStocks.push(stk);
          }
        });
      }
    } catch (e) {}
  }

  // 2) custom_stocks 兜底：watchlist 未覆盖的自定义股（防止 watchlist 被旧快照覆盖时"数据没了"）
  const customMap = loadCustomStocksMap();
  Object.keys(customMap).forEach(sym => {
    if (!/^\d{4,6}\.(SH|SZ|HK|BJ)$/i.test(sym)) return;      // 非法键跳过，不污染列表
    if (removed.has(sym)) return;                            // 用户主动移除的保持移除
    if (allStocks.find(s => s.symbol === sym)) return;       // 已被 watchlist/内置股覆盖，不重复
    allStocks.push(buildStockFromCustomDetail(sym, customMap[sym]));
  });

  // 3) 离线兜底：服务端未应用、且未确认空、且请求已结束（= 服务端确实不可达）、且无任何自选 → 注入种子
  if (!serverApplied && !serverConfirmedEmpty && !serverStatePending && allStocks.length === 0) {
    const seedLists = [];
    if (typeof USER_WATCHLIST !== 'undefined' && Array.isArray(USER_WATCHLIST)) seedLists.push(USER_WATCHLIST);
    if (typeof USER_WATCHLIST_RUNTIME !== 'undefined' && Array.isArray(USER_WATCHLIST_RUNTIME)) seedLists.push(USER_WATCHLIST_RUNTIME);
    seedLists.forEach(list => {
      list.forEach(e => {
        if (!e || !e.symbol || removed.has(e.symbol)) return;
        if (allStocks.find(s => s.symbol === e.symbol)) return;
        if (builtinMap[e.symbol]) {
          allStocks.push(Object.assign({}, builtinMap[e.symbol]));
        } else {
          const stk = buildStockFromCustomDetail(e.symbol, {});
          if (e.name) stk.name = e.name;
          if (e.market) { stk.market = e.market; stk.currency = e.market === 'hk' ? 'HK$' : '¥'; }
          allStocks.push(stk);
        }
      });
    });
  }

  // Ensure each stock has a 'code' field (derived from symbol if missing)
  allStocks.forEach(s => {
    if (!s.code) s.code = s.symbol.split('.')[0];
  });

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

  // 合并已持久化的完整数据（K线/分红/财报/六关），使刷新结果跨会话存活
  mergeFullData();

  // 合并离线兜底完整数据（六关 / 年报 / 行业，来自 js/live_financials.js，覆盖全部股票），
  // 必须在 mergeFullData()【之后】注入：按年补齐 localStorage 缺失的年份，
  // 保证图表始终展示 5 年（修复旧逻辑先注入 live 再被 localStorage 陈旧 3 年覆盖、导致价格vs营收只显 3 年）。
  mergeLiveFinancials();
  mergeAnalystForecasts();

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
