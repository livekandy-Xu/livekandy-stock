// ============= SECTION EXPLAIN (全站板块说明) =============
// 与 notes.js 解耦：本文件集中注册各功能板块的「逻辑 / 目的 / 参考价值」，
// 并提供与「写笔记」同风格的卡片标题入口（📖 说明）与说明浮层。
// 复用 .note-card-drawer 的视觉语言与 CSS 变量（见 app-theme.css 的 .section-explain-*）。
//
// 挂载点（镜像 notes 的 noteDecorateXxx，在各板块渲染末尾追加调用）：
//   decorateSectionExplainDetailStatic()  —— 详情页静态盒子（估值/买卖测算/六关/四大师/SOTP）
//   decorateSectionExplainDetailTab(tab)  —— 详情页 Tab（tech / fund / sent）
//   decorateSectionExplainMacro(category) —— 宏观视图（中国类别 / 观察指标）
//   decorateSectionExplainCelebrity() / decorateSectionExplainUSPolicy() / decorateSectionExplainOverview()
//                                      —— 全局视图顶部 rail（与 injectNoteModuleRail 同位置）

// ---------- 板块注册表：sectionKey → { title, logic, purpose, value } ----------
// sectionKey 对齐 notes 的 NOTE_MODULES（不含 global）。
const SECTION_EXPLAIN = {
  valuation: {
    title: '内在估值',
    logic: '汇总「大师视角」（格雷厄姆 / 林奇PEG / DDM / DCF / 巴菲特OE / PB-ROE / 市销率PSR / 折现率估值 8 类模型）与「基于当前财报估值」「PEG与历史估值」「四大师(AI伯克希尔)内在价值」「SOTP分部估值」「估值区间色带」「数据可信度」等多个子模块。数据来自当前个股的 EPS(TTM)、每股分红、现价、PE/PB、年度财报(annual_financials)、历史分红与总股本；增长率优先取财报利润/营收CAGR，回退到 ROE 留存率或分红增长率，最终缺省 8%。综合估值取各有效模型(IV>0)的中位数。',
    purpose: '回答"这笔生意值多少钱、相对现价贵不贵"——把多套估值框架放在同一页交叉验证，降低单一模型偏差，为买卖点提供参考锚。',
    value: '仅供参考，不代表买卖建议；各模型对增长(g)与折现率假设高度敏感，周期/早期/亏损股误差大；港股六关财务缺失时综合判断仅基于价格指标；所有方法为程序化启发式，非个性化研究。'
  },
  buysell: {
    title: '买卖测算与套利提示',
    logic: '由「买卖价设置」卡（buy_price / sell_price，可手动或系统建议）、偏离度卡（现价相对目标买/卖价的偏离%）、评价卡（到达概率 + 凯利仓位）与历史触及率卡组成；套利空间 getArbSpacePct(s) = 卖价相对买价的空间%，并含港股/A股同权比价的跨市场套利提示。',
    purpose: '把估值结论落成可执行的买/卖价位与仓位参考，并量化"从现价到目标价的空间"与"触及概率"，帮助制定纪律化交易计划。',
    value: '买/卖价多为系统建议或手动填写，并非保证；到达概率/凯利为简化模型，忽略流动性、滑点与市场冲击；套利提示依赖同权比价口径，跨市场(港股)折算误差需自行校验。'
  },
  tech: {
    title: '技术面',
    logic: '技术方向卡(computeSignalBundle)：MA / RSI / MACD / KDJ / BOLL / BIAS / ADX 多指标合成技术面评分；资金流向卡(renderCapitalCard)：主力/散户资金代理(deriveFlowProxy)；动量因子卡(computeMomentum)：波动率/振幅/动量/量比合成活性分；价格对比图；股东结构卡；行业增长卡(renderIndustryGrowthCard)与 CPI 卡(renderCPICard)；数据来自 price_history（东财历史日K）。',
    purpose: '从量价与资金面回答"当前趋势与情绪如何、筹码在谁手里"，作为估值结论的右侧确认信号。',
    value: '纯技术信号为滞后指标，对突发消息与基本面突变不敏感；资金流为基于量价的代理估算(非真实逐笔席位)，仅供方向参考；指标口径为程序化合成，不构成交易依据。'
  },
  holders: {
    title: '股东结构',
    logic: 'renderHolderStructCard：近 5 年季度股东户数(交易所定期报告，真实接入经 akshare)、机构持仓比例(%)、股价季均价组合双轴图；fetchHoldersLive 异步尝试回填沪深港通(北向)持仓。港股「股东户数」交易所不规则披露(演示态为空)，「港股通南向」为内地资金经港股通持有该港股的股数与占港股流通股比例。',
    purpose: '看筹码集中度变化(户数降=趋集中)与机构/北向动向，辅助判断资金面强弱与潜在边际催化。',
    value: '股东户数真实但披露频率低(季度)、滞后明显；机构持仓比例与北向数据部分为示意/待接入，港股口径与 A 股不同；不应单独作为买卖依据，需结合价格与基本面。'
  },
  fundamental: {
    title: '基本面',
    logic: '公司概况与估值 → 近四季营收/净利/毛利率趋势 → 关键财务指标(毛利率 / ROE / 负债率) → 行情 → 同业对比与行业赛道 → 投资亮点与风险 → 综合评价 → 深度研究(商业模式/财报体检/同业/一致预期/卖方)。数据来自 annual_financials、财报质量 calcSixGate、行业/同业/一致预期样本库。',
    purpose: '从生意本身质量(盈利、现金流、负债、护城河)与同业定位回答"这是不是一门好生意、贵不贵"，是估值的地基。',
    value: '财报为历史数据，滞后于当下经营；一致预期/卖方评级多为样本或待接入，非实时；港股常缺六关财务，相关卡不可渲染；结论为信息汇总，非投资建议。'
  },
  consensus: {
    title: '盈利一致预期',
    logic: 'r2Consensus 渲染的「实际 + 前瞻」对照表：实际列（年份带 A 后缀）全部取自该股 annual_financials 的真实年报营收与归母净利，EPS = 净利 ÷ 总股本（总股本缺失时用 总市值 ÷ 现价 反推），净利YoY = (本年净利 − 上年净利) ÷ 上年净利；年份多于 8 年时只展示最近 8 年，避免列被挤压重叠。前瞻列（年份带 E 后缀）应为卖方分析师一致预期：目前已接入并展示真实研报汇总的一致目标价与预期空间（见「一致预期」卡），但逐年营收 / 净利 / EPS 的预测值暂无可用数据源，故前瞻列仍统一标注「待接入」。',
    purpose: '把"公司过去真实赚了多少"与"市场预期未来能赚多少"放在同一张表上对照，看盈利趋势的斜率与市场预期是否匹配，为预期市盈率、估值模型中的增长假设 g 提供依据。',
    value: '实际列为年报历史数据，滞后于当下经营；前瞻列当前为占位「待接入」，绝不编造任何预测数字，接入真实一致预期后自动点亮；EPS 用期末总股本近似，未做加权平均股本与摊薄调整；一致预期本身存在分析师乐观偏差与覆盖度差异，仅供参考，不构成投资建议。'
  },
  sixgate: {
    title: '六关质量 Checklist',
    logic: 'calcSixGate：基于四大师(巴菲特/芒格/段永平/李录)框架的 6 道关卡——能力圈 / 好生意(ROE、毛利率、净利率、经营现金流/净利润、资本开支/营收、资产负债率) / 护城河 / 管理层 / 安全边际 / 价格；用 s.sixgate 真实字段(roe、gross_margin、net_margin、ocf_to_profit、capex_to_revenue、debt_ratio 等)逐关打分(pass/warn/fail)与星级。',
    purpose: '用一套可勾选的质量清单把"好生意+好价格"结构化，避免拍脑袋，辅助估值前的质量初筛。',
    value: '完全依赖六关财务字段，字段缺失(尤其港股)时整关标 na/降级；能力圈/管理层/叙事为定性待补(LLM)，当前为代理判断；星级为启发式，非精确打分。'
  },
  sotp: {
    title: 'SOTP 分部估值',
    logic: 'updateSOTP：按业务分部(BUSINESS_SEGMENTS.by_product)拆分，对每个分部给定 PE/增速假设重估分部价值再加总，得到分部加总估值；支持手动增删自定义分部(localStorage: stockinsight_sotp_custom_<symbol>)，与自动分部合并展示。',
    purpose: '对多元业务公司(如"传统业务+新兴业务")用分部估值避免整体 PE 掩盖结构性低估/高估，比单一 PE 更贴近业务 reality。',
    value: '分部 PE/增速为假设，主观性强；依赖 BUSINESS_SEGMENTS 真实分部数据，缺失时仅靠自定义分部；港股分部披露口径不同；结果是情景估计，需与综合估值交叉验证。'
  },
  sentiment: {
    title: '情绪面',
    logic: 'computeSentScore：综合新闻情感、研报评级、舆论事件、概念热度、关联名人言论、管理层公开言论等多维打分到情绪综合分；热度(换手率%/成交量/人气榜)取自东财真实数据，异常放量日运行时计算；新闻/研报/事件/名人来自 OPINION_DATA 样本(离线)，社媒(小红书/抖音/百度)多数待接入或快照。',
    purpose: '聚合市场情绪与舆论温度(乐观/中性/悲观)，为估值与买点提供"市场情绪是否配合"的辅助信号。',
    value: '新闻/研报/名人多为样本数据(非实时)，社媒真实接口受限/反爬，仅供方向参考；情绪分滞后且易被短期噪音放大；可手动录入个人研判纳入综合分——属主观，不构成建议。'
  },
  policy: {
    title: '中国政策双轨',
    logic: '由 getNationalPolicyData() 静态样本驱动：政策事件时间轴、五年规划对比(十二五→十三五→十四五 逐字对比)、中央经济工作会议基调、货币政策(利率/汇率)、两会落实、政策引导方向·投资主题映射、重大会议政策预告(未来12个月)；与「宏观经济」板块的政策卡同源复用。',
    purpose: '把国家层面政策脉络(规划/会议/货币)与 A股/港股投资主题映射串起来，帮助理解"政策在鼓励什么、压制什么"。',
    value: '内容多为静态样本(非实时新闻流)，预告为基于历史规律的大致预判、非官方日程；以官方公告为准；政策到股价的传导有滞后与行业差异，仅供预期管理。'
  },
  us_policy: {
    title: '美国政策',
    logic: 'getUSPolicyData()：美国政策事件时间轴(大选/中期选举/国情咨文/FOMC/预算&债务上限)、两党经济主张对比、美联储政策定调与立场温度计、国会立法落实、政策引导方向·投资主题映射(A股/港股/全球)、重大会议预告、美国货币政策(联邦基金利率/10Y美债/美元指数 DXY)。',
    purpose: '看美国制度与货币政策(尤其 FOMC 与利率/美元)对全球流动性与 A股/港股的影响路径，补全"外部变量"。',
    value: '静态样本 + 基于历史规律的预判，非实时；FOMC 每年 8 次等节奏为公开常识，但具体时点以官方为准；美债/美元/汇率传导复杂，仅供宏观对冲参考，不构成交易建议。'
  },
  macro: {
    title: '宏观经济（中国类别总览）',
    logic: '中国宏观指标(rendersIndicatorSection, d.chinaIndicators)——GDP / CPI / PPI / 社融 / M2 等，点「刷新数据」经后端 /api/fetch_macro(akshare) 拉实时覆盖，失败/离线则回退示例样本；并复用国家政策 7 张卡(时间轴/五年规划/中央经济工作会议/货币/两会/方向/预告)。',
    purpose: '把中国关键宏观指标与政策脉络放在一页，判断经济周期位置与政策风向，作为大类资产配置与个股估值的"天时"背景。',
    value: '实时指标需启动 data_server.py 后端(akshare 偶发限流会回退样本)，无后端时全程示例数据；指标口径与发布频率以官方为准；宏观到个股传导间接，宜作背景而非买卖信号。'
  },
  macro_growth: {
    title: '宏观增长（增长主题卡）',
    logic: '技术面 Tab 内的「行业增长卡」(renderIndustryGrowthCard)与「CPI 卡」(renderCPICard)：行业增长主题(如增速/景气)与通胀(CPI)指标卡，数据来自宏观样本/真实序列。',
    purpose: '从增长与通胀两条主线看宏观景气与价格环境，辅助判断行业β与估值分母(折现率)的变化。',
    value: '卡片数据多为宏观样本或局部真实序列，口径与更新频率不一；增长/通胀主题卡为概览性指标，需结合「宏观经济」板块的完整指标使用。'
  },
  observe: {
    title: '观察指标（创新红利比）',
    logic: 'renderObserve：观察指标 Tab 含 3 张卡——巴菲特指数·A股(总市值/GDP，含实时点)、巴菲特指数·美股(Wilshire 5000/GDP)、创新红利比(创业板指/中证红利)。创新红利比 = 创业板指/中证红利的相对比值，附 0.3/0.7 阈值带与日/周/月走势(akshare 口径)。',
    purpose: '用跨市场估值温度计(巴菲特指数)与风格比价(创新红利比)回答"整体市场/成长-红利风格贵不贵"，作为仓位与风格的择时背景。',
    value: '巴菲特指数(总市值/GDP)为粗略估值锚，忽略质量与利率结构；创新红利比仅表征创业板vs红利相对估值，不预测绝对涨跌；数据经 akshare 口径，样本/实时混合，仅供风格参考。'
  },
  buffett: {
    title: '巴菲特指数',
    logic: '观察指标 Tab 内的「巴菲特指数」卡：A股用 总市值/GDP(2011–2025 + 当前实时点)，美股用 Wilshire 5000/GDP 年度序列；renderBuffettIndicatorCard 渲染区域带 + 当前值与历史分位。',
    purpose: '以"总市值/GDP"这个巴菲特最看重的宏观估值温度计，衡量整体市场是否过热/低估，辅助大周期仓位决策。',
    value: '该比率忽略利率、盈利质量与海外收入结构，仅为粗略锚；不同统计口径下数值差异大；实时点依赖后端 akshare，离线为样本；不作择时唯一依据。'
  },
  marketMargin: {
    title: 'A股融资融券余额',
    logic: '观察指标 Tab 内的「A股融资融券余额」卡：renderMarketMarginCard 渲染全A两融余额 / A股流通市值的占比折线（market_margin_data.js，akshare 市场级序列）。分子 = 全A融资余额 + 融券余额（stock_margin_account_info，单位亿元）；分母 = 沪市流通市值（stock_sse_deal_daily，亿元） + 深市流通市值（stock_szse_summary，元÷1e8 换算亿元），按近36个月月末交易日采样。占比 = 两融余额 ÷ 流通市值 × 100(%)。',
    purpose: '用杠杆资金（融资融券）相对流通市值的水位衡量全市场情绪热度与潜在抛压：水位越低越安全，越高越临近杠杆踩踏/监管干预风险，作为仓位与风险预警的宏观温度计。',
    value: '口径 = (融资余额 + 融券余额) ÷ (沪流通市值 + 深流通市值)，未含北交所（量级可忽略）；3%以下安全、6%警戒线、10%死亡红线为经验阈值，非监管硬约束；数据经 akshare 月末采样，存在发布延迟，不构成投资建议。'
  },
  celebrity: {
    title: '财经名人言论',
    logic: 'CELEBRITY_DATA 样本库：聚焦名人近期对市场的方向性判断(看多/看空/中性)而非单条语录；支持按人名/主题/来源筛选、全文检索、收藏夹；方向总览统计库内立场分布。言论按时间倒序。',
    purpose: '汇集知名投资人/分析师的近期观点与 stance，作为多元视角补充，帮你看"聪明钱在想什么"。',
    value: '示例数据·待接入真实源；名人观点为其个人判断、常带立场与滞后，须独立验证；不构成投资建议；避免从个别言论直接推导交易。'
  },
  overview: {
    title: '六关总览',
    logic: 'renderSixGateOverview("homeOverviewBox")：跨公司总览，对股票池逐个调用 calcSixGate 汇总六关(能力圈/好生意/护城河/管理层/安全边际/价格)评分与星级，列表式横向对比。',
    purpose: '在个股之外提供"全市场质量扫描"，一眼比较哪些标的六关更扎实，作为选股初筛与优先级排序。',
    value: '依赖各股 s.sixgate 财务字段，缺字段(港股/未拉取)的个股整关标 na 并拉低对比；为静态快照、随数据更新而变；仅质量初筛，需结合估值与情绪再深入。'
  }
};

