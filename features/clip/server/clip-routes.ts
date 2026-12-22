import { randomUUID } from "node:crypto";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import type { FeatureServerContext } from "#foundation/server/feature-server.ts";
import { clipTable, MAX_CLIP_LENGTH } from "../define.ts";

/** 最长的一条按每字最多 6 字节（JSON 转义）也够。 */
const MAX_BODY_BYTES = 1024 * 1024;

/** 服务器自己递来的（月报）编号带这个开头。外部程序占不了，不然真的那份会被当成收过了。 */
export const DELIVERED_PREFIX = "delivered/";

const newClipSchema = z.object({
  /** 带上自己的编号，重复提交就只有一条。 */
  id: z
    .string()
    .min(1)
    .max(200)
    .refine((id) => !id.startsWith(DELIVERED_PREFIX), `不能用 ${DELIVERED_PREFIX} 开头`)
    .optional(),
  text: z
    .string()
    .max(MAX_CLIP_LENGTH)
    .refine((text) => text.trim() !== "", "不能是空的"),
  sourceLabel: z.string().min(1).max(100),
});

/** 给外部程序往随手存里写。 */
export function createClipRoutes(context: FeatureServerContext): Hono {
  const routes = new Hono();
  routes.post("/", bodyLimit({ maxSize: MAX_BODY_BYTES }), async (c) => {
    const parsed = newClipSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "格式不对", issues: parsed.error.issues }, 400);
    const { id = randomUUID(), text, sourceLabel } = parsed.data;
    const isAdded = context.addOnce(clipTable, { id, text, sourceLabel, source: "agent" });
    return c.json({ id }, isAdded ? 201 : 200);
  });
  return routes;
}
