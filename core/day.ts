import { z } from "zod";
import type { EditTime } from "./edit-time.ts";

/** 哪一天：`YYYY-MM-DD`。一天从哪算到哪，只看设置里的时区。定长，直接按字符串比先后。 */
export type Day = string;

export const daySchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "日期必须是 YYYY-MM-DD")
  .refine((day) => isRealDay(day), "没有这一天");

const DAY_MS = 86_400_000;
const atUtcMidnight = (day: Day) => Date.parse(`${day}T00:00:00.000Z`);

/** 2 月 30 日这种会被 Date 往后顺延，顺延过的就不是原来那天了。 */
function isRealDay(day: string): boolean {
  const time = atUtcMidnight(day);
  return !Number.isNaN(time) && new Date(time).toISOString().startsWith(day);
}

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatterOf(timeZone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    formatters.set(timeZone, formatter);
  }
  return formatter;
}

/** 那个时刻，当地的钟和日历上写的是什么。 */
function wallClock(moment: Date, timeZone: string): { day: Day; time: string } {
  const parts = Object.fromEntries(
    formatterOf(timeZone)
      .formatToParts(moment)
      .map(({ type, value }) => [type, value]),
  );
  const year = String(parts.year).padStart(4, "0");
  return {
    day: `${year}-${parts.month}-${parts.day}`,
    time: `${parts.hour}:${parts.minute}:${parts.second}`,
  };
}

export const dayOf = (moment: Date | EditTime, timeZone: string): Day =>
  wallClock(new Date(moment), timeZone).day;

/** 当地的几点几分：`HH:mm`。 */
export const clockOf = (moment: Date | EditTime, timeZone: string): string =>
  wallClock(new Date(moment), timeZone).time.slice(0, 5);

/** 当地某天几点几分是哪个时刻。换夏令时跳过的那段钟点不存在，算到旁边一小时。 */
export function momentAt(day: Day, clock: string, timeZone: string): EditTime {
  const wanted = Date.parse(`${day}T${clock}:00.000Z`);
  let guess = wanted;
  // 先当成 UTC，再按当地差多少去修；跨夏令时要修两次
  for (let round = 0; round < 2; round += 1) {
    const seen = wallClock(new Date(guess), timeZone);
    guess += wanted - Date.parse(`${seen.day}T${seen.time}.000Z`);
  }
  return new Date(guess).toISOString();
}

/** 这一天从哪个时刻起、到哪个时刻止（不含）。 */
export const dayBounds = (day: Day, timeZone: string): { start: EditTime; end: EditTime } => ({
  start: momentAt(day, "00:00", timeZone),
  end: momentAt(addDays(day, 1), "00:00", timeZone),
});

export const addDays = (day: Day, count: number): Day =>
  new Date(atUtcMidnight(day) + count * DAY_MS).toISOString().slice(0, 10);

/** 从 from 到 to 过了几天；to 更早就是负数。 */
export const daysBetween = (from: Day, to: Day): number => (atUtcMidnight(to) - atUtcMidnight(from)) / DAY_MS;

/** 周几：1 是周一，7 是周日。 */
export const weekdayOf = (day: Day): number => new Date(atUtcMidnight(day)).getUTCDay() || 7;
