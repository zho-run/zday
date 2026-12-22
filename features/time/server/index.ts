import type { FeatureServer } from "#foundation/server/feature-server.ts";
import { sharedPart, type TimeEntry, yieldTo } from "../define.ts";

export const timeServer: FeatureServer = {
  id: "time",
  // 不设外键：同步是逐行到的，记录可能比它的分类、分类可能比它的分组先到
  migrations: [
    `CREATE TABLE categories (
      id TEXT PRIMARY KEY,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      name TEXT NOT NULL,
      parent_id TEXT,
      color TEXT NOT NULL,
      sort_order INTEGER NOT NULL,
      archived_at TEXT,
      pinned_order INTEGER
    );
    CREATE TABLE time_entries (
      id TEXT PRIMARY KEY,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      category_id TEXT NOT NULL,
      start_at TEXT NOT NULL,
      end_at TEXT NOT NULL,
      note TEXT,
      via TEXT NOT NULL
    );
    CREATE INDEX time_entries_by_start ON time_entries (start_at);
    CREATE INDEX time_entries_by_end ON time_entries (end_at);`,
  ],
  mergeSameEdit: {
    time_entries: (current, incoming) => sharedPart(current as TimeEntry, incoming as TimeEntry),
  },
  tidy: {
    time_entries: (context, row) => {
      const incoming = row as TimeEntry;
      const { id, startAt, endAt } = incoming;
      const overlapping = context.find(
        "start_at < ? AND end_at > ? AND id <> ?",
        endAt,
        startAt,
        id,
      ) as TimeEntry[];
      const { puts, removes } = yieldTo(incoming, overlapping);
      removes.forEach(context.remove);
      puts.forEach(context.put);
    },
  },
};
