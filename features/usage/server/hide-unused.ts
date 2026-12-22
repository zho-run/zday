import { addDays, type Day, daysBetween } from "#core/day.ts";
import { hiddenPartsSetting, keptPartsSetting } from "#core/settings.ts";
import type { FeatureServerContext } from "#foundation/server/feature-server.ts";
import { countUsesIn, isCountable } from "./count-uses.ts";

const KEPT_DAYS = 30;

/** 到昨天为止的 N 周里用得不够的，藏起来。窗口没走满（startedOn 不早于起点）的不判。 */
export async function hideUnused(context: FeatureServerContext, today: Day, startedOn: Day): Promise<void> {
  const hidden = context.readSetting(hiddenPartsSetting);
  const kept = context.readSetting(keptPartsSetting);
  const added: typeof hidden = {};
  for (const countable of context.countables) {
    const { id, hideWhen } = countable;
    if (hideWhen === "never" || !isCountable(countable) || hidden[id]) continue;
    const keptOn = kept[id];
    if (keptOn && daysBetween(keptOn, today) <= KEPT_DAYS) continue;
    const from = addDays(today, -7 * hideWhen.weeks);
    if (startedOn >= from) continue;
    const count = await countUsesIn(context, countable, from, addDays(today, -1));
    if (count < hideWhen.fewerThan) added[id] = { hiddenOn: today, by: "report" };
  }
  if (Object.keys(added).length === 0) return;
  // 整项是一个值，读出来合并：用户手动藏的不能被盖掉
  context.writeSetting(hiddenPartsSetting, { ...context.readSetting(hiddenPartsSetting), ...added });
}
