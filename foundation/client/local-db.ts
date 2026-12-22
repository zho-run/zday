import { Dexie, type Table } from "dexie";
import type { EditTime } from "#core/edit-time.ts";
import { settingTable } from "#core/settings.ts";
import type { UsageReport } from "#core/sync-protocol.ts";
import type { SyncRow, SyncTable } from "#core/sync-table.ts";
import type { ClientTidy, FeatureClient } from "./feature-client.ts";

/** 本机存的一行。内容整块放，不认识的表和字段也原样留着：旧 App 收到新东西不会弄丢。 */
export interface StoredRow {
  table: string;
  id: string;
  sort: string;
  row: Record<string, unknown>;
}

/** 还没传上去的改动。每行只留最后一次，内容到传的时候再从 rows 里取。 */
export interface OutboxEntry {
  table: string;
  id: string;
  action: "upsert" | "delete";
  editedAt: EditTime;
  /** 服务器不收，不再自动重传；改一次或放弃它才会动。 */
  blocked?: true;
}

export interface LocalStateValues {
  /** 上次对的是哪个账本、读到第几号。 */
  ledgerId: string;
  cursor: number;
  /** 这个账本读到过的最大号，只增不减。 */
  highestSeq: number;
  /** 这台设备见过的最晚时刻：自己上次编辑的、服务器上次的钟。之后的编辑都比它晚。 */
  latestSeen: EditTime;
  /** 推出去还没收到回执的那一批：一字不差就用同一个编号重发。 */
  lastPush: { requestId: string; signature: string };
  /** 用了几次，还没报给服务器的：`JSON.stringify([日期, 编号, 动作])` → 次数。 */
  uses: Record<string, number>;
  /** 正在报的那一批：发成了才删，断在半路按原样重发。 */
  usesInFlight: UsageReport;
  /** 报使用次数时认出这台设备的随机编号。 */
  deviceId: string;
  /** 上次报使用次数的时刻。 */
  usesSentAt: EditTime;
  /** 完整取到过一遍服务器上的记录。没有它时，本机是空的不代表服务器上也是空的。 */
  syncedOnce: true;
  /** 各表的排序规则长什么样；变了就把存的排序值重算一遍。 */
  sortRules: Record<string, string>;
}

/** 本机库这么久没回话就当打不开：iPhone 上偶尔请求发出去就再没下文，不报错页面会一直空着。 */
export const DB_TIMEOUT_MS = 8_000;

export function failIfTooSlow<Result>(work: PromiseLike<Result>): Promise<Result> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("本机的数据库一直没打开")), DB_TIMEOUT_MS);
    work.then(
      (result) => {
        clearTimeout(timer);
        resolve(result);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/** 打开本机库；打不开或一直没下文都抛错。 */
export const openLocalDb = (db: LocalDb) => failIfTooSlow(db.open());

export interface LocalDbOptions {
  tables: readonly SyncTable[];
  features?: readonly FeatureClient[];
  name?: string;
}

export class LocalDb extends Dexie {
  declare rows: Table<StoredRow, [string, string]>;
  declare outbox: Table<OutboxEntry, [string, string]>;
  declare state: Table<{ key: string; value: unknown }, string>;
  readonly syncTables: ReadonlyMap<string, SyncTable>;
  readonly tidyByTable: ReadonlyMap<string, ClientTidy>;

  constructor({ tables, features = [], name = "zday" }: LocalDbOptions) {
    super(name);
    this.syncTables = new Map([settingTable as SyncTable, ...tables].map((table) => [table.name, table]));
    this.tidyByTable = new Map(features.flatMap(({ tidy }) => Object.entries(tidy ?? {})));
    // 所有功能共用这一套，加功能、加字段都不用升这个版本
    this.version(1).stores({ rows: "[table+id], [table+sort]", outbox: "[table+id]", state: "key" });
    // 开库完成前只有 Dexie 递进来的这个实例能读写，用 this 会互相等死
    this.on("ready", (opening) => (opening as LocalDb).refreshSortValues(), true);
  }

  async readState<K extends keyof LocalStateValues>(key: K): Promise<LocalStateValues[K] | undefined> {
    return (await this.state.get(key))?.value as LocalStateValues[K] | undefined;
  }

  async writeState<K extends keyof LocalStateValues>(key: K, value: LocalStateValues[K]): Promise<void> {
    await this.state.put({ key, value });
  }

  toStored(table: string, id: string, row: object): StoredRow {
    const known = this.syncTables.get(table);
    return { table, id, row: { ...row }, sort: known ? String(known.sortKey(row as SyncRow) ?? "") : "" };
  }

  /** App 升级后才认识的表，之前存的行没有排序值；排序规则改了的表，旧值也不对。都在开库时补算。 */
  private async refreshSortValues(): Promise<void> {
    const rules = Object.fromEntries(
      [...this.syncTables].map(([name, table]) => [name, table.sortKey.toString()]),
    );
    await this.transaction("rw", this.rows, this.state, async () => {
      const before = (await this.readState("sortRules")) ?? {};
      const changed = Object.keys(rules).filter((name) => rules[name] !== before[name]);
      if (changed.length === 0) return;
      for (const name of changed) {
        const stored = await this.rows
          .where("[table+id]")
          .between([name, Dexie.minKey], [name, Dexie.maxKey])
          .toArray();
        await this.rows.bulkPut(stored.map(({ id, row }) => this.toStored(name, id, row)));
      }
      await this.writeState("sortRules", rules);
    });
  }
}
