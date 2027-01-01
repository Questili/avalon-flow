import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import {
  codingAgentSource,
  codingAgentTextShown,
  markOutside,
  outsideSource,
  outsideStamp,
  stampEvents,
  stampReads,
  standingTitle,
} from "../../lead/OutsideContent.ts";
import { isOwnerLevelSql } from "../../people/AvalonAccess.ts";
import { sensitiveShown, turnSensitive } from "../../work/sensitiveReads.ts";
import type { C } from "../lang.ts";
import type { Rec } from "../reader.ts";
import type { Catalog } from "../store/catalog.ts";
import type { SpaceStore, Who } from "../types.ts";

const idsJson = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Schema.String)));
const readStamps = Schema.decodeSync(Schema.fromJsonString(Schema.Array(Schema.String)));
const readValues = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
);

/** Where a change keeps the stamp of the words it wrote: all of it, or only the field numbered. */
export const changeKey = (id: string, seq: number, field?: string) =>
  `space-change:${id}:${seq}${field === undefined ? "" : `:${field}`}`;

const wordsIn = (value: unknown) =>
  [value].flat().filter((one): one is string => typeof one === "string" && one !== "");

/** What someone has read on the card before they tap it; longer than this, they may not have. */
const READ_ON_CARD = 200;
/** A name, a code or an address: too short to tell an agent what to do. */
const A_NAME = 60;
/** Any address a prompt would hide in a title has to keep the mark that hides it. */
const hasLineOrLink = (words: string) =>
  /[\r\n]/u.test(words) || standingTitle(words, true) !== words;

/**
 * The words of one written value that could carry an instruction, by the road they came by: only
 * these keep a mark. Dates, sums, choices, links, people and files never do, since a file marks
 * whoever opens it. What a coding agent's key wrote counts whole.
 */
const carried = (
  via: string,
  stamp: string,
  type: string | undefined,
  value: unknown,
  movedIn = false,
) => {
  const road = /^[a-z]+/.exec(via)?.[0];
  if (road === "key") return wordsIn(value);
  if (type !== "text" && type !== "texts") return [];
  const words = wordsIn(value);
  // A stranger's own mail, a service's own rows, or what an earlier log couldn't tell apart, that
  // nobody has read.
  if (movedIn || road === "feed" || road === "own" || road === "sync") return words;
  if (road === "card" || road === "import") return words.filter((one) => one.length > READ_ON_CARD);
  if (road !== "turn" && stampReads(stamp).some((read) => read.k === "coding-agent")) return words;
  return words.filter((one) => one.length > A_NAME || hasLineOrLink(one));
};

/** Written only as one whole address or number, so nothing else fits in it. */
const ONE_ADDRESS = new Set(["web", "email", "phone"]);
const saysNothing = (c: C, kind: string, name: string) =>
  ONE_ADDRESS.has(c.kinds[kind]?.fields[name]?.d.as ?? "");

type Mark = {
  readonly id: string;
  /** The field's number, as the log has it. */
  readonly field: string;
  readonly value: unknown;
  /** The words of it that could carry an instruction. */
  readonly words: ReadonlyArray<string>;
  readonly stamp: string;
  /** Nothing has been written over it since. */
  readonly standing: boolean;
};

/**
 * What was written with a mark on it, in these records and before change `before`. `carried` is
 * asked again here, so a mark kept before that rule stops counting by itself.
 */
