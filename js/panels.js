// ============= DETAIL TABS · 技术面 / 基本面 / 情绪面 (P0 占位框架) =============
// 纯加法扩展：本文件在 detail.js 之后加载，通过"运行时包装"在不改动 detail.js 任何逻辑的前提下，
// 为详情页注入 4 个 Tab（买卖测算 / 技术面 / 基本面 / 情绪面）。
// 关键不变量：Tab 切换只做 display 显隐 + scrollTop=0，买卖测算面板 (trade) 永不因 Tab 切换而重渲染，
// 因此输入值 / 模式 / reset 状态全部保留。

// 当前激活的详情 Tab：'trade' | 'tech' | 'fund' | 'sent'
let currentDetailTab = 'trade';

// ---- 运行时包装 showDetail / renderDetail（detail.js 零改动） ----
const _origShowDetail = showDetail;
showDetail = function (id) {
  currentDetailTab = 'trade'; // 从列表/总览点进任意股，默认停在买卖测算
  _origShowDetail(id);
};

const _origRenderDetail = renderDetail;
renderDetail = function () {
  _origRenderDetail(); // 原逻辑零改动：重建 #mainContent 为完整买卖测算内容，并调用 updateCalculations(s)
  injectDetailTabs();  // 读 #mainContent 原内容 → 重排为 Tab 栏 + 4 个 pane → 按 currentDetailTab 显隐
};

// ============= MOCK 数据（内嵌，与 state/data 解耦） =============
// 用 null / 空数组表示"无数据"，渲染时统一走占位卡或显 "—"。
// 未来接真数据只需替换这三个常量对象，面板函数不变。
const MOCK_TECH = {
  kline: {
    note: '示例K线·待接入',
    period: '日',
    periods: ['日', '周', '月'],
    ma: [5, 10, 20],
    hasVolume: true
  },
  capital: {
    mainNetInflow: null,
    last5Bars: [null, null, null, null, null],
    northbound: null, // 实际由 s 决定：港股显 "—"
    flows: { super: null, big: null, mid: null, small: null },
    priceVolLabel: null
  }
};

const MOCK_FUNDAMENTAL = {
  financials: {
    revenue: { val: null, yoy: null },
    netProfit: { val: null, yoy: null },
    grossMargin: { val: null, yoy: null },
    roe: { val: null, yoy: null }
  },
  reports: { income: [], balance: [], cashflow: [] },
  capability: { scores: { 盈利: null, 成长: null, 偿债: null, 运营: null } },
  industry: { tags: [], pePercentile: null, pbPercentile: null, prosperity: null, comparables: [] },
  policy: { timeline: [], stance: '利好' }
};

const MOCK_SENTIMENT = {
  news: [{ title: '示例新闻标题', sentiment: '中性', time: '示例' }],
  newsSentimentDist: { pos: null, neu: null, neg: null },
  heat: {
    searchTrend: [],
    discussTrend: [],
    rank: null,
    socialBullBear: { bull: null, bear: null }
  }
};

// ============= Tab 注入与切换 =============
// 读 #mainContent 原内容 → 重排为：Tab 栏 + 4 个 pane（原内容包进 #tab-trade，其余 3 个空 pane）→ 按 currentDetailTab 显隐
function injectDetailTabs() {
  const mainEl = document.getElementById('mainContent');
  if (!mainEl) return;
  const s = allStocks.find(x => x.id === currentStockId);
  if (!s) return;

  // 1) 抓取 _origRenderDetail 写好的完整买卖测算内容
  const tradeHTML = mainEl.innerHTML;

  // 2) 重排为 Tab 栏 + 4 个 pane
  mainEl.innerHTML =
    '<div id="detailTabBar">' + renderDetailTabBar(currentDetailTab) + '</div>' +
    '<div id="tab-trade" class="detail-tab-pane">' + tradeHTML + '</div>' +
    '<div id="tab-tech" class="detail-tab-pane"></div>' +
    '<div id="tab-fund" class="detail-tab-pane"></div>' +
    '<div id="tab-sent" class="detail-tab-pane"></div>';

  // 3) 按当前 Tab 显隐（非 trade 时惰性渲染对应面板）
  showDetailPane(currentDetailTab, s);
}

