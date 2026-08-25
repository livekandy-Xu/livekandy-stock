#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""事件追踪数据抓取脚本（fetch_events.py）

为「事件追踪」面板提供真实事件数据。覆盖 8 类事件：
  A股（akshare 免费接口）：
    1. 分红送配（含拆股/送转）  stock_fhps_detail_em
    2. 回购                    stock_repurchase_em（市场级，按代码过滤）
    3. 解禁（历史+未来排期）    stock_restricted_release_queue_em
    4. 业绩预告（净利润变动）   stock_yjyg_em（市场级，按代码过滤）
    5. 业绩报表（已披露）       stock_yjbb_em（市场级，按代码过滤）
    6. 高管增减持              stock_ggcg_em（按代码；无数据诚实跳过）
    7. 股东大会                stock_gddh_em（市场级，按代码过滤）
  港股（best-effort，akshare 仅分红有接口）：
    8. 港股分红                stock_hk_dividend_payout_em
       其余港股事件 akshare 无源，诚实缺失（不抓取、不伪造）。

输出：js/events_data.js（原子写），结构：
  const EVENT_DATA = {
    meta: { as_of: "2026-08-10", source: "akshare", note: "..." },
    bySymbol: { "002594.SZ": [ {date,type,title,detail,source,future,extra}, ... ], ... }
  };

事件 schema：
  date   相关日期（YYYY-MM-DD）；未来事件取未来日期
  type   分红送配/回购/解禁/预告/业绩报表/增减持/股东大会/港股分红
  title  一句话标题
  detail 明细（含关键数字）
  source "akshare"
  future true=进入「未来预告&待办」栏（预告/即将除权/回购实施中/未来解禁/未来股东大会）
  extra  结构化字段（如 进度/占比/变动幅度），供前端细化展示

用法：
  python fetch_events.py --all            # 遍历全量宇宙（real_data+extra+user_data 合并，一视同仁）
  python fetch_events.py 002594.SZ        # 单只调试
  python fetch_events.py --all --force    # 强制重抓（清旧）

