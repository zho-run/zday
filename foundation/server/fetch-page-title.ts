/**
 * 替用户去读一个网页的标题。网址是用户随手存下的，什么都可能是，
 * 所以只许连公网的网页端口，查过哪个地址就连哪个地址，时间和大小都有上限。
 */
import dns from "node:dns";
import { once } from "node:events";
import http, { type IncomingMessage } from "node:http";
import https from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";
import { pipeline, type Readable } from "node:stream";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";

const TIMEOUT_MS = 8_000;
const MAX_BYTES = 512 * 1024;
const MAX_REDIRECTS = 3;
const MAX_TITLE_CHARS = 200;

type Subnets = readonly (readonly [string, number])[];

const subnets = (family: "ipv4" | "ipv6", list: Subnets): BlockList => {
  const found = new BlockList();
  for (const [address, prefix] of list) found.addSubnet(address, prefix, family);
  return found;
};

const INSIDE_V4 = subnets("ipv4", [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
]);
const MAPPED_V4 = subnets("ipv6", [["::ffff:0:0", 96]]);
/** IPv6 只有这一段是公网单播；::1、fc00::/7、fe80::/10、64:ff9b::/96 这些都在它外面。 */
const GLOBAL_V6 = subnets("ipv6", [["2000::", 3]]);
/** 公网段里另有用途的：协议保留（含 Teredo）、文档示例、6to4（里面裹着任意 IPv4）。 */
const SPECIAL_V6 = subnets("ipv6", [
  ["2001::", 23],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["3fff::", 20],
]);

export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !INSIDE_V4.check(address, "ipv4");
  if (family !== 6) return false;
  // 映射地址：BlockList 会拿里面裹着的 IPv4 去比 IPv4 的规则
  if (MAPPED_V4.check(address, "ipv6")) return !INSIDE_V4.check(address, "ipv6");
  return GLOBAL_V6.check(address, "ipv6") && !SPECIAL_V6.check(address, "ipv6");
}

/** 只给测试换：测试里的服务器在本机的随机端口上，默认规则进不去。 */
export interface FetchLimits {
  isAllowedAddress?: (address: string) => boolean;
  allowedPorts?: readonly number[];
}

class BlockedAddressError extends Error {}

/**
 * 读出网页标题。没有标题、或这个网址不许连，返回 null；
 * 网络上的事（连不上、超时、对方一时出错）抛错，留给外面过一阵再试。
 */
export async function fetchPageTitle(
  address: string,
  { isAllowedAddress = isPublicAddress, allowedPorts = [80, 443] }: FetchLimits = {},
): Promise<string | null> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(new Error("取网页标题超时")), TIMEOUT_MS);

  // 把查过的地址直接交给连接用：另外再解析一次的话，对方可以这次给公网、下次给内网
  const lookup: LookupFunction = (hostname, options, done) => {
    dns.lookup(hostname, { ...options, all: true }, (error, found) => {
      if (error) return done(error, "");
      if (!found.every((each) => isAllowedAddress(each.address))) {
        return done(new BlockedAddressError(), "");
      }
      if (options.all) return done(null, found);
      done(null, found[0]?.address ?? "", found[0]?.family);
    });
  };
  const isReachable = ({ protocol, username, password, hostname, port }: URL) => {
    if (protocol !== "http:" && protocol !== "https:") return false;
    if (username !== "" || password !== "") return false;
    if (!allowedPorts.includes(Number(port || (protocol === "https:" ? 443 : 80)))) return false;
    // 网址里直接写地址的，连接时不会走 lookup，要在这里拦
    const literal = hostname.replace(/^\[|\]$/g, "");
    return isIP(literal) === 0 || isAllowedAddress(literal);
  };

  try {
    let url = URL.parse(address);
    for (let hop = 0; url && hop <= MAX_REDIRECTS; hop += 1) {
      if (!isReachable(url)) return null;
      const request = (url.protocol === "https:" ? https : http).request(url, {
        // 不复用连接：复用的连接不会再查一次地址
        agent: false,
        lookup,
        signal: abort.signal,
        headers: {
          Accept: "text/html",
          "Accept-Encoding": "identity",
          "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
          "User-Agent": "Mozilla/5.0 (compatible; zday-link-title)",
        },
      });
      // 拿到回应之后连接再出错没人接，会让整个服务器退出
      request.on("error", () => undefined);
      try {
        request.end();
        const [response] = (await once(request, "response", { signal: abort.signal })) as [IncomingMessage];
        const status = response.statusCode ?? 0;
        const { location } = response.headers;
        if ([301, 302, 303, 307, 308].includes(status) && location !== undefined) {
          url = URL.parse(location, url.href);
          continue;
        }
        if (status >= 500 || status === 408 || status === 429) throw new Error(`网页回了 ${status}`);
        const contentType = response.headers["content-type"] ?? "";
        if (status < 200 || status >= 300 || !/^\s*text\/html\b/i.test(contentType)) return null;
        const body = await readStart(response);
        // 超时掐断有时看着像正常结束，不能把半截网页当成「没有标题」
        abort.signal.throwIfAborted();
        return body && readTitle(decodePage(body, contentType));
      } finally {
        request.destroy();
      }
    }
    return null;
  } catch (error) {
    if (error instanceof BlockedAddressError) return null;
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

/** 读开头一段，够找标题就行。压缩的边解边数，解开很大的小包也撑不爆内存。压法不认识返回 null。 */
async function readStart(response: IncomingMessage): Promise<Buffer | null> {
  const encoding = (response.headers["content-encoding"] ?? "identity").trim().toLowerCase();
  const unpack = {
    identity: null,
    gzip: createGunzip,
    "x-gzip": createGunzip,
    deflate: createInflate,
    br: createBrotliDecompress,
  }[encoding];
  if (unpack === undefined) return null;
  const body: Readable = unpack ? pipeline(response, unpack(), () => undefined) : response;
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of body as AsyncIterable<Buffer>) {
    chunks.push(chunk);
    size += chunk.length;
    if (size >= MAX_BYTES) break;
  }
  return Buffer.concat(chunks).subarray(0, MAX_BYTES);
}

