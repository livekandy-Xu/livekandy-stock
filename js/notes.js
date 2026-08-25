// ============= 笔记模块 (Notes) =============
// 笔记可归类为：具体股票 / 大势判断 / 投资感想。
// 选「具体股票」时可附加 买 / 卖 标签用于记录买卖点。
// 持久化：localStorage 键 stockinsight_notes → 笔记对象数组。
// 导出/导入：随数据备份文件一起迁移（见 data.js buildExportPayload）。

const NOTE_TYPE_STOCK = 'stock';
const NOTE_TYPE_MARKET = 'market';   // 大势判断
const NOTE_TYPE_THOUGHT = 'thought'; // 投资感想
const NOTE_TYPE_TRACKING = 'tracking'; // 跟踪清单（事件追踪面板用户自建的待验证命题）
const NOTE_TAG_BUY = 'buy';
const NOTE_TAG_SELL = 'sell';
const NOTE_STORE_KEY = 'stockinsight_notes';

// 模块枚举（唯一真相源）：卡片/入口 → 模块键 → 跳转路由。
// 仅在此处定义，禁止各 panel 自行硬编码键名。
const NOTE_MODULES = {
  valuation: '估值', buysell: '买卖测算', tech: '技术面', holders: '股东结构',
  fundamental: '基本面', sixgate: '六关', sotp: 'SOTP', sentiment: '情绪面',
  policy: '政策分析', us_policy: '美国政策', macro: '宏观经济', macro_growth: '宏观增长',
  observe: '观察指标', buffett: '巴菲特指数', marketMargin: 'A股融资融券', celebrity: '财经名人', overview: '六关总览', global: '全局'
};
// 跳转路由：module -> {fn, tab?, section?, arg?}
const NOTE_MODULE_JUMP = {
  valuation:    { fn: 'showDetail', tab: 'intrinsic', section: 'intrinsicValueBox' },
  buysell:      { fn: 'showDetail', tab: 'trade' },
  tech:         { fn: 'showDetail', tab: 'tech' },
  holders:      { fn: 'showDetail', tab: 'tech', section: 'holderStructBox' },
  fundamental:  { fn: 'showDetail', tab: 'fund' },
  sixgate:      { fn: 'showDetail', tab: 'fund', section: 'fundSixgate' },
  sotp:         { fn: 'showDetail', tab: 'intrinsic', section: 'sotpBox' },
  sentiment:    { fn: 'showDetail', tab: 'sent' },
  us_policy:    { fn: 'showUSPolicy' },
  macro:        { fn: 'showMacro' },
  macro_growth: { fn: 'showMacro', arg: 'china' },
  observe:      { fn: 'showMacro', arg: 'observe' },
  buffett:      { fn: 'showMacro', arg: 'observe' },
  marketMargin: { fn: 'showMacro', arg: 'observe' },
  celebrity:    { fn: 'showCelebrity' },
  overview:     { fn: 'showHomeOverview' }, // list.js overview 模式入口（设计文档误写为 showOverview）
  global:       { fn: 'showNotes' }
};
// 无个股归属的「全局模块」（写笔记时 type 判定为 market）
const GLOBAL_MODULES = ['macro', 'macro_growth', 'observe', 'buffett', 'marketMargin', 'us_policy', 'celebrity', 'overview'];

// ============= 卡片级 cardKey 注册表（T1·B 清单全量覆盖） =============
// cardKey = module:cardShortName（如 "tech:momentum"）。写卡片级笔记时把当前 cardKey 写入 note.cardId。
// NOTE_CARD_KEYS：cardKey → 卡片中文短名（用于抽屉标题「📝 {moduleLabel} · {cardLabel}」与一致性校验）。
const NOTE_CARD_KEYS = {
  'tech:momentum': '动量因子', 'tech:signal': '技术方向', 'tech:capital': '买卖资金',
  'tech:priceFund': '价格 vs 营收/净利', 'tech:priceIndustry': '价格 vs 行业/通胀',
  'tech:pe': 'PE 历史', 'tech:holders': '股东结构', 'tech:monthlyMini': '月度迷你',
  'tech:kpi': 'KPI 速览', 'tech:margin': '融资融券',
  'sent:news': '新闻量', 'sent:research': '研报跟踪', 'sent:overview': '情绪概览',
  'sent:industry': '行业情绪', 'sent:heat': '热度总览',
  'fund:overview': '公司概况', 'fund:ratios': '关键财务', 'fund:dividend': '分红回报',
  'fund:quarterly': '财报跟踪', 'fund:valuation': '核心估值', 'fund:equity': '股东权益',
  'fund:efficiency': '经营效率',   'fund:holders': '财务趋势',
  'marketMargin:main': 'A股融资融券余额',
  'detail:valuation': '内在估值', 'detail:trade': '买卖测算', 'detail:priceBuy': '买入价设定',
  'detail:priceSell': '卖出价设定', 'detail:eval': '买卖评估',
  'buysell:sotp': 'SOTP 分部估值', 'sixgate': '六关质量',
  'fund:bizStructure': '核心业务结构', 'fund:earnings': '财报体检', 'fund:peers': '同业对比',
  'fund:sellside': '卖方研究', 'fund:reportNotes': '财报研报点评', 'fund:fcf': '自由现金流',
  'fund:ratios': '关键财务', 'fund:industry': '行业赛道',
  'sent:turnover': '换手率热度', 'sent:overview': '情绪概览'
};
// 卡片 DOM id → { card: cardKey, mod: 模块说明按钮所用 SECTION_EXPLAIN 键 }
// 用于 noteDecorateDetailTab / noteDecorateDetailStatic 自动注入卡片级徽标（含 cardId）。
const NOTE_CARD_ID_MAP = {
  'momentumCard': { card: 'tech:momentum', mod: 'tech' },
  'techCapital': { card: 'tech:capital', mod: 'tech' },
  'techSignals': { card: 'tech:signal', mod: 'tech' },
  'techPriceFund': { card: 'tech:priceFund', mod: 'tech' },
  'techPriceInd': { card: 'tech:priceIndustry', mod: 'tech' },
  'kpiStripBox': { card: 'tech:kpi', mod: 'tech' },
  'monthlyMiniBox': { card: 'tech:monthlyMini', mod: 'tech' },
  'techPeBox': { card: 'tech:pe', mod: 'tech' },
  'holderStructBox': { card: 'tech:holders', mod: 'tech' },
  'marginBox': { card: 'tech:margin', mod: 'tech' },
  'sentNewsModule': { card: 'sent:news', mod: 'sentiment' },
  'sentHeat': { card: 'sent:heat', mod: 'sentiment' },
  'fundOverview': { card: 'fund:overview', mod: 'fundamental' },
  'fundValuation': { card: 'fund:valuation', mod: 'fundamental' },
  'fundDividend': { card: 'fund:dividend', mod: 'fundamental' },
  'fundQuarterlyTrack': { card: 'fund:quarterly', mod: 'fundamental' },
  'fundMetrics': { card: 'fund:ratios', mod: 'fundamental' },
  'intrinsicValueBox': { card: 'detail:valuation', mod: 'valuation' },
  'reportValuationBox': { card: 'detail:valuation', mod: 'valuation' },
  'peValuationBox': { card: 'detail:valuation', mod: 'valuation' },
  'valuationRangeBox': { card: 'detail:valuation', mod: 'valuation' },
  'provenanceBox': { card: 'detail:valuation', mod: 'valuation' },
  'sotpBox': { card: 'buysell:sotp', mod: 'buysell' },
  'evaluationBox': { card: 'detail:eval', mod: 'buysell' },
  'deviationBox': { card: 'detail:trade', mod: 'buysell' },
  'arrivalRatioBox': { card: 'detail:trade', mod: 'buysell' },
  'priceGrid': { card: 'detail:trade', mod: 'buysell' },
  'masterValueBox': { card: 'sixgate', mod: 'sixgate' },
  'bizStructureBox': { card: 'fund:bizStructure', mod: 'fundamental' },
  'fundProfitQuality': { card: 'fund:ratios', mod: 'fundamental' },
  'fundIndustryCard': { card: 'fund:industry', mod: 'fundamental' },
  'peerCompareBox': { card: 'fund:peers', mod: 'fundamental' },
  'sellsideBox': { card: 'fund:sellside', mod: 'fundamental' },
  'reportNotesBox': { card: 'fund:reportNotes', mod: 'fundamental' },
  'freeCashFlowBox': { card: 'fund:fcf', mod: 'fundamental' },
  'earningsCheckBox': { card: 'fund:earnings', mod: 'fundamental' },
  'sentTurnover5y': { card: 'sent:turnover', mod: 'sentiment' },
  'sentRadar': { card: 'sent:overview', mod: 'sentiment' }
};

