import { describe, expect, it, vi } from "@effect/vitest";

import {
  EnvironmentId,
  AvalonOrgId,
  type AvalonSpaceInput,
  type AvalonMoneySubscribeInput,
} from "@t3tools/contracts";

import * as Deferred from "effect/Deferred";

import * as Effect from "effect/Effect";

import * as Layer from "effect/Layer";

import * as Option from "effect/Option";

import * as Stream from "effect/Stream";

import * as SubscriptionRef from "effect/SubscriptionRef";

import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";

import {
  AVAILABLE_CONNECTION_STATE,
  PrimaryConnectionTarget,
  type PreparedConnection,
  type SupervisorConnectionState,
} from "../connection/model.ts";

import * as EnvironmentRegistry from "../connection/registry.ts";

import * as EnvironmentSupervisor from "../connection/supervisor.ts";

import type * as RpcSession from "../rpc/session.ts";

import { makeAvalonClient } from "../avalon/avalonClient.ts";
import { makeAvalonScreenReads } from "../avalon/avalonScreenReads.ts";
import type { QueryPersistence } from "./queryPersistence.ts";

import {
  createEnvironmentQueryAtomFamily,
  createEnvironmentSubscriptionAtomFamily,
  type QueryAnswerHandler,
} from "./runtime.ts";

const QUERY_ENVIRONMENT = new PrimaryConnectionTarget({
  environmentId: EnvironmentId.make("query-environment"),
  label: "Query environment",
  httpBaseUrl: "https://query.example.test",
  wsBaseUrl: "wss://query.example.test",
});

const QUERY_RPC_SESSION = {} as RpcSession.RpcSession;

function queryConnectionState(
  overrides: Partial<SupervisorConnectionState> = {},
): SupervisorConnectionState {
  return {
    ...AVAILABLE_CONNECTION_STATE,
    desired: true,
    network: "online",
    phase: "connected",
    attempt: 1,
    generation: 1,
    ...overrides,
  };
}

const makeEnvironmentQueryHarness = Effect.fn("TestEnvironmentQuery.makeHarness")(function* <A, E>(
  execute: Effect.Effect<A, E>,
  {
    refreshTrigger,
    idleTtlMs,
    persistence,
    initialState,
    rpcSession,
    isFinal,
    onAnswer,
    keepAcrossSessions,
  }: {
    readonly keepAcrossSessions?: boolean;
    readonly refreshTrigger?: Atom.Atom<unknown>;
    readonly onAnswer?: QueryAnswerHandler<undefined, A>;
    readonly isFinal?: (value: A) => boolean;
    readonly idleTtlMs?: number;
    readonly persistence?: QueryPersistence<A>;
    readonly initialState?: SupervisorConnectionState;
    readonly rpcSession?: RpcSession.RpcSession;
  } = {},
) {
  const supervisorState = yield* SubscriptionRef.make(initialState ?? queryConnectionState());
  const supervisorSession = yield* SubscriptionRef.make(
    Option.some(rpcSession ?? QUERY_RPC_SESSION),
  );
  const streamGeneration = yield* SubscriptionRef.make(0);
  const makeSupervisor = Effect.fn("TestEnvironmentQuery.makeSupervisor")(function* () {
    return EnvironmentSupervisor.EnvironmentSupervisor.of({
      target: QUERY_ENVIRONMENT,
      state: supervisorState,
      session: supervisorSession,
      prepared: yield* SubscriptionRef.make<Option.Option<PreparedConnection>>(Option.none()),
      connect: Effect.void,
      disconnect: Effect.void,
      retryNow: Effect.void,
    } satisfies EnvironmentSupervisor.EnvironmentSupervisor["Service"]);
  });
  let supervisor = yield* makeSupervisor();
  /** The registry forgets the environment and installs a new supervisor, as a re-pairing does. */
  const replaceSupervisor = Effect.fn("TestEnvironmentQuery.replaceSupervisor")(function* () {
    supervisor = yield* makeSupervisor();
    yield* SubscriptionRef.update(streamGeneration, (generation) => generation + 1);
  });
  const run: EnvironmentRegistry.EnvironmentRegistry["Service"]["run"] = (_environmentId, effect) =>
    Effect.provideService(effect, EnvironmentSupervisor.EnvironmentSupervisor, supervisor);
  const followStream: EnvironmentRegistry.EnvironmentRegistry["Service"]["followStream"] = (
    _environmentId,
    stream,
  ) =>
    SubscriptionRef.changes(streamGeneration).pipe(
      Stream.switchMap(() =>
        Stream.provideService(stream, EnvironmentSupervisor.EnvironmentSupervisor, supervisor),
      ),
    );
  const environmentRegistry = EnvironmentRegistry.EnvironmentRegistry.of({
    run,
    followStream,
    stateChanges: () => SubscriptionRef.changes(supervisorState),
  } as unknown as EnvironmentRegistry.EnvironmentRegistry["Service"]);
  const runtime = Atom.runtime(
    Layer.succeed(EnvironmentRegistry.EnvironmentRegistry, environmentRegistry),
  );
  const family = createEnvironmentQueryAtomFamily(runtime, {
    label: "test.environment-query",
    staleTimeMs: 60_000,
    ...(persistence === undefined ? {} : { persistence }),
    execute: () => execute,
    ...(refreshTrigger === undefined ? {} : { refreshTrigger: () => refreshTrigger }),
    ...(idleTtlMs === undefined ? {} : { idleTtlMs }),
    ...(isFinal === undefined ? {} : { isFinal }),
    ...(onAnswer === undefined ? {} : { onAnswer }),
    ...(keepAcrossSessions === undefined ? {} : { keepAcrossSessions }),
  });

  return {
    runtime,
    family,
    atom: family({ environmentId: QUERY_ENVIRONMENT.environmentId, input: undefined }),
    supervisorSession,
    supervisorState,
    streamGeneration,
    replaceSupervisor,
  };
});

