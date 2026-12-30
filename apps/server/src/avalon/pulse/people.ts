import { AvalonChatError, type AvalonOrgId } from "@t3tools/contracts/avalonChat";
import {
  AVALON_PULSE_LATER_SENSES,
  type AvalonPulseFact,
  type AvalonPulseHandleInput,
} from "@t3tools/contracts/avalonPulse";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { AvalonIdentity, type PersonIdentity } from "../chat/AvalonIdentity.ts";
import { ownerLevel } from "../people/AvalonAccess.ts";
import { ownerZone, startOfDay } from "../work/recordRows.ts";
import * as AvalonPulse from "./AvalonPulse.ts";

/** A failed read of Avalon's rows reaches a client as Avalon being unavailable, logged here. */
const unavailableOn = (cause: unknown) =>
  Effect.logWarning("Avalon pulse read failed", { cause }).pipe(
    Effect.andThen(
      Effect.fail(
        new AvalonChatError({ reason: "unavailable", message: "Avalon Flow is unavailable." }),
      ),
    ),
  );

export const viewerIn = Effect.fn("AvalonPulsePeople.viewer")(function* (
  people: ReadonlyArray<PersonIdentity>,
  orgId: AvalonOrgId,
) {
  const person = people.find((candidate) => candidate.orgId === orgId);
  if (person === undefined)
    return yield* new AvalonChatError({
      reason: "not_found",
      message: "Avalon Flow couldn't find that.",
    });
  const { owner } = yield* AvalonIdentity;
  if (person.orgId !== owner.orgId)
    return yield* new AvalonChatError({
      reason: "not_found",
      message: "Avalon Flow couldn't find that.",
    });
  const sql = yield* SqlClient.SqlClient;
  // Asked on every build of a stream too, so a person removed while watching stops receiving.
  const removed = yield* sql<{ one: number }>`SELECT 1 AS one FROM avalon_people
    WHERE org_id = ${orgId} AND person_id = ${person.personId} AND removed_at IS NOT NULL
    ORDER BY person_id`.pipe(Effect.catch(unavailableOn));
  if (removed.length > 0)
    return yield* new AvalonChatError({
      reason: "not_found",
      message: "Avalon Flow couldn't find that.",
    });
  // Owner-level people (the owner and co-owners) see everything; a member, what they may see.
  const viewer: AvalonPulse.Viewer = (yield* ownerLevel(orgId, person.personId).pipe(
    Effect.catch(unavailableOn),
  ))
    ? { _tag: "owner" }
    : { _tag: "people", people: [person.personId] };
  return { person, viewer };
});

/**
 * Screens show the consequence, which already says the measure; agents' reads keep it. A sense
 * newer than the client goes only to one that says it reads it.
 */
export const screenFacts = <F extends AvalonPulseFact>(
  facts: ReadonlyArray<F>,
  acceptSenses: ReadonlyArray<string> | undefined,
) => {
  const unread = new Set<string>(
    AVALON_PULSE_LATER_SENSES.filter((sense) => !(acceptSenses ?? []).includes(sense)),
  );
  return facts
    .filter((fact) => !unread.has(fact.sense))
    .map(({ measure: _measure, ...fact }) => fact);
};

const holdingOf = (person: PersonIdentity): AvalonPulse.Holding => ({
  _tag: "may",
  forPersonId: person.personId,
  onWordOf: null,
});

export const handle = Effect.fn("AvalonPulsePeople.handle")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonPulseHandleInput,
) {
  const { person, viewer } = yield* viewerIn(people, input.orgId);
  return yield* AvalonPulse.handle({
    holding: holdingOf(person),
    orgId: input.orgId,
    at: yield* Clock.currentTimeMillis,
    viewer,
    by: { _tag: "person", personId: person.personId },
    factKey: input.factKey,
    undoHandled: input.undoHandled,
    // Older clients use dated got_it for Later, including on records.
    action: input.action === "got_it" && input.until !== undefined ? "set_aside" : input.action,
    orPlain: input.action === "got_it",
    until:
      input.until === undefined
        ? undefined
        : startOfDay(input.until, yield* ownerZone(input.orgId)),
  }).pipe(Effect.catchTags({ SqlError: unavailableOn, SchemaError: unavailableOn }));
});
