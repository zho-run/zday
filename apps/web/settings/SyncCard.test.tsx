// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import type { EditTime } from "#core/edit-time.ts";
import { LocalDb } from "#foundation/client/local-db.ts";
import { LocalDbContext } from "#foundation/client/rows.ts";
import { RunningSyncContext, type SyncState } from "#foundation/client/sync/run-sync.ts";
import { SyncCard } from "./SyncCard.tsx";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const stoppedBehind: SyncState = {
  phase: "behind",
  failure: null,
  waiting: 0,
  blocked: 0,
  lastSyncedAt: null,
};

test("账本变短时给出「重新对一遍」：按下有反馈，没成能再按，对完说一声", async () => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  let state = stoppedBehind;
  const listeners = new Set<() => void>();
  const setState = (change: Partial<SyncState>) =>
    act(() => {
      state = { ...state, ...change };
      for (const listener of listeners) listener();
    });
  const realign = vi.fn(async () => undefined);
  realign.mockRejectedValueOnce(new Error("写不进去"));
  render(
    <LocalDbContext value={new LocalDb({ tables: [], name: "sync-card" })}>
      <RunningSyncContext
        value={{
          getState: () => state,
          subscribe: (listener) => {
            listeners.add(listener);
            return () => listeners.delete(listener);
          },
          restart: () => undefined,
          realign,
          takeServerData: async () => undefined,
          stop: () => undefined,
        }}
      >
        <SyncCard />
      </RunningSyncContext>
    </LocalDbContext>,
  );
  expect(screen.getByText(/两边的内容都会留下/)).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: "重新对一遍" }));
  expect((await screen.findByRole("alert")).textContent).toContain("没对成");
  fireEvent.click(screen.getByRole("button", { name: "重新对一遍" }));
  expect(screen.getByText("正在重新对…")).toBeTruthy();
  expect(realign).toHaveBeenCalledTimes(2);

  setState({ phase: "syncing" });
  expect(screen.getByText("正在重新对…")).toBeTruthy();
  setState({ phase: "idle" });
  expect(screen.getByText("对完了")).toBeTruthy();
  // 之后平常的同步不再说「正在重新对」
  setState({ phase: "syncing" });
  expect(screen.queryByText("正在重新对…")).toBeNull();
});

test("用服务器上的清本机要再确认一次：点一下就清掉的话，手滑就没了仅剩的一份", async () => {
  const db = new LocalDb({ tables: [], name: "sync-card-replaced" });
  for (const id of ["a", "b", "c"]) await db.rows.put(db.toStored("future_things", id, { id }));
  // 还没传上去的不清，不算在数里
  await db.outbox.put({
    table: "future_things",
    id: "c",
    action: "upsert",
    editedAt: "2026-12-22T08:00:00.000Z" as EditTime,
  });
  const takeServerData = vi.fn(async () => undefined);
  const state: SyncState = { ...stoppedBehind, phase: "replaced", waiting: 1 };
  render(
    <LocalDbContext value={db}>
      <RunningSyncContext
        value={{
          getState: () => state,
          subscribe: () => () => undefined,
          restart: () => undefined,
          realign: async () => undefined,
          takeServerData,
          stop: () => undefined,
        }}
      >
        <SyncCard />
      </RunningSyncContext>
    </LocalDbContext>,
  );
  const ask = () => fireEvent.click(screen.getByRole("button", { name: "用服务器上的，清掉这台的" }));
  ask();
  expect(await screen.findByText(/已经传过的 2 条会清掉.*还没传上去的会留着/)).toBeTruthy();
  expect(takeServerData).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "取消" }));
  expect(screen.queryByText(/条会清掉/)).toBeNull();
  ask();
  fireEvent.click(await screen.findByRole("button", { name: "确认清掉" }));
  expect(takeServerData).toHaveBeenCalledTimes(1);
});
