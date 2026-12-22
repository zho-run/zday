import { beforeEach, expect, test, vi } from "vitest";
import type { PushChange } from "#core/sync-protocol.ts";
import { type Pebble, pebbleServer, pebbleTable } from "#foundation/testing/toy-tables.ts";
import { type Database, migrate, openDatabase } from "./database.ts";
import { createRowStore, type RowStore } from "./row-store.ts";

const NOW = new Date("2026-12-22T12:00:00.000Z");
const at = (time: string) => `2026-12-22T${time}:00.000Z`;

let db: Database;
let store: RowStore;
let pushCount = 0;

beforeEach(() => {
  db = openDatabase(":memory:");
  store = createRowStore(db, [pebbleTable], [pebbleServer]);
});

const upsert = (id: string, time: string, fields: Partial<Pebble> = {}): PushChange => ({
  action: "upsert",
  table: "pebbles",
  id,
  editedAt: at(time),
  fields: { createdAt: at("01:00"), text: "石子", note: null, badge: null, ...fields },
});
const remove = (id: string, time: string): PushChange => ({
  action: "delete",
  table: "pebbles",
  id,
  editedAt: at(time),
});
const push = (...changes: PushChange[]) => {
  pushCount += 1;
  return store.push({ requestId: `request-${pushCount}`, changes }, NOW);
};
const pull = (since: number) => store.pull(since, 500, NOW);
const stored = (id: string) => pull(0).rows.find((row) => row.id === id)?.row;
const replaced = () =>
  db.prepare("SELECT row_id AS id, reason, row_json AS json FROM replaced_rows ORDER BY id").all();

test("没带的字段不动，带 null 才清空", () => {
  push(upsert("a", "02:00", { note: "甲" }));
  push({ action: "upsert", table: "pebbles", id: "a", editedAt: at("03:00"), fields: { text: "改过" } });
  expect(stored("a")).toMatchObject({ text: "改过", note: "甲", createdAt: at("01:00") });
  push({ action: "upsert", table: "pebbles", id: "a", editedAt: at("04:00"), fields: { note: null } });
  expect(stored("a")).toMatchObject({ text: "改过", note: null });
});

test("早的编辑后到，不盖掉晚的，输掉的内容留底", () => {
  push(upsert("a", "05:00", { text: "晚的" }));
  const [outcome] = push(upsert("a", "04:00", { text: "早的" })).outcomes;
  expect(outcome).toMatchObject({ result: "superseded", current: { row: { text: "晚的" } } });
  expect(stored("a")).toMatchObject({ text: "晚的" });
  expect(replaced()).toMatchObject([{ id: "a", reason: "late", json: expect.stringContaining("早的") }]);
});

test("被改掉、被删掉的旧版本整行留底", () => {
  push(upsert("a", "02:00", { text: "第一版" }));
  push(upsert("a", "03:00", { text: "第二版" }));
  push(remove("a", "04:00"));
  expect(replaced()).toMatchObject([
    { reason: "edited", json: expect.stringContaining("第一版") },
    { reason: "deleted", json: expect.stringContaining("第二版") },
  ]);
});

test("改得比删得晚就活过来，删得晚就删掉，跟先到后到无关", () => {
  push(
    upsert("改得晚-a", "02:00"),
    upsert("改得晚-b", "02:00"),
    upsert("删得晚-a", "02:00"),
    upsert("删得晚-b", "02:00"),
  );
  push(remove("改得晚-a", "03:00"), upsert("改得晚-a", "04:00", { text: "活" }));
  push(upsert("改得晚-b", "04:00", { text: "活" }), remove("改得晚-b", "03:00"));
  push(remove("删得晚-a", "04:00"), upsert("删得晚-a", "03:00"));
  push(upsert("删得晚-b", "03:00"), remove("删得晚-b", "04:00"));
  expect(stored("改得晚-a")).toMatchObject({ text: "活" });
  expect(stored("改得晚-b")).toMatchObject({ text: "活" });
  expect(stored("删得晚-a")).toBeNull();
  expect(stored("删得晚-b")).toBeNull();
});

