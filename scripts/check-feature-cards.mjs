// 每个功能动工前先写清：给谁用、多久不用就藏、最小能试的版本。
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { finishCheck } from "./project-files.mjs";

const REQUIRED_HEADINGS = ["谁在什么场景用", "多久低于多少次就藏", "最小能试的版本"];

const folders = existsSync("features")
  ? readdirSync("features", { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
  : [];
const problems = [];

for (const folder of folders) {
  const card = `features/${folder}/README.md`;
  if (!existsSync(card)) {
    problems.push(`${card}: 缺立项卡`);
    continue;
  }
  const sections = new Map(
    readFileSync(card, "utf8")
      .split(/^## /m)
      .slice(1)
      .map((part) => {
        const [heading, ...body] = part.split("\n");
        return [heading.trim(), body.join("\n").trim()];
      }),
  );
  for (const heading of REQUIRED_HEADINGS) {
    if (!sections.get(heading)) problems.push(`${card}: 缺「${heading}」或下面是空的`);
  }
}

finishCheck("立项卡", folders.length, problems, { allowEmpty: true });
