# -*- coding: utf-8 -*-
"""
build_westock_hk_finance.py
生成 js/westock_hk_finance.js —— 腾讯自选股(westock) data_finance 港股主要财务指标(按报告期)。

数据诚信说明（重要）：
- 源：腾讯自选股 MCP data_finance（与 akshare/腾讯财经并行的独立港股财务补充源，#154 第二部分）。
- data_finance 实际返回的是"按报告期主要财务指标"聚合包（利润/资产负债/现金流三个 key 内容一致），
  并非逐行原始三表。本文件如实标注为"主要财务指标(按报告期)"，不冒充完整三表。
- 单位：港币（CurrencyType=港币）。数额按源原样保留，不做任何估算/换算。
- 抓取日：2026-08-12。as_of 取各股票最新报告期 EndDate。
- 营收拆分(seg_industry/seg_region) 存原始 JSON 字符串，由前端 JSON.parse 渲染，避免转写误差。
- 仅年报(年度报告)保留营收拆分； interim 仅保留核心指标，拆分置 null（拆分对年报最有意义）。

运行：python build_westock_hk_finance.py
依赖：仅标准库。
"""
import json
import datetime

# 内部代码 -> 报告期列表（按"最新在前"排列；源为 MCP data_finance 落 RAW）
# 每个 period 字段：
#  date, report_type, period_mark, operating_income, revenue_gr1y,
#  profit_parent, np_gr1y, eps, roe, roa, gross_margin, net_margin,
#  currency, info_pub_date, seg_industry(原始JSON或None), seg_region(原始JSON或None)
RAW = {
  "00700.HK": [
    {"date":"2026-03-31","report_type":"第一季报","period_mark":3,
     "operating_income":222501839827.68,"revenue_gr1y":14.059045,
     "profit_parent":65794212407.28,"np_gr1y":26.966967,
     "eps":7.2835,"roe":5.150311,"roa":2.872608,
     "gross_margin":56.635515,"net_margin":30.231398,
     "currency":"港币","info_pub_date":"2026-05-13",
     "seg_industry":None,"seg_region":None},
    {"date":"2025-12-31","report_type":"年度报告","period_mark":12,
     "operating_income":832317704347.02,"revenue_gr1y":16.736284,
     "profit_parent":248933813554.74,"np_gr1y":18.781422,
     "eps":27.4009,"roe":21.375767,"roa":11.908712,
     "gross_margin":56.21337,"net_margin":30.568156,
     "currency":"港币","info_pub_date":"2026-03-18",
     "seg_industry":'[{"Project":"增值服务","Ratio":49.12},{"Project":"营销服务","Ratio":19.28},{"Project":"金融科技及企业服务","Ratio":30.52},{"Project":"其他","Ratio":1.07}]',
     "seg_region":'[{"Project":"中国内地","Ratio":88.08},{"Project":"其他","Ratio":11.92}]'},
  ],
  "01585.HK": [
    {"date":"2025-12-31","report_type":"年度报告","period_mark":12,
     "operating_income":40973667377.152904,"revenue_gr1y":34.377831,
     "profit_parent":3223561245.4025,"np_gr1y":134.612359,
     "eps":1.0606,"roe":30.642275,"roa":10.781866,
     "gross_margin":19.107676,"net_margin":7.867457,
     "currency":"港币","info_pub_date":"2026-03-30",
     "seg_industry":'[{"Project":"电动两轮车及相关配件","Ratio":95.83},{"Project":"电池及电驱动","Ratio":20.17},{"Project":"对销","Ratio":-16.01}]',
     "seg_region":'[{"Project":"中国","Ratio":90},{"Project":"其他地区","Ratio":10}]'},
  ],
  "01810.HK": [
    {"date":"2026-03-31","report_type":"第一季报","period_mark":3,
     "operating_income":112284520907.741296,"revenue_gr1y":-6.895123,
     "profit_parent":5349249660.1152,"np_gr1y":-54.812312,
     "eps":0.2039,"roe":1.795318,"roa":0.950861,
     "gross_margin":21.998955,"net_margin":4.77557,
     "currency":"港币","info_pub_date":"2026-05-26",
     "seg_industry":None,"seg_region":None},
    {"date":"2025-12-31","report_type":"年度报告","period_mark":12,
     "operating_income":506284941793.449408,"revenue_gr1y":28.131176,
     "profit_parent":46105476882.048304,"np_gr1y":80.468714,
     "eps":1.7936,"roe":18.495618,"roa":9.24057,
     "gross_margin":22.263024,"net_margin":9.089799,
     "currency":"港币","info_pub_date":"2026-03-24",
     "seg_industry":'[{"Project":"手机×AIoT-智能手机","Ratio":40.77},{"Project":"手机×AIoT-IoT与生活消费产品","Ratio":26.94},{"Project":"智能电动汽车及AI等创新业务","Ratio":23.2},{"Project":"手机×AIoT-互联网服务","Ratio":8.19},{"Project":"手机×AIoT-其他相关业务","Ratio":0.9}]',
     "seg_region":'[{"Project":"中国大陆","Ratio":66.97},{"Project":"全球其他地区","Ratio":33.03}]'},
  ],
  "02097.HK": [
    {"date":"2025-12-31","report_type":"年度报告","period_mark":12,
     "operating_income":37155867742.652296,"revenue_gr1y":38.579864,
     "profit_parent":6517464156.9989,"np_gr1y":36.040281,
     "eps":17.3269,"roe":30.160375,"roa":23.504773,
     "gross_margin":31.143582,"net_margin":17.661176,
     "currency":"港币","info_pub_date":"2026-03-24",
     "seg_industry":'[{"Project":"商品和设备销售-商品销售","Ratio":93.68},{"Project":"商品和设备销售-设备销售","Ratio":3.95},{"Project":"加盟和相关服务","Ratio":2.37}]',
     "seg_region":None},
  ],
  "03690.HK": [
    {"date":"2026-03-31","report_type":"第一季报","period_mark":3,
     "operating_income":103107657010.145792,"revenue_gr1y":9.928372,
     "profit_parent":-7732503518.6414,"np_gr1y":-170.954648,
     "eps":None,"roe":-4.58838,"roa":-1.934076,
     "gross_margin":28.526345,"net_margin":-7.499275,
     "currency":"港币","info_pub_date":"2026-06-01",
     "seg_industry":None,"seg_region":None},
    {"date":"2025-12-31","report_type":"年度报告","period_mark":12,
     "operating_income":403948921088.2576,"revenue_gr1y":10.806337,
     "profit_parent":-25857504156.5996,"np_gr1y":-166.872297,
     "eps":-4.2515,"roe":-14.621832,"roa":-7.042361,
     "gross_margin":30.42543,"net_margin":-6.400957,
     "currency":"港币","info_pub_date":"2026-03-26",
     "seg_industry":'[{"Project":"核心本地商业","Ratio":71.49},{"Project":"新业务","Ratio":28.51}]',
     "seg_region":None},
  ],
  "06049.HK": [
    {"date":"2025-12-31","report_type":"年度报告","period_mark":12,
     "operating_income":18961125672.418,"revenue_gr1y":7.443554,
     "profit_parent":1715473521.0165,"np_gr1y":7.785534,
     "eps":3.1111,"roe":15.482632,"roa":8.950306,
     "gross_margin":17.430084,"net_margin":9.154798,
     "currency":"港币","info_pub_date":"2026-03-31",
     "seg_industry":'[{"Project":"物业管理服务","Ratio":76.78},{"Project":"社区增值服务","Ratio":13.66},{"Project":"非业主增值服务","Ratio":9.55}]',
     "seg_region":None},
  ],
  "09633.HK": [
    {"date":"2025-12-31","report_type":"年度报告","period_mark":12,
     "operating_income":58183952729.912696,"revenue_gr1y":25.607697,
     "profit_parent":17568559083.0518,"np_gr1y":34.197645,
     "eps":1.5622,"roe":44.723611,"roa":27.12075,
     "gross_margin":60.525866,"net_margin":30.194853,
     "currency":"港币","info_pub_date":"2026-03-24",
     "seg_industry":'[{"Project":"水类产品","Ratio":35.6},{"Project":"即饮茶类产品","Ratio":41.09},{"Project":"功能饮料产品","Ratio":10.96},{"Project":"果汁饮料产品","Ratio":9.85},{"Project":"其他产品","Ratio":2.49}]',
     "seg_region":'[{"Project":"中国内地","Ratio":99},{"Project":"其他地区","Ratio":1}]'},
  ],
  "09863.HK": [
    {"date":"2025-12-31","report_type":"年度报告","period_mark":12,
     "operating_income":71667876857.044208,"revenue_gr1y":106.339202,
     "profit_parent":596080686.6482,"np_gr1y":119.568751,
     "eps":0.4318,"roe":4.49779,"roa":1.081793,
     "gross_margin":14.539908,"net_margin":0.831726,
     "currency":"港币","info_pub_date":"2026-04-29",
     "seg_industry":'[{"Project":"车辆及部件销售","Ratio":95.8},{"Project":"其他销售","Ratio":3.99},{"Project":"提供服务","Ratio":0.21}]',
     "seg_region":'[{"Project":"中国内地","Ratio":91.04},{"Project":"欧洲","Ratio":8.67},{"Project":"其他","Ratio":0.3}]'},
  ],
  "09880.HK": [
    {"date":"2025-12-31","report_type":"年度报告","period_mark":12,
     "operating_income":2215405982.82,"revenue_gr1y":57.16377,
     "profit_parent":-778537894.5543,"np_gr1y":35.834492,
     "eps":-1.7161,"roe":-15.158971,"roa":-9.22349,
     "gross_margin":37.671833,"net_margin":-39.471434,
     "currency":"港币","info_pub_date":"2026-03-31",
     "seg_industry":'[{"Project":"其他行业定制智能机器人及智能机器人解决方案","Ratio":39.32},{"Project":"消费级机器人及其他硬件设备","Ratio":26.13},{"Project":"教育智能机器人及智能机器人解决方案","Ratio":20.64},{"Project":"物流智能机器人及智能机器人解决方案","Ratio":13.68},{"Project":"其他(原材料及备件的销售)","Ratio":0.23}]',
     "seg_region":'[{"Project":"中国内地","Ratio":76.25},{"Project":"中国香港及海外","Ratio":23.75}]'},
  ],
  "09961.HK": [
    {"date":"2026-03-31","report_type":"第一季报","period_mark":3,
     "operating_income":18356645287.68,"revenue_gr1y":22.487802,
     "profit_parent":2830284833.04,"np_gr1y":-38.932154,
     "eps":4.3604,"roe":1.505492,"roa":0.952727,
     "gross_margin":79.45459,"net_margin":15.578727,
     "currency":"港币","info_pub_date":"2026-06-25",
     "seg_industry":None,"seg_region":None},
    {"date":"2025-12-31","report_type":"年度报告","period_mark":12,
     "operating_income":69096122477.729992,"revenue_gr1y":20.061871,
     "profit_parent":36861451101.18,"np_gr1y":100.006903,
     "eps":56.0439,"roe":21.540417,"roa":13.212162,
     "gross_margin":80.576519,"net_margin":53.495489,
     "currency":"港币","info_pub_date":"2026-02-26",
     "seg_industry":'[{"Project":"住宿预订","Ratio":41.75},{"Project":"交通票务","Ratio":35.98},{"Project":"其他","Ratio":10.24},{"Project":"旅游度假","Ratio":7.5},{"Project":"商旅管理","Ratio":4.53}]',
     "seg_region":'[{"Project":"大中华区","Ratio":82.71},{"Project":"其他","Ratio":17.29}]'},
  ],
  "09988.HK": [
    {"date":"2026-03-31","report_type":"年度报告","period_mark":12,
     "operating_income":1159374819943.20,"revenue_gr1y":7.382856,
     "profit_parent":117324876520.32,"np_gr1y":-16.784453,
     "eps":6.4556,"roe":10.220694,"roa":5.6984,
     "gross_margin":39.811072,"net_margin":9.976555,
     "currency":"港币","info_pub_date":"2026-05-13",
     "seg_industry":'[{"Project":"阿里巴巴中国电商集团:电商业务-客户管理","Ratio":33.59},{"Project":"所有其他","Ratio":24.85},{"Project":"云智能集团","Ratio":15.45},{"Project":"阿里国际数字商业集团:国际零售商业","Ratio":11.5},{"Project":"阿里巴巴中国电商集团:电商业务-直营、物流及其他","Ratio":10.31},{"Project":"阿里巴巴中国电商集团:即时零售","Ratio":7.67},{"Project":"阿里巴巴中国电商集团:中国批发商业","Ratio":2.57},{"Project":"阿里国际数字商业集团:国际批发商业","Ratio":2.58},{"Project":"未分摊","Ratio":0.23},{"Project":"分部间抵消","Ratio":-8.75}]',
     "seg_region":None},
    {"date":"2025-12-31","report_type":"第三季报","period_mark":9,
     "operating_income":863898050091.300096,"revenue_gr1y":5.278526,
     "profit_parent":86414162308.47,"np_gr1y":-31.924312,
     "eps":4.794,"roe":7.697134,"roa":4.28359,
     "gross_margin":41.46484,"net_margin":10.076382,
     "currency":"港币","info_pub_date":"2026-03-19",
     "seg_industry":'[{"Project":"阿里巴巴中国电商集团","Ratio":55.36},{"Project":"所有其他","Ratio":24.21},{"Project":"云智能集团","Ratio":14.93},{"Project":"阿里国际数字商业集团","Ratio":13.94},{"Project":"分部间抵消","Ratio":-8.66},{"Project":"未分摊","Ratio":0.22}]',
     "seg_region":None},
  ],
  "09992.HK": [
    {"date":"2025-12-31","report_type":"年度报告","period_mark":12,
     "operating_income":41097464458.1984,"revenue_gr1y":191.90542,
     "profit_parent":14144603693.0793,"np_gr1y":319.087569,
     "eps":10.6397,"roe":78.143619,"roa":54.824725,
     "gross_margin":72.10366,"net_margin":35.053943,
     "currency":"港币","info_pub_date":"2026-03-25",
     "seg_industry":'[{"Project":"零售店销售收益","Ratio":46.48},{"Project":"线上销售收益","Ratio":44.27},{"Project":"批发及其他收益","Ratio":4.69},{"Project":"机器人商店销售收益","Ratio":4.55}]',
     "seg_region":'[{"Project":"中国业务","Ratio":56.17},{"Project":"海外业务","Ratio":43.83}]'},
  ],
}

