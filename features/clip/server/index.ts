import type { FeatureServer } from "#foundation/server/feature-server.ts";

export const clipServer: FeatureServer = {
  id: "clip",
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
  ],
};
