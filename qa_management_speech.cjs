// 验证：情绪面「公司管理层公开言论」模块
//  - 数据文件 MANAGEMENT_SPEECHES 加载与字段完整性
//  - getManagementSpeeches / renderManagementSpeeches 渲染（职务/时间/内容/查看详情链接）
//  - 无数据降级
const vm = require('vm');
const fs = require('fs');
const path = require('path');
const ROOT = __dirname;

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra !== undefined ? '  => ' + JSON.stringify(extra) : '')); }
}

// ---- 最小 DOM 桩 ----
const nodes = {};
function makeNode(id) {
  return {
    id, innerHTML: '', _html: '',
    classList: { toggle(){}, add(){}, remove(){}, contains(){ return false; } },
    dataset: {}, style: {}, setAttribute(){}, getAttribute(){ return null; },
    querySelector(){ return makeNode('q'); }, querySelectorAll(){ return []; },
    insertAdjacentHTML(pos, html){ this._html += html; }, getElementById(id){ return getNode(id); }
  };
}
function getNode(id){ if (!nodes[id]) nodes[id] = makeNode(id); return nodes[id]; }
const documentStub = { getElementById: getNode, querySelector(){ return makeNode('main'); } };

const sandbox = {
  console, document: documentStub,
  localStorage: (() => { const m = new Map(); return { getItem: k => m.has(k)?m.get(k):null, setItem:(k,v)=>m.set(k,String(v)), removeItem:k=>m.delete(k) }; })(),
  alert: () => {}, window: {},
  showDetail: function(){}, renderDetail: function(){}
};
sandbox.window = sandbox; sandbox.globalThis = sandbox;
vm.createContext(sandbox);

function load(f, bridge) {
  let code = fs.readFileSync(path.join(ROOT, f), 'utf8');
  if (bridge) code += '\n;' + bridge;
  vm.runInContext(code, sandbox, { filename: f });
}
load('real_data.js', 'if (typeof REAL_STOCK_DATA !== "undefined") globalThis.REAL_STOCK_DATA = REAL_STOCK_DATA;');
load('management_speech_data.js', 'if (typeof MANAGEMENT_SPEECHES !== "undefined") globalThis.MANAGEMENT_SPEECHES = MANAGEMENT_SPEECHES;');
load('js/detail.js');
load('js/panels.js');
load('js/panels_tech.js');
load('js/panels_fund.js');
load('js/panels_sent.js', 'if (typeof getManagementSpeeches !== "undefined") globalThis.getManagementSpeeches = getManagementSpeeches;' +
  'if (typeof renderManagementSpeeches !== "undefined") globalThis.renderManagementSpeeches = renderManagementSpeeches;');

const byd = (sandbox.REAL_STOCK_DATA || []).find(x => x.symbol === '002594.SZ');

console.log('--- 数据文件完整性 ---');
check('MANAGEMENT_SPEECHES 全局已定义', typeof sandbox.MANAGEMENT_SPEECHES === 'object' && !!sandbox.MANAGEMENT_SPEECHES);
check('覆盖全部 14 只样本股', Object.keys(sandbox.MANAGEMENT_SPEECHES || {}).length >= 14, Object.keys(sandbox.MANAGEMENT_SPEECHES || {}).length);
// 字段完整性
let fieldOk = true, badKey = null;
Object.keys(sandbox.MANAGEMENT_SPEECHES || {}).forEach(sym => {
  sandbox.MANAGEMENT_SPEECHES[sym].forEach(sp => {
    ['speaker','title','date','summary','source','query'].forEach(k => {
      if (sp[k] == null || sp[k] === '') { fieldOk = false; badKey = sym + '/' + (sp.speaker||'?') + ':' + k; }
    });
  });
});
check('每条发言含 speaker/title/date/summary/source/query 全字段', fieldOk, badKey);

console.log('--- 取数函数 ---');
check('getManagementSpeeches(002594.SZ) 返回非空', sandbox.getManagementSpeeches('002594.SZ').length >= 1);
check('getManagementSpeeches(缺失代码) 返回空数组', Array.isArray(sandbox.getManagementSpeeches('NONEXIST.SZ')) && sandbox.getManagementSpeeches('NONEXIST.SZ').length === 0);

console.log('--- 渲染：有数据（比亚迪）---');
const html = sandbox.renderManagementSpeeches(byd, sandbox.getManagementSpeeches('002594.SZ'));
check('渲染含面板标题“公司管理层公开言论”', html.indexOf('公司管理层公开言论') >= 0);
check('渲染含发言人“王传福”', html.indexOf('王传福') >= 0);
check('渲染含发言时职务“董事长兼总裁”', html.indexOf('董事长兼总裁') >= 0);
check('渲染含发言时间“2023-08”', html.indexOf('2023-08') >= 0);
check('渲染含主要内容（电动化上半场）', html.indexOf('电动化是上半场') >= 0);
check('渲染含“查看详情”链接文案', html.indexOf('查看详情') >= 0);
check('链接指向东方财富新闻检索（真实可访问）', html.indexOf('https://so.eastmoney.com/news/s?keyword=') >= 0);
check('链接 target="_blank"', html.indexOf('target="_blank"') >= 0);
check('链接 rel="noopener noreferrer"', html.indexOf('rel="noopener noreferrer"') >= 0);
check('链接含查询关键词（王传福 编码）', html.indexOf('%E7%8E%8B%E4%BC%A0%E7%A6%8F') >= 0);

console.log('--- 渲染：无数据降级 ---');
const empty = sandbox.renderManagementSpeeches({ name: '测试公司' }, []);
check('无数据时诚实降级占位', empty.indexOf('暂无该公司管理层公开言论样本') >= 0);

console.log('\n结果: ' + pass + ' 通过, ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
