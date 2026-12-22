import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  test: {
    include: [
      "{core,foundation,features,registry,apps/shared,apps/web,apps/server}/**/*.test.{ts,tsx}",
      "scripts/**/*.test.mjs",
    ],
    environment: "node",
    restoreMocks: true,
    unstubGlobals: true,
  },
});