/**
 * 不少中文网站还是 GBK。响应头里写的优先，再看网页自己怎么说。
 * 正则里不许有两个挨着的 `\s*`：碰上几十万个空白，会让整个服务器停住几分钟，超时也掐不断。
 */
function decodePage(body: Buffer, contentType: string): string {
  const declared =
    /charset\s*=\s*["']?([\w.:-]+)/i.exec(contentType)?.[1] ??
    /<meta\s[^<>]*?charset\s*=\s*(?:["']\s*)?([\w.:-]+)/i.exec(body.toString("latin1"))?.[1];
  try {
    return new TextDecoder(declared ?? "utf-8").decode(body);
  } catch {
    return new TextDecoder().decode(body);
  }
}

// 下面找标签的几个正则都不许跨过太长一段：网页是别人写的，回溯起来能把服务器卡死

const META_TAG = /^<meta(?:[^<>"']|"[^"]*"|'[^']*')*>/i;
const ATTRIBUTE = /([^\s"'=<>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>]+)))?/g;
const MAX_META_TAGS = 200;
const MAX_META_CHARS = 4_000;

function findShareTitle(html: string): string | null {
  let seenCount = 0;
  for (const { index } of html.matchAll(/<meta\s/gi)) {
    seenCount += 1;
    if (seenCount > MAX_META_TAGS) break;
    const tag = META_TAG.exec(html.slice(index, index + MAX_META_CHARS))?.[0] ?? "";
    const attributes = new Map(
      [...tag.slice("<meta".length).matchAll(ATTRIBUTE)].map(([, name = "", double, single, bare]) => [
        name.toLowerCase(),
        double ?? single ?? bare ?? "",
      ]),
    );
    const kind = attributes.get("property") ?? attributes.get("name");
    if (kind?.toLowerCase() === "og:title") return attributes.get("content") ?? null;
  }
  return null;
}

function findPageTitle(html: string): string | null {
  const opening = /<title(?:\s[^<>]*)?>/i.exec(html);
  if (!opening) return null;
  const rest = html.slice(opening.index + opening[0].length);
  const end = rest.search(/<\/title/i);
  return end === -1 ? null : rest.slice(0, end);
}

const readTitle = (html: string): string | null =>
  cleanTitle(findShareTitle(html)) ?? cleanTitle(findPageTitle(html));

const ENTITIES = new Map(
  Object.entries({
    amp: "&",
    lt: "<",
    gt: ">",
    quot: '"',
    apos: "'",
    nbsp: " ",
    middot: "·",
    ndash: "–",
    mdash: "—",
    hellip: "…",
    lsquo: "‘",
    rsquo: "’",
    ldquo: "“",
    rdquo: "”",
  }),
);

function decodeEntity(whole: string, name: string): string {
  if (!name.startsWith("#")) return ENTITIES.get(name.toLowerCase()) ?? whole;
  const code = /^#x/i.test(name) ? Number.parseInt(name.slice(2), 16) : Number.parseInt(name.slice(1), 10);
  return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
}

function cleanTitle(raw: string | null): string | null {
  const title = (raw ?? "")
    .replace(/<[^<>]*>/g, "")
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, decodeEntity)
    .replace(/\s+/g, " ")
    .trim();
  // 按字截，免得把一个生僻字或表情劈成两半
  return title === "" ? null : Array.from(title).slice(0, MAX_TITLE_CHARS).join("");
}
