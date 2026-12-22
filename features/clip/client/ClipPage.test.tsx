// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { cleanup, createEvent, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { LocalDb } from "#foundation/client/local-db.ts";
import { LocalDbContext, listRows, saveRow } from "#foundation/client/rows.ts";
import { type Clip, clipTable } from "../define.ts";
import { ClipPage } from "./ClipPage.tsx";
import { filterClips } from "./filter-clips.ts";

let dbCount = 0;
let db: LocalDb;

beforeEach(() => {
  db = new LocalDb({ tables: [clipTable], name: `clip-page-${++dbCount}` });
});
afterEach(cleanup);

const open = () =>
  render(
    <LocalDbContext value={db}>
      <ClipPage />
    </LocalDbContext>,
  );
const savedTexts = async () => (await listRows(db, clipTable)).map(({ text }) => text);
const input = () => screen.getByLabelText<HTMLTextAreaElement>("存点什么");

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
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  db.rows.hook("creating", () => {
    throw new Error("存储满了");
  });
  open();
  fireEvent.change(input(), { target: { value: "重要的话" } });
  fireEvent.keyDown(input(), { key: "Enter" });
  expect((await screen.findByRole("alert")).textContent).toContain("没存进去");
  expect(input().value).toBe("重要的话");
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
  await userEvent.click(screen.getByRole("button", { name: /显示更多/ }));
  expect(screen.getAllByRole("listitem")).toHaveLength(101);
});

test("删除要点两次", async () => {
  await saveRow(db, clipTable, { text: "留着" });
  await saveRow(db, clipTable, { text: "不要了" });
  open();
  const item = (await screen.findByText("不要了")).closest("li") as HTMLElement;
  await userEvent.click(within(item).getByRole("button", { name: "删除" }));
  expect(await savedTexts()).toEqual(["不要了", "留着"]);
  await userEvent.click(within(item).getByRole("button", { name: "确认删除" }));
  await waitFor(() => expect(screen.queryByText("不要了")).toBeNull());
  expect(await savedTexts()).toEqual(["留着"]);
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

test("搜索看内容也看网页标题，几个词要全中；能按链接和文字筛", () => {
  const clip = (text: string, linkTitle: string | null = null) => ({ text, linkTitle }) as Clip;
  const clips = [clip("买牛奶"), clip("https://a.com", "Milk 牛奶测评"), clip("看这个 https://b.com")];
  const find = (kind: "all" | "link" | "text", query: string) =>
    filterClips(clips, { kind, query }).map(({ text }) => text);
  expect(find("all", "牛奶")).toEqual(["买牛奶", "https://a.com"]);
  expect(find("all", " milk  测评 ")).toEqual(["https://a.com"]);
  expect(find("link", "")).toEqual(["https://a.com"]);
  expect(find("text", "")).toEqual(["买牛奶", "看这个 https://b.com"]);
});
