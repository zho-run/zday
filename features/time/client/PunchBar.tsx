import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { dayOf } from "#core/day.ts";
import { useTimeZone } from "#foundation/client/clock.ts";
import { readConnection } from "#foundation/client/connection.ts";
import {
  closeHotkeyWindow,
  onHotkeyPress,
  openMainWindow,
  readPendingPress,
  showHotkeyWindow,
} from "#foundation/client/desktop.ts";
import { useLocalDb } from "#foundation/client/rows.ts";
import { describeNextPunch } from "../define.ts";
import { CategoryButtons } from "./CategoryChoice.tsx";
import { punchTo } from "./change-entries.ts";
import { BUTTON_COUNT, usePunchChoices } from "./use-punch-choices.ts";
import "./time.css";

/** 「刚记过」让人看清再关。 */
const NOTICE_MS = 1_200;

const report = (error: unknown) => console.error("叫不动外壳：", error);
const close = () => void closeHotkeyWindow().catch(report);

/** 全局热键弹出的小条：按数字就记到按下热键的那一刻。窗口常驻藏着，每次按下换一个时刻。 */
export function PunchBar() {
  const db = useLocalDb();
  const timeZone = useTimeZone();
  const [pressedAt, setPressedAt] = useState<Date | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const isPicked = useRef(false);
  const closing = useRef<ReturnType<typeof setTimeout>>(undefined);
  const choices = usePunchChoices(dayOf(pressedAt ?? new Date(), timeZone), timeZone);
  const shown = choices?.ordered.slice(0, BUTTON_COUNT) ?? [];
  const isReady = pressedAt !== null && choices !== null;

  useEffect(() => {
    const start = (at: Date) => {
      // 上一次的「刚记过」还没到点，不能把这一次关掉
      clearTimeout(closing.current);
      isPicked.current = false;
      setNotice(null);
      setPressedAt(at);
    };
    const stop = onHotkeyPress(start);
    // 页面还没听到就按下的那一次，外壳替我们记着
    readPendingPress()
      .then((at) => at !== null && start(new Date(at)))
      .catch(report);
    return () => {
      stop();
      clearTimeout(closing.current);
    };
  }, []);

  // 画好这一次的内容再让窗口露面，不然会先闪一下上一次的
  useLayoutEffect(() => {
    if (pressedAt && isReady) void showHotkeyWindow().catch(report);
  }, [pressedAt, isReady]);

  const pick = async (categoryId: string) => {
    if (!pressedAt || isPicked.current) return;
    isPicked.current = true;
    try {
      if (await punchTo(db, categoryId, pressedAt, timeZone, "hotkey")) {
        close();
        return;
      }
      setNotice("刚记过");
      closing.current = setTimeout(close, NOTICE_MS);
    } catch (error) {
      console.error("没记上：", error);
      isPicked.current = false;
      setNotice("没记上，再按一次");
    }
  };

  const onKey = useRef<(event: KeyboardEvent) => void>(() => undefined);
  onKey.current = (event) => {
    if (event.key === "Escape" || event.code === "Escape") {
      close();
      return;
    }
    // 看按的是哪个键：输入法开着时 key 是 "Process"
    const number = /^(?:Digit|Numpad)([1-8])$/.exec(event.code)?.[1];
    const category = number && !event.repeat ? shown[Number(number) - 1] : undefined;
    if (!category) return;
    event.preventDefault();
    void pick(category.id);
  };
  useEffect(() => {
    const listen = (event: KeyboardEvent) => onKey.current(event);
    window.addEventListener("keydown", listen);
    return () => window.removeEventListener("keydown", listen);
  }, []);

  if (!pressedAt || !choices) return null;
  return (
    <main className="time-quick">
      <p className="time-next">{describeNextPunch(choices.latest, pressedAt, timeZone)}</p>
      {shown.length === 0 ? (
        <>
          <p className="time-line">这台电脑上还没有分类，打开 zday 看看。</p>
          <button
            type="button"
            className="ds-btn ds-btn--primary"
            onClick={() => void openMainWindow().catch(report)}
          >
            打开 zday
          </button>
        </>
      ) : (
        <CategoryButtons
          shown={shown}
          categories={choices.categories}
          label="点一下就记"
          onPick={(categoryId) => void pick(categoryId)}
          isNumbered
        />
      )}
      {notice && (
        <p className="time-notice" role="status">
          {notice}
        </p>
      )}
      {readConnection().baseUrl === "" && (
        <p className="ds-text-caption">还没连服务器，记的先存在这台电脑上。</p>
      )}
    </main>
  );
}
