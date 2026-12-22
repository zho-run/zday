import { Hono, type MiddlewareHandler } from "hono";
import { cors } from "hono/cors";
import { readUpdateReport, requestUpdate } from "#foundation/server/update-request.ts";
import { createVersionCheck } from "#foundation/server/version.ts";

/** 手机和桌面外壳里的页面来源。写死，不做成配置：漏配一个，那一端就整个连不上。 */
const SHELL_ORIGINS = [
  "https://localhost",
  "capacitor://localhost",
  "http://tauri.localhost",
  "https://tauri.localhost",
  "tauri://localhost",
];

const shellCors = cors({
  origin: SHELL_ORIGINS,
  allowHeaders: ["Authorization", "Content-Type"],
  exposeHeaders: ["Retry-After"],
});

/** 放行外壳跨域。要挂在令牌检查和出错处理外面：错误回应不带跨域头，外壳只能看到「连不上」。 */
export const allowShells: MiddlewareHandler = (c, next) =>
  SHELL_ORIGINS.includes(c.req.header("Origin") ?? "") ? shellCors(c, next) : next();

export interface ServerRouteOptions {
  /** 正在跑的提交号，构建镜像时写进去的。 */
  running: string | null;
  /** 跟宿主机更新器交换文件的目录。 */
  updateFolder: string;
}

/** 关于服务器自己的接口：版本、更新。挂在 /api/server。 */
export function createServerRoutes({ running, updateFolder }: ServerRouteOptions): Hono {
  const routes = new Hono();
  const readVersion = createVersionCheck(running);
  routes.get("/version", async (c) => c.json(await readVersion()));
  routes.get("/update", (c) => c.json(readUpdateReport(updateFolder)));
  routes.post("/update", (c) =>
    requestUpdate(updateFolder, running)
      ? c.json({ requested: true }, 202)
      : c.json({ error: "服务器上还没装更新器" }, 503),
  );
  return routes;
}
