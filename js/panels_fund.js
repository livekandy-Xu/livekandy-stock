// ============= 基本面面板 (panels_fund.js) =============
// 从 panels.js 拆出：基本面/财务/六关/分红/行业卡。依赖 panels.js 共享层。
// 加载顺序：panels.js 之后、app.js 之前。本文件在加载时自注册 'fund' Tab。

function renderFundamentalPanel(s) {
  const el = document.getElementById('tab-fund');
  if (!el) return;
  const cur = s.currency || '¥';
  const isHK = isHKStock(s);
  const six = calcSixGate(s);   // 复用，不重算
  const fass = computeFundScore(s);

  const forwardPEHTML = renderForwardPECard(s, cur, isHK);
  const financialsHTML = six.noData
    ? '<div class="panel-card"><div class="panel-card-title">财报质量（六关）</div>' +
      '<div class="placeholder-empty">六关财务数据缺失（港股 / 未拉取），财报质量卡暂不可渲染</div></div>'
    : renderSixgateQualityCard(six, cur);
  const dividendHTML = renderDividendCard(s, cur, isHK);

  el.innerHTML =
    renderSectionNav('fundNav', FUND_NAV_ITEMS) +
    '<div class="section-title">基本面' +
      '<span class="section-title-actions">' +
        '<button class="mod-refresh-btn" onclick="refreshModule(\'financials\', \'' + s.symbol + '\', \'' + opEsc((s && s.name) || '') + '\', this)">🔄 刷新财报类数据</button>' +
        '<span class="mod-refresh-hint">后端 /api/fetch_financials（新浪单季利润表+东财现金流·全量重抓）</span>' +
      '</span>' +
    '</div>' +
    // ⑧ 基本面评估 · 综合评价（非投资建议）合并为同一评估区（按用户要求合并）
    '<div class="fund-seg" id="fundVerdict">' +
      '<div class="fund-seg-h"><span class="fund-seg-n">⑧</span>基本面评估 · 综合评价（非投资建议）</div>' +
      renderAssessmentGauge(fass.score, fass.label, fass.detail, '基本面评估') +
      renderFundVerdict(s, fass, six) +
    '</div>' +
    // ① 公司概况与估值（含 预期市盈率·倒推 + 盈利一致预期）
    '<div class="fund-seg" id="fundOverview">' +
      '<div class="fund-seg-h"><span class="fund-seg-n">①</span>公司概况与估值</div>' +
      renderFundOverviewCard(s) +
      '<div class="panel-card" id="fundForwardPE"><div class="panel-card-title">预期市盈率 · 倒推</div>' + forwardPEHTML +
        '<div class="mod-refresh-row">' +
          '<button class="mod-refresh-btn" onclick="refreshModule(\'analyst\', \'' + s.symbol + '\', \'' + opEsc((s && s.name) || '') + '\', this)">🔄 刷新分析师预期</button>' +
          '<span class="mod-refresh-hint">后端 /api/fetch_analyst_forecast（A股同花顺/港股经济通一致预期净利润增速·增量重抓）</span>' +
        '</div>' +
      '</div>' +
      // ③ 盈利一致预期 放到「预期市盈率 · 倒推」下面
      '<div id="consensusBox" class="section-box" style="margin-bottom:12px"></div>' +
      dividendHTML +
    '</div>' +
    // ② 近四季营收 / 净利润 / 毛利率（含 国内外占比 / FCF / 财报跟踪 / 财报体检 / 关键财务指标 / 财报原文）
      '<div class="fund-seg" id="fundTrend">' +
      '<div class="fund-seg-h"><span class="fund-seg-n">②</span>近四季营收 / 净利润 / 毛利率</div>' +
      renderFinancialTrendCard(s, cur, isHK) +
      (function(){ try { return renderRegionSplitCard(s, cur); } catch(e){ return '<div class="panel-card" id="fundRegion"><div class="panel-card-title">营收 · 国内 vs 海外占比</div><div class="placeholder-empty">渲染出错: ' + (e.message||e) + '</div></div>'; } })() +
      // ① 自由现金流 FCF（年报 · 亿元）放到「近5年营收/利润 · 国内 vs 海外占比」下面
      '<div id="freeCashFlowBox" class="section-box" style="margin-bottom:12px"></div>' +
      renderQuarterlyCard(s) +
      // ③ 财报体检（BEAT/MISS）在 财报原文 上方；年报原文入口已独立归集至底部财报原文
      '<div id="earningsCheckBox" class="section-box" style="margin-bottom:12px"></div>' +
      // ④ 关键财务指标（毛利率 / ROE / 负债率 …）放到 财报体检 下面
      '<div id="fundMetrics" style="margin-bottom:12px">' +
        renderProfitQualityCard(s, cur, isHK) +
        financialsHTML +
      '</div>' +
      '<div id="fundFilingsBox" class="section-box" style="margin-bottom:12px"></div>' +
    '</div>' +
    // ⑤ 同业对比与行业赛道（行业赛道 / 行业景气 / 同业对比 / 政策分析）
    '<div class="fund-seg" id="fundIndustry">' +
      '<div class="fund-seg-h"><span class="fund-seg-n">⑤</span>同业对比与行业赛道</div>' +
      renderIndustryCard(s) +
      '<div id="industryTrendBox" class="section-box" style="margin-bottom:12px"></div>' +
      // ⑪ 同业对比（样本分位）放到 政策分析 上面
      '<div id="peerCompareBox" class="section-box" style="margin-bottom:12px"></div>' +
      // 政策分析 放到 行业赛道 & 景气 下面
      renderPolicyPlaceholder(s) +
    '</div>' +
    // ⑦ 投资亮点与风险
    '<div class="fund-seg" id="fundHighRisk">' +
      '<div class="fund-seg-h"><span class="fund-seg-n">⑦</span>投资亮点与风险</div>' +
      renderFundHighlightsRisks(s, six) +
    '</div>' +
    // ⑨ 深度研究（商业模式 / 卖方；同业对比与一致预期已按用户要求移出本段）
    '<div class="fund-seg" id="fundDeep">' +
      '<div class="fund-seg-h"><span class="fund-seg-n">⑨</span>深度研究（商业模式 / 卖方）</div>' +
      '<div id="bizModelBox" class="section-box" style="margin-bottom:12px"></div>' +
      '<div id="sellsideBox" class="section-box" style="margin-bottom:12px"></div>' +
    '</div>' +
    // ⑫ 财报&研报点评（用户自填：链接 + 核心观点 + 关联财报 + 自动记录时间）
    '<div class="fund-seg" id="fundReportNotes">' +
      '<div class="fund-seg-h"><span class="fund-seg-n">⑫</span>财报&amp;研报点评</div>' +
      '<div id="reportNotesBox" class="section-box" style="margin-bottom:12px"></div>' +
    '</div>';
  rsRenderSubset(s, FUND_MODULES);
  // 自由现金流图：独立于 rsRenderSubset（不在 FUND_MODULES 内），此处填充 segment ② 容器
  var fcfEl = document.getElementById('freeCashFlowBox');
  if (fcfEl) fcfEl.innerHTML = renderFreeCashFlowCard(s);
  // 段⑨ 卖方研究卡：渲染真实卖方研报（RESEARCH_REPORTS），无数据时诚实占位
  var ssEl = document.getElementById('sellsideBox');
  if (ssEl) ssEl.innerHTML = (typeof renderSellsideCard === 'function') ? renderSellsideCard(s) : '';
  // 财报原文（年报/季报）源链接：异步回填，data_server 未启动时诚实降级
  var ffEl = document.getElementById('fundFilingsBox');
  if (ffEl) loadFundFilings(s);
  // 段⑧ 财报&研报点评：模块自管内容 + 事件（report_notes.js），填充 #reportNotesBox
  if (typeof renderReportNotes === 'function') renderReportNotes(s);
  initDetailNavSpy('fundNav', FUND_NAV_ITEMS);
  // 上下文笔记：在基本面各卡片标题注入徽标 + 写笔记入口
  noteDecorateDetailTab('fund');
  // 板块说明：在基本面各卡片标题注入「📖 说明」入口（与写笔记并排）
  decorateSectionExplainDetailTab('fund');
  // 数据说明（R3）：在基本面各卡片标题注入「📊 数据说明」入口（与「📖 说明」并列双按钮）
  if (typeof decorateDataRigorDetailTab === 'function') decorateDataRigorDetailTab('fund');
}

// 段① 公司概况（真实）：名称/代码/市场/行业阶段/主营业务 + 已溯源行业锚点

function renderFundOverviewCard(s) {
  const ind = (typeof INDUSTRY_DATA !== 'undefined' && INDUSTRY_DATA[s.symbol]) ? INDUSTRY_DATA[s.symbol] : null;
  const industryName = ind ? ind.industry : (s.industry && s.industry.name ? s.industry.name : '—');
  const phase = ind ? ind.phase : '—';
  const phaseCls = ind && ind.phaseCls ? ind.phaseCls : 'neutral';
  // T04 取数收口：分部业务经 L0 hxFacts 供给（segments.raw 为原始 BUSINESS_SEGMENTS 条目引用，
  // 保留 by_industry 等长尾字段）；L0 缺席时回退旧的直接读取，行为不变。
  const segFacts = fundSegmentsFacts(s.symbol);
  const bs = segFacts ? segFacts.raw
    : ((typeof BUSINESS_SEGMENTS !== 'undefined' && BUSINESS_SEGMENTS[s.symbol]) ? BUSINESS_SEGMENTS[s.symbol] : null);
  let biz = '';
  if (bs) {
    const segs = (bs.by_industry && bs.by_industry.length) ? bs.by_industry : (bs.by_product || []);
    if (segs.length) biz = segs[0].name || '';
  }
  let anchors = '';
  if (ind && ind.anchors && ind.anchors.length) {
    anchors = '<div class="cap-sub-label">行业增长锚点（真实·已溯源）</div>' +
      '<div class="ind-anchors">' + ind.anchors.map(function (a) {
        return '<div class="ind-anchor"><span class="ind-anchor-year">' + a.year + '</span>' +
          '<span class="ind-anchor-text">' + a.text + '</span>' +
          '<span class="ind-anchor-src">— ' + a.src + '</span></div>';
      }).join('') + '</div>';
  }
  return '<div class="panel-card" id="fundOverview">' +
    '<div class="panel-card-title">公司概况</div>' +
    '<div class="fo-head"><span class="fo-name">' + (s.name || s.symbol) + '</span>' +
      '<span class="fo-code">' + s.symbol + '</span>' +
      '<span class="fo-mkt fo-mkt-' + (isHKStock(s) ? 'hk' : 'a') + '">' + (isHKStock(s) ? '港股' : 'A股') + '</span></div>' +
    '<div class="fo-rows">' +
      '<div class="fo-row"><span class="fo-l">所属行业</span><span class="fo-v">' + industryName +
        ' · <span class="ind-phase ind-phase-' + phaseCls + '">' + phase + '</span></span></div>' +
      (biz ? '<div class="fo-row"><span class="fo-l">主营业务</span><span class="fo-v">' + biz + '</span></div>' : '') +
    '</div>' +
    anchors +
    '</div>';
}

// 段② 近四季营收/净利润/毛利率（真实季报，来自 FUNDAMENTAL_LIVE；缺数据诚实待接入）

// ============= 财报跟踪卡（单季利润表） =============
// 读取 QUARTERLY_FINANCIALS.bySymbol[sym]（降序单季列表），每期展示报告期/营收/净利润/同比%，
// 与上期（列表下一项）做环比 diff（绿涨红跌：项目沿用 红涨绿跌 约定，涨用 up/红、跌用 down/绿）。
// 提供官方财报下载入口（A股 CNInfo / 港股 HKEX），来源标注「新浪单季利润表 + 官方披露」。

// 返回 { url, label }：A股走 CNInfo，港股走 HKEX 披露易标题搜索
function buildDisclosureLink(symbol) {
  if (!symbol) return { url: '', label: '' };
  if (symbol.indexOf('.HK') >= 0) {
    var hk5 = symbol.split('.')[0]; // 09988
    return {
      url: 'https://www1.hkexnews.hk/search/titlesearch.xhtml?stockId=' + hk5,
      label: 'HKEX 披露易（' + hk5 + '）'
    };
  }
  var raw = symbol.split('.')[0]; // 002594
  return {
    url: 'https://www.cninfo.com.cn/new/disclosure/stock?stockCode=' + raw,
    label: 'CNInfo 巨潮资讯（' + raw + '）'
  };
}

// T5 全局状态：财报对比卡 数值/增速 切换 + 增速口径（同比/环比）+ 重渲染用股票映射
var _qtrackMode = 'value';          // 'value'（数值 + 小字增速） | 'yoy'（只看增速百分比）
// 增速口径：'yoy' = 同比（本期单季 vs 去年同季单季）；'qoq' = 环比（本期单季 vs 上一季单季）
// 仅影响当前视图，不持久化；整页刷新后回到默认「同比」，同一会话内 SPA 切股沿用当前口径。
var _qtrackBasis = 'yoy';           // 'yoy' | 'qoq'
var _qtrackStockMap = {};           // symbol -> stock（供切换时重渲染）

// T04 取数收口：离线单季列表统一由 L0 hxFacts(symbol).quarters 供给（排序 + {meta,bySymbol}/直挂数组
// 两形态兼容都在 L0 的 hxProbeQuarters / hxBuildQuarters 完成，本文件不再自行判形态）。
// 返回的是 fact.value.raw —— **原始行对象引用**，字段与改造前逐字相同（含现金流量长尾字段），
// 因此所有图表 / 表格的数据输入结构不变。L0 缺席时回退旧实现，行为不变。
function getQuarterlyRowsBySymbol(symbol) {
  if (!symbol) return null;
  if (typeof hxFacts === 'function') {
    let facts = null;
    try { facts = hxFacts(symbol); } catch (e) { facts = null; }
    if (facts) {
      if (!Array.isArray(facts.quarters) || !facts.quarters.length) return null;
      const rows = facts.quarters
        .map(function (f) { return (f && f.value && f.value.raw) ? f.value.raw : null; })
        .filter(Boolean);
      return rows.length ? rows : null;
    }
  }
  // 降级：L0 未加载时沿用原实现
  if (typeof QUARTERLY_FINANCIALS !== 'undefined' && QUARTERLY_FINANCIALS &&
      QUARTERLY_FINANCIALS.bySymbol && Array.isArray(QUARTERLY_FINANCIALS.bySymbol[symbol])) {
    return QUARTERLY_FINANCIALS.bySymbol[symbol];
  }
  return null;
}

// 统一的单季财报数据源：优先用「更新全量数据」实时抓取的 s.quarterly（含 FCF 补全），
// 否则回退到离线生成的单季列表（经 L0 hxFacts 收口）。保证刷新后与新自选股都能正确渲染 FCF/营收/净利润。
function getQuarterlyRows(s) {
  if (s && Array.isArray(s.quarterly) && s.quarterly.length) return s.quarterly;
  return getQuarterlyRowsBySymbol(s && s.symbol);
}

// 季度数据的来源标注（取 L0 贴在最新一季上的 source）。L0/L1 缺席或开关关闭时返回空串。
function fundQuarterProvTag(symbol, prefix) {
  if (typeof hxFacts !== 'function' || typeof hxProvTag !== 'function') return '';
  let facts = null;
  try { facts = hxFacts(symbol); } catch (e) { return ''; }
  if (!facts || !Array.isArray(facts.quarters) || !facts.quarters.length) return '';
  const tag = hxProvTag(facts.quarters[0].source, { prefix: (prefix == null ? '来源：' : prefix) });
  return tag ? ' ' + tag : '';
}

// 分部业务事实（L0 收口）。返回 L0 归一后的 segments 事实包，缺失返回 null。
function fundSegmentsFacts(symbol) {
  if (typeof hxFacts !== 'function') return null;
  let facts = null;
  try { facts = hxFacts(symbol); } catch (e) { return null; }
  return (facts && facts.segments) ? facts.segments : null;
}

// ★ ROE 单一口径收口（T04 · 方案 3.4 / 痛点 A）
// 本文件此前多处直接读 s.sixgate.roe（六关快照口径，如 BYD 13.7%），与 research2 / intrinsic /
// 六关已收口的 hxDerive('roe')（ROE_HISTORY 东财年报口径，如 BYD 13.24%）并存 → 同一页面两个值。
// ⚠️ 惰性取数：仅在 renderXxx 渲染期函数内部调用，绝不在脚本加载时执行
//    （本文件在 prototype.html 中先于 data_holistic.js / analysis.js 加载）。
// ⚠️ 优雅降级：hxFacts / hxDerive 缺席或抛错时回退 s.sixgate.roe，不报错、不空白。
// 返回 number|null（保留 2 位小数，与六关 sgRoe / hxDerive 代理口径一致）
function fundRoe(s) {
  const sg = (s && s.sixgate) ? s.sixgate : null;
  const fallback = (sg && sg.roe != null) ? sg.roe : null;
  const sym = (s && s.symbol) ? String(s.symbol) : '';
  if (sym && typeof hxFacts === 'function' && typeof hxDerive === 'function') {
    try {
      const facts = hxFacts(sym);
      if (facts) {
        const d = hxDerive(facts, 'roe');
        if (d && d.value != null && isFinite(d.value)) return Math.round(d.value * 100) / 100;
      }
    } catch (e) { /* L0/L2 异常 → 落回退链 */ }
  }
  return fallback;
}

// 统一空态「数据待补充（缺：XXX）」。L1 缺席时用同文案本地兜底，绝不静默消失。
function fundGap(missing, note) {
  if (typeof hxRenderGap === 'function') return hxRenderGap(missing, note ? { note: note } : null);
  const labels = (Array.isArray(missing) ? missing : [missing]).map(function (k) {
    return (typeof HX_KEY_LABEL !== 'undefined' && HX_KEY_LABEL && HX_KEY_LABEL[k]) ? HX_KEY_LABEL[k] : k;
  });
  return '<div class="placeholder-empty">数据待补充（缺：' + labels.join('、') + '）' +
    (note ? ' ' + note : '') + '</div>';
}

