import { useState } from "react";
import type { Day } from "#core/day.ts";
import { useLocalDb } from "#foundation/client/rows.ts";
import { Problem } from "../settings/Problem.tsx";
import { showParts } from "./hidden-parts.ts";

/** 直接打开了藏起来的页面：它没丢，给一个放回来的按钮。 */
export function HiddenNotice({ ids, today }: { ids: readonly string[]; today: Day }) {
  const db = useLocalDb();
  const [hasFailed, setHasFailed] = useState(false);
  const show = async () => {
    setHasFailed(false);
    try {
      await showParts(db, ids, today);
    } catch (error) {
      console.error("没放回来：", error);
      setHasFailed(true);
    }
  };
  return (
    <section className="ds-card settings-card">
      <h2 className="ds-text-h2">这个功能藏起来了</h2>
      <p className="settings-status">记下的东西都还在，只是先不显示。</p>
      <button type="button" className="ds-btn ds-btn--primary" onClick={() => void show()}>
        放回来
      </button>
      {hasFailed && <Problem>没放回来，再试一次</Problem>}
    </section>
  );
}
