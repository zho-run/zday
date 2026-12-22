import "fake-indexeddb/auto";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import SqliteDatabase from "better-sqlite3";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { pullRequestSchema, pushRequestSchema } from "#core/sync-protocol.ts";
import { clipTable } from "#features/clip/define.ts";
import { doneItemTable } from "#features/done-item/define.ts";
import { routineCheckTable, routineTable, slotsBetween } from "#features/routine/define.ts";
import { categoryTable, timeEntryTable } from "#features/time/define.ts";
import { LocalDb } from "#foundation/client/local-db.ts";
import { listRows, saveRow } from "#foundation/client/rows.ts";
import {
  LedgerReplacedError,
  replaceWithServer,
  type SyncRequest,
  syncOnce,
} from "#foundation/client/sync/sync-once.ts";
import { openDatabase } from "#foundation/server/database.ts";
import { createRowStore } from "#foundation/server/row-store.ts";
import { featureDefines } from "#registry/define.ts";
import { featureServers } from "#registry/server.ts";
import { importOld } from "./import-old.ts";
import { makeOldDb, midnight, type OldContent, oldOccurrence, oldRule, STAMP } from "./make-old-db.ts";

/** 打开这个开关，写随手存那张表时就出错。 */
const failure = vi.hoisted(() => ({ isWritingClipsBroken: false }));
vi.mock("#foundation/server/table-access.ts", async (load) => {
  const real = await load<typeof import("#foundation/server/table-access.ts")>();
  return {
    openTableAccess: (...args: Parameters<typeof real.openTableAccess>) => {
      const access = real.openTableAccess(...args);
      return {
        ...access,
        write: (row: Parameters<typeof access.write>[0]) => {
          if (failure.isWritingClipsBroken && access.table.name === "clips") {
            throw new SqliteDatabase.SqliteError("database or disk is full", "SQLITE_FULL");
          }
          access.write(row);
        },
      };
    },
  };
});

let folder: string;
let sourcePath: string;
let targetPath: string;
let openedCount = 0;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "zday-import-"));
  sourcePath = join(folder, "old.db");
  targetPath = join(folder, "new.db");
  failure.isWritingClipsBroken = false;
});
afterEach(() => rmSync(folder, { recursive: true, force: true }));

const run = (content: OldContent) => {
  rmSync(sourcePath, { force: true });
  makeOldDb(sourcePath, content);
  return importOld({ sourcePath, targetPath });
};

/** 用服务器的代码打开新库。 */
function withStore<Result>(read: (store: ReturnType<typeof createRowStore>) => Result): Result {
  const db = openDatabase(targetPath);
  try {
    const tables = featureDefines.flatMap((feature) => feature.tables);
    return read(createRowStore(db, tables, featureServers));
  } finally {
    db.close();
  }
}

const imported = () =>
  withStore((store) => ({
    categories: store.list(categoryTable),
    entries: store.list(timeEntryTable).toSorted((a, b) => a.startAt.localeCompare(b.startAt)),
    clips: store.list(clipTable),
    routines: store.list(routineTable),
    checks: store.list(routineCheckTable),
    doneItems: store.list(doneItemTable),
  }));

const routineOf = (id: string) => {
  const found = imported().routines.find((routine) => routine.id === id);
  if (!found) throw new Error(`没导进来：${id}`);
  return found;
};
const checkOf = (id: string) => imported().checks.find((check) => check.id === id);

function dumpTables() {
  const db = new SqliteDatabase(targetPath, { readonly: true });
  try {
    const names = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
      .pluck()
      .all();
    return Object.fromEntries(
      (names as string[]).map((name) => [name, db.prepare(`SELECT * FROM "${name}"`).all()]),
    );
  } finally {
    db.close();
  }
}

const ledgerIdOf = (tables: ReturnType<typeof dumpTables>) =>
  (tables.foundation_state as { key: string; value: string }[]).find(({ key }) => key === "ledgerId")?.value;
const withoutLedgerId = (tables: ReturnType<typeof dumpTables>) => ({
  ...tables,
  foundation_state: (tables.foundation_state as { key: string }[]).filter(({ key }) => key !== "ledgerId"),
});

const entry = (id: string, start: string, end: string) => ({ id, start_time: start, end_time: end });
const at = (clock: string) => `2026-12-01T${clock}Z`;

