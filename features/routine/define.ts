import { z } from "zod";
import { addDays, type Day, dayOf, daySchema, daysBetween, weekdayOf } from "#core/day.ts";
import { type EditTime, editTimeSchema } from "#core/edit-time.ts";
import type { DayContext, DaySection, FeatureDefine } from "#core/feature-define.ts";
import { hiddenPartsSetting, readSettingValue, settingTable } from "#core/settings.ts";
import { type RowReader, type SyncRow, type SyncTable, syncRowShape } from "#core/sync-table.ts";

export const MAX_STEPS = 20;
export const MAX_TITLE_LENGTH = 200;

export type Rhythm =
  | { kind: "days"; every: number }
  | { kind: "weeks"; every: number; weekdays: number[] }
  | { kind: "months"; every: number; monthDay: number }
  | { kind: "afterDone"; days: number };

export interface Step {
  id: string;
  title: string;
}

export interface Routine extends SyncRow {
  title: string;
  rhythm: Rhythm;
  steps: Step[];
  /** 从哪天起按现在的节奏算。之前的日子只认勾过的，不说「没做」。 */
  anchorDate: Day;
  stoppedAt: EditTime | null;
  sortOrder: number;
}

/** 一次勾选一行：整条一行，每个步骤各一行。取消就是删掉。 */
export interface RoutineCheck extends SyncRow {
  routineId: string;
  /** 这一次的应做日。 */
  slot: Day;
  stepId: string | null;
  state: "done" | "skipped";
  /** 算哪天做的。 */
  doneOn: Day;
  checkedAt: EditTime;
}

const count = z.number().int().min(1).max(999);

export const rhythmSchema = z.discriminatedUnion("kind", [
  z.looseObject({ kind: z.literal("days"), every: count }),
  z.looseObject({
    kind: z.literal("weeks"),
    every: count,
    weekdays: z.array(z.number().int().min(1).max(7)).min(1),
  }),
  z.looseObject({ kind: z.literal("months"), every: count, monthDay: z.number().int().min(1).max(31) }),
  z.looseObject({ kind: z.literal("afterDone"), days: count }),
]);

export const routineTable: SyncTable<Routine> = {
  name: "routines",
  schema: z.looseObject({
    ...syncRowShape,
    title: z.string().min(1).max(MAX_TITLE_LENGTH),
    rhythm: rhythmSchema,
    steps: z
      .array(z.looseObject({ id: z.string().min(1), title: z.string().min(1).max(MAX_TITLE_LENGTH) }))
      .max(MAX_STEPS)
      .default([]),
    anchorDate: daySchema,
    stoppedAt: editTimeSchema.nullable().default(null),
    sortOrder: z.number().int().default(0),
  }) as unknown as z.ZodType<Routine>,
  columns: {
    title: { column: "title" },
    rhythm: { column: "rhythm", json: true },
    steps: { column: "steps", json: true },
    anchorDate: { column: "anchor_date" },
    stoppedAt: { column: "stopped_at" },
    sortOrder: { column: "sort_order" },
  },
  serverOnly: [],
  sortKey: (row) => row.createdAt,
};

export const routineCheckTable: SyncTable<RoutineCheck> = {
  name: "routine_checks",
  schema: z.looseObject({
    ...syncRowShape,
    routineId: z.string().min(1),
    slot: daySchema,
    stepId: z.string().min(1).nullable().default(null),
    state: z.enum(["done", "skipped"]),
    doneOn: daySchema,
    checkedAt: editTimeSchema,
  }),
  columns: {
    routineId: { column: "routine_id" },
    slot: { column: "slot" },
    stepId: { column: "step_id" },
    state: { column: "state" },
    doneOn: { column: "done_on" },
    checkedAt: { column: "checked_at" },
  },
  serverOnly: [],
  sortKey: (row) => row.slot,
};

/** 编号由内容拼出来，两台设备勾同一条得到同一行。 */
export const checkId = (routineId: string, slot: Day, stepId?: string): string =>
  stepId === undefined ? `${routineId}/${slot}` : `${routineId}/${slot}/${stepId}`;

export const sortRoutines = (routines: readonly Routine[]): Routine[] =>
  [...routines].sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt.localeCompare(b.createdAt));

/* —— 某一次做完没有 —— */

export interface SlotResult {
  slot: Day;
  state: RoutineCheck["state"];
  doneOn: Day;
}

