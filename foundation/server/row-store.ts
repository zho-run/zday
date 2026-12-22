import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import SqliteDatabase from "better-sqlite3";
import { clampEditTime, type EditTime, isLaterEdit, nextEditTime } from "#core/edit-time.ts";
import { settingTable } from "#core/settings.ts";
import type {
  PullResponse,
  PushChange,
  PushOutcome,
  PushRequest,
  PushResponse,
  ServerRow,
} from "#core/sync-protocol.ts";
import { pickRange, type RowRange, type SyncRow, type SyncTable } from "#core/sync-table.ts";
import { type Database, migrate } from "./database.ts";
import type { FeatureServer, SameEditMerge, ServerTidy, ServerTidyContext } from "./feature-server.ts";
import { FOUNDATION_STEPS, openLedger } from "./ledger.ts";
import { openTableAccess, type TableAccess } from "./table-access.ts";

const DAY_MS = 86_400_000;
const RECEIPT_KEPT_MS = DAY_MS;
/** 一页大约这么多字就先发。条数不多但都是长文时，太大的一页在手机上传不完，会一直卡在同一页。 */
const PAGE_CHARS = 1_000_000;
const REPLACED_KEPT_MS = 30 * DAY_MS;

type ReplacedReason = "edited" | "deleted" | "trimmed" | "late";

export interface RowStore {
  ledgerId: string;
  latestSeq(): number;
  push(request: PushRequest, now: Date): PushResponse;
  pull(since: number, limit: number, now: Date): PullResponse;
  /** 新的在前。取法和网页端的 listRows 一样。 */
  list<Row extends SyncRow>(table: SyncTable<Row>, range?: RowRange): Row[];
  /** 这个编号现在有没有行；删过的说 deleted，从没有过说 never。 */
  stateOf(table: string, id: string): "present" | "deleted" | "never";
  /** 服务器这边存一行，算一次编辑：设备会收到，也会照编辑时刻比先后。内容不合规就报错。 */
  save<Row extends SyncRow>(table: SyncTable<Row>, fields: Partial<Row> & { id: string }, now: Date): Row;
  /** 服务器自己补的字段（如网页标题）。不动 updatedAt，否则会压掉别的设备还没传上来的编辑。 */
  writeServerFields(table: string, id: string, fields: Record<string, unknown>): void;
  /** 账本每次往前走就叫一声（落库之后）。返回值用来取消。 */
  onAdvance(listener: () => void): () => void;
  /** 清掉留底超过 30 天的旧版本，返回清了几条。 */
  pruneReplaced(now: Date): number;
}

