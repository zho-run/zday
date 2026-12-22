import { type FormEvent, useEffect, useRef, useState } from "react";
import { useLocation } from "react-router";
import { changeTogether, saveRow, useLocalDb, useRows } from "#foundation/client/rows.ts";
import { bySortOrder, type Category, categoryTable } from "../define.ts";
import { ColorDot } from "./CategoryChoice.tsx";
import "./time.css";

const COLORS: readonly (readonly [string, string])[] = [
  ["#ef4444", "红"],
  ["#f97316", "橙"],
  ["#eab308", "黄"],
  ["#84cc16", "黄绿"],
  ["#22c55e", "绿"],
  ["#14b8a6", "青"],
  ["#0ea5e9", "天蓝"],
  ["#3b82f6", "蓝"],
  ["#6366f1", "靛"],
  ["#a855f7", "紫"],
  ["#ec4899", "粉"],
  ["#94a3b8", "灰"],
];

export function CategoriesCard() {
  const db = useLocalDb();
  const categories = useRows(categoryTable);
  const [openedId, setOpenedId] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const card = useRef<HTMLElement>(null);
  const isAsked = useLocation().hash === "#categories";
  const isLoaded = categories !== undefined;
  // 从打点那边点「去建分类」过来的，直接滚到这张卡片
  useEffect(() => {
    if (isAsked && isLoaded) card.current?.scrollIntoView?.();
  }, [isAsked, isLoaded]);
  if (!categories) return null;

  const attempt = async (act: () => Promise<unknown>) => {
    setProblem(null);
    try {
      await act();
      return true;
    } catch (error) {
      console.error("分类没存下：", error);
      setProblem("没存进去，再试一次");
      return false;
    }
  };
  const update = (id: string, fields: Partial<Category>) =>
    attempt(() => saveRow(db, categoryTable, { ...fields, id }));

  const siblingsOf = (parentId: string | null) =>
    categories.filter((category) => category.parentId === parentId).sort(bySortOrder);

  /** 同一层里重名会分不清，归档的也算：以后恢复出来还是撞。 */
  const nameProblem = (name: string, parentId: string | null, id?: string): string | null => {
    const same = siblingsOf(parentId).find((other) => other.id !== id && other.name === name);
    if (!same) return null;
    return same.archivedAt ? "归档的里面有同名的，去下面恢复它" : "已经有一个同名的了";
  };

  const add = async (name: string, parentId: string | null): Promise<string | null> => {
    const taken = nameProblem(name, parentId);
    if (taken) return taken;
    const count = categories.filter((category) => category.parentId !== null).length;
    const isSaved = await attempt(() =>
      saveRow(db, categoryTable, {
        name,
        parentId,
        color: COLORS[count % COLORS.length]?.[0],
        sortOrder: Math.max(-1, ...siblingsOf(parentId).map(({ sortOrder }) => sortOrder)) + 1,
        archivedAt: null,
        pinnedOrder: null,
      }),
    );
    return isSaved ? null : "没存进去，再试一次";
  };

  const move = (category: Category, step: -1 | 1) => {
    const shown = siblingsOf(category.parentId).filter(({ archivedAt }) => !archivedAt);
    const from = shown.findIndex(({ id }) => id === category.id);
    const other = shown[from + step];
    if (!other) return;
    shown[from + step] = category;
    shown[from] = other;
    void attempt(() =>
      changeTogether(db, async () => {
        for (const [sortOrder, sibling] of shown.entries()) {
          if (sibling.sortOrder !== sortOrder) {
            await saveRow(db, categoryTable, { id: sibling.id, sortOrder });
          }
        }
      }),
    );
  };

  const pin = (category: Category) => {
    const last = Math.max(0, ...categories.map(({ pinnedOrder }) => pinnedOrder ?? 0));
    void update(category.id, { pinnedOrder: category.pinnedOrder === null ? last + 1 : null });
  };

  const row = (category: Category) => {
    const isGroup = category.parentId === null;
    const isOpened = openedId === category.id;
    return (
      <div key={category.id}>
        <button
          type="button"
          className={`time-row time-category-row ${isGroup ? "time-group-row" : ""}`}
          aria-expanded={isOpened}
          onClick={() => setOpenedId(isOpened ? null : category.id)}
        >
          {!isGroup && <ColorDot color={category.color} />}
          <span className="time-row-name">{category.name}</span>
          {category.pinnedOrder !== null && <span className="ds-text-caption">固定在前</span>}
          <span className="time-row-length">{isOpened ? "收起" : "改"}</span>
        </button>
        {isOpened && (
          <div className="time-form">
            <NameForm
              label="名字"
              button="改名"
              initial={category.name}
              onSubmit={async (name) => {
                const taken = nameProblem(name, category.parentId, category.id);
                if (taken) return taken;
                return (await update(category.id, { name })) ? null : "没存进去，再试一次";
              }}
            />
            {!isGroup && (
              <fieldset className="time-palette">
                <legend>颜色</legend>
                {COLORS.map(([color, name]) => (
                  <button
                    key={color}
                    type="button"
                    className="time-swatch"
                    aria-label={name}
                    aria-pressed={category.color === color}
                    onClick={() => void update(category.id, { color })}
                  >
                    <ColorDot color={color} />
                  </button>
                ))}
              </fieldset>
            )}
            <div className="time-actions">
              <button type="button" className="ds-btn" onClick={() => move(category, -1)}>
                上移
              </button>
              <button type="button" className="ds-btn" onClick={() => move(category, 1)}>
                下移
              </button>
              {!isGroup && (
                <button type="button" className="ds-btn" onClick={() => pin(category)}>
                  {category.pinnedOrder === null ? "固定到前面" : "取消固定"}
                </button>
              )}
              <button
                type="button"
                className="ds-btn ds-btn--ghost"
                onClick={() => void update(category.id, { archivedAt: new Date().toISOString() })}
              >
                归档
              </button>
            </div>
          </div>
        )}
      </div>
    );
  };

  const groups = siblingsOf(null);
  const shownGroups = groups.filter(({ archivedAt }) => !archivedAt);
  const archived = categories.filter(({ archivedAt }) => archivedAt).sort(bySortOrder);
  return (
    <section className="ds-card settings-card time-card" id="categories" ref={card} aria-label="分类">
      <h2 className="ds-text-h2">分类</h2>
      <p className="ds-text-caption">
        先建分组（比如「工作」「生活」），再在分组里加分类。打点按钮上的是分类。
      </p>
      {shownGroups.map((group) => (
        <div key={group.id} className="time-group">
          {row(group)}
          <div className="time-members">
            {siblingsOf(group.id)
              .filter(({ archivedAt }) => !archivedAt)
              .map(row)}
            <NameForm
              label={`在「${group.name}」里加分类`}
              button="加分类"
              onSubmit={(name) => add(name, group.id)}
            />
          </div>
        </div>
      ))}
      <NameForm label="新分组" button="加分组" onSubmit={(name) => add(name, null)} />
      {archived.length > 0 && (
        <details className="time-archived">
          <summary>归档的（{archived.length}）</summary>
          {archived.map((category) => (
            <div key={category.id} className="time-archived-row">
              <span className="time-row-name">
                {category.name}
                {category.parentId === null && "（分组）"}
              </span>
              <button
                type="button"
                className="ds-btn"
                onClick={() => void update(category.id, { archivedAt: null })}
              >
                恢复
              </button>
            </div>
          ))}
        </details>
      )}
      {problem && (
        <p className="time-problem" role="alert">
          {problem}
        </p>
      )}
    </section>
  );
}

/** 一个名字输入框加按钮。onSubmit 返回不行的原因，行就返回 null。 */
function NameForm({
  label,
  button,
  initial = "",
  onSubmit,
}: {
  label: string;
  button: string;
  initial?: string;
  onSubmit: (name: string) => Promise<string | null>;
}) {
  const [name, setName] = useState(initial);
  const [problem, setProblem] = useState<string | null>(null);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (name.trim() === "") return;
    const refused = await onSubmit(name.trim());
    setProblem(refused);
    if (!refused && initial === "") setName("");
  };
  return (
    <form className="time-name-form" onSubmit={(event) => void submit(event)}>
      <input
        className="ds-input"
        aria-label={label}
        placeholder={label}
        maxLength={50}
        value={name}
        onChange={(event) => {
          setName(event.target.value);
          setProblem(null);
        }}
      />
      <button type="submit" className="ds-btn" disabled={name.trim() === ""}>
        {button}
      </button>
      {problem && (
        <p className="time-problem" role="alert">
          {problem}
        </p>
      )}
    </form>
  );
}
