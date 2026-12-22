import { clipServer } from "#features/clip/server/index.ts"; // feature:clip
import { routineServer } from "#features/routine/server/index.ts"; // feature:routine
import type { FeatureServer } from "#foundation/server/feature-server.ts";

export const featureServers: readonly FeatureServer[] = [
  routineServer, // feature:routine
  clipServer, // feature:clip
];
