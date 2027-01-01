import type { AuthSessionState } from "@t3tools/contracts/auth";
import { AuthAvalonChatScope } from "@t3tools/contracts/avalonAuth";
import {
  AvalonChatError,
  AvalonOrgId,
  AvalonWakeupId,
  type AvalonOrgsListResult,
} from "@t3tools/contracts/avalonChat";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import type { AvalonOwnerTimeZoneRead } from "@t3tools/contracts/avalonTriggers";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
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
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { describe, expect, it } from "@effect/vitest";
import { vi } from "vite-plus/test";

import { runAvalonCommand } from "./avalonRunCommand.ts";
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
import { rereadAvalonAsk } from "./avalonAskRead.ts";
import { makeAvalonClient, type AvalonClientPlatform } from "./avalonClient.ts";
import { avalonDirectoryOrgsAtom } from "./avalonRefresh.ts";
import { avalonLatestStop } from "./react/avalonStopPending.ts";
import { createAvalonOwnerTimeZoneSync } from "./avalonTimeZone.ts";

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
    scopes: [AuthAvalonChatScope],
    permissions: [AuthAvalonChatScope],
  }),
);

const env = EnvironmentId.make(STORED_ID.hostSubject);
const org = AvalonOrgId.make("org-ambermill");
const otherOrg = AvalonOrgId.make("org-other");

class HostRefused extends Schema.TaggedError<HostRefused>()("HostRefused", {
  message: Schema.String,
}) {}
type Answers = Record<
  string,
  (input: never) => Effect.Effect<unknown, HostRefused | AvalonChatError>
>;

const connected: SupervisorConnectionState = {
  ...AVAILABLE_CONNECTION_STATE,
  desired: true,
  network: "online",
  phase: "connected",
  attempt: 1,
  generation: 1,
};

