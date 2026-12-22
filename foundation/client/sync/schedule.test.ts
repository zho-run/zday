import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createSyncSchedule,
  FALLBACK_INTERVAL_MS,
  MAX_WAIT_MS,
  nextRetryDelayMs,
  RESUME_DEBOUNCE_MS,
  RETRY_BASE_MS,
  RETRY_MAX_MS,
  type RunCause,
  WRITE_DEBOUNCE_MS,
} from "./schedule.ts";

/** 第几次是因为什么跑的。 */
const causeOf = (run: { mock: { calls: unknown[][] } }, index: number) =>
  run.mock.calls.at(index)?.[0] as RunCause;

describe("什么时候同步", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("防抖合并连续写入为一次执行，waitMs 从首次写入起算", async () => {
    const calls: RunCause[] = [];
    const schedule = createSyncSchedule({ countWaiting: async () => 0 });
    schedule.setRun(async (meta) => {
      calls.push(meta);
      return true;
    });
    await vi.advanceTimersByTimeAsync(0); // 消化 setRun 的 startup 检查（count=0 不 kick）
    schedule.notifyWrite();
    await vi.advanceTimersByTimeAsync(100);
    schedule.notifyWrite();
    await vi.advanceTimersByTimeAsync(100);
    schedule.notifyWrite();
    await vi.advanceTimersByTimeAsync(WRITE_DEBOUNCE_MS - 1);
    expect(calls).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.reason).toBe("write");
    expect(calls[0]?.waitMs).toBe(200 + WRITE_DEBOUNCE_MS);
    schedule.dispose();
  });

  it("运行途中写入、这一轮又失败：不穿过退避，到点一起补上", async () => {
    let finish: (ok: boolean) => void = () => undefined;
    const syncRun = vi.fn(() => new Promise<boolean>((resolve) => (finish = resolve)));
    const schedule = createSyncSchedule({ countWaiting: async () => 0 });
    schedule.setRun(syncRun);
    schedule.requestSync("resume");
    await vi.advanceTimersByTimeAsync(RESUME_DEBOUNCE_MS);
    schedule.notifyWrite();
    finish(false);
    await vi.advanceTimersByTimeAsync(RETRY_BASE_MS - 1);
    expect(syncRun).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(syncRun).toHaveBeenCalledTimes(2);
    schedule.dispose();
  });

  it("max-wait 硬上限：持续写入不无限顺延，2s 必发", async () => {
    const syncRun = vi.fn(async () => true);
    const schedule = createSyncSchedule({ countWaiting: async () => 0 });
    schedule.setRun(syncRun);
    await vi.advanceTimersByTimeAsync(0);

    schedule.notifyWrite();
    // 每 200ms 写一次，共 12 次（2400ms），每次都刷新 300ms 防抖窗口，防抖本身永不到点。
    for (let i = 0; i < 11; i++) {
      await vi.advanceTimersByTimeAsync(200);
      schedule.notifyWrite();
    }
    // 首次写入发生在 t=1000，max-wait=2000ms，故应在 t=3000（即首次写入后 2000ms）触发。
    // 循环已推进 11*200=2200ms，此时刻已过 max-wait 边界，syncRun 应恰好调用过 1 次。
    expect(syncRun).toHaveBeenCalledTimes(1);
    expect(causeOf(syncRun, 0).reason).toBe("write");
    expect(causeOf(syncRun, 0).waitMs).toBe(MAX_WAIT_MS);

    schedule.dispose();
  });

  it("无 syncRun 只记脏不设 timer，setRun 时兑现（reason=write, waitMs 如实）", async () => {
    const schedule = createSyncSchedule({ countWaiting: async () => 0 });
    schedule.notifyWrite();
    await vi.advanceTimersByTimeAsync(5_000);

    const syncRun = vi.fn(async () => true);
    schedule.setRun(syncRun);
    expect(syncRun).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(WRITE_DEBOUNCE_MS);

    expect(syncRun).toHaveBeenCalledTimes(1);
    expect(causeOf(syncRun, 0).reason).toBe("write");
    expect(causeOf(syncRun, 0).waitMs).toBeGreaterThanOrEqual(5_000);

    schedule.dispose();
  });

  it("setRun 时 没传完的>0 触发 startup kick", async () => {
    const schedule = createSyncSchedule({ countWaiting: async () => 3 });
    const syncRun = vi.fn(async () => true);
    schedule.setRun(syncRun);
    await vi.advanceTimersByTimeAsync(0); // 消化 countWaiting 的 promise resolve
    await vi.advanceTimersByTimeAsync(WRITE_DEBOUNCE_MS);

    expect(syncRun).toHaveBeenCalledTimes(1);
    expect(causeOf(syncRun, 0).reason).toBe("startup");

    schedule.dispose();
  });

  it("setRun 时 没传完的==0 且无脏标记则不跑", async () => {
    const schedule = createSyncSchedule({ countWaiting: async () => 0 });
    const syncRun = vi.fn(async () => true);
    schedule.setRun(syncRun);
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(MAX_WAIT_MS + FALLBACK_INTERVAL_MS);

    expect(syncRun).not.toHaveBeenCalled();

    schedule.dispose();
  });

  it("运行中到点的触发不丢弃，本轮结束后自动补跑", async () => {
    let resolveRun!: (v: boolean) => void;
    const gate = new Promise<boolean>((resolve) => {
      resolveRun = resolve;
    });
    const calls: RunCause[] = [];
    let callCount = 0;
    const syncRun = vi.fn(async (meta: RunCause) => {
      callCount += 1;
      calls.push(meta);
      if (callCount === 1) return gate;
      return true;
    });

    const schedule = createSyncSchedule({ countWaiting: async () => 0 });
    schedule.setRun(syncRun);
    await vi.advanceTimersByTimeAsync(0);

    schedule.notifyWrite();
    await vi.advanceTimersByTimeAsync(WRITE_DEBOUNCE_MS);
    expect(syncRun).toHaveBeenCalledTimes(1); // 首轮已开始运行，挂在 gate 上

    // 运行中再次写入，防抖窗到点时应撞上 running，不能立刻触发第二轮
    schedule.notifyWrite();
    await vi.advanceTimersByTimeAsync(WRITE_DEBOUNCE_MS);
    expect(syncRun).toHaveBeenCalledTimes(1);

    // resolve 首轮后应自动补跑第二轮
    resolveRun(true);
    await vi.advanceTimersByTimeAsync(0); // 让首轮 promise 链 (.then) 结算
    await vi.advanceTimersByTimeAsync(WRITE_DEBOUNCE_MS);

    expect(syncRun).toHaveBeenCalledTimes(2);
    expect(calls[1]?.reason).toBe("write");

    schedule.dispose();
  });

  it("执行失败后按上限指数退避，成功后复位", async () => {
    const syncRun = vi
      .fn()
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);
    const schedule = createSyncSchedule({ countWaiting: async () => 0 });
    schedule.setRun(syncRun);
    await vi.advanceTimersByTimeAsync(0);

    schedule.notifyWrite();
    await vi.advanceTimersByTimeAsync(WRITE_DEBOUNCE_MS);
    expect(syncRun).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(RETRY_BASE_MS - 1);
    expect(syncRun).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(syncRun).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(RETRY_BASE_MS * 2);
    expect(syncRun).toHaveBeenCalledTimes(3);

    schedule.requestSync("bump");
    await vi.advanceTimersByTimeAsync(WRITE_DEBOUNCE_MS);
    expect(syncRun).toHaveBeenCalledTimes(4);
    await vi.advanceTimersByTimeAsync(RETRY_BASE_MS);
    expect(syncRun).toHaveBeenCalledTimes(5);

    schedule.dispose();
  });

  it("失败结果尊重 retryAfterMs，且 pull-only（没传完的=0）也会重试", async () => {
    const syncRun = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, retryAfterMs: 12_000 })
      .mockResolvedValueOnce(true);
    const schedule = createSyncSchedule({ countWaiting: async () => 0 });
    schedule.setRun(syncRun);
    await vi.advanceTimersByTimeAsync(0);

    schedule.requestSync("bump");
    await vi.advanceTimersByTimeAsync(WRITE_DEBOUNCE_MS);
    expect(syncRun).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(11_999);
    expect(syncRun).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(syncRun).toHaveBeenCalledTimes(2);
    expect(causeOf(syncRun, 1).reason).toBe("bump");

    schedule.dispose();
  });

  it("Retry-After 窗口内的 fallback/reconnect 不提前请求，hidden flush 可破例一次", async () => {
    const syncRun = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, retryAfterMs: 90_000 })
      .mockResolvedValueOnce({ ok: false, retryAfterMs: 90_000 })
      .mockResolvedValueOnce(true);
    const schedule = createSyncSchedule({ countWaiting: async () => 0 });
    schedule.setRun(syncRun);
    await vi.advanceTimersByTimeAsync(0);

    schedule.requestSync("bump");
    await vi.advanceTimersByTimeAsync(WRITE_DEBOUNCE_MS);
    expect(syncRun).toHaveBeenCalledTimes(1);

    schedule.requestSync("reconnect");
    await vi.advanceTimersByTimeAsync(FALLBACK_INTERVAL_MS);
    expect(syncRun).toHaveBeenCalledTimes(1);

    schedule.flushNow();
    expect(syncRun).toHaveBeenCalledTimes(2);
    expect(causeOf(syncRun, 1).reason).toBe("flush");

    schedule.flushNow();
    await vi.advanceTimersByTimeAsync(0);
    expect(syncRun).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(90_000);
    expect(syncRun).toHaveBeenCalledTimes(3);

    schedule.dispose();
  });

  it("退避窗口内 resume 破例安排同步（用户打开 app 优先于退避等待）", async () => {
    const syncRun = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, retryAfterMs: 90_000 })
      .mockResolvedValueOnce(true);
    const schedule = createSyncSchedule({ countWaiting: async () => 0 });
    schedule.setRun(syncRun);
    await vi.advanceTimersByTimeAsync(0);

    schedule.requestSync("bump");
    await vi.advanceTimersByTimeAsync(WRITE_DEBOUNCE_MS);
    expect(syncRun).toHaveBeenCalledTimes(1);

    schedule.requestSync("resume");
    await vi.advanceTimersByTimeAsync(WRITE_DEBOUNCE_MS);
    expect(syncRun).toHaveBeenCalledTimes(2);
    expect(causeOf(syncRun, 1).reason).toBe("resume");

    schedule.dispose();
  });

  it("自家指数退避窗口内 reconnect 破例安排同步（网络恢复的实证不该陪退避干等）", async () => {
    const syncRun = vi.fn().mockResolvedValue(false);
    const schedule = createSyncSchedule({ countWaiting: async () => 0 });
    schedule.setRun(syncRun);
    await vi.advanceTimersByTimeAsync(0);

    // 连败把退避拉长到 4s 窗口
    schedule.requestSync("bump");
    await vi.advanceTimersByTimeAsync(WRITE_DEBOUNCE_MS);
    await vi.advanceTimersByTimeAsync(RETRY_BASE_MS);
    await vi.advanceTimersByTimeAsync(RETRY_BASE_MS * 2);
    expect(syncRun).toHaveBeenCalledTimes(3);

    syncRun.mockResolvedValueOnce(true);
    schedule.requestSync("reconnect");
    await vi.advanceTimersByTimeAsync(WRITE_DEBOUNCE_MS);
    expect(syncRun).toHaveBeenCalledTimes(4);
    expect(causeOf(syncRun, 3).reason).toBe("reconnect");

    schedule.dispose();
  });

  it("syncRun reject 也进入退避重试", async () => {
    const syncRun = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(true);
    const schedule = createSyncSchedule({ countWaiting: async () => 0 });
    schedule.setRun(syncRun);
    await vi.advanceTimersByTimeAsync(0);

    schedule.requestSync("bump");
    await vi.advanceTimersByTimeAsync(WRITE_DEBOUNCE_MS + RETRY_BASE_MS);

    expect(syncRun).toHaveBeenCalledTimes(2);
    schedule.dispose();
  });

  it("兜底周期：没传完的>0 每 60s 推一轮；==0 不推", async () => {
    let 没传完的Count = 0;
    const syncRun = vi.fn(async () => true);
    const schedule = createSyncSchedule({ countWaiting: async () => 没传完的Count });
    schedule.setRun(syncRun);
    await vi.advanceTimersByTimeAsync(0);
    expect(syncRun).not.toHaveBeenCalled();

    // 第一个兜底周期：没传完的==0，不应推动
    await vi.advanceTimersByTimeAsync(FALLBACK_INTERVAL_MS);
    expect(syncRun).not.toHaveBeenCalled();

    // 第二个兜底周期：没传完的>0，应推一轮 fallback
    没传完的Count = 2;
    await vi.advanceTimersByTimeAsync(FALLBACK_INTERVAL_MS);
    await vi.advanceTimersByTimeAsync(WRITE_DEBOUNCE_MS);

    expect(syncRun).toHaveBeenCalledTimes(1);
    expect(causeOf(syncRun, 0).reason).toBe("fallback");

    schedule.dispose();
  });

  it("flushNow 跳过防抖立即执行；无 pending/outbox/retry 时为 no-op", async () => {
    const syncRun = vi.fn(async () => true);
    const schedule = createSyncSchedule({ countWaiting: async () => 0 });
    schedule.setRun(syncRun);
    await vi.advanceTimersByTimeAsync(0);

    // 无 pending 时 flushNow 是 no-op
    schedule.flushNow();
    await vi.advanceTimersByTimeAsync(0);
    expect(syncRun).not.toHaveBeenCalled();

    // 有 pending 时 flushNow 立即执行，不等待防抖窗口，reason 标记为 flush
    schedule.notifyWrite();
    schedule.flushNow();
    expect(syncRun).toHaveBeenCalledTimes(1);
    expect(causeOf(syncRun, 0).reason).toBe("flush");

    schedule.dispose();
  });

  it("flushNow 会检查真实 outbox，即使没有 schedule pending 也立即执行", async () => {
    const syncRun = vi.fn(async () => true);
    const schedule = createSyncSchedule({ countWaiting: async () => 2 });
    schedule.setRun(syncRun);
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(WRITE_DEBOUNCE_MS);
    syncRun.mockClear();

    schedule.flushNow();
    await vi.advanceTimersByTimeAsync(0);

    expect(syncRun).toHaveBeenCalledTimes(1);
    expect(causeOf(syncRun, 0).reason).toBe("flush");
    schedule.dispose();
  });

  it("连续 hidden/pagehide 只共享一次 outbox 预检并执行一轮 flush", async () => {
    let resolveFlushCheck!: (count: number) => void;
    const flushCheck = new Promise<number>((resolve) => {
      resolveFlushCheck = resolve;
    });
    const countWaiting = vi
      .fn<() => Promise<number>>()
      .mockResolvedValueOnce(0)
      .mockReturnValueOnce(flushCheck);
    const syncRun = vi.fn(async () => true);
    const schedule = createSyncSchedule({ countWaiting });
    schedule.setRun(syncRun);
    await vi.advanceTimersByTimeAsync(0);

    schedule.flushNow();
    schedule.flushNow();
    expect(countWaiting).toHaveBeenCalledTimes(2);

    resolveFlushCheck(1);
    await vi.advanceTimersByTimeAsync(0);

    expect(syncRun).toHaveBeenCalledTimes(1);
    expect(causeOf(syncRun, 0).reason).toBe("flush");
    schedule.dispose();
  });

  it("flushNow 在 running 中发现新 outbox 时安排结束后补跑", async () => {
    let resolveRun!: (v: boolean) => void;
    const gate = new Promise<boolean>((resolve) => {
      resolveRun = resolve;
    });
    let callCount = 0;
    const syncRun = vi.fn(async () => {
      callCount += 1;
      if (callCount === 1) return gate;
      return true;
    });
    let 没传完的Count = 0;
    const schedule = createSyncSchedule({ countWaiting: async () => 没传完的Count });
    schedule.setRun(syncRun);
    await vi.advanceTimersByTimeAsync(0);

    schedule.notifyWrite();
    schedule.flushNow();
    expect(syncRun).toHaveBeenCalledTimes(1);

    没传完的Count = 1;
    schedule.flushNow();
    await vi.advanceTimersByTimeAsync(0);
    expect(syncRun).toHaveBeenCalledTimes(1);

    resolveRun(true);
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(WRITE_DEBOUNCE_MS);
    expect(syncRun).toHaveBeenCalledTimes(2);
    expect(causeOf(syncRun, 1).reason).toBe("flush");
    schedule.dispose();
  });

  it("flushNow 会兑现已到期的 retry-needed", async () => {
    const syncRun = vi.fn().mockResolvedValueOnce({ ok: false, retryAfterMs: 0 }).mockResolvedValueOnce(true);
    const schedule = createSyncSchedule({ countWaiting: async () => 0 });
    schedule.setRun(syncRun);
    await vi.advanceTimersByTimeAsync(0);

    schedule.requestSync("bump");
    await vi.advanceTimersByTimeAsync(WRITE_DEBOUNCE_MS);
    await vi.advanceTimersByTimeAsync(RETRY_BASE_MS);
    schedule.flushNow();
    expect(syncRun).toHaveBeenCalledTimes(2);

    schedule.dispose();
  });

  it("requestSync 透传 reason（bump/resume/reconnect）", async () => {
    const syncRun = vi.fn(async () => true);
    const schedule = createSyncSchedule({ countWaiting: async () => 0 });
    schedule.setRun(syncRun);
    await vi.advanceTimersByTimeAsync(0);

    schedule.requestSync("bump");
    await vi.advanceTimersByTimeAsync(WRITE_DEBOUNCE_MS);
    expect(syncRun).toHaveBeenCalledTimes(1);
    expect(causeOf(syncRun, 0).reason).toBe("bump");

    schedule.requestSync("resume");
    await vi.advanceTimersByTimeAsync(WRITE_DEBOUNCE_MS);
    expect(syncRun).toHaveBeenCalledTimes(2);
    expect(causeOf(syncRun, 1).reason).toBe("resume");

    schedule.requestSync("reconnect");
    await vi.advanceTimersByTimeAsync(WRITE_DEBOUNCE_MS);
    expect(syncRun).toHaveBeenCalledTimes(3);
    expect(causeOf(syncRun, 2).reason).toBe("reconnect");

    schedule.dispose();
  });

  it("setRun(null) 清防抖与兜底 timer；dispose 全复位", async () => {
    const syncRun = vi.fn(async () => true);
    const schedule = createSyncSchedule({ countWaiting: async () => 0 });
    schedule.setRun(syncRun);
    await vi.advanceTimersByTimeAsync(0);

    schedule.notifyWrite();
    schedule.setRun(null);

    // 大量推进时间：防抖、max-wait、兜底周期全部应已被清除，不应再有调用
    await vi.advanceTimersByTimeAsync(FALLBACK_INTERVAL_MS * 3);
    expect(syncRun).not.toHaveBeenCalled();

    schedule.dispose();
    await vi.advanceTimersByTimeAsync(FALLBACK_INTERVAL_MS * 3);
    expect(syncRun).not.toHaveBeenCalled();
  });

  it("旧 syncRun 晚结束不会清掉新 generation 的 running 状态", async () => {
    let resolveOld!: (value: boolean) => void;
    const oldRun = new Promise<boolean>((resolve) => {
      resolveOld = resolve;
    });
    let resolveNew!: (value: boolean) => void;
    const newRun = new Promise<boolean>((resolve) => {
      resolveNew = resolve;
    });
    const oldCall = vi.fn(() => oldRun);
    const newCall = vi.fn().mockReturnValueOnce(newRun).mockResolvedValueOnce(true);
    const schedule = createSyncSchedule({ countWaiting: async () => 0 });
    schedule.setRun(oldCall);
    await vi.advanceTimersByTimeAsync(0);

    schedule.requestSync("bump");
    await vi.advanceTimersByTimeAsync(WRITE_DEBOUNCE_MS);
    expect(oldCall).toHaveBeenCalledTimes(1);

    schedule.setRun(null);
    schedule.setRun(newCall);
    schedule.requestSync("bump");
    await vi.advanceTimersByTimeAsync(WRITE_DEBOUNCE_MS);
    expect(newCall).toHaveBeenCalledTimes(1);

    resolveOld(false);
    await vi.advanceTimersByTimeAsync(0);
    schedule.requestSync("write");
    await vi.advanceTimersByTimeAsync(WRITE_DEBOUNCE_MS);
    expect(newCall).toHaveBeenCalledTimes(1);

    resolveNew(true);
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(WRITE_DEBOUNCE_MS);
    expect(newCall).toHaveBeenCalledTimes(2);
    schedule.dispose();
  });

  it("旧 generation 的异步 outbox 预检不会给新 syncRun 安排 startup", async () => {
    let resolveOldCheck!: (count: number) => void;
    const oldCheck = new Promise<number>((resolve) => {
      resolveOldCheck = resolve;
    });
    let resolveNewCheck!: (count: number) => void;
    const newCheck = new Promise<number>((resolve) => {
      resolveNewCheck = resolve;
    });
    const countWaiting = vi
      .fn<() => Promise<number>>()
      .mockReturnValueOnce(oldCheck)
      .mockReturnValueOnce(newCheck);
    const oldCall = vi.fn(async () => true);
    const newCall = vi.fn(async () => true);
    const schedule = createSyncSchedule({ countWaiting });

    schedule.setRun(oldCall);
    schedule.setRun(null);
    schedule.setRun(newCall);

    resolveNewCheck(1);
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(WRITE_DEBOUNCE_MS);
    expect(newCall).toHaveBeenCalledTimes(1);

    resolveOldCheck(1);
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(WRITE_DEBOUNCE_MS);
    expect(newCall).toHaveBeenCalledTimes(1);
    expect(oldCall).not.toHaveBeenCalled();
    schedule.dispose();
  });

  it("resume 走短防抖，50ms 就发", async () => {
    const calls: RunCause[] = [];
    const schedule = createSyncSchedule({ countWaiting: async () => 0 });
    schedule.setRun(async (meta) => {
      calls.push(meta);
      return true;
    });
    await vi.advanceTimersByTimeAsync(0); // 消化 setRun 的 startup 检查（count=0 不 kick）

    schedule.requestSync("resume");
    await vi.advanceTimersByTimeAsync(RESUME_DEBOUNCE_MS - 1);
    expect(calls).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.reason).toBe("resume");
    schedule.dispose();
  });

  it("写入类维持 300ms 长防抖，不被顺手改快", async () => {
    const calls: RunCause[] = [];
    const schedule = createSyncSchedule({ countWaiting: async () => 0 });
    schedule.setRun(async (meta) => {
      calls.push(meta);
      return true;
    });
    await vi.advanceTimersByTimeAsync(0);

    schedule.notifyWrite();
    await vi.advanceTimersByTimeAsync(RESUME_DEBOUNCE_MS);
    expect(calls).toHaveLength(0); // 50ms 时还不该发
    await vi.advanceTimersByTimeAsync(WRITE_DEBOUNCE_MS - RESUME_DEBOUNCE_MS);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.reason).toBe("write");
    schedule.dispose();
  });
});

describe("重试间隔", () => {
  it("指数增长并封顶 60s，Retry-After 可延后重试", () => {
    expect(nextRetryDelayMs(0)).toBe(RETRY_BASE_MS);
    expect(nextRetryDelayMs(3)).toBe(8_000);
    expect(nextRetryDelayMs(20)).toBe(RETRY_MAX_MS);
    expect(nextRetryDelayMs(0, 12_000)).toBe(12_000);
  });
});
