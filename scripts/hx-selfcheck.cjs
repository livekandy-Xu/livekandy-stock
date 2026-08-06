#!/usr/bin/env node
'use strict';
/*
 * scripts/hx-selfcheck.cjs — StockInsight 整体化数据开发「B.4 一键自查」固化脚本（Node 版）
 *
 * 把 docs/holistic-data-checklist.md B.4 的片段固化成可复跑的 Node 脚本（替代原 shell 版 hx-selfcheck.sh）。
 *   - 计算 HX_SRC（逻辑文件，排除 9 个自动生成的抓取数据文件）
 *   - 跑 R1-A / R1-B / R1-C / R2 / R3 五项检测
 *   - 与基线（scripts/hx-selfcheck.baseline）对比并做阈值判定
 *   - 打印可直接贴进 PR 描述的 B.4 自查输出
 *
 * 退出码：
 *   0  全部通过（gated 指标未劣化于基线）
 *   1  存在回归（gated 指标超过阈值）—— pre-commit 会据此拦截提交
 *   2  用法错误 / 基线文件解析失败 / 检测异常
 *
 * 用法：
 *   node scripts/hx-selfcheck.cjs                       # 默认：跑检测 + 基线对比 + 打印报告
 *   node scripts/hx-selfcheck.cjs --precommit           # pre-commit 调用：回归即非零退出
 *   node scripts/hx-selfcheck.cjs --print               # 仅打印 B.4 原始数字（贴 PR 用）
 *   node scripts/hx-selfcheck.cjs --capture             # 输出当前数字草稿，供人工审阅后写回基线
 *   HX_SELFCHECK_SKIP=1 node scripts/hx-selfcheck.cjs   # 跳过（等价于 git commit --no-verify）
 *
 * 基线更新：人工确认新增命中均为假阳性或真命中已修复后，编辑 scripts/hx-selfcheck.baseline
 *           将对应 gated 行改为 `node scripts/hx-selfcheck.cjs --capture` 输出的当前值。
 *
 * 安装：git config core.hooksPath .githooks  （仓库已提供 .githooks/pre-commit，提交即生效）
 */

const fs = require('fs');
const path = require('path');

// ---------------------------------------------------------------------------
// 定位仓库根目录（脚本位于 <repo>/scripts/）
// ---------------------------------------------------------------------------
const SCRIPT_DIR = __dirname;
const REPO_ROOT = path.resolve(SCRIPT_DIR, '..');

// 显式跳过（等价于 git commit --no-verify 的细粒度版本）
if (process.env.HX_SELFCHECK_SKIP === '1') {
  console.log('[hx-selfcheck] 已被 HX_SELFCHECK_SKIP=1 跳过');
  process.exit(0);
}

// ---------------------------------------------------------------------------
// 参数解析
// ---------------------------------------------------------------------------
const HELP = `StockInsight B.4 整体化数据一键自查（Node 版）

用法：
  node scripts/hx-selfcheck.cjs                默认：检测 + 基线对比 + 报告
  node scripts/hx-selfcheck.cjs --precommit    pre-commit 调用：回归即非零退出
  node scripts/hx-selfcheck.cjs --print        仅打印 B.4 原始数字
  node scripts/hx-selfcheck.cjs --capture      输出当前数字草稿（写回基线用）
  node scripts/hx-selfcheck.cjs --help         本帮助
  HX_SELFCHECK_SKIP=1 node ...                 细粒度跳过（等价于 --no-verify）

安装为提交前门禁：git config core.hooksPath .githooks`;

let MODE = 'check'; // check | precommit | print | capture
for (const arg of process.argv.slice(2)) {
  if (arg === '--precommit') MODE = 'precommit';
  else if (arg === '--print') MODE = 'print';
  else if (arg === '--capture') MODE = 'capture';
  else if (arg === '--help' || arg === '-h') { console.log(HELP); process.exit(0); }
  else { console.error('[hx-selfcheck] 未知参数: ' + arg); process.exit(2); }
}

// ---------------------------------------------------------------------------
// 基线（gated 阈值）。优先读取 scripts/hx-selfcheck.baseline，缺失回退内置默认。
// ---------------------------------------------------------------------------
const BASELINE_FILE = path.join(SCRIPT_DIR, 'hx-selfcheck.baseline');
let R1_A = 35, R1_B = 2, R1_C = 30, R2 = 0, R3 = 23;

