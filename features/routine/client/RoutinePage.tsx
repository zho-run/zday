import { useState } from "react";
import { Link, useParams } from "react-router";
import type { Day } from "#core/day.ts";
import { useTimeZone, useToday } from "#foundation/client/clock.ts";
import { useLocalDb, useRows } from "#foundation/client/rows.ts";
import {
  describeRhythm,
  dueOn,
  nextSlotAfter,
  type Routine,
  type RoutineCheck,
  routineCheckTable,
  routineTable,
  sortRoutines,
} from "../define.ts";
import { moveRoutine, resumeRoutine, reviseRoutine, stopRoutine } from "./edit-routine.ts";
import { HistoryGrid } from "./HistoryGrid.tsx";
import { nameDay, nameDayWithWeekday } from "./name-day.ts";
import { draftRhythm, type RoutineDraft, RoutineFields, readDraft } from "./RoutineFields.tsx";
import { useAttempt } from "./use-attempt.ts";

/** 一条例行的历史和设置。 */
export function RoutinePage() {
  const { id } = useParams();
  const routines = useRows(routineTable);
  const checks = useRows(routineCheckTable);
  const today = useToday();
  const timeZone = useTimeZone();
  if (!routines || !checks) return null;
  const ordered = sortRoutines(routines);
  const routine = ordered.find((other) => other.id === id);

  return (
    <div className="routine routine-page">
      <Link to="/routine" className="routine-link">
        ‹ 全部例行
      </Link>
      {routine ? (
        <>
          <h1 className="ds-text-h2">{routine.title}</h1>
          <p className="ds-text-caption">
            {describeRhythm(routine.rhythm)} · {describeNext(routine, checks, today)}
          </p>
          <HistoryGrid routine={routine} checks={checks} today={today} timeZone={timeZone} />
          <RoutineSettings key={routine.id} routine={routine} today={today} />
          <Placement routine={routine} position={ordered.indexOf(routine) + 1} total={ordered.length} />
          <Pause routine={routine} today={today} />
        </>
      ) : (
        <p className="ds-text-caption">没有找到这条例行。</p>
      )}
    </div>
  );
}

function describeNext(routine: Routine, checks: readonly RoutineCheck[], today: Day): string {
  if (routine.stoppedAt !== null) return "停用中";
  const due = dueOn(routine, checks, today);
  if (due) return due.daysLate === 0 ? "今天该做" : `${nameDay(due.slot)}那次还没做`;
  return `下次 ${nameDayWithWeekday(nextSlotAfter(routine, checks, today))}`;
}

function RoutineSettings({ routine, today }: { routine: Routine; today: Day }) {
  const db = useLocalDb();
  // 只记动过的项：别处改了没动的项，这里要跟着变
  const [changes, setChanges] = useState<Partial<RoutineDraft>>({});
  const [isSaved, setIsSaved] = useState(false);
  const { problem, attempt } = useAttempt();
  const draft = {
    title: routine.title,
    rhythm: draftRhythm(routine.rhythm, today),
    steps: routine.steps,
    ...changes,
  };
  const content = readDraft(draft);
  const isDirty = Object.keys(changes).length > 0;

  const save = async () => {
    if ("problem" in content) return;
    const edited = Object.fromEntries(Object.entries(content).filter(([key]) => key in changes));
    if (await attempt(() => reviseRoutine(db, routine, edited, today))) {
      setChanges({});
      setIsSaved(true);
    }
  };

  return (
    <form
      className="routine-section"
      aria-label="改一改"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <h2 className="ds-text-h2">改一改</h2>
      <RoutineFields
        draft={draft}
        onChange={(next) => {
          setChanges((before) => ({ ...before, ...next }));
          setIsSaved(false);
        }}
      />
      <p className="ds-text-caption">换了多久一次，从今天起按新的算，以前勾过的都留着。</p>
      {isDirty && "problem" in content && <p className="routine-problem">{content.problem}</p>}
      {problem && (
        <p role="alert" className="routine-problem">
          {problem}
        </p>
      )}
      <div className="routine-bar">
        <button type="submit" className="ds-btn ds-btn--primary" disabled={!isDirty || "problem" in content}>
          保存
        </button>
        {isDirty && (
          <button type="button" className="ds-btn ds-btn--ghost" onClick={() => setChanges({})}>
            不改了
          </button>
        )}
        {isSaved && (
          <span role="status" className="ds-text-caption">
            改好了
          </span>
        )}
      </div>
    </form>
  );
}

function Placement({ routine, position, total }: { routine: Routine; position: number; total: number }) {
  const db = useLocalDb();
  const { problem, attempt } = useAttempt();
  if (total < 2) return null;
  return (
    <section className="routine-section" aria-label="排序">
      <h2 className="ds-text-h2">排序</h2>
      <p className="ds-text-caption">
        现在排第 {position} 条，一共 {total} 条。
      </p>
      <div className="routine-bar">
        <button
          type="button"
          className="ds-btn"
          disabled={position === 1}
          onClick={() => void attempt(() => moveRoutine(db, routine.id, -1))}
        >
          往前挪
        </button>
        <button
          type="button"
          className="ds-btn"
          disabled={position === total}
          onClick={() => void attempt(() => moveRoutine(db, routine.id, 1))}
        >
          往后挪
        </button>
      </div>
      {problem && (
        <p role="alert" className="routine-problem">
          {problem}
        </p>
      )}
    </section>
  );
}

function Pause({ routine, today }: { routine: Routine; today: Day }) {
  const db = useLocalDb();
  const { problem, attempt } = useAttempt();
  const isStopped = routine.stoppedAt !== null;
  return (
    <section className="routine-section" aria-label="停用">
      <p className="ds-text-caption">
        {isStopped ? "停用中，不会出现在今天。恢复后从那天重新算。" : "暂时不做了可以停用，记录都留着。"}
      </p>
      <div className="routine-bar">
        <button
          type="button"
          className="ds-btn"
          onClick={() =>
            void attempt(() => (isStopped ? resumeRoutine(db, routine, today) : stopRoutine(db, routine)))
          }
        >
          {isStopped ? "恢复" : "停用"}
        </button>
      </div>
      {problem && (
        <p role="alert" className="routine-problem">
          {problem}
        </p>
      )}
    </section>
  );
}
