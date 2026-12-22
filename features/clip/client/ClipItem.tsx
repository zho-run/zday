import { useState } from "react";
import { copyText } from "#foundation/client/copy-text.ts";
import { formatMoment } from "#foundation/client/format-time.ts";
import { removeRow, saveRow, useLocalDb } from "#foundation/client/rows.ts";
import { type Clip, clipTable, linkOf, MAX_CLIP_LENGTH } from "../define.ts";

/** 比这长就先折起来。 */
const FOLD_LENGTH = 400;
const COPIED_SHOWN_MS = 1500;

export function ClipItem({ clip }: { clip: Clip }) {
  const [isEditing, setIsEditing] = useState(false);
  return (
    <li className="ds-card clip-item">
      {isEditing ? (
        <ClipEditor clip={clip} onClose={() => setIsEditing(false)} />
      ) : (
        <ClipView clip={clip} onEdit={() => setIsEditing(true)} />
      )}
    </li>
  );
}

function ClipView({ clip, onEdit }: { clip: Clip; onEdit: () => void }) {
  const db = useLocalDb();
  const [isUnfolded, setIsUnfolded] = useState(false);
  const [isRemoving, setIsRemoving] = useState(false);
  const [copyResult, setCopyResult] = useState<string | null>(null);
  const link = linkOf(clip.text);
  const isFolded = clip.text.length > FOLD_LENGTH && !isUnfolded;

  const copy = async () => {
    setCopyResult((await copyText(link ?? clip.text)) ? "已复制" : "复制不了");
    setTimeout(() => setCopyResult(null), COPIED_SHOWN_MS);
  };

  return (
    <>
      {link ? (
        <a className="clip-item-link" href={link} target="_blank" rel="noreferrer">
          {clip.linkTitle ?? link}
          {clip.linkTitle && <span className="clip-item-address">{link}</span>}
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
        <button type="button" className="ds-btn ds-btn--sm ds-btn--ghost" onClick={onEdit}>
          编辑
        </button>
        {isRemoving ? (
          <button
            type="button"
            className="ds-btn ds-btn--sm ds-btn--danger"
            onBlur={() => setIsRemoving(false)}
            onClick={() => void removeRow(db, clipTable, clip.id)}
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
    </>
  );
}

function ClipEditor({ clip, onClose }: { clip: Clip; onClose: () => void }) {
  const db = useLocalDb();
  const [text, setText] = useState(clip.text);
  const isSavable = text.trim() !== "" && text.length <= MAX_CLIP_LENGTH;
  const save = async () => {
    if (text !== clip.text) await saveRow(db, clipTable, { id: clip.id, text });
    onClose();
  };
  return (
    <>
      <textarea
        className="ds-input clip-item-editor"
        aria-label="改内容"
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      <div className="clip-item-bar">
        <button
          type="button"
          className="ds-btn ds-btn--sm ds-btn--primary"
          disabled={!isSavable}
          onClick={() => void save()}
        >
          保存
        </button>
        <button type="button" className="ds-btn ds-btn--sm" onClick={onClose}>
          取消
        </button>
      </div>
    </>
  );
}
