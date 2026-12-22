import { useState } from "react";
import { useLocalDb } from "#foundation/client/rows.ts";
import { useRunningSync, useSyncState } from "#foundation/client/sync/run-sync.ts";
import { discardBlocked } from "#foundation/client/sync/sync-once.ts";
import { describeSync } from "../describe-sync.ts";
import { Problem } from "./Problem.tsx";

export function SyncCard() {
  const db = useLocalDb();
  const sync = useRunningSync();
  const state = useSyncState();
  const [isDiscarding, setIsDiscarding] = useState(false);
  const [hasDiscardFailed, setHasDiscardFailed] = useState(false);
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
      <p className="settings-status">{describeSync(state).status}</p>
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
      <button type="button" className="ds-btn" onClick={sync.restart}>
        现在同步
      </button>
    </section>
  );
}
