/**
 * 各功能的定时任务。上次跑的时刻记在库里，重启不会提前跑；
 * 声明了 afterWrites 的，有东西落库后也马上跑一次。
 */
import type { Database } from "./database.ts";
import type { DeliveredText, FeatureServer, FeatureServerContext, ServerJob } from "./feature-server.ts";
import type { RowStore } from "./row-store.ts";

/** 落库后等一下再跑，连着来的合成一次。 */
const AFTER_WRITE_MS = 1_000;

export function startJobs({
  db,
  store,
  context,
  features,
}: {
  db: Database;
  store: Pick<RowStore, "onAdvance">;
  context: FeatureServerContext;
  features: readonly FeatureServer[];
}): () => void {
  const selectLastRun = db.prepare("SELECT last_run_at FROM job_runs WHERE name = ?").pluck();
  const saveLastRun = db.prepare("INSERT OR REPLACE INTO job_runs (name, last_run_at) VALUES (?, ?)");

  // 任务自己的写入也会让账本往前走，不能拿它再叫醒任务，否则转个没完
  let isJobWriting = false;
  const asJobWrite = <Result>(write: () => Result): Result => {
    isJobWriting = true;
    try {
      return write();
    } finally {
      isJobWriting = false;
    }
  };
  const jobContext: FeatureServerContext = {
    ...context,
    addOnce: (table, fields) => asJobWrite(() => context.addOnce(table, fields)),
    writeServerFields: (table, id, fields) => asJobWrite(() => context.writeServerFields(table, id, fields)),
    writeSetting: (define, value) => asJobWrite(() => context.writeSetting(define, value)),
  };

  const deliver = (delivered: DeliveredText) => {
    for (const { id, receiveText } of features) {
      try {
        asJobWrite(() => receiveText?.(jobContext, delivered));
      } catch (error) {
        console.error(`「${id}」没收下「${delivered.sourceLabel}」的文字：`, error);
      }
    }
  };

  const schedule = ({ name, everyMinutes, afterWrites, run }: ServerJob) => {
    const intervalMs = everyMinutes * 60_000;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let isRunning = false;
    let isWoken = false;

    const arm = (delayMs: number) => {
      clearTimeout(timer);
      timer = setTimeout(() => void runOnce(), delayMs);
      timer.unref();
    };
    const runOnce = async () => {
      isRunning = true;
      isWoken = false;
      try {
        saveLastRun.run(name, context.now().toISOString());
        const delivered = await run(jobContext);
        if (delivered) deliver(delivered);
      } catch (error) {
        console.error(`定时任务 ${name} 出错，下一轮再试：`, error);
      }
      isRunning = false;
      // 跑的途中又有改动的，接着补一次
      arm(isWoken ? AFTER_WRITE_MS : intervalMs);
    };

    const lastRun = selectLastRun.get(name) as string | undefined;
    const sinceLastRun = lastRun === undefined ? intervalMs : context.now().getTime() - Date.parse(lastRun);
    // 钟往回调过的话会算出负数，最多等一个间隔
    arm(Math.min(intervalMs, Math.max(0, intervalMs - sinceLastRun)));

    return {
      wake: () => {
        if (!afterWrites || isWoken) return;
        isWoken = true;
        if (!isRunning) arm(AFTER_WRITE_MS);
      },
      stop: () => clearTimeout(timer),
    };
  };

  const scheduled = features.flatMap(({ jobs = [] }) => jobs).map(schedule);
  const stopListening = store.onAdvance(() => {
    if (!isJobWriting) for (const job of scheduled) job.wake();
  });
  return () => {
    stopListening();
    for (const job of scheduled) job.stop();
  };
}
