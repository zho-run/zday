import { Dexie } from "dexie";
import { useLiveQuery } from "dexie-react-hooks";
import { createContext, useContext } from "react";
import { type EditTime, nextEditTime } from "#core/edit-time.ts";
import type { RowRange, RowReader, SyncRow, SyncTable } from "#core/sync-table.ts";
import type { LocalDb, StoredRow } from "./local-db.ts";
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
    const editedAt = await takeEditTime(db, now);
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
    if (await db.rows.get([table.name, id])) await removeEdited(db, table, id, await takeEditTime(db, now));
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

/** 这次编辑的时刻：比这台设备之前的任何编辑、比服务器上次的钟都晚。 */
async function takeEditTime(db: LocalDb, now: Date): Promise<EditTime> {
  const editedAt = nextEditTime(now, (await db.readState("latestSeen")) ?? null);
  await db.writeState("latestSeen", editedAt);
  return editedAt;
}

/** 新的在前。看不懂的行跳过不显示，但不删：可能是更新的 App 写的。 */
export async function listRows<Row extends SyncRow>(
  db: LocalDb,
  table: SyncTable<Row>,
  { from, to, withPrevious, limit }: RowRange = {},
): Promise<Row[]> {
  const parse = ({ row }: StoredRow): Row[] => {
    const parsed = table.schema.safeParse(row);
    return parsed.success ? [parsed.data] : [];
  };
  const between = (low: unknown, high: unknown, includeHigh: boolean) =>
    db.rows
      .where("[table+sort]")
      .between([table.name, low], [table.name, high], true, includeHigh)
      .reverse()
      .filter((stored) => parse(stored).length > 0);
  const found = between(from ?? Dexie.minKey, to ?? Dexie.maxKey, true);
  const rows = await (limit === undefined ? found : found.limit(limit)).toArray();
  if (withPrevious && from !== undefined && rows.length < (limit ?? Number.POSITIVE_INFINITY)) {
    rows.push(...(await between(Dexie.minKey, from, false).limit(1).toArray()));
  }
  return rows.flatMap(parse);
}

export const createRowReader = (db: LocalDb): RowReader => ({
  list: (table, range) => listRows(db, table, range),
});

/** 几处改动要么都存下、要么都不存。里面照常用 saveRow、removeRow。 */
export const changeTogether = <Result>(db: LocalDb, change: () => Promise<Result>): Promise<Result> =>
  db.transaction("rw", db.rows, db.outbox, db.state, change);

export const LocalDbContext = createContext<LocalDb | null>(null);

export function useLocalDb(): LocalDb {
  const db = useContext(LocalDbContext);
  if (!db) throw new Error("外面没有 LocalDbContext");
  return db;
}

/** 跟着本机数据变的列表；还没读出来时是 undefined。 */
export function useRows<Row extends SyncRow>(table: SyncTable<Row>, range: RowRange = {}): Row[] | undefined {
  const db = useLocalDb();
  return useLiveQuery(
    () => listRows(db, table, range),
    [db, table, range.from, range.to, range.withPrevious, range.limit],
  );
}
