import {
  AuthKinChatScope,
  EnvironmentId,
  KinChatError,
  KinChatId,
  type KinUiSnapshot,
  type KinDealMoveInput,
  type KinSpaceShapeInput,
  KIN_CHAT_PROMISE_BATCH,
  KinMessageId,
  type KinChatPromisesInput,
  KinOrgId,
  KinRecordKey,
  KinWakeupId,
  type AuthSessionState,
  type KinWorkEvent,
  type KinOrgsListResult,
  type KinOwnerTimeZoneRead,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as TestClock from "effect/testing/TestClock";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { describe, expect, it } from "@effect/vitest";
import { vi } from "vite-plus/test";

import { kinSessionEnds } from "./kinSessionEnd.ts";
import { runKinCommand } from "./kinRunCommand.ts";
import {
  AVAILABLE_CONNECTION_STATE,
  PrimaryConnectionTarget,
  type PreparedConnection,
  type SupervisorConnectionState,
} from "../connection/model.ts";
import * as EnvironmentRegistry from "../connection/registry.ts";
import * as EnvironmentSupervisor from "../connection/supervisor.ts";
import type { WsRpcProtocolClient } from "../rpc/protocol.ts";
import type * as RpcSession from "../rpc/session.ts";
import { makeKinClient, type KinClientPlatform } from "./kinClient.ts";
import { createKinWorkItemWatch } from "./kinWorkChanges.ts";
import { createKinWorkPageWatch } from "./kinWorkForms.ts";
import { createKinWorkEpochAtom } from "./kinWorkStream.ts";
import { kinLatestStop } from "./react/kinStopPending.ts";
import { createKinOwnerTimeZoneSync } from "./kinTimeZone.ts";

vi.mock("../state/session.ts", () => ({
  createEnvironmentSessionAtoms: () => ({ sessionStateAtom: () => grantedSession }),
}));
const grantedSession = Atom.make<AsyncResult.AsyncResult<AuthSessionState, string>>(
  AsyncResult.success<AuthSessionState>({
    authenticated: true,
    auth: {
      policy: "remote-reachable",
      bootstrapMethods: [],
      sessionMethods: [],
      sessionCookieName: "test",
    },
    scopes: [AuthKinChatScope],
    permissions: [AuthKinChatScope],
  }),
);

const env = EnvironmentId.make("kin-host");
const org = KinOrgId.make("org-ambermill");
const otherOrg = KinOrgId.make("org-other");

class HostRefused extends Schema.TaggedError<HostRefused>()("HostRefused", {
  message: Schema.String,
}) {}
type Answers = Record<string, (input: never) => Effect.Effect<unknown, HostRefused | KinChatError>>;

const connected: SupervisorConnectionState = {
  ...AVAILABLE_CONNECTION_STATE,
  desired: true,
  network: "online",
  phase: "connected",
  attempt: 1,
  generation: 1,
};

/** A host that answers the named Kin methods and records every call; the rest never answer. */
const fakeHost = Effect.fn("TestKinHost.make")(function* (
  answers: Answers,
  environmentId = env,
  other?: EnvironmentSupervisor.EnvironmentSupervisor["Service"],
) {
  const calls: Array<{ readonly tag: string; readonly input: unknown }> = [];
  const client = new Proxy({} as WsRpcProtocolClient, {
    get: (_target, tag: string) => (input: never) => {
      calls.push({ tag, input });
      return answers[tag]?.(input) ?? Effect.never;
    },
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
  const supervisorSession = yield* SubscriptionRef.make(Option.some(session()));
  const supervisor = EnvironmentSupervisor.EnvironmentSupervisor.of({
    target: new PrimaryConnectionTarget({
      environmentId,
      label: "Ambermill host",
      httpBaseUrl: "https://host.example.test",
      wsBaseUrl: "wss://host.example.test",
    }),
    state: yield* SubscriptionRef.make(connected),
    session: supervisorSession,
    prepared: yield* SubscriptionRef.make(Option.none<PreparedConnection>()),
    connect: Effect.void,
    disconnect: Effect.void,
    retryNow: Effect.void,
  } satisfies EnvironmentSupervisor.EnvironmentSupervisor["Service"]);
  const route = (id: EnvironmentId) => (other?.target.environmentId === id ? other : supervisor);
  const registryService = {
    run: (id: EnvironmentId, effect: Effect.Effect<unknown, HostRefused, never>) =>
      Effect.provideService(effect, EnvironmentSupervisor.EnvironmentSupervisor, route(id)),
    followStream: (id: EnvironmentId, stream: Stream.Stream<unknown, HostRefused, never>) =>
      Stream.provideService(stream, EnvironmentSupervisor.EnvironmentSupervisor, route(id)),
    stateChanges: (id: EnvironmentId) => SubscriptionRef.changes(route(id).state),
  } as unknown as EnvironmentRegistry.EnvironmentRegistry["Service"];
  const runtime = Atom.runtime(
    Layer.succeed(EnvironmentRegistry.EnvironmentRegistry, registryService),
  );
  /** The socket dropped and came back: a new session on the same host. */
  const reconnect = SubscriptionRef.set(supervisorSession, Option.some(session()));
  const count = (tag: string) => calls.filter((call) => call.tag === tag).length;
  return { runtime, calls, count, reconnect, supervisor };
});

const setup = Effect.fn("TestKinHost.setup")(function* (
  answers: Answers,
  platform?: KinClientPlatform<never>,
  other?: EnvironmentSupervisor.EnvironmentSupervisor["Service"],
) {
  const host = yield* fakeHost(answers, env, other);
  const registry = AtomRegistry.make();
  yield* Effect.addFinalizer(() => Effect.sync(() => registry.dispose()));
  return { ...host, registry, ...makeKinClient(host.runtime, registry, platform) };
});

/** A read's settled answer, with the read kept mounted for the rest of the test. */
const settled = Effect.fn("TestKinHost.settled")(function* <A, E>(
  registry: AtomRegistry.AtomRegistry,
  atom: Atom.Atom<AsyncResult.AsyncResult<A, E>>,
) {
  yield* AtomRegistry.mount(registry, atom);
  return yield* AtomRegistry.getResult(registry, atom, { suspendOnWaiting: true }).pipe(
    Effect.exit,
  );
});

const directory: KinOrgsListResult = {
  orgs: [{ orgId: org, name: "Ambermill Studio", agents: [] }],
  me: [],
} as unknown as KinOrgsListResult;

describe("makeKinClient", () => {
  it.effect("drops live figure rows before a replacement session or role can answer", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const changed = yield* Queue.unbounded<{ people: number }>();
        const snapshots = yield* Queue.unbounded<KinUiSnapshot>();
        let access = "owner";
        const { kinClient, registry, reconnect } = yield* setup({
          "kin.refreshes.subscribe": () =>
            Stream.make({ people: 0 }).pipe(Stream.concat(Stream.fromQueue(changed))),
          "kin.access.me": () => Effect.succeed({ personId: "dev", access }),
          "kin.ui.subscribe": () => Stream.fromQueue(snapshots),
        } as unknown as Answers);
        const input = {
          orgId: org,
          chatId: KinChatId.make("group"),
          messageId: KinMessageId.make("msg"),
          figureId: "f_abcdefghij",
        };
        const view = kinClient.uiSubscribe({ environmentId: env, input });
        yield* AtomRegistry.mount(registry, view);
        const waitFor = (ready: boolean) =>
          AtomRegistry.toStream(registry, view).pipe(
            Stream.filter((value) => (value?._tag === "ready") === ready),
            Stream.runHead,
          );
        const ready: KinUiSnapshot = {
          _tag: "ready",
          figureId: input.figureId,
          title: "Reviews",
          revision: "owner",
          fallback: "Reviews",
          root: "total",
          nodes: [],
          state: [],
          data: [
            { _tag: "rows", id: "tasks", columns: ["title"], rows: [{ cells: ["Owner only"] }] },
          ],
        };
        yield* Queue.offer(snapshots, ready);
        yield* waitFor(true);
        yield* reconnect;
        yield* waitFor(false);
        expect(registry.get(view)).toBeUndefined();
        yield* Queue.offer(snapshots, ready);
        yield* waitFor(true);
        access = "member";
        yield* Queue.offer(changed, { people: 1 });
        yield* waitFor(false);
        expect(registry.get(view)).toBeUndefined();
        yield* Queue.offer(snapshots, { ...ready, revision: "member" });
        yield* waitFor(true);
        kinSessionEnds.chatScope(env, input.chatId).revoke();
        expect(registry.get(view)).toBeNull();
        const other = kinClient.uiSubscribe({
          environmentId: env,
          input: { ...input, chatId: KinChatId.make("other") },
        });
        yield* AtomRegistry.mount(registry, other);
        yield* Queue.offer(snapshots, { ...ready, revision: "other" });
        yield* AtomRegistry.toStream(registry, other).pipe(
          Stream.filter((value) => value?._tag === "ready"),
          Stream.runHead,
        );
        yield* Effect.promise(() => kinSessionEnds.end(env, "sign_out"));
        expect(registry.get(other)).toBeNull();
      }),
    ),
  );

  it.effect("batches inline promises per company and keeps each message’s own page", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const page = (messageId: KinMessageId) => ({
          promises: [],
          next: Number(messageId.split("-")[1]) + 1,
        });
        const refused = KinMessageId.make("refused-0");
        const refusal = new KinChatError({ reason: "not_allowed", message: "Not available." });
        const { kinClient, registry, count } = yield* setup({
          "kin.work.chatPromises": ({ orgId, messageId, additional }: KinChatPromisesInput) => {
            if (messageId === refused) return Effect.fail(refusal);
            return Effect.succeed({
              ...page(messageId!),
              ...(orgId === org ? { additional: additional?.map(page) } : {}),
            });
          },
        });
        const ids = Array.from({ length: 25 }, (_, i) => KinMessageId.make("message-" + i));
        const load = (orgId: KinOrgId, messages: readonly KinMessageId[]) =>
          Effect.forEach(
            messages,
            (messageId) =>
              settled(
                registry,
                kinClient.chatPromises({
                  environmentId: env,
                  input: { orgId, messageId, result: "open" },
                }),
              ),
            { concurrency: "unbounded" },
          );
        const older = ids.slice(0, 3);
        const expected = (messages: readonly KinMessageId[]) =>
          messages.map((id) => Exit.succeed(page(id)));
        expect(
          yield* Effect.all([load(org, ids), load(otherOrg, older)], { concurrency: "unbounded" }),
        ).toEqual([expected(ids), expected(older)]);
        expect(count("kin.work.chatPromises")).toBe(4);
        const large = Array.from({ length: KIN_CHAT_PROMISE_BATCH + 1 }, (_, i) =>
          KinMessageId.make("more-" + i),
        );
        expect(yield* load(org, large)).toEqual(expected(large));
        expect(count("kin.work.chatPromises")).toBe(6);

        const first = KinMessageId.make("legacy-1");
        const last = KinMessageId.make("legacy-3");
        const reads = yield* Effect.all(
          [load(org, [refused, first]), load(otherOrg, [first, refused, last])],
          { concurrency: "unbounded" },
        );
        expect(
          reads.map((group) =>
            group.map((exit) => (Exit.isFailure(exit) ? Cause.squash(exit.cause) : exit.value)),
          ),
        ).toEqual([
          [refusal, refusal],
          [page(first), refusal, page(last)],
        ]);
      }),
    ),
  );

  it.effect("loads task-picker projects even when Clients is refused", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const project = { key: KinRecordKey.make("P-1"), name: "Invented project" };
        const { kinClient, registry, calls } = yield* setup({
          "kin.work.parties": () =>
            Effect.fail(
              new KinChatError({
                reason: "not_allowed",
                message: "Clients is not available.",
              }),
            ),
          "kin.work.projects": (input: { readonly forTask?: true; readonly state?: string }) =>
            Effect.succeed({
              projects: input.forTask === true && input.state === undefined ? [project] : [],
            }),
        });
        const choice = (forTask?: true) =>
          kinClient.workChoices({
            environmentId: env,
            input: forTask === true ? { orgId: org, forTask } : { orgId: org },
          });
        expect(yield* settled(registry, choice(true))).toEqual(
          Exit.succeed({
            clients: [],
            projects: [project],
            doneProjects: [],
          }),
        );
        expect(
          calls.filter(({ tag }) => tag === "kin.work.projects").map(({ input }) => input),
        ).toEqual(
          expect.arrayContaining([
            { orgId: org, forTask: true, limit: 100 },
            { orgId: org, forTask: true, state: "done", limit: 100 },
          ]),
        );
        expect(Exit.isFailure(yield* settled(registry, choice()))).toBe(true);
      }),
    ),
  );

  it.effect(
    "isolates simultaneous moves by host and intent through the next edit and both deal caches",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const otherEnv = EnvironmentId.make("other-host");
          const key = KinRecordKey.make("DL-1");
          const gate = yield* Deferred.make<void>();
          const started = yield* Deferred.make<void>();
          const answers = (title: string) => {
            let deal = { key, title, stage: "new", rev: 1 };
            return {
              "kin.work.deal": () => Effect.succeed({ deal, seq: deal.rev }),
              "kin.work.moveDeal": (input: KinDealMoveInput) =>
                Effect.gen(function* () {
                  yield* Deferred.succeed(started, undefined);
                  yield* Deferred.await(gate);
                  if (input.rev !== deal.rev)
                    return yield* new KinChatError({ reason: "conflict", message: "Out of date." });
                  deal = {
                    ...deal,
                    stage: input.to._tag === "stage" ? input.to.stage : input.to._tag,
                    rev: deal.rev + 1,
                  };
                  return { deal };
                }),
            };
          };
          const other = yield* fakeHost(answers("Cedar"), otherEnv);
          const { kinClient, registry, count } = yield* setup(
            answers("River"),
            undefined,
            other.supervisor,
          );
          const page = (environmentId: EnvironmentId) =>
            kinClient.workDeal({ environmentId, input: { orgId: org, key } });
          const river = page(env);
          const cedar = page(otherEnv);
          yield* settled(registry, river);
          yield* settled(registry, cedar);
          const move = (environmentId: EnvironmentId, to: KinDealMoveInput["to"], rev = 1) =>
            kinClient.workDealMove.run(registry, {
              environmentId,
              input: { orgId: org, key, rev, to },
            });
          const start = (environmentId: EnvironmentId, to: KinDealMoveInput["to"]) =>
            Effect.forkChild(Effect.exit(move(environmentId, to)), { startImmediately: true });
          const first = yield* start(env, { _tag: "stage", stage: "quote" });
          yield* Deferred.await(started);
          const second = yield* start(otherEnv, { _tag: "stage", stage: "talks" });
          const different = yield* start(env, { _tag: "won" });
          const repeated = yield* start(env, { _tag: "stage", stage: "quote" });
          yield* Deferred.succeed(gate, undefined);
          const moved = yield* Fiber.join(first);
          expect(moved).toMatchObject({ value: { deal: { title: "River", stage: "quote" } } });
          expect(yield* Fiber.join(second)).toMatchObject({
            value: { deal: { title: "Cedar", stage: "talks" } },
          });
          const rejected = yield* Fiber.join(different);
          expect(Exit.isFailure(rejected) && Cause.squash(rejected.cause)).toMatchObject({
            reason: "conflict",
          });
          expect(yield* Fiber.join(repeated)).toEqual(moved);
          expect(count("kin.work.moveDeal")).toBe(1);
          expect(other.count("kin.work.moveDeal")).toBe(1);
          registry.refresh(river);
          registry.refresh(cedar);
          const a = yield* AtomRegistry.getResult(registry, river, { suspendOnWaiting: true });
          const b = yield* AtomRegistry.getResult(registry, cedar, { suspendOnWaiting: true });
          expect(a.deal).toMatchObject({ title: "River", stage: "quote", rev: 2 });
          expect(b.deal).toMatchObject({ title: "Cedar", stage: "talks", rev: 2 });
          // A stale write still reaches the right host, and its refusal releases the lane too.
          const stale = yield* Effect.exit(move(otherEnv, { _tag: "won" }));
          expect(Exit.isFailure(stale) && Cause.squash(stale.cause)).toMatchObject({
            reason: "conflict",
            message: "Out of date.",
          });
          expect((yield* move(otherEnv, { _tag: "won" }, b.deal.rev)).deal).toMatchObject({
            title: "Cedar",
            stage: "won",
            rev: 3,
          });
          registry.refresh(cedar);
          expect(
            (yield* AtomRegistry.getResult(registry, cedar, { suspendOnWaiting: true })).deal.rev,
          ).toBe(3);
          expect((yield* AtomRegistry.getResult(registry, river)).deal).toEqual(a.deal);
          expect(count("kin.work.moveDeal")).toBe(1);
        }),
      ),
  );

  it.effect("never reports a different layout edit as saved in an active Space", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const gate = yield* Deferred.make<void>();
        const started = yield* Deferred.make<void>();
        const { kinClient, registry, count } = yield* setup({
          "kin.spaces.shape": () =>
            Deferred.succeed(started, undefined).pipe(
              Effect.andThen(Deferred.await(gate)),
              Effect.as({ ok: true, rev: 8 }),
            ),
        });
        const shape = (input: KinSpaceShapeInput) =>
          Effect.forkChild(
            Effect.exit(kinClient.spaceShape.run(registry, { environmentId: env, input })),
            { startImmediately: true },
          );
        const base = { orgId: org, space: "tasks", rev: 7 };
        const first = yield* shape({ ...base, restore: 3 });
        yield* Deferred.await(started);
        const abandoned = yield* shape({ ...base, restore: 3 });
        yield* Fiber.interrupt(abandoned);
        // The original caller still owns the lane after a second screen stops waiting.
        const pause = yield* shape({ ...base, archive: true });
        const review = yield* shape({ ...base, restore: 2 });
        const undo = yield* shape({ ...base, undo: true });
        const duplicate = yield* shape({ restore: 3, ...base });
        yield* Deferred.succeed(gate, undefined);
        const activated = yield* Fiber.join(first);
        expect(activated).toEqual(Exit.succeed({ ok: true, rev: 8 }));
        expect(yield* Fiber.join(duplicate)).toEqual(activated);
        for (const other of [pause, review, undo]) {
          const rejected = yield* Fiber.join(other);
          expect(Exit.isFailure(rejected) && Cause.squash(rejected.cause)).toMatchObject({
            reason: "conflict",
          });
        }
        expect(count("kin.spaces.shape")).toBe(1);
      }),
    ),
  );

  it.effect("creates one agent per org and name in flight, whatever the domain says", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const gate = yield* Deferred.make<void>();
        const started = yield* Queue.unbounded<KinOrgId>();
        const { kinClient, registry, calls } = yield* setup({
          "kin.lead.create": (input: { readonly orgId: KinOrgId }) =>
            Queue.offer(started, input.orgId).pipe(
              Effect.andThen(Deferred.await(gate)),
              Effect.as({ outcome: "created" }),
            ),
        });
        const create = (orgId: KinOrgId, domain: string) =>
          Effect.promise(() =>
            runKinCommand(registry, kinClient.leadCreate, {
              environmentId: env,
              input: { orgId, name: "Finance", domain, charter: "Keeps the books." } as never,
            }),
          );
        // A double tap with the domain edited between the taps, and another company's create.
        const all = yield* Effect.forkChild(
          Effect.all(
            [create(org, "money"), create(org, "money and invoices"), create(otherOrg, "money")],
            { concurrency: "unbounded" },
          ),
        );
        const reached = [yield* Queue.take(started), yield* Queue.take(started)];
        yield* Deferred.succeed(gate, undefined);
        yield* Fiber.join(all);
        expect(reached.toSorted()).toEqual([org, otherOrg].toSorted());
        expect(calls.filter((call) => call.tag === "kin.lead.create")).toHaveLength(2);
      }),
    ),
  );

  it.effect(
    "asks the host to stop again when Stop is pressed past its window, first ask still out",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const gate = yield* Deferred.make<void>();
          const asked = yield* Queue.unbounded<void>();
          const { kinClient, registry, count } = yield* setup({
            "kin.lead.interrupt": () =>
              Queue.offer(asked, undefined).pipe(
                Effect.andThen(Deferred.await(gate)),
                Effect.as({ outcome: "interrupted" }),
              ),
          } as unknown as Answers);
          const stop = (again: boolean) =>
            Effect.forkChild(
              Effect.promise(() =>
                runKinCommand(
                  registry,
                  again ? kinClient.leadInterruptAgain : kinClient.leadInterrupt,
                  {
                    environmentId: env,
                    input: { orgId: org, wakeupId: KinWakeupId.make("wakeup-ada") },
                  },
                ),
              ),
            );
          // Rhea presses Stop; the host never answers, and 10 seconds later she presses it again.
          const first = yield* stop(false);
          yield* Queue.take(asked);
          const again = yield* stop(true);
          yield* Queue.take(asked);
          expect(count("kin.lead.interrupt")).toBe(2);
          yield* Deferred.succeed(gate, undefined);
          yield* Fiber.joinAll([first, again]);
        }),
      ),
  );

  it.effect("lets only the latest Stop press's answer say the Stop failed", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const gate = yield* Deferred.make<void>();
        const asked = yield* Queue.unbounded<void>();
        let calls = 0;
        const refused = Effect.fail(new HostRefused({ message: "not stopped" }));
        // The first ask is refused late, the second lands, the third is refused at once.
        const { kinClient, registry } = yield* setup({
          "kin.lead.interrupt": () =>
            Effect.suspend(() =>
              ++calls === 1
                ? Queue.offer(asked, undefined).pipe(
                    Effect.andThen(Deferred.await(gate)),
                    Effect.andThen(refused),
                  )
                : calls === 2
                  ? Effect.succeed({ outcome: "interrupted" })
                  : refused,
            ),
        } as unknown as Answers);
        const latest = kinLatestStop();
        const stop = (again: boolean) =>
          latest(
            "wakeup-ada",
            runKinCommand(registry, kinClient[again ? "leadInterruptAgain" : "leadInterrupt"], {
              environmentId: env,
              input: { orgId: org, wakeupId: KinWakeupId.make("wakeup-ada") },
            }).then((result) => result._tag === "Success"),
          );
        const first = yield* Effect.forkChild(Effect.promise(() => stop(false)));
        yield* Queue.take(asked);
        expect(yield* Effect.promise(() => stop(true))).toBe(true);
        yield* Deferred.succeed(gate, undefined);
        expect(yield* Fiber.join(first)).toBe(true);
        expect(yield* Effect.promise(() => stop(true))).toBe(false);
      }),
    ),
  );

  it.effect("refreshes the mounted Space list on a people change without reconnecting", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const changes = yield* Queue.unbounded<{ people: number }>();
        let money = false;
        const { kinClient, registry } = yield* setup({
          "kin.refreshes.subscribe": () =>
            Stream.make({ people: 0 }).pipe(Stream.concat(Stream.fromQueue(changes))),
          "kin.work.subscribe": () => Stream.never,
          "kin.access.me": () =>
            Effect.succeed({
              personId: "dev",
              access: "member",
              places: { clients: false, money, docs: true },
            }),
          "kin.spaces.list": () =>
            Effect.succeed({
              spaces: money
                ? [{ id: "money", name: "Money", dock: true, rev: 0, mine: false }]
                : [],
            }),
        } as unknown as Answers);
        const directory = kinClient.spacesList({ environmentId: env, input: { orgId: org } });
        expect(yield* settled(registry, directory)).toEqual(Exit.succeed({ spaces: [] }));
        money = true;
        yield* Queue.offer(changes, { people: 1 });
        const restored = yield* AtomRegistry.toStream(registry, directory).pipe(
          Stream.filter(AsyncResult.isSuccess),
          Stream.filter((result) => result.value.spaces.length > 0),
          Stream.runHead,
        );
        expect(Option.getOrThrow(restored).value.spaces.map((item) => item.id)).toEqual(["money"]);
      }),
    ),
  );

  it.effect("reads the agents' In hand lines again when a task in Work changes", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const asked = yield* Queue.unbounded<void>();
        const work = yield* Queue.unbounded<KinWorkEvent>();
        const { kinClient, registry } = yield* setup({
          "kin.leads.list": () => Queue.offer(asked, undefined).pipe(Effect.as({ leads: [] })),
          "kin.work.subscribe": () => Stream.fromQueue(work),
          "kin.work.summary": () =>
            Effect.succeed({
              seq: 2,
              asOf: "2026-11-19T05:00:01.000Z",
              open: 1,
              doing: 1,
              waiting: 0,
              late: 0,
              dueThisWeek: 0,
              owners: [],
            }),
        } as unknown as Answers);
        yield* settled(registry, kinClient.leads({ environmentId: env, input: { orgId: org } }));
        yield* Queue.take(asked);
        yield* Queue.offer(work, {
          _tag: "counts",
          seq: 1,
          asOf: "2026-11-19T05:00:00.000Z",
          open: 1,
          doing: 0,
          waiting: 1,
          late: 0,
          dueThisWeek: 0,
          whole: true,
          owners: [],
        });
        // W-2 moves from waiting on Rhea to doing on another screen (non-row event): no `leads` move is sent.
        yield* Queue.offer(work, { _tag: "changed", seq: 2, key: KinRecordKey.make("W-2") });
        yield* Effect.yieldNow;
        yield* TestClock.adjust("250 millis");
        yield* Queue.take(asked);
      }),
    ),
  );

  it.effect("reads Check-ins and Profile's Briefs again after either one saves", () =>
    Effect.scoped(
      Effect.gen(function* () {
        let at = "10:30";
        const { kinClient, registry, count, refreshKinBriefs } = yield* setup({
          "kin.checkIns.list": () => Effect.sync(() => ({ checkIns: [{ at }] })),
          "kin.briefs.list": () => Effect.sync(() => ({ briefs: [{ at }] })),
        } as unknown as Answers);
        const input = { environmentId: env, input: { orgId: org } };
        const both = Effect.all([
          settled(registry, kinClient.checkIns(input)),
          settled(registry, kinClient.briefs(input)),
        ]);
        yield* both;
        // Rhea saves 09:30 in Profile → Briefs, then opens Check-ins within the read's 30 seconds.
        at = "09:30";
        refreshKinBriefs(env, org);
        const [checkIns, briefs] = yield* both;
        expect([checkIns, briefs]).toEqual([
          Exit.succeed({ checkIns: [{ at: "09:30" }] }),
          Exit.succeed({ briefs: [{ at: "09:30" }] }),
        ]);
        expect([count("kin.checkIns.list"), count("kin.briefs.list")]).toEqual([2, 2]);
      }),
    ),
  );

  it.effect("hands each directory answer to the app's device cache", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const saved: Array<KinOrgsListResult> = [];
        const { kinClient, registry } = yield* setup(
          { "kin.orgs.list": () => Effect.succeed(directory) },
          { onOrgs: (_environmentId, result) => Effect.sync(() => saved.push(result)) },
        );
        yield* settled(registry, kinClient.orgs({ environmentId: env, input: {} }));
        expect(saved).toEqual([directory]);
      }),
    ),
  );

  it.effect("reads a private ask once for its line; one the host won't give stays a line", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const ask = { askId: "ask-14", chatId: "zoya-finance", widget: { widgetId: "w-14" } };
        const { kinClient, registry, count } = yield* setup({
          "kin.asks.get": (input: { readonly askId: string }) =>
            input.askId === "ask-14"
              ? Effect.succeed(ask)
              : Effect.fail(new KinChatError({ reason: "not_found", message: "Not found." })),
        } as Answers);
        // Any signed-in person may ask; the host decides whose ask it gives.
        yield* AtomRegistry.mount(registry, kinClient.asksGet.permissionAtom(env));
        expect(registry.get(kinClient.asksGet.permissionAtom(env))).toBe(true);
        const line = (askId: string) => kinClient.askCard({ environmentId: env, input: { askId } });
        expect(yield* settled(registry, line("ask-14"))).toEqual(
          Exit.succeed({ kind: "card", ask }),
        );
        yield* settled(registry, line("ask-14"));
        expect(count("kin.asks.get")).toBe(1);
        expect(yield* settled(registry, line("ask-15"))).toEqual(Exit.succeed({ kind: "line" }));
      }),
    ),
  );

  it.effect("hides an owner-level control until the host says who this is, and still asks", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { kinClient, registry, count } = yield* setup({
          "kin.agents.defaults.set": () => Effect.fail(new HostRefused({ message: "not allowed" })),
        });
        yield* AtomRegistry.mount(registry, kinClient.agentDefaultsSet.permissionAtom(env));
        expect(registry.get(kinClient.agentDefaultsSet.permissionAtom(env))).toBe(false);
        // The hidden control is a courtesy: a call still goes, and the host's answer is the answer.
        const outcome = yield* Effect.promise(() =>
          runKinCommand(registry, kinClient.agentDefaultsSet, {
            environmentId: env,
            input: { orgId: org } as never,
          }),
        );
        expect(count("kin.agents.defaults.set")).toBe(1);
        expect(AsyncResult.isFailure(outcome)).toBe(true);
      }),
    ),
  );
});

