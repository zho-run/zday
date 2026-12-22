import { type Day, weekdayOf } from "#core/day.ts";
import { weekdayName } from "../define.ts";

export const nameDay = (day: Day): string => `${Number(day.slice(5, 7))}月${Number(day.slice(8))}日`;

export const nameDayWithWeekday = (day: Day): string => `${nameDay(day)} ${weekdayName(weekdayOf(day))}`;
