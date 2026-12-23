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
    throw new Error(`AUTH_TOKEN 太短，至少 ${MIN_TOKEN_LENGTH} 位。怎么生成见 deploy/.env.example`);
  }
  if (env.ALLOW_UNAUTHENTICATED_DEV === "1" && LOOPBACK_HOSTS.includes(env.HOST)) return null;
  throw new Error("没有配 AUTH_TOKEN，不能启动。只听本机的开发可以设 ALLOW_UNAUTHENTICATED_DEV=1");
}

/** 给外部程序的令牌，可以不配。它进得去的地方比主令牌少，所以两个不能是同一个。 */
export function readAgentToken(env: Record<string, string | undefined>): string | null {
  const token = env.AGENT_TOKEN;
  if (!token) return null;
  if (token.length < MIN_TOKEN_LENGTH) {
    throw new Error(`AGENT_TOKEN 太短，至少 ${MIN_TOKEN_LENGTH} 位。怎么生成见 deploy/.env.example`);
  }
  if (token === env.AUTH_TOKEN) {
    throw new Error("AGENT_TOKEN 不能和 AUTH_TOKEN 一样：外部程序会拿到全部权限");
  }
  return token;
}

/**
 * 除了健康检查，所有接口都要带对令牌。token 为 null 表示本机开发，不检查。
 * 外部程序的令牌只进得去 agentPaths 和它们下面的地址；进别处跟令牌错了回得一样。
 */
export function requireToken(
  token: string | null,
  agentToken: string | null = null,
  agentPaths: readonly string[] = [],
): MiddlewareHandler {
  return async (c, next) => {
    const given = c.req.header("Authorization") ?? "";
    const isOwner = token === null || isSameText(given, `Bearer ${token}`);
    const isAgent =
      agentToken !== null &&
      isSameText(given, `Bearer ${agentToken}`) &&
      agentPaths.some((path) => c.req.path === path || c.req.path.startsWith(`${path}/`));
    if (!isOwner && !isAgent) return c.json({ error: "令牌不对" }, 401);
    await next();
  };
}

/** 先散列成等长再比，从耗时上猜不出对了几位。 */
function isSameText(given: string, expected: string): boolean {
  const digest = (text: string) => createHash("sha256").update(text, "utf8").digest();
  return timingSafeEqual(digest(given), digest(expected));
}
