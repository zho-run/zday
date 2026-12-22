import "fake-indexeddb/auto";
import { expect, test } from "vitest";
import { pullRequestSchema, pushRequestSchema } from "#core/sync-protocol.ts";
import { LocalDb } from "#foundation/client/local-db.ts";
import { listRows, removeRow, saveRow } from "#foundation/client/rows.ts";
import { mergeWithServer, type SyncRequest, syncOnce } from "#foundation/client/sync/sync-once.ts";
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
  const serverDb = openDatabase(":memory:");
  const store = createRowStore(serverDb, timeDefine.tables, [timeServer]);
  let beforeReply: (() => Promise<unknown>) | null = null;
  const request: SyncRequest = async (path, body) => {
    const sent = JSON.parse(JSON.stringify(body));
    const reply =
      path === "/api/sync/push"
        ? store.push(pushRequestSchema.parse(sent), tick())
        : store.pull(pullRequestSchema.parse(sent).since, pullRequestSchema.parse(sent).limit, tick());
    const act = beforeReply;
    beforeReply = null;
    await act?.();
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
    /** 服务器处理完、回执还没到时，设备上又发生的事。 */
    beforeNextReply: (act: () => Promise<unknown>) => {
      beforeReply = act;
    },
    /** 不经整理直接落库，像导入那样。 */
    importRow: (id: string, from: number, to: number) =>
      createRowStore(serverDb, timeDefine.tables, [{ ...timeServer, tidy: {} }]).save(
        timeEntryTable,
        { id, categoryId: id, startAt: hour(from), endAt: hour(to), note: null, via: "import" },
        tick(),
      ),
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

test.each([
  ["首尾相接", [4, 6], [6, 7]],
  ["后记的压住先记的尾巴", [4, 6], [5, 7]],
  ["先记后面再记前面", [6, 7], [4, 6]],
  ["隔开", [2, 3], [6, 7]],
])("断网在长记录中间连记两段（%s）：联网后跟断网时看到的一样，剩下的半截不丢", async (_, one, two) => {
  const devices = createDevices();
  await devices.a.save(0, 10, "长", "x");
  await devices.a.sync();
  await devices.a.save(one[0] as number, one[1] as number, "一", "m1");
  await devices.a.save(two[0] as number, two[1] as number, "二", "m2");
  const seen = shape(await devices.a.list());
  expect(await settle(devices)).toEqual(seen);
});

test.each<[string, (a: Devices["a"], tail: string) => Promise<unknown>]>([
  ["挪走并改了分类", (a, tail) => a.save(20, 22, "别的", tail)],
  ["缩短", (a, tail) => a.save(5, 7, "长", tail)],
  ["删掉", (a, tail) => a.remove(tail)],
  ["插进来的又挪走", (a) => a.save(30, 31, "短", "m")],
])("断网插记一段、再把切出来的后半段%s，最后补备注：联网后一样不少，也不长回去", async (_, act) => {
  const devices = createDevices();
  const { a } = devices;
  await a.save(0, 10, "长", "x");
  await a.sync();
  await a.save(4, 5, "短", "m");
  const tail = (await a.list()).find(({ startAt }) => startAt === hour(5))?.id as string;
  await act(a, tail);
  await a.note("m", "补一句");
  const seen = shape(await a.list());
  expect(await settle(devices)).toEqual(seen);
});

test("只有一台设备在记：怎么记、什么时候联网，传完都跟传之前一模一样", async () => {
  for (let seed = 1; seed <= 40; seed += 1) {
    const devices = createDevices();
    const { a } = devices;
    const random = randomFrom(seed * 7919);
    for (let step = 0; step < 30; step += 1) {
      const known = byId(await a.list());
      const picked = known[random(Math.max(known.length, 1))];
      const from = random(24);
      const act = random(8);
      if (picked && act <= 1) await a.save(from, from + 1 + random(8), picked.categoryId, picked.id);
      else if (picked && act === 2) await a.note(picked.id, `第${step}次`);
      else if (picked && act === 3) await a.remove(picked.id);
      else if (act >= 6) {
        const seen = byId(await a.list());
        await a.sync();
        expect(byId(await a.list()), `种子 ${seed} 第 ${step} 步`).toEqual(seen);
        expect(byId(devices.serverRows()), `种子 ${seed} 第 ${step} 步`).toEqual(seen);
      } else await a.save(from, from + 1 + random(8), `第${step}次`);
    }
  }
}, 60_000);

test.each<[string, (devices: Devices) => Promise<unknown>, string[]]>([
  ["补了备注", ({ b }) => b.note("w", "补一句"), ["散步[0,1)", "工作[1,3)"]],
  ["把它挪开", ({ b }) => b.save(20, 21, "散步", "w"), ["工作[1,3)", "散步[20,21)"]],
  ["把它删掉", ({ b }) => b.remove("w"), ["工作[1,3)"]],
])("一台把一段拉长、盖掉了后一条，另一台后来%s：拉长作废，后一条不能跟着没了", async (_, act, left) => {
  for (const isMovedOn of [false, true]) {
    const devices = createDevices();
    const { a, b } = devices;
    await a.save(0, 1, "散步", "w");
    await a.save(1, 3, "工作", "x");
    await a.sync();
    await b.sync();
    await a.save(0, 3, "散步", "w");
    if (isMovedOn) await a.save(30, 31, "散步", "w");
    await act(devices);
    expect(await settle(devices, "ba")).toEqual(left);
  }
});

test("拉长作废的同一批里，还在另一条长记录中间连记了两段：剩下的半截也不丢", async () => {
  const devices = createDevices();
  const { a, b } = devices;
  await a.save(20, 21, "散步", "w");
  await a.save(0, 10, "长", "x");
  await a.sync();
  await b.sync();
  await a.save(20, 22, "散步", "w");
  await a.save(4, 6, "一", "m1");
  await a.save(6, 7, "二", "m2");
  await b.note("w", "补一句");
  expect(await settle(devices, "ba")).toEqual(["长[0,4)", "一[4,6)", "二[6,7)", "长[7,10)", "散步[20,21)"]);
});

test("上传途中在刚传的那段里插记一段、又挪走：裁短了的样子还要再传，不能照迟到的回执算传过了", async () => {
  const devices = createDevices();
  const { a } = devices;
  await a.save(0, 10, "长", "x");
  devices.beforeNextReply(async () => {
    await a.save(4, 5, "短", "m");
    await a.save(20, 21, "短", "m");
  });
  expect(await settle(devices)).toEqual(["长[0,4)", "长[5,10)", "短[20,21)"]);
});

test("断网在长记录里插了两段又删掉一段：联网后删掉的地方还空着", async () => {
  const devices = createDevices();
  const { a } = devices;
  // 编号排最后：切出来的几段先传，这一条还没轮到
  await a.save(0, 10, "长", "z");
  await a.sync();
  await a.save(2, 3, "一");
  await a.save(6, 7, "二", "m");
  await a.remove("m");
  expect(await settle(devices)).toEqual(["长[0,2)", "一[2,3)", "长[3,6)", "长[7,10)"]);
});

test("导入的旧记录本来就叠着：设备把同样的内容整个重传一遍，不会借机裁掉它们", async () => {
  const devices = createDevices();
  devices.importRow("睡觉", 0, 8);
  devices.importRow("看书", 1, 2);
  await devices.a.sync();
  await mergeWithServer(devices.a.db);
  expect(await settle(devices)).toEqual(["睡觉[0,8)", "看书[1,2)"]);
});

test("改完以后同一条又改了别的：旧的撤销不撤，不会把后改的悄悄冲掉", async () => {
  const { a } = createDevices();
  await a.save(0, 10, "甲", "x");
  const change = await saveEntry(a.db, { id: "x", note: "备注" });
  await saveEntry(a.db, { id: "x", categoryId: "乙" });
  expect(await undoChange(a.db, change)).toBe(false);
  expect(await a.list()).toMatchObject([{ categoryId: "乙", note: "备注" }]);
});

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
