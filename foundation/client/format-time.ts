import { clockOf, dayOf } from "#core/day.ts";
import type { EditTime } from "#core/edit-time.ts";

/** 给人看的时刻，按设置里的时区：今天只写几点，今年不写年。 */
export function formatMoment(time: EditTime, timeZone: string, now = new Date()): string {
  const day = dayOf(time, timeZone);
  const clock = clockOf(time, timeZone);
  const today = dayOf(now, timeZone);
  if (day === today) return clock;
  return day.slice(0, 4) === today.slice(0, 4) ? `${day.slice(5)} ${clock}` : `${day} ${clock}`;
}
