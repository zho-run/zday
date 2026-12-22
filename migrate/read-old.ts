// 旧库一律只读：先做完整性检查，再在一个读事务里把要导的几张表整份读出来。
import SqliteDatabase from "better-sqlite3";

interface OldRow {
  id: string;
  created_at: string;
  updated_at: string;
}

export interface OldCategory extends OldRow {
  name: string;
  parent_id: string | null;
  color: string | null;
  sort_order: number | null;
  is_archived: number | null;
}

export interface OldEntry extends OldRow {
  category_id: string;
  start_time: string;
  end_time: string;
  note: string | null;
}

export interface OldNote extends OldRow {
  text: string;
  occurred_at: string | null;
  source?: string | null;
  source_label?: string | null;
}

/** 旧版的任务表什么都装，这里按每一行实际是什么分开。 */
export type TaskKind = "doneItem" | "occurrence" | "stepTick" | "rule" | "step" | "other";

export interface OldTask extends OldRow {
  kind: TaskKind;
  title: string;
  done: number;
  skipped: number | null;
  recurrence: string | null;
  start_at: string | null;
  scheduled_at: string | null;
  completed_at: string | null;
  parent_id: string | null;
  rule_id: string | null;
  sort_order: number | null;
}

export interface OldData {
  categories: OldCategory[];
  entries: OldEntry[];
  notes: OldNote[];
  tasks: OldTask[];
  /** 整张都不导的表和它们的行数。 */
  otherTables: [name: string, rows: number][];
}

const IMPORTED_TABLES = ["categories", "time_entries", "quick_notes", "tasks"];

// 顺序有讲究：一行只归第一个对得上的类
const SELECT_TASKS = `
  SELECT *, CASE
    WHEN substr(id, 1, 4) = 'ext-' THEN 'doneItem'
    WHEN rule_id IS NOT NULL THEN 'occurrence'
    WHEN instr(id, ':child:') > 0 OR parent_id IN (SELECT id FROM tasks WHERE rule_id IS NOT NULL)
      THEN 'stepTick'
    WHEN recurrence IS NOT NULL THEN 'rule'
    WHEN parent_id IN (
      SELECT id FROM tasks
      WHERE recurrence IS NOT NULL AND rule_id IS NULL AND substr(id, 1, 4) <> 'ext-'
    ) THEN 'step'
    ELSE 'other'
  END AS kind
  FROM tasks ORDER BY sort_order, created_at, id`;

export function readOld(path: string): OldData {
  const db = new SqliteDatabase(path, { readonly: true, fileMustExist: true });
  try {
    if (db.pragma("integrity_check", { simple: true }) !== "ok") {
      throw new Error("旧库没通过完整性检查，换一份副本再来");
    }
    const names = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
      .pluck()
      .all() as string[];
    const missing = IMPORTED_TABLES.filter((table) => !names.includes(table));
    if (missing.length > 0) throw new Error(`这不像旧版的库，缺表：${missing.join("、")}`);

    const selectAll = <Row>(sql: string) => db.prepare(sql).all() as Row[];
    return db.transaction(() => ({
      categories: selectAll<OldCategory>("SELECT * FROM categories ORDER BY created_at, id"),
      entries: selectAll<OldEntry>("SELECT * FROM time_entries ORDER BY start_time, id"),
      notes: selectAll<OldNote>("SELECT * FROM quick_notes ORDER BY created_at, id"),
      tasks: selectAll<OldTask>(SELECT_TASKS),
      otherTables: names
        .filter((name) => !IMPORTED_TABLES.includes(name))
        .sort()
        .map((name): [string, number] => [
          name,
          db.prepare(`SELECT COUNT(*) FROM "${name}"`).pluck().get() as number,
        ]),
    }))();
  } finally {
    db.close();
  }
}
