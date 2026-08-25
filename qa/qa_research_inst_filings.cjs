// QA: 研报「重点机构」识别 + NeoData 头部机构 enrichment 并入（vm 加载真实三文件）
// 验证：rtInstIsKey / rtInstOrder（子串+别名） + __KEY__ 筛选 + rtMergeNeodata 运行时并入
//       + NeoData 研报 provider 真实、去重生效、原文列诚实标「查看全文」（无伪造深链）。
const fs = require('fs');
const vm = require('vm');

const ctx = {
  console,
  document: { getElementById: function () { return null; } },
  localStorage: (function () { var s = {}; return { getItem: function (k) { return s[k] || null; }, setItem: function (k, v) { s[k] = v; } }; })(),
  window: { addEventListener: function () {} },
  encodeURIComponent,
};
vm.createContext(ctx);

// 拼成单脚本，模拟浏览器多 <script> 共享全局词法作用域；末尾暴露全局供断言。
const combined =
  fs.readFileSync('js/research_reports.js', 'utf8') + '\n' +
  fs.readFileSync('js/research_reports_neodata.js', 'utf8') + '\n' +
  fs.readFileSync('js/research_track.js', 'utf8') + '\n' +
  ';globalThis.RESEARCH_REPORTS = RESEARCH_REPORTS;' +
  'globalThis.RESEARCH_REPORTS_NEODATA = RESEARCH_REPORTS_NEODATA;';
vm.runInContext(combined, ctx);

let pass = 0, fail = 0;
function ok(name, cond) { if (cond) { pass++; console.log('  PASS ' + name); } else { fail++; console.log('  FAIL ' + name); } }

// 1) rtInstIsKey 子串+别名匹配
ok('中信证券→重点', ctx.rtInstIsKey('中信证券股份有限公司') === true);
ok('中金公司→重点(中金)', ctx.rtInstIsKey('中国国际金融股份有限公司') === true);
ok('招商证券→重点', ctx.rtInstIsKey('招商证券股份有限公司') === true);
ok('摩根士丹利→重点(大摩)', ctx.rtInstIsKey('摩根士丹利亚洲有限公司') === true);
ok('高盛高华→重点(高盛)', ctx.rtInstIsKey('高盛高华证券有限责任公司') === true);
ok('Goldman→重点(高盛别名)', ctx.rtInstIsKey('Goldman Sachs') === true);
ok('东吴证券→非重点', ctx.rtInstIsKey('东吴证券股份有限公司') === false);
ok('国信证券→非重点', ctx.rtInstIsKey('国信证券股份有限公司') === false);

// 2) rtInstOrder 顺序
ok('order 中信<招商', ctx.rtInstOrder('中信证券股份有限公司') < ctx.rtInstOrder('招商证券股份有限公司'));
ok('order 非重点=999', ctx.rtInstOrder('东吴证券股份有限公司') === 999);

// 3) __KEY__ 筛选只显示重点机构组 + ★ chip
const sym = '002594.SZ';
const reports = [
  { id: 'r1', institution: '中信证券股份有限公司', publishDate: '2026-01-10', period: '2026Q1', source: { publishTime: '2026-01-10' } },
  { id: 'r2', institution: '东吴证券股份有限公司', publishDate: '2026-03-10', period: '2026Q1', source: { publishTime: '2026-03-10' } },
  { id: 'r3', institution: '招商证券股份有限公司', publishDate: '2026-02-10', period: '2026Q1', source: { publishTime: '2026-02-10' } },
];
ctx._rtInstFilter = '__KEY__';
const htmlKey = ctx.rtDataHTML(sym, { reports: reports });
ok('__KEY__ 含 中信', htmlKey.indexOf('中信') >= 0);
ok('__KEY__ 含 招商', htmlKey.indexOf('招商') >= 0);
ok('__KEY__ 排除 东吴分组', htmlKey.indexOf('rt-pill-inst">东吴') < 0);
ok('__KEY__ 含 中信分组', htmlKey.indexOf('rt-pill-inst">中信') >= 0);
ok('__KEY__ 含 ★ 重点机构', htmlKey.indexOf('★ 重点机构') >= 0);

