// 根目录只放认死位置的文件，别的各归各的文件夹。连不进 Git 的也查：日志、临时库最爱往这里掉。
import { readdirSync } from "node:fs";
import { finishCheck } from "./project-files.mjs";

const ALLOWED = new Set([
  // 工具、GitHub 和协作入口只认根目录
  ...[".gitattributes", ".gitignore", "AGENTS.md", "CLAUDE.md", "LICENSE", "README.md"],
  ...["package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml", "biome.json", "vitest.config.ts"],
  // 代码和工程
  ...["apps", "registry", "features", "foundation", "core", "migrate"],
  ...["config", "deploy", "docs", "scripts", ".githooks", ".github"],
  // 只在本机
  ...[".git", ".local", ".claude", ".dispatch", ".worktrees", "docs_local", "node_modules"],
  ...[".vscode", ".idea", ".DS_Store", "Thumbs.db"],
]);

const names = readdirSync(".");
const problems = names
  .filter((name) => !ALLOWED.has(name))
  .map(
    (name) =>
      `${name}: 不该放在根目录。工具配置进 config/，部署进 deploy/，脚本进 scripts/，日志和本机数据进 .local/；真的只能放这里，再加进 scripts/check/check-root.mjs 的名单`,
  );

finishCheck("根目录", names.length, problems);
