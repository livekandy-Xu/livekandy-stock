// ============= 情绪面「外部观点」模块 (external_view.js) =============
// 段⑥：用户粘入外部优质内容链接（财经文章 / B站·YouTube / 雪球 / 抖音·小红书等），
// 系统自动抓取正文 → 调用 /api/llm 提炼要点，形成可检索、可关联个股的观点卡片。
//
// 数据模型（ExternalView，见 PRD §3.2）：
//   { id, url, source, title, author, publishDate, digest{summary,points,stance,stanceReason,mentionedSymbols},
//     extractMode, textExcerpt, symbol, ts }
//
// 持久化（遵循 report_notes.js 范式）：
//   key = 'stockinsight_externalviews'（按 symbol 分组的对象）。
//   所有 stockinsight_ 前缀键经 data.js 的 setItem 劫持自动防抖推送到 /api/save_user_data，
//   故本模块无需任何后端改动；全量状态在 bootstrap 时由 pullUserStateFromServer 回灌。
//
// 存储分工（PRD §3.2）：
//   摘要(digest) + 原文片段(textExcerpt，≤1000字) → 走 user_data（约 2KB/条，20 条增量 < 50KB）。
//   完整正文(可能 50KB+) → 预留 fullTextRef 字段，T6 阶段落归档仓 archive_db；MVP 不存全文，避免重蹈 5MB 配额溢出覆辙。
//
// 诚实原则（项目「整体化数据铁律」）：抓不到 / LLM 未配置 一律如实降级，绝不编造。

const EV_STORE_KEY = 'stockinsight_externalviews';
const EV_TEXT_EXCERPT_MAX = 1000;   // 持久化原文片段上限（仅作上下文展示，非全文）
const EV_LLM_TEXT_MAX = 20000;      // 喂给 LLM 的正文上限（token 成本控制）
const EV_FULLTEXT_MIN = 1500;       // ≥ 此长度的正文落归档仓，localStorage 只留 fullTextRef + 片段（5MB 配额铁律）

// 当前正在查看的股票 symbol（renderExternalView 写入；异步回调据此判断 UI 是否还属于本股）
let _evCurrentSymbol = '';

// ---------------- 工具 ----------------

// HTML 转义（与 rnEsc / hxEsc 同口径，本地自持以避免跨模块加载顺序依赖）
function evEsc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// 仅允许 http/https 链接渲染为可点击锚点（javascript: 等一律降级为纯文本）
function evIsSafeUrl(url) {
  const u = String(url == null ? '' : url).trim();
  if (!u) return false;
  return /^https?:\/\//i.test(u);
}

function evPad2(n) { return (n < 10 ? '0' : '') + n; }

function evFormatTime(ts) {
  const d = new Date(Number(ts) || 0);
  if (isNaN(d.getTime()) || !ts) return '';
  return d.getFullYear() + '-' + evPad2(d.getMonth() + 1) + '-' + evPad2(d.getDate()) +
    ' ' + evPad2(d.getHours()) + ':' + evPad2(d.getMinutes());
}

