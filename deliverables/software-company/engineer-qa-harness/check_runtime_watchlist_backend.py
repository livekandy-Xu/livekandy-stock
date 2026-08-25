# -*- coding: utf-8 -*-
"""临时自检：验证 persist_runtime_watchlist 的抽取 / 写盘 / 去重 / 节流逻辑。
不落真实文件、不触发 git commit（均已 monkeypatch）。用后即删。"""
import json
import os
import sys
import tempfile

# 向上寻找仓库根（含 data_server.py），使脚本放在任意子目录都能运行
_d = os.path.dirname(os.path.abspath(__file__))
while _d != os.path.dirname(_d) and not os.path.isfile(os.path.join(_d, "data_server.py")):
    _d = os.path.dirname(_d)
sys.path.insert(0, _d)
sys.argv = [sys.argv[0]]
import data_server as ds

fails = []


def check(name, cond, extra=""):
    print(("  PASS  " if cond else "  FAIL  ") + name + (("  -> " + str(extra)) if not cond and extra else ""))
    if not cond:
        fails.append(name)


tmpdir = tempfile.mkdtemp(prefix="rtwl_")
ds.RUNTIME_WATCHLIST_FILE = os.path.join(tmpdir, "user_watchlist_runtime.js")
commits = []
ds._rt_git_commit = lambda n: (commits.append(n), True)[1]

seed = ds._rt_seed_symbols()
check("种子解析出 49 只", len(seed) == 49, len(seed))
check("种子包含 00700.HK", "00700.HK" in seed)

# 用真实 user_data.json 快照驱动一次
real = json.load(open(os.path.join(ds.ROOT, "user_data.json"), encoding="utf-8"))
lst_real = ds._collect_runtime_watchlist(real)
check("真实快照：无种子股混入", all(e["symbol"] not in seed for e in lst_real), lst_real[:3])
check("真实快照：无内置非自定义股（is_custom 全 True）", all(e["is_custom"] for e in lst_real))
print("     真实快照运行时新增股数 =", len(lst_real), [e["symbol"] for e in lst_real][:5])

# 构造：1 只运行时新增（带 name）、1 只无 name（走 custom_stocks 兜底）、
# 1 只无处可查（回落代码）、1 只种子股、1 只内置非自定义股、1 只非法 symbol
watch = [
    {"symbol": "601899.SH", "name": "紫金矿业", "market": "sh", "is_custom": True},   # 种子 → 排除
    {"symbol": "002594.SZ", "name": "比亚迪", "market": "sz", "is_custom": False},    # 内置 → 排除
    {"symbol": "603259.SH", "name": "药明康德", "market": "sh", "is_custom": True},   # 新增
    {"symbol": "000001.SZ", "market": "sz", "is_custom": True},                       # 名称走兜底
    {"symbol": "09888.HK", "is_custom": True},                                        # 名称回落代码
    {"symbol": "603259.SH", "name": "药明康德", "market": "sh", "is_custom": True},   # 重复 → 去重
    {"symbol": "BAD.XX", "name": "脏数据", "is_custom": True},                        # 非法 → 丢弃
]
payload = {"state": {
    "stockinsight_watchlist": json.dumps(watch, ensure_ascii=False),
    "stockinsight_custom_stocks": json.dumps({"000001.SZ": {"name": "平安银行", "current_price": 12.3}},
                                             ensure_ascii=False),
}, "savedAt": 1}

got = ds._collect_runtime_watchlist(payload)
syms = [e["symbol"] for e in got]
check("排除种子 + 内置 + 非法，去重后 3 只", syms == ["000001.SZ", "09888.HK", "603259.SH"], syms)
by = {e["symbol"]: e for e in got}
check("名称：条目自带优先", by["603259.SH"]["name"] == "药明康德")
check("名称：custom_stocks 兜底", by["000001.SZ"]["name"] == "平安银行")
check("名称：查不到回落代码本身（不编造）", by["09888.HK"]["name"] == "09888.HK")
check("market：缺省按后缀推导 .HK→hk", by["09888.HK"]["market"] == "hk")
check("market：条目自带优先 .SH→sh", by["603259.SH"]["market"] == "sh")

# 双重 stringify 兼容
payload2 = {"state": {"stockinsight_watchlist": json.dumps(json.dumps(watch, ensure_ascii=False))}}
check("双重 JSON.stringify 兼容", len(ds._collect_runtime_watchlist(payload2)) == 3)
# 扁平形态兼容
check("扁平 state 形态兼容", len(ds._collect_runtime_watchlist(payload["state"])) == 3)
# 缺失 / 损坏 / 空 —— 一律返回 None（无有效信号），上层跳过写盘，绝不清空已固化的基线
check("缺 watchlist 键返回 None", ds._collect_runtime_watchlist({"state": {}}) is None)
check("watchlist 损坏返回 None",
      ds._collect_runtime_watchlist({"state": {"stockinsight_watchlist": "{not-json"}}) is None)
check("watchlist 空列表返回 None", ds._collect_runtime_watchlist({"state": {"stockinsight_watchlist": "[]"}}) is None)
check("非 dict 负载返回 None", ds._collect_runtime_watchlist("nonsense") is None)
# 全为种子/内置（确实没有运行时新增）→ 空列表（有效信号，允许写空）
check("确实无运行时新增 → 空列表（非 None）",
      ds._collect_runtime_watchlist({"state": {"stockinsight_watchlist": json.dumps(watch[:2], ensure_ascii=False)}}) == [])

