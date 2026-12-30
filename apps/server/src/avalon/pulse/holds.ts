import { capText } from "../text.ts";
import {
  AvalonAgentId,
  AvalonChatError,
  AvalonPersonId,
  type AvalonOrgId,
} from "@t3tools/contracts/avalonChat";
import type {
  AvalonPulseAside,
  AvalonPulseFact,
  AvalonPulseHandled,
} from "@t3tools/contracts/avalonPulse";
import type { AvalonWorkPrincipal } from "@t3tools/contracts/avalonWork";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { outsideRead } from "../lead/OutsideContent.ts";
import { shortHash } from "../shortHash.ts";
import { ownerLevelPeople, ownerLevelSql } from "../people/AvalonAccess.ts";
import { currentNames, currentRecordId } from "../spaceEngine/service/chatRefs.ts";
import { PRIVATE } from "../spaceEngine/service/shapes.ts";
import { spaceStore } from "../spaceEngine/service/SpaceRecords.ts";
import { EVERYTHING } from "../spaceEngine/waits/query.ts";
import { dayIn } from "../work/money.ts";
import type { ToolNamer } from "../work/toolNames.ts";
import { iso } from "./senses/shared.ts";
import { keyEventSql, typedSql } from "../chat/keySent.ts";

/**
 * A record set aside (`avalon_holds`): one live hold per record for the company, and one per person
 * for their own view. `asideOf` is the one answer to "is this set aside now" every reader uses.
 */

export interface Hold {
  readonly holdId: string;
  readonly recordId: string;
  readonly recordKey: string;
  readonly title: string;
  /** Null: the company's. */
  readonly forPersonId: string | null;
  readonly until: number | null;
  readonly byKind: "person" | "agent";
  readonly byId: string;
  readonly onWordOf: string | null;
  readonly note: string | null;
  readonly setAt: number;
  /** When it ended, by its day or a lift; null while live. */
  readonly endedAt: number | null;
  readonly liftedByKind: "person" | "agent" | null;
  readonly liftedById: string | null;
}

/** Who a read is for, as `AvalonPulse.Viewer` has it. */
type Reader =
  | { readonly _tag: "owner" }
  | { readonly _tag: "people"; readonly people: ReadonlyArray<string> };

const holdRows = Effect.fn("AvalonHolds.rows")(function* (
  orgId: AvalonOrgId,
  where: Statement.Fragment,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<
    Omit<Hold, "endedAt" | "title"> & { liftedAt: number | null }
  >`SELECT h.hold_id AS "holdId", h.record_id AS "recordId", h.record_id AS "recordKey",
      h.for_person_id AS "forPersonId", h.until_at AS until, h.set_by_kind AS "byKind",
      h.set_by_id AS "byId", h.on_word_of AS "onWordOf", h.note, h.set_at AS "setAt",
      h.lifted_at AS "liftedAt", h.lifted_by_kind AS "liftedByKind", h.lifted_by_id AS "liftedById"
    FROM avalon_holds h
      JOIN avalon_engine_ids i ON i.org_id = h.org_id AND i.id = h.record_id
    WHERE h.org_id = ${orgId} AND h.decline_json IS NULL AND ${where}
    ORDER BY h.set_at, h.hold_id`;
  const titles = yield* spaceTitles(
    orgId,
    rows.map((row) => row.recordId),
  );
  return rows.flatMap((row) => {
    const title = titles.get(row.recordId);
    return title === undefined ? [] : [{ ...row, title }];
  });
});

/** Titles in the company's own truth: `AvalonPulse` says them again as the reader may know them. */
const spaceTitles = Effect.fn("AvalonHolds.spaceTitles")(function* (
  orgId: AvalonOrgId,
  ids: ReadonlyArray<string>,
) {
  if (ids.length === 0) return new Map<string, string>();
  return yield* (yield* spaceStore()).titles(orgId, EVERYTHING, [...new Set(ids)]);
});

