import {
  AvalonBellTarget,
  type AvalonBellItem,
  type AvalonBellPage,
} from "@t3tools/contracts/avalonBell";
import type { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { iso } from "../dayText.ts";
import { accessSql } from "../people/AvalonAccess.ts";
import { listed } from "../spaceEngine/build/words.ts";
import { spaceStore } from "../spaceEngine/service/SpaceRecords.ts";
import { whoFor } from "../spaceEngine/service/chatRefs.ts";
import { addDate } from "../spaceEngine/reader.ts";
import type { FigureAsk } from "../spaceEngine/types.ts";
import {
  dueClock,
  EVERYTHING,
  inOnePicture,
  readRecordWords,
  readSpaceWaits,
  type SpaceWaitItem,
} from "../spaceEngine/waits/query.ts";
import { clocksOf, formatDue, formatDueDay } from "../spaceEngine/waits/tell.ts";
import { timeIn } from "../work/money.ts";
import { ownerZone } from "../work/recordRows.ts";

/** One thing to tell one person. */
export interface News {
  /** What it is, the same each time it is tried: a repeat writes nothing. */
  readonly id: string;
  /** The record and kind of news, whose earlier row this one replaces. Its own when absent. */
  readonly about?: string;
  /** What it is called where no one record is named. */
  readonly title: string;
  /** What happened. A record's row says before it what the record is for. */
  readonly line: string;
  /** The records it names: with one, its name and link; it shows while its reader can open one. */
  readonly records?: ReadonlyArray<string>;
  /** Says that this wait of its record is due. Its words are worked out when read. */
  readonly wait?: string;
  readonly figure?: FigureAsk;
  readonly to?: AvalonBellTarget;
  /** `urgent` rings in quiet hours and time away; `silent` never rings. */
  readonly loud?: "urgent" | "silent";
}

/** News that a comment on this record names its reader: it stays until they open the record. */
export const namedOn = (recordId: string) => `${recordId}:comment`;

const encodeIds = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Schema.String)));
const decodeIds = Schema.decodeSync(Schema.fromJsonString(Schema.Array(Schema.String)));
const Ask = Schema.fromJsonString(
  Schema.Struct({
    name: Schema.String,
    from: Schema.optionalKey(Schema.String),
    before: Schema.optionalKey(Schema.String),
    by: Schema.optionalKey(Schema.String),
  }),
);
const encodeAsk = Schema.encodeSync(Ask);
const decodeAsk = Schema.decodeSync(Ask);
const encodeTarget = Schema.encodeSync(Schema.fromJsonString(AvalonBellTarget));
const decodeTarget = Schema.decodeUnknownOption(Schema.fromJsonString(AvalonBellTarget));

const momentIn = Effect.fn("AvalonBell.moment")(function* (orgId: AvalonOrgId) {
  return timeIn(yield* Clock.currentTimeMillis, yield* ownerZone(orgId)).slice(0, 16);
});

/**
 * Tells one person something: the one way anything the app says to one person reaches them, but for
 * what a chat itself holds. The bell shows it, and the bell's own loop rings their devices.
 */
export const tell = Effect.fn("AvalonBell.tell")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly personId: string;
  readonly news: ReadonlyArray<News>;
}) {
  const { orgId, personId, news } = input;
  if (news.length === 0) return;
  const sql = yield* SqlClient.SqlClient;
  const at = yield* Clock.currentTimeMillis;
  const ids = [
    ...new Set(news.flatMap((one) => (one.figure === undefined ? (one.records ?? []) : []))),
  ];
  const now =
    ids.length === 0
      ? undefined
      : yield* readRecordWords({ orgId, who: EVERYTHING, moment: yield* momentIn(orgId), ids });
  for (const one of news) {
    const about = one.about ?? one.id;
    const unfinished =
      one.figure === undefined && (one.records ?? []).some((id) => now?.get(id)?.done === false);
    const [added] = yield* sql<{ seq: number }>`INSERT INTO avalon_bell
        (org_id, person_id, news_id, about, at, title, line, records_json, wait, unfinished,
         ask_json, to_json, urgent, ring)
      VALUES (${orgId}, ${personId}, ${one.id}, ${about}, ${at}, ${one.title}, ${one.line},
        ${one.records === undefined ? null : encodeIds(one.records)}, ${one.wait ?? null},
        ${unfinished ? 1 : 0}, ${one.figure === undefined ? null : encodeAsk(one.figure)},
        ${one.to === undefined ? null : encodeTarget(one.to)},
        ${one.loud === "urgent" ? 1 : 0}, ${one.loud === "silent" ? 0 : null})
      ON CONFLICT (org_id, person_id, news_id) DO NOTHING RETURNING seq`;
    if (added !== undefined)
      yield* sql`UPDATE avalon_bell SET replaced = 1 WHERE org_id = ${orgId}
        AND person_id = ${personId} AND about = ${about} AND replaced = 0 AND seq < ${added.seq}
        ${
          one.id.startsWith(COMMENT_NEWS_PREFIX)
            ? sql`AND (news_id NOT LIKE ${`${COMMENT_NEWS_PREFIX}%`} OR read_at IS NOT NULL)`
            : sql``
        }`;
  }
});