describe("createKinOwnerTimeZoneSync", () => {
  const device = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const zoneHost = (
    access: () => Effect.Effect<unknown, HostRefused>,
    stored: Omit<KinOwnerTimeZoneRead, "orgId"> = { timeZone: "Etc/GMT+13" },
  ) =>
    Effect.gen(function* () {
      const host = yield* fakeHost({
        "kin.access.me": access,
        "kin.triggers.getTimeZone": () => Effect.succeed({ orgId: org, ...stored }),
        "kin.triggers.setTimeZone": (input: { readonly timeZone: string }) =>
          Effect.succeed({ orgId: org, timeZone: input.timeZone }),
      });
      const registry = AtomRegistry.make();
      yield* Effect.addFinalizer(() => Effect.sync(() => registry.dispose()));
      const sync = createKinOwnerTimeZoneSync(host.runtime);
      const run = Effect.promise(async () => {
        await sync(registry, env, [org]);
      });
      const setTo = () =>
        host.calls.flatMap((call) =>
          call.tag === "kin.triggers.setTimeZone"
            ? [(call.input as { readonly timeZone: string }).timeZone]
            : [],
        );
      return { ...host, registry, sync, run, setTo };
    });

  it.effect("saves the owner's device zone even when it matches the host stand-in", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { run, setTo } = yield* zoneHost(() => Effect.succeed({ access: "owner" }), {
          timeZone: device,
          fromHost: true,
        });
        yield* run;
        expect(setTo()).toEqual([device]);
      }),
    ),
  );

  it.effect("sets the owner's zone after a first read that failed, then stops asking", () =>
    Effect.scoped(
      Effect.gen(function* () {
        let reads = 0;
        const { run, count, setTo } = yield* zoneHost(() =>
          reads++ === 0
            ? Effect.fail(new HostRefused({ message: "not connected yet" }))
            : Effect.succeed({ access: "owner" }),
        );
        yield* run;
        expect(setTo()).toEqual([]);
        yield* run;
        expect(setTo()).toEqual([device]);
        yield* run;
        expect([count("kin.access.me"), setTo()]).toEqual([2, [device]]);
      }),
    ),
  );

  it.effect("sets the owner's zone when the session's grants arrive after the directory", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { registry, sync, setTo } = yield* zoneHost(() =>
          Effect.succeed({ access: "owner" }),
        );
        const granted = registry.get(grantedSession);
        registry.set(grantedSession, AsyncResult.initial());
        const synced = sync(registry, env, [org]);
        registry.set(grantedSession, granted);
        yield* Effect.promise(async () => {
          await synced;
        });
        expect(setTo()).toEqual([device]);
      }),
    ),
  );

  it.effect.each(["co_owner", "member"])("never sets it for a %s, and asks once", (access) =>
    Effect.scoped(
      Effect.gen(function* () {
        const { run, count, setTo } = yield* zoneHost(() => Effect.succeed({ access }));
        yield* run;
        yield* run;
        expect([count("kin.access.me"), setTo()]).toEqual([1, []]);
      }),
    ),
  );

  it.effect("stops asking once the host refuses the zone", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const host = yield* fakeHost({
          "kin.access.me": () => Effect.succeed({ access: "owner" }),
          "kin.triggers.getTimeZone": () => Effect.succeed({ orgId: org, timeZone: "Etc/GMT+13" }),
          "kin.triggers.setTimeZone": () =>
            Effect.fail(new KinChatError({ reason: "invalid_state", message: "Invalid zone." })),
        } as unknown as Answers);
        const registry = AtomRegistry.make();
        yield* Effect.addFinalizer(() => Effect.sync(() => registry.dispose()));
        const sync = createKinOwnerTimeZoneSync(host.runtime);
        const run = Effect.promise(async () => {
          await sync(registry, env, [org]);
        });
        yield* run;
        yield* run;
        expect(host.count("kin.triggers.setTimeZone")).toBe(1);
      }),
    ),
  );
});

