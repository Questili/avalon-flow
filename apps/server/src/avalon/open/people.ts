import {
  AvalonChatError,
  type AvalonWaitingItem,
  type AvalonOpenRead,
  type AvalonOpenReadInput,
  type AvalonOpenSubscribeInput,
  type AvalonRefreshes,
  avalonOpenApply,
  avalonOpenDiff,
} from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import { AvalonChatHub, type AvalonChatHubEvent } from "../chat/AvalonChatHub.ts";
import type { PersonIdentity } from "../chat/AvalonIdentity.ts";
import { AvalonRefreshHub } from "../chat/AvalonRefreshHub.ts";
import { coalesced, hashedLive, viewHash } from "../hashedLive.ts";
import * as AvalonPulse from "../pulse/AvalonPulse.ts";
import { viewerIn } from "../pulse/people.ts";
import type { SensedFact } from "../pulse/senses/shared.ts";
import {
  basisKeyOf,
  getSharedPulseBasis,
  spaceMoves,
  type SharedPulseBasis,
} from "../pulse/sharedBasis.ts";
import { accessSql } from "../people/AvalonAccess.ts";
import * as AvalonOpen from "./AvalonOpen.ts";
import { HOUR_MS } from "../durations.ts";

/** The open list on people's screens: `AvalonOpen.compute` as the session's person, each time. */

/** How long a burst of Space changes on `avalon.open.subscribe` gathers into one read. */
export const AVALON_OPEN_SETTLE = Duration.millis(50);

/** Chat events that can move what waits on someone; their data is never forwarded. */
const WAITING_EVENTS = new Set([
  "waiting.updated",
  "widget.updated",
  "member.removed",
] as const satisfies ReadonlyArray<AvalonChatHubEvent["type"]>);

const unavailable = (cause: unknown) =>
  Effect.logWarning("Avalon open list read failed", { cause }).pipe(
    Effect.andThen(
      Effect.fail(
        new AvalonChatError({ reason: "unavailable", message: "Avalon Flow is unavailable." }),
      ),
    ),
  );

