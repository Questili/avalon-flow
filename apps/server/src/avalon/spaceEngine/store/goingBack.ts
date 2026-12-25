// goingBack.ts: what each record holds once a Space goes back to an earlier version. Every version had
// its own columns, and what people did since is told by the log alone.
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import type { C } from "../lang.ts";
import { kindOfId, type Rec } from "../reader.ts";
import type { GoingBack, NotedColumns, Raw, WrittenThen } from "../types.ts";
import {
  type Catalog,
  type Column,
  columnsThen,
  NEW_COLUMN,
  type Noted,
  readAs,
  readThrough,
  spaceOf,
  STAGE,
  tableOf,
} from "./catalog.ts";
import { JOINED } from "./held.ts";

const asJson = (value: ReadonlyArray<unknown>) => JSON.stringify(value);
const rawIn = (text: string) => JSON.parse(text) as Raw;
const notedIn = (text: string) => JSON.parse(text) as NotedColumns;

/** Written by a publish itself: records Settings moves, and a first stage given or taken. */
const BY_PUBLISH = "adjust";
/** Written by going back, after its publish: what is brought over or put back. */
export const CARRIED = "adjust:back";

/** What someone last wrote in a detail or as its stage, and the column that was then. */
type Since = {
  readonly column?: Column | undefined;
  readonly value: Raw;
  /** Nobody did: it is what was there before a publish changed it. */
  readonly isBefore?: true;
  /** A publish has changed it since. */
  readonly isOver?: true;
};
/** By record, then detail. */
type Written = Map<string, Map<string, Since>>;

/** Where a version's time ended: before all that the publish after it wrote, its own moves too. */
const endOf = Effect.fnUntraced(function* (org: string, space: string, version: number) {
  const sql = yield* SqlClient.SqlClient;
  type Line = { readonly seq: number; readonly at: number; readonly definition: number };
  const [next] = yield* sql<{ version: number; at: number }>`SELECT version, at
    FROM avalon_engine_versions WHERE org_id = ${org} AND space = ${space}
      AND version > ${version} ORDER BY version LIMIT 1`;
  // Its own line, or, from before those said which version they are of, the first since it was made.
  const [line] =
    next === undefined
      ? []
      : yield* sql<Line>`SELECT seq, at, definition
        FROM avalon_engine_changes WHERE org_id = ${org} AND rid IS NULL AND op = 'publish'
          AND at >= ${next.at}
        ORDER BY json_extract(became, '$.version') IS ${next.version}
          AND json_extract(became, '$.space') IS ${space} DESC, seq LIMIT 1`;
  // Its columns left as it was archived, by itself or along with another.
  const [away] = yield* sql<Line>`SELECT seq, at, definition
    FROM avalon_engine_changes WHERE org_id = ${org} AND rid IS NULL AND op = 'publish'
      AND json_extract(became, '$.did') = 'archived'
      AND (json_extract(became, '$.space') = ${space} AND json_extract(became, '$.version') = ${version}
        OR became -> '$.asleep' ->> ${space} = ${version})
      ${line === undefined ? sql`` : sql`AND seq < ${line.seq}`}
    ORDER BY seq LIMIT 1`;
  const end = away ?? line;
  if (end === undefined) return next && { at: next.at, since: 0 };
  const [last] = yield* sql<{ seq: number }>`SELECT seq FROM avalon_engine_changes
    WHERE org_id = ${org} AND seq < ${end.seq} AND via <> ${BY_PUBLISH}
      AND NOT (rid IS NULL AND op = 'publish' AND definition = ${end.definition})
    ORDER BY seq DESC LIMIT 1`;
  const since = last?.seq ?? 0;
  if (away === undefined) return { at: next!.at, since };
  // An archive keeps no time of its own but its line's, which came after its columns left.
  const [before] = yield* sql<{ at: number }>`SELECT at FROM avalon_engine_changes
    WHERE org_id = ${org} AND rid IS NULL AND op = 'publish' AND seq < ${away.seq}
      AND definition < ${away.definition} ORDER BY seq DESC LIMIT 1`;
  return { at: Math.min((before?.at ?? 0) + 1, away.at), since };
});

