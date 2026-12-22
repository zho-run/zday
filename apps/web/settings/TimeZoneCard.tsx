import { useState } from "react";
import { timeZoneSetting } from "#core/settings.ts";
import { useTimeZone } from "#foundation/client/clock.ts";
import { useLocalDb } from "#foundation/client/rows.ts";
import { saveSetting } from "#foundation/client/settings.ts";
import { Problem } from "./Problem.tsx";

/** 太旧的安卓浏览器内核没有这个函数，不能让整个应用跟着打不开；那时只列现在用的。 */
const ZONES = (Intl.supportedValuesOf as typeof Intl.supportedValuesOf | undefined)?.("timeZone") ?? [];

export function TimeZoneCard() {
  const db = useLocalDb();
  const timeZone = useTimeZone();
  const [hasFailed, setHasFailed] = useState(false);
  const save = async (picked: string) => {
    setHasFailed(false);
    try {
      await saveSetting(db, timeZoneSetting, picked);
    } catch (error) {
      console.error("时区没改成：", error);
      setHasFailed(true);
    }
  };
  // 别的设备选的时区，这台的清单里不一定有
  const zones = ZONES.includes(timeZone) ? ZONES : [timeZone, ...ZONES];

  return (
    <section className="ds-card settings-card">
      <h2 className="ds-text-h2">时区</h2>
      <label className="settings-field">
        一天从哪里算到哪里，按这里的时间
        <select className="ds-input" value={timeZone} onChange={(event) => void save(event.target.value)}>
          {zones.map((zone) => (
            <option key={zone} value={zone}>
              {zone}
            </option>
          ))}
        </select>
      </label>
      {hasFailed && <Problem>没改成，再试一次</Problem>}
    </section>
  );
}
