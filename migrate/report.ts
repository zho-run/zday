// 报告只写数目和编号，不写任何内容。
import { type Converted, GROUPS, type Group, type LeftOut } from "./to-new.ts";

const groups = Object.keys(GROUPS) as Group[];
const countLeftOut = ({ leftOut }: Converted, group: Group) =>
  leftOut.filter((each) => each.group === group).length;

/** 能拿来核对的全部数目。`--expect` 的文件里写的就是这些名字。 */
export function countAll(converted: Converted): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const group of groups) {
    counts[`${group}.old`] = converted.old[group];
    counts[`${group}.imported`] = converted.imported[group];
    counts[`${group}.leftOut`] = countLeftOut(converted, group);
  }
  return {
    ...counts,
    "clips.rows": converted.clips.length,
    "routine_checks.rows": converted.checks.length,
    ...converted.extraCounts,
  };
}

/** 每一类都要旧几条 = 导进来几条 + 没导几条，对不上说明有行悄悄丢了。 */
export const findUnbalanced = (converted: Converted): string[] =>
  groups
    .filter((group) => converted.old[group] !== converted.imported[group] + countLeftOut(converted, group))
    .map(
      (group) =>
        `${GROUPS[group]}对不上：旧 ${converted.old[group]} 条，导进来 ${converted.imported[group]} 条，没导 ${countLeftOut(converted, group)} 条`,
    );

/** `expected` 是期望文件里读出来的东西；写错的名字也算对不上，免得以为核对过了。 */
export function findMismatches(counts: Record<string, number>, expected: unknown): string[] {
  if (typeof expected !== "object" || expected === null || Array.isArray(expected)) {
    return ["期望文件要写成一个 JSON 对象：名字 → 数目"];
  }
  return Object.entries(expected).flatMap(([name, wanted]) => {
    if (!(name in counts)) return [`期望文件里的「${name}」不是能核对的数`];
    return counts[name] === wanted ? [] : [`${name}：期望 ${wanted}，实际 ${counts[name]}`];
  });
}

/** 同一类、同一个原因的合成一行。 */
function listByReason(leftOut: readonly LeftOut[]): string[] {
  const byReason = new Map<string, string[]>();
  for (const { group, id, reason } of leftOut) {
    const heading = `${GROUPS[group]} · ${reason}`;
    byReason.set(heading, [...(byReason.get(heading) ?? []), id]);
  }
  return [...byReason].map(([heading, ids]) => `  ${heading}（${ids.length}）：${ids.join("、")}`);
}

export function writeReport(
  converted: Converted,
  otherTables: readonly [string, number][],
  timeZone: string,
): string {
  const counts = countAll(converted);
  const skippedTables = otherTables.filter(([, rows]) => rows > 0).map(([name, rows]) => `${name} ${rows}`);
  return [
    `导入报告（按 ${timeZone} 算日子）`,
    ...groups.map(
      (group) =>
        `  ${GROUPS[group]}：旧 ${converted.old[group]}，导入 ${converted.imported[group]}，没导 ${countLeftOut(converted, group)}`,
    ),
    `  随手存新库里 ${counts["clips.rows"]} 行；例行勾选记录新库里 ${counts["routine_checks.rows"]} 行`,
    `  规则生成的每一次 ${counts["occurrences.ofRules"]}：只完成 ${counts["occurrences.done"]}，只跳过 ${counts["occurrences.skipped"]}，两个都标 ${counts["occurrences.both"]}，没处理 ${counts["occurrences.pending"]}`,
    `  导为停用的例行 ${counts["routines.stopped"]}`,
    `  每条例行的步骤数：${converted.routines.map(({ id, steps }) => `${id} ${steps.length}`).join("、") || "无"}`,
    `  不在导入范围：任务表里的普通任务 ${converted.otherTasks}；整张不导的表 ${skippedTables.join("、") || "无"}`,
    "没导的：",
    ...(converted.leftOut.length > 0 ? listByReason(converted.leftOut) : ["  无"]),
    "要留意的：",
    ...(converted.remarks.length > 0
      ? converted.remarks.map(({ text, ids }) => `  ${text}（${ids.length}）：${ids.join("、")}`)
      : ["  无"]),
  ].join("\n");
}
