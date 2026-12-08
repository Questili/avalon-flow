import * as UsageService from "../../usage/UsageService.ts";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeOS from "node:os";
import { assert, it } from "@effect/vitest";
import { KinChatId, KinOrgId, ThreadId } from "@t3tools/contracts";
import { McpServer } from "effect/ai";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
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
import { KinAsks } from "../questions/KinAsks.ts";
import { KinServer } from "../KinServer.ts";
import { KinSocial } from "../social/SocialService.ts";
import { KinPictures } from "../pictures/KinPictures.ts";
import * as PreviewBrowser from "../../preview/PreviewBrowser.ts";
import { zernio } from "../social/Zernio.ts";
import { KinSocialToolkit } from "../social/mcp.ts";
import { KinSalesToolkit } from "../sales/mcp.ts";
import { KinPulseToolkit } from "../pulse/mcp.ts";
import { KinDocumentToolkit } from "../gendocs/mcp.ts";
import { KinToolchain } from "../gendocs/toolchain.ts";
import { KinPictureToolkit } from "../pictures/mcp.ts";
import { KinWorkToolkit } from "../work/mcp/tools.ts";
import { KinDocsToolkit } from "../work/mcp/docTools.ts";
import { KinStatementToolkit } from "../work/mcp/statementTools.ts";
import { KinLeadToolkit } from "./mcp/tools.ts";
import * as VcsProcess from "../../vcs/VcsProcess.ts";
import * as ServerConfig from "../../config.ts";
import * as DocumentText from "../../provider/DocumentText.ts";
import * as EffectWorker from "../../orchestration-v2/EffectWorker.ts";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import * as ScheduledTaskService from "../../scheduledTasks/ScheduledTaskService.ts";
import { provideDeterministicTestRuntime } from "../../orchestration-v2/testkit/DeterministicRuntime.ts";
import * as ChatService from "../chat/KinChatService.ts";
import * as ChatHub from "../chat/KinChatHub.ts";
import * as ChatRepository from "../chat/KinChatRepository.ts";
import * as ChatWake from "./ChatWake.ts";
import * as OfflineCatchUp from "../host/offlineCatchUp.ts";
import { KinSealed } from "../replay/sealed.ts";
import { ServerActivation } from "../../serverActivation.ts";
import * as Presence from "../reply/KinPresence.ts";
import * as LevelGate from "./LevelGate.ts";
import * as KinEventQueue from "./KinEventQueue.ts";
import * as Writer from "../memory/MemoryWriter.ts";
import * as KinRecords from "../work/KinRecords.ts";
import * as KinLead from "./layer.ts";
import { kinInstructions } from "./turn/session.ts";
import { event, harness, ownerSays, seed, orgId } from "./WakeupRunner.testkit.ts";

const external = Layer.mergeAll(
  Layer.mock(UsageService.UsageService)({}),
  // The lead runtime attaches its memory reader for deferral card taps.
  Layer.mock(ChatService.KinChatService)({ attachDeferralItems: () => Effect.void }),
  Layer.mock(KinAsks)({}),
  Layer.mock(ScheduledTaskService.ScheduledTaskService)({}),
  Layer.mock(KinRecords.KinRecords)({}),
  Layer.mock(ChatHub.KinChatHub)({ subscribeAll: Effect.succeed(Stream.never) }),
  Layer.mock(LevelGate.KinLevelGate)({}),
  Layer.mock(Presence.KinPresence)({
    set: () => Effect.void,
    clear: () => Effect.void,
    snapshot: () => Effect.succeed({ presence: [], drafts: [] }),
    lines: () => [],
  }),
  Layer.mock(DocumentText.DocumentText)({}),
  Layer.mock(VcsProcess.VcsProcess)({}),
  // What the server and Kin's own services hand the runtime in `kin/mcp/layer.ts`.
  McpHttpServer.layerInProcessMcpServer,
  Layer.mock(KinServer)({
    services: Option.none(),
    subscribeForViewer: Option.none(),
    taskCardUpdater: Layer.empty,
  }),
  Layer.mock(KinSocial)({ provider: zernio }),
  Layer.mock(KinPictures)({}),
  Layer.mock(KinToolchain)({}),
  Layer.mock(PreviewBrowser.PreviewBrowser)({}),
  Layer.mock(ProcessRunner)({}),
  Layer.mock(ServerEnvironment.ServerEnvironment)({}),
  FetchHttpClient.layer,
).pipe(
  Layer.provideMerge(ServerSecretStore.layer),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "kin-lead-layer-" })),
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
          withHistoryRewrite: () => Effect.die("unused"),
          withLandingLock: (_org, effect) => effect,
          landingState: () => Effect.die("unused"),
          purgeInFlight: () => Effect.die("unused"),
          historyGeneration: () => Effect.die("unused"),
          checkoutPaths: () => Effect.succeed({ writer: "/private/tmp", read: "/private/tmp" }),
          ensureCheckouts: () => Effect.succeed({ writer: "/private/tmp", read: "/private/tmp" }),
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
          rememberPublished: () => Effect.die("Unused"),
          readRulesBook: () => Effect.die("Unused"),
          readRules: () => Effect.die("unused"),
          query: () => Effect.succeed([]),
          readItem: () => Effect.die("unused"),
          readItemQuietly: () => Effect.die("unused"),
          rebuildIndex: () => Effect.die("unused"),
          rebuildCache: () => Effect.die("unused"),
          syncCheckout: () => Effect.void,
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

