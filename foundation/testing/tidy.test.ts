import { expect, test } from "vitest";
import { type PushOutcome, pushResponseSchema } from "#core/sync-protocol.ts";
import { type Span, spanTable } from "./toy-tables.ts";
import { createTwoDevices, type Device } from "./two-devices.ts";

const shape = (spans: Span[]) =>
  spans.sort((a, b) => a.from - b.from).map(({ from, to, label }) => `${label}[${from},${to})`);
const syncAll = async (...devices: Device[]) => {
  for (const device of [...devices, ...devices]) await device.sync();
};
/** 两台设备和服务器逐行相等，且没有任何两条重叠。 */
async function expectSettled(
  { a, b, serverRows }: { a: Device; b: Device; serverRows: Span[] },
  expected: string[],
) {
  const onA = await a.list(spanTable);
  expect(shape([...onA])).toEqual(expected);
  const byId = (spans: Span[]) => [...spans].sort((x, y) => (x.id < y.id ? -1 : 1));
  expect(byId(await b.list(spanTable))).toEqual(byId(onA));
  expect(byId(serverRows)).toEqual(byId(onA));
  expect([await a.db.outbox.count(), await b.db.outbox.count()]).toEqual([0, 0]);
}
function setup() {
  const devices = createTwoDevices();
  const serverRows = () =>
    devices
      .server()
      .pull(0, 500, new Date())
      .rows.flatMap(({ row }) => (row ? [row as unknown as Span] : []));
  return { ...devices, serverRows };
}

test.each([
  ["落在中间，旧的成两段", [4, 6], ["旧[0,4)", "新[4,6)", "旧[6,10)"]],
  ["压住尾巴，旧的裁短", [7, 12], ["旧[0,7)", "新[7,12)"]],
  ["压住开头，旧的往后缩", [-3, 2], ["新[-3,2)", "旧[2,10)"]],
  ["完全盖住，旧的没了", [-1, 11], ["新[-1,11)"]],
  ["只是挨着，谁都不动", [10, 12], ["旧[0,10)", "新[10,12)"]],
])("%s", async (_, [from, to], expected) => {
  const { a, b, serverDb, serverRows } = setup();
  await a.save(spanTable, { from: 0, to: 10, label: "旧" });
  await syncAll(a, b);
  await b.save(spanTable, { from, to, label: "新" });
  expect(shape(await b.list(spanTable))).toEqual(expected);
  await syncAll(b, a);
  await expectSettled({ a, b, serverRows: serverRows() }, expected);
  const kept = serverDb()
    .prepare("SELECT COUNT(*) FROM replaced_rows WHERE table_name = 'spans'")
    .pluck()
    .get();
  // 让位的旧样子都要留底；谁都没动就不留
  expect(Number(kept) > 0).toBe(!expected.includes("旧[0,10)"));
});

test.each([
  ["先编辑的先到", false],
  ["先编辑的后到", true],
])("两台离线各写一段互相重叠的（%s）：后编辑的完整，先编辑的让位", async (_, reversed) => {
  const { a, b, serverRows, serverDb } = setup();
  await a.save(spanTable, { from: 0, to: 10, label: "先" });
  await b.save(spanTable, { from: 4, to: 6, label: "后" });
  await syncAll(...(reversed ? [b, a] : [a, b]));
  await expectSettled({ a, b, serverRows: serverRows() }, ["先[0,4)", "后[4,6)", "先[6,10)"]);
  const kept = serverDb()
    .prepare("SELECT row_json FROM replaced_rows WHERE reason = 'trimmed'")
    .pluck()
    .all();
  expect(kept.map((json) => JSON.parse(json as string))).toMatchObject([{ from: 0, to: 10, label: "先" }]);
});

test("还没传的一段被切开，又接着改了前半段：后半段也传得上去", async () => {
  const { a, b, serverRows } = setup();
  const { id } = await a.save(spanTable, { from: 0, to: 10, label: "旧" });
  await a.save(spanTable, { from: 4, to: 6, label: "新" });
  await a.save(spanTable, { id, label: "改名" });
  await syncAll(a, b);
  await expectSettled({ a, b, serverRows: serverRows() }, ["改名[0,4)", "新[4,6)", "旧[6,10)"]);
});

test("一段被服务器裁短后，别的设备离线改的备注照样算数", async () => {
  const { a, b, serverRows } = setup();
  const { id } = await a.save(spanTable, { from: 0, to: 10, label: "旧" });
  await syncAll(a, b);
  await a.save(spanTable, { id, label: "改名" });
  await b.save(spanTable, { from: 8, to: 12, label: "新" });
  await b.sync();
  await syncAll(a, b);
  await expectSettled({ a, b, serverRows: serverRows() }, ["改名[0,8)", "新[8,12)"]);
});

test("整段被盖掉后，别的设备更早改长的那份才传来：没盖住的部分还在", async () => {
  const { a, b, serverRows } = setup();
  const { id } = await a.save(spanTable, { from: 0, to: 10, label: "旧" });
  await syncAll(a, b);
  await a.save(spanTable, { id, to: 20 });
  await b.save(spanTable, { from: -1, to: 11, label: "新" });
  await syncAll(b, a);
  await expectSettled({ a, b, serverRows: serverRows() }, ["新[-1,11)", "旧[11,20)"]);
});

test("回执带回来的是整批落完的样子：同一批里先后互相压住的，界面不闪", async () => {
  const { a } = setup();
  await a.save(spanTable, { id: "1", from: 0, to: 10, label: "旧" });
  await a.sync();
  await a.save(spanTable, { id: "2", from: 4, to: 6, label: "新" });
  let outcomes: PushOutcome[] = [];
  a.onReply((path, reply) => {
    if (path === "/api/sync/push") outcomes = pushResponseSchema.parse(reply).outcomes;
  });
  await a.sync();
  // 本机存下时已经整理好，跟服务器最后的样子一致，就不用带任何东西回来
  expect(outcomes.map(({ current }) => current)).toEqual([undefined, undefined, undefined]);
});

test("同一段反复被切，编号不会越来越长", async () => {
  const { a, b, serverRows } = setup();
  await a.save(spanTable, { from: 0, to: 100, label: "整" });
  for (let at = 10; at < 100; at += 10) await a.save(spanTable, { from: at, to: at + 1, label: "点" });
  await syncAll(a, b);
  expect(serverRows()).toHaveLength(19);
  expect(await b.list(spanTable)).toHaveLength(19);
});
