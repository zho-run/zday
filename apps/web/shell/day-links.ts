import type { Day } from "#core/day.ts";

/** 「12月22日」；不是今年的带上年份。 */
export function dayLabel(day: Day, today: Day): string {
  const [year, month, date] = day.split("-");
  const yearText = year === today.slice(0, 4) ? "" : `${year}年`;
  return `${yearText}${Number(month)}月${Number(date)}日`;
}

/** 今天只有「/」一个地址，停在上面过了半夜会跟着走。 */
export const dayPath = (day: Day, today: Day): string => (day === today ? "/" : `/day/${day}`);
