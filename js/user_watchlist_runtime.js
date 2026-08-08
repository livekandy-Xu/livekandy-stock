// js/user_watchlist_runtime.js — 运行时新增自选股（跨机器持久化基线，受 git 跟踪）
//
// 本文件由 data_server.py 自动维护：每次前端保存用户数据（POST /api/save_user_data）时，
// 后端会把「用户在 UI 里新增、且不属于 js/user_watchlist.js 种子」的自选股抽出来写入本文件，
// 并做一次 best-effort 的本地 git commit。于是运行时添加的股票进入版本控制，
// 换机器 / 重新部署 / 清空浏览器 localStorage 之后依然恒在（user_data.json 不入库，会丢）。
//
// 与 js/user_watchlist.js 的种子一视同仁：展示、分析、面板渲染完全平等，
// 唯一区别仅在于「数据源接口 + 展示币种」（港股 .HK 与 A股 .SZ/.SH 不同）。
//
// name 取自前端自选条目 / stockinsight_custom_stocks 中的真实名称；两者都解析不到时
// 如实回落为股票代码本身（绝不编造公司名）。列表按 symbol 升序去重，保证内容稳定。
//
// 可以手工编辑本文件，但下次后端保存用户数据时会以前端自选列表为准整体重写。

window.USER_WATCHLIST_RUNTIME = [];
