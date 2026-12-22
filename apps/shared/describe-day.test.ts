import { expect, test } from "vitest";
import type { DayContext, FeatureDefine } from "#core/feature-define.ts";
import { describeDay } from "./describe-day.ts";

const feature = (id: string, markdown: string | null): FeatureDefine => ({
  id,
  name: `${id}的名字`,
  purpose: "测试",
  tables: [],
  lifecycle: { countsWhen: "测试", hideWhen: "never" },
  describeDay: async () => (markdown === null ? null : { data: { id }, markdown }),
});
const context: DayContext = {
  day: "2026-12-22",
  timeZone: "Asia/Shanghai",
  now: new Date("2026-12-22T12:00:00.000Z"),
  list: async () => [],
};

test("当天没内容的功能连标题都不出现，不留一堆空节", async () => {
  const { sections, markdown } = await describeDay([feature("甲", "- 一"), feature("乙", null)], context);
  expect(markdown).toBe("# 2026-12-22 周二\n\n## 甲的名字\n\n- 一\n");
  expect(sections).toEqual({ 甲: { id: "甲" } });
  expect((await describeDay([feature("乙", null)], context)).markdown).toContain("这一天没有记录");
});
