#!/usr/bin/env bash
# 一次性安装宿主机更新器。用法: sudo bash install-updater.sh <DATA_DIR> <COMPOSE_DIR>
# 例:   sudo bash updater/install-updater.sh /opt/zday/data /opt/zday
set -euo pipefail
DATA_DIR="${1:?用法: install-updater.sh <DATA_DIR> <COMPOSE_DIR>}"
COMPOSE_DIR="${2:?用法: install-updater.sh <DATA_DIR> <COMPOSE_DIR>}"
HERE="$(cd "$(dirname "$0")" && pwd)"

# 应用靠有没有这个目录判断更新器装没装；容器里的用户是 1000，要写得进去
install -d -o 1000 -g 1000 "$DATA_DIR" "$DATA_DIR/update"
install -m 755 "$HERE/zday-update.sh" /usr/local/bin/zday-update.sh
for f in zday-updater.service zday-updater.path; do
  sed -e "s|__DATA_DIR__|$DATA_DIR|g" -e "s|__COMPOSE_DIR__|$COMPOSE_DIR|g" \
    "$HERE/$f" > "/etc/systemd/system/$f"
done
systemctl daemon-reload
systemctl enable --now zday-updater.path
echo "installed. 测试: touch $DATA_DIR/update/update-request && journalctl -u zday-updater.service -f"
