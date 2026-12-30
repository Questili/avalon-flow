import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import {
  MessageId,
  NodeId,
  ProjectId,
  ProviderSessionId,
  RunAttemptId,
  RunId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { AgentScopeThreadId } from "@t3tools/shared/AgentScope";
import { resolveSelfInvocation } from "@t3tools/shared/nodeRuntime";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as EffectAcpErrors from "effect-acp/errors";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as McpProviderSessions from "@t3tools/provider-core/server/McpProviderSessions";
import * as TestProviderHost from "@t3tools/provider-testing/TestProviderHost";
import type * as AcpSessionRuntime from "@t3tools/provider-acp/server/AcpSessionRuntime";
import { AcpSessionShaper } from "@t3tools/provider-acp/server/adapter";
import { makeAntigravityAcpRuntime } from "../../provider/acp/AntigravityAcpSupport.ts";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import {
  type AntigravityAdapterRuntimeInput,
  makeAntigravityAcpAdapterFlavor,
  makeAntigravityAdapter,
} from "./AntigravityAdapter.ts";
import * as ProviderHost from "@t3tools/provider-core/server/ProviderHost";
import type { AcpAdapterRuntimeInput } from "@t3tools/provider-acp/server/adapter";
import { antigravitySeatProfile } from "../../avalon/lead/turn/providers/antigravitySeatProfile.ts";

const layerSession = Layer.mergeAll(
  IdAllocator.layer,
  McpProviderSessions.layer,
  TestProviderHost.layer(),
).pipe(Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)));

