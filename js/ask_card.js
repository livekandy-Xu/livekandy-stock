/* =============================================================================
 * js/ask_card.js — FR5「问这个卡」可复用组件
 * -----------------------------------------------------------------------------
 * 设计要点（对齐项目「加法原则 / 不要改变现有功能」铁律）：
 *  - 纯增量：本文件不修改任何现有 render 函数，只在卡片标题「追加」一个按钮，
 *    并在卡片尾部「追加」一个可折叠的内联问答面板。
 *  - 镜像 section_explain.js 的卡片级注入范式（标题 flex + 内联按钮 + 去重）。
 *  - 上下文 = 卡片「已展示」的纯文本（剔除本组件与说明/笔记按钮文字），
 *    随每次提问实时重新序列化，保证数据始终是当前渲染态。
 *  - 后端 /api/llm/ask 已落地（server_fastapi.py）：{question, context, symbol, card}；
 *    system 由后端默认（只能基于【数据上下文】作答，禁止编造）。
 *  - 自包含：组件首次加载时向 <head> 注入一段 <style>，不依赖任何既有 CSS 文件，
 *    因此 prototype.html / data_inventory.html 等页面引入即生效。
 * ============================================================================= */
(function () {
  'use strict';

  var API = '/api/llm/ask';
  var CTX_MAX = 5000;          // 单卡上下文最大字符数（保护 token / 延迟）
  var MAX_TURNS_SHOWN = 50;    // 同一卡内最多保留的对话条数（防止无限膨胀）

  // ---------- 工具 ----------

  function seEscape(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // 当前个股交易代码（用于后端 context 标注 + 日志）。
  // 优先读详情页全局 allStocks / currentStockId；兜底从 URL ?symbol= 取。
  function getSymbol() {
    try {
      if (typeof window !== 'undefined' && window.allStocks && window.currentStockId) {
        var arr = window.allStocks;
        for (var i = 0; i < arr.length; i++) {
          if (arr[i] && arr[i].id === window.currentStockId && arr[i].symbol) return arr[i].symbol;
        }
      }
    } catch (e) {}
    try {
      if (typeof location !== 'undefined') {
        var m = location.search.match(/[?&]symbol=([^&]+)/);
        if (m) return decodeURIComponent(m[1]);
      }
    } catch (e) {}
    return '';
  }

  // 卡片标题文字（作为后端 card 标签）。
  function cardTitle(card) {
    var t = card.querySelector('.panel-card-title, .section-box-title, .section-title, .card-title, h3, h4');
    return t ? (t.textContent || '').replace(/\s+/g, ' ').trim() : '';
  }

  // 序列化卡片已展示文本为上下文；剔除本组件及说明/笔记按钮等注入物。
  function serializeCard(card) {
    var clone;
    try { clone = card.cloneNode(true); } catch (e) { clone = card; }
    var sel = '.ask-card-ui, .ask-card-btn, .ask-card-float, .section-explain-btn, .section-explain-drawer, ' +
      '.note-badge, .note-ui, .note-drawer, .se-drawer-body, script, style';
    var nodes = clone.querySelectorAll(sel);
    for (var i = 0; i < nodes.length; i++) { if (nodes[i] && nodes[i].parentNode) nodes[i].parentNode.removeChild(nodes[i]); }
    var text = (clone.innerText || clone.textContent || '').replace(/\s+/g, ' ').replace(/[ \t]+/g, ' ').trim();
    if (text.length > CTX_MAX) text = text.slice(0, CTX_MAX) + ' …(已截断至 ' + CTX_MAX + ' 字)';
    return text;
  }

  // ---------- 自包含样式注入 ----------
  function injectStyle() {
    if (document.getElementById('ask-card-style')) return;
    var css =
      '.ask-card-btn{margin-left:6px;font-size:11px;line-height:1.4;padding:1px 7px;border:1px solid #b9c4d0;' +
      'background:#f3f6fb;color:#2f5c8f;border-radius:4px;cursor:pointer;white-space:nowrap;vertical-align:middle}' +
      '.ask-card-btn:hover{background:#e3ecf8}' +
      '.ask-card-float{position:absolute;top:8px;right:10px;z-index:5}' +
      '.ask-card-ui{margin-top:8px;border-top:1px dashed #d7dee8;padding-top:8px}' +
      '.ask-card-bar{display:flex;gap:6px;align-items:center}' +
      '.ask-card-input{flex:1;min-width:0;font-size:13px;padding:5px 8px;border:1px solid #cdd6e2;border-radius:5px;' +
      'background:#fff;color:#1f2a37;outline:none}' +
      '.ask-card-input:focus{border-color:#2f7ed8;box-shadow:0 0 0 2px rgba(47,126,216,.15)}' +
      '.ask-card-send{font-size:13px;padding:5px 12px;border:1px solid #2f7ed8;background:#2f7ed8;color:#fff;' +
      'border-radius:5px;cursor:pointer;white-space:nowrap}' +
      '.ask-card-send:disabled{opacity:.55;cursor:default}' +
      '.ask-card-clear{border:1px solid #d0d6de;background:#fff;color:#8a94a3;border-radius:5px;cursor:pointer;' +
      'padding:5px 8px;font-size:12px}' +
      '.ask-card-msgs{margin-top:8px;display:flex;flex-direction:column;gap:6px;max-height:320px;overflow:auto}' +
      '.ask-card-msg{font-size:13px;line-height:1.6;padding:6px 9px;border-radius:7px;white-space:pre-wrap;word-break:break-word}' +
      '.ask-card-msg.user{background:#eaf2ff;color:#16335c;align-self:flex-end;max-width:88%}' +
      '.ask-card-msg.bot{background:#f5f7fa;color:#1f2a37;border:1px solid #e6eaf0;align-self:flex-start;max-width:96%}' +
      '.ask-card-msg.err{background:#fdecec;color:#a12525;border:1px solid #f3c2c2}' +
      '.ask-card-status{margin-top:6px;font-size:12px;color:#7a869a;min-height:16px}' +
      '.ask-card-ctx{margin-top:6px;font-size:12px;color:#5b6675}' +
      '.ask-card-ctx summary{cursor:pointer;color:#2f7ed8;outline:none}' +
      '.ask-card-ctx pre{margin:6px 0 0;max-height:200px;overflow:auto;background:#f3f5f8;padding:8px;border-radius:6px;' +
      'white-space:pre-wrap;word-break:break-word;color:#3a4658;font-size:11.5px;line-height:1.5}' +
      '.ask-card-spin{display:inline-block;width:11px;height:11px;border:2px solid #9fb4cf;border-top-color:#2f7ed8;' +
      'border-radius:50%;animation:askcardspin .7s linear infinite;vertical-align:-1px;margin-right:5px}' +
      '@keyframes askcardspin{to{transform:rotate(360deg)}}';
    var st = document.createElement('style');
    st.id = 'ask-card-style';
    st.textContent = css;
    (document.head || document.documentElement).appendChild(st);
  }

  // ---------- 组件构建 ----------
  function buildUI(card) {
    var ui = document.createElement('div');
    ui.className = 'ask-card-ui';
    ui.style.display = 'none';
    ui.innerHTML =
      '<div class="ask-card-bar">' +
        '<input class="ask-card-input" type="text" placeholder="基于本卡已展示数据提问，例如：主要开支用到哪了？" />' +
        '<button class="ask-card-send" type="button">提问</button>' +
        '<button class="ask-card-clear" type="button" title="清空本卡对话">清空</button>' +
      '</div>' +
      '<div class="ask-card-msgs"></div>' +
      '<details class="ask-card-ctx"><summary>查看引用的数据</summary><pre></pre></details>' +
      '<div class="ask-card-status"></div>';
    card.appendChild(ui);
    return ui;
  }

  function appendButton(card) {
    var titleSel = '.panel-card-title, .section-box-title, .section-title, .card-title, h3, h4';
    var titleEl = card.querySelector(titleSel);
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ask-card-btn';
    btn.textContent = '🤖 问这个卡';
    btn.setAttribute('title', '基于本卡已展示数据向 AI 提问');
    if (titleEl) {
      if (titleEl.classList && !titleEl.classList.contains('has-inline-entries')) {
        titleEl.classList.add('has-inline-entries');
      }
      titleEl.appendChild(btn);
    } else {
      card.style.position = card.style.position || 'relative';
      var wrap = document.createElement('div');
      wrap.className = 'ask-card-float';
      wrap.appendChild(btn);
      card.appendChild(wrap);
    }
    return btn;
  }

  function toggleUI(ui, btn) {
    if (ui.style.display === 'none') {
      ui.style.display = 'block';
      btn.classList.add('ask-card-on');
      var inp = ui.querySelector('.ask-card-input');
      if (inp) inp.focus();
    } else {
      ui.style.display = 'none';
      btn.classList.remove('ask-card-on');
    }
  }

  function addMsg(ui, role, text) {
    var box = ui.querySelector('.ask-card-msgs');
    var d = document.createElement('div');
    d.className = 'ask-card-msg ' + (role === 'user' ? 'user' : (role === 'err' ? 'err' : 'bot'));
    d.textContent = text;
    box.appendChild(d);
    while (box.children.length > MAX_TURNS_SHOWN) box.removeChild(box.firstChild);
    box.scrollTop = box.scrollHeight;
  }

  function doAsk(card, ui) {
    var inp = ui.querySelector('.ask-card-input');
    var send = ui.querySelector('.ask-card-send');
    var status = ui.querySelector('.ask-card-status');
    var q = (inp.value || '').trim();
    if (!q) { inp.focus(); return; }
    addMsg(ui, 'user', q);
    inp.value = '';
    send.disabled = true;
    status.innerHTML = '<span class="ask-card-spin"></span>思考中…（仅基于本卡数据作答）';

    var context = serializeCard(card);
    var ctxPre = ui.querySelector('.ask-card-ctx pre');
    if (ctxPre) ctxPre.textContent = context;

    var payload = {
      question: q,
      context: context,
      symbol: getSymbol(),
      card: cardTitle(card) || '未命名卡片'
    };

    var done = function () { send.disabled = false; };

    fetch(API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }).then(function (r) {
      return r.json().then(function (j) { return { ok: r.ok, j: j }; });
    }).then(function (res) {
      var j = res.j || {};
      if (!res.ok || j.ok !== true) {
        var msg = (j && (j.error || j.text)) ? (j.error || j.text) : ('请求失败（HTTP ' + res.ok + '）');
        addMsg(ui, 'err', '⚠️ ' + msg);
        status.textContent = '出错了，可重试。';
        return;
      }
      var ans = (j.text || '（无返回内容）').trim();
      addMsg(ui, 'bot', ans);
      var meta = [];
      if (j.provider) {
        var ch = '渠道:' + (j.fellBack ? '回退' : '主') + '(' + j.provider + ')';
        meta.push(ch);
      }
      if (j.model) {
        var md = '模型:' + j.model;
        meta.push(md);
      }
      status.textContent = meta.length ? ('已回答 · ' + meta.join(' · ')) : '已回答';
    }).catch(function (err) {
      addMsg(ui, 'err', '⚠️ 网络或后端异常：' + (err && err.message ? err.message : err));
      status.textContent = '网络错误，请确认 data_server 已启动（python server_fastapi.py 8090）。';
    }).then(done, done);
  }

  // 给单个卡片注入按钮 + 面板（幂等）。
  function decorateElement(card) {
    if (!card || card.querySelector('.ask-card-btn')) return;
    var ui = buildUI(card);
    var btn = appendButton(card);
    btn.addEventListener('click', function (e) {
      e.stopPropagation();
      toggleUI(ui, btn);
    });
    ui.querySelector('.ask-card-send').addEventListener('click', function () { doAsk(card, ui); });
    ui.querySelector('.ask-card-clear').addEventListener('click', function () {
      ui.querySelector('.ask-card-msgs').innerHTML = '';
      ui.querySelector('.ask-card-status').textContent = '';
      var cp = ui.querySelector('.ask-card-ctx pre'); if (cp) cp.textContent = '';
    });
    var inp = ui.querySelector('.ask-card-input');
    inp.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); doAsk(card, ui); }
    });
  }

  // ---------- 渲染生命周期钩子（镜像 section_explain 的调用点） ----------

  // 详情页静态盒子（估值/买卖测算/六关/四大师/SOTP/可信度层）——renderDetail 末尾调用。
  function decorateDetailStatic() {
    var root = document.getElementById('mainContent');
    if (!root) return;
    var cards = root.querySelectorAll('.panel-card, .section-box');
    for (var i = 0; i < cards.length; i++) decorateElement(cards[i]);
  }

  // 详情页 Tab（tech / fund / sent）——各 panels_*.js 惰性渲染末尾调用。
  function decorateDetailTab(tab) {
    var pane = document.getElementById('tab-' + tab);
    if (!pane) return;
    var cards = pane.querySelectorAll('.panel-card, .section-box');
    for (var i = 0; i < cards.length; i++) decorateElement(cards[i]);
    // 技术面 holderStructBox 由 fetchHoldersLive 异步回填（重建标题），会清掉已注入按钮；延时补一次。
    if (tab === 'tech') {
      setTimeout(function () {
        var b = document.getElementById('holderStructBox');
        if (b && !b.querySelector('.ask-card-btn')) decorateElement(b);
      }, 600);
    }
  }

  // 暴露全局 API（供各页面在对应渲染点调用）。
  window.AskCard = {
    decorateDetailStatic: decorateDetailStatic,
    decorateDetailTab: decorateDetailTab,
    decorateElement: decorateElement,
    serializeCard: serializeCard,
    getSymbol: getSymbol
  };

  if (typeof document !== 'undefined') injectStyle();
})();
