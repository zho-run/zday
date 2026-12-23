/** 手机外壳查有没有新的安装包。只在 shellKind() 是 "android" 或 "ios" 时调。 */
import { z } from "zod";

const RELEASES = "https://api.github.com/repos/zho-run/zday/releases?per_page=30";
const DOWNLOADS = "https://github.com/zho-run/zday/";
const PACKAGE_SUFFIX = { android: ".apk", ios: ".ipa" };

const releasesSchema = z.array(
  z.object({
    tag_name: z.string(),
    assets: z.array(z.object({ name: z.string(), browser_download_url: z.string() })),
  }),
);

export interface NewerApp {
  code: string;
  url: string;
}

/** 装着的这一版的发版号。自己在电脑上打的包没有发版号。 */
export async function readAppCode(): Promise<string> {
  const { App } = await import("@capacitor/app");
  return (await App.getInfo()).build;
}

/** 查不到一律当没有：限流、断网、回来的不是数据，都不值得打扰人。 */
export async function findNewerApp(
  platform: "android" | "ios",
  currentCode: string,
): Promise<NewerApp | null> {
  try {
    const response = await fetch(RELEASES, { signal: AbortSignal.timeout(10_000) });
    if (!response.ok) return null;
    // 新的排在前面。最前的那个可能还没传上本平台的包（各平台各打各的），要接着往后找
    for (const release of releasesSchema.parse(await response.json())) {
      // 固定放更新清单的 desktop-latest 这类不是一次发版
      const code = /^v(\d{8})$/.exec(release.tag_name)?.[1];
      if (!code || Number(code) <= Number(currentCode)) continue;
      const found = release.assets.find(
        ({ name, browser_download_url }) =>
          name.endsWith(PACKAGE_SUFFIX[platform]) && isFromThisRepository(browser_download_url),
      );
      if (found) return { code, url: found.browser_download_url };
    }
    return null;
  } catch (error) {
    console.warn("没查成新版：", error);
    return null;
  }
}

/** 先让 URL 把 `..` 之类的写法算清楚再比开头，不然能绕到别人的仓库去。 */
function isFromThisRepository(address: string): boolean {
  return URL.canParse(address) && new URL(address).href.startsWith(DOWNLOADS);
}
