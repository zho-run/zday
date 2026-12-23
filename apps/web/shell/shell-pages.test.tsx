// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { type ComponentType, useState } from "react";
import { Link, MemoryRouter, useLocation, useNavigate } from "react-router";
import { afterEach, expect, test, vi } from "vitest";
import type { FeatureDefine } from "#core/feature-define.ts";
import { hiddenPartsSetting, keptPartsSetting, timeZoneSetting } from "#core/settings.ts";
import type { FeatureClient, SearchHit } from "#foundation/client/feature-client.ts";
import { LocalDb } from "#foundation/client/local-db.ts";
import { LocalDbContext } from "#foundation/client/rows.ts";
import { readSetting, saveSetting } from "#foundation/client/settings.ts";
import { RunningSyncContext, type SyncState } from "#foundation/client/sync/run-sync.ts";
import { Shell } from "./Shell.tsx";

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** 上海时间 12 月 22 日（周二）23:59。 */
const BEFORE_MIDNIGHT = "2026-12-22T15:59:00.000Z";

let openedCount = 0;
const createDb = () => {
  openedCount += 1;
  return new LocalDb({ tables: [], name: `shell-pages-${openedCount}` });
};

const synced: SyncState = { phase: "idle", failure: null, waiting: 0, blocked: 0, lastSyncedAt: null };
const sync = {
  getState: () => synced,
  subscribe: () => () => undefined,
  restart: () => undefined,
  realign: async () => undefined,
  takeServerData: async () => undefined,
  stop: () => undefined,
};

function Address() {
  const { pathname, hash } = useLocation();
  const navigate = useNavigate();
  return (
    <>
      <output aria-label="地址">{pathname + hash}</output>
      <button type="button" onClick={() => navigate(-1)}>
        浏览器返回
      </button>
    </>
  );
}
const address = () => screen.getByRole("status", { name: "地址" }).textContent;

const open = (
  path: string,
  features: readonly FeatureClient[],
  { defines = [], db = createDb() }: { defines?: readonly FeatureDefine[]; db?: LocalDb } = {},
) => {
  render(
    <LocalDbContext value={db}>
      <RunningSyncContext value={sync}>
        <MemoryRouter initialEntries={[path]}>
          <Shell features={features} defines={defines} />
          <Address />
        </MemoryRouter>
      </RunningSyncContext>
    </LocalDbContext>,
  );
  return db;
};

const stopClockAt = (moment: string) => {
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  vi.setSystemTime(new Date(moment));
};
const passMidnight = () => act(() => vi.advanceTimersByTime(120_000));

const defineOf = (id: string, name: string, extra: Partial<FeatureDefine> = {}): FeatureDefine => ({
  id,
  name,
  purpose: "测试用",
  tables: [],
  lifecycle: { countsWhen: "用一次", hideWhen: { weeks: 4, fewerThan: 1 } },
  ...extra,
});

const showing =
  (name: string) =>
  ({ day }: { day: string }) => (
    <p>
      {name} {day}
    </p>
  );
const blockClient = (id: string, order: number, Component: ComponentType<{ day: string }>) => ({
  id,
  dayBlocks: [{ order, Component }],
});

function Draft({ day }: { day: string }) {
  const [text, setText] = useState("");
  return (
    <label>
      草稿 {day}
      <input value={text} onChange={(event) => setText(event.target.value)} />
    </label>
  );
}

function FragileOn22({ day }: { day: string }) {
  if (day === "2026-12-22") throw new Error("坏了");
  return <p>好了 {day}</p>;
}

const uses = async (db: LocalDb) =>
  Object.fromEntries(
    Object.entries((await db.readState("uses")) ?? {}).map(([key, count]) => {
      const [, part, action] = JSON.parse(key) as string[];
      return [`${part}:${action}`, count];
    }),
  );

