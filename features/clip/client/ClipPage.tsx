import { type KeyboardEvent, useState } from "react";
import { isChoosingWord } from "#foundation/client/is-choosing-word.ts";
import { saveRow, useLocalDb, useRows } from "#foundation/client/rows.ts";
import { type Clip, clipTable, tooLongProblem } from "../define.ts";
import { ClipEditor } from "./ClipEditor.tsx";
import { ClipItem } from "./ClipItem.tsx";
import "./clip.css";
import { type ClipFilter, filterClips } from "./filter-clips.ts";

const PAGE_SIZE = 100;
const KINDS: readonly { kind: ClipFilter["kind"]; name: string }[] = [
  { kind: "all", name: "全部" },
  { kind: "link", name: "链接" },
  { kind: "text", name: "文字" },
];

export function ClipPage() {
  const clips = useRows(clipTable);
  const [kind, setKind] = useState<ClipFilter["kind"]>("all");
  const [query, setQuery] = useState("");
  const [shownCount, setShownCount] = useState(PAGE_SIZE);
  const [editing, setEditing] = useState<readonly Clip[]>([]);
  const found = clips && filterClips(clips, { kind, query });
  const shown = found?.slice(0, shownCount) ?? [];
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
            <li key={clip.id} className="ds-card clip-item">
              {opened ? (
                <ClipEditor
                  opened={opened}
                  current={clips?.find(({ id }) => id === clip.id)}
                  onClose={() => setEditing((before) => before.filter(({ id }) => id !== clip.id))}
                />
              ) : (
                <ClipItem clip={clip} onEdit={() => setEditing((before) => [...before, clip])} />
              )}
            </li>
          );
        })}
      </ul>
      {found && found.length > shownCount && (
        <button type="button" className="ds-btn" onClick={() => setShownCount(shownCount + PAGE_SIZE)}>
          显示更多（还有 {found.length - shownCount} 条）
        </button>
      )}
    </div>
  );
}

function NewClip() {
  const db = useLocalDb();
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string | null>(null);

  const save = async () => {
    if (text.trim() === "") return;
    if (tooLongProblem(text)) {
      setProblem(tooLongProblem(text));
      return;
    }
    // 先清空再存：存的那一瞬间接着打的字不能被清掉；没存进去就放回来
    setText("");
    setProblem(null);
    try {
      await saveRow(db, clipTable, { text });
    } catch (error) {
      console.error("没存进去：", error);
      setText((typed) => (typed === "" ? text : `${text}\n${typed}`));
      setProblem("没存进去，内容还在上面，再试一次");
    }
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Enter" || event.shiftKey || isChoosingWord(event)) return;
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
        placeholder="粘贴或打字，回车存下"
        enterKeyHint="done"
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={onKeyDown}
      />
      <button type="submit" className="ds-btn ds-btn--primary" disabled={text.trim() === ""}>
        存下
      </button>
      {problem && (
        <p role="alert" className="clip-problem">
          {problem}
        </p>
      )}
    </form>
  );
}
