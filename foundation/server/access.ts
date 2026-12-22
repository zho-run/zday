import { createHash, timingSafeEqual } from "node:crypto";
import type { MiddlewareHandler } from "hono";

/** 挡住随手填的短口令：服务器放在公网上，几位数一会儿就试出来了。 */
const MIN_TOKEN_LENGTH = 24;
const LOOPBACK_HOSTS: readonly (string | undefined)[] = [undefined, "", "127.0.0.1", "localhost", "::1"];

/** 读访问令牌。没配就不启动：忘了配等于把全部记录公开。只有只听本机的开发能明说不要。 */
export function readAccessToken(env: Record<string, string | undefined>): string | null {
  const token = env.AUTH_TOKEN;
  if (token) {
    if (token.length >= MIN_TOKEN_LENGTH) return token;
    throw new Error(`AUTH_TOKEN 太短，至少 ${MIN_TOKEN_LENGTH} 位。怎么生成见 .env.example`);
  }
  if (env.ALLOW_UNAUTHENTICATED_DEV === "1" && LOOPBACK_HOSTS.includes(env.HOST)) return null;
  throw new Error("没有配 AUTH_TOKEN，不能启动。只听本机的开发可以设 ALLOW_UNAUTHENTICATED_DEV=1");
}

/** 除了健康检查，所有接口都要带对令牌。token 为 null 表示本机开发，不检查。 */
export function requireToken(token: string | null): MiddlewareHandler {
  return async (c, next) => {
    if (token !== null && !isSameText(c.req.header("Authorization") ?? "", `Bearer ${token}`)) {
      return c.json({ error: "令牌不对" }, 401);
    }
    await next();
  };
}

/** 先散列成等长再比，从耗时上猜不出对了几位。 */
function isSameText(given: string, expected: string): boolean {
  const digest = (text: string) => createHash("sha256").update(text, "utf8").digest();
  return timingSafeEqual(digest(given), digest(expected));
}
