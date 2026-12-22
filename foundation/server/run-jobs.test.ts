import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { pebbleServer, pebbleTable } from "#foundation/testing/toy-tables.ts";
import { type Database, openDatabase } from "./database.ts";
import { createFeatureContext } from "./feature-context.ts";
import type { DeliveredText, FeatureServer, ServerJob } from "./feature-server.ts";
import { createRowStore, type RowStore } from "./row-store.ts";
import { startJobs } from "./run-jobs.ts";

const MINUTE = 60_000;
let db: Database;
let store: RowStore;
let stop: () => void = () => undefined;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime("2026-12-22T08:00:00.000Z");
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  db = openDatabase(":memory:");
  store = createRowStore(db, [pebbleTable], [pebbleServer]);
});
afterEach(() => {
  stop();
  vi.useRealTimers();
});

/** 重新开机：停掉旧的定时器，用同一个库再起一遍。 */
const start = (...features: FeatureServer[]) => {
  stop();
  const context = createFeatureContext({ db, store, countables: [] });
  stop = startJobs({ db, store, context, features });
};
const feature = (id: string, ...jobs: ServerJob[]): FeatureServer => ({ id, migrations: [], jobs });
const job = (run: ServerJob["run"], extra: Partial<ServerJob> = {}): ServerJob => ({
  name: "toy.job",
  everyMinutes: 10,
  run,
  ...extra,
});
const nothing = () => vi.fn<ServerJob["run"]>(async () => null);
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
/** 设备或外部程序写了点东西。 */
const write = (id: string) => void store.save(pebbleTable, { id, text: id }, new Date());

test("一个任务报错，别的照跑，它自己下一轮也还跑", async () => {
  const broken = vi.fn<ServerJob["run"]>(async () => {
    throw new Error("坏了");
  });
  const fine = nothing();
  start(feature("a", job(broken, { name: "a.job" })), feature("b", job(fine, { name: "b.job" })));
  await pass(0);
  await pass(10 * MINUTE);
  expect([broken.mock.calls.length, fine.mock.calls.length]).toEqual([2, 2]);
});

test("上一轮还没跑完，不会再开第二个", async () => {
  const unfinished = Promise.withResolvers<null>();
  const run = vi.fn<ServerJob["run"]>(() => unfinished.promise);
  start(feature("a", job(run, { afterWrites: true })));
  await pass(0);
  write("one");
  await pass(30 * MINUTE);
  expect(run).toHaveBeenCalledTimes(1);
  // 跑的途中来过改动，跑完补一次
  unfinished.resolve(null);
  await pass(1_000);
  expect(run).toHaveBeenCalledTimes(2);
});

test("重启不会提前跑，到点才跑", async () => {
  const run = nothing();
  start(feature("a", job(run)));
  await pass(4 * MINUTE);
  start(feature("a", job(run)));
  await pass(6 * MINUTE - 1);
  expect(run).toHaveBeenCalledTimes(1);
  await pass(1);
  expect(run).toHaveBeenCalledTimes(2);
});

test("服务器的钟往回调了很多：最多等一个间隔就接着跑", async () => {
  const run = nothing();
  start(feature("a", job(run)));
  await pass(0);
  // 只退三天：退太多超出定时器的上限，Node 会当成 1 毫秒，看不出有没有卡住
  vi.setSystemTime("2026-12-19T08:00:00.000Z");
  start(feature("a", job(run)));
  await pass(10 * MINUTE);
  expect(run).toHaveBeenCalledTimes(2);
});

test("连着落库好几次只补跑一次；没声明的任务不跟着跑", async () => {
  const watching = nothing();
  const regular = nothing();
  start(feature("a", job(watching, { name: "a.job", afterWrites: true }), job(regular)));
  await pass(0);
  for (const id of ["one", "two", "three"]) write(id);
  await pass(5_000);
  expect([watching.mock.calls.length, regular.mock.calls.length]).toEqual([2, 1]);
});

test("任务自己写东西不会把自己又叫起来", async () => {
  let count = 0;
  const run = vi.fn<ServerJob["run"]>(async (context) => {
    count += 1;
    context.addOnce(pebbleTable, { id: `made-${count}`, text: "任务写的" });
    context.writeServerFields(pebbleTable, `made-${count}`, { badge: "补的" });
    return null;
  });
  start(feature("a", job(run, { afterWrites: true })));
  await pass(9 * MINUTE);
  expect(run).toHaveBeenCalledTimes(1);
});

test("跑出的文字递给每个收文字的功能，收的那个报错不影响别的", async () => {
  const delivered: DeliveredText = { id: "report-1", text: "报告", sourceLabel: "测试" };
  const received: string[] = [];
  const receiver = (id: string): FeatureServer => ({
    id,
    migrations: [],
    receiveText: (_, { text }) => void received.push(`${id}:${text}`),
  });
  const failing: FeatureServer = {
    id: "failing",
    migrations: [],
    receiveText: () => {
      throw new Error("收不下");
    },
  };
  const run = vi.fn<ServerJob["run"]>(async () => delivered);
  start(feature("a", job(run)), failing, receiver("b"), receiver("c"));
  await pass(0);
  expect(received).toEqual(["b:报告", "c:报告"]);
});

test("没有功能收文字也不报错", async () => {
  start(
    feature(
      "a",
      job(async () => ({ id: "r", text: "报告", sourceLabel: "测试" })),
    ),
  );
  await pass(0);
  expect(console.error).not.toHaveBeenCalled();
});