/**
 * What earlier versions kept each detail in, and what people wrote or cleared since: in those with
 * another column, in ones they don't have, and where a publish changed it. Only the log knows: a blank
 * cell may have been cleared. What a publish did by itself is no part of the version before it.
 */
export const goingBack = Effect.fn("SpaceStore.goingBack")(function* (
  org: string,
  live: { readonly c: C; readonly catalog: Catalog },
  c: C,
  back: ReadonlyArray<GoingBack>,
) {
  const sql = yield* SqlClient.SqlClient;
  const { catalog } = live;
  const went = new Map<string, { at: number; since: number; columns: Noted }>();
  for (const { space, version } of back) {
    const end = yield* endOf(org, space, version);
    if (end === undefined) continue;
    // Before they were written down only their times tell, unless the clock went back in between.
    const [own] = yield* sql<{ columns: string | null; inOrder: 0 | 1 }>`SELECT v.columns,
        NOT EXISTS (SELECT 1 FROM avalon_engine_versions o
          WHERE o.org_id = v.org_id AND o.space = v.space AND o.version <> v.version
            AND (o.version > v.version) <> (o.at > v.at)) AS inOrder
      FROM avalon_engine_versions v
      WHERE v.org_id = ${org} AND v.space = ${space} AND v.version = ${version}`;
    const columns = own?.columns ? notedIn(own.columns) : own?.inOrder ? "before" : null;
    went.set(space, { ...end, columns });
  }
  /** The Space whose version says there is this detail, or there was. */
  const wentOf = (kind: string, name: string) => {
    const has = name === STAGE || c.kinds[kind]?.fields[name] !== undefined;
    return went.get(spaceOf(has ? c : live.c, kind, name) ?? "");
  };
  const { had, unknown } = columnsThen(c, catalog, went);
  const { through, unread } = yield* readThrough(c, catalog, had);
  const written: Written = new Map();
  /** Records someone put at another stage since than the first. */
  const stepped = new Set<string>();
  for (const [name, table] of through) {
    const { fields, stages } = c.kinds[name]!;
    const ever = [...table.ever.values()];
    const now = catalog.get(name)!.live;
    const looked = ever.filter((column) => {
      const into = table.live.get(column.name);
      const isBack = wentOf(name, column.name) !== undefined;
      if (fields[column.name] === undefined) return isBack && now.has(column.name);
      if (isBack) return into !== undefined;
      // Going forward it matters only for one that comes back.
      if (into === undefined || now.get(column.name)?.field === into.field) return false;
      return ever.some((one) => one.name === column.name && one.field !== into.field);
    });
    const sinces = new Map(
      [STAGE, ...looked.map((column) => column.name)].map((detail) => [
        detail,
        wentOf(name, detail)?.since,
      ]),
    );
    if (looked.length === 0 && sinces.get(STAGE) === undefined) continue;
    // A stage is never looked at going forward.
    const first = Math.min(
      ...[...sinces].flatMap(([detail, since]) =>
        detail === STAGE ? (since ?? []) : (since ?? 0),
      ),
    );
    const keys = [...looked.map((one) => String(one.field)), STAGE];
    const rows = yield* sql<{
      seq: number;
      id: string;
      key: string;
      value: string;
      was: string | null;
      via: string;
      op: string;
      at: number;
    }>`SELECT c.seq, c.at, i.id, j.key, c.became -> j.fullkey AS value, c.was -> j.fullkey AS was, c.via, c.op
      FROM avalon_engine_changes c JOIN json_each(c.became) j
        JOIN avalon_engine_ids i ON i.rid = c.rid
      WHERE c.org_id = ${org} AND +c.kind = ${table.kind}
        AND c.seq > ${first}
        AND j.key IN (SELECT value FROM json_each(${asJson(keys)}))
      ORDER BY c.seq`;
    for (const { seq, at, id, key, value, was, via, op } of rows) {
      const column = key === STAGE ? undefined : table.ever.get(Number(key))!;
      const detail = column?.name ?? STAGE;
      const since = sinces.get(detail);
      if ((detail === STAGE && since === undefined) || seq <= (since ?? 0)) continue;
      // One that comes back forward holds all that was written before it left.
      if (since === undefined && at < (table.live.get(detail)?.retired ?? 0)) continue;
      const all = written.get(id) ?? new Map<string, Since>();
      written.set(id, all);
      const one = all.get(detail);
      const isOwn = via !== CARRIED && (since === undefined || via !== BY_PUBLISH);
      if (isOwn) {
        all.set(detail, { column, value: rawIn(value) });
        if (detail === STAGE && op !== "add") stepped.add(id);
      } else if (since === undefined) continue;
      else if (one !== undefined) {
        if (!one.isBefore && one.column === column) all.set(detail, { ...one, isOver: true });
      } else if (column === undefined || table.live.get(detail)?.field === column.field)
        all.set(detail, { column, value: rawIn(was ?? "null"), isBefore: true });
    }
    for (const [id, all] of written) {
      if (kindOfId(id) !== name) continue;
      // What is still as it was written, where that version keeps it too, needs nothing.
      for (const [detail, one] of all) {
        const isThere =
          detail === STAGE
            ? true
            : fields[detail] !== undefined && table.live.get(detail)?.field === one.column?.field;
        const isChanged = one.isBefore === true || one.isOver === true;
        if (isThere && !isChanged) all.delete(detail);
        else if (detail === STAGE && stages.length === 0) all.delete(detail);
      }
      if (all.size === 0) written.delete(id);
    }
    // One that comes back forward is a new one where what was written last is nothing it can read.
    const forward = new Set(
      looked.flatMap((one) => (wentOf(name, one.name) === undefined ? [one.name] : [])),
    );
    for (const field of forward) {
      const into = table.live.get(field)!;
      const lost = [...written].flatMap(([id, all]) => {
        const last = kindOfId(id) === name ? all.get(field) : undefined;
        return last?.column !== undefined &&
          last.column.field !== into.field &&
          readAs(fields[field]!, last.column, into, last.value) === undefined
          ? [id]
          : [];
      });
      const [held] =
        lost.length === 0
          ? []
          : yield* sql.unsafe(
              `SELECT 1 FROM ${tableOf(table.kind)} WHERE gone_at IS NULL AND rid IN (
                SELECT rid FROM avalon_engine_ids WHERE org_id = ? AND id IN (SELECT value FROM json_each(?))) LIMIT 1`,
              [org, asJson(lost)],
            );
      if (held === undefined) continue;
      had.set(name, new Map([...(had.get(name) ?? []), [field, NEW_COLUMN]]));
      through.set(name, {
        ...through.get(name)!,
        live: new Map([...through.get(name)!.live].filter(([one]) => one !== field)),
      });
      for (const [id, all] of written) if (kindOfId(id) === name) all.delete(field);
    }
  }
  return {
    had,
    unknown,
    through,
    unread,
    written,
    stepped,
    isBack: (kind: string, name: string) => wentOf(kind, name) !== undefined,
  };
});
export type Going = Effect.Success<ReturnType<typeof goingBack>>;