/** Takes what was told about one thing out of one person's bell, or everyone's: it is over. */
export const untell = Effect.fn("AvalonBell.untell")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly about: string;
  readonly personId?: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`UPDATE avalon_bell SET replaced = 1 WHERE org_id = ${input.orgId}
    AND about = ${input.about} AND replaced = 0
    ${input.personId === undefined ? sql`` : sql`AND person_id = ${input.personId}`}`;
});

/** Tells the company's owner, or everyone at the owner level. */
export const tellOwners = Effect.fn("AvalonBell.tellOwners")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly news: News;
  readonly coOwners?: true;
  /** Who among them isn't told: it is their own doing, or already told to them. */
  readonly except?: ReadonlyArray<string>;
}) {
  const { orgId, news } = input;
  const sql = yield* SqlClient.SqlClient;
  const people = yield* sql<{ personId: string }>`SELECT p.person_id AS "personId"
    FROM avalon_people p WHERE p.org_id = ${orgId} AND p.removed_at IS NULL
      AND ${sql.literal(accessSql("p"))} IN ('owner', ${input.coOwners ? "co_owner" : "owner"})
    ORDER BY p.person_id`;
  for (const { personId } of people)
    if (!input.except?.includes(personId)) yield* tell({ orgId, personId, news: [news] });
});

type Row = {
  readonly seq: number;
  readonly newsId: string;
  readonly about: string;
  readonly at: number;
  readonly title: string;
  readonly line: string;
  readonly recordsJson: string | null;
  readonly wait: string | null;
  readonly unfinished: number;
  readonly askJson: string | null;
  readonly toJson: string | null;
  readonly urgent: number;
  readonly unread: number;
};
const COLUMNS = `seq, news_id AS "newsId", about, at, title, line, records_json AS "recordsJson",
  wait, unfinished, ask_json AS "askJson", to_json AS "toJson", urgent, read_at IS NULL AS unread`;

const COMMENT_NEWS_PREFIX = "comment:";
const PARTIAL_BATCH_TITLE = "Space updates";
const commentNoteId = (row: Row) =>
  row.newsId.startsWith(COMMENT_NEWS_PREFIX)
    ? row.newsId.slice(COMMENT_NEWS_PREFIX.length)
    : undefined;

const namedIn = (row: Row) => (row.recordsJson === null ? [] : decodeIds(row.recordsJson));

const dueWords = (item: SpaceWaitItem, today: string, locale: string) => {
  const due = formatDue({ ...item, by: item.by ?? today }, today, locale);
  return `${item.state === "late" ? "Was due" : "Due"} ${due}`;
};

/** The day itself, for the app to say how late that is; `dueWords` are for an agent and a push. */
const dueAsSent = (item: SpaceWaitItem, company: string): Due | undefined =>
  item.by === null
    ? undefined
    : {
        by: item.by,
        ...(item.by.length === 10 ? {} : { zone: company }),
        late: item.state === "late",
        dueToday: item.state === "today",
        ...(item.numbered === true && item.of !== undefined ? { for: item.of } : {}),
      };
type Due = NonNullable<AvalonBellItem["due"]>;

/** Each fact once: "Was due 24 Dec" goes where "Return was due 24 Dec" is said too. */
const factsOnce = (lines: ReadonlyArray<string>) => {
  const facts = [...new Set(lines.flatMap((line) => line.split(" · ")))];
  return facts.filter(
    (fact) => !facts.some((other) => other.toLowerCase().endsWith(` ${fact.toLowerCase()}`)),
  );
};

