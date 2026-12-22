import type { FeatureClient } from "#foundation/client/feature-client.ts";
import { clipDefine } from "../define.ts";
import { ClipPage } from "./ClipPage.tsx";

export const clipClient: FeatureClient = {
  id: "clip",
  pages: [{ path: "/clip", title: clipDefine.name, inNav: true, Component: ClipPage }],
};
