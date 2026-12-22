import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";

/** 仓库里的全部文件（含还没提交的，不含被忽略的），一律正斜杠相对路径。 */
export function listProjectFiles() {
  const output = execFileSync("git", ["ls-files", "-co", "--exclude-standard", "-z"], { encoding: "utf8" });
  return [...new Set(output.split("\0"))].filter((file) => file && existsSync(file));
}

/** 检查脚本的统一收尾：有问题就逐条印出并退 1；没扫到东西也算失败，免得空转装绿。 */
export function finishCheck(name, scannedCount, problems, { allowEmpty = false } = {}) {
  if (problems.length > 0) {
    console.error(
      `[${name}] 发现 ${problems.length} 处问题：\n${problems.map((line) => `  ${line}`).join("\n")}`,
    );
    process.exit(1);
  }
  if (scannedCount === 0 && !allowEmpty) {
    console.error(`[${name}] 一个文件都没扫到，检查本身坏了`);
    process.exit(1);
  }
  console.log(`[${name}] 通过（扫了 ${scannedCount} 个）`);
}
