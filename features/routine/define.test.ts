import { describe, expect, test } from "vitest";
import {
  describeRhythm,
  dueOn,
  entriesOfDay,
  isStale,
  missedYesterday,
  type Routine,
  type RoutineCheck,
  routineDefine,
  routineTable,
  slotsBetween,
} from "./define.ts";

const routine = (fields: Partial<Routine> & Pick<Routine, "rhythm" | "anchorDate">): Routine =>
  routineTable.schema.parse({
    id: "r",
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
    title: "例行甲",
    ...fields,
  });

const check = (slot: string, fields: Partial<RoutineCheck> = {}): RoutineCheck => ({
  id: `r/${slot}${fields.stepId ? `/${fields.stepId}` : ""}`,
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
  routineId: "r",
  slot,
  stepId: null,
  state: "done",
  doneOn: slot,
  checkedAt: `${slot}T04:00:00.000Z`,
  ...fields,
});

/** 「下次 X」：X 之前一天还没到，X 当天出现。 */
const expectNext = (item: Routine, checks: RoutineCheck[], before: string, next: string) => {
  expect(dueOn(item, checks, before)).toBeNull();
  expect(dueOn(item, checks, next)).toEqual({ slot: next, daysLate: 0 });
};

describe("设计稿第 8 节的那张表", () => {
  test("每月 31 号、1-31 已勾，3-01 打开：显示，应做日 2-28", () => {
    const item = routine({ rhythm: { kind: "months", every: 1, monthDay: 31 }, anchorDate: "2027-01-01" });
    expect(dueOn(item, [check("2027-01-31")], "2027-03-01")).toEqual({ slot: "2027-02-28", daysLate: 1 });
  });

  test("每 2 周的周一、12-23（周三）建，12-29 打开：显示，应做日 12-28", () => {
    const item = routine({ rhythm: { kind: "weeks", every: 2, weekdays: [1] }, anchorDate: "2026-12-23" });
    expect(dueOn(item, [], "2026-12-29")).toEqual({ slot: "2026-12-28", daysLate: 1 });
  });

  test("做完再算 3 天、12-20 做完，12-25 才在今天页勾：下次 12-28", () => {
    const item = routine({ rhythm: { kind: "afterDone", days: 3 }, anchorDate: "2026-12-20" });
    const first = check("2026-12-20");
    const due = dueOn(item, [first], "2026-12-25");
    expect(due).toEqual({ slot: "2026-12-23", daysLate: 2 });
    const second = check("2026-12-23", { doneOn: "2026-12-25" });
    expectNext(item, [first, second], "2026-12-27", "2026-12-28");
  });

  test("做完再算 7 天、12-08 到期，12-20 点跳过：下次 12-27", () => {
    const item = routine({ rhythm: { kind: "afterDone", days: 7 }, anchorDate: "2026-12-08" });
    expect(dueOn(item, [], "2026-12-20")).toEqual({ slot: "2026-12-08", daysLate: 12 });
    const skipped = check("2026-12-08", { state: "skipped", doneOn: "2026-12-20" });
    expectNext(item, [skipped], "2026-12-26", "2026-12-27");
  });

  test("每 3 天、12-11 改成每 7 天、当天勾了，12-12 打开：不显示，下次 12-18", () => {
    const item = routine({ rhythm: { kind: "days", every: 7 }, anchorDate: "2026-12-11" });
    const checks = [check("2026-12-11")];
    expect(dueOn(item, checks, "2026-12-12")).toBeNull();
    expectNext(item, checks, "2026-12-17", "2026-12-18");
  });

  test("每周二、12-20 停用、次年 1-06（周三）恢复，1-06 打开：不显示，下次 1-12", () => {
    const rhythm = { kind: "weeks", every: 1, weekdays: [2] } as const;
    const stopped = routine({
      rhythm: { ...rhythm, weekdays: [2] },
      anchorDate: "2026-12-01",
      stoppedAt: "2026-12-20T04:00:00.000Z",
    });
    expect(dueOn(stopped, [], "2026-12-22")).toBeNull();
    const resumed = routine({ rhythm: { ...rhythm, weekdays: [2] }, anchorDate: "2027-01-06" });
    expect(dueOn(resumed, [], "2027-01-06")).toBeNull();
    expectNext(resumed, [], "2027-01-11", "2027-01-12");
  });
});

test("每月 31 号每个月单独算，不会从 2 月往后漂到 28 号", () => {
  const item = routine({ rhythm: { kind: "months", every: 1, monthDay: 31 }, anchorDate: "2027-01-31" });
  expect(slotsBetween(item, "2027-01-01", "2027-05-31")).toEqual([
    "2027-01-31",
    "2027-02-28",
    "2027-03-31",
    "2027-04-30",
    "2027-05-31",
  ]);
});

test("每 3 个月的 1 号：从建好之后第一个 1 号起数，不是从建的那个月", () => {
  const item = routine({ rhythm: { kind: "months", every: 3, monthDay: 1 }, anchorDate: "2026-11-15" });
  expect(slotsBetween(item, "2026-11-01", "2027-08-01")).toEqual(["2026-12-01", "2027-03-01", "2027-06-01"]);
});

test("漏掉很多天也不堵着：只看最近一次，旧的不累计", () => {
  const item = routine({ rhythm: { kind: "days", every: 1 }, anchorDate: "2026-09-01" });
  expect(dueOn(item, [], "2026-12-23")).toEqual({ slot: "2026-12-23", daysLate: 0 });
  expect(dueOn(item, [check("2026-12-23")], "2026-12-24")).toEqual({ slot: "2026-12-24", daysLate: 0 });
});

