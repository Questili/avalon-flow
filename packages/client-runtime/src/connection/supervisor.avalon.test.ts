import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Random from "effect/Random";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as TestClock from "effect/testing/TestClock";

import { BearerConnectionProfile, type ConnectionCatalogEntry } from "./catalog.ts";
import * as Connectivity from "./connectivity.ts";
import * as ConnectionDriver from "./driver.ts";
import {
  BearerConnectionTarget,
  ConnectionBlockedError,
  PrimaryConnectionTarget,
  RelayConnectionTarget,
} from "./model.ts";
import type { SupervisorConnectionState } from "./model.ts";
import * as EnvironmentSupervisor from "./supervisor.ts";
import * as ConnectionWakeups from "./wakeups.ts";

const environmentId = EnvironmentId.make("environment-studio");
const PAIRED = "bearer:environment-studio:https://studio.example.test";
// A phone's saved pairing: one route, one credential.
const SAVED: ConnectionCatalogEntry = {
  target: new BearerConnectionTarget({ environmentId, label: "Studio Mac", connectionId: PAIRED }),
  profile: Option.some(
    new BearerConnectionProfile({
      connectionId: PAIRED,
      environmentId,
      label: "Studio Mac",
      httpBaseUrl: "https://studio.example.test",
      wsBaseUrl: "wss://studio.example.test",
    }),
  ),
  enabled: true,
};
// The same pairing with T3 Connect as a second way in.
const WITH_CONNECT: ConnectionCatalogEntry = {
  ...SAVED,
  alternateRoutes: [
    {
      target: new RelayConnectionTarget({ environmentId, label: "Studio Mac" }),
      profile: Option.none(),
    },
  ],
};
// The desktop app's own host, which signs itself in again.
const OWN_HOST: ConnectionCatalogEntry = {
  target: new PrimaryConnectionTarget({
    environmentId,
    label: "Studio Mac",
    httpBaseUrl: "https://studio.example.test",
    wsBaseUrl: "wss://studio.example.test",
  }),
  profile: Option.none(),
  enabled: true,
};

// What the host's refusal of an expired or revoked session turns into.
const refusedSession = new ConnectionBlockedError({
  reason: "authentication",
  detail: "The environment credential is invalid.",
  hop: "server",
  sessionCredentialRejected: true,
});

const until = (
  state: SubscriptionRef.SubscriptionRef<SupervisorConnectionState>,
  predicate: (value: SupervisorConnectionState) => boolean,
) => SubscriptionRef.changes(state).pipe(Stream.filter(predicate), Stream.runHead, Effect.asVoid);

/** Refuses every attempt, then offers coming to the front and network changes for an hour. */
const refusedThroughWakeups = Effect.fn(function* (entry: ConnectionCatalogEntry) {
  const attempts = yield* Queue.unbounded<number>();
  let count = 0;
  const blocked = yield* Deferred.make<void>();
  const offered = yield* Deferred.make<void>();
  const wakeups = Stream.fromEffect(Deferred.await(blocked)).pipe(
    Stream.flatMap(() =>
      Stream.make<ReadonlyArray<ConnectionWakeups.ConnectionWakeup>>(
        "application-active",
        "application-active-long",
        "network-changed",
        "application-focused",
      ),
    ),
    Stream.concat(Stream.fromEffect(Deferred.succeed(offered, undefined)).pipe(Stream.drain)),
    Stream.concat(Stream.never),
  );
  const supervisor = yield* EnvironmentSupervisor.make(entry, { initiallyDesired: true }).pipe(
    Effect.provide(
      Layer.mergeAll(
        Layer.succeed(Random.Random, {
          nextDoubleUnsafe: () => 1 - Number.EPSILON,
          nextIntUnsafe: () => 0,
        }),
        Layer.succeed(
          Connectivity.Connectivity,
          Connectivity.Connectivity.of({
            status: Effect.succeed("online"),
            changes: Stream.never,
          }),
        ),
        Layer.succeed(
          ConnectionWakeups.ConnectionWakeups,
          ConnectionWakeups.ConnectionWakeups.of({ changes: wakeups }),
        ),
        Layer.succeed(
          ConnectionDriver.ConnectionDriver,
          ConnectionDriver.ConnectionDriver.of({
            connect: () =>
              Queue.offer(attempts, ++count).pipe(Effect.andThen(Effect.fail(refusedSession))),
            preflight: () => Effect.succeed("unchecked"),
            checkHost: () => Effect.succeed("unchecked"),
          }),
        ),
      ),
    ),
  );
  expect(yield* Queue.take(attempts)).toBe(1);
  yield* until(supervisor.state, (state) => state.phase === "blocked");
  const failure = (yield* SubscriptionRef.get(supervisor.state)).lastFailure;
  const shownAsSignedOut =
    failure?._tag === "ConnectionBlockedError" && failure.sessionCredentialRejected === true;
  yield* Deferred.succeed(blocked, undefined);
  yield* Deferred.await(offered);
  yield* TestClock.adjust("1 hour");
  return { supervisor, attempts, count: () => count, shownAsSignedOut };
});

describe("a host that refused this device's session", () => {
  it.effect("tries the dead session again only when asked, not on every wakeup", () =>
    Effect.gen(function* () {
      const refused = yield* refusedThroughWakeups(SAVED);
      expect(refused.count()).toBe(1);
      expect(refused.shownAsSignedOut).toBe(true);
      expect((yield* SubscriptionRef.get(refused.supervisor.state)).phase).toBe("blocked");

      // A person's Try again still tries, once.
      yield* refused.supervisor.retryNow;
      expect(yield* Queue.take(refused.attempts)).toBe(2);
    }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect("keeps trying on wakeups while another route could still get in", () =>
    Effect.gen(function* () {
      for (const entry of [WITH_CONNECT, OWN_HOST]) {
        const refused = yield* refusedThroughWakeups(entry);
        expect(refused.count()).toBeGreaterThan(1);
        // Not shown as signed out: T3 Connect, or the desktop's own sign-in, may still work.
        expect(refused.shownAsSignedOut).toBe(false);
      }
    }).pipe(Effect.provide(TestClock.layer())),
  );
});
