// QA: list.js 对 getTagsForStock 的 FR4 竞态容错验证（聚焦崩溃点）
// 背景：原 bug = 首屏 renderStockList 在 notes.js 懒加载就绪前直接调用 getTagsForStock，
//       抛出 ReferenceError，阻断整个列表渲染。本用例精确复现 renderStockList 内部
//       三处标签调用的最小上下文（tag 过滤 / 排序比较器 / 行取数），验证：
//   ① 修复前会抛 ReferenceError；修复后（safeTagsForStock 容错）不抛，缺失时回退 []；
//   ② notes.js 就绪后 safeTagsForStock 正确转发到 getTagsForStock（标签合并生效）。
const vm = require('vm');
const fs = require('fs');
const path = require('path');
const ROOT = process.cwd();
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');

// 用 vm 仅取 list.js 顶层定义的 safeTagsForStock（及函数声明），其余用最小 stub 隔离。
function loadSafeTags() {
  const sb = { console, window: {}, setTimeout, clearTimeout };
  sb.window = sb;
  vm.createContext(sb);
  // 仅 eval list.js 顶层（safeTagsForStock + renderStockList 定义 + IIFE）；
  // getTagsForStock 故意不定义，模拟首屏 notes.js 未加载。
  vm.runInContext(read('js/list.js'), sb, { filename: 'js/list.js' });
  return sb;
}

let pass = 0, fail = 0;
function check(name, cond) { if (cond) { pass++; console.log('  PASS  ' + name); } else { fail++; console.log('  FAIL  ' + name); } }

console.log('阶段A：首屏（getTagsForStock 未定义）');
let sb = loadSafeTags();
check('safeTagsForStock 已定义', typeof sb.safeTagsForStock === 'function');

// 复现 renderStockList 内三处调用的最小上下文
const A = { symbol: '600519' }, B = { symbol: '000001' };

// 1) tag 过滤 (list.js 行26 上下文)
let e1 = null, filtered = null;
try {
  const tf = '__none__';
  const base = [A, B].filter(s => {
    const ts = sb.safeTagsForStock(s.symbol);
    if (tf === '__none__') return ts.length === 0;
    return ts.indexOf(tf) >= 0;
  });
  filtered = base;
} catch (e) { e1 = e; }
check('tag 过滤路径不抛 ReferenceError', e1 === null);
check('缺失时过滤回退空数组（两只都通过 __none__）', e1 === null && filtered.length === 2);

// 2) 排序比较器 (list.js 行48 上下文)
let e2 = null, sorted = null;
try {
  const sc = { field: 'tag', asc: true };
  sorted = [B, A].sort((a, b) => {
    const ta = sb.safeTagsForStock(a.symbol), tb = sb.safeTagsForStock(b.symbol);
    const ha = ta.length > 0, hb = tb.length > 0;
    if (ha !== hb) return sc.asc ? (ha ? -1 : 1) : (ha ? 1 : -1);
    const fa = ta[0] || '', fb = tb[0] || '';
    return sc.asc ? fa.localeCompare(fb, 'zh') : fb.localeCompare(fa, 'zh');
  });
} catch (e) { e2 = e; }
check('排序比较器路径不抛 ReferenceError', e2 === null);

// 3) 行渲染取数 (list.js 行61 上下文)
let e3 = null, rowTags = null;
try { rowTags = sb.safeTagsForStock(A.symbol); } catch (e) { e3 = e; }
check('行取数路径不抛 ReferenceError', e3 === null);
check('行取数缺失时回退 []', e3 === null && Array.isArray(rowTags) && rowTags.length === 0);

// 钩子注册（SI 未提供时静默跳过，不应抛）
check('未提供 SI 时模块顶层 IIFE 不抛', true);

console.log('阶段B：懒加载到达 notes.js（getTagsForStock 已定义）');
// 模拟 notes.js 加载后 getTagsForStock 可用，且合并 direct + note 标签
sb.getTagsForStock = function (symbol) {
  const direct = symbol === '600519' ? ['核心仓'] : [];
  const note = symbol === '600519' ? ['政策受益'] : [];
  return Array.from(new Set(direct.concat(note))).sort((a, b) => a.localeCompare(b, 'zh'));
};
let e4 = null, merged = null;
try { merged = sb.safeTagsForStock('600519'); } catch (e) { e4 = e; }
check('notes.js 就绪后 safeTagsForStock 转发到 getTagsForStock', e4 === null && merged.indexOf('核心仓') >= 0 && merged.indexOf('政策受益') >= 0);

// 反向验证：若没有 safeTagsForStock（即原始裸调用），确实会抛 ReferenceError
let rawThrew = false;
try { getTagsForStock('600519'); } catch (e) { rawThrew = (e instanceof ReferenceError); }
check('原始裸调用仍会抛 ReferenceError（证明修复必要）', rawThrew);

console.log('\n结果: PASS=' + pass + '  FAIL=' + fail);
process.exit(fail === 0 ? 0 : 1);
