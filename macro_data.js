// ============= 宏观经济数据层（首页「📊 宏观经济」统一模块） =============
// 整合：原「国家政策」+「美国政策」两个首页板块，并叠加 3.1 宏观经济数据跟踪需求。
// 数据性质：基于公开报道整理的代表性示例数据，用于原型演示。
//   正式上线需对接权威数据源（国家统计局/央行/外汇交易中心/美联储/BLS/EIA 等）并校验，
//   且按需求「数据按需拉取 + IndexedDB 缓存」，此处以 localStorage 模拟"打开即拉取"行为。
// 暴露方式：window.MACRO_DATA（与 NATIONAL_POLICY_DATA / US_POLICY_DATA / REAL_STOCK_DATA 同模式）。
window.MACRO_DATA = {
  meta: {
    source: 'representative',
    note: '以下宏观指标为基于公开报道整理的代表性示例数据，用于原型演示；正式上线需对接国家统计局/央行/美联储/BLS/EIA 等权威源并校验。指标卡"当前值/前值/同比/趋势"以示例数据呈现，"打开即拉取"行为由刷新按钮模拟。'
  },

  // 指标卡趋势对应的 12 个月时间标签（参考基准日 2026-07-16，近 12 个月；与每个指标 spark 数组顺序一一对应）
  monthLabels: ['2025-08','2025-09','2025-10','2025-11','2025-12','2026-01','2026-02','2026-03','2026-04','2026-05','2026-06','2026-07'],

  // ============= 中国宏观指标 =============
  // 每个指标：name 名称 / category 子类别(增长|通胀|流动性|外部环境) / unit 单位 /
  //   current 当前值(展示串) / prev 前值(展示串) / yoy 同比变化(展示串) /
  //   spark 近12个月数值数组(用于 sparkline，数值型) / source 来源标注
  // 子类别分组依据需求：增长 / 通胀 / 流动性 / 外部环境。
  chinaIndicators: [
    { key: 'gdp',   name: 'GDP 增速',        category: '增长',     unit: '%',
      current: '5.0%', prev: '4.8%', yoy: '+0.2pct',
      spark: [4.9,5.0,5.1,5.0,4.8,5.0,5.2,5.0,4.9,5.1,5.0,5.0], source: '国家统计局(示例)' },
    { key: 'cpi',   name: 'CPI 通胀',        category: '通胀',     unit: '%',
      current: '0.8%', prev: '0.6%', yoy: '+0.2pct',
      spark: [0.3,0.4,0.5,0.6,0.7,0.8,0.9,0.7,0.6,0.7,0.8,0.8], source: '国家统计局(示例)' },
    { key: 'ppi',   name: 'PPI 通胀',        category: '通胀',     unit: '%',
      current: '-1.2%', prev: '-1.5%', yoy: '+0.3pct',
      spark: [-2.0,-1.8,-1.6,-1.5,-1.7,-1.4,-1.2,-1.3,-1.5,-1.4,-1.3,-1.2], source: '国家统计局(示例)' },
    { key: 'pmioff',name: 'PMI 官方',         category: '外部环境', unit: '',
      current: '50.8', prev: '50.5', yoy: '+0.3',
      spark: [50.2,50.4,50.6,50.3,50.5,50.8,51.0,50.6,50.4,50.5,50.7,50.8], source: '统计局/物流与采购联合会(示例)' },
    { key: 'pmicaix',name:'PMI 财新',         category: '外部环境', unit: '',
      current: '51.2', prev: '50.9', yoy: '+0.3',
      spark: [50.5,50.7,51.0,50.8,51.1,51.3,51.5,51.0,50.9,51.0,51.1,51.2], source: '财新(示例)' },
    { key: 'm2',    name: 'M2 增速',          category: '流动性',   unit: '%',
      current: '8.3%', prev: '8.1%', yoy: '+0.2pct',
      spark: [8.0,8.1,8.2,8.0,8.1,8.3,8.4,8.2,8.1,8.2,8.3,8.3], source: '央行(示例)' },
    { key: 'social',name: '社融规模(存量同比)', category: '流动性', unit: '%',
      current: '8.5%', prev: '8.3%', yoy: '+0.2pct',
      spark: [8.2,8.3,8.4,8.2,8.3,8.5,8.6,8.4,8.3,8.4,8.5,8.5], source: '央行(示例)' },
    { key: 'lpr1y', name: 'LPR 1年期',        category: '流动性',   unit: '%',
      current: '3.00%', prev: '3.10%', yoy: '↓ 宽松',
      spark: [3.45,3.45,3.45,3.45,3.45,3.45,3.45,3.45,3.10,3.10,3.00,3.00], source: '全国银行间同业拆借中心(示例)' },
    { key: 'shibor',name: 'Shibor 3M',        category: '流动性',   unit: '%',
      current: '1.85%', prev: '1.95%', yoy: '↓ 宽松',
      spark: [2.10,2.05,2.00,1.98,1.95,1.92,1.90,1.88,1.95,1.90,1.87,1.85], source: '全国银行间同业拆借中心(示例)' },
    { key: 'north', name: '北向资金流向(月)',  category: '流动性',   unit: '亿元',
      current: '+280', prev: '+150', yoy: '↑ 净流入',
      spark: [120,-80,200,150,-50,300,280,100,-120,250,150,280], source: '沪深港通(示例)' },
    { key: 'turnover',name:'沪深两市成交额(日均)', category: '流动性', unit: '万亿',
      current: '1.15', prev: '1.05', yoy: '↑ 放量',
      spark: [0.95,1.00,1.02,0.98,1.05,1.10,1.15,1.08,1.02,1.12,1.10,1.15], source: '交易所(示例)' }
  ],

  // ============= 全球 / 美国指标 =============
  globalIndicators: [
    { key: 'fedfunds', name: '美联储联邦基金利率', category: '外部环境', unit: '%',
      current: '3.00%–3.25%', prev: '3.50%–3.75%', yoy: '↓ 宽松周期',
      spark: [5.375,5.375,5.375,5.375,4.375,3.875,3.625,3.625,3.375,3.125,3.125,3.125], source: 'FOMC(示例)' },
    { key: 'uscp',  name: '美国 CPI',         category: '通胀',     unit: '%',
      current: '2.9%', prev: '3.1%', yoy: '↓ 降温',
      spark: [3.4,3.3,3.2,3.1,3.0,2.9,2.8,2.9,3.0,3.1,3.0,2.9], source: 'BLS(示例)' },
    { key: 'usnfp', name: '美国非农就业(月)',  category: '增长',     unit: '万人',
      current: '18.5', prev: '17.2', yoy: '+1.3万',
      spark: [20,15,22,18,16,19,17,21,15,18,17,18.5], source: 'BLS(示例)' },
    { key: 'uspmi', name: '美国 PMI(ISM)',     category: '增长',     unit: '',
      current: '48.5', prev: '47.8', yoy: '+0.7',
      spark: [47.0,47.5,48.0,47.2,47.8,48.3,48.0,47.5,48.1,47.9,48.2,48.5], source: 'ISM(示例)' },
    { key: 'dxy',   name: '美元指数 DXY',      category: '外部环境', unit: '',
      current: '102.5', prev: '104.0', yoy: '↓ 走弱',
      spark: [105,104.5,103.5,105,104,103.8,102.8,103.5,102.5,103,102.8,102.5], source: 'ICE(示例)' },
    { key: 'ust10y',name: '10Y 美债收益率',    category: '外部环境', unit: '%',
      current: '4.30%', prev: '4.50%', yoy: '↓ 回落',
      spark: [4.55,4.50,4.40,4.30,4.35,4.45,4.30,4.25,4.35,4.40,4.45,4.30], source: '美国财政部(示例)' },
    { key: 'wti',   name: 'WTI 原油',          category: '外部环境', unit: '美元',
      current: '72.5', prev: '75.0', yoy: '↓ 回落',
      spark: [78,76,75,74,73,72,71,73,72,74,73,72.5], source: 'EIA(示例)' },
    { key: 'brent', name: '布伦特原油',        category: '外部环境', unit: '美元',
      current: '76.0', prev: '79.0', yoy: '↓ 回落',
      spark: [82,80,79,78,77,76,75,77,76,78,77,76], source: 'EIA(示例)' },
    { key: 'gold',  name: '黄金价格',          category: '外部环境', unit: '美元/盎司',
      current: '2380', prev: '2300', yoy: '↑ 走强',
      spark: [2250,2280,2300,2320,2350,2360,2340,2370,2380,2360,2390,2380], source: 'COMEX(示例)' }
  ],

  // ============= 行业论坛 / 会议（策划示例清单，区分近半年已开 + 未来待开） =============
  // kind 固定 'industry'；region ∈ cn/us/global 用于着色；status 由前端按今天计算（已发生/即将）。
  industryEvents: [
    // —— 近半年已发生（2026-01 ~ 2026-07）——
    { id: 'ind-2026-ces',   date: '2026-01-07', name: 'CES 2026（拉斯维加斯）',            category: '科技/消费电子', region: 'global', type: '展会', summary: '全球消费电子与 AI 终端风向标，芯片/PC/智能硬件集中发布。', tags: ['AI','芯片','消费电子'] },
    { id: 'ind-2026-davos', date: '2026-01-20', name: '世界经济论坛 2026（达沃斯）',        category: '宏观/全球',     region: 'global', type: '论坛', summary: '全球政经与贸易议程，关注去全球化/供应链/利率走向定调。', tags: ['宏观','全球'] },
    { id: 'ind-2026-mwc',   date: '2026-03-03', name: '世界移动通信大会 MWC 2026（巴塞罗那）', category: '科技/通信',   region: 'global', type: '展会', summary: '5G-A/6G、端侧 AI、运营商资本开支主题。', tags: ['通信','AI','5G'] },
    { id: 'ind-2026-cdf',   date: '2026-03-23', name: '中国发展高层论坛 2026（北京）',       category: '宏观/政策',     region: 'cn',     type: '论坛', summary: '两会后高层与经济界对话，释放年度政策与开放信号。', tags: ['宏观','政策'] },
    { id: 'ind-2026-auto',  date: '2026-04-15', name: '上海国际汽车工业展览会 2026（上海车展）', category: '汽车',     region: 'cn',     type: '展会', summary: '新能源车与智能化密集亮相，价格战/智驾进展观察窗口。', tags: ['汽车','新能源','智能化'] },
    { id: 'ind-2026-brk',   date: '2026-05-02', name: '伯克希尔·哈撒韦股东大会（奥马哈）',     category: '金融/投资',     region: 'us',     type: '会议', summary: '巴菲特股东信与问答，价值投资与美股展望风向标。', tags: ['价值投资','美股'] },
    { id: 'ind-2026-lujz',  date: '2026-06-18', name: '陆家嘴论坛 2026（上海）',             category: '金融/政策',     region: 'cn',     type: '论坛', summary: '央行/监管高层出席，金融开放与资本市场改革定调。', tags: ['金融','政策','资本市场'] },
    { id: 'ind-2026-waic',  date: '2026-07-25', name: '世界人工智能大会 WAIC 2026（上海）',   category: '科技/AI',      region: 'cn',     type: '展会', summary: '大模型/具身智能/AI 基建主线，产业政策与算力需求风向。', tags: ['AI','算力','机器人'] },
    // —— 未来待开（2026-08 起）——
    { id: 'ind-2026-digital', date: '2026-08-20', name: '数字中国建设峰会 2026（福州）',      category: '科技/数字政府', region: 'cn',     type: '论坛', summary: '数据要素/政务数字化/信创主线。', tags: ['数据要素','信创','数字政府'] },
    { id: 'ind-2026-apple',   date: '2026-09-09', name: '苹果秋季发布会（预计）',            category: '科技/消费电子', region: 'us',     type: '发布会', summary: '新机与端侧 AI 功能，果链与消费电子景气观测。', tags: ['消费电子','果链','AI'] },
    { id: 'ind-2026-cift',    date: '2026-09-03', name: '中国国际服务贸易交易会 服贸会 2026（北京）', category: '贸易/消费', region: 'cn', type: '展会', summary: '服务贸易开放与跨境消费主题。', tags: ['贸易','消费'] },
    { id: 'ind-2026-nev',     date: '2026-10-15', name: '全国新能源汽车大会（预计）',         category: '汽车/新能源',  region: 'cn',     type: '会议', summary: '新能源车渗透率与出海节奏研判。', tags: ['新能源','汽车'] },
    { id: 'ind-2026-cie',     date: '2026-11-05', name: '中国国际进口博览会 进博会 2026（上海）', category: '贸易/消费', region: 'cn', type: '展会', summary: '进口与消费提振，外需与开放信号。', tags: ['贸易','消费'] },
    { id: 'ind-2026-wic',     date: '2026-11-19', name: '世界互联网大会 2026（乌镇）',        category: '科技/互联网',  region: 'cn',     type: '论坛', summary: '数字经济与 AI 治理议程。', tags: ['互联网','数字经济','AI治理'] },
    { id: 'ind-2026-airshow', date: '2026-11-10', name: '中国航展 珠海航展 2026',            category: '军工/航天',     region: 'cn',     type: '展会', summary: '航空装备与商业航天进展。', tags: ['军工','航天','商业航天'] },
    { id: 'ind-2026-cewc',    date: '2026-12-10', name: '中央经济工作会议（预计，12月）',      category: '宏观/政策',     region: 'cn',     type: '会议', summary: '定调来年经济工作总基调与政策空间。', tags: ['宏观','政策'] },
    { id: 'ind-2027-ces',     date: '2027-01-06', name: 'CES 2027（拉斯维加斯）',            category: '科技/消费电子', region: 'global', type: '展会', summary: '次年消费电子与 AI 终端趋势前瞻。', tags: ['AI','消费电子'] }
  ],

  // ============= 经济日历（未来 7-30 天即将发布的重要数据/事件） =============
  // 基准日：2026-07-16。type ∈ 中国 / 美国 / 全球；region 用于卡片着色。
  economicCalendar: [
    { id: 'cal-2026-07-20', date: '2026-07-20', event: '中国 LPR 报价', type: '中国', region: 'cn', note: '关注 1Y/5Y 是否调降' },
    { id: 'cal-2026-07-28', date: '2026-07-28', event: 'FOMC 议息会议(7/28-29)', type: '美国', region: 'us', note: '利率决议 + 点阵图' },
    { id: 'cal-2026-07-31', date: '2026-07-31', event: '中国 PMI 官方/财新', type: '中国', region: 'cn', note: '景气确认' },
    { id: 'cal-2026-08-01', date: '2026-08-01', event: '美国非农就业(7月)', type: '美国', region: 'us', note: '就业成色' },
    { id: 'cal-2026-08-12', date: '2026-08-12', event: '美国 CPI(7月)', type: '美国', region: 'us', note: '通胀粘性观测' },
    { id: 'cal-2026-08-15', date: '2026-08-15', event: '中国工业/社零/固投', type: '中国', region: 'cn', note: '月度经济数据' },
    { id: 'cal-2026-08-20', date: '2026-08-20', event: '中国 LPR 报价', type: '中国', region: 'cn', note: '月度利率窗口' }
  ],

  // 子类别展示顺序与中文标题（中国宏观 / 全球指标 共用 key）
  categoryOrder: ['增长', '通胀', '流动性', '外部环境'],
  categoryTitles: {
    '增长': '增长',
    '通胀': '通胀',
    '流动性': '流动性',
    '外部环境': '外部环境 / 景气'
  },

  // 时间范围选项（需求：近3月/6月/1年/3年/自定义）
  rangeOptions: [
    { key: '3m', label: '近3月' },
    { key: '6m', label: '近6月' },
    { key: '1y', label: '近1年' },
    { key: '3y', label: '近3年' },
    { key: 'custom', label: '自定义' }
  ]
};
