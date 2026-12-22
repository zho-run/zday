import "fake-indexeddb/auto";
import { expect, test } from "vitest";
import { hiddenPartsSetting, settingTable, timeZoneSetting } from "#core/settings.ts";
import { listRows } from "#foundation/client/rows.ts";
import { readSetting, saveSetting } from "#foundation/client/settings.ts";
import { createFeatureContext } from "#foundation/server/feature-context.ts";
import { pebbleTable, spanTable } from "./toy-tables.ts";
import { createTwoDevices } from "./two-devices.ts";

const contextOf = (world: ReturnType<typeof createTwoDevices>) =>
  createFeatureContext({ db: world.serverDb(), store: world.server(), countables: [], now: world.now });

test("一台设备改了设置，服务器和别的设备都跟着变；服务器改的，设备也收得到", async () => {
  const world = createTwoDevices();
  await saveSetting(world.a.db, timeZoneSetting, "Asia/Tokyo");
  await world.a.sync();
  await world.b.sync();
  expect(await readSetting(world.b.db, timeZoneSetting)).toBe("Asia/Tokyo");
  expect(contextOf(world).timeZone()).toBe("Asia/Tokyo");

  const hidden = { pebble: { hiddenOn: "2026-12-01", by: "report" as const } };
  contextOf(world).writeSetting(hiddenPartsSetting, hidden);
  await world.b.sync();
  expect(await readSetting(world.b.db, hiddenPartsSetting)).toEqual(hidden);
});

test("存的设置看不懂时用默认的，不让整页打不开", async () => {
  const { a } = createTwoDevices();
  await a.save(settingTable, { id: timeZoneSetting.key, value: "火星/某处" });
  expect(await readSetting(a.db, timeZoneSetting)).toBe("Asia/Shanghai");
});

test("外部程序重复提交只有一行；用户删掉的，再提交也不会回来", async () => {
  const world = createTwoDevices();
  const context = contextOf(world);
  expect(context.addOnce(pebbleTable, { id: "ext-1", text: "一" })).toBe(true);
  expect(context.addOnce(pebbleTable, { id: "ext-1", text: "改" })).toBe(false);
  await world.a.sync();
  await world.a.remove(pebbleTable, "ext-1");
  await world.a.sync();
  expect(context.addOnce(pebbleTable, { id: "ext-1", text: "一" })).toBe(false);
  expect(world.server().list(pebbleTable)).toEqual([]);
});

test("取一段时，跨过起点的那一条也算在内，两端取出来的一样", async () => {
  const world = createTwoDevices();
  for (const from of [0, 10, 20, 30])
    await world.a.save(spanTable, { from, to: from + 10, label: `${from}` });
  await world.a.sync();
  const sortOf = (from: number) => String(from + 100_000).padStart(6, "0");
  const range = { from: sortOf(15), to: sortOf(25), withPrevious: true } as const;
  const onDevice = await listRows(world.a.db, spanTable, range);
  expect(onDevice.map(({ label }) => label)).toEqual(["20", "10"]);
  expect(world.server().list(spanTable, range)).toEqual(onDevice);
  expect((await listRows(world.a.db, spanTable, { limit: 1 })).map(({ label }) => label)).toEqual(["30"]);
});
