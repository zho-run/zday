import dns from "node:dns";
import { createServer, type RequestListener, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { brotliCompressSync, gzipSync } from "node:zlib";
import { afterEach, expect, test, vi } from "vitest";
import { fetchPageTitle, isPublicAddress } from "./fetch-page-title.ts";

const servers: Server[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    server.close();
  }
  vi.useRealTimers();
});

/** 本机起一个网页服务器（IPv4、IPv6 的本机地址都听），`hits` 记被访问过哪些路径。 */
async function serve(listener: RequestListener) {
  const hits: string[] = [];
  const server = createServer((request, response) => {
    hits.push(request.url ?? "");
    listener(request, response);
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const { port } = server.address() as AddressInfo;
  return { port, hits, url: (path = "/") => `http://127.0.0.1:${port}${path}` };
}

const page = (body: string | Uint8Array, headers: Record<string, string> = {}): RequestListener => {
  return (_, response) => {
    response.writeHead(200, { "Content-Type": "text/html", ...headers });
    response.end(body);
  };
};

/** 默认规则进不了本机，测试里单独放行 127.0.0.1 和测试服务器的端口。 */
const reading = (port: number) => ({
  isAllowedAddress: (address: string) => address === "127.0.0.1",
  allowedPorts: [port],
});
const readPage = async (listener: RequestListener) => {
  const { port, url } = await serve(listener);
  return fetchPageTitle(url(), reading(port));
};

test.each(["127.0.0.1", "localhost", "2130706433", "0x7f.1", "0.0.0.0", "[::1]", "[::ffff:127.0.0.1]"])(
  "指向本机的写法 %s：默认规则下一个请求都发不出去",
  async (host) => {
    const { port, hits } = await serve(page("<title>内部页面</title>"));
    expect(await fetchPageTitle(`http://${host}:${port}/`, { allowedPorts: [port] })).toBeNull();
    expect(hits).toEqual([]);
  },
);

test("内网、链路本地、运营商内网、保留段都不算公网地址", () => {
  const inside = [
    "10.1.2.3",
    "172.16.0.1",
    "172.31.255.255",
    "192.168.1.1",
    "169.254.169.254",
    "100.64.0.1",
    "100.127.255.255",
    "0.1.2.3",
    "192.0.0.1",
    "198.18.0.1",
    "224.0.0.1",
    "240.0.0.1",
    "255.255.255.255",
    "::",
    "::1",
    "fc00::1",
    "fd12:3456::1",
    "fe80::1",
    "ff02::1",
    "::ffff:10.0.0.1",
    "::ffff:a9fe:a9fe",
    "64:ff9b::a00:1",
    "2002:a00:1::1",
    "2001::1",
    "不是地址",
  ];
  expect(inside.filter(isPublicAddress)).toEqual([]);
  const outside = [
    "8.8.8.8",
    "100.63.255.255",
    "172.32.0.1",
    "93.184.216.34",
    "2606:4700::1111",
    "::ffff:8.8.8.8",
  ];
  expect(outside.filter(isPublicAddress)).toEqual(outside);
});

/** 接管域名解析（Node 自己连接时用的也是它）。第几次问就给第几组地址，问多了一直给最后一组。 */
const answerDns = (...answers: string[][]) => {
  let asked = 0;
  vi.spyOn(dns, "lookup").mockImplementation(((_: string, options: { all?: boolean }, done: unknown) => {
    const addresses = answers[Math.min(asked, answers.length - 1)] as string[];
    asked += 1;
    const found = addresses.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));
    const reply = done as (error: null, ...result: unknown[]) => void;
    if (options.all) reply(null, found);
    else reply(null, found[0]?.address, found[0]?.family);
  }) as never);
};

test.each([
  ["另一个内网写法", "[::1]"],
  ["解析到内网的域名", "inside.invalid"],
])("跳转到%s：不跟过去", async (_, host) => {
  answerDns(["::1"]);
  const { port, hits, url } = await serve((request, response) => {
    if (request.url === "/secret") return page("<title>内部页面</title>")(request, response);
    response.writeHead(302, { Location: `http://${host}:${port}/secret` });
    response.end();
  });
  expect(await fetchPageTitle(url(), reading(port))).toBeNull();
  expect(hits).toEqual(["/"]);
});

test("域名解析出几个地址，有一个在内网就整个不连", async () => {
  const { port, hits } = await serve(page("<title>内部页面</title>"));
  answerDns(["127.0.0.1", "::1"]);
  expect(await fetchPageTitle(`http://two-faced.invalid:${port}/`, reading(port))).toBeNull();
  expect(hits).toEqual([]);
});

test("连的就是查过的那个地址：域名第二次解析给了内网地址也连不过去", async () => {
  const reached: string[] = [];
  const { port } = await serve((request, response) => {
    reached.push(request.socket.localAddress ?? "");
    page("<title>查过的那台</title>")(request, response);
  });
  answerDns(["127.0.0.1"], ["::1"]);
  expect(await fetchPageTitle(`http://rebind.invalid:${port}/`, reading(port))).toBe("查过的那台");
  expect(reached).toEqual([expect.stringContaining("127.0.0.1")]);
});

