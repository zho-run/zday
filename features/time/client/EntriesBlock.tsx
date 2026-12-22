import { useState } from "react";
import { Link } from "react-router";
import { clockOf, type Day, dayBounds } from "#core/day.ts";
import type { EditTime } from "#core/edit-time.ts";
import { hiddenPartsSetting } from "#core/settings.ts";
import { useNow, useTimeZone } from "#foundation/client/clock.ts";
import { newId } from "#foundation/client/new-id.ts";
import { useLocalDb, useRows } from "#foundation/client/rows.ts";
import { useSetting } from "#foundation/client/settings.ts";
import {
  activeCategories,
  categoryTable,
  earliestTime,
  endClockOf,
  floorToMinute,
  formatDuration,
  labelOf,
  minutesBetween,
  nearbyRange,
  type Segment,
  segmentsWithin,
  statsPartId,
  type TimeEntry,
  timeEntryTable,
} from "../define.ts";
import { ColorDot, colorOf } from "./CategoryChoice.tsx";
import { type EntryChange, removeEntry, saveEntry, UNDO_REFUSED, undoChange } from "./change-entries.ts";
import { EntryEditor } from "./EntryEditor.tsx";
import "./time.css";

type Line = { segment: Segment } | { gap: { startAt: EditTime; endAt: EditTime } };

/** 记录和记录之间的空档也要列出来，好点着补。 */
function withGaps(segments: readonly Segment[], start: EditTime, until: EditTime): Line[] {
  const lines: Line[] = [];
  let covered = start;
  const addGap = (end: EditTime) => {
    const endAt = end < until ? end : until;
    if (endAt > covered) lines.push({ gap: { startAt: covered, endAt } });
  };
  for (const segment of segments) {
    addGap(segment.startAt);
    lines.push({ segment });
    if (segment.endAt > covered) covered = segment.endAt;
  }
  addGap(until);
  return lines;
}

// 换了一天就是另一份：开着的编辑框和撤销提示不能带过去
export function EntriesBlock({ day }: { day: Day }) {
  return <DayEntries key={day} day={day} />;
}

