import { useLiveQuery } from "dexie-react-hooks";
import { readSettingValue, type Setting, type SettingDefine, settingTable } from "#core/settings.ts";
import type { LocalDb } from "./local-db.ts";
import { saveRow, useLocalDb } from "./rows.ts";

export async function readSetting<Value>(db: LocalDb, define: SettingDefine<Value>): Promise<Value> {
  const stored = await db.rows.get([settingTable.name, define.key]);
  return readSettingValue(define, stored?.row as Setting | undefined);
}

export async function saveSetting<Value>(
  db: LocalDb,
  define: SettingDefine<Value>,
  value: Value,
): Promise<void> {
  await saveRow(db, settingTable, { id: define.key, value: define.schema.parse(value) });
}

/** 跟着变的一项设置；还没读出来时先给 fallback。 */
export function useSetting<Value>(define: SettingDefine<Value>): Value {
  const db = useLocalDb();
  return useLiveQuery(() => readSetting(db, define), [db, define]) ?? define.fallback;
}
