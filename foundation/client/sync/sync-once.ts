import { type EditTime, latestTime } from "#core/edit-time.ts";
import {
  PAGE_LIMIT,
  type PushChange,
  type PushOutcome,
  type PushResponse,
  pullResponseSchema,
  pushResponseSchema,
  type ServerRow,
} from "#core/sync-protocol.ts";
import type { LocalDb, OutboxEntry } from "../local-db.ts";
import { newId } from "../new-id.ts";

/** 一批最多这么多字，免得攒了很多长文时一个请求太大。 */
const BATCH_CHARS = 1_000_000;

export type SyncPath = "/api/sync/push" | "/api/sync/pull";
export type SyncRequest = (path: SyncPath, body: unknown) => Promise<unknown>;

export interface SyncContext {
  db: LocalDb;
  request: SyncRequest;
}

export interface SyncResult {
  pushed: number;
  pulled: number;
  waiting: number;
  blocked: number;
}

/** 服务器的账本比这台设备读过的还短：多半是从旧备份恢复了。停住等人看，不动本机数据。 */
export class LedgerBehindError extends Error {
  constructor(cursor: number, latestSeq: number) {
    super(`服务器的账本只到第 ${latestSeq} 号，这台设备已经读到第 ${cursor} 号`);
    this.name = "LedgerBehindError";
  }
}

/** 同步一轮：先把本机的改动推上去，再把别处的改动拉下来。 */
export async function syncOnce(context: SyncContext): Promise<SyncResult> {
  const { pushed, caughtUp } = await pushWaiting(context);
  const pulled = caughtUp ? 0 : await pullChanges(context);
  return { pushed, pulled, ...(await countOutbox(context.db)) };
}

export async function countOutbox(db: LocalDb): Promise<{ waiting: number; blocked: number }> {
  const entries = await db.outbox.toArray();
  const blocked = entries.filter((entry) => entry.blocked).length;
  return { waiting: entries.length - blocked, blocked };
}

/** 放弃传不上去的改动，那几行回到服务器上的样子（下一轮从头拉）。 */
export async function discardBlocked(db: LocalDb): Promise<void> {
  await db.transaction("rw", db.rows, db.outbox, db.state, async () => {
    const blocked = (await db.outbox.toArray()).filter((entry) => entry.blocked);
    const keys = blocked.map(({ table, id }): [string, string] => [table, id]);
    await db.outbox.bulkDelete(keys);
    await db.rows.bulkDelete(keys);
    await db.writeState("cursor", 0);
  });
}

async function pushWaiting({ db, request }: SyncContext): Promise<{ pushed: number; caughtUp: boolean }> {
  // 服务器还不认识的表：留着等它升级，这一轮不再试
  const postponed = new Set<string>();
  let pushed = 0;
  let caughtUp = false;
  while (true) {
    const batch = await takeBatch(db, postponed);
    if (batch.length === 0) return { pushed, caughtUp };
    const requestId = await chooseRequestId(db, batch);
    const cursorBefore = (await db.readState("cursor")) ?? 0;
    const response = pushResponseSchema.parse(await request("/api/sync/push", { requestId, changes: batch }));
    caughtUp = await settlePush(db, batch, response, cursorBefore);
    for (const { table, reason, result } of response.outcomes) {
      if (reason === "unknown_table") postponed.add(table);
      if (result !== "rejected") pushed += 1;
    }
  }
}

/** 取一批没传的。先传谁都行：同一台设备上的行，存下时已经互相让好位了。 */
function takeBatch(db: LocalDb, postponed: ReadonlySet<string>): Promise<PushChange[]> {
  return db.transaction("rw", db.rows, db.outbox, async () => {
    const entries = (await db.outbox.toArray()).filter(
      (entry) => !entry.blocked && !postponed.has(entry.table),
    );
    const batch: PushChange[] = [];
    let chars = 0;
    for (const entry of entries) {
      if (batch.length === PAGE_LIMIT) break;
      const change = await toChange(db, entry);
      if (!change) {
        await db.outbox.delete([entry.table, entry.id]);
        continue;
      }
      const size = JSON.stringify(change).length;
      if (batch.length > 0 && chars + size > BATCH_CHARS) break;
      batch.push(change);
      chars += size;
    }
    return batch;
  });
}

/** 要传的内容；本机找不到这一行就没东西可传，返回 null。 */
async function toChange(
  db: LocalDb,
  { table, id, action, editedAt }: OutboxEntry,
): Promise<PushChange | null> {
  if (action === "delete") return { action, table, id, editedAt };
  const stored = await db.rows.get([table, id]);
  return stored ? { action, table, id, editedAt, fields: stored.row } : null;
}

/** 上一批没收到回执就断了，这次内容又一样：沿用编号，服务器会原样返回上次的回执。 */
async function chooseRequestId(db: LocalDb, batch: readonly PushChange[]): Promise<string> {
  const signature = JSON.stringify(
    batch.map(({ table, id, action, editedAt }) => [table, id, action, editedAt]),
  );
  const last = await db.readState("lastPush");
  if (last?.signature === signature) return last.requestId;
  const requestId = newId();
  await db.writeState("lastPush", { requestId, signature });
  return requestId;
}

