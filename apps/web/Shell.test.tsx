// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, expect, test, vi } from "vitest";
import type { FeatureClient } from "#foundation/client/feature-client.ts";
import { LocalDb } from "#foundation/client/local-db.ts";
import { LocalDbContext } from "#foundation/client/rows.ts";
import { RunningSyncContext, type SyncState } from "#foundation/client/sync/run-sync.ts";
import { featureClients } from "#registry/client.ts";
import { featureDefines } from "#registry/define.ts";
import { CrashScreen } from "./CrashScreen.tsx";
import { Shell } from "./Shell.tsx";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const Hidden = () => <p>藏着的内容</p>;
const Shown = () => <p>露着的内容</p>;
const Broken = () => {
  throw new Error("库打不开");
};

const open = (features: readonly FeatureClient[], state: Partial<SyncState> = {}, address = "/") => {
  const db = new LocalDb({ tables: featureDefines.flatMap(({ tables }) => tables), name: "shell" });
  const full: SyncState = {
    phase: "idle",
    failure: null,
    waiting: 0,
    blocked: 0,
    lastSyncedAt: null,
    ...state,
  };
  const sync = {
    getState: () => full,
    subscribe: () => () => undefined,
    restart: () => undefined,
    realign: async () => undefined,
    takeServerData: async () => undefined,
    stop: () => undefined,
  };
  render(
    <LocalDbContext value={db}>
      <RunningSyncContext value={sync}>
        <MemoryRouter initialEntries={[address]}>
          <CrashScreen>
            <Shell features={features} defines={featureDefines} />
          </CrashScreen>
        </MemoryRouter>
      </RunningSyncContext>
    </LocalDbContext>,
  );
  return db;
};
const navTitles = () =>
  within(screen.getByRole("navigation"))
    .getAllByRole("link")
    .map(({ textContent }) => textContent);

test("登记了哪些功能就有哪些入口，首页是今天，末尾是设置", async () => {
  const titles = featureClients.flatMap(({ pages = [] }) =>
    pages.flatMap(({ inNav, title }) => (inNav ? [title] : [])),
  );
  open(featureClients);
  await vi.waitFor(() => expect(navTitles()).toEqual(["今天", ...titles, "设置"]));
  expect(screen.getByRole("link", { current: "page" }).textContent).toBe("今天");
});

test("不进导航的页面不出现在导航里，但地址打得开", async () => {
  const features = [
    { id: "hidden", pages: [{ path: "/hidden", title: "藏着的", inNav: false, Component: Hidden }] },
    { id: "no-page" },
    { id: "shown", pages: [{ path: "/shown", title: "露着的", inNav: true, Component: Shown }] },
  ];
  open(features, {}, "/shown");
  expect(await screen.findByText("露着的内容")).toBeTruthy();
  expect(navTitles()).toEqual(["今天", "露着的", "设置"]);
  cleanup();
  open(features, {}, "/hidden");
  expect(await screen.findByText("藏着的内容")).toBeTruthy();
});

test("一个功能都没有时，今天和设置照样打得开", async () => {
  open([]);
  expect(navTitles()).toEqual(["今天", "设置"]);
  fireEvent.click(screen.getByRole("link", { name: "设置" }));
  expect(await screen.findByRole("heading", { name: "连接" })).toBeTruthy();
});

test("放弃改动没写成、连接没存下，都说出来", async () => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  const db = open([], { blocked: 1 }, "/settings");
  db.outbox.hook("deleting", () => {
    throw new Error("写不进去");
  });
  await db.outbox.put({ table: "clips", id: "a", action: "upsert", editedAt: "", blocked: true });
  fireEvent.click(await screen.findByRole("button", { name: "放弃它们" }));
  fireEvent.click(screen.getByRole("button", { name: /确认放弃/ }));
  expect((await screen.findByRole("alert")).textContent).toContain("没放弃成");
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("不让存");
  });
  fireEvent.click(screen.getByRole("button", { name: "保存并连接" }));
  expect(screen.getAllByRole("alert").map(({ textContent }) => textContent)).toContainEqual(
    expect.stringContaining("没存下"),
  );
});

test("浏览器不让存东西时，说清楚，不是一直空着的列表", async () => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(indexedDB, "open").mockImplementation(() => {
    throw new DOMException("不让用", "SecurityError");
  });
  open(featureClients);
  expect((await screen.findByRole("alert")).textContent).toContain("本机的数据库读不了");
});

test("页面画不出来时，说清楚并给个重新打开，不留一片白", () => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  render(
    <CrashScreen>
      <Broken />
    </CrashScreen>,
  );
  expect(screen.getByRole("alert").textContent).toContain("库打不开");
  expect(screen.getByRole("button", { name: "重新打开" })).toBeTruthy();
});

test("令牌不对要在每一页都看得见", () => {
  open([], { phase: "refused" });
  expect(screen.getByRole("status").textContent).toContain("令牌");
});
