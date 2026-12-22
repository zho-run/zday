import { useState } from "react";
import { Link } from "react-router";
import { useNow, useTimeZone } from "#foundation/client/clock.ts";
import { useRows } from "#foundation/client/rows.ts";
import {
  categoryTable,
  formatDuration,
  labelOf,
  minutesBetween,
  minutesByCategory,
  nearbyRange,
  statsPeriods,
  sumMinutes,
  timeEntryTable,
} from "../define.ts";
import { ColorDot, colorOf } from "./CategoryChoice.tsx";
import "./time.css";

const SPANS = [7, 30, 90] as const;

const compare = (now: number, before: number): string =>
  now === before
    ? "和上一期一样"
    : `比上一期${now > before ? "多" : "少"} ${formatDuration(Math.abs(now - before))}`;

export function StatsPage() {
  const [days, setDays] = useState<(typeof SPANS)[number]>(7);
  const now = useNow();
  const timeZone = useTimeZone();
  const { current, previous } = statsPeriods(now, days, timeZone);
  const entries = useRows(timeEntryTable, nearbyRange({ start: previous.start, end: current.end }));
  const categories = useRows(categoryTable);

  const totals = minutesByCategory(entries ?? [], current);
  const before = minutesByCategory(entries ?? [], previous);
  const total = sumMinutes(totals);
  const elapsed = minutesBetween(current.start, current.end);
  const ids = [...new Set([...totals.keys(), ...before.keys()])].sort(
    (a, b) => (totals.get(b) ?? 0) - (totals.get(a) ?? 0) || (before.get(b) ?? 0) - (before.get(a) ?? 0),
  );
  const longest = Math.max(1, ...totals.values());

  return (
    <div className="time-stats">
      <Link className="time-head-link time-back" to="/">
        ‹ 回到今天
      </Link>
      <h1 className="ds-text-h1">时间统计</h1>
      <div className="time-actions">
        {SPANS.map((span) => (
          <button
            key={span}
            type="button"
            className={`ds-btn ${span === days ? "time-span-on" : "ds-btn--ghost"}`}
            aria-pressed={span === days}
            onClick={() => setDays(span)}
          >
            {span} 天
          </button>
        ))}
      </div>
      {entries && categories && (
        <>
          <p className="time-line">
            这段时间记了 {formatDuration(total)}，占这段时间的{" "}
            {elapsed > 0 ? Math.round((total / elapsed) * 100) : 0}%。
            <br />
            <span className="ds-text-caption">
              上一期同样长的时间里记了 {formatDuration(sumMinutes(before))}。
            </span>
          </p>
          {ids.length === 0 && <p className="ds-text-caption">这段时间还没有记录。</p>}
          <ul className="time-stats-list">
            {ids.map((id) => {
              const minutes = totals.get(id) ?? 0;
              return (
                <li key={id} className="time-stats-item">
                  <div className="time-stats-line">
                    <ColorDot color={colorOf(categories, id)} />
                    <span className="time-row-name">{labelOf(categories, id)}</span>
                    <span className="ds-num">{formatDuration(minutes)}</span>
                    <span className="time-stats-share ds-num">
                      {total > 0 ? Math.round((minutes / total) * 100) : 0}%
                    </span>
                  </div>
                  <svg className="time-bar" viewBox="0 0 100 4" preserveAspectRatio="none" aria-hidden="true">
                    <rect
                      width={(minutes / longest) * 100}
                      height="4"
                      fill={colorOf(categories, id) ?? "currentColor"}
                    />
                  </svg>
                  <span className="ds-text-caption">{compare(minutes, before.get(id) ?? 0)}</span>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}
