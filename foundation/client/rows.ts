import { Dexie } from "dexie";
import { useLiveQuery } from "dexie-react-hooks";
import { createContext, useContext } from "react";
import { type EditTime, nextEditTime } from "#core/edit-time.ts";
import type { SyncRow, SyncTable } from "#core/sync-table.ts";
import type { LocalDb } from "./local-db.ts";
import { newId } from "./new-id.ts";

/** 存一行：给了 id 就改那一行（只动带来的字段），没给就新建。存下就算数，之后自己会传上去。 */
export function saveRow<Row extends SyncRow>(
  db: LocalDb,
  table: SyncTable<Row>,
  fields: Partial<Row>,
  now = new Date(),
): Promise<Row> {
  return db.transaction("rw", db.rows, db.outbox, db.state, async () => {
    const id = fields.id ?? newId();
    const before = (await db.rows.get([table.name, id]))?.row;
    const editedAt = nextEditTime(now, await latestSeenTime(db, table.name, id));
    const row = table.schema.parse({
      ...before,
      ...fields,
      id,
      createdAt: before?.createdAt ?? fields.createdAt ?? editedAt,
      updatedAt: editedAt,
    });
    await db.rows.put(db.toStored(table.name, id, row));
    await db.outbox.put({ table: table.name, id, action: "upsert", editedAt });
    return row;
  });
}

export function removeRow(db: LocalDb, table: SyncTable, id: string, now = new Date()): Promise<void> {
  return db.transaction("rw", db.rows, db.outbox, db.state, async () => {
    if (!(await db.rows.get([table.name, id]))) return;
    const editedAt = nextEditTime(now, await latestSeenTime(db, table.name, id));
    await db.rows.delete([table.name, id]);
    await db.outbox.put({ table: table.name, id, action: "delete", editedAt });
  });
}

/** 这台设备知道的最晚时刻：这一行的、还没传的、服务器的钟。新的编辑一定比它们晚。 */
async function latestSeenTime(db: LocalDb, table: string, id: string): Promise<EditTime | null> {
  const row = (await db.rows.get([table, id]))?.row;
  const waiting = await db.outbox.get([table, id]);
  const seen = [row?.updatedAt, waiting?.editedAt, await db.readState("serverTime")];
  return seen
    .filter((time): time is EditTime => typeof time === "string")
    .reduce<EditTime | null>((a, b) => (a && a > b ? a : b), null);
}

export interface RowRange {
  /** 按表的排序值取，含两头。 */
  from?: string;
  to?: string;
}

/** 新的在前。看不懂的行跳过不显示，但不删：可能是更新的 App 写的。 */
export async function listRows<Row extends SyncRow>(
  db: LocalDb,
  table: SyncTable<Row>,
  range: RowRange = {},
): Promise<Row[]> {
  const stored = await db.rows
    .where("[table+sort]")
    .between([table.name, range.from ?? Dexie.minKey], [table.name, range.to ?? Dexie.maxKey], true, true)
    .reverse()
    .toArray();
  return stored.flatMap(({ row }) => {
    const parsed = table.schema.safeParse(row);
    return parsed.success ? [parsed.data] : [];
  });
}

export const LocalDbContext = createContext<LocalDb | null>(null);

export function useLocalDb(): LocalDb {
  const db = useContext(LocalDbContext);
  if (!db) throw new Error("外面没有 LocalDbContext");
  return db;
}

/** 跟着本机数据变的列表；还没读出来时是 undefined。 */
export function useRows<Row extends SyncRow>(table: SyncTable<Row>, range: RowRange = {}): Row[] | undefined {
  const db = useLocalDb();
  return useLiveQuery(() => listRows(db, table, range), [db, table, range.from, range.to]);
}