function evGenId() {
  return 'ext_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

// 站点标识 → 中文标签
function evSourceLabel(src) {
  const m = {
    sina: '新浪财经', xueqiu: '雪球', bilibili: 'B站', youtube: 'YouTube',
    douyin: '抖音', xhs: '小红书', generic: '网页'
  };
  return m[String(src || 'generic')] || String(src || '网页');
}

// 抓取模式 → 中文标签
function evModeLabel(mode) {
  const m = {
    auto_html: '自动抓取·正文', auto_subtitle: '自动抓取·字幕',
    auto_meta: '自动抓取·仅摘要', manual_paste: '手动粘贴'
  };
  return m[String(mode || 'auto_html')] || String(mode || '自动抓取');
}

// 倾向归一（PRD 取值：看多|看空|中性|无关）
function evNormalizeStance(s) {
  const t = String(s == null ? '' : s).toLowerCase();
  if (t.indexOf('多') >= 0 || t.indexOf('bull') >= 0 || t.indexOf('positive') >= 0) return '看多';
  if (t.indexOf('空') >= 0 || t.indexOf('bear') >= 0 || t.indexOf('negative') >= 0) return '看空';
  if (t.indexOf('无关') >= 0 || t.indexOf('unrelated') >= 0 || t.indexOf('none') >= 0) return '无关';
  return '中性';
}

function evStanceClass(stance) {
  if (stance === '看多') return 'op-sent-bull';
  if (stance === '看空') return 'op-sent-bear';
  return 'op-sent-mid';
}

// 把 LLM 返回的 mentionedSymbols 与已知 universe 取交集，剔除幻觉代码
function evSanitizeSymbols(arr) {
  if (!Array.isArray(arr)) return [];
  const known = {};
  if (typeof allStocks !== 'undefined' && Array.isArray(allStocks)) {
    allStocks.forEach(function (st) { if (st && st.symbol) known[String(st.symbol)] = 1; });
  }
  return arr.map(function (x) { return String(x).trim(); }).filter(function (x) { return !!known[x]; });
}

// 状态条
function evSetMsg(el, text, kind) {
  if (!el) return;
  el.textContent = text || '';
  el.className = 'ev-msg' + (text ? (' ev-msg-' + (kind || '')) : '');
}

function evShowManual(show) {
  const box = document.getElementById('evManualBox');
  if (box) box.style.display = show ? '' : 'none';
}

// ---------------- 持久化 ----------------

// 读取某只股票的全部外部观点（永远返回数组）
function loadExternalViews(symbol) {
  if (!symbol) return [];
  try {
    const raw = stateGet(EV_STORE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return [];
    const arr = parsed[symbol];
    return Array.isArray(arr) ? arr : [];
  } catch (e) { return []; }
}

// 写回某只股票的观点数组（其他股票数据原样保留）
function saveExternalViews(symbol, arr) {
  if (!symbol) return false;
  try {
    let store = {};
    try {
      const raw = stateGet(EV_STORE_KEY);
      if (raw) {
        const p = JSON.parse(raw);
        if (p && typeof p === 'object' && !Array.isArray(p)) store = p;
      }
    } catch (e) { /* 旧数据损坏则忽略，用空 store 重建 */ }
    store[symbol] = Array.isArray(arr) ? arr : [];
    stateSet(EV_STORE_KEY, JSON.stringify(store)); // 经 stateSet 防抖同步服务端
    return true;
  } catch (e) { return false; }
}

// 追加一条并持久化 + 必要时重渲染列表
function saveExternalView(view, symbol) {
  if (!view || !symbol) return false;
  const arr = loadExternalViews(symbol);
  arr.push(view);
  saveExternalViews(symbol, arr);
  const input = document.getElementById('evUrlInput');
  if (input) input.value = '';
  // 用户若已切换到其它股票，列表元素属于新股票，此时不重渲染（数据已落库，下次查看即现）
  if (_evCurrentSymbol === symbol) {
    const listEl = document.getElementById('externalViewList');
    if (listEl) renderExternalList(symbol, listEl);
  }
  return true;
}

// ---------------- 主渲染入口（由 renderSentimentPanel 在 el.innerHTML 之后调用） ----------------

// 卡片外壳 HTML（含输入区 / 列表容器，事件在 renderExternalView 内绑定）
function renderExternalViewCard(s) {
  const symbol = (s && s.symbol) ? s.symbol : '';
  return '<div class="panel-card" id="sentExternal">' +
    '<div class="panel-card-title">外部观点 <span class="src-tag">用户录入·AI 提炼</span></div>' +
    '<div class="ev-intro">粘贴财经文章 / B站·YouTube 视频 / 雪球等外部链接，自动抓取正文并用 AI 提炼要点（摘要 + 3-5 要点 + 倾向标注）。' +
      '抖音·小红书等反爬站点自动抓取大概率失败，可改用「手动粘贴正文」降级。</div>' +
    '<div class="ev-input-row">' +
      '<input type="url" id="evUrlInput" class="ev-input" placeholder="https://... 外部内容链接（回车或点「提炼」）" autocomplete="off">' +
      '<button type="button" id="evExtractBtn" class="ev-submit">提炼</button>' +
    '</div>' +
    '<div class="ev-msg" id="evMsg"></div>' +
    '<div class="ev-manual" id="evManualBox" style="display:none">' +
      '<textarea id="evManualText" class="ev-textarea" rows="5" placeholder="自动抓取失败，请在此粘贴原文正文…"></textarea>' +
      '<div class="ev-manual-actions">' +
        '<button type="button" id="evManualBtn" class="ev-submit">用粘贴内容提炼</button>' +
        '<button type="button" id="evManualCancel" class="ev-cancel">取消</button>' +
      '</div>' +
    '</div>' +
    '<div class="ev-list" id="externalViewList"></div>' +
  '</div>';
}

// 填入列表并绑定事件（每次面板重建都会调用，元素全新、无残留监听）
function renderExternalView(s) {
  const symbol = (s && s.symbol) ? s.symbol : '';
  _evCurrentSymbol = symbol;

  const listEl = document.getElementById('externalViewList');
  if (listEl) renderExternalList(symbol, listEl);

  const btn = document.getElementById('evExtractBtn');
  if (btn) btn.addEventListener('click', evSubmitExtract);
  const input = document.getElementById('evUrlInput');
  if (input) input.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { e.preventDefault(); evSubmitExtract(); }
  });
  const manualBtn = document.getElementById('evManualBtn');
  if (manualBtn) manualBtn.addEventListener('click', evManualSubmit);
  const cancelBtn = document.getElementById('evManualCancel');
  if (cancelBtn) cancelBtn.addEventListener('click', function () {
    evShowManual(false);
    evSetMsg(document.getElementById('evMsg'), '', '');
  });
}

