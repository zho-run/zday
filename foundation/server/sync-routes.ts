import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { streamSSE } from "hono/streaming";
import { type LedgerNotice, pullRequestSchema, pushRequestSchema } from "#core/sync-protocol.ts";
import type { RowStore } from "./row-store.ts";

/** 客户端一批约一百万字，按每字最多 6 字节（JSON 转义）留足。 */
const MAX_BODY_BYTES = 8 * 1024 * 1024;
/** 客户端 45 秒没动静就当断了。 */
const HEARTBEAT_MS = 30_000;

export function createSyncRoutes(store: RowStore): Hono {
  const routes = new Hono();

  routes.post("/push", bodyLimit({ maxSize: MAX_BODY_BYTES }), async (c) => {
    const parsed = pushRequestSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "格式不对", issues: parsed.error.issues }, 400);
    return c.json(store.push(parsed.data, new Date()));
  });

  routes.post("/pull", bodyLimit({ maxSize: MAX_BODY_BYTES }), async (c) => {
    const parsed = pullRequestSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "格式不对", issues: parsed.error.issues }, 400);
    return c.json(store.pull(parsed.data.since, parsed.data.limit, new Date()));
  });

  routes.get("/stream", (c) => {
    // nginx 默认攒着再发，那样就不实时了
    c.header("X-Accel-Buffering", "no");
    return streamSSE(c, async (stream) => {
      const send = async (event: "hello" | "bump") => {
        const notice: LedgerNotice = { ledgerId: store.ledgerId, latestSeq: store.latestSeq() };
        await stream.writeSSE({ event, data: JSON.stringify(notice) });
      };
      const stopListening = store.onAdvance(() => void send("bump").catch(() => undefined));
      stream.onAbort(stopListening);
      try {
        await send("hello");
        while (!stream.aborted) {
          await stream.sleep(HEARTBEAT_MS);
          await stream.write(": ping\n\n");
        }
      } finally {
        stopListening();
      }
    });
  });

  return routes;
}
