/**
 * 安卓外壳发请求走两条道：网页的 fetch 和原生的 CapacitorHttp。两边的连接池互不相干，
 * 实测两个方向都卡过：一条连着发不出去时另一条是通的。
 * 同一个请求服务器可能收到两份，所以只给能重发的用：推送带 requestId，只落一次。
 */

/** 主路这么久还没回，就另发一份。 */
export const NATIVE_DELAY_MS = 2_000;
const NATIVE_TIMEOUT_MS = 30_000;
const STATUSES_WITHOUT_BODY = [204, 205, 304];

export interface LaneRequest {
  method: string;
  headers: Record<string, string>;
  body: string;
  signal: AbortSignal;
}

/**
 * 谁先带着服务器的回应回来就用谁，回的是错误码也算数。两条都没连上才报错。
 */
export function fetchOnTwoLanes(url: string, request: LaneRequest): Promise<Response> {
  return new Promise((resolve, reject) => {
    const web = new AbortController();
    let running = 1;
    let hasNativeStarted = false;
    let isSettled = false;
    const settle = () => {
      isSettled = true;
      clearTimeout(timer);
    };
    const lose = (error: unknown) => {
      running -= 1;
      if (running > 0 || isSettled) return;
      settle();
      reject(error);
    };
    const startNative = () => {
      if (hasNativeStarted || isSettled) return;
      hasNativeStarted = true;
      running += 1;
      // 原生请求取消不掉，输了就不理它；失败在这里接住，不会变成没人接的报错
      fetchNatively(url, request).then((response) => {
        if (isSettled) return;
        settle();
        web.abort();
        resolve(response);
      }, lose);
    };
    const timer = setTimeout(startNative, NATIVE_DELAY_MS);
    // 主路赢了以后正文可能还在收，总时限到了也要能掐掉，所以这个监听不摘
    request.signal.addEventListener("abort", () => {
      settle();
      web.abort(request.signal.reason);
      reject(request.signal.reason);
    });
    fetch(url, { ...request, signal: web.signal }).then(
      (response) => {
        if (isSettled) return;
        settle();
        resolve(response);
      },
      (error: unknown) => {
        startNative();
        lose(error);
      },
    );
  });
}

async function fetchNatively(url: string, { method, headers, body }: LaneRequest): Promise<Response> {
  const { CapacitorHttp } = await import("@capacitor/core");
  const reply = await CapacitorHttp.request({
    url,
    method,
    headers,
    data: body,
    connectTimeout: NATIVE_TIMEOUT_MS,
    readTimeout: NATIVE_TIMEOUT_MS,
  });
  // 回来的内容有时已经被解析成对象，有时还是字符串
  const text = typeof reply.data === "string" ? reply.data : JSON.stringify(reply.data);
  return new Response(STATUSES_WITHOUT_BODY.includes(reply.status) ? null : text, {
    status: reply.status,
    headers: reply.headers,
  });
}
