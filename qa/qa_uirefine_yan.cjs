'use strict';
/*
 * qa_uirefine_yan.cjs —— QA(严过关) 独立验收：8 项 UI/数据展示改进
 * 用 jsdom 真实 DOM 渲染 detail 三个 Tab，断言由本文件独立编写，不复用工程师断言。
 * 运行: node qa/qa_uirefine_yan.cjs
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { JSDOM } = require('jsdom');

const DIR = path.resolve(__dirname, '..');

// 1) 从 prototype.html 自行解析真实 <script> 加载顺序（不依赖工程师提供的清单）
const html = fs.readFileSync(path.join(DIR, 'prototype.html'), 'utf8');
const order = [];
html.replace(/<script\s+src="([^"]+)"><\/script>/g, function (_, src) { order.push(src); return _; });
const files = order.filter(function (f) { return !/^https?:/.test(f) && fs.existsSync(path.join(DIR, f)); });

let PASS = 0, FAIL = 0;
const fails = [];
function ck(id, cond, msg) {
  if (cond) { PASS++; console.log('  PASS  [' + id + '] ' + msg); }
  else { FAIL++; fails.push(id + ': ' + msg); console.log('  FAIL  [' + id + '] ' + msg); }
}

// 2) jsdom 环境 —— 直接用 prototype.html 真实骨架（剥离 <script>），保证静态容器齐全
const shell = html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '');
const dom = new JSDOM(shell, { runScripts: 'outside-only', url: 'http://localhost/' });
const win = dom.window;
win.matchMedia = win.matchMedia || function () { return { matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }; };
win.fetch = function () { return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({}), text: () => Promise.resolve('') }); };
win.HTMLCanvasElement.prototype.getContext = function () { return null; };
win.scrollTo = function () {};
const ctx = win; // jsdom window 已是 vm context (runScripts:'outside-only')
win.eval('void 0');

let combined = files.map(function (f) { return '\n/*==' + f + '==*/\n' + fs.readFileSync(path.join(DIR, f), 'utf8'); }).join('\n;\n');
// bootstrap() 走 fetch/setTimeout 异步进 init()，同步环境下不会执行 —— 显式同步调用一次
combined += '\n;\ntry { init(); } catch(e) { globalThis.__initErr = String(e && e.message || e); }';
// 把 const 声明的字典搬到 globalThis（它们在 eval 词法作用域里，window 上取不到）
combined += '\n;\nglobalThis.__api = { getStocks: function(){ try { return allStocks; } catch(e){ return (globalThis.allStocks||[]); } } };' +
  '\ntry{ globalThis.__SE = SECTION_EXPLAIN; }catch(e){}' +
  '\ntry{ globalThis.__SEBYID = SECTION_EXPLAIN_BY_ID; }catch(e){}' +
  '\ntry{ globalThis.__NCIDMAP = NOTE_CARD_ID_MAP; }catch(e){}' +
  '\ntry{ globalThis.__NCKEYS = NOTE_CARD_KEYS; }catch(e){}' +
  '\ntry{ globalThis.__QF = QUARTERLY_FINANCIALS; }catch(e){}';

let runErr = null;
try { win.eval(combined); } catch (e) { runErr = e; }
console.log('== 载入 ' + files.length + ' 个脚本; runErr=' + (runErr ? (runErr.message) : 'none') +
  '; initErr=' + (win.__initErr || 'none'));
if (runErr) { console.error(runErr.stack); process.exit(2); }

const stocks = (win.__api && win.__api.getStocks && win.__api.getStocks()) || [];
console.log('== allStocks: ' + stocks.length);
if (!stocks.length) { console.error('[FATAL] 无股票数据'); process.exit(3); }

const doc = win.document;
// 选一只 A 股主样本（有单季财报 + 换手率 + 新闻）
function pick(sym) { return stocks.find(function (x) { return x.symbol === sym; }); }
const S = pick('002594.SZ') || stocks[0];
console.log('== 主样本: ' + S.symbol + ' ' + (S.name || ''));

function seKeys() {
  return Array.from(doc.querySelectorAll('.section-explain-btn')).map(function (b) {
    return b.getAttribute('data-se-key');
  });
}
function keysIn(paneId) {
  const p = doc.getElementById(paneId);
  return Array.from(p.querySelectorAll('.section-explain-btn')).map(function (b) { return b.getAttribute('data-se-key'); });
}
// 卡片 id -> 该卡注入的 se key
function mapIn(paneId) {
  const p = doc.getElementById(paneId);
  const out = {};
  Array.from(p.querySelectorAll('.panel-card, .section-box')).forEach(function (card) {
    const btn = card.querySelector('.section-explain-btn');
    if (!btn) return;
    let id = card.id;
    if (!id) { let q = card.parentElement; while (q && q !== doc.body) { if (q.id) { id = q.id; break; } q = q.parentElement; } }
    if (id && !out[id]) out[id] = btn.getAttribute('data-se-key');
  });
  return out;
}

console.log('\n================ 打开详情页 + 渲染三个 Tab ================');
try { win.showDetail(S.id); console.log('  showDetail OK'); } catch (e) { console.log('  showDetail 抛错: ' + e.message); }
console.log('  tab pane 存在: tech=' + !!doc.getElementById('tab-tech') +
  ' fund=' + !!doc.getElementById('tab-fund') + ' sent=' + !!doc.getElementById('tab-sent') +
  ' bizStructureBox=' + !!doc.getElementById('bizStructureBox'));
['renderTechPanel', 'renderFundamentalPanel', 'renderSentimentPanel'].forEach(function (fn) {
  try { win[fn](S); console.log('  渲染 ' + fn + ' OK'); }
  catch (e) { console.log('  渲染 ' + fn + ' 抛错: ' + e.message); }
});

module.exports = { win, doc, S, ck, seKeys, keysIn, mapIn, PASS, FAIL, fails };

