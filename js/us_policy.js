// ============= 首页「🇺🇸 美国政策」模块（原生 JS 拼接 innerHTML，全局函数，无框架） =============
// 纯加法扩展：在 js/policy.js 之后加载。本文件只新增全局函数，不改动任何现有逻辑。
// 入口：showUSPolicy() —— 由 js/list.js 列表头的「🇺🇸 美国政策」按钮触发。
// 依赖：window.US_POLICY_DATA（us_policy_data.js）；
//       复用 policy.js 已定义的 escapeHTML() / signalClass() / thermoBar() 等全局工具。
// 样式：直接复用 styles.css 中的 .panel-card / .policy-* / .eval-table / chip / 信号配色，
//       仅新增极少量 .us-* 类型配色类（见 styles.css）。

// 取数据，并对缺失字段做安全兜底，避免任一子模块因数据缺漏而整体报错。
function getUSPolicyData() {
  const d = window.US_POLICY_DATA || {};
  return {
    meta: d.meta || {},
    timeline: d.timeline || [],
    partyCompare: d.partyCompare || {},
    fomc: d.fomc || [],
    congress: d.congress || [],
    directionThemes: d.directionThemes || [],
    forecast: d.forecast || [],
    monetaryPolicy: d.monetaryPolicy || {}
  };
}

// ============= 入口 =============
function showUSPolicy() {
  homeView = 'uspolicy';
  const el = document.getElementById('mainContent');
  const data = getUSPolicyData();

  el.innerHTML =
    '<button class="back-btn" onclick="homeView=\'list\';renderStockList();">← 返回列表</button>' +
    '<div class="list-header" style="margin-bottom:16px">' +
      '<h1>🇺🇸 美国政策</h1>' +
      '<p>美国经济政策分析 · 看美国制度与货币政策对 A股/港股的影响（大选 / 中期选举 / 国情咨文 / FOMC / 预算&债务上限）</p>' +
      '<div class="policy-disclaimer">' + escapeHTML(data.meta.note || '') + '</div>' +
    '</div>' +
    '<div class="panel-card">' +
      '<div class="panel-card-title">🇺🇸 美国政策事件时间轴</div>' +
      renderUSTimeline(data.timeline) +
    '</div>' +
    '<div class="panel-card">' +
      '<div class="panel-card-title">政党政策对比（' + escapeHTML(data.partyCompare.compare || '民主党 vs 共和党') + '）</div>' +
      renderUSPartyCompare(data.partyCompare) +
    '</div>' +
    '<div class="panel-card">' +
      '<div class="panel-card-title">美联储政策定调</div>' +
      renderUSFomc(data.fomc) +
    '</div>' +
    '<div class="panel-card">' +
      '<div class="panel-card-title">国会立法落实</div>' +
      renderUSCongress(data.congress) +
    '</div>' +
    '<div class="panel-card">' +
      '<div class="panel-card-title">政策引导方向 · 投资主题映射（A股/港股/全球）</div>' +
      renderUSDirection(data.directionThemes) +
    '</div>' +
    '<div class="panel-card">' +
      '<div class="panel-card-title">📅 重大会议政策预告（未来12个月 · 2026-07→2027-07）</div>' +
      renderUSForecast(data.forecast) +
    '</div>' +
    '<div class="panel-card">' +
      '<div class="panel-card-title">💵 美国货币政策变化 · 联邦基金利率 / 美债 / 美元指数</div>' +
      renderUSMonetary(data.monetaryPolicy) +
    '</div>' +
    '<div class="mod-refresh-row">' +
      '<button class="mod-refresh-btn" onclick="refreshStaticModule(\'us_policy\', this)">🔄 刷新数据</button>' +
      '<span class="mod-refresh-hint">静态整理快照（us_policy_data.js）· 点此重整理并落库（非实时，无公开接口；更新需重新整理数据文件）</span>' +
    '</div>' +
    '<div class="src-note">数据来源：<b>公开政策与宏观文献整理（白宫行政令 / 国会立法 / 美联储 FOMC 声明 / 财政部国债数据 / 美元指数）</b>，基线为静态样本（<code>us_policy_data.js</code>，人工整理至最近可得时点，非实时）。本「刷新」= 后端重整理并落库（MySQL static_module_data），非实时抓取。</div>';
  // 上下文笔记：美国政策视图挂模块级入口（全局，无个股）
  injectNoteModuleRail('mainContent', 'us_policy', '');
  // 板块说明：美国政策视图挂模块级「📖 说明」入口（与写笔记并排）
  decorateSectionExplainUSPolicy();
}

