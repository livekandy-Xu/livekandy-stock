// ============= STATE STORE（内存态替代层，完全弃用 localStorage，2026-08-23） =============
// 前端运行时存储统一走内存态 stateStore；所有持久化经 stateSet 防抖同步服务端 MySQL，
// localStorage 不再作为任何缓存/落盘层（用户决策：完全弃用 + 可接受空首屏）。
// 服务端（按 uid 隔离的 user_state）为跨会话唯一真相源；断网/刷新首屏为空，联网后从服务端恢复。
var _stateStore = {};          // key -> 字符串（与 localStorage 同构，调用方按字符串存取）
var _stateStoreSetCount = 0;

function stateGet(k) {
  if (!Object.prototype.hasOwnProperty.call(_stateStore, k)) return null;
  return _stateStore[k];
}
function stateSet(k, v) {
  _stateStore[k] = (v == null ? '' : String(v));
  _stateStoreSetCount++;
  // 任何一次应用键写入都防抖推服务端（替代原 setupServerSync 对 localStorage.setItem 的劫持）。
  // 服务端下发期间(_applyingServerState) / boot 暂停期间(_bootstrapSyncPaused) 除外，避免回写覆盖。
  if (_isAppKey(k) && !_applyingServerState && !_bootstrapSyncPaused) scheduleServerPush();
}
function stateRemove(k) { delete _stateStore[k]; }
function stateLength() { return Object.keys(_stateStore).length; }
function stateKey(i) { var keys = Object.keys(_stateStore); return (i >= 0 && i < keys.length) ? keys[i] : null; }
function stateClearApp() { Object.keys(_stateStore).forEach(function (k) { if (_isAppKey(k)) delete _stateStore[k]; }); }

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
    const raw = stateGet(SCHEMA_KEY);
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
  try { stateSet(SCHEMA_KEY, String(STOCKINSIGHT_SCHEMA_VERSION)); } catch (e) {}
}

// 统一行情持久化：所有股票刷新后的实时价都写入 stockinsight_quotes
function persistStockQuote(s) {
  try {
    const raw = stateGet('stockinsight_quotes') || '{}';
    const map = JSON.parse(raw);
    map[s.symbol] = {
      current_price: s.current_price, prev_close: s.prev_close,
      pe_ttm: s.pe_ttm, pb: s.pb,
      total_market_cap_yi: s.total_market_cap_yi, total_shares_yi: s.total_shares_yi,
      eps_ttm: s.eps_ttm,
      lastRefreshed: Date.now()
    };
    stateSet('stockinsight_quotes', JSON.stringify(map));
  } catch(e) {}
}

function loadPersistedQuotes() {
  try { return JSON.parse(stateGet('stockinsight_quotes') || '{}'); }
  catch(e) { return {}; }
}

// 全量急存：把所有股票当前行情写入 stockinsight_quotes。
// 与 persistStockQuote(单只) 互补——用于页面隐藏/卸载时兜底保存最新内存状态，
// 覆盖"刷新成功但单只 persist 被跳过"或"非刷新途径改价"的场景。
// 注意：仅当价格与已存值一致时保留原 lastRefreshed，避免把未真正刷新的股票误标为"刚刚刷新"。
function persistAllQuotes() {
  if (typeof allStocks === 'undefined' || !Array.isArray(allStocks)) return;
  try {
    const raw = stateGet('stockinsight_quotes') || '{}';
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
    stateSet('stockinsight_quotes', JSON.stringify(map));
  } catch(e) {}
}

// 内存态替代层下，运行时存储恒可用（数据持久化到服务端 MySQL，不再依赖浏览器 localStorage）。
// 保留函数签名与调用点（init() 的可用性提示逻辑），始终返回 true：前端不再因 file:// / 隐私模式丢失数据，
// 而是依赖服务端；断网时首屏为空、联网后从服务端恢复（用户决策：完全弃用 localStorage）。
function isStorageOK() {
  return true;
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
    settings: JSON.parse(stateGet('stockinsight_settings') || '{}'),
    customStocks: loadCustomStocksMap(),   // 归一化读取（兼容双重 stringify），导出对象而非残留字符串
    watchlist: JSON.parse(stateGet('stockinsight_watchlist') || '[]'),
    notes: JSON.parse(stateGet('stockinsight_notes') || '[]')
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
  // 判型写入（与 watchlist/notes 同口径）：字符串原样 stateSet，对象/数组才 stringify，
  // 避免把已是编码字符串的字段再包一层造成双重编码损坏。
  if (data.quotes) {
    stateSet('stockinsight_quotes',
      (typeof data.quotes === 'string') ? data.quotes : JSON.stringify(data.quotes));
  }
  if (data.settings) {
    stateSet('stockinsight_settings',
      (typeof data.settings === 'string') ? data.settings : JSON.stringify(data.settings));
  }
  if (data.customStocks) {
    // 归一化：导入的 customStocks 可能是对象，或历史上双重 stringify 遗留的多层字符串。
    // 循环解析直到拿到对象（与 loadCustomStocksMap 同口径），避免 JSON.stringify 把字符串再包一层。
    let cs = data.customStocks;
    let depth = 0;
    while (typeof cs === 'string' && depth < 4) {
      try { cs = JSON.parse(cs); } catch (e) { cs = {}; break; }
      depth++;
    }
    if (cs && typeof cs === 'object' && !Array.isArray(cs)) hxSetBig('stockinsight_custom_stocks', JSON.stringify(cs));
  }
  // 判型写入：data.watchlist 可能已是编码字符串（从 DB/服务端读回的既有形态），
  // 此时原样 stateSet；仅当它是数组/对象时才 JSON.stringify。
  // 历史 bug：无条件 JSON.stringify 会把字符串再包一层（"[{...}]" → "\"[{...}]\""），
  // 造成双重编码，下次读取须循环 parse 才能还原，且易静默损坏（kandy/yangtao 曾中招）。
  if (data.watchlist) {
    stateSet('stockinsight_watchlist',
      (typeof data.watchlist === 'string') ? data.watchlist : JSON.stringify(data.watchlist));
  }
  if (data.notes) {
    stateSet('stockinsight_notes',
      (typeof data.notes === 'string') ? data.notes : JSON.stringify(data.notes));
  }
  if (typeof data.schemaVersion === 'number') stateSet(SCHEMA_KEY, String(data.schemaVersion));
  return true;
}

