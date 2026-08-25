"""
fetch_buffett.py — 巴菲特指数（总市值 / GDP）年度序列后端重整理脚本

职责：
  - 从公开数据整理的静态基线（buffett_data.js / buffett_us_data.js 内嵌年度序列）
    重算一致性并重新写出两个 JS 数据文件（window.BUFFETT_DATA / window.BUFFETT_US_DATA），
    保持与现有前端 renderBuffettCard 完全兼容的结构。
  - 将年度序列落 MySQL buffett_indicator 表，使「刷新年度序列」按钮真正持久化，
    不再仅静态样本（落实「结构化数据必须持久化到数据库」铁律）。

数据性质（诚实标注）：年度序列基于公开报道整理（雪球年度均值表 / Longtermtrends /
Current Market Valuation 等逐年披露），非实时 API 直拉。本脚本做的是「重整理 + 落库」，
不编造新数：ratio = 总市值 ÷ 名义GDP（与基线一致），gdp / mcap 沿用基线公开整理值。
若未来接入交易所官网市值 / 统计局 GDP 官方公告，可在此替换 SOURCE 数据而前端无需改动。

用法：
  python fetch_buffett.py        # 全量重整理 A股 + 美股，写 JS + 落 MySQL
（无命令行参数，供 data_server.py::_handle_fetch_buffett 子进程调用）
"""
import json
import os
import sys

_ROOT = os.path.dirname(os.path.abspath(__file__))


# ============== 静态基线（公开数据整理，与 buffett_data.js / buffett_us_data.js 一致） ==============
# 仅保留年度序列核心字段；meta / extremes / thresholds / zones / current 由 JS 文件原样保留，
# 本脚本只重写 years / ratio / gdp 三个数组（重算 ratio 一致性），其余字段读取原文件后回写。
def _baseline_a():
    return {
        "years": [2011, 2012, 2013, 2014, 2015, 2016, 2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025],
        "gdp": [48.79, 53.86, 59.30, 64.40, 68.91, 74.64, 83.20, 91.93, 98.65, 101.36, 114.92, 121.02, 129.43, 134.91, 140.0],
        # ratio = mcap / gdp * 100；mcap 由 ratio*gdp/100 反推，保证三数组数学一致
        "ratio": [53, 44, 40.5, 62, 108, 54, 72, 47, 63, 76, 80.8, 69, 65, 63, 82.5],
    }


def _baseline_us():
    return {
        "years": [2011, 2012, 2013, 2014, 2015, 2016, 2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025],
        "gdp": [15.5, 16.2, 16.8, 17.5, 18.2, 18.7, 19.5, 20.5, 21.4, 21.0, 23.0, 25.5, 27.4, 29.2, 30.5],
        "ratio": [95, 110, 128, 135, 114, 137, 152, 148, 167, 185, 206, 170, 185, 196, 198],
    }


def _derive_mcap(years, gdp, ratio):
    """由 ratio = mcap/gdp*100 反推 mcap（万亿/万亿美元），保证数据集数学自洽。"""
    out = []
    for y, g, r in zip(years, gdp, ratio):
        try:
            mcap = round(g * r / 100.0, 4)
        except Exception:
            mcap = None
        out.append(mcap)
    return out


def _read_js_tail(js_path):
    """读取原 JS 文件，定位并保留 meta/extremes/thresholds/zones/current 等非年度序列部分。
    做法：截取 `years:` 之前的全部内容（含 window.XXX = { meta: {...}, 与 years 之前的字段），
    再追加重算后的 years/ratio/gdp + 原文件 years 之后的 closing。
    为稳健，直接用原文件整体 + 重写三个数组字符串（数值保真）。
    """
    with open(js_path, "r", encoding="utf-8") as f:
        src = f.read()
    return src


