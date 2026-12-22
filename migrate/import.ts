// 旧版的库导成新库：pnpm import-old <旧库副本> <新库> [--expect <json 文件>] [--final]
// 旧库只读。新库的位置要空着，或放着上次导出来的预览库；服务器要先停掉。
// --expect 的内容是 { "名字": 数目 }，名字见 report.ts 的 countAll，例如 "time_entries.imported"。
// --final 只在切换那天用：导出来的库不再算预览库，以后再导会拒绝，免得把真记录清掉。
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { importOld } from "./import-old.ts";

const USAGE = "用法：pnpm import-old <旧库副本> <新库> [--expect <json 文件>] [--final]";

try {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { expect: { type: "string" }, final: { type: "boolean" } },
  });
  const [source, target, ...extra] = positionals;
  if (!source || !target || extra.length > 0) throw new Error(USAGE);
  // pnpm 跑脚本时会换到仓库根目录，人原来在哪记在 INIT_CWD
  const from = process.env.INIT_CWD ?? process.cwd();
  const targetPath = resolve(from, target);
  const { report, problems } = importOld({
    sourcePath: resolve(from, source),
    targetPath,
    expectPath: values.expect === undefined ? undefined : resolve(from, values.expect),
    isFinal: values.final,
  });
  console.log(report);
  if (problems.length > 0) {
    console.error(`\n核对没过，新库没动：\n${problems.map((line) => `  ${line}`).join("\n")}`);
    process.exitCode = 1;
  } else {
    const kind = values.final ? "以后不会再被导入覆盖" : "是预览库，再导一次会整个换掉";
    console.log(`\n导好了：${targetPath}（${kind}）`);
  }
} catch (error) {
  console.error("没导成，新库没动：", error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
