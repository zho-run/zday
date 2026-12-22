import type { Connection } from "../connection.ts";
import type { SyncRequest } from "./sync-once.ts";

/** 半死的网络会让请求一直挂着，后面的同步全堵住。 */
const REQUEST_TIMEOUT_MS = 30_000;

/** 服务器不认这个令牌。重试没有用，等人来改。 */
export class RefusedError extends Error {
  constructor() {
    super("服务器不认这个令牌");
    this.name = "RefusedError";
  }
}

/** 连不上，或服务器一时答不了。过一会儿再试。 */
export class UnreachableError extends Error {
  readonly retryAfterMs: number | undefined;
  constructor(message: string, retryAfterMs?: number) {
    super(message);
    this.name = "UnreachableError";
    this.retryAfterMs = retryAfterMs;
  }
}

export interface ServerRequests {
  request: SyncRequest;
  openStream(signal: AbortSignal): Promise<Response>;
}

export function createServerRequests({ baseUrl, token }: Connection): ServerRequests {
  const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};

  const send = async (path: string, init: RequestInit): Promise<Response> => {
    const response = await fetch(`${baseUrl}${path}`, init).catch((error: unknown) => {
      throw new UnreachableError(`连不上服务器：${String(error)}`);
    });
    if (response.status === 401) throw new RefusedError();
    if (!response.ok) throw new UnreachableError(`服务器回了 ${response.status}`, readRetryAfter(response));
    return response;
  };

  return {
    request: async (path, body) => {
      const response = await send(path, {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      return response.json().catch(() => {
        // 酒店、机场的登录页会拿网页冒充回应；收到一半断了也走这里
        throw new UnreachableError("回来的不是数据");
      });
    },
    openStream: (signal) => send("/api/sync/stream", { headers, signal }),
  };
}

function readRetryAfter(response: Response): number | undefined {
  const seconds = Number(response.headers.get("Retry-After"));
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : undefined;
}
