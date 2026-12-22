// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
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
      <DoneBlock day="2026-12-23" />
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
