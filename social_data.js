// ============= 社媒平台讨论热度 · 真实快照（小红书 / 抖音 / 百度） =============
// 背景：情绪面「热度总览」原仅有 东财真实数据(heat_data.js) + 雪球/股吧样本。
//       按需求补全 小红书 / 抖音 / 百度 三个平台（个股舆论面 spec 3.1）。
//
// ⚠️ 联网核实结论（2026-07-24，决定本文件留空）：
//   1. 百度指数【明确屏蔽金融类关键词】——官方帮助页写明「百度指数暂时不提供有关金融相关的
//      搜索关键词数据」。即即便登录/购买 API，个股搜索指数也取不到。硬阻断。
//   2. 小红书 / 抖音【无免费可脚本化接口】——反爬严重 + 需登录签名；WebSearch 仅能取到
//      全网新闻/股吧讨论（头条、东财股吧等），取不到平台原生的讨论量时序。
//   3. 故三家在「离线原型」中真实可取性为 0，按"不编数据"铁律保持 null → 前端诚实「待接入」。
//
// 若日后有真实来源，按此 schema 填入即可点亮卡片（与 heat_data.js 同模式，标 fetchedAt，非实时）：
// 结构：window.SOCIAL_DATA[symbol] = {
//   xiaohongshu: { discussTrend:[近30天讨论量], bull, bear, heatScore, fetchedAt } | null,  // 小红书
//   douyin:      { discussTrend:[近30天讨论量], bull, bear, heatScore, fetchedAt } | null,  // 抖音
//   baidu:       { discussTrend:[近30天讨论量], bull, bear, heatScore, fetchedAt } | null   // 百度
// }
window.SOCIAL_DATA = {};
