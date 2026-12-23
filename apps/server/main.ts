import { existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { serve } from "@hono/node-server";
import { countablesOf } from "#core/feature-define.ts";
import { readAccessToken, readAgentToken } from "#foundation/server/access.ts";
import {
  backUpDaily,
  chooseBackupFolder,
  needsBackupBeforeUpgrade,
  openBackups,
  readTimeZone,
} from "#foundation/server/backup.ts";
import { openDatabase } from "#foundation/server/database.ts";
import { createFeatureContext } from "#foundation/server/feature-context.ts";
import { readLatestSeq } from "#foundation/server/ledger.ts";
import { pruneDaily } from "#foundation/server/prune-daily.ts";
import { createRowStore } from "#foundation/server/row-store.ts";
import { startJobs } from "#foundation/server/run-jobs.ts";
import { featureDefines } from "#registry/define.ts";
import { featureServers } from "#registry/server.ts";
import { shellParts } from "../shared/shell-parts.ts";
import { createApp } from "./create-app.ts";
import { createServerRoutes } from "./server-routes.ts";

const WEB_ROOT = "apps/web/dist";

const token = readAccessToken(process.env);
if (token === null) console.warn("没有令牌检查，谁都能读写。只许本机开发这样用。");
const agentToken = readAgentToken(process.env);

const databasePath = process.env.ZDAY_DB ?? "./.local/zday.db";
mkdirSync(dirname(databasePath), { recursive: true });
const db = openDatabase(databasePath);
const backups = openBackups({
  db,
  folder: chooseBackupFolder(databasePath, process.env),
  latestSeq: () => readLatestSeq(db),
  timeZone: () => readTimeZone(store),
});
// 要排在建表前面
if (needsBackupBeforeUpgrade(db, featureServers, backups.list())) await backups.take("before-upgrade");
const store = createRowStore(
  db,
  featureDefines.flatMap(({ tables }) => tables),
  featureServers,
);
pruneDaily(store);
const stopBackups = backUpDaily(backups);

const countables = [...featureDefines.flatMap(countablesOf), ...shellParts];
const context = createFeatureContext({ db, store, countables });
const serverRoutes = createServerRoutes({
  running: process.env.GIT_SHA || null,
  updateFolder: join(dirname(databasePath), "update"),
});
const app = createApp({
  store,
  token,
  agentToken,
  serverRoutes,
  webRoot: existsSync(WEB_ROOT) ? WEB_ROOT : undefined,
  features: { db, context, servers: featureServers, defines: featureDefines },
});
const stopJobs = startJobs({ db, store, context, features: featureServers });
// 默认只听本机；要让局域网或容器外连得到，得明说
const hostname = process.env.HOST || "127.0.0.1";
const server = serve({ fetch: app.fetch, hostname, port: Number(process.env.PORT ?? 3020) }, ({ port }) => {
  console.log(`zday 服务器在 http://${hostname}:${port}，库在 ${databasePath}`);
});

const stop = () => {
  stopBackups();
  server.close();
  stopJobs();
  db.close();
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