// 编辑器/筛选运行时状态（单脚本闭包内持久）
let noteEditor = { id: null, type: NOTE_TYPE_STOCK, module: '', symbol: null, tag: null, tags: [], cardId: '', _content: '' };
let currentNotesFilter = '__all__';   // __all__ | market | thought | <symbol>
let currentNotesModuleFilter = '__all__'; // __all__ | global | 具体模块键
let currentNotesKeyword = '';         // 集中页搜索关键字
let notesReturnTo = null;             // 从个股详情进入时，返回目标股 id

// ---------- 持久化 ----------
function loadNotes() {
  try {
    const raw = stateGet(NOTE_STORE_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr : [];
  } catch (e) { return []; }
}

function saveNotes(notes) {
  try {
    stateSet(NOTE_STORE_KEY, JSON.stringify(notes || []));
    return true;
  } catch (e) { return false; }
}

function getNoteCountForStock(symbol) {
  if (!symbol) return 0;
  return loadNotes().filter(n => n.type === NOTE_TYPE_STOCK && n.symbol === symbol).length;
}

// T1：返回某只股票的全部笔记（跨所有板块/卡片聚合），按 updatedAt 倒序。
// 用于「全部笔记」抽屉——把该股在 tech/fund/sent/global 各处的笔记集中展示。
function filterNotesByStock(symbol) {
  if (!symbol) return [];
  return loadNotes()
    .filter(n => n.type === NOTE_TYPE_STOCK && (n.symbol || '') === symbol)
    .slice()
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

// T1：个股「全部笔记」抽屉——按 cardId 分组（卡片名）展示，点击任意条目跳回原上下文。
let _stockNoteDrawerEl = null;
function openStockNoteDrawer(symbol) {
  closeStockNoteDrawer();
  if (!symbol) return;
  // 股票名（优先 real_data / allStocks）
  let stockName = symbol;
  if (typeof allStocks !== 'undefined' && Array.isArray(allStocks)) {
    const st = allStocks.find(x => x.symbol === symbol);
    if (st && st.name) stockName = st.name;
  }
  const notes = filterNotesByStock(symbol);
  // 按 cardId 分组（无 cardId 归为「未分类」）
  const grouped = {};
  notes.forEach(function (n) {
    const key = n.cardId || '__uncat__';
    (grouped[key] = grouped[key] || []).push(n);
  });

  let bodyHtml;
  if (!notes.length) {
    bodyHtml = '<div class="note-card-drawer-empty">「' + noteEscape(symbol) +
      '」还没有笔记，写下你的第一条判断 ✍️</div>';
  } else {
    // 分组排序：「未分类」沉底，其余按卡片名
    const order = Object.keys(grouped).sort(function (a, b) {
      const au = a === '__uncat__' ? 1 : 0;
      const bu = b === '__uncat__' ? 1 : 0;
      if (au !== bu) return au - bu;
      return a.localeCompare(b);
    });
    bodyHtml = order.map(function (key) {
      const label = (key === '__uncat__') ? '未分类' : (NOTE_CARD_KEYS[key] || key);
      const items = grouped[key].map(function (n) {
        const d = n.updatedAt ? new Date(n.updatedAt) : null;
        const dt = d ? (d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate())) : '';
        const tl = noteTypeLabel(n);
        const tagTxt = n.tag ? (' · ' + (n.tag === NOTE_TAG_BUY ? '买' : '卖')) : '';
        return '<div class="note-card-drawer-item stock-note-item" ' +
          'title="点击跳回原上下文" onclick="noteJumpToContext(\'' + noteEscape(n.id) + '\')">' +
          '<div class="note-card-drawer-meta">' + noteEscape(tl) + tagTxt + (dt ? (' · ' + dt) : '') + '</div>' +
          '<div class="note-card-drawer-body">' + noteEscape(n.content || '').replace(/\n/g, '<br>') + '</div>' +
          '</div>';
      }).join('');
      return '<div class="stock-note-group">' +
        '<div class="stock-note-group-head">' + noteEscape(label) +
        ' <span class="stock-note-group-cnt">' + grouped[key].length + '</span></div>' +
        items + '</div>';
    }).join('');
  }

  const drawer = document.createElement('div');
  drawer.className = 'note-card-drawer stock-note-drawer';
  drawer.id = 'stockNoteDrawer';
  drawer.setAttribute('data-note-symbol', symbol || '');
  drawer.innerHTML =
    '<div class="note-drawer-head">' +
      '<span class="note-drawer-title">📝 ' + noteEscape(symbol) + ' · ' + noteEscape(stockName) +
      ' 全部笔记（' + notes.length + '）</span>' +
      '<span class="note-drawer-close" onclick="closeStockNoteDrawer()">✕</span>' +
    '</div>' +
    '<div class="note-drawer-list" id="stockNoteDrawerList">' + bodyHtml + '</div>' +
    '<div class="note-drawer-compose">' +
      '<button type="button" class="note-inline-save" ' +
        'onclick="noteShowEditor(null, \'' + noteEscape(symbol) + '\')">✍️ 写该股笔记</button>' +
    '</div>';
  document.body.appendChild(drawer);
  _stockNoteDrawerEl = drawer;
  positionCardDrawer(drawer, null);
  setTimeout(function () { document.addEventListener('click', _stockNoteDrawerOutsideClick, true); }, 0);
}

function closeStockNoteDrawer() {
  const d = document.getElementById('stockNoteDrawer');
  if (d) d.remove();
  _stockNoteDrawerEl = null;
  document.removeEventListener('click', _stockNoteDrawerOutsideClick, true);
}

function _stockNoteDrawerOutsideClick(e) {
  const d = document.getElementById('stockNoteDrawer');
  if (!d) return;
  if (d.contains(e.target)) return;
  if (e.target && e.target.closest && e.target.closest('.note-card-badge, .note-card-write')) return;
  closeStockNoteDrawer();
}

// ---------- 上下文查询 / 计数 / 搜索（T01–T02） ----------

// 单条笔记是否命中 (module, symbol) 上下文。
// - 新数据：精确匹配 module；若传 symbol 则再校验 symbol。
// - global 模块：匹配 module==='global' 或（旧数据 module==='' 且 type!=='stock'）。
// - 旧数据 module===''：若为该股笔记按 symbol 命中；否则不命中。
// T34：单条笔记是否命中 (module, symbol) 上下文。
// 修复核心 bug：旧「无 module」分支原先只在 note.type==='stock' 时按 symbol 命中，
// 但对「已打标 module 却不等于查询 module」的笔记（如 module='tech' 被 sentiment 抽屉查询），
// 旧代码会落到该分支误按 symbol 命中 → 跨板块泄漏（看到"该股全部笔记"）。
// 新逻辑：精确匹配 module 才命中；已打标但不属本板块 → 不命中；
// 仅旧数据（无 module）只在查询"未限定"板块（集中页全部/未分类/全局）时命中，不泄漏到具体板块抽屉。
// 单条笔记是否命中 (module, symbol, cardId) 上下文（T1·卡片级粒度）。
// 规则：
//  1) cardId 查询（cardId 非空）：严格按 cardId 命中 + symbol 防串股；不命中则 false。
//     老笔记（cardId 为空）不会进卡片级抽屉，避免再泄漏到其它卡片。
//  2) 板块级查询（cardId 为空）：按 module 命中（含旧数据兼容），与历史行为一致。
//     老笔记（cardId 为空）仅在板块级抽屉兜底显示，不进任何卡片级抽屉。
function noteMatchesContext(note, module, symbol, cardId) {
  if (!note) return false;
  const nm = note.module || '';
  const nc = note.cardId || '';

  // —— T1 跨板块聚合：查询"全部板块(__all__)"且限定了 symbol（无 cardId），
  //    返回该股全部笔记（跨 tech/fund/sent/global 等所有板块），供「全部笔记」抽屉使用。 ——
  if (module === '__all__' && !cardId && symbol && symbol !== '__all__') {
    return (note.type === NOTE_TYPE_STOCK && (note.symbol || '') === symbol);
  }

  // —— 卡片级查询：严格按 cardId 命中 + symbol 防串股 ——
  if (cardId) {
    if (nc !== cardId) return false;                       // 非本卡片（含老笔记无 cardId）→ 不命中
    if (symbol && symbol !== '__all__') {                  // 防串股
      if ((note.symbol || '') !== symbol) return false;
    }
    return true;
  }

  // —— 板块级查询（无 cardId）：按 module 命中 ——
  if (module === 'global') {
    if (nm === 'global') return true;
    if (nm === '') return (note.type || '') !== NOTE_TYPE_STOCK; // 旧全局/市场笔记
    return false;
  }
  if (nm === module) {                       // 精确匹配板块（含带 cardId 的卡片级笔记，板块级抽屉兜底显示）
    if (symbol && symbol !== '__all__') return (note.symbol || '') === symbol;
    return true;
  }
  if (nm === '') {                           // 仅旧数据（无 module）
    // 旧笔记只在该板块查询"未限定"时命中（集中页"全部/未分类/全局"），
    // 不泄漏到某个具体板块的抽屉。
    if (module === '__all__' || module === '' || module === 'global') {
      if (symbol && symbol !== '__all__') return (note.symbol || '') === symbol;
      return (module === 'global') ? ((note.type || '') !== NOTE_TYPE_STOCK) : true;
    }
    return false;
  }
  return false;                              // 已打标但不属本板块 → 不命中
}

// 返回某上下文笔记（按 updatedAt 倒序，含旧数据兼容）。
function filterNotesByContext(module, symbol, cardId) {
  return loadNotes().filter(n => noteMatchesContext(n, module, symbol, cardId)).slice()
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

// 该 (module, symbol[, cardId]) 笔记数（即时计算，无缓存）。
function getNoteCount(module, symbol, cardId) {
  return loadNotes().filter(n => noteMatchesContext(n, module, symbol, cardId)).length;
}

// 关键字搜索（匹配 content + tags + 股票名 + 模块标签 + 类型标签）。
function notesApplySearch(notes, keyword) {
  const kw = (keyword || '').trim().toLowerCase();
  if (!kw) return notes;
  return notes.filter(function (n) {
    const hay = [
      n.content || '',
      n.stockName || '',
      n.symbol || '',
      (n.tags || []).join(' '),
      noteTypeLabel(n),
      (n.module && NOTE_MODULES[n.module]) || ''
    ].join(' ').toLowerCase();
    return hay.indexOf(kw) >= 0;
  });
}

// 按 id 取单条笔记（供跳转/编辑使用）。
function noteGetById(id) {
  if (!id) return null;
  return loadNotes().find(n => n.id === id) || null;
}

// 当前详情页股票 symbol（供卡片注入使用）。
function noteCurrentSymbol() {
  if (typeof currentStockId === 'undefined' || !currentStockId) return '';
  if (typeof allStocks !== 'undefined' && Array.isArray(allStocks)) {
    const st = allStocks.find(x => x.id === currentStockId);
    if (st) return st.symbol || '';
  }
  return '';
}

// 轻量保存时按 (module, symbol) 推断 type。
function noteQuickDetermineType(module, symbol) {
  if (symbol) return NOTE_TYPE_STOCK;
  if (GLOBAL_MODULES.indexOf(module) >= 0) return NOTE_TYPE_MARKET;
  return NOTE_TYPE_THOUGHT;
}

// ---------- 工具 ----------
function pad2(n) { return (n < 10 ? '0' : '') + n; }

function noteEscape(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function noteGenId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

function noteTypeLabel(n) {
  if (n.type === NOTE_TYPE_STOCK) return '📈 ' + (n.stockName || n.symbol || '个股');
  if (n.type === NOTE_TYPE_MARKET) return '🌐 大势判断';
  if (n.type === NOTE_TYPE_TRACKING) return '🎯 跟踪清单';
  return '💡 投资感想';
}

// ---------- 主视图 ----------
// 集中页：支持 股票 / 模块 / 关键字 三维筛选。
// 三档视图：全空→全局全部；仅股→该股全部；股+模块→本上下文。
function showNotes(filterSymbol, filterModule, keyword) {
  homeView = 'notes';
  currentNotesFilter = filterSymbol || '__all__';
  currentNotesModuleFilter = filterModule || '__all__';
  currentNotesKeyword = keyword || '';
  notesReturnTo = (currentNotesFilter && currentNotesFilter !== '__all__' &&
    currentNotesFilter !== NOTE_TYPE_MARKET && currentNotesFilter !== NOTE_TYPE_THOUGHT &&
    typeof currentStockId !== 'undefined' && currentStockId) ? currentStockId : null;
  renderSidebar();
  const el = document.getElementById('mainContent');

  const stocks = (typeof allStocks !== 'undefined' && Array.isArray(allStocks)) ? allStocks : [];
  const stockOpts = stocks.map(s =>
    '<option value="' + s.symbol + '">' + noteEscape(s.name) + '（' + s.symbol + '）</option>'
  ).join('');

  // 模块筛选胶囊（全部 / 全局 / 各模块键）
  const modulePills = ['__all__', 'global'].concat(
    Object.keys(NOTE_MODULES).filter(k => k !== 'global')
  ).map(function (k) {
    const label = k === '__all__' ? '全部' : (NOTE_MODULES[k] || k);
    const active = (currentNotesModuleFilter === k) ? ' active' : '';
    return '<span class="note-mod-pill' + active + '" data-mod="' + k +
      '" onclick="notesApplyModuleFilter(\'' + k + '\')">' + noteEscape(label) + '</span>';
  }).join('');

  el.innerHTML =
    '<div class="list-header">' +
      '<h1>📝 投资笔记</h1>' +
      '<p>记录个股买卖点、大势判断与投资感想 · 支持按股票 / 模块 / 关键字检索</p>' +
      '<button class="back-btn" onclick="noteGoBack()">← 返回</button>' +
      '<button class="refresh-btn" style="background:#27ae60;margin-left:8px" onclick="noteShowEditor(null, currentNotesFilter)">✍️ 写笔记</button>' +
    '</div>' +
    '<div class="note-toolbar">' +
      '<span class="note-filter-label">股票：</span>' +
      '<select class="note-filter-sel" id="noteFilterSel" onchange="notesApplyFilter(this.value)">' +
        '<option value="__all__">全部笔记</option>' +
        '<option value="market">大势判断</option>' +
        '<option value="thought">投资感想</option>' +
        '<option value="tracking">跟踪清单</option>' +
        '<optgroup label="具体股票">' + stockOpts + '</optgroup>' +
      '</select>' +
      '<input type="search" class="note-search-input" id="noteSearchInput" ' +
        'placeholder="搜索内容 / 标签 / 股票..." value="' + noteEscape(currentNotesKeyword) + '" ' +
        'oninput="notesApplySearchInput(this.value)">' +
      '<span id="noteCountLabel" class="note-count"></span>' +
    '</div>' +
    '<div class="note-module-bar">' + modulePills + '</div>' +
    '<div id="notesEditorSlot"></div>' +
    '<div id="notesList"></div>';

  // 进入笔记视图视为新会话：清掉上一次"写笔记"留下的 in-editor 状态
  noteEditor = { id: null, type: NOTE_TYPE_STOCK, module: '', symbol: null, tag: null, tags: [], _content: '' };
  const sel = document.getElementById('noteFilterSel');
  if (sel) sel.value = currentNotesFilter;
  renderNotesList();
}

// 模块胶囊筛选
function notesApplyModuleFilter(val) {
  currentNotesModuleFilter = val || '__all__';
  const pills = document.querySelectorAll('.note-mod-pill');
  if (pills) pills.forEach(function (p) {
    p.classList.toggle('active', p.getAttribute('data-mod') === currentNotesModuleFilter);
  });
  renderNotesList();
}

// 关键字搜索（输入即筛）
function notesApplySearchInput(val) {
  currentNotesKeyword = val || '';
  renderNotesList();
}

function noteGoBack() {
  if (notesReturnTo) {
    showDetail(notesReturnTo);
  } else {
    homeView = 'list';
    renderStockList();
  }
}

function notesApplyFilter(val) {
  currentNotesFilter = val;
  renderNotesList();
}

function renderNotesList() {
  const box = document.getElementById('notesList');
  if (!box) return;

  const all = loadNotes();
  let filtered = all;

  // 1) 股票 / 类型筛选
  const f = currentNotesFilter;
  if (f && f !== '__all__') {
    if (f === NOTE_TYPE_MARKET) filtered = filtered.filter(n => n.type === NOTE_TYPE_MARKET);
    else if (f === NOTE_TYPE_THOUGHT) filtered = filtered.filter(n => n.type === NOTE_TYPE_THOUGHT);
    else if (f === NOTE_TYPE_TRACKING) filtered = filtered.filter(n => n.type === NOTE_TYPE_TRACKING);
    else filtered = filtered.filter(n => n.type === NOTE_TYPE_STOCK && n.symbol === f);
  }

  // 2) 模块筛选
  const m = currentNotesModuleFilter;
  if (m && m !== '__all__') {
    const symCtx = (f && f !== '__all__' && f !== NOTE_TYPE_MARKET && f !== NOTE_TYPE_THOUGHT) ? f : '';
    filtered = filtered.filter(n => noteMatchesContext(n, m, symCtx));
  }

  // 3) 关键字搜索
  filtered = notesApplySearch(filtered, currentNotesKeyword);

  // 排序
  filtered = filtered.slice().sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));

  const cl = document.getElementById('noteCountLabel');
  if (cl) cl.textContent = '共 ' + filtered.length + ' 条';

  if (filtered.length === 0) {
    box.innerHTML = '<div class="note-empty">暂无笔记。点击右上角「✍️ 写笔记」开始记录你的判断。</div>';
    return;
  }
  box.innerHTML = filtered.map(noteCardHTML).join('');
}

function noteCardHTML(n) {
  if (n.type === NOTE_TYPE_TRACKING) return trackCardHTML(n);
  const tagHTML = (n.type === NOTE_TYPE_STOCK && n.tag)
    ? '<span class="note-tag ' + n.tag + '">' + (n.tag === NOTE_TAG_BUY ? '买' : '卖') + '</span>'
    : '';
  const moduleHTML = (n.module && n.module !== '')
    ? '<span class="note-module-badge" title="上下文模块">' + noteEscape(NOTE_MODULES[n.module] || n.module) + '</span>'
    : (n.module === 'global' ? '<span class="note-module-badge">全局</span>' : '');
  const ts = n.updatedAt || n.createdAt || 0;
  const d = new Date(ts);
  const dateStr = isNaN(d.getTime()) ? '' :
    (d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes()));

  return '<div class="note-card">' +
    '<div class="note-card-head">' +
      '<span class="note-type-badge ' + n.type + '">' + noteEscape(noteTypeLabel(n)) + '</span>' +
      moduleHTML +
      tagHTML +
      (dateStr ? '<span class="note-date">' + dateStr + '</span>' : '') +
    '</div>' +
    ((n.tags && n.tags.length) ? '<div class="note-tags">' + n.tags.map(function (t) { return '<span class="note-tag-pill">' + noteEscape(t) + '</span>'; }).join('') + '</div>' : '') +
    '<div class="note-body">' + noteEscape(n.content || '').replace(/\n/g, '<br>') + '</div>' +
    '<div class="note-actions">' +
      '<span class="note-link" onclick="noteShowEditor(\'' + n.id + '\', null)">编辑</span>' +
      '<span class="note-link" onclick="noteJumpToContext(\'' + n.id + '\')">跳转</span>' +
      '<span class="note-link del" onclick="deleteNote(\'' + n.id + '\')">删除</span>' +
    '</div>' +
  '</div>';
}

