import { copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import SqliteDatabase from "better-sqlite3";
import { clockOf, dayOf } from "#core/day.ts";
import type { EditTime } from "#core/edit-time.ts";
import { readSettingValue, settingTable, timeZoneSetting } from "#core/settings.ts";
import { countDoneSteps, type Database } from "./database.ts";
import type { FeatureServer } from "./feature-server.ts";
import { FOUNDATION_STEPS, readLatestSeq, readLedgerIds, replaceLedgerId } from "./ledger.ts";
import type { RowStore } from "./row-store.ts";

const DAY_MS = 86_400_000;
const CHECK_EVERY_MS = 5 * 60_000;
/** 当地过了这个点才拍当天的：半夜还没睡时记的归在前一天那份里。 */
const DAILY_AFTER = "04:00";

export type BackupReason = "daily" | "before-upgrade" | "before-restore";

export interface BackupFile {
  name: string;
  takenAt: EditTime;
  reason: BackupReason;
  latestSeq: number;
  bytes: number;
}

export interface Backups {
  take(reason: BackupReason): Promise<BackupFile>;
  /** 该拍当天的就拍一份，不该就返回 null。 */
  takeIfDue(): Promise<BackupFile | null>;
  /** 新的在前。 */
  list(): BackupFile[];
}

/** 时刻、原因、账本序号都在文件名里，没有另外的登记簿。 */
const FILE_NAME =
  /^zday-(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z-(daily|before-upgrade|before-restore)-(\d+)\.db$/;

const stampOf = (moment: Date) => moment.toISOString().replace(/[-:]|\.\d{3}/g, "");

export const chooseBackupFolder = (databasePath: string, env: NodeJS.ProcessEnv): string =>
  env.ZDAY_BACKUPS || join(dirname(databasePath), "backups");

export const readTimeZone = (store: Pick<RowStore, "list">): string =>
  readSettingValue(
    timeZoneSetting,
    store.list(settingTable, { from: timeZoneSetting.key, to: timeZoneSetting.key })[0],
  );

export function openBackups(options: {
  db: Database;
  folder: string;
  latestSeq: () => number;
  now?: () => Date;
  timeZone: () => string;
  keepDays?: number;
}): Backups {
  const { db, folder, latestSeq, now = () => new Date(), timeZone, keepDays = 7 } = options;
  const list = () => listBackups(folder);
  const take = (reason: BackupReason) => takeBackup(db, folder, reason, latestSeq(), now());

  const pruneDailies = (at: Date) => {
    const oldest = new Date(at.getTime() - keepDays * DAY_MS).toISOString();
    // 不管多旧，最近的几份总要留着：隔了很久才又写入，那次写入可能正是误删
    const dailies = list().filter(({ reason }) => reason === "daily");
    for (const { name, takenAt } of dailies.slice(keepDays)) {
      if (takenAt < oldest) rmSync(join(folder, name), { force: true });
    }
  };

  const takeDaily = async (): Promise<BackupFile | null> => {
    const at = now();
    const zone = timeZone();
    if (clockOf(at.toISOString(), zone) < DAILY_AFTER) return null;
    const last = list().find(({ reason }) => reason === "daily");
    if (last && dayOf(last.takenAt, zone) === dayOf(at, zone)) return null;
    // 比「不一样」而不是「更大」：恢复过备份后序号会变小，比大小的话很多天都不再拍
    if (latestSeq() === (last?.latestSeq ?? 0)) return null;
    const taken = await take("daily");
    pruneDailies(at);
    return taken;
  };

  let running: Promise<BackupFile | null> | null = null;
  return {
    take,
    list,
    takeIfDue: () => {
      running ??= takeDaily().finally(() => {
        running = null;
      });
      return running;
    },
  };
}

/** 启动时问一次，之后每 5 分钟问一次。返回值用来停掉。 */
export function backUpDaily(backups: Pick<Backups, "takeIfDue">): () => void {
  const check = () => {
    backups.takeIfDue().catch((error: unknown) => console.error("这次备份没拍成，过一会儿再试：", error));
  };
  check();
  const timer = setInterval(check, CHECK_EVERY_MS);
  return () => clearInterval(timer);
}

/** 库里已经有东西、程序又带着没走过的建表步骤：升级前要先拍一份。要在建表之前问。 */
export function needsBackupBeforeUpgrade(
  db: Database,
  features: readonly FeatureServer[],
  taken: readonly BackupFile[],
): boolean {
  const hasLedger = db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'ledger'").get() !== undefined;
  if (!hasLedger || readLatestSeq(db) === 0) return false;
  // 升级一直不成、服务器反复重启时，每次都拍会把磁盘写满：这种备份从不清理
  const latestSeq = readLatestSeq(db);
  if (taken.some((file) => file.reason === "before-upgrade" && file.latestSeq === latestSeq)) return false;
  return [{ id: "foundation", migrations: FOUNDATION_STEPS }, ...features].some(
    ({ id, migrations }) => countDoneSteps(db, id) < migrations.length,
  );
}

/**
 * 用一份备份换掉现在的库，要求服务器没开。备份先在旁边备好、换好账本编号，最后一步才改名顶上去，
 * 所以中途哪一步失败，现在的库都还是原样。
 */
export async function restoreBackup(options: {
  databasePath: string;
  backupPath: string;
  backupFolder: string;
  now?: () => Date;
}): Promise<{ savedAs: string | null; brokenAs: string | null }> {
  const { databasePath, backupPath, backupFolder, now = () => new Date() } = options;
  const staged = `${databasePath}.restoring`;
  const current = existsSync(databasePath) ? openStopped(databasePath) : null;
  try {
    const isReadable = current !== null && passesCheck(current);
    mkdirSync(dirname(databasePath), { recursive: true });
    copyFileSync(backupPath, staged);
    relabelStaged(staged, current ? tryReadLedgerIds(current) : []);

    const savedAs = isReadable
      ? (await takeBackup(current, backupFolder, "before-restore", readLatestSeq(current), now())).name
      : null;
    current?.close();
    const brokenAs = current && !isReadable ? `${databasePath}.broken-${stampOf(now())}` : null;
    // 旧库留下的附属文件不能跟新库挨着，SQLite 会把它们当成新库的接着用
    for (const suffix of ["-wal", "-shm", "-journal"]) {
      if (brokenAs && existsSync(databasePath + suffix)) renameSync(databasePath + suffix, brokenAs + suffix);
      else rmSync(databasePath + suffix, { force: true });
    }
    if (brokenAs) renameSync(databasePath, brokenAs);
    renameSync(staged, databasePath);
    return { savedAs, brokenAs };
  } finally {
    current?.close();
    rmSync(staged, { force: true });
  }
}

/** 打开现在的库并确认没有别人开着它：有别的连接时，SQLite 不让退出 WAL 模式。 */
function openStopped(path: string): Database {
  const db = new SqliteDatabase(path, { timeout: 0 });
  try {
    db.pragma("journal_mode = DELETE");
  } catch (error) {
    // 不是「被占用」就是库本身坏了，交给后面的检查
    if (!(error instanceof SqliteDatabase.SqliteError && error.code.startsWith("SQLITE_BUSY"))) return db;
    db.close();
    throw new Error("服务器还开着，先停掉它再恢复");
  }
  return db;
}

function passesCheck(db: Database): boolean {
  try {
    return db.pragma("quick_check", { simple: true }) === "ok";
  } catch {
    return false;
  }
}

function tryReadLedgerIds(db: Database): string[] {
  try {
    return readLedgerIds(db);
  } catch (error) {
    console.warn("现在的库读不出账本编号，只能按备份里记的算：", error);
    return [];
  }
}

function relabelStaged(path: string, formerIds: readonly string[]): void {
  const db = new SqliteDatabase(path);
  try {
    if (!passesCheck(db) || tryReadLedgerIds(db).length === 0)
      throw new Error("这个文件不是完好的 zday 备份");
    replaceLedgerId(db, formerIds);
    db.pragma("journal_mode = DELETE");
  } finally {
    db.close();
  }
}

/** 先写到 .partial，检查过了才改成正式名字：半截的文件不会被当成备份。 */
async function takeBackup(
  db: Database,
  folder: string,
  reason: BackupReason,
  latestSeq: number,
  takenAt: Date,
): Promise<BackupFile> {
  mkdirSync(folder, { recursive: true });
  const name = `zday-${stampOf(takenAt)}-${reason}-${latestSeq}.db`;
  const partial = join(folder, `${name}.partial`);
  try {
    await db.backup(partial);
    const copy = new SqliteDatabase(partial);
    try {
      // 备份出来还是 WAL 模式；改掉，一份备份就只有一个文件
      copy.pragma("journal_mode = DELETE");
      if (!passesCheck(copy)) throw new Error("拍出来的备份是坏的");
    } finally {
      copy.close();
    }
    renameSync(partial, join(folder, name));
  } finally {
    rmSync(partial, { force: true });
  }
  return readBackupFile(folder, name) as BackupFile;
}

/** 名字对不上的文件不归我们管，返回 null。 */
function readBackupFile(folder: string, name: string): BackupFile | null {
  const found = FILE_NAME.exec(name);
  if (!found) return null;
  const [, year, month, day, hour, minute, second, reason, latestSeq] = found;
  return {
    name,
    takenAt: `${year}-${month}-${day}T${hour}:${minute}:${second}.000Z`,
    reason: reason as BackupReason,
    latestSeq: Number(latestSeq),
    bytes: statSync(join(folder, name)).size,
  };
}

function listBackups(folder: string): BackupFile[] {
  if (!existsSync(folder)) return [];
  return readdirSync(folder)
    .sort()
    .reverse()
    .flatMap((name) => readBackupFile(folder, name) ?? []);
}