const WHEN_DUE = /(^| )(was |is )?due( \S+){1,3}( at .+)?$/i;

/** What sort of news a row is, where its target alone doesn't say. */
const kindOf = (row: Row, names: boolean) =>
  names
    ? "mention"
    : row.wait !== null || row.about.startsWith("avalon-chase:")
      ? "reminder"
      : row.about.endsWith(":done")
        ? "done"
        : undefined;

/** What decides which of these rows still say something to this person, and in what words. */
const standing = Effect.fn("AvalonBell.standing")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  rows: ReadonlyArray<Row>,
) {
  const store = yield* spaceStore();
  const who = yield* whoFor(orgId, personId);
  const clocks = yield* clocksOf(orgId, personId, yield* Clock.currentTimeMillis);
  // One moment for all of it: a time of day is late for everyone at once.
  const clock = dueClock(clocks);
  const { locale } = clocks;
  const { moment, today } = clock;
  const named = rows.map(namedIn);
  const words = yield* readRecordWords({ orgId, who, moment, ids: [...new Set(named.flat())] });
  // Something finished by a record they can't open still looks open to them.
  const truly = yield* readRecordWords({
    orgId,
    who: EVERYTHING,
    moment,
    ids: [...new Set(rows.flatMap((row, at) => (row.unfinished === 1 ? named[at]! : [])))],
  });
  const waiting = rows.flatMap((row, at) => (row.wait === null ? [] : named[at]!));
  const waits = new Map<string, SpaceWaitItem>();
  if (waiting.length > 0) {
    const ask = { orgId, on: personId, ids: [...new Set(waiting)] };
    const stand = new Set(
      (yield* readSpaceWaits({ ...ask, who: EVERYTHING, moment })).map(
        (item) => `${item.id}\0${item.wait}`,
      ),
    );
    const tomorrow = addDate(today, 1, "days") ?? today;
    for (const item of yield* readSpaceWaits({
      ...ask,
      who,
      ...clock,
      dueBy: tomorrow,
      withAsked: true,
      withAbout: true,
    }))
      if (stand.has(`${item.id}\0${item.wait}`)) waits.set(`${item.id}\0${item.wait}`, item);
  }
  // News that someone else's record is late keeps its words from that day; its day is read now.
  const told = new Map<string, Array<SpaceWaitItem>>();
  const toldOf = rows.flatMap((row, at) =>
    row.wait === null && row.askJson === null && named[at]!.length === 1 && WHEN_DUE.test(row.line)
      ? named[at]!
      : [],
  );
  if (toldOf.length > 0)
    for (const item of yield* readSpaceWaits({
      orgId,
      who,
      ids: [...new Set(toldOf)],
      withAbout: true,
      ...clock,
    }))
      told.set(item.id, [...(told.get(item.id) ?? []), item]);
  const figures = new Set<string>();
  for (const ask of new Set(rows.flatMap((row) => row.askJson ?? [])))
    if ((yield* store.figure(orgId, who, decodeAsk(ask))) !== undefined) figures.add(ask);
  const removedNotes = new Set<string>();
  const noteIds = [...new Set(rows.flatMap((row) => commentNoteId(row) ?? []))];
  if (noteIds.length > 0) {
    const sql = yield* SqlClient.SqlClient;
    const removed = yield* sql<{ noteId: string }>`SELECT note_id AS "noteId"
      FROM avalon_engine_record_notes
      WHERE org_id = ${orgId} AND removed_at IS NOT NULL AND note_id IN ${sql.in(noteIds)}`;
    for (const row of removed) removedNotes.add(row.noteId);
  }
  const { company } = clocks;
  return { words, truly, waits, told, figures, removedNotes, today, locale, company };
}, inOnePicture);

