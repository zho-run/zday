import { clipServer } from "#features/clip/server/index.ts"; // feature:clip
import { timeServer } from "#features/time/server/index.ts"; // feature:time
import type { FeatureServer } from "#foundation/server/feature-server.ts";

export const featureServers: readonly FeatureServer[] = [
  timeServer, // feature:time
  clipServer, // feature:clip
];
