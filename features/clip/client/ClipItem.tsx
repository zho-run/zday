import { useRef, useState } from "react";
import { useTimeZone } from "#foundation/client/clock.ts";
import { copyText } from "#foundation/client/copy-text.ts";
import { formatMoment } from "#foundation/client/format-time.ts";
import { recordUse } from "#foundation/client/record-use.ts";
import { removeRow, useLocalDb } from "#foundation/client/rows.ts";
import { type Clip, clipTable, linkOf, titleOf } from "../define.ts";

/** 比这长就先折起来。 */
const FOLD_LENGTH = 400;
const COPIED_SHOWN_MS = 1500;

interface ClipItemProps {
  clip: Clip;
  onRemoved: (clip: Clip) => void;
  /** 不给就没有「编辑」：今天页上只看和取用。 */
  onEdit?: () => void;
  /** 从搜索点进来的那一条：长文要展开，不然搜到的字可能藏在后面。 */
  isHit?: boolean;
}

export function ClipItem({ clip, onRemoved, onEdit, isHit = false }: ClipItemProps) {
  const db = useLocalDb();
  const timeZone = useTimeZone();
  const [isUnfolded, setIsUnfolded] = useState(isHit);
  const [hasRemoveFailed, setHasRemoveFailed] = useState(false);
  const [copyResult, setCopyResult] = useState<string | null>(null);
  const copyResultTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const link = linkOf(clip.text);
  const title = titleOf(clip);
  const isFolded = clip.text.length > FOLD_LENGTH && !isUnfolded;

  const copy = async () => {
    const isCopied = await copyText(link ?? clip.text);
    if (isCopied) void recordUse(db, "clip", "copy");
    setCopyResult(isCopied ? "已复制" : "复制不了");
    clearTimeout(copyResultTimer.current);
    copyResultTimer.current = setTimeout(() => setCopyResult(null), COPIED_SHOWN_MS);
  };
  const remove = async () => {
    setHasRemoveFailed(false);
    try {
      await removeRow(db, clipTable, clip.id);
      onRemoved(clip);
    } catch (error) {
      console.error("没删除成：", error);
      setHasRemoveFailed(true);
    }
  };

  return (
    <>
      {link ? (
        <a className="clip-item-link" href={link} target="_blank" rel="noreferrer">
          {title ?? link}
          {title && <span className="clip-item-address">{link}</span>}
        </a>
      ) : (
        <p className="clip-item-text">{isFolded ? `${clip.text.slice(0, FOLD_LENGTH)}…` : clip.text}</p>
      )}
      <div className="clip-item-bar">
        <span className="ds-text-caption">
          {formatMoment(clip.createdAt, timeZone)}
          {clip.source === "agent" && ` · 来自${clip.sourceLabel ?? "其他程序"}`}
        </span>
        {clip.text.length > FOLD_LENGTH && !link && (
          <button
            type="button"
            className="ds-btn ds-btn--sm ds-btn--ghost"
            onClick={() => setIsUnfolded(!isUnfolded)}
          >
            {isFolded ? "展开" : "收起"}
          </button>
        )}
        <button type="button" className="ds-btn ds-btn--sm" onClick={() => void copy()}>
          {copyResult ?? "复制"}
        </button>
        {onEdit && (
          <button type="button" className="ds-btn ds-btn--sm ds-btn--ghost" onClick={onEdit}>
            编辑
          </button>
        )}
        <button type="button" className="ds-btn ds-btn--sm ds-btn--ghost" onClick={() => void remove()}>
          删除
        </button>
      </div>
      {hasRemoveFailed && (
        <p role="alert" className="clip-problem">
          没删除成，再试一次
        </p>
      )}
    </>
  );
}
