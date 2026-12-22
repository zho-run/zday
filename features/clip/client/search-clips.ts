import type { RowReader } from "#core/sync-table.ts";
import type { SearchHit } from "#foundation/client/feature-client.ts";
import { clipTable, titleOf } from "../define.ts";
import { filterClips } from "./filter-clips.ts";

/** 文字和网页标题都搜，跟随手存页面里的搜索一个找法。 */
export async function searchClips(reader: RowReader, query: string): Promise<SearchHit[]> {
  const found = filterClips(await reader.list(clipTable), { kind: "all", query });
  return found.map((clip) => ({
    id: clip.id,
    text: (titleOf(clip) ?? clip.text).replace(/\s+/g, " ").slice(0, 80),
    at: clip.createdAt,
    // 今天页上随手存是收着的，去随手存页面才看得到这一条
    to: `/clip?q=${encodeURIComponent(query)}#${clip.id}`,
  }));
}
