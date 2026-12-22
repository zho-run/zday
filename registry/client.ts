import { clipClient } from "#features/clip/client/index.ts"; // feature:clip
import { routineClient } from "#features/routine/client/index.ts"; // feature:routine
import type { FeatureClient } from "#foundation/client/feature-client.ts";

export const featureClients: readonly FeatureClient[] = [
  routineClient, // feature:routine
  clipClient, // feature:clip
];