describe("Kin client wire deduplication", () => {
  it.effect(
    "does not double-fetch spaces or leads on initial work snapshot, shares leads with agents, and skips human task edits",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const work = yield* Queue.unbounded<KinWorkEvent>();
          const { kinClient, registry, count } = yield* setup({
            "kin.access.me": () => Effect.succeed({ access: "owner", personId: "owner" }),
            "kin.spaces.list": () => Effect.succeed({ spaces: [] }),
            "kin.leads.list": () =>
              Effect.succeed({
                leads: [
                  {
                    agentId: "chief",
                    name: "Chief",
                    tracking: [{ kind: "work", title: "Agent task", key: "W-10" }],
                  },
                  { agentId: "old", name: "Old", retired: { at: "2026-01-01T00:00:00.000Z" } },
                ],
              }),
            "kin.work.subscribe": () => Stream.fromQueue(work),
          } as unknown as Answers);

          const liveLeadsAtom = kinClient.leads({ environmentId: env, input: { orgId: org } });
          const allAgentsAtom = kinClient.agents({ environmentId: env, orgId: org });
          const spacesAtom = kinClient.spacesList({ environmentId: env, input: { orgId: org } });
          const closeLive = registry.mount(liveLeadsAtom);
          const closeAgents = registry.mount(allAgentsAtom);
          const closeSpaces = registry.mount(spacesAtom);
          yield* Effect.addFinalizer(() =>
            Effect.sync(() => {
              closeLive();
              closeAgents();
              closeSpaces();
            }),
          );

          const [liveRes, agentsRes] = yield* Effect.all([
            settled(registry, liveLeadsAtom),
            settled(registry, allAgentsAtom),
            settled(registry, spacesAtom),
          ]);
          expect(Exit.isSuccess(liveRes) && liveRes.value.leads.map((l) => l.agentId)).toEqual([
            "chief",
          ]);
          expect(Exit.isSuccess(agentsRes) && agentsRes.value.leads.map((l) => l.agentId)).toEqual([
            "chief",
            "old",
          ]);
          // Initial work snapshot (epoch 0 -> 1) must NOT re-fire spaces.list or leads.list!
          yield* Queue.offer(work, {
            _tag: "counts",
            seq: 1,
            asOf: "2026-11-19T05:00:00.000Z",
            open: 1,
            doing: 0,
            waiting: 0,
            late: 0,
            dueThisWeek: 0,
            whole: true,
            owners: [],
          });
          yield* Effect.yieldNow;
          yield* Effect.yieldNow;
          expect(count("kin.spaces.list")).toBe(1);
          expect(count("kin.leads.list")).toBe(1);

          // Human-owned task edit (not tracked by any agent) must NOT refetch kin.leads.list!
          yield* Queue.offer(work, {
            _tag: "upsert",
            seq: 2,
            list: "work",
            record: {
              recordId: "r-human",
              key: KinRecordKey.make("W-101"),
              title: "Human task",
              state: "open",
              owner: { _tag: "person", personId: "zoya" },
              createdAt: "2026-11-19T05:00:00.000Z",
              updatedAt: "2026-11-19T05:00:01.000Z",
            } as never,
          });
          yield* Queue.offer(work, { _tag: "synchronized", seq: 2 });
          yield* Effect.yieldNow;
          yield* Effect.yieldNow;
          expect(count("kin.leads.list")).toBe(1);

          // Agent-owned task edit MUST refetch kin.leads.list!
          yield* Queue.offer(work, {
            _tag: "upsert",
            seq: 3,
            list: "work",
            record: {
              recordId: "r-agent",
              key: KinRecordKey.make("W-102"),
              title: "New agent task",
              state: "doing",
              owner: { _tag: "agent", agentId: "chief" },
              createdAt: "2026-11-19T05:00:00.000Z",
              updatedAt: "2026-11-19T05:00:02.000Z",
            } as never,
          });
          yield* Queue.offer(work, { _tag: "synchronized", seq: 3 });
          yield* Effect.yieldNow;
          yield* Effect.yieldNow;
          expect(count("kin.leads.list")).toBe(2);
          // A new epoch reads once, and its arrivals count from zero again: each agent batch after
          // it still reads once, and a human edit still doesn't.
          yield* Queue.offer(work, { _tag: "snapshot-required", seq: 4 });
          yield* Queue.offer(work, { _tag: "synchronized", seq: 4 });
          yield* Effect.yieldNow;
          yield* Effect.yieldNow;
          expect(count("kin.leads.list")).toBe(3);
          const batch = (seq: number, owner: object) =>
            Effect.gen(function* () {
              yield* Queue.offer(work, {
                _tag: "upsert",
                seq,
                list: "work",
                record: {
                  recordId: `r-${seq}`,
                  key: KinRecordKey.make(`W-${100 + seq}`),
                  title: `Task ${seq}`,
                  state: "doing",
                  owner,
                  createdAt: "2026-11-19T05:00:00.000Z",
                  updatedAt: "2026-11-19T05:00:02.000Z",
                } as never,
              });
              yield* Queue.offer(work, { _tag: "synchronized", seq });
              yield* Effect.yieldNow;
              yield* Effect.yieldNow;
              return count("kin.leads.list");
            });
          const agent = { _tag: "agent", agentId: "chief" };
          expect(yield* batch(5, agent)).toBe(4);
          expect(yield* batch(6, { _tag: "person", personId: "zoya" })).toBe(4);
          expect(yield* batch(7, agent)).toBe(5);
          expect(count("kin.spaces.list")).toBe(2);

          // Role change switches to a lower personal sequence space (e.g. 100 -> snapshot 3 -> 4).
          // Refresh state must be epoch-local so lower sequences still refresh and stale agent keys
          // from the old epoch don't trigger a spurious fetch on a human edit.
          expect(yield* batch(100, agent)).toBe(6);
          yield* Queue.offer(work, { _tag: "snapshot-required", seq: 3, team: true });
          yield* Queue.offer(work, { _tag: "synchronized", seq: 3, team: true });
          yield* Effect.yieldNow;
          yield* Effect.yieldNow;
          expect(count("kin.leads.list")).toBe(7);
          // W-200 was agent-owned at seq 100; a human edit to it in the new epoch must not refetch.
          yield* Queue.offer(work, {
            _tag: "upsert",
            seq: 4,
            list: "work",
            record: {
              recordId: "r-100",
              key: KinRecordKey.make("W-200"),
              title: "Reassigned to human during gap",
              state: "doing",
              owner: { _tag: "person", personId: "zoya" },
              createdAt: "2026-11-19T05:00:00.000Z",
              updatedAt: "2026-11-19T05:00:02.000Z",
            } as never,
          });
          yield* Queue.offer(work, { _tag: "synchronized", seq: 4, team: true });
          yield* Effect.yieldNow;
          yield* Effect.yieldNow;
          expect(count("kin.leads.list")).toBe(7);
          // A visible agent task change at personal seq 5 (< 100) MUST refresh kin.leads.list.
          expect(yield* batch(5, agent)).toBe(8);

          // A reset landing in the middle of an unfinished burst fetches once for the reset, then
          // each following agent batch still refreshes.
          yield* Queue.offer(work, {
            _tag: "upsert",
            seq: 6,
            list: "work",
            record: {
              recordId: "r-unfinished",
              key: KinRecordKey.make("W-600"),
              title: "Interrupted burst task",
              state: "doing",
              owner: agent,
              createdAt: "2026-11-19T05:00:00.000Z",
              updatedAt: "2026-11-19T05:00:02.000Z",
            } as never,
          });
          yield* Queue.offer(work, { _tag: "snapshot-required", seq: 2, team: true });
          yield* Queue.offer(work, { _tag: "synchronized", seq: 2, team: true });
          yield* Effect.yieldNow;
          yield* Effect.yieldNow;
          expect(count("kin.leads.list")).toBe(9);
          expect(yield* batch(3, agent)).toBe(10);
          expect(yield* batch(4, agent)).toBe(11);
        }),
      ),
  );

  it.effect(
    "mounted item, client and project readers do one RPC per reset and skip unrelated batches",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const work = yield* Queue.unbounded<KinWorkEvent>();
          let itemSeq = 100;
          let clientSeq = 100;
          let projectSeq = 100;
          const { kinClient, registry, count } = yield* setup({
            "kin.access.me": () => Effect.succeed({ access: "owner", personId: "owner" }),
            "kin.work.subscribe": () => Stream.fromQueue(work),
            "kin.work.get": () => Effect.succeed({ seq: itemSeq, record: { key: "W-1" } }),
            "kin.work.party": () => Effect.succeed({ seq: clientSeq, party: { key: "C-1" } }),
            "kin.work.project": () => Effect.succeed({ seq: projectSeq, project: { key: "P-1" } }),
            "kin.work.history": () => Effect.succeed({ items: [] }),
          } as unknown as Answers);

          const liveAtom = kinClient.workLive({ environmentId: env, input: { orgId: org } });
          const epochAtom = createKinWorkEpochAtom(({ environmentId, orgId }) =>
            kinClient.workLive({ environmentId, input: { orgId } }),
          )({ environmentId: env, orgId: org });
          let liveNotifications = 0;
          let epochNotifications = 0;
          const itemAtom = kinClient.workItem({
            environmentId: env,
            input: { orgId: org, key: KinRecordKey.make("W-1") },
          });
          const clientAtom = kinClient.workClient({
            environmentId: env,
            input: { orgId: org, key: KinRecordKey.make("C-1") },
          });
          const projectAtom = kinClient.workProject({
            environmentId: env,
            input: { orgId: org, key: KinRecordKey.make("P-1") },
          });

          const itemWatch = createKinWorkItemWatch({
            key: KinRecordKey.make("W-1"),
            reread: () => registry.refresh(itemAtom),
          });
          const clientWatch = createKinWorkPageWatch({
            own: KinRecordKey.make("C-1"),
            reread: () => registry.refresh(clientAtom),
            newest: async () => 0,
          });
          const projectWatch = createKinWorkPageWatch({
            own: KinRecordKey.make("P-1"),
            reread: () => registry.refresh(projectAtom),
            newest: async () => 0,
          });

          const notifyWatches = () => {
            const live = Option.getOrNull(AsyncResult.value(registry.get(liveAtom)));
            if (live === null) return;
            const heldItem = Option.getOrNull(AsyncResult.value(registry.get(itemAtom)));
            itemWatch.changed(
              {
                changed: { "W-1": live.changed["W-1"] ?? 0 },
                unnamed: live.unnamed,
                epoch: live.rows?.epoch,
              },
              heldItem === null ? null : { seq: (heldItem as { seq?: number }).seq },
            );
            const heldClient = Option.getOrNull(AsyncResult.value(registry.get(clientAtom)));
            clientWatch.changed(
              live,
              heldClient === null
                ? null
                : {
                    of: heldClient,
                    seq: (heldClient as { seq: number }).seq,
                    held: new Set(["C-1"]),
                  },
            );
            const heldProject = Option.getOrNull(AsyncResult.value(registry.get(projectAtom)));
            projectWatch.changed(
              live,
              heldProject === null
                ? null
                : {
                    of: heldProject,
                    seq: (heldProject as { seq: number }).seq,
                    held: new Set(["P-1"]),
                  },
            );
          };

          const unmounts = [
            registry.mount(liveAtom),
            registry.mount(epochAtom),
            registry.mount(itemAtom),
            registry.mount(clientAtom),
            registry.mount(projectAtom),
            registry.subscribe(liveAtom, () => {
              liveNotifications += 1;
              notifyWatches();
            }),
            registry.subscribe(epochAtom, () => {
              epochNotifications += 1;
            }),
            registry.subscribe(itemAtom, notifyWatches),
            registry.subscribe(clientAtom, notifyWatches),
            registry.subscribe(projectAtom, notifyWatches),
          ];
          yield* Effect.addFinalizer(() =>
            Effect.sync(() => {
              for (const unmount of unmounts) unmount();
            }),
          );

          yield* Effect.all([
            settled(registry, itemAtom),
            settled(registry, clientAtom),
            settled(registry, projectAtom),
          ]);
          yield* Queue.offer(work, { _tag: "synchronized", seq: 100 });
          yield* Effect.yieldNow;
          yield* Effect.yieldNow;
          expect([
            count("kin.work.get"),
            count("kin.work.party"),
            count("kin.work.project"),
          ]).toEqual([1, 1, 1]);
          const liveAfterMount = liveNotifications;
          const epochAfterMount = epochNotifications;

          // Ordinary unrelated batch: 0 RPCs on mounted item/client/project readers, and 0 epoch notifications
          // (whereas raw workLive notifies on every batch).
          yield* Queue.offer(work, {
            _tag: "upsert",
            seq: 101,
            list: "work",
            record: {
              recordId: "r-99",
              key: KinRecordKey.make("W-99"),
              title: "Other task",
              state: "open",
              owner: { _tag: "person", personId: "zoya" },
              createdAt: "2026-11-19T05:00:00.000Z",
              updatedAt: "2026-11-19T05:00:01.000Z",
            } as never,
          });
          yield* Queue.offer(work, { _tag: "synchronized", seq: 101 });
          yield* Effect.yieldNow;
          yield* Effect.yieldNow;
          expect([
            count("kin.work.get"),
            count("kin.work.party"),
            count("kin.work.project"),
          ]).toEqual([1, 1, 1]);
          expect(liveNotifications).toBe(liveAfterMount + 1);
          expect(epochNotifications).toBe(epochAfterMount);

          // Stream reset (100 -> 3): MUST trigger exactly ONE RPC per mounted reader (not two!), and +1 epoch notification.
          itemSeq = 3;
          clientSeq = 3;
          projectSeq = 3;
          yield* Queue.offer(work, { _tag: "snapshot-required", seq: 3, team: true });
          yield* Queue.offer(work, { _tag: "synchronized", seq: 3, team: true });
          yield* Effect.yieldNow;
          yield* Effect.yieldNow;
          expect([
            count("kin.work.get"),
            count("kin.work.party"),
            count("kin.work.project"),
          ]).toEqual([2, 2, 2]);
          expect(epochNotifications).toBe(epochAfterMount + 1);

          // Relevant changes at lower sequences in the new epoch trigger +1 RPC each and 0 epoch notifications.
          itemSeq = 4;
          yield* Queue.offer(work, {
            _tag: "upsert",
            seq: 4,
            list: "work",
            record: {
              recordId: "r-1",
              key: KinRecordKey.make("W-1"),
              title: "My task updated",
              state: "doing",
              owner: { _tag: "person", personId: "zoya" },
              createdAt: "2026-11-19T05:00:00.000Z",
              updatedAt: "2026-11-19T05:00:02.000Z",
            } as never,
          });
          yield* Queue.offer(work, { _tag: "synchronized", seq: 4, team: true });
          yield* Effect.yieldNow;
          yield* Effect.yieldNow;
          expect([
            count("kin.work.get"),
            count("kin.work.party"),
            count("kin.work.project"),
          ]).toEqual([3, 2, 2]);
          expect(epochNotifications).toBe(epochAfterMount + 1);

          // Reset to the identical sequence number (4) also triggers exactly ONE RPC per reader and +1 epoch notification.
          clientSeq = 4;
          projectSeq = 4;
          yield* Queue.offer(work, { _tag: "snapshot-required", seq: 4, team: true });
          yield* Queue.offer(work, { _tag: "synchronized", seq: 4, team: true });
          yield* Effect.yieldNow;
          yield* Effect.yieldNow;
          expect([
            count("kin.work.get"),
            count("kin.work.party"),
            count("kin.work.project"),
          ]).toEqual([4, 3, 3]);
          expect(epochNotifications).toBe(epochAfterMount + 2);
        }),
      ),
  );
});
