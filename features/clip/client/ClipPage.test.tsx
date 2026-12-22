// @vitest-environment jsdom
import "fake-indexeddb/auto";
import {
  act,
  cleanup,
  createEvent,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { timeZoneSetting } from "#core/settings.ts";
import { copyText } from "#foundation/client/copy-text.ts";
import { LocalDb } from "#foundation/client/local-db.ts";
import { createRowReader, LocalDbContext, listRows, removeRow, saveRow } from "#foundation/client/rows.ts";
import { saveSetting } from "#foundation/client/settings.ts";
import { type Clip, clipTable, MAX_CLIP_LENGTH } from "../define.ts";
import { ClipDayBlock } from "./ClipDayBlock.tsx";
import { ClipPage } from "./ClipPage.tsx";
import { filterClips } from "./filter-clips.ts";
import { searchClips } from "./search-clips.ts";

vi.mock("#foundation/client/copy-text.ts", () => ({ copyText: vi.fn() }));

let dbCount = 0;
let db: LocalDb;

beforeEach(() => {
  db = new LocalDb({ tables: [clipTable], name: `clip-page-${++dbCount}` });
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const open = (address = "/clip") =>
  render(
    <LocalDbContext value={db}>
      <MemoryRouter initialEntries={[address]}>
        <ClipPage />
      </MemoryRouter>
    </LocalDbContext>,
  );
const onPhone = () =>
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(pointer: coarse)" }));
const savedTexts = async () => (await listRows(db, clipTable)).map(({ text }) => text);
const input = () => screen.getByLabelText<HTMLTextAreaElement>("存点什么");
const editor = () => screen.getByLabelText<HTMLTextAreaElement>("改内容");
const click = (name: string | RegExp) => userEvent.click(screen.getByRole("button", { name }));
/** 存一条，打开页面，点开它的编辑框。 */
const openEditor = async (text: string) => {
  const clip = await saveRow(db, clipTable, { text });
  open();
  await userEvent.click(await screen.findByRole("button", { name: "编辑" }));
  return clip;
};
const breakStorage = () => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  const fail = () => {
    throw new Error("存储满了");
  };
  db.rows.hook("creating", fail);
  db.rows.hook("updating", fail);
  db.rows.hook("deleting", fail);
};

test("输入法选词的回车不存，之后的回车存一条并清空", async () => {
  open();
  await userEvent.type(input(), "买牛奶");
  fireEvent.keyDown(input(), { key: "Enter", isComposing: true });
  // Safari 选词时 isComposing 已经是 false，只剩 229 这个号
  fireEvent.keyDown(input(), { key: "Enter", keyCode: 229 });
  expect(input().value).toBe("买牛奶");
  fireEvent.keyDown(input(), { key: "Enter" });
  expect(input().value).toBe("");
  await screen.findByText("买牛奶");
  expect(await savedTexts()).toEqual(["买牛奶"]);
});

test("Shift 加回车是换行；全是空白不存", async () => {
  open();
  const shiftEnter = createEvent.keyDown(input(), { key: "Enter", shiftKey: true });
  fireEvent(input(), shiftEnter);
  expect(shiftEnter.defaultPrevented).toBe(false);
  fireEvent.change(input(), { target: { value: " \n " } });
  fireEvent.keyDown(input(), { key: "Enter" });
  expect(input().value).toBe(" \n ");
  expect(await savedTexts()).toEqual([]);
});

test("没存进去时，打的字还在", async () => {
  breakStorage();
  open();
  fireEvent.change(input(), { target: { value: "重要的话" } });
  fireEvent.keyDown(input(), { key: "Enter" });
  expect((await screen.findByRole("alert")).textContent).toContain("没存进去");
  expect(input().value).toBe("重要的话");
});

test("没存进去，这时又打了几个字：两段都在", async () => {
  breakStorage();
  open();
  fireEvent.change(input(), { target: { value: "前一条" } });
  fireEvent.keyDown(input(), { key: "Enter" });
  fireEvent.change(input(), { target: { value: "正在打的" } });
  await screen.findByRole("alert");
  expect(input().value).toBe("前一条\n正在打的");
  cleanup();
  open();
  expect(input().value).toBe("前一条\n正在打的");
});

test("先显示 100 条；更早的也搜得到", async () => {
  for (let index = 0; index <= 100; index += 1) {
    await saveRow(db, clipTable, { text: index === 0 ? "最早的那条" : `第 ${index} 条` });
  }
  open();
  await screen.findByText("第 100 条");
  expect(screen.getAllByRole("listitem")).toHaveLength(100);
  expect(screen.queryByText("最早的那条")).toBeNull();
  await userEvent.type(screen.getByLabelText("搜索随手存"), "最早");
  await screen.findByText("最早的那条");
  await userEvent.clear(screen.getByLabelText("搜索随手存"));
  await click(/显示更多/);
  expect(screen.getAllByRole("listitem")).toHaveLength(101);
  // 换个找法，又从 100 条开始
  await userEvent.type(screen.getByLabelText("搜索随手存"), "条");
  await waitFor(() => expect(screen.getAllByRole("listitem")).toHaveLength(100));
});

test("点「链接」只剩链接，点「文字」只剩文字", async () => {
  for (const text of ["https://a.com", "买牛奶"]) await saveRow(db, clipTable, { text });
  open();
  await screen.findByText("买牛奶");
  const shown = () => screen.getAllByRole("listitem").map((item) => item.querySelector("a, p")?.textContent);
  await click("链接");
  expect(shown()).toEqual(["https://a.com"]);
  await click("文字");
  expect(shown()).toEqual(["买牛奶"]);
});

test("长文先折起来，展开看得到全文", async () => {
  await saveRow(db, clipTable, { text: `${"长".repeat(400)}结尾` });
  open();
  await userEvent.click(await screen.findByRole("button", { name: "展开" }));
  expect(screen.getByRole("listitem").textContent).toContain("结尾");
  await click("收起");
  expect(screen.getByRole("listitem").textContent).not.toContain("结尾");
});

test("复制成没成要说对；连着点，提示从最后一次算起", async () => {
  await saveRow(db, clipTable, { text: "取用" });
  open();
  const button = await screen.findByRole("button", { name: "复制" });
  const copy = async (isCopied: boolean) => {
    vi.mocked(copyText).mockResolvedValueOnce(isCopied);
    await act(async () => void fireEvent.click(button));
  };
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    await copy(true);
    expect(button.textContent).toBe("已复制");
    act(() => void vi.advanceTimersByTime(1_000));
    await copy(true);
    act(() => void vi.advanceTimersByTime(1_000));
    expect(button.textContent).toBe("已复制");
    act(() => void vi.advanceTimersByTime(1_000));
    expect(button.textContent).toBe("复制");
    await copy(false);
    expect(button.textContent).toBe("复制不了");
  } finally {
    vi.useRealTimers();
  }
});

test("删除点一下就删，原位置能撤销：撤销回来还是原来那一条、原来的位置", async () => {
  for (const text of ["最早", "中间", "最新"]) await saveRow(db, clipTable, { text });
  const before = await listRows(db, clipTable);
  open();
  const item = (await screen.findByText("中间")).closest("li") as HTMLElement;
  await userEvent.click(within(item).getByRole("button", { name: "删除" }));
  const shown = () => screen.getAllByRole("listitem").map((row) => row.textContent);
  await waitFor(() => expect(shown()[1]).toBe("已删除「中间」撤销"));
  expect(await savedTexts()).toEqual(["最新", "最早"]);
  await click("撤销");
  await waitFor(() => expect(shown()[1]).toContain("中间"));
  await waitFor(() => expect(screen.queryByRole("button", { name: "撤销" })).toBeNull());
  expect(await listRows(db, clipTable)).toMatchObject(before.map(({ id, createdAt }) => ({ id, createdAt })));
});

test("手机上回车是换行，不会把打了一半的存下去", async () => {
  onPhone();
  open();
  fireEvent.change(input(), { target: { value: "第一行" } });
  const enter = createEvent.keyDown(input(), { key: "Enter" });
  fireEvent(input(), enter);
  expect(enter.defaultPrevented).toBe(false);
  expect(input().value).toBe("第一行");
  expect(input().placeholder).not.toContain("回车");
  expect(input().getAttribute("enterkeyhint")).toBe("enter");
  expect(await savedTexts()).toEqual([]);
});

test("打到一半切走再回来字还在，存下以后就清掉", async () => {
  open();
  fireEvent.change(input(), { target: { value: "打了一半" } });
  cleanup();
  open();
  expect(input().value).toBe("打了一半");
  await click("存下");
  await screen.findByText("打了一半");
  cleanup();
  open();
  expect(input().value).toBe("");
});

test("没存进去就切走了，回来字还在", async () => {
  breakStorage();
  open();
  fireEvent.change(input(), { target: { value: "重要的话" } });
  await click("存下");
  await screen.findByRole("alert");
  cleanup();
  open();
  expect(input().value).toBe("重要的话");
});

test("存的那一下还没落盘就切走、后来没存进去：字不能跟着没了", async () => {
  breakStorage();
  open();
  fireEvent.change(input(), { target: { value: "别丢" } });
  fireEvent.click(screen.getByRole("button", { name: "存下" }));
  cleanup();
  open();
  expect(input().value).toBe("别丢");
});

test("时刻按设置里的时区写，不按这台设备的", async () => {
  await saveSetting(db, timeZoneSetting, "Pacific/Kiritimati");
  await saveRow(db, clipTable, { text: "取用", createdAt: "2020-01-01T00:00:00.000Z" });
  open();
  expect(await screen.findByText("2020-01-01 14:00")).toBeTruthy();
});

test("带着搜索词和某一条打开：只列搜到的，那一条标出来、长文也展开", async () => {
  await saveRow(db, clipTable, { id: "long", text: `${"长".repeat(500)}结尾的暗号` });
  await saveRow(db, clipTable, { id: "other", text: "不相干" });
  open("/clip?q=暗号#long");
  const hit = (await screen.findByText(/结尾的暗号/)).closest("li") as HTMLElement;
  expect(hit.id).toBe("long");
  expect(hit.hasAttribute("data-hit")).toBe(true);
  expect(screen.queryByText("不相干")).toBeNull();
  expect(screen.getByLabelText<HTMLInputElement>("搜索随手存").value).toBe("暗号");
  expect((await searchClips(createRowReader(db), "暗号"))[0]?.to).toBe("/clip?q=%E6%9A%97%E5%8F%B7#long");
});

test("改内容：保存后变了，取消不变", async () => {
  await saveRow(db, clipTable, { text: "旧的" });
  open();
  await userEvent.click(await screen.findByRole("button", { name: "编辑" }));
  fireEvent.change(screen.getByLabelText("改内容"), { target: { value: "没想好" } });
  await userEvent.click(screen.getByRole("button", { name: "取消" }));
  expect(await savedTexts()).toEqual(["旧的"]);
  await userEvent.click(screen.getByRole("button", { name: "编辑" }));
  fireEvent.change(screen.getByLabelText("改内容"), { target: { value: "新的" } });
  await userEvent.click(screen.getByRole("button", { name: "保存" }));
  await screen.findByText("新的");
  expect(await savedTexts()).toEqual(["新的"]);
});

test("编辑框开着、还没动字，别处改了：跟着变成新内容，点保存也不会盖回去", async () => {
  const { id } = await openEditor("旧的");
  await saveRow(db, clipTable, { id, text: "别处改的" });
  await waitFor(() => expect(editor().value).toBe("别处改的"));
  await click("保存");
  expect(await savedTexts()).toEqual(["别处改的"]);
});

test("点开编辑、一个字没动就保存：不算改过，不会压掉别处还没传来的修改", async () => {
  const { id, updatedAt } = await openEditor("旧的");
  await click("保存");
  await screen.findByRole("button", { name: "编辑" });
  expect(await listRows(db, clipTable)).toMatchObject([{ id, updatedAt }]);
});

test("改到一半，别处也改了：把别处的摆出来，我点了保存才盖", async () => {
  const { id } = await openEditor("旧的");
  fireEvent.change(editor(), { target: { value: "我改的" } });
  expect(screen.queryByRole("alert")).toBeNull();
  await saveRow(db, clipTable, { id, text: "别处改的" });
  expect((await screen.findByRole("alert")).textContent).toContain("别处改的");
  expect(editor().value).toBe("我改的");
  await click("保存");
  await screen.findByText("我改的");
  expect(await savedTexts()).toEqual(["我改的"]);
});

test("改到一半，别处删了：打的字还在，存下就又有了这一条", async () => {
  const { id, createdAt } = await openEditor("旧的");
  fireEvent.change(editor(), { target: { value: "我改的" } });
  await removeRow(db, clipTable, id);
  expect((await screen.findByRole("alert")).textContent).toContain("删");
  expect(editor().value).toBe("我改的");
  await click("保存");
  await screen.findByText("我改的");
  expect(await listRows(db, clipTable)).toMatchObject([{ id, text: "我改的", createdAt }]);
});

test("改到一半去搜索，搜不到这条：编辑框和字都还在", async () => {
  await openEditor("旧的");
  fireEvent.change(editor(), { target: { value: "我改的" } });
  await userEvent.type(screen.getByLabelText("搜索随手存"), "不沾边");
  expect(editor().value).toBe("我改的");
});

test("改空了或太长都不能保存，太长的说清楚", async () => {
  await openEditor("旧的");
  const save = screen.getByRole<HTMLButtonElement>("button", { name: "保存" });
  fireEvent.change(editor(), { target: { value: " " } });
  expect(save.disabled).toBe(true);
  fireEvent.change(editor(), { target: { value: "长".repeat(MAX_CLIP_LENGTH + 1) } });
  expect(save.disabled).toBe(true);
  expect(screen.getByRole("alert").textContent).toContain("太长");
});

test("编辑没存进去、删除没删掉，都说出来", async () => {
  await openEditor("旧的");
  breakStorage();
  fireEvent.change(editor(), { target: { value: "我改的" } });
  await click("保存");
  expect((await screen.findByRole("alert")).textContent).toContain("没存进去");
  expect(editor().value).toBe("我改的");
  await click("取消");
  await click("删除");
  expect((await screen.findByRole("alert")).textContent).toContain("没删除成");
  expect(await savedTexts()).toEqual(["旧的"]);
});

test("搜索看内容也看网页标题，几个词要全中；能按链接和文字筛", () => {
  const clip = (text: string, linkTitle: string | null = null) =>
    ({ text, linkTitle, linkTitleOf: text }) as Clip;
  const clips = [clip("买牛奶"), clip("https://a.com", "Milk 牛奶测评"), clip("看这个 https://b.com")];
  const find = (kind: "all" | "link" | "text", query: string) =>
    filterClips(clips, { kind, query }).map(({ text }) => text);
  expect(find("all", "牛奶")).toEqual(["买牛奶", "https://a.com"]);
  expect(find("all", " milk  测评 ")).toEqual(["https://a.com"]);
  expect(find("link", "")).toEqual(["https://a.com"]);
  expect(find("text", "")).toEqual(["买牛奶", "看这个 https://b.com"]);
});

test("复制成了才记一次使用", async () => {
  await saveRow(db, clipTable, { text: "取用" });
  open();
  const button = await screen.findByRole("button", { name: "复制" });
  vi.mocked(copyText).mockResolvedValueOnce(false).mockResolvedValue(true);
  await userEvent.click(button);
  await userEvent.click(button);
  await waitFor(async () => expect(Object.values((await db.readState("uses")) ?? {})).toEqual([1]));
  expect(Object.keys((await db.readState("uses")) ?? {})[0]).toContain('"clip","copy"');
});

test("取过了、没有标题的链接，照样显示网址", async () => {
  await saveRow(db, clipTable, { id: "a", text: "https://a.example/", linkTitleOf: "https://a.example/" });
  open();
  expect((await screen.findByRole("link")).textContent).toBe("https://a.example/");
});

test("今天页那一块：只数当天的，点开才看得到；一条没有就整块不出现", async () => {
  // 时区默认上海：这两条分别是 22 日最后一刻和 23 日零点整
  await saveRow(db, clipTable, { text: "当天的" }, new Date("2026-12-22T15:59:59.999Z"));
  await saveRow(db, clipTable, { text: "下一天的" }, new Date("2026-12-22T16:00:00.000Z"));
  const block = (day: string) => (
    <LocalDbContext value={db}>
      <ClipDayBlock day={day} />
    </LocalDbContext>
  );
  const { rerender, container } = render(block("2026-12-22"));
  await screen.findByRole("button", { name: "随手存 1 条" });
  expect(screen.queryByText("当天的")).toBeNull();
  await click("随手存 1 条");
  expect(screen.getByText("当天的")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "编辑" })).toBeNull();
  rerender(block("2026-12-25"));
  await waitFor(() => expect(container.textContent).toBe(""));
});

test("总搜索按内容和网页标题都找得到，点了知道是哪天的", async () => {
  const first = await saveRow(db, clipTable, {
    text: "https://a.example/",
    linkTitle: "牛奶测评",
    linkTitleOf: "https://a.example/",
  });
  await saveRow(db, clipTable, { text: "别的" });
  const found = await searchClips({ list: (table) => listRows(db, table) }, "牛奶");
  expect(found).toMatchObject([{ id: first.id, text: "牛奶测评", at: first.createdAt }]);
  expect(found).toHaveLength(1);
});
