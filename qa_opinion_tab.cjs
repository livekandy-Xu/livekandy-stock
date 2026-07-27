// 情绪面（合并原「情绪面」+「舆论面」）独立回归测试
// 验证：Tab 注册(合并后仅 4 个,无舆论面) / 综合情绪评分 / 雷达+多维分解 / 热度总览 /
//       新闻手动标注 / 研报 / 舆论事件 / 关联名人言论 / 无数据优雅降级。
const fs = require('fs');
const vm = require('vm');

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('  ✅ ' + name); }
  else { fail++; console.log('  ❌ ' + name + (extra ? '  → ' + extra : '')); }
}

const realSrc = fs.readFileSync('real_data.js', 'utf8');
const m = realSrc.match(/const REAL_STOCK_DATA = (\[[\s\S]*\]);/);
if (!m) { console.log('❌ 无法解析 REAL_STOCK_DATA'); process.exit(1); }
const REAL = JSON.parse(m[1]);

const opSrc = fs.readFileSync('opinion_data.js', 'utf8');
const detailSrc = fs.readFileSync('js/detail.js', 'utf8');
const panelsSrc = fs.readFileSync('js/panels.js','utf8') + fs.readFileSync('js/panels_tech.js','utf8') + fs.readFileSync('js/panels_fund.js','utf8') + fs.readFileSync('js/panels_sent.js','utf8');
const heatSrc = fs.readFileSync('heat_data.js', 'utf8');
const socialSrc = fs.readFileSync('social_data.js', 'utf8');

const pane = { _h: '', set innerHTML(v) { this._h = v; }, get innerHTML() { return this._h; } };
const ctx = {
  console, Math, Date, JSON, parseInt, parseFloat, isNaN, Array, Object, String, Number,
  window: null,
  document: { getElementById: id => id === 'tab-sent' ? pane : null },
  allStocks: [], currentStockId: null, saveSettings: () => {},
  renderSidebar: () => {}, renderStockList: () => {}, renderTechPanel: () => {},
  renderFundamentalPanel: () => {}, renderSentimentPanel: () => {}, updateCalculations: () => {},
  fetchFullData: () => {}, refreshAllStockData: () => {},
  getBuyJudge: () => ({ text: '', cls: '' }), getSellJudge: () => ({ text: '', cls: '' }),
  getArbSpacePct: () => null, formatMarketCap: () => '', switchDetailTab: () => {}
};
ctx.window = ctx; // opinion_data.js 通过 window.OPINION_DATA 暴露；window===ctx 使其落到 ctx 全局
vm.createContext(ctx);
vm.runInContext(detailSrc, ctx);
vm.runInContext(panelsSrc, ctx);
vm.runInContext(opSrc, ctx);
vm.runInContext(heatSrc, ctx);
vm.runInContext(socialSrc, ctx);

function find(sym) { const r = REAL.find(x => x.symbol === sym); const s = Object.assign({}, r); s.id = r.id; return s; }
function count(s, sub) { return s.split(sub).length - 1; }

console.log('=== 用例1：OPINION_DATA 加载 & Tab 注册（合并后仅 4 个 Tab）===');
check('OPINION_DATA 已加载且有 6 只样本股', ctx.OPINION_DATA && Object.keys(ctx.OPINION_DATA).length === 6, Object.keys(ctx.OPINION_DATA || {}).length + ' 只');
const bar = ctx.renderDetailTabBar('sent');
check('Tab 栏含「情绪面」按钮', bar.indexOf('情绪面') >= 0);
check('Tab 栏不再含「舆论面」按钮', bar.indexOf('舆论面') < 0);
check('Tab 注册仅 4 个（买卖测算/技术面/基本面/情绪面）', count(bar, 'detail-tab-btn') === 4, count(bar, 'detail-tab-btn') + ' 个');

