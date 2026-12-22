// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { LocalDb } from "#foundation/client/local-db.ts";
import { LocalDbContext, listRows } from "#foundation/client/rows.ts";
import { type Rhythm, routineCheckTable, routineDefine, routineTable } from "../define.ts";
import { checkRoutine } from "./check-routine.ts";
import { addRoutine } from "./edit-routine.ts";
import { routineClient } from "./index.ts";
import { RoutineBlock } from "./RoutineBlock.tsx";

/** 上海时间 2026-12-23 周三上午 10 点。 */
const TODAY = "2026-12-23";
let dbCount = 0;
let db: LocalDb;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime("2026-12-23T02:00:00.000Z");
  dbCount += 1;
  db = new LocalDb({ tables: routineDefine.tables, name: `routine-ui-${dbCount}` });
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.useRealTimers();
});

const open = (address = "/", day = TODAY) =>
  render(
    <LocalDbContext value={db}>
      <MemoryRouter initialEntries={[address]}>
        <Routes>
          <Route path="/" element={<RoutineBlock day={day} />} />
          {routineClient.pages?.map(({ path, Component }) => (
            <Route key={path} path={path} element={<Component />} />
          ))}
        </Routes>
      </MemoryRouter>
    </LocalDbContext>,
  );
const add = (title: string, rhythm: Rhythm = { kind: "days", every: 1 }, anchorDate = TODAY, steps = 0) =>
  addRoutine(
    db,
    { title, rhythm, steps: Array.from({ length: steps }, (_, i) => ({ id: `s${i}`, title: `步${i + 1}` })) },
    anchorDate,
  );
const checks = async () =>
  (await listRows(db, routineCheckTable)).map(({ slot, doneOn, stepId, state }) => ({
    slot,
    doneOn,
    stepId,
    state,
  }));
const click = async (role: "button" | "checkbox" | "link", name: string | RegExp) =>
  userEvent.click(await screen.findByRole(role, { name }));

test("一条例行都没有时给一句说明和加一条，不是空白；加完看得到下次哪天", async () => {
  open();
  await screen.findByText(/到日子会列出来/);
  await click("link", "加一条");
  await userEvent.type(screen.getByLabelText("名字"), "例行甲");
  await userEvent.selectOptions(screen.getByLabelText("多久一次"), "weeks");
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "加上" }).disabled).toBe(true);
  await click("button", "周一");
  await click("button", "加一步");
  await click("button", "加一步");
  await userEvent.type(screen.getByLabelText("第 2 步"), "浇水");
  await click("button", "加上");
  await screen.findByText("每周一 · 下次 12月28日 周一");
  const [saved] = await listRows(db, routineTable);
  expect(saved).toMatchObject({ anchorDate: TODAY, steps: [{ title: "浇水" }] });
});

test("勾掉的留在下面能取消；步骤勾齐整条自动完成", async () => {
  await add("例行甲", undefined, TODAY, 2);
  open();
  const due = () => within(screen.getByRole("list", { name: "要做的" }));
  await click("button", /例行甲/);
  await userEvent.click(due().getByRole("checkbox", { name: "步1" }));
  await screen.findByText(/1\/2 步 · 每天/);
  await userEvent.click(due().getByRole("checkbox", { name: "步2" }));
  const over = await screen.findByRole("list", { name: "今天弄完的" });
  await userEvent.click(within(over).getByRole("checkbox", { name: "例行甲" }));
  await waitFor(() => expect(screen.queryByRole("list", { name: "今天弄完的" })).toBeNull());
  expect(await checks()).toEqual([]);
});

test("跳过的记成跳过，能取消", async () => {
  await add("例行甲");
  open();
  await click("button", /例行甲/);
  await click("button", "这次跳过");
  await screen.findByText("跳过了");
  expect(await checks()).toMatchObject([{ state: "skipped", doneOn: TODAY }]);
  await click("button", "取消跳过");
  await waitFor(() => expect(screen.getByRole("list", { name: "要做的" }).children).toHaveLength(1));
  expect(await checks()).toEqual([]);
});

test("补昨天的记在昨天头上，今天那条还在；点错了能取消", async () => {
  await add("例行甲", undefined, "2026-12-01");
  open();
  await click("button", "昨天还有 1 项没勾 · 补");
  const yesterday = () => within(screen.getByRole("list", { name: "补昨天的" }));
  await userEvent.click(yesterday().getByRole("checkbox", { name: "例行甲" }));
  await screen.findByRole("button", { name: "昨天的补完了 · 收起" });
  expect(await checks()).toMatchObject([{ slot: "2026-12-22", doneOn: "2026-12-22" }]);
  expect(within(screen.getByRole("list", { name: "要做的" })).getByRole("checkbox")).toBeTruthy();
  expect(screen.queryByRole("list", { name: "今天弄完的" })).toBeNull();
  await userEvent.click(yesterday().getByRole("checkbox", { name: "例行甲" }));
  await screen.findByRole("button", { name: /昨天还有 1 项/ });
});