注意：数据源红线——只用公开免费源（akshare）。任何接口缺失/失败 → 该事件省略，绝不编造。
去代理：本机 HTTP_PROXY/HTTPS_PROXY 会让出站请求失败，脚本开头强制去除。
"""
import sys, os, re, json, argparse, threading
from datetime import datetime, date

# 去代理：本机 HTTP_PROXY/HTTPS_PROXY=127.0.0.1:7897 会让出站请求全部失败
os.environ.pop("HTTP_PROXY", None)
os.environ.pop("HTTPS_PROXY", None)

if sys.platform == "win32":
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

HERE = os.path.dirname(os.path.abspath(__file__))
OUT_PATH = os.path.join(HERE, "js", "events_data.js")

try:
    import akshare as ak
    import pandas as pd
    AK_OK = True
except Exception as e:
    AK_OK = False
    print("WARN akshare 不可用，无法抓取：%s" % e, file=sys.stderr)

sys.path.insert(0, HERE)
from universe import load_full_universe

TODAY = date.today()


def _parse_date(v):
    """把 akshare 返回的日期（字符串 / pd.Timestamp / NaTType / numpy NaT）解析为 date；失败返回 None。

    注意：pd.NaT 是 NaTType（非 pd.Timestamp 实例），且 bool(pd.NaT)==True。
    必须把 pd.isna 提到最前统一拦截，否则 NaT 会漏过 isinstance 判断、以 truthy 身份进入比较抛 TypeError。
    """
    if v is None:
        return None
    try:
        if pd.isna(v):
            return None
    except (TypeError, ValueError):
        pass
    if isinstance(v, pd.Timestamp):
        try:
            return v.date()
        except Exception:
            return None
    if isinstance(v, (datetime, date)):
        return v.date() if isinstance(v, datetime) else v
    s = str(v).strip()
    if not s or s in ("NaT", "nan", "None", "nat"):
        return None
    m = re.match(r"(\d{4})[-/](\d{1,2})[-/](\d{1,2})", s)
    if not m:
        return None
    try:
        return date(int(m.group(1)), int(m.group(2)), int(m.group(3)))
    except Exception:
        return None


def _future(date_obj):
    if date_obj is None or not isinstance(date_obj, date):
        return False
    try:
        return date_obj >= TODAY
    except Exception:
        return False


def _days_left(date_obj):
    if date_obj is None or not isinstance(date_obj, date):
        return None
    try:
        return (date_obj - TODAY).days
    except Exception:
        return None


# --------------------------------------------------------------------------- #
# 各事件类型解析
# --------------------------------------------------------------------------- #
def parse_fhps(r):
    """分红送配明细（含拆股/送转）。返回 0~2 条事件（历史分红 + 未来除权预告）。"""
    out = []
    ann = _parse_date(r.get("最新公告日期"))
    reg = _parse_date(r.get("股权登记日"))
    ex = _parse_date(r.get("除权除息日"))
    dps = r.get("现金分红-现金分红比例")
    zong = r.get("送转股份-送转总比例")
    song = r.get("送转股份-送股比例")
    zhuan = r.get("送转股份-转股比例")
    progress = r.get("方案进度")
    # 构造分红/送转描述
    parts = []
    if dps is not None and pd.notna(dps):
        parts.append("10派%s元" % dps)
    if zong is not None and pd.notna(zong) and float(zong) > 0:
        sg = (song if (song is not None and pd.notna(song)) else 0) or 0
        zg = (zhuan if (zhuan is not None and pd.notna(zhuan)) else 0) or 0
        if float(sg) > 0 or float(zg) > 0:
            parts.append("10送%s转%s" % (sg, zg))
    desc = " ".join(parts) if parts else "分红方案"
    # 历史分红事件（以公告日/预案日为准）
    base_date = ann or reg or ex
    if base_date:
        out.append({
            "date": base_date.isoformat(),
            "type": "分红送配",
            "title": "分红送配（%s）" % (r.get("报告期") or ""),
            "detail": desc + (" · 方案进度：" + str(progress) if progress and pd.notna(progress) else ""),
            "source": "akshare",
            "future": False,
            "extra": {"dps": None if (dps is None or pd.isna(dps)) else float(dps),
                      "split": None if (zong is None or pd.isna(zong)) else float(zong),
                      "progress": None if (progress is None or pd.isna(progress)) else str(progress),
                      "recordDate": None if reg is None else reg.isoformat(),
                      "exDate": None if ex is None else ex.isoformat()}
        })
    # 未来除权除息预告
    if ex and _future(ex) and progress and pd.notna(progress) and "实施" in str(progress):
        out.append({
            "date": ex.isoformat(),
            "type": "除权",
            "title": "即将除权除息（%s）" % desc,
            "detail": "股权登记日 %s · 除权除息日 %s" % (reg.isoformat() if reg else "—", ex.isoformat()),
            "source": "akshare",
            "future": True,
            "extra": {"recordDate": None if reg is None else reg.isoformat(),
                      "exDate": ex.isoformat(), "daysLeft": _days_left(ex)}
        })
    return out


def parse_repurchase(r):
    """回购（市场级，已按代码过滤）。历史预案 + 未来实施中。"""
    out = []
    ann = _parse_date(r.get("最新公告日期"))
    progress = r.get("实施进度")
    plan_lo = r.get("计划回购金额区间-下限")
    plan_hi = r.get("计划回购金额区间-上限")
    done = r.get("已回购金额")
    if ann is None:
        return out
    # 历史：回购预案/进展
    plan_txt = ""
    if plan_hi is not None and pd.notna(plan_hi):
        plan_txt = "计划 %s~%s 万元" % (int(plan_lo) if plan_lo and pd.notna(plan_lo) else "?", int(plan_hi))
    out.append({
        "date": ann.isoformat(),
        "type": "回购",
        "title": "回购（%s）" % (progress if progress and pd.notna(progress) else "公告"),
        "detail": plan_txt + (" · 已回购 %s 万元" % int(done) if done and pd.notna(done) else ""),
        "source": "akshare",
        "future": False,
        "extra": {"progress": None if (progress is None or pd.notna(progress) is False) else str(progress),
                  "planHi": None if (plan_hi is None or pd.notna(plan_hi) is False) else float(plan_hi),
                  "done": None if (done is None or pd.notna(done) is False) else float(done)}
    })
    # 未来：实施中（未完成）→ 进入预告栏
    # 排除集须覆盖 akshare 实际进度串（含字序相反的「完成实施」与「停止实施」），
    # 否则已完成回购会被误标 future=true 污染未来栏。
    _DONE = ("实施完成", "已完成", "完成", "完成实施", "停止实施", "终止实施")
    if progress and pd.notna(progress) and str(progress) not in _DONE:
        out.append({
            "date": ann.isoformat(),
            "type": "回购",
            "title": "回购实施中",
            "detail": (plan_txt + " · 已回购 %s 万元" % int(done)) if (done and pd.notna(done)) else plan_txt,
            "source": "akshare",
            "future": True,
            "extra": {"inProgress": True,
                      "progress": None if (progress is None or pd.notna(progress) is False) else str(progress),
                      "planHi": None if (plan_hi is None or pd.notna(plan_hi) is False) else float(plan_hi),
                      "done": None if (done is None or pd.notna(done) is False) else float(done)}
        })
    return out


def parse_unlock(r):
    """解禁排期（含历史+未来）。解禁时间可为未来。"""
    out = []
    t = _parse_date(r.get("解禁时间"))
    if t is None:
        return out
    qty = r.get("实际解禁数量") or r.get("解禁数量")
    ratio = r.get("占流通市值比例")
    ltype = r.get("限售股类型")
    detail = "解禁 %s 股" % (int(qty) if qty and pd.notna(qty) else "?")
    if ratio is not None and pd.notna(ratio):
        detail += " · 占流通市值 %.2f%%" % float(ratio)
    if ltype and pd.notna(ltype):
        detail += " · %s" % ltype
    out.append({
        "date": t.isoformat(),
        "type": "解禁",
        "title": "限售股解禁" if not _future(t) else "未来解禁",
        "detail": detail,
        "source": "akshare",
        "future": _future(t),
        "extra": {"qty": None if (qty is None or pd.notna(qty) is False) else float(qty),
                  "ratio": None if (ratio is None or pd.notna(ratio) is False) else float(ratio),
                  "lockType": None if (ltype is None or pd.notna(ltype) is False) else str(ltype),
                  "daysLeft": _days_left(t)}
    })
    return out


def parse_yjyg(r):
    """业绩预告（净利润变动）。本质是预告，恒入「未来预告&待办」。"""
    out = []
    ann = _parse_date(r.get("公告日期"))
    if ann is None:
        return out
    ind = r.get("预测指标")
    chg = r.get("业绩变动幅度")
    gtype = r.get("预告类型")
    reason = r.get("业绩变动")
    title = "业绩预告"
    if ind and pd.notna(ind):
        title = "业绩预告（%s）" % ind
    detail = ""
    if chg is not None and pd.notna(chg):
        detail += "变动幅度 %s%%" % chg
    if gtype and pd.notna(gtype):
        detail += " · %s" % gtype
    if reason and pd.notna(reason) and str(reason).strip():
        detail += " · %s" % str(reason)[:40]
    out.append({
        "date": ann.isoformat(),
        "type": "预告",
        "title": title,
        "detail": detail.strip(" ·"),
        "source": "akshare",
        "future": True,
        "extra": {"change": None if (chg is None or pd.notna(chg) is False) else float(chg),
                  "gtype": None if (gtype is None or pd.notna(gtype) is False) else str(gtype)}
    })
    return out


def parse_yjbb(r):
    """业绩报表（已披露）。历史事件。"""
    out = []
    ann = _parse_date(r.get("最新公告日期"))
    if ann is None:
        return out
    yoy = r.get("净利润-同比增长")
    title = "业绩报表披露"
    detail = "净利润同比 %s%%" % yoy if (yoy is not None and pd.notna(yoy)) else "业绩报表"
    out.append({
        "date": ann.isoformat(),
        "type": "业绩报表",
        "title": title,
        "detail": detail,
        "source": "akshare",
        "future": False,
        "extra": {"yoy": None if (yoy is None or pd.notna(yoy) is False) else float(yoy)}
    })
    return out


def parse_ggcg(r):
    """高管/股东增减持（市场级 df）。历史事件。"""
    out = []
    ann = _parse_date(r.get("公告日") or r.get("变动截止日"))
    if ann is None:
        return out
    holder = r.get("股东名称")
    chg = r.get("持股变动信息-增减")
    qty = r.get("持股变动信息-变动数量")
    detail = ""
    if chg is not None and pd.notna(chg):
        detail += str(chg)
    if holder is not None and pd.notna(holder):
        detail += (" · " + str(holder))
    if qty is not None and pd.notna(qty):
        detail += (" · 变动 %s" % qty)
    out.append({
        "date": ann.isoformat(),
        "type": "增减持",
        "title": "股东增减持",
        "detail": detail.strip(" ·"),
        "source": "akshare",
        "future": False,
        "extra": {"holder": None if (holder is None or pd.notna(holder) is False) else str(holder),
                  "chg": None if (chg is None or pd.notna(chg) is False) else str(chg)}
    })
    return out


def parse_gddh(r):
    """股东大会（市场级 df）。未来召开日进入预告栏。"""
    out = []
    t = _parse_date(r.get("召开开始日") or r.get("召开日期"))
    if t is None:
        return out
    name = r.get("股东大会名称") or r.get("决议公告日") or "股东大会"
    out.append({
        "date": t.isoformat(),
        "type": "股东大会",
        "title": "股东大会" if not _future(t) else "未来股东大会",
        "detail": str(name),
        "source": "akshare",
        "future": _future(t),
        "extra": {"daysLeft": _days_left(t)}
    })
    return out


# --------------------------------------------------------------------------- #
# 市场级数据预取（每只股复用）
# --------------------------------------------------------------------------- #
def _fetch_with_timeout(fn, timeout=25, default=None):
    """在子线程跑网络抓取，超时则放弃（返回 default），避免单源挂死拖垮整轮。

    部分 akshare 接口（如 增减持市场级）在当前网络环境下可能长时间挂起，
    必须加超时保护——超时/异常都诚实降级为该接口缺失，不影响其余事件类型。
    """
    box = {"v": default, "done": False, "err": None}

    def _run():
        try:
            box["v"] = fn()
        except Exception as e:  # noqa: BLE001
            box["err"] = e
        box["done"] = True

    t = threading.Thread(target=_run, daemon=True)
    t.start()
    t.join(timeout)
    if not box["done"]:
        return default, "timeout"
    return box["v"], box["err"]


def fetch_market_wide():
    mw = {"repurchase": None, "yjyg": {}, "yjbb": {}, "gddh": None, "ggcg": None}
    if not AK_OK:
        return mw
    # 回购（全市场一次）
    mw["repurchase"], err = _fetch_with_timeout(lambda: ak.stock_repurchase_em())
    if err:
        print("  [warn] 回购市场级失败: %s" % err, file=sys.stderr)
    # 业绩预告 / 业绩报表：近 4 个报告期（覆盖 2025 年报 / 2026Q1 / 2026H1 / 2026Q3 预告）
    periods = ["20251231", "20260331", "20260630", "20260930"]
    for p in periods:
        mw["yjyg"][p], err = _fetch_with_timeout(lambda: ak.stock_yjyg_em(date=p))
        if err:
            print("  [warn] 业绩预告 %s 失败: %s" % (p, err), file=sys.stderr)
        mw["yjbb"][p], err = _fetch_with_timeout(lambda: ak.stock_yjbb_em(date=p))
        if err:
            print("  [warn] 业绩报表 %s 失败: %s" % (p, err), file=sys.stderr)
    # 股东大会（全市场一次）
    mw["gddh"], err = _fetch_with_timeout(lambda: ak.stock_gddh_em())
    if err:
        print("  [warn] 股东大会市场级失败: %s" % err, file=sys.stderr)
    # 高管/股东增减持（全市场一次，symbol='全部'）——该接口当前网络环境可能挂死，靠超时保护
    mw["ggcg"], err = _fetch_with_timeout(lambda: ak.stock_ggcg_em(symbol="全部"))
    if err:
        print("  [warn] 增减持市场级失败/超时: %s（诚实降级，本类事件本批缺失）" % err, file=sys.stderr)
    return mw


def _filter_code(df, code):
    if df is None or (hasattr(df, "empty") and df.empty):
        return []
    # 不同接口列名不同：回购/预告/报表用「股票代码」，股东大会/增减持用「代码」
    for col in ("股票代码", "代码"):
        if col in df.columns:
            return [r for _, r in df.iterrows() if str(r[col]).strip() == code]
    return []


# --------------------------------------------------------------------------- #
# 逐股采集
# --------------------------------------------------------------------------- #
def collect_a(symbol, code, mw):
    events = []
    # 1. 分红送配（含拆股/送转）
    try:
        df = ak.stock_fhps_detail_em(symbol=code)
        for _, r in df.iterrows():
            events += parse_fhps(r)
    except Exception as e:
        print("  [warn] %s 分红送配失败: %s" % (symbol, e), file=sys.stderr)
    # 2. 回购
    for r in _filter_code(mw.get("repurchase"), code):
        events += parse_repurchase(r)
    # 3. 解禁
    try:
        df = ak.stock_restricted_release_queue_em(symbol=code)
        for _, r in df.iterrows():
            events += parse_unlock(r)
    except Exception as e:
        print("  [warn] %s 解禁失败: %s" % (symbol, e), file=sys.stderr)
    # 4. 业绩预告
    for p, df in mw.get("yjyg", {}).items():
        for r in _filter_code(df, code):
            events += parse_yjyg(r)
    # 5. 业绩报表
    for p, df in mw.get("yjbb", {}).items():
        for r in _filter_code(df, code):
            events += parse_yjbb(r)
    # 6. 高管/股东增减持（市场级，按代码过滤）
    for r in _filter_code(mw.get("ggcg"), code):
        events += parse_ggcg(r)
    # 7. 股东大会
    for r in _filter_code(mw.get("gddh"), code):
        events += parse_gddh(r)
    return events


def collect_hk(symbol, code):
    """港股：仅分红有 akshare 接口，其余诚实缺失。"""
    events = []
    try:
        df = ak.stock_hk_dividend_payout_em(symbol=code)
        for _, r in df.iterrows():
            ann = _parse_date(r.get("公告日期") or r.get("除净日"))
            if ann is None:
                continue
            dps = r.get("每股股息") or r.get("股息")
            detail = "每股股息 %s" % dps if dps is not None and pd.notna(dps) else "分红"
            events.append({
                "date": ann.isoformat(),
                "type": "港股分红",
                "title": "港股分红",
                "detail": str(detail),
                "source": "akshare",
                "future": False,
                "extra": {}
            })
    except Exception as e:
        print("  [warn] %s 港股分红失败: %s" % (symbol, e), file=sys.stderr)
    return events


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("symbol", nargs="?", help="单只 symbol 调试（如 002594.SZ）")
    ap.add_argument("--all", action="store_true", help="遍历全量宇宙")
    ap.add_argument("--force", action="store_true", help="强制重抓（清旧）")
    args = ap.parse_args()

    if not AK_OK:
        print("akshare 不可用，退出。", file=sys.stderr)
        sys.exit(2)

    # 载入既有 events_data（--force 时清空）
    by_symbol = {}
    if not args.force and os.path.exists(OUT_PATH):
        try:
            txt = open(OUT_PATH, encoding="utf-8").read()
            # 平衡括号解析 bySymbol 对象（避免贪婪 .* 吞掉外层 } 导致解析失败→破坏性覆盖）
            m = re.search(r'"bySymbol"\s*:\s*\{', txt)
            if m:
                start = m.end() - 1
                depth = 0
                for i in range(start, len(txt)):
                    if txt[i] == '{':
                        depth += 1
                    elif txt[i] == '}':
                        depth -= 1
                        if depth == 0:
                            by_symbol = json.loads(txt[start:i + 1])
                            break
        except Exception:
            by_symbol = {}

    targets = []
    if args.symbol:
        targets = [{"symbol": args.symbol, "name": args.symbol, "market": "hk" if args.symbol.endswith(".HK") else "a", "code": args.symbol.split(".")[0]}]
    else:
        targets = load_full_universe()

    print("抓取事件：%d 只股票" % len(targets))
    mw = fetch_market_wide()

    for u in targets:
        sym = u["symbol"]
        code = u["code"]
        try:
            if u["market"] == "hk":
                evs = collect_hk(sym, code)
            else:
                evs = collect_a(sym, code, mw)
        except Exception as e:
            print("  [err] %s 采集异常: %s" % (sym, e), file=sys.stderr)
            evs = []
        # 去重（同 date+type+title）
        seen = set()
        uniq = []
        for e in evs:
            k = (e["date"], e["type"], e["title"], e["detail"])
            if k in seen:
                continue
            seen.add(k)
            uniq.append(e)
        uniq.sort(key=lambda x: x["date"], reverse=True)
        by_symbol[sym] = uniq
        print("  %s %s -> %d 事件" % (sym, u["name"], len(uniq)))

    # 写出
    as_of = TODAY.isoformat()
    body = {
        "meta": {
            "as_of": as_of,
            "source": "akshare",
            "note": "事件追踪真实数据；A股8类（分红送配含拆股/回购/解禁/业绩预告/业绩报表/增减持/股东大会），港股仅分红（其余源缺）。future=true 进入「未来预告&待办」。"
        },
        "bySymbol": by_symbol
    }
    js = "const EVENT_DATA = " + json.dumps(body, ensure_ascii=False, indent=1) + ";\n"
    tmp = OUT_PATH + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        f.write(js)
    os.replace(tmp, OUT_PATH)
    print("已写出 %s （%d 只股票）" % (OUT_PATH, len(by_symbol)))


if __name__ == "__main__":
    main()
