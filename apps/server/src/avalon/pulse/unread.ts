import type { AvalonAgentId, AvalonOrgId } from "@t3tools/contracts/avalonChat";
import { avalonWhenParts } from "@t3tools/contracts/avalonWhen";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { DAY_MS } from "../durations.ts";
import { NUDGE_PREFIX } from "../reply/promises.ts";
import { isWaitFact, recordOfWait, waitOfFact } from "../spaceEngine/waits/facts.ts";
import { validZone } from "../triggers/quietHold.ts";
import { awayAt, storedWorkHours } from "../triggers/quietHours.ts";
import { readProfile, workingDays } from "../work/companyProfile.ts";
import { dayIn } from "../work/money.ts";
import { ownerZone } from "../work/recordRows.ts";

/*
 * The one rule for chasing a teammate who isn't reading: two unread reminders about one thing, on two
 * days they work, then no more until they are back. Worked out from what was sent, so nothing has to
 * end it. Nothing that goes to a customer may ask it.
 */

const STOP_AFTER = 2;
const LOOK_BACK_MS = 60 * DAY_MS;
const decodeIds = Schema.decodeSync(Schema.fromJsonString(Schema.Array(Schema.String)));
const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** How far `personId` has read the chat `chat` names, in a statement over a message in it. */
const readTo = (sql: SqlClient.SqlClient, orgId: string, personId: string, chat: string) =>
  sql`COALESCE((SELECT MAX(r.last_read_seq) FROM avalon_read_state r JOIN avalon_chat_members c
    ON c.org_id = r.org_id AND c.member_id = r.member_id
    WHERE r.org_id = ${orgId} AND r.chat_id = ${sql.literal(chat)} AND c.principal_kind = 'person'
      AND c.person_id = ${personId} AND c.left_at IS NULL), 0)`;

/**
 * Whether `personId` has yet to read, in `chatId`, the last check-in `agentId` posted there. A
 * check-in is a whole day's news and costs a turn, so the next waits for this one to be read.
 */
export const unreadCheckIn = Effect.fn("AvalonPulse.unreadCheckIn")(function* (
  orgId: AvalonOrgId,
  agentId: AvalonAgentId,
  personId: string,
  chatId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [last] = yield* sql<{ unread: number }>`SELECT
      m.seq > ${readTo(sql, orgId, personId, "m.chat_id")} AS unread
    FROM avalon_messages m WHERE m.org_id = ${orgId} AND m.chat_id = ${chatId}
      AND m.author_kind = 'agent' AND m.author_agent_id = ${agentId} AND m.status = 'posted'
      AND m.posting_wakeup_id IN (SELECT e.wakeup_id FROM avalon_events e
        WHERE e.org_id = ${orgId} AND e.agent_id = ${agentId} AND e.tag = 'pulse'
          AND e.wakeup_id IS NOT NULL AND json_extract(e.json, '$.checkIn') IS NOT NULL)
    ORDER BY m.seq DESC LIMIT 1`;
  return last?.unread === 1;
});

/** What a pulse fact is about: its record, whichever of the day's facts says so, else the fact. */
export const aboutFact = (key: string) =>
  isWaitFact(key) ? recordOfWait(key).split(":").slice(2).join(":") : waitOfFact(key);
/** The day at the end of a fact's or a reminder's own name: when it said the thing was due. */
export const dueNamed = (name: string) => /(\d{4}-\d{2}-\d{2})(?:T[\d:]+)?$/.exec(name)?.[1];

/** The days a person is expected to read on, by their own clock. */
export const workdayOf = Effect.fn("AvalonPulse.workdayOf")(function* (
  orgId: AvalonOrgId,
  personId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [person] = yield* sql<{
    zone: string | null;
    hours: string | null;
    away: string | null;
    awayFrom: string | null;
  }>`SELECT time_zone AS zone, work_hours_json AS hours, away_until AS away, away_from AS "awayFrom"
    FROM avalon_people WHERE org_id = ${orgId} AND person_id = ${personId}`;
  const zone = validZone(person?.zone) ?? (yield* ownerZone(orgId));
  const days = storedWorkHours(person?.hours)?.days ?? (yield* workingDays(orgId));
  const holidays = new Set((yield* readProfile(orgId)).holidays?.map(({ day }) => day));
  const leave = { away: person?.away ?? null, awayFrom: person?.awayFrom ?? null };
  return {
    day: (at: number) => dayIn(at, zone),
    works: (at: number) =>
      days.includes(DAY_NAMES.indexOf(avalonWhenParts(at, zone).weekday)) &&
      !holidays.has(dayIn(at, zone)) &&
      !awayAt(leave, zone, at),
  };
});

/** What a person was reminded of and hasn't read, since when, and the last time. */
export interface Unread {
  readonly since: number;
  readonly last: number;
}
interface Reminder {
  readonly about: string;
  /** The day it was due by then. A new date is a new thing to remind them of. */
  readonly due: string | undefined;
  readonly at: number;
}

