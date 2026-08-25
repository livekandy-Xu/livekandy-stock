// qa_research_track_v5.cjs
// 研报结构化呈现 + 真实原文链接 v5 验证（对应 Eastmoney/Tencent 真实数据源）。
// 在 Node vm 沙箱中加载 research_reports.js + research_track.js，断言：
//   1) 真实 schema 完整性（publishDate / pdfUrl https / targetPrice{value,currency} / eps）
//   2) 渲染产物含「查看研报原文」真链接（A股）、港股诚实标注「脱水·无原文链」
//   3) 渲染产物不含任何 NeoData 残留字样
//   4) 渲染不抛异常
// 用法：node qa/qa_research_track_v5.cjs

const fs = require("fs");
const vm = require("vm");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
let reports = fs.readFileSync(path.join(ROOT, "js/research_reports.js"), "utf8");
reports = reports.replace("const RESEARCH_REPORTS", "var RESEARCH_REPORTS");
const track = fs.readFileSync(path.join(ROOT, "js/research_track.js"), "utf8");

const ctx = {};
vm.createContext(ctx);
vm.runInContext(reports, ctx);
vm.runInContext(track, ctx);

const R = ctx.RESEARCH_REPORTS;
const sym = (n) => ctx.renderResearchTrackCard({ symbol: n, name: n });

let pass = 0, fail = 0;
const fails = [];
function ok(cond, msg) { if (cond) { pass++; } else { fail++; fails.push(msg); } }

// ---- 1) schema 完整性 ----
const dateRe = /^\d{4}-\d{2}-\d{2}$/;
let badDate = 0, badPdf = 0, badTp = 0, aNoEps = 0, aTotal = 0, aWithPdf = 0, hkTotal = 0;
for (const s of Object.keys(R.bySymbol)) {
  const isHK = s.indexOf(".HK") >= 0;
  for (const r of (R.bySymbol[s].reports || [])) {
    if (isHK) hkTotal++; else aTotal++;
    if (!dateRe.test(r.publishDate || "")) badDate++;
    if (r.pdfUrl && !/^https:\/\//.test(r.pdfUrl)) badPdf++;
    if (r.pdfUrl) aWithPdf++;
    if (r.targetPrice) {
      if (typeof r.targetPrice.value !== "number" || !r.targetPrice.currency) badTp++;
    }
    if (!isHK && !r.eps) aNoEps++;
  }
}
ok(badDate === 0, "所有研报 publishDate 应为 YYYY-MM-DD（违规 " + badDate + "）");
ok(badPdf === 0, "所有 pdfUrl 应以 https:// 开头（违规 " + badPdf + "）");
ok(badTp === 0, "所有 targetPrice 应含数值 value + currency（违规 " + badTp + "）");
ok(aNoEps === 0, "所有 A股研报应含 eps 对象（缺 " + aNoEps + "）");

// ---- 2) A股渲染：结构化 + 真实原文链接 ----
let hA = "";
try { hA = sym("002594.SZ"); } catch (e) { ok(false, "A股卡片渲染抛异常：" + e.message); }
ok(hA.indexOf("查看研报原文") >= 0, "A股卡片应含「查看研报原文」真链接");
ok(hA.indexOf("3年EPS") >= 0, "A股卡片应含「3年EPS」行");
ok(hA.indexOf("观察点") >= 0, "A股卡片应含「观察点」行");
ok(hA.indexOf("作者") >= 0, "A股卡片应含「作者」行");
ok(hA.indexOf("真实研报·东方财富") >= 0, "A股来源标签应为「真实研报·东方财富」");
// 真实 PDF 深链应出现在 HTML 中（东财 pdf.dfcfw.com）
ok(/pdf\.dfcfw\.com/.test(hA), "A股卡片应含东方财富真实 PDF 深链(pdf.dfcfw.com)");

// ---- 3) 港股渲染：诚实无原文链 + 腾讯标签 ----
let hH = "";
try { hH = sym("09988.HK"); } catch (e) { ok(false, "港股卡片渲染抛异常：" + e.message); }
ok(hH.indexOf("脱水·无原文链") >= 0, "港股脱水研报应诚实标注「脱水·无原文链」");
ok(hH.indexOf("真实研报·腾讯自选股") >= 0, "港股来源标签应为「真实研报·腾讯自选股」");
ok(hH.indexOf("查看研报原文") < 0, "港股不应出现伪造的「查看研报原文」链接");

// ---- 4) 无 NeoData 残留 ----
ok(hA.indexOf("NeoData") < 0, "A股卡片不得含 NeoData 残留字样");
ok(hH.indexOf("NeoData") < 0, "港股卡片不得含 NeoData 残留字样");

// ---- 5) 全量渲染不抛异常（抽 8 只代表股） ----
const samples = ["002594.SZ", "09988.HK", "00700.HK", "600519.SH", "300274.SZ", "03690.HK", "601012.SH", "01810.HK"]
  .filter((s) => R.bySymbol[s]);
let renderErr = 0;
samples.forEach((s) => { try { sym(s); } catch (e) { renderErr++; fails.push("渲染 " + s + " 异常：" + e.message); } });
ok(renderErr === 0, "代表股批量渲染应零异常（异常 " + renderErr + "）");

// ---- 汇总 ----
console.log("研报结构化呈现 v5 QA");
console.log("  A股研报 " + aTotal + " 篇（含 PDF " + aWithPdf + "）｜港股研报 " + hkTotal + " 篇");
console.log("  PASS " + pass + " / FAIL " + fail);
if (fail) { console.log("  失败项：\n   - " + fails.join("\n   - ")); process.exit(1); }
else { console.log("  ✅ 全部通过"); process.exit(0); }
