// js/user_watchlist.js — 用户自选股（持久化种子，受 git 跟踪）
//
// 这些股票由用户在 StockInsight 中添加，固化为源文件以确保换机器 / 清浏览器
// 缓存后依然可见。与默认 16 只一视同仁：展示、分析、面板渲染完全平等，
// 唯一区别仅在于「数据源接口 + 展示币种」（港股 .HK 与 A股 .SZ/.SH 不同）。
//
// 运行时通过 UI 新增的股票仍走 localStorage（按浏览器隔离）；本文件是跨机器
// 的持久化基线。新增/移除个股请编辑本文件，或同步 data_server 的 user_data.json。
// 名称来自离线抓取 / 同花顺导入清单的真实名称，未匹配到时回落为代码（不编造）。

window.USER_WATCHLIST = [
  { "symbol": "000333.SZ", "name": "美的集团", "market": "sz", "is_custom": true },
  { "symbol": "000538.SZ", "name": "云南白药", "market": "sz", "is_custom": true },
  { "symbol": "000725.SZ", "name": "京东方A", "market": "sz", "is_custom": true },
  { "symbol": "000726.SZ", "name": "鲁 泰A", "market": "sz", "is_custom": true },
  { "symbol": "000895.SZ", "name": "双汇发展", "market": "sz", "is_custom": true },
  { "symbol": "002043.SZ", "name": "兔宝宝", "market": "sz", "is_custom": true },
  { "symbol": "002293.SZ", "name": "罗莱生活", "market": "sz", "is_custom": true },
  { "symbol": "002352.SZ", "name": "顺丰控股", "market": "sz", "is_custom": true },
  { "symbol": "002415.SZ", "name": "海康威视", "market": "sz", "is_custom": true },
  { "symbol": "002475.SZ", "name": "立讯精密", "market": "sz", "is_custom": true },
  { "symbol": "002714.SZ", "name": "牧原股份", "market": "sz", "is_custom": true },
  { "symbol": "00700.HK", "name": "腾讯控股", "market": "hk", "is_custom": true },
  { "symbol": "01585.HK", "name": "雅迪控股", "market": "hk", "is_custom": true },
  { "symbol": "02097.HK", "name": "蜜雪集团", "market": "hk", "is_custom": true },
  { "symbol": "03690.HK", "name": "美团-W", "market": "hk", "is_custom": true },
  { "symbol": "06049.HK", "name": "保利物业", "market": "hk", "is_custom": true },
  { "symbol": "09633.HK", "name": "农夫山泉", "market": "hk", "is_custom": true },
  { "symbol": "09863.HK", "name": "零跑汽车", "market": "hk", "is_custom": true },
  { "symbol": "09880.HK", "name": "优必选", "market": "hk", "is_custom": true },
  { "symbol": "09961.HK", "name": "携程集团-S", "market": "hk", "is_custom": true },
  { "symbol": "09992.HK", "name": "泡泡玛特", "market": "hk", "is_custom": true },
  { "symbol": "300750.SZ", "name": "宁德时代", "market": "sz", "is_custom": true },
  { "symbol": "300760.SZ", "name": "迈瑞医疗", "market": "sz", "is_custom": true },
  { "symbol": "600028.SH", "name": "中国石化", "market": "sh", "is_custom": true },
  { "symbol": "600048.SH", "name": "保利发展", "market": "sh", "is_custom": true },
  { "symbol": "600066.SH", "name": "宇通客车", "market": "sh", "is_custom": true },
  { "symbol": "600309.SH", "name": "万华化学", "market": "sh", "is_custom": true },
  { "symbol": "600519.SH", "name": "贵州茅台", "market": "sh", "is_custom": true },
  { "symbol": "600600.SH", "name": "青岛啤酒", "market": "sh", "is_custom": true },
  { "symbol": "600660.SH", "name": "福耀玻璃", "market": "sh", "is_custom": true },
  { "symbol": "600795.SH", "name": "国电电力", "market": "sh", "is_custom": true },
  { "symbol": "600900.SH", "name": "长江电力", "market": "sh", "is_custom": true },
  { "symbol": "600941.SH", "name": "中国移动", "market": "sh", "is_custom": true },
  { "symbol": "600989.SH", "name": "宝丰能源", "market": "sh", "is_custom": true },
  { "symbol": "601012.SH", "name": "隆基绿能", "market": "sh", "is_custom": true },
  { "symbol": "601088.SH", "name": "中国神华", "market": "sh", "is_custom": true },
  { "symbol": "601138.SH", "name": "工业富联", "market": "sh", "is_custom": true },
  { "symbol": "601398.SH", "name": "工商银行", "market": "sh", "is_custom": true },
  { "symbol": "601615.SH", "name": "明阳智能", "market": "sh", "is_custom": true },
  { "symbol": "601668.SH", "name": "中国建筑", "market": "sh", "is_custom": true },
  { "symbol": "601717.SH", "name": "中创智领", "market": "sh", "is_custom": true },
  { "symbol": "601766.SH", "name": "中国中车", "market": "sh", "is_custom": true },
  { "symbol": "601899.SH", "name": "紫金矿业", "market": "sh", "is_custom": true },
  { "symbol": "601919.SH", "name": "中远海控", "market": "sh", "is_custom": true },
  { "symbol": "603288.SH", "name": "海天味业", "market": "sh", "is_custom": true },
  { "symbol": "688017.SH", "name": "绿的谐波", "market": "sh", "is_custom": true },
  { "symbol": "688256.SH", "name": "寒武纪", "market": "sh", "is_custom": true },
  { "symbol": "688981.SH", "name": "中芯国际", "market": "sh", "is_custom": true },
  { "symbol": "689009.SH", "name": "九号公司-WD", "market": "sh", "is_custom": true },
];
