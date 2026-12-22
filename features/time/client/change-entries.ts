import { type EditTime, latestTime } from "#core/edit-time.ts";
import type { Period } from "#core/feature-define.ts";
import type { LocalDb } from "#foundation/client/local-db.ts";
import { newId } from "#foundation/client/new-id.ts";
import { changeTogether, createRowReader, listRows, removeRow, saveRow } from "#foundation/client/rows.ts";
import {
  earliestTime,
  latestEnding,
  listEntriesBetween,
  nextPunch,
  periodOf,
  splitEntry,
  type TimeEntry,
  timeEntryTable,
} from "../define.ts";

/** 求「上一条」时看最近开始的几条：结束最晚的一定在里面。 */
export const RECENT_COUNT = 10;

/** 一次改动动过什么，撤销时照着改回去。 */
export interface EntryChange {
  /** 被改、被裁、被删掉的行原来的样子，直接改的那条排最前。 */
  before: TimeEntry[];
  /** 这次多出来的行，含裁开后多出的后一段。 */
  addedIds: string[];
  /** 动过的行改完后的样子（删掉的不在里面）。撤销前靠它认出后来又改过。 */
  after: TimeEntry[];
}

const coverAll = (periods: readonly Period[]): Period => ({
  start: earliestTime(...periods.map(({ start }) => start)),
  end: latestTime(...periods.map(({ end }) => end)),
});

/** 做一次改动，顺带记下受牵连的全部行（自己和让位的邻行）。 */
function recordChange(
  db: LocalDb,
  id: string,
  fields: Partial<TimeEntry>,
  change: () => Promise<unknown>,
): Promise<EntryChange> {
  return changeTogether(db, async () => {
    const reader = createRowReader(db);
    const old = (await db.rows.get([timeEntryTable.name, id]))?.row as TimeEntry | undefined;
    const target = coverAll(
      [old, { ...old, ...fields }].flatMap((entry) => (entry ? [periodOf(entry as TimeEntry)] : [])),
    );
    // 邻行裁开后的后一段会超出要写的范围，所以先按邻行把范围撑开
    const touched = await listEntriesBetween(reader, target);
    const window = coverAll([target, ...touched.map(periodOf)]);
    const before = await listEntriesBetween(reader, window);
    await change();
    const after = new Map((await listEntriesBetween(reader, window)).map((entry) => [entry.id, entry]));
    const changed = before.filter((entry) => {
      const now = after.get(entry.id);
      return (
        !now ||
        now.updatedAt !== entry.updatedAt ||
        now.startAt !== entry.startAt ||
        now.endAt !== entry.endAt
      );
    });
    const had = new Set(before.map((entry) => entry.id));
    const touchedIds = new Set(changed.map((entry) => entry.id));
    return {
      before: [...changed.filter((entry) => entry.id === id), ...changed.filter((entry) => entry.id !== id)],
      addedIds: [...after.keys()].filter((addedId) => !had.has(addedId)),
      after: [...after.values()].filter((entry) => !had.has(entry.id) || touchedIds.has(entry.id)),
    };
  });
}

/**
 * 撤销：先删多出来的，再把原样写回去。写回算一次新的编辑，别的设备跟着撤。
 * 这几条后来又改过，或那段时间又记了别的，就不撤、返回 false：写回去会把后来的盖掉。
 */
export function undoChange(db: LocalDb, { before, addedIds, after }: EntryChange): Promise<boolean> {
  return changeTogether(db, async () => {
    const own = new Set([...addedIds, ...before.map(({ id }) => id)]);
    for (const id of own) {
      const current = (await db.rows.get([timeEntryTable.name, id]))?.row as TimeEntry | undefined;
      if (
        !isSameEntry(
          current,
          after.find((entry) => entry.id === id),
        )
      )
        return false;
    }
    for (const entry of before) {
      const nowThere = await listEntriesBetween(createRowReader(db), periodOf(entry));
      if (nowThere.some(({ id }) => !own.has(id))) return false;
    }
    for (const id of addedIds) await removeRow(db, timeEntryTable, id);
    // 直接改过的那条排最前，先让它缩回原处；顺序反了，别的行写回时会跟它撞上又被裁。
    // 上传也按这个先后，服务器上才不会多切出一段
    for (const entry of before) await saveRow(db, timeEntryTable, entry);
    return true;
  });
}

// 不比编辑时刻：上传时服务器可能把它截早了
const isSameEntry = (one: TimeEntry | undefined, other: TimeEntry | undefined): boolean =>
  one?.startAt === other?.startAt &&
  one?.endAt === other?.endAt &&
  one?.categoryId === other?.categoryId &&
  one?.note === other?.note;

export const UNDO_REFUSED = "这段时间后来又改过，撤销会盖掉后来的，所以没撤";

/** 同一条提示里接着做的改动并进来，撤销时一起退回最开始。 */
export function mergeChanges(first: EntryChange, next: EntryChange): EntryChange {
  const known = new Set([...first.addedIds, ...first.before.map(({ id }) => id)]);
  return {
    before: [...first.before, ...next.before.filter(({ id }) => !known.has(id))],
    addedIds: [...new Set([...first.addedIds, ...next.addedIds])],
    after: [
      ...first.after.filter(({ id }) => ![...next.before, ...next.after].some((entry) => entry.id === id)),
      ...next.after,
    ],
  };
}

export function saveEntry(db: LocalDb, fields: Partial<TimeEntry> & { id: string }): Promise<EntryChange> {
  return recordChange(db, fields.id, fields, () => saveRow(db, timeEntryTable, fields));
}

export function removeEntry(db: LocalDb, id: string): Promise<EntryChange> {
  return recordChange(db, id, {}, () => removeRow(db, timeEntryTable, id));
}

/**
 * 点一下分类（或热键小条里选一个）：从上次记到 pressedAt。刚记过返回 null。
 * 读「上一条」和写入在同一个事务里，连点两下时第二下看得到第一下写的。
 */
export function punchTo(
  db: LocalDb,
  categoryId: string,
  pressedAt: Date,
  timeZone: string,
  via: "punch" | "hotkey",
): Promise<{ id: string; change: EntryChange } | null> {
  return changeTogether(db, async () => {
    const latest = latestEnding(await listRows(db, timeEntryTable, { limit: RECENT_COUNT }));
    const span = nextPunch({ latest, now: pressedAt, timeZone });
    if (!span) return null;
    const id = newId();
    const fields = { id, categoryId, ...span, note: null, via };
    return { id, change: await saveEntry(db, fields) };
  });
}

/** 把一条在 at 处切成两段，各归一个分类。照库里现在的起止切：打完之后它可能又被改过。 */
export function splitAt(
  db: LocalDb,
  id: string,
  at: EditTime,
  [firstCategoryId, secondCategoryId]: readonly [string, string],
): Promise<{ ids: string[]; change: EntryChange } | null> {
  return changeTogether(db, async () => {
    const entry = (await db.rows.get([timeEntryTable.name, id]))?.row as TimeEntry | undefined;
    const parts = entry && splitEntry(entry, at);
    if (!parts) return null;
    const secondId = newId();
    const change = await recordChange(db, id, {}, async () => {
      await saveRow(db, timeEntryTable, { ...parts.first, categoryId: firstCategoryId });
      await saveRow(db, timeEntryTable, { ...parts.second, id: secondId, categoryId: secondCategoryId });
    });
    return { ids: [id, secondId], change };
  });
}
