// 旧行换成新表的行。纯函数：同一份输入，算出来逐行一样。
// 放不进新表的行记进 leftOut，不改它的内容硬塞进去。
import type { z } from "zod";
import { addDays, type Day, dayOf, daySchema, daysBetween, momentAt } from "#core/day.ts";
import { type EditTime, latestTime } from "#core/edit-time.ts";
import type { SyncRow, SyncTable } from "#core/sync-table.ts";
import { type Clip, clipTable, MAX_CLIP_LENGTH } from "#features/clip/define.ts";
import { type DoneItem, doneItemId, doneItemTable } from "#features/done-item/define.ts";
import {
  checkId,
  MAX_STEPS,
  MAX_TITLE_LENGTH,
  nextSlotAfter,
  type Rhythm,
  type Routine,
  type RoutineCheck,
  routineCheckTable,
  routineTable,
  type Step,
  slotsBetween,
} from "#features/routine/define.ts";
import {
  type Category,
  categoryTable,
  floorToMinute,
  type TimeEntry,
  timeEntryTable,
} from "#features/time/define.ts";
import type { OldData, OldTask } from "./read-old.ts";

/** 做完的事的来源名。日终提取改写新接口时要用同一个，同一件事才不会记两遍。 */
export const DONE_ITEM_SOURCE = "day-extract";

/** 最近那一次搁了这么久还没处理，才算卡死（跟月报建议停用一条例行用的 8 周是同一个数）。 */
const STUCK_DAYS = 56;

export const GROUPS = {
  categories: "分类",
  time_entries: "时间记录",
  clips: "随手存",
  routines: "重复规则",
  steps: "规则的步骤",
  occurrences: "规则的每一次",
  stepTicks: "每一次里的步骤",
  done_items: "做完的事",
} as const;
export type Group = keyof typeof GROUPS;

export interface LeftOut {
  group: Group;
  id: string;
  reason: string;
}

/** 导进来了，但有要人知道的地方。 */
export interface Remark {
  text: string;
  ids: string[];
}

export interface Converted {
  categories: Category[];
  timeEntries: TimeEntry[];
  clips: Clip[];
  routines: Routine[];
  checks: RoutineCheck[];
  doneItems: DoneItem[];
  /** 旧库里每一类几条。 */
  old: Record<Group, number>;
  /** 其中导进来几条（长文拆成多行的仍算一条）。 */
  imported: Record<Group, number>;
  leftOut: LeftOut[];
  remarks: Remark[];
  /** 另外要核对的数。 */
  extraCounts: Record<string, number>;
  /** 不在导入范围的普通任务几条。 */
  otherTasks: number;
}

/** 旧库的时刻换成新格式；看不懂的给空串，新表的校验会拒掉它。 */
function toTime(value: unknown): EditTime {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(\.\d+)?Z?$/.test(value)) {
    return "";
  }
  // 不带 Z 的是 SQLite 自己填的 UTC 时间，直接交给 Date 会被当成本地时间
  const text = value.replace(" ", "T").replace(/Z?$/, "Z");
  const date = new Date(text);
  return daySchema.safeParse(text.slice(0, 10)).success && !Number.isNaN(date.getTime())
    ? date.toISOString()
    : "";
}

const stampsOf = (old: { created_at: string; updated_at: string }) => ({
  createdAt: toTime(old.created_at),
  updatedAt: toTime(old.updated_at),
});

const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** 只说是哪一项、什么毛病，不带内容。 */
const describeProblem = ({ issues }: z.ZodError): string =>
  issues
    .map((issue) => {
      const field = issue.path.join(".");
      if (issue.code === "too_big") return `${field} 超出新版上限`;
      if (issue.code === "too_small") return `${field} 是空的或太小`;
      if (issue.code === "custom") return `${field} ${issue.message}`;
      return `${field} 格式不对`;
    })
    .join("；");

/**
 * 起止都往下取到整分钟。原来不重叠的两段，取整后仍不重叠，也没有哪段变成零长度：
 * 不足一分钟的撑到一分钟，紧跟着它的那段从它结束处起。原来就重叠的照旧重叠。
 */
