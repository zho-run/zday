import { Hono } from "hono";
import { dayOf, daySchema } from "#core/day.ts";
import type { FeatureDefine } from "#core/feature-define.ts";
import type { Database } from "#foundation/server/database.ts";
import type { FeatureServerContext } from "#foundation/server/feature-server.ts";
import { addUses } from "#foundation/server/usage-routes.ts";
import { describeDay } from "../shared/describe-day.ts";
import { copyDayPart } from "../shared/shell-parts.ts";

/** 按天取材料，给 AI 用：`GET /2026-12-22`。 */
export function createDayRoutes({
  db,
  context,
  defines,
}: {
  db: Database;
  context: FeatureServerContext;
  defines: readonly FeatureDefine[];
}): Hono {
  const routes = new Hono();
  routes.get("/:day", async (c) => {
    const parsed = daySchema.safeParse(c.req.param("day"));
    if (!parsed.success) return c.json({ error: "日期要写成 2026-12-22 这样，而且得有这一天" }, 400);
    const day = parsed.data;
    const timeZone = context.timeZone();
    const now = context.now();
    const described = await describeDay(defines, { day, timeZone, now, list: context.list });
    // 记的是「哪天被取过」，不是取的哪一天
    addUses(db, "agent", [{ day: dayOf(now, timeZone), part: copyDayPart.id, action: "fetch", count: 1 }]);
    return c.json({ day, timeZone, ...described });
  });
  return routes;
}
