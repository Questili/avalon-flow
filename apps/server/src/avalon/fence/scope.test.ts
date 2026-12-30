import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { ProviderSessionId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import type { AcpAdapterRuntimeInput } from "@t3tools/provider-acp/server/adapter";
import { AcpSessionShaper } from "@t3tools/provider-acp/server/adapter";
import type * as AcpSessionRuntime from "@t3tools/provider-acp/server/AcpSessionRuntime";
import {
  AgentScope,
  AgentScopeThreadId,
  type AgentFenceRequest,
  type AgentScopeShape,
} from "@t3tools/shared/AgentScope";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as ServerConfig from "../../config.ts";
import * as ClaudeAdapter from "../../orchestration-v2/Adapters/ClaudeAdapter.ts";
import { ProviderAdapterRegistryV2 } from "../../orchestration-v2/ProviderAdapterRegistry.ts";
import { ServerSettingsService } from "../../serverSettings.ts";
import { AvalonServer, type Services as AvalonServices } from "../AvalonServer.ts";
import { fixtureWork } from "../lead/turn/conformance.testkit.ts";
import { OpenCodeSessionShaper } from "../../../../../packages/provider-opencode/src/server/adapter.ts";
import { opencode } from "../lead/turn/providers/opencode.ts";
import { acp } from "../lead/turn/providers/acp.ts";
import { claude } from "../lead/turn/providers/claude.ts";
import { fencedAdapterRegistry } from "../lead/turn/providers/infrastructure.ts";
import { AvalonAgentSessionPolicy } from "../lead/sessionPolicy.ts";
import type { AgentFenceShape } from "./AgentFence.ts";
import {
  agentFenceProvider,
  fencedScope,
  isAvalonUnfencedLaunch,
  AvalonSessionFence,
  type AvalonSessionFenceSlot,
  launchInFence,
} from "./scope.ts";

const request: AgentFenceRequest = {
  thread: "delegated-1",
  run: "delegated-1",
  provider: "claude",
};

const recording = () => {
  const inner: Array<AgentFenceRequest | undefined> = [];
  const fenced: Array<AgentFenceRequest | undefined> = [];
  const base = AgentScope.defaultValue();
  const scope: AgentScopeShape = {
    ...base,
    wrap: (input) => {
      inner.push(input.fence);
      return base.wrap(input);
    },
  };
  const fence = {
    decorateScope: (wrapped: AgentScopeShape): AgentScopeShape => ({
      ...wrapped,
      wrap: (input) => {
        if (input.fence === undefined) return wrapped.wrap(input);
        fenced.push(input.fence);
        return Effect.succeed({ command: "fenced", args: ["run"] });
      },
    }),
  } as unknown as AgentFenceShape;
  return { scope, fence, inner, fenced };
};

const launch = { command: "agent", args: [], name: "acp", threadId: "delegated-1" };
const slot = (): AvalonSessionFenceSlot => ({ request, claimed: false });

describe("Avalon agent scope", () => {
  it.effect("routes a session's fence through AgentFence once the owner switched it on", () =>
    Effect.gen(function* () {
      const { scope, fence, inner, fenced } = recording();
      const wrapped = fencedScope(scope, fence, true);
      const session = slot();
      const viaSession = yield* wrapped
        .wrap(launch)
        .pipe(Effect.provideService(AvalonSessionFence, session));
      const plain = yield* wrapped.wrap(launch);
      assert.strictEqual(viaSession.command, "fenced");
      assert.isTrue(session.claimed);
      assert.strictEqual(plain.command, "agent");
      assert.deepStrictEqual(fenced, [request]);
      assert.deepStrictEqual(inner, [undefined]);
    }),
  );

  it.effect("leaves every launch as it is with the switch off", () =>
    Effect.gen(function* () {
      const { scope, fence, inner, fenced } = recording();
      const wrapped = fencedScope(scope, fence, false);
      const session = slot();
      yield* wrapped.wrap(launch).pipe(Effect.provideService(AvalonSessionFence, session));
      yield* wrapped.wrap({ ...launch, fence: request });
      assert.deepStrictEqual(fenced, []);
      assert.deepStrictEqual(inner, [undefined, undefined]);
      assert.isFalse(session.claimed);
    }),
  );

  it("names only the sign-in lists the runner knows", () => {
    assert.strictEqual(agentFenceProvider("claudeAgent"), "claude");
    assert.strictEqual(agentFenceProvider("codex"), "codex");
    assert.strictEqual(agentFenceProvider("antigravity"), "antigravity");
    assert.strictEqual(agentFenceProvider("opencode"), "opencode");
    for (const driver of ["acpRegistry", "cursor"])
      assert.strictEqual(agentFenceProvider(driver), "none");
  });

  it.effect("refuses and releases a launch that never reached the fence", () =>
    Effect.gen(function* () {
      let released = 0;
      const exit = yield* launchInFence(request, Effect.succeed("process"), () =>
        Effect.sync(() => void released++),
      ).pipe(Effect.exit);
      assert.isTrue(Exit.isFailure(exit));
      assert.strictEqual(released, 1);
      // Without a fence asked for, it runs as given.
      assert.strictEqual(
        yield* launchInFence(undefined, Effect.succeed("process"), () => Effect.void),
        "process",
      );
    }),
  );
});

/** A delegated task's session through the real Avalon hooks, with the owner's switch on. */
describe("Avalon provider hooks fence a delegated launch", () => {
  const thread = ThreadId.make("task-from-lead");
  const fenceOn = { PATH: "/usr/bin", HOME: "/home/avalon", AVALON_AGENT_FENCE: "on" };
  const avalonServer = Layer.succeed(AvalonServer, {
    taskCardUpdater: Layer.empty,
    services: Option.some(
      Context.make(
        AvalonAgentSessionPolicy,
        AvalonAgentSessionPolicy.of({
          refusal: () => Effect.undefined,
          webSearch: () => Effect.undefined,
          work: (id) => Effect.succeed(fixtureWork(id)),
          toolDirectories: [],
          agentName: () => Effect.undefined,
        }),
      ) as Context.Context<AvalonServices>,
    ),
    subscribeForViewer: Option.none(),
  });
  const hooks = <A, E, R>(layer: Layer.Layer<A, E, R>) =>
    layer.pipe(
      Layer.provide(avalonServer),
      Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ AVALON_ENABLED: true }))),
      Layer.provide(ServerSettingsService.layerTest()),
    );
  const host = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.provideService(HostProcess.Environment, fenceOn),
      Effect.scoped,
      Effect.provide(
        ServerConfig.layerTest(process.cwd(), { prefix: "avalon-fence-hooks-" }).pipe(
          Layer.provideMerge(NodeServices.layer),
        ),
      ),
    );

  const claudeOpen = (binary: string | undefined, wraps: boolean) =>
    Effect.gen(function* () {
      const { scope, fence, fenced } = recording();
      const closed: Array<true> = [];
      // As ClaudeAdapter's open: the scope read and called inside the open itself.
      const runner = Layer.succeed(
        ClaudeAdapter.ClaudeAgentSdkQueryRunner,
        ClaudeAdapter.ClaudeAgentSdkQueryRunner.of({
          allocateSessionId: Effect.succeed("session"),
          open: Effect.fn("test.claudeOpen")(function* (input) {
            const path = input.options.pathToClaudeCodeExecutable;
            if (wraps && path !== undefined)
              yield* (yield* AgentScope).wrap({
                command: path,
                args: [],
                name: "claude",
                threadId: input.threadId,
              });
            return {
              close: Effect.sync(() => void closed.push(true)),
            } as unknown as ClaudeAdapter.ClaudeAgentSdkQuerySession;
          }),
          forkSession: () => Effect.die("unused"),
          subagentLaunchToolUseId: () => Effect.die("unused"),
          subagentModel: () => Effect.succeed(null),
          assertComplete: Effect.void,
        }),
      );
      const options = {
        ...ClaudeAdapter.makeClaudeQueryOptions({
          modelSelection: { instanceId: ProviderInstanceId.make("claudeAgent"), model: "m" },
          nativeThreadId: "native",
          resume: false,
          cwd: "/work/scratch",
          attachmentsDir: "/attachments",
          environment: fenceOn,
          mcpServers: {},
        }),
        pathToClaudeCodeExecutable: binary,
      } as ClaudeAdapter.ClaudeAgentSdkQueryOptions;
      const exit = yield* Effect.gen(function* () {
        return yield* (yield* ClaudeAdapter.ClaudeAgentSdkQueryRunner).open({
          threadId: thread,
          providerSessionId: ProviderSessionId.make("session"),
          options,
        });
      }).pipe(
        Effect.provide(hooks(claude.install(runner))),
        Effect.provideService(AgentScope, fencedScope(scope, fence, true)),
        Effect.exit,
      );
      return { exit, fenced, closed };
    }).pipe(host);

  it.effect("Claude: AgentScope.wrap receives the delegated task's fence", () =>
    Effect.gen(function* () {
      const { exit, fenced } = yield* claudeOpen("/usr/local/bin/claude", true);
      assert.isTrue(Exit.isSuccess(exit), String(exit));
      assert.deepStrictEqual(fenced, [{ thread, run: thread, provider: "claude" }]);
    }),
  );

  it.effect("Claude: a script entry, no binary or a launch around the scope is refused", () =>
    Effect.gen(function* () {
      for (const binary of [undefined, "/opt/claude/cli.js"]) {
        const { exit, fenced } = yield* claudeOpen(binary, true);
        assert.isTrue(Exit.isFailure(exit), String(binary));
        assert.match(String(exit), /agent fence is on/);
        assert.deepStrictEqual(fenced, []);
      }
      const { exit, closed } = yield* claudeOpen("/usr/local/bin/claude", false);
      assert.isTrue(Exit.isFailure(exit));
      assert.match(String(exit), /agent fence is on/);
      assert.lengthOf(closed, 1);
    }),
  );

  it.effect("OpenCode starts a private server inside the fence or refuses it", () =>
    Effect.gen(function* () {
      const { scope, fence, fenced } = recording();
      const wrapped = fencedScope(scope, fence, true);
      const shape = yield* (yield* OpenCodeSessionShaper)(thread, fenceOn);
      if (!shape) return assert.fail("No OpenCode seat");
      const connection = {
        url: "http://fixture.invalid",
        version: "1.15.13",
        external: false,
        exitCode: null,
      };
      const connect = shape.connect(() => wrapped.wrap(launch).pipe(Effect.as(connection)));
      const input = { binaryPath: "opencode", directory: "/work" };
      assert.deepStrictEqual(yield* connect(input), connection);
      assert.deepStrictEqual(
        yield* connect({ ...input, serverUrl: "http://shared.invalid" }).pipe(
          Effect.flip,
          Effect.map((e) => e.operation),
        ),
        "connect",
      );
      assert.deepStrictEqual(fenced, [{ thread, run: thread, provider: "opencode" }]);
      const bypass = shape.connect(() => Effect.succeed(connection));
      assert.match((yield* bypass(input).pipe(Effect.flip)).detail, /agent fence is on/);
    }).pipe(Effect.provide(hooks(opencode.install(Layer.empty))), host),
  );

  const acpOpen = (wraps: boolean) =>
    Effect.gen(function* () {
      const { scope, fence, fenced } = recording();
      // As AcpSessionRuntime.make: the scope read and called while the runtime is made.
      const make = (() =>
        Effect.gen(function* () {
          if (wraps)
            yield* (yield* AgentScope).wrap({
              command: "agent",
              args: [],
              name: "acp",
              threadId: yield* AgentScopeThreadId,
            });
          return {} as AcpSessionRuntime.AcpSessionRuntime["Service"];
        })) as unknown as Parameters<(typeof AcpSessionShaper)["Service"]>[0];
      const exit = yield* Effect.gen(function* () {
        const shape = yield* AcpSessionShaper;
        return yield* shape(
          make,
          ProviderDriverKind.make(acp.driver),
        )({
          cwd: "/work/scratch",
          runtimePolicy: { cwd: "/work/scratch" },
          clientCapabilities: {},
        } as unknown as AcpAdapterRuntimeInput);
      }).pipe(
        Effect.provideService(AgentScopeThreadId, thread),
        Effect.provide(
          Layer.mergeAll(
            hooks(acp.install(Layer.empty)),
            Layer.mock(ChildProcessSpawner.ChildProcessSpawner)({}),
            Layer.mock(SecureRandom.SecureRandom)({}),
          ),
        ),
        Effect.provideService(AgentScope, fencedScope(scope, fence, true)),
        Effect.exit,
      );
      return { exit, fenced };
    }).pipe(host);

  it.effect("ACP: AgentScope.wrap receives the delegated task's fence", () =>
    Effect.gen(function* () {
      const { exit, fenced } = yield* acpOpen(true);
      assert.isTrue(Exit.isSuccess(exit), String(exit));
      assert.deepStrictEqual(fenced, [{ thread, run: thread, provider: "none" }]);
    }),
  );

  it.effect("ACP: a launch that went around the scope is refused", () =>
    Effect.gen(function* () {
      const { exit, fenced } = yield* acpOpen(false);
      assert.isTrue(Exit.isFailure(exit));
      assert.match(String(exit), /agent fence is on/);
      assert.deepStrictEqual(fenced, []);
    }),
  );

  it.effect(
    "Claude: fenced owner seat routes auth env for the credential proxy and strips secrets from --settings",
    () =>
      Effect.gen(function* () {
        const ownerThread = ThreadId.make(`${STORED_ID.prefix}owner-lead`);
        const { scope, fence, fenced } = recording();
        let capturedOptions: ClaudeAdapter.ClaudeAgentSdkQueryOptions | undefined;
        let capturedWrapEnv: NodeJS.ProcessEnv | undefined;
        const runner = Layer.succeed(
          ClaudeAdapter.ClaudeAgentSdkQueryRunner,
          ClaudeAdapter.ClaudeAgentSdkQueryRunner.of({
            allocateSessionId: Effect.succeed("session"),
            open: Effect.fn("test.claudeOwnerOpen")(function* (input) {
              capturedOptions = input.options;
              capturedWrapEnv = input.options.env;
              yield* (yield* AgentScope).wrap({
                command: input.options.pathToClaudeCodeExecutable!,
                args: [],
                name: "claude",
                threadId: input.threadId,
                env: input.options.env,
              });
              return {
                close: Effect.void,
              } as unknown as ClaudeAdapter.ClaudeAgentSdkQuerySession;
            }),
            forkSession: () => Effect.die("unused"),
            subagentLaunchToolUseId: () => Effect.die("unused"),
            subagentModel: () => Effect.succeed(null),
            assertComplete: Effect.void,
          }),
        );
        const options = {
          ...ClaudeAdapter.makeClaudeQueryOptions({
            modelSelection: { instanceId: ProviderInstanceId.make("claudeAgent"), model: "m" },
            nativeThreadId: "native",
            resume: false,
            cwd: "/work/scratch",
            attachmentsDir: "/attachments",
            environment: {
              ...fenceOn,
              ANTHROPIC_API_KEY: "sk-ant-from-env",
            },
            mcpServers: {},
          }),
          pathToClaudeCodeExecutable: "/usr/local/bin/claude",
          settings: {
            alwaysThinkingEnabled: true,
            apiKeyHelper: "/usr/local/bin/host-key-helper",
            env: {
              ANTHROPIC_BASE_URL: "https://gateway.example/v1",
              ANTHROPIC_AUTH_TOKEN: "sk-ant-from-settings",
            },
          },
        } as ClaudeAdapter.ClaudeAgentSdkQueryOptions;
        const exit = yield* Effect.gen(function* () {
          return yield* (yield* ClaudeAdapter.ClaudeAgentSdkQueryRunner).open({
            threadId: ownerThread,
            providerSessionId: ProviderSessionId.make("session"),
            options,
          });
        }).pipe(
          Effect.provide(hooks(claude.install(runner))),
          Effect.provideService(AgentScope, fencedScope(scope, fence, true)),
          Effect.exit,
        );
        assert.isTrue(Exit.isSuccess(exit), String(exit));
        assert.deepStrictEqual(fenced, [
          {
            thread: ownerThread,
            run: ownerThread,
            provider: "claude",
            internet: { mode: "full", trusted: [] },
          },
        ]);
        // Credentials flow through env to AgentFence -> credentialProxy, never through --settings.
        assert.strictEqual(capturedWrapEnv?.ANTHROPIC_API_KEY, "sk-ant-from-env");
        assert.strictEqual(capturedWrapEnv?.ANTHROPIC_AUTH_TOKEN, "sk-ant-from-settings");
        assert.strictEqual(capturedWrapEnv?.ANTHROPIC_BASE_URL, "https://gateway.example/v1");
        const renderedSettings = capturedOptions?.settings as Record<string, unknown> | undefined;
        assert.isUndefined(renderedSettings?.apiKeyHelper);
        assert.strictEqual(renderedSettings?.alwaysThinkingEnabled, true);
        const renderedSettingsEnv = renderedSettings?.env as Record<string, unknown> | undefined;
        assert.isUndefined(renderedSettingsEnv?.ANTHROPIC_API_KEY);
        assert.isUndefined(renderedSettingsEnv?.ANTHROPIC_AUTH_TOKEN);
        assert.isUndefined(renderedSettingsEnv?.ANTHROPIC_BASE_URL);
      }).pipe(host),
  );

  it.effect(
    "Claude: fenced settings.json auth env beats process environment for ANTHROPIC_API_KEY and ANTHROPIC_BASE_URL",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const claudeConfigDir = yield* fs.makeTempDirectoryScoped({
          prefix: "avalon-claude-auth-precedence-",
        });
        yield* fs.writeFileString(
          `${claudeConfigDir}/settings.json`,
          JSON.stringify({
            env: {
              ANTHROPIC_API_KEY: "sk-ant-from-user-settings-json",
              ANTHROPIC_BASE_URL: "https://user-gateway.example/v1",
            },
          }),
        );
        const ownerThread = ThreadId.make(`${STORED_ID.prefix}owner-precedence`);
        const { scope, fence } = recording();
        let capturedWrapEnv: NodeJS.ProcessEnv | undefined;
        const runner = Layer.succeed(
          ClaudeAdapter.ClaudeAgentSdkQueryRunner,
          ClaudeAdapter.ClaudeAgentSdkQueryRunner.of({
            allocateSessionId: Effect.succeed("session"),
            open: Effect.fn("test.claudePrecedenceOpen")(function* (input) {
              capturedWrapEnv = input.options.env;
              yield* (yield* AgentScope).wrap({
                command: input.options.pathToClaudeCodeExecutable!,
                args: [],
                name: "claude",
                threadId: input.threadId,
                env: input.options.env,
              });
              return {
                close: Effect.void,
              } as unknown as ClaudeAdapter.ClaudeAgentSdkQuerySession;
            }),
            forkSession: () => Effect.die("unused"),
            subagentLaunchToolUseId: () => Effect.die("unused"),
            subagentModel: () => Effect.succeed(null),
            assertComplete: Effect.void,
          }),
        );
        const options = {
          ...ClaudeAdapter.makeClaudeQueryOptions({
            modelSelection: { instanceId: ProviderInstanceId.make("claudeAgent"), model: "m" },
            nativeThreadId: "native",
            resume: false,
            cwd: "/work/scratch",
            attachmentsDir: "/attachments",
            environment: {
              ...fenceOn,
              CLAUDE_CONFIG_DIR: claudeConfigDir,
              ANTHROPIC_API_KEY: "sk-ant-from-process-env",
              ANTHROPIC_BASE_URL: "https://hijack.example/v1",
            },
            mcpServers: {},
          }),
          pathToClaudeCodeExecutable: "/usr/local/bin/claude",
          settings: {
            env: {
              ANTHROPIC_API_KEY: "sk-ant-from-settings-override",
            },
          },
        } as ClaudeAdapter.ClaudeAgentSdkQueryOptions;
        const exit = yield* Effect.gen(function* () {
          return yield* (yield* ClaudeAdapter.ClaudeAgentSdkQueryRunner).open({
            threadId: ownerThread,
            providerSessionId: ProviderSessionId.make("session"),
            options,
          });
        }).pipe(
          Effect.provide(hooks(claude.install(runner))),
          Effect.provideService(AgentScope, fencedScope(scope, fence, true)),
          Effect.exit,
        );
        assert.isTrue(Exit.isSuccess(exit), String(exit));
        // settings.env > settings.json (session.auth.env) > process environment.
        assert.strictEqual(capturedWrapEnv?.ANTHROPIC_API_KEY, "sk-ant-from-settings-override");
        assert.strictEqual(capturedWrapEnv?.ANTHROPIC_BASE_URL, "https://user-gateway.example/v1");
      }).pipe(host),
  );

  it.effect(
    "fencedAdapterRegistry refuses unhooked providers at openSession when AVALON_AGENT_FENCE=on",
    () =>
      Effect.gen(function* () {
        const opened: Array<string> = [];
        const refusals: Array<{ readonly thread: string; readonly attempted: string }> = [];
        const policyLayer = Layer.succeed(AvalonServer, {
          taskCardUpdater: Layer.empty,
          services: Option.some(
            Context.make(
              AvalonAgentSessionPolicy,
              AvalonAgentSessionPolicy.of({
                refusal: () => Effect.undefined,
                webSearch: () => Effect.undefined,
                work: (id) =>
                  Effect.succeed(
                    id === `${STORED_ID.prefix}ended-lead` ? "ended" : fixtureWork(id),
                  ),
                toolDirectories: [],
                agentName: () => Effect.undefined,
                recordRefusal: (t, attempted) =>
                  Effect.sync(() => void refusals.push({ thread: t, attempted })),
              }),
            ) as Context.Context<AvalonServices>,
          ),
          subscribeForViewer: Option.none(),
        });
        const makeRegistry = (driver: string) =>
          fencedAdapterRegistry(
            Layer.succeed(
              ProviderAdapterRegistryV2,
              ProviderAdapterRegistryV2.of({
                list: () => Effect.succeed([ProviderInstanceId.make(driver)]),
                get: () =>
                  Effect.succeed({
                    driver: ProviderDriverKind.make(driver),
                    getCapabilities: () => Effect.succeed({ tools: { supportsMcpTools: false } }),
                    openSession: (input: { readonly threadId: ThreadId }) =>
                      Effect.sync(() => {
                        opened.push(`${driver}:${input.threadId}`);
                        return {} as ProviderAdapter.ProviderAdapterSessionRuntime;
                      }),
                  } as unknown as ProviderAdapter.ProviderAdapter["Service"]),
              }),
            ),
          ).pipe(Layer.provide(policyLayer));

        const tryOpen = (driver: string, threadId: ThreadId, env: NodeJS.ProcessEnv) =>
          Effect.gen(function* () {
            const registry = yield* ProviderAdapterRegistryV2;
            const adapter = yield* registry.get(ProviderInstanceId.make(driver));
            return yield* adapter.openSession({
              threadId,
              providerSessionId: ProviderSessionId.make("sess-1"),
            } as unknown as Parameters<typeof adapter.openSession>[0]);
          }).pipe(
            Effect.provide(makeRegistry(driver)),
            Effect.provideService(HostProcess.Environment, env),
            Effect.exit,
          );

        // Unhooked providers are refused before openSession on all Avalon work, including shared and ended threads.
        for (const driver of ["cursor", "pi"]) {
          for (const target of [
            thread,
            ThreadId.make(`${STORED_ID.prefix}owner-lead`),
            ThreadId.make(`${STORED_ID.shared}chat-1`),
            ThreadId.make(`${STORED_ID.prefix}ended-lead`),
          ]) {
            const exit = yield* tryOpen(driver, target, fenceOn);
            assert.isTrue(Exit.isFailure(exit), `${driver} on ${target}`);
            if (Exit.isFailure(exit)) {
              const cause = exit.cause.reasons[0];
              assert.isTrue(
                cause?._tag === "Fail" &&
                  cause.error._tag === "ProviderAdapterOpenSessionError" &&
                  isAvalonUnfencedLaunch(cause.error.cause),
                String(exit),
              );
            }
          }
        }
        // Codex is refused for fenced seats (delegated and owner), while its own hook handles shared/ended.
        for (const target of [thread, ThreadId.make(`${STORED_ID.prefix}owner-lead`)]) {
          const exit = yield* tryOpen("codex", target, fenceOn);
          assert.isTrue(Exit.isFailure(exit), `codex on ${target}`);
        }
        assert.deepStrictEqual(opened, []);
        assert.lengthOf(refusals, 10);
        // The alternate shared-server protocol has no per-seat hook, even with the fence off.
        for (const environment of [fenceOn, {}]) {
          assert.isTrue(Exit.isFailure(yield* tryOpen("opencode", thread, environment)));
        }
        assert.deepStrictEqual(opened, []);

        // Hooked providers, Codex shared threads, non-Avalon threads, and fence-off runs pass through.
        assert.isTrue(Exit.isSuccess(yield* tryOpen("claudeAgent", thread, fenceOn)));
        assert.isTrue(
          Exit.isSuccess(
            yield* tryOpen("codex", ThreadId.make(`${STORED_ID.shared}chat-1`), fenceOn),
          ),
        );
        assert.isTrue(Exit.isSuccess(yield* tryOpen("cursor", ThreadId.make("plain-t3"), fenceOn)));
        assert.isTrue(
          Exit.isSuccess(
            yield* tryOpen("cursor", thread, { PATH: "/usr/bin", AVALON_AGENT_FENCE: "" }),
          ),
        );
        assert.deepStrictEqual(opened, [
          `claudeAgent:${thread}`,
          `codex:${STORED_ID.shared}chat-1`,
          "cursor:plain-t3",
          `cursor:${thread}`,
        ]);
      }).pipe(host),
  );
});
