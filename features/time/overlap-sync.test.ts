import "fake-indexeddb/auto";
import { expect, test } from "vitest";
import { pullRequestSchema, pushRequestSchema } from "#core/sync-protocol.ts";
import { LocalDb } from "#foundation/client/local-db.ts";
import { listRows, removeRow, saveRow } from "#foundation/client/rows.ts";
import { type SyncRequest, syncOnce } from "#foundation/client/sync/sync-once.ts";
import { openDatabase } from "#foundation/server/database.ts";
import { createRowStore } from "#foundation/server/row-store.ts";
import { saveEntry, undoChange } from "./client/change-entries.ts";
import { timeClient } from "./client/index.ts";
import { categoryTable, type TimeEntry, timeDefine, timeEntryTable } from "./define.ts";
import { timeServer } from "./server/index.ts";

const HOUR = 3_600_000;
const BASE = Date.parse("2026-12-01T00:00:00.000Z");
const hour = (count: number) => new Date(BASE + count * HOUR).toISOString();
let openedCount = 0;

/** 两台设备加一个服务器，全在内存里；钟只在这里走。 */
function createDevices() {
  let clock = Date.parse("2026-12-22T08:00:00.000Z");
  const tick = () => new Date(++clock);
  const store = createRowStore(openDatabase(":memory:"), timeDefine.tables, [timeServer]);
  const request: SyncRequest = async (path, body) => {
    const sent = JSON.parse(JSON.stringify(body));
    const reply =
      path === "/api/sync/push"
        ? store.push(pushRequestSchema.parse(sent), tick())
        : store.pull(pullRequestSchema.parse(sent).since, pullRequestSchema.parse(sent).limit, tick());
    return JSON.parse(JSON.stringify(reply));
  };
  const device = () => {
    openedCount += 1;
    const db = new LocalDb({
      tables: timeDefine.tables,
      features: [timeClient],
      name: `time-${openedCount}`,
    });
    return {
      db,
      save: (from: number, to: number, categoryId: string, id?: string) =>
        saveRow(
          db,
          timeEntryTable,
          { id, categoryId, startAt: hour(from), endAt: hour(to), via: "manual" },
          tick(),
        ),
      note: (id: string, note: string) => saveRow(db, timeEntryTable, { id, note }, tick()),
      addCategories: async (count: number) => {
        for (let index = 0; index < count; index += 1) {
          const fields = { id: `c${index}`, name: `类 ${index}`, color: "#3b82f6", sortOrder: index };
          await saveRow(db, categoryTable, fields, tick());
        }
      },
      remove: (id: string) => removeRow(db, timeEntryTable, id, tick()),
      list: () => listRows(db, timeEntryTable),
      sync: () => syncOnce({ db, request }),
    };
  };
  return {
    a: device(),
    b: device(),
    serverRows: () => store.list(timeEntryTable),
  };
}

type Devices = ReturnType<typeof createDevices>;
const shape = (entries: TimeEntry[]) =>
  [...entries]
    .sort((x, y) => (x.startAt < y.startAt ? -1 : 1))
    .map(
      ({ categoryId, startAt, endAt }) =>
        `${categoryId}[${(Date.parse(startAt) - BASE) / HOUR},${(Date.parse(endAt) - BASE) / HOUR})`,
    );
const byId = (entries: TimeEntry[]) => [...entries].sort((x, y) => (x.id < y.id ? -1 : 1));

/** 各同步两遍后，两台设备和服务器逐行相等。 */
async function settle({ a, b, serverRows }: Devices, order: "ab" | "ba" = "ab") {
  const pair = order === "ab" ? [a, b] : [b, a];
  for (const device of [...pair, ...pair]) await device.sync();
  const server = byId(serverRows());
  expect(byId(await a.list())).toEqual(server);
  expect(byId(await b.list())).toEqual(server);
  return shape(server);
}

test.each(["ab", "ba"] as const)(
  "两台断网各记了重叠的一段（%s 先联网）：后记的完整，总时长不多不少",
  async (order) => {
    const devices = createDevices();
    await devices.a.save(0, 10, "先");
    await devices.b.save(4, 12, "后");
    expect(await settle(devices, order)).toEqual(["先[0,4)", "后[4,12)"]);
  },
);

test("断网时把一段挪走、原处另记一段：联网后服务器不能从挪走前的旧样子多切出一块", async () => {
  // 编号决定没按时间排时谁先传，让晚改的排前面
  const devices = createDevices();
  await devices.a.save(0, 10, "旧", "z");
  await devices.a.sync();
  await devices.a.save(20, 22, "旧", "z");
  await devices.a.save(4, 6, "新", "a");
  expect(await settle(devices)).toEqual(["新[4,6)", "旧[20,22)"]);
});

test("挪走一段、原处补一段、又改了挪走那段的备注：同样不多切出一块", async () => {
  const devices = createDevices();
  await devices.a.save(0, 10, "旧", "z");
  await devices.a.sync();
  await devices.a.save(20, 22, "旧", "z");
  await devices.a.save(4, 6, "新", "a");
  await devices.a.note("z", "补一句");
  expect(await settle(devices)).toEqual(["新[4,6)", "旧[20,22)"]);
});

test("同一批里后面那行没被收下：它在服务器上的样子照样要给前面的让位", async () => {
  const devices = createDevices();
  await devices.a.save(0, 10, "旧", "z");
  await devices.a.sync();
  await devices.b.sync();
  await devices.a.save(20, 22, "旧", "z");
  await devices.a.save(4, 6, "新", "a");
  await devices.a.note("z", "补一句");
  // 另一台改得更晚、先传上去，a 这边对 z 的改动全都作废
  await devices.b.save(2, 12, "旧", "z");
  expect(await settle(devices, "ba")).toEqual(["旧[2,12)"]);
});

