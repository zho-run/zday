import type { FeatureDefine } from "#core/feature-define.ts";

export const usageDefine: FeatureDefine = {
  id: "usage",
  name: "使用月报",
  purpose: "每月说一次各功能用了几次，长期不用的先藏起来",
  tables: [],
  lifecycle: { countsWhen: "不计数", hideWhen: "never" },
};
