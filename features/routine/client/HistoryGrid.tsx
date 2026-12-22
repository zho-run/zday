import { useState } from "react";
import { addDays, type Day, weekdayOf } from "#core/day.ts";
import { useLocalDb } from "#foundation/client/rows.ts";
import {
  dueOn,
  isExpectedOn,
  type Routine,
  type RoutineCheck,
  resultsOf,
  type SlotResult,
} from "../define.ts";
import { checkRoutine, uncheckRoutine } from "./check-routine.ts";
import { nameDay } from "./name-day.ts";
import { useAttempt } from "./use-attempt.ts";

const WEEKS = 12;
const WEEKDAYS = ["一", "二", "三", "四", "五", "六", "日"];
const MARKS = { done: "✓", missed: "✕", skipped: "跳", pending: "", none: "" };

interface Cell {
  state: keyof typeof MARKS;
  label: string;
  /** 点一下做什么：勾上这天、取消某一次，或者只说一声为什么动不了。 */
  tap: { check: Day } | { uncheck: Day } | { explain: string };
}

/**
 * 历史里的一格。按日历的例行看「应做日是这天的那一次」；做完再算的没有应做日，看这天做了什么。
 */
function cellOf(
  routine: Routine,
  checks: readonly RoutineCheck[],
  { day, today, timeZone }: { day: Day; today: Day; timeZone: string },
): Cell {
  const isByCalendar = routine.rhythm.kind !== "afterDone";
  const results = resultsOf(routine, checks);
  const onSlot = results.find(({ slot }) => slot === day);
  const doneThatDay = results.find(({ doneOn }) => doneOn === day);
  const shown: SlotResult | undefined = isByCalendar ? onSlot : doneThatDay;
  if (shown) {
    const when = shown.doneOn === day ? "" : `（${nameDay(shown.doneOn)}做的）`;
    return {
      state: shown.state,
      label: `${shown.state === "done" ? "做了" : "跳过"}${when}`,
      tap: { uncheck: shown.slot },
    };
  }
  // 这天的事已经记在另一天头上：再勾会记两遍，或者把那一次盖掉
  const elsewhere = isByCalendar ? doneThatDay : onSlot;
  if (elsewhere) {
    const other = isByCalendar ? elsewhere.slot : elsewhere.doneOn;
    const label = isByCalendar ? `这天做的记在${nameDay(other)}那一格` : `这一次记在${nameDay(other)}那一格`;
    return { state: "none", label: `不用做，${label}`, tap: { explain: `${nameDay(day)}：${label}` } };
  }
  const tap = { check: day };
  if (day < today && isExpectedOn(routine, day, timeZone)) return { state: "missed", label: "没做", tap };
  if (day === today) {
    const due = dueOn(routine, checks, today);
    if (due && (!isByCalendar || due.slot === today)) return { state: "pending", label: "今天该做", tap };
  }
  return { state: "none", label: "不用做", tap };
}

/** 最近 12 周，一周一行。点一天补上，再点取消。 */
export function HistoryGrid({
  routine,
  checks,
  today,
  timeZone,
}: {
  routine: Routine;
  checks: readonly RoutineCheck[];
  today: Day;
  timeZone: string;
}) {
  const db = useLocalDb();
  const [explanation, setExplanation] = useState<string | null>(null);
  const { problem, attempt } = useAttempt();
  const first = addDays(today, 1 - weekdayOf(today) - 7 * (WEEKS - 1));
  const days = Array.from({ length: 7 * WEEKS }, (_, index) => addDays(first, index));
  const tapCell = (day: Day, { tap }: Cell) => {
    setExplanation("explain" in tap ? tap.explain : null);
    if ("check" in tap) void attempt(() => checkRoutine(db, routine, { slot: tap.check, doneOn: day }));
    if ("uncheck" in tap) void attempt(() => uncheckRoutine(db, routine, tap.uncheck));
  };

  return (
    <section className="routine-history" aria-label="最近 12 周">
      <h2 className="ds-text-h2">最近 12 周</h2>
      <p className="ds-text-caption">点一天补上，再点一下取消。✓ 做了，✕ 没做，跳 跳过，空白是不用做。</p>
      <div className="routine-grid">
        {WEEKDAYS.map((name) => (
          <span key={name} className="routine-grid-head" aria-hidden="true">
            {name}
          </span>
        ))}
        {days.map((day, index) => {
          if (day > today) return <span key={day} />;
          const cell = cellOf(routine, checks, { day, today, timeZone });
          const dayNumber = Number(day.slice(8));
          return (
            <button
              key={day}
              type="button"
              className={`routine-cell routine-cell-${cell.state}${day === today ? " routine-cell-today" : ""}`}
              aria-label={`${nameDay(day)}，${cell.label}`}
              onClick={() => tapCell(day, cell)}
            >
              <span className="routine-cell-date">
                {dayNumber === 1 || index === 0 ? `${Number(day.slice(5, 7))}/${dayNumber}` : dayNumber}
              </span>
              <span className="routine-cell-mark">{MARKS[cell.state]}</span>
            </button>
          );
        })}
      </div>
      {explanation && (
        <p role="status" className="ds-text-caption">
          {explanation}
        </p>
      )}
      {problem && (
        <p role="alert" className="routine-problem">
          {problem}
        </p>
      )}
    </section>
  );
}
