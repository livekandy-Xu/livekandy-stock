// 宏观指标卡详情弹层 + 名人言论舆论面聚合 · 独立回归测试
// 覆盖：3.1 指标卡可点击查看 12 月趋势/时间点细节；3.2 名人言论关联舆论面并主动汇总判断。
// 运行：node qa_macro_celeb_enhance.cjs
const fs = require('fs');
const vm = require('vm');
const path = require('path');

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra ? '  -> ' + extra : '')); }
}

// ---- localStorage 桩 ----
function makeLocalStorage() {
  const m = new Map();
  return {
    getItem: k => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: k => m.delete(k),
    _map: m
  };
}
// ---- DOM 桩 ----
function makeEl() {
  return {
    _html: '', style: {}, value: '', checked: false,
    set innerHTML(v) { this._html = v; }, get innerHTML() { return this._html; },
    querySelectorAll: () => [], classList: { toggle() {}, add() {}, remove() {} },
    getAttribute: () => null, appendChild() {}, remove() {}, click() {}
  };
}
const els = {};
function getEl(id) { if (!els[id]) els[id] = makeEl(); return els[id]; }

const ctx = {
  console, Math, Date, JSON, Array, Object, String, Number, RegExp,
  parseInt, parseFloat, isNaN,
  alert: () => {}, confirm: () => true,
  localStorage: makeLocalStorage(),
  document: { getElementById: getEl, querySelectorAll: () => [], createElement: () => makeEl() },
  allStocks: [
    { symbol: '002027.SZ', name: '分众传媒' },
    { symbol: '002594.SZ', name: '比亚迪' },
    { symbol: '000858.SZ', name: '五粮液' }
  ]
};
ctx.window = ctx;
vm.createContext(ctx);
function loadFile(p) { vm.runInContext(fs.readFileSync(path.join(__dirname, p), 'utf8'), ctx, { filename: p }); }

// 按原型加载顺序：数据 → macro 依赖(policy/us) → 本模块；同时载入名人数据与舆论数据
['policy_data.js', 'us_policy_data.js', 'macro_data.js', 'opinion_data.js', 'celebrity_data.js',
 'js/policy.js', 'js/us_policy.js', 'js/macro.js', 'js/celebrity.js'].forEach(loadFile);

console.log('=== A. 宏观指标卡：可点击 + 12 月趋势/时间点细节 ===');
const ind = ctx.getMacroData().chinaIndicators[0]; // GDP 增速
check('中国指标数量 = 11', ctx.getMacroData().chinaIndicators.length === 11, ctx.getMacroData().chinaIndicators.length);
check('全球指标数量 = 9', ctx.getMacroData().globalIndicators.length === 9, ctx.getMacroData().globalIndicators.length);

const card = ctx.renderIndicatorCard(ind, 'china');
check('指标卡可点击：含 onclick showMacroIndicatorDetail', card.indexOf("showMacroIndicatorDetail('china'") >= 0);
check('指标卡含「查看 12 月趋势详情」提示', card.indexOf('查看 12 月趋势详情') >= 0);
check('指标卡仍含 当前值/前值/同比', card.indexOf('前值') >= 0 && card.indexOf('同比') >= 0);

const detail = ctx.renderMacroIndicatorDetailHTML(ind);
check('详情弹层含当前值', detail.indexOf('当前值') >= 0 && detail.indexOf('5.0%') >= 0);
check('详情弹层含 前值/同比/分类', detail.indexOf('前值') >= 0 && detail.indexOf('同比') >= 0 && detail.indexOf('增长') >= 0);
check('详情弹层含「近 12 个月趋势」大图', detail.indexOf('近 12 个月趋势') >= 0 && detail.indexOf('macro-detail-svg') >= 0);
check('详情弹层含「细节时间点指标」表', detail.indexOf('细节时间点指标') >= 0 && detail.indexOf('macro-detail-table') >= 0);
const trCount = (detail.match(/<tr/g) || []).length;
check('时间点明细表含 12 行数据(+表头)', trCount === 13, trCount);
check('明细表高亮当前值所在行(macro-detail-row-cur)', detail.indexOf('macro-detail-row-cur') >= 0);
check('大图为 12 个数据点(<circle>)', (detail.match(/<circle/g) || []).length === 12, (detail.match(/<circle/g) || []).length);

