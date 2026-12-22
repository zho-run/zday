import type { Connection } from "../connection.ts";

/** 半死的网络会让请求一直挂着，后面的同步全堵住。 */
const REQUEST_TIMEOUT_MS = 30_000;
/** 服务器让等再久也最多等这么久，不然写错一个数，这台设备就再也不同步了。 */
const MAX_RETRY_AFTER_MS = 3_600_000;

/** 服务器不认这个令牌。重试没有用，等人来改。 */
export class RefusedError extends Error {
  constructor() {
    super("服务器不认这个令牌");
    this.name = "RefusedError";
  }
}

/** 没连上服务器。过一会儿再试。 */
export class UnreachableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnreachableError";
  }
}

/** 连上了，但服务器回了错误码。也会再试，不过要让人看到码：地址填错、服务器出错，看网络是看不出来的。 */
export class ServerFailedError extends Error {
  readonly status: number;
  readonly retryAfterMs: number | undefined;
  constructor(response: Response) {
    super(`服务器回了 ${response.status}`);
    this.name = "ServerFailedError";
    this.status = response.status;
    this.retryAfterMs = readRetryAfter(response);
  }
}

export interface ServerRequests {
  /** POST 一个接口。同步那两个接口也走它。 */
  request(path: string, body: unknown): Promise<unknown>;
  /** 读一个接口（GET）。 */
  read(path: string): Promise<unknown>;
  openStream(signal: AbortSignal): Promise<Response>;
}

export function createServerRequests({ baseUrl, token }: Connection): ServerRequests {
  const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};

  const send = async (path: string, init: RequestInit): Promise<Response> => {
    const response = await fetch(`${baseUrl}${path}`, init).catch((error: unknown) => {
      throw new UnreachableError(`连不上服务器：${String(error)}`);
    });
    if (response.status === 401) throw new RefusedError();
    if (!response.ok) throw new ServerFailedError(response);
    return response;
  };

  const readReply = async (path: string, init: RequestInit): Promise<unknown> => {
    const response = await send(path, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    return response.json().catch(() => {
      // 酒店、机场的登录页会拿网页冒充回应；收到一半断了也走这里
      throw new UnreachableError("回来的不是数据");
    });
  };

  return {
    request: (path, body) =>
      readReply(path, {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }),
    read: (path) => readReply(path, { headers }),
    openStream: (signal) => send("/api/sync/stream", { headers, signal }),
  };
}

function readRetryAfter(response: Response): number | undefined {
  const seconds = Number(response.headers.get("Retry-After"));
  return Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds * 1000, MAX_RETRY_AFTER_MS) : undefined;
}
