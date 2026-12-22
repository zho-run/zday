import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { openDatabase } from "#foundation/server/database.ts";
import { createRowStore, type RowStore } from "#foundation/server/row-store.ts";
import { pebbleServer, pebbleTable } from "#foundation/testing/toy-tables.ts";
import { createApp } from "./create-app.ts";
import { createServerRoutes } from "./server-routes.ts";

const SHELL_ORIGINS = [
  "https://localhost",
  "capacitor://localhost",
  "http://tauri.localhost",
  "https://tauri.localhost",
  "tauri://localhost",
];
const [ANDROID] = SHELL_ORIGINS as [string];
const AUTH = { Authorization: "Bearer secret" };
const OLD_SHA = "a".repeat(40);
const NEW_SHA = "b".repeat(40);

let data: string;
const fetchGitHub = vi.fn<typeof fetch>();
const replyRun = (sha: string) => Response.json({ workflow_runs: [{ head_sha: sha }] });

beforeEach(() => {
  data = mkdtempSync(join(tmpdir(), "zday-server-"));
  fetchGitHub.mockReset();
  fetchGitHub.mockImplementation(async () => replyRun(NEW_SHA));
  vi.stubGlobal("fetch", fetchGitHub);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  rmSync(data, { recursive: true, force: true });
});

const setup = ({ running = OLD_SHA as string | null, broken = {} as Partial<RowStore> } = {}) => {
  const store = createRowStore(openDatabase(":memory:"), [pebbleTable], [pebbleServer]);
  const serverRoutes = createServerRoutes({ running, updateFolder: join(data, "update") });
  return createApp({ store: { ...store, ...broken }, token: "secret", serverRoutes });
};
const allowedOrigin = (response: Response) => response.headers.get("Access-Control-Allow-Origin");
const installUpdater = () => mkdirSync(join(data, "update"));

test.each(SHELL_ORIGINS)("来自 %s 的外壳读得到回应，也看得到服务器让等多久", async (origin) => {
  const response = await setup().request("/api/server/version", { headers: { ...AUTH, Origin: origin } });
  expect([response.status, allowedOrigin(response)]).toEqual([200, origin]);
  expect(response.headers.get("Access-Control-Expose-Headers")).toBe("Retry-After");
});

test.each(["https://evil.example.com", "http://localhost", "https://localhost.evil.example.com", "null"])(
  "别的网站（%s）拿不到跨域放行，预检也一样",
  async (origin) => {
    const app = setup();
    for (const method of ["GET", "OPTIONS"]) {
      const response = await app.request("/api/server/version", {
        method,
        headers: { ...AUTH, Origin: origin },
      });
      expect([...response.headers.keys()].filter((name) => name.startsWith("access-control"))).toEqual([]);
    }
  },
);

test("令牌不对时外壳看到的是 401，不是「连不上」", async () => {
  const response = await setup().request("/api/sync/pull", {
    method: "POST",
    headers: { Authorization: "Bearer wrong", Origin: ANDROID },
  });
  expect([response.status, allowedOrigin(response)]).toEqual([401, ANDROID]);
});

test("服务器出错时外壳看到的是 500，不是「连不上」", async () => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  const app = setup({
    broken: {
      pull: () => {
        throw new Error("库坏了");
      },
    },
  });
  const response = await app.request("/api/sync/pull", {
    method: "POST",
    headers: { ...AUTH, Origin: ANDROID },
    body: JSON.stringify({ since: 0, limit: 10 }),
  });
  expect([response.status, allowedOrigin(response)]).toEqual([500, ANDROID]);
});

test("传的东西太大时外壳看到的是 413，不是「连不上」", async () => {
  const body = "x".repeat(9 * 1024 * 1024);
  const response = await setup().request("/api/sync/push", {
    method: "POST",
    headers: { ...AUTH, Origin: ANDROID, "Content-Length": String(body.length) },
    body,
  });
  expect([response.status, allowedOrigin(response)]).toEqual([413, ANDROID]);
});

test("预检不带令牌也通过，不然外壳一个请求都发不出去", async () => {
  const response = await setup().request("/api/sync/push", {
    method: "OPTIONS",
    headers: {
      Origin: ANDROID,
      "Access-Control-Request-Method": "POST",
      "Access-Control-Request-Headers": "authorization,content-type",
    },
  });
  expect([response.status, allowedOrigin(response)]).toEqual([204, ANDROID]);
  expect(response.headers.get("Access-Control-Allow-Headers")).toBe("Authorization,Content-Type");
  expect(response.headers.get("Access-Control-Allow-Methods")).toContain("POST");
});

test("实时通道一开始就带跨域头，不然外壳听不到别处的改动", async () => {
  const response = await setup().request("/api/sync/stream", { headers: { ...AUTH, Origin: ANDROID } });
  expect(allowedOrigin(response)).toBe(ANDROID);
  await response.body?.cancel();
});

