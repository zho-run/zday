import type { FeatureDefine } from "#core/feature-define.ts";
import { clipDefine } from "#features/clip/define.ts"; // feature:clip
import { doneItemDefine } from "#features/done-item/define.ts"; // feature:done-item
import { routineDefine } from "#features/routine/define.ts"; // feature:routine
import { timeDefine } from "#features/time/define.ts"; // feature:time
import { usageDefine } from "#features/usage/define.ts"; // feature:usage

export const featureDefines: readonly FeatureDefine[] = [
  timeDefine, // feature:time
  routineDefine, // feature:routine
  clipDefine, // feature:clip
  doneItemDefine, // feature:done-item
  usageDefine, // feature:usage
];
