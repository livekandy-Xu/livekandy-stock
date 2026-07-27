// qa_research2.cjs — Phase 2/3 融合模块回归
// 验证：真实数据驱动 / 无伪造数字 / 缺失数据安全降级 / 不抛异常。
// 用法：node qa_research2.cjs
const fs = require('fs');
const vm = require('vm');
const path = require('path');

const ROOT = __dirname;
function load(f) { return fs.readFileSync(path.join(ROOT, f), 'utf8'); }

// ---- 模拟浏览器全局 ----
const sandbox = {
  console: console,
  document: {
    _els: {},
    getElementById(id) { return this._els[id] || (this._els[id] = { id: id, innerHTML: '' }); }
  },
  Math: Math, JSON: JSON, Object: Object, Array: Array, String: String, Number: Number, isNaN: isNaN
};
sandbox.window = sandbox;
sandbox.globalThis = sandbox;
vm.createContext(sandbox);

// ---- 加载依赖 + 被测模块（顺序：state.js 声明 allStocks；detail.js 须在 panels.js 前以定义 showDetail）----
['real_data.js', 'business_segments.js', 'industry_data.js',
 'js/sidebar.js', 'js/state.js', 'js/detail.js', 'js/panels.js', 'js/panels_tech.js', 'js/panels_fund.js', 'js/panels_sent.js',
 'js/intrinsic.js', 'js/sixgate.js', 'js/research.js', 'js/research2.js']
  .forEach((f) => { vm.runInContext(load(f), sandbox, { filename: f }); });

// ---- 在 vm 上下文中还原浏览器运行时：allStocks 来自 REAL_STOCK_DATA + 预计算 sixgate ----
// （浏览器中 allStocks 由 init() 填充、sixgate 由面板渲染时 calcSixGate 计算；这里手动等价还原，
//   确保 computeSampleStats / 同业分位 / 财报体检用到真实样本分布。）
vm.runInContext(
  "if (typeof REAL_STOCK_DATA !== 'undefined') { allStocks = REAL_STOCK_DATA.slice(); }" +
  "if (typeof calcSixGate === 'function') {" +
  "  allStocks.forEach(function(s){ try { if (!s.sixgate) s.sixgate = calcSixGate(s); } catch(e){} });" +
  "}",
  sandbox
);

function run(expr) { return vm.runInContext(expr, sandbox); }
const byd = run("allStocks.find(x => x.symbol === '002594.SZ') || allStocks[0]");
const hk = run("allStocks.find(x => x.market === 'hk') || null");
if (!byd) throw new Error('比亚迪样本未加载');

const S = sandbox; // 渲染入口挂在全局对象上（函数声明）

// 当前 research2 的渲染入口为 rsRenderSubset(s, map)；旧名 rsRenderModules2 已被取代。
// 用 FUND_MODULES ∪ TECH_MODULES 组合出覆盖所有被测容器的 map（9 个 box 全覆盖）。
const MODULE_MAP = Object.assign({}, S.FUND_MODULES, S.TECH_MODULES);

// ============ 断言工具 ============
let pass = 0, fail = 0; const fails = [];
function ok(cond, name) { if (cond) { pass++; } else { fail++; fails.push(name); } }
function has(html, sub, name) { ok(html && html.indexOf(sub) >= 0, name + ' (含「' + sub + '」)'); }
function lacks(html, sub, name) { ok(html && html.indexOf(sub) < 0, name + ' (不含「' + sub + '」)'); }

// ============ 样本 A：比亚迪（数据全，应渲染真实内容） ============
S.rsRenderSubset(byd, MODULE_MAP);

// 1) KPI 快照：现价/PE/市值数字真实（来自 byd 字段）
const kpi = S.document._els['kpiStripBox'].innerHTML;
has(kpi, 'KPI 快照', 'KPI 标题');
has(kpi, '现价', 'KPI 含现价');
has(kpi, 'PE(TTM)', 'KPI 含 PE');
ok(kpi.indexOf(byd.current_price.toFixed(2)) >= 0, 'KPI 现价等于真实 current_price=' + byd.current_price);
ok(kpi.indexOf('总市值') >= 0, 'KPI 含总市值');
ok(kpi.indexOf(byd.total_market_cap_yi.toFixed(2)) >= 0, 'KPI 总市值数字真实');

