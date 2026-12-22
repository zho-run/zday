import { expect, test } from "vitest";
import { PAGE_LIMIT } from "#core/sync-protocol.ts";
import { type Pebble, pebbleTable } from "#foundation/testing/toy-tables.ts";
import { createTwoDevices } from "#foundation/testing/two-devices.ts";
import { LocalDb } from "../local-db.ts";
import { listRows } from "../rows.ts";
import { discardBlocked, LedgerBehindError } from "./sync-once.ts";

const texts = (rows: Pebble[]) => rows.map(({ text }) => text);

test("上传途中又改了：新内容不丢，下一轮补传", async () => {
  const { a, b } = createTwoDevices();
  const { id } = await a.save(pebbleTable, { text: "旧" });
  a.onReply(async (path) => {
    a.onReply(null);
    if (path === "/api/sync/push") await a.save(pebbleTable, { id, text: "新" });
  });
  await a.sync();
  expect(texts(await a.list(pebbleTable))).toEqual(["新"]);
  await a.sync();
  await b.sync();
  expect(texts(await b.list(pebbleTable))).toEqual(["新"]);
});

test("钟慢 5 分钟的设备，改刚看到的内容照样算数", async () => {
  const { a, b, elapse } = createTwoDevices();
  b.setClockOffset(-5 * 60_000);
  const { id } = await a.save(pebbleTable, { text: "A 写的" });
  await a.sync();
  await b.sync();
  elapse(1_000);
  await b.save(pebbleTable, { id, text: "B 改的" });
  await b.sync();
  await a.sync();
  expect(texts(await a.list(pebbleTable))).toEqual(["B 改的"]);
});

test("钟慢的设备删掉再重建同一个编号，重建的算数", async () => {
  const { a, b, elapse } = createTwoDevices();
  b.setClockOffset(-5 * 60_000);
  await a.save(pebbleTable, { id: "固定编号", text: "第一次" });
  await a.sync();
  await b.sync();
  elapse(1_000);
  await b.remove(pebbleTable, "固定编号");
  await b.sync();
  elapse(1_000);
  await b.save(pebbleTable, { id: "固定编号", text: "重建" });
  await b.sync();
  await a.sync();
  expect(texts(await a.list(pebbleTable))).toEqual(["重建"]);
});

test("服务器还不认识的表：先留着，等它升级后自动传上去", async () => {
  const { a, b, restartServer } = createTwoDevices();
  restartServer({ tables: [] });
  await a.save(pebbleTable, { text: "先存着" });
  expect(await a.sync()).toMatchObject({ waiting: 1, blocked: 0 });
  expect(a.requests).toHaveLength(1);
  restartServer();
  expect(await a.sync()).toMatchObject({ waiting: 0, blocked: 0 });
  await b.sync();
  expect(texts(await b.list(pebbleTable))).toEqual(["先存着"]);
});

test("服务器换了库：本机清空重拉，没传的留下来传给新库", async () => {
  const { a, b, restartServer } = createTwoDevices();
  await a.save(pebbleTable, { text: "旧库里的" });
  await a.sync();
  await b.sync();
  await b.save(pebbleTable, { text: "还没传的" });
  restartServer({ newLedger: true });
  await a.save(pebbleTable, { text: "先到新库的" });
  await a.sync();
  await b.sync();
  expect(texts(await b.list(pebbleTable)).sort()).toEqual(["先到新库的", "还没传的"].sort());
  await a.sync();
  expect(texts(await a.list(pebbleTable)).sort()).toEqual(["先到新库的", "还没传的"].sort());
});

test("服务器换了库，又还不认识这张表：没传的继续留在本机", async () => {
  const { b, restartServer } = createTwoDevices();
  await b.sync();
  await b.save(pebbleTable, { text: "还没传的" });
  restartServer({ newLedger: true, tables: [] });
  expect(await b.sync()).toMatchObject({ waiting: 1 });
  expect(texts(await b.list(pebbleTable))).toEqual(["还没传的"]);
});

