import {
  KinChatError,
  type KinWaitingItem,
  type KinOpenRead,
  type KinOpenReadInput,
  type KinOpenSubscribeInput,
  type KinRefreshes,
  kinOpenApply,
  kinOpenDiff,
} from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import { SpaceRecords } from "../spaceEngine/service/SpaceRecords.ts";

import { KinChatHub, type KinChatHubEvent } from "../chat/KinChatHub.ts";
import type { PersonIdentity } from "../chat/KinIdentity.ts";
import { KinRefreshHub } from "../chat/KinRefreshHub.ts";
import { coalesced, hashedLive, viewHash } from "../hashedLive.ts";
import * as KinPulse from "../pulse/KinPulse.ts";
import { viewerIn } from "../pulse/people.ts";
import type { SensedFact } from "../pulse/senses/shared.ts";
import { basisKeyOf, getSharedPulseBasis, type SharedPulseBasis } from "../pulse/sharedBasis.ts";
import { accessSql } from "../people/KinAccess.ts";
import { KinRecords } from "../work/KinRecords.ts";
import * as KinOpen from "./KinOpen.ts";
import { HOUR_MS } from "../durations.ts";

/** The open list on people's screens: `KinOpen.compute` as the session's person, each time. */

/** Coalescing window for Work bursts on `kin.open.subscribe`, matching Money and Work streams. */
export const KIN_OPEN_SETTLE = Duration.millis(50);

/** Chat events that can move what waits on someone; their data is never forwarded. */
const WAITING_EVENTS = new Set([
  "waiting.updated",
  "widget.updated",
  "member.removed",
] as const satisfies ReadonlyArray<KinChatHubEvent["type"]>);

const unavailable = (cause: unknown) =>
  Effect.logWarning("Kin open list read failed", { cause }).pipe(
    Effect.andThen(
      Effect.fail(
        new KinChatError({ reason: "unavailable", message: "Avalon Flow is unavailable." }),
      ),
    ),
  );

export const read = Effect.fn("KinOpenPeople.read")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: KinOpenReadInput,
  sensed?: ReadonlyArray<SensedFact>,
  rowCap?: number,
  basis?: SharedPulseBasis,
  reusedTick?: { readonly at: number; readonly facts: ReadonlyArray<SensedFact> },
  teamSeq?: number,
) {
  const { person, viewer } = yield* viewerIn(people, input.orgId);
  const ownerLevel = viewer._tag === "owner";
  const ownerReusedTick = ownerLevel ? reusedTick : undefined;
  return yield* KinOpen.compute({
    orgId: input.orgId,
    viewer: { personId: person.personId, ownerLevel },
    at: ownerReusedTick?.at ?? basis?.at ?? (yield* Clock.currentTimeMillis),
    rowCap,
    acceptSenses: input.acceptSenses,
    // Only owner level reuses a tick's facts; a teammate's are sensed afresh, as before.
    sensed: ownerLevel ? sensed : undefined,
    basis,
    teamSeq,
    reusedTick: ownerReusedTick,
  }).pipe(
    Effect.catchTags({
      SqlError: unavailable,
      SchemaError: unavailable,
      PersistenceSqlError: unavailable,
      PersistenceDecodeError: unavailable,
    }),
  );
});

/**
 * Whether a change to someone else's waiting row may move this person's list: an ask to the
 * owner level, for a co-owner, who answers it too. A co-owner's chat events never carry it, since
 * the row is the owner's; nothing of it is forwarded. Per waiting change, so untraced.
 */
export const answersOwnersAsk = Effect.fnUntraced(function* (
  person: PersonIdentity,
  item: KinWaitingItem,
) {
  if (item.personId === person.personId || item.widgetId === null) return false;
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`SELECT 1 FROM kin_asks a JOIN kin_people v ON v.org_id = a.org_id
    WHERE a.org_id = ${person.orgId} AND a.widget_id = ${item.widgetId}
      AND a.recipient = 'owner_level' AND v.person_id = ${person.personId}
      AND v.removed_at IS NULL AND ${sql.literal(accessSql("v"))} = 'co_owner' LIMIT 1`;
  return rows.length > 0;
});

