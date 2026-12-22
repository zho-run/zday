import { z } from "zod";
import { addDays, clockOf, type Day, dayBounds, dayOf, momentAt, weekdayOf } from "#core/day.ts";
import { deriveId } from "#core/derive-id.ts";
import { type EditTime, editTimeSchema, latestTime } from "#core/edit-time.ts";
import type { DayContext, DaySection, FeatureDefine, Period } from "#core/feature-define.ts";
import {
  type RowRange,
  type RowReader,
  type SyncRow,
  type SyncTable,
  syncRowShape,
} from "#core/sync-table.ts";

/** `parentId` 为空的是分组，否则是分类；时间只能记在分类上。 */
export interface Category extends SyncRow {
  name: string;
  parentId: string | null;
  color: string;
  sortOrder: number;
  archivedAt: EditTime | null;
  /** 固定在打点按钮最前面的次序；不固定是 null。 */
  pinnedOrder: number | null;
}

export interface TimeEntry extends SyncRow {
  categoryId: string;
  startAt: EditTime;
  endAt: EditTime;
  note: string | null;
  via: "punch" | "hotkey" | "manual" | "import";
}

export const categoryTable: SyncTable<Category> = {
  name: "categories",
  schema: z.looseObject({
    ...syncRowShape,
    name: z.string().min(1).max(50),
    parentId: z.string().max(200).nullable().default(null),
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
    sortOrder: z.number().int(),
    archivedAt: editTimeSchema.nullable().default(null),
    pinnedOrder: z.number().int().nullable().default(null),
  }),
  columns: {
    name: { column: "name" },
    parentId: { column: "parent_id" },
    color: { column: "color" },
    sortOrder: { column: "sort_order" },
    archivedAt: { column: "archived_at" },
    pinnedOrder: { column: "pinned_order" },
  },
  serverOnly: [],
  sortKey: (category) => category.createdAt,
};

const wholeMinute = editTimeSchema.refine((time) => time.endsWith(":00.000Z"), "要落在整分钟上");

// 这里不拦「晚于现在」：钟快的设备记的东西会被整条拒收。只在界面上拦
export const timeEntryTable: SyncTable<TimeEntry> = {
  name: "time_entries",
  schema: z
    .looseObject({
      ...syncRowShape,
      categoryId: z.string().min(1).max(200),
      startAt: wholeMinute,
      endAt: wholeMinute,
      note: z.string().max(2000).nullable().default(null),
      via: z.enum(["punch", "hotkey", "manual", "import"]),
    })
    .refine(({ startAt, endAt }) => endAt > startAt, "结束要晚于开始"),
  columns: {
    categoryId: { column: "category_id" },
    startAt: { column: "start_at" },
    endAt: { column: "end_at" },
    note: { column: "note" },
    via: { column: "via" },
  },
  serverOnly: [],
  sortKey: (entry) => entry.startAt,
};

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

/** 时刻是定长字符串，直接比得出先后；Math.min 用不了。 */
export const earliestTime = (...times: readonly EditTime[]): EditTime => [...times].sort()[0] as EditTime;

export const floorToMinute = (moment: Date): EditTime =>
  new Date(Math.floor(moment.getTime() / MINUTE_MS) * MINUTE_MS).toISOString();

export const minutesBetween = (from: EditTime, to: EditTime): number =>
  Math.round((Date.parse(to) - Date.parse(from)) / MINUTE_MS);