const marksOn = Effect.fn("SpaceOutside.marksOn")(function* (
  orgId: AvalonOrgId,
  ids: Iterable<string>,
  c?: Effect.Effect<C, SqlError.SqlError>,
  before = Number.MAX_SAFE_INTEGER,
) {
  const sql = yield* SqlClient.SqlClient;
  const found = yield* sql<{ id: string; key: string; stamp: string }>`
    SELECT one.value AS id, o.event_id AS "key", o.outside_from AS stamp
    FROM json_each(${idsJson([...new Set(ids)])}) one
    CROSS JOIN avalon_event_outside o ON o.org_id = ${orgId}
      AND o.event_id >= 'space-change:' || one.value || ':'
      AND o.event_id < 'space-change:' || one.value || ';'
    ORDER BY one.key, o.event_id`;
  const marks: Array<Mark> = [];
  if (found.length === 0) return marks;
  const stamped = Map.groupBy(found, (one) => one.id);
  // From the few records asked about to their own changes, never through all of history.
  const rows = yield* sql<{
    id: string;
    seq: number;
    kind: number;
    via: string;
    became: string;
  }>`SELECT i.id, c.seq, c.kind, c.via, c.became FROM json_each(${idsJson([...stamped.keys()])}) one
    CROSS JOIN avalon_engine_ids i ON i.org_id = ${orgId} AND i.id = one.value
    CROSS JOIN avalon_engine_changes c ON c.rid = i.rid AND +c.org_id = i.org_id
    WHERE c.seq < ${before} ORDER BY c.seq`;
  const logged = Map.groupBy(rows, (row) => row.id);
  const typed = yield* sql<{
    at: string;
    kind: string;
    name: string;
    type: string;
  }>`SELECT f.kind || ' ' || f.field AS at, k.name AS kind, f.name, f.type
    FROM avalon_engine_fields f JOIN avalon_engine_kinds k ON k.kind = f.kind
    WHERE f.kind IN (SELECT CAST(value AS INTEGER)
      FROM json_each(${idsJson([...new Set(rows.map((row) => String(row.kind)))])}))`;
  const now = c === undefined ? undefined : yield* c;
  const types = new Map(
    typed.flatMap((one) =>
      now !== undefined && saysNothing(now, one.kind, one.name) ? [] : [[one.at, one.type]],
    ),
  );
  for (const [id, some] of stamped) {
    const changes = (logged.get(id) ?? []).map((row) => ({
      seq: row.seq,
      kind: row.kind,
      via: row.via,
      became: readValues(row.became),
    }));
    for (const { key, stamp } of some) {
      const [seq, only] = key.slice(changeKey(id, 0).length - 1).split(":");
      const at = changes.findIndex((change) => change.seq === Number(seq));
      const change = changes[at];
      if (change === undefined) continue;
      // A moved-in change keeps the road the old log gave it, which names no turn, and is marked whole.
      const movedIn = only === undefined && !change.via.includes(":");
      for (const [field, value] of Object.entries(change.became)) {
        if (field === "stage" || (only !== undefined && only !== field)) continue;
        const words = carried(
          change.via,
          stamp,
          types.get(`${change.kind} ${field}`),
          value,
          movedIn,
        );
        if (words.length > 0)
          marks.push({
            id,
            field,
            value,
            words,
            stamp,
            standing: !changes.slice(at + 1).some((later) => field in later.became),
          });
      }
    }
  }
  return marks;
});

/** The stamp for what a person's coding agent wrote through this key, named as the key is. */
export const keyStamp = Effect.fn("SpaceOutside.keyStamp")(function* (
  orgId: AvalonOrgId,
  sessionId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [key] = yield* sql<{ label: string }>`SELECT label FROM avalon_tasks_keys
    WHERE org_id = ${orgId} AND session_id = ${sessionId}`;
  return codingAgentSource(key?.label.trim() || "Coding agent");
});

/** The stamp a write takes from the road it came by, as its `via` names it. */
const roadStamp = Effect.fn("SpaceOutside.roadStamp")(function* (orgId: AvalonOrgId, via: string) {
  const [, road, name] = /^(turn|card|key):([^:]+)/.exec(via) ?? [];
  if (name === undefined) return undefined;
  return road === "key"
    ? yield* keyStamp(orgId, name)
    : yield* outsideStamp({ orgId, wakeupId: name });
});

const WORDS = new Set(["text", "texts", "file", "files"]);

/**
 * Someone tapped to bring an import in, so its names, codes and sums are the company's own, as if
 * typed. Only writing too long for them to have read on the card can still speak for an outsider.
 * Whoever reads it later reads a record: the file it came in was never sent to them.
 */
