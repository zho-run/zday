// 公用样式要排在最前面，功能自己的样式才盖得住它
import "./styles/tokens.css";
import "./styles/components.css";
import "./shell/shell.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";
import { minimizeOnRootBack } from "#foundation/client/android-back.ts";
import { watchKeyboard } from "#foundation/client/keyboard.ts";
import { LocalDb } from "#foundation/client/local-db.ts";
import { watchLocalDb } from "#foundation/client/recovery/local-db-recovery.ts";
import { SchedulerWatchdog } from "#foundation/client/recovery/SchedulerWatchdog.tsx";
import { keepSchedulerChannelAlive } from "#foundation/client/recovery/scheduler-channel.ts";
import { startReportingUses } from "#foundation/client/report-uses.ts";
import { LocalDbContext } from "#foundation/client/rows.ts";
import { shellKind } from "#foundation/client/shell-kind.ts";
import { RunningSyncContext, startSync } from "#foundation/client/sync/run-sync.ts";
import { featureClients } from "#registry/client.ts";
import { featureDefines } from "#registry/define.ts";
import { CrashScreen } from "./shell/CrashScreen.tsx";
import { findHotkeyPage, registerHotkeyPage } from "./shell/hotkey-window.tsx";
import { Shell } from "./shell/Shell.tsx";

const root = document.getElementById("root");
if (!root) throw new Error("页面缺少 #root");

const db = new LocalDb({
  tables: featureDefines.flatMap(({ tables }) => tables),
  features: featureClients,
});
watchLocalDb(db);
// 请浏览器别在磁盘紧张时清掉本机库：没传上去的只有这一份。不答应也照常用
void navigator.storage?.persist?.().catch(() => undefined);
const shell = shellKind();
// 热键小条是同一份网页开在第二个小窗口里。它只写本机库：同步归主窗口的页面，两边一起传会撞
const bar = shell === "windows" ? findHotkeyPage(featureClients) : undefined;
const isBarWindow = bar?.path === location.pathname;
const sync = isBarWindow ? null : startSync(db);
if (sync) startReportingUses(db, sync);
if (shell === "windows" && !isBarWindow) registerHotkeyPage(featureClients);
// 要赶在第一次渲染前接上
const schedulerChannel = keepSchedulerChannelAlive(window.zdaySchedulerChannel);

if (shell === "android" || shell === "ios") {
  document.documentElement.dataset.shell = shell;
  // 插件装不上就当没有这一样，页面照常能用
  watchKeyboard(shell).catch((error: unknown) => console.warn("键盘让位没装上：", error));
}
if (shell === "android") {
  minimizeOnRootBack().catch((error: unknown) => console.warn("返回键没接上：", error));
}

createRoot(root).render(
  <StrictMode>
    <SchedulerWatchdog kick={schedulerChannel.kick} />
    <LocalDbContext value={db}>
      <BrowserRouter>
        <CrashScreen>
          {sync ? (
            <RunningSyncContext value={sync}>
              <Shell features={featureClients} defines={featureDefines} />
            </RunningSyncContext>
          ) : (
            bar && <bar.Component />
          )}
        </CrashScreen>
      </BrowserRouter>
    </LocalDbContext>
  </StrictMode>,
);
