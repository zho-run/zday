import { useState } from "react";
import { type Day, dayBounds } from "#core/day.ts";
import { useTimeZone } from "#foundation/client/clock.ts";
import { useRows } from "#foundation/client/rows.ts";
import { clipTable } from "../define.ts";
import { ClipItem } from "./ClipItem.tsx";
import { RemovedClip, useRemovedClips } from "./removed-clips.tsx";
import "./clip.css";

/** 「今天」页上的一块：那天存了几条，点开看。一条没有就不出现。 */
export function ClipDayBlock({ day }: { day: Day }) {
  const timeZone = useTimeZone();
  const { start, end } = dayBounds(day, timeZone);
  const [isOpen, setIsOpen] = useState(false);
  // 取范围含两头，下一天零点整那条要去掉
  const clips = useRows(clipTable, { from: start, to: end })?.filter(({ createdAt }) => createdAt < end);
  const removal = useRemovedClips(clips);
  // 全删光了也要留着这一块，不然撤销跟着没了
  if (!clips || !removal.listed?.length) return null;

  return (
    <section className="clip-day">
      <button type="button" className="ds-btn" aria-expanded={isOpen} onClick={() => setIsOpen(!isOpen)}>
        随手存 {clips.length} 条
      </button>
      {isOpen && (
        <ul className="clip-list">
          {removal.listed.map((clip) => (
            <li key={clip.id} className="ds-card clip-item">
              {removal.isGone(clip.id) ? (
                <RemovedClip clip={clip} onRestored={removal.forgetRemoved} />
              ) : (
                <ClipItem clip={clip} onRemoved={removal.rememberRemoved} />
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