test("补了昨天，今天照样该做；昨天补过就不再问", () => {
  const item = routine({ rhythm: { kind: "days", every: 1 }, anchorDate: "2026-12-01" });
  expect(missedYesterday(item, [], "2026-12-23")).toBe("2026-12-22");
  const filled = [check("2026-12-22")];
  expect(dueOn(item, filled, "2026-12-23")).toEqual({ slot: "2026-12-23", daysLate: 0 });
  expect(missedYesterday(item, filled, "2026-12-23")).toBeNull();
});

test("只有天天做的才问昨天：别的节奏漏了会直接挂在今天，问两遍就会记两次", () => {
  const weekly = routine({ rhythm: { kind: "weeks", every: 1, weekdays: [2] }, anchorDate: "2026-12-01" });
  expect(missedYesterday(weekly, [], "2026-12-23")).toBeNull();
  const allWeek = routine({
    rhythm: { kind: "weeks", every: 1, weekdays: [1, 2, 3, 4, 5, 6, 7] },
    anchorDate: "2026-12-01",
  });
  expect(missedYesterday(allWeek, [], "2026-12-23")).toBe("2026-12-22");
});

test("今天刚建或刚恢复的，不问昨天", () => {
  const item = routine({ rhythm: { kind: "days", every: 1 }, anchorDate: "2026-12-23" });
  expect(missedYesterday(item, [], "2026-12-23")).toBeNull();
});

test("节奏说成人话", () => {
  expect(describeRhythm({ kind: "days", every: 3 })).toBe("每 3 天");
  expect(describeRhythm({ kind: "weeks", every: 2, weekdays: [4, 1] })).toBe("每 2 周的周一、周四");
  expect(describeRhythm({ kind: "months", every: 1, monthDay: 31 })).toBe("每月 31 号");
  expect(describeRhythm({ kind: "afterDone", days: 7 })).toBe("做完后隔 7 天");
});

test("用了几次只数整条做完的，按点的时刻：步骤和跳过算进去会让该藏的藏不掉", async () => {
  const checks = [
    check("2026-12-01"),
    check("2026-12-02", { stepId: "s1" }),
    check("2026-12-03", { state: "skipped" }),
    check("2026-11-30", { checkedAt: "2026-12-05T00:00:00.000Z" }),
    check("2026-12-04", { checkedAt: "2027-01-01T00:00:00.000Z" }),
  ];
  const count = await routineDefine.lifecycle.countUses?.(
    { list: async () => checks as never },
    { start: "2026-12-01T00:00:00.000Z", end: "2027-01-01T00:00:00.000Z" },
  );
  expect(count).toBe(2);
});

test("月报建议停用：8 周没做过才说；刚加的、还没给够两次机会的、停用了的都不说", () => {
  const daily = routine({ rhythm: { kind: "days", every: 1 }, anchorDate: "2026-06-01" });
  // 8 周前是 2026-11-06
  expect(isStale(daily, [check("2026-11-05")], "2027-01-01")).toBe(true);
  expect(isStale(daily, [check("2026-11-06")], "2027-01-01")).toBe(false);
  expect(isStale(daily, [check("2026-12-20", { state: "skipped" })], "2027-01-01")).toBe(true);
  expect(isStale({ ...daily, anchorDate: "2026-11-07" }, [], "2027-01-01")).toBe(false);
  expect(isStale({ ...daily, stoppedAt: "2026-12-01T00:00:00.000Z" }, [], "2027-01-01")).toBe(false);

  // 每三个月一次：8 周没做过很正常，连着错过两次才说
  const quarterly = routine({
    rhythm: { kind: "months", every: 3, monthDay: 10 },
    anchorDate: "2026-01-10",
  });
  expect(isStale(quarterly, [check("2026-07-10")], "2027-01-09")).toBe(false);
  expect(isStale(quarterly, [check("2026-07-10")], "2027-01-11")).toBe(true);
  const afterDone = routine({ rhythm: { kind: "afterDone", days: 90 }, anchorDate: "2026-01-01" });
  expect(isStale(afterDone, [check("2026-07-10")], "2027-01-01")).toBe(false);
  expect(isStale(afterDone, [check("2026-07-04")], "2027-01-01")).toBe(true);
});

test("两步跨两天才勾完：第一天写 1/2 步，不写成「没做完，2/2 步」", () => {
  const item = routine({
    rhythm: { kind: "weeks", every: 1, weekdays: [1] },
    anchorDate: "2026-12-14",
    steps: [
      { id: "a", title: "第一步" },
      { id: "b", title: "第二步" },
    ],
  });
  const checks = [
    check("2026-12-14", { stepId: "a" }),
    check("2026-12-14", { stepId: "b", doneOn: "2026-12-15" }),
  ];
  const on = (day: string) => {
    const [entry] = entriesOfDay([item], checks, { day, today: "2026-12-20", timeZone: "Asia/Shanghai" });
    return [entry?.state, entry?.steps.filter(({ done }) => done).length];
  };
  expect(on("2026-12-14")).toEqual(["partial", 1]);
  expect(on("2026-12-15")).toEqual(["done", 2]);
});

test("旧版导来的「做完再算」已经提前做过这一次：排到再下一次，不会一直挂着", () => {
  const item = routine({ rhythm: { kind: "afterDone", days: 5 }, anchorDate: "2026-12-01" });
  const checks = [
    check("2026-12-03", { doneOn: "2026-12-08" }),
    check("2026-12-13", { doneOn: "2026-12-08" }),
  ];
  expectNext(item, checks, "2026-12-17", "2026-12-18");
});
