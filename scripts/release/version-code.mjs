// 算这次发版的号：8 位 YYMMDDNN，日期按上海算，NN 是当天第几次。tag 名是 v<8 位>。
// 用法：node scripts/release/version-code.mjs >> "$GITHUB_OUTPUT"（要先拉到全部 tag）
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dayOf } from "../../core/day.ts";

export function nextVersionCode(now, tags) {
  const date = dayOf(now, "Asia/Shanghai").slice(2).replaceAll("-", "");
  // 仓库里还有 shell-4、desktop-latest 这类别的 tag，只认自己的格式
  const releasedToday = new RegExp(`^v${date}(\\d{2})$`);
  // 取最大号而不是数个数：中间删过 tag 时，数个数会算出用过的号
  const last = Math.max(0, ...tags.map((tag) => Number(releasedToday.exec(tag)?.[1] ?? 0)));
  // 再往上是 9 位：安装包版本号和 App 里查新版都只认 8 位
  if (last >= 99) throw new Error("今天已经发了 99 次，明天再发");
  return `${date}${String(last + 1).padStart(2, "0")}`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const tags = execFileSync("git", ["tag", "-l"], { encoding: "utf8" }).split("\n");
  const code = nextVersionCode(new Date(), tags);
  console.log(`code=${code}\ntag=v${code}`);
}
