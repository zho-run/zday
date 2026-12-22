import { type Day, dayBounds } from "#core/day.ts";
import type { Countable } from "#core/feature-define.ts";
import type { FeatureServerContext } from "#foundation/server/feature-server.ts";

/** 有没有办法知道它用了几次。数不了的不能当成 0 次。 */
export const isCountable = ({ countUses, actions }: Countable): boolean =>
  countUses !== undefined || actions !== undefined;

/** 从 from 到 to（含两头）用了几次：数据里数得出的，加上另外记下的动作。 */
export async function countUsesIn(
  context: FeatureServerContext,
  { id, countUses, actions }: Countable,
  from: Day,
  to: Day,
): Promise<number> {
  const timeZone = context.timeZone();
  const period = { start: dayBounds(from, timeZone).start, end: dayBounds(to, timeZone).end };
  const fromData = (await countUses?.(context, period)) ?? 0;
  const fromActions = actions ? context.countActions(id, actions, from, to) : 0;
  return fromData + fromActions;
}
