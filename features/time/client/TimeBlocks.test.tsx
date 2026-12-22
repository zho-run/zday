// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { writeConnection } from "#foundation/client/connection.ts";
import { LocalDb } from "#foundation/client/local-db.ts";
import { createRowReader, LocalDbContext, listRows, removeRow, saveRow } from "#foundation/client/rows.ts";
import { RunningSyncContext, type SyncState } from "#foundation/client/sync/run-sync.ts";
import { categoryTable, type TimeEntry, timeDefine, timeEntryTable } from "../define.ts";
import { CategoriesCard } from "./CategoriesCard.tsx";
import { EntriesBlock } from "./EntriesBlock.tsx";
import { timeClient } from "./index.ts";
import { PunchBlock } from "./PunchBlock.tsx";
import { searchEntries } from "./search-entries.ts";

/** 当地（默认东八区）2026-12 某天几点。 */
const at = (day: number, clock: string) => new Date(`2026-12-${day}T${clock}:00+08:00`).toISOString();

let dbCount = 0;
let db: LocalDb;

beforeEach(async () => {
  // 只假日期：库和界面的等待还得靠真的计时器
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(at(23, "12:00")));
  db = new LocalDb({ tables: timeDefine.tables, features: [timeClient], name: `time-ui-${++dbCount}` });
  await addCategory("组", null, 0);
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.useRealTimers();
});

const addCategory = (id: string, parentId: string | null = "组", sortOrder = 0) =>
  saveRow(db, categoryTable, { id, name: id, parentId, color: "#3b82f6", sortOrder });
const addEntry = (id: string, from: string, to: string, fields: Partial<TimeEntry> = {}) =>
  saveRow(db, timeEntryTable, {
    id,
    categoryId: "甲",
    startAt: at(23, from),
    endAt: at(23, to),
    via: "manual",
    ...fields,
  });
const entries = async () =>
  (await listRows(db, timeEntryTable))
    .reverse()
    .map(({ categoryId, startAt, endAt }) => [categoryId, startAt, endAt]);
const span = (categoryId: string, from: string, to: string) => [categoryId, at(23, from), at(23, to)];

const open = (ui: React.ReactNode) =>
  render(
    <LocalDbContext value={db}>
      <MemoryRouter>{ui}</MemoryRouter>
    </LocalDbContext>,
  );
const button = (name: string | RegExp) => screen.findByRole("button", { name });
const click = async (name: string | RegExp) => fireEvent.click(await button(name));
const fill = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const punchButtons = async () =>
  within(await screen.findByRole("list", { name: "点一下就记" }))
    .getAllByRole("button")
    .map(({ textContent }) => textContent);

test("连点两下只记一条，第二下只说刚记过", async () => {
  await addCategory("甲");
  await addCategory("乙", "组", 1);
  open(<PunchBlock />);
  const first = await button("甲");
  fireEvent.click(first);
  fireEvent.click(screen.getByRole("button", { name: "乙" }));
  await screen.findByText("刚记过");
  expect(await entries()).toEqual([span("甲", "00:00", "12:00")]);
  expect((await screen.findByText(/^记了/)).textContent).toContain("甲 · 12 小时");
});

test("打点接着结束最晚的那条，不是开始最晚的", async () => {
  await addCategory("甲");
  // 别的设备上钟不准时会有这种叠着的旧行
  await db.rows.put(db.toStored("time_entries", "长", row("长", "08:00", "11:00")));
  await db.rows.put(db.toStored("time_entries", "短", row("短", "09:00", "10:00")));
  open(<PunchBlock />);
  await screen.findByText("11:00 到现在，1 小时");
});
const row = (id: string, from: string, to: string) => ({
  id,
  categoryId: "甲",
  startAt: at(23, from),
  endAt: at(23, to),
  note: null,
  via: "punch",
  createdAt: at(23, from),
  updatedAt: at(23, from),
});

test("打完切开再撤销：两段都没了，不剩后半段", async () => {
  await addCategory("甲");
  open(<PunchBlock />);
  await click("甲");
  await click("切开");
  fill("从几点切开", "05:00");
  await click("就这么切");
  await waitFor(async () => expect(await entries()).toHaveLength(2));
  await click("撤销");
  await screen.findByText("撤销了");
  expect(await entries()).toEqual([]);
});

test("打完以后这一条又被改短了，再切开不能按打点时的起止把别处盖掉", async () => {
  await addCategory("甲");
  open(<PunchBlock />);
  await click("甲");
  await screen.findByText(/^记了/);
  const [punched] = await listRows(db, timeEntryTable);
  await saveRow(db, timeEntryTable, { id: punched?.id, endAt: at(23, "10:00") });
  await addEntry("后来的", "10:00", "11:00");
  await screen.findByText(/甲 · 10 小时/);
  await click("切开");
  fill("从几点切开", "05:00");
  await click("就这么切");
  await waitFor(async () =>
    expect(await entries()).toEqual([
      span("甲", "00:00", "05:00"),
      span("甲", "05:00", "10:00"),
      span("甲", "10:00", "11:00"),
    ]),
  );
});

