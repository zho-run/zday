import { expect, test } from "vitest";
import type { DayContext } from "#core/feature-define.ts";
import type { RowRange, SyncRow, SyncTable } from "#core/sync-table.ts";
import { pickRange } from "#core/sync-table.ts";
import {
  type Category,
  categoryTable,
  nextPunch,
  statsPeriods,
  type TimeEntry,
  timeDefine,
  timeEntryTable,
  yieldTo,
} from "./define.ts";

const ZONE = "Asia/Shanghai";
/** 当地（东八区）的时刻。 */
const at = (day: string, clock: string) => new Date(`2026-12-${day}T${clock}:00+08:00`).toISOString();

const punchAt = (latestEnd: string | null, now: string) =>
  nextPunch({ latest: latestEnd ? { endAt: latestEnd } : null, now: new Date(now), timeZone: ZONE });

test("昨晚记完，早上点一下：跨夜接着算，不从 0 点重起", () => {
  expect(punchAt(at("21", "23:10"), at("22", "07:40"))).toEqual({
    startAt: at("21", "23:10"),
    endAt: at("22", "07:40"),
  });
});

test("断了 16 小时以上又换了天：从今天 0 点起，不把昨天下午整段算进来", () => {
  expect(punchAt(at("21", "15:00"), at("22", "07:00"))).toEqual({
    startAt: at("22", "00:00"),
    endAt: at("22", "07:00"),
  });
});

test("断了 15 小时 59 分仍接着，差一分钟不能提前归零", () => {
  expect(punchAt(at("21", "15:00"), at("22", "06:59"))?.startAt).toBe(at("21", "15:00"));
});

test("上一条是今天结束的，隔多久都接着，不能从 0 点盖掉今天记过的", () => {
  expect(punchAt(at("22", "00:30"), at("22", "23:00"))?.startAt).toBe(at("22", "00:30"));
});

test("钟倒退了、或这一分钟刚记过：不写", () => {
  expect(punchAt(at("22", "09:00"), at("22", "08:00"))).toBeNull();
  expect(punchAt(at("22", "09:00"), "2026-12-22T09:00:59.000+08:00")).toBeNull();
});

test("一条都没有：从今天 0 点起，终点取整到分钟", () => {
  expect(punchAt(null, "2026-12-22T07:40:42.500+08:00")).toEqual({
    startAt: at("22", "00:00"),
    endAt: at("22", "07:40"),
  });
});

const entry = (id: string, from: string, to: string, updatedAt = at("01", "00:00")): TimeEntry => ({
  id,
  categoryId: id,
  startAt: at("22", from),
  endAt: at("22", to),
  note: null,
  via: "punch",
  createdAt: updatedAt,
  updatedAt,
});
const later = at("02", "00:00");
const clocks = ({ startAt, endAt }: TimeEntry) =>
  `${new Date(Date.parse(startAt) + 8 * 3_600_000).toISOString().slice(11, 16)}-${new Date(
    Date.parse(endAt) + 8 * 3_600_000,
  )
    .toISOString()
    .slice(11, 16)}`;

test.each([
  ["压头", ["09:00", "10:30"], ["10:30-12:00"], []],
  ["压尾", ["11:00", "13:00"], ["10:00-11:00"], []],
  ["压中间，旧的成两段", ["10:30", "11:00"], ["10:00-10:30", "11:00-12:00"], []],
  ["整段盖住，旧的删掉", ["10:00", "12:00"], [], ["旧"]],
  ["碰边不算重叠，前面", ["09:00", "10:00"], [], []],
  ["碰边不算重叠，后面", ["12:00", "13:00"], [], []],
] as const)("让位：%s", (_, [from, to], puts, removes) => {
  const result = yieldTo(entry("新", from, to, later), [entry("旧", "10:00", "12:00")]);
  expect(result.puts.map(clocks)).toEqual(puts);
  expect(result.removes).toEqual(removes);
});

test("先编辑的晚到：让位的是它自己，后编辑的一动不动", () => {
  const result = yieldTo(entry("早写的", "10:00", "12:00"), [entry("晚写的", "10:30", "11:00", later)]);
  expect(result.puts.map((piece) => [piece.categoryId, clocks(piece)])).toEqual([
    ["早写的", "10:00-10:30"],
    ["早写的", "11:00-12:00"],
  ]);
  expect(result.removes).toEqual([]);
});

test("同一条插进来的东西挪个位置再切一次，不能把上次切出来的那段盖掉", () => {
  const whole = entry("旧", "00:00", "10:00");
  const [head, tail] = yieldTo(entry("插", "04:00", "06:00", later), [whole]).puts;
  const again = yieldTo(entry("插", "02:00", "03:00", at("03", "00:00")), [head as TimeEntry]);
  expect(again.puts.map(({ id }) => id)).not.toContain(tail?.id);
});

