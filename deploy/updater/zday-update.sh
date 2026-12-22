#!/usr/bin/env bash
# 由 systemd path unit 触发：拉新镜像换容器，状态写回共享卷供页面轮询。
# 环境变量（unit 文件注入）：DATA_DIR 共享数据目录、COMPOSE_DIR 含 compose.yml 的目录
set -u
UPDATE_DIR="$DATA_DIR/update"
REQ="$UPDATE_DIR/update-request"
STATUS="$UPDATE_DIR/status.json"
LOG="$UPDATE_DIR/update.log"

# 共享卷里的条目容器都改得了：本脚本以宿主 root 跑，跟着容器放的软链去写就能截断宿主任意文件。
# 所以目录本身是软链就不干；文件一律先删再用 noclobber（O_EXCL）新建，绝不经路径跟随软链写入。
[ -d "$UPDATE_DIR" ] && [ ! -L "$UPDATE_DIR" ] || exit 1
[ -f "$REQ" ] || exit 0
rm -f "$REQ"

write_status() {
  rm -f -- "$STATUS" && ( set -C; printf '%s' "$1" > "$STATUS" )
}

# 只删本栈这一轮换下来的旧镜像（pull 前各容器用的那几个 ID），本机别的栈一概不碰。
# 还带标签的（这轮没出新版）跳过；还被容器占着的 rmi 自己会拒，不加 -f。删不掉只记日志。
prune_replaced() {
  echo "[$(date -u +%FT%TZ)] prune replaced images"
  for id in "$@"; do
    tags=$(docker image inspect -f '{{len .RepoTags}}' "$id") || continue
    if [ "$tags" != 0 ]; then echo "  skip $id (still tagged)"; continue; fi
    if docker rmi "$id" > /dev/null; then echo "  removed $id"; else echo "  kept $id"; fi
  done
  echo "[$(date -u +%FT%TZ)] prune finished"
}

rm -f -- "$LOG"
set -C
exec 3> "$LOG"   # 新建失败（刚删完又被放了东西）时非交互 shell 直接退出；此后日志只走这个 fd
set +C
write_status '{"status":"running","finished_at":null}'
{
  echo "[$(date -u +%FT%TZ)] update started"
  old_ids=""
  if cd "$COMPOSE_DIR"; then
    # 换下来的是哪几个只能在 pull 前认：pull 之后标签已经挪到新镜像上
    old_ids=$(docker compose -f compose.yml images -q) || old_ids=""
    docker compose -f compose.yml pull && \
      docker compose -f compose.yml up -d
    rc=$?
  else
    rc=1
  fi
  echo "[$(date -u +%FT%TZ)] update finished rc=$rc"
} >&3 2>&1
if [ "${rc:-1}" -eq 0 ]; then s=succeeded; else s=failed; fi
write_status "$(printf '{"status":"%s","finished_at":"%s"}' "$s" "$(date -u +%FT%TZ)")"
# 终态先落盘再清理：清理的成败快慢都改不了这一轮的结论
if [ "$s" = succeeded ]; then
  # shellcheck disable=SC2086  # ID 是不含空白的十六进制串，按空白拆成多个参数正是本意
  prune_replaced $old_ids >&3 2>&1
fi