// 跟踪清单卡片（事件追踪面板用户自建的待验证命题）：结构化展示目标/到期季度/来源/状态
function trackCardHTML(n) {
  const status = n.status || '待验证';
  const statusCls = status === '达成' ? 'green' : (status === '未达成' ? 'red' : 'blue');
  const ts = n.updatedAt || n.createdAt || 0;
  const d = new Date(ts);
  const dateStr = isNaN(d.getTime()) ? '' :
    (d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()));
  const meta = [];
  if (n.target) meta.push('<span class="track-chip">目标 ' + noteEscape(n.target) + '</span>');
  if (n.dueQuarter) meta.push('<span class="track-chip">' + noteEscape(n.dueQuarter) + '</span>');
  if (n.source) meta.push('<span class="track-chip">来源 ' + noteEscape(n.source) + '</span>');
  return '<div class="note-card track-card">' +
    '<div class="note-card-head">' +
      '<span class="note-type-badge tracking">🎯 跟踪清单</span>' +
      (n.stockName ? '<span class="note-module-badge">' + noteEscape(n.stockName) + '</span>' : '') +
      (dateStr ? '<span class="note-date">' + dateStr + '</span>' : '') +
    '</div>' +
    (meta.length ? '<div class="note-tags">' + meta.join('') + '</div>' : '') +
    '<div class="note-body">' + noteEscape(n.content || '').replace(/\n/g, '<br>') + '</div>' +
    '<div class="note-actions">' +
      '<span class="note-link track-status-link ' + statusCls + '" onclick="cycleTrackStatus(\'' + n.id + '\')">状态：' + status + '</span>' +
      '<span class="note-link" onclick="openTrackingEditor(\'' + n.id + '\')">编辑</span>' +
      '<span class="note-link del" onclick="deleteNote(\'' + n.id + '\')">删除</span>' +
    '</div>' +
  '</div>';
}

