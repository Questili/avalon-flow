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
import { AvalonRecords } from "../work/AvalonRecords.ts";
import { ownerLevel } from "../people/AvalonAccess.ts";
import { ownerZone, startOfDay } from "../work/recordRows.ts";
import * as AvalonPulse from "./AvalonPulse.ts";
import { holdsFor, liveHolds } from "./holds.ts";
import type { SensedFact } from "./senses/shared.ts";
import {
  basisKeyOf,
  computeAttentionTasks,
  getSharedPulseBasis,
  spaceMoves,
  type SharedPulseBasis,
} from "./sharedBasis.ts";

/** "Needs attention" on people's screens: the same read and handling agents use, as that person. */

const SCREEN_CAP = 200;
/** Coalescing window for Work bursts on `avalon.pulse.subscribe`, matching Money and Work streams. */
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

// Numbers have no screen: their facts still wake the number's keeper and reach agents' reads.
const NO_SCREEN = ["number_off", "number_stale"];

/**
 * Screens show the consequence, which already says the measure; agents' reads keep it. A sense
 * newer than the client goes only to one that says it reads it.
 */
export const screenFacts = <F extends AvalonPulseFact>(
  facts: ReadonlyArray<F>,
  acceptSenses: ReadonlyArray<string> | undefined,
) => {
  const unread = new Set<string>([
    ...NO_SCREEN,
    ...AVALON_PULSE_LATER_SENSES.filter((sense) => !(acceptSenses ?? []).includes(sense)),
  ]);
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
  teamSeq?: number,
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
        teamSeq,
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
      shell: basis?.shell,
      onDeals: basis?.onDeals,
      ownerLevel: basis?.ownerLevel,
      stored: sensedFromBasis?.stored,
      eligibleWorkIds: sensedFromBasis?.eligibleWorkIds,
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
  return { page, at, holds, ownerLevel: viewer._tag === "owner" };
});

export const read = (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonPulseListInput,
  sensed?: ReadonlyArray<SensedFact>,
) => readFor(people, input, sensed).pipe(Effect.map(({ page }) => page));

/** Names a page by what a screen shows of it (not `asOf`). */
const pulseHash = (read: AvalonPulseScreenRead) =>
  viewHash(
    JSON.stringify([
      read.total,
      read.facts,
      read.outline ?? null,
      read.setAside ?? [],
      read.tasksNeedsYou,
    ]),
  );

/** The reminder count and open rows omit snoozed work. A separate waiting card still counts. */
export const attentionTasks = computeAttentionTasks;

/** What a Work or Space change asks of a pulse stream: its page sensed afresh, only Tasks' count, or immediate access check. */
const RESENSE = -1;
const RECOUNT = -2;
const PEOPLE_MOVED = -3;

/**
 * `avalon.pulse.subscribe`: `read`'s page, then what moved in it. A member's page also turns on the
 * Work they see, and follows their level as it changes. With `tasksNeedsYou`, Tasks' count rides
 * along, counted again as their tasks move. Nothing is sent when the page stayed put.
 */
