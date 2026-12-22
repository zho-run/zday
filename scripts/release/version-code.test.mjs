import { expect, test } from "vitest";
import { nextVersionCode } from "./version-code.mjs";

const noon = new Date("2026-12-23T04:00:00.000Z");

test("同一天再发一次往上加，不撞已经发过的号", () => {
  expect(nextVersionCode(noon, [])).toBe("26122301");
  expect(nextVersionCode(noon, ["v26122301", "v26122302"])).toBe("26122303");
});

test("换了一天从 01 起，日期按上海算而不是按跑脚本的机器", () => {
  expect(nextVersionCode(noon, ["v26122207"])).toBe("26122301");
  // 世界时还在 23 号，上海已经 24 号
  expect(nextVersionCode(new Date("2026-12-23T16:30:00.000Z"), ["v26122305"])).toBe("26122401");
});

test("中间删过版本时接着最大的号，不回头用旧号", () => {
  expect(nextVersionCode(noon, ["v26122305", "v26122302"])).toBe("26122306");
});

test("别的 tag 混在里面不算数，不然号会乱跳", () => {
  const others = [
    "shell-4",
    "desktop-latest",
    "shell-2612230988",
    "v26122309-rc1",
    "v261223099",
    "android-26122350",
    "",
  ];
  expect(nextVersionCode(noon, others)).toBe("26122301");
  expect(nextVersionCode(noon, [...others, "v26122304"])).toBe("26122305");
});

test("当天第 99 个之后报错，不发出 9 位的号让手机认不出新版", () => {
  expect(nextVersionCode(noon, ["v26122398"])).toBe("26122399");
  expect(() => nextVersionCode(noon, ["v26122399"])).toThrow("99");
});