// ============= 服务端磁盘持久化（彻底解决 file:// 重启丢数据） =============
// 思路：浏览器 localStorage 在 file:// 双击打开时，重启后会被清空（行情/买卖价/笔记全丢）。
// 这里把"本项目相关的所有持久化键"实时同步到 data_server 的磁盘文件 user_data.json。
// 只要后端在运行，数据就活在服务器本地文件里，跨浏览器重启、跨 file:// 与 localhost 都保留。
// 拦截 localStorage.setItem：任何一次持久化写入都会防抖推送到后端（彻底，无需逐个函数改）。
var _serverSyncTimer = null;
var _serverSyncWrapped = false;

// 应用服务端状态标记：applyAllState 批量回写时置位，避免把"服务端下发"误计为"本地未保存改动"。
var _applyingServerState = false;

// 引导阶段锁：bootstrap() 的 1.5s 超时兜底会用旧 localStorage 先渲染，
// 若此时 setupServerSync 已启用，init() 里的 saveWatchlist/persistAllQuotes 等写入
// 会把旧快照推回 server，覆盖磁盘上已有的较新数据。用此标志在第一次 boot 完成前
// 暂停向服务端推送，等 pullUserStateFromServer 成功 apply 后再恢复。
var _bootstrapSyncPaused = false;

// 仅收集本项目键，避免把其它 file:// 页面的 localStorage 也备份进来。
function _isAppKey(k) {
  return typeof k === 'string' && (k.indexOf('stockinsight_') === 0 || k.indexOf('macro_') === 0);
}

// ============= 大键内存层（完全弃用 localStorage 后为纯内存态，P0） =============
// 两个累积型大键 full_data(~4.3MB) / custom_stocks(~3.2MB) 在旧的 localStorage 5MB 配额下
// 曾写满抛 QuotaExceededError 被静默吞掉（首页出现 9 只「需补充」）。
// 现统一以内存层(_bigStore)为运行时权威源，数据持久化到服务端 MySQL(data_server)，
// 刷新后从服务端恢复；本地完全不再走 localStorage。
var _BIG_KEYS = ['stockinsight_full_data', 'stockinsight_custom_stocks'];
var _bigStore = {};              // key -> JSON 字符串（与 localStorage 同构，避免调用方改类型）
var _quotaDegraded = {};         // 保留字段（现为恒 false 占位，供调试可见）

function _isBigKey(k) { return _BIG_KEYS.indexOf(k) >= 0; }

// 大键读取：内存层优先；内存未填充时返回 null（不再回退 localStorage）。
// bootstrap 阶段由 pullUserStateFromServer → applyAllState 把服务端全量大键填充进 _bigStore。
function hxGetBig(k) {
  if (Object.prototype.hasOwnProperty.call(_bigStore, k)) return _bigStore[k];
  return null;
}

// 大键写入：仅写内存层；持久化由 collectAllState → pushUserStateToServer 经服务端完成，
// 不再触碰 localStorage（彻底移除 5MB 配额风险与静默吞 bug）。
function hxSetBig(k, str) {
  _bigStore[k] = str;
  _quotaDegraded[k] = false;
}

// 调试/测试可见：window.hxGetBig / hxSetBig / __hxQuotaDegraded
if (typeof window !== 'undefined') {
  window.hxGetBig = hxGetBig;
  window.hxSetBig = hxSetBig;
  window.__hxQuotaDegraded = _quotaDegraded;
}

function collectAllState() {
  var state = {};
  // 遍历内存态 stateStore 收集所有应用键（替代原 localStorage 遍历）。
  // 内存态在 applyAllState / saveFullData / saveCustomStockData / stateSet 时已被写入完整值。
  for (var i = 0; i < stateLength(); i++) {
    var k = stateKey(i);
    if (k == null) continue;
    if (_isAppKey(k)) {
      try {
        var _val = stateGet(k);
        // 标签键防回写清空：若内存态是空 {}（字符串或对象），说明是坏值清洗/旧 session 残留，
        // 不推送此空值，保护服务端已有的真实标签（避免 collectAllState 全量 push 把 65 只清空）。
        if (k === STOCK_TAG_KEY) {
          var _t = _val;
          if (typeof _t === 'string') { try { _t = JSON.parse(_t); } catch (e) { _t = null; } }
          if (_t && typeof _t === 'object' && !Array.isArray(_t) && Object.keys(_t).length === 0) continue;
          if (_t === null || (typeof _val === 'string' && _val.trim() === '')) continue;
        }
        state[k] = _val;
      } catch (e) {}
    }
  }
  // 大键以内存层(_bigStore)为准：原 localStorage 配额溢出只存残缺旧值，
  // 若直接用会把 55 只残缺快照回推服务端。内存层持有完整值，优先采用。
  for (var bi = 0; bi < _BIG_KEYS.length; bi++) {
    var bk = _BIG_KEYS[bi];
    if (Object.prototype.hasOwnProperty.call(_bigStore, bk)) {
      state[bk] = _bigStore[bk];
    }
  }
  return state;
}

// 把 stockinsight_full_data 的任意历史形态归一成「真正的 symbol -> 数据 字典」。
// 可接受：已是对象；单重编码 JSON 字符串（正常形态）；历史上意外产生的
// 双重/多重 JSON 编码字符串（字符串里再包一层 JSON 文本）。
// 归一失败返回 null（调用方据此选择「不写盘」而不是写入损坏数据）。
function _coerceFullDataDict(value) {
  var v = value;
  if (typeof v === 'string') {
    var guard = 0;
    while (typeof v === 'string' && guard < 6) {
      try { v = JSON.parse(v); } catch (e) { return null; }
      guard++;
    }
  }
  if (v && typeof v === 'object' && !Array.isArray(v)) return v;
  return null;
}

