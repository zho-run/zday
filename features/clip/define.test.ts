import { expect, test } from "vitest";
import { linkOf } from "./define.ts";

test("整条就是一个网址才算链接，能执行代码的不算", () => {
  expect(linkOf("  https://a.com/x?y=1 ")).toBe("https://a.com/x?y=1");
  expect(linkOf("HTTPS://A.com")).toBe("HTTPS://A.com");
  expect(linkOf("看这个 https://a.com")).toBeNull();
  expect(linkOf("https://a.com https://b.com")).toBeNull();
  expect(linkOf("https://")).toBeNull();
  expect(linkOf("javascript://a.com/%0aalert(1)")).toBeNull();
});
