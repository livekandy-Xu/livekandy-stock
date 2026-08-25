# -*- coding: utf-8 -*-
"""真实 git 路径验收：在一次性沙箱仓库里跑 _rt_git_commit / persist_runtime_watchlist，
验证 ①真实提交生效 ②pathspec 不卷入用户已 stage 的其它改动 ③无待提交内容时识别为已最新
④节流欠账能被后续保存补提交。不触碰 StockInsight 真实仓库。用后即删。"""
import json
import os
import shutil
import subprocess
import sys
import tempfile

_d = os.path.dirname(os.path.abspath(__file__))
while _d != os.path.dirname(_d) and not os.path.isfile(os.path.join(_d, "data_server.py")):
    _d = os.path.dirname(_d)
REPO_SRC = _d
sys.path.insert(0, REPO_SRC)
sys.argv = [sys.argv[0]]
import data_server as ds

fails = []


def check(name, cond, extra=""):
    print(("  PASS  " if cond else "  FAIL  ") + name + (("  -> " + str(extra)) if not cond and extra else ""))
    if not cond:
        fails.append(name)


def git(sandbox, *args):
    return subprocess.run(["git"] + list(args), cwd=sandbox, capture_output=True, text=True, encoding="utf-8")


# ---- 搭建一次性 git 仓库 ----
sandbox = tempfile.mkdtemp(prefix="rtwl_git_")
os.makedirs(os.path.join(sandbox, "js"), exist_ok=True)
git(sandbox, "init", "-q")
git(sandbox, "config", "user.email", "qa@example.com")
git(sandbox, "config", "user.name", "QA Harness")
git(sandbox, "config", "commit.gpgsign", "false")
# 种子文件（供 _rt_seed_symbols 解析）+ 一个无关文件（用于 pathspec 隔离验证）
shutil.copy(os.path.join(REPO_SRC, "js", "user_watchlist.js"), os.path.join(sandbox, "js", "user_watchlist.js"))
open(os.path.join(sandbox, "js", "user_watchlist_runtime.js"), "w", encoding="utf-8").write(
    "window.USER_WATCHLIST_RUNTIME = [];\n")
open(os.path.join(sandbox, "unrelated.txt"), "w", encoding="utf-8").write("v1\n")
git(sandbox, "add", "-A")
git(sandbox, "commit", "-qm", "init")

# 让 data_server 指向沙箱
ds.ROOT = sandbox
ds.RUNTIME_WATCHLIST_FILE = os.path.join(sandbox, "js", "user_watchlist_runtime.js")
ds.SEED_WATCHLIST_FILE = os.path.join(sandbox, "js", "user_watchlist.js")
ds._rt_last_content = ""
ds._rt_last_commit_ts = 0.0
ds._rt_pending_commit = False


def commit_count():
    return int(git(sandbox, "rev-list", "--count", "HEAD").stdout.strip())


def head_msg():
    return git(sandbox, "log", "-1", "--pretty=%s").stdout.strip()


base_commits = commit_count()

# 用户在工作区里改了别的文件并 stage —— 自动提交绝不能把它卷进去
open(os.path.join(sandbox, "unrelated.txt"), "w", encoding="utf-8").write("v2-用户正在改\n")
git(sandbox, "add", "unrelated.txt")

watch = [
    {"symbol": "601899.SH", "name": "紫金矿业", "market": "sh", "is_custom": True},   # 种子 → 排除
    {"symbol": "002594.SZ", "name": "比亚迪", "market": "sz", "is_custom": False},    # 内置 → 排除
    {"symbol": "601127.SH", "name": "赛力斯", "market": "sh", "is_custom": True},
    {"symbol": "09888.HK", "is_custom": True},
]
payload = {"state": {"stockinsight_watchlist": json.dumps(watch, ensure_ascii=False)}, "savedAt": 1}

ds.persist_runtime_watchlist(payload)
check("真实 git：产生了一次提交", commit_count() == base_commits + 1, commit_count())
check("提交信息符合约定", head_msg() == "chore: persist runtime watchlist (2 stocks)", head_msg())
files = git(sandbox, "show", "--name-only", "--pretty=", "HEAD").stdout.split()
check("提交只含 runtime 文件（pathspec 隔离生效）", files == ["js/user_watchlist_runtime.js"], files)
staged = git(sandbox, "diff", "--cached", "--name-only").stdout.split()
check("用户已 stage 的其它改动仍留在 index（未被卷走也未被清空）", staged == ["unrelated.txt"], staged)
committed = git(sandbox, "show", "HEAD:js/user_watchlist_runtime.js").stdout
check("提交内容含运行时股", "601127.SH" in committed and "赛力斯" in committed)
check("提交内容不含种子/内置股", "601899.SH" not in committed and "002594.SZ" not in committed)

# 无待提交内容时：应识别为「已是最新」并成功返回，不产生空提交、不刷警告
n_before = commit_count()
ok = ds._rt_git_commit(2)
check("无待提交内容时返回成功", ok is True)
check("无待提交内容时不产生空提交", commit_count() == n_before, commit_count())

# 节流欠账 → 后续相同内容的保存补提交（真实 git 路径）
watch2 = watch + [{"symbol": "600585.SH", "name": "海螺水泥", "market": "sh", "is_custom": True}]
payload2 = {"state": {"stockinsight_watchlist": json.dumps(watch2, ensure_ascii=False)}, "savedAt": 2}
ds.persist_runtime_watchlist(payload2)               # 60s 内 → 只落盘
check("节流窗口内：只落盘不提交", commit_count() == n_before, commit_count())
check("磁盘已含新股（数据不丢）",
      "600585.SH" in open(ds.RUNTIME_WATCHLIST_FILE, encoding="utf-8").read())
ds._rt_last_commit_ts -= 600                          # 模拟 10 分钟后
ds.persist_runtime_watchlist(payload2)                # 内容无变化的一次普通保存
check("节流期过后：相同内容保存补提交欠账", commit_count() == n_before + 1, commit_count())
check("补提交信息含 3 只", head_msg() == "chore: persist runtime watchlist (3 stocks)", head_msg())
check("补提交后工作树对该文件干净",
      git(sandbox, "status", "--porcelain", "--", "js/user_watchlist_runtime.js").stdout.strip() == "")

# 非 git 环境：不抛异常、不影响调用方
ds.ROOT = tempfile.mkdtemp(prefix="rtwl_nogit_")
try:
    ds._rt_git_commit(1)
    check("非 git 目录下提交失败但不抛异常", True)
except Exception as e:
    check("非 git 目录下提交失败但不抛异常", False, e)

shutil.rmtree(sandbox, ignore_errors=True)
print("\n结果: FAIL " + str(len(fails)) + (" -> " + json.dumps(fails, ensure_ascii=False) if fails else ""))
sys.exit(1 if fails else 0)
