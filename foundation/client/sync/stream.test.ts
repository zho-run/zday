import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  CONNECT_TIMEOUT_MS,
  createLedgerStream,
  type LedgerStreamMessage,
  nextBackoffMs,
  parseSseChunk,
  SILENCE_TIMEOUT_MS,
} from "./stream.ts";

function streamingResponse(chunks: string[]): Response {
  return new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        const encoder = new TextEncoder();
        for (const chunk of chunks) {
          controller.enqueue(encoder.encode(chunk));
        }
        controller.close();
      },
    }),
    { status: 200, headers: { "Content-Type": "text/event-stream" } },
  );
}

/** 一直开着的通道。中途 abort 时读取会报错，跟真的断网一样。 */
function openEndedStreamingResponse(
  initialChunks: string[] = [],
  signal?: AbortSignal,
): {
  response: Response;
  enqueue: (chunk: string) => void;
} {
  let controllerRef!: ReadableStreamDefaultController<Uint8Array>;
  const encoder = new TextEncoder();
  const response = new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        controllerRef = controller;
        for (const chunk of initialChunks) {
          controller.enqueue(encoder.encode(chunk));
        }
        signal?.addEventListener("abort", () => {
          controller.error(new DOMException("aborted", "AbortError"));
        });
      },
    }),
    { status: 200, headers: { "Content-Type": "text/event-stream" } },
  );
  return {
    response,
    enqueue: (chunk: string) => controllerRef.enqueue(encoder.encode(chunk)),
  };
}

beforeEach(() => {
  vi.useRealTimers();
});

describe("parseSseChunk", () => {
  it("一条完整的消息", () => {
    const { events, rest } = parseSseChunk('event: hello\ndata: {"latestSeq":3}\n\n');

    expect(events).toEqual([{ event: "hello", data: '{"latestSeq":3}' }]);
    expect(rest).toBe("");
  });

  it("没收完的半条留到下次", () => {
    const { events, rest } = parseSseChunk('event: bump\ndata: {"latestSeq":5}\n\nevent: bump\ndata: {"lat');

    expect(events).toEqual([{ event: "bump", data: '{"latestSeq":5}' }]);
    expect(rest).toBe('event: bump\ndata: {"lat');
  });

  it("心跳不算消息", () => {
    const { events, rest } = parseSseChunk(": ping\n\n");

    expect(events).toEqual([]);
    expect(rest).toBe("");
  });

  it("没写名字的消息", () => {
    const { events } = parseSseChunk("data: hi\n\n");

    expect(events).toEqual([{ event: "message", data: "hi" }]);
  });

  it("换行是 CRLF 也认", () => {
    const { events } = parseSseChunk("event: bump\r\ndata: 1\r\n\r\n");

    expect(events).toEqual([{ event: "bump", data: "1" }]);
  });
});

describe("nextBackoffMs", () => {
  it("从 1 秒翻倍到 30 秒封顶，带抖动", () => {
    expect(nextBackoffMs(0, () => 0)).toBe(1000);
    expect(nextBackoffMs(2, () => 0)).toBe(4000);
    expect(nextBackoffMs(20, () => 0)).toBe(30_000);
    expect(nextBackoffMs(20, () => 1)).toBe(37_500);
  });
});

