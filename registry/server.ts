import { clipServer } from "#features/clip/server/index.ts"; // feature:clip
import type { FeatureServer } from "#foundation/server/feature-server.ts";

export const featureServers: readonly FeatureServer[] = [
  clipServer, // feature:clip
];
