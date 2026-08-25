// ============= 首页「中国国家政策」模块（原生 JS 拼接 innerHTML，全局函数，无框架） =============
// 纯加法扩展：在 panels.js 之后加载。本文件只新增全局函数，不改动任何现有逻辑。
// 入口：showNationalPolicy() —— 由 js/list.js 列表头的「🏛️ 国家政策」按钮触发。
// 依赖：window.NATIONAL_POLICY_DATA（policy_data.js）。

// 取数据，并对缺失字段做安全兜底，避免任一子模块因数据缺漏而整体报错。
function getNationalPolicyData() {
  const d = window.NATIONAL_POLICY_DATA || {};
  return {
    meta: d.meta || {},
    timeline: d.timeline || [],
    fiveYearPlans: d.fiveYearPlans || {},
    cewc: d.cewc || [],
    lianghui: d.lianghui || [],
    directionThemes: d.directionThemes || [],
    forecast: d.forecast || [],
    monetaryPolicy: d.monetaryPolicy || {}
  };
}

// ============= 入口 =============
function showNationalPolicy() {
  homeView = 'policy';
  const el = document.getElementById('mainContent');
  const data = getNationalPolicyData();

  el.innerHTML =
    '<button class="back-btn" onclick="homeView=\'list\';renderStockList();">← 返回列表</button>' +
    '<div class="list-header" style="margin-bottom:16px">' +
      '<h1>🏛️ 中国国家政策</h1>' +
      '<p>国家重大政策事件分析 · 看政策引导方向（党代会 / 五年规划 / 中央经济工作会议 / 两会）</p>' +
      '<div class="policy-disclaimer">' + escapeHTML(data.meta.note || '') + '</div>' +
    '</div>' +
    '<div class="panel-card">' +
      '<div class="panel-card-title">政策事件时间轴</div>' +
      renderPolicyTimeline(data.timeline) +
    '</div>' +
    '<div class="panel-card">' +
      '<div class="panel-card-title">五年规划对比（' + escapeHTML(data.fiveYearPlans.compare || '十四五 vs 十三五') + '）</div>' +
      renderFiveYearPlanCompare(data.fiveYearPlans) +
    '</div>' +
    '<div class="panel-card">' +
      '<div class="panel-card-title">中央经济工作会议基调</div>' +
      renderCewc(data.cewc) +
    '</div>' +
    '<div class="panel-card">' +
      '<div class="panel-card-title">💰 货币政策 · 利率与汇率变化</div>' +
      renderMonetaryPolicy(data.monetaryPolicy) +
    '</div>' +
    '<div class="panel-card">' +
      '<div class="panel-card-title">两会落实</div>' +
      renderLiangHui(data.lianghui) +
    '</div>' +
    '<div class="panel-card">' +
      '<div class="panel-card-title">政策引导方向 · 投资主题映射</div>' +
      renderPolicyDirection(data.directionThemes) +
    '</div>' +
    '<div class="panel-card">' +
      '<div class="panel-card-title">📅 重大会议政策预告（未来12个月）</div>' +
      renderPolicyForecast(data.forecast) +
    '</div>' +
    '<div class="mod-refresh-row">' +
      '<button class="mod-refresh-btn" onclick="refreshStaticModule(\'policy\', this)">🔄 刷新数据</button>' +
      '<span class="mod-refresh-hint">静态整理快照（policy_data.js）· 点此重整理并落库（非实时，无公开接口；更新需重新整理数据文件）</span>' +
    '</div>' +
    '<div class="src-note">数据来源：<b>公开政策文献整理（党代会报告 / 五年规划 / 中央经济工作会议公报 / 政府工作报告 / 央行货币政策执行报告）</b>，基线为静态样本（<code>policy_data.js</code>，人工整理至最近可得会议，非实时）。本「刷新」= 后端重整理并落库（MySQL static_module_data），非实时抓取。</div>';
}

// ============= 1) 政策事件时间轴 =============
function renderPolicyTimeline(timeline) {
  if (!timeline || !timeline.length) return '<div class="placeholder-empty">暂无数据</div>';
  const items = timeline.map(function (ev) {
    const cls = policyTypeClass(ev.type);
    return '<div class="policy-tl-item">' +
      '<span class="policy-tl-dot ' + cls + '"></span>' +
      '<div class="policy-tl-body">' +
        '<div class="policy-tl-head">' +
          '<span class="policy-type-chip ' + cls + '">' + escapeHTML(ev.type) + '</span>' +
          '<span class="policy-tl-name">' + escapeHTML(ev.name) + '</span>' +
          '<span class="policy-tl-date">' + escapeHTML(ev.date) + '</span>' +
        '</div>' +
        '<div class="policy-tl-summary">' + escapeHTML(ev.summary) + '</div>' +
      '</div>' +
    '</div>';
  }).join('');
  return '<div class="policy-timeline">' + items + '</div>';
}