export function snapToMinutes<Span extends Pick<TimeEntry, "id" | "startAt" | "endAt">>(
  spans: readonly Span[],
): Span[] {
  const floor = (time: EditTime) => floorToMinute(new Date(time));
  const placed: { rawEnd: EditTime; end: EditTime }[] = [];
  return [...spans]
    .sort(
      (a, b) => compareText(a.startAt, b.startAt) || compareText(a.endAt, b.endAt) || compareText(a.id, b.id),
    )
    .map((span) => {
      const earlierEnds = placed.filter(({ rawEnd }) => rawEnd <= span.startAt).map(({ end }) => end);
      const startAt = latestTime(floor(span.startAt), ...earlierEnds);
      const endAt = latestTime(floor(span.endAt), new Date(Date.parse(startAt) + 60_000).toISOString());
      placed.push({ rawEnd: span.endAt, end: endAt });
      return { ...span, startAt, endAt };
    });
}

/** 超过单条上限的长文拆成几段，拼起来一字不差。 */
export function splitText(text: string): string[] {
  const parts: string[] = [];
  for (let from = 0; from < text.length; ) {
    let to = from + MAX_CLIP_LENGTH;
    // 别把一个表情从中间劈开，两半各存一行就都坏了
    const last = text.charCodeAt(to - 1);
    if (to < text.length && last >= 0xd800 && last <= 0xdbff) to -= 1;
    parts.push(text.slice(from, to));
    from = to;
  }
  return parts;
}

interface OldRule {
  freq?: unknown;
  interval?: unknown;
  byWeekday?: unknown;
  byMonthday?: unknown;
  basis?: unknown;
  count?: unknown;
  until?: unknown;
}

interface NewRhythm {
  rhythm: Rhythm;
  anchorDate: Day;
  /** 新版表达不了的地方：有就导成停用，让人看过再开。 */
  stopReasons: string[];
  /** 节奏照样能用，但跟旧版算法不同。 */
  difference: string | null;
}

/**
 * 隔几周、几个月的规则：旧版从开始日所在的周（月）数起，新版从开始日之后第一个应做日所在的周（月）数起。
 * 把起算日挪到旧版本来会轮到的第一个日子，两边的周期才对得上。
 */
function alignAnchor(rhythm: Extract<Rhythm, { kind: "weeks" | "months" }>, startDay: Day): Day {
  const periodOf = (day: Day) =>
    rhythm.kind === "weeks"
      ? // 1970-01-05 是周一
        Math.floor(daysBetween("1970-01-05", day) / 7)
      : Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7));
  const everyPeriod = { rhythm: { ...rhythm, every: 1 }, anchorDate: startDay } as Routine;
  const horizon = addDays(startDay, (rhythm.kind === "weeks" ? 7 : 31) * (rhythm.every + 1));
  const aligned = slotsBetween(everyPeriod, startDay, horizon).find(
    (day) => (periodOf(day) - periodOf(startDay)) % rhythm.every === 0,
  );
  return aligned ?? startDay;
}

const isListOfDays = (value: unknown, allowed: (day: number) => boolean): value is number[] =>
  Array.isArray(value) && value.length > 0 && value.every((day) => Number.isInteger(day) && allowed(day));

export function toRhythm(json: string | null, startDay: Day): NewRhythm | null {
  let old: OldRule;
  try {
    old = (JSON.parse(json ?? "null") ?? {}) as OldRule;
  } catch {
    return null;
  }
  const every = old.interval;
  if (typeof every !== "number" || !Number.isInteger(every) || every < 1 || every > 999) return null;
  const stopReasons: string[] = [];
  if (old.count != null || old.until != null) stopReasons.push("设了次数上限或截止日期，新版没有");
  const difference = old.basis === "completion" ? "旧版按完成日往后推，新版按日历" : null;

  if (old.freq === "daily") {
    const rhythm: Rhythm =
      old.basis === "completion" ? { kind: "afterDone", days: every } : { kind: "days", every };
    return { rhythm, anchorDate: startDay, stopReasons, difference: null };
  }
  if (old.freq === "weekly" && isListOfDays(old.byWeekday, (day) => day >= 1 && day <= 7)) {
    const weekdays = [...new Set(old.byWeekday)].sort((a, b) => a - b);
    const rhythm = { kind: "weeks", every, weekdays } as const;
    return { rhythm, anchorDate: alignAnchor(rhythm, startDay), stopReasons, difference };
  }
  if (
    old.freq === "monthly" &&
    isListOfDays(old.byMonthday, (day) => day === -1 || (day >= 1 && day <= 31))
  ) {
    // 旧版的「月末」是 -1；新版的 31 号在小月就取月末，是同一回事
    const monthDays = [...new Set(old.byMonthday.map((day) => (day === -1 ? 31 : day)))];
    if (monthDays.length > 1) stopReasons.push("一个月里选了几个日子，新版只能选一个（先填了第一个）");
    const rhythm = { kind: "months", every, monthDay: monthDays[0] as number } as const;
    // -1 本来就是月末，不算改了
    const isSkippingShortMonths = old.byMonthday.some((day) => day >= 29);
    const shortMonths = isSkippingShortMonths ? "旧版在没有这一号的月份直接跳过，新版改在月底那天" : null;
    return {
      rhythm,
      anchorDate: alignAnchor(rhythm, startDay),
      stopReasons,
      difference: [difference, shortMonths].filter((each) => each !== null).join("；") || null,
    };
  }
  return null;
}

