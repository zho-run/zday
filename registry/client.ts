import { clipClient } from "#features/clip/client/index.ts"; // feature:clip
import { doneItemClient } from "#features/done-item/client/index.ts"; // feature:done-item
import { routineClient } from "#features/routine/client/index.ts"; // feature:routine
import { timeClient } from "#features/time/client/index.ts"; // feature:time
import { usageClient } from "#features/usage/client/index.ts"; // feature:usage
import type { FeatureClient } from "#foundation/client/feature-client.ts";

export const featureClients: readonly FeatureClient[] = [
  timeClient, // feature:time
  routineClient, // feature:routine
  clipClient, // feature:clip
  doneItemClient, // feature:done-item
  usageClient, // feature:usage
];
