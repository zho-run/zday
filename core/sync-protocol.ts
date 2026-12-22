import { z } from "zod";
import { daySchema } from "./day.ts";
import { editTimeSchema } from "./edit-time.ts";

/** 推和拉每次最多这么多条。 */
export const PAGE_LIMIT = 500;

const tableName = z.string().min(1).max(64);
const rowId = z.string().min(1).max(200);
const seq = z.number().int().nonnegative();
const fields = z.record(z.string(), z.unknown());
/** 服务器的钟。设备之后的编辑都记成比它晚，钟慢的设备才不会改什么都输。 */
const serverTime = editTimeSchema;
/** 这个账本以前用过的编号：恢复备份会换编号。设备认得其中一个就两边合并，不清空。 */
const formerLedgerIds = z.array(z.string()).default([]);

export const pushChangeSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("upsert"), table: tableName, id: rowId, editedAt: editTimeSchema, fields }),
  z.object({ action: z.literal("delete"), table: tableName, id: rowId, editedAt: editTimeSchema }),
]);
export type PushChange = z.infer<typeof pushChangeSchema>;

export const pushRequestSchema = z.object({
  /** 同一批重发时编号不变，服务器据此原样返回上次的回执。 */
  requestId: z.string().min(8).max(100),
  changes: z.array(pushChangeSchema).min(1).max(PAGE_LIMIT),
});
export type PushRequest = z.infer<typeof pushRequestSchema>;

/** 服务器上一行现在的样子；`row` 为 null 表示已删除。 */
export const serverRowSchema = z.object({
  table: tableName,
  id: rowId,
  editedAt: editTimeSchema,
  row: fields.nullable(),
});
export type ServerRow = z.infer<typeof serverRowSchema>;

export const pushOutcomeSchema = z.object({
  table: tableName,
  id: rowId,
  /** applied 落库了；superseded 库里有更晚的编辑；rejected 没法落库。 */
  result: z.enum(["applied", "superseded", "rejected"]),
  reason: z.enum(["unknown_table", "invalid"]).optional(),
  /** 库里最终样子与来包不同时必带。 */
  current: serverRowSchema.optional(),
});
export type PushOutcome = z.infer<typeof pushOutcomeSchema>;

export const pushResponseSchema = z.object({
  ledgerId: z.string().min(1),
  formerLedgerIds,
  serverTime,
  latestSeq: seq,
  /** 这批里落库了几条。设备的读数加上它正好等于 latestSeq，说明中间没有别人的改动，不用再拉一趟。 */
  appliedCount: seq,
  outcomes: z.array(pushOutcomeSchema),
});
export type PushResponse = z.infer<typeof pushResponseSchema>;

export const pullRequestSchema = z.object({ since: seq, limit: z.number().int().min(1).max(PAGE_LIMIT) });
export type PullRequest = z.infer<typeof pullRequestSchema>;

export const pullResponseSchema = z.object({
  ledgerId: z.string().min(1),
  formerLedgerIds,
  serverTime,
  latestSeq: seq,
  nextSince: seq,
  hasMore: z.boolean(),
  rows: z.array(serverRowSchema),
});
export type PullResponse = z.infer<typeof pullResponseSchema>;

/** 实时通道里的消息：只报账本走到哪了，内容照常去拉。 */
export const ledgerNoticeSchema = z.object({ ledgerId: z.string().min(1), latestSeq: seq });
export type LedgerNotice = z.infer<typeof ledgerNoticeSchema>;

/** 使用计数一批最多这么多条。 */
export const USAGE_BATCH_LIMIT = 2000;

/** 设备攒下的使用次数。同一批重发时编号不变，服务器只算一次。 */
export const usageReportSchema = z.object({
  batchId: z.string().min(8).max(100),
  device: z.string().min(1).max(100),
  counts: z
    .array(
      z.object({
        day: daySchema,
        part: z.string().min(1).max(64),
        action: z.string().min(1).max(64),
        count: z.number().int().min(1).max(100_000),
      }),
    )
    .max(USAGE_BATCH_LIMIT),
});
export type UsageReport = z.infer<typeof usageReportSchema>;
