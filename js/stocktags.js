// ============= 个股标签（Stock Tags） =============
// 独立于笔记的「个股级标签」：用于给自选股打分类/状态标签（如 核心仓 / 观察 / 政策受益），
// 在自选股列表中按标签展示与筛选。持久化：localStorage 键 stockinsight_stock_tags → { symbol: [tag,...] }。
// 与笔记标签合并展示：notes.js 的 getTagsForStock / getAllTagsCombined 会同时包含本处标签。

const STOCK_TAG_KEY = 'stockinsight_stock_tags';

function loadStockTagsMap() {
  try {
    const raw = stateGet(STOCK_TAG_KEY);
    const obj = raw ? JSON.parse(raw) : {};
    return (obj && typeof obj === 'object') ? obj : {};
  } catch (e) { return {}; }
}

function saveStockTagsMap(obj) {
  try {
    const next = obj || {};
    // 防御性保护：若本次要写入的是空对象 {}，但当前内存态已有非空合法标签数据，
    // 则不覆盖（避免坏值清洗/旧会话 {} 经全量 push 把真实标签清空——此前已多次发生）。
    if (Object.keys(next).length === 0) {
      const cur = stateGet(STOCK_TAG_KEY);
      let curObj = null;
      try { const p = cur ? JSON.parse(cur) : null; curObj = (p && typeof p === 'object' && !Array.isArray(p)) ? p : null; } catch (e) { curObj = null; }
      if (curObj && Object.keys(curObj).length > 0) return true; // 保留已有真实数据，跳过本次空写
    }
    stateSet(STOCK_TAG_KEY, JSON.stringify(next)); return true;
  }
  catch (e) { return false; }
}

// 系统标签词库（与个股解耦的全局标签，如「行业龙头」「重点关注」）：
// 词库中的标签不绑定具体股票，但会出现在「标签管理 / 笔记已有标签 / 自选股筛选」中，
// 可一键应用到任意个股。持久化：localStorage 键 stockinsight_tag_vocab → [tag,...]。
const STOCK_TAG_VOCAB_KEY = 'stockinsight_tag_vocab';

