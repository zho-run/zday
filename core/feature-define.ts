import type { Day } from "./day.ts";
import type { EditTime } from "./edit-time.ts";
import type { RowReader, SyncTable } from "./sync-table.ts";

/** 从哪个时刻起、到哪个时刻止（不含）。 */
export interface Period {
  start: EditTime;
  end: EditTime;
}

/** 能单独数用了几次、单独藏起来的东西：一个功能，或功能里的一部分。 */
export interface Countable {
  /** 功能就是它的编号；一部分写成 `<功能编号>.<名字>`。 */
  id: string;
  name: string;
  /** 哪个动作算「用了一次」。 */
  countsWhen: string;
  /** 连续几周少于几次就先藏起来。 */
  hideWhen: { weeks: number; fewerThan: number } | "never";
  /** 看数据看不出来、要另外记一笔的动作（`recordUse` 里的 action）。 */
  actions?: readonly string[];
  /** 从数据里数这段时间用了几次。 */
  countUses?(reader: RowReader, period: Period): Promise<number>;
  /** 出月报时有什么要说的，一条一行，原样写进去。从不自动藏的，写在月报开头。 */
  adviseInReport?(
    reader: RowReader,
    about: { today: Day; month: Period; timeZone: string },
  ): Promise<string[]>;
}

export interface DayContext extends RowReader {
  day: Day;
  timeZone: string;
  now: Date;
}

/** 一个功能在某一天的内容。 */
export interface DaySection {
  /** 给程序读的。只放能变成 JSON 的东西。 */
  data: unknown;
  /** 给人读的，不带标题：标题用功能的名字，由外面统一加。 */
  markdown: string;
}

/** 一个功能对外交的声明，两端共用。契约里的其余几项谁先用到谁加（设计稿 7.2）。 */
export interface FeatureDefine {
  id: string;
  /** 界面上的名字。 */
  name: string;
  /** 一句话用途。 */
  purpose: string;
  tables: readonly SyncTable[];
  lifecycle: Omit<Countable, "id" | "name">;
  /** 功能里可以单独藏的部分。 */
  parts?: readonly Countable[];
  /** 这一天有什么；没有就是 null。网页的「复制这一天」和服务器的按天接口用的是同一份。 */
  describeDay?(context: DayContext): Promise<DaySection | null>;
}

/** 一个功能能数的全部：它自己，加上它的各部分。 */
export const countablesOf = ({ id, name, lifecycle, parts = [] }: FeatureDefine): Countable[] => [
  { id, name, ...lifecycle },
  ...parts,
];
