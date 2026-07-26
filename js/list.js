// ============= STOCK LIST PAGE ============
function renderStockList() {
  const el = document.getElementById('mainContent');
  
  // Sort stocks by current sort config (stored in window._sortConfig)
  // Tag filter (stored in window._tagFilter): '__all__' | '__none__' | <tag>
  const tf = (typeof window._tagFilter !== 'undefined' && window._tagFilter) ? window._tagFilter : '__all__';
  let base = [...allStocks];
  if (tf !== '__all__') {
    base = base.filter(s => {
      const ts = getTagsForStock(s.symbol);
      if (tf === '__none__') return ts.length === 0;
      return ts.indexOf(tf) >= 0;
    });
  }

  // Sort stocks by current sort config (stored in window._sortConfig)
  const sorted = [...base];
  const sc = window._sortConfig || { field: 'symbol', asc: true };
  sorted.sort((a, b) => {
    let va, vb;
    switch (sc.field) {
      case 'name': va = a.name; vb = b.name; return sc.asc ? va.localeCompare(vb) : vb.localeCompare(va);
      case 'price': va = a.current_price; vb = b.current_price; break;
      case 'change': va = a.current_price - a.prev_close; vb = b.current_price - b.prev_close; break;
      case 'pe': va = a.pe_ttm; vb = b.pe_ttm; break;
      case 'yield': va = a.dividend_yield; vb = b.dividend_yield; break;
      case 'mc': va = a.total_market_cap_yi; vb = b.total_market_cap_yi; break;
      case 'buydev': va = (a.buy_price - a.current_price) / a.current_price; vb = (b.buy_price - b.current_price) / b.current_price; break;
      case 'selldev': va = (a.sell_price - a.current_price) / a.current_price; vb = (b.sell_price - b.current_price) / b.current_price; break;
      case 'arb': va = getArbSpacePct(a); vb = getArbSpacePct(b); va = va == null ? -1e9 : va; vb = vb == null ? -1e9 : vb; break;
      case 'tag': {
        const ta = getTagsForStock(a.symbol), tb = getTagsForStock(b.symbol);
        const ha = ta.length > 0, hb = tb.length > 0;
        if (ha !== hb) return sc.asc ? (ha ? -1 : 1) : (ha ? 1 : -1);
        const fa = ta[0] || '', fb = tb[0] || '';
        return sc.asc ? fa.localeCompare(fb, 'zh') : fb.localeCompare(fa, 'zh');
      }
      default: return 0;
    }
    return sc.asc ? va - vb : vb - va;
  });
  
  const rows = sorted.map(s => {
    const curr = s.current_price;
    const stockTags = getTagsForStock(s.symbol);
    const change = curr - s.prev_close;
    const changePct = s.prev_close > 0 ? change / s.prev_close * 100 : 0;
    const cls = change > 0 ? 'up' : change < 0 ? 'down' : 'flat';
    const sign = change > 0 ? '+' : '';
    
    const v = validateStockData(s);
    const ds = getDataStatusLabel(v.score);
    
    const buyDevPct = curr > 0 ? (s.buy_price - curr) / curr * 100 : 0;
    const buyCls = buyDevPct > 0 ? 'up' : buyDevPct < 0 ? 'down' : 'flat';
    const buySign = buyDevPct >= 0 ? '+' : '';
    const buyJ = getBuyJudge(buyDevPct);
    
    const sellDevPct = curr > 0 ? (s.sell_price - curr) / curr * 100 : 0;
    const sellCls = sellDevPct > 0 ? 'up' : sellDevPct < 0 ? 'down' : 'flat';
    const sellSign = sellDevPct >= 0 ? '+' : '';
    const sellJ = getSellJudge(sellDevPct);
    
    // Row color: green when buyDevPct between -10% and 0% (current price near buy target)
    // red when sellDevPct between -10% and 10% (near sell target)
    const isGreen = buyDevPct <= 0 && buyDevPct >= -10;
    const isRed = sellDevPct >= -10 && sellDevPct <= 10;
    const rowCls = isGreen ? 'row-green' : isRed ? 'row-red' : '';
    const aSp = getArbSpacePct(s);
    const aTxt = aSp == null ? '—' : '+' + aSp.toFixed(1) + '%';
    const aCls = aSp == null ? '' : (aSp > 0 ? 'up' : 'down');
    
    return '<tr class="' + rowCls + '" onclick="showDetail(\'' + s.id + '\')" style="cursor:pointer">' +
      '<td><span class="name-cell">' + s.name + '</span> <span class="row-tag-add" title="管理个股标签" onclick="event.stopPropagation();openStockTagEditor(\'' + s.symbol + '\')">🏷</span><br><span class="symbol-cell">' + s.symbol + '</span>' +
        (v.score < 90 ? ' <span class="data-badge ' + ds.cls + '">' + ds.text + '</span>' : '') +
        (s.is_custom ? ' <span style="font-size:9px;color:#4e9af1">自选</span>' : '') +
        (stockTags.length ? '<div class="row-tags">' + stockTags.map(function (t) { return '<span class="row-tag" data-tag="' + noteEscape(t) + '" onclick="event.stopPropagation();setTagFilter(this.getAttribute(\'data-tag\'))" title="点击按此标签筛选">' + noteEscape(t) + '</span>'; }).join('') + '</div>' : '') +
      '</td>' +
      '<td class="num ' + cls + '">' + s.currency + curr.toFixed(2) + '</td>' +
      '<td class="num ' + cls + '">' + sign + change.toFixed(2) + ' (' + sign + changePct.toFixed(2) + '%)</td>' +
      '<td class="num">' + (s.pe_ttm > 0 ? s.pe_ttm.toFixed(2) : '—') + '</td>' +
      '<td class="num">' + (s.dividend_yield > 0 ? s.dividend_yield.toFixed(2) + '%' : '—') + '</td>' +
      '<td class="num">' + formatMarketCap(s.total_market_cap_yi) + '</td>' +
      '<td class="num"><span class="' + buyCls + '">' + buySign + buyDevPct.toFixed(2) + '%</span> <span class="' + buyJ.cls + '" style="font-size:10px;padding:1px 4px;border-radius:2px">' + buyJ.text + '</span></td>' +
      '<td class="num"><span class="' + sellCls + '">' + sellSign + sellDevPct.toFixed(2) + '%</span> <span class="' + sellJ.cls + '" style="font-size:10px;padding:1px 4px;border-radius:2px">' + sellJ.text + '</span></td>' +
      '<td class="num"><span class="' + aCls + '">' + aTxt + '</span></td>' +
      '</tr>';
  }).join('');
  
  // Sort headers with active indicator
  const makeSortHead = (label, field) => {
    const active = (sc.field === field);
    const arrow = active ? (sc.asc ? ' ▲' : ' ▼') : '';
    return '<span style="cursor:pointer" onclick="sortStocks(\'' + field + '\')">' + label + '<span class="sort-arrow">' + arrow + '</span></span>';
  };
  
  const _newestTs = allStocks.reduce((m, s) => Math.max(m, s.lastRefreshed || 0), 0);
  const _age = refreshAgeText(_newestTs || null);

  // 列表底色图例：绿底=接近买入目标，红底=接近卖出目标，白底=中性/观望
  const legendHtml =
    '<div class="list-legend">' +
      '<span class="leg-item"><span class="leg-swatch" style="background:#e8f5e9;border-color:#c8e6c9"></span>绿底：接近买入目标（距买入 −10%~0%）</span>' +
      '<span class="leg-item"><span class="leg-swatch" style="background:#ffebee;border-color:#ffcdd2"></span>红底：接近卖出目标（距卖出 −10%~+10%）</span>' +
      '<span class="leg-item"><span class="leg-swatch" style="background:#fff;border-color:#ddd"></span>白底：中性 / 观望</span>' +
    '</div>';

  el.innerHTML = 
    '<div class="list-header">' +
      '<h1>自选股</h1>' +
      '<p>共' + base.length + '只' + (tf !== '__all__' ? '（已按标签筛选）' : '') + ' | 点击表头/标签排序筛选 | 红色行=接近卖出目标，绿色行=接近买入目标</p>' +
      '<button class="refresh-btn" id="refreshBtnList" onclick="refreshAllStockData()">刷新行情</button>' +
      helpQ('刷新行情', '仅更新<b>实时股价、涨跌幅、PE/PB、市值</b>。数据源：腾讯财经行情接口（qt.gtimg.cn），由浏览器直接拉取，<b>无需后端</b>。'
        + '不会更新 K线、历史分红、年度财报、六关护城河——这些需点「更新全量数据 / 获取完整数据」（需先启动 data_server.py）。'
        + '<span class="hp-note">刷新结果按股票写入本地缓存；若用 file:// 直接打开，重启浏览器可能不保留，建议用 http://localhost 访问或「导出数据」。</span>') +
      '<button class="refresh-btn" style="background:#555;margin-left:8px" onclick="exportDataFile()">⬇️ 导出数据</button>' +
      '<button class="refresh-btn" style="background:#555;margin-left:8px" onclick="document.getElementById(\'importFileInput\').click()">⬆️ 导入数据</button>' +
      '<input type="file" id="importFileInput" accept="application/json" style="display:none" onchange="if(this.files &amp;&amp; this.files[0]) importDataFile(this.files[0])">' +
      '<span id="dataAgeBadge" class="data-age ' + _age.cls + '">' + _age.text + '</span>' +
      '<button class="refresh-btn" style="background:#2f7ed8;margin-left:8px" onclick="showHomeOverview()">📊 跨公司六关总览</button>' +
      '<button class="refresh-btn" style="background:#2f7ed8;margin-left:8px" onclick="showMacro(\'china\')">📊 宏观经济</button>' +
      '<button class="refresh-btn" style="background:#7b5ea7;margin-left:8px" onclick="showCelebrity()">🗣️ 名人言论</button>' +
      '<button class="refresh-btn" style="background:#16a085;margin-left:8px" onclick="refreshAllFullData()">🔄 更新全量数据</button>' +
      helpQ('更新全量数据', '批量对所有自选股执行<b>完整数据获取</b>：5 年 K线、历史分红、年度财报（营收/净利）、六关护城河指标，经本地后端 data_server.py 抓取并写入缓存。'
        + '<b>需先在终端运行</b> <code>python data_server.py 8090</code> 启动后端，否则会提示「获取失败」。'
        + '<span class="hp-note">宏观经济、名人言论为静态快照，不随此刷新；若个股为内置样本且暂无真实财报，相关字段显示「不适用」（不编造假数据）。</span>') +
      '<button class="refresh-btn" style="background:#2f7ed8;margin-left:8px" onclick="showNotes()">📝 笔记</button>' +
    '</div>' +
    '<div class="sort-bar">' +
      '<span class="sort-tag' + (sc.field === 'buydev' ? ' active' : '') + '" onclick="sortStocks(\'buydev\')">距买入</span>' +
      '<span class="sort-tag' + (sc.field === 'selldev' ? ' active' : '') + '" onclick="sortStocks(\'selldev\')">距卖出</span>' +
      '<span class="sort-tag' + (sc.field === 'arb' ? ' active' : '') + '" onclick="sortStocks(\'arb\')">套利空间</span>' +
      '<span class="sort-tag' + (sc.field === 'change' ? ' active' : '') + '" onclick="sortStocks(\'change\')">涨跌幅</span>' +
      '<span class="sort-tag' + (sc.field === 'pe' ? ' active' : '') + '" onclick="sortStocks(\'pe\')">PE</span>' +
      '<span class="sort-tag' + (sc.field === 'yield' ? ' active' : '') + '" onclick="sortStocks(\'yield\')">股息率</span>' +
      '<span class="sort-tag' + (sc.field === 'mc' ? ' active' : '') + '" onclick="sortStocks(\'mc\')">市值</span>' +
      '<span class="sort-tag' + (sc.field === 'name' ? ' active' : '') + '" onclick="sortStocks(\'name\')">名称</span>' +
      '<span class="sort-tag' + (sc.field === 'tag' ? ' active' : '') + '" onclick="sortStocks(\'tag\')">标签</span>' +
    '</div>' +
    (function () {
      const allTags = getAllTagsCombined();
      if (!allTags.length) return '';
      const chips = allTags.map(function (t) {
        return '<span class="tag-filter-chip' + (tf === t ? ' active' : '') + '" data-tag="' + noteEscape(t) + '" onclick="setTagFilter(this.getAttribute(\'data-tag\'))">' + noteEscape(t) + '</span>';
      }).join('');
      return '<div class="tag-filter-bar">' +
        '<span class="tag-filter-label">标签筛选：</span>' +
        '<span class="tag-filter-chip' + (tf === '__all__' ? ' active' : '') + '" onclick="setTagFilter(\'__all__\')">全部</span>' +
        chips +
        '<span class="tag-filter-chip' + (tf === '__none__' ? ' active' : '') + '" onclick="setTagFilter(\'__none__\')">无标签</span>' +
      '</div>';
    })() +
    legendHtml +
    '<table class="stock-table"><thead><tr>' +
      '<th>' + makeSortHead('名称', 'name') + '</th>' +
      '<th class="num">' + makeSortHead('现价', 'price') + '</th>' +
      '<th class="num">' + makeSortHead('涨跌幅', 'change') + '</th>' +
      '<th class="num">' + makeSortHead('PE', 'pe') + '</th>' +
      '<th class="num">' + makeSortHead('股息率', 'yield') + '</th>' +
      '<th class="num">' + makeSortHead('总市值', 'mc') + '</th>' +
      '<th class="num">' + makeSortHead('距买入', 'buydev') + '</th>' +
      '<th class="num">' + makeSortHead('距卖出', 'selldev') + '</th>' +
      '<th class="num">' + makeSortHead('套利空间', 'arb') + '</th>' +
    '</tr></thead><tbody>' + rows + '</tbody></table>';
}

function sortStocks(field) {
  const sc = window._sortConfig || { field: 'symbol', asc: true };
  if (sc.field === field) {
    sc.asc = !sc.asc;
  } else {
    sc.field = field;
    sc.asc = field === 'buydev';
  }
  window._sortConfig = sc;
  renderStockList();
}

// 标签筛选：再次点击当前标签则取消（回到全部）
function setTagFilter(tag) {
  if (typeof window._tagFilter !== 'undefined' && window._tagFilter === tag) window._tagFilter = '__all__';
  else window._tagFilter = tag;
  renderStockList();
}

// ============= HOME OVERVIEW (relocated from SIX-GATE VIEW MODE TOGGLE block) =============
function showHomeOverview() {
  homeView = 'overview';
  const el = document.getElementById('mainContent');
  el.innerHTML = `
    <button class="back-btn" onclick="homeView='list';renderStockList();">← 返回列表</button>
    <div class="section-box" id="homeOverviewBox"></div>
  `;
  renderSixGateOverview('homeOverviewBox');
}
