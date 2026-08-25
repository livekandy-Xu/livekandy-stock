// ============================================================================
// 名人言论模块（3.2 财经名人言论记录）
// ----------------------------------------------------------------------------
// 依赖：celebrity_data.js（window.CELEBRITY_DATA）
// 联动：在个股「舆论面」Tab 的「关联名人言论」区块中展示与此股关联的言论。
// 架构：纯原生、无构建；全部函数挂全局，供 list.js 按钮 / panels.js 舆论面调用。
// ============================================================================

// ---------- 持久化（stateStore 内存态，防抖同步服务端；完全弃用 localStorage，2026-08-23） ----------
function celLS(key, def) {
  try { var v = stateGet(key); return v == null ? def : JSON.parse(v); }
  catch (e) { return def; }
}
function celSave(key, val) {
  try { stateSet(key, JSON.stringify(val)); } catch (e) { /* 存储不可用时静默 */ }
}
var CEL_KEYS = {
  people: 'stockinsight_cel_people',   // 用户新增名人
  quotes: 'stockinsight_cel_quotes',   // 用户新增言论
  links:  'stockinsight_cel_links',    // { quoteId: [symbols] } 关联个股
  favs:   'stockinsight_cel_favs',     // [quoteId] 收藏
  themes: 'stockinsight_cel_themes'    // { quoteId: [tags] } 用户补充主题标签
};

