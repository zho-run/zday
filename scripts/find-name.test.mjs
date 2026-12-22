import { expect, test } from "vitest";
import { findName } from "./find-name.mjs";

const RETIRED = ["task", "quick note", "track"];

test("驼峰、下划线、短横线、复数写法都算同一个名字", () => {
  for (const text of [
    "createTask()",
    "task_id",
    "open-tasks",
    "TASKS",
    "class QuickNotesPage",
    "quick_note",
  ]) {
    expect(findName(text, RETIRED), text).toBeDefined();
  }
});

test("只是字母碰巧连在一起的不算", () => {
  for (const text of ["queueMicrotask(run)", "multitasking", "backtracking", "quickly_noted"]) {
    expect(findName(text, RETIRED), text).toBeUndefined();
  }
});