/** What each of these records is called for all of `people`; one that any of them can't open is left out. */
export const titlesFor = Effect.fn("AvalonHolds.titlesFor")(function* (
  orgId: AvalonOrgId,
  people: ReadonlyArray<AvalonPersonId>,
  ids: ReadonlyArray<string>,
) {
  const store = yield* spaceStore();
  const owners = yield* ownerLevelPeople(orgId);
  let shared: ReadonlyMap<string, string> | undefined;
  for (const personId of people) {
    const who = yield* store.who(orgId, {
      id: personId,
      owner: owners.has(personId),
    });
    const theirs = yield* store.titles(orgId, who, shared === undefined ? ids : [...shared.keys()]);
    shared = new Map(
      [...theirs].map(([id, title]) => [
        id,
        shared === undefined || shared.get(id) === title ? title : PRIVATE,
      ]),
    );
  }
  return shared ?? new Map<string, string>();
});

const ended = (row: { liftedAt: number | null; until: number | null }, at: number) =>
  row.liftedAt ?? (row.until !== null && row.until <= at ? row.until : null);

/** Dated Later on a reminder without a record. Never overwrite a shared handling. */
export const factSnoozes = Effect.fn("AvalonHolds.factSnoozes")(function* (
  orgId: AvalonOrgId,
  personId: string,
  at: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ key: string; setAt: number; until: number }>`SELECT fact_key AS key,
      set_at AS "setAt", until_at AS until FROM avalon_pulse_snoozes
    WHERE org_id = ${orgId} AND person_id = ${personId} AND until_at > ${at}
    ORDER BY fact_key`;
  const snoozes = new Map<string, AvalonPulseHandled>();
  for (const row of rows)
    snoozes.set(row.key, {
      by: { _tag: "person", personId: AvalonPersonId.make(personId) },
      at: iso(row.setAt),
      until: iso(row.until),
      note: null,
    });
  return snoozes;
});

export const snoozeFact = Effect.fn("AvalonHolds.snoozeFact")(function* (
  orgId: AvalonOrgId,
  personId: string,
  factKey: string,
  at: number,
  until: number,
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql.withTransaction(
    Effect.gen(function* () {
      yield* sql`INSERT INTO avalon_pulse_snoozes (org_id, person_id, fact_key, set_at, until_at)
      VALUES (${orgId}, ${personId}, ${factKey}, ${at}, ${until})
      ON CONFLICT (org_id, person_id, fact_key) DO UPDATE SET
        set_at = excluded.set_at, until_at = excluded.until_at`;
      yield* sql`DELETE FROM avalon_pulse_told WHERE org_id = ${orgId}
      AND person_id = ${personId} AND fact_key = ${factKey}`;
    }),
  );
});

/** Every hold that applies at `at`: not lifted, and its day not come. */
export const liveHolds = Effect.fn("AvalonHolds.live")(function* (orgId: AvalonOrgId, at: number) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* holdRows(
    orgId,
    sql`h.lifted_at IS NULL AND (h.until_at IS NULL OR h.until_at > ${at})`,
  );
  return rows.map(({ liftedAt: _liftedAt, ...row }): Hold => ({ ...row, endedAt: null }));
});

/** Holds that ended (their day came, or a lift) after `since`, latest first. */
export const endedHolds = Effect.fn("AvalonHolds.ended")(function* (
  orgId: AvalonOrgId,
  since: number,
  at: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* holdRows(
    orgId,
    sql`h.for_person_id IS NULL AND ((h.lifted_at > ${since} AND h.lifted_at <= ${at})
      OR (h.lifted_at IS NULL AND h.until_at > ${since} AND h.until_at <= ${at}))`,
  );
  return rows
    .map(({ liftedAt, ...row }): Hold => ({ ...row, endedAt: ended({ liftedAt, ...row }, at) }))
    .toSorted((a, b) => (b.endedAt ?? 0) - (a.endedAt ?? 0));
});

type Covered = { readonly subject: Partial<AvalonPulseFact["subject"]> };

/** Whether `hold` covers a fact about `fact.subject`. */
export const covers = (hold: Pick<Hold, "recordId">, fact: Covered) =>
  fact.subject.recordId === hold.recordId;

/** Whether `hold` counts for this reader: the company's for everyone, a teammate's for them. */
const counts = (hold: Hold, reader: Reader) =>
  hold.forPersonId === null ||
  (reader._tag === "people" && reader.people.length === 1 && reader.people[0] === hold.forPersonId);

/**
 * The hold that sets this fact aside for `reader` now, if any: the one function every reader
 * of the pulse goes through.
 */
