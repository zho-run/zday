import { beforeEach, expect, test } from "vitest";
import type { Countable } from "#core/feature-define.ts";
import { hiddenPartsSetting, keptPartsSetting, settingTable } from "#core/settings.ts";
import { type Database, openDatabase } from "#foundation/server/database.ts";
import { createFeatureContext } from "#foundation/server/feature-context.ts";
import type { FeatureServerContext, ServerJob } from "#foundation/server/feature-server.ts";
import { createRowStore } from "#foundation/server/row-store.ts";
import { lastReportSetting, startedOnSetting, usageServer } from "./index.ts";

let db: Database;
let context: FeatureServerContext;
let now: Date;
let countables: Countable[];

/** 上海的某天几点。 */
const at = (day: string, clock = "10:00") => new Date(`${day}T${clock}:00.000+08:00`);
const [monthlyReport] = usageServer.jobs as [ServerJob];
const run = () => monthlyReport.run(context);
const hidden = () => Object.keys(context.readSetting(hiddenPartsSetting));
/** 按动作记次数的东西。 */
const acted = (id: string, name: string, weeks = 4, fewerThan = 4): Countable => ({
  id,
  name,
  countsWhen: "测试",
  hideWhen: { weeks, fewerThan },
  actions: ["run"],
});
const use = (part: string, day: string, count = 1) =>
  db
    .prepare(
      "INSERT INTO usage_days (day, part, action, device, count) VALUES (?, ?, 'run', ?, ?) ON CONFLICT (day, part, action, device) DO UPDATE SET count = count + excluded.count",
    )
    .run(day, part, "测试机", count);
/** 从数据里数的东西：给它一串写入时刻。 */
const fromData = (id: string, name: string, stamps: Date[], hideWhen: Countable["hideWhen"]): Countable => ({
  id,
  name,
  countsWhen: "测试",
  hideWhen,
  countUses: async (_reader, { start, end }) =>
    stamps.map((stamp) => stamp.toISOString()).filter((stamp) => stamp >= start && stamp < end).length,
});

beforeEach(() => {
  db = openDatabase(":memory:");
  const store = createRowStore(db, []);
  now = at("2027-01-01");
  countables = [];
  // context 拿的是这个数组本身，之后往里添的它也看得见
  context = createFeatureContext({ db, store, countables, now: () => now });
});

const start = (day: string) => context.writeSetting(startedOnSetting, day);
const setUp = (...items: Countable[]) => countables.push(...items);

test("1 日没开机、3 日启动补上个月的那份，重复跑只收得进一份；到下个月才出下一份", async () => {
  start("2026-11-01");
  now = at("2027-01-03");
  const receive = async () => {
    const delivered = await run();
    if (!delivered) throw new Error("没出月报");
    return {
      ...delivered,
      isNew: context.addOnce(settingTable, { id: delivered.id, value: delivered.text }),
    };
  };
  expect(await receive()).toMatchObject({
    id: "usage-report-2026-12",
    sourceLabel: "zday 月报",
    isNew: true,
  });
  now = at("2027-01-31", "23:59");
  expect(await receive()).toMatchObject({ id: "usage-report-2026-12", isNew: false });
  now = at("2027-02-01", "00:00");
  expect(await receive()).toMatchObject({ id: "usage-report-2027-01", isNew: true });
});

test("月份按设置里的时区算：上海 1 月 1 日凌晨出的是 12 月的", async () => {
  start("2026-11-01");
  now = at("2027-01-01", "00:30");
  expect((await run())?.id).toBe("usage-report-2026-12");
  expect(context.readSetting(lastReportSetting)).toBe("2026-12");
});

test("装上月报不满 7 天的月份不出", async () => {
  now = at("2026-12-26");
  expect(await run()).toBeNull();
  expect(context.readSetting(startedOnSetting)).toBe("2026-12-26");
  now = at("2027-01-01");
  expect(await run()).toBeNull();
  start("2026-12-25");
  expect((await run())?.id).toBe("usage-report-2026-12");
});

test("没人收文字时不报错", async () => {
  start("2026-11-01");
  await expect(run()).resolves.toMatchObject({ id: "usage-report-2026-12" });
});

test("窗口没走满就不藏：刚装上的头几周什么都不藏", async () => {
  setUp(acted("search", "搜索"));
  // 到昨天为止的 4 周从 12 月 4 日起
  start("2026-12-04");
  await run();
  expect(hidden()).toEqual([]);

  context.writeSetting(lastReportSetting, "2026-11");
  start("2026-12-03");
  await run();
  expect(hidden()).toEqual(["search"]);
});

test("窗口是到昨天为止的 N 周：今天用的不算，最早那天的算；数据和动作两头加起来", async () => {
  start("2026-11-01");
  setUp(
    acted("today-only", "只在今天用"),
    acted("first-day", "窗口头一天用"),
    acted("too-old", "窗口前一天用"),
    {
      ...fromData("both", "两头都有", [at("2026-12-20"), at("2026-12-31", "23:59")], {
        weeks: 4,
        fewerThan: 4,
      }),
      actions: ["run"],
    },
  );
  use("today-only", "2027-01-01", 9);
  use("first-day", "2026-12-04", 4);
  use("too-old", "2026-12-03", 9);
  use("both", "2026-12-20", 2);
  await run();
  expect(hidden()).toEqual(["today-only", "too-old"]);
});