// ---------- DOM 容器 id → sectionKey（详情页静态盒子，镜像 noteDecorateDetailStatic 的 map） ----------
const SECTION_EXPLAIN_BY_ID = {
  intrinsicValueBox: 'valuation', reportValuationBox: 'valuation', peValuationBox: 'valuation',
  valuationRangeBox: 'valuation', provenanceBox: 'valuation', masterValueBox: 'sixgate',
  sotpBox: 'sotp',
  priceGrid: 'buysell', deviationBox: 'buysell', evaluationBox: 'buysell', arrivalRatioBox: 'buysell'
};

// ---------- 工具 ----------
// 自带转义，避免依赖 notes.js / intrinsic.js 的 escape 函数（便于 mock 环境独立加载）。
function seEscape(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// 返回「逻辑 / 目的 / 参考价值」HTML 片段（供浮层使用）。
function getSectionExplainHTML(sectionKey) {
  const e = SECTION_EXPLAIN[sectionKey];
  if (!e) return '<div class="se-empty">该板块暂无说明。</div>';
  return ''
    + '<div class="se-section"><div class="se-sec-title">📐 逻辑</div><div class="se-sec-body">' + seEscape(e.logic) + '</div></div>'
    + '<div class="se-section"><div class="se-sec-title">🎯 目的</div><div class="se-sec-body">' + seEscape(e.purpose) + '</div></div>'
    + '<div class="se-section"><div class="se-sec-title">💡 参考价值</div><div class="se-sec-body">' + seEscape(e.value) + '</div></div>';
}

// ---------- 卡片标题注入（镜像 notes 的 appendNoteBadgeToTitle / injectNoteContextInto） ----------
// 在卡片标题追加「📖 说明」按钮（与笔记按钮并排，去重）。
// 同时给标题打上 .has-inline-entries 标记类：CSS 据此把标题变为 flex 行，
// 让「📝 徽标 / 📝 写笔记 / 📖 说明」与标题文字垂直居中对齐、超宽时整齐换行。
// 背景：.panel-card-title 本身是 flex，但研究模块外壳 r2section 用的 .section-title
// 是普通块级元素（app-theme.css 还给它加了金色左边框），inline-block 按钮在其中会
// 出现基线错位/换行错开，视觉上像游离在卡片外——「盈利一致预期」卡即此情形。
function appendSectionExplainToTitle(titleEl, moduleKey) {
  if (!titleEl) return;
  if (titleEl.querySelector('.section-explain-btn')) return;
  const k = seEscape(moduleKey || '');
  titleEl.insertAdjacentHTML('beforeend',
    '<button type="button" class="section-explain-btn" data-se-key="' + k + '" ' +
    'title="本板块说明（逻辑 / 目的 / 参考价值）" ' +
    'onclick="toggleSectionExplain(\'' + k + '\', this)">📖 说明</button>');
  if (titleEl.classList && !titleEl.classList.contains('has-inline-entries')) {
    titleEl.classList.add('has-inline-entries');
  }
}

// 返回「📖 说明」按钮的纯 HTML 片段（供各 render 函数内联注入到卡片标题，与笔记徽标并排）。
function getSectionExplainBtnHTML(moduleKey) {
  const k = seEscape(moduleKey || '');
  return '<button type="button" class="section-explain-btn" data-se-key="' + k + '" ' +
    'title="本板块说明（逻辑 / 目的 / 参考价值）" ' +
    'onclick="toggleSectionExplain(\'' + k + '\', this)">📖 说明</button>';
}

// 注入入口到容器标题（找不到标题则兜底浮动）。
function injectSectionExplainInto(containerIdOrEl, moduleKey) {
  let root = (typeof containerIdOrEl === 'string') ? document.getElementById(containerIdOrEl) : containerIdOrEl;
  if (!root) return;
  if (root.querySelector('.section-explain-btn')) return;
  const titleSel = '.panel-card-title, .section-box-title, .section-title, .card-title, h3, h4';
  const titleEl = root.querySelector(titleSel);
  if (titleEl) {
    appendSectionExplainToTitle(titleEl, moduleKey);
  } else {
    root.style.position = root.style.position || 'relative';
    const wrap = document.createElement('div');
    wrap.className = 'section-explain-badge-float';
    const k = seEscape(moduleKey || '');
    wrap.innerHTML = '<button type="button" class="section-explain-btn" data-se-key="' + k + '" ' +
      'title="本板块说明" onclick="toggleSectionExplain(\'' + k + '\', this)">📖 说明</button>';
    root.appendChild(wrap);
  }
}

// 模块级 rail（全局视图顶部，镜像 injectNoteModuleRail）。
function injectSectionExplainRail(rootIdOrEl, moduleKey) {
  let root = (typeof rootIdOrEl === 'string') ? document.getElementById(rootIdOrEl) : rootIdOrEl;
  if (!root) return;
  const k = seEscape(moduleKey || '');
  const rail = document.createElement('div');
  rail.className = 'section-explain-rail';
  rail.innerHTML = '<button type="button" class="section-explain-btn global" data-se-key="' + k + '" ' +
    'title="本板块说明（逻辑 / 目的 / 参考价值）" onclick="toggleSectionExplain(\'' + k + '\', this)">📖 说明</button>';
  root.insertBefore(rail, root.firstChild);
}

// ---------- 说明浮层（镜像 notes 的 openCardNoteDrawer / closeCardNoteDrawer） ----------
let _seDrawerEl = null;
function toggleSectionExplain(sectionKey, anchorEl) {
  const existing = document.getElementById('sectionExplainDrawer');
  if (existing) { closeSectionExplainDrawer(); return; }
  openSectionExplainDrawer(sectionKey, anchorEl);
}

function openSectionExplainDrawer(sectionKey, anchorEl) {
  closeSectionExplainDrawer();
  const e = SECTION_EXPLAIN[sectionKey];
  const title = e ? e.title
    : ((typeof NOTE_MODULES !== 'undefined' && NOTE_MODULES[sectionKey]) ? NOTE_MODULES[sectionKey] : sectionKey);
  const drawer = document.createElement('div');
  drawer.className = 'section-explain-drawer';
  drawer.id = 'sectionExplainDrawer';
  drawer.setAttribute('data-se-key', sectionKey || '');
  drawer.innerHTML =
    '<div class="se-drawer-head">' +
      '<span class="se-drawer-title">📖 ' + seEscape(title) + ' · 板块说明</span>' +
      '<span class="se-drawer-close" onclick="closeSectionExplainDrawer()">✕</span>' +
    '</div>' +
    '<div class="se-drawer-body">' + getSectionExplainHTML(sectionKey) + '</div>';
  document.body.appendChild(drawer);
  _seDrawerEl = drawer;
  positionSectionExplainDrawer(drawer, anchorEl);
  setTimeout(function () { document.addEventListener('click', _seOutsideClick, true); }, 0);
}

function closeSectionExplainDrawer() {
  const d = document.getElementById('sectionExplainDrawer');
  if (d) d.remove();
  _seDrawerEl = null;
  document.removeEventListener('click', _seOutsideClick, true);
}

function _seOutsideClick(e) {
  const d = document.getElementById('sectionExplainDrawer');
  if (!d) return;
  if (d.contains(e.target)) return;
  if (e.target && e.target.closest && e.target.closest('.section-explain-btn')) return;
  closeSectionExplainDrawer();
}

function positionSectionExplainDrawer(drawer, anchorEl) {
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

// ---------- 卡片装饰（镜像 notes 的 noteDecorateXxx，在各板块渲染末尾调用） ----------

// 详情页静态盒子（估值/买卖测算/六关/四大师/SOTP）——镜像 noteDecorateDetailStatic。
function decorateSectionExplainDetailStatic() {
  const map = SECTION_EXPLAIN_BY_ID;
  Object.keys(map).forEach(function (id) {
    const box = document.getElementById(id);
    if (box) injectSectionExplainInto(box, map[id]);
  });
}

// 详情页技术面/基本面/情绪面 Tab（惰性渲染，渲染后调用）——镜像 noteDecorateDetailTab。
function decorateSectionExplainDetailTab(tab) {
  const pane = document.getElementById('tab-' + tab);
  if (!pane) return;
  const defaultMod = (tab === 'tech') ? 'tech' : (tab === 'fund') ? 'fundamental' : 'sentiment';
  const overrides = (tab === 'tech')
    ? { holderStructBox: 'holders', techGrowth: 'macro_growth', techCpi: 'macro_growth', indGrowthCard_: 'macro_growth' }
    : (tab === 'fund')
      ? { fundSixgate: 'sixgate', fundPolicyCard: 'policy', consensusBox: 'consensus' }
      : {};
  const cards = pane.querySelectorAll('.panel-card, .section-box');
  if (!cards) return;
  cards.forEach(function (card) {
    if (card.querySelector('.section-explain-btn')) return;
    let mod = defaultMod;
    const idAttr = card.id || '';
    Object.keys(overrides).forEach(function (k) {
      if (idAttr === k || idAttr.indexOf(k) === 0) mod = overrides[k];
    });
    injectSectionExplainInto(card, mod);
  });
  // holderStructBox 由 fetchHoldersLive 异步回填（重建标题），会清掉已注入按钮；延时补一次。
  if (tab === 'tech') {
    setTimeout(function () {
      const b = document.getElementById('holderStructBox');
      if (b && !b.querySelector('.section-explain-btn')) injectSectionExplainInto(b, 'holders');
    }, 600);
  }
}

// 宏观视图（镜像 noteDecorateMacroView；观察指标 tab 内巴菲特卡单独归 buffett）。
function decorateSectionExplainMacro(category) {
  const root = document.getElementById('macro-category-root');
  if (!root) return;
  if (category === 'observe') {
    injectSectionExplainRail(root, 'observe');
    const cards = root.querySelectorAll('.panel-card');
    if (cards) cards.forEach(function (card) {
      if (card.querySelector('.section-explain-btn')) return;
      const t = card.querySelector('.panel-card-title');
      const txt = t ? (t.textContent || '') : '';
      const mod = (txt.indexOf('巴菲特') >= 0) ? 'buffett'
        : (txt.indexOf('融资融券') >= 0) ? 'marketMargin'
        : 'observe';
      injectSectionExplainInto(card, mod);
    });
  } else {
    injectSectionExplainRail(root, 'macro');
    const cards = root.querySelectorAll('.panel-card');
    if (cards) cards.forEach(function (card) {
      if (card.querySelector('.section-explain-btn')) return;
      injectSectionExplainInto(card, 'macro');
    });
  }
}

// 全局视图顶部 rail 装饰（镜像 injectNoteModuleRail 的调用点）。
function decorateSectionExplainCelebrity() { injectSectionExplainRail('mainContent', 'celebrity'); }
function decorateSectionExplainUSPolicy() { injectSectionExplainRail('mainContent', 'us_policy'); }
function decorateSectionExplainOverview() { injectSectionExplainRail('mainContent', 'overview'); }
