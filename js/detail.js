// ============= DETAIL PAGE =============

// 详情页锚点导航：按当前 Tab 动态切换（见 showDetailPane）。
// 买卖测算 Tab 仅含「个人设置/你的测算」相关盒子；内在估值 Tab 聚合框架估值方法。
const tradeNavItems = [
  ['priceGrid', '买卖设定'],
  ['deviationBox', '偏离度'],
  ['evaluationBox', '买卖评估'],
  ['arrivalRatioBox', '触底概率'],
  ['bsBlock', '未来部分估值'],
];
const intrinsicNavItems = [
  ['dataStatusBox', '数据状态'],
  ['masterValueBox', '六关'],
  ['intrinsicValueBox', '综合内在价值'],
  ['reportValuationBox', '财报估值'],
  ['bizStructureBox', '核心业务结构与增长概览'],
  ['peValuationBox', 'PEG/PE走势'],
  ['sotpBox', 'SOTP'],
  ['valuationRangeBox', '估值色带'],
  ['provenanceBox', '数据可信度'],
];

// 点击锚点后的「意图锁」：平滑滚动期间（约 900ms）高亮强制锁定在用户点的那一项。
// 原因：段落若较矮，滚动停稳后下一段的顶端也可能落在阈值线内，位置判定会把高亮甩到下一段，
// 与用户点击意图不符。锁到期后不主动重算，等下一次真实滚动再按位置判定 → 不点不动、一滚就跟。
var _navClickLock = { id: null, until: 0 };
function scrollToSection(id) {
  const el = document.getElementById(id);
  if (!el) return;
  _navClickLock = { id: id, until: Date.now() + 900 };
  // 立即高亮（不等首个 scroll 事件），点击反馈无延迟
  const a = document.querySelector('.detail-nav a[data-target="' + id + '"]');
  if (a && a.parentElement) {
    Array.prototype.forEach.call(a.parentElement.querySelectorAll('a'), function (x) { x.classList.remove('active'); });
    a.classList.add('active');
  }
  el.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// 详情页锚点导航高亮（scrollspy）。
// 采用"基于滚动位置(getBoundingClientRect)判定当前阅读段"的方案，替代
// 之前的 IntersectionObserver + rootMargin 实现。原因：IO 的 root / rootMargin
// 语义在真实浏览器里极易因滚动根判定偏差而不触发回调，导致高亮焊死不跟随；
// 而 getBoundingClientRect 方案无论"容器内部滚动"还是"window 滚动"都能稳定跟随。
// 行为约定：进入面板 → 高亮首项；向下滚动/点击某段 → 该段滚动到顶部阈值线以下时变蓝；
// 即"锚点状态跟随屏幕观看位置自动变化"。
var _navSpyCleanup = null;
function initDetailNavSpy(navId, items) {
  const nav = document.getElementById(navId);
  if (!nav) return;
  // 切换面板时先销毁上一次的滚动监听，避免孤儿监听累加（旧 nav 元素被 innerHTML 替换后
  // 若仍挂着监听会持续计算已分离的节点）。
  if (typeof _navSpyCleanup === 'function') { try { _navSpyCleanup(); } catch (e) {} _navSpyCleanup = null; }

  const links = Array.from(nav.querySelectorAll('a[data-target]'));
  const map = {};
  links.forEach(a => { map[a.getAttribute('data-target')] = a; });

  const OFFSET = 100; // 顶部阈值：固定导航高度(约48px) + 余量，section 顶进入此线即视为"当前阅读段"

  function rectTopOf(el) {
    if (!el || typeof el.getBoundingClientRect !== 'function') return Infinity;
    // 视口坐标（与真实滚动容器无关）：无论 #mainContent / 某内层元素 / window 在滚动，
    // getBoundingClientRect().top 都相对视口，统一用视口阈值判定即可。
    return el.getBoundingClientRect().top;
  }

  // 解析真实滚动容器：从 nav 向上找第一个可滚动祖先；否则 #mainContent；否则 window。
  function resolveScroller() {
    if (typeof getComputedStyle !== 'function') return window;
    let node = nav.parentElement;
    while (node && node !== document.body && node !== document.documentElement) {
      const cs = getComputedStyle(node);
      if (cs && (cs.overflowY === 'auto' || cs.overflowY === 'scroll')) return node;
      node = node.parentElement;
    }
    const mc = document.getElementById('mainContent');
    if (mc) { const cs = getComputedStyle(mc); if (cs && (cs.overflowY === 'auto' || cs.overflowY === 'scroll')) return mc; }
    return window;
  }
  const scroller = resolveScroller();

  // 找出"最后一个顶端越过阈值线的 section"= 当前正在阅读的那一段。
  // 关键：先按元素**实际视口位置**排序，再判定，绝不假设 items 数组顺序 == 页面 DOM 顺序。
  // 历史 Bug：基本面 FUND_NAV_ITEMS 把「深度研究/同业/财报体检」排在「行业赛道」之前，
  // 但页面上它们在最后 → 旧实现按数组顺序遍历、遇到 top>OFFSET 就 break，
  // 于是点⑧「行业赛道」高亮却停在④「指标」。按实际位置排序后对任何数组顺序都免疫。
  function syncActive() {
    // 点击意图锁生效期内：直接高亮用户点的那一项，忽略滚动位置判定（见 _navClickLock 注释）。
    if (_navClickLock.id && Date.now() < _navClickLock.until && map[_navClickLock.id]) {
      links.forEach(l => l.classList.remove('active'));
      map[_navClickLock.id].classList.add('active');
      return;
    }
    const present = [];
    for (let i = 0; i < items.length; i++) {
      const el = document.getElementById(items[i][0]);
      if (!el) continue;
      present.push({ id: items[i][0], top: rectTopOf(el) });
    }
    if (!present.length) return;
    present.sort(function (a, b) { return a.top - b.top; }); // 视口坐标升序 = 真实阅读顺序
    let activeId = present[0].id;
    for (let i = 0; i < present.length; i++) {
      if (present[i].top <= OFFSET) activeId = present[i].id;
      else break; // 已排序 → top 单调递增，首个越线即可停
    }
    // 滚到容器底部：强制最后一段高亮（末段顶可能永远在阈值线下，否则滚到底也不亮）。
    try {
      const sTop = (scroller === window)
        ? (window.pageYOffset || (document.documentElement && document.documentElement.scrollTop) || 0)
        : (scroller.scrollTop || 0);
      const sHeight = (scroller === window)
        ? (document.documentElement ? document.documentElement.scrollHeight || 0 : 0)
        : (scroller.scrollHeight || 0);
      const sClient = (scroller === window)
        ? (window.innerHeight || 0)
        : (scroller.clientHeight || 0);
      // 仅在确有可滚动余量时才判定触底（沙箱/无布局环境 scrollHeight==clientHeight 跳过）。
      if (sHeight > sClient + 1 && (sHeight - (sTop + sClient)) <= 2) {
        activeId = present[present.length - 1].id; // 页面最末一段（按实际位置，非数组末位）
      }
    } catch (e) {}
    if (!activeId) activeId = present[0].id;
    links.forEach(l => l.classList.remove('active'));
    const a = activeId && map[activeId];
    if (a) a.classList.add('active');
  }

  let ticking = false;
  function onScroll() {
    if (ticking) return;
    ticking = true;
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(function () { syncActive(); ticking = false; });
    } else {
      syncActive();
      ticking = false;
    }
  }

  // 双重保险：直接监听真实滚动容器 + document 捕获阶段（捕获任意嵌套滚动源）。
  // 前两次分别用 IO(rootMargin) 与假设 root 均因滚动根判定偏差而不触发，高亮焊死；
  // 本方案不依赖 root 判定、用视口坐标 getBoundingClientRect 统一判定，且监听直接挂在
  // 真实容器上 → 高亮稳定跟随屏幕观看位置。
  if (scroller === window) {
    if (typeof window.addEventListener === 'function') window.addEventListener('scroll', onScroll, { passive: true });
  } else {
    if (typeof scroller.addEventListener === 'function') scroller.addEventListener('scroll', onScroll, { passive: true });
    // 兜底：任意嵌套滚动源（如容器内更深的滚动元素）经捕获阶段被 document 捕获。
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('scroll', onScroll, true);
    }
  }
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('resize', onScroll);
  }
  // 进入面板立即同步一次（高亮首项，且 scrollTop 已被 showDetailPane 归零）。
  try { syncActive(); } catch (e) {}

  // 页面内段落序号（呼应顶部菜单）。fund 的 8 个大段已手写 .fund-seg-n（numberizeSections
  // 内部会因检出 .fund-seg-n 而跳过），此处对 fund 同样调用，是为了给夹在段内的 4 张子卡
  // （③国内外 / ⑥行业景气 / ⑩财报体检 / ⑪同业对比）补上序号，使页面 ①-⑫ 与顶部菜单完全呼应。
  try { numberizeSections(items); } catch (e) {}

  _navSpyCleanup = function () {
    if (scroller !== window && scroller.removeEventListener) {
      try { scroller.removeEventListener('scroll', onScroll); } catch (e) {}
    }
    if (typeof window !== 'undefined') {
      try { window.removeEventListener('scroll', onScroll); } catch (e) {}
      try { window.removeEventListener('resize', onScroll); } catch (e) {}
    }
    if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
      try { document.removeEventListener('scroll', onScroll, true); } catch (e) {}
    }
  };
}

