import type { Day } from "#core/day.ts";
import type { LocalDb } from "#foundation/client/local-db.ts";
import { changeTogether, listRows, removeRow, saveRow } from "#foundation/client/rows.ts";
import { checkId, type Routine, type RoutineCheck, routineCheckTable } from "../define.ts";

/** 勾的是哪一次、算哪天做的。 */
export interface Occasion {
  slot: Day;
  doneOn: Day;
}

const rowsOfSlot = async (db: LocalDb, routine: Routine, slot: Day): Promise<RoutineCheck[]> =>
  (await listRows(db, routineCheckTable, { from: slot, to: slot })).filter(
    (check) => check.routineId === routine.id,
  );

/** 整条勾上或跳过；步骤保持原样。 */
export async function checkRoutine(
  db: LocalDb,
  routine: Routine,
  { slot, doneOn }: Occasion,
  state: RoutineCheck["state"] = "done",
  now = new Date(),
): Promise<void> {
  await saveRow(
    db,
    routineCheckTable,
    {
      id: checkId(routine.id, slot),
      routineId: routine.id,
      slot,
      stepId: null,
      state,
      doneOn,
      checkedAt: now.toISOString(),
    },
    now,
  );
}

/** 取消整条（或取消跳过）。 */
export function uncheckRoutine(db: LocalDb, routine: Routine, slot: Day, now = new Date()): Promise<void> {
  return changeTogether(db, async () => {
    const rows = await rowsOfSlot(db, routine, slot);
    const ticked = routine.steps.flatMap((step) => rows.find(({ stepId }) => stepId === step.id) ?? []);
    // 步骤全勾着的话，只删整条那一行它还是算做完
    if (ticked.length === routine.steps.length) {
      for (const { id } of ticked) await removeRow(db, routineCheckTable, id, now);
    }
    await removeRow(db, routineCheckTable, checkId(routine.id, slot), now);
  });
}

export function checkStep(
  db: LocalDb,
  routine: Routine,
  stepId: string,
  { slot, doneOn }: Occasion,
  now = new Date(),
): Promise<void> {
  return changeTogether(db, async () => {
    await saveRow(
      db,
      routineCheckTable,
      {
        id: checkId(routine.id, slot, stepId),
        routineId: routine.id,
        slot,
        stepId,
        state: "done",
        doneOn,
        checkedAt: now.toISOString(),
      },
      now,
    );
    const rows = await rowsOfSlot(db, routine, slot);
    const isAllTicked = routine.steps.every((step) => rows.some((row) => row.stepId === step.id));
    // 整条早就勾过的不重写，免得把它算哪天做的改掉
    if (isAllTicked && !rows.some((row) => row.stepId === null && row.state === "done")) {
      await checkRoutine(db, routine, { slot, doneOn }, "done", now);
    }
  });
}

export function uncheckStep(
  db: LocalDb,
  routine: Routine,
  stepId: string,
  slot: Day,
  now = new Date(),
): Promise<void> {
  return changeTogether(db, async () => {
    await removeRow(db, routineCheckTable, checkId(routine.id, slot, stepId), now);
    await removeRow(db, routineCheckTable, checkId(routine.id, slot), now);
  });
}
