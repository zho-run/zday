import { dayOf } from "#core/day.ts";
import { timeZoneSetting } from "#core/settings.ts";
import type { LocalDb } from "./local-db.ts";
import { readSetting } from "./settings.ts";

/**
 * 记一笔「用了一次」，先攒在本机。只记从数据里看不出来的动作（打开、复制、搜索）。
 * 记不下不能耽误正事，所以从不报错。
 */
export async function recordUse(
  db: LocalDb,
  partId: string,
  action: string,
  now = new Date(),
): Promise<void> {
  try {
    await db.transaction("rw", db.rows, db.state, async () => {
      const day = dayOf(now, await readSetting(db, timeZoneSetting));
      const uses = (await db.readState("uses")) ?? {};
      const key = JSON.stringify([day, partId, action]);
      await db.writeState("uses", { ...uses, [key]: (uses[key] ?? 0) + 1 });
    });
  } catch (error) {
    console.warn("这次使用没记下：", error);
  }
}
