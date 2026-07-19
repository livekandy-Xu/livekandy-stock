// ============= 个股舆论面 · 代表样本数据 =============
// 注意：本文件为「代表样本数据」，用于离线原型演示。
// 生产环境应由财经媒体/社媒/券商研报接口按 spec 3.1~3.5 自动抓取并实时更新（见业务规则）。
// 结构：window.OPINION_DATA[symbol] = { sentiment, news, reports, heat, events, celebrity_quotes }
//   sentiment : { level:'乐观'|'中性'|'悲观', score:0-100, trend:[近30天0-100] }
//   news      : [{ title, source, summary, time, sentiment:'利好'|'利空'|'中性' }]
//   reports   : [{ title, broker, rating:'买入'|'增持'|'中性'|'减持'|'卖出', target_price, date, summary }]
//   heat      : { xueqiu:[30], guba:[30], anomalies:[异常放量日索引(0-29)] }
//   events    : [{ date, type:'财务造假'|'高管变动'|'重大合同'|'监管'|'业绩', title, severity:'high'|'mid' }]
//   celebrity_quotes : [{ name, title, quote, date, sentiment:'利好'|'利空'|'中性' }]  // 来自 3.2 名人模块关联
(function () {
  // 生成确定性代表序列，避免手写 30 个数字出错
  function genTrend(start, end, wobble, n) {
    n = n || 30; var a = [];
    for (var i = 0; i < n; i++) {
      var t = i / (n - 1);
      var v = start + (end - start) * t + Math.sin(i * 1.3) * wobble;
      a.push(Math.round(Math.max(2, Math.min(98, v))));
    }
    return a;
  }
  function genHeat(base, amp, n) {
    n = n || 30; var a = [];
    for (var i = 0; i < n; i++) {
      var spike = (i % 9 === 0) ? amp : 0;
      var v = base + Math.sin(i * 0.7) * amp * 0.4 + spike + (i % 13 === 5 ? amp * 0.6 : 0);
      a.push(Math.round(Math.max(5, v)));
    }
    return a;
  }

  var D = {};

  // ---------- 分众传媒 002027.SZ ----------
  D['002027.SZ'] = {
    sentiment: { level: '中性', score: 58, trend: genTrend(48, 62, 9) },
    news: [
      { title: '分众传媒拟回购股份用于员工激励，金额不超过 5 亿元', source: '上海证券报', summary: '公司公告拟以集中竞价方式回购，彰显管理层对长期价值的信心，市场解读偏正面。', time: '2026-07-12', sentiment: '利好' },
      { title: '梯媒行业二季度刊例价企稳，头部集中度继续提升', source: '华尔街见闻', summary: '多家调研显示楼宇媒体刊例价环比止跌，分众作为龙头受益于格局优化。', time: '2026-07-09', sentiment: '利好' },
      { title: '部分机构担忧宏观广告预算收缩拖累业绩弹性', source: '财联社', summary: '有卖方提示若消费复苏不及预期，客户投放意愿或减弱，短期业绩存在波动。', time: '2026-07-05', sentiment: '利空' },
      { title: '分众传媒获纳入某红利低波指数样本', source: '中证指数', summary: '被动资金潜在流入，对估值形成边际支撑。', time: '2026-06-28', sentiment: '中性' },
      { title: '海外点位扩张进度低于此前指引', source: '第一财经', summary: '韩国/东南亚点位投放节奏放缓，海外收入占比提升速度待观察。', time: '2026-06-20', sentiment: '利空' },
      { title: '公司回应媒体关于数据合规的问询', source: '界面新闻', summary: '管理层称业务数据使用均符合监管要求，未收到监管函。', time: '2026-06-15', sentiment: '中性' }
    ],
    reports: [
      { title: '分众传媒：楼宇媒体龙头，盈利韧性显现', broker: '中信证券', rating: '买入', target_price: 7.2, date: '2026-07-10', summary: '维持买入评级，看好刊例价修复与成本管控带来的利润率改善，股息率具吸引力。' },
      { title: '分众传媒半年报前瞻：拐点临近但需耐心', broker: '中金公司', rating: '增持', target_price: 6.8, date: '2026-06-30', summary: '上调至增持，认为最差时刻已过，但宏观复苏斜率决定弹性，建议逢低布局。' },
      { title: '分众传媒：短期扰动不改长期价值', broker: '国泰君安', rating: '中性', target_price: 6.0, date: '2026-06-18', summary: '中性评级，估值已反映部分乐观预期，等待更明确的基本面催化。' }
    ],
    heat: { xueqiu: genHeat(280, 120), guba: genHeat(420, 160), anomalies: [9, 18, 26] },
    events: [
      { date: '2026-07-12', type: '重大合同', title: '公布股份回购方案（≤5亿元）', severity: 'mid' },
      { date: '2026-06-20', type: '业绩', title: '海外扩张进度低于指引', severity: 'mid' }
    ],
    celebrity_quotes: [
      { name: '某价值派投资人（示例）', title: '长期持有者', quote: '分众的生意模式简单，楼宇点位有护城河，当前价格的安全边际让我愿意慢慢买。', date: '2026-07-08', sentiment: '利好' },
      { name: '某消费行业分析师（示例）', title: '跟踪卖方', quote: '广告是强周期，别把周期复苏当成长，仓位要留有余地。', date: '2026-06-25', sentiment: '中性' }
    ]
  };

  // ---------- 中国平安 601318.SH ----------
  D['601318.SH'] = {
    sentiment: { level: '乐观', score: 68, trend: genTrend(55, 72, 7) },
    news: [
      { title: '中国平安上半年新业务价值预计双位数增长', source: '证券时报', summary: '寿险改革显效，代理人产能提升，NBV 增速超市场预期。', time: '2026-07-11', sentiment: '利好' },
      { title: '平安拟提升分红比例，股息率重回 5% 以上', source: '财新', summary: '管理层强调股东回报，分红政策连续性增强长期吸引力。', time: '2026-07-07', sentiment: '利好' },
      { title: '偿付能力充足率保持稳定，风险综合评级稳健', source: '中国银行保险报', summary: '核心偿付能力充足，监管指标无忧。', time: '2026-06-29', sentiment: '中性' },
      { title: '权益市场波动或拖累投资收益', source: '经济观察报', summary: '二季度权益市场震荡，短期投资收益承压，但配置趋于稳健。', time: '2026-06-22', sentiment: '利空' },
      { title: '平安好医生并表后协同效应初显', source: '21世纪经济报道', summary: '医疗生态闭环推进，对估值重估有潜在帮助。', time: '2026-06-14', sentiment: '利好' }
    ],
    reports: [
      { title: '中国平安：寿险改革兑现，价值重估开启', broker: '华泰证券', rating: '买入', target_price: 62.0, date: '2026-07-09', summary: '维持买入，NBV 超预期 + 高股息，估值仍处历史低位。' },
      { title: '中国平安：资负两端改善，攻守兼备', broker: '招商证券', rating: '买入', target_price: 58.0, date: '2026-06-28', summary: '买入评级，利差损担忧缓解，股息提供安全垫。' },
      { title: '中国平安：等待权益市场回暖进一步催化', broker: '申万宏源', rating: '增持', target_price: 55.0, date: '2026-06-16', summary: '增持，基本面扎实但弹性依赖市场Beta。' }
    ],
    heat: { xueqiu: genHeat(320, 140), guba: genHeat(380, 150), anomalies: [8, 17, 24] },
    events: [
      { date: '2026-07-07', type: '业绩', title: '提升分红比例公告', severity: 'mid' },
      { date: '2026-06-29', type: '监管', title: '偿付能力评级稳健披露', severity: 'mid' }
    ],
    celebrity_quotes: [
      { name: '某险资配置负责人（示例）', title: '长期机构', quote: '低估值 + 高股息 + 改革兑现，平安是组合里少有的压舱石。', date: '2026-07-06', sentiment: '利好' },
      { name: '某雪球大V（示例）', title: '个人投资者', quote: '拿着收息就行，别指望它变成长股，预期管理好就不慌。', date: '2026-06-30', sentiment: '中性' }
    ]
  };

  // ---------- 阳光电源 300274.SZ ----------
  D['300274.SZ'] = {
    sentiment: { level: '中性', score: 54, trend: genTrend(62, 50, 10) },
    news: [
      { title: '阳光电源海外储能订单创新高，欧美出货提速', source: '光伏资讯', summary: '储能系统海外需求旺盛，公司凭借渠道与品牌斩获大单。', time: '2026-07-10', sentiment: '利好' },
      { title: '光伏产业链价格继续下行，逆变器竞争加剧', source: 'SOLARZOOM', summary: '行业产能过剩未根本缓解，价格战或压缩盈利空间。', time: '2026-07-04', sentiment: '利空' },
      { title: '公司回应美国关税政策影响的问询', source: '第一财经', summary: '称已在东南亚布局产能以对冲，直接影响可控。', time: '2026-06-26', sentiment: '中性' },
      { title: '机构下调今明年盈利预测，维持谨慎', source: 'Wind', summary: '部分卖方基于毛利率压力下调 EPS 预期，但长期仍看好储能。', time: '2026-06-19', sentiment: '利空' },
      { title: '与某央企签框架采购协议', source: '证券时报', summary: '国内大储订单落地，对收入确认形成支撑。', time: '2026-06-12', sentiment: '利好' }
    ],
    reports: [
      { title: '阳光电源：储能放量对冲光伏波动', broker: '东吴证券', rating: '买入', target_price: 135.0, date: '2026-07-08', summary: '买入，储能高景气延续，全球化能力构成核心壁垒。' },
      { title: '阳光电源：盈利 Quality 待观察', broker: '广发证券', rating: '增持', target_price: 120.0, date: '2026-06-25', summary: '增持，增长确定但毛利率是核心变量，关注价格战。' },
      { title: '阳光电源：竞争加剧，短期谨慎', broker: '天风证券', rating: '中性', target_price: 110.0, date: '2026-06-13', summary: '中性，估值已不便宜，等待更优风险收益比。' }
    ],
    heat: { xueqiu: genHeat(360, 170), guba: genHeat(300, 130), anomalies: [10, 19, 27] },
    events: [
      { date: '2026-07-04', type: '业绩', title: '产业链降价引发盈利担忧', severity: 'mid' },
      { date: '2026-06-12', type: '重大合同', title: '央企框架采购协议', severity: 'mid' }
    ],
    celebrity_quotes: [
      { name: '某新能源研究员（示例）', title: '行业专家', quote: '储能是未来三年最确定的赛道之一，阳光的海外执行力是关键。', date: '2026-07-05', sentiment: '利好' },
      { name: '某趋势交易者（示例）', title: '个人投资者', quote: '波动太大，我是做波段，不拿长线。', date: '2026-06-22', sentiment: '中性' }
    ]
  };

  // ---------- 比亚迪 002594.SZ ----------
  D['002594.SZ'] = {
    sentiment: { level: '乐观', score: 72, trend: genTrend(60, 78, 8) },
    news: [
      { title: '比亚迪上半年销量同比增长超 30%，海外占比提升', source: '证券时报', summary: '规模化优势巩固，高端化与出海双轮驱动。', time: '2026-07-13', sentiment: '利好' },
      { title: '腾势/仰望高端品牌交付量创新高', source: '36氪', summary: '品牌向上突破兑现，单车均价与毛利改善。', time: '2026-07-08', sentiment: '利好' },
      { title: '欧盟反补贴关税终裁落地，影响可控', source: '路透中文', summary: '公司本地化建厂对冲，长期出海逻辑未被破坏。', time: '2026-06-27', sentiment: '中性' },
      { title: '价格战再起，部分车型终端优惠扩大', source: '汽车之家', summary: '行业竞争白热化，短期或压制利润率。', time: '2026-06-21', sentiment: '利空' },
      { title: '固态电池中试进展传闻引关注', source: '财联社', summary: '技术迭代预期升温，但量产时点仍需验证。', time: '2026-06-15', sentiment: '利好' }
    ],
    reports: [
      { title: '比亚迪：全球车企标杆，盈利拐点确认', broker: '中金公司', rating: '买入', target_price: 420.0, date: '2026-07-11', summary: '买入，规模+技术+出海三重优势，估值具上行空间。' },
      { title: '比亚迪：高端化兑现，维持推荐', broker: '中信建投', rating: '买入', target_price: 400.0, date: '2026-06-29', summary: '买入，高端品牌放量是核心催化。' },
      { title: '比亚迪：估值反映充分乐观', broker: '瑞银证券', rating: '中性', target_price: 350.0, date: '2026-06-17', summary: '中性，短期涨幅较大，建议等待回调。' }
    ],
    heat: { xueqiu: genHeat(520, 200), guba: genHeat(480, 190), anomalies: [6, 15, 23, 28] },
    events: [
      { date: '2026-07-13', type: '业绩', title: '上半年销量高增', severity: 'mid' },
      { date: '2026-06-27', type: '监管', title: '欧盟关税终裁', severity: 'mid' }
    ],
    celebrity_quotes: [
      { name: '某科技投资人（示例）', title: '长期多头', quote: '比亚迪是中国制造升级的缩影，我把它当核心持仓。', date: '2026-07-09', sentiment: '利好' },
      { name: '某价值派投资人（示例）', title: '谨慎派', quote: '好公司也要好价格，现在不便宜，我等回调。', date: '2026-06-28', sentiment: '中性' }
    ]
  };

  // ---------- 伊利股份 600887.SH ----------
  D['600887.SH'] = {
    sentiment: { level: '中性', score: 56, trend: genTrend(52, 60, 6) },
    news: [
      { title: '伊利液态奶动销回暖，高端白奶占比提升', source: '食品饮料观察', summary: '消费弱复苏下份额稳固，结构升级贡献毛利。', time: '2026-07-09', sentiment: '利好' },
      { title: '原奶价格低位运行，成本端利好延续', source: '农业农村部', summary: '上游过剩致奶价低迷，乳企毛利率受益。', time: '2026-06-30', sentiment: '利好' },
      { title: '奶粉业务仍承压，人口结构拖累需求', source: 'Euromonitor', summary: '出生率下行压制婴幼儿配方奶粉，板块修复缓慢。', time: '2026-06-23', sentiment: '利空' },
      { title: '伊利中期分红方案获股东大会通过', source: '上海证券报', summary: '高分红策略延续，稳定股东预期。', time: '2026-06-18', sentiment: '中性' }
    ],
    reports: [
      { title: '伊利股份：确定性消费龙头，股息护航', broker: '海通证券', rating: '买入', target_price: 32.0, date: '2026-07-07', summary: '买入，稳健现金流 + 高分红，适合底仓配置。' },
      { title: '伊利股份：等待需求更强复苏', broker: '兴业证券', rating: '增持', target_price: 30.0, date: '2026-06-26', summary: '增持，基本面稳健但弹性有限。' }
    ],
    heat: { xueqiu: genHeat(180, 80), guba: genHeat(240, 100), anomalies: [11, 20] },
    events: [
      { date: '2026-06-18', type: '业绩', title: '中期分红通过', severity: 'mid' }
    ],
    celebrity_quotes: [
      { name: '某消费基金经理（示例）', title: '机构', quote: '伊利是弱市里的防御选择，分红比故事重要。', date: '2026-07-02', sentiment: '利好' }
    ]
  };

  // ---------- 阿里巴巴 09988.HK ----------
  D['09988.HK'] = {
    sentiment: { level: '乐观', score: 64, trend: genTrend(50, 70, 9) },
    news: [
      { title: '阿里云收入加速，AI 相关需求强劲', source: '晚点LatePost', summary: '云业务重回高增长，AI 推理调用量翻倍，估值重估逻辑强化。', time: '2026-07-12', sentiment: '利好' },
      { title: '淘宝天猫 GMV 增速企稳，即时零售补位', source: '36氪', summary: '核心电商韧性显现，新业务减亏推进。', time: '2026-07-06', sentiment: '利好' },
      { title: '减持传闻引发波动，公司回购对冲', source: '彭博', summary: '大股东持仓变动预期扰动股价，但大额回购提供支撑。', time: '2026-06-25', sentiment: '利空' },
      { title: '监管环境边际缓和，平台企业预期改善', source: '财新', summary: '政策基调转向支持平台经济健康发展。', time: '2026-06-16', sentiment: '利好' }
    ],
    reports: [
      { title: '阿里巴巴：云 + AI 重估开启', broker: '摩根士丹利', rating: '增持', target_price: 120.0, date: '2026-07-10', summary: '增持，Cloud AI 是核心催化，估值仍低于美股云 peers。' },
      { title: '阿里巴巴：回购托底，耐心持有', broker: '高盛', rating: '买入', target_price: 115.0, date: '2026-06-30', summary: '买入，强劲现金流支撑回购，下行有保护。' }
    ],
    heat: { xueqiu: genHeat(300, 150), guba: genHeat(260, 120), anomalies: [9, 18, 25] },
    events: [
      { date: '2026-07-12', type: '业绩', title: '阿里云 AI 需求强劲', severity: 'mid' },
      { date: '2026-06-25', type: '监管', title: '减持传闻扰动', severity: 'mid' }
    ],
    celebrity_quotes: [
      { name: '某中概观察者（示例）', title: '个人投资者', quote: '阿里是被错杀的优质资产，云业务起来就是拐点。', date: '2026-07-04', sentiment: '利好' }
    ]
  };

  if (typeof window !== 'undefined') window.OPINION_DATA = D;
  if (typeof module !== 'undefined' && module.exports) module.exports = D;
})();
