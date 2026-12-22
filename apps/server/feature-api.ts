import type { Hono } from "hono";
import type { FeatureDefine } from "#core/feature-define.ts";
import type { Database } from "#foundation/server/database.ts";
import type { FeatureServer, FeatureServerContext } from "#foundation/server/feature-server.ts";
import { createUsageRoutes } from "#foundation/server/usage-routes.ts";
import { createDayRoutes } from "./day-routes.ts";

/** 服务器自己占着的地址，有接口的功能，编号不能撞上。 */
const RESERVED_IDS = ["sync", "server", "day", "usage", "health"];

export interface FeatureApi {
  db: Database;
  context: FeatureServerContext;
  servers: readonly FeatureServer[];
  defines: readonly FeatureDefine[];
}

/** 外部程序的令牌进得去的地址：各功能的接口和按天接口。 */
export const listAgentPaths = (servers: readonly FeatureServer[] = []): string[] => [
  "/api/day",
  ...servers.filter(({ routes }) => routes).map(({ id }) => `/api/${id}`),
];

/** 挂上各功能的 `/api/<编号>`、按天接口和使用计数。 */
export function mountFeatureApi(app: Hono, { db, context, servers, defines }: FeatureApi): void {
  for (const { id, routes } of servers) {
    if (!routes) continue;
    // 撞上的话，外部程序的令牌会跟着进到服务器自己的接口
    if (RESERVED_IDS.includes(id)) throw new Error(`功能编号「${id}」跟服务器自己的接口撞了，换一个`);
    app.route(`/api/${id}`, routes(context));
  }
  app.route("/api/day", createDayRoutes({ db, context, defines }));
  const knownParts = new Set(context.countables.map(({ id }) => id));
  app.route("/api/usage", createUsageRoutes({ db, knownParts }));
}
