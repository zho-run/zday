import SqliteDatabase from "better-sqlite3";

export type Database = SqliteDatabase.Database;

export function openDatabase(path: string): Database {
  const db = new SqliteDatabase(path);
  db.pragma("journal_mode = WAL");
  db.pragma("synchronous = NORMAL");
  db.pragma("busy_timeout = 5000");
  return db;
}

/** 这个归属的建表步骤走过几步。 */
export function countDoneSteps(db: Database, owner: string): number {
  const found = db.prepare("SELECT done FROM schema_steps WHERE owner = ?").pluck().get(owner);
  return typeof found === "number" ? found : 0;
}

/**
 * 把一个归属（地基或某个功能）的建表步骤走到最新。
 * 步骤只能往后加：已经发布过的那一步不许改，改了旧库不会重走。
 */
export function migrate(db: Database, owner: string, steps: readonly string[]): void {
  db.exec("CREATE TABLE IF NOT EXISTS schema_steps (owner TEXT PRIMARY KEY, done INTEGER NOT NULL)");
  const done = countDoneSteps(db, owner);
  if (done > steps.length) {
    throw new Error(
      `「${owner}」的库走到了第 ${done} 步，程序只认识 ${steps.length} 步：程序比库旧，不能启动`,
    );
  }
  steps.slice(done).forEach((step, offset) => {
    db.transaction(() => {
      db.exec(step);
      db.prepare("INSERT OR REPLACE INTO schema_steps (owner, done) VALUES (?, ?)").run(
        owner,
        done + offset + 1,
      );
    })();
  });
}
