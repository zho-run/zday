// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { type DesktopStatus, readDesktopStatus, setAutostart } from "#foundation/client/desktop.ts";
import { shellKind } from "#foundation/client/shell-kind.ts";
import { DesktopCard } from "./DesktopCard.tsx";

vi.mock("#foundation/client/desktop.ts", () => ({
  readDesktopStatus: vi.fn(),
  setAutostart: vi.fn(),
  checkForUpdate: vi.fn(),
  installUpdate: vi.fn(),
}));
vi.mock("#foundation/client/shell-kind.ts", () => ({ shellKind: vi.fn() }));

const status = (update: Partial<DesktopStatus["update"]> = {}): DesktopStatus => ({
  version: "26.1223.1",
  autostart: false,
  update: { phase: "idle", newVersion: null, failed: false, ...update },
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.mocked(shellKind).mockReturnValue("windows");
  vi.mocked(readDesktopStatus).mockResolvedValue(status());
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
});

const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const shown = () => document.body.textContent ?? "";
const open = async () => {
  render(<DesktopCard />);
  await wait(0);
};

test("网页和手机上不出现这张卡，也不去叫外壳", async () => {
  vi.mocked(shellKind).mockReturnValue("web");
  await open();
  expect(shown()).toBe("");
  expect(readDesktopStatus).not.toHaveBeenCalled();
});

test("没配更新的版本说清楚不会自动更新，不给点了没反应的按钮", async () => {
  vi.mocked(readDesktopStatus).mockResolvedValue(status({ phase: "off" }));
  await open();
  expect(shown()).toContain("这一版不会自动更新");
  expect(screen.queryByRole("button")).toBeNull();
});

test("打开设置页时正在查，查完下好了不用重开就能更新", async () => {
  vi.mocked(readDesktopStatus).mockResolvedValue(status({ phase: "busy" }));
  await open();
  expect(shown()).toContain("正在检查更新");
  vi.mocked(readDesktopStatus).mockResolvedValue(status({ phase: "ready", newVersion: "26.1224.1" }));
  await wait(5_000);
  expect(screen.getByRole("button", { name: "更新并重启" })).toBeTruthy();
});

test("开机自启没改成时开关不能装作开了", async () => {
  vi.mocked(setAutostart).mockRejectedValue("注册表写不进去");
  await open();
  fireEvent.click(screen.getByRole("checkbox"));
  await wait(0);
  expect(screen.getByRole<HTMLInputElement>("checkbox").checked).toBe(false);
  expect(screen.getByRole("alert").textContent).toContain("没改成");
});
