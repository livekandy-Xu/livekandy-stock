// 买卖设定 · SOTP 板块改名 / 全板块删除 / 情景列头说明 回归测试（vm + 桩）
// 锁定本次改动不变量：
//   1) 年报默认(auto)板块行也含可编辑名输入(.bs-name)
//   2) 所有板块行（含 auto）均含删除按钮(.btn-del-seg)
//   3) 五个情景列头(半年/1年/2年/3年/5年)均含解释副标题(.bs-hor-hint)，说明该列数据含义
//   4) 每个情景单元格仅含价值输入(.bs-in)，不再含可编辑「说明」输入框
//   5) bsRenameSegment 改名并持久化到 localStorage
//   6) bsDeleteSegment 可删除 auto 板块（长度减一且不抛错）
// v2 schema（时间列=「营收」）：hint 文案 = "X年后该板块预估营收"，含"营收"二字；
//                              默认时间列 = 当前收入（"营收不变"假设），auto=true 跟随。
// 运行：node qa/qa_buysell_rename_delete_note.cjs
const fs = require('fs');
const vm = require('vm');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra !== undefined ? '  => ' + JSON.stringify(extra) : '')); }
}
function fakeEl() {
  return {
    innerHTML: '', className: '', style: {}, scrollTop: 0,
    classList: { toggle(){}, add(){}, remove(){}, contains(){ return false; } },
    querySelectorAll(){ return []; }, querySelector(){ return null; },
    insertAdjacentHTML(){}, getAttribute(){ return null; }, addEventListener(){},
    outerHTML: '', dataset: {}, value: '',
  };
}
const store = new Map();
const localStorage = {
  getItem(k){ return store.has(k)?store.get(k):null; },
  setItem(k,v){ store.set(k,String(v)); },
  removeItem(k){ store.delete(k); },
  get length(){ return store.size; }, key(i){ return Array.from(store.keys())[i]||null; },
};
function getIVJudge(devPct){
  if (devPct > 20) return { text:'显著低估', cls:'judge-low' };
  if (devPct > 0) return { text:'低估', cls:'judge-low' };
  if (devPct > -20) return { text:'高估', cls:'judge-high' };
  return { text:'显著高估', cls:'judge-high' };
}
// 提供 allStocks，使 bsRecompute 能定位个股（真实应用全局已有）
const ALL_STOCKS = [{ symbol:'09988.HK', name:'阿里巴巴', currency:'¥', total_shares_yi:200, current_price:80, buy_price:0, sell_price:0 }];
function escapeHTML(str){ return String(str==null?'':str).replace(/[&<>"]/g, function(c){ return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]; }); }
const sandbox = {
  console, alert(){}, localStorage, escapeHTML, allStocks: ALL_STOCKS,
  window: { addEventListener(){} },
  document: { getElementById(){ return fakeEl(); }, querySelector(){ return fakeEl(); }, createElement(){ return fakeEl(); }, addEventListener(){} },
  getIVJudge, tipAttr:(s)=>s, navigator:{ sendBeacon(){ return false; } },
};
sandbox.globalThis = sandbox;
vm.createContext(sandbox);

function run(code, label, bridge){
  try { vm.runInContext(code + (bridge ? '\n;' + bridge : ''), sandbox, { filename: label }); }
  catch(e){ console.error('LOAD FAIL ' + label + ': ' + e.message); process.exit(1); }
}
run(read('business_segments.js'), 'business_segments.js', 'if (typeof BUSINESS_SEGMENTS !== "undefined") globalThis.BUSINESS_SEGMENTS = BUSINESS_SEGMENTS;');
const BRIDGE = [
  'bsRenderFragment','bsBaselineCalc','bsLoadModel','bsRerender','bsSegVal',
  'bsRenameSegment','bsDeleteSegment','bsAddSegment','bsSaveModel','bsRecompute','BS_HORIZONS',
  'BS_SCHEMA_VERSION'
].map(n => 'if (typeof ' + n + ' !== "undefined") globalThis.' + n + ' = ' + n + ';').join('\n');
run(read('js/buysell.js'), 'js/buysell.js', BRIDGE);

const SYM = '09988.HK'; // 阿里巴巴：含多个年报 auto 板块
const s = { symbol: SYM, name:'阿里巴巴', currency:'¥', total_shares_yi:200, current_price:80, buy_price:0, sell_price:0 };

console.log('--- 1. 渲染结构：可改名 + 全删 + 情景列头解释（v2 营收语义） ---');
const html = sandbox.bsRenderFragment(s);
const model = sandbox.bsLoadModel(SYM);
const nSeg = model.segments.length;
check('模型含多个板块（>=2）', nSeg >= 2, nSeg);
const nameCount = (html.match(/class="bs-name"/g) || []).length;
const delCount = (html.match(/btn-del-seg/g) || []).length;
const hintCount = (html.match(/class="bs-hor-hint"/g) || []).length;
const noteCount = (html.match(/class="bs-note"/g) || []).length;
check('每个板块行含可编辑名输入(.bs-name)，含 auto 板块', nameCount === nSeg, 'name=' + nameCount + ' seg=' + nSeg);
check('所有板块行（含 auto）均含删除按钮(.btn-del-seg)', delCount === nSeg, 'del=' + delCount + ' seg=' + nSeg);
check('五个情景列头均含解释副标题(.bs-hor-hint) = 5', hintCount === 5, 'hint=' + hintCount);
check('不再渲染单元格「说明」输入框(.bs-note)', noteCount === 0, 'note=' + noteCount);
const horizons = sandbox.BS_HORIZONS || [];
const allHintsMatch = horizons.every(function (h) { return html.indexOf(h.hint) >= 0; });
check('列头 hint 文案 = BS_HORIZONS.hint（5 个）', allHintsMatch, horizons.map(function (h) { return h.hint; }));
// v2 语义：hint 必须是"X 年后该板块预估**营收**"（不再是"价值"）
const allHintsUseRevenue = horizons.every(function (h) { return h.hint.indexOf('营收') >= 0; });
check('列头 hint 全部含「营收」二字（v2 语义，不再是"价值"）', allHintsUseRevenue, horizons.map(function (h) { return h.hint; }));
const noOldValueHint = !horizons.some(function (h) { return h.hint.indexOf('价值') >= 0; });
check('列头 hint 不再含「价值」字样', noOldValueHint);

console.log('--- 2. 改名持久化（bsRenameSegment）---');
// bsRenderFragment 已设置 bsCurrentSymbol
const before = sandbox.bsLoadModel(SYM).segments[0].name;
const fakeInput = { dataset: { seg: '0' }, value: '新云计算分部' };
let renameErr = null;
try { sandbox.bsRenameSegment(fakeInput); } catch (e) { renameErr = e.message; }
check('bsRenameSegment 不抛错', !renameErr, renameErr);
const after = sandbox.bsLoadModel(SYM).segments[0].name;
check('改名已写入模型并持久化', after === '新云计算分部', { before, after });

console.log('--- 3. 删除 auto 板块（bsDeleteSegment）---');
const lenBefore = sandbox.bsLoadModel(SYM).segments.length;
let delErr = null;
try { sandbox.bsDeleteSegment(SYM, '0'); } catch (e) { delErr = e.message; }
check('bsDeleteSegment 删除 auto 板块不抛错', !delErr, delErr);
const lenAfter = sandbox.bsLoadModel(SYM).segments.length;
check('删除后板块数减一', lenAfter === lenBefore - 1, { lenBefore, lenAfter });

console.log('--- 4. v2 默认时间列 = 当前收入（auto 跟随） ---');
const m = sandbox.bsLoadModel(SYM);
if (m.segments.length > 0) {
  const seg0 = m.segments[0];
  const expected = +parseFloat(seg0.revenue || 0).toFixed(2);
  const allAutoDefault = horizons.every(function (h) {
    return seg0.auto && seg0.auto[h.key] === true && +parseFloat(seg0.values[h.key] || 0).toFixed(2) === expected;
  });
  check('默认 5 列 auto=true 且值 = 当前收入（' + expected + ' 亿）', allAutoDefault, { rev: seg0.revenue, values: seg0.values, auto: seg0.auto });
}

console.log('--- 5. 持久化 schemaVersion = 2 ---');
const persisted = JSON.parse(localStorage.getItem('stockinsight_buysell_' + SYM) || 'null');
check('localStorage 中 model.schemaVersion = 2', persisted && persisted.schemaVersion === 2, persisted && persisted.schemaVersion);

console.log('\n结果: ' + pass + ' 通过, ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
