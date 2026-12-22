// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { Hono } from "hono";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { requireToken } from "#foundation/server/access.ts";
import { openDatabase } from "#foundation/server/database.ts";
import { createRowStore, type RowStore } from "#foundation/server/row-store.ts";
import { createSyncRoutes } from "#foundation/server/sync-routes.ts";
import { type Pebble, pebbleServer, pebbleTable } from "#foundation/testing/toy-tables.ts";
import { writeConnection } from "../connection.ts";
import { LocalDb } from "../local-db.ts";
import { listRows, saveRow } from "../rows.ts";
import { type RunningSync, startSync } from "./run-sync.ts";

let dbCount = 0;
let db: LocalDb;
let store: RowStore;
let sync: RunningSync | undefined;
let offline = false;
/** 发出去的请求；想让哪个晚点回来，就在这里换掉它。 */
const fetchApp = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();

let app: Hono;
const createTestApp = () => {
  const next = new Hono();
  next.use("*", requireToken("right"));
  next.route("/api/sync", createSyncRoutes(store));
  return next;
};

beforeEach(() => {
  // 只假装时钟，不动 setImmediate：假的 IndexedDB 靠它往前走
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  offline = false;
  db = new LocalDb({ tables: [pebbleTable], name: `run-sync-${++dbCount}` });
  store = createRowStore(openDatabase(":memory:"), [pebbleTable], [pebbleServer]);
  app = createTestApp();
  fetchApp.mockReset();
  fetchApp.mockImplementation(async (url, { signal: _, ...init }) => {
    if (offline) throw new TypeError("Failed to fetch");
    return app.request(url, init);
  });
  vi.stubGlobal("fetch", fetchApp);
  // 请求头里只能放 ASCII，令牌也一样
  writeConnection({ baseUrl: "http://zday.test", token: "right" });
});

afterEach(() => {
  sync?.stop();
  sync = undefined;
  localStorage.clear();
  vi.useRealTimers();
});

const texts = async () => (await listRows<Pebble>(db, pebbleTable)).map(({ text }) => text);
/** 让时间走几秒，也让假的 IndexedDB 跟着走完。 */
const settle = async () => {
  for (let round = 0; round < 50; round += 1) {
    await vi.advanceTimersByTimeAsync(100);
    await new Promise((resolve) => setImmediate(resolve));
  }
};
const changeElsewhere = (text: string) => {
  const at = new Date().toISOString();
  const fields = { createdAt: at, updatedAt: at, text, badge: null, note: null };
  store.push(
    {
      requestId: `别处-${text}-${at}`,
      changes: [{ action: "upsert", table: "pebbles", id: text, editedAt: at, fields }],
    },
    new Date(),
  );
};

test("存下就自动传；别处有改动，实时通知后自动拉下来", async () => {
  sync = startSync(db);
  await vi.waitFor(() => expect(sync?.getState().phase).toBe("idle"));
  await saveRow(db, pebbleTable, { text: "这台存的" });
  await vi.waitFor(() => expect(store.latestSeq()).toBe(1));
  changeElsewhere("别处存的");
  await vi.waitFor(async () => expect(await texts()).toContain("别处存的"));
});

test("自己传完收到的「有动静」不再多问一遍", async () => {
  sync = startSync(db);
  await settle();
  fetchApp.mockClear();
  await saveRow(db, pebbleTable, { text: "一" });
  await settle();
  expect(fetchApp.mock.calls.map(([url]) => new URL(url).pathname)).toEqual(["/api/sync/push"]);
});

test("令牌不对：停下不再重试；改对了才接着传", async () => {
  writeConnection({ baseUrl: "http://zday.test", token: "wrong" });
  sync = startSync(db);
  await vi.waitFor(() => expect(sync?.getState().phase).toBe("refused"));
  await saveRow(db, pebbleTable, { text: "先存着" });
  const asked = fetchApp.mock.calls.length;
  await vi.advanceTimersByTimeAsync(600_000);
  document.dispatchEvent(new Event("visibilitychange"));
  await settle();
  expect(fetchApp).toHaveBeenCalledTimes(asked);
  expect(sync.getState()).toMatchObject({ phase: "refused", waiting: 1 });
  writeConnection({ baseUrl: "http://zday.test", token: "right" });
  await vi.waitFor(() => expect(sync?.getState()).toMatchObject({ phase: "idle", waiting: 0 }));
});

test("改对令牌之后，旧令牌迟到的「不认」不会把同步又停掉", async () => {
  const answer = fetchApp.getMockImplementation() as (url: string, init: RequestInit) => Promise<Response>;
  const late: (() => void)[] = [];
  fetchApp.mockImplementation(async (url, init) => {
    const response = await answer(url, init);
    if (response.status === 401) await new Promise<void>((resolve) => late.push(resolve));
    return response;
  });
  writeConnection({ baseUrl: "http://zday.test", token: "wrong" });
  sync = startSync(db);
  await vi.waitFor(() => expect(late).toHaveLength(2));
  writeConnection({ baseUrl: "http://zday.test", token: "right" });
  await vi.waitFor(() => expect(sync?.getState().phase).toBe("idle"));
  for (const release of late) release();
  await saveRow(db, pebbleTable, { text: "一" });
  await vi.waitFor(() => expect(store.latestSeq()).toBe(1));
  expect(sync.getState().phase).toBe("idle");
});

test("服务器还不认识这张表：留着等，不跟服务器来回空转", async () => {
  store = createRowStore(openDatabase(":memory:"), [], []);
  app = createTestApp();
  await saveRow(db, pebbleTable, { text: "先存着" });
  sync = startSync(db);
  await settle();
  expect(sync.getState()).toMatchObject({ phase: "idle", waiting: 1 });
  expect(fetchApp.mock.calls.length).toBeLessThan(10);
});

test("断网后没东西要传：网络回来，状态也跟着回来", async () => {
  sync = startSync(db);
  await settle();
  offline = true;
  document.dispatchEvent(new Event("visibilitychange"));
  await vi.waitFor(() => expect(sync?.getState().phase).toBe("offline"));
  offline = false;
  await settle();
  expect(sync.getState().phase).toBe("idle");
});

test("断网时显示连不上，网络回来自动补传", async () => {
  offline = true;
  sync = startSync(db);
  await saveRow(db, pebbleTable, { text: "断网存的" });
  await vi.waitFor(() => expect(sync?.getState()).toMatchObject({ phase: "offline", waiting: 1 }));
  offline = false;
  window.dispatchEvent(new Event("online"));
  await vi.waitFor(() => expect(sync?.getState()).toMatchObject({ phase: "idle", waiting: 0 }));
});