// 4 个 Tab 按钮。技术面/基本面/情绪面带"示例"角标。
function renderDetailTabBar(active) {
  const tabs = [
    { key: 'trade', label: '买卖测算', example: false },
    { key: 'tech', label: '技术面', example: true },
    { key: 'fund', label: '基本面', example: true },
    { key: 'sent', label: '情绪面', example: true }
  ];
  return tabs.map(t => {
    const cls = 'detail-tab-btn' + (t.key === active ? ' active' : '');
    const badge = t.example ? '<span class="example-badge">示例</span>' : '';
    return '<div class="' + cls + '" data-tab="' + t.key + '" onclick="switchDetailTab(\'' + t.key + '\')">' +
      t.label + badge + '</div>';
  }).join('');
}

// 切换 Tab：设置全局状态 → 显隐 pane → 非 trade 渲染对应面板 → 滚动归零。
// 注意：切回 trade 时【绝不】重渲染买卖测算面板，仅 display 切换 + scrollTop=0，输入/模式/reset 状态全部保留。
function switchDetailTab(tab) {
  currentDetailTab = tab;
  const s = allStocks.find(x => x.id === currentStockId);
  if (!s) return;
  showDetailPane(tab, s);
}

// 按 tab 显隐 pane，并在非 trade 时渲染面板（每次切换都重渲染，开销可忽略、无状态）。
function showDetailPane(tab, s) {
  // Tab 按钮 active 态
  const bar = document.getElementById('detailTabBar');
  if (bar) {
    bar.querySelectorAll('.detail-tab-btn').forEach(btn => {
      btn.classList.toggle('active', btn.getAttribute('data-tab') === tab);
    });
  }
  // pane 显隐
  ['trade', 'tech', 'fund', 'sent'].forEach(t => {
    const pane = document.getElementById('tab-' + t);
    if (pane) pane.classList.toggle('active', t === tab);
  });
  // 非 trade：惰性渲染（trade 永不在此重渲染，状态由 DOM 直接保留）
  if (tab === 'tech') renderTechPanel(s);
  else if (tab === 'fund') renderFundamentalPanel(s);
  else if (tab === 'sent') renderSentimentPanel(s);
  // 滚动归零
  const main = document.querySelector('.main');
  if (main) main.scrollTop = 0;
}

// ============= 统一占位卡 =============
// 标题 + "示例"角标 + 主体。主体为空 (empty=true) 时统一呈"示例数据·待接入"灰色占位。
function renderPlaceholderCard(title, bodyHTML, opts) {
  const o = opts || {};
  const badge = o.badge === false ? '' : '<span class="example-badge">示例</span>';
  let body;
  if (o.empty === true || (o.empty !== false && !bodyHTML)) {
    body = '<div class="placeholder-empty">示例数据·待接入</div>';
  } else {
    body = bodyHTML;
  }
  return (
    '<div class="panel-card">' +
      '<div class="panel-card-title">' + title + badge + '</div>' +
      body +
    '</div>'
  );
}

// ============= 通用骨架小工具 =============
// 占比条（val 为 0-100 数字或 null）。null → 灰色骨架占位。
function renderPercentBar(label, val, color) {
  const pct = (typeof val === 'number' && val >= 0) ? Math.min(100, Math.max(0, val)) : null;
  const fill = pct === null
    ? '<div class="flow-fill skel-fill"></div>'
    : '<div class="flow-fill" style="width:' + pct + '%;background:' + (color || '#4e9af1') + '"></div>';
  return '<div class="flow-row">' +
    '<span class="flow-label">' + label + '</span>' +
    '<div class="flow-track">' + fill + '</div>' +
    '<span class="flow-val">' + (pct === null ? '示例' : pct + '%') + '</span>' +
    '</div>';
}

// 近 N 日柱状占位骨架
function renderSkeletonBars(n, caption) {
  let bars = '';
  for (let i = 0; i < n; i++) bars += '<div class="skel-bar"></div>';
  return '<div class="skel-bars">' + bars + '</div>' +
    (caption ? '<div class="skel-cap">' + caption + '</div>' : '');
}

