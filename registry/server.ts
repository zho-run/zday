import { clipServer } from "#features/clip/server/index.ts"; // feature:clip
import { doneItemServer } from "#features/done-item/server/index.ts"; // feature:done-item
import { routineServer } from "#features/routine/server/index.ts"; // feature:routine
import { timeServer } from "#features/time/server/index.ts"; // feature:time
import { usageServer } from "#features/usage/server/index.ts"; // feature:usage
import type { FeatureServer } from "#foundation/server/feature-server.ts";

export const featureServers: readonly FeatureServer[] = [
  timeServer, // feature:time
  routineServer, // feature:routine
  clipServer, // feature:clip
  doneItemServer, // feature:done-item
  usageServer, // feature:usage
];