const readVersion = async (app: ReturnType<typeof setup>) => {
  const response = await app.request("/api/server/version", { headers: AUTH });
  expect(response.status).toBe(200);
  return response.json();
};

test.each([
  ["网不通", () => Promise.reject(new TypeError("fetch failed"))],
  ["被限流", async () => new Response("rate limited", { status: 403 })],
  ["回的不是数据", async () => new Response("<html>")],
  ["一次成功的都没有", async () => Response.json({ workflow_runs: [] })],
])("GitHub %s 时版本接口照常回，只是不知道有没有新版", async (_name, reply) => {
  fetchGitHub.mockImplementation(reply);
  expect(await readVersion(setup())).toEqual({ running: OLD_SHA, latest: null, updateAvailable: null });
});

test("不知道自己是哪一版时说不知道，不说「已是最新」", async () => {
  expect(await readVersion(setup({ running: null }))).toEqual({
    running: null,
    latest: NEW_SHA,
    updateAvailable: null,
  });
});

test("自己的版本跟最新的不一样才说有新版", async () => {
  expect(await readVersion(setup())).toMatchObject({ updateAvailable: true });
  expect(await readVersion(setup({ running: NEW_SHA }))).toMatchObject({ updateAvailable: false });
});

test("问 GitHub 时不把自己的令牌和任何身份带过去", async () => {
  await readVersion(setup());
  expect(fetchGitHub.mock.calls[0]?.[1]?.headers).toEqual({
    Accept: "application/vnd.github+json",
    "User-Agent": "zday-server",
  });
});

test("页面反复问、同时问，也不会把 GitHub 的次数打光；查不到过一分钟再试", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  fetchGitHub.mockImplementationOnce(async () => new Response("", { status: 500 }));
  const app = setup();
  await Promise.all([readVersion(app), readVersion(app), readVersion(app)]);
  vi.advanceTimersByTime(59_000);
  expect(await readVersion(app)).toMatchObject({ latest: null });
  expect(fetchGitHub).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(1_000);
  expect(await readVersion(app)).toMatchObject({ latest: NEW_SHA });
  vi.advanceTimersByTime(599_000);
  await readVersion(app);
  expect(fetchGitHub).toHaveBeenCalledTimes(2);
  vi.advanceTimersByTime(1_000);
  await readVersion(app);
  expect(fetchGitHub).toHaveBeenCalledTimes(3);
});

test("没装更新器时直说，不留一个没人理的触发文件", async () => {
  const response = await setup().request("/api/server/update", { method: "POST", headers: AUTH });
  expect([response.status, await response.json()]).toEqual([503, { error: "服务器上还没装更新器" }]);
  expect(existsSync(join(data, "update"))).toBe(false);
});

test("点更新就写下触发文件，没有令牌的人写不了", async () => {
  installUpdater();
  const app = setup();
  expect((await app.request("/api/server/update", { method: "POST" })).status).toBe(401);
  expect(readdirSync(join(data, "update"))).toEqual([]);
  const response = await app.request("/api/server/update", { method: "POST", headers: AUTH });
  expect(response.status).toBe(202);
  expect(readdirSync(join(data, "update"))).toEqual(["update-request"]);
  expect(JSON.parse(readFileSync(join(data, "update", "update-request"), "utf8"))).toMatchObject({
    running_sha: OLD_SHA,
  });
});

const readUpdate = async () => {
  const response = await setup().request("/api/server/update", { headers: AUTH });
  expect(response.status).toBe(200);
  return response.json();
};

test.each([
  ["还没写过", null],
  ["刚建出来还是空的", ""],
  ["只写了一半", '{"status":"succ'],
  ["样子不对", '{"status":"exploded","finished_at":1}'],
])("状态文件%s时当还没有状态，不报错", async (_name, content) => {
  installUpdater();
  if (content !== null) writeFileSync(join(data, "update", "status.json"), content);
  expect(await readUpdate()).toEqual({ status: "idle", finishedAt: null, logTail: "" });
});

test("更新结果和记录的末尾读得出来，记录太长只给最后一段", async () => {
  installUpdater();
  const finishedAt = "2026-12-23T01:00:00Z";
  writeFileSync(join(data, "update", "status.json"), `{"status":"failed","finished_at":"${finishedAt}"}`);
  writeFileSync(join(data, "update", "update.log"), `开头${"x".repeat(5000)}结尾`);
  const report = (await readUpdate()) as { logTail: string };
  expect(report).toMatchObject({ status: "failed", finishedAt });
  expect(report.logTail).toHaveLength(4000);
  expect(report.logTail.endsWith("结尾")).toBe(true);
});