test("跨过半夜今天页自己换天，打到一半的字不丢", async () => {
  stopClockAt(BEFORE_MIDNIGHT);
  const punch = {
    id: "punch",
    dayBlocks: [{ order: 10, todayOnly: true as const, Component: showing("打点") }],
  };
  open("/", [punch, blockClient("draft", 20, Draft)]);
  const input = await screen.findByLabelText("草稿 2026-12-22");
  expect(screen.getByText("12月22日 周二")).toBeTruthy();
  fireEvent.change(input, { target: { value: "半句话" } });
  passMidnight();
  expect((screen.getByLabelText("草稿 2026-12-23") as HTMLInputElement).value).toBe("半句话");
  expect(screen.getByText("12月23日 周三")).toBeTruthy();
  expect(screen.getByText("打点 2026-12-23")).toBeTruthy();
});

test("看着过去某天时，过了半夜不会跳走，只在今天出现的块也不在", async () => {
  stopClockAt(BEFORE_MIDNIGHT);
  const punch = {
    id: "punch",
    dayBlocks: [{ order: 10, todayOnly: true as const, Component: showing("打点") }],
  };
  open("/day/2026-12-21", [punch, blockClient("list", 20, showing("列表"))]);
  await screen.findByText("列表 2026-12-21");
  passMidnight();
  expect(screen.getByText("列表 2026-12-21")).toBeTruthy();
  expect(screen.queryByText(/打点/)).toBeNull();
  expect(address()).toBe("/day/2026-12-21");
});

test("停在「/day/今天」上，过了半夜不会变成停在昨天", async () => {
  stopClockAt(BEFORE_MIDNIGHT);
  open("/day/2026-12-22", [blockClient("list", 20, showing("列表"))]);
  await screen.findByText("列表 2026-12-22");
  passMidnight();
  expect(screen.getByText("列表 2026-12-23")).toBeTruthy();
});

test.each(["/day/2026-02-30", "/day/2027-01-01", "/day/abc"])("%s 不是能看的日子，回到今天", async (path) => {
  stopClockAt(BEFORE_MIDNIGHT);
  open(path, [blockClient("list", 20, showing("列表"))]);
  await screen.findByText("列表 2026-12-22");
  expect(address()).toBe("/");
});

test("时区不是默认的时候，打开昨天不会被当成今天弹回去", async () => {
  // 奥克兰已经是 24 号，上海还是 23 号：时区没读出来就判断的话，23 号会被当成今天
  stopClockAt("2026-12-23T12:00:00.000Z");
  const db = createDb();
  await saveSetting(db, timeZoneSetting, "Pacific/Auckland");
  open("/day/2026-12-23", [blockClient("list", 20, showing("列表"))], { db });
  await screen.findByText("列表 2026-12-23");
  expect(address()).toBe("/day/2026-12-23");
});

