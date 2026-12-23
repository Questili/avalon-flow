import {
  formatAvalonWhen,
  AVALON_TEXT_LOCALE,
  AvalonChatError,
  AvalonDay,
  NonNegativeInt,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { AvalonRefreshObserver } from "../chat/AvalonRefreshHub.ts";
import { privateTo } from "../connections/privateTurn.ts";
import { profileSets } from "../people/profileFields.ts";
import { reholdAfter, validZone } from "../triggers/quietHold.ts";
import { whoFor } from "../spaceEngine/service/chatRefs.ts";
import { readSpaceWaits } from "../spaceEngine/waits/query.ts";
import { timeIn } from "../work/money.ts";
import { ownerZone } from "../work/recordRows.ts";
import { turnAsker } from "./Audience.ts";
import { privateDirectChat } from "../scheduled/personal.ts";
import type { resolveLead } from "./LeadMemory.ts";
import { outsideStamp } from "./OutsideContent.ts";
import { holdProfileCard } from "./peopleUpdate.ts";
import { typedSql } from "../chat/keySent.ts";

export const AwaySetInput = Schema.Struct({
  until: Schema.optional(Schema.NullOr(AvalonDay)).annotate({
    description:
      "The last day they are away, YYYY-MM-DD on their own calendar; today is allowed. Left out, they are back.",
  }),
});
export type AwaySetInput = typeof AwaySetInput.Type;
export const AwaySetResult = Schema.Struct({
  person: Schema.String,
  /** The last day they are away, on their calendar; null when they aren't. */
  until: Schema.NullOr(AvalonDay),
  saved: Schema.String,
  dueWhileAway: NonNegativeInt,
  keys: Schema.Array(Schema.String),
});

const refused = (message: string) => new AvalonChatError({ reason: "not_allowed", message });
const NOT_THEIRS =
  "Only the person who is away sets it, by saying so in their own chat with you, so nothing was saved. Ask them to say it there.";
const KEYS_SHOWN = 5;

const noon = (day: string) => DateTime.makeUnsafe(`${day}T12:00:00.000Z`);
const dayAfter = (day: string, by: { readonly days?: number; readonly years?: number }) =>
  DateTime.formatIsoDate(DateTime.add(noon(day), by));
/** "Mon 23 Nov", with its year when that isn't today's. */
const written = (day: string, today: string) =>
  formatAvalonWhen(
    DateTime.toEpochMillis(noon(day)),
    day.slice(0, 4) === today.slice(0, 4) ? "day" : "dayYear",
    { zone: "UTC", locale: AVALON_TEXT_LOCALE },
  ).replace(/,/g, "");

/**
 * Message `m` is a person's own typed text as it stands: posted, not relayed, passed on, key-sent
 * or Avalon's private copy (avalon_take_private sends it with its claim's key as its client id).
 */
export const ownTypedSql = (m: string) =>
  `${typedSql(m)} AND ${m}.kind = 'text' AND ${m}.status = 'posted' AND ${m}.relay_json IS NULL`;

/**
 * The person whose own typed message, in their own direct chat with this agent, is everything
 * that woke the turn; else null. A copy (a hand-off, a relay, a message taken private), a
 * reaction, a tap, a routine, or a second person's word anywhere in the turn makes it null.
 */
export const ownTypedTurn = Effect.fn("AvalonOwnTypedTurn.resolve")(function* (
  lead: Effect.Success<ReturnType<typeof resolveLead>>,
) {
  const sql = yield* SqlClient.SqlClient;
  const asker = yield* turnAsker(lead);
  if (asker === null) return null;
  const events = yield* sql<{
    eventId: string;
    chatId: string | null;
    messageId: string | null;
    speaker: string | null;
  }>`
    SELECT e.event_id AS "eventId", CASE WHEN e.tag = 'chat.message' AND json_extract(e.json, '$.origin') IS NULL
        THEN json_extract(e.json, '$.chatId') END AS "chatId",
      json_extract(e.json, '$.messageId') AS "messageId",
      (SELECT m.author_person_id FROM avalon_messages m WHERE m.org_id = e.org_id
        AND e.tag = 'chat.message' AND m.message_id = json_extract(e.json, '$.messageId')
        AND m.chat_id = json_extract(e.json, '$.chatId') AND ${sql.literal(ownTypedSql("m"))})
        AS speaker
    FROM avalon_events e JOIN avalon_wakeups w ON w.org_id = e.org_id AND w.wakeup_id = e.wakeup_id
    WHERE e.org_id = ${lead.orgId} AND e.agent_id = ${lead.agentId}
      AND e.wakeup_id = ${lead.wakeupId} AND w.status = 'running' AND w.aborted_at IS NULL
    ORDER BY e.event_id`;
  const chats = new Set(events.map((event) => event.chatId));
  const [chatId] = chats;
  if (
    events.length === 0 ||
    chats.size !== 1 ||
    chatId == null ||
    !events.every((event) => event.speaker === asker)
  )
    return null;
  if (!(yield* privateDirectChat(sql, lead.orgId, chatId, asker, lead.agentId))) return null;
  return {
    personId: asker,
    chatId,
    eventIds: events.map((event) => event.eventId),
    messageIds: events.flatMap((event) => event.messageId ?? []),
  };
});

/**
 * Sets or clears the away date of the one person who said it, in their own chat with the agent,
 * through the profile's own writer. `until` is their last day away; the profile keeps the day
 * they are back. An unchanged date writes nothing.
 */
export const setAway = Effect.fn("AvalonAwaySet.set")(function* (
  lead: Effect.Success<ReturnType<typeof resolveLead>>,
  input: AwaySetInput,
) {
  const sql = yield* SqlClient.SqlClient;
  const refresh = yield* AvalonRefreshObserver;
  const outcome = yield* sql.withTransaction(
    Effect.gen(function* () {
      const speaker = yield* ownTypedTurn(lead);
      if (speaker === null) return yield* refused(NOT_THEIRS);
      const { personId } = speaker;
      const [person] = yield* sql<{
        name: string;
        zone: string | null;
        away: string | null;
        updatedAt: number | null;
      }>`
        SELECT display_name AS name, time_zone AS zone, away_until AS away,
          profile_updated_at AS "updatedAt" FROM avalon_people
        WHERE org_id = ${lead.orgId} AND person_id = ${personId} AND removed_at IS NULL`;
      if (person === undefined) return yield* refused(NOT_THEIRS);
      const zone = validZone(person.zone) ?? (yield* ownerZone(lead.orgId));
      const now = DateTime.toEpochMillis(yield* DateTime.now);
      const today = DateTime.formatIsoDate(DateTime.makeZonedUnsafe(now, { timeZone: zone }));
      const until = input.until ?? null;
      if (until !== null && until < today)
        return yield* refused(
          `${written(until, today)} has passed on their calendar (today is ${written(today, today)}), so nothing was saved.`,
        );
      if (until !== null && until > dayAfter(today, { years: 1 }))
        return yield* refused(
          `${written(until, today)} is more than a year away, so nothing was saved. Ask for the last day they are away.`,
        );
      const back = until === null ? null : dayAfter(until, { days: 1 });
      const turn = { orgId: lead.orgId, agentId: lead.agentId, wakeupId: lead.wakeupId };
      const stamp = yield* outsideStamp(turn);
      const mail = stamp === undefined ? yield* privateTo(turn) : null;
      const waits = person.away !== back && (stamp !== undefined || mail !== null);
      if (!waits && person.away !== back) {
        const set = yield* profileSets({ awayUntil: back }, now);
        yield* reholdAfter(
          lead.orgId,
          personId,
          sql`UPDATE avalon_people SET ${sql.csv(set)}
            WHERE org_id = ${lead.orgId} AND person_id = ${personId}`,
        );
        yield* refresh.touch(lead.orgId, "people");
      }
      return {
        waits,
        personId,
        person,
        zone,
        today,
        until,
        back,
        now,
        after: stamp ?? null,
        words: {
          person: person.name,
          until,
          saved: waits
            ? "Not saved yet: this turn read outside text, so they have a card showing the away date, and nothing changes until they tap Apply. Say in one line it waits for their tap; don't say it's saved."
            : until === null || back === null
              ? `${person.name} is not away.`
              : `${person.name} is away through ${written(until, today)} and back on ${written(back, today)}, on ${zone} time.`,
        },
      };
    }),
  );
  if (outcome.waits)
    yield* holdProfileCard(lead, {
      personId: outcome.personId,
      name: outcome.person.name,
      slot: "away",
      baseUpdatedAt: outcome.person.updatedAt,
      baseAway: outcome.person.away,
      patch: { awayUntil: outcome.back },
      summary: "away date",
      lines: [
        outcome.until === null || outcome.back === null
          ? "Clear away date (not away)"
          : `Away through ${written(outcome.until, outcome.today)} (back ${written(outcome.back, outcome.today)}, ${outcome.zone})`,
      ],
      after: outcome.after,
    });
  const due =
    outcome.back === null
      ? []
      : [
          ...new Set(
            (yield* readSpaceWaits({
              orgId: lead.orgId,
              who: yield* whoFor(lead.orgId, outcome.personId),
              moment: timeIn(outcome.now, outcome.zone).slice(0, 16),
              on: outcome.personId,
              dueBy: dayAfter(outcome.back, { days: -1 }),
            }))
              .filter((one) => one.state !== "late")
              .toSorted((a, b) => (a.by! < b.by! ? -1 : a.by! > b.by! ? 1 : 0))
              .map((one) => one.id),
          ),
        ];
  return { ...outcome.words, dueWhileAway: due.length, keys: due.slice(0, KEYS_SHOWN) };
});
