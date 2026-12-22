import { z } from "zod";
import { type EditTime, editTimeSchema } from "./edit-time.ts";

/** 每张同步表的每一行都有这三样，由地基统一读写，表声明里不用再列。 */
export interface SyncRow {
  id: string;
  createdAt: EditTime;
  updatedAt: EditTime;
}

export const syncRowShape = {
  id: z.string().min(1).max(200),
  createdAt: editTimeSchema,
  updatedAt: editTimeSchema,
};

/** 按表的排序值取行，含两头，新的在前。 */
export interface RowRange {
  from?: string;
  to?: string;
  /** 连排在 from 前面的那一条也要：跨过起点的那条也算在内。 */
  withPrevious?: true;
  /** 最多要几条，从新的数起。 */
  limit?: number;
}

/** 两端都能用的读法，所以功能的「某一天有什么」只写一份。 */
export interface RowReader {
  list<Row extends SyncRow>(table: SyncTable<Row>, range?: RowRange): Promise<Row[]>;
}

/** 字段在库里叫什么；`json` 表示整块存成一段 JSON 文字。 */
export interface ColumnMapping {
  column: string;
  json?: true;
}

export interface SyncTable<Row extends SyncRow = SyncRow> {
  /** 库表名，也是同步协议里的 `table`。 */
  name: string;
  /** 用 `z.looseObject`：不认识的字段原样留着，旧 App 才不会弄丢新字段。 */
  schema: z.ZodType<Row>;
  /** 除 id、createdAt、updatedAt 以外的字段。 */
  columns: Readonly<Record<string, ColumnMapping>>;
  /** 只由服务器写的字段；设备带上来的一律不认。 */
  serverOnly: readonly string[];
  /** 本机按它排序和取范围。 */
  sortKey(row: Row): string;
}

/** 从一堆行里取一段。`rows` 不用先排好。 */
export function pickRange<Row extends SyncRow>(
  table: SyncTable<Row>,
  rows: readonly Row[],
  { from, to, withPrevious, limit }: RowRange,
): Row[] {
  const sorted = rows
    .map((row) => ({ row, sort: table.sortKey(row) }))
    .filter(({ sort }) => to === undefined || sort <= to)
    .sort((a, b) => (a.sort < b.sort ? 1 : a.sort > b.sort ? -1 : a.row.id < b.row.id ? 1 : -1));
  const outside = from === undefined ? -1 : sorted.findIndex(({ sort }) => sort < from);
  const end = outside === -1 ? sorted.length : outside + (withPrevious ? 1 : 0);
  return sorted.slice(0, Math.min(end, limit ?? end)).map(({ row }) => row);
}
