import {
  AvalonChatError,
  AvalonPersonId,
  type AvalonAgentId,
  type AvalonChatId,
  type AvalonOrgId,
} from "@t3tools/contracts/avalonChat";
import { AvalonPersonQuietHours } from "@t3tools/contracts/avalonPeople";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { NUDGE_PREFIX } from "../reply/promises.ts";
import { personMiss, personNamed } from "../people/personNamed.ts";
import { isInQuietHours, validZone } from "../runtime/NotificationPolicy.ts";
import { type AvalonQuietHours, storedWorkHours, workingAt } from "../triggers/quietHours.ts";
import { dayIn } from "../work/money.ts";
import { ownerZone } from "../work/recordRows.ts";
import * as AvalonPulse from "./AvalonPulse.ts";
import * as Reach from "../lead/Reach.ts";
import { PRIVATE_HELD_WRITE } from "../connections/privateReach.ts";
import { nudgeDeclined } from "./declines.ts";

const refuse = (message: string) => new AvalonChatError({ reason: "not_allowed", message });

/**
 * Whether a person is inside their working hours at `at`, in their own time zone (else the
 * owner's): their set hours when they have them, else outside the company's quiet hours. Nudges,
 * people_read and the pulse all ask this, so an agent never works it out itself.
 */
export const inHoursAt = (
  person: { readonly timeZone: string | null; readonly workHours: string | null },
  ownerZoneId: string,
  at: number,
  companyQuiet?: AvalonQuietHours,
) => {
  const zone = validZone(person.timeZone) ?? validZone(ownerZoneId) ?? "UTC";
  const hours = storedWorkHours(person.workHours);
  if (hours !== undefined) return workingAt(hours, zone, at);
  return companyQuiet === undefined || !isInQuietHours(at, zone, companyQuiet);
};

const decodeQuiet = Schema.decodeUnknownOption(Schema.fromJsonString(AvalonPersonQuietHours));

/** The company's quiet hours when it has set them; undefined when it has none. */
export const companyQuietHours = Effect.fn("AvalonPulse.companyQuietHours")(function* (
  orgId: AvalonOrgId,
) {
  const sql = yield* SqlClient.SqlClient;
  const [settings] = yield* sql<{ hours: string | null }>`SELECT quiet_hours_json AS hours
    FROM avalon_trigger_settings WHERE org_id = ${orgId} ORDER BY org_id`;
  return Option.getOrUndefined(decodeQuiet(settings?.hours ?? undefined));
});

/** Each teammate (not the owner), and whether they are inside their hours now. */
export const teamHoursNow = Effect.fn("AvalonPulse.teamHoursNow")(function* (
  orgId: AvalonOrgId,
  at: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const zone = yield* ownerZone(orgId);
  const quiet = yield* companyQuietHours(orgId);
  const people = yield* sql<{ name: string; timeZone: string | null; workHours: string | null }>`
    SELECT p.display_name AS name, p.time_zone AS "timeZone", p.work_hours_json AS "workHours"
    FROM avalon_people p
    WHERE p.org_id = ${orgId}
      AND NOT EXISTS (SELECT 1 FROM avalon_agents a WHERE a.org_id = p.org_id
        AND a.owner_person_id = p.person_id)
      AND EXISTS (SELECT 1 FROM avalon_session_bindings b WHERE b.org_id = p.org_id
        AND b.person_id = p.person_id AND b.revoked_at IS NULL)
    ORDER BY p.display_name, p.person_id LIMIT 50`;
  return people.map((person) => ({
    name: person.name,
    insideTheirHoursNow: inHoursAt(person, zone, at, quiet),
  }));
});

/**
 * One line to a teammate about a fact they can see, in their own chat with the agent: at most
 * one per person per day on their clock, posted at once (alerts stay quiet outside their hours).
 * `chatFor` finds or opens that chat; `post` writes the line as the agent.
 */
