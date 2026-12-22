import {
  AuthKinChatScope,
  EnvironmentId,
  KinOrgId,
  type AuthSessionState,
  type KinEnginePageView,
} from "@t3tools/contracts";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { vi } from "vite-plus/test";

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
import { makeKinEngineClient } from "./engineClient.ts";
import { KIN_ENGINE_SAMPLES } from "./samples.ts";

vi.mock("../../state/session.ts", () => ({
  createEnvironmentSessionAtoms: () => ({ sessionStateAtom: () => granted }),
}));
const granted = Atom.make<AsyncResult.AsyncResult<AuthSessionState, string>>(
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

const environmentId = EnvironmentId.make("space-host");
const orgId = KinOrgId.make("org-ambermill");
const connected: SupervisorConnectionState = {
  ...AVAILABLE_CONNECTION_STATE,
  desired: true,
  network: "online",
  phase: "connected",
  attempt: 1,
  generation: 1,
};
type Change = { readonly seq: number; readonly kinds: []; readonly definition: boolean };

/** A host at a sequence the test moves; it records what each new listener asks to hear after. */
const makeHost = Effect.fn("TestSpaceHost.make")(function* () {
  const host = { seq: 10, reads: 0, after: [] as Array<number> };
  const changes = yield* Queue.unbounded<Change>();
  const answers: Readonly<Record<string, (input: { after: number }) => unknown>> = {
    "kin.engine.page": () =>
      Effect.sync((): KinEnginePageView => {
        host.reads += 1;
        return { ...KIN_ENGINE_SAMPLES.taskBoard, seq: host.seq };
      }),
    "kin.engine.changes": ({ after }) => {
      host.after.push(after);
      return Stream.fromQueue(changes);
    },
  };
  const client = new Proxy({} as WsRpcProtocolClient, {
    get: (_target, tag: string) => (input: { after: number }) =>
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
    client: makeKinEngineClient(
      Atom.runtime(Layer.succeed(EnvironmentRegistry.EnvironmentRegistry, service)),
    ),
    say: (change: Omit<Change, "kinds">) => Queue.offer(changes, { ...change, kinds: [] }),
    reconnect: SubscriptionRef.set(sessions, Option.some(session())),
  };
});

describe("a Space's page", () => {
  it.live("is read again only when the host is ahead of it, and misses nothing on a reconnect", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { host, registry, client, say, reconnect } = yield* makeHost();
        const page = client.enginePage({
          environmentId,
          input: { orgId, space: "tasks", viewer: "rhea" },
        });
        yield* AtomRegistry.mount(registry, page);
        const shows = (seq: number) =>
          AtomRegistry.toStream(registry, page).pipe(
            Stream.filter((one) => AsyncResult.isSuccess(one) && one.value.seq === seq),
            Stream.runHead,
            Effect.timeout("5 seconds"),
          );
        yield* shows(10);
        expect(host.reads).toBe(1);

        // Where things stand, which this page has already seen: then a real change.
        yield* say({ seq: 10, definition: false });
        host.seq = 12;
        yield* say({ seq: 11, definition: false });
        yield* say({ seq: 12, definition: false });
        yield* shows(12);
        expect(host.reads).toBe(2);

        yield* reconnect;
        host.seq = 13;
        yield* say({ seq: 13, definition: false });
        yield* shows(13);
        expect(host.after).toEqual([0, 12]);
        expect(host.reads).toBe(3);
      }),
    ),
  );
});