// 2) 月线 mini：byd 有真实 price_history → 渲染柱子，不显示缺失占位
const mm = S.document._els['monthlyMiniBox'].innerHTML;
has(mm, '股价月线涨跌', '月线标题');
lacks(mm, '暂无 K 线数据', '月线有数据时不显示缺失占位');
ok(mm.indexOf('r2-mm-bar') >= 0, '月线渲染了柱状元素');

// 3) 同业对比：byd 有 PE + sixgate → 分位条 + 标注样本分位（非全市场）
const peer = S.document._els['peerCompareBox'].innerHTML;
has(peer, '同业对比', '同业标题');
ok(peer.indexOf('r2-hbar-fill') >= 0, '同业渲染分位条');
has(peer, '样本', '同业明确标注基于样本（非全市场）分位');
ok(peer.indexOf('PE(TTM)') >= 0, '同业含 PE 分位行');
ok(peer.indexOf('ROE') >= 0, '同业含 ROE 分位行（sixgate 真实）');

// 4) 商业模式 & 护城河：BUSINESS_SEGMENTS 有 byd → 真实分段 + 护城河星
const biz = S.document._els['bizModelBox'].innerHTML;
has(biz, '商业模式', '商业模式标题');
ok(biz.indexOf('r2-seg-fill') >= 0, '商业模式渲染收入分段条');
ok(biz.indexOf('★') >= 0, '护城河渲染星级');
has(biz, '汽车、汽车相关产品', '商业模式含真实分部名');

// 5) 行业景气：INDUSTRY_DATA 有 byd → 真实阶段 + 锚点 + 双轴待接入
const ind = S.document._els['industryTrendBox'].innerHTML;
has(ind, '行业赛道', '行业标题');
has(ind, '新能源汽车', '行业阶段真实文本');
has(ind, '待接入', '双轴图诚实标注待接入');

// 6) 一致预期：byd 有 annual_financials → 实际列真实、前瞻列待接入
const cons = S.document._els['consensusBox'].innerHTML;
has(cons, '盈利一致预期', '一致预期标题');
ok(cons.indexOf('2025A') >= 0, '一致预期含最新实际年(A)列');
has(cons, '待接入', '前瞻列诚实标注待接入');
ok(cons.indexOf('337.61') >= 0, '一致预期含真实净利(337.61 亿)');

// 7) 财报体检 BEAT/MISS：byd sixgate 有增速 → 判定卡片
const ec = S.document._els['earningsCheckBox'].innerHTML;
has(ec, '财报体检', '财报体检标题');
ok(ec.indexOf('r2-ec-card') >= 0, '财报体检渲染卡片');
has(ec, '样本中位', '财报体检标注 vs 样本中位（非伪造一致预期）');
ok(ec.indexOf('营收增速') >= 0 && ec.indexOf('净利增速') >= 0, '财报体检含营收/净利双卡片');

// 8) 资金面：无数据源 → 结构化待接入框架（含分时/日间骨架 + 数据契约），不出现任何伪造数字
const ff = S.document._els['fundFlowBox'].innerHTML;
has(ff, '资金面', '资金面标题');
has(ff, '分时', '资金面含分时视图骨架');
has(ff, '日间', '资金面含日间视图骨架');
has(ff, '分单净流入拆解', '资金面含分单拆解');
has(ff, '数据接入契约', '资金面含数据接入契约说明');
has(ff, '待接入', '资金面诚实标注待接入');
ok(ff.indexOf('r2-ff-wm') >= 0, '资金面图表为待接入骨架(含 watermark)，未绘制伪造数据');
ok(ff.indexOf('<polyline') < 0 && ff.indexOf('<rect') < 0, '资金面无数据时未绘制任何伪造曲线/柱');