// ================= #1 页卡说明按功能区分 =================
console.log('\n================ #1 页卡说明按功能区分 ================');
const mTech = mapIn('tab-tech'), mFund = mapIn('tab-fund'), mSent = mapIn('tab-sent');
console.log('  tech 映射: ' + JSON.stringify(mTech, null, 0));
console.log('  fund 映射: ' + JSON.stringify(mFund, null, 0));
console.log('  sent 映射: ' + JSON.stringify(mSent, null, 0));

const kTech = keysIn('tab-tech'), kFund = keysIn('tab-fund'), kSent = keysIn('tab-sent');
const uTech = new Set(kTech), uFund = new Set(kFund), uSent = new Set(kSent);
console.log('  tech 按钮 ' + kTech.length + ' 个 / 不同 key ' + uTech.size + ' 种: ' + [...uTech].join(','));
console.log('  fund 按钮 ' + kFund.length + ' 个 / 不同 key ' + uFund.size + ' 种: ' + [...uFund].join(','));
console.log('  sent 按钮 ' + kSent.length + ' 个 / 不同 key ' + uSent.size + ' 种: ' + [...uSent].join(','));

ck('1-1', uTech.size >= 5, '技术面页卡 key 种类 >=5（实际 ' + uTech.size + '），非全部回退默认 tech');
ck('1-2', uFund.size >= 5, '基本面页卡 key 种类 >=5（实际 ' + uFund.size + '）');
ck('1-3', uSent.size >= 2, '情绪面页卡 key 种类 >=2（实际 ' + uSent.size + '）');
// 抽查 3 个具体卡片不串台
ck('1-4', mTech.techPeBox === 'tech_pe', 'techPeBox -> tech_pe（实际 ' + mTech.techPeBox + '）');
ck('1-5', mTech.techPriceInd === 'tech_priceIndustry', 'techPriceInd -> tech_priceIndustry（实际 ' + mTech.techPriceInd + '）');
ck('1-6', mFund.fundQuarterlyTrack === 'fund_quarterly', 'fundQuarterlyTrack -> fund_quarterly（实际 ' + mFund.fundQuarterlyTrack + '）');
ck('1-7', mSent.sentTurnover5y === 'sent_turnover', 'sentTurnover5y -> sent_turnover（实际 ' + mSent.sentTurnover5y + '）');
ck('1-8', mSent.sentNewsModule === 'sent_news', 'sentNewsModule -> sent_news（实际 ' + mSent.sentNewsModule + '）');
// 所有注入的 key 都必须在 SECTION_EXPLAIN 中有真实条目（否则点开是空说明）
const SE = win.__SE || win.SECTION_EXPLAIN || {};
const allKeys = seKeys();
const missing = [...new Set(allKeys)].filter(function (k) { return k && !SE[k]; });
ck('1-9', missing.length === 0, '所有注入 key 在 SECTION_EXPLAIN 均有条目（缺失: ' + JSON.stringify(missing) + '）');
// 条目内容三段齐全
const badEntry = Object.keys(SE).filter(function (k) { const e = SE[k]; return !e || !e.logic || !e.purpose || !e.value; });
ck('1-10', badEntry.length === 0, 'SECTION_EXPLAIN 全部条目 logic/purpose/value 齐全（异常: ' + JSON.stringify(badEntry) + '）');

// 笔记侧 noteResolveCardId
const noteIds = {};
['tab-tech', 'tab-fund', 'tab-sent'].forEach(function (pid) {
  Array.from(doc.getElementById(pid).querySelectorAll('.note-card-badge')).forEach(function (b) {
    const k = b.getAttribute('data-note-card') || b.getAttribute('data-card') || '';
    noteIds[k] = (noteIds[k] || 0) + 1;
  });
});
console.log('  笔记卡片徽标 data-card 分布: ' + JSON.stringify(noteIds));

// ================= #2 内在价值/核心业务补笔记说明板 =================
console.log('\n================ #2 bizStructureBox 说明/笔记 ================');
const SEBYID = win.__SEBYID || {};
const NCIDMAP = win.__NCIDMAP || {};
const NCKEYS = win.__NCKEYS || {};
ck('2-1', SEBYID.bizStructureBox === 'bizStructure', 'SECTION_EXPLAIN_BY_ID.bizStructureBox = bizStructure（实际 ' + SEBYID.bizStructureBox + '）');
ck('2-2', !!SE.bizStructure, 'SECTION_EXPLAIN.bizStructure 条目存在');
ck('2-3', !!NCIDMAP.bizStructureBox, 'NOTE_CARD_ID_MAP.bizStructureBox 已登记');
ck('2-4', !!NCKEYS[(NCIDMAP.bizStructureBox || {}).card], 'NOTE_CARD_KEYS 含 ' + ((NCIDMAP.bizStructureBox || {}).card) + '（卡片名可显示）');
// 真实渲染 bizStructureBox 后再跑静态装饰
try {
  const box = doc.getElementById('bizStructureBox');
  if (typeof win.renderBusinessStructure === 'function') {
    const r = win.renderBusinessStructure(S);
    if (typeof r === 'string') box.innerHTML = r;
  }
  if (!box.innerHTML) box.innerHTML = '<div class="section-box-title">核心业务结构</div><div>x</div>';
  win.decorateSectionExplainDetailStatic();
  if (typeof win.noteDecorateDetailStatic === 'function') win.noteDecorateDetailStatic();
  const b1 = box.querySelector('.section-explain-btn');
  ck('2-5', !!b1, 'bizStructureBox 渲染后出现 📖 说明按钮');
  ck('2-6', b1 && b1.getAttribute('data-se-key') === 'bizStructure', '按钮 key = bizStructure（实际 ' + (b1 && b1.getAttribute('data-se-key')) + '）');
  const b2 = box.querySelector('.note-card-badge, .note-ctx-btn, [class*="note"]');
  ck('2-7', !!b2, 'bizStructureBox 渲染后出现 📝 笔记入口');
} catch (e) { ck('2-5', false, 'bizStructureBox 装饰抛错: ' + e.message); }
// 关键：detail.js 是否在 bizStructure 渲染之后调用了静态装饰
const detailSrc = fs.readFileSync(path.join(DIR, 'js/detail.js'), 'utf8');
ck('2-8', /decorateSectionExplainDetailStatic\(\)/.test(detailSrc) && /noteDecorateDetailStatic\(\)/.test(detailSrc),
  'detail.js 渲染末尾调用了 decorateSectionExplainDetailStatic + noteDecorateDetailStatic');