export function createRowStore(
  db: Database,
  tables: readonly SyncTable[],
  features: readonly FeatureServer[] = [],
): RowStore {
  migrate(db, "foundation", FOUNDATION_STEPS);
  for (const feature of features) migrate(db, feature.id, feature.migrations);

  const ledger = openLedger(db);
  const accessByTable = new Map(
    [settingTable as SyncTable, ...tables].map((table) => [table.name, openTableAccess(db, table)]),
  );
  const needAccess = (table: string): TableAccess => {
    const access = accessByTable.get(table);
    if (!access) throw new Error(`没有这张同步表：${table}`);
    return access;
  };

  const tidyByTable = new Map<string, ServerTidy>(features.flatMap(({ tidy }) => Object.entries(tidy ?? {})));

  const mergeByTable = new Map<string, SameEditMerge>(
    features.flatMap(({ mergeSameEdit }) => Object.entries(mergeSameEdit ?? {})),
  );

  const selectDeleted = db
    .prepare("SELECT edited_at FROM deleted_rows WHERE table_name = ? AND row_id = ?")
    .pluck();
  const markDeleted = db.prepare(
    "INSERT OR REPLACE INTO deleted_rows (table_name, row_id, edited_at) VALUES (?, ?, ?)",
  );
  const keepReplaced = db.prepare(
    "INSERT INTO replaced_rows (table_name, row_id, row_json, reason, replaced_at) VALUES (?, ?, ?, ?, ?)",
  );
  const selectReceipt = db.prepare("SELECT response_json FROM push_receipts WHERE request_id = ?").pluck();
  const saveReceipt = db.prepare(
    "INSERT INTO push_receipts (request_id, response_json, created_at) VALUES (?, ?, ?)",
  );
  const pruneReceipts = db.prepare("DELETE FROM push_receipts WHERE created_at < ?");
  const pruneReplacedRows = db.prepare("DELETE FROM replaced_rows WHERE replaced_at < ?");

  const keepOldVersion = (
    table: string,
    id: string,
    version: unknown,
    reason: ReplacedReason,
    now: EditTime,
  ) => {
    keepReplaced.run(table, id, JSON.stringify(version), reason, now);
  };

  /** 这一行现在的样子；从没有过就是 null。行还在，就以行为准：活过来的行，以前的删除记录不作数。 */
  const readServerRow = (access: TableAccess, id: string): ServerRow | null => {
    const table = access.table.name;
    const row = access.read(id);
    if (row) return { table, id, editedAt: row.updatedAt, row: { ...row } };
    const deletedAt = selectDeleted.get(table, id) as EditTime | undefined;
    return deletedAt === undefined ? null : { table, id, editedAt: deletedAt, row: null };
  };

  /** 来包里服务器认的那部分：不认识的字段、只由服务器写的字段都去掉。 */
  const pickWritable = (table: SyncTable, fields: Record<string, unknown>) =>
    Object.fromEntries(Object.entries(fields).filter(([field]) => writableFields(table).includes(field)));

  /**
   * 设备整理过的样子，编辑时刻跟库里的一样。收下它，而不是等把它挤短的那行来了再推一遍：
   * 推的次序跟设备上的不同，切出来的就不同，设备上还在的那段会被删掉或长回去。
   */
  const mergeWithCurrent = (
    access: TableAccess,
    fields: Record<string, unknown>,
    editedAt: EditTime,
    before: ServerRow | null,
    { distrusted }: Batch,
  ): SyncRow | null => {
    const merge = mergeByTable.get(access.table.name);
    if (!merge || distrusted.has(access.table.name)) return null;
    if (!before?.row || before.editedAt !== editedAt) return null;
    const { id, createdAt, updatedAt } = before.row;
    const parsed = access.table.schema.safeParse({
      ...before.row,
      ...pickWritable(access.table, fields),
      id,
      createdAt,
      updatedAt,
    });
    return parsed.success ? merge(before.row as unknown as SyncRow, parsed.data) : null;
  };

  const upsertRow = (
    access: TableAccess,
    change: PushChange & { action: "upsert" },
    now: EditTime,
    batch: Batch,
  ): PushOutcome => {
    const { table, id, fields } = change;
    const editedAt = clampEditTime(change.editedAt, now);
    const before = readServerRow(access, id);
    if (!isLaterEdit(editedAt, before?.editedAt ?? null)) {
      const merged = mergeWithCurrent(access, fields, editedAt, before, batch);
      if (merged) {
        keepOldVersion(table, id, before?.row, "trimmed", now);
        access.write(merged);
        ledger.record(table, id);
        return { table, id, result: "applied" };
      }
      const resent =
        editedAt === before?.editedAt && isSameContent(writableFields(access.table), fields, before.row);
      if (!resent) keepOldVersion(table, id, fields, "late", now);
      return { table, id, result: "superseded" };
    }

    const createdAt = before?.row?.createdAt ?? fields.createdAt ?? editedAt;
    const parsed = access.table.schema.safeParse({
      ...before?.row,
      ...pickWritable(access.table, fields),
      id,
      createdAt: typeof createdAt === "string" ? clampEditTime(createdAt, now) : createdAt,
      updatedAt: editedAt,
    });
    if (!parsed.success) return { table, id, result: "rejected", reason: "invalid" };

    if (before?.row) keepOldVersion(table, id, before.row, "edited", now);
    access.write(parsed.data);
    ledger.record(table, id);
    tidyByTable.get(table)?.(createTidyContext(access, now, batch, id), parsed.data);
    return { table, id, result: "applied" };
  };

  /**
   * 跟设备手上的不一样，就把最终样子带回去。要等整批落完再取：
   * 同一批里后面的行可能又压住了它，带中间样子回去，界面会闪一下。
   */
  const addCurrent = (change: PushChange, outcome: PushOutcome): PushOutcome => {
    const access = accessByTable.get(change.table);
    if (!access || outcome.result === "rejected") return outcome;
    const current = readServerRow(access, change.id);
    if (!current) return outcome;
    const asSent =
      current.editedAt === change.editedAt &&
      (change.action === "delete"
        ? current.row === null
        : isSameContent(Object.keys(access.table.columns), change.fields, current.row));
    return asSent ? outcome : { ...outcome, current };
  };

  const createTidyContext = (
    access: TableAccess,
    now: EditTime,
    { waiting }: Batch,
    incomingId: string,
  ): ServerTidyContext => {
    const table = access.table.name;
    const known = new Set([incomingId]);
    const keepBefore = (id: string): SyncRow | null => {
      const before = access.read(id);
      if (before) keepOldVersion(table, id, before, "trimmed", now);
      return before;
    };
    return {
      find: (where, ...values) => {
        const rows = access.find(where, ...values).filter(({ id }) => !waiting.has(rowKey(table, id)));
        for (const { id } of rows) known.add(id);
        return rows;
      },
      put: (row) => {
        const next = access.table.schema.parse(row);
        // 切出来的编号是推出来的。已经有过这一行，就是设备上切过、又改过或删掉了，不能盖回去
        if (!known.has(row.id) && readServerRow(access, row.id)) return;
        keepBefore(row.id);
        access.write(next);
        ledger.record(table, row.id);
      },
      remove: (id) => {
        const before = keepBefore(id);
        if (!before) return;
        access.remove(id);
        markDeleted.run(table, id, before.updatedAt);
        ledger.record(table, id);
      },
    };
  };

  const deleteRow = (
    access: TableAccess,
    change: PushChange & { action: "delete" },
    now: EditTime,
    { distrusted }: Batch,
  ): PushOutcome => {
    const { table, id } = change;
    const editedAt = clampEditTime(change.editedAt, now);
    const before = readServerRow(access, id);
    // 设备整理掉的：删除的时刻就是那一行原来的编辑时刻
    const isTidiedAway =
      mergeByTable.has(table) && !distrusted.has(table) && !!before?.row && before.editedAt === editedAt;
    if (!isTidiedAway && !isLaterEdit(editedAt, before?.editedAt ?? null)) {
      return { table, id, result: "superseded" };
    }
    if (before?.row) keepOldVersion(table, id, before.row, "deleted", now);
    access.remove(id);
    markDeleted.run(table, id, editedAt);
    ledger.record(table, id);
    return { table, id, result: "applied" };
  };

  // better-sqlite3 的事务套在事务里就是保存点：这一条出错只退这一条
  const applyChange = db.transaction((change: PushChange, now: EditTime, batch: Batch): PushOutcome => {
    const access = accessByTable.get(change.table);
    if (!access) return { table: change.table, id: change.id, result: "rejected", reason: "unknown_table" };
    return change.action === "upsert"
      ? upsertRow(access, change, now, batch)
      : deleteRow(access, change, now, batch);
  });

  /** 库里已经有更晚的编辑，这一次作废。 */
  const isOutdated = (change: PushChange, now: EditTime): boolean => {
    const access = accessByTable.get(change.table);
    const before = access ? readServerRow(access, change.id) : null;
    return before !== null && before.editedAt > clampEditTime(change.editedAt, now);
  };

  /** 轮到它时会真的换掉库里的样子。 */
  const willLand = (change: PushChange, now: EditTime, distrusted: Batch["distrusted"]): boolean => {
    const access = accessByTable.get(change.table);
    if (!access) return false;
    const editedAt = clampEditTime(change.editedAt, now);
    const before = readServerRow(access, change.id);
    if (isLaterEdit(editedAt, before?.editedAt ?? null)) return true;
    return change.action === "delete"
      ? mergeByTable.has(change.table) &&
          !distrusted.has(change.table) &&
          !!before?.row &&
          before.editedAt === editedAt
      : mergeWithCurrent(access, change.fields, editedAt, before, { ...NO_BATCH, distrusted }) !== null;
  };

  /** 等着的时候别的行没跟它让位，它自己又没被收下，就照它在库里的样子补让一次。 */
  const tidyLeftBehind = db.transaction(({ table, id }: PushOutcome, now: EditTime) => {
    const access = accessByTable.get(table);
    const row = access?.read(id);
    if (access && row) tidyByTable.get(table)?.(createTidyContext(access, now, NO_BATCH, id), row);
  });

  const push = db.transaction((request: PushRequest, at: Date): PushResponse => {
    const now = at.toISOString();
    const answer = (settled: readonly PushOutcome[], appliedCount: number): PushResponse => ({
      ledgerId: ledger.ledgerId,
      formerLedgerIds: ledger.formerLedgerIds,
      serverTime: now,
      latestSeq: ledger.latestSeq(),
      appliedCount,
      outcomes: settled.map((outcome, index) => addCurrent(request.changes[index] as PushChange, outcome)),
    });
    // 重发的不再落库，但账本位置和各行的样子都按现在的说：设备这时可能已经读到更后面了
    const receipt = selectReceipt.get(request.requestId) as string | undefined;
    if (receipt !== undefined) return answer(JSON.parse(receipt) as PushOutcome[], 0);

    const distrusted = new Set(
      request.changes.filter((change) => isOutdated(change, now)).map(({ table }) => table),
    );
    const waiting = new Set(
      request.changes
        .filter((change) => willLand(change, now, distrusted))
        .map(({ table, id }) => rowKey(table, id)),
    );
    const hadToWait = new Set(waiting);
    const settled = request.changes.map((change): PushOutcome => {
      waiting.delete(rowKey(change.table, change.id));
      try {
        return applyChange(change, now, { waiting, distrusted });
      } catch (error) {
        if (!isContentError(error)) throw error;
        console.error(`${change.table}/${change.id} 落库失败，退回给设备：`, error);
        return { table: change.table, id: change.id, result: "rejected", reason: "invalid" };
      }
    });
    for (const outcome of settled) {
      if (outcome.result !== "applied" && hadToWait.has(rowKey(outcome.table, outcome.id))) {
        tidyLeftBehind(outcome, now);
      }
    }
    pruneReceipts.run(new Date(at.getTime() - RECEIPT_KEPT_MS).toISOString());
    saveReceipt.run(request.requestId, JSON.stringify(settled), now);
    return answer(settled, settled.filter(({ result }) => result === "applied").length);
  });

  const pull = db.transaction((since: number, limit: number, now: Date): PullResponse => {
    const latestSeq = ledger.latestSeq();
    const found = ledger.listSince(since, limit + 1);
    const rows: ServerRow[] = [];
    let chars = 0;
    let nextSince = latestSeq;
    let hasMore = false;
    for (const [index, { seq, table, id }] of found.entries()) {
      // 已经拆掉的功能，表还在库里，但不再往外发
      const access = accessByTable.get(table);
      const row = access ? readServerRow(access, id) : null;
      chars += row ? JSON.stringify(row).length : 0;
      if (index === limit || (rows.length > 0 && chars > PAGE_CHARS)) {
        hasMore = true;
        break;
      }
      if (row) rows.push(row);
      nextSince = seq;
    }
    if (!hasMore) nextSince = latestSeq;
    const { ledgerId, formerLedgerIds } = ledger;
    const serverTime = now.toISOString();
    return { ledgerId, formerLedgerIds, serverTime, latestSeq, hasMore, nextSince, rows };
  });

  const writeServerFields = db.transaction((table: string, id: string, fields: Record<string, unknown>) => {
    const access = needAccess(table);
    const notAllowed = Object.keys(fields).filter((field) => !access.table.serverOnly.includes(field));
    if (notAllowed.length > 0) throw new Error(`这些字段不归服务器写：${table}.${notAllowed.join("、")}`);
    const row = access.read(id);
    if (!row) return;
    const next = access.table.schema.parse({ ...row, ...fields });
    if (isDeepStrictEqual(next, row)) return;
    access.write(next);
    ledger.record(table, id);
  });

  const listeners = new Set<() => void>();
  const tellIfAdvanced = <Result>(write: () => Result): Result => {
    const before = ledger.latestSeq();
    const result = write();
    // 没往前走就不出声。不然设备推来不认识的表，通知又引它再推，两边一直空转
    if (ledger.latestSeq() > before) for (const listener of listeners) listener();
    return result;
  };

  return {
    ledgerId: ledger.ledgerId,
    latestSeq: ledger.latestSeq,
    push: (request, now) => tellIfAdvanced(() => push.immediate(request, now)),
    pull,
    list: <Row extends SyncRow>(table: SyncTable<Row>, range: RowRange = {}) =>
      pickRange(table, needAccess(table.name).find("1 = 1") as Row[], range),
    stateOf: (table, id) => {
      const found = readServerRow(needAccess(table), id);
      if (found === null) return "never";
      return found.row === null ? "deleted" : "present";
    },
    save: <Row extends SyncRow>(table: SyncTable<Row>, fields: Partial<Row> & { id: string }, now: Date) => {
      const access = needAccess(table.name);
      const editedAt = nextEditTime(now, readServerRow(access, fields.id)?.editedAt ?? null);
      const { outcomes } = tellIfAdvanced(() =>
        push.immediate(
          {
            requestId: randomUUID(),
            changes: [
              { action: "upsert", table: table.name, id: fields.id, editedAt, fields: { ...fields } },
            ],
          },
          new Date(editedAt),
        ),
      );
      if (outcomes[0]?.result !== "applied") throw new Error(`存不进 ${table.name}：内容不合规`);
      return access.read(fields.id) as Row;
    },
    writeServerFields: (table, id, fields) =>
      tellIfAdvanced(() => writeServerFields.immediate(table, id, fields)),
    onAdvance: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    pruneReplaced: (now) =>
      pruneReplacedRows.run(new Date(now.getTime() - REPLACED_KEPT_MS).toISOString()).changes,
  };
}

