import { readConnection } from "#foundation/client/connection.ts";
import { formatMoment } from "#foundation/client/format-time.ts";
import type { SyncState } from "#foundation/client/sync/run-sync.ts";

/** 把同步状态说成人话。problem 是要人知道、得摆到每一页顶上的。 */
export function describeSync(
  { phase, failure, waiting, blocked, lastSyncedAt }: SyncState,
  timeZone: string,
): {
  status: string;
  problem: string | null;
} {
  const last = lastSyncedAt ? `，上次同步 ${formatMoment(lastSyncedAt, timeZone)}` : "";
  const waitingText = waiting > 0 ? `，${waiting} 条等着传` : "";
  const blockedProblem = blocked > 0 ? `有 ${blocked} 条服务器不收，去设置里处理` : null;
  switch (phase) {
    case "refused":
      return readConnection().token === ""
        ? { status: "还没填令牌", problem: "还没填令牌，去设置里填" }
        : { status: "服务器不认这个令牌", problem: "服务器不认这个令牌，去设置里改" };
    case "unconfigured":
      return { status: `还没填服务器地址${waitingText}`, problem: "还没填服务器地址" };
    case "behind":
      return {
        status:
          "多半是服务器从旧备份恢复了。重新对一遍，两边的内容都会留下，同一条以后改的为准；这期间删除的可能会回来",
        problem: "服务器的记录比这台设备少，去设置里重新对一遍",
      };
    case "replaced":
      return {
        status:
          "服务器上的数据换了一份，跟这台设备的对不上。是你换的，就用服务器上的；要是服务器的数据丢了，就把这台的传上去",
        problem: "服务器上的数据换了一份，去设置里选留哪边",
      };
    case "offline":
      return {
        status: `连不上服务器，会自动重试${waitingText}${last}`,
        problem: blockedProblem ?? `连不上服务器${waitingText}`,
      };
    case "failed":
      return {
        status: `没同步成：${failure}。记录还在这台设备上，会自动重试${waitingText}${last}`,
        problem: blockedProblem ?? `没同步成：${failure}`,
      };
    case "syncing":
      return { status: `正在同步${waitingText}${last}`, problem: blockedProblem };
    case "idle":
      return { status: `正常${waitingText}${last}`, problem: blockedProblem };
  }
}