export const nudge = Effect.fn("AvalonPulse.nudge")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly agentId: AvalonAgentId;
  readonly at: number;
  readonly person: string;
  readonly factKey: string;
  readonly text: string;
  /** In a turn others read, the people behind it: each of them must see the fact too. */
  readonly alsoSeenBy?: ReadonlyArray<AvalonPersonId>;
  readonly privateTo?: string | null;
  readonly chatFor: (personId: AvalonPersonId) => Effect.Effect<AvalonChatId, AvalonChatError>;
  /** Writes the nudge line now. */
  readonly post: (
    chatId: AvalonChatId,
    clientMessageId: string,
    personId: AvalonPersonId,
  ) => Effect.Effect<{ readonly at: number; readonly zone: string } | undefined, AvalonChatError>;
}) {
  const sql = yield* SqlClient.SqlClient;
  const { orgId, at } = input;
  const named = yield* personNamed(orgId, input.person);
  if (named._tag !== "found")
    return yield* new AvalonChatError({
      reason: "not_found",
      message: personMiss(input.person, named),
    });
  const [person] = yield* sql<{
    personId: string;
    name: string;
    timeZone: string | null;
    workHours: string | null;
    isOwner: number;
  }>`SELECT p.person_id AS "personId", p.display_name AS name, p.time_zone AS "timeZone",
      p.work_hours_json AS "workHours",
      EXISTS (SELECT 1 FROM avalon_agents a WHERE a.org_id = p.org_id
        AND a.agent_id = ${input.agentId} AND a.owner_person_id = p.person_id) AS "isOwner"
    FROM avalon_people p
    WHERE p.org_id = ${orgId} AND p.person_id = ${named.item.id}
    ORDER BY p.person_id`;
  if (person === undefined) return yield* refuse("That person just left the company.");
  if (person.isOwner === 1)
    return yield* refuse("That's the owner: tell them in your own chat instead of nudging.");
  const personId = AvalonPersonId.make(person.personId);
  if (input.privateTo != null && input.privateTo !== personId)
    return yield* refuse(PRIVATE_HELD_WRITE);
  const unavailable = () =>
    refuse(
      `${person.name} can't see that fact, or it no longer needs attention. Nudge only about what waits on them; tell the owner about anything else.`,
    );
  // In a turn others read, their own view first, and one answer whichever of them can't see the
  // fact: a refusal never tells them a colleague has one they don't.
  if (input.alsoSeenBy !== undefined) {
    // The one fact by its key: no count of other open facts ever hides it.
    const ours = yield* AvalonPulse.read({
      orgId,
      at,
      viewer: { _tag: "people", people: input.alsoSeenBy },
      factKeys: new Set([input.factKey]),
    });
    if (!ours.facts.some((one) => one.key === input.factKey)) return yield* unavailable();
  }
  const theirs = yield* AvalonPulse.read({
    orgId,
    at,
    viewer: { _tag: "people", people: [personId] },
    factKeys: new Set([input.factKey]),
  });
  const fact = theirs.facts.find((one) => one.key === input.factKey);
  if (fact === undefined) return yield* unavailable();
  if (input.alsoSeenBy !== undefined) {
    // And may message them: a nudge is never a way round a pair the owner kept apart.
    for (const asker of input.alsoSeenBy)
      if (
        asker !== personId &&
        (yield* Reach.mayReach(orgId, Reach.person(asker), Reach.person(personId))) !== "allowed"
      )
        return yield* refuse(
          `Someone you are working for here can't message ${person.name}, so nothing was sent.`,
        );
  }
  const recordId = fact.subject.recordId;
  const declined = () =>
    refuse(
      `${person.name} turned down a nudge about this. Don't nudge ${person.name} about it again until it changes or ${person.name} brings it up.`,
    );
  if (recordId !== undefined && (yield* nudgeDeclined(orgId, recordId, personId, at)))
    return yield* declined();
  const zone = validZone(person.timeZone) ?? (yield* ownerZone(orgId));
  // Counts against the day the nudge actually posts on their clock, so off-hours nudges never
  // consume tomorrow's slot.
  const day = dayIn(at, zone);
  const [today] = yield* sql`SELECT 1 FROM avalon_pulse_nudges
    WHERE org_id = ${orgId} AND person_id = ${personId} AND day = ${day} LIMIT 1`;
  if (today !== undefined)
    return yield* refuse(
      `${person.name} was already nudged today. One nudge a day: leave it, or tell the owner.`,
    );
  const chatId = yield* input.chatFor(personId);
  const claimed = yield* sql.withTransaction(
    Effect.gen(function* () {
      if (recordId !== undefined && (yield* nudgeDeclined(orgId, recordId, personId, at)))
        return yield* declined();
      return yield* sql`INSERT INTO avalon_pulse_nudges (org_id, person_id, day, agent_id,
        chat_id, fact_key, sent_at)
      VALUES (${orgId}, ${personId}, ${day}, ${input.agentId}, ${chatId}, ${input.factKey}, ${at})
      ON CONFLICT (org_id, person_id, day) DO NOTHING RETURNING day`;
    }),
  );
  if (claimed.length === 0)
    return yield* refuse(`${person.name} was already nudged today. One nudge a day: leave it.`);
  const held = yield* input.post(chatId, `${NUDGE_PREFIX}${personId}:${day}`, personId).pipe(
    Effect.tapError(() =>
      sql`DELETE FROM avalon_pulse_nudges
          WHERE org_id = ${orgId} AND person_id = ${personId} AND day = ${day}`.pipe(Effect.ignore),
    ),
  );
  return { person: person.name, chatId, day, held };
});