/** Of these rows, those that still say something to this person, in words they may read now. */
const shown = (
  rows: ReadonlyArray<Row>,
  {
    words,
    truly,
    waits,
    told,
    figures,
    removedNotes,
    today,
    locale,
    company,
  }: Effect.Success<ReturnType<typeof standing>>,
) => {
  type Shown = Omit<AvalonBellItem, "line" | "said" | "due"> & {
    readonly due: Due | undefined;
    readonly urgent: boolean;
    readonly of: string;
    /** What happened, then when it is due. */
    readonly said: ReadonlyArray<string>;
  };
  // One row a record: its two newest are said together, and what was read before gives way. That
  // someone named them is always one of the two.
  const out = new Map<string, Shown>();
  // Records a question is open about: a reminder from before it no longer matters beside it.
  const asked = new Set<string>();
  for (const row of rows) {
    const noteId = commentNoteId(row);
    if (noteId !== undefined && removedNotes.has(noteId)) continue;
    const ids = namedIn(row);
    const open = ids.filter((id) => words.has(id));
    if (ids.length > 0 && open.length === 0) continue;
    const partial = ids.length > 1 && open.length < ids.length;
    // A question to someone outlives the work it was asked about.
    const names = row.about === namedOn(ids[0] ?? "");
    if (!names && row.unfinished === 1 && !open.some((id) => truly.get(id)?.done === false))
      continue;
    // Older figure lines saved names without IDs. Their audience can no longer be checked.
    if (row.askJson !== null && (row.recordsJson === null || !figures.has(row.askJson))) continue;
    const [id] = ids;
    const record =
      row.askJson === null && ids.length === 1 && id !== undefined ? words.get(id) : undefined;
    let line = row.line;
    let isQuestion = false;
    let due: Due | undefined;
    if (row.askJson !== null && open.length > 0)
      line += " · " + listed(open.map((key) => words.get(key)!.title));
    if (row.wait !== null) {
      const item = waits.get(`${id}\0${row.wait}`);
      if (item === undefined) continue;
      line = item.asked === undefined ? dueWords(item, today, locale) : (item.say ?? "");
      isQuestion = item.asked !== undefined;
      if (!isQuestion) due = dueAsSent(item, company);
    } else if (record !== undefined) {
      const item = told.get(`${id}`)?.find(({ by, elsewhere }) => {
        const day = by === null ? null : formatDueDay(by, today, locale, elsewhere?.zone);
        return day !== null && line.toLowerCase().endsWith(`due ${day.toLowerCase()}`);
      });
      if (item !== undefined) due = dueAsSent(item, company);
    }
    const target =
      record !== undefined && id !== undefined
        ? ({ _tag: "record", key: id, kind: "record", space: record.space } as const)
        : Option.getOrUndefined(decodeTarget(row.toJson ?? undefined));
    const unread = row.unread === 1;
    const key = record === undefined ? `${row.seq}` : `${id}`;
    const newer = out.get(key);
    if (names && newer?.kind === "mention") continue;
    const keeps = names && unread;
    if (asked.has(key) && !keeps) continue;
    if (isQuestion) asked.add(key);
    const said = newer?.said ?? [];
    const kind = keeps ? kindOf(row, names) : (newer?.kind ?? kindOf(row, names));
    if (newer !== undefined && !keeps && (newer.unread !== unread || said.length === 2)) continue;
    // Two words read alone; "INV-12" needs its Space beside it.
    const alone = record?.of === undefined && /\p{L}\s+\p{L}/u.test(record?.title ?? "");
    out.set(key, {
      seq: newer?.seq ?? row.seq,
      at: newer?.at ?? iso(row.at),
      unread,
      title: record?.title ?? (partial ? PARTIAL_BATCH_TITLE : row.title),
      of: record === undefined || alone ? "" : (record.of ?? record.spaceName),
      ...(record === undefined || !alone ? {} : { space: record.spaceName }),
      said: said.includes(line)
        ? said
        : row.wait === null
          ? [line, ...said.slice(-1)]
          : [...said, line],
      ...(kind === undefined ? {} : { kind }),
      ...(target === undefined ? {} : { to: target }),
      urgent: row.urgent === 1 || newer?.urgent === true,
      due: newer?.due ?? due,
    });
  }
  return [...out.values()].map(({ of, said, due, ...item }) => {
    const facts = factsOnce(said);
    // "Return was due 24 Dec": which of its days it is stays beside the day.
    const which = facts.flatMap((fact) => (WHEN_DUE.test(fact) ? fact.replace(WHEN_DUE, "") : []));
    const about = [of === due?.for ? "" : of, ...which].filter((part) => part !== "").join(" · ");
    const happened = facts.filter((fact) => !WHEN_DUE.test(fact)).join(" · ");
    return {
      ...item,
      line: [of, ...facts].filter((part) => part !== "").join(" · "),
      ...(item.to?._tag === "record" && happened !== "" ? { said: happened } : {}),
      ...(due === undefined ? {} : { due: { ...due, ...(about === "" ? {} : { of: about }) } }),
    };
  });
};