/** When this person last wrote, answered, reacted or changed a record themselves, after `since`. */
const lastActed = Effect.fn("AvalonPulse.lastActed")(function* (
  orgId: AvalonOrgId,
  personId: string,
  since: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const from = DateTime.formatIso(DateTime.makeUnsafe(since));
  // `answered_seq` moves with a send, a reaction and a card's answer, also from a notification.
  const [row] = yield* sql<{ chat: string | null; record: number | null }>`SELECT
    (SELECT MAX(CASE WHEN r.answered_seq >= r.last_read_seq THEN r.updated_at ELSE m.created_at END)
      FROM avalon_chat_members c
      JOIN avalon_read_state r ON r.chat_id = c.chat_id AND r.member_id = c.member_id
      JOIN avalon_messages m ON m.org_id = r.org_id AND m.chat_id = r.chat_id
        AND m.seq = r.answered_seq
      WHERE c.org_id = ${orgId} AND c.person_id = ${personId} AND r.updated_at > ${from}) AS chat,
    (SELECT MAX(h.at) FROM avalon_engine_changes h WHERE h.org_id = ${orgId}
      AND h.seq > COALESCE((SELECT b.seq FROM avalon_engine_changes b WHERE b.org_id = ${orgId}
        AND b.at <= ${since} ORDER BY b.seq DESC LIMIT 1), 0)
      AND h.by_id = ${personId} AND (h.via IN ('rpc', 'tap') OR h.via GLOB 'card:*')) AS record`;
  return Math.max(row?.chat == null ? 0 : Date.parse(row.chat), row?.record ?? 0);
});

/**
 * What has gone to `personId` unread often enough to stop: asks of one thing, and the day it is due
 * by when it has one, whether to leave them be.
 */
export const stoppedFor = Effect.fn("AvalonPulse.stoppedFor")(function* (
  orgId: AvalonOrgId,
  personId: string,
  at: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const from = at - LOOK_BACK_MS;
  const bell = yield* sql<{ id: string; about: string; records: string | null; at: number }>`
    SELECT news_id AS id, about, records_json AS records, at FROM avalon_bell
    WHERE org_id = ${orgId} AND person_id = ${personId} AND read_at IS NULL
      AND at > ${from} AND at <= ${at}
      AND (wait IS NOT NULL OR about LIKE 'avalon-chase:%' OR about LIKE 'late:%'
        OR about LIKE '%:late' OR about LIKE '%:late:%')`;
  const posted = yield* sql<{ key: string; at: number }>`
    SELECT t.fact_key AS key, t.told_at AS at FROM avalon_pulse_told t
      JOIN avalon_messages m ON m.message_id = t.event_id AND m.org_id = t.org_id
    WHERE t.org_id = ${orgId} AND t.person_id = ${personId} AND t.told_at > ${from}
      AND t.sig NOT GLOB 'counted:*' AND t.fact_key GLOB 'space_wait:*' AND m.status = 'posted'
      AND m.seq > ${readTo(sql, orgId, personId, "m.chat_id")}
    UNION ALL
    SELECT t.fact_key AS key, t.told_at AS at FROM avalon_pulse_told t
      JOIN avalon_events e ON e.org_id = t.org_id AND e.event_id = t.event_id
      JOIN avalon_messages m ON m.org_id = e.org_id AND m.posting_wakeup_id = e.wakeup_id
    WHERE t.org_id = ${orgId} AND t.person_id = ${personId} AND t.told_at > ${from}
      AND t.sig NOT GLOB 'counted:*' AND t.fact_key GLOB 'space_wait:*' AND m.status = 'posted'
      AND m.chat_id IN (SELECT c.chat_id FROM avalon_chat_members c WHERE c.org_id = ${orgId}
        AND c.person_id = ${personId} AND c.left_at IS NULL)
    GROUP BY t.fact_key, t.event_id
    HAVING MIN(m.seq > ${readTo(sql, orgId, personId, "m.chat_id")}) = 1
    UNION ALL
    SELECT n.fact_key AS key, n.sent_at AS at FROM avalon_pulse_nudges n
      JOIN avalon_messages m ON m.org_id = n.org_id AND m.chat_id = n.chat_id
        AND m.client_message_id = ${`send:${NUDGE_PREFIX}`} || n.person_id || ':' || n.day
    WHERE n.org_id = ${orgId} AND n.person_id = ${personId} AND n.sent_at > ${from}
      AND m.status = 'posted' AND m.seq > ${readTo(sql, orgId, personId, "m.chat_id")}`;
  const reminders: ReadonlyArray<Reminder> = [
    ...bell.flatMap((row): ReadonlyArray<Reminder> => {
      if (row.about.startsWith("avalon-chase:"))
        return [{ about: row.about, due: undefined, at: row.at }];
      const records = row.records === null ? [] : decodeIds(row.records);
      const due = records.length === 1 ? dueNamed(row.id) : undefined;
      return records.map((about) => ({ about, due, at: row.at }));
    }),
    ...posted.map((row) => ({
      about: aboutFact(row.key),
      due: dueNamed(row.key),
      at: row.at,
    })),
  ];
  const never = (_about: string, _due?: string): Unread | undefined => undefined;
  if (reminders.length < STOP_AFTER) return never;
  const workday = yield* workdayOf(orgId, personId);
  const acted = yield* lastActed(orgId, personId, Math.min(...reminders.map((one) => one.at)));
  const counted = Map.groupBy(
    reminders.filter((one) => one.at > acted && workday.works(one.at)),
    (one) => one.about,
  );
  return (about: string, due?: string): Unread | undefined => {
    const day = due?.slice(0, 10);
    const same = (counted.get(about) ?? []).filter(
      (one) => day === undefined || one.due === undefined || one.due === day,
    );
    if (new Set(same.map((one) => workday.day(one.at))).size < STOP_AFTER) return undefined;
    const times = same.map((one) => one.at);
    return { since: Math.min(...times), last: Math.max(...times) };
  };
});
