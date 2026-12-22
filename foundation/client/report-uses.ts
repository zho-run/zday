/** 把本机攒的使用次数报给服务器。只是给月报用的数，发不出去就静静地留着。 */
import { USAGE_BATCH_LIMIT, type UsageReport } from "#core/sync-protocol.ts";
import { readConnection } from "./connection.ts";
import type { LocalDb } from "./local-db.ts";
import { newId } from "./new-id.ts";
import { shellKind } from "./shell-kind.ts";
import type { RunningSync } from "./sync/run-sync.ts";

const SEND_EVERY_MS = 3_600_000;
const REQUEST_TIMEOUT_MS = 30_000;

/** 每次同步成功后顺带发一次（最多每小时一次）。返回值用来停下。 */
export function startReportingUses(
  db: LocalDb,
  sync: Pick<RunningSync, "getState" | "subscribe">,
): () => void {
  let seen: string | null = null;
  return sync.subscribe(() => {
    const { lastSyncedAt } = sync.getState();
    if (lastSyncedAt === seen) return;
    seen = lastSyncedAt;
    void sendPendingUses(db);
  });
}

export async function sendPendingUses(db: LocalDb, now = new Date()): Promise<void> {
  try {
    const batch = await takeBatch(db, now);
    if (!batch) return;
    const { baseUrl, token } = readConnection();
    const response = await fetch(`${baseUrl}/api/usage`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(batch),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    // 令牌不认：改对之后的第一次同步就该发，不用再等一小时
    if (response.status === 401) await db.state.delete("usesSentAt");
    if (response.ok) await dropBatch(db, batch.batchId);
  } catch (error) {
    console.warn("使用次数这次没发出去：", error);
  }
}

/**
 * 拿要发的那一批：上次没发成的原样再发（编号不变，服务器不会算两遍），
 * 没有就把攒着的搬出来。还不到一小时返回 null。
 */
function takeBatch(db: LocalDb, now: Date): Promise<UsageReport | null> {
  return db.transaction("rw", db.state, async () => {
    const sentAt = await db.readState("usesSentAt");
    const elapsed = sentAt === undefined ? SEND_EVERY_MS : now.getTime() - Date.parse(sentAt);
    // 负数是钟往回调过，照发
    if (elapsed >= 0 && elapsed < SEND_EVERY_MS) return null;
    const batch = (await db.readState("usesInFlight")) ?? (await moveUses(db));
    if (batch) await db.writeState("usesSentAt", now.toISOString());
    return batch;
  });
}

/** 把攒着的次数搬进待发的一批。之后新用的照常攒进 `uses`。 */
async function moveUses(db: LocalDb): Promise<UsageReport | null> {
  const uses = Object.entries((await db.readState("uses")) ?? {});
  if (uses.length === 0) return null;
  const deviceId = (await db.readState("deviceId")) ?? newId();
  const batch: UsageReport = {
    batchId: newId(),
    device: `${shellKind()}-${deviceId}`,
    counts: uses.slice(0, USAGE_BATCH_LIMIT).map(([key, count]) => {
      const [day, part, action] = JSON.parse(key) as [string, string, string];
      return { day, part, action, count };
    }),
  };
  await db.writeState("deviceId", deviceId);
  await db.writeState("uses", Object.fromEntries(uses.slice(USAGE_BATCH_LIMIT)));
  await db.writeState("usesInFlight", batch);
  return batch;
}

/** 发成了就扔掉。几个标签页共用一个本机库，别把别人刚搬好的下一批扔了。 */
function dropBatch(db: LocalDb, batchId: string): Promise<void> {
  return db.transaction("rw", db.state, async () => {
    if ((await db.readState("usesInFlight"))?.batchId === batchId) await db.state.delete("usesInFlight");
  });
}
