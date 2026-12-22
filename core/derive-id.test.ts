import { expect, test } from "vitest";
import { deriveId } from "./derive-id.ts";

test("同样的内容推出同样的编号，分段不同就不同", () => {
  expect(deriveId("例行", "2026-12-22")).toBe(deriveId("例行", "2026-12-22"));
  expect(deriveId("ab", "c")).not.toBe(deriveId("a", "bc"));
  const many = Array.from({ length: 20_000 }, (_, index) => deriveId("行", String(index)));
  expect(new Set(many).size).toBe(many.length);
});

test("接着推多少次，长度都不变", () => {
  let id = "原编号";
  for (let round = 0; round < 50; round += 1) id = deriveId(id, `第 ${round} 次`);
  expect(id).toMatch(/^[0-9a-f]{28}$/);
});