/** `rows` 是同一条例行、同一个应做日的行。 */
function resultOfRows(routine: Routine, slot: Day, rows: readonly RoutineCheck[]): SlotResult | null {
  const whole = rows.find(({ stepId }) => stepId === null);
  if (whole) return { slot, state: whole.state, doneOn: whole.doneOn };
  // 两台设备各勾一半步骤时，谁都没写整条那一行
  const days = routine.steps.flatMap((step) =>
    rows.filter(({ stepId }) => stepId === step.id).map(({ doneOn }) => doneOn),
  );
  if (routine.steps.length === 0 || days.length < routine.steps.length) return null;
  return { slot, state: "done", doneOn: days.sort().at(-1) as Day };
}

export const resultOf = (routine: Routine, checks: readonly RoutineCheck[], slot: Day): SlotResult | null =>
  resultOfRows(
    routine,
    slot,
    checks.filter((check) => check.routineId === routine.id && check.slot === slot),
  );

export const isDone = (routine: Routine, checks: readonly RoutineCheck[], slot: Day): boolean =>
  resultOf(routine, checks, slot)?.state === "done";

/** 这条例行做完或跳过的每一次。 */
export function resultsOf(routine: Routine, checks: readonly RoutineCheck[]): SlotResult[] {
  const bySlot = new Map<Day, RoutineCheck[]>();
  for (const check of checks) {
    if (check.routineId !== routine.id) continue;
    bySlot.set(check.slot, [...(bySlot.get(check.slot) ?? []), check]);
  }
  return [...bySlot].flatMap(([slot, rows]) => resultOfRows(routine, slot, rows) ?? []);
}

/* —— 哪天该做 —— */

const mondayOf = (day: Day): Day => addDays(day, 1 - weekdayOf(day));
/** 从公元 0 年起第几个月，方便隔几个月地数。 */
const monthNumberOf = (day: Day): number => Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7)) - 1;
const firstDayOf = (month: number): Day =>
  `${String(Math.floor(month / 12)).padStart(4, "0")}-${String((month % 12) + 1).padStart(2, "0")}-01`;
/** 那个月的几号；当月没有这一号就是月底。 */
function dayInMonth(month: number, monthDay: number): Day {
  const length = daysBetween(firstDayOf(month), firstDayOf(month + 1));
  return addDays(firstDayOf(month), Math.min(monthDay, length) - 1);
}

/** 返回的判断只对 anchorDate 当天及以后有意义。「做完再算」没有固定的应做日。 */
function slotTestOf({ rhythm, anchorDate }: Routine): (day: Day) => boolean {
  switch (rhythm.kind) {
    case "days":
      return (day) => daysBetween(anchorDate, day) % rhythm.every === 0;
    case "weeks": {
      let first = anchorDate;
      while (!rhythm.weekdays.includes(weekdayOf(first))) first = addDays(first, 1);
      const firstWeek = mondayOf(first);
      return (day) =>
        rhythm.weekdays.includes(weekdayOf(day)) &&
        daysBetween(firstWeek, mondayOf(day)) % (7 * rhythm.every) === 0;
    }
    case "months": {
      let first = monthNumberOf(anchorDate);
      if (dayInMonth(first, rhythm.monthDay) < anchorDate) first += 1;
      return (day) => {
        const month = monthNumberOf(day);
        return (month - first) % rhythm.every === 0 && day === dayInMonth(month, rhythm.monthDay);
      };
    }
    case "afterDone":
      return () => false;
  }
}

/** from 到 to（含两头）之间按日历该做的日子，旧的在前。 */
export function slotsBetween(routine: Routine, from: Day, to: Day): Day[] {
  const isSlot = slotTestOf(routine);
  const slots: Day[] = [];
  for (let day = from > routine.anchorDate ? from : routine.anchorDate; day <= to; day = addDays(day, 1)) {
    if (isSlot(day)) slots.push(day);
  }
  return slots;
}

/** 按现在的节奏，这天本来该不该做。停用以后和改节奏以前都不算。 */
export const isExpectedOn = (routine: Routine, day: Day, timeZone: string): boolean =>
  day >= routine.anchorDate &&
  (routine.stoppedAt === null || day < dayOf(routine.stoppedAt, timeZone)) &&
  slotTestOf(routine)(day);

