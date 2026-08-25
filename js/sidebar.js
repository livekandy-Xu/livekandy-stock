// ============= SIDEBAR =============
function renderSidebar() {
  const el = document.getElementById('sidebarStocks');
  // 顶部栏随页面状态切换（#293 自选股搜索栏）：
  // - 列表/首页视图（currentStockId 为空）：显示「自选股搜索栏」（中文名/代码搜索 + 联想），
  //   取代原先在列表页无效的「← 返回列表」按钮。
  // - 个股详情视图（currentStockId 非空）：显示「← 返回列表」按钮。
  let topBar;
  if (!currentStockId) {
    topBar = '<div class="sidebar-search-wrap">'
      + '<input type="search" id="sidebarWatchSearch" class="sidebar-search-input" '
      + 'placeholder="搜索自选股（名称/代码）" autocomplete="off" '
      + 'oninput="onSidebarWatchSearch(this.value)" onfocus="onSidebarWatchSearch(this.value)" '
      + 'onkeydown="onSidebarWatchSearchKey(event)" />'
      + '<div id="sidebarWatchSuggest" class="sidebar-suggest" style="display:none"></div>'
      + '</div>';
  } else {
    topBar = '<div class="sidebar-back-btn" onclick="goToListFromSidebar()" title="返回股票列表顶部">← 返回列表</div>';
  }
  ensureSidebarWatchSuggestCloser();
  el.innerHTML = topBar + allStocks.map(s => {
    const curr = s.current_price;
    // 距目标买入价: (buy - current) / current * 100 → 正数红=买入价高于现价, 负数绿=买入价低于现价
    const buyPct = curr > 0 ? (s.buy_price - curr) / curr * 100 : 0;
    const buyCls = buyPct > 0 ? 'up' : buyPct < 0 ? 'down' : 'flat';
    const buySign = buyPct >= 0 ? '+' : '';
    // 距目标卖出价: (sell - current) / current * 100
    const sellPct = curr > 0 ? (s.sell_price - curr) / curr * 100 : 0;
    const sellCls = sellPct > 0 ? 'up' : sellPct < 0 ? 'down' : 'flat';
    const sellSign = sellPct >= 0 ? '+' : '';
    // 侧边栏不再提供「管理个股标签」入口（标签管理统一从列表页头部进入）；
    // 改为「跳转」触发按钮，弹出菜单可直达该股的各详情分区（买卖测算/内在估值/技术面/基本面/情绪面/事件追踪/笔记）。
    const jumpBtn = '<span class="sidebar-jump-trigger" title="跳转到详情分区" onclick="event.stopPropagation();openSidebarJumpMenu(\'' + s.id + '\', event)">☰</span>';
    return `
      <div class="sidebar-stock ${s.id === currentStockId ? 'active' : ''}" onclick="showDetail('${s.id}')">
        <span class="name">${s.name}</span>${jumpBtn}
        <div class="price-col">
          <span class="cur-price">${s.currency}${curr.toFixed(2)}</span>
          <br>
          <span class="target-gap ${buyCls}">买入${buySign}${buyPct.toFixed(1)}%</span>
          <span class="target-gap ${sellCls}">卖出${sellSign}${sellPct.toFixed(1)}%</span>
          <span class="remove-btn" onclick="event.stopPropagation();removeStock('${s.symbol}')">×</span>
        </div>
      </div>
    `;
  }).join('');
}

// 从侧边栏「← 返回列表」点击：清选股 + 回到主列表 + 滚到顶部
function goToListFromSidebar() {
  currentStockId = null;
  homeView = 'list';
  // 重置标签筛选回全部（如果有筛选）
  if (typeof window._tagFilter !== 'undefined' && window._tagFilter !== '__all__') {
    window._tagFilter = '__all__';
  }
  try { renderStockList(); } catch (e) { /* 列表函数可能未加载 */ }
  try { renderSidebar(); } catch (e) {}
  // 滚到顶部（页面 + 主内容区）
  window.scrollTo(0, 0);
  const main = document.getElementById('mainContent');
  if (main) main.scrollTop = 0;
}