// ---------- 编辑器 ----------
function noteShowEditor(editId, presetSymbol, presetModule, presetCardId) {
  const notes = loadNotes();
  const editing = editId ? notes.find(n => n.id === editId) : null;
  const isStockSym = (v) => v && v !== '__all__' && v !== NOTE_TYPE_MARKET && v !== NOTE_TYPE_THOUGHT
  && (typeof allStocks === 'undefined' || !Array.isArray(allStocks) || allStocks.some(s => s.symbol === v));

  let targetModule, targetType, targetSymbol, targetCardId;
  if (editing) {
    targetModule = editing.module || '';
    targetType = editing.type;
    targetSymbol = editing.symbol || null;
    targetCardId = editing.cardId || '';
  } else if (presetModule && !(noteEditor && noteEditor._inited === true)) {
    // 从卡片上下文全新打开：按 module 决定 type / symbol
    targetModule = presetModule;
    targetCardId = presetCardId || '';
    const isGlobal = GLOBAL_MODULES.indexOf(presetModule) >= 0;
    if (isGlobal) {
      targetType = NOTE_TYPE_MARKET;
      targetSymbol = null;
    } else if (isStockSym(presetSymbol)) {
      targetType = NOTE_TYPE_STOCK;
      targetSymbol = presetSymbol;
    } else {
      targetType = NOTE_TYPE_STOCK;
      targetSymbol = (typeof allStocks !== 'undefined' && allStocks[0]) ? allStocks[0].symbol : null;
    }
  } else {
    // 已存在状态（类型切换 / 重渲染）：沿用，presetSymbol 仅覆盖 symbol
    const hasState = noteEditor && noteEditor._inited === true;
    targetModule = presetModule || (hasState ? noteEditor.module : '');
    targetType = hasState ? noteEditor.type : NOTE_TYPE_STOCK;
    targetCardId = hasState ? (noteEditor.cardId || '') : '';
    if (isStockSym(presetSymbol)) targetSymbol = presetSymbol;
    else if (hasState) targetSymbol = noteEditor.symbol;
    else targetSymbol = (typeof allStocks !== 'undefined' && allStocks[0]) ? allStocks[0].symbol : null;
  }

  const hasState = noteEditor && (noteEditor._inited === true);
  noteEditor = {
    _inited: true,
    id: editing ? editing.id : (hasState ? noteEditor.id : null),
    type: targetType,
    module: targetModule,
    symbol: targetSymbol,
    cardId: targetCardId,
    tag: editing ? editing.tag : (hasState ? noteEditor.tag : null),
    tags: editing ? (editing.tags || []) : (hasState ? (noteEditor.tags || []) : []),
    _content: editing ? (editing.content || '') : (hasState ? (noteEditor._content || '') : '')
  };

  let slot = document.getElementById('notesEditorSlot');
  if (!slot) {
    // 卡片上下文（非集中页）下无 #notesEditorSlot，改用悬浮编辑器
    const mask = document.createElement('div');
    mask.id = 'noteEditorOverlay';
    mask.className = 'note-editor-mask';
    mask.innerHTML = '<div class="note-editor-floating" onclick="event.stopPropagation()"><div id="notesEditorSlot"></div></div>';
    mask.addEventListener('click', function (e) { if (e.target === mask) noteCloseEditor(); });
    document.body.appendChild(mask);
    slot = document.getElementById('notesEditorSlot');
  }
  slot.innerHTML = noteEditorHTML(editing);
}

