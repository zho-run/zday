// 测试里不许真的等：用假时钟，或等条件成立（vi.waitFor / findBy…）。
import { readFileSync } from "node:fs";
import { finishCheck, listProjectFiles } from "./project-files.mjs";

const REAL_WAITS = [
  /\bsetTimeout\s*\([\s\S]{0,200}?,\s*[1-9][\d_]*\s*\)/g,
  /\bsetTimeout\s*\(\s*\w+\s*,\s*[a-zA-Z_$][\w$]*\s*\)/g,
  /\b(sleep|delay|waitForTimeout)\s*\(\s*[1-9]/g,
  /from\s+["'](node:)?timers\/promises["']/g,
];

const files = listProjectFiles().filter(
  (file) => /\.test\.(ts|tsx|mjs)$/.test(file) || file.startsWith("foundation/testing/"),
);
const problems = [];

for (const file of files) {
  const text = readFileSync(file, "utf8");
  for (const pattern of REAL_WAITS) {
    for (const match of text.matchAll(pattern)) {
      const line = text.slice(0, match.index).split("\n").length;
      problems.push(`${file}:${line}: ${match[0].split("\n")[0]}`);
    }
  }
}

finishCheck("禁真实等待", files.length, problems, { allowEmpty: true });
