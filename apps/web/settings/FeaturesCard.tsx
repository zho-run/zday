import { useState } from "react";
import type { Day } from "#core/day.ts";
import { countablesOf, type FeatureDefine } from "#core/feature-define.ts";
import { useLocalDb } from "#foundation/client/rows.ts";
import { shellParts } from "../../shared/shell-parts.ts";
import { dayLabel } from "../shell/day-links.ts";
import { type HiddenParts, hidePart, showParts } from "../shell/hidden-parts.ts";
import { Problem } from "./Problem.tsx";

interface Props {
  defines: readonly FeatureDefine[];
  hidden: HiddenParts;
  today: Day;
}

/** 固定的清单：藏起来的东西总能在这里放回来。 */
export function FeaturesCard({ defines, hidden, today }: Props) {
  const db = useLocalDb();
  const [hasFailed, setHasFailed] = useState(false);
  const toggle = async (id: string, isShown: boolean) => {
    setHasFailed(false);
    try {
      await (isShown ? showParts(db, [id], today) : hidePart(db, id, today));
    } catch (error) {
      console.error("开关没改成：", error);
      setHasFailed(true);
    }
  };

  return (
    <section className="ds-card settings-card">
      <h2 className="ds-text-h2">功能</h2>
      <p className="settings-status">关掉只是不显示，记下的东西都还在。</p>
      <ul className="features-list">
        {[...defines.flatMap(countablesOf), ...shellParts].map(({ id, name, hideWhen }) => {
          const mark = hidden[id];
          return (
            <li key={id}>
              <label className="features-row">
                <span>
                  {name}
                  <span className="ds-text-caption features-note">
                    {mark
                      ? `${dayLabel(mark.hiddenOn, today)}${mark.by === "me" ? "我" : "月报"}藏的`
                      : hideWhen === "never" && "一直显示"}
                  </span>
                </span>
                <input
                  type="checkbox"
                  checked={!mark}
                  disabled={hideWhen === "never" && !mark}
                  onChange={(event) => void toggle(id, event.target.checked)}
                />
              </label>
            </li>
          );
        })}
      </ul>
      {hasFailed && <Problem>没改成，再试一次</Problem>}
    </section>
  );
}
