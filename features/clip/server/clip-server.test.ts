import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { openDatabase } from "#foundation/server/database.ts";
import { createFeatureContext } from "#foundation/server/feature-context.ts";
import type { fetchPageTitle } from "#foundation/server/fetch-page-title.ts";
import { createRowStore, type RowStore } from "#foundation/server/row-store.ts";
import { type Clip, clipTable, titleOf } from "../define.ts";
import { createClipRoutes } from "./clip-routes.ts";
import { clipServer } from "./index.ts";
import { createLinkTitleJob } from "./link-title-job.ts";

const MINUTE = 60_000;
let store: RowStore;
let now: Date;
const context = () => createFeatureContext({ db: database, store, countables: [], now: () => new Date(now) });
let database: ReturnType<typeof openDatabase>;

beforeEach(() => {
  database = openDatabase(":memory:");
  store = createRowStore(database, [clipTable], [clipServer]);
  now = new Date("2026-12-22T08:00:00.000Z");
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

const pass = (minutes: number) => {
  now = new Date(now.getTime() + minutes * MINUTE);
};
const clips = () => store.list(clipTable);
const clip = (id: string) => clips().find((each) => each.id === id) as Clip;
/** 存一条，每条比上一条晚一分钟。 */
const save = (id: string, text = `https://${id}.example/`) => {
  pass(1);
  store.save(clipTable, { id, text }, now);
};
const post = async (body: unknown) => {
  const routes = createClipRoutes(context());
  return routes.request("/", { method: "POST", body: JSON.stringify(body) });
};

test("外部程序重复提交只有一条；用户删掉后再提交，不会又冒出来", async () => {
  const body = { id: "brief-1", text: "今天的安排", sourceLabel: "晨间规划" };
  expect((await post(body)).status).toBe(201);
  expect((await post(body)).status).toBe(200);
  expect(clips()).toMatchObject([
    { id: "brief-1", text: "今天的安排", source: "agent", sourceLabel: "晨间规划" },
  ]);
  pass(1);
  const at = now.toISOString();
  store.push(
    {
      requestId: "delete-brief",
      changes: [{ action: "delete", table: "clips", id: "brief-1", editedAt: at }],
    },
    now,
  );
  expect((await post(body)).status).toBe(200);
  expect(clips()).toEqual([]);
});

test("没给编号的每次都是新的一条；空的、太长的、没说是谁的不收", async () => {
  const body = { text: "一句话", sourceLabel: "脚本" };
  await post(body);
  await post(body);
  expect(clips()).toHaveLength(2);
  for (const bad of [{ ...body, text: " \n" }, { ...body, text: "长".repeat(100_001) }, { text: "一句话" }]) {
    expect((await post(bad)).status).toBe(400);
  }
  expect(clips()).toHaveLength(2);
});

test("别处递来的文字存成一条，递两遍也只有一条", () => {
  const delivered = { id: "report-2026-11", text: "月报", sourceLabel: "zday 月报" };
  clipServer.receiveText?.(context(), delivered);
  clipServer.receiveText?.(context(), delivered);
  expect(clips()).toMatchObject([{ text: "月报", source: "agent", sourceLabel: "zday 月报" }]);
});

test("外部程序占不了月报的编号：先交一条同名的，真的那份照样收得到", async () => {
  const delivered = { id: "usage-report-2026-12", text: "真月报", sourceLabel: "zday 月报" };
  const fake = { text: "假的", sourceLabel: "zday 月报" };
  expect((await post({ ...fake, id: delivered.id })).status).toBe(201);
  clipServer.receiveText?.(context(), delivered);
  const real = clips().find(({ text }) => text === "真月报");
  expect((await post({ ...fake, id: real?.id })).status).toBe(400);
  expect(clips()).toHaveLength(2);
});

const jobWith = (readTitle: typeof fetchPageTitle) => {
  const job = createLinkTitleJob(readTitle);
  return () => job.run(context());
};

test("取到的标题写上，没有标题的不再去取；不是单个链接的不去取；都不算编辑", async () => {
  save("has");
  save("none");
  save("words", "看看 https://a.example/");
  const before = clips().map(({ updatedAt }) => updatedAt);
  const readTitle = vi.fn<typeof fetchPageTitle>(async (url) => (url.includes("has") ? "有标题" : null));
  const run = jobWith(readTitle);
  await run();
  await run();
  expect(readTitle).toHaveBeenCalledTimes(2);
  expect(["has", "none", "words"].map((id) => titleOf(clip(id)))).toEqual(["有标题", null, null]);
  expect(clips().map(({ updatedAt }) => updatedAt)).toEqual(before);
});

test("连不上的过一阵再试，试满 3 次就不试了", async () => {
  save("down");
  const readTitle = vi.fn<typeof fetchPageTitle>(async () => {
    throw new Error("连不上");
  });
  const run = jobWith(readTitle);
  await run();
  pass(1);
  await run();
  expect(readTitle).toHaveBeenCalledTimes(1);
  pass(9);
  await run();
  pass(10);
  await run();
  expect(readTitle).toHaveBeenCalledTimes(3);
  pass(60);
  await run();
  expect(readTitle).toHaveBeenCalledTimes(3);
});

test("每轮最多取 5 条、新的先取；最新几个一直失败也堵不住后面的", async () => {
  for (const id of ["old", "a", "b", "c", "d", "e"]) save(id);
  const asked: string[] = [];
  const run = jobWith(async (url) => {
    asked.push(new URL(url).hostname.split(".")[0] as string);
    if (url.includes("old")) return "旧的那条";
    throw new Error("连不上");
  });
  await run();
  expect(asked.sort()).toEqual(["a", "b", "c", "d", "e"]);
  pass(1);
  await run();
  expect(clip("old").linkTitle).toBe("旧的那条");
});

test("链接改过的重取；取的那几秒里改了，旧网址的标题也不会安到新网址上", async () => {
  save("moved");
  const change = (text: string) => {
    pass(1);
    store.save(clipTable, { id: "moved", text }, now);
  };
  let isFirst = true;
  const run = jobWith(async (url) => {
    if (isFirst) change("https://second.example/");
    isFirst = false;
    return `${new URL(url).hostname} 的标题`;
  });
  await run();
  expect(titleOf(clip("moved"))).toBeNull();
  await run();
  expect(titleOf(clip("moved"))).toBe("second.example 的标题");
  change("https://third.example/");
  expect(titleOf(clip("moved"))).toBeNull();
  await run();
  expect(titleOf(clip("moved"))).toBe("third.example 的标题");
});

test("看着只能打开一次的链接不替用户先打开；名字里碰巧带 token 的照取", async () => {
  save("magic", "https://a.example/login?token=abc");
  save("reset", "https://a.example/password/reset/abc");
  save("note", "https://a.example/explore/1?xsec_token=abc");
  const readTitle = vi.fn<typeof fetchPageTitle>(async () => "标题");
  await jobWith(readTitle)();
  expect(readTitle.mock.calls.flat()).toEqual(["https://a.example/explore/1?xsec_token=abc"]);
});
