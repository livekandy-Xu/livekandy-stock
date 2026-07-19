// 宏观经济统一模块 · 独立回归测试
// 加载真实 macro.js / macro_data.js / policy.js / us_policy.js，验证 3.1 需求覆盖与复用。
// 运行：node qa_macro.cjs
const fs = require('fs');
const vm = require('vm');
const path = require('path');

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra ? '  -> ' + extra : '')); }
}

// ---- 内存 localStorage 桩 ----
function makeLocalStorage() {
  const m = new Map();
  return {
    getItem: k => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: k => m.delete(k),
    _map: m
  };
}

// ---- DOM 桩：每个 id 返回独立元素，innerHTML 可捕获 ----
function makeEl() {
  return {
    _html: '',
    set innerHTML(v) { this._html = v; },
    get innerHTML() { return this._html; },
    querySelectorAll: () => [],
    classList: { toggle: () => {}, add: () => {}, remove: () => {} },
    getAttribute: () => null,
    value: ''
  };
}
const els = {};
function getEl(id) {
  if (!els[id]) els[id] = makeEl();
  return els[id];
}

// ---- 构建 vm 上下文，按 prototype.html 顺序加载 ----
const ctx = {
  console,
  Math, Date, JSON, Array, Object, String, Number, parseInt, parseFloat, isNaN, alert: () => {},
  localStorage: makeLocalStorage(),
  document: { getElementById: getEl }
};
vm.createContext(ctx);
ctx.window = ctx; // 数据文件以 window.XXX 挂载，使其等价于全局可读

const files = [
  'policy_data.js',
  'us_policy_data.js',
  'macro_data.js',
  'js/policy.js',
  'js/us_policy.js',
  'js/macro.js'
];
for (const f of files) {
  const src = fs.readFileSync(path.join(__dirname, f), 'utf8');
  vm.runInContext(src, ctx, { filename: f });
}

console.log('=== 用例1：showMacro 入口与三 Tab 外壳 ===');
ctx.showMacro('china');
const shell = getEl('mainContent').innerHTML;
check('外壳含标题「📊 宏观经济」', shell.indexOf('📊 宏观经济') >= 0);
check('含三分类 Tab(中国宏观/全球指标/政策事件)',
  shell.indexOf('中国宏观') >= 0 && shell.indexOf('全球指标') >= 0 && shell.indexOf('政策事件') >= 0);
check('含时间范围切换(近3月/近1年/近3年)',
  shell.indexOf('近3月') >= 0 && shell.indexOf('近1年') >= 0 && shell.indexOf('近3年') >= 0);
check('含刷新数据按钮', shell.indexOf('刷新数据') >= 0);
check('homeView 置为 macro', ctx.homeView === 'macro');
const chinaRoot = getEl('macro-category-root').innerHTML;
check('中国宏观默认渲染到 root', chinaRoot.length > 100);

console.log('=== 用例2：中国宏观指标卡（sparkline + 当前值/前值/同比 + 分组） ===');
check('含指标卡容器 macro-ind-card', chinaRoot.indexOf('macro-ind-card') >= 0);
check('含 sparkline SVG', chinaRoot.indexOf('macro-spark') >= 0 && chinaRoot.indexOf('polyline') >= 0);
check('含当前值/前值/同比字段', chinaRoot.indexOf('前值') >= 0 && chinaRoot.indexOf('同比') >= 0);
check('含更新蓝点 macro-update-dot', chinaRoot.indexOf('macro-update-dot') >= 0);
check('子类别分组(增长/通胀/流动性/外部环境)',
  chinaRoot.indexOf('增长') >= 0 && chinaRoot.indexOf('通胀') >= 0 && chinaRoot.indexOf('流动性') >= 0 && chinaRoot.indexOf('外部环境') >= 0);
// 复用原国家政策内容
check('复用国家政策-时间轴', chinaRoot.indexOf('政策事件时间轴') >= 0);
check('复用国家政策-五年规划对比', chinaRoot.indexOf('五年规划对比') >= 0);
check('复用国家政策-中央经济工作会议', chinaRoot.indexOf('中央经济工作会议基调') >= 0);
check('复用国家政策-货币政策', chinaRoot.indexOf('货币政策 · 利率与汇率变化') >= 0);
check('复用国家政策-两会落实', chinaRoot.indexOf('两会落实') >= 0);
check('复用国家政策-方向映射', chinaRoot.indexOf('政策引导方向') >= 0);
check('复用国家政策-预告', chinaRoot.indexOf('重大会议政策预告') >= 0);

console.log('=== 用例3：全局指标 Tab（复用美国政策 + 全球指标卡） ===');
ctx.showMacro('global');
const globalRoot = getEl('macro-category-root').innerHTML;
check('含全球指标卡容器', globalRoot.indexOf('macro-ind-card') >= 0);
check('含 DXY/美债/黄金 等全球指标', globalRoot.indexOf('美元指数 DXY') >= 0 && globalRoot.indexOf('10Y 美债收益率') >= 0 && globalRoot.indexOf('黄金价格') >= 0);
check('复用美国政策-时间轴', globalRoot.indexOf('美国政策事件时间轴') >= 0);
check('复用美国政策-政党对比', globalRoot.indexOf('政党政策对比') >= 0);
check('复用美国政策-美联储定调', globalRoot.indexOf('美联储政策定调') >= 0);
check('复用美国政策-国会立法', globalRoot.indexOf('国会立法落实') >= 0);
check('复用美国政策-方向映射', globalRoot.indexOf('投资主题映射') >= 0);
check('复用美国政策-预告', globalRoot.indexOf('重大会议政策预告') >= 0);
check('复用美国政策-货币政策', globalRoot.indexOf('美国货币政策变化') >= 0);

