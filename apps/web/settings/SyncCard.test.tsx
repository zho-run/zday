// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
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
