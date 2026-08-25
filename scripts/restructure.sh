#!/usr/bin/env bash
# =============================================================================
# restructure.sh — StockInsight 目录重组迁移脚本
#
# 把「根目录散文件」重组为五大顶层分区：
#   frontend/  js/(68 vanilla 脚本) + src/(React 脚手架) + 页面 html + css + 根数据 *.js
#   backend/   data_server.py + server_fastapi.py + 全部根 *.py + server/ + py-backend/
#              + requirements.txt + 新增 _paths.py
#   data/      6GB 已 gitignore —— 原样留在仓库根，本脚本绝不触碰
#   product/   PRD_*.md + docs/ + deliverables/ + plans/ + overview/CONVENTIONS/DEVELOPMENT
#   qa/        原 qa/ 扩编，接收根散落 qa_*.cjs + qa_arb_test.mjs + qa_*_report.md
#   scripts/   hx-selfcheck + gen_*.cjs + js_extract.cjs + start*/run_archive_update* 入口
#   （构建配置留在仓库根：package.json / vite.config.ts / tsconfig*.json /
#     postcss.config.js / tailwind.config.js / Dockerfile / docker-compose.yml）
#
# -----------------------------------------------------------------------------
# 运行手册（详见仓库根 RESTRUCTURE_RUNBOOK.md）
# -----------------------------------------------------------------------------
#   ① 前置：当前 feature/persistence-foundation 有未提交工作，先落定
#          git add -A && git commit -m "wip: 持久化地基阶段性提交"
#          （或 git stash push -u -m "restructure 前暂存"）
#   ② 从干净点开分支：  git checkout -b refactor/restructure
#   ③ 语法自检：        bash -n scripts/restructure.sh
#   ④ 干跑复核：        bash scripts/restructure.sh --dry
#   ⑤ 实际执行：        bash scripts/restructure.sh
#   ⑥ 按下方 Phase-4 验证清单逐条验证
#   ⑦ 提交：            git add -A && git commit -m "refactor: 重组为 frontend/backend/data/product/qa 顶层分区"
#
#   ⚠ 本脚本必须在用户本地终端执行：沙箱环境无法持久化 git 提交/文件移动。
#
# -----------------------------------------------------------------------------
# Phase-4 验证清单（迁移后逐条执行）
# -----------------------------------------------------------------------------
#   [静态站 / stdlib 服务]
#     python backend/data_server.py 8090
#     curl -s -o /dev/null -w '%{http_code}\n' localhost:8090/prototype.html   # 期望 200
#     curl -s localhost:8090/prototype.html | grep '<script src="js/state.js">' # 期望命中
#     curl -s -o /dev/null -w '%{http_code}\n' localhost:8090/js/state.js       # 期望 200
#     curl -s -o /dev/null -w '%{http_code}\n' localhost:8090/styles.css        # 期望 200
#
#   [Express + Vite]
#     npm run dev
#     curl -s -o /dev/null -w '%{http_code}\n' localhost:3000/api/health        # 期望 200
#     curl -s localhost:5173/ | head                                           # 期望 React 壳
#
#   [自查 / 回归]
#     node scripts/hx-selfcheck.cjs                                            # 期望 PASS
#     node qa/run-holistic-regression.cjs                                      # 期望 PASS
#
#   [可选：容器]
#     docker compose build     # 验证 entrypoint 指向 backend/server_fastapi.py
#
# -----------------------------------------------------------------------------
# 设计约束
# -----------------------------------------------------------------------------
#   * 仓库根用 `git rev-parse --show-toplevel` 定位 —— 脚本放哪个目录都能跑。
#   * 移动统一走 mv_git()：tracked 用 `git mv`，untracked 用 `mv`；源缺失则跳过并记日志。
#   * 引用编辑统一走「精确字节子串替换」引擎（见 PART C）：
#       - 命中才写回；未命中 → SKIP 并日志提示；
#       - 期望唯一但命中多处 → ERROR 且不替换（避免误伤），脚本最终以非零码退出；
#       - 全程按字节处理并自动适配 CRLF（本仓库全部目标文件为 CRLF），
#         不使用宽泛 sed 正则，杜绝路径里 / * " 触发的转义误伤。
#   * 内容编辑在移动之前完成（对原路径就地编辑），因此 --dry 的命中判定与实跑完全一致。
# =============================================================================

set -euo pipefail

DRY=0
for arg in "$@"; do
  case "$arg" in
    --dry|--dry-run|-n) DRY=1 ;;
    -h|--help)
      sed -n '2,60p' "$0"
      exit 0
      ;;
    *)
      echo "[restructure] 未知参数: $arg（可用：--dry / --help）" >&2
      exit 2
      ;;
  esac
done

# ---------------------------------------------------------------------------
# 日志
# ---------------------------------------------------------------------------
c_info=""; c_warn=""; c_err=""; c_ok=""; c_off=""
if [ -t 1 ]; then
  c_info=$'\033[36m'; c_warn=$'\033[33m'; c_err=$'\033[31m'; c_ok=$'\033[32m'; c_off=$'\033[0m'
