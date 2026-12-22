import { type Day, weekdayOf } from "#core/day.ts";
import type { DayContext, FeatureDefine } from "#core/feature-define.ts";

const WEEKDAYS = ["一", "二", "三", "四", "五", "六", "日"];

export const weekdayName = (day: Day): string => `周${WEEKDAYS[weekdayOf(day) - 1]}`;

export interface DescribedDay {
  /** 功能编号 → 那个功能当天的内容。没有内容的功能不出现。 */
  sections: Record<string, unknown>;
  markdown: string;
}

/** 某一天的全部内容。网页的「复制这一天」和服务器的按天接口用的是同一份。 */
export async function describeDay(
  features: readonly FeatureDefine[],
  context: DayContext,
): Promise<DescribedDay> {
  const sections: Record<string, unknown> = {};
  const parts = [`# ${context.day} ${weekdayName(context.day)}`];
  for (const feature of features) {
    const section = await feature.describeDay?.(context);
    if (!section) continue;
    sections[feature.id] = section.data;
    parts.push(`## ${feature.name}`, section.markdown.trim());
  }
  if (parts.length === 1) parts.push("这一天没有记录。");
  return { sections, markdown: `${parts.join("\n\n")}\n` };
}