// ============= 2) 五年规划对比 =============
function renderFiveYearPlanCompare(fp) {
  if (!fp || (!fp.previous && !fp.current && !fp.next)) return '<div class="placeholder-empty">暂无数据</div>';
  const prev = fp.previous || {};
  const cur = fp.current || {};
  const next = fp.next || {};

  // 表：行=对比维度，列=十三五 / 十四五 / 十五五
  const rows = [
    { dim: '发展主题', a: (prev.themes || []).join('、'), b: (cur.themes || []).join('、'), c: (next.themes || []).join('、') },
    { dim: '增长目标', a: prev.gdp || '—', b: cur.gdp || '—', c: next.gdp || '—' },
    { dim: '重点亮点', a: (prev.highlights || []).join('、'), b: (cur.highlights || []).join('、'), c: (next.highlights || []).join('、') }
  ];

  let html = '<table class="eval-table policy-plan-table"><thead><tr>' +
    '<th>对比维度</th>' +
    '<th>' + escapeHTML(prev.name || '十三五') + '</th>' +
    '<th>' + escapeHTML(cur.name || '十四五') + '</th>' +
    '<th>' + escapeHTML(next.name || '十五五') + '</th>' +
    '</tr></thead><tbody>';
  rows.forEach(function (r) {
    html += '<tr>' +
      '<td><b>' + escapeHTML(r.dim) + '</b></td>' +
      '<td>' + escapeHTML(r.a) + '</td>' +
      '<td>' + escapeHTML(r.b) + '</td>' +
      '<td>' + escapeHTML(r.c) + '</td>' +
    '</tr>';
  });
  html += '</tbody></table>';

  // 十四五 vs 十三五 的 changes 数组
  if (fp.changes && fp.changes.length) {
    html += '<div class="cap-sub-label">十四五 vs 十三五 · 核心变化</div>';
    html += '<div class="policy-changes">';
    fp.changes.forEach(function (ch) {
      html += '<div class="policy-change-row">' +
        '<span class="policy-change-dim">' + escapeHTML(ch.dimension) + '</span>' +
        '<span class="policy-change-from">' + escapeHTML(ch.from) + '</span>' +
        '<span class="policy-change-arrow">→</span>' +
        '<span class="policy-change-to">' + escapeHTML(ch.to) + '</span>' +
        '<span class="policy-change-note">' + escapeHTML(ch.note || '') + '</span>' +
      '</div>';
    });
    html += '</div>';
  }

  // 十五五灰卡提示：详细量化目标待权威源
  html += '<div class="policy-next-hint">十五五（2026-2030）：详细量化目标待权威源发布（status: ' +
    escapeHTML(next.status || 'pending') + '）。以上方向性关键词为原型演示整理，正式上线需以官方规划文本为准。</div>';
  return html;
}

// ============= 3) 中央经济工作会议基调 =============
function renderCewc(list) {
  if (!list || !list.length) return '<div class="placeholder-empty">暂无数据</div>';
  let html = '';
  list.forEach(function (m) {
    html += '<div class="policy-cewc-item">';
    html += '<div class="policy-cewc-year">' + m.year + ' 年中央经济工作会议</div>';
    html += '<div class="policy-cewc-line"><span class="policy-k-label">总基调</span><span>' + escapeHTML(m.tone) + '</span></div>';
    html += '<div class="policy-cewc-line"><span class="policy-k-label">财政</span><span>' + escapeHTML(m.fiscal) + '</span></div>';
    html += '<div class="policy-cewc-line"><span class="policy-k-label">货币</span><span>' + escapeHTML(m.monetary) + '</span></div>';
    if (m.focus && m.focus.length) {
      html += '<div class="cap-sub-label">重点工作</div>' +
        '<div class="policy-chip-row">' +
        m.focus.map(function (f) { return '<span class="policy-focus-chip">' + escapeHTML(f) + '</span>'; }).join('') +
        '</div>';
    }
    if (m.marketSignal) {
      html += '<div class="policy-market-signal">' + escapeHTML(m.marketSignal) + '</div>';
    }
    html += '</div>';
  });

  // 政策基调温度计：货币 稳健→适度宽松；财政 积极→更加积极（偏松用蓝/绿）
  html += '<div class="policy-thermo">';
  html += '<div class="cap-sub-label">政策基调温度计（市场最关注的拐点信号）</div>';
  html += thermoBar('货币', '稳健', '适度宽松', 'loose');
  html += thermoBar('财政', '积极', '更加积极', 'loose');
  html += '</div>';
  return html;
}

