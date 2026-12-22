import { useRef, useState } from "react";
import { copyText } from "#foundation/client/copy-text.ts";
import { formatMoment } from "#foundation/client/format-time.ts";
import { recordUse } from "#foundation/client/record-use.ts";
import { removeRow, useLocalDb } from "#foundation/client/rows.ts";
import { type Clip, clipTable, linkOf, titleOf } from "../define.ts";

/** 比这长就先折起来。 */
const FOLD_LENGTH = 400;
const COPIED_SHOWN_MS = 1500;

/** 不给 onEdit 就没有「编辑」：今天页上只看和取用。 */
export function ClipItem({ clip, onEdit }: { clip: Clip; onEdit?: () => void }) {
  const db = useLocalDb();
  const [isUnfolded, setIsUnfolded] = useState(false);
  const [isRemoving, setIsRemoving] = useState(false);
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
    } catch (error) {
      console.error("没删掉：", error);
      setIsRemoving(false);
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
          {formatMoment(clip.createdAt)}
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
        {isRemoving ? (
          <button
            type="button"
            className="ds-btn ds-btn--sm ds-btn--danger"
            onBlur={() => setIsRemoving(false)}
            onClick={() => void remove()}
          >
            确认删除
          </button>
        ) : (
          <button
            type="button"
            className="ds-btn ds-btn--sm ds-btn--ghost"
            onClick={() => setIsRemoving(true)}
          >
            删除
          </button>
        )}
      </div>
      {hasRemoveFailed && (
        <p role="alert" className="clip-problem">
          没删掉，再试一次
        </p>
      )}
    </>
  );
}