test("80、443 以外的端口不连", async () => {
  const { hits, url } = await serve(page("<title>别的服务</title>"));
  expect(await fetchPageTitle(url(), { isAllowedAddress: () => true })).toBeNull();
  expect(hits).toEqual([]);
});

test("网址里带用户名密码的、不是网页协议的不取", async () => {
  const { port, hits } = await serve(page("<title>要登录的</title>"));
  expect(await fetchPageTitle(`http://name:word@127.0.0.1:${port}/`, reading(port))).toBeNull();
  expect(await fetchPageTitle(`ftp://127.0.0.1:${port}/`, reading(port))).toBeNull();
  expect(await fetchPageTitle("不是网址", reading(port))).toBeNull();
  expect(hits).toEqual([]);
});

/** 「中文标题」的 GBK 写法。 */
const GBK_TITLE = [0xd6, 0xd0, 0xce, 0xc4, 0xb1, 0xea, 0xcc, 0xe2];
const gbkPage = (head: string) =>
  Buffer.concat([Buffer.from(`${head}<title>`), Buffer.from(GBK_TITLE), Buffer.from("</title>")]);

test.each([
  ["响应头里写着", "", { "Content-Type": "text/html; charset=GBK" }],
  ["网页里写着", '<meta charset="gbk">', {}],
  ["网页里用老写法写着", '<meta http-equiv="Content-Type" content="text/html; charset=gb2312">', {}],
])("GBK 网页（%s）标题不是乱码", async (_, head, headers) => {
  expect(await readPage(page(gbkPage(head), headers))).toBe("中文标题");
});

test.each([
  [
    "有分享标题就用分享标题，属性顺序不限",
    '<title>网站名</title><meta content="a > b 的文章" property="og:title">',
    "a > b 的文章",
  ],
  ["分享标题是空的退回网页标题", '<meta property="og:title" content=" "><title>网页标题</title>', "网页标题"],
  [
    "去掉标签、换掉转义、合并空白",
    "<title>\n  A &amp; B <b>&#20013;&#x6587;</b>&nbsp;&mdash; &constructor; </title>",
    "A & B 中文 — &constructor;",
  ],
  ["太长的截到 200 字，不把一个字劈成两半", `<title>${"𠮷".repeat(300)}</title>`, "𠮷".repeat(200)],
  ["没有标题", "<p>只有正文</p>", null],
])("%s", async (_, html, title) => {
  expect(await readPage(page(html))).toBe(title);
});

test("不是网页的（图片、下载、接口数据）不读出标题", async () => {
  expect(await readPage(page("<title>假的</title>", { "Content-Type": "application/json" }))).toBeNull();
});

test.each([
  ["gzip", gzipSync],
  ["br", brotliCompressSync],
])("服务器硬要用 %s 压缩也读得出来", async (encoding, compress) => {
  const body = compress("<title>压过的</title>");
  expect(await readPage(page(body, { "Content-Encoding": encoding }))).toBe("压过的");
});

test("网页里塞几十万个空白也卡不住服务器", async () => {
  // 写坏时这几个网页各要几十秒到几分钟，一个都等不到
  const blank = " ".repeat(300_000);
  for (const html of [`<meta charset=${blank}`, `<meta charset="${blank}`, `<meta charset${blank}`]) {
    expect(await readPage(page(html))).toBeNull();
  }
}, 5_000);

const HUGE = `${" ".repeat(600 * 1024)}<title>埋得太深</title>`;
test.each([
  ["原样发的大网页", HUGE, {}],
  ["压缩得很小、解开很大的网页", gzipSync(HUGE), { "Content-Encoding": "gzip" }],
])("%s：只读前 512 KB", async (_, body, headers) => {
  expect(await readPage(page(body, headers))).toBeNull();
});

test("塞满半截标签的网页很快看完，不会把服务器卡住", async () => {
  expect(await readPage(page('<meta a="'.repeat(60_000)))).toBeNull();
}, 3_000);

test.each([
  [3, "到了"],
  [4, null],
])("连着跳 %i 次", async (hops, title) => {
  const { port, url } = await serve((request, response) => {
    const hop = Number(request.url?.slice(1));
    if (hop === hops) return page("<title>到了</title>")(request, response);
    response.writeHead(301, { Location: `/${hop + 1}` });
    response.end();
  });
  expect(await fetchPageTitle(url("/0"), reading(port))).toBe(title);
});

const status = (code: number): RequestListener => {
  return (_, response) => {
    response.writeHead(code, { "Content-Type": "text/html" });
    response.end("<title>出错页</title>");
  };
};

test("网页不存在就是没有标题；对方一时出错要抛错，留着下次再试", async () => {
  expect(await readPage(status(404))).toBeNull();
  await expect(readPage(status(503))).rejects.toThrow(/503/);
  await expect(readPage(status(429))).rejects.toThrow(/429/);
});

test("对方一直不回话：8 秒后放弃并抛错", async () => {
  const asked = Promise.withResolvers<void>();
  const { port, url } = await serve(() => asked.resolve());
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const outcome = fetchPageTitle(url(), reading(port)).catch(() => "放弃了");
  await asked.promise;
  await vi.advanceTimersByTimeAsync(8_000);
  expect(await outcome).toBe("放弃了");
});