function renderExternalList(symbol, listEl) {
  const all = loadExternalViews(symbol)
    .slice()
    .sort(function (a, b) { return (Number(b && b.ts) || 0) - (Number(a && a.ts) || 0); });

  if (!all.length) {
    listEl.innerHTML = '<div class="ev-empty">还没有外部观点。粘一条优质内容链接，让 AI 帮你提炼要点 ✍️</div>';
    return;
  }
  listEl.innerHTML = all.map(evItemHTML).join('');
}

// 单条观点卡片
function evItemHTML(v) {
  if (!v) return '';
  const d = v.digest || {};
  const stance = evNormalizeStance(d.stance);
  const stanceCls = evStanceClass(stance);

  // 要点
  let pointsHTML = '';
  if (Array.isArray(d.points) && d.points.length) {
    pointsHTML = '<ul class="ev-points">' +
      d.points.map(function (p) { return '<li>' + evEsc(p) + '</li>'; }).join('') + '</ul>';
  }

  // 提及股票
  let symHTML = '';
  if (Array.isArray(d.mentionedSymbols) && d.mentionedSymbols.length) {
    symHTML = '<div class="ev-syms">提及：' +
      d.mentionedSymbols.map(function (sym) { return '<span class="ev-sym">' + evEsc(sym) + '</span>'; }).join('') +
      '</div>';
  }

  // 原文片段（折叠）
  let excerptHTML = '';
  if (v.textExcerpt) {
    excerptHTML = '<details class="ev-excerpt"><summary>原文片段</summary>' +
      '<div class="ev-excerpt-body">' + evEsc(v.textExcerpt).replace(/\n/g, '<br>') + '</div></details>';
  }
  // 长文归档：提供「展开全文」懒加载（fullTextRef 非空时）
  let fullHTML = '';
  if (v.fullTextRef) {
    fullHTML = '<div class="ev-fulltext" id="evFull_' + evEsc(v.id) + '">' +
      '<button type="button" class="ev-link" ' +
      'onclick="evLoadFullText(\'' + evEsc(_evCurrentSymbol) + '\',\'' + evEsc(v.fullTextRef) + '\',\'' + evEsc(v.id) + '\')">' +
      '展开全文 ›</button></div>';
  }

  // 链接（仅 http(s) 渲染为锚点）
  const linkHTML = evIsSafeUrl(v.url)
    ? '<a class="ev-link" href="' + evEsc(v.url) + '" target="_blank" rel="noopener noreferrer" title="' + evEsc(v.url) + '">查看原文 ›</a>'
    : '';

  // 元信息行
  const metaBits = [];
  if (v.author) metaBits.push('作者 ' + evEsc(v.author));
  if (v.publishDate) metaBits.push('发布 ' + evEsc(v.publishDate));
  metaBits.push('来源 ' + evEsc(evSourceLabel(v.source)));
  metaBits.push(evEsc(evModeLabel(v.extractMode)));
  const metaHTML = metaBits.length ? '<div class="ev-meta">' + metaBits.join(' · ') + '</div>' : '';

  const titleHTML = v.title
    ? '<div class="ev-item-title">' + evEsc(v.title) + '</div>'
    : '<div class="ev-item-title ev-item-title-empty">（无标题）</div>';

  const stanceHTML = stance
    ? '<div class="ev-stance ' + stanceCls + '">倾向：' + evEsc(stance) +
      (d.stanceReason ? ' · ' + evEsc(d.stanceReason) : '') + '</div>'
    : '';

  const footHTML = linkHTML ? '<div class="ev-foot">' + linkHTML + '</div>' : '';

  return '<div class="ev-item">' +
    '<div class="ev-item-head">' + titleHTML +
      '<button type="button" class="ev-del" data-id="' + evEsc(v.id) + '" ' +
        'onclick="evDelete(\'' + evEsc(_evCurrentSymbol) + '\',\'' + evEsc(v.id) + '\')" title="删除">✕</button>' +
    '</div>' +
    metaHTML +
    (d.summary ? '<div class="ev-summary">' + evEsc(d.summary) + '</div>' : '') +
    stanceHTML +
    pointsHTML +
    symHTML +
    excerptHTML +
    fullHTML +
    footHTML +
  '</div>';
}

