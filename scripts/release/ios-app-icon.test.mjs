import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { installAppIcon } from "./ios-app-icon.mjs";

const folders = [];
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true });
});

const makeIconset = (images) => {
  const folder = mkdtempSync(join(tmpdir(), "zday-icon-"));
  folders.push(folder);
  writeFileSync(join(folder, "Contents.json"), JSON.stringify({ images }));
  writeFileSync(join(folder, "source.png"), "新图标");
  return folder;
};
const install = (folder) => installAppIcon({ appiconsetDir: folder, sourcePng: join(folder, "source.png") });

test("盖到模板声明的那个文件上", () => {
  const folder = makeIconset([{ filename: "AppIcon-512@2x.png" }, { filename: "AppIcon-512@2x.png" }]);
  expect(readFileSync(install(folder), "utf8")).toBe("新图标");
  expect(install(folder)).toBe(join(folder, "AppIcon-512@2x.png"));
});

// 模板改成多尺寸时，只盖一个会打出图标残缺的包，宁可在打包时停下
test("模板声明了多个文件，或一个都没有，就停下", () => {
  expect(() => install(makeIconset([{ filename: "a.png" }, { filename: "b.png" }]))).toThrow(/多个/);
  expect(() => install(makeIconset([{ idiom: "universal" }]))).toThrow(/没有/);
});