// ============= 1) 美国政策事件时间轴 =============
// 复用 .policy-timeline / .policy-tl-* 类；类型配色用独立的 usPolicyTypeClass()（不改动 policy.js）。
function renderUSTimeline(timeline) {
  if (!timeline || !timeline.length) return '<div class="placeholder-empty">暂无数据</div>';
  const items = timeline.map(function (ev) {
    const cls = usPolicyTypeClass(ev.type);
    return '<div class="policy-tl-item">' +
      '<span class="policy-tl-dot ' + cls + '"></span>' +
      '<div class="policy-tl-body">' +
        '<div class="policy-tl-head">' +
          '<span class="policy-type-chip ' + cls + '">' + escapeHTML(ev.type) + '</span>' +
          '<span class="policy-tl-name">' + escapeHTML(ev.name) + '</span>' +
          '<span class="policy-tl-date">' + escapeHTML(ev.date) + '</span>' +
        '</div>' +
        (ev.cycle ? '<div class="us-tl-cycle">周期：' + escapeHTML(ev.cycle) + '</div>' : '') +
        '<div class="policy-tl-summary">' + escapeHTML(ev.summary) + '</div>' +
      '</div>' +
    '</div>';
  }).join('');
  return '<div class="policy-timeline">' + items + '</div>';
}

// 美国事件类型 → 配色 class（chip 与时间点圆点共用）。对应 .us-* 类在 styles.css 中仅补配色。
function usPolicyTypeClass(type) {
  switch (type) {
    case '大选': return 'us-election';            // 红
    case '中期选举': return 'us-midterm';          // 蓝
    case '国情咨文': return 'us-sotu';             // 藏青
    case 'FOMC': return 'us-fomc';                // 青
    case '预算&债务上限': return 'us-budget';      // 橙
    default: return 'pt-default';
  }
}

// ============= 2) 政党政策对比（民主党 vs 共和党） =============
// 类比五年规划对比表：行=对比维度，列=民主党 / 共和党。
function renderUSPartyCompare(pc) {
  if (!pc || !pc.dimensions || !pc.dimensions.length) return '<div class="placeholder-empty">暂无数据</div>';
  let html = '<table class="eval-table policy-us-party"><thead><tr>' +
    '<th>对比维度</th>' +
    '<th>民主党</th>' +
    '<th>共和党</th>' +
    '</tr></thead><tbody>';
  pc.dimensions.forEach(function (d) {
    html += '<tr>' +
      '<td><b>' + escapeHTML(d.dim) + '</b></td>' +
      '<td>' + escapeHTML(d.democrat) + '</td>' +
      '<td>' + escapeHTML(d.republican) + '</td>' +
    '</tr>';
  });
  html += '</tbody></table>';
  html += '<div class="policy-next-hint">以上为两党经济主张的典型差异，实际立法受国会席位与总统议程牵制；' +
    '具体以官方法案文本与公告为准。</div>';
  return html;
}