test("删除也会发给设备", () => {
  push(upsert("a", "02:00"));
  const before = store.latestSeq();
  push(remove("a", "03:00"));
  expect(pull(before).rows).toEqual([{ table: "pebbles", id: "a", editedAt: at("03:00"), row: null }]);
});

test("一条不合格，同批其他照常落库", () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const response = push(
    upsert("a", "02:00"),
    upsert("b", "02:00", { text: "" }),
    upsert("c", "02:00", { note: "撞约束" }),
    { action: "upsert", table: "没这张表", id: "d", editedAt: at("02:00"), fields: {} },
    upsert("e", "02:00"),
  );
  expect(response.outcomes.map(({ result, reason }) => reason ?? result)).toEqual([
    "applied",
    "invalid",
    "invalid",
    "unknown_table",
    "applied",
  ]);
  expect(response.appliedCount).toBe(2);
  expect(pull(0).rows.map(({ id }) => id)).toEqual(["a", "e"]);
});

test("库本身出错时整批失败，等设备重试，不能怪到内容头上", () => {
  db.exec("DROP TABLE pebbles");
  expect(() => push(upsert("a", "02:00"))).toThrow(/no such table/);
  expect(store.latestSeq()).toBe(0);
});

test("只由服务器写的字段，设备改不动，也清不掉", () => {
  push(upsert("a", "02:00"));
  store.writeServerFields("pebbles", "a", { badge: "服务器写的" });
  const [outcome] = push(upsert("a", "03:00", { text: "改过", badge: "冒充的" })).outcomes;
  expect(outcome).toMatchObject({
    result: "applied",
    current: { row: { text: "改过", badge: "服务器写的" } },
  });
  expect(() => store.writeServerFields("pebbles", "a", { text: "越权" })).toThrow(/不归服务器写/);
});

test("服务器补字段会发给设备，但不压掉更早时刻的离线编辑", () => {
  push(upsert("a", "02:00"));
  const before = store.latestSeq();
  store.writeServerFields("pebbles", "a", { badge: "补上" });
  expect(pull(before).rows).toMatchObject([{ id: "a", editedAt: at("02:00"), row: { badge: "补上" } }]);
  store.writeServerFields("pebbles", "a", { badge: "补上" });
  expect(store.latestSeq()).toBe(before + 1);
  expect(push(upsert("a", "02:01", { text: "离线改的" })).outcomes[0]?.result).toBe("applied");
  expect(stored("a")).toMatchObject({ text: "离线改的", badge: "补上" });
});

test("钟快的设备：未来时刻按服务器此刻算，并告诉设备", () => {
  const [outcome] = push(upsert("a", "23:00")).outcomes;
  expect(outcome).toMatchObject({ result: "applied", current: { editedAt: NOW.toISOString() } });
  expect(stored("a")).toMatchObject({ updatedAt: NOW.toISOString() });
});

test("钟快的设备删掉的行，别的设备之后还能改回来", () => {
  push(upsert("a", "02:00"));
  push(remove("a", "23:00"));
  const later = new Date(NOW.getTime() + 60_000);
  const edit = {
    ...upsert("a", "02:00", { text: "改回来" }),
    editedAt: new Date(NOW.getTime() + 30_000).toISOString(),
  };
  expect(store.push({ requestId: "删后再改", changes: [edit] }, later).outcomes[0]?.result).toBe("applied");
});

test("创建时刻定了就不再变，也不能是未来", () => {
  push(upsert("a", "02:00"));
  push(upsert("a", "03:00", { createdAt: at("02:30") }));
  push(upsert("b", "02:00", { createdAt: at("23:00") }));
  expect(stored("a")).toMatchObject({ createdAt: at("01:00") });
  expect(stored("b")).toMatchObject({ createdAt: NOW.toISOString() });
});

test("落库的和发来的一样，就不用再带回去", () => {
  const change = upsert("a", "02:00");
  expect(push(change).outcomes[0]?.current).toBeUndefined();
});

