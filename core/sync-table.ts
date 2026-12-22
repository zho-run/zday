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
