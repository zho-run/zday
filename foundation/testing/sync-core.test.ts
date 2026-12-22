import { expect, test } from "vitest";
import { PAGE_LIMIT, pullRequestSchema } from "#core/sync-protocol.ts";
import type { SyncTable } from "#core/sync-table.ts";
import { type Pebble, pebbleTable, spanTable } from "./toy-tables.ts";
import { createTwoDevices } from "./two-devices.ts";

test("存、改、删都到对面；删除记录重复拉到也不出错", async () => {
  const { a, b } = createTwoDevices();
  const kept = await a.save(pebbleTable, { text: "一" });
  const removed = await a.save(pebbleTable, { text: "二" });
  await a.sync();
  await b.sync();
  expect((await b.list(pebbleTable)).map(({ text }) => text)).toEqual(["二", "一"]);
  await a.save(pebbleTable, { id: kept.id, text: "一改" });
  await a.remove(pebbleTable, removed.id);
  await a.sync();
  await b.sync();
  await b.db.writeState("cursor", 0);
  await b.sync();
  expect(await b.list(pebbleTable)).toEqual(await a.list(pebbleTable));
  expect((await b.list(pebbleTable)).map(({ text }) => text)).toEqual(["一改"]);
});

test("拉到一半断网：下次从断的地方接着拉，一条不少", async () => {
  const { a, b } = createTwoDevices();
  const total = PAGE_LIMIT * 2 + 201;
  for (let index = 0; index < total; index += 1) await a.save(pebbleTable, { text: String(index) });
  await a.sync();
  b.onReply(() => b.setOffline(true));
  await expect(b.sync()).rejects.toThrow("断网");
  expect(await b.list(pebbleTable)).toHaveLength(PAGE_LIMIT);
  b.onReply(null);
  b.setOffline(false);
  b.requests.length = 0;
  await b.sync();
  expect(pullRequestSchema.parse(b.requests[0]?.body).since).toBe(PAGE_LIMIT);
  expect(await b.list(pebbleTable)).toHaveLength(total);
});

test.each([
  ["先改的先上线", ["a", "b"]],
  ["先改的后上线", ["b", "a"]],
] as const)("两台断网时改了同一行（%s）：都变成后改的那份", async (_, order) => {
  const devices = createTwoDevices();
  const { id } = await devices.a.save(pebbleTable, { text: "原来" });
  await devices.a.sync();
  await devices.b.sync();
  await devices.a.save(pebbleTable, { id, text: "先改的" });
  await devices.b.save(pebbleTable, { id, text: "后改的" });
  for (const name of [...order, ...order]) await devices[name].sync();
  expect((await devices.a.list(pebbleTable)).map(({ text }) => text)).toEqual(["后改的"]);
  expect(await devices.b.list(pebbleTable)).toEqual(await devices.a.list(pebbleTable));
});

test("旧 App 不认识的字段和表：经它编辑、同步一轮后都还在", async () => {
  const { note: _, ...oldColumns } = pebbleTable.columns;
  const oldPebbles: SyncTable<Pebble> = { ...pebbleTable, columns: oldColumns };
  const { a, b } = createTwoDevices({ tablesOfB: [oldPebbles] });
  const { id } = await a.save(pebbleTable, { text: "一", note: "新字段" });
  const span = await a.save(spanTable, { from: 0, to: 10, label: "新表" });
  await a.sync();
  await b.sync();
  await b.save(oldPebbles, { id, text: "旧 App 改的" });
  await b.sync();
  await a.sync();
  expect(await a.list(pebbleTable)).toMatchObject([{ text: "旧 App 改的", note: "新字段" }]);
  expect(await a.list(spanTable)).toEqual([span]);
});
