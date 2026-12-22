import type { FeatureDefine } from "#core/feature-define.ts";
import { clipDefine } from "#features/clip/define.ts"; // feature:clip
import { doneItemDefine } from "#features/done-item/define.ts"; // feature:done-item
import { usageDefine } from "#features/usage/define.ts"; // feature:usage

export const featureDefines: readonly FeatureDefine[] = [
  clipDefine, // feature:clip
  doneItemDefine, // feature:done-item
  usageDefine, // feature:usage
];