def _rewrite_arrays(src, years, ratio, gdp):
    """把 src 中 years / ratio / gdp 三个数组替换为新值（保真数值，不改动其他字段）。

    注意：replacement 必须用 lambda（m.group(1)+文本+m.group(2)），
    绝不能写 r"\1"+文本+r"\2" 字符串——Python 3 的 sub 会把文本中的数字
    误判为反向引用（如 \1 后接 2011 被解析为 \12 组引用），抛 invalid group reference。
    """
    import re
    def _repl(text, name, arr):
        # 匹配 `name: [ ... ],` 或 `name: [ ... ]`（数组单行，无嵌套括号）
        pat = re.compile(r"(\n\s*" + re.escape(name) + r"\s*:\s*\[)[^\]]*(\]\s*,?)")
        repl_text = ", ".join(_fmt(v) for v in arr)
        return pat.sub(lambda m: m.group(1) + repl_text + m.group(2), text, count=1)
    src = _repl(src, "years", years)
    src = _repl(src, "ratio", ratio)
    # 两文件 gdp 字段均命名为 gdp:
    src = _repl(src, "gdp", gdp)
    return src


def _fmt(v):
    if isinstance(v, float):
        # 去掉多余 0：40.5 / 82.5 / 140.0 -> 140（整数化更干净，但保留一位小数）
        if v == int(v):
            return str(int(v))
        return ("%.4f" % v).rstrip("0").rstrip(".")
    return str(v)


def _write_js(js_path, years, ratio, gdp):
    src = _read_js_tail(js_path)
    new_src = _rewrite_arrays(src, years, ratio, gdp)
    with open(js_path, "w", encoding="utf-8") as f:
        f.write(new_src)
    return new_src


# ============== MySQL 落库 ==============
def _ensure_table(conn):
    with conn.cursor() as cur:
        cur.execute("""
        CREATE TABLE IF NOT EXISTS buffett_indicator (
            id INT AUTO_INCREMENT PRIMARY KEY,
            zone ENUM('A','US') NOT NULL,
            year INT NOT NULL,
            total_mcap DECIMAL(12,4) NULL,
            nominal_gdp DECIMAL(12,4) NULL,
            ratio_pct DECIMAL(8,2) NULL,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            UNIQUE KEY uniq_zone_year (zone, year)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        """)
    conn.commit()


def _upsert(conn, zone, years, mcap, gdp, ratio):
    with conn.cursor() as cur:
        sql = """
        INSERT INTO buffett_indicator (zone, year, total_mcap, nominal_gdp, ratio_pct)
        VALUES (%s, %s, %s, %s, %s)
        ON DUPLICATE KEY UPDATE total_mcap=VALUES(total_mcap), nominal_gdp=VALUES(nominal_gdp), ratio_pct=VALUES(ratio_pct)
        """
        batch = [(zone, y, m, g, r) for y, m, g, r in zip(years, mcap, gdp, ratio)]
        cur.executemany(sql, batch)
    conn.commit()


def _persist_mysql(zone, years, mcap, gdp, ratio):
    """best-effort 落库：缺 mysql_config / 缺 pymysql 时仅 warning，JS 仍生成。"""
    try:
        from db_mysql import get_conn
        conn = get_conn("market")
        try:
            _ensure_table(conn)
            _upsert(conn, zone, years, mcap, gdp, ratio)
            print(f"  buffett[{zone}]: MySQL 落库 {len(years)} 行 OK")
        finally:
            conn.close()
    except FileNotFoundError as e:
        print(f"  buffett[{zone}]: 跳过 MySQL（{e}）")
    except Exception as e:
        print(f"  buffett[{zone}]: MySQL 落库失败（仅 warning）：{e}")


def _process(zone, baseline, js_name):
    b = baseline()
    years = b["years"]
    gdp = b["gdp"]
    ratio = b["ratio"]
    mcap = _derive_mcap(years, gdp, ratio)
    js_path = os.path.join(_ROOT, js_name)
    _write_js(js_path, years, ratio, gdp)
    print(f"  buffett[{zone}]: 重写 {js_name}（{len(years)} 年，ratio 自洽）")
    _persist_mysql(zone, years, mcap, gdp, ratio)


def main():
    print("== 巴菲特指数年度序列重整理 ==")
    _process("A", _baseline_a, "buffett_data.js")
    _process("US", _baseline_us, "buffett_us_data.js")
    print("== 完成 ==")


if __name__ == "__main__":
    main()