/** 按回执收尾。返回值：本机是不是已经跟上账本，不用再拉。 */
function settlePush(
  db: LocalDb,
  batch: readonly PushChange[],
  response: PushResponse,
  cursorBefore: number,
): Promise<boolean> {
  return db.transaction("rw", db.rows, db.outbox, db.state, async () => {
    const sameLedger = await isSameLedger(db, response, cursorBefore);
    const sentAt = new Map(batch.map(({ table, id, editedAt }) => [JSON.stringify([table, id]), editedAt]));
    for (const outcome of response.outcomes) {
      await settleOutcome(db, outcome, sentAt.get(JSON.stringify([outcome.table, outcome.id])));
    }
    // 编号只为「没收到回执」留着。收到了还沿用，服务器升级后也会一直拿到升级前的旧回执
    await db.state.delete("lastPush");
    await noteServerTime(db, response.serverTime);
    // 服务器换了库：接着去拉，拉的那步会清空重来
    if (!sameLedger) return false;
    const cursor = (await db.readState("cursor")) ?? 0;
    if (cursor > response.latestSeq) {
      // 等回执的时候，另一个标签页已经读到更后面。刚写回的样子可能旧了，退回这份回执的位置重新拉
      await db.writeState("cursor", response.latestSeq);
      return false;
    }
    // 读数加上这批落库的条数正好到头：中间没有别人的改动，也没有要回传的整理
    const caughtUp = cursor + response.appliedCount === response.latestSeq;
    if (caughtUp) await db.writeState("cursor", response.latestSeq);
    return caughtUp;
  });
}

async function settleOutcome(db: LocalDb, outcome: PushOutcome, sentAt: EditTime | undefined): Promise<void> {
  const key: [string, string] = [outcome.table, outcome.id];
  const waiting = await db.outbox.get(key);
  // 上传途中又改了：回执说的是旧内容，新内容还等着传，都不动
  if (!waiting || waiting.editedAt !== sentAt) return;
  if (outcome.result === "rejected") {
    if (outcome.reason === "invalid") await db.outbox.put({ ...waiting, blocked: true });
    return;
  }
  await db.outbox.delete(key);
  if (outcome.current) await writeServerRow(db, outcome.current);
}

async function pullChanges({ db, request }: SyncContext): Promise<number> {
  let pulled = 0;
  while (true) {
    const since = (await db.readState("cursor")) ?? 0;
    const page = pullResponseSchema.parse(await request("/api/sync/pull", { since, limit: PAGE_LIMIT }));
    if (page.hasMore && page.nextSince <= since) throw new Error("服务器分页没有往前走");
    const finished = await db.transaction("rw", db.rows, db.outbox, db.state, async () => {
      // 等的时候读数变了（另一个标签页在拉，或刚放弃了改动）：这一页作废，从新的位置再拉
      if (((await db.readState("cursor")) ?? 0) !== since) return false;
      if (!(await isSameLedger(db, page, since))) {
        await restartFromEmpty(db, page.ledgerId);
        return false;
      }
      for (const row of page.rows) {
        // 本机有没传的改动：先不碰，等推上去由服务器比出先后
        if (await db.outbox.get([row.table, row.id])) continue;
        await writeServerRow(db, row);
        pulled += 1;
      }
      await noteServerTime(db, page.serverTime);
      await db.writeState("cursor", page.nextSince);
      return !page.hasMore;
    });
    if (finished) return pulled;
  }
}

/** 还是不是上次那个账本。第一次见就记下来；是同一个，却比发请求之前读到的还短，就停住。 */
async function isSameLedger(
  db: LocalDb,
  seen: { ledgerId: string; latestSeq: number },
  cursorBefore: number,
) {
  const known = await db.readState("ledgerId");
  if (known === undefined) {
    await db.writeState("ledgerId", seen.ledgerId);
    return true;
  }
  if (known !== seen.ledgerId) return false;
  if (seen.latestSeq < cursorBefore) throw new LedgerBehindError(cursorBefore, seen.latestSeq);
  return true;
}

/** 服务器换了库：本机清空从头拉，只留还没传上去的，它们会传给新库。 */
async function restartFromEmpty(db: LocalDb, ledgerId: string): Promise<void> {
  const waiting = await db.outbox.toArray();
  const kept = await db.rows.bulkGet(waiting.map(({ table, id }): [string, string] => [table, id]));
  await db.rows.clear();
  await db.rows.bulkPut(kept.filter((stored) => stored !== undefined));
  await db.writeState("ledgerId", ledgerId);
  await db.writeState("cursor", 0);
}

async function writeServerRow(db: LocalDb, { table, id, row }: ServerRow): Promise<void> {
  if (row === null) {
    await db.rows.delete([table, id]);
    return;
  }
  // 服务器不认识的字段它不会带回来，留住本机的
  const before = (await db.rows.get([table, id]))?.row;
  await db.rows.put(db.toStored(table, id, { ...before, ...row }));
}

/** 对一次钟。本机的钟曾经跑到未来的，传完就跟着服务器回来，不会一直停在未来。 */
async function noteServerTime(db: LocalDb, serverTime: EditTime): Promise<void> {
  const waiting = (await db.outbox.toArray()).map(({ editedAt }) => editedAt);
  await db.writeState("latestSeen", latestTime(serverTime, ...waiting));
}