test("数不了次数的和说好不藏的，不会被当成 0 次藏掉", async () => {
  start("2026-11-01");
  setUp(
    { id: "uncounted", name: "还没法数", countsWhen: "测试", hideWhen: { weeks: 4, fewerThan: 4 } },
    fromData("never", "不藏的", [], "never"),
  );
  await run();
  expect(hidden()).toEqual([]);
});

test("自动藏只添自己那几项：用户手动藏的还在，日期没被改", async () => {
  start("2026-11-01");
  setUp(acted("search", "搜索"), acted("mine", "我藏的"));
  context.writeSetting(hiddenPartsSetting, { mine: { hiddenOn: "2026-10-01", by: "me" } });
  await run();
  expect(context.readSetting(hiddenPartsSetting)).toEqual({
    mine: { hiddenOn: "2026-10-01", by: "me" },
    search: { hiddenOn: "2027-01-01", by: "report" },
  });
});

test("用户放回来的 30 天内不再藏，过了才会", async () => {
  start("2026-10-01");
  setUp(acted("search", "搜索"), acted("stats", "统计"));
  context.writeSetting(keptPartsSetting, { search: "2026-12-02", stats: "2026-12-01" });
  await run();
  expect(hidden()).toEqual(["stats"]);
});

test("同一个月再跑不会重新判：刚放回来的不会又被藏掉", async () => {
  start("2026-11-01");
  setUp(acted("search", "搜索"));
  await run();
  context.writeSetting(hiddenPartsSetting, {});
  now = at("2027-01-01", "11:00");
  await run();
  expect(hidden()).toEqual([]);
});

test("月报正文：本月和上月按当地月份数，快到线才提醒，藏了什么说清楚；重跑出来的一样", async () => {
  start("2026-10-01");
  const stamps = [
    // 上海时间 12 月 1 日 00:30，算 12 月
    at("2026-12-01", "00:30"),
    at("2026-11-30", "23:30"),
    at("2026-12-10"),
    at("2026-12-10", "11:00"),
  ];
  setUp(
    fromData("time-like", "时间", stamps, "never"),
    acted("close", "快到线的"),
    acted("safe", "离线还远的"),
    acted("search", "搜索", 12, 1),
    acted("copy", "复制", 8, 4),
  );
  use("close", "2026-12-20", 5);
  use("safe", "2026-12-20", 6);
  use("copy", "2026-12-20", 3);
  const first = await run();
  expect(first?.text).toBe(
    [
      "zday 2026 年 12 月使用月报",
      "",
      "时间：这个月有 29 天一次都没记",
      "时间最近 4 周平均每天不到 1 次（一共 2 次）。",
      "",
      "时间：3 次（上月 1 次）",
      "快到线的：5 次（上月 0 次）· 再少 2 次就会藏起来",
      "离线还远的：6 次（上月 0 次）",
      "搜索：0 次（上月 0 次）",
      "复制：3 次（上月 0 次）",
      "",
      "这次藏起来的：",
      "搜索（12 周没用过）",
      "复制（8 周只用了 3 次）",
      "想留着就去「设置」里放回来。",
      "藏满一个月、建议删除的：无",
    ].join("\n"),
  );
  now = at("2027-01-05");
  expect((await run())?.text).toBe(first?.text);
});

test("功能自己要说的话写进月报：从不自动藏的在开头，别的在次数后面", async () => {
  start("2026-10-01");
  setUp(
    {
      ...fromData("chores", "例行", [at("2026-12-20")], { weeks: 4, fewerThan: 1 }),
      adviseInReport: async (_reader, { today }) => [`${today} 该看看了`],
    },
    {
      ...fromData("steady", "时间", [], "never"),
      adviseInReport: async (_reader, { month }) => [`数的是 ${month.start} 到 ${month.end}`],
    },
  );
  const text = (await run())?.text;
  expect(text).toContain(
    "一共 0 次）。\n数的是 2026-11-30T16:00:00.000Z 到 2026-12-31T16:00:00.000Z\n\n例行：1 次",
  );
  expect(text).toContain("\n\n2027-01-01 该看看了\n\n这次藏起来的：");
});

test("2 月 1 日藏的，3 月 1 日就算藏满一个月，不拖到 4 月", async () => {
  start("2026-10-01");
  now = at("2027-03-01");
  setUp(acted("unused", "没人要的"));
  context.writeSetting(hiddenPartsSetting, { unused: { hiddenOn: "2027-02-01", by: "report" } });
  expect((await run())?.text).toMatch(/建议删除的：没人要的$/);
});

test("藏满一个月、期间一次没用过的才建议删，只写进月报", async () => {
  start("2026-10-01");
  setUp(acted("unused", "没人要的"), acted("used", "还在用的"), acted("fresh", "刚藏的"));
  context.writeSetting(hiddenPartsSetting, {
    unused: { hiddenOn: "2026-12-02", by: "report" },
    used: { hiddenOn: "2026-12-02", by: "me" },
    fresh: { hiddenOn: "2026-12-05", by: "me" },
  });
  use("used", "2026-12-20");
  const delivered = await run();
  expect(delivered?.text).toMatch(/这次藏起来的：无\n藏满一个月、建议删除的：没人要的$/);
  expect(hidden()).toEqual(["unused", "used", "fresh"]);
});
