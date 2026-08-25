// js/user_watchlist_runtime.js — 运行时新增自选股（跨机器持久化基线，受 git 跟踪）
//
// 本文件由 data_server.py 自动写入并本地提交：内容为用户在 UI 里新增、且不属于
// js/user_watchlist.js 种子的自选股。与种子一视同仁：展示、分析、面板渲染完全平等，
// 唯一区别仅在于「数据源接口 + 展示币种」（港股 .HK 与 A股 .SZ/.SH 不同）。
// name 取自前端条目 / stockinsight_custom_stocks 的真实名称；解析不到时回落为代码本身。
// 手工编辑有效，但下次后端保存用户数据时会以前端自选列表为准整体重写。

window.USER_WATCHLIST_RUNTIME = [
  {
    "symbol": "002456.SZ",
    "name": "002456.SZ",
    "market": "sz",
    "is_custom": true
  },
  {
    "symbol": "09618.HK",
    "name": "09618.HK",
    "market": "hk",
    "is_custom": true
  },
  {
    "symbol": "600522.SH",
    "name": "600522.SH",
    "market": "sh",
    "is_custom": true
  }
];
