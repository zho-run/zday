import type { FeatureServer } from "#foundation/server/feature-server.ts";

export const routineServer: FeatureServer = {
  id: "routine",
  migrations: [
    `CREATE TABLE routines (
      id TEXT PRIMARY KEY,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      title TEXT NOT NULL,
      rhythm TEXT NOT NULL,
      steps TEXT NOT NULL,
      anchor_date TEXT NOT NULL,
      stopped_at TEXT,
      sort_order INTEGER NOT NULL
    );
    CREATE TABLE routine_checks (
      id TEXT PRIMARY KEY,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      routine_id TEXT NOT NULL,
      slot TEXT NOT NULL,
      step_id TEXT,
      state TEXT NOT NULL,
      done_on TEXT NOT NULL,
      checked_at TEXT NOT NULL
    )`,
  ],
};
