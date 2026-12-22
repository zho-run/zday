// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { cleanup, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, expect, test } from "vitest";
import type { FeatureClient } from "#foundation/client/feature-client.ts";
import { LocalDb } from "#foundation/client/local-db.ts";
import { LocalDbContext } from "#foundation/client/rows.ts";
import { RunningSyncContext, type SyncState } from "#foundation/client/sync/run-sync.ts";
import { featureClients } from "#registry/client.ts";
import { featureDefines } from "#registry/define.ts";
import { Shell } from "./Shell.tsx";

afterEach(cleanup);

const open = (features: readonly FeatureClient[], state: Partial<SyncState> = {}) => {
  const db = new LocalDb({ tables: featureDefines.flatMap(({ tables }) => tables), name: "shell" });
  const full: SyncState = { phase: "idle", waiting: 0, blocked: 0, lastSyncedAt: null, ...state };
  const sync = {
    getState: () => full,
    subscribe: () => () => undefined,
    restart: () => undefined,
    stop: () => undefined,
  };
  render(
    <LocalDbContext value={db}>
      <RunningSyncContext value={sync}>
        <MemoryRouter>
          <Shell features={features} />
        </MemoryRouter>
      </RunningSyncContext>
    </LocalDbContext>,
  );
  return within(screen.getByRole("navigation"))
    .getAllByRole("link")
    .map(({ textContent }) => textContent);
};

test("登记了哪些功能就有哪些入口，首页是第一个，末尾是设置", () => {
  const titles = featureClients.flatMap(({ page }) => (page?.inNav ? [page.title] : []));
  expect(open(featureClients)).toEqual([...titles, "设置"]);
  expect(screen.getByRole("link", { current: "page" }).textContent).toBe(titles[0] ?? "设置");
});

test("一个功能都没有时，打开就是设置", () => {
  expect(open([])).toEqual(["设置"]);
  expect(screen.getByRole("heading", { name: "连接" })).toBeTruthy();
});

test("令牌不对要在每一页都看得见", () => {
  open([], { phase: "refused" });
  expect(screen.getByRole("status").textContent).toContain("令牌");
});
