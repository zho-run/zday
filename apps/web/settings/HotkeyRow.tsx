import { type KeyboardEvent, useState } from "react";
import { setHotkey } from "#foundation/client/desktop.ts";
import { Problem } from "./Problem.tsx";

const SHOWN_NAMES: Record<string, string> = { Space: "空格", Super: "Win" };

const showKeys = (keys: string) =>
  keys
    .split("+")
    .map((key) => SHOWN_NAMES[key] ?? key)
    .join(" + ");

const MODIFIER_CODE = /^(?:Control|Alt|Shift|Meta)(?:Left|Right)$/;

/** 按下的组合写成外壳认的样子；不带 Ctrl、Alt、Win 的返回 null。 */
function writeKeys({ ctrlKey, altKey, shiftKey, metaKey, code }: KeyboardEvent): string | null {
  if (!ctrlKey && !altKey && !metaKey) return null;
  const held = [ctrlKey && "Ctrl", altKey && "Alt", shiftKey && "Shift", metaKey && "Super"];
  return [...held.filter(Boolean), code.replace(/^(?:Key|Digit)/, "")].join("+");
}

/** 设置里「热键」那一行：现在是什么、改、关。onChanged：改完重新读一遍外壳的状态。 */
export function HotkeyRow({
  hotkey,
  onChanged,
}: {
  hotkey: { keys: string | null; isTaken: boolean };
  onChanged: () => Promise<void>;
}) {
  const [isRecording, setIsRecording] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const change = async (keys: string | null) => {
    setIsRecording(false);
    setProblem(null);
    try {
      await setHotkey(keys);
    } catch (error) {
      console.error("热键没改成：", error);
      setProblem(typeof error === "string" ? error : "没改成，再试一次");
    }
    await onChanged();
  };
  const record = (event: KeyboardEvent) => {
    if (event.code === "Tab") return;
    event.preventDefault();
    if (event.code === "Escape") {
      setIsRecording(false);
      setProblem(null);
      return;
    }
    if (MODIFIER_CODE.test(event.code)) return;
    const keys = writeKeys(event);
    if (keys) void change(keys);
    else setProblem("要带上 Ctrl、Alt 或 Win 键，再按一次");
  };

  const { keys, isTaken } = hotkey;
  return (
    <div className="settings-field">
      <p className="settings-status">
        {!keys && "热键没有开"}
        {keys && !isTaken && `在任何程序里按 ${showKeys(keys)} 就能记一段时间`}
        {keys && isTaken && `记时间的热键是 ${showKeys(keys)}`}
      </p>
      {keys && isTaken && <Problem>这个组合被别的程序占着，现在按了没反应。换一个</Problem>}
      {isRecording ? (
        <input
          className="ds-input"
          aria-label="新的热键"
          placeholder="按下新的组合键，Esc 取消"
          readOnly
          // biome-ignore lint/a11y/noAutofocus: 点了「改热键」就是要接着按键
          autoFocus
          onKeyDown={record}
          onBlur={() => setIsRecording(false)}
        />
      ) : (
        <div>
          <button type="button" className="ds-btn" onClick={() => setIsRecording(true)}>
            改热键
          </button>
          {keys && (
            <button type="button" className="ds-btn ds-btn--ghost" onClick={() => void change(null)}>
              关掉热键
            </button>
          )}
        </div>
      )}
      {problem && <Problem>{problem}</Problem>}
    </div>
  );
}