function noteEditorHTML(editing) {
  const stocks = (typeof allStocks !== 'undefined' && Array.isArray(allStocks)) ? allStocks : [];
  const stockOpts = stocks.map(s =>
    '<option value="' + s.symbol + '"' + (noteEditor.symbol === s.symbol ? ' selected' : '') + '>' +
      noteEscape(s.name) + '（' + s.symbol + '）</option>'
  ).join('');

  const contentVal = editing ? noteEscape(editing.content || '') : noteEscape(noteEditor._content || '');

  // 类型 chips（点击即切换：具体股票 / 大势判断 / 投资感想）
  const typeTabs =
    '<div class="note-classify-row">' +
      '<span class="note-classify-label">类型</span>' +
      '<span class="nt-tab note-tag-chip-like ' + (noteEditor.type === NOTE_TYPE_STOCK ? 'active' : '') + '" role="button" tabindex="0" onclick="noteSetType(\'' + NOTE_TYPE_STOCK + '\')" onkeydown="if(event.key===\'Enter\')this.click()">具体股票</span>' +
      '<span class="nt-tab note-tag-chip-like ' + (noteEditor.type === NOTE_TYPE_MARKET ? 'active' : '') + '" role="button" tabindex="0" onclick="noteSetType(\'' + NOTE_TYPE_MARKET + '\')" onkeydown="if(event.key===\'Enter\')this.click()">大势研判</span>' +
      '<span class="nt-tab note-tag-chip-like ' + (noteEditor.type === NOTE_TYPE_THOUGHT ? 'active' : '') + '" role="button" tabindex="0" onclick="noteSetType(\'' + NOTE_TYPE_THOUGHT + '\')" onkeydown="if(event.key===\'Enter\')this.click()">投资感想</span>' +
    '</div>';

  // 「具体股票」专属的分类行：仅关联股票。与下面标签行同级、风格统一。
  const stockClassifyRow = (noteEditor.type === NOTE_TYPE_STOCK)
    ? '<div class="note-classify-row">' +
        '<span class="note-classify-label">关联股票</span>' +
        '<select id="noteStockSel" class="note-classify-stock" onchange="noteEditor.symbol=this.value">' + stockOpts + '</select>' +
      '</div>'
    : '';

  const moduleHint = noteEditor.module
    ? '<div class="note-editor-context">📍 上下文：' + noteEscape(NOTE_MODULES[noteEditor.module] || noteEditor.module) +
      (noteEditor.cardId ? ' · ' + noteEscape(NOTE_CARD_KEYS[noteEditor.cardId] || noteEditor.cardId) : '') +
      (noteEditor.symbol ? ' · ' + noteEscape(noteEditor.symbol) : '') + '</div>'
    : '';
  return '<div class="note-editor">' +
    '<div class="note-editor-title">' + (editing ? '编辑笔记' : '写笔记') + '</div>' +
    moduleHint +
    typeTabs +
    '<div id="noteStockArea" class="note-stock-area" style="' + (noteEditor.type === NOTE_TYPE_STOCK ? '' : 'display:none') + '">' +
      stockClassifyRow +
      noteTagsAreaHTML() +
    '</div>' +
    '<div class="note-field">' +
      '<label>内容</label>' +
      '<textarea id="noteContentInput" rows="5" placeholder="记录你的判断、逻辑、触发条件与后续观察点...">' + contentVal + '</textarea>' +
    '</div>' +
    '<div class="note-editor-actions">' +
      '<button class="refresh-btn" style="background:#27ae60" onclick="noteFormSave()">保存</button>' +
      '<button class="back-btn" onclick="noteCloseEditor()">取消</button>' +
    '</div>' +
  '</div>';
}

function noteCaptureInputs() {
  const c = document.getElementById('noteContentInput');
  if (c) noteEditor._content = c.value;
}

function noteSetType(type) {
  noteCaptureInputs();
  noteEditor.type = type;
  if (type !== NOTE_TYPE_STOCK) noteEditor.tags = [];
  noteShowEditor(noteEditor.id, null);
}

// ---------- 自由多标签（标签功能） ----------
// 标签是任意文本，可在写笔记时从已有标签里选择，或输入新建；一个股票可带多个标签。
function getAllNoteTags() {
  const notes = loadNotes();
  const seen = {};
  notes.forEach(n => (n.tags || []).forEach(t => { if (t) seen[t] = 1; }));
  return Object.keys(seen).sort((a, b) => a.localeCompare(b, 'zh'));
}

function getTagsForStock(symbol) {
  if (!symbol) return [];
  const notes = loadNotes().filter(n => n.type === NOTE_TYPE_STOCK && n.symbol === symbol);
  const seen = {};
  notes.forEach(n => (n.tags || []).forEach(t => { if (t) seen[t] = 1; }));
  const direct = (typeof getStockDirectTags === 'function') ? getStockDirectTags(symbol) : [];
  direct.forEach(t => { if (t) seen[t] = 1; });
  return Object.keys(seen).sort((a, b) => a.localeCompare(b, 'zh'));
}

// 笔记标签 + 个股直接标签 的并集（用于自选股列表的标签筛选条）
function getAllTagsCombined() {
  const a = getAllNoteTags();
  const b = (typeof getAllStockTags === 'function') ? getAllStockTags() : [];
  const seen = {}; const out = [];
  a.concat(b).forEach(t => { if (t && !seen[t]) { seen[t] = 1; out.push(t); } });
  return out.sort((a, b) => a.localeCompare(b, 'zh'));
}

function noteTagsAreaHTML() {
  // 已有标签 = 笔记标签 ∪ 个股/系统标签（含「标签管理」里的 行业龙头 / 重点关注 等），
  // 这样打开写笔记时就能直接点选系统已有标签。
  const allTags = getAllTagsCombined();
  const cur = noteEditor.tags || [];
  // ① 当前已选区（点 chip 移除）
  const selectedChips = cur.length
    ? cur.map(t =>
        '<span class="note-tag-chip selected" role="button" tabindex="0" data-tag="' + noteEscape(t) + '" title="点击移除" ' +
        'onclick="noteRemoveTag(this.getAttribute(\'data-tag\'))" ' +
        'onkeydown="if(event.key===\'Enter\')this.click()">' +
        noteEscape(t) + ' <span class="x">✕</span></span>'
      ).join('')
    : '<span class="note-tag-empty-hint">尚未选择标签</span>';

  // ② 全部已有标签 grid（点选 toggle；已选的高亮、未选的虚线）
  const allChips = allTags.length
    ? allTags.map(t => {
        const on = cur.indexOf(t) >= 0;
        return '<span class="note-tag-chip pick' + (on ? ' on' : '') + '" role="button" tabindex="0" data-tag="' + noteEscape(t) + '" ' +
          'title="' + (on ? '点击移除' : '点击添加') + '" ' +
          'onclick="noteToggleExistingTag(this.getAttribute(\'data-tag\'))" ' +
          'onkeydown="if(event.key===\'Enter\')this.click()">' +
          (on ? '✓ ' : '+ ') + noteEscape(t) + '</span>';
      }).join('')
    : '<span class="note-tag-empty-hint">还没有任何标签，点下方「+ 添加新标签」开始</span>';

  return '<div class="note-tags-area" id="noteTagsArea">' +
    '<div class="note-tags-block">' +
      '<div class="note-tags-block-title">已选标签 <span class="note-tags-count">(' + cur.length + ')</span></div>' +
      '<div class="note-tags-chips" id="noteTagsSelected">' + selectedChips + '</div>' +
    '</div>' +
    '<div class="note-tags-block">' +
      '<div class="note-tags-block-title">已有标签 <span class="note-tags-count">(点选即添加/移除，可多选)</span></div>' +
      '<div class="note-tags-grid" id="noteTagsAll">' + allChips + '</div>' +
    '</div>' +
    '<div class="note-tags-actions">' +
      '<button type="button" class="note-tag-add-btn" onclick="noteOpenNewTagDialog()">+ 添加新标签</button>' +
      '<span class="note-tags-hint">已有标签点选多选；需要新分类时点此弹窗新增</span>' +
    '</div>' +
  '</div>';
}

