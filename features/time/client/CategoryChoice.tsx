import {
  activeCategories,
  bySortOrder,
  type Category,
  labelOf,
  MISSING_CATEGORY,
  nameOf,
} from "../define.ts";

/** 颜色是用户挑的，只能用 SVG 的 fill 画。没给颜色（分类还没到）就跟着文字色。 */
export function ColorDot({ color }: { color: string | undefined }) {
  return (
    <svg className="time-dot" viewBox="0 0 10 10" aria-hidden="true">
      <circle cx="5" cy="5" r="5" fill={color ?? "currentColor"} />
    </svg>
  );
}

export const colorOf = (categories: readonly Category[], id: string): string | undefined =>
  categories.find((category) => category.id === id)?.color;

/** 一格一个分类的大按钮。 */
export function CategoryButtons({
  shown,
  categories,
  label,
  onPick,
  isNumbered,
}: {
  shown: readonly Category[];
  categories: readonly Category[];
  label: string;
  onPick: (categoryId: string) => void;
  /** 热键小条上标出按几号键。 */
  isNumbered?: boolean;
}) {
  return (
    <ul className="time-grid" aria-label={label}>
      {shown.map((category, index) => (
        <li key={category.id}>
          <button type="button" className="ds-btn time-category" onClick={() => onPick(category.id)}>
            {isNumbered && <span className="time-key">{index + 1}</span>}
            <ColorDot color={category.color} />
            <span className="time-category-name">{labelOf(categories, category.id)}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** 按分组排的下拉。当前值是归档了或还没到的分类时也列出来，不然一保存就被换掉。 */
export function CategorySelect({
  label,
  value,
  categories,
  onChange,
}: {
  label: string;
  value: string;
  categories: readonly Category[];
  onChange: (categoryId: string) => void;
}) {
  const active = activeCategories(categories);
  const groups = categories.filter(({ parentId }) => parentId === null).sort(bySortOrder);
  const grouped = new Set(groups.map(({ id }) => id));
  const option = (category: Category) => (
    <option key={category.id} value={category.id}>
      {labelOf(categories, category.id)}
    </option>
  );
  const name = nameOf(categories, value);
  return (
    <label className="time-field">
      {label}
      <select className="ds-input" value={value} onChange={(event) => onChange(event.target.value)}>
        {value === "" && <option value="">选一个分类</option>}
        {value !== "" && !active.some(({ id }) => id === value) && (
          <option value={value}>{name === MISSING_CATEGORY ? name : `${name}（归档了）`}</option>
        )}
        {groups.map((group) => {
          const members = active.filter(({ parentId }) => parentId === group.id);
          return members.length === 0 ? null : (
            <optgroup key={group.id} label={group.name}>
              {members.map(option)}
            </optgroup>
          );
        })}
        {active.filter(({ parentId }) => !grouped.has(parentId ?? "")).map(option)}
      </select>
    </label>
  );
}
