/**
 * QA 回归测试：情绪面「关键人物 + 公开言论」真实化 (B2)
 * ---------------------------------------------------------------------------
 * 被测对象：
 *   - js/key_persons.js            静态种子 + 三源合并（种子/抓取缓存/手动增补）
 *   - js/panels_sent.js            renderSentimentCelebHTML / renderExecRemarksHTML /
 *                                  kcFetchRemarks 两段式抓取 / renderManagementSpeeches 降级
 *   - opinion_data.js              celebrity_quotes 必须已清空（不得残留假样本语录）
 *   - management_speech_data.js    静态策展条目须带 confidence
 *   - data_server.py               两个抓取路由必须已接线
 *
 * 铁律断言（本项目红线，回归时优先看这几条）：
 *   ① 一视同仁：源码不得出现「默认股 / 14 只默认 / EXTRA_STOCKS 特殊对待」等区分表述；
 *      唯一允许的区分是「数据源」（A股=巨潮 / 港股=港交所）。
 *   ② 诚实缺失：拿不到数据只能标「待补充 / 暂无 / 原文待核」，绝不编造言论。
 *   ③ 手动增补恒优先，且必须标 manual。
 *   ④ 抓取请求必须带 persons（回归防线：曾漏传导致后端 400）。
 *
 * 测试方式：Node vm 沙箱 + 最小 DOM/localStorage 桩，加载未修改的源码。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const KP_JS = path.join(ROOT, 'js', 'key_persons.js');
const PANELS_SENT_JS = path.join(ROOT, 'js', 'panels_sent.js');
const OPINION_JS = path.join(ROOT, 'opinion_data.js');
const MGMT_JS = path.join(ROOT, 'management_speech_data.js');
const PROTOTYPE_HTML = path.join(ROOT, 'prototype.html');
const DATA_SERVER_PY = path.join(ROOT, 'data_server.py');

// ---------------------------------------------------------------- 测试框架 --
const results = [];
const pending = [];
let currentSuite = '';
function suite(name) { currentSuite = name; console.log('\n# ' + name); }
function test(name, fn) {
  const full = `[${currentSuite}] ${name}`;
  const p = Promise.resolve().then(fn).then(function () {
    results.push({ name: full, ok: true });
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
function makeLocalStorage(seed) {
  const store = Object.assign({}, seed || {});
  return {
    getItem(k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
    setItem(k, v) { store[k] = String(v); },
    removeItem(k) { delete store[k]; },
    _dump() { return store; }
  };
}

function makeEl() {
  const el = {
    _html: '', _text: '', style: {},
    setAttribute() {}, getAttribute() { return null; }, addEventListener() {},
    focus() {}, querySelector() { return null; }, querySelectorAll() { return []; },
    appendChild() {}, removeChild() {},
  };
  Object.defineProperty(el, 'innerHTML', { get() { return this._html; }, set(v) { this._html = v; } });
  Object.defineProperty(el, 'textContent', { get() { return this._text; }, set(v) { this._text = v; } });
  return el;
}

// 构造沙箱：key_persons.js（自包含）+ panels_sent.js（需补依赖桩）
function buildCtx(opts) {
  opts = opts || {};
  const ls = makeLocalStorage(opts.storage);
  const els = {};
  const fetchCalls = [];

  const sandbox = {
    console: { log() {}, warn() {}, error() {} },
    localStorage: ls,
    allStocks: opts.allStocks || [
      { symbol: '002594.SZ', name: '比亚迪' },
      { symbol: '01810.HK', name: '小米集团-W' },
      { symbol: '600133.SH', name: '东湖高新' },
    ],
    // panels_sent.js 依赖桩
    registerDetailTab() {},
    opEsc(s) {
      return String(s == null ? '' : s)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    },
    hxProvTag() { return '<span class="prov"></span>'; },
    hxIsProvEnabled() { return true; },
    getCelebrityQuotesForStock: opts.userQuotes || function () { return []; },
    Date,
    Promise,
    JSON,
    Object,
    Array,
    String,
    Math,
    RegExp,
    encodeURIComponent,
    setTimeout,
    document: {
      getElementById(id) { if (!els[id]) els[id] = makeEl(); return els[id]; },
      createElement() { return makeEl(); },
      addEventListener() {},
      body: { appendChild() {}, removeChild() {} },
    },
    fetch(url, o) {
      fetchCalls.push({ url, body: o && o.body ? JSON.parse(o.body) : null });
      if (url === '/api/fetch_key_persons') {
        return Promise.resolve({ json: () => Promise.resolve(opts.keyPersonsResp || { ok: false }) });
      }
      if (url === '/api/fetch_exec_remarks') {
        return Promise.resolve({ json: () => Promise.resolve(opts.remarksResp || { ok: false }) });
      }
      return Promise.resolve({ json: () => Promise.resolve({ ok: false }) });
    },
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);

  vm.runInContext(fs.readFileSync(KP_JS, 'utf8'), sandbox, { filename: 'key_persons.js' });
  if (!opts.skipPanels) {
    vm.runInContext(fs.readFileSync(PANELS_SENT_JS, 'utf8'), sandbox, { filename: 'panels_sent.js' });
  }
  return { sandbox, ls, els, fetchCalls };
}

function readSrc(p) { return fs.readFileSync(p, 'utf8'); }

// 剥离整行注释（行首为 //）：铁律断言只针对可执行代码，避免误伤文档注释
// （如结构说明里的 celebrity_quotes : [{...}]、字段说明里的 confidence: 'medium'）。
function readCode(p) {
  return readSrc(p).split('\n').filter((ln) => !/^\s*\/\//.test(ln)).join('\n');
}

// ============================================================ 执行测试 ===
(async function main() {
  console.log('\n=== StockInsight 关键人物 / 公开言论真实化 回归测试 (key_persons) ===\n');

  // -------------------------------------------------------- K1 静态种子结构
  suite('K1 静态种子结构合法性');
  {
    const ctx = buildCtx({ skipPanels: true });
    const KP = ctx.sandbox.KEY_PERSONS;

    test('window.KEY_PERSONS 已导出且非空', () => {
      assert(KP && typeof KP === 'object', 'KEY_PERSONS 应为对象');
      assert(Object.keys(KP).length > 0, '种子不应为空');
    });

    test('每条 person 字段齐备且 confidence 合法', () => {
      const OK_CONF = { low: 1, medium: 1, high: 1 };
      Object.keys(KP).forEach((sym) => {
        assert(/^\d{4,6}\.(SZ|SH|HK)$/.test(sym), `symbol 格式非法：${sym}`);
        const persons = KP[sym].persons;
        assert(Array.isArray(persons) && persons.length, `${sym} persons 应为非空数组`);
        persons.forEach((p) => {
          assert(p.name && String(p.name).trim(), `${sym} 存在无名人物`);
          assert(p.roleType, `${sym}/${p.name} 缺 roleType`);
          assert(p.provenance && p.provenance.ref, `${sym}/${p.name} 缺 provenance.ref`);
          assert(OK_CONF[p.provenance.confidence], `${sym}/${p.name} confidence 非法：${p.provenance.confidence}`);
        });
      });
    });

    test('种子置信度须为 low（公开认知·可修正），不得自封 high', () => {
      const bad = [];
      Object.keys(KP).forEach((sym) => {
        KP[sym].persons.forEach((p) => {
          if (p.provenance.confidence === 'high') bad.push(`${sym}/${p.name}`);
        });
      });
      assertEqual(bad.length, 0, `静态种子不得标 high（仅公司资料接口可给 high）：${bad.join(',')}`);
    });

    test('种子内不得出现「示例 / 样本 / 待定」等占位人名', () => {
      const BAD = /示例|样本|测试|占位|待定|TODO|xxx/i;
      const bad = [];
      Object.keys(KP).forEach((sym) => {
        KP[sym].persons.forEach((p) => { if (BAD.test(p.name)) bad.push(`${sym}/${p.name}`); });
      });
      assertEqual(bad.length, 0, `发现占位人名：${bad.join(',')}`);
    });
  }

  // -------------------------------------------------------- K2 三源合并优先级
  suite('K2 三源合并优先级（种子 → 抓取缓存 → 手动增补）');
  {
    test('无缓存无覆盖 → 返回种子原样', () => {
      const ctx = buildCtx({ skipPanels: true });
      const out = ctx.sandbox.getMergedKeyPersons('002594.SZ');
      const seed = ctx.sandbox.KEY_PERSONS['002594.SZ'].persons;
      assertEqual(out.length, seed.length, '数量应等于种子');
      assert(out.every((p) => p.manual === false), '种子条目 manual 应为 false');
    });

    test('抓取缓存 high 置信可覆盖同名种子的 low 置信', () => {
      const ctx = buildCtx({
        skipPanels: true,
        storage: {
          stockinsight_keypersons_cache: JSON.stringify({
            '002594.SZ': { persons: [{ name: '王传福', role: '法定代表人', roleType: '法定代表人',
              provenance: { type: 'company_profile', ref: '巨潮公司资料', confidence: 'high' } }] }
          })
        }
      });
      const out = ctx.sandbox.getMergedKeyPersons('002594.SZ');
      const wang = out.filter((p) => p.name === '王传福');
      assertEqual(wang.length, 1, '同名必须去重为 1 条');
      assertEqual(wang[0].provenance.confidence, 'high', 'high 应覆盖种子 low');
    });

    test('手动增补恒优先且标 manual:true', () => {
      const ctx = buildCtx({ skipPanels: true });
      ctx.sandbox.addKeyPersonOverride('600133.SH', { name: '张三', role: '总经理', roleType: '总经理/CEO' });
      const out = ctx.sandbox.getMergedKeyPersons('600133.SH');
      const hit = out.filter((p) => p.name === '张三');
      assertEqual(hit.length, 1, '手动增补应出现在合并结果');
      assertEqual(hit[0].manual, true, '手动条目必须标 manual:true');
    });

    test('手动增补与种子同名 → 合并为一条并升为 manual', () => {
      const ctx = buildCtx({ skipPanels: true });
      const seedName = ctx.sandbox.KEY_PERSONS['002594.SZ'].persons[0].name;
      ctx.sandbox.addKeyPersonOverride('002594.SZ', { name: seedName, role: '自定义职务', roleType: '核心高管' });
      const out = ctx.sandbox.getMergedKeyPersons('002594.SZ');
      const hit = out.filter((p) => p.name === seedName);
      assertEqual(hit.length, 1, '同名必须去重');
      assertEqual(hit[0].manual, true, '手动应恒优先');
      assertEqual(hit[0].role, '自定义职务', '手动 role 应覆盖种子');
    });

    test('removeKeyPersonOverride 移除手动条目后回落到种子', () => {
      const ctx = buildCtx({ skipPanels: true });
      ctx.sandbox.addKeyPersonOverride('600133.SH', { name: '李四', roleType: '核心高管' });
      assert(ctx.sandbox.getMergedKeyPersons('600133.SH').some((p) => p.name === '李四'), '添加应生效');
      ctx.sandbox.removeKeyPersonOverride('600133.SH', '李四');
      assert(!ctx.sandbox.getMergedKeyPersons('600133.SH').some((p) => p.name === '李四'), '移除应生效');
    });

    test('未知 symbol → 返回空数组（不报错、不编造）', () => {
      const ctx = buildCtx({ skipPanels: true });
      const out = ctx.sandbox.getMergedKeyPersons('999999.SZ');
      assert(Array.isArray(out) && out.length === 0, '未知股票应返回空数组');
    });
  }

  // -------------------------------------------------------- K3 渲染与空态
  suite('K3 渲染与诚实空态');
  {
    test('有名单 → 渲染名单 + 添加按钮 + 抓取按钮', () => {
      const ctx = buildCtx();
      const html = ctx.sandbox.renderSentimentCelebHTML({ symbol: '002594.SZ' });
      assert(html.includes('kc-list'), '应渲染名单容器');
      assert(html.includes('kcOpenAdd'), '应有手动添加入口');
      assert(html.includes('kcFetchRemarks'), '应有抓取言论入口');
      assert(html.includes('关键人物名单'), '应有名单小标题');
    });

    test('无名单 → 诚实标「待补充」而非编造', () => {
      const ctx = buildCtx();
      const html = ctx.sandbox.renderSentimentCelebHTML({ symbol: '999999.SZ' });
      assert(html.includes('待补充'), '空态应标「待补充」');
      assert(html.includes('kcOpenAdd'), '空态仍应提供手动添加入口');
    });

    test('无言论缓存 → 标「暂无抓取到」，不渲染任何伪造言论', () => {
      const ctx = buildCtx();
      const html = ctx.sandbox.renderExecRemarksHTML('002594.SZ');
      assert(html.includes('暂无抓取到'), '应诚实标注暂无');
      assert(!html.includes('kc-remark-head'), '不得渲染任何言论条目');
    });

    test('有言论缓存 → 每条标「新闻提及·原文待核」并带真实链接', () => {
      const ctx = buildCtx({
        storage: {
          stockinsight_execremarks: JSON.stringify({
            '002594.SZ': {
              updatedAt: '2026-08-09T00:00:00.000Z',
              ttlUntil: '2099-01-01T00:00:00.000Z',
              remarks: { '王传福': [{ title: '标题A', url: 'https://finance.eastmoney.com/a/1.html',
                date: '2026-08-01', source: '东方财富', snippet: '片段内容', llm: false }] }
            }
          })
        }
      });
      const html = ctx.sandbox.renderExecRemarksHTML('002594.SZ');
      assert(html.includes('原文待核'), '每条必须标注「原文待核」诚实标签');
      assert(html.includes('新闻提及'), '无 signal 字段时默认标「新闻提及」');
      assert(html.includes('https://finance.eastmoney.com/a/1.html'), '必须保留原文链接');
      assert(html.includes('王传福'), '应按人名分组');
    });

    test('LLM 归纳条目必须标「AI 归纳·非原话」', () => {
      const ctx = buildCtx({
        storage: {
          stockinsight_execremarks: JSON.stringify({
            '002594.SZ': { ttlUntil: '2099-01-01T00:00:00.000Z',
              remarks: { '王传福': [{ title: 'T', url: 'https://x.com/a', llm: true, summary: '归纳内容' }] } }
          })
        }
      });
      const html = ctx.sandbox.renderExecRemarksHTML('002594.SZ');
      assert(html.includes('AI 归纳·非原话'), 'LLM 归纳必须显式标注非原话');
    });

    test('XSS：恶意人名与言论标题被转义', () => {
      const ctx = buildCtx({
        storage: {
          stockinsight_keypersons_override: JSON.stringify({
            '600133.SH': { persons: [{ name: '<img src=x onerror=alert(1)>', roleType: '核心高管' }] }
          }),
          stockinsight_execremarks: JSON.stringify({
            '600133.SH': { ttlUntil: '2099-01-01T00:00:00.000Z',
              remarks: { 'P': [{ title: '<script>alert(2)</script>', url: 'https://x.com/a' }] } }
          })
        }
      });
      const html = ctx.sandbox.renderSentimentCelebHTML({ symbol: '600133.SH' });
      assert(!html.includes('<img src=x'), '恶意人名必须转义');
      assert(!html.includes('<script>alert(2)'), '恶意标题必须转义');
      assert(html.includes('&lt;img'), '应转义为实体');
    });
  }

  // -------------------------------------------------------- K3b 言说信号分级渲染
  suite('K3b 言说信号分级渲染（本人言辞 / 公开活动 / 他人提及）');
  {
    test('kcSignalLabel 三级映射正确（本人言辞/公开活动/新闻提及）', () => {
      const ctx = buildCtx();
      const sp = ctx.sandbox.kcSignalLabel('speech');
      const ac = ctx.sandbox.kcSignalLabel('activity');
      const mn = ctx.sandbox.kcSignalLabel('mention');
      const un = ctx.sandbox.kcSignalLabel(undefined);
      assertEqual(sp.text, '本人言辞', 'speech 应为本人言辞');
      assertEqual(sp.cls, 'kc-tag-speech', 'speech 样式类');
      assertEqual(ac.text, '公开活动', 'activity 应为公开活动');
      assertEqual(ac.cls, 'kc-tag-activity', 'activity 样式类');
      assertEqual(mn.text, '新闻提及', 'mention 默认为新闻提及');
      assertEqual(un.text, '新闻提及', '未知信号退化为新闻提及（保守）');
    });

    test('本人言辞条目渲染「本人言辞」标签 + 原文待核 + kc-remark-speech 高亮', () => {
      const ctx = buildCtx({
        storage: {
          stockinsight_execremarks: JSON.stringify({
            '002594.SZ': { ttlUntil: '2099-01-01T00:00:00.000Z',
              remarks: { '王传福': [{ title: '王传福表示比亚迪将加大研发投入', url: 'https://x.com/a',
                date: '2026-08-01', source: '东方财富', snippet: '片段', llm: false, speech_signal: 'speech' }] }
            }
          })
        }
      });
      const html = ctx.sandbox.renderExecRemarksHTML('002594.SZ');
      assert(html.includes('本人言辞'), '本人言辞必须渲染标签');
      assert(html.includes('kc-tag-speech'), '本人言辞用专属样式类');
      assert(html.includes('kc-remark-speech'), '本人言辞条目须高亮');
      assert(html.includes('原文待核'), '仍须诚实标注原文待核');
    });

    test('公开活动/他人提及条目分别渲染对应标签（不冒充本人言辞）', () => {
      const ctx = buildCtx({
        storage: {
          stockinsight_execremarks: JSON.stringify({
            '002594.SZ': { ttlUntil: '2099-01-01T00:00:00.000Z',
              remarks: { '王传福': [
                { title: '施小琳会见王传福', url: 'https://x.com/b', llm: false, speech_signal: 'activity' },
                { title: '比亚迪李云飞：王传福个人未投资长鑫', url: 'https://x.com/c', llm: false, speech_signal: 'mention' }
              ] }
            }
          })
        }
      });
      const html = ctx.sandbox.renderExecRemarksHTML('002594.SZ');
      assert(html.includes('公开活动'), 'activity 应渲染公开活动标签');
      assert(html.includes('kc-tag-activity'), 'activity 样式类');
      assert(html.includes('新闻提及'), 'mention 应渲染新闻提及标签');
      assert(!html.includes('kc-tag-speech'), '非本人言辞不得套用本人言辞高亮');
    });

    test('无 speech_signal 旧缓存条目退化为「新闻提及」而非报错', () => {
      const ctx = buildCtx({
        storage: {
          stockinsight_execremarks: JSON.stringify({
            '002594.SZ': { ttlUntil: '2099-01-01T00:00:00.000Z',
              remarks: { '王传福': [{ title: '旧条目无 signal', url: 'https://x.com/d', llm: false }] }
            }
          })
        }
      });
      const html = ctx.sandbox.renderExecRemarksHTML('002594.SZ');
      assert(html.includes('新闻提及'), '缺字段时应保守标新闻提及');
      assert(html.includes('原文待核'), '仍须标注原文待核');
    });
  }

  // -------------------------------------------------- K3c 只看本人言辞 + AI 抽取原话
  suite('K3c 「只看本人言辞」筛选 + AI 抽取原话（诚实标注）');
  {
    // 一份含 speech / mention 两条的假数据，用于验证筛选真正生效
    const MIXED = {
      stockinsight_execremarks: JSON.stringify({
        '002594.SZ': {
          ttlUntil: '2099-01-01T00:00:00.000Z',
          remarks: {
            '王传福': [
              { title: '王传福表示比亚迪将加大研发投入', url: 'https://finance.eastmoney.com/a/1.html',
                date: '2026-08-01', source: '东方财富', snippet: '本人言辞片段',
                llm: false, speech_signal: 'speech' },
              { title: '比亚迪李云飞谈王传福', url: 'https://finance.eastmoney.com/a/2.html',
                date: '2026-08-02', source: '东方财富', snippet: '他人提及片段',
                llm: false, speech_signal: 'mention' },
            ]
          }
        }
      })
    };

    test('渲染头部含「只看本人言辞」筛选开关', () => {
      const ctx = buildCtx({ storage: MIXED });
      const html = ctx.sandbox.renderExecRemarksHTML('002594.SZ');
      assert(html.includes('只看本人言辞'), '应渲染「只看本人言辞」筛选');
      assert(html.includes('kc-speech-toggle'), '筛选应带专属样式类');
      assert(html.includes('kcToggleSpeechOnly'), '筛选应绑定切换函数');
    });

    test('默认不筛选 → speech 与 mention 条目都渲染', () => {
      const ctx = buildCtx({ storage: MIXED });
      const html = ctx.sandbox.renderExecRemarksHTML('002594.SZ');
      assert(html.includes('本人言辞片段'), '默认应渲染 speech 条目');
      assert(html.includes('他人提及片段'), '默认应渲染 mention 条目');
    });

    test('_kcSpeechOnly=true → 仅保留 speech_signal===\'speech\' 的条目', () => {
      const ctx = buildCtx({ storage: MIXED });
      ctx.sandbox._kcSpeechOnly = true;
      const html = ctx.sandbox.renderExecRemarksHTML('002594.SZ');
      assert(html.includes('本人言辞片段'), '筛选后应保留本人言辞条目');
      assert(!html.includes('他人提及片段'), '筛选后不得渲染他人提及条目');
      assert(html.includes('checked'), '开关应回显为选中态');
      ctx.sandbox._kcSpeechOnly = false;
    });

    test('kcToggleSpeechOnly 切换状态并触发重渲（不报错）', () => {
      const ctx = buildCtx({ storage: MIXED });
      assertEqual(ctx.sandbox._kcSpeechOnly, false, '初始应为不筛选');
      ctx.sandbox.kcToggleSpeechOnly('002594.SZ');
      assertEqual(ctx.sandbox._kcSpeechOnly, true, '切换后应为筛选态');
      ctx.sandbox.kcToggleSpeechOnly('002594.SZ');
      assertEqual(ctx.sandbox._kcSpeechOnly, false, '再次切换应还原');
    });

    test('筛选后该人物无本人言辞 → 诚实提示而非空白', () => {
      const ctx = buildCtx({
        storage: {
          stockinsight_execremarks: JSON.stringify({
            '002594.SZ': { ttlUntil: '2099-01-01T00:00:00.000Z',
              remarks: { '王传福': [
                { title: '省长会见王传福', url: 'https://x.com/b', speech_signal: 'activity' },
                { title: '旧缓存无 signal', url: 'https://x.com/c' }
              ] } }
          })
        }
      });
      ctx.sandbox._kcSpeechOnly = true;
      const html = ctx.sandbox.renderExecRemarksHTML('002594.SZ');
      assert(html.includes('该人物暂无本人言辞'), '应给出诚实提示');
      assert(html.includes('kc-speech-none'), '提示应带专属样式类');
      assert(html.includes('王传福'), '人物分组标题仍应保留');
      assert(!html.includes('kc-remark-head'), '筛选后不得渲染任何非本人言辞条目');
      ctx.sandbox._kcSpeechOnly = false;
    });

    test('quotes 渲染为「原文引述·经 AI 抽取」区块，且保留原文链接与原文待核', () => {
      const ctx = buildCtx({
        storage: {
          stockinsight_execremarks: JSON.stringify({
            '002594.SZ': { ttlUntil: '2099-01-01T00:00:00.000Z',
              remarks: { '王传福': [{ title: 'T', url: 'https://finance.eastmoney.com/a/1.html',
                llm: true, speech_signal: 'speech',
                quotes: ['电动化是上半场，智能化是下半场。'] }] } }
          })
        }
      });
      const html = ctx.sandbox.renderExecRemarksHTML('002594.SZ');
      assert(html.includes('原文引述·经 AI 抽取'), '必须显式标注为 AI 抽取');
      assert(html.includes('源自新闻正文，非生成'), '必须显式声明非生成');
      assert(html.includes('kc-quotes') && html.includes('kc-quote'), '应使用引语区块样式类');
      assert(html.includes('电动化是上半场，智能化是下半场。'), '应渲染抽取到的原话');
      assert(html.includes('原文待核'), '仍须保留「原文待核」诚实标签');
      assert(html.includes('https://finance.eastmoney.com/a/1.html'), '仍须保留原始新闻链接');
    });

    test('quotes 内容被转义（XSS 防线）', () => {
      const ctx = buildCtx({
        storage: {
          stockinsight_execremarks: JSON.stringify({
            '002594.SZ': { ttlUntil: '2099-01-01T00:00:00.000Z',
              remarks: { '王传福': [{ title: 'T', url: 'https://x.com/a', speech_signal: 'speech',
                quotes: ['<img src=x onerror=alert(1)>'] }] } }
          })
        }
      });
      const html = ctx.sandbox.renderExecRemarksHTML('002594.SZ');
      assert(!html.includes('<img src=x'), '引语中的恶意标签必须转义');
      assert(html.includes('&lt;img'), '应转义为实体');
    });

    test('无 quotes / quotes 非数组的旧缓存 → 不渲染引语区块且不报错', () => {
      const ctx = buildCtx({
        storage: {
          stockinsight_execremarks: JSON.stringify({
            '002594.SZ': { ttlUntil: '2099-01-01T00:00:00.000Z',
              remarks: { '王传福': [
                { title: '旧条目', url: 'https://x.com/a', speech_signal: 'speech' },
                { title: '脏条目', url: 'https://x.com/b', speech_signal: 'speech', quotes: 'not-array' },
                { title: '空数组', url: 'https://x.com/c', speech_signal: 'speech', quotes: [] }
              ] } }
          })
        }
      });
      const html = ctx.sandbox.renderExecRemarksHTML('002594.SZ');
      assert(!html.includes('kc-quotes'), '无有效 quotes 时不得渲染引语区块');
      assert(html.includes('原文待核'), '条目本身照常渲染');
    });

    test('data_server.py 已接线引语抽取（.env 加载 + 去代理 + enrich 调用）', () => {
      const py = readSrc(DATA_SERVER_PY);
      assert(py.includes('def _load_dotenv'), '缺 .env 加载器（否则 LLM_API_KEY 读不到）');
      assert(py.includes('def _fetch_article_body'), '缺新闻正文抓取助手');
      assert(py.includes('def enrich_remarks_with_quotes'), '缺引语抽取函数');
      assert(py.includes('enrich_remarks_with_quotes(remarks)'), '抽取函数未接入 fetch_exec_remarks 路由');
      assert(py.includes('urllib.request.ProxyHandler({})'), 'LLM/正文出站未绕过本机系统代理');
    });

    // 来自 QA 复核的「遗留观察」：localStorage 被写坏成非数组时不得抛 TypeError。
    // renderExecRemarksHTML 已对 remarks[person] 做 Array.isArray 兜底（与 r.quotes 一致）。
    test('remarks 值被写坏为非数组（localStorage 损坏）→ 不抛错、按空组降级', () => {
      const ctx = buildCtx({
        storage: {
          stockinsight_execremarks: JSON.stringify({
            '002594.SZ': { ttlUntil: '2099-01-01T00:00:00.000Z',
              remarks: { '王传福': { not: 'an-array' } } }
          })
        }
      });
      let threw = null, html = '';
      try {
        html = ctx.sandbox.renderExecRemarksHTML('002594.SZ');
      } catch (e) { threw = e; }
      assert(!threw, 'remarks 值为非数组时不得抛错，got: ' + (threw && threw.message));
      assert(html.includes('王传福'), '人物分组标题仍应渲染（不崩）');

      // 关键：默认（不筛选）路径走的是 `!list.length` 早退，非数组时也不会抛错，
      // 因此该路径无法区分「有无 Array.isArray 兜底」。真正的崩溃路径是筛选开启后的
      // all.filter(...)。必须显式覆盖，否则本用例形同虚设（QA 变异测试已验证）。
      ctx.sandbox._kcSpeechOnly = true;
      let threw2 = null, html2 = '';
      try {
        html2 = ctx.sandbox.renderExecRemarksHTML('002594.SZ');
      } catch (e) { threw2 = e; }
      assert(!threw2, '筛选开启且 remarks 值为非数组时不得抛错（all.filter 崩溃路径），got: '
        + (threw2 && threw2.message));
      assert(html2.includes('王传福'), '筛选开启时人物分组标题仍应渲染（不崩）');
    });

    test('renderExecRemarksHTML 对 remarks[person] 做了 Array.isArray 兜底', () => {
      const src = readSrc(PANELS_SENT_JS);
      const m = /var all = entry\.remarks\[person\];\s*\n\s*if \(!Array\.isArray\(all\)\) all = \[\];/.exec(src);
      assert(m, 'renderExecRemarksHTML 必须对 remarks 值做 Array.isArray 类型校验兜底');
    });
  }

  // -------------------------------------------------------- K4 抓取链路
  suite('K4 两段式抓取链路（回归防线）');
  {
    test('已有名单 → 直接抓言论，请求体必须带 persons + company', async () => {
      const ctx = buildCtx({
        remarksResp: { ok: true, symbol: '002594.SZ', remarks: { '王传福': [] } }
      });
      ctx.sandbox.kcFetchRemarks('002594.SZ', true);
      await new Promise((r) => setTimeout(r, 20));
      const call = ctx.fetchCalls.filter((c) => c.url === '/api/fetch_exec_remarks')[0];
      assert(call, '应发起言论抓取请求');
      assert(Array.isArray(call.body.persons) && call.body.persons.length > 0,
        '请求体必须带非空 persons（曾漏传导致后端 400）');
      assertEqual(call.body.symbol, '002594.SZ', '请求体应带 symbol');
      assertEqual(call.body.company, '比亚迪', '请求体应带公司简称用于共现过滤');
    });

    test('港股名称后缀 -W 被剥离（共现过滤更准）', async () => {
      const ctx = buildCtx({
        storage: {
          stockinsight_keypersons_override: JSON.stringify({
            '01810.HK': { persons: [{ name: '雷军', roleType: '创始人' }] }
          })
        },
        remarksResp: { ok: true, remarks: {} }
      });
      ctx.sandbox.kcFetchRemarks('01810.HK', true);
      await new Promise((r) => setTimeout(r, 20));
      const call = ctx.fetchCalls.filter((c) => c.url === '/api/fetch_exec_remarks')[0];
      assertEqual(call.body.company, '小米集团', '应剥离 -W 后缀');
    });

    test('无名单 → 先抓关键人物名单，再抓言论（两段式）', async () => {
      const ctx = buildCtx({
        keyPersonsResp: { ok: true, symbol: '999999.SZ', persons: [
          { name: '某某', role: '法定代表人', roleType: '法定代表人',
            provenance: { type: 'company_profile', ref: '巨潮公司资料', confidence: 'high' } }
        ] },
        remarksResp: { ok: true, remarks: {} }
      });
      ctx.sandbox.kcFetchRemarks('999999.SZ', true);
      await new Promise((r) => setTimeout(r, 30));
      const urls = ctx.fetchCalls.map((c) => c.url);
      assertEqual(urls[0], '/api/fetch_key_persons', '第一步应先补名单');
      assertEqual(urls[1], '/api/fetch_exec_remarks', '第二步才抓言论');
      const cached = JSON.parse(ctx.ls.getItem('stockinsight_keypersons_cache'));
      assert(cached['999999.SZ'].persons.length === 1, '抓到的名单应写入缓存');
    });

    test('名单抓取失败 → 不发言论请求（不拿空名单打外部源）', async () => {
      const ctx = buildCtx({ keyPersonsResp: { ok: false, error: '源不可达' } });
      ctx.sandbox.kcFetchRemarks('999999.SZ', true);
      await new Promise((r) => setTimeout(r, 30));
      const urls = ctx.fetchCalls.map((c) => c.url);
      assert(urls.indexOf('/api/fetch_exec_remarks') === -1, '无名单时不应请求言论');
    });

    test('缓存未过期且非 force → 不重复抓取（TTL 生效）', async () => {
      const ctx = buildCtx({
        storage: {
          stockinsight_execremarks: JSON.stringify({
            '002594.SZ': { ttlUntil: '2099-01-01T00:00:00.000Z', remarks: {} }
          })
        }
      });
      ctx.sandbox.kcFetchRemarks('002594.SZ', false);
      await new Promise((r) => setTimeout(r, 20));
      assertEqual(ctx.fetchCalls.length, 0, '缓存新鲜时不应发任何请求');
    });

    test('缓存已过期 → 重新抓取', async () => {
      const ctx = buildCtx({
        storage: {
          stockinsight_execremarks: JSON.stringify({
            '002594.SZ': { ttlUntil: '2020-01-01T00:00:00.000Z', remarks: {} }
          })
        },
        remarksResp: { ok: true, remarks: {} }
      });
      ctx.sandbox.kcFetchRemarks('002594.SZ', false);
      await new Promise((r) => setTimeout(r, 20));
      assert(ctx.fetchCalls.length > 0, '缓存过期应重新抓取');
    });
  }

  // -------------------------------------------------------- K5 管理层言论降级
  suite('K5 管理层言论卡：静态未策展时降级到运行时真实通道');
  {
    test('有静态策展 → 正常渲染发言条目', () => {
      const ctx = buildCtx();
      const list = [{ speaker: '王传福', title: '董事长', date: '2024-01', summary: 'S',
        source: '业绩说明会', query: 'q', confidence: 'medium' }];
      const html = ctx.sandbox.renderManagementSpeeches({ symbol: '002594.SZ', name: '比亚迪' }, list);
      assert(html.includes('id="sentMgmt"'), '锚点 id 必须保留');
      assert(html.includes('mgmt-item'), '应渲染发言条目');
      assert(html.includes('id="sentMgmtBody"'), '应有可局部刷新的容器');
    });

    test('无静态策展 → 降级到新闻提及言论，而非干瘪空态', () => {
      const ctx = buildCtx();
      const html = ctx.sandbox.renderManagementSpeeches({ symbol: '600133.SH', name: '东湖高新' }, []);
      assert(html.includes('id="sentMgmt"'), '锚点 id 必须保留');
      assert(html.includes('kc-fallback-note'), '应给出降级说明');
      assert(html.includes('kcFetchRemarks'), '应提供运行时抓取入口（一视同仁）');
    });

    test('降级说明不得出现「默认股 / 特殊对待」等区分表述', () => {
      const ctx = buildCtx();
      const html = ctx.sandbox.renderManagementSpeeches({ symbol: '600133.SH', name: '东湖高新' }, []);
      assert(!/默认股|默认股票|非默认|自选股.*不支持|EXTRA_STOCKS/.test(html), '不得出现区分表述');
    });
  }

  // -------------------------------------------------------- K6 源码级铁律
  suite('K6 源码级铁律断言');
  {
    test('opinion_data.js 的 celebrity_quotes 已全部清空（不得残留假语录）', () => {
      const src = readCode(OPINION_JS);
      const re = /celebrity_quotes\s*:\s*\[([\s\S]*?)\]/g;
      let m, nonEmpty = 0, total = 0;
      while ((m = re.exec(src)) !== null) {
        total++;
        if (/\{/.test(m[1])) nonEmpty++;
      }
      assert(total > 0, '应保留 celebrity_quotes 结构（拍板 Q4：保留结构、清空数据）');
      assertEqual(nonEmpty, 0, `仍有 ${nonEmpty} 处 celebrity_quotes 残留假数据`);
    });

    test('management_speech_data.js 每条发言均带 confidence', () => {
      const src = readCode(MGMT_JS);
      const entries = src.match(/\{\s*speaker:/g) || [];
      const confs = src.match(/confidence:\s*["']medium["']/g) || [];
      assert(entries.length > 0, '应有策展发言条目');
      assertEqual(confs.length, entries.length,
        `发言条目 ${entries.length} 条，带 confidence 仅 ${confs.length} 条`);
    });

    // 用户第三次重申的文档级红线：代码/注释/文案一律不得出现「默认股」等区分字样，
    // 连否定式表述（「不区分默认股」）也不许留，避免概念复活。故此处连注释一起扫。
    test('全链路不得出现「默认股 / EXTRA_STOCKS 特殊对待」等区分表述', () => {
      const BAD = /默认股|14\s*只默认|非默认股|自选股.*低|EXTRA_STOCKS\s*特殊/;
      [KP_JS, PANELS_SENT_JS, MGMT_JS, path.join(ROOT, 'fetch_key_persons.py'),
        path.join(ROOT, 'fetch_exec_remarks.py')].forEach((f) => {
        const src = readSrc(f);
        assert(!BAD.test(src), `${path.basename(f)} 出现区分表述：${(BAD.exec(src) || [])[0]}`);
      });
    });

    test('prototype.html 已挂载 js/key_persons.js', () => {
      const html = readSrc(PROTOTYPE_HTML);
      assert(html.includes('js/key_persons.js'), 'key_persons.js 未挂载');
      const iKp = html.indexOf('js/key_persons.js');
      const iPs = html.indexOf('js/panels_sent.js');
      assert(iKp >= 0 && iPs >= 0 && iKp < iPs, 'key_persons.js 必须早于 panels_sent.js 加载');
    });

    test('data_server.py 已接线两个抓取路由', () => {
      const py = readSrc(DATA_SERVER_PY);
      assert(py.includes('"/api/fetch_key_persons"'), '缺 /api/fetch_key_persons 路由');
      assert(py.includes('"/api/fetch_exec_remarks"'), '缺 /api/fetch_exec_remarks 路由');
      assert(py.includes('def _handle_fetch_key_persons'), '缺 _handle_fetch_key_persons 处理器');
      assert(py.includes('def _handle_fetch_exec_remarks'), '缺 _handle_fetch_exec_remarks 处理器');
    });

    test('抓取脚本已去代理（本机代理会让东财/巨潮全挂）', () => {
      ['fetch_key_persons.py', 'fetch_exec_remarks.py'].forEach((f) => {
        const src = readSrc(path.join(ROOT, f));
        assert(src.includes('HTTP_PROXY') && src.includes('pop'), `${f} 未去代理`);
      });
    });

    test('getSentimentData 不再读 OPINION_DATA 的假名人语录', () => {
      const src = readSrc(PANELS_SENT_JS);
      const m = /function getSentimentData\([\s\S]*?\n\}/.exec(src);
      assert(m, '应能定位 getSentimentData');
      assert(!/celebrity_quotes/.test(m[0]), 'getSentimentData 不应再引用 celebrity_quotes');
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
