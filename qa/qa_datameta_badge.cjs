// QA：验证「时间徽标」新设计
//   1) 侧边栏 dataMetaBadge 只显示「行情更新时间」（来自 lastRefreshed）
//   2) 「更新全量数据」按钮旁的 fullDataAgeBadge 显示全量数据时间
//      （优先 stockinsight_full_refreshed 实时记录；无则回退 DATA_META.generatedAt 离线快照）
// 用 vm 沙箱加载真实 app.js，注入桩，分别调用两个渲染函数断言输出。
const fs = require('fs');
const vm = require('vm');
const path = require('path');

const APP = path.resolve(__dirname, '../js/app.js');
const DATA = path.resolve(__dirname, '../js/data.js');
const LIST = path.resolve(__dirname, '../js/list.js');
const appSrc = fs.readFileSync(APP, 'utf8');
const dataSrc = fs.readFileSync(DATA, 'utf8');
const listSrc = fs.readFileSync(LIST, 'utf8');

let pass = 0, fail = 0;
function ok(name, cond) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name); }
}

// ---- 沙箱桩 ----
const fakeEl = { innerHTML: '', title: '' };       // 侧边栏
const fakeFullEl = { textContent: '', className: '', title: '' }; // 按钮旁
const store = {};
function getEl(id) {
  if (id === 'dataMetaBadge') return fakeEl;
  if (id === 'fullDataAgeBadge') return fakeFullEl;
  return null;
}
const ctx = {
  console,
  setTimeout: () => {},            // 阻断 bootstrap 定时器
  clearTimeout: () => {},
  Date, Math, String, JSON, Object, Array,
  localStorage: {
    getItem: (k) => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); },
    removeItem: (k) => { delete store[k]; },
  },
  document: { getElementById: getEl, addEventListener: () => {}, visibilityState: 'visible' },
  window: { addEventListener: () => {} },
  allStocks: [
    { symbol: 'A.SH', lastRefreshed: new Date('2026-08-09T09:30:00').getTime() },
    { symbol: 'B.SZ', lastRefreshed: new Date('2026-08-10T17:03:00').getTime() },
    { symbol: 'C.HK', lastRefreshed: new Date('2026-08-08T15:00:00').getTime() },
  ],
  DATA_META: { generatedAt: '2026-08-03T01:26:03', source: 'manual' },
  // refreshAgeText 由 data.js 提供，qa 环境未加载 data.js，需桩一份同款逻辑
  refreshAgeText: (ts) => {
    if (!ts) return { text: '静态数据（点刷新更新）', cls: 'static' };
    const diff = Date.now() - ts;
    if (diff < 5 * 60 * 1000) return { text: '实时', cls: 'live' };
    const d = new Date(ts);
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return { text: '缓存（更新于 ' + hh + ':' + mm + '）', cls: 'cached' };
  },
};
// bootstrap 调用的函数全部 no-op，避免加载即崩
['setupServerSync','pullUserStateFromServer','pauseBootstrapSync','runSchemaMigrations',
 'init','checkDataServerHealth','renderSidebar','renderStockList','renderDetail',
 'saveWatchlist','showNotes','persistAllQuotes'].forEach(f => { ctx[f] = () => {}; });
ctx.window = ctx; // window===global

vm.createContext(ctx);
vm.runInContext(appSrc, ctx, { filename: 'app.js' });

// ================= 断言 =================
ok('renderDataMetaBadge 已定义', typeof ctx.renderDataMetaBadge === 'function');
ok('renderFullDataAgeBadge 已定义', typeof ctx.renderFullDataAgeBadge === 'function');

// ---- 侧边栏：只显示行情时间，不再含全量行 ----
fakeEl.innerHTML = ''; fakeEl.title = '';
ctx.renderDataMetaBadge();
console.log('  sidebar ->', JSON.stringify(fakeEl.innerHTML));
ok('侧边栏：显示「行情更新于」', fakeEl.innerHTML.includes('行情更新于'));
ok('侧边栏：最新 08-10 17:03', fakeEl.innerHTML.includes('08-10') && fakeEl.innerHTML.includes('17:03'));
ok('侧边栏：不再显示全量(离线快照)', !fakeEl.innerHTML.includes('全量数据(离线快照)'));
ok('侧边栏：单行（无 dmb-row 包装）', !fakeEl.innerHTML.includes('dmb-row'));

