"""现金流水源工具：用 akshare 东方财富现金流量表补全 FCF。

被以下两处共用：
  - fetch_cash_flow.py  : 离线批量补全 js/quarterly_financials.js 的现金流字段；
  - data_server.py      : /api/fetch 实时抓取（仅当该股票尚未在离线文件中时）。

设计要点：
  - 新浪单季接口对现金流量表(xjllb)/资产负债表(zcfzb)常返回 result.data=null，
    导致 free_cash_flow_yi 永远是 null（FCF 卡只能显示"不适用"）。
  - 东方财富现金流量表（akshare stock_cash_flow_sheet_by_report_em）数据完整可靠，
    用 经营活动现金流量净额(NETCASH_OPERATE) − 购建长期资产支付的现金(CONSTRUCT_LONG_ASSET)
    计算自由现金流 FCF。
  - 任何异常都返回 {}，绝不中断主流程（前端诚实降级）。
"""
import time


def fetch_cashflow_map(ak_symbol):
    """ak_symbol 形如 'SH601717' / 'SZ002594'。

    返回 {period(str '20251231'): {
            'net_cash_flow_operate_yi', 'net_cash_flow_invest_yi',
            'net_cash_flow_finance_yi', 'capex_yi', 'free_cash_flow_yi'} }。
    单位：亿元（/1e8）。失败时返回 {}。
    """
    try:
        import akshare as ak
    except Exception as e:
        print(f"  [cashflow] akshare 不可用，跳过 {ak_symbol}: {e}")
        return {}
    try:
        df = ak.stock_cash_flow_sheet_by_report_em(symbol=ak_symbol)
    except Exception as e:
        print(f"  [cashflow] akshare 抓取失败 {ak_symbol}: {e}")
        return {}
    if df is None or not hasattr(df, "empty") or df.empty:
        return {}
    out = {}
    try:
        df = df.copy()
        df["RD"] = df["REPORT_DATE"].astype(str).str[:10].str.replace("-", "")
        for _, row in df.iterrows():
            period = str(row.get("RD", ""))
            if len(period) != 8 or not period.isdigit():
                continue

            def _yi(v):
                try:
                    return round(float(v) / 1e8, 2) if v is not None else None
                except Exception:
                    return None

            op_yi = _yi(row.get("NETCASH_OPERATE"))
            inv_yi = _yi(row.get("NETCASH_INVEST"))
            fin_yi = _yi(row.get("NETCASH_FINANCE"))
            capex_yi = _yi(row.get("CONSTRUCT_LONG_ASSET"))
            fcf_yi = (round(op_yi - capex_yi, 2)
                      if (op_yi is not None and capex_yi is not None) else None)
            out[period] = {
                "net_cash_flow_operate_yi": op_yi,
                "net_cash_flow_invest_yi": inv_yi,
                "net_cash_flow_finance_yi": fin_yi,
                "capex_yi": capex_yi,
                "free_cash_flow_yi": fcf_yi,
            }
    except Exception as e:
        print(f"  [cashflow] 解析失败 {ak_symbol}: {e}")
        return {}
    return out
