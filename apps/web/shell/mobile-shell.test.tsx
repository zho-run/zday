// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { minimizeOnRootBack } from "#foundation/client/android-back.ts";
import { readConnection, writeConnection } from "#foundation/client/connection.ts";
import { watchKeyboard } from "#foundation/client/keyboard.ts";
import { LocalDb } from "#foundation/client/local-db.ts";
import { type RunningSync, startSync } from "#foundation/client/sync/run-sync.ts";
import { ConnectionCard } from "../settings/ConnectionCard.tsx";
import { describeSync } from "./describe-sync.ts";

const plugins = vi.hoisted(() => ({
  keyboard: {
    listeners: new Map<string, (info: { keyboardHeight: number }) => void>(),
    setScroll: vi.fn(),
    addListener: vi.fn(),
  },
  app: { addListener: vi.fn(), minimizeApp: vi.fn() },
}));
vi.mock("@capacitor/keyboard", () => ({ Keyboard: plugins.keyboard }));
vi.mock("@capacitor/app", () => ({ App: plugins.app }));

let sync: RunningSync | undefined;

beforeEach(() => {
  plugins.keyboard.listeners.clear();
  plugins.keyboard.setScroll.mockReset().mockResolvedValue(undefined);
  plugins.keyboard.addListener = vi.fn(async (name, listener) => {
    plugins.keyboard.listeners.set(name, listener);
  });
});
afterEach(() => {
  cleanup();
  sync?.stop();
  sync = undefined;
  localStorage.clear();
  document.body.replaceChildren();
});

const inShell = (platform: "android" | "ios") => vi.stubGlobal("Capacitor", { getPlatform: () => platform });

/** 一段能滚的内容里放一个输入框，框的下沿在 bottom。 */
const createField = (bottom: number) => {
  const scroller = document.createElement("div");
  scroller.style.overflowY = "auto";
  Object.defineProperty(scroller, "scrollTop", { value: 0, writable: true });
  const field = document.createElement("input");
  field.getBoundingClientRect = () => ({ bottom }) as DOMRect;
  scroller.append(field);
  document.body.append(scroller);
  return { scroller, field };
};
const showKeyboard = (keyboardHeight: number) =>
  plugins.keyboard.listeners.get("keyboardWillShow")?.({ keyboardHeight });

test("框被键盘挡住时只滚差的那一段，收起后整页归位", async () => {
  vi.stubGlobal("innerHeight", 800);
  const scrollTo = vi.fn();
  vi.stubGlobal("scrollTo", scrollTo);
  await watchKeyboard("ios");
  expect(plugins.keyboard.setScroll).toHaveBeenCalledWith({ isDisabled: true });
  const { scroller, field } = createField(600);
  field.focus();
  showKeyboard(300);
  expect(document.documentElement.style.getPropertyValue("--keyboard-height")).toBe("300px");
  expect(scroller.scrollTop).toBe(112);
  plugins.keyboard.listeners.get("keyboardWillHide")?.({ keyboardHeight: 0 });
  expect(document.documentElement.style.getPropertyValue("--keyboard-height")).toBe("");
  expect(scrollTo).toHaveBeenCalledWith(0, 0);
});

test("系统已经把页面缩矮让过位了：不再让第二次，免得滚过头", async () => {
  vi.stubGlobal("innerHeight", 800);
  await watchKeyboard("android");
  expect(plugins.keyboard.setScroll).not.toHaveBeenCalled();
  const { scroller, field } = createField(400);
  field.focus();
  vi.stubGlobal("innerHeight", 500);
  showKeyboard(300);
  expect(scroller.scrollTop).toBe(0);
});

test("外壳里没装键盘插件：安静地算了，不冒出没人接的报错", async () => {
  // 不能用 vi.fn 返回被拒绝的 Promise：它会顺手挂上处理函数，漏接了也看不出来
  const absent = () => Promise.reject(new Error("Keyboard plugin is not implemented"));
  const real = plugins.keyboard.setScroll;
  Object.assign(plugins.keyboard, { setScroll: absent, addListener: absent });
  await expect(watchKeyboard("ios")).resolves.toBeUndefined();
  // 没人接的报错要过一拍才冒出来
  await new Promise((resolve) => setImmediate(resolve));
  plugins.keyboard.setScroll = real;
});

test("安卓返回键：退到最底层是最小化，不是退出", async () => {
  const back = vi.spyOn(history, "back").mockImplementation(() => undefined);
  await minimizeOnRootBack();
  const press = plugins.app.addListener.mock.calls[0]?.[1] as (event: { canGoBack: boolean }) => void;
  press({ canGoBack: true });
  expect(back).toHaveBeenCalledTimes(1);
  expect(plugins.app.minimizeApp).not.toHaveBeenCalled();
  press({ canGoBack: false });
  expect(plugins.app.minimizeApp).toHaveBeenCalledTimes(1);
});

test("外壳里没填服务器地址：不去连、不报错刷屏，填上就开始同步", async () => {
  inShell("android");
  const fetchNothing = vi.fn(async () => Response.json({}, { status: 401 }));
  vi.stubGlobal("fetch", fetchNothing);
  sync = startSync(new LocalDb({ tables: [], name: "no-address" }));
  window.dispatchEvent(new Event("online"));
  document.dispatchEvent(new Event("visibilitychange"));
  expect(describeSync(sync.getState(), "Asia/Shanghai").problem).toBe("还没填服务器地址");
  expect(fetchNothing).not.toHaveBeenCalled();
  writeConnection({ baseUrl: "https://zday.test", token: "t" });
  await vi.waitFor(() => expect(sync?.getState().phase).toBe("refused"));
  expect(fetchNothing).toHaveBeenCalled();
});

test("网页里地址空着是正常的（就是打开网页的那台服务器）：照常同步", async () => {
  const fetchSame = vi.fn(async () => Response.json({}, { status: 401 }));
  vi.stubGlobal("fetch", fetchSame);
  sync = startSync(new LocalDb({ tables: [], name: "same-origin" }));
  await vi.waitFor(() => expect(fetchSame).toHaveBeenCalled());
});

test("外壳里的地址必填、只收 https：填错不存，不然就是一直连不上", () => {
  inShell("ios");
  render(<ConnectionCard />);
  const address = screen.getByLabelText("服务器地址");
  for (const wrong of ["", "http://zday.test", "zday.test", "https://"]) {
    fireEvent.change(address, { target: { value: wrong } });
    fireEvent.click(screen.getByRole("button", { name: "保存并连接" }));
    expect(screen.getByRole("alert").textContent).toContain("https://");
    expect(readConnection().baseUrl).toBe("");
  }
  fireEvent.change(address, { target: { value: "https://zday.test" } });
  fireEvent.click(screen.getByRole("button", { name: "保存并连接" }));
  expect(readConnection().baseUrl).toBe("https://zday.test");
  expect(screen.queryByRole("alert")).toBeNull();
});
