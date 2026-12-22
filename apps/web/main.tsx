// 公用样式要排在最前面，功能自己的样式才盖得住它
import "./styles/tokens.css";
import "./styles/components.css";
import "./shell.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";
import { LocalDb } from "#foundation/client/local-db.ts";
import { startReportingUses } from "#foundation/client/report-uses.ts";
import { LocalDbContext } from "#foundation/client/rows.ts";
import { RunningSyncContext, startSync } from "#foundation/client/sync/run-sync.ts";
import { featureClients } from "#registry/client.ts";
import { featureDefines } from "#registry/define.ts";
import { CrashScreen } from "./CrashScreen.tsx";
import { Shell } from "./Shell.tsx";

const root = document.getElementById("root");
if (!root) throw new Error("页面缺少 #root");

const db = new LocalDb({
  tables: featureDefines.flatMap(({ tables }) => tables),
  features: featureClients,
});
const sync = startSync(db);
startReportingUses(db, sync);

createRoot(root).render(
  <StrictMode>
    <LocalDbContext value={db}>
      <RunningSyncContext value={sync}>
        <BrowserRouter>
          <CrashScreen>
            <Shell features={featureClients} />
          </CrashScreen>
        </BrowserRouter>
      </RunningSyncContext>
    </LocalDbContext>
  </StrictMode>,
);
