import { expect, test } from "vitest";
import type { RowReader, SyncRow } from "#core/sync-table.ts";
import { pickRange } from "#core/sync-table.ts";
import { type Clip, clipDefine, clipTable, linkOf } from "./define.ts";

const clip = (createdAt: string, text: string, rest: Partial<Clip> = {}): Clip => ({
  id: createdAt,
  createdAt,
  updatedAt: createdAt,
  text,
  linkTitle: null,
  linkTitleOf: null,
  source: "me",
  sourceLabel: null,
  ...rest,
});
/** 上海的 12 月 22 日是 21 日 16:00 到 22 日 16:00（UTC，不含后头）。 */
const SAVED = [
  clip("2026-12-21T15:59:59.999Z", "前一天的"),
  clip("2026-12-21T16:00:00.000Z", "零点整的\n第二行"),
  clip("2026-12-22T01:00:00.000Z", "https://a.example/", {
    linkTitle: "[甲] 的主页",
    linkTitleOf: "https://a.example/",
  }),
  clip("2026-12-22T02:00:00.000Z", "https://b.example/", {
    linkTitleOf: "https://b.example/",
    source: "agent",
    sourceLabel: "晨间规划",
  }),
  clip("2026-12-22T16:00:00.000Z", "下一天零点的"),
];
const reader: RowReader = {
  list: async <Row extends SyncRow>(_: unknown, range = {}) =>
    pickRange(clipTable, SAVED, range) as unknown as Row[],
};

test("整条就是一个网址才算链接，能执行代码的不算", () => {
  expect(linkOf("  https://a.com/x?y=1 ")).toBe("https://a.com/x?y=1");
  expect(linkOf("HTTPS://A.com")).toBe("HTTPS://A.com");
  expect(linkOf("看这个 https://a.com")).toBeNull();
  expect(linkOf("https://a.com https://b.com")).toBeNull();
  expect(linkOf("https://")).toBeNull();
  expect(linkOf("javascript://a.com/%0aalert(1)")).toBeNull();
});

test("某一天只列当天存的，从早到晚；链接带上标题，别的程序写的标明来源", async () => {
  const context = { ...reader, day: "2026-12-22", timeZone: "Asia/Shanghai", now: new Date() };
  const section = await clipDefine.describeDay?.(context);
  expect(section?.markdown).toBe(
    "- 00:00 零点整的\n  第二行\n- 09:00 [\\[甲\\] 的主页](https://a.example/)\n- 10:00 （来自晨间规划）https://b.example/",
  );
  expect(section?.data).toHaveLength(3);
  expect(await clipDefine.describeDay?.({ ...context, day: "2026-12-25" })).toBeNull();
});

test("数用了几次时，别的程序写进来的不算我的", async () => {
  const period = { start: "2026-12-21T16:00:00.000Z", end: "2026-12-22T16:00:00.000Z" };
  expect(await clipDefine.lifecycle.countUses?.(reader, period)).toBe(2);
});
