import "fake-indexeddb/auto";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { hiddenPartsSetting, settingTable } from "#core/settings.ts";
import { pullRequestSchema, pushRequestSchema } from "#core/sync-protocol.ts";
import { LocalDb } from "#foundation/client/local-db.ts";
import { createRowReader, listRows, saveRow } from "#foundation/client/rows.ts";
import { type SyncRequest, syncOnce } from "#foundation/client/sync/sync-once.ts";
import { openDatabase } from "#foundation/server/database.ts";
import { createRowStore, type RowStore } from "#foundation/server/row-store.ts";
import {
  dueOn,
  isDone,
  type Routine,
  routineCheckTable,
  routineDefine,
  routineTable,
  sortRoutines,
} from "../define.ts";
import { routineServer } from "../server/index.ts";
import { checkRoutine, checkStep, uncheckRoutine, uncheckStep } from "./check-routine.ts";
import { addRoutine, moveRoutine, resumeRoutine, reviseRoutine, stopRoutine } from "./edit-routine.ts";
import { searchRoutines } from "./search-routines.ts";

const TODAY = "2026-12-23";
const STEPS = [
  { id: "s1", title: "第一步" },
  { id: "s2", title: "第二步" },
];

let dbCount = 0;
let db: LocalDb;
let server: RowStore;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime("2026-12-23T02:00:00.000Z");
  db = openDevice();
  server = createRowStore(openDatabase(":memory:"), routineDefine.tables, [routineServer]);
});
afterEach(() => vi.useRealTimers());

function openDevice(): LocalDb {
  dbCount += 1;
  return new LocalDb({ tables: routineDefine.tables, name: `check-routine-${dbCount}` });
}

const request: SyncRequest = async (path, body) => {
  const sent = JSON.parse(JSON.stringify(body));
  const reply =
    path === "/api/sync/push"
      ? server.push(pushRequestSchema.parse(sent), new Date())
      : server.pull(pullRequestSchema.parse(sent).since, pullRequestSchema.parse(sent).limit, new Date());
  return JSON.parse(JSON.stringify(reply));
};
const sync = (device: LocalDb) => syncOnce({ db: device, request });
const later = () => vi.setSystemTime(Date.now() + 60_000);

const daily = (device: LocalDb = db, steps = STEPS, anchorDate = TODAY) =>
  addRoutine(device, { title: "例行甲", rhythm: { kind: "days", every: 1 }, steps }, anchorDate);
const checksOf = (device: LocalDb = db) => listRows(device, routineCheckTable);
const checkIds = async (device: LocalDb = db) => (await checksOf(device)).map(({ id }) => id).sort();
const reread = async (routine: Routine, device: LocalDb = db) =>
  (await listRows(device, routineTable)).find(({ id }) => id === routine.id) as Routine;
const today = { slot: TODAY, doneOn: TODAY };

test("两台设备断网各勾一半步骤，合起来算做完，今天不再出现", async () => {
  const other = openDevice();
  const routine = await daily();
  await sync(db);
  await sync(other);
  await checkStep(db, routine, "s1", today);
  later();
  await checkStep(other, routine, "s2", today);
  await sync(db);
  await sync(other);
  await sync(db);
  for (const device of [db, other]) {
    const checks = await checksOf(device);
    expect(checks.map(({ stepId }) => stepId).sort()).toEqual(["s1", "s2"]);
    expect(isDone(routine, checks, TODAY)).toBe(true);
    expect(dueOn(routine, checks, TODAY)).toBeNull();
  }
});

test("一台取消、另一台勾上：后做的算数，不会两边各说各的", async () => {
  const other = openDevice();
  const routine = await daily(db, []);
  await sync(db);
  await sync(other);
  const tomorrow = { slot: "2026-12-24", doneOn: "2026-12-24" };

  // 这一格：先勾（另一台），后取消
  await checkRoutine(other, routine, today);
  later();
  await checkRoutine(db, routine, today);
  later();
  await uncheckRoutine(db, routine, TODAY);
  // 那一格：先取消，后勾（另一台）
  await checkRoutine(db, routine, tomorrow);
  await uncheckRoutine(db, routine, tomorrow.slot);
  later();
  await checkRoutine(other, routine, tomorrow);

  await sync(db);
  await sync(other);
  await sync(db);
  expect(await checkIds(db)).toEqual([`${routine.id}/2026-12-24`]);
  expect(await checkIds(other)).toEqual([`${routine.id}/2026-12-24`]);
});

test("勾完最后一步整条自动勾上；取消一步整条一起取消，别的步骤留着", async () => {
  const routine = await daily();
  await checkStep(db, routine, "s1", today);
  expect(await checkIds()).toEqual([`${routine.id}/${TODAY}/s1`]);
  await checkStep(db, routine, "s2", today);
  expect(await checkIds()).toEqual(
    [`${routine.id}/${TODAY}`, `${routine.id}/${TODAY}/s1`, `${routine.id}/${TODAY}/s2`].sort(),
  );
  await uncheckStep(db, routine, "s1", TODAY);
  expect(await checkIds()).toEqual([`${routine.id}/${TODAY}/s2`]);
});

test("取消整条：步骤没勾全的原样留着；全勾着的一并取消，不然还是算做完", async () => {
  const routine = await daily();
  await checkStep(db, routine, "s1", today);
  await checkRoutine(db, routine, today);
  await uncheckRoutine(db, routine, TODAY);
  expect(await checkIds()).toEqual([`${routine.id}/${TODAY}/s1`]);
  await checkStep(db, routine, "s2", today);
  await uncheckRoutine(db, routine, TODAY);
  expect(await checkIds()).toEqual([]);
});