// ============= 3) 美联储政策定调（类比中央经济工作会议） =============
function renderUSFomc(list) {
  if (!list || !list.length) return '<div class="placeholder-empty">暂无数据</div>';
  let html = '';
  list.forEach(function (m) {
    html += '<div class="policy-cewc-item">';
    html += '<div class="policy-cewc-year">' + m.year + ' 年美联储（FOMC）</div>';
    html += '<div class="policy-cewc-line"><span class="policy-k-label">政策定调</span><span>' + escapeHTML(m.tone) + '</span></div>';
    html += '<div class="policy-cewc-line"><span class="policy-k-label">联邦基金利率</span><span>' + escapeHTML(m.fedFunds) + '</span></div>';
    html += '<div class="policy-cewc-line"><span class="policy-k-label">资产负债表</span><span>' + escapeHTML(m.balanceSheet) + '</span></div>';
    if (m.focus && m.focus.length) {
      html += '<div class="cap-sub-label">关注重点</div>' +
        '<div class="policy-chip-row">' +
        m.focus.map(function (f) { return '<span class="policy-focus-chip">' + escapeHTML(f) + '</span>'; }).join('') +
        '</div>';
    }
    if (m.marketSignal) {
      html += '<div class="policy-market-signal">' + escapeHTML(m.marketSignal) + '</div>';
    }
    if (m.note) {
      html += '<div class="us-note">注：' + escapeHTML(m.note) + '</div>';
    }
    html += '</div>';
  });

  // 政策立场温度计：2023 限制性 → 2024 宽松（dir='loose' 蓝→绿渐变）
  html += '<div class="policy-thermo">';
  html += '<div class="cap-sub-label">美联储政策立场温度计（市场最关注的拐点信号）</div>';
  html += thermoBar('立场', '限制性(restrictive)', '宽松(less restrictive)', 'loose');
  html += '</div>';
  return html;
}

// ============= 4) 国会立法落实（类比两会落实） =============
function renderUSCongress(list) {
  if (!list || !list.length) return '<div class="placeholder-empty">暂无数据</div>';
  let html = '<table class="eval-table policy-lh-table"><thead><tr>' +
    '<th>年份</th><th>关键经济立法 / 落实</th>' +
    '</tr></thead><tbody>';
  list.forEach(function (y) {
    html += '<tr>' +
      '<td><b>' + y.year + '</b>' + (y.note ? '<div class="policy-lh-note">' + escapeHTML(y.note) + '</div>' : '') + '</td>' +
      '<td>' + (y.focus && y.focus.length
        ? y.focus.map(function (f) { return '<span class="policy-focus-chip">' + escapeHTML(f) + '</span>'; }).join('')
        : '—') + '</td>' +
    '</tr>';
  });
  html += '</tbody></table>';
  return html;
}

// ============= 5) 政策引导方向 · 投资主题映射（类比 renderPolicyDirection） =============
function renderUSDirection(themes) {
  if (!themes || !themes.length) return '<div class="placeholder-empty">暂无数据</div>';
  let html = '<div class="policy-dir-grid">';
  themes.forEach(function (t) {
    const sigCls = signalClass(t.signal);
    html += '<div class="policy-dir-card">' +
      '<div class="policy-dir-head">' +
        '<span class="policy-dir-theme">' + escapeHTML(t.theme) + '</span>' +
        '<span class="policy-signal-tag ' + sigCls + '">' + escapeHTML(t.signal) + '</span>' +
      '</div>' +
      '<div class="cap-sub-label">政策高频词</div>' +
      '<div class="policy-chip-row">' + (t.keywords || []).map(function (k) { return '<span class="policy-kw-chip">' + escapeHTML(k) + '</span>'; }).join('') + '</div>' +
      '<div class="cap-sub-label">关联行业板块（A股/港股/全球）</div>' +
      '<div class="policy-chip-row">' + (t.sectors || []).map(function (s) { return '<span class="policy-sector-chip">' + escapeHTML(s) + '</span>'; }).join('') + '</div>' +
    '</div>';
  });
  html += '</div>';
  return html;
}

