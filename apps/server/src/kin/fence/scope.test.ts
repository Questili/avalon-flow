import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import {
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderSessionId,
  ThreadId,
} from "@t3tools/contracts";
import type { AcpAdapterV2RuntimeInput } from "@t3tools/provider-acp/server/adapter";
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
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as ServerConfig from "../../config.ts";
import * as ClaudeAdapterV2 from "../../orchestration-v2/Adapters/ClaudeAdapterV2.ts";
import { ServerSettingsService } from "../../serverSettings.ts";
import { KinServer, type Services as KinServices } from "../KinServer.ts";
import { fixtureWork } from "../lead/turn/conformance.testkit.ts";
import { acp } from "../lead/turn/providers/acp.ts";
import { claude } from "../lead/turn/providers/claude.ts";
import { KinAgentSessionPolicy } from "../lead/sessionPolicy.ts";
import type { AgentFenceShape } from "./AgentFence.ts";
import {
  agentFenceProvider,
  fencedScope,
  KinSessionFence,
  type KinSessionFenceSlot,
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
const slot = (): KinSessionFenceSlot => ({ request, claimed: false });

describe("Kin agent scope", () => {
  it.effect("routes a session's fence through AgentFence once the owner switched it on", () =>
    Effect.gen(function* () {
      const { scope, fence, inner, fenced } = recording();
      const wrapped = fencedScope(scope, fence, true);
      const session = slot();
      const viaSession = yield* wrapped
        .wrap(launch)
        .pipe(Effect.provideService(KinSessionFence, session));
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
      yield* wrapped.wrap(launch).pipe(Effect.provideService(KinSessionFence, session));
      yield* wrapped.wrap({ ...launch, fence: request });
      assert.deepStrictEqual(fenced, []);
      assert.deepStrictEqual(inner, [undefined, undefined]);
      assert.isFalse(session.claimed);
    }),
  );

  it("names only the sign-in lists the runner knows", () => {
    assert.strictEqual(agentFenceProvider("claudeAgent"), "claude");
    assert.strictEqual(agentFenceProvider("codex"), "codex");
    for (const driver of ["acpRegistry", "antigravity", "cursor", "opencode"])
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

/** A delegated task's session through the real Kin hooks, with the owner's switch on. */
describe("Kin provider hooks fence a delegated launch", () => {
  const thread = ThreadId.make("task-from-lead");
  const fenceOn = { PATH: "/usr/bin", HOME: "/home/kin", KIN_AGENT_FENCE: "on" };
  const kinServer = Layer.succeed(KinServer, {
    taskCardUpdater: Layer.empty,
    services: Option.some(
      Context.make(
        KinAgentSessionPolicy,
        KinAgentSessionPolicy.of({
          refusal: () => Effect.undefined,
          webSearch: () => Effect.undefined,
          work: (id) => Effect.succeed(fixtureWork(id)),
          toolDirectories: [],
          agentName: () => Effect.undefined,
        }),
      ) as Context.Context<KinServices>,
    ),
    subscribeForViewer: Option.none(),
  });
  const hooks = <A, E, R>(layer: Layer.Layer<A, E, R>) =>
    layer.pipe(
      Layer.provide(kinServer),
      Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ KIN_ENABLED: true }))),
      Layer.provide(ServerSettingsService.layerTest()),
    );
  const host = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.provideService(HostProcess.Environment, fenceOn),
      Effect.scoped,
      Effect.provide(
        ServerConfig.layerTest(process.cwd(), { prefix: "kin-fence-hooks-" }).pipe(
          Layer.provideMerge(NodeServices.layer),
        ),
      ),
    );

  const claudeOpen = (binary: string | undefined, wraps: boolean) =>
    Effect.gen(function* () {
      const { scope, fence, fenced } = recording();
      const closed: Array<true> = [];
      // As ClaudeAdapterV2's open: the scope read and called inside the open itself.
      const runner = Layer.succeed(
        ClaudeAdapterV2.ClaudeAgentSdkQueryRunner,
        ClaudeAdapterV2.ClaudeAgentSdkQueryRunner.of({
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
            } as unknown as ClaudeAdapterV2.ClaudeAgentSdkQuerySession;
          }),
          forkSession: () => Effect.die("unused"),
          subagentLaunchToolUseId: () => Effect.die("unused"),
          subagentModel: () => Effect.succeed(null),
          assertComplete: Effect.void,
        }),
      );
      const options = {
        ...ClaudeAdapterV2.makeClaudeQueryOptions({
          modelSelection: { instanceId: ProviderInstanceId.make("claudeAgent"), model: "m" },
          nativeThreadId: "native",
          resume: false,
          cwd: "/work/scratch",
          attachmentsDir: "/attachments",
          environment: fenceOn,
          mcpServers: {},
        }),
        pathToClaudeCodeExecutable: binary,
      } as ClaudeAdapterV2.ClaudeAgentSdkQueryOptions;
      const exit = yield* Effect.gen(function* () {
        return yield* (yield* ClaudeAdapterV2.ClaudeAgentSdkQueryRunner).open({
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
        } as unknown as AcpAdapterV2RuntimeInput);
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
});
