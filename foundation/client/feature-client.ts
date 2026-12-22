import type { ComponentType } from "react";
import type { SyncRow } from "#core/sync-table.ts";

export interface RowRange {
  /** 按表的排序值取，含两头。 */
  from?: string;
  to?: string;
}

/**
 * 存下一行后马上整理受影响的邻行，跟保存在同一个事务里，这样断网时界面也是对的。
 * 整理过的行一样要传（本机和服务器不同的行都在待传里），但不算一次编辑：编辑时刻照给的写，
 * 不然会压掉别的设备对那一行更早、却还没传来的编辑。最后谁让谁，由服务器收到后编辑的那条时再定。
 */
export interface ClientTidyContext {
  /** 按表的排序值取同表的行，含两头。 */
  between(range: RowRange): Promise<SyncRow[]>;
  put(row: SyncRow): Promise<void>;
  remove(id: string): Promise<void>;
}
export type ClientTidy = (context: ClientTidyContext, incoming: SyncRow) => Promise<void>;

export interface FeaturePage {
  path: string;
  title: string;
  inNav: boolean;
  Component: ComponentType;
}

/** 一个功能在网页这边交的东西。 */
export interface FeatureClient {
  id: string;
  /** 哪张表存下后要整理。 */
  tidy?: Readonly<Record<string, ClientTidy>>;
  page?: FeaturePage;
}
