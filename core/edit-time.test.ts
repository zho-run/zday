import { expect, test } from "vitest";
import { clampEditTime, editTimeSchema, isLaterEdit, nextEditTime } from "./edit-time.ts";

test("钟慢 5 分钟的设备改刚看到的内容，仍然比看到的那版晚", () => {
  expect(nextEditTime(new Date("2026-12-22T08:00:00.000Z"), "2026-12-22T08:05:00.000Z")).toBe(
    "2026-12-22T08:05:00.001Z",
  );
  expect(nextEditTime(new Date("2026-12-22T08:05:00.000Z"), "2026-12-22T08:05:00.000Z")).toBe(
    "2026-12-22T08:05:00.001Z",
  );
});

test("钟没问题时就用现在", () => {
  expect(nextEditTime(new Date("2026-12-22T08:00:00.000Z"), null)).toBe("2026-12-22T08:00:00.000Z");
  expect(nextEditTime(new Date("2026-12-22T08:00:00.000Z"), "2026-12-22T07:00:00.000Z")).toBe(
    "2026-12-22T08:00:00.000Z",
  );
});

test("未来时刻按服务器此刻算，过去的不动", () => {
  expect(clampEditTime("2026-12-22T09:00:00.000Z", "2026-12-22T08:00:00.000Z")).toBe(
    "2026-12-22T08:00:00.000Z",
  );
  expect(clampEditTime("2026-12-22T07:00:00.000Z", "2026-12-22T08:00:00.000Z")).toBe(
    "2026-12-22T07:00:00.000Z",
  );
});

test("同一时刻是重发，不算更晚", () => {
  expect(isLaterEdit("2026-12-22T08:00:00.000Z", "2026-12-22T08:00:00.000Z")).toBe(false);
  expect(isLaterEdit("2026-12-22T08:00:00.001Z", "2026-12-22T08:00:00.000Z")).toBe(true);
  expect(isLaterEdit("2026-12-22T08:00:00.000Z", null)).toBe(true);
});

test("样子像但根本不存在的时刻不收：收了之后，这台设备每次存都会出错", () => {
  expect(editTimeSchema.safeParse("2026-12-22T08:00:00.000Z").success).toBe(true);
  expect(editTimeSchema.safeParse("2026-99-99T08:00:00.000Z").success).toBe(false);
});
