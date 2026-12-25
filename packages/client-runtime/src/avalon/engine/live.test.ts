import {
  EnvironmentId,
  AvalonOrgId,
  type AvalonEngineLiveEvent,
  type AvalonEngineLiveSubscribeInput,
  type AvalonEnginePageView,
} from "@t3tools/contracts";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as TestClock from "effect/testing/TestClock";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";

import {
  AVAILABLE_CONNECTION_STATE,
  PrimaryConnectionTarget,
  type PreparedConnection,
  type SupervisorConnectionState,
} from "../../connection/model.ts";
import * as EnvironmentRegistry from "../../connection/registry.ts";
import * as EnvironmentSupervisor from "../../connection/supervisor.ts";
import type { WsRpcProtocolClient } from "../../rpc/protocol.ts";
import type * as RpcSession from "../../rpc/session.ts";
import { awaitAtomResult } from "../../state/runtime.ts";
import {
  avalonEngineSightLossWarning,
  avalonEngineSightSummary,
  makeAvalonEngineLivePages,
} from "./live.ts";
import { avalonOwnSaved, avalonOwnStarts } from "./own.ts";
import { AVALON_ENGINE_SAMPLES } from "./samples.testkit.ts";

const environmentId = EnvironmentId.make("live-host");
const orgId = AvalonOrgId.make("org-ambermill");
const connected: SupervisorConnectionState = {
  ...AVAILABLE_CONNECTION_STATE,
  desired: true,
  network: "online",
  phase: "connected",
  attempt: 1,
  generation: 1,
};

const makeLiveHost = Effect.fn("TestLiveHost.make")(function* () {
  const host = {
    seq: 10,
    reads: 0,
    shut: false,
    subscribed: [] as Array<AvalonEngineLiveSubscribeInput>,
  };
  const events = yield* Queue.unbounded<AvalonEngineLiveEvent>();
  const answers: Readonly<Record<string, (input: AvalonEngineLiveSubscribeInput) => unknown>> = {
    "avalon.engine.live": (input) => {
      host.subscribed.push(input);
      return Stream.fromQueue(events);
    },
  };
  const client = new Proxy({} as WsRpcProtocolClient, {
    get: (_target, tag: string) => (input: AvalonEngineLiveSubscribeInput) =>
      answers[tag]?.(input) ?? Effect.never,
  });
  const session = (): RpcSession.RpcSession => ({
    client,
    initialConfig: Effect.never,
    subscribeServerConfig: () => Stream.never,
    ready: Effect.void,
    probe: Effect.void,
    inboundFrames: Effect.succeed(0),
    awaitingReply: Effect.succeed(false),
    closed: Effect.never,
  });
  const sessions = yield* SubscriptionRef.make(Option.some(session()));
  const supervisor = EnvironmentSupervisor.EnvironmentSupervisor.of({
    target: new PrimaryConnectionTarget({
      environmentId,
      label: "Ambermill host",
      httpBaseUrl: "https://host.example.test",
      wsBaseUrl: "wss://host.example.test",
    }),
    state: yield* SubscriptionRef.make(connected),
    session: sessions,
    prepared: yield* SubscriptionRef.make(Option.none<PreparedConnection>()),
    connect: Effect.void,
    disconnect: Effect.void,
    retryNow: Effect.void,
  } satisfies EnvironmentSupervisor.EnvironmentSupervisor["Service"]);
  const service = {
    run: (_id: EnvironmentId, effect: Effect.Effect<unknown, never, never>) =>
      Effect.provideService(effect, EnvironmentSupervisor.EnvironmentSupervisor, supervisor),
    followStream: (_id: EnvironmentId, stream: Stream.Stream<unknown, never, never>) =>
      Stream.provideService(stream, EnvironmentSupervisor.EnvironmentSupervisor, supervisor),
    stateChanges: () => SubscriptionRef.changes(supervisor.state),
  } as unknown as EnvironmentRegistry.EnvironmentRegistry["Service"];
  const registry = AtomRegistry.make();
  yield* Effect.addFinalizer(() => Effect.sync(() => registry.dispose()));
  return {
    host,
    registry,
    pages: makeAvalonEngineLivePages(
      Atom.runtime(Layer.succeed(EnvironmentRegistry.EnvironmentRegistry, service)),
      () =>
        Effect.suspend((): Effect.Effect<AvalonEnginePageView, string> => {
          host.reads += 1;
          return host.shut
            ? Effect.fail("not open to them")
            : Effect.succeed({ ...AVALON_ENGINE_SAMPLES.taskBoard, seq: host.seq });
        }),
    ),
    push: (event: AvalonEngineLiveEvent) => Queue.offer(events, event),
    reconnect: SubscriptionRef.set(sessions, Option.some(session())),
  };
});