/**
 * `getResult` resumes from inside the query's listener, so it only unsubscribes
 * once the reader yields.
 */
const readEnvironmentQuery = <A, E>(
  registry: AtomRegistry.AtomRegistry,
  atom: Atom.Atom<AsyncResult.AsyncResult<A, E>>,
) =>
  AtomRegistry.getResult(registry, atom, { suspendOnWaiting: true }).pipe(
    Effect.tap(() => Effect.yieldNow),
  );

const mountEnvironmentQuery = Effect.fn("TestEnvironmentQuery.mount")(function* <A>(
  atom: Atom.Atom<A>,
) {
  const registry = AtomRegistry.make();
  const unmount = registry.mount(atom);
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      unmount();
      registry.dispose();
    }),
  );
  return registry;
});

describe("environment query lifecycle", () => {
  it.effect(
    "a query kept across sessions reads again on a reconnect only when a read is owed",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          let executions = 0;
          const trigger = Atom.make(0).pipe(Atom.keepAlive);
          const harness = yield* makeEnvironmentQueryHarness(
            Effect.sync(() => (executions += 1)),
            { refreshTrigger: trigger, keepAcrossSessions: true },
          );
          const registry = yield* mountEnvironmentQuery(harness.atom);
          const read = readEnvironmentQuery(registry, harness.atom);
          const reconnect = (generation: number) =>
            Effect.gen(function* () {
              yield* SubscriptionRef.set(
                harness.supervisorState,
                queryConnectionState({ phase: "connecting", stage: "opening" }),
              );
              yield* Effect.yieldNow;
              yield* SubscriptionRef.set(
                harness.supervisorSession,
                Option.some({ ...QUERY_RPC_SESSION }),
              );
              yield* SubscriptionRef.set(
                harness.supervisorState,
                queryConnectionState({ generation }),
              );
              yield* Effect.yieldNow;
            });

          expect(yield* read).toBe(1);
          yield* reconnect(2);
          expect(yield* read).toBe(1);
          expect(executions).toBe(1);

          // The trigger moves while the connection is down: the read waits for the next session.
          yield* SubscriptionRef.set(
            harness.supervisorState,
            queryConnectionState({ phase: "connecting", stage: "opening" }),
          );
          yield* Effect.yieldNow;
          registry.set(trigger, 1);
          yield* Effect.yieldNow;
          expect(executions).toBe(1);
          yield* SubscriptionRef.set(
            harness.supervisorSession,
            Option.some({ ...QUERY_RPC_SESSION }),
          );
          yield* SubscriptionRef.set(
            harness.supervisorState,
            queryConnectionState({ generation: 3 }),
          );
          expect(yield* read).toBe(2);
        }),
      ),
  );

  it.effect(
    "a query kept across sessions holds nothing from before the registry installed a new supervisor",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          let executions = 0;
          const gate = yield* Deferred.make<void>();
          const trigger = Atom.make(0).pipe(Atom.keepAlive);
          const harness = yield* makeEnvironmentQueryHarness(
            Effect.suspend(() => {
              executions += 1;
              return executions === 1 ? Effect.succeed(1) : Deferred.await(gate).pipe(Effect.as(2));
            }),
            { refreshTrigger: trigger, keepAcrossSessions: true },
          );
          const registry = yield* mountEnvironmentQuery(harness.atom);
          expect(yield* readEnvironmentQuery(registry, harness.atom)).toBe(1);

          // A reconnect on the same supervisor (server restart, network back) keeps the answer.
          yield* SubscriptionRef.set(
            harness.supervisorState,
            queryConnectionState({ phase: "connecting", stage: "opening" }),
          );
          yield* Effect.yieldNow;
          yield* SubscriptionRef.set(
            harness.supervisorSession,
            Option.some({ ...QUERY_RPC_SESSION }),
          );
          yield* SubscriptionRef.set(
            harness.supervisorState,
            queryConnectionState({ generation: 2 }),
          );
          yield* Effect.yieldNow;
          expect(executions).toBe(1);
          expect(Option.getOrNull(AsyncResult.value(registry.get(harness.atom)))).toBe(1);

          // Signed out and someone else paired on the same host: the first person's answer is gone
          // at once, not shown while the second person's is read.
          yield* harness.replaceSupervisor();
          yield* Effect.yieldNow;
          expect(executions).toBe(2);
          expect(Option.isNone(AsyncResult.value(registry.get(harness.atom)))).toBe(true);
          yield* Deferred.succeed(gate, undefined);
          expect(yield* readEnvironmentQuery(registry, harness.atom)).toBe(2);
        }),
      ),
  );

  it.effect("a subscription refused under one registration starts over under the next", () =>
    Effect.scoped(
      Effect.gen(function* () {
        let subscriptions = 0;
        const harness = yield* makeEnvironmentQueryHarness(Effect.void);
        const family = createEnvironmentSubscriptionAtomFamily(harness.runtime, {
          label: "test.registration-subscription",
          subscribe: () =>
            Stream.suspend(() => {
              subscriptions += 1;
              return subscriptions === 1
                ? Stream.fail(new Error("Refused for this person."))
                : Stream.make(subscriptions);
            }),
        });
        const atom = family({ environmentId: QUERY_ENVIRONMENT.environmentId, input: undefined });
        const registry = yield* mountEnvironmentQuery(atom);
        yield* Effect.yieldNow;
        expect(registry.get(atom)._tag).toBe("Failure");

        // Signed out and the owner paired on the same host: their stream, not the refusal.
        yield* harness.replaceSupervisor();
        yield* Effect.yieldNow;
        expect(Option.getOrNull(AsyncResult.value(registry.get(atom)))).toBe(2);
      }),
    ),
  );
});

