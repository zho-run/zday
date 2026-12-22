/**
 * 什么时候同步一轮。写入后短防抖、最长等 2 秒；运行中来的触发结束后补跑；
 * 失败后退避重试；每 60 秒兜底看一眼有没有没传完的。不依赖界面，也不认识同步的内容。
 */

export const WRITE_DEBOUNCE_MS = 300;
/**
 * 回前台 / 冷启动的防抖。它只用来合并同一拍里的几路恢复事件（现在接了 visibilitychange 和 online，
 * 套上手机外壳后还会有它自己的），不用来等更多写入。
 *
 * **刻意不取 0**：取 0 会让第二路事件在首轮运行中被 fire() 拦截、记成 rerun，本轮结束后再补跑
 * 一整轮同步——跨太平洋链路上那是白白多花一个来回。50ms 足够合并同一拍，又省下 250ms。
 */
export const RESUME_DEBOUNCE_MS = 50;
export const MAX_WAIT_MS = 2_000;
export const FALLBACK_INTERVAL_MS = 60_000;
export const RETRY_BASE_MS = 1_000;
export const RETRY_MAX_MS = 60_000;

export type SyncReason = "write" | "bump" | "resume" | "reconnect" | "fallback" | "flush" | "startup";

export interface RunCause {
  reason: SyncReason;
  waitMs: number;
}

export interface RunResult {
  ok: boolean;
  retryAfterMs?: number;
}

export type RunOutcome = boolean | RunResult;
export type SyncRun = (meta: RunCause) => Promise<RunOutcome>;

export interface SyncScheduleDeps {
  /** 还有几条没传。 */
  countWaiting: () => Promise<number>;
  now?: () => number;
}

export interface SyncSchedule {
  notifyWrite(): void;
  requestSync(reason: SyncReason): void;
  flushNow(): void;
  setRun(syncRun: SyncRun | null): void;
  dispose(): void;
}

export function runSucceeded(outcome: RunOutcome): boolean {
  return typeof outcome === "boolean" ? outcome : outcome.ok;
}

