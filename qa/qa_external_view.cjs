/**
 * QA 回归测试：情绪面「外部观点」模块 (js/external_view.js) + 挂载接线
 * ---------------------------------------------------------------------------
 * 被测对象：
 *   - js/external_view.js  全部纯函数 / 渲染 / 抓取-提炼降级逻辑
 *   - js/panels.js         SENT_NAV_ITEMS 顺序（锚点顺序铁律）
 *   - js/panels_sent.js    renderSentimentPanel 是否渲染 sentExternal 外壳 + 调用 renderExternalView
 *
 * 测试方式：Node vm 沙箱 + 最小化 DOM / localStorage / fetch / parseLLMJson 桩，
 *           直接加载未修改的 js/external_view.js 源码（与浏览器同源），验证：
 *   ① XSS 转义（标题/正文/链接）② URL 安全校验 ③ 倾向归一 ④ 提及代码交集
 *   ⑤ 持久化读写（按 symbol 隔离）⑥ 三级降级（未配置 LLM / 正文过短 / 正常提炼）
 *   ⑦ 挂载接线（NAV 末项=外部观点；panels_sent 注入外壳并调用渲染）
 *
 * 不依赖真实服务器与浏览器；fetch 由桩按用例切换返回。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'js', 'external_view.js');
const PANELS_JS = path.join(ROOT, 'js', 'panels.js');
const PANELS_SENT_JS = path.join(ROOT, 'js', 'panels_sent.js');

// ---------------------------------------------------------------- 测试框架 --
const results = [];
const pending = [];
let currentSuite = '';
function suite(name) { currentSuite = name; console.log('\n# ' + name); }
function test(name, fn) {
  const full = `[${currentSuite}] ${name}`;
  const start = Date.now();
  const p = Promise.resolve().then(fn).then(function () {
    results.push({ name: full, ok: true, ms: Date.now() - start });
    console.log(`  \u2713 ${name}`);
  }).catch(function (err) {
    results.push({ name: full, ok: false, err: err && err.message ? err.message : String(err) });
    console.log(`  \u2717 ${name}`);
    console.log(`      ${err && err.message ? err.message : err}`);
  });
  pending.push(p);
  return p;
}
function assert(cond, msg) { if (!cond) throw new Error(msg || 'assertion failed'); }
function assertEqual(actual, expected, msg) {
  if (actual !== expected) throw new Error(`${msg || 'assertEqual'}: expected <${expected}>, got <${actual}>`);
}

// ---------------------------------------------------------------- 环境桩 ---
function makeLocalStorage() {
  const store = {};
  return {
    getItem(k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
    setItem(k, v) { store[k] = String(v); },
    removeItem(k) { delete store[k]; },
    _dump() { return store; }
  };
}

function makeEl() {
  const el = {
    _text: '', _html: '', _cls: '', value: '', style: {}, _listeners: {},
    setAttribute() {}, getAttribute() { return null; },
    addEventListener(ev, fn) { (this._listeners[ev] = this._listeners[ev] || []).push(fn); },
    focus() {}, querySelectorAll() { return []; },
  };
  Object.defineProperty(el, 'textContent', { get() { return this._text; }, set(v) { this._text = v; } });
  Object.defineProperty(el, 'innerHTML', { get() { return this._html; }, set(v) { this._html = v; } });
  Object.defineProperty(el, 'className', { get() { return this._cls; }, set(v) { this._cls = v; } });
  return el;
}

// 全局 fetch 控制器：通过 setFetchMode 切换抽取/提炼返回
let _fetchMode = 'ok';
let _lastFetchBody = null;
function _globalFetchMode() { return _fetchMode; }
// state 为「每个沙箱私有」的桩状态：测试框架并发执行 test()，若共用全局 _fetchMode
// 会互相污染（曾导致 archive_fail 用例读到 ok 分支）。未传 state 时回落到全局，兼容旧用例。
function makeFetch(state) {
  state = state || {};
  return function (url, opts) {
    const _fetchMode = state.mode || _globalFetchMode();
    _lastFetchBody = opts && opts.body ? opts.body : null;
    if (url === '/api/archive/store') {
      if (state.archiveCalls) state.archiveCalls.push(opts && opts.body ? JSON.parse(opts.body) : null);
      if (_fetchMode === 'archive_fail') {
        return Promise.resolve({ json: () => Promise.resolve({ ok: false, error: '归档仓不可用' }) });
      }
      return Promise.resolve({ json: () => Promise.resolve({
        ok: true, docId: 'external:deadbeefcafe0001', isNew: true, truncated: false
      }) });
    }
    if (url.indexOf('/api/archive/doc') === 0) {
      if (_fetchMode === 'archive_doc_fail') {
        return Promise.resolve({ json: () => Promise.resolve({ ok: false, error: 'not found' }) });
      }
      return Promise.resolve({ json: () => Promise.resolve({
        ok: true, doc: { id: 'external:deadbeefcafe0001', text_content: '归档全文内容<script>x</script>' }
      }) });
    }
    if (url === '/api/extract_url') {
      if (_fetchMode === 'extract_fail') {
        return Promise.resolve({ json: () => Promise.resolve({ ok: false, needManual: true, error: '抓取失败' }) });
      }
      return Promise.resolve({ json: () => Promise.resolve({
        ok: true, source: 'sina', title: '测试标题', author: '作者A',
        publishDate: '2026-08-08', text: '这是一段足够长的正文内容，用于验证 AI 提炼流程是否正常工作，包含投资相关观点。',
        extractMode: 'auto_html'
      }) });
    }
    if (url === '/api/llm') {
      if (_fetchMode === 'llm_notconfigured') {
        return Promise.resolve({ json: () => Promise.resolve({ ok: false, notConfigured: true }) });
      }
      // 正常返回：模拟 LLM 给出 JSON 文本
      const fake = JSON.stringify({
        summary: '一句话摘要', points: ['要点一', '要点二', '要点三'],
        stance: '看多', stanceReason: '基本面强劲', mentionedSymbols: ['600519.SH', 'FAKE.XX']
      });
      return Promise.resolve({ json: () => Promise.resolve({ ok: true, text: fake }) });
    }
    return Promise.resolve({ json: () => Promise.resolve({ ok: false }) });
  };
}

function parseLLMJson(text) {
  if (!text) return null;
  let t = String(text).trim();
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) t = fence[1].trim();
  const s = t.indexOf('{'), e = t.lastIndexOf('}');
  if (s >= 0 && e > s) t = t.slice(s, e + 1);
  try { return JSON.parse(t); } catch (err) { return null; }
}

// 构造沙箱并加载 external_view.js
// opts.mode：该沙箱私有的 fetch 桩模式（不污染其它并发用例）
function buildCtx(opts) {
  opts = opts || {};
  const state = { mode: opts.mode || '', archiveCalls: [] };
  const ls = makeLocalStorage();
  const els = {};
  function getEl(id) { if (!els[id]) els[id] = makeEl(); return els[id]; }

  const sandbox = {
    console,
    localStorage: ls,
    fetch: makeFetch(state),
    parseLLMJson,
    confirm: function () { return true; },
    allStocks: [
      { symbol: '600519.SH', name: '贵州茅台' },
      { symbol: '300274.SZ', name: '阳光电源' },
      { symbol: '00700.HK', name: '腾讯控股' },
    ],
    document: {
      getElementById: getEl,
      addEventListener() {},
      createElement() { return makeEl(); },
      body: { appendChild() {} },
    },
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  const code = fs.readFileSync(SRC, 'utf8');
  vm.runInContext(code, sandbox, { filename: 'external_view.js' });
  // 源码顶层 const 属于 context 的全局词法环境，不会成为 sandbox 对象属性，
  // 必须用同 context 求值才能读到（ctx.sandbox.EV_FULLTEXT_MIN 恒为 undefined）。
  const K = (name) => vm.runInContext(name, sandbox);
  return { sandbox, ls, els, getEl, state, K };
}

// 读取源码常量 / 片段
function readSentNavItems() {
  const src = fs.readFileSync(PANELS_JS, 'utf8');
  const m = /const\s+SENT_NAV_ITEMS\s*=\s*(\[[\s\S]*?\]);/.exec(src);
  if (!m) throw new Error('无法解析 SENT_NAV_ITEMS');
  // eslint-disable-next-line no-eval
  return eval(m[1]);
}

// ============================================================ 执行测试 ===
(async function main() {
  console.log('\n=== StockInsight 外部观点模块 回归测试 (external_view) ===\n');

  // ---------------------------------------------------------- T1 转义/XSS
  suite('T1 XSS 转义与 URL 安全');
  {
    const ctx = buildCtx();
    test('evEsc 转义 < > & " \' ', () => {
      const inp = '<a href="x">&' + "'b";
      const out = ctx.sandbox.evEsc(inp);
      assert(!out.includes('<a'), 'evEsc 不得保留原始 <a>');
      assert(out.includes('&lt;a'), '应转义为 &lt;a');
      assert(out.includes('&quot;') && out.includes('&#39;'), '应转义双引号与单引号');
    });
    test('evIsSafeUrl 拒绝 javascript: 协议', () => {
      assert(ctx.sandbox.evIsSafeUrl('javascript:alert(1)') === false, 'javascript: 应拒绝');
      assert(ctx.sandbox.evIsSafeUrl("data:text/html,<script>1</script>") === false, 'data: 应拒绝');
      assert(ctx.sandbox.evIsSafeUrl('') === false, '空串应拒绝');
    });
    test('evIsSafeUrl 接受 http(s)', () => {
      assert(ctx.sandbox.evIsSafeUrl('https://finance.sina.com.cn/x') === true, 'https 应接受');
      assert(ctx.sandbox.evIsSafeUrl('http://x.com') === true, 'http 应接受');
      assert(ctx.sandbox.evIsSafeUrl('ftp://x.com') === false, 'ftp 应拒绝');
    });
  }

  // ---------------------------------------------------------- T2 倾向归一
  suite('T2 倾向归一与提及代码交集');
  {
    const ctx = buildCtx();
    test('evNormalizeStance 多形态归一', () => {
      assertEqual(ctx.sandbox.evNormalizeStance('bullish'), '看多');
      assertEqual(ctx.sandbox.evNormalizeStance('看空'), '看空');
      assertEqual(ctx.sandbox.evNormalizeStance('unrelated'), '无关');
      assertEqual(ctx.sandbox.evNormalizeStance('乱码xyz'), '中性');
      assertEqual(ctx.sandbox.evNormalizeStance(''), '中性');
    });
    test('evSanitizeSymbols 仅保留 universe 内代码', () => {
      const out = ctx.sandbox.evSanitizeSymbols(['600519.SH', 'FAKE.XX', '300274.SZ', 123]);
      assertEqual(out.length, 2, '应过滤掉非 universe 代码');
      assert(out.indexOf('600519.SH') >= 0 && out.indexOf('300274.SZ') >= 0, '应保留已知代码');
      assert(out.indexOf('FAKE.XX') < 0, '应剔除幻觉代码');
    });
  }

  // ---------------------------------------------------------- T3 持久化
  suite('T3 持久化（按 symbol 隔离）');
  {
    const ctx = buildCtx();
    test('saveExternalViews / loadExternalViews 往返 + 跨股票隔离', () => {
      const a = { id: 'ext_a', url: 'https://x.com/1', symbol: '600519.SH', ts: 1, digest: {} };
      const b = { id: 'ext_b', url: 'https://x.com/2', symbol: '300274.SZ', ts: 2, digest: {} };
      ctx.sandbox.saveExternalViews('600519.SH', [a]);
      ctx.sandbox.saveExternalViews('300274.SZ', [b]);
      const la = ctx.sandbox.loadExternalViews('600519.SH');
      const lb = ctx.sandbox.loadExternalViews('300274.SZ');
      assertEqual(la.length, 1, 'A 股应有 1 条');
      assertEqual(lb.length, 1, 'B 股应有 1 条');
      assertEqual(la[0].id, 'ext_a', 'A 股记录不被 B 股污染');
      assertEqual(ctx.sandbox.loadExternalViews('00700.HK').length, 0, '无数据股票返回空数组');
    });
    test('localStorage 经 stockinsight_ 前缀键写入（触发服务端同步）', () => {
      ctx.sandbox.saveExternalViews('600519.SH', [{ id: 'x', symbol: '600519.SH', digest: {} }]);
      const raw = ctx.ls.getItem('stockinsight_externalviews');
      assert(!!raw, '应以 stockinsight_externalviews 键落盘');
      const parsed = JSON.parse(raw);
      assert(parsed['600519.SH'] && parsed['600519.SH'].length === 1, '结构应为 symbol→数组');
    });
  }

  // ---------------------------------------------------------- T4 渲染转义
  suite('T4 卡片渲染（XSS 安全）');
  {
    const ctx = buildCtx();
    test('evItemHTML 对恶意标题/正文做转义', () => {
      const v = {
        id: 'ext1', url: 'https://safe.com', source: 'sina', title: '<img src=x onerror=alert(1)>',
        author: '', publishDate: '', textExcerpt: '<b>bold</b> 原文', ts: 123,
        digest: { summary: '摘要', points: ['<script>2</script>'], stance: '看多', stanceReason: '', mentionedSymbols: ['600519.SH'] }
      };
      const html = ctx.sandbox.evItemHTML(v);
      assert(!html.includes('<img src=x'), '不得出现原始 <img> 注入');
      assert(!html.includes('<script>2</script>'), '要点不得出现原始 <script>');
      assert(html.includes('&lt;img'), '标题应被转义');
      assert(html.includes('&lt;script&gt;'), '要点应被转义');
    });
    test('evItemHTML 仅 http(s) url 渲染为可点击锚点', () => {
      const safe = ctx.sandbox.evItemHTML({ id: 'a', url: 'https://ok.com', source: 'sina', title: 't', ts: 1, digest: {} });
      assert(safe.includes('href="https://ok.com"') && safe.includes('target="_blank"'), 'http(s) 应渲染为锚点');
      const evil = ctx.sandbox.evItemHTML({ id: 'b', url: 'javascript:alert(1)', source: 'sina', title: 't', ts: 1, digest: {} });
      assert(!evil.includes('href="javascript:'), 'javascript: 不得进入 href');
    });
    test('renderExternalViewCard 含必须锚点 id 与输入控件', () => {
      const html = ctx.sandbox.renderExternalViewCard({ symbol: '600519.SH' });
      assert(html.includes('id="sentExternal"'), '应包含 sentExternal 卡片外壳');
      assert(html.includes('id="evUrlInput"'), '应包含链接输入框');
      assert(html.includes('id="evExtractBtn"'), '应包含提炼按钮');
      assert(html.includes('id="externalViewList"'), '应包含列表容器');
    });
  }

  // ---------------------------------------------------------- T5 build
  suite('T5 buildExternalView 组装');
  {
    const ctx = buildCtx();
    test('digest 存在 → extractMode=auto_html；symbol 取自调用方', () => {
      const v = ctx.sandbox.buildExternalView(
        { source: 'sina', title: 'T', author: '', publishDate: '', extractMode: 'auto_html' },
        'https://x.com', { summary: 's', points: ['p'], stance: '看多', stanceReason: '', mentionedSymbols: [] },
        '片段', '300274.SZ');
      assertEqual(v.symbol, '300274.SZ', 'symbol 应取自调用方传入');
      assertEqual(v.extractMode, 'auto_html', '有 digest 应为 auto_html');
      assertEqual(v.title, 'T', 'title 透传');
    });
    test('digest 为空 → extractMode=manual_paste', () => {
      const v = ctx.sandbox.buildExternalView({ source: 'manual_paste', title: 'M' }, '', {}, '', '600519.SH');
      assertEqual(v.extractMode, 'manual_paste', '无 digest 应为 manual_paste');
    });
  }

  // ---------------------------------------------------------- T6 三级降级
  suite('T6 抓取-提炼降级（诚实原则）');
  {
    test('正文过短 → 仅存链接+标题，不调 LLM', async () => {
      const ctx = buildCtx();
      await ctx.sandbox.digestViaLLM({ source: 'generic', title: '短', text: '太短' }, 'https://x.com', '600519.SH');
      const arr = ctx.sandbox.loadExternalViews('600519.SH');
      assertEqual(arr.length, 1, '应已落库 1 条');
      assert(!arr[0].digest || !arr[0].digest.summary, '过短正文不应产生摘要');
    });
    test('LLM 未配置 → 降级为「仅存链接+原文片段」不报错', async () => {
      _fetchMode = 'llm_notconfigured';
      const ctx = buildCtx();
      await ctx.sandbox.digestViaLLM({
        source: 'sina', title: '测试标题', author: '作者A', publishDate: '2026-08-08',
        text: '这是一段足够长的正文内容，用于验证在 LLM 未配置时仍能诚实降级保存链接与原文片段。',
        extractMode: 'auto_html'
      }, 'https://x.com', '600519.SH');
      const arr = ctx.sandbox.loadExternalViews('600519.SH');
      assertEqual(arr.length, 1, '未配置 LLM 也应保存记录');
      assert(!arr[0].digest.summary, '未配置时不应有摘要');
      assert(arr[0].textExcerpt.length > 0, '应保留原文片段');
      _fetchMode = 'ok';
    });
    test('LLM 正常 → 解析 JSON 并落库 digest', async () => {
      _fetchMode = 'ok';
      const ctx = buildCtx();
      await ctx.sandbox.digestViaLLM({
        source: 'sina', title: '测试标题', author: '作者A', publishDate: '2026-08-08',
        text: '这是一段足够长的正文内容，用于验证 AI 提炼流程是否正常工作，包含投资相关观点。',
        extractMode: 'auto_html'
      }, 'https://x.com', '300274.SZ');
      const arr = ctx.sandbox.loadExternalViews('300274.SZ');
      assertEqual(arr.length, 1, '应落库 1 条');
      const d = arr[0].digest;
      assertEqual(d.summary, '一句话摘要', 'summary 应解析');
      assertEqual(d.points.length, 3, '要点应有 3 条');
      assertEqual(d.stance, '看多', '倾向应归一为看多');
      assertEqual(d.mentionedSymbols.length, 1, '幻觉代码 FAKE.XX 应被剔除');
      assertEqual(d.mentionedSymbols[0], '600519.SH', '应只保留 universe 内代码');
    });
  }

  // ---------------------------------------------------------- T7 挂载接线
  suite('T7 情绪面挂载接线（锚点顺序铁律）');
  {
    test('SENT_NAV_ITEMS 末项为外部观点，且顺序与 panels_sent DOM 一致', () => {
      const items = readSentNavItems();
      const ids = items.map((it) => it[0]);
      assertEqual(ids[ids.length - 1], 'sentExternal', '末项必须是 sentExternal');
      assertEqual(ids.join(','), 'sentRadar,sentHeat,sentNews,sentCeleb,sentMgmt,sentExternal',
        '顺序必须与页面 DOM 出现顺序一致');
      // panels_sent.js：externalHTML 必须出现在 sentMgmt 之后，且 sampleGroup 组装顺序为 celeb→mgmt→external
      const ps = fs.readFileSync(PANELS_SENT_JS, 'utf8');
      const iMgmt = ps.indexOf('renderManagementSpeeches(s, mgmtList)');
      const iExt = ps.indexOf('renderExternalViewCard(s)');
      assert(iMgmt >= 0, 'panels_sent.js 应渲染 sentMgmt');
      assert(iExt >= 0, 'panels_sent.js 应调用 renderExternalViewCard 生成外壳');
      assert(iExt > iMgmt, 'externalHTML 在源码中必须位于 sentMgmt 之后（DOM 顺序）');
      assert(ps.includes('celebHTML + mgmtHTML + externalHTML'),
        'sampleGroup 组装顺序必须为 celeb → mgmt → external（锚点顺序铁律）');
    });
    test('renderSentimentPanel 调用 renderExternalView 注入列表与事件', () => {
      const ps = fs.readFileSync(PANELS_SENT_JS, 'utf8');
      assert(ps.includes('renderExternalViewCard('), '应调用 renderExternalViewCard 生成外壳');
      assert(ps.includes('renderExternalView(s)'), '应在 el.innerHTML 后调用 renderExternalView');
    });
  }

  // ---------------------------------------------------------- T8 长文归档
  // T6 收尾：≥EV_FULLTEXT_MIN 的正文落归档仓，localStorage 只留 fullTextRef + ≤1000 字片段。
  // 5MB 配额铁律：任何情况下 textExcerpt 都不得超过 EV_TEXT_EXCERPT_MAX。
  suite('T8 外部观点全文归档（5MB 配额铁律）');
  {
    const LONG = '这是用于验证长文归档链路的正文内容，需超过归档阈值。'.repeat(80); // ≈2000+ 字
    const SHORT = '这是一段足够长可以触发 LLM 提炼、但不足以触发全文归档的正文内容，用于验证阈值下不落归档仓。';

    test('A-1 长正文 → 调用 /api/archive/store 且落库 fullTextRef，片段被截断', async () => {
      const ctx = buildCtx({ mode: 'ok' });
      const MIN = ctx.K('EV_FULLTEXT_MIN');
      const EXCERPT_MAX = ctx.K('EV_TEXT_EXCERPT_MAX');
      assert(LONG.length >= MIN, `用例正文需 ≥ EV_FULLTEXT_MIN(${MIN})，实为 ${LONG.length}`);
      await ctx.sandbox.digestViaLLM({
        source: 'sina', title: '长文标题', author: '作者A', publishDate: '2026-08-08',
        text: LONG, extractMode: 'auto_html'
      }, 'https://x.com/long', '300274.SZ');
      const calls = ctx.state.archiveCalls;
      assertEqual(calls.length, 1, '长正文应调用归档接口 1 次');
      assertEqual(calls[0].symbol, '300274.SZ', '归档入参 symbol 应为当前股票');
      assertEqual(calls[0].sourceUrl, 'https://x.com/long', '归档入参应带原文链接');
      assertEqual(calls[0].text.length, LONG.length, '归档应提交完整正文（非片段）');
      const arr = ctx.sandbox.loadExternalViews('300274.SZ');
      assertEqual(arr.length, 1, '应落库 1 条');
      assertEqual(arr[0].fullTextRef, 'external:deadbeefcafe0001', 'fullTextRef 应保存归档 docId');
      assert(arr[0].textExcerpt.length <= EXCERPT_MAX,
        `片段不得超过 ${EXCERPT_MAX} 字（5MB 配额铁律），实为 ${arr[0].textExcerpt.length}`);
      assert(arr[0].textExcerpt.length < LONG.length, '片段必须短于全文（全文不得进 localStorage）');
    });

    test('A-2 归档失败 → 诚实降级：仍保存记录与片段，fullTextRef 为空', async () => {
      const ctx = buildCtx({ mode: 'archive_fail' });
      await ctx.sandbox.digestViaLLM({
        source: 'sina', title: '长文标题', author: '', publishDate: '',
        text: LONG, extractMode: 'auto_html'
      }, 'https://x.com/long2', '600519.SH');
      assertEqual(ctx.state.archiveCalls.length, 1, '仍应尝试归档 1 次');
      const arr = ctx.sandbox.loadExternalViews('600519.SH');
      assertEqual(arr.length, 1, '归档失败也必须保存记录（诚实降级，不丢数据）');
      assertEqual(arr[0].fullTextRef, '', '归档失败时 fullTextRef 必须为空，不得伪造 docId');
      assert(arr[0].textExcerpt.length > 0, '应保留原文片段');
    });

    test('A-3 短正文 → 不触发归档，无「展开全文」按钮', async () => {
      const ctx = buildCtx({ mode: 'ok' });
      const MIN = ctx.K('EV_FULLTEXT_MIN');
      assert(SHORT.length < MIN, `用例正文需 < EV_FULLTEXT_MIN(${MIN})，实为 ${SHORT.length}`);
      await ctx.sandbox.digestViaLLM({
        source: 'sina', title: '短文标题', author: '', publishDate: '',
        text: SHORT, extractMode: 'auto_html'
      }, 'https://x.com/short', '00700.HK');
      assertEqual(ctx.state.archiveCalls.length, 0, '短正文不应调用归档接口');
      const arr = ctx.sandbox.loadExternalViews('00700.HK');
      assertEqual(arr[0].fullTextRef, '', '短正文 fullTextRef 应为空');
      const html = ctx.sandbox.evItemHTML(arr[0]);
      assert(!html.includes('evLoadFullText'), '无 fullTextRef 时不得渲染「展开全文」按钮');
    });

    test('A-4 有 fullTextRef → 渲染「展开全文」按钮且参数被转义', () => {
      const ctx = buildCtx();
      const v = ctx.sandbox.buildExternalView(
        { source: 'sina', title: 'T', extractMode: 'auto_html' }, 'https://x.com',
        { summary: 's', points: [], stance: '中性', stanceReason: '', mentionedSymbols: [] },
        '片段', '300274.SZ', 'external:abc123');
      const html = ctx.sandbox.evItemHTML(v);
      assert(html.includes('evLoadFullText'), '有 fullTextRef 应渲染展开全文按钮');
      assert(html.includes('external:abc123'), '按钮应带归档 docId');
      assert(!/onclick="[^"]*<script/i.test(html), 'onclick 参数不得注入脚本');
    });
  }

  // ---------------------------------------------------------- 汇总
  await Promise.all(pending);
  const pass = results.filter((r) => r.ok).length;
  const fail = results.length - pass;
  console.log(`\n=== 结果：${pass} 通过 / ${fail} 失败 / 共 ${results.length} ===`);
  if (fail) {
    console.log('失败项：');
    results.filter((r) => !r.ok).forEach((r) => console.log(`  - ${r.name}: ${r.err}`));
    process.exit(1);
  }
  process.exit(0);
})();