function getStockTagVocab() {
  try {
    const raw = stateGet(STOCK_TAG_VOCAB_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr : [];
  } catch (e) { return []; }
}

function saveStockTagVocab(arr) {
  try { stateSet(STOCK_TAG_VOCAB_KEY, JSON.stringify(arr || [])); return true; }
  catch (e) { return false; }
}

function addStockTagVocab(tag) {
  tag = String(tag == null ? '' : tag).trim();
  if (!tag) return false;
  const v = getStockTagVocab();
  if (v.indexOf(tag) < 0) v.push(tag);
  saveStockTagVocab(v);
  refreshTagViews();
  return true;
}

function removeStockTagVocab(tag) {
  tag = String(tag == null ? '' : tag).trim();
  if (!tag) return false;
  const v = getStockTagVocab().filter(function (t) { return t !== tag; });
  saveStockTagVocab(v);
  return true;
}

// 某股票的直接标签数组（去重、zh 排序）
function getStockDirectTags(symbol) {
  if (!symbol) return [];
  const m = loadStockTagsMap();
  const arr = Array.isArray(m[symbol]) ? m[symbol] : [];
  const seen = {}; const out = [];
  arr.forEach(t => { if (t && !seen[t]) { seen[t] = 1; out.push(t); } });
  return out.sort((a, b) => a.localeCompare(b, 'zh'));
}

function setStockDirectTags(symbol, tags) {
  if (!symbol) return;
  const m = loadStockTagsMap();
  m[symbol] = (tags || []).slice();
  saveStockTagsMap(m);
}

function addStockTag(symbol, tag) {
  tag = String(tag == null ? '' : tag).trim();
  if (!symbol || !tag) return;
  const cur = getStockDirectTags(symbol);
  if (cur.indexOf(tag) < 0) setStockDirectTags(symbol, cur.concat([tag]));
}

function removeStockTag(symbol, tag) {
  if (!symbol || !tag) return;
  const cur = getStockDirectTags(symbol);
  setStockDirectTags(symbol, cur.filter(t => t !== tag));
}

// 全部出现过的个股直接标签 + 系统词库标签（用于筛选条 / 标签建议）
function getAllStockTags() {
  const m = loadStockTagsMap();
  const seen = {};
  Object.keys(m).forEach(sym => (m[sym] || []).forEach(t => { if (t) seen[t] = 1; }));
  getStockTagVocab().forEach(t => { if (t) seen[t] = 1; });
  return Object.keys(seen).sort((a, b) => a.localeCompare(b, 'zh'));
}

// ---------- 快速标签编辑器（🏷 按钮唤起） ----------
function openStockTagEditor(symbol) {
  const st = (typeof allStocks !== 'undefined' && Array.isArray(allStocks))
    ? allStocks.find(s => s.symbol === symbol) : null;
  const name = st ? st.name : symbol;
  const tags = getStockDirectTags(symbol);
  const allTags = getAllTagsCombined();

  const overlay = document.createElement('div');
  overlay.className = 'stock-tag-overlay';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-label', '管理 ' + name + ' 的标签');

  const chipHTML = tags.map(t =>
    '<span class="note-tag-chip" role="button" tabindex="0" data-tag="' + noteEscape(t) + '" title="点击移除" ' +
    'onclick="stockTagRemove(\'' + noteEscape(symbol) + '\', this.getAttribute(\'data-tag\'))" ' +
    'onkeydown="if(event.key===\'Enter\')this.click()">' + noteEscape(t) + ' <span class="x">✕</span></span>'
  ).join('');

  const suggest = allTags.filter(t => tags.indexOf(t) < 0).map(t =>
    '<span class="note-tag-chip suggest" role="button" tabindex="0" data-tag="' + noteEscape(t) + '" title="点击添加" ' +
    'onclick="stockTagAdd(\'' + noteEscape(symbol) + '\', this.getAttribute(\'data-tag\'))" ' +
    'onkeydown="if(event.key===\'Enter\')this.click()">+ ' + noteEscape(t) + '</span>'
  ).join('');

  overlay.innerHTML =
    '<div class="stock-tag-box">' +
      '<div class="stock-tag-head">' +
        '<span>🏷 ' + noteEscape(name) + '（' + noteEscape(symbol) + '）· 个股标签</span>' +
        '<span class="stock-tag-close" onclick="closeStockTagEditor()">✕</span>' +
      '</div>' +
      '<div class="note-tags-area">' +
        '<label>标签（输入后回车新建，或点选已有；可多个）</label>' +
        '<div class="note-tag-input-row">' +
          '<input type="text" id="stockTagInput" list="stockTagList" placeholder="输入标签后回车添加" ' +
          'onkeydown="if(event.key===\'Enter\'){event.preventDefault();stockTagAddFromInput(\'' + noteEscape(symbol) + '\');}">' +
          '<datalist id="stockTagList">' + allTags.map(t => '<option value="' + noteEscape(t) + '">').join('') + '</datalist>' +
          '<button type="button" class="note-tag-add-btn" onclick="stockTagAddFromInput(\'' + noteEscape(symbol) + '\')">添加</button>' +
        '</div>' +
        '<div class="note-tags-chips" id="stockTagChips">' + chipHTML + '</div>' +
        (suggest ? '<div class="note-tags-suggest">已有标签：' + suggest + '</div>' : '') +
      '</div>' +
      '<div class="note-editor-actions" style="margin-top:12px">' +
        '<button class="back-btn" onclick="closeStockTagEditor()">完成</button>' +
      '</div>' +
    '</div>';

  overlay.addEventListener('click', function (e) { if (e.target === overlay) closeStockTagEditor(); });
  document.body.appendChild(overlay);
  const inp = document.getElementById('stockTagInput');
  if (inp) inp.focus();
}

function closeStockTagEditor() {
  const ov = document.querySelector('.stock-tag-overlay');
  if (ov) ov.remove();
}

function stockTagAddFromInput(symbol) {
  const inp = document.getElementById('stockTagInput');
  if (inp) { const v = inp.value.trim(); if (v) stockTagAdd(symbol, v); inp.value = ''; }
}

function stockTagAdd(symbol, tag) {
  addStockTag(symbol, tag);
  refreshStockTagEditor(symbol);
}

function stockTagRemove(symbol, tag) {
  removeStockTag(symbol, tag);
  refreshStockTagEditor(symbol);
}

// 关闭并重建编辑器（刷新标签列表），同时刷新自选股列表 / sidebar / 详情让标签即时显示
function refreshStockTagEditor(symbol) {
  closeStockTagEditor();
  openStockTagEditor(symbol);
  if (typeof renderStockList === 'function') renderStockList();
  if (typeof renderSidebar === 'function') renderSidebar();
  if (typeof currentStockId !== 'undefined' && currentStockId && typeof renderDetailTags === 'function') {
    const s = (typeof allStocks !== 'undefined' && Array.isArray(allStocks))
      ? allStocks.find(function (x) { return x.id === currentStockId; }) : null;
    if (s) renderDetailTags(s.symbol);
  }
}

// ============= 整体标签管理（统一改名 / 删除） =============
// 统计含某标签的股票数
function countStocksWithTag(tag) {
  tag = String(tag == null ? '' : tag).trim();
  if (!tag) return 0;
  const m = loadStockTagsMap();
  let n = 0;
  Object.keys(m).forEach(function (sym) {
    if ((Array.isArray(m[sym]) ? m[sym] : []).indexOf(tag) >= 0) n++;
  });
  return n;
}

// 遍历所有股票，把某标签重命名为新名（合并去重，保留顺序）
function renameStockTagEverywhere(oldName, newName) {
  oldName = String(oldName == null ? '' : oldName).trim();
  newName = String(newName == null ? '' : newName).trim();
  if (!oldName || !newName || oldName === newName) return false;
  const m = loadStockTagsMap();
  Object.keys(m).forEach(function (sym) {
    const arr = Array.isArray(m[sym]) ? m[sym] : [];
    const out = []; const seen = {};
    arr.forEach(function (t) {
      const tt = (t === oldName) ? newName : t;
      if (tt && !seen[tt]) { seen[tt] = 1; out.push(tt); }
    });
    m[sym] = out;
  });
  saveStockTagsMap(m);
  // 同步词库中的同名标签
  const v = getStockTagVocab();
  const vout = []; const vseen = {};
  v.forEach(function (t) {
    const tt = (t === oldName) ? newName : t;
    if (tt && !vseen[tt]) { vseen[tt] = 1; vout.push(tt); }
  });
  saveStockTagVocab(vout);
  refreshTagViews();
  return true;
}

// 遍历所有股票，删除某标签
function deleteStockTagEverywhere(tag) {
  tag = String(tag == null ? '' : tag).trim();
  if (!tag) return false;
  const m = loadStockTagsMap();
  Object.keys(m).forEach(function (sym) {
    m[sym] = (Array.isArray(m[sym]) ? m[sym] : []).filter(function (t) { return t !== tag; });
  });
  saveStockTagsMap(m);
  removeStockTagVocab(tag);
  refreshTagViews();
  return true;
}

// 统一刷新所有标签视图（列表 / sidebar / 详情 / 已打开的编辑器）
function refreshTagViews() {
  if (typeof renderStockList === 'function') renderStockList();
  if (typeof renderSidebar === 'function') renderSidebar();
  if (typeof currentStockId !== 'undefined' && currentStockId && typeof renderDetailTags === 'function') {
    const s = (typeof allStocks !== 'undefined' && Array.isArray(allStocks))
      ? allStocks.find(function (x) { return x.id === currentStockId; }) : null;
    if (s) renderDetailTags(s.symbol);
  }
}

// ---------- 整体标签管理弹窗（🏷 标签管理） ----------
function openTagManager() {
  const tags = getAllStockTags();
  const overlay = document.createElement('div');
  overlay.className = 'tag-manager-overlay';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-label', '标签管理');

  const rows = tags.map(function (t) {
    const count = countStocksWithTag(t);
    return '<div class="tm-row" data-tag="' + noteEscape(t) + '">' +
      '<span class="tm-name">' + noteEscape(t) + '</span>' +
      '<span class="tm-count">含 ' + count + ' 只</span>' +
      '<span class="tm-actions">' +
        '<input type="text" class="tm-rename-input" placeholder="新名称" value="' + noteEscape(t) + '">' +
        '<button type="button" class="tm-rename-btn" onclick="tmRename(this)">改名</button>' +
        '<button type="button" class="tm-del-btn" onclick="tmDelete(this)">删除</button>' +
      '</span>' +
    '</div>';
  }).join('');

  overlay.innerHTML =
    '<div class="tag-manager-box">' +
      '<div class="tm-head">' +
        '<span>🏷 标签管理（统一改名 / 删除）</span>' +
        '<span class="tm-close" onclick="closeTagManager()">✕</span>' +
      '</div>' +
      '<div class="tm-add">' +
        '<input type="text" id="tmNewTagInput" class="tm-rename-input" placeholder="新标签名称" maxlength="20" ' +
        'onkeydown="if(event.key===\'Enter\'){event.preventDefault();tmAddNew();}">' +
        '<button type="button" class="tm-add-btn" onclick="tmAddNew()">+ 添加新标签</button>' +
      '</div>' +
      (tags.length
        ? '<div class="tm-list">' + rows + '</div>'
        : '<div class="tm-empty">暂无标签。在「自选股」列表或个股详情点 🏷 给股票打标签，或点上方「+ 添加新标签」建立系统标签。</div>') +
      '<div class="tm-foot">' +
        '<span class="tm-hint">改名：该标签在所有股票上同步更新；删除：从所有股票移除该标签（不可恢复，请确认）。</span>' +
        '<button class="back-btn" onclick="closeTagManager()">完成</button>' +
      '</div>' +
    '</div>';

  overlay.addEventListener('click', function (e) { if (e.target === overlay) closeTagManager(); });
  document.body.appendChild(overlay);
}

function closeTagManager() {
  const ov = document.querySelector('.tag-manager-overlay');
  if (ov) ov.remove();
}

// 新增系统标签（写入全局词库，不绑定具体股票；会出现在标签管理 / 笔记已有标签 / 自选股筛选）
function tmAddNew() {
  const inp = document.getElementById('tmNewTagInput');
  if (!inp) return;
  const v = inp.value.trim();
  if (!v) { inp.focus(); return; }
  addStockTagVocab(v);
  closeTagManager();
  openTagManager(); // 重建以反映新标签
}

// 改名：从按钮反查所在行，读取旧名（data-tag）与新名（input）
function tmRename(btn) {
  const row = btn.closest ? btn.closest('.tm-row') : null;
  if (!row) return;
  const oldName = row.getAttribute('data-tag');
  const newName = (row.querySelector('.tm-rename-input').value || '').trim();
  if (!newName || newName === oldName) return;
  if (renameStockTagEverywhere(oldName, newName)) {
    closeTagManager();
    openTagManager(); // 重建以反映新名
  }
}

// 删除：从按钮反查所在行，确认后删除
function tmDelete(btn) {
  const row = btn.closest ? btn.closest('.tm-row') : null;
  if (!row) return;
  const tag = row.getAttribute('data-tag');
  if (typeof confirm === 'function' && !confirm('确认删除标签「' + tag + '」？将从所有股票移除该标签。')) return;
  if (deleteStockTagEverywhere(tag)) {
    closeTagManager();
    openTagManager();
  }
}
