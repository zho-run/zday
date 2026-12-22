import type { SyncTable } from "./sync-table.ts";

/** 一个功能对外交的声明，两端共用。契约里的其余几项谁先用到谁加（设计稿 7.2）。 */
export interface FeatureDefine {
  id: string;
  /** 界面上的名字。 */
  name: string;
  /** 一句话用途。 */
  purpose: string;
  tables: readonly SyncTable[];
  lifecycle: {
    /** 哪个动作算「用了一次」。 */
    countsWhen: string;
    /** 连续几周少于几次就先藏起来。 */
    hideWhen: { weeks: number; fewerThan: number } | "never";
  };
}
