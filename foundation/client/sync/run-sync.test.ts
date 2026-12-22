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
/** 让时间走几秒（一轮 0.1 秒），也让假的 IndexedDB 跟着走完。 */
const settle = async (rounds = 50) => {
  for (let round = 0; round < rounds; round += 1) {
    await vi.advanceTimersByTimeAsync(100);
    await new Promise((resolve) => setImmediate(resolve));
  }
};
type Answer = (url: string, init: RequestInit) => Promise<Response>;
/** 实时通道改由测试说话：什么时候问候、什么时候说「有动静」。其余请求照旧。 */
const takeOverStream = () => {
  const answer = fetchApp.getMockImplementation() as Answer;
  let stream: ReadableStreamDefaultController<Uint8Array> | undefined;
  fetchApp.mockImplementation(async (url, init) => {
    if (!url.endsWith("/stream")) return answer(url, init);
    const body = new ReadableStream<Uint8Array>({
      start: (controller) => {
        stream = controller;
      },
    });
    return new Response(body);
  });
  return (event: "hello" | "bump") => {
    const notice = JSON.stringify({ ledgerId: store.ledgerId, latestSeq: store.latestSeq() });
    stream?.enqueue(new TextEncoder().encode(`event: ${event}\ndata: ${notice}\n\n`));
  };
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
  const answer = fetchApp.getMockImplementation() as Answer;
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
  // 服务器收下时，这边可能还在收尾
  await vi.waitFor(() => expect(sync?.getState().phase).toBe("idle"));
});

test("同步途中换了服务器：旧服务器迟到的回应不写进本机，也不冒充「正常」", async () => {
  changeElsewhere("旧服务器上的");
  const answer = fetchApp.getMockImplementation() as Answer;
  const oldReply = Promise.withResolvers<void>();
  const hanging = Promise.withResolvers<Response>();
  fetchApp.mockImplementation(async (url, init) => {
    if (url.startsWith("http://new.test")) return hanging.promise;
    const response = await answer(url, init);
    if (url.endsWith("/pull")) await oldReply.promise;
    return response;
  });
  sync = startSync(db);
  await vi.waitFor(() => expect(fetchApp.mock.calls.some(([url]) => url.endsWith("/pull"))).toBe(true));
  writeConnection({ baseUrl: "http://new.test", token: "right" });
  oldReply.resolve();
  await settle();
  expect(await texts()).toEqual([]);
  expect(sync.getState().phase).toBe("syncing");
});

test("另一个标签页改了连接，这一页也跟着换", async () => {
  writeConnection({ baseUrl: "http://zday.test", token: "wrong" });
  sync = startSync(db);
  await vi.waitFor(() => expect(sync?.getState().phase).toBe("refused"));
  // 别的标签页改 localStorage，浏览器只在这一页发 storage 事件
  const [key] = Object.keys(localStorage) as [string];
  localStorage.setItem(key, JSON.stringify({ baseUrl: "http://zday.test", token: "right" }));
  window.dispatchEvent(new StorageEvent("storage", { key }));
  await vi.waitFor(() => expect(sync?.getState().phase).toBe("idle"));
});

test("服务器的账本变短了：通道自己重连上时就看得出来，不当成已经跟上", async () => {
  const database = openDatabase(":memory:");
  store = createRowStore(database, [pebbleTable], [pebbleServer]);
  app = createTestApp();
  const say = takeOverStream();
  changeElsewhere("一");
  changeElsewhere("二");
  sync = startSync(db);
  await vi.waitFor(async () => expect(await texts()).toHaveLength(2));
  await settle();
  database.exec("DELETE FROM ledger WHERE seq > 1");
  say("hello");
  await vi.waitFor(() => expect(sync?.getState().phase).toBe("behind"));
});

test("停在账本变短时重新对一遍：少掉的行回到服务器，接着正常同步", async () => {
  const database = openDatabase(":memory:");
  store = createRowStore(database, [pebbleTable], [pebbleServer]);
  app = createTestApp();
  sync = startSync(db);
  await saveRow(db, pebbleTable, { text: "一" });
  await saveRow(db, pebbleTable, { text: "二" });
  await vi.waitFor(() => expect(store.latestSeq()).toBe(2));
  await settle();
  database.exec("DELETE FROM ledger WHERE seq > 1; DELETE FROM pebbles WHERE text = '二'");
  sync.restart();
  await vi.waitFor(() => expect(sync?.getState().phase).toBe("behind"));

  await sync.realign();

  await vi.waitFor(() => expect(sync?.getState()).toMatchObject({ phase: "idle", waiting: 0 }));
  expect(store.list(pebbleTable).map((row) => (row as Pebble).text)).toContain("二");
  await saveRow(db, pebbleTable, { text: "三" });
  await vi.waitFor(() => expect(store.list(pebbleTable)).toHaveLength(3));
});

test("刚断过网：通道重新连上就立刻去拉，不等退避；普通的「有动静」不打断退避", async () => {
  const say = takeOverStream();
  const answer = fetchApp.getMockImplementation() as Answer;
  let isDown = false;
  let asked = 0;
  fetchApp.mockImplementation(async (url, init) => {
    if (url.endsWith("/stream")) return answer(url, init);
    asked += 1;
    if (isDown) throw new TypeError("Failed to fetch");
    return answer(url, init);
  });
  sync = startSync(db);
  await settle();
  isDown = true;
  changeElsewhere("别处的");
  say("bump");
  // 连着失败几次，把退避拉长到半分钟以上
  for (let round = 0; round < 8; round += 1) await settle();
  expect(sync.getState().phase).toBe("offline");
  isDown = false;
  asked = 0;
  say("bump");
  await settle(8);
  expect(asked).toBe(0);
  say("hello");
  await settle(8);
  expect(await texts()).toEqual(["别处的"]);
});

test.each([
  ["地址填错，服务器回 404", () => new Response("没有", { status: 404 }), /地址/, /404/],
  ["回来的格式不对", () => Response.json({ ok: true }), /看不懂/, /./],
])("%s：说清楚是什么，不说成连不上", async (_, reply, failure, detail) => {
  fetchApp.mockImplementation(async () => reply());
  await saveRow(db, pebbleTable, { text: "一" });
  sync = startSync(db);
  await vi.waitFor(() => expect(sync?.getState().phase).toBe("failed"));
  expect(sync.getState()).toMatchObject({
    waiting: 1,
    failure: expect.stringMatching(failure),
    detail: expect.stringMatching(detail),
  });
});

test("本机写不进去：也说清楚，不说成连不上", async () => {
  changeElsewhere("别处的");
  db.rows.hook("creating", () => {
    throw new Error("存储满了");
  });
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  sync = startSync(db);
  await vi.waitFor(() =>
    expect(sync?.getState()).toMatchObject({
      phase: "failed",
      failure: expect.stringContaining("本机"),
    }),
  );
});

test("服务器让等很久：最多等一小时", async () => {
  fetchApp.mockImplementation(
    async () => new Response("忙", { status: 503, headers: { "Retry-After": "99999999" } }),
  );
  await saveRow(db, pebbleTable, { text: "一" });
  sync = startSync(db);
  const pushes = () => fetchApp.mock.calls.filter(([url]) => url.endsWith("/push")).length;
  await vi.waitFor(() => expect(sync?.getState().phase).toBe("failed"));
  await settle();
  expect(pushes()).toBe(1);
  await vi.advanceTimersByTimeAsync(3_600_000);
  await vi.waitFor(() => expect(pushes()).toBe(2));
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
