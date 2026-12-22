import { useState } from "react";
import { Link } from "react-router";
import { addDays, type Day, dayOf } from "#core/day.ts";
import { useTimeZone, useToday } from "#foundation/client/clock.ts";
import { useFirstSync } from "#foundation/client/first-sync.ts";
import { useRows } from "#foundation/client/rows.ts";
import {
  type DayEntry,
  describeRhythm,
  dueOn,
  entriesOfDay,
  isEveryDay,
  missedYesterday,
  type Routine,
  type RoutineCheck,
  routineCheckTable,
  routineTable,
  sortRoutines,
  stepProgress,
} from "../define.ts";
import { RoutineItem } from "./RoutineItem.tsx";

interface Rows {
  routines: readonly Routine[];
  checks: readonly RoutineCheck[];
}

/** 「今天」页上的例行这一块；翻到过去时只列那天的情况。 */
export function RoutineBlock({ day }: { day: Day }) {
  const routines = useRows(routineTable);
  const checks = useRows(routineCheckTable);
  const today = useToday();
  const timeZone = useTimeZone();
  const firstSync = useFirstSync();
  if (!routines || !checks) return null;
  // 记录还没取回来时，空着不代表真没有：别引导去加
  if (routines.length === 0 && firstSync !== "ready" && firstSync !== "noToken") return null;
  return day === today ? (
    <TodayRoutines routines={routines} checks={checks} today={today} timeZone={timeZone} />
  ) : (
    <PastRoutines entries={entriesOfDay(routines, checks, { day, today, timeZone })} />
  );
}

function TodayRoutines({ routines, checks, today, timeZone }: Rows & { today: Day; timeZone: string }) {
  const due = sortRoutines(routines).flatMap((routine) => {
    const found = dueOn(routine, checks, today);
    return found ? { routine, ...found } : [];
  });
  const over = entriesOfDay(routines, checks, { day: today, today, timeZone }).filter(
    ({ state }) => state === "done" || state === "skipped",
  );

  return (
    <section className="ds-card routine routine-block" aria-label="例行">
      <header className="routine-head">
        <h2 className="ds-text-h2">例行</h2>
        {routines.length > 0 && (
          <>
            <Link to="/routine" className="routine-link">
              全部
            </Link>
            <Link to="/routine/new" className="ds-btn">
              加一条
            </Link>
          </>
        )}
      </header>
      {routines.length === 0 && (
        <>
          <p className="ds-text-caption">
            隔几天、每周、每月要重复做的事放在这里。到日子会列出来，漏了也不会越堆越多。
          </p>
          <Link to="/routine/new" className="ds-btn ds-btn--primary">
            加一条
          </Link>
        </>
      )}
      {routines.length > 0 && due.length === 0 && (
        <p className="ds-text-caption">{over.length > 0 ? "今天的都弄完了。" : "今天没有要做的。"}</p>
      )}
      <ul className="routine-list" aria-label="要做的">
        {due.map(({ routine, slot, daysLate }) => (
          <RoutineItem
            key={`${routine.id}/${slot}`}
            routine={routine}
            checks={checks}
            occasion={{ slot, doneOn: today }}
            notes={[describeRhythm(routine.rhythm), ...(daysLate > 0 ? [`晚了 ${daysLate} 天`] : [])]}
            canSkip
          />
        ))}
      </ul>
      {over.length > 0 && (
        <ul className="routine-list" aria-label="今天弄完的">
          {over.map(({ routine, slot }) => (
            <RoutineItem
              key={`${routine.id}/${slot}`}
              routine={routine}
              checks={checks}
              occasion={{ slot, doneOn: today }}
              notes={[]}
            />
          ))}
        </ul>
      )}
      <Yesterday routines={routines} checks={checks} today={today} timeZone={timeZone} />
    </section>
  );
}

function Yesterday({ routines, checks, today, timeZone }: Rows & { today: Day; timeZone: string }) {
  const [isOpen, setIsOpen] = useState(false);
  const yesterday = addDays(today, -1);
  const missed = new Set(routines.filter((routine) => missedYesterday(routine, checks, today)));
  // 刚补上的还留着，点错了能取消
  const listed = sortRoutines(routines).filter(
    (routine) =>
      missed.has(routine) ||
      (isEveryDay(routine) &&
        checks.some(
          (check) =>
            check.routineId === routine.id &&
            check.slot === yesterday &&
            dayOf(check.checkedAt, timeZone) === today,
        )),
  );
  if (missed.size === 0 && !(isOpen && listed.length > 0)) return null;
  return (
    <>
      <button
        type="button"
        className="ds-btn ds-btn--ghost"
        aria-expanded={isOpen}
        onClick={() => setIsOpen(!isOpen)}
      >
        {missed.size > 0
          ? `昨天还有 ${missed.size} 项没勾 · ${isOpen ? "收起" : "补"}`
          : "昨天的补完了 · 收起"}
      </button>
      {isOpen && (
        <ul className="routine-list" aria-label="补昨天的">
          {listed.map((routine) => (
            <RoutineItem
              key={routine.id}
              routine={routine}
              checks={checks}
              occasion={{ slot: yesterday, doneOn: yesterday }}
              notes={["昨天的"]}
            />
          ))}
        </ul>
      )}
    </>
  );
}

const PAST_MARKS: Record<DayEntry["state"], string> = { done: "✓", skipped: "跳", partial: "✕", missed: "✕" };

function describePast({ state, steps }: DayEntry): string {
  const progress = stepProgress(steps);
  if (state === "skipped") return "跳过";
  if (state === "done") {
    if (!progress) return "做了";
    return steps.every(({ done }) => done) ? progress : `${progress}，已完成`;
  }
  return progress && state === "partial" ? `没做完，${progress}` : "没做";
}

function PastRoutines({ entries }: { entries: readonly DayEntry[] }) {
  if (entries.length === 0) return null;
  return (
    <section className="ds-card routine routine-block" aria-label="例行">
      <h2 className="ds-text-h2">例行</h2>
      <ul className="routine-list">
        {entries.map((entry) => (
          <li key={entry.routine.id} className="routine-item">
            <Link to={`/routine/${entry.routine.id}`} className="routine-past">
              <span className="routine-tick" aria-hidden="true">
                {PAST_MARKS[entry.state]}
              </span>
              <span className="routine-title">{entry.routine.title}</span>
              <span className="ds-text-caption">{describePast(entry)}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
