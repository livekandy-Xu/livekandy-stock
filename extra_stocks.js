// 自动生成：600585/600036 全量真实数据（行情+分红+K线+财报六关）。
// 由 gen_extra_stocks.py 基于 data_server 抓取函数 + akshare 生成。
// 仅补充两只原样本缺失的股票；合并逻辑按 symbol 去重，完整数据优先。
window.EXTRA_STOCKS = [
  {
    "id": "extra_600585",
    "symbol": "600585.SH",
    "name": "海螺水泥",
    "market": "sh",
    "is_financial": false,
    "currency": "¥",
    "current_price": 17.67,
    "prev_close": 17.55,
    "pe_ttm": 12.0,
    "pb": 0.49,
    "eps_ttm": 1.4725,
    "total_market_cap_yi": 932.46,
    "total_shares_yi": 52.7708,
    "dps_ttm": 0.85,
    "dividend_yield": 4.81,
    "buy_price": 15.02,
    "buy_method": "direct",
    "sell_price": 22.97,
    "sell_method": "direct",
    "dividends": [
      {
        "date": "2026-06-26",
        "dps": 0.61,
        "year": 2026
      },
      {
        "date": "2025-09-23",
        "dps": 0.24,
        "year": 2025
      },
      {
        "date": "2025-06-20",
        "dps": 0.71,
        "year": 2025
      },
      {
        "date": "2024-06-18",
        "dps": 0.96,
        "year": 2024
      },
      {
        "date": "2023-06-13",
        "dps": 1.48,
        "year": 2023
      },
      {
        "date": "2022-06-14",
        "dps": 2.38,
        "year": 2022
      },
      {
        "date": "2021-06-09",
        "dps": 2.12,
        "year": 2021
      }
    ],
    "annual_dividends": {
      "2026": 0.61,
      "2025": 0.95,
      "2024": 0.96,
      "2023": 1.48,
      "2022": 2.38,
      "2021": 2.12,
      "2020": 2.0,
      "2019": 1.69,
      "2018": 1.2,
      "2017": 0.5,
      "2016": 0.43,
      "2015": 0.65,
      "2014": 0.35,
      "2013": 0.25,
      "2012": 0.35,
      "2011": 0.5,
      "2010": 1.0,
      "2009": 0.3,
      "2007": 0.2,
      "2006": 0.07,
      "2005": 0.13,
      "2004": 0.1,
      "2003": 0.05
    },
    "annual_financials": {
      "2023": {
        "revenue": 1411.57,
        "profit": 104.28
      },
      "2024": {
        "revenue": 910.3,
        "profit": 76.96
      },
      "2025": {
        "revenue": 825.32,
        "profit": 81.13
      }
    },
    "sixgate": {
      "gross_margin": 24.16,
      "net_margin": 9.53,
      "revenue_growth": -9.33,
      "profit_growth": 5.42,
      "debt_ratio": 20.42,
      "roe": 4.27,
      "ocf_to_profit": 2.05,
      "fetched_period": "20251231"
    },
    "has_full_data": true
  },
  {
    "id": "extra_600036",
    "symbol": "600036.SH",
    "name": "招商银行",
    "market": "sh",
    "is_financial": true,
    "currency": "¥",
    "current_price": 38.02,
    "prev_close": 37.67,
    "pe_ttm": 6.36,
    "pb": 0.87,
    "eps_ttm": 5.978,
    "total_market_cap_yi": 9588.59,
    "total_shares_yi": 252.1986,
    "dps_ttm": 3.029,
    "dividend_yield": 7.97,
    "buy_price": 32.32,
    "buy_method": "direct",
    "sell_price": 49.43,
    "sell_method": "direct",
    "dividends": [
      {
        "date": "2026-07-04",
        "dps": 1.003,
        "year": 2026
      },
      {
        "date": "2026-01-10",
        "dps": 1.013,
        "year": 2026
      },
      {
        "date": "2025-12-30",
        "dps": 1.013,
        "year": 2025
      },
      {
        "date": "2025-07-04",
        "dps": 2.0,
        "year": 2025
      },
      {
        "date": "2024-07-04",
        "dps": 1.972,
        "year": 2024
      },
      {
        "date": "2023-07-06",
        "dps": 1.738,
        "year": 2023
      },
      {
        "date": "2022-07-08",
        "dps": 1.522,
        "year": 2022
      },
      {
        "date": "2021-07-06",
        "dps": 1.253,
        "year": 2021
      }
    ],
    "annual_dividends": {
      "2026": 2.016,
      "2025": 3.013,
      "2024": 1.972,
      "2023": 1.738,
      "2022": 1.522,
      "2021": 1.253,
      "2020": 1.2,
      "2019": 0.94,
      "2018": 0.84,
      "2017": 0.74,
      "2016": 0.69,
      "2015": 0.67,
      "2014": 0.62,
      "2013": 0.804,
      "2012": 0.42,
      "2011": 0.29,
      "2010": 0.34,
      "2009": 0.3,
      "2008": 0.28,
      "2007": 0.12,
      "2006": 0.3459,
      "2005": 0.5,
      "2004": 0.2,
      "2003": 0.12
    },
    "annual_financials": {
      "2023": {
        "revenue": 3391.23,
        "profit": 1466.02
      },
      "2024": {
        "revenue": 3374.88,
        "profit": 1483.91
      },
      "2025": {
        "revenue": 3375.32,
        "profit": 1501.81
      }
    },
    "sixgate": {
      "gross_margin": 53.11,
      "net_margin": 44.77,
      "revenue_growth": 0.01,
      "profit_growth": 1.21,
      "debt_ratio": 90.2,
      "roe": 13.44,
      "ocf_to_profit": 3.01,
      "fetched_period": "20251231"
    },
    "has_full_data": true
  }
];
