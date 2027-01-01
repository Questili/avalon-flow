import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonEngineHistoryEntry } from "@t3tools/contracts/avalonEngineHistory";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { timeIn } from "../../work/money.ts";
import { homeCurrency } from "../../work/companyProfile.ts";
import { ownerZone } from "../../work/recordRows.ts";
import { outlinesFor } from "../service/compose.ts";
import { spaceStore } from "../service/SpaceRecords.ts";
import { kindWords } from "../service/words.ts";
import { changeSeenSql, filesNamedFor } from "../store/held.ts";
import { readLogged } from "../store/logged.ts";
import { openViewer, type Held } from "../store/viewer.ts";
import type { Change, Who } from "../types.ts";
import type { AvalonViewer } from "../../work/teamView.ts";
import { whoFor } from "../service/chatRefs.ts";
import { peopleNames } from "../store/titles.ts";
import { EVERYTHING } from "../waits/query.ts";
import { buildHistoryEntry, collectHistoryRefs, parseVia } from "./describe.ts";
import { removedRows } from "./removed.ts";
import { resolveKeys, resolveWakeups } from "./service.ts";

const PAGE = 200;
const encodeIds = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Schema.String)));

const encodeEntry = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

export type RecentChange = {
  readonly entry: AvalonEngineHistoryEntry;
  readonly space: string;
  readonly spaceName: string;
  /** The agent turn that made it. */
  readonly wakeupId: string | null;
  /** Some of the record's words came from outside the company. */
  readonly outside: boolean;
};

export type RecentAsk = {
  readonly orgId: AvalonOrgId;
  readonly who: Who;
  /** Milliseconds: from this moment, and before that one. */
  readonly from?: number | undefined;
  readonly until?: number | undefined;
  /** Log numbers: after this one, up to and with that one. */
  readonly after?: number | undefined;
  readonly upTo?: number | undefined;
  /** Only what these agent turns did. */
  readonly wakeups?: ReadonlyArray<string> | undefined;
  /** Only changes to records of these kinds. */
  readonly kinds?: ReadonlyArray<string> | undefined;
  /** Gives up after so many looks at the log, where nothing they may read has come by. */
  readonly looks?: number | undefined;
  /** Who did what to a money record removed since, which otherwise only an owner hears of, and by no name. */
  readonly withRemoved?: boolean | undefined;
  /** Nothing these agent turns did. */
  readonly except?: ReadonlyArray<string> | undefined;
  readonly limit: number;
};

type LogRow = Omit<Change, "id" | "was" | "became"> & {
  readonly kind: number;
  readonly rid: number;
  readonly id: string;
  readonly was: string;
  readonly became: string;
};

/** What a service says of its own rows is nobody's doing, and would leave no room for what was. */
const OURS = "(h.via IS NULL OR h.via NOT GLOB 'sync*')";

/** How the log names these agent turns: `turn:<wakeup>`, or `turn:<wakeup>:for:<person>`. */
const viasOf = Effect.fn("SpaceHistory.viasOf")(function* (
  orgId: AvalonOrgId,
  wakeups: ReadonlyArray<string>,
) {
  if (wakeups.length === 0) return [];
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{
    via: string;
  }>`SELECT DISTINCT log.via FROM json_each(${encodeIds(wakeups)}) turn
    JOIN avalon_engine_changes log ON log.org_id = ${orgId}
      AND log.via >= 'turn:' AND log.via < 'turn;'
      AND log.via >= 'turn:' || turn.value AND log.via < 'turn:' || turn.value || ';'
    WHERE log.via = 'turn:' || turn.value
      OR substr(log.via, 1, length(turn.value) + 10) = 'turn:' || turn.value || ':for:'`;
  return rows.map((row) => row.via);
});

/**
 * What happened in every Space in a stretch of the log, newest first, as this person may read it.
 * A change to nothing they can read is left out and never counted.
 */
