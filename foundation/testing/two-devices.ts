import "fake-indexeddb/auto";
import { pullRequestSchema, pushRequestSchema } from "#core/sync-protocol.ts";
import type { SyncRow, SyncTable } from "#core/sync-table.ts";
import { LocalDb } from "#foundation/client/local-db.ts";
import { listRows, removeRow, saveRow } from "#foundation/client/rows.ts";
import {
  type SyncPath,
  type SyncRequest,
  type SyncResult,
  syncOnce,
} from "#foundation/client/sync/sync-once.ts";
import { type Database, openDatabase } from "#foundation/server/database.ts";
import { createRowStore, type RowStore } from "#foundation/server/row-store.ts";
import { pebbleServer, pebbleTable, spanClient, spanServer, spanTable } from "./toy-tables.ts";

export interface Device {
  db: LocalDb;
  save<Row extends SyncRow>(table: SyncTable<Row>, fields: Partial<Row>): Promise<Row>;
  remove(table: SyncTable, id: string): Promise<void>;
  list<Row extends SyncRow>(table: SyncTable<Row>): Promise<Row[]>;
  sync(): Promise<SyncResult>;
  /** 断网：之后的请求一律失败。 */
  setOffline(offline: boolean): void;
  /** 这台设备的钟比真实时间快多少毫秒（慢就是负数）。 */
  setClockOffset(ms: number): void;
  /** 每个请求发出后、回执回来前做点什么。 */
  onReply(hook: ((path: SyncPath, reply: unknown) => unknown) | null): void;
  requests: { path: SyncPath; body: unknown }[];
}

export interface TwoDevices {
  a: Device;
  b: Device;
  server(): RowStore;
  serverDb(): Database;
  /** 换一套表重启；newLedger 表示换了一个全新的库，database 表示换成给的这个库。 */
  restartServer(options?: { tables?: readonly SyncTable[]; newLedger?: boolean; database?: Database }): void;
  /** 服务器此刻的钟。 */
  now(): Date;
  /** 时间只在这里走，测试里不真的等。 */
  elapse(ms: number): void;
}

const TOY_TABLES: readonly SyncTable[] = [pebbleTable, spanTable];
const TOY_SERVERS = [pebbleServer, spanServer];
let openedCount = 0;

/** 两台设备加一个服务器，全在内存里，请求走一遍 JSON，和真的一样只能传得过去的东西。 */
export function createTwoDevices(options: { tablesOfB?: readonly SyncTable[] } = {}): TwoDevices {
  let clock = Date.parse("2026-12-22T08:00:00.000Z");
  let serverDb = openDatabase(":memory:");
  let store = createRowStore(serverDb, TOY_TABLES, TOY_SERVERS);

  const answer = (path: SyncPath, body: unknown): unknown => {
    clock += 1;
    const now = new Date(clock);
    if (path === "/api/sync/push") return store.push(pushRequestSchema.parse(body), now);
    const { since, limit } = pullRequestSchema.parse(body);
    return store.pull(since, limit, now);
  };

  const createDevice = (tables: readonly SyncTable[]): Device => {
    openedCount += 1;
    const db = new LocalDb({
      tables,
      features: [spanClient],
      name: `two-devices-${openedCount}`,
    });
    const requests: Device["requests"] = [];
    let offline = false;
    let clockOffset = 0;
    let replyHook: ((path: SyncPath, reply: unknown) => unknown) | null = null;
    const deviceNow = () => {
      clock += 1;
      return new Date(clock + clockOffset);
    };
    const request: SyncRequest = async (path, body) => {
      if (offline) throw new Error("断网");
      const sent = JSON.parse(JSON.stringify(body));
      requests.push({ path, body: sent });
      const reply = JSON.parse(JSON.stringify(answer(path, sent)));
      return replyHook ? ((await replyHook(path, reply)) ?? reply) : reply;
    };
    return {
      db,
      requests,
      save: (table, fields) => saveRow(db, table, fields, deviceNow()),
      remove: (table, id) => removeRow(db, table, id, deviceNow()),
      list: (table) => listRows(db, table),
      sync: () => syncOnce({ db, request }),
      setOffline: (next) => {
        offline = next;
      },
      setClockOffset: (ms) => {
        clockOffset = ms;
      },
      onReply: (hook) => {
        replyHook = hook;
      },
    };
  };

  return {
    a: createDevice(TOY_TABLES),
    b: createDevice(options.tablesOfB ?? TOY_TABLES),
    server: () => store,
    serverDb: () => serverDb,
    restartServer: ({ tables = TOY_TABLES, newLedger = false, database } = {}) => {
      if (newLedger) serverDb = openDatabase(":memory:");
      serverDb = database ?? serverDb;
      store = createRowStore(serverDb, tables, TOY_SERVERS);
    },
    now: () => new Date(clock),
    elapse: (ms) => {
      clock += ms;
    },
  };
}