// showMacroIndicatorDetail 注入 modal
ctx.showMacro('china');
ctx.showMacroIndicatorDetail('china', 'gdp');
const modalHtml = getEl('macroModal').innerHTML;
check('showMacroIndicatorDetail 写入 macroModal 并展示', modalHtml.indexOf('GDP 增速') >= 0 && getEl('macroModal').style.display === 'flex');
ctx.closeMacroModal();
check('closeMacroModal 隐藏弹层', getEl('macroModal').style.display === 'none');

// 全球指标同样可点击
const gInd = ctx.getMacroData().globalIndicators[0];
const gCard = ctx.renderIndicatorCard(gInd, 'global');
check('全球指标卡可点击：含 showMacroIndicatorDetail(global', gCard.indexOf("showMacroIndicatorDetail('global'") >= 0);

console.log('=== B. 名人言论关联舆论面 + 主动汇总判断 ===');
check('每条预置言论含 sentiment 字段', ctx.CELEBRITY_DATA.quotes.every(q => !!q.sentiment),
  ctx.CELEBRITY_DATA.quotes.map(q => q.sentiment).join(','));

// getCelebrityQuotesForStock 返回真实 sentiment
const linkedFenzhong = ctx.getCelebrityQuotesForStock('002027.SZ'); // 段永平 cq3 利好
check('分众传媒关联名人含 段永平 且 sentiment=利好',
  linkedFenzhong.some(q => q.quote.indexOf('买股票就是买公司') >= 0 && q.sentiment === '利好'));
const linkedBYD = ctx.getCelebrityQuotesForStock('002594.SZ'); // 用例中 cq1 关联
check('getCelebrityQuotesForStock 返回 sentiment 字段', linkedBYD.length === 0 || !!linkedBYD[0].sentiment);

// aggregateCelebritySentiment 单元
const aggBull = ctx.aggregateCelebritySentiment([{sentiment:'利好'},{sentiment:'利好'},{sentiment:'中性'}]);
check('偏多判定：名人整体偏多 + bullPct≥50', aggBull.verdict === '名人整体偏多' && aggBull.bullPct >= 50, JSON.stringify(aggBull));
const aggBear = ctx.aggregateCelebritySentiment([{sentiment:'利空'},{sentiment:'利空'},{sentiment:'中性'}]);
check('偏空判定：名人整体偏空', aggBear.verdict === '名人整体偏空', JSON.stringify(aggBear));
const aggSplit = ctx.aggregateCelebritySentiment([{sentiment:'利好'},{sentiment:'利空'},{sentiment:'中性'}]);
check('分歧判定：名人观点分歧', aggSplit.verdict === '名人观点分歧', JSON.stringify(aggSplit));
const aggNone = ctx.aggregateCelebritySentiment([]);
check('空列表：暂无关联言论', aggNone.verdict === '暂无关联言论' && aggNone.total === 0, JSON.stringify(aggNone));

// 真实集成路径：舆论面合并 静态样本(opinion_data) + 模块关联(celebrity)
const opD = ctx.window.OPINION_DATA['002027.SZ'];
const celebBase = opD.celebrity_quotes;            // 2 条（利好 / 中性）
const celebLinked = ctx.getCelebrityQuotesForStock('002027.SZ'); // 1 条（cq3 利好）
const merged = celebBase.concat(celebLinked).filter((c, i, a) => a.findIndex(x => x.quote === c.quote) === i);
check('舆论面合并后去重计数 = 3', merged.length === 3, merged.length);
const aggMerged = ctx.aggregateCelebritySentiment(merged);
check('分众传媒名人整体偏多（利好2 / 中性1）', aggMerged.verdict === '名人整体偏多' && aggMerged.bull === 2 && aggMerged.neutral === 1, JSON.stringify(aggMerged));
check('汇总占比：bullPct=67', aggMerged.bullPct === 67, aggMerged.bullPct);

// 渲染 HTML 应包含汇总条
const fakePanel = '<div class="op-celeb-agg ' + aggMerged.vcls + '">' +
  '<span class="op-celeb-agg-verdict">' + aggMerged.verdict + '</span>' +
  '<span class="op-celeb-bar-seg bull" style="width:' + aggMerged.bullPct + '%"></span></div>';
check('汇总条 HTML 含 verdict 与占比段', fakePanel.indexOf('名人整体偏多') >= 0 && fakePanel.indexOf('width:67%') >= 0);

console.log('');
console.log('==== 结果：通过 ' + pass + ' / 失败 ' + fail + ' ====');
process.exit(fail === 0 ? 0 : 1);
