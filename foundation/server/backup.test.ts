import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { pebbleServer, pebbleTable } from "#foundation/testing/toy-tables.ts";
import { needsBackupBeforeUpgrade, openBackups } from "./backup.ts";
import { type Database, openDatabase } from "./database.ts";
import { createRowStore } from "./row-store.ts";

let folder: string;
let db: Database;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "zday-backup-"));
  db = openDatabase(":memory:");
});

afterEach(() => {
  db.close();
  rmSync(folder, { recursive: true, force: true });
});

/** 时区故意不用本机的：纽约的凌晨 4 点是 09:00Z。 */
function setup(start = "2026-12-22T09:00:00.000Z") {
  const store = createRowStore(db, [pebbleTable], [pebbleServer]);
  let clock = new Date(start);
  const backups = openBackups({
    db,
    folder,
    latestSeq: () => store.latestSeq(),
    now: () => clock,
    timeZone: () => "America/New_York",
  });
  return {
    backups,
    write: (text: string) => store.save(pebbleTable, { id: text, text }, clock),
    setNow: (moment: string) => {
      clock = new Date(moment);
    },
  };
}
const names = () => readdirSync(folder).sort();

test("同时来问几次，只拍一份", async () => {
  const { backups, write } = setup();
  write("一");

  const taken = await Promise.all([backups.takeIfDue(), backups.takeIfDue(), backups.takeIfDue()]);

  expect(names()).toEqual(["zday-20261222T090000Z-daily-1.db"]);
  expect(new Set(taken.map((file) => file?.name)).size).toBe(1);
});

test("当地 4 点前不拍，一天只拍一份，没有新写入的第二天不拍", async () => {
  const { backups, write, setNow } = setup();
  write("一");
  setNow("2026-12-22T08:59:00.000Z");
  expect(await backups.takeIfDue()).toBeNull();
  setNow("2026-12-22T09:00:00.000Z");
  expect(await backups.takeIfDue()).toMatchObject({ reason: "daily", latestSeq: 1 });
  write("二");
  setNow("2026-12-22T20:00:00.000Z");
  expect(await backups.takeIfDue()).toBeNull();
  setNow("2026-12-23T09:00:00.000Z");
  expect(await backups.takeIfDue()).toMatchObject({ latestSeq: 2 });
  setNow("2026-12-24T09:00:00.000Z");
  expect(await backups.takeIfDue()).toBeNull();
  expect(names()).toHaveLength(2);
});

test("恢复过旧备份、账本序号变小了：第二天照样拍，不会一直停着", async () => {
  const { backups, write, setNow } = setup();
  write("一");
  writeFileSync(join(folder, "zday-20261221T090000Z-daily-500.db"), "");
  setNow("2026-12-23T09:00:00.000Z");
  expect(await backups.takeIfDue()).toMatchObject({ latestSeq: 1 });
});

test("隔了一个月才又写入：之前那几份每日备份还留着，误删了还有得恢复", async () => {
  const { backups, write } = setup();
  write("一");
  const old = Array.from({ length: 8 }, (_, day) => `zday-2026111${day}T090000Z-daily-1.db`);
  for (const name of old) writeFileSync(join(folder, name), "");
  write("二");
  await backups.takeIfDue();
  // 连新拍的一共留 7 份
  expect(names()).toEqual([...old.slice(2), "zday-20261222T090000Z-daily-2.db"]);
});

test("清理只删过期的每日备份，升级前、恢复前的和认不出的文件都不碰", async () => {
  const { backups, write } = setup();
  write("一");
  const kept = [
    ...[15, 16, 17, 18, 19, 20, 21].map((day) => `zday-202612${day}T090000Z-daily-1.db`),
    "zday-20260101T000000Z-before-upgrade-1.db",
    "zday-20260101T000000Z-before-restore-1.db",
    "zday-20260101T000000Z-daily.db",
    "手动拷的.db",
  ];
  for (const name of [...kept, "zday-20261214T090000Z-daily-1.db"]) writeFileSync(join(folder, name), "");
  // 上一份每日备份的序号比现在小，这次才会拍、拍完才清理
  write("二");

  await backups.takeIfDue();

  expect(names()).toEqual([...kept, "zday-20261222T090000Z-daily-2.db"].sort());
});

test("备份是能单独打开的完整库", async () => {
  const { backups, write } = setup();
  write("一");
  const { name, bytes } = await backups.take("before-restore");
  const copy = openDatabase(join(folder, name));
  expect(copy.prepare("SELECT text FROM pebbles").pluck().all()).toEqual(["一"]);
  copy.close();
  expect(bytes).toBeGreaterThan(0);
  expect(backups.list()).toMatchObject([{ name, takenAt: "2026-12-22T09:00:00.000Z" }]);
});

test("升级前要拍：库里有东西又有没走过的步骤；新库、没步骤可走时不拍", () => {
  const upgraded = { ...pebbleServer, migrations: [...pebbleServer.migrations, "SELECT 1"] };
  expect(needsBackupBeforeUpgrade(db, [upgraded], [])).toBe(false);
  const { write } = setup();
  expect(needsBackupBeforeUpgrade(db, [upgraded], [])).toBe(false);
  write("一");
  expect(needsBackupBeforeUpgrade(db, [pebbleServer], [])).toBe(false);
  expect(needsBackupBeforeUpgrade(db, [upgraded], [])).toBe(true);
});

test("升级一直不成、反复重启：内容没变就不再拍，免得写满磁盘", async () => {
  const upgraded = { ...pebbleServer, migrations: [...pebbleServer.migrations, "SELECT 1"] };
  const { write, backups } = setup();
  write("一");
  await backups.take("before-upgrade");
  expect(needsBackupBeforeUpgrade(db, [upgraded], backups.list())).toBe(false);
  write("二");
  expect(needsBackupBeforeUpgrade(db, [upgraded], backups.list())).toBe(true);
});