test("前一天、后一天、选日期都能翻；翻不到今天以后", async () => {
  stopClockAt(BEFORE_MIDNIGHT);
  open("/", [blockClient("list", 20, showing("列表"))]);
  await screen.findByText("列表 2026-12-22");
  expect((screen.getByRole("button", { name: "后一天" }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole("link", { name: "前一天" }));
  expect(screen.getByText("列表 2026-12-21")).toBeTruthy();
  fireEvent.click(screen.getByRole("link", { name: "后一天" }));
  expect(address()).toBe("/");
  fireEvent.change(screen.getByLabelText("选日期"), { target: { value: "2026-12-30" } });
  expect(address()).toBe("/");
  fireEvent.change(screen.getByLabelText("选日期"), { target: { value: "2026-12-01" } });
  expect(screen.getByText("列表 2026-12-01")).toBeTruthy();
});

test("一块坏了别的块还在，换天后坏的那块重新试", async () => {
  stopClockAt(BEFORE_MIDNIGHT);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  open("/", [blockClient("fragile", 10, FragileOn22), blockClient("list", 20, showing("列表"))]);
  await screen.findByText("列表 2026-12-22");
  expect(screen.getByText("这一块打不开了")).toBeTruthy();
  passMidnight();
  expect(screen.getByText("好了 2026-12-23")).toBeTruthy();
  expect(screen.queryByText("这一块打不开了")).toBeNull();
});

const hitAt = (id: string, text: string, at = "2026-12-20T17:00:00.000Z"): SearchHit => ({ id, text, at });
const featureAlpha: FeatureClient = {
  id: "alpha",
  pages: [{ path: "/alpha", title: "甲页", inNav: true, Component: () => <p>甲的页面</p> }],
  dayBlocks: [{ order: 10, Component: showing("甲块") }],
  SettingsBlock: () => <p>甲的设置</p>,
  search: async () => [hitAt("a", "甲找到的")],
};
const featureBeta: FeatureClient = { id: "beta", search: async () => [hitAt("b", "乙找到的")] };
const twoDefines = [defineOf("alpha", "甲"), defineOf("beta", "乙")];

test("藏掉的功能在导航、今天页、搜索、设置卡片里都没有，设置里能放回来", async () => {
  stopClockAt(BEFORE_MIDNIGHT);
  const db = createDb();
  await saveSetting(db, hiddenPartsSetting, { alpha: { hiddenOn: "2026-12-01", by: "me" } });
  const never = defineOf("core", "常用的", { lifecycle: { countsWhen: "用一次", hideWhen: "never" } });
  open("/", [featureAlpha, featureBeta], { defines: [...twoDefines, never], db });
  const nav = () => within(screen.getByRole("navigation"));
  await screen.findByRole("link", { name: "搜索" });
  expect(nav().queryByRole("link", { name: "甲页" })).toBeNull();
  expect(screen.queryByText(/甲块/)).toBeNull();

  fireEvent.click(screen.getByRole("link", { name: "搜索" }));
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "找" } });
  await screen.findByText("乙找到的");
  expect(screen.queryByText("甲找到的")).toBeNull();

  fireEvent.click(nav().getByRole("link", { name: "设置" }));
  const toggle = (await screen.findByRole("checkbox", { name: /甲/ })) as HTMLInputElement;
  expect(toggle.checked).toBe(false);
  expect(screen.queryByText("甲的设置")).toBeNull();
  expect((screen.getByRole("checkbox", { name: /常用的/ }) as HTMLInputElement).disabled).toBe(true);
  fireEvent.click(toggle);
  await screen.findByText("甲的设置");
  expect(nav().getByRole("link", { name: "甲页" })).toBeTruthy();
});

test("放回月报藏起来的要记下来，免得下个月又藏；自己藏的不用记", async () => {
  stopClockAt(BEFORE_MIDNIGHT);
  const db = createDb();
  await saveSetting(db, hiddenPartsSetting, {
    alpha: { hiddenOn: "2026-12-01", by: "report" },
    beta: { hiddenOn: "2026-12-02", by: "me" },
  });
  open("/settings", [], { defines: twoDefines, db });
  fireEvent.click(await screen.findByRole("checkbox", { name: /甲/ }));
  await vi.waitFor(async () => expect(await readSetting(db, hiddenPartsSetting)).not.toHaveProperty("alpha"));
  fireEvent.click(screen.getByRole("checkbox", { name: /乙/ }));
  await vi.waitFor(async () => expect(await readSetting(db, hiddenPartsSetting)).toEqual({}));
  expect(await readSetting(db, keptPartsSetting)).toEqual({ alpha: "2026-12-22" });
});

const featureWithPart: FeatureClient = {
  id: "alpha",
  pages: [
    { path: "/alpha", title: "甲页", inNav: true, Component: () => <p>甲的页面</p> },
    {
      path: "/alpha/numbers",
      title: "数字",
      inNav: false,
      partId: "alpha.numbers",
      Component: () => <p>数字页</p>,
    },
  ],
};

test("直接打开藏起来的页面，说清楚并能放回来；藏着时不算打开过", async () => {
  const db = createDb();
  await saveSetting(db, hiddenPartsSetting, { "alpha.numbers": { hiddenOn: "2026-12-01", by: "me" } });
  open("/alpha/numbers", [featureWithPart], { db });
  await screen.findByText("这个功能藏起来了");
  expect(screen.queryByText("数字页")).toBeNull();
  expect(screen.getByRole("link", { name: "甲页" })).toBeTruthy();
  expect(await uses(db)).toEqual({});
  fireEvent.click(screen.getByRole("button", { name: "放回来" }));
  await screen.findByText("数字页");
  await vi.waitFor(async () => expect(await uses(db)).toEqual({ "alpha.numbers:open": 1 }));
});

