import { z } from "zod";
import type { ServerVersion } from "#core/server-reports.ts";

const REPOSITORY = "HaiouZh/zday";
// 只认整个 ci 都成功的那次：镜像是它里面最后一步推的，取到的提交一定拉得到
const LATEST_RUN_URL = `https://api.github.com/repos/${REPOSITORY}/actions/workflows/ci.yml/runs?branch=main&status=success&event=push&per_page=1`;
const KEEP_MS = 600_000;
/** 查不到也要记一会儿：不带令牌的接口一小时只给几十次，反复打会一直查不到。 */
const KEEP_FAILED_MS = 60_000;
const TIMEOUT_MS = 5_000;

const latestRunSchema = z.object({
  workflow_runs: z.array(z.object({ head_sha: z.string().regex(/^[0-9a-f]{40}$/) })),
});

export function createVersionCheck(running: string | null): () => Promise<ServerVersion> {
  let latest: Promise<string | null> | null = null;
  let staleAt = Number.POSITIVE_INFINITY;
  const readLatest = () => {
    if (!latest || Date.now() >= staleAt) {
      // 还没查回来时再来的请求，都等这一次
      staleAt = Number.POSITIVE_INFINITY;
      latest = fetchLatestSha().then((sha) => {
        staleAt = Date.now() + (sha ? KEEP_MS : KEEP_FAILED_MS);
        return sha;
      });
    }
    return latest;
  };
  return async () => {
    const sha = await readLatest();
    return { running, latest: sha, updateAvailable: running && sha ? running !== sha : null };
  };
}

async function fetchLatestSha(): Promise<string | null> {
  try {
    const response = await fetch(LATEST_RUN_URL, {
      headers: { Accept: "application/vnd.github+json", "User-Agent": "zday-server" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`GitHub 回了 ${response.status}`);
    return latestRunSchema.parse(await response.json()).workflow_runs[0]?.head_sha ?? null;
  } catch (error) {
    console.warn("查不到最新版本：", error);
    return null;
  }
}
