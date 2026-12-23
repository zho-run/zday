import { execFileSync } from "node:child_process";
// Windows 外壳里配错了别处都不会红的几条。只读文件，没装 Rust 的机器也能跑。
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { expect, test } from "vitest";

const SHELL = "apps/desktop/src-tauri";
const read = (path) => readFileSync(path, "utf8");
const config = JSON.parse(read(`${SHELL}/tauri.conf.json`));
const { updater } = config.plugins;

test("应用编号和页面来源不变：变了等于换了个程序，本机记录找不到、服务器也不认", () => {
  expect(config.identifier).toBe("app.zday");
  expect(config.productName).toBe("zday");
  // 打开它会把来源从 http://tauri.localhost 换成 https。哪个窗口开了，它看到的就是另一个本机库
  expect(config.app.windows.filter((window) => window.useHttpsScheme)).toEqual([]);
});

test("装进去的是网页这一次打包的结果，不是空壳或旧页面", () => {
  expect(resolve(SHELL, config.build.frontendDist)).toBe(resolve("apps/web/dist"));
  expect(config.build.beforeBuildCommand).toBe("pnpm -w build");
});

test("自动更新配错时装机后一直停在旧版，或者更新时能勾掉本机数据", () => {
  expect(config.bundle.createUpdaterArtifacts).toBe(true);
  expect(updater.windows.installMode).toBe("passive");
  expect(updater.endpoints).toEqual([
    "https://github.com/zho-run/zday/releases/download/desktop-latest/latest.json",
  ]);
  expect(updater.pubkey).toBeTruthy();
});

test("安全策略不能挡住用户填的服务器和页面里的内联脚本", () => {
  const { csp, dangerousDisableAssetCspModification } = config.app.security;
  const connect = csp.split(";").find((rule) => rule.trim().startsWith("connect-src"));
  expect(connect.split(/\s+/)).toContain("https:");
  // 关掉它，Tauri 就不再给内联脚本加哈希，脚本会被静静挡掉
  expect(dangerousDisableAssetCspModification).toBeUndefined();
});

test("开机自启时窗口是藏着的，建窗口不能抢走别的程序的键盘", () => {
  // 默认是抢的。要显示时代码里另外叫 set_focus
  expect(config.app.windows.find(({ label }) => label === "main").focus).toBe(false);
});

test("热键小条是个浮在上面的小条：没有边框、不进任务栏、启动时不露面", () => {
  const bar = config.app.windows.find(({ label }) => label === "hotkey");
  expect(bar).toMatchObject({ decorations: false, alwaysOnTop: true, skipTaskbar: true, visible: false });
  // 配置文件自动建的话，没有功能要弹它时也会多出一个窗口，外链拦截也挂不上
  expect(bar.create).toBe(false);
});

test("能用外壳能力的窗口和实际的窗口一一对应，不然新窗口什么都叫不动", () => {
  const capability = JSON.parse(read(`${SHELL}/capabilities/default.json`));
  expect(capability.windows.toSorted()).toEqual(config.app.windows.map(({ label }) => label).toSorted());
});

test("页面叫的命令外壳都认，改名只改一边时设置里的开关会点了没反应", () => {
  const called = [...read("foundation/client/desktop.ts").matchAll(/callShell<[^>]*>\("(\w+)"/g)];
  const [, handler] = read(`${SHELL}/src/main.rs`).match(/generate_handler!\[([^\]]*)\]/);
  const known = [...handler.matchAll(/commands::(\w+)/g)];
  expect(called.length).toBeGreaterThan(0);
  expect(called.map((match) => match[1]).toSorted()).toEqual(known.map((match) => match[1]).toSorted());
});

test("网页代码不静态引入 Tauri，不然网页版和手机版首屏都带上它", () => {
  // 不问 git：拆除演练的副本不是仓库
  const sources = ["apps/web", "apps/shared", "foundation", "features", "registry", "core"]
    .flatMap((folder) => readdirSync(folder, { recursive: true }).map((file) => join(folder, file)))
    .filter((file) => /\.tsx?$/.test(file));
  expect(sources.length).toBeGreaterThan(0);
  expect(
    sources.filter((file) => /^\s*(import|export)\b[^;()]*?["']@tauri-apps\//m.test(read(file))),
  ).toEqual([]);
});

const [, shellMajor, shellMinor] = read(`${SHELL}/Cargo.lock`).match(
  /name = "tauri"\nversion = "(\d+)\.(\d+)\./,
);

test("Tauri 不退回 2.12 以前：那些版本打中文时窗口会卡死", () => {
  expect(Number(shellMajor)).toBe(2);
  expect(Number(shellMinor)).toBeGreaterThanOrEqual(12);
});

test("外壳和页面用的 Tauri 版本对得上，不然打包工具直接退出、发版出不了包", () => {
  const [, pageVersion] = read("pnpm-lock.yaml").match(/'@tauri-apps\/api@(\d+\.\d+)\./);
  expect(pageVersion).toBe(`${shellMajor}.${shellMinor}`);
});

test("打安装包那一步不再跑网页构建：它带着签名私钥，构建依赖不该看得到", () => {
  const printed = execFileSync("node", ["scripts/release/desktop-version.mjs", "26122301"], {
    encoding: "utf8",
  });
  // null 是「去掉这一项」（JSON Merge Patch），不是没写
  expect(JSON.parse(printed)).toEqual({ version: "26.1223.1", build: { beforeBuildCommand: null } });
});