function celEsc(x) {
  if (x == null) return '';
  return String(x).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function celNorm(s) {
  return String(s || '').replace(/[\s\p{P}]/gu, '').toLowerCase();
}

// ---------- 方向（看多/看空/中性）样式映射 ----------
// 区域惯例：涨/看多=红，跌/看空=绿，中性=灰
function celStanceClass(s) {
  if (s === '看多' || s === '中性偏多') return 'cel-st-bull';
  if (s === '看空' || s === '中性偏空') return 'cel-st-bear';
  return 'cel-st-mid';
}
function celStanceBadge(s) {
  if (!s) return '';
  return '<span class="cel-st ' + celStanceClass(s) + '">' + celEsc(s) + '</span>';
}

// ---------- 数据合并（默认值 + 用户覆盖） ----------
function getCelPeople() {
  var base = (typeof CELEBRITY_DATA !== 'undefined' && CELEBRITY_DATA.people) ? CELEBRITY_DATA.people : [];
  var user = celLS(CEL_KEYS.people, []);
  return base.concat(user);
}
function getCelPerson(id) {
  var p = getCelPeople().filter(function (x) { return x.id === id; })[0];
  return p || { id: id, name: id, avatar: '👤', bio: '', tags: [] };
}
function getCelQuotes() {
  var base = (typeof CELEBRITY_DATA !== 'undefined' && CELEBRITY_DATA.quotes) ? CELEBRITY_DATA.quotes : [];
  var user = celLS(CEL_KEYS.quotes, []);
  var links = celLS(CEL_KEYS.links, {});
  var favs = celLS(CEL_KEYS.favs, []);
  var themes = celLS(CEL_KEYS.themes, {});
  var all = base.concat(user).map(function (q) {
    var q2 = JSON.parse(JSON.stringify(q));
    if (links[q2.id]) q2.stockSymbols = links[q2.id].slice();
    if (favs.indexOf(q2.id) >= 0) q2.favorited = true;
    if (themes[q2.id]) q2.themeTags = (q2.themeTags || []).concat(themes[q2.id]);
    // 去重 themeTags
    q2.themeTags = (q2.themeTags || []).filter(function (t, i, a) { return a.indexOf(t) === i; });
    return q2;
  });
  return all;
}

// ---------- 去重：内容相似度（归一化后相等或包含） ----------
function celDedupCheck(content) {
  var nc = celNorm(content);
  if (!nc) return null;
  var hit = getCelQuotes().filter(function (q) {
    var nq = celNorm(q.content);
    if (!nq) return false;
    return nq === nc || nq.indexOf(nc) >= 0 || nc.indexOf(nq) >= 0;
  })[0];
  return hit || null;
}

// ---------- UI 状态 ----------
var CEL_UI = { person: null, theme: null, platform: null, q: '', favs: false };

// ---------- 入口 ----------
function showCelebrity() {
  if (typeof homeView !== 'undefined') homeView = 'celebrity';
  var el = document.getElementById('mainContent');
  if (!el) return;
  el.innerHTML =
    '<button class="back-btn" onclick="homeView=\'list\';renderStockList();">← 返回列表</button>' +
    '<div class="section-box" id="celBox"></div>' +
    '<div id="celModal" class="cel-modal-mask" style="display:none"></div>';
  renderCelBox();
  // 上下文笔记：财经名人视图挂模块级入口（全局，无个股）
  injectNoteModuleRail('mainContent', 'celebrity', '');
  // 板块说明：财经名人视图挂模块级「📖 说明」入口（与写笔记并排）
  decorateSectionExplainCelebrity();
}

function renderCelBox() {
  var box = document.getElementById('celBox');
  if (!box) return;
  var people = getCelPeople();
  var quotes = getCelQuotes();
  var platforms = quotes.map(function (q) { return q.platform; })
    .filter(function (p, i, a) { return a.indexOf(p) === i; });
  var themes = (typeof CELEBRITY_DATA !== 'undefined' && CELEBRITY_DATA.themeVocab) ? CELEBRITY_DATA.themeVocab : [];

  // 左侧筛选
  var personOpts = '<div class="cel-filter-h">名人</div>' +
    '<div class="cel-chip ' + (CEL_UI.person == null ? 'on' : '') + '" onclick="celSetFilter(\'person\',null)">全部</div>' +
    people.map(function (p) {
      return '<div class="cel-chip ' + (CEL_UI.person === p.id ? 'on' : '') + '" onclick="celSetFilter(\'person\',\'' + p.id + '\')">' + celEsc(p.avatar) + ' ' + celEsc(p.name) + '</div>';
    }).join('');
  var themeOpts = '<div class="cel-filter-h">主题</div>' +
    '<div class="cel-chip ' + (CEL_UI.theme == null ? 'on' : '') + '" onclick="celSetFilter(\'theme\',null)">全部</div>' +
    themes.map(function (t) {
      return '<div class="cel-chip ' + (CEL_UI.theme === t ? 'on' : '') + '" onclick="celSetFilter(\'theme\',\'' + t + '\')">' + celEsc(t) + '</div>';
    }).join('');
  var platOpts = '<div class="cel-filter-h">来源</div>' +
    '<div class="cel-chip ' + (CEL_UI.platform == null ? 'on' : '') + '" onclick="celSetFilter(\'platform\',null)">全部</div>' +
    platforms.map(function (p) {
      return '<div class="cel-chip ' + (CEL_UI.platform === p ? 'on' : '') + '" onclick="celSetFilter(\'platform\',\'' + celEsc(p) + '\')">' + celEsc(p) + '</div>';
    }).join('');

  var top = '<div class="cel-top">' +
    '<input class="cel-search" id="celSearch" placeholder="全文检索：人名 / 主题 / 关键词…" value="' + celEsc(CEL_UI.q) + '" oninput="celSearch(this.value)">' +
    '<button class="refresh-btn" style="background:' + (CEL_UI.favs ? '#e0962f' : '#555') + ';margin-left:8px" onclick="celToggleFavs()">' + (CEL_UI.favs ? '★ 收藏夹' : '☆ 收藏夹') + '</button>' +
    '<button class="refresh-btn" style="background:#2f7ed8;margin-left:8px" onclick="showAddPersonForm()">＋ 添加名人</button>' +
    '<button class="refresh-btn" style="background:#2f7ed8;margin-left:8px" onclick="showAddQuoteForm()">＋ 添加言论</button>' +
    '<button class="mod-refresh-btn" style="margin-left:8px" onclick="refreshStaticModule(\'celebrity\', this)">🔄 刷新数据</button>' +
    '<span class="mod-refresh-hint" style="margin-left:8px">静态整理快照（celebrity_data.js）</span>' +
    '</div>';

  // 方向总览：统计当前名人库的方向分布
  var cnt = { bull: 0, bear: 0, mid: 0 };
  people.forEach(function (p) {
    var s = p.stance || '中性';
    if (s === '看多' || s === '中性偏多') cnt.bull++;
    else if (s === '看空' || s === '中性偏空') cnt.bear++;
    else cnt.mid++;
  });
  var overview = '<div class="cel-stance-overview">' +
    '<span class="cel-ov-label">方向总览</span>' +
    '<span class="cel-st cel-st-bull">看多 ' + cnt.bull + '</span>' +
    '<span class="cel-st cel-st-mid">中性 ' + cnt.mid + '</span>' +
    '<span class="cel-st cel-st-bear">看空 ' + cnt.bear + '</span>' +
    '</div>';

  var list = celFilterQuotes(quotes).map(celCard).join('') ||
    '<div class="placeholder-empty">没有匹配的言论（试试清除筛选或检索词）</div>';

  box.innerHTML =
    '<div class="section-title">财经名人言论 <span class="example-badge">示例数据·待接入</span></div>' +
    '<div class="cel-desc">聚焦名人<b>近期对市场的方向性判断</b>（看多 / 看空 / 中性），而非单条经典语录。每人标注当前立场与近期观点，言论按时间倒序。</div>' +
    top +
    overview +
    '<div class="cel-layout">' +
      '<div class="cel-side">' + personOpts + themeOpts + platOpts + '</div>' +
      '<div class="cel-main">' + list + '</div>' +
    '</div>';
}

function celSetFilter(kind, val) {
  if (kind === 'person') CEL_UI.person = val;
  if (kind === 'theme') CEL_UI.theme = val;
  if (kind === 'platform') CEL_UI.platform = val;
  renderCelBox();
}
function celSearch(v) { CEL_UI.q = v || ''; renderCelBox(); }
function celToggleFavs() { CEL_UI.favs = !CEL_UI.favs; renderCelBox(); }

// ---------- 过滤 + 时间倒序 ----------
function celFilterQuotes(all) {
  var q = CEL_UI.q.trim().toLowerCase();
  var favs = celLS(CEL_KEYS.favs, []);
  var out = all.filter(function (x) {
    if (CEL_UI.person && x.personId !== CEL_UI.person) return false;
    if (CEL_UI.theme && (x.themeTags || []).indexOf(CEL_UI.theme) < 0) return false;
    if (CEL_UI.platform && x.platform !== CEL_UI.platform) return false;
    if (CEL_UI.favs && favs.indexOf(x.id) < 0) return false;
    if (q) {
      var hay = (getCelPerson(x.personId).name + ' ' + (x.content || '') + ' ' + (x.themeTags || []).join(' ') + ' ' + (x.platform || '')).toLowerCase();
      if (hay.indexOf(q) < 0) return false;
    }
    return true;
  });
  out.sort(function (a, b) { return (b.date || '').localeCompare(a.date || ''); });
  return out;
}

// ---------- 高亮 ----------
function celHighlight(text, q) {
  var t = celEsc(text);
  if (!q) return t;
  var safe = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  try {
    return t.replace(new RegExp('(' + safe + ')', 'gi'), '<mark>$1</mark>');
  } catch (e) { return t; }
}

// ---------- 言论卡片 ----------
function celCard(q) {
  var p = getCelPerson(q.personId);
  var tags = (q.themeTags || []).map(function (t) {
    return '<span class="cel-tag" onclick="celSetFilter(\'theme\',\'' + celEsc(t) + '\')">' + celEsc(t) + '</span>';
  }).join('');
  var linked = (q.stockSymbols || []).map(function (s) {
    var n = (typeof allStocks !== 'undefined') ? (allStocks.filter(function (x) { return x.symbol === s; })[0] || {}).name : '';
    return '<span class="cel-link">' + celEsc(s) + (n ? ' ' + celEsc(n) : '') + '</span>';
  }).join('');
  return '<div class="cel-card" onclick="celDetail(\'' + q.id + '\')">' +
    '<div class="cel-card-head"><span class="cel-avatar">' + celEsc(p.avatar) + '</span>' +
      '<span class="cel-name">' + celHighlight(p.name, CEL_UI.q) + '</span>' +
      celStanceBadge(p.stance) +
      '<span class="cel-date">' + celEsc(q.date) + '</span>' +
      (q.favorited ? '<span class="cel-fav">★</span>' : '') + '</div>' +
    '<div class="cel-quote">' + celHighlight(q.content, CEL_UI.q) + '</div>' +
    '<div class="cel-meta">' +
      '<span class="cel-platform">' + celEsc(q.platform) + '</span>' + tags +
      (linked ? '<span class="cel-links">🔗 ' + linked + '</span>' : '') +
    '</div></div>';
}

// ---------- 详情 / 关联 / 收藏 / 主题 ----------
function celDetail(id) {
  var q = getCelQuotes().filter(function (x) { return x.id === id; })[0];
  if (!q) return;
  var p = getCelPerson(q.personId);
  var favs = celLS(CEL_KEYS.favs, []);
  var links = celLS(CEL_KEYS.links, {});
  var curLinks = links[id] || [];
  var vocab = (typeof CELEBRITY_DATA !== 'undefined' && CELEBRITY_DATA.themeVocab) ? CELEBRITY_DATA.themeVocab : [];
  var extraTags = celLS(CEL_KEYS.themes, {})[id] || [];

  // 候选个股（自选股）
  var stockOpts = (typeof allStocks !== 'undefined' ? allStocks : []).map(function (s) {
    var on = curLinks.indexOf(s.symbol) >= 0;
    return '<label class="cel-stock-opt"><input type="checkbox" ' + (on ? 'checked' : '') +
      ' onchange="celAssociate(\'' + id + '\',\'' + s.symbol + '\',this.checked)"> ' +
      celEsc(s.symbol) + ' ' + celEsc(s.name) + '</label>';
  }).join('');

  var themeChips = vocab.map(function (t) {
    var on = (q.themeTags || []).indexOf(t) >= 0;
    return '<span class="cel-tag ' + (on ? 'on' : '') + '" onclick="celToggleTheme(\'' + id + '\',\'' + t + '\')">' + celEsc(t) + '</span>';
  }).join('');
  var extraChips = extraTags.map(function (t) {
    return '<span class="cel-tag on" onclick="celToggleExtra(\'' + id + '\',\'' + celEsc(t) + '\')">' + celEsc(t) + ' ✕</span>';
  }).join('');

  var modal = document.getElementById('celModal');
  modal.innerHTML =
    '<div class="cel-modal">' +
      '<div class="cel-modal-head"><b>' + celEsc(p.avatar) + ' ' + celEsc(p.name) + '</b>' +
        '<span class="cel-modal-close" onclick="celCloseModal()">✕</span></div>' +
      '<div class="cel-modal-bio">' + celEsc(p.bio) + '</div>' +
      '<div class="cel-st ' + celStanceClass(p.stance) + ' cel-st-lg">' + celEsc(p.stance || '中性') + '</div>' +
      (p.stanceNote ? '<div class="cel-stance-note">最新观点方向：' + celEsc(p.stanceNote) + '</div>' : '') +
      '<div class="cel-quote lg">' + celEsc(q.content) + '</div>' +
      '<div class="cel-modal-row"><span class="cel-k">来源</span>' + celEsc(q.platform) + ' · ' + celEsc(q.date) + '</div>' +
      '<div class="cel-modal-row"><span class="cel-k">主题</span>' + themeChips + extraChips +
        ' <input id="celNewTag" placeholder="自定义标签" style="width:90px"><button class="refresh-btn" style="background:#2f7ed8" onclick="celAddExtra(\'' + id + '\')">＋</button></div>' +
      '<div class="cel-modal-row"><span class="cel-k">关联个股</span><div class="cel-stock-grid">' + (stockOpts || '（无自选股）') + '</div></div>' +
      '<div class="cel-modal-actions">' +
        '<button class="refresh-btn" style="background:' + (q.favorited ? '#e0962f' : '#555') + '" onclick="celToggleFav(\'' + id + '\')">' + (q.favorited ? '★ 已收藏' : '☆ 收藏') + '</button>' +
        (q._user ? '<button class="refresh-btn" style="background:#c0392b" onclick="celDeleteQuote(\'' + id + '\')">删除此言论</button>' : '') +
      '</div>' +
    '</div>';
  modal.style.display = 'flex';
}
function celCloseModal() { var m = document.getElementById('celModal'); if (m) m.style.display = 'none'; }

function celToggleFav(id) {
  var favs = celLS(CEL_KEYS.favs, []);
  var i = favs.indexOf(id);
  if (i >= 0) favs.splice(i, 1); else favs.push(id);
  celSave(CEL_KEYS.favs, favs);
  celDetail(id); renderCelBox();
}
function celAssociate(id, symbol, on) {
  var links = celLS(CEL_KEYS.links, {});
  var arr = links[id] || [];
  var i = arr.indexOf(symbol);
  if (on && i < 0) arr.push(symbol);
  if (!on && i >= 0) arr.splice(i, 1);
  links[id] = arr;
  celSave(CEL_KEYS.links, links);
  celDetail(id);
}
function celToggleTheme(id, tag) {
  // 词表内主题：切换持久化到 themes 覆盖（若原数据已含，则移除覆盖）
  var themes = celLS(CEL_KEYS.themes, {});
  var base = getCelQuotes().filter(function (q) { return q.id === id; })[0];
  var baseHas = (base.themeTags || []).indexOf(tag) >= 0;
  var added = themes[id] || [];
  var has = added.indexOf(tag) >= 0;
  if (has) added.splice(added.indexOf(tag), 1);
  else if (!baseHas) added.push(tag); // 原数据已含则无需覆盖
  themes[id] = added; celSave(CEL_KEYS.themes, themes);
  celDetail(id); renderCelBox();
}
function celAddExtra(id) {
  var inp = document.getElementById('celNewTag');
  var t = (inp && inp.value || '').trim();
  if (!t) return;
  var themes = celLS(CEL_KEYS.themes, {});
  var added = themes[id] || [];
  if (added.indexOf(t) < 0) added.push(t);
  themes[id] = added; celSave(CEL_KEYS.themes, themes);
  celDetail(id);
}
function celToggleExtra(id, tag) {
  var themes = celLS(CEL_KEYS.themes, {});
  var added = themes[id] || [];
  var i = added.indexOf(tag);
  if (i >= 0) added.splice(i, 1);
  themes[id] = added; celSave(CEL_KEYS.themes, themes);
  celDetail(id); renderCelBox();
}

// ---------- 添加名人 / 言论 ----------
function showAddPersonForm() {
  var modal = document.getElementById('celModal');
  modal.innerHTML =
    '<div class="cel-modal">' +
      '<div class="cel-modal-head"><b>添加名人</b><span class="cel-modal-close" onclick="celCloseModal()">✕</span></div>' +
      '<div class="cel-form-row"><span class="cel-k">姓名</span><input id="cpName" placeholder="如 邱国鹭"></div>' +
      '<div class="cel-form-row"><span class="cel-k">头像</span><input id="cpAvatar" placeholder="emoji，如 🦉"></div>' +
      '<div class="cel-form-row"><span class="cel-k">简介</span><input id="cpBio" placeholder="一句话简介"></div>' +
      '<div class="cel-form-row"><span class="cel-k">标签</span><input id="cpTags" placeholder="逗号分隔，如 价值投资,低估值"></div>' +
      '<div class="cel-modal-actions"><button class="refresh-btn" style="background:#2f7ed8" onclick="celSubmitPerson()">保存</button></div>' +
    '</div>';
  modal.style.display = 'flex';
}
function celSubmitPerson() {
  var name = (document.getElementById('cpName').value || '').trim();
  if (!name) { alert('请填写姓名'); return; }
  var avatar = (document.getElementById('cpAvatar').value || '').trim() || '👤';
  var bio = (document.getElementById('cpBio').value || '').trim();
  var tags = (document.getElementById('cpTags').value || '').split(/[,，]/).map(function (s) { return s.trim(); }).filter(Boolean);
  var user = celLS(CEL_KEYS.people, []);
  var id = 'u_' + Date.now();
  user.push({ id: id, name: name, avatar: avatar, bio: bio, tags: tags });
  celSave(CEL_KEYS.people, user);
  celCloseModal(); CEL_UI.person = id; renderCelBox();
}
function celDeletePerson(id) {
  var user = celLS(CEL_KEYS.people, []).filter(function (p) { return p.id !== id; });
  celSave(CEL_KEYS.people, user);
  if (CEL_UI.person === id) CEL_UI.person = null;
  renderCelBox();
}

function showAddQuoteForm() {
  var people = getCelPeople();
  var sel = people.map(function (p) { return '<option value="' + p.id + '">' + celEsc(p.avatar) + ' ' + celEsc(p.name) + '</option>'; }).join('');
  var vocab = (typeof CELEBRITY_DATA !== 'undefined' && CELEBRITY_DATA.themeVocab) ? CELEBRITY_DATA.themeVocab : [];
  var tagOpts = vocab.map(function (t) { return '<label><input type="checkbox" value="' + t + '" class="cqTag"> ' + t + '</label>'; }).join(' ');
  var modal = document.getElementById('celModal');
  modal.innerHTML =
    '<div class="cel-modal">' +
      '<div class="cel-modal-head"><b>添加言论</b><span class="cel-modal-close" onclick="celCloseModal()">✕</span></div>' +
      '<div class="cel-form-row"><span class="cel-k">名人</span><select id="cqPerson">' + sel + '</select></div>' +
      '<div class="cel-form-row"><span class="cel-k">原文</span><textarea id="cqContent" rows="3" placeholder="言论原文"></textarea></div>' +
      '<div class="cel-form-row"><span class="cel-k">日期</span><input id="cqDate" placeholder="YYYY-MM-DD" value="' + new Date().toISOString().slice(0, 10) + '"></div>' +
      '<div class="cel-form-row"><span class="cel-k">来源</span><input id="cqPlatform" placeholder="如 微博 / 公众号 / 访谈"></div>' +
      '<div class="cel-form-row"><span class="cel-k">主题</span>' + tagOpts + '</div>' +
      '<div class="cel-form-row" id="cqDup" style="color:#c0392b"></div>' +
      '<div class="cel-modal-actions"><button class="refresh-btn" style="background:#2f7ed8" onclick="celSubmitQuote()">保存</button></div>' +
    '</div>';
  modal.style.display = 'flex';
}
function celSubmitQuote() {
  var personId = document.getElementById('cqPerson').value;
  var content = (document.getElementById('cqContent').value || '').trim();
  if (!content) { alert('请填写言论原文'); return; }
  var dup = celDedupCheck(content);
  if (dup) { if (!confirm('检测到与「' + getCelPerson(dup.personId).name + '」的言论内容相似，仍要添加？')) return; }
  var date = (document.getElementById('cqDate').value || '').trim() || new Date().toISOString().slice(0, 10);
  var platform = (document.getElementById('cqPlatform').value || '').trim() || '手动录入';
  var tags = Array.prototype.slice.call(document.querySelectorAll('.cqTag')).filter(function (c) { return c.checked; }).map(function (c) { return c.value; });
  var user = celLS(CEL_KEYS.quotes, []);
  var q = { id: 'uq_' + Date.now(), personId: personId, content: content, date: date, platform: platform, themeTags: tags, stockSymbols: [], favorited: false, _user: true };
  user.push(q); celSave(CEL_KEYS.quotes, user);
  celCloseModal(); renderCelBox();
}
function celDeleteQuote(id) {
  var user = celLS(CEL_KEYS.quotes, []).filter(function (q) { return q.id !== id; });
  celSave(CEL_KEYS.quotes, user);
  celCloseModal(); renderCelBox();
}

// ---------- 供「舆论面」Tab 调用：取出关联某股的言论 ----------
function getCelebrityQuotesForStock(symbol) {
  if (!symbol) return [];
  var arr = getCelQuotes().filter(function (q) {
    return (q.stockSymbols || []).indexOf(symbol) >= 0;
  }).map(function (q) {
    var p = getCelPerson(q.personId);
    return { name: p.name, title: p.bio || p.name, quote: q.content, date: q.date, sentiment: q.sentiment || '中性', stance: p.stance || '中性' };
  });
  arr.sort(function (a, b) { return (b.date || '').localeCompare(a.date || ''); });
  return arr;
}

// ---------- 供「舆论面」Tab 调用：主动汇总名人对某股的判断 ----------
// 入参 list: [{sentiment:'利好'|'利空'|'中性'|...}, ...]；返回 {bull,bear,neutral,total,verdict,vcls,bullPct,bearPct,neuPct}
function aggregateCelebritySentiment(list) {
  list = list || [];
  var bull = 0, bear = 0, neutral = 0;
  list.forEach(function (c) {
    var s = c.sentiment;
    if (s === '利好') bull++;
    else if (s === '利空') bear++;
    else neutral++;
  });
  var total = list.length;
  var verdict, vcls;
  if (total === 0) { verdict = '暂无关联言论'; vcls = 'cel-agg-none'; }
  else if (bull === 0 && bear === 0) { verdict = '观点中性'; vcls = 'cel-agg-mid'; }
  else if (bull > bear) { verdict = '名人整体偏多'; vcls = 'cel-agg-bull'; }
  else if (bear > bull) { verdict = '名人整体偏空'; vcls = 'cel-agg-bear'; }
  else { verdict = '名人观点分歧'; vcls = 'cel-agg-mid'; }
  var bullPct = total ? Math.round(bull / total * 100) : 0;
  var bearPct = total ? Math.round(bear / total * 100) : 0;
  var neuPct = total ? (100 - bullPct - bearPct) : 0;
  return { bull: bull, bear: bear, neutral: neutral, total: total, verdict: verdict, vcls: vcls, bullPct: bullPct, bearPct: bearPct, neuPct: neuPct };
}