test("进不在导航里的页面记一次打开，导航里的不记", async () => {
  const db = open("/alpha", [featureWithPart]);
  await screen.findByText("甲的页面");
  cleanup();
  open("/alpha/numbers", [featureWithPart], { db });
  await screen.findByText("数字页");
  await vi.waitFor(async () => expect(await uses(db)).toEqual({ "alpha.numbers:open": 1 }));
});

const describing = defineOf("alpha", "甲", {
  describeDay: async ({ day }) => ({ data: null, markdown: `- ${day} 的内容` }),
});

test("复制这一天拿到的是看着的那天，复制成了记一笔", async () => {
  stopClockAt(BEFORE_MIDNIGHT);
  const writeText = vi.fn(async () => undefined);
  vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
  const db = open("/day/2026-12-21", [], { defines: [describing] });
  fireEvent.click(await screen.findByRole("button", { name: "复制这一天" }));
  await screen.findByRole("button", { name: "已复制" });
  expect(writeText).toHaveBeenCalledWith("# 2026-12-21 周一\n\n## 甲\n\n- 2026-12-21 的内容\n");
  await vi.waitFor(async () => expect(await uses(db)).toEqual({ "copy-day:copy": 1 }));
});

test("没复制成要说出来，也不算用过一次", async () => {
  vi.stubGlobal("navigator", {
    ...navigator,
    clipboard: {
      writeText: async () => {
        throw new Error("不让用");
      },
    },
  });
  document.execCommand = () => false;
  const db = open("/", [], { defines: [describing] });
  fireEvent.click(await screen.findByRole("button", { name: "复制这一天" }));
  await screen.findByRole("button", { name: "复制不了" });
  expect(await uses(db)).toEqual({});
});

test("输入法选词的时候不拿拼音去搜，回车选词也不收起键盘", async () => {
  const search = vi.fn(async () => []);
  open("/search", [{ id: "alpha", search }]);
  const input = await screen.findByRole("searchbox");
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  fireEvent.compositionStart(input);
  fireEvent.change(input, { target: { value: "zhong" } });
  fireEvent.keyDown(input, { key: "Enter", keyCode: 229 });
  // 分两段走：第一段里到点的改动，要出了 act 才会真的去查
  await act(() => vi.advanceTimersByTimeAsync(1000));
  await act(() => vi.advanceTimersByTimeAsync(1000));
  expect(search).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(input);
  fireEvent.change(input, { target: { value: "中" } });
  fireEvent.compositionEnd(input);
  await act(() => vi.advanceTimersByTimeAsync(200));
  await vi.waitFor(() => expect(search).toHaveBeenCalledWith(expect.anything(), "中"));
});

test("搜到的按设置里的时区去那一天，一组最多 20 条", async () => {
  const hits = Array.from({ length: 25 }, (_, index) => hitAt(`${index}`, `第 ${index} 条`));
  open("/search", [{ id: "alpha", search: async () => hits }], { defines: twoDefines });
  fireEvent.change(await screen.findByRole("searchbox"), { target: { value: "条" } });
  const first = await screen.findByRole("link", { name: /第 0 条/ });
  expect(screen.getByRole("heading", { name: "甲" })).toBeTruthy();
  expect(screen.getAllByRole("link", { name: /第 \d+ 条/ })).toHaveLength(20);
  // UTC 是 20 号 17 点，上海已经是 21 号
  expect(screen.getByText("还有 5 条，把词写长一点")).toBeTruthy();
  fireEvent.click(first);
  expect(address()).toBe("/day/2026-12-21#0");
});

test("同一次停在搜索页，改几次词只算搜了一次", async () => {
  const search = vi.fn(async (_: unknown, query: string) => [hitAt(query, `找到${query}`)]);
  const db = open("/search", [{ id: "alpha", search }]);
  const input = await screen.findByRole("searchbox");
  fireEvent.change(input, { target: { value: "甲" } });
  await screen.findByText("找到甲");
  fireEvent.change(input, { target: { value: "乙" } });
  await screen.findByText("找到乙");
  await vi.waitFor(async () => expect(await uses(db)).toEqual({ "search:run": 1 }));
});

