/**
 * 本机库用着用着被系统关掉（iPhone 回收网络进程）时怎么救回来。
 *
 * Dexie 自己兜了的：浏览器发 close 事件后，下一次读写时它会重开；开事务时遇到 InvalidStateError、
 * 打开时遇到 UnknownError，它会重试几次。
 * 没兜的、这里补的：停在半路的查询不会自己重跑（列表一直停在旧的样子）；读写途中的 UnknownError
 * 既不触发重开，还会从 useLiveQuery 抛到错误边界。
 */
import { Dexie, RangeSet } from "dexie";
import { failIfTooSlow, type LocalDb } from "../local-db.ts";
import { onResume } from "./on-resume.ts";
import { reloadOncePerMinute } from "./reload-once.ts";

/** 是不是「连接丢了」这一类：重开有用，跟空间满、不让存那些不一样。 */
export function isConnectionLost(error: unknown): boolean {
  const { name, message, inner } = (error ?? {}) as {
    name?: unknown;
    message?: unknown;
    inner?: { name?: unknown };
  };
  return (
    name === "UnknownError" ||
    inner?.name === "UnknownError" ||
    /Connection to Indexed Database server lost/i.test(String(message))
  );
}

async function canRead(db: LocalDb): Promise<boolean> {
  try {
    await failIfTooSlow(db.open().then(() => db.state.count()));
    return true;
  } catch {
    return false;
  }
}

const recovering = new WeakMap<LocalDb, Promise<boolean>>();

/** 读得出来就算好；读不出来关掉重开一次。同时来的几处只开一回。 */
export function recoverLocalDb(db: LocalDb): Promise<boolean> {
  let running = recovering.get(db);
  if (!running) {
    running = canRead(db)
      .then((isFine) => {
        if (isFine) return true;
        // 要彻底关：只有这样才能丢掉一个挂着不回的打开请求
        db.close();
        return canRead(db);
      })
      .finally(() => recovering.delete(db));
    recovering.set(db, running);
  }
  return running;
}

async function recoverAndRequery(db: LocalDb): Promise<void> {
  if (!(await recoverLocalDb(db))) {
    reloadOncePerMinute();
    return;
  }
  // 让页面上所有查询重跑一遍，连第一次就没跑成的也算。Dexie 从往返缓存回来时也是这么做的
  Dexie.on.storagemutated.fire({ all: new RangeSet(Number.NEGATIVE_INFINITY, [[]]) });
}

/** 系统关了库、或回到前台发现读不出来时，重开并让列表重新查。 */
export function watchLocalDb(db: LocalDb): () => void {
  const onClose = () => void recoverAndRequery(db);
  // 每次打开拿到的都是新连接，监听要跟着挂上
  db.on("ready", () => db.backendDB().addEventListener("close", onClose), true);
  // 有的系统版本不发 close 事件，只是之后的读写都报错
  return onResume(() => void recoverAndRequery(db));
}
