// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, expect, test, vi } from "vitest";
import { setUpHotkey } from "#foundation/client/desktop.ts";
import type { FeatureClient } from "#foundation/client/feature-client.ts";
import { LocalDb } from "#foundation/client/local-db.ts";
import { LocalDbContext } from "#foundation/client/rows.ts";
import { RunningSyncContext, type SyncState } from "#foundation/client/sync/run-sync.ts";
import { registerHotkeyPage } from "./hotkey-window.tsx";
import { Shell } from "./Shell.tsx";

vi.mock("#foundation/client/desktop.ts", () => ({ setUpHotkey: vi.fn(async () => undefined) }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

// 用假功能：拆掉哪个功能这个文件都得照常跑
const withBar: FeatureClient = {
  id: "demo",
  pages: [{ path: "/demo/quick", title: "快记", inNav: false, Component: () => <p>小条内容</p> }],
  hotkeyPage: { path: "/demo/quick", title: "快记" },
};
const withoutBar: FeatureClient = { id: "plain" };

test("没有功能登记小条时外壳不注册热键", () => {
  registerHotkeyPage([withoutBar]);
  expect(setUpHotkey).not.toHaveBeenCalled();
  registerHotkeyPage([withoutBar, withBar]);
  expect(setUpHotkey).toHaveBeenCalledWith({ path: "/demo/quick", title: "快记" });
});

const synced: SyncState = { phase: "idle", failure: null, waiting: 0, blocked: 0, lastSyncedAt: null };
const sync = {
  getState: () => synced,
  subscribe: () => () => undefined,
  restart: () => undefined,
  realign: async () => undefined,
  takeServerData: async () => undefined,
  stop: () => undefined,
};

test("普通网页里打开小条的地址回到今天页，不把人困在里面", async () => {
  render(
    <LocalDbContext value={new LocalDb({ tables: [], name: "hotkey-window" })}>
      <RunningSyncContext value={sync}>
        <MemoryRouter initialEntries={["/demo/quick"]}>
          <Shell features={[withBar]} defines={[]} />
        </MemoryRouter>
      </RunningSyncContext>
    </LocalDbContext>,
  );
  expect(await screen.findByRole("button", { name: "复制这一天" })).toBeTruthy();
  expect(document.body.textContent).not.toContain("小条内容");
});