function applyAllState(state) {
  if (!state || typeof state !== 'object') return false;
  _applyingServerState = true;   // 标记：本批写入来自服务端下发，不计入"本地未保存改动"水印
  try {
    for (var k in state) {
      if (!Object.prototype.hasOwnProperty.call(state, k)) continue;
      if (!_isAppKey(k)) continue;
      if (k === 'stockinsight_full_data') {
        // 只对这一个键做编码归一：落盘/落 localStorage 统一为「单重编码 JSON 字符串」。
        // 其它键保持原样写入，切勿 JSON.stringify，否则会破坏普通字符串键。
        var dict = _coerceFullDataDict(state[k]);
        if (dict) {
          // 大键走内存层(hxSetBig)：即便 localStorage 5MB 配额溢出被静默吞过，
          // 内存层仍持完整数据，后续 read/collect 都从内存取，杜绝「9 只需补充」。
          hxSetBig(k, JSON.stringify(dict));
        }
        // 归一失败（损坏/无法解析）则跳过不写，避免覆盖掉本地已有的可用数据。
      } else if (_isBigKey(k)) {
        // stockinsight_custom_stocks：保持原样字符串写入（不要 stringify），走内存层。
        hxSetBig(k, state[k]);
      } else {
        // 小键：值是对象/数组（服务端下发时已解码）→ 必须 JSON.stringify 再存，
        // 否则 localStorage.setItem 对对象默认调 String() 会变成 "[object Object]"（致命损坏，
        // 正是此前 8 个键在 DB 内沦为 [object Object] 废值的根因）；值是字符串 → 原样存。
        var v = state[k];
        // 标签键坏值清洗：历史上 stockinsight_stock_tags 在 DB 内曾被存成字符串
        // "[object Object]"（对象被 toString 的损坏残留）。若服务端下发的是字符串且
        // 解析后不是对象/数组（即坏值），落地内存态时强制改为干净 "{}"，从根源阻止
        // 坏值进入内存态后被 collectAllState 回写覆盖有效数据（详见工作记忆 2026-08-24）。
        if (k === STOCK_TAG_KEY && typeof v === 'string') {
          try {
            var _t = JSON.parse(v);
            if (typeof _t !== 'object' || _t === null) v = '{}';
          } catch (e) { v = '{}'; }
        }
        var vStr = (v != null && typeof v !== 'string') ? JSON.stringify(v) : (v == null ? '' : v);
        try {
          stateSet(k, vStr);
        } catch (e) {
          if (typeof console !== 'undefined' && console.warn) {
            console.warn('[StockInsight] applyAllState 写入 ' + k + ' 失败（内存态异常）: ' + (e && e.name));
          }
        }
      }
    }
    return true;
  } catch (e) { return false; }
  finally { _applyingServerState = false; }
}

// 本地未保存改动水印判定（已弃用，2026-08-23）：完全弃用 localStorage 后，
// 服务端(user_state，按 uid 隔离)为跨会话唯一真相源，本地不再有任何持久化落盘，
// 故 boot 拉取服务端状态时恒采用服务端（返回 false）。保留函数签名兼容既有调用点。
function shouldKeepLocalState(serverSavedAt) {
  return false;
}

// 推进"本地未保存改动"水印（已弃用，2026-08-23）：本地不再落盘，无操作。
function bumpLocalWatermark() {
  window.__localSavedAtWatermark = Date.now();
}

function pauseBootstrapSync(v) {
  _bootstrapSyncPaused = !!v;
}

function pushUserStateToServer() {
  if (_bootstrapSyncPaused) return;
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
  if (_bootstrapSyncPaused) return;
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
      if (j && j.ok && j.data && j.data.state && Object.keys(j.data.state).length) {
        // 采用服务端状态决策：服务端（user_state，按 uid 隔离）是跨会话权威源。
        // 历史事故：本地 localStorage 受 5MB 配额限制，stockinsight_full_data(~4.3MB) 写满后
        // 抛 QuotaExceededError 被空 catch 静默吞掉，仅保留残缺快照；该残缺快照又被回推服务端，
        // 导致首页大量股票显示「需补充」（有些有数据、有些数据丢失）。
        // 对策：服务端全量数据符号数 >= 本地时，一律采用服务端（更完整、更权威）；
        // 仅当本地符号数严格更多（本地新增了服务端尚缺的股）且本地水印确实更新时，才保留本地。
        var localFullMap = (typeof loadFullDataMap === 'function') ? loadFullDataMap() : {};
        var localFullCount = localFullMap ? Object.keys(localFullMap).length : 0;
        var serverFullMap = {};
        try {
          var _sf = j.data.state['stockinsight_full_data'];
          if (typeof _sf === 'string') serverFullMap = JSON.parse(_sf || '{}');
          else if (_sf && typeof _sf === 'object') serverFullMap = _sf;
        } catch (e) {}
        var serverFullCount = serverFullMap ? Object.keys(serverFullMap).length : 0;
        var adoptServer = serverFullCount >= localFullCount;
        if (!adoptServer) adoptServer = !shouldKeepLocalState(Number(j.data.savedAt) || 0);
        if (adoptServer) {
          applyAllState(j.data.state);
          // 标记服务端状态已成功应用：供 state.js init() 判断「是否跳过静态自选种子注入」。
          // 已登录且服务端有数据时，自选严格以服务端数据库为准（账号隔离原则）；
          // 仅当服务端未应用（离线/超时兜底/新用户空 state）才回落到静态种子作离线基线。
          window.__serverStateApplied = true;
          // 采用服务端后把内存水印对齐到服务端落盘时间（仅用于兼容既有引用，不再落 localStorage）。
          try {
            var _sat = Number(j.data.savedAt) || 0;
            if (_sat) window.__localSavedAtWatermark = _sat;
          } catch (e) {}
        }
      } else if (j && j.ok) {
        // 账号隔离原则（2026-08-24 固化）：新用户（服务端返回空 state）或 state 缺失 →
        // 保持空，不做任何种子注入、不回写服务端。左栏为空即空，符合「新用户默认无自选」。
        // 历史方案曾在此注入 window.USER_WATCHLIST（67 只 git 跟踪种子），导致新用户凭空
        // 多出公共自选且污染服务端，已废弃。
        // 标记「服务端确认空」：区别于「服务端不可达」（离线），供 state.js init() 判断
        // 是否注入离线种子——新用户（服务端可达但空）不注入种子，仅真正离线时才注入。
        try { window.__serverStateConfirmedEmpty = true; } catch (e) {}
      }
    })
    .catch(function(){})
    .then(done, done);
}

