// 生成自动更新要读的 latest.json，传到固定的 desktop-latest 那个 Release 上。
// 用法：node scripts/release/updater-manifest.mjs <版本号> <tag> <.sig 文件> <输出文件>
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** 发布时要把安装包改成这个名字再传。 */
export const INSTALLER_NAME = "zday-setup.exe";
const REPOSITORY = "zho-run/zday";

/** 缺一样就抛：拼出一份看着正常的文件，要等用户点更新时才发现装不上。 */
export function buildUpdaterManifest({ version, tag, signature, pubDate }) {
  if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version ?? "")) {
    throw new Error(`版本号要是三段号（如 26.1223.1），收到：${JSON.stringify(version)}`);
  }
  if (!tag) throw new Error("tag 不能空，不然下载地址是半截的");
  if (!signature?.trim()) throw new Error("签名是空的，装机时验签一定不过");
  return {
    version,
    pub_date: pubDate,
    platforms: {
      "windows-x86_64": {
        signature: signature.trim(),
        url: `https://github.com/${REPOSITORY}/releases/download/${tag}/${INSTALLER_NAME}`,
      },
    },
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [version, tag, signatureFile, outputFile] = process.argv.slice(2);
  const manifest = buildUpdaterManifest({
    version,
    tag,
    signature: readFileSync(signatureFile, "utf8"),
    pubDate: new Date().toISOString(),
  });
  writeFileSync(outputFile, `${JSON.stringify(manifest, null, 2)}\n`);
}
