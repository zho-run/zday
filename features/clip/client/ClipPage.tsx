import { type KeyboardEvent, useEffect, useState } from "react";
import { useLocation, useSearchParams } from "react-router";
import { isChoosingWord } from "#foundation/client/is-choosing-word.ts";
import { saveRow, useLocalDb, useRows } from "#foundation/client/rows.ts";
import { readStoredDraft, writeStoredDraft } from "#foundation/client/stored-draft.ts";
import { type Clip, clipTable, tooLongProblem } from "../define.ts";
import { ClipEditor } from "./ClipEditor.tsx";
import { ClipItem } from "./ClipItem.tsx";
import "./clip.css";
import { type ClipFilter, filterClips } from "./filter-clips.ts";
import { RemovedClip, useRemovedClips } from "./removed-clips.tsx";

const PAGE_SIZE = 100;
const KINDS: readonly { kind: ClipFilter["kind"]; name: string }[] = [
  { kind: "all", name: "全部" },
  { kind: "link", name: "链接" },
  { kind: "text", name: "文字" },
];

export function ClipPage() {
  const clips = useRows(clipTable);
  const [kind, setKind] = useState<ClipFilter["kind"]>("all");
  // 从搜索结果点进来：地址里带着词，井号后面是点的那一条
  const urlQuery = useSearchParams()[0].get("q") ?? "";
  const hitId = decodeURIComponent(useLocation().hash.slice(1));
  const [query, setQuery] = useState(urlQuery);
  // 停在这页时又点了「随手存」标签：地址里的词没了，框里跟着清掉
  useEffect(() => setQuery(urlQuery), [urlQuery]);
  const removal = useRemovedClips(clips);
  const [shownCount, setShownCount] = useState(PAGE_SIZE);
  const [editing, setEditing] = useState<readonly Clip[]>([]);
  const found = removal.listed && filterClips(removal.listed, { kind, query });
  // 点进来的那一条排得再靠后也要画出来
  const hitCount = (found?.findIndex(({ id }) => id === hitId) ?? -1) + 1;
  const shown = found?.slice(0, Math.max(shownCount, hitCount)) ?? [];
  // 正在改的一直留在列表里：被搜索滤掉、在别处被删掉，都不能把没存的字带走
  const kept = editing.filter(({ id }) => !shown.some((clip) => clip.id === id));

  return (
    <div className="clip-page">
      <NewClip />
      <div className="clip-filter">
        {KINDS.map(({ kind: value, name }) => (
          <button
            key={value}
            type="button"
            className={`ds-btn ds-btn--sm ${value === kind ? "clip-filter-on" : "ds-btn--ghost"}`}
            aria-pressed={value === kind}
            onClick={() => {
              setKind(value);
              setShownCount(PAGE_SIZE);
            }}
          >
            {name}
          </button>
        ))}
        <input
          type="search"
          className="ds-input clip-filter-query"
          aria-label="搜索随手存"
          placeholder="搜索"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setShownCount(PAGE_SIZE);
          }}
        />
      </div>
      {found?.length === 0 && (
        <p className="ds-text-caption">{clips?.length === 0 ? "还没有存过东西。" : "没有找到。"}</p>
      )}
      <ul className="clip-list" aria-label="存下的">
        {[...kept, ...shown].map((clip) => {
          const opened = editing.find(({ id }) => id === clip.id);
          return (
            <li
              key={clip.id}
              id={clip.id}
              className="ds-card clip-item"
              data-hit={clip.id === hitId || undefined}
            >
              {opened ? (
                <ClipEditor
                  opened={opened}
                  current={clips?.find(({ id }) => id === clip.id)}
                  onClose={() => setEditing((before) => before.filter(({ id }) => id !== clip.id))}
                />
              ) : removal.isGone(clip.id) ? (
                <RemovedClip clip={clip} onRestored={removal.forgetRemoved} />
              ) : (
                <ClipItem
                  clip={clip}
                  isHit={clip.id === hitId}
                  onRemoved={removal.rememberRemoved}
                  onEdit={() => setEditing((before) => [...before, clip])}
                />
              )}
            </li>
          );
        })}
      </ul>
      {found && found.length > shown.length && (
        <button type="button" className="ds-btn" onClick={() => setShownCount(shownCount + PAGE_SIZE)}>
          显示更多（还有 {found.length - shown.length} 条）
        </button>
      )}
    </div>
  );
}

const DRAFT = "clip";
const readDraftText = (): string => {
  const kept = readStoredDraft(DRAFT);
  return typeof kept === "string" ? kept : "";
};

function NewClip() {
  const db = useLocalDb();
  const [text, setText] = useState(readDraftText);
  const [problem, setProblem] = useState<string | null>(null);
  const [isPasting, setIsPasting] = useState(false);
  // 手机键盘上没有 Shift 加回车，回车得留给换行
  const isTouch = window.matchMedia?.("(pointer: coarse)").matches === true;
  // 网页里拿不到剪贴板接口时（比如用 http 打开）不摆这个按钮
  const canPaste = typeof navigator.clipboard?.readText === "function";

  const typeText = (next: string) => {
    setText(next);
    writeStoredDraft(DRAFT, next || null);
  };

  const save = async () => {
    if (text.trim() === "") return;
    if (tooLongProblem(text)) {
      setProblem(tooLongProblem(text));
      return;
    }
    // 先清空再存：存的那一瞬间接着打的字不能被清掉；没存进去就放回来。
    // 草稿等存成了才清，这中间页面被关掉也丢不了
    setText("");
    setProblem(null);
    try {
      await saveRow(db, clipTable, { text });
    } catch (error) {
      console.error("没存进去：", error);
      setText((typed) => (typed === "" ? text : `${text}\n${typed}`));
      const kept = readDraftText();
      writeStoredDraft(DRAFT, kept === "" || kept === text ? text : `${text}\n${kept}`);
      setProblem("没存进去，内容还在上面，再试一次");
      return;
    }
    if (readDraftText() === text) writeStoredDraft(DRAFT, null);
  };

  const saveClipboard = async () => {
    setProblem(null);
    setIsPasting(true);
    let copied: string | null = null;
    try {
      copied = await navigator.clipboard.readText();
      if (copied.trim() === "") setProblem("剪贴板里没有文字");
      else if (tooLongProblem(copied)) setProblem(tooLongProblem(copied));
      else await saveRow(db, clipTable, { text: copied });
    } catch (error) {
      console.warn("剪贴板没存成：", error);
      setProblem(copied === null ? "读不到剪贴板。在上面的框里粘贴，再点「存下」" : "没存进去，再试一次");
    }
    setIsPasting(false);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (isTouch || event.key !== "Enter" || event.shiftKey || isChoosingWord(event)) return;
    event.preventDefault();
    void save();
  };

  return (
    <form
      className="clip-new"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <textarea
        className="ds-input clip-new-text"
        aria-label="存点什么"
        placeholder={isTouch ? "粘贴或打字，点「存下」" : "粘贴或打字，回车存下"}
        enterKeyHint={isTouch ? "enter" : "done"}
        value={text}
        onChange={(event) => typeText(event.target.value)}
        onKeyDown={onKeyDown}
      />
      <div className="clip-new-actions">
        {canPaste && (
          <button type="button" className="ds-btn" disabled={isPasting} onClick={() => void saveClipboard()}>
            从剪贴板存
          </button>
        )}
        <button type="submit" className="ds-btn ds-btn--primary" disabled={text.trim() === ""}>
          存下
        </button>
      </div>
      {problem && (
        <p role="alert" className="clip-problem">
          {problem}
        </p>
      )}
    </form>
  );
}
