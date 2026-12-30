import {
  AvalonChatError,
  type AvalonOrgId,
  type AvalonPersonId,
} from "@t3tools/contracts/avalonChat";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { typedSql } from "../chat/keySent.ts";
import { isOwnerLevelSql } from "../people/AvalonAccess.ts";
import { NUDGE_PREFIX } from "../reply/promises.ts";
import { ensureNotesSchema } from "../spaceEngine/notes/store.ts";
import { canPersonSeeRecord, currentRecordId, whoFor } from "../spaceEngine/service/chatRefs.ts";
import { spaceStore } from "../spaceEngine/service/SpaceRecords.ts";
import { EVERYTHING, readSpaceWaits } from "../spaceEngine/waits/query.ts";
import { timeIn } from "../work/money.ts";
import { ownerZone } from "../work/recordRows.ts";
import { holdId, wordMessages, type WordTurn } from "./holds.ts";
import { checkInOver } from "./leftForCheckIn.ts";

const PREFIX = "declined:";
const encodeKeys = Schema.encodeEffect(Schema.fromJsonString(Schema.Array(Schema.String)));
export const isDeclineKey = (key: string) => key.startsWith(PREFIX);

type Standing = { holdId: string; recordKey: string; name: string };
type Decline = Standing & { title: string };

export const declineLine = ({ recordKey, title, name }: Omit<Decline, "holdId">) =>
  `${recordKey} ${title}: ${name} turned down a nudge about it, so no more nudges to ${name} about it until it changes or ${name} brings it up.`.replace(
    /[\r\n\u2028\u2029]+/gu,
    " ",
  );

const postedNudges = (sql: SqlClient.SqlClient, orgId: AvalonOrgId) => sql`
  SELECT n.fact_key, m.message_id, m.chat_id, m.seq, n.person_id
  FROM avalon_pulse_nudges n JOIN avalon_messages m ON m.org_id = n.org_id AND m.chat_id = n.chat_id
    AND m.author_agent_id = n.agent_id
    AND m.client_message_id = ${`send:${NUDGE_PREFIX}`} || n.person_id || ':' || n.day
  WHERE n.org_id = ${orgId} AND m.status = 'posted'
  UNION
  SELECT json_extract(plan.plan_json, '$.factKey'), m.message_id, m.chat_id, m.seq,
    json_extract(plan.plan_json, '$.personId')
  FROM avalon_card_plans plan JOIN avalon_widgets w ON w.org_id = plan.org_id AND w.widget_id = plan.widget_id
  JOIN avalon_messages m ON m.org_id = w.org_id AND m.chat_id = w.chat_id AND m.message_id = w.message_id
  WHERE plan.org_id = ${orgId} AND m.status = 'posted'
    AND m.client_message_id GLOB ${`send:${STORED_ID.factCard}*`}
    AND json_extract(plan.plan_json, '$.factKey') IS NOT NULL
    AND json_extract(plan.plan_json, '$.personId') IS NOT NULL`;

/** What waits on whom about this record, and until which day: once it differs, the thing changed. */
const standingOf = Effect.fn("AvalonDeclines.standing")(function* (
  orgId: AvalonOrgId,
  recordId: string,
  at: number,
) {
  const store = yield* spaceStore();
  const waits = yield* readSpaceWaits({
    orgId,
    who: EVERYTHING,
    moment: timeIn(at, yield* ownerZone(orgId)).slice(0, 16),
    ids: [recordId],
  });
  return [
    (yield* store.record(orgId, EVERYTHING, recordId))?.stage ?? "",
    ...waits
      .map((one) => `${one.wait} ${one.holders.join()} ${one.by?.slice(0, 10) ?? ""}`)
      .toSorted(),
  ].join("\n");
});

