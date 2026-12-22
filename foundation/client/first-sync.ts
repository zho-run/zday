import { useLiveQuery } from "dexie-react-hooks";
import { useContext, useSyncExternalStore } from "react";
import { onConnectionChange, readConnection } from "./connection.ts";
import { useLocalDb } from "./rows.ts";
import { RunningSyncContext } from "./sync/run-sync.ts";

/**
 * 这台设备上的「空」能不能当真：
 * ready 能（取到过记录，或根本不同步）；noToken 还没填过令牌；
 * fetching 正在取第一遍；stalled 第一遍还没取到、眼下也没在取。
 */
export type FirstSync = "ready" | "noToken" | "fetching" | "stalled";

/** 读出来之前是 undefined。 */
export function useFirstSync(): FirstSync | undefined {
  const db = useLocalDb();
  const sync = useContext(RunningSyncContext);
  const phase = useSyncExternalStore(sync?.subscribe ?? neverChanges, () => sync?.getState().phase);
  const token = useSyncExternalStore(onConnectionChange, () => readConnection().token);
  const hasSynced = useLiveQuery(async () => (await db.readState("syncedOnce")) === true, [db]);
  if (!sync) return "ready";
  if (hasSynced === undefined) return undefined;
  if (hasSynced) return "ready";
  if (token === "") return "noToken";
  return phase === "idle" || phase === "syncing" ? "fetching" : "stalled";
}

const neverChanges = () => () => undefined;
