// 手机外壳里配错了别处都不会红的几条。只读仓库里的文件，没装安卓环境也能跑。
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import capacitor from "../../apps/mobile/capacitor.config.ts";

const ANDROID = "apps/mobile/android";
const read = (path) => readFileSync(path, "utf8");
const manifest = read(`${ANDROID}/app/src/main/AndroidManifest.xml`);
const gradle = read(`${ANDROID}/app/build.gradle`);

test("应用编号不变、还装得进安卓 7：变了等于换了个 App，本机记录找不到", () => {
  expect(capacitor.appId).toBe("app.zday");
  expect(gradle).toContain('applicationId "app.zday"');
  expect(gradle).toContain('namespace "app.zday"');
  expect(read(`${ANDROID}/variables.gradle`)).toMatch(/\bminSdkVersion = 24\b/);
});

test("本机记录和令牌不跟着系统备份走，也不走明文", () => {
  expect(manifest).toContain('android:allowBackup="false"');
  expect(manifest).toContain('android:fullBackupContent="false"');
  expect(manifest).toContain('android:usesCleartextTraffic="false"');
  expect(capacitor.server).toMatchObject({ androidScheme: "https", cleartext: false });
  expect(capacitor.android.allowMixedContent).toBe(false);
});

test("只要联网这一个权限", () => {
  const permissions = [...manifest.matchAll(/<uses-permission[^>]*android:name="([^"]+)"/g)];
  expect(permissions.map((match) => match[1])).toEqual(["android.permission.INTERNET"]);
});

test("键盘只由网页层让位：原生这边也让的话，输入框会被顶两次或露出空白", () => {
  expect(manifest).toContain('android:windowSoftInputMode="adjustResize"');
  expect(read(`${ANDROID}/app/src/main/java/app/zday/MainActivity.java`)).not.toMatch(/Type\.ime\(/);
  expect(capacitor.plugins.Keyboard.resize).toBe("none");
});

test("原生露出来的底色跟着系统深浅、和网页是同一对颜色，状态栏的字看得见", () => {
  const tokens = read("apps/web/styles/tokens.css");
  const [, dark] = tokens.match(/--color-page:\s*(#[0-9a-f]{6});/i);
  const [, light] = tokens.match(/prefers-color-scheme: light\)[^}]*--color-page:\s*(#[0-9a-f]{6});/i);
  const res = `${ANDROID}/app/src/main/res`;
  expect(read(`${res}/values/colors.xml`)).toContain(`>${light}<`);
  expect(read(`${res}/values-night/colors.xml`)).toContain(`>${dark}<`);
  // 配置里只能写一个值，写了就盖掉原生按系统选的颜色
  expect(capacitor.android.backgroundColor).toBeUndefined();
  expect(capacitor.ios?.backgroundColor).toBeUndefined();

  const activity = read(`${ANDROID}/app/src/main/java/app/zday/MainActivity.java`);
  expect(activity).toContain("R.color.page_background");
  expect(activity).toContain("setAppearanceLightStatusBars(!isNight)");
  expect(activity).toContain("onConfigurationChanged");

  const controller = read("apps/mobile/scripts/ios/MainViewController.swift");
  // 写死浅色字的话，浅色模式下看不见时间和电量
  expect(controller).not.toContain("preferredStatusBarStyle");
  for (const color of [dark, light]) {
    const [r, g, b] = color.slice(1).match(/../g);
    expect(controller).toContain(`red: 0x${r} / 255, green: 0x${g} / 255, blue: 0x${b} / 255`);
  }
});

test("网页用到的插件原生工程里都装了，漏一个时调用只会静静地没反应", () => {
  const pluginsOf = (file) =>
    Object.keys(JSON.parse(read(file)).dependencies)
      .filter((name) => name.startsWith("@capacitor/"))
      .map((name) => name.slice("@capacitor/".length))
      .filter((name) => !["core", "android", "ios"].includes(name))
      .toSorted();
  const plugins = pluginsOf("apps/mobile/package.json");
  const registered = (file, pattern) => [...read(file).matchAll(pattern)].map((match) => match[1]).toSorted();

  expect(plugins.length).toBeGreaterThan(0);
  expect(pluginsOf("package.json")).toEqual(plugins);
  expect(
    registered(`${ANDROID}/capacitor.settings.gradle`, /^include ':capacitor-(?!android|cordova)([\w-]+)'/gm),
  ).toEqual(plugins);
  expect(
    registered(
      `${ANDROID}/app/capacitor.build.gradle`,
      /implementation project\(':capacitor-(?!android|cordova)([\w-]+)'\)/g,
    ),
  ).toEqual(plugins);
});

test("原生的 Capacitor 和网页里的是同一版，只升一边会调不通", () => {
  const lock = read("pnpm-lock.yaml");
  const versionsOf = (name) =>
    new Set([...lock.matchAll(new RegExp(`'@capacitor/${name}@([\\d.]+)`, "g"))].map((match) => match[1]));
  expect(versionsOf("core").size).toBe(1);
  expect(versionsOf("android")).toEqual(versionsOf("core"));
});