const EVERYTHING: OldContent = {
  categories: [{ id: "group" }, { id: "cat", parent_id: "group", is_archived: 1, color: "#abc" }],
  time_entries: [
    entry("e1", at("01:00:20.500"), at("01:30:40.000")),
    entry("e2", at("01:30:40.000"), at("02:00:00.000")),
  ],
  quick_notes: [{ id: "note", source: "agent", source_label: "某个程序" }],
  tasks: [
    oldRule("rule", "2026-11-30", { freq: "daily" }),
    { id: "tpl-a", parent_id: "rule", title: "步骤一", sort_order: 1 },
    { id: "tpl-b", parent_id: "rule", title: "步骤二", sort_order: 2 },
    oldOccurrence("rule", "2026-11-30", { done: 1, completed_at: at("03:00:00.000") }),
    { id: "occ:rule:2026-11-30:child:tpl-a", parent_id: "occ:rule:2026-11-30", done: 1, completed_at: STAMP },
    { id: "occ:rule:2026-11-30:child:tpl-b", parent_id: "occ:rule:2026-11-30" },
    { id: "ext-20261130-abcd1234-99999999", done: 1, completed_at: at("04:00:00.000"), created_at: STAMP },
    { id: "plain", title: "普通任务" },
  ],
};

test("同一份旧库导两次，新库逐行一样，只有账本编号换了，也没记下旧编号", () => {
  expect(run(EVERYTHING).problems).toEqual([]);
  const first = dumpTables();
  expect(importOld({ sourcePath, targetPath }).problems).toEqual([]);
  const second = dumpTables();
  expect(withoutLedgerId(second)).toEqual(withoutLedgerId(first));
  expect(ledgerIdOf(second)).not.toBe(ledgerIdOf(first));
  expect(JSON.stringify(second.foundation_state)).not.toContain("formerLedgerIds");
  expect(imported()).toMatchObject({
    categories: expect.arrayContaining([
      expect.objectContaining({ id: "cat", color: "#aabbcc", archivedAt: STAMP }),
    ]),
    doneItems: [
      {
        id: "day-extract:ext-20261130-abcd1234-99999999",
        sourceRef: "abcd1234",
        startedAt: STAMP,
        doneAt: at("04:00:00.000"),
      },
    ],
    clips: [{ id: "note", source: "agent", sourceLabel: "某个程序" }],
  });
  expect(checkOf("rule/2026-11-30/tpl-a")).toMatchObject({ state: "done", stepId: "tpl-a" });
  expect(checkOf("rule/2026-11-30/tpl-b")).toBeUndefined();
  expect(routineOf("rule").steps).toEqual([
    { id: "tpl-a", title: "步骤一" },
    { id: "tpl-b", title: "步骤二" },
  ]);
});

test("带秒的相邻几段取整后不叠、不丢、不变成零长度", () => {
  run({
    time_entries: [
      entry("long", at("01:00:20.000"), at("01:30:10.000")),
      // 这两段都不足一分钟，往下取整会变成零长度
      entry("short-a", at("01:30:10.000"), at("01:30:30.000")),
      entry("short-b", at("01:30:30.000"), at("01:30:50.000")),
      entry("next", at("01:30:50.000"), at("02:00:59.000")),
    ],
  });
  const entries = imported().entries;
  expect(entries.map(({ id, startAt, endAt }) => [id, startAt, endAt])).toEqual([
    ["long", at("01:00:00.000"), at("01:30:00.000")],
    ["short-a", at("01:30:00.000"), at("01:31:00.000")],
    ["short-b", at("01:31:00.000"), at("01:32:00.000")],
    ["next", at("01:32:00.000"), at("02:00:00.000")],
  ]);
});

test("旧库里本来就重叠的记录原样导入，不被让位规则裁掉，报告里点名", () => {
  const { report } = run({
    time_entries: [
      entry("first", at("01:00:00.000"), at("03:00:00.000")),
      { ...entry("second", at("02:00:00.000"), at("04:00:00.000")), updated_at: at("05:00:00.000") },
    ],
  });
  expect(imported().entries.map(({ startAt, endAt }) => [startAt, endAt])).toEqual([
    [at("01:00:00.000"), at("03:00:00.000")],
    [at("02:00:00.000"), at("04:00:00.000")],
  ]);
  expect(report).toContain("first 与 second");
});