test("导出的文件里，这台设备看不懂的行和设置都在", async () => {
  stopClockAt(BEFORE_MIDNIGHT);
  const db = createDb();
  await saveSetting(db, timeZoneSetting, "Asia/Shanghai");
  const unknown = { id: "x", someNewField: { deep: 1 } };
  await db.rows.put(db.toStored("future_things", "x", unknown));
  const saved: Blob[] = [];
  URL.createObjectURL = (blob) => {
    saved.push(blob as Blob);
    return "blob:fake";
  };
  URL.revokeObjectURL = () => undefined;
  const names: string[] = [];
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    names.push(this.download);
  });
  open("/settings", [], { db });
  fireEvent.click(await screen.findByRole("button", { name: "导出全部数据" }));
  await vi.waitFor(() => expect(saved).toHaveLength(1));
  const file = JSON.parse(await (saved[0] as Blob).text());
  expect(names).toEqual(["zday-2026-12-22.json"]);
  expect(file.exportedAt).toMatch(/^2026-12-22T15:59:\d{2}\.\d{3}Z$/);
  expect(file.tables.future_things).toEqual([unknown]);
  expect(file.tables.settings).toEqual([expect.objectContaining({ id: "timeZone", value: "Asia/Shanghai" })]);
});

test("手机外壳里不给点了没反应的导出按钮", async () => {
  vi.stubGlobal("Capacitor", { getPlatform: () => "android" });
  open("/settings", []);
  await screen.findByText("请在电脑上导出。");
  expect(screen.queryByRole("button", { name: "导出全部数据" })).toBeNull();
});

const goBack = () => fireEvent.click(screen.getByRole("button", { name: "浏览器返回" }));

test("从搜到的结果返回，搜的词和结果都还在，也不再算搜了一次", async () => {
  const search = async () => [hitAt("a", "找到的那条")];
  const db = open("/search", [{ id: "alpha", search }]);
  fireEvent.change(await screen.findByRole("searchbox"), { target: { value: "那条" } });
  fireEvent.click(await screen.findByRole("link", { name: /找到的那条/ }));
  expect(address()).toBe("/day/2026-12-21#a");
  goBack();
  expect((screen.getByRole("searchbox") as HTMLInputElement).value).toBe("那条");
  await screen.findByRole("link", { name: /找到的那条/ });
  await vi.waitFor(async () => expect(await uses(db)).toEqual({ "search:run": 1 }));
});

test("结果有自己的去处就去那里，不是一律去那一天", async () => {
  const search = async () => [{ ...hitAt("a", "别处的"), to: "/alpha#a" }];
  open("/search", [{ ...featureAlpha, search }]);
  fireEvent.change(await screen.findByRole("searchbox"), { target: { value: "别" } });
  fireEvent.click(await screen.findByRole("link", { name: /别处的/ }));
  expect(address()).toBe("/alpha#a");
});

test("搜得慢时说正在搜，不是一片空白像没搜到", async () => {
  open("/search", [{ id: "alpha", search: () => new Promise<SearchHit[]>(() => undefined) }]);
  const input = await screen.findByRole("searchbox");
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  fireEvent.change(input, { target: { value: "慢" } });
  await act(() => vi.advanceTimersByTimeAsync(200));
  expect(screen.queryByText("正在搜…")).toBeNull();
  await act(() => vi.advanceTimersByTimeAsync(300));
  expect(screen.getByText("正在搜…")).toBeTruthy();
});

/** jsdom 不排版：滚到哪自己记着。 */
const scrollable = () => {
  const page = document.querySelector(".shell-page") as HTMLElement;
  Object.defineProperty(page, "scrollTop", { value: 0, writable: true, configurable: true });
  return page;
};
const scrollTo = (page: HTMLElement, top: number) => {
  page.scrollTop = top;
  fireEvent.scroll(page);
};

