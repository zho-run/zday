import { Component, type ContextType, type ReactNode } from "react";
import { isConnectionLost, recoverLocalDb } from "#foundation/client/recovery/local-db-recovery.ts";
import { reloadOncePerMinute } from "#foundation/client/recovery/reload-once.ts";
import { LocalDbContext } from "#foundation/client/rows.ts";

/** 重开之后这么快又断，说明重开救不了。 */
const RELAPSE_MS = 10_000;

/**
 * 页面画不出来时的最后一道：说清楚、给条出路，不留一片白。多半是本机的库打不开。
 * 库只是被系统关掉的，重开一次接着用，不让人看到这一页。
 */
export class CrashScreen extends Component<
  { children: ReactNode },
  { error: unknown; isReopening: boolean }
> {
  static override contextType = LocalDbContext;
  declare context: ContextType<typeof LocalDbContext>;
  override state: { error: unknown; isReopening: boolean } = { error: null, isReopening: false };
  private reopenedAt = 0;

  static getDerivedStateFromError(error: unknown) {
    return { error, isReopening: isConnectionLost(error) };
  }

  override componentDidCatch(error: unknown) {
    if (this.context && isConnectionLost(error)) void this.reopen(this.context);
  }

  private async reopen(db: NonNullable<ContextType<typeof LocalDbContext>>) {
    if (Date.now() - this.reopenedAt >= RELAPSE_MS && (await recoverLocalDb(db))) {
      this.reopenedAt = Date.now();
      // 重新画一遍，下面的查询都会重跑
      this.setState({ error: null, isReopening: false });
      return;
    }
    if (!reloadOncePerMinute()) this.setState({ isReopening: false });
  }

  override render() {
    if (this.state.error === null) return this.props.children;
    if (this.state.isReopening && this.context) {
      return (
        <p className="shell ds-text-caption" role="status">
          正在重新打开本机数据…
        </p>
      );
    }
    return (
      <div className="shell" role="alert">
        <h1 className="ds-text-h1">打不开了</h1>
        <p className="settings-status">
          多半是本机的数据库读不了：存储空间满了，或者浏览器不让这个网页存东西（比如无痕窗口）。腾出空间或换个窗口再试。
        </p>
        <p className="ds-text-caption">{String(this.state.error)}</p>
        <button type="button" className="ds-btn ds-btn--primary" onClick={() => location.reload()}>
          重新打开
        </button>
      </div>
    );
  }
}
