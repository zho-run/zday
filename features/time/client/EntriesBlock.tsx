import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router";
import { clockOf, type Day, dayBounds } from "#core/day.ts";
import type { EditTime } from "#core/edit-time.ts";
import { hiddenPartsSetting } from "#core/settings.ts";
import { useNow, useTimeZone } from "#foundation/client/clock.ts";
import { useFirstSync } from "#foundation/client/first-sync.ts";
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

/** 开着哪个框。补空档的记下打开那一刻的起止。 */
interface Opened {
  key: string;
  gap?: Gap;
}
type Gap = { startAt: EditTime; endAt: EditTime };
interface Done {
  text: string;
  change: EntryChange;
}

/** 开着的补空档框按打开时的起止留在原处：同步改了前后记录，算出来的空档会变，框不能跟着重来。 */
function keepOpenedGap(lines: readonly Line[], gap: Gap): Line[] {
  const kept = lines.filter(
    (line) => !("gap" in line && line.gap.startAt < gap.endAt && line.gap.endAt > gap.startAt),
  );
  const at = kept.findIndex((line) => ("gap" in line ? line.gap : line.segment).startAt >= gap.startAt);
  kept.splice(at === -1 ? kept.length : at, 0, { gap });
  return kept;
}

export function EntriesBlock({ day }: { day: Day }) {
  const [opened, setOpened] = useState<Opened | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const [shownDay, setShownDay] = useState(day);
  // 框开着时先不换天：跨过半夜一换，打到一半的字就没了
  if (!opened && shownDay !== day) {
    setShownDay(day);
    setDone(null);
  }
  return (
    <DayEntries
      key={shownDay}
      day={shownDay}
      isHeld={shownDay !== day}
      opened={opened}
      onOpen={setOpened}
      done={done}
      onDone={setDone}
    />
  );
}

interface DayEntriesProps {
  day: Day;
  isHeld: boolean;
  opened: Opened | null;
  onOpen: (opened: Opened | null) => void;
  done: Done | null;
  onDone: (done: Done | null) => void;
}

function DayEntries({ day, isHeld, opened, onOpen, done, onDone }: DayEntriesProps) {
  const db = useLocalDb();
  const now = useNow();
  const timeZone = useTimeZone();
  const bounds = dayBounds(day, timeZone);
  const entries = useRows(timeEntryTable, nearbyRange(bounds));
  const categories = useRows(categoryTable);
  const isStatsHidden = statsPartId in useSetting(hiddenPartsSetting);
  const firstSync = useFirstSync();
  const hitId = decodeURIComponent(useLocation().hash.slice(1));
  const [problem, setProblem] = useState<string | null>(null);
  const openedKey = opened?.key;
  // 正开着的那条在别处被删了，框跟着没了：不收起来的话，过了半夜也换不了天
  const isOpenedGone =
    !!opened &&
    !opened.gap &&
    !!entries &&
    !segmentsWithin(entries, bounds).some(({ entry }) => entry.id === openedKey);
  useEffect(() => {
    if (isOpenedGone) onOpen(null);
  }, [isOpenedGone, onOpen]);
  if (!entries || !categories) return null;

  const segments = segmentsWithin(entries, bounds);
  const nowMinute = floorToMinute(now);
  const hasCategories = activeCategories(categories).length > 0;
  // 今天的空档只算到现在；还没有分类时点开也没法记
  const found = hasCategories
    ? withGaps(segments, bounds.start, earliestTime(nowMinute, bounds.end))
    : segments.map((segment) => ({ segment }));
  const lines = opened?.gap ? keepOpenedGap(found, opened.gap) : found;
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
      onOpen(null);
      const others = [...made.before.map((entry) => entry.id), ...made.addedIds].filter(
        (other) => other !== id,
      );
      onDone({ text: others.length > 0 ? `${text}，挨着的记录让了位` : text, change: made });
    });

  const editorFor = (entry: TimeEntry) => (
    <EntryEditor
      initial={entry}
      isNew={false}
      categories={categories}
      timeZone={timeZone}
      now={now}
      onClose={() => onOpen(null)}
      onSave={(fields) => void change(entry.id, "改好了", () => saveEntry(db, { ...fields, id: entry.id }))}
      onRemove={() => void change(entry.id, "已删除", () => removeEntry(db, entry.id))}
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
      {isHeld && (
        <p className="ds-text-caption">
          这里还是 {Number(day.slice(5, 7))}月{Number(day.slice(8))}日 的，收起下面的框就换过去。
        </p>
      )}
      {lines.length === 0 && (firstSync === "ready" || firstSync === "noToken") && (
        <p className="ds-text-caption">这天还没有记录。</p>
      )}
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
                  onClick={() => onOpen(openedKey === key ? null : { key, gap: line.gap })}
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
                    onClose={() => onOpen(null)}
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
            <li key={entry.id} id={entry.id} data-hit={entry.id === hitId || undefined}>
              <button
                type="button"
                className="time-row"
                aria-expanded={openedKey === entry.id}
                onClick={() => onOpen(openedKey === entry.id ? null : { key: entry.id })}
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
                onDone(null);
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
