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
    logic: '公司概况与估值 → 近四季营收/净利/毛利率趋势 → 关键财务指标(毛利率 / ROE / 负债率) → 行情 → 同业对比与行业赛道 → 投资亮点与风险 → 基本面评估·综合评价（顶部合并展示）→ 深度研究(商业模式/同业/一致预期/卖方)；财报体检(BEAT/MISS) 与 财报原文(巨潮/港交所法定披露) 相邻展示（季报(近4) 原文入口已归集至财报原文）。数据来自 annual_financials、财报质量 calcSixGate、行业/同业/一致预期样本库。',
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
    title: '观察指标（创新红利比 / 中证红利）',
    logic: 'renderObserve：观察指标 Tab 含 4 张卡——巴菲特指数·A股(总市值/GDP，含实时点)、巴菲特指数·美股(Wilshire 5000/GDP)、中证红利观察指标(000922，2015 起月线，附 4% 年化成长轨道与 ±10% 估值上沿)、创新红利比(创业板指/中证红利)。创新红利比 = 创业板指/中证红利的相对比值，附 0.3/0.7 阈值带与日/周/月走势(akshare 口径)。',
    purpose: '用跨市场估值温度计(巴菲特指数)、红利指数成长轨道(中证红利)与风格比价(创新红利比)回答"整体市场/红利风格/成长-红利风格贵不贵"，作为仓位与风格的择时背景。',
    value: '巴菲特指数(总市值/GDP)为粗略估值锚，忽略质量与利率结构；中证红利辅助线为历史年化约 4% 的经验轨道，波动约 ±20%，仅作长期中枢参考；创新红利比仅表征创业板vs红利相对估值，不预测绝对涨跌；数据经 akshare/腾讯公开接口 口径，样本/实时混合，仅供风格参考。'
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
  },
  // —— 以下为「页卡级」细分说明（按功能区分，供 decorateSectionExplainDetailTab 的 overrides 映射）——
  tech_pe: {
    title: '5 年 PE 走势',
    logic: 'renderTechPE5y：由 calcHistoryPE 推算的 5 年月度 PE(TTM) 走势（真实收盘价 ÷ 年内插值 EPS），叠加 5 年算术平均 PE 水平线与当前分位带；右轴叠加真实年度 ROE（东方财富年报口径，摊薄）。',
    purpose: '回答「当前估值在历史区间的什么位置」——分位越低越便宜（≤20% 低估、≥80% 高估），PE 下行而 ROE 走平/上行常意味着「盈利能力未变差但估值变便宜」。',
    value: 'PE 为程序化推算（非官方历史PE），对负 EPS / 亏损期剔除；ROE 为年报口径（季度ROE数据源暂缺，单季利润表不含净资产），故仅展示年度；分位为月度样本统计，仅供参考，不构成买卖建议。'
  },
  tech_kpi: {
    title: 'KPI 速览',
    logic: '技术面关键指标速览卡：汇总价格、量能、动能等前端本地计算的即时快照（来自 s.price_history），与评估温度计、动量因子同源。',
    purpose: '用一屏关键数字快速感知当前技术状态，作为深入指标层（动量/方向/资金）的入口索引。',
    value: '均为前端本地计算的派生指标，依赖价格序列完整性；样本不足时部分指标降级为「—」，绝不编造。'
  },
  tech_monthlyMini: {
    title: '月度迷你',
    logic: '近月价格/量能迷你趋势卡（sparkline），以紧凑 SVG 展示近期走势轮廓。',
    purpose: '用极低信息密度给出「近期是在涨还是在跌」的第一印象，配合主图使用。',
    value: '仅为形态示意，不含坐标轴与精确数值；精确值以主图/数据表为准。'
  },
  tech_momentum: {
    title: '动量因子 · 股票活性',
    logic: 'computeMomentum：纯前端本地计算活性分——年化波动率、平均振幅、近20/60日动量、量比，按权重合成 0~100 活性分档（高/中/低）。输入仅为 s.price_history，不新增任何外部抓取。',
    purpose: '刻画股票「活跃程度与交易弹性」，作为技术面右侧确认与仓位弹性的参考，而非方向预测。',
    value: '全部为本地启发式合成，对样本长度敏感（<20 日部分指标降级）；活性高≠会涨，仅表征交投热度，不构成交易依据。'
  },
  tech_signal: {
    title: '技术方向判断',
    logic: 'computeSignalBundle：MA/RSI/MACD/KDJ/BOLL/BIAS/ADX 多指标合成技术综合分（12 维），给出方向（看多/看空/中性）、强度与关键价位（近高/近低/枢轴 R1/S1）。无真实主力资金时方向为「技术推算」。',
    purpose: '把多套技术信号汇总成一个可读的「当前技术面偏多还是偏空」判断与关键支撑/阻力位，辅助买卖时机。',
    value: '纯滞后技术指标，对突发消息与基本面突变不敏感；技术推算路径未含真实主力资金，仅供参考，不构成买卖建议。'
  },
  tech_capital: {
    title: '买卖资金分析',
    logic: 'renderCapitalCard：真实资金流接入时展示主力净流入、超大/大/中/小单占比、量价配合；未接入时回落「技术推算」——基于价量推导主力相对强度与量能结构。北向（陆股通）当前为待接入。',
    purpose: '看「钱往哪走」——主力净流入方向与资金结构，作为技术方向判断的右侧资金确认。',
    value: '真实资金流为离线原型未稳定接入；技术推算为基于量价的代理估算（非真实逐笔席位），仅供方向参考；北向数据缺位时显式标注，不编造。'
  },
  tech_priceFund: {
    title: '价格 vs 营收 / 净利润',
    logic: 'renderTechPriceFundChart：把真实股价（季度均价）与公司单季营收/净利润（由季度累计 YTD 差分所得，真实 QUARTERLY_FINANCIALS）放在同一图，看「价格是否跟随基本面」。',
    purpose: '从价量-基本面映射角度验证估值合理性——价格长期应围绕盈利增长，背离时提示关注。改用 5 年季度（近 20 期）后颗粒度更细，可观察到年内季节性波动与单季背离。',
    value: '营收/净利取单季真实值（累计值差分，非 YTD 原值），价格取真实收盘价季度均值；季度不足 5 年时回退年报年度口径并标注；仅作相关性观察，不构成因果结论。'
  },
  tech_priceIndustry: {
    title: '价格 vs 行业增长 / 通胀',
    logic: 'renderTechPriceIndustryChart：真实股价季度均价，叠加以最早季度均价为基准、按各季 CPI 季复利外推的「仅随通胀」价位（蓝）与按行业增速季复利外推的「仅随行业增长」价位（紫）；行业增速缺省 10%/年、CPI 取真实国家统计局序列，均可逐年度手动调整。',
    purpose: '看真实股价相对「只涨物价」和「只涨行业」两条参照线的位置，判断股价是否跑赢通胀/行业β。',
    value: '投影线为基于公开增长假设的推算（非预测），受数据源限制按全部可用季度展示、未编造 10 年；同轴下真实线可能被压成近直线，已附精确对比表避免误读。'
  },
  tech_growth: {
    title: '行业增长 / CPI 增长主题',
    logic: '技术面 Tab 内的「行业增长卡」与「CPI 卡」：行业增长主题（真实/样本行业增速序列）与通胀（CPI）指标卡，数据来自宏观样本/真实序列。',
    purpose: '从增长与通胀两条主线看宏观景气与价格环境，辅助判断行业β与估值分母（折现率）的变化。',
    value: '卡片数据多为宏观样本或局部真实序列，口径与更新频率不一；增长/通胀主题卡为概览性指标，需结合「宏观经济」板块的完整指标使用。'
  },
  tech_cpi: {
    title: 'CPI 通胀（增长主题）',
    logic: 'renderCPICard：真实国家统计局 CPI 序列（年度/季度），与技术面内的行业增长卡并列，构成「增长 + 通胀」宏观主线。',
    purpose: '看通胀环境高低，辅助判断折现率与估值分母的变化，作为技术面/估值的宏观背景。',
    value: '取真实国家统计局序列，越界年回落最新真实值、不编造；为概览性指标，需结合「宏观经济」板块使用。'
  },
  tech_range: {
    title: '行情与 52 周区间',
    logic: 'renderFundRangeCard：当前价、52 周高低、相对区间位置、月线走势与近 5 年 PE 速览，数据来自 s.price_history（东财历史日K）。',
    purpose: '给出「现在贵不贵、离高低点多远」的直观定位，是技术面与估值的连接卡。',
    value: '价格/区间均为真实序列；港股/数据缺失时降级标注；仅作定位参考，不构成买卖依据。'
  },
  tech_margin: {
    title: '融资融券',
    logic: 'renderMarginCard：A股融资融券余额（akshare 市场级/个股序列）相对流通市值的水位，刻画杠杆资金情绪热度。',
    purpose: '用杠杆资金相对流通市值的水位衡量市场情绪热度与潜在抛压，作为风险预警的宏观温度计。',
    value: '口径为融资余额+融券余额占流通市值比例，港股无此口径；数据为月度采样、存在发布延迟，不构成投资建议。'
  },
  fund_overview: {
    title: '公司概况与估值',
    logic: '段①：renderFundOverviewCard（名称/代码/市场/行业阶段/主营业务 + 已溯源行业锚点） + 预期市盈率倒推(renderForwardPECard) + 分红回报(renderDividendCard)。',
    purpose: '基本面入口：先看清「这是谁、做什么、现在市场给它什么估值预期」，再进入后续财务深掘。',
    value: '行业阶段/锚点为样本或已溯源真实数据，分红与预期 PE 为程序化推算；港股口径差异，结论为信息汇总非建议。'
  },
  fund_ratios: {
    title: '关键财务指标',
    logic: '段③：renderProfitQualityCard 展示毛利率/ROE/负债率等真实年度财务指标，并联动 calcSixGate 的六关质量卡（能力圈/好生意/护城河/管理层/安全边际/价格）。',
    purpose: '从盈利质量、资本回报、偿债风险三大维度刻画「这门生意赚不赚钱、稳不稳」，是估值的地基。',
    value: '指标取年报真实值（港股常缺六关财务，相关卡不可渲染）；ROE 为年度口径（季度ROE数据源暂缺），仅供参考。'
  },
  fund_quarterly: {
    title: '财报跟踪（单季）',
    logic: 'renderQuarterlyTrackCard：新浪单季利润表（QUARTERLY_FINANCIALS，营收/净利）+ akshare 东财现金流量表（现金流/FCF），近 8 个报告期逐季展示营收/净利润/经营·投资·筹资现金流/自由现金流/资产负债率，含同比。单季值由累计营收/净利/现金流差分得到（Q2=H1−Q1、Q3=前三季−H1、Q4=全年−前三季），与同比口径一致；资产负债率为时点快照，不差分；原始定期报告归集于底部「财报原文 · 巨潮/港交所法定披露」。',
    purpose: '把公司「每个季度的真实经营节奏」摆在面前，看营收/利润趋势与现金质量，捕捉边际变化。',
    value: '数值来源：新浪单季利润表（营收/净利，本地快照非实时）+ akshare 东财现金流量表（现金流/FCF）；原始定期报告见底部「财报原文」。同比=同季上一年；单季值由累计值差分计算，避免累计同比被误读为单季表现；差分所需相邻期缺失或现金流/负债率缺失时显式标「—」；港股单季口径待确认时提示，绝不编造。'
  },
  fund_dividend: {
    title: '分红回报',
    logic: 'renderDividendCard：股息率、分红比例、近若干年分红趋势，基于 annual_financials 真实分红与现价推算。',
    purpose: '回答「持有能不能靠分红回血」，对价值/收息型策略尤为重要。',
    value: '分红数据取年报真实值、股息率随现价波动；不分红或数据缺失时标注，不构成收益承诺。'
  },
  fund_industry: {
    title: '同业对比与行业赛道',
    logic: '段④：renderIndustryCard（同业估值/财务对比）+ renderPolicyPlaceholder（政策分析占位），看个股在行业内的相对位置与赛道景气。',
    purpose: '把个股放进「同业坐标系」——相对同业贵不贵、强不强，判断相对估值与竞争地位。',
    value: '同业样本/行业赛道多为样本或待接入，口径不一；结论为相对参考，不构成买卖建议。'
  },
  fund_bizSegments: {
    title: '商业模式（分部结构）',
    logic: '段⑦ 深度研究内的「商业模式」卡：基于 BUSINESS_SEGMENTS 真实分部数据，拆解收入/利润的业务分部构成与增长贡献。',
    purpose: '看清「钱从哪个业务来、哪个业务在增长」，避免被整体 PE 掩盖结构性低估/高估。',
    value: '分部数据真实但披露口径不一（港股差异大）；未含分部时降级，仅供参考。'
  },
  fund_earnings: {
    title: '财报体检（BEAT/MISS）',
    logic: 'r2EarningsCheck + ReportAnalysis：分「年报 / 季报(近4)」两段。年报段做 BEAT/MISS 双基准判定（实际净利增速 vs 分析师一致预期 ANALYST_FORECASTS + vs allStocks 六关样本中位，阈值 ±2pct），并从年报原文抽取业务发展/行业情况/战略规划/公司治理/资金流向 五类关键提要（含年报原文入口）；季报段展示近 4 季利润表/现金流量表/资产负债表关键指标，季报(近4) 原文入口已归集至底部「财报原文 · 巨潮/港交所法定披露」，本段不再重复提供。',
    purpose: '用「实际增速 vs 一致预期 + vs 全样本中位」双基准体检财报成色，并以原文摘录呈现年报核心信息，作为基本面质量的横向扫描。',
    value: '一致预期来自真实研报聚合（已接入净利增速预测）；样本中位来自 allStocks 六关。年报五类提要为原文逐句摘录、不改写，抽不到的章节诚实留空；季报三大报表来自 QUARTERLY_FINANCIALS。数据基准期为最新年报，结论仅供横向比较，不构成建议。'
  },
  fund_peers: {
    title: '同业对比（深度研究）',
    logic: '段⑦ 深度研究内的「同业对比」卡：与同业在估值/成长性/盈利质量上的结构性对照。',
    purpose: '在深度研究框架内进一步定位个股相对同业的优劣，验证分部与整体判断。',
    value: '对照样本口径不一，部分指标待接入；为相对参考，不构成买卖建议。'
  },
  fund_sellside: {
    title: '卖方研究',
    logic: '段⑦ 深度研究内的「卖方」卡：汇总卖方研报观点/评级/目标价（真实研报聚合），作为外部视角的交叉验证。',
    purpose: '引入卖方专业视角，与内部估值/质量判断相互印证或提示分歧。',
    value: '评级/目标价来自真实研报聚合，存在分析师乐观偏差与覆盖度差异；仅供交叉参考，非买卖依据。'
  },
  fund_reportNotes: {
    title: '财报 & 研报点评',
    logic: '段⑧：用户自填卡片（report_notes.js），可关联财报、记录核心观点与原文链接，自动记录时间，沉淀个人研判。',
    purpose: '把外部财报/研报与个人解读归档到个股，形成可追溯的研究笔记。',
    value: '内容为用户自填，主观且非公开；仅个人研究记录，不构成投资建议。'
  },
  fund_fcf: {
    title: '自由现金流 FCF',
    logic: 'renderFreeCashFlowCard：FCF = 经营活动现金流量净额 − 资本开支（capex），优先按单季展示近 5 年季度（约 20 期，由累计 YTD 现金流量表差分得到真实单季值），单季不足 4 期时回退年报口径。',
    purpose: '用「真金白银」的自由现金流检验会计利润的含金量，看公司自我造血能力；按季展示可观察季节性波动与趋势拐点。',
    value: '取真实现金流量（单季由累计 YTD 差分、非 YTD 原值），差分不可得的季度诚实跳过标「—」，绝不编造；需结合趋势与行业季节性判断。'
  },
  sent_turnover: {
    title: '5 年换手率 · 成交额 · 热度',
    logic: 'renderTurnover5yCard：真实日频换手率（成交量÷流通股）与成交额双轴走势，含 5 年 25~75 分位带与当前分位；分位/均值/峰值均按真实样本现场计算。',
    purpose: '用换手率分位衡量当前交投热度（是否过热/过冷），成交额作为并列参考，辅助情绪择时。',
    value: '换手率/成交额为真实日频数据；成交额缺失日断点处理不插值；分位为相对自身5年分布，不构成买卖建议。'
  },
  sent_news: {
    title: '新闻量 · 报道列表',
    logic: 'renderNewsModule：读 NEWS_COUNT.bySymbol 的四桶报道量（7/30/90/365 天）+ 报道列表（含原文链接），来源标注 EastMoney 新闻聚合。本增强另按 YYYY-MM 聚合月度趋势。',
    purpose: '用量化的新闻覆盖密度感知「市场关注度」，并保留逐条报道供溯源。',
    value: '仅聚合报道量、不区分正负面（非百度官方指数）；月度趋势由 items 时间字段聚合，无 items 时诚实降级为「月度趋势：待接入」。'
  },
  sent_heat: {
    title: '热度总览',
    logic: 'renderHeatCard：综合换手率/成交量/人气榜等真实热度维度，给出市场关注度的总览评分与分布。',
    purpose: '一屏看「这只票现在热不热」，作为情绪面整体的温度计。',
    value: '热度维度多为真实数据（东财），异常放量日运行时计算；为关注度描述，不预测涨跌。'
  },
  sent_overview: {
    title: '市场情绪 · 多维度',
    logic: 'renderSentimentRadar：把新闻情感、研报评级、舆论事件、概念热度、关联名人/管理层言论等多维情绪打分到一张雷达/综合视图。',
    purpose: '把分散的情绪信号汇成一张「情绪画像」，辅助判断市场情绪是否配合估值与买点。',
    value: '新闻/研报/名人多为样本数据（非实时），社媒真实接口受限；情绪分滞后且易被噪音放大，仅供参考。'
  },
  bizStructure: {
    title: '核心业务结构与增长概览',
    logic: 'renderBusinessStructure：基于最新财报的分部业务结构与增长概览（BUSINESS_SEGMENTS），展示各分部收入/利润贡献与增长驱动。',
    purpose: '在内在估值层直观呈现「业务由什么构成、哪里在增长」，为分部估值(SOTP)与质量判断提供业务地图。',
    value: '分部数据真实但披露口径不一（港股差异大）；未含分部时降级标「暂无分部业务数据」，仅供参考。'
  }
};

