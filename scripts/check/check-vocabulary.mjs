// 一个东西只有一个名字：旧名不许进来；core 与 foundation 里不许出现任何功能的表名。
import { readFileSync } from "node:fs";
import { featureDefines } from "../../registry/define.ts";
import { findName } from "./find-name.mjs";
import { finishCheck, listProjectFiles } from "./project-files.mjs";

const RETIRED_NAMES = ["task", "todo", "occurrence", "quick note", "track", "goal"];

const tableNames = featureDefines.flatMap((feature) => feature.tables.map((table) => table.name));
const problems = [];
const files = listProjectFiles().filter((file) => !file.startsWith("migrate/"));
let scannedCount = 0;

for (const file of files) {
  const retiredInPath = findName(file, RETIRED_NAMES);
  if (retiredInPath) problems.push(`${file}: 文件名用了旧名「${retiredInPath}」`);
  if (!/\.(ts|tsx|sql|json)$/.test(file)) continue;
  scannedCount += 1;
  const inBase = /^(core|foundation)\//.test(file);
  readFileSync(file, "utf8")
    .split("\n")
    .forEach((line, index) => {
      const retired = findName(line, RETIRED_NAMES);
      if (retired) problems.push(`${file}:${index + 1}: 用了旧名「${retired}」`);
      const table = inBase ? findName(line, tableNames) : undefined;
      if (table) problems.push(`${file}:${index + 1}: 地基里出现了功能的表名「${table}」`);
    });
}

finishCheck("词表", scannedCount, problems);
