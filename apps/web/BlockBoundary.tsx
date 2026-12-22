import { Component, type ReactNode } from "react";
import type { Day } from "#core/day.ts";

interface Props {
  /** 换了一天就再试一次。 */
  day?: Day;
  children: ReactNode;
}
interface State {
  day: Day | undefined;
  hasFailed: boolean;
}

/** 一块画不出来只坏这一块。 */
export class BlockBoundary extends Component<Props, State> {
  override state: State = { day: this.props.day, hasFailed: false };

  static getDerivedStateFromProps({ day }: Props, state: State): State | null {
    return day === state.day ? null : { day, hasFailed: false };
  }

  static getDerivedStateFromError() {
    return { hasFailed: true };
  }

  override render() {
    if (!this.state.hasFailed) return this.props.children;
    return (
      <p role="alert" className="block-problem">
        这一块打不开了
      </p>
    );
  }
}
