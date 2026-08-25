// ============= 巴菲特指数（美股：Wilshire 5000 总市值 / 美国GDP）数据层 =============
// 口径：美股总市值（Wilshire 5000 全市场指数总市值）÷ 美国名义GDP，年度均值。
// 数据性质：基于公开报道整理的代表性年度数据（Longtermtrends / Current Market Valuation 等公开来源逐年披露），
//           用于原型演示；正式上线需以 FRED（WILL5000INDCAPL ÷ GDP）官方序列为准。
//           akshare 无 Wilshire 总市值 / 美国 GDP 官方序列，故以年度快照兜底，未做实时点。
// 暴露方式：window.BUFFETT_US_DATA（与 buffett_data.js 同模式）。
window.BUFFETT_US_DATA = {
  meta: {
    name: '巴菲特指数 · 美股（Wilshire 5000 / GDP）',
    note: '美股口径：Wilshire 5000 全市场指数总市值 ÷ 美国名义GDP（年度均值）。' +
          '阈值参考巴菲特原意与市场惯例：<50% 深度低估、75%–90% 合理、100%–120% 偏高/泡沫、>120% 严重泡沫。' +
          '美股该比值长期高于 100%（2000 年科网泡沫、2021 年流动性牛市均一度 >200%），与 A股结构不同，仅供跨市场对照。' +
          '数据源于公开报道整理（Longtermtrends.net / Current Market Valuation 等逐年披露），用于原型演示；正式上线以 FRED 官方序列为准。' +
      '当前读数采用 2025 年度快照（非实时）：无可靠免费实时源（akshare 无 Wilshire 总市值/GDP 官方序列，FRED 需 API key 且 GDP 季度滞后），以最新年度值兜底，不冒充实时。',
    source: '公开报道整理（Longtermtrends.net / Current Market Valuation「Buffett indicator」年度披露）；GDP 为美国名义GDP（BEA）',
    calibre: '美股口径（Wilshire 5000 全市场总市值 ÷ 美国名义GDP）',
    us: true,
    unit: '万亿美元',
    mcapLabel: '估算美股总市值'
  },
  // 15 个年度（2011–2025）
  years: [2011, 2012, 2013, 2014, 2015, 2016, 2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025],
  // 巴菲特指数（年度均值，%）。Wilshire 5000 总市值 / 美国名义GDP。2021 为流动性牛市峰值，2022 为加息熊市回落。
  ratio: [95, 110, 128, 135, 114, 137, 152, 148, 167, 185, 206, 170, 185, 196, 198],
  // 美国名义GDP（万亿美元，当年价，BEA 公开数据）。
  gdp: [15.5, 16.2, 16.8, 17.5, 18.2, 18.7, 19.5, 20.5, 21.4, 21, 23, 25.5, 27.4, 29.2, 30.5],
  // 关键历史极值（标注用，非逐年度）
  extremes: [
    { year: 2000, ratio: 140, note: '科网泡沫峰值（估值极端）' },
    { year: 2009, ratio: 50, note: '金融危机谷底（严重低估）' },
    { year: 2021, ratio: 206, note: '疫情后流动性牛市顶部' }
  ],
  // 阈值线（%）与区域带（用于图表着色与解读）
  thresholds: [
    { v: 50, label: '50% 深度低估' },
    { v: 75, label: '75% 合理下沿' },
    { v: 90, label: '90% 合理上沿' },
    { v: 100, label: '100% 偏高' },
    { v: 120, label: '120% 泡沫' }
  ],
  zones: [
    { from: 0, to: 50, cls: 'buffett-zone-low', label: '深度低估' },
    { from: 75, to: 90, cls: 'buffett-zone-fair', label: '合理区间' },
    { from: 120, to: 250, cls: 'buffett-zone-bubble', label: '严重泡沫' }
  ],
  // 美股比值长期 >100%，图纵坐标放大到 220 以便容纳
  chartMax: 220,
  chartTicks: [0, 50, 100, 150, 200],
  // 方案 B：当前读数采用 2025 年度快照（非实时），不冒充实时接口。
  // 值取自既有 2025 年度点（ratio 198 / gdp 30.5），无编造；chartPoint:false 避免与已有 2025 年度点重复成双点。
  current: { ratio: 198, gdp: 30.5, date: '2025 年度', realtime: false, chartPoint: false }
  // 后续可接 FRED（WILL5000INDCAPL ÷ GDP）刷新为真实实时点。
};