// K线预加载：localStorage 不再存 price_history（配额溢出修剪），刷新后 s.price_history 为 null。
// 在 bootstrap 阶段从 MySQL 批量预加载所有自选股的 K 线到内存，使 renderDetail 时直接可用。
function preloadKlineFromServer() {
  if (typeof fetch !== 'function' || typeof allStocks === 'undefined') return;
  var need = allStocks.filter(function(s) {
    return s.symbol && (!s.price_history || !s.price_history.closes || s.price_history.closes.length < 100);
  });
  if (!need.length) return;
  // P1 批量：一次请求拉取全部缺 K 线的股票（symbols=a,b,c），后端合并成单次 IN 查询，
  // 替代原来「每批 8 只并发、最多 16 次建连 + 16 次查库」的热路径。
  var symbols = need.map(function(s) { return s.symbol; });
  fetch('/api/kline?symbols=' + encodeURIComponent(symbols.join(',')))
    .then(function(r) { return r && r.ok ? r.json() : null; })
    .then(function(d) {
      if (d && d.ok && d.klines) {
        need.forEach(function(s) {
          var ph = d.klines[s.symbol];
          if (ph && ph.closes && ph.closes.length > 100) {
            s.price_history = ph;
          }
        });
      }
      // 全部加载完后，如果当前在详情页则重渲染
      if (typeof currentStockId !== 'undefined' && currentStockId && typeof renderDetail === 'function') {
        renderDetail();
      } else if (typeof renderStockList === 'function') {
        renderStockList();
      }
    }).catch(function(){});
}

function scheduleServerPush() {
  if (_bootstrapSyncPaused) return;
  if (typeof fetch !== 'function') return;
  if (_serverSyncTimer) return;
  _serverSyncTimer = setTimeout(function() {
    _serverSyncTimer = null;
    pushUserStateToServer();
  }, 400);
}

