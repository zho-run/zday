import type { FeatureClient } from "#foundation/client/feature-client.ts";
import { doneItemTable } from "../define.ts";
import { DoneBlock } from "./DoneBlock.tsx";

export const doneItemClient: FeatureClient = {
  id: "done-item",
  dayBlocks: [{ order: 50, Component: DoneBlock }],
  async search(reader, query) {
    const words = query.toLowerCase().split(/\s+/);
    const items = await reader.list(doneItemTable);
    return items
      .filter(({ title }) => words.every((word) => title.toLowerCase().includes(word)))
      .map(({ id, title, doneAt }) => ({ id, text: title, at: doneAt }));
  },
};