export const read = Effect.fn("AvalonOpenPeople.read")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonOpenReadInput,
  sensed?: ReadonlyArray<SensedFact>,
  rowCap?: number,
  basis?: SharedPulseBasis,
  reusedTick?: { readonly at: number; readonly facts: ReadonlyArray<SensedFact> },
) {
  const { person, viewer } = yield* viewerIn(people, input.orgId);
  const ownerLevel = viewer._tag === "owner";
  const ownerReusedTick = ownerLevel ? reusedTick : undefined;
  return yield* AvalonOpen.compute({
    orgId: input.orgId,
    viewer: { personId: person.personId, ownerLevel },
    at: ownerReusedTick?.at ?? basis?.at ?? (yield* Clock.currentTimeMillis),
    rowCap,
    acceptSenses: input.acceptSenses,
    // Only owner level reuses a tick's facts; a teammate's are sensed afresh, as before.
    sensed: ownerLevel ? sensed : undefined,
    basis,
    reusedTick: ownerReusedTick,
  }).pipe(
    Effect.catchTags({
      SqlError: unavailable,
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
  item: AvalonWaitingItem,
) {
  if (item.personId === person.personId || item.widgetId === null) return false;
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`SELECT 1 FROM avalon_asks a JOIN avalon_people v ON v.org_id = a.org_id
    WHERE a.org_id = ${person.orgId} AND a.widget_id = ${item.widgetId}
      AND a.recipient = 'owner_level' AND v.person_id = ${person.personId}
      AND v.removed_at IS NULL AND ${sql.literal(accessSql("v"))} = 'co_owner' LIMIT 1`;
  return rows.length > 0;
});

/** When the first approval waiting on this person after `at` lapses, the only row time alone ends. */
const nextLapse = Effect.fn("AvalonOpenPeople.nextLapse")(function* (
  orgId: AvalonOpenReadInput["orgId"],
  personId: PersonIdentity["personId"],
  at: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ at: number | null }>`SELECT MIN(pa.expires_at) AS at
      FROM avalon_waiting w
        JOIN avalon_widgets g ON g.org_id = w.org_id AND g.widget_id = w.widget_id
        JOIN avalon_pending_actions pa ON pa.org_id = w.org_id
          AND pa.action_id = json_extract(g.state_json, '$.actionId')
      WHERE w.org_id = ${orgId} AND w.person_id = ${personId} AND w.resolved_at IS NULL
        AND w.reason = 'approval' AND pa.state = 'awaiting_approval' AND pa.expires_at > ${at}`;
  return row?.at ?? undefined;
}, NodeSqliteClient.readOnly);

/** Names a list by what a screen shows of it (not `asOf`). */
const openHash = (read: AvalonOpenRead) => viewHash(JSON.stringify([read.counts, read.rows]));

/**
 * `avalon.open.subscribe`: the list `read` gives this person, then what moved in it, built by that
 * same read each time a source may have moved: the pulse, Spaces, scanned bills, their waiting cards, the turn of
 * their day, and the moment an approval waiting on them lapses. Chat events only wake a build;
 * nothing of theirs is sent. Unchanged, nothing is.
 */
export const subscribe = (people: ReadonlyArray<PersonIdentity>, input: AvalonOpenSubscribeInput) =>
  Stream.unwrap(
    Effect.gen(function* () {
      const { person, viewer } = yield* viewerIn(people, input.orgId);
      const { held, ...readInput } = input;
      let topics: AvalonRefreshes | null = null;
      const hub = yield* AvalonRefreshHub;
      const pulse = hub.changes(input.orgId).pipe(
        Stream.tap((now) =>
          Effect.sync(() => {
            topics = now;
          }),
        ),
        Stream.map((now) => now.pulse ?? 0),
        Stream.changes,
      );
      const member = viewer._tag !== "owner";
      const WAITING_MOVED = -2;
      const DAY_TURNED = -3;
      const LAPSED = -4;
      const PEOPLE_MOVED = -5;
      const SPACE_MOVED = -6;
      const BILLS_MOVED = -7;
      const access = hub.changes(input.orgId).pipe(
        Stream.map((now) => now.people ?? 0),
        Stream.changes,
        // The first is where they stand, not a change.
        Stream.drop(1),
        Stream.map(() => PEOPLE_MOVED),
      );
      // Scanned bills share this topic; a teammate's list never holds them.
      const bills = member
        ? Stream.empty
        : hub.changes(input.orgId).pipe(
            Stream.map((now) => now.moneyStatements ?? 0),
            Stream.changes,
            Stream.drop(1),
            Stream.map(() => BILLS_MOVED),
          );
      const chats = yield* AvalonChatHub;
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
          const end = yield* AvalonOpen.dayEndFor(input.orgId, person.personId, now).pipe(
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
      const spaces = (yield* spaceMoves(input.orgId)).pipe(Stream.map(() => SPACE_MOVED));
      const live = hashedLive({
        held,
        hash: openHash,
        snapshot: (list: AvalonOpenRead, hash) => ({ _tag: "snapshot", read: list, hash }) as const,
        diff: avalonOpenDiff,
        apply: avalonOpenApply,
      });
      // Owner level, it shows what the last tick sensed if no older than what it shows;
      // Space changes share one org-wide sensed basis across every subscriber they wake.
      let started = false;
      let shownAt: number | undefined;
      return coalesced(
        Stream.mergeAll([pulse, access, waiting, owners, dayTurns, lapsed, spaces, bills], {
          concurrency: 8,
        }),
        (asked) =>
          Effect.gen(function* () {
            if (started) yield* AvalonPulse.yieldToLoop;
            const at = yield* Clock.currentTimeMillis;
            const tick = AvalonPulse.lastTick(input.orgId);
            const personalWake =
              asked.includes(WAITING_MOVED) ||
              asked.includes(DAY_TURNED) ||
              asked.includes(LAPSED) ||
              asked.includes(BILLS_MOVED);
            const reuse =
              !member &&
              !asked.includes(PEOPLE_MOVED) &&
              !asked.includes(SPACE_MOVED) &&
              !personalWake &&
              shownAt !== undefined &&
              tick !== undefined &&
              tick.at >= shownAt;
            const basis = personalWake
              ? undefined
              : yield* getSharedPulseBasis({
                  orgId: input.orgId,
                  key: basisKeyOf(topics),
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
          started && asked.every((one) => one === SPACE_MOVED) ? AVALON_OPEN_SETTLE : undefined,
      );
    }),
  );
