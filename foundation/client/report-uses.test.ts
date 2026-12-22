// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { type Database, openDatabase } from "#foundation/server/database.ts";
import { createRowStore } from "#foundation/server/row-store.ts";
import { createUsageRoutes } from "#foundation/server/usage-routes.ts";
import { writeConnection } from "./connection.ts";
import { LocalDb } from "./local-db.ts";
import { recordUse } from "./record-use.ts";
import { sendPendingUses, startReportingUses } from "./report-uses.ts";

const HOUR = 3_600_000;
const START = new Date("2026-12-22T08:00:00.000Z");
let dbCount = 0;
let db: LocalDb;
let server: Database;
/** 发出去的批次编号。 */
let sentBatches: string[] = [];
/** 下一次请求怎么坏。`lost` 是服务器收到了，回应丢在路上。 */
let failure: "offline" | "lost" | "refused" | null = null;

beforeEach(() => {
  db = new LocalDb({ tables: [], name: `report-uses-${++dbCount}` });
  server = openDatabase(":memory:");
  createRowStore(server, []);
  const routes = createUsageRoutes({ db: server, knownParts: new Set(["pebble"]) });
  sentBatches = [];
  failure = null;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    expect(url).toBe("http://zday.test/api/usage");
    if (failure === "offline") throw new TypeError("Failed to fetch");
    if (failure === "refused") return new Response("", { status: 401 });
    sentBatches.push((JSON.parse(init.body as string) as { batchId: string }).batchId);
    const response = await routes.request("/", { method: "POST", body: init.body });
    if (failure === "lost") throw new TypeError("Failed to fetch");
    return response;
  });
  writeConnection({ baseUrl: "http://zday.test", token: "right" });
});
afterEach(() => localStorage.clear());

const use = (times = 1) =>
  Promise.all(Array.from({ length: times }, () => recordUse(db, "pebble", "copy", START)));
const counted = () => server.prepare("SELECT COALESCE(SUM(count), 0) FROM usage_days").pluck().get();
const send = (afterMs: number) => sendPendingUses(db, new Date(START.getTime() + afterMs));

test("服务器收到了、回应丢了：原样重发，不算两遍；中间新用的另起一批", async () => {
  await use(2);
  failure = "lost";
  await send(0);
  await use(3);
  failure = null;
  await send(HOUR);
  expect(sentBatches[1]).toBe(sentBatches[0]);
  expect(counted()).toBe(2);
  await send(2 * HOUR);
  expect(counted()).toBe(5);
  await send(3 * HOUR);
  expect(sentBatches).toHaveLength(3);
});

test("一小时内不再发第二批", async () => {
  await use();
  await send(0);
  await use();
  await send(HOUR - 1);
  expect(counted()).toBe(1);
  await send(HOUR);
  expect(counted()).toBe(2);
});

test("没连上、令牌不认：不报错，攒着的不丢；令牌改对后下一次就发", async () => {
  await use();
  failure = "offline";
  await expect(send(0)).resolves.toBeUndefined();
  failure = "refused";
  await expect(send(HOUR)).resolves.toBeUndefined();
  failure = null;
  await send(HOUR + 1);
  expect(counted()).toBe(1);
});

test("攒得太多分批发，一条不落", async () => {
  const uses = Object.fromEntries(
    Array.from({ length: 2001 }, (_, index) => [JSON.stringify(["2026-12-22", "pebble", `a${index}`]), 1]),
  );
  await db.writeState("uses", uses);
  await send(0);
  await send(HOUR);
  expect(counted()).toBe(2001);
});

test("每次同步成功后顺带发，同步没成功不发", async () => {
  let lastSyncedAt: string | null = null;
  const listeners = new Set<() => void>();
  const finishSync = (at: string | null) => {
    lastSyncedAt = at;
    for (const listener of listeners) listener();
  };
  startReportingUses(db, {
    getState: () => ({ phase: "idle", failure: null, waiting: 0, blocked: 0, lastSyncedAt }),
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  });
  await use();
  finishSync(null);
  expect(await db.readState("usesInFlight")).toBeUndefined();
  finishSync(START.toISOString());
  await vi.waitFor(() => expect(counted()).toBe(1));
});