const PAGE = 50;

const unreadRows = Effect.fn("AvalonBell.unreadRows")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  only: "all" | number,
) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<Row>`SELECT ${sql.literal(COLUMNS)} FROM avalon_bell
    WHERE org_id = ${orgId} AND person_id = ${personId} AND replaced = 0 AND read_at IS NULL
      ${only === "all" ? sql`` : sql`AND ring = ${only}`}
    ORDER BY seq DESC`;
});

/** Their unread rows that still stand, newest first: all, or one push's. */
export const unreadBell = Effect.fn("AvalonBell.unread")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  only: "all" | number = "all",
) {
  const rows = yield* unreadRows(orgId, personId, only);
  return rows.length === 0 ? [] : shown(rows, yield* standing(orgId, personId, rows));
});

/** One page of what this person was told, newest first, with how many in all are unread. */
export const readBell = Effect.fn("AvalonBell.read")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  before: number = Number.MAX_SAFE_INTEGER,
) {
  const sql = yield* SqlClient.SqlClient;
  const items: Array<AvalonBellItem> = [];
  const waiting = yield* unreadRows(orgId, personId, "all");
  let from = before;
  let next: number | undefined;
  let unread = 0;
  // Rows that no longer stand are passed over, so a page is only short at the end.
  let first = true;
  do {
    const rows = yield* sql<Row>`SELECT ${sql.literal(COLUMNS)} FROM avalon_bell
      WHERE org_id = ${orgId} AND person_id = ${personId} AND replaced = 0 AND seq < ${from}
      ORDER BY seq DESC LIMIT ${PAGE}`;
    const here = new Set(rows.map((row) => row.seq));
    const all = first ? [...rows, ...waiting.filter((row) => !here.has(row.seq))] : rows;
    if (all.length > 0) {
      const now = yield* standing(orgId, personId, all);
      if (first) unread = shown(waiting, now).length;
      for (const { urgent: _, ...item } of shown(rows, now)) items.push(item);
    }
    from = rows.at(-1)?.seq ?? 0;
    next = rows.length < PAGE ? undefined : from;
    first = false;
  } while (next !== undefined && items.length < PAGE);
  return { items, unread, ...(next === undefined ? {} : { next }) } satisfies AvalonBellPage;
});

/**
 * Marks everything up to `upTo` read, but for what names them (`namedOn`): seen in a list, that
 * only stops ringing. What was read rings nobody.
 */
export const markBellRead = Effect.fn("AvalonBell.markRead")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  upTo: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const read = yield* sql`UPDATE avalon_bell SET
      read_at = CASE WHEN about LIKE ${namedOn("%")} THEN NULL ELSE ${now} END,
      ring = CASE WHEN about LIKE ${namedOn("%")} THEN 0 ELSE COALESCE(ring, 0) END
    WHERE org_id = ${orgId} AND person_id = ${personId} AND read_at IS NULL AND seq <= ${upTo}
      AND NOT (about LIKE ${namedOn("%")} AND COALESCE(ring, -1) = 0)
    RETURNING seq`;
  return read.length > 0;
});

/** This person opened the record and its comments: that one names them is read. */
export const markNamedRead = Effect.fn("AvalonBell.markNamedRead")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  recordId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const read = yield* sql`UPDATE avalon_bell SET read_at = ${now}, ring = 0
    WHERE org_id = ${orgId} AND person_id = ${personId} AND about = ${namedOn(recordId)}
      AND replaced = 0 AND read_at IS NULL RETURNING seq`;
  return read.length > 0;
});

/** Rows older than `before` go, read or not, a bounded batch at a time (`AvalonRetention`). */
export const pruneBell = Effect.fn("AvalonBell.prune")(function* (before: number) {
  const sql = yield* SqlClient.SqlClient;
  for (let batch = 0; batch < 20; batch++) {
    // Every company: a sweep by age, bounded by the batch size.
    const gone = yield* sql`DELETE FROM avalon_bell WHERE seq IN (
      SELECT seq FROM avalon_bell WHERE at < ${before} ORDER BY at LIMIT 5000) RETURNING 1`;
    if (gone.length < 5_000) return;
  }
});
