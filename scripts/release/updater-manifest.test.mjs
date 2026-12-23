import { expect, test } from "vitest";
import { buildUpdaterManifest } from "./updater-manifest.mjs";

const release = {
  version: "26.1223.1",
  tag: "v26122301",
  signature: "dW50cnVzdGVk\n",
  pubDate: "2026-12-23T00:00:00.000Z",
};

test("下载地址指到这次发版的安装包，签名不带换行", () => {
  expect(buildUpdaterManifest(release).platforms["windows-x86_64"]).toEqual({
    signature: "dW50cnVzdGVk",
    url: "https://github.com/zho-run/zday/releases/download/v26122301/zday-setup.exe",
  });
});

test("签名、版本号、tag 缺了就报错，不产出装不上的更新文件", () => {
  expect(() => buildUpdaterManifest({ ...release, signature: " \n" })).toThrow("签名");
  expect(() => buildUpdaterManifest({ ...release, version: "26122301" })).toThrow("版本号");
  expect(() => buildUpdaterManifest({ ...release, version: "26.1223.01" })).toThrow("版本号");
  expect(() => buildUpdaterManifest({ ...release, tag: "" })).toThrow("tag");
});
