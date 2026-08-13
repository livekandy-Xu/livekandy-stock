// js_extract.cjs — 从浏览器数据 JS 文件提取目标变量为 JSON（供 Python 迁移脚本调用）。
// 用法: node js_extract.cjs <file> <expr>
//   expr 为变量名(如 QUARTERLY_FINANCIALS)或 window 属性(如 window.NATIONAL_POLICY_DATA)
// 仅本地求值，不发网络请求。
const fs = require('fs');
const vm = require('vm');

const file = process.argv[2];
const expr = process.argv[3];

const code = fs.readFileSync(file, 'utf8');
const sandbox = { window: {}, module: {}, exports: {}, console };
sandbox.globalThis = sandbox;
vm.createContext(sandbox);

// 追加求值表达式：同一脚本作用域内可访问顶层 const/let 变量，window 属性亦可访问。
vm.runInContext(code + "\n;__TARGET__ = (" + expr + ");", sandbox);
process.stdout.write(JSON.stringify(sandbox.__TARGET__));
