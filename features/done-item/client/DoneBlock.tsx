import { useState } from "react";
import { useLocation } from "react-router";
import { clockOf, type Day, dayBounds } from "#core/day.ts";
import { useTimeZone } from "#foundation/client/clock.ts";
import { removeRow, saveRow, useLocalDb, useRows } from "#foundation/client/rows.ts";
import { type DoneItem, doneItemTable, oneLine } from "../define.ts";
import "./done-item.css";

export function DoneBlock({ day }: { day: Day }) {
  // 换一天就换一份状态：别的日子删掉的，不该在这一天问要不要撤销
  return <DoneList key={day} day={day} />;
}

function DoneList({ day }: { day: Day }) {
  const db = useLocalDb();
  const timeZone = useTimeZone();
  const { start, end } = dayBounds(day, timeZone);
  const items = useRows(doneItemTable, { from: start, to: end })
    ?.filter(({ doneAt }) => doneAt < end)
    .reverse();
  const [removed, setRemoved] = useState<readonly DoneItem[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const hitId = decodeURIComponent(useLocation().hash.slice(1));
  const gone = removed.filter(({ id }) => !items?.some((item) => item.id === id));
  // 最后一件删掉了也要留着这一块，不然撤销跟着没了
  if (!items || (items.length === 0 && gone.length === 0)) return null;
  // 删掉的留在原来那一行：跟列表同一个排法（早的在前）
  const listed = [...items, ...gone].sort(
    (a, b) => a.doneAt.localeCompare(b.doneAt) || a.id.localeCompare(b.id),
  );

  const remove = async (item: DoneItem) => {
    setProblem(null);
    try {
      await removeRow(db, doneItemTable, item.id);
      setRemoved((before) => [...before.filter(({ id }) => id !== item.id), item]);
    } catch (error) {
      console.error("没删除成：", error);
      setProblem("没删除成，再试一次");
    }
  };
  const restore = async (item: DoneItem) => {
    setProblem(null);
    try {
      await saveRow(db, doneItemTable, item);
      setRemoved((before) => before.filter(({ id }) => id !== item.id));
    } catch (error) {
      console.error("没撤销成：", error);
      setProblem("没撤销成，再试一次");
    }
  };

  return (
    // 从搜索点进来的那一件在里面，就先展开
    <details className="ds-card done-item-block" open={listed.some(({ id }) => id === hitId) || undefined}>
      <summary>做完的事 {items.length} 件</summary>
      <ul className="done-item-list">
        {listed.map((item) =>
          gone.includes(item) ? (
            <li key={item.id} className="done-item-row done-item-removed">
              <span role="status" className="done-item-title">
                已删除「{oneLine(item.title)}」
              </span>
              <button type="button" className="ds-btn done-item-button" onClick={() => void restore(item)}>
                撤销
              </button>
            </li>
          ) : (
            <li
              key={item.id}
              id={item.id}
              className="done-item-row"
              data-hit={item.id === hitId || undefined}
            >
              <span className="ds-text-caption ds-num">{clockOf(item.doneAt, timeZone)}</span>
              <span className="done-item-title">{oneLine(item.title)}</span>
              <button
                type="button"
                className="ds-btn ds-btn--ghost done-item-button"
                aria-label={`删除「${oneLine(item.title)}」`}
                onClick={() => void remove(item)}
              >
                删除
              </button>
            </li>
          ),
        )}
      </ul>
      {problem && (
        <p role="alert" className="done-item-problem">
          {problem}
        </p>
      )}
    </details>
  );
}