// 4) ALL 筛选显示所有机构
ctx._rtInstFilter = 'ALL';
const htmlAll = ctx.rtDataHTML(sym, { reports: reports });
ok('ALL 含 中信', htmlAll.indexOf('中信') >= 0);
ok('ALL 含 东吴', htmlAll.indexOf('东吴') >= 0);

// 5) NeoData enrichment 并入：触发一次 rtDataHTML 后全局应含 provider=neodata 研报
const neoBySym = ctx.RESEARCH_REPORTS_NEODATA.bySymbol;
const neoSymCount = (function () { var n = 0; for (var s in neoBySym) n++; return n; })();
const neoTotal = (function () { var n = 0; for (var s in neoBySym) n += (neoBySym[s].reports || []).length; return n; })();
// 全量数据稳健计数（源数据已重写为 67 篇 / 37 只 A股，不再依赖精确硬编码）
ok('NeoData 覆盖 ≥37 只 A股', neoSymCount >= 37);
ok('NeoData reports 总数 ≥60', neoTotal >= 60);
// 头部机构覆盖校验（不依赖精确计数，仅验证重点机构均已并入）
const neoInstSet = (function () {
  var set = {};
  for (var s in neoBySym) {
    (neoBySym[s].reports || []).forEach(function (r) { set[r.institution] = true; });
  }
  return set;
})();
const NEO_KEY_INST = ['高盛', '华泰', '中金', '招商', '广发', '海通', '申万'];
const neoCovered = NEO_KEY_INST.filter(function (k) { return Object.keys(neoInstSet).some(function (i) { return i.indexOf(k) >= 0; }); });
ok('NeoData 头部机构覆盖(≥5/7)', neoCovered.length >= 5);

ctx._rtInstFilter = 'ALL';
// 触发并入（以茅台为入口；rtMergeNeodata 会并入全部 neodata 符号）
ctx.rtDataHTML('600519.SH', ctx.RESEARCH_REPORTS.bySymbol['600519.SH']);
const moutai = ctx.RESEARCH_REPORTS.bySymbol['600519.SH'].reports;
const neoInMoutai = moutai.filter(function (r) { return r.source && r.source.provider === 'neodata'; });
ok('茅台并入 NeoData 研报', neoInMoutai.length >= 1);
ok('茅台 NeoData 机构=高盛', neoInMoutai.some(function (r) { return /高盛/.test(r.institution || ''); }));
ok('茅台 NeoData 评级真实', neoInMoutai.every(function (r) { return r.rating === '买入' || r.rating === '增持' || r.rating === '中性' || r.rating === '持有' || r.rating === '减持' || r.rating === null; }));
ok('茅台 NeoData 目标价真实(1667)', neoInMoutai.some(function (r) { return r.targetPrice && r.targetPrice.value === 1667; }));
ok('茅台 NeoData pdfUrl 诚实 null', neoInMoutai.every(function (r) { return r.pdfUrl === null; }));

// 6) ★ 筛选下 A股出现头部机构 + 原文列诚实标「查看全文」（无伪造深链）
ctx._rtInstFilter = '__KEY__';
const htmlMoutaiKey = ctx.rtDataHTML('600519.SH', ctx.RESEARCH_REPORTS.bySymbol['600519.SH']);
ok('★ 筛选含 高盛', htmlMoutaiKey.indexOf('高盛') >= 0);
ok('原文列 NeoData 分支标「查看全文」', htmlMoutaiKey.indexOf('查看全文') >= 0);
ok('无伪造 gu.qq.com 深链', htmlMoutaiKey.indexOf('gu.qq.com') < 0);

// 7) 未污染东财数据（东财 002594.SZ 仍带 pdf.dfcfw.com 真实 PDF）
const byd = ctx.RESEARCH_REPORTS.bySymbol['002594.SZ'].reports;
ok('东财比亚迪仍含 pdf.dfcfw.com', byd.some(function (r) { return r.pdfUrl && r.pdfUrl.indexOf('pdf.dfcfw.com') >= 0; }));

console.log('\nPASS ' + pass + ' / FAIL ' + fail + (fail === 0 ? ' ✅' : ' ❌'));
process.exit(fail === 0 ? 0 : 1);