// ============= 6) 重大会议政策预告（未来12个月）· 类比 renderPolicyForecast =============
// 时间轴形式：每条 = period 徽标 + event 标题 + 4 维度块（相关议题/可能影响/大致预判/着重关注）。
// 数据性质：基于历史规律与公开信息的"大致预判"，非官方日程，以官方公告为准。
function renderUSForecast(list) {
  if (!list || !list.length) return '<div class="placeholder-empty">暂无数据</div>';

  const disclaimer = '本预告为基于历史规律与公开信息的<b>大致预判</b>，非官方日程，' +
    '具体时间/议题以美联储、白宫与国会官方公告为准，仅供预期管理参考。';

  const items = list.map(function (f) {
    const topics = (f.topics || []).map(function (t) {
      return '<span class="policy-fc-chip">' + escapeHTML(t) + '</span>';
    }).join('');
    const watch = (f.watch || []).map(function (w) {
      return '<span class="policy-fc-watch">' + escapeHTML(w) + '</span>';
    }).join('');

    return '<div class="policy-fc-item">' +
      '<span class="policy-fc-dot"></span>' +
      '<div class="policy-fc-body">' +
        '<div class="policy-fc-head">' +
          '<span class="policy-fc-period">' + escapeHTML(f.period) + '</span>' +
          '<span class="policy-fc-event">' + escapeHTML(f.event) + '</span>' +
        '</div>' +
        '<div class="policy-fc-dims">' +
          '<div class="policy-fc-dim">' +
            '<div class="policy-fc-dim-title">相关议题</div>' +
            '<div class="policy-fc-chip-row">' + topics + '</div>' +
          '</div>' +
          '<div class="policy-fc-dim">' +
            '<div class="policy-fc-dim-title">可能影响</div>' +
            '<div class="policy-fc-text">' + escapeHTML(f.impact) + '</div>' +
          '</div>' +
          '<div class="policy-fc-dim">' +
            '<div class="policy-fc-dim-title">大致预判</div>' +
            '<div class="policy-fc-text">' + escapeHTML(f.prediction) + '</div>' +
          '</div>' +
          '<div class="policy-fc-dim">' +
            '<div class="policy-fc-dim-title">着重关注</div>' +
            '<div class="policy-fc-watch-row">' + watch + '</div>' +
          '</div>' +
        '</div>' +
      '</div>' +
    '</div>';
  }).join('');

  // 底部常规宏观节奏提示
  const rhythmNote = '常规宏观节奏：FOMC 每年 8 次（约每 6 周一次）、非农就业每月第一周五、CPI 每月中旬公布，均影响全球预期与资产定价。';

  return '<div class="policy-fc-disclaimer">' + disclaimer + '</div>' +
    '<div class="policy-fc-timeline">' + items + '</div>' +
    '<div class="policy-fc-rhythm">' + escapeHTML(rhythmNote) + '</div>';
}