test("超过 4 小时的一段，「切开」排在最前面", async () => {
  await addCategory("甲");
  open(<PunchBlock />);
  await click("甲");
  const receipt = (await screen.findByText(/^记了/)).parentElement as HTMLElement;
  expect(within(receipt).getAllByRole("button")[0]?.textContent).toBe("切开");
});

test("改分类后撤销，这一下整个退掉", async () => {
  await addCategory("甲");
  await addCategory("乙", "组", 1);
  open(<PunchBlock />);
  await click("甲");
  await click("改分类");
  fireEvent.click(
    within(screen.getByRole("list", { name: "改成哪个分类" })).getByRole("button", { name: "乙" }),
  );
  await waitFor(async () => expect(await entries()).toEqual([span("乙", "00:00", "12:00")]));
  await click("撤销");
  await waitFor(async () => expect(await entries()).toEqual([]));
});

test("改起止盖住了别的记录，撤销后全部原样，不多出一块", async () => {
  await addCategory("甲");
  await addCategory("乙", "组", 1);
  await addEntry("中", "04:00", "06:00", { categoryId: "乙" });
  await addEntry("尾", "09:00", "11:00", { categoryId: "乙" });
  await addEntry("改", "11:00", "11:30");
  open(<EntriesBlock day="2026-12-23" />);
  await click(/11:00–11:30/);
  fill("开始", "01:00");
  fill("结束", "10:00");
  await click("保存");
  await screen.findByText("改好了，挨着的记录让了位");
  expect(await entries()).toEqual([span("甲", "01:00", "10:00"), span("乙", "10:00", "11:00")]);
  await click("撤销");
  await waitFor(async () =>
    expect(await entries()).toEqual([
      span("乙", "04:00", "06:00"),
      span("乙", "09:00", "11:00"),
      span("甲", "11:00", "11:30"),
    ]),
  );
});

test("删掉后能撤销回来", async () => {
  await addCategory("甲");
  await addEntry("改", "08:00", "09:00", { note: "别丢" });
  open(<EntriesBlock day="2026-12-23" />);
  await click(/08:00–09:00/);
  await click("删除");
  await screen.findByText("已删除");
  expect(await entries()).toEqual([]);
  await click("撤销");
  await waitFor(async () => expect(await listRows(db, timeEntryTable)).toMatchObject([{ note: "别丢" }]));
});

test("点空档补一段；今天的空档只到现在", async () => {
  await addCategory("甲");
  await addEntry("有", "08:00", "09:00");
  open(<EntriesBlock day="2026-12-23" />);
  await click(/09:00–12:00.*空着/);
  fill("分类", "甲");
  await click("保存");
  await screen.findByText("补上了");
  expect(await entries()).toEqual([span("甲", "08:00", "09:00"), span("甲", "09:00", "12:00")]);
});

test("过去一整天是空的，也能整天补上", async () => {
  await addCategory("甲");
  open(<EntriesBlock day="2026-12-21" />);
  await click(/00:00–24:00/);
  fill("分类", "甲");
  await click("保存");
  await screen.findByText("补上了");
  expect(await entries()).toEqual([["甲", at(21, "00:00"), at(22, "00:00")]]);
});

test("不能记到以后；结束早于开始算第二天", async () => {
  await addCategory("甲");
  await addEntry("有", "08:00", "09:00");
  open(<EntriesBlock day="2026-12-23" />);
  await click(/08:00–09:00/);
  fill("结束", "13:00");
  expect(screen.getByRole("alert").textContent).toContain("不能记到以后");
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "保存" }).disabled).toBe(true);
  fill("哪天开始", "2026-12-22");
  fill("开始", "23:00");
  // 开始改晚以后，这个格子的名字变成「结束（第二天）」
  fill(/^结束/, "07:00");
  await click("保存");
  await waitFor(async () => expect(await entries()).toEqual([["甲", at(22, "23:00"), at(23, "07:00")]]));
});

test("只改备注时，别处刚改过的起止不会被盖回去", async () => {
  await addCategory("甲");
  await addEntry("有", "08:00", "09:00");
  open(<EntriesBlock day="2026-12-23" />);
  await click(/08:00–09:00/);
  await saveRow(db, timeEntryTable, { id: "有", endAt: at(23, "10:00") });
  await screen.findByRole("button", { name: /08:00–10:00/ });
  fill("备注", "补一句");
  await click("保存");
  await screen.findByText("改好了");
  expect(await listRows(db, timeEntryTable)).toMatchObject([{ endAt: at(23, "10:00"), note: "补一句" }]);
});