// 8b) 资金面：接入 s.fund_flow 真实数据 → 自动渲染真实曲线/柱，无待接入 watermark
var ffStock = run("JSON.parse(JSON.stringify(allStocks.find(x=>x.symbol==='002594.SZ')))");
ffStock.fund_flow = {
  intraday: [ {t:'09:30',main_net:-1.2,ultra_net:-0.8},{t:'10:30',main_net:0.5,ultra_net:0.3},{t:'11:30',main_net:2.1,ultra_net:1.5},{t:'14:00',main_net:-0.4,ultra_net:-0.2},{t:'15:00',main_net:1.8,ultra_net:1.1} ],
  daily:    [ {d:'07-14',main_net:3.5,ultra_net:2.1},{d:'07-15',main_net:-1.2,ultra_net:-0.9},{d:'07-16',main_net:0.8,ultra_net:0.5},{d:'07-17',main_net:2.4,ultra_net:1.7},{d:'07-18',main_net:-0.6,ultra_net:-0.3} ],
  breakdown:{ ultra:1.1, big:0.7, mid:-0.4, small:-1.4 }
};
var threwFF = false; try { S.rsRenderSubset(ffStock, MODULE_MAP); } catch (e) { threwFF = true; console.log('  ffStock error:', e.message); }
ok(!threwFF, '资金面接入真实数据时不抛异常');
var ff2 = S.document._els['fundFlowBox'].innerHTML;
ok(ff2.indexOf('r2-ff-wm') < 0, '资金面接入数据后无待接入 watermark');
ok(ff2.indexOf('<polyline') >= 0 && ff2.indexOf('<rect') >= 0, '资金面接入数据后渲染真实曲线与柱');
ok(ff2.indexOf('1.10') >= 0, '资金面分单拆解显示真实数值(超大单1.10亿)');

// 9) 卖方观点：无数据源 → 待接入框架
const ss = S.document._els['sellsideBox'].innerHTML;
has(ss, '卖方观点汇总', '卖方标题');
has(ss, '待接入', '卖方诚实标注待接入');

// ============ 样本 B：港股（09988.HK 等）—— 缺失六关/年报时安全降级 ============
if (hk) {
  let threw = false;
  try { S.rsRenderSubset(hk, MODULE_MAP); } catch (e) { threw = true; console.log('  hk error:', e.message); }
  ok(!threw, '港股缺失数据样本不抛异常');
  const peerHk = S.document._els['peerCompareBox'].innerHTML;
  ok(peerHk.length > 0, '港股同业对比产出非空 HTML');
  const consHk = S.document._els['consensusBox'].innerHTML;
  ok(consHk.indexOf('暂无年报') >= 0 || consHk.indexOf('待接入') >= 0, '港股一致预期安全降级');
} else {
  console.log('  (未找到港股样本，跳过样本B)');
}

// ============ 样本 C：极简空对象 → 全部模块不得抛异常且产出非空 ============
const empty = { symbol: 'XXXX.XX', name: '测试', current_price: 0, currency: '¥' };
let threwAll = false;
try { S.rsRenderSubset(empty, MODULE_MAP); } catch (e) { threwAll = true; console.log('  empty error:', e.message); }
ok(!threwAll, '空对象不抛异常');
['kpiStripBox', 'monthlyMiniBox', 'peerCompareBox', 'bizModelBox', 'industryTrendBox', 'consensusBox', 'earningsCheckBox', 'fundFlowBox', 'sellsideBox']
  .forEach((id) => ok(S.document._els[id] && S.document._els[id].innerHTML.length > 0, id + ' 空对象产出非空 HTML'));

// ---- 汇总 ----
console.log('\n========== Phase 2/3 QA 结果 ==========');
console.log('通过: ' + pass + ' / 失败: ' + fail);
if (fail) { console.log('失败项:\n - ' + fails.join('\n - ')); process.exit(1); }
console.log('✅ 全部断言通过（真实数据驱动 / 无伪造 / 缺失安全降级）');
