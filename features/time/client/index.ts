import type { ClientTidy, FeatureClient } from "#foundation/client/feature-client.ts";
import { nearbyRange, periodOf, statsPartId, type TimeEntry, yieldTo } from "../define.ts";
import { CategoriesCard } from "./CategoriesCard.tsx";
import { EntriesBlock } from "./EntriesBlock.tsx";
import { PunchBar } from "./PunchBar.tsx";
import { PunchBlock } from "./PunchBlock.tsx";
import { StatsPage } from "./StatsPage.tsx";
import { searchEntries } from "./search-entries.ts";

/** 全局热键弹出的小条。 */
const punchBarPage = { path: "/time/punch", title: "记一段时间" };

const makeRoomFor: ClientTidy = async (context, row) => {
  const incoming = row as TimeEntry;
  const nearby = (await context.between(nearbyRange(periodOf(incoming)))) as TimeEntry[];
  const { puts, removes } = yieldTo(incoming, nearby);
  for (const id of removes) await context.remove(id);
  for (const entry of puts) await context.put(entry);
};

export const timeClient: FeatureClient = {
  id: "time",
  tidy: { time_entries: makeRoomFor },
  pages: [
    { path: "/time/stats", title: "时间统计", inNav: false, partId: statsPartId, Component: StatsPage },
    { ...punchBarPage, inNav: false, Component: PunchBar },
  ],
  hotkeyPage: punchBarPage,
  dayBlocks: [
    { order: 10, Component: PunchBlock, todayOnly: true },
    { order: 30, Component: EntriesBlock },
  ],
  SettingsBlock: CategoriesCard,
  search: searchEntries,
};