describe("AntigravityAdapter session system prompt", () => {
  it.effect.each(["1.5.1"])(
    "passes the shaped Antigravity session capabilities to the runtime on %s",
    (agentVersion) =>
      Effect.gen(function* () {
        const childProcessSpawner = yield* ChildProcessSpawner.ChildProcessSpawner;
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const crypto = yield* SecureRandom.SecureRandom;
        const mockAgentPath = yield* path.fromFileUrl(
          new URL("../../../scripts/acp-mock-agent.ts", import.meta.url),
        );
        const logs = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-antigravity-log-" });
        const requestLog = path.join(logs, "requests.ndjson");
        type RuntimeService = AcpSessionRuntime.AcpSessionRuntime["Service"];
        const promptReceived = yield* Deferred.make<Parameters<RuntimeService["prompt"]>[0]>();
        const instanceId = ProviderInstanceId.make("antigravity-system-prompt-test");
        const sessionInstructions = "Invented session instructions";
        const driverSeen = yield* Ref.make<string | undefined>(undefined);
        const runtimeInputSeen = yield* Deferred.make<AntigravityAdapterRuntimeInput>();
        const adapter = yield* makeAntigravityAdapter({
          instanceId,
          selfInvocation: yield* resolveSelfInvocation(),
          makeRuntime: (input) =>
            makeAntigravityAcpRuntime({
              ...input,
              childProcessSpawner,
              spawn: {
                command: process.execPath,
                args: [mockAgentPath],
                cwd: input.cwd,
                env: {
                  T3_ACP_ANTIGRAVITY: "1",
                  T3_ACP_AGENT_VERSION: agentVersion,
                  T3_ACP_REQUEST_LOG_PATH: requestLog,
                  T3_ACP_HANG_PROMPT_FOREVER: "1",
                },
              },
            }).pipe(
              Effect.provideService(SecureRandom.SecureRandom, crypto),
              Effect.tap(() => Deferred.succeed(runtimeInputSeen, input)),
              Effect.map((runtime): RuntimeService => ({
                ...runtime,
                prompt: (request) =>
                  Deferred.succeed(promptReceived, request).pipe(
                    Effect.andThen(runtime.prompt(request)),
                  ),
              })),
            ),
          withProcess: (_stop, task) => task,
          defaultModel: Effect.undefined,
        }).pipe(
          Effect.provideService(
            AcpSessionShaper,
            (make, driver) => (input) =>
              Ref.set(driverSeen, driver).pipe(
                Effect.andThen(
                  make({
                    ...input,
                    clientCapabilities: {
                      ...input.clientCapabilities,
                      fs: { readTextFile: false },
                    },
                    sessionSystemPromptAppend: sessionInstructions,
                  }),
                ),
              ),
          ),
        );
        const workspace = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-ag-sp-" });
        const runtimePolicy = ProviderAdapter.ProviderAdapterRuntimePolicy.make({
          runtimeMode: "full-access",
          interactionMode: "default",
          cwd: workspace,
        });
        const threadId = ThreadId.make("thread-antigravity-system-prompt");
        const modelSelection = { instanceId, model: "gemini-test-low" } as const;
        const session = yield* adapter.openSession({
          threadId,
          providerSessionId: ProviderSessionId.make("provider-session-antigravity-system-prompt"),
          modelSelection,
          runtimePolicy,
        });
        const providerThread = yield* session.ensureThread({
          threadId,
          modelSelection,
          runtimePolicy,
        });
        const now = yield* DateTime.now;
        yield* session
          .startTurn({
            appThread: {
              createdBy: "user",
              creationSource: "web",
              id: threadId,
              projectId: ProjectId.make("project-antigravity-system-prompt"),
              title: "Antigravity system prompt",
              providerInstanceId: instanceId,
              modelSelection,
              runtimeMode: "full-access",
              interactionMode: "default",
              branch: null,
              worktreePath: null,
              activeProviderThreadId: providerThread.id,
              lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: threadId },
              forkedFrom: null,
              createdAt: now,
              updatedAt: now,
              archivedAt: null,
              settledOverride: null,
              settledAt: null,
              lastVisitedAt: null,
              deletedAt: null,
            },
            threadId,
            runId: RunId.make("run-antigravity-system-prompt"),
            runOrdinal: 1,
            providerTurnOrdinal: 1,
            attemptId: RunAttemptId.make("attempt-antigravity-system-prompt"),
            rootNodeId: NodeId.make("node-antigravity-system-prompt"),
            providerThread,
            message: {
              createdBy: "user",
              creationSource: "web",
              messageId: MessageId.make("message-antigravity-system-prompt"),
              text: "open a PR",
              attachments: [],
            },
            modelSelection,
            runtimePolicy,
          })
          .pipe(Effect.forkScoped);

        const seen = yield* Deferred.await(runtimeInputSeen);
        assert.strictEqual(yield* Ref.get(driverSeen), "antigravity");
        assert.strictEqual(seen.sessionSystemPromptAppend, sessionInstructions);
        assert.isFalse(seen.clientFileReads);

        const sent = JSON.stringify((yield* Deferred.await(promptReceived)).prompt);
        const sessionNew = (yield* fileSystem.readFileString(requestLog))
          .trim()
          .split("\n")
          .map((line) => JSON.parse(line) as { method?: string; params?: { _meta?: unknown } })
          .find((request) => request.method === "session/new");
        assert.isDefined(sessionNew);
        const append = JSON.stringify(sessionNew?.params?._meta ?? null);
        assert.notInclude(append, "systemPrompt");
        assert.include(sent, "<pull_request_linking>");
        assert.include(sent, "through the Antigravity harness, as gemini-test-low");
      }).pipe(Effect.provide(layerSession)),
  );
});

