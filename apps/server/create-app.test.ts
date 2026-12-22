import { expect, test, vi } from "vitest";
import { ledgerNoticeSchema } from "#core/sync-protocol.ts";
import { readAccessToken } from "#foundation/server/access.ts";
import { openDatabase } from "#foundation/server/database.ts";
import { pruneDaily } from "#foundation/server/prune-daily.ts";
import { createRowStore } from "#foundation/server/row-store.ts";
import { pebbleServer, pebbleTable } from "#foundation/testing/toy-tables.ts";
import { createApp } from "./create-app.ts";

const setup = () => {
  const store = createRowStore(openDatabase(":memory:"), [pebbleTable], [pebbleServer]);
  return { store, app: createApp({ store, token: "secret" }) };
};
const headers = { Authorization: "Bearer secret", "Content-Type": "application/json" };
const pushBody = (id: string) => {
  const at = "2026-12-22T01:00:00.000Z";
  const fields = { createdAt: at, updatedAt: at, text: id, badge: null, note: null };
  return JSON.stringify({
    requestId: `request-${id}`,
    changes: [{ action: "upsert", table: "pebbles", id, editedAt: at, fields }],
  });
};

test.each([
  ["POST", "/api/sync/push"],
  ["POST", "/api/sync/pull"],
  ["GET", "/api/sync/stream"],
  ["GET", "/api/没有的接口"],
])("%s %s 没带令牌或带错都不给进", async (method, path) => {
  const { app } = setup();
  expect((await app.request(path, { method })).status).toBe(401);
  expect((await app.request(path, { method, headers: { Authorization: "Bearer secre" } })).status).toBe(401);
});

test("健康检查不用令牌，也不透露别的", async () => {
  const response = await setup().app.request("/api/health");
  expect([response.status, await response.json()]).toEqual([200, { ok: true }]);
});

test("忘了配令牌、令牌太短都不启动，只有只听本机的开发能明说不要", () => {
  const token = "x".repeat(32);
  expect(() => readAccessToken({})).toThrow(/AUTH_TOKEN/);
  expect(() => readAccessToken({ AUTH_TOKEN: "" })).toThrow(/AUTH_TOKEN/);
  expect(() => readAccessToken({ AUTH_TOKEN: "1234" })).toThrow(/太短/);
  expect(readAccessToken({ AUTH_TOKEN: token, ALLOW_UNAUTHENTICATED_DEV: "1", HOST: "0.0.0.0" })).toBe(token);
  expect(readAccessToken({ ALLOW_UNAUTHENTICATED_DEV: "1" })).toBeNull();
  expect(readAccessToken({ ALLOW_UNAUTHENTICATED_DEV: "1", HOST: "localhost" })).toBeNull();
  expect(() => readAccessToken({ ALLOW_UNAUTHENTICATED_DEV: "1", HOST: "0.0.0.0" })).toThrow(/AUTH_TOKEN/);
});

test("每天清一次留底；有一次清不掉，服务器照常开着，第二天再清", () => {
  vi.useFakeTimers();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  try {
    const pruneReplaced = vi.fn(() => 0);
    pruneReplaced.mockImplementationOnce(() => {
      throw new Error("database is locked");
    });
    pruneDaily({ pruneReplaced });
    expect(pruneReplaced).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(86_400_000);
    expect(pruneReplaced).toHaveBeenCalledTimes(2);
  } finally {
    vi.useRealTimers();
    vi.restoreAllMocks();
  }
});

test("别的网站不能把这个页面套在自己里面骗人点", async () => {
  const response = await setup().app.request("/api/health");
  expect(response.headers.get("Content-Security-Policy")).toContain("frame-ancestors 'none'");
  expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
});

test("有人传了改动，开着通道的都收到一声；断开的不再留着", async () => {
  const { store } = setup();
  const stopped = vi.fn();
  const onAdvance = (listener: () => void) => {
    const stop = store.onAdvance(listener);
    return () => stopped(stop());
  };
  const app = createApp({ store: { ...store, onAdvance }, token: "secret" });
  const stream = await app.request("/api/sync/stream", { headers });
  const reader = (stream.body as ReadableStream<Uint8Array>).getReader();
  const readMessage = async () => {
    const text = new TextDecoder().decode((await reader.read()).value);
    const [, event, data] = /^event: (\w+)\ndata: (.*)\n\n$/.exec(text) ?? [];
    return [event, ledgerNoticeSchema.parse(JSON.parse(data as string)).latestSeq];
  };
  expect(await readMessage()).toEqual(["hello", 0]);
  await app.request("/api/sync/push", { method: "POST", headers, body: pushBody("a") });
  expect(await readMessage()).toEqual(["bump", 1]);
  store.writeServerFields("pebbles", "a", { badge: "补的" });
  expect(await readMessage()).toEqual(["bump", 2]);
  expect(stopped).not.toHaveBeenCalled();
  await reader.cancel();
  await vi.waitFor(() => expect(stopped).toHaveBeenCalled());
});

test("内容不成样子的请求回 400，不落库", async () => {
  const { app, store } = setup();
  for (const body of ["不是 JSON", "{}", pushBody("a").replace("Z", "")]) {
    expect((await app.request("/api/sync/push", { method: "POST", headers, body })).status).toBe(400);
  }
  expect(store.latestSeq()).toBe(0);
});
