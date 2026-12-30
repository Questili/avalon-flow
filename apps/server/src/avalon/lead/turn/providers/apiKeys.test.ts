import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { AVALON_PROVIDER_KEY, AVALON_PROVIDER_URL } from "@t3tools/contracts/avalonProviders";
import { ProviderSessionId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts/settings";
import type { ProviderDriver } from "@t3tools/provider-core/server/driver";
import * as SecretResolver from "@t3tools/secret-provider-core/server/SecretResolver";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as ServerConfig from "../../../../config.ts";
import * as ProjectionStore from "../../../../orchestration-v2/ProjectionStore.ts";
import * as SqlitePersistence from "../../../../persistence/Sqlite.ts";
import * as ManagedPolicy from "../../../../policy/ManagedPolicy.ts";
import { disallowedDriverReason } from "../../../../policy/managedProviders.ts";
import * as ProviderAuthService from "../../../../provider/ProviderAuthService.ts";
import * as ProviderInstanceRegistry from "../../../../provider/ProviderInstanceRegistry.ts";
import { openCodeKeyEnvironment, withProviderAccounts } from "./apiKeys.ts";

const testLayer = Layer.mergeAll(
  SecretResolver.layer({ drivers: [], secretProviders: Effect.succeed({}) }),
  ServerConfig.layerTest(process.cwd(), { prefix: "avalon-keys-" }),
  ProjectionStore.layer.pipe(Layer.provide(SqlitePersistence.layerMemory)),
).pipe(Layer.provideMerge(Layer.merge(NodeServices.layer, NodeCrypto.layer)));

const host = {
  CLAUDE_CODE_OAUTH_TOKEN: "subscription",
  ANTHROPIC_AUTH_TOKEN: "subscription",
  CLAUDE_CONFIG_DIR: "/original/.claude",
  CODEX_HOME: "/original/.codex",
  T3CODE_CODEX_LAUNCH_ARGS: "subscription",
  GOOGLE_APPLICATION_CREDENTIALS: "subscription",
  GEMINI_HOME: "/original/.gemini",
  XDG_DATA_HOME: "/original/.local/share",
  OPENCODE_CONFIG_CONTENT: "subscription",
  OPENCODE_AUTH_CONTENT: "subscription",
};

it.layer(testLayer)("provider account policy", (it) => {
  it("keeps OpenCode's endpoint indirect so the fence can replace it before the CLI starts", () => {
    const env = openCodeKeyEnvironment("fake-key", "");
    assert.equal(env.OPENCODE_BASE_URL, "https://opencode.ai/zen/v1");
    assert.equal(
      JSON.parse(env.OPENCODE_CONFIG_CONTENT).provider.opencode.options.baseURL,
      "{env:OPENCODE_BASE_URL}",
    );
    assert.notInclude(env.OPENCODE_CONFIG_CONTENT, "fake-key");
  });

  it.effect(
    "key-only policy refuses adding a driver without an isolated profile and parks existing instances before launch",
    () =>
      Effect.gen(function* () {
        const policy = yield* ManagedPolicy.fromDocument("/test/policy.json", {
          organization: "Test",
          schemaVersion: 1,
          limits: { apiKeyOnly: true },
        });
        const drivers = ["cursor", "kiro", "pi", "fx", "muse", "acpRegistry"].map(
          (name): ProviderDriver<unknown> => ({
            driverKind: ProviderDriverKind.make(name),
            metadata: { displayName: name },
            configSchema: Schema.Unknown,
            defaultConfig: () => ({}),
            create: () => Effect.die("Blocked provider must not start"),
          }),
        );
        const configMap = Object.fromEntries(
          drivers.map(({ driverKind }) => [driverKind, { driver: driverKind, enabled: true }]),
        );
        const { registry } = yield* ProviderInstanceRegistry.makeProviderInstanceRegistry({
          drivers: withProviderAccounts(drivers, true),
          configMap,
          blockedReason: (driver) => disallowedDriverReason(policy.summary, driver),
        });
        assert.isEmpty(yield* registry.listInstances);
        assert.lengthOf(yield* registry.listUnavailable, drivers.length);
        for (const { driverKind } of drivers) {
          const next = {
            ...DEFAULT_SERVER_SETTINGS,
            providerInstances: { [driverKind]: { driver: driverKind, enabled: true } },
          };
          assert.equal(policy.providers.vetWrite(DEFAULT_SERVER_SETTINGS, next)._tag, "Disallowed");
          assert.isUndefined(disallowedDriverReason(undefined, driverKind));
        }
      }),
  );
  it.effect.each([
    ["claudeAgent", "ANTHROPIC_API_KEY", "ANTHROPIC_BASE_URL"],
    ["codex", "OPENAI_API_KEY", "OPENAI_BASE_URL"],
    ["antigravity", "GEMINI_API_KEY", "GOOGLE_GEMINI_BASE_URL"],
    ["opencode", "OPENCODE_API_KEY", "OPENCODE_BASE_URL"],
  ] as const)(
    "%s refuses subscription login and opens only the isolated API profile",
    ([kind, keyName, urlName]) =>
      Effect.gen(function* () {
        const instanceId = ProviderInstanceId.make(kind);
        const driverKind = ProviderDriverKind.make(kind);
        const endpoint = "https://gateway.example.test/v1";
        const observed: NodeJS.ProcessEnv[] = [];
        let subscription = false;
        const driver: ProviderDriver<unknown> = {
          driverKind,
          metadata: { displayName: kind },
          configSchema: Schema.Unknown,
          defaultConfig: () => ({}),
          create: Effect.fn("AccountTest.create")(function* (input) {
            const env = yield* HostProcess.Environment;
            observed.push(env);
            const config = input.config as Record<string, unknown>;
            if (kind === "antigravity") assert.equal(config.authMethod, "gemini-api-key");
            if (kind === "codex") {
              assert.equal(config.setupMode, "existing");
              assert.isTrue(Object.hasOwn(env, "CLAUDE_CODE_OAUTH_TOKEN"));
              assert.isUndefined(env.CLAUDE_CODE_OAUTH_TOKEN);
              assert.include(String(config.launchArgs), "OPENAI_API_KEY");
              assert.notInclude(String(config.launchArgs), "fake-key");
            }
            const snapshot: ServerProvider = {
              instanceId,
              driver: driverKind,
              enabled: true,
              installed: true,
              version: null,
              status: "ready",
              auth: { status: "authenticated" },
              checkedAt: "2026-10-01T00:00:00.000Z",
              models: [],
              slashCommands: [],
              skills: [],
            };
            const unused = () => Effect.die("Unexpected provider operation");
            return {
              driverKind,
              instanceId,
              enabled: true,
              displayName: undefined,
              continuationIdentity: { driverKind, continuationKey: instanceId },
              snapshot: {
                getSnapshot: Effect.sync(() =>
                  subscription
                    ? {
                        ...snapshot,
                        auth: {
                          status: "authenticated" as const,
                          type: "oauth",
                          email: "test@example.invalid",
                        },
                      }
                    : snapshot,
                ),
                refresh: Effect.succeed(snapshot),
                streamChanges: Stream.empty,
                resolveMaintenance: unused,
                applyUsageLimits: unused,
              },
              orchestrationAdapter: {
                instanceId,
                driver: driverKind,
                getCapabilities: unused,
                planSelectionTransition: unused,
                openSession: () => Effect.die("Missing key reached provider"),
              },
              textGeneration: {
                generateThreadTitle: unused,
                generateBranchName: unused,
                generateReviewGuide: unused,
                generateTranscriptionPostProcessing: unused,
                generateCommitMessage: unused,
                generatePrContent: unused,
              },
            };
          }),
        };
        const entry = {
          driver: driverKind,
          enabled: true,
          config: { setupMode: "managed", authMethod: "oauth-personal", homePath: "/original" },
        };
        const { registry, mutator } = yield* ProviderInstanceRegistry.makeProviderInstanceRegistry({
          drivers: withProviderAccounts([driver], true),
          configMap: { [instanceId]: entry },
        });
        const service = yield* ProviderAuthService.makeWithRelease(() =>
          Effect.die("No session to stop"),
        ).pipe(Effect.provideService(ProviderInstanceRegistry.ProviderInstanceRegistry, registry));
        const refused = yield* service
          .start({ instanceId, methodId: "oauth-personal" }, "owner")
          .pipe(Effect.flip);
        assert.include(refused.message, "API keys only");
        const blocked = (yield* registry.getInstance(instanceId))!;
        assert.equal((yield* blocked.snapshot.getSnapshot).auth.status, "unauthenticated");
        const error = yield* blocked.orchestrationAdapter
          .openSession({
            providerSessionId: ProviderSessionId.make("test"),
            threadId: ThreadId.make("test"),
            runtimePolicy: { cwd: null, runtimeMode: "full-access", interactionMode: "default" },
            modelSelection: { instanceId, model: "example" },
          })
          .pipe(Effect.flip);
        assert.equal(error._tag, "ProviderAdapterOpenSessionError");
        yield* mutator.reconcile({
          [instanceId]: {
            ...entry,
            environment: [
              { name: AVALON_PROVIDER_KEY, value: "fake-key", sensitive: true },
              { name: AVALON_PROVIDER_URL, value: endpoint, sensitive: false },
              { name: "CLAUDE_CODE_OAUTH_TOKEN", value: "subscription", sensitive: true },
            ],
          },
        });
        const configured = (yield* registry.getInstance(instanceId))!;
        assert.equal((yield* configured.snapshot.refresh).setup?.apiKey, "configured");
        assert.include(
          (yield* service.start({ instanceId }, "owner").pipe(Effect.flip)).message,
          "API keys only",
        );
        subscription = true;
        const unsafe = yield* configured.snapshot.getSnapshot;
        assert.equal(unsafe.auth.status, "unauthenticated");
        assert.isUndefined(unsafe.auth.email);
        const rejected = yield* configured.textGeneration
          .generateThreadTitle({
            cwd: "/work",
            message: "example",
            modelSelection: { instanceId, model: "example" },
          })
          .pipe(Effect.flip);
        assert.include(rejected.message, "API keys only");
        assert.equal(observed.length, 2);
        for (const env of observed) {
          assert.notInclude(JSON.stringify(env), "subscription");
          assert.notInclude(JSON.stringify(env), "/original");
        }
        assert.equal(observed[1]?.[keyName], "fake-key");
        assert.equal(observed[1]?.[urlName], endpoint);
      }).pipe(Effect.provideService(HostProcess.Environment, host)),
  );
});