// 编号决定切出来的后一段排在原行前面还是后面，两头都要试
test.each(["a", "z"])("一台刚补了备注，另一台没看到、在里面另记一段：不会叠出两条（编号 %s）", async (id) => {
  const devices = createDevices();
  await devices.a.save(0, 10, "长", id);
  await devices.a.sync();
  await devices.b.sync();
  await devices.a.note(id, "补一句");
  await devices.a.sync();
  await devices.b.save(4, 5, "短", "m");
  expect(await settle(devices)).toEqual(["长[0,4)", "短[4,5)", "长[5,10)"]);
});

test("挪走一段、原处补一段，中间隔着几百条别的：不会因为分批传又多切出一块", async () => {
  const devices = createDevices();
  await devices.a.save(0, 10, "旧", "z");
  await devices.a.sync();
  await devices.a.save(20, 22, "旧", "z");
  await devices.a.save(4, 6, "新", "a");
  await devices.a.addCategories(500);
  await devices.a.note("z", "补一句");
  expect(await settle(devices)).toEqual(["新[4,6)", "旧[20,22)"]);
}, 30_000);

test("改短以后又在空出来的地方记了别的：旧的撤销不撤，不会把后记的盖掉", async () => {
  const { a } = createDevices();
  await a.save(0, 10, "先记的", "x");
  const change = await saveEntry(a.db, { id: "x", endAt: hour(5) });
  await a.save(5, 12, "后记的");
  expect(await undoChange(a.db, change)).toBe(false);
  expect(shape(await a.list())).toEqual(["先记的[0,5)", "后记的[5,12)"]);
});

test("改起止盖掉别的记录、传上去以后再撤销：服务器跟着回到原样，不多出一块", async () => {
  const devices = createDevices();
  await devices.a.save(4, 6, "盖住的", "a");
  await devices.a.save(20, 22, "改的", "z");
  await devices.a.sync();
  const change = await saveEntry(devices.a.db, { id: "z", startAt: hour(0), endAt: hour(10) });
  expect(await settle(devices)).toEqual(["改的[0,10)"]);
  await undoChange(devices.a.db, change);
  expect(await settle(devices)).toEqual(["盖住的[4,6)", "改的[20,22)"]);
});

test("开始得很早的长记录（隔了好几天）照样被裁，不会两条叠着", async () => {
  const { a } = createDevices();
  await a.save(0, 200, "长");
  await a.save(150, 151, "新");
  expect(shape(await a.list())).toEqual(["长[0,150)", "新[150,151)", "长[151,200)"]);
});

/** 固定种子的随机数，红了能原样重放。 */
function randomFrom(seed: number) {
  let state = seed;
  return (limit: number) => {
    state = (state * 48271) % 2147483647;
    return state % limit;
  };
}

test("两台设备交替乱记、时通时断：最后三处一样，每个小时归最后写它的那次，不多不少", async () => {
  for (let seed = 1; seed <= 15; seed += 1) {
    const devices = createDevices();
    const random = randomFrom(seed);
    const owners = new Map<number, string>();
    for (let step = 0; step < 12; step += 1) {
      const device = random(2) === 0 ? devices.a : devices.b;
      const from = random(20);
      const to = from + 1 + random(6);
      await device.save(from, to, `第${step}次`);
      for (let at = from; at < to; at += 1) owners.set(at, `第${step}次`);
      if (random(4) === 0) await device.sync();
    }
    await settle(devices, seed % 2 === 0 ? "ab" : "ba");
    const covered = new Map<number, string>();
    for (const { categoryId, startAt, endAt } of devices.serverRows()) {
      for (let at = (Date.parse(startAt) - BASE) / HOUR; at < (Date.parse(endAt) - BASE) / HOUR; at += 1) {
        expect(covered.has(at), `种子 ${seed} 第 ${at} 小时叠了两条`).toBe(false);
        covered.set(at, categoryId);
      }
    }
    expect(
      [...covered].sort(([x], [y]) => x - y),
      `种子 ${seed}`,
    ).toEqual([...owners].sort(([x], [y]) => x - y));
  }
});

test("再加上乱挪、乱补备注、乱删：三处仍然一样，任何时刻都不叠着两条", async () => {
  for (let seed = 101; seed <= 125; seed += 1) {
    const devices = createDevices();
    const random = randomFrom(seed);
    for (let step = 0; step < 16; step += 1) {
      const device = random(2) === 0 ? devices.a : devices.b;
      const known = byId(await device.list());
      const picked = known[random(Math.max(known.length, 1))];
      const from = random(20);
      const act = random(5);
      if (picked && act === 0) await device.save(from, from + 1 + random(6), picked.categoryId, picked.id);
      else if (picked && act === 1) await device.note(picked.id, `第${step}次`);
      else if (picked && act === 2) await device.remove(picked.id);
      else await device.save(from, from + 1 + random(6), `第${step}次`);
      if (random(4) === 0) await device.sync();
    }
    await settle(devices, seed % 2 === 0 ? "ab" : "ba");
    const ordered = [...devices.serverRows()].sort((x, y) => (x.startAt < y.startAt ? -1 : 1));
    for (const [index, entry] of ordered.entries()) {
      const next = ordered[index + 1];
      if (next) expect(entry.endAt <= next.startAt, `种子 ${seed} 叠了两条`).toBe(true);
    }
  }
});
