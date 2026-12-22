import { randomUUID } from "node:crypto";
import type { Database } from "./database.ts";

export const FOUNDATION_STEPS: readonly string[] = [
  `
  CREATE TABLE foundation_state (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE ledger (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    table_name TEXT NOT NULL,
    row_id TEXT NOT NULL,
    UNIQUE (table_name, row_id)
  );
  CREATE TABLE deleted_rows (
    table_name TEXT NOT NULL,
    row_id TEXT NOT NULL,
    edited_at TEXT NOT NULL,
    PRIMARY KEY (table_name, row_id)
  );
  CREATE TABLE replaced_rows (
    id INTEGER PRIMARY KEY,
    table_name TEXT NOT NULL,
    row_id TEXT NOT NULL,
    row_json TEXT NOT NULL,
    reason TEXT NOT NULL CHECK (reason IN ('edited', 'deleted', 'trimmed', 'late')),
    replaced_at TEXT NOT NULL
  );
  CREATE INDEX replaced_rows_by_time ON replaced_rows (replaced_at);
  CREATE TABLE push_receipts (
    request_id TEXT PRIMARY KEY,
    response_json TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX push_receipts_by_time ON push_receipts (created_at);
  `,
  `
  CREATE TABLE settings (
    id TEXT PRIMARY KEY,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    value TEXT
  );
  CREATE TABLE usage_days (
    day TEXT NOT NULL,
    part TEXT NOT NULL,
    action TEXT NOT NULL,
    device TEXT NOT NULL,
    count INTEGER NOT NULL,
    PRIMARY KEY (day, part, action, device)
  );
  CREATE TABLE usage_batches (batch_id TEXT PRIMARY KEY, received_at TEXT NOT NULL);
  CREATE TABLE job_runs (name TEXT PRIMARY KEY, last_run_at TEXT NOT NULL);
  `,
];

export interface LedgerEntry {
  seq: number;
  table: string;
  id: string;
}

/** 账本：每行只留最新的一个序号，序号只增不减。设备记住读到哪了，下次从那里往后要。 */
export interface Ledger {
  ledgerId: string;
  formerLedgerIds: string[];
  latestSeq(): number;
  record(table: string, id: string): void;
  listSince(since: number, limit: number): LedgerEntry[];
}

const readState = (db: Database, key: "ledgerId" | "formerLedgerIds") =>
  db.prepare("SELECT value FROM foundation_state WHERE key = ?").pluck().get(key) as string | undefined;

const readFormerLedgerIds = (db: Database) =>
  JSON.parse(readState(db, "formerLedgerIds") ?? "[]") as string[];

/** 这个库认过的全部账本编号，现在用的排在最后。 */
export function readLedgerIds(db: Database): string[] {
  const current = readState(db, "ledgerId");
  return [...readFormerLedgerIds(db), ...(current === undefined ? [] : [current])];
}

/** 换一个新编号，原来的和 extra 都记成旧编号。只在服务器没开时用：开着的账本不会重读。 */
export function replaceLedgerId(db: Database, extraFormerIds: readonly string[] = []): string {
  const next = randomUUID();
  const write = db.prepare("INSERT OR REPLACE INTO foundation_state (key, value) VALUES (?, ?)");
  db.transaction(() => {
    write.run("formerLedgerIds", JSON.stringify([...new Set([...readLedgerIds(db), ...extraFormerIds])]));
    write.run("ledgerId", next);
  })();
  return next;
}

export const readLatestSeq = (db: Database): number =>
  db.prepare("SELECT COALESCE(MAX(seq), 0) FROM ledger").pluck().get() as number;

export function openLedger(db: Database): Ledger {
  db.prepare("INSERT OR IGNORE INTO foundation_state (key, value) VALUES ('ledgerId', ?)").run(randomUUID());
  const ledgerId = readState(db, "ledgerId") as string;
  // 先删后插：同一行只剩最新序号，AUTOINCREMENT 保证新序号一定更大
  const replace = db.prepare("INSERT OR REPLACE INTO ledger (table_name, row_id) VALUES (?, ?)");
  const since = db.prepare(
    'SELECT seq, table_name AS "table", row_id AS id FROM ledger WHERE seq > ? ORDER BY seq LIMIT ?',
  );
  return {
    ledgerId,
    formerLedgerIds: readFormerLedgerIds(db),
    latestSeq: () => readLatestSeq(db),
    record: (table, id) => {
      replace.run(table, id);
    },
    listSince: (from, limit) => since.all(from, limit) as LedgerEntry[],
  };
}