test("同一批重发：不再落库，结果照旧；账本位置和那几行的样子说的是现在", () => {
  const request = { requestId: "同一批-0001", changes: [upsert("a", "02:00")] };
  expect(store.push(request, NOW)).toMatchObject({ latestSeq: 1, appliedCount: 1 });
  push(upsert("a", "03:00", { text: "别处改的" }));
  expect(store.push(request, NOW)).toMatchObject({
    latestSeq: 2,
    appliedCount: 0,
    outcomes: [{ result: "applied", current: { row: { text: "别处改的" } } }],
  });
  expect(store.latestSeq()).toBe(2);
  expect(replaced()).toMatchObject([{ reason: "edited" }]);
});

test("换了编号重发同样的内容，不当成输掉的编辑留底", () => {
  push(upsert("a", "02:00"));
  store.writeServerFields("pebbles", "a", { badge: "补上" });
  expect(push(upsert("a", "02:00")).outcomes[0]?.result).toBe("superseded");
  expect(replaced()).toEqual([]);
});

test("分页取全，不重不漏", () => {
  for (let start = 0; start < 1201; start += 500) {
    const size = Math.min(500, 1201 - start);
    push(...Array.from({ length: size }, (_, offset) => upsert(`行${start + offset}`, "02:00")));
  }
  const seen: string[] = [];
  const cursors = [0];
  let hasMore = true;
  while (hasMore) {
    const page = pull(cursors.at(-1) ?? 0);
    seen.push(...page.rows.map(({ id }) => id));
    cursors.push(page.nextSince);
    hasMore = page.hasMore;
  }
  expect(seen).toHaveLength(1201);
  expect(new Set(seen).size).toBe(1201);
  expect(cursors).toEqual([0, 500, 1000, 1201]);
});

test("一页太大就先发一部分，接着拉得完；单独一条再长也发得出去", () => {
  const long = "长".repeat(600_000);
  push(upsert("a", "02:00", { note: long }), upsert("b", "02:00", { note: long }), upsert("c", "02:00"));
  const first = pull(0);
  expect(first).toMatchObject({ hasMore: true, nextSince: 1, rows: [{ id: "a" }] });
  expect(pull(first.nextSince)).toMatchObject({
    hasMore: false,
    nextSince: 3,
    rows: [{ id: "b" }, { id: "c" }],
  });
});

test.each([
  [
    "schema 里有、columns 里漏了",
    { columns: { text: { column: "text" }, badge: { column: "badge_text" } } },
    /note/,
  ],
  ["serverOnly 写错了名字", { serverOnly: ["bagde"] }, /bagde/],
])("表声明对不上（%s）：不启动，不悄悄丢字段", (_, mistake, named) => {
  expect(() => createRowStore(db, [{ ...pebbleTable, ...mistake }], [pebbleServer])).toThrow(named);
});

test("留底满 30 天才清", () => {
  push(upsert("a", "02:00"));
  push(upsert("a", "03:00"));
  const daysLater = (days: number) => new Date(NOW.getTime() + days * 86_400_000);
  expect(store.pruneReplaced(daysLater(29))).toBe(0);
  expect(store.pruneReplaced(daysLater(31))).toBe(1);
});

test("回执过一天就清，不越攒越多", () => {
  push(upsert("a", "02:00"));
  store.push(
    { requestId: "两天后的", changes: [upsert("b", "02:00")] },
    new Date(NOW.getTime() + 2 * 86_400_000),
  );
  expect(db.prepare("SELECT request_id FROM push_receipts").pluck().all()).toEqual(["两天后的"]);
});

test("建表步骤只走没走过的；程序比库旧就不启动", () => {
  migrate(db, "试", ["CREATE TABLE one (id TEXT)"]);
  migrate(db, "试", ["CREATE TABLE one (id TEXT)", "CREATE TABLE two (id TEXT)"]);
  expect(db.prepare("SELECT COUNT(*) FROM two").pluck().get()).toBe(0);
  expect(() => migrate(db, "试", ["CREATE TABLE one (id TEXT)"])).toThrow(/程序比库旧/);
});

test("重开同一个库，账本编号不变", () => {
  expect(createRowStore(db, [pebbleTable], [pebbleServer]).ledgerId).toBe(store.ledgerId);
});
