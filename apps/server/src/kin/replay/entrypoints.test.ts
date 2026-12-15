import * as NodeEvents from "node:events";
import { assert, it } from "@effect/vitest";
import {
  AuthKinChatScope,
  AuthOrchestrationOperateScope,
  ORCHESTRATION_V2_WS_METHODS,
  WS_METHODS,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { FetchHttpClient, HttpClient } from "effect/http";
import { ChildProcessSpawner } from "effect/process";
import { authorizeRpc } from "../../auth/RpcAuthorization.ts";
import { NpmRelease } from "../../cloud/npmRelease.ts";
import * as ManagedPolicy from "../../policy/ManagedPolicy.ts";
import { AntigravityInstallation } from "../../provider/AntigravityInstallation.ts";
import { VendorCliInstallation } from "../../provider/VendorCliInstallation.ts";
import { CodexInstallation } from "../../provider/CodexInstallation.ts";
import { ProviderInstanceRegistry } from "../../provider/ProviderInstanceRegistry.ts";
import { ProviderInstanceRegistryMutator } from "../../provider/ProviderInstanceRegistryMutator.ts";
import { UsageLimitSources } from "../../usage/UsageLimitSources.ts";
import * as EgressGuard from "../connections/EgressGuard.ts";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as ConfigProvider from "effect/ConfigProvider";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { ServerConfig } from "../../config.ts";
import * as Analytics from "../../telemetry/AnalyticsService.ts";
import { OrchestratorV2 } from "../../orchestration-v2/Orchestrator.ts";
import { ProviderRuntimeRecoveryService } from "../../orchestration-v2/ProviderRuntimeRecoveryService.ts";
import { replayProcess } from "../../../../../scripts/kin-verify/replayProcess.ts";
import { fetchLayer } from "./httpTransport.ts";
import { offlineInstallers } from "./providerInstallers.ts";
import { KinSealed } from "./sealed.ts";
import { analytics, providerInstances, usageSources } from "./hostServices.ts";
import { withoutReplayRecovery } from "./runtimeRecovery.ts";
import { connectAllowed, exitOnSecondSignal } from "./serverLayers.ts";
import { releaseLayer as releases, rpcScopes } from "./socketPolicy.ts";

const sealed = { takenAt: 1 };

it.effect("a sealed host does not build live provider probes, analytics or quota refresh", () =>
  Effect.gen(function* () {
    const providers = yield* ProviderInstanceRegistry;
    assert.isEmpty(yield* providers.listInstances);
    const telemetry = yield* Analytics.AnalyticsService;
    assert.isFalse(yield* telemetry.record("fixture.live-analytics"));
    yield* telemetry.flush;
    const sources = yield* UsageLimitSources;
    yield* sources.refresh;
    assert.isEmpty(yield* sources.current);
  }).pipe(
    Effect.provide(
      Layer.mergeAll(
        providerInstances(
          Layer.merge(
            Layer.effect(ProviderInstanceRegistry, Effect.die("sealed provider hydration ran")),
            Layer.effect(
              ProviderInstanceRegistryMutator,
              Effect.die("sealed provider mutation ran"),
            ),
          ),
        ),
        analytics(Layer.effect(Analytics.AnalyticsService, Effect.die("sealed analytics ran"))),
        usageSources(Layer.effect(UsageLimitSources, Effect.die("sealed quota refresh ran"))),
      ).pipe(Layer.provide(NodeServices.layer), Layer.provide(NodeCrypto.layer)),
    ),
    Effect.provideService(KinSealed, sealed),
  ),
);

it.effect(
  "startup and shutdown cannot resume a provider or deliver completed delegated work",
  () => {
    const live = Effect.die("replay entered live recovery");
    const consumer = Layer.effectDiscard(
      Effect.gen(function* () {
        const provider = yield* ProviderRuntimeRecoveryService;
        assert.strictEqual((yield* provider.recover).terminalizedRuns, 0);
        assert.strictEqual((yield* provider.reconcile("startup")).requeuedEffects, 0);
        assert.strictEqual((yield* provider.reconcile("shutdown")).stoppedSessions, 0);
        yield* provider.prepareForShutdown;
        yield* (yield* OrchestratorV2).recoverDelegatedTasks;
      }),
    );
    return Layer.build(
      withoutReplayRecovery(consumer).pipe(
        Layer.provide(
          Layer.merge(
            Layer.mock(ProviderRuntimeRecoveryService)({
              recover: live,
              reconcile: () => live,
              prepareForShutdown: live,
            }),
            Layer.mock(OrchestratorV2)({ recoverDelegatedTasks: live }),
          ),
        ),
      ),
    ).pipe(Effect.provideService(KinSealed, sealed), Effect.asVoid);
  },
);

it.effect(
  "the replay launch environment keeps real analytics off even with a transport and key",
  () => {
    const home = "/fixture/replay";
    const { env } = replayProcess({ name: "fixture", home, meta: home, userdata: home });
    return Effect.gen(function* () {
      const analytics = yield* Analytics.AnalyticsService;
      assert.isFalse(yield* analytics.record("fixture.replay"));
      yield* analytics.flush;
    }).pipe(
      Effect.provide(
        Analytics.layer.pipe(
          Layer.provideMerge(
            ServerConfig.layerTest("/private/tmp", { prefix: "replay-telemetry-" }),
          ),
          Layer.provide(
            Layer.mergeAll(
              ConfigProvider.layer(
                ConfigProvider.fromUnknown({
                  ...env,
                  T3CODE_TELEMETRY_KEY: "fixture-key",
                  T3CODE_TELEMETRY_HOST: "http://127.0.0.1",
                }),
              ),
              Layer.succeed(HostProcess.Environment, env),
              Layer.succeed(
                HttpClient.HttpClient,
                HttpClient.make(() => Effect.die("replay sent telemetry")),
              ),
              ManagedPolicy.layerTest(),
              NodeServices.layer,
              NodeCrypto.layer,
            ),
          ),
        ),
      ),
    );
  },
);

it.effect(
  "limits a sealed socket to chat and denies live execution, relay and update requests",
  () =>
    Effect.gen(function* () {
      const granted = [AuthKinChatScope, AuthOrchestrationOperateScope];
      assert.deepEqual(yield* rpcScopes(granted), granted);
      const scopes = yield* rpcScopes(granted).pipe(Effect.provideService(KinSealed, sealed));
      assert.deepEqual(scopes, [AuthKinChatScope]);
      yield* authorizeRpc(scopes, WS_METHODS.subscribeServerConfig, {});
      for (const method of [
        ORCHESTRATION_V2_WS_METHODS.launchThread,
        WS_METHODS.scheduledTasksRunNow,
        WS_METHODS.serverRefreshProviders,
        WS_METHODS.providerAuthStart,
        WS_METHODS.serverUpdateServer,
        WS_METHODS.cloudInstallRelayClient,
      ]) {
        const refused = yield* Effect.flip(authorizeRpc(scopes, method, {}));
        assert.strictEqual(refused._tag, "EnvironmentAuthorizationError", method);
      }
    }),
);

it.effect("does not build live provider installers, look up a release, or restore Connect", () => {
  const attempted: string[] = [];
  return Effect.gen(function* () {
    const installer = yield* CodexInstallation;
    const second = yield* AntigravityInstallation;
    assert.isFalse((yield* installer.state).canRemove);
    assert.isFalse((yield* second.state).canRemove);
    yield* Effect.flip(installer.start);
    yield* Effect.flip(second.start);
    assert.isNull(yield* (yield* NpmRelease).get({ spec: "latest" }));
    assert.isFalse(yield* connectAllowed);
    assert.isEmpty(attempted);
  }).pipe(
    Effect.provide(
      Layer.mergeAll(
        offlineInstallers(
          Layer.mergeAll(
            Layer.effect(CodexInstallation, Effect.die("replay built a live provider installer")),
            Layer.effect(
              AntigravityInstallation,
              Effect.die("replay built a live provider installer"),
            ),
            Layer.effect(
              VendorCliInstallation,
              Effect.die("replay built a live provider installer"),
            ),
          ),
        ),
        releases,
        ManagedPolicy.layerTest(),
      ),
    ),
    Effect.provideService(
      ChildProcessSpawner.ChildProcessSpawner,
      ChildProcessSpawner.make(() =>
        Effect.sync(() => attempted.push("process")).pipe(
          Effect.andThen(Effect.die("replay ran the release checker")),
        ),
      ),
    ),
    Effect.provide(FetchHttpClient.layer),
    Effect.provideService(FetchHttpClient.Fetch, () => {
      attempted.push("HTTP");
      return Promise.reject(new Error("replay fetched release metadata"));
    }),
    Effect.provide(NodeServices.layer),
    Effect.provideService(KinSealed, sealed),
  );
});

it.effect("blocks external HTTP before either underlying transport is called", () =>
  Effect.gen(function* () {
    const sent: string[] = [];
    const record = (url: string) =>
      Effect.sync(() => sent.push(url)).pipe(Effect.andThen(Effect.die("replay sent HTTP")));
    const network = HttpClient.make((request) => record(request.url));
    const requests = Effect.gen(function* () {
      const http = yield* HttpClient.HttpClient;
      for (const url of [
        "https://mail.example/send",
        "https://social.example/publish",
        "https://git.example/review",
        "https://document.example/remote.pdf",
        "https://web.example/page",
      ]) {
        const error = yield* Effect.flip(http.post(url));
        assert.include(error.message, "Outbound HTTP is off in a sealed replay.");
      }
    });
    yield* requests.pipe(
      Effect.provide(EgressGuard.guarded),
      Effect.provideService(HttpClient.HttpClient, network),
    );
    yield* requests.pipe(
      Effect.provide(fetchLayer),
      Effect.provideService(FetchHttpClient.Fetch, (input) => {
        sent.push(String(input));
        return Promise.reject(new Error("replay sent HTTP"));
      }),
    );
    assert.deepEqual(sent, []);
  }).pipe(Effect.provideService(KinSealed, sealed)),
);

it.effect("the first stop signal leaves the clean stop running; a second exits at once", () =>
  Effect.gen(function* () {
    const hostOf = () => {
      const signals = new NodeEvents.EventEmitter();
      const exits: Array<number> = [];
      const clock = { now: 0 };
      const host = {
        on: (event: "SIGINT" | "SIGTERM", listener: (signal: NodeJS.Signals) => void) =>
          signals.on(event, listener),
        off: (event: "SIGINT" | "SIGTERM", listener: (signal: NodeJS.Signals) => void) =>
          signals.off(event, listener),
        exit: (code: number) => void exits.push(code),
        now: () => clock.now,
      };
      return { signals, exits, clock, host };
    };
    const stopped = hostOf();
    yield* Effect.scoped(
      Effect.gen(function* () {
        yield* Layer.build(exitOnSecondSignal(stopped.host));
        stopped.clock.now = 1_000;
        stopped.signals.emit("SIGTERM", "SIGTERM");
        assert.deepEqual(stopped.exits, []);
        // A reflex double Ctrl-C, or the same signal sent to the group, keeps the clean stop.
        stopped.clock.now = 1_300;
        stopped.signals.emit("SIGINT", "SIGINT");
        assert.deepEqual(stopped.exits, []);
        stopped.clock.now = 1_600;
        stopped.signals.emit("SIGINT", "SIGINT");
        assert.deepEqual(stopped.exits, [130]);
      }),
    );
    // Released, after a signal or without one, it leaves nothing listening.
    assert.deepEqual(stopped.signals.eventNames(), []);
    const ended = hostOf();
    yield* Effect.scoped(Layer.build(exitOnSecondSignal(ended.host)));
    assert.deepEqual(ended.signals.eventNames(), []);
  }),
);
