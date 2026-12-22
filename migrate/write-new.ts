// 写新库：先写到旁边的临时文件，读回来核对过，才换到新库的位置上。
import { existsSync, renameSync, rmSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import SqliteDatabase from "better-sqlite3";
import { latestTime } from "#core/edit-time.ts";
import { PAGE_LIMIT } from "#core/sync-protocol.ts";
import type { SyncRow, SyncTable } from "#core/sync-table.ts";
import { clipTable } from "#features/clip/define.ts";
import { doneItemTable } from "#features/done-item/define.ts";
import { routineCheckTable, routineTable } from "#features/routine/define.ts";
import { categoryTable, timeEntryTable } from "#features/time/define.ts";
import { type Database, openDatabase } from "#foundation/server/database.ts";
import { createRowStore, type RowStore } from "#foundation/server/row-store.ts";
import { featureDefines } from "#registry/define.ts";
import { featureServers } from "#registry/server.ts";
import type { Converted } from "./to-new.ts";

/** `foundation_state` 里有这一项的，是导入出来的预览库：下次导入可以整个换掉。 */
const PREVIEW_MARK = "importedPreview";
const SIDE_FILES = ["-wal", "-shm", "-journal"];

function isPreview(path: string): boolean {
  try {
    const db = new SqliteDatabase(path, { readonly: true, fileMustExist: true });
    try {
      return db.prepare("SELECT 1 FROM foundation_state WHERE key = ?").get(PREVIEW_MARK) !== undefined;
    } finally {
      db.close();
    }
  } catch {
    // 打不开、不是库、没有这张表：都不是我们能覆盖的东西
    return false;
  }
}

/** 新库的位置只许空着，或放着一个现在没人开着的预览库。不行就抛错，什么都不改。 */
export function refuseUnlessReplaceable(path: string): void {
  if (!existsSync(path)) {
    const leftover = SIDE_FILES.find((suffix) => existsSync(path + suffix));
    // 跟新库挨着，SQLite 会把它当成新库的接着用
    if (leftover) throw new Error(`${path}${leftover} 是别的库留下的，先挪走它`);
    return;
  }
  if (!isPreview(path)) throw new Error(`${path} 已经在了，而且不是导入出来的预览库，不会覆盖它`);
  const db = new SqliteDatabase(path, { timeout: 0 });
  try {
    // 有别的连接开着时 SQLite 不让退出 WAL 模式（跟恢复备份的判法一样）
    db.pragma("journal_mode = DELETE");
  } catch (error) {
    if (!(error instanceof SqliteDatabase.SqliteError && error.code.startsWith("SQLITE_BUSY"))) throw error;
    throw new Error("服务器正开着新库，先停掉它再导");
  } finally {
    db.close();
  }
}

const listWritten = (converted: Converted): [SyncTable, readonly SyncRow[]][] => [
  [categoryTable, converted.categories],
  [timeEntryTable, converted.timeEntries],
  [routineTable, converted.routines],
  [routineCheckTable, converted.checks],
  [clipTable, converted.clips],
  [doneItemTable, converted.doneItems],
];

export function removeDbFiles(path: string): void {
  for (const suffix of ["", ...SIDE_FILES]) rmSync(path + suffix, { force: true });
}

/** 写出一个完整的新库，返回核对出来的问题；一个都没有才能用。 */
export function writeNewDb(path: string, converted: Converted, isFinal: boolean): string[] {
  removeDbFiles(path);
  const db = openDatabase(path);
  try {
    // 不带整理：历史记录原样落库，不许让位规则把它们的起止裁掉
    const servers = featureServers.map(({ tidy: _, ...server }) => server);
    const store = createRowStore(
      db,
      featureDefines.flatMap(({ tables }) => tables),
      servers,
    );
    const written = listWritten(converted);
    // push 会把晚于「此刻」的编辑时刻截掉。「此刻」取数据里最晚的那个，不取导入时的钟，结果才逐行一样
    const now = new Date(
      written
        .flatMap(([, rows]) => rows)
        .reduce((latest, row) => latestTime(latest, row.createdAt, row.updatedAt), new Date(0).toISOString()),
    );
    const problems: string[] = [];
    for (const [table, rows] of written) {
      if (rows.length === 0) continue;
      const { outcomes } = store.push(
        {
          requestId: `import-${table.name}`,
          changes: rows.map(({ id, updatedAt, ...fields }) => ({
            action: "upsert",
            table: table.name,
            id,
            editedAt: updatedAt,
            fields,
          })),
        },
        now,
      );
      for (const { id, result } of outcomes) {
        if (result !== "applied") problems.push(`${table.name} 的 ${id} 没写进去（${result}）`);
      }
    }
    // 回执只为重发准备，留着会让两次导出来的库不一样
    db.exec("DELETE FROM push_receipts");
    problems.push(...verify(db, store, written, now));
    if (!isFinal) {
      db.prepare("INSERT INTO foundation_state (key, value) VALUES (?, '1')").run(PREVIEW_MARK);
    }
    // 收成一个文件，改名换上去时不会落下东西
    db.pragma("journal_mode = DELETE");
    return problems;
  } finally {
    db.close();
  }
}

/** 按新表的规则读一遍全部行，再像新设备那样从头拉一遍：一行不少、一字不差。 */
function verify(db: Database, store: RowStore, written: ReturnType<typeof listWritten>, now: Date): string[] {
  const received = new Map<string, unknown>();
  for (let since = 0; ; ) {
    const page = store.pull(since, PAGE_LIMIT, now);
    for (const { table, id, row } of page.rows) received.set(`${table}/${id}`, row);
    if (!page.hasMore) break;
    since = page.nextSince;
  }
  const problems: string[] = [];
  const expectedCount = written.reduce((sum, [, rows]) => sum + rows.length, 0);
  if (received.size !== expectedCount) {
    problems.push(`设备从头拉只收得到 ${received.size} 行，应该是 ${expectedCount} 行`);
  }
  for (const [table, rows] of written) {
    const stored = store.list(table);
    if (stored.length !== rows.length) {
      problems.push(`${table.name} 写了 ${rows.length} 行，读回来 ${stored.length} 行`);
    }
    const unreadable = stored.filter((row) => !table.schema.safeParse(row).success);
    const changed = rows.filter((row) => !isDeepStrictEqual(received.get(`${table.name}/${row.id}`), row));
    for (const { id } of unreadable) problems.push(`${table.name} 的 ${id} 读回来不合规`);
    for (const { id } of changed) problems.push(`${table.name} 的 ${id} 设备收到的跟要写的不一样`);
  }
  if (db.pragma("integrity_check", { simple: true }) !== "ok") problems.push("新库没通过完整性检查");
  return problems;
}

/** 把写好的库换到新库的位置上。换之前再看一眼：导的工夫服务器可能又开起来了。 */
export function replaceDb(readyPath: string, targetPath: string): void {
  refuseUnlessReplaceable(targetPath);
  for (const suffix of SIDE_FILES) rmSync(targetPath + suffix, { force: true });
  renameSync(readyPath, targetPath);
}