// 卖方叙述（来自 RESEARCH_REPORTS 最新一期研报的 coreView / riskPoints）
function _qtrackNarr(sym) {
  if (typeof RESEARCH_REPORTS === 'undefined' || !RESEARCH_REPORTS.bySymbol) return '';
  var entry = RESEARCH_REPORTS.bySymbol[sym];
  if (!entry || !entry.reports || !entry.reports.length) return '';
  var reps = entry.reports.slice().sort(function (a, b) {
    return (b.period || '').localeCompare(a.period || '');
  });
  var latest = reps[0];
  var cv = (latest.coreView && latest.coreView.text) ? latest.coreView.text : '';
  var risks = latest.riskPoints || [];
  if (!cv && !risks.length) return '';
  var html = '<div class="qtrack-narr"><div class="qtrack-narr-title">卖方观点（' +
    rtEsc(latest.institution || '') + ' · ' + rtEsc(latest.period || '') + '）</div>';
  if (cv) html += '<div class="qtrack-narr-cv">' + rtEsc(cv) + '</div>';
  if (risks.length) {
    html += '<div class="qtrack-narr-risks">风险：' +
      risks.map(function (r) { return '<span class="qtrack-risk-chip">' + rtEsc(r) + '</span>'; }).join('') + '</div>';
  }
  html += '</div>';
  return html;
}

// 局部重渲染：仅替换 #fundQuarterlyTrack，避免整面板重绘。
// 找不到卡片容器或未登记 stock 时静默返回（不抛错、不破坏页面）。
function qtrackRerender(sym) {
  var st = _qtrackStockMap[sym];
  var host = document.getElementById('fundQuarterlyTrack');
  if (st && host) {
    host.outerHTML = renderQuarterlyTrackCard(st);
  }
}

// 数值/只看增速 切换并重渲染卡片
function qtrackToggleMode(sym) {
  _qtrackMode = (_qtrackMode === 'value') ? 'yoy' : 'value';
  qtrackRerender(sym);
}

// 增速口径切换（同比 / 环比）。单选语义：重复点击当前项为幂等空操作。
function qtrackSetBasis(sym, basis) {
  var next = (basis === 'qoq') ? 'qoq' : 'yoy';
  if (next === _qtrackBasis) return;
  _qtrackBasis = next;
  qtrackRerender(sym);
}

// ============= 单季差分（数据诚实性 · 方案 2） =============
// 事实：QUARTERLY_FINANCIALS 里的 revenue_yi / net_profit_yi(profit_yi) /
// net_cash_flow_{operate,invest,finance}_yi 均为**累计 YTD 值**（同年内
// 0331 < 0630 < 0930 < 1231 单调递增，全样本实证），数据自带的
// yoy_revenue / yoy_profit 亦为 **YTD 同比**。
// 卡片标题写「单季」却展示 YTD 原值＝口径错误 → 本 helper 把累计值差分为真实单季值：
//   Q1 = 原值(0331)；Q2 = H1(0630) − Q1；Q3 = Q3累计(0930) − H1；Q4 = FY(1231) − Q3累计
// 同比亦改为「单季同比」= 本期单季 vs 去年同季单季，与「同季上一年」文案口径一致。
// ⚠️ 诚实红线：同年前一期 / 去年同季缺失，或报告期非规范 MMDD → 返回 null（展示「—」），
//    绝不用 YTD 原值冒充单季值、绝不用 YTD 同比冒充单季同比。
// ⚠️ asset_liab_ratio 是**时点快照**（资产负债表存量，非流量），不可差分，由调用方保留原值。

// 累计口径下「同年前一期」的 MMDD 映射；仅这 4 个 MMDD 为规范报告期
var QTRACK_PREV_MMDD = { '0630': '0331', '0930': '0630', '1231': '0930' };

// 环比用「时间轴上的上一个报告期」映射（跨年：Q1 的上一季是去年 Q4）
var QTRACK_PREV_QUARTER_MMDD = { '0331': '1231', '0630': '0331', '0930': '0630', '1231': '0930' };

// 由报告期推出「上一季报告期」（YYYYMMDD）。非规范 MMDD / 非法年份 → 返回 ''（调用方显示「—」）。
//   20260630 → 20260331 ；20260331 → 20251231
function qtrackPrevQuarterPeriod(period) {
  var p = (period == null) ? '' : String(period);
  if (p.length !== 8) return '';
  var mmdd = p.slice(4, 8);
  var prevMMDD = QTRACK_PREV_QUARTER_MMDD[mmdd];
  if (!prevMMDD) return '';
  var year = parseInt(p.slice(0, 4), 10);
  if (!isFinite(year)) return '';
  var prevYear = (mmdd === '0331') ? (year - 1) : year;   // Q1 的上一季跨年回退
  return String(prevYear) + prevMMDD;
}

// 安全取数：null / '' / NaN / 非有限值 → null
function qtrackNum(v) {
  if (v == null || v === '') return null;
  var n = Number(v);
  return isFinite(n) ? n : null;
}

// 净利润取数（net_profit_yi 优先，profit_yi 兜底），与改造前的回退链一致
function qtrackNetProfitRaw(row) {
  if (!row) return null;
  var np = qtrackNum(row.net_profit_yi);
  if (np != null) return np;
  return qtrackNum(row.profit_yi);
}

// period -> row 全量查找表（用全量 rows，不只展示的 8 期，保证同比能跨年回溯）
function qtrackBuildIndex(rows) {
  var idx = {};
  if (!Array.isArray(rows)) return idx;
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    if (!r || r.period == null) continue;
    var key = String(r.period);
    if (idx[key] === undefined) idx[key] = r;   // 同期重复时以先出现者为准
  }
  return idx;
}

// 差分：两个累计值相减，任一缺失 → null；结果抹掉浮点尾差（保留 6 位）
function qtrackSub(curV, prevV) {
  if (curV == null || prevV == null) return null;
  return Math.round((curV - prevV) * 1e6) / 1e6;
}

// 取某报告期的「单季五项 + 营收/净利单季值」；不可得的项为 null。
// 返回 { revenue, netProfit, opCF, invCF, finCF, fcf }
// fcf = 自由现金流 = 经营活动现金流量净额 − 资本开支；按累计值差分得到单季值。
function qtrackSingleOf(idx, period) {
  var out = { revenue: null, netProfit: null, opCF: null, invCF: null, finCF: null, fcf: null };
  var p = (period == null) ? '' : String(period);
  if (p.length !== 8) return out;                       // 非 YYYYMMDD → 不可判口径
  var cur = idx[p];
  if (!cur) return out;

  // preSingle：该行已是预差分的真实单季值（如阿里 09988.HK，财年非自然年，
  // 由 fetch_westock.py 在 Python 端按财年组内差分得到）。见标志直接取存储值，
  // 禁止再走日历季度差分（否则会把单季值当累计值二次差分，得出错误数字）。
  if (cur.preSingle === true) {
    out.revenue = qtrackNum(cur.revenue_yi);
    out.netProfit = qtrackNetProfitRaw(cur);
    out.opCF = qtrackNum(cur.net_cash_flow_operate_yi);
    out.invCF = qtrackNum(cur.net_cash_flow_invest_yi);
    out.finCF = qtrackNum(cur.net_cash_flow_finance_yi);
    out.fcf = qtrackNum(cur.free_cash_flow_yi);
    return out;
  }

  var mmdd = p.slice(4, 8);

  // Q1：累计值本身即单季值
  if (mmdd === '0331') {
    out.revenue = qtrackNum(cur.revenue_yi);
    out.netProfit = qtrackNetProfitRaw(cur);
    out.opCF = qtrackNum(cur.net_cash_flow_operate_yi);
    out.invCF = qtrackNum(cur.net_cash_flow_invest_yi);
    out.finCF = qtrackNum(cur.net_cash_flow_finance_yi);
    out.fcf = qtrackNum(cur.free_cash_flow_yi);
    return out;
  }

  var prevMMDD = QTRACK_PREV_MMDD[mmdd];
  if (!prevMMDD) return out;                            // 非规范 MMDD（如港股 0930 之外的财年末）→ 全 null
  var prev = idx[p.slice(0, 4) + prevMMDD];
  if (!prev) return out;                                // 同年前一期缺失 → 全 null（不得用 YTD 冒充单季）

  out.revenue = qtrackSub(qtrackNum(cur.revenue_yi), qtrackNum(prev.revenue_yi));
  out.netProfit = qtrackSub(qtrackNetProfitRaw(cur), qtrackNetProfitRaw(prev));
  out.opCF = qtrackSub(qtrackNum(cur.net_cash_flow_operate_yi), qtrackNum(prev.net_cash_flow_operate_yi));
  out.invCF = qtrackSub(qtrackNum(cur.net_cash_flow_invest_yi), qtrackNum(prev.net_cash_flow_invest_yi));
  out.finCF = qtrackSub(qtrackNum(cur.net_cash_flow_finance_yi), qtrackNum(prev.net_cash_flow_finance_yi));
  out.fcf = qtrackSub(qtrackNum(cur.free_cash_flow_yi), qtrackNum(prev.free_cash_flow_yi));
  return out;
}

// 单季增速：(本期单季 − 基期单季) / |基期单季| × 100
// 同比取基期 = 去年同季单季；环比取基期 = 上一季单季（qtrackPrevQuarterPeriod）。两者公式同构，共用本函数。
// 基数缺失 → null；基数为 0 → null（除零）；基数为负 → null
//   （亏损基数下的"增长率"符号会反转、量级失真，属于误导性数字，按诚实红线显式标「—」）
function qtrackYoyPct(curV, prevV) {
  if (curV == null || prevV == null) return null;
  if (prevV <= 0) return null;
  var pct = (curV - prevV) / prevV * 100;
  return isFinite(pct) ? pct : null;
}

// 由累计 YTD 值差分出真实单季值。rows = 该 sym 全量降序数组，targetPeriod 如 '20260630'。
// 返回 { revenue, netProfit, opCF, invCF, finCF, fcf, revYoy, npYoy, revQoq, npQoq }
//   revYoy/npYoy = 单季同比（vs 去年同季单季）；revQoq/npQoq = 单季环比（vs 上一季单季）
//   fcf = 自由现金流单季值（经营现金流 − 资本开支）
// 任一不可得为 null（展示「—」），永不抛异常。
function qtrackDiffSingle(rows, targetPeriod) {
  var res = {
    revenue: null, netProfit: null, opCF: null, invCF: null, finCF: null, fcf: null,
    revYoy: null, npYoy: null, revQoq: null, npQoq: null
  };
  try {
    var p = (targetPeriod == null) ? '' : String(targetPeriod);
    if (p.length !== 8) return res;
    var idx = qtrackBuildIndex(rows);
    var cur = qtrackSingleOf(idx, p);
    res.revenue = cur.revenue;
    res.netProfit = cur.netProfit;
    res.opCF = cur.opCF;
    res.invCF = cur.invCF;
    res.finCF = cur.finCF;
    res.fcf = cur.fcf;

    // 单季同比：去年同季（year-1 + 相同 MMDD）同样走差分
    var year = parseInt(p.slice(0, 4), 10);
    if (!isFinite(year)) return res;
    var prevSingle = qtrackSingleOf(idx, String(year - 1) + p.slice(4, 8));
    res.revYoy = qtrackYoyPct(cur.revenue, prevSingle.revenue);
    res.npYoy = qtrackYoyPct(cur.netProfit, prevSingle.netProfit);

    // 单季环比：时间轴上一季（Q1 跨年回退到去年 Q4）同样走差分，口径与同比对齐（均为单季 vs 单季）
    var prevQPeriod = qtrackPrevQuarterPeriod(p);
    if (prevQPeriod) {
      var prevQSingle = qtrackSingleOf(idx, prevQPeriod);
      res.revQoq = qtrackYoyPct(cur.revenue, prevQSingle.revenue);
      res.npQoq = qtrackYoyPct(cur.netProfit, prevQSingle.netProfit);
    }
  } catch (e) {
    // 数据异常时退化为全 null（显示「—」），绝不抛错打断卡片渲染
    if (typeof console !== 'undefined' && console.warn) console.warn('qtrackDiffSingle 失败：', e);
  }
  return res;
}

function renderQuarterlyTrackCard(s) {
  if (typeof QUARTERLY_FINANCIALS === 'undefined' || !QUARTERLY_FINANCIALS ||
      !QUARTERLY_FINANCIALS.bySymbol || !Array.isArray(QUARTERLY_FINANCIALS.bySymbol[s.symbol])) {
    return '<div class="qtrack-inner-card" id="fundQuarterlyTrack">' +
      '<div class="panel-card-title">财报跟踪（单季）</div>' +
      fundGap(['quarters'], '运行 fetch_financials.py 抓取新浪单季利润表') + '</div>';
  }
  var rows = QUARTERLY_FINANCIALS.bySymbol[s.symbol];
  if (!rows.length) {
    return '<div class="qtrack-inner-card" id="fundQuarterlyTrack">' +
      '<div class="panel-card-title">财报跟踪（单季）</div>' +
      fundGap(['quarters'], '该股票暂无新浪单季利润表数据') + '</div>';
  }
  _qtrackStockMap[s.symbol] = s;

  function fmtPct(v) {
    if (v == null || isNaN(v)) return '—';
    return (v >= 0 ? '+' : '') + v.toFixed(1) + '%';
  }

  var mode = _qtrackMode;
  var basis = (_qtrackBasis === 'qoq') ? 'qoq' : 'yoy';
  var basisLabel = (basis === 'qoq') ? '环比' : '同比';
  // 取最近最多 20 个报告期 = 5 年单季对比；按时间倒序展示（最新季度在左）。
  // 源数据 comments 写降序但实际为升序，故显式 .slice().reverse() 保证 UI  newest-left。
  var periods = rows.slice(0, 20).slice().reverse();
  var anyUnconfirmed = periods.some(function (r) { return r.unconfirmed; });
  var link = buildDisclosureLink(s.symbol);

  // growth = 当前口径（同比 / 环比）下的增速百分比，null → 「—」
  function colCell(value, growth) {
    if (mode === 'yoy') return fmtPct(growth);
    var main = (value != null) ? fmtNum(value) : '—';
    var sub = (growth != null) ? ' <small class="' + yoyCls(growth) + '">' + fmtPct(growth) + '</small>' : '';
    return main + sub;
  }

  // 表头：报告期（原文链接统一归集到底部 fundFilingsBox 列表，不再在表头注入）
  // #5 重构：div 布局改为真实 <table>（table-layout:fixed + colgroup），数值列右对齐、
  // 列宽固定、表头与数据列严格对齐，消除行间距/表头偏移错位。
  var colgroup = '<colgroup><col class="qtrack-col-label2" />' +
    periods.map(function () { return '<col class="qtrack-col-period2" />'; }).join('') + '</colgroup>';
  var head = '<table class="qtrack-table2">' + colgroup +
    '<thead><tr class="qtrack-head2">' +
    '<th class="qtrack-rowlabel2">指标 \\ 报告期</th>' +
    periods.map(function (r) {
      return '<th class="qtrack-col2">' + rtEsc(r.label || r.period || '—') + '</th>';
    }).join('') + '</tr></thead><tbody>';

  // growths 传 null 表示该指标不展示增速（现金流 / 资产负债率），同比与环比口径下行为一致
  function metricRow(label, vals, growths) {
    return '<tr class="qtrack-row2">' +
      '<td class="qtrack-rowlabel2">' + label + '</td>' +
      periods.map(function (r, i) {
        var v = vals[i];
        var y = (growths ? growths[i] : null);
        var cls = (y != null) ? (' ' + yoyCls(y)) : '';
        return '<td class="qtrack-col2' + cls + '">' + colCell(v, y) + '</td>';
      }).join('') + '</tr>';
  }

  // ★ 口径修正：源数据的营收/净利/现金流均为累计 YTD 值，本卡标题为「单季」→ 统一经
  // qtrackDiffSingle 差分为真实单季值（同比亦为单季同比，替代数据自带的 YTD 同比 yoy_revenue/yoy_profit）。
  // 索引用 **全量 rows**（而非展示的 8 期），保证去年同季能跨年回溯到。不可得的项为 null → 显示「—」。
  var singles = periods.map(function (r) { return qtrackDiffSingle(rows, r.period); });

  var revVals = singles.map(function (q) { return q.revenue; });
  // 增速按当前口径取用：同比 = vs 去年同季；环比 = vs 上一季（两者均为单季 vs 单季）
  var revGrowth = singles.map(function (q) { return (basis === 'qoq') ? q.revQoq : q.revYoy; });
  var npVals = singles.map(function (q) { return q.netProfit; });
  var npGrowth = singles.map(function (q) { return (basis === 'qoq') ? q.npQoq : q.npYoy; });
  var opVals = singles.map(function (q) { return q.opCF; });
  var invVals = singles.map(function (q) { return q.invCF; });
  var finVals = singles.map(function (q) { return q.finCF; });
  var fcfVals = singles.map(function (q) { return q.fcf; });
  // 资产负债率是时点快照（存量指标），不可差分 → 保持原值
  var alrVals = periods.map(function (r) { return r.asset_liab_ratio != null ? r.asset_liab_ratio : null; });

  var body = '';
  body += metricRow('营收(亿)', revVals, revGrowth);
  body += metricRow('净利润(亿)', npVals, npGrowth);
  body += metricRow('经营现金流(亿)', opVals, null);
  body += metricRow('投资现金流(亿)', invVals, null);
  body += metricRow('筹资现金流(亿)', finVals, null);
  body += metricRow('自由现金流(亿)', fcfVals, null);
  body += metricRow('资产负债率(%)', alrVals, null);

  var linkHTML = link.url
    ? '<a class="qtrack-link" href="' + link.url + '" target="_blank" rel="noopener">📄 ' + link.label + '</a>'
    : '';
  var unconfirmedHTML = anyUnconfirmed
    ? '<div class="cap-sub-label qtrack-warn">⚠️ 港股单季口径待确认（按财年报告期填充，非严格单季）</div>'
    : '';
  var narrHTML = _qtrackNarr(s.symbol);

  // 年度对比子表：20 期单季 → 按年/财年聚合（年度 = 单季求和），与上面单季对比并列。
  // 不完整年（单季起始/截止不齐）标注且不参与同比增速。
  // 财年适配：行带 fy_end_mm（如阿里 0331，财年 3 月截止）时按财年归组，否则按自然年。
  function fiscalYearOf(period, fyEndMM) {
    var p = String(period), y = parseInt(p.slice(0, 4), 10), mmdd = p.slice(4, 8);
    if (!fyEndMM) return String(y);
    return (mmdd <= fyEndMM) ? String(y) : String(y + 1);
  }
  var isFiscal = periods.some(function (r) { return r.fy_end_mm; });
  var repFyEnd = (periods.find(function (r) { return r.fy_end_mm; }) || {}).fy_end_mm || '0331';
  var STD4 = ['0331', '0630', '0930', '1231'];
  var yAgg = {};
  singles.forEach(function (q, i) {
    var fyEnd = periods[i].fy_end_mm;
    var yr = fyEnd ? fiscalYearOf(periods[i].period, fyEnd) : String(periods[i].period).slice(0, 4);
    if (!yAgg[yr]) yAgg[yr] = { rev: 0, prof: 0, mm: [] };
    if (q.revenue != null) yAgg[yr].rev += q.revenue;
    if (q.netProfit != null) yAgg[yr].prof += q.netProfit;
    yAgg[yr].mm.push(String(periods[i].period).slice(4, 8));
  });
  var agYrs = Object.keys(yAgg).sort();
  var agComplete = {};
  agYrs.forEach(function (yr) { agComplete[yr] = STD4.every(function (m) { return yAgg[yr].mm.indexOf(m) >= 0; }); });
  var agPrev = {};
  agYrs.forEach(function (yr) {
    var py = String(+yr - 1);
    agPrev[yr] = (agComplete[yr] && agComplete[py] && yAgg[py]) ? yAgg[py] : null;
  });
  var annualTbl = '<div class="qtrack-annual"><div class="qtrack-annual-h">' + (isFiscal ? '财年对比' : '年度对比') + '（单季求和 · ' + agYrs.length + (isFiscal ? ' 财年' : ' 年') + '）</div>' +
    '<div class="ft-table"><div class="ft-th"><span>年度</span><span>营收(亿)</span><span>营收YoY</span><span>净利润(亿)</span><span>净利YoY</span></div>';
  agYrs.forEach(function (yr) {
    var o = yAgg[yr], rY = null, pY = null, pc = agPrev[yr];
    if (pc) {
      if (pc.rev) rY = (o.rev - pc.rev) / Math.abs(pc.rev) * 100;
      if (pc.prof) pY = (o.prof - pc.prof) / Math.abs(pc.prof) * 100;
    }
    var tag = agComplete[yr] ? '' : ' <small class="ft-partial">(不完整年)</small>';
    annualTbl += '<div class="ft-tr">' +
      '<span class="ft-td-yr">' + yr + tag + '</span>' +
      '<span>' + fmtNum(o.rev) + '</span>' +
      '<span class="' + yoyCls(rY) + '">' + (rY == null ? '—' : (rY >= 0 ? '+' : '') + rY.toFixed(1) + '%') + '</span>' +
      '<span>' + fmtNum(o.prof) + '</span>' +
      '<span class="' + yoyCls(pY) + '">' + (pY == null ? '—' : (pY >= 0 ? '+' : '') + pY.toFixed(1) + '%') + '</span>' +
    '</div>';
  });
  annualTbl += '</div></div>';

  return '<div class="qtrack-inner-card" id="fundQuarterlyTrack">' +
    '<div class="panel-card-title">财报跟踪（单季）<span class="src-tag">新浪单季利润表</span>' +
      // 增速口径切换（单选）：同比（vs 去年同季） / 环比（vs 上一季），默认同比（_qtrackBasis）
      '<span class="qtrack-basis" role="group" aria-label="增速口径">' +
        '<button type="button" class="qtrack-basis-btn' + (basis === 'yoy' ? ' active' : '') + '" ' +
          'onclick="qtrackSetBasis(\'' + rtEsc(s.symbol) + '\',\'yoy\')">同比</button>' +
        '<button type="button" class="qtrack-basis-btn' + (basis === 'qoq' ? ' active' : '') + '" ' +
          'onclick="qtrackSetBasis(\'' + rtEsc(s.symbol) + '\',\'qoq\')">环比</button>' +
      '</span>' +
      // 数值 / 只看增速 切换（保留原交互）
      '<button class="qtrack-toggle" onclick="qtrackToggleMode(\'' + rtEsc(s.symbol) + '\')">' +
      (mode === 'yoy' ? '数值' : '增速') + '</button></div>' +
    '<div class="qtrack-caliber-note">列序：最新季度在左。口径：单季值由累计 YTD 利润表差分还原（Q2=H1−Q1、Q3=前三季−H1、Q4=全年−前三季）；资产负债率为时点快照、不差分；差分所需的相邻报告期/去年同季缺失时显示「—」，不以累计值冒充单季。当前增速口径：' + basisLabel + '。</div>' +
    '<div class="qtrack-scroll">' + head + body + '</tbody></table></div>' +
    (narrHTML ? narrHTML : '') +
    annualTbl +
    '<div class="qtrack-foot">' + linkHTML + '</div>' +
    unconfirmedHTML +
    '<div class="src-note">数据来源：<b>新浪单季利润表（营收/净利润）+ akshare 东财现金流量表（经营/投资/筹资现金流 · 自由现金流）</b>；原始定期报告归集于底部「财报原文 · 巨潮 CNInfo（A股）/ 港交所 HKEX（港股）法定披露」。 · ' +
    (basis === 'qoq'
      ? '环比=本季单季 vs 上一季单季（26Q2↔26Q1、26Q1↔25Q4…）；'
      : '同比=同季上一年（本季单季 vs 去年同季单季）；') +
    '现金流/负债率缺失时显示「—」（港股源未稳定提供）。' +
    (isFiscal
      ? '⚠️ ' + rtEsc(s.symbol) + ' 财年非自然年（财年末 ' + repFyEnd + '），单季由累计值按财年组内差分得出（腾讯自选股 WeStock），年度对比按财年归组；货币为港元(HKD)，单位：亿港元。'
      : '') +
    fundQuarterProvTag(s.symbol, '最新一期：') + '</div>' +
    '</div>';
}

