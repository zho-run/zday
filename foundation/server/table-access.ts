import type { SyncRow, SyncTable } from "#core/sync-table.ts";
import type { Database } from "./database.ts";

/** 一张同步表的读写：代码里的字段名和库里的列名，只在这里互相换。 */
export interface TableAccess {
  table: SyncTable;
  read(id: string): SyncRow | null;
  write(row: SyncRow): void;
  remove(id: string): void;
  /** 按条件找，条件里写库里的列名，值一律走占位符。 */
  find(condition: string, ...values: readonly (string | number)[]): SyncRow[];
}

const quote = (name: string) => `"${name.replaceAll('"', '""')}"`;

export function openTableAccess(db: Database, table: SyncTable): TableAccess {
  const mappings = [
    { field: "id", column: "id", json: false },
    { field: "createdAt", column: "created_at", json: false },
    { field: "updatedAt", column: "updated_at", json: false },
    ...Object.entries(table.columns).map(([field, { column, json }]) => ({
      field,
      column,
      json: json === true,
    })),
  ];
  const columnList = mappings.map(({ column }) => quote(column)).join(", ");
  const select = db.prepare(`SELECT ${columnList} FROM ${quote(table.name)} WHERE id = ?`);
  const upsert = db.prepare(
    `INSERT INTO ${quote(table.name)} (${columnList}) VALUES (${mappings.map(() => "?").join(", ")})
     ON CONFLICT (id) DO UPDATE SET ${mappings
       .slice(1)
       .map(({ column }) => `${quote(column)} = excluded.${quote(column)}`)
       .join(", ")}`,
  );
  const remove = db.prepare(`DELETE FROM ${quote(table.name)} WHERE id = ?`);

  const toRow = (record: unknown): SyncRow => {
    const source = record as Record<string, unknown>;
    return Object.fromEntries(
      mappings.map(({ field, column, json }) => {
        const value = source[column];
        return [field, json && typeof value === "string" ? JSON.parse(value) : value];
      }),
    ) as unknown as SyncRow;
  };

  return {
    table,
    find: (condition, ...values) =>
      db
        .prepare(`SELECT ${columnList} FROM ${quote(table.name)} WHERE ${condition}`)
        .all(...values)
        .map(toRow),
    read: (id) => {
      const record = select.get(id);
      return record === undefined ? null : toRow(record);
    },
    write: (row) => {
      const source = row as unknown as Record<string, unknown>;
      upsert.run(
        mappings.map(({ field, json }) => {
          const value = source[field] ?? null;
          return json && value !== null ? JSON.stringify(value) : value;
        }),
      );
    },
    remove: (id) => {
      remove.run(id);
    },
  };
}