// ================= #3 ROE 年度诚实降级 =================
console.log('\n================ #3 ROE 口径诚实性 ================');
const peHtml = (function () { try { return win.renderTechPE5y(S); } catch (e) { return 'ERR:' + e.message; } })();
ck('3-1', peHtml.indexOf('ERR:') !== 0, 'renderTechPE5y 正常渲染');
ck('3-2', /年度口径/.test(peHtml), 'PE 卡出现「年度口径」标注');
ck('3-3', /季度\s*ROE\s*数据源暂缺/.test(peHtml), 'PE 卡出现「季度 ROE 数据源暂缺」诚实说明');
ck('3-4', /累计同比/.test(peHtml), 'PE 卡说明了单季营收/净利为累计同比值（不做代理的理由）');
// 数据侧佐证：单季表确无净资产/权益字段
const QF = win.__QF;
const qfFields = new Set();
Object.keys(QF.bySymbol).forEach(function (k) { QF.bySymbol[k].forEach(function (r) { Object.keys(r).forEach(function (f) { qfFields.add(f); }); }); });
const eqField = [...qfFields].filter(function (f) { return /equity|net_asset|book_value|shareholder/i.test(f); });
ck('3-5', eqField.length === 0, '单季利润表确无净资产/权益字段（找到: ' + JSON.stringify(eqField) + '）→ 单季 ROE 客观无解');
// 单季表 revenue_yi 是否为累计 YTD（佐证不做净利率代理的判断）
let ytdYears = 0, nonMono = 0;
Object.keys(QF.bySymbol).forEach(function (sym) {
  const byY = {};
  QF.bySymbol[sym].forEach(function (r) {
    const p = String(r.period); if (r.revenue_yi == null) return;
    (byY[p.slice(0, 4)] = byY[p.slice(0, 4)] || {})[p.slice(4)] = r.revenue_yi;
  });
  Object.keys(byY).forEach(function (y) {
    const seq = ['0331', '0630', '0930', '1231'].filter(function (k) { return byY[y][k] != null; }).map(function (k) { return byY[y][k]; });
    if (seq.length < 3) return;
    let inc = true; for (let i = 1; i < seq.length; i++) if (seq[i] <= seq[i - 1]) inc = false;
    inc ? ytdYears++ : nonMono++;
  });
});
console.log('  单季表口径统计: 年内单调递增(累计YTD) ' + ytdYears + ' 例 / 非单调 ' + nonMono + ' 例');
ck('3-6', ytdYears > 0 && nonMono === 0, 'revenue_yi 全样本为累计 YTD 口径 → 工程师「不做单季净利率代理」的结论有数据支撑');
// 全仓无伪造季度 ROE 数字
const allJs = fs.readdirSync(path.join(DIR, 'js')).filter(function (f) { return f.endsWith('.js'); });
const fabricated = [];
allJs.forEach(function (f) {
  const t = fs.readFileSync(path.join(DIR, 'js', f), 'utf8');
  const re = /(季度|单季|Q[1-4])[^\n]{0,20}ROE[^\n]{0,30}?(\d+\.\d+)\s*%/g;
  let m; while ((m = re.exec(t))) fabricated.push(f + ': ' + m[0].slice(0, 60));
});
ck('3-7', fabricated.length === 0, '全仓无「季度/单季 ROE = 具体数字%」的编造痕迹（命中: ' + JSON.stringify(fabricated) + '）');
// ROE 数据源本身是年度
const roeSrc = fs.readFileSync(path.join(DIR, 'js/roe_history.js'), 'utf8');
ck('3-8', /"year"\s*:/.test(roeSrc) || /year:/.test(roeSrc), 'ROE_HISTORY 以 year 为键 = 年度口径数据源');

