import { useState } from "react";
import { saveRow, useLocalDb } from "#foundation/client/rows.ts";
import { type Clip, clipTable } from "../define.ts";

// 跟本机库给列表排的是同一个次序：新的在前。删掉的那一行才留得在原处
const newestFirst = (a: Clip, b: Clip) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id);

/** 刚删掉的还在原位置占一行，好撤销。listed 是列表该画的全部。 */
export function useRemovedClips(clips: readonly Clip[] | undefined) {
  const [removed, setRemoved] = useState<readonly Clip[]>([]);
  const gone = removed.filter(({ id }) => !clips?.some((clip) => clip.id === id));
  return {
    listed: clips && [...clips, ...gone].sort(newestFirst),
    isGone: (id: string) => gone.some((clip) => clip.id === id),
    rememberRemoved: (removedClip: Clip) =>
      setRemoved((before) => [...before.filter(({ id }) => id !== removedClip.id), removedClip]),
    forgetRemoved: (restoredId: string) =>
      setRemoved((before) => before.filter(({ id }) => id !== restoredId)),
  };
}

export function RemovedClip({ clip, onRestored }: { clip: Clip; onRestored: (id: string) => void }) {
  const db = useLocalDb();
  const [hasFailed, setHasFailed] = useState(false);
  const restore = async () => {
    setHasFailed(false);
    try {
      await saveRow(db, clipTable, clip);
      onRestored(clip.id);
    } catch (error) {
      console.error("没撤销成：", error);
      setHasFailed(true);
    }
  };
  return (
    <>
      <div className="clip-removed">
        <span role="status" className="clip-removed-text">
          已删除「{clip.text.slice(0, 40)}」
        </span>
        <button type="button" className="ds-btn ds-btn--sm" onClick={() => void restore()}>
          撤销
        </button>
      </div>
      {hasFailed && (
        <p role="alert" className="clip-problem">
          没撤销成，再试一次
        </p>
      )}
    </>
  );
}
