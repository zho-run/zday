import { useState } from "react";
import { Link } from "react-router";
import { useLocalDb } from "#foundation/client/rows.ts";
import { type Routine, type RoutineCheck, resultOf } from "../define.ts";
import { checkRoutine, checkStep, type Occasion, uncheckRoutine, uncheckStep } from "./check-routine.ts";
import { useAttempt } from "./use-attempt.ts";

interface RoutineItemProps {
  routine: Routine;
  checks: readonly RoutineCheck[];
  occasion: Occasion;
  /** 名字下面那行字。 */
  notes: readonly string[];
  /** 可以「这次跳过」。补昨天时不给：跳过是记在点的那天的。 */
  canSkip?: boolean;
}

/** 今天页上的一条：勾整条；点名字展开步骤和别的操作。 */
export function RoutineItem({ routine, checks, occasion, notes, canSkip }: RoutineItemProps) {
  const db = useLocalDb();
  const [isOpen, setIsOpen] = useState(false);
  const { problem, attempt } = useAttempt();
  const result = resultOf(routine, checks, occasion.slot);
  const isSkipped = result?.state === "skipped";
  const ticked = new Set(
    checks
      .filter((check) => check.routineId === routine.id && check.slot === occasion.slot)
      .map((check) => check.stepId),
  );
  const doneCount = routine.steps.filter(({ id }) => ticked.has(id)).length;
  const progress = routine.steps.length > 0 ? `${doneCount}/${routine.steps.length} 步` : null;
  const isPartlyFinished = result?.state === "done" && doneCount < routine.steps.length;
  const description = [
    progress && (isPartlyFinished ? `${progress}，已完成` : progress),
    isSkipped ? "跳过了" : null,
    ...notes,
  ].filter(Boolean);

  return (
    <li className={result ? "routine-item routine-over" : "routine-item"}>
      <div className="routine-row">
        {isSkipped ? (
          <span className="routine-tick" aria-hidden="true">
            跳
          </span>
        ) : (
          <label className="routine-tick">
            <input
              type="checkbox"
              aria-label={routine.title}
              checked={result !== null}
              onChange={() =>
                void attempt(() =>
                  result ? uncheckRoutine(db, routine, occasion.slot) : checkRoutine(db, routine, occasion),
                )
              }
            />
          </label>
        )}
        <button
          type="button"
          className="routine-open"
          aria-expanded={isOpen}
          onClick={() => setIsOpen(!isOpen)}
        >
          <span className="routine-title">{routine.title}</span>
          {description.length > 0 && <span className="ds-text-caption">{description.join(" · ")}</span>}
        </button>
        {isSkipped ? (
          <button
            type="button"
            className="ds-btn ds-btn--ghost"
            onClick={() => void attempt(() => uncheckRoutine(db, routine, occasion.slot))}
          >
            取消跳过
          </button>
        ) : (
          <span className="routine-caret" aria-hidden="true">
            {isOpen ? "▴" : "▾"}
          </span>
        )}
      </div>
      {isOpen && (
        <div className="routine-more">
          {!isSkipped &&
            routine.steps.map((step) => (
              <label key={step.id} className="routine-step">
                <input
                  type="checkbox"
                  checked={ticked.has(step.id)}
                  onChange={() =>
                    void attempt(() =>
                      ticked.has(step.id)
                        ? uncheckStep(db, routine, step.id, occasion.slot)
                        : checkStep(db, routine, step.id, occasion),
                    )
                  }
                />
                <span>{step.title}</span>
              </label>
            ))}
          <div className="routine-bar">
            {canSkip && !result && (
              <button
                type="button"
                className="ds-btn"
                onClick={() => void attempt(() => checkRoutine(db, routine, occasion, "skipped"))}
              >
                这次跳过
              </button>
            )}
            <Link to={`/routine/${routine.id}`} className="routine-link">
              历史和设置
            </Link>
          </div>
        </div>
      )}
      {problem && (
        <p role="alert" className="routine-problem">
          {problem}
        </p>
      )}
    </li>
  );
}
