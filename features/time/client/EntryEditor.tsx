import { type FormEvent, useState } from "react";
import { addDays, clockOf, dayOf, daysBetween, momentAt } from "#core/day.ts";
import type { Period } from "#core/feature-define.ts";
import { type Category, formatDuration, minutesBetween, type TimeEntry } from "../define.ts";
import { CategorySelect } from "./CategoryChoice.tsx";

/** 结束钟点比开始早，就是跨到了第二天。 */
function periodFromClocks(day: string, from: string, to: string, timeZone: string): Period | null {
  if (!day || !from || !to || from === to) return null;
  return {
    start: momentAt(day, from, timeZone),
    end: momentAt(to > from ? day : addDays(day, 1), to, timeZone),
  };
}

/** 跨到后面某天、又超过这么久的，多半是开始结束填反了或点错了上下午。 */
const DOUBT_MINUTES = 12 * 60;

function describeLength({ start, end }: Period, timeZone: string): { text: string; isDoubtful: boolean } {
  const minutes = minutesBetween(start, end);
  const length = `共 ${formatDuration(minutes)}`;
  const endDay = dayOf(end, timeZone);
  const later = daysBetween(dayOf(start, timeZone), endDay);
  if (later === 0 || minutes <= DOUBT_MINUTES) return { text: length, isDoubtful: false };
  const name = later === 1 ? "第二天" : `${Number(endDay.slice(5, 7))}月${Number(endDay.slice(8))}日`;
  return { text: `到${name} ${clockOf(end, timeZone)}，${length}，对吗`, isDoubtful: true };
}

/** 改一条，或补一段空档。只交出动过的字段：没动的跟着库里走，别处的修改不会被盖回去。 */
export function EntryEditor({
  initial,
  isNew,
  categories,
  timeZone,
  now,
  onSave,
  onRemove,
  onClose,
}: {
  initial: Pick<TimeEntry, "startAt" | "endAt" | "categoryId" | "note">;
  isNew: boolean;
  categories: readonly Category[];
  timeZone: string;
  now: Date;
  onSave: (fields: Partial<TimeEntry>) => void;
  onRemove?: () => void;
  onClose: () => void;
}) {
  // 打开时的样子记住：后台同步换了这一行，也不能让没动过的格子算成改过
  const [opened] = useState(() => ({
    ...initial,
    day: dayOf(initial.startAt, timeZone),
    from: clockOf(initial.startAt, timeZone),
    to: clockOf(initial.endAt, timeZone),
    note: initial.note ?? "",
  }));
  const [day, setDay] = useState(opened.day);
  const [from, setFrom] = useState(opened.from);
  const [to, setTo] = useState(opened.to);
  const [categoryId, setCategoryId] = useState(opened.categoryId);
  const [note, setNote] = useState(opened.note);

  // 钟点没动就用原来的时刻：补整整一天的空档、超过一天的旧记录，单靠钟点表达不出来
  const isTimeUntouched = day === opened.day && from === opened.from && to === opened.to;
  const period = isTimeUntouched
    ? { start: opened.startAt, end: opened.endAt }
    : periodFromClocks(day, from, to, timeZone);
  const problem = !period
    ? "开始和结束要填上，而且不能一样"
    : !isTimeUntouched && period.end > now.toISOString()
      ? "结束时间还没到，不能记到以后"
      : null;
  const length = period && !problem ? describeLength(period, timeZone) : null;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (problem || !period || !categoryId) return;
    const fields: Partial<TimeEntry> = {
      ...((isNew || !isTimeUntouched) && { startAt: period.start, endAt: period.end }),
      ...((isNew || categoryId !== opened.categoryId) && { categoryId }),
      ...((isNew || note !== opened.note) && { note: note.trim() === "" ? null : note.trim() }),
    };
    if (Object.keys(fields).length === 0) onClose();
    else onSave(fields);
  };

  return (
    <form className="time-form" onSubmit={submit} aria-label={isNew ? "补一段" : "改这一段"}>
      <CategorySelect label="分类" value={categoryId} categories={categories} onChange={setCategoryId} />
      <label className="time-field">
        哪天开始
        <input
          className="ds-input"
          type="date"
          value={day}
          onChange={(event) => setDay(event.target.value)}
        />
      </label>
      <div className="time-pair">
        <label className="time-field">
          开始
          <input
            className="ds-input"
            type="time"
            value={from}
            onChange={(event) => setFrom(event.target.value)}
          />
        </label>
        <label className="time-field">
          {to && from && to <= from ? "结束（第二天）" : "结束"}
          <input
            className="ds-input"
            type="time"
            value={to}
            onChange={(event) => setTo(event.target.value)}
          />
        </label>
      </div>
      <label className="time-field">
        备注
        <input
          className="ds-input"
          type="text"
          placeholder="可以不写"
          maxLength={2000}
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
      </label>
      {length && <p className={length.isDoubtful ? "time-line time-warn" : "time-line"}>{length.text}</p>}
      {problem && (
        <p className="time-problem" role="alert">
          {problem}
        </p>
      )}
      <div className="time-actions">
        <button type="submit" className="ds-btn ds-btn--primary" disabled={!!problem || !categoryId}>
          保存
        </button>
        <button type="button" className="ds-btn ds-btn--ghost" onClick={onClose}>
          取消
        </button>
        {onRemove && (
          <button type="button" className="ds-btn ds-btn--danger time-remove" onClick={onRemove}>
            删除
          </button>
        )}
      </div>
    </form>
  );
}