test("归档的分类不在按钮里，旧记录还显示它的名字", async () => {
  await addCategory("甲");
  await addCategory("旧分类", "组", 1);
  await saveRow(db, categoryTable, { id: "旧分类", archivedAt: at(22, "00:00") });
  await addEntry("有", "08:00", "09:00", { categoryId: "旧分类" });
  open(
    <>
      <PunchBlock />
      <EntriesBlock day="2026-12-23" />
    </>,
  );
  expect(await punchButtons()).toEqual(["甲"]);
  expect((await button(/08:00–09:00/)).textContent).toContain("旧分类");
});

test("按钮顺序一周之内不变，到下周一才按新的次数排", async () => {
  await addCategory("甲");
  await addCategory("乙", "组", 1);
  // 上周用得多的是乙
  await addEntry("上周", "08:00", "09:00", {
    categoryId: "乙",
    startAt: at(18, "08:00"),
    endAt: at(18, "09:00"),
  });
  open(<PunchBlock />);
  expect(await punchButtons()).toEqual(["乙", "甲"]);
  for (const hour of ["01", "02", "03"]) await addEntry(hour, `${hour}:00`, `${hour}:30`);
  vi.setSystemTime(new Date(at(27, "23:00")));
  cleanup();
  open(<PunchBlock />);
  expect(await punchButtons()).toEqual(["乙", "甲"]);
  vi.setSystemTime(new Date(at(28, "08:00")));
  cleanup();
  open(<PunchBlock />);
  expect(await punchButtons()).toEqual(["甲", "乙"]);
});

test("固定的排最前；超过 8 个的收进「更多…」，一样能记", async () => {
  for (let index = 1; index <= 9; index += 1) await addCategory(`类${index}`, "组", index);
  await saveRow(db, categoryTable, { id: "类9", pinnedOrder: 1 });
  open(<PunchBlock />);
  expect(await punchButtons()).toEqual(["类9", "类1", "类2", "类3", "类4", "类5", "类6", "类7"]);
  await click("更多…");
  await click("类8");
  await waitFor(async () => expect(await entries()).toEqual([span("类8", "00:00", "12:00")]));
});

test("还没有分类时，打点块指路去建，而不是一片空白", async () => {
  open(<PunchBlock />);
  await screen.findByText("先建几个分类");
  expect(screen.getByRole("link", { name: "去建分类" }).getAttribute("href")).toBe("/settings#categories");
});

test("同一组里不许两个同名分类，归档的也算", async () => {
  await addCategory("甲");
  await saveRow(db, categoryTable, { id: "甲", archivedAt: at(22, "00:00") });
  open(<CategoriesCard />);
  const input = await screen.findByLabelText("在「组」里加分类");
  fireEvent.change(input, { target: { value: " 甲 " } });
  await click("加分类");
  expect((await screen.findByRole("alert")).textContent).toContain("归档");
  expect(await listRows(db, categoryTable)).toHaveLength(2);
});

test("搜索只列有备注的，分类名和备注都能命中", async () => {
  await addCategory("读书");
  await addEntry("有", "08:00", "09:00", { categoryId: "读书", note: "第三章" });
  await addEntry("无", "09:00", "10:00", { categoryId: "读书" });
  const search = async (query: string) =>
    (await searchEntries(createRowReader(db), query)).map(({ text }) => text);
  expect(await search("读书")).toEqual(["读书：第三章"]);
  expect(await search("三章")).toEqual(["读书：第三章"]);
  expect(await search("别的")).toEqual([]);
});

const todayPage = (phase: SyncState["phase"]) => {
  const state: SyncState = { phase, failure: null, waiting: 0, blocked: 0, lastSyncedAt: null };
  const sync = {
    getState: () => state,
    subscribe: () => () => undefined,
    restart: () => undefined,
    realign: async () => undefined,
    takeServerData: async () => undefined,
    stop: () => undefined,
  };
  return open(
    <RunningSyncContext value={sync}>
      <PunchBlock />
      <EntriesBlock day="2026-12-23" />
    </RunningSyncContext>,
  );
};

test("没填过令牌：说去填令牌，只在这台设备上用的也进得去", async () => {
  todayPage("refused");
  await screen.findByText("还没填令牌，去设置里填");
  expect(screen.queryByText("先建几个分类")).toBeNull();
  expect(screen.getByRole("link", { name: /直接建分类/ }).getAttribute("href")).toBe("/settings#categories");
});

test("填了令牌、记录还没取完：不引导建分类、不说没有记录，不然照做就建出重复的", async () => {
  writeConnection({ baseUrl: "", token: "t" });
  todayPage("syncing");
  await screen.findByText("正在取你的记录…");
  expect(screen.queryByRole("link", { name: /建分类/ })).toBeNull();
  expect(screen.queryByText("这天还没有记录。")).toBeNull();
  cleanup();
  todayPage("offline");
  await screen.findByText(/还没取到你的记录/);
  expect(screen.queryByRole("link", { name: /建分类/ })).toBeNull();
});

