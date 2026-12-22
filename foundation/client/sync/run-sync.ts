import { liveQuery } from "dexie";
import { createContext, useContext, useSyncExternalStore } from "react";
import { type LedgerNotice, ledgerNoticeSchema } from "#core/sync-protocol.ts";
import { onConnectionChange, readConnection } from "../connection.ts";
import type { LocalDb } from "../local-db.ts";
import { createServerRequests, RefusedError, UnreachableError } from "./request.ts";
import { createSyncSchedule, type RunCause, type RunResult } from "./schedule.ts";
import { createLedgerStream } from "./stream.ts";
import { countOutbox, LedgerBehindError, syncOnce } from "./sync-once.ts";

export interface SyncState {
  /** refused：令牌不对；behind：服务器的账本比本机读过的还短。这两种都停下等人。 */
  phase: "idle" | "syncing" | "offline" | "refused" | "behind";
  waiting: number;
  blocked: number;
  lastSyncedAt: string | null;
}

export interface RunningSync {
  getState(): SyncState;
  subscribe(listener: () => void): () => void;
  /** 现在就同步一轮，停下等人的也重新开始。 */
  restart(): void;
  stop(): void;
}

/** 让这个本机库跟服务器保持一致，直到 stop。 */
export function startSync(db: LocalDb): RunningSync {
  let state: SyncState = { phase: "idle", waiting: 0, blocked: 0, lastSyncedAt: null };
  const listeners = new Set<() => void>();
  const setState = (change: Partial<SyncState>) => {
    state = { ...state, ...change };
    for (const listener of listeners) listener();
  };

  let requests = createServerRequests(readConnection());
  let notice: LedgerNotice | null = null;

  const schedule = createSyncSchedule({
    // 实时通道没连上时听不到别处的改动，就当总有事要做，让兜底的那一下去拉
    countWaiting: async () =>
      stream.getConnectionState() === "connected" ? (await countOutbox(db)).waiting : 1,
  });
  const stream = createLedgerStream({
    open: async (signal) => {
      const used = requests;
      try {
        return await used.openStream(signal);
      } catch (error) {
        if (error instanceof RefusedError && used === requests) waitForPerson("refused");
        throw error;
      }
    },
    onMessage: ({ event, data }) => {
      notice = ledgerNoticeSchema.parse(JSON.parse(data));
      schedule.requestSync(event === "hello" ? "reconnect" : "bump");
    },
    onStateChange: () => undefined,
  });

  /** 刚连上时的问候、自己传完后的「有动静」，说的多半是已经读到的，不用再问一遍。 */
  const isCaughtUp = async () =>
    notice !== null &&
    (await countOutbox(db)).waiting === 0 &&
    (await db.readState("ledgerId")) === notice.ledgerId &&
    ((await db.readState("cursor")) ?? 0) >= notice.latestSeq;

  const run = async ({ reason }: RunCause): Promise<RunResult> => {
    if ((reason === "bump" || reason === "reconnect") && (await isCaughtUp())) {
      setState({ phase: "idle", lastSyncedAt: new Date().toISOString() });
      return { ok: true };
    }
    const used = requests;
    setState({ phase: "syncing" });
    try {
      await syncOnce({ db, request: used.request });
      setState({ phase: "idle", lastSyncedAt: new Date().toISOString() });
      return { ok: true };
    } catch (error) {
      // 等的时候连接改过了：旧令牌迟到的「不认」不能把新连接也停掉
      if (used !== requests) return { ok: false };
      if (error instanceof RefusedError) return waitForPerson("refused");
      if (error instanceof LedgerBehindError) return waitForPerson("behind");
      if (!(error instanceof UnreachableError)) console.error("同步出错：", error);
      setState({ phase: "offline" });
      return { ok: false, retryAfterMs: error instanceof UnreachableError ? error.retryAfterMs : undefined };
    }
  };

  const waitForPerson = (phase: "refused" | "behind"): RunResult => {
    schedule.setRun(null);
    stream.stop();
    setState({ phase });
    return { ok: true };
  };

  const reconnect = () => {
    stream.stop();
    stream.start();
    schedule.requestSync("resume");
  };
  const restart = () => {
    requests = createServerRequests(readConnection());
    schedule.setRun(run);
    reconnect();
  };

  const outbox = liveQuery(() => countOutbox(db)).subscribe((counts) => {
    setState(counts);
    if (counts.waiting > 0) schedule.notifyWrite();
  });

  const isStopped = () => state.phase === "refused" || state.phase === "behind";
  const onVisibilityChange = () => {
    if (document.visibilityState === "hidden") schedule.flushNow();
    else onBack();
  };
  /** 回到前台或网络回来：手机可能悄悄断过，通道重连，数据也拉一遍。 */
  const onBack = () => {
    if (!isStopped()) reconnect();
  };
  document.addEventListener("visibilitychange", onVisibilityChange);
  window.addEventListener("online", onBack);
  const stopConnectionListener = onConnectionChange(restart);
  restart();

  return {
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    restart,
    stop: () => {
      outbox.unsubscribe();
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("online", onBack);
      stopConnectionListener();
      stream.stop();
      schedule.dispose();
    },
  };
}

export const RunningSyncContext = createContext<RunningSync | null>(null);

export function useRunningSync(): RunningSync {
  const sync = useContext(RunningSyncContext);
  if (!sync) throw new Error("外面没有 RunningSyncContext");
  return sync;
}

export function useSyncState(): SyncState {
  const sync = useRunningSync();
  return useSyncExternalStore(sync.subscribe, sync.getState);
}
