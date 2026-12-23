import { useEffect, useRef, useState } from "react";
import { Link, Navigate, useNavigate, useParams } from "react-router";
import { addDays, type Day, daySchema } from "#core/day.ts";
import type { FeatureDefine } from "#core/feature-define.ts";
import { copyText } from "#foundation/client/copy-text.ts";
import type { FeatureClient } from "#foundation/client/feature-client.ts";
import { recordUse } from "#foundation/client/record-use.ts";
import { createRowReader, useLocalDb } from "#foundation/client/rows.ts";
import { describeDay, weekdayName } from "../../shared/describe-day.ts";
import { copyDayPart, searchPart } from "../../shared/shell-parts.ts";
import { BlockBoundary } from "../shell/BlockBoundary.tsx";
import { dayLabel, dayPath } from "../shell/day-links.ts";
import { HiddenByReportLine } from "../shell/HiddenByReportLine.tsx";
import { type HiddenParts, isHidden } from "../shell/hidden-parts.ts";

const COPIED_SHOWN_MS = 1500;
/** 手打年份时会先报「0002 年」这种半截日期，早于这天的不理。 */
const EARLIEST_DAY = "2000-01-01";

interface Props {
  features: readonly FeatureClient[];
  defines: readonly FeatureDefine[];
  hidden: HiddenParts;
  today: Day;
  timeZone: string;
}

/** 某一天：地址是「/」就跟着今天走，是「/day/某天」就停在那天。每一块由功能提供。 */
export function DayPage({ features, defines, hidden, today, timeZone }: Props) {
  const pinned = useParams().day;
  if (pinned !== undefined && (!daySchema.safeParse(pinned).success || pinned >= today)) {
    return <Navigate to="/" replace />;
  }
  const day = pinned ?? today;
  const blocks = features
    .filter(({ id }) => !isHidden(hidden, id))
    .flatMap(({ id, dayBlocks = [] }) =>
      dayBlocks.map((block, index) => ({ ...block, key: `${id}:${index}` })),
    )
    .filter(({ todayOnly }) => day === today || !todayOnly)
    .sort((a, b) => a.order - b.order);

  return (
    <div className="day">
      <header className="day-top">
        <DaySwitch day={day} today={today} />
        <div className="day-actions">
          {!isHidden(hidden, searchPart.id) && (
            <Link to="/search" className="ds-btn ds-btn--ghost">
              搜索
            </Link>
          )}
          {!isHidden(hidden, copyDayPart.id) && (
            <CopyDayButton defines={defines} day={day} timeZone={timeZone} />
          )}
        </div>
      </header>
      {day === today && <HiddenByReportLine defines={defines} hidden={hidden} today={today} />}
      {/* 自己翻到别的天，各块重新来过；跟着今天跨过半夜时不重建，打到一半的字才不会丢 */}
      <div key={pinned ?? "today"} className="day-blocks">
        {blocks.map(({ key, Component }) => (
          <BlockBoundary key={key} day={day}>
            <Component day={day} />
          </BlockBoundary>
        ))}
      </div>
    </div>
  );
}

function DaySwitch({ day, today }: { day: Day; today: Day }) {
  const navigate = useNavigate();
  const picker = useRef<HTMLInputElement>(null);
  // 日历弹窗里换个月份也会报「改了」，这时输入框不能重建（弹窗会关掉），只把值对齐
  useEffect(() => {
    if (picker.current) picker.current.value = day;
  }, [day]);
  const pick = (picked: string) => {
    // 以后的日子这里不用拦：日历里选不了，真进了地址也会回到今天
    if (picked >= EARLIEST_DAY) navigate(dayPath(picked, today));
  };

  return (
    <div className="day-switch">
      <Link className="ds-btn ds-btn--ghost day-step" to={`/day/${addDays(day, -1)}`} aria-label="前一天">
        ‹
      </Link>
      <label className="day-name">
        <span>
          {dayLabel(day, today)} {weekdayName(day)}
        </span>
        {/* 看不见的原生日期框盖在文字上：点文字弹系统自带的日历 */}
        <input
          ref={picker}
          type="date"
          className="day-picker"
          aria-label="选日期"
          defaultValue={day}
          max={today}
          onClick={(event) => {
            // 电脑浏览器点在框中间不会自己弹；不支持的浏览器照它原来的样子
            try {
              event.currentTarget.showPicker();
            } catch {}
          }}
          onChange={(event) => pick(event.target.value)}
        />
      </label>
      {day === today ? (
        <button type="button" className="ds-btn ds-btn--ghost day-step" aria-label="后一天" disabled>
          ›
        </button>
      ) : (
        <Link
          className="ds-btn ds-btn--ghost day-step"
          to={dayPath(addDays(day, 1), today)}
          aria-label="后一天"
        >
          ›
        </Link>
      )}
    </div>
  );
}

function CopyDayButton({
  defines,
  day,
  timeZone,
}: {
  defines: readonly FeatureDefine[];
  day: Day;
  timeZone: string;
}) {
  const db = useLocalDb();
  const [result, setResult] = useState<{ day: Day; text: string } | null>(null);
  const resultTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const copy = async () => {
    let isCopied = false;
    try {
      const context = { ...createRowReader(db), day, timeZone, now: new Date() };
      isCopied = await copyWhenReady(describeDay(defines, context).then(({ markdown }) => markdown));
    } catch (error) {
      console.error("这一天没复制成：", error);
    }
    if (isCopied) void recordUse(db, copyDayPart.id, "copy");
    setResult({ day, text: isCopied ? "已复制" : "复制不了" });
    clearTimeout(resultTimer.current);
    resultTimer.current = setTimeout(() => setResult(null), COPIED_SHOWN_MS);
  };

  return (
    <button type="button" className="ds-btn" onClick={() => void copy()}>
      {result?.day === day ? result.text : "复制这一天"}
    </button>
  );
}

/**
 * 内容要读完本机库才拼得出来。iPhone 上等读完再写剪贴板会被拒绝（那时已经不算「点了一下」），
 * 所以点的当下就发起写入，内容随后给。
 */
async function copyWhenReady(text: Promise<string>): Promise<boolean> {
  if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
    try {
      const blob = text.then((value) => new Blob([value], { type: "text/plain" }));
      await navigator.clipboard.write([new ClipboardItem({ "text/plain": blob })]);
      return true;
    } catch (error) {
      console.warn("换老办法复制：", error);
    }
  }
  return copyText(await text);
}
