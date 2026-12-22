// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createServerRequests, ServerFailedError, UnreachableError } from "./request.ts";
import { NATIVE_DELAY_MS } from "./two-lanes.ts";

const native = vi.hoisted(() => vi.fn());
vi.mock("@capacitor/core", () => ({ CapacitorHttp: { request: native } }));

/** 网页那条道；想让它什么时候回、回什么，在测试里说。 */
const web = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
const reply = (data: unknown, status = 200) => ({ status, data, headers: {} });
const hang = () => new Promise<never>(() => undefined);
const broken = async () => {
  throw new TypeError("Failed to fetch");
};
const push = () =>
  createServerRequests({ baseUrl: "https://zday.test", token: "t" }).request("/api/sync/push", { a: 1 });
/** 过多久，连同路上的原生模块加载完。 */
const pass = async (ms: number) => {
  await vi.advanceTimersByTimeAsync(ms);
  await vi.dynamicImportSettled();
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  vi.stubGlobal("Capacitor", { getPlatform: () => "android" });
  vi.stubGlobal("fetch", web);
  web.mockReset();
  native.mockReset();
});
afterEach(() => vi.useRealTimers());

test("网页这条断网：不等 2 秒，立刻走原生那条，正文是字符串", async () => {
  web.mockImplementation(broken);
  native.mockResolvedValue(reply({ from: "原生" }));
  await expect(push()).resolves.toEqual({ from: "原生" });
  expect(native.mock.calls[0]?.[0]).toMatchObject({
    url: "https://zday.test/api/sync/push",
    method: "POST",
    data: '{"a":1}',
    headers: { Authorization: "Bearer t" },
  });
});

test("网页这条 2 秒没回：两条都发出去，先到的算，输的掐掉", async () => {
  web.mockImplementation(hang);
  native.mockResolvedValue(reply('{"from":"原生"}'));
  const result = push();
  await pass(NATIVE_DELAY_MS - 1);
  expect(native).not.toHaveBeenCalled();
  await pass(1);
  await expect(result).resolves.toEqual({ from: "原生" });
  expect(web.mock.calls[0]?.[1].signal?.aborted).toBe(true);
});

test("另发一份之后网页那条先回：用它的，正文不被掐掉，原生后来失败也不冒出报错", async () => {
  const slow = Promise.withResolvers<Response>();
  const late = Promise.withResolvers<never>();
  web.mockImplementation(() => slow.promise);
  native.mockImplementation(() => late.promise);
  const result = push();
  await pass(NATIVE_DELAY_MS);
  slow.resolve(Response.json({ from: "网页" }));
  await expect(result).resolves.toEqual({ from: "网页" });
  expect(web.mock.calls[0]?.[1].signal?.aborted).toBe(false);
  late.reject(new Error("原生超时"));
  await pass(0);
});

test("服务器回了 500 就是答了：不换道，看到的是错误码", async () => {
  web.mockResolvedValue(new Response("坏了", { status: 500 }));
  await expect(push()).rejects.toThrow(ServerFailedError);
  await pass(NATIVE_DELAY_MS * 5);
  expect(native).not.toHaveBeenCalled();
});

test("原生那条回错误码也算答了，不说成连不上", async () => {
  web.mockImplementation(broken);
  native.mockResolvedValue(reply("", 503));
  await expect(push()).rejects.toThrow("503");
});

test("只断一条时接着等另一条，两条都断才算连不上", async () => {
  const slow = Promise.withResolvers<never>();
  web.mockImplementation(broken);
  native.mockImplementation(() => slow.promise);
  const settled = vi.fn();
  const result = push();
  result.then(settled, settled);
  await pass(NATIVE_DELAY_MS * 3);
  expect(settled).not.toHaveBeenCalled();
  slow.reject(new Error("原生也断了"));
  await expect(result).rejects.toThrow(UnreachableError);
});

test("别的平台只走原来的 fetch", async () => {
  vi.stubGlobal("Capacitor", { getPlatform: () => "ios" });
  web.mockImplementation(broken);
  await expect(push()).rejects.toThrow(UnreachableError);
  await pass(NATIVE_DELAY_MS * 2);
  expect(native).not.toHaveBeenCalled();
});