export const asideOf = (fact: Covered, holds: ReadonlyArray<Hold>, reader: Reader) => {
  // Undo acts on the personal hold first if a legacy company hold also covers the fact.
  let company: Hold | undefined;
  for (const hold of holds) {
    if (!counts(hold, reader) || !covers(hold, fact)) continue;
    if (hold.forPersonId !== null || reader._tag === "owner") return hold;
    company ??= hold;
  }
  return company;
};

/** The holds a reader sees, one per record: theirs and the company's. */
export const holdsFor = (holds: ReadonlyArray<Hold>, reader: Reader) =>
  holds.filter((hold) => counts(hold, reader));

/** A hold as a screen or an agent reads it; `liftable` for this reader. */
export const asideView = (hold: Hold, reader: Reader, readerId?: string): AvalonPulseAside => ({
  record: { key: hold.recordKey, title: capText(hold.title, 280) },
  until: hold.until === null ? null : iso(hold.until),
  by:
    hold.byKind === "agent"
      ? { _tag: "agent", agentId: AvalonAgentId.make(hold.byId) }
      : { _tag: "person", personId: AvalonPersonId.make(hold.byId) },
  onWordOf: hold.onWordOf === null ? null : AvalonPersonId.make(hold.onWordOf),
  mine: hold.forPersonId !== null,
  ...(readerId !== undefined && reader._tag === "owner" && hold.forPersonId === null
    ? { canResumeTeam: true as const }
    : {}),
  at: iso(hold.setAt),
  note: hold.note,
  // A screen's lift carries no scope. Never let a retried personal Undo lift a company hold.
  liftable:
    readerId === undefined
      ? reader._tag === "owner"
        ? hold.forPersonId === null
        : hold.forPersonId !== null
      : hold.forPersonId === readerId,
  byYou: readerId !== undefined && hold.byKind === "person" && hold.byId === readerId,
  yourWord: readerId !== undefined && hold.onWordOf === readerId,
});

/** "bills:9 Site build". */
export const subjectText = (aside: Pick<AvalonPulseAside, "record">) =>
  `${aside.record.key} ${aside.record.title}`;

/**
 * One line on a hold for an agent: "bills:9 Site build is set aside until 2026-12-17, by
 * Finance on Rhea's word (2026-11-20)". `names` maps agent and person ids to names.
 */
export const asideLine = (aside: AvalonPulseAside, name: ToolNamer, zone: string) => {
  const word =
    aside.onWordOf === null
      ? ""
      : ` on ${name({ _tag: "person", personId: aside.onWordOf })}'s word`;
  const until =
    aside.until === null
      ? "until someone lifts it"
      : `until ${dayIn(DateTime.toEpochMillis(aside.until), zone)}`;
  return `${subjectText(aside)} is set aside ${until}, by ${name(aside.by)}${word} (${dayIn(DateTime.toEpochMillis(aside.at), zone)})${aside.note === null ? "" : `: ${aside.note}`}`;
};

/** The record a hold is on, by any name it has or had. */
export const holdRecord = Effect.fn("AvalonHolds.record")(function* (
  orgId: AvalonOrgId,
  key: string,
) {
  const recordId = (yield* currentRecordId(orgId, key)) ?? key;
  const title = (yield* spaceTitles(orgId, [recordId])).get(recordId);
  if (title === undefined)
    return yield* new AvalonChatError({ reason: "not_found", message: `No record ${key} here.` });
  return { recordId, key: recordId, title };
});

export type WordTurn = {
  readonly orgId: AvalonOrgId;
  readonly agentId: string;
  readonly wakeupId: string;
};

/**
 * The one person whose own message or card tap in that chat woke this turn, beside nothing passed
 * on (an origin, a hand-off, outside words), no other person's event and, unless the caller puts
 * it on their card (`forCard`), no outside text read; else null. Avalon's own events beside it keep the word. Looser than `AvalonAccess.ownerLevelAsked`.
 */
