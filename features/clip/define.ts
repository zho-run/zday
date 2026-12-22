import { z } from "zod";
import { clockOf, dayBounds } from "#core/day.ts";
import type { DayContext, DaySection, FeatureDefine, Period } from "#core/feature-define.ts";
import { type RowReader, type SyncRow, type SyncTable, syncRowShape } from "#core/sync-table.ts";

/** 单条最多这么多字。 */
export const MAX_CLIP_LENGTH = 100_000;

export const tooLongProblem = (text: string): string | null =>
  text.length > MAX_CLIP_LENGTH ? `太长了：${text.length} 字，最多 ${MAX_CLIP_LENGTH} 字` : null;

export interface Clip extends SyncRow {
  text: string;
  /** 网页标题，由服务器去取。取它时的网址在 linkTitleOf，读的时候用 titleOf，别直接用这个。 */
  linkTitle: string | null;
  /** linkTitle 是哪个网址的；改了链接就对不上了，要重取。取过但没有标题的，这里有值、linkTitle 是 null。 */
  linkTitleOf: string | null;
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
    linkTitleOf: z.string().max(MAX_CLIP_LENGTH).nullable().default(null),
    source: z.enum(["me", "agent"]).default("me"),
    sourceLabel: z.string().max(100).nullable().default(null),
  }),
  columns: {
    text: { column: "text" },
    linkTitle: { column: "link_title" },
    linkTitleOf: { column: "link_title_of" },
    source: { column: "source" },
    sourceLabel: { column: "source_label" },
  },
  serverOnly: ["linkTitle", "linkTitleOf"],
  sortKey: (clip) => clip.createdAt,
};

/** 这段时间里存下的，新的在前。 */
export async function listClipsIn(reader: RowReader, { start, end }: Period): Promise<Clip[]> {
  const clips = await reader.list(clipTable, { from: start, to: end });
  // 取范围含两头，这段时间不含 end：下一天零点整那条不算这一天的
  return clips.filter(({ createdAt }) => createdAt < end);
}

const markdownOf = (clip: Clip): string => {
  const { text } = clip;
  const linkTitle = titleOf(clip);
  const link = linkOf(text);
  if (link === null) return text.trim().replaceAll("\n", "\n  ");
  return linkTitle ? `[${linkTitle.replace(/[[\]]/g, "\\$&")}](${link})` : link;
};

async function describeDay({ day, timeZone, list }: DayContext): Promise<DaySection | null> {
  const clips = (await listClipsIn({ list }, dayBounds(day, timeZone))).toReversed();
  if (clips.length === 0) return null;
  return {
    data: clips.map((clip) => ({
      id: clip.id,
      createdAt: clip.createdAt,
      text: clip.text,
      linkTitle: titleOf(clip),
      source: clip.source,
      sourceLabel: clip.sourceLabel,
    })),
    markdown: clips
      .map((clip) => {
        const from = clip.source === "agent" ? `（来自${clip.sourceLabel ?? "其他程序"}）` : "";
        return `- ${clockOf(clip.createdAt, timeZone)} ${from}${markdownOf(clip)}`;
      })
      .join("\n"),
  };
}

export const clipDefine: FeatureDefine = {
  id: "clip",
  name: "随手存",
  purpose: "粘贴进来、跨设备取用的文字和链接",
  tables: [clipTable],
  lifecycle: {
    countsWhen: "手动存一条或复制一条",
    hideWhen: { weeks: 4, fewerThan: 4 },
    actions: ["copy"],
    // 别的程序写进来的不算我在用
    countUses: async (reader, period) =>
      (await listClipsIn(reader, period)).filter(({ source }) => source === "me").length,
  },
  describeDay,
};

/** 去掉首尾空白后，整条就是一个网址才算。只认 http 和 https，别的点开可能执行代码。 */
export function linkOf(text: string): string | null {
  const trimmed = text.trim();
  return /^https?:\/\/\S+$/i.test(trimmed) && URL.canParse(trimmed) ? trimmed : null;
}

/** 现在这个链接的网页标题。还没取到、没有、或者是改之前那个网址的，都是 null。 */
export const titleOf = ({ text, linkTitle, linkTitleOf }: Clip): string | null =>
  linkTitleOf !== null && linkTitleOf === linkOf(text) ? linkTitle : null;
