// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  closeHotkeyWindow,
  onHotkeyPress,
  openMainWindow,
  readPendingPress,
  showHotkeyWindow,
} from "#foundation/client/desktop.ts";
import { LocalDb } from "#foundation/client/local-db.ts";
import { LocalDbContext, listRows, saveRow } from "#foundation/client/rows.ts";
import { categoryTable, timeDefine, timeEntryTable } from "../define.ts";
import { timeClient } from "./index.ts";
import { PunchBar } from "./PunchBar.tsx";

vi.mock("#foundation/client/desktop.ts", () => ({
  onHotkeyPress: vi.fn(),
  readPendingPress: vi.fn(),
  showHotkeyWindow: vi.fn(),
  closeHotkeyWindow: vi.fn(),
  openMainWindow: vi.fn(),
}));

/** 当地（默认东八区）2026-12-23 几点。 */
const at = (clock: string) => new Date(`2026-12-23T${clock}:00+08:00`).toISOString();

let dbCount = 0;
let db: LocalDb;
let press: (pressedAt: Date) => void;

beforeEach(async () => {
  // 只假日期：库和界面的等待还得靠真的计时器
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(at("12:00")));
  vi.mocked(onHotkeyPress).mockImplementation((listener) => {
    press = listener;
    return () => undefined;
  });
  vi.mocked(readPendingPress).mockResolvedValue(null);
  vi.mocked(showHotkeyWindow).mockResolvedValue();
  vi.mocked(closeHotkeyWindow).mockResolvedValue();
  vi.mocked(openMainWindow).mockResolvedValue();
  db = new LocalDb({ tables: timeDefine.tables, features: [timeClient], name: `punch-bar-${++dbCount}` });
  await addCategory("组", null, 0);
  await saveRow(db, timeEntryTable, {
    id: "早上",
    categoryId: "甲",
    startAt: at("08:00"),
    endAt: at("09:00"),
    via: "manual",
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
});

const addCategory = (id: string, parentId: string | null = "组", sortOrder = 0) =>
  saveRow(db, categoryTable, { id, name: id, parentId, color: "#3b82f6", sortOrder });
const addCategories = async (names: readonly string[]) => {
  for (const [index, name] of names.entries()) await addCategory(name, "组", index);
};
const punched = async () =>
  (await listRows(db, timeEntryTable))
    .filter(({ id }) => id !== "早上")
    .map(({ categoryId, startAt, endAt, via }) => ({ categoryId, startAt, endAt, via }));

/** 渲染小条，并在 pressedAt 按下热键；等到分类都画出来。 */
const openAt = async (clock: string, names: readonly string[]) => {
  await addCategories(names);
  render(
    <LocalDbContext value={db}>
      <MemoryRouter>
        <PunchBar />
      </MemoryRouter>
    </LocalDbContext>,
  );
  act(() => press(new Date(at(clock))));
  await screen.findByRole("button", { name: new RegExp(names[0] ?? "") });
};
const keyDown = (code: string, key: string) => act(() => void fireEvent.keyDown(window, { code, key }));
const closed = () => vi.waitFor(() => expect(closeHotkeyWindow).toHaveBeenCalled());

test("选得慢时封口时刻仍是按下热键那一刻，记的是热键", async () => {
  await openAt("11:00", ["甲"]);
  expect(document.body.textContent).toContain("09:00 到现在，2 小时");
  // 想了一会儿才按数字
  vi.setSystemTime(new Date(at("12:00")));
  keyDown("Digit1", "1");
  await closed();
  expect(await punched()).toEqual([
    { categoryId: "甲", startAt: at("09:00"), endAt: at("11:00"), via: "hotkey" },
  ]);
});

test("中文输入法开着时数字键照样选中", async () => {
  await openAt("11:00", ["甲", "乙"]);
  keyDown("Digit2", "Process");
  await closed();
  expect((await punched()).map(({ categoryId }) => categoryId)).toEqual(["乙"]);
});

test("第 9 个分类没有数字，按 9 什么都不记", async () => {
  const names = ["一", "二", "三", "四", "五", "六", "七", "八", "九"];
  await openAt("11:00", names);
  expect(screen.queryByRole("button", { name: /九/ })).toBeNull();
  keyDown("Digit9", "9");
  keyDown("Numpad9", "9");
  // 能记的那个键这时照样好使，说明上面两下确实没被当成任何一个分类
  keyDown("Numpad8", "8");
  await closed();
  expect((await punched()).map(({ categoryId }) => categoryId)).toEqual(["八"]);
});

test("刚记过时按数字只说刚记过，不多记一条", async () => {
  await openAt("09:00", ["甲"]);
  keyDown("Digit1", "1");
  await screen.findByText("刚记过");
  expect(await punched()).toEqual([]);
});

test("按 Esc 什么都不记就关掉", async () => {
  await openAt("11:00", ["甲"]);
  keyDown("Escape", "Escape");
  await closed();
  expect(await punched()).toEqual([]);
});

test("页面还没听到就按下的那一次，挂上之后照那一刻显示", async () => {
  await addCategories(["甲"]);
  vi.mocked(readPendingPress).mockResolvedValue(new Date(at("10:00")).getTime());
  render(
    <LocalDbContext value={db}>
      <MemoryRouter>
        <PunchBar />
      </MemoryRouter>
    </LocalDbContext>,
  );
  await screen.findByRole("button", { name: /甲/ });
  expect(document.body.textContent).toContain("09:00 到现在，1 小时");
  await vi.waitFor(() => expect(showHotkeyWindow).toHaveBeenCalled());
});

test("一个分类都没有时也弹出来，能从小条直接打开主窗口去建", async () => {
  await openAt("11:00", []);
  fireEvent.click(await screen.findByRole("button", { name: "打开 zday" }));
  expect(openMainWindow).toHaveBeenCalled();
});

test("用鼠标点分类也记得上", async () => {
  await openAt("11:00", ["甲"]);
  fireEvent.click(screen.getByRole("button", { name: /甲/ }));
  await closed();
  expect((await punched()).map(({ categoryId, via }) => [categoryId, via])).toEqual([["甲", "hotkey"]]);
});