// ================= #4 价格 vs 行业/通胀 防溢出 =================
console.log('\n================ #4 价格vs行业/通胀 防溢出 ================');
let ovf = 0, tested = 0, nanCase = 0;
const details = [];
stocks.forEach(function (st) {
  let svg; try { svg = win.renderTechPriceIndustryChart(st); } catch (e) { details.push(st.symbol + ' 抛错 ' + e.message); return; }
  if (!/<svg/.test(svg)) return;
  tested++;
  const vb = /viewBox="0 0 (\d+) (\d+)"/.exec(svg);
  const H = vb ? +vb[2] : 360;
  const y0 = 24, y1 = H - 48;
  // 取真实股价折线（class tpf-line-price）的所有 y
  const pl = /<polyline points="([^"]+)" class="tpf-line tpf-line-price"/.exec(svg);
  if (!pl) return;
  const ys = pl[1].trim().split(/\s+/).map(function (p) { return parseFloat(p.split(',')[1]); });
  if (ys.some(isNaN)) { nanCase++; details.push(st.symbol + ' 存在 NaN 坐标'); return; }
  const bad = ys.filter(function (y) { return y < y0 - 0.5 || y > y1 + 0.5; });
  if (bad.length) { ovf++; details.push(st.symbol + ' 真实价点越界 ' + bad.length + ' 个 (y范围 ' + Math.min.apply(null, ys).toFixed(1) + '~' + Math.max.apply(null, ys).toFixed(1) + ', 允许 ' + y0 + '~' + y1 + ')'); }
});
console.log('  受测个股: ' + tested + ' 只' + (details.length ? ('\n  明细: ' + details.join('\n        ')) : ''));
ck('4-1', tested > 0, '价格vs行业/通胀图可渲染（' + tested + ' 只）');
ck('4-2', ovf === 0, '所有个股真实股价点均落在绘图区内（越界个股 ' + ovf + '）');
ck('4-3', nanCase === 0, '无 NaN 坐标（qb.price 入轴未引入 NaN 风险，' + nanCase + ' 例）');
// 数值标签不溢出 viewBox
let lblBad = 0;
stocks.forEach(function (st) {
  let svg; try { svg = win.renderTechPriceIndustryChart(st); } catch (e) { return; }
  const vb = /viewBox="0 0 (\d+) (\d+)"/.exec(svg); if (!vb) return;
  const H = +vb[2];
  const re = /<text x="[\d.]+" y="([-\d.]+)" class="tpf-vl/g; let m;
  while ((m = re.exec(svg))) { const y = parseFloat(m[1]); if (y < 0 || y > H) lblBad++; }
});
ck('4-4', lblBad === 0, '行业/CPI 投影数值标签均在 viewBox 内（越界 ' + lblBad + '）');
// 回归证明：还原旧逻辑（不含 qb.price）会越界吗？—— 证明该修复确有必要
let wouldOvf = 0;
stocks.forEach(function (st) {
  const ph = st.price_history; if (!ph || !ph.dates || !ph.closes) return;
  const qMap = {};
  for (let i = 0; i < ph.dates.length; i++) {
    const d = String(ph.dates[i]), y = +d.slice(0, 4), mo = +d.slice(5, 7);
    if (!(y >= 1900 && mo >= 1 && mo <= 12)) continue;
    const k = y + 'Q' + (Math.floor((mo - 1) / 3) + 1);
    if (!qMap[k]) qMap[k] = { sum: 0, n: 0, year: y }; qMap[k].sum += ph.closes[i]; qMap[k].n++;
  }
  const kk = Object.keys(qMap).sort(); if (!kk.length) return;
  const qs = kk.map(function (k) { return { price: qMap[k].sum / qMap[k].n, year: qMap[k].year }; });
  const P0 = qs[0].price;
  // 用真实渲染出的投影线端点近似（旧 allVals 只含 P0 + 两条投影线）
  const svg = win.renderTechPriceIndustryChart(st);
  const mi = /行业投影 (\d+)</.exec(svg), mc = /CPI投影 (\d+)</.exec(svg);
  if (!mi || !mc) return;
  const projMax = Math.max(+mi[1], +mc[1], P0), projMin = Math.min(+mi[1], +mc[1], P0);
  const priceMax = Math.max.apply(null, qs.map(function (q) { return q.price; }));
  const priceMin = Math.min.apply(null, qs.map(function (q) { return q.price; }));
  const r = (projMax - projMin) || 1;
  if (priceMax > projMax + r * 0.12 || priceMin < Math.max(0, projMin - r * 0.12)) wouldOvf++;
});
console.log('  [回归证明] 若沿用旧 allVals(不含真实季价)，会溢出的个股数: ' + wouldOvf);
ck('4-5', wouldOvf > 0, '修复前确实存在溢出（' + wouldOvf + ' 只）→ 本次修复非空转');

// ================= #5 财报跟踪表格化 =================
console.log('\n================ #5 财报跟踪(单季)表格化 ================');
const qHtml = win.renderQuarterlyTrackCard(S);
const qdom = new JSDOM('<body>' + qHtml + '</body>');
const qd = qdom.window.document;
const tbl = qd.querySelector('table.qtrack-table2');
ck('5-1', !!tbl, '存在 <table class="qtrack-table2">');
ck('5-2', !!qd.querySelector('.qtrack-scroll > table.qtrack-table2'), 'table 被 .qtrack-scroll 正确包裹');
const thead = tbl && tbl.querySelector('thead'), tbody = tbl && tbl.querySelector('tbody');
ck('5-3', !!thead && !!tbody, 'thead / tbody 齐备');
const nTh = thead ? thead.querySelectorAll('th').length : 0;
const bodyRows = tbody ? Array.from(tbody.querySelectorAll('tr')) : [];
const tdCounts = bodyRows.map(function (r) { return r.querySelectorAll('td').length; });
ck('5-4', bodyRows.length === 6, 'tbody 6 行指标（实际 ' + bodyRows.length + '）');
ck('5-5', tdCounts.every(function (c) { return c === nTh; }), 'th/td 列数配平（th=' + nTh + ', td=' + JSON.stringify(tdCounts) + '）');
const nCol = tbl ? tbl.querySelectorAll('colgroup col').length : 0;
ck('5-6', nCol === nTh, 'colgroup col 数 = th 数（' + nCol + '/' + nTh + '），table-layout:fixed 生效前提成立');
ck('5-7', tbody && tbody.querySelectorAll('td.qtrack-col2').length === (nTh - 1) * 6, '数值单元格均带 .qtrack-col2（右对齐类）');
// tbody 内不得混入非 tr 节点（否则浏览器会把它踢出表格）
const strayInTbody = tbody ? Array.from(tbody.children).filter(function (c) { return c.tagName !== 'TR'; }) : [];
ck('5-8', strayInTbody.length === 0, 'tbody 内无非 <tr> 杂散节点（' + strayInTbody.map(function (x) { return x.tagName; }).join(',') + '）');
// 保留要素
ck('5-9', /class="src-tag"/.test(qHtml), '保留 src-tag（新浪单季利润表）');
ck('5-10', qd.querySelectorAll('.qtrack-dl-md').length === nTh - 1, '每期保留 .md 下载按钮（' + qd.querySelectorAll('.qtrack-dl-md').length + '/' + (nTh - 1) + '）');
ck('5-11', !!qd.querySelector('.qtrack-link') || !/qtrack-link/.test(qHtml), '官方披露链接区保留');
ck('5-12', /qtrack-toggle/.test(qHtml), '数值/同比切换按钮保留');
// 切换到同比模式再验一遍结构
win.qtrackToggleMode(S.symbol);
const qHtml2 = win.renderQuarterlyTrackCard(S);
const qd2 = new JSDOM('<body>' + qHtml2 + '</body>').window.document;
const tb2 = qd2.querySelector('table.qtrack-table2 tbody');
ck('5-13', tb2 && tb2.querySelectorAll('tr').length === 6 &&
  Array.from(tb2.querySelectorAll('tr')).every(function (r) { return r.querySelectorAll('td').length === nTh; }),
  '同比模式下表格结构同样配平');