test("换页回到顶上，返回时回到原来的位置；再点一次当前的标签也回顶上", async () => {
  open("/", [featureAlpha]);
  await screen.findByRole("link", { name: "甲页" });
  const page = scrollable();
  const tab = (name: string) => within(screen.getByRole("navigation")).getByRole("link", { name });
  scrollTo(page, 500);
  fireEvent.click(tab("甲页"));
  expect(page.scrollTop).toBe(0);
  scrollTo(page, 300);
  fireEvent.click(tab("甲页"));
  expect(page.scrollTop).toBe(0);
  scrollTo(page, 200);
  fireEvent.click(tab("设置"));
  expect(page.scrollTop).toBe(0);
  goBack();
  expect(page.scrollTop).toBe(200);
  goBack();
  expect(page.scrollTop).toBe(500);
  scrollTo(page, 100);
  fireEvent.click(tab("今天"));
  expect(page.scrollTop).toBe(0);
});

const Beta = () => <p>乙的内容</p>;
const Hit = () => <Link to="/beta#nothing">结果</Link>;

test("带锚点换页、那一处却不存在：也回到顶上，不停在上一页的高度", async () => {
  open("/alpha", [
    { id: "alpha", pages: [{ path: "/alpha", title: "甲页", inNav: true, Component: Hit }] },
    { id: "beta", pages: [{ path: "/beta", title: "乙页", inNav: true, Component: Beta }] },
  ]);
  const link = await screen.findByRole("link", { name: "结果" });
  const page = scrollable();
  scrollTo(page, 640);
  fireEvent.click(link);
  await screen.findByText("乙的内容");
  expect(page.scrollTop).toBe(0);
});

function Late() {
  const [isLoaded, setIsLoaded] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setIsLoaded(true)}>
        读出来了
      </button>
      {isLoaded && <p id="spot">那一处</p>}
    </>
  );
}

test("带锚点打开的滚到那一处，内容晚一步出来也要滚到", async () => {
  const scrolled = vi.fn();
  Element.prototype.scrollIntoView = function (this: Element) {
    scrolled(this.id);
  };
  open("/alpha#spot", [
    { id: "alpha", pages: [{ path: "/alpha", title: "甲页", inNav: true, Component: Late }] },
  ]);
  const load = await screen.findByRole("button", { name: "读出来了" });
  fireEvent.click(load);
  await vi.waitFor(() => expect(scrolled).toHaveBeenCalledWith("spot"));
});

const threeDefines = [...twoDefines, defineOf("gamma", "丙")];
const hiddenLine = () => screen.queryByText(/好久没用，先收起来了/)?.textContent;

test("月报藏了东西，今天页说一声；只说月报藏的，知道了以后再藏别的又说", async () => {
  stopClockAt(BEFORE_MIDNIGHT);
  const db = createDb();
  await saveSetting(db, hiddenPartsSetting, {
    alpha: { hiddenOn: "2026-12-01", by: "report" },
    beta: { hiddenOn: "2026-12-02", by: "me" },
  });
  open("/", [], { defines: threeDefines, db });
  await vi.waitFor(() => expect(hiddenLine()).toBe("好久没用，先收起来了：甲"));
  fireEvent.click(screen.getByRole("button", { name: "知道了" }));
  expect(hiddenLine()).toBeUndefined();
  await saveSetting(db, hiddenPartsSetting, {
    alpha: { hiddenOn: "2026-12-01", by: "report" },
    gamma: { hiddenOn: "2026-12-22", by: "report" },
  });
  await vi.waitFor(() => expect(hiddenLine()).toBe("好久没用，先收起来了：丙"));
  fireEvent.click(screen.getByRole("button", { name: "放回来" }));
  await vi.waitFor(() => expect(hiddenLine()).toBeUndefined());
  expect(Object.keys(await readSetting(db, hiddenPartsSetting))).toEqual(["alpha"]);
  expect(await readSetting(db, keptPartsSetting)).toEqual({ gamma: "2026-12-22" });
});

test("翻到过去某天时不提收起来的东西", async () => {
  stopClockAt(BEFORE_MIDNIGHT);
  const db = createDb();
  await saveSetting(db, hiddenPartsSetting, { alpha: { hiddenOn: "2026-12-01", by: "report" } });
  open("/day/2026-12-20", [], { defines: twoDefines, db });
  await screen.findByRole("link", { name: "前一天" });
  await act(() => db.rows.count());
  expect(hiddenLine()).toBeUndefined();
});
