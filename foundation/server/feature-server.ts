import type { Hono } from "hono";
import type { Day } from "#core/day.ts";
import type { Countable } from "#core/feature-define.ts";
import type { SettingDefine } from "#core/settings.ts";
import type { RowReader, SyncRow, SyncTable } from "#core/sync-table.ts";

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

/**
 * 整理不改编辑时刻，所以同一次编辑会有两个样子：库里的，和设备上被整理过的。
 * 返回两边都认的样子；跟库里的一样、或对不上，返回 null（留着库里的）。
 */
export type SameEditMerge = (current: SyncRow, incoming: SyncRow) => SyncRow | null;

/** 别处递过来、要存成一条的文字。 */
export interface DeliveredText {
  /** 同一个编号只收一次，重复递、删掉以后再递都不会再出现。 */
  id: string;
  text: string;
  /** 谁写的，给人看。 */
  sourceLabel: string;
}

/** 功能在服务器上能用的东西。 */
export interface FeatureServerContext extends RowReader {
  now(): Date;
  timeZone(): string;
  /** 添一行。这个编号存过或删过就不动，返回 false：外部程序重复提交，不能把用户删掉的又弄回来。 */
  addOnce<Row extends SyncRow>(table: SyncTable<Row>, fields: Partial<Row> & { id: string }): boolean;
  /** 只由服务器写的字段。不算编辑。 */
  writeServerFields(table: SyncTable, id: string, fields: Record<string, unknown>): void;
  readSetting<Value>(define: SettingDefine<Value>): Value;
  writeSetting<Value>(define: SettingDefine<Value>, value: Value): void;
  /** 全部能数的东西：每个功能和它的各部分，外壳自己的也在内。 */
  countables: readonly Countable[];
  /** 从 from 到 to（含两头），这几个动作一共记了几次。 */
  countActions(partId: string, actions: readonly string[], from: Day, to: Day): number;
}

/** 隔一阵跑一次的事。跑出一段文字的，由外面递给收文字的功能。 */
export interface ServerJob {
  /** 全局不重名，写成 `<功能编号>.<名字>`。 */
  name: string;
  everyMinutes: number;
  /** 有东西落库后也马上跑一次。 */
  afterWrites?: true;
  run(context: FeatureServerContext): Promise<DeliveredText | null>;
}

/** 一个功能在服务器这边交的东西。 */
export interface FeatureServer {
  id: string;
  /** 建表与升级步骤，只能往后加。 */
  migrations: readonly string[];
  /** 哪张表落库后要整理。 */
  tidy?: Readonly<Record<string, ServerTidy>>;
  /** 设备自己也会整理的表：它整理完的样子传上来时怎么收。整理掉的行（删除，时刻没变）总是照收。 */
  mergeSameEdit?: Readonly<Record<string, SameEditMerge>>;
  /** 给外部程序用的接口，挂在 `/api/<功能编号>` 下，外部程序的令牌也能进。 */
  routes?(context: FeatureServerContext): Hono;
  jobs?: readonly ServerJob[];
  /** 收别处递来的文字。 */
  receiveText?(context: FeatureServerContext, delivered: DeliveredText): void;
}