/** When the first approval waiting on this person after `at` lapses, the only row time alone ends. */
const nextLapse = Effect.fn("KinOpenPeople.nextLapse")(function* (
  orgId: KinOpenReadInput["orgId"],
  personId: PersonIdentity["personId"],
  at: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ at: number | null }>`SELECT MIN(pa.expires_at) AS at
      FROM kin_waiting w
        JOIN kin_widgets g ON g.org_id = w.org_id AND g.widget_id = w.widget_id
        JOIN kin_pending_actions pa ON pa.org_id = w.org_id
          AND pa.action_id = json_extract(g.state_json, '$.actionId')
      WHERE w.org_id = ${orgId} AND w.person_id = ${personId} AND w.resolved_at IS NULL
        AND w.reason = 'approval' AND pa.state = 'awaiting_approval' AND pa.expires_at > ${at}`;
  return row?.at ?? undefined;
}, NodeSqliteClient.readOnly);

/** Names a list by what a screen shows of it (not `asOf`). */
const openHash = (read: KinOpenRead) => viewHash(JSON.stringify([read.counts, read.rows]));

/**
 * `kin.open.subscribe`: the list `read` gives this person, then what moved in it, built by that
 * same read each time a source may have moved: the pulse, Work, their waiting cards, the turn of
 * their day, and the moment an approval waiting on them lapses. Chat events only wake a build;
 * nothing of theirs is sent. Unchanged, nothing is.
 */
