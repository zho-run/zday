import { deriveId } from "#core/derive-id.ts";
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
  constructor(highestSeq: number, latestSeq: number) {
    super(`服务器的账本只到第 ${latestSeq} 号，这台设备已经读到过第 ${highestSeq} 号`);
    this.name = "LedgerBehindError";
  }
}

/**
 * 服务器的数据换了一份，跟本机的没有关系：换了一台服务器，或者它的数据丢了、从空的重新开始。
 * 后一种照着清空，就把仅剩的一份也删了，所以停住等人选。
 */
export class LedgerReplacedError extends Error {
  constructor() {
    super("服务器换了一个不认识的账本");
    this.name = "LedgerReplacedError";
  }
}

/** 服务器答了，但答得对不上。当场停下这一轮：照着收尾会丢改动，接着循环会一直空转。 */
export class BadReplyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BadReplyError";
  }
}

/** 同步一轮：先把本机的改动推上去，再把别处的改动拉下来。 */
export async function syncOnce(context: SyncContext): Promise<SyncResult> {
  const first = await pushWaiting(context);
  const pull = first.settled === "caughtUp" ? null : await pullChanges(context);
  // 换了账本：刚才那批没收尾，本机的行也可能刚重新排了队。上面拉的时候已经对齐到新账本，再传一遍
  const again = first.settled === "otherLedger" || pull?.hasSwitched ? await pushWaiting(context) : null;
  await context.db.writeState("syncedOnce", true);
  return {
    pushed: first.pushed + (again?.pushed ?? 0),
    pulled: pull?.pulled ?? 0,
    ...(await countOutbox(context.db)),
  };
}

export async function countOutbox(db: LocalDb): Promise<{ waiting: number; blocked: number }> {
  const entries = await db.outbox.toArray();
  const blocked = entries.filter((entry) => entry.blocked).length;
  return { waiting: entries.length - blocked, blocked };
}

/**
 * 两边合并：本机的行全部重新传一遍，从头拉一遍。用在服务器恢复了旧备份、或换了账本时。
 * 编辑时刻用各行原来的：用此刻的话，旧内容会压掉别的设备后来改的。
 */
export function mergeWithServer(db: LocalDb): Promise<void> {
  return db.transaction("rw", db.rows, db.outbox, db.state, async () => {
    // 已经在待传里的不动：删除只记在那里，不收的也要保持不收
    const queued = new Set((await db.outbox.toArray()).map(({ table, id }) => JSON.stringify([table, id])));
    const rows = (await db.rows.toArray()).filter(
      ({ table, id }) => !queued.has(JSON.stringify([table, id])),
    );
    await db.outbox.bulkAdd(
      rows.map(({ table, id, row }) => ({
        table,
        id,
        action: "upsert" as const,
        editedAt: row.updatedAt as EditTime,
      })),
    );
    await readFromStart(db);
  });
}

/** 换成服务器上的时会清掉几条：还没传上去的不清。 */
export async function countReplaceable(db: LocalDb): Promise<number> {
  const waiting = await db.outbox.toArray();
  const kept = await db.rows.bulkGet(waiting.map(({ table, id }): [string, string] => [table, id]));
  return (await db.rows.count()) - kept.filter((stored) => stored !== undefined).length;
}

