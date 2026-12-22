import { z } from "zod";

/** 编辑的时刻，UTC 到毫秒：`YYYY-MM-DDTHH:mm:ss.sssZ`。格式定长，所以直接按字符串比先后。 */
export type EditTime = string;

export const editTimeSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/, "时刻必须是 UTC，精确到毫秒")
  .refine(isRealMoment, "没有这个时刻");

/** 2 月 30 日这种会被 Date 往后顺延，读出来跟写的不一样，就是没有这个时刻。 */
function isRealMoment(time: string): boolean {
  const at = Date.parse(time);
  return !Number.isNaN(at) && new Date(at).toISOString() === time;
}

export const EARLIEST: EditTime = "0000-01-01T00:00:00.000Z";

/** 几个时刻里最晚的；一个都没有就是最早。 */
export const latestTime = (...times: readonly EditTime[]): EditTime =>
  [EARLIEST, ...times].sort().at(-1) as EditTime;

/** 这次编辑记成什么时刻。设备的钟慢了也要比看到的那一版晚，否则改了等于没改。 */
export function nextEditTime(now: Date, seen: EditTime | null): EditTime {
  const nowTime = now.toISOString();
  if (seen === null || nowTime > seen) return nowTime;
  return new Date(Date.parse(seen) + 1).toISOString();
}

/** 钟快的设备不能靠未来时刻一直赢：晚于服务器此刻的，按服务器此刻算。 */
export function clampEditTime(edited: EditTime, serverNow: EditTime): EditTime {
  return edited > serverNow ? serverNow : edited;
}

/** 严格更晚才算。同一时刻视为重发，不再算一次。 */
export function isLaterEdit(incoming: EditTime, existing: EditTime | null): boolean {
  return existing === null || incoming > existing;
}