// 删除（inline onclick 调用）
function evDelete(symbol, id) {
  if (!id) return;
  if (typeof confirm === 'function' && !confirm('确认删除这条外部观点？')) return;
  const arr = loadExternalViews(symbol).filter(function (v) { return v && v.id !== id; });
  saveExternalViews(symbol, arr);
  const listEl = document.getElementById('externalViewList');
  if (listEl) renderExternalList(symbol, listEl);
}

// 展开全文（懒加载归档仓，不进 localStorage，避免 5MB 配额溢出）
function evLoadFullText(symbol, docId, viewId) {
  const box = document.getElementById('evFull_' + viewId);
  if (!box) return;
  if (box.dataset.loaded === '1') return;  // 已加载则不再请求
  box.innerHTML = '<span class="ev-msg ev-msg-loading">加载全文…</span>';
  fetch('/api/archive/doc?id=' + encodeURIComponent(docId))
    .then(function (r) { return r.json(); })
    .then(function (res) {
      if (!res || !res.ok || !res.doc || !res.doc.textContent) {
        box.innerHTML = '<span class="ev-msg ev-msg-err">全文暂不可用</span>';
        return;
      }
      box.dataset.loaded = '1';
      box.innerHTML = '<div class="ev-fulltext-body">' + evEsc(res.doc.textContent).replace(/\n/g, '<br>') + '</div>';
    })
    .catch(function (e) {
      box.innerHTML = '<span class="ev-msg ev-msg-err">加载失败：' + (e && e.message ? evEsc(e.message) : evEsc(e)) + '</span>';
    });
}

// ---------------- 抓取 + 提炼流程 ----------------

// 提交：取链接 → /api/extract_url → 成功则提炼，失败则降级手动粘贴
function evSubmitExtract() {
  const symbol = _evCurrentSymbol;
  const inputEl = document.getElementById('evUrlInput');
  const msg = document.getElementById('evMsg');
  const url = inputEl ? inputEl.value.trim() : '';

  if (!evIsSafeUrl(url)) {
    evSetMsg(msg, '请输入有效的 http(s) 链接', 'err');
    if (inputEl) inputEl.focus();
    return;
  }
  evSetMsg(msg, '正在抓取正文…', 'loading');
  evShowManual(false);

  fetch('/api/extract_url', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url: url })
  })
    .then(function (r) { return r.json(); })
    .then(function (res) {
      if (!res || res.ok !== true) {
        if (res && res.needManual) {
          evSetMsg(msg, (res.error ? (res.error + '。') : '') + '可手动粘贴正文后继续提炼。', 'warn');
          evShowManual(true);
        } else {
          evSetMsg(msg, '抓取失败：' + (res && res.error ? res.error : '未知错误'), 'err');
        }
        return;
      }
      evSetMsg(msg, '抓取成功，正在用 AI 提炼…', 'loading');
      digestViaLLM(res, url, symbol);
    })
    .catch(function (err) {
      evSetMsg(msg, '网络错误：' + (err && err.message ? err.message : err), 'err');
    });
}

