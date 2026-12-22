import { Link } from "react-router";
import { useRows } from "#foundation/client/rows.ts";
import { describeRhythm, routineTable, sortRoutines } from "../define.ts";

export function RoutineListPage() {
  const routines = useRows(routineTable);
  if (!routines) return null;
  return (
    <div className="routine routine-page">
      <header className="routine-head">
        <h1 className="ds-text-h2">全部例行</h1>
        <Link to="/routine/new" className="ds-btn">
          加一条
        </Link>
      </header>
      {routines.length === 0 && (
        <p className="ds-text-caption">还没有例行。隔几天、每周、每月要重复做的事放在这里。</p>
      )}
      <ul className="routine-list">
        {sortRoutines(routines).map((routine) => (
          <li key={routine.id} className="routine-item">
            <Link to={`/routine/${routine.id}`} className="routine-past">
              <span className="routine-title">{routine.title}</span>
              <span className="ds-text-caption">
                {describeRhythm(routine.rhythm)}
                {routine.stoppedAt !== null && " · 停用中"}
              </span>
              <span className="routine-caret" aria-hidden="true">
                ›
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
