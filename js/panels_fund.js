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
    '<div class="section-title">基本面</div>' +
    renderAssessmentGauge(fass.score, fass.label, fass.detail, '基本面评估') +
    // ① 公司概况与估值
    '<div class="fund-seg" id="fundOverview">' +
      '<div class="fund-seg-h"><span class="fund-seg-n">①</span>公司概况与估值</div>' +
      renderFundOverviewCard(s) +
      '<div class="panel-card" id="fundForwardPE"><div class="panel-card-title">预期市盈率 · 倒推</div>' + forwardPEHTML + '</div>' +
      dividendHTML +
    '</div>' +
    // ② 近四季营收 / 净利润 / 毛利率（年度 3 年趋势 + 近四季单季）
      '<div class="fund-seg" id="fundTrend">' +
      '<div class="fund-seg-h"><span class="fund-seg-n">②</span>近四季营收 / 净利润 / 毛利率</div>' +
      renderFinancialTrendCard(s, cur, isHK) +
      renderRegionSplitCard(s, cur) +
      renderQuarterlyCard(s) +
      '<div id="freeCashFlowBox" class="section-box" style="margin-bottom:12px"></div>' +
    '</div>' +
    // ③ 关键财务指标（毛利率 / ROE / 负债率 …）
    '<div class="fund-seg" id="fundMetrics">' +
      '<div class="fund-seg-h"><span class="fund-seg-n">③</span>关键财务指标（毛利率 / ROE / 负债率 …）</div>' +
      renderProfitQualityCard(s, cur, isHK) +
      financialsHTML +
    '</div>' +
    // ④ 同业对比与行业赛道（原⑤；「行情与 52 周区间」已迁至技术面 Tab）
    '<div class="fund-seg" id="fundIndustry">' +
      '<div class="fund-seg-h"><span class="fund-seg-n">④</span>同业对比与行业赛道</div>' +
      renderIndustryCard(s) +
      renderPolicyPlaceholder(s) +
      '<div id="industryTrendBox" class="section-box" style="margin-bottom:12px"></div>' +
    '</div>' +
    // ⑤ 投资亮点与风险（原⑥）
    '<div class="fund-seg" id="fundHighRisk">' +
      '<div class="fund-seg-h"><span class="fund-seg-n">⑤</span>投资亮点与风险</div>' +
      renderFundHighlightsRisks(s, six) +
    '</div>' +
    // ⑥ 综合评价（非投资建议，原⑦）
    '<div class="fund-seg" id="fundVerdict">' +
      '<div class="fund-seg-h"><span class="fund-seg-n">⑥</span>综合评价（非投资建议）</div>' +
      renderFundVerdict(s, fass, six) +
    '</div>' +
    // ⑦ 深度研究融合模块（原⑧；原买卖测算中的研究模块，已归位至基本面，去重每模块仅一份）
    '<div class="fund-seg" id="fundDeep">' +
      '<div class="fund-seg-h"><span class="fund-seg-n">⑦</span>深度研究（商业模式 / 财报体检 / 同业 / 一致预期 / 卖方）</div>' +
      '<div id="bizModelBox" class="section-box" style="margin-bottom:12px"></div>' +
      '<div id="earningsCheckBox" class="section-box" style="margin-bottom:12px"></div>' +
      '<div id="peerCompareBox" class="section-box" style="margin-bottom:12px"></div>' +
      '<div id="consensusBox" class="section-box" style="margin-bottom:12px"></div>' +
      '<div id="sellsideBox" class="section-box" style="margin-bottom:12px"></div>' +
    '</div>' +
    // ⑧ 财报&研报点评（用户自填：链接 + 核心观点 + 关联财报 + 自动记录时间）
    '<div class="fund-seg" id="fundReportNotes">' +
      '<div class="fund-seg-h"><span class="fund-seg-n">⑧</span>财报&amp;研报点评</div>' +
      '<div id="reportNotesBox" class="section-box" style="margin-bottom:12px"></div>' +
    '</div>';
  rsRenderSubset(s, FUND_MODULES);
  // 自由现金流图：独立于 rsRenderSubset（不在 FUND_MODULES 内），此处填充 segment ② 容器
  var fcfEl = document.getElementById('freeCashFlowBox');
  if (fcfEl) fcfEl.innerHTML = renderFreeCashFlowCard(s);
  // 段⑧ 财报&研报点评：模块自管内容 + 事件（report_notes.js），填充 #reportNotesBox
  if (typeof renderReportNotes === 'function') renderReportNotes(s);
  initDetailNavSpy('fundNav', FUND_NAV_ITEMS);
  // 上下文笔记：在基本面各卡片标题注入徽标 + 写笔记入口
  noteDecorateDetailTab('fund');
  // 板块说明：在基本面各卡片标题注入「📖 说明」入口（与写笔记并排）
  decorateSectionExplainDetailTab('fund');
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