function noteToggleExistingTag(t) {
  noteCaptureInputs();
  t = String(t == null ? '' : t).trim();
  if (!t) return;
  const arr = (noteEditor.tags || []).slice();
  const idx = arr.indexOf(t);
  if (idx >= 0) arr.splice(idx, 1); else arr.push(t);
  noteEditor.tags = arr;
  noteRenderTagEditor();
}

function noteAddTag(t) {
  noteCaptureInputs();
  t = String(t == null ? '' : t).trim();
  if (!t) return;
  if ((noteEditor.tags || []).indexOf(t) < 0) noteEditor.tags = (noteEditor.tags || []).concat([t]);
  noteRenderTagEditor();
}

function noteRemoveTag(t) {
  noteCaptureInputs();
  noteEditor.tags = (noteEditor.tags || []).filter(x => x !== t);
  noteRenderTagEditor();
}

function noteRenderTagEditor() {
  const area = document.getElementById('noteTagsArea');
  if (!area) { noteShowEditor(noteEditor.id, null); return; }
  area.outerHTML = noteTagsAreaHTML();
}

// ---------- 添加新标签弹窗 ----------
function noteOpenNewTagDialog() {
  // 已有则不再叠加
  if (document.getElementById('noteNewTagOverlay')) return;
  noteCaptureInputs();
  const overlay = document.createElement('div');
  overlay.id = 'noteNewTagOverlay';
  overlay.className = 'stock-tag-overlay';
  overlay.innerHTML =
    '<div class="stock-tag-box note-newtag-box" role="dialog" aria-label="添加新标签" onclick="event.stopPropagation()">' +
      '<div class="stock-tag-head">' +
        '<span>添加新标签</span>' +
        '<span class="stock-tag-close" onclick="noteCloseNewTagDialog()" aria-label="关闭">✕</span>' +
      '</div>' +
      '<div class="note-newtag-body">' +
        '<div class="note-newtag-label">标签名称</div>' +
        '<input type="text" id="noteNewTagInput" class="note-newtag-input" maxlength="40" ' +
        'placeholder="如：建仓买卖决策 / 成长股 / 估值修复" autocomplete="off">' +
        '<div class="note-newtip">已选标签里有同名时会自动跳过；新标签会立即出现在「已有标签」里供下次复用</div>' +
        '<div class="note-newtag-actions">' +
          '<button type="button" class="refresh-btn" style="background:#27ae60" onclick="noteNewTagConfirm()">确认添加</button>' +
          '<button type="button" class="back-btn" onclick="noteCloseNewTagDialog()">取消</button>' +
        '</div>' +
      '</div>' +
    '</div>';
  overlay.addEventListener('click', function () { noteCloseNewTagDialog(); });
  document.body.appendChild(overlay);
  setTimeout(function () {
    const inp = document.getElementById('noteNewTagInput');
    if (inp) { inp.focus(); inp.addEventListener('keydown', noteNewTagKey); }
    document.addEventListener('keydown', noteNewTagEsc);
  }, 0);
}

function noteNewTagKey(e) {
  if (e.key === 'Enter') { e.preventDefault(); noteNewTagConfirm(); }
}

function noteNewTagEsc(e) {
  if (e.key === 'Escape') noteCloseNewTagDialog();
}

function noteCloseNewTagDialog() {
  const ov = document.getElementById('noteNewTagOverlay');
  if (ov) ov.remove();
  document.removeEventListener('keydown', noteNewTagEsc);
}

function noteNewTagConfirm() {
  const inp = document.getElementById('noteNewTagInput');
  if (!inp) return;
  const v = inp.value.trim();
  if (!v) { inp.focus(); return; }
  // 新增只是"注册"到全局：把它直接加到当前 noteEditor.tags，
  // 并保证 getAllNoteTags()（下次渲染）能取到。
  // 因为 getAllNoteTags 从已存笔记聚合，没有对应笔记的孤儿 tag 不会进入库；
  // 这里采用折中：把 tag 临时挂在 noteEditor.tags 上，用户保存后即生效。
  // 如想立即让「已有标签」列表里出现这个新标签（无需先保存），可考虑
  // 维护一个独立的 stockinsight_tag_vocab 库；本版本不强求。
  noteAddTag(v);
  noteCloseNewTagDialog();
}

function noteFormSave() {
  const contentEl = document.getElementById('noteContentInput');
  const content = contentEl ? contentEl.value.trim() : '';
  if (!content) { alert('请填写内容'); return; }

  let symbol = null, stockName = null, tag = null, moduleVal = noteEditor.module || '';
  if (noteEditor.type === NOTE_TYPE_STOCK) {
    symbol = noteEditor.symbol;
    const st = (typeof allStocks !== 'undefined' && Array.isArray(allStocks))
      ? allStocks.find(s => s.symbol === symbol) : null;
    stockName = st ? st.name : (symbol || '');
    tag = noteEditor.tag;
  } else {
    // market / thought 无个股；module 缺省归 global
    symbol = null;
    stockName = null;
    tag = null;
    if (!moduleVal) moduleVal = 'global';
  }

  const existing = noteEditor.id ? loadNotes().find(n => n.id === noteEditor.id) : null;
  const note = {
    id: noteEditor.id || noteGenId(),
    type: noteEditor.type,
    module: moduleVal,
    symbol: symbol,
    cardId: noteEditor.cardId || '',
    stockName: stockName,
    tag: tag,
    tags: (noteEditor.type === NOTE_TYPE_STOCK ? (noteEditor.tags || []).slice() : []),
    content: content,
    createdAt: existing ? (existing.createdAt || Date.now()) : Date.now(),
    updatedAt: Date.now()
  };
  createNote(note);
  refreshNoteBadges(moduleVal, symbol);
  noteCloseEditor();
}

function noteCloseEditor() {
  const slot = document.getElementById('notesEditorSlot');
  if (slot) slot.innerHTML = '';
  const ov = document.getElementById('noteEditorOverlay');
  if (ov) ov.remove();
  noteEditor = { id: null, type: NOTE_TYPE_STOCK, module: '', symbol: null, tag: null, tags: [], _content: '' };
}

// ---------- 数据操作（QA 直接调用） ----------
function createNote(note) {
  if (!note || !note.content) return false;
  if (typeof note.module === 'undefined') note.module = ''; // 兼容旧结构
  if (typeof note.cardId === 'undefined') note.cardId = ''; // 兼容旧结构
  const notes = loadNotes();
  const idx = notes.findIndex(n => n.id === note.id);
  if (idx >= 0) notes[idx] = note; else notes.push(note);
  saveNotes(notes);
  renderNotesList();
  return true;
}

function deleteNote(id) {
  if (typeof confirm === 'function' && !confirm('确认删除这条笔记？')) return;
  const notes = loadNotes().filter(n => n.id !== id);
  saveNotes(notes);
  renderNotesList();
}

// ============= 卡片入口：徽标 / 浮层 / 内联保存（T03） =============

// 仅徽标（📝 N）
function getCardNoteBadgeHTML(module, symbol, cardId) {
  const c = getNoteCount(module, symbol, cardId);
  const m = noteEscape(module || '');
  const s = noteEscape(symbol || '');
  const cid = noteEscape(cardId || '');
  return '<span class="note-card-badge' + (c > 0 ? ' has' : '') + '" ' +
    'data-note-module="' + m + '" data-note-symbol="' + s + '" data-note-card="' + cid + '" ' +
    'title="该模块笔记（' + c + '）" ' +
    'onclick="openCardNoteDrawer(\'' + m + '\',\'' + s + '\', this, \'' + cid + '\')">📝 ' + c + '</span>';
}

// 标题区片段：仅徽标作为唯一「查看笔记」入口（供各 panel 注入）
// T1：新增 cardId 参数（卡片级粒度）——把当前 cardKey 写入徽标 data 属性，
//     点击时传给 openCardNoteDrawer 以严格按 cardId 过滤。
// 注意：全局 rails（injectNoteModuleRail）与集中页的「写笔记」按钮仍使用 .note-card-write，未改动。
function noteCardContextHTML(module, symbol, cardId) {
  const c = getNoteCount(module, symbol, cardId);
  const m = noteEscape(module || '');
  const s = noteEscape(symbol || '');
  const cid = noteEscape(cardId || '');
  return '<span class="note-card-badge' + (c > 0 ? ' has' : '') + '" ' +
    'data-note-module="' + m + '" data-note-symbol="' + s + '" data-note-card="' + cid + '" ' +
    'title="查看本卡片笔记（' + c + '）" ' +
    'onclick="openCardNoteDrawer(\'' + m + '\',\'' + s + '\', this, \'' + cid + '\')">📝 ' + c + '</span>';
}

