// js/auth_ui.js — 登录/登出入口 + 管理员用户管理面板（阶段C，加法原则）
// =====================================================================
// 依赖后端（data_server.py 8090）认证接口：
//   GET  /api/auth/me            当前登录用户（401=未登录）
//   POST /api/auth/logout        登出（清会话 Cookie）
//   GET  /api/admin/users        用户列表（仅 admin）
//   POST /api/admin/create       创建用户（仅 admin）
//   POST /api/admin/disable      停用/启用用户（仅 admin；body.action=enable 为启用）
//
// 行为：
//   - 已登录 → sidebar #dataMetaBadge 上方注入「👤 {username} ({role}) ｜ 登出」
//   - 未登录 → 注入「🔑 登录」按钮（跳 login.html?next=prototype.html）
//   - role=admin → .add-stock-box 下方注入「🛠 用户管理」折叠面板（列表/建号/停用/启用）
//   - 暴露 window.refreshAuthUI() 供管理面板操作后刷新；不改变任何现有功能。
(function () {
  'use strict';

  // ---- 工具 ----
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function apiJSON(url, opts) {
    opts = opts || {};
    var headers = Object.assign({}, opts.headers || {});
    if (opts.body) headers['Content-Type'] = 'application/json';
    return fetch(url, {
      method: opts.method || 'GET',
      headers: headers,
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      credentials: 'same-origin'
    }).then(function (r) {
      return r.json().catch(function () { return { ok: false, error: '响应解析失败' }; });
    }).catch(function (e) {
      return { ok: false, error: '网络错误: ' + (e && e.message ? e.message : e) };
    });
  }

  function clearLocalStorage() {
    // 完全弃用 localStorage 后，登出仅清内存态 stateStore 的应用键；
    // 服务端会话由后端 Cookie 管理，本地无需清理其他页面存储。
    try {
      if (typeof stateClearApp === 'function') stateClearApp();
    } catch (e) { /* 忽略：内存态清理异常 */ }
  }

  // ---- C1: 登录/登出入口 ----
  function injectAuthBar(user) {
    var host = document.querySelector('.sidebar');
    var badge = document.getElementById('dataMetaBadge');
    if (!host || !badge) return;
    var old = document.getElementById('authBar');
    if (old) old.remove();

    var bar = document.createElement('div');
    bar.id = 'authBar';
    bar.style.cssText = 'display:flex;align-items:center;justify-content:space-between;' +
      'padding:8px 20px;font-size:12px;color:#9aa0a6;border-bottom:1px solid #2a2a4e;';

    if (user) {
      var span = document.createElement('span');
      span.innerHTML = '👤 ' + esc(user.username) + ' (' + esc(user.role) + ')';
      var a = document.createElement('a');
      a.href = 'javascript:void(0)';
      a.textContent = '登出';
      a.title = '退出登录并清空本地缓存';
      a.style.cssText = 'color:#7aa2f7;cursor:pointer;margin-left:8px;text-decoration:none;';
      a.addEventListener('click', doLogout);
      bar.appendChild(span);
      bar.appendChild(a);
    } else {
      var a2 = document.createElement('a');
      a2.href = 'login.html?next=prototype.html';
      a2.textContent = '🔑 登录';
      a2.style.cssText = 'color:#7aa2f7;text-decoration:none;font-weight:600;';
      bar.appendChild(a2);
    }
    host.insertBefore(bar, badge);
  }

  function doLogout() {
    apiJSON('/api/auth/logout', { method: 'POST', body: {} }).then(function () {
      clearLocalStorage();
      location.reload();
    });
  }

  // ---- C2: 管理员用户管理面板（仅 role=admin 注入） ----
  function injectAdminPanel() {
    var host = document.querySelector('.add-stock-box');
    if (!host) return;
    var old = document.getElementById('adminPanel');
    if (old) old.remove();

    var panel = document.createElement('div');
    panel.id = 'adminPanel';
    panel.style.cssText = 'padding:12px 20px;border-top:1px solid #2a2a4e;font-size:12px;color:#ccc;';

    var toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.textContent = '🛠 用户管理';
    toggle.style.cssText = 'width:100%;padding:6px 0;background:#2F5C8F;color:#fff;border:0;' +
      'border-radius:6px;cursor:pointer;font-size:12px;';
    var body = document.createElement('div');
    body.id = 'adminPanelBody';
    body.style.cssText = 'display:none;margin-top:8px;';
    toggle.addEventListener('click', function () {
      var showing = body.style.display !== 'none';
      body.style.display = showing ? 'none' : 'block';
      if (!showing) loadUsers();
    });
    panel.appendChild(toggle);
    panel.appendChild(body);
    host.parentNode.insertBefore(panel, host.nextSibling);
  }

  function loadUsers() {
    var body = document.getElementById('adminPanelBody');
    if (!body) return;
    body.innerHTML = '<div style="color:#888;">加载中…</div>';
    apiJSON('/api/admin/users').then(function (res) {
      if (!res || !res.ok) {
        body.innerHTML = '<div style="color:#ff8a8a;">' + esc((res && res.error) || '加载失败') + '</div>';
        return;
      }
      renderUsers(body, res.users || []);
    });
  }

  function renderUsers(body, users) {
    var rows = '';
    users.forEach(function (u) {
      var active = u.status === 'active';
      var statusHtml = active
        ? '<span style="color:#7ee787;">启用</span>'
        : '<span style="color:#ff8a8a;">停用</span>';
      var act = active ? 'disable' : 'enable';
      var btnText = active ? '停用' : '启用';
      rows += '<tr style="border-top:1px solid #2a2a4e;">'
        + '<td style="padding:6px 4px;" title="创建于 ' + esc(u.created_at || '') + '">' + esc(u.username) + '</td>'
        + '<td style="padding:6px 4px;">' + esc(u.role) + '</td>'
        + '<td style="padding:6px 4px;">' + statusHtml + '</td>'
        + '<td style="padding:6px 4px;"><button data-act="' + act + '" data-user="' + esc(u.username) + '" '
        + 'style="padding:3px 10px;background:#2a3a4d;color:#e6edf3;border:1px solid #3a4a5d;border-radius:5px;cursor:pointer;font-size:11px;">'
        + btnText + '</button></td></tr>';
    });
    var html = '<div style="color:#9aa0a6;margin-bottom:4px;">用户列表 (' + users.length + ')</div>'
      + '<table style="width:100%;border-collapse:collapse;font-size:12px;">'
      + '<tr style="color:#9aa0a6;text-align:left;"><th style="padding:4px;">用户名</th><th>角色</th><th>状态</th><th>操作</th></tr>'
      + rows + '</table>'
      + '<div style="margin-top:10px;border-top:1px solid #2a2a4e;padding-top:8px;">'
      + '<div style="color:#9aa0a6;margin-bottom:6px;">创建用户</div>'
      + '<input id="adminNewUser" placeholder="用户名" style="width:100%;box-sizing:border-box;padding:6px;margin-bottom:6px;background:#0f1722;color:#e6edf3;border:1px solid #2b3a4d;border-radius:6px;font-size:12px;">'
      + '<input id="adminNewPass" type="password" placeholder="密码（至少6位）" style="width:100%;box-sizing:border-box;padding:6px;margin-bottom:6px;background:#0f1722;color:#e6edf3;border:1px solid #2b3a4d;border-radius:6px;font-size:12px;">'
      + '<input id="adminNewEmail" placeholder="邮箱（可选）" style="width:100%;box-sizing:border-box;padding:6px;margin-bottom:6px;background:#0f1722;color:#e6edf3;border:1px solid #2b3a4d;border-radius:6px;font-size:12px;">'
      + '<button id="adminCreateBtn" style="width:100%;padding:6px 0;background:#2F5C8F;color:#fff;border:0;border-radius:6px;cursor:pointer;font-size:12px;">创建</button>'
      + '<div id="adminMsg" style="margin-top:6px;color:#ff8a8a;min-height:14px;font-size:11px;"></div>'
      + '</div>';
    body.innerHTML = html;

    // 停用/启用
    var btns = body.querySelectorAll('button[data-act]');
    for (var i = 0; i < btns.length; i++) {
      btns[i].addEventListener('click', function () {
        var username = this.getAttribute('data-user');
        var action = this.getAttribute('data-act');
        if (!username) return;
        this.disabled = true;
        apiJSON('/api/admin/disable', { method: 'POST', body: { username: username, action: action } })
          .then(function (res) {
            var msg = document.getElementById('adminMsg');
            if (msg) {
              msg.style.color = (res && res.ok) ? '#7ee787' : '#ff8a8a';
              msg.textContent = (res && res.error) ? res.error : (action === 'enable' ? '已启用 ' + username : '已停用 ' + username);
            }
            loadUsers();       // 刷新列表
            refreshAuthUI();   // 刷新顶部登录态（如停用的是自己则登出态）
          });
      });
    }
    // 创建用户
    var createBtn = document.getElementById('adminCreateBtn');
    if (createBtn) {
      createBtn.addEventListener('click', function () {
        var u = document.getElementById('adminNewUser');
        var p = document.getElementById('adminNewPass');
        var e = document.getElementById('adminNewEmail');
        var msg = document.getElementById('adminMsg');
        var username = u ? u.value.trim() : '';
        var password = p ? p.value : '';
        if (!username || password.length < 6) {
          if (msg) { msg.style.color = '#ff8a8a'; msg.textContent = '用户名必填，密码至少6位'; }
          return;
        }
        this.disabled = true;
        apiJSON('/api/admin/create', {
          method: 'POST',
          body: { username: username, password: password, email: e ? e.value.trim() : '' }
        }).then(function (res) {
          if (msg) {
            msg.style.color = (res && res.ok) ? '#7ee787' : '#ff8a8a';
            msg.textContent = (res && res.error) ? res.error : '已创建 ' + username;
          }
          if (res && res.ok) {
            if (u) u.value = '';
            if (p) p.value = '';
            if (e) e.value = '';
          }
          loadUsers();
        }).finally(function () {
          createBtn.disabled = false;
        });
      });
    }
  }

  // ---- 入口：查询登录态并注入 UI ----
  function init() {
    apiJSON('/api/auth/me').then(function (res) {
      var user = (res && res.ok) ? res : null;
      injectAuthBar(user);
      // 管理员才注入管理面板；普通用户/未登录不暴露入口
      if (user && user.role === 'admin') {
        injectAdminPanel();
      } else {
        var oldPanel = document.getElementById('adminPanel');
        if (oldPanel) oldPanel.remove();
      }
    });
  }

  function refreshAuthUI() {
    init();
  }

  window.refreshAuthUI = refreshAuthUI;

  // 提前调用 /api/auth/me：auth_ui.js 在 body 末尾同步执行，此时 .sidebar 与 #dataMetaBadge
  // 已解析就绪，直接立即发起登录态查询——不必等 DOMContentLoaded（66 个 defer 脚本执行完才触发），
  // 让登录态在 defer 数据加载期间并行返回，登录/登出入口更早注入。
  init();
})();
