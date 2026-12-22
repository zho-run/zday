import { beforeEach, expect, test } from "vitest";
import { openDatabase } from "#foundation/server/database.ts";
import { createFeatureContext } from "#foundation/server/feature-context.ts";
import { createRowStore, type RowStore } from "#foundation/server/row-store.ts";
import { doneItemTable } from "../define.ts";
import { doneItemServer } from "./index.ts";

const NOW = new Date("2026-12-23T12:00:00.000Z");
let store: RowStore;
let app: ReturnType<NonNullable<typeof doneItemServer.routes>>;

beforeEach(() => {
  const db = openDatabase(":memory:");
  store = createRowStore(db, [doneItemTable], [doneItemServer]);
  app = (doneItemServer.routes as NonNullable<typeof doneItemServer.routes>)(
    createFeatureContext({ db, store, countables: [], now: () => NOW }),
  );
});

const post = (body: unknown) =>
  app.request("/", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
const item = (requestId: string, fields: Record<string, unknown> = {}) => ({
  requestId,
  title: `做了 ${requestId}`,
  doneAt: "2026-12-23T06:20:00.000Z",
  ...fields,
});
const results = async (response: Response) =>
  ((await response.json()) as { results: { requestId: string; result: string }[] }).results.map(
    ({ result }) => result,
  );
const stored = () => store.list(doneItemTable);

test.each([
  ["不存在的日子（会被顺延到 3 月 2 日）", { doneAt: "2026-02-30T00:00:00.000Z" }, "doneAt"],
  ["根本读不出的时刻", { doneAt: "2026-13-01T00:00:00.000Z" }, "doneAt"],
  ["开始晚于完成", { startedAt: "2026-12-23T06:20:00.001Z" }, "startedAt"],
  ["标题全是空白", { title: "  \n " }, "title"],
  ["标题太长", { title: "长".repeat(501) }, "title"],
  ["没有完成时刻", { doneAt: undefined }, "doneAt"],
])("一批里有一条%s：整批退回、一条都没写，并说出是哪条哪项", async (_name, bad, field) => {
  const response = await post({ source: "day-end", items: [item("好的"), item("坏的", bad)] });
  expect(response.status).toBe(400);
  const { error } = (await response.json()) as { error: string };
  expect(error).toContain("第 2 条");
  expect(error).toContain(field);
  expect(stored()).toEqual([]);
});

test("来源名不合规、超过 200 条、不是 JSON，都退回且什么都不写", async () => {
  const tooMany = Array.from({ length: 201 }, (_, index) => item(`第${index}`));
  for (const body of [
    { source: "Day:End", items: [item("a")] },
    { source: "day-end", items: tooMany },
    "不是 JSON",
  ]) {
    expect((await post(body)).status).toBe(400);
  }
  expect(stored()).toEqual([]);
});

test("重复提交只有一行，同一批里重号的第二条也算有过；标题去掉首尾空白", async () => {
  const body = { source: "day-end", items: [item("a", { title: "  写完了  " }), item("a")] };
  expect(await results(await post(body))).toEqual(["added", "existed"]);
  expect(await results(await post(body))).toEqual(["existed", "existed"]);
  expect(stored()).toMatchObject([
    { id: "day-end:a", title: "写完了", source: "day-end", startedAt: null, sourceRef: null },
  ]);
});

test("用户删掉以后，外部程序再提交不会把它弄回来", async () => {
  await post({ source: "day-end", items: [item("a")] });
  store.push(
    {
      requestId: "删掉它的那次",
      changes: [
        { action: "delete", table: "done_items", id: "day-end:a", editedAt: "2026-12-23T12:00:01.000Z" },
      ],
    },
    new Date("2026-12-23T12:00:01.000Z"),
  );
  expect(await results(await post({ source: "day-end", items: [item("a")] }))).toEqual(["existed"]);
  expect(stored()).toEqual([]);
});