function normalizeRetryAfterMs(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

export function nextRetryDelayMs(attempt: number, retryAfterMs?: number): number {
  const exponential = Math.min(RETRY_BASE_MS * 2 ** Math.max(0, attempt), RETRY_MAX_MS);
  return Math.max(exponential, normalizeRetryAfterMs(retryAfterMs) ?? 0);
}

export function createSyncSchedule(deps: SyncScheduleDeps): SyncSchedule {
  const now = deps.now ?? (() => Date.now());
  const { countWaiting } = deps;

  let syncRun: SyncRun | null = null;
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  let maxWaitTimer: ReturnType<typeof setTimeout> | null = null;
  let fallbackTimer: ReturnType<typeof setInterval> | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let runningGeneration: number | null = null;
  let rerunGeneration: number | null = null;
  let pendingSince: number | null = null;
  let pendingReason: SyncReason | null = null;
  let retryNeeded = false;
  let retryAttempt = 0;
  let retrySince: number | null = null;
  let retryNotBefore: number | null = null;
  // 当前退避窗口是不是服务端 Retry-After 定的：那是服务端在喊停，网络恢复的信号也不该穿过它。
  let retryWindowFromServer = false;
  let retryReason: SyncReason = "write";
  let retryFlushAttempted = false;
  let runGenerationId = 0;
  let flushCheckGeneration: number | null = null;

  function clearPendingTimers(): void {
    if (debounceTimer) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    if (maxWaitTimer) {
      clearTimeout(maxWaitTimer);
      maxWaitTimer = null;
    }
  }

  function clearRetryTimer(): void {
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
  }

  function resetRetryState(): void {
    clearRetryTimer();
    retryNeeded = false;
    retryAttempt = 0;
    retrySince = null;
    retryNotBefore = null;
    retryWindowFromServer = false;
    retryFlushAttempted = false;
  }

  function arrange(reason: SyncReason): void {
    if (pendingSince === null) pendingSince = now();
    pendingReason ??= reason;
    if (!syncRun) return; // bootstrap/关闭期：只留脏标记，setRun 时兑现
    // resume=用户回到前台，破例穿过退避窗口；reconnect=SSE 刚连通、网络恢复的实证，穿过自家指数退避
    //（不穿服务端 Retry-After）——否则断网期间退避已拉到 60s，网络回来后还要白等一整个窗口。
    // 其余触发不提前打失败中的服务器。
    const bypassesBackoff = reason === "resume" || (reason === "reconnect" && !retryWindowFromServer);
    if (!bypassesBackoff && retryNeeded && retryNotBefore !== null && now() < retryNotBefore) return;
    clearRetryTimer();
    if (debounceTimer) clearTimeout(debounceTimer);
    // 恢复类触发要快（用户正盯着看），写入类维持长防抖（等更多写入攒批）。
    const debounceMs = reason === "resume" || reason === "startup" ? RESUME_DEBOUNCE_MS : WRITE_DEBOUNCE_MS;
    debounceTimer = setTimeout(fire, debounceMs);
    if (!maxWaitTimer) {
      maxWaitTimer = setTimeout(fire, MAX_WAIT_MS);
    }
  }

  function armRetry(retryAfterMs?: number): void {
    clearRetryTimer();
    if (!syncRun || !retryNeeded) return;
    const delayMs = nextRetryDelayMs(retryAttempt, retryAfterMs);
    retryWindowFromServer = delayMs > nextRetryDelayMs(retryAttempt);
    retryAttempt += 1;
    retryNotBefore = now() + delayMs;
    retryTimer = setTimeout(() => {
      retryTimer = null;
      if (!syncRun || !retryNeeded) return;
      retryNotBefore = null;
      if (pendingSince === null) pendingSince = retrySince ?? now();
      pendingReason ??= retryReason;
      fire();
    }, delayMs);
  }

  function fire(): void {
    clearPendingTimers();
    if (!syncRun) return;
    const runGeneration = runGenerationId;
    if (runningGeneration === runGeneration) {
      // 运行中被拦截：保留 pendingSince/pendingReason，结束后补跑时 waitMs 如实
      rerunGeneration = runGeneration;
      return;
    }
    runningGeneration = runGeneration;
    const meta: RunCause = {
      reason: pendingReason ?? "write",
      waitMs: pendingSince === null ? 0 : Math.max(0, now() - pendingSince),
    };
    const startRun = syncRun;
    pendingSince = null;
    pendingReason = null;
    void startRun(meta)
      .catch((): RunOutcome => false)
      .then((outcome) => {
        const stillCurrent = syncRun === startRun && runGenerationId === runGeneration;
        if (runningGeneration === runGeneration) runningGeneration = null;
        if (stillCurrent) {
          if (runSucceeded(outcome)) {
            resetRetryState();
          } else {
            const result = typeof outcome === "boolean" ? null : outcome;
            retryNeeded = true;
            retrySince ??= now();
            retryReason = meta.reason;
            retryFlushAttempted = meta.reason === "flush";
            armRetry(result?.retryAfterMs);
            // 运行途中定下的防抖还没到点：它不看退避，到点就会穿过去。改走下面的补跑，按退避的规矩重新安排
            if (debounceTimer || maxWaitTimer) {
              clearPendingTimers();
              rerunGeneration = runGeneration;
            }
          }
        }
        if (stillCurrent && rerunGeneration === runGeneration) {
          rerunGeneration = null;
          const reason = pendingReason ?? "write";
          if (reason === "flush") {
            forceFlush();
          } else {
            arrange(reason);
          }
        }
      });
  }

  function kickIfUnsynced(reason: SyncReason): void {
    if (retryNeeded && syncRun) {
      arrange(reason);
      return;
    }
    const generation = runGenerationId;
    const expectedRun = syncRun;
    void countWaiting()
      .then((count) => {
        if (
          runGenerationId === generation &&
          syncRun === expectedRun &&
          (count > 0 || retryNeeded) &&
          syncRun
        ) {
          arrange(reason);
        }
      })
      .catch(() => undefined);
  }

  function forceFlush(): void {
    if (pendingSince === null) pendingSince = retrySince ?? now();
    pendingReason = "flush";
    if (retryNeeded && retryNotBefore !== null && now() < retryNotBefore) {
      if (retryFlushAttempted) return;
      retryFlushAttempted = true;
    }
    clearRetryTimer();
    retryNotBefore = null;
    if (runningGeneration === runGenerationId) {
      rerunGeneration = runGenerationId;
      return;
    }
    fire();
  }

  return {
    notifyWrite() {
      arrange("write");
    },
    requestSync(reason) {
      arrange(reason);
    },
    flushNow() {
      if (!syncRun) return;
      if (pendingSince !== null || debounceTimer || maxWaitTimer || retryNeeded) {
        forceFlush();
        return;
      }
      const generation = runGenerationId;
      if (flushCheckGeneration === generation) return;
      flushCheckGeneration = generation;
      void countWaiting()
        .then((count) => {
          if (count > 0 && syncRun && runGenerationId === generation) forceFlush();
        })
        .catch(() => undefined)
        .finally(() => {
          if (flushCheckGeneration === generation) flushCheckGeneration = null;
        });
    },
    setRun(next) {
      runGenerationId += 1;
      flushCheckGeneration = null;
      runningGeneration = null;
      rerunGeneration = null;
      syncRun = next;
      if (!next) {
        clearPendingTimers();
        resetRetryState();
        if (fallbackTimer) {
          clearInterval(fallbackTimer);
          fallbackTimer = null;
        }
        return;
      }
      if (!fallbackTimer) {
        fallbackTimer = setInterval(() => {
          kickIfUnsynced("fallback");
        }, FALLBACK_INTERVAL_MS);
      }
      if (pendingSince !== null) {
        arrange(pendingReason ?? "startup");
      } else {
        kickIfUnsynced("startup");
      }
    },
    dispose() {
      runGenerationId += 1;
      flushCheckGeneration = null;
      syncRun = null;
      clearPendingTimers();
      resetRetryState();
      if (fallbackTimer) {
        clearInterval(fallbackTimer);
        fallbackTimer = null;
      }
      runningGeneration = null;
      rerunGeneration = null;
      pendingSince = null;
      pendingReason = null;
    },
  };
}
