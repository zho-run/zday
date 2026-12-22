// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, test } from "vitest";
import { LocalDb } from "#foundation/client/local-db.ts";
import { LocalDbContext, listRows, saveRow } from "#foundation/client/rows.ts";
import { doneItemTable } from "../define.ts";
import { DoneBlock } from "./DoneBlock.tsx";

let dbCount = 0;
let db: LocalDb;

beforeEach(() => {
  db = new LocalDb({ tables: [doneItemTable], name: `done-block-${++dbCount}` });
});
afterEach(cleanup);

const open = () =>
  render(
    <LocalDbContext value={db}>
      <MemoryRouter>
        <DoneBlock day="2026-12-23" />
      </MemoryRouter>
    </LocalDbContext>,
  );
const save = (title: string, doneAt: string) =>
  saveRow(db, doneItemTable, { title, doneAt, source: "day-end" });

test("删掉最后一件，撤销还在；撤销回来的是原来那一件", async () => {
  const { id, createdAt } = await save("写周报", "2026-12-23T06:20:00.000Z");
  open();
  await userEvent.click(await screen.findByRole("button", { name: "删除「写周报」" }));
  await screen.findByText("做完的事 0 件");
  expect(await listRows(db, doneItemTable)).toEqual([]);
  await userEvent.click(screen.getByRole("button", { name: "撤销" }));
  await screen.findByText("做完的事 1 件");
  expect(await listRows(db, doneItemTable)).toMatchObject([{ id, createdAt, title: "写周报" }]);
  expect(screen.queryByRole("button", { name: "撤销" })).toBeNull();
});

test("只列这一天的，从早到晚；别的日子删不着", async () => {
  await save("下午的", "2026-12-23T06:20:00.000Z");
  await save("上午的", "2026-12-23T01:00:00.000Z");
  await save("第二天零点的", "2026-12-23T16:00:00.000Z");
  open();
  await screen.findByText("做完的事 2 件");
  await waitFor(() =>
    expect(screen.getAllByRole("listitem").map((entry) => entry.textContent)).toEqual([
      expect.stringContaining("上午的"),
      expect.stringContaining("下午的"),
    ]),
  );
});

test("删掉中间一件，撤销就留在那一行，不跑到列表底下", async () => {
  for (const [title, hour] of [
    ["早", "01"],
    ["中", "02"],
    ["晚", "03"],
  ]) {
    await save(title as string, `2026-12-23T${hour}:00:00.000Z`);
  }
  open();
  await userEvent.click(await screen.findByRole("button", { name: "删除「中」" }));
  await screen.findByText("做完的事 2 件");
  const rows = () => screen.getAllByRole("listitem", { hidden: true }).map((row) => row.textContent);
  expect(rows()).toEqual([expect.stringContaining("早"), "已删除「中」撤销", expect.stringContaining("晚")]);
});