test("两端查出邻行的顺序不一样，切出来的编号也要一样", () => {
  const neighbours = [entry("甲", "02:00", "03:00", later), entry("乙", "05:00", "06:00", later)];
  const incoming = entry("早写的", "00:00", "10:00");
  const ids = (list: TimeEntry[]) => yieldTo(incoming, list).puts.map(({ id }) => id);
  expect(ids(neighbours)).toEqual(ids([...neighbours].reverse()));
});

const category = (id: string, parentId: string | null): Category => ({
  id,
  name: id,
  parentId,
  color: "#3b82f6",
  sortOrder: 0,
  archivedAt: null,
  pinnedOrder: null,
  createdAt: at("01", "00:00"),
  updatedAt: at("01", "00:00"),
});

const contextOf = (day: string, entries: TimeEntry[]): DayContext => ({
  day,
  timeZone: ZONE,
  now: new Date(at("23", "12:00")),
  list: async <Row extends SyncRow>(table: SyncTable<Row>, range: RowRange = {}) => {
    const rows: SyncRow[] =
      table.name === categoryTable.name
        ? [category("睡觉", "组")]
        : table === (timeEntryTable as unknown)
          ? entries
          : [];
    return pickRange(table, rows as Row[], range);
  },
});

const overnight: TimeEntry = {
  ...entry("睡觉", "00:00", "01:00"),
  startAt: at("21", "23:10"),
  endAt: at("22", "07:40"),
  note: "做梦\n两次",
};

test("跨 0 点的一条两天各算一截，不能整段记在开始那天", async () => {
  const describe = async (day: string) =>
    (await timeDefine.describeDay?.(contextOf(day, [overnight])))?.markdown;
  expect(await describe("2026-12-21")).toBe("- 23:10–24:00 睡觉（做梦 两次）\n\n一共记了 50 分");
  expect(await describe("2026-12-22")).toBe("- 00:00–07:40 睡觉（做梦 两次）\n\n一共记了 7 小时 40 分");
  expect(await timeDefine.describeDay?.(contextOf("2026-12-23", [overnight]))).toBeNull();
});

test("分类还没同步到的记录照样列出来", async () => {
  const section = await timeDefine.describeDay?.(contextOf("2026-12-22", [entry("没到", "08:00", "09:00")]));
  expect(section?.markdown).toContain("（分类还没同步到）");
});

test("导入的旧记录不算使用次数", async () => {
  const made = { ...entry("甲", "08:00", "09:00"), createdAt: at("22", "09:00") };
  const reader = contextOf("2026-12-22", [made, { ...made, id: "乙", via: "import" }]);
  expect(
    await timeDefine.lifecycle.countUses?.(reader, { start: at("01", "00:00"), end: at("30", "00:00") }),
  ).toBe(1);
});

test("统计含今天且只算到现在，上一期截到同样长", () => {
  expect(statsPeriods(new Date("2026-12-22T09:30:45+08:00"), 7, ZONE)).toEqual({
    current: { start: at("16", "00:00"), end: at("22", "09:30") },
    previous: { start: at("09", "00:00"), end: at("15", "09:30") },
  });
});

test("月报里每天记几回：10 分钟内连着记的算一回，没记的日子不拉低平均，导入的不算", async () => {
  const made = (day: string, clock: string, via: TimeEntry["via"] = "punch") =>
    ({ id: `${day}${clock}`, createdAt: at(day, clock), via }) as TimeEntry;
  const rows = [
    // 21 日：连着补四条算一回，晚上再一回
    ...["09:00", "09:08", "09:16", "09:24"].map((clock) => made("21", clock, "manual")),
    made("21", "20:00"),
    // 25 日：正好隔 10 分钟还算同一回，隔 11 分钟是另一回
    ...["08:00", "08:10", "08:21"].map((clock) => made("25", clock)),
    made("26", "10:00", "import"),
    { ...made("21", "12:00"), createdAt: "2026-11-30T15:59:00.000Z" },
  ];
  const reader = { list: async <Row extends SyncRow>() => rows as unknown as Row[] };
  const month = { start: "2026-11-30T16:00:00.000Z", end: "2026-12-31T16:00:00.000Z" };
  const about = { today: "2027-01-01", month, timeZone: ZONE };
  const [line] = (await timeDefine.lifecycle.adviseInReport?.(reader, about)) ?? [];
  expect(line).toContain("平均每天记 2 回");
});