export function formatDuration(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${rest} 分`;
  return rest === 0 ? `${hours} 小时` : `${hours} 小时 ${rest} 分`;
}

/** 一段的结束正好落在那天末尾时写 24:00，写 00:00 会像是倒着走。 */
export const endClockOf = (time: EditTime, dayEnd: EditTime, timeZone: string): string =>
  time === dayEnd ? "24:00" : clockOf(time, timeZone);

/*
 * 按时间段找记录。库里只按开始时刻排，跨进这一段的记录开始得更早。
 * 互相不重叠时，跨进来的只可能是紧挨着的前一条（withPrevious，多长都找得到）。
 * 同步到一半时本机可能暂时有重叠的行，所以再往前多看两天；漏掉的最后由服务器裁。
 * 不整表读：一年上万条，每存一次都要逐条校验一遍。
 */
const LOOK_BACK_MS = 48 * HOUR_MS;

export const nearbyRange = ({ start, end }: Period): RowRange => ({
  from: new Date(Date.parse(start) - LOOK_BACK_MS).toISOString(),
  to: end,
  withPrevious: true,
});

export const overlaps = (entry: Pick<TimeEntry, "startAt" | "endAt">, { start, end }: Period): boolean =>
  entry.startAt < end && entry.endAt > start;

export const periodOf = ({ startAt, endAt }: Pick<TimeEntry, "startAt" | "endAt">): Period => ({
  start: startAt,
  end: endAt,
});

export async function listEntriesBetween(reader: RowReader, period: Period): Promise<TimeEntry[]> {
  const found = await reader.list(timeEntryTable, nearbyRange(period));
  return found.filter((entry) => overlaps(entry, period));
}

/** 断了这么久、又换了天，就不接着上一条算。 */
const BREAK_MS = 16 * HOUR_MS;

/** 「上一条」指结束最晚的那条，不是开始最晚的。 */
export const latestEnding = <Entry extends Pick<TimeEntry, "endAt">>(
  entries: readonly Entry[],
): Entry | null =>
  entries.reduce<Entry | null>(
    (latest, entry) => (!latest || entry.endAt > latest.endAt ? entry : latest),
    null,
  );

/** 现在点一下会记哪一段；起点不早于终点（刚记过，或钟倒退了）就是 null。 */
export function nextPunch({
  latest,
  now,
  timeZone,
}: {
  latest: Pick<TimeEntry, "endAt"> | null;
  now: Date;
  timeZone: string;
}): { startAt: EditTime; endAt: EditTime } | null {
  const endAt = floorToMinute(now);
  const today = dayOf(now, timeZone);
  const isBroken =
    !latest ||
    (dayOf(latest.endAt, timeZone) < today && Date.parse(endAt) - Date.parse(latest.endAt) >= BREAK_MS);
  const startAt = isBroken ? dayBounds(today, timeZone).start : latest.endAt;
  return startAt < endAt ? { startAt, endAt } : null;
}

/** 「昨天 23:40 到现在，1 小时 35 分」：现在点一下会记哪段。打点块和热键小条说同一句话。 */
export function describeNextPunch(
  latest: Pick<TimeEntry, "endAt"> | null,
  now: Date,
  timeZone: string,
): string {
  const today = dayOf(now, timeZone);
  const clockFrom = (time: EditTime) =>
    `${dayOf(time, timeZone) < today ? "昨天 " : ""}${clockOf(time, timeZone)}`;
  const next = nextPunch({ latest, now, timeZone });
  if (next) {
    return `${clockFrom(next.startAt)} 到现在，${formatDuration(minutesBetween(next.startAt, next.endAt))}`;
  }
  return `${latest ? `记到 ${clockFrom(latest.endAt)} 了` : "刚记过"}，过一分钟再记`;
}

/** 从一段里挖掉 winner 占的部分：剩零、一或两段。 */
function cutOut(piece: TimeEntry, winner: TimeEntry): TimeEntry[] {
  if (!overlaps(piece, periodOf(winner))) return [piece];
  const head = piece.startAt < winner.startAt ? [{ ...piece, endAt: winner.startAt }] : [];
  if (piece.endAt <= winner.endAt) return head;
  const tail = { ...piece, startAt: winner.endAt };
  // 只用两个编号推不够：同一条挪个位置再挖一次，会把上次切出来的那段整个盖掉
  if (head.length > 0) tail.id = deriveId(piece.id, winner.id, piece.updatedAt, winner.endAt);
  return [...head, tail];
}

/**
 * 两端共用的让位规则：incoming 刚写入，算出跟它重叠的行要改哪些、删哪些。后编辑的完整。
 * 被裁的行编辑时刻不动；切出来的后一段编号是推出来的，两端各自切也是同一行。
 */
export function yieldTo(
  incoming: TimeEntry,
  neighbours: readonly TimeEntry[],
): { puts: TimeEntry[]; removes: string[] } {
  const puts: TimeEntry[] = [];
  const removes: string[] = [];
  // 两端查出来的顺序不一样；挖的顺序定死，切出来的编号才对得上
  const overlapping = neighbours
    .filter((other) => other.id !== incoming.id && overlaps(other, periodOf(incoming)))
    .sort((a, b) => (a.startAt + a.id < b.startAt + b.id ? -1 : 1));
  const cut = (loser: TimeEntry, winners: readonly TimeEntry[]) => {
    let pieces = [loser];
    for (const winner of winners) pieces = pieces.flatMap((piece) => cutOut(piece, winner));
    puts.push(...pieces);
    if (!pieces.some(({ id }) => id === loser.id)) removes.push(loser.id);
  };
  const later = overlapping.filter(({ updatedAt }) => updatedAt > incoming.updatedAt);
  if (later.length > 0) cut(incoming, later);
  for (const earlier of overlapping) if (!later.includes(earlier)) cut(earlier, [incoming]);
  return { puts, removes };
}

/**
 * 同一次编辑的两个样子，各自被别的记录裁过：两边都还剩着的那部分。
 * 裁只会变短，所以短的那份知道得更多。不是裁出来的差别、没有共同部分、或 current 已经是了，返回 null。
 */
export function sharedPart(current: TimeEntry, incoming: TimeEntry): TimeEntry | null {
  const isSameEdit =
    current.categoryId === incoming.categoryId &&
    current.note === incoming.note &&
    current.via === incoming.via;
  const startAt = latestTime(current.startAt, incoming.startAt);
  const endAt = earliestTime(current.endAt, incoming.endAt);
  if (!isSameEdit || startAt >= endAt) return null;
  if (startAt === current.startAt && endAt === current.endAt) return null;
  return { ...current, startAt, endAt };
}

/** 在 at 处切成两段；不在中间就是 null。后一段的编号由调用的人给。 */
export function splitEntry(entry: TimeEntry, at: EditTime) {
  if (at <= entry.startAt || at >= entry.endAt) return null;
  const { id, categoryId, note, via, endAt } = entry;
  return { first: { id, endAt: at }, second: { categoryId, note, via, startAt: at, endAt } };
}

export interface Segment {
  entry: TimeEntry;
  startAt: EditTime;
  endAt: EditTime;
}

/** 落在这段时间里的部分，从早到晚。跨 0 点的记录在两天各显示一截。 */
export const segmentsWithin = (entries: readonly TimeEntry[], period: Period): Segment[] =>
  entries
    .filter((entry) => overlaps(entry, period))
    .map((entry) => ({
      entry,
      startAt: latestTime(entry.startAt, period.start),
      endAt: earliestTime(entry.endAt, period.end),
    }))
    .sort((a, b) => (a.startAt < b.startAt ? -1 : 1));

/** 分类编号 → 这段时间里占了几分钟。 */
export function minutesByCategory(entries: readonly TimeEntry[], period: Period): Map<string, number> {
  const totals = new Map<string, number>();
  for (const { entry, startAt, endAt } of segmentsWithin(entries, period)) {
    totals.set(entry.categoryId, (totals.get(entry.categoryId) ?? 0) + minutesBetween(startAt, endAt));
  }
  return totals;
}

export const sumMinutes = (totals: ReadonlyMap<string, number>): number =>
  [...totals.values()].reduce((sum, minutes) => sum + minutes, 0);

/** 分类是逐行同步来的，可能比记录晚到。 */
export const MISSING_CATEGORY = "（分类还没同步到）";

export const nameOf = (categories: readonly Category[], id: string): string =>
  categories.find((category) => category.id === id)?.name ?? MISSING_CATEGORY;

export const bySortOrder = (a: Category, b: Category): number =>
  a.sortOrder - b.sortOrder || (a.id < b.id ? -1 : 1);

/** 现在能记时间的分类：自己和所在分组都没归档。按分组排，组内按自己的次序。 */
export function activeCategories(categories: readonly Category[]): Category[] {
  const byId = new Map(categories.map((category) => [category.id, category]));
  const groupOrder = (category: Category) => byId.get(category.parentId ?? "")?.sortOrder ?? 0;
  return categories
    .filter(
      (category) =>
        category.parentId !== null && !category.archivedAt && !byId.get(category.parentId)?.archivedAt,
    )
    .sort((a, b) => groupOrder(a) - groupOrder(b) || bySortOrder(a, b));
}

/** 重名的（不同分组下都叫「其他」）带上分组名，不然按钮上分不清。 */
export function labelOf(categories: readonly Category[], id: string): string {
  const name = nameOf(categories, id);
  const sameName = activeCategories(categories).filter((category) => category.name === name);
  if (sameName.length < 2) return name;
  const parentId = categories.find((category) => category.id === id)?.parentId;
  return parentId ? `${nameOf(categories, parentId)}·${name}` : name;
}

/** 按钮次数统计到本周一 0 点为止的 30 天：一周之内按钮不会换位置。 */
export function buttonCountPeriod(today: Day, timeZone: string): Period {
  const monday = addDays(today, 1 - weekdayOf(today));
  return { start: dayBounds(addDays(monday, -30), timeZone).start, end: dayBounds(monday, timeZone).start };
}

/** 固定的在前，其余按用得多少。 */
export function orderForButtons(
  categories: readonly Category[],
  recent: readonly TimeEntry[],
  period: Period,
): Category[] {
  const uses = new Map<string, number>();
  for (const { categoryId, startAt } of recent) {
    if (startAt >= period.start && startAt < period.end)
      uses.set(categoryId, (uses.get(categoryId) ?? 0) + 1);
  }
  const pinned = (category: Category) => category.pinnedOrder ?? Number.MAX_SAFE_INTEGER;
  // 原来就按分组和组内次序排好了，次数一样的保持那个顺序
  return activeCategories(categories).sort(
    (a, b) => pinned(a) - pinned(b) || (uses.get(b.id) ?? 0) - (uses.get(a.id) ?? 0),
  );
}

/** 统计页的两段时间：最近 days 天（含今天，到此刻），和它往前平移 days 天的那一段。 */
export function statsPeriods(now: Date, days: number, timeZone: string) {
  const today = dayOf(now, timeZone);
  return {
    current: { start: dayBounds(addDays(today, 1 - days), timeZone).start, end: floorToMinute(now) },
    previous: {
      start: dayBounds(addDays(today, 1 - 2 * days), timeZone).start,
      // 截到同一个钟点：今天才过了一半，跟整整 days 天比会总像是变少了
      end: momentAt(addDays(today, -days), clockOf(now, timeZone), timeZone),
    },
  };
}

async function describeTimeDay(context: DayContext): Promise<DaySection | null> {
  const { day, timeZone } = context;
  const bounds = dayBounds(day, timeZone);
  const entries = await listEntriesBetween(context, bounds);
  if (entries.length === 0) return null;
  const categories = await context.list(categoryTable);
  const segments = segmentsWithin(entries, bounds).map(({ entry, startAt, endAt }) => ({
    startAt,
    endAt,
    categoryId: entry.categoryId,
    category: labelOf(categories, entry.categoryId),
    note: entry.note,
    minutes: minutesBetween(startAt, endAt),
  }));
  const totals = [...minutesByCategory(entries, bounds)].map(([categoryId, minutes]) => ({
    categoryId,
    category: labelOf(categories, categoryId),
    minutes,
  }));
  const totalMinutes = segments.reduce((sum, { minutes }) => sum + minutes, 0);
  const lines = segments.map(({ startAt, endAt, category, note }) => {
    const span = `${clockOf(startAt, timeZone)}–${endClockOf(endAt, bounds.end, timeZone)}`;
    const remark = note ? `（${note.replaceAll(/\s+/g, " ")}）` : "";
    return `- ${span} ${category}${remark}`;
  });
  return {
    data: { segments, totals, totalMinutes },
    markdown: [...lines, "", `一共记了 ${formatDuration(totalMinutes)}`].join("\n"),
  };
}

export const statsPartId = "time.stats";

/** 隔这么久以内连着记的算一次。 */
const SAME_GO_MS = 10 * 60 * 1000;

/** 新版做得成不成就看它：用得上的打点是当下一次次点的，不是攒着一口气补的。只对有记录的日子取平均。 */
async function describeEntryRate(
  reader: RowReader,
  { month, timeZone }: { month: Period; timeZone: string },
): Promise<string[]> {
  const stamps = (await reader.list(timeEntryTable))
    .filter(({ via, createdAt }) => via !== "import" && createdAt >= month.start && createdAt < month.end)
    .map(({ createdAt }) => createdAt)
    .sort();
  const goes = stamps.filter((stamp, index) => {
    const before = stamps[index - 1];
    return before === undefined || Date.parse(stamp) - Date.parse(before) > SAME_GO_MS;
  });
  if (goes.length === 0) return [];
  const days = new Set(goes.map((stamp) => dayOf(stamp, timeZone))).size;
  const rate = Math.round((goes.length / days) * 10) / 10;
  return [
    `有记录的日子平均每天记 ${rate} 回（10 分钟内连着记的算一回）。9 回以上、空白不超过 2 天算成了；不到 5 回，先别加新功能，弄清为什么。`,
  ];
}

export const timeDefine: FeatureDefine = {
  id: "time",
  name: "时间",
  purpose: "记了哪段时间在干什么",
  tables: [categoryTable, timeEntryTable],
  lifecycle: {
    countsWhen: "写入一条时间记录",
    hideWhen: "never",
    // 按记下的时刻数，不是按那段时间在哪天：补的旧账也是这时候用的
    countUses: async (reader, { start, end }) =>
      (await reader.list(timeEntryTable)).filter(
        ({ via, createdAt }) => via !== "import" && createdAt >= start && createdAt < end,
      ).length,
    adviseInReport: describeEntryRate,
  },
  parts: [
    {
      id: statsPartId,
      name: "时间统计",
      countsWhen: "打开一次",
      hideWhen: { weeks: 8, fewerThan: 2 },
      actions: ["open"],
    },
  ],
  describeDay: describeTimeDay,
};