/** 「做完再算」的下一次：上次做完或跳过之后过 N 天，从没做过就是 anchorDate。 */
function slotAfterDone(routine: Routine, days: number, checks: readonly RoutineCheck[]): Day {
  const results = resultsOf(routine, checks);
  const nexts = results.map(({ doneOn }) => addDays(doneOn, days));
  let slot = [routine.anchorDate, ...nexts].sort().at(-1) as Day;
  // 旧版导来的，可能已经提前做过这一次；不跳过去就会一直挂着「已勾却晚了」
  const handled = new Set(results.map((result) => result.slot));
  while (handled.has(slot)) slot = addDays(slot, days);
  return slot;
}

export interface Due {
  slot: Day;
  daysLate: number;
}

/** 今天该不该出现。只看最近一次应做日，更早漏掉的就空着，不能挡住后面的。 */
export function dueOn(routine: Routine, checks: readonly RoutineCheck[], today: Day): Due | null {
  if (routine.stoppedAt !== null) return null;
  const { rhythm } = routine;
  let slot: Day | undefined;
  if (rhythm.kind === "afterDone") {
    slot = slotAfterDone(routine, rhythm.days, checks);
  } else {
    slot = slotsBetween(routine, routine.anchorDate, today).at(-1);
    if (slot !== undefined && resultOf(routine, checks, slot)) return null;
  }
  if (slot === undefined || slot > today) return null;
  return { slot, daysLate: daysBetween(slot, today) };
}

/** 现在不用做时，下一次是哪天。 */
export function nextSlotAfter(routine: Routine, checks: readonly RoutineCheck[], today: Day): Day {
  if (routine.rhythm.kind === "afterDone") return slotAfterDone(routine, routine.rhythm.days, checks);
  const isSlot = slotTestOf(routine);
  let day = addDays(today, 1);
  if (day < routine.anchorDate) day = routine.anchorDate;
  while (!isSlot(day)) day = addDays(day, 1);
  return day;
}

/**
 * 昨天漏了、要单独问一句的。只问天天做的：别的节奏漏了昨天，今天的清单里本来就挂着。
 */
export function missedYesterday(routine: Routine, checks: readonly RoutineCheck[], today: Day): Day | null {
  const yesterday = addDays(today, -1);
  if (routine.stoppedAt !== null || !isEveryDay(routine) || yesterday < routine.anchorDate) return null;
  return resultOf(routine, checks, yesterday) ? null : yesterday;
}

export const isEveryDay = ({ rhythm }: Routine): boolean =>
  (rhythm.kind === "days" && rhythm.every === 1) ||
  (rhythm.kind === "weeks" && rhythm.every === 1 && new Set(rhythm.weekdays).size === 7);

const STALE_DAYS = 56;

/**
 * 很久没做过、可以考虑停用的。一般看 8 周；一两个月才轮到一次的，8 周里可能只有一次机会，
 * 所以至少错过连着的两次才算。
 */
export function isStale(routine: Routine, checks: readonly RoutineCheck[], today: Day): boolean {
  if (routine.stoppedAt !== null) return false;
  const secondLast =
    routine.rhythm.kind === "afterDone"
      ? addDays(today, -2 * routine.rhythm.days)
      : slotsBetween(routine, routine.anchorDate, addDays(today, -1)).at(-2);
  if (secondLast === undefined) return false;
  const since = [secondLast, addDays(today, -STALE_DAYS)].sort()[0] as Day;
  if (routine.anchorDate > since) return false;
  return !checks.some(
    ({ routineId, state, doneOn }) => routineId === routine.id && state === "done" && doneOn >= since,
  );
}

async function adviseStopping(reader: RowReader, { today }: { today: Day }): Promise<string[]> {
  const routines = await reader.list(routineTable);
  const checks = await reader.list(routineCheckTable);
  const names = sortRoutines(routines)
    .filter((routine) => isStale(routine, checks, today))
    .map(({ title }) => title);
  return names.length === 0 ? [] : [`很久没做过的例行，可以考虑停用：${names.join("、")}`];
}

/* —— 说给人听 —— */

export const weekdayName = (weekday: number): string => `周${"一二三四五六日"[weekday - 1]}`;

