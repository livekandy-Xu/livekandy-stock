// ============= ALL UPDATES =============
function updateArrivalRatio(s) {
  const el = document.getElementById('arrivalRatioBox');
  if (!el) return;
  
  if (!s.price_history || !s.price_history.closes) {
    el.innerHTML = '<div class="section-title">历史价格到达分布</div><div class="note">暂无历史数据</div>';
    return;
  }
  
  const windows = [
    {label: '半年', days: 180},
    {label: '1年', days: 365},
    {label: '2年', days: 730},
    {label: '3年', days: 1095},
    {label: '5年', days: 1825},
  ];
  
  const rows = windows.map(w => {
    const r = calcArrivalRatio(s, w.days);
    if (r.buyPct === -1) return '<tr><td>' + w.label + '</td><td class="num">—</td><td class="num">—</td><td class="num">—</td></tr>';
    
    const totalDays = r.total;
    const buyDays = Math.round(r.buyPct / 100 * totalDays);
    const sellDays = Math.round(r.sellPct / 100 * totalDays);
    
    return '<tr>' +
      '<td>' + w.label + '</td>' +
      '<td class="num">' + totalDays + '天</td>' +
      '<td class="num"><span class="down">' + buyDays + '天 (' + r.buyPct.toFixed(1) + '%)</span></td>' +
      '<td class="num"><span class="up">' + sellDays + '天 (' + r.sellPct.toFixed(1) + '%)</span></td>' +
      '</tr>';
  }).join('');
  
  el.innerHTML = 
    '<div class="section-title">历史价格到达分布（天数占比）</div>' +
    '<table class="eval-table"><thead><tr>' +
      '<th>时间窗口</th><th class="num">总交易日</th><th class="num">≤买入价天数</th><th class="num">≥卖出价天数</th>' +
    '</tr></thead><tbody>' + rows + '</tbody></table>' +
    '<div class="note">说明：统计各时间窗口内股价低于买入目标价/高于卖出目标价的交易天数及占比。天数占比越高 → 历史越容易到达该价格。与离散信号法的区别：天数占比反映价格"接触频率"，离散信号法反映"实际可操作买入机会"的胜率。</div>';
}

function updateCalculations(s) {
  updateDataStatus(s);
  updateInputArea(s, 'buy');
  updateInputArea(s, 'sell');
  updateCalcResults(s, 'buy');
  updateCalcResults(s, 'sell');
  updateDeviation(s);
  updateEvaluation(s);
  updateArrivalRatio(s);
  updateIntrinsicValue(s);
  updateSixGateView(s);
  updateSOTP(s);
  updatePEValuation(s);
  }

// ============= UTILS =============
function formatMarketCap(yi) {
  if (!yi || yi === 0) return '—';
  if (yi >= 10000) return (yi / 10000).toFixed(2) + '万亿';
  return yi.toFixed(2) + '亿';
}

// ============= 数据服务健康检查 =============
// 探测后端 /api/health：未启动（用 python -m http.server 或 file:// 打开）时，
// 给出非阻塞提示——说明「刷新行情」只刷股价，K线/分红/财报需启动 data_server.py。
function checkDataServerHealth() {
  try {
    fetch('/api/health', { method: 'GET' })
      .then(function (res) { return res.ok ? 'ok' : 'down'; })
      .then(function (status) {
        if (status !== 'ok') showDataBanner();
      })
      .catch(function () { showDataBanner(); });
  } catch (e) {
    showDataBanner();
  }
}

function showDataBanner() {
  if (document.getElementById('dataBanner')) return;
  var b = document.createElement('div');
  b.id = 'dataBanner';
  b.className = 'data-banner compact';
  b.innerHTML = '<span class="db-dot"></span>' +
    '<span class="db-text">数据服务未连接 · 行情/买卖价等仅存浏览器（重启可能丢失）；启动后端后自动存到本地文件并跨重启保留</span>' +
    '<span class="db-toggle" onclick="toggleDbHelp(this)">如何开启</span>' +
    '<span class="db-help">终端运行 <code>python data_server.py 8090</code>，再访问 <code>http://localhost:8090/prototype.html</code></span>' +
    '<button class="db-close" onclick="this.parentNode.remove()">×</button>';
  document.body.appendChild(b);
}

function toggleDbHelp(el) {
  var help = el.parentNode.querySelector('.db-help');
  if (help) help.style.display = (help.style.display === 'none' || !help.style.display) ? 'inline' : 'none';
}