// 手动粘贴提交：用 textarea 内容直接提炼
function evManualSubmit() {
  const symbol = _evCurrentSymbol;
  const ta = document.getElementById('evManualText');
  const input = document.getElementById('evUrlInput');
  const msg = document.getElementById('evMsg');
  const text = ta ? ta.value.trim() : '';
  const url = input ? input.value.trim() : '';

  if (!text) {
    evSetMsg(msg, '请粘贴原文正文', 'err');
    if (ta) ta.focus();
    return;
  }
  evSetMsg(msg, '正在用 AI 提炼粘贴内容…', 'loading');
  evShowManual(false);
  if (ta) ta.value = '';
  // 构造伪抓取结果，走与自动抓取相同的提炼路径
  digestViaLLM({
    source: 'manual_paste', title: '手动粘贴内容', author: '', publishDate: '',
    text: text, extractMode: 'manual_paste'
  }, url, symbol);
}

// 调用 /api/llm 提炼；任何失败/未配置均降级为「仅存链接 + 标题 + 原文片段」
function digestViaLLM(ext, url, symbol) {
  const msgEl = function () { return document.getElementById('evMsg'); };
  const uiMsg = function (text, kind) {
    // 用户已切到其它股票则不再更新旧面板的状态条
    if (symbol === _evCurrentSymbol) evSetMsg(msgEl(), text, kind);
  };

  const text = (ext && ext.text ? String(ext.text) : '').slice(0, EV_LLM_TEXT_MAX);

  // 正文过短：无法提炼，直接存为纯链接记录
  if (!text || text.length < 30) {
    saveExternalView(buildExternalView(ext, url, {
      summary: '', points: [], stance: '', stanceReason: '', mentionedSymbols: []
    }, text.slice(0, EV_TEXT_EXCERPT_MAX)), symbol);
    uiMsg('正文过短，已保存链接与标题（未提炼）。', 'warn');
    return;
  }

  // 构造 universe 清单，约束 LLM 只返回已知代码
  let universeList = '';
  if (typeof allStocks !== 'undefined' && Array.isArray(allStocks)) {
    universeList = allStocks
      .map(function (st) { return (st.name || '') + '(' + (st.symbol || '') + ')'; })
      .filter(function (x) { return x.length > 3; })
      .join('、');
  }

  const system = '你是严谨的财经内容提炼助手。只基于给定文本提炼，绝不编造数据或观点；' +
    '语言简洁、用中文；倾向判断需有文本依据。';
  const prompt =
    '以下是一篇外部内容（类型：' + (ext.source || '网页') + '；标题：' + (ext.title || '无') + '）。\n\n' +
    '【正文】\n' + text + '\n\n' +
    '请提炼并严格返回一个合法的 JSON 对象（字段均为字符串 / 字符串数组，不要使用 markdown 代码块）：\n' +
    '{\n' +
    '  "summary": "一句话摘要，不超过50字",\n' +
    '  "points": ["核心要点1", "核心要点2", "核心要点3"],  // 3-5 条\n' +
    '  "stance": "看多|看空|中性|无关",  // 对' + (symbol || '该内容') + '或整体市场的倾向\n' +
    '  "stanceReason": "倾向依据的一句话",\n' +
    '  "mentionedSymbols": ["提及的股票代码，仅限下方清单；无则空数组"]\n' +
    '}\n\n' +
    '可提及的股票代码清单（不在其中的不要返回）：' + (universeList || '（无）') + '\n' +
    '若内容泛泛而谈、与投资无关，stance 填"无关"。';

  return fetch('/api/llm', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ system: system, prompt: prompt, json: true, temperature: 0.3, max_tokens: 1200 })
  })
    .then(function (r) { return r.json(); })
    .then(function (res) {
      // 任何非成功 / 未配置 / 解析失败 → 诚实降级为「仅存链接 + 原文片段」
      if (!res || !res.ok) {
        const reason = (res && res.notConfigured)
          ? '未配置 LLM（在 .env 设置 LLM_API_KEY 可启用 AI 提炼）'
          : 'AI 提炼失败';
        saveExternalView(buildExternalView(ext, url, {
          summary: '', points: [], stance: '', stanceReason: '', mentionedSymbols: []
        }, text.slice(0, EV_TEXT_EXCERPT_MAX)), symbol);
        uiMsg('已保存链接与原文片段；' + reason + '，稍后可补提炼。', 'warn');
        return;
      }
      const d = (typeof parseLLMJson === 'function') ? parseLLMJson(res.text) : null;
      if (!d) {
        saveExternalView(buildExternalView(ext, url, {
          summary: '', points: [], stance: '', stanceReason: '', mentionedSymbols: []
        }, text.slice(0, EV_TEXT_EXCERPT_MAX)), symbol);
        uiMsg('AI 返回解析失败，已保存链接与原文片段。', 'warn');
        return;
      }
      const digest = {
        summary: String(d.summary || ''),
        points: Array.isArray(d.points) ? d.points.map(String).filter(function (x) { return !!x; }) : [],
        stance: evNormalizeStance(d.stance),
        stanceReason: String(d.stanceReason || ''),
        mentionedSymbols: evSanitizeSymbols(d.mentionedSymbols)
      };
      // 长文先落归档仓（fullTextRef），localStorage 只留 ≤1000 字片段，规避 5MB 配额溢出
      return archiveExternalText(symbol, url, ext, text).then(function (fullTextRef) {
        saveExternalView(buildExternalView(ext, url, digest, text.slice(0, EV_TEXT_EXCERPT_MAX), symbol, fullTextRef), symbol);
        uiMsg('提炼完成 ✓' + (fullTextRef ? '（全文已归档）' : ''), 'ok');
      });
    })
    .catch(function (err) {
      saveExternalView(buildExternalView(ext, url, {
        summary: '', points: [], stance: '', stanceReason: '', mentionedSymbols: []
      }, text.slice(0, EV_TEXT_EXCERPT_MAX)), symbol);
      uiMsg('网络错误，已保存链接与原文片段：' + (err && err.message ? err.message : err), 'warn');
    });
}

