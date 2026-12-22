// @vitest-environment jsdom
import { App } from "@capacitor/app";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { shellKind } from "#foundation/client/shell-kind.ts";
import { AppCard } from "./AppCard.tsx";

vi.mock("@capacitor/app", () => ({ App: { getInfo: vi.fn() } }));
vi.mock("#foundation/client/shell-kind.ts", () => ({ shellKind: vi.fn() }));

const DOWNLOADS = "https://github.com/HaiouZh/zday/releases/download";
const addressOf = (tag: string, name: string) => `${DOWNLOADS}/${tag}/${name}`;
const release = (tag: string, ...names: string[]) => ({
  tag_name: tag,
  assets: names.map((name) => ({ name, browser_download_url: addressOf(tag, name) })),
});
const fetchReleases = vi.fn<typeof fetch>();
// 假回应只走微任务，下面收一拍就一定查完了；不然「没给链接」的几条没查完也会绿
const answer = (releases: unknown, status = 200) =>
  fetchReleases.mockResolvedValue({ ok: status === 200, json: async () => releases } as Response);

beforeEach(() => {
  vi.stubGlobal("fetch", fetchReleases);
  vi.mocked(shellKind).mockReturnValue("android");
  vi.mocked(App.getInfo).mockResolvedValue({ name: "zday", id: "app.zday", build: "26122301", version: "" });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const open = async () => {
  render(<AppCard />);
  await screen.findByText("版本 26122301");
  await act(() => new Promise<void>((done) => setTimeout(done, 0)));
  expect(fetchReleases).toHaveBeenCalled();
};
const downloadAddress = () => screen.queryByRole("link", { name: "下载新版" })?.getAttribute("href") ?? null;

test("网页和电脑上不出现这张卡，也不去查", () => {
  for (const kind of ["web", "windows"] as const) {
    vi.mocked(shellKind).mockReturnValue(kind);
    render(<AppCard />);
  }
  expect(document.body.textContent).toBe("");
  expect(fetchReleases).not.toHaveBeenCalled();
});

test("最新一版还没传上本平台的包时往后找，不当成没有新版", async () => {
  answer([release("v26122403", "zday-unsigned.ipa"), release("v26122402", "zday.apk")]);
  await open();
  expect(downloadAddress()).toBe(addressOf("v26122402", "zday.apk"));
  expect(screen.getByText("有新版 26122402")).toBeTruthy();
});

test("iPhone 拿 ipa，不把安卓的包递给它", async () => {
  vi.mocked(shellKind).mockReturnValue("ios");
  answer([release("v26122402", "zday.apk", "zday-unsigned.ipa")]);
  await open();
  expect(downloadAddress()).toBe(addressOf("v26122402", "zday-unsigned.ipa"));
});

test("固定放更新清单的那个和别的名字不当成新版", async () => {
  answer([release("desktop-latest", "zday.apk"), release("shell-99999999", "zday.apk")]);
  await open();
  expect(downloadAddress()).toBeNull();
});

test("只有号更大才提示，不让人把同一版或旧版装一遍", async () => {
  answer([release("v26122301", "zday.apk"), release("v26122207", "zday.apk")]);
  await open();
  expect(downloadAddress()).toBeNull();
});

test("不是本仓库的下载地址一律不给", async () => {
  const addresses = [
    "https://github.com/other/zday/releases/download/v26122402/zday.apk",
    "https://github.com/HaiouZh/zday-fake/releases/download/v26122402/zday.apk",
    "https://github.com.example.com/HaiouZh/zday/zday.apk",
    "http://github.com/HaiouZh/zday/releases/download/v26122402/zday.apk",
    "https://github.com/HaiouZh/zday/../../other/repo/zday.apk",
    "zday.apk",
  ];
  answer(
    addresses.map((address) => ({
      tag_name: "v26122402",
      assets: [{ name: "zday.apk", browser_download_url: address }],
    })),
  );
  await open();
  expect(downloadAddress()).toBeNull();
});

test("被限流、断网、回来的不是数据时安静，版本号照样看得到", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  const failures = [
    () => answer({ message: "API rate limit exceeded" }, 403),
    () => fetchReleases.mockRejectedValue(new TypeError("Failed to fetch")),
    () => answer({ message: "回来的不是发版列表" }),
  ];
  for (const fail of failures) {
    fail();
    await open();
    expect(downloadAddress()).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    cleanup();
    fetchReleases.mockReset();
  }
});
