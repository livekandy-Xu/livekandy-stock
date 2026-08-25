// 走势历史「实时双源比对」前端接线验证（jsdom + 模拟 fetch）
// 验证：drCrossValidate('tech_range') 同步返回「比对中」占位，并异步触发 drCVTechRange，
// 调用 /api/rigor/price-compare 后把抽屉内交叉验证行更新为 通过/偏差/仅单源/离线兜底。
const { JSDOM } = require('jsdom');
const fs = require('fs');

let pass = 0, fail = 0;
function ok(cond, msg) { if (cond) { pass++; console.log('  ✅ ' + msg); } else { fail++; console.log('  ❌ ' + msg); } }
const sleep = ms => new Promise(r => setTimeout(r, ms));

function makeDrawer() {
  // 模拟「📊 数据说明」抽屉内的交叉验证行
  global.window.document.body.innerHTML =
    '<div class="section-explain-drawer" id="dataRigorDrawer">' +
    '  <div class="se-drawer-body"><div class="data-rigor-grid">' +
    '    <div class="dr-row dr-row-cv"><div class="dr-key">实时交叉验证</div>' +
    '      <div class="dr-val dr-cv-pending" id="dr-cv-val">比对中…</div></div>' +
    '  </div></div></div>';
}

async function run() {
  const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>',
    { runScripts: 'dangerously', pretendToBeVisual: true, url: 'http://localhost/' });
  global.window = dom.window;
  global.document = dom.window.document;
  // 注意：不要覆盖 global.setTimeout，否则会与 jsdom 内部实现互相递归导致栈溢出。

  // 桩：页面其它脚本提供的共享助手（仅本测试用）
  Object.assign(dom.window, {
    console,
    hxEsc: undefined,
  });

  const code = fs.readFileSync('js/section_data_rigor.js', 'utf8') +
    '\n;window.drCrossValidate = drCrossValidate; window.drCVTechRange = drCVTechRange;';
  try { dom.window.eval(code); } catch (e) { console.log('eval error:', e.message); process.exit(1); }

  const SYM = '000333.SZ';
  const cv = dom.window.drCrossValidate;

  // —— 1) 同步返回占位 ——
  console.log('\n=== 1) 同步占位 ===');
  const r0 = cv('tech_range', SYM);
  ok(r0 && r0.status === 'pending', 'drCrossValidate(tech_range) 同步返回 pending');
  ok(/比对中/.test(r0.text), '占位文案含「比对中」: ' + r0.text);

  // —— 2) 双源一致通过 ——
  console.log('\n=== 2) 双源一致 (pass) ===');
  makeDrawer();
  dom.window.fetch = () => Promise.resolve({ json: () => Promise.resolve({
    ok: true, status: 'pass',
    text: '✅ 一致性通过：腾讯 85.620 元 ≈ 新浪 85.620 元，偏差 0.00%（阈值 1%）',
    tencent: { price: 85.62, ok: true }, sina: { price: 85.62, ok: true }
  }) });
  cv('tech_range', SYM);
  await sleep(20);
  let el = dom.window.document.querySelector('#dr-cv-val');
  ok(/一致性通过/.test(el.textContent), 'pass: 文案更新为「一致性通过」: ' + el.textContent);
  ok(el.className.indexOf('dr-cv-pass') >= 0, 'pass: 状态类 dr-cv-pass');

  // —— 3) 偏差 >1% (fail) ——
  console.log('\n=== 3) 偏差 (fail) ===');
  makeDrawer();
  dom.window.fetch = () => Promise.resolve({ json: () => Promise.resolve({
    ok: true, status: 'fail',
    text: '⚠️ 校验偏差：腾讯 86.000 元 vs 新浪 85.000 元，偏差 1.17%（阈值 1%）',
    tencent: { price: 86.0, ok: true }, sina: { price: 85.0, ok: true }
  }) });
  cv('tech_range', SYM);
  await sleep(20);
  el = dom.window.document.querySelector('#dr-cv-val');
  ok(/校验偏差/.test(el.textContent), 'fail: 文案更新为「校验偏差」: ' + el.textContent);
  ok(el.className.indexOf('dr-cv-fail') >= 0, 'fail: 状态类 dr-cv-fail');

  // —— 4) 仅单源可达 (na) ——
  console.log('\n=== 4) 仅单源 (na) ===');
  makeDrawer();
  dom.window.fetch = () => Promise.resolve({ json: () => Promise.resolve({
    ok: true, status: 'na',
    text: '⚠️ 仅单源可达：腾讯 抓取成功、新浪 失败（诚实标 —），无法双源比对',
    tencent: { price: 85.62, ok: true }, sina: { ok: false, error: 'timeout' }
  }) });
  cv('tech_range', SYM);
  await sleep(20);
  el = dom.window.document.querySelector('#dr-cv-val');
  ok(/仅单源/.test(el.textContent), 'na: 文案含「仅单源」: ' + el.textContent);
  ok(el.className.indexOf('dr-cv-na') >= 0, 'na: 状态类 dr-cv-na');

  // —— 5) 离线兜底（实时失败 + 有新浪快照）——
  console.log('\n=== 5) 离线兜底（有快照）===');
  makeDrawer();
  dom.window.QUOTE_SPOT_SINA = { bySymbol: { '000333.SZ': { price: 85.62, name: '美的集团' } } };
  dom.window.fetch = () => Promise.reject(new Error('network down'));
  cv('tech_range', SYM);
  await sleep(20);
  el = dom.window.document.querySelector('#dr-cv-val');
  ok(/新浪快照/.test(el.textContent), 'fallback(有快照): 文案含「新浪快照」: ' + el.textContent);

  // —— 6) 离线兜底（无快照）——
  console.log('\n=== 6) 离线兜底（无快照）===');
  makeDrawer();
  dom.window.QUOTE_SPOT_SINA = undefined;
  dom.window.fetch = () => Promise.reject(new Error('network down'));
  cv('tech_range', SYM);
  await sleep(20);
  el = dom.window.document.querySelector('#dr-cv-val');
  ok(/无离线快照/.test(el.textContent), 'fallback(无快照): 文案含「无离线快照」: ' + el.textContent);

  // —— 7) 抽屉已关闭则不报错 ——
  console.log('\n=== 7) 抽屉关闭防抖 ===');
  dom.window.document.body.innerHTML = '';  // 抽屉消失
  dom.window.fetch = () => Promise.resolve({ json: () => Promise.resolve({ ok: true, status: 'pass', text: 'x', tencent: {}, sina: {} }) });
  let threw = false;
  try { cv('tech_range', SYM); await sleep(20); } catch (e) { threw = true; }
  ok(!threw, '抽屉关闭时异步更新不抛异常');

  console.log('\n=== 结果: ' + pass + ' 通过 / ' + fail + ' 失败 ===');
  process.exit(fail ? 1 : 0);
}

run().catch(e => { console.error('FATAL', e); process.exit(1); });
