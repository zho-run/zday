import type { Day } from "#core/day.ts";
import type { LocalDb } from "#foundation/client/local-db.ts";
import { changeTogether, listRows, saveRow } from "#foundation/client/rows.ts";
import {
  checkId,
  describeRhythm,
  type Rhythm,
  type Routine,
  resultsOf,
  routineCheckTable,
  routineTable,
  type Step,
  sortRoutines,
} from "../define.ts";

export interface RoutineContent {
  title: string;
  rhythm: Rhythm;
  steps: Step[];
}

export function addRoutine(db: LocalDb, content: RoutineContent, today: Day): Promise<Routine> {
  return changeTogether(db, async () => {
    const others = await listRows(db, routineTable);
    const sortOrder = Math.max(0, ...others.map((other) => other.sortOrder + 1));
    return saveRow(db, routineTable, { ...content, anchorDate: today, stoppedAt: null, sortOrder });
  });
}

/** 改名、改节奏、改步骤。只带改过的项，免得盖掉别的设备同时改的其他项。 */
export function reviseRoutine(
  db: LocalDb,
  routine: Routine,
  changes: Partial<RoutineContent>,
  today: Day,
): Promise<void> {
  return changeTogether(db, async () => {
    if (changes.steps) await keepFinished(db, routine);
    // 文字一样就是同一个节奏；没真改就不能动 anchorDate，否则漏做的记录会跟着消失
    const isNewRhythm = changes.rhythm && describeRhythm(changes.rhythm) !== describeRhythm(routine.rhythm);
    const { rhythm, ...rest } = changes;
    await saveRow(db, routineTable, {
      id: routine.id,
      ...rest,
      ...(isNewRhythm ? { rhythm, anchorDate: today } : {}),
    });
  });
}

/**
 * 两台设备各勾一半步骤做完的那些次，没有整条那一行，步骤一增删就会变回没做完。
 * 改步骤之前先把整条那一行补上。
 */
async function keepFinished(db: LocalDb, routine: Routine): Promise<void> {
  const checks = (await listRows(db, routineCheckTable)).filter((check) => check.routineId === routine.id);
  for (const { slot, doneOn } of resultsOf(routine, checks)) {
    const rows = checks.filter((check) => check.slot === slot);
    if (rows.some(({ stepId }) => stepId === null)) continue;
    await saveRow(db, routineCheckTable, {
      id: checkId(routine.id, slot),
      routineId: routine.id,
      slot,
      stepId: null,
      state: "done",
      doneOn,
      // 点的时刻用最后那一步的，不能算成今天勾的
      checkedAt: rows
        .map(({ checkedAt }) => checkedAt)
        .sort()
        .at(-1) as string,
    });
  }
}

export async function stopRoutine(db: LocalDb, routine: Routine): Promise<void> {
  await saveRow(db, routineTable, { id: routine.id, stoppedAt: new Date().toISOString() });
}

/** 从今天重新起算，一恢复就显示逾期的话等于白停。 */
export async function resumeRoutine(db: LocalDb, routine: Routine, today: Day): Promise<void> {
  await saveRow(db, routineTable, { id: routine.id, stoppedAt: null, anchorDate: today });
}

/** 在全部例行里往前（-1）或往后（1）挪一位。 */
export function moveRoutine(db: LocalDb, id: string, by: -1 | 1): Promise<void> {
  return changeTogether(db, async () => {
    const ordered = sortRoutines(await listRows(db, routineTable));
    const from = ordered.findIndex((routine) => routine.id === id);
    const [moved] = ordered.splice(from, 1);
    if (!moved) return;
    ordered.splice(from + by, 0, moved);
    for (const [sortOrder, routine] of ordered.entries()) {
      if (routine.sortOrder !== sortOrder) await saveRow(db, routineTable, { id: routine.id, sortOrder });
    }
  });
}
