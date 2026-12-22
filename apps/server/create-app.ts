import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { requireToken } from "#foundation/server/access.ts";
import type { RowStore } from "#foundation/server/row-store.ts";
import { createSyncRoutes } from "#foundation/server/sync-routes.ts";
import { type FeatureApi, listAgentPaths, mountFeatureApi } from "./feature-api.ts";
import { allowShells } from "./server-routes.ts";

export interface AppOptions {
  store: RowStore;
  /** null 表示本机开发，不检查令牌。 */
  token: string | null;
  /** 网页打包后的目录。不给就只有接口。 */
  webRoot?: string;
  /** /api/server 下的接口。 */
  serverRoutes?: Hono;
  /** 外部程序的令牌：只进得去各功能的接口和按天接口。 */
  agentToken?: string | null;
  /** 功能接口、按天接口、使用计数。不给就只有同步。 */
  features?: FeatureApi;
}

export function createApp({ store, token, webRoot, serverRoutes, agentToken, features }: AppOptions): Hono {
  const app = new Hono();
  app.use("/api/*", allowShells);
  app.use("*", async (c, next) => {
    await next();
    // 不许别的网站把页面套进去骗人点删除；也不许浏览器自己猜文件类型
    c.header("Content-Security-Policy", "frame-ancestors 'none'");
    c.header("X-Content-Type-Options", "nosniff");
  });
  app.get("/api/health", (c) => c.json({ ok: true }));
  app.use("/api/*", requireToken(token, agentToken, listAgentPaths(features?.servers)));
  app.route("/api/sync", createSyncRoutes(store));
  if (serverRoutes) app.route("/api/server", serverRoutes);
  if (features) mountFeatureApi(app, features);
  app.all("/api/*", (c) => c.json({ error: "没有这个接口" }, 404));

  if (webRoot !== undefined) {
    // 文件名带内容散列的可以一直缓存；页面本身每次都要问，不然发了新版还开着旧的
    app.use("/assets/*", async (c, next) => {
      await next();
      if (c.res.ok) c.header("Cache-Control", "public, max-age=31536000, immutable");
    });
    app.use("*", async (c, next) => {
      await next();
      if (!c.res.headers.has("Cache-Control")) c.header("Cache-Control", "no-cache");
    });
    app.use("*", serveStatic({ root: webRoot }));
    // 找不到的脚本要明说没有，给成网页的话浏览器会当脚本去执行
    app.get("/assets/*", (c) => c.text("没有这个文件", 404));
    app.get("*", serveStatic({ root: webRoot, path: "index.html" }));
  }

  app.onError((error, c) => {
    // 中间件自己定好了码的（请求体超限的 413），不能盖成 500
    if (error instanceof HTTPException) return error.getResponse();
    console.error(`${c.req.method} ${c.req.path} 出错：`, error);
    return c.json({ error: "服务器出错了" }, 500);
  });
  return app;
}