if (fs.existsSync(BASELINE_FILE)) {
  const src = fs.readFileSync(BASELINE_FILE, 'utf8');
  const re = /^\s*(R1_A|R1_B|R1_C|R2|R3)\s*=\s*(\d+)/;
  for (const line of src.split('\n')) {
    const m = line.match(re);
    if (m) {
      const v = parseInt(m[2], 10);
      if (m[1] === 'R1_A') R1_A = v;
      else if (m[1] === 'R1_B') R1_B = v;
      else if (m[1] === 'R1_C') R1_C = v;
      else if (m[1] === 'R2') R2 = v;
      else if (m[1] === 'R3') R3 = v;
    }
  }
} else {
  console.error('[hx-selfcheck] 警告：未找到基线文件 ' + BASELINE_FILE + '，使用内置默认基线。');
}

// ---------------------------------------------------------------------------
// HX_SRC：逻辑文件（排除 9 个自动生成的抓取数据文件，机构原文不算我们写的结论）
// ---------------------------------------------------------------------------
const JS_DIR = path.join(REPO_ROOT, 'js');
const EXCLUDE = /(research_reports|news_count|quarterly_financials|margin_data|market_margin_data|roe_history|live_financials|fundamental_live|data_meta)\.js$/;

let hxSrc = [];
try {
  hxSrc = fs.readdirSync(JS_DIR)
    .filter(f => f.endsWith('.js') && !EXCLUDE.test(f))
    .map(f => path.join(JS_DIR, f));
} catch (e) {
  console.error('[hx-selfcheck] 无法读取 js/ 目录: ' + e.message);
  process.exit(2);
}

// 逐行统计匹配数（与 grep -c 语义一致：每行至多计 1）
function countLinesMatching(files, regex) {
  let n = 0;
  for (const f of files) {
    const lines = fs.readFileSync(f, 'utf8').split('\n');
    for (const line of lines) if (regex.test(line)) n++;
  }
  return n;
}
function readFile(f) { return fs.readFileSync(f, 'utf8'); }

// ---------------------------------------------------------------------------
// 五项检测（与 B.4 原始片段等价）
// ---------------------------------------------------------------------------

