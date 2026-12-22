import { z } from "zod";

/** 设置页「服务器」那一块读的两样回应。两端共用，改一边另一边不会悄悄对不上。 */
export const serverVersionSchema = z.object({
  /** 正在跑的那一版（完整提交号）。本机开发时不知道。 */
  running: z.string().nullable(),
  latest: z.string().nullable(),
  /** 有一边不知道就是 null：给 false 的话，界面会说「已是最新」。 */
  updateAvailable: z.boolean().nullable(),
});
export type ServerVersion = z.infer<typeof serverVersionSchema>;

export const updateReportSchema = z.object({
  status: z.enum(["idle", "running", "succeeded", "failed"]),
  finishedAt: z.string().nullable(),
  logTail: z.string(),
});
export type UpdateReport = z.infer<typeof updateReportSchema>;