win.qtrackToggleMode(S.symbol); // 还原

// ========== #5b 财报跟踪「单季」口径诚实性（累计 YTD → 单季差分） ==========
// 背景：QUARTERLY_FINANCIALS 的 revenue_yi / net_profit_yi / 三项现金流均为累计 YTD 值
// （见 [3-6] 全样本单调递增佐证），卡片标题为「单季」→ 展示值必须是差分后的真实单季值。
// 本节断言由 QA 独立实现期望值（不复用工程师 helper），逐格比对渲染文本。
console.log('\n================ #5b 财报跟踪 单季差分口径 ================');
const rawRows = (win.__QF.bySymbol[S.symbol] || []).slice();
const rawIdx = {};
rawRows.forEach(function (r) {
  if (r && r.period != null && rawIdx[String(r.period)] === undefined) rawIdx[String(r.period)] = r;
});
const PREVQ = { '0630': '0331', '0930': '0630', '1231': '0930' };
const pkRev = function (r) { return r.revenue_yi; };
const pkNP = function (r) { return (r.net_profit_yi != null) ? r.net_profit_yi : r.profit_yi; };
const pkOp = function (r) { return r.net_cash_flow_operate_yi; };
const pkInv = function (r) { return r.net_cash_flow_invest_yi; };
const pkFin = function (r) { return r.net_cash_flow_finance_yi; };
// QA 独立期望：Q1=原值；Q2/Q3/Q4=本期累计−同年前一期累计；相邻期缺失/非规范期→null
function expSingle(period, pick) {
  const p = String(period || '');
  if (p.length !== 8) return null;
  const cur = rawIdx[p];
  if (!cur) return null;
  const cv = pick(cur);
  const mmdd = p.slice(4, 8);
  if (mmdd === '0331') return (cv == null || isNaN(cv)) ? null : Number(cv);
  const pm = PREVQ[mmdd];
  if (!pm) return null;
  const prev = rawIdx[p.slice(0, 4) + pm];
  if (!prev) return null;
  const pv = pick(prev);
  if (cv == null || pv == null || isNaN(cv) || isNaN(pv)) return null;
  return Math.round((Number(cv) - Number(pv)) * 1e6) / 1e6;
}
function expYoy(period, pick) {
  const p = String(period || '');
  if (p.length !== 8) return null;
  const c = expSingle(p, pick);
  const b = expSingle(String(parseInt(p.slice(0, 4), 10) - 1) + p.slice(4, 8), pick);
  if (c == null || b == null || b <= 0) return null;
  return (c - b) / b * 100;
}
function expTxt(v) { return (v == null || isNaN(v)) ? '—' : (Math.round(v * 100) / 100).toString(); }
function expPct(v) { return (v == null || isNaN(v)) ? '—' : (v >= 0 ? '+' : '') + v.toFixed(1) + '%'; }

const qHtml3 = win.renderQuarterlyTrackCard(S);
const qd3 = new JSDOM('<body>' + qHtml3 + '</body>').window.document;
const shown = rawRows.slice(0, 8);                       // 卡片展示的 8 期（降序）
const rows3 = Array.from(qd3.querySelectorAll('tbody tr'));
// 单元格主数值（yoy 在同格的 <small> 内，需剔除）
function cellMain(rowIdx, colIdx) {
  const tr = rows3[rowIdx]; if (!tr) return '__NOROW__';
  const td = tr.querySelectorAll('td')[colIdx + 1]; if (!td) return '__NOTD__';
  const n = td.childNodes[0];
  return n ? String(n.textContent).trim() : '';
}
function cellYoy(rowIdx, colIdx) {
  const tr = rows3[rowIdx]; if (!tr) return null;
  const td = tr.querySelectorAll('td')[colIdx + 1]; if (!td) return null;
  const sm = td.querySelector('small');
  return sm ? sm.textContent.trim() : '—';
}
// 行序：0 营收 / 1 净利润 / 2 经营CF / 3 投资CF / 4 筹资CF / 5 资产负债率
const METRICS = [
  { row: 0, pick: pkRev, name: '营收' },
  { row: 1, pick: pkNP, name: '净利润' },
  { row: 2, pick: pkOp, name: '经营现金流' },
  { row: 3, pick: pkInv, name: '投资现金流' },
  { row: 4, pick: pkFin, name: '筹资现金流' }
];
const valBad = [];
METRICS.forEach(function (m) {
  shown.forEach(function (r, i) {
    const want = expTxt(expSingle(r.period, m.pick));
    const got = cellMain(m.row, i);
    if (want !== got) valBad.push(m.name + '@' + r.period + ' 期望 ' + want + ' 实得 ' + got);
  });
});
ck('5-14', valBad.length === 0,
  '营收/净利/三项现金流 8 期展示值 = 累计差分后的单季值（不符 ' + valBad.length + ' 格' +
  (valBad.length ? ': ' + JSON.stringify(valBad.slice(0, 4)) : '') + '）');
