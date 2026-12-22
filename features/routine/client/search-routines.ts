import { dayOf, momentAt } from "#core/day.ts";
import { readSettingValue, settingTable, timeZoneSetting } from "#core/settings.ts";
import type { RowReader } from "#core/sync-table.ts";
import type { SearchHit } from "#foundation/client/feature-client.ts";
import { resultsOf, routineCheckTable, routineTable } from "../define.ts";

/** 搜名字和步骤名；点了去最近一次做的那天。几个词要全中。 */
export async function searchRoutines(reader: RowReader, query: string): Promise<SearchHit[]> {
  const words = query.toLowerCase().split(/\s+/);
  const [setting] = await reader.list(settingTable, { from: timeZoneSetting.key, to: timeZoneSetting.key });
  const timeZone = readSettingValue(timeZoneSetting, setting);
  const checks = await reader.list(routineCheckTable);
  const hits = (await reader.list(routineTable)).flatMap((routine) => {
    const names = [routine.title, ...routine.steps.map(({ title }) => title)];
    if (!words.every((word) => names.join("\n").toLowerCase().includes(word))) return [];
    const lastDone = resultsOf(routine, checks)
      .filter(({ state }) => state === "done")
      .map(({ doneOn }) => doneOn)
      .sort()
      .at(-1);
    const matchedSteps = names
      .slice(1)
      .filter((name) => words.some((word) => name.toLowerCase().includes(word)));
    return {
      id: routine.id,
      text: matchedSteps.length > 0 ? `${routine.title}（${matchedSteps.join("、")}）` : routine.title,
      // 补勾的那天和点的时刻不是一天，所以按算哪天做的给时刻
      // 从没做过的，哪一天的页面上都不一定有它
      ...(lastDone === undefined && { to: `/routine/${routine.id}` }),
      at: momentAt(lastDone ?? dayOf(routine.createdAt, timeZone), "12:00", timeZone),
    };
  });
  return hits.sort((a, b) => b.at.localeCompare(a.at));
}
