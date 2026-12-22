import { clipClient } from "#features/clip/client/index.ts"; // feature:clip
import { timeClient } from "#features/time/client/index.ts"; // feature:time
import type { FeatureClient } from "#foundation/client/feature-client.ts";

export const featureClients: readonly FeatureClient[] = [
  timeClient, // feature:time
  clipClient, // feature:clip
];