export const recentChanges = Effect.fn("SpaceHistory.recent")(function* (ask: RecentAsk) {
  const { orgId, who, limit } = ask;
  const sql = yield* SqlClient.SqlClient;
  const store = yield* spaceStore();
  const company = yield* store.company(orgId);
  const items: Array<RecentChange> = [];
  if (Object.keys(company.c.kinds).length === 0 || limit <= 0) return { items, more: false };
  const only = ask.wakeups === undefined ? undefined : yield* viasOf(orgId, ask.wakeups);
  if (only?.length === 0) return { items, more: false };
  const except = yield* viasOf(orgId, ask.except ?? []);
  const zone = yield* ownerZone(orgId);
  const now = timeIn(yield* Clock.currentTimeMillis, zone).slice(0, 16);
  const home = yield* homeCurrency(orgId);
  const viewer = yield* openViewer(
    {
      org: orgId,
      who,
      today: now.slice(0, 10),
      now,
      home,
      people: (ids) => Effect.provideService(peopleNames(orgId, ids), SqlClient.SqlClient, sql),
    },
    company,
  );
  const kindOf = new Map([...viewer.catalog.values()].map((table) => [table.kind, table]));
  const spaces = new Map(outlinesFor(company).map((one) => [one.space, one.name]));
  const held = new Map<number, Held["row"]>();
  const gone = new Set<number>();
  const among = ask.kinds?.flatMap((kind) => viewer.catalog.get(kind)?.kind ?? []);
  if (among?.length === 0) return { items, more: false };
  let before = ask.upTo === undefined ? Number.MAX_SAFE_INTEGER : ask.upTo + 1;
  // Asked for a few, the first look is a short one.
  let size = Math.min(PAGE, limit * 10);
  let looks = 0;
  let isFull = true;
  while (isFull && looks < (ask.looks ?? Infinity)) {
    const log: ReadonlyArray<LogRow> =
      yield* sql<LogRow>`SELECT h.seq, h.at, h.by_id AS "by", h.via, h.op, h.was,
        h.became, h.kind, h.rid, i.id
      FROM avalon_engine_changes h JOIN avalon_engine_ids i ON i.org_id = h.org_id AND i.rid = h.rid
      WHERE h.org_id = ${orgId} AND h.seq < ${before} AND h.seq > ${ask.after ?? 0}
        AND h.at >= ${ask.from ?? 0} AND h.at < ${ask.until ?? Number.MAX_SAFE_INTEGER}
        AND ${changeSeenSql(sql, who, "h")} AND ${sql.literal(OURS)}
        AND ${among === undefined ? sql`1` : sql.in("h.kind", among)}
        AND ${only === undefined ? sql`1` : sql`h.via IN (SELECT value FROM json_each(${encodeIds(only)}))`}
        AND ${except.length === 0 ? sql`1` : sql`(h.via IS NULL OR h.via NOT IN (SELECT value FROM json_each(${encodeIds(except)})))`}
      ORDER BY h.seq DESC LIMIT ${size}`;
    if (log.length === 0) return { items, more: false };
    before = log.at(-1)!.seq;
    for (const [number, some] of Map.groupBy(log, (row) => row.kind)) {
      const table = kindOf.get(number);
      const rids = [...new Set(some.map((row) => row.rid))].filter((rid) => !held.has(rid));
      if (table === undefined || rids.length === 0) continue;
      for (const one of yield* viewer.rows(table.name, { rids })) held.set(one.rid, one.row);
    }
    if (ask.withRemoved === true) {
      const rest = new Map(
        log.flatMap(({ rid, id }) => (held.has(rid) ? [] : [[rid, id] as const])),
      );
      const removed = [...rest].map(([rid, id]) => ({ rid, id }));
      for (const one of yield* removedRows(viewer, orgId, removed)) {
        held.set(one.rid, one.row);
        gone.add(one.rid);
      }
    }
    const seen = log.flatMap(({ kind, rid, was, became, ...change }) => {
      const row = held.get(rid);
      const table = kindOf.get(kind);
      if (row === undefined || table === undefined) return [];
      const reader = gone.has(rid) ? { ...who, owner: false } : who;
      const readable = (text: string) => readLogged(table, reader, row.cells, text);
      return [
        { row, own: false, change: { ...change, was: readable(was), became: readable(became) } },
      ];
    });
    const refs = collectHistoryRefs(viewer.c, seen);
    const lookup = {
      titles: yield* viewer.titles([...refs.records, ...seen.map(({ row }) => row.id)]),
      people: yield* peopleNames(orgId, [...refs.people]),
      wakeups: yield* resolveWakeups(orgId, [...refs.wakeups]),
      keys: yield* resolveKeys(orgId, [...refs.keys]),
      files: yield* filesNamedFor(orgId, who, [...refs.files]),
      home,
      locale: viewer.locale,
    };
    const told = new Map(
      seen.map((item) => [
        item.change.seq,
        buildHistoryEntry({ c: viewer.c, who, ...item, lookup }),
      ]),
    );
    const outside = new Set(
      (yield* sql<{ id: string }>`SELECT DISTINCT one.value AS id
        FROM json_each(${encodeIds([...new Set(log.map((row) => row.id))])}) one
        JOIN avalon_event_outside o ON o.org_id = ${orgId}
          AND o.event_id >= 'space-change:' || one.value || ':'
          AND o.event_id < 'space-change:' || one.value || ';'`).map((row) => row.id),
    );
    for (const row of log) {
      const via = parseVia(row.via);
      const kind = viewer.c.kinds[kindOf.get(row.kind)?.name ?? ""];
      if (kind === undefined) continue;
      // Nobody opens a reversed record any more; an owner still hears that it went.
      const entry =
        told.get(row.seq) ??
        (who.owner && row.op === "reverse" && !held.has(row.rid)
          ? ({
              seq: row.seq,
              at: row.at,
              record: {
                id: row.id,
                kind: kind.name,
                title: row.id,
                one: kindWords(kind.name, kind.d as never).one,
                own: false,
              },
              op: "reverse",
              who: null,
              summary: `Reversed ${row.id}`,
              changes: [],
            } satisfies AvalonEngineHistoryEntry)
          : undefined);
      if (entry === undefined) continue;
      if (items.length === limit) return { items, more: true };
      items.push({
        entry,
        space: kind.space,
        spaceName: spaces.get(kind.space) ?? kind.space,
        wakeupId: via.kind === "turn" ? via.wakeupId : null,
        outside: outside.has(row.id),
      });
    }
    isFull = log.length >= size;
    size = Math.min(PAGE, size * 10);
    looks += 1;
  }
  return { items, more: false };
});

