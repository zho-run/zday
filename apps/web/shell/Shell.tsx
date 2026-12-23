import { useLiveQuery } from "dexie-react-hooks";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Link, Navigate, NavLink, Route, Routes, useLocation } from "react-router";
import { dayOf } from "#core/day.ts";
import type { FeatureDefine } from "#core/feature-define.ts";
import { hiddenPartsSetting, timeZoneSetting } from "#core/settings.ts";
import { useNow } from "#foundation/client/clock.ts";
import type { FeatureClient, FeaturePage } from "#foundation/client/feature-client.ts";
import { openLocalDb } from "#foundation/client/local-db.ts";
import { recordUse } from "#foundation/client/record-use.ts";
import { useLocalDb } from "#foundation/client/rows.ts";
import { readSetting } from "#foundation/client/settings.ts";
import { useSyncState } from "#foundation/client/sync/run-sync.ts";
import { searchPart } from "../../shared/shell-parts.ts";
import { DayPage } from "../pages/DayPage.tsx";
import { SearchPage } from "../pages/SearchPage.tsx";
import { SettingsPage } from "../pages/SettingsPage.tsx";
import { describeSync } from "./describe-sync.ts";
import { HiddenNotice } from "./HiddenNotice.tsx";
import { type HiddenParts, isHidden } from "./hidden-parts.ts";
import { useScrollMemory } from "./scroll-memory.ts";

const SETTINGS_PATH = "/settings";

/** 外壳：今天、搜索、设置是它自己的，其余的入口、块和页面都从登记的功能里来。 */
export function Shell({
  features,
  defines,
}: {
  features: readonly FeatureClient[];
  defines: readonly FeatureDefine[];
}) {
  useOpenedDb();
  const now = useNow();
  const settings = useLoadedSettings();
  const hidden = settings?.hidden;
  const problem = describeSync(useSyncState(), settings?.timeZone ?? timeZoneSetting.fallback).problem;
  const { pathname } = useLocation();
  const page = useRef<HTMLElement>(null);
  const scrollToTop = useScrollMemory(page);
  /** 再点一次当前的标签：回到顶上。 */
  const scrollIfShown = (path: string) => () => {
    if (pathname === path) scrollToTop();
  };
  const isOnDay = pathname === "/" || pathname.startsWith("/day/");
  // 热键小条那一页只在桌面外壳的小窗口里画；在这里打开它就回今天页
  const pages = features.flatMap(({ id, pages = [], hotkeyPage }) =>
    pages
      .filter((page) => page.path !== hotkeyPage?.path)
      .map((page) => ({ ...page, partId: page.partId ?? id, featureId: id })),
  );
  const navPages = hidden
    ? pages.filter(
        ({ inNav, featureId, partId }) => inNav && !isHidden(hidden, featureId) && !isHidden(hidden, partId),
      )
    : [];

  return (
    <div className="shell">
      <p className="shell-preview">预览，切换时会清空</p>
      {problem && (
        <NavLink to={SETTINGS_PATH} className="shell-problem" role="status">
          {problem}
        </NavLink>
      )}
      <main ref={page} className="shell-page">
        {settings && (
          <PageRoutes
            features={features}
            defines={defines}
            pages={pages}
            hidden={settings.hidden}
            today={dayOf(now, settings.timeZone)}
            timeZone={settings.timeZone}
          />
        )}
      </main>
      <nav className="shell-nav" aria-label="页面">
        <Link
          to="/"
          className={isOnDay ? "shell-link active" : "shell-link"}
          aria-current={isOnDay ? "page" : undefined}
          onClick={scrollIfShown("/")}
        >
          今天
        </Link>
        {navPages.map(({ path, title }) => (
          <NavLink key={path} to={path} className="shell-link" onClick={scrollIfShown(path)}>
            {title}
          </NavLink>
        ))}
        <NavLink to={SETTINGS_PATH} className="shell-link" onClick={scrollIfShown(SETTINGS_PATH)}>
          设置
        </NavLink>
      </nav>
    </div>
  );
}

function PageRoutes({
  features,
  defines,
  pages,
  hidden,
  today,
  timeZone,
}: {
  features: readonly FeatureClient[];
  defines: readonly FeatureDefine[];
  pages: readonly (FeaturePage & { partId: string; featureId: string })[];
  hidden: HiddenParts;
  today: string;
  timeZone: string;
}) {
  const shared = { features, defines, hidden, today };
  const dayPage = <DayPage {...shared} timeZone={timeZone} />;
  return (
    <Routes>
      <Route path="/" element={dayPage} />
      <Route path="/day/:day" element={dayPage} />
      <Route
        path="/search"
        element={
          isHidden(hidden, searchPart.id) ? (
            <HiddenNotice ids={[searchPart.id]} today={today} />
          ) : (
            <SearchPage {...shared} timeZone={timeZone} />
          )
        }
      />
      <Route path={SETTINGS_PATH} element={<SettingsPage {...shared} />} />
      {pages.map(({ path, inNav, featureId, partId, Component }) => {
        const hiding = [...new Set([featureId, partId])].filter((id) => id in hidden);
        const page = <Component />;
        return (
          <Route
            key={path}
            path={path}
            element={
              hiding.length > 0 ? (
                <HiddenNotice key={path} ids={hiding} today={today} />
              ) : inNav ? (
                page
              ) : (
                <OpenedPage key={path} partId={partId}>
                  {page}
                </OpenedPage>
              )
            }
          />
        );
      })}
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

/** 不在导航里的页面，进来一次记一次「打开」。 */
function OpenedPage({ partId, children }: { partId: string; children: ReactNode }) {
  const db = useLocalDb();
  const hasRecorded = useRef(false);
  useEffect(() => {
    if (hasRecorded.current) return;
    hasRecorded.current = true;
    void recordUse(db, partId, "open");
  }, [db, partId]);
  return children;
}

/**
 * 藏了哪些、用哪个时区；读出来之前是 undefined，这时不画页面。
 * 不等的话，藏起来的东西会闪一下、还记成「打开过」。
 * 「今天」也得拿这里读到的时区算：useToday() 分不清时区是读到的还是默认值，
 * 默认值和设置差一天时，打开过去某天会被当成今天弹走。
 */
function useLoadedSettings(): { hidden: HiddenParts; timeZone: string } | undefined {
  const db = useLocalDb();
  return useLiveQuery(
    async () => ({
      hidden: await readSetting(db, hiddenPartsSetting),
      timeZone: await readSetting(db, timeZoneSetting),
    }),
    [db],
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
