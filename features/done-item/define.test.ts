import { expect, test } from "vitest";
import type { DayContext } from "#core/feature-define.ts";
import { pickRange, type RowReader, type SyncRow, type SyncTable } from "#core/sync-table.ts";
import { type DoneItem, doneItemDefine, doneItemTable } from "./define.ts";

const item = (title: string, doneAt: string, createdAt = doneAt): DoneItem => ({
  id: title,
  title,
  doneAt,
  createdAt,
  updatedAt: createdAt,
  startedAt: null,
  source: "day-end",
  sourceRef: null,
});
const readerOf = (rows: readonly DoneItem[]): RowReader => ({
  list: async <Row extends SyncRow>(table: SyncTable<Row>, range = {}) =>
    pickRange(table, rows as unknown as Row[], range),
});

test("某一天按当地的 0 点切开，下一天 0 点整的那件不算进来", async () => {
  const context: DayContext = {
    ...readerOf([
      // 上海的 12-22 23:59、12-23 00:00、12-23 14:20、12-24 00:00
      item("昨天的", "2026-12-22T15:59:00.000Z"),
      item("零点整", "2026-12-22T16:00:00.000Z"),
      item("下午\n两行", "2026-12-23T06:20:00.000Z"),
      item("明天的", "2026-12-23T16:00:00.000Z"),
    ]),
    day: "2026-12-23",
    timeZone: "Asia/Shanghai",
    now: new Date("2026-12-23T12:00:00.000Z"),
  };
  const section = await doneItemDefine.describeDay?.(context);
  expect(section?.markdown).toBe("- 00:00 零点整\n- 14:20 下午 两行");
  expect(await doneItemDefine.describeDay?.({ ...context, day: "2026-12-25" })).toBeNull();
});

test("使用次数按写入时刻数：补提前几周做完的事，也算现在用了", async () => {
  const reader = readerOf([
    item("补提的", "2026-11-01T00:00:00.000Z", "2026-12-10T00:00:00.000Z"),
    item("早写的", "2026-12-10T00:00:00.000Z", "2026-11-30T23:59:59.999Z"),
    item("终点上的", "2026-12-10T00:00:00.000Z", "2027-01-01T00:00:00.000Z"),
  ]);
  const count = await doneItemDefine.lifecycle.countUses?.(reader, {
    start: "2026-12-01T00:00:00.000Z",
    end: "2027-01-01T00:00:00.000Z",
  });
  expect(count).toBe(1);
  expect(doneItemTable.sortKey(item("甲", "2026-12-10T00:00:00.000Z", "2026-12-11T00:00:00.000Z"))).toBe(
    "2026-12-10T00:00:00.000Z",
  );
});
