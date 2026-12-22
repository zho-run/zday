import { useState } from "react";
import { type Day, dayBounds } from "#core/day.ts";
import { useTimeZone } from "#foundation/client/clock.ts";
import { useRows } from "#foundation/client/rows.ts";
import { clipTable } from "../define.ts";
import { ClipItem } from "./ClipItem.tsx";
import "./clip.css";

/** 「今天」页上的一块：那天存了几条，点开看。一条没有就不出现。 */
export function ClipDayBlock({ day }: { day: Day }) {
  const timeZone = useTimeZone();
  const { start, end } = dayBounds(day, timeZone);
  const [isOpen, setIsOpen] = useState(false);
  // 取范围含两头，下一天零点整那条要去掉
  const clips = useRows(clipTable, { from: start, to: end })?.filter(({ createdAt }) => createdAt < end);
  if (!clips?.length) return null;

  return (
    <section className="clip-day">
      <button type="button" className="ds-btn" aria-expanded={isOpen} onClick={() => setIsOpen(!isOpen)}>
        随手存 {clips.length} 条
      </button>
      {isOpen && (
        <ul className="clip-list">
          {clips.map((clip) => (
            <li key={clip.id} className="ds-card clip-item">
              <ClipItem clip={clip} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