export const subscribe = (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonPulseSubscribeInput,
) =>
  Stream.unwrap(
    Effect.gen(function* () {
      const { person, viewer } = yield* viewerIn(people, input.orgId);
      const { held, tasksNeedsYou: counting, ...listInput } = input;
      let topics: AvalonRefreshes | null = null;
      const pulse = (yield* AvalonRefreshHub).changes(input.orgId).pipe(
        Stream.tap((now) =>
          Effect.sync(() => {
            topics = now;
          }),
        ),
        Stream.map((now) => now.pulse ?? 0),
        Stream.changes,
      );
      let member = viewer._tag !== "owner";
      let workSeq = 0;
      let workTickId = 0;
      let teamSeq = 0;
      const work = (yield* AvalonRecords).changes(input.orgId).pipe(
        Stream.tap((tick) =>
          Effect.sync(() => {
            workSeq = Math.max(workSeq, tick.seq);
            const mine = tick.team?.get(person.personId);
            if (mine !== undefined) teamSeq = Math.max(teamSeq, mine);
          }),
        ),
        // The first is where Work stands, not a change.
        Stream.drop(1),
        Stream.tap((tick) =>
          Effect.sync(() => {
            if (tick.id !== undefined) workTickId = tick.id;
          }),
        ),
        Stream.mapEffect((tick) => {
          // Their level or places moved: what their page shows may have, whatever they were.
          if (tick.people?.includes(person.personId) === true)
            return viewerIn(people, input.orgId).pipe(
              Effect.map((now) => {
                member = now.viewer._tag !== "owner";
                return PEOPLE_MOVED;
              }),
              // Gone from the org: the read says so and ends the stream.
              Effect.orElseSucceed(() => PEOPLE_MOVED),
            );
          if (member && (tick.key === undefined || tick.team?.has(person.personId) === true))
            return Effect.succeed(RESENSE);
          return Effect.succeed(
            counting === true &&
              !member &&
              (tick.registerId === undefined || tick.registerId === "work")
              ? RECOUNT
              : null,
          );
        }),
        Stream.filter((moved) => moved !== null),
      );
      const spaces = (yield* spaceMoves(input.orgId)).pipe(Stream.map(() => RESENSE));
      const live = hashedLive({
        held,
        hash: pulseHash,
        snapshot: (page: AvalonPulseScreenRead, hash) =>
          ({ _tag: "snapshot", read: page, hash }) as const,
        diff: avalonPulseDiff,
        apply: avalonPulseApply,
      });
      // Moved by the pulse, it shows what the last tick sensed, if no older than what it shows; a
      // member's Work change is sensed afresh, shared across subscribers on the same tick.
      let started = false;
      let shownAt: number | undefined;
      let shownTickAt: number | undefined;
      let lastPage: AvalonPulseScreenRead | undefined;
      let count: number | undefined;
      let asides: string | undefined;
      return coalesced(
        Stream.mergeAll([pulse, work, spaces], { concurrency: 3 }),
        (asked) =>
          Effect.gen(function* () {
            if (started) yield* AvalonPulse.yieldToLoop;
            const tick = AvalonPulse.lastTick(input.orgId);
            const reuse =
              !asked.includes(RESENSE) &&
              !asked.includes(PEOPLE_MOVED) &&
              shownAt !== undefined &&
              tick !== undefined &&
              tick.at >= shownAt;
            const at = yield* Clock.currentTimeMillis;
            const basisKey = basisKeyOf(workSeq, topics, workTickId);
            const basis = yield* getSharedPulseBasis({
              orgId: input.orgId,
              key: basisKey,
              at,
            }).pipe(Effect.catch(unavailableOn));
            // Owner-level Work edit reusing the same tick only moves Tasks' count, not pulse facts.
            const heldPage = lastPage;
            const recountOnly =
              started &&
              reuse &&
              tick !== undefined &&
              shownTickAt === tick.at &&
              heldPage !== undefined &&
              counting === true &&
              asked.every((one) => one === RECOUNT);
            if (recountOnly && heldPage !== undefined) {
              const nowViewer = yield* viewerIn(people, input.orgId);
              const ownerLevel = nowViewer.viewer._tag === "owner";
              const nextAsides = holdsFor(basis.holds, {
                _tag: "people",
                people: [person.personId],
              })
                .map((one) => one.holdId)
                .join(",");
              if (ownerLevel && !member && asides === nextAsides) {
                count = (yield* basis
                  .attention(person.personId, true, teamSeq)
                  .pipe(Effect.catchTags({ SqlError: unavailableOn, SchemaError: unavailableOn })))
                  .counted.length;
                return live.next({ ...heldPage, tasksNeedsYou: count });
              }
            }
            const reusedTick = reuse ? tick : undefined;
            const { page, holds, ownerLevel } = yield* readFor(
              people,
              listInput,
              undefined,
              basis,
              reusedTick,
              teamSeq,
            );
            started = true;
            shownAt = reusedTick?.at ?? basis.at;
            shownTickAt = reusedTick?.at;
            lastPage = page;
            if (counting !== true) return live.next(page);
            const nextAsides = holdsFor(holds, { _tag: "people", people: [person.personId] })
              .map((one) => one.holdId)
              .join(",");
            if (
              count === undefined ||
              member === ownerLevel ||
              asides !== nextAsides ||
              asked.includes(RESENSE) ||
              asked.includes(RECOUNT) ||
              asked.includes(PEOPLE_MOVED)
            ) {
              member = !ownerLevel;
              count = (yield* basis
                .attention(person.personId, ownerLevel, teamSeq)
                .pipe(Effect.catchTags({ SqlError: unavailableOn, SchemaError: unavailableOn })))
                .counted.length;
              asides = nextAsides;
            }
            return live.next({ ...page, tasksNeedsYou: count });
          }),
        (asked) =>
          started &&
          !asked.includes(PEOPLE_MOVED) &&
          asked.every((one) => one === RESENSE || one === RECOUNT)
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
