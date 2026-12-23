import {
  AVALON_PULSE_LATER_SENSES,
  AvalonChatError,
  type AvalonOrgId,
  type AvalonPulseAsideInput,
  type AvalonPulseFact,
  type AvalonPulseHandleInput,
  type AvalonPulseListInput,
  type AvalonPulseScreenRead,
  type AvalonPulseSubscribeInput,
  type AvalonRefreshes,
  avalonPulseApply,
  avalonPulseDiff,
  avalonPulsePage,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import { AvalonIdentity, type PersonIdentity } from "../chat/AvalonIdentity.ts";
import { AvalonRefreshHub } from "../chat/AvalonRefreshHub.ts";
import { coalesced, hashedLive, viewHash } from "../hashedLive.ts";
import { ownerLevel } from "../people/AvalonAccess.ts";
import { ownerZone, startOfDay } from "../work/recordRows.ts";
import * as AvalonPulse from "./AvalonPulse.ts";
import { liveHolds } from "./holds.ts";
import type { SensedFact } from "./senses/shared.ts";
import {
  basisKeyOf,
  getSharedPulseBasis,
  spaceMoves,
  type SharedPulseBasis,
} from "./sharedBasis.ts";

/** "Needs attention" on people's screens: the same read and handling agents use, as that person. */

const SCREEN_CAP = 200;
/** How long a burst of Space changes on `avalon.pulse.subscribe` gathers into one read. */
export const AVALON_PULSE_SETTLE = Duration.millis(50);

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

const readFor = Effect.fn("AvalonPulsePeople.read")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonPulseListInput,
  sensed?: ReadonlyArray<SensedFact>,
  basis?: SharedPulseBasis,
  reusedTick?: { readonly at: number; readonly facts: ReadonlyArray<SensedFact> },
) {
  const { person, viewer } = yield* viewerIn(people, input.orgId);
  const at = reusedTick?.at ?? basis?.at ?? (yield* Clock.currentTimeMillis);
  const holds =
    basis?.holds ?? (yield* liveHolds(input.orgId, at).pipe(Effect.catch(unavailableOn)));
  const excludeOverflow = !input.acceptSenses?.includes("sense_overflow");
  let read: Effect.Success<ReturnType<typeof AvalonPulse.read>>;
  if (basis !== undefined && sensed === undefined && input.scope === undefined) {
    read = yield* basis
      .pulseRead({
        personId: person.personId,
        ownerLevel: viewer._tag === "owner",
        includeHandled: input.includeHandled ?? false,
        excludeOverflow,
        limit: SCREEN_CAP,
        reusedTick,
      })
      .pipe(Effect.catchTags({ SqlError: unavailableOn }));
  } else {
    const sensedFromBasis =
      basis === undefined || sensed !== undefined
        ? undefined
        : yield* basis.sense(reusedTick).pipe(Effect.catch(unavailableOn));
    read = yield* AvalonPulse.read({
      orgId: input.orgId,
      at,
      holds,
      viewer,
      sensed: sensed ?? sensedFromBasis?.sensed,
      ownerLevel: basis?.ownerLevel,
      stored: sensedFromBasis?.stored,
      personId: person.personId,
      includeHandled: input.includeHandled,
      scope: input.scope,
      excludeOverflow,
      limit: SCREEN_CAP,
    }).pipe(Effect.catchTags({ SqlError: unavailableOn }));
  }
  const facts = screenFacts(read.facts, input.acceptSenses);
  const page: AvalonPulseScreenRead =
    input.limit === undefined
      ? { ...read, facts }
      : { ...read, ...avalonPulsePage(facts, input.limit) };
  return { page };
});

export const read = (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonPulseListInput,
  sensed?: ReadonlyArray<SensedFact>,
) => readFor(people, input, sensed).pipe(Effect.map(({ page }) => page));

/** Names a page by what a screen shows of it (not `asOf`). */
const pulseHash = (read: AvalonPulseScreenRead) =>
  viewHash(JSON.stringify([read.total, read.facts, read.outline ?? null, read.setAside ?? []]));

