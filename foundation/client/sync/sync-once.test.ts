import { expect, test } from "vitest";
import { PAGE_LIMIT, type PushResponse } from "#core/sync-protocol.ts";
import { replaceLedgerId } from "#foundation/server/ledger.ts";
import { type Pebble, pebbleTable } from "#foundation/testing/toy-tables.ts";
import { createTwoDevices } from "#foundation/testing/two-devices.ts";
import { LocalDb } from "../local-db.ts";
import { listRows } from "../rows.ts";
import {
  discardBlocked,
  LedgerBehindError,
  LedgerReplacedError,
  mergeWithServer,
  replaceWithServer,
} from "./sync-once.ts";

const texts = (rows: Pebble[]) => rows.map(({ text }) => text);
const rejectAll = (reply: PushResponse) => ({
  ...reply,
  outcomes: reply.outcomes.map(({ table, id }) => ({ table, id, result: "rejected" })),
});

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

test("服务器的数据丢了、从空库重新开始：设备停下来问，不把仅剩的一份也清掉；选了传上去就全回来", async () => {
  const { a, b, restartServer } = createTwoDevices();
  await a.save(pebbleTable, { text: "一" });
  await a.save(pebbleTable, { text: "二" });
  await a.sync();
  await b.sync();
  restartServer({ newLedger: true });
  await expect(a.sync()).rejects.toThrow(LedgerReplacedError);
  expect(texts(await a.list(pebbleTable)).sort()).toEqual(["一", "二"]);
  await mergeWithServer(a.db);
  expect(await a.sync()).toMatchObject({ waiting: 0 });
  await replaceWithServer(b.db);
  await b.sync();
  expect(texts(await b.list(pebbleTable)).sort()).toEqual(["一", "二"]);
});