// 在页面各 section 标题注入 ① ② ③，与顶部锚点菜单序号呼应（仅非 fund 面板调用；
// fund 已在 HTML 手写 .fund-seg-n）。幂等：已含 .fund-seg-n / .sec-num 的段落跳过，
// 重复调用（切 Tab 回同一面板）不会重复编号。
// 若段落本身没有标题（如 deviationBox / evaluationBox / arrivalRatioBox / 部分 intrinsic 段），
// 则用顶部菜单同名标签生成一个 .section-title（带序号），既补齐缺失的段标题，
// 又让页面内 ①② 与顶部锚点菜单一一呼应（用户明确要求"像基本面一样"）。
const _SEC_NUMS = ['①','②','③','④','⑤','⑥','⑦','⑧','⑨','⑩','⑪','⑫'];
function numberizeSections(items) {
  items.forEach(function (it, idx) {
    const id = it[0], label = it[1];
    const sec = document.getElementById(id);
    if (!sec) return;
    if (sec.querySelector('.fund-seg-n, .sec-num')) return; // 已编号（含上一次 re-init）→ 跳过
    const num = _SEC_NUMS[idx] || '';
    const h = sec.querySelector('.section-title, .card-title, .panel-card-title, h2, h3, h4');
    if (h) {
      // 段落已有标题 → 序号直接挂到标题前
      const span = document.createElement('span');
      span.className = 'sec-num';
      span.textContent = num;
      h.insertBefore(span, h.firstChild);
    } else {
      // 段落无显式标题 → 用顶部菜单同名标签生成一个 .section-title，带序号
      const hdr = document.createElement('div');
      hdr.className = 'section-title';
      const span = document.createElement('span');
      span.className = 'sec-num';
      span.textContent = num;
      hdr.appendChild(span);
      hdr.appendChild(document.createTextNode(label || ''));
      sec.insertBefore(hdr, sec.firstChild);
    }
  });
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
// 内在估值：静态面板（与 trade 同为静态 pane），聚合框架估值方法（六关/内在价值/SOTP/估值色带/数据可信度）。
// 与 trade 明确分区：本 Tab 只展示"成熟估值方式给出的价值参考"，不含用户的个人买卖设置。
registerDetailTab('intrinsic', '内在估值', null);

function wrapDetailTabs(s) {
  const mainEl = document.getElementById('mainContent');
  if (!mainEl) return;
  // 按 Tab 分组提取：个人设置(trade) 与 框架估值(intrinsic)
  const tradeC = mainEl.querySelector('#tradeContent');
  const intrC = mainEl.querySelector('#intrinsicContent');
  const tradeHTML = tradeC ? tradeC.innerHTML : '';
  const intrHTML = intrC ? intrC.innerHTML : '';
  const tabBar = DETAIL_TABS.map(t => {
    const cls = 'detail-tab-btn' + (t.key === currentDetailTab ? ' active' : '');
    return '<div class="' + cls + '" data-tab="' + t.key + '" onclick="switchDetailTab(\'' + t.key + '\')">' + t.label + '</div>';
  }).join('');
  let panes = '<div id="tab-trade" class="detail-tab-pane">' + tradeHTML + '</div>';
  DETAIL_TABS.forEach(t => {
    if (t.key === 'trade') return;
    if (t.key === 'intrinsic') panes += '<div id="tab-intrinsic" class="detail-tab-pane">' + intrHTML + '</div>';
    else panes += '<div id="tab-' + t.key + '" class="detail-tab-pane"></div>';
  });
  mainEl.innerHTML = '<nav class="detail-nav" id="detailNav"></nav>' + '<div id="detailTabBar">' + tabBar + '</div>' + panes;
  // 把「买卖测算」的个人 SOTP 情景测算（未来分部估值价设置）并入 trade Tab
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
  // 导航策略：买卖测算 / 内在估值使用共享的 #detailNav（这两个面板自身没有独立 nav）；
  // 技术面 / 基本面 / 情绪面在各自面板内自建 nav（techNav / fundNav / sentNav）并自行调用
  // initDetailNavSpy。若在这里仍对它们改写 #detailNav，会因 initDetailNavSpy 开头的
  // _navSpyCleanup() 把面板自建 nav 刚挂上的监听清掉，导致"菜单出现但不跟随屏幕"。
  // 故仅 trade/intrinsic 走共享 #detailNav，其余 Tab 隐藏空 #detailNav、由面板 nav 接管。
  const useSharedNav = (tab === 'trade' || tab === 'intrinsic');
  const nav = document.getElementById('detailNav');
  if (nav) {
    if (useSharedNav) {
      const navItems = (tab === 'intrinsic') ? intrinsicNavItems : tradeNavItems;
      const nums = ['①','②','③','④','⑤','⑥','⑦','⑧','⑨','⑩','⑪','⑫'];
      nav.innerHTML = navItems.map(([id, label], idx) =>
        '<a href="javascript:void(0)" data-target="' + id + '" onclick="scrollToSection(\'' + id + '\')">' + (nums[idx] || '') + label + '</a>'
      ).join('');
      nav.style.display = '';
      initDetailNavSpy('detailNav', navItems);
    } else {
      // 非共享 Tab：隐藏空 #detailNav（面板自建 nav 已接管），避免空固定条占位挡住内容。
      nav.innerHTML = '';
      nav.style.display = 'none';
    }
  }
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
  // 注意：不再强制重置 currentDetailTab。currentDetailTab 已在文件顶部初始化为 'trade'，
  // 并由 switchDetailTab() 在用户手动切 Tab 时更新。因此：首次打开 → trade，
  // 之后通过侧边栏切换个股 → 保留用户当前正在看的页卡（如情绪面/内在估值等）。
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

  el.innerHTML = `
    <div id="tradeContent" style="display:contents">
    <button class="refresh-btn" id="refreshBtnDetail" onclick="refreshAllStockData()">🔄 刷新行情</button>${helpQ('刷新行情', '仅更新<b>实时股价、涨跌幅、PE/PB、市值</b>。数据源：腾讯财经行情接口（qt.gtimg.cn），浏览器直接拉取，<b>无需后端</b>。不会更新 K线、历史分红、年度财报、六关护城河——这些需点「获取/更新完整数据」（需先启动 data_server.py）。<span class="hp-note">刷新结果写入本地缓存；file:// 直接打开时重启可能不保留，建议用 http://localhost 访问或「导出数据」。</span>')}
    <button class="refresh-btn" id="fetchFullBtn" style="background:#27ae60;margin-left:4px" onclick="fetchFullData('${s.id}','${s.code}','${s.market}','${s.name}')">${s.has_full_data ? '🔄 更新完整数据' : '📊 获取完整数据'}</button>${helpQ('获取完整数据', '通过本地后端 <b>data_server.py</b> 抓取<b>该个股</b>：5 年 K线、历史分红、年度财报（营收/净利）、六关护城河指标，并写入本地缓存。<b>需先在终端运行</b> <code>python data_server.py 8090</code> 启动后端，否则提示「获取失败」。<span class="hp-note">若该股暂无真实财报，相关字段显示「不适用」（不编造假数据）。</span>')}
    <button class="refresh-btn" style="background:#2f7ed8;margin-left:4px" onclick="showNotes('${s.symbol}')">📝 笔记(${getNoteCountForStock(s.symbol)})</button>
    <button class="refresh-btn" style="background:#16a085;margin-left:4px" onclick="openStockNoteDrawer('${s.symbol}')">📒 全部笔记(${getNoteCountForStock(s.symbol)})</button>
    <button class="refresh-btn" style="background:#8e44ad;margin-left:4px" onclick="openStockTagEditor('${s.symbol}')">🏷 标签(${getTagsForStock(s.symbol).length})</button>

    <!-- Header -->
    <div class="detail-header">
      <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap">
        <h2>${s.name}</h2>
        <span class="symbol">${s.symbol}</span>
        <span id="detailTags" class="detail-tags"></span>
        ${'' /* 个股来源（内置/自选）不再做视觉区分 */}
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

    

    <!-- Buy/Sell Price Setting -->
    <div class="price-grid" id="priceGrid">
      <div class="section-title" style="grid-column:1/-1">买卖设定</div>
      ${renderPriceCard(s, 'buy')}
      ${renderPriceCard(s, 'sell')}
    </div>
    
    <!-- Deviation -->
    <div class="deviation-box" id="deviationBox"></div>
    
    <!-- Evaluation (merged: arrival ratio + Kelly) -->
    <div class="section-box" id="evaluationBox"></div>
    
    <!-- Historical Price Contact Ratio -->
    <div class="section-box" id="arrivalRatioBox"></div>
    
    </div><!-- /tradeContent -->
    <div id="intrinsicContent" style="display:contents">
    <div class="detail-group">
      <div class="detail-group-h">综合估值层 <span class="gh-sub">数据状态 → 质量闸 → 综合内在价值</span></div>
      <div id="dataStatusBox" class="section-box" style="margin-bottom:12px"></div>
      <div class="section-box" id="masterValueBox"></div>
      <div class="section-box" id="intrinsicValueBox" style="margin-bottom:12px"></div>
      <div class="section-box" id="investmentFactorsBox" style="margin-bottom:12px"></div>
    </div>
    <div class="detail-group">
      <div class="detail-group-h">分项估值层 <span class="gh-sub">财报估值 → PEG/PE → SOTP → 估值色带</span></div>
      <div class="section-box" id="reportValuationBox" style="margin-bottom:12px"></div>
      <div class="section-box" id="bizStructureBox" style="margin-bottom:12px"></div>
      <div id="peValuationBox" class="section-box" style="margin-bottom:12px"></div>
      <div class="section-box" id="sotpBox" style="margin-bottom:12px"></div>
      <div id="valuationRangeBox" class="section-box" style="margin-bottom:12px"></div>
    </div>
    <div class="detail-group">
      <div class="detail-group-h">可信度层 <span class="gh-sub">数据年份 / 来源标注</span></div>
      <div id="provenanceBox" class="section-box" style="margin-bottom:12px"></div>
    </div>
    </div><!-- /intrinsicContent -->

  `;

  updateCalculations(s);
  updateReportValuation(s);
  // 核心业务结构与增长概览（js/business_structure.js，只读展示）
  if (typeof renderBusinessStructure === 'function') renderBusinessStructure(s);
  rsRenderModules(s);
  renderDetailTags(s.symbol);
  wrapDetailTabs(s); // 把买卖测算/内在估值内容包进 Tab 框架（trade/intrinsic 静态；tech/fund/sent 惰性渲染）
  // 上下文笔记：在静态盒子（估值 / 买卖测算等）标题注入徽标 + 写笔记入口
  setTimeout(function () { noteDecorateDetailStatic(); }, 0);
  // 板块说明：在静态盒子标题注入「📖 说明」入口（与写笔记并排）
  setTimeout(function () { decorateSectionExplainDetailStatic(); }, 0);
}

function renderDetailTags(symbol) {
  const el = document.getElementById('detailTags');
  if (!el) return;
  const tags = (typeof getTagsForStock === 'function') ? getTagsForStock(symbol) : [];
  el.innerHTML = tags.length
    ? '<span class="detail-tag-label">标签：</span>' + tags.map(function (t) {
        return '<span class="detail-tag-chip" data-tag="' + noteEscape(t) + '" onclick="setTagFilter(this.getAttribute(\'data-tag\'))" title="按此标签筛选">' + noteEscape(t) + '</span>';
      }).join('')
    : '<span class="detail-tag-empty">（无标签，点上方 🏷 添加）</span>';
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
        <span class="data-age ${age.cls}" style="margin-left:8px;font-size:11px">${age.text}</span>${(typeof noteCardContextHTML === 'function') ? noteCardContextHTML('detail', s.symbol, isBuy ? 'detail:priceBuy' : 'detail:priceSell') : ''}${(typeof getSectionExplainBtnHTML === 'function') ? getSectionExplainBtnHTML('buysell') : ''}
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
  const price = (isBuy ? s.buy_price : s.sell_price);
  const priceTxt = (price != null && isFinite(price)) ? Number(price).toFixed(2) : '';
  const cur = s.currency || '¥';
  switch(mode) {
    case 'direct':
      return {label: `${isBuy ? '买入' : '卖出'}价 (${cur})`, value: priceTxt, step: '0.01'};
    case 'pe':
      return {label: '目标 PE (倍)', value: (s.eps_ttm > 0 && price != null && isFinite(price)) ? (price / s.eps_ttm).toFixed(2) : '0.00', step: '0.1'};
    case 'yield':
      return {label: '目标股息率 (%)', value: (s.dps_ttm > 0 && price != null && price !== 0) ? (s.dps_ttm / price * 100).toFixed(2) : '0.00', step: '0.1'};
    case 'marketcap':
      return {label: '目标总市值 (亿)', value: (price != null && isFinite(price) && s.total_shares_yi) ? (price * s.total_shares_yi).toFixed(2) : '0.00', step: '1'};
    default:
      // 兜底：buy_method/sell_method 缺失或为未知值时回落「直接价格」模式，避免 cfg 为 undefined 触发 cfg.label 崩溃
      return {label: `${isBuy ? '买入' : '卖出'}价 (${cur})`, value: priceTxt, step: '0.01'};
  }
}

function updateInputArea(s, side) {
  const rawMode = side === 'buy' ? s.buy_method : s.sell_method;
  const VALID_MODES = ['direct', 'pe', 'yield', 'marketcap'];
  const mode = VALID_MODES.indexOf(rawMode) >= 0 ? rawMode : 'direct';
  const cfg = getInputConfig(s, side, mode);
  const el = document.getElementById(`${side}-input-area`);
  if (!el || !cfg) return;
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
  // 投资要素5年数据对比（巴菲特6要素：ROIC/净利率/债务倍数/营收增长/利润增长/FCF转换率）
  var ivfBox = document.getElementById('investmentFactorsBox');
  if (ivfBox) {
    try {
      if (typeof renderInvestmentFactorsCard === 'function') {
        ivfBox.innerHTML = renderInvestmentFactorsCard(s);
      } else {
        ivfBox.innerHTML = '<div class="panel-card"><div class="panel-card-title">投资要素 · 5年数据对比</div><div class="placeholder-empty">intrinsic.js 未加载完成（renderInvestmentFactorsCard 未定义），请刷新页面重试</div></div>';
      }
    } catch (e) {
      ivfBox.innerHTML = '<div class="panel-card"><div class="panel-card-title">投资要素 · 5年数据对比</div><div class="placeholder-empty">渲染出错: ' + (e.message || e) + '</div></div>';
    }
  }
  updateReportValuation(s);
  updateSixGateView(s);
  updateSOTP(s);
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

function calcSignalWinRate(s, windowDays) {
  // 信号计数全部按时间窗口裁剪（取最近 windowDays 天）：
  //   买入信号：窗口内日内最低价(lows)从买价上方跌穿买价的次数（discrete cross-unders）
  //   卖出信号：窗口内日内最高价(highs)从卖价下方涨破卖价的次数（discrete cross-overs）
  //   「到达」= 日内价格触碰到目标（非仅收盘价），故优先用 lows/highs，缺则回落 closes
  //   成功到达：买入信号之后，窗口内（或信号后 windowDays 内，以宽者为准）出现卖出信号的次数
  //   平均恢复：每次"成功到达"的买入信号到其后第一次卖出信号的天数平均
  // 这修复了原版"holdDays 只影响恢复判定、不影响信号计数 → 4 窗口同值"的 bug。
  if (!s.price_history || !s.price_history.closes || !s.price_history.dates
      || s.buy_price == null || s.sell_price == null
      || s.buy_price <= 0 || s.sell_price <= 0) {
    return { signals: 0, sellSignals: 0, wins: 0, winRate: 0, avgRecoveryDays: -1, recoverySamples: 0 };
  }
  
  const ph = s.price_history;
  const closes = ph.closes;
  const dates = ph.dates;
  const buyP = s.buy_price;
  const sellP = s.sell_price;
  // 「到达」指日内价格触碰到目标：买入信号看最低价(lows)是否 ≤ 买价，
  // 卖出信号看最高价(highs)是否 ≥ 卖价；缺 lows/highs 时回落收盘价(closes)。
  const buySeries = (Array.isArray(ph.lows) && ph.lows.length === closes.length) ? ph.lows : closes;
  const sellSeries = (Array.isArray(ph.highs) && ph.highs.length === closes.length) ? ph.highs : closes;
  const todayStr = dates[dates.length - 1];
  const today = new Date(todayStr);
  const cutoff = new Date(today);
  cutoff.setDate(cutoff.getDate() - windowDays);
  const cutoffStr = cutoff.toISOString().split('T')[0];
  
  // 1) 收集窗口内日期对应的原始数组下标（保留前一交易日以便计算 cross 事件）
  const winIdx = [];
  for (let i = 0; i < dates.length; i++) {
    if (dates[i] >= cutoffStr && dates[i] <= todayStr) winIdx.push(i);
  }
  if (winIdx.length < 2) {
    return { signals: 0, sellSignals: 0, wins: 0, winRate: 0, avgRecoveryDays: -1, recoverySamples: 0 };
  }
  
  // 2) 离散买入信号（跌穿 buyP）：用日内最低价序列判断"到达"
  const buyHits = [];
  for (let k = 0; k < winIdx.length; k++) {
    const i = winIdx[k];
    const prev = i - 1;
    if (prev < 0) continue;
    if (buySeries[prev] > buyP && buySeries[i] <= buyP) buyHits.push(i);
  }
  
  // 3) 离散卖出信号（涨破 sellP）：对称逻辑，用日内最高价序列
  const sellHits = [];
  for (let k = 0; k < winIdx.length; k++) {
    const i = winIdx[k];
    const prev = i - 1;
    if (prev < 0) continue;
    if (sellSeries[prev] < sellP && sellSeries[i] >= sellP) sellHits.push(i);
  }
  
  // 4) 配对：每次买入信号后,窗口内出现首次卖出信号即记"成功到达"，
  //    上限 = 信号日后 windowDays（与该行窗口同宽,避免 3 年窗口吞掉 6 月窗口看不到的快速反弹）
  const recoveryDays = [];
  for (let bi = 0; bi < buyHits.length; bi++) {
    const biDate = new Date(dates[buyHits[bi]]);
    const biCutoff = new Date(biDate);
    biCutoff.setDate(biCutoff.getDate() + windowDays);
    for (let si = 0; si < sellHits.length; si++) {
      if (sellHits[si] <= buyHits[bi]) continue;
      const sellDate = new Date(dates[sellHits[si]]);
      if (sellDate > biCutoff) break; // sellHits 是按时间有序的,后续只会更远
      const days = Math.round((sellDate - biDate) / 86400000);
      if (days >= 0) recoveryDays.push(days);
      break;
    }
  }
  
  const signals = buyHits.length;
  const sellSignals = sellHits.length;
  const wins = recoveryDays.length;
  return {
    signals: signals,
    sellSignals: sellSignals,
    wins: wins,
    winRate: signals > 0 ? wins / signals * 100 : 0,
    avgRecoveryDays: recoveryDays.length > 0
      ? Math.round(recoveryDays.reduce((a, b) => a + b, 0) / recoveryDays.length)
      : -1,
    recoverySamples: recoveryDays.length
  };
}

function calcArrivalRatio(s, windowDays) {
  // 历史价格到达分布（天数占比）：统计窗口内「日内最低价 ≤ 买价」/「日内最高价 ≥ 卖价」的交易天数及占比。
  // 优先用 lows/highs 判断"到达"，缺则回落 closes。
  if (!s.price_history || !s.price_history.closes) {
    return { buyPct: -1, sellPct: -1, total: 0, avgReboundDays: -1 };
  }
  const ph = s.price_history;
  const closes = ph.closes;
  const dates = ph.dates;
  const buyP = s.buy_price;
  const sellP = s.sell_price;
  // 「到达」指日内价格触碰到目标：买入信号看最低价(lows)是否 ≤ 买价，
  // 卖出信号看最高价(highs)是否 ≥ 卖价；缺 lows/highs 时回落收盘价(closes)。
  const buySeries = (Array.isArray(ph.lows) && ph.lows.length === closes.length) ? ph.lows : closes;
  const sellSeries = (Array.isArray(ph.highs) && ph.highs.length === closes.length) ? ph.highs : closes;
  const todayStr = dates[dates.length - 1];
  const today = new Date(todayStr);
  const cutoff = new Date(today);
  cutoff.setDate(cutoff.getDate() - windowDays);
  const cutoffStr = cutoff.toISOString().split('T')[0];
  
  let total = 0, buyCount = 0, sellCount = 0;
  for (let i = 0; i < dates.length; i++) {
    if (dates[i] < cutoffStr || dates[i] > todayStr) continue;
    total++;
    if (buySeries[i] <= buyP) buyCount++;
    if (sellSeries[i] >= sellP) sellCount++;
  }
  
  // rebound: simple count of cross-unders that recovered
  let reboundSamples = 0, reboundDaysSum = 0;
  let wasAboveBuy = true;
  for (let i = 0; i < dates.length; i++) {
    if (dates[i] < cutoffStr || dates[i] > todayStr) continue;
    if (buySeries[i] <= buyP && wasAboveBuy) {
      wasAboveBuy = false;
      for (let j = i + 1; j < closes.length; j++) {
        if (sellSeries[j] >= sellP) {
          const dd = Math.round((new Date(dates[j]) - new Date(dates[i])) / 86400000);
          if (dd <= windowDays) { reboundSamples++; reboundDaysSum += dd; }
          break;
        }
        if (closes[j] > buyP) { wasAboveBuy = true; break; }
      }
    } else if (buySeries[i] > buyP) {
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
  
  // 6 列：持有期 / 买入信号 / 卖出信号 / 成功到达 / 胜率 / 平均恢复
  // - 买入信号：窗口内股价跌穿买入价的次数（discrete cross-unders,窗口化）
  // - 卖出信号：窗口内股价涨破卖出价的次数（discrete cross-overs,新增）
  // - 成功到达：买入信号中,后续出现卖出信号的次数（配对数）
  // - 胜率：成功到达 / 买入信号（仅作辅助参考,信号过少时噪声大）
  // - 平均恢复：成功配对中,买入信号→其后卖出信号的天数差平均
  const rows = holds.map((h, idx) => {
    const r = signalResults[idx];
    const hasBuy = r.signals > 0;
    const wr = hasBuy ? r.winRate : 0;
    const recovery = r.avgRecoveryDays > 0 ? r.avgRecoveryDays + '天' : '—';
    
    return '<tr>' +
      '<td>' + h.label + '</td>' +
      '<td class="num">' + r.signals + '次</td>' +
      '<td class="num">' + r.sellSignals + '次</td>' +
      '<td class="num">' + (hasBuy ? r.wins + '次' : '—') + '</td>' +
      '<td class="num"><span class="' + (wr >= 30 ? 'up' : wr >= 10 ? 'flat' : 'down') + '">' + (hasBuy ? wr.toFixed(0) + '%' : 'N/A') + '</span></td>' +
      '<td class="num">' + recovery + '</td>' +
      '</tr>';
  }).join('');
  
  // 3yr Kelly（基于窗口化信号数）
  const wr3yr = signalResults[3].winRate;
  const sellSignals3yr = signalResults[3].sellSignals;
  const kelly = calcKellyPosition(wr3yr, odds, signalResults[3].signals);
  
  const el = document.getElementById('evaluationBox');
  el.innerHTML =
    '<div class="section-title">价值评估参考（窗口化离散信号）</div>' +
    '<table class="eval-table"><thead><tr>' +
      '<th>持有期</th><th class="num">买入信号</th><th class="num">卖出信号</th><th class="num">成功到达</th><th class="num">胜率</th><th class="num">平均恢复</th>' +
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
      '<strong>核心方法论</strong>：对过去 N 个月/年的历史 K 线,统计"股价从买入价上方跌穿买入价"（买入信号）和"股价从卖出价下方涨破卖出价"（卖出信号）的次数;再配对每个买入信号与其后第一次卖出信号,得到成功到达次数与平均恢复天数。窗口越大 → 样本越多但越旧,反映"按当前买卖价长期看历史会怎样"。' +
    '</div>' +
    (buyP > (s.current_price || 0)
      ? '<div class="note" style="color:#c62828">⚠️ 买入价 ' + buyP.toFixed(2) + ' 高于当前价 ' + (s.current_price || 0).toFixed(2) + '，安全边际为负，回测胜率不反映真实下行风险，请谨慎。</div>'
      : '') +
    (sellSignals3yr === 0 && isValid
      ? '<div class="note" style="color:#c62828">⚠️ 过去 3 年内从未涨到卖出价 ' + sellP.toFixed(2) + ',该目标过于乐观,胜率统计无意义。</div>'
      : '') +
    '<div class="note">信号数过少(＜5)时胜率统计意义有限。窗口越长 → 覆盖越广但对近期定价参考越弱。综合评估以1年为主、3年为长期背书。</div>';
}
