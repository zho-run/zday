// 本机开发：服务器（改了自动重启）和网页一起起。Ctrl+C 两个一起停。
import { spawn } from "node:child_process";

// 端口固定：网页认准了 3020，外面设的 PORT（预览工具会设）会让服务器跑到别处，网页一直连不上
const env = {
  ALLOW_UNAUTHENTICATED_DEV: "1",
  ZDAY_DB: "./.local/dev.db",
  ...process.env,
  PORT: "3020",
  HOST: "127.0.0.1",
};
const children = [
  spawn("node", ["--watch", "apps/server/main.ts"], { stdio: "inherit", env }),
  spawn("pnpm", ["exec", "vite", "apps/web"], { stdio: "inherit", env, shell: true }),
];
const stopAll = () => {
  for (const child of children) child.kill();
};
for (const child of children) child.on("exit", stopAll);
process.on("SIGINT", stopAll);
process.on("SIGTERM", stopAll);
