import { useState } from "react";
import { Link } from "react-router";
import { clockOf, dayOf } from "#core/day.ts";
import type { EditTime } from "#core/edit-time.ts";
import { useNow, useTimeZone } from "#foundation/client/clock.ts";
import { type FirstSync, useFirstSync } from "#foundation/client/first-sync.ts";
import { useLocalDb, useRows } from "#foundation/client/rows.ts";
import {
  buttonCountPeriod,
  categoryTable,
  formatDuration,
  labelOf,
  latestEnding,
  minutesBetween,
  nextPunch,
  orderForButtons,
  timeEntryTable,
} from "../define.ts";
import { CategoryButtons, ColorDot, colorOf } from "./CategoryChoice.tsx";
import {
  type EntryChange,
  mergeChanges,
  punchTo,
  RECENT_COUNT,
  saveEntry,
  splitAt,
  UNDO_REFUSED,
  undoChange,
} from "./change-entries.ts";
import { SplitForm } from "./SplitForm.tsx";
import "./time.css";

const BUTTON_COUNT = 8;
/** 超过这么长的一段，多半中间换过事，先问要不要切开。 */
const LONG_MINUTES = 240;

/** 刚打完的那一下：记的是哪条、怎么退回去。切开后是两条。 */
interface Receipt {
  ids: string[];
  change: EntryChange;
}

export function PunchBlock() {
  const db = useLocalDb();
  const now = useNow();
  const timeZone = useTimeZone();
  const today = dayOf(now, timeZone);
  const period = buttonCountPeriod(today, timeZone);
  const categories = useRows(categoryTable);
  const recent = useRows(timeEntryTable, { limit: RECENT_COUNT });
  const counted = useRows(timeEntryTable, { from: period.start, to: period.end });
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [panel, setPanel] = useState<"more" | "split" | "category" | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const firstSync = useFirstSync();
  if (!categories || !recent || !counted || !firstSync) return null;

  const ordered = orderForButtons(categories, counted, period);
  const latest = latestEnding(recent);
  const next = nextPunch({ latest, now, timeZone });
  const clockFrom = (time: EditTime) =>
    `${dayOf(time, timeZone) < today ? "昨天 " : ""}${clockOf(time, timeZone)}`;

  const run = async (act: () => Promise<void>, failure: string) => {
    setNotice(null);
    try {
      await act();
    } catch (error) {
      console.error(failure, error);
      setNotice(failure);
    }
  };

  const punch = (categoryId: string) => {
    // 按下的这一刻就是封口时刻，不等界面刷新
    const pressedAt = new Date();
    setPanel(null);
    void run(async () => {
      const done = await punchTo(db, categoryId, pressedAt, timeZone);
      if (done) setReceipt({ ids: [done.id], change: done.change });
      else setNotice("刚记过");
    }, "没记上，再点一次");
  };

  if (ordered.length === 0) return <NoCategories firstSync={firstSync} />;

  // 提示里写的是库里现在的样子：在下面列表改过、在别处删掉的，这里跟着变
  const pieces = receipt?.ids.flatMap((id) => recent.filter((found) => found.id === id)) ?? [];
  const entry = pieces[0];
  const minutes = entry ? minutesBetween(entry.startAt, entry.endAt) : 0;
  const isLong = minutes > LONG_MINUTES;
  const splitButton = (
    <button
      type="button"
      className={`ds-btn ${isLong ? "ds-btn--primary" : ""}`}
      onClick={() => setPanel("split")}
    >
      切开
    </button>
  );

  return (
    <section className="ds-card time-block" aria-label="打点">
      <h2 className="ds-text-h2">打点</h2>
      <p className="time-next">
        {next
          ? `${clockFrom(next.startAt)} 到现在，${formatDuration(minutesBetween(next.startAt, next.endAt))}`
          : `${latest ? `记到 ${clockFrom(latest.endAt)} 了` : "刚记过"}，过一分钟再记`}
      </p>
      <CategoryButtons
        shown={ordered.slice(0, BUTTON_COUNT)}
        categories={categories}
        label="点一下就记"
        onPick={punch}
      />
      {ordered.length > BUTTON_COUNT && (
        <button
          type="button"
          className="ds-btn ds-btn--ghost"
          aria-expanded={panel === "more"}
          onClick={() => setPanel(panel === "more" ? null : "more")}
        >
          更多…
        </button>
      )}
      {panel === "more" && (
        <CategoryButtons
          shown={ordered.slice(BUTTON_COUNT)}
          categories={categories}
          label="更多分类"
          onPick={punch}
        />
      )}

      {notice && (
        <p className="time-notice" role="status">
          {notice}
        </p>
      )}
      {receipt && entry && (
        <div className="time-receipt">
          <p className="time-line" role="status">
            记了{" "}
            {pieces.map((piece, index) => (
              <span key={piece.id}>
                {index > 0 && "，"}
                <ColorDot color={colorOf(categories, piece.categoryId)} />{" "}
                {labelOf(categories, piece.categoryId)} ·{" "}
                {formatDuration(minutesBetween(piece.startAt, piece.endAt))}
              </span>
            ))}
          </p>
          <div className="time-actions">
            {pieces.length === 1 && isLong && splitButton}
            <button
              type="button"
              className="ds-btn"
              onClick={() =>
                void run(async () => {
                  const isUndone = await undoChange(db, receipt.change);
                  setReceipt(null);
                  setPanel(null);
                  setNotice(isUndone ? "撤销了" : UNDO_REFUSED);
                }, "没撤销成，再试一次")
              }
            >
              撤销
            </button>
            {pieces.length === 1 && (
              <>
                {!isLong && splitButton}
                <button type="button" className="ds-btn" onClick={() => setPanel("category")}>
                  改分类
                </button>
              </>
            )}
          </div>
          {panel === "category" && (
            <CategoryButtons
              shown={ordered}
              categories={categories}
              label="改成哪个分类"
              onPick={(categoryId) =>
                void run(async () => {
                  const change = await saveEntry(db, { id: entry.id, categoryId });
                  setReceipt({ ids: receipt.ids, change: mergeChanges(receipt.change, change) });
                  setPanel(null);
                }, "没改成，再试一次")
              }
            />
          )}
          {panel === "split" && (
            <SplitForm
              key={entry.id}
              entry={entry}
              categories={categories}
              timeZone={timeZone}
              onCancel={() => setPanel(null)}
              onSplit={(at, categoryIds) =>
                void run(async () => {
                  const done = await splitAt(db, entry.id, at, categoryIds);
                  if (!done) return;
                  setReceipt({ ids: done.ids, change: mergeChanges(receipt.change, done.change) });
                  setPanel(null);
                }, "没切成，再试一次")
              }
            />
          )}
        </div>
      )}
    </section>
  );
}