test("取完了确实没有分类，才引导建分类", async () => {
  writeConnection({ baseUrl: "", token: "t" });
  await db.writeState("syncedOnce", true);
  await db.rows.clear();
  todayPage("idle");
  await screen.findByText("先建几个分类");
  await screen.findByText("这天还没有记录。");
});

test("开着补空档的框时过了半夜、同步又改了起点：框不关、字还在，关掉后再换天", async () => {
  await addCategory("甲");
  await addEntry("有", "08:00", "09:00");
  const view = (day: string) => (
    <LocalDbContext value={db}>
      <MemoryRouter>
        <EntriesBlock day={day} />
      </MemoryRouter>
    </LocalDbContext>
  );
  const { rerender } = render(view("2026-12-23"));
  await click(/09:00–12:00.*空着/);
  fill("备注", "打了一半");
  await saveRow(db, timeEntryTable, { id: "有", endAt: at(23, "09:30") });
  await screen.findByText("08:00–09:30");
  rerender(view("2026-12-24"));
  expect(screen.getByLabelText<HTMLInputElement>("备注").value).toBe("打了一半");
  expect(screen.getByLabelText<HTMLInputElement>("开始").value).toBe("09:00");
  await click("取消");
  await waitFor(() => expect(screen.queryByText("08:00–09:30")).toBeNull());
});

test("开着改记录的框时过了半夜：框不关、字还在", async () => {
  await addCategory("甲");
  await addEntry("有", "08:00", "09:00");
  const view = (day: string) => (
    <LocalDbContext value={db}>
      <MemoryRouter>
        <EntriesBlock day={day} />
      </MemoryRouter>
    </LocalDbContext>
  );
  const { rerender } = render(view("2026-12-23"));
  await click(/08:00–09:00/);
  fill("备注", "打了一半");
  rerender(view("2026-12-24"));
  expect(screen.getByLabelText<HTMLInputElement>("备注").value).toBe("打了一半");
});

test("开着框的那条在别处被删了：过了半夜照样换到新的一天", async () => {
  await addCategory("甲");
  await addEntry("有", "08:00", "09:00");
  const view = (day: string) => (
    <LocalDbContext value={db}>
      <MemoryRouter>
        <EntriesBlock day={day} />
      </MemoryRouter>
    </LocalDbContext>
  );
  const { rerender } = render(view("2026-12-23"));
  await click(/08:00–09:00/);
  await removeRow(db, timeEntryTable, "有");
  await waitFor(() => expect(screen.queryByLabelText("备注")).toBeNull());
  rerender(view("2026-12-24"));
  await waitFor(() => expect(screen.queryByText(/这里还是/)).toBeNull());
});

test("过了半夜换到新的一天：昨天那条「已删除」的提示不跟过来", async () => {
  await addCategory("甲");
  await addEntry("有", "08:00", "09:00");
  const view = (day: string) => (
    <LocalDbContext value={db}>
      <MemoryRouter>
        <EntriesBlock day={day} />
      </MemoryRouter>
    </LocalDbContext>
  );
  const { rerender } = render(view("2026-12-23"));
  await click(/08:00–09:00/);
  await click("删除");
  await screen.findByText("已删除");
  rerender(view("2026-12-24"));
  await screen.findByText("这天还没有记录。");
  expect(screen.queryByText("已删除")).toBeNull();
});

test("编辑时写出多长；跨到第二天又超过 12 小时的，醒目地问一句", async () => {
  await addCategory("甲");
  open(<EntriesBlock day="2026-12-21" />);
  await click(/00:00–24:00.*空着/);
  fill("开始", "09:00");
  fill(/^结束/, "10:20");
  expect(screen.getByText("共 1 小时 20 分").className).not.toContain("time-warn");
  fill("开始", "14:00");
  fill(/^结束/, "13:00");
  expect(screen.getByText("到第二天 13:00，共 23 小时，对吗").className).toContain("time-warn");
});

test("从搜索点进来的那一条标出来", async () => {
  await addCategory("甲");
  await addEntry("找到的", "08:00", "09:00");
  render(
    <LocalDbContext value={db}>
      <MemoryRouter initialEntries={["/day/2026-12-23#找到的"]}>
        <EntriesBlock day="2026-12-23" />
      </MemoryRouter>
    </LocalDbContext>,
  );
  const row = (await screen.findByText("08:00–09:00")).closest("li") as HTMLElement;
  expect(row.id).toBe("找到的");
  expect(row.hasAttribute("data-hit")).toBe(true);
});
