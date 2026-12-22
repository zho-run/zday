import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  test: {
    include: [
      "{core,foundation,features,registry,apps/shared,apps/web,apps/server,migrate}/**/*.test.{ts,tsx}",
      "scripts/**/*.test.mjs",
    ],
    environment: "node",
    setupFiles: ["foundation/testing/wait-longer.ts"],
    // 用例里没有真的等；机器同时在编译别的东西时，真库的几条会慢到超过默认的 5 秒
    testTimeout: 30_000,
    restoreMocks: true,
    unstubGlobals: true,
  },
});