// 长文落归档仓：成功返回 docId，任何失败返回 ''（前端诚实降级，仅存片段）
function archiveExternalText(symbol, url, ext, text) {
  if (!symbol || !text || text.length < EV_FULLTEXT_MIN) return Promise.resolve('');
  return fetch('/api/archive/store', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      symbol: symbol, title: (ext && ext.title) || '', source: (ext && ext.source) || '',
      sourceUrl: url || '', text: text
    })
  })
    .then(function (r) { return r.json(); })
    .then(function (res) { return (res && res.ok && res.docId) ? res.docId : ''; })
    .catch(function () { return ''; });
}

// 组装 ExternalView 对象
function buildExternalView(ext, url, digest, textExcerpt, symbol, fullTextRef) {
  const hasDigest = digest && (digest.summary || (digest.points && digest.points.length) || digest.stance);
  return {
    id: evGenId(),
    url: (url && evIsSafeUrl(url)) ? url : ((ext && ext.url) || ''),
    source: (ext && ext.source) || 'generic',
    title: (ext && ext.title) || '',
    author: (ext && ext.author) || '',
    publishDate: (ext && ext.publishDate) || '',
    digest: digest || {},
    extractMode: (ext && ext.extractMode) || (hasDigest ? 'auto_html' : 'manual_paste'),
    textExcerpt: textExcerpt || '',
    fullTextRef: (fullTextRef || ''),
    symbol: (symbol != null ? symbol : (_evCurrentSymbol || null)),
    ts: Date.now()
  };
}