function DayEntries({ day }: { day: Day }) {
  const db = useLocalDb();
  const now = useNow();
  const timeZone = useTimeZone();
  const bounds = dayBounds(day, timeZone);
  const entries = useRows(timeEntryTable, nearbyRange(bounds));
  const categories = useRows(categoryTable);
  const isStatsHidden = statsPartId in useSetting(hiddenPartsSetting);
  const [openedKey, setOpenedKey] = useState<string | null>(null);
  const [done, setDone] = useState<{ text: string; change: EntryChange } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  if (!entries || !categories) return null;

  const segments = segmentsWithin(entries, bounds);
  const nowMinute = floorToMinute(now);
  const hasCategories = activeCategories(categories).length > 0;
  // 今天的空档只算到现在；还没有分类时点开也没法记
  const lines = hasCategories
    ? withGaps(segments, bounds.start, earliestTime(nowMinute, bounds.end))
    : segments.map((segment) => ({ segment }));
  const total = segments.reduce((sum, { startAt, endAt }) => sum + minutesBetween(startAt, endAt), 0);
  const clock = (time: EditTime) => clockOf(time, timeZone);
  const endClock = (time: EditTime) => endClockOf(time, bounds.end, timeZone);

  const attempt = async (act: () => Promise<void>) => {
    setProblem(null);
    try {
      await act();
    } catch (error) {
      console.error("时间没存下：", error);
      setProblem("没存进去，再试一次");
    }
  };
  /** 改完收起编辑框，留一条能撤销的提示。 */
  const change = (id: string, text: string, act: () => Promise<EntryChange>) =>
    attempt(async () => {
      const made = await act();
      setOpenedKey(null);
      const others = [...made.before.map((entry) => entry.id), ...made.addedIds].filter(
        (other) => other !== id,
      );
      setDone({ text: others.length > 0 ? `${text}，挨着的记录让了位` : text, change: made });
    });

  const editorFor = (entry: TimeEntry) => (
    <EntryEditor
      initial={entry}
      isNew={false}
      categories={categories}
      timeZone={timeZone}
      now={now}
      onClose={() => setOpenedKey(null)}
      onSave={(fields) => void change(entry.id, "改好了", () => saveEntry(db, { ...fields, id: entry.id }))}
      onRemove={() => void change(entry.id, "删掉了", () => removeEntry(db, entry.id))}
    />
  );

  return (
    <section className="ds-card time-block" aria-label="时间">
      <div className="time-head">
        <h2 className="ds-text-h2">时间</h2>
        <span className="ds-text-caption">{total > 0 && `记了 ${formatDuration(total)}`}</span>
        {!isStatsHidden && (
          <Link className="time-head-link" to="/time/stats">
            统计 ›
          </Link>
        )}
      </div>
      {lines.length === 0 && <p className="ds-text-caption">这天还没有记录。</p>}
      <ul className="time-list">
        {lines.map((line) => {
          if ("gap" in line) {
            const { startAt, endAt } = line.gap;
            const key = `gap-${startAt}`;
            return (
              <li key={key}>
                <button
                  type="button"
                  className="time-row time-row-gap"
                  aria-expanded={openedKey === key}
                  onClick={() => setOpenedKey(openedKey === key ? null : key)}
                >
                  <span className="time-row-span ds-num">
                    {clock(startAt)}–{endClock(endAt)}
                  </span>
                  <span className="time-row-name">空着，点一下补</span>
                  <span className="time-row-length">{formatDuration(minutesBetween(startAt, endAt))}</span>
                </button>
                {openedKey === key && (
                  <EntryEditor
                    initial={{ startAt, endAt, categoryId: "", note: null }}
                    isNew
                    categories={categories}
                    timeZone={timeZone}
                    now={now}
                    onClose={() => setOpenedKey(null)}
                    onSave={(fields) => {
                      const id = newId();
                      void change(id, "补上了", () => saveEntry(db, { ...fields, id, via: "manual" }));
                    }}
                  />
                )}
              </li>
            );
          }
          const { entry, startAt, endAt } = line.segment;
          return (
            <li key={entry.id}>
              <button
                type="button"
                className="time-row"
                aria-expanded={openedKey === entry.id}
                onClick={() => setOpenedKey(openedKey === entry.id ? null : entry.id)}
              >
                <span className="time-row-span ds-num">
                  {clock(startAt)}–{endClock(endAt)}
                </span>
                <span className="time-row-name">
                  <ColorDot color={colorOf(categories, entry.categoryId)} />{" "}
                  {labelOf(categories, entry.categoryId)}
                  {entry.startAt < bounds.start && (
                    <span className="time-row-note">昨天 {clock(entry.startAt)} 开始的</span>
                  )}
                  {entry.endAt > bounds.end && (
                    <span className="time-row-note">到第二天 {clock(entry.endAt)}</span>
                  )}
                  {entry.note && <span className="time-row-note">{entry.note}</span>}
                </span>
                <span className="time-row-length">{formatDuration(minutesBetween(startAt, endAt))}</span>
              </button>
              {openedKey === entry.id && editorFor(entry)}
            </li>
          );
        })}
      </ul>
      {problem && (
        <p className="time-problem" role="alert">
          {problem}
        </p>
      )}
      {done && (
        <div className="time-done">
          <p className="time-line" role="status">
            {done.text}
          </p>
          <button
            type="button"
            className="ds-btn"
            onClick={() =>
              void attempt(async () => {
                if (!(await undoChange(db, done.change))) setProblem(UNDO_REFUSED);
                setDone(null);
              })
            }
          >
            撤销
          </button>
        </div>
      )}
    </section>
  );
}
