import type { Countable } from "#core/feature-define.ts";

/** 外壳自己提供、不属于任何功能的东西，也要数、也能藏。 */
export const searchPart: Countable = {
  id: "search",
  name: "搜索",
  countsWhen: "搜了一次",
  hideWhen: { weeks: 12, fewerThan: 1 },
  actions: ["run"],
};

export const copyDayPart: Countable = {
  id: "copy-day",
  name: "复制这一天",
  countsWhen: "复制了一天，或外部程序取了一天",
  hideWhen: { weeks: 8, fewerThan: 1 },
  actions: ["copy", "fetch"],
};

export const shellParts: readonly Countable[] = [searchPart, copyDayPart];