/** What of a record isn't in the column it goes back to as it has to be. */
export const writtenElsewhere = (c: C, catalog: Catalog, { written }: Going, rec: Rec) =>
  [...(written.get(rec.id) ?? [])].flatMap(([name, { column, value, isBefore, isOver }]) => {
    const field = c.kinds[rec.kind]?.fields[name];
    const into = catalog.get(rec.kind)?.live.get(name);
    if (field === undefined || into === undefined || column === undefined) return [];
    const isThere = into.field === column.field;
    if (isThere && !isBefore && !isOver) return [];
    const read = readAs(field, column, into, value);
    // A publish found it another place already, which will do.
    const now = isThere && isOver ? (rec.f[name] ?? null) : undefined;
    const isRead = now !== undefined && readAs(field, column, into, now) !== undefined;
    return read === undefined && isRead ? [] : [{ name, column, value, read }];
  });
/** The stage it goes back to, when a publish moved it from there. */
export const stageBefore = (c: C, { written }: Going, rec: Rec): string | undefined => {
  const one = written.get(rec.id)?.get(STAGE);
  return typeof one?.value === "string" && c.kinds[rec.kind]?.stages.includes(one.value)
    ? one.value
    : undefined;
};
/** A record with that brought over. A removed one holds nothing where that can't be read. */
export const broughtOver = (
  c: C,
  catalog: Catalog,
  going: Going,
  rec: Rec,
  /** The moment on the company's own clock. */
  moment: string,
): Rec => {
  const over = writtenElsewhere(c, catalog, going, rec).filter(
    ({ name, read }) => JSON.stringify(read ?? null) !== JSON.stringify(rec.f[name] ?? null),
  );
  const stage = stageBefore(c, going, rec) ?? rec.stage;
  if (over.length === 0 && stage === rec.stage) return rec;
  const f = {
    ...rec.f,
    ...Object.fromEntries(over.map(({ name, read }) => [name, read ?? null])),
  };
  return stage === rec.stage
    ? { ...rec, f }
    : { ...rec, f, stage, since: moment, prevStage: undefined };
};