// 服务端同步装配：所有持久化写入（stateSet）已内置防抖推服务端（scheduleServerPush），
// 此处仅负责页面卸载/隐藏时的兜底 flush 一次，以及初始化内存水印标记。
// 注：上下文笔记系统（js/notes.js）等所有业务文件均经 stateSet 写入，统一推送到
// /api/save_user_data（落 MySQL user_state，按 uid 隔离），无需逐个后端改动。
function setupServerSync() {
  if (typeof fetch !== 'function' || _serverSyncWrapped) return;
  _serverSyncWrapped = true;
  // 内存水印（兼容既有引用；本地不再落盘，仅作占位）。
  try { window.__localSavedAtWatermark = 0; } catch (e) {}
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
//
// 自愈机制：dividends 数组存在时，前端按「近 365 天分红求和」（与后端 calc_ttm_dividends 同口径）
// 重算 dps_ttm——不信任缓存 dps_ttm（可能来自旧 fetch 的不同口径，如「年初至今累计」而非 TTM，
// 或被 saveFullData 的 `s.dps_ttm || 0` 把 undefined 落成 0）。每次 sync 都自愈，保证口径一致。
function calcTtmDps(dividends) {
  if (!dividends || !dividends.length) return 0;
  var cutoff = Date.now() - 365 * 24 * 3600 * 1000;
  var sum = 0;
  for (var i = 0; i < dividends.length; i++) {
    var d = dividends[i];
    if (!d || !d.date || d.dps == null) continue;
    var t = new Date(d.date).getTime();
    if (!isNaN(t) && t > cutoff) sum += Number(d.dps) || 0;
  }
  return Math.round(sum * 10000) / 10000;
}

function syncDividendYield(s) {
  // 自愈：dividends 数组存在时重算 dps_ttm，根治缓存 dps_ttm 陈旧/口径不一致
  if (s && Array.isArray(s.dividends) && s.dividends.length) {
    var recomputed = calcTtmDps(s.dividends);
    if (recomputed > 0) s.dps_ttm = recomputed;
  }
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
  if (typeof renderDataMetaBadge === 'function') renderDataMetaBadge();
  if (typeof renderFullDataAgeBadge === 'function') renderFullDataAgeBadge();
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
      // 用刚合并的 dps_ttm + current_price 重算股息率，确保与「PE TTM / 总市值」一样严格对齐当前现价。
      // 后端 /api/fetch 返回的 data.dividend_yield 是 fetch 时的快照分母，可能与腾讯实时价不一致，
      // 直接采用会让顶部股息率锁死在旧分母（如分众传媒：旧价 3.41→11.45% vs 现价 4.98→7.83%）。
      syncDividendYield(s);
      s.dividends = data.dividends || [];
      s.annual_dividends = data.annual_dividends || {};
      s.price_history = data.price_history || null;
      // 情绪面新闻：后端实时抓取（东方财富），前端面板据此渲染新闻情绪维度
      s.news = data.news || [];
      // 财报（年度营收/净利）与六关指标：后端若抓到则写入，前端面板即可展示基本面
      if (data.annual_financials) s.annual_financials = data.annual_financials;
      if (data.sixgate) s.sixgate = data.sixgate;
      // 季度财报（FCF/营收/净利）：写入 per-stock 字段 + 注入整体化只读层，
      // 使 hxFacts 驱动的深度模块（近四季/FCF/财报体检/同业对比）刷新后立即可见。
      if (data.quarterly && data.quarterly.length) s.quarterly = data.quarterly;
      injectHolisticFromFetch(s, data);
      s.has_full_data = true;
      s.lastFullDataFetched = Date.now();
      // 审计 D.4：消费后端 data_coverage 缺失报告，前端渲染「未获取」横幅
      s.data_coverage = data.data_coverage || null;
      if (data.data_coverage) renderDataCoverageBanner(data.data_coverage);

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

// ============= 完整数据·缺失报告横幅（审计 D.4）=============
// 消费后端 data_coverage（23 模块覆盖清单 + 缺失报告），在「获取/更新完整数据」
// 完成后渲染「以下模块本次未获取」横幅，闭合审计 D.4「前端须呈现缺失提醒」。
// 加法原则：仅新增独立函数，不改动任何现有渲染/数据逻辑。
function renderDataCoverageBanner(coverage) {
  if (!coverage || !coverage.modules) return;
  var gaps = (coverage.modules || []).filter(function (m) { return m.status === 'gap'; });
  var el = document.getElementById('dataCoverageBanner');
  if (!el) {
    el = document.createElement('div');
    el.id = 'dataCoverageBanner';
    el.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:99999;padding:10px 16px;font-size:13px;line-height:1.6;box-shadow:0 2px 10px rgba(0,0,0,.18);font-family:system-ui,sans-serif';
    document.body.appendChild(el);
  }
  var total = coverage.total, covered = coverage.covered, gapN = gaps.length;
  var closeHtml = '<span style="cursor:pointer;text-decoration:underline;margin-left:10px" onclick="var e=document.getElementById(\'dataCoverageBanner\');if(e)e.remove()">关闭</span>';
  if (gapN === 0) {
    el.style.background = '#e8f5e9';
    el.style.color = '#1b5e20';
    el.innerHTML = '✅ 完整数据更新：已覆盖全部 ' + total + ' 个功能模块，本次无缺失。' + closeHtml;
  } else {
    var labels = gaps.map(function (g) { return g.label + (g.note ? '（' + g.note + '）' : ''); });
    el.style.background = '#fff4e5';
    el.style.color = '#7a3b00';
    el.innerHTML = '⚠️ 完整数据更新：覆盖 ' + covered + '/' + total + ' 模块，以下 ' + gapN + ' 项本次未获取（诚实 GAP，未编造）：<br>' + labels.join('；') + closeHtml;
  }
}

// ============= FULL DATA PERSISTENCE =============
// 完整数据（K线/分红/财报/六关）持久化：所有股票统一落盘到
// stockinsight_full_data 键，使「获取/更新完整数据」结果跨会话存活
// （saveCustomStockData 仅作自定义股冗余备份；所有股票的完整数据均以 stockinsight_full_data 为准）。

// 把「更新完整数据」返回的季度财报（FCF/营收/净利）注入整体化只读层，
// 使 hxFacts 驱动的深度模块（近四季 / FCF / 财报体检 / 同业对比等）在刷新后立即可见。
// 根因：此前 fetch 只写 per-stock 字段，从不重塑进 QUARTERLY_FINANCIALS 全局，也不失效 hxFacts 缓存。
function injectHolisticFromFetch(s, data) {
  if (!data) return;
  var sym = (s && s.symbol) || data.symbol;
  if (!sym) return;
  var rows = data.quarterly;
  if (Array.isArray(rows) && rows.length) {
    if (typeof QUARTERLY_FINANCIALS !== 'undefined' && QUARTERLY_FINANCIALS.bySymbol) {
      var existing = QUARTERLY_FINANCIALS.bySymbol[sym];
      // 合并保护：fetch 返回可能只含营收/净利而缺现金流字段。若既有数据同报告期已补全
      // FCF（opCF/capex/投资/筹资），则继承，避免"更新完整数据"把已补全的自由现金流冲没
      // （"FCF 老在掉"的运行时诱因之一）。缺失时绝不编造，仅继承既有真实值。
      if (Array.isArray(existing) && existing.length) {
        var byPeriod = {};
        existing.forEach(function (e) { if (e && e.period) byPeriod[e.period] = e; });
        var cfFields = ['net_cash_flow_operate_yi', 'net_cash_flow_invest_yi',
                        'net_cash_flow_finance_yi', 'capex_yi', 'free_cash_flow_yi'];
        rows.forEach(function (r) {
          var ex = byPeriod[r.period];
          if (!ex) return;
          cfFields.forEach(function (f) {
            if ((r[f] === null || r[f] === undefined) && ex[f] != null) r[f] = ex[f];
          });
        });
      }
      if (!QUARTERLY_FINANCIALS.bySymbol) QUARTERLY_FINANCIALS.bySymbol = {};
      QUARTERLY_FINANCIALS.bySymbol[sym] = rows;
    }
    if (s) s.quarterly = rows;
  }
  // 失效 hxFacts 缓存，强制下次读取新数据
  if (typeof hxInvalidate === 'function') hxInvalidate(sym);
}

function saveFullData(s) {
  if (!s || !s.symbol) return;
  try {
    const map = loadFullDataMap();
    // 修剪大字段以避免 localStorage 5MB 配额溢出（曾 3.97MB → QuotaExceededError）：
    // - price_history（每日收盘 × 5 年 × 67 股 ≈ 1.6MB）：服务端 data_server.py 已持久化
    // - quarterly（单股 593KB × 67 = 39MB！）：已在 js/quarterly_financials.js 静态文件中（loader.js 加载）
    // - news（实时新闻数组）：时效短，每次「更新完整数据」重新抓取
    // localStorage 仅缓存轻量字段（financials/dividends/sixgate 摘要）供首屏快速渲染。
    map[s.symbol] = {
      price_history: null,
      dividends: s.dividends || [],
      annual_dividends: s.annual_dividends || {},
      annual_financials: s.annual_financials || null,
      sixgate: s.sixgate || null,
      quarterly: null, // 不存：js/quarterly_financials.js 已有（投资要素卡直接读 QUARTERLY_FINANCIALS）
      dps_ttm: s.dps_ttm || 0,
      dividend_yield: s.dividend_yield || 0,
      news: [],
      opinion: s.opinion || null,
      total_shares_yi: (typeof s.total_shares_yi === 'number') ? s.total_shares_yi : 0,
      total_market_cap_yi: (typeof s.total_market_cap_yi === 'number') ? s.total_market_cap_yi : 0,
      has_full_data: s.has_full_data || false,
      lastFullDataFetched: s.lastFullDataFetched || Date.now()
    };
    hxSetBig('stockinsight_full_data', JSON.stringify(map));
  } catch(e) {}
}

function loadFullDataMap() {
  try {
    var v = hxGetBig('stockinsight_full_data');
    if (!v) return {};
    // 防御历史双重/多重 JSON 编码：一路解析到拿出真正的字典为止。
    var map = _coerceFullDataDict(v) || {};
    // 修剪大字段（兼容旧版膨胀数据）：price_history/quarterly/news 不再存 localStorage，
    // 读时即清，确保首次 saveFullData 写回时不会因旧数据膨胀导致 QuotaExceededError。
    Object.keys(map).forEach(function (sym) {
      if (map[sym]) { map[sym].price_history = null; map[sym].quarterly = null; map[sym].news = []; }
    });
    return map;
  } catch (e) { return {}; }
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
  var aggCoverages = [];  // 审计 D.4：收集每只个股的 data_coverage 用于缺失汇总
  function setProg(i){ if (progEl) progEl.textContent = '正在更新完整数据 ' + i + ' / ' + total; }
  function maybeFinish(){ if (cursor >= total && active === 0) finish(); }
  function finish(){
    const ov = document.getElementById('refreshOverlay'); if (ov) ov.remove();
    recomputeAutoPrices(); saveSettings();
    if (typeof persistAllQuotes === 'function') persistAllQuotes();
    // 记录「全量数据更新」真实完成时间（被 stateSet 防抖同步到服务端，刷新后保留）
    try { stateSet('stockinsight_full_refreshed', String(Date.now())); } catch (e) {}
    if (typeof renderDataMetaBadge === 'function') renderDataMetaBadge();
    if (typeof renderFullDataAgeBadge === 'function') renderFullDataAgeBadge();
    renderSidebar();
    if (currentStockId) renderDetail(); else renderStockList();
    refreshStaticSources(function(staticNote){
      alert('已更新 ' + okCount + ' / ' + total + ' 只个股完整数据' +
        (failCount ? '；失败 ' + failCount + ' 只（可能被限流，可稍后重试）' : '') +
        '（K线 / 分红 / 财报 / 研报 / 融资融券 / 股东结构 / 新闻量）。' + (staticNote || ''));
    });
    // 审计 D.4：批量更新后汇总各股缺失模块，渲染一次缺失横幅
    try {
      var gapUnion = {};
      aggCoverages.forEach(function (cov) {
        if (!cov || !cov.modules) return;
        cov.modules.forEach(function (m) { if (m.status === 'gap') gapUnion[m.label] = m.note || ''; });
      });
      var labels = Object.keys(gapUnion);
      if (labels.length) {
        renderDataCoverageBanner({
          total: 23,
          covered: 23 - labels.length,
          modules: labels.map(function (k) { return { label: k, status: 'gap', note: gapUnion[k] }; })
        });
      }
    } catch (e) {}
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
          injectHolisticFromFetch(st, data);
          st.has_full_data = true; st.lastFullDataFetched = Date.now();
          if (data.data_coverage) aggCoverages.push(data.data_coverage);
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
    // 新增股票场景同样以本地 dps_ttm + current_price 重算，避免新加股股息率锁死 fetch 快照价。
    syncDividendYield(s);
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
    var remaining = 12;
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

    // ⑤ 重大事件（fetchEventsForStock 实时回填 EVENT_DATA.bySymbol）
    if (typeof fetchEventsForStock === 'function') {
      try { fetchEventsForStock(symbol, name).then(function () { rerenderCurrent(); settle(); }, function () { settle(); }); }
      catch (e) { settle(); }
    } else settle();

    // ⑥ 业务分部 SOTP（A股专属：港股跳过，东财 F10 无港股接口）
    if (typeof fetchSegmentsForStock === 'function' && market !== 'hk') {
      try { fetchSegmentsForStock(symbol, name).then(function () { rerenderCurrent(); settle(); }, function () { settle(); }); }
      catch (e) { settle(); }
    } else settle();

    // ⑦ 5年换手率（fetchTurnoverForStock 实时回填 TURNOVER_5Y）
    if (typeof fetchTurnoverForStock === 'function') {
      try { fetchTurnoverForStock(symbol, name).then(function () { rerenderCurrent(); settle(); }, function () { settle(); }); }
      catch (e) { settle(); }
    } else settle();

    // ⑧ 股吧热度（A股专属：fetchGubaForStock 内部已对港股跳过）
    if (typeof fetchGubaForStock === 'function') {
      try { fetchGubaForStock(symbol, name, market).then(function () { rerenderCurrent(); settle(); }, function () { settle(); }); }
      catch (e) { settle(); }
    } else settle();

    // ⑨ ROE历史（A股专属：fetchRoeForStock 内部已对港股跳过）
    if (typeof fetchRoeForStock === 'function') {
      try { fetchRoeForStock(symbol, name, market).then(function () { rerenderCurrent(); settle(); }, function () { settle(); }); }
      catch (e) { settle(); }
    } else settle();

    // ⑩ 财报原文（fetchFilingsForStock 触发后端抓取写入 archive.db，前端渲染时自动读取）
    if (typeof fetchFilingsForStock === 'function') {
      try { fetchFilingsForStock(symbol, name).then(function () { rerenderCurrent(); settle(); }, function () { settle(); }); }
      catch (e) { settle(); }
    } else settle();

    // ⑪ 分析师一致预期（fetchAnalystForStock 实时回填 ANALYST_FORECASTS.bySymbol）
    if (typeof fetchAnalystForStock === 'function') {
      try { fetchAnalystForStock(symbol, name).then(function () { rerenderCurrent(); settle(); }, function () { settle(); }); }
      catch (e) { settle(); }
    } else settle();

    // ⑫ 分地区收入·国内vs海外占比（fetchRegionSplitForStock 调 NeoData API 查主营业务构成·分地区，
    //    回填 REGION_SPLIT_REAL 内存；能用 API 获取的不要读财报 PDF）
    if (typeof fetchRegionSplitForStock === 'function') {
      try { fetchRegionSplitForStock(symbol, name).then(function () { rerenderCurrent(); settle(); }, function () { settle(); }); }
      catch (e) { settle(); }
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

// ============= 全量更新·单只实时刷新扩展（规约：更新完整数据后不漏不出现无数据）=============
// 以下 7 个函数对齐 fetchMarginForStock / fetchNewsCountForStock 范式：
// 前端调 /api/fetch_* → 后端调单只 fetch 脚本写回 js 数据文件 → 返回 JSON → 前端写入全局变量。
// 港股专属模块（guba/roe/segment）对港股跳过（A股专属源，后端会诚实返回 gap）。

// ⑤ 重大事件：触发 fetch_events.py 单只（merge 写回 js/events_data.js），前端写入 EVENT_DATA
function fetchEventsForStock(symbol, name) {
  if (typeof fetch !== 'function') return Promise.resolve();
  return fetch('/api/fetch_events', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ symbol: symbol, name: name || '' })
  }).then(function (r) { return r && r.ok ? r.json() : null; })
    .then(function (j) {
      if (typeof EVENT_DATA !== 'undefined') {
        if (!EVENT_DATA.bySymbol) EVENT_DATA.bySymbol = {};
        if (j && j.ok && j.data) EVENT_DATA.bySymbol[symbol] = j.data;
      }
      return j;
    }).catch(function () { return null; });
}

// ⑥ 业务分部(SOTP)：触发 fetch_business_segments.py --symbol 单只 merge
function fetchSegmentsForStock(symbol, name) {
  if (typeof fetch !== 'function') return Promise.resolve();
  return fetch('/api/fetch_segments', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ symbol: symbol, name: name || '' })
  }).then(function (r) { return r && r.ok ? r.json() : null; })
    .then(function (j) {
      if (typeof BUSINESS_SEGMENTS !== 'undefined') {
        if (j && j.ok && j.data) BUSINESS_SEGMENTS[symbol] = j.data;
      }
      return j;
    }).catch(function () { return null; });
}

