import { type RefObject, useEffect, useLayoutEffect, useRef } from "react";
import { useLocation, useNavigationType } from "react-router";

/** 内容是陆续读出来的：这段时间里页面每变一次就再滚一次，人一上手就停。 */
const SETTLE_MS = 1500;
const HANDS_ON = ["pointerdown", "touchstart", "wheel", "keydown"] as const;

interface Position {
  page: number;
  root: number;
}
const TOP: Position = { page: 0, root: 0 };

// 网页里滚的是整页，手机外壳里滚的是中间那一段，两处都记
const read = (page: HTMLElement | null): Position => ({
  page: page?.scrollTop ?? 0,
  root: document.documentElement.scrollTop,
});
const write = (page: HTMLElement | null, { page: pageTop, root }: Position) => {
  if (page) page.scrollTop = pageTop;
  document.documentElement.scrollTop = root;
};

/** 换页回到顶上（带锚点的滚到那一处），返回时回到原来的位置。返回值是「回到顶上」。 */
export function useScrollMemory(page: RefObject<HTMLElement | null>): () => void {
  const { key, pathname, hash } = useLocation();
  const navigationType = useNavigationType();
  const positions = useRef(new Map<string, Position>());
  const shownKey = useRef(key);
  const shownPath = useRef<string | null>(null);

  useEffect(() => {
    // 浏览器自己恢复时内容还没读出来，页面不够高，会放错地方
    history.scrollRestoration = "manual";
    const note = () => positions.current.set(shownKey.current, read(page.current));
    window.addEventListener("scroll", note, { capture: true, passive: true });
    return () => window.removeEventListener("scroll", note, { capture: true });
  }, [page]);

  useLayoutEffect(() => {
    shownKey.current = key;
    const isNewPath = shownPath.current !== pathname;
    shownPath.current = pathname;
    const saved = navigationType === "POP" ? positions.current.get(key) : undefined;
    if (saved) return keepApplying(page.current, () => write(page.current, saved));
    // 先回到顶上：锚点那一处可能还没读出来，也可能根本没有
    if (isNewPath) write(page.current, TOP);
    const anchor = hash.slice(1);
    if (anchor) {
      return keepApplying(page.current, () =>
        document.getElementById(decodeURIComponent(anchor))?.scrollIntoView(),
      );
    }
    // 只换了地址里的搜索词之类：位置不动，记到新的这条名下
    if (!isNewPath) positions.current.set(key, read(page.current));
  }, [key, pathname, hash, navigationType, page]);

  return () => write(page.current, TOP);
}

function keepApplying(page: HTMLElement | null, apply: () => void): () => void {
  const observer = new MutationObserver(apply);
  const stop = () => {
    observer.disconnect();
    clearTimeout(timer);
    for (const type of HANDS_ON) window.removeEventListener(type, stop, { capture: true });
  };
  const timer = setTimeout(stop, SETTLE_MS);
  for (const type of HANDS_ON) window.addEventListener(type, stop, { capture: true, passive: true });
  apply();
  if (page) observer.observe(page, { childList: true, subtree: true });
  return stop;
}
