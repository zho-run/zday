import { Hono } from "hono";
import { expect, test } from "vitest";
import type { FeatureDefine } from "#core/feature-define.ts";
import { readAgentToken } from "#foundation/server/access.ts";
import { openDatabase } from "#foundation/server/database.ts";
import { createFeatureContext } from "#foundation/server/feature-context.ts";
import type { FeatureServer } from "#foundation/server/feature-server.ts";
import { createRowStore } from "#foundation/server/row-store.ts";
import { pebbleServer, pebbleTable } from "#foundation/testing/toy-tables.ts";
import { createApp } from "./create-app.ts";

const OWNER = "o".repeat(32);
const AGENT = "a".repeat(32);

const toyServer: FeatureServer = {
  ...pebbleServer,
  routes: () => new Hono().post("/", (c) => c.json({ ok: true }, 201)),
};
const toyDefine: FeatureDefine = {
  id: "pebble",
  name: "小石子",
  purpose: "测试",
  tables: [pebbleTable],
  lifecycle: { countsWhen: "测试", hideWhen: "never" },
  describeDay: async ({ day }) => ({ data: { day }, markdown: "- 一颗" }),
};

const setup = (servers: readonly FeatureServer[] = [toyServer]) => {
  const db = openDatabase(":memory:");
  const store = createRowStore(db, [pebbleTable], [pebbleServer]);
  // 当地已经是 12 月 24 日，UTC 还在 23 日
  const now = () => new Date("2026-12-23T17:00:00.000Z");
  const context = createFeatureContext({ db, store, countables: [], now });
  const app = createApp({
    store,
    token: OWNER,
    agentToken: AGENT,
    features: { db, context, servers, defines: [toyDefine] },
  });
  const call = (method: string, path: string, token: string) =>
    app.request(path, { method, headers: { Authorization: `Bearer ${token}` } });
  const uses = () => db.prepare("SELECT day, part, action, device, count FROM usage_days").all();
  return { call, uses };
};

test.each([
  ["POST", "/api/sync/push"],
  ["POST", "/api/sync/pull"],
  ["GET", "/api/sync/stream"],
  ["POST", "/api/usage"],
  ["GET", "/api/server/version"],
  ["POST", "/api/server/update"],
  ["GET", "/api/没有的接口"],
  ["GET", "/api/pebbles"],
  ["GET", "/api/day/../sync/pull"],
  ["GET", "/api/day/%2e%2e/usage"],
])("外部程序的令牌进不了 %s %s，回得跟令牌错了一样", async (method, path) => {
  const { call } = setup();
  const [agent, wrong] = await Promise.all([call(method, path, AGENT), call(method, path, "x".repeat(32))]);
  expect([agent.status, await agent.text()]).toEqual([401, await wrong.text()]);
});

test("外部程序的令牌进得了功能接口和按天接口，主令牌哪都能进", async () => {
  const { call } = setup();
  expect((await call("POST", "/api/pebble", AGENT)).status).toBe(201);
  expect((await call("GET", "/api/day/2026-12-22", AGENT)).status).toBe(200);
  expect((await call("POST", "/api/pebble", OWNER)).status).toBe(201);
  expect((await call("GET", "/api/day/2026-12-22", OWNER)).status).toBe(200);
  expect((await call("POST", "/api/pebble", `${AGENT}x`)).status).toBe(401);
});

test("按天取回那一天的内容，取一次记一笔，记在取的那天", async () => {
  const { call, uses } = setup();
  const response = await call("GET", "/api/day/2026-12-22", AGENT);
  expect(await response.json()).toEqual({
    day: "2026-12-22",
    timeZone: "Asia/Shanghai",
    sections: { pebble: { day: "2026-12-22" } },
    markdown: "# 2026-12-22 周二\n\n## 小石子\n\n- 一颗\n",
  });
  expect(uses()).toEqual([
    { day: "2026-12-24", part: "copy-day", action: "fetch", device: "agent", count: 1 },
  ]);
});

test("不存在的日期回 400，不记次数", async () => {
  const { call, uses } = setup();
  expect((await call("GET", "/api/day/2026-02-30", AGENT)).status).toBe(400);
  expect((await call("GET", "/api/day/yesterday", AGENT)).status).toBe(400);
  expect(uses()).toEqual([]);
});

test.each(["sync", "server", "day", "usage", "health"])(
  "有接口的功能叫 %s 时服务器不启动；没接口的不碍事",
  (id) => {
    expect(() => setup([{ id, migrations: [], routes: () => new Hono() }])).toThrow(/撞了/);
    expect(() => setup([{ id, migrations: [] }])).not.toThrow();
  },
);

test("外部令牌可以不配；配短了、配成跟主令牌一样就不启动", () => {
  expect(readAgentToken({ AUTH_TOKEN: OWNER })).toBeNull();
  expect(readAgentToken({ AUTH_TOKEN: OWNER, AGENT_TOKEN: "" })).toBeNull();
  expect(readAgentToken({ AUTH_TOKEN: OWNER, AGENT_TOKEN: AGENT })).toBe(AGENT);
  expect(() => readAgentToken({ AGENT_TOKEN: "1234" })).toThrow(/太短/);
  expect(() => readAgentToken({ AUTH_TOKEN: OWNER, AGENT_TOKEN: OWNER })).toThrow(/一样/);
});
