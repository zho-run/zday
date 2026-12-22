import { Dexie } from "dexie";
import { useLiveQuery } from "dexie-react-hooks";
import { createContext, useContext } from "react";
import { EARLIEST, type EditTime, latestTime, nextEditTime } from "#core/edit-time.ts";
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
    const editedAt = await takeEditTime(db, now, before);
    const row = table.schema.parse({
      ...before,
      ...fields,
      id,
      createdAt: before?.createdAt ?? fields.createdAt ?? editedAt,
      updatedAt: editedAt,
    });
    await putEdited(db, table, row);
    await db.tidyByTable.get(table.name)?.(
      {
        between: (range) => listRows(db, table, range),
        put: (neighbour) => putEdited(db, table, table.schema.parse(neighbour)),
        remove: async (neighbourId) => {
          const neighbour = await db.rows.get([table.name, neighbourId]);
          if (neighbour) await removeEdited(db, table, neighbourId, neighbour.row.updatedAt as EditTime);
        },
      },
      row,
    );
    return row;
  });
}

export function removeRow(db: LocalDb, table: SyncTable, id: string, now = new Date()): Promise<void> {
  return db.transaction("rw", db.rows, db.outbox, db.state, async () => {
    const before = (await db.rows.get([table.name, id]))?.row;
    if (before) await removeEdited(db, table, id, await takeEditTime(db, now, before));
  });
}

async function putEdited(db: LocalDb, table: SyncTable, row: SyncRow): Promise<void> {
  await db.rows.put(db.toStored(table.name, row.id, row));
  await db.outbox.put({ table: table.name, id: row.id, action: "upsert", editedAt: row.updatedAt });
}

async function removeEdited(db: LocalDb, table: SyncTable, id: string, editedAt: EditTime): Promise<void> {
  await db.rows.delete([table.name, id]);
  await db.outbox.put({ table: table.name, id, action: "delete", editedAt });
}

/** 这次编辑的时刻：比这一行、比这台设备之前的任何编辑、比服务器上次的钟都晚。 */
async function takeEditTime(
  db: LocalDb,
  now: Date,
  before: Record<string, unknown> | undefined,
): Promise<EditTime> {
  const rowTime = (before?.updatedAt as EditTime | undefined) ?? EARLIEST;
  const seenTime = (await db.readState("latestSeen")) ?? EARLIEST;
  const editedAt = nextEditTime(now, latestTime(rowTime, seenTime));
  await db.writeState("latestSeen", editedAt);
  return editedAt;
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
