// 本机开发：服务器（改了自动重启）和网页一起起。Ctrl+C 两个一起停。
import { spawn } from "node:child_process";

const env = { ALLOW_UNAUTHENTICATED_DEV: "1", ZDAY_DB: "./data/dev.db", PORT: "3020", ...process.env };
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
