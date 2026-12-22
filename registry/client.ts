import { clipClient } from "#features/clip/client/index.ts"; // feature:clip
import type { FeatureClient } from "#foundation/client/feature-client.ts";

export const featureClients: readonly FeatureClient[] = [
  clipClient, // feature:clip
];