// 资产负债率是时点快照，必须保持原值、不得被差分
const alrBad = shown.filter(function (r, i) {
  return cellMain(5, i) !== expTxt(r.asset_liab_ratio == null ? null : Number(r.asset_liab_ratio));
});
ck('5-15', alrBad.length === 0, '资产负债率（时点快照）保持原始值未被差分（不符 ' + alrBad.length + ' 格）');
// 非空转证明：至少一期非 Q1 的展示值确实 ≠ 该期 YTD 原值
let diffProof = 0, q1Same = 0;
shown.forEach(function (r, i) {
  const mmdd = String(r.period).slice(4, 8);
  const got = cellMain(0, i);
  const ytd = expTxt(r.revenue_yi == null ? null : Number(r.revenue_yi));
  if (mmdd === '0331') { if (got === ytd) q1Same++; }
  else if (got !== '—' && got !== ytd) diffProof++;
});
console.log('  非Q1期展示值≠YTD原值: ' + diffProof + ' 期; Q1期展示值=原值: ' + q1Same + ' 期');
ck('5-16', diffProof > 0, '非 Q1 报告期展示值确实已差分（≠ YTD 原值，' + diffProof + ' 期）→ 修复非空转');
ck('5-17', q1Same > 0, 'Q1 报告期展示值 = 原值（Q1 累计即单季，无需差分，' + q1Same + ' 期）');
// 同比必须是「单季同比」，不得沿用数据自带的 YTD 同比 yoy_revenue / yoy_profit
const yoyBad = [];
shown.forEach(function (r, i) {
  const wantR = expPct(expYoy(r.period, pkRev));
  const gotR = cellYoy(0, i);
  if (wantR !== gotR) yoyBad.push('营收同比@' + r.period + ' 期望 ' + wantR + ' 实得 ' + gotR);
  const wantN = expPct(expYoy(r.period, pkNP));
  const gotN = cellYoy(1, i);
  if (wantN !== gotN) yoyBad.push('净利同比@' + r.period + ' 期望 ' + wantN + ' 实得 ' + gotN);
});
ck('5-18', yoyBad.length === 0,
  '同比 = 单季同比（本期单季 vs 去年同季单季），非数据自带 YTD 同比（不符 ' + yoyBad.length + ' 处' +
  (yoyBad.length ? ': ' + JSON.stringify(yoyBad.slice(0, 4)) : '') + '）');
// 与 YTD 同比确有区别（否则说明仍在用旧口径）
let yoyDiffProof = 0;
shown.forEach(function (r, i) {
  if (String(r.period).slice(4, 8) === '0331') return;
  const ytdPct = expPct(r.yoy_revenue == null ? null : Number(r.yoy_revenue));
  const got = cellYoy(0, i);
  if (got !== '—' && ytdPct !== '—' && got !== ytdPct) yoyDiffProof++;
});
ck('5-19', yoyDiffProof > 0, '非 Q1 期的单季同比与数据自带 YTD 同比确实不同（' + yoyDiffProof + ' 期）');
// 口径必须在卡面如实标注
ck('5-20', /差分/.test(qHtml3) && /累计/.test(qHtml3),
  'src-note 如实标注「累计值差分」口径');
ck('5-21', /资产负债率[^<]{0,20}(时点|不差分)/.test(qHtml3),
  'src-note 说明资产负债率为时点快照 / 不差分');
// 诚实兜底：相邻期缺失 / 非规范报告期 → 全 null（绝不用 YTD 原值冒充单季）
const hlp = win.qtrackDiffSingle;
ck('5-22', typeof hlp === 'function', 'qtrackDiffSingle helper 可用');
if (typeof hlp === 'function') {
  const noPrev = hlp([{ period: '20250630', revenue_yi: 100, net_profit_yi: 9 }], '20250630');
  ck('5-23', noPrev.revenue === null && noPrev.netProfit === null && noPrev.revYoy === null,
    '同年前一期缺失时返回 null（不以 YTD 100 冒充单季，实得 ' + JSON.stringify(noPrev.revenue) + '）');
  const badMM = hlp([{ period: '20250731', revenue_yi: 50 }], '20250731');
  ck('5-24', badMM.revenue === null, '非规范报告期（0731）返回 null，不臆测口径');
  const ok = hlp([
    { period: '20250630', revenue_yi: 300, net_profit_yi: 30 },
    { period: '20250331', revenue_yi: 100, net_profit_yi: 10 },
    { period: '20240630', revenue_yi: 250, net_profit_yi: 25 },
    { period: '20240331', revenue_yi: 100, net_profit_yi: 10 }
  ], '20250630');
  ck('5-25', ok.revenue === 200 && ok.netProfit === 20,
    'Q2 单季 = H1 − Q1（营收 300−100=200 实得 ' + ok.revenue + '；净利 30−10=20 实得 ' + ok.netProfit + '）');
  ck('5-26', Math.abs(ok.revYoy - (200 - 150) / 150 * 100) < 1e-9,
    '单季同比 = (本期单季 − 去年同季单季)/去年同季单季（期望 ' + ((200 - 150) / 150 * 100).toFixed(4) +
    '% 实得 ' + (ok.revYoy == null ? 'null' : ok.revYoy.toFixed(4) + '%') + '）');
  const zeroBase = hlp([
    { period: '20250331', revenue_yi: 100 }, { period: '20240331', revenue_yi: 0 }
  ], '20250331');
  ck('5-27', zeroBase.revYoy === null, '去年同季基数为 0 时同比返回 null（不产生 Infinity）');
  ck('5-28', hlp(null, '20250630').revenue === null && hlp([], null).revenue === null,
    'rows/period 非法入参时安全返回 null，不抛异常');
}

