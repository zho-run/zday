import { Component, type ReactNode } from "react";

/** 页面画不出来时的最后一道：说清楚、给条出路，不留一片白。多半是本机的库打不开。 */
export class CrashScreen extends Component<{ children: ReactNode }, { error: unknown }> {
  override state: { error: unknown } = { error: null };

  static getDerivedStateFromError(error: unknown) {
    return { error };
  }

  override render() {
    if (this.state.error === null) return this.props.children;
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
