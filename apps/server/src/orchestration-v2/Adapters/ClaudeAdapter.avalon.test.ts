// Avalon Flow's Claude adapter cases. T3 keeps its own in ClaudeAdapter.test.ts, whose harness is
// private to that file, so this one opens the same fake query runner through the shared harness.
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { ProviderSessionId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { ORCHESTRATION_V2_PROVIDER_PROCESS_START_FAILURE_CODE } from "@t3tools/contracts/orchestrationV2";
import { ClaudeSettings } from "@t3tools/contracts/settings";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as ProviderEventLoggers from "@t3tools/provider-core/server/ProviderEventLoggers";
import { makeProviderFailure } from "@t3tools/provider-core/server/failure";
import * as AdapterHarness from "@t3tools/provider-testing/adapterHarness";
import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as SecureRandom from "effect/crypto/SecureRandom";

import * as ToolStarts from "../../avalon/reply/ToolBlockStarts.ts";
import { isClaudeThinkingItem } from "../../avalon/reply/claudeThinkingItem.ts";
import * as PortScanner from "../../preview/PortScanner.ts";
import * as ClaudeAdapter from "./ClaudeAdapter.ts";
import { makeFakeClaudeCli } from "./ClaudeAdapter.testkit.ts";
import {
  ClaudeSdkFrames,
  claudeRunnerError,
  makeFakeClaudeQueryRunner,
  type FakeClaudeQueryOptions,
} from "./ClaudeQueryFake.ts";

const layerAdapterTest = AdapterHarness.testLayer();
const F = ClaudeSdkFrames;

const THREAD_ID = ThreadId.make("thread-claude-avalon-test");
const NATIVE_SESSION = "11111111-1111-4111-8111-111111111111";
const MODEL_SELECTION: ModelSelection = {
  instanceId: ClaudeAdapter.CLAUDE_DEFAULT_INSTANCE_ID,
  model: "claude-sonnet-4-6",
  options: [{ id: "effort", value: "ultrathink" }],
};
const RUNTIME_POLICY = ProviderAdapter.ProviderAdapterRuntimePolicy.make({
  runtimeMode: "full-access",
  interactionMode: "default",
  cwd: "/workspace",
});
const START_FAILURE_MESSAGE =
  "The provider could not start this turn. Retry the turn; if it keeps failing, check the provider setup and server logs.";

const DEFAULT_CLAUDE_SETTINGS = Schema.decodeSync(ClaudeSettings)({});

const openClaude = Effect.fn("ClaudeAdapter.avalon.test.open")(function* (
  options: {
    readonly fileSystem?: FileSystem.FileSystem;
    readonly query?: FakeClaudeQueryOptions;
    /** The session each process, in the order they open, is a copy of. */
    readonly copiedFrom?: ReadonlyArray<string | undefined>;
  } = {},
) {
  const fileSystem = options.fileSystem ?? (yield* FileSystem.FileSystem);
  const attachmentsDir = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-claude-avalon-" });
  const fake = yield* makeFakeClaudeQueryRunner({
    sessionId: NATIVE_SESSION,
    manual: true,
    ...options.query,
  });
  let opened = 0;
  const adapter = yield* ClaudeAdapter.makeClaudeAdapter({
    instanceId: ClaudeAdapter.CLAUDE_DEFAULT_INSTANCE_ID,
    settings: DEFAULT_CLAUDE_SETTINGS,
    environment: {},
    attachmentsDir,
    fileSystem,
    path: yield* Path.Path,
    random: yield* SecureRandom.SecureRandom,
    idAllocator: yield* IdAllocator.IdAllocatorV2,
    queryRunner: {
      ...fake.runner,
      open: (input) =>
        fake.runner.open(input).pipe(
          Effect.map((query) => {
            const copiedFrom = options.copiedFrom?.[opened++];
            return copiedFrom === undefined ? query : { ...query, copiedFrom };
          }),
        ),
    },
    resolveSettings: async () => ({ effective: {}, provenance: {}, sources: [] }),
  });
  const openThread = Effect.fnUntraced(function* (threadId: ThreadId) {
    const harness = yield* AdapterHarness.open(adapter, {
      threadId,
      providerSessionId: ProviderSessionId.make(`provider-session-${threadId}`),
      modelSelection: MODEL_SELECTION,
      runtimePolicy: RUNTIME_POLICY,
      promptSuggestions: Effect.succeed(false),
      backgroundCompaction: Effect.succeed(false),
    });
    const thread = yield* harness.ensureThread({
      threadId,
      title: "Claude test thread",
      modelSelection: MODEL_SELECTION,
      runtimePolicy: RUNTIME_POLICY,
    });
    return { harness, thread };
  });
  return { ...(yield* openThread(THREAD_ID)), openThread, claude: fake.controller };
});

describe("ClaudeAdapter native resume history", () => {
  it("selects the native history head for parallel calls with a completed action and an interrupted sibling", () => {
    const entry = (uuid: string, type: string, content: unknown) => ({
      uuid,
      type,
      message: { content },
    });
    assert.equal(
      ClaudeAdapter.claudeResumeSessionAt([
        entry("prompt", "user", "Run the task"),
        entry("both", "assistant", [
          { type: "tool_use", id: "done", name: "Write", input: {} },
          { type: "tool_use", id: "pending", name: "Bash", input: {} },
        ]),
        entry("completed-tool", "user", [
          { type: "tool_result", tool_use_id: "done", content: "Saved", is_error: false },
        ]),
        entry("stopped-tool", "user", [
          {
            type: "tool_result",
            tool_use_id: "pending",
            content: "The user doesn't want to proceed with this tool use. STOP",
            is_error: true,
          },
        ]),
        entry("stop", "user", "[Request interrupted by user for tool use]"),
        entry("stop-again", "user", "[Request interrupted by user]"),
      ]),
      "stopped-tool",
    );
  });
});

describe("ClaudeAdapter usage of a copied session", () => {
  const COPY = "22222222-2222-4222-8222-222222222222";
  const SEARCH = "claude-haiku-4-5";
  const zero = { cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
  /** A result as Claude Code reports it: what the turn itself used, and the session's totals. */
  const result = (
    own: readonly [number, number],
    totals: Record<string, readonly [number, number]>,
  ) =>
    F.result({
      result: "OK",
      usage: { ...zero, input_tokens: own[0], output_tokens: own[1] },
      modelUsage: Object.fromEntries(
        Object.entries(totals).map(([model, [inputTokens, outputTokens]]) => [
          model,
          {
            inputTokens,
            outputTokens,
            cacheReadInputTokens: 0,
            cacheCreationInputTokens: 0,
            webSearchRequests: 0,
            costUSD: 0,
            contextWindow: 200_000,
            maxOutputTokens: 32_000,
          },
        ]),
      ),
    });

  it.effect.each([true, false])(
    "charges a copy only for its own work (source measured here: %s)",
    (measured) =>
      Effect.gen(function* () {
        const ids = [NATIVE_SESSION, COPY];
        const h = yield* openClaude({
          query: { allocateSessionId: Effect.sync(() => ids.shift() ?? COPY) },
          copiedFrom: [undefined, measured ? NATIVE_SESSION : "opened before a restart"],
        });
        const earlier = yield* h.thread.startTurn("Earlier.");
        yield* h.claude.emitAll([
          F.init({ claude_code_version: "2.1.355" }),
          result([1147, 9], { [MODEL_SELECTION.model]: [1147, 9] }),
        ]);
        yield* h.harness.awaitTerminal(earlier);

        const copy = yield* h.openThread(ThreadId.make("thread-claude-avalon-copy"));
        yield* copy.thread.startTurn("On a copy.");
        // Its totals begin with the source's 1,147. Its web search is only in the totals.
        yield* h.claude.emitAll([
          F.init({ claude_code_version: "2.1.355", session_id: COPY }),
          result([590, 5], { [MODEL_SELECTION.model]: [1737, 14], [SEARCH]: [13_225, 524] }),
        ]);
        const { providerTurn } = yield* copy.harness.awaitEventOf(
          "provider_turn.updated",
          (event) => event.providerTurn.status === "completed",
        );
        assert.include(providerTurn.turnTokenUsage ?? {}, { inputTokens: 590, outputTokens: 5 });
        assert.deepEqual(
          providerTurn.turnTokenUsage?.otherUsage,
          measured ? { inputTokens: 13_225, outputTokens: 524 } : undefined,
        );
      }).pipe(Effect.provide(layerAdapterTest)),
  );
});

describe("ClaudeAdapter turns whose query ends before they attach", () => {
  it.effect.each([
    {
      name: "its stream ends without a frame",
      error: null,
      code: ORCHESTRATION_V2_PROVIDER_PROCESS_START_FAILURE_CODE,
    },
    {
      name: "its CLI exits with code 127",
      error: () =>
        claudeRunnerError("fromAsyncIterable", "Claude Code process exited with code 127"),
      code: ORCHESTRATION_V2_PROVIDER_PROCESS_START_FAILURE_CODE,
    },
    {
      name: "Claude Code reports the conversation gone",
      error: () =>
        new ClaudeAdapter.ClaudeAgentSdkQueryRunnerError({
          method: "fromAsyncIterable",
          cause: new ClaudeAdapter.ClaudeConversationNotFoundError({
            cause: new Error("Claude Code process exited with code 1"),
          }),
        }),
      code: null,
    },
  ])("fails the turn instead of hanging when $name", ({ error, code }) =>
    Effect.gen(function* () {
      const baseFs = yield* FileSystem.FileSystem;
      const firstQueryEnded = yield* Deferred.make<void>();
      let opened = 0;
      const h = yield* openClaude({
        // startTurn reads settings between opening the query and attaching the turn; holding that
        // read until the first query has ended keeps the exit ahead of the attach.
        fileSystem: {
          ...baseFs,
          readFileString: (filePath, encoding) =>
            opened === 1 && filePath.endsWith("settings.json")
              ? Deferred.await(firstQueryEnded).pipe(
                  Effect.andThen(baseFs.readFileString(filePath, encoding)),
                )
              : baseFs.readFileString(filePath, encoding),
        },
        query: {
          onOpen: (_input, ctrl, processIndex) => {
            opened = processIndex + 1;
            if (processIndex !== 0) return Effect.void;
            return (error === null ? ctrl.endProcess(0) : ctrl.failProcess(0, error())).pipe(
              Effect.andThen(Deferred.succeed(firstQueryEnded, undefined)),
              Effect.asVoid,
            );
          },
        },
      });
      const started = yield* h.thread.startTurn("Continue with the plan.").pipe(Effect.exit);
      assert.isTrue(Exit.isFailure(started));
      if (!Exit.isFailure(started)) return;
      const failure = makeProviderFailure({ cause: started.cause, class: "provider_error" });
      assert.strictEqual(failure.code, code);
      if (code === null) return;
      assert.strictEqual(failure.message, START_FAILURE_MESSAGE);
      if (error === null) {
        assert.include(
          Cause.pretty(started.cause),
          ClaudeAdapter.CLAUDE_QUERY_ENDED_BEFORE_TURN_DETAIL,
        );
      }
    }).pipe(Effect.provide(layerAdapterTest)),
  );
});

describe("ClaudeAdapter SDK session identity and startup", () => {
  const t3McpServer = {
    type: "http" as const,
    url: "http://127.0.0.1:43123/mcp",
    headers: { Authorization: "Bearer dummy-mcp-credential" },
  };
  const withSdkQueryRunner = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.scoped,
      Effect.provide(ClaudeAdapter.layerQueryRunner.pipe(Layer.provide(PortScanner.layerTest))),
      Effect.provideService(
        ProviderEventLoggers.ProviderEventLoggers,
        ProviderEventLoggers.NoOpProviderEventLoggers,
      ),
      Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
    );

  it.effect("passes fresh, resumed and chosen-id fork identities to the SDK", () =>
    withSdkQueryRunner(
      Effect.gen(function* () {
        type Options = ClaudeAdapter.ClaudeAgentSdkQueryOptions;
        const base = {
          model: "claude-sonnet-4-6",
          permissionMode: "default",
          tools: [],
        } satisfies Pick<Options, "model" | "permissionMode" | "tools">;
        // @ts-expect-error A chosen id can accompany resume only for an explicit fork.
        const invalid: Options = { ...base, sessionId: "new", resume: "clean" };
        assert.isUndefined(invalid.forkSession);
        const variants: ReadonlyArray<readonly [Options, ReadonlyArray<string>]> = [
          [{ ...base, sessionId: "new" }, ["--session-id", "new"]],
          [{ ...base, resume: "clean" }, ["--resume", "clean"]],
          [
            { ...base, sessionId: "new", resume: "clean", forkSession: true },
            ["--session-id", "new", "--resume", "clean", "--fork-session"],
          ],
        ];
        const runner = yield* ClaudeAdapter.ClaudeAgentSdkQueryRunner;
        for (const [options, expected] of variants) {
          const cli = makeFakeClaudeCli();
          const session = yield* runner.open({
            threadId: ThreadId.make("sdk-identity"),
            providerSessionId: ProviderSessionId.make("sdk-identity"),
            options: {
              ...options,
              mcpServers: { "t3-code": t3McpServer },
              pathToClaudeCodeExecutable: "/opt/claude/cli.js",
              spawnClaudeCodeProcess: cli.spawn,
            },
          });
          yield* session.close;
          const args = cli.spawns[0]?.args ?? [];
          const actual = ["--session-id", "--resume", "--fork-session"].flatMap((flag) => {
            const index = args.indexOf(flag);
            if (index >= 0) {
              return flag === "--fork-session" ? [flag] : args.slice(index, index + 2);
            }
            const pair = args.find((arg) => arg.startsWith(`${flag}=`));
            return pair === undefined ? [] : [flag, pair.slice(flag.length + 1)];
          });
          assert.deepEqual(actual, expected, args.join(" "));
        }
      }),
    ),
  );

  it.effect("reopens a saved Claude session once when its CLI exits during initialization", () =>
    withSdkQueryRunner(
      Effect.gen(function* () {
        const cli = makeFakeClaudeCli(true, true);
        const runner = yield* ClaudeAdapter.ClaudeAgentSdkQueryRunner;
        const session = yield* runner.open({
          threadId: ThreadId.make("thread-claude-mcp-channel"),
          providerSessionId: ProviderSessionId.make("provider-session-claude-mcp-channel"),
          options: {
            ...ClaudeAdapter.makeClaudeQueryOptions({
              modelSelection: MODEL_SELECTION,
              nativeThreadId: "native-thread-claude-mcp-channel",
              title: "Existing T3 title",
              resume: true,
              cwd: null,
              environment: { PATH: "/usr/bin" },
              mcpServers: { "t3-code": t3McpServer },
            }),
            pathToClaudeCodeExecutable: "/opt/claude/cli.js",
            spawnClaudeCodeProcess: cli.spawn,
          },
        });
        yield* session.close;

        assert.lengthOf(cli.spawns, 2);
        for (const spawn of cli.spawns) {
          assert.include(spawn.args, "--resume=native-thread-claude-mcp-channel");
        }
        assert.lengthOf(
          cli.controlRequests.filter(
            (request) => Reflect.get(request, "subtype") === "mcp_set_servers",
          ),
          1,
        );
      }),
    ),
  );
});

describe("ClaudeAdapter replies, failures and usage Avalon Flow reads", () => {
  it.effect("reports only the tool name at block start without changing the turn items", () =>
    Effect.gen(function* () {
      const starts = yield* ToolStarts.ToolBlockStarts;
      const offered: Array<ToolStarts.ToolBlockStart> = [];
      yield* starts.listen((start) =>
        Effect.sync(() => {
          offered.push(start);
        }),
      );
      const toolName = "mcp__avalon__doc_create";
      const toolUseId = "toolu_kickoff";
      const block = { type: "tool_use", name: toolName, id: toolUseId };
      // Frame uuids are fixed so both replays can be compared item for item.
      const stream = (event: Record<string, unknown>) =>
        F.streamDelta(event, { uuid: "tool-stream" });
      const replay = Effect.fnUntraced(function* (partial: boolean) {
        const h = yield* openClaude();
        const turn = yield* h.thread.startTurn("Write a doc");
        if (partial) {
          yield* h.claude.emitAndWait(
            stream({ type: "message_start", message: { id: "doc-message" } }),
          );
          yield* h.claude.emitAndWait(
            stream({
              type: "content_block_start",
              index: 0,
              content_block: { ...block, input: {} },
            }),
          );
          assert.deepInclude(offered[0], { toolUseId, toolName });
          assert.isEmpty(h.harness.eventsOf("turn_item.updated"));
          yield* h.claude.emitAndWait(
            stream({
              type: "content_block_delta",
              index: 0,
              delta: { type: "input_json_delta", partial_json: '{"body":"private draft"}' },
            }),
          );
          yield* h.claude.emitAndWait(stream({ type: "content_block_stop", index: 0 }));
          assert.lengthOf(offered, 1);
        }
        yield* h.claude.emitAll([
          F.assistantToolUse(
            { id: toolUseId, name: toolName, input: { body: "private draft" } },
            { uuid: "doc-snapshot", messageId: "doc-message" },
          ),
          F.toolResult({ toolUseId, content: "D-1" }, { uuid: "doc-result" }),
          F.result({ uuid: "turn-result", result: "" }),
        ]);
        yield* turn.awaitTerminal();
        const items = h.harness.eventsOf("turn_item.updated").map((event) => event.turnItem);
        return { items, input: turn.input };
      }, Effect.scoped);
      const baseline = yield* replay(false);
      const streamed = yield* replay(true);
      assert.isNotEmpty(baseline.items);
      assert.strictEqual(JSON.stringify(streamed.items), JSON.stringify(baseline.items));
      assert.deepStrictEqual(offered, [
        {
          threadId: streamed.input.threadId,
          messageId: streamed.input.message.messageId,
          providerTurnId: streamed.items.find((item) => item.nativeItemRef?.nativeId === toolUseId)
            ?.providerTurnId,
          toolUseId,
          toolName,
        },
      ]);
    }).pipe(Effect.provide(Layer.merge(layerAdapterTest, ToolStarts.layer))),
  );

  // Avalon run 4: Opus put its answer's gist in a second thinking block, called a tool, then wrote
  // the answer itself. The gist shows as text, and stays known as thinking for those who need it.
  it.effect("marks reasoning a Claude 5.1+ update shows as text as a thinking item", () =>
    Effect.gen(function* () {
      const h = yield* openClaude();
      const turn = yield* h.thread.startTurn("Where did we send the Orbit invoice?");
      const gist = "The Orbit invoice went out to Anita from hello@.";
      const answer = "It went to Anita from hello@. On mail, I can search, read and draft replies.";
      const snapshot = (messageId: string, content: ReadonlyArray<Record<string, unknown>>) =>
        F.assistantText("", { messageId, model: "claude-opus-5-5", content });
      yield* h.claude.emitAll([
        snapshot("gist-message", [
          { type: "thinking", thinking: "Reading the sent record.", signature: "sig" },
        ]),
        snapshot("gist-message", [{ type: "thinking", thinking: gist, signature: "sig" }]),
        snapshot("gist-message", [
          { type: "tool_use", id: "end-1", name: "mcp__avalon__avalon_journal", input: {} },
        ]),
        snapshot("answer-message", [{ type: "text", text: answer }]),
        F.result({ result: answer }),
      ]);
      yield* turn.awaitTerminal();
      const said = new Map(
        h.harness
          .eventsOf("turn_item.updated")
          .flatMap((event) =>
            event.turnItem.type === "assistant_message"
              ? [[event.turnItem.id, event.turnItem] as const]
              : [],
          ),
      );
      assert.deepEqual(
        [...said.values()].map((item) => [item.text, isClaudeThinkingItem(item)]),
        [
          [gist, true],
          [answer, false],
        ],
      );
    }).pipe(Effect.provide(layerAdapterTest)),
  );

  it.effect("codes an expired Claude login as authentication_failed", () =>
    Effect.gen(function* () {
      const h = yield* openClaude();
      const turn = yield* h.thread.startTurn("Continue.");
      yield* h.claude.emitAll([
        F.assistantError("authentication_failed"),
        F.result({ result: "API Error: 401 Credentials expired.", terminalReason: "api_error" }),
      ]);
      const terminal = yield* turn.awaitTerminal();
      assert.equal(terminal.status, "failed");
      if (terminal.status !== "failed") return;
      assert.equal(terminal.failure.code, "authentication_failed");
    }).pipe(Effect.provide(layerAdapterTest)),
  );

  // Compaction reports a context size, not a request; the turn so far stays on the update,
  // since the stored turn keeps only the latest one and a cancel copies it.
  it.effect("keeps the turn's usage so far on a compaction update", () =>
    Effect.gen(function* () {
      const h = yield* openClaude();
      const turn = yield* h.thread.startTurn("Continue.");
      const startUsage = {
        input_tokens: 10,
        output_tokens: 1,
        cache_creation_input_tokens: 200,
        cache_read_input_tokens: 1_000,
      };
      const snapshot = () =>
        F.assistantText("Working.", { messageId: "msg_native", usage: startUsage });
      yield* h.claude.emitAll([
        F.streamDelta({ type: "message_start", message: { id: "msg_native", usage: startUsage } }),
        snapshot(),
        F.streamDelta({
          type: "message_delta",
          delta: { stop_reason: null, stop_sequence: null },
          usage: { input_tokens: null, output_tokens: 20 },
        }),
        F.streamDelta({
          type: "message_delta",
          delta: { stop_reason: "end_turn", stop_sequence: null },
          usage: {
            input_tokens: 25,
            output_tokens: 50,
            cache_creation_input_tokens: 0,
            cache_read_input_tokens: 1_000,
          },
        }),
        snapshot(),
        F.compactBoundary({ trigger: "auto", pre_tokens: 1_075, post_tokens: 400 }),
        snapshot(),
        F.streamDelta({
          type: "message_delta",
          delta: { stop_reason: "end_turn", stop_sequence: null },
          usage: { input_tokens: null, output_tokens: 60 },
        }),
        F.result({ result: "Done." }),
      ]);
      assert.equal((yield* turn.awaitTerminal()).status, "completed");
      assert.deepEqual(
        h.harness
          .eventsOf("provider_turn.updated")
          .flatMap((event) =>
            event.providerTurn.status === "running" && event.providerTurn.tokenUsage
              ? [
                  [
                    event.providerTurn.tokenUsage.usedTokens,
                    event.providerTurn.turnTokenUsage?.inputTokens,
                    event.providerTurn.turnTokenUsage?.cachedInputTokens,
                    event.providerTurn.turnTokenUsage?.outputTokens,
                  ],
                ]
              : [],
          ),
        [
          [1_211, 1_210, 1_000, 1],
          [1_230, 1_210, 1_000, 20],
          [1_075, 1_025, 1_000, 50],
          [400, 1_025, 1_000, 50],
        ],
      );
    }).pipe(Effect.provide(layerAdapterTest)),
  );
});