// ---- 按钮旁：离线快照回退（未点过「更新全量数据」按钮） ----
fakeFullEl.textContent = ''; fakeFullEl.className = ''; fakeFullEl.title = '';
ctx.renderFullDataAgeBadge();
console.log('  button  ->', JSON.stringify(fakeFullEl.textContent), '|', fakeFullEl.className);
ok('按钮旁：回退离线快照「全量数据(离线快照) 08-03 01:26」',
   fakeFullEl.textContent.includes('全量数据(离线快照)') && fakeFullEl.textContent.includes('08-03') && fakeFullEl.textContent.includes('01:26'));
ok('按钮旁：快照样式为 data-age static', fakeFullEl.className.includes('data-age') && fakeFullEl.className.includes('static'));

// ---- 按钮旁：点过「更新全量数据」按钮后显示真实完成时间 ----
store['stockinsight_full_refreshed'] = String(new Date('2026-08-10T16:30:00').getTime());
fakeFullEl.textContent = ''; fakeFullEl.className = ''; fakeFullEl.title = '';
ctx.renderFullDataAgeBadge();
console.log('  button(live) ->', JSON.stringify(fakeFullEl.textContent), '|', fakeFullEl.className);
ok('按钮旁：按钮时间优先，显示「全量数据」', fakeFullEl.textContent.includes('全量数据'));
ok('按钮旁：按钮时间优先后不再显示离线快照', !fakeFullEl.textContent.includes('离线快照'));
ok('按钮旁：实时/缓存样式非 static', !fakeFullEl.className.includes('static'));

// ---- 按钮旁：既无按钮记录也无离线快照 → 待更新 ----
delete store['stockinsight_full_refreshed'];
ctx.DATA_META = undefined;
fakeFullEl.textContent = ''; fakeFullEl.className = ''; fakeFullEl.title = '';
ctx.renderFullDataAgeBadge();
console.log('  button(none) ->', JSON.stringify(fakeFullEl.textContent));
ok('按钮旁：无任何来源显示「全量数据 待更新」', fakeFullEl.textContent.includes('全量数据 待更新'));

// ================= 静态接线检查（确保调用点已接入） =================
// app.js bootstrap 初始化时调用 renderFullDataAgeBadge
const bootWired = /renderDataMetaBadge\(\);\s*\n\s*if \(typeof renderFullDataAgeBadge/.test(appSrc);
ok('接线：app.js bootstrap 调用 renderFullDataAgeBadge', bootWired);
// data.js 行情刷新完成 finishRefresh 调用 renderFullDataAgeBadge
const refreshWired = /renderDataMetaBadge\(\);\s*\n\s*if \(typeof renderFullDataAgeBadge/.test(dataSrc);
ok('接线：data.js finishRefresh 调用 renderFullDataAgeBadge', refreshWired);
// data.js 全量刷新完成 finish 调用 renderFullDataAgeBadge
const fullWired = /if \(typeof renderDataMetaBadge === 'function'\) renderDataMetaBadge\(\);\s*\n\s*if \(typeof renderFullDataAgeBadge/.test(dataSrc);
ok('接线：data.js refreshAllFullData.finish 调用 renderFullDataAgeBadge', fullWired);
// list.js renderStockList 末尾兜底调用 renderFullDataAgeBadge（防止列表头重建擦掉时间）
const listWired = /if \(typeof renderFullDataAgeBadge === 'function'\) renderFullDataAgeBadge\(\);\s*\n\}/.test(listSrc);
ok('接线：list.js renderStockList 末尾兜底调用 renderFullDataAgeBadge', listWired);

console.log('\nRESULT: ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