const liveRows = Effect.fn("AvalonDeclines.live")(function* (
  orgId: AvalonOrgId,
  at: number,
  where: Statement.Fragment,
) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql.withTransaction(
    Effect.gen(function* () {
      yield* ensureNotesSchema();
      const rows = yield* sql<Standing & { was: string | null; raised: number }>`
      WITH nudges AS (${postedNudges(sql, orgId)})
      SELECT h.hold_id AS "holdId", h.record_id AS "recordKey", p.display_name AS name,
          json_extract(h.decline_json, '$.was') AS was,
          (EXISTS (SELECT 1 FROM avalon_engine_record_notes c
            WHERE c.org_id = h.org_id AND c.record_id = h.record_id AND c.removed_at IS NULL
              AND c.author_kind = 'person' AND c.author_id = h.for_person_id
              AND c.coding_agent_key IS NULL
              AND c.created_at > h.set_at AND c.created_at <= ${at})
          OR EXISTS (SELECT 1 FROM avalon_chats tc JOIN avalon_messages tm
              ON tm.org_id = tc.org_id AND tm.chat_id = tc.chat_id
            WHERE tc.org_id = h.org_id AND tc.task_record_id = h.record_id
              AND ${sql.literal(typedSql("tm"))} AND tm.author_person_id = h.for_person_id
              AND tm.status = 'posted'
              AND ROUND(unixepoch(tm.created_at, 'subsec') * 1000) > h.set_at
              AND ROUND(unixepoch(tm.created_at, 'subsec') * 1000) <= ${at})
          OR EXISTS (SELECT 1 FROM avalon_messages m JOIN avalon_messages parent
              ON parent.org_id = m.org_id AND parent.chat_id = m.chat_id AND parent.message_id = m.reply_to
            WHERE m.org_id = h.org_id AND m.author_person_id = h.for_person_id
              AND ${sql.literal(typedSql("m"))}
              AND m.status = 'posted' AND m.message_id != d.message_id
              AND (CASE WHEN m.chat_id = d.chat_id THEN m.seq > d.seq
                ELSE ROUND(unixepoch(m.created_at, 'subsec') * 1000) > h.set_at END)
              AND ROUND(unixepoch(m.created_at, 'subsec') * 1000) <= ${at}
              AND (parent.message_id = json_extract(h.decline_json, '$.nudgeMessageId')
                OR EXISTS (SELECT 1 FROM avalon_message_names n, json_each(n.names_json) named
                  WHERE n.org_id = parent.org_id AND n.message_id = parent.message_id
                    AND json_extract(named.value, '$.key') = h.record_id)
                OR EXISTS (SELECT 1 FROM nudges n JOIN avalon_pulse_facts f
                  ON f.org_id = h.org_id AND f.fact_key = n.fact_key
                  WHERE n.message_id = parent.message_id AND f.subject_record_id = h.record_id)))) AS raised
        FROM avalon_holds h
        JOIN avalon_engine_ids i ON i.org_id = h.org_id AND i.id = h.record_id
        JOIN avalon_people p ON p.org_id = h.org_id AND p.person_id = h.for_person_id
        JOIN avalon_messages d ON d.org_id = h.org_id AND d.message_id = json_extract(h.decline_json, '$.messageId')
        WHERE h.org_id = ${orgId} AND h.decline_json IS NOT NULL AND h.lifted_at IS NULL AND ${where}
        ORDER BY h.set_at, h.hold_id`;
      const live: Array<Standing> = [];
      for (const { was, raised, ...row } of rows)
        if (raised || (yield* standingOf(orgId, row.recordKey, at)) !== was)
          yield* sql`UPDATE avalon_holds SET lifted_at = ${at} WHERE org_id = ${orgId}
          AND hold_id = ${row.holdId} AND lifted_at IS NULL`;
        else live.push(row);
      return live;
    }),
  );
});

/** These declines with their records' titles as `readerId` may know them, less what they can't open. */
const asRead = Effect.fn("AvalonDeclines.asRead")(function* (
  orgId: AvalonOrgId,
  readerId: AvalonPersonId,
  rows: ReadonlyArray<Standing>,
) {
  if (rows.length === 0) return [];
  const titles = yield* (yield* spaceStore()).titles(
    orgId,
    yield* whoFor(orgId, readerId),
    rows.map((row) => row.recordKey),
  );
  return rows.flatMap((row): Array<Decline> => {
    const title = titles.get(row.recordKey);
    return title === undefined ? [] : [{ ...row, title }];
  });
});

const appliesTo = (sql: SqlClient.SqlClient, recordId: string, personId: AvalonPersonId) =>
  sql`h.record_id = ${recordId} AND h.for_person_id = ${personId}`;

export const nudgeDeclined = Effect.fn("AvalonDeclines.nudgeDeclined")(function* (
  orgId: AvalonOrgId,
  recordId: string,
  personId: AvalonPersonId,
  at: number,
) {
  const sql = yield* SqlClient.SqlClient;
  return (yield* liveRows(orgId, at, appliesTo(sql, recordId, personId))).length > 0;
});