test("翻到过去：列出那天做了的和漏了的，不给打勾框", async () => {
  const done = await add("例行甲", undefined, "2026-12-01");
  await add("例行乙", undefined, "2026-12-01");
  await checkRoutine(db, done, { slot: "2026-12-20", doneOn: "2026-12-20" });
  open("/", "2026-12-20");
  const rows = await screen.findAllByRole("listitem");
  expect(rows.map((row) => row.textContent)).toEqual(["✓例行甲做了", "✕例行乙没做"]);
  expect(screen.queryByRole("checkbox")).toBeNull();
});

test("历史里点哪天补哪天，再点取消；起算日以前的不说没做", async () => {
  const { id } = await add("例行甲", undefined, "2026-12-21");
  open(`/routine/${id}`);
  await screen.findByRole("button", { name: "12月20日，不用做" });
  await click("button", "12月21日，没做");
  await click("button", "12月21日，做了");
  await screen.findByRole("button", { name: "12月21日，没做" });
  expect(screen.getByRole("button", { name: "12月23日，今天该做" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: /12月24日/ })).toBeNull();
});

test("晚一天做的那次记在应做日那格；点实际做的那天不会记出第二条", async () => {
  const routine = await add("例行甲", { kind: "weeks", every: 1, weekdays: [1] }, "2026-12-01");
  await checkRoutine(db, routine, { slot: "2026-12-21", doneOn: "2026-12-22" });
  open(`/routine/${routine.id}`);
  await screen.findByRole("button", { name: "12月21日，做了（12月22日做的）" });
  await click("button", "12月22日，不用做，这天做的记在12月21日那一格");
  expect((await screen.findByRole("status")).textContent).toContain("12月21日那一格");
  expect(await checks()).toHaveLength(1);
});

test("做完再算的，点原定的那天不会把晚做的记录盖掉", async () => {
  const routine = await add("例行甲", { kind: "afterDone", days: 7 }, "2026-12-01");
  await checkRoutine(db, routine, { slot: "2026-12-08", doneOn: "2026-12-12" });
  open(`/routine/${routine.id}`);
  await screen.findByRole("button", { name: "12月12日，做了" });
  await click("button", "12月8日，不用做，这一次记在12月12日那一格");
  expect(await checks()).toMatchObject([{ slot: "2026-12-08", doneOn: "2026-12-12" }]);
  expect(screen.queryByRole("button", { name: /没做/ })).toBeNull();
});

test("改了多久一次并保存，从今天起算；停用后恢复也是", async () => {
  const { id } = await add("例行甲", undefined, "2026-12-01");
  open(`/routine/${id}`);
  const saved = async () => (await listRows(db, routineTable))[0];
  const every = await screen.findByLabelText("隔几天");
  fireEvent.change(every, { target: { value: "" } });
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "保存" }).disabled).toBe(true);
  fireEvent.change(every, { target: { value: "3" } });
  await click("button", "保存");
  await screen.findByText("改好了");
  expect(await saved()).toMatchObject({ rhythm: { kind: "days", every: 3 }, anchorDate: TODAY });

  vi.setSystemTime("2026-12-24T02:00:00.000Z");
  await click("button", "停用");
  await screen.findByText(/停用中，不会出现/);
  vi.setSystemTime("2026-12-29T02:00:00.000Z");
  document.dispatchEvent(new Event("visibilitychange"));
  await click("button", "恢复");
  await screen.findByText("每 3 天 · 今天该做");
  expect(await saved()).toMatchObject({ stoppedAt: null, anchorDate: "2026-12-29" });
});

test("全部例行里停用的也在，点得进去", async () => {
  const { id } = await add("例行甲");
  await db.rows
    .where("[table+id]")
    .equals(["routines", id])
    .modify((stored) => {
      stored.row.stoppedAt = "2026-12-23T01:00:00.000Z";
    });
  open("/routine");
  await screen.findByText("每天 · 停用中");
  await click("link", /例行甲/);
  await screen.findByRole("heading", { name: "例行甲" });
});

test("加例行填到一半离开再回来还在；加上或取消以后清掉", async () => {
  const name = () => screen.getByLabelText<HTMLInputElement>("名字");
  open("/routine/new");
  fireEvent.change(name(), { target: { value: "浇花" } });
  fireEvent.click(screen.getByRole("button", { name: "加一步" }));
  fireEvent.change(screen.getByLabelText("第 1 步"), { target: { value: "接水" } });
  cleanup();
  open("/routine/new");
  expect(name().value).toBe("浇花");
  expect(screen.getByLabelText<HTMLInputElement>("第 1 步").value).toBe("接水");
  fireEvent.click(screen.getByRole("button", { name: "取消" }));
  cleanup();
  open("/routine/new");
  expect(name().value).toBe("");
  fireEvent.change(name(), { target: { value: "浇花" } });
  fireEvent.click(screen.getByRole("button", { name: "加上" }));
  await waitFor(async () => expect(await listRows(db, routineTable)).toHaveLength(1));
  cleanup();
  open("/routine/new");
  expect(name().value).toBe("");
});
