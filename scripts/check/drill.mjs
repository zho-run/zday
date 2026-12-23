// 拆除演练：在临时副本里把每个功能单独删掉，其余部分必须照常通过类型检查、测试和构建。
// 不带参数拆全部；带功能编号只拆那几个：node scripts/check/drill.mjs clip time
import { execFileSync, spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";

const STEPS = ["typecheck", "test", "build"];
const REGISTRY_FILES = ["registry/define.ts", "registry/client.ts", "registry/server.ts"];

const root = resolve(import.meta.dirname, "../..");
const scripts = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).scripts;
// 含还没提交的改动，但不含已经删掉的
const files = execFileSync("git", ["ls-files", "-co", "--exclude-standard", "-z"], {
  cwd: root,
  encoding: "utf8",
})
  .split("\0")
  // migrate 不参加演练：它的职责就是认识每一张表，而且用完即删
  .filter((file) => file !== "" && !file.startsWith("migrate/") && existsSync(join(root, file)));
const allFeatures = readdirSync(join(root, "features"), { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name);
const asked = process.argv.slice(2);
const unknown = asked.filter((name) => !allFeatures.includes(name));
if (unknown.length > 0) {
  console.error(`[拆除演练] 没有这个功能：${unknown.join("、")}`);
  process.exit(1);
}
const features = asked.length > 0 ? asked : allFeatures;

const failed = features.filter((feature) => !survivesWithout(feature));
if (failed.length > 0) {
  console.error(`[拆除演练] 拆不下来：${failed.join("、")}`);
  process.exit(1);
}
console.log(`[拆除演练] 通过（${features.length} 个功能逐个拆过）`);

function survivesWithout(feature) {
  const copy = mkdtempSync(join(tmpdir(), `zday-drill-${feature}-`));
  const link = join(copy, "node_modules");
  try {
    for (const file of files) {
      if (file.startsWith(`features/${feature}/`)) continue;
      mkdirSync(dirname(join(copy, file)), { recursive: true });
      cpSync(join(root, file), join(copy, file));
    }
    if (removeRegistryLines(copy, feature) === 0) {
      console.error(`✗ ${feature}：registry 里没有标着「// feature:${feature}」的行，没法演练`);
      return false;
    }
    symlinkSync(join(root, "node_modules"), link, "junction");
    const env = { ...process.env, PATH: `${join(link, ".bin")}${delimiter}${process.env.PATH}` };
    return STEPS.every((step) => {
      const { status, stdout, stderr } = spawnSync(scripts[step], {
        cwd: copy,
        env,
        shell: true,
        encoding: "utf8",
      });
      if (status !== 0) console.error(`✗ 拆掉 ${feature} 后，${step} 不过：\n${stdout}${stderr}`);
      return status === 0;
    });
  } finally {
    // 先解开联接再删，免得顺着它删到真的依赖
    if (existsSync(link)) unlinkSync(link);
    rmSync(copy, { recursive: true, force: true });
  }
}

function removeRegistryLines(copy, feature) {
  const mark = new RegExp(`//\\s*feature:${feature}\\s*$`);
  let removedCount = 0;
  for (const file of REGISTRY_FILES) {
    const lines = readFileSync(join(copy, file), "utf8").split("\n");
    const kept = lines.filter((line) => !mark.test(line));
    removedCount += lines.length - kept.length;
    writeFileSync(join(copy, file), kept.join("\n"));
  }
  return removedCount;
}