meta = {
  "source": "腾讯自选股(westock) data_finance —— 港股主要财务指标(按报告期)",
  "fetched_at": "2026-08-12",
  "currency": "港币",
  "note": "腾讯自选股 data_finance 返回的是按报告期主要财务指标聚合包（利润/资产负债/现金流三 key 内容一致），并非逐行原始三表；本文件如实标注为主要财务指标，单位港币，数额按源原样保留，未做任何估算/换算。",
  "coverage": "12 只港股（全量宇宙内港股）",
}

payload = {
  "meta": meta,
  "bySymbol": RAW,
}

js = "// 自动生成 by build_westock_hk_finance.py —— 腾讯自选股(westock) 港股主要财务指标(按报告期)\n"
js += "// 源：westock data_finance；单位：港币；抓取日：2026-08-12。\n"
js += "// 诚信声明：" + meta["note"] + "\n"
js += "window.WESTOCK_HK_FINANCE = " + json.dumps(payload, ensure_ascii=False, indent=2) + ";\n"

with open("js/westock_hk_finance.js", "w", encoding="utf-8") as f:
    f.write(js)

# 自检输出
n_stocks = len(RAW)
n_periods = sum(len(v) for v in RAW.values())
print("OK generated js/westock_hk_finance.js")
print("stocks=%d periods=%d" % (n_stocks, n_periods))
print("sample 00700.HK periods:", [p["date"] for p in RAW["00700.HK"]])