// 温度计小条：from → to，dir='loose' 用蓝→绿渐变直观显示转向宽松
function thermoBar(label, fromTxt, toTxt, dir) {
  const fillCls = dir === 'loose' ? 'policy-thermo-fill-loose' : 'policy-thermo-fill-tight';
  const dirTxt = dir === 'loose' ? '转向宽松' : '转向收紧';
  return '<div class="policy-thermo-row">' +
    '<span class="policy-thermo-label">' + escapeHTML(label) + '</span>' +
    '<div class="policy-thermo-track"><span class="policy-thermo-fill ' + fillCls + '"></span></div>' +
    '<span class="policy-thermo-from">' + escapeHTML(fromTxt) + '</span>' +
    '<span class="policy-thermo-arrow">→</span>' +
    '<span class="policy-thermo-to">' + escapeHTML(toTxt) + '</span>' +
    '<span class="policy-thermo-dir ' + fillCls + '">' + dirTxt + '</span>' +
  '</div>';
}

// ============= 3.5) 货币政策（利率 / 汇率变化）· 新增子卡 =============
// 读取 data.series / summary / indicators / meta / watch，渲染成第 4 张卡的内部内容。
// 注意：本函数仅返回卡片「内部」HTML，不含 .panel-card 外层（外层由 showNationalPolicy 包裹）。
// 数据性质：利率/汇率来自央行与外汇交易中心，以下为代表性区间，以官方公告为准。
function renderMonetaryPolicy(data) {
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
    html += '<div class="cap-sub-label">指标概览（宽松方向）</div>';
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

  // 4) 关键节点变化表（核心）：列 = 日期 | 1Y LPR | 5Y LPR | MLF | 存准率 | USD/CNY | 事件
  if (series.length) {
    html += '<div class="cap-sub-label">关键节点变化（最新在上 · 与更早时点比较）</div>';
    html += '<div class="policy-money-table-wrap">';
    html += '<table class="eval-table policy-money-table"><thead><tr>' +
      '<th>日期</th>' +
      '<th class="num">1Y LPR</th>' +
      '<th class="num">5Y LPR</th>' +
      '<th class="num">MLF</th>' +
      '<th class="num">存准率</th>' +
      '<th class="num">USD/CNY</th>' +
      '<th>事件</th>' +
      '</tr></thead><tbody>';

    series.forEach(function (row, i) {
      const next = series[i + 1] || null;
      const rateCols = ['lpr1y', 'lpr5y', 'mlf', 'rrr'];
      const mark = {};
      // 利率/存准率：下降→绿↓，上升→红↑，持平→灰—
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
      // USD/CNY：变大=人民币走弱（红↑），变小=走强（绿↓），持平灰—
      let fxMark = '';
      if (next) {
        const cur = parseFloat(row.usdcny);
        const nxt = parseFloat(next.usdcny);
        if (cur > nxt) fxMark = '<span class="pm-up">↑ 走弱</span>';
        else if (cur < nxt) fxMark = '<span class="pm-down">↓ 走强</span>';
        else fxMark = '<span class="pm-flat">—</span>';
      }

      html += '<tr>' +
        '<td><b>' + escapeHTML(row.date) + '</b></td>' +
        '<td class="num">' + escapeHTML(row.lpr1y) + (mark.lpr1y ? ' ' + mark.lpr1y : '') + '</td>' +
        '<td class="num">' + escapeHTML(row.lpr5y) + (mark.lpr5y ? ' ' + mark.lpr5y : '') + '</td>' +
        '<td class="num">' + escapeHTML(row.mlf) + (mark.mlf ? ' ' + mark.mlf : '') + '</td>' +
        '<td class="num">' + escapeHTML(row.rrr) + (mark.rrr ? ' ' + mark.rrr : '') + '</td>' +
        '<td class="num">' + escapeHTML(row.usdcny) + (fxMark ? ' ' + fxMark : '') + '</td>' +
        '<td class="policy-money-event">' + escapeHTML(row.event) + '</td>' +
      '</tr>';
    });
    html += '</tbody></table></div>';

    // 5) 汇率小注：点出 USD/CNY 的双向波动与牵引因素
    html += '<div class="policy-money-fx-note">汇率小注：USD/CNY 在样本期于 7.1–7.2 区间双向波动，' +
      '主要受美元指数与中美利差牵引；数值变大代表人民币走弱，变小代表走强。</div>';
  }

  // 6) 着重关注：watch 芯片高亮（复用 .policy-fc-watch 风格）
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

// ============= 4) 两会落实 =============
function renderLiangHui(list) {
  if (!list || !list.length) return '<div class="placeholder-empty">暂无数据</div>';
  let html = '<table class="eval-table policy-lh-table"><thead><tr>' +
    '<th>年份</th><th>GDP目标</th><th>财政力度</th><th>重点方向</th>' +
    '</tr></thead><tbody>';
  list.forEach(function (y) {
    html += '<tr>' +
      '<td><b>' + y.year + '</b>' + (y.note ? '<div class="policy-lh-note">' + escapeHTML(y.note) + '</div>' : '') + '</td>' +
      '<td>' + escapeHTML(y.gdp) + '</td>' +
      '<td>' + escapeHTML(y.fiscal) + '</td>' +
      '<td>' + (y.focus && y.focus.length
        ? y.focus.map(function (f) { return '<span class="policy-focus-chip">' + escapeHTML(f) + '</span>'; }).join('')
        : '—') + '</td>' +
    '</tr>';
  });
  html += '</tbody></table>';
  return html;
}

// ============= 5) 政策引导方向 · 投资主题映射 =============
function renderPolicyDirection(themes) {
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
      '<div class="cap-sub-label">关联行业板块</div>' +
      '<div class="policy-chip-row">' + (t.sectors || []).map(function (s) { return '<span class="policy-sector-chip">' + escapeHTML(s) + '</span>'; }).join('') + '</div>' +
    '</div>';
  });
  html += '</div>';
  return html;
}