/** A host that answers the named Avalon methods and records every call; the rest never answer. */
const fakeHost = Effect.fn("TestAvalonHost.make")(function* (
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
    socketOpened: Effect.void,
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
    entries: yield* SubscriptionRef.make(new Map()),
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

const setup = Effect.fn("TestAvalonHost.setup")(function* (
  answers: Answers,
  platform?: AvalonClientPlatform<never>,
  other?: EnvironmentSupervisor.EnvironmentSupervisor["Service"],
) {
  const host = yield* fakeHost(answers, env, other);
  const registry = AtomRegistry.make();
  yield* Effect.addFinalizer(() => Effect.sync(() => registry.dispose()));
  return { ...host, registry, ...makeAvalonClient(host.runtime, registry, platform) };
});

/** A read's settled answer, with the read kept mounted for the rest of the test. */
const settled = Effect.fn("TestAvalonHost.settled")(function* <A, E>(
  registry: AtomRegistry.AtomRegistry,
  atom: Atom.Atom<AsyncResult.AsyncResult<A, E>>,
) {
  yield* AtomRegistry.mount(registry, atom);
  return yield* AtomRegistry.getResult(registry, atom, { suspendOnWaiting: true }).pipe(
    Effect.exit,
  );
});

const directory: AvalonOrgsListResult = {
  orgs: [{ orgId: org, name: "Ambermill Studio", agents: [] }],
  me: [],
} as unknown as AvalonOrgsListResult;

describe("makeAvalonClient", () => {
  it.effect("creates one agent per org and name in flight, whatever the domain says", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const gate = yield* Deferred.make<void>();
        const started = yield* Queue.unbounded<AvalonOrgId>();
        const { avalonClient, registry, calls } = yield* setup({
          "avalon.lead.create": (input: { readonly orgId: AvalonOrgId }) =>
            Queue.offer(started, input.orgId).pipe(
              Effect.andThen(Deferred.await(gate)),
              Effect.as({ outcome: "created" }),
            ),
        });
        const create = (orgId: AvalonOrgId, domain: string) =>
          Effect.promise(() =>
            runAvalonCommand(registry, avalonClient.leadCreate, {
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
        expect(calls.filter((call) => call.tag === "avalon.lead.create")).toHaveLength(2);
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
          const { avalonClient, registry, count } = yield* setup({
            "avalon.lead.interrupt": () =>
              Queue.offer(asked, undefined).pipe(
                Effect.andThen(Deferred.await(gate)),
                Effect.as({ outcome: "interrupted" }),
              ),
          } as unknown as Answers);
          const stop = (again: boolean) =>
            Effect.forkChild(
              Effect.promise(() =>
                runAvalonCommand(
                  registry,
                  again ? avalonClient.leadInterruptAgain : avalonClient.leadInterrupt,
                  {
                    environmentId: env,
                    input: { orgId: org, wakeupId: AvalonWakeupId.make("wakeup-ada") },
                  },
                ),
              ),
            );
          // Rhea presses Stop; the host never answers, and 10 seconds later she presses it again.
          const first = yield* stop(false);
          yield* Queue.take(asked);
          const again = yield* stop(true);
          yield* Queue.take(asked);
          expect(count("avalon.lead.interrupt")).toBe(2);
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
        const { avalonClient, registry } = yield* setup({
          "avalon.lead.interrupt": () =>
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
        const latest = avalonLatestStop();
        const stop = (again: boolean) =>
          latest(
            "wakeup-ada",
            runAvalonCommand(
              registry,
              avalonClient[again ? "leadInterruptAgain" : "leadInterrupt"],
              {
                environmentId: env,
                input: { orgId: org, wakeupId: AvalonWakeupId.make("wakeup-ada") },
              },
            ).then((result) => result._tag === "Success"),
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

  it.effect("reads Check-ins and Profile's Briefs again after either one saves", () =>
    Effect.scoped(
      Effect.gen(function* () {
        let at = "10:30";
        const { avalonClient, registry, count, refreshAvalonBriefs } = yield* setup({
          "avalon.checkIns.list": () => Effect.sync(() => ({ checkIns: [{ at }] })),
          "avalon.briefs.list": () => Effect.sync(() => ({ briefs: [{ at }] })),
        } as unknown as Answers);
        const input = { environmentId: env, input: { orgId: org } };
        const both = Effect.all([
          settled(registry, avalonClient.checkIns(input)),
          settled(registry, avalonClient.briefs(input)),
        ]);
        yield* both;
        // Rhea saves 09:30 in Profile → Briefs, then opens Check-ins within the read's 30 seconds.
        at = "09:30";
        refreshAvalonBriefs(env, org);
        const [checkIns, briefs] = yield* both;
        expect([checkIns, briefs]).toEqual([
          Exit.succeed({ checkIns: [{ at: "09:30" }] }),
          Exit.succeed({ briefs: [{ at: "09:30" }] }),
        ]);
        expect([count("avalon.checkIns.list"), count("avalon.briefs.list")]).toEqual([2, 2]);
      }),
    ),
  );

  it.effect("hands each directory answer to the app's device cache", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const saved: Array<AvalonOrgsListResult> = [];
        const { avalonClient, registry } = yield* setup(
          { "avalon.orgs.list": () => Effect.succeed(directory) },
          { onOrgs: (_environmentId, result) => Effect.sync(() => saved.push(result)) },
        );
        yield* settled(registry, avalonClient.orgs({ environmentId: env, input: {} }));
        expect(saved).toEqual([directory]);
      }),
    ),
  );

  it.effect(
    "asks who is signed in again when a reconnect is someone else's, at equal numbers",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          // Each person's run has its own name; what moved counts from 0 in both.
          const numbers = { people: 0, leads: 0, timeZone: 0, stop: 0 };
          let person = "zoya";
          const { avalonClient, registry, count, reconnect } = yield* setup({
            "avalon.orgs.list": () =>
              Effect.sync(() => ({ ...directory, me: [{ orgId: org, personId: person }] })),
            "avalon.refreshes.subscribe": () =>
              Stream.concat(
                Stream.sync(() => ({ ...numbers, boot: `run-${person}` })),
                Stream.never,
              ) as never,
          });
          const orgs = avalonClient.orgs({ environmentId: env, input: {} });
          const me = () =>
            AsyncResult.getOrElse(registry.get(orgs), () => null)?.me[0]?.personId as string;
          yield* settled(registry, orgs);
          const heard = (times: number) =>
            Effect.promise(() =>
              vi.waitFor(() => expect(count("avalon.refreshes.subscribe")).toBe(times)),
            );
          yield* heard(1);
          const before = count("avalon.orgs.list");
          // The same person's reconnect, which reads nothing again.
          yield* reconnect;
          yield* heard(2);

          person = "nina";
          yield* reconnect;
          yield* Effect.promise(() => vi.waitFor(() => expect(me()).toBe("nina")));
          expect(count("avalon.orgs.list")).toBe(before + 1);
        }),
      ),
  );

  it.effect("reads a private ask once for its line; one the host won't give stays a line", () =>
    Effect.scoped(
      Effect.gen(function* () {
        let ask = {
          askId: "ask-14",
          chatId: "zoya-finance",
          widget: { widgetId: "w-14", revision: 1 },
        };
        const { avalonClient, registry, count } = yield* setup({
          "avalon.asks.get": (input: { readonly askId: string }) =>
            input.askId === "ask-14"
              ? Effect.succeed(ask)
              : Effect.fail(new AvalonChatError({ reason: "not_found", message: "Not found." })),
        } as Answers);
        const line = (askId: string) =>
          avalonClient.askCard({ environmentId: env, input: { askId } });
        expect(yield* settled(registry, line("ask-14"))).toEqual(
          Exit.succeed({ kind: "card", ask }),
        );
        yield* settled(registry, line("ask-14"));
        expect(count("avalon.asks.get")).toBe(1);
        expect(yield* settled(registry, line("ask-15"))).toEqual(Exit.succeed({ kind: "line" }));
        // What a save waits for before its editor closes: the card as the host now holds it.
        ask = { ...ask, widget: { ...ask.widget, revision: 2 } };
        yield* Effect.promise(() => rereadAvalonAsk(registry, line("ask-14")));
        expect(Option.getOrThrow(AsyncResult.value(registry.get(line("ask-14"))))).toEqual({
          kind: "card",
          ask,
        });
      }),
    ),
  );

  it.effect("hides an owner-level control until the host says who this is, and still asks", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { avalonClient, registry, count } = yield* setup({
          "avalon.agents.defaults.set": () =>
            Effect.fail(new HostRefused({ message: "not allowed" })),
        });
        yield* AtomRegistry.mount(registry, avalonClient.agentDefaultsSet.permissionAtom(env));
        expect(registry.get(avalonClient.agentDefaultsSet.permissionAtom(env))).toBe(false);
        // The hidden control is a courtesy: a call still goes, and the host's answer is the answer.
        const outcome = yield* Effect.promise(() =>
          runAvalonCommand(registry, avalonClient.agentDefaultsSet, {
            environmentId: env,
            input: { orgId: org } as never,
          }),
        );
        expect(count("avalon.agents.defaults.set")).toBe(1);
        expect(AsyncResult.isFailure(outcome)).toBe(true);
      }),
    ),
  );
});