interface Slot {
  slot: Day;
  isProcessed: boolean;
}

/**
 * 旧版是处理完这一次才生成下一次。最近那一次一直没处理、搁了 8 周以上、按节奏后来又轮到过：
 * 这条规则就卡在这一次上了。返回卡在哪天，没卡是 null。
 */
export function stuckSince(routine: Routine, slots: readonly Slot[], asOf: Day): Day | null {
  const latest = slots
    .map(({ slot }) => slot)
    .sort()
    .at(-1);
  if (latest === undefined || slots.some(({ slot, isProcessed }) => slot === latest && isProcessed)) {
    return null;
  }
  if (daysBetween(latest, asOf) <= STUCK_DAYS) return null;
  const next =
    routine.rhythm.kind === "afterDone"
      ? addDays(latest, routine.rhythm.days)
      : nextSlotAfter(routine, [], latest);
  return next <= asOf ? latest : null;
}

export function convert(old: OldData, timeZone: string): Converted {
  const zero = () => Object.fromEntries(Object.keys(GROUPS).map((group) => [group, 0])) as Converted["old"];
  const result: Converted = {
    categories: [],
    timeEntries: [],
    clips: [],
    routines: [],
    checks: [],
    doneItems: [],
    old: zero(),
    imported: zero(),
    leftOut: [],
    remarks: [],
    extraCounts: {},
    otherTasks: 0,
  };
  const leaveOut = (group: Group, id: string, reason: string) => {
    result.leftOut.push({ group, id, reason });
  };
  const remark = (text: string, id: string) => {
    const found = result.remarks.find((each) => each.text === text);
    if (found) found.ids.push(id);
    else result.remarks.push({ text, ids: [id] });
  };
  /** 一条旧行换成的几行，全都合规才收。 */
  const accept = <Row extends SyncRow>(
    group: Group,
    id: string,
    table: SyncTable<Row>,
    candidates: readonly unknown[],
  ): Row[] | null => {
    const rows: Row[] = [];
    for (const candidate of candidates) {
      const parsed = table.schema.safeParse(candidate);
      if (!parsed.success) {
        leaveOut(group, id, describeProblem(parsed.error));
        return null;
      }
      rows.push(parsed.data);
    }
    result.imported[group] += 1;
    return rows;
  };
  const dayAt = (time: EditTime): Day => (time ? dayOf(time, timeZone) : "");
  /** 做完的该有完成时刻；没有就拿最后改动的时刻顶上，并说一声。 */
  const completedAt = (task: OldTask): EditTime => {
    if (task.completed_at === null) remark("标了完成但没有完成时刻，用最后改动的时刻顶上", task.id);
    return toTime(task.completed_at ?? task.updated_at);
  };

  const latestEdit = latestTime(
    ...[old.categories, old.entries, old.notes, old.tasks].flatMap((rows) =>
      rows.map((row) => toTime(row.updated_at)),
    ),
  );
  /** 「现在」按旧库最后一次改动算，不看导入那天：同一份输入，结果才一样。 */
  const asOf = dayOf(latestEdit, timeZone);

  /* —— 分类 —— */
  result.old.categories = old.categories.length;
  for (const category of old.categories) {
    const color = toHexColor(category.color);
    if (color !== category.color) remark("颜色写法换成了 #RRGGBB（认不出的用灰色）", category.id);
    const rows = accept("categories", category.id, categoryTable, [
      {
        id: category.id,
        ...stampsOf(category),
        name: category.name,
        parentId: category.parent_id || null,
        color,
        sortOrder: Math.round(category.sort_order ?? 0),
        // 旧版只记了归没归档，时刻取最后改动的那一下
        archivedAt: category.is_archived ? toTime(category.updated_at) : null,
        pinnedOrder: null,
      },
    ]);
    if (rows) result.categories.push(...rows);
  }

  /* —— 时间记录 —— */
  result.old.time_entries = old.entries.length;
  const spans = old.entries.flatMap((entry) => {
    const startAt = toTime(entry.start_time);
    const endAt = toTime(entry.end_time);
    if (!startAt || !endAt) leaveOut("time_entries", entry.id, "起止时刻看不懂");
    else if (endAt <= startAt) leaveOut("time_entries", entry.id, "结束不晚于开始");
    else return [{ id: entry.id, startAt, endAt, entry }];
    return [];
  });
  for (const { id, startAt, endAt, entry } of snapToMinutes(spans)) {
    const floored = (time: string) => floorToMinute(new Date(toTime(time)));
    if (startAt !== floored(entry.start_time) || endAt !== floored(entry.end_time)) {
      remark("有不足一分钟的记录，这条为了不重叠、不变成零长度挪了一下起止", id);
    }
    const rows = accept("time_entries", id, timeEntryTable, [
      {
        id,
        ...stampsOf(entry),
        categoryId: entry.category_id,
        startAt,
        endAt,
        note: entry.note,
        via: "import",
      },
    ]);
    if (rows) result.timeEntries.push(...rows);
  }
  const categoryById = new Map(result.categories.map((category) => [category.id, category]));
  for (const [index, entry] of result.timeEntries.entries()) {
    const category = categoryById.get(entry.categoryId);
    if (!category) remark("时间记录的分类没导进来，新版里会显示成缺分类", entry.id);
    else if (category.parentId === null)
      remark("时间记录挂在分组上（新版只能记在分类上），照原样导了", entry.id);
    // 按开始时刻排好了，往后看到第一条不压着的为止
    for (let next = index + 1; (result.timeEntries[next]?.startAt ?? entry.endAt) < entry.endAt; next += 1) {
      remark(
        "旧库里这两条时间本来就重叠：原样导入、没有裁；以后改其中一条时，另一条会让位",
        `${entry.id} 与 ${result.timeEntries[next]?.id}`,
      );
    }
  }

  /* —— 随手存 —— */
  result.old.clips = old.notes.length;
  for (const note of old.notes) {
    const parts = splitText(note.text);
    if (parts.length === 0) {
      leaveOut("clips", note.id, "正文是空的");
      continue;
    }
    const stamps = stampsOf(note);
    if (note.occurred_at !== null && toTime(note.occurred_at) !== stamps.createdAt) {
      remark("旧版显示的时刻和创建时刻不一样，新版按创建时刻", note.id);
    }
    const rows = accept(
      "clips",
      note.id,
      clipTable,
      parts.map((text, index) => ({
        id: index === 0 ? note.id : `${note.id}#${index + 1}`,
        ...stamps,
        text,
        linkTitle: null,
        linkTitleOf: null,
        source: note.source === "agent" ? "agent" : "me",
        sourceLabel: note.source_label || null,
      })),
    );
    if (!rows) continue;
    if (rows.length > 1) remark("正文超过单条上限，拆成几条（编号后带 #2、#3）", note.id);
    result.clips.push(...rows);
  }

  /* —— 重复规则和步骤 —— */
  const byKind = (kind: OldTask["kind"]) => old.tasks.filter((task) => task.kind === kind);
  const taskById = new Map(old.tasks.map((task) => [task.id, task]));
  const rules = byKind("rule");
  const allSteps = byKind("step");
  const occurrences = byKind("occurrence");
  result.old.routines = rules.length;
  result.old.steps = allSteps.length;
  result.old.occurrences = occurrences.length;
  result.otherTasks = byKind("other").length;

  /** 应做日写在编号里；老编号没有的话退回排到的那天。 */
  const slotOf = (task: OldTask): Day => {
    const inId = /^occ:.+:(\d{4}-\d{2}-\d{2})$/.exec(task.id)?.[1];
    return daySchema.safeParse(inId).success ? (inId as Day) : dayAt(toTime(task.scheduled_at));
  };
  const slotsByRule = new Map<string, Slot[]>();
  for (const occurrence of occurrences) {
    const slot = slotOf(occurrence);
    if (!slot) continue;
    const slots = slotsByRule.get(occurrence.rule_id as string) ?? [];
    slots.push({ slot, isProcessed: Boolean(occurrence.done || occurrence.skipped) });
    slotsByRule.set(occurrence.rule_id as string, slots);
  }

  const ruleIds = new Set(rules.map((rule) => rule.id));
  for (const step of allSteps.filter((each) => !ruleIds.has(each.parent_id ?? ""))) {
    leaveOut("steps", step.id, "所属的规则没导进来");
  }

  const routineById = new Map<string, Routine>();
  for (const rule of rules) {
    const steps = allSteps.filter((step) => step.parent_id === rule.id);
    const leaveOutSteps = (left: readonly OldTask[], reason: string) => {
      for (const step of left) leaveOut("steps", step.id, reason);
    };
    const startDay = dayAt(toTime(rule.start_at ?? rule.created_at));
    const mapped = startDay ? toRhythm(rule.recurrence, startDay) : null;
    if (!mapped) {
      leaveOut("routines", rule.id, "重复设置看不懂");
      leaveOutSteps(steps, "所属的规则没导进来");
      continue;
    }
    const fitting = steps.filter(({ title }) => title.length >= 1 && title.length <= MAX_TITLE_LENGTH);
    const kept: Step[] = fitting.slice(0, MAX_STEPS).map(({ id, title }) => ({ id, title }));
    const candidate = {
      id: rule.id,
      ...stampsOf(rule),
      title: rule.title,
      rhythm: mapped.rhythm,
      steps: kept,
      anchorDate: mapped.anchorDate,
      stoppedAt: null,
      sortOrder: Math.round(rule.sort_order ?? 0),
    };
    // 节奏先过了校验，才能拿它往后推日子
    const parsed = routineTable.schema.safeParse(candidate);
    const stuckOn = parsed.success ? stuckSince(parsed.data, slotsByRule.get(rule.id) ?? [], asOf) : null;
    const stoppedOn = stuckOn ?? (mapped.stopReasons.length > 0 ? asOf : null);
    const rows = accept("routines", rule.id, routineTable, [
      { ...candidate, stoppedAt: stoppedOn && momentAt(stoppedOn, "00:00", timeZone) },
    ]);
    if (!rows) {
      leaveOutSteps(steps, "所属的规则没导进来");
      continue;
    }
    const routine = rows[0] as Routine;
    result.routines.push(routine);
    routineById.set(routine.id, routine);
    result.imported.steps += kept.length;
    result.extraCounts[`steps.${routine.id}`] = kept.length;
    leaveOutSteps(
      steps.filter((step) => !fitting.includes(step)),
      `步骤名是空的或超过 ${MAX_TITLE_LENGTH} 字`,
    );
    leaveOutSteps(fitting.slice(MAX_STEPS), `一条例行最多 ${MAX_STEPS} 个步骤`);
    if (stuckOn) remark("卡死的规则（最近一次搁了 8 周以上没处理），导为「已停用」", routine.id);
    for (const reason of mapped.stopReasons) remark(`导为「已停用」：${reason}`, routine.id);
    if (mapped.difference) remark(mapped.difference, routine.id);
  }
  result.extraCounts["routines.stopped"] = result.routines.filter(({ stoppedAt }) => stoppedAt).length;

  /* —— 每一次，连同里面勾过的步骤 —— */
  const ofRules = occurrences.filter((task) => taskById.get(task.rule_id as string)?.kind === "rule");
  const countState = (done: boolean, skipped: boolean) =>
    ofRules.filter((task) => Boolean(task.done) === done && Boolean(task.skipped) === skipped).length;
  Object.assign(result.extraCounts, {
    "occurrences.ofRules": ofRules.length,
    "occurrences.done": countState(true, false),
    "occurrences.skipped": countState(false, true),
    "occurrences.both": countState(true, true),
    "occurrences.pending": countState(false, false),
  });

  const takenIds = new Set<string>();
  const addCheck = (group: Group, oldId: string, check: Omit<RoutineCheck, "id"> & { id: string }) => {
    if (takenIds.has(check.id)) {
      leaveOut(group, oldId, "同一个应做日已经有一条");
      return;
    }
    const rows = accept(group, oldId, routineCheckTable, [check]);
    if (!rows) return;
    takenIds.add(check.id);
    result.checks.push(...rows);
  };
  // 撞在同一个应做日上时，做完的、改得晚的先占位
  const inKeepOrder = (tasks: readonly OldTask[]) =>
    [...tasks].sort(
      (a, b) => b.done - a.done || compareText(b.updated_at, a.updated_at) || compareText(a.id, b.id),
    );

  for (const task of inKeepOrder(occurrences)) {
    const rule = taskById.get(task.rule_id as string);
    const slot = slotOf(task);
    if (!rule) leaveOut("occurrences", task.id, "所属的规则已经不在了");
    else if (rule.kind !== "rule") leaveOut("occurrences", task.id, "所属的规则后来改成了普通任务");
    else if (!routineById.has(rule.id)) leaveOut("occurrences", task.id, "所属的规则没导进来");
    else if (!task.done && !task.skipped) leaveOut("occurrences", task.id, "还没处理过");
    else if (!slot) leaveOut("occurrences", task.id, "看不出是哪天该做的");
    else {
      // 既标完成又标跳过的算完成
      const at = task.done ? completedAt(task) : toTime(task.updated_at);
      addCheck("occurrences", task.id, {
        id: checkId(rule.id, slot),
        ...stampsOf(task),
        routineId: rule.id,
        slot,
        stepId: null,
        state: task.done ? "done" : "skipped",
        doneOn: dayAt(at),
        checkedAt: at,
      });
    }
  }

  const ticks = byKind("stepTick");
  result.old.stepTicks = ticks.length;
  for (const tick of inKeepOrder(ticks)) {
    const parent = taskById.get(tick.parent_id ?? "");
    const prefix = `${tick.parent_id}:child:`;
    if (parent?.kind !== "occurrence") leaveOut("stepTicks", tick.id, "所属的那一次不在了");
    else if (!routineById.has(parent.rule_id as string)) leaveOut("stepTicks", tick.id, "所属的例行没导进来");
    else if (!tick.id.startsWith(prefix)) leaveOut("stepTicks", tick.id, "不是例行自带的步骤");
    else if (!tick.done) leaveOut("stepTicks", tick.id, "没勾，本来就没有勾选记录");
    else {
      const routine = routineById.get(parent.rule_id as string) as Routine;
      const stepId = tick.id.slice(prefix.length);
      const slot = slotOf(parent);
      const at = completedAt(tick);
      if (!routine.steps.some(({ id }) => id === stepId)) {
        remark("勾过的步骤现在已经不在例行里了，勾选记录照样留着", tick.id);
      }
      addCheck("stepTicks", tick.id, {
        id: checkId(routine.id, slot, stepId),
        ...stampsOf(tick),
        routineId: routine.id,
        slot,
        stepId,
        state: "done",
        doneOn: dayAt(at),
        checkedAt: at,
      });
    }
  }

  // 新版里步骤全勾就等于做完：旧版里整条没勾的，导进来会显示成做完
  for (const task of ofRules) {
    const routine = routineById.get(task.rule_id as string);
    const slot = slotOf(task);
    if (!routine || task.done || task.skipped || routine.steps.length === 0) continue;
    if (routine.steps.every((step) => takenIds.has(checkId(routine.id, slot, step.id)))) {
      remark("步骤全勾了但整条没勾，新版按做完算", task.id);
    }
  }

  /* —— 做完的事 —— */
  const doneTasks = byKind("doneItem");
  result.old.done_items = doneTasks.length;
  result.extraCounts["done_items.unfinished"] = doneTasks.filter(({ done }) => !done).length;
  for (const task of doneTasks) {
    if (!task.done) {
      leaveOut("done_items", task.id, "还没做完");
      continue;
    }
    const stamps = stampsOf(task);
    const doneAt = completedAt(task);
    const rows = accept("done_items", task.id, doneItemTable, [
      {
        id: doneItemId(DONE_ITEM_SOURCE, task.id),
        ...stamps,
        title: task.title,
        startedAt: stamps.createdAt <= doneAt ? stamps.createdAt : null,
        doneAt,
        source: DONE_ITEM_SOURCE,
        // 提取时的编号是 ext-日期-会话前 8 位-散列
        sourceRef: /^ext-\d{8}-([^-]+)-/.exec(task.id)?.[1] ?? null,
      },
    ]);
    if (rows) result.doneItems.push(...rows);
  }

  return result;
}

function toHexColor(color: string | null): string {
  const text = color ?? "";
  if (/^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/.test(text)) return text.slice(0, 7);
  if (/^#[0-9a-fA-F]{3}$/.test(text)) return text.replace(/[0-9a-fA-F]/g, "$&$&");
  return "#808080";
}