export function describeRhythm(rhythm: Rhythm): string {
  switch (rhythm.kind) {
    case "days":
      return rhythm.every === 1 ? "每天" : `每 ${rhythm.every} 天`;
    case "weeks": {
      const names = [...rhythm.weekdays]
        .sort((a, b) => a - b)
        .map(weekdayName)
        .join("、");
      return rhythm.every === 1 ? `每${names}` : `每 ${rhythm.every} 周的${names}`;
    }
    case "months":
      return rhythm.every === 1
        ? `每月 ${rhythm.monthDay} 号`
        : `每 ${rhythm.every} 个月的 ${rhythm.monthDay} 号`;
    case "afterDone":
      return `做完后隔 ${rhythm.days} 天`;
  }
}

/* —— 某一天 —— */

export interface DayEntry {
  routine: Routine;
  /** partial：这天勾了几步但没做完。missed：该做没做。 */
  state: "done" | "skipped" | "partial" | "missed";
  slot: Day;
  steps: (Step & { done: boolean })[];
}

/** 一条例行在某一天的样子；那天没它的事就是 null。 */
function entryOfDay(
  routine: Routine,
  checks: readonly RoutineCheck[],
  { day, today, timeZone }: { day: Day; today: Day; timeZone: string },
): DayEntry | null {
  const own = checks.filter((check) => check.routineId === routine.id);
  const entry = (state: DayEntry["state"], slot: Day): DayEntry => ({
    routine,
    state,
    slot,
    steps: routine.steps.map((step) => ({
      ...step,
      // 后来才补勾的不算在这一天头上，不然会写成「没做完，2/2 步」
      done: own.some((check) => check.slot === slot && check.stepId === step.id && check.doneOn <= day),
    })),
  });
  const results = resultsOf(routine, own).filter(({ doneOn }) => doneOn === day);
  const result = results.find(({ state }) => state === "done") ?? results[0];
  if (result) return entry(result.state, result.slot);
  const ticked = own.find((check) => check.doneOn === day && check.stepId !== null);
  if (ticked) return entry("partial", ticked.slot);
  // 今天还没过完，不能说没做
  if (day < today && isExpectedOn(routine, day, timeZone) && !resultOf(routine, own, day)) {
    return entry("missed", day);
  }
  return null;
}

export const entriesOfDay = (
  routines: readonly Routine[],
  checks: readonly RoutineCheck[],
  when: { day: Day; today: Day; timeZone: string },
): DayEntry[] => sortRoutines(routines).flatMap((routine) => entryOfDay(routine, checks, when) ?? []);

export function stepProgress(steps: DayEntry["steps"]): string | null {
  if (steps.length === 0) return null;
  return `${steps.filter(({ done }) => done).length}/${steps.length} 步`;
}

function writeLine({ routine, state, steps }: DayEntry): string {
  const note = state === "skipped" ? "跳过" : stepProgress(steps);
  return `- [${state === "done" ? "x" : " "}] ${routine.title}${note ? `（${note}）` : ""}`;
}

async function describeRoutineDay(context: DayContext): Promise<DaySection | null> {
  const { day, timeZone, now } = context;
  // 藏起来就是不用了：只说做过的，不再天天列没做的
  const { key } = hiddenPartsSetting;
  const [setting] = await context.list(settingTable, { from: key, to: key });
  const isHidden = "routine" in readSettingValue(hiddenPartsSetting, setting);
  const entries = entriesOfDay(await context.list(routineTable), await context.list(routineCheckTable), {
    day,
    timeZone,
    today: dayOf(now, timeZone),
  }).filter(({ state }) => !isHidden || state !== "missed");
  if (entries.length === 0) return null;
  return {
    data: entries.map(({ routine, state, steps }) => ({
      id: routine.id,
      title: routine.title,
      state,
      steps,
    })),
    markdown: entries.map(writeLine).join("\n"),
  };
}

export const routineDefine: FeatureDefine = {
  id: "routine",
  name: "例行",
  purpose: "按日期重复要做的事",
  tables: [routineTable, routineCheckTable],
  lifecycle: {
    countsWhen: "勾掉一条例行",
    hideWhen: { weeks: 4, fewerThan: 4 },
    countUses: async (reader, { start, end }) =>
      (await reader.list(routineCheckTable)).filter(
        ({ stepId, state, checkedAt }) =>
          stepId === null && state === "done" && checkedAt >= start && checkedAt < end,
      ).length,
    adviseInReport: adviseStopping,
  },
  describeDay: describeRoutineDay,
};
