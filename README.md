# zday

自用的每日记录：时间、例行、随手存，数据在自己手里。断网能用，联网自动同步。

[TimeData](https://github.com/zho-run/TimeData) 的新版，正在搭地基，还不能日常使用。

## 本机运行

需要 Node 22.18 以上、pnpm 11，提交代码还需要 [gitleaks](https://github.com/gitleaks/gitleaks)。

```sh
pnpm install
pnpm dev    # 网页 http://127.0.0.1:5190，服务器 http://127.0.0.1:3020
pnpm gate   # 全部检查
```

服务器配置见 [`deploy/.env.example`](deploy/.env.example)。

## 装到服务器上

见 [`deploy/README.md`](deploy/README.md)。

## 许可

Apache-2.0
