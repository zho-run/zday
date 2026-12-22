import { useCallback, useEffect, useState } from "react";
import {
  checkForUpdate,
  type DesktopStatus,
  installUpdate,
  readDesktopStatus,
  setAutostart,
} from "#foundation/client/desktop.ts";
import { shellKind } from "#foundation/client/shell-kind.ts";
import { HotkeyRow } from "./HotkeyRow.tsx";
import { Problem } from "./Problem.tsx";

/** 后台也在查更新，开着设置页时隔一会儿看一眼。 */
const REFRESH_MS = 5_000;

export function DesktopCard() {
  return shellKind() === "windows" ? <ThisComputer /> : null;
}

function ThisComputer() {
  const [status, setStatus] = useState<DesktopStatus | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [isChecking, setIsChecking] = useState(false);
  const [hasChecked, setHasChecked] = useState(false);

  const refresh = useCallback(async () => {
    try {
      setStatus(await readDesktopStatus());
    } catch (error) {
      console.error("没读到外壳状态：", error);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [refresh]);

  /** 叫外壳做一件事，做完照它实际的样子显示。 */
  const run = async (action: () => Promise<void>, failure: string) => {
    setProblem(null);
    try {
      await action();
    } catch (error) {
      console.error(failure, error);
      setProblem(failure);
    }
    await refresh();
  };
  const check = async () => {
    setIsChecking(true);
    await run(checkForUpdate, "没查成，过一会儿再试");
    setIsChecking(false);
    setHasChecked(true);
  };

  if (!status) return null;
  const { version, autostart, hotkey, update } = status;
  const isBusy = isChecking || update.phase === "busy";
  return (
    <section className="ds-card settings-card">
      <h2 className="ds-text-h2">这台电脑</h2>
      {autostart !== null && (
        <label>
          <input
            type="checkbox"
            checked={autostart}
            onChange={() => void run(() => setAutostart(!autostart), "没改成，再试一次")}
          />{" "}
          开机时自动打开（缩在右下角）
        </label>
      )}
      <p className="settings-status">点右上角关闭，只是缩到右下角；要退出，右键那里的图标点「退出」。</p>
      {hotkey && <HotkeyRow hotkey={hotkey} onChanged={refresh} />}
      <p className="settings-status">版本 {version === "0.0.0" ? "开发版" : version}</p>
      {update.phase === "off" && <p className="settings-status">这一版不会自动更新</p>}
      {update.phase !== "off" && isBusy && <p className="settings-status">正在检查更新…</p>}
      {update.phase === "idle" && !isBusy && (
        <>
          {update.failed && <Problem>没查到有没有新版，看看网络，过一会儿再试</Problem>}
          {!update.failed && hasChecked && <p className="settings-status">已经是最新版</p>}
          <button type="button" className="ds-btn" onClick={() => void check()}>
            检查更新
          </button>
        </>
      )}
      {update.phase === "ready" && !isBusy && (
        <>
          <p className="settings-status">新版 {update.newVersion} 下好了</p>
          <button
            type="button"
            className="ds-btn ds-btn--primary"
            onClick={() => void run(installUpdate, "没装成，过一会儿再试")}
          >
            更新并重启
          </button>
        </>
      )}
      {problem && <Problem>{problem}</Problem>}
    </section>
  );
}