export const wordMessages = Effect.fn("AvalonHolds.wordMessages")(function* (
  input: WordTurn,
  forCard = false,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{
    person: string | null;
    messageId: string | null;
    by: string | null;
    passedOn: number;
    ownerLevel: number;
  }>`WITH woke AS (SELECT e.event_id AS id, e.tag, m.message_id AS "messageId",
        -- What a coding agent's key sent or wrote is passed on, never anyone's own word.
        (json_extract(e.json, '$.origin') IS NOT NULL
          OR ${sql.literal(keyEventSql("e"))}) AS origin,
        CASE WHEN json_extract(e.json, '$.provenance._tag') = 'human'
          THEN json_extract(e.json, '$.provenance.personId') END AS by,
        CASE WHEN e.tag IN ('chat.message', 'widget.action')
            AND json_extract(e.json, '$.origin') IS NULL
            AND m.chat_id = json_extract(e.json, '$.chatId') AND ${sql.literal(typedSql("m"))}
          THEN m.author_person_id END AS person,
        COALESCE(${sql.literal(ownerLevelSql("m.org_id", "m.author_person_id"))}, 0) AS "ownerLevel"
      FROM avalon_events e
      LEFT JOIN avalon_messages m ON m.org_id = e.org_id AND e.tag IN ('chat.message', 'widget.action')
        AND m.message_id = json_extract(e.json, '$.messageId')
        AND (m.kind = 'widget_action') = (e.tag = 'widget.action')
      WHERE e.org_id = ${input.orgId} AND e.agent_id = ${input.agentId}
        AND e.wakeup_id = ${input.wakeupId})
    SELECT person, "messageId", by, "ownerLevel", (origin OR tag = 'github'
        OR (tag IN ('chat.message', 'widget.action') AND person IS NULL)) AS "passedOn"
    FROM woke ORDER BY id`;
  const said = rows.find((row) => row.person !== null);
  if (said === undefined || said.person === null) return null;
  const person = said.person;
  const beside = rows.every((row) =>
    row.person === null
      ? row.passedOn === 0 && (row.by === null || row.by === person)
      : row.person === person,
  );
  if (!beside || (!forCard && (yield* outsideRead(input)))) return null;
  return {
    personId: AvalonPersonId.make(person),
    ownerLevel: said.ownerLevel === 1,
    messageIds: rows.flatMap((row) =>
      row.person === person && row.messageId !== null ? [row.messageId] : [],
    ),
  };
});

export const wordOf = Effect.fn("AvalonHolds.wordOf")(function* (input: WordTurn, forCard = false) {
  const word = yield* wordMessages(input, forCard);
  return word === null ? null : { personId: word.personId, ownerLevel: word.ownerLevel };
});

export const holdId = (parts: ReadonlyArray<string | number | null>) =>
  `hold-${shortHash(parts.map((part) => String(part ?? "")).join("\0"), 24)}`;

/**
 * Sets `recordKey` aside for the company (`forPersonId` null) or one teammate, replacing the live
 * hold there; the same hold again changes nothing. Facts it covers lose their told rows (for that
 * teammate only, for theirs), so each is told once when it ends. `covered` are sensed facts' keys.
 */
