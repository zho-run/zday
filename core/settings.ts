import { z } from "zod";
import { daySchema } from "./day.ts";
import { type SyncRow, type SyncTable, syncRowShape } from "./sync-table.ts";
import { DEFAULT_TIME_ZONE, isTimeZone } from "./time-zone.ts";

/** 需要各设备一致的设置，一项一行，`id` 就是设置的名字。属于地基，不属于任何功能。 */
export interface Setting extends SyncRow {
  value: unknown;
}

export const settingTable: SyncTable<Setting> = {
  name: "settings",
  schema: z.looseObject({ ...syncRowShape, value: z.unknown() }) as unknown as z.ZodType<Setting>,
  columns: { value: { column: "value", json: true } },
  serverOnly: [],
  sortKey: ({ id }) => id,
};

/** 一项设置的声明。功能自己的设置，名字写成 `<功能编号>.<名字>`。 */
export interface SettingDefine<Value> {
  key: string;
  schema: z.ZodType<Value>;
  /** 没设过，或存的看不懂时用它。 */
  fallback: Value;
}

export function readSettingValue<Value>(define: SettingDefine<Value>, row: Setting | undefined): Value {
  const parsed = define.schema.safeParse(row?.value);
  return parsed.success ? parsed.data : define.fallback;
}

export const timeZoneSetting: SettingDefine<string> = {
  key: "timeZone",
  schema: z.string().refine(isTimeZone),
  fallback: DEFAULT_TIME_ZONE,
};

/** 藏起来的功能或其中一部分：编号 → 哪天藏的、谁藏的。数据和同步照旧，只是不显示入口。 */
export const hiddenPartsSetting: SettingDefine<Record<string, { hiddenOn: string; by: "me" | "report" }>> = {
  key: "hiddenParts",
  schema: z.record(z.string(), z.object({ hiddenOn: daySchema, by: z.enum(["me", "report"]) })),
  fallback: {},
};

/** 用户自己放回来的：编号 → 哪天放回来的。30 天内月报不再自动藏它。 */
export const keptPartsSetting: SettingDefine<Record<string, string>> = {
  key: "keptParts",
  schema: z.record(z.string(), daySchema),
  fallback: {},
};