test("服务器从旧备份恢复了：停住报错，本机一个字不动", async () => {
  const { a, serverDb } = createTwoDevices();
  await a.save(pebbleTable, { text: "一" });
  await a.save(pebbleTable, { text: "二" });
  await a.sync();
  serverDb().exec("DELETE FROM ledger WHERE seq > 1; DELETE FROM pebbles WHERE text = '二'");
  const before = await a.db.rows.toArray();
  await expect(a.sync()).rejects.toThrow(LedgerBehindError);
  expect(await a.db.rows.toArray()).toEqual(before);
});

test("翻页之间本机又改了：不被后一页盖掉", async () => {
  const { a, b } = createTwoDevices();
  const { id } = await a.save(pebbleTable, { text: "服务器上的" });
  await a.sync();
  b.onReply(async () => {
    b.onReply(null);
    await b.save(pebbleTable, { id, text: "本机刚写的" });
  });
  await b.sync();
  expect(texts(await b.list(pebbleTable))).toEqual(["本机刚写的"]);
});

test("只有自己在写时不多拉一趟；别人插了队就去拉", async () => {
  const { a, b } = createTwoDevices();
  await a.save(pebbleTable, { text: "一" });
  await a.sync();
  expect(a.requests.map(({ path }) => path)).toEqual(["/api/sync/push"]);
  await b.save(pebbleTable, { text: "插队" });
  await b.sync();
  a.requests.length = 0;
  await a.save(pebbleTable, { text: "二" });
  await a.sync();
  expect(a.requests.map(({ path }) => path)).toEqual(["/api/sync/push", "/api/sync/pull"]);
  expect(texts(await a.list(pebbleTable)).sort()).toEqual(["一", "二", "插队"].sort());
});

test("服务器不收的：不反复传，别的照传；放弃后回到服务器上的样子", async () => {
  const { a } = createTwoDevices();
  const { id } = await a.save(pebbleTable, { text: "好的" });
  await a.sync();
  await a.save(pebbleTable, { id, note: "撞约束" });
  await a.save(pebbleTable, { text: "另一条" });
  expect(await a.sync()).toMatchObject({ waiting: 0, blocked: 1 });
  a.requests.length = 0;
  await a.sync();
  expect(a.requests.map(({ path }) => path)).toEqual(["/api/sync/pull"]);
  await discardBlocked(a.db);
  expect(await a.sync()).toMatchObject({ blocked: 0 });
  expect((await a.list(pebbleTable)).find((row) => row.id === id)).toMatchObject({
    text: "好的",
    note: null,
  });
});

test("服务器从没收过的内容被拒收，放弃后就没了", async () => {
  const { a } = createTwoDevices();
  await a.save(pebbleTable, { text: "新建就错", note: "撞约束" });
  expect(await a.sync()).toMatchObject({ blocked: 1 });
  await discardBlocked(a.db);
  await a.sync();
  expect(await a.list(pebbleTable)).toEqual([]);
});

test("待传登记失败时，内容也不写进去", async () => {
  const { a } = createTwoDevices();
  a.db.outbox.hook("creating", () => {
    throw new Error("写不进去");
  });
  await expect(a.save(pebbleTable, { text: "半截" })).rejects.toThrow();
  expect(await a.db.rows.count()).toBe(0);
});

test("回执丢了再传：用同一个编号，服务器不重复落库", async () => {
  const { a, server } = createTwoDevices();
  await a.save(pebbleTable, { text: "一" });
  a.onReply(() => {
    a.onReply(null);
    throw new Error("回执丢了");
  });
  await expect(a.sync()).rejects.toThrow("回执丢了");
  const seqBefore = server().latestSeq();
  expect(await a.sync()).toMatchObject({ pushed: 1, waiting: 0 });
  expect(server().latestSeq()).toBe(seqBefore);
  const [first, second] = a.requests.map(({ body }) => (body as { requestId: string }).requestId);
  expect(second).toBe(first);
});

