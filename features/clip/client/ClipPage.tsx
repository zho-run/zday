import { type KeyboardEvent, useState } from "react";
import { isChoosingWord } from "#foundation/client/is-choosing-word.ts";
import { saveRow, useLocalDb, useRows } from "#foundation/client/rows.ts";
import { clipTable, MAX_CLIP_LENGTH } from "../define.ts";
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
  const found = clips && filterClips(clips, { kind, query });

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
            onClick={() => setKind(value)}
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
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>
      {found?.length === 0 && (
        <p className="ds-text-caption">{clips?.length === 0 ? "还没有存过东西。" : "没有找到。"}</p>
      )}
      <ul className="clip-list" aria-label="存下的">
        {found?.slice(0, shownCount).map((clip) => (
          <ClipItem key={clip.id} clip={clip} />
        ))}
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
    if (text.length > MAX_CLIP_LENGTH) {
      setProblem(`太长了：${text.length} 字，最多 ${MAX_CLIP_LENGTH} 字`);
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
        <p role="alert" className="clip-new-problem">
          {problem}
        </p>
      )}
    </form>
  );
}