export const setHold = Effect.fn("AvalonHolds.set")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly at: number;
  readonly recordKey: string;
  readonly forPersonId: string | null;
  readonly until: number | null;
  readonly by: AvalonWorkPrincipal;
  readonly onWordOf: string | null;
  readonly note: string | null;
  readonly covered: (hold: Pick<Hold, "recordId">) => ReadonlyArray<string>;
}) {
  const sql = yield* SqlClient.SqlClient;
  const { orgId, at } = input;
  if (input.until !== null && input.until <= at)
    return yield* new AvalonChatError({
      reason: "invalid_state",
      message: "The day it is set aside until must be after today.",
    });
  const record = yield* holdRecord(orgId, input.recordKey);
  const byKind = input.by._tag;
  const byId = input.by._tag === "agent" ? input.by.agentId : input.by.personId;
  return yield* sql.withTransaction(
    Effect.gen(function* () {
      const [live] = yield* sql<{
        holdId: string;
        until: number | null;
        byKind: string;
        byId: string;
        onWordOf: string | null;
        note: string | null;
      }>`SELECT hold_id AS "holdId", until_at AS until, set_by_kind AS "byKind",
          set_by_id AS "byId", on_word_of AS "onWordOf", note FROM avalon_holds
        WHERE org_id = ${orgId} AND record_id = ${record.recordId} AND lifted_at IS NULL
          AND decline_json IS NULL AND COALESCE(for_person_id, '') = ${input.forPersonId ?? ""}
        ORDER BY hold_id`;
      const same =
        live !== undefined &&
        (live.until === null || live.until > at) &&
        live.until === input.until &&
        live.byKind === byKind &&
        live.byId === byId &&
        live.onWordOf === input.onWordOf &&
        live.note === input.note;
      if (!same) {
        if (live !== undefined)
          yield* sql`UPDATE avalon_holds SET lifted_at = CASE
                WHEN until_at IS NOT NULL AND until_at <= ${at} THEN until_at ELSE ${at} END,
              lifted_by_kind = ${byKind}, lifted_by_id = ${byId}
            WHERE org_id = ${orgId} AND hold_id = ${live.holdId}`;
        yield* sql`INSERT INTO avalon_holds (hold_id, org_id, record_id, for_person_id, until_at,
            set_by_kind, set_by_id, on_word_of, note, set_at)
          VALUES (${holdId([orgId, record.recordId, input.forPersonId, at, byId, input.until, input.note])}, ${orgId},
            ${record.recordId}, ${input.forPersonId}, ${input.until}, ${byKind}, ${byId},
            ${input.onWordOf}, ${input.note}, ${at})`;
        const stored = yield* sql<{ key: string }>`SELECT fact_key AS key FROM avalon_pulse_facts
          WHERE org_id = ${orgId} AND subject_record_id = ${record.recordId}
          ORDER BY fact_key`;
        const keys = [...new Set([...stored.map((row) => row.key), ...input.covered(record)])];
        for (let start = 0; start < keys.length; start += 500)
          yield* sql`DELETE FROM avalon_pulse_told WHERE org_id = ${orgId}
            AND fact_key IN ${sql.in(keys.slice(start, start + 500))}
            AND (${input.forPersonId === null ? 1 : 0} = 1 OR person_id = ${input.forPersonId ?? ""})`;
      }
      const [hold] = (yield* liveHolds(orgId, at)).filter(
        (one) => one.recordId === record.recordId && one.forPersonId === input.forPersonId,
      );
      return hold!;
    }),
  );
});

/**
 * Lifts the live hold on `recordKey` for the company or one teammate; its facts are news again.
 * Nothing live there: null, as after a retry.
 */
export const liftHold = Effect.fn("AvalonHolds.lift")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly at: number;
  readonly recordId: string;
  readonly forPersonId: string | null;
  readonly by: AvalonWorkPrincipal;
}) {
  const sql = yield* SqlClient.SqlClient;
  const [hold] = (yield* liveHolds(input.orgId, input.at)).filter(
    (one) => one.recordId === input.recordId && one.forPersonId === input.forPersonId,
  );
  if (hold === undefined) return null;
  yield* sql`UPDATE avalon_holds SET lifted_at = ${input.at}, lifted_by_kind = ${input.by._tag},
      lifted_by_id = ${input.by._tag === "agent" ? input.by.agentId : input.by.personId}
    WHERE org_id = ${input.orgId} AND hold_id = ${hold.holdId} AND lifted_at IS NULL`;
  return hold;
});

/** A refusal to ask about a held record: the subject, the day and whose word it was. */
export const refusalText = (hold: Hold, name: ToolNamer, zone: string) =>
  `${asideLine(asideView(hold, { _tag: "owner" }), name, zone)}. Avalon Flow won't ask about it before then.`;

/**
 * Which of these records a live hold sets aside for `personId` now (the company's or their own):
 * what every server-written page and notice leaves out.
 */
export const asideRecords = (input: {
  readonly holds: ReadonlyArray<Hold>;
  readonly personId: string;
  readonly recordIds: ReadonlyArray<string>;
}): ReadonlySet<string> => {
  const held = new Set(
    holdsFor(input.holds, { _tag: "people", people: [input.personId] }).map((one) => one.recordId),
  );
  return new Set(input.recordIds.filter((id) => held.has(id)));
};

/**
 * The live hold on any of these records that counts for `personId` (the company's, or that
 * person's own): what a question about them may not be raised over.
 */
export const holdOverAbout = Effect.fn("AvalonHolds.overAbout")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly at: number;
  readonly keys: ReadonlyArray<string>;
  readonly personId: string;
}) {
  if (input.keys.length === 0) return undefined;
  const holds = holdsFor(yield* liveHolds(input.orgId, input.at), {
    _tag: "people",
    people: [input.personId],
  });
  if (holds.length === 0) return undefined;
  const about = new Set(yield* currentNames(input.orgId, input.keys));
  return holds.find((hold) => about.has(hold.recordId));
});