// 卡片内浮层：列出本上下文笔记 + 轻量内联输入 + 完整编辑入口
let _noteDrawerEl = null;
function openCardNoteDrawer(module, symbol, anchorEl, cardId) {
  closeCardNoteDrawer();
  const drawer = document.createElement('div');
  drawer.className = 'note-card-drawer';
  drawer.id = 'noteCardDrawer';
  drawer.setAttribute('data-note-module', module || '');
  drawer.setAttribute('data-note-symbol', symbol || '');
  drawer.setAttribute('data-note-card', cardId || '');
  // 抽屉标题：卡片级显示「📝 {moduleLabel} · {cardLabel}」，板块级仅显示 moduleLabel
  const mLabel = NOTE_MODULES[module] || module || '全局';
  const cardLabel = (cardId && NOTE_CARD_KEYS[cardId]) ? NOTE_CARD_KEYS[cardId] : (cardId || '');
  const symLabel = symbol ? (' · ' + noteEscape(symbol)) : '';
  const titleText = cardId ? (noteEscape(mLabel) + ' · ' + noteEscape(cardLabel)) : noteEscape(mLabel);
  drawer.innerHTML =
    '<div class="note-drawer-head">' +
      '<span class="note-drawer-title">📝 ' + titleText + symLabel + ' 笔记</span>' +
      '<span class="note-drawer-close" onclick="closeCardNoteDrawer()">✕</span>' +
    '</div>' +
    '<div class="note-drawer-list" id="noteDrawerList"></div>' +
    '<div class="note-drawer-compose">' +
      '<textarea class="note-inline-input" id="noteInlineInput" rows="3" ' +
        'placeholder="随手记一句判断 / 逻辑 / 触发条件..."></textarea>' +
      '<div class="note-drawer-compose-actions">' +
        '<button type="button" class="note-inline-save" onclick="noteQuickSaveFromDrawer()">保存</button>' +
        '<span class="note-link" onclick="noteOpenFullEditorForContext(\'' + noteEscape(module || '') + '\',\'' + noteEscape(symbol || '') + '\',\'' + noteEscape(cardId || '') + '\')">完整编辑</span>' +
      '</div>' +
    '</div>';
  document.body.appendChild(drawer);
  _noteDrawerEl = drawer;
  positionCardDrawer(drawer, anchorEl);
  renderCardNotes(module, symbol, 'noteDrawerList', cardId);
  setTimeout(function () { document.addEventListener('click', _noteDrawerOutsideClick, true); }, 0);
  const ta = document.getElementById('noteInlineInput');
  if (ta) ta.focus();
}

function closeCardNoteDrawer() {
  const d = document.getElementById('noteCardDrawer');
  if (d) d.remove();
  _noteDrawerEl = null;
  document.removeEventListener('click', _noteDrawerOutsideClick, true);
}

function _noteDrawerOutsideClick(e) {
  const d = document.getElementById('noteCardDrawer');
  if (!d) return;
  if (d.contains(e.target)) return;
  if (e.target && e.target.closest && e.target.closest('.note-card-badge, .note-card-write')) return;
  closeCardNoteDrawer();
}

function positionCardDrawer(drawer, anchorEl) {
  const vw = (typeof window !== 'undefined') ? window.innerWidth : 1000;
  const vh = (typeof window !== 'undefined') ? window.innerHeight : 800;
  let top = 120, left = vw - 360;
  if (anchorEl && anchorEl.getBoundingClientRect) {
    const r = anchorEl.getBoundingClientRect();
    left = Math.min(r.left, vw - 340);
    top = r.bottom + 6;
    if (top + 340 > vh) top = Math.max(12, r.top - 340);
  }
  drawer.style.position = 'fixed';
  drawer.style.top = Math.max(8, top) + 'px';
  drawer.style.left = Math.max(8, left) + 'px';
  drawer.style.zIndex = '9999';
  drawer.style.maxHeight = (vh - 20) + 'px';
}

// 渲染浮层内的笔记列表（只读项 + 编辑/跳转/删除）
function renderCardNotes(module, symbol, containerId, cardId) {
  const box = document.getElementById(containerId);
  if (!box) return;
  const notes = filterNotesByContext(module, symbol, cardId);
  if (!notes.length) {
    box.innerHTML = '<div class="note-card-drawer-empty">该上下文还没有笔记，写下你的第一条判断 ✍️</div>';
    return;
  }
  box.innerHTML = notes.map(function (n) {
    const tl = noteTypeLabel(n);
    return '<div class="note-card-drawer-item">' +
      '<div class="note-card-drawer-meta">' + noteEscape(tl) +
        (n.tag ? ' · ' + (n.tag === NOTE_TAG_BUY ? '买' : '卖') : '') +
        (n.cardId ? ' · 📌' + noteEscape(NOTE_CARD_KEYS[n.cardId] || n.cardId) : '') + '</div>' +
      '<div class="note-card-drawer-body">' + noteEscape(n.content || '').replace(/\n/g, '<br>') + '</div>' +
      '<div class="note-card-drawer-actions">' +
        '<span class="note-link" onclick="noteShowEditor(\'' + n.id + '\', null, null, \'' + noteEscape(n.cardId || '') + '\')">完整编辑</span>' +
        '<span class="note-link" onclick="noteJumpToContext(\'' + n.id + '\')">跳转</span>' +
        '<span class="note-link del" onclick="deleteNote(\'' + n.id + '\')">删除</span>' +
      '</div>' +
    '</div>';
  }).join('');
}

// 轻量保存：预填 type(按 module/symbol 推断) + module + symbol + cardId，直落库
function noteQuickSave(module, symbol, content, tags, cardId) {
  content = (content || '').trim();
  if (!content) return false;
  const type = noteQuickDetermineType(module, symbol);
  let stockName = null;
  if (type === NOTE_TYPE_STOCK && symbol) {
    const st = (typeof allStocks !== 'undefined' && Array.isArray(allStocks))
      ? allStocks.find(s => s.symbol === symbol) : null;
    stockName = st ? st.name : symbol;
  }
  const note = {
    id: noteGenId(),
    type: type,
    module: (module || (type === NOTE_TYPE_STOCK ? '' : 'global')),
    symbol: symbol || null,
    cardId: cardId || '',
    stockName: stockName,
    tag: null,
    tags: (type === NOTE_TYPE_STOCK ? (tags || []).slice() : []),
    content: content,
    createdAt: Date.now(),
    updatedAt: Date.now()
  };
  return createNote(note);
}

function noteQuickSaveFromDrawer() {
  const ta = document.getElementById('noteInlineInput');
  if (!ta) return;
  const content = ta.value.trim();
  if (!content) { ta.focus(); return; }
  const drawer = document.getElementById('noteCardDrawer');
  if (!drawer) return;
  const module = drawer.getAttribute('data-note-module') || '';
  const symbol = drawer.getAttribute('data-note-symbol') || '';
  const cardId = drawer.getAttribute('data-note-card') || '';
  const ok = noteQuickSave(module, symbol, content, [], cardId);
  if (ok) {
    ta.value = '';
    renderCardNotes(module, symbol, 'noteDrawerList', cardId);
    refreshNoteBadges(module, symbol);
  }
}

// 从卡片浮层点「完整编辑」：关闭浮层，打开全套编辑器并预填上下文
function noteOpenFullEditorForContext(module, symbol, cardId) {
  closeCardNoteDrawer();
  noteShowEditor(null, symbol || null, module || null, cardId || null);
}

// 集中页 / 抽屉内「跳转」：依 note.module 回路由 NOTE_MODULE_JUMP 导航
function noteJumpToContext(arg) {
  const note = (typeof arg === 'string') ? noteGetById(arg) : arg;
  if (!note) return;
  const mod = note.module;
  if (!mod || mod === '') {
    if (note.type === NOTE_TYPE_STOCK && note.symbol) {
      const st = (typeof allStocks !== 'undefined' && Array.isArray(allStocks))
        ? allStocks.find(x => x.symbol === note.symbol) : null;
      if (st) showDetail(st.id); else if (note.symbol) showDetail(note.symbol);
    } else {
      showNotes();
    }
    return;
  }
  const j = NOTE_MODULE_JUMP[mod] || { fn: 'showNotes' };
  const fn = (typeof window !== 'undefined') ? window[j.fn] : null;
  if (typeof fn !== 'function') { showNotes(); return; }
  if (j.fn === 'showDetail') {
    const st = (typeof allStocks !== 'undefined' && Array.isArray(allStocks))
      ? allStocks.find(x => x.symbol === note.symbol) : null;
    const sid = st ? st.id : (note.symbol || null);
    if (sid) showDetail(sid);
    if (j.tab) setTimeout(function () { switchDetailTab(j.tab); }, 30);
    if (j.section) setTimeout(function () { scrollToSection(j.section); }, 60);
    return;
  }
  if (typeof j.arg !== 'undefined') { fn(j.arg); return; }
  fn();
}

