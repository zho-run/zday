import { z } from "zod";
import { type Day, dayOf, daySchema, daysBetween } from "#core/day.ts";
import type { SettingDefine } from "#core/settings.ts";
import type { FeatureServer, ServerJob } from "#foundation/server/feature-server.ts";
import { hideUnused } from "./hide-unused.ts";
import { lastDayBefore, writeReport } from "./write-report.ts";

/** 月报第一次运行是哪天。从这天起的使用情况才算数得全。 */
export const startedOnSetting: SettingDefine<Day> = {
  key: "usage.startedOn",
  schema: daySchema,
  fallback: "",
};

/** 哪个月的月报已经判过「藏不藏」了：`YYYY-MM`。 */
export const lastReportSetting: SettingDefine<string> = {
  key: "usage.lastReport",
  schema: z.string().regex(/^\d{4}-\d{2}$/),
  fallback: "",
};

/** 一个月里不满这么多天是数得到的，就不出那个月的。 */
const MIN_DAYS = 7;

const monthlyReport: ServerJob = {
  name: "usage.monthly-report",
  everyMinutes: 360,
  async run(context) {
    const today = dayOf(context.now(), context.timeZone());
    if (!context.readSetting(startedOnSetting)) context.writeSetting(startedOnSetting, today);
    const startedOn = context.readSetting(startedOnSetting);
    const lastDay = lastDayBefore(today.slice(0, 7));
    const month = lastDay.slice(0, 7);
    const firstDay = startedOn > `${month}-01` ? startedOn : `${month}-01`;
    if (daysBetween(firstDay, lastDay) + 1 < MIN_DAYS) return null;
    // 藏只判一次：再判会把用户刚放回来的又藏掉
    if (context.readSetting(lastReportSetting) !== month) {
      await hideUnused(context, today, startedOn);
      context.writeSetting(lastReportSetting, month);
    }
    // 整个月里每次都交出同一个编号的这一份，收的一方只收一次。
    // 这样哪次没递到（断电、存不进），下一次自己补上，不用另记「递到没有」
    return {
      id: `usage-report-${month}`,
      text: await writeReport(context, month, today, startedOn),
      sourceLabel: "zday 月报",
    };
  },
};

export const usageServer: FeatureServer = { id: "usage", migrations: [], jobs: [monthlyReport] };
