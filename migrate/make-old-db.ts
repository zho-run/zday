// 测试用：按旧版的表结构造一个库。内容全是编的。
import SqliteDatabase from "better-sqlite3";

const OLD_SCHEMA = `
  CREATE TABLE categories (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, parent_id TEXT, color TEXT NOT NULL DEFAULT '#808080', icon TEXT,
    sort_order INTEGER NOT NULL DEFAULT 0, is_archived INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE time_entries (
    id TEXT PRIMARY KEY, category_id TEXT NOT NULL, start_time TEXT NOT NULL, end_time TEXT NOT NULL, note TEXT,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE quick_notes (
    id TEXT PRIMARY KEY, text TEXT NOT NULL, occurred_at TEXT NOT NULL, created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL, source TEXT, source_label TEXT, pinned INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE tasks (
    id TEXT PRIMARY KEY, title TEXT NOT NULL, done INTEGER NOT NULL DEFAULT 0, recurrence TEXT, last_done_at TEXT,
    start_at TEXT, sort_order INTEGER NOT NULL DEFAULT 0, scheduled_at TEXT, parent_id TEXT,
    completed_count INTEGER NOT NULL DEFAULT 0, weight INTEGER NOT NULL DEFAULT 0, rule_id TEXT,
    skipped INTEGER NOT NULL DEFAULT 0, completed_at TEXT, tags TEXT NOT NULL DEFAULT '[]', session_id TEXT,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
`;

export const STAMP = "2026-12-01T02:00:00.000Z";

type Row = Record<string, string | number | null> & { id: string };

export interface OldContent {
  categories?: Row[];
  time_entries?: Row[];
  quick_notes?: Row[];
  tasks?: Row[];
}

/** 只写关心的列，其余用默认值。 */
const DEFAULTS: Record<keyof OldContent, Record<string, string | number | null>> = {
  categories: { name: "分类甲", color: "#336699", parent_id: null },
  time_entries: { category_id: "cat", note: null },
  quick_notes: { text: "一段话", occurred_at: STAMP },
  tasks: { title: "标题" },
};

export function makeOldDb(path: string, content: OldContent): void {
  const db = new SqliteDatabase(path);
  try {
    db.exec(OLD_SCHEMA);
    for (const [table, rows] of Object.entries(content) as [keyof OldContent, Row[]][]) {
      for (const row of rows) {
        const full = { created_at: STAMP, updated_at: STAMP, ...DEFAULTS[table], ...row };
        const columns = Object.keys(full);
        db.prepare(
          `INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
        ).run(Object.values(full));
      }
    }
  } finally {
    db.close();
  }
}

/** 一条规则；`startDay` 是旧版从哪天起算（上海时间那天 0 点）。 */
export const oldRule = (id: string, startDay: string, recurrence: object, fields: Partial<Row> = {}): Row =>
  ({
    id,
    recurrence: JSON.stringify({ interval: 1, basis: "due", ...recurrence }),
    start_at: midnight(startDay),
    ...fields,
  }) as Row;

/** 规则生成的某一次。 */
export const oldOccurrence = (ruleId: string, slot: string, fields: Partial<Row> = {}): Row =>
  ({ id: `occ:${ruleId}:${slot}`, rule_id: ruleId, scheduled_at: midnight(slot), ...fields }) as Row;

/** 上海时间那天 0 点。 */
export const midnight = (day: string): string => new Date(`${day}T00:00:00.000+08:00`).toISOString();
