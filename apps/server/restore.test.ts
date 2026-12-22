import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import SqliteDatabase from "better-sqlite3";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { LedgerReplacedError, mergeWithServer } from "#foundation/client/sync/sync-once.ts";
import { openBackups, restoreBackup } from "#foundation/server/backup.ts";
import { type Database, openDatabase } from "#foundation/server/database.ts";
import { replaceLedgerId } from "#foundation/server/ledger.ts";
import { type Pebble, pebbleTable } from "#foundation/testing/toy-tables.ts";
import { createTwoDevices, type Device } from "#foundation/testing/two-devices.ts";

let folder: string;
let databasePath: string;
const opened: Database[] = [];

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "zday-restore-"));
  databasePath = join(folder, "zday.db");
});

afterEach(() => {
  for (const db of opened.splice(0)) db.close();
  rmSync(folder, { recursive: true, force: true });
});

const openServerFile = () => {
  const db = openDatabase(databasePath);
  opened.push(db);
  return db;
};

/** 两台设备连着一个存在文件里的服务器，能真的拍备份、停机、恢复、再开。 */
function setup() {
  const devices = createTwoDevices();
  devices.restartServer({ database: openServerFile() });
  // 每份备份差一分钟，名字才不撞
  let taken = 0;
  const takeBackup = async () => {
    taken += 1;
    const backups = openBackups({
      db: devices.serverDb(),
      folder,
      latestSeq: () => devices.server().latestSeq(),
      now: () => new Date(Date.UTC(2026, 11, 22, 8, taken)),
      timeZone: () => "Asia/Shanghai",
    });
    return join(folder, (await backups.take("daily")).name);
  };
  const restore = async (backupPath: string, { isCurrentLost = false } = {}) => {
    devices.serverDb().close();
    if (isCurrentLost) rmSync(databasePath);
    await restoreBackup({ databasePath, backupPath, backupFolder: folder });
    devices.restartServer({ database: openServerFile() });
  };
  return { ...devices, takeBackup, restore };
}

const sortedTexts = (rows: Pebble[]) => rows.map(({ text }) => text).sort();
const textsOn = async (device: Device) => sortedTexts(await device.list(pebbleTable));

test("恢复到旧备份后，设备上比备份新的行回到服务器，另一台也收得到；没变的行不让账本往前走", async () => {
  const { a, b, server, takeBackup, restore } = setup();
  const edited = await a.save(pebbleTable, { text: "备份里的" });
  await a.save(pebbleTable, { text: "一直没动" });
  const removed = await a.save(pebbleTable, { text: "恢复时还没传上去的删除" });
  await a.sync();
  await b.sync();
  const backup = await takeBackup();
  await a.save(pebbleTable, { id: edited.id, text: "备份后改的" });
  await a.save(pebbleTable, { text: "备份后新建的" });
  await a.sync();
  await a.remove(pebbleTable, removed.id);

  await restore(backup);
  const seqInBackup = server().latestSeq();
  await a.sync();
  await b.sync();

  const expected = ["一直没动", "备份后改的", "备份后新建的"].sort();
  expect(sortedTexts(server().list(pebbleTable))).toEqual(expected);
  expect(await textsOn(a)).toEqual(expected);
  expect(await textsOn(b)).toEqual(expected);
  // 改的、建的、删的各占一个序号
  expect(server().latestSeq()).toBe(seqInBackup + 3);
});

test("恢复后旧内容重新传上去，压不掉别的设备后来改的", async () => {
  const { a, b, server, takeBackup, restore } = setup();
  const { id } = await a.save(pebbleTable, { text: "原来的" });
  await a.sync();
  await b.sync();
  await b.save(pebbleTable, { id, text: "另一台后来改的" });
  await b.sync();
  const backup = await takeBackup();

  await restore(backup);
  await a.sync();

  expect(sortedTexts(server().list(pebbleTable))).toEqual(["另一台后来改的"]);
  expect(await textsOn(a)).toEqual(["另一台后来改的"]);
});

test.each([
  ["现在的库还在", false],
  // 只剩备份本身记着的旧编号
  ["第二次恢复时现在的库整个没了", true],
])("连着恢复两次、中间没上过线的设备，它独有的行不丢（%s）", async (_, isCurrentLost) => {
  const { a, b, server, takeBackup, restore } = setup();
  await a.sync();
  await b.sync();
  const beforeAll = await takeBackup();
  await a.save(pebbleTable, { text: "只有甲有" });
  await a.sync();
  await restore(beforeAll);
  await b.sync();
  await restore(await takeBackup(), { isCurrentLost });

  await a.sync();

  expect(sortedTexts(server().list(pebbleTable))).toEqual(["只有甲有"]);
  expect(await textsOn(a)).toEqual(["只有甲有"]);
});

test("恢复过一次后又恢复到更早的备份：见过中间那个编号的设备也不清空", async () => {
  const { a, server, takeBackup, restore } = setup();
  await a.sync();
  const beforeAll = await takeBackup();
  await restore(beforeAll);
  await a.save(pebbleTable, { text: "第一次恢复后写的" });
  await a.sync();

  await restore(beforeAll);
  await a.sync();

  expect(sortedTexts(server().list(pebbleTable))).toEqual(["第一次恢复后写的"]);
});

