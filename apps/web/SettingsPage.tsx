import { type FormEvent, type ReactNode, useState } from "react";
import { readConnection, writeConnection } from "#foundation/client/connection.ts";
import { useLocalDb } from "#foundation/client/rows.ts";
import { useRunningSync, useSyncState } from "#foundation/client/sync/run-sync.ts";
import { discardBlocked } from "#foundation/client/sync/sync-once.ts";
import { describeSync } from "./describe-sync.ts";

export function SettingsPage() {
  return (
    <div className="settings">
      <SyncCard />
      <ConnectionCard />
    </div>
  );
}

function SyncCard() {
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

function Problem({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="settings-problem">
      {children}
    </p>
  );
}

function ConnectionCard() {
  const [saved] = useState(readConnection);
  const [baseUrl, setBaseUrl] = useState(saved.baseUrl);
  const [token, setToken] = useState(saved.token);
  const [hasSaveFailed, setHasSaveFailed] = useState(false);
  const save = (event: FormEvent) => {
    event.preventDefault();
    try {
      writeConnection({ baseUrl, token });
      setHasSaveFailed(false);
    } catch (error) {
      console.error("连接没存下：", error);
      setHasSaveFailed(true);
    }
  };
  return (
    <form className="ds-card settings-card" onSubmit={save}>
      <h2 className="ds-text-h2">连接</h2>
      <label className="settings-field">
        服务器地址
        <input
          className="ds-input"
          type="url"
          placeholder="空着就是打开这个网页的地方"
          value={baseUrl}
          onChange={(event) => setBaseUrl(event.target.value)}
        />
      </label>
      <label className="settings-field">
        令牌
        <input
          className="ds-input"
          type="password"
          autoComplete="off"
          value={token}
          onChange={(event) => setToken(event.target.value)}
        />
      </label>
      <button type="submit" className="ds-btn ds-btn--primary">
        保存并连接
      </button>
      {hasSaveFailed && <Problem>没存下，浏览器不让这个网页存东西</Problem>}
    </form>
  );
}