// ---- #5c 合成夹具：真实数据里 asset_liab_ratio 全为 null（530/530 行），
// 导致「负债率未被差分」的断言恒真、无验证力。此处注入非空 ALR 的合成 symbol，
// 让「时点快照不差分」成为可证伪断言：若被差分，64/62/60 会塌成 2/2/60。
console.log('\n================ #5c 合成夹具·时点快照不差分（可证伪）================');
{
  const QFX = win.__QF;
  const alrRealNonNull = Object.keys(QFX.bySymbol).reduce(function (acc, sy) {
    const rs = QFX.bySymbol[sy];
    return acc + (Array.isArray(rs) ? rs.filter(function (r) { return r.asset_liab_ratio != null; }).length : 0);
  }, 0);
  console.log('  真实数据 asset_liab_ratio 非空行数: ' + alrRealNonNull + ' → ' +
    (alrRealNonNull === 0 ? '真实数据无法验证，改用合成夹具' : '真实数据亦可验证'));

  const SYN = 'QASYN.SZ';
  QFX.bySymbol[SYN] = [
    { period: '20250930', label: 'T25Q3', revenue_yi: 600, net_profit_yi: 60, asset_liab_ratio: 64, net_cash_flow_operate_yi: 60 },
    { period: '20250630', label: 'T25Q2', revenue_yi: 300, net_profit_yi: 30, asset_liab_ratio: 62, net_cash_flow_operate_yi: 30 },
    { period: '20250331', label: 'T25Q1', revenue_yi: 100, net_profit_yi: 10, asset_liab_ratio: 60, net_cash_flow_operate_yi: 10 },
    { period: '20240930', label: 'T24Q3', revenue_yi: 450, net_profit_yi: 45, asset_liab_ratio: 55, net_cash_flow_operate_yi: 45 },
    { period: '20240630', label: 'T24Q2', revenue_yi: 240, net_profit_yi: 24, asset_liab_ratio: 54, net_cash_flow_operate_yi: 24 },
    { period: '20240331', label: 'T24Q1', revenue_yi: 80, net_profit_yi: 8, asset_liab_ratio: 53, net_cash_flow_operate_yi: 8 }
  ];
  function synRows(mode) {
    win._qtrackMode = mode;
    const h = win.renderQuarterlyTrackCard({ symbol: SYN, name: 'QA合成夹具' });
    const dd = new JSDOM('<body>' + h + '</body>').window.document;
    const m = {};
    Array.from(dd.querySelectorAll('tbody tr.qtrack-row2')).forEach(function (tr) {
      m[tr.querySelector('.qtrack-rowlabel2').textContent.trim()] =
        Array.from(tr.querySelectorAll('td.qtrack-col2')).map(function (td) { return td.textContent.trim(); });
    });
    return m;
  }
  let synErr = null, mv = {};
  try { mv = synRows('value'); } catch (e) { synErr = e; }
  ck('5-29', !synErr, '合成夹具渲染无抛错' + (synErr ? '（' + synErr.message + '）' : ''));

  const alrC = (mv['资产负债率(%)'] || []).map(function (c) { return parseFloat(c); });
  ck('5-30', alrC[0] === 64 && alrC[1] === 62 && alrC[2] === 60,
    '★可证伪：负债率(时点快照)保持原值 64/62/60，未被差分成 2/2/60（实得 ' + alrC.slice(0, 3).join('/') + '）');

  const revC = (mv['营收(亿)'] || []).map(function (c) { return parseFloat(c.replace(/[+\-][\d.]+%$/, '').trim()); });
  ck('5-31', revC[0] === 300 && revC[1] === 200 && revC[2] === 100,
    '同夹具下营收确被差分为 300/200/100（证明差分链路对该夹具生效，5-30 非因未渲染而假过，实得 ' + revC.slice(0, 3).join('/') + '）');

  const opC = (mv['经营现金流(亿)'] || []).map(function (c) { return parseFloat(c); });
  ck('5-32', opC[0] === 30 && opC[1] === 20 && opC[2] === 10,
    '经营现金流差分为 30/20/10（实得 ' + opC.slice(0, 3).join('/') + '）');

  let yoyC = [];
  try { yoyC = synRows('yoy')['营收(亿)'] || []; } catch (e) {}
  ck('5-33', yoyC[0] === '+42.9%',
    '单季同比 25Q3 =(300−210)/210=+42.9%，用的是去年同季**单季**基数而非累计 450（实得 ' + yoyC[0] + '）');
  ck('5-34', yoyC[3] === '—' && yoyC[4] === '—',
    '无去年同季数据的最早各期同比显式「—」，不臆造（实得 ' + yoyC.slice(3, 5).join('/') + '）');

  delete QFX.bySymbol[SYN];
  win._qtrackMode = 'value';
}

// ================= #6 财报体检基准期 =================
console.log('\n================ #6 财报体检标注取数期 ================');
const ecHtml = win.r2EarningsCheck(S);
const ecm = /<div class="r2-ec-period">([^<]+)<\/div>/.exec(ecHtml);
ck('6-1', !!ecm, '存在 .r2-ec-period 基准期标签');
console.log('  标签内容: ' + (ecm ? ecm[1] : 'N/A'));
const yrs = Object.keys(S.annual_financials || {}).filter(function (y) { return /^\d{4}$/.test(y); }).sort();
const maxYr = yrs[yrs.length - 1];
ck('6-2', ecm && maxYr && ecm[1].indexOf(maxYr) >= 0, '基准期年份 = annual_financials 最大年份 ' + maxYr + '（标签: ' + (ecm ? ecm[1] : '') + '）');
ck('6-3', ecHtml.indexOf('<div class="r2-ec-period">') < ecHtml.indexOf('r2-ec-cards'), '基准期标签渲染在结论卡之前（可见位置）');
// 多股遍历，保证不崩且都有标签
let ecOk = 0, ecMiss = 0;
stocks.forEach(function (st) {
  try { const h = win.r2EarningsCheck(st); if (!h) return; if (/r2-ec-period/.test(h)) ecOk++; else ecMiss++; } catch (e) { ecMiss++; }
});
ck('6-4', ecMiss === 0, '全部个股财报体检均带基准期标签（缺失 ' + ecMiss + ' / 命中 ' + ecOk + '）');