// ⑦ 5年换手率：触发 py-backend/fetch_turnover_5y.py --symbols 单只
function fetchTurnoverForStock(symbol, name) {
  if (typeof fetch !== 'function') return Promise.resolve();
  return fetch('/api/fetch_turnover', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ symbol: symbol, name: name || '' })
  }).then(function (r) { return r && r.ok ? r.json() : null; })
    .then(function (j) {
      if (typeof TURNOVER_5Y !== 'undefined') {
        if (j && j.ok && j.data) TURNOVER_5Y[symbol] = j.data;
      }
      return j;
    }).catch(function () { return null; });
}

// ⑧ 股吧热度（A股专属）：触发 py-backend/fetch_social_sentiment.py --symbols 单只
function fetchGubaForStock(symbol, name, market) {
  if (typeof fetch !== 'function') return Promise.resolve();
  if (market === 'hk' || (symbol && symbol.endsWith('.HK'))) return Promise.resolve();
  return fetch('/api/fetch_guba', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ symbol: symbol, name: name || '', market: market || '' })
  }).then(function (r) { return r && r.ok ? r.json() : null; })
    .then(function (j) {
      if (typeof GUBA_SENTIMENT !== 'undefined') {
        if (j && j.ok && j.data) GUBA_SENTIMENT[symbol] = j.data;
      }
      return j;
    }).catch(function () { return null; });
}