describe("Space and Money subscriptions", () => {
  it.effect("keeps only the current Space live, without borrowing another viewer’s answer", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const active = new Set<string>();
        const rpcSession = {
          client: {
            "avalon.spaces.subscribe": ({ space }: AvalonSpaceInput) =>
              Stream.unwrap(
                Effect.acquireRelease(
                  Effect.sync(() => active.add(space)),
                  () =>
                    Effect.sync(() => {
                      active.delete(space);
                    }),
                ).pipe(
                  Effect.as(Stream.succeed({ space, rev: 1 }).pipe(Stream.concat(Stream.never))),
                ),
              ),
          },
        } as unknown as RpcSession.RpcSession;
        const { runtime } = yield* makeEnvironmentQueryHarness(Effect.void, { rpcSession });
        const registry = AtomRegistry.make();
        yield* Effect.addFinalizer(() => Effect.sync(() => registry.dispose()));
        const { avalonClient } = makeAvalonClient(runtime, registry);
        const read = (space: string, viewer = "a", visible = true) =>
          avalonClient.spaceLive(
            {
              environmentId: QUERY_ENVIRONMENT.environmentId,
              input: { orgId: AvalonOrgId.make("org"), space, homeOnly: true },
            },
            { viewer, active: visible },
          );
        let close = () => {};
        for (let i = 0; i < 20; i++) {
          close();
          const id = "saved-" + i;
          const atom = read(id);
          close = registry.mount(atom);
          const value = yield* AtomRegistry.getResult(registry, atom, { suspendOnWaiting: false });
          expect(value.space).toBe(id);
          yield* Effect.yieldNow;
          expect([...active]).toEqual([id]);
        }
        expect(registry.get(read("saved-19", "b"))._tag).toBe("Initial");
        close();
        yield* Effect.yieldNow;
        expect(active.size).toBe(0);
        expect(registry.get(read("saved-0"))).toMatchObject({
          _tag: "Success",
          value: { space: "saved-0" },
        });
      }),
    ),
  );

  it.effect(
    "shares one Money stream across summary and page parts and releases after its idle grace",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
          yield* Effect.addFinalizer(() => Effect.sync(() => vi.useRealTimers()));
          const active = new Set<AvalonMoneySubscribeInput>();
          const openedParts: Array<ReadonlyArray<string>> = [];
          let opened = 0;
          const rpcSession = {
            client: {
              "avalon.money.subscribe": (input: AvalonMoneySubscribeInput) =>
                Stream.unwrap(
                  Effect.acquireRelease(
                    Effect.sync(() => {
                      opened += 1;
                      openedParts.push([...input.parts]);
                      active.add(input);
                    }),
                    () =>
                      Effect.sync(() => {
                        active.delete(input);
                      }),
                  ).pipe(
                    Effect.as(
                      Stream.succeed({
                        _tag: "snapshot",
                        hash: "a",
                        live: { summary: { open: 1 }, cash: { asOf: "today" }, budgets: {} },
                      }).pipe(Stream.concat(Stream.never)),
                    ),
                  ),
                ),
            },
          } as unknown as RpcSession.RpcSession;
          const { runtime } = yield* makeEnvironmentQueryHarness(Effect.void, { rpcSession });
          const registry = AtomRegistry.make({ timeoutResolution: 50 });
          yield* Effect.addFinalizer(() => Effect.sync(() => registry.dispose()));
          const { avalonClient } = makeAvalonClient(runtime, registry);
          const reads = makeAvalonScreenReads(avalonClient, registry);
          const target = {
            environmentId: QUERY_ENVIRONMENT.environmentId,
            orgId: AvalonOrgId.make("org"),
          };
          const scope = { viewer: "a", active: true };
          const summary = reads.moneyLive(target, "summary", true, true, scope)!.atom;
          const cash = reads.moneyLive(target, "cash", true, true, scope)!.atom;
          const budgets = reads.moneyLive(target, "budgets", true, true, scope)!.atom;
          // React's useSyncExternalStore reads snapshot before mounting; grace TTL avoids interrupting it.
          registry.get(summary);
          registry.get(cash);
          yield* Effect.yieldNow;
          const closeSummary = registry.mount(summary);
          const closeCash = registry.mount(cash);
          const closeBudgets = registry.mount(budgets);
          yield* Effect.yieldNow;
          expect(AsyncResult.getOrThrow(registry.get(cash))).toEqual({ asOf: "today" });
          expect(AsyncResult.getOrThrow(registry.get(summary))).toEqual({ open: 1 });
          expect(opened).toBe(1);
          expect(openedParts[0]).toHaveLength(7);
          expect(active.size).toBe(1);
          // Home's summary-only read stays on the narrow `["summary"]` stream.
          const homeSummary = reads.moneyLive(target, "summary", true, true, scope, true)!.atom;
          const closeHomeSummary = registry.mount(homeSummary);
          yield* Effect.yieldNow;
          expect(AsyncResult.getOrThrow(registry.get(homeSummary))).toEqual({ open: 1 });
          expect(opened).toBe(2);
          expect(openedParts[1]).toEqual(["summary"]);
          closeHomeSummary();
          closeBudgets();
          closeSummary();
          yield* Effect.yieldNow;
          expect(active.size).toBe(2);
          const paused = registry.mount(
            reads.moneyLive(target, "cash", true, true, { ...scope, active: false })!.atom,
          );
          closeCash();
          yield* Effect.yieldNow;
          yield* Effect.sync(() => vi.advanceTimersByTime(1_200));
          yield* Effect.yieldNow;
          expect(active.size).toBe(0);
          expect(
            registry.get(
              reads.moneyLive(target, "cash", true, true, { viewer: "b", active: true })!.atom,
            )._tag,
          ).toBe("Initial");
          paused();
        }),
      ),
  );
});