test("服务器换了库，选用服务器上的：本机清空重拉，没传的留下来传给新库", async () => {
  const { a, b, restartServer } = createTwoDevices();
  await a.save(pebbleTable, { text: "旧库里的" });
  await a.sync();
  await b.sync();
  await b.save(pebbleTable, { text: "还没传的" });
  restartServer({ newLedger: true });
  await a.save(pebbleTable, { text: "先到新库的" });
  await replaceWithServer(a.db);
  await a.sync();
  await replaceWithServer(b.db);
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

test("账本变短停下之后，放弃不收的改动也不会让它绕过去", async () => {
  const { a, serverDb } = createTwoDevices();
  const { id } = await a.save(pebbleTable, { text: "一" });
  await a.save(pebbleTable, { text: "二" });
  await a.sync();
  await a.save(pebbleTable, { id, note: "撞约束" });
  expect(await a.sync()).toMatchObject({ blocked: 1 });
  serverDb().exec("DELETE FROM ledger WHERE seq > 1");
  await expect(a.sync()).rejects.toThrow(LedgerBehindError);
  await discardBlocked(a.db);
  await expect(a.sync()).rejects.toThrow(LedgerBehindError);
});

test("服务器恢复了旧备份，恢复前的回执才到：没传的还留着，会传给恢复后的库", async () => {
  const { a, b, server, serverDb, restartServer } = createTwoDevices();
  await a.save(pebbleTable, { text: "早就传过的" });
  await a.sync();
  await b.sync();
  const swapped = Promise.withResolvers<void>();
  let hasSwapped = false;
  let otherTab: Promise<unknown> | undefined;
  a.onReply(async (path) => {
    // 另一个标签页的拉取卡在路上，等服务器换了库才拿到新库的回应
    if (path === "/api/sync/pull") {
      await swapped.promise;
      return server().pull(0, PAGE_LIMIT, new Date("2026-12-22T09:00:00.000Z"));
    }
    if (hasSwapped) return undefined;
    hasSwapped = true;
    const formerId = server().ledgerId;
    restartServer({ newLedger: true });
    replaceLedgerId(serverDb(), [formerId]);
    restartServer();
    swapped.resolve();
    return otherTab?.then(() => undefined);
  });
  otherTab = a.sync();
  await a.save(pebbleTable, { text: "路上的" });
  expect(await a.sync()).toMatchObject({ waiting: 0 });
  await a.sync();
  await b.sync();
  expect(texts(await b.list(pebbleTable)).sort()).toEqual(["路上的", "早就传过的"].sort());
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

test("回执丢了、整理又动了这一行的内容：两边最后一致，没用上的那份在服务器留底", async () => {
  const { a, b, serverDb } = createTwoDevices();
  const { id } = await a.save(pebbleTable, { text: "原来的" });
  a.onReply(() => {
    a.onReply(null);
    throw new Error("回执丢了");
  });
  await expect(a.sync()).rejects.toThrow("回执丢了");
  // 整理改邻行时就是这样：内容变了，编辑时刻照旧
  await a.db.rows
    .where("[table+id]")
    .equals(["pebbles", id])
    .modify((stored) => {
      stored.row = { ...stored.row, text: "整理过的" };
    });
  await a.sync();
  await b.sync();
  expect(texts(await a.list(pebbleTable))).toEqual(texts(await b.list(pebbleTable)));
  const kept = serverDb().prepare("SELECT row_json FROM replaced_rows").pluck().all() as string[];
  expect(kept.map((row) => JSON.parse(row).text)).toEqual(["整理过的"]);
});

test("回执丢了，重传之前另一个标签页已经读到更后面：不误报账本变短，别处的改动也不漏", async () => {
  const { a, b } = createTwoDevices();
  const { id } = await a.save(pebbleTable, { text: "这台的" });
  a.onReply(() => {
    a.onReply(null);
    throw new Error("回执丢了");
  });
  await expect(a.sync()).rejects.toThrow("回执丢了");
  await b.sync();
  await b.save(pebbleTable, { id, text: "别处改的" });
  await b.sync();
  // 另一个标签页只拉不推：这一条还没收尾，所以它跳过了，读到的位置却往前走了
  const pending = await a.db.outbox.toArray();
  a.onReply(async (path) => {
    if (path === "/api/sync/pull") await a.db.outbox.bulkPut(pending);
  });
  await a.db.outbox.clear();
  await a.sync();
  a.onReply(null);
  expect(await a.sync()).toMatchObject({ waiting: 0 });
  expect(texts(await a.list(pebbleTable))).toEqual(["别处改的"]);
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

test.each([
  ["推完少回了一条", "/api/sync/push", { outcomes: [] }],
  ["不收却没说为什么", "/api/sync/push", (reply: PushResponse) => rejectAll(reply)],
  ["说还有下一页，位置却没往前走", "/api/sync/pull", { hasMore: true, nextSince: 0 }],
  ["读到的位置比账本还长", "/api/sync/pull", { hasMore: false, nextSince: 99 }],
])("服务器回得不对（%s）：这一轮就此打住，不会一直空转", async (_, broken, change) => {
  const { a, b } = createTwoDevices();
  await b.save(pebbleTable, { text: "别处的" });
  await b.sync();
  await a.save(pebbleTable, { text: "这台的" });
  a.onReply((path, reply) => {
    if (a.requests.length > 5) throw new Error("一直在空转");
    if (path !== broken) return undefined;
    return typeof change === "function" ? change(reply as PushResponse) : { ...(reply as object), ...change };
  });
  const outcome = await a.sync().then(
    ({ blocked }) => (blocked === 1 ? "标成不收" : "当成没事"),
    (error: Error) => error.message,
  );
  expect(outcome).toMatch(/对不上|没有往前走|标成不收/);
  expect(await a.db.readState("cursor")).not.toBe(99);
});

test("推的被别处压过、别处又改了另一行：那一行也拉得到", async () => {
  const { a, b, elapse } = createTwoDevices();
  const { id } = await a.save(pebbleTable, { text: "一" });
  await a.sync();
  await b.sync();
  await a.save(pebbleTable, { id, text: "这台先改的" });
  elapse(1_000);
  await b.save(pebbleTable, { id, text: "别处后改的" });
  await b.sync();
  await a.sync();
  expect(texts(await a.list(pebbleTable))).toEqual(["别处后改的"]);
  // 一条被压过，账本也正好只多一条：条数对得上，但那一条不是自己的
  await a.save(pebbleTable, { id, text: "又先改的" });
  elapse(1_000);
  await b.save(pebbleTable, { id, text: "又后改的" });
  await b.save(pebbleTable, { text: "另一行" });
  await b.sync();
  await a.save(pebbleTable, { id: "无关", text: "带上一条能落库的" });
  await a.sync();
  expect(texts(await a.list(pebbleTable)).sort()).toEqual(["又后改的", "另一行", "带上一条能落库的"].sort());
});

test("放弃不收的那条时，还没传的别的改动不受影响", async () => {
  const { a } = createTwoDevices();
  await a.save(pebbleTable, { text: "不收的", note: "撞约束" });
  await a.sync();
  await a.save(pebbleTable, { text: "刚存的" });
  await discardBlocked(a.db);
  expect(texts(await a.list(pebbleTable))).toEqual(["刚存的"]);
  expect(await a.sync()).toMatchObject({ pushed: 1, waiting: 0, blocked: 0 });
});

test("删一条本机没有的：什么都不做，不往服务器传", async () => {
  const { a } = createTwoDevices();
  await a.remove(pebbleTable, "没有这条");
  expect(await a.db.outbox.count()).toBe(0);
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

test("同步完记一笔「取到过了」；清掉本机重取时要重新算", async () => {
  const { a } = createTwoDevices();
  expect(await a.db.readState("syncedOnce")).toBeUndefined();
  a.setOffline(true);
  await a.sync().catch(() => undefined);
  expect(await a.db.readState("syncedOnce")).toBeUndefined();
  a.setOffline(false);
  await a.sync();
  expect(await a.db.readState("syncedOnce")).toBe(true);
  await replaceWithServer(a.db);
  expect(await a.db.readState("syncedOnce")).toBeUndefined();
});