// T5 全局状态：财报对比卡 数值/同比 切换 + 重渲染用股票映射
var _qtrackMode = 'value';          // 'value' | 'yoy'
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

// 数值/同比 切换并重渲染卡片（仅替换 #fundQuarterlyTrack，避免整面板重绘）
function qtrackToggleMode(sym) {
  _qtrackMode = (_qtrackMode === 'value') ? 'yoy' : 'value';
  var st = _qtrackStockMap[sym];
  var host = document.getElementById('fundQuarterlyTrack');
  if (st && host) host.outerHTML = renderQuarterlyTrackCard(st);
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

// 取某报告期的「单季四项 + 营收/净利单季值」；不可得的项为 null。
// 返回 { revenue, netProfit, opCF, invCF, finCF }
function qtrackSingleOf(idx, period) {
  var out = { revenue: null, netProfit: null, opCF: null, invCF: null, finCF: null };
  var p = (period == null) ? '' : String(period);
  if (p.length !== 8) return out;                       // 非 YYYYMMDD → 不可判口径
  var cur = idx[p];
  if (!cur) return out;
  var mmdd = p.slice(4, 8);

  // Q1：累计值本身即单季值
  if (mmdd === '0331') {
    out.revenue = qtrackNum(cur.revenue_yi);
    out.netProfit = qtrackNetProfitRaw(cur);
    out.opCF = qtrackNum(cur.net_cash_flow_operate_yi);
    out.invCF = qtrackNum(cur.net_cash_flow_invest_yi);
    out.finCF = qtrackNum(cur.net_cash_flow_finance_yi);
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
  return out;
}

// 单季同比：(本期单季 − 去年同季单季) / |去年同季单季| × 100
// 基数缺失 → null；基数为 0 → null（除零）；基数为负 → null
//   （亏损基数下的"增长率"符号会反转、量级失真，属于误导性数字，按诚实红线显式标「—」）
function qtrackYoyPct(curV, prevV) {
  if (curV == null || prevV == null) return null;
  if (prevV <= 0) return null;
  var pct = (curV - prevV) / prevV * 100;
  return isFinite(pct) ? pct : null;
}

// 由累计 YTD 值差分出真实单季值。rows = 该 sym 全量降序数组，targetPeriod 如 '20260630'。
// 返回 { revenue, netProfit, opCF, invCF, finCF, revYoy, npYoy }（任一不可得为 null，永不抛异常）
function qtrackDiffSingle(rows, targetPeriod) {
  var res = {
    revenue: null, netProfit: null, opCF: null, invCF: null, finCF: null,
    revYoy: null, npYoy: null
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

    // 单季同比：去年同季（year-1 + 相同 MMDD）同样走差分
    var year = parseInt(p.slice(0, 4), 10);
    if (!isFinite(year)) return res;
    var prevSingle = qtrackSingleOf(idx, String(year - 1) + p.slice(4, 8));
    res.revYoy = qtrackYoyPct(cur.revenue, prevSingle.revenue);
    res.npYoy = qtrackYoyPct(cur.netProfit, prevSingle.netProfit);
  } catch (e) {
    // 数据异常时退化为全 null（显示「—」），绝不抛错打断卡片渲染
    if (typeof console !== 'undefined' && console.warn) console.warn('qtrackDiffSingle 失败：', e);
  }
  return res;
}

function renderQuarterlyTrackCard(s) {
  if (typeof QUARTERLY_FINANCIALS === 'undefined' || !QUARTERLY_FINANCIALS ||
      !QUARTERLY_FINANCIALS.bySymbol || !Array.isArray(QUARTERLY_FINANCIALS.bySymbol[s.symbol])) {
    return '<div class="panel-card" id="fundQuarterlyTrack">' +
      '<div class="panel-card-title">财报跟踪（单季）</div>' +
      fundGap(['quarters'], '运行 fetch_financials.py 抓取新浪单季利润表') + '</div>';
  }
  var rows = QUARTERLY_FINANCIALS.bySymbol[s.symbol];
  if (!rows.length) {
    return '<div class="panel-card" id="fundQuarterlyTrack">' +
      '<div class="panel-card-title">财报跟踪（单季）</div>' +
      fundGap(['quarters'], '该股票暂无新浪单季利润表数据') + '</div>';
  }
  _qtrackStockMap[s.symbol] = s;

  function fmtPct(v) {
    if (v == null || isNaN(v)) return '—';
    return (v >= 0 ? '+' : '') + v.toFixed(1) + '%';
  }

  var mode = _qtrackMode;
  // 取最近最多 8 个报告期（降序），net_profit_yi 缺失时回退 profit_yi
  var periods = rows.slice(0, 8);
  var anyUnconfirmed = periods.some(function (r) { return r.unconfirmed; });
  var link = buildDisclosureLink(s.symbol);

  function colCell(value, yoy) {
    if (mode === 'yoy') return fmtPct(yoy);
    var main = (value != null) ? fmtNum(value) : '—';
    var sub = (yoy != null) ? ' <small class="' + yoyCls(yoy) + '">' + fmtPct(yoy) + '</small>' : '';
    return main + sub;
  }

  // 表头：报告期 + 每列一个官方下载链接（CNInfo/HKEX）+ 本地 .md 摘要下载按钮
  // #5 重构：div 布局改为真实 <table>（table-layout:fixed + colgroup），数值列右对齐、
  // 列宽固定、表头与数据列严格对齐，消除行间距/表头偏移错位。
  // 注意：symbol 形如 002594.SZ、period 形如 2026Q1，均不含单引号，可直接嵌入 onclick 属性。
  var colgroup = '<colgroup><col class="qtrack-col-label2" />' +
    periods.map(function () { return '<col class="qtrack-col-period2" />'; }).join('') + '</colgroup>';
  var head = '<table class="qtrack-table2">' + colgroup +
    '<thead><tr class="qtrack-head2">' +
    '<th class="qtrack-rowlabel2">指标 \\ 报告期</th>' +
    periods.map(function (r) {
      var mdBtn = '<button class="qtrack-dl qtrack-dl-md" type="button" title="下载该期摘要(.md)" ' +
        'onclick="qtrackDownloadMD(\'' + s.symbol + '\',\'' + (r.period || '') + '\')">⬇</button>';
      var dl = link.url
        ? ' <a class="qtrack-dl" href="' + link.url + '" target="_blank" rel="noopener" title="下载该期财报（' + rtEsc(link.label) + '）">⤓</a>'
        : '';
      return '<th class="qtrack-col2">' + rtEsc(r.label || r.period || '—') + mdBtn + dl + '</th>';
    }).join('') + '</tr></thead><tbody>';

  function metricRow(label, vals, yoys) {
    return '<tr class="qtrack-row2">' +
      '<td class="qtrack-rowlabel2">' + label + '</td>' +
      periods.map(function (r, i) {
        var v = vals[i];
        var y = (yoys ? yoys[i] : null);
        var cls = (y != null) ? (' ' + yoyCls(y)) : '';
        return '<td class="qtrack-col2' + cls + '">' + colCell(v, y) + '</td>';
      }).join('') + '</tr>';
  }

  // ★ 口径修正：源数据的营收/净利/现金流均为累计 YTD 值，本卡标题为「单季」→ 统一经
  // qtrackDiffSingle 差分为真实单季值（同比亦为单季同比，替代数据自带的 YTD 同比 yoy_revenue/yoy_profit）。
  // 索引用 **全量 rows**（而非展示的 8 期），保证去年同季能跨年回溯到。不可得的项为 null → 显示「—」。
  var singles = periods.map(function (r) { return qtrackDiffSingle(rows, r.period); });

  var revVals = singles.map(function (q) { return q.revenue; });
  var revYoy = singles.map(function (q) { return q.revYoy; });
  var npVals = singles.map(function (q) { return q.netProfit; });
  var npYoy = singles.map(function (q) { return q.npYoy; });
  var opVals = singles.map(function (q) { return q.opCF; });
  var invVals = singles.map(function (q) { return q.invCF; });
  var finVals = singles.map(function (q) { return q.finCF; });
  // 资产负债率是时点快照（存量指标），不可差分 → 保持原值
  var alrVals = periods.map(function (r) { return r.asset_liab_ratio != null ? r.asset_liab_ratio : null; });

  var body = '';
  body += metricRow('营收(亿)', revVals, revYoy);
  body += metricRow('净利润(亿)', npVals, npYoy);
  body += metricRow('经营现金流(亿)', opVals, null);
  body += metricRow('投资现金流(亿)', invVals, null);
  body += metricRow('筹资现金流(亿)', finVals, null);
  body += metricRow('资产负债率(%)', alrVals, null);

  var linkHTML = link.url
    ? '<a class="qtrack-link" href="' + link.url + '" target="_blank" rel="noopener">📄 ' + link.label + '</a>'
    : '';
  var unconfirmedHTML = anyUnconfirmed
    ? '<div class="cap-sub-label qtrack-warn">⚠️ 港股单季口径待确认（按财年报告期填充，非严格单季）</div>'
    : '';
  var narrHTML = _qtrackNarr(s.symbol);

  return '<div class="panel-card" id="fundQuarterlyTrack">' +
    '<div class="panel-card-title">财报跟踪（单季）<span class="src-tag">新浪单季利润表</span>' +
      '<button class="qtrack-toggle" onclick="qtrackToggleMode(\'' + rtEsc(s.symbol) + '\')">' +
      (mode === 'yoy' ? '数值' : '同比') + '</button></div>' +
    '<div class="qtrack-scroll">' + head + body + '</tbody></table></div>' +
    (narrHTML ? narrHTML : '') +
    '<div class="qtrack-foot">' + linkHTML + '</div>' +
    unconfirmedHTML +
    '<div class="src-note">数据来源：<b>新浪单季利润表 + 官方披露（CNInfo/HKEX）</b> · 同比=同季上一年；' +
    '单季营收/净利/现金流 = 累计值差分得出（Q2=H1−Q1、Q3=前三季−H1、Q4=全年−前三季），' +
    '资产负债率为时点快照、不差分（原始值）；差分所需的同年前一期或去年同季缺失时显示「—」，不以累计值冒充单季。' +
    '现金流/负债率缺失时显示「—」（港股源未稳定提供）。' + fundQuarterProvTag(s.symbol, '最新一期：') + '</div>' +
    '</div>';
}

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
  md += '> 数据来源：新浪单季利润表（本地快照，非实时）\n';
  md += '> 口径：营收/净利/现金流为**单季值**，由累计值差分得出（Q2=H1−Q1、Q3=前三季−H1、Q4=全年−前三季）；\n';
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
    return '<div class="panel-card" id="fundQuarterly">' +
      '<div class="panel-card-title">近四季营收 / 净利润 / 毛利率</div>' +
      '<div class="placeholder-empty">近四季单季财报（交易所季报）· 待接入</div>' +
      '<div class="note">当前样本未接入季报真实数据，接入后自动渲染「营收柱 + 净利线 + 毛利率折线」组合图，绝不编造占位数字。</div></div>';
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

// 段②b 自由现金流（FCF）曲线图：按年报展示近几年自由现金流（亿元）。
// 口径：FCF = 经营活动现金流量净额 − 资本开支(capex)。数据源 QUARTERLY_FINANCIALS（新浪单季，
// 取年报期 period 末 4 位 == '1231'）。数据缺失时诚实降级，绝不编造。
function renderFreeCashFlowCard(s) {
  const qf = (typeof QUARTERLY_FINANCIALS !== 'undefined' && QUARTERLY_FINANCIALS &&
              QUARTERLY_FINANCIALS.bySymbol && Array.isArray(QUARTERLY_FINANCIALS.bySymbol[s.symbol]))
    ? QUARTERLY_FINANCIALS.bySymbol[s.symbol] : null;

  // 取年报期（period 末 4 位），按年升序，取 free_cash_flow_yi 非 None 的最近若干年
  const annual = (qf || [])
    .filter(function (r) { return r.period && String(r.period).slice(-4) === '1231' && r.free_cash_flow_yi != null; })
    .map(function (r) { return { year: String(r.period).slice(0, 4), val: Number(r.free_cash_flow_yi) }; })
    .sort(function (a, b) { return a.year < b.year ? -1 : (a.year > b.year ? 1 : 0); });
  const MAX_YEARS = 8;
  const data = annual.slice(Math.max(0, annual.length - MAX_YEARS));

  const head = '<div class="panel-card-title">自由现金流 FCF（年报 · 亿元）</div>';
  if (!data.length) {
    // 无现金流量数据：季报源缺失（qf 空）或季报在但无 capex / 经营净额（free_cash_flow_yi 全 null）。
    // 两种情形对本卡等价——「自由现金流」指标无数据可用 → 按规范降级为字面量「不适用（无现金流量数据）」，
    // 既不编造占位数字，也不静默消失（与 hxRenderGap 同款 .placeholder-empty 样式，仅文案为规范要求的 N/A 文案）。
    return '<div class="panel-card" id="fundFCF">' + head +
      '<div class="placeholder-empty">不适用（无现金流量数据）</div>' +
      '<div class="note">自由现金流 FCF = 经营活动现金流量净额 − 资本开支(capex)；该股票未接入现金流量表（capex / 经营净额缺失或季报源缺失），本卡不适用，绝不编造占位数字。接数后自动绘制年度 FCF 柱状图。</div></div>';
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

  let bars = '';
  let xlabels = '';
  let yhits = '';
  data.forEach(function (d, i) {
    const cx = x0 + gap * (i + 0.5);
    const yv = yOf(d.val);
    const top = Math.min(zeroY, yv);
    const h = Math.abs(yv - zeroY);
    const cls = d.val >= 0 ? 'var(--up)' : 'var(--down)';
    bars += '<rect x="' + (cx - bw / 2).toFixed(1) + '" y="' + top.toFixed(1) + '" width="' + bw.toFixed(1) +
      '" height="' + Math.max(1, h).toFixed(1) + '" rx="2" fill="' + cls +
      '" data-tip="' + tipAttr(d.year + ' FCF ' + (d.val >= 0 ? '+' : '') + fmtNum(d.val) + ' 亿') + '"/>';
    // 数值标注：正值标在柱顶上方，负值标在柱底下方
    const ly = d.val >= 0 ? (yv - 5) : (yv + 13);
    bars += '<text x="' + cx.toFixed(1) + '" y="' + ly.toFixed(1) + '" class="fq-yl" text-anchor="middle">' +
      (d.val >= 0 ? '+' : '') + fmtNum(d.val) + '</text>';
    xlabels += '<text x="' + cx.toFixed(1) + '" y="' + (y1 + 14) + '" class="fq-xl">' + d.year + '</text>';
  });

  // 纵轴端点标注（最大/最小年份值）
  const ymaxTxt = '<text x="' + (x0 - 6) + '" y="' + (y0 + 4) + '" class="fq-yl" text-anchor="end">' + fmtNum(maxV) + '</text>';
  const yminTxt = '<text x="' + (x0 - 6) + '" y="' + (y1 + 4) + '" class="fq-yl" text-anchor="end">' + fmtNum(minV) + '</text>';

  const svg = '<svg viewBox="0 0 ' + W + ' ' + H + '" class="fq-svg" preserveAspectRatio="xMidYMid meet">' +
    '<line x1="' + x0 + '" y1="' + y0 + '" x2="' + x0 + '" y2="' + y1 + '" class="fq-axis"/>' +
    '<line x1="' + x0 + '" y1="' + y1 + '" x2="' + x1 + '" y2="' + y1 + '" class="fq-axis"/>' +
    '<line x1="' + x0 + '" y1="' + zeroY.toFixed(1) + '" x2="' + x1 + '" y2="' + zeroY.toFixed(1) + '" class="fq-axis"/>' +
    ymaxTxt + yminTxt +
    bars + xlabels + yhits +
    '</svg>';

  const legend = '<div class="fq-legend"><span class="fq-lg fq-lg-rev">自由现金流(柱·亿元)</span>' +
    '<span class="fq-lg" style="color:var(--up)">正=净流入</span>' +
    '<span class="fq-lg" style="color:var(--down)">负=净流出</span></div>';

  return '<div class="panel-card" id="fundFCF">' + head + svg + legend +
    '<div class="note">自由现金流 FCF = 经营活动现金流量净额 − 资本开支(capex)，单位：亿元；取年报期（12-31）按年升序展示近几年。数据来源：新浪单季现金流量表（真实披露）。正值为净流入、负值为净流出。' +
    fundQuarterProvTag(s.symbol, '最新一期：') + '</div></div>';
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
  return '<div class="panel-card" id="fundVerdict"><div class="panel-card-title">综合评价</div>' +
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

// 财务趋势图（真实 annual_financials）：营收/净利润 3 年柱状 + 同比增速

function renderFinancialTrendCard(s, cur, isHK) {
  const af = s.annual_financials;
  if (!af || !Object.keys(af).length) {
    return '<div class="panel-card"><div class="panel-card-title">财务趋势（营收 / 净利润）</div>' +
      '<div class="placeholder-empty">年度财务数据缺失，趋势图暂不可渲染</div></div>';
  }
  const years = Object.keys(af).sort();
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
  return '<div class="panel-card" id="fundTrend">' +
    '<div class="panel-card-title">财务趋势（营收 / 净利润）</div>' +
    legend + bars + tbl +
    '<div class="note">柱高按各自年度最大值归一化（营收/净利润量级差异大，不可直接跨色比较）；绝对额与同比增速见下表。数据来源：real_data.js · annual_financials（单位：亿元）</div>' +
  '</div>';
}

// 同比增速着色：涨（红）/ 跌（绿），与全局红涨绿跌一致

function yoyCls(v) {
  if (v == null) return '';
  return v >= 0 ? 'up' : 'down';
}

// 近5年营收 / 利润 · 国内 vs 海外占比（演示 / 示意拆分，详见 region_split_demo.js）
// 以堆叠条展示占比结构 + 精确占比表；Hover 显示绝对额（基于真实年度总额按比例拆分）。

function renderRegionSplitCard(s, cur) {
  if (typeof RegionSplit === 'undefined' || !RegionSplit) {
    return '<div class="panel-card"><div class="panel-card-title">近5年营收/利润 · 国内 vs 海外占比</div>' +
      '<div class="placeholder-empty">区域拆分模块未加载</div></div>';
  }
  var data = RegionSplit.getRegionSplit(s, 5);
  if (!data || !data.rows.length) {
    return '<div class="panel-card"><div class="panel-card-title">近5年营收/利润 · 国内 vs 海外占比</div>' +
      '<div class="placeholder-empty">年度财务数据缺失，区域拆分暂不可渲染</div></div>';
  }
  var rows = data.rows; // 近5年，升序（最早→最新）

  // 堆叠条：某类（营收/利润）一排 5 个年份，每列 100% 高，国内(底)/海外(顶)
  function stackBars(kind) {
    var html = '<div class="rs-rows">';
    rows.forEach(function (r) {
      var dom = kind === 'rev' ? r.revDPct : r.profDPct;
      var forP = kind === 'rev' ? r.revOPct : r.profOPct;
      var domAbs = kind === 'rev' ? r.revD : r.profD;
      var forAbs = kind === 'rev' ? r.revO : r.profO;
      html += '<div class="rs-col">' +
        '<div class="rs-stack">' +
          '<div class="rs-seg rs-for" style="height:' + forP.toFixed(1) + '%" data-tip="' + tipAttr(r.year + ' 海外 ' + forP.toFixed(1) + '%（' + fmtNum(forAbs) + ' 亿）') + '">' +
            (forP >= 12 ? '<span>' + forP.toFixed(0) + '%</span>' : '') + '</div>' +
          '<div class="rs-seg rs-dom" style="height:' + dom.toFixed(1) + '%" data-tip="' + tipAttr(r.year + ' 国内 ' + dom.toFixed(1) + '%（' + fmtNum(domAbs) + ' 亿）') + '">' +
            (dom >= 12 ? '<span>' + dom.toFixed(0) + '%</span>' : '') + '</div>' +
        '</div>' +
        '<div class="rs-yr">' + r.year + '</div>' +
      '</div>';
    });
    return html + '</div>';
  }

  // 精确占比表：年份 | 营收国内% | 营收海外% | 利润国内% | 利润海外%
  var tbl = '<div class="rs-table"><div class="rs-th"><span>年份</span>' +
    '<span>营收国内</span><span>营收海外</span><span>利润国内</span><span>利润海外</span></div>';
  rows.forEach(function (r) {
    tbl += '<div class="rs-tr">' +
      '<span class="rs-td-yr">' + r.year + '</span>' +
      '<span class="rs-dom-t">' + r.revDPct.toFixed(1) + '%</span>' +
      '<span class="rs-for-t">' + r.revOPct.toFixed(1) + '%</span>' +
      '<span class="rs-dom-t">' + r.profDPct.toFixed(1) + '%</span>' +
      '<span class="rs-for-t">' + r.profOPct.toFixed(1) + '%</span>' +
    '</div>';
  });
  tbl += '</div>';

  var legend = '<div class="rs-legend"><span class="rs-lg rs-lg-dom">国内</span>' +
    '<span class="rs-lg rs-lg-for">海外</span>' +
    '<span class="rs-sub">单位：占比 %（基于真实年度营收 / 利润总额按比例示意拆分）</span></div>';

  var note = '<div class="note">近 5 年（' + rows[0].year + '–' + rows[rows.length - 1].year +
    '）营收与利润的「国内 / 海外」结构。当前为<b>示意性拆分</b>：以各公司公开年报大致海外敞口为基准比例，' +
    '对 real_data.js 真实年度营收 / 利润按年拆分；真实分部口径（地区收入明细）以公司年报披露为准。' +
    (data.isDefault ? '本股未单独配置海外敞口参数，按默认 15% 估算。' : '') + '</div>';

  return '<div class="panel-card" id="fundRegion">' +
    '<div class="panel-card-title">近5年营收/利润 · 国内 vs 海外占比</div>' +
    '<span class="src-tag src-tag-demo">演示·示意拆分</span>' +
    '<div class="rs-block"><div class="rs-block-h">营收结构（国内 / 海外）</div>' + stackBars('rev') + '</div>' +
    '<div class="rs-block"><div class="rs-block-h">利润结构（国内 / 海外）</div>' + stackBars('prof') + '</div>' +
    legend + tbl + note +
    '</div>';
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
    (minorCount > 0 ? '<div class="placeholder-empty sm">另有 ' + minorCount + ' 个占比 &lt;1% 的细分板块未列入</div>' : '');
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
// ============================================================================
// 情绪面模块（合并原「情绪面」+「舆论面」：反馈市场各方面对此个股的情绪与热度）
// 数据：s.news / s.heat（个股对象） + window.OPINION_DATA[symbol]（舆论样本） + s.opinion（用户覆盖/标注）
// 颜色语义：看多·利好·乐观 = 红(--up)，看空·利空·悲观 = 绿(--down)（与「涨红跌绿」一致）
// ============================================================================

// 归一化情绪标签 → 利好/利空/中性（兼容 s.news 的 正面/负面 与 OPINION_DATA 的 利好/利空）

registerDetailTab('fund', '基本面', renderFundamentalPanel);
