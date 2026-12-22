import { useState } from "react";
import { timeZoneSetting } from "#core/settings.ts";
import { useTimeZone } from "#foundation/client/clock.ts";
import { useLocalDb } from "#foundation/client/rows.ts";
import { saveSetting } from "#foundation/client/settings.ts";
import { Problem } from "./Problem.tsx";

/** 太旧的安卓浏览器内核没有这个函数，不能让整个应用跟着打不开；那时只列现在用的。 */
const ZONES = (Intl.supportedValuesOf as typeof Intl.supportedValuesOf | undefined)?.("timeZone") ?? [];

/** 常用的几个给个中文名、排在前面。 */
const NAMES: Readonly<Record<string, string>> = {
  "Asia/Shanghai": "上海",
  "Asia/Hong_Kong": "香港",
  "Asia/Tokyo": "东京",
  "Asia/Singapore": "新加坡",
  "Europe/London": "伦敦",
  "Europe/Paris": "巴黎",
  "America/New_York": "纽约",
  "America/Los_Angeles": "洛杉矶",
  "Australia/Sydney": "悉尼",
};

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
  const deviceZone = new Intl.DateTimeFormat().resolvedOptions().timeZone;
  // 现在用的总在里面：别的设备选的时区，这台的清单里不一定有
  const common = [...new Set([timeZone, deviceZone, ...Object.keys(NAMES)])].filter(Boolean);
  const others = ZONES.filter((zone) => !common.includes(zone));
  const option = (zone: string) => (
    <option key={zone} value={zone}>
      {NAMES[zone] ?? zone}
      {zone === deviceZone && "（这台设备的）"}
    </option>
  );

  return (
    <section className="ds-card settings-card">
      <h2 className="ds-text-h2">时区</h2>
      <label className="settings-field">
        一天从哪里算到哪里，按这里的时间
        <select className="ds-input" value={timeZone} onChange={(event) => void save(event.target.value)}>
          <optgroup label="常用">{common.map(option)}</optgroup>
          {others.length > 0 && <optgroup label="其他">{others.map(option)}</optgroup>}
        </select>
      </label>
      {hasFailed && <Problem>没改成，再试一次</Problem>}
    </section>
  );
}