// ---------- DOM 容器 id → sectionKey（详情页静态盒子，镜像 noteDecorateDetailStatic 的 map） ----------
const SECTION_EXPLAIN_BY_ID = {
  intrinsicValueBox: 'valuation', reportValuationBox: 'valuation', peValuationBox: 'valuation',
  valuationRangeBox: 'valuation', provenanceBox: 'valuation', masterValueBox: 'sixgate',
  bizStructureBox: 'bizStructure',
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

// 解析卡片的有效 id：卡片自身无 id 时，向上找最近的带 id 祖先（如外层容器 div）。
// 这样「页卡级」说明/笔记可按外层容器 id（如 techSignals / techPriceInd）精确映射，
// 而无需每个 render 函数都给内部 panel-card 硬编码 id。
function seResolveCardId(card) {
  if (!card) return '';
  if (card.id) return card.id;
  var p = card.parentElement;
  while (p && p !== document.body) {
    if (p.id) return p.id;
    p = p.parentElement;
  }
  return '';
}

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
    ? {
        holderStructBox: 'holders', techGrowth: 'tech_growth', techCpi: 'tech_cpi',
        indGrowthCard_: 'tech_growth', kpiStripBox: 'tech_kpi', monthlyMiniBox: 'tech_monthlyMini',
        techPeBox: 'tech_pe', techSignals: 'tech_signal', techCapital: 'tech_capital',
        momentumCard: 'tech_momentum', techPriceFund: 'tech_priceFund', techPriceInd: 'tech_priceIndustry',
        fundRange: 'tech_range', marginBox: 'tech_margin'
      }
    : (tab === 'fund')
      ? {
          fundSixgate: 'sixgate', consensusBox: 'consensus', fundOverview: 'fund_overview',
          fundProfitQuality: 'fund_ratios', fundQuarterly: 'fund_quarterly', fundDividend: 'fund_dividend',
          fundIndustryCard: 'fund_industry', bizModelBox: 'fund_bizSegments', earningsCheckBox: 'fund_earnings',
          peerCompareBox: 'fund_peers', sellsideBox: 'fund_sellside', reportNotesBox: 'fund_reportNotes',
          freeCashFlowBox: 'fund_fcf'
        }
      : (tab === 'sent')
        ? {
            sentTurnover5y: 'sent_turnover', sentNewsModule: 'sent_news',
            sentHeat: 'sent_heat', sentRadar: 'sent_overview'
          }
        : {};
  const cards = pane.querySelectorAll('.panel-card, .section-box');
  if (!cards) return;
  cards.forEach(function (card) {
    if (card.querySelector('.section-explain-btn')) return;
    let mod = defaultMod;
    const idAttr = seResolveCardId(card);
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
// skipRail=true 时只注入卡片级「📖 说明」按钮，不注入模块级「📖 说明」rail
// （宏观经济四个 tab 顶部模块级 rail 经用户反馈为冗余，由 js/macro.js 调用时传入 true 跳过）。
// 其他全局视图（美国政策/名人/总览等）仍走默认 skipRail=false，保留模块级 rail。
function decorateSectionExplainMacro(category, skipRail) {
  const root = document.getElementById('macro-category-root');
  if (!root) return;
  if (category === 'observe') {
    if (!skipRail) injectSectionExplainRail(root, 'observe');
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
    if (!skipRail) injectSectionExplainRail(root, 'macro');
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
