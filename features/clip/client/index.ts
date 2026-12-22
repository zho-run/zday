import type { FeatureClient } from "#foundation/client/feature-client.ts";
import { clipDefine } from "../define.ts";
import { ClipDayBlock } from "./ClipDayBlock.tsx";
import { ClipPage } from "./ClipPage.tsx";
import { searchClips } from "./search-clips.ts";

export const clipClient: FeatureClient = {
  id: "clip",
  pages: [{ path: "/clip", title: clipDefine.name, inNav: true, Component: ClipPage }],
  dayBlocks: [{ order: 40, Component: ClipDayBlock }],
  search: searchClips,
};
