import { vi } from "vitest";

// 默认只等 1 秒。机器同时在编译别的东西时不够，会偶尔红一条；等到了就马上往下走，放宽不会变慢
const WAIT_MS = 15_000;

const waitFor = vi.waitFor;
vi.waitFor = (check, options) =>
  waitFor(check, typeof options === "number" ? options : { timeout: WAIT_MS, ...options });

// 不能从 @testing-library/react 引：它会提前载入 React，几条用例要赶在那之前换掉消息通道
if (typeof document !== "undefined") {
  const { configure } = await import("@testing-library/dom");
  configure({ asyncUtilTimeout: WAIT_MS });
}
