import { type FormEvent, useState } from "react";
import { addDays, clockOf, dayOf, momentAt } from "#core/day.ts";
import type { EditTime } from "#core/edit-time.ts";
import { type Category, floorToMinute, type TimeEntry } from "../define.ts";
import { CategorySelect } from "./CategoryChoice.tsx";

/** 只选钟点：取开始之后第一个这个钟点，这样跨夜的段也切得了。 */
function momentInside(entry: TimeEntry, clock: string, timeZone: string): EditTime | null {
  if (!clock) return null;
  const day = dayOf(entry.startAt, timeZone);
  const sameDay = momentAt(day, clock, timeZone);
  const at = sameDay > entry.startAt ? sameDay : momentAt(addDays(day, 1), clock, timeZone);
  return at < entry.endAt ? at : null;
}

export function SplitForm({
  entry,
  categories,
  timeZone,
  onSplit,
  onCancel,
}: {
  entry: TimeEntry;
  categories: readonly Category[];
  timeZone: string;
  onSplit: (at: EditTime, categoryIds: readonly [string, string]) => void;
  onCancel: () => void;
}) {
  const middle = floorToMinute(new Date((Date.parse(entry.startAt) + Date.parse(entry.endAt)) / 2));
  const [clock, setClock] = useState(() => clockOf(middle, timeZone));
  const [first, setFirst] = useState(entry.categoryId);
  const [second, setSecond] = useState(entry.categoryId);
  const at = momentInside(entry, clock, timeZone);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (at) onSplit(at, [first, second]);
  };
  return (
    <form className="time-form" onSubmit={submit} aria-label="切开">
      <label className="time-field">
        从几点切开
        <input
          className="ds-input"
          type="time"
          value={clock}
          onChange={(event) => setClock(event.target.value)}
        />
      </label>
      {!at && (
        <p className="time-problem" role="alert">
          要在 {clockOf(entry.startAt, timeZone)} 和 {clockOf(entry.endAt, timeZone)} 之间
        </p>
      )}
      <div className="time-pair">
        <CategorySelect label="前一段" value={first} categories={categories} onChange={setFirst} />
        <CategorySelect label="后一段" value={second} categories={categories} onChange={setSecond} />
      </div>
      <div className="time-actions">
        <button type="submit" className="ds-btn ds-btn--primary" disabled={!at}>
          就这么切
        </button>
        <button type="button" className="ds-btn ds-btn--ghost" onClick={onCancel}>
          算了
        </button>
      </div>
    </form>
  );
}