// ⑨ ROE历史（A股专属）：触发 fetch_roe_history.py --symbols 单只
function fetchRoeForStock(symbol, name, market) {
  if (typeof fetch !== 'function') return Promise.resolve();
  if (market === 'hk' || (symbol && symbol.endsWith('.HK'))) return Promise.resolve();
  return fetch('/api/fetch_roe', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ symbol: symbol, name: name || '', market: market || '' })
  }).then(function (r) { return r && r.ok ? r.json() : null; })
    .then(function (j) {
      if (typeof ROE_HISTORY !== 'undefined') {
        if (!ROE_HISTORY.bySymbol) ROE_HISTORY.bySymbol = {};
        if (j && j.ok && j.data) ROE_HISTORY.bySymbol[symbol] = j.data;
      }
      return j;
    }).catch(function () { return null; });
}

// ⑩ 财报原文：触发 fetch_filings_archive.py 抓取写入 archive.db
// 前端 panels_fund.js 渲染时自动 fetch /api/archive/filings 读取，此处仅触发后端抓取
function fetchFilingsForStock(symbol, name) {
  if (typeof fetch !== 'function') return Promise.resolve();
  return fetch('/api/fetch_filings', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ symbol: symbol, name: name || '' })
  }).then(function (r) { return r && r.ok ? r.json() : null; })
    .catch(function () { return null; });
}

// ⑪ 分析师一致预期：触发 fetch_analyst_forecast.py 单只（增量）
function fetchAnalystForStock(symbol, name) {
  if (typeof fetch !== 'function') return Promise.resolve();
  return fetch('/api/fetch_analyst_forecast', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ symbol: symbol, name: name || '' })
  }).then(function (r) { return r && r.ok ? r.json() : null; })
    .then(function (j) {
      if (typeof ANALYST_FORECASTS !== 'undefined') {
        if (!ANALYST_FORECASTS.bySymbol) ANALYST_FORECASTS.bySymbol = {};
        if (j && j.ok && j.data) ANALYST_FORECASTS.bySymbol[symbol] = j.data;
      }
      return j;
    }).catch(function () { return null; });
}

// ⑫ 分地区收入（国内 vs 海外占比）：触发 NeoData API 查询「主营业务构成 · 分地区」，
// 返回真实年报境外占比 + 绝对额，更新 window.REGION_SPLIT_REAL 内存并持久化到 js/region_split_real.js。
// 规约：能用 API 获取的不要读财报 PDF。NeoData 返回值含 status="ok"/"no_overseas"/"not_found"。
function fetchRegionSplitForStock(symbol, name) {
  if (typeof fetch !== 'function') return Promise.resolve();
  return fetch('/api/fetch_region_split', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ symbol: symbol, name: name || '' })
  }).then(function (r) { return r && r.ok ? r.json() : null; })
    .then(function (j) {
      if (typeof REGION_SPLIT_REAL !== 'undefined' && REGION_SPLIT_REAL) {
        if (!REGION_SPLIT_REAL[symbol]) REGION_SPLIT_REAL[symbol] = { years: {} };
        if (!REGION_SPLIT_REAL[symbol].years) REGION_SPLIT_REAL[symbol].years = {};
        if (j && j.ok && j.data) {
          // merge 返回的 years 到内存（与后端 merge 写文件同步）
          Object.keys(j.data).forEach(function (y) {
            REGION_SPLIT_REAL[symbol].years[y] = j.data[y];
          });
        }
      }
      return j;
    }).catch(function () { return null; });
}

