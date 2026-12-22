/** Windows 外壳才有的几件事。只在 shellKind() 是 "windows" 时调。 */

export interface DesktopStatus {
  version: string;
  /** null：开发版，不设开机自启。 */
  autostart: boolean | null;
  update: {
    /** off：这一版不会自动更新。 */
    phase: "off" | "idle" | "busy" | "ready";
    newVersion: string | null;
    failed: boolean;
  };
}

export const readDesktopStatus = () => callShell<DesktopStatus>("desktop_status");
export const setAutostart = (enabled: boolean) => callShell<void>("set_autostart", { enabled });
export const checkForUpdate = () => callShell<void>("check_update");
export const installUpdate = () => callShell<void>("install_update");

// 网页和手机用同一份打包结果，外壳的包用到时才引，首屏才不会带上
async function callShell<Result>(command: string, args?: Record<string, unknown>): Promise<Result> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<Result>(command, args);
}