// 迷你趋势图占位
function renderSkeletonMini(caption) {
  return '<div class="skel-mini"><span class="skel-cap">' + (caption || '示例') + '</span></div>';
}

// 财报指标占位（含同比箭头占位）
function renderMetricPlaceholder(label, m) {
  const val = (m && m.val != null) ? m.val : '示例数据·待接入';
  const yoy = (m && m.yoy != null) ? (m.yoy >= 0 ? '+' : '') + m.yoy + '%' : '—';
  return '<div class="metric-ph">' +
    '<span class="metric-ph-label">' + label + '</span>' +
    '<span class="metric-ph-val">' + val + '</span>' +
    '<span class="metric-ph-yoy">同比 ' + yoy + '</span>' +
    '</div>';
}

// ============= 技术面面板 =============
function renderTechPanel(s) {
  const el = document.getElementById('tab-tech');
  if (!el) return;
  const t = MOCK_TECH;

  // K线占位区
  const klineHTML = renderPlaceholderCard('K线',
    '<div class="skel-chart">' +
      '<div class="skel-chart-label">' + t.kline.note + '</div>' +
      '<div class="kline-periods">' +
        t.kline.periods.map(p => '<button class="kline-period-btn" disabled>' + p + '</button>').join('') +
      '</div>' +
      '<div class="kline-ma">' +
        t.kline.ma.map(m => '<span class="ma-line ma' + m + '">MA' + m + '</span>').join('') +
      '</div>' +
      (t.kline.hasVolume ? '<div class="skel-volume">成交量副图·示例</div>' : '') +
    '</div>',
    { empty: false }
  );

  // 买卖资金分析
  const isHK = String(s.market).toLowerCase() === 'hk' || String(s.symbol).toUpperCase().endsWith('.HK');
  const c = t.capital;
  const capitalHTML = renderPlaceholderCard('买卖资金分析',
    '<div class="cap-row"><span class="cap-label">主力资金净流入</span>' +
      '<span class="cap-val placeholder-text">示例数据·待接入</span></div>' +
    '<div class="cap-sub"><div class="cap-sub-label">近5日主力净流入</div>' +
      renderSkeletonBars(c.last5Bars.length, '示例') + '</div>' +
    '<div class="cap-row"><span class="cap-label">北向资金（陆股通）</span>' +
      '<span class="cap-val">' + (isHK ? '—' : '示例数据·待接入') + '</span></div>' +
    '<div class="cap-sub"><div class="cap-sub-label">资金流向占比（超大 / 大 / 中 / 小单）</div>' +
      renderPercentBar('超大单', c.flows.super) +
      renderPercentBar('大单', c.flows.big) +
      renderPercentBar('中单', c.flows.mid) +
      renderPercentBar('小单', c.flows.small) + '</div>' +
    '<div class="cap-row"><span class="cap-label">量价关系</span>' +
      '<span class="cap-val"><span class="price-vol-tag">示例</span></span></div>',
    { empty: false }
  );

  el.innerHTML =
    '<div class="section-title">技术面</div>' +
    '<div id="techKline">' + klineHTML + '</div>' +
    '<div id="techCapital">' + capitalHTML + '</div>';
}

