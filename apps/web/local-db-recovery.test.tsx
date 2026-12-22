// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { act, cleanup, render, screen } from "@testing-library/react";
import { liveQuery } from "dexie";
import { useLiveQuery } from "dexie-react-hooks";
import { forceCloseDatabase } from "fake-indexeddb";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { DB_TIMEOUT_MS, LocalDb } from "#foundation/client/local-db.ts";
import { watchLocalDb } from "#foundation/client/recovery/local-db-recovery.ts";
import { reloadOncePerMinute } from "#foundation/client/recovery/reload-once.ts";
import { LocalDbContext } from "#foundation/client/rows.ts";
import { RunningSyncContext } from "#foundation/client/sync/run-sync.ts";
import { BlockBoundary } from "./BlockBoundary.tsx";
import { CrashScreen } from "./CrashScreen.tsx";
import { Shell } from "./Shell.tsx";

const reload = vi.fn();
let dbCount = 0;
let db: LocalDb;
let stop: (() => void) | undefined;

beforeEach(() => {
  db = new LocalDb({ tables: [], name: `recovery-${++dbCount}` });
  vi.stubGlobal("location", { reload });
  reload.mockClear();
  sessionStorage.clear();
});
afterEach(() => {
  cleanup();
  stop?.();
  vi.useRealTimers();
});

const lost = () => new DOMException("Connection to Indexed Database server lost", "UnknownError");
function List({ querier }: { querier: () => Promise<string> }) {
  return <p>{useLiveQuery(querier, [querier])}</p>;
}
const inCrashScreen = (querier: () => Promise<string>) => {
  render(
    <LocalDbContext value={db}>
      <CrashScreen>
        <List querier={querier} />
      </CrashScreen>
    </LocalDbContext>,
  );
};

test("打开一直没下文：页面说清楚，不是一直空着", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(indexedDB, "open").mockReturnValue({} as IDBOpenDBRequest);
  const sync = {
    getState: () => state,
    subscribe: () => () => undefined,
    restart: () => undefined,
    realign: async () => undefined,
    takeServerData: async () => undefined,
    stop: () => undefined,
  };
  const state = { phase: "idle", failure: null, waiting: 0, blocked: 0, lastSyncedAt: null } as const;
  render(
    <LocalDbContext value={db}>
      <RunningSyncContext value={sync}>
        <MemoryRouter>
          <CrashScreen>
            <Shell features={[]} defines={[]} />
          </CrashScreen>
        </MemoryRouter>
      </RunningSyncContext>
    </LocalDbContext>,
  );
  expect(screen.queryByRole("alert")).toBeNull();
  await act(() => vi.advanceTimersByTimeAsync(DB_TIMEOUT_MS));
  expect(screen.getByRole("alert").textContent).toContain("一直没打开");
});

test("系统关掉库时停在半路的查询会重新跑，不是一直停在旧样子", async () => {
  stop = watchLocalDb(db);
  await db.open();
  const seen = vi.fn();
  // 关库那一刻在跑的查询就是这样收场：Dexie 不报给订阅者，也不自己重跑
  const querier = vi
    .fn()
    .mockRejectedValueOnce(new DOMException("Database has been closed", "AbortError"))
    .mockImplementation(() => db.state.count());
  const subscription = liveQuery(querier).subscribe(seen);
  await vi.waitFor(() => expect(querier).toHaveBeenCalledTimes(1));
  expect(seen).not.toHaveBeenCalled();
  forceCloseDatabase(db.backendDB() as never);
  await vi.waitFor(() => expect(seen).toHaveBeenCalled());
  subscription.unsubscribe();
});

test("查到一半连接丢了：重开后接着显示，不让人看到崩溃页", async () => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  const querier = vi.fn().mockRejectedValueOnce(lost()).mockResolvedValue("列表内容");
  inCrashScreen(querier);
  expect(await screen.findByText("列表内容")).toBeTruthy();
  expect(screen.queryByRole("alert")).toBeNull();
  expect(reload).not.toHaveBeenCalled();
});

test("今天页某一块查到一半连接丢了：照样重开，不停在「这一块打不开了」", async () => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  const querier = vi.fn().mockRejectedValueOnce(lost()).mockResolvedValue("列表内容");
  render(
    <LocalDbContext value={db}>
      <CrashScreen>
        <BlockBoundary>
          <List querier={querier} />
        </BlockBoundary>
      </CrashScreen>
    </LocalDbContext>,
  );
  expect(await screen.findByText("列表内容")).toBeTruthy();
});

test("重开完马上又丢：重新载入一次，不在原地来回转圈", async () => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  const querier = vi.fn().mockImplementation(async () => {
    throw lost();
  });
  inCrashScreen(querier);
  await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
  expect(querier).toHaveBeenCalledTimes(2);
});

test("回到前台发现重开也读不出来：重载，一分钟内不重复", async () => {
  stop = watchLocalDb(db);
  await db.open();
  const open = vi.spyOn(db, "open").mockImplementation(() => {
    throw lost();
  });
  document.dispatchEvent(new Event("visibilitychange"));
  await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
  open.mockClear();
  document.dispatchEvent(new Event("visibilitychange"));
  await vi.waitFor(() => expect(open).toHaveBeenCalledTimes(2));
  expect(reload).toHaveBeenCalledTimes(1);
});

test("框里有没存的字时不重载，免得字丢了", () => {
  const field = document.createElement("textarea");
  document.body.append(field);
  field.focus();
  field.value = "写了一半";
  expect(reloadOncePerMinute()).toBe(false);
  expect(reload).not.toHaveBeenCalled();
  field.value = "";
  expect(reloadOncePerMinute()).toBe(true);
  field.remove();
});