// ============= 通用模块刷新分发（各卡片「🔄 刷新数据」按钮调用） =============
// type 决定调哪个后端端点（与 data.js 既有 fetch*ForStock 封装对齐）；
// 刷新成功后重渲染当前详情页 tab（rerenderCurrent），让对应卡片即时更新。
// 支持的 type：
//   'turnover'   → /api/fetch_turnover   （5年换手率/成交额·热度）
//   'news'       → /api/fetch_news_count （新闻量·报道列表）
//   'guba'       → /api/fetch_guba       （股吧情绪）
//   'segments'   → /api/fetch_segments   （业务分部）
//   'margin'     → /api/fetch_margin     （融资融券）
//   'financials' → /api/fetch_financials （财报类全量：跟踪/季度/自由现金流/趋势/盈利质量）
//   'roe'        → /api/fetch_roe        （5年PE卡的ROE叠加，东方财富年报）
//   'region'     → /api/fetch_region_split（分地区营收，复用 fetchRegionSplitForStock）
//   'analyst'    → /api/fetch_analyst_forecast（分析师一致预期净利润增速，落 ANALYST_FORECASTS）
//   'holders'    → /api/fetch_holders    （股东结构：户数/机构持仓/北向，落 HOLDERS_LIVE）
//   'buffett'    → /api/fetch_buffett    （巴菲特指数年度序列重整理：A股+美股，落 MySQL）
function refreshModule(type, symbol, name, btn) {
  if (typeof fetch !== 'function') return;
  if (btn) { btn.disabled = true; var _t = btn.textContent; btn.textContent = '刷新中…'; }
  function done() { if (btn) { btn.disabled = false; btn.textContent = _t; } }
  function after() {
    try { if (typeof rerenderCurrent === 'function') rerenderCurrent(); } catch (e) {}
    try { if (typeof renderDetail === 'function') renderDetail(); } catch (e) {}
    done();
  }
  // holders 后端为回调式 fetchHoldersLive，这里包一层 Promise 接入统一 loading 范式
  function fetchHoldersForStockP(symbol, market) {
    return new Promise(function (resolve) {
      try { fetchHoldersLive(symbol, market || '', function () { resolve(); }); }
      catch (e) { resolve(); }
    });
  }
  var p;
  if (type === 'turnover') p = fetchTurnoverForStock(symbol, name);
  else if (type === 'news') p = fetchNewsCountForStock(symbol, name);
  else if (type === 'guba') p = fetchGubaForStock(symbol, name);
  else if (type === 'segments') p = fetchSegmentsForStock(symbol, name);
  else if (type === 'margin') p = fetchMarginForStock(symbol, name);
  else if (type === 'region') p = fetchRegionSplitForStock(symbol, name);
  else if (type === 'roe') p = fetchRoeForStock(symbol, name);
  else if (type === 'analyst') p = fetchAnalystForStock(symbol, name);
  else if (type === 'holders') p = fetchHoldersForStockP(symbol, (typeof STOCKS !== 'undefined' && STOCKS[symbol]) ? (STOCKS[symbol].market || '') : '');
  else if (type === 'financials') p = fetch('/api/fetch_financials', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }).then(function (r) { return r.json(); });
  else if (type === 'buffett') p = fetch('/api/fetch_buffett', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }).then(function (r) { return r.json(); });
  else { done(); return; }
  if (p && typeof p.then === 'function') { p.then(after).catch(after); } else { after(); }
}

// 静态整理模块刷新（政策 / 美国政策 / 名人言论 / 行业增速）：
// 克隆 refreshModule 的 loading 态范式，但走各自 /api/fetch_<kind> 重整理落库端点。
// 这些模块无公开实时源，刷新 = 后端重整理 + 落库（MySQL static_module_data），
// 成功后在本行 hint 显示落库时间；诚实标「静态整理」。
function refreshStaticModule(kind, btn) {
  if (typeof fetch !== 'function') return;
  var route = {
    policy: '/api/fetch_policy',
    us_policy: '/api/fetch_us_policy',
    celebrity: '/api/fetch_celebrity',
    growth: '/api/fetch_growth'
  }[kind];
  if (!route) return;
  if (btn) { btn.disabled = true; var _t = btn.textContent; btn.textContent = '刷新中…'; }
  function restore() { if (btn) { btn.disabled = false; btn.textContent = _t; } }
  function hintEl() {
    try { return (btn && btn.parentNode) ? btn.parentNode.querySelector('.mod-refresh-hint') : null; } catch (e) { return null; }
  }
  fetch(route, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
    .then(function (r) { return r.json(); })
    .then(function (res) {
      var h = hintEl();
      if (res && res.ok) {
        var ts = res.updatedAt ? String(res.updatedAt).replace('T', ' ').slice(0, 19) : '';
        if (h) h.textContent = '已落库（静态整理快照）' + (ts ? ' · 最后更新：' + ts : '');
      } else {
        var msg = (res && (res.error || res.message)) ? (res.error || res.message) : '刷新失败';
        if (h) h.textContent = '刷新失败：' + msg;
      }
    })
    .catch(function (e) { var h = hintEl(); if (h) h.textContent = '刷新失败：' + e; })
    .then(restore, restore);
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
function addStockByCode(codeArg) {
  const codeInput = document.getElementById('addStockCode');
  let code = (codeArg != null ? String(codeArg) : (codeInput ? codeInput.value : '')).trim();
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
      if (codeInput) codeInput.value = '';
      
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
  // 无论何种来源的股票，移除后跨重启保留（统一待遇）
  const rm = loadRemovedSet(); rm.add(symbol); saveRemovedSet(rm);
  // Also remove from localStorage
  try {
    const csData = loadCustomStocksMap();   // 归一化读取，避免双重 stringify 复利
    delete csData[getStockKey(symbol)];
    hxSetBig('stockinsight_custom_stocks', JSON.stringify(csData));
  } catch(e) {}
  
  if (currentStockId && allStocks.find(s => s.id === currentStockId)?.symbol === symbol) {
    currentStockId = null;
  }
  saveWatchlist();
  saveSettings();
  renderSidebar();
  renderStockList();
}
