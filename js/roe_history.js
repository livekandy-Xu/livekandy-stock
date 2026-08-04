// ============= 年度 ROE 历史数据层（由 fetch_roe_history.py 自动生成，前端只读） =============
// 数据源：akshare · stock_financial_analysis_indicator（东方财富·财务分析指标）
// 字段：净资产收益率(%)（年报口径，附加权口径 roeWeighted）；roe 为百分数数值（13.7 表示 13.7%），数组按年份升序。
// 空数组 = 数据源未提供该股 ROE 历史（前端降级为「暂无数据」，绝不伪造占位值）。
const ROE_HISTORY = {
  "meta": {
    "generatedAt": "2026-08-03T21:41:44",
    "source": "akshare · stock_financial_analysis_indicator（东方财富·财务分析指标）",
    "field": "净资产收益率(%)（年报口径，附加权口径 roeWeighted）",
    "caliber": "年报（12-31）口径年度 ROE，百分数",
    "startYear": 2019,
    "maxYears": 8,
    "total": 14,
    "withData": 14,
    "empty": 0,
    "skippedNonA": [
      "09988.HK",
      "01810.HK"
    ],
    "errors": {},
    "degraded": {}
  },
  "bySymbol": {
    "002594.SZ": [
      {
        "year": 2019,
        "roe": 2.84,
        "roeWeighted": 2.62
      },
      {
        "year": 2020,
        "roe": 7.44,
        "roeWeighted": 7.43
      },
      {
        "year": 2021,
        "roe": 3.2,
        "roeWeighted": 3.73
      },
      {
        "year": 2022,
        "roe": 14.97,
        "roeWeighted": 16.14
      },
      {
        "year": 2023,
        "roe": 21.64,
        "roeWeighted": 24.4
      },
      {
        "year": 2024,
        "roe": 21.73,
        "roeWeighted": 26.05
      },
      {
        "year": 2025,
        "roe": 13.24,
        "roeWeighted": 15.31
      }
    ],
    "601318.SH": [
      {
        "year": 2019,
        "roe": 22.19,
        "roeWeighted": 24.35
      },
      {
        "year": 2020,
        "roe": 18.77,
        "roeWeighted": 20.0
      },
      {
        "year": 2021,
        "roe": 12.51,
        "roeWeighted": 13.0
      },
      {
        "year": 2022,
        "roe": 9.76,
        "roeWeighted": 10.1
      },
      {
        "year": 2023,
        "roe": 9.53,
        "roeWeighted": 9.7
      },
      {
        "year": 2024,
        "roe": 13.63,
        "roeWeighted": 13.8
      },
      {
        "year": 2025,
        "roe": 13.47,
        "roeWeighted": 14.0
      }
    ],
    "600887.SH": [
      {
        "year": 2019,
        "roe": 26.53,
        "roeWeighted": 26.38
      },
      {
        "year": 2020,
        "roe": 23.3,
        "roeWeighted": 25.18
      },
      {
        "year": 2021,
        "roe": 18.25,
        "roeWeighted": 25.59
      },
      {
        "year": 2022,
        "roe": 18.76,
        "roeWeighted": 19.23
      },
      {
        "year": 2023,
        "roe": 19.48,
        "roeWeighted": 20.2
      },
      {
        "year": 2024,
        "roe": 15.89,
        "roeWeighted": 15.81
      },
      {
        "year": 2025,
        "roe": 21.16,
        "roeWeighted": 20.87
      }
    ],
    "002027.SZ": [
      {
        "year": 2019,
        "roe": 13.61,
        "roeWeighted": 13.76
      },
      {
        "year": 2020,
        "roe": 23.53,
        "roeWeighted": 26.16
      },
      {
        "year": 2021,
        "roe": 32.99,
        "roeWeighted": 33.13
      },
      {
        "year": 2022,
        "roe": 16.46,
        "roeWeighted": 14.82
      },
      {
        "year": 2023,
        "roe": 27.28,
        "roeWeighted": 28.42
      },
      {
        "year": 2024,
        "roe": 30.28,
        "roeWeighted": 29.91
      },
      {
        "year": 2025,
        "roe": 20.68,
        "roeWeighted": 18.28
      }
    ],
    "603259.SH": [
      {
        "year": 2019,
        "roe": 10.71,
        "roeWeighted": 10.57
      },
      {
        "year": 2020,
        "roe": 9.11,
        "roeWeighted": 12.91
      },
      {
        "year": 2021,
        "roe": 13.24,
        "roeWeighted": 14.05
      },
      {
        "year": 2022,
        "roe": 18.92,
        "roeWeighted": 20.62
      },
      {
        "year": 2023,
        "roe": 17.43,
        "roeWeighted": 18.99
      },
      {
        "year": 2024,
        "roe": 16.12,
        "roeWeighted": 16.78
      },
      {
        "year": 2025,
        "roe": 24.02,
        "roeWeighted": 28.56
      }
    ],
    "600276.SH": [
      {
        "year": 2019,
        "roe": 21.51,
        "roeWeighted": 24.02
      },
      {
        "year": 2020,
        "roe": 20.75,
        "roeWeighted": 22.51
      },
      {
        "year": 2021,
        "roe": 12.94,
        "roeWeighted": 13.96
      },
      {
        "year": 2022,
        "roe": 10.33,
        "roeWeighted": 10.89
      },
      {
        "year": 2023,
        "roe": 10.63,
        "roeWeighted": 10.99
      },
      {
        "year": 2024,
        "roe": 13.92,
        "roeWeighted": 14.73
      },
      {
        "year": 2025,
        "roe": 12.58,
        "roeWeighted": 14.26
      }
    ],
    "300033.SZ": [
      {
        "year": 2019,
        "roe": 22.5,
        "roeWeighted": 24.93
      },
      {
        "year": 2020,
        "roe": 33.0,
        "roeWeighted": 38.37
      },
      {
        "year": 2021,
        "roe": 29.51,
        "roeWeighted": 33.59
      },
      {
        "year": 2022,
        "roe": 23.34,
        "roeWeighted": 25.55
      },
      {
        "year": 2023,
        "roe": 19.16,
        "roeWeighted": 20.19
      },
      {
        "year": 2024,
        "roe": 22.86,
        "roeWeighted": 24.8
      },
      {
        "year": 2025,
        "roe": 33.77,
        "roeWeighted": 38.54
      }
    ],
    "002416.SZ": [
      {
        "year": 2019,
        "roe": 6.94,
        "roeWeighted": 6.98
      },
      {
        "year": 2020,
        "roe": 12.94,
        "roeWeighted": 13.52
      },
      {
        "year": 2021,
        "roe": 15.95,
        "roeWeighted": 16.05
      },
      {
        "year": 2022,
        "roe": 12.33,
        "roeWeighted": 12.65
      },
      {
        "year": 2023,
        "roe": 10.99,
        "roeWeighted": 11.12
      },
      {
        "year": 2024,
        "roe": 9.51,
        "roeWeighted": 9.75
      },
      {
        "year": 2025,
        "roe": 6.39,
        "roeWeighted": 6.3
      }
    ],
    "600133.SH": [
      {
        "year": 2019,
        "roe": 3.81,
        "roeWeighted": 4.03
      },
      {
        "year": 2020,
        "roe": 12.73,
        "roeWeighted": 13.65
      },
      {
        "year": 2021,
        "roe": 8.25,
        "roeWeighted": 9.16
      },
      {
        "year": 2022,
        "roe": 7.82,
        "roeWeighted": 8.66
      },
      {
        "year": 2023,
        "roe": 12.07,
        "roeWeighted": 14.34
      },
      {
        "year": 2024,
        "roe": 5.96,
        "roeWeighted": 5.94
      },
      {
        "year": 2025,
        "roe": 3.03,
        "roeWeighted": 3.09
      }
    ],
    "002327.SZ": [
      {
        "year": 2019,
        "roe": 14.22,
        "roeWeighted": 14.17
      },
      {
        "year": 2020,
        "roe": 14.43,
        "roeWeighted": 14.27
      },
      {
        "year": 2021,
        "roe": 14.75,
        "roeWeighted": 15.73
      },
      {
        "year": 2022,
        "roe": 14.16,
        "roeWeighted": 14.33
      },
      {
        "year": 2023,
        "roe": 14.82,
        "roeWeighted": 15.03
      },
      {
        "year": 2024,
        "roe": 13.93,
        "roeWeighted": 13.12
      },
      {
        "year": 2025,
        "roe": 9.11,
        "roeWeighted": 8.28
      }
    ],
    "002555.SZ": [
      {
        "year": 2019,
        "roe": 30.09,
        "roeWeighted": 32.66
      },
      {
        "year": 2020,
        "roe": 45.73,
        "roeWeighted": 34.84
      },
      {
        "year": 2021,
        "roe": 26.69,
        "roeWeighted": 27.62
      },
      {
        "year": 2022,
        "roe": 24.25,
        "roeWeighted": 25.41
      },
      {
        "year": 2023,
        "roe": 20.92,
        "roeWeighted": 20.83
      },
      {
        "year": 2024,
        "roe": 20.69,
        "roeWeighted": 20.58
      },
      {
        "year": 2025,
        "roe": 21.43,
        "roeWeighted": 21.73
      }
    ],
    "300274.SZ": [
      {
        "year": 2019,
        "roe": 10.39,
        "roeWeighted": 10.93
      },
      {
        "year": 2020,
        "roe": 18.69,
        "roeWeighted": 20.36
      },
      {
        "year": 2021,
        "roe": 10.11,
        "roeWeighted": 13.05
      },
      {
        "year": 2022,
        "roe": 19.25,
        "roeWeighted": 20.95
      },
      {
        "year": 2023,
        "roe": 34.07,
        "roeWeighted": 40.96
      },
      {
        "year": 2024,
        "roe": 29.9,
        "roeWeighted": 33.99
      },
      {
        "year": 2025,
        "roe": 28.88,
        "roeWeighted": 31.26
      }
    ],
    "600585.SH": [
      {
        "year": 2019,
        "roe": 24.46,
        "roeWeighted": 27.03
      },
      {
        "year": 2020,
        "roe": 21.71,
        "roeWeighted": 23.62
      },
      {
        "year": 2021,
        "roe": 18.11,
        "roeWeighted": 19.23
      },
      {
        "year": 2022,
        "roe": 8.53,
        "roeWeighted": 8.5
      },
      {
        "year": 2023,
        "roe": 5.63,
        "roeWeighted": 5.65
      },
      {
        "year": 2024,
        "roe": 4.09,
        "roeWeighted": 4.14
      },
      {
        "year": 2025,
        "roe": 4.22,
        "roeWeighted": 4.27
      }
    ],
    "600036.SH": [
      {
        "year": 2019,
        "roe": 15.19,
        "roeWeighted": 16.84
      },
      {
        "year": 2020,
        "roe": 13.45,
        "roeWeighted": 15.73
      },
      {
        "year": 2021,
        "roe": 13.96,
        "roeWeighted": 16.96
      },
      {
        "year": 2022,
        "roe": 14.6,
        "roeWeighted": 17.06
      },
      {
        "year": 2023,
        "roe": 13.62,
        "roeWeighted": 16.22
      },
      {
        "year": 2024,
        "roe": 12.1,
        "roeWeighted": 14.49
      },
      {
        "year": 2025,
        "roe": 11.8,
        "roeWeighted": 13.44
      }
    ]
  }
};
