import type { FeatureServerContext, ServerJob } from "#foundation/server/feature-server.ts";
import { fetchPageTitle } from "#foundation/server/fetch-page-title.ts";
import { type Clip, clipTable, linkOf } from "../define.ts";

const BATCH_SIZE = 5;
const MAX_TRIES = 3;
/** 比任务间隔稍短，下一轮到点时一定轮得上。 */
const RETRY_AFTER_MS = 9 * 60_000;

/** 登录、验证、重设密码这类只能打开一次的链接，服务器先去读一次就作废了。名字要整个对上：`xsec_token` 这种不算。 */
const ONE_TIME_PARAMS = new Set(["token", "access_token", "code", "otp", "ticket", "auth", "secret"]);
const ONE_TIME_PATH = /(?:^|[/_-])(?:magic|verify|verification|confirm|reset|activate|invite)(?:[/_-]|$)/i;

function mayWorkOnlyOnce(link: string): boolean {
  const url = URL.parse(link);
  if (!url) return false;
  return (
    ONE_TIME_PATH.test(url.pathname) ||
    [...url.searchParams.keys()].some((name) => ONE_TIME_PARAMS.has(name.toLowerCase()))
  );
}

/** 给单独一个链接的那些补上网页标题；链接改过的重取。 */
export function createLinkTitleJob(readTitle = fetchPageTitle): ServerJob {
  // 失败几次只记在内存里，重启后重新算。连着网址一起记：改了链接就从头数
  const failures = new Map<string, { count: number; retryAt: number }>();
  const keyOf = (clip: Clip) => JSON.stringify([clip.id, clip.text]);

  const fillTitle = async (context: FeatureServerContext, clip: Clip, link: string, startedAt: number) => {
    let title: string | null = null;
    try {
      title = await readTitle(link);
    } catch (error) {
      const count = (failures.get(keyOf(clip))?.count ?? 0) + 1;
      // 网址是用户存的东西，日志里只写编号
      console.warn(`第 ${count} 次没取到 ${clip.id} 的网页标题：`, (error as Error).message);
      if (count < MAX_TRIES) {
        failures.set(keyOf(clip), { count, retryAt: startedAt + RETRY_AFTER_MS });
        return;
      }
    }
    failures.delete(keyOf(clip));
    // 取的这几秒里链接改了也不要紧：对不上的标题没人用，下一轮再取新的
    context.writeServerFields(clipTable, clip.id, { linkTitle: title, linkTitleOf: link });
  };

  return {
    name: "clip.link-title",
    everyMinutes: 10,
    afterWrites: true,
    async run(context) {
      const startedAt = context.now().getTime();
      // 新的在前。刚失败过的先让开，不然最新的几个死链接会把后面的全堵住
      const waiting = (await context.list(clipTable))
        .flatMap((clip) => {
          const link = linkOf(clip.text);
          if (link === null || clip.linkTitleOf === link || mayWorkOnlyOnce(link)) return [];
          return (failures.get(keyOf(clip))?.retryAt ?? 0) <= startedAt ? [{ clip, link }] : [];
        })
        .slice(0, BATCH_SIZE);
      await Promise.all(waiting.map(({ clip, link }) => fillTitle(context, clip, link, startedAt)));
      return null;
    },
  };
}
