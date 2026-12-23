import { useLiveQuery } from "dexie-react-hooks";
import { useEffect, useRef, useState } from "react";
import { Link, useNavigationType, useSearchParams } from "react-router";
import { type Day, dayOf } from "#core/day.ts";
import type { FeatureDefine } from "#core/feature-define.ts";
import type { FeatureClient } from "#foundation/client/feature-client.ts";
import { isChoosingWord } from "#foundation/client/is-choosing-word.ts";
import { recordUse } from "#foundation/client/record-use.ts";
import { createRowReader, useLocalDb } from "#foundation/client/rows.ts";
import { searchPart } from "../../shared/shell-parts.ts";
import { dayLabel, dayPath } from "../shell/day-links.ts";
import { type HiddenParts, isHidden } from "../shell/hidden-parts.ts";

/** 停手这么久才搜。 */
const PAUSE_MS = 200;
const HITS_PER_GROUP = 20;
/** 超过这么久还没搜完就说一声。 */
const SLOW_MS = 300;

interface Props {
  features: readonly FeatureClient[];
  defines: readonly FeatureDefine[];
  hidden: HiddenParts;
  today: Day;
  timeZone: string;
}

export function SearchPage({ features, defines, hidden, today, timeZone }: Props) {
  const db = useLocalDb();
  const [params, setParams] = useSearchParams();
  const [text, setText] = useState(() => params.get("q") ?? "");
  const [isComposing, setIsComposing] = useState(false);
  const [query, setQuery] = useState(() => text.trim());
  const [isSlow, setIsSlow] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  // 返回到这页时词还在：不再弹键盘盖住结果，也不再算搜了一次
  const [wasFilled] = useState(() => query !== "");
  const hasRecorded = useRef(useNavigationType() === "POP" && wasFilled);
  useEffect(() => {
    if (!wasFilled) input.current?.focus();
  }, [wasFilled]);
  // 词放进地址里，返回时才找得回来；用替换，不然每改一次词都多一步返回
  useEffect(() => {
    if ((params.get("q") ?? "") === query) return;
    setParams(query ? { q: query } : {}, { replace: true });
  }, [query, params, setParams]);
  // 输入法还在选词时，框里是拼音，不能拿去搜
  useEffect(() => {
    if (isComposing) return;
    const timer = setTimeout(() => setQuery(text.trim()), PAUSE_MS);
    return () => clearTimeout(timer);
  }, [text, isComposing]);
  // 停在这页改几次词都只算一次
  useEffect(() => {
    if (query === "" || hasRecorded.current) return;
    hasRecorded.current = true;
    void recordUse(db, searchPart.id, "run");
  }, [db, query]);

  const found = useLiveQuery(async () => {
    if (query === "") return { query, groups: [] };
    const reader = createRowReader(db);
    const searched = features.filter(({ id, search }) => search && !isHidden(hidden, id));
    const groups = await Promise.all(
      searched.map(async (feature) => {
        try {
          const hits = (await feature.search?.(reader, query)) ?? [];
          const more = Math.max(0, hits.length - HITS_PER_GROUP);
          return { id: feature.id, hits: hits.slice(0, HITS_PER_GROUP), more, hasFailed: false };
        } catch (error) {
          console.error(`${feature.id} 没搜成：`, error);
          return { id: feature.id, hits: [], more: 0, hasFailed: true };
        }
      }),
    );
    return { query, groups: groups.filter(({ hits, hasFailed }) => hits.length > 0 || hasFailed) };
  }, [db, query, features, hidden]);

  const isWaiting = query !== "" && found?.query !== query;
  // biome-ignore lint/correctness/useExhaustiveDependencies: 换了词要重新计时
  useEffect(() => {
    setIsSlow(false);
    if (!isWaiting) return;
    const timer = setTimeout(() => setIsSlow(true), SLOW_MS);
    return () => clearTimeout(timer);
  }, [isWaiting, query]);

  return (
    <div className="search">
      <input
        ref={input}
        type="search"
        className="ds-input search-query"
        aria-label="搜索"
        placeholder="搜记下的东西"
        enterKeyHint="search"
        value={text}
        onChange={(event) => setText(event.target.value)}
        onCompositionStart={() => setIsComposing(true)}
        onCompositionEnd={() => setIsComposing(false)}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || isChoosingWord(event)) return;
          setQuery(text.trim());
          // 收起手机键盘，好看结果
          event.currentTarget.blur();
        }}
      />
      {isWaiting && isSlow && (
        <p className="ds-text-caption" role="status">
          正在搜…
        </p>
      )}
      {found && found.query !== "" && found.query === query && found.groups.length === 0 && (
        <p className="ds-text-caption">没有找到。</p>
      )}
      {found?.groups.map(({ id, hits, more, hasFailed }) => (
        <section key={id}>
          <h2 className="ds-text-h2">{defines.find((define) => define.id === id)?.name ?? id}</h2>
          {hasFailed && (
            <p role="alert" className="block-problem">
              这一类没搜成
            </p>
          )}
          <ul className="search-list">
            {hits.map((hit) => {
              const day = dayOf(hit.at, timeZone);
              return (
                <li key={hit.id}>
                  {/* 井号后面是那一条的编号：打开后滚到它、标出来 */}
                  <Link className="search-hit" to={hit.to ?? `${dayPath(day, today)}#${hit.id}`}>
                    <span className="search-text">{hit.text}</span>
                    <span className="ds-text-caption search-day">{dayLabel(day, today)}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
          {more > 0 && <p className="ds-text-caption">还有 {more} 条，把词写长一点</p>}
        </section>
      ))}
    </div>
  );
}