console.log('=== 用例4：政策事件 Tab（合并事件 + 经济日历 + 手动录入 + 最近更新） ===');
ctx.showMacro('events');
const evRoot = getEl('macro-category-root').innerHTML;
check('最近更新区块', evRoot.indexOf('最近更新') >= 0 && evRoot.indexOf('macro-update-dot') >= 0);
check('合并中国+美国政策事件(含中国党代会 与 美国大选)',
  evRoot.indexOf('党的二十大') >= 0 && evRoot.indexOf('2024年美国总统大选') >= 0);
check('手动录入表单(标题/影响/标签)', evRoot.indexOf('meTitle') >= 0 && evRoot.indexOf('meImpact') >= 0 && evRoot.indexOf('meTags') >= 0);
check('经济日历区块', evRoot.indexOf('经济日历') >= 0 && evRoot.indexOf('cal-2026-07-20') >= 0);
check('日历订阅按钮', evRoot.indexOf('subscribeCalItem') >= 0);

console.log('=== 用例5：时间范围切换 slices sparkline（sliceTrend 单元） ===');
const full = [1,2,3,4,5,6,7,8,9,10,11,12];
check('3m → 3 点', ctx.sliceTrend(full, '3m').length === 3, JSON.stringify(ctx.sliceTrend(full, '3m')));
check('6m → 6 点', ctx.sliceTrend(full, '6m').length === 6);
check('1y → 12 点', ctx.sliceTrend(full, '1y').length === 12);
check('3y(样本不足) → 12 点', ctx.sliceTrend(full, '3y').length === 12);
check('setMacroRange 不崩溃并重渲染', (ctx.setMacroRange('3m'), getEl('macro-category-root').innerHTML.length > 50));
ctx.setMacroRange('1y'); // 复位

console.log('=== 用例6：手动录入事件持久化（localStorage） ===');
const ls = ctx.localStorage;
// 模拟填写表单
getEl('meTitle').value = '央行意外降准50bp';
getEl('meDate').value = '2026-07-20';
getEl('meSummary').value = '超出市场预期';
getEl('meImpact').value = '利好';
getEl('meTags').value = '银行, 券商, 地产';
ctx.addManualMacroEvent();
check('手动事件写入 localStorage', ls.getItem('macro_manual_events') && ls.getItem('macro_manual_events').indexOf('央行意外降准50bp') >= 0);
ctx.showMacro('events');
const evRoot2 = getEl('macro-category-root').innerHTML;
check('手动事件出现在事件列表(手动区域)', evRoot2.indexOf('央行意外降准50bp') >= 0);
check('手动事件标签解析(银行/券商/地产)', evRoot2.indexOf('银行') >= 0 && evRoot2.indexOf('券商') >= 0 && evRoot2.indexOf('地产') >= 0);

console.log('=== 用例7：经济日历订阅切换 ===');
ctx.subscribeCalItem('cal-2026-07-28');
check('订阅写入 localStorage', ls.getItem('macro_cal_subs') && ls.getItem('macro_cal_subs').indexOf('cal-2026-07-28') >= 0);
ctx.showMacro('events');
check('订阅后显示「已订阅」', getEl('macro-category-root').innerHTML.indexOf('已订阅') >= 0);
ctx.subscribeCalItem('cal-2026-07-28'); // 取消
check('再次点击取消订阅', !(ls.getItem('macro_cal_subs').indexOf('cal-2026-07-28') >= 0 && JSON.parse(ls.getItem('macro_cal_subs')).hasOwnProperty('cal-2026-07-28')));

console.log('=== 用例8：无数据降级（MACRO_DATA 缺失不崩溃） ===');
const ctx2 = {
  console, Math, Date, JSON, Array, Object, String, Number, parseInt, parseFloat, isNaN, alert: () => {},
  localStorage: makeLocalStorage(),
  document: { getElementById: getEl2() }
};
function getEl2() {
  const e = {};
  return id => (e[id] = e[id] || makeEl());
}
vm.createContext(ctx2);
ctx2.window = ctx2;
// 仅加载 policy + us_policy + macro（不加载 macro_data / policy_data / us_policy_data → 数据缺失）
['js/policy.js', 'js/us_policy.js', 'js/macro.js'].forEach(f => {
  vm.runInContext(fs.readFileSync(path.join(__dirname, f), 'utf8'), ctx2, { filename: f });
});
let crashed = false;
try { ctx2.showMacro('china'); } catch (e) { crashed = true; console.log('    err=' + e.message); }
check('MACRO_DATA 缺失时 showMacro 不崩溃', !crashed);

console.log('');
console.log('==== 结果：通过 ' + pass + ' / 失败 ' + fail + ' ====');
process.exit(fail === 0 ? 0 : 1);