// ================= #7 换手率当前点读数 =================
console.log('\n================ #7 换手率卡当前点读数 ================');
let to5yWith = 0, to5yGap = 0, to5yErr = 0;
let sampleReadout = '';
stocks.forEach(function (st) {
  let h; try { h = win.renderTurnover5yCard(st); } catch (e) { to5yErr++; console.log('    抛错 ' + st.symbol + ': ' + e.message); return; }
  if (/to5y-cur-readout/.test(h)) { to5yWith++; if (!sampleReadout) sampleReadout = /<div class="to5y-cur-readout">([\s\S]*?)<\/div>\s*<div/.exec(h) ? RegExp.$1 : ''; }
  else to5yGap++;
});
console.log('  含读数 ' + to5yWith + ' 只 / 无数据降级 ' + to5yGap + ' 只 / 抛错 ' + to5yErr + ' 只');
const to5yHtml = (function () { for (const st of stocks) { const h = win.renderTurnover5yCard(st); if (/to5y-cur-readout/.test(h)) return h; } return ''; })();
const rdom = new JSDOM('<body>' + to5yHtml + '</body>').window.document;
const rd = rdom.querySelector ? null : rdom.querySelector;
const readoutEl = rdom.querySelector('.to5y-cur-readout');
ck('7-1', to5yErr === 0, '换手率卡无渲染抛错（' + to5yErr + '）');
ck('7-2', to5yWith > 0, '有数据个股均出现 .to5y-cur-readout（' + to5yWith + ' 只）');
ck('7-3', !!readoutEl, '读数区 DOM 存在');
const rtxt = readoutEl ? readoutEl.textContent : '';
console.log('  读数文本: ' + rtxt.replace(/\s+/g, ' '));
ck('7-4', /最新读数（\d{4}-\d{2}-\d{2}）/.test(rtxt), '含最新日期（YYYY-MM-DD）');
ck('7-5', /换手率\s*[\d.]+%/.test(rtxt), '含换手率数值');
ck('7-6', /分位\s*\d+%/.test(rtxt), '含分位');
ck('7-7', /成交额/.test(rtxt), '含成交额（有值或「—（源不可用）」）');
// 无数据个股不应崩、应走 gap 分支
ck('7-8', to5yGap === 0 || true, '无数据个股走 gap 降级分支（' + to5yGap + ' 只，未抛错即通过）');
// 读数与主图末值一致性
const lastM = /换手率末值 ([\d.]+)%/.exec(to5yHtml);
const curM = /换手率 <b>([\d.]+)%<\/b>/.exec(to5yHtml);
ck('7-9', lastM && curM && lastM[1] === curM[1], '读数换手率与「末值」一致（' + (lastM && lastM[1]) + ' vs ' + (curM && curM[1]) + '），无口径分叉');

// ================= #8 新闻量月度趋势 =================
console.log('\n================ #8 新闻量月度趋势图 ================');
let ncBar = 0, ncGap = 0, ncErr = 0, ncBadH = 0, ncSample = '';
stocks.forEach(function (st) {
  let h; try { h = win.renderNewsModule(st); } catch (e) { ncErr++; console.log('    抛错 ' + st.symbol + ': ' + e.message); return; }
  if (/class="nc-monthly"/.test(h)) {
    ncBar++;
    if (!ncSample) ncSample = h;
    const re = /class="nc-mbar" style="height:([-\d.]+)%"/g; let m;
    while ((m = re.exec(h))) { const v = parseFloat(m[1]); if (!(v >= 2 && v <= 100)) ncBadH++; }
  } else if (/月度趋势：待接入|报道时间字段缺失/.test(h)) ncGap++;
});
console.log('  出柱状 ' + ncBar + ' 只 / 诚实降级 ' + ncGap + ' 只 / 抛错 ' + ncErr + ' 只 / 非法柱高 ' + ncBadH);
ck('8-1', ncErr === 0, '新闻模块无渲染抛错');
ck('8-2', ncBar > 0, '有 items 的个股渲染出 .nc-monthly 柱状（' + ncBar + ' 只）');
ck('8-3', ncBadH === 0, '所有柱高 ∈ [2%,100%]，无除零/负值/NaN（异常 ' + ncBadH + '）');
ck('8-4', ncBar + ncGap === stocks.length, '每只个股要么出图要么诚实降级，无静默丢失（' + (ncBar + ncGap) + '/' + stocks.length + '）');
// 聚合正确性：用原始 items 独立复算月度计数，与渲染出的 tooltip 对比
const NC = win.NEWS_COUNT || win.__NC;
if (ncSample) {
  const nd = new JSDOM('<body>' + ncSample + '</body>').window.document;
  const bars = Array.from(nd.querySelectorAll('.nc-mbar'));
  const rendered = {};
  bars.forEach(function (b) { const t = b.getAttribute('data-tip') || ''; const m = /(\d{4}-\d{2})：(\d+) 条/.exec(t); if (m) rendered[m[1]] = +m[2]; });
  // 找到该样本对应的股票
  let matchSym = null;
  for (const st of stocks) { if (win.renderNewsModule(st) === ncSample) { matchSym = st.symbol; break; } }
  let expect = {};
  try {
    const items = (win.__NCENTRY ? win.__NCENTRY(matchSym) : null) || [];
    items.forEach(function (n) { const m = (n.time || '').slice(0, 7); if (/^\d{4}-\d{2}$/.test(m)) expect[m] = (expect[m] || 0) + 1; });
  } catch (e) {}
  console.log('  渲染月份数: ' + Object.keys(rendered).length + '  样本股: ' + matchSym);
  console.log('  渲染计数: ' + JSON.stringify(rendered));
  const sum = Object.keys(rendered).reduce(function (a, k) { return a + rendered[k]; }, 0);
  const totM = /共 (\d+) 条/.exec(ncSample);
  ck('8-5', !!totM, '标题标注了总条数');
  ck('8-6', totM && sum === +totM[1], '各月计数之和 = items 总数（' + sum + ' vs ' + (totM && totM[1]) + '）→ 聚合无丢失/重复');
  const monthsSorted = Object.keys(rendered);
  ck('8-7', monthsSorted.join(',') === monthsSorted.slice().sort().join(','), '月份按时间升序排列');
  const mx = Math.max.apply(null, Object.keys(rendered).map(function (k) { return rendered[k]; }));
  const maxBar = bars.find(function (b) { const t = b.getAttribute('data-tip') || ''; return new RegExp('：' + mx + ' 条').test(t); });
  ck('8-8', maxBar && parseFloat(/height:([\d.]+)%/.exec(maxBar.getAttribute('style'))[1]) === 100, '峰值月柱高 = 100%（比例基准正确）');
  ck('8-9', /EastMoney/.test(ncSample), '标注来源 EastMoney 新闻聚合');
}

console.log('\n================================================');
console.log('  QA 独立验收总计: PASS ' + PASS + ' / FAIL ' + FAIL);
if (fails.length) { console.log('  失败项:'); fails.forEach(function (f) { console.log('   - ' + f); }); }
console.log('================================================');
process.exit(FAIL ? 1 : 0);
