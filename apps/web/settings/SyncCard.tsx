import { useLiveQuery } from "dexie-react-hooks";
import { useEffect, useState } from "react";
import { useTimeZone } from "#foundation/client/clock.ts";
import { useLocalDb } from "#foundation/client/rows.ts";
import { useRunningSync, useSyncState } from "#foundation/client/sync/run-sync.ts";
import { countReplaceable, discardBlocked } from "#foundation/client/sync/sync-once.ts";
import { describeSync } from "../shell/describe-sync.ts";
import { Problem } from "./Problem.tsx";

export function SyncCard() {
  const db = useLocalDb();
  const sync = useRunningSync();
  const state = useSyncState();
  const [isDiscarding, setIsDiscarding] = useState(false);
  const [hasDiscardFailed, setHasDiscardFailed] = useState(false);
  const [isReplacing, setIsReplacing] = useState(false);
  const rowCount = useLiveQuery(() => countReplaceable(db), [db]);
  const timeZone = useTimeZone();
  const [realigning, setRealigning] = useState<"no" | "running" | "done" | "failed">("no");
  const align = async (start: () => Promise<void>) => {
    setRealigning("running");
    try {
      await start();
    } catch (error) {
      console.error("没对成：", error);
      setRealigning("failed");
    }
  };
  // 对完记下来：之后平常的同步不该再让「正在重新对」冒出来
  useEffect(() => {
    if (realigning === "running" && state.phase === "idle") setRealigning("done");
  }, [realigning, state.phase]);
  const discard = async () => {
    setHasDiscardFailed(false);
    try {
      await discardBlocked(db);
      sync.restart();
    } catch (error) {
      console.error("没放弃成：", error);
      setHasDiscardFailed(true);
    }
    setIsDiscarding(false);
  };
  return (
    <section className="ds-card settings-card">
      <h2 className="ds-text-h2">同步</h2>
      <p className="settings-status">{describeSync(state, timeZone).status}</p>
      {state.phase === "failed" && state.detail && <p className="ds-text-caption">详情：{state.detail}</p>}
      {state.blocked > 0 && (
        <>
          <p className="settings-status">
            有 {state.blocked}{" "}
            条服务器不收，不会再自动传。放弃后它们先从这台设备上消失，下次同步时变回服务器上的样子。
          </p>
          {isDiscarding ? (
            <button type="button" className="ds-btn ds-btn--danger" onClick={() => void discard()}>
              确认放弃这 {state.blocked} 条
            </button>
          ) : (
            <button type="button" className="ds-btn" onClick={() => setIsDiscarding(true)}>
              放弃它们
            </button>
          )}
          {hasDiscardFailed && <Problem>没放弃成，本机的数据写不进去，再试一次</Problem>}
        </>
      )}
      {realigning === "running" && <p className="settings-status">正在重新对…</p>}
      {realigning === "done" && <p className="settings-status">对完了</p>}
      {realigning === "failed" && <Problem>没对成，本机的数据写不进去，再试一次</Problem>}
      {state.phase === "replaced" && (
        <>
          <button type="button" className="ds-btn" onClick={() => void align(sync.realign)}>
            把这台的也传上去
          </button>
          {isReplacing ? (
            <>
              {/* 「取消」占住原来按钮的位置：手快连点两下只会退回去 */}
              <button type="button" className="ds-btn" onClick={() => setIsReplacing(false)}>
                取消
              </button>
              <p className="settings-problem">
                这台设备上已经传过的 {rowCount ?? "…"} 条会清掉，服务器上没有的就找不回来了。
                {state.waiting + state.blocked > 0 && "还没传上去的会留着。"}
              </p>
              <button
                type="button"
                className="ds-btn ds-btn--danger"
                disabled={rowCount === undefined}
                onClick={() => {
                  setIsReplacing(false);
                  void align(sync.takeServerData);
                }}
              >
                确认清掉
              </button>
            </>
          ) : (
            <button type="button" className="ds-btn ds-btn--danger" onClick={() => setIsReplacing(true)}>
              用服务器上的，清掉这台的
            </button>
          )}
        </>
      )}
      {state.phase === "behind" && (
        <button type="button" className="ds-btn" onClick={() => void align(sync.realign)}>
          重新对一遍
        </button>
      )}
      {state.phase !== "behind" && state.phase !== "replaced" && (
        <button type="button" className="ds-btn" onClick={sync.restart}>
          现在同步
        </button>
      )}
    </section>
  );
}