/** 一个能点的分类都没有时。记录还没取回来的设备上不能引导去建：建了就跟服务器上的重复。 */
function NoCategories({ firstSync }: { firstSync: FirstSync }) {
  return (
    <section className="ds-card time-block" aria-label="打点">
      {firstSync === "ready" && (
        <>
          <h2 className="ds-text-h2">先建几个分类</h2>
          <p className="time-line">建好以后，点一下分类就记下一段时间。</p>
          <Link className="ds-btn ds-btn--primary time-link-button" to="/settings#categories">
            去建分类
          </Link>
        </>
      )}
      {firstSync === "noToken" && (
        <>
          <h2 className="ds-text-h2">还没填令牌，去设置里填</h2>
          <p className="time-line">以前记过的话，填好就能取回来。</p>
          <Link className="ds-btn ds-btn--primary time-link-button" to="/settings">
            去设置
          </Link>
          <Link className="ds-btn ds-btn--ghost time-link-button" to="/settings#categories">
            只在这台设备上用，直接建分类
          </Link>
        </>
      )}
      {firstSync === "fetching" && <h2 className="ds-text-h2">正在取你的记录…</h2>}
      {firstSync === "stalled" && (
        <>
          <h2 className="ds-text-h2">还没取到你的记录</h2>
          <p className="time-line">连上服务器后会自动取。</p>
        </>
      )}
    </section>
  );
}
