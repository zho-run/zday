import { expect, test } from "vitest";
import { toDesktopVersion } from "./desktop-version.mjs";

test("带前导零的段要去零，不然打包直接失败", () => {
  expect(toDesktopVersion("26122301")).toBe("26.1223.1");
  expect(toDesktopVersion("27010109")).toBe("27.101.9");
});

test("不是 8 位数字时报错，不拿半截号发版", () => {
  for (const code of ["2612231", "261223001", "v26122301", "", undefined]) {
    expect(() => toDesktopVersion(code), String(code)).toThrow("8 位");
  }
});