test("整条已经勾过，之后补齐步骤，不会把它挪到补步骤的那天", async () => {
  const routine = await daily();
  await checkRoutine(db, routine, { slot: "2026-12-20", doneOn: "2026-12-20" });
  await checkStep(db, routine, "s1", { slot: "2026-12-20", doneOn: TODAY });
  await checkStep(db, routine, "s2", { slot: "2026-12-20", doneOn: TODAY });
  const whole = (await checksOf()).find(({ stepId }) => stepId === null);
  expect(whole?.doneOn).toBe("2026-12-20");
});

test("两台设备合起来做完的那次，后来加了步骤也还是做完的", async () => {
  const routine = await daily();
  const slot = "2026-12-20";
  // 只有步骤行、没有整条那一行
  for (const { id } of STEPS) {
    await saveRow(db, routineCheckTable, {
      id: `${routine.id}/${slot}/${id}`,
      routineId: routine.id,
      slot,
      stepId: id,
      state: "done",
      doneOn: slot,
      checkedAt: "2026-12-20T03:00:00.000Z",
    });
  }
  await reviseRoutine(db, routine, { steps: [...STEPS, { id: "s3", title: "新步骤" }] }, TODAY);
  const changed = await reread(routine);
  expect(isDone(changed, await checksOf(), slot)).toBe(true);
  expect((await checksOf()).find(({ stepId }) => stepId === null)?.checkedAt).toBe(
    "2026-12-20T03:00:00.000Z",
  );
});

test("改节奏从今天起重新算；只改名字不能动起算日，不然漏做的记录就没了", async () => {
  const routine = await daily(db, [], "2026-12-01");
  await reviseRoutine(db, routine, { title: "改名", rhythm: { kind: "days", every: 1 } }, TODAY);
  expect((await reread(routine)).anchorDate).toBe("2026-12-01");
  await reviseRoutine(db, routine, { rhythm: { kind: "days", every: 7 } }, TODAY);
  expect((await reread(routine)).anchorDate).toBe(TODAY);
});

test("停用期间不出现；恢复当天不显示逾期", async () => {
  const routine = await addRoutine(
    db,
    { title: "例行乙", rhythm: { kind: "afterDone", days: 3 }, steps: [] },
    "2026-12-01",
  );
  await checkRoutine(db, routine, { slot: "2026-12-01", doneOn: "2026-12-01" });
  await stopRoutine(db, routine);
  expect(dueOn(await reread(routine), await checksOf(), TODAY)).toBeNull();
  await resumeRoutine(db, await reread(routine), TODAY);
  expect(dueOn(await reread(routine), await checksOf(), TODAY)).toEqual({ slot: TODAY, daysLate: 0 });
});

test("两台设备各建的例行序号一样时，也挪得动", async () => {
  const [first, second] = [await daily(), await daily()];
  await saveRow(db, routineTable, { id: second.id, sortOrder: first.sortOrder });
  const order = async () => sortRoutines(await listRows(db, routineTable)).map(({ id }) => id);
  const before = await order();
  await moveRoutine(db, before[1] as string, -1);
  expect(await order()).toEqual([...before].reverse());
});

test("搜步骤名能搜到；点了去算做完的那天，不是点补勾的那天", async () => {
  const routine = await daily();
  await checkRoutine(db, routine, { slot: "2026-12-20", doneOn: "2026-12-20" });
  const [hit] = await searchRoutines(createRowReader(db), "第二");
  expect(hit).toMatchObject({ id: routine.id, text: "例行甲（第二步）", at: "2026-12-20T04:00:00.000Z" });
  expect(hit?.to).toBeUndefined();
  expect(await searchRoutines(createRowReader(db), "例行甲 没有的词")).toEqual([]);
  // 从没做过的：建立那天的页面上不一定有它，去它自己那页
  const idle = await addRoutine(db, { title: "没动过的", rhythm: routine.rhythm, steps: [] }, "2026-12-01");
  expect((await searchRoutines(createRowReader(db), "没动过"))[0]?.to).toBe(`/routine/${idle.id}`);
});

test("某一天的材料：做完带步数、跳过写明、漏了的空框，停用后的日子不算漏", async () => {
  const done = await daily(db, STEPS, "2026-12-01");
  const skipped = await addRoutine(db, { title: "例行乙", rhythm: done.rhythm, steps: [] }, "2026-12-01");
  await addRoutine(db, { title: "例行丙", rhythm: done.rhythm, steps: [] }, "2026-12-01");
  const stopped = await addRoutine(db, { title: "停了的", rhythm: done.rhythm, steps: [] }, "2026-12-01");
  await saveRow(db, routineTable, { id: stopped.id, stoppedAt: "2026-12-10T02:00:00.000Z" });
  const slot = { slot: "2026-12-20", doneOn: "2026-12-20" };
  await checkStep(db, done, "s1", slot);
  await checkRoutine(db, done, slot);
  await checkRoutine(db, skipped, slot, "skipped");

  const describe = () =>
    routineDefine.describeDay?.({
      ...createRowReader(db),
      day: "2026-12-20",
      timeZone: "Asia/Shanghai",
      now: new Date(),
    });
  const section = await describe();
  expect(section?.markdown).toBe("- [x] 例行甲（1/2 步）\n- [ ] 例行乙（跳过）\n- [ ] 例行丙");
  expect(section?.data).toMatchObject([{ state: "done" }, { state: "skipped" }, { state: "missed" }]);

  // 藏起来就是不用了：不能天天往材料里塞没做的
  await saveRow(db, settingTable, {
    id: hiddenPartsSetting.key,
    value: { routine: { hiddenOn: "2026-12-19", by: "report" } },
  });
  expect((await describe())?.markdown).toBe("- [x] 例行甲（1/2 步）\n- [ ] 例行乙（跳过）");
});
