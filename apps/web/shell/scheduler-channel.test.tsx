// @vitest-environment jsdom
// 跑的是 index.html 里那段脚本本身，不另抄一份：抄了两份就会各走各的。
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { startTransition, useState } from "react";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { SchedulerWatchdog } from "#foundation/client/recovery/SchedulerWatchdog.tsx";
import {
  FALLBACK_MS,
  keepSchedulerChannelAlive,
  type SchedulerChannel,
} from "#foundation/client/recovery/scheduler-channel.ts";

const page = new DOMParser().parseFromString(
  readFileSync(resolve(import.meta.dirname, "../index.html"), "utf8"),
  "text/html",
);
const script = page.getElementById("zday-scheduler-channel");
const install = (target: object) => new Function("window", script?.textContent ?? "")(target);

/** 假的消息通道：送不送、什么时候送，由测试说了算。 */
function createChannels() {
  const all: FakeChannel[] = [];
  let pending: (() => void)[] = [];
  const state: { onPost(): void } = { onPost: () => undefined };
  class FakeChannel {
    isDead = false;
    isClosed = false;
    port1 = {
      onmessage: null as null | (() => void),
      close: () => {
        this.isClosed = true;
      },
    };
    port2 = {
      postMessage: () => {
        if (this.isDead) return;
        pending.push(() => {
          if (!this.isClosed) this.port1.onmessage?.();
        });
        state.onPost();
      },
      close: () => undefined,
    };
    constructor() {
      all.push(this);
    }
  }
  const deliver = () => {
    const sent = pending;
    pending = [];
    for (const each of sent) each();
  };
  const killCurrent = () => {
    for (const each of all) each.isDead = true;
  };
  return { FakeChannel, all, state, deliver, killCurrent };
}

test("脚本是普通脚本、排在模块脚本前面：不然 React 早就自己建好了通道", () => {
  expect(script).not.toBeNull();
  for (const attribute of ["type", "src", "defer", "async"])
    expect(script?.hasAttribute(attribute)).toBe(false);
  const module = page.querySelector("script[type='module']") as Node;
  expect(script?.compareDocumentPosition(module)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
});

test("装不上就当没装，不报错", () => {
  const target: Record<string, unknown> = {
    MessageChannel: class {
      constructor() {
        throw new Error("不让建");
      }
    },
  };
  expect(() => install(target)).not.toThrow();
  expect(target.setImmediate).toBeUndefined();
  expect(() => keepSchedulerChannelAlive(undefined).kick()).not.toThrow();
});

describe("通道换不换", () => {
  let channels: ReturnType<typeof createChannels>;
  let target: {
    MessageChannel: unknown;
    setTimeout: typeof setTimeout;
    setImmediate?: (callback: () => void) => number;
    zdaySchedulerChannel?: SchedulerChannel;
  };
  let policy: ReturnType<typeof keepSchedulerChannelAlive>;
  const schedule = (callback: () => void) => target.setImmediate?.(callback);

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    channels = createChannels();
    target = { MessageChannel: channels.FakeChannel, setTimeout };
    install(target);
    policy = keepSchedulerChannelAlive(target.zdaySchedulerChannel);
  });
  afterEach(() => {
    policy.stop();
    vi.useRealTimers();
  });

  test("通道死了以后排进去的事仍会执行，且只执行一次", () => {
    channels.killCurrent();
    const work = vi.fn();
    schedule(work);
    channels.deliver();
    expect(work).not.toHaveBeenCalled();
    vi.advanceTimersByTime(FALLBACK_MS);
    expect(work).toHaveBeenCalledTimes(1);
    const next = vi.fn();
    schedule(next);
    vi.advanceTimersByTime(0);
    channels.deliver();
    vi.advanceTimersByTime(1_000);
    expect(work).toHaveBeenCalledTimes(1);
    expect(next).toHaveBeenCalledTimes(1);
  });

  test("回前台发现监听被系统摘掉了：当场换通道，不用等兜底", () => {
    const [dead] = channels.all;
    if (dead) dead.port1.onmessage = null;
    const work = vi.fn();
    schedule(work);
    channels.deliver();
    document.dispatchEvent(new Event("visibilitychange"));
    channels.deliver();
    expect(work).toHaveBeenCalledTimes(1);
  });

  test("一次唤醒只做当时已经排着的：做的途中新排的留给下一声", () => {
    const later = vi.fn();
    schedule(() => schedule(later));
    channels.deliver();
    expect(later).not.toHaveBeenCalled();
    channels.deliver();
    expect(later).toHaveBeenCalledTimes(1);
  });
});

