import { expect, test } from "vitest";
import { addDays, clockOf, dayBounds, dayOf, daySchema, momentAt, weekdayOf } from "./day.ts";

test("半夜按当地算是哪天，不是按 UTC", () => {
  expect(dayOf("2026-12-22T16:30:00.000Z", "Asia/Shanghai")).toBe("2026-12-23");
  expect(clockOf("2026-12-22T16:30:00.000Z", "Asia/Shanghai")).toBe("00:30");
});

test("一天的头尾接得上，换夏令时那天只有 23 小时", () => {
  expect(dayBounds("2026-12-23", "Asia/Shanghai")).toEqual({
    start: "2026-12-22T16:00:00.000Z",
    end: "2026-12-23T16:00:00.000Z",
  });
  const { start, end } = dayBounds("2026-03-08", "America/New_York");
  expect(Date.parse(end) - Date.parse(start)).toBe(23 * 3_600_000);
  expect(dayBounds("2026-03-09", "America/New_York").start).toBe(end);
});

test("当地几点几分换成时刻，再换回来还是它", () => {
  const moment = momentAt("2026-11-01", "08:15", "America/New_York");
  expect([dayOf(moment, "America/New_York"), clockOf(moment, "America/New_York")]).toEqual([
    "2026-11-01",
    "08:15",
  ]);
});

test("加减天数跨月跨年，周日是 7", () => {
  expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  expect(addDays("2028-03-01", -1)).toBe("2028-02-29");
  expect(weekdayOf("2026-12-27")).toBe(7);
});

test("不存在的日子不收，免得悄悄顺延成别的日子", () => {
  expect(daySchema.safeParse("2026-02-30").success).toBe(false);
  expect(daySchema.safeParse("2028-02-29").success).toBe(true);
});