describe("AntigravityAdapter fork after the agent was lost", () => {
  it.effect(
    "restarts the agent as the thread the fork opens, so a seat never runs on the source's profile",
    () =>
      Effect.gen(function* () {
        const childProcessSpawner = yield* ChildProcessSpawner.ChildProcessSpawner;
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const crypto = yield* SecureRandom.SecureRandom;
        const mockAgentPath = yield* path.fromFileUrl(
          new URL("../../../scripts/acp-mock-agent.ts", import.meta.url),
        );
        const instanceId = ProviderInstanceId.make("antigravity-fork-restart-test");
        const launchedFor: Array<string | undefined> = [];
        const terminations: Array<AntigravityAdapterRuntimeInput["onTermination"]> = [];
        const adapter = yield* makeAntigravityAdapter({
          instanceId,
          selfInvocation: yield* resolveSelfInvocation(),
          makeRuntime: (input) =>
            Effect.sync(() => terminations.push(input.onTermination)).pipe(
              Effect.andThen(
                makeAntigravityAcpRuntime({
                  ...input,
                  childProcessSpawner,
                  spawn: {
                    command: process.execPath,
                    args: [mockAgentPath],
                    cwd: input.cwd,
                    env: { T3_ACP_ANTIGRAVITY: "1", T3_ACP_SESSION_LIFECYCLE: "1" },
                  },
                }),
              ),
              Effect.provideService(SecureRandom.SecureRandom, crypto),
            ),
          withProcess: (_stop, task) => task,
          defaultModel: Effect.undefined,
        }).pipe(
          Effect.provideService(
            AcpSessionShaper,
            (make) => (input) =>
              AgentScopeThreadId.pipe(
                Effect.tap((thread) => Effect.sync(() => launchedFor.push(thread))),
                Effect.andThen(make(input)),
              ),
          ),
        );
        const workspace = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-ag-fork-" });
        const runtimePolicy = ProviderAdapter.ProviderAdapterRuntimePolicy.make({
          runtimeMode: "approval-required",
          interactionMode: "default",
          cwd: workspace,
        });
        const source = ThreadId.make("thread-antigravity-fork-source");
        const target = ThreadId.make("thread-antigravity-fork-target");
        const modelSelection = { instanceId, model: "gemini-test-low" } as const;
        const session = yield* adapter.openSession({
          threadId: source,
          providerSessionId: ProviderSessionId.make("provider-session-antigravity-fork"),
          modelSelection,
          runtimePolicy,
        });
        const sourceProviderThread = yield* session.ensureThread({
          threadId: source,
          modelSelection,
          runtimePolicy,
        });
        assert.deepStrictEqual(launchedFor, [source]);
        yield* terminations[0]!(
          new EffectAcpErrors.AcpTransportError({ detail: "Injected agent exit", cause: "test" }),
        );
        yield* session.forkThread({ sourceProviderThread, targetThreadId: target });
        assert.deepStrictEqual(launchedFor, [source, target]);
      }).pipe(Effect.provide(layerSession)),
  );
});

describe("AntigravityAdapter readers for a company seat", () => {
  it.effect("finds a seat's detached subagents still at work in the seat's profile", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fileSystem.makeTempDirectoryScoped({ prefix: "avalon-ag-seat-readers-" });
      const profile = path.join(root, "profile");
      const session = "7d40e54d-5977-4239-940b-246cdd81a12b";
      const child = "a357bf2720914589dd1ec49f7a816115";
      const brain = path.join(antigravitySeatProfile(profile), "antigravity-acp", "brain");
      const writeJson = (segments: ReadonlyArray<string>, value: unknown) =>
        fileSystem
          .makeDirectory(path.dirname(path.join(brain, ...segments)), { recursive: true })
          .pipe(
            Effect.andThen(
              fileSystem.writeFileString(path.join(brain, ...segments), JSON.stringify(value)),
            ),
          );
      yield* writeJson([session, ".system_generated", "subagents", `${child}.json`], {
        conversationId: child,
        subagentDescriptor: { typeName: "research", role: "Readme Reader" },
        state: "SUBAGENT_STATE_ALIVE",
      });
      yield* writeJson([child, ".system_generated", "messages", "launch.json"], {
        sender: session,
        content: "Read README.md",
        sourceMetadata: {
          tool: { conversationId: session, toolCall: { id: "call_seat", name: "invoke_subagent" } },
        },
      });
      const flavor = makeAntigravityAcpAdapterFlavor({
        instanceId: ProviderInstanceId.make("antigravity-seat-readers"),
        selfInvocation: yield* resolveSelfInvocation(),
        makeRuntime: () =>
          Effect.succeed({
            start: () => Effect.succeed({ sessionId: session }),
          } as unknown as AcpSessionRuntime.AcpSessionRuntime["Service"]),
        withProcess: (_stop, task) => task,
        defaultModel: Effect.undefined,
        profileDirectory: profile,
        random: yield* SecureRandom.SecureRandom,
        fileSystem,
        path,
        host: yield* ProviderHost.ProviderHost,
      });
      const runtime = yield* flavor.makeRuntime({
        cwd: root,
        isolatedProfile: true,
      } as unknown as AcpAdapterRuntimeInput);
      yield* runtime.start();
      const atWork = yield* flavor.outlivingSubagentsAtWork!({ sessionId: session });
      assert.deepStrictEqual(
        atWork.map((work) => work.childSessionId),
        [child],
      );
    }).pipe(Effect.scoped, Effect.provide(layerSession)),
  );
});
