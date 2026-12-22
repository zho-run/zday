// 发布号（8 位 YYMMDDNN）变成 Windows 安装包的版本号（YY.MMDD.NN），打印成 tauri 的合并配置。
// 网页要先单独构建好：打包那一步带着签名私钥，不让它再去跑网页的构建依赖。
// 用法：node scripts/release/desktop-version.mjs 26122301 > version.json && tauri build --config version.json
import { fileURLToPath } from "node:url";

/** semver 不许前导零，所以每段都转成数。跨月跨年都照样越来越大，更新才比得出新旧。 */
export function toDesktopVersion(code) {
  if (!/^\d{8}$/.test(code)) throw new Error(`发布号要是 8 位数字，收到：${JSON.stringify(code)}`);
  return [code.slice(0, 2), code.slice(2, 6), code.slice(6)].map(Number).join(".");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  console.log(
    JSON.stringify({ version: toDesktopVersion(process.argv[2]), build: { beforeBuildCommand: null } }),
  );
}
