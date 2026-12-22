import type { FeatureDefine } from "#core/feature-define.ts";
import { clipDefine } from "#features/clip/define.ts"; // feature:clip
import { timeDefine } from "#features/time/define.ts"; // feature:time

export const featureDefines: readonly FeatureDefine[] = [
  timeDefine, // feature:time
  clipDefine, // feature:clip
];
