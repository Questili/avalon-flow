import * as UsageService from "../../usage/UsageService.ts";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeOS from "node:os";
import { assert, it } from "@effect/vitest";
import { AvalonChatId, AvalonOrgId, ThreadId } from "@t3tools/contracts";
import { McpServer } from "effect/ai";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlStatement from "effect/sql/Statement";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as Tracer from "effect/Tracer";
import { FetchHttpClient } from "effect/http";
import { vi } from "vite-plus/test";
import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import * as ServerEnvironment from "../../environment/ServerEnvironment.ts";
import * as McpHttpServer from "../../mcp/McpHttpServer.ts";
import { ProcessRunner } from "../../processRunner.ts";
import { AvalonAsks } from "../questions/AvalonAsks.ts";
import { AvalonServer } from "../AvalonServer.ts";
import * as PreviewBrowser from "../../preview/PreviewBrowser.ts";
import { AvalonSalesToolkit } from "../sales/mcp.ts";
import { AvalonPulseToolkit } from "../pulse/mcp.ts";
import { AvalonDocumentToolkit } from "../gendocs/mcp.ts";
import { AvalonToolchain } from "../gendocs/toolchain.ts";
import { AvalonWorkToolkit } from "../work/mcp/tools.ts";
import { AvalonDocsToolkit } from "../docs/mcp/docTools.ts";
import { AvalonStatementToolkit } from "../work/mcp/statementTools.ts";
import { AvalonLeadToolkit } from "./mcp/tools.ts";
import * as VcsProcess from "../../vcs/VcsProcess.ts";
import * as ServerConfig from "../../config.ts";
import * as DocumentText from "../../provider/DocumentText.ts";
import * as EffectWorker from "../../orchestration-v2/EffectWorker.ts";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import * as ScheduledTaskService from "../../scheduledTasks/ScheduledTaskService.ts";
import { provideDeterministicTestRuntime } from "../../../testkit/DeterministicRuntime.ts";
import * as Scheduled from "../scheduled/AvalonScheduled.ts";
import * as ChatService from "../chat/AvalonChatService.ts";
import * as ChatHub from "../chat/AvalonChatHub.ts";
import * as Presence from "../reply/AvalonPresence.ts";
import * as LevelGate from "./LevelGate.ts";
import * as AvalonEventQueue from "./AvalonEventQueue.ts";
import * as Writer from "../memory/MemoryWriter.ts";
import * as AvalonRecords from "../work/AvalonRecords.ts";
import * as AvalonLead from "./layer.ts";
import { avalonInstructions } from "./turn/session.ts";
import { event, harness, seed, orgId } from "./WakeupRunner.testkit.ts";

const runtime = AvalonLead.layerRuntime.pipe(Layer.provide(Scheduled.layer));
const external = Layer.mergeAll(
  Layer.mock(UsageService.UsageService)({}),
  // The lead runtime attaches its memory reader for deferral card taps.
  Layer.mock(ChatService.AvalonChatService)({ attachDeferralItems: () => Effect.void }),
  Layer.mock(AvalonAsks)({}),
  Layer.mock(ScheduledTaskService.ScheduledTaskService)({}),
  Layer.mock(AvalonRecords.AvalonRecords)({}),
  Layer.mock(ChatHub.AvalonChatHub)({ subscribeAll: Effect.succeed(Stream.never) }),
  Layer.mock(LevelGate.AvalonLevelGate)({}),
  Layer.mock(Presence.AvalonPresence)({
    set: () => Effect.void,
    clear: () => Effect.void,
    snapshot: () => Effect.succeed({ presence: [], drafts: [] }),
    lines: () => [],
  }),
  Layer.mock(DocumentText.DocumentText)({}),
  Layer.mock(VcsProcess.VcsProcess)({}),
  // What the server and Avalon's own services hand the runtime in `avalon/mcp/layer.ts`.
  McpHttpServer.layerInProcessMcpServer,
  Layer.mock(AvalonServer)({
    services: Option.none(),
    subscribeForViewer: Option.none(),
    taskCardUpdater: Layer.empty,
  }),
  Layer.mock(AvalonToolchain)({}),
  Layer.mock(PreviewBrowser.PreviewBrowser)({}),
  Layer.mock(ProcessRunner)({}),
  Layer.mock(ServerEnvironment.ServerEnvironment)({}),
  FetchHttpClient.layer,
).pipe(
  Layer.provideMerge(ServerSecretStore.layer),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "avalon-lead-layer-" })),
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
);

