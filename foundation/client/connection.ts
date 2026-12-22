/** 连哪个服务器、用什么令牌。只存在这台设备上，不同步。 */
export interface Connection {
  /** 空的就是网页自己所在的地方。 */
  baseUrl: string;
  token: string;
}

const STORAGE_KEY = "zday-connection";
const listeners = new Set<() => void>();

export function readConnection(): Connection {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}") as Partial<Connection>;
    return { baseUrl: saved.baseUrl ?? "", token: saved.token ?? "" };
  } catch {
    return { baseUrl: "", token: "" };
  }
}

export function writeConnection({ baseUrl, token }: Connection): void {
  const next = { baseUrl: baseUrl.trim().replace(/\/+$/, ""), token: token.trim() };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  for (const listener of listeners) listener();
}

export function onConnectionChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
