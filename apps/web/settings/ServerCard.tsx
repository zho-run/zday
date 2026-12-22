import { useCallback, useEffect, useState } from "react";
import { type ServerVersion, serverVersionSchema, updateReportSchema } from "#core/server-reports.ts";
import { onConnectionChange, readConnection } from "#foundation/client/connection.ts";
import { shellKind } from "#foundation/client/shell-kind.ts";
import {
  createServerRequests,
  RefusedError,
  ServerFailedError,
  type ServerRequests,
} from "#foundation/client/sync/request.ts";
import { Problem } from "./Problem.tsx";
import "./server-card.css";

declare const __BUILD_ID__: string;
/** 测试不走网页的打包配置，那里没有这个值。 */
const WEB_BUILD = typeof __BUILD_ID__ === "string" ? __BUILD_ID__ : "dev";
const POLL_MS = 3_000;
const GIVE_UP_MS = 180_000;

/** 点了「更新服务器」之后走到哪了。 */
const PROGRESS = {
  sending: "正在发出…",
  waiting: "已经告诉服务器了，等它开始…",
  running: "正在更新，一般要几分钟…",
  restarting: "服务器正在重启…",
  succeeded: "服务器更新好了",
};
const PROBLEMS = {
  lost: "还没恢复，去服务器上看看",
  notStarted: "等了 3 分钟还没开始更新，去服务器上看看",
  failed: "没更新成，看看下面的记录",
  notInstalled: "服务器上还没装更新器，装法见部署说明",
  sendFailed: "没发出去，看看能不能连上服务器，再点一次",
};
type Phase = keyof typeof PROGRESS | keyof typeof PROBLEMS;

export function ServerCard() {
  // 换了服务器，上一台的版本和更新进度都作废，整块重来
  const [revision, setRevision] = useState(0);
  useEffect(() => onConnectionChange(() => setRevision((count) => count + 1)), []);
  return <ServerStatus key={revision} />;
}

function ServerStatus() {
  const [requests] = useState(() => createServerRequests(readConnection()));
  const [version, setVersion] = useState<ServerVersion | null>(null);
  const [loadProblem, setLoadProblem] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase | null>(null);
  const [log, setLog] = useState("");
  // 有值表示正在盯一次更新。记着点按钮之前那次的结束时刻，才不会把上次的结果当成这次的
  const [watching, setWatching] = useState<{ previousFinishedAt: string | null } | null>(null);

  const loadVersion = useCallback(async () => {
    try {
      setVersion(serverVersionSchema.parse(await requests.read("/api/server/version")));
      setLoadProblem(null);
    } catch (error) {
      setLoadProblem(describeLoadFailure(error));
    }
  }, [requests]);

  useEffect(() => {
    void loadVersion();
  }, [loadVersion]);

  useEffect(() => {
    if (!watching) return;
    const startedAt = Date.now();
    let lostSince: number | null = null;
    let hasStarted = false;
    let isStopped = false;
    const check = async () => {
      const report = await readUpdate(requests).catch(() => null);
      if (isStopped) return;
      if (!report) {
        // 换容器那一会儿本来就连不上（或者反向代理回 502），不算出错
        lostSince ??= Date.now();
        setPhase(Date.now() - lostSince > GIVE_UP_MS ? "lost" : "restarting");
      } else {
        lostSince = null;
        if (report.status === "running") {
          hasStarted = true;
          setPhase("running");
        } else if (report.status !== "idle" && report.finishedAt !== watching.previousFinishedAt) {
          setPhase(report.status);
          setLog(report.logTail);
          setWatching(null);
          void loadVersion();
          return;
        } else if (!hasStarted) {
          setPhase(Date.now() - startedAt > GIVE_UP_MS ? "notStarted" : "waiting");
        }
      }
      timer = setTimeout(check, POLL_MS);
    };
    let timer = setTimeout(check, POLL_MS);
    return () => {
      isStopped = true;
      clearTimeout(timer);
    };
  }, [watching, requests, loadVersion]);

  const update = async () => {
    setPhase("sending");
    setLog("");
    try {
      const before = await readUpdate(requests);
      await requests.request("/api/server/update", {});
      setPhase("waiting");
      setWatching({ previousFinishedAt: before.finishedAt });
    } catch (error) {
      console.error("没请求成更新：", error);
      setPhase(error instanceof ServerFailedError && error.status === 503 ? "notInstalled" : "sendFailed");
    }
  };

  const canUpdate = version?.updateAvailable === true && !watching && phase !== "sending";
  return (
    <section className="ds-card settings-card">
      <h2 className="ds-text-h2">服务器</h2>
      <p className="settings-status">{loadProblem ?? (version ? describeVersion(version) : "正在查版本…")}</p>
      <p className="settings-status">网页版本 {WEB_BUILD}</p>
      {canUpdate && (
        <button type="button" className="ds-btn" onClick={() => void update()}>
          更新服务器
        </button>
      )}
      {phase && phase in PROGRESS && (
        <p className="settings-status" role="status">
          {PROGRESS[phase as keyof typeof PROGRESS]}
          {phase === "succeeded" && shellKind() === "web" && "，刷新一下页面，网页也换成新的"}
        </p>
      )}
      {phase && phase in PROBLEMS && <Problem>{PROBLEMS[phase as keyof typeof PROBLEMS]}</Problem>}
      {phase === "failed" && log && (
        <details className="server-log">
          <summary>更新记录</summary>
          <pre>{log}</pre>
        </details>
      )}
    </section>
  );
}

async function readUpdate(requests: ServerRequests) {
  return updateReportSchema.parse(await requests.read("/api/server/update"));
}

function describeVersion({ running, updateAvailable }: ServerVersion): string {
  const name = running ? `服务器版本 ${running.slice(0, 7)}` : "服务器没说自己是哪一版";
  if (updateAvailable === null) return `${name}，查不到有没有新版`;
  return `${name}，${updateAvailable ? "有新版" : "已是最新"}`;
}

function describeLoadFailure(error: unknown): string {
  if (error instanceof RefusedError) return "令牌不对，查不到服务器版本";
  if (error instanceof ServerFailedError) return "服务器出了点问题，查不到版本，过一会儿再打开这页看看";
  return "连不上服务器，查不到版本";
}
