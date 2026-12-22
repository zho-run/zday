import { expect, test } from "vitest";
import { openDatabase } from "./database.ts";
import { createRowStore } from "./row-store.ts";
import { createUsageRoutes } from "./usage-routes.ts";

const setup = () => {
  const db = openDatabase(":memory:");
  createRowStore(db, []);
  const routes = createUsageRoutes({ db, knownParts: new Set(["pebble"]) });
  const report = async (batchId: string, ...counts: object[]) => {
    const body = JSON.stringify({ batchId, device: "web-abc", counts });
    return (await routes.request("/", { method: "POST", body })).status;
  };
  const rows = () => db.prepare("SELECT part, count FROM usage_days ORDER BY part").all();
  return { report, rows };
};
const use = (part: string, count = 1, day = "2026-12-22") => ({ day, part, action: "copy", count });

test("同一批重发只算一次，不同批累加", async () => {
  const { report, rows } = setup();
  expect(await report("batch-0001", use("pebble", 2))).toBe(200);
  expect(await report("batch-0001", use("pebble", 2))).toBe(200);
  expect(await report("batch-0002", use("pebble", 3))).toBe(200);
  expect(rows()).toEqual([{ part: "pebble", count: 5 }]);
});

test("批里有认不出的编号：跳过它，别的照记，不让设备卡在这一批上", async () => {
  const { report, rows } = setup();
  expect(await report("batch-0001", use("拆掉了的功能"), use("pebble"))).toBe(200);
  expect(rows()).toEqual([{ part: "pebble", count: 1 }]);
});

test.each([
  ["没有这一天", use("pebble", 1, "2026-02-30")],
  ["次数是零", use("pebble", 0)],
  ["次数大得离谱", use("pebble", 100_001)],
  ["次数是半次", use("pebble", 1.5)],
])("%s：整批回 400，一笔不记", async (_, bad) => {
  const { report, rows } = setup();
  expect(await report("batch-0001", use("pebble"), bad)).toBe(400);
  expect(rows()).toEqual([]);
});