type Target = {
  readonly recordKey?: string | undefined;
  readonly factKey?: string | undefined;
  readonly current: ReadonlyArray<{
    readonly key: string;
    readonly subject: {
      readonly recordId?: string | undefined;
    };
  }>;
  readonly people: ReadonlyArray<AvalonPersonId> | undefined;
};

/** The record a nudge was about, when everyone this turn answers can open it. */
const findRecord = Effect.fn("AvalonDeclines.record")(function* (
  orgId: AvalonOrgId,
  target: Target,
  personId: AvalonPersonId,
) {
  const sql = yield* SqlClient.SqlClient;
  const { factKey, recordKey } = target;
  const [stored] =
    factKey === undefined
      ? []
      : yield* sql<{ recordId: string | null }>`SELECT subject_record_id AS "recordId"
          FROM avalon_pulse_facts WHERE org_id = ${orgId} AND fact_key = ${factKey}`;
  const recordId =
    factKey === undefined
      ? yield* currentRecordId(orgId, recordKey ?? "")
      : (target.current.find((fact) => fact.key === factKey)?.subject.recordId ?? stored?.recordId);
  if (recordId == null) return undefined;
  for (const reader of new Set([personId, ...(target.people ?? [])]))
    if (!(yield* canPersonSeeRecord(orgId, reader, recordId))) return undefined;
  return recordId;
});

const refused = () =>
  new AvalonChatError({
    reason: "not_allowed",
    message:
      "Not recorded: only their own answer to that nudge counts. If they turned it down, ask in one line whether to stop raising it.",
  });

type Change = WordTurn & Target & { readonly at: number };

export const recordDecline = Effect.fn("AvalonDeclines.recordDecline")(function* (input: Change) {
  const sql = yield* SqlClient.SqlClient;
  const { orgId, at } = input;
  return yield* sql.withTransaction(
    Effect.gen(function* () {
      const word = yield* wordMessages(input);
      if (word === null) return yield* refused();
      const recordId = yield* findRecord(orgId, input, word.personId);
      if (recordId === undefined) return yield* refused();
      const facts = input.current
        .filter((fact) => fact.subject.recordId === recordId)
        .map(({ key }) => key);
      const [answer] = yield* sql<{
        messageId: string;
        nudgeMessageId: string;
        at: number;
        name: string;
      }>`
      WITH nudges AS (${postedNudges(sql, orgId)})
      SELECT a.message_id AS "messageId", n.message_id AS "nudgeMessageId",
        ROUND(unixepoch(a.created_at, 'subsec') * 1000) AS at, p.display_name AS name
      FROM avalon_messages a JOIN avalon_people p ON p.org_id = a.org_id AND p.person_id = a.author_person_id
      JOIN nudges n ON n.chat_id = a.chat_id AND n.person_id = p.person_id
        AND n.seq < a.seq AND (n.message_id = a.reply_to OR (a.reply_to IS NULL
          AND n.seq = (SELECT MAX(prior.seq) FROM nudges prior
            WHERE prior.chat_id = a.chat_id AND prior.person_id = n.person_id AND prior.seq < a.seq)
          AND NOT EXISTS (SELECT 1 FROM avalon_messages earlier
            WHERE earlier.org_id = a.org_id AND earlier.chat_id = a.chat_id
              AND earlier.author_person_id = p.person_id AND earlier.status = 'posted'
              AND ${sql.literal(typedSql("earlier"))}
              AND earlier.seq > n.seq AND earlier.seq < a.seq)))
      WHERE a.org_id = ${orgId} AND p.person_id = ${word.personId} AND p.removed_at IS NULL
        AND a.status = 'posted' AND a.message_id IN ${sql.in(word.messageIds)}
        AND ${input.factKey === undefined ? sql`1 = 1` : sql`n.fact_key = ${input.factKey}`}
        AND (n.fact_key IN ${sql.in(facts.length === 0 ? [""] : facts)}
          OR EXISTS (SELECT 1 FROM avalon_pulse_facts f WHERE f.org_id = a.org_id
            AND f.fact_key = n.fact_key AND f.subject_record_id = ${recordId}))
      ORDER BY a.created_at DESC, a.seq DESC, a.message_id LIMIT 1`;
      if (answer === undefined) return yield* refused();
      const id = holdId([orgId, recordId, word.personId, "declined", answer.messageId]);
      const standing = liveRows(orgId, at, appliesTo(sql, recordId, word.personId)).pipe(
        Effect.flatMap((rows) => asRead(orgId, word.personId, rows)),
        Effect.map(([row]) => row),
      );
      const live = yield* standing;
      if (live !== undefined) return live;
      const was = yield* standingOf(orgId, recordId, at);
      const created =
        yield* sql`INSERT INTO avalon_holds (hold_id, org_id, record_id, for_person_id,
        set_by_kind, set_by_id, on_word_of, set_at, decline_json)
      VALUES (${id}, ${orgId}, ${recordId}, ${word.personId}, 'agent',
        ${input.agentId}, ${word.personId}, ${answer.at}, json_object(
          'was', ${was},
          'messageId', ${answer.messageId}, 'nudgeMessageId', ${answer.nudgeMessageId}))
      ON CONFLICT DO NOTHING RETURNING hold_id`;
      return created.length === 0 ? null : ((yield* standing) ?? null);
    }),
  );
});