// ============= 6) 重大会议政策预告（未来12个月） =============
// 时间轴形式：每条 = period 徽标 + event 标题 + 4 维度块（相关议题/可能影响/大致预判/着重关注）。
// 数据性质：基于历史规律与公开信息的"大致预判"，非官方日程，以官方公告为准。
function renderPolicyForecast(list) {
  if (!list || !list.length) return '<div class="placeholder-empty">暂无数据</div>';

  // 顶部说明：明确标注"预判/预告、以官方公告为准"
  const disclaimer = '本预告为基于历史规律与公开信息的<b>大致预判</b>，非官方日程，' +
    '具体时间/议题以官方公告为准，仅供预期管理参考。';

  const items = list.map(function (f) {
    // 相关议题 → chips
    const topics = (f.topics || []).map(function (t) {
      return '<span class="policy-fc-chip">' + escapeHTML(t) + '</span>';
    }).join('');
    // 着重关注 → watch 芯片高亮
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
  const rhythmNote = '常规宏观节奏：每月20日左右LPR报价、每季度首月中旬GDP发布、' +
    '美联储议息会议为外部变量，均影响预期管理。';

  return '<div class="policy-fc-disclaimer">' + disclaimer + '</div>' +
    '<div class="policy-fc-timeline">' + items + '</div>' +
    '<div class="policy-fc-rhythm">' + escapeHTML(rhythmNote) + '</div>';
}

// ============= 工具函数 =============
// 事件类型 → 配色 class（chip 与时间点圆点共用）
function policyTypeClass(type) {
  switch (type) {
    case '党代会': return 'pt-party';
    case '五年规划': return 'pt-plan';
    case '中央经济工作会议': return 'pt-cewc';
    case '两会': return 'pt-lianghui';
    default: return 'pt-default';
  }
}

// 信号 → 配色 class
//   持续强化=蓝、加码=橙、拐点向上=红、稳定推进=灰、延续=绿
function signalClass(signal) {
  switch (signal) {
    case '持续强化': return 'sig-blue';
    case '加码': return 'sig-orange';
    case '拐点向上': return 'sig-red';
    case '稳定推进': return 'sig-gray';
    case '延续': return 'sig-green';
    default: return 'sig-gray';
  }
}

// HTML 转义（防止数据文本中的 & < > " ' 破坏拼接）
function escapeHTML(str) {
  if (str == null) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
