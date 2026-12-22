import { useEffect, useState } from "react";
import { type Day, dayOf } from "#core/day.ts";
import { timeZoneSetting } from "#core/settings.ts";
import { useSetting } from "./settings.ts";

const TICK_MS = 15_000;

/** 现在几点，自己会往前走。手机睡着时计时器不走，所以回到前台马上对一次。 */
export function useNow(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const tick = () => setNow(new Date());
    const timer = setInterval(tick, TICK_MS);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, []);
  return now;
}

export const useTimeZone = (): string => useSetting(timeZoneSetting);

/** 今天是哪天，过了半夜自己会变。 */
export const useToday = (): Day => dayOf(useNow(), useTimeZone());