test("回执丢了、又接着改了同一条：后改的到得了服务器", async () => {
  const { a, b } = createTwoDevices();
  const { id } = await a.save(pebbleTable, { text: "先" });
  a.onReply(() => {
    a.onReply(null);
    throw new Error("回执丢了");
  });
  await expect(a.sync()).rejects.toThrow("回执丢了");
  await a.save(pebbleTable, { id, text: "后" });
  await a.sync();
  await b.sync();
  expect(texts(await b.list(pebbleTable))).toEqual(["后"]);
});

test("一页装不下的：分批传、分页拉，一条不少", async () => {
  const { a, b } = createTwoDevices();
  for (let index = 0; index <= PAGE_LIMIT; index += 1) await a.save(pebbleTable, { text: String(index) });
  await a.sync();
  await b.sync();
  expect(await b.list(pebbleTable)).toHaveLength(PAGE_LIMIT + 1);
});

test("别处删掉的，这边也没了", async () => {
  const { a, b } = createTwoDevices();
  const { id } = await a.save(pebbleTable, { text: "要删的" });
  await a.sync();
  await b.sync();
  await a.remove(pebbleTable, id);
  await a.sync();
  await b.sync();
  expect(await b.list(pebbleTable)).toEqual([]);
});

test("钟快的设备：传完后本机存的时刻跟服务器一致，之后的编辑不再停在未来", async () => {
  const { a } = createTwoDevices();
  a.setClockOffset(3_600_000);
  const { id } = await a.save(pebbleTable, { text: "一" });
  await a.sync();
  expect((await a.list(pebbleTable))[0]?.updatedAt.startsWith("2026-12-22T08:00")).toBe(true);
  a.setClockOffset(0);
  const again = await a.save(pebbleTable, { id, text: "二" });
  expect(again.updatedAt.startsWith("2026-12-22T08:00")).toBe(true);
});

test("把系统时间往回调过：还没传时接着改，也比自己上次的编辑晚", async () => {
  const { a, restartServer } = createTwoDevices();
  restartServer({ tables: [] });
  a.setClockOffset(3_600_000);
  const first = await a.save(pebbleTable, { text: "一" });
  await a.sync();
  a.setClockOffset(0);
  const second = await a.save(pebbleTable, { text: "二" });
  expect(second.updatedAt > first.updatedAt).toBe(true);
});

test("服务器还不认识的字段：别处改过这一行，本机的那个字段也还在", async () => {
  const { a, b } = createTwoDevices();
  const { id } = await a.save(pebbleTable, { text: "一", color: "红" } as Partial<Pebble>);
  await a.sync();
  await b.sync();
  await b.save(pebbleTable, { id, text: "二" });
  await b.sync();
  await a.sync();
  expect(await a.list(pebbleTable)).toMatchObject([{ text: "二", color: "红" }]);
});

test("列表新的在前；改一行不动它的创建时刻；看不懂的行跳过但不删", async () => {
  const { a } = createTwoDevices();
  const first = await a.save(pebbleTable, { text: "一" });
  await a.save(pebbleTable, { text: "二" });
  await a.save(pebbleTable, { id: first.id, text: "一改" });
  await a.db.rows.put(a.db.toStored("pebbles", "怪行", { id: "怪行", text: 42 }));
  const rows = await a.list(pebbleTable);
  expect(texts(rows)).toEqual(["二", "一改"]);
  expect(rows[1]?.createdAt).toBe(first.createdAt);
  expect(await a.db.rows.count()).toBe(3);
});

