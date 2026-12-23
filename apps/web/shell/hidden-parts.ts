import type { Day } from "#core/day.ts";
import { hiddenPartsSetting, keptPartsSetting } from "#core/settings.ts";
import type { LocalDb } from "#foundation/client/local-db.ts";
import { changeTogether } from "#foundation/client/rows.ts";
import { readSetting, saveSetting } from "#foundation/client/settings.ts";

export type HiddenParts = typeof hiddenPartsSetting.fallback;

/** `<功能>.<部分>`：功能藏了，它的部分也跟着看不见。 */
export const isHidden = (hidden: HiddenParts, id: string): boolean =>
  id in hidden || (id.split(".")[0] as string) in hidden;

export function hidePart(db: LocalDb, id: string, today: Day): Promise<void> {
  // 读和写在一个事务里：连着点两个开关时，后一个不会把前一个盖掉
  return changeTogether(db, async () => {
    const hidden = await readSetting(db, hiddenPartsSetting);
    await saveSetting(db, hiddenPartsSetting, { ...hidden, [id]: { hiddenOn: today, by: "me" } });
  });
}

export function showParts(db: LocalDb, ids: readonly string[], today: Day): Promise<void> {
  return changeTogether(db, async () => {
    const hidden = await readSetting(db, hiddenPartsSetting);
    const stillHidden = Object.entries(hidden).filter(([id]) => !ids.includes(id));
    await saveSetting(db, hiddenPartsSetting, Object.fromEntries(stillHidden));
    // 月报藏的被人要回来了，记下哪天，免得下次出月报又藏掉
    const reclaimed = ids.filter((id) => hidden[id]?.by === "report");
    if (reclaimed.length === 0) return;
    const kept = await readSetting(db, keptPartsSetting);
    await saveSetting(db, keptPartsSetting, {
      ...kept,
      ...Object.fromEntries(reclaimed.map((id) => [id, today])),
    });
  });
}
