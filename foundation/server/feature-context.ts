import type { Countable } from "#core/feature-define.ts";
import { readSettingValue, settingTable, timeZoneSetting } from "#core/settings.ts";
import type { Database } from "./database.ts";
import type { FeatureServerContext } from "./feature-server.ts";
import type { RowStore } from "./row-store.ts";

export function createFeatureContext(options: {
  db: Database;
  store: RowStore;
  countables: readonly Countable[];
  now?: () => Date;
}): FeatureServerContext {
  const { db, store, countables, now = () => new Date() } = options;
  const sumActions = db
    .prepare(
      `SELECT COALESCE(SUM(count), 0) FROM usage_days
       WHERE part = ? AND day BETWEEN ? AND ? AND action IN (SELECT value FROM json_each(?))`,
    )
    .pluck();
  const readSetting: FeatureServerContext["readSetting"] = (define) =>
    readSettingValue(define, store.list(settingTable, { from: define.key, to: define.key })[0]);
  return {
    now,
    countables,
    readSetting,
    timeZone: () => readSetting(timeZoneSetting),
    list: async (table, range) => store.list(table, range),
    addOnce: (table, fields) => {
      if (store.stateOf(table.name, fields.id) !== "never") return false;
      store.save(table, fields, now());
      return true;
    },
    writeServerFields: (table, id, fields) => store.writeServerFields(table.name, id, fields),
    writeSetting: (define, value) => {
      store.save(settingTable, { id: define.key, value: define.schema.parse(value) }, now());
    },
    countActions: (partId, actions, from, to) =>
      sumActions.get(partId, from, to, JSON.stringify(actions)) as number,
  };
}
