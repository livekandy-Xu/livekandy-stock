// ============= 首页「宏观经济」· 重点规划逐字对比（十二五→十三五→十四五） =============
// 纯加法扩展：在 js/macro.js 之后加载。本文件只新增全局函数，不改动任何现有逻辑。
// 入口：renderPlanLiteralDiff() —— 由 js/macro.js 的 renderChinaMacro() 调用。
// 依赖：window.NATIONAL_PLANS（plan_data.js）；复用 policy.js 的 escapeHTML()。

// 取数据
function getNationalPlans() {
  return window.NATIONAL_PLANS || [];
}

// 按句切分（保留 、 作为句内并列，不在切分符内）
function planSplitClauses(text) {
  return (text || '').split(/[，；。]/).map(function (s) { return s.trim(); }).filter(function (s) { return s.length; });
}

// 句级 LCS 对齐：返回 A/B 的数组与各自"被保留(matched)"下标集合
function planClauseDiff(aText, bText) {
  const A = planSplitClauses(aText);
  const B = planSplitClauses(bText);
  const n = A.length, m = B.length;
  // DP
  const dp = [];
  for (let i = 0; i <= n; i++) dp.push(new Array(m + 1).fill(0));
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      dp[i][j] = (A[i - 1] === B[j - 1]) ? dp[i - 1][j - 1] + 1 : Math.max(dp[i - 1][j], dp[i][j - 1]);
    }
  }
  const inA = {}, inB = {};
  let i = n, j = m;
  while (i > 0 && j > 0) {
    if (A[i - 1] === B[j - 1]) { inA[i - 1] = true; inB[j - 1] = true; i--; j--; }
    else if (dp[i - 1][j] >= dp[i][j - 1]) i--;
    else j--;
  }
  return { A: A, B: B, inA: inA, inB: inB };
}

// 渲染一段"流"：保留句普通、删除句(旧)/新增句(新)带色
function renderClauseFlow(clauses, matched, kind) {
  return clauses.map(function (c, i) {
    const m = matched[i];
    const cls = m ? 'plan-diff-same' : (kind === 'del' ? 'plan-diff-del' : 'plan-diff-add');
    return '<span class="' + cls + '">' + escapeHTML(c) + '</span>';
  }).join('，') + '。';
}

// 一段"旧→新"的逐字对比
function renderGuidingDiff(a, b, label) {
  const d = planClauseDiff(a.guiding, b.guiding);
  const flowA = renderClauseFlow(d.A, d.inA, 'del');
  const flowB = renderClauseFlow(d.B, d.inB, 'add');
  const dels = d.A.filter(function (c, i) { return !d.inA[i]; });
  const adds = d.B.filter(function (c, j) { return !d.inB[j]; });
  const sameCount = d.A.filter(function (c, i) { return d.inA[i]; }).length;
  let summary = '';
  if (sameCount === 0 && (dels.length || adds.length)) {
    summary += '<div class="plan-diff-note">本段为指导思想的整体重写，无逐句保留（十二五→十三五 换代式重述）。</div>';
  }
  if (dels.length) {
    summary += '<div class="plan-diff-changes"><span class="plan-diff-tag del">删除/弱化</span>' +
      dels.map(function (c) { return '<span class="plan-diff-chip del">' + escapeHTML(c) + '</span>'; }).join('') + '</div>';
  }
  if (adds.length) {
    summary += '<div class="plan-diff-changes"><span class="plan-diff-tag add">新增/强化</span>' +
      adds.map(function (c) { return '<span class="plan-diff-chip add">' + escapeHTML(c) + '</span>'; }).join('') + '</div>';
  }
  return '<div class="plan-diff-block">' +
    '<div class="plan-diff-label">' + escapeHTML(label) + '</div>' +
    '<div class="plan-diff-cols">' +
      '<div class="plan-diff-col"><div class="plan-diff-col-head">' + escapeHTML(a.name) + '（旧）</div><div class="plan-diff-flow">' + flowA + '</div></div>' +
      '<div class="plan-diff-col"><div class="plan-diff-col-head">' + escapeHTML(b.name) + '（新）</div><div class="plan-diff-flow">' + flowB + '</div></div>' +
    '</div>' + summary + '</div>';
}

// 主要指标三规划对比表（数据在第一个规划的 targets，含 v125/v135/v145 三列）
function renderPlanTargetTable(p) {
  const rows = p.targets || [];
  if (!rows.length) return '<div class="placeholder-empty">—</div>';
  let html = '<div class="plan-target-wrap"><table class="eval-table plan-target-table"><thead><tr>' +
    '<th>主要指标</th><th>属性</th><th>十二五<br>2011–15</th><th>十三五<br>2016–20</th><th>十四五<br>2021–25</th>' +
    '</tr></thead><tbody>';
  rows.forEach(function (r) {
    html += '<tr>' +
      '<td><b>' + escapeHTML(r.name) + '</b></td>' +
      '<td>' + escapeHTML(r.attr || '') + '</td>' +
      '<td>' + escapeHTML(r.v125 || '—') + '</td>' +
      '<td>' + escapeHTML(r.v135 || '—') + '</td>' +
      '<td>' + escapeHTML(r.v145 || '—') + '</td>' +
    '</tr>';
  });
  html += '</tbody></table>' +
    '<div class="plan-target-note">数值为各规划《纲要》设定的五年目标，括号内为公开统计实际完成值（来源：发改委总结评估 / 统计局公报）。正式以官方文本为准。</div></div>';
  return html;
}

// ============= 主渲染 =============
function renderPlanLiteralDiff() {
  const plans = getNationalPlans();
  if (!plans.length) return '<div class="placeholder-empty">暂无规划数据</div>';
  const p12 = plans[0], p13 = plans[1], p14 = plans[2];
  let html = '';

  // A) 三规划主要指标对比表
  html += '<div class="cap-sub-label">主要指标跨期对比（2011–2025 · 十五年目标演化）</div>';
  html += renderPlanTargetTable(p12);

  // B) 发展理念 / 主题主线演进
  html += '<div class="cap-sub-label">发展理念 / 主题主线演进</div>';
  html += '<div class="plan-phil-row">' + [p12, p13, p14].map(function (p) {
    return '<div class="plan-phil-card"><div class="plan-phil-name">' + escapeHTML(p.name) + '</div>' +
      '<div class="plan-phil-period">' + escapeHTML(p.period) + '</div>' +
      '<div class="plan-phil-text">' + escapeHTML(p.philosophy) + '</div></div>';
  }).join('') + '</div>';

  // C) 指导思想逐字对比（两段）
  html += '<div class="cap-sub-label">指导思想 · 逐字对比（按句切分，<span class="plan-diff-del">红=删除/弱化</span> · <span class="plan-diff-add">绿=新增/强化</span>）</div>';
  html += renderGuidingDiff(p12, p13, '十二五 → 十三五');
  html += renderGuidingDiff(p13, p14, '十三五 → 十四五');

  // 来源
  html += '<div class="policy-disclaimer">原文来源（gov.cn 受权发布）：' +
    plans.map(function (p) { return escapeHTML(p.name) + '：' + escapeHTML(p.source); }).join(' ｜ ') + '</div>';
  return html;
}