fi
log()  { printf '%s\n' "$*"; }
info() { printf '%s[info]%s %s\n' "$c_info" "$c_off" "$*"; }
warn() { printf '%s[warn]%s %s\n' "$c_warn" "$c_off" "$*"; }
err()  { printf '%s[ERR ]%s %s\n' "$c_err" "$c_off" "$*" >&2; }
ok()   { printf '%s[ ok ]%s %s\n' "$c_ok" "$c_off" "$*"; }
die()  { err "$*"; exit 1; }
hr()   { log "-------------------------------------------------------------------------"; }

# ---------------------------------------------------------------------------
# 1) 定位仓库根（不依赖脚本自身位置）
# ---------------------------------------------------------------------------
if ! command -v git >/dev/null 2>&1; then
  die "未找到 git，可执行文件缺失。"
fi
REPO_ROOT="$(git rev-parse --show-toplevel 2>/dev/null || true)"
[ -n "$REPO_ROOT" ] || die "当前目录不在 git 仓库内（git rev-parse --show-toplevel 失败）。请 cd 到 StockInsight 仓库后重试。"
cd "$REPO_ROOT"

if [ "$DRY" -eq 1 ]; then
  log "========================================================================="
  log " StockInsight 目录重组  ——  DRY RUN（只打印计划，不做任何改动）"
  log "========================================================================="
else
  log "========================================================================="
  log " StockInsight 目录重组  ——  实际执行"
  log "========================================================================="
fi
info "仓库根: $REPO_ROOT"

# ---------------------------------------------------------------------------
# 2) 安全检查
# ---------------------------------------------------------------------------
# ②-a 目标分区已存在 → 中止（防重复迁移）
for d in frontend backend product; do
  if [ -e "$d" ]; then
    die "检测到 $d/ 已存在 —— 疑似已迁移过。为避免重复移动，脚本中止。
     如需重跑：请先 git reset --hard / git clean 回到迁移前状态。"
  fi
done
ok "目标分区 frontend/ backend/ product/ 均不存在，可以迁移"

# ②-b 仓库根校验：必须能看到本项目标志性文件
for probe in data_server.py package.json js; do
  [ -e "$probe" ] || die "仓库根缺少 $probe —— 这不像 StockInsight 仓库根，脚本中止。"
done
ok "仓库根特征文件校验通过（data_server.py / package.json / js/）"

# ②-c 工作树必须干净
tree_dirty=0
git diff --quiet 2>/dev/null || tree_dirty=1
git diff --cached --quiet 2>/dev/null || tree_dirty=1
if [ "$tree_dirty" -ne 0 ]; then
  if [ "$DRY" -eq 1 ]; then
    warn "工作树不干净（有未提交改动）。DRY RUN 不写盘，故仅告警继续。"
    warn "实际执行前请先： git add -A && git commit   或   git stash push -u"
  else
    die "工作树不干净（git diff / git diff --cached 有改动）。
     重组会大量 git mv，必须从干净点开始，否则冲突难以回滚。
     请先执行其一：
       git add -A && git commit -m \"wip: 重组前落定\"
       git stash push -u -m \"restructure 前暂存\""
  fi
else
  ok "工作树干净"
fi

CUR_BRANCH="$(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo '?')"
info "当前分支: $CUR_BRANCH"
if [ "$DRY" -eq 0 ] && [ "$CUR_BRANCH" != "refactor/restructure" ]; then
  warn "当前不在 refactor/restructure 分支。建议： git checkout -b refactor/restructure"
fi

# ---------------------------------------------------------------------------
# 3) 通用助手
# ---------------------------------------------------------------------------
N_MOVED=0; N_MOVE_SKIP=0

is_tracked() {
  git ls-files --error-unmatch -- "$1" >/dev/null 2>&1
}

ensure_dir() {
  local d="$1"
  [ -n "$d" ] || return 0
  [ "$d" = "." ] && return 0
  if [ -d "$d" ]; then return 0; fi
  if [ "$DRY" -eq 1 ]; then
    log "  mkdir   $d/"
  else
    mkdir -p "$d"
  fi
}

# mv_git <src> <dst_dir>
#   tracked → git mv（保留改名历史）；untracked → mv。源缺失则跳过。
mv_git() {
  local src="$1" dstdir="$2" dst
  dst="$dstdir/$(basename "$src")"

  if [ ! -e "$src" ]; then
    log "  ${c_warn}SKIP${c_off}    $src  （源不存在，跳过）"
    N_MOVE_SKIP=$((N_MOVE_SKIP + 1))
    return 0
  fi
  if [ -e "$dst" ]; then
    err "目标已存在，拒绝覆盖: $dst"
    N_MOVE_SKIP=$((N_MOVE_SKIP + 1))
    return 0
  fi

  if is_tracked "$src"; then
    if [ "$DRY" -eq 1 ]; then
      log "  git mv  $src  ->  $dst"
    else
      ensure_dir "$dstdir"
      git mv -- "$src" "$dst"
    fi
  else
    if [ "$DRY" -eq 1 ]; then
      log "  mv      $src  ->  $dst   (untracked)"
    else
      ensure_dir "$dstdir"
      mv -- "$src" "$dst"
    fi
  fi
  N_MOVED=$((N_MOVED + 1))
}

# mv_many <dst_dir> <src...>
mv_many() {
  local dstdir="$1"; shift
  local s
  for s in "$@"; do
    mv_git "$s" "$dstdir"
  done
}

#__PART_B__
