import { mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { timeZoneSetting } from "#core/settings.ts";
import { readOld } from "./read-old.ts";
import { countAll, findMismatches, findUnbalanced, writeReport } from "./report.ts";
import { convert } from "./to-new.ts";
import { refuseUnlessReplaceable, removeDbFiles, replaceDb, writeNewDb } from "./write-new.ts";

export interface ImportOptions {
  sourcePath: string;
  targetPath: string;
  /** 本机的期望数目文件：名字 → 数目。 */
  expectPath?: string;
  /** 切换那天的最后一次：导出来的库不再是预览库，以后不会被覆盖。 */
  isFinal?: boolean;
}

/**
 * 旧库副本导成新库。`problems` 非空表示核对没过，新库的位置原样没动；
 * 不许覆盖、读不了这类直接抛错，同样什么都不改。
 */
export function importOld({ sourcePath, targetPath, expectPath, isFinal = false }: ImportOptions): {
  report: string;
  problems: string[];
} {
  refuseUnlessReplaceable(targetPath);
  // Windows 记事本存的文件开头可能带 BOM
  const expected: unknown =
    expectPath === undefined ? {} : JSON.parse(readFileSync(expectPath, "utf8").replace(/^\uFEFF/, ""));
  // 新库是空的起步，设置里的时区就是默认值
  const timeZone = timeZoneSetting.fallback;
  const old = readOld(sourcePath);
  const converted = convert(old, timeZone);
  const report = writeReport(converted, old.otherTables, timeZone);
  const mismatched = [...findUnbalanced(converted), ...findMismatches(countAll(converted), expected)];
  if (mismatched.length > 0) return { report, problems: mismatched };

  const readyPath = `${targetPath}.importing`;
  mkdirSync(dirname(targetPath), { recursive: true });
  try {
    const problems = writeNewDb(readyPath, converted, isFinal);
    if (problems.length === 0) replaceDb(readyPath, targetPath);
    return { report, problems };
  } finally {
    removeDbFiles(readyPath);
  }
}