describe("createLedgerStream", () => {
  it("连上后收到问候", async () => {
    const openMock = vi.fn(async () => streamingResponse(['event: hello\ndata: {"latestSeq":2}\n\n']));
    const states: string[] = [];
    const messages: LedgerStreamMessage[] = [];

    const stream = createLedgerStream({
      open: openMock,
      onStateChange: (state) => states.push(state),
      onMessage: (message) => messages.push(message),
    });
    stream.start();
    await vi.waitFor(() => expect(messages).toHaveLength(1));

    expect(states).toContain("connecting");
    expect(states).toContain("connected");
    expect(messages[0]).toEqual({ event: "hello", data: '{"latestSeq":2}' });
  });

  it("连不上就退避重连", async () => {
    vi.useFakeTimers();
    const openMock = vi
      .fn()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(streamingResponse(['event: hello\ndata: {"latestSeq":3}\n\n']));
    const messages: LedgerStreamMessage[] = [];

    const stream = createLedgerStream({
      open: openMock,
      onStateChange: () => undefined,
      onMessage: (message) => messages.push(message),
    });
    stream.start();

    await vi.waitFor(() => expect(openMock).toHaveBeenCalledTimes(1));
    await vi.advanceTimersByTimeAsync(1300);
    await vi.waitFor(() => expect(messages).toEqual([{ event: "hello", data: '{"latestSeq":3}' }]));
    stream.stop();
  });

  it("45 秒没动静就断开重连", async () => {
    vi.useFakeTimers();
    const secondResponse = streamingResponse(['event: hello\ndata: {"latestSeq":9}\n\n']);
    const openMock = vi.fn((signal: AbortSignal) => {
      if (openMock.mock.calls.length === 1) {
        const { response } = openEndedStreamingResponse([], signal);
        return Promise.resolve(response);
      }
      return Promise.resolve(secondResponse);
    });
    const states: string[] = [];

    const stream = createLedgerStream({
      open: openMock,
      onStateChange: (state) => states.push(state),
      onMessage: () => undefined,
    });
    stream.start();

    await vi.waitFor(() => expect(openMock).toHaveBeenCalledTimes(1));

    await vi.advanceTimersByTimeAsync(SILENCE_TIMEOUT_MS);
    expect(states).toContain("disconnected");

    await vi.advanceTimersByTimeAsync(1300);
    expect(openMock).toHaveBeenCalledTimes(2);

    stream.stop();
  });

  it("迟迟没有响应也断开重连", async () => {
    vi.useFakeTimers();
    const openMock = vi.fn((signal: AbortSignal) => {
      if (openMock.mock.calls.length === 1) {
        return new Promise<Response>((_resolve, reject) => {
          signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
        });
      }
      return Promise.resolve(streamingResponse(['event: hello\ndata: {"latestSeq":9}\n\n']));
    });
    const states: string[] = [];

    const stream = createLedgerStream({
      open: openMock,
      onStateChange: (state) => states.push(state),
      onMessage: () => undefined,
    });
    stream.start();

    await vi.waitFor(() => expect(openMock).toHaveBeenCalledTimes(1));
    await vi.advanceTimersByTimeAsync(CONNECT_TIMEOUT_MS);
    expect(states).toContain("disconnected");

    await vi.advanceTimersByTimeAsync(1300);
    expect(openMock).toHaveBeenCalledTimes(2);
    stream.stop();
  });

  it("有心跳就不断", async () => {
    vi.useFakeTimers();
    const { response, enqueue } = openEndedStreamingResponse(['event: hello\ndata: {"latestSeq":1}\n\n']);
    const openMock = vi.fn().mockResolvedValueOnce(response);
    const states: string[] = [];

    const stream = createLedgerStream({
      open: openMock,
      onStateChange: (state) => states.push(state),
      onMessage: () => undefined,
    });
    stream.start();

    await vi.waitFor(() => expect(states).toContain("connected"));

    for (let i = 0; i < 3; i += 1) {
      enqueue(": ping\n\n");
      await vi.advanceTimersByTimeAsync(30_000);
    }

    expect(openMock).toHaveBeenCalledTimes(1);
    expect(states.at(-1)).toBe("connected");

    stream.stop();
  });

  it("停掉后不再重连", async () => {
    vi.useFakeTimers();
    const { response } = openEndedStreamingResponse(['event: hello\ndata: {"latestSeq":1}\n\n']);
    const openMock = vi.fn().mockResolvedValueOnce(response);
    const states: string[] = [];

    const stream = createLedgerStream({
      open: openMock,
      onStateChange: (state) => states.push(state),
      onMessage: () => undefined,
    });
    stream.start();

    await vi.waitFor(() => expect(states).toContain("connected"));

    stream.stop();
    expect(states.at(-1)).toBe("disconnected");

    await vi.advanceTimersByTimeAsync(60_000);

    expect(openMock).toHaveBeenCalledTimes(1);
    expect(states.at(-1)).toBe("disconnected");
  });

  it("停了又开：旧连接晚到的失败不影响新连接", async () => {
    vi.useFakeTimers();
    let rejectOld!: (reason?: unknown) => void;
    const oldFetch = new Promise<Response>((_resolve, reject) => {
      rejectOld = reject;
    });
    const { response: currentResponse } = openEndedStreamingResponse([
      'event: hello\ndata: {"latestSeq":2}\n\n',
    ]);
    const openMock = vi.fn().mockReturnValueOnce(oldFetch).mockResolvedValueOnce(currentResponse);
    const states: string[] = [];

    const stream = createLedgerStream({
      open: openMock,
      onStateChange: (state) => states.push(state),
      onMessage: () => undefined,
    });
    stream.start();
    await vi.waitFor(() => expect(openMock).toHaveBeenCalledTimes(1));

    stream.stop();
    stream.start();
    await vi.waitFor(() => expect(states.at(-1)).toBe("connected"));

    rejectOld(new Error("old run failed late"));
    await vi.advanceTimersByTimeAsync(40_000);

    expect(openMock).toHaveBeenCalledTimes(2);
    expect(states.at(-1)).toBe("connected");
    stream.stop();
  });
});
