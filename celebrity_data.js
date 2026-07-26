// ============================================================================
// 名人言论数据（window.CELEBRITY_DATA）
// ----------------------------------------------------------------------------
// 说明：本文件为「3.2 财经名人言论记录」模块的**离线原型示例数据**。
//   本模块关注的是「名人最近说的方向性判断」（看多/看空/中性），而非单条经典语录；
//   故每位名人除 bio 外，额外有 stance（方向）与 stanceNote（近期方向性判断一句）。
//   - people : 预置名人库（含 李大霄/任泽平 等近期活跃的市场派与宏观派）
//   - quotes : 代表言论样本（原文 / 发布时间 / 来源平台 / 主题标签 / 立场）
// 真实环境应替换为：按名人列表从微博 / Twitter(X) / 公众号 RSS / 公开访谈
// 抓取并结构化后的数据（需求中的 IndexedDB 缓存可复用现有 localStorage 思路）。
// 用户对言论的「关联个股 / 收藏 / 补充主题标签 / 自建名人 / 自建言论」均通过
// localStorage 持久化（见 js/celebrity.js），不写回本文件。
// ============================================================================
window.CELEBRITY_DATA = {
  // 主题标签词表（业务规则规定）
  themeVocab: ['估值', '周期', '风控', '行业', '心态', '宏观'],

  people: [
    { id: 'buffett',  name: '沃伦·巴菲特', avatar: '🧔', bio: '伯克希尔·哈撒韦董事长，价值投资代表人物', tags: ['价值投资', '消费', '金融'], stance: '中性偏多', stanceNote: '长期看好自由现金流充沛的优质企业，强调"别人恐惧时贪婪"；对高估值保持警惕，不为宏观噪音所动。' },
    { id: 'munger',   name: '查理·芒格',   avatar: '👴', bio: '伯克希尔副董事长，多元思维模型倡导者', tags: ['多元思维', '逆向', '理性'], stance: '中性', stanceNote: '逆向思考、避免愚蠢，强调理性与安全边际；不预测宏观，把精力放在可理解的企业上。' },
    { id: 'duan',     name: '段永平',     avatar: '🎯', bio: '步步高创始人，OPPO/vivo 幕后，大道至简', tags: ['价值投资', '本分', '长期'], stance: '看多', stanceNote: '长期主义，只投看得懂、十年后大概率更好的公司；低估时敢于下注，不占便宜也就少踩坑。' },
    { id: 'linyuan',  name: '林园',       avatar: '💊', bio: '林园投资创始人，专注医药与消费垄断', tags: ['医药', '消费', '垄断'], stance: '看多', stanceNote: '看好医药消费垄断型资产，老龄化带来长期刚性需求，忽略短期波动、陪伴好生意。' },
    { id: 'danbin',   name: '但斌',       avatar: '🌊', bio: '东方港湾创始人，长期主义坚守者', tags: ['龙头', '白酒', '长期'], stance: '看多', stanceNote: '坚守白酒等龙头护城河，相信时间的复利会奖励有耐心的人；好公司值得长期持有。' },
    { id: 'lilu',     name: '李录',       avatar: '📚', bio: '喜马拉雅资本创始人，价值投资中国化推动者', tags: ['价值投资', '现代化', '理性'], stance: '中性偏多', stanceNote: '现代化进程中优质企业自由现金流折现才是锚，宏观噪音不该动摇长期判断。' },
    { id: 'zhangkun', name: '张坤',       avatar: '🏦', bio: '易方达基金经理，陪伴优质企业成长', tags: ['消费', '优质', '长期'], stance: '看多', stanceNote: '陪伴最优秀的企业，以合理价格买入并忍受波动，消费是穿越周期的好赛道。' },
    { id: 'lidaxiao', name: '李大霄',     avatar: '📈', bio: '前英大证券首席经济学家，以"钻石底/婴儿底"底部判断著称', tags: ['底部', '蓝筹', '估值'], stance: '看多', stanceNote: 'A股整体估值处历史较低区间，长期配置价值已凸显，优质蓝筹是"核心资产"；底部要敢于布局、看重股东回报。' },
    { id: 'renzeping', name: '任泽平',    avatar: '🌟', bio: '经济学家，泽平宏观创始人，曾任恒大研究院首席', tags: ['宏观', '政策', '结构'], stance: '中性偏多', stanceNote: '经济正筑底回升，结构性机会在科技自立与消费复苏，同时警惕外部扰动与债务风险。' }
  ],

  // 言论样本：content 原文 / date 发布时间 / platform 来源平台 / themeTags 主题标签
  // stockSymbols 为预置关联（演示联动），用户关联以 localStorage 覆盖优先
  quotes: [
    {
      id: 'cq1', personId: 'buffett', sentiment: '中性',
      content: '价格是你付出的，价值是你得到的。要在别人贪婪时恐惧，在别人恐惧时贪婪。',
      date: '2026-06-28', platform: '伯克希尔股东大会',
      themeTags: ['估值', '心态'], stockSymbols: [], favorited: false
    },
    {
      id: 'cq2', personId: 'munger', sentiment: '中性',
      content: '反过来想，总是反过来想。避免愚蠢比追求聪明更容易，也更重要。',
      date: '2026-06-15', platform: 'Daily Journal 年会',
      themeTags: ['风控', '心态'], stockSymbols: [], favorited: false
    },
    {
      id: 'cq3', personId: 'duan', sentiment: '利好',
      content: '买股票就是买公司。看不懂的生意不碰，知道它十年后大概率更好的才下手。',
      date: '2026-07-02', platform: '雪球访谈',
      themeTags: ['估值', '行业'], stockSymbols: ['002027.SZ'], favorited: false
    },
    {
      id: 'cq4', personId: 'linyuan', sentiment: '利好',
      content: '医药是长期朝阳行业，垄断性品种的需求只会随老龄化稳定增长，不用太在意短期波动。',
      date: '2026-05-30', platform: '公开演讲',
      themeTags: ['行业', '周期'], stockSymbols: [], favorited: false
    },
    {
      id: 'cq5', personId: 'danbin', sentiment: '利好',
      content: '真正的好公司值得长期持有，时间的复利会奖励有耐心的人。白酒龙头的护城河依然深厚。',
      date: '2026-06-20', platform: '公众号文章',
      themeTags: ['行业', '心态'], stockSymbols: ['000858.SZ'], favorited: false
    },
    {
      id: 'cq6', personId: 'lilu', sentiment: '中性',
      content: '现代化进程中，优质企业的自由现金流折现价值才是锚，宏观噪音不该动摇长期判断。',
      date: '2026-07-05', platform: '公开访谈',
      themeTags: ['宏观', '估值'], stockSymbols: [], favorited: false
    },
    {
      id: 'cq7', personId: 'zhangkun', sentiment: '利好',
      content: '陪伴最优秀的企业，以合理的价格买入并忍受波动，长期看回头都值得。',
      date: '2026-06-10', platform: '基金季报致投资者信',
      themeTags: ['心态', '估值'], stockSymbols: [], favorited: false
    },
    {
      id: 'cq8', personId: 'buffett', sentiment: '利好',
      content: '我们喜欢的生意是那种能躺着赚钱、几乎不需要再投入资本就能增长的生意。',
      date: '2026-05-22', platform: '伯克希尔股东大会',
      themeTags: ['行业', '估值'], stockSymbols: [], favorited: false
    },
    {
      id: 'cq9', personId: 'duan', sentiment: '中性',
      content: '本分就是做对的事，并把事情做对。投资上不占便宜，也就少踩坑。',
      date: '2026-07-08', platform: '雪球',
      themeTags: ['风控', '心态'], stockSymbols: [], favorited: false
    },
    {
      id: 'cq10', personId: 'munger', sentiment: '中性',
      content: '宏观是我们必须接受的，微观才是我们能有所作为的。把精力放在可理解的企业上。',
      date: '2026-06-03', platform: 'Daily Journal 年会',
      themeTags: ['宏观', '风控'], stockSymbols: [], favorited: false
    },
    {
      id: 'cq11', personId: 'lilu', sentiment: '利好',
      content: '周期无法精确预测，但估值的极端区域可以用常识判断。便宜时敢于下注，贵时懂得等待。',
      date: '2026-05-18', platform: '公开演讲',
      themeTags: ['周期', '估值'], stockSymbols: [], favorited: false
    },
    {
      id: 'cq12', personId: 'zhangkun', sentiment: '利好',
      content: '消费是穿越周期的好赛道，龙头的渠道与品牌壁垒短期难以被颠覆。',
      date: '2026-07-11', platform: '基金访谈',
      themeTags: ['行业', '周期'], stockSymbols: [], favorited: false
    },

    // —— 李大霄：A股底部派，近期方向性判断（看多，强调低位配置价值）——
    {
      id: 'cq13', personId: 'lidaxiao', sentiment: '利好',
      content: '当下A股整体估值处于历史较低区间，优质蓝筹的长期配置价值已经凸显，是"好价格买好公司"的时机。',
      date: '2026-07-10', platform: '公开路演',
      themeTags: ['估值', '行业'], stockSymbols: [], favorited: false
    },
    {
      id: 'cq14', personId: 'lidaxiao', sentiment: '利好',
      content: '我反复说，底部不是一天走出来的，但方向是对的——核心资产终会被重新定价，低位要敢于布局。',
      date: '2026-06-25', platform: '微博',
      themeTags: ['心态', '估值'], stockSymbols: [], favorited: false
    },
    {
      id: 'cq15', personId: 'lidaxiao', sentiment: '中性',
      content: '分红率提升、回购增多是市场成熟信号；低位更要看重股东回报，而不是追涨杀跌。',
      date: '2026-07-18', platform: '公开访谈',
      themeTags: ['周期', '风控'], stockSymbols: [], favorited: false
    },

    // —— 任泽平：泽平宏观，近期方向性判断（中性偏多，结构性机会）——
    {
      id: 'cq16', personId: 'renzeping', sentiment: '利好',
      content: '经济正从底部温和复苏，财政加力、地产逐步止跌回稳，下半年结构性机会大于系统性风险。',
      date: '2026-07-12', platform: '泽平宏观',
      themeTags: ['宏观', '政策'], stockSymbols: [], favorited: false
    },
    {
      id: 'cq17', personId: 'renzeping', sentiment: '利好',
      content: '新质生产力与科技自立是中期主线，AI、半导体、高端制造有望跑出结构性行情。',
      date: '2026-06-30', platform: '公众号',
      themeTags: ['行业', '宏观'], stockSymbols: [], favorited: false
    },
    {
      id: 'cq18', personId: 'renzeping', sentiment: '中性',
      content: '消费复苏斜率偏缓，居民资产负债表仍需时间修复；机会在细分龙头与出海链。',
      date: '2026-07-05', platform: '公开演讲',
      themeTags: ['消费', '周期'], stockSymbols: [], favorited: false
    }
  ]
};