// ============= 行情数据更新时间戳徽标（侧边栏） =============
// ============= 侧边栏时间戳徽标（行情时间） =============
// 取所有个股 lastRefreshed 最新值（与列表头 dataAgeBadge 同源），
// 在侧边栏渲染「行情更新于 MM-DD HH:MM」。
function _fmtTs(ts) {
  var d = new Date(ts);
  var mo = String(d.getMonth() + 1).padStart(2, '0');
  var da = String(d.getDate()).padStart(2, '0');
  var hh = String(d.getHours()).padStart(2, '0');
  var mi = String(d.getMinutes()).padStart(2, '0');
  return { short: mo + '-' + da + ' ' + hh + ':' + mi, full: d.getFullYear() + '-' + mo + '-' + da + ' ' + hh + ':' + mi };
}
function _newestQuoteTs() {
  var newest = 0;
  if (typeof allStocks !== 'undefined' && Array.isArray(allStocks) && allStocks.length) {
    newest = allStocks.reduce(function (m, s) { return Math.max(m, (s && s.lastRefreshed) || 0); }, 0);
  }
  if (!newest) {
    try {
      var raw = stateGet('stockinsight_quotes');
      if (raw) {
        var map = JSON.parse(raw);
        Object.keys(map).forEach(function (k) {
          var t = map[k] && map[k].lastRefreshed;
          if (t && t > newest) newest = t;
        });
      }
    } catch (e) {}
  }
  return newest;
}
function _fullDataTs() {
  // 优先：主应用按钮实时跑完记录的时间戳
  try {
    var f = stateGet('stockinsight_full_refreshed');
    if (f && Number(f)) return { ts: Number(f), label: '全量数据更新时间', snapshot: false };
  } catch (e) {}
  // 回退：离线脚本 update_all_data.py 写入的快照日期（如 8.3）
  if (typeof DATA_META !== 'undefined' && DATA_META && DATA_META.generatedAt) {
    var d = new Date(DATA_META.generatedAt);
    if (!isNaN(d.getTime())) return { ts: d.getTime(), label: '全量数据(离线快照)', snapshot: true };
  }
  return null;
}
function renderDataMetaBadge() {
  var el = document.getElementById('dataMetaBadge');
  if (!el) return;
  // 2026-08-10：用户要求移除顶部「行情更新于 …」时间戳徽标，保持头部简洁。
  el.style.display = 'none';
  el.innerHTML = '';
  el.title = '';
}

// ============= 主内容区「更新全量数据」按钮旁的时间标签 =============
// 读取 stockinsight_full_refreshed（主应用按钮 finish 写入）或 DATA_META.generatedAt（离线快照），
// 渲染在「更新全量数据」按钮右侧，格式与「刷新行情」旁的 dataAgeBadge 一致。
function renderFullDataAgeBadge() {
  var el = document.getElementById('fullDataAgeBadge');
  if (!el) return;
  var full = _fullDataTs();
  if (!full) {
    el.textContent = '全量数据 待更新';
    el.className = 'data-age static';
    el.title = '尚未运行「更新全量数据」或 update_all_data.py';
    return;
  }
  var f = _fmtTs(full.ts);
  if (full.snapshot) {
    el.textContent = '全量数据(离线快照) ' + f.short;
    el.className = 'data-age static';
    el.title = '离线快照时间：' + f.full + '（由 update_all_data.py 写入 js/data_meta.js）';
  } else {
    var age = refreshAgeText(full.ts);
    el.textContent = '全量数据' + age.text;
    el.className = 'data-age ' + age.cls;
    el.title = full.label + '：' + f.full;
  }
}

// ============= START =============
// bootstrap：先从本地服务器磁盘恢复用户数据（彻底解决 file:// 双击打开重启丢数据），
// 再 init 构建内存状态；setupServerSync 拦截 localStorage 写入实时回写后端。
function bootstrap() {
  if (typeof setupServerSync === 'function') setupServerSync();
  // P0-1 快速首屏：先用本地可用数据（内存态缓存 / 离线种子）立即 init() 渲染，秒出首屏，
  // 不再等待 1.5s 服务端超时。服务端 state 返回后再 re-init 吸收最新数据。
  // 关键时序：服务端数据返回前保持 pauseBootstrapSync=true，避免本地旧快照经
  // saveWatchlist/persistAllQuotes 回推覆盖服务端较新数据（与旧注释同理）。
  if (typeof pauseBootstrapSync === 'function') pauseBootstrapSync(true);
  var booted = false;
  var finalized = false;
  // 标记服务端 state 拉取进行中：boot(false) 首帧渲染时服务端状态未知，禁止 state.js init()
  // 触发离线种子注入（否则新账号首次加载会被种子污染并固化到服务端，P0-1 时序回归）。
  try { window.__serverStatePending = true; } catch (e) {}
  function finalize() {
    if (finalized) return;
    finalized = true;
    // 恢复同步 + K线预加载（幂等：服务端返回 / 超时兜底只会真正执行一次）
    if (typeof pauseBootstrapSync === 'function') pauseBootstrapSync(false);
    if (typeof preloadKlineFromServer === 'function') preloadKlineFromServer();
  }
  function boot(reinit) {
    if (booted && !reinit) return;
    booted = true;
    if (typeof runSchemaMigrations === 'function') runSchemaMigrations();
    init();
    renderDataMetaBadge();
    if (typeof renderFullDataAgeBadge === 'function') renderFullDataAgeBadge();
    checkDataServerHealth();
  }
  // 立即用本地缓存渲染首屏（不恢复同步，等服务端数据到位后再恢复）
  boot(false);
  if (typeof pullUserStateFromServer === 'function') {
    pullUserStateFromServer(function() {
      try { window.__serverStatePending = false; } catch (e) {}
      boot(true);   // 服务端数据到达后 re-init 吸收最新 state
      finalize();   // 恢复同步 + 预加载K线
    });
  } else {
    try { window.__serverStatePending = false; } catch (e) {}
    finalize();
  }
  // 兜底：服务端 3s 未返回也恢复同步（避免用户操作长期不 push）；re-init 仍会在返回时发生
  setTimeout(finalize, 3000);
}
bootstrap();