/** 不要本机的，换成服务器上的：清空从头拉，只留还没传上去的，它们会传给新库。 */
export function replaceWithServer(db: LocalDb): Promise<void> {
  return db.transaction("rw", db.rows, db.outbox, db.state, async () => {
    const waiting = await db.outbox.toArray();
    const kept = await db.rows.bulkGet(waiting.map(({ table, id }): [string, string] => [table, id]));
    await db.rows.clear();
    await db.rows.bulkPut(kept.filter((stored) => stored !== undefined));
    await db.state.delete("syncedOnce");
    await readFromStart(db);
  });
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

/** 收尾后本机到哪了：caughtUp 跟上账本不用再拉；otherLedger 回执来自另一个账本，没有照它收尾。 */
type Settled = "caughtUp" | "behindOthers" | "otherLedger";

async function pushWaiting({ db, request }: SyncContext): Promise<{ pushed: number; settled: Settled }> {
  // 服务器还不认识的表：留着等它升级，这一轮不再试
  const postponed = new Set<string>();
  let pushed = 0;
  let settled: Settled = "behindOthers";
  while (true) {
    const batch = await takeBatch(db, postponed);
    if (batch.length === 0) return { pushed, settled };
    const requestId = await chooseRequestId(db, batch);
    const highestBefore = (await db.readState("highestSeq")) ?? 0;
    const response = pushResponseSchema.parse(await request("/api/sync/push", { requestId, changes: batch }));
    if (!answersEach(batch, response.outcomes)) throw new BadReplyError("回执跟推上去的对不上");
    settled = await settlePush(db, batch, response, highestBefore);
    if (settled === "otherLedger") return { pushed, settled };
    for (const { table, reason, result } of response.outcomes) {
      if (reason === "unknown_table") postponed.add(table);
      if (result !== "rejected") pushed += 1;
    }
  }
}

/**
 * 取一批没传的，按编辑先后。服务器落一行时会让它挤别的行，先改过的那几行得已经是新样子：
 * 比如一段挪走、原处另补一段，顺序反了服务器会从挪走前的旧样子上多切出一块。
 * 一批只装一张表的：会互相挤的行都在同一张表里，别让几百条别的东西把它们隔到两批去。
 */
function takeBatch(db: LocalDb, postponed: ReadonlySet<string>): Promise<PushChange[]> {
  return db.transaction("rw", db.rows, db.outbox, async () => {
    const entries = (await db.outbox.toArray())
      .filter((entry) => !entry.blocked && !postponed.has(entry.table))
      .sort((a, b) => (a.editedAt < b.editedAt ? -1 : a.editedAt > b.editedAt ? 1 : 0));
    const batch: PushChange[] = [];
    let chars = 0;
    for (const entry of entries) {
      if (batch.length === PAGE_LIMIT) break;
      if (batch[0] && batch[0].table !== entry.table) continue;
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

const answersEach = (batch: readonly PushChange[], outcomes: readonly PushOutcome[]) =>
  outcomes.length === batch.length &&
  outcomes.every(({ table, id }, index) => table === batch[index]?.table && id === batch[index]?.id);

/** 上一批没收到回执就断了，这次一字不差：沿用编号，服务器就不会再落一次库。 */
async function chooseRequestId(db: LocalDb, batch: readonly PushChange[]): Promise<string> {
  // 内容也要算进去：整理会改内容而不动编辑时刻
  const signature = deriveId(JSON.stringify(batch));
  const last = await db.readState("lastPush");
  if (last?.signature === signature) return last.requestId;
  const requestId = newId();
  await db.writeState("lastPush", { requestId, signature });
  return requestId;
}

/** 按回执收尾。 */
function settlePush(
  db: LocalDb,
  batch: readonly PushChange[],
  response: PushResponse,
  highestBefore: number,
): Promise<Settled> {
  return db.transaction("rw", db.rows, db.outbox, db.state, async () => {
    // 分不清是服务器换了库，还是旧服务器的回执来晚了。照旧回执删掉待传，新库就永远收不到这几条
    if (!(await isSameLedger(db, response, highestBefore))) return "otherLedger";
    const sentAt = new Map(batch.map(({ table, id, editedAt }) => [JSON.stringify([table, id]), editedAt]));
    for (const outcome of response.outcomes) {
      await settleOutcome(db, outcome, sentAt.get(JSON.stringify([outcome.table, outcome.id])));
    }
    // 编号只为「没收到回执」留着。收到了还沿用，服务器升级后也会一直拿到升级前的旧回执
    await db.state.delete("lastPush");
    await noteServerTime(db, response.serverTime);
    const cursor = (await db.readState("cursor")) ?? 0;
    if (cursor > response.latestSeq) {
      // 等回执的时候，另一个标签页已经读到更后面。刚写回的样子可能旧了，退回这份回执的位置重新拉
      await db.writeState("cursor", response.latestSeq);
      return "behindOthers";
    }
    // 读数加上这批落库的条数正好到头：中间没有别人的改动，也没有要回传的整理
    if (cursor + response.appliedCount !== response.latestSeq) return "behindOthers";
    await advanceCursor(db, response.latestSeq);
    return "caughtUp";
  });
}

async function settleOutcome(db: LocalDb, outcome: PushOutcome, sentAt: EditTime | undefined): Promise<void> {
  const key: [string, string] = [outcome.table, outcome.id];
  const waiting = await db.outbox.get(key);
  // 上传途中又改了：回执说的是旧内容，新内容还等着传，都不动
  if (!waiting || waiting.editedAt !== sentAt) return;
  if (outcome.result === "rejected") {
    if (outcome.reason !== "unknown_table") await db.outbox.put({ ...waiting, blocked: true });
    return;
  }
  await db.outbox.delete(key);
  if (outcome.current) await writeServerRow(db, outcome.current);
}

async function pullChanges({ db, request }: SyncContext): Promise<{ pulled: number; hasSwitched: boolean }> {
  let pulled = 0;
  let hasSwitched = false;
  while (true) {
    const since = (await db.readState("cursor")) ?? 0;
    const highestBefore = (await db.readState("highestSeq")) ?? 0;
    const page = pullResponseSchema.parse(await request("/api/sync/pull", { since, limit: PAGE_LIMIT }));
    if (page.hasMore && page.nextSince <= since) throw new BadReplyError("分页没有往前走");
    if (page.nextSince > page.latestSeq) throw new BadReplyError("分页位置跟账本对不上");
    const finished = await db.transaction("rw", db.rows, db.outbox, db.state, async () => {
      // 等的时候读数变了（另一个标签页在拉，或刚放弃了改动）：这一页作废，从新的位置再拉
      if (((await db.readState("cursor")) ?? 0) !== since) return false;
      if (!(await isSameLedger(db, page, highestBefore))) {
        await switchLedger(db, page);
        hasSwitched = true;
        return false;
      }
      for (const row of page.rows) {
        // 本机有没传的改动：先不碰，等推上去由服务器比出先后
        if (await db.outbox.get([row.table, row.id])) continue;
        await writeServerRow(db, row);
        pulled += 1;
      }
      await noteServerTime(db, page.serverTime);
      await advanceCursor(db, page.nextSince);
      return !page.hasMore;
    });
    if (finished) return { pulled, hasSwitched };
  }
}

/** 读到哪了，连同读到过的最大号。放弃改动会把前一个退回 0 从头拉，后一个不退，账本变短才照样看得出来。 */
async function advanceCursor(db: LocalDb, seq: number): Promise<void> {
  await db.writeState("cursor", seq);
  await db.writeState("highestSeq", Math.max(seq, (await db.readState("highestSeq")) ?? 0));
}

/** 还是不是上次那个账本。第一次见就记下来；是同一个，却比发请求之前读到过的还短，就停住。 */
async function isSameLedger(
  db: LocalDb,
  seen: { ledgerId: string; latestSeq: number },
  highestBefore: number,
) {
  const known = await db.readState("ledgerId");
  if (known === undefined) {
    await db.writeState("ledgerId", seen.ledgerId);
    return true;
  }
  if (known !== seen.ledgerId) return false;
  if (seen.latestSeq < highestBefore) throw new LedgerBehindError(highestBefore, seen.latestSeq);
  return true;
}

/** 账本编号变了：自己那个账本恢复来的就两边合并；不认识的，本机有东西会丢就停住等人选。 */
async function switchLedger(
  db: LocalDb,
  seen: { ledgerId: string; formerLedgerIds: string[] },
): Promise<void> {
  const known = (await db.readState("ledgerId")) as string;
  if (!seen.formerLedgerIds.includes(known) && (await hasSyncedRows(db))) throw new LedgerReplacedError();
  await mergeWithServer(db);
  await db.writeState("ledgerId", seen.ledgerId);
}

/** 本机有没有已经传上去过的行。待传的换了账本也还在，不算会丢的。 */
const hasSyncedRows = async (db: LocalDb): Promise<boolean> => {
  const waiting = await db.outbox.toArray();
  const waitingRows = await db.rows.bulkGet(waiting.map(({ table, id }): [string, string] => [table, id]));
  return (await db.rows.count()) > waitingRows.filter((stored) => stored !== undefined).length;
};

/** 从头拉。忘掉账本编号：人已经选过了，下一个见到的就认；账本比以前短也不算出错。 */
async function readFromStart(db: LocalDb): Promise<void> {
  await db.state.delete("ledgerId");
  await db.writeState("cursor", 0);
  await db.writeState("highestSeq", 0);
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
