import { Component, type ReactNode } from "react";
import type { Day } from "#core/day.ts";
import { isConnectionLost } from "#foundation/client/recovery/local-db-recovery.ts";

interface Props {
  /** 换了一天就再试一次。 */
  day?: Day;
  children: ReactNode;
}
interface State {
  day: Day | undefined;
  failure: { error: unknown } | null;
}

/** 一块画不出来只坏这一块。本机库掉线的往外交，由 CrashScreen 重开一次救回来。 */
export class BlockBoundary extends Component<Props, State> {
  override state: State = { day: this.props.day, failure: null };

  static getDerivedStateFromProps({ day }: Props, state: State): State | null {
    return day === state.day ? null : { day, failure: null };
  }

  static getDerivedStateFromError(error: unknown) {
    return { failure: { error } };
  }

  override render() {
    const { failure } = this.state;
    if (!failure) return this.props.children;
    if (isConnectionLost(failure.error)) throw failure.error;
    return (
      <p role="alert" className="block-problem">
        这一块打不开了
      </p>
    );
  }
}
