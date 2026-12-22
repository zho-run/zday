import type { ComponentType } from "react";
import type { Day } from "#core/day.ts";
import type { EditTime } from "#core/edit-time.ts";
import type { RowRange, RowReader, SyncRow } from "#core/sync-table.ts";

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
  /** 藏哪个编号时这一页跟着藏；不写就是功能自己的编号。 */
  partId?: string;
}

/** 「今天」页上的一块。翻到过去的日子时，同一块显示那天的内容。 */
export interface DayBlock {
  /** 从小到大排：打点 10、例行 20、时间 30、随手存 40、做完的事 50。 */
  order: number;
  Component: ComponentType<{ day: Day }>;
  /** 只在今天出现。 */
  todayOnly?: true;
}

export interface SearchHit {
  /** 同一个功能里不重复就行。 */
  id: string;
  /** 给人看的一行字。 */
  text: string;
  /** 什么时候的；点了就去那一天。 */
  at: EditTime;
  /** 那一天上看不到它时，改去这个地址。 */
  to?: string;
}

/** 一个功能在网页这边交的东西。 */
export interface FeatureClient {
  id: string;
  /** 哪张表存下后要整理。 */
  tidy?: Readonly<Record<string, ClientTidy>>;
  pages?: readonly FeaturePage[];
  /** 全局热键弹出的小条用哪一页（pages 里的某一个）。只有桌面外壳用，网页里打开它会回今天页。 */
  hotkeyPage?: { path: string; title: string };
  dayBlocks?: readonly DayBlock[];
  /** 设置页里的一张卡片。 */
  SettingsBlock?: ComponentType;
  /** 按关键词找，新的在前。关键词已去掉首尾空白，不会是空的。 */
  search?(reader: RowReader, query: string): Promise<SearchHit[]>;
}