console.log('=== 用例2：分众传媒(有数据) 情绪面渲染 ===');
const fenz = find('002027.SZ');
ctx.allStocks = [fenz]; ctx.currentStockId = fenz.id;
pane._h = ''; ctx.renderSentimentPanel(fenz);
const html = pane._h;
check('渲染「情绪概览」', html.indexOf('情绪概览') >= 0);
check('含综合情绪 score（sent-score-big）', /\bsent-score-big\b/.test(html));
check('含「市场情绪 · 多维度雷达」', html.indexOf('市场情绪 · 多维度雷达') >= 0);
check('雷达含 svg', html.indexOf('sent-radar-svg') >= 0);
check('含多维分解 chips', html.indexOf('sent-dim-chips') >= 0);
check('含「热度总览」', html.indexOf('热度总览') >= 0);
check('热度含雪球/股吧两条趋势', html.indexOf('雪球帖子量') >= 0 && html.indexOf('股吧帖子量') >= 0);
check('热度含异常放量日标注', html.indexOf('异常放量日') >= 0);
const od = ctx.OPINION_DATA['002027.SZ'];
const newsCount = count(html, 'op-news-item');
check('新闻列表条数 = ' + od.news.length, newsCount === od.news.length, '实际 ' + newsCount);
check('新闻含可手动标注按钮(利好/利空/中性)', html.indexOf('op-mark-btn') >= 0);
check('渲染「研报摘要」', html.indexOf('研报摘要') >= 0);
check('研报含评级(买入)', html.indexOf('买入') >= 0);
check('研报含目标价', html.indexOf('目标价') >= 0);
check('渲染「舆论事件标注」', html.indexOf('舆论事件标注') >= 0);
check('舆论事件含红色高危样式(op-ev-high/mid)', /op-ev-(high|mid)/.test(html));
check('渲染「关联名人言论」', html.indexOf('关联名人言论') >= 0);
check('名人言论标注来自名人模块', html.indexOf('来自名人模块') >= 0);

