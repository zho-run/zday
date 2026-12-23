import { useState } from "react";
import type { Day } from "#core/day.ts";
import { countablesOf, type FeatureDefine } from "#core/feature-define.ts";
import { useLocalDb } from "#foundation/client/rows.ts";
import { shellParts } from "../../shared/shell-parts.ts";
import { Problem } from "../settings/Problem.tsx";
import { type HiddenParts, showParts } from "./hidden-parts.ts";

/** 点过「知道了」的：「藏的是哪样@哪天藏的」。只记在这台设备上。 */
const SEEN_KEY = "zday-hidden-seen";

function readSeen(): string[] {
  try {
    const seen: unknown = JSON.parse(localStorage.getItem(SEEN_KEY) ?? "[]");
    return Array.isArray(seen) ? seen : [];
  } catch {
    return [];
  }
}

interface Props {
  defines: readonly FeatureDefine[];
  hidden: HiddenParts;
  today: Day;
}

/** 月报自动收起了东西：不说一声的话，人只会发现入口不见了。自己关掉的不说。 */
export function HiddenByReportLine({ defines, hidden, today }: Props) {
  const db = useLocalDb();
  const [seen, setSeen] = useState(readSeen);
  const [hasFailed, setHasFailed] = useState(false);
  const unseen = [...defines.flatMap(countablesOf), ...shellParts].flatMap(({ id, name }) => {
    const mark = hidden[id];
    const key = mark && `${id}@${mark.hiddenOn}`;
    return mark?.by === "report" && key && !seen.includes(key) ? [{ id, name, key }] : [];
  });
  if (unseen.length === 0) return null;

  const putBack = async () => {
    setHasFailed(false);
    try {
      await showParts(
        db,
        unseen.map(({ id }) => id),
        today,
      );
    } catch (error) {
      console.error("没放回来：", error);
      setHasFailed(true);
    }
  };
  const dismiss = () => {
    const next = [...seen, ...unseen.map(({ key }) => key)];
    setSeen(next);
    try {
      localStorage.setItem(SEEN_KEY, JSON.stringify(next));
    } catch (error) {
      console.warn("「知道了」没记下：", error);
    }
  };

  return (
    <section className="ds-card hidden-line">
      <p>好久没用，先收起来了：{unseen.map(({ name }) => name).join("、")}</p>
      <div className="hidden-line-actions">
        <button type="button" className="ds-btn" onClick={() => void putBack()}>
          放回来
        </button>
        <button type="button" className="ds-btn ds-btn--ghost" onClick={dismiss}>
          知道了
        </button>
      </div>
      {hasFailed && <Problem>没放回来，再试一次</Problem>}
    </section>
  );
}