// 注：fundQuarterlyTrack 内层不再用 .panel-card，避免 section_explain / data_rigor 重复注入；
// 说明与数据说明按钮由外层 fundQuarterly 统一挂载，标题控制（同比/环比/增速）保留在内部。

// T14.2b 财报本地 .md 摘要下载。
// 参数：symbol（如 002594.SZ）、period（如 2026Q1）。函数按 symbol+period 从
// QUARTERLY_FINANCIALS 取出该期行（更稳：不依赖调用处传对象，避免快照差异），
// 生成 Markdown 摘要并用 Blob 触发 .md 下载（文件名 财报_<symbol>_<period>.md）。
// 缺失字段统一标「—」，数据来源标注「新浪单季利润表」。
function qtrackDownloadMD(symbol, period) {
  // T04 取数收口：走 getQuarterlyRowsBySymbol（L0 hxFacts），不再自行判 QUARTERLY_FINANCIALS 形态
  var rows = getQuarterlyRowsBySymbol(symbol);
  if (!rows || !rows.length) return;
  var row = null;
  for (var i = 0; i < rows.length; i++) {
    if (rows[i].period === period) { row = rows[i]; break; }
  }
  if (!row) return;

  // 股票名（优先 real_data / allStocks，缺失则降级用 symbol）
  var name = symbol;
  if (typeof allStocks !== 'undefined' && allStocks) {
    var st = allStocks.find(function (x) { return x.symbol === symbol; });
    if (st && st.name) name = st.name;
  }

  // 数值格式化：null/NaN → 「—」，其余保留两位小数
  function fmt(v) {
    if (v == null || isNaN(v)) return '—';
    return (typeof v === 'number') ? v.toFixed(2) : String(v);
  }

  // ★ 与卡片同源的单季差分（源数据为累计 YTD）：营收/净利/三项现金流均取单季值，
  // 同比取单季同比；不可得显示「—」，绝不用累计值冒充单季。资产负债率为时点快照，取原值。
  var q = qtrackDiffSingle(rows, row.period);

  var md = '';
  md += '# ' + name + '（' + symbol + '）财报摘要 · ' + (row.label || row.period || period) + '\n\n';
  md += '> 数据来源：' + (row.preSingle ? '腾讯自选股 WeStock（财年口径单季，已预差分，港币）' : '新浪单季利润表') + '（本地快照，非实时）\n';
  md += '> 口径：营收/净利/现金流为**单季值**' + (row.preSingle ? '（财年口径，由腾讯自选股 WeStock 按财年组内差分得出，货币 HKD）' : '（由累计值差分得出：Q2=H1−Q1、Q3=前三季−H1、Q4=全年−前三季）') + '；\n';
  md += '> 同比=同季上一年（单季 vs 单季）；资产负债率为时点快照、不差分。差分所需相邻期缺失时标「—」。\n\n';
  md += '| 指标 | 数值 |\n';
  md += '| --- | --- |\n';
  md += '| 报告期 | ' + (row.period || '—') + ' |\n';
  md += '| 营业收入(亿·单季) | ' + fmt(q.revenue) + ' |\n';
  md += '| 净利润(亿·单季) | ' + fmt(q.netProfit) + ' |\n';
  md += '| 营收同比(%·单季) | ' + fmt(q.revYoy) + ' |\n';
  md += '| 净利润同比(%·单季) | ' + fmt(q.npYoy) + ' |\n';
  md += '| 经营现金流(亿·单季) | ' + fmt(q.opCF) + ' |\n';
  md += '| 投资现金流(亿·单季) | ' + fmt(q.invCF) + ' |\n';
  md += '| 筹资现金流(亿·单季) | ' + fmt(q.finCF) + ' |\n';
  md += '| 资产负债率(%·时点) | ' + fmt(row.asset_liab_ratio) + ' |\n';
  md += '| 报告披露日 | ' + (row.report_date || '—') + ' |\n';
  md += '\n---\n';
  md += '_由 StockInsight 本地生成 · 字段口径：' + (row.source || '新浪单季利润表') + '（累计值差分为单季）_\n';

  try {
    var blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = '财报_' + symbol + '_' + (row.period || period) + '.md';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  } catch (e) {
    // Blob/URL 不可用时（极少数环境）静默失败，不破坏卡片其余交互
    if (typeof console !== 'undefined') console.warn('qtrackDownloadMD 失败：', e);
  }
}

function renderQuarterlyCard(s) {
  const fl = (typeof FUNDAMENTAL_LIVE !== 'undefined') ? (FUNDAMENTAL_LIVE[s.symbol] || FUNDAMENTAL_LIVE[String(s.symbol).replace(/\.\w+$/, '')] || null) : null;
  const q = fl && fl.quarterly;
  if (!q || !q.labels || q.labels.length < 2) {
    // 优先用新浪单季利润表（QUARTERLY_FINANCIALS）渲染财报跟踪卡；无数据再退回原待接入占位。
    const qt = (typeof QUARTERLY_FINANCIALS !== 'undefined' && QUARTERLY_FINANCIALS &&
                QUARTERLY_FINANCIALS.bySymbol && Array.isArray(QUARTERLY_FINANCIALS.bySymbol[s.symbol]) &&
                QUARTERLY_FINANCIALS.bySymbol[s.symbol].length)
      ? QUARTERLY_FINANCIALS.bySymbol[s.symbol] : null;
    if (qt) {
      return '<div class="panel-card" id="fundQuarterly">' +
        '<div class="panel-card-title">近四季财报跟踪（新浪单季利润表）</div>' +
        renderQuarterlyTrackCard(s) + '</div>';
    }
    // 对已知被数据源明确跳过的港股（财年非自然年等），给出具体原因，避免用户误以为“没数据就是 bug”。
    const skipped = (typeof QUARTERLY_FINANCIALS !== 'undefined' && QUARTERLY_FINANCIALS &&
                     QUARTERLY_FINANCIALS.meta && QUARTERLY_FINANCIALS.meta.hkQuarterly &&
                     Array.isArray(QUARTERLY_FINANCIALS.meta.hkQuarterly.skipped))
      ? QUARTERLY_FINANCIALS.meta.hkQuarterly.skipped.find(function (x) { return x.symbol === s.symbol; })
      : null;
    const skipReason = skipped
      ? '该港股被单季数据源明确跳过：' + (skipped.reason || '暂无兼容口径') + '。'
      : '当前样本未接入季报真实数据，接入后自动渲染「营收柱 + 净利线 + 毛利率折线」组合图，绝不编造占位数字。';
    return '<div class="panel-card" id="fundQuarterly">' +
      '<div class="panel-card-title">近四季营收 / 净利润 / 毛利率</div>' +
      '<div class="placeholder-empty">近四季单季财报（交易所季报）· 待接入</div>' +
      '<div class="note">' + skipReason + '</div></div>';
  }
  const labels = q.labels, rev = q.revenue, prof = q.profit, gm = q.gross_margin, nm = q.net_margin;
  const maxRev = Math.max.apply(null, rev.filter(function (v) { return v != null; })) || 1;
  const maxProf = Math.max.apply(null, prof.filter(function (v) { return v != null; })) || 1;
  const W = 360, H = 212, x0 = 46, x1 = 348, y0 = 16, y1 = 182;
  const n = labels.length, gap = (x1 - x0) / n, bw = Math.min(38, gap * 0.5);
  let bars = '', qHits = '';
  labels.forEach(function (lb, i) {
    const cx = x0 + gap * (i + 0.5);
    const rv = rev[i];
    const rh = rv != null ? Math.max(2, Math.round(rv / maxRev * (y1 - y0))) : 0;
    bars += '<rect x="' + (cx - bw / 2) + '" y="' + (y1 - rh) + '" width="' + bw + '" height="' + rh + '" class="fq-bar" data-tip="' + tipAttr(lb + ' 营收 ' + fmtNum(rv) + ' 亿') + '"/>';
    if (prof[i] != null) {
      const py = y1 - prof[i] / maxProf * (y1 - y0);
      bars += '<circle cx="' + cx + '" cy="' + py + '" r="3.6" class="fq-dot" data-tip="' + tipAttr(lb + ' 净利润 ' + fmtNum(prof[i]) + ' 亿') + '"/>';
    }
  });
  let pPts = '', gPts = '';
  prof.forEach(function (pv, i) {
    if (pv == null) return;
    const cx = x0 + gap * (i + 0.5);
    pPts += cx + ',' + (y1 - pv / maxProf * (y1 - y0)) + ' ';
  });
  (gm || []).forEach(function (gv, i) {
    if (gv == null) return;
    const cx = x0 + gap * (i + 0.5);
    const gy = y1 - (gv - 20) / 10 * (y1 - y0);
    gPts += cx + ',' + gy + ' ';
    qHits += '<circle cx="' + cx + '" cy="' + gy.toFixed(1) + '" r="8" fill="transparent" data-tip="' + tipAttr(labels[i] + ' 毛利率 ' + (gv > 0 ? '+' : '') + gv + '%') + '"/>';
  });
  let xlabels = '';
  labels.forEach(function (lb, i) {
    xlabels += '<text x="' + (x0 + gap * (i + 0.5)) + '" y="' + (y1 + 14) + '" class="fq-xl">' + lb + '</text>';
  });
  const svg = '<svg viewBox="0 0 ' + W + ' ' + H + '" class="fq-svg" preserveAspectRatio="xMidYMid meet">' +
    '<line x1="' + x0 + '" y1="' + y0 + '" x2="' + x0 + '" y2="' + y1 + '" class="fq-axis"/>' +
    '<line x1="' + x0 + '" y1="' + y1 + '" x2="' + x1 + '" y2="' + y1 + '" class="fq-axis"/>' +
    bars +
    (pPts ? '<polyline points="' + pPts + '" class="fq-line fq-line-prof" data-tip="' + tipAttr('净利润 (线 · 右轴)') + '"/>' : '') +
    (gPts ? '<polyline points="' + gPts + '" class="fq-line fq-line-gm" data-tip="' + tipAttr('毛利率 (线 · 20–30%)') + '"/>' : '') +
    qHits +
    xlabels +
    '<text x="' + (x0 - 6) + '" y="' + (y0 + 4) + '" class="fq-yl" text-anchor="end">营收(亿)</text>' +
    '<text x="' + (x1 + 6) + '" y="' + (y0 + 4) + '" class="fq-yl" text-anchor="start">净利(亿)</text>' +
    '</svg>';
  let tbl = '<div class="fq-table"><div class="fq-th"><span>季度</span><span>营收(亿)</span><span>净利润(亿)</span><span>毛利率</span><span>净利率</span></div>';
  labels.forEach(function (lb, i) {
    tbl += '<div class="fq-tr"><span class="fq-td-q">' + lb + '</span>' +
      '<span>' + (rev[i] != null ? fmtNum(rev[i]) : '—') + '</span>' +
      '<span class="up">' + (prof[i] != null ? fmtNum(prof[i]) : '—') + '</span>' +
      '<span>' + (gm && gm[i] != null ? gm[i] + '%' : '—') + '</span>' +
      '<span>' + (nm && nm[i] != null ? nm[i] + '%' : '—') + '</span></div>';
  });
  tbl += '</div>';
  const legend = '<div class="fq-legend"><span class="fq-lg fq-lg-rev">营收(柱)</span>' +
    '<span class="fq-lg fq-lg-prof">净利润(线·右轴)</span>' +
    '<span class="fq-lg fq-lg-gm">毛利率(线·20–30%)</span></div>';
  const src = fl.source
    ? '<div class="note">数据来源：' + fl.source + (fl.updated ? '（更新 ' + fl.updated + '）' : '') + '；季报为真实披露，单位：亿元 / %。</div>'
    : '<div class="note">数据来源：季报真实披露；单位：亿元 / %。</div>';
  return '<div class="panel-card" id="fundQuarterly">' +
    '<div class="panel-card-title">近四季营收 / 净利润 / 毛利率</div>' +
    svg + legend + tbl + src;
}