test("编号、创建时刻、编辑时刻原样保留，比现在还晚的也不按导入时刻改", () => {
  run({
    quick_notes: [
      { id: "old", created_at: "2025-01-02T03:04:05.006Z", updated_at: "2025-02-03T04:05:06.007Z" },
      { id: "fast-clock", created_at: "2031-01-01T00:00:00.000Z", updated_at: "2031-01-01T00:00:00.001Z" },
    ],
  });
  expect(
    imported()
      .clips.map(({ id, createdAt, updatedAt }) => [id, createdAt, updatedAt])
      .sort(),
  ).toEqual([
    ["fast-clock", "2031-01-01T00:00:00.000Z", "2031-01-01T00:00:00.001Z"],
    ["old", "2025-01-02T03:04:05.006Z", "2025-02-03T04:05:06.007Z"],
  ]);
});

test("晚上 11 点和刚过零点完成的例行，都算在上海时间的那一天", () => {
  run({
    tasks: [
      oldRule("rule", "2026-12-01", { freq: "daily" }),
      // 上海 12-01 23:00
      oldOccurrence("rule", "2026-12-01", { done: 1, completed_at: "2026-12-01T15:00:00.000Z" }),
      // 上海 12-03 00:30，UTC 还是 12-02
      oldOccurrence("rule", "2026-12-02", { done: 1, completed_at: "2026-12-02T16:30:00.000Z" }),
    ],
  });
  expect(checkOf("rule/2026-12-01")).toMatchObject({ doneOn: "2026-12-01", slot: "2026-12-01" });
  expect(checkOf("rule/2026-12-02")).toMatchObject({ doneOn: "2026-12-03", slot: "2026-12-02" });
});

test("既标完成又标跳过的算完成；只跳过的记在点跳过那天；没处理的不导但列出来", () => {
  const { report } = run({
    tasks: [
      oldRule("rule", "2026-11-28", { freq: "daily" }),
      oldOccurrence("rule", "2026-11-28", { done: 1, skipped: 1, completed_at: at("03:00:00.000") }),
      oldOccurrence("rule", "2026-11-29", { skipped: 1, updated_at: at("04:00:00.000") }),
      oldOccurrence("rule", "2026-12-01"),
    ],
  });
  expect(checkOf("rule/2026-11-28")).toMatchObject({ state: "done", doneOn: "2026-12-01" });
  expect(checkOf("rule/2026-11-29")).toMatchObject({ state: "skipped", doneOn: "2026-12-01" });
  expect(checkOf("rule/2026-12-01")).toBeUndefined();
  expect(report).toContain("还没处理过（1）：occ:rule:2026-12-01");
});

test("卡在几个月前那一次上的规则导为停用；只是这一次还没做的不停", () => {
  run({
    tasks: [
      oldRule("stuck", "2026-05-01", { freq: "daily" }),
      oldOccurrence("stuck", "2026-05-03"),
      oldRule("today", "2026-05-01", { freq: "daily" }),
      oldOccurrence("today", "2026-05-03"),
      oldOccurrence("today", "2026-12-01"),
      // 每年一次：搁得久，但下一次还没轮到
      oldRule("yearly", "2026-03-01", { freq: "monthly", interval: 12, byMonthday: [1] }),
      oldOccurrence("yearly", "2026-03-01"),
      // 从没做过也没卡：最近才建的
      oldRule("fresh", "2026-11-20", { freq: "daily" }),
      oldOccurrence("fresh", "2026-11-20"),
    ],
  });
  expect(routineOf("stuck").stoppedAt).toBe(midnight("2026-05-03"));
  expect(["today", "yearly", "fresh"].map((id) => routineOf(id).stoppedAt)).toEqual([null, null, null]);
});

