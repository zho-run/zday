import { liveQuery } from "dexie";
import { createContext, useContext, useSyncExternalStore } from "react";
import { ZodError } from "zod";
import { type LedgerNotice, ledgerNoticeSchema } from "#core/sync-protocol.ts";
import { onConnectionChange, readConnection } from "../connection.ts";
import type { LocalDb } from "../local-db.ts";
import { shellKind } from "../shell-kind.ts";
import { createServerRequests, RefusedError, ServerFailedError, UnreachableError } from "./request.ts";
import { createSyncSchedule, type RunCause, type RunResult } from "./schedule.ts";
import { createLedgerStream } from "./stream.ts";
import {
  BadReplyError,
  countOutbox,
  LedgerBehindError,
  LedgerReplacedError,
  mergeWithServer,
  replaceWithServer,
  type SyncRequest,
  syncOnce,
} from "./sync-once.ts";

type StoppedPhase = "refused" | "behind" | "replaced" | "unconfigured";

export interface SyncState {
  /**
   * offline：没连上；failed：连上了但没同步成，原因在 failure。这两种会自己再试。
   * refused：令牌不对；behind：服务器的账本比本机读过的还短；replaced：服务器换了一份不相干的数据；
   * unconfigured：外壳里还没填服务器地址。这四种停下等人。
   */
  phase: "idle" | "syncing" | "offline" | "failed" | StoppedPhase;
  failure: string | null;
  /** 排查用的原话，只在 failed 时看，摆在设置页的小字里。 */
  detail?: string;
  waiting: number;
  blocked: number;
  lastSyncedAt: string | null;
}

export interface RunningSync {
  getState(): SyncState;
  subscribe(listener: () => void): () => void;
  /** 现在就同步一轮，停下等人的也重新开始。 */
  restart(): void;
  /** 停在 behind 或 replaced 时用：本机的行全部重新传一遍，两边合并，然后接着同步。 */
  realign(): Promise<void>;
  /** 停在 replaced 时用：不要本机的，换成服务器上的。没传上去的还是会传。 */
  takeServerData(): Promise<void>;
  stop(): void;
}

/** 让这个本机库跟服务器保持一致，直到 stop。 */
export function startSync(db: LocalDb): RunningSync {
  let state: SyncState = { phase: "idle", failure: null, waiting: 0, blocked: 0, lastSyncedAt: null };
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
    // 要正好相等。本机的数更大，说明账本变短了，得走一遍同步才报得出来
    (await db.readState("cursor")) === notice.latestSeq;

  const run = async ({ reason }: RunCause): Promise<RunResult> => {
    if ((reason === "bump" || reason === "reconnect") && (await isCaughtUp())) {
      setState({ phase: "idle", lastSyncedAt: new Date().toISOString() });
      return { ok: true };
    }
    const used = requests;
    const request: SyncRequest = async (path, body) => {
      const reply = await used.request(path, body);
      // 等的时候连接改过了：旧服务器迟到的回应不能写进本机
      if (used !== requests) throw new Error("连接改过了，这份回应作废");
      return reply;
    };
    setState({ phase: "syncing" });
    try {
      await syncOnce({ db, request });
      setState({ phase: "idle", lastSyncedAt: new Date().toISOString() });
      return { ok: true };
    } catch (error) {
      // 等的时候连接改过了：旧令牌迟到的「不认」不能把新连接也停掉
      if (used !== requests) return { ok: false };
      if (error instanceof RefusedError) return waitForPerson("refused");
      if (error instanceof LedgerBehindError) return waitForPerson("behind");
      if (error instanceof LedgerReplacedError) return waitForPerson("replaced");
      if (error instanceof UnreachableError) {
        setState({ phase: "offline" });
        return { ok: false };
      }
      console.error("同步出错：", error);
      setState({
        phase: "failed",
        failure: describeFailure(error),
        detail: error instanceof Error ? error.message : String(error),
      });
      return { ok: false, retryAfterMs: error instanceof ServerFailedError ? error.retryAfterMs : undefined };
    }
  };

  const waitForPerson = (phase: StoppedPhase): RunResult => {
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
    const connection = readConnection();
    requests = createServerRequests(connection);
    // 外壳里的页面不是从服务器上打开的，没填地址就无处可连，一直试只会一直报错
    if (connection.baseUrl === "" && shellKind() !== "web") {
      waitForPerson("unconfigured");
      return;
    }
    schedule.setRun(run);
    reconnect();
  };

  const outbox = liveQuery(() => countOutbox(db)).subscribe((counts) => {
    setState(counts);
    if (counts.waiting > 0) schedule.notifyWrite();
  });

  const isStopped = () => ["refused", "behind", "replaced", "unconfigured"].includes(state.phase);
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
    realign: async () => {
      await mergeWithServer(db);
      restart();
    },
    takeServerData: async () => {
      await replaceWithServer(db);
      restart();
    },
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

function describeFailure(error: unknown): string {
  if (error instanceof ServerFailedError) {
    // 404 多半是地址填错了，下一步跟服务器坏了不一样
    return error.status === 404
      ? "这个地址上没有找到服务，去设置里看看服务器地址"
      : "服务器出了点问题，一直这样就去看看服务器";
  }
  if (error instanceof BadReplyError || error instanceof ZodError) {
    return "服务器的回应看不懂，把服务器和这台设备都更新到新版";
  }
  return "本机的数据读写不了，可能是空间满了，腾点地方再打开";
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
