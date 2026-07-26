// 名人言论模块（3.2）独立回归：加载真实 celebrity_data.js + js/celebrity.js
const fs = require('fs');
const vm = require('vm');

const store = new Map();
const localStorage = {
  getItem: k => store.has(k) ? store.get(k) : null,
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: k => store.delete(k)
};
function makeEl() {
  return { _h: '', style: {}, value: '', checked: false,
    set innerHTML(v) { this._h = v; }, get innerHTML() { return this._h; },
    getAttribute() { return null; }, querySelectorAll() { return []; },
    appendChild() {}, remove() {}, click() {} };
}
const els = {};
function getEl(id) { if (!els[id]) els[id] = makeEl(); return els[id]; }

const ctx = {
  console, localStorage, Math, Date, JSON, Array, Object, String, Number, RegExp,
  parseInt, parseFloat, isNaN,
  alert: () => {}, confirm: () => true,
  document: {
    getElementById: getEl,
    querySelectorAll: () => [],
    createElement: () => makeEl()
  },
  allStocks: [
    { symbol: '002027.SZ', name: '分众传媒' },
    { symbol: '002594.SZ', name: '比亚迪' },
    { symbol: '000858.SZ', name: '五粮液' }
  ]
};
ctx.window = ctx;
vm.createContext(ctx);
function loadFile(p) { vm.runInContext(fs.readFileSync(p, 'utf8'), ctx, { filename: p }); }
loadFile('celebrity_data.js');
loadFile('js/celebrity.js');

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('  ✅ ' + name); }
  else { fail++; console.log('  ❌ ' + name + (extra ? '  → ' + extra : '')); }
}
function count(h, sub) { return h.split(sub).length - 1; }

console.log('=== 用例1：数据模型 ===');
check('CELEBRITY_DATA 加载，9 位预置名人', ctx.CELEBRITY_DATA.people.length === 9, ctx.CELEBRITY_DATA.people.length);
check('18 条代表言论', ctx.CELEBRITY_DATA.quotes.length === 18, ctx.CELEBRITY_DATA.quotes.length);
check('主题词表含 估值/周期/风控/行业/心态/宏观', ctx.CELEBRITY_DATA.themeVocab.join(',') === '估值,周期,风控,行业,心态,宏观');
check('含 李大霄/任泽平 且均带 stance', (function(){var ps=ctx.CELEBRITY_DATA.people;var li=ps.filter(function(p){return p.id==='lidaxiao';})[0];var re=ps.filter(function(p){return p.id==='renzeping';})[0];return li&&re&&li.stance&&re.stance&&li.stanceNote&&re.stanceNote;})());
check('新增 6 条近期方向性言论(cq13~cq18)', ctx.CELEBRITY_DATA.quotes.filter(function(q){return ['cq13','cq14','cq15','cq16','cq17','cq18'].indexOf(q.id)>=0;}).length===6);

console.log('=== 用例2：列表页渲染 ===');
ctx.showCelebrity();
const boxHtml = getEl('celBox')._h;
check('渲染标题「财经名人言论」', boxHtml.indexOf('财经名人言论') >= 0);
check('默认展示全部 18 张卡片', count(boxHtml, "class=\"cel-card\"") === 18, count(boxHtml, "class=\"cel-card\""));
check('含搜索框与收藏夹按钮', boxHtml.indexOf('cel-search') >= 0 && boxHtml.indexOf('收藏夹') >= 0);
check('含方向总览与描述(聚焦方向性判断)', boxHtml.indexOf('方向总览') >= 0 && boxHtml.indexOf('方向性判断') >= 0);
check('卡片含立场徽标(看多/中性)', /cel-st-(bull|mid|bear)/.test(boxHtml));

console.log('=== 用例3：按名人筛选 ===');
ctx.celSetFilter('person', 'buffett');
let h = getEl('celBox')._h;
check('巴菲特过滤 → 2 条', count(h, "class=\"cel-card\"") === 2, count(h, "class=\"cel-card\""));
ctx.celSetFilter('person', null);
check('清空筛选 → 回到 18 条', count(getEl('celBox')._h, 'class="cel-card"') === 18);

console.log('=== 用例4：按主题筛选 ===');
ctx.celSetFilter('theme', '估值');
h = getEl('celBox')._h;
check('估值主题 ≥ 5 条', count(h, "class=\"cel-card\"") >= 5, count(h, "class=\"cel-card\""));
ctx.celSetFilter('theme', null);

console.log('=== 用例5：全文检索高亮 ===');
ctx.celSearch('护城河');
h = getEl('celBox')._h;
check('检索「护城河」命中并高亮 <mark>', h.indexOf('<mark>护城河</mark>') >= 0);
ctx.celSearch('');

console.log('=== 用例6：收藏夹视图 ===');
ctx.celToggleFavs();
h = getEl('celBox')._h;
check('收藏夹（无收藏）→ 占位提示', h.indexOf('没有匹配') >= 0);
ctx.celToggleFavs();
check('退出收藏夹 → 恢复 18 条', count(getEl('celBox')._h, 'class="cel-card"') === 18);

console.log('=== 用例7：添加名人（持久化） ===');
getEl('cpName').value = '邱国鹭'; getEl('cpAvatar').value = '🦉';
getEl('cpBio').value = '高毅资产董事长'; getEl('cpTags').value = '价值投资,低估值';
ctx.celSubmitPerson();
check('名人增至 10 位', ctx.getCelPeople().length === 10, ctx.getCelPeople().length);
check('CELE_UI.person 切到新名人', ctx.CEL_UI.person && ctx.CEL_UI.person.indexOf('u_') === 0);
check('新名人已持久化(localStorage)', JSON.parse(store.get('stockinsight_cel_people') || '[]').length === 1);

console.log('=== 用例8：添加言论 + 去重检测 ===');
getEl('cqPerson').value = 'buffett';
getEl('cqContent').value = '这是一条唯一测试言论xyz123';
getEl('cqDate').value = '2026-07-15'; getEl('cqPlatform').value = '测试来源';
ctx.celSubmitQuote();
check('言论增至 19 条', ctx.getCelQuotes().length === 19, ctx.getCelQuotes().length);
const dup = ctx.celDedupCheck('价格是你付出的，价值是你得到的。要在别人贪婪时恐惧');
check('去重检测：相似内容识别为非空', dup != null);
const noDup = ctx.celDedupCheck('完全不相关的一句话abcde');
check('去重检测：无关内容返回 null', noDup == null);

console.log('=== 用例9：关联个股 → 舆论面联动 ===');
ctx.celAssociate('cq1', '002594.SZ', true);
const linked = ctx.getCelebrityQuotesForStock('002594.SZ');
check('比亚迪 关联名人言论含 cq1(巴菲特)', linked.some(q => q.quote.indexOf('价格是你付出的') >= 0), JSON.stringify(linked.map(q=>q.name)));
check('返回结构含 name/title/quote/date/sentiment', linked.length>0 && linked[0].name && linked[0].quote && linked[0].sentiment);
const pre = ctx.getCelebrityQuotesForStock('002027.SZ');
check('分众传媒 预置关联含 段永平(cq3)', pre.some(q => q.quote.indexOf('买股票就是买公司') >= 0));
const none = ctx.getCelebrityQuotesForStock('ZZZZ.SZ');
check('无关股票返回空数组(不报错)', Array.isArray(none) && none.length === 0);

console.log('');
console.log('===== 结果：' + pass + ' 通过 / ' + fail + ' 失败 =====');
process.exit(fail === 0 ? 0 : 1);
