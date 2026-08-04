'use strict';
/*
 * QA 真实浏览器渲染回归 —— 财报&研报点评模块（段⑧ / js/report_notes.js）
 *   QA：严过关（software-qa-engineer）
 *   驱动：playwright-core 1.62.1 + 本机 Edge（Chromium 内核），非 mock、非静态断言
 *   目标页：http://localhost:8090/prototype.html → 002594.SZ 比亚迪 → 基本面 Tab → 段⑧
 *
 * 覆盖用例（对应 lead 下发的 10 条）：
 *   C1 表单字段齐全 + datalist 真实报告期
 *   C2 空观点拒绝提交（红字提示 + 不入库）
 *   C3 正常提交落库（列表/localStorage/chip/时间/链接/删除键）
 *   C4 最近 4 条 + 查看全部 / 收起
 *   C5 单条删除（confirm）
 *   C6 跨股票隔离
 *   C7 链接安全（javascript: 降级纯文本 / https 可点 <a>）
 *   C8 持久化落盘（/api/load_user_data + user_data.json）
 *   C9 既有套件回归（外部脚本，另行执行）
 *   C10 无控制台 JS 报错
 *   G  几何/像素护栏（字段可见、无横向溢出、卡片不重叠）
 */

const fs = require('fs');
const path = require('path');
const PW = 'C:/Users/honor/.workbuddy/binaries/node/workspace/node_modules/playwright-core';
const { chromium } = require(PW);

const ROOT = 'D:\\WorkBuddy\\StockInsight';
const QA_DIR = path.join(ROOT, 'qa');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL = 'http://localhost:8090/prototype.html';
const SYM = '002594.SZ';          // 比亚迪（季报数据完整）
const RN_KEY = 'stockinsight_reportnotes';

let pass = 0, fail = 0;
const fails = [];
const rows = [];   // [caseId, name, ok, detail]
function check(caseId, name, cond, detail) {
  if (cond) { pass++; rows.push([caseId, name, true, '']); console.log('  \u2705 [' + caseId + '] ' + name); }
  else {
    fail++; fails.push('[' + caseId + '] ' + name + (detail ? ' \u2014 ' + detail : ''));
    rows.push([caseId, name, false, detail || '']);
    console.log('  \u274c [' + caseId + '] ' + name + (detail ? ' \u2014 ' + detail : ''));
  }
}

// ---------- 页面侧读写小工具 ----------
const readStore = (page, sym) => page.evaluate((k) => {
  try { const o = JSON.parse(localStorage.getItem(k[0]) || '{}'); return Array.isArray(o[k[1]]) ? o[k[1]] : []; }
  catch (e) { return []; }
}, [RN_KEY, sym]);

const listState = (page) => page.evaluate(() => {
  const list = document.getElementById('rnList');
  if (!list) return null;
  const items = Array.from(list.querySelectorAll('.rn-item'));
  const more = list.querySelector('.rn-more-btn');
  return {
    itemCount: items.length,
    headCnt: list.querySelector('.rn-list-cnt') ? list.querySelector('.rn-list-cnt').textContent.trim() : null,
    emptyShown: !!list.querySelector('.rn-empty'),
    moreText: more ? more.textContent.trim() : null,
    items: items.map(it => ({
      chip: it.querySelector('.rn-chip') ? it.querySelector('.rn-chip').textContent.trim() : null,
      chipNone: !!it.querySelector('.rn-chip-none'),
      // meta 按「标签 → 值」取，不绑定具体 class，避免 UI 改版导致断言失效
      meta: (function () {
        const m = {};
        Array.from(it.querySelectorAll('.rn-meta-row')).forEach(r => {
          const k = r.querySelector('.rn-meta-k'), v = r.querySelector('.rn-meta-v');
          if (k && v) m[k.textContent.trim()] = v.textContent.trim();
        });
        return m;
      })(),
      view: it.querySelector('.rn-item-view') ? it.querySelector('.rn-item-view').textContent.trim() : null,
      hasDel: !!it.querySelector('.rn-del'),
      delId: it.querySelector('.rn-del') ? it.querySelector('.rn-del').getAttribute('data-id') : null,
      anchorHref: it.querySelector('a.rn-link') ? it.querySelector('a.rn-link').getAttribute('href') : null,
      anchorTarget: it.querySelector('a.rn-link') ? it.querySelector('a.rn-link').getAttribute('target') : null,
      anchorRel: it.querySelector('a.rn-link') ? it.querySelector('a.rn-link').getAttribute('rel') : null,
      plainLink: it.querySelector('.rn-link-plain') ? it.querySelector('.rn-link-plain').textContent.trim() : null
    }))
  };
});