it.effect("starts configured Kin with the real prompt and the runner's pinned memory", () =>
  Effect.gen(function* () {
    assert.strictEqual(kinInstructions("owner", "claudeAgent").placement, "leadingBlock");
    const entered = yield* Deferred.make<void>();
    const hold = yield* Deferred.make<void>();
    yield* Effect.gen(function* () {
      yield* seed;
      yield* (yield* KinEventQueue.KinEventQueue).enqueue({
        ...event("real-prompt"),
        _tag: "watchdog",
        finding: "Review requested three days ago",
        itemIds: [],
      });
      const built = yield* Layer.build(
        Layer.fresh(
          KinLead.layerRuntime.pipe(Layer.provideMerge(McpHttpServer.layerInProcessMcpServer)),
        ).pipe(
          Layer.provide(external),
          Layer.provide(
            ConfigProvider.layer(
              ConfigProvider.fromUnknown({
                KIN_MEMORY_REPOSITORIES: JSON.stringify([{ orgId, repoUrl: "fixture" }]),
              }),
            ),
          ),
        ),
      );
      // Every Kin toolkit the agents reach is registered by the same build.
      const registered = new Set(
        Context.get(built, McpServer.McpServer).tools.map(({ tool }) => tool.name),
      );
      for (const toolkit of [
        KinLeadToolkit,
        KinWorkToolkit,
        KinDocsToolkit,
        KinStatementToolkit,
        KinDocumentToolkit,
        KinPictureToolkit,
        KinPulseToolkit,
        KinSocialToolkit,
        KinSalesToolkit,
      ])
        for (const name of Object.keys(toolkit.tools)) assert.isTrue(registered.has(name), name);
      yield* TestClock.adjust("20 seconds");
      yield* Deferred.await(entered);
      const sql = yield* SqlClient.SqlClient;
      const [wakeup] = yield* sql<{ thread_id: string }>`SELECT thread_id FROM kin_wakeups`;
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

it.effect("unconfigured Kin builds no runner and says once in the log why agents can't run", () =>
  Effect.gen(function* () {
    const entries: Array<{ readonly message: unknown }> = [];
    yield* Layer.build(KinLead.layerRuntime).pipe(
      Effect.provide(
        Layer.mergeAll(
          ConfigProvider.layer(ConfigProvider.fromUnknown({})),
          Logger.layer([Logger.make((entry) => entries.push(entry))]),
          external,
        ),
      ),
    );
    assert.deepStrictEqual(
      entries.map((entry) => String(entry.message)),
      ["Kin agents can't run: no memory repository is set (KIN_MEMORY_REPOSITORIES)"],
    );
  }).pipe(Effect.provide(Layer.mergeAll(harness(), external)), provideDeterministicTestRuntime),
);

it.effect(
  "completes sealed startup without recovering messages or advancing the offline window",
  () => {
    const takenAt = Date.parse("2026-11-08T01:00:00.000Z");
    const verify = Effect.gen(function* () {
      yield* seed;
      yield* ownerSays("waiting");
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO kin_chat_members (member_id, org_id, chat_id, principal_kind, agent_id, role, joined_at)
        VALUES ('lead-member', ${orgId}, 'owner-chat', 'agent', 'lead', 'member', '2026-11-08T00:00:00.000Z')`;
      yield* sql`INSERT INTO kin_org_state (org_id, last_alive_at) VALUES (${orgId}, 0)`;
      yield* sql`INSERT INTO kin_offline_skips (org_id, kind, ref, reason, at)
      VALUES (${orgId}, 'message', 'waiting', 'older_than_a_day', 0),
             (${orgId}, 'scheduled', 'missed', 'time_passed', 0)`;
      const evidence = Effect.all({
        window: sql`SELECT * FROM kin_org_state`,
        skips: sql`SELECT * FROM kin_offline_skips ORDER BY kind`,
        messages: sql`SELECT message_id FROM kin_messages ORDER BY message_id`,
      });
      const before = yield* evidence;
      const activate = yield* Deferred.make<void>();
      const activated = yield* Deferred.make<Exit.Exit<unknown, unknown>>();
      const chatStarted = yield* Deferred.make<void>();
      const noMemoryChatStarted = yield* Deferred.make<void>();
      const spans = new Set<string>();
      const tracer = Tracer.make({
        span(options) {
          const span = new Tracer.NativeSpan(options);
          if (span.name === "KinLead.activate") {
            const end = span.end.bind(span);
            span.end = (at, exit) => {
              end(at, exit);
              Deferred.doneUnsafe(activated, Effect.succeed(exit));
            };
          }
          spans.add(span.name);
          return span;
        },
      });
      const chatStream = (started: Deferred.Deferred<void>) =>
        Layer.mock(ChatHub.KinChatHub)({
          subscribeAll: Effect.succeed(
            Stream.fromEffect(Deferred.succeed(started, undefined)).pipe(Stream.drain),
          ),
        });
      yield* Effect.gen(function* () {
        for (const pass of [OfflineCatchUp.layer, OfflineCatchUp.withoutMemoryLayer]) {
          const context = yield* Layer.build(pass);
          assert.isUndefined(Context.get(context, OfflineCatchUp.InitialPass));
        }
        yield* Layer.build(
          KinLead.layerRuntime.pipe(
            Layer.provide(chatStream(chatStarted)),
            Layer.provide(external),
          ),
        );
        yield* Layer.build(
          ChatWake.unconfiguredLayer.pipe(
            Layer.provide(OfflineCatchUp.withoutMemoryLayer),
            Layer.provide(ChatRepository.layer),
            Layer.provide(chatStream(noMemoryChatStarted)),
          ),
        );
        yield* Deferred.succeed(activate, undefined);
        assert.isTrue(Exit.isSuccess(yield* Deferred.await(activated)), "lead activation failed");
        yield* Deferred.await(chatStarted);
        yield* Deferred.await(noMemoryChatStarted);
        yield* TestClock.adjust("2 minutes");

        assert.isFalse(spans.has("KinChatWake.catchUp"), "chat catch-up ran");
        assert.isFalse(spans.has("WakeupRunner.start"), "the runner started");
        assert.deepStrictEqual(yield* evidence, before);
      }).pipe(
        Effect.provideService(KinSealed, { takenAt }),
        Effect.provideService(ServerActivation, Deferred.await(activate)),
        Effect.withTracer(tracer),
      );
    }).pipe(Effect.provide(harness()));
    return TestClock.setTime(takenAt).pipe(Effect.andThen(verify), provideDeterministicTestRuntime);
  },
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
        if (span.name === "KinLead.waitForChatReady")
          Deferred.doneUnsafe(waitingForChat, Effect.void);
        if (span.name === "WakeupRunner.start") Deferred.doneUnsafe(started, Effect.void);
        return span;
      },
    });
    yield* Layer.build(
      KinLead.layerRuntime.pipe(
        Layer.provide(external),
        Layer.provide(
          ConfigProvider.layer(
            ConfigProvider.fromUnknown({
              KIN_MEMORY_REPOSITORIES: JSON.stringify([{ orgId, repoUrl: "fixture" }]),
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
    assert.include(JSON.stringify(logs), "Kin chat catch-up did not finish before runner startup");
  }).pipe(Effect.provide(harness()), provideDeterministicTestRuntime),
);

it.effect("a cleared chat and each memory sync sweep deleted messages' quotes", () =>
  Effect.gen(function* () {
    const clearedOrg = KinOrgId.make("cleared-org");
    const cleared = yield* Deferred.make<void>();
    const synced = yield* Deferred.make<void>();
    const writer = Layer.mock(Writer.MemoryWriter)({
      reconcileSharing: () => Effect.void,
      stripQuotes: (org) => Deferred.succeed(org === clearedOrg ? cleared : synced, undefined),
    });
    const hub = Layer.mock(ChatHub.KinChatHub)({
      subscribeAll: Effect.succeed(
        Stream.make({
          type: "chat.cleared" as const,
          orgId: clearedOrg,
          chatId: KinChatId.make("cleared-chat"),
          lastSeq: 1,
          lastChangeSeq: 1,
        }),
      ),
    });
    yield* Layer.build(
      Layer.fresh(KinLead.layerRuntime).pipe(
        Layer.provide(Layer.mergeAll(writer, hub)),
        Layer.provide(external),
        Layer.provide(
          ConfigProvider.layer(
            ConfigProvider.fromUnknown({
              KIN_MEMORY_REPOSITORIES: JSON.stringify([{ orgId, repoUrl: "fixture" }]),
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
