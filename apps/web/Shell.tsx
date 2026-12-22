import { useEffect, useState } from "react";
import { Navigate, NavLink, Route, Routes } from "react-router";
import type { FeatureClient } from "#foundation/client/feature-client.ts";
import { openLocalDb } from "#foundation/client/local-db.ts";
import { useLocalDb } from "#foundation/client/rows.ts";
import { useSyncState } from "#foundation/client/sync/run-sync.ts";
import { describeSync } from "./describe-sync.ts";
import { SettingsPage } from "./SettingsPage.tsx";

const SETTINGS_PATH = "/settings";

/** 外壳：导航和页面都从登记的功能里来，它自己只有「设置」。 */
export function Shell({ features }: { features: readonly FeatureClient[] }) {
  useOpenedDb();
  const pages = features.flatMap(({ pages = [] }) => pages);
  const navItems = pages.filter(({ inNav }) => inNav);
  const problem = describeSync(useSyncState()).problem;

  return (
    <div className="shell">
      <p className="shell-preview">预览，切换时会清空</p>
      {problem && (
        <NavLink to={SETTINGS_PATH} className="shell-problem" role="status">
          {problem}
        </NavLink>
      )}
      <main className="shell-page">
        <Routes>
          {pages.map(({ path, Component }) => (
            <Route key={path} path={path} element={<Component />} />
          ))}
          <Route path={SETTINGS_PATH} element={<SettingsPage />} />
          <Route path="*" element={<Navigate to={navItems[0]?.path ?? SETTINGS_PATH} replace />} />
        </Routes>
      </main>
      <nav className="shell-nav" aria-label="页面">
        {navItems.map(({ path, title }) => (
          <NavLink key={path} to={path} className="shell-link">
            {title}
          </NavLink>
        ))}
        <NavLink to={SETTINGS_PATH} className="shell-link">
          设置
        </NavLink>
      </nav>
    </div>
  );
}

/** 库打不开时，查询不会报错，列表只是一直空着。所以自己开一次，开不了就交给外面的 CrashScreen。 */
function useOpenedDb() {
  const db = useLocalDb();
  const [failure, setFailure] = useState<{ error: unknown } | null>(null);
  useEffect(() => {
    openLocalDb(db).catch((error: unknown) => setFailure({ error }));
  }, [db]);
  if (failure) throw failure.error;
}
