import type { RowReader } from "#core/sync-table.ts";
import type { SearchHit } from "#foundation/client/feature-client.ts";
import { categoryTable, labelOf, timeEntryTable } from "../define.ts";

/** 只列有备注的：光按分类名搜，几百条一模一样的会把别的结果挤没。几个词要全中。 */
export async function searchEntries(reader: RowReader, query: string): Promise<SearchHit[]> {
  const [entries, categories] = await Promise.all([reader.list(timeEntryTable), reader.list(categoryTable)]);
  const words = query.toLowerCase().split(/\s+/);
  return entries.flatMap(({ id, categoryId, note, startAt }) => {
    if (!note) return [];
    const text = `${labelOf(categories, categoryId)}：${note}`;
    const lower = text.toLowerCase();
    return words.every((word) => lower.includes(word)) ? [{ id, text, at: startAt }] : [];
  });
}