test("旧编号里没有这台设备见过的那个：不当成恢复，停下来问", async () => {
  const { a, serverDb, server, restartServer } = createTwoDevices();
  await a.save(pebbleTable, { text: "旧库里的" });
  await a.sync();
  restartServer({ newLedger: true });
  // 换上来的库自己也恢复过，带着旧编号，但跟这台设备没关系
  replaceLedgerId(serverDb(), ["别人家的账本"]);
  restartServer();

  await expect(a.sync()).rejects.toThrow(LedgerReplacedError);

  expect(await textsOn(a)).toEqual(["旧库里的"]);
  expect(server().list(pebbleTable)).toEqual([]);
});

test("不换编号地退回旧库（手工把旧文件放回去）：两台各自重新对一遍后两边一样，一条不少", async () => {
  const { a, b, server, serverDb, restartServer } = createTwoDevices();
  await a.save(pebbleTable, { text: "旧的" });
  await a.sync();
  await b.sync();
  const snapshot = serverDb().serialize();
  await a.save(pebbleTable, { text: "甲后来写的" });
  await a.sync();
  await b.save(pebbleTable, { text: "乙后来写的" });
  await b.save(pebbleTable, { text: "服务器不收的", note: "撞约束" });
  await b.sync();
  restartServer({ database: new SqliteDatabase(snapshot) });

  await mergeWithServer(a.db);
  await mergeWithServer(b.db);
  // 不收的那条保持不收，不会又被当成新的排一次
  expect((await b.db.outbox.toArray()).filter(({ blocked }) => blocked)).toHaveLength(1);
  await a.sync();
  await b.sync();
  await a.sync();

  const expected = ["乙后来写的", "旧的", "甲后来写的"].sort();
  expect(sortedTexts(server().list(pebbleTable))).toEqual(expected);
  expect(await textsOn(a)).toEqual(expected);
  expect(await textsOn(b)).toEqual([...expected, "服务器不收的"].sort());
});

/** 一个有一行数据的库，外加它的一份备份；之后又写了一行。 */
async function setupWithBackup() {
  const world = setup();
  await world.a.save(pebbleTable, { text: "备份里的" });
  await world.a.sync();
  const backup = await world.takeBackup();
  await world.a.save(pebbleTable, { text: "现在才有的" });
  await world.a.sync();
  return { ...world, backup };
}
const readTexts = () => {
  const db = new SqliteDatabase(databasePath);
  const texts = db.prepare("SELECT text FROM pebbles ORDER BY text").pluck().all();
  db.close();
  return texts;
};

test("服务器还开着就拒绝恢复，库一点没变", async () => {
  const { backup, serverDb, server } = await setupWithBackup();

  await expect(restoreBackup({ databasePath, backupPath: backup, backupFolder: folder })).rejects.toThrow(
    "服务器还开着",
  );

  expect(sortedTexts(server().list(pebbleTable))).toEqual(["备份里的", "现在才有的"].sort());
  expect(serverDb().pragma("journal_mode", { simple: true })).toBe("wal");
  expect(readdirSync(folder).filter((name) => /before-restore|restoring/.test(name))).toEqual([]);
});

test("给错了文件（不是备份）：现在的库原样不动，也不留半截文件", async () => {
  const { serverDb } = await setupWithBackup();
  serverDb().close();
  const junk = join(folder, "照片.db");
  writeFileSync(junk, "这不是数据库".repeat(200));
  const before = readTexts();

  await expect(restoreBackup({ databasePath, backupPath: junk, backupFolder: folder })).rejects.toThrow();

  expect(readTexts()).toEqual(before);
  expect(existsSync(`${databasePath}.restoring`)).toBe(false);
});

test("现在的库坏得读不了：照样能恢复，坏文件改名留着", async () => {
  const { backup, serverDb } = await setupWithBackup();
  serverDb().close();
  const broken = "磁盘写坏了".repeat(1000);
  writeFileSync(databasePath, broken);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);

  const { savedAs, brokenAs } = await restoreBackup({
    databasePath,
    backupPath: backup,
    backupFolder: folder,
  });

  expect(savedAs).toBeNull();
  expect(readFileSync(brokenAs as string, "utf8")).toBe(broken);
  expect(readTexts()).toEqual(["备份里的"]);
});

test("命令行恢复：服务器开着时退出码非 0；停掉后换上备份，恢复前的样子另拍一份", async () => {
  const { backup, serverDb } = await setupWithBackup();
  const runRestore = () =>
    spawnSync("node", [fileURLToPath(new URL("restore.ts", import.meta.url)), backup], {
      env: { ...process.env, ZDAY_DB: databasePath, ZDAY_BACKUPS: folder },
      encoding: "utf8",
    });
  expect(runRestore().status).toBe(1);
  serverDb().close();

  const done = runRestore();

  expect(done.stderr).not.toContain("Error");
  expect(done.status).toBe(0);
  expect(readTexts()).toEqual(["备份里的"]);
  expect(readdirSync(folder).filter((name) => name.includes("-before-restore-"))).toHaveLength(1);
});
