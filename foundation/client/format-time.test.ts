import { expect, test } from "vitest";
import { formatMoment } from "./format-time.ts";

test("时刻按给的时区写，不按这台设备的：不然跟时间记录对不上", () => {
  const time = "2026-12-22T16:30:00.000Z";
  const now = new Date("2026-12-23T02:00:00.000Z");
  expect(formatMoment(time, "Asia/Shanghai", now)).toBe("00:30");
  expect(formatMoment(time, "America/New_York", now)).toBe("11:30");
  expect(formatMoment(time, "Asia/Shanghai", new Date("2026-12-24T02:00:00.000Z"))).toBe("12-23 00:30");
  expect(formatMoment(time, "Asia/Shanghai", new Date("2027-01-02T02:00:00.000Z"))).toBe("2026-12-23 00:30");
});