/** What a change asks of a pulse stream beyond the pulse's own: people or their level moved, or a Space did. */
const PEOPLE_MOVED = -1;
const SPACE_MOVED = -2;

/**
 * `avalon.pulse.subscribe`: `read`'s page, then what moved in it, as the pulse ticks (seconds after a
 * Space changes) and as people's level changes. Nothing is sent when the page stayed put.
 */
export const subscribe = (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonPulseSubscribeInput,
) =>
  Stream.unwrap(
    Effect.gen(function* () {
      yield* viewerIn(people, input.orgId);
      const { held, tasksNeedsYou: _tasksNeedsYou, ...listInput } = input;
      let topics: AvalonRefreshes | null = null;
      const hub = yield* AvalonRefreshHub;
      const moved = hub.changes(input.orgId).pipe(
        Stream.tap((now) =>
          Effect.sync(() => {
            topics = now;
          }),
        ),
      );
      const pulse = moved.pipe(
        Stream.map((now) => now.pulse ?? 0),
        Stream.changes,
      );
      const access = moved.pipe(
        Stream.map((now) => now.people ?? 0),
        Stream.changes,
        // The first is where they stand, not a change.
        Stream.drop(1),
        Stream.map(() => PEOPLE_MOVED),
      );
      const spaces = (yield* spaceMoves(input.orgId)).pipe(Stream.map(() => SPACE_MOVED));
      const live = hashedLive({
        held,
        hash: pulseHash,
        snapshot: (page: AvalonPulseScreenRead, hash) =>
          ({ _tag: "snapshot", read: page, hash }) as const,
        diff: avalonPulseDiff,
        apply: avalonPulseApply,
      });
      // Moved by the pulse, it shows what the last tick sensed, if no older than what it shows.
      let shownAt: number | undefined;
      return coalesced(
        Stream.mergeAll([pulse, access, spaces], { concurrency: 3 }),
        (asked) =>
          Effect.gen(function* () {
            if (shownAt !== undefined) yield* AvalonPulse.yieldToLoop;
            const tick = AvalonPulse.lastTick(input.orgId);
            const reusedTick =
              !asked.includes(PEOPLE_MOVED) &&
              !asked.includes(SPACE_MOVED) &&
              shownAt !== undefined &&
              tick !== undefined &&
              tick.at >= shownAt
                ? tick
                : undefined;
            const basis = yield* getSharedPulseBasis({
              orgId: input.orgId,
              key: basisKeyOf(topics),
              at: yield* Clock.currentTimeMillis,
            }).pipe(Effect.catch(unavailableOn));
            const { page } = yield* readFor(people, listInput, undefined, basis, reusedTick);
            shownAt = reusedTick?.at ?? basis.at;
            return live.next(page);
          }),
        (asked) =>
          shownAt !== undefined && asked.every((one) => one === SPACE_MOVED)
            ? AVALON_PULSE_SETTLE
            : undefined,
      );
    }),
  );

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

/** `avalon.pulse.aside`: a record set aside, or its hold lifted, by the person asking. */
export const aside = Effect.fn("AvalonPulsePeople.aside")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonPulseAsideInput,
) {
  const { person, viewer } = yield* viewerIn(people, input.orgId);
  const shared = input.action === "resume_team";
  if (shared && viewer._tag !== "owner")
    return yield* new AvalonChatError({
      reason: "not_allowed",
      message: "Only an owner can resume reminders for everyone.",
    });
  const held = yield* AvalonPulse.aside({
    orgId: input.orgId,
    at: yield* Clock.currentTimeMillis,
    viewer,
    by: { _tag: "person", personId: person.personId },
    recordKey: input.record,
    action: input.action === "set" ? "set" : "lift",
    until:
      input.until === undefined || input.action !== "set"
        ? null
        : startOfDay(input.until, yield* ownerZone(input.orgId)),
    note: null,
    holding: shared ? { _tag: "may", forPersonId: null, onWordOf: null } : holdingOf(person),
  }).pipe(Effect.catchTags({ SqlError: unavailableOn }));
  return { aside: held };
});
