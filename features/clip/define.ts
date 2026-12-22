import { z } from "zod";
import type { FeatureDefine } from "#core/feature-define.ts";
import { type SyncRow, type SyncTable, syncRowShape } from "#core/sync-table.ts";

/** 单条最多这么多字。 */
export const MAX_CLIP_LENGTH = 100_000;

export const tooLongProblem = (text: string): string | null =>
  text.length > MAX_CLIP_LENGTH ? `太长了：${text.length} 字，最多 ${MAX_CLIP_LENGTH} 字` : null;

export interface Clip extends SyncRow {
  text: string;
  /** 单独一个链接时的网页标题，由服务器去取。 */
  linkTitle: string | null;
  /** 我存的，还是别的程序写进来的。 */
  source: "me" | "agent";
  /** 哪个程序写的。 */
  sourceLabel: string | null;
}

export const clipTable: SyncTable<Clip> = {
  name: "clips",
  schema: z.looseObject({
    ...syncRowShape,
    text: z.string().min(1).max(MAX_CLIP_LENGTH),
    linkTitle: z.string().max(500).nullable().default(null),
    source: z.enum(["me", "agent"]).default("me"),
    sourceLabel: z.string().max(100).nullable().default(null),
  }),
  columns: {
    text: { column: "text" },
    linkTitle: { column: "link_title" },
    source: { column: "source" },
    sourceLabel: { column: "source_label" },
  },
  serverOnly: ["linkTitle"],
  sortKey: (clip) => clip.createdAt,
};

export const clipDefine: FeatureDefine = {
  id: "clip",
  name: "随手存",
  purpose: "粘贴进来、跨设备取用的文字和链接",
  tables: [clipTable],
  lifecycle: { countsWhen: "手动存一条或复制一条", hideWhen: { weeks: 4, fewerThan: 4 } },
};

/** 去掉首尾空白后，整条就是一个网址才算。只认 http 和 https，别的点开可能执行代码。 */
export function linkOf(text: string): string | null {
  const trimmed = text.trim();
  return /^https?:\/\/\S+$/i.test(trimmed) && URL.canParse(trimmed) ? trimmed : null;
}
