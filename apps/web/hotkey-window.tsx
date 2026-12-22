import { setUpHotkey } from "#foundation/client/desktop.ts";
import type { FeatureClient, FeaturePage } from "#foundation/client/feature-client.ts";

/** 登记表里哪一页是热键小条。 */
export function findHotkeyPage(features: readonly FeatureClient[]): FeaturePage | undefined {
  for (const { hotkeyPage, pages = [] } of features) {
    const page = pages.find(({ path }) => path === hotkeyPage?.path);
    if (page) return page;
  }
  return undefined;
}

/** 告诉桌面外壳热键弹出哪一页；没有功能要弹就什么都不说，热键整个不出现。 */
export function registerHotkeyPage(features: readonly FeatureClient[]): void {
  const page = findHotkeyPage(features);
  if (!page) return;
  setUpHotkey({ path: page.path, title: page.title }).catch((error: unknown) =>
    console.error("热键没设上：", error),
  );
}
