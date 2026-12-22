/** 页面现在跑在哪：浏览器，还是哪个平台的外壳。 */
export type ShellKind = "web" | "android" | "ios" | "windows";

/** 只看外壳自己挂上来的标记，不为这一句引入任何外壳的包。 */
export function shellKind(): ShellKind {
  if (typeof window === "undefined") return "web";
  if ("__TAURI_INTERNALS__" in window) return "windows";
  const { Capacitor } = window as { Capacitor?: { getPlatform?: () => string } };
  const platform = Capacitor?.getPlatform?.();
  return platform === "android" || platform === "ios" ? platform : "web";
}