# 写盘 + 节流
ds.persist_runtime_watchlist(payload)
check("已写出运行时文件", os.path.exists(ds.RUNTIME_WATCHLIST_FILE))
body = open(ds.RUNTIME_WATCHLIST_FILE, encoding="utf-8").read()
check("文件含 window.USER_WATCHLIST_RUNTIME 赋值", "window.USER_WATCHLIST_RUNTIME = [" in body)
check("文件含中文真实名称（未转义）", "药明康德" in body)
check("首次写盘触发一次提交", commits == [3], commits)
ds.persist_runtime_watchlist(payload)
check("内容无变化：不重复提交", commits == [3], commits)
payload3 = {"state": {"stockinsight_watchlist": json.dumps(watch[:3], ensure_ascii=False)}}
ds.persist_runtime_watchlist(payload3)
body3 = open(ds.RUNTIME_WATCHLIST_FILE, encoding="utf-8").read()
check("内容变化：重新落盘", "603259.SH" in body3 and "09888.HK" not in body3)
check("60s 节流窗口内只落盘不提交", commits == [3], commits)
check("无 .tmp 残留", not os.path.exists(ds.RUNTIME_WATCHLIST_FILE + ".tmp"))

# 关键防丢：一次「无有效信号」的保存（如 localStorage 被清空 / 负载损坏）不得清空已固化基线
snapshot = open(ds.RUNTIME_WATCHLIST_FILE, encoding="utf-8").read()
ds.persist_runtime_watchlist({"state": {}})
ds.persist_runtime_watchlist({"state": {"stockinsight_watchlist": "[]"}})
ds.persist_runtime_watchlist({"state": {"stockinsight_watchlist": "{not-json"}})
check("空/损坏负载不覆盖已固化基线",
      open(ds.RUNTIME_WATCHLIST_FILE, encoding="utf-8").read() == snapshot)

# 回归（QA 报告的节流缺陷）：节流窗口内落盘的改动，必须能被「后续重复保存相同内容」补提交，
# 而不是只能等下一次内容变化。此刻 payload3 的改动已落盘但被节流，commits 仍为 [3]。
check("[前置] 存在已落盘未提交的改动", ds._rt_pending_commit is True and commits == [3], commits)
for _ in range(5):
    ds.persist_runtime_watchlist(payload3)          # 重复保存相同内容
check("节流窗口内重复保存：仍不提交", commits == [3], commits)
ds._rt_last_commit_ts -= 600                         # 模拟 10 分钟后
ds.persist_runtime_watchlist(payload3)               # 内容仍无变化
check("节流期过后：相同内容的保存补提交欠下的改动", commits == [3, 1], commits)
check("补提交后 pending 清零", ds._rt_pending_commit is False)
ds.persist_runtime_watchlist(payload3)
check("无欠账时不重复提交", commits == [3, 1], commits)

# 回归：提交失败必须保持 pending，由后续保存自动重试（而非永久丢失提交机会）
ds._rt_git_commit = lambda n: False                  # 模拟 git 失败（非 git 环境 / 钩子拦截）
payload4 = {"state": {"stockinsight_watchlist": json.dumps(watch[:5], ensure_ascii=False)}}
ds._rt_last_commit_ts -= 600
ds.persist_runtime_watchlist(payload4)
check("提交失败后保持 pending", ds._rt_pending_commit is True)
ds._rt_last_commit_ts -= 600
ds._rt_git_commit = lambda n: (commits.append(n), True)[1]   # git 恢复
ds.persist_runtime_watchlist(payload4)               # 内容无变化
check("git 恢复后自动重试并提交成功", commits == [3, 1, 3] and ds._rt_pending_commit is False, commits)
# 失败也节流：避免非 git 环境每次保存都起子进程
ds._rt_git_commit = lambda n: False
payload5 = {"state": {"stockinsight_watchlist": json.dumps(watch[:4], ensure_ascii=False)}}
ds._rt_last_commit_ts -= 600
ds.persist_runtime_watchlist(payload5)               # 一次失败的尝试，记时
attempts = []
ds._rt_git_commit = lambda n: (attempts.append(n), False)[1]
for _ in range(5):
    ds.persist_runtime_watchlist(payload5)
check("提交失败同样受节流约束（不逐次起子进程）", attempts == [], attempts)
ds._rt_git_commit = lambda n: (commits.append(n), True)[1]
ds._rt_pending_commit = False                        # 复位，避免影响后续用例

# git commit 抛异常时不外泄
ds._rt_git_commit = lambda n: (_ for _ in ()).throw(RuntimeError("boom"))
ds._rt_last_commit_ts = 0.0
try:
    ds.persist_runtime_watchlist(payload)
    check("提交异常被吞掉（不影响请求）", True)
except Exception as e:
    check("提交异常被吞掉（不影响请求）", False, e)

# 生成物可被 node 解析（语法有效）
print("  生成文件路径:", ds.RUNTIME_WATCHLIST_FILE)
print("\n结果: FAIL " + str(len(fails)) + (" -> " + json.dumps(fails, ensure_ascii=False) if fails else ""))
sys.exit(1 if fails else 0)