/** The same for what a turn or a day is told to: the owner level, or people who each may read it. */
export const recentChangesFor = Effect.fn("SpaceHistory.recentFor")(function* (
  viewer: AvalonViewer,
  ask: Omit<RecentAsk, "who">,
) {
  if (viewer._tag === "ownerLevel") return yield* recentChanges({ ...ask, who: EVERYTHING });
  const [first, ...others] = yield* Effect.forEach(viewer.people, (personId) =>
    Effect.flatMap(whoFor(ask.orgId, personId), (who) => recentChanges({ ...ask, who })),
  );
  if (first === undefined) return { items: [], more: false };
  const told = (one: RecentChange) => encodeEntry([one.entry.summary, one.entry.changes]);
  const same = others.map((read) => new Map(read.items.map((one) => [one.entry.seq, told(one)])));
  return {
    items: first.items.filter((one) => same.every((read) => read.get(one.entry.seq) === told(one))),
    more: first.more || others.some((read) => read.more),
  };
});

/** How many changes to records there were in a stretch of the log, for the owner level only. */
export const countSpaceChanges = Effect.fn("SpaceHistory.count")(function* (
  ask: Pick<RecentAsk, "orgId" | "after" | "upTo" | "except">,
) {
  const sql = yield* SqlClient.SqlClient;
  const except = yield* viasOf(ask.orgId, ask.except ?? []);
  const [row] = yield* sql<{ count: number }>`SELECT COUNT(*) AS count FROM avalon_engine_changes h
    WHERE h.org_id = ${ask.orgId} AND h.rid IS NOT NULL AND h.seq > ${ask.after ?? 0}
      AND h.seq <= ${ask.upTo ?? Number.MAX_SAFE_INTEGER} AND ${sql.literal(OURS)}
      AND ${except.length === 0 ? sql`1` : sql`(h.via IS NULL OR h.via NOT IN (SELECT value FROM json_each(${encodeIds(except)})))`}`;
  return row?.count ?? 0;
});

/** How far back the newest change to a page is looked for: one from before that goes unsaid. */
const LOOKED_BACK = { changes: 20_000, looks: 4 };

/** When a record of these kinds last changed and who did it, as far as this person may read the change. */
export const lastChange = Effect.fn("SpaceHistory.last")(function* (
  ask: Pick<RecentAsk, "orgId" | "who"> & {
    readonly kinds: ReadonlyArray<string>;
    /** The newest change the page has seen. */
    readonly seq: number;
  },
) {
  const { kinds, orgId, seq, who } = ask;
  if (kinds.length === 0) return undefined;
  const { items } = yield* recentChanges({
    orgId,
    who,
    kinds,
    upTo: seq,
    after: Math.max(0, seq - LOOKED_BACK.changes),
    looks: LOOKED_BACK.looks,
    withRemoved: true,
    limit: 1,
  });
  const [entry] = items.map((one) => one.entry);
  return entry && { at: entry.at, ...(entry.who === null ? {} : { by: entry.who }) };
});
