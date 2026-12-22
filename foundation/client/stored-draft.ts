/** 打到一半的字：只存在这台设备上，不同步。浏览器不让存时就当没有。 */
const keyOf = (name: string) => `zday-draft:${name}`;

export function readStoredDraft(name: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(keyOf(name)) ?? "null");
  } catch {
    return null;
  }
}

/** 给 null 就是清掉。 */
export function writeStoredDraft(name: string, draft: unknown): void {
  try {
    if (draft === null) localStorage.removeItem(keyOf(name));
    else localStorage.setItem(keyOf(name), JSON.stringify(draft));
  } catch (error) {
    console.warn("草稿没记下：", error);
  }
}