/**
 * 同一批里还没轮到、轮到时会换掉库里样子的行。拿它们的旧样子跟刚落的行互相让位，
 * 会从早就挪走的地方多切出一块；等轮到它们自己落库时再让。
 * 比库里旧的不算在内：它们落不了库，库里那行就是最后的样子，不参与让位的话同一段时间会叠着两条。
 */
type WaitingRows = ReadonlySet<string>;

/** 正在落库的这一批。 */
interface Batch {
  waiting: WaitingRows;
  /**
   * 这一批里有编辑输给了更晚的编辑的表。设备整理过的样子不照收：可能正是输掉的那次编辑挤的，
   * 照收的话，编辑作废了，被它盖掉的行却没了。退回来由服务器自己整理，最多长回来一截。
   */
  distrusted: ReadonlySet<string>;
}
const NO_BATCH: Batch = { waiting: new Set(), distrusted: new Set() };
const rowKey = (table: string, id: string) => `${table}/${id}`;

const writableFields = (table: SyncTable) =>
  Object.keys(table.columns).filter((field) => !table.serverOnly.includes(field));

/** 设备发来的和库里的是不是一回事。只比服务器认识的字段：不认识的没存，谈不上改没改。 */
function isSameContent(fields: string[], sent: Record<string, unknown>, stored: ServerRow["row"]): boolean {
  if (stored === null) return false;
  return ["createdAt", ...fields].every(
    (field) => field in sent && isDeepStrictEqual(sent[field], stored[field]),
  );
}

/** 这一条的内容有问题才算；磁盘满、库被占用这类要让整批失败，等设备重试。 */
const isContentError = (error: unknown) =>
  !(error instanceof SqliteDatabase.SqliteError) || error.code.startsWith("SQLITE_CONSTRAINT");