vi.mock("../memory/Memory.ts", async (importOriginal) => {
  const original = await importOriginal<typeof import("../memory/Memory.ts")>();
  const Effect = await import("effect/Effect");
  const Layer = await import("effect/Layer");
  const DateTime = await import("effect/DateTime");
  return {
    ...original,
    layer: Layer.effect(
      original.Memory,
      Effect.gen(function* () {
        yield* original.MemoryRecoveryHooks;
        let prepared = false;
        return original.Memory.of({
          withWriterLock: (_orgId, effect) => effect,
          anchor: () => Effect.die("unused"),
          record: () => Effect.die("unused"),
          recover: () => Effect.die("unused"),
          checkoutPaths: () => Effect.succeed({ writer: "/private/tmp", read: "/private/tmp" }),
          prepareWakeup: () =>
            Effect.sync(() => {
              prepared = true;
              return {
                head: "fixture-head",
                indexAsOf: DateTime.makeUnsafe(0),
                read: "/private/tmp",
              };
            }),
          chatCheckout: () => Effect.sync(() => NodeOS.tmpdir()),
          items: () => Effect.die("Unused"),
          snapshotItems: () => Effect.die("Unused"),
          standingChange: () => Effect.die("Unused"),
          readPromptSnapshot: (_orgId, head) =>
            prepared && head === "fixture-head"
              ? Effect.succeed({
                  rules: "Fixture standing rules",
                  index: "Fixture memory index",
                  items: [],
                  bodies: new Map(),
                })
              : Effect.die("Prompt and runner must share pinned memory"),
          readIndex: () => Effect.die("unused"),
          readRulesBook: () => Effect.die("Unused"),
          readRules: () => Effect.die("unused"),
          query: () => Effect.succeed([]),
          readItem: () => Effect.die("unused"),
          readItemQuietly: () => Effect.die("unused"),
          rebuildIndex: () => Effect.die("unused"),
          rebuildCache: () => Effect.die("unused"),
        });
      }),
    ),
  };
});

// The runtime builds its own writer; a test that hands it one is heard instead.
vi.mock("../memory/MemoryWriter.ts", async (importOriginal) => {
  const original = await importOriginal<typeof import("../memory/MemoryWriter.ts")>();
  const Effect = await import("effect/Effect");
  const Layer = await import("effect/Layer");
  const Option = await import("effect/Option");
  return {
    ...original,
    layer: Layer.unwrap(
      Effect.map(Effect.serviceOption(original.MemoryWriter), (given) =>
        Option.isSome(given) ? Layer.succeed(original.MemoryWriter, given.value) : original.layer,
      ),
    ),
  };
});

it.effect("starts configured Avalon with the real prompt and the runner's pinned memory", () =>
  Effect.gen(function* () {
    assert.strictEqual(avalonInstructions("owner", "claudeAgent").placement, "leadingBlock");
    const entered = yield* Deferred.make<void>();
    const hold = yield* Deferred.make<void>();
    yield* Effect.gen(function* () {
      yield* seed;
      yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue({
        ...event("real-prompt"),
        _tag: "watchdog",
        finding: "Review requested three days ago",
        itemIds: [],
      });
      const built = yield* Layer.build(
        Layer.fresh(runtime.pipe(Layer.provideMerge(McpHttpServer.layerInProcessMcpServer))).pipe(
          Layer.provide(external),
          Layer.provide(
            ConfigProvider.layer(
              ConfigProvider.fromUnknown({
                AVALON_MEMORY_REPOSITORIES: JSON.stringify([{ orgId, repoUrl: "fixture" }]),
              }),
            ),
          ),
        ),
      );
      // Every Avalon toolkit the agents reach is registered by the same build.
      const registered = new Set(
        Context.get(built, McpServer.McpServer).tools.map(({ tool }) => tool.name),
      );
      for (const toolkit of [
        AvalonLeadToolkit,
        AvalonWorkToolkit,
        AvalonDocsToolkit,
        AvalonStatementToolkit,
        AvalonDocumentToolkit,
        AvalonPulseToolkit,
        AvalonSalesToolkit,
      ])
        for (const name of Object.keys(toolkit.tools)) assert.isTrue(registered.has(name), name);
      yield* TestClock.adjust("20 seconds");
      yield* Deferred.await(entered);
      const sql = yield* SqlClient.SqlClient;
      const [wakeup] = yield* sql<{ thread_id: string }>`SELECT thread_id FROM avalon_wakeups`;
      assert.isDefined(wakeup);
      const projection =
        yield* (yield* ThreadManagement.ThreadManagementService).getThreadProjection(
          ThreadId.make(wakeup!.thread_id),
        );
      assert.strictEqual(projection.messages.length, 1);
      // The block belongs to the provider's first accepted offer, not the stored briefing.
      assert.notInclude(projection.messages[0]!.text, "instructions-version:");
      assert.notInclude(projection.messages[0]!.text, "These instructions are the first block");
      assert.include(projection.messages[0]!.text, "Fixture standing rules");
      assert.include(projection.messages[0]!.text, "Fixture memory index");
      yield* Deferred.succeed(hold, undefined);
      yield* (yield* EffectWorker.OrchestrationEffectWorkerV2).drain();
    }).pipe(Effect.provide(harness({ entered, hold })));
  }).pipe(provideDeterministicTestRuntime),
);