describe("Space live client (E4, E13, E14)", () => {
  it.effect(
    "subscribes to the exact page, coalesces a burst into one refetch, and resumes with opaque cursor",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const { host, registry, pages, push, reconnect } = yield* makeLiveHost();
          const page = pages.page({
            environmentId,
            input: { orgId, space: "tasks", screen: "home", viewer: "dev" },
          });
          yield* AtomRegistry.mount(registry, page);
          const settle = Effect.gen(function* () {
            for (let i = 0; i < 6; i += 1) yield* Effect.yieldNow;
          });
          const shows = (seq: number) =>
            Effect.gen(function* () {
              yield* settle;
              yield* TestClock.adjust("200 millis");
              yield* settle;
              return yield* AtomRegistry.toStream(registry, page).pipe(
                Stream.filter((one) => AsyncResult.isSuccess(one) && one.value.seq === seq),
                Stream.runHead,
              );
            });

          yield* shows(10);
          expect(host.reads).toBe(1);
          // It listens from the change its page was drawn at, so nothing slips in between.
          const listens = () => host.subscribed.filter((one) => one.space !== undefined);
          expect(listens()[0]).toEqual({ orgId, space: "tasks", screen: "home", seq: 10 });

          // `ready` updates the opaque cursor without triggering a redundant refetch.
          yield* push({ _tag: "ready", cursor: "v1.opaque-a" });
          yield* settle;
          yield* TestClock.adjust("200 millis");
          yield* settle;
          expect(host.reads).toBe(1);

          // Even if the same record was edited here on a different host, it waits for the burst.
          avalonOwnStarts({ environmentId: EnvironmentId.make("other"), orgId }, [
            { do: "reverse", id: "tasks:1" },
          ]);
          avalonOwnSaved(
            registry,
            { environmentId: EnvironmentId.make("other"), orgId },
            {
              seq: 11,
              wrote: [{ id: "tasks:2" }],
            },
          );
          // A burst of 5 visible changes triggers ONE page refetch.
          host.seq = 15;
          for (let i = 1; i <= 5; i += 1) {
            yield* push({
              _tag: "changed",
              cursor: `v1.opaque-${i}`,
              kinds: ["tasks"],
              records: [`tasks:${i}`],
              definition: false,
            });
          }
          yield* shows(15);
          expect(host.reads).toBe(2);

          // Reconnect passes the last opaque cursor so nothing visible is missed.
          yield* reconnect;
          yield* settle;
          host.seq = 16;
          yield* push({
            _tag: "changed",
            cursor: "v1.opaque-6",
            kinds: ["tasks"],
            records: ["tasks:6"],
            definition: false,
          });
          yield* shows(16);
          expect(listens()[1]).toEqual({
            orgId,
            space: "tasks",
            screen: "home",
            after: "v1.opaque-5",
          });
          expect(host.reads).toBe(3);

          // News of a change made here is read without the wait that gathers everybody else's.
          avalonOwnStarts({ environmentId, orgId }, [{ do: "reverse", id: "tasks:7" }]);
          yield* push({
            _tag: "changed",
            cursor: "v1.opaque-7",
            kinds: ["tasks"],
            records: ["tasks:7"],
            definition: false,
          });
          yield* settle;
          expect(host.reads).toBe(4);
        }),
      ),
  );

  it.effect("a prefetched record keeps its original read time on open and reconnect", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { host, registry, pages, reconnect } = yield* makeLiveHost();
        const input = { orgId, space: "tasks", record: "tasks:1", viewer: "dev" };
        const page = pages.page({ environmentId, input });
        const first = yield* awaitAtomResult(registry, page);
        expect(first.readAt).toBeTypeOf("number");
        expect(host.reads).toBe(1);
        yield* TestClock.adjust("200 millis");
        yield* AtomRegistry.mount(registry, pages.page({ environmentId, input }));
        const opened = yield* AtomRegistry.getResult(registry, page);
        expect(opened.readAt).toBe(first.readAt);
        expect(host.reads, "opening reuses the read").toBe(1);
        yield* reconnect;
        yield* TestClock.adjust("200 millis");
        const held = yield* AtomRegistry.getResult(registry, page);
        expect(held.readAt).toBe(first.readAt);
        expect(host.reads).toBe(1);
      }),
    ),
  );

  it.effect("a page that wasn't open to them opens by itself once a role lets them in", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { host, registry, pages, push } = yield* makeLiveHost();
        host.shut = true;
        const page = pages.page({
          environmentId,
          input: { orgId, space: "tasks", screen: "home", viewer: "dev" },
        });
        yield* AtomRegistry.mount(registry, page);
        const settle = Effect.gen(function* () {
          for (let i = 0; i < 6; i += 1) yield* Effect.yieldNow;
          yield* TestClock.adjust("200 millis");
          for (let i = 0; i < 6; i += 1) yield* Effect.yieldNow;
        });
        yield* settle;
        expect(AsyncResult.isFailure(registry.get(page))).toBe(true);
        host.shut = false;
        yield* push({
          _tag: "changed",
          cursor: "v1.opaque-1",
          kinds: [],
          records: [],
          definition: true,
        });
        yield* settle;
        yield* AtomRegistry.toStream(registry, page).pipe(
          Stream.filter(AsyncResult.isSuccess),
          Stream.runHead,
        );
        yield* settle;
        expect(host.reads, "read once refused and once let in").toBe(2);
      }),
    ),
  );

  it("formats plain-English sight summary and sight-loss warnings", () => {
    expect(
      avalonEngineSightSummary([
        { id: "rhea", name: "Rhea", self: true, owner: true, why: "Owner" },
      ]),
    ).toBe("Only you");
    expect(
      avalonEngineSightSummary([
        { id: "rhea", name: "Rhea", self: true, owner: true, why: "Owner" },
        { id: "dev", name: "Dev", self: false, owner: false, why: "Named as Owner" },
      ]),
    ).toBe("You and Dev");

    expect(avalonEngineSightLossWarning([])).toBeNull();
    expect(
      avalonEngineSightLossWarning([
        {
          personId: "dev",
          name: "Dev",
          self: false,
          recordId: "tasks:1",
          recordTitle: "Build the API",
          kind: "tasks",
          why: "Named as Owner",
        },
        {
          personId: "nita",
          name: "Nita",
          self: false,
          recordId: "tasks:1",
          recordTitle: "Build the API",
          kind: "tasks",
          why: "On its Project",
          alsoCount: 2,
        },
      ]),
    ).toBe("Dev and Nita will no longer see Build the API and 2 linked records.");
  });
});
