// oxlint-disable effecttsgo/node-builtin-import -- a synchronous hash, as invites.
import * as NodeCrypto from "node:crypto";
import type { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import { AVALON_REFRESH_TOPICS, type AvalonRefreshTopic } from "@t3tools/contracts/avalonRefresh";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Random from "effect/Random";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import { settledSignals } from "../hashedLive.ts";

export type AvalonRevisions = Readonly<Record<AvalonRefreshTopic, number>>;

/** A burst of commits (an import, a statement applied) settles this long, then is one change. */
export const AVALON_REFRESH_SETTLE = Duration.millis(250);

const NONE = Object.fromEntries(
  AVALON_REFRESH_TOPICS.map((topic) => [topic, 0]),
) as AvalonRevisions;

/**
 * Told by the service that commits a change to an Avalon read that `avalon.work.subscribe` and
 * `avalon.files.subscribe` don't cover. A no-op outside the server, as in the `avalon` CLI and in tests
 * that don't watch it; the server's hub layer provides the one clients hear.
 */
export class AvalonRefreshObserver extends Context.Reference<{
  /** Moves `topic` once the current transaction commits, once per transaction; at once outside one. */
  readonly touch: (orgId: AvalonOrgId, topic: AvalonRefreshTopic) => Effect.Effect<void>;
}>("t3/avalon/chat/AvalonRefreshObserver", {
  defaultValue: () => ({ touch: () => Effect.void }),
}) {}

/**
 * Fails when `services` would run on the no-op observer: every notice would be dropped, and the
 * screens it serves would stay stale with nothing to say why. The server checks it at startup.
 */
export const requireRefreshObserver = (services: Context.Context<never>) =>
  Context.getOrUndefined(services, AvalonRefreshObserver) === undefined
    ? Effect.die(
        new Error(
          "Avalon Flow's services were built without the refresh hub (AvalonRefreshHub.layer), so no change would reach open screens.",
        ),
      )
    : Effect.void;

/** The revisions clients read again on, per org. */
export class AvalonRefreshHub extends Context.Service<
  AvalonRefreshHub,
  {
    /** The org's revisions now, then after each settled burst. Server only: callers filter by viewer. */
    readonly changes: (orgId: AvalonOrgId) => Stream.Stream<AvalonRevisions>;
    readonly stopRevision: (orgId: AvalonOrgId) => number;
    /**
     * This run of the host for one person: revisions count from zero in each. Counts are per person,
     * so a browser whose next session is someone else's must not take their numbers for its own.
     */
    readonly bootFor: (personId: AvalonPersonId) => string;
    /**
     * A count under `key` that moves each time `view` differs from the last one told, kept for the
     * run so a viewer's reconnect reads the same number when nothing they see moved. Null moves it.
     */
    readonly counted: (key: string, view: string | null) => number;
    readonly lastCount: (key: string) => number | undefined;
  }
>()("t3/avalon/chat/AvalonRefreshHub") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const revisions = new Map<AvalonOrgId, AvalonRevisions>();
  const signals = settledSignals<AvalonOrgId>(AVALON_REFRESH_SETTLE);
  const touched = new WeakMap<object, Set<string>>();
  const boot = `${(yield* Clock.currentTimeMillis).toString(36)}-${(yield* Random.nextIntBetween(0, 2 ** 30)).toString(36).padStart(6, "0")}`;
  const views = new Map<string, { view: string | null; count: number }>();
  yield* Effect.addFinalizer(() => signals.shutdown);
  const current = (orgId: AvalonOrgId) => revisions.get(orgId) ?? NONE;
  const bump = (orgId: AvalonOrgId, topic: AvalonRefreshTopic) =>
    Effect.suspend(() => {
      const now = current(orgId);
      revisions.set(orgId, { ...now, [topic]: now[topic] + 1 });
      return signals.publish(orgId);
    });

  const touch = Effect.fn("AvalonRefreshHub.touch")(function* (
    orgId: AvalonOrgId,
    topic: AvalonRefreshTopic,
  ) {
    const transaction = yield* Effect.serviceOption(sql.transactionService);
    if (Option.isSome(transaction)) {
      const key = `${orgId}:${topic}`;
      const seen = touched.get(transaction.value) ?? new Set<string>();
      if (seen.has(key)) return;
      seen.add(key);
      touched.set(transaction.value, seen);
    }
    yield* sql.afterCommit(bump(orgId, topic));
  });
  const hub = AvalonRefreshHub.of({
    bootFor: (personId) =>
      NodeCrypto.createHash("sha256")
        .update(`${boot}\0${personId}`)
        .digest("base64url")
        .slice(0, 8),
    stopRevision: (orgId) => current(orgId).stop,
    lastCount: (key) => views.get(key)?.count,
    counted: (key, view) => {
      const held = views.get(key);
      if (held === undefined) {
        views.set(key, { view, count: 0 });
        return 0;
      }
      if (view === null || view !== held.view) {
        held.view = view;
        held.count += 1;
      }
      return held.count;
    },
    changes: (orgId) =>
      Stream.unwrap(
        Effect.gen(function* () {
          const next = yield* signals.subscribe(orgId);
          return Stream.concat(Stream.succeed(undefined), Stream.fromEffectRepeat(next)).pipe(
            Stream.map(() => current(orgId)),
          );
        }),
      ),
  });
  return Context.make(AvalonRefreshHub, hub).pipe(Context.add(AvalonRefreshObserver, { touch }));
});

export const layer = Layer.effectContext(make);