// 段②b 自由现金流（FCF）图：优先按「单季」展示近 5 年季度（约 20 期），单季值由累计 YTD 差分所得；
// 单季数据不足（< 4 期）时回退年报口径（renderFreeCashFlowAnnual，保持原功能）。
// 口径：FCF = 经营活动现金流量净额 − 资本开支(capex)。数据源 QUARTERLY_FINANCIALS（新浪单季 / 腾讯自选股 WeStock）。
// 数据缺失时诚实降级，绝不编造。
function renderFreeCashFlowCard(s) {
  const qf = (typeof QUARTERLY_FINANCIALS !== 'undefined' && QUARTERLY_FINANCIALS &&
              QUARTERLY_FINANCIALS.bySymbol && Array.isArray(QUARTERLY_FINANCIALS.bySymbol[s.symbol]))
    ? QUARTERLY_FINANCIALS.bySymbol[s.symbol] : null;

  var fcfCur = ((qf || []).some(function (r) { return r.currency === 'HKD'; }) || (typeof isHKStock === 'function' && isHKStock(s)))
    ? '港元' : '元';

  // 全量行按 period 升序（单季差分与年报回退共用一份索引）
  var asc = (qf || []).slice().sort(function (a, b) { return String(a.period) < String(b.period) ? -1 : 1; });
  // 港股：现金流量表仅半年度(0630/1231)披露 capex，单季 FCF 无法可靠差分
  // （Q1 无 capex → 同季锚点为 null），故港股统一用单季经营现金流(opCF) 作代理蓝柱，
  // 保证四季节奏一致、绝不混入半年度 H2 FCF 冒充单季。
  var isHK = (typeof isHKStock === 'function') ? isHKStock(s) : false;

  // —— 单季 FCF 序列：累计 YTD 差分得到真实单季值，近 20 期（5 年季度）——
  function fcfQuarterLabel(period) {
    var mm = String(period).slice(4, 8);
    var q = ({ '0331': 'Q1', '0630': 'Q2', '0930': 'Q3', '1231': 'Q4' })[mm];
    if (!q) return null;
    var y = parseInt(String(period).slice(0, 4), 10);
    if (!isFinite(y)) return null;
    return { label: (y % 100) + q, year: y, mmdd: mm };
  }
  var series = [];
  asc.forEach(function (r) {
    var q = fcfQuarterLabel(r.period);
    if (!q) return; // 非标准季末（含 'other'）→ 跳过
    var single = qtrackDiffSingle(asc, r.period);
    if (!isHK && single.fcf != null) {
      // 真实单季 FCF（经营净额 − capex 差分可得，A 股等），按正负着色
      series.push({ label: q.label, year: q.year, mmdd: q.mmdd, val: single.fcf, isProxy: false });
    } else if (single.opCF != null) {
      // 港股/缺口：单季 FCF 不可得时，用单季经营现金流净额(opCF) 作透明代理蓝柱，
      // 使港股也按季呈现；绝不以 YTD 冒充单季、绝不编造。
      series.push({ label: q.label, year: q.year, mmdd: q.mmdd, val: single.opCF, isProxy: true });
    }
    // fcf 与 opCF 皆不可得 → 诚实跳过
  });
  var MAX_Q = 20;
  var qData = series.slice(Math.max(0, series.length - MAX_Q));

  // —— 年报回退序列 ——
  var annual = asc
    .filter(function (r) { return r.period && r.free_cash_flow_yi != null &&
      (String(r.period).slice(-4) === '1231' || r.is_annual === true); })
    .map(function (r) { return { year: String(r.period).slice(0, 4), val: Number(r.free_cash_flow_yi) }; });
  var MAX_YEARS = 8;
  var aData = annual.slice(Math.max(0, annual.length - MAX_YEARS));

  // 单季不足 → 年报口径
  if (qData.length < 4) {
    return renderFreeCashFlowAnnual(s, aData, fcfCur);
  }

  // ===== 季度图（单季 FCF / 港股 opCF 代理）=====
  const proxyCount = qData.filter(function (d) { return d.isProxy === true; }).length;
  const fcfProxyBadge = proxyCount
    ? ' <span style="font-size:10px;color:#3b6fb0;border:1px solid #3b6fb0;border-radius:8px;padding:1px 6px;margin-left:6px;vertical-align:middle;">蓝柱=经营现金流代理</span>'
    : '';
  const head = '<div class="panel-card-title">自由现金流 FCF（单季 · 亿' + fcfCur + '）' + fcfProxyBadge + '</div>';
  const W = 720, H = 214, x0 = 50, x1 = 706, y0 = 18, y1 = 184;
  const n = qData.length;
  const gap = (x1 - x0) / n;
  const bw = Math.min(26, gap * 0.62);
  const vals = qData.map(function (d) { return d.val; });
  const maxV = Math.max.apply(null, vals.concat([0]));
  const minV = Math.min.apply(null, vals.concat([0]));
  const total = (maxV - minV) || 1;
  function yOf(v) { return y1 - (v - minV) / total * (y1 - y0); }
  const zeroY = yOf(0);

  let bars = '';
  let xlabels = '';
  qData.forEach(function (d, i) {
    const cx = x0 + gap * (i + 0.5);
    const yv = yOf(d.val);
    const top = Math.min(zeroY, yv);
    const h = Math.abs(yv - zeroY);
    // 代理柱(港股 opCF) 用蓝色区分；真实 FCF 按正负着色（红涨绿跌对应净流入/流出惯例）
    const cls = (d.isProxy === true) ? '#3b6fb0'
      : (d.val >= 0 ? 'var(--up)' : 'var(--down)');
    const tipVal = (d.val >= 0 ? '+' : '') + fmtNum(d.val) + ' 亿' + (d.isProxy === true ? '（经营现金流代理）' : '');
    bars += '<rect x="' + (cx - bw / 2).toFixed(1) + '" y="' + top.toFixed(1) + '" width="' + bw.toFixed(1) +
      '" height="' + Math.max(1, h).toFixed(1) + '" rx="2" fill="' + cls +
      '" data-tip="' + tipAttr(d.label + (d.isProxy ? ' 经营现金流' : ' FCF') + ' ' + tipVal) + '"/>';
    const ly = d.val >= 0 ? (yv - 4) : (yv + 12);
    bars += '<text x="' + cx.toFixed(1) + '" y="' + ly.toFixed(1) + '" class="fq-yl" text-anchor="middle" style="font-size:8px">' +
      (d.val >= 0 ? '+' : '') + fmtNum(d.val) + '</text>';
    xlabels += '<text x="' + cx.toFixed(1) + '" y="' + (y1 + 14) + '" class="fq-xl" style="font-size:9px">' + d.label + '</text>';
  });

  const ymaxTxt = '<text x="' + (x0 - 6) + '" y="' + (y0 + 4) + '" class="fq-yl" text-anchor="end">' + fmtNum(maxV) + '</text>';
  const yminTxt = '<text x="' + (x0 - 6) + '" y="' + (y1 + 4) + '" class="fq-yl" text-anchor="end">' + fmtNum(minV) + '</text>';

  const svg = '<svg viewBox="0 0 ' + W + ' ' + H + '" class="fq-svg" preserveAspectRatio="xMidYMid meet">' +
    '<line x1="' + x0 + '" y1="' + y0 + '" x2="' + x0 + '" y2="' + y1 + '" class="fq-axis"/>' +
    '<line x1="' + x0 + '" y1="' + y1 + '" x2="' + x1 + '" y2="' + y1 + '" class="fq-axis"/>' +
    '<line x1="' + x0 + '" y1="' + zeroY.toFixed(1) + '" x2="' + x1 + '" y2="' + zeroY.toFixed(1) + '" class="fq-axis"/>' +
    ymaxTxt + yminTxt + bars + xlabels + '</svg>';

  const legend = '<div class="fq-legend"><span class="fq-lg fq-lg-rev">现金流(柱·亿元)</span>' +
    '<span class="fq-lg" style="color:var(--up)">正=净流入</span>' +
    '<span class="fq-lg" style="color:var(--down)">负=净流出</span>' +
    (proxyCount ? '<span class="fq-lg" style="color:#3b6fb0">蓝柱=经营现金流代理(港股capex半年度)</span>' : '') +
    '</div>';

  // 最新季度 vs 去年同季（YoY）：仅当同比基数可得且非 0
  let yoyLine = '';
  const last = qData[qData.length - 1];
  const prevYearPeriod = (last.year - 1) + last.mmdd;
  const prevSingle = qtrackDiffSingle(asc, prevYearPeriod);
  const lastIsProxy = (last.isProxy === true);
  const lastVal = last.val;
  const prevVal = lastIsProxy ? prevSingle.opCF : prevSingle.fcf;
  const metricName = lastIsProxy ? '经营现金流' : '自由现金流';
  if (prevVal != null && prevVal !== 0 && isFinite(prevVal)) {
    const yoy = (lastVal - prevVal) / Math.abs(prevVal) * 100;
    let word, color;
    if (lastVal > prevVal) {
      color = 'var(--up)';
      word = (prevVal < 0 && lastVal >= 0) ? '扭亏为盈' : (prevVal < 0 ? '净流出收窄' : '净流入扩大');
    } else if (lastVal < prevVal) {
      color = 'var(--down)';
      word = (prevVal >= 0 && lastVal < 0) ? '由盈转亏' : (lastVal < 0 ? '净流出扩大' : '净流入收窄');
    } else {
      color = 'var(--muted, #888)';
      word = '持平';
    }
    const pyLbl = (last.year - 1) + (last.mmdd === '0331' ? 'Q1' : last.mmdd === '0630' ? 'Q2' : last.mmdd === '0930' ? 'Q3' : 'Q4');
    yoyLine = '<div class="fcf-yoy-line" style="margin:6px 0;font-size:12px;">最新季度（' + last.label +
      '）' + metricName + ' ' + (lastVal >= 0 ? '+' : '') + fmtNum(lastVal) + ' 亿，较去年同季（' + pyLbl +
      '） <b style="color:' + color + '">' + (yoy >= 0 ? '+' : '') + yoy.toFixed(1) + '%</b>（' + word + '）</div>';
  } else {
    yoyLine = '<div class="fcf-yoy-line" style="margin:6px 0;font-size:12px;color:var(--muted,#888);">最新季度（' +
      last.label + '）' + metricName + ' ' + (lastVal >= 0 ? '+' : '') + fmtNum(lastVal) +
      ' 亿；去年同季基数缺失/为 0，不计算同比。</div>';
  }

  var noteSrc = (fcfCur === '港元') ? '腾讯自选股 WeStock（真实披露，港币）。' : '新浪单季现金流量表（真实披露）。';
  var noteProxy = '';
  if (proxyCount) {
    noteProxy = '注：港股现金流量表仅半年度(6/12 月末)披露资本开支(capex)，单季 FCF 无法可靠差分（Q1 无 capex 致同季锚点为 null）；' +
      '图中<b style="color:#3b6fb0">蓝柱为单季经营现金流净额(opCF)代理</b>，非完整 FCF，仅作季度趋势参考，绝不以 YTD 冒充单季、绝不编造。';
  }
  return '<div class="panel-card" id="fundFCF">' + head + svg + legend + yoyLine +
    '<div class="note">自由现金流 FCF = 经营活动现金流量净额 − 资本开支(capex)，单位：亿' + fcfCur +
    '；取单季值（由累计 YTD 现金流量表差分得到，非 YTD 原值），按季升序展示近 ' + qData.length + ' 期（约 5 年季度）。数据来源：' +
    noteSrc +
    '正值为净流入、负值为净流出；差分不可得（如缺同年前一期）的季度诚实跳过，绝不编造。' + noteProxy +
    fundQuarterProvTag(s.symbol, '最新一期：') + '</div></div>';
}

// FCF 年报口径（单季不足 4 期时回退）：取年报期 free_cash_flow_yi，按年升序展示近几年。
function renderFreeCashFlowAnnual(s, data, fcfCur) {
  const head = '<div class="panel-card-title">自由现金流 FCF（年报 · 亿' + fcfCur + '）</div>';
  if (!data || !data.length) {
    const qf = (typeof QUARTERLY_FINANCIALS !== 'undefined' && QUARTERLY_FINANCIALS &&
                QUARTERLY_FINANCIALS.bySymbol && Array.isArray(QUARTERLY_FINANCIALS.bySymbol[s.symbol]))
      ? QUARTERLY_FINANCIALS.bySymbol[s.symbol] : null;
    const skipped = (qf && QUARTERLY_FINANCIALS.meta && QUARTERLY_FINANCIALS.meta.hkQuarterly &&
                     Array.isArray(QUARTERLY_FINANCIALS.meta.hkQuarterly.skipped))
      ? QUARTERLY_FINANCIALS.meta.hkQuarterly.skipped.find(function (x) { return x.symbol === s.symbol; })
      : null;
    const skipReason = skipped
      ? '该港股被单季现金流量数据源明确跳过：' + (skipped.reason || '暂无兼容口径') + '。'
      : '该股票未接入现金流量表（capex / 经营净额缺失或季报源缺失）。';
    return '<div class="panel-card" id="fundFCF">' + head +
      '<div class="placeholder-empty">不适用（无现金流量数据）</div>' +
      '<div class="note">自由现金流 FCF = 经营活动现金流量净额 − 资本开支(capex)；' + skipReason +
      '本卡不适用，绝不编造占位数字。接数后自动绘制 FCF 柱状图。</div></div>';
  }
  const vals = data.map(function (d) { return d.val; });
  const maxV = Math.max.apply(null, vals.concat([0]));
  const minV = Math.min.apply(null, vals.concat([0]));
  const W = 360, H = 200, x0 = 44, x1 = 350, y0 = 16, y1 = 174;
  const n = data.length;
  const gap = (x1 - x0) / n;
  const bw = Math.min(42, gap * 0.6);
  const total = (maxV - minV) || 1;
  function yOf(v) { return y1 - (v - minV) / total * (y1 - y0); }
  const zeroY = yOf(0);
  let bars = '', xlabels = '';
  data.forEach(function (d, i) {
    const cx = x0 + gap * (i + 0.5);
    const yv = yOf(d.val);
    const top = Math.min(zeroY, yv);
    const h = Math.abs(yv - zeroY);
    const cls = d.val >= 0 ? 'var(--up)' : 'var(--down)';
    bars += '<rect x="' + (cx - bw / 2).toFixed(1) + '" y="' + top.toFixed(1) + '" width="' + bw.toFixed(1) +
      '" height="' + Math.max(1, h).toFixed(1) + '" rx="2" fill="' + cls +
      '" data-tip="' + tipAttr(d.year + ' FCF ' + (d.val >= 0 ? '+' : '') + fmtNum(d.val) + ' 亿') + '"/>';
    const ly = d.val >= 0 ? (yv - 5) : (yv + 13);
    bars += '<text x="' + cx.toFixed(1) + '" y="' + ly.toFixed(1) + '" class="fq-yl" text-anchor="middle">' +
      (d.val >= 0 ? '+' : '') + fmtNum(d.val) + '</text>';
    xlabels += '<text x="' + cx.toFixed(1) + '" y="' + (y1 + 14) + '" class="fq-xl">' + d.year + '</text>';
  });
  const ymaxTxt = '<text x="' + (x0 - 6) + '" y="' + (y0 + 4) + '" class="fq-yl" text-anchor="end">' + fmtNum(maxV) + '</text>';
  const yminTxt = '<text x="' + (x0 - 6) + '" y="' + (y1 + 4) + '" class="fq-yl" text-anchor="end">' + fmtNum(minV) + '</text>';
  const svg = '<svg viewBox="0 0 ' + W + ' ' + H + '" class="fq-svg" preserveAspectRatio="xMidYMid meet">' +
    '<line x1="' + x0 + '" y1="' + y0 + '" x2="' + x0 + '" y2="' + y1 + '" class="fq-axis"/>' +
    '<line x1="' + x0 + '" y1="' + y1 + '" x2="' + x1 + '" y2="' + y1 + '" class="fq-axis"/>' +
    '<line x1="' + x0 + '" y1="' + zeroY.toFixed(1) + '" x2="' + x1 + '" y2="' + zeroY.toFixed(1) + '" class="fq-axis"/>' +
    ymaxTxt + yminTxt + bars + xlabels + '</svg>';
  const legend = '<div class="fq-legend"><span class="fq-lg fq-lg-rev">自由现金流(柱·亿元)</span>' +
    '<span class="fq-lg" style="color:var(--up)">正=净流入</span>' +
    '<span class="fq-lg" style="color:var(--down)">负=净流出</span></div>';
  let yoyLine = '';
  if (data.length >= 2) {
    const cur = data[data.length - 1], prev = data[data.length - 2];
    const delta = cur.val - prev.val;
    if (prev.val !== 0 && isFinite(prev.val)) {
      const yoy = (delta / Math.abs(prev.val)) * 100;
      let word, color;
      if (delta > 0) { color = 'var(--up)'; word = (prev.val < 0 && cur.val >= 0) ? '扭亏为盈' : (prev.val < 0 ? '净流出收窄' : '净流入扩大'); }
      else if (delta < 0) { color = 'var(--down)'; word = (prev.val >= 0 && cur.val < 0) ? '由盈转亏' : (cur.val < 0 ? '净流出扩大' : '净流入收窄'); }
      else { color = 'var(--muted, #888)'; word = '持平'; }
      yoyLine = '<div class="fcf-yoy-line" style="margin:6px 0;font-size:12px;">最新年度（' + cur.year +
        '）自由现金流 ' + (cur.val >= 0 ? '+' : '') + fmtNum(cur.val) + ' 亿，较上年（' + prev.year +
        '） <b style="color:' + color + '">' + (yoy >= 0 ? '+' : '') + yoy.toFixed(1) + '%</b>（' + word + '）</div>';
    } else {
      yoyLine = '<div class="fcf-yoy-line" style="margin:6px 0;font-size:12px;color:var(--muted,#888);">最新年度（' +
        cur.year + '）自由现金流 ' + (cur.val >= 0 ? '+' : '') + fmtNum(cur.val) + ' 亿；上年基数缺失/为 0，不计算同比。</div>';
    }
  }
  return '<div class="panel-card" id="fundFCF">' + head + svg + legend + yoyLine +
    '<div class="note">自由现金流 FCF = 经营活动现金流量净额 − 资本开支(capex)，单位：亿' + fcfCur +
    '；单季数据不足 4 期，自动回退年报口径（取年报期按年升序，A 股/多数港股为自然年 12-31）。数据来源：' +
    (fcfCur === '港元' ? '腾讯自选股 WeStock（真实披露，港币）。' : '新浪单季现金流量表（真实披露）。') +
    '正值为净流入、负值为净流出。' + fundQuarterProvTag(s.symbol, '最新一期：') + '</div></div>';
}

