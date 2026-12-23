// 唯一的门禁：依次跑，任何一步不过立刻停下并指出是哪一步。
import { spawnSync } from "node:child_process";

const STEPS = [
  ["代码规范", "pnpm -s lint"],
  ["样式禁裸值", "pnpm -s lint:css"],
  ["类型检查", "pnpm -s typecheck"],
  ["根目录", "pnpm -s check:root"],
  ["分层", "pnpm -s check:layers"],
  ["词表", "pnpm -s check:vocabulary"],
  ["立项卡", "pnpm -s check:cards"],
  ["禁真实等待", "pnpm -s check:wait"],
  ["测试", "pnpm -s test"],
  ["构建", "pnpm -s build"],
  ["拆除演练", "pnpm -s check:drill"],
];

for (const [index, [name, command]] of STEPS.entries()) {
  const startedAt = performance.now();
  console.log(`\n▶ [${index + 1}/${STEPS.length}] ${name}`);
  const { status } = spawnSync(command, { shell: true, stdio: "inherit" });
  if (status !== 0) {
    console.error(`\n✗ 门禁停在第 ${index + 1} 步：${name}（${command}）`);
    process.exit(1);
  }
  console.log(`✓ ${name}（${((performance.now() - startedAt) / 1000).toFixed(1)} 秒）`);
}
console.log("\n✓ 门禁全部通过");
