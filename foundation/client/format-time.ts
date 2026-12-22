import type { EditTime } from "#core/edit-time.ts";

const pad = (value: number) => String(value).padStart(2, "0");

/** 给人看的时刻，按这台设备的时区：今天只写几点，今年不写年。 */
export function formatMoment(time: EditTime, now = new Date()): string {
  const at = new Date(time);
  const clock = `${pad(at.getHours())}:${pad(at.getMinutes())}`;
  if (at.toDateString() === now.toDateString()) return clock;
  const day = `${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
  return at.getFullYear() === now.getFullYear() ? `${day} ${clock}` : `${at.getFullYear()}-${day} ${clock}`;
}