it.effect("Avalon starts with built-in ScopedMemoryStore without AVALON_MEMORY_REPOSITORIES", () =>
  Effect.gen(function* () {
    const entries: Array<{ readonly message: unknown }> = [];
    yield* Layer.build(runtime).pipe(
      Effect.provide(
        Layer.mergeAll(
          ConfigProvider.layer(ConfigProvider.fromUnknown({})),
          Logger.layer([Logger.make((entry) => entries.push(entry))]),
          external,
        ),
      ),
    );
    assert.isFalse(
      entries.some((entry) => String(entry.message).includes("AVALON_MEMORY_REPOSITORIES")),
    );
  }).pipe(Effect.provide(Layer.mergeAll(harness(), external)), provideDeterministicTestRuntime),
);

it.effect("starts the wake runner after a minute without chat readiness", () =>
  Effect.gen(function* () {
    yield* seed;
    const waiting = yield* Deferred.make<void>();
    const waitingForChat = yield* Deferred.make<void>();
    const started = yield* Deferred.make<void>();
    const logs: Array<unknown> = [];
    const tracer = Tracer.make({
      span(options) {
        const span = new Tracer.NativeSpan(options);
        if (span.name === "AvalonLead.waitForChatReady")
          Deferred.doneUnsafe(waitingForChat, Effect.void);
        if (span.name === "WakeupRunner.start") Deferred.doneUnsafe(started, Effect.void);
        return span;
      },
    });
    yield* Layer.build(
      runtime.pipe(
        Layer.provide(external),
        Layer.provide(
          ConfigProvider.layer(
            ConfigProvider.fromUnknown({
              AVALON_MEMORY_REPOSITORIES: JSON.stringify([{ orgId, repoUrl: "fixture" }]),
            }),
          ),
        ),
        Layer.provide(Logger.layer([Logger.make(({ message }) => logs.push(message))])),
      ),
    ).pipe(
      Effect.provideService(SqlStatement.CurrentTransformer, (statement) =>
        statement.compile()[0].includes("WITH candidates(message_id)")
          ? Deferred.succeed(waiting, undefined).pipe(Effect.andThen(Effect.never))
          : Effect.succeed(statement),
      ),
      Effect.withTracer(tracer),
    );
    yield* Deferred.await(waiting);
    yield* Deferred.await(waitingForChat);
    yield* TestClock.adjust("59 seconds");
    assert.isFalse(yield* Deferred.isDone(started));
    yield* TestClock.adjust("1 second");
    assert.isTrue(yield* Deferred.isDone(started));
    assert.include(
      JSON.stringify(logs),
      "Avalon chat catch-up did not finish before runner startup",
    );
  }).pipe(Effect.provide(harness()), provideDeterministicTestRuntime),
);

it.effect("a cleared chat and each memory sync sweep deleted messages' quotes", () =>
  Effect.gen(function* () {
    const clearedOrg = AvalonOrgId.make("cleared-org");
    const cleared = yield* Deferred.make<void>();
    const synced = yield* Deferred.make<void>();
    const writer = Layer.mock(Writer.MemoryWriter)({
      reconcileSharing: () => Effect.void,
      stripQuotes: (org) => Deferred.succeed(org === clearedOrg ? cleared : synced, undefined),
    });
    const hub = Layer.mock(ChatHub.AvalonChatHub)({
      subscribeAll: Effect.succeed(
        Stream.make({
          type: "chat.cleared" as const,
          orgId: clearedOrg,
          chatId: AvalonChatId.make("cleared-chat"),
          lastSeq: 1,
          lastChangeSeq: 1,
        }),
      ),
    });
    yield* Layer.build(
      Layer.fresh(runtime).pipe(
        Layer.provide(Layer.mergeAll(writer, hub)),
        Layer.provide(external),
        Layer.provide(
          ConfigProvider.layer(
            ConfigProvider.fromUnknown({
              AVALON_MEMORY_REPOSITORIES: JSON.stringify([{ orgId, repoUrl: "fixture" }]),
            }),
          ),
        ),
      ),
    );
    yield* Deferred.await(cleared);
    yield* TestClock.adjust("20 seconds");
    yield* Deferred.await(synced);
  }).pipe(Effect.provide(harness()), provideDeterministicTestRuntime),
);
