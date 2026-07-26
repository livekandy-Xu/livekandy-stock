// ============= 个股标签（Stock Tags） =============
// 独立于笔记的「个股级标签」：用于给自选股打分类/状态标签（如 核心仓 / 观察 / 政策受益），
// 在自选股列表中按标签展示与筛选。持久化：localStorage 键 stockinsight_stock_tags → { symbol: [tag,...] }。
// 与笔记标签合并展示：notes.js 的 getTagsForStock / getAllTagsCombined 会同时包含本处标签。

const STOCK_TAG_KEY = 'stockinsight_stock_tags';

function loadStockTagsMap() {
  try {
    const raw = localStorage.getItem(STOCK_TAG_KEY);
    const obj = raw ? JSON.parse(raw) : {};
    return (obj && typeof obj === 'object') ? obj : {};
  } catch (e) { return {}; }
}

function saveStockTagsMap(obj) {
  try { localStorage.setItem(STOCK_TAG_KEY, JSON.stringify(obj || {})); return true; }
  catch (e) { return false; }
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

// 全部出现过的个股直接标签（用于筛选条 / 标签建议）
function getAllStockTags() {
  const m = loadStockTagsMap();
  const seen = {};
  Object.keys(m).forEach(sym => (m[sym] || []).forEach(t => { if (t) seen[t] = 1; }));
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

// 关闭并重建编辑器（刷新标签列表），同时刷新自选股列表让标签即时显示
function refreshStockTagEditor(symbol) {
  closeStockTagEditor();
  openStockTagEditor(symbol);
  if (typeof renderStockList === 'function') renderStockList();
}
