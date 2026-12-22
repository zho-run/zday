import { z } from "zod";
import { clockOf, type Day, dayBounds } from "#core/day.ts";
import { type EditTime, editTimeSchema } from "#core/edit-time.ts";
import type { FeatureDefine } from "#core/feature-define.ts";
import { type RowReader, type SyncRow, type SyncTable, syncRowShape } from "#core/sync-table.ts";

export interface DoneItem extends SyncRow {
  title: string;
  startedAt: EditTime | null;
  doneAt: EditTime;
  /** 哪个程序提交的。 */
  source: string;
  /** 从哪个会话提出来的。 */
  sourceRef: string | null;
}

export const doneItemTable: SyncTable<DoneItem> = {
  name: "done_items",
  schema: z.looseObject({
    ...syncRowShape,
    title: z.string().min(1).max(500),
    startedAt: editTimeSchema.nullable().default(null),
    doneAt: editTimeSchema,
    source: z.string().min(1).max(40),
    sourceRef: z.string().max(500).nullable().default(null),
  }),
  columns: {
    title: { column: "title" },
    startedAt: { column: "started_at" },
    doneAt: { column: "done_at" },
    source: { column: "source" },
    sourceRef: { column: "source_ref" },
  },
  serverOnly: [],
  sortKey: (item) => item.doneAt,
};

/** 编号由来源和提交方的请求编号拼出来：重复提交是同一行，不同来源也不撞号。 */
export const doneItemId = (source: string, requestId: string): string => `${source}:${requestId}`;

/** 这一天做完的，从早到晚。 */
export async function listDoneOn(reader: RowReader, day: Day, timeZone: string): Promise<DoneItem[]> {
  const { start, end } = dayBounds(day, timeZone);
  const items = await reader.list(doneItemTable, { from: start, to: end });
  // 取范围含两头，下一天 0 点整的那件不算今天的
  return items.filter(({ doneAt }) => doneAt < end).reverse();
}

/** 标题里可能带换行，排成一行才不会撑破列表。 */
export const oneLine = (title: string): string => title.replace(/\s+/g, " ");

export const doneItemDefine: FeatureDefine = {
  id: "done-item",
  name: "做完的事",
  purpose: "日终从会话里提取的流水",
  tables: [doneItemTable],
  lifecycle: {
    countsWhen: "写入一条",
    hideWhen: { weeks: 4, fewerThan: 1 },
    // 按写入时刻数：提取可以晚几天补，按完成时刻数会以为这阵子没在用
    countUses: async (reader, { start, end }) =>
      (await reader.list(doneItemTable)).filter(({ createdAt }) => createdAt >= start && createdAt < end)
        .length,
  },
  describeDay: async (context) => {
    const { day, timeZone } = context;
    const items = await listDoneOn(context, day, timeZone);
    if (items.length === 0) return null;
    return {
      data: items.map(({ title, startedAt, doneAt, source, sourceRef }) => ({
        title,
        startedAt,
        doneAt,
        source,
        sourceRef,
      })),
      markdown: items
        .map(({ title, doneAt }) => `- ${clockOf(doneAt, timeZone)} ${oneLine(title)}`)
        .join("\n"),
    };
  },
};
