// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { UpdateReport } from "#core/server-reports.ts";
import { ServerCard } from "./ServerCard.tsx";

/** 假服务器现在什么样。测试中途直接改它。 */
let isDown: boolean;
let isInstalled: boolean;
let report: UpdateReport;
let running: string;

beforeEach(() => {
  vi.useFakeTimers();
  isDown = false;
  isInstalled = true;
  running = "a".repeat(40);
  // 上一次更新留下的结果
  report = { status: "succeeded", finishedAt: "2026-12-01T00:00:00Z", logTail: "" };
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (isDown) throw new TypeError("Failed to fetch");
    if (url.endsWith("/api/server/version")) {
      const latest = "b".repeat(40);
      return Response.json({ running, latest, updateAvailable: running !== latest });
    }
    if (init.method !== "POST") return Response.json(report);
    return isInstalled
      ? Response.json({ requested: true }, { status: 202 })
      : new Response("", { status: 503 });
  });
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const shown = () => document.body.textContent ?? "";
const clickUpdate = async () => {
  render(<ServerCard />);
  await wait(0);
  fireEvent.click(screen.getByRole("button", { name: "更新服务器" }));
  await wait(0);
};

test("上一次更新的结果不会被当成这一次的：没开始就不说更新好了", async () => {
  await clickUpdate();
  await wait(9_000);
  expect(shown()).toContain("等它开始");
  expect(shown()).not.toContain("更新好了");
  running = "b".repeat(40);
  report = { status: "succeeded", finishedAt: "2026-12-23T00:00:00Z", logTail: "" };
  await wait(3_000);
  expect(shown()).toContain("服务器更新好了");
  expect(shown()).toContain("服务器版本 bbbbbbb，已是最新");
  expect(screen.queryByRole("button", { name: "更新服务器" })).toBeNull();
});

test("换容器时连不上说在重启，超过 3 分钟没回来才让人去看服务器", async () => {
  await clickUpdate();
  report = { status: "running", finishedAt: null, logTail: "" };
  await wait(3_000);
  expect(shown()).toContain("正在更新");
  // 拉镜像慢，服务器还在，多久都不算出事
  await wait(600_000);
  expect(shown()).toContain("正在更新");
  isDown = true;
  await wait(180_000);
  expect(shown()).toContain("服务器正在重启");
  expect(screen.queryByRole("alert")).toBeNull();
  await wait(6_000);
  expect(shown()).toContain("还没恢复");
  isDown = false;
  report = { status: "failed", finishedAt: "2026-12-23T00:00:00Z", logTail: "pull 失败" };
  await wait(3_000);
  expect(shown()).toContain("没更新成");
  expect(shown()).toContain("pull 失败");
});

test("一直没人接手时说出来，不让人对着「等它开始」干等", async () => {
  await clickUpdate();
  await wait(186_000);
  expect(screen.getByRole("alert").textContent).toContain("还没开始更新");
});

test("服务器上没装更新器时说清楚，不装作在更新", async () => {
  isInstalled = false;
  await clickUpdate();
  expect(screen.getByRole("alert").textContent).toContain("还没装更新器");
});