test("隔周、隔月的规则搬过来，轮到的还是旧版那几天，不错开一个周期", () => {
  run({
    tasks: [
      // 12-02 是周三：旧版从它所在的那周数起，下一个周一是 12-14
      oldRule("weekly", "2026-12-02", { freq: "weekly", interval: 2, byWeekday: [1] }),
      // 10-15 起每两个月的 1 号：旧版是 12、2 月，不是 11、1 月
      oldRule("monthly", "2026-10-15", { freq: "monthly", interval: 2, byMonthday: [1] }),
      oldRule("month-end", "2026-10-15", { freq: "monthly", byMonthday: [-1] }),
    ],
  });
  expect(slotsBetween(routineOf("weekly"), "2026-12-02", "2026-12-31")).toEqual(["2026-12-14", "2026-12-28"]);
  expect(slotsBetween(routineOf("monthly"), "2026-10-15", "2027-02-28")).toEqual([
    "2026-12-01",
    "2027-02-01",
  ]);
  expect(slotsBetween(routineOf("month-end"), "2026-11-01", "2026-11-30")).toEqual(["2026-11-30"]);
});

test("每月 31 号的规则：新版小月也会轮到，跟旧版不一样，报告里点名；月末规则没变，不点", () => {
  const { report } = run({
    tasks: [
      oldRule("day-31", "2026-12-01", { freq: "monthly", byMonthday: [31] }),
      oldRule("month-end", "2026-12-01", { freq: "monthly", byMonthday: [-1] }),
    ],
  });
  expect(report).toMatch(/直接跳过，新版改在月底那天（1）：day-31$/m);
});

test("新版表达不了的节奏导为停用；做完再算的每天规则按做完再算", () => {
  run({
    tasks: [
      oldRule("two-days", "2026-12-01", { freq: "monthly", byMonthday: [1, 15] }),
      oldRule("limited", "2026-12-01", { freq: "daily", count: 3 }),
      oldRule("after", "2026-12-01", { freq: "daily", interval: 3, basis: "completion" }),
    ],
  });
  expect(routineOf("two-days").stoppedAt).not.toBeNull();
  expect(routineOf("limited").stoppedAt).not.toBeNull();
  expect(routineOf("after")).toMatchObject({ rhythm: { kind: "afterDone", days: 3 }, stoppedAt: null });
});

test("不合规的行不让整次失败，也不悄悄消失：其余照导，没导的逐条列出、数目对得上", () => {
  const steps = Array.from({ length: 21 }, (_, index) => ({
    id: `step-${String(index).padStart(2, "0")}`,
    parent_id: "rule",
    sort_order: index,
  }));
  const { report, problems } = run({
    time_entries: [
      entry("backwards", at("02:00:00.000"), at("01:00:00.000")),
      { ...entry("long-note", at("03:00:00.000"), at("04:00:00.000")), note: "长".repeat(2001) },
      entry("good", at("05:00:00.000"), at("06:00:00.000")),
    ],
    quick_notes: [{ id: "blank", text: "" }, { id: "ok" }],
    tasks: [
      oldRule("rule", "2026-12-01", { freq: "daily" }),
      ...steps,
      // 后来被改成普通任务的规则
      { id: "was-rule" },
      oldOccurrence("was-rule", "2026-12-01", { done: 1, completed_at: STAMP }),
      { id: "ext-long", title: "长".repeat(501), done: 1, completed_at: STAMP },
      { id: "ext-open" },
      { id: "ext-fine", done: 1, completed_at: STAMP },
    ],
  });
  expect(problems).toEqual([]);
  const { entries, clips, doneItems, routines, checks } = imported();
  expect(entries.map(({ id }) => id)).toEqual(["good"]);
  expect(clips.map(({ id }) => id)).toEqual(["ok"]);
  expect(doneItems.map(({ id }) => id)).toEqual(["day-extract:ext-fine"]);
  expect(routines[0]?.steps).toHaveLength(20);
  expect(checks).toEqual([]);
  for (const id of [
    "backwards",
    "long-note",
    "blank",
    "step-20",
    "occ:was-rule:2026-12-01",
    "ext-long",
    "ext-open",
  ]) {
    expect(report).toContain(id);
  }
  expect(report).toContain("时间记录：旧 3，导入 1，没导 2");
  expect(report).toContain("做完的事：旧 3，导入 1，没导 2");
  // 只写编号和数目，不带内容
  expect(report).not.toContain("长长");
});

test("超过单条上限的长文拆开存，拼起来一字不差，表情不被劈开", () => {
  const text = `${"a".repeat(99_999)}😀${"b".repeat(120_000)}`;
  run({ quick_notes: [{ id: "long", text }] });
  const parts = imported().clips.toSorted((a, b) => a.id.localeCompare(b.id));
  expect(parts.map(({ id }) => id)).toEqual(["long", "long#2", "long#3"]);
  expect(parts.map((part) => part.text).join("")).toBe(text);
});