// 段⑨ 深度研究 · 卖方研究：展示真实卖方研报（来源 RESEARCH_REPORTS，绝不编造）。
function renderSellsideCard(s) {
  if (!s || !s.symbol) return '<div class="placeholder-empty">无股票信息</div>';
  var sym = s.symbol;
  var entry = (typeof RESEARCH_REPORTS !== 'undefined' && RESEARCH_REPORTS.bySymbol)
    ? RESEARCH_REPORTS.bySymbol[sym] : undefined;
  var reports = (entry && entry.reports) ? entry.reports.slice() : [];
  // 按发布日期降序（最新在前）
  reports.sort(function (a, b) {
    var da = (a && a.publishDate) ? String(a.publishDate) : '';
    var db = (b && b.publishDate) ? String(b.publishDate) : '';
    return da < db ? 1 : (da > db ? -1 : 0);
  });
  var total = reports.length;
  var MAX = 12;
  var shown = reports.slice(0, MAX);
  var curUnit = (s.currency === 'HK$') ? ' HK$' : ' 元';
  function ssEsc(t) {
    return String(t == null ? '' : t)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function ratingCls(rating) {
    if (!rating) return '';
    if (/买入|增持|推荐|强推|买入（|Outperform|Overweight/i.test(rating)) return ' up';
    if (/卖出|减持|回避|Underperform|Underweight/i.test(rating)) return ' down';
    return '';
  }
  function fmtTp(v) {
    var n = Number(v);
    if (v == null || v === '' || isNaN(n)) return '— 未披露';
    return n.toFixed(2) + curUnit;
  }
  function fmtEps(e) {
    if (!e || e.thisYear == null) return '—';
    return e.thisYear + ' / ' + (e.nextYear != null ? e.nextYear : '—') + ' / ' + (e.nextTwoYear != null ? e.nextTwoYear : '—');
  }
  var head = '<div class="panel-card-title">卖方研究 <span class="src-tag">真实·研报 · ' + total + ' 篇</span></div>';
  if (!total) {
    var code = (sym || '').split('.')[0];
    return '<div class="panel-card" id="fundSellside">' + head +
      '<div class="placeholder-empty">该股票暂无真实卖方研报数据（不编造）。' +
      '运行 <code>python fetch_research_reports_em.py --symbol ' + ssEsc(code) + ' ' + ssEsc(s.name || '') +
      '</code> 后刷新，或于个股详情「研报」页抓取。</div></div>';
  }
  var items = shown.map(function (r) {
    var inst = r.institution || '—';
    var author = r.author ? '（' + r.author + '）' : '';
    var rating = r.rating || '—';
    var rc = ratingCls(rating);
    var date = r.publishDate || '—';
    var tp = fmtTp(r.targetPrice);
    var eps = fmtEps(r.eps);
    var title = (r.source && r.source.title) ? r.source.title : (r.coreView || '—');
    var risks = (r.riskPoints && r.riskPoints.length) ? r.riskPoints.join('；') : '';
    var link = (r.pdfUrl)
      ? '<a class="ss-link" href="' + ssEsc(r.pdfUrl) + '" target="_blank" rel="noopener">📄 原文 PDF</a>'
      : (r.source && r.source.url ? '<a class="ss-link" href="' + ssEsc(r.source.url) + '" target="_blank" rel="noopener">🔗 来源</a>' : '');
    return '<div class="ss-item">' +
      '<div class="ss-head"><span class="ss-inst">' + ssEsc(inst) + ssEsc(author) + '</span>' +
      '<span class="ss-rating' + rc + '">' + ssEsc(rating) + (r.ratingChange ? (' · ' + ssEsc(r.ratingChange)) : '') + '</span>' +
      '<span class="ss-date">' + ssEsc(date) + '</span></div>' +
      '<div class="ss-title">' + ssEsc(title) + '</div>' +
      '<div class="ss-meta">目标价 <b>' + ssEsc(tp) + '</b> · EPS(当年/次年/+2) <b>' + ssEsc(eps) + '</b></div>' +
      (risks ? '<div class="ss-risk">⚠ 风险：' + ssEsc(risks) + '</div>' : '') +
      (link ? '<div class="ss-linkrow">' + link + '</div>' : '') +
      '</div>';
  }).join('');
  var more = total > MAX ? '<div class="ss-more">仅展示最新 ' + MAX + ' 篇，共 ' + total + ' 篇（完整列表见个股详情「研报」页）</div>' : '';
  var note = '<div class="note">数据来源：东方财富 reportapi（A 股结构化 + PDF 深链）/ 腾讯自选股脱水研报（港股）/ NeoData（头部机构全文）；' +
    '评级、目标价、EPS 均取自真实研报，缺失显式标「— 未披露」，绝不编造。研报观点为机构立场，非投资建议。</div>';
  return '<div class="panel-card" id="fundSellside">' + head +
    '<div class="ss-list">' + items + '</div>' + more + note + '</div>';
}

// 段④ 行情与 52 周区间（真实 price_history 收盘价；离线原型按近 252 交易日计算）

function computeRange52(s) {
  const ph = s.price_history;
  if (!ph || !ph.closes || !ph.closes.length) return null;
  const n = Math.min(ph.closes.length, 252);
  const win = ph.closes.slice(-n);
  let mn = Infinity, mx = -Infinity;
  win.forEach(function (v) { if (v < mn) mn = v; if (v > mx) mx = v; });
  const curP = win[win.length - 1];
  const pct = mx > mn ? Math.round((curP - mn) / (mx - mn) * 100) : 100;
  return { min: mn, max: mx, cur: curP, pct: pct };
}

function renderFundRangeCard(s, cur) {
  const r = computeRange52(s);
  if (!r) {
    return '<div class="panel-card" id="fundRange"><div class="panel-card-title">行情与 52 周区间</div>' +
      '<div class="placeholder-empty">价格序列缺失，区间暂不可计算</div></div>';
  }
  const posCls = r.pct >= 50 ? 'up' : 'down';
  return '<div class="panel-card" id="fundRange"><div class="panel-card-title">行情与 52 周区间</div>' +
    '<div class="fr-price"><span class="fr-cur">' + fmtNum(r.cur) + ' 元</span>' +
      '<span class="fr-sub">近 252 交易日区间</span></div>' +
    '<div class="fr-bar"><div class="fr-track"></div>' +
      '<div class="fr-fill" style="width:' + r.pct + '%"></div>' +
      '<div class="fr-dot" style="left:' + r.pct + '%"></div></div>' +
    '<div class="fr-scale"><span class="fr-lo">低 ' + fmtNum(r.min) + '</span>' +
      '<span class="fr-pos ' + posCls + '">当前位于 ' + r.pct + '% 分位</span>' +
      '<span class="fr-hi">高 ' + fmtNum(r.max) + '</span></div>' +
    '<div class="note">区间基于 price_history 近 252 交易日真实收盘价计算（离线原型，非交易所实时 52 周）。</div></div>';
}

// 段④ 主力资金与北向（真实 Level-2 快照，来自 FUNDAMENTAL_LIVE；缺数据诚实待接入）

function renderFundLiveFundFlow(s) {
  const fl = (typeof FUNDAMENTAL_LIVE !== 'undefined') ? (FUNDAMENTAL_LIVE[s.symbol] || FUNDAMENTAL_LIVE[String(s.symbol).replace(/\.\w+$/, '')] || null) : null;
  const ff = fl && fl.fundFlow;
  if (!ff) {
    return '<div class="panel-card" id="fundLiveFlow"><div class="panel-card-title">主力资金与北向持仓</div>' +
      '<div class="placeholder-empty">主力净流入 / 分单拆解 / 北向持仓 · 待接入</div>' +
      '<div class="r2-ff-contract"><b>数据接入契约</b>（单位：净流入 亿元；正=净流入/红，负=净流出/绿）：' +
      '<code>FUNDAMENTAL_LIVE[symbol].fundFlow = { date, main_net, breakdown:{ultra,big,mid,small}, main_5d, main_10d, main_20d, northbound:{shares,pct,holder,asof} }</code>' +
      '接数后自动点亮，绝不编造占位数字。</div></div>';
  }
  const bd = ff.breakdown;
  const breakdownHTML = (bd && typeof r2ffBreakdown === 'function') ? r2ffBreakdown(bd) : '';
  const mainCls = ff.main_net >= 0 ? 'up' : 'down';
  const mainTxt = (ff.main_net >= 0 ? '+' : '') + fmtNum(ff.main_net) + ' 亿';
  let trend = '';
  if (ff.main_5d != null || ff.main_10d != null || ff.main_20d != null) {
    trend = '<div class="flf-trend">';
    [['5日', ff.main_5d], ['10日', ff.main_10d], ['20日', ff.main_20d]].forEach(function (p) {
      if (p[1] == null) return;
      const c = p[1] >= 0 ? 'up' : 'down';
      trend += '<span class="flf-trend-item">主力' + p[0] + ' <b class="' + c + '">' + (p[1] >= 0 ? '+' : '') + fmtNum(p[1]) + '亿</b></span>';
    });
    trend += '</div>';
  }
  let north = '';
  if (ff.northbound) {
    const nb = ff.northbound;
    north = '<div class="flf-nb"><div class="flf-nb-h">北向（陆股通）持仓</div>' +
      '<div class="flf-nb-row"><span>持股数</span><b>' + fmtNum(nb.shares) + ' 亿股</b></div>' +
      '<div class="flf-nb-row"><span>占流通股</span><b>' + fmtNum(nb.pct) + '%</b></div>' +
      (nb.holder ? '<div class="flf-nb-note">口径：' + nb.holder + (nb.asof ? '（' + nb.asof + '）' : '') + '</div>' : '') +
      '</div>';
  }
  const src = fl.source
    ? '<div class="note">数据来源：' + fl.source + (ff.date ? '（' + ff.date + '）' : '') + '；主力净流入单位 亿元（正=净流入/红，负=净流出/绿）。</div>'
    : '<div class="note">数据来源：真实资金流快照；单位 亿元。</div>';
  return '<div class="panel-card" id="fundLiveFlow"><div class="panel-card-title">主力资金与北向持仓</div>' +
    '<div class="flf-main">当日主力净流入 <b class="' + mainCls + '">' + mainTxt + '</b></div>' +
    trend +
    '<div class="flf-bd-box"><div class="r2-ff-h">分单净流入拆解（当日）</div><div class="r2-ff-bd">' + breakdownHTML + '</div></div>' +
    north + src +
    '</div>';
}

// 段⑥ 投资亮点与风险（由 sixgate 真实指标 + 六关安全边际 verdict 程序化推导，非研报观点）

function renderFundHighlightsRisks(s, six) {
  const sg = s.sixgate;
  const hl = [], rk = [];
  if (six && !six.noData && six.gates && six.gates[4]) {
    const v = six.gates[4].verdict;
    if (v && v.text === '便宜') hl.push('估值处于六关安全边际「便宜」区，价格相对内在价值有缓冲。');
    else if (v && v.text === '偏贵') rk.push('估值偏贵，六关安全边际显示价格已不便宜，注意追高。');
  }
  if (sg) {
    // ROE 走统一口径（与「盈利与质量」卡的同一句文案同源）：若此处仍读 sg.roe，
    // 对 ROE≥15% 的个股会与已收口的 1135 行出现两个不同数值。BYD 该分支不触发，行为不变。
    const roeC = fundRoe(s);
    if (roeC != null && roeC >= 15) hl.push('ROE 优秀（' + roeC + '%），股东回报能力强。');
    if (sg.gross_margin != null && sg.gross_margin >= 40) hl.push('毛利率突出（' + sg.gross_margin + '%），生意属性好、护城河深。');
    if (sg.ocf_to_profit != null && sg.ocf_to_profit >= 1) hl.push('经营现金流/利润 ' + sg.ocf_to_profit.toFixed(2) + 'x，利润含金量高。');
    if (sg.revenue_growth != null && sg.revenue_growth >= 10) hl.push('营收高速增长（' + sg.revenue_growth + '%），需求景气。');
    if (sg.profit_growth != null && sg.profit_growth >= 10) hl.push('利润高速增长（' + sg.profit_growth + '%），盈利弹性强。');
    if (sg.profit_growth != null && sg.profit_growth < 0) rk.push('利润负增长（' + sg.profit_growth + '%），关注降本与需求。');
    if (sg.ocf_to_profit != null && sg.ocf_to_profit < 1) rk.push('经营现金流低于净利润（' + sg.ocf_to_profit.toFixed(2) + 'x），利润含金量偏弱。');
    if (sg.debt_ratio != null && sg.debt_ratio > 65) rk.push('资产负债率偏高（' + sg.debt_ratio + '%），财务结构偏激进。');
    if (sg.revenue_growth != null && sg.revenue_growth < 0) rk.push('营收负增长（' + sg.revenue_growth + '%）。');
  }
  if (six && !six.noData && six.overall) {
    if (six.overall.cls === 'good' || six.overall.cls === 'fav') hl.push('六关综合判断「' + six.overall.text + '」，财务质量整体过关。');
    if (six.overall.cls === 'bad' || six.overall.cls === 'unfav') rk.push('六关综合判断「' + six.overall.text + '」，财务质量存在短板。');
  }
  const hlHTML = hl.length ? hl.map(function (t) { return '<div class="fnd-item fnd-hl">✓ ' + t + '</div>'; }).join('')
    : '<div class="placeholder-empty sm">基于现有真实指标暂未发现明确亮点</div>';
  const rkHTML = rk.length ? rk.map(function (t) { return '<div class="fnd-item fnd-rk">⚠ ' + t + '</div>'; }).join('')
    : '<div class="placeholder-empty sm">基于现有真实指标暂未发现明确风险点</div>';
  return '<div class="panel-card" id="fundHighlightsRisks">' +
    '<div class="panel-card-title">投资亮点与风险</div>' +
    '<div class="fnd-cols">' +
      '<div class="fnd-col"><div class="fnd-col-h fnd-col-h-hl">亮点（真实指标推导）</div>' + hlHTML + '</div>' +
      '<div class="fnd-col"><div class="fnd-col-h fnd-col-h-rk">风险（真实指标推导）</div>' + rkHTML + '</div>' +
    '</div>' +
    '<div class="note">亮点/风险由 sixgate 真实财务指标 + 六关安全边际 verdict 程序化推导，<b>非主观研报观点</b>，不构成投资建议。</div></div>';
}

// 段⑦ 综合评价（程序化多维汇总：基本面评分 + 六关 + 内在价值偏离，非投资建议）

function renderFundVerdict(s, fass, six) {
  let devTxt = '估值与内在价值接近';
  try {
    const ivs = calcIntrinsicValues(s);
    const comp = ivs.find(function (r) { return r.name && r.name.indexOf('综合估值') >= 0; });
    if (comp && comp.devPct != null) {
      devTxt = comp.devPct > 0 ? '当前价格低于内在价值约 ' + comp.devPct.toFixed(0) + '%（低估）'
        : comp.devPct < 0 ? '当前价格高于内在价值约 ' + Math.abs(comp.devPct).toFixed(0) + '%（高估）'
        : '估值与内在价值接近';
    }
  } catch (e) { /* calcIntrinsicValues 不可用时忽略 */ }
  const sixTxt = (six && !six.noData && six.overall) ? six.overall.text : '（港股六关数据缺失）';
  const verdict = '综合基本面评分「' + fass.label + '」（' + fass.score + ' 分）；六关综合判断「' + sixTxt + '」；' + devTxt + '。' + (fass.detail ? fass.detail : '');
  return '<div class="panel-card" id="fundVerdictCard"><div class="panel-card-title">综合评价</div>' +
    '<div class="fv-verdict">' + verdict + '</div>' +
    '<div class="note">以上为程序化多维汇总（基本面评分 + 六关 + 内在价值偏离），基于真实字段推导，<b>不构成任何投资建议</b>。市场有风险，决策需谨慎。</div></div>';
}

// 说明：原「核心估值」卡（renderValuationCard）已按产品决策从基本面移除，函数一并删除。
// 相关估值口径由「预期市盈率 · 倒推」卡与「内在价值」Tab 承载。

// 预期市盈率子卡「内部内容」（外层 .panel-card 由 renderFundamentalPanel 包，标题「预期市盈率 · 倒推」）。
// 基于 calcForwardPE 的透明推导，与静态市盈率对照，不编造假数字。

function renderForwardPECard(s, cur, isHK) {
  const r = calcForwardPE(s);
  if (!r.hasData) {
    return '<div class="placeholder-empty">财报数据缺失，预期市盈率暂不可计算</div>';
  }

  // 1. 两个核心指标并排：预期市盈率（未来12月）vs 静态市盈率（TTM）
  const fpeVal = r.forwardPE != null ? fmtNum(r.forwardPE) : '—';
  const ttmPEVal = s.pe_ttm != null ? fmtNum(s.pe_ttm) : '—';
  const core =
    '<div class="detail-metrics">' +
      '<span class="metric-tag"><span class="label">预期市盈率（未来12月）</span><span class="val">' + fpeVal + '</span></span>' +
      '<span class="metric-tag"><span class="label">静态市盈率（TTM）</span><span class="val">' + ttmPEVal + '</span></span>' +
    '</div>' +
    '<div class="cap-sub-label">预期市盈率 = 市值 ÷ 未来12月预期净利润</div>' +
    '<div class="cap-sub-label">静态市盈率（交叉验证 市值÷净利润 ≈ ' + (r.trailingPEcalc != null ? fmtNum(r.trailingPEcalc) : '—') + '）</div>';

  // 两者差值提示
  let cmpHint = '';
  if (r.forwardPE != null && s.pe_ttm != null) {
    const txt = r.forwardPE < s.pe_ttm
      ? '预期盈利增长，前瞻估值低于静态'
      : '前瞻估值高于静态';
    cmpHint = '<div class="forward-pe-hint">' + txt + '</div>';
  }

  // 2. 盈利增长假设 g（方向色 + 来源徽标）
  const gSign = r.g > 0 ? '+' : '';
  const gDirCls = r.g > 0 ? 'up' : (r.g < 0 ? 'down' : 'flat');
  const srcCls = r.gSource === '分析师一致预期' ? 'src-analyst' : 'src-fin';
  const gRow =
    '<div class="cap-sub-label">盈利增长假设 g</div>' +
    '<div class="growth-badge-row">' +
      '<span class="growth-badge ' + gDirCls + '">' + gSign + fmtNum(r.g) + '%</span>' +
      '<span class="growth-badge ' + srcCls + '">' + r.gSource + '</span>' +
    '</div>';

  // 3. 推导明细行
  const detail =
    '<div class="cap-sub-label">推导明细</div>' +
    '<div class="flow-row"><span class="cap-label">总市值</span><span class="cap-val">' + fmtNum(r.mcap) + ' 亿</span></div>' +
    '<div class="flow-row"><span class="cap-label">最新年报净利润（' + r.latestY + '）</span><span class="cap-val">' + fmtNum(r.ttmProfit) + ' 亿</span></div>' +
    '<div class="flow-row"><span class="cap-label">未来12月预期净利润</span><span class="cap-val">' + fmtNum(r.forwardProfit12M) + ' 亿</span></div>' +
    '<div class="flow-row"><span class="cap-label">未来半年预期净利润（参考）</span><span class="cap-val">' + fmtNum(r.forwardProfit6M) + ' 亿</span></div>';

  // 4. 透明公式说明框
  let note = '<div class="forward-pe-note">预期市盈率 = 总市值 ÷ 未来12个月预期归母净利润；未来12月净利润 = 最新年报净利润 × (1 + 增长假设)。增长假设优先取分析师一致预期，无则取财报最新同比（profit_growth）。';
  if (r.extreme) {
    note += '<br><span class="warn">⚠ 盈利增长假设波动较大（≤-50% 或 ≥100%），预期市盈率仅作方向参考。</span>';
  }
  note += '</div>';

  // 5. 无分析师一致预期时的灰字说明
  let finNote = '';
  if (r.gSource === '财报同比') {
    finNote = '<div class="cap-sub-label">当前无分析师一致预期数据源，已用财报同比倒推；接入一致预期后将自动优先采用。</div>';
  }

  return core + cmpHint + gRow + detail + note + finNote;
}


// 说明：原 thresholdRow 辅助函数仅服务于已删除的「核心估值」卡，随之移除。

// 财报质量卡（A股真实）：取六关第二关（好生意）指标上色

function renderSixgateQualityCard(six, cur) {
  const g2 = six.gates[1]; // 第二关 好生意 metrics
  const rows = g2.metrics.map(m =>
    '<div class="cap-row"><span class="cap-label">' + m.label + '</span>' +
    '<span class="cap-val">' + m.value + '</span>' +
    '<span class="sg-verdict sg-' + m.status + '">' + statusText(m.status) + '</span></div>'
  ).join('');
  return '<div class="panel-card" id="fundSixgate">' +
    '<div class="panel-card-title">财报质量（六关·好生意指标）</div>' +
    rows +
    '<div class="cap-sub-label">数据期 ' + (six.sg ? six.sg.fetched_period : '—') + '</div>' +
    '</div>';
}

// 说明：原「六关联动（价值投资视角）」卡（renderLinkageCard）已按产品决策从基本面移除，函数一并删除。
// 六关判定仍由「财报质量（六关·好生意指标）」卡与「综合评价」卡承载。

// 分红回报卡（真实）：股息率/每股分红 + 近5年分红迷你柱状 + 连续分红N年；dps=0 → "—" 并注 DDM 不适用

// 辅助：用未复权收盘价（raw_closes）按除权日查找当时股价
function priceAtExDate(s, dateStr) {
  const ph = s.price_history;
  if (!ph) return null;
  const dates = ph.dates, rc = ph.raw_closes;
  if (!dates || !rc || !dates.length) return null;
  let idx = dates.indexOf(dateStr);
  if (idx >= 0) return rc[idx];
  // 精确匹配失败 → 取最近前一个交易日
  let best = -1;
  for (let i = 0; i < dates.length; i++) {
    if (dates[i] <= dateStr) best = i; else break;
  }
  if (best >= 0) return rc[best];
  // 否则取首个 >= dateStr 的日期
  for (let i = 0; i < dates.length; i++) if (dates[i] >= dateStr) return rc[i];
  return null;
}

// 辅助：取年度 EPS（容错）
function getYearEps(s, year) {
  const fin = s.annual_financials;
  if (!fin || !fin[year]) return null;
  const e = fin[year].eps;
  return (typeof e === 'number' && e > 0) ? e : null;
}

function renderDividendCard(s, cur, isHK) {
  const dy = s.dividend_yield || 0, dps = s.dps_ttm || 0;
  const tags =
    '<span class="metric-tag"><span class="label">股息率</span><span class="val">' + fmtNum(dy) + '%</span></span>' +
    (dps === 0
      ? '<span class="metric-tag"><span class="label">每股分红</span><span class="val">—</span></span>'
      : '<span class="metric-tag"><span class="label">每股分红</span><span class="val">' + cur + fmtNum(dps) + '</span></span>');

  const ad = s.annual_dividends || {};
  const years = Object.keys(ad).map(Number).sort().slice(-5);
  let maxDps = 0;
  years.forEach(y => { if (ad[y] > maxDps) maxDps = ad[y]; });
  let bars;
  if (years.length && maxDps > 0) {
    bars = '<div class="div-mini-bars">';
    let prev = null;
    years.forEach(y => {
      const v = ad[y];
      const h = maxDps > 0 ? Math.round(v / maxDps * 100) : 0;
      const cls = prev === null ? 'flat' : (v > prev ? 'up' : (v < prev ? 'down' : 'flat'));
      bars += '<div class="div-mini-bar-wrap" title="' + y + '年 DPS: ' + cur + v.toFixed(2) + '">' +
        '<div class="div-mini-val">' + (v > 0 ? cur + v.toFixed(2) : '—') + '</div>' +
        '<div class="div-mini-bar ' + cls + '" style="height:' + h + '%"></div>' +
        '<div class="div-mini-yr">' + ('' + y).slice(2) + '</div></div>';
      prev = v;
    });
    bars += '</div>';
  } else {
    bars = '<div class="placeholder-empty sm">近5年分红数据缺失</div>';
  }
  const paidYears = years.filter(y => ad[y] > 0).length;
  const ddmNote = (dps === 0) ? '<div class="cap-sub-label">DDM 不适用（每股分红为 0）</div>' : '';

  return '<div class="panel-card" id="fundDividend">' +
    '<div class="panel-card-title">分红回报</div>' +
    '<div class="detail-metrics">' + tags + '</div>' +
    '<div class="cap-sub-label">近5年每股分红（DPS）</div>' + bars +
    '<div class="cap-sub-label">连续分红 ' + (paidYears > 0 ? paidYears + ' 年' : '—') + '</div>' +
    ddmNote +
    renderDividendHistoryTable(s) +
    '</div>';
}

// 近5年分红记录明细表。
// 列：年度 | 除权日 | 每股分红 | 年度合计 | 营收(亿) | 利润(亿) | 股利支付率 | 当时股价股息率（各次分别计算）
// 底部 tfoot 展示平均股利支付率 & 平均股息率。
function renderDividendHistoryTable(s) {
  if (!s.dividends || s.dividends.length === 0) {
    return '<div class="cap-sub-label" style="margin-top:10px">近5年分红记录：该股票暂无分红明细数据。</div>';
  }
  // 滚动5年过滤（以最大分红年份为基准）
  const yearsPresent = s.dividends.map(function (d) { return d.year; }).filter(function (y) { return y > 0; });
  const maxYr = yearsPresent.length ? Math.max.apply(null, yearsPresent) : new Date().getFullYear();
  const cutoff = maxYr - 4;
  const recentDivs = s.dividends.filter(function (d) { return d.year >= cutoff; });
  if (recentDivs.length === 0) {
    return '<div class="cap-sub-label" style="margin-top:10px">近5年分红记录：近5年无分红明细数据。</div>';
  }
  const yearlyMap = {};
  recentDivs.forEach(function (d) {
    if (!yearlyMap[d.year]) yearlyMap[d.year] = [];
    yearlyMap[d.year].push(d);
  });
  const yrs = Object.keys(yearlyMap).sort(function (a, b) { return b - a; });

  // 收集每年的指标用于平均值计算
  const yearMetrics = {}; // yr -> { payout, yields:[] }

  const divRows = yrs.map(function (yr) {
    const divs = yearlyMap[yr];
    const annualTotal = divs.reduce(function (sum, d) { return sum + d.dps; }, 0);

    // 股利支付率（按年，rowspan）
    const epsY = getYearEps(s, yr);
    const payout = epsY ? (annualTotal / epsY * 100).toFixed(1) : null;

    // 当年各次股息率收集（用于算年均值）
    const yrYields = [];

    return divs.map(function (d, i) {
      // 当时股价股息率：各次除权日分别计算
      const pAtTime = priceAtExDate(s, d.date);
      const yieldVal = (pAtTime && pAtTime > 0) ? (d.dps / pAtTime * 100).toFixed(2) : null;
      if (yieldVal !== null) yrYields.push(parseFloat(yieldVal));

      return '<tr>' +
        (i === 0 ? '<td rowspan="' + divs.length + '">' + yr + '</td>' : '') +
        '<td>' + d.date + '</td>' +
        '<td class="num">' + s.currency + d.dps.toFixed(4) + '</td>' +
        (i === 0 ? '<td rowspan="' + divs.length + '" class="num">' + s.currency + annualTotal.toFixed(4) + '</td>' : '') +
        (i === 0 ? '<td rowspan="' + divs.length + '" class="num">' + getYearFinancial(s, yr, 'revenue') + '</td>' : '') +
        (i === 0 ? '<td rowspan="' + divs.length + '" class="num">' + getYearFinancial(s, yr, 'profit') + '</td>' : '') +
        (i === 0 ? '<td rowspan="' + divs.length + '" class="num">' + (payout ? payout + '%' : '—') + '</td>' : '') +
        '<td class="num">' + (yieldVal ? yieldVal + '%' : '—') + '</td>' +
        '</tr>';
    }).join('') + (function () { yearMetrics[yr] = { payout: payout, yields: yrYields }; return ''; })();
  }).join('');

  // 平均值行
  const validPayouts = [], validAvgYields = [];
  yrs.forEach(function (yr) {
    var m = yearMetrics[yr];
    if (m.payout !== null) validPayouts.push(parseFloat(m.payout));
    if (m.yields && m.yields.length) {
      // 该年平均股息率 = 各次加权平均（按dps权重）或简单平均，这里取简单平均
      validAvgYields.push(m.yields.reduce(function (a, b) { return a + b; }, 0) / m.yields.length);
    }
  });
  const avgPayout = validPayouts.length ? (validPayouts.reduce(function (a, b) { return a + b; }, 0) / validPayouts.length).toFixed(1) : '—';
  const avgYield = validAvgYields.length ? (validAvgYields.reduce(function (a, b) { return a + b; }, 0) / validAvgYields.length).toFixed(2) : '—';

  const hasRawCloses = s.price_history && s.price_history.raw_closes && s.price_history.raw_closes.length;
  const noteExtra = hasRawCloses ? '' : '（"当时股价股息率"需刷新数据后显示）';

  return '<div class="cap-sub-label" style="margin-top:12px">近5年分红记录</div>' +
    '<table class="div-table">' +
    '<thead><tr>' +
      '<th>年度</th><th>除权日</th><th class="num">每股分红</th><th class="num">年度合计</th>' +
      '<th class="num">营收(亿)</th><th class="num">利润(亿)</th>' +
      '<th class="num">股利支付率</th><th class="num">当时股价股息率</th>' +
    '</tr></thead>' +
    '<tbody>' + divRows + '</tbody>' +
    '<tfoot><tr class="div-avg">' +
      '<td colspan="6" class="num">近' + yrs.length + '年平均</td>' +
      '<td class="num">' + avgPayout + (avgPayout === '—' ? '' : '%') + '</td>' +
      '<td class="num">' + avgYield + (avgYield === '—' ? '' : '%') + '</td>' +
    '</tr></tfoot></table>' +
    '<div class="note">数据来源：新浪财经分红数据。当时股价基于未复权收盘价计算。' + noteExtra + '</div>';
}

// 财务趋势图：图表按季度展示近 5 年 20 个单季（营收柱·左轴 + 净利线·右轴，均带数字），
// 列表按年展示（年度 = 同族单季求和，与年报口径一致）。数据来源：新浪单季利润表（QUARTERLY_FINANCIALS），
// 单季值由累计 YTD 差分还原（qtrackSingleOf）。无单季数据时回退年报复合柱状（renderFinancialTrendCardFallback）。

function renderFinancialTrendCard(s, cur, isHK) {
  const qf = (typeof QUARTERLY_FINANCIALS !== 'undefined' && QUARTERLY_FINANCIALS &&
              QUARTERLY_FINANCIALS.bySymbol && Array.isArray(QUARTERLY_FINANCIALS.bySymbol[s.symbol]))
             ? QUARTERLY_FINANCIALS.bySymbol[s.symbol] : null;

  // 无单季数据 → 回退年报复合柱状（仅展示可得年度，最多 5 年）
  if (!qf || !qf.length) return renderFinancialTrendCardFallback(s, isHK);

  // 取最近 20 期（降序取前 20）→ 升序
  const periods = qf.slice(0, 20).slice().reverse();
  const idx = qtrackBuildIndex(qf);
  const singles = periods.map(function (r) { return qtrackSingleOf(idx, r.period); });
  const qRev = singles.map(function (q) { return q.revenue; });
  const qProf = singles.map(function (q) { return q.netProfit; });
  const labels = periods.map(function (r) { return r.label || String(r.period); });

  // —— 图表：20 季单季营收(柱·左轴) + 净利(线·右轴) + 数字 ——
  const revVals = qRev.filter(function (v) { return v != null; });
  const profVals = qProf.filter(function (v) { return v != null; });
  const maxRev = revVals.length ? Math.max.apply(null, revVals) : 1;
  const maxProf = profVals.length ? Math.max.apply(null, profVals) : 1;
  const leftMax = maxRev * 1.12 || 1;
  const rightMax = maxProf * 1.18 || 1;
  const W = 720, H = 320, x0 = 58, x1 = W - 14, y0 = 18, y1 = H - 48;
  const n = periods.length, gap = (x1 - x0) / n;
  const yL = function (v) { return y1 - (v / leftMax) * (y1 - y0); };
  const yR = function (v) { return y1 - (v / rightMax) * (y1 - y0); };

  let grid = '', bars = '', valLabels = '', profPts = '', profValsTxt = '', xl = '', lineHits = '', comboHits = '';
  [0, 0.25, 0.5, 0.75, 1].forEach(function (f) {
    const yy = y0 + (y1 - y0) * f;
    const lv = leftMax * (1 - f);
    grid += '<line x1="' + x0 + '" y1="' + yy + '" x2="' + x1 + '" y2="' + yy + '" class="ft-sgrid"/>';
    grid += '<text x="' + (x0 - 6) + '" y="' + (yy + 3) + '" class="ft-syl" text-anchor="end">' + fmtNum(lv) + '</text>';
  });
  [0, 0.5, 1].forEach(function (f) {
    const yy = y0 + (y1 - y0) * f;
    const pv = rightMax * (1 - f);
    grid += '<text x="' + (x1 + 6) + '" y="' + (yy + 3) + '" class="ft-syr" text-anchor="start">' + fmtNum(pv) + '</text>';
  });

  periods.forEach(function (r, i) {
    const cx = x0 + gap * (i + 0.5);
    const bw = Math.min(24, gap * 0.5);
    const rv = qRev[i];
    if (rv != null) {
      const yTop = yL(rv);
      bars += '<rect x="' + (cx - bw / 2).toFixed(1) + '" y="' + yTop.toFixed(1) + '" width="' + bw.toFixed(1) +
        '" height="' + (y1 - yTop).toFixed(1) + '" class="ft-sbar ft-srev" data-tip="' + tipAttr(labels[i] + ' 单季营收 ' + fmtNum(rv) + ' 亿') + '"/>';
      valLabels += '<text x="' + cx.toFixed(1) + '" y="' + (yTop - 3).toFixed(1) + '" class="ft-svl" text-anchor="middle">' + fmtNum(rv) + '</text>';
    }
    const p = qProf[i];
    if (p != null) {
      profPts += cx.toFixed(1) + ',' + yR(p).toFixed(1) + ' ';
      profValsTxt += '<text x="' + cx.toFixed(1) + '" y="' + (yR(p) - 4).toFixed(1) + '" class="ft-svl ft-svl-prof" text-anchor="middle">' + fmtNum(p) + '</text>';
      lineHits += '<circle cx="' + cx.toFixed(1) + '" cy="' + yR(p).toFixed(1) + '" r="7" fill="transparent" data-tip="' + tipAttr(labels[i] + ' 单季净利润 ' + fmtNum(p) + ' 亿') + '"/>';
    }
    // 组合 hover：鼠标进入该季度区域即同时显示营收+净利（营收缺失时只显净利，反之亦然）
    const tipParts = [labels[i]];
    if (rv != null) tipParts.push('单季营收 ' + fmtNum(rv) + ' 亿');
    if (p != null) tipParts.push('单季净利 ' + fmtNum(p) + ' 亿');
    const hitW = Math.min(gap * 0.92, bw + 10);
    comboHits += '<rect x="' + (cx - hitW / 2).toFixed(1) + '" y="' + y0 + '" width="' + hitW.toFixed(1) + '" height="' + (y1 - y0) + '" fill="transparent" data-tip="' + tipAttr(tipParts.join('\n')) + '"/>';
    xl += '<text x="' + cx.toFixed(1) + '" y="' + (y1 + 14) + '" class="ft-sxl" text-anchor="middle">' + labels[i] + '</text>';
  });

  const svg = '<svg viewBox="0 0 ' + W + ' ' + H + '" class="ft-svg" preserveAspectRatio="xMidYMid meet">' +
    grid + bars +
    (profPts ? '<polyline points="' + profPts + '" class="ft-sline ft-sprof"/>' : '') +
    lineHits + valLabels + profValsTxt + comboHits + xl +
    '<text x="' + (x0 - 6) + '" y="' + (y0 - 7) + '" class="ft-syl" text-anchor="end">营收(亿·左)</text>' +
    '<text x="' + (x1 + 6) + '" y="' + (y0 - 7) + '" class="ft-syr" text-anchor="start">净利(亿·右)</text>' +
    '</svg>';

  // —— 列表：按年聚合（年度 = 同族单季求和），不完整年标注 ——
  const STD = ['0331', '0630', '0930', '1231'];
  const ym = {};
  periods.forEach(function (r, i) {
    const yr = String(r.period).slice(0, 4);
    if (!ym[yr]) ym[yr] = { rev: 0, prof: 0, mm: [] };
    if (qRev[i] != null) ym[yr].rev += qRev[i];
    if (qProf[i] != null) ym[yr].prof += qProf[i];
    ym[yr].mm.push(String(r.period).slice(4, 8));
  });
  const yrs = Object.keys(ym).sort();
  const completeOf = {};
  yrs.forEach(function (yr) { completeOf[yr] = STD.every(function (m) { return ym[yr].mm.indexOf(m) >= 0; }); });
  const prevComplete = {};
  yrs.forEach(function (yr) {
    const py = String(+yr - 1);
    prevComplete[yr] = (completeOf[yr] && completeOf[py] && ym[py]) ? ym[py] : null;
  });
  let tbl = '<div class="ft-table"><div class="ft-th"><span>年度</span><span>营收(亿)</span><span>营收YoY</span><span>净利润(亿)</span><span>净利YoY</span></div>';
  yrs.forEach(function (yr) {
    const o = ym[yr];
    let rY = null, pY = null;
    const pc = prevComplete[yr];
    if (pc) {
      if (pc.rev) rY = (o.rev - pc.rev) / Math.abs(pc.rev) * 100;
      if (pc.prof) pY = (o.prof - pc.prof) / Math.abs(pc.prof) * 100;
    }
    const tag = completeOf[yr] ? '' : ' <small class="ft-partial">(不完整年)</small>';
    tbl += '<div class="ft-tr">' +
      '<span class="ft-td-yr">' + yr + tag + '</span>' +
      '<span>' + fmtNum(o.rev) + '</span>' +
      '<span class="' + yoyCls(rY) + '">' + (rY == null ? '—' : (rY >= 0 ? '+' : '') + rY.toFixed(1) + '%') + '</span>' +
      '<span>' + fmtNum(o.prof) + '</span>' +
      '<span class="' + yoyCls(pY) + '">' + (pY == null ? '—' : (pY >= 0 ? '+' : '') + pY.toFixed(1) + '%') + '</span>' +
    '</div>';
  });
  tbl += '</div>';

  const legend = '<div class="ft-slegend"><span class="ft-slg ft-slg-rev">单季营收(柱·左轴)</span>' +
    '<span class="ft-slg ft-slg-prof">单季净利润(线·右轴)</span></div>';

  const hasPartial = yrs.some(function (yr) { return !completeOf[yr]; });
  const partialNote = hasPartial
    ? ' 标注「不完整年」的年度因单季数据起始/截止不齐（如仅含部分季度），年度值为可得单季求和、未做年化处理，同比增速依相邻完整年计算。'
    : '';

  return '<div class="panel-card" id="fundTrend">' +
    '<div class="panel-card-title">财务趋势（营收 / 净利润）</div>' +
    '<span class="src-tag">新浪单季利润表</span>' +
    legend + svg + tbl +
    '<div class="note">图表按季度展示近 5 年（20 个单季）：营收为柱（左轴）、净利润为线（右轴），均标注单季数值（亿元）；单季值由累计 YTD 利润表差分还原。列表按年展示：年度营收/净利润 = 同族单季求和（与年报口径一致），同比增速在相邻完整年之间计算。' + partialNote + ' 数据来源：新浪单季利润表（营收/净利润）+ akshare 东财现金流量表（现金流/FCF）；原始定期报告见底部「财报原文 · 巨潮/港交所法定披露」。</div>' +
  '</div>';
}

// 回退：无单季利润表时，按年报 annual_financials 展示复合柱状（最多 5 年）
function renderFinancialTrendCardFallback(s, isHK) {
  const af = s.annual_financials;
  if (!af || !Object.keys(af).length) {
    return '<div class="panel-card"><div class="panel-card-title">财务趋势（营收 / 净利润）</div>' +
      '<div class="placeholder-empty">年度财务数据缺失，趋势图暂不可渲染</div></div>';
  }
  const years = Object.keys(af).filter(function (y) { return /^\d{4}$/.test(y); }).sort().slice(-5);
  const rev = years.map(function (y) { return af[y].revenue; });
  const prof = years.map(function (y) { return af[y].profit; });
  const revYoY = rev.map(function (v, i) { return i === 0 ? null : (rev[i - 1] ? (v - rev[i - 1]) / rev[i - 1] * 100 : null); });
  const profYoY = prof.map(function (v, i) { return i === 0 ? null : (prof[i - 1] ? (v - prof[i - 1]) / prof[i - 1] * 100 : null); });
  const maxRev = Math.max.apply(null, rev.filter(function (v) { return v != null; })) || 1;
  const maxProf = Math.max.apply(null, prof.filter(function (v) { return v != null; })) || 1;

  let bars = '<div class="ft-chart">';
  years.forEach(function (y, i) {
    const rh = rev[i] != null ? Math.max(2, Math.round(rev[i] / maxRev * 100)) : 0;
    const ph = prof[i] != null ? Math.max(2, Math.round(prof[i] / maxProf * 100)) : 0;
    bars += '<div class="ft-col">' +
      '<div class="ft-bars">' +
        '<div class="ft-bar ft-rev" style="height:' + rh + '%" data-tip="' + tipAttr(y + ' 营收 ' + fmtNum(rev[i]) + ' 亿') + '"></div>' +
        '<div class="ft-bar ft-prof" style="height:' + ph + '%" data-tip="' + tipAttr(y + ' 净利润 ' + fmtNum(prof[i]) + ' 亿') + '"></div>' +
      '</div>' +
      '<div class="ft-yr">' + y + '</div>' +
    '</div>';
  });
  bars += '</div>';

  let tbl = '<div class="ft-table"><div class="ft-th"><span>年份</span><span>营收(亿)</span><span>营收YoY</span><span>净利润(亿)</span><span>净利YoY</span></div>';
  years.forEach(function (y, i) {
    const rY = revYoY[i], pY = profYoY[i];
    tbl += '<div class="ft-tr">' +
      '<span class="ft-td-yr">' + y + '</span>' +
      '<span>' + fmtNum(rev[i]) + '</span>' +
      '<span class="' + yoyCls(rY) + '">' + (rY == null ? '—' : (rY >= 0 ? '+' : '') + rY.toFixed(1) + '%') + '</span>' +
      '<span>' + fmtNum(prof[i]) + '</span>' +
      '<span class="' + yoyCls(pY) + '">' + (pY == null ? '—' : (pY >= 0 ? '+' : '') + pY.toFixed(1) + '%') + '</span>' +
    '</div>';
  });
  tbl += '</div>';

  const legend = '<div class="ft-legend"><span class="ft-lg ft-lg-rev">营收</span><span class="ft-lg ft-lg-prof">净利润</span></div>';
  const hkNote = isHK
    ? ' 港股公司若财年起于 4 月（如阿里巴巴 09988.HK），与自然年累计口径不兼容，' +
      '新浪/东财单季接口暂无法稳定差分，故单季数据未接入；当前按年报口径展示。'
    : '';
  return '<div class="panel-card" id="fundTrend">' +
    '<div class="panel-card-title">财务趋势（营收 / 净利润）' + (isHK ? ' · 年报口径' : '') + '</div>' +
    legend + bars + tbl +
    '<div class="note">单季利润表未接入，按年报 annual_financials 展示（最多 5 年）。柱高按各自年度最大值归一化；绝对额与同比增速见下表。数据来源：real_data.js · annual_financials（单位：亿元）。' + hkNote + '</div>' +
  '</div>';
}

// 同比增速着色：涨（红）/ 跌（绿），与全局红涨绿跌一致

function yoyCls(v) {
  if (v == null) return '';
  return v >= 0 ? 'up' : 'down';
}

// 近5年营收 / 利润 · 国内 vs 海外占比 —— 真实年报分地区披露（REGION_SPLIT_REAL）
// 数据源：js/region_split_real.js（由 data_server.fetch_region_split_neodata 经 NeoData 聚合年报分地区披露生成，含原文链接）
// status="ok" 展示真实海外占比/绝对额；status="not_found" 诚实标「年报未披露分地区」；
// 该股无任何记录时标「未抽取」。绝不编造、绝不以默认比例冒充真实披露。
function renderRegionSplitCard(s, cur) {
  var real = (typeof REGION_SPLIT_REAL !== 'undefined') ? REGION_SPLIT_REAL[s.symbol] : null;
  var curSym = cur || '¥';

  if (!real || !real.years || !Object.keys(real.years).length) {
    return '<div class="panel-card" id="fundRegion"><div class="panel-card-title">营收 · 国内 vs 海外占比</div>' +
      '<div class="placeholder-empty">该股暂无分地区营收数据（年报未披露分地区构成，或当前数据源未覆盖）。</div></div>';
  }

  // 按真实披露时间序排列：年报 < 同年中报；取最近最多 5 个半年频点（约 5 年维度）
  var allYears = Object.keys(real.years);
  allYears.sort(function (a, b) {
    function parse(k) {
      var m = /^(\d{4})(H1)?$/.exec(k);
      return m ? [parseInt(m[1], 10), m[2] ? 1 : 0] : [0, 0];
    }
    var pa = parse(a), pb = parse(b);
    if (pa[0] !== pb[0]) return pa[0] - pb[0];
    return pa[1] - pb[1];
  });
  var years = allYears.slice(-5); // 最近 5 个披露期（约 5 年）

  var rows = years.map(function (y) {
    var v = real.years[y];
    var plabel = v.period_label || y;
    if (v.status === 'ok' && v.overseas_pct != null) {
      var oPct = v.overseas_pct;
      var dPct = 100 - oPct;
      // 总营收：优先用 total_rev，缺失时由海外+国内真实拆分加总回填（不编造）
      var totalRevRaw = v.total_rev;
      if ((totalRevRaw == null) && (v.overseas_rev != null) && (v.domestic_rev != null)) {
        totalRevRaw = v.overseas_rev + v.domestic_rev;
      }
      var oRev = v.overseas_rev != null ? (v.overseas_rev / 1e8).toFixed(2) : '—';
      var dRev = v.domestic_rev != null ? (v.domestic_rev / 1e8).toFixed(2) : '—';
      var total = totalRevRaw != null ? (totalRevRaw / 1e8).toFixed(2) : '—';
      var provLine = '';
      if (v.source_url) {
        provLine = '<a class="rt-org-link" href="' + tipAttr(v.source_url) + '" target="_blank" rel="noopener noreferrer">年报原文 ↗</a>';
      }
      if (v.page) provLine += ' <span class="rs-prov-page">P' + v.page + '</span>';
      return '<div class="rs-real-row">' +
        '<span class="rs-real-yr">' + plabel + '</span>' +
        '<span class="rs-bar-mini">' +
          '<span class="rs-bar-dom" style="width:' + dPct.toFixed(1) + '%" title="国内 ' + dPct.toFixed(1) + '%"></span>' +
          '<span class="rs-bar-for" style="width:' + oPct.toFixed(1) + '%" title="海外 ' + oPct.toFixed(1) + '%"></span>' +
        '</span>' +
        '<span class="rs-real-pct"><b>海外 ' + oPct.toFixed(2) + '%</b> · 国内 ' + dPct.toFixed(2) + '%</span>' +
        '<span class="rs-real-abs">海外 ' + curSym + oRev + '亿 / 国内 ' + curSym + dRev + '亿（总 ' + curSym + total + '亿）</span>' +
        '<span class="rs-real-prov">' + provLine + '</span>' +
      '</div>';
    }
    // status="not_found" 或其他：诚实标 GAP
    return '<div class="rs-real-row rs-real-gap">' +
      '<span class="rs-real-yr">' + plabel + '</span>' +
      '<span class="rs-real-gap-txt">' + (v.status === 'no_overseas' ? '分地区数据无境外维度（业务全在国内）' : '未披露分地区数据（或抽取失败）') + '</span>' +
      '<span class="rs-real-prov">' + (v.ann_date ? '披露日 ' + v.ann_date : '') + '</span>' +
    '</div>';
  }).join('');

  var okCount = years.filter(function (y) { return real.years[y].status === 'ok'; }).length;
  // 最后更新时间（按数据库 updated_at 最新值）
  var updatedAt = real.updated_at || null;
  var updatedTxt = updatedAt ? ('最后更新：' + String(updatedAt).replace('T', ' ').slice(0, 16)) : '最后更新：—';
  var note = '<div class="note">数据来源：年报/中报「营业收入构成 · 分地区」官方披露（经 NeoData 金融搜索服务聚合，含原文链接），' + okCount + '/' + years.length + ' 期有真实海外占比，其余诚实标 GAP。总营收为空时由海外+国内拆分加总回填。</div>';

  return '<div class="panel-card" id="fundRegion">' +
    '<div class="panel-card-title">营收 · 国内 vs 海外占比 <span class="src-tag">真实·年报分地区 · 半年频</span>' +
      '<button class="rs-update-btn" onclick="refreshRegionSplit(\'' + s.symbol + '\',\'' + (s.name || '').replace(/'/g, '') + '\')">更新</button>' +
    '</div>' +
    '<div class="rs-meta">' +
      '<span class="rs-meta-src">数据源：NeoData 金融搜索（copilot.tencent.com/agenttool/v1/neodata）聚合官方年报/中报原文</span>' +
      '<span class="rs-meta-upd">' + updatedTxt + '</span>' +
    '</div>' +
    '<div class="rs-real-list">' + rows + '</div>' +
    note +
    '</div>';
}

// 分地区占比卡片「更新」按钮：调 /api/fetch_region_split 重新抓取该股分地区数据，
// merge 写 MySQL + 重生成 js/region_split_real.js，再刷新卡片。
function refreshRegionSplit(symbol, name) {
  var btn = null;
  try {
    var cards = document.querySelectorAll('#fundRegion .rs-update-btn');
    for (var i = 0; i < cards.length; i++) { if (cards[i].onclick && cards[i].onclick.toString().indexOf(symbol) >= 0) { btn = cards[i]; break; } }
  } catch (e) {}
  if (btn) { btn.disabled = true; btn.textContent = '更新中…'; }
  if (typeof fetchRegionSplitForStock !== 'function') {
    if (btn) { btn.disabled = false; btn.textContent = '更新'; }
    return;
  }
  fetchRegionSplitForStock(symbol, name || '').then(function (j) {
    if (btn) { btn.disabled = false; btn.textContent = '更新'; }
    // 刷新卡片 + 侧栏（若该股票为当前详情页）
    if (typeof currentStockId !== 'undefined' && currentStockId) {
      if (typeof renderDetail === 'function') renderDetail();
      if (typeof renderSidebar === 'function') renderSidebar();
    }
  }, function () {
    if (btn) { btn.disabled = false; btn.textContent = '更新'; }
  });
}

// 盈利与质量（真实 sixgate）：毛利率/净利率/ROE/负债率/增速/现金流质量 + 衍生提示

function renderProfitQualityCard(s, cur, isHK) {
  const sg = s.sixgate;
  if (!sg) {
    return '<div class="panel-card"><div class="panel-card-title">盈利与质量</div>' +
      '<div class="placeholder-empty">六关财务数据缺失（港股 / 未拉取），盈利质量卡暂不可渲染</div></div>';
  }
  const roeC = fundRoe(s);   // ROE 统一口径（hxDerive 优先 → sg.roe 回退）
  const rows = [
    { label: '毛利率', val: sg.gross_margin, unit: '%', good: sg.gross_margin >= 30, warn: sg.gross_margin >= 15 },
    { label: '净利率', val: sg.net_margin, unit: '%', good: sg.net_margin >= 10, warn: sg.net_margin >= 5 },
    { label: 'ROE', val: roeC, unit: '%', good: roeC >= 12, warn: roeC >= 8 },
    { label: '资产负债率', val: sg.debt_ratio, unit: '%', good: sg.debt_ratio <= 50, warn: sg.debt_ratio <= 65, lowerBetter: true },
    { label: '营收增速', val: sg.revenue_growth, unit: '%', good: sg.revenue_growth >= 10, warn: sg.revenue_growth >= 0 },
    { label: '利润增速', val: sg.profit_growth, unit: '%', good: sg.profit_growth >= 10, warn: sg.profit_growth >= 0 },
    { label: '经营现金流/利润', val: sg.ocf_to_profit, unit: 'x', good: sg.ocf_to_profit >= 1, warn: sg.ocf_to_profit >= 0.8 }
  ];
  function statusOf(r) {
    if (r.lowerBetter) {
      if (r.good) return { t: '优', c: 'good' };
      if (r.warn) return { t: '良', c: 'warn' };
      return { t: '警', c: 'bad' };
    }
    if (r.good) return { t: '优', c: 'good' };
    if (r.warn) return { t: '良', c: 'warn' };
    return { t: '警', c: 'bad' };
  }
  let html = '<div class="pq-grid">';
  rows.forEach(function (r) {
    const st = statusOf(r);
    const valTxt = (r.val == null) ? '—' : (r.unit === 'x' ? r.val.toFixed(2) + 'x' : fmtNum(r.val) + r.unit);
    html += '<div class="pq-cell">' +
      '<div class="pq-label">' + r.label + '</div>' +
      '<div class="pq-val">' + valTxt + '</div>' +
      '<span class="pq-tag pq-' + st.c + '">' + st.t + '</span>' +
    '</div>';
  });
  html += '</div>';

  const notes = [];
  if (sg.ocf_to_profit != null && sg.ocf_to_profit < 1) notes.push('盈利质量预警：经营现金流低于净利润（' + sg.ocf_to_profit.toFixed(2) + 'x），利润含金量偏弱。');
  if (sg.debt_ratio != null && sg.debt_ratio > 70) notes.push('高杠杆：资产负债率 ' + sg.debt_ratio + '%，财务结构偏激进。');
  if (sg.profit_growth != null && sg.profit_growth < 0) notes.push('利润负增长（' + sg.profit_growth + '%），关注降本与需求。');
  if (sg.revenue_growth != null && sg.revenue_growth < 0) notes.push('营收负增长（' + sg.revenue_growth + '%）。');
  if (roeC != null && roeC >= 15) notes.push('ROE 优秀（' + roeC + '%），股东回报能力强。');
  if (sg.gross_margin != null && sg.gross_margin >= 40) notes.push('毛利率突出（' + sg.gross_margin + '%），生意属性好。');

  let noteHtml = '';
  if (notes.length) {
    noteHtml = '<div class="pq-notes">' + notes.map(function (n) { return '<div class="pq-note">· ' + n + '</div>'; }).join('') + '</div>';
  }
  return '<div class="panel-card" id="fundProfitQuality">' +
    '<div class="panel-card-title">盈利与质量（六关真实快照）</div>' +
    html + noteHtml +
    '<div class="note">数据来源：real_data.js · sixgate（数据期 ' + (sg.fetched_period || '—') + '）；' +
      'ROE 走全站统一口径（真实年报 ROE_HISTORY 优先），与「六关 / 深入商业分析 / 内在估值」同源；' +
      '"优/良/警"为相对阈值判断，非投资建议。</div>' +
  '</div>';
}

// 业务板块构成与行业判断：基于 BUSINESS_SEGMENTS 真实营收拆分，
// 给出主业集中度（top 占比 + HHI）判断，并联动 INDUSTRY_DATA 行业标签/阶段。
// 不编造假数字：板块名/占比/毛利率均来自真实财报拆分；by_industry 缺省时回退 by_product。

function renderBizSegments(s) {
  // T04 取数收口：经 L0 hxFacts 拿分部事实，raw 为原始条目引用（by_industry / by_product / report_date
  // 字段与改造前完全一致，图表输入不变）；L0 缺席时回退旧的直接读取。
  var segFacts = fundSegmentsFacts(s.symbol);
  var bs = segFacts ? segFacts.raw
    : ((typeof BUSINESS_SEGMENTS !== 'undefined' && BUSINESS_SEGMENTS[s.symbol]) ? BUSINESS_SEGMENTS[s.symbol] : null);
  if (!bs) {
    return '<div class="cap-sub-label">业务板块构成与行业判断</div>' +
      fundGap(['segments'], '待接入真实财报拆分（如 westockdata 主营构成）');
  }
  var useInd = !!(bs.by_industry && bs.by_industry.length);
  var segs = useInd ? bs.by_industry : (bs.by_product || []);
  if (!segs.length) return '';
  // 仅保留占比 >= 1% 的板块用于判断与展示
  var main = segs.filter(function (x) { return (x.ratio || 0) >= 0.01; })
                 .slice().sort(function (a, b) { return (b.ratio || 0) - (a.ratio || 0); });
  if (!main.length) main = segs.slice().sort(function (a, b) { return (b.ratio || 0) - (a.ratio || 0); });
  var top = main[0];
  var topRatio = top ? (top.ratio || 0) : 0;
  // 集中度判断
  var verdict, vcls;
  if (topRatio >= 0.7) { verdict = '高度集中于主业'; vcls = 'fav'; }
  else if (topRatio >= 0.5) { verdict = '以主业为主、辅以多元业务'; vcls = 'fav'; }
  else { verdict = '业务多元 / 跨行业布局'; vcls = 'unfav'; }
  // HHI（赫芬达尔指数，反映业务集中/分散度）
  var hhi = 0;
  segs.forEach(function (x) { var r = x.ratio || 0; hhi += r * r; });
  // 板块行
  var rows = main.map(function (x) {
    var r = x.ratio || 0;
    var pm = (x.profit_margin != null) ? (Math.round(x.profit_margin * 1000) / 10) + '%' : '—';
    return '<div class="bs-row">' +
      '<span class="bs-name" title="' + (x.name || '') + '">' + (x.name || '—') + '</span>' +
      '<div class="bs-bar"><div class="bs-fill" style="width:' + Math.round(r * 100) + '%"></div></div>' +
      '<span class="bs-ratio">' + (Math.round(r * 1000) / 10) + '%</span>' +
      '<span class="bs-margin">毛利 ' + pm + '</span>' +
      '</div>';
  }).join('');
  var minorCount = segs.length - main.length;
  // 联动 INDUSTRY_DATA 给出行业判断
  var ind = (typeof INDUSTRY_DATA !== 'undefined' && INDUSTRY_DATA[s.symbol]) ? INDUSTRY_DATA[s.symbol] : null;
  var headJudge = '基于 ' + (bs.report_date || '最新') + ' 年报真实营收拆分，公司「主业」为「' + (top ? top.name : '—') + '」';
  var tailJudge = '';
  if (ind) {
    tailJudge = '结合行业标签「' + ind.industry + '」（阶段：' + ind.phase + '），' +
      (topRatio >= 0.5 ? '主业景气度为该股核心变量。' : '需分板块评估各自景气，整体受多行业共同影响。');
  }
  // 来源标注（L0 在取数瞬间贴的 source，如「2025-12-31年报」）；L1 缺席 / 开关关闭时为空串
  var segProv = (segFacts && segFacts._src && typeof hxProvTag === 'function')
    ? ' ' + hxProvTag(segFacts._src, { prefix: '来源：' }) : '';
  return '<div class="cap-sub-label">业务板块构成与行业判断 ' +
      '<span class="src-tag">' + (useInd ? '真实·营收拆分' : '真实·产品拆分') + '</span></div>' +
    '<div class="bs-verdict ' + vcls + '">' + verdict + '（主业占比 ' + (Math.round(topRatio * 1000) / 10) + '% · HHI ' + (Math.round(hhi * 1000) / 10) + '）</div>' +
    '<div class="bs-judge">' + headJudge + '。' + tailJudge + '</div>' +
    '<div class="bs-rows">' + rows + '</div>' +
    (minorCount > 0 ? '<div class="placeholder-empty sm">另有 ' + minorCount + ' 个占比 &lt;1% 的细分板块未列入</div>' : '') +
    '<div class="src-note">数据来源：<b>真实财报营收/产品拆分</b>（年报主营业务构成 · 经 NeoData/WeStock 聚合，原始披露归集于「财报原文」）· 占比与毛利率均来自披露值，不推算。</div>' +
    '<div class="mod-refresh-row"><button class="mod-refresh-btn" onclick="refreshModule(\'segments\', \'' + s.symbol + '\', \'' + opEsc((s && s.name) || '') + '\', this)">🔄 刷新数据</button>' +
    '<span class="mod-refresh-hint">后端 /api/fetch_segments（财报分部重抓）</span></div>';
}

// 行业景气度 + 同业对比（真实数据）：行业归属/阶段/锚点 + 样本内指标分位

function renderIndustryCard(s) {
  const ind = (typeof INDUSTRY_DATA !== 'undefined' && INDUSTRY_DATA[s.symbol]) ? INDUSTRY_DATA[s.symbol] : null;
  const industryName = ind ? ind.industry : (s.industry && s.industry.name ? s.industry.name : '—');
  const phase = ind ? ind.phase : '—';
  const phaseCls = ind && ind.phaseCls ? ind.phaseCls : 'neutral';
  const peers = ind && ind.peers ? ind.peers : [];
  const anchors = ind && ind.anchors ? ind.anchors : [];

  const stats = computeSampleStats();
  // ROE 数值走全站统一口径 fundRoe（hxDerive 优先）；分位样本 stats.roe 仍由各股 sixgate.roe 汇总
  // （panels.js:242），两者口径不完全一致 → 在下方脚注如实说明，不静默降级。
  const roeC = fundRoe(s);
  const metrics = [
    { key: 'pe', label: 'PE(TTM)', val: s.pe_ttm, dist: stats.pe, lowerBetter: true },
    { key: 'roe', label: 'ROE', val: roeC, dist: stats.roe, lowerBetter: false },
    { key: 'rg', label: '营收增速', val: (s.sixgate ? s.sixgate.revenue_growth : null), dist: stats.rg, lowerBetter: false },
    { key: 'dr', label: '负债率', val: (s.sixgate ? s.sixgate.debt_ratio : null), dist: stats.dr, lowerBetter: true }
  ];
  let cmp = '<div class="ind-cmp">';
  metrics.forEach(function (m) {
    if (m.val == null || !m.dist || m.dist.n < 2) {
      cmp += '<div class="ind-cmp-row"><span class="ind-cmp-label">' + m.label + '</span><span class="ind-cmp-val">—</span></div>';
      return;
    }
    const pct = percentileRank(m.dist.sorted, m.val);
    const higher = m.lowerBetter ? pct <= 50 : pct >= 50;
    const rel = m.lowerBetter
      ? (pct <= 25 ? '低于 75% 样本（低估位）' : pct <= 50 ? '低于半数样本' : pct <= 75 ? '高于半数样本' : '高于 75% 样本（高位）')
      : (pct >= 75 ? '高于 75% 样本（领先）' : pct >= 50 ? '高于半数样本' : pct >= 25 ? '低于半数样本' : '低于 75% 样本（落后）');
    const valTxt = m.key === 'pe' ? fmtNum(m.val) : fmtNum(m.val) + '%';
    cmp += '<div class="ind-cmp-row">' +
      '<span class="ind-cmp-label">' + m.label + '</span>' +
      '<span class="ind-cmp-val">' + valTxt + '</span>' +
      '<div class="ind-cmp-bar"><div class="ind-cmp-fill ' + (higher ? 'fav' : 'unfav') + '" style="width:' + Math.round(pct) + '%"></div></div>' +
      '<span class="ind-cmp-rel ' + (higher ? 'fav' : 'unfav') + '">' + rel + '</span>' +
    '</div>';
  });
  cmp += '</div>';

  const peerTags = peers.length
    ? peers.map(function (p) { return '<span class="metric-tag">' + p + '</span>'; }).join(' ')
    : '<div class="placeholder-empty sm">暂无同业标杆标签</div>';

  const anchorHtml = anchors.length
    ? '<div class="cap-sub-label">行业增长锚点（真实·已溯源）</div>' +
      '<div class="ind-anchors">' + anchors.map(function (a) {
        return '<div class="ind-anchor"><span class="ind-anchor-year">' + a.year + '</span>' +
          '<span class="ind-anchor-text">' + a.text + '</span>' +
          '<span class="ind-anchor-src">— ' + a.src + '</span></div>';
      }).join('') + '</div>'
    : '<div class="cap-sub-label">行业增长锚点</div><div class="placeholder-empty sm">行业增长数据待接入真实数据源（如 westockdata 板块行情）</div>';

  return '<div class="panel-card" id="fundIndustryCard">' +
    '<div class="panel-card-title">行业赛道 · 趋势与同业</div>' +
    '<div class="ind-head"><span class="ind-name">' + industryName + '</span>' +
      '<span class="ind-phase phase-' + phaseCls + '">' + phase + '</span></div>' +
    renderBizSegments(s) +
    '<div class="cap-sub-label">同业标杆（真实公司；指标以样本内对比为准）</div>' +
    '<div class="ind-peers">' + peerTags + '</div>' +
    anchorHtml +
    '<div class="cap-sub-label">样本内相对位置（全部自选股真实指标分位，共 ' + allStocks.length + ' 只）</div>' +
    cmp +
    '<div class="note">分位基于 allStocks 真实 pe_ttm / sixgate 计算，反映个股在样本中的相对贵贱/强弱，非全市场分位。' +
      'ROE 数值走全站统一口径（真实年报 ROE_HISTORY 优先），与「六关 / 深入商业分析 / 内在估值」同源；' +
      '其<b>分位样本为各股六关 ROE 口径</b>，与本值口径不完全一致，仅作相对参考。</div>' +
  '</div>';
}

// 计算样本（allStocks）关键指标分布，供同业横向对比

function renderPolicyPlaceholder(s) {
  const pol = s.policy || null;
  const hasTimeline = pol && pol.timeline && pol.timeline.length > 0;
  const ind = (typeof INDUSTRY_DATA !== 'undefined' && INDUSTRY_DATA[s.symbol]) ? INDUSTRY_DATA[s.symbol] : null;
  let body = '<div class="cap-sub-label">政策事件时间线</div>';
  if (hasTimeline) {
    body += pol.timeline.map(function (ev) {
      return '<div class="policy-item"><span class="policy-date">' + (ev.date || '') + '</span><span class="policy-text">' + (ev.text || '') + '</span></div>';
    }).join('');
  } else {
    body += '<div class="placeholder-empty sm">该个股暂无政策事件时间线数据（行业政策环境见「行业赛道」卡）</div>';
  }
  // 政策倾向：仅在确有真实研判时展示，否则诚实标注未单独评估（不暴露内部槽位名）
  let stanceHTML;
  if (pol && pol.stance && pol.stance !== '中性') {
    stanceHTML = '<div class="cap-sub-label">政策倾向</div><span class="stance-tag stance-' + pol.stance + '">' + pol.stance + '</span>';
  } else {
    stanceHTML = '<div class="cap-sub-label">政策倾向</div><span class="stance-tag stance-中性">中性</span>' +
      '<div class="cap-sub-label" style="margin-top:4px">未单独评估个股政策倾向（离线原型未接入个股级政策研判）</div>';
  }
  // 关联行业阶段（真实数据锚点，指向行业赛道卡的增长锚点）
  let indHTML = '';
  if (ind && ind.phase) {
    indHTML = '<div class="cap-sub-label" style="margin-top:8px">关联行业阶段</div>' +
      '<span class="ind-phase ind-phase-' + (ind.phaseCls || 'neutral') + '">' + ind.phase + '</span>' +
      '<div class="cap-sub-label" style="margin-top:4px">政策驱动因素见「行业赛道」卡的增长锚点</div>';
  }
  return '<div class="panel-card" id="fundPolicyCard"><div class="panel-card-title">政策分析</div>' + body + stanceHTML + indHTML + '</div>';
}

// ============================================================================
// 情绪面模块（合并原「情绪面」+「舆论面」：反馈市场各方面对此个股的情绪与热度）
// 数据：s.news / s.heat（个股对象） + window.OPINION_DATA[symbol]（舆论样本） + s.opinion（用户覆盖/标注）
// 颜色语义：看多·利好·乐观 = 红(--up)，看空·利空·悲观 = 绿(--down)（与「涨红跌绿」一致）
// ============================================================================

// 归一化情绪标签 → 利好/利空/中性（兼容 s.news 的 正面/负面 与 OPINION_DATA 的 利好/利空）

// ============= 财报原文（年报 / 中报 / 一季报 / 三季报）源链接 =============
// 数据：data/archive.db 的 filings 表 JOIN documents（来源巨潮 cninfo / 港交所 hkexnews 法定披露），
// 后端 /api/archive/filings?symbol= 按 symbol 返回逐篇 source_url（原文深链）+ pdf_path（本地已下 PDF）。
// 仅展示源链接，绝不编造；data_server 未启动时诚实降级提示。
//
// 2026-08-15 用户反馈：卡片表头/年度行反复注入链接造成堆叠拥挤，且财报原文已统一归集到底部列表，
// 故移除卡片内注入，全部原文入口只保留底部 fundFilingsBox 分组列表。
function ffEsc(s) {
  return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) {
    return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c];
  });
}
// R2：财报原文类型标注映射——中报(interim)必须显式标「中报」，不得笼统归「季报」。
function rtFilingTypeLabel(t) {
  return ({ annual: '年报', interim: '中报', q1: '一季报', q3: '三季报', other: '其他' })[t] || (t || '其他');
}
function ffFilingRowHTML(f) {
  var url = f.source_url || "";
  var date = f.ann_date || "";
  var rawType = f.filing_type || f.period || "财报";
  var type = rtFilingTypeLabel(rawType);
  var title = f.title || (f.symbol + " " + (f.period || "") + " 财报");
  var links = "";
  if (url) {
    links += '<a class="ff-link" href="' + ffEsc(url) + '" target="_blank" rel="noopener">查看原文 ↗</a>';
  }
  if (f.pdf_path && f.pdf_status === 'ok') {
    links += '<a class="ff-link ff-link-local" href="/api/archive/pdf?id=' + encodeURIComponent(f.doc_id) + '" target="_blank" rel="noopener">本地PDF</a>';
  }
  if (!links) links = '<span class="ff-muted">源链接暂不可用</span>';
  var rpy = ffReportYear(f);
  var rpyTag = rpy ? '<span class="ff-rpyear ff-muted">报告期 ' + ffEsc(rpy) + '</span>' : '';
  return '<div class="ff-item">'
    + '<span class="ff-type" data-filing-type="' + ffEsc(rawType) + '">' + ffEsc(type) + '</span>'
    + '<span class="ff-title">' + ffEsc(title) + '</span>'
    + '<span class="ff-date">' + ffEsc(date) + '</span>'
    + rpyTag
    + '<span class="ff-links">' + links + '</span>'
    + '</div>';
}
function ffReportYear(f) {
  // 报告期年（行内标签用）：优先 period 前4位；港股/缺失时从标题年份推断。
  var p = String(f.period || '');
  if (/^\d{8}$/.test(p)) return p.slice(0, 4);
  var m = /(19|20)\d{2}/.exec(String(f.title || ''));
  return m ? m[0] : '';
}
function loadFundFilings(s) {
  var box = document.getElementById('fundFilingsBox');
  if (!box) return;
  // 已拉取过：直接复用，避免切换 stock 时重复请求
  if (box.dataset.loaded === '1') return;
  box.innerHTML = '<span class="ff-msg ff-msg-loading">加载财报原文链接…</span>';
  fetch('/api/archive/filings?symbol=' + encodeURIComponent(s.symbol) + '&limit=200')
    .then(function (r) { return r.json(); })
    .then(function (res) {
      if (!res || !res.ok || !Array.isArray(res.items) || !res.items.length) {
        box.innerHTML = '<div class="ff-msg ff-msg-empty">暂无财报原文归档（启动 data_server.py 抓取后可查看年报 / 季报原文）</div>';
        return;
      }
      box.dataset.loaded = '1';
      box.innerHTML = renderFundFilingsList(res.items);
    })
    .catch(function () {
      box.innerHTML = '<div class="ff-msg ff-msg-err">查看财报原文需启动本地数据服务：<code>python data_server.py 8090</code></div>';
    });
}
function renderFundFilingsList(items) {
  // 按「披露年」(ann_date 年) 分组；年份降序（最新披露年在前）。同一年内按报告期(YYYYMMDD)升序：
  //   0331 一季报 → 0630 中报 → 0930 三季报 → 1231 年报（与用户要求的「一季报、中报、三季报、年报」一致）。
  // 年份提取：优先 ann_date 前 4 位（披露年，恒有值）；缺失时回退 period 前 4 位（A股 8 位 YYYYMMDD）。
  // 报告期年仅作行内标签(见 ffReportYear)，不参与分组，避免 period=NULL 导致全文/摘要分落不同年。
  function ffYearOf(f) {
    // 按「披露/发布年」(ann_date 年) 归组 —— 对齐用户"按发布时间排列"的预期：
    // FY2025 年报 2026-04 披露 → 归入「2026年」。报告期年仅作行内标签(ffReportYear)，
    // 不再用于分组，根治 period=NULL 时「全文归报告期年、摘要归公告年」的错裂。
    var d = String(f.ann_date || '');
    if (/^\d{4}/.test(d)) return d.slice(0, 4);
    var p = String(f.period || '');
    if (/^\d{8}$/.test(p)) return p.slice(0, 4);          // ann_date 缺失时回退报告期年
    return '未知';
  }
  function ffSortKey(f) { // 年内排序键：period 优先，缺失回退 ann_date
    var p = String(f.period || '');
    return /^\d{8}$/.test(p) ? p : String(f.ann_date || '');
  }
  // 年内排序：定期报告按报告期升序（一季报→中报→三季报→年报），非定期(other)排到末尾。
  function ffMonthRank(f) {
    var m = ({ q1: 1, interim: 2, q3: 3, annual: 4 })[f.filing_type || ''] || 9;
    return m;
  }
  var byYear = {};
  items.forEach(function (f) {
    var y = ffYearOf(f);
    (byYear[y] = byYear[y] || []).push(f);
  });
  var years = Object.keys(byYear).sort(function (a, b) {
    if (a === '未知') return 1;
    if (b === '未知') return -1;
    return a < b ? 1 : (a > b ? -1 : 0); // 年份降序
  });
  var body = years.map(function (y) {
    var arr = byYear[y];
    arr.sort(function (a, b) { // 同年内：先按定期顺序(一季→中报→三季→年报)，再按报告期/公告日升序；other 置末
      var ra = ffMonthRank(a), rb = ffMonthRank(b);
      if (ra !== rb) return ra - rb;
      var ka = ffSortKey(a), kb = ffSortKey(b);
      return ka < kb ? -1 : (ka > kb ? 1 : 0);
    });
    var yLabel = (y === '未知') ? '未知年份' : (y + '年');
    var rows = arr.map(ffFilingRowHTML).join('');
    return '<div class="ff-group" data-ff-year="' + ffEsc(y) + '">'
      + '<div class="ff-group-h">' + ffEsc(yLabel) + '</div>'
      + '<div class="ff-list">' + rows + '</div>'
      + '</div>';
  }).join('');
  var note = '<div class="ff-note">分组口径：按「披露/发布年」(ann_date) 归组——FY2025 年报若于 2026 年披露，归入「2026年」；每行「报告期」标签标注该报告对应的会计期间。A 股定期报告口径：一季报（Q1）、中报（Q2）、三季报（Q3）、年报（Q4）。港股口径：年报 + 中期报告（财年常非自然年，按披露年归组）。原文来源：巨潮 CNInfo（A股）/ 港交所 HKEX（港股）法定披露。</div>';
  return '<div class="ff-head">财报原文（年报 / 中报 / 一季报 / 三季报）· 来源巨潮 / 港交所法定披露</div>'
    + body
    + note;
}

registerDetailTab('fund', '基本面', renderFundamentalPanel);