export const liftDecline = Effect.fn("AvalonDeclines.lift")(function* (input: Change) {
  const sql = yield* SqlClient.SqlClient;
  const { orgId, at } = input;
  return yield* sql.withTransaction(
    Effect.gen(function* () {
      const word = yield* wordMessages(input);
      if (word === null) return null;
      const recordId = yield* findRecord(orgId, input, word.personId);
      if (recordId === undefined) return null;
      const [decline] = yield* asRead(
        orgId,
        word.personId,
        yield* liveRows(orgId, at, appliesTo(sql, recordId, word.personId)),
      );
      if (decline === undefined) return null;
      yield* sql`UPDATE avalon_holds SET lifted_at = ${at}, lifted_by_kind = 'agent', lifted_by_id = ${input.agentId}
      WHERE org_id = ${orgId} AND hold_id = ${decline.holdId} AND lifted_at IS NULL`;
      return decline;
    }),
  );
});

export const openDeclines = Effect.fn("AvalonDeclines.open")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly personId: AvalonPersonId;
  readonly at: number;
  readonly replacing: ReadonlyArray<string>;
}) {
  const sql = yield* SqlClient.SqlClient;
  const live = yield* asRead(
    input.orgId,
    input.personId,
    yield* liveRows(
      input.orgId,
      input.at,
      sql`EXISTS (SELECT 1 FROM avalon_people reader WHERE reader.org_id = h.org_id
      AND reader.person_id = ${input.personId} AND ${sql.literal(isOwnerLevelSql("reader"))})`,
    ),
  );
  if (live.length === 0) return live;
  const keys = yield* encodeKeys(live.map(({ holdId }) => PREFIX + holdId));
  const reserved = yield* sql<{ key: string }>`SELECT t.fact_key AS key
    FROM avalon_pulse_told t JOIN avalon_events e ON e.org_id = t.org_id AND e.event_id = t.event_id
    WHERE t.org_id = ${input.orgId} AND t.person_id = ${input.personId}
      AND t.fact_key IN (SELECT value FROM json_each(${keys}))
      AND e.state IN ('queued', 'claimed', 'done') AND NOT ${checkInOver(sql, input.at)}
      ${input.replacing.length === 0 ? sql`` : sql`AND e.event_id NOT IN ${sql.in(input.replacing)}`}
    ORDER BY t.fact_key`;
  const keysTaken = new Set(reserved.map(({ key }) => key));
  return live.filter(({ holdId }) => !keysTaken.has(PREFIX + holdId));
});

export const reserveDeclines = Effect.fn("AvalonDeclines.reserve")(function* (
  input: Parameters<typeof openDeclines>[0] & { readonly eventId: string },
) {
  const sql = yield* SqlClient.SqlClient;
  for (const { holdId } of yield* openDeclines(input))
    yield* sql`INSERT INTO avalon_pulse_told (org_id, person_id, fact_key, event_id, sig, told_at)
      VALUES (${input.orgId}, ${input.personId}, ${PREFIX + holdId}, ${input.eventId}, 'declined', ${input.at})
      ON CONFLICT DO NOTHING RETURNING fact_key`;
});

export const givenDeclines = Effect.fn("AvalonDeclines.given")(function* (
  orgId: AvalonOrgId,
  readerId: AvalonPersonId,
  at: number,
  keys: ReadonlySet<string>,
) {
  const ids = [...keys].filter(isDeclineKey).map((key) => key.slice(PREFIX.length));
  if (ids.length === 0) return [];
  const sql = yield* SqlClient.SqlClient;
  const encoded = yield* encodeKeys(ids);
  return yield* asRead(
    orgId,
    readerId,
    yield* liveRows(orgId, at, sql`h.hold_id IN (SELECT value FROM json_each(${encoded}))`),
  );
});
