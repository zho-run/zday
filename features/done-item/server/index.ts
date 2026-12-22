import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import { editTimeSchema } from "#core/edit-time.ts";
import type { FeatureServer } from "#foundation/server/feature-server.ts";
import { doneItemId, doneItemTable } from "../define.ts";

/** 200 条、每条都写满，按每字 6 字节（JSON 转义）也够。 */
const MAX_BODY_BYTES = 2 * 1024 * 1024;

const itemSchema = z
  .object({
    requestId: z.string().min(1).max(150),
    title: z.string().trim().min(1).max(500),
    startedAt: editTimeSchema.nullish(),
    doneAt: editTimeSchema,
    sourceRef: z.string().max(500).nullish(),
  })
  .refine(({ startedAt, doneAt }) => !startedAt || startedAt <= doneAt, {
    path: ["startedAt"],
    message: "开始比完成还晚",
  });

const submissionSchema = z.object({
  source: z
    .string()
    .max(40)
    .regex(/^[a-z0-9-]+$/, "只许小写字母、数字、短横线"),
  items: z.array(itemSchema).max(200, "一次最多 200 条"),
});

/** 给提交的程序看：第几条、哪一项、错在哪。 */
function describeProblem({ path, message }: z.core.$ZodIssue): string {
  const [field, index, key] = path;
  if (field === "items" && typeof index === "number") {
    return `第 ${index + 1} 条的 ${String(key ?? "内容")}：${message}`;
  }
  return `${String(field ?? "请求")}：${message}`;
}

export const doneItemServer: FeatureServer = {
  id: "done-item",
  migrations: [
    `CREATE TABLE done_items (
      id TEXT PRIMARY KEY,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      title TEXT NOT NULL,
      started_at TEXT,
      done_at TEXT NOT NULL,
      source TEXT NOT NULL,
      source_ref TEXT
    )`,
  ],
  routes: (context) =>
    new Hono().post("/", bodyLimit({ maxSize: MAX_BODY_BYTES }), async (c) => {
      // 整批先校验完再写：写了一半才退回，对方不知道哪些进去了
      const submission = submissionSchema.safeParse(await c.req.json().catch(() => null));
      if (!submission.success) {
        return c.json({ error: describeProblem(submission.error.issues[0] as z.core.$ZodIssue) }, 400);
      }
      const { source, items } = submission.data;
      const results = items.map(({ requestId, title, startedAt, doneAt, sourceRef }) => {
        const isAdded = context.addOnce(doneItemTable, {
          id: doneItemId(source, requestId),
          title,
          startedAt: startedAt ?? null,
          doneAt,
          source,
          sourceRef: sourceRef ?? null,
        });
        return { requestId, result: isAdded ? "added" : "existed" };
      });
      return c.json({ results });
    }),
};
