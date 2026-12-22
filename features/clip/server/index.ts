import type { FeatureServer } from "#foundation/server/feature-server.ts";
import { clipTable } from "../define.ts";
import { createClipRoutes, DELIVERED_PREFIX } from "./clip-routes.ts";
import { createLinkTitleJob } from "./link-title-job.ts";

export const clipServer: FeatureServer = {
  id: "clip",
  routes: createClipRoutes,
  jobs: [createLinkTitleJob()],
  receiveText: (context, { id, text, sourceLabel }) => {
    context.addOnce(clipTable, { id: `${DELIVERED_PREFIX}${id}`, text, sourceLabel, source: "agent" });
  },
  migrations: [
    `CREATE TABLE clips (
      id TEXT PRIMARY KEY,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      text TEXT NOT NULL,
      link_title TEXT,
      source TEXT NOT NULL,
      source_label TEXT
    )`,
    "ALTER TABLE clips ADD COLUMN link_title_of TEXT",
  ],
};
