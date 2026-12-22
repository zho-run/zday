import type { SyncRow } from "#core/sync-table.ts";

/**
 * 落库后马上整理受影响的邻行，跟落库在同一个事务里。
 * 用于「一张表里的行会互相挤」的功能；谁让谁由功能自己定，地基只管调用、留底和记账。
 */
export interface ServerTidyContext {
  /** 按条件找同表的行，条件里写库里的列名：`find("from_at < ?", 5)`。 */
  find(condition: string, ...values: readonly (string | number)[]): SyncRow[];
  /** 改一行或添一行。编辑时刻照给的写，不要改成此刻：否则会压掉别的设备还没传来的编辑。 */
  put(row: SyncRow): void;
  remove(id: string): void;
}
export type ServerTidy = (context: ServerTidyContext, incoming: SyncRow) => void;

/** 一个功能在服务器这边交的东西。 */
export interface FeatureServer {
  id: string;
  /** 建表与升级步骤，只能往后加。 */
  migrations: readonly string[];
  /** 哪张表落库后要整理。 */
  tidy?: Readonly<Record<string, ServerTidy>>;
}