/**
 * What people wrote since an earlier version was live, by the version that was live as they did, on
 * removed records too: they can be put back. Of what was there before, only when someone was given a
 * role or came to the company since.
 */
export const writtenSince = Effect.fn("SpaceStore.writtenSince")(function* (
  org: string,
  catalog: Catalog,
  { space, version }: GoingBack,
  /** Only what came after this line. */
  after = 0,
) {
  const sql = yield* SqlClient.SqlClient;
  const [end] = yield* sql<{ seq: number }>`SELECT COALESCE(MAX(seq), 0) AS seq
    FROM avalon_engine_changes WHERE org_id = ${org}`;
  const seq = end!.seq;
  const later = yield* sql<{ version: number; at: number }>`SELECT version, at
    FROM avalon_engine_versions WHERE org_id = ${org} AND space = ${space} AND version > ${version}
    ORDER BY version`;
  if (later.length === 0) return { seq, written: [] };
  const [first] = later;
  const lines = yield* sql<{
    seq: number;
    at: number;
    space: string | null;
    version: number | null;
  }>`
    SELECT seq, at, json_extract(became, '$.space') AS space,
      json_extract(became, '$.version') AS version
    FROM avalon_engine_changes WHERE org_id = ${org} AND rid IS NULL AND op = 'publish'
      AND at >= ${first!.at} ORDER BY seq`;
  const starts = later.flatMap((one) => {
    const line =
      lines.find((had) => had.space === space && had.version === one.version) ??
      lines.find((had) => had.at >= one.at);
    return line === undefined ? [] : [[line.seq, one.version] as const];
  });
  const [come] = yield* sql`SELECT 1 FROM avalon_engine_spaces s WHERE s.org_id = ${org}
    AND s.space = ${space} AND (EXISTS (SELECT 1 FROM avalon_engine_roles r
        WHERE r.org_id = s.org_id AND r.at > ${first!.at})
      OR EXISTS (SELECT 1 FROM avalon_people p
        WHERE p.org_id = s.org_id AND ${sql.literal(JOINED("p"))} > ${first!.at}))`;
  const since = Math.max(after, come === undefined ? (starts[0]?.[0] ?? 0) : 0);
  const kinds = yield* sql<{ kind: number }>`SELECT DISTINCT kind FROM avalon_engine_changes
    WHERE org_id = ${org} AND seq > ${since} AND rid IS NOT NULL`;
  const named = new Map([...catalog.values()].map((table) => [table.kind, table]));
  const written: Array<WrittenThen> = [];
  for (const { kind } of kinds) {
    const table = named.get(kind)!;
    const rows = yield* sql<{ key: string; version: number }>`
      SELECT DISTINCT j.key, (SELECT s.value ->> 1 FROM json_each(${asJson([[0, version], ...starts])}) s
          WHERE s.value ->> 0 < c.seq ORDER BY s.value ->> 0 DESC LIMIT 1) AS version
        FROM avalon_engine_changes c JOIN json_each(c.became) j
        WHERE c.org_id = ${org} AND c.seq > ${since} AND +c.kind = ${kind}
          AND c.via NOT IN (${BY_PUBLISH}, ${CARRIED}) AND j.value IS NOT NULL`;
    for (const { key, version: then } of rows) {
      const name = key === STAGE ? key : table.ever.get(Number(key))?.name;
      if (name === undefined) continue;
      const isLive = key === STAGE || table.live.get(name)?.field === Number(key);
      const until = later.find((one) => one.version > then)?.at;
      written.push({
        kind: table.name,
        name,
        version: then,
        ...(until === undefined ? {} : { until }),
        isLive,
      });
    }
  }
  return { seq, written };
});
