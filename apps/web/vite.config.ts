import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const server = `http://127.0.0.1:${process.env.PORT ?? "3020"}`;
// 镜像构建传 GIT_SHA，GitHub Actions 自带 GITHUB_SHA
const buildId = (process.env.GIT_SHA || process.env.GITHUB_SHA || "").slice(0, 7) || "dev";

export default defineConfig({
  plugins: [react()],
  define: { __BUILD_ID__: JSON.stringify(buildId) },
  build: { outDir: "dist", emptyOutDir: true },
  server: { host: "127.0.0.1", port: 5190, strictPort: true, proxy: { "/api": server } },
});
