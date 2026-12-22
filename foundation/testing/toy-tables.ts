import { z } from "zod";
import { type SyncRow, type SyncTable, syncRowShape } from "#core/sync-table.ts";
import type { FeatureServer } from "#foundation/server/feature-server.ts";

/** 只给测试用的小石子：note 可空，badge 只由服务器写。 */
export interface Pebble extends SyncRow {
  text: string;
  note: string | null;
  badge: string | null;
}

export const pebbleTable: SyncTable<Pebble> = {
  name: "pebbles",
  schema: z.looseObject({
    ...syncRowShape,
    text: z.string().min(1).max(200),
    note: z.string().nullable().default(null),
    badge: z.string().nullable().default(null),
  }),
  columns: { text: { column: "text" }, note: { column: "note" }, badge: { column: "badge_text" } },
  serverOnly: ["badge"],
  sortKey: (row) => row.createdAt,
};

export const pebbleServer: FeatureServer = {
  id: "pebble",
  migrations: [
    `CREATE TABLE pebbles (
      id TEXT PRIMARY KEY, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      text TEXT NOT NULL, note TEXT CHECK (note <> '撞约束'), badge_text TEXT
    )`,
  ],
};
