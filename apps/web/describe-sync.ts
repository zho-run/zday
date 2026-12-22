import { formatMoment } from "#foundation/client/format-time.ts";
import type { SyncState } from "#foundation/client/sync/run-sync.ts";

/** 把同步状态说成人话。problem 是要人知道、得摆到每一页顶上的。 */
export function describeSync({ phase, failure, waiting, blocked, lastSyncedAt }: SyncState): {
  status: string;
  problem: string | null;
} {
  const last = lastSyncedAt ? `，上次同步 ${formatMoment(lastSyncedAt)}` : "";
  const waitingText = waiting > 0 ? `，${waiting} 条等着传` : "";
  const blockedProblem = blocked > 0 ? `有 ${blocked} 条服务器不收，去设置里处理` : null;
  switch (phase) {
    case "refused":
      return { status: "服务器不认这个令牌", problem: "服务器不认这个令牌，去设置里改" };
    case "unconfigured":
      return { status: `还没填服务器地址${waitingText}`, problem: "还没填服务器地址" };
    case "behind":
      return {
        status: "服务器的记录比这台设备少，可能刚从旧备份恢复，同步已停下",
        problem: "服务器的记录比这台设备少，同步已停下",
      };
    case "offline":
      return {
        status: `连不上服务器，会自动重试${waitingText}${last}`,
        problem: blockedProblem ?? `连不上服务器${waitingText}`,
      };
    case "failed":
      return {
        status: `没同步成：${failure}。会自动重试${waitingText}${last}`,
        problem: blockedProblem ?? `没同步成：${failure}`,
      };
    case "syncing":
      return { status: `正在同步${waitingText}${last}`, problem: blockedProblem };
    case "idle":
      return { status: `正常${waitingText}${last}`, problem: blockedProblem };
  }
}