const IMPORT_STAMP = outsideSource("import", [{ k: "space" }]);

/**
 * The one place words from outside get their mark, in the transaction that saves them. A write is
 * marked by the road it came by, where it could carry an instruction. Whatever the road, words
 * already marked in a record it read keep their mark where they were copied, and so does what an
 * undo brings back.
 */
export const sealWords = Effect.fn("SpaceOutside.seal")(function* (act: {
  readonly orgId: AvalonOrgId;
  readonly via: string;
  /** Where its words came from, when `via` can't say. */
  readonly outside?: string | undefined;
  readonly c: C;
  readonly catalog: Catalog;
  /** Every record the write read, as it was before. */
  readonly read: ReadonlyMap<string, { readonly rec: Rec }>;
  readonly wrote: ReadonlyArray<{
    readonly rec: Rec;
    readonly seq: number;
    readonly became: string;
  }>;
}) {
  const { orgId, read, wrote } = act;
  const [first] = wrote;
  if (first === undefined) return;
  const road =
    act.outside ??
    (act.via.startsWith("import:") ? IMPORT_STAMP : yield* roadStamp(orgId, act.via));
  const typeOf = (rec: Rec, field: string) => {
    const name = act.catalog.get(rec.kind)!.ever.get(Number(field))?.name ?? "";
    return saysNothing(act.c, rec.kind, name)
      ? undefined
      : act.c.kinds[rec.kind]!.fields[name]?.ty.t;
  };
  if (road !== undefined)
    yield* stampEvents(
      orgId,
      act.via.startsWith("key:")
        ? wrote.map(({ rec, seq }) => changeKey(rec.id, seq))
        : wrote.flatMap(({ rec, seq, became }) =>
            Object.entries(readValues(became)).flatMap(([field, value]) =>
              carried(act.via, road, typeOf(rec, field), value).length > 0
                ? [changeKey(rec.id, seq, field)]
                : [],
            ),
          ),
      road,
    );

  if (wrote.length > 1) yield* Effect.yieldNow;
  const back = act.via.startsWith("undo");
  const said = wrote.flatMap(({ rec, seq, became }) =>
    Object.entries(readValues(became)).flatMap(([field, value]) => {
      const type = typeOf(rec, field);
      const words = type !== undefined && WORDS.has(type) ? wordsIn(value) : [];
      return words.length > 0 || back ? [{ id: rec.id, seq, field, value, words }] : [];
    }),
  );
  const sought = new Set(said.flatMap((one) => one.words));
  const from = [...read.values()].filter(({ rec }) =>
    Object.values(rec.f).some((value) => wordsIn(value).some((one) => sought.has(one))),
  );
  const marks = yield* marksOn(
    orgId,
    [...from.map(({ rec }) => rec.id), ...said.flatMap(({ id }) => (read.has(id) ? [id] : []))],
    Effect.succeed(act.c),
    first.seq,
  );
  if (marks.length === 0) return;
  // Every row of an import can repeat a word of every row of the last one, so each is looked up.
  const placed = marks.map((mark, at) => ({ ...mark, at }));
  const inPlace = Map.groupBy(placed, (mark) => `${mark.id} ${mark.field}`);
  const inWords = new Map<string, Map<string, number>>();
  for (const { at, stamp, standing, words } of placed)
    if (standing)
      for (const word of words) {
        const stamps = inWords.get(word) ?? new Map<string, number>();
        inWords.set(word, stamps);
        if (!stamps.has(stamp)) stamps.set(stamp, at);
      }
  const sealed = new Map<string, Array<string>>();
  for (const { id, seq, field, value, words } of said) {
    const kept = new Map<string, number>();
    const keep = (stamp: string, at: number) =>
      kept.set(stamp, Math.min(at, kept.get(stamp) ?? at));
    for (const mark of inPlace.get(`${id} ${field}`) ?? [])
      if (same(mark.value, value)) keep(mark.stamp, mark.at);
    for (const word of words) for (const [stamp, at] of inWords.get(word) ?? []) keep(stamp, at);
    if (kept.size === 0) continue;
    // The oldest mark leads, as they were found.
    const stamps = [...kept].toSorted(([, a], [, b]) => a - b).map(([stamp]) => stamp);
    const key = idsJson(stamps);
    const events = sealed.get(key) ?? [];
    sealed.set(key, events);
    events.push(changeKey(id, seq, field));
  }
  for (const [key, events] of sealed) {
    const stamps = readStamps(key);
    yield* stampEvents(orgId, events, outsideSource(stamps[0]!, stamps.flatMap(stampReads)));
  }
});
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * The stamps behind what these records say now, as this person reads them: a value written over
 * since no longer counts. With `past`, also behind what they said before.
 */
