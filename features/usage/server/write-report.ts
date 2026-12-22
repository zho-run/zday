import { addDays, type Day, dayBounds, daysBetween } from "#core/day.ts";
import type { Countable } from "#core/feature-define.ts";
import { hiddenPartsSetting } from "#core/settings.ts";
import type { FeatureServerContext } from "#foundation/server/feature-server.ts";
import { countUsesIn, isCountable } from "./count-uses.ts";

/** 藏满这么多天还没人用，建议删掉。取 28：月报每月 1 日判，2 月藏的到 3 月 1 日只隔 28 天。 */
const DROP_AFTER_DAYS = 28;
/** 从不自动藏的东西，看这几天是不是平均每天不到 1 次。 */
const SPARSE_DAYS = 28;

/** 「上个月」那一份月报。month 是 `YYYY-MM`。 */
export async function writeReport(
  context: FeatureServerContext,
  month: string,
  today: Day,
  startedOn: Day,
): Promise<string> {
  const [year, monthNumber] = month.split("-");
  const counted = context.countables.filter(isCountable);
  const head = await describeSteadyOnes(context, counted, month, today, startedOn);
  const lines = await Promise.all(
    counted.map((countable) => describeCount(context, countable, month, today)),
  );
  const timeZone = context.timeZone();
  const about = {
    today,
    timeZone,
    month: {
      start: dayBounds(`${month}-01`, timeZone).start,
      end: dayBounds(lastDayOf(month), timeZone).end,
    },
  };
  const adviceFrom = async (countables: readonly Countable[]) =>
    (
      await Promise.all(countables.map((countable) => countable.adviseInReport?.(context, about) ?? []))
    ).flat();
  const isSteady = ({ hideWhen }: Countable) => hideWhen === "never";
  head.push(...(await adviceFrom(context.countables.filter(isSteady))));
  const advice = await adviceFrom(context.countables.filter((countable) => !isSteady(countable)));
  return [
    `zday ${year} 年 ${Number(monthNumber)} 月使用月报`,
    "",
    ...(head.length > 0 ? [...head, ""] : []),
    ...lines,
    ...(advice.length > 0 ? ["", ...advice] : []),
    "",
    ...(await describeHidden(context, counted, today)),
    `藏满一个月、建议删除的：${(await listDroppable(context, counted, today)).join("、") || "无"}`,
  ].join("\n");
}

export const lastDayBefore = (month: string): Day => addDays(`${month}-01`, -1);
const lastDayOf = (month: string): Day => lastDayBefore(addDays(`${month}-01`, 31).slice(0, 7));

/** 不会自动藏的（记时间）是这个应用的根本，断了要在月报开头说。 */
async function describeSteadyOnes(
  context: FeatureServerContext,
  counted: readonly Countable[],
  month: string,
  today: Day,
  startedOn: Day,
): Promise<string[]> {
  const lines: string[] = [];
  for (const countable of counted.filter(({ hideWhen }) => hideWhen === "never")) {
    const first = `${month}-01` > startedOn ? `${month}-01` : startedOn;
    let blankDays = 0;
    for (let day = first; day <= lastDayOf(month); day = addDays(day, 1)) {
      if ((await countUsesIn(context, countable, day, day)) === 0) blankDays += 1;
    }
    lines.push(
      blankDays === 0
        ? `${countable.name}：这个月天天都记了`
        : `${countable.name}：这个月有 ${blankDays} 天一次都没记`,
    );
    const from = addDays(today, -SPARSE_DAYS);
    if (startedOn >= from) continue;
    const count = await countUsesIn(context, countable, from, addDays(today, -1));
    if (count < SPARSE_DAYS) {
      lines.push(`${countable.name}最近 4 周平均每天不到 1 次（一共 ${count} 次）。`);
    }
  }
  return lines;
}

async function describeCount(
  context: FeatureServerContext,
  countable: Countable,
  month: string,
  today: Day,
): Promise<string> {
  const previous = lastDayBefore(month).slice(0, 7);
  const count = await countUsesIn(context, countable, `${month}-01`, lastDayOf(month));
  const before = await countUsesIn(context, countable, `${previous}-01`, lastDayOf(previous));
  const line = `${countable.name}：${count} 次（上月 ${before} 次）`;
  const { hideWhen, id } = countable;
  if (hideWhen === "never" || context.readSetting(hiddenPartsSetting)[id]) return line;
  const recent = await countUsesIn(
    context,
    countable,
    addDays(today, -7 * hideWhen.weeks),
    addDays(today, -1),
  );
  // 比线高出不到半条线才提醒
  const spare = recent - hideWhen.fewerThan;
  if (spare < 0 || spare >= hideWhen.fewerThan / 2) return line;
  return `${line}· 再少 ${spare + 1} 次就会藏起来`;
}

/** 从设置里倒推「这次」藏了什么，而不是记在内存里：没递到、下次重写时内容照旧。 */
async function describeHidden(
  context: FeatureServerContext,
  counted: readonly Countable[],
  today: Day,
): Promise<string[]> {
  const hidden = context.readSetting(hiddenPartsSetting);
  const lines: string[] = [];
  for (const countable of counted) {
    const entry = hidden[countable.id];
    const { hideWhen } = countable;
    if (entry?.by !== "report" || entry.hiddenOn.slice(0, 7) !== today.slice(0, 7)) continue;
    if (hideWhen === "never") continue;
    const count = await countUsesIn(
      context,
      countable,
      addDays(entry.hiddenOn, -7 * hideWhen.weeks),
      addDays(entry.hiddenOn, -1),
    );
    const used = count === 0 ? "没用过" : `只用了 ${count} 次`;
    lines.push(`${countable.name}（${hideWhen.weeks} 周${used}）`);
  }
  if (lines.length === 0) return ["这次藏起来的：无"];
  return ["这次藏起来的：", ...lines, "想留着就去「设置」里放回来。"];
}

async function listDroppable(
  context: FeatureServerContext,
  counted: readonly Countable[],
  today: Day,
): Promise<string[]> {
  const hidden = context.readSetting(hiddenPartsSetting);
  const names: string[] = [];
  for (const countable of counted) {
    const entry = hidden[countable.id];
    if (!entry || daysBetween(entry.hiddenOn, today) < DROP_AFTER_DAYS) continue;
    const since = await countUsesIn(context, countable, addDays(entry.hiddenOn, 1), addDays(today, -1));
    if (since === 0) names.push(countable.name);
  }
  return names;
}