test("两个标签页同时在传：慢的那份回执不误报，也不盖住新内容", async () => {
  const { a, b } = createTwoDevices();
  const { id } = await a.save(pebbleTable, { text: "一" });
  a.onReply(async () => {
    a.onReply(null);
    // 回执还在路上：另一台改了，这台的另一个标签页先同步完
    await a.sync();
    await b.sync();
    await b.save(pebbleTable, { id, text: "别处改的" });
    await b.sync();
    await a.sync();
  });
  await a.sync();
  expect(texts(await a.list(pebbleTable))).toEqual(["别处改的"]);
});

test("另一个标签页拉得比这份回执更远：跳过的那条会补拉回来", async () => {
  const { a, b } = createTwoDevices();
  for (let index = 0; index <= PAGE_LIMIT; index += 1) await b.save(pebbleTable, { text: String(index) });
  await b.sync();
  const { id } = await b.save(pebbleTable, { text: "原来的" });
  const receipt = Promise.withResolvers<void>();
  const changedElsewhere = Promise.withResolvers<void>();
  let otherTab: Promise<unknown> | undefined;
  // 第一页刚回来：这时存一条，由另一个标签页去传，它的回执卡在路上
  a.onReply(async () => {
    await a.save(pebbleTable, { id, text: "这台存的" });
    a.onReply(async () => {
      a.onReply(null);
      await b.save(pebbleTable, { id, text: "别处改的" });
      await b.sync();
      changedElsewhere.resolve();
      await receipt.promise;
    });
    otherTab = a.sync();
    await changedElsewhere.promise;
  });
  await a.sync();
  receipt.resolve();
  await otherTab;
  expect((await a.list(pebbleTable)).find((row) => row.id === id)?.text).toBe("别处改的");
});

test("拉取途中点了放弃：重新从头拉，一条不少", async () => {
  const { a, b } = createTwoDevices();
  const { id } = await a.save(pebbleTable, { text: "好的" });
  await a.sync();
  await a.save(pebbleTable, { id, note: "撞约束" });
  await a.sync();
  await b.save(pebbleTable, { text: "别处的" });
  await b.sync();
  a.onReply(async () => {
    a.onReply(null);
    await discardBlocked(a.db);
  });
  await a.sync();
  expect(texts(await a.list(pebbleTable)).sort()).toEqual(["好的", "别处的"].sort());
});

test.each([
  ["推", "/api/sync/push"],
  ["拉", "/api/sync/pull"],
])("%s的时候回来的东西不成样子：报错，本机不动", async (_, broken) => {
  const { a, b } = createTwoDevices();
  await b.save(pebbleTable, { text: "别处的" });
  await b.sync();
  await a.save(pebbleTable, { text: "这台的" });
  const before = [await a.db.rows.toArray(), await a.db.outbox.toArray()];
  if (broken === "/api/sync/pull") before[1] = [];
  a.onReply((path, reply) => (path === broken ? { ...(reply as object), latestSeq: "9" } : undefined));
  await expect(a.sync()).rejects.toThrow();
  expect([await a.db.rows.toArray(), await a.db.outbox.toArray()]).toEqual(before);
});

test("攒了很多长文：分几批传，每批不超过约一百万字", async () => {
  const { a } = createTwoDevices();
  for (const text of ["一", "二", "三"]) await a.save(pebbleTable, { text, note: "长".repeat(600_000) });
  await a.sync();
  expect(a.requests.map(({ body }) => (body as { changes: unknown[] }).changes.length)).toEqual([1, 1, 1]);
});

test("App 升级后认识了新表，之前存的行也按新规则排好", async () => {
  const { a } = createTwoDevices();
  await a.save(pebbleTable, { text: "一" });
  await a.save(pebbleTable, { text: "二" });
  const name = a.db.name;
  a.db.close();
  const oldApp = new LocalDb({ tables: [], name });
  expect(await oldApp.rows.count()).toBe(2);
  oldApp.close();
  const newApp = new LocalDb({ tables: [{ ...pebbleTable, sortKey: (row) => (row as Pebble).text }], name });
  expect(texts(await listRows(newApp, pebbleTable, { from: "二", to: "二" }))).toEqual(["二"]);
});