// 解析卡片的有效 id：卡片自身无 id 时，向上找最近的带 id 祖先（如外层容器 div）。
// 与 section_explain.js 的 seResolveCardId 同义，使「页卡级」笔记可按外层容器 id 精确映射。
function noteResolveCardId(card) {
  if (!card) return '';
  if (card.id) return card.id;
  var p = card.parentElement;
  while (p && p !== document.body) {
    if (p.id) return p.id;
    p = p.parentElement;
  }
  return '';
}

// ============= 卡片注入辅助（DOM 约定，T04） =============

// 在容器标题栏注入徽标（找不到标题则附加定位徽标）
// T1：新增 cardId 参数（卡片级粒度）
function injectNoteContextInto(containerIdOrEl, module, symbol, cardId) {
  let root = (typeof containerIdOrEl === 'string') ? document.getElementById(containerIdOrEl) : containerIdOrEl;
  if (!root) return;
  if (root.querySelector('.note-card-badge')) return; // 防重复注入
  const titleSel = '.panel-card-title, .section-box-title, .section-title, .card-title, h3, h4';
  const titleEl = root.querySelector(titleSel);
  if (titleEl) {
    appendNoteBadgeToTitle(titleEl, module, symbol, cardId);
  } else {
    root.style.position = root.style.position || 'relative';
    const wrap = document.createElement('div');
    wrap.className = 'note-card-badge-float';
    wrap.innerHTML = noteCardContextHTML(module, symbol, cardId);
    root.appendChild(wrap);
  }
}

function appendNoteBadgeToTitle(titleEl, module, symbol, cardId) {
  if (!titleEl) return;
  if (titleEl.querySelector('.note-card-badge')) return;
  titleEl.insertAdjacentHTML('beforeend', noteCardContextHTML(module, symbol, cardId));
}

// 全局视图（宏观/名人/美国政策/总览）顶部挂模块级「📝 写笔记」rails
function injectNoteModuleRail(rootIdOrEl, module, symbol) {
  let root = (typeof rootIdOrEl === 'string') ? document.getElementById(rootIdOrEl) : rootIdOrEl;
  if (!root) return;
  const m = noteEscape(module || '');
  const s = noteEscape(symbol || '');
  const rail = document.createElement('div');
  rail.className = 'note-module-rail';
  rail.innerHTML = '<button type="button" class="note-card-write global" ' +
    'data-note-module="' + m + '" data-note-symbol="' + s + '" ' +
    'title="写模块笔记" onclick="openCardNoteDrawer(\'' + m + '\',\'' + s + '\', this)">📝 写笔记</button>';
  root.insertBefore(rail, root.firstChild);
}

// 刷新单个徽标计数。
// BUG 修复：此前调 getNoteCount(module, symbol) 漏传 cardId，导致保存笔记后
// 卡片徽标退化为「该 (module, symbol) 下全部卡片笔记之和」（刷新页面才恢复正常，
// 因为 noteCardContextHTML 走的是带 cardId 的正确口径）。
// 现从徽标自身的 data-note-card 读取 cardId，与初次注入口径完全一致。
function updateCardBadge(module, symbol, badgeEl) {
  if (!badgeEl) return;
  const cardId = (typeof badgeEl.getAttribute === 'function')
    ? (badgeEl.getAttribute('data-note-card') || '')
    : '';
  const c = getNoteCount(module, symbol, cardId);
  badgeEl.textContent = '📝 ' + c;
  badgeEl.classList.toggle('has', c > 0);
  // 卡片级徽标标注「该卡片」；无 cardId 的模块级徽标仍标注「该模块」。
  badgeEl.setAttribute('title', (cardId ? '该卡片笔记（' : '该模块笔记（') + c + '）');
}

function refreshNoteBadges(module, symbol) {
  const sel = '.note-card-badge[data-note-module="' + noteEscape(module || '') + '"][data-note-symbol="' + noteEscape(symbol || '') + '"]';
  const badges = document.querySelectorAll(sel);
  if (badges) badges.forEach(function (b) { updateCardBadge(module, symbol, b); });
}

// ============= 卡片装饰（按容器批量注入，T04） =============

// 详情页静态盒子（估值/买卖测算等，渲染后即存在）——卡片级粒度（T1）
// 统一用 NOTE_CARD_ID_MAP：每个盒子按其注册 cardKey 注入卡片级徽标（含 cardId）。
function noteDecorateDetailStatic() {
  const symbol = noteCurrentSymbol();
  Object.keys(NOTE_CARD_ID_MAP).forEach(function (id) {
    const entry = NOTE_CARD_ID_MAP[id];
    const box = document.getElementById(id);
    if (box) injectNoteContextInto(box, entry.card.split(':')[0], symbol, entry.card);
  });
}

// 详情页技术面/基本面/情绪面 Tab（惰性渲染，渲染后调用）——卡片级粒度（T1）
function noteDecorateDetailTab(tab) {
  const pane = document.getElementById('tab-' + tab);
  if (!pane) return;
  const symbol = noteCurrentSymbol();
  // 板块默认 module（卡片级 note 的 module 前缀）：tech / fund / sent
  const defaultMod = (tab === 'tech') ? 'tech' : (tab === 'fund') ? 'fund' : (tab === 'event') ? 'event' : 'sent';
  const cards = pane.querySelectorAll('.panel-card, .section-box');
  if (!cards) return;
  cards.forEach(function (card) {
    if (card.querySelector('.note-card-badge')) return;
    let cardKey = '';
    let mod = defaultMod;
    const idAttr = noteResolveCardId(card);
    const reg = NOTE_CARD_ID_MAP[idAttr];
    if (reg) { cardKey = reg.card; mod = reg.card.split(':')[0]; }
    injectNoteContextInto(card, mod, symbol, cardKey);
  });
  // holderStructBox 由 fetchHoldersLive 异步回填（r2section 重建标题），会清掉已注入徽标；
  // 延时补一次，恢复 holders 卡片级徽标。
  if (tab === 'tech') {
    setTimeout(function () {
      const b = document.getElementById('holderStructBox');
      if (b && !b.querySelector('.note-card-badge')) injectNoteContextInto(b, 'tech', symbol, 'tech:holders');
    }, 600);
  }
}

// 宏观视图（按分类装饰：观察指标 tab 内巴菲特卡单独归 buffett）
// skipRail=true 时只注入卡片级「📝」徽标，不注入模块级「📝 写笔记」rail
// （宏观经济四个 tab 顶部模块级 rail 经用户反馈为冗余，由 js/macro.js 调用时传入 true 跳过）。
// 其他全局视图（个股详情/美国政策/名人/总览等）仍走默认 skipRail=false，保留模块级 rail。
function noteDecorateMacroView(category, skipRail) {
  const root = document.getElementById('macro-category-root');
  if (!root) return;
  if (category === 'observe') {
    if (!skipRail) injectNoteModuleRail(root, 'observe', '');
    const cards = root.querySelectorAll('.panel-card');
    if (cards) cards.forEach(function (card) {
      if (card.querySelector('.note-card-badge')) return;
      const t = card.querySelector('.panel-card-title');
      const txt = t ? (t.textContent || '') : '';
      const mod = (txt.indexOf('巴菲特') >= 0) ? 'buffett'
        : (txt.indexOf('融资融券') >= 0) ? 'marketMargin'
        : 'observe';
      injectNoteContextInto(card, mod, '');
    });
  } else {
    if (!skipRail) injectNoteModuleRail(root, 'macro', '');
    const cards = root.querySelectorAll('.panel-card');
    if (cards) cards.forEach(function (card) {
      if (card.querySelector('.note-card-badge')) return;
      injectNoteContextInto(card, 'macro', '');
    });
  }
}