// ============= 基本面面板 =============
function renderFundamentalPanel(s) {
  const el = document.getElementById('tab-fund');
  if (!el) return;
  const f = MOCK_FUNDAMENTAL;

  // 财报分析
  const fin = f.financials;
  const finHTML = renderPlaceholderCard('财报分析',
    renderMetricPlaceholder('营收', fin.revenue) +
    renderMetricPlaceholder('净利润', fin.netProfit) +
    renderMetricPlaceholder('毛利率', fin.grossMargin) +
    renderMetricPlaceholder('ROE', fin.roe) +
    '<div class="cap-sub-label">三张报表摘要</div>' +
    '<div class="placeholder-empty sm">示例数据·待接入</div>' +
    '<div class="cap-sub-label">能力评分</div>' +
    renderPercentBar('盈利', f.capability.scores.盈利) +
    renderPercentBar('成长', f.capability.scores.成长) +
    renderPercentBar('偿债', f.capability.scores.偿债) +
    renderPercentBar('运营', f.capability.scores.运营),
    { empty: false }
  );

  // 行业分析
  const ind = f.industry;
  const hasTags = ind.tags && ind.tags.length > 0;
  const indHTML = renderPlaceholderCard('行业分析',
    '<div class="cap-sub-label">行业标签</div>' +
    (hasTags ? ind.tags.map(t => '<span class="metric-tag">' + t + '</span>').join(' ') : '<div class="placeholder-empty sm">示例数据·待接入</div>') +
    '<div class="cap-sub-label">行业估值分位</div>' +
    renderPercentBar('PE分位', ind.pePercentile) +
    renderPercentBar('PB分位', ind.pbPercentile) +
    '<div class="cap-sub-label">景气指数</div>' +
    (ind.prosperity != null ? '<span class="metric-ph-val">' + ind.prosperity + '</span>' : '<div class="placeholder-empty sm">示例数据·待接入</div>') +
    '<div class="cap-sub-label">可比公司</div>' +
    (ind.comparables.length ? ind.comparables.map(c => '<div class="comparable-row">' + c + '</div>').join('') : '<div class="placeholder-empty sm">示例数据·待接入</div>'),
    { empty: false }
  );

  // 政策分析
  const pol = f.policy;
  const polHTML = renderPlaceholderCard('政策分析',
    '<div class="cap-sub-label">政策事件时间线</div>' +
    (pol.timeline.length ? pol.timeline.map(ev =>
        '<div class="policy-item"><span class="policy-date">' + (ev.date || '示例') + '</span>' +
        '<span class="policy-text">' + (ev.text || '示例政策事件') + '</span></div>').join('')
      : '<div class="placeholder-empty sm">示例数据·待接入</div>') +
    '<div class="cap-sub-label">政策倾向</div>' +
    '<span class="stance-tag stance-' + pol.stance + '">' + pol.stance + '（示例）</span>',
    { empty: false }
  );

  el.innerHTML =
    '<div class="section-title">基本面</div>' +
    '<div id="fundFinancials">' + finHTML + '</div>' +
    '<div id="fundIndustry">' + indHTML + '</div>' +
    '<div id="fundPolicy">' + polHTML + '</div>';
}

// ============= 情绪面面板 =============
function renderSentimentPanel(s) {
  const el = document.getElementById('tab-sent');
  if (!el) return;
  const m = MOCK_SENTIMENT;

  // 相关新闻
  const newsHTML = renderPlaceholderCard('相关新闻',
    '<div class="cap-sub-label">新闻流</div>' +
    m.news.map(n =>
      '<div class="news-item">' +
        '<span class="news-sent news-' + n.sentiment + '">' + n.sentiment + '</span>' +
        '<span class="news-title">' + n.title + '</span>' +
        '<span class="news-time">' + n.time + '</span>' +
      '</div>').join('') +
    '<div class="cap-sub-label">新闻情绪分布</div>' +
    renderPercentBar('正面', m.newsSentimentDist.pos, '#27ae60') +
    renderPercentBar('中性', m.newsSentimentDist.neu, '#999') +
    renderPercentBar('负面', m.newsSentimentDist.neg, '#e74c3c'),
    { empty: false }
  );

  // 热度
  const heat = m.heat;
  const heatHTML = renderPlaceholderCard('热度',
    '<div class="cap-sub-label">搜索热度趋势</div>' + renderSkeletonMini('示例') +
    '<div class="cap-sub-label">讨论热度趋势</div>' + renderSkeletonMini('示例') +
    '<div class="cap-sub-label">关注度排名</div>' +
    (heat.rank != null ? '<span class="metric-ph-val">' + heat.rank + '</span>' : '<div class="placeholder-empty sm">示例数据·待接入</div>') +
    '<div class="cap-sub-label">社媒多空情绪</div>' +
    renderPercentBar('看多', heat.socialBullBear.bull, '#e74c3c') +
    renderPercentBar('看空', heat.socialBullBear.bear, '#27ae60'),
    { empty: false }
  );

  el.innerHTML =
    '<div class="section-title">情绪面</div>' +
    '<div id="sentNews">' + newsHTML + '</div>' +
    '<div id="sentHeat">' + heatHTML + '</div>';
}
