import { useState } from "react";
import { useNavigate } from "react-router";
import { useToday } from "#foundation/client/clock.ts";
import { useLocalDb } from "#foundation/client/rows.ts";
import { readStoredDraft, writeStoredDraft } from "#foundation/client/stored-draft.ts";
import { addRoutine } from "./edit-routine.ts";
import { draftRhythm, type RoutineDraft, RoutineFields, readDraft } from "./RoutineFields.tsx";
import { useAttempt } from "./use-attempt.ts";

const DRAFT = "routine";

/** 上次填到一半的；样子对不上就当没有。 */
function readKeptDraft(): RoutineDraft | null {
  const kept = readStoredDraft(DRAFT) as Partial<RoutineDraft> | null;
  return typeof kept?.title === "string" && kept.rhythm && Array.isArray(kept.steps)
    ? (kept as RoutineDraft)
    : null;
}

export function NewRoutinePage() {
  const db = useLocalDb();
  const today = useToday();
  const navigate = useNavigate();
  const [draft, setDraft] = useState<RoutineDraft>(
    () => readKeptDraft() ?? { title: "", rhythm: draftRhythm({ kind: "days", every: 1 }, today), steps: [] },
  );
  const [isSaving, setIsSaving] = useState(false);
  const { problem, attempt } = useAttempt();
  const content = readDraft(draft);

  const save = async () => {
    if ("problem" in content) return;
    // 存的时候按钮要灰掉，连点两下会加出两条
    setIsSaving(true);
    const isSaved = await attempt(async () => {
      const { id } = await addRoutine(db, content, today);
      writeStoredDraft(DRAFT, null);
      navigate(`/routine/${id}`, { replace: true });
    });
    if (!isSaved) setIsSaving(false);
  };

  return (
    <form
      className="routine routine-page"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <h1 className="ds-text-h2">加一条例行</h1>
      <RoutineFields
        draft={draft}
        onChange={(changes) => {
          const next = { ...draft, ...changes };
          setDraft(next);
          writeStoredDraft(DRAFT, next);
        }}
      />
      {"problem" in content && draft.title !== "" && <p className="routine-problem">{content.problem}</p>}
      {problem && (
        <p role="alert" className="routine-problem">
          {problem}
        </p>
      )}
      <div className="routine-bar">
        <button type="submit" className="ds-btn ds-btn--primary" disabled={isSaving || "problem" in content}>
          加上
        </button>
        <button
          type="button"
          className="ds-btn ds-btn--ghost"
          onClick={() => {
            writeStoredDraft(DRAFT, null);
            navigate(-1);
          }}
        >
          取消
        </button>
      </div>
    </form>
  );
}
