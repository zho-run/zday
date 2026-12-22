# 部署

镜像由 CI 在每次推 `main` 后打好：`ghcr.io/haiouzh/zday`，标签 `latest` 和 `sha-<短哈希>`。服务器只拉不建。
下面以目录 `/opt/zday`、域名 `zday.example.com` 为例。

## 第一次装

需要一台装了 Docker（带 `docker compose`）和 systemd 的 Linux。

1. 把 `compose.yml` 和 `updater/` 整个目录拷到 `/opt/zday/`。
2. 在 `/opt/zday/.env` 里写主令牌，至少 24 位：

   ```sh
   echo "AUTH_TOKEN=$(openssl rand -hex 24)" > /opt/zday/.env
   chmod 600 /opt/zday/.env
   ```

3. 装更新器。它顺手建好数据目录，并交给容器里的用户（编号 1000）：

   ```sh
   cd /opt/zday
   sudo bash updater/install-updater.sh /opt/zday/data /opt/zday
   ```

4. 启动，看一眼活没活：

   ```sh
   docker compose up -d
   curl http://127.0.0.1:3020/api/health
   ```

拉镜像时报没权限：ghcr 上新建的包默认是私有的。到包的设置里改成公开，或在服务器上 `docker login ghcr.io`。

## 更新

平时在网页或 App 的「设置 → 服务器」里点「更新服务器」。它只写一个触发文件，拉镜像、换容器由宿主机上的 systemd 做。

页面用不了时：

```sh
touch /opt/zday/data/update/update-request     # 走同一套，页面上也看得到结果
journalctl -u zday-updater.service -f
cat /opt/zday/data/update/update.log
```

- 触发文件一直还在：`zday-updater.path` 没起来，`systemctl status zday-updater.path`。
- 回到上一版：把 `compose.yml` 里的 `latest` 改成旧的 `sha-<短哈希>`，再点一次更新。新版改过库结构的话，旧版会拒绝启动，这时要连备份一起恢复。
- 改了 `updater/` 里的文件，要重跑一遍安装脚本才生效。

## 备份与恢复

备份在数据目录的 `backups/` 下（宿主机上是 `/opt/zday/data/backups/`），文件名里写着时刻和原因。它们和原库在同一块盘上，盘坏了一起丢。

恢复要先停服务器。`<备份文件>` 写容器里的路径，也就是 `data/backups/` 加文件名：

```sh
cd /opt/zday
ls data/backups/
docker compose stop zday
docker compose run --rm zday node apps/server/restore.ts <备份文件>
docker compose up -d
```

## 反向代理

容器只听 `127.0.0.1:3020`，对外要自己套一层带证书的反向代理。手机和桌面 App 只连 `https`。nginx 的要点：

```nginx
server {
  server_name zday.example.com;
  # 证书部分略

  # 默认只收 1 MB，长文会一直传不上去
  client_max_body_size 20m;

  location / {
    proxy_pass http://127.0.0.1:3020;
    proxy_set_header Host $host;
  }

  # 实时通道是长连接：不许攒着再发，也不能没多久就掐掉
  location = /api/sync/stream {
    proxy_pass http://127.0.0.1:3020;
    proxy_set_header Host $host;
    proxy_http_version 1.1;
    proxy_set_header Connection "";
    proxy_buffering off;
    proxy_read_timeout 1h;
  }
}
```

跨域头由应用自己加，代理里不要再加，重复了浏览器会整个拒掉。
