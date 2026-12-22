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

/** 连接改了就叫一声，别的标签页改的也算：几个标签页共用一个本机库，各连各的会互相清空重拉。 */
export function onConnectionChange(listener: () => void): () => void {
  // 别的标签页改的，浏览器只发 storage 事件；整个清空时 key 是 null
  const onStorage = ({ key }: StorageEvent) => {
    if (key === STORAGE_KEY || key === null) listener();
  };
  listeners.add(listener);
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}