// R1-A 无源兜底句（整参数为单个字面量的 push）
const R1_A_NOW = countLinesMatching(hxSrc, /\.push\(\s*(['"])[^'"+]*\1\s*\)/);

// R1-B 结论型措辞硬编码
const R1_B_NOW = countLinesMatching(hxSrc, /['"][^'"]{0,30}(未见|整体稳健|风险可控|表现优异|基本面良好|无明显)[^'"]{0,30}['"]/);

// R1-C 拼接型无源结论（字面量 + 变量拼接 push）
const R1_C_NOW = countLinesMatching(hxSrc, /\.push\(\s*['"][^'"]*['"]\s*\+/);

// R2 分析层裸读全局（必须为 0）—— 扫描 js/analysis.js，排除注释行
let R2_NOW = 0;
const analysisFile = path.join(JS_DIR, 'analysis.js');
if (fs.existsSync(analysisFile)) {
  const kw = /\b(RESEARCH_REPORTS|NEWS_COUNT|QUARTERLY_FINANCIALS|BUSINESS_SEGMENTS|ROE_HISTORY|REAL_STOCK_DATA|allStocks)\b/;
  const comment = /^\s*(\/\/|\*|\/\*)/;
  for (const line of readFile(analysisFile).split('\n')) {
    if (kw.test(line) && !comment.test(line)) R2_NOW++;
  }
} else {
  console.error('[hx-selfcheck] 未找到 js/analysis.js');
}

// R3 有空态但无 hxRenderGap 的文件数
let R3_NOW = 0;
const R3_RE = /placeholder-empty|>暂无|无数据|待接入/;
for (const f of hxSrc) {
  const c = readFile(f);
  if (R3_RE.test(c) && c.indexOf('hxRenderGap') < 0) R3_NOW++;
}

// 台账口径（信息项，不计入 gated）
const LOGIC_NOW = hxSrc.length;
const allJs = fs.readdirSync(JS_DIR).filter(f => f.endsWith('.js')).map(f => path.join(JS_DIR, f));
const hasHxFacts = f => readFile(f).includes('hxFacts(');
const hasHxAux = f => /hxProvTag|hxRenderGap|hxDerive|hxTrendOf/.test(readFile(f));
let TRANSFORMED_NOW = 0;
const partialSet = [];
for (const f of allJs) {
  if (hasHxFacts(f)) TRANSFORMED_NOW++;
}
for (const f of allJs) {
  if (hasHxAux(f) && !hasHxFacts(f)) partialSet.push(path.basename(f));
}
const PARTIAL_NOW = partialSet.length;

// 所有 gated 计数兜底为非负整数；否则（检测异常）明确失败，杜绝「计数为空 → 误判通过」的静默 PASS。
[R1_A_NOW, R1_B_NOW, R1_C_NOW, R2_NOW, R3_NOW].forEach(v => {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 0) {
    console.error('[hx-selfcheck] 错误：计数异常（' + v + '），疑似检测命令执行失败，自查中止。');
    process.exit(2);
  }
});

// ---------------------------------------------------------------------------
// 阈值判定（gated 指标，超过基线即 FAIL）
// ---------------------------------------------------------------------------
const GATE_IDS = ['R1-A', 'R1-B', 'R1-C', 'R2', 'R3'];
const GATE_NOW = [R1_A_NOW, R1_B_NOW, R1_C_NOW, R2_NOW, R3_NOW];
const GATE_BASE = [R1_A, R1_B, R1_C, R2, R3];
const GATE_FAIL = [0, 0, 0, 0, 0];
let HAS_FAIL = 0;
for (let i = 0; i < 5; i++) {
  if (i === 3) { if (GATE_NOW[i] !== 0) GATE_FAIL[i] = 1; }
  else { if (GATE_NOW[i] > GATE_BASE[i]) GATE_FAIL[i] = 1; }
  if (GATE_FAIL[i]) HAS_FAIL = 1;
}

// ---------------------------------------------------------------------------
// 输出
// ---------------------------------------------------------------------------
function ts() {
  const d = new Date();
  const p = n => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
}
function printReport() {
  console.log('================================================================');
  console.log(' StockInsight B.4 整体化数据一键自查  (' + ts() + ')');
  console.log('================================================================');
  console.log('逻辑文件数: ' + LOGIC_NOW);
  console.log('');
  console.log('=== R1-A 无源兜底句（字面量 push）===        ' + R1_A_NOW + '   (基线 ' + R1_A + ')');
  console.log('=== R1-B 结论型措辞硬编码 ===               ' + R1_B_NOW + '   (基线 ' + R1_B + ')');
  console.log('=== R1-C 拼接型无源结论（字面量+变量 push）== ' + R1_C_NOW + '   (基线 ' + R1_C + ')');
  console.log('=== R2 分析层裸读全局（必须为 0）===         ' + R2_NOW + '   (基线 ' + R2 + ')');
  console.log('=== R3 有空态但无 hxRenderGap 的文件数 ===   ' + R3_NOW + '   (基线 ' + R3 + ')');
  console.log('=== 台账口径：已改造（含 hxFacts 调用）===    ' + TRANSFORMED_NOW);
  console.log('=== 台账口径：部分改造（有 hx 辅助但无 hxFacts）===');
  for (const f of partialSet) console.log('  ' + f);
  console.log('----------------------------------------------------------------');
  console.log('阈值判定：');
  for (let i = 0; i < 5; i++) {
    let status = 'PASS', note = '';
    if (GATE_FAIL[i]) {
      status = 'FAIL';
      if (i === 3) note = ' ← R2 必须为 0，架构护栏被破坏';
      else note = ' ← 超过基线，疑似新增真命中，请逐条解释或修复（B.1/B.3）';
    }
    console.log('  ' + GATE_IDS[i].padEnd(5) + ' ' + status.padEnd(4) + ' now=' + GATE_NOW[i] + ' base=' + GATE_BASE[i] + note);
  }
  console.log('================================================================');
}

switch (MODE) {
  case 'capture':
    console.log('# 由 hx-selfcheck.cjs --capture 于 ' + new Date().toISOString().slice(0, 10) + ' 生成；人工确认后写回 scripts/hx-selfcheck.baseline');
    console.log('R1_A=' + R1_A_NOW);
    console.log('R1_B=' + R1_B_NOW);
    console.log('R1_C=' + R1_C_NOW);
    console.log('R2=' + R2_NOW);
    console.log('R3=' + R3_NOW);
    process.exit(0);
  case 'print':
    printReport();
    process.exit(0);
  case 'check':
  case 'precommit':
  default:
    printReport();
    if (HAS_FAIL) {
      console.log('[hx-selfcheck] ❌ 存在回归（gated 指标劣化），提交被拦截。修复后用 git commit --no-verify 显式绕过。');
      process.exit(1);
    }
    console.log('[hx-selfcheck] ✅ 全部通过，未劣化于基线。');
    process.exit(0);
}