// ============= 自选股搜索栏（#293，列表视图专用） =============
// 中文名 / 代码 / symbol 即时搜索 + 联想下拉；匹配项点击直达详情（侧边栏随之切回「返回列表」）。
// 输入疑似股票代码且不在自选股中时，提供「+ 添加自选股」动作，复用 addStockByCode（腾讯行情抓取 → 入自选 → 持久化）。
function onSidebarWatchSearch(q) {
  const box = document.getElementById('sidebarWatchSuggest');
  if (!box) return;
  q = (q || '').trim();
  if (!q) { box.style.display = 'none'; box.innerHTML = ''; return; }
  const qq = q.toLowerCase();
  const matches = allStocks.filter(function (s) {
    return (s.name && s.name.toLowerCase().indexOf(qq) >= 0)
        || (s.symbol && s.symbol.toLowerCase().indexOf(qq) >= 0)
        || (s.code && String(s.code).toLowerCase().indexOf(qq) >= 0);
  }).slice(0, 12);
  if (!matches.length) {
    // 仅当输入形如股票代码时才提示"添加自选股"，避免中文词误触发
    if (/^\d{4,6}$/.test(q)) {
      box.innerHTML = '<div class="sidebar-suggest-item sidebar-suggest-add" data-add="' + noteEscape(q) + '"'
        + ' onmousedown="event.preventDefault();event.stopPropagation();sidebarAddByQuery(\'' + q.replace(/'/g, "\\'") + '\')">'
        + '+ 添加自选股 ' + noteEscape(q) + '</div>';
      box.style.display = 'block';
    } else {
      box.style.display = 'none'; box.innerHTML = '';
    }
    return;
  }
  box.innerHTML = matches.map(function (s) {
    return '<div class="sidebar-suggest-item" data-goto="' + noteEscape(s.id) + '"'
      + ' onmousedown="event.preventDefault();event.stopPropagation();sidebarGotoStock(\'' + s.id + '\')">'
      + '<span class="ss-name">' + noteEscape(s.name) + '</span>'
      + '<span class="ss-sym">' + noteEscape(s.symbol) + '</span>'
      + '</div>';
  }).join('');
  box.style.display = 'block';
}

// 键盘：Enter=跳转首条联想；Escape=收起联想
function onSidebarWatchSearchKey(e) {
  if (e.key === 'Enter') {
    e.preventDefault();
    const box = document.getElementById('sidebarWatchSuggest');
    const first = box && box.querySelector('.sidebar-suggest-item');
    if (first) {
      if (first.hasAttribute('data-goto')) sidebarGotoStock(first.getAttribute('data-goto'));
      else if (first.hasAttribute('data-add')) sidebarAddByQuery(first.getAttribute('data-add'));
    }
  } else if (e.key === 'Escape') {
    const box = document.getElementById('sidebarWatchSuggest');
    if (box) box.style.display = 'none';
  }
}

// 点击联想项：收起下拉 + 跳转该股详情（currentStockId 置位后 renderSidebar 自动切回「返回列表」）
function sidebarGotoStock(id) {
  const box = document.getElementById('sidebarWatchSuggest');
  if (box) box.style.display = 'none';
  if (typeof showDetail === 'function') showDetail(id);
}

// 点击「+ 添加自选股」：收起下拉 + 走现有加股流程（按代码抓腾讯行情 → 入自选 → 持久化）
function sidebarAddByQuery(q) {
  const box = document.getElementById('sidebarWatchSuggest');
  if (box) box.style.display = 'none';
  if (typeof addStockByCode === 'function') addStockByCode(q);
}

// 点击搜索栏以外任意处 → 收起联想下拉（注册一次，全局生效）
let _watchSuggestDocHandler = null;
function ensureSidebarWatchSuggestCloser() {
  if (_watchSuggestDocHandler) return;
  _watchSuggestDocHandler = function (e) {
    const box = document.getElementById('sidebarWatchSuggest');
    if (!box) return;
    const wrap = document.querySelector('.sidebar-search-wrap');
    if (wrap && wrap.contains(e.target)) return;   // 点搜索栏内部：由各自逻辑处理
    box.style.display = 'none';
  };
  document.addEventListener('click', _watchSuggestDocHandler, true);
}

// ============= DEVIATION JUDGMENT (A-share convention) =============
// All deviation formulas: (reference - current) / current * 100
// Positive → reference above current → RED (涨)
// Negative → reference below current → GREEN (跌)

function getBuyJudge(devPct) {
  // devPct = (buy_price - current) / current * 100
  // Positive (red): buy above current → stock is cheap relative to buy target → "便宜"
  // Negative (green): buy below current → stock is expensive relative to buy target → "偏高"
  if (devPct >= 20)  return { text: '很便宜', cls: 'judge-negative' };  // green bg = cheap = good
  if (devPct >= 10)  return { text: '便宜',   cls: 'judge-negative' };
  if (devPct >= -5)  return { text: '接近目标', cls: 'judge-close' };
  if (devPct >= -15) return { text: '偏高',   cls: 'judge-positive' };  // red bg = expensive = caution
  return              { text: '很偏高', cls: 'judge-positive' };
}

function getSellJudge(devPct) {
  // devPct = (sell_price - current) / current * 100
  // Positive (red): sell above current → haven't reached → "未达"
  // Negative (green): sell below current → already exceeded → "已超"
  if (devPct >= 10)  return { text: '远未达', cls: 'judge-positive' };   // red bg = not reached yet
  if (devPct >= 0)   return { text: '未达',   cls: 'judge-positive' };
  if (devPct >= -5)  return { text: '接近目标', cls: 'judge-close' };
  if (devPct >= -20) return { text: '已超',   cls: 'judge-negative' };    // green bg = already exceeded
  return              { text: '已远超', cls: 'judge-negative' };
}

function getIVJudge(devPct) {
  // devPct = (intrinsic_value - current) / current * 100
  // Positive (red): IV above current → undervalued → "低估"
  // Negative (green): IV below current → overvalued → "高估"
  if (devPct >= 20)  return { text: '严重低估', cls: 'judge-negative' };  // green bg = undervalued = good
  if (devPct >= 5)   return { text: '低估',   cls: 'judge-negative' };
  if (devPct >= -5)  return { text: '合理估值', cls: 'judge-close' };
  if (devPct >= -15) return { text: '高估',   cls: 'judge-positive' };    // red bg = overvalued = caution
  return              { text: '严重高估', cls: 'judge-positive' };
}

// ============= DATA VALIDATION =============
function validateStockData(s) {
  // Returns {valid: bool, issues: string[], score: number}
  // Score: 0-100 (100 = perfect)
  // 港股/A股一视同仁：亏损企业 PE≤0、不分红企业 dps=0 均为正常商业状态，不扣分。
  var issues = [];
  var score = 100;
  var isHK = (s.market === 'hk' || (s.symbol || '').endsWith('.HK'));

  // Check basic quote data
  if (!s.current_price || s.current_price <= 0) { issues.push('缺少价格数据'); score -= 30; }
  // PE≤0：亏损企业（如美团 03690.HK PE=-22），标注但不扣分；PE>1000 才算异常
  if (s.pe_ttm == null || s.pe_ttm === 0) { issues.push('PE数据缺失'); score -= 10; }
  else if (s.pe_ttm < 0) { issues.push('PE为负（亏损企业，PE不适用）'); }
  else if (s.pe_ttm > 1000) { issues.push('PE过高(>1000)可能异常'); score -= 10; }
  if (!s.total_market_cap_yi || s.total_market_cap_yi <= 0) { issues.push('缺少市值数据'); score -= 15; }
  if (!s.total_shares_yi || s.total_shares_yi <= 0) { issues.push('缺少股本数据'); score -= 10; }

  // Check dividend data
  // dps=0：不分红企业（如美团、小米等成长型公司），标注但不扣分；dps<0 才算异常
  if (s.dps_ttm == null) { issues.push('缺少分红数据'); score -= 10; }
  else if (s.dps_ttm < 0) { issues.push('分红数据异常(负值)'); score -= 10; }
  // 股息率：dps>0 时才检查；dps=0 不扣
  if (s.dps_ttm > 0) {
    if ((s.dividend_yield || 0) <= 0) { issues.push('股息率计算异常'); score -= 5; }
    if ((s.dividend_yield || 0) > 20) { issues.push('股息率过高(>20%)可能异常'); score -= 5; }
  }

  // Check history data (most important for evaluation)
  var ph = s.price_history;
  if (!ph || !ph.closes || ph.closes.length < 100) {
    issues.push('缺少历史K线数据(无法评估)');
    score -= 40;
  }

  // Check dividend records
  // dividends=0：不分红企业，标注但不扣分
  if (!s.dividends || s.dividends.length === 0) {
    if (s.dps_ttm != null && s.dps_ttm > 0) {
      // 有 dps 但无分红记录 → 数据缺失
      issues.push('缺少分红记录');
      score -= 10;
    } else {
      // dps=0 且无分红记录 → 正常（不分红企业）
      issues.push('未分红（无分红记录）');
    }
  }

  return {
    valid: issues.length === 0,
    issues: issues,
    score: Math.max(0, score)
  };
}

function getDataStatusLabel(score) {
  if (score >= 90) return { text: '完整', cls: 'judge-negative' };
  if (score >= 60) return { text: '部分缺失', cls: 'judge-close' };
  return { text: '需补充', cls: 'judge-positive' };
}

// ============= DATA STATUS DISPLAY =============
function updateDataStatus(s) {
  const el = document.getElementById('dataStatusBox');
  if (!el) return;
  const v = validateStockData(s);
  const ds = getDataStatusLabel(v.score);
  
  if (v.issues.length === 0) {
    el.innerHTML = '<div style="display:flex;align-items:center;gap:8px;font-size:13px;color:#27ae60">' +
      '<span style="font-weight:600">数据完整性 100%</span>' +
      '<span style="font-size:11px;color:#888">所有数据校验通过</span></div>';
    return;
  }
  
  const hasCritical = v.score < 60;
  el.innerHTML = '<div style="padding:8px 12px;background:' + (hasCritical ? '#fff5f5' : '#fff8e1') + ';border-radius:6px;border:1px solid ' + (hasCritical ? '#ffcdd2' : '#ffe0b2') + '">' +
    '<div style="display:flex;align-items:center;gap:8px;font-size:13px">' +
      '<span style="font-weight:600;color:' + (hasCritical ? '#c62828' : '#e65100') + '">数据完整性 ' + v.score + '%</span>' +
      '<span class="' + ds.cls + '" style="font-size:11px;padding:2px 8px;border-radius:3px">' + ds.text + '</span>' +
      (hasCritical ? '<span style="font-size:11px;color:#c62828">⚠ 缺失关键数据，评估和测算功能受限</span>' : '') +
    '</div>' +
    '<div style="margin-top:4px;font-size:12px;color:#666">' +
      v.issues.map(function(i) { return '• ' + i; }).join('<br>') +
    '</div>' +
    (!s.has_full_data ? '<div style="margin-top:8px"><button class="refresh-btn" style="margin-left:0;margin-bottom:0;background:#27ae60;font-size:12px;padding:4px 12px" onclick="fetchFullData(\'' + s.id + '\',\'' + (s.code || '') + '\',\'' + (s.market || '') + '\',\'' + (s.name || '') + '\')">📊 获取完整数据</button></div>' : '') +
  '</div>';
}

// ============= SIDEBAR JUMP MENU =============
// 每行「☰ 跳转」按钮触发的下拉菜单：列出该个股的各详情分区，点击直达。
// 单一共享元素（#sidebarJumpMenu）挂到 document.body，避免重复创建。
// 点击菜单/触发按钮以外的任意位置 → 关闭菜单，其它行为不变（行点击、删除、其它交互均不受影响）。

// 7 个跳转项：6 个 DETAIL_TAB（键名来自全仓库 registerDetailTab 注册） + 笔记（抽屉）。
// 注意：对所有股票统一，绝不为某 symbol 写特判/白名单/固定排序。
const SIDEBAR_JUMP_ITEMS = [
  { key: 'trade',     label: '买卖测算' },
  { key: 'intrinsic', label: '内在估值' },
  { key: 'tech',      label: '技术面' },
  { key: 'fund',      label: '基本面' },
  { key: 'sent',      label: '情绪面' },
  { key: 'event',     label: '事件跟踪' },
  { key: 'notes',     label: '笔记' }
];

let _jumpMenuDocHandler = null;

// 关闭并清理已存在的菜单 + 一次性 document 监听
function closeSidebarJumpMenu() {
  const existing = document.getElementById('sidebarJumpMenu');
  if (existing) existing.remove();
  if (_jumpMenuDocHandler) {
    document.removeEventListener('click', _jumpMenuDocHandler, true);
    _jumpMenuDocHandler = null;
  }
}

// 触发按钮「☰」的点击处理：sid 为股票 id（来自侧边栏行 s.id）。
// evt 为触发点击的原生事件，用于按钮定位。
function openSidebarJumpMenu(sid, evt) {
  // 先关闭任何已存在的菜单（同一时刻只允许一个）
  closeSidebarJumpMenu();

  // 一次性注入菜单样式（定位/外观），缺失会导致菜单不定位、无背景边框
  if (!document.getElementById('sidebarJumpMenuStyle')) {
    var st = document.createElement('style');
    st.id = 'sidebarJumpMenuStyle';
    st.textContent = '.sidebar-jump-menu{position:fixed;z-index:9999;background:#fff;border:1px solid #e3e8ee;border-radius:8px;box-shadow:0 6px 20px rgba(0,0,0,.16);min-width:128px;padding:4px;font-size:13px;font-family:inherit;}'
      + '.sidebar-jump-menu .sidebar-jump-item{padding:8px 14px;cursor:pointer;border-radius:5px;white-space:nowrap;color:#2b3a4a;}'
      + '.sidebar-jump-menu .sidebar-jump-item:hover{background:#eef3f8;color:#1d6fb8;}'
      + '.sidebar-jump-trigger{cursor:pointer;user-select:none;margin-left:4px;color:#9aa7b4;font-size:13px;}'
      + '.sidebar-jump-trigger:hover{color:#1d6fb8;}';
    document.head.appendChild(st);
  }

  const menu = document.createElement('div');
  menu.id = 'sidebarJumpMenu';
  menu.className = 'sidebar-jump-menu';
  const items = (typeof SIDEBAR_JUMP_ITEMS !== 'undefined' && Array.isArray(SIDEBAR_JUMP_ITEMS))
    ? SIDEBAR_JUMP_ITEMS : [];
  menu.innerHTML = items.map(function (it) {
    return '<div class="sidebar-jump-item" data-key="' + it.key + '"' +
      ' onclick="event.stopPropagation(); closeSidebarJumpMenu(); jumpToSection(\'' + sid + '\', \'' + it.key + '\')">' +
      it.label + '</div>';
  }).join('');

  document.body.appendChild(menu);

  // 定位：优先用触发按钮的 getBoundingClientRect（视口坐标），回退到点击点。
  let rect = { left: 0, top: 0, bottom: 0, width: 0, height: 0 };
  if (evt && evt.currentTarget && typeof evt.currentTarget.getBoundingClientRect === 'function') {
    rect = evt.currentTarget.getBoundingClientRect();
  } else if (evt && typeof evt.clientX === 'number') {
    rect = { left: evt.clientX, top: evt.clientY, bottom: evt.clientY, right: evt.clientX, width: 0, height: 0 };
  }
  const mw = menu.offsetWidth || 160;
  const mh = menu.offsetHeight || (items.length * 34 + 8);
  let left = rect.left;
  let top = rect.bottom + 4;
  const vw = window.innerWidth || document.documentElement.clientWidth || 0;
  const vh = window.innerHeight || document.documentElement.clientHeight || 0;
  if (vw && left + mw > vw - 8) left = Math.max(8, vw - mw - 8);
  if (vh && top + mh > vh - 8) top = Math.max(8, rect.top - mh - 4);
  menu.style.left = left + 'px';
  menu.style.top = top + 'px';

  // 一次性 document 捕获监听：点击菜单/触发按钮以外任意位置 → 关闭。
  _jumpMenuDocHandler = function (e) {
    const menuEl = document.getElementById('sidebarJumpMenu');
    if (!menuEl) return;
    if (menuEl.contains(e.target)) return;                 // 点菜单内部：由各自的 onclick 处理
    if (e.target && e.target.closest && e.target.closest('.sidebar-jump-trigger')) return; // 点触发按钮：已切换
    closeSidebarJumpMenu();
  };
  // 延迟一拍挂载，避免本次触发点击被自己的监听捕获而立即关闭。
  setTimeout(function () {
    document.addEventListener('click', _jumpMenuDocHandler, true);
  }, 0);
}

// 从菜单项跳转到该股对应详情分区。
// sid 为股票 id（s.id）。对 DETAIL_TAB 类键调用 showDetail + switchDetailTab；
// 对笔记调用 showDetail + openStockNoteDrawer（抽屉，需传入股票 symbol 而非 id）。
function jumpToSection(sid, key) {
  if (typeof showDetail !== 'function') return;
  showDetail(sid);
  if (key === 'notes') {
    let sym = sid;
    if (typeof allStocks !== 'undefined' && Array.isArray(allStocks)) {
      const st = allStocks.find(function (x) { return x.id === sid; });
      if (st && st.symbol) sym = st.symbol;
    }
    if (typeof openStockNoteDrawer === 'function') openStockNoteDrawer(sym);
    return;
  }
  if (typeof switchDetailTab === 'function') switchDetailTab(key);
}
