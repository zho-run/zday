import { useState } from "react";
import { saveRow, useLocalDb } from "#foundation/client/rows.ts";
import { type Clip, clipTable, tooLongProblem } from "../define.ts";

interface ClipEditorProps {
  /** 点开编辑时的样子。 */
  opened: Clip;
  /** 现在的样子；别处删了就是 undefined。 */
  current: Clip | undefined;
  onClose: () => void;
}

/** 改一条。开着的时候别处可能改了或删了同一条：不盖掉别处的，也不弄丢正在打的。 */
export function ClipEditor({ opened, current, onClose }: ClipEditorProps) {
  const db = useLocalDb();
  /** 动过字才有；base 是动第一个字时的原文，用来看出别处后来又改了。 */
  const [draft, setDraft] = useState<{ text: string; base: string } | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [saveProblem, setSaveProblem] = useState<string | null>(null);

  const latest = current?.text ?? opened.text;
  const text = draft?.text ?? latest;
  const isChangedElsewhere = draft !== null && current !== undefined && ![draft.base, text].includes(latest);

  const save = async () => {
    if (draft) {
      setIsSaving(true);
      setSaveProblem(null);
      try {
        // 别处删了的，连同原来的创建时刻一起存回去
        await saveRow(db, clipTable, current ? { id: opened.id, text } : { ...opened, text });
      } catch (error) {
        console.error("没存进去：", error);
        setSaveProblem("没存进去，内容还在上面，再试一次");
        setIsSaving(false);
        return;
      }
    }
    onClose();
  };

  return (
    <>
      <textarea
        className="ds-input clip-item-editor"
        aria-label="改内容"
        value={text}
        readOnly={isSaving}
        onChange={(event) => setDraft({ text: event.target.value, base: draft?.base ?? latest })}
      />
      {current === undefined && (
        <p role="alert" className="clip-problem">
          这条刚在别处删掉了。改了再保存，会重新存下。
        </p>
      )}
      {isChangedElsewhere && (
        <div role="alert" className="clip-problem">
          <p>这条刚在别处改成了下面这样，保存会用你改的盖掉它：</p>
          <p className="clip-item-text">{latest}</p>
        </div>
      )}
      {(tooLongProblem(text) ?? saveProblem) && (
        <p role="alert" className="clip-problem">
          {tooLongProblem(text) ?? saveProblem}
        </p>
      )}
      <div className="clip-item-bar">
        <button
          type="button"
          className="ds-btn ds-btn--sm ds-btn--primary"
          disabled={isSaving || text.trim() === "" || tooLongProblem(text) !== null}
          onClick={() => void save()}
        >
          保存
        </button>
        <button type="button" className="ds-btn ds-btn--sm" disabled={isSaving} onClick={onClose}>
          取消
        </button>
      </div>
    </>
  );
}
