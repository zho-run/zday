import type { Day } from "#core/day.ts";
import { useRows } from "#foundation/client/rows.ts";
import {
  buttonCountPeriod,
  categoryTable,
  latestEnding,
  orderForButtons,
  timeEntryTable,
} from "../define.ts";
import { RECENT_COUNT } from "./change-entries.ts";

export const BUTTON_COUNT = 8;

/** 打点要的几样：分类按按钮次序排好、上一条记到哪。打点块和热键小条看的是同一份。读出来前是 null。 */
export function usePunchChoices(today: Day, timeZone: string) {
  const period = buttonCountPeriod(today, timeZone);
  const categories = useRows(categoryTable);
  const recent = useRows(timeEntryTable, { limit: RECENT_COUNT });
  const counted = useRows(timeEntryTable, { from: period.start, to: period.end });
  if (!categories || !recent || !counted) return null;
  const ordered = orderForButtons(categories, counted, period);
  return { categories, ordered, recent, latest: latestEnding(recent) };
}
