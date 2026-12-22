import type { FeatureDefine } from "#core/feature-define.ts";
import { clipDefine } from "#features/clip/define.ts"; // feature:clip
import { routineDefine } from "#features/routine/define.ts"; // feature:routine

export const featureDefines: readonly FeatureDefine[] = [
  routineDefine, // feature:routine
  clipDefine, // feature:clip
];
