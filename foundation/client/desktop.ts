/** Windows 外壳才有的几件事。只在 shellKind() 是 "windows" 时调。 */

export interface DesktopStatus {
  version: string;
  /** null：开发版，不设开机自启。 */
  autostart: boolean | null;
  /** null：没有功能要弹小条。keys 是 null 表示关着；isTaken：被别的程序占着，现在按了没反应。 */
  hotkey: { keys: string | null; isTaken: boolean } | null;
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
/** 告诉外壳热键弹出哪一页。没告诉它，它就不注册热键。 */
export const setUpHotkey = (page: { path: string; title: string }) =>
  callShell<void>("set_up_hotkey", { page });
/** null 是关掉。注册不上会抛错，旧的还在用。 */
export const setHotkey = (keys: string | null) => callShell<void>("set_hotkey", { keys });
export const showHotkeyWindow = () => callShell<void>("show_hotkey_window");
export const closeHotkeyWindow = () => callShell<void>("close_hotkey_window");
export const openMainWindow = () => callShell<void>("show_main_window");
/** 按下热键的那一刻（毫秒数），还没显示出来的那次；没有是 null。 */
export const readPendingPress = () => callShell<number | null>("pending_press");

/** 外壳每次按下热键往这个页面里发一个事件，带着按下的那一刻。 */
export function onHotkeyPress(listener: (pressedAt: Date) => void): () => void {
  const onPress = (event: Event) => listener(new Date((event as CustomEvent<number>).detail));
  window.addEventListener("zday-hotkey", onPress);
  return () => window.removeEventListener("zday-hotkey", onPress);
}

// 网页和手机用同一份打包结果，外壳的包用到时才引，首屏才不会带上
async function callShell<Result>(command: string, args?: Record<string, unknown>): Promise<Result> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<Result>(command, args);
}
