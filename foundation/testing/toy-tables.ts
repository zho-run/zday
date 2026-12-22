import { z } from "zod";
import { deriveId } from "#core/derive-id.ts";
import { type SyncRow, type SyncTable, syncRowShape } from "#core/sync-table.ts";
import type { FeatureClient } from "#foundation/client/feature-client.ts";
import type { FeatureServer } from "#foundation/server/feature-server.ts";

/** 只给测试用的小石子：note 可空，badge 只由服务器写。 */
export interface Pebble extends SyncRow {
  text: string;
  note: string | null;
  badge: string | null;
}

export const pebbleTable: SyncTable<Pebble> = {
  name: "pebbles",
  schema: z.looseObject({
    ...syncRowShape,
    text: z.string().min(1).max(200),
    note: z.string().nullable().default(null),
    badge: z.string().nullable().default(null),
  }),
  columns: { text: { column: "text" }, note: { column: "note" }, badge: { column: "badge_text" } },
  serverOnly: ["badge"],
  sortKey: (row) => row.createdAt,
};

export const pebbleServer: FeatureServer = {
  id: "pebble",
  migrations: [
    `CREATE TABLE pebbles (
      id TEXT PRIMARY KEY, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      text TEXT NOT NULL, note TEXT CHECK (note <> '撞约束'), badge_text TEXT
    )`,
  ],
};

/** 只给测试用的线段，占 [from, to)。同一处只能归一条，后编辑的压住先编辑的。 */
export interface Span extends SyncRow {
  from: number;
  to: number;
  label: string;
}

export const spanTable: SyncTable<Span> = {
  name: "spans",
  schema: z
    .looseObject({ ...syncRowShape, from: z.number().int(), to: z.number().int(), label: z.string() })
    .refine(({ from, to }) => from < to),
  columns: { from: { column: "from_at" }, to: { column: "to_at" }, label: { column: "label" } },
  serverOnly: [],
  sortKey: (row) => sortValueAt(row.from),
};
/** 负数也要排对，所以整体加一个偏移再补零。 */
const sortValueAt = (at: number) => String(at + 100_000).padStart(6, "0");

/** 两端共用的规则：incoming 刚写入，neighbours 是跟它重叠的行，算出要改哪些、删哪些。 */
export function trimSpans(incoming: Span, neighbours: readonly Span[]): { puts: Span[]; removes: string[] } {
  const puts: Span[] = [];
  const removes: string[] = [];
  const cut = (loser: Span, winners: readonly Span[]) => {
    let pieces = [loser];
    for (const winner of winners) {
      pieces = pieces.flatMap((piece) => {
        const left = { ...piece, to: Math.min(piece.to, winner.from) };
        const right = { ...piece, from: Math.max(piece.from, winner.to) };
        const hasLeft = left.from < left.to;
        if (hasLeft) right.id = deriveId(piece.id, winner.id);
        return [...(hasLeft ? [left] : []), ...(right.from < right.to ? [right] : [])];
      });
    }
    puts.push(...pieces);
    if (!pieces.some(({ id }) => id === loser.id)) removes.push(loser.id);
  };
  const later = neighbours.filter(({ updatedAt }) => updatedAt > incoming.updatedAt);
  if (later.length > 0) cut(incoming, later);
  for (const earlier of neighbours) if (!later.includes(earlier)) cut(earlier, [incoming]);
  return { puts, removes };
}

export const spanServer: FeatureServer = {
  id: "span",
  migrations: [
    `CREATE TABLE spans (
      id TEXT PRIMARY KEY, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      from_at INTEGER NOT NULL, to_at INTEGER NOT NULL, label TEXT NOT NULL
    )`,
  ],
  tidy: {
    spans: (context, row) => {
      const incoming = row as Span;
      const { from, to, id } = incoming;
      const overlapping = context.find("from_at < ? AND to_at > ? AND id <> ?", to, from, id) as Span[];
      const { puts, removes } = trimSpans(incoming, overlapping);
      removes.forEach(context.remove);
      puts.forEach(context.put);
    },
  },
};

export const spanClient: FeatureClient = {
  id: "span",
  tidy: {
    spans: async (context, row) => {
      const incoming = row as Span;
      const startedBefore = (await context.between({ to: sortValueAt(incoming.to) })) as Span[];
      const overlapping = startedBefore.filter(
        ({ id, from, to }) => id !== incoming.id && from < incoming.to && to > incoming.from,
      );
      const { puts, removes } = trimSpans(incoming, overlapping);
      for (const id of removes) await context.remove(id);
      for (const span of puts) await context.put(span);
    },
  },
};