// ============= 7) 美国货币政策变化（联邦基金利率 / 10Y 美债 / 美元指数 DXY） =============
// 读取 data.series / summary / indicators / watch / transmission，渲染成第 7 张卡的内部内容。
// 注意：本函数仅返回卡片「内部」HTML，不含 .panel-card 外层（外层由 showUSPolicy 包裹）。
function renderUSMonetary(data) {
  if (!data || (!data.series && !data.summary)) return '<div class="placeholder-empty">暂无数据</div>';
  const d = data || {};
  const meta = d.meta || {};
  const series = Array.isArray(d.series) ? d.series : [];
  const indicators = Array.isArray(d.indicators) ? d.indicators : [];
  const watch = Array.isArray(d.watch) ? d.watch : [];

  let html = '';

  // 1) 顶部说明（小字灰色，代表性/以公告为准）
  if (meta.note) {
    html += '<div class="policy-money-note">' + escapeHTML(meta.note) + '</div>';
  }

  // 2) 周期概述
  if (d.summary) {
    html += '<div class="policy-money-summary">' + escapeHTML(d.summary) + '</div>';
  }

  // 3) 指标概览条（chips 风格，dir 决定箭头与配色）
  if (indicators.length) {
    html += '<div class="cap-sub-label">指标概览（方向）</div>';
    html += '<div class="policy-money-ind-row">';
    indicators.forEach(function (it) {
      let arrow = '→';
      let cls = 'pm-flat';
      if (it.dir === 'down') { arrow = '↓'; cls = 'pm-down'; }   // 宽松：绿色
      else if (it.dir === 'up') { arrow = '↑'; cls = 'pm-up'; }  // 收紧：红色
      html += '<div class="policy-money-ind">' +
        '<span class="policy-money-ind-name">' + escapeHTML(it.name) + '</span>' +
        '<span class="policy-money-ind-dir ' + cls + '">' + arrow + '</span>' +
        '<span class="policy-money-ind-note">' + escapeHTML(it.note || '') + '</span>' +
      '</div>';
    });
    html += '</div>';
  }

  // 4) 关键节点变化表（核心）：列 = 日期 | 联邦基金利率 | 10Y 美债 | 美元指数 DXY | 事件
  if (series.length) {
    html += '<div class="cap-sub-label">关键节点变化（最新在上 · 与更早时点比较）</div>';
    html += '<div class="policy-money-table-wrap">';
    html += '<table class="eval-table policy-money-table"><thead><tr>' +
      '<th>日期</th>' +
      '<th class="num">联邦基金利率</th>' +
      '<th class="num">10Y 美债</th>' +
      '<th class="num">美元指数 DXY</th>' +
      '<th>事件</th>' +
      '</tr></thead><tbody>';

    series.forEach(function (row, i) {
      const next = series[i + 1] || null;
      const rateCols = ['fedFunds', 'ust10y'];
      const mark = {};
      // 利率/美债：下降→绿↓，上升→红↑，持平→灰—
      rateCols.forEach(function (f) {
        let m = '';
        if (next) {
          const cur = parseFloat(String(row[f]).replace('%', ''));
          const nxt = parseFloat(String(next[f]).replace('%', ''));
          if (cur < nxt) m = '<span class="pm-down">↓</span>';
          else if (cur > nxt) m = '<span class="pm-up">↑</span>';
          else m = '<span class="pm-flat">—</span>';
        }
        mark[f] = m;
      });
      // DXY：变大=美元走强（红↑），变小=走弱（绿↓），持平灰—
      let dxyMark = '';
      if (next) {
        const cur = parseFloat(row.dxy);
        const nxt = parseFloat(next.dxy);
        if (cur > nxt) dxyMark = '<span class="pm-up">↑ 走强</span>';
        else if (cur < nxt) dxyMark = '<span class="pm-down">↓ 走弱</span>';
        else dxyMark = '<span class="pm-flat">—</span>';
      }

      html += '<tr>' +
        '<td><b>' + escapeHTML(row.date) + '</b></td>' +
        '<td class="num">' + escapeHTML(row.fedFunds) + (mark.fedFunds ? ' ' + mark.fedFunds : '') + '</td>' +
        '<td class="num">' + escapeHTML(row.ust10y) + (mark.ust10y ? ' ' + mark.ust10y : '') + '</td>' +
        '<td class="num">' + escapeHTML(row.dxy) + (dxyMark ? ' ' + dxyMark : '') + '</td>' +
        '<td class="policy-money-event">' + escapeHTML(row.event) + '</td>' +
      '</tr>';
    });
    html += '</tbody></table></div>';

    // 5) DXY 小注：点出美元走强/走弱的语义
    html += '<div class="policy-money-fx-note">美元指数 DXY 小注：数值变大代表美元走强（红↑），变小代表美元走弱（绿↓）；' +
      '美元走强通常压制新兴市场与港股/A股外资风险偏好。</div>';
  }

  // 6) 对 A股/港股传导：中美利差→人民币汇率→北向资金→A股估值
  if (d.transmission) {
    html += '<div class="cap-sub-label">对 A股 / 港股传导</div>';
    html += '<div class="us-transmission">' + escapeHTML(d.transmission) + '</div>';
  }

  // 7) 着重关注：watch 芯片高亮（复用 .policy-fc-watch 风格）
  if (watch.length) {
    html += '<div class="cap-sub-label">着重关注 · 最该盯的货币信号</div>';
    html += '<div class="policy-fc-watch-row">';
    watch.forEach(function (w) {
      html += '<span class="policy-fc-watch">' + escapeHTML(w) + '</span>';
    });
    html += '</div>';
  }

  return html;
}