test("新库的位置上是别的东西：拒绝，一个字节都不变", () => {
  makeOldDb(sourcePath, EVERYTHING);
  const real = openDatabase(targetPath);
  createRowStore(real, [clipTable], featureServers).save(
    clipTable,
    { id: "mine", text: "真数据" },
    new Date(),
  );
  real.close();
  const other = join(folder, "other.txt");
  writeFileSync(other, "不是库");
  const empty = join(folder, "empty.db");
  writeFileSync(empty, "");
  for (const path of [targetPath, other, empty, sourcePath]) {
    const before = readFileSync(path);
    expect(() => importOld({ sourcePath, targetPath: path })).toThrow("不会覆盖");
    expect(readFileSync(path).equals(before)).toBe(true);
  }
});

test("写到一半出错：原来那份预览库原样还在，半成品清掉", () => {
  run(EVERYTHING);
  const before = readFileSync(targetPath);
  failure.isWritingClipsBroken = true;
  expect(() => importOld({ sourcePath, targetPath })).toThrow();
  expect(readFileSync(targetPath).equals(before)).toBe(true);
  expect(existsSync(`${targetPath}.importing`)).toBe(false);
});

test("服务器开着预览库时不换掉它", () => {
  run(EVERYTHING);
  const held = openDatabase(targetPath);
  held.prepare("SELECT COUNT(*) FROM ledger").get();
  const before = readFileSync(targetPath);
  try {
    expect(() => importOld({ sourcePath, targetPath })).toThrow("服务器正开着");
    expect(readFileSync(targetPath).equals(before)).toBe(true);
  } finally {
    held.close();
  }
});

test("切换那天用 --final 导出来的库，再导一次会拒绝，不会把真记录清掉", () => {
  run(EVERYTHING);
  expect(importOld({ sourcePath, targetPath, isFinal: true }).problems).toEqual([]);
  expect(() => importOld({ sourcePath, targetPath })).toThrow("不会覆盖");
});

test("核对数对不上：命令退出码非 0，原预览库不动；对得上是 0", () => {
  run(EVERYTHING);
  const before = readFileSync(targetPath);
  const expectPath = join(folder, "expect.json");
  const runCommand = (expected: object) => {
    writeFileSync(expectPath, JSON.stringify(expected));
    const script = join(import.meta.dirname, "import.ts");
    const args = [script, sourcePath, targetPath, "--expect", expectPath];
    return spawnSync(process.execPath, args, { encoding: "utf8" });
  };
  const wrong = runCommand({ "time_entries.imported": 3, typo: 1 });
  expect(wrong.status).toBe(1);
  expect(wrong.stderr).toContain("time_entries.imported：期望 3，实际 2");
  expect(wrong.stderr).toContain("「typo」不是能核对的数");
  expect(readFileSync(targetPath).equals(before)).toBe(true);
  const right = runCommand({ "time_entries.imported": 2, "steps.rule": 2, "occurrences.done": 1 });
  expect(right.stderr).toBe("");
  expect(right.status).toBe(0);
});

test("重导之后，同步过上一版预览库的设备停下来问；选服务器上的就和新库一样", async () => {
  run(EVERYTHING);
  openedCount += 1;
  const device = new LocalDb({ tables: [clipTable], name: `import-device-${openedCount}` });
  const request: SyncRequest = async (path, body) =>
    withStore((store) => {
      const sent = JSON.parse(JSON.stringify(body));
      const reply =
        path === "/api/sync/push"
          ? store.push(pushRequestSchema.parse(sent), new Date())
          : store.pull(pullRequestSchema.parse(sent).since, pullRequestSchema.parse(sent).limit, new Date());
      return JSON.parse(JSON.stringify(reply));
    });
  await syncOnce({ db: device, request });
  // 在预览里随手试了一条
  await saveRow(device, clipTable, { id: "tried", text: "试试" });
  await syncOnce({ db: device, request });

  importOld({ sourcePath, targetPath });
  await expect(syncOnce({ db: device, request })).rejects.toThrow(LedgerReplacedError);
  await replaceWithServer(device);
  await syncOnce({ db: device, request });
  expect((await listRows(device, clipTable)).map(({ id }) => id)).toEqual(["note"]);
});