async function submitNote(page, { link = '', report = '', view = '', author = '', pubDate = '' }) {
  await page.evaluate((v) => {
    const l = document.getElementById('rnLink'); if (l) l.value = v.link;
    const r = document.getElementById('rnReport'); if (r) r.value = v.report;
    const t = document.getElementById('rnView'); if (t) t.value = v.view;
    const a = document.getElementById('rnAuthor'); if (a) a.value = v.author;
    const p = document.getElementById('rnPubDate'); if (p) p.value = v.pubDate;
  }, { link, report, view, author, pubDate });
  await page.click('#rnSubmit');
  await page.waitForTimeout(120);
}

async function gotoFund(page, symbol) {
  await page.evaluate((sym) => {
    const s = allStocks.find(x => x.symbol === sym);
    if (s) { showDetail(s.id); switchDetailTab('fund'); }
  }, symbol);
  await page.waitForTimeout(900);
}

// ============================================================================
(async () => {
  console.log('=== QA 真渲染回归：财报&研报点评（段⑧） ===');
  console.log('    浏览器: Edge(Chromium) via playwright-core | 目标: ' + URL + ' | 股票: ' + SYM + '\n');

  const browser = await chromium.launch({ executablePath: EDGE, headless: true });
  const page = await browser.newPage({ viewport: { width: 1600, height: 1400 } });

  const jsErrors = [];
  const resErrors = [];
  page.on('pageerror', e => jsErrors.push('pageerror: ' + e.message));
  page.on('console', m => {
    if (m.type() !== 'error') return;
    const t = m.text();
    // 资源类错误的 URL 不在 text() 里，需从 location() 取，否则无法区分是哪个资源失败
    if (/Failed to load resource/i.test(t)) {
      const loc = (typeof m.location === 'function' ? m.location() : null) || {};
      resErrors.push((loc.url || '?') + ' :: ' + t);
    } else jsErrors.push('console: ' + t);
  });
  page.on('dialog', d => d.accept());   // confirm 一律确认

  // 注：曾因 data_server.py log_message 对 404 抛 TypeError（既有缺陷 D2）而在此 stub
  // 掉 /favicon.ico。该缺陷已修复，故移除 stub，让 favicon 404 真实走一遍服务端，
  // 由 C11 断言其干净返回 404 而非中断连接（ERR_EMPTY_RESPONSE）。

  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(
    () => typeof allStocks !== 'undefined' && Array.isArray(allStocks) && allStocks.length > 0
      && typeof renderReportNotes === 'function',
    null, { timeout: 60000 });
  await page.waitForTimeout(2500);

  // 清空本股 + 对照股旧数据，保证用例基线干净
  const OTHER = await page.evaluate((sym) => {
    const o = allStocks.find(x => x.symbol !== sym);
    return o ? o.symbol : null;
  }, SYM);
  await page.evaluate((a) => {
    const [k, s1, s2] = a;
    let o = {};
    try { o = JSON.parse(localStorage.getItem(k) || '{}') || {}; } catch (e) { o = {}; }
    delete o[s1]; if (s2) delete o[s2];
    localStorage.setItem(k, JSON.stringify(o));
  }, [RN_KEY, SYM, OTHER]);

  await gotoFund(page, SYM);
  const jsErrAtLoad = jsErrors.slice();

  // ==========================================================================
  console.log('[C1] 表单字段齐全 + datalist 真实报告期');
  const c1 = await page.evaluate(() => {
    const q = id => document.getElementById(id);
    const dl = q('rnReportPeriods');
    const seg = document.getElementById('fundReportNotes');
    return {
      segExists: !!seg,
      navHas8: (document.getElementById('fundNav') || { textContent: '' }).textContent.indexOf('\u2467') >= 0,
      boxHasCard: !!document.querySelector('#reportNotesBox .rn-card'),
      linkType: q('rnLink') ? q('rnLink').getAttribute('type') : null,
      authorType: q('rnAuthor') ? q('rnAuthor').getAttribute('type') : null,
      pubType: q('rnPubDate') ? q('rnPubDate').getAttribute('type') : null,
      viewTag: q('rnView') ? q('rnView').tagName : null,
      reportList: q('rnReport') ? q('rnReport').getAttribute('list') : null,
      dlExists: !!dl,
      dlValues: dl ? Array.from(dl.options).map(o => o.value) : [],
      dlDescs: dl ? Array.from(dl.options).slice(0, 3).map(o => o.textContent) : [],
      hasSubmit: !!q('rnSubmit'),
      hasTip: !!q('rnTip'),
      reqMark: !!document.querySelector('.rn-req')
    };
  });
  check('C1', '段⑧ #fundReportNotes 容器存在', c1.segExists);
  check('C1', '侧栏 FUND_NAV_ITEMS 含 ⑧ 财报点评', c1.navHas8);
  check('C1', '#reportNotesBox 内已渲染 .rn-card', c1.boxHasCard);
  check('C1', '链接为 <input type="url"> (#rnLink)', c1.linkType === 'url', 'type=' + c1.linkType);
  check('C1', '作者为 <input type="text"> (#rnAuthor)', c1.authorType === 'text', 'type=' + c1.authorType);
  check('C1', '发布时间为 <input type="date"> (#rnPubDate)', c1.pubType === 'date', 'type=' + c1.pubType);
  check('C1', '核心观点为 <textarea> (#rnView)', c1.viewTag === 'TEXTAREA', 'tag=' + c1.viewTag);
  check('C1', '核心观点标注必填 *', c1.reqMark);
  check('C1', '关联财报 input 绑定 list="rnReportPeriods"', c1.reportList === 'rnReportPeriods', 'list=' + c1.reportList);
  check('C1', '<datalist id="rnReportPeriods"> 存在', c1.dlExists);
  check('C1', 'datalist 含真实报告期选项（>=4 条）', c1.dlValues.length >= 4, '实际 ' + c1.dlValues.length + ' 条');
  check('C1', 'datalist value 取 label 口径（含 26Q1/25Q4）',
    c1.dlValues.indexOf('26Q1') >= 0 && c1.dlValues.indexOf('25Q4') >= 0, JSON.stringify(c1.dlValues.slice(0, 6)));
  check('C1', 'datalist 选项均为 label 格式 nnQn', c1.dlValues.every(v => /^\d{2}Q[1-4]$/.test(v)), JSON.stringify(c1.dlValues));
  check('C1', 'datalist 说明文案取 report_date', c1.dlDescs.every(d => /^\d{4}-\d{2}-\d{2}$/.test(d)), JSON.stringify(c1.dlDescs));
  check('C1', '提交按钮 #rnSubmit 与提示位 #rnTip 存在', c1.hasSubmit && c1.hasTip);

  const emptyState = await listState(page);
  check('C1', '初始空态提示渲染 .rn-empty', !!emptyState && emptyState.emptyShown);

  // ---- 几何护栏 ----
  const geo = await page.evaluate(() => {
    const rect = id => { const e = document.getElementById(id); if (!e) return null; const r = e.getBoundingClientRect(); return { w: r.width, h: r.height, x: r.left, y: r.top }; };
    const card = document.querySelector('#reportNotesBox .rn-card');
    const cr = card ? card.getBoundingClientRect() : null;
    const box = document.getElementById('reportNotesBox');
    return {
      link: rect('rnLink'), report: rect('rnReport'), view: rect('rnView'), submit: rect('rnSubmit'),
      author: rect('rnAuthor'), pub: rect('rnPubDate'),
      card: cr ? { w: cr.width, h: cr.height, x: cr.left, y: cr.top } : null,
      overflowX: box ? (box.scrollWidth - box.clientWidth) : -1
    };
  });
  const vis = r => r && r.w > 100 && r.h > 18;
  check('G', '链接输入框可见且有效尺寸', vis(geo.link), JSON.stringify(geo.link));
  check('G', '关联财报输入框可见且有效尺寸', vis(geo.report), JSON.stringify(geo.report));
  check('G', '作者输入框可见且有效尺寸', vis(geo.author), JSON.stringify(geo.author));
  check('G', '发布时间(date)输入框可见且有效尺寸', vis(geo.pub), JSON.stringify(geo.pub));
  check('G', '核心观点 textarea 可见且高度 >= 50px', geo.view && geo.view.w > 100 && geo.view.h >= 50, JSON.stringify(geo.view));
  check('G', '提交按钮可见（宽 >= 70px）', geo.submit && geo.submit.w >= 70 && geo.submit.h > 18, JSON.stringify(geo.submit));
  check('G', '卡片内无横向溢出（scrollWidth-clientWidth <= 2）', geo.overflowX <= 2, 'delta=' + geo.overflowX);
  const inCard = r => r && geo.card && r.x >= geo.card.x - 1 && (r.x + r.w) <= (geo.card.x + geo.card.w + 1);
  check('G', '五个输入控件均在卡片边界内',
    inCard(geo.link) && inCard(geo.report) && inCard(geo.view) && inCard(geo.author) && inCard(geo.pub),
    JSON.stringify({ card: geo.card, author: geo.author, pub: geo.pub }));

  // ==========================================================================
  console.log('\n[C2] 空观点拒绝提交');
  const before2 = (await readStore(page, SYM)).length;
  await submitNote(page, { link: 'https://research.example.com/only-link', view: '' });
  // .rn-tip 有 opacity transition(var(--t))，需等淡入动画结束再读 computed opacity，
  // 否则会读到中间态（如 0.94）造成误判——这是测试时序问题，非源码缺陷。
  await page.waitForTimeout(600);
  const c2 = await page.evaluate(() => {
    const tip = document.getElementById('rnTip');
    const cs = tip ? getComputedStyle(tip) : null;
    return {
      text: tip ? tip.textContent.trim() : '',
      shown: tip ? tip.classList.contains('show') : false,
      opacity: cs ? Number(cs.opacity) : -1,
      color: cs ? cs.color : '',
      focused: document.activeElement ? document.activeElement.id : ''
    };
  });
  const after2 = (await readStore(page, SYM)).length;
  const rgb2 = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(c2.color || '');
  check('C2', '出现提示文案「请先填写核心观点总结」', /核心观点/.test(c2.text), 'tip="' + c2.text + '"');
  check('C2', '提示可见（.show + opacity 淡入至 1）', c2.shown && c2.opacity >= 0.99,
    'show=' + c2.shown + ' opacity=' + c2.opacity);
  check('C2', '提示为红字（R 通道显著大于 G/B）',
    !!rgb2 && Number(rgb2[1]) > Number(rgb2[2]) + 30 && Number(rgb2[1]) > Number(rgb2[3]) + 30, 'color=' + c2.color);
  check('C2', '焦点回落到核心观点输入框', c2.focused === 'rnView', 'active=' + c2.focused);
  check('C2', 'localStorage 数组长度不变（未入库）', after2 === before2, before2 + ' -> ' + after2);
  const st2 = await listState(page);
  check('C2', '列表仍为空态', st2.emptyShown && st2.itemCount === 0, 'items=' + st2.itemCount);

  // ==========================================================================
  console.log('\n[C3] 正常提交落库');
  const LINK3 = 'https://data.eastmoney.com/report/zw_industry.jshtml?infocode=AP202601010001';
  const VIEW3 = '26Q1 单季毛利率环比 +1.8pct，海外销量占比首次过三成，验证高端化逻辑；但研发费用率同步抬升，需观察 Q2 兑现。';
  const AUTHOR3 = '中金公司 邓学';
  const PUB3 = '2026-04-15';
  await submitNote(page, { link: LINK3, report: '26Q1', view: VIEW3, author: AUTHOR3, pubDate: PUB3 });
  const arr3 = await readStore(page, SYM);
  const st3 = await listState(page);
  check('C3', 'localStorage 该 symbol 数组 +1', arr3.length === before2 + 1, before2 + ' -> ' + arr3.length);
  check('C3', '列表渲染出 1 条', st3.itemCount === 1, 'items=' + st3.itemCount);
  check('C3', '列表头部计数为 1', st3.headCnt === '1', 'cnt=' + st3.headCnt);
  const it3 = st3.items[0] || {};
  check('C3', '条目含报告期 chip「26Q1」', it3.chip === '26Q1' && !it3.chipNone, 'chip=' + it3.chip);
  const m3 = it3.meta || {};
  check('C3', '记录时间以 YYYY-MM-DD HH:mm 呈现', /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(m3['记录于'] || ''),
    'meta=' + JSON.stringify(m3));
  check('C3', '作者按原文回显', m3['作者'] === AUTHOR3, 'author=' + m3['作者']);
  check('C3', '发布时间按 YYYY-MM-DD 回显', m3['发布'] === PUB3, 'pub=' + m3['发布']);
  check('C3', '原文链接独立成行（meta 含「原文」项）', !!m3['原文'], 'meta=' + JSON.stringify(Object.keys(m3)));
  check('C3', '链接渲染为 <a href> 且 href 一致', it3.anchorHref === LINK3, 'href=' + it3.anchorHref);
  check('C3', '<a> 带 target="_blank"', it3.anchorTarget === '_blank', 'target=' + it3.anchorTarget);
  check('C3', '<a> 带 rel="noopener"', /noopener/.test(it3.anchorRel || ''), 'rel=' + it3.anchorRel);
  check('C3', '观点正文完整渲染', (it3.view || '').indexOf('毛利率环比') >= 0, 'view=' + String(it3.view).slice(0, 40));
  check('C3', '存在删除按钮 ✕', it3.hasDel && !!it3.delId, 'delId=' + it3.delId);
  const rec3 = arr3[arr3.length - 1] || {};
  check('C3', '入库结构含 id/link/view/report/author/publishDate/ts 七字段',
    !!rec3.id && rec3.link === LINK3 && rec3.view === VIEW3 && rec3.report === '26Q1' &&
    rec3.author === AUTHOR3 && rec3.publishDate === PUB3 && typeof rec3.ts === 'number',
    JSON.stringify(rec3));
  const cleared3 = await page.evaluate(() => ({
    link: document.getElementById('rnLink').value,
    report: document.getElementById('rnReport').value,
    view: document.getElementById('rnView').value,
    author: document.getElementById('rnAuthor').value,
    pub: document.getElementById('rnPubDate').value
  }));
  check('C3', '提交后表单五项均已清空',
    !cleared3.link && !cleared3.report && !cleared3.view && !cleared3.author && !cleared3.pub,
    JSON.stringify(cleared3));

  // ---- 可选字段缺省：仅填观点，meta 行应只剩「记录时间」，不出现空的作者/发布 ----
  await submitNote(page, { view: '仅填必填项：可选字段缺省降级验证。' });
  await page.waitForTimeout(120);
  const stOpt = await listState(page);
  const itOpt = stOpt.items[0] || {};
  const mOpt = itOpt.meta || {};
  check('C3', '可选字段缺省时不渲染作者项', !('作者' in mOpt), 'meta=' + JSON.stringify(mOpt));
  check('C3', '可选字段缺省时不渲染发布项', !('发布' in mOpt), 'meta=' + JSON.stringify(mOpt));
  check('C3', '可选字段缺省时不渲染原文项', !('原文' in mOpt), 'meta=' + JSON.stringify(mOpt));
  check('C3', '可选字段缺省时仍渲染记录时间',
    /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(mOpt['记录于'] || ''), 'meta=' + JSON.stringify(mOpt));
  check('C3', '可选字段缺省时显示「未关联财报」', itOpt.chipNone === true, 'chip=' + itOpt.chip);
  // 复位：删除这条，保持后续 C4 计数基线为 1
  await page.click('.rn-item .rn-del');
  await page.waitForTimeout(250);
  check('C3', '可选字段用例数据已回收（回到 1 条）', (await readStore(page, SYM)).length === 1,
    'len=' + (await readStore(page, SYM)).length);

  // ==========================================================================
  console.log('\n[C4] 最近 4 条 + 查看全部 / 收起');
  for (let i = 2; i <= 5; i++) {
    await submitNote(page, {
      link: i % 2 === 0 ? ('https://note.example.com/r' + i) : '',
      report: i % 2 === 0 ? '25Q4' : '',
      author: i % 2 === 0 ? ('分析师' + i) : '',
      pubDate: i % 2 === 0 ? ('2026-0' + i + '-10') : '',
      view: '第 ' + i + ' 条测试点评：产能利用率与单车净利跟踪。'
    });
    await page.waitForTimeout(30);
  }
  const arr4 = await readStore(page, SYM);
  const st4 = await listState(page);
  check('C4', '共提交 5 条已全部入库', arr4.length === 5, 'len=' + arr4.length);
  check('C4', '折叠态仅渲染最近 4 条', st4.itemCount === 4, 'items=' + st4.itemCount);
  check('C4', '头部计数显示总数 5', st4.headCnt === '5', 'cnt=' + st4.headCnt);
  check('C4', '出现「查看全部 5 条」按钮', /查看全部\s*5\s*条/.test(st4.moreText || ''), 'btn="' + st4.moreText + '"');
  check('C4', '折叠态第 1 条为最新提交（第 5 条）', /第 5 条测试点评/.test((st4.items[0] || {}).view || ''),
    'top=' + String((st4.items[0] || {}).view).slice(0, 20));
  check('C4', '折叠态按 ts 降序（末条为第 2 条）', /第 2 条测试点评/.test((st4.items[3] || {}).view || ''),
    'last=' + String((st4.items[3] || {}).view).slice(0, 20));
  check('C4', '无关联财报的条目显示「未关联财报」', st4.items.some(x => x.chipNone && /未关联财报/.test(x.chip || '')));

  await page.click('.rn-more-btn');
  await page.waitForTimeout(150);
  const st4b = await listState(page);
  check('C4', '点击后展开全部 5 条', st4b.itemCount === 5, 'items=' + st4b.itemCount);
  check('C4', '按钮文案变为「收起」', /收起/.test(st4b.moreText || ''), 'btn="' + st4b.moreText + '"');

  // 展开态几何：卡片纵向不重叠
  const overlap = await page.evaluate(() => {
    const its = Array.from(document.querySelectorAll('#rnList .rn-item')).map(e => e.getBoundingClientRect());
    let bad = 0, minH = 1e9;
    for (let i = 0; i < its.length; i++) {
      minH = Math.min(minH, its[i].height);
      if (i > 0 && its[i].top < its[i - 1].bottom - 0.5) bad++;
    }
    return { n: its.length, bad, minH };
  });
  check('G', '展开态 5 张卡片纵向无重叠', overlap.bad === 0, 'overlap=' + overlap.bad);
  check('G', '每张卡片高度 >= 40px', overlap.minH >= 40, 'minH=' + overlap.minH);

  // 特写截图（展开态）
  const segEl = await page.$('#fundReportNotes');
  if (segEl) await segEl.scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  if (segEl) await segEl.screenshot({ path: path.join(QA_DIR, '_shot_report_notes_full.png') });

  await page.click('.rn-more-btn');
  await page.waitForTimeout(150);
  const st4c = await listState(page);
  check('C4', '再次点击收起回到 4 条', st4c.itemCount === 4, 'items=' + st4c.itemCount);
  check('C4', '按钮文案还原为「查看全部 5 条」', /查看全部\s*5\s*条/.test(st4c.moreText || ''), 'btn="' + st4c.moreText + '"');

  // ==========================================================================
  console.log('\n[C5] 单条删除（confirm）');
  const delId = (st4c.items[0] || {}).delId;
  const delView = (st4c.items[0] || {}).view;
  await page.click('.rn-item .rn-del');
  await page.waitForTimeout(250);
  const arr5 = await readStore(page, SYM);
  const st5 = await listState(page);
  check('C5', '数组长度 -1（5 -> 4）', arr5.length === 4, 'len=' + arr5.length);
  check('C5', '被删条目已从存储中移除', !arr5.some(n => n.id === delId), 'delId=' + delId);
  check('C5', '被删条目已从 DOM 消失', !st5.items.some(x => x.view === delView), 'view=' + String(delView).slice(0, 20));
  check('C5', '剩余 4 条正常渲染', st5.itemCount === 4, 'items=' + st5.itemCount);
  check('C5', '总数 <= 4 时「查看全部」按钮消失', st5.moreText === null, 'btn=' + st5.moreText);

  // ==========================================================================
  console.log('\n[C6] 跨股票隔离');
  await gotoFund(page, OTHER);
  const stOther = await listState(page);
  const arrOther = await readStore(page, OTHER);
  check('C6', '切到 ' + OTHER + ' 后列表为空态', !!stOther && stOther.emptyShown && stOther.itemCount === 0,
    'items=' + (stOther ? stOther.itemCount : 'null'));
  check('C6', OTHER + ' 在存储中无数据', arrOther.length === 0, 'len=' + arrOther.length);
  // 在对照股新增 1 条，验证不污染原股
  await submitNote(page, { view: '对照股点评：用于验证 symbol 隔离。' });
  const arrOther2 = await readStore(page, OTHER);
  check('C6', '对照股可独立入库（+1）', arrOther2.length === 1, 'len=' + arrOther2.length);
  await gotoFund(page, SYM);
  const stBack = await listState(page);
  const arrBack = await readStore(page, SYM);
  check('C6', '切回 ' + SYM + ' 数据仍在（4 条）', arrBack.length === 4 && stBack.itemCount === 4,
    'store=' + arrBack.length + ' dom=' + stBack.itemCount);
  check('C6', '原股列表未混入对照股点评', !stBack.items.some(x => /对照股点评/.test(x.view || '')));

  // ==========================================================================
  console.log('\n[C7] 链接安全（XSS 防护）');
  await submitNote(page, { link: 'javascript:alert(1)', view: 'XSS 探测：javascript 伪协议链接。' });
  await page.waitForTimeout(120);
  const st7a = await listState(page);
  const bad = st7a.items[0] || {};
  check('C7', 'javascript: 链接不渲染为 <a>', bad.anchorHref === null, 'href=' + bad.anchorHref);
  check('C7', 'javascript: 链接降级为纯文本 .rn-link-plain', /javascript:alert\(1\)/.test(bad.plainLink || ''),
    'plain=' + bad.plainLink);
  const noJsAttr = await page.evaluate(() => {
    const it = document.querySelector('#rnList .rn-item');
    if (!it) return { ok: false, html: '' };
    const h = it.innerHTML;
    return { ok: !/href\s*=\s*["']?javascript:/i.test(h) && !/onerror|onclick=/i.test(h), html: h.slice(0, 200) };
  });
  check('C7', '条目 HTML 内无 javascript: href / 内联事件', noJsAttr.ok, noJsAttr.html);

  await submitNote(page, { link: 'https://x.com', view: 'HTTPS 正常链接对照。' });
  await page.waitForTimeout(120);
  const st7b = await listState(page);
  const good = st7b.items[0] || {};
  check('C7', 'https 链接渲染为可点 <a>', good.anchorHref === 'https://x.com', 'href=' + good.anchorHref);
  check('C7', 'https <a> 带 target=_blank + rel=noopener',
    good.anchorTarget === '_blank' && /noopener/.test(good.anchorRel || ''),
    'target=' + good.anchorTarget + ' rel=' + good.anchorRel);
  // HTML 注入探测
  await submitNote(page, { view: '<img src=x onerror=alert(9)> & "引号" <b>粗体</b>' });
  await page.waitForTimeout(120);
  const esc = await page.evaluate(() => {
    const v = document.querySelector('#rnList .rn-item .rn-item-view');
    return { html: v ? v.innerHTML : '', imgs: document.querySelectorAll('#rnList img').length, bolds: document.querySelectorAll('#rnList .rn-item-view b').length };
  });
  check('C7', '观点正文 HTML 被转义（无真实 <img>/<b> 节点）', esc.imgs === 0 && esc.bolds === 0,
    'img=' + esc.imgs + ' b=' + esc.bolds);
  check('C7', '转义后仍保留 &lt;img ... 文本', /&lt;img/.test(esc.html), esc.html.slice(0, 120));

  // ==========================================================================
  console.log('\n[C8] 持久化落盘（data.js 防抖 → /api/save_user_data）');
  const arr8 = await readStore(page, SYM);
  await page.waitForTimeout(1600);
  let apiOk = false, apiLen = -1, apiErr = '';
  try {
    const r = await fetch('http://localhost:8090/api/load_user_data');
    const j = await r.json();
    const raw = j && j.data && j.data.state ? j.data.state[RN_KEY] : null;
    const obj = raw ? JSON.parse(raw) : null;
    apiLen = obj && Array.isArray(obj[SYM]) ? obj[SYM].length : -1;
    apiOk = apiLen === arr8.length;
  } catch (e) { apiErr = String(e && e.message); }
  check('C8', '/api/load_user_data 已含 stockinsight_reportnotes 且条数一致',
    apiOk, 'api=' + apiLen + ' local=' + arr8.length + (apiErr ? ' err=' + apiErr : ''));

  let diskLen = -1, diskHasView = false;
  try {
    const disk = JSON.parse(fs.readFileSync(path.join(ROOT, 'user_data.json'), 'utf8'));
    const st = (disk && disk.state) ? disk.state : (disk && disk.data && disk.data.state ? disk.data.state : null);
    const raw = st ? st[RN_KEY] : null;
    const obj = raw ? JSON.parse(raw) : null;
    if (obj && Array.isArray(obj[SYM])) {
      diskLen = obj[SYM].length;
      diskHasView = obj[SYM].some(n => n && /毛利率环比/.test(n.view || ''));
    }
  } catch (e) { /* ignore */ }
  check('C8', 'user_data.json 已落盘该 symbol 点评数组', diskLen === arr8.length, 'disk=' + diskLen + ' local=' + arr8.length);
  check('C8', '落盘内容含 C3 提交的观点正文', diskHasView);

  // ==========================================================================
  console.log('\n[C10] 控制台无 JS 报错');
  check('C10', '加载基本面 Tab 期间无 JS error', jsErrAtLoad.length === 0, JSON.stringify(jsErrAtLoad.slice(0, 3)));
  check('C10', '全流程交互无 JS error', jsErrors.length === 0, JSON.stringify(jsErrors.slice(0, 3)));
  // 说明：仓库本就没有 favicon.ico，浏览器必然请求一次并得到 404，控制台留下一条
  // "Failed to load resource: ... 404" 属良性噪音，不判失败。真正要守的是连接被中断类
  // 错误（ERR_EMPTY_RESPONSE / ERR_CONNECTION_*），那才是 D2 崩溃的表征。
  const abortErrs = resErrors.filter(t => /ERR_EMPTY_RESPONSE|ERR_CONNECTION|ERR_FAILED/i.test(t));
  check('C10', '控制台无连接中断类错误（ERR_EMPTY_RESPONSE 等）',
    abortErrs.length === 0, JSON.stringify(abortErrs.slice(0, 3)));
  const nonFavicon = resErrors.filter(t => !/favicon/i.test(t));
  check('C10', '除 favicon 404 外无其它资源加载错误',
    nonFavicon.length === 0, JSON.stringify(nonFavicon.slice(0, 3)));

  // ==========================================================================
  // C11：data_server.py log_message 崩溃修复验证（既有缺陷 D2，lead 已批准修复）
  // 修复前：404 → send_error → log_error(HTTPStatus) → TypeError → 线程中断 → ERR_EMPTY_RESPONSE
  // 修复后：应干净返回 404，且后续请求不受影响
  console.log('\n[C11] favicon 404 不再中断连接（data_server log_message 修复验证）');
  let favStatus = -1, favErr = '';
  try {
    const rf = await page.request.get('http://localhost:8090/favicon.ico', { failOnStatusCode: false });
    favStatus = rf.status();
  } catch (e) { favErr = String(e && e.message).slice(0, 120); }
  check('C11', '/favicon.ico 干净返回 404（非连接中断）', favStatus === 404, 'status=' + favStatus + ' err=' + favErr);
  // 404 之后服务仍可正常响应 API，证明请求线程未被打断
  let aliveOk = false;
  try {
    const ra = await page.request.get('http://localhost:8090/api/load_user_data', { failOnStatusCode: false });
    aliveOk = ra.status() === 200;
  } catch (e) { /* ignore */ }
  check('C11', '404 之后服务端仍正常响应 /api/load_user_data', aliveOk);

  // ---- 主用例特写截图（表单 + 首条卡片）----
  const card = await page.$('#reportNotesBox .rn-card');
  if (card) { await card.scrollIntoViewIfNeeded(); await page.waitForTimeout(250); }
  await page.evaluate(() => {
    const l = document.getElementById('rnLink');
    const r = document.getElementById('rnReport');
    const t = document.getElementById('rnView');
    const a = document.getElementById('rnAuthor');
    const p = document.getElementById('rnPubDate');
    if (l) l.value = 'https://data.eastmoney.com/report/26Q1-byd.html';
    if (r) r.value = '26Q1';
    if (a) a.value = '中金公司 邓学';
    if (p) p.value = '2026-04-15';
    if (t) t.value = '示例：26Q1 毛利率环比改善，海外占比提升，估值中枢上移。';
  });
  await page.waitForTimeout(200);
  if (card) await card.screenshot({ path: path.join(QA_DIR, '_shot_report_notes_case.png') });

  // ---- 清理：移除测试数据，恢复干净状态 ----
  await page.evaluate((a) => {
    const [k, s1, s2] = a;
    let o = {};
    try { o = JSON.parse(localStorage.getItem(k) || '{}') || {}; } catch (e) { o = {}; }
    delete o[s1]; if (s2) delete o[s2];
    localStorage.setItem(k, JSON.stringify(o));
  }, [RN_KEY, SYM, OTHER]);
  await page.waitForTimeout(1200);

  await browser.close();

  // ==========================================================================
  console.log('\n================ 汇总 ================');
  console.log('通过 ' + pass + ' / 失败 ' + fail + ' / 合计 ' + (pass + fail) +
    '  通过率 ' + (pass + fail ? (pass / (pass + fail) * 100).toFixed(1) : '0') + '%');
  if (fails.length) { console.log('\n失败明细：'); fails.forEach(f => console.log('  - ' + f)); }
  fs.writeFileSync(path.join(QA_DIR, '_rn_result.json'),
    JSON.stringify({ pass, fail, rows, jsErrors, resErrorCount: resErrors.length }, null, 2));
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('FATAL', e); process.exit(2); });