export const outsideIn = Effect.fn("SpaceOutside.in")(function* (
  store: SpaceStore,
  orgId: AvalonOrgId,
  who: Who,
  ids: ReadonlyArray<string>,
  past = false,
) {
  const sql = yield* SqlClient.SqlClient;
  const company = store.company(orgId).pipe(Effect.map(({ c }) => c));
  const marks = (yield* marksOn(orgId, ids, company)).filter((mark) => past || mark.standing);
  const stamps = new Set<string>();
  for (const [id, some] of Map.groupBy(marks, (mark) => mark.id)) {
    const row = yield* store.record(orgId, who, id);
    if (row === undefined) continue;
    const named = yield* sql<{ field: number; name: string }>`SELECT f.field, f.name
      FROM avalon_engine_fields f JOIN avalon_engine_ids i ON i.org_id = f.org_id AND i.kind = f.kind
      WHERE i.org_id = ${orgId} AND i.id = ${id}`;
    const names = new Map(named.map((one) => [String(one.field), one.name]));
    for (const { field, stamp } of some)
      if (who.owner || (names.get(field) ?? "") in row.cells) stamps.add(stamp);
  }
  return [...stamps];
});

/** Which of these records say something now that came from outside the company. */
export const fromOutside = Effect.fn("SpaceOutside.from")(function* (
  orgId: AvalonOrgId,
  ids: ReadonlyArray<string>,
) {
  return new Set((yield* marksOn(orgId, ids)).filter((mark) => mark.standing).map(({ id }) => id));
});

/** Whether one of these records is open to owners only, with someone else on the team. */
const forOwnersOnly = Effect.fn("SpaceOutside.forOwnersOnly")(function* (
  store: SpaceStore,
  orgId: AvalonOrgId,
  ids: ReadonlyArray<string>,
) {
  const sql = yield* SqlClient.SqlClient;
  const team = yield* sql<{ id: string }>`SELECT p.person_id AS id FROM avalon_people p
    WHERE p.org_id = ${orgId} AND p.removed_at IS NULL
      AND NOT ${sql.literal(isOwnerLevelSql("p"))} ORDER BY p.person_id`;
  let left = [...new Set(ids)];
  for (const { id } of team) {
    if (left.length === 0) return false;
    const open = yield* store.titles(orgId, yield* store.who(orgId, { id, owner: false }), left);
    left = left.filter((one) => !open.has(one));
  }
  return team.length > 0 && left.length > 0;
});

/**
 * Marks the turn for what these records show it, before they reach it: words from outside, and
 * what only owners may open, so what it writes next is kept from everyone else.
 */
export const markShown = Effect.fn("SpaceOutside.markShown")(function* (
  turn: { readonly orgId: AvalonOrgId; readonly wakeupId: string },
  store: SpaceStore,
  who: Who,
  ids: ReadonlyArray<string>,
  past = false,
) {
  if (
    !(yield* turnSensitive(turn.orgId, turn.wakeupId)) &&
    (yield* forOwnersOnly(store, turn.orgId, ids))
  )
    yield* sensitiveShown(turn);
  for (const stamp of yield* outsideIn(store, turn.orgId, who, ids, past))
    yield* stampReads(stamp).some((read) => read.k === "coding-agent")
      ? codingAgentTextShown(turn, stamp)
      : markOutside(turn, stamp, undefined, "wakeup");
});