console.log('=== 用例3：手动标注影响「用户个人判断」子指标 ===');
check('初始用户个人判断=暂无手动标注', html.indexOf('暂无手动标注') >= 0);
ctx.markNewsSentiment('002027.SZ', 0, '利好'); // 标记第1条(时间倒序后 idx0)为利好
const html2 = pane._h;
check('标注后「用户个人判断」不再是无标注', html2.indexOf('暂无手动标注') < 0);
check('标注利好后显示「偏乐观」', html2.indexOf('偏乐观') >= 0, '截取: ' + (html2.match(/用户个人判断<\/div><div class="op-judge[^"]*">([^<]+)</) || ['', '(无)'])[1]);
ctx.markNewsSentiment('002027.SZ', 1, '利空');
const html3 = pane._h;
check('利好+利空 后「用户个人判断」=中性', html3.indexOf('中性') >= 0);
ctx.markNewsSentiment('002027.SZ', 0, '利好'); // toggle off
const html4 = pane._h;
check('取消利好仅剩利空 →「用户个人判断」=偏悲观', html4.indexOf('偏悲观') >= 0);

console.log('=== 用例4：无数据股票优雅降级（合成空股，无 OPINION_DATA/HEAT_DATA）===');
const emptyStock = { symbol: '000000.SZ', name: '空数据测试股', price_history: null, news: [], opinion: null };
pane._h = ''; ctx.renderSentimentPanel(emptyStock);
check('完全无数据股渲染降级占位(待接入)', pane._h.indexOf('待接入') >= 0);

console.log('=== 用例4b：热度总览真实数据接入校验（东财人气榜 + 历史日K）===');
const byl = find('002594.SZ'); // 比亚迪：有 HEAT_DATA 真实成交量/换手率 + 人气榜
pane._h = ''; ctx.renderSentimentPanel(byl);
check('热度总览标注真实数据来源(东财)', pane._h.indexOf('真实数据·东财') >= 0);
check('展示真实成交活跃度趋势(换手率)', pane._h.indexOf('成交活跃度（换手率%）') >= 0 && pane._h.indexOf('东财·真实') >= 0);
check('展示真实成交量趋势(A股=手)', pane._h.indexOf('成交量趋势（手）') >= 0);
check('展示真实异常放量日(或近30日无异常)', pane._h.indexOf('异常放量日') >= 0 || pane._h.indexOf('近30日无异常放量') >= 0);
const zy = find('300274.SZ'); // 阳光电源：HEAT_DATA 缺成交量快照(待接入)，但 OPINION_DATA 有样本
pane._h = ''; ctx.renderSentimentPanel(zy);
check('缺真实快照股仍渲染(待接入/样本共存)', pane._h.indexOf('热度总览') >= 0 && (pane._h.indexOf('待接入') >= 0 || pane._h.indexOf('样本') >= 0));

console.log('=== 用例4c：异常放量日实时计算 + 港股单位 + 排名诚实降级 ===');
const ths = find('300033.SZ'); // 同花顺：volTrend 早期有显著放量尖峰
pane._h = ''; ctx.renderSentimentPanel(ths);
// computeVolumeAnomalies 应对 300033 的 D11/D12 尖峰给出具体日期（非恒为空）
check('异常放量日实时计算并标出具体日(同花顺 D11/D12)', /异常放量日[\s\S]{0,160}?(D11|D12)/.test(pane._h), '截取: ' + (pane._h.match(/异常放量日[\s\S]{0,200}/) || [''])[0].replace(/\n/g, ' '));
const hk = find('09988.HK'); // 阿里巴巴：港股成交量单位为"股"非"手"
pane._h = ''; ctx.renderSentimentPanel(hk);
check('港股成交量单位标注为"股"', pane._h.indexOf('成交量趋势（股）') >= 0);
check('港股无榜单排名诚实标注(非数据缺失话术)', pane._h.indexOf('未进入东财人气榜 TOP') >= 0);
const pa = find('601318.SH'); // 中国平安：真实成交量在，但人气榜排名缺失
pane._h = ''; ctx.renderSentimentPanel(pa);
check('有成交量的股仍展示成交活跃度(平安)', pane._h.indexOf('成交活跃度（换手率%）') >= 0 && pane._h.indexOf('成交量趋势（手）') >= 0);
check('排名缺失时诚实降级(平安·未进入TOP)', pane._h.indexOf('未进入东财人气榜 TOP') >= 0);

console.log('=== 用例5：比亚迪/中国平安/阳光电源 合并后均有完整情绪面数据 ===');
['002594.SZ', '601318.SH', '300274.SZ'].forEach(sym => {
  const s = find(sym);
  pane._h = ''; ctx.renderSentimentPanel(s);
  check(sym + ' 渲染含 情绪概览+雷达+热度+新闻+研报+事件+名人',
    pane._h.indexOf('情绪概览') >= 0 && pane._h.indexOf('sent-radar-svg') >= 0 &&
    pane._h.indexOf('热度总览') >= 0 && pane._h.indexOf('相关新闻') >= 0 &&
    pane._h.indexOf('研报摘要') >= 0 && pane._h.indexOf('舆论事件标注') >= 0 &&
    pane._h.indexOf('关联名人言论') >= 0);
});

console.log('=== 用例6：社媒平台(小红书/抖音/百度) 待接入骨架 + 真实快照点亮 ===');
// 6a: 无社交数据时三张卡均渲染诚实「待接入」
pane._h = ''; ctx.renderSentimentPanel(byl); // byl = 比亚迪
check('热度总览含「小红书 讨论热度」卡', pane._h.indexOf('小红书 讨论热度') >= 0);
check('热度总览含「抖音 讨论热度」卡', pane._h.indexOf('抖音 讨论热度') >= 0);
check('热度总览含「百度 讨论热度」卡', pane._h.indexOf('百度 讨论热度') >= 0);
check('三张卡均标注「待接入」(无免费接口)', count(pane._h, '待接入') >= 3, '待接入出现 ' + count(pane._h, '待接入') + ' 次');
check('待接入说明点出百度屏蔽金融词/小红书抖音反爬', pane._h.indexOf('百度指数明确屏蔽金融类关键词') >= 0 && pane._h.indexOf('小红书/抖音需登录签名且反爬') >= 0);

// 6b: 注入真实快照(模拟后端抓取) → 百度卡点亮，其余仍待接入
ctx.SOCIAL_DATA['002594.SZ'] = {
  baidu: { discussTrend: Array.from({ length: 30 }, function (_, i) { return 50 + (i % 7) * 3; }), bull: 120, bear: 40, heatScore: 72, fetchedAt: '2026-07-24' },
  xhs: null, douyin: null
};
pane._h = ''; ctx.renderSentimentPanel(byl);
check('注入百度快照后该卡标注「快照·非实时」', pane._h.indexOf('快照·非实时') >= 0);
check('百度卡渲染讨论量趋势', pane._h.indexOf('讨论量趋势（近30天）') >= 0);
check('百度卡渲染热度值', pane._h.indexOf('热度值 72 / 100') >= 0);
check('百度卡渲染多空情绪(看多/看空)', pane._h.indexOf('看多') >= 0 && pane._h.indexOf('看空') >= 0);
check('百度卡标注抓取日期', pane._h.indexOf('快照抓取于 2026-07-24') >= 0);
check('小红书/抖音 在注入百度后仍待接入', count(pane._h, '待接入') >= 2, '剩余待接入 ' + count(pane._h, '待接入') + ' 次');

console.log('\n=== 结果 ===');
console.log('通过 ' + pass + ' 项, 失败 ' + fail + ' 项');
process.exit(fail === 0 ? 0 : 1);
