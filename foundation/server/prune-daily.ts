import type { RowStore } from "./row-store.ts";

const DAY_MS = 86_400_000;

/** 现在清一次过期的留底，之后每天一次。清不掉（库被占用、磁盘满）只记一笔，不能连累服务器退出。 */
export function pruneDaily(store: Pick<RowStore, "pruneReplaced">): void {
  const prune = () => {
    try {
      store.pruneReplaced(new Date());
    } catch (error) {
      console.error("这次没清掉过期的留底，明天再试：", error);
    }
  };
  prune();
  setInterval(prune, DAY_MS).unref();
}
