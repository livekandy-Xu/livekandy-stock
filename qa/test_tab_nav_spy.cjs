/**
 * QA 回归测试：详情页顶部锚点导航高亮（initDetailNavSpy，基于滚动位置 scrollspy）
 * ---------------------------------------------------------------------------
 * 被测对象：js/detail.js -> initDetailNavSpy(navId, items)
 * 调用方  ：detailNav(detail.js) / techNav(panels_tech.js:1430)
 *           fundNav(panels_fund.js:82) / sentNav(panels_sent.js:792)
 *
 * 测试方式：JSDOM 构建真实 DOM + 桩 getBoundingClientRect（模拟布局）+ 桩 rAF，
 *          直接加载 **未经修改的** js/detail.js 源文件（<script> 方式，与浏览器一致）。
 *
 * 与旧版（IntersectionObserver + rootMargin 桩）的区别：旧版只验证"逻辑上取首个可见项"，
 * 但 IntersectionObserver 的 root/rootMargin 在真实浏览器极易因滚动根判定偏差而不触发回调，
 * 导致高亮焊死、不跟随滚动——这正是两次修复都未解决用户问题的根因。本版用 getBoundingClientRect
 * 模拟真实布局并真正派发 scroll 事件，验证"高亮随屏幕观看位置自动变化"。
 *
 * 负向对照：QA_MUTANT=legacy 时加载 qa/_mutant_navspy_legacy.js（修复前"永远高亮末项"实现），
 *          核心行为断言应失败，证明本套件具备鉴别力。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const ROOT = path.resolve(__dirname, '..');
const DETAIL_JS = path.join(ROOT, 'js', 'detail.js');
const PANELS_JS = path.join(ROOT, 'js', 'panels.js');
const MUTANT_JS = path.join(__dirname, '_mutant_navspy_legacy.js');
// order 变异体：把 syncActive 还原成「按 items 数组顺序遍历 + break」的旧实现，
// 用于验证 F6 套件确有鉴别力（能抓出「点⑧行业赛道却亮④指标」这类顺序错位）。
const MUTANT_ORDER_JS = path.join(__dirname, '_mutant_navspy_order.js');

const MUTANT = process.env.QA_MUTANT === 'legacy';
const MUTANT_ORDER = process.env.QA_MUTANT === 'order';
const TARGET_JS = MUTANT ? MUTANT_JS : (MUTANT_ORDER ? MUTANT_ORDER_JS : DETAIL_JS);

// ---------------------------------------------------------------- 测试框架 --
const results = [];
let currentSuite = '';

function suite(name) { currentSuite = name; }
function test(name, fn) {
  const full = `[${currentSuite}] ${name}`;
  try {
    fn();
    results.push({ name: full, ok: true });
    console.log(`  \u2713 ${name}`);
  } catch (err) {
    results.push({ name: full, ok: false, err: err && err.message ? err.message : String(err) });
    console.log(`  \u2717 ${name}`);
    console.log(`      ${err && err.message ? err.message : err}`);
  }
}
function assert(cond, msg) { if (!cond) throw new Error(msg || 'assertion failed'); }
function assertEqual(actual, expected, msg) {
  if (actual !== expected) throw new Error(`${msg || 'assertEqual'}: expected <${expected}>, got <${actual}>`);
}

// -------------------------------------------------- 真实源码：导航项数据 --
function readNavItems(constName) {
  const src = fs.readFileSync(PANELS_JS, 'utf8');
  const m = new RegExp(`const\\s+${constName}\\s*=\\s*(\\[[\\s\\S]*?\\]);`).exec(src);
  if (!m) throw new Error(`无法从 panels.js 解析 ${constName}`);
  // eslint-disable-next-line no-eval
  return eval(m[1]);
}
function readDetailNavItems(constName) {
  const src = fs.readFileSync(DETAIL_JS, 'utf8');
  const m = new RegExp(`const\\s+${constName}\\s*=\\s*(\\[[\\s\\S]*?\\]);`).exec(src);
  if (!m) throw new Error(`无法从 detail.js 解析 ${constName}`);
  // eslint-disable-next-line no-eval
  return eval(m[1]);
}

// ------------------------------------------------------------ JSDOM 环境 --
const SECTION_H = 300;     // 每个 section 高度
const ROOT_H = 800;        // 滚动容器视口高度
let _scrollOffset = 0;     // 当前滚动偏移（模拟 scrollTop）

function setup(opts) {
  opts = opts || {};
  const navs = opts.navs || [];
  const mainScrollable = opts.mainScrollable !== false;
  const missing = new Set(opts.missingSections || []);

  function renderNav(nav) {
    const links = nav.items
      .map((it) => `<a href="javascript:void(0)" data-target="${it[0]}">${it[1]}</a>`)
      .join('');
    return `<nav class="detail-nav" id="${nav.id}">${links}</nav>`;
  }
  // nav.domOrder：可选，指定 section 在页面中的**真实 DOM 顺序**（id 数组）。
  // 缺省时等于 items 顺序。用于复现「菜单数组顺序 ≠ 页面 DOM 顺序」（基本面真实缺陷场景）。
  function domOrderOf(nav) {
    return nav.domOrder || nav.items.map((it) => it[0]);
  }
  function renderSections(nav) {
    const order = domOrderOf(nav);
    const labelOf = {};
    nav.items.forEach((it) => { labelOf[it[0]] = it[1]; });
    return order
      .filter((id) => !missing.has(id))
      .map((id, i) => `<div id="${id}" class="section-box">${labelOf[id] || id} (dom ${i})</div>`)
      .join('');
  }

  const navHTML = navs.map(renderNav).join('');
  const secHTML = navs.map(renderSections).join('');
  const mainStyle = mainScrollable ? 'overflow-y:auto;max-height:100vh' : 'overflow-y:visible';
  const body = `<div class="main" id="mainContent" style="${mainStyle}">${navHTML}${secHTML}</div>`;

  const dom = new JSDOM(`<!DOCTYPE html><html><body>${body}</body></html>`, { runScripts: 'dangerously' });
  const win = dom.window;
  const doc = win.document;

  // 关键：用 getBoundingClientRect 模拟布局（section 按文档顺序堆叠，top = i*H - scrollOffset）。
  function layout() {
    navs.forEach((nav) => {
      // 布局按**真实 DOM 顺序**堆叠（而非菜单数组顺序）——这是复现错位 Bug 的关键。
      domOrderOf(nav).forEach((id, i) => {
        const el = doc.getElementById(id);
        if (!el) return;
        el.getBoundingClientRect = function () {
          const top = i * SECTION_H - _scrollOffset;
          return { top, bottom: top + SECTION_H, left: 0, right: 0, width: 0, height: SECTION_H };
        };
      });
    });
    const mc = doc.getElementById('mainContent');
    if (mc) {
      mc.getBoundingClientRect = function () {
        return { top: 0, bottom: ROOT_H, left: 0, right: 0, width: 1000, height: ROOT_H };
      };
    }
  }
  layout();

  // rAF：同步执行，保证 scroll 回调立即生效（测试时序可控）
  win.requestAnimationFrame = function (fn) { fn(0); return 1; };

  // 加载真实 js/detail.js（或 mutant）
  const script = doc.createElement('script');
  script.textContent = fs.readFileSync(TARGET_JS, 'utf8');
  doc.body.appendChild(script);
  const bridge = doc.createElement('script');
  bridge.textContent = 'window.__qa = { initDetailNavSpy: initDetailNavSpy, navSpyCleanup: _navSpyCleanup };';
  doc.body.appendChild(bridge);
  assert(win.__qa && typeof win.__qa.initDetailNavSpy === 'function',
    'detail.js 未成功加载或 initDetailNavSpy 不可用');

  // 派发 scroll 事件（同时触发 #mainContent 与 window 上的监听，兼容两种布局）
  function fireScroll() {
    layout();
    const mc = doc.getElementById('mainContent');
    if (mc) mc.dispatchEvent(new win.Event('scroll'));
    win.dispatchEvent(new win.Event('scroll'));
  }

  return {
    win, doc,
    // 设定滚动偏移并派发 scroll
    scrollTo(offset) { _scrollOffset = offset; fireScroll(); },
    // 模拟点击锚点（scrollToSection 内部 scrollIntoView）
    clickTarget(id) {
      const el = doc.getElementById(id);
      assert(el, `clickTarget: 找不到 #${id}`);
      el.scrollIntoView = function () {
        const idx = domOrderOf(navs[0]).indexOf(id); // 按真实 DOM 位置对齐（block:start 语义）
        _scrollOffset = idx * SECTION_H;
        fireScroll();
      };
      win.scrollToSection(id);
    },
    init: (navId, items) => win.__qa.initDetailNavSpy(navId, items),
    active(navId) {
      const nav = doc.getElementById(navId);
      const act = Array.from(nav.querySelectorAll('a.active'));
      assert(act.length <= 1, `nav#${navId} 同时有 ${act.length} 个 .active（高亮应唯一）`);
      return act.length ? act[0].getAttribute('data-target') : null;
    },
    activeCount(navId) {
      return doc.getElementById(navId).querySelectorAll('a.active').length;
    },
  };
}

const SIMPLE = [['s1', '一'], ['s2', '二'], ['s3', '三'], ['s4', '四'], ['s5', '五']];

console.log('\n=== StockInsight 顶部导航高亮 回归测试 (scrollspy) ===');
console.log(MUTANT
  ? '模式：负向对照 (QA_MUTANT=legacy) —— 加载修复前实现，期望核心断言失败\n'
  : `模式：正式回归 —— 被测源 ${path.relative(ROOT, DETAIL_JS)}\n`);

if (MUTANT) {
  // ---- 负向对照：仅证明 mutant 复现"永远高亮末项"缺陷 ----
  suite('NEG 负向对照（mutant 应复现原始 Bug）');
  test('进入面板 → 高亮末项而非首项（原始缺陷）', () => {
    const env = setup({ navs: [{ id: 'techNav', items: SIMPLE }] });
    env.init('techNav', SIMPLE);
    assertEqual(env.active('techNav'), 's5', 'mutant 应高亮末项 s5');
  });
  test('滚动后高亮仍焊死在末项（不跟随滚动）', () => {
    const env = setup({ navs: [{ id: 'techNav', items: SIMPLE }] });
    env.init('techNav', SIMPLE);
    env.scrollTo(600); // 足以让 s3 进入阈值
    assertEqual(env.active('techNav'), 's5', 'mutant 滚动后仍应高亮末项 s5');
  });
  summary();
  process.exit(results.some((r) => !r.ok) ? 1 : 0);
}

// =========================================================================
suite('F0 环境与前置条件');
// =========================================================================
test('JSDOM 能从 style 正确计算 overflow-y（测试基座自检）', () => {
  const env = setup({ navs: [{ id: 'techNav', items: SIMPLE }] });
  const mc = env.doc.getElementById('mainContent');
  assertEqual(env.win.getComputedStyle(mc).overflowY, 'auto',
    'JSDOM getComputedStyle 未返回 overflow-y:auto，测试基座不可信');
});
test('detail.js 作为经典脚本可无异常加载并暴露 initDetailNavSpy', () => {
  const env = setup({ navs: [{ id: 'techNav', items: SIMPLE }] });
  assertEqual(typeof env.win.__qa.initDetailNavSpy, 'function', 'initDetailNavSpy 类型');
});

// =========================================================================
suite('F1 进入面板 → 首项高亮（1评估 应为选中态）');
// =========================================================================
test('scrollTop=0 时高亮第一项 s1', () => {
  const env = setup({ navs: [{ id: 'techNav', items: SIMPLE }] });
  env.scrollTo(0);
  env.init('techNav', SIMPLE);
  assertEqual(env.active('techNav'), 's1', '进入应高亮首项');
});
test('真实 TECH_NAV_ITEMS：进入技术面高亮「评估」', () => {
  const items = readNavItems('TECH_NAV_ITEMS');
  const env = setup({ navs: [{ id: 'techNav', items }] });
  env.scrollTo(0);
  env.init('techNav', items);
  assertEqual(env.active('techNav'), 'techGauge', '技术面进入应高亮「评估」');
});
test('真实 intrinsicNavItems：进入内在估值高亮「数据状态」', () => {
  const items = readDetailNavItems('intrinsicNavItems');
  const env = setup({ navs: [{ id: 'detailNav', items }] });
  env.scrollTo(0);
  env.init('detailNav', items);
  assertEqual(env.active('detailNav'), 'dataStatusBox', '内在估值进入应高亮「数据状态」');
});
test('高亮唯一（同一时刻仅一个 .active）', () => {
  const env = setup({ navs: [{ id: 'techNav', items: SIMPLE }] });
  env.scrollTo(0);
  env.init('techNav', SIMPLE);
  assertEqual(env.activeCount('techNav'), 1, '应恰好 1 个高亮');
});

// =========================================================================
suite('F2 滚动/点击跟随：高亮随观看位置自动变化');
// =========================================================================
test('向下滚动到 s3 区域 → 高亮 s3（非 s1 焊死）', () => {
  const env = setup({ navs: [{ id: 'techNav', items: SIMPLE }] });
  env.scrollTo(0);
  env.init('techNav', SIMPLE);
  env.scrollTo(600); // s3 顶=0 进入阈值，s4 顶=300 越界
  assertEqual(env.active('techNav'), 's3', '滚动后应高亮 s3');
});
test('继续滚动到 s5 区域 → 高亮 s5', () => {
  const env = setup({ navs: [{ id: 'techNav', items: SIMPLE }] });
  env.scrollTo(0);
  env.init('techNav', SIMPLE);
  env.scrollTo(1400); // s5 顶=300? 1400 offset → s5 top=1200-1400=-200<=100; s4 top=900-1400=-500<=100; 末越界: s5 后无段 → active=s5
  assertEqual(env.active('techNav'), 's5', '滚到底应高亮 s5');
});
test('向上回滚 → 高亮回到上方段', () => {
  const env = setup({ navs: [{ id: 'techNav', items: SIMPLE }] });
  env.scrollTo(0);
  env.init('techNav', SIMPLE);
  env.scrollTo(600);
  assertEqual(env.active('techNav'), 's3', '先滚到 s3');
  env.scrollTo(0);
  assertEqual(env.active('techNav'), 's1', '回滚到顶应回到 s1');
});
test('点击锚点 scrollToSection → 目标段变高亮（6动量 场景）', () => {
  const items = readNavItems('TECH_NAV_ITEMS'); // 第6项索引5 = momentumCard
  const env = setup({ navs: [{ id: 'techNav', items }] });
  env.scrollTo(0);
  env.init('techNav', items);
  const target = items[5][0]; // momentumCard
  env.clickTarget(target);
  assertEqual(env.active('techNav'), target, '点击后目标段应高亮');
});
test('真实 FUND_NAV_ITEMS：点击「同业对比」→ 高亮同业对比', () => {
  const items = readNavItems('FUND_NAV_ITEMS');
  const env = setup({ navs: [{ id: 'fundNav', items }] });
  env.scrollTo(0);
  env.init('fundNav', items);
  const target = 'peerCompareBox';
  env.clickTarget(target);
  assertEqual(env.active('fundNav'), target, '点击后同业对比应高亮');
});
test('真实 SENT_NAV_ITEMS：滚动到「新闻」→ 高亮新闻', () => {
  const items = readNavItems('SENT_NAV_ITEMS');
  const env = setup({ navs: [{ id: 'sentNav', items }] });
  env.scrollTo(0);
  env.init('sentNav', items);
  // 找到新闻段索引，滚动使其 top<=OFFSET
  const idx = items.findIndex((it) => it[0] === 'sentNews');
  env.scrollTo(idx * SECTION_H);
  assertEqual(env.active('sentNav'), 'sentNews', '新闻段应高亮');
});

// =========================================================================
suite('F3 缺失 section / 重复 re-init 健壮性');
// =========================================================================
test('nav 引用的 section 在 DOM 缺失（如 momentumCard 未渲染）时不抛错，其余正常', () => {
  const items = readNavItems('TECH_NAV_ITEMS').concat([['ghostSection', '幽灵']]);
  const env = setup({ navs: [{ id: 'techNav', items }], missingSections: ['ghostSection'] });
  env.scrollTo(0);
  env.init('techNav', items); // 不应抛错
  assertEqual(env.active('techNav'), 'techGauge', '缺失段不应破坏高亮');
});
test('同一 nav 重复 init 不抛错且高亮仍正确（re-init 清理旧监听）', () => {
  const env = setup({ navs: [{ id: 'techNav', items: SIMPLE }] });
  env.scrollTo(0);
  env.init('techNav', SIMPLE);
  env.init('techNav', SIMPLE); // 第二次 init 应清理旧的 scroll 监听
  env.scrollTo(600);
  assertEqual(env.active('techNav'), 's3', 're-init 后滚动跟随仍正确');
  assertEqual(env.activeCount('techNav'), 1, 're-init 后高亮唯一');
});

// =========================================================================
suite('F4 序号前缀一致性（买卖测算/内在估值/技术面/基本面/情绪面统一）');
// =========================================================================
test('renderSectionNav 为每项注入 ①-⑫ 序号', () => {
  const src = fs.readFileSync(PANELS_JS, 'utf8');
  const nums = ['①','②','③','④','⑤','⑥','⑦','⑧','⑨','⑩','⑪','⑫'];
  nums.forEach((n) => assert(src.includes("'" + n + "'"), `renderSectionNav 缺少序号 ${n}`));
});
test('detail.js 内联导航也为 trade/intrinsic 注入序号', () => {
  const src = fs.readFileSync(DETAIL_JS, 'utf8');
  assert(src.includes("const nums = ['①'"), 'detail.js 内联导航未注入序号数组');
});

// =========================================================================
suite('F5 双 spy 互相清理回归（面板自建 nav 不被 shared detailNav 覆盖）');
// 根因：showDetailPane 对【所有】Tab 都执行末尾的 detailNav 设置块，
// 其内部 initDetailNavSpy('detailNav') 开头的 _navSpyCleanup() 会清掉
// 面板(技术/基本面/情绪面)刚建好的 techNav/fundNav/sentNav 监听 →
// 菜单出现但不跟随。修复后仅 trade/intrinsic 走共享 detailNav。
// =========================================================================
test('技术面：面板自建 techNav 被 spy、detailNav 不被 spy、且 techNav 真实跟随滚动', () => {
  const NAV_ITEMS = readNavItems('TECH_NAV_ITEMS');
  const dom = new JSDOM(`<!DOCTYPE html><html><body>
    <div class="main" id="mainContent" style="overflow-y:auto;max-height:100vh">
      <nav class="detail-nav" id="detailNav"></nav>
      <div class="detail-tab-pane" id="tab-tech"></div>
    </div></body></html>`, { runScripts: 'dangerously' });
  const win = dom.window, doc = win.document;
  function stubLayout() {
    NAV_ITEMS.forEach((it, i) => {
      const el = doc.getElementById(it[0]);
      if (!el) return;
      el.getBoundingClientRect = function () {
        const top = i * 300 - _scrollOffset;
        return { top, bottom: top + 300, left: 0, right: 0, width: 0, height: 300 };
      };
    });
  }
  NAV_ITEMS.forEach((it) => { const d = doc.createElement('div'); d.id = it[0]; doc.getElementById('tab-tech').appendChild(d); });
  win.requestAnimationFrame = (fn) => { fn(0); return 1; };
  const script = doc.createElement('script'); script.textContent = fs.readFileSync(DETAIL_JS, 'utf8'); doc.body.appendChild(script);
  // 模拟 renderTechPanel：在 #tab-tech 内建 techNav + sections 并 spy 它
  const fakeRender = function () {
    const tab = doc.getElementById('tab-tech');
    tab.innerHTML = '<nav class="detail-nav detail-nav--pane" id="techNav">' +
      NAV_ITEMS.map((it) => '<a href="javascript:void(0)" data-target="' + it[0] + '" onclick="scrollToSection(\'' + it[0] + '\')">' + it[1] + '</a>').join('') +
      '</nav>' + NAV_ITEMS.map((it) => '<div id="' + it[0] + '">' + it[1] + '</div>').join('');
    stubLayout();
    win.initDetailNavSpy('techNav', NAV_ITEMS);
  };
  assert(typeof win.registerDetailTab === 'function', 'registerDetailTab 未暴露为全局');
  win.registerDetailTab('tech', '技术面', fakeRender);
  // 记录所有 initDetailNavSpy 调用（用于断言 shared detailNav 未被调用）
  const calls = [];
  const origSpy = win.initDetailNavSpy;
  win.initDetailNavSpy = function (navId, items) { calls.push(navId); return origSpy.call(win, navId, items); };
  // 触发 showDetailPane('tech')
  win.showDetailPane('tech', { id: 'X' });
  assert(calls.includes('techNav'), '面板自建 techNav 应被 spy');
  assert(!calls.includes('detailNav'), '非共享 Tab 不应再 spy detailNav（否则会清理掉 techNav 监听）');
  const detailNav = doc.getElementById('detailNav');
  assertEqual(detailNav.style.display, 'none', '非共享 Tab 时 detailNav 应隐藏');
  // techNav 应真实跟随滚动（监听未被清理）
  const techNav = doc.getElementById('techNav');
  assert(techNav.querySelector('a.active'), '进入技术面后 techNav 应有高亮项');
  // 滚动到底 → 应高亮末项（证明 spy 存活且跟随）
  _scrollOffset = NAV_ITEMS.length * 300;
  stubLayout();
  const mc = doc.getElementById('mainContent');
  if (mc) mc.dispatchEvent(new win.Event('scroll'));
  win.dispatchEvent(new win.Event('scroll'));
  const activeLast = techNav.querySelector('a.active');
  const lastId = NAV_ITEMS[NAV_ITEMS.length - 1][0];
  assertEqual(activeLast ? activeLast.getAttribute('data-target') : null, lastId,
    '滚动到底 techNav 应高亮末项（证明 spy 未被清理、真实跟随）');
});

// =========================================================================
suite('F6 菜单数组顺序 ≠ 页面 DOM 顺序（基本面点⑧行业赛道却亮④指标 的真实缺陷）');
// 根因：旧 syncActive 按 items 数组顺序遍历，遇首个 top>OFFSET 就 break，
// 隐含假设「数组顺序 == DOM 顺序」。基本面 FUND_NAV_ITEMS 曾把 深度研究/同业/财报体检
// 排在 行业赛道 之前，而页面上它们在最后 → 遍历在「深度研究」处提前 break，
// 高亮永远停在其前一项「指标」。修复：先按元素实际视口位置排序再判定。
// =========================================================================
const MIX_ITEMS = [['a', '一'], ['b', '二'], ['c', '三'], ['d', '四'], ['e', '五']];
const MIX_DOM = ['a', 'b', 'e', 'c', 'd']; // 页面真实顺序：菜单第5项 e 实际排在第3位

test('滚动到 DOM 第3段(菜单第5项 e) → 高亮 e（旧实现会错停在 b）', () => {
  const env = setup({ navs: [{ id: 'fundNav', items: MIX_ITEMS, domOrder: MIX_DOM }] });
  env.scrollTo(0);
  env.init('fundNav', MIX_ITEMS);
  env.scrollTo(2 * SECTION_H); // 视口顶对齐 DOM 第3段 = e
  assertEqual(env.active('fundNav'), 'e', '应按实际位置高亮 e，而非按数组顺序错停');
});
test('滚动到 DOM 第4段(菜单第3项 c) → 高亮 c', () => {
  const env = setup({ navs: [{ id: 'fundNav', items: MIX_ITEMS, domOrder: MIX_DOM }] });
  env.scrollTo(0);
  env.init('fundNav', MIX_ITEMS);
  env.scrollTo(3 * SECTION_H);
  assertEqual(env.active('fundNav'), 'c', '应高亮 DOM 第4段 c');
});
test('顺序错配时高亮仍唯一', () => {
  const env = setup({ navs: [{ id: 'fundNav', items: MIX_ITEMS, domOrder: MIX_DOM }] });
  env.scrollTo(0);
  env.init('fundNav', MIX_ITEMS);
  env.scrollTo(2 * SECTION_H);
  assertEqual(env.activeCount('fundNav'), 1, '高亮项应唯一');
});
test('点击意图锁：点击菜单末项 → 立即高亮该项（不被相邻短段抢走）', () => {
  const env = setup({ navs: [{ id: 'fundNav', items: MIX_ITEMS, domOrder: MIX_DOM }] });
  env.scrollTo(0);
  env.init('fundNav', MIX_ITEMS);
  env.clickTarget('d');
  assertEqual(env.active('fundNav'), 'd', '点击后应立刻且稳定高亮被点项');
});

// 用户实测场景直接回归：菜单沿用「修复前的错序」、页面用真实 DOM 序，
// 滚到/点到「行业赛道」时，旧实现会停在「指标」（用户原话：点行业赛道，顶部却是指标选中）。
const FUND_OLD_MENU = [
  ['fundOverview', '概览'], ['fundTrend', '趋势'], ['fundRegion', '国内外'], ['fundMetrics', '指标'],
  ['fundDeep', '深度研究'], ['peerCompareBox', '同业对比'], ['earningsCheckBox', '财报体检'],
  ['fundIndustry', '行业赛道'], ['industryTrendBox', '行业景气'],
  ['fundHighRisk', '亮点风险'], ['fundVerdict', '综合评价'], ['fundReportNotes', '点评'],
];
const FUND_REAL_DOM = [
  'fundOverview', 'fundTrend', 'fundRegion', 'fundMetrics',
  'fundIndustry', 'industryTrendBox', 'fundHighRisk', 'fundVerdict',
  'fundDeep', 'earningsCheckBox', 'peerCompareBox', 'fundReportNotes',
];
test('用户实测场景：滚到「行业赛道」→ 高亮行业赛道（旧实现错停在「指标」）', () => {
  const env = setup({ navs: [{ id: 'fundNav', items: FUND_OLD_MENU, domOrder: FUND_REAL_DOM }] });
  env.scrollTo(0);
  env.init('fundNav', FUND_OLD_MENU);
  env.scrollTo(FUND_REAL_DOM.indexOf('fundIndustry') * SECTION_H);
  assertEqual(env.active('fundNav'), 'fundIndustry', '应高亮行业赛道，而非「指标」');
});
test('用户实测场景：点击「行业赛道」→ 高亮行业赛道', () => {
  const env = setup({ navs: [{ id: 'fundNav', items: FUND_OLD_MENU, domOrder: FUND_REAL_DOM }] });
  env.scrollTo(0);
  env.init('fundNav', FUND_OLD_MENU);
  env.clickTarget('fundIndustry');
  assertEqual(env.active('fundNav'), 'fundIndustry', '点击后应高亮行业赛道');
});

// ---- 源码级顺序守卫：FUND_NAV_ITEMS 必须等于 panels_fund.js 里的真实 DOM 出现顺序 ----
const FUND_JS = path.join(ROOT, 'js', 'panels_fund.js');
// id → 在 renderFundamentalPanel 源码体内定位它的锚串（子卡由其渲染函数调用点定位）
const FUND_ANCHOR = {
  fundOverview: 'id="fundOverview"',
  fundTrend: 'id="fundTrend"',
  fundRegion: 'renderRegionSplitCard(',
  fundMetrics: 'id="fundMetrics"',
  fundIndustry: 'id="fundIndustry"',
  industryTrendBox: 'id="industryTrendBox"',
  fundHighRisk: 'id="fundHighRisk"',
  fundVerdict: 'id="fundVerdict"',
  fundDeep: 'id="fundDeep"',
  earningsCheckBox: 'id="earningsCheckBox"',
  peerCompareBox: 'id="peerCompareBox"',
  fundReportNotes: 'id="fundReportNotes"',
};
function fundPanelBody() {
  const src = fs.readFileSync(FUND_JS, 'utf8');
  const start = src.indexOf('function renderFundamentalPanel');
  assert(start >= 0, '找不到 renderFundamentalPanel');
  const end = src.indexOf('\nfunction ', start + 10);
  return src.slice(start, end > 0 ? end : src.length);
}
test('FUND_NAV_ITEMS 顺序 == panels_fund.js 页面 DOM 出现顺序', () => {
  const body = fundPanelBody();
  const items = readNavItems('FUND_NAV_ITEMS');
  const pos = items.map((it) => {
    const anchor = FUND_ANCHOR[it[0]];
    assert(anchor, `FUND_ANCHOR 缺少 ${it[0]} 的定位锚串（新增菜单项请同步补充）`);
    const i = body.indexOf(anchor);
    assert(i >= 0, `renderFundamentalPanel 内找不到 ${it[0]}（菜单存在但页面无此段 → 死链）`);
    return { id: it[0], i };
  });
  for (let k = 1; k < pos.length; k++) {
    assert(pos[k].i > pos[k - 1].i,
      `菜单顺序与页面 DOM 顺序不一致：「${pos[k - 1].id}」在页面上排在「${pos[k].id}」之后，` +
      '会导致点某项却高亮另一项。请同步 FUND_NAV_ITEMS 与 renderFundamentalPanel 的段序。');
  }
});
test('基本面页面手写 .fund-seg-n 序号 == 该段在 FUND_NAV_ITEMS 中的序号', () => {
  const body = fundPanelBody();
  const items = readNavItems('FUND_NAV_ITEMS');
  const NUMS = ['①', '②', '③', '④', '⑤', '⑥', '⑦', '⑧', '⑨', '⑩', '⑪', '⑫'];
  const re = /id="(fund[A-Za-z]+)">[\s\S]{0,160}?fund-seg-n">(.)<\/span>/g;
  let m, checked = 0;
  while ((m = re.exec(body)) !== null) {
    const id = m[1], num = m[2];
    const idx = items.findIndex((it) => it[0] === id);
    assert(idx >= 0, `页面段 ${id} 不在 FUND_NAV_ITEMS 中（菜单缺项）`);
    assertEqual(num, NUMS[idx],
      `页面段 ${id} 手写序号与菜单序号不一致（菜单第 ${idx + 1} 项）`);
    checked++;
  }
  assertEqual(checked, 8, '应校验到 8 个手写段序号');
});
test('detail.js 对 fundNav 也执行 numberizeSections（子卡③⑥⑩⑪ 页面内需带序号）', () => {
  const src = fs.readFileSync(DETAIL_JS, 'utf8');
  assert(!/navId\s*!==\s*'fundNav'[\s\S]{0,80}numberizeSections/.test(src),
    'fundNav 仍被排除在 numberizeSections 之外，段内子卡不会显示序号');
  assert(src.includes('numberizeSections(items)'), 'numberizeSections 未被调用');
});

summary();
process.exit(results.some((r) => !r.ok) ? 1 : 0);

function summary() {
  const pass = results.filter((r) => r.ok).length;
  const fail = results.length - pass;
  console.log(`\n=== 结果：${pass} 通过 / ${fail} 失败 / 共 ${results.length} ===`);
  if (fail) {
    console.log('失败项：');
    results.filter((r) => !r.ok).forEach((r) => console.log(`  - ${r.name}: ${r.err}`));
  }
}