describe("createAvalonOwnerTimeZoneSync", () => {
  const device = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const zoneHost = (
    access: () => Effect.Effect<unknown, HostRefused>,
    stored: Omit<AvalonOwnerTimeZoneRead, "orgId"> = { timeZone: "Etc/GMT+13", fromHost: true },
  ) =>
    Effect.gen(function* () {
      const host = yield* fakeHost({
        "avalon.access.me": access,
        "avalon.triggers.getTimeZone": () => Effect.succeed({ orgId: org, ...stored }),
        "avalon.triggers.setTimeZone": (input: { readonly timeZone: string }) =>
          Effect.succeed({ orgId: org, timeZone: input.timeZone }),
      });
      const registry = AtomRegistry.make();
      yield* Effect.addFinalizer(() => Effect.sync(() => registry.dispose()));
      const sync = createAvalonOwnerTimeZoneSync(host.runtime);
      const run = Effect.promise(async () => {
        await sync(registry, env, [org]);
      });
      const setTo = () =>
        host.calls.flatMap((call) =>
          call.tag === "avalon.triggers.setTimeZone"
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

  it.effect("leaves the company's zone alone when the owner opens the app somewhere else", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { run, setTo } = yield* zoneHost(() => Effect.succeed({ access: "owner" }), {
          timeZone: "Etc/GMT+13",
        });
        yield* run;
        expect(setTo()).toEqual([]);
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
        expect([count("avalon.access.me"), setTo()]).toEqual([2, [device]]);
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
        expect([count("avalon.access.me"), setTo()]).toEqual([1, []]);
      }),
    ),
  );

  it.effect("stops asking once the host refuses the zone", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const host = yield* fakeHost({
          "avalon.access.me": () => Effect.succeed({ access: "owner" }),
          "avalon.triggers.getTimeZone": () =>
            Effect.succeed({ orgId: org, timeZone: "Etc/GMT+13", fromHost: true }),
          "avalon.triggers.setTimeZone": () =>
            Effect.fail(new AvalonChatError({ reason: "invalid_state", message: "Invalid zone." })),
        } as unknown as Answers);
        const registry = AtomRegistry.make();
        yield* Effect.addFinalizer(() => Effect.sync(() => registry.dispose()));
        const sync = createAvalonOwnerTimeZoneSync(host.runtime);
        const run = Effect.promise(async () => {
          await sync(registry, env, [org]);
        });
        yield* run;
        yield* run;
        expect(host.count("avalon.triggers.setTimeZone")).toBe(1);
      }),
    ),
  );
});

