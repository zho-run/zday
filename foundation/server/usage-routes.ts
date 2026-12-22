import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { type UsageReport, usageReportSchema } from "#core/sync-protocol.ts";
import type { Database } from "./database.ts";

const MAX_BODY_BYTES = 1024 * 1024;

/** 把几笔使用次数记到一台设备名下。 */
export function addUses(db: Database, device: string, counts: UsageReport["counts"]): void {
  const add = db.prepare(
    `INSERT INTO usage_days (day, part, action, device, count) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (day, part, action, device) DO UPDATE SET count = count + excluded.count`,
  );
  for (const { day, part, action, count } of counts) add.run(day, part, action, device, count);
}

/** 收设备攒下的使用次数。 */
export function createUsageRoutes({
  db,
  knownParts,
}: {
  db: Database;
  knownParts: ReadonlySet<string>;
}): Hono {
  const markBatch = db.prepare("INSERT OR IGNORE INTO usage_batches (batch_id, received_at) VALUES (?, ?)");
  const addBatch = db.transaction(({ batchId, device, counts }: UsageReport) => {
    if (markBatch.run(batchId, new Date().toISOString()).changes === 0) return;
    // 认不出的编号跳过：旧 App 会发来已经拆掉的功能，整批不收的话那台设备会永远卡在这一批上
    addUses(
      db,
      device,
      counts.filter(({ part }) => knownParts.has(part)),
    );
  });

  const routes = new Hono();
  routes.post("/", bodyLimit({ maxSize: MAX_BODY_BYTES }), async (c) => {
    const parsed = usageReportSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "格式不对", issues: parsed.error.issues }, 400);
    addBatch.immediate(parsed.data);
    return c.json({ ok: true });
  });
  return routes;
}