export const subscribe = (people: ReadonlyArray<PersonIdentity>, input: KinOpenSubscribeInput) =>
  Stream.unwrap(
    Effect.gen(function* () {
      const { person, viewer } = yield* viewerIn(people, input.orgId);
      const { held, ...readInput } = input;
      let topics: KinRefreshes | null = null;
      const pulse = (yield* KinRefreshHub).changes(input.orgId).pipe(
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
      const WORK_MOVED = -1;
      const WAITING_MOVED = -2;
      const DAY_TURNED = -3;
      const LAPSED = -4;
      const PEOPLE_MOVED = -5;
      const SPACE_MOVED = -6;
      const work = (yield* KinRecords).changes(input.orgId).pipe(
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
          if (tick.people?.includes(person.personId) === true)
            return viewerIn(people, input.orgId).pipe(
              Effect.map((now) => {
                member = now.viewer._tag !== "owner";
                return PEOPLE_MOVED;
              }),
              // Gone from the org: the read says so and ends the stream.
              Effect.orElseSucceed(() => PEOPLE_MOVED),
            );
          // Their own tasks are Work too: owner level hears every change, a member theirs.
          return Effect.succeed(
            !member || tick.key === undefined || tick.team?.has(person.personId) === true
              ? WORK_MOVED
              : null,
          );
        }),
        Stream.filter((moved) => moved !== null),
      );
      const chats = yield* KinChatHub;
      const sql = yield* SqlClient.SqlClient;
      // Behind or failed, it builds once and listens again: the build reads what it missed.
      const waiting: Stream.Stream<number> = Stream.unwrap(
        chats.subscribeForViewer(person, undefined, { types: WAITING_EVENTS }),
      ).pipe(
        Stream.map(() => WAITING_MOVED),
        Stream.catch(() =>
          Stream.make(WAITING_MOVED).pipe(Stream.concat(Stream.suspend(() => waiting))),
        ),
      );
      // A teammate never hears of them, and the owner's arrive as the owner's own events above.
      const owners: Stream.Stream<number> = Stream.unwrap(chats.subscribeWaiting(input.orgId)).pipe(
        Stream.filterEffect((item) =>
          member
            ? Effect.succeed(false)
            : answersOwnersAsk(person, item).pipe(
                Effect.provideService(SqlClient.SqlClient, sql),
                Effect.orElseSucceed(() => false),
              ),
        ),
        Stream.map(() => WAITING_MOVED),
        Stream.catch(() =>
          Stream.make(WAITING_MOVED).pipe(Stream.concat(Stream.suspend(() => owners))),
        ),
      );
      const dayTurns = Stream.fromEffectRepeat(
        Effect.gen(function* () {
          const now = yield* Clock.currentTimeMillis;
          const end = yield* KinOpen.dayEndFor(input.orgId, person.personId, now).pipe(
            Effect.orElseSucceed(() => now + HOUR_MS),
          );
          yield* Effect.sleep(Duration.millis(Math.max(1, end - now)));
          return DAY_TURNED;
        }),
      );
      // Each build sets the next lapse; a newer one replaces the timer waiting before it.
      const lapses = yield* Queue.sliding<number | undefined>(1);
      const lapsed = Stream.fromQueue(lapses).pipe(
        Stream.switchMap((at) =>
          at === undefined
            ? Stream.empty
            : Stream.fromEffect(
                Effect.gen(function* () {
                  const now = yield* Clock.currentTimeMillis;
                  yield* Effect.sleep(Duration.millis(Math.max(0, at - now)));
                  return LAPSED;
                }),
              ),
        ),
      );
      const spaceRecords = yield* Effect.serviceOption(SpaceRecords);
      const spaceSeq = Option.isNone(spaceRecords)
        ? 0
        : yield* sql<{ seq: number }>`SELECT COALESCE(MAX(seq), 0) AS seq
            FROM kin_engine_changes WHERE org_id = ${input.orgId}`.pipe(
            Effect.map(([row]) => row?.seq ?? 0),
            Effect.orElseSucceed(() => 0),
          );
      const spaces: Stream.Stream<number> = Option.isNone(spaceRecords)
        ? Stream.empty
        : spaceRecords.value.changes(input.orgId, spaceSeq).pipe(
            Stream.map(() => SPACE_MOVED),
            Stream.catch(() => Stream.empty),
          );
      const live = hashedLive({
        held,
        hash: openHash,
        snapshot: (list: KinOpenRead, hash) => ({ _tag: "snapshot", read: list, hash }) as const,
        diff: kinOpenDiff,
        apply: kinOpenApply,
      });
      // Owner level, it shows what the last tick sensed if no older than what it shows;
      // Work changes share one org-wide sensed basis across every subscriber waking on that tick.
      let started = false;
      let shownAt: number | undefined;
      return coalesced(
        Stream.mergeAll([pulse, work, waiting, owners, dayTurns, lapsed, spaces], {
          concurrency: 7,
        }),
        (asked) =>
          Effect.gen(function* () {
            if (started) yield* KinPulse.yieldToLoop;
            const at = yield* Clock.currentTimeMillis;
            const tick = KinPulse.lastTick(input.orgId);
            const personalWake =
              asked.includes(WAITING_MOVED) ||
              asked.includes(DAY_TURNED) ||
              asked.includes(LAPSED) ||
              asked.includes(SPACE_MOVED);
            const reuse =
              !member &&
              !asked.includes(WORK_MOVED) &&
              !asked.includes(PEOPLE_MOVED) &&
              !personalWake &&
              shownAt !== undefined &&
              tick !== undefined &&
              tick.at >= shownAt;
            const basis = personalWake
              ? undefined
              : yield* getSharedPulseBasis({
                  orgId: input.orgId,
                  key: basisKeyOf(workSeq, topics, workTickId),
                  at,
                }).pipe(Effect.catch(unavailable));
            const reusedTick = reuse ? tick : undefined;
            const effectiveAt = reusedTick?.at ?? basis?.at ?? at;
            const list = yield* read(
              people,
              readInput,
              basis === undefined && reuse ? tick.facts : undefined,
              undefined,
              basis,
              reusedTick,
              teamSeq,
            );
            started = true;
            shownAt = effectiveAt;
            yield* Queue.offer(
              lapses,
              yield* nextLapse(input.orgId, person.personId, effectiveAt).pipe(
                Effect.orElseSucceed(() => undefined),
              ),
            );
            return live.next(list);
          }),
        (asked) =>
          started && asked.every((one) => one === WORK_MOVED) ? KIN_OPEN_SETTLE : undefined,
      );
    }),
  );