/** 让页面走一次 transition 更新：通道停了就一直停在原地。 */
let move: (next: string) => void = () => undefined;
function Moving() {
  const [text, setText] = useState("原地");
  move = (next) => startTransition(() => setText(next));
  return <p>{text}</p>;
}

describe("接上真的 React", () => {
  const channels = createChannels();
  const nodeChannel = globalThis.MessageChannel;
  const nodeSetImmediate = globalThis.setImmediate;
  const reload = vi.fn();
  let createRoot: typeof import("react-dom/client").createRoot;
  let channel: SchedulerChannel;
  let root: ReturnType<typeof createRoot>;
  /** 补拍：默认跟真的一样换通道、直接做掉积着的。 */
  const kick = vi.fn<() => void>();
  const comeBack = () => document.dispatchEvent(new Event("visibilitychange"));
  const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

  beforeAll(async () => {
    // 这一步要在加载 react-dom 之前：调度器只在加载时看一眼有没有 setImmediate
    Object.assign(globalThis, { MessageChannel: channels.FakeChannel, setImmediate: undefined });
    channels.state.onPost = () => {
      setTimeout(channels.deliver, 0);
    };
    install(globalThis);
    channel = window.zdaySchedulerChannel as SchedulerChannel;
    ({ createRoot } = await import("react-dom/client"));
  });
  afterAll(() => {
    Object.assign(globalThis, { MessageChannel: nodeChannel, setImmediate: nodeSetImmediate });
  });
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    vi.stubGlobal("location", { reload });
    reload.mockClear();
    kick.mockReset().mockImplementation(() => {
      channel.rotate();
      channel.drain();
    });
    sessionStorage.clear();
    const container = document.createElement("div");
    document.body.replaceChildren(container);
    root = createRoot(container);
    root.render(
      <>
        <SchedulerWatchdog kick={kick} />
        <Moving />
      </>,
    );
    await pass(10);
  });
  afterEach(async () => {
    // 通道救活、队里清空，下一个用例才能接着用同一个调度器
    channel.rotate();
    await pass(10);
    root.unmount();
    await pass(10);
    vi.useRealTimers();
  });

  test("通道死了，换通道的策略让页面照样动得了（React 用的确实是我们这条）", async () => {
    const policy = keepSchedulerChannelAlive(channel);
    channels.killCurrent();
    move("走了");
    await pass(FALLBACK_MS - 1);
    expect(document.body.textContent).toBe("原地");
    await pass(10);
    expect(document.body.textContent).toBe("走了");
    policy.stop();
  });

  test("一切正常时看门狗不换通道、不重载", async () => {
    comeBack();
    await pass(60_000);
    expect(kick).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  test("通道死了：看门狗先换通道补一拍，救回来就不重载", async () => {
    channels.killCurrent();
    comeBack();
    await pass(4_999);
    expect(kick).not.toHaveBeenCalled();
    await pass(2_000);
    expect(kick).toHaveBeenCalledTimes(1);
    expect(reload).not.toHaveBeenCalled();
  });

  test("补拍也救不回来：重载，一分钟内只重载一次", async () => {
    kick.mockImplementation(() => undefined);
    channels.killCurrent();
    comeBack();
    await pass(6_000);
    expect(reload).toHaveBeenCalledTimes(1);
    comeBack();
    await pass(6_000);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  test("页面在后台时不重载", async () => {
    kick.mockImplementation(() => undefined);
    channels.killCurrent();
    comeBack();
    await pass(5_500);
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    await pass(10_000);
    expect(kick).toHaveBeenCalledTimes(1);
    expect(reload).not.toHaveBeenCalled();
  });
});
