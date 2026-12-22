import type { Day } from "#core/day.ts";
import { newId } from "#foundation/client/new-id.ts";
import { MAX_STEPS, MAX_TITLE_LENGTH, type Rhythm, rhythmSchema, type Step, weekdayName } from "../define.ts";
import type { RoutineContent } from "./edit-routine.ts";

/** 正在填的节奏。数字框里是字，这样删空了重打时不会跳成 0。 */
export interface RhythmDraft {
  kind: Rhythm["kind"];
  every: string;
  weekdays: number[];
  monthDay: string;
  days: string;
}

export interface RoutineDraft {
  title: string;
  rhythm: RhythmDraft;
  steps: Step[];
}

export function draftRhythm(rhythm: Rhythm, today: Day): RhythmDraft {
  return {
    kind: rhythm.kind,
    every: String("every" in rhythm ? rhythm.every : 1),
    weekdays: rhythm.kind === "weeks" ? rhythm.weekdays : [],
    monthDay: String(rhythm.kind === "months" ? rhythm.monthDay : Number(today.slice(8))),
    days: String(rhythm.kind === "afterDone" ? rhythm.days : 7),
  };
}

function readRhythm({ kind, every, weekdays, monthDay, days }: RhythmDraft): Rhythm | null {
  const filled = {
    days: { kind, every: Number(every) },
    weeks: { kind, every: Number(every), weekdays },
    months: { kind, every: Number(every), monthDay: Number(monthDay) },
    afterDone: { kind, days: Number(days) },
  }[kind];
  return (rhythmSchema.safeParse(filled).data as Rhythm | undefined) ?? null;
}

/** 填得对就给出内容，不对就说哪里不对。步骤里空着的行不要。 */
export function readDraft({ title, rhythm, steps }: RoutineDraft): RoutineContent | { problem: string } {
  if (title.trim() === "") return { problem: "先起个名字" };
  const read = readRhythm(rhythm);
  if (!read) {
    if (rhythm.kind === "weeks" && rhythm.weekdays.length === 0) return { problem: "周几至少选一个" };
    return {
      problem: rhythm.kind === "months" ? "几号填 1 到 31，隔几个月填 1 以上" : "天数、周数填 1 以上的整数",
    };
  }
  return {
    title: title.trim(),
    rhythm: read,
    steps: steps.map((step) => ({ ...step, title: step.title.trim() })).filter((step) => step.title !== ""),
  };
}

const KINDS: readonly { kind: Rhythm["kind"]; name: string }[] = [
  { kind: "days", name: "每几天" },
  { kind: "weeks", name: "每周几" },
  { kind: "months", name: "每月几号" },
  { kind: "afterDone", name: "做完再隔几天" },
];

export function RoutineFields({
  draft,
  onChange,
}: {
  draft: RoutineDraft;
  onChange: (changes: Partial<RoutineDraft>) => void;
}) {
  const { title, rhythm, steps } = draft;
  const changeRhythm = (changes: Partial<RhythmDraft>) => onChange({ rhythm: { ...rhythm, ...changes } });
  const numberField = (field: "every" | "monthDay" | "days", label: string) => (
    <input
      type="number"
      inputMode="numeric"
      min={1}
      className="ds-input routine-number"
      aria-label={label}
      value={rhythm[field]}
      onChange={(event) => changeRhythm({ [field]: event.target.value })}
    />
  );
  const moveStep = (index: number, by: -1 | 1) => {
    const next = [...steps];
    next.splice(index + by, 0, ...next.splice(index, 1));
    onChange({ steps: next });
  };

  return (
    <>
      <label className="routine-field">
        名字
        <input
          className="ds-input"
          value={title}
          maxLength={MAX_TITLE_LENGTH}
          onChange={(event) => onChange({ title: event.target.value })}
        />
      </label>
      <label className="routine-field">
        多久一次
        <select
          className="ds-input"
          value={rhythm.kind}
          onChange={(event) => changeRhythm({ kind: event.target.value as Rhythm["kind"] })}
        >
          {KINDS.map(({ kind, name }) => (
            <option key={kind} value={kind}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <div className="routine-bar">
        {rhythm.kind === "days" && <>每 {numberField("every", "隔几天")} 天</>}
        {rhythm.kind === "weeks" && <>每 {numberField("every", "隔几周")} 周</>}
        {rhythm.kind === "months" && (
          <>
            每 {numberField("every", "隔几个月")} 个月的 {numberField("monthDay", "几号")} 号
          </>
        )}
        {rhythm.kind === "afterDone" && <>做完后隔 {numberField("days", "隔几天")} 天再出现</>}
      </div>
      {rhythm.kind === "weeks" && (
        <fieldset className="routine-weekdays">
          <legend className="ds-text-caption">周几</legend>
          {[1, 2, 3, 4, 5, 6, 7].map((weekday) => {
            const isOn = rhythm.weekdays.includes(weekday);
            return (
              <button
                key={weekday}
                type="button"
                className={isOn ? "ds-btn routine-weekday-on" : "ds-btn"}
                aria-label={weekdayName(weekday)}
                aria-pressed={isOn}
                onClick={() =>
                  changeRhythm({
                    weekdays: isOn
                      ? rhythm.weekdays.filter((other) => other !== weekday)
                      : [...rhythm.weekdays, weekday],
                  })
                }
              >
                {weekdayName(weekday).slice(1)}
              </button>
            );
          })}
        </fieldset>
      )}
      {rhythm.kind === "months" && <p className="ds-text-caption">那个月没有这一号，就算在月底。</p>}
      <fieldset className="routine-steps">
        <legend className="ds-text-caption">步骤（可以不填）</legend>
        {steps.map((step, index) => (
          <div key={step.id} className="routine-step-edit">
            <input
              className="ds-input"
              aria-label={`第 ${index + 1} 步`}
              value={step.title}
              maxLength={MAX_TITLE_LENGTH}
              onChange={(event) =>
                onChange({
                  steps: steps.map((other) =>
                    other.id === step.id ? { ...other, title: event.target.value } : other,
                  ),
                })
              }
            />
            <button
              type="button"
              className="ds-btn"
              aria-label={`第 ${index + 1} 步上移`}
              disabled={index === 0}
              onClick={() => moveStep(index, -1)}
            >
              ↑
            </button>
            <button
              type="button"
              className="ds-btn"
              aria-label={`第 ${index + 1} 步下移`}
              disabled={index === steps.length - 1}
              onClick={() => moveStep(index, 1)}
            >
              ↓
            </button>
            <button
              type="button"
              className="ds-btn"
              aria-label={`删除第 ${index + 1} 步`}
              onClick={() => onChange({ steps: steps.filter((other) => other.id !== step.id) })}
            >
              ×
            </button>
          </div>
        ))}
        {steps.length < MAX_STEPS && (
          <button
            type="button"
            className="ds-btn ds-btn--ghost"
            onClick={() => onChange({ steps: [...steps, { id: newId(), title: "" }] })}
          >
            加一步
          </button>
        )}
      </fieldset>
    </>
  );
}