describe("the live viewer through a drop", () => {
  const me = { access: "owner", personId: "owner" };
  const watched = Effect.fn("TestAvalonHost.watched")(function* () {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    yield* Effect.addFinalizer(() => Effect.sync(() => vi.useRealTimers()));
    const answer = { now: Effect.succeed(me) as Effect.Effect<unknown, AvalonChatError> };
    const host = yield* setup({ "avalon.access.me": () => answer.now });
    host.registry.set(avalonDirectoryOrgsAtom(env), [org]);
    const viewer = host.avalonClient.liveViewer({ environmentId: env, orgId: org });
    yield* AtomRegistry.mount(host.registry, viewer);
    // Past every retry of the read, which atoms run on the real clock.
    const settle = Effect.promise(() => vi.advanceTimersByTimeAsync(60_000));
    yield* settle;
    const now = () => host.registry.get(viewer).viewer;
    return { ...host, answer, settle, now, first: now() };
  });
  const offline: SupervisorConnectionState = { ...connected, phase: "offline", network: "offline" };

  it.effect("stays the same person while a read of who they are waits or fails", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { answer, count, first, now, refreshAccessMe, settle, supervisor } = yield* watched();
        expect(first).not.toBeNull();
        // Dropped while that read was under way.
        answer.now = Effect.never;
        refreshAccessMe(env);
        yield* SubscriptionRef.set(supervisor.state, offline);
        yield* settle;
        expect(now()).toBe(first);
        // Back, with Avalon still starting on the computer.
        answer.now = Effect.fail(new AvalonChatError({ reason: "unavailable", message: "busy" }));
        yield* SubscriptionRef.set(supervisor.state, { ...connected, generation: 2 });
        yield* settle;
        expect(count("avalon.access.me")).toBeGreaterThan(5);
        expect(now()).toBe(first);
      }),
    ),
  );

  it.effect("ends when the host refuses, and changes with the person", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { answer, first, now, refreshAccessMe, settle } = yield* watched();
        answer.now = Effect.succeed({ ...me, personId: "teammate" });
        refreshAccessMe(env);
        yield* settle;
        expect(now()).not.toBeNull();
        expect(now()).not.toBe(first);
        answer.now = Effect.fail(new AvalonChatError({ reason: "not_allowed", message: "no" }));
        refreshAccessMe(env);
        yield* settle;
        expect(now()).toBeNull();
      }),
    ),
  );
});

describe("Avalon client wire deduplication", () => {
  it.effect("shares one leads read between the live list and all agents", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { avalonClient, registry, count } = yield* setup({
          "avalon.access.me": () => Effect.succeed({ access: "owner", personId: "owner" }),
          "avalon.leads.list": () =>
            Effect.succeed({
              leads: [
                {
                  agentId: "chief",
                  name: "Chief",
                  tracking: [],
                },
                { agentId: "old", name: "Old", retired: { at: "2026-01-01T00:00:00.000Z" } },
              ],
            }),
        } as unknown as Answers);

        const liveLeadsAtom = avalonClient.leads({ environmentId: env, input: { orgId: org } });
        const allAgentsAtom = avalonClient.agents({ environmentId: env, orgId: org });
        const closeLive = registry.mount(liveLeadsAtom);
        const closeAgents = registry.mount(allAgentsAtom);
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            closeLive();
            closeAgents();
          }),
        );

        const [liveRes, agentsRes] = yield* Effect.all([
          settled(registry, liveLeadsAtom),
          settled(registry, allAgentsAtom),
        ]);
        expect(Exit.isSuccess(liveRes) && liveRes.value.leads.map((l) => l.agentId)).toEqual([
          "chief",
        ]);
        expect(Exit.isSuccess(agentsRes) && agentsRes.value.leads.map((l) => l.agentId)).toEqual([
          "chief",
          "old",
        ]);
        expect(count("avalon.leads.list")).toBe(1);
      }),
    ),
  );
});
