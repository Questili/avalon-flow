// oxlint-disable-next-line effecttsgo/node-builtin-import -- one source guard reads the runner file.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import { withWorkLimitsForTest } from "../agentWorkLimits.testkit.ts";
import * as UsageService from "../../usage/UsageService.ts";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as ServerConfig from "../../config.ts";
import * as DocumentText from "../../provider/DocumentText.ts";
import * as ProviderRegistryMock from "../../provider/testUtils/providerRegistryMock.ts";
import * as ProviderSessionManager from "../../orchestration-v2/ProviderSessionManager.ts";
import * as McpSessionRegistry from "../../mcp/McpSessionRegistry.ts";
import * as McpSessionRegistryTestkit from "../../mcp/McpSessionRegistry.testkit.ts";
import { assert, describe, it } from "@effect/vitest";
import { vi } from "vite-plus/test";
import {
  AuthSessionId,
  AuthStandardClientScopes,
  CommandId,
  DEFAULT_AVALON_BACKGROUND_MODEL_SELECTION,
  EventId,
  MessageId,
  AvalonWakeupId,
  AvalonWidgetId,
  AvalonEvent,
  AvalonAgentId,
  AvalonAskId,
  AvalonChatId,
  AvalonMemberId,
  AvalonMessageId,
  AvalonPersonId,
  MemoryItemHead,
  NodeId,
  ThreadId,
  ProviderTurnId,
  ProviderSessionId,
  ProjectId,
  ProviderInstanceId,
  type RunId,
  TurnItemId,
  type ChatAttachment,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2ProviderTurn,
  type OrchestrationV2Run,
  type ServerProvider,
  STORED_ID,
} from "@t3tools/contracts";
import { mailRuleContentHash } from "../arrivals/ruleContent.ts";
import * as OwnerCheck from "../triggers/ownerCheck.ts";
import { allTold } from "../bell/bell.testkit.ts";
import * as ChatService from "../chat/AvalonChatService.ts";
import * as ChatHub from "../chat/AvalonChatHub.ts";
import * as People from "../people/AvalonPeople.ts";
import { SessionStore } from "../../auth/SessionStore.ts";
import * as Presence from "../reply/AvalonPresence.ts";
import * as ReplyBridge from "../reply/AvalonReplyBridge.ts";
import { AvalonReplyBridge } from "../reply/AvalonReplyBridge.ts";
import { cutLabel } from "../reply/classify.ts";
import * as LevelGate from "./LevelGate.ts";
import * as AvalonChatRepository from "../chat/AvalonChatRepository.ts";
import * as Floor from "../floor/AvalonFloor.ts";
import { FLOOR_GRANT_TTL_MS } from "../floor/FloorManager.ts";
import * as Clock from "effect/Clock";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Budget from "./AvalonBudget.ts";
import * as AvalonIdentity from "../chat/AvalonIdentity.ts";
import * as Writer from "../memory/MemoryWriter.ts";
import { OWNER_CHAT_THREAD_PREFIX } from "./sessionAudience.ts";
import { AvalonCacheSessions } from "../host/cacheSessions.ts";
import * as Memory from "../memory/Memory.ts";
import * as SecretScan from "../memory/secretScan.ts";
import * as RoutineModel from "../reader/routineAsk.ts";
import * as MemoryConfig from "../memory/MemoryConfig.ts";
import * as VcsProcess from "../../vcs/VcsProcess.ts";
import * as ProjectService from "../../project/ProjectService.ts";
import * as ServerSettings from "../../serverSettings.ts";
import * as AvalonIssuedTokens from "../mcp/AvalonIssuedTokens.ts";
import { AvalonAgentSessions } from "../mcp/AvalonAgentSessions.ts";
import * as AvalonLead from "./layer.ts";
import * as AvalonEventQueue from "./AvalonEventQueue.ts";
import * as AvalonLeadRegistry from "./AvalonLeadRegistry.ts";
import { spaceStore } from "../spaceEngine/service/SpaceRecords.ts";
import { ensureTriggerTables } from "../spaceEngine/triggers/schema.ts";
import * as AvalonStop from "./AvalonStop.ts";
import { SESSION_REFUSAL, SHARED_THREAD_PREFIX, abortChatTurns } from "./Audience.ts";
import { fullSessionRefusal } from "./AgentSession.ts";
import {
  inheritOutside,
  markOutside,
  outsideRead,
  outsideStamp,
  OUTSIDE_TOOLS,
  outsideToolAllowed,
  stampEvent,
} from "./OutsideContent.ts";
import { finishedTasksStamp } from "./outsideWork.ts";
import { recordUse } from "../host/cacheParts.ts";
import { onPersonJoined } from "./ChatSharing.ts";
import { wakeEvent } from "./ChatWake.ts";
import { recordJoin } from "../chat/sharing.ts";
import * as TaskWake from "./TaskWake.ts";
import { sensitiveShown, turnSensitive } from "../work/sensitiveReads.ts";
import { BILLS_THREAD_PREFIX } from "./billsOnly.ts";
import { REVIEW_THREAD_PREFIX } from "./outsideReview.ts";
import * as DevClock from "../DevClock.ts";
import * as LeadDelivery from "./LeadDelivery.ts";
import * as WakeupRunner from "./WakeupRunner.ts";
import { cappedOutput, AvalonGitHubLogin } from "../connections/GitHubLogin.ts";
import { emptyWorld, FakeGitHub, runGh } from "../github/fakeGitHub.ts";
import { AvalonSessionContext, AvalonSessionFileProbe } from "./turn/sessionContext.ts";
import { claude } from "./turn/providers/claude.ts";
import { AvalonServer, type Services as AvalonServerServices } from "../AvalonServer.ts";
import { AvalonAgentSessionPolicy, workOfId } from "./sessionPolicy.ts";
import { AvalonWorkspace, type StoredRecipe } from "../gendocs/workspace.ts";
import { Scheduler } from "../../scheduling/Scheduler.ts";
import * as RunningSpend from "../host/runningSpend.ts";
import * as SessionCompaction from "../host/sessionCompaction.ts";
import { WARM_SESSION_MS, AvalonBoot, carryFacts, decideCarry } from "./sessionCarry.ts";
import { postQuietRunCard } from "./quietRunCard.ts";
import * as HostCare from "../host/AvalonHostCare.ts";
import * as RefusedModels from "./refusedModels.ts";
import { AvalonHostCare } from "../host/AvalonHostCare.ts";
import * as ClaudeAdapter from "../../orchestration-v2/Adapters/ClaudeAdapter.ts";
import { makeFakeClaudeCli } from "../../orchestration-v2/Adapters/ClaudeAdapter.testkit.ts";
import * as AvalonSchedules from "../triggers/avalonSchedules.ts";
import * as PortScanner from "../../preview/PortScanner.ts";
import * as ProcessRunner from "../../processRunner.ts";
import * as ProviderEventLoggers from "@t3tools/provider-core/server/ProviderEventLoggers";
import {
  ProviderAdapterTurnStartError,
  type ProviderAdapterTurnInput,
} from "@t3tools/provider-core/server/ProviderAdapter";
import * as HostBackup from "../hostBackup.ts";
import * as PlatformError from "effect/PlatformError";
import {
  CARRIED_TURN_NOTE,
  AvalonLeadPrompt,
  AvalonLeadPromptError,
  SESSION_CHANGES_CAP,
  type AvalonLeadPromptInput,
} from "./LeadPrompt.ts";
import * as AvalonPersistence from "../persistence/AvalonPersistence.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import * as ProviderRuntimeRecovery from "../../orchestration-v2/ProviderRuntimeRecoveryService.ts";
import * as RestartContinuation from "../../orchestration-v2/RestartContinuation.ts";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import * as ThreadLaunch from "../../orchestration-v2/ThreadLaunchService.ts";
import * as ScheduledTaskService from "../../scheduledTasks/ScheduledTaskService.ts";
import * as DateTime from "effect/DateTime";
import { AVALON_MAX_CONSECUTIVE_REFUSALS } from "./refusalLoop.ts";
import * as EventSink from "../../orchestration-v2/EventSink.ts";
import * as Orchestrator from "../../orchestration-v2/Orchestrator.ts";
import * as EffectWorker from "../../orchestration-v2/EffectWorker.ts";
import { provideDeterministicTestRuntime as provideRuntime } from "../../../testkit/DeterministicRuntime.ts";
import {
  harness as makeHarness,
  harnessWith as makeHarnessWith,
  orchestrationHarness as makeOrchestrationHarness,
  laneMessage,
  ownerSays,
  run,
  seedCarry,
  seedDirectChats,
  harborviewChanged,
  wake,
  seed,
  orgId,
  agentId,
  event,
  selection,
  toolCall,
} from "./WakeupRunner.testkit.ts";
import {
  ProviderAdapterSteerDeclinedError,
  ProviderAdapterSteerRunError,
} from "@t3tools/provider-core/server/ProviderAdapter";
import { ProviderDriverKind, ProviderThreadId } from "@t3tools/contracts";

const provideDeterministicTestRuntime: typeof provideRuntime = (effect, options) =>
  provideRuntime(effect.pipe(withWorkLimitsForTest(true)), options);

const sqlite = makeMigratedSqliteLayer();
const database = AvalonPersistence.layer.pipe(Layer.provideMerge(sqlite));
const harness = (options?: Parameters<typeof makeHarness>[0]) => makeHarness(options, database);
const harnessWith = <A, E, R>(
  options: Parameters<typeof makeHarnessWith>[0],
  extra: Layer.Layer<A, E, R>,
) => makeHarnessWith(options, extra, database);
const orchestrationHarness = (options?: Parameters<typeof makeOrchestrationHarness>[0]) =>
  makeOrchestrationHarness(options, database);
const decodeEvent = Schema.decodeSync(AvalonEvent);
const backgroundSelection = { ...selection, model: "invented-background" };
const blockedBackgroundSelection = {
  ...backgroundSelection,
  instanceId: ProviderInstanceId.make("codex"),
};
const backgroundProvider = {
  instanceId: selection.instanceId,
  driver: ProviderDriverKind.make("claudeAgent"),
  enabled: true,
  installed: true,
  version: "0.0.0",
  status: "ready",
  auth: { status: "authenticated" },
  checkedAt: "2026-11-08T00:00:00.000Z",
  models: [],
  slashCommands: [],
  skills: [],
} satisfies ServerProvider;
const decodeCarryStamp = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      carry: Schema.Boolean,
      reason: Schema.NullOr(Schema.String),
      lane: Schema.optional(Schema.String),
      bootId: Schema.String,
      sessionStart: AvalonWakeupId,
      carriedFrom: Schema.NullOr(AvalonWakeupId),
    }),
  ),
);
const decodeDeltaStats = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Struct({
      chars: Schema.Number,
      lines: Schema.Number,
      overflow: Schema.Boolean,
      beside: Schema.Boolean,
    }),
  ),
);
const decodeStandingInstructions = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Struct({ instructions: Schema.String, standing: Schema.String })),
);
const decodeHead = Schema.decodeUnknownSync(MemoryItemHead);
const fixtureHead = (orgId: string, id: string, title: string) =>
  decodeHead({
    orgId,
    id,
    path: `deferrals/${id}.md`,
    kind: "deferral",
    title,
    status: "open",
    due: "2026-11-13T09:00+05:30",
    on_due: "start",
    recorded_at: "2026-11-08",
    valid_from: "2026-11-08",
    invalid_at: null,
    superseded_by: null,
    review_by: null,
    source: "owner-chat",
    said_by: "owner",
    trust: "owner",
    links: [],
  });
const decodeUsage = Schema.decodeEffect(
  Schema.fromJsonString(
    Schema.Array(
      Schema.Struct({
        turnTokenUsage: Schema.Struct({
          inputTokens: Schema.Number,
          cachedInputTokens: Schema.Number,
          outputTokens: Schema.Number,
        }),
      }),
    ),
  ),
);
const resolveAgent = Effect.fn("test.resolveAgent")(function* (threadId: ThreadId) {
  const identity = yield* AvalonIdentity.AvalonIdentity;
  const sessions = yield* McpSessionRegistry.McpSessionRegistry;
  const issued = yield* sessions.issue({
    threadId,
    providerInstanceId: ProviderInstanceId.make("codex"),
  });
  const token = issued.config.authorizationHeader.replace(/^Bearer\s+/, "");
  const scope = yield* sessions.resolve(token);
  assert.isDefined(scope);
  return yield* identity.resolveAgent(scope!);
});
const taskNotice = Effect.fn("test.taskNotice")(function* (
  threadId: ThreadId,
  parent: OrchestrationV2Run,
  key: string,
) {
  const threads = yield* ThreadManagement.ThreadManagementService;
  const sink = yield* EventSink.EventSinkV2;
  const notice = MessageId.make(`delegated-completion:${key}`);
  const completion = { generation: 1, taskIds: [NodeId.make(`task-${key}`)] };
  const now = yield* DateTime.now;
  yield* sink.write({
    events: [
      // The task itself, as a delegation records it: linked to its own run, which read nothing.
      {
        id: EventId.make(`task-linked:${key}`),
        type: "subagent.updated",
        threadId,
        runId: parent.id,
        occurredAt: now,
        payload: {
          id: NodeId.make(`task-${key}`),
          threadId,
          runId: parent.id,
          parentNodeId: NodeId.make(`task-parent-${key}`),
          origin: "app_owned",
          createdBy: "agent",
          driver: ProviderDriverKind.make("codex"),
          providerInstanceId: ProviderInstanceId.make("codex"),
          providerThreadId: null,
          childThreadId: ThreadId.make(`child-task-${key}`),
          nativeTaskRef: null,
          prompt: "Invented: tidy the notes",
          title: null,
          model: null,
          status: "completed",
          result: null,
          startedAt: now,
          completedAt: now,
          updatedAt: now,
        },
      },
      {
        id: EventId.make(`task-delivery-ready:${key}`),
        type: "run.updated",
        threadId,
        runId: parent.id,
        occurredAt: yield* DateTime.now,
        payload: {
          ...parent,
          delegatedCompletion: {
            disposition: "open",
            nextGeneration: 2,
            delivery: { messageId: notice, ...completion },
          },
        },
      },
    ],
  });
  return {
    notice,
    taskIds: completion.taskIds,
    dispatch: Effect.gen(function* () {
      yield* threads.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make(`task-completion:${key}`),
        threadId,
        messageId: notice,
        text: "A delegated task finished.",
        attachments: [],
        dispatchMode: { type: "queue_after_active" },
        createdBy: "agent",
        creationSource: "server",
        delegatedCompletion: { parentRunId: parent.id, ...completion },
      });
      const sent = yield* threads.getThreadProjection(threadId);
      return {
        run: sent.runs.find((run) => run.userMessageId === notice)!,
        message: sent.messages.find((message) => message.id === notice)!,
      };
    }),
  };
});
/** Each run's provider conversation, numbered in order of first use. */
const sessions = Effect.fn("test.sessions")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const [lead] = yield* sql<{ threadId: string }>`SELECT thread_id AS "threadId" FROM avalon_leads`;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const projection = yield* threads.getThreadProjection(ThreadId.make(lead!.threadId));
  const numbers = new Map<string | null, number>();
  return projection.runs
    .toSorted((a, b) => a.ordinal - b.ordinal)
    .map((run) => {
      if (!numbers.has(run.providerThreadId)) numbers.set(run.providerThreadId, numbers.size + 1);
      return numbers.get(run.providerThreadId);
    });
});

const quietRunTeammate = { _tag: "person" as const, orgId, personId: AvalonPersonId.make("zoya") };
const joinQuietRunChat = Effect.fn("test.joinQuietRunChat")(function* () {
  const repo = yield* AvalonChatRepository.AvalonChatRepository;
  const createdAt = "2026-11-08T00:00:00.000Z";
  yield* repo.insertPerson({
    ...quietRunTeammate,
    handle: "zoya",
    displayName: "Zoya",
    githubLogin: null,
    createdAt,
  });
  yield* repo.addMember({
    orgId,
    chatId: AvalonChatId.make("direct"),
    memberId: AvalonMemberId.make("zoya-member"),
    principal: { _tag: "person", personId: quietRunTeammate.personId },
    role: "member",
    joinedAt: createdAt,
    leftAt: null,
    mutedUntil: null,
  });
});

const privateRequest = Effect.fn("test.privateRequest")(function* (id: string, shared = false) {
  yield* seed;
  yield* seedDirectChats;
  const sql = yield* SqlClient.SqlClient;
  yield* sql`UPDATE avalon_leads SET owner_chat_id = 'direct' WHERE org_id = ${orgId} AND agent_id = ${agentId}`;
  yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, agent_id, role, joined_at)
    VALUES ('direct-agent', ${orgId}, 'direct', 'agent', ${agentId}, 'member', '2026-11-08T00:00:00.000Z')`;
  if (shared) yield* joinQuietRunChat();
  const message = yield* ownerSays(id, "direct");
  yield* sql`UPDATE avalon_chats SET last_seq = 1, direct_key = 'owner:lead'
    WHERE org_id = ${orgId} AND chat_id = 'direct'`;
  const repo = yield* AvalonChatRepository.AvalonChatRepository;
  const chat = Option.getOrThrow(
    yield* repo.getChat({ orgId, chatId: AvalonChatId.make("direct") }),
  );
  const posted = Option.getOrThrow(
    yield* repo.getMessage({ orgId, messageId: AvalonMessageId.make(id) }),
  );
  yield* (yield* Floor.AvalonFloor).open(posted, chat);
  yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(message);
});

const chatLayers = Layer.mergeAll(
  LevelGate.layer.pipe(Layer.provideMerge(ChatService.layer)),
  Presence.layer,
).pipe(Layer.provideMerge(ChatHub.layer), Layer.provideMerge(AvalonChatRepository.layer));

const hostCare = HostCare.layerWithoutRunner.pipe(
  Layer.provide(
    Layer.mock(ProcessRunner.ProcessRunner)({
      run: () => Effect.die("This fixture is not a managed Avalon Flow host"),
    }),
  ),
  Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "avalon-wakeup-host-" })),
  Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({}))),
  Layer.provide(NodeServices.layer),
  Layer.provideMerge(chatLayers),
);

const readCarryHook = (threadId: ThreadId, current?: AvalonSessionContext["Service"]) => {
  const Runner = ClaudeAdapter.ClaudeAgentSdkQueryRunner;
  const opened: ClaudeAdapter.ClaudeAgentSdkQueryOptions[] = [];
  const policy = AvalonAgentSessionPolicy.of({
    refusal: () => Effect.undefined,
    webSearch: () => Effect.undefined,
    work: (thread) => Effect.succeed(workOfId(thread)),
    toolDirectories: [],
    agentName: () => Effect.undefined,
  });
  const services = Context.make(
    AvalonAgentSessionPolicy,
    policy,
  ) as Context.Context<AvalonServerServices>;
  const base = Layer.mock(Runner)({
    open: (input) =>
      Effect.sync(() => opened.push(input.options)).pipe(
        Effect.andThen(Effect.die("No SDK process in the fixture")),
      ),
  });
  return Effect.gen(function* () {
    const { stateDir } = yield* ServerConfig.ServerConfig;
    const runner = yield* Runner;
    yield* runner
      .open({
        threadId,
        providerSessionId: ProviderSessionId.make("test-carry"),
        options: ClaudeAdapter.makeClaudeQueryOptions({
          modelSelection: selection,
          nativeThreadId: "tidewater",
          resume: false,
          cwd: `${stateDir}/kin/memory-read`,
          attachmentsDir: "/attachments",
          environment: { PATH: "/usr/bin", CLAUDE_CONFIG_DIR: stateDir },
        }),
      })
      .pipe(Effect.exit);
    const results = yield* Effect.forEach(
      (opened[0]?.hooks?.UserPromptSubmit ?? []).flatMap(({ hooks }) => hooks),
      (hook) =>
        Effect.promise(() =>
          hook(
            {
              hook_event_name: "UserPromptSubmit",
              session_id: "tidewater",
              transcript_path: "/fixture",
              cwd: "/fixture",
              prompt: "Tidewater message",
            },
            undefined,
            { signal: new AbortController().signal },
          ),
        ),
      { concurrency: "unbounded" },
    );
    const hook = results[0];
    const output =
      hook !== undefined && "hookSpecificOutput" in hook ? hook.hookSpecificOutput : undefined;
    return output?.hookEventName === "UserPromptSubmit" ? (output.additionalContext ?? "") : "";
  }).pipe(
    Effect.provide(
      claude.install(base).pipe(
        Layer.provide(
          Layer.succeed(AvalonServer, {
            taskCardUpdater: Layer.empty,
            services: Option.some(services),
            subscribeForViewer: Option.none(),
          }),
        ),
        Layer.provide(
          current === undefined
            ? AvalonSessionContext.layer
            : Layer.succeed(AvalonSessionContext, current),
        ),
        Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ AVALON_ENABLED: true }))),
      ),
    ),
    Effect.scoped,
    Effect.provide(
      ServerConfig.layerTest(process.cwd(), { prefix: "avalon-carry-hook-" }).pipe(
        Layer.provideMerge(NodeServices.layer),
      ),
    ),
    Effect.provideService(HostProcess.Environment, { PATH: "/usr/bin" }),
    Effect.orDie,
  );
};
const presentFixtureSession = Layer.succeed(AvalonSessionFileProbe, {
  present: () => Effect.succeed(true),
});
const carryServices = (
  boot = "fixture-boot",
  recipes: () => ReadonlyArray<StoredRecipe> = () => [],
  present = presentFixtureSession,
) =>
  Layer.mergeAll(
    AvalonSessionContext.layer.pipe(Layer.provide(present)),
    Layer.succeed(AvalonBoot, boot),
    Layer.mock(AvalonAgentSessions)({
      recordToolList: () => {},
      lastToolList: () => "a".repeat(64),
    }),
    Layer.mock(AvalonWorkspace)({ recipes: () => Effect.sync(recipes) }),
  );
const carryHarness = (
  options: Parameters<typeof harness>[0] = {},
  boot?: string,
  recipes?: () => ReadonlyArray<StoredRecipe>,
  present?: typeof presentFixtureSession,
) =>
  harnessWith(
    {
      ...options,
      // The host turns copying on in its own settings; carry tests run with it on.
      settings: { avalonSessionCarry: true, avalonSessionFork: true, ...options.settings },
    },
    carryServices(boot, recipes, present),
  );
// The host's switch back to ending a session's carry after an outside read in it.
const OLD_RULE = { avalonSessionOutsideEndsCarry: true } as const;
const seedCarryRoom = Effect.gen(function* () {
  const sql = yield* seedCarry;
  yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, title, last_seq, created_at, shared_at, shared_from_seq)
    VALUES ('room', ${orgId}, 'team_group', 'Tidewater dispatch', 0, '2026-11-26', 1, 1)`;
  yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
    VALUES ('room-zoya', ${orgId}, 'room', 'person', 'zoya', 'member', '2026-11-26'),
      ('room-meera', ${orgId}, 'room', 'person', 'meera', 'member', '2026-11-26')`;
  return sql;
});
const carryRows = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<{
    wakeupId: AvalonWakeupId;
    threadId: ThreadId;
    status: string;
    reason: string | null;
    markSource: string | null;
    endedDetail: string | null;
    lane: string | null;
    gapMs: number | null;
    companyGapMs: number | null;
    ageClock: number | null;
    lastRequestAt: number | null;
    sent: string | null;
    missed: number;
    compacted: number | null;
    captured: number;
    outsideAtBuild: number | null;
    carriedFrom: string | null;
    throwaway: number | null;
    delta: string | null;
  }>`SELECT wakeup_id AS "wakeupId", thread_id AS "threadId", status, delta_json AS delta,
    json_extract(carry_json, '$.reason') AS reason, json_extract(carry_json, '$.sent') AS sent,
    json_extract(carry_json, '$.markSource') AS "markSource",
    json_extract(carry_json, '$.outsideAtBuild') AS "outsideAtBuild",
    json_extract(carry_json, '$.carriedFrom') AS "carriedFrom",
    json_extract(carry_json, '$.throwaway') AS throwaway,
    json_extract(carry_json, '$.endedDetail') AS "endedDetail",
    json_extract(carry_json, '$.lane') AS lane,
    json_extract(carry_json, '$.gapMs') AS "gapMs",
    json_extract(carry_json, '$.companyGapMs') AS "companyGapMs",
    json_extract(carry_json, '$.ageClock') AS "ageClock",
    last_request_at AS "lastRequestAt",
    json_extract(carry_json, '$.missed') AS missed,
    json_extract(carry_json, '$.compacted') AS compacted,
    json_extract(carry_json, '$.cursorCaptured') AS captured
    FROM avalon_wakeups WHERE org_id = ${orgId} ORDER BY started_at, wakeup_id`;
});
const carryProjection = Effect.gen(function* () {
  const rows = yield* carryRows;
  return yield* (yield* ThreadManagement.ThreadManagementService).getThreadProjection(
    rows.at(-1)!.threadId,
  );
});
const carriedSend = (projection: Effect.Success<typeof carryProjection>) => {
  const run = projection.runs.at(-1)!;
  return {
    run,
    text: projection.messages.find((message) => message.id === run.userMessageId)?.text,
  };
};

describe("WakeupRunner", () => {
  it.effect.each([
    { state: "paused", access: "owner", activation: 1, changed: false, reason: "paused" },
    { state: "removed", access: "owner", activation: 1, changed: false, reason: "removed" },
    { state: "on", access: "owner", activation: 2, changed: false, reason: "paused" },
    { state: "on", access: "member", activation: 1, changed: false, reason: "setter_demoted" },
    { state: "on", access: "owner", activation: 1, changed: true, reason: "wording_changed" },
    {
      state: "on",
      access: "owner",
      activation: 1,
      changed: false,
      reason: "condition_retired",
      extra: "retired",
    },
    {
      state: "on",
      access: "owner",
      activation: 1,
      changed: false,
      reason: "setter_left",
      extra: "left",
    },
    {
      state: "on",
      access: "owner",
      activation: 1,
      changed: false,
      reason: "mailbox_unavailable",
      extra: "disconnected",
    },
    {
      state: "on",
      access: "owner",
      activation: 1,
      changed: false,
      reason: "destination_unavailable",
      extra: "second reader",
    },
  ] as const)(
    "records a held mail rule wake ($state, $access, $activation, changed=$changed)",
    (scenario) => {
      const chatId = AvalonChatId.make("owner-chat");
      const eventId = "pulse-a8c7d840";
      const ruleId = "mr_451dc7e9";
      const arrivals = ["arr_a2c71e69", "arr_a2c71e70"];
      let providerRuns = 0;
      return Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        yield* sql`UPDATE avalon_chats SET kind = 'direct', direct_key = 'meera:lead' WHERE chat_id = ${chatId}`;
        yield* sql`UPDATE avalon_people SET display_name = 'Rhea', access = 'owner'
          WHERE org_id = ${orgId} AND person_id = 'owner'`;
        yield* sql`INSERT INTO avalon_people (org_id, person_id, handle, display_name, created_at, access)
          VALUES (${orgId}, 'meera', 'meera', 'Meera', '2026-11-08T00:00:00.000Z',
            ${scenario.access === "owner" ? "co_owner" : scenario.access})`;
        yield* sql`INSERT INTO avalon_chat_members (org_id, chat_id, principal_kind, person_id, member_id,
        role, joined_at) VALUES (${orgId}, ${chatId}, 'person', 'meera', 'meera_member',
          'member', '2026-11-08T00:00:00Z')`;
        yield* sql`INSERT INTO avalon_chat_members (org_id, chat_id, principal_kind, agent_id, member_id,
        role, joined_at) VALUES (${orgId}, ${chatId}, 'agent', ${agentId}, 'finance_member',
          'member', '2026-11-08T00:00:00Z')`;
        yield* sql`INSERT INTO avalon_connections (org_id, connection_id, preset, label, kind, url_host,
        auth, reach, state, created_at, updated_at) VALUES (${orgId}, 'con_a710a70', 'google',
          'Accounts', 'builtin', 'gmail.googleapis.com', 'oauth', 'closed', 'active', 1, 1)`;
        const extra = "extra" in scenario ? scenario.extra : undefined;
        const match = `{"from":[],"subjectHas":[],"withFile":null,"classes":${extra === "retired" ? '["known_biller"]' : "null"}}`;
        const tapped = "File the Juniper Cold Chain invoice.";
        yield* sql`INSERT INTO avalon_mail_rules (org_id, rule_id, connection_id, match_json, what,
        agent_id, chat_id, said_by, source_event, content_sha256, state, monthly_cap,
        created_at, updated_at, activation) VALUES (${orgId}, ${ruleId}, 'con_a710a70',
          ${match}, ${scenario.changed ? "Send the invoice." : tapped}, ${agentId}, ${chatId},
          'meera', 'tap_a830a4', ${mailRuleContentHash(match, tapped)}, ${scenario.state}, 30,
          1, 1, ${scenario.activation})`;
        yield* sql`UPDATE avalon_mail_rules SET month = '2026-11', fired = 1 WHERE rule_id = ${ruleId}`;
        if (extra === "left")
          yield* sql`UPDATE avalon_people SET removed_at = 1 WHERE person_id = 'meera'`;
        if (extra === "disconnected")
          yield* sql`UPDATE avalon_connections SET removed_at = 1 WHERE connection_id = 'con_a710a70'`;
        if (extra === "second reader")
          yield* sql`INSERT INTO avalon_chat_members (org_id, chat_id, principal_kind, person_id,
            member_id, role, joined_at) VALUES (${orgId}, ${chatId}, 'person', 'owner',
            'rhea_member', 'member', '2026-11-08T00:00:00Z')`;
        for (const [index, arrivalId] of arrivals.entries()) {
          yield* sql`INSERT INTO avalon_arrivals (org_id, arrival_id, connection_id, message_id, noticed_at,
          class, state, rule_id, rule_state, event_id) VALUES (${orgId}, ${arrivalId},
            'con_a710a70', ${`mail_${index}`}, 1, 'unknown_person', 'new', ${ruleId},
            ${index === 0 ? "woke" : "batched"}, ${eventId})`;
          yield* sql`INSERT INTO avalon_mail_rule_runs (org_id, event_id, arrival_id, rule_id, state, manual)
          VALUES (${orgId}, ${eventId}, ${arrivalId}, ${ruleId}, ${index === 0 ? "woke" : "batched"}, 0)`;
        }
        yield* queue.enqueue(
          decodeEvent({
            _tag: "pulse",
            orgId,
            agentId,
            eventId,
            receivedAt: "2026-11-08T00:00:00.000Z",
            dedupeKey: `rule:${ruleId}:mail_0`,
            provenance: { _tag: "system" },
            factKeys: [],
            chatId,
            rule: { ruleId, activation: 1 },
          }),
        );
        yield* Fiber.join(yield* run());
        assert.strictEqual(providerRuns, 0);
        const [event] = yield* sql<{ state: string; wakeup_id: string }>`
        SELECT state, wakeup_id FROM avalon_events WHERE event_id = ${eventId}`;
        assert.strictEqual(event?.state, "done");
        assert.isString(event?.wakeup_id);
        assert.deepStrictEqual(
          yield* sql`SELECT arrival_id, wakeup_id, outcome, hold_reason FROM avalon_mail_rule_runs
          WHERE event_id = ${eventId} ORDER BY arrival_id`,
          arrivals.map((arrival_id) => ({
            arrival_id,
            wakeup_id: event!.wakeup_id,
            outcome: "held",
            hold_reason: scenario.reason,
          })),
        );
        // A wake that never started gives its month's run back.
        assert.deepStrictEqual(
          yield* sql`SELECT fired FROM avalon_mail_rules WHERE rule_id = ${ruleId}`,
          [{ fired: 0 }],
        );
        assert.deepStrictEqual(
          yield* allTold,
          scenario.changed
            ? [
                "meera: Mail rule on Accounts · Was changed outside Avalon Flow, so it won't run. Remove it, then ask for it again.",
              ]
            : extra === "retired"
              ? [
                  "meera: Mail rule on Accounts · Uses a condition that isn't supported anymore, so it won't run. Edit or remove it.",
                ]
              : [],
        );
      }).pipe(
        Effect.provide(
          harnessWith(
            {
              onTurn: () =>
                Effect.sync(() => {
                  providerRuns++;
                }),
            },
            Layer.mergeAll(
              ChatHub.layer,
              AvalonLeadPrompt.layer.pipe(
                Layer.provide(
                  Layer.mock(Memory.Memory)({
                    query: () => Effect.succeed([]),
                    readPromptSnapshot: () =>
                      Effect.succeed({ rules: "", index: "", items: [], bodies: new Map() }),
                  }),
                ),
              ),
              Layer.mock(AvalonReplyBridge)({
                lane: () =>
                  Effect.succeedSome({
                    chatId,
                    mode: "notice",
                    voice: "send",
                    owed: false,
                    leadName: "Finance",
                  }),
                preparing: () => Effect.void,
                begin: () => Effect.sync(() => assert.fail("A held rule reached provider setup.")),
                end: () => Effect.void,
              }),
            ),
          ),
        ),
        provideDeterministicTestRuntime,
      );
    },
  );

  it.effect("does not spin the org loop while a lead with queued events is still finishing", () =>
    Effect.gen(function* () {
      const commitEntered = Deferred.makeUnsafe<void>();
      const commitRelease = Deferred.makeUnsafe<void>();
      let watchForSpin = false;
      let unsolicitedWakes = 0;
      let expectedScans = 1;
      let commits = 0;
      let readyCalls = 0;
      let subscriptions = 0;
      const writer = Layer.succeed(
        Writer.MemoryWriter,
        Writer.MemoryWriter.of({
          readRulesBook: () => Effect.die("Unused"),
          saveRulesBook: () => Effect.die("Unused"),
          stagedDeferral: () => Effect.die("unused"),
          dropStagedDeferral: () => Effect.die("unused"),
          dreamBase: () => Effect.die("unused"),
          commitDream: () => Effect.die("unused"),
          landDream: () => Effect.die("unused"),
          deleteDreamBranch: () => Effect.die("unused"),
          reconcileSharing: () => Effect.void,
          stripQuotes: () => Effect.void,
          undoChange: () => Effect.die("unused"),
          relabel: () => Effect.die("unused"),
          retire: () => Effect.die("unused"),
          restore: () => Effect.die("unused"),
          recordDecision: () => Effect.die("unused"),
          staged: () => Effect.succeed(false),
          stage: () => Effect.die("unused"),
          appendJournal: () => Effect.void,
          discard: () => Effect.void,
          commitWakeup: () =>
            Effect.gen(function* () {
              commits++;
              if (commits === 1) {
                yield* Deferred.succeed(commitEntered, undefined);
                yield* Deferred.await(commitRelease);
              }
              return { commit: `fixture-${commits}` };
            }),
        }),
      );
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* seed;
          const queue = yield* AvalonEventQueue.AvalonEventQueue;
          const sql = yield* SqlClient.SqlClient;
          const runner = yield* WakeupRunner.WakeupRunner;
          yield* queue.enqueue(yield* ownerSays("loop-first"));
          yield* runner.start;
          yield* TestClock.adjust("20 seconds");
          yield* Deferred.await(commitEntered);
          // The lead is still finishing its first wake-up, with more work queued.
          watchForSpin = true;
          yield* queue.enqueue(event("loop-second"));
          yield* TestClock.adjust("35 seconds");
          assert.strictEqual(unsolicitedWakes, 0);
          assert.isAtMost(readyCalls, expectedScans);
          // Every pass shares the loop's one subscription to T3's events.
          assert.isAbove(readyCalls, 1);
          assert.strictEqual(subscriptions, 1);
          yield* Deferred.succeed(commitRelease, undefined);
          // The finish wakes the loop at once: the queued event is claimed with no clock advance,
          // where a missed wake would wait for the 60-second cap.
          while (true) {
            const changed = yield* queue.changes(orgId);
            const [second] = yield* sql<{
              state: string;
            }>`SELECT state FROM avalon_events WHERE org_id = ${orgId} AND event_id = 'loop-second'`;
            if (second?.state !== "queued") break;
            yield* changed;
          }
          const states = yield* sql<{
            event_id: string;
            state: string;
          }>`SELECT event_id, state FROM avalon_events WHERE org_id = ${orgId} ORDER BY event_id`;
          assert.strictEqual(states[0]?.state, "done");
          assert.notStrictEqual(states[1]?.state, "queued");
          assert.deepStrictEqual(
            (yield* sql`SELECT memory_commit FROM avalon_wakeups WHERE org_id = ${orgId} AND status = 'completed' ORDER BY started_at`)[0],
            { memory_commit: "fixture-1" },
          );
        }),
      ).pipe(
        Effect.provide(
          harnessWith(
            {
              writer,
              onReadyLeads: () => {
                readyCalls++;
              },
              onDomainSubscribe: () => {
                subscriptions++;
              },
            },
            Layer.succeed(WakeupRunner.AvalonWakeupHooks, {
              memoryCheckoutInvalid: () => Effect.void,
              orgWake: (source) => {
                if (source === "timer" && watchForSpin) unsolicitedWakes++;
                else expectedScans++;
              },
            }),
          ),
        ),
      );
    }).pipe(provideDeterministicTestRuntime),
  );
  it.effect("wakes a company created after start on its first event, not a minute later", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        const sql = yield* SqlClient.SqlClient;
        const runner = yield* WakeupRunner.WakeupRunner;
        yield* runner.start;
        // Discovery has run and found no company.
        yield* TestClock.adjust("1 second");
        yield* seed;
        yield* queue.enqueue(yield* ownerSays("new-company-first"));
        yield* TestClock.adjust("20 seconds");
        const [first] = yield* sql<{ state: string }>`SELECT state FROM avalon_events
          WHERE org_id = ${orgId} AND event_id = 'new-company-first'`;
        assert.notStrictEqual(first?.state, "queued");
      }),
    ).pipe(Effect.provide(harness()), provideDeterministicTestRuntime),
  );
  it.effect("tells of a saved event it can't read, once, and runs the rest", () =>
    Effect.scoped(
      Effect.gen(function* () {
        yield* seed;
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        const sql = yield* SqlClient.SqlClient;
        const troubles = sql`SELECT cause, detail, closed_at FROM avalon_troubles`;
        const told = [
          { cause: "unknown", detail: "Unreadable saved work: routine damaged", closed_at: null },
        ];
        yield* queue.enqueue(event("damaged"));
        yield* sql`UPDATE avalon_events SET json = json_remove(json, '$.receivedAt')`;
        yield* (yield* WakeupRunner.WakeupRunner).start;
        yield* TestClock.adjust("20 seconds");
        assert.deepStrictEqual(yield* troubles, told);
        yield* queue.enqueue(event("readable"));
        yield* TestClock.adjust("3 minutes");
        assert.deepStrictEqual(yield* troubles, told);
        assert.deepStrictEqual(
          yield* sql`SELECT event_id, state FROM avalon_events ORDER BY event_id`,
          [
            { event_id: "damaged", state: "failed" },
            { event_id: "readable", state: "done" },
          ],
        );
      }),
    ).pipe(Effect.provide(harnessWith({}, hostCare)), provideDeterministicTestRuntime),
  );
  it.effect("runs a reminder that came due in a provider outage once it ends, by itself", () =>
    Effect.gen(function* () {
      let down = true;
      let turns = 0;
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* seed;
          const sql = yield* SqlClient.SqlClient;
          yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(
            decodeEvent({
              ...event("reminder"),
              receivedAt: "2026-11-08T00:00:00.000Z",
              _tag: "deferral.due",
              subject: { type: "reminder", itemId: "item" },
              lateByMs: 0,
            }),
          );
          yield* (yield* WakeupRunner.WakeupRunner).start;
          for (let minute = 0; minute < 60; minute++) yield* TestClock.adjust("1 minute");
          assert.deepStrictEqual(yield* sql`SELECT state FROM avalon_events`, [
            { state: "queued" },
          ]);
          // Quick tries for a blip, then one every quarter of an hour.
          assert.isAtMost(turns, 7);
          down = false;
          turns = 0;
          for (let minute = 0; minute < 30; minute++) yield* TestClock.adjust("1 minute");
          assert.strictEqual(turns, 1);
          assert.deepStrictEqual(yield* sql`SELECT state FROM avalon_events`, [{ state: "done" }]);
          assert.deepStrictEqual(
            yield* sql`SELECT closed_at IS NULL AS open FROM avalon_troubles`,
            [{ open: 0 }],
          );
        }),
      ).pipe(
        Effect.provide(
          harnessWith(
            {
              get failed() {
                return down;
              },
              failureClass: "transport_error",
              onTurn: () => Effect.sync(() => void turns++),
              readItem: (orgId, id) =>
                Effect.succeed({ head: fixtureHead(orgId, id, "Call the bank"), body: "Body\n" }),
            },
            hostCare,
          ),
        ),
      );
    }).pipe(provideDeterministicTestRuntime),
  );
  it.effect("moves a lead's thread off the shared project into its own checkout's", () =>
    Effect.gen(function* () {
      let projectId = ProjectId.make(`${STORED_ID.prefix}org`);
      yield* Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        const threads = yield* ThreadManagement.ThreadManagementService;
        const leadThread = Effect.map(
          sql<{ threadId: string }>`SELECT thread_id AS "threadId" FROM avalon_leads`,
          ([row]) => ThreadId.make(row!.threadId),
        );
        yield* wake("on-shared", "owner-chat");
        const shared = yield* leadThread;
        projectId = ProjectId.make(`${STORED_ID.prefix}org:lead`);
        yield* wake("on-own", "owner-chat");
        const own = yield* leadThread;
        assert.notStrictEqual(own, shared);
        assert.strictEqual((yield* threads.getThreadProjection(own)).thread.projectId, projectId);
        assert.deepStrictEqual(
          yield* sql`SELECT thread_id FROM avalon_agent_threads WHERE ended_at IS NULL`,
          [{ thread_id: own }],
        );
      }).pipe(Effect.provide(harness({ projectId: () => projectId })));
    }).pipe(provideDeterministicTestRuntime),
  );
  it.effect(
    "runs a turn a teammate can read on its own thread without file tools, and the owner's back on his",
    () => {
      const memory: Array<string> = [];
      // Whether the running turn saved something for the team (`LeadMemory`).
      let saved = false;
      const writer = Layer.mock(Writer.MemoryWriter)({
        appendJournal: (_org, wakeupId) => Effect.sync(() => memory.push(`journal:${wakeupId}`)),
        commitWakeup: (_org, wakeupId) =>
          Effect.sync(() => (memory.push(`commit:${wakeupId}`), { commit: "fixture" })),
        discard: (_org, wakeupId) => Effect.sync(() => memory.push(`discard:${wakeupId}`)),
        staged: () => Effect.sync(() => saved),
      });
      const checkouts: Array<{ readonly chat: string; readonly reset: boolean }> = [];
      return Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        const at = "2026-11-08T00:00:00.000Z";
        yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at)
            VALUES ('teammate', 'org', 'teammate', 'Teammate', ${at})`;
        const turn = Effect.fn("test.turn")(function* (id: string) {
          yield* wake(id, "owner-chat");
          const [lead] = yield* sql<{
            threadId: string;
          }>`SELECT thread_id AS "threadId" FROM avalon_leads`;
          const [wakeup] = yield* sql<{
            audience: string;
            wakeupId: string;
          }>`SELECT audience, wakeup_id AS "wakeupId" FROM avalon_wakeups
              WHERE event_ids LIKE ${`%"${id}"%`}`;
          return {
            threadId: lead!.threadId,
            audience: wakeup?.audience,
            wakeupId: wakeup?.wakeupId,
          };
        });
        const alone = yield* turn("alone");
        assert.deepStrictEqual(alone.audience, "owner_only");
        assert.isTrue(alone.threadId.startsWith(STORED_ID.prefix));
        yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
            VALUES ('teammate-member', 'org', 'owner-chat', 'person', 'teammate', 'member', ${at})`;
        const shared = yield* turn("shared");
        assert.deepStrictEqual(shared.audience, "shared");
        assert.isTrue(shared.threadId.startsWith(SHARED_THREAD_PREFIX));
        saved = true;
        const saving = yield* turn("saving");
        assert.deepStrictEqual(saving.audience, "shared");
        saved = false;
        yield* sql`UPDATE avalon_chat_members SET left_at = ${at} WHERE member_id = 'teammate-member'`;
        const again = yield* turn("again");
        assert.strictEqual(again.threadId, alone.threadId);
        assert.deepStrictEqual(
          yield* sql`SELECT thread_id, chat_id FROM avalon_agent_threads WHERE ended_at IS NULL
            ORDER BY thread_id`,
          [
            { thread_id: shared.threadId, chat_id: "owner-chat" },
            { thread_id: alone.threadId, chat_id: "owner-chat" },
          ],
        );
        // The shared turn left no journal entry.
        const kept = (wakeupId: string | undefined) =>
          memory.filter(
            (write) => write === `journal:${wakeupId}` || write === `commit:${wakeupId}`,
          );
        assert.deepStrictEqual(kept(alone.wakeupId), [`commit:${alone.wakeupId}`]);
        assert.deepStrictEqual(kept(shared.wakeupId), []);
        assert.include(memory, `discard:${shared.wakeupId}`);
        // One that saved something for the team commits exactly that.
        assert.deepStrictEqual(kept(saving.wakeupId), [`commit:${saving.wakeupId}`]);
        assert.deepStrictEqual(kept(again.wakeupId), [`commit:${again.wakeupId}`]);
        // A stranger's pull request is reviewed on a thread of its own, which no other turn takes.
        yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(
          decodeEvent({
            _tag: "github",
            orgId,
            agentId,
            eventId: "stranger-review",
            receivedAt: at,
            dedupeKey: "poll:review:invented-org/app#7",
            provenance: { _tag: "system" },
            deliveryId: "poll:review:invented-org/app#7",
            eventName: "review",
            repo: "invented-org/app",
            summary: "review on invented-org/app#7 by stranger",
            trigger: {
              key: "review:invented-org/app#7",
              kind: "review",
              item: "pull",
              number: 7,
              url: "https://github.com/invented-org/app/pull/7",
              title: "Fix typo",
              author: "stranger",
              association: "NONE",
              inside: false,
              text: "Invented",
            },
          }),
        );
        yield* Fiber.join(yield* run());
        const [reviewed] = yield* sql<{ threadId: string; audience: string; wakeupId: string }>`
          SELECT thread_id AS "threadId", audience, wakeup_id AS "wakeupId" FROM avalon_wakeups
          WHERE event_ids LIKE '%stranger-review%'`;
        assert.strictEqual(reviewed?.audience, "shared");
        assert.isTrue(reviewed!.threadId.startsWith(REVIEW_THREAD_PREFIX));
        assert.deepStrictEqual(kept(reviewed!.wakeupId), []);
        // The stranger's content is read in a fresh folder of its own, never the chat's kept one.
        const review = checkouts.at(-1);
        assert.isTrue(review?.reset === true && review.chat.endsWith("#outside"));
        assert.isFalse(checkouts.some((call) => !call.reset && call.chat.endsWith("#outside")));
        // Bills to read run on a confined thread of their own too, which no other turn takes.
        yield* sql`INSERT INTO avalon_bill_reads (org_id, sha256, attachment_id, chat_id, message_id,
            name, file_type, mime_type, size_bytes, batch_id, position, agent_id, card_chat_id,
            widget_id, added_by_person_id, added_at, state, event_id, reads)
          VALUES ('org', ${"a".repeat(64)}, ${`${STORED_ID.attachmentDash}00000000-0000-4000-8000-000000000001`}, 'owner-chat',
            'bills:b-1', 'IMG_0001.png', 'image', 'image/png', 68, 'b-1', 0, ${agentId},
            'owner-chat', 'bills:b-1', 'owner', 0, 'reading', 'bills-1', 1)`;
        yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(
          decodeEvent({
            _tag: "bills.read",
            orgId,
            agentId,
            eventId: "bills-1",
            receivedAt: at,
            dedupeKey: null,
            provenance: { _tag: "system" },
            chatId: "owner-chat",
            batchId: "b-1",
            bills: ["a".repeat(64)],
          }),
        );
        yield* Fiber.join(yield* run());
        const [billsTurn] = yield* sql<{ threadId: string }>`SELECT thread_id AS "threadId"
          FROM avalon_wakeups WHERE event_ids LIKE '%bills-1%'`;
        assert.isTrue(billsTurn!.threadId.startsWith(BILLS_THREAD_PREFIX));
        yield* sql`UPDATE avalon_chat_members SET left_at = NULL WHERE member_id = 'teammate-member'`;
        assert.strictEqual((yield* turn("after-review")).threadId, shared.threadId);
      }).pipe(
        Effect.provide(
          harness({
            writer,
            chatCheckout: (_orgId, _lead, chat, options) =>
              Effect.sync(() => {
                checkouts.push({
                  chat: "outside" in options ? `${chat}#outside` : chat,
                  reset: "reset" in options,
                });
                return NodeOS.tmpdir();
              }),
          }),
        ),
        provideDeterministicTestRuntime,
      );
    },
  );
  it.effect("runs each teammate's chat on its own thread and keeps the owner's", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      const at = "2026-11-08T00:00:00.000Z";
      let seq = 0;
      for (const person of ["asha", "ravi"]) {
        yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at)
          VALUES (${person}, 'org', ${person}, ${person}, ${at})`;
        yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, direct_key, last_seq, created_at)
          VALUES (${`dm-${person}`}, 'org', 'direct', ${`${person}:lead`}, 0, ${at})`;
        yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
          VALUES (${`${person}-member`}, 'org', ${`dm-${person}`}, 'person', ${person}, 'member', ${at})`;
      }
      const says = Effect.fn("test.teammateSays")(function* (id: string, person: string) {
        seq++;
        const chatId = `dm-${person}`;
        yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind, author_person_id,
            author_member_id, author_role, kind, body, mentions_json, status, created_at)
          VALUES (${id}, 'org', ${chatId}, ${seq}, 'human', ${person}, ${`${person}-member`}, 'member',
            'text', 'Invented question', '[]', 'posted', ${at})`;
        yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(
          decodeEvent({
            _tag: "chat.message",
            orgId,
            agentId,
            eventId: id,
            receivedAt: at,
            dedupeKey: id,
            provenance: { _tag: "human", personId: person, memberId: `${person}-member` },
            chatId,
            messageId: id,
          }),
        );
        yield* Fiber.join(yield* run());
        const [row] = yield* sql<{ threadId: string }>`SELECT thread_id AS "threadId"
          FROM avalon_wakeups WHERE event_ids LIKE ${`%"${id}"%`}`;
        return row!.threadId;
      });
      const thread = Effect.fn("test.thread")(function* (id: string) {
        const [row] = yield* sql<{ threadId: string }>`SELECT thread_id AS "threadId"
          FROM avalon_wakeups WHERE event_ids LIKE ${`%"${id}"%`}`;
        return row!.threadId;
      });
      yield* wake("owner-first", "owner-chat");
      const owner = yield* thread("owner-first");
      const asha = yield* says("asha-1", "asha");
      const ravi = yield* says("ravi-1", "ravi");
      assert.isTrue(asha.startsWith(SHARED_THREAD_PREFIX));
      assert.isTrue(ravi.startsWith(SHARED_THREAD_PREFIX));
      assert.notStrictEqual(asha, ravi);
      assert.strictEqual(yield* says("asha-2", "asha"), asha);
      yield* wake("owner-again", "owner-chat");
      assert.strictEqual(yield* thread("owner-again"), owner);
      assert.deepStrictEqual(
        yield* sql`SELECT thread_id, chat_id FROM avalon_agent_threads WHERE ended_at IS NULL
          ORDER BY thread_id`,
        [
          { thread_id: owner, chat_id: "owner-chat" },
          ...[
            { thread_id: asha, chat_id: "dm-asha" },
            { thread_id: ravi, chat_id: "dm-ravi" },
          ].toSorted((a, b) => a.thread_id.localeCompare(b.thread_id)),
        ].toSorted((a, b) => a.thread_id.localeCompare(b.thread_id)),
      );
    }).pipe(Effect.provide(harness()), provideDeterministicTestRuntime),
  );
  it.effect(
    "a teammate joining mid-turn aborts it: nothing kept, its events answered shared on a fresh thread",
    () => {
      const memory: Array<string> = [];
      const writer = Layer.mock(Writer.MemoryWriter)({
        appendJournal: (_org, wakeupId) => Effect.sync(() => memory.push(`journal:${wakeupId}`)),
        commitWakeup: (_org, wakeupId) =>
          Effect.sync(() => (memory.push(`commit:${wakeupId}`), { commit: "fixture" })),
        discard: (_org, wakeupId) => Effect.sync(() => memory.push(`discard:${wakeupId}`)),
        staged: () => Effect.succeed(false),
      });
      // While the first turn runs, the teammate's join commits with its abort mark.
      let during: Effect.Effect<void> = Effect.void;
      return Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        const at = "2026-11-08T00:00:00.000Z";
        yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at)
            VALUES ('teammate', 'org', 'teammate', 'Teammate', ${at})`;
        during = sql
          .withTransaction(
            Effect.gen(function* () {
              yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
                VALUES ('teammate-member', 'org', 'owner-chat', 'person', 'teammate', 'member', ${at})`;
              yield* abortChatTurns({
                orgId,
                chatId: AvalonChatId.make("owner-chat"),
                personId: AvalonPersonId.make("teammate"),
              });
            }),
          )
          .pipe(
            Effect.provideService(SqlClient.SqlClient, sql),
            Effect.orDie,
            Effect.ensuring(Effect.sync(() => (during = Effect.void))),
          );
        yield* wake("asked", "owner-chat");
        const rows = sql<{
          wakeupId: string;
          status: string;
          audience: string | null;
          aborted: number;
          threadId: string | null;
        }>`SELECT wakeup_id AS "wakeupId", status, audience, aborted_at IS NOT NULL AS aborted,
            thread_id AS "threadId" FROM avalon_wakeups ORDER BY started_at, wakeup_id`;
        const [first] = yield* rows;
        assert.deepInclude(first, { status: "released", audience: "owner_only", aborted: 1 });
        assert.deepStrictEqual(
          yield* sql`SELECT state, attempts, wakeup_id AS "wakeupId" FROM avalon_events
            WHERE event_id = 'asked'`,
          [{ state: "queued", attempts: 0, wakeupId: null }],
        );
        assert.deepStrictEqual(
          memory.filter((write) => !write.startsWith("discard:")),
          [],
        );
        assert.include(memory, `discard:${first!.wakeupId}`);
        yield* Fiber.join(yield* run());
        const [, again] = yield* rows;
        assert.deepInclude(again, { status: "completed", audience: "shared", aborted: 0 });
        assert.isTrue(again!.threadId!.startsWith(SHARED_THREAD_PREFIX));
        assert.notStrictEqual(again!.threadId, first!.threadId);
        assert.deepStrictEqual(
          yield* sql`SELECT state, wakeup_id AS "wakeupId" FROM avalon_events WHERE event_id = 'asked'`,
          [{ state: "done", wakeupId: again!.wakeupId }],
        );
        assert.notInclude(memory, `journal:${again!.wakeupId}`);
        assert.notInclude(memory, `commit:${again!.wakeupId}`);
      }).pipe(
        Effect.provide(harness({ writer, onTurn: () => during })),
        provideDeterministicTestRuntime,
      );
    },
  );
  it.effect("retries when Claude fails before Avalon's quiet-run deadline", () =>
    Effect.gen(function* () {
      const holdRunning = yield* Deferred.make<void>();
      yield* Effect.gen(function* () {
        yield* privateRequest("unanswered");
        const sql = yield* SqlClient.SqlClient;
        const threads = yield* ThreadManagement.ThreadManagementService;
        const running = yield* threads.streamDomainEvents.pipe(
          Stream.filter(
            (event) => event.type === "provider-turn.updated" && event.payload.status === "running",
          ),
          Stream.take(1),
          Stream.runDrain,
          Effect.forkScoped,
        );
        const fiber = yield* run();
        yield* Fiber.join(running);
        yield* TestClock.adjust("10 minutes");
        yield* Deferred.succeed(holdRunning, undefined);
        yield* Fiber.join(fiber);
        assert.deepStrictEqual(yield* sql`SELECT status, quiet_since FROM avalon_wakeups`, [
          { status: "failed", quiet_since: null },
        ]);
        assert.deepStrictEqual(yield* sql`SELECT state, attempts FROM avalon_events`, [
          { state: "queued", attempts: 1 },
        ]);
        assert.deepStrictEqual(
          yield* sql`SELECT body FROM avalon_messages
            WHERE org_id = ${orgId} AND chat_id = 'direct' AND author_kind = 'system' ORDER BY seq`,
          [
            {
              body: "Lead couldn't start: Avalon Flow couldn't reach the AI provider. Trying again in a moment.",
            },
          ],
        );
      }).pipe(
        Effect.provide(
          harnessWith(
            {
              holdRunning,
              failed: true,
              failureClass: "transport_error",
              failureCode: "claude_request_unanswered",
              failureMessage:
                "Claude sent nothing for 10 minutes. The API or a gateway in front of it is not responding.",
            },
            ReplyBridge.layer.pipe(Layer.provideMerge(hostCare)),
          ),
        ),
      );
    }).pipe(provideDeterministicTestRuntime),
  );

  it.effect("hands the files on the messages it answers to the provider turn", () => {
    const photo = {
      type: "image" as const,
      id: `${STORED_ID.attachmentDash}0f0e0d0c-0b0a-4908-8706-050403020100`,
      name: "whiteboard.png",
      mimeType: "image/png",
      sizeBytes: 68,
    };
    const turnAttachments: Array<ReadonlyArray<ChatAttachment>> = [];
    return Effect.gen(function* () {
      yield* seed;
      yield* seedDirectChats;
      yield* wake("with-photo");
      assert.deepStrictEqual(turnAttachments, [[photo]]);
    }).pipe(
      Effect.provide(harness({ attachments: [photo], turnAttachments })),
      provideDeterministicTestRuntime,
    );
  });

  it.effect("handles the owner check in code without starting a provider turn", () =>
    Effect.gen(function* () {
      yield* seed;
      const queue = yield* AvalonEventQueue.AvalonEventQueue;
      const sql = yield* SqlClient.SqlClient;
      yield* queue.enqueue(event("owner-check"));
      yield* Fiber.join(yield* run());
      assert.deepEqual(
        yield* sql`SELECT state FROM avalon_events WHERE org_id = ${orgId} ORDER BY event_id`,
        [{ state: "done" }],
      );
      assert.deepEqual(
        yield* sql`SELECT thread_id, status FROM avalon_wakeups WHERE org_id = ${orgId} ORDER BY wakeup_id`,
        [{ thread_id: null, status: "completed" }],
      );
      assert.lengthOf(
        yield* sql`SELECT thread_id FROM avalon_agent_threads WHERE org_id = ${orgId} ORDER BY thread_id`,
        0,
      );
    }).pipe(
      Effect.provide(
        harness().pipe(
          Layer.provide(Layer.mock(OwnerCheck.OwnerCheck)({ post: () => Effect.succeed([]) })),
        ),
      ),
      provideDeterministicTestRuntime,
    ),
  );
  it.effect.each([
    ["a scheduled task gone from memory", "gone", 0],
    ["a scheduled task whose native task was deleted", "deleted", 0],
    ["a scheduled task paused since its run was queued", "paused", 0],
    ["a room's routine whose setter left since its run was queued", "left", 0],
    ["a question answered or withdrawn before its day", "question", 0],
    ["a scheduled task whose memory read failed, in a turn", "unread", 1],
    ["a started deferral whose item is gone since its card was drawn", "start-gone", 0],
    ["a started deferral whose item was edited since its card was drawn", "start-edited", 0],
    ["a Space trigger turned off since it woke the agent", "trigger-off", 0],
    ["a Space trigger still on, in a turn", "trigger-on", 1],
  ] as const)(
    "answers %s without the model when only avalon_skip could answer it",
    ([, kind, turns]) =>
      Effect.gen(function* () {
        const prompts: Array<AvalonLeadPromptInput> = [];
        yield* Effect.gen(function* () {
          yield* seed;
          const queue = yield* AvalonEventQueue.AvalonEventQueue;
          const sql = yield* SqlClient.SqlClient;
          if (kind === "deleted")
            yield* sql`INSERT INTO avalon_schedules (task_id, org_id, schedule_id, agent_id, chat_id,
              source_event, said_by, audience, content_sha256, inbox_thread_id, created_at, updated_at)
            VALUES ('deleted-task', ${orgId}, 'schedule-item', ${agentId}, 'owner-chat', 'ask',
              'owner', 'owner_only', 'sha', 'inbox', 0, 0)`;
          if (kind === "paused" || kind === "left") {
            yield* sql`INSERT INTO scheduled_tasks (task_id, title, prompt, enabled, schedule_json,
                project_id, workspace_strategy_json, model_selection_json, runtime_mode,
                interaction_mode, created_by, creation_source, created_at, updated_at,
                last_run_status, run_count)
              VALUES ('live-task', 'Invented', 'Invented', 1, '{}', 'p', '{}', '{}',
                'approval-required', 'plan', 'system', 'server', '2026-11-08T00:00:00.000Z',
                '2026-11-08T00:00:00.000Z', 'never', 0)`;
            yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at,
                removed_at, access)
              VALUES ('invented-setter', ${orgId}, 'invented-setter', 'Setter',
                '2026-11-08T00:00:00.000Z', ${kind === "left" ? 1 : null}, 'co_owner')`;
            yield* sql`INSERT INTO avalon_schedules (task_id, org_id, schedule_id, agent_id, chat_id,
                source_event, said_by, audience, content_sha256, inbox_thread_id, created_at,
                updated_at, pending_enabled)
              VALUES ('live-task', ${orgId}, 'schedule-item', ${agentId}, 'owner-chat', 'ask',
                'invented-setter', ${kind === "left" ? "shared" : "owner_only"}, 'sha', 'inbox', 0,
                0, ${kind === "paused" ? 0 : null})`;
          }
          const trigger = kind === "trigger-on" || kind === "trigger-off";
          if (trigger) {
            yield* ensureTriggerTables();
            yield* sql`UPDATE avalon_people SET access = 'owner' WHERE person_id = 'owner'`;
            yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
              VALUES ('owner-member', ${orgId}, 'owner-chat', 'person', 'owner', 'owner', '2026-11-08T00:00:00.000Z')`;
            yield* sql`INSERT INTO avalon_engine_triggers (org_id, trigger_id, space, name, when_json,
                action_json, made_by, state, started_at, created_at, updated_at)
              VALUES (${orgId}, 't1', 'invented', 'Invented', '{}', '{}', 'owner',
                ${kind === "trigger-on" ? "active" : "paused"}, 0, 0, 0)`;
            yield* sql`INSERT INTO avalon_engine_trigger_fires (org_id, trigger_id, fire_key, status, summary, event_id, at)
              VALUES (${orgId}, 't1', 'added:x', 'ran', '', 'due', 0)`;
            const store = yield* spaceStore();
            const by = { id: AvalonPersonId.make("owner"), owner: true };
            yield* store.publish(orgId, {
              sources: [
                {
                  space: "invented",
                  version: 1,
                  body: "space: invented\nname: Invented\nkinds:\n  things:\n    title: what\n    fields: { what: { type: text } }\n",
                },
              ],
              over: (yield* store.company(orgId)).definition,
              checkId: "check",
              by: by.id,
            });
            const wrote = yield* store.act(orgId, yield* store.who(orgId, by), {
              requestId: "add",
              via: "rpc",
              commands: [{ do: "add", kind: "things", with: { what: "Blue ladder" } }],
            });
            assert.isTrue("ok" in wrote, JSON.stringify(wrote));
            const recordId = "ok" in wrote ? wrote.wrote[0]!.id : "";
            yield* sql`INSERT INTO avalon_engine_trigger_wakes (org_id, event_id, trigger_id, facts_json)
              VALUES (${orgId}, 'due', 't1',
                ${JSON.stringify([{ _tag: "record", recordId, when: { _tag: "added", kind: "things" } }])})`;
          }
          const startKind = kind === "start-gone" || kind === "start-edited";
          if (startKind)
            yield* sql`INSERT INTO avalon_deferral_runs (org_id, item_id, state, due_at, on_due,
                snapshot_json, updated_at)
              VALUES (${orgId}, 'def-started', 'started', 0, 'start',
                ${JSON.stringify({
                  recordedAt: "2026-11-08T00:00:00.000Z",
                  supersededBy: null,
                  links: [],
                  github: null,
                  drawn: { fingerprint: "as-drawn" },
                })}, 0)`;
          yield* queue.enqueue(
            decodeEvent({
              orgId,
              agentId,
              eventId: "due",
              receivedAt: "2026-11-08T00:00:00.000Z",
              dedupeKey: trigger ? "space_trigger:t1:added:x" : "due",
              provenance: { _tag: "system" },
              ...(trigger
                ? {
                    _tag: "pulse",
                    factKeys: ["space_trigger:t1:added:x"],
                    chatId: "owner-chat",
                    origin: { agentId, chatId: "owner-chat", personId: "owner" },
                    checkIn: { scheduleId: "t1", title: "Invented", what: "Look.", slot: "x" },
                  }
                : {
                    _tag: "deferral.due",
                    subject:
                      kind === "question"
                        ? { type: "question", questionId: "question-1" }
                        : startKind
                          ? { type: "deferral", itemId: "def-started", phase: "due" }
                          : { type: "scheduled_task", itemId: "schedule-item", runId: "fire-1" },
                    lateByMs: 0,
                  }),
            }),
          );
          yield* Fiber.join(yield* run());
          assert.lengthOf(prompts, turns);
          if (kind === "trigger-on") {
            // What it is told is read as the turn starts, not when it was queued.
            const [event] = prompts[0]!.events;
            const what = event?._tag === "pulse" ? event.checkIn?.what : undefined;
            assert.include(what, "Look.");
            assert.include(what, "Blue ladder");
          }
          assert.deepEqual(yield* sql`SELECT state FROM avalon_events ORDER BY event_id`, [
            { state: "done" },
          ]);
          assert.deepEqual(
            (yield* sql<{ threadId: string | null; status: string }>`SELECT thread_id AS "threadId",
            status FROM avalon_wakeups ORDER BY wakeup_id`).map((row) => [
              row.threadId !== null,
              row.status,
            ]),
            [[turns > 0, "completed"]],
          );
          // An edited item's dropped start asks again, and a new tap takes a new start key.
          if (kind === "start-edited")
            assert.deepEqual(
              yield* sql`SELECT state, json_extract(snapshot_json, '$.restarts') AS restarts
                FROM avalon_deferral_runs WHERE item_id = 'def-started'`,
              [{ state: "asked", restarts: 1 }],
            );
        }).pipe(
          Effect.provide(
            harness({
              prompts,
              ...(kind === "start-edited"
                ? {
                    readItem: (orgId, id) =>
                      Effect.succeed({
                        head: fixtureHead(orgId, id, "Invented work, edited since"),
                        body: "Body\n",
                      }),
                  }
                : {}),
              ...(kind === "unread"
                ? {
                    readItem: (orgId) =>
                      Effect.fail(
                        new Memory.MemorySyncConflict({
                          orgId,
                          operation: "read",
                          reason: "fixture",
                        }),
                      ),
                  }
                : {}),
            }),
          ),
        );
      }).pipe(provideDeterministicTestRuntime),
  );
  it.effect.each([
    ["deleted native task", "native", true],
    ["live native task", "native", false],
    ["number feed from before Spaces", "feed", true],
    ["task only named like a feed", "feed", false],
    ["misdirected routine", "misdirected", true],
    ["native routine withheld in a shared chat", "withheld-native", true],
    ["memory schedule that vanished", "legacy", true],
    ["private memory schedule in a shared chat", "withheld-legacy", true],
    ["private reminder in a shared chat", "withheld-reminder", true],
    ["unavailable answer batched with work", "mixed", false],
    ["missing approved draft", "approved", true],
    ["missing lapsed question", "lapsed", true],
    ["missing chat answer", "answered", true],
    ["missing chat answer with an owed reply", "answered", false, "owed"],
    ["missing chat answer in a reply lane", "answered", false, "reply"],
    ["bill already read", "bill", true],
  ] as const)("handles %s at the final admission check", ([, kind, silent, guard]) => {
    let change = Effect.void;
    let memoryPresent = kind === "legacy" || kind === "withheld-legacy";
    const native =
      kind === "native" || kind === "misdirected" || kind === "withheld-native" || kind === "feed";
    const itemId = kind === "feed" ? "feed-invented" : "item";
    const shared = kind.startsWith("withheld-");
    const hash = "a".repeat(64);
    return Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      if (shared) {
        yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
          VALUES ('teammate', ${orgId}, 'teammate', 'Teammate', '2026-11-08T00:00:00.000Z', 'member')`;
        yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
          VALUES ('person-member', ${orgId}, 'owner-chat', 'person', 'teammate', 'member', '2026-11-08T00:00:00.000Z')`;
      }
      if (kind === "misdirected") yield* seedDirectChats;
      if (native) {
        yield* sql`INSERT INTO scheduled_tasks (task_id, title, prompt, enabled, schedule_json,
            project_id, workspace_strategy_json, model_selection_json, runtime_mode,
            interaction_mode, created_by, creation_source, created_at, updated_at,
            last_run_status, run_count)
          VALUES ('task', 'Invented', 'Invented', 1, '{}', 'p', '{}', '{}',
            'approval-required', 'plan', 'system', 'server', '2026-11-08T00:00:00.000Z',
            '2026-11-08T00:00:00.000Z', 'never', 0)`;
        yield* sql`INSERT INTO avalon_schedules (task_id, org_id, schedule_id, agent_id, chat_id,
            source_event, said_by, audience, content_sha256, inbox_thread_id, created_at, updated_at)
          VALUES ('task', ${orgId}, ${itemId}, ${agentId}, 'owner-chat', ${kind === "feed" && silent ? `${STORED_ID.numbers}nw_feed` : "ask"},
            'owner', 'owner_only', ${yield* AvalonSchedules.promptSha256("Invented")}, 'inbox', 0, 0)`;
        if (kind === "native" && silent)
          change = sql`DELETE FROM scheduled_tasks WHERE task_id = 'task'`.pipe(
            Effect.orDie,
            Effect.asVoid,
          );
      }
      if (kind === "legacy")
        change = Effect.sync(() => {
          memoryPresent = false;
        });
      if (kind === "bill") {
        yield* sql`INSERT INTO avalon_bill_reads (org_id, sha256, attachment_id, chat_id, message_id,
            name, file_type, mime_type, size_bytes, batch_id, position, agent_id, card_chat_id,
            widget_id, added_by_person_id, added_at, state, event_id, reads)
          VALUES (${orgId}, ${hash}, ${`${STORED_ID.attachmentDash}00000000-0000-4000-8000-000000000001`}, 'owner-chat',
            'bill-message', 'invented.png', 'image', 'image/png', 68, 'batch', 0, ${agentId},
            'owner-chat', 'bill-widget', 'owner', 0, 'reading', 'due', 1)`;
        change =
          sql`UPDATE avalon_bill_reads SET state = 'read', read_at = 1 WHERE org_id = ${orgId} AND sha256 = ${hash}`.pipe(
            Effect.orDie,
            Effect.asVoid,
          );
      }
      const base = { ...event("due"), receivedAt: "2026-11-08T00:00:00.000Z" };
      yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(
        decodeEvent(
          kind === "bill"
            ? { ...base, _tag: "bills.read", chatId: "owner-chat", batchId: "batch", bills: [hash] }
            : {
                ...base,
                _tag: "deferral.due",
                ...(kind === "misdirected" ? { chatId: "other-direct" } : {}),
                subject:
                  native || kind === "legacy" || kind === "withheld-legacy"
                    ? { type: "scheduled_task", itemId, runId: "fire" }
                    : kind === "withheld-reminder"
                      ? { type: "reminder", itemId: "item" }
                      : {
                          type: "question",
                          questionId: "question",
                          ...(kind === "approved" ? { answered: true } : {}),
                          [kind === "mixed" ? "lapsed" : kind]: true,
                        },
                lateByMs: 0,
              },
        ),
      );
      if (kind === "mixed")
        yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(
          decodeEvent({
            ...base,
            eventId: "valid",
            dedupeKey: "valid",
            _tag: "deferral.due",
            subject: { type: "country", country: "US", currency: "USD" },
            lateByMs: 0,
          }),
        );
      yield* Fiber.join(yield* run());
      assert.deepEqual(
        yield* sql`SELECT state, attempts, replied_at FROM avalon_events
        WHERE org_id = ${orgId} ORDER BY event_id`,
        Array.from({ length: kind === "mixed" ? 2 : 1 }, () => ({
          state: "done",
          attempts: 0,
          replied_at: null,
        })),
      );
      assert.lengthOf(
        yield* sql`SELECT run_id FROM orchestration_v2_projection_runs ORDER BY run_id`,
        silent ? 0 : 1,
      );
      if (silent) {
        assert.deepEqual(
          yield* sql`SELECT status, ending, run_id, thread_id, carry_json
          FROM avalon_wakeups WHERE org_id = ${orgId} ORDER BY wakeup_id`,
          [
            {
              status: "completed",
              // A feed goes before the check that names an ending.
              ending: kind === "feed" ? null : "skipped",
              run_id: null,
              thread_id: null,
              carry_json: null,
            },
          ],
        );
        assert.deepEqual(
          yield* sql`SELECT message_id FROM avalon_messages WHERE org_id = ${orgId} ORDER BY message_id`,
          [],
        );
      }
      if (kind === "bill")
        assert.deepEqual(
          yield* sql`SELECT state, read_at, reads FROM avalon_bill_reads
          WHERE org_id = ${orgId} ORDER BY sha256`,
          [{ state: "read", read_at: 1, reads: 1 }],
        );
    }).pipe(
      Effect.provide(
        harnessWith(
          {
            readItem: (orgId, id) =>
              Effect.suspend(() =>
                memoryPresent
                  ? Effect.succeed({
                      head: fixtureHead(orgId, id, "Invented task"),
                      body: "Body\n",
                    })
                  : Effect.fail(new Memory.MemoryNotFound({ orgId, id })),
              ),
            prepare: () =>
              Effect.suspend(() => change).pipe(
                Effect.as({ head: "abc", indexAsOf: DateTime.makeUnsafe(0), read: "/private/tmp" }),
              ),
          },
          Layer.mergeAll(
            AvalonLeadPrompt.layer,
            Layer.mock(ChatService.AvalonChatService)({}),
            guard === "owed" || guard === "reply"
              ? Layer.mock(AvalonReplyBridge)({
                  lane: () =>
                    Effect.succeedSome({
                      chatId: AvalonChatId.make("owner-chat"),
                      mode: guard === "reply" ? "reply" : "notice",
                      owed: guard === "owed",
                      voice: "text",
                      leadName: "Lead",
                    }),
                  preparing: () => Effect.void,
                  begin: () => Effect.void,
                  complete: () => Effect.void,
                  end: () => Effect.void,
                })
              : Layer.empty,
          ),
        ),
      ),
      provideDeterministicTestRuntime,
    );
  });
  it.effect("tells the turn's chat once which memory note was dropped", () =>
    Effect.gen(function* () {
      yield* seed;
      yield* seedDirectChats;
      const sql = yield* SqlClient.SqlClient;
      const queue = yield* AvalonEventQueue.AvalonEventQueue;
      yield* queue.enqueue(yield* ownerSays("save-note", "direct"));
      yield* sql`UPDATE avalon_chats SET last_seq = 1 WHERE org_id = ${orgId} AND chat_id = 'direct'`;
      yield* Fiber.join(yield* run());
      assert.deepStrictEqual(
        yield* sql`SELECT status, memory_commit FROM avalon_wakeups WHERE org_id = ${orgId}`,
        [{ status: "completed", memory_commit: "saved" }],
      );
      assert.deepStrictEqual(
        yield* sql`SELECT chat_id, body FROM avalon_messages WHERE message_id LIKE ${`${STORED_ID.memoryDash}conflict:%`}`,
        [
          {
            chat_id: "direct",
            body: "Avalon Flow couldn’t save “Delivery window” because memory changed while this turn was running.",
          },
        ],
      );
    }).pipe(
      Effect.provide(
        harnessWith(
          {
            writer: Layer.mock(Writer.MemoryWriter)({
              commitWakeup: () =>
                Effect.succeed({ commit: "saved", conflicts: ["Delivery window"] }),
              discard: () => Effect.void,
            }),
          },
          chatLayers,
        ),
      ),
      provideDeterministicTestRuntime,
    ),
  );

  it.effect("tells the turn's chat which memory note a stopped turn could not save", () => {
    let staged = true;
    return Effect.gen(function* () {
      const entered = yield* Deferred.make<void>();
      yield* Effect.gen(function* () {
        yield* seed;
        yield* seedDirectChats;
        const sql = yield* SqlClient.SqlClient;
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        yield* queue.enqueue(yield* ownerSays("stopped-note", "direct"));
        yield* sql`UPDATE avalon_chats SET last_seq = 1 WHERE org_id = ${orgId} AND chat_id = 'direct'`;
        const fiber = yield* run();
        yield* Deferred.await(entered);
        yield* Fiber.interrupt(fiber);
        assert.deepStrictEqual(
          yield* sql`SELECT status, memory_commit FROM avalon_wakeups WHERE org_id = ${orgId}`,
          [{ status: "interrupted", memory_commit: "landed" }],
        );
        assert.deepStrictEqual(
          yield* sql`SELECT chat_id, body FROM avalon_messages WHERE message_id LIKE ${`${STORED_ID.memoryDash}conflict:%`}`,
          [
            {
              chat_id: "direct",
              body: "Avalon Flow couldn’t save “Delivery window” because memory changed while this turn was running.",
            },
          ],
        );
      }).pipe(
        Effect.provide(
          harnessWith(
            {
              writer: Layer.mock(Writer.MemoryWriter)({
                appendJournal: () => Effect.void,
                staged: () => Effect.sync(() => staged),
                commitWakeup: () =>
                  Effect.sync(() => {
                    staged = false;
                    return { commit: "landed", conflicts: ["Delivery window"] };
                  }),
                discard: () => Effect.void,
              }),
              prepare: () =>
                Deferred.succeed(entered, undefined).pipe(Effect.andThen(Effect.never)),
            },
            chatLayers,
          ),
        ),
      );
    }).pipe(provideDeterministicTestRuntime);
  });

  it.effect("tells the turn's chat when a stopped turn's memory could not be saved at all", () => {
    const memory: Array<string> = [];
    return Effect.gen(function* () {
      const entered = yield* Deferred.make<void>();
      yield* Effect.gen(function* () {
        yield* seed;
        yield* seedDirectChats;
        const sql = yield* SqlClient.SqlClient;
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        yield* queue.enqueue(yield* ownerSays("stopped-lost", "direct"));
        yield* sql`UPDATE avalon_chats SET last_seq = 1 WHERE org_id = ${orgId} AND chat_id = 'direct'`;
        const fiber = yield* run();
        yield* Deferred.await(entered);
        yield* Fiber.interrupt(fiber);
        assert.include(memory, "discard");
        assert.deepStrictEqual(
          yield* sql`SELECT chat_id, body FROM avalon_messages WHERE message_id LIKE ${`${STORED_ID.memoryDash}lost:%`}`,
          [{ chat_id: "direct", body: WakeupRunner.STOPPED_MEMORY_LOST }],
        );
      }).pipe(
        Effect.provide(
          harnessWith(
            {
              writer: Layer.mock(Writer.MemoryWriter)({
                appendJournal: () => Effect.void,
                staged: () => Effect.succeed(true),
                commitWakeup: () =>
                  Effect.sync(() => void memory.push("commit")).pipe(
                    Effect.andThen(Effect.die("invented commit failure")),
                  ),
                discard: () => Effect.sync(() => void memory.push("discard")),
              }),
              prepare: () =>
                Deferred.succeed(entered, undefined).pipe(Effect.andThen(Effect.never)),
            },
            chatLayers,
          ),
        ),
      );
    }).pipe(provideDeterministicTestRuntime);
  });

  it("writes a turn's memory commit only through recordMemory", () => {
    const source = NodeFS.readFileSync(new URL("./WakeupRunner.ts", import.meta.url), "utf8");
    assert.lengthOf(source.match(/memory_commit\s*=/g) ?? [], 1);
  });

  it.effect(
    "delivers an owner's private reminder in their direct chat when it queued into a group",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        const chat = yield* ChatService.AvalonChatService;
        const deliveries = yield* LeadDelivery.AvalonLeadDelivery;
        const title = "Pick up the studio keys";
        yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
        VALUES ('teammate', ${orgId}, 'teammate', 'Teammate', '2026-11-08T00:00:00.000Z', 'member')`;
        yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
        VALUES ('teammate-in-group', ${orgId}, 'owner-chat', 'person', 'teammate', 'member', '2026-11-08T00:00:00.000Z')`;
        const direct = yield* chat.createDirect(
          { _tag: "person", orgId, personId: AvalonPersonId.make("owner") },
          { orgId, agentId },
        );
        const due = decodeEvent({
          ...event("private-reminder"),
          _tag: "deferral.due",
          receivedAt: "2026-11-08T00:00:00.000Z",
          chatId: "owner-chat",
          origin: { agentId, chatId: "owner-chat" },
          subject: { type: "reminder", itemId: "reminder" },
          lateByMs: 0,
        });
        const eventId = due.eventId;
        const fallbackBody = `Reminder: ${title}.`;
        yield* deliveries.handOff(due, {
          orgId,
          eventId,
          kind: "reminder",
          agentId,
          chatId: AvalonChatId.make("owner-chat"),
          widget: {
            widgetId: AvalonWidgetId.make("private-reminder"),
            type: "reminder",
            state: { itemId: "reminder", title, dueAt: "2026-11-08T00:00:00.000Z", status: "due" },
          },
          fallbackBody,
          deadlineAt: 10 * 60_000,
        });
        yield* Fiber.join(yield* run());
        const delivered = yield* Effect.result(deliveries.settle(orgId));
        assert.deepStrictEqual(
          yield* sql`SELECT chat_id, body FROM avalon_messages WHERE author_kind = 'system'`,
          [{ chat_id: direct.chatId, body: fallbackBody }],
        );
        assert.strictEqual(delivered._tag, "Success");
        assert.deepStrictEqual(
          yield* sql`SELECT state FROM avalon_events WHERE event_id = ${eventId}`,
          [{ state: "done" }],
        );
      }).pipe(
        Effect.provide(
          harnessWith(
            {
              readItem: (orgId, id) =>
                Effect.succeed({
                  head: fixtureHead(orgId, id, "Pick up the studio keys"),
                  body: "Fixture",
                }),
            },
            Layer.mergeAll(AvalonLeadPrompt.layer, LeadDelivery.serviceLayer).pipe(
              Layer.provideMerge(chatLayers),
            ),
          ),
        ),
        provideDeterministicTestRuntime,
      ),
  );

  it.effect("discards a failed commit session so the next wake-up can stage", () =>
    Effect.gen(function* () {
      let owner: string | undefined;
      let commits = 0;
      const writer = Layer.succeed(
        Writer.MemoryWriter,
        Writer.MemoryWriter.of({
          readRulesBook: () => Effect.die("Unused"),
          saveRulesBook: () => Effect.die("Unused"),
          stagedDeferral: () => Effect.die("unused"),
          dropStagedDeferral: () => Effect.die("unused"),
          dreamBase: () => Effect.die("unused"),
          commitDream: () => Effect.die("unused"),
          landDream: () => Effect.die("unused"),
          deleteDreamBranch: () => Effect.die("unused"),
          reconcileSharing: () => Effect.void,
          stripQuotes: () => Effect.void,
          undoChange: () => Effect.die("unused"),
          relabel: () => Effect.die("unused"),
          retire: () => Effect.die("unused"),
          restore: () => Effect.die("unused"),
          recordDecision: () => Effect.die("unused"),
          staged: () => Effect.succeed(false),
          stage: (_org, wakeup) =>
            Effect.sync(() => {
              assert.isTrue(owner === undefined || owner === wakeup);
              owner = wakeup;
            }),
          appendJournal: (_org, wakeup) =>
            Effect.sync(() => {
              assert.isTrue(owner === undefined || owner === wakeup);
              owner = wakeup;
            }),
          discard: (_org, wakeup) =>
            Effect.sync(() => {
              if (owner === wakeup) owner = undefined;
            }),
          commitWakeup: () =>
            Effect.suspend(() =>
              ++commits === 1
                ? Effect.fail(
                    new Writer.MemoryWriteRejected({ reason: "fixture validation failure" }),
                  )
                : Effect.succeed({ commit: "fixture" }),
            ),
        }),
      );
      yield* Effect.gen(function* () {
        yield* seed;
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        yield* queue.enqueue(event("first"));
        const first = yield* run();
        assert.strictEqual((yield* Fiber.await(first))._tag, "Failure");
        assert.isUndefined(owner);
        yield* Context.get(yield* Layer.build(writer), Writer.MemoryWriter).stage(
          orgId,
          "next-wakeup",
          {
            path: "claims/test.md",
            content: "fixture",
          },
        );
        yield* Context.get(yield* Layer.build(writer), Writer.MemoryWriter).discard(
          orgId,
          "next-wakeup",
        );
        yield* queue.enqueue(event("second"));
        yield* Fiber.join(yield* run());
        assert.strictEqual(commits, 2);
      }).pipe(Effect.provide(harness({ writer })));
    }).pipe(provideDeterministicTestRuntime),
  );
  it.effect(
    "a head start claimed in the owner's quiet hours runs immediately (quiet hours mute alerts only)",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        const sql = yield* SqlClient.SqlClient;
        const headStart = (id: string, key: string) =>
          decodeEvent({
            ...event(id),
            receivedAt: "1970-01-01T00:00:00.000Z",
            _tag: "pulse",
            dedupeKey: `${key}:0`,
            factKeys: [key],
          });
        // Midnight in the company's zone, inside the owner's quiet hours (22:00 to 07:00).
        yield* sql`INSERT INTO avalon_trigger_settings (org_id, time_zone, morning_brief,
          evening_summary, dream, full_rebuild_weekday, owner_check_weekday, owner_check,
          quiet_hours_json)
        VALUES (${orgId}, 'UTC', '08:30', '18:00', '02:00', 0, 1, '09:00',
          '{"from":"22:00","to":"07:00"}')`;
        yield* queue.enqueue(headStart("quote", "quote_unanswered:QT-1:last=0"));
        yield* Fiber.join(yield* run());
        yield* queue.enqueue(headStart("waiting", "client_waiting_on_us:CL-1:since=0"));
        yield* Fiber.join(yield* run());
        assert.deepStrictEqual(
          yield* sql`SELECT event_id, state = 'queued' AS queued FROM avalon_events ORDER BY event_id`,
          [
            { event_id: "quote", queued: 0 },
            { event_id: "waiting", queued: 0 },
          ],
        );
        assert.isEmpty(
          yield* sql`SELECT rule FROM avalon_gate_hits WHERE org_id = ${orgId} ORDER BY rowid`,
        );
      }).pipe(Effect.provide(harness()), provideDeterministicTestRuntime),
  );
  it.effect(
    "uses the host default for watchdog only, leaving a person's turn on the agent model",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        const sql = yield* SqlClient.SqlClient;
        const at = { receivedAt: "1970-01-01T00:00:00.000Z" };
        for (const next of [
          event("check-in"),
          decodeEvent({ ...event("quiet-check"), ...at, _tag: "pulse", factKeys: [] }),
          yield* ownerSays("asked"),
          decodeEvent({
            ...event("finding"),
            ...at,
            _tag: "watchdog",
            finding: "Check",
            itemIds: [],
          }),
        ]) {
          yield* queue.enqueue(next);
          yield* Fiber.join(yield* run());
        }
        assert.deepStrictEqual(
          yield* sql`SELECT event_id, model FROM avalon_events JOIN avalon_wakeups USING (org_id, wakeup_id)
          WHERE org_id = ${orgId} ORDER BY event_id`,
          [
            { event_id: "asked", model: selection.model },
            { event_id: "check-in", model: selection.model },
            { event_id: "finding", model: DEFAULT_AVALON_BACKGROUND_MODEL_SELECTION.model },
            { event_id: "quiet-check", model: selection.model },
          ],
        );
      }).pipe(Effect.provide(harness()), provideDeterministicTestRuntime),
  );
  it.effect.each([
    ["configured", backgroundSelection, false, backgroundSelection, true, undefined],
    [
      "nothing stored",
      undefined,
      false,
      DEFAULT_AVALON_BACKGROUND_MODEL_SELECTION,
      true,
      undefined,
    ],
    ["explicitly off", null, false, selection, false, undefined],
    ["mixed with a person's message", backgroundSelection, true, selection, false, undefined],
    [
      "blocked by provider policy",
      { ...blockedBackgroundSelection, instanceId: ProviderInstanceId.make("cursor") },
      false,
      selection,
      false,
      /doesn't run agents on cursor/,
    ],
    ["default's provider unavailable", undefined, false, selection, false, /isn't available/],
    ["default's provider signed out", undefined, false, selection, false, /is signed out/],
  ] as const)(
    "records the model on a bills wake-up: %s",
    ([name, configured, mixed, expected, background, refusal]) => {
      const providers = ProviderRegistryMock.layer([
        name === "default's provider unavailable"
          ? { ...backgroundProvider, enabled: false }
          : name === "default's provider signed out"
            ? { ...backgroundProvider, auth: { status: "unauthenticated" } }
            : backgroundProvider,
      ]);
      const contexts: unknown[] = [];
      const reasons: unknown[] = [];
      return Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        const settings = yield* ServerSettings.ServerSettingsService;
        const eventId = "background-bills";
        const batchId = "background-batch";
        const hash = "a".repeat(64);
        const chatId = mixed ? `bills:${eventId}` : "owner-chat";
        if (configured !== undefined)
          yield* settings.updateSettings({ avalonBackgroundModelSelection: configured });
        if (mixed) {
          // Force a mixed claim: the queue normally reserves a separate lane for each bill batch.
          yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, last_seq, created_at)
          VALUES (${chatId}, ${orgId}, 'team_group', 0, '2026-11-08')`;
          yield* queue.enqueue(yield* ownerSays("asked-with-bills", chatId));
        }
        yield* sql`INSERT INTO avalon_bill_reads (org_id, sha256, attachment_id, chat_id, message_id,
          name, file_type, mime_type, size_bytes, batch_id, position, agent_id, card_chat_id,
          widget_id, added_by_person_id, added_at, state, event_id, reads)
        VALUES (${orgId}, ${hash}, ${`${STORED_ID.attachmentDash}00000000-0000-4000-8000-000000000001`}, ${chatId},
          'bill-message', 'IMG_0001.png', 'image', 'image/png', 68, ${batchId}, 0, ${agentId},
          ${chatId}, 'bill-widget', 'owner', 0, 'reading', ${eventId}, 1)`;
        yield* queue.enqueue(
          decodeEvent({
            ...event(eventId),
            receivedAt: "2026-11-08T00:00:00.000Z",
            _tag: "bills.read",
            chatId,
            batchId,
            bills: [hash],
          }),
        );
        yield* Fiber.join(yield* run());
        assert.deepStrictEqual(
          yield* sql`SELECT model, status, json_array_length(event_ids) AS events FROM avalon_wakeups
          WHERE org_id = ${orgId}`,
          [{ model: expected.model, status: "completed", events: mixed ? 2 : 1 }],
        );
        assert.deepStrictEqual(contexts, [background]);
        if (refusal !== undefined) assert.match(String(reasons[0]), refusal);
        else assert.deepStrictEqual(reasons, []);
        assert.deepStrictEqual(
          (yield* settings.getSettings).avalonBackgroundModelSelection,
          configured,
        );
      }).pipe(
        Effect.provide(
          Layer.merge(
            harnessWith({}, providers),
            Logger.layer([
              Logger.make(({ message }) => {
                if (!Array.isArray(message)) return;
                if (message[0] === "Avalon wake-up context.") contexts.push(message[1]?.background);
                if (message[0] === "Avalon background model not used")
                  reasons.push(message[1]?.reason);
              }),
            ]),
          ),
        ),
        provideDeterministicTestRuntime,
      );
    },
  );
  it.effect(
    "at the limit runs the owner's urgent turn on the agent's one model, and holds a routine",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const budget = yield* Budget.AvalonBudget;
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        const sql = yield* SqlClient.SqlClient;
        yield* budget.set([{ _tag: "person", orgId, personId: AvalonPersonId.make("owner") }], {
          orgId,
          limits: { leadUnits: 0, workerUnits: 0 },
        });
        yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, agent_id, role, joined_at)
          VALUES ('owner-chat-agent', ${orgId}, 'owner-chat', 'agent', ${agentId}, 'member', '2026-11-08T00:00:00.000Z')`;
        const asked = yield* ownerSays("urgent");
        yield* sql`UPDATE avalon_chats SET last_seq = (SELECT MAX(seq) FROM avalon_messages
          WHERE org_id = ${orgId} AND chat_id = 'owner-chat')
          WHERE org_id = ${orgId} AND chat_id = 'owner-chat'`;
        yield* queue.enqueue(asked);
        yield* queue.enqueue(event("routine"));
        yield* Fiber.join(yield* run());
        assert.deepStrictEqual(
          yield* sql`SELECT model, status FROM avalon_wakeups WHERE org_id = ${orgId} ORDER BY wakeup_id`,
          [{ model: "claude-opus-4-6", status: "completed" }],
        );
        assert.deepStrictEqual(
          yield* sql`SELECT event_id, state, attempts FROM avalon_events WHERE org_id = ${orgId} ORDER BY event_id`,
          [
            { event_id: "routine", state: "queued", attempts: 0 },
            { event_id: "urgent", state: "done", attempts: 0 },
          ],
        );
      }).pipe(
        Effect.provide(
          harness({
            writer: Layer.effect(
              Writer.MemoryWriter,
              Effect.gen(function* () {
                const sql = yield* SqlClient.SqlClient;
                return Writer.MemoryWriter.of({
                  readRulesBook: () => Effect.die("Unused"),
                  saveRulesBook: () => Effect.die("Unused"),
                  stagedDeferral: () => Effect.die("unused"),
                  dropStagedDeferral: () => Effect.die("unused"),
                  stage: () => Effect.die("unused"),
                  dreamBase: () => Effect.die("unused"),
                  commitDream: () => Effect.die("unused"),
                  landDream: () => Effect.die("unused"),
                  deleteDreamBranch: () => Effect.die("unused"),
                  reconcileSharing: () => Effect.void,
                  stripQuotes: () => Effect.void,
                  undoChange: () => Effect.die("unused"),
                  relabel: () => Effect.die("unused"),
                  retire: () => Effect.die("unused"),
                  restore: () => Effect.die("unused"),
                  recordDecision: () => Effect.die("unused"),
                  staged: () => Effect.succeed(false),
                  discard: () => Effect.void,
                  appendJournal: () => Effect.die("unused"),
                  commitWakeup: Effect.fn("test.commitWakeup")(function* (org, wakeupId, outcome) {
                    assert.strictEqual(org, orgId);
                    assert.strictEqual(outcome, "completed");
                    const [row] = yield* sql<{
                      status: string;
                      runStatus: string;
                    }>`SELECT w.status, r.status AS "runStatus" FROM avalon_wakeups w JOIN orchestration_v2_projection_runs r ON r.run_id = w.run_id WHERE w.wakeup_id = ${wakeupId}`.pipe(
                      Effect.orDie,
                    );
                    assert.deepStrictEqual(row, { status: "running", runStatus: "completed" });
                    return { commit: "fixture-commit" };
                  }),
                });
              }),
            ),
          }),
        ),
        provideDeterministicTestRuntime,
      ),
  );
  it.effect.each([
    ["a teammate who owns the agent", "teammates", "tara", false, "done"],
    ["a teammate who owns the agent", "the owner", "tara", false, "queued"],
    ["the owner", "the owner", "owner", false, "done"],
    ["a co-owner", "the owner", "cora", false, "done"],
    ["a co-owner demoted while it waits", "the owner", "asha", true, "queued"],
    ["a co-owner demoted while it waits", "teammates", "asha", true, "done"],
  ] as const)(
    "a turn %s asked for, with room left only for %s, spends from the right budget",
    ([, room, personId, demoted, state]) =>
      Effect.gen(function* () {
        yield* seed;
        const budget = yield* Budget.AvalonBudget;
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        const sql = yield* SqlClient.SqlClient;
        const at = "2026-11-08T00:00:00.000Z";
        // The company's owner is the owner; Tara, a teammate, owns this agent.
        yield* sql`UPDATE avalon_people SET access = 'owner' WHERE org_id = ${orgId} AND person_id = 'owner'`;
        yield* sql`INSERT INTO avalon_people (org_id, person_id, handle, display_name, access, created_at)
          VALUES (${orgId}, 'tara', 'tara', 'Tara', 'member', ${at}),
            (${orgId}, 'cora', 'cora', 'Cora', 'co_owner', ${at}),
            (${orgId}, 'asha', 'asha', 'Asha', 'co_owner', ${at})`;
        yield* sql`UPDATE avalon_agents SET owner_person_id = 'tara' WHERE agent_id = ${agentId}`;
        yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, agent_id, role, joined_at)
          VALUES ('owner-chat-agent', ${orgId}, 'owner-chat', 'agent', ${agentId}, 'member', ${at})`;
        yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
          VALUES (${`owner-chat-${personId}`}, ${orgId}, 'owner-chat', 'person', ${personId}, 'member', ${at})`;
        yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind,
            author_person_id, author_member_id, author_role, kind, body, mentions_json, status, created_at)
          VALUES ('asks', ${orgId}, 'owner-chat', 1, 'human', ${personId}, ${`owner-chat-${personId}`},
            'member', 'text', 'Invented question', '[]', 'posted', ${at})`;
        yield* sql`UPDATE avalon_chats SET last_seq = 1 WHERE org_id = ${orgId} AND chat_id = 'owner-chat'`;
        yield* budget.set([{ _tag: "person", orgId, personId: AvalonPersonId.make("owner") }], {
          orgId,
          limits:
            room === "the owner"
              ? { leadUnits: 1000, workerUnits: 1000, teammateUnits: 0 }
              : { leadUnits: 0, workerUnits: 0, teammateUnits: 1000 },
        });
        yield* queue.enqueue(laneMessage("asks", "owner-chat", personId, `owner-chat-${personId}`));
        if (demoted)
          yield* sql`UPDATE avalon_people SET access = 'member' WHERE person_id = ${personId}`;
        yield* Fiber.join(yield* run());
        assert.deepStrictEqual(
          yield* sql`SELECT state, budget_deferred AS held FROM avalon_events
            WHERE org_id = ${orgId} AND event_id = 'asks'`,
          [{ state, held: state === "queued" ? 1 : 0 }],
        );
      }).pipe(Effect.provide(harness()), provideDeterministicTestRuntime),
  );
  // Every branch of the budget's rule, through the real admission and the real charge. Each row
  // leaves room only for the side it should spend, so the wrong side holds it.
  it.effect.each(
    (
      [
        ["their message in the chat", "message"],
        ["their task change, which names no chat", "task"],
        ["their GitHub review ask", "github"],
        ["a follow-up they started again, from a chat they are not in", "restarted"],
        ["a reminder from a turn their task change woke, in the owner's chat", "woken"],
        ["their routine for a shared chat they have left", "left"],
      ] as const
    ).flatMap(([what, kind]) =>
      (
        [
          ["the owner", "owner"],
          ["a co-owner", "cora"],
          ["a teammate who owns the agent", "tara"],
        ] as const
      ).map(([who, personId]) => [what, who, kind, personId] as const),
    ),
  )("%s, by %s, spends that person's side of the budget", ([, , kind, personId]) =>
    Effect.gen(function* () {
      yield* seed;
      const budget = yield* Budget.AvalonBudget;
      const queue = yield* AvalonEventQueue.AvalonEventQueue;
      const sql = yield* SqlClient.SqlClient;
      const at = "2026-11-08T00:00:00.000Z";
      const teammate = personId === "tara";
      yield* sql`UPDATE avalon_people SET access = 'owner' WHERE org_id = ${orgId} AND person_id = 'owner'`;
      yield* sql`INSERT INTO avalon_people (org_id, person_id, handle, display_name, access, created_at)
        VALUES (${orgId}, 'tara', 'tara', 'Tara', 'member', ${at}),
          (${orgId}, 'cora', 'cora', 'Cora', 'co_owner', ${at})`;
      yield* sql`UPDATE avalon_agents SET owner_person_id = 'tara' WHERE agent_id = ${agentId}`;
      for (const chat of ["mate-chat", "shared"])
        yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, last_seq, created_at)
          VALUES (${chat}, ${orgId}, 'team_group', 0, ${at})`;
      yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, agent_id, role, joined_at)
        VALUES ('owner-chat-agent', ${orgId}, 'owner-chat', 'agent', ${agentId}, 'member', ${at})`;
      yield* budget.set([{ _tag: "person", orgId, personId: AvalonPersonId.make("owner") }], {
        orgId,
        limits: teammate
          ? { leadUnits: 0, workerUnits: 0, teammateUnits: 1000 }
          : { leadUnits: 1000, workerUnits: 1000, teammateUnits: 0 },
      });
      const base = {
        orgId,
        agentId,
        eventId: "asks",
        receivedAt: at,
        dedupeKey: "asks",
        provenance: { _tag: "system" },
      } as const;
      const due = (chatId: string) =>
        ({
          ...base,
          _tag: "deferral.due",
          subject: { type: "scheduled_task", itemId: "schedule-item", runId: "fire-1" },
          lateByMs: 0,
          origin: { agentId, chatId, personId },
        }) as const;
      if (kind === "message") {
        yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
          VALUES (${`owner-chat-${personId}`}, ${orgId}, 'owner-chat', 'person', ${personId}, 'member', ${at})`;
        yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind,
            author_person_id, author_member_id, author_role, kind, body, mentions_json, status, created_at)
          VALUES ('asks', ${orgId}, 'owner-chat', 1, 'human', ${personId}, ${`owner-chat-${personId}`},
            'member', 'text', 'Invented question', '[]', 'posted', ${at})`;
        yield* sql`UPDATE avalon_chats SET last_seq = 1 WHERE org_id = ${orgId} AND chat_id = 'owner-chat'`;
      }
      if (kind === "left")
        yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at, left_at)
          VALUES (${`shared-${personId}`}, ${orgId}, 'shared', 'person', ${personId}, 'member', ${at}, ${at})`;
      yield* queue.enqueue(
        kind === "message"
          ? laneMessage("asks", "owner-chat", personId, `owner-chat-${personId}`)
          : decodeEvent(
              kind === "task"
                ? ({
                    ...base,
                    _tag: "record.changed",
                    provenance: { _tag: "human", personId, memberId: `direct-${personId}` },
                    recordId: "record-1",
                    key: "W-1",
                    seq: 1,
                    reason: "assigned",
                  } as const)
                : kind === "github"
                  ? ({
                      ...base,
                      _tag: "github",
                      deliveryId: "asks",
                      eventName: "pull_request",
                      repo: "invented/repo",
                      summary: "Review asked for",
                      askedBy: personId,
                    } as const)
                  : due(
                      kind === "restarted"
                        ? "mate-chat"
                        : kind === "woken"
                          ? "owner-chat"
                          : "shared",
                    ),
            ),
      );
      if (kind === "github") {
        // Past admission, an asked-for review checks GitHub, which this harness doesn't answer, so
        // it ends there unrun; a held one would still be queued.
        const running = yield* run();
        yield* TestClock.adjust("5 seconds");
        assert.deepStrictEqual(
          yield* sql`SELECT state, budget_deferred AS held FROM avalon_events
            WHERE org_id = ${orgId} AND event_id = 'asks'`,
          [{ state: "expired", held: 0 }],
        );
        yield* Fiber.interrupt(running);
      } else {
        yield* Fiber.join(yield* run());
        assert.deepStrictEqual(
          yield* sql`SELECT state, budget_deferred AS held FROM avalon_events
            WHERE org_id = ${orgId} AND event_id = 'asks'`,
          [{ state: "done", held: 0 }],
        );
      }
      // Some of these end without a turn of their own (nothing to run): charge one that held it.
      const charged = AvalonWakeupId.make("charged");
      yield* sql`INSERT INTO avalon_wakeups (org_id, wakeup_id, agent_id, model, started_at, status, event_ids)
        VALUES (${orgId}, ${charged}, ${agentId}, 'cheap', 0, 'completed', '["asks"]')`;
      yield* sql`UPDATE avalon_events SET wakeup_id = ${charged} WHERE org_id = ${orgId} AND event_id = 'asks'`;
      yield* budget.charge({
        orgId,
        wakeupId: charged,
        usage: [
          {
            providerTurnId: "turn",
            usedTokens: 30,
            turnTokenUsage: {
              usageScope: "main_agent",
              usageStatus: "complete",
              hasSubagents: false,
              inputTokens: 20,
              cachedInputTokens: 5,
              outputTokens: 10,
            },
          },
        ],
      });
      assert.deepStrictEqual(
        yield* sql`SELECT teammate FROM avalon_budget_charges WHERE org_id = ${orgId} AND wakeup_id = ${charged}`,
        [{ teammate: teammate ? 1 : 0 }],
      );
    }).pipe(Effect.provide(harness()), provideDeterministicTestRuntime),
  );
  it.effect(
    "defers P3 until the owner-local reset without attempts and re-admits it after limits rise or go",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        const budget = yield* Budget.AvalonBudget;
        const sql = yield* SqlClient.SqlClient;
        const people = [{ _tag: "person" as const, orgId, personId: AvalonPersonId.make("owner") }];
        yield* sql`INSERT INTO avalon_trigger_settings VALUES (${orgId}, 'America/New_York', '09:00', '18:00', '02:00', 0, 1, '10:00', '{}')`;
        yield* budget.set(people, { orgId, limits: { leadUnits: 100, workerUnits: 100 } });
        yield* sql`UPDATE avalon_budget SET lead_units = 85 WHERE org_id = ${orgId}`;
        const watchdog = (id: string) =>
          decodeEvent({
            ...event(id),
            receivedAt: "1970-01-01T00:00:00.000Z",
            _tag: "watchdog",
            finding: "Check",
            itemIds: [],
          });
        const pending = watchdog("deferred");
        yield* queue.enqueue(pending);
        yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, agent_id, role, joined_at)
          VALUES ('owner-chat-agent', ${orgId}, 'owner-chat', 'agent', ${agentId}, 'member', '2026-11-08T00:00:00.000Z')`;
        const asked = yield* ownerSays("urgent");
        yield* sql`UPDATE avalon_chats SET last_seq = (SELECT MAX(seq) FROM avalon_messages
          WHERE org_id = ${orgId} AND chat_id = 'owner-chat')
          WHERE org_id = ${orgId} AND chat_id = 'owner-chat'`;
        yield* queue.enqueue({ ...asked, receivedAt: DateTime.makeUnsafe(0) });
        yield* Fiber.join(yield* run());
        assert.deepStrictEqual(
          yield* sql`SELECT state, not_before, attempts FROM avalon_events WHERE org_id = ${orgId} AND event_id = 'deferred' ORDER BY event_id`,
          [{ state: "queued", not_before: 18_000_000, attempts: 0 }],
        );
        const blocks = sql`SELECT rule, attempted, place, chat_id, detail, release_at FROM avalon_gate_hits
          WHERE org_id = ${orgId} ORDER BY rowid`;
        const firstBlock = {
          rule: "cap.daily",
          attempted: "turn",
          place: "owner",
          chat_id: "owner-chat",
          detail: "reset",
          release_at: 18_000_000,
        };
        assert.deepStrictEqual(yield* blocks, [firstBlock]);
        yield* budget.set(people, { orgId, limits: { leadUnits: 1000, workerUnits: 100 } });
        yield* Fiber.join(yield* run());
        assert.deepStrictEqual(
          yield* sql`SELECT state, attempts FROM avalon_events WHERE org_id = ${orgId} ORDER BY event_id`,
          [
            { state: "done", attempts: 0 },
            { state: "done", attempts: 0 },
          ],
        );
        assert.deepStrictEqual(yield* blocks, [firstBlock]);
        // A limit again holds the next one; no limit runs it at once.
        yield* budget.set(people, { orgId, limits: { leadUnits: 100, workerUnits: 100 } });
        yield* queue.enqueue(watchdog("again"));
        yield* Fiber.join(yield* run());
        const again = sql`SELECT state FROM avalon_events WHERE event_id = 'again'`;
        assert.deepStrictEqual(yield* again, [{ state: "queued" }]);
        yield* budget.set(people, { orgId, limits: { leadUnits: null, workerUnits: null } });
        yield* Fiber.join(yield* run());
        assert.deepStrictEqual(yield* again, [{ state: "done" }]);
      }).pipe(
        withWorkLimitsForTest(true),
        Effect.provide(harness()),
        provideDeterministicTestRuntime,
      ),
  );
  it.effect("completes Pi wake-ups with disjoint snapshot counters and no turn ledger", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(event("pi"));
      yield* Fiber.join(yield* run());
      const rows = yield* sql<{
        status: string;
        tokens_json: string;
      }>`SELECT status, tokens_json FROM avalon_wakeups WHERE org_id = ${orgId}`;
      assert.strictEqual(rows[0]!.status, "completed");
      assert.include(JSON.parse(rows[0]!.tokens_json)[0].tokenUsage, {
        inputTokens: 2,
        cachedInputTokens: 100,
      });
      assert.strictEqual((yield* (yield* Budget.AvalonBudget).get(orgId)).leadUnits, 30);
      assert.deepStrictEqual(
        yield* sql`SELECT state, attempts FROM avalon_events WHERE org_id = ${orgId}`,
        [{ state: "done", attempts: 0 }],
      );
    }).pipe(Effect.provide(harness({ piUsage: true })), provideDeterministicTestRuntime),
  );
  it.effect("never launches a lead whose stored model is on a provider it may not run on", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      const models = JSON.stringify({ instanceId: "cursor", model: "unavailable" });
      yield* sql`UPDATE avalon_leads SET models_json = ${models} WHERE agent_id = ${agentId}`;
      yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(event("unavailable-lead"));
      const exit = yield* Fiber.await(yield* run());
      assert.strictEqual(exit._tag, "Failure");
      assert.include(String(exit), "Avalon Flow agents can't run on cursor");
      assert.deepStrictEqual(
        yield* sql`SELECT status, thread_id FROM avalon_wakeups WHERE org_id = ${orgId}`,
        [{ status: "failed", thread_id: null }],
      );
      assert.deepStrictEqual(
        yield* sql`SELECT thread_id FROM avalon_leads WHERE agent_id = ${agentId}`,
        [{ thread_id: null }],
      );
    }).pipe(Effect.provide(harness()), provideDeterministicTestRuntime),
  );
  it.effect(
    "charges failed provider turns from the exact usage recorded on the failed wake-up",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(event("failed-provider"));
        yield* sql`UPDATE avalon_events SET budget_deferred = 1, not_before = 0 WHERE org_id = ${orgId}`;
        yield* Fiber.join(yield* run());
        const [row] = yield* sql<{
          status: string;
          tokens_json: string;
        }>`SELECT status, tokens_json FROM avalon_wakeups WHERE org_id = ${orgId} ORDER BY wakeup_id`;
        assert.strictEqual(row!.status, "failed");
        assert.deepStrictEqual(
          yield* sql`SELECT budget_deferred, attempts FROM avalon_events WHERE org_id = ${orgId} ORDER BY event_id`,
          [{ budget_deferred: 0, attempts: 1 }],
        );
        assert.strictEqual((yield* decodeUsage(row!.tokens_json)).length, 1);
        assert.deepStrictEqual(
          yield* sql`SELECT units, tokens_json FROM avalon_budget_charges WHERE org_id = ${orgId} ORDER BY wakeup_id`,
          [{ units: 55.5, tokens_json: row!.tokens_json }],
        );
        assert.strictEqual((yield* (yield* Budget.AvalonBudget).get(orgId)).leadUnits, 55.5);
      }).pipe(Effect.provide(harness({ failed: true })), provideDeterministicTestRuntime),
  );
  it.effect.each([
    {
      failureCode: undefined,
      mode: "reply",
      owed: true,
      said: ["retrying", "retrying", "retrying_later", "gave_up"],
    },
    // No retry signs the account in: each try names the fix, and the bridge says it once.
    {
      failureCode: "authentication_failed",
      mode: "reply",
      owed: true,
      said: ["signin", "signin", "signin", "signin"],
    },
    // Review 48: an assigned entry or a worker's report owes words too, though nobody wrote.
    {
      failureCode: undefined,
      mode: "notice",
      owed: true,
      said: ["retrying", "retrying", "retrying_later", "gave_up"],
    },
    // A check-in nobody waits on retries quietly, but never ends silent.
    { failureCode: undefined, mode: "notice", owed: false, said: ["gave_up"] },
    {
      failureCode: "authentication_failed",
      mode: "notice",
      owed: false,
      said: ["signin", "signin", "signin", "signin"],
    },
  ] as const)(
    "tells the owner at once why a failed start stopped or retries ($failureCode, $mode, owed $owed)",
    ({ failureCode, mode, owed, said }) =>
      Effect.gen(function* () {
        const outcomes: Array<string> = [];
        const bridge = Layer.mock(AvalonReplyBridge)({
          lane: () =>
            Effect.succeedSome({
              chatId: AvalonChatId.make("owner-chat"),
              mode,
              owed,
              voice: "text",
              leadName: "Lead",
            }),
          preparing: () => Effect.void,
          begin: () => Effect.void,
          complete: () => Effect.void,
          end: () => Effect.void,
          failed: (input) => Effect.sync(() => void outcomes.push(input.outcome)),
        });
        yield* Effect.gen(function* () {
          yield* seed;
          const sql = yield* SqlClient.SqlClient;
          yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(laneMessage("asked"));
          for (const wait of ["15 seconds", "60 seconds", "15 minutes", undefined] as const) {
            yield* Fiber.join(yield* run());
            if (wait !== undefined) yield* TestClock.adjust(wait);
          }
          assert.deepStrictEqual(outcomes, [...said]);
          assert.deepStrictEqual(yield* sql`SELECT state, attempts FROM avalon_events`, [
            { state: "failed", attempts: 4 },
          ]);
        }).pipe(
          Effect.provide(
            harness({ failed: true, ...(failureCode === undefined ? {} : { failureCode }) }).pipe(
              Layer.provide(bridge),
            ),
          ),
        );
      }).pipe(provideDeterministicTestRuntime),
  );
  it.effect("a failure whose line a shutdown cut off is still told after the restart", () =>
    Effect.gen(function* () {
      const outcomes: Array<string> = [];
      const telling = yield* Deferred.make<void>();
      const bridge = Layer.mock(AvalonReplyBridge)({
        lane: () =>
          Effect.succeedSome({
            chatId: AvalonChatId.make("owner-chat"),
            mode: "reply",
            owed: true,
            voice: "text",
            leadName: "Lead",
          }),
        preparing: () => Effect.void,
        begin: () => Effect.void,
        complete: () => Effect.void,
        end: () => Effect.void,
        failed: (input) =>
          Effect.gen(function* () {
            if (yield* Deferred.succeed(telling, undefined)) return yield* Effect.never;
            outcomes.push(input.outcome);
          }),
      });
      yield* Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(laneMessage("asked"));
        yield* sql`UPDATE avalon_events SET attempts = 3 WHERE org_id = ${orgId}`;
        const cutOff = yield* run();
        yield* Deferred.await(telling);
        yield* Fiber.interrupt(cutOff);
        assert.deepStrictEqual(yield* sql`SELECT state, attempts FROM avalon_events`, [
          { state: "queued", attempts: 3 },
        ]);
        yield* Fiber.join(yield* run());
        assert.deepStrictEqual(outcomes, ["gave_up"]);
      }).pipe(Effect.provide(harness({ failed: true }).pipe(Layer.provide(bridge))));
    }).pipe(provideDeterministicTestRuntime),
  );
  it.effect.each([["removed from the catalog"], ["still listed after a refusal"]] as const)(
    "starts on the company default when a model is %s",
    ([reason]) =>
      Effect.gen(function* () {
        const removed = { ...selection, model: "invented-model-no-longer-offered" };
        const listed = (model: string) => ({
          slug: model,
          name: model,
          isCustom: false,
          capabilities: null,
        });
        const provider = {
          ...backgroundProvider,
          models: [
            listed(selection.model),
            ...(reason === "still listed after a refusal" ? [listed(removed.model)] : []),
          ],
        };
        const registry = ProviderRegistryMock.layer([provider]);
        const refusals = RefusedModels.layer.pipe(Layer.provideMerge(chatLayers));
        yield* Effect.gen(function* () {
          yield* TestClock.setTime(12 * 60 * 60_000);
          yield* seed;
          const sql = yield* SqlClient.SqlClient;
          const queue = yield* AvalonEventQueue.AvalonEventQueue;
          const threads = yield* ThreadManagement.ThreadManagementService;
          yield* sql`UPDATE avalon_leads SET models_json = ${JSON.stringify(removed)} WHERE org_id = ${orgId}`;
          yield* sql`INSERT INTO avalon_agent_defaults (org_id, models_json)
          VALUES (${orgId}, ${JSON.stringify(selection)})`;
          if (reason === "still listed after a refusal")
            yield* (yield* RefusedModels.AvalonRefusedModels).refused({
              orgId,
              selection: removed,
              kind: "provider",
            });
          for (const id of ["first-model", "second-model"]) {
            const ask = yield* ownerSays(id);
            yield* sql`UPDATE avalon_chats SET last_seq = (SELECT seq FROM avalon_messages
              WHERE org_id = ${orgId} AND message_id = ${id})
              WHERE org_id = ${orgId} AND chat_id = 'owner-chat'`;
            yield* queue.enqueue(ask);
            yield* Fiber.join(yield* run());
          }
          const wakes = yield* sql<{ threadId: ThreadId; status: string }>`
          SELECT DISTINCT thread_id AS "threadId", status FROM avalon_wakeups WHERE org_id = ${orgId}`;
          assert.strictEqual(wakes[0]?.status, "completed");
          const { runs } = yield* threads.getThreadRecords(wakes[0]!.threadId, ["runs"]);
          assert.deepStrictEqual(
            runs.map((one) => [one.modelSelection.model, one.status]),
            [
              [selection.model, "completed"],
              [selection.model, "completed"],
            ],
          );
          const told = yield* allTold;
          assert.lengthOf(told, 1);
          assert.include(told[0]!, removed.model);
        }).pipe(Effect.provide(harnessWith({}, Layer.mergeAll(registry, refusals))));
      }).pipe(provideDeterministicTestRuntime),
  );

  it.effect(
    "asks Avalon to stop offering the model a provider turned an agent's own turn away on",
    () =>
      Effect.gen(function* () {
        const refused: Array<
          Parameters<RefusedModels.AvalonRefusedModels["Service"]["refused"]>[0]
        > = [];
        const refusals = Layer.succeed(RefusedModels.AvalonRefusedModels, {
          refused: (input) => Effect.sync(() => refused.push(input)).pipe(Effect.as(true)),
          relisted: () => Effect.succeed(false),
        });
        yield* Effect.gen(function* () {
          yield* seed;
          yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(event("refused-model"));
          yield* Fiber.join(yield* run());
          assert.deepStrictEqual(
            refused.map((input) => [
              input.orgId,
              input.selection.instanceId,
              input.selection.model,
            ]),
            [[orgId, "claudeAgent", "claude-opus-4-6"]],
          );
        }).pipe(
          Effect.provide(
            harness({
              failed: true,
              failureCode: "api_error_400",
              failureMessage: `API Error: 400 unknown provider for model ${selection.model}`,
            }).pipe(Layer.provide(refusals)),
          ),
        );
      }).pipe(provideDeterministicTestRuntime),
  );
  it.effect(
    "retries a failed batch one at a time and gives up only on the event that cannot start",
    () =>
      Effect.gen(function* () {
        const starts: Array<ReadonlyArray<string>> = [];
        const notices: Array<{ outcome: string; wakeupId: AvalonWakeupId }> = [];
        const bridge = Layer.mock(AvalonReplyBridge)({
          lane: () =>
            Effect.succeedSome({
              chatId: AvalonChatId.make("owner-chat"),
              mode: "reply",
              owed: true,
              voice: "text",
              leadName: "Lead",
            }),
          preparing: () => Effect.void,
          begin: () => Effect.void,
          complete: () => Effect.void,
          end: () => Effect.void,
          failed: ({ outcome, wakeupId }) =>
            Effect.sync(() => void notices.push({ outcome, wakeupId })),
        });
        const rejectBad = Layer.effect(
          AvalonLeadPrompt,
          Effect.map(AvalonLeadPrompt, (prompt) => ({
            ...prompt,
            build: Effect.fn("test.build")(function* (input: AvalonLeadPromptInput) {
              const ids = input.events.map((event) => event.eventId);
              starts.push(ids);
              if (ids.some((id) => id === "c-bad"))
                return yield* new AvalonLeadPromptError({
                  orgId,
                  reason: "Cannot prepare this event",
                });
              return yield* prompt.build(input);
            }),
          })),
        );
        yield* Effect.gen(function* () {
          yield* seed;
          const sql = yield* SqlClient.SqlClient;
          const queue = yield* AvalonEventQueue.AvalonEventQueue;
          for (const id of ["a-good", "b-good", "c-bad"])
            yield* queue.enqueue(yield* ownerSays(id));
          const step = Effect.gen(function* () {
            const [next] = yield* queue.readyLeads(orgId);
            assert.isDefined(next);
            const now = yield* Clock.currentTimeMillis;
            if (next!.readyAt > now) yield* TestClock.adjust(next!.readyAt - now);
            const result = yield* Fiber.join(yield* run()).pipe(Effect.result);
            if (result._tag === "Failure")
              assert.instanceOf(result.failure.cause, AvalonLeadPromptError);
          });
          for (let turn = 0; turn < 4; turn++) yield* step;
          const states = sql`SELECT event_id, state, attempts FROM avalon_events
          WHERE org_id = ${orgId} ORDER BY event_id`;
          const good = [
            { event_id: "a-good", state: "done", attempts: 0 },
            { event_id: "b-good", state: "done", attempts: 0 },
          ];
          assert.deepStrictEqual(yield* states, [
            ...good,
            { event_id: "c-bad", state: "queued", attempts: 1 },
          ]);
          for (let turn = 0; turn < 3; turn++) yield* step;
          assert.deepStrictEqual(yield* states, [
            ...good,
            { event_id: "c-bad", state: "failed", attempts: 4 },
          ]);
          assert.deepStrictEqual(starts, [
            ["a-good", "b-good", "c-bad"],
            ["a-good"],
            ["b-good"],
            ...Array.from({ length: 4 }, () => ["c-bad"]),
          ]);
          const gaveUp = notices.filter(({ outcome }) => outcome === "gave_up");
          assert.lengthOf(gaveUp, 1);
          assert.deepStrictEqual(
            yield* sql`SELECT event_ids FROM avalon_wakeups
            WHERE org_id = ${orgId} AND wakeup_id = ${gaveUp[0]!.wakeupId}`,
            [{ event_ids: '["c-bad"]' }],
          );
        }).pipe(
          Effect.provide(
            WakeupRunner.layer.pipe(
              Layer.provide(rejectBad),
              Layer.provideMerge(orchestrationHarness({ settings: { avalonSessionCarry: false } })),
              Layer.provide(bridge),
            ),
          ),
        );
      }).pipe(provideDeterministicTestRuntime),
  );
  it.effect.each([
    { replied: true, said: ["replied"], state: "done", cardTap: false },
    { replied: false, said: ["partway"], state: "failed", cardTap: false },
    // A card tap whose turn acted keeps its answer (`LeadDelivery`), so this line is its only word.
    { replied: false, said: ["partway"], state: "failed", cardTap: true },
  ] as const)(
    "a turn that fails after visible work says it stopped partway only when no reply came (replied $replied, card tap $cardTap)",
    ({ replied, said, state, cardTap }) =>
      Effect.gen(function* () {
        const outcomes: Array<string> = [];
        let db: SqlClient.SqlClient | undefined;
        const bridge = Layer.mock(AvalonReplyBridge)({
          lane: () =>
            Effect.succeedSome({
              chatId: AvalonChatId.make("owner-chat"),
              mode: "reply" as const,
              owed: true,
              voice: "text",
              leadName: "Lead",
            }),
          preparing: () => Effect.void,
          begin: () => Effect.void,
          // The run did something visible, and its reply posted, before the failure.
          complete: (input) =>
            Effect.gen(function* () {
              const sql = db!;
              yield* sql`INSERT INTO avalon_lead_tool_calls (org_id, wakeup_id, call_key, request_hash)
                VALUES (${input.orgId}, ${input.wakeupId}, 'item:note', 'hash')`;
              if (replied)
                yield* sql`UPDATE avalon_events SET replied_at = 1 WHERE wakeup_id = ${input.wakeupId}`;
            }).pipe(Effect.orDie),
          end: () => Effect.void,
          failed: (input) => Effect.sync(() => void outcomes.push(input.outcome)),
        });
        yield* Effect.gen(function* () {
          yield* seed;
          const sql = yield* SqlClient.SqlClient;
          db = sql;
          yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(laneMessage("asked"));
          if (cardTap)
            yield* sql`INSERT INTO avalon_lead_deliveries (org_id, event_id, kind, agent_id, chat_id,
                widget_id, widget_type, state_json, fallback_body, deadline_at, status, created_at, updated_at)
              VALUES (${orgId}, 'asked', 'card_tap', ${agentId}, 'owner-chat', 'notice-card', 'choice',
                '{}', '', 3600000, 'pending', 0, 0)`;
          yield* Fiber.join(yield* run());
          assert.deepStrictEqual(outcomes, [...said]);
          assert.deepStrictEqual(yield* sql`SELECT state FROM avalon_events`, [{ state }]);
        }).pipe(Effect.provide(harness({ failed: true }).pipe(Layer.provide(bridge))));
      }).pipe(provideDeterministicTestRuntime),
  );
  it.effect.each([
    { how: "stopped", status: "interrupted", state: "done", troubles: 0 },
    // The host shuts down, as for a restart, before the stopped run has settled.
    { how: "stopped, then shut down", status: "interrupted", state: "done", troubles: 0 },
    { how: "failed", status: "failed", state: "failed", troubles: 1 },
  ] as const)(
    "Stop all agents after a turn acted is a person's stop, not trouble to try again ($how)",
    ({ how, status, state, troubles }) =>
      Effect.gen(function* () {
        const hold = yield* Deferred.make<void>();
        yield* Effect.gen(function* () {
          yield* privateRequest("asked");
          const sql = yield* SqlClient.SqlClient;
          const threads = yield* ThreadManagement.ThreadManagementService;
          const running = yield* threads.streamDomainEvents.pipe(
            Stream.filter(
              (event) =>
                event.type === "provider-turn.updated" && event.payload.status === "running",
            ),
            Stream.take(1),
            Stream.runDrain,
            Effect.forkScoped,
          );
          const fiber = yield* run();
          yield* Fiber.join(running);
          yield* sql`INSERT INTO avalon_operations (org_id, op_id, at, operation, mark, actor_kind, via, status)
            SELECT org_id, 'op', 0, 'mcp:c/book', 'change', 'agent', 'turn:' || wakeup_id, 'ok'
            FROM avalon_wakeups`;
          yield* sql`INSERT INTO avalon_org_state (org_id, paused, paused_at, paused_by)
            VALUES (${orgId}, 1, 1000, 'owner')`;
          if (how === "failed") yield* Deferred.succeed(hold, undefined);
          else {
            const [wake] = yield* sql<{
              threadId: ThreadId;
            }>`SELECT thread_id AS "threadId" FROM avalon_wakeups`;
            const { thread, runs } = yield* threads.getThreadProjection(wake!.threadId);
            yield* threads.interruptThread({
              projectId: thread.projectId,
              threadId: thread.id,
              runId: runs[0]!.id,
              commandId: CommandId.make("stop-all"),
            });
            if (how === "stopped") yield* (yield* EffectWorker.OrchestrationEffectWorkerV2).drain();
            else yield* Fiber.interrupt(fiber);
          }
          if (how !== "stopped, then shut down") yield* Fiber.join(fiber);
          assert.deepStrictEqual(yield* sql`SELECT status FROM avalon_wakeups`, [{ status }]);
          assert.deepStrictEqual(yield* sql`SELECT state FROM avalon_events`, [{ state }]);
          assert.lengthOf(yield* sql`SELECT 1 FROM avalon_troubles`, troubles);
          assert.deepStrictEqual(
            yield* sql`SELECT body FROM avalon_messages WHERE chat_id = 'direct'
              AND author_kind = 'system' AND body LIKE '%partway%'`,
            [{ body: "Lead stopped partway. Send a message to have it carry on." }],
          );
        }).pipe(
          Effect.provide(
            harnessWith(
              how === "failed"
                ? { holdRunning: hold, failed: true }
                : {
                    untilInterrupted: true,
                    ...(how === "stopped" ? {} : { holdInterrupt: hold }),
                  },
              ReplyBridge.layer.pipe(Layer.provideMerge(hostCare)),
            ),
          ),
        );
      }).pipe(provideDeterministicTestRuntime),
  );
  it.effect.each(["killed", "shut down"] as const)(
    "a host %s after a turn acted never runs it again, and its chat hears once",
    (how) =>
      Effect.gen(function* () {
        const outcomes: Array<string> = [];
        const hold = yield* Deferred.make<void>();
        const bridge = Layer.mock(AvalonReplyBridge)({
          lane: () =>
            Effect.succeedSome({
              chatId: AvalonChatId.make("owner-chat"),
              mode: "reply" as const,
              owed: true,
              voice: "text",
              leadName: "Lead",
            }),
          preparing: () => Effect.void,
          begin: () => Effect.void,
          complete: () => Effect.void,
          end: () => Effect.void,
          failed: (input) => Effect.sync(() => void outcomes.push(input.outcome)),
        });
        yield* Effect.gen(function* () {
          yield* seed;
          const sql = yield* SqlClient.SqlClient;
          const runtime = yield* ProviderRuntimeRecovery.ProviderRuntimeRecoveryService;
          const runner = yield* WakeupRunner.WakeupRunner;
          yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(laneMessage("asked"));
          const fiber = yield* run();
          yield* sql`INSERT INTO avalon_operations (org_id, op_id, at, operation, mark, actor_kind, via, status)
            SELECT org_id, 'op', 0, 'mcp:c/book', 'change', 'agent', 'turn:' || wakeup_id, 'ok'
            FROM avalon_wakeups`;
          yield* runtime.prepareForShutdown;
          yield* runtime.reconcile("shutdown");
          yield* Fiber.interrupt(fiber);
          // A hard kill: nothing of the turn was cleaned up.
          if (how === "killed") {
            yield* sql`UPDATE avalon_events SET state = 'claimed',
              wakeup_id = (SELECT wakeup_id FROM avalon_wakeups)`;
            yield* sql`UPDATE avalon_wakeups SET status = 'running', ended_at = NULL, why_code = NULL`;
            outcomes.length = 0;
          }
          yield* runtime.reconcile("startup");
          yield* runner.recover;
          yield* runner.recover;
          assert.deepStrictEqual(outcomes, ["partway"]);
          assert.deepStrictEqual(yield* sql`SELECT state FROM avalon_events`, [
            { state: "failed" },
          ]);
        }).pipe(Effect.provide(harness({ holdRunning: hold }).pipe(Layer.provide(bridge))));
      }).pipe(provideDeterministicTestRuntime),
  );
  it.effect("claims a runnable turn while the low-space cleanup is still running", () =>
    Effect.gen(function* () {
      using _space = vi
        .spyOn(HostBackup, "readSpace")
        .mockImplementation((folder) =>
          Effect.succeedSome({ folder, freeBytes: 128 * 1024 ** 2, totalBytes: 1024 ** 3 }),
        );
      const cleaning = yield* Deferred.make<void>();
      const finishClean = yield* Deferred.make<void>();
      const startProvider = yield* Deferred.make<void>();
      const care = Layer.mock(AvalonHostCare)({
        host: true,
        troubleOpen: () => Effect.succeed(false),
        clean: () =>
          Deferred.succeed(cleaning, undefined).pipe(
            Effect.andThen(Deferred.await(finishClean)),
            Effect.as({ ran: true, removed: 0, freedBytes: 0, failed: 0 }),
          ),
        storageRecovered: () => Effect.void,
        devFullDisk: Deferred.await(startProvider),
        succeeded: () => Effect.void,
      });
      yield* Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(event("runnable"));
        const turn = yield* run();
        yield* Deferred.await(cleaning);
        yield* TestClock.adjust(0);
        const [beforeCleanup] = yield* sql<{ state: string }>`SELECT state FROM avalon_events
          WHERE org_id = ${orgId} AND event_id = 'runnable'`;
        yield* Deferred.succeed(finishClean, undefined);
        yield* Deferred.succeed(startProvider, undefined);
        yield* Fiber.join(turn);
        assert.strictEqual(beforeCleanup?.state, "claimed");
      }).pipe(
        Effect.provide(
          harness().pipe(
            Layer.provide(
              Layer.mergeAll(
                care,
                Layer.mock(ChatService.AvalonChatService)({}),
                ServerConfig.layerTest(process.cwd(), { prefix: "avalon-low-space-" }).pipe(
                  Layer.provide(NodeServices.layer),
                ),
              ),
            ),
          ),
        ),
      );
    }).pipe(provideDeterministicTestRuntime),
  );
  it.effect(
    "dispatches storage failure and recovery hooks without consuming the unclaimed event",
    () =>
      Effect.gen(function* () {
        const told: Array<string> = [];
        let seen = false;
        const care = Layer.succeed(
          AvalonHostCare,
          AvalonHostCare.of({
            host: true,
            clean: () => Effect.die("not cleaned here"),
            spaceFailed: () => Effect.die("no turn ran"),
            storageFailed: () => Effect.sync(() => ((seen = true), told.push("storage full"))),
            storageRecovered: () =>
              Effect.sync(() => {
                if (seen) told.push("told");
                seen = false;
              }),
            devFullDisk: Effect.void,
            failed: () => Effect.die("no turn ran"),
            succeeded: () => Effect.void,
            troubleOpen: () => Effect.succeed(false),
            causeFor: () => Effect.undefined,
            refresh: () => Effect.void,
            checkBackup: () => Effect.void,
            postOfflineNotice: () => Effect.die("no startup pass here"),
            status: () => Effect.die("not read here"),
            statusList: () => Effect.die("not read here"),
            restartHandled: () => Effect.die("not used here"),
            freeSpace: () => Effect.die("not tapped here"),
            backUpNow: () => Effect.die("not tapped here"),
            retry: () => Effect.die("not tapped here"),
          }),
        );
        yield* Effect.gen(function* () {
          yield* seed;
          const sql = yield* SqlClient.SqlClient;
          yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(event("full"));
          yield* sql`CREATE TRIGGER full_disk BEFORE INSERT ON avalon_wakeups
            BEGIN SELECT RAISE(ABORT, 'database or disk is full'); END`;
          assert.strictEqual((yield* Fiber.await(yield* run()))._tag, "Failure");
          assert.deepStrictEqual(told, ["storage full"]);
          assert.deepStrictEqual(yield* sql`SELECT state, attempts, wakeup_id FROM avalon_events`, [
            { state: "queued", attempts: 0, wakeup_id: null },
          ]);
          yield* sql`DROP TRIGGER full_disk`;
          yield* Fiber.join(yield* run());
          assert.deepStrictEqual(told, ["storage full", "told"]);
        }).pipe(Effect.provide(harness().pipe(Layer.provide(care))));
      }).pipe(provideDeterministicTestRuntime),
  );
  it.effect(
    "a full disk after visible work keeps the partway line and opens the space trouble, though Avalon cleaned",
    () =>
      Effect.gen(function* () {
        const told: Array<string> = [];
        let db: SqlClient.SqlClient | undefined;
        const bridge = Layer.mock(AvalonReplyBridge)({
          lane: () =>
            Effect.succeedSome({
              chatId: AvalonChatId.make("owner-chat"),
              mode: "reply" as const,
              owed: true,
              voice: "text",
              leadName: "Lead",
            }),
          preparing: () => Effect.void,
          begin: () => Effect.void,
          // A tool call ran before the disk filled, so a quiet retry could repeat it.
          complete: (input) =>
            db!`INSERT INTO avalon_lead_tool_calls (org_id, wakeup_id, call_key, request_hash)
              VALUES (${input.orgId}, ${input.wakeupId}, 'item:note', 'hash')`.pipe(
              Effect.asVoid,
              Effect.orDie,
            ),
          end: () => Effect.void,
          failed: (input) => Effect.sync(() => void told.push(`line ${input.outcome}`)),
        });
        const care = Layer.succeed(
          AvalonHostCare,
          AvalonHostCare.of({
            host: true,
            clean: () => Effect.die("cleaned through spaceFailed"),
            spaceFailed: () => Effect.sync(() => (told.push("clean"), true)),
            storageFailed: () => Effect.void,
            storageRecovered: () => Effect.void,
            devFullDisk: Effect.void,
            failed: (input) =>
              Effect.sync(
                () => (told.push(`notice ${input.cause} ${input.eventIds.length}`), true),
              ),
            succeeded: () => Effect.void,
            troubleOpen: () => Effect.succeed(false),
            causeFor: () => Effect.undefined,
            refresh: () => Effect.void,
            checkBackup: () => Effect.void,
            postOfflineNotice: () => Effect.die("no startup pass here"),
            status: () => Effect.die("not read here"),
            statusList: () => Effect.die("not read here"),
            restartHandled: () => Effect.die("not used here"),
            freeSpace: () => Effect.die("not tapped here"),
            backUpNow: () => Effect.die("not tapped here"),
            retry: () => Effect.die("not tapped here"),
          }),
        );
        yield* Effect.gen(function* () {
          yield* seed;
          const sql = yield* SqlClient.SqlClient;
          db = sql;
          yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(laneMessage("asked"));
          yield* Fiber.join(yield* run());
          assert.deepStrictEqual(told, ["clean", "line partway", "notice space 1"]);
          assert.deepStrictEqual(yield* sql`SELECT state FROM avalon_events`, [
            { state: "failed" },
          ]);
        }).pipe(
          Effect.provide(
            harness({ failed: true, failureMessage: "ENOSPC: no space left on device" }).pipe(
              Layer.provide(bridge),
              Layer.provide(care),
            ),
          ),
        );
      }).pipe(provideDeterministicTestRuntime),
  );
  it.effect(
    "runs two wake-ups on one T3 thread with distinct provider threads and captures only each run's usage",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        const sql = yield* SqlClient.SqlClient;
        for (const id of ["first", "second"]) {
          yield* queue.enqueue(event(id));
          yield* Fiber.join(yield* run());
        }
        const rows = yield* sql<{
          thread_id: string;
          tokens_json: string;
          wakeup_id: string;
          model: string;
        }>`SELECT thread_id, tokens_json, wakeup_id, model FROM avalon_wakeups ORDER BY started_at`;
        assert.strictEqual(rows.length, 2);
        assert.isTrue(rows.every((row) => row.model === "claude-opus-4-6"));
        assert.strictEqual(rows[0]?.thread_id, rows[1]?.thread_id);
        assert.match(rows[0]!.wakeup_id, /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/);
        const threads = yield* ThreadManagement.ThreadManagementService;
        const projection = yield* threads.getThreadProjection(ThreadId.make(rows[0]!.thread_id));
        assert.strictEqual(projection.runs.length, 2);
        assert.notEqual(projection.runs[0]?.providerThreadId, projection.runs[1]?.providerThreadId);
        assert.strictEqual(projection.providerThreads.length, 2);
        for (const row of rows) {
          const usage = yield* decodeUsage(row.tokens_json);
          assert.deepStrictEqual(usage, [
            { turnTokenUsage: { inputTokens: 20, cachedInputTokens: 5, outputTokens: 10 } },
          ]);
        }
        const charged = yield* sql<{
          units: number;
          tokens_json: string;
        }>`SELECT units, tokens_json FROM avalon_budget_charges WHERE org_id = ${orgId} ORDER BY wakeup_id`;
        assert.strictEqual(charged.length, 2);
        assert.isTrue(charged.every((charge) => charge.units === 55.5));
        assert.deepStrictEqual(
          charged.map((charge) => charge.tokens_json).toSorted(),
          rows.map((row) => row.tokens_json).toSorted(),
        );
        assert.strictEqual((yield* (yield* Budget.AvalonBudget).get(orgId)).leadUnits, 111);
        assert.include(yield* resolveAgent(projection.thread.id).pipe(Effect.flip), {
          reason: "not_allowed",
        });
        assert.isTrue((yield* AvalonIdentity.AvalonIdentity).isAgentThread(projection.thread.id));
        assert.deepStrictEqual(yield* sql`SELECT state FROM avalon_events ORDER BY event_id`, [
          { state: "done" },
          { state: "done" },
        ]);
      }).pipe(Effect.provide(harness()), provideDeterministicTestRuntime),
  );
  it.effect.each([
    { kind: "direct", closed: false },
    { kind: "team_group", closed: false },
    { kind: "team_group", closed: true },
  ] as const)(
    "re-arms a lapsed $kind grant only for an open run (closed=$closed)",
    ({ kind, closed }) =>
      Effect.gen(function* () {
        const entered = yield* Deferred.make<void>();
        const hold = yield* Deferred.make<void>();
        yield* Effect.gen(function* () {
          yield* seed;
          const sql = yield* SqlClient.SqlClient;
          const repo = yield* AvalonChatRepository.AvalonChatRepository;
          const floor = yield* Floor.AvalonFloor;
          const at = "2026-11-08T00:00:00.000Z";
          yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, direct_key, last_seq, created_at)
            VALUES ('direct', 'org', ${kind}, ${kind === "direct" ? "owner:lead" : null}, 1, ${at})`;
          yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
            VALUES ('owner-member', 'org', 'direct', 'person', 'owner', 'owner', ${at})`;
          yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, agent_id, role, joined_at)
            VALUES ('lead-member', 'org', 'direct', 'agent', 'lead', 'member', ${at})`;
          yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind, author_person_id,
              author_member_id, author_role, kind, body, mentions_json, status, created_at)
            VALUES ('hi', 'org', 'direct', 1, 'human', 'owner', 'owner-member', 'owner', 'text', 'hi', '[]',
              'posted', ${at})`;
          const scope = { orgId, chatId: AvalonChatId.make("direct") };
          const chat = Option.getOrThrow(yield* repo.getChat(scope));
          const message = Option.getOrThrow(
            yield* repo.getMessage({ orgId, messageId: AvalonMessageId.make("hi") }),
          );
          yield* floor.open(message, chat);
          // The post-time grant lapses while the server is down, before catch-up enqueues it.
          yield* TestClock.adjust(FLOOR_GRANT_TTL_MS + 60_000);
          if (closed)
            yield* sql`UPDATE avalon_floor_runs SET state = 'closed'
              WHERE org_id = ${orgId} AND chat_id = ${scope.chatId}`;
          const grantExpiry = sql<{ expires_at: number }>`SELECT expires_at FROM avalon_floor_grants
          WHERE org_id = ${orgId} AND agent_id = ${agentId} ORDER BY expires_at`;
          const expired = yield* grantExpiry;
          assert.lengthOf(expired, 1);
          yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(
            decodeEvent({
              _tag: "chat.message",
              orgId,
              agentId,
              eventId: "catch-up-hi",
              receivedAt: at,
              dedupeKey: "chat-message:hi:lead",
              provenance: { _tag: "human", personId: "owner", memberId: "owner-member" },
              chatId: "direct",
              messageId: "hi",
            }),
          );
          const fiber = yield* run();
          yield* Deferred.await(entered);
          if (closed) {
            assert.deepStrictEqual(yield* grantExpiry, expired);
            yield* Deferred.succeed(hold, undefined);
            yield* Fiber.join(fiber);
            return;
          }
          const [lead] = yield* sql<{ thread_id: string }>`SELECT thread_id FROM avalon_leads`;
          const identity = yield* resolveAgent(ThreadId.make(lead!.thread_id));
          // The renewed grant lasts as long as the wake-up, so a reply 10 minutes in still lands.
          yield* TestClock.adjust("10 minutes");
          if (kind === "team_group") {
            yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, last_seq, created_at)
              VALUES ('other-group', ${orgId}, 'team_group', 0, ${at})`;
            const other = Option.getOrThrow(
              yield* repo.getChat({ orgId, chatId: AvalonChatId.make("other-group") }),
            );
            assert.include(yield* floor.authorize(identity, other, "answer").pipe(Effect.flip), {
              reason: "floor_not_granted",
            });
          }
          const { runId } = yield* floor.authorize(identity, chat, "answer");
          assert.isNotNull(runId);
          // The wake-up keeps the grant for its run: its next post is the same agent turn.
          assert.strictEqual((yield* floor.authorize(identity, chat, "evidence")).runId, runId);
          // A used grant is never re-armed, whatever deadline is asked for.
          const before = yield* grantExpiry;
          yield* floor.renew({
            orgId,
            agentId,
            messageIds: [AvalonMessageId.make("hi")],
            until: Number.MAX_SAFE_INTEGER,
          });
          assert.deepStrictEqual(yield* grantExpiry, before);
          yield* Deferred.succeed(hold, undefined);
          yield* Fiber.join(fiber);
        }).pipe(
          Effect.provide(
            Layer.mergeAll(Floor.layer, AvalonChatRepository.layer).pipe(
              Layer.provideMerge(harness({ entered, hold })),
            ),
          ),
        );
      }).pipe(provideDeterministicTestRuntime),
  );

  it.effect("keeps an unused grant while a rescue turn works, and lets it lapse once silent", () =>
    Effect.gen(function* () {
      const rescuing = yield* Deferred.make<void>();
      const rescued = yield* Deferred.make<void>();
      const domainEvents = yield* Queue.unbounded<OrchestrationV2DomainEvent>();
      // The run ended owing a reply; the rescue turn writes while this holds.
      const bridge = Layer.mock(AvalonReplyBridge)({
        lane: () =>
          Effect.succeedSome({
            chatId: AvalonChatId.make("direct"),
            mode: "reply" as const,
            owed: true,
            voice: "text",
            leadName: "Lead",
          }),
        preparing: () => Effect.void,
        begin: () => Effect.void,
        complete: () =>
          Deferred.succeed(rescuing, undefined).pipe(Effect.andThen(Deferred.await(rescued))),
        end: () => Effect.void,
        failed: () => Effect.void,
      });
      yield* Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        const repo = yield* AvalonChatRepository.AvalonChatRepository;
        const floor = yield* Floor.AvalonFloor;
        const at = "2026-11-08T00:00:00.000Z";
        yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, direct_key, last_seq, created_at)
          VALUES ('direct', 'org', 'direct', 'owner:lead', 1, ${at})`;
        yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
          VALUES ('owner-member', 'org', 'direct', 'person', 'owner', 'owner', ${at})`;
        yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, agent_id, role, joined_at)
          VALUES ('lead-member', 'org', 'direct', 'agent', 'lead', 'member', ${at})`;
        yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind, author_person_id,
            author_member_id, author_role, kind, body, mentions_json, status, created_at)
          VALUES ('hi', 'org', 'direct', 1, 'human', 'owner', 'owner-member', 'owner', 'text', 'hi', '[]',
            'posted', ${at})`;
        const chat = Option.getOrThrow(
          yield* repo.getChat({ orgId, chatId: AvalonChatId.make("direct") }),
        );
        const message = Option.getOrThrow(
          yield* repo.getMessage({ orgId, messageId: AvalonMessageId.make("hi") }),
        );
        yield* floor.open(message, chat);
        yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(laneMessage("hi", "direct"));
        const fiber = yield* run();
        yield* Deferred.await(rescuing);
        const [lead] = yield* sql<{
          threadId: string;
        }>`SELECT thread_id AS "threadId" FROM avalon_leads`;
        const threadId = ThreadId.make(lead!.threadId);
        const grantLeft = Effect.gen(function* () {
          const [grant] = yield* sql<{ expiresAt: number }>`SELECT expires_at AS "expiresAt"
            FROM avalon_floor_grants WHERE org_id = ${orgId} AND agent_id = ${agentId}
              AND consumed_at IS NULL ORDER BY expires_at`;
          return grant!.expiresAt - (yield* Clock.currentTimeMillis);
        });
        // The rescue turn makes a tool call every 10 minutes for half an hour.
        for (let call = 1; call <= 3; call++) {
          yield* TestClock.adjust("10 minutes");
          const now = yield* DateTime.now;
          yield* Queue.offer(domainEvents, {
            id: EventId.make(`rescue-work-${call}`),
            threadId,
            occurredAt: now,
            type: "turn-item.updated",
            payload: {
              id: TurnItemId.make(`rescue-tool-${call}`),
              threadId,
              runId: null,
              nodeId: null,
              providerThreadId: null,
              providerTurnId: null,
              nativeItemRef: null,
              parentItemId: null,
              ordinal: 100 + call,
              status: "completed",
              title: null,
              startedAt: now,
              completedAt: now,
              updatedAt: now,
              type: "dynamic_tool",
              toolName: "Bash",
              input: {},
            },
          });
        }
        yield* TestClock.adjust("10 minutes");
        assert.isAbove(yield* grantLeft, 0, "a working rescue turn keeps the grant");
        yield* TestClock.adjust("10 minutes");
        assert.isAtMost(yield* grantLeft, 0, "a silent one lets it lapse");
        yield* Deferred.succeed(rescued, undefined);
        yield* Fiber.join(fiber);
      }).pipe(
        Effect.provide(
          Layer.mergeAll(Floor.layer, AvalonChatRepository.layer).pipe(
            Layer.provideMerge(harness({ domainEvents }).pipe(Layer.provide(bridge))),
          ),
        ),
      );
    }).pipe(provideDeterministicTestRuntime),
  );

  it.effect(
    "a carried turn sends only the message, with the change list in the hook, and continues the session",
    () => {
      const reads: Array<string | undefined> = [];
      const beforeTurn = (input: ProviderAdapterTurnInput) =>
        Effect.gen(function* () {
          const context = yield* AvalonSessionContext;
          reads.push(context.take(input.threadId));
        }).pipe(Effect.provide(AvalonSessionContext.layer));
      return Effect.gen(function* () {
        yield* seedCarry;
        yield* wake("tidewater-first");
        yield* harborviewChanged();
        yield* wake("tidewater-second");
        assert.deepStrictEqual(yield* sessions(), [1, 1]);
        const { run, text } = carriedSend(yield* carryProjection);
        assert.notStrictEqual(run.freshContext, true);
        assert.strictEqual(text, "Tidewater message");
        assert.include(reads[1], "Harborview Cold Storage");
        assert.strictEqual(reads[0], undefined);
      }).pipe(Effect.provide(carryHarness({ beforeTurn })), provideDeterministicTestRuntime);
    },
  );

  it.live("editor save: the wake completes and keeps the session (carried via changedItems)", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const root = yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
      const outcomes = yield* Queue.unbounded<void>();
      const recovery = Layer.succeed(Memory.MemoryRecoveryHooks, {
        notify: () => Effect.void,
      });
      const config = Layer.succeed(MemoryConfig.MemoryConfig, {
        baseDirectory: root,
        repositories: [{ orgId, repoUrl: "local", path: "fixture" }],
      });
      const memoryLayer = Memory.layer.pipe(Layer.provide(recovery));
      let memory: Memory.Memory["Service"] | undefined;
      let saver: Writer.MemoryWriter["Service"] | undefined;
      let rules = "";
      const writer = Layer.effect(
        Writer.MemoryWriter,
        Effect.gen(function* () {
          const real = yield* Writer.MemoryWriter;
          saver = real;
          return {
            ...real,
            commitWakeup: (commitOrgId, wakeupId, outcome) =>
              real
                .commitWakeup(commitOrgId, wakeupId, outcome)
                .pipe(Effect.tap(() => Queue.offer(outcomes, undefined))),
          };
        }),
      ).pipe(
        Layer.provide(Writer.layer),
        Layer.provide(
          Layer.succeed(Writer.MemoryWriterHooks, {
            notify: () => Effect.void,
          }),
        ),
        Layer.provide(
          Layer.succeed(Writer.MemoryWriterAuthority, {
            resolve: (authOrgId, wakeupId) =>
              Effect.succeed({
                orgId: authOrgId,
                wakeupId,
                agentId,
                level: "L1",
                timeZone: "UTC",
                startedAt: "2026-11-08T00:00:00.000Z",
                eventIds: [],
                sources: new Map(),
              }),
          }),
        ),
        Layer.provide(
          memoryLayer.pipe(
            Layer.tap((context) =>
              Effect.sync(() => {
                memory = Context.get(context, Memory.Memory);
              }),
            ),
          ),
        ),
        Layer.provide(recovery),
        Layer.provide(SecretScan.layer),
        Layer.provide(config),
        Layer.provide(NodeServices.layer),
      );
      const reads: string[] = [];
      yield* Effect.gen(function* () {
        const sql = yield* seedCarry;
        yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, title, last_seq, created_at)
          VALUES ('private', ${orgId}, 'team_group', 'Dispatch', 0, '2026-11-26')`;
        // Seed initial standing rules
        const initialBook = yield* saver!.readRulesBook(orgId);
        yield* saver!.saveRulesBook(
          { orgId, revision: initialBook.revision, text: "Use the first ledger.\n" },
          Effect.succeed("Rhea"),
        );
        for (const chat of ["direct", "private"]) {
          yield* wake(`fixture-editor-${chat}-first`, chat);
          yield* Queue.take(outcomes);
        }
        const book = yield* saver!.readRulesBook(orgId);
        yield* saver!.saveRulesBook(
          { orgId, revision: book.revision, text: "Use the editor's ledger." },
          Effect.succeed("Rhea"),
        );
        for (const chat of ["direct", "private"]) {
          yield* wake(`fixture-editor-${chat}-second`, chat);
          yield* Queue.take(outcomes);
        }
        const rows = yield* carryRows;
        assert.lengthOf(rows, 4);
        for (const [first, second] of [
          [0, 2],
          [1, 3],
        ] as const)
          assert.deepInclude(rows[second], {
            threadId: rows[first]!.threadId,
            status: "completed",
            sent: "carried",
            reason: null,
          });
        assert.notStrictEqual(rows[0]!.threadId, rows[1]!.threadId);
        for (const row of rows) assert.isTrue(row.threadId.startsWith(OWNER_CHAT_THREAD_PREFIX));
        assert.lengthOf(reads, 2);
        for (const note of reads) {
          assert.match(
            note,
            /^# Standing rules changed since your previous turn\n\nThe owner's standing rules changed at /m,
          );
          assert.include(note, `They are now, in full: "Use the editor's ledger." This replaces`);
          assert.notInclude(note, "Use the first ledger.");
        }
      }).pipe(
        Effect.provide(
          carryHarness({
            writer,
            prepare: (prepOrgId, wakeupId) =>
              Effect.gen(function* () {
                if (memory === undefined) return yield* Effect.die("No real memory service");
                const pin = yield* memory.prepareWakeup(prepOrgId, wakeupId);
                rules = (yield* memory.readPromptSnapshot(prepOrgId, pin.head)).rules;
                return pin;
              }),
            memoryChanges: {
              changedItems: (...args) =>
                memory?.changedItems?.(...args) ?? Effect.die("No real memory service"),
              standingChange: (...args) =>
                memory?.standingChange(...args) ?? Effect.die("No real memory service"),
            },
            standingRules: () => rules,
            beforeTurn: ({ threadId, runOrdinal }) =>
              runOrdinal === 2
                ? readCarryHook(threadId).pipe(
                    Effect.tap((note) => Effect.sync(() => reads.push(note))),
                    Effect.asVoid,
                  )
                : Effect.void,
          }),
        ),
      );
    }).pipe(Effect.provide(NodeServices.layer), Effect.scoped, provideDeterministicTestRuntime),
  );

  const longStanding = "Quote amounts with the currency code. ".repeat(140).trimEnd();
  it.effect.each([
    ["", "Use the ISO currency code.", 'They are, in full: "Use the ISO currency code."'],
    [
      "Use the ISO currency code.",
      "Write currency codes first.",
      'They are now, in full: "Write currency codes first." This replaces every standing rule you read earlier in this session.',
    ],
    ["Use the ISO currency code.", longStanding, JSON.stringify(longStanding)],
    [
      "Use the ISO currency code.",
      "",
      "No standing rule applies now, including those you read earlier in this session.",
    ],
    [
      "Use the ISO currency code.",
      "Write currency codes first.",
      'They are now, in full: "Write currency codes first." This replaces every standing rule you read earlier in this session.',
      "private",
    ],
  ] as const)(
    "a standing change carries the whole new document, with no old wording or actor",
    ([before, after, note, chat]) => {
      let rules: string = before;
      const reads: string[] = [];
      const beforeTurn = ({ threadId, runOrdinal }: ProviderAdapterTurnInput) =>
        runOrdinal === 2
          ? readCarryHook(threadId).pipe(Effect.tap((text) => Effect.sync(() => reads.push(text))))
          : Effect.void;
      return Effect.gen(function* () {
        const sql = yield* seedCarry;
        if (chat !== undefined)
          yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, title, last_seq, created_at)
            VALUES ('private', ${orgId}, 'team_group', 'Dispatch', 0, '2026-11-26')`;
        yield* wake("tidewater-first", chat);
        rules = after;
        yield* wake("tidewater-second", chat);
        assert.include((yield* carryRows).at(-1), { sent: "carried", reason: null });
        assert.deepStrictEqual(yield* sessions(), [1, 1]);
        // The stamp's name is a git author string the pusher chose, so the line names no one.
        assert.match(
          reads[0]!,
          /^# Standing rules changed since your previous turn\n\nThe owner's standing rules (changed|were added|were withdrawn) at /m,
        );
        assert.notInclude(reads[0], "Rhea");
        assert.include(reads[0], note);
        if (before !== "") assert.notInclude(reads[0], before);
        assert.notMatch(reads[0]!, /^> .*The owner's standing rules/m);
      }).pipe(
        Effect.provide(carryHarness({ beforeTurn, standingRules: () => rules })),
        provideDeterministicTestRuntime,
      );
    },
  );

  it.effect(
    "a rule note past the hook's bound goes in the turn's message, still outside every quote",
    () => {
      let rules = "Use the ISO currency code.";
      const reads: string[] = [];
      const beforeTurn = ({ threadId }: ProviderAdapterTurnInput) =>
        readCarryHook(threadId).pipe(Effect.tap((text) => Effect.sync(() => reads.push(text))));
      return Effect.gen(function* () {
        yield* seedCarry;
        yield* wake("tidewater-first");
        const oldRules = rules;
        rules = `${"Fit all stored words. ".repeat(525)}Final part of the rule.`;
        yield* wake("tidewater-second");
        assert.include((yield* carryRows).at(-1), { sent: "carried", reason: null });
        assert.deepStrictEqual(yield* sessions(), [1, 1]);
        assert.strictEqual(reads.at(-1), "");
        const text = carriedSend(yield* carryProjection).text!;
        assert.match(
          text,
          /^# Standing rules changed since your previous turn\n\nThe owner's standing rules changed at /m,
        );
        assert.include(text, `They are now, in full: ${JSON.stringify(rules)}`);
        assert.notInclude(text, oldRules);
        assert.notMatch(text, /^> .*The owner's standing rules/m);
      }).pipe(
        Effect.provide(carryHarness({ beforeTurn, standingRules: () => rules })),
        provideDeterministicTestRuntime,
      );
    },
  );

  it.effect.each(["recipe", "zone"] as const)(
    "a %s definition change continues the session with its line",
    (kind) => {
      let recipes: ReadonlyArray<StoredRecipe> = [];
      const reads: string[] = [];
      const beforeTurn = ({ threadId, runOrdinal }: ProviderAdapterTurnInput) =>
        runOrdinal === 2
          ? readCarryHook(threadId).pipe(Effect.tap((text) => Effect.sync(() => reads.push(text))))
          : Effect.void;
      return Effect.gen(function* () {
        const sql = yield* seedCarry;
        if (kind === "zone")
          yield* sql`INSERT INTO avalon_trigger_settings VALUES
            (${orgId}, 'America/Chicago', '08:30', '18:30', '03:00', 0, 1, '09:00', '[]')`;
        yield* wake("tidewater-first");
        if (kind === "zone")
          yield* sql`UPDATE avalon_trigger_settings SET time_zone = 'Asia/Kolkata'`;
        if (kind === "recipe")
          recipes = [
            {
              name: "dispatch",
              kind: "typst",
              title: "Dispatch",
              description: "",
              sensitive: false,
              inputs: [],
              computed: [],
              sheets: [],
              workbook: null,
              outputs: [],
              instructions: "Text from an example must not reach a note.",
              files: [],
              commit: "a".repeat(40),
              changed: { _tag: "starter" },
              changedAt: yield* Clock.currentTimeMillis,
            },
          ];
        yield* wake("tidewater-second");
        assert.include((yield* carryRows).at(-1), { sent: "carried", reason: null });
        assert.deepStrictEqual(yield* sessions(), [1, 1]);
        const expected = {
          recipe: ['recipe "dispatch": added', "typst", "inputs: none"],
          zone: ["the owner's time zone: changed", "Asia/Kolkata", "America/Chicago"],
        }[kind];
        for (const part of expected) assert.include(reads[0], JSON.stringify(part).slice(1, -1));
        assert.notInclude(reads[0], "Text from an example");
      }).pipe(
        Effect.provide(carryHarness({ beforeTurn }, undefined, () => recipes)),
        provideDeterministicTestRuntime,
      );
    },
  );

  it.effect("continues after more than 40 changed index lines with the overflow sentence", () => {
    let index = "Invented index";
    let note = "";
    const beforeTurn = ({ threadId, runOrdinal }: ProviderAdapterTurnInput) =>
      runOrdinal === 2
        ? readCarryHook(threadId).pipe(Effect.tap((text) => Effect.sync(() => (note = text))))
        : Effect.void;
    return Effect.gen(function* () {
      yield* seedCarry;
      yield* wake("tidewater-first");
      index += Array.from({ length: 41 }, (_, i) => `\nNew memory ${i}`).join("");
      yield* wake("tidewater-second");
      assert.include((yield* carryRows).at(-1), { sent: "carried", reason: null });
      assert.include(
        note,
        "More than 40 memory index lines changed since your previous turn; search memory for what you need.",
      );
    }).pipe(
      Effect.provide(carryHarness({ beforeTurn, memoryIndex: () => index })),
      provideDeterministicTestRuntime,
    );
  });

  // Only the rulebook has a note; every other standing part a session was briefed with still ends it.
  it.effect.each([
    [
      '- Standing permissions from the owner: "Pay Harborview invoices under $500".',
      "- Standing permissions from the owner: none.",
    ],
    ['- "Meera": co-owner', '- "Meera": member'],
  ] as const)("a standing part besides the rules still starts fresh (%s)", ([before, after]) => {
    let part: string = before;
    return Effect.gen(function* () {
      yield* seedCarry;
      yield* wake("tidewater-first");
      part = after;
      yield* wake("tidewater-second");
      assert.include((yield* carryRows).at(-1), { sent: "fresh", reason: "standing" });
      assert.deepStrictEqual(yield* sessions(), [1, 2]);
    }).pipe(
      Effect.provide(carryHarness({ standingParts: () => [part] })),
      provideDeterministicTestRuntime,
    );
  });

  it.effect(
    "a carried turn after a sensitive read continues the session and is marked before it runs",
    () =>
      Effect.gen(function* () {
        const entered = yield* Deferred.make<void>();
        const hold = yield* Deferred.make<void>();
        let calls = 0;
        const beforeTurn = () =>
          Effect.suspend(() =>
            ++calls === 2
              ? Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(hold)))
              : Effect.void,
          );
        yield* Effect.gen(function* () {
          const sql = yield* seedCarry;
          yield* wake("tidewater-first");
          const [first] = yield* carryRows;
          yield* sql`INSERT INTO avalon_wakeup_sensitive_reads (org_id, wakeup_id, read_at)
          VALUES (${orgId}, ${first!.wakeupId}, 1)`;

          yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(
            yield* ownerSays("tidewater-second", "direct"),
          );
          const fiber = yield* run();
          yield* Deferred.await(entered);
          const next = (yield* carryRows).at(-1)!;
          const markedBeforeTurn = yield* turnSensitive(orgId, next.wakeupId);
          yield* Deferred.succeed(hold, undefined);
          yield* Fiber.join(fiber);

          assert.deepStrictEqual(yield* sessions(), [1, 1], `carry refusal: ${next.reason}`);
          assert.strictEqual(next.sent, "carried");
          assert.isNull(next.reason);
          assert.isTrue(markedBeforeTurn);
        }).pipe(Effect.provide(carryHarness({ beforeTurn })), provideDeterministicTestRuntime);
      }),
  );

  it.effect.each([
    ["a wake that starts with outside mail continues a clean session", "mail"],
    ["an approved draft's own wake starts fresh for marked", "draft"],
  ] as const)("%s", ([, source]) => {
    return Effect.gen(function* () {
      let show = false;
      let firstCall: string | undefined;
      let sensitiveAtFirstCall = false;
      const sql = yield* SqlClient.SqlClient;
      const prepare: Memory.Memory["Service"]["prepareWakeup"] = (orgId, wakeupId) =>
        Effect.gen(function* () {
          if (show && wakeupId !== undefined) {
            if (source === "mail") yield* markOutside({ orgId, wakeupId }, "check-in");
            else
              yield* sql`UPDATE avalon_events SET json = json_set(json, '$.subject.approved', json('true'))
                WHERE org_id = ${orgId} AND wakeup_id = ${wakeupId}`;
          }
          return { head: "abc", indexAsOf: DateTime.makeUnsafe(0), read: "/private/tmp" };
        }).pipe(Effect.provideService(SqlClient.SqlClient, sql), Effect.orDie);
      const beforeTurn = ({ threadId }: ProviderAdapterTurnInput) =>
        Effect.gen(function* () {
          if (!show) return;
          firstCall = yield* fullSessionRefusal(threadId);
          const [running] = yield* sql<{ wakeupId: AvalonWakeupId }>`
              SELECT wakeup_id AS "wakeupId" FROM avalon_wakeups WHERE thread_id = ${threadId}
                AND status = 'running'`;
          sensitiveAtFirstCall = yield* turnSensitive(orgId, running!.wakeupId);
        }).pipe(Effect.provideService(SqlClient.SqlClient, sql), Effect.orDie);
      yield* Effect.gen(function* () {
        yield* seedCarry;
        yield* wake("tidewater-first");
        const [first] = yield* carryRows;
        yield* sql`INSERT INTO avalon_wakeup_sensitive_reads (org_id, wakeup_id, read_at)
            VALUES (${orgId}, ${first!.wakeupId}, 1)`;
        show = true;
        yield* wake("tidewater-mail");
        const [, next] = yield* carryRows;
        if (source === "mail") {
          assert.strictEqual(next?.sent, "carried");
          assert.isNull(next?.reason);
          assert.deepStrictEqual(yield* sessions(), [1, 1]);
          assert.strictEqual(firstCall, SESSION_REFUSAL.outside);
          assert.isTrue(sensitiveAtFirstCall);
        } else {
          assert.include(next, { sent: "fresh", reason: "marked", markSource: "approved_draft" });
          show = false;
          yield* sql`UPDATE avalon_events SET wakeup_id = NULL WHERE wakeup_id = ${next!.wakeupId}`;
          yield* wake("tidewater-after-draft");
          assert.include((yield* carryRows).at(-1), {
            sent: "fresh",
            reason: "marked",
            markSource: "approved_draft",
          });
          assert.deepStrictEqual(yield* sessions(), [1, 2, 3]);
        }
      }).pipe(
        Effect.provide(
          carryHarness({ prepare, beforeTurn, database, settings: { avalonSessionFork: false } }),
        ),
      );
    }).pipe(Effect.provide(database), provideDeterministicTestRuntime);
  });

  it.effect.each([
    [
      "the wake after an outside read starts fresh for marked, even when it starts clean",
      "completed",
      "intact",
    ],
    ["a mail wake that is aborted still ends the session", "released", "aborted"],
    ["a mail wake that fails still ends the session", "failed", "unstamped"],
    ["a mail wake that is stopped still ends the session", "interrupted", "unstamped"],
    ["a mail wake that is released and retried still ends the session", "released", "retry"],
    ["a mail wake that is cut off by a restart still ends the session", "interrupted", "restart"],
    ["a released mail wake from a fresh session still ends that session", "released", "fresh"],
    ["an aborted clean wake ends the session", "released", "clean-abort"],
    [
      "an earlier mail wake without a carry stamp still marks its provider session",
      "completed",
      "older",
    ],
  ] as const)("%s, under the host's old rule", ([, status, scenario]) =>
    Effect.gen(function* () {
      const sql = yield* seedCarry;
      yield* wake("tidewater-first");
      if (scenario === "fresh") {
        yield* sql`UPDATE avalon_wakeups SET context_tokens = 10_000,
          cache_measurement = '{"read":500,"written":0}' WHERE org_id = ${orgId}`;
        yield* TestClock.adjust(WARM_SESSION_MS + 1);
      }
      yield* wake("tidewater-mail");
      if (scenario === "older") {
        yield* wake("tidewater-newer");
        assert.deepStrictEqual(yield* sessions(), [1, 1, 1]);
      }
      const [, mail] = yield* carryRows;
      const aborted = scenario === "aborted" || scenario === "clean-abort";
      const dirty = scenario !== "clean-abort";
      if (dirty) yield* markOutside({ orgId, wakeupId: mail!.wakeupId }, "check-in");
      yield* sql`UPDATE avalon_wakeups SET status = ${status},
        aborted_at = ${aborted ? 1 : null},
        carry_json = CASE WHEN ${scenario !== "intact" && scenario !== "fresh" && scenario !== "clean-abort"}
          THEN NULL ELSE json_remove(carry_json, '$.outsideAtBuild') END
        WHERE wakeup_id = ${mail!.wakeupId}`;
      if (scenario === "restart") {
        yield* sql`UPDATE avalon_wakeups SET carry_json = json_set(carry_json, '$.bootId', 'older')
          WHERE org_id = ${orgId}`;
        yield* (yield* AvalonSessionContext).forget(mail!.threadId);
      }
      if (scenario === "retry") {
        yield* sql`UPDATE avalon_events SET state = 'queued', wakeup_id = NULL, attempts = 1,
          not_before = NULL, replied_at = NULL
          WHERE org_id = ${orgId} AND event_id = 'tidewater-mail'`;
        yield* Fiber.join(yield* run());
      } else yield* wake("tidewater-clean");
      const next = (yield* carryRows).at(-1)!;
      assert.include(next, {
        reason: dirty ? "marked" : "ended",
        sent: "fresh",
        markSource: dirty ? "earlier_outside" : null,
      });
      assert.deepStrictEqual(
        yield* sessions(),
        scenario === "fresh" ? [1, 2, 3] : scenario === "older" ? [1, 1, 1, 2] : [1, 1, 2],
      );
      if (scenario !== "retry")
        assert.isFalse(yield* outsideRead({ orgId, wakeupId: next.wakeupId }));
    }).pipe(
      Effect.provide(
        carryHarness({
          beforeTurn: (input) => readCarryHook(input.threadId).pipe(Effect.asVoid),
          settings: OLD_RULE,
        }),
      ),
      provideDeterministicTestRuntime,
    ),
  );

  it.effect.each(["missing company time", "old stamp"] as const)(
    "a small session does not need the old company-clock stamp (%s)",
    (legacy) =>
      Effect.gen(function* () {
        const sql = yield* seedCarry;
        yield* wake("tidewater-old");
        const [old] = yield* carryRows;
        if (legacy === "missing company time")
          yield* sql`UPDATE avalon_wakeups SET last_request_avalon_at = NULL WHERE wakeup_id = ${old!.wakeupId}`;
        else
          yield* sql`UPDATE avalon_wakeups SET carry_json = json_remove(carry_json, '$.ageClock')
            WHERE wakeup_id = ${old!.wakeupId}`;
        yield* wake("tidewater-fresh");
        yield* wake("tidewater-follow-up");
        const [, fresh, next] = yield* carryRows;
        assert.include(fresh, { reason: null, sent: "carried" });
        assert.include(next, { reason: null, sent: "carried" });
        assert.deepStrictEqual(yield* sessions(), [1, 1, 1]);
      }).pipe(
        Effect.provide(
          carryHarness({
            beforeTurn: ({ threadId }) => readCarryHook(threadId).pipe(Effect.asVoid),
          }),
        ),
        provideDeterministicTestRuntime,
      ),
  );

  it.effect(
    "a mail wake released and retried twice still ends its session, under the old rule",
    () => {
      let database: SqlClient.SqlClient | undefined;
      // As the prompt does (`LeadPrompt.build`): a claimed event's outside stamp marks its wake.
      const prepare: Memory.Memory["Service"]["prepareWakeup"] = (org, wakeupId) =>
        Effect.gen(function* () {
          if (database !== undefined && wakeupId !== undefined) {
            const claimed = yield* database<{ eventId: string }>`SELECT event_id AS "eventId"
            FROM avalon_events WHERE org_id = ${org} AND wakeup_id = ${wakeupId}`;
            yield* inheritOutside({
              orgId: org,
              wakeupId,
              eventIds: claimed.map((row) => row.eventId),
            }).pipe(Effect.provideService(SqlClient.SqlClient, database));
          }
          return { head: "abc", indexAsOf: DateTime.makeUnsafe(0), read: "/private/tmp" };
        }).pipe(Effect.orDie);
      return Effect.gen(function* () {
        const sql = yield* seedCarry;
        database = sql;
        yield* wake("tidewater-first");
        yield* wake("tidewater-mail");
        const [, mail] = yield* carryRows;
        assert.strictEqual(mail?.sent, "carried");
        yield* markOutside({ orgId, wakeupId: mail!.wakeupId }, "check-in");
        const retry = Effect.gen(function* () {
          const last = (yield* carryRows).at(-1)!;
          yield* sql`UPDATE avalon_wakeups SET status = 'released' WHERE wakeup_id = ${last.wakeupId}`;
          yield* sql`UPDATE avalon_events SET state = 'queued', wakeup_id = NULL, attempts = 1,
          not_before = NULL, replied_at = NULL
          WHERE org_id = ${orgId} AND event_id = 'tidewater-mail'`;
          yield* Fiber.join(yield* run());
          return (yield* carryRows).at(-1)!;
        });
        const firstRetry = yield* retry;
        assert.include(firstRetry, {
          sent: "fresh",
          reason: "marked",
          markSource: "earlier_outside_mid_turn",
        });
        for (const attempt of [firstRetry, yield* retry]) {
          assert.include(attempt, { sent: "fresh", reason: "marked" });
          assert.isTrue(yield* outsideRead({ orgId, wakeupId: attempt.wakeupId }));
        }
        yield* wake("tidewater-clean");
        yield* wake("tidewater-follow-up");
        const [clean, followUp] = (yield* carryRows).slice(-2);
        assert.include(clean, { sent: "fresh", reason: "marked", markSource: "earlier_outside" });
        assert.include(followUp, { sent: "carried", reason: null });
        assert.deepStrictEqual(yield* sessions(), [1, 1, 2, 3, 4, 4]);
      }).pipe(
        Effect.provide(
          carryHarness({ prepare, settings: { avalonSessionFork: false, ...OLD_RULE } }),
        ),
        provideDeterministicTestRuntime,
      );
    },
  );

  it.effect("a session past the history bound starts fresh when its mail wake lies beyond it", () =>
    Effect.gen(function* () {
      const sql = yield* seedCarry;
      yield* wake("tidewater-first");
      yield* wake("tidewater-mail");
      const [first, mail] = yield* carryRows;
      yield* markOutside({ orgId, wakeupId: mail!.wakeupId }, "check-in");
      // The mail wake becomes the session's oldest member and the clean first wake its latest.
      yield* sql`UPDATE avalon_wakeups SET started_at = started_at - 1000000, last_request_at = 1
        WHERE wakeup_id = ${mail!.wakeupId}`;
      yield* sql`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 1000)
        INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, thread_id, model, started_at, status,
          event_ids, kind, carry_json, last_request_at, last_request_avalon_at)
        SELECT 'bound-' || i, w.org_id, w.agent_id, w.thread_id, w.model, w.started_at - 1000 - i,
          'completed', '[]', 'upkeep', w.carry_json, 1 + i, 1 + i
        FROM avalon_wakeups w, n WHERE w.wakeup_id = ${first!.wakeupId}`;
      yield* wake("tidewater-next");
      const next = (yield* carryRows).at(-1)!;
      assert.include(next, { sent: "fresh", reason: "foreign_run" });
      assert.deepStrictEqual(yield* sessions(), [1, 1, 2]);
    }).pipe(Effect.provide(carryHarness()), provideDeterministicTestRuntime),
  );

  it.effect(
    "an already-adopted outside-marked run stays on its thread and marks it, under the old rule",
    () =>
      Effect.gen(function* () {
        const held = yield* Deferred.make<void>();
        yield* Effect.gen(function* () {
          const sql = yield* seedCarry;
          yield* wake("tidewater-first");
          const [asked] = yield* carryRows;
          yield* sql`INSERT INTO avalon_wakeup_sensitive_reads (org_id, wakeup_id, read_at)
            VALUES (${orgId}, ${asked!.wakeupId}, 1)`;
          const first = yield* carryProjection;
          const task = yield* taskNotice(first.thread.id, first.runs[0]!, "tidewater");
          yield* wake("tidewater-mail");
          const [clean, mail] = yield* carryRows;
          yield* markOutside({ orgId, wakeupId: mail!.wakeupId }, "file");
          assert.include(mail, { sent: "carried", reason: null });
          assert.isTrue(yield* outsideRead({ orgId, wakeupId: mail!.wakeupId }));
          const { run: notice, message } = yield* task.dispatch;
          assert.strictEqual(notice.providerThreadId, first.runs[0]!.providerThreadId);
          yield* (yield* TaskWake.make).enqueue(message);
          const threads = yield* ThreadManagement.ThreadManagementService;
          yield* threads
            .streamStoredEventsFrom({
              threadId: first.thread.id,
              afterSequence: 0,
              eventType: "provider-turn.updated",
            })
            .pipe(
              Stream.filter(
                ({ event }) =>
                  event.type === "provider-turn.updated" &&
                  event.payload.ordinal === notice.ordinal &&
                  event.payload.status === "running",
              ),
              Stream.take(1),
              Stream.runDrain,
            );
          const active = yield* run();
          const [claim] = yield* sql<{ wakeupId: AvalonWakeupId }>`SELECT wakeup_id AS "wakeupId"
            FROM avalon_wakeups WHERE status = 'running' AND run_id = ${notice.id}`;
          assert.isDefined(claim);
          assert.isTrue(yield* outsideRead({ orgId, wakeupId: claim!.wakeupId }));
          assert.isTrue(yield* turnSensitive(orgId, claim!.wakeupId));
          assert.strictEqual(yield* fullSessionRefusal(first.thread.id), SESSION_REFUSAL.outside);
          yield* Deferred.succeed(held, undefined);
          yield* Fiber.join(active);
          const continued = (yield* carryRows).at(-1)!;
          assert.include(continued, {
            wakeupId: claim!.wakeupId,
            threadId: first.thread.id,
            outsideAtBuild: 1,
          });
          const stamps = yield* sql<{ wakeupId: string; sessionStart: string }>`
            SELECT wakeup_id AS "wakeupId", json_extract(carry_json, '$.sessionStart') AS "sessionStart"
            FROM avalon_wakeups WHERE wakeup_id IN (${clean!.wakeupId}, ${continued.wakeupId})`;
          assert.strictEqual(new Set(stamps.map((row) => row.sessionStart)).size, 1);
          yield* wake("tidewater-after");
          const after = (yield* carryRows).at(-1)!;
          assert.include(after, { sent: "fresh", reason: "marked", markSource: "earlier_outside" });
          assert.isFalse(yield* outsideRead({ orgId, wakeupId: after.wakeupId }));
          assert.deepStrictEqual(yield* sessions(), [1, 1, 1, 2]);
        }).pipe(
          Effect.provide(
            carryHarness({
              holdRunning: (ordinal) => (ordinal === 3 ? held : undefined),
              settings: OLD_RULE,
            }),
          ),
        );
      }).pipe(provideDeterministicTestRuntime),
  );

  it.effect("a change list over 9,000 characters goes inside the message", () =>
    Effect.gen(function* () {
      yield* seedCarry;
      yield* wake("tidewater-first");
      yield* harborviewChanged(40);
      yield* wake("tidewater-second");
      const { run, text } = carriedSend(yield* carryProjection);
      assert.notStrictEqual(run.freshContext, true);
      assert.include(text, "Harborview Cold Storage");
      assert.isAbove(text!.length, 9_000);
    }).pipe(Effect.provide(carryHarness()), provideDeterministicTestRuntime),
  );

  it.effect.each([
    ["file removed", "no_file"],
    ["marked under the old rule", "marked"],
    ["cold large", "cold_large"],
    ["uncaptured", "changes"],
    ["source failure", "changes"],
    ["snapshot", "unseen"],
    ["instructions", "instructions"],
    ["model", "model"],
    ["tool_list", "tool_list"],
  ] as const)(
    "a refused carry starts a fresh session with the full prompt (%s)",
    ([scenario, reason]) => {
      let rules = "Invented standing";
      let present = true;
      return Effect.gen(function* () {
        const sql = yield* seedCarry;
        yield* wake("tidewater-first");
        switch (scenario) {
          case "file removed":
            present = false;
            break;
          case "marked under the old rule":
            rules = "New company standing rule";
            yield* sql`INSERT INTO avalon_wakeup_outside_reads (org_id, wakeup_id, read_at, source)
              SELECT org_id, wakeup_id, 1, 'mail' FROM avalon_wakeups WHERE org_id = ${orgId}`;
            break;
          case "cold large":
            yield* sql`UPDATE avalon_wakeups SET context_tokens = 10_000,
              cache_measurement = '{"read":500,"written":0}' WHERE org_id = ${orgId}`;
            yield* TestClock.adjust(WARM_SESSION_MS + 1);
            break;
          case "uncaptured":
            yield* sql`UPDATE avalon_wakeups SET carry_json = json_set(carry_json, '$.cursorCaptured', json('false'))
              WHERE org_id = ${orgId}`;
            break;
          case "source failure":
            yield* sql`DROP TABLE avalon_doc_comments`;
            break;
          case "snapshot":
            yield* sql`UPDATE avalon_session_seen SET snapshot_json = json_remove(snapshot_json, '$.seen')`;
            break;
          case "instructions":
          case "model":
            yield* sql`UPDATE avalon_wakeups SET standing_key = json_set(standing_key, ${`$.${scenario}`}, 'different')
              WHERE org_id = ${orgId}`;
            break;
          case "tool_list":
            yield* sql`UPDATE avalon_wakeups SET carry_json = json_set(carry_json, '$.toolListSha', 'different')
              WHERE org_id = ${orgId}`;
            break;
        }
        yield* wake("tidewater-second");
        const fresh = (yield* carryRows).at(-1);
        assert.strictEqual(fresh?.reason, reason);
        if (scenario === "marked under the old rule")
          assert.strictEqual(fresh?.markSource, "earlier_outside_mid_turn");
        assert.strictEqual(fresh?.sent, "fresh");
        assert.deepStrictEqual(yield* sessions(), [1, 2]);
        const sent = carriedSend(yield* carryProjection);
        assert.isTrue(sent.run.freshContext);
        assert.strictEqual(sent.text, "Wake up");
      }).pipe(
        Effect.provide(
          carryHarness(
            {
              standingRules: () => rules,
              settings: scenario === "marked under the old rule" ? OLD_RULE : {},
            },
            undefined,
            undefined,
            Layer.succeed(AvalonSessionFileProbe, { present: () => Effect.sync(() => present) }),
          ),
        ),
        provideDeterministicTestRuntime,
      );
    },
  );

  it.effect("with the switch off, every turn is fresh with the full prompt", () =>
    Effect.gen(function* () {
      const sql = yield* seedCarry;
      yield* wake("tidewater-first");
      const [first] = yield* carryRows;
      yield* sql`INSERT INTO avalon_wakeup_sensitive_reads (org_id, wakeup_id, read_at)
        VALUES (${orgId}, ${first!.wakeupId}, 1)`;
      yield* harborviewChanged();
      yield* wake("tidewater-second");
      const projection = yield* carryProjection;
      assert.deepStrictEqual(yield* sessions(), [1, 2]);
      assert.deepStrictEqual(
        projection.messages.filter(({ role }) => role === "user").map(({ text }) => text),
        ["Wake up", "Wake up"],
      );
      const next = (yield* carryRows).at(-1)!;
      assert.isFalse(yield* turnSensitive(orgId, next.wakeupId));
      const delta = next.delta;
      assert.isString(delta);
      const stats = yield* decodeDeltaStats(delta);
      assert.isAbove(stats.chars, 0);
      assert.include(stats, { lines: 1, overflow: false, beside: false });
    }).pipe(
      Effect.provide(carryHarness({ settings: { avalonSessionCarry: false } })),
      provideDeterministicTestRuntime,
    ),
  );

  it.effect("the switch-off shadow skips a costly cold turn", () =>
    Effect.gen(function* () {
      yield* seedCarry;
      yield* wake("tidewater-first");
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE avalon_wakeups SET context_tokens = 10_000,
        cache_measurement = '{"read":500,"written":0}' WHERE org_id = ${orgId}`;
      yield* TestClock.adjust(WARM_SESSION_MS + 1);
      yield* harborviewChanged();
      yield* wake("tidewater-expired");
      const [, expired] = yield* carryRows;
      assert.strictEqual(expired?.reason, "cold_large");
      assert.strictEqual(expired?.sent, "fresh");
      assert.isNull(expired?.delta);
    }).pipe(
      Effect.provide(carryHarness({ settings: { avalonSessionCarry: false } })),
      provideDeterministicTestRuntime,
    ),
  );

  it.effect.each([
    ["warm first block", 31_000, 5_500, 38_000],
    ["cold first block", 16_000, 20_500, 31_000],
  ] as const)(
    "cold admission measures past the first request: %s",
    ([_start, read, written, peerRead]) =>
      Effect.gen(function* () {
        const sql = yield* seedCarry;
        yield* wake("tidewater-first");
        const [first] = yield* carryRows;
        const counters = JSON.stringify({ read, written, input: 100 });
        const peer = JSON.stringify({ read: peerRead, written: 0, input: 100 });
        yield* sql`UPDATE avalon_wakeups SET context_tokens = 40_000, cache_part = 'part',
        cache_measurement = ${counters} WHERE wakeup_id = ${first!.wakeupId}`;
        yield* sql`INSERT INTO avalon_wakeups (org_id, agent_id, wakeup_id, model, started_at, status,
        event_ids, cache_part, cache_measurement)
        VALUES (${orgId}, ${agentId}, 'other-chat-request', ${selection.model}, 0,
          'completed', '[]', 'part', ${peer})`;
        yield* TestClock.adjust(WARM_SESSION_MS + 1);
        yield* wake("tidewater-after-gap");
        assert.include((yield* carryRows).at(-1), { sent: "carried", reason: null });
        assert.deepStrictEqual(yield* sessions(), [1, 1]);
      }).pipe(Effect.provide(carryHarness()), provideDeterministicTestRuntime),
  );

  it.effect("a moved dev clock with a short real gap is aged on each clock, not across them", () =>
    Effect.gen(function* () {
      const clock = yield* Clock.Clock;
      const advance = (minutes: number) =>
        TestClock.adjust(minutes * 60_000).pipe(Effect.provideService(Clock.Clock, clock));
      const { stateDir } = yield* ServerConfig.ServerConfig;
      const fs = yield* FileSystem.FileSystem;
      yield* fs.makeDirectory(stateDir, { recursive: true });
      const offset = 36 * 60 * 60_000;
      yield* fs.writeFileString(
        (yield* Path.Path).join(stateDir, DevClock.DEV_CLOCK_FILE),
        JSON.stringify({ offsetMs: offset }),
      );
      yield* Effect.gen(function* () {
        const sql = yield* seedCarry;
        const runner = yield* WakeupRunner.WakeupRunner;
        assert.strictEqual(yield* Clock.currentTimeMillis, offset);
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        const wakeAt = Effect.fn("test.wakeAt")(function* (id: string) {
          yield* queue.enqueue(yield* ownerSays(id, "direct"));
          const fiber = yield* runner.runOnce(orgId, agentId).pipe(Effect.forkChild);
          yield* TestClock.adjust("20 seconds").pipe(Effect.provideService(Clock.Clock, clock));
          yield* Fiber.join(fiber);
        });
        yield* wakeAt("tidewater-first");
        const [first] = yield* carryRows;
        assert.isBelow(first!.lastRequestAt!, offset, "the provider completed on T3's real clock");
        yield* advance(5);
        yield* wakeAt("tidewater-next");
        const [, next] = yield* carryRows;
        assert.isNull(next?.reason);
        assert.strictEqual(next?.sent, "fresh", "the switch is off");
        assert.strictEqual(next?.ageClock, 2);
        assert.strictEqual(next?.gapMs, next?.companyGapMs);
        assert.isAtLeast(next!.gapMs!, 5 * 60_000);
        assert.isAtMost(next!.gapMs!, 6 * 60_000);
        assert.deepStrictEqual(
          yield* sql`SELECT last_request_avalon_at - last_request_at AS offset
            FROM avalon_wakeups WHERE wakeup_id = ${first!.wakeupId}`,
          [{ offset }],
        );
      }).pipe(
        Effect.provide(
          harnessWith(
            { settings: { avalonSessionCarry: false } },
            Layer.mergeAll(
              carryServices(),
              DevClock.realClockFor(ThreadLaunch.ThreadLaunchService),
              DevClock.realClockFor(ThreadManagement.ThreadManagementService),
            ).pipe(Layer.provideMerge(DevClock.layer)),
          ),
        ),
      );
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          Layer.effect(
            ServerConfig.ServerConfig,
            Effect.map(ServerConfig.ServerConfig, (base) => ({
              ...base,
              devUrl: new URL("http://127.0.0.1:5733"),
            })),
          ).pipe(
            Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "avalon-carry-clock-" })),
          ),
          ConfigProvider.layer(ConfigProvider.fromUnknown({ AVALON_DEV_CLOCK: "true" })),
        ).pipe(Layer.provideMerge(NodeServices.layer)),
      ),
      provideDeterministicTestRuntime,
    ),
  );

  it.effect("a long turn is aged from its last request, not its start", () =>
    Effect.gen(function* () {
      yield* seedCarry;
      yield* TestClock.setTime(50 * 60_000);
      yield* wake("tidewater-first");
      const [providerTurn] = (yield* carryProjection).providerTurns;
      yield* TestClock.adjust("6 minutes");
      yield* wake("tidewater-next");
      const [first, next] = yield* carryRows;
      assert.isNull(next?.reason);
      assert.strictEqual(first?.lastRequestAt, DateTime.toEpochMillis(providerTurn!.completedAt!));
    }).pipe(
      Effect.provide(
        harnessWith(
          { settings: { avalonSessionCarry: false } },
          Layer.merge(
            carryServices(),
            Layer.effect(
              ThreadManagement.ThreadManagementService,
              Effect.map(ThreadManagement.ThreadManagementService, (service) =>
                ThreadManagement.ThreadManagementService.of({
                  ...service,
                  getThreadRecords: (threadId, fields, filter) =>
                    service.getThreadRecords(threadId, fields, filter).pipe(
                      Effect.map((records) => {
                        const { providerTurns } = records as typeof records & {
                          readonly providerTurns?: ReadonlyArray<OrchestrationV2ProviderTurn>;
                        };
                        return providerTurns === undefined
                          ? records
                          : {
                              ...records,
                              providerTurns: providerTurns.map((turn) =>
                                turn.ordinal === 1
                                  ? { ...turn, startedAt: DateTime.makeUnsafe(0) }
                                  : turn,
                              ),
                            };
                      }),
                    ),
                }),
              ),
            ),
          ),
        ),
      ),
      provideDeterministicTestRuntime,
    ),
  );

  it.effect.each([
    "worked",
    "owner group",
    "owner group agent added",
    "owner group digest changed",
    "other chat",
    "failed",
    "chat only",
    "confined room",
    "marked under the old rule",
    "standing changed while idle",
    "org paused",
    "agent paused",
    "at limit",
    "off",
    "running",
    "too cold",
    "provider without a warm cache",
  ] as const)("compaction keeps a single warm receipt and respects %s", (scenario) => {
    const oldRule = "Use the old Tidewater code.";
    const newRule = "Use the new Juniper code.";
    let rules = oldRule;
    let standingPart = "Owner permission is active.";
    return Effect.gen(function* () {
      const room = scenario === "confined room";
      const group = scenario.startsWith("owner group");
      const sql = room ? yield* seedCarryRoom : yield* seedCarry;
      if (group)
        yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, title, last_seq, created_at)
          VALUES ('room', ${orgId}, 'team_group', 'Tidewater dispatch', 0, '2026-11-26')`;
      const chat = room || group ? "room" : "direct";
      yield* wake("tidewater-first", chat);
      yield* wake("tidewater-work", chat);
      const [first, last] = yield* carryRows;
      const fingerprint = "fixed-part";
      yield* sql`INSERT INTO avalon_cache_parts VALUES (${fingerprint}, ${orgId}, ${room ? "confined" : "owner"}, ${agentId},
        ${selection.model}, ${last!.lastRequestAt}, ${last!.lastRequestAt})`;
      yield* sql`UPDATE avalon_wakeups SET cache_measurement = '{"read":30000,"written":3000}'
        WHERE wakeup_id = ${first!.wakeupId}`;
      yield* sql`UPDATE avalon_wakeups SET context_tokens = 46_000, cache_part = ${fingerprint}
        WHERE wakeup_id = ${last!.wakeupId}`;
      if (scenario === "standing changed while idle") standingPart = "Owner permission is gone.";
      if (scenario === "marked under the old rule")
        yield* markOutside({ orgId, wakeupId: first!.wakeupId }, "file");
      if (scenario === "worked" || group)
        yield* sensitiveShown({ orgId, wakeupId: first!.wakeupId });
      if (scenario === "org paused")
        yield* sql`INSERT INTO avalon_org_state (org_id,paused,paused_at,paused_by)
          VALUES (${orgId},1,1,'owner')`;
      if (scenario === "agent paused")
        yield* sql`UPDATE avalon_agents SET paused_at = '2026-11-29T00:00:00Z' WHERE org_id = ${orgId}`;
      if (scenario === "at limit") {
        yield* (yield* Budget.AvalonBudget).set(
          [{ _tag: "person", orgId, personId: AvalonPersonId.make("owner") }],
          { orgId, limits: { leadUnits: 100, workerUnits: null } },
        );
        yield* sql`UPDATE avalon_budget SET lead_units = 150 WHERE org_id = ${orgId}`;
      }
      if (scenario === "running")
        yield* sql`INSERT INTO avalon_wakeups (wakeup_id,org_id,agent_id,model,started_at,status,event_ids)
          VALUES ('other-turn',${orgId},${agentId},${selection.model},9999999,'running','[]')`;
      if (scenario === "provider without a warm cache")
        yield* sql`UPDATE avalon_leads SET models_json = ${JSON.stringify(blockedBackgroundSelection)}
          WHERE org_id = ${orgId} AND agent_id = ${agentId}`;
      yield* TestClock.adjust(scenario === "too cold" ? "56 minutes" : "52 minutes");
      let requests = 0;
      const runCompaction = SessionCompaction.check({
        now: Clock.currentTimeMillis,
        settings: (yield* ServerSettings.ServerSettingsService).getSettings.pipe(
          Effect.map((s) => ({ ...s, avalonSessionUpkeep: scenario !== "off" })),
        ),
        roster: () => "a".repeat(64),
        request: Effect.fn("test.compact")(function* (_candidate, _session, stillDue) {
          assert.isTrue(yield* stillDue);
          requests++;
          return {
            status: scenario === "failed" ? ("failed" as const) : ("completed" as const),
            summary: "Dispatch has an open rate question for 16:00.",
            usage: { read: 46000, written: 34, input: 5, output: 310, cost: 0.012 },
          };
        }),
      });
      // The audience digest counts people only, so an added agent keeps the warm session.
      if (scenario === "owner group agent added")
        yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, agent_id, role, joined_at)
          VALUES ('room-lead', ${orgId}, 'room', 'agent', ${agentId}, 'member', '2026-11-26')`;
      // A moved history floor changes the digest without widening the human audience.
      if (scenario === "owner group digest changed")
        yield* sql`UPDATE avalon_chat_members SET joined_seq = 1
          WHERE org_id = ${orgId} AND chat_id = 'room' AND principal_kind = 'person'`;
      yield* runCompaction;
      yield* runCompaction;
      const ledger = yield* sql`SELECT kind, thread_id, run_id, event_ids FROM avalon_wakeups
        WHERE json_extract(carry_json, '$.action') = 'compaction'`;
      if (
        scenario !== "worked" &&
        scenario !== "other chat" &&
        scenario !== "failed" &&
        scenario !== "owner group" &&
        scenario !== "owner group agent added"
      ) {
        assert.strictEqual(requests, 0);
        assert.deepStrictEqual(ledger, []);
        return;
      }
      assert.strictEqual(requests, 1);
      assert.deepStrictEqual(ledger, [
        { kind: "upkeep", thread_id: null, run_id: null, event_ids: "[]" },
      ]);
      assert.lengthOf(
        yield* sql`SELECT * FROM avalon_budget_charges WHERE wakeup_id LIKE ${`${STORED_ID.compaction}%`}`,
        1,
      );
      if (scenario === "failed") {
        assert.deepStrictEqual(
          yield* sql`SELECT status FROM avalon_wakeups WHERE json_extract(carry_json, '$.action') = 'compaction'`,
          [{ status: "failed" }],
        );
        yield* TestClock.adjust("8 minutes");
        yield* wake("tidewater-after-failed-maintenance");
        assert.include((yield* carryRows).at(-1), { reason: "cold_large", sent: "fresh" });
        assert.notInclude(carriedSend(yield* carryProjection).text, "open rate question");
        return;
      }
      if (scenario === "other chat") {
        yield* wake("wrong-chat", "other-direct");
        assert.notInclude(carriedSend(yield* carryProjection).text, "open rate question");
        assert.notEqual((yield* carryRows).at(-1)?.reason, "summary");
        return;
      }
      rules = newRule;
      yield* wake("tidewater-restarted", chat);
      const next = (yield* carryRows).findLast((one) => one.reason === "summary");
      assert.isDefined(next, JSON.stringify(yield* carryRows));
      const sent = carriedSend(yield* carryProjection);
      assert.isTrue(sent.run.freshContext);
      assert.match(
        sent.text!,
        /# Standing rules\n\nUse the new Juniper code\.[\s\S]*# This chat so far[\s\S]*open rate question/,
      );
      assert.notInclude(sent.text!, oldRule);
      assert.notInclude(sent.text!, "# Standing rules changed since your previous turn");
      // The summary holds what the old session was shown, so it keeps that session's marks.
      assert.isTrue(yield* turnSensitive(orgId, next!.wakeupId));
    }).pipe(
      Effect.provide(
        carryHarness({
          ...(scenario === "provider without a warm cache"
            ? { settings: { avalonNonClaudeAgents: true } }
            : scenario === "marked under the old rule"
              ? { settings: OLD_RULE }
              : {}),
          includeRulebook: true,
          standingRules: () => rules,
          standingParts: () => [standingPart],
          toolOutputs:
            scenario === "chat only"
              ? []
              : [{ tool: "memory_search", output: "Invented record key W-6" }],
          beforeTurn: ({ threadId }) => readCarryHook(threadId).pipe(Effect.asVoid),
        }),
      ),
      provideDeterministicTestRuntime,
    );
  });

  it.effect.each([
    [
      "owner permission withdrawn",
      "Standing permissions from the owner: pay invoices under 500 USD.",
      "Standing permissions from the owner: none.",
    ],
    ["co-owner demoted", '"Meera": co-owner', '"Meera": member'],
    ["older snapshot", "Owner permissions unchanged.", "Owner permissions unchanged."],
  ] as const)(
    "a changed standing part starts fresh across a restart: %s",
    ([name, before, after]) => {
      let part: string = before;
      return Effect.gen(function* () {
        const sql = yield* seedCarry;
        yield* wake("tidewater-first");
        if (name === "older snapshot")
          yield* sql`UPDATE avalon_session_seen SET snapshot_json = json_remove(snapshot_json, '$.standing')`;
        part = after;
        yield* wake("tidewater-after-restart").pipe(
          Effect.provide(
            Layer.fresh(WakeupRunner.layer).pipe(
              Layer.provideMerge(
                Layer.merge(
                  Layer.fresh(AvalonSessionContext.layer).pipe(
                    Layer.provide(presentFixtureSession),
                  ),
                  Layer.succeed(AvalonBoot, "new-boot"),
                ),
              ),
            ),
          ),
        );
        assert.include((yield* carryRows).at(-1), {
          sent: "fresh",
          reason: name === "older snapshot" ? "unseen" : "standing",
        });
        assert.deepStrictEqual(yield* sessions(), [1, 2]);
      }).pipe(
        Effect.provide(carryHarness({ standingParts: () => [part] })),
        provideDeterministicTestRuntime,
      );
    },
  );

  it.effect.each([
    "same readers",
    "sensitive",
    "joined",
    "left",
    "demoted",
    "promoted",
    "widened",
    "narrowed",
    "restart",
    "off",
  ] as const)("confined room continuation: %s", (scenario) =>
    Effect.gen(function* () {
      const sql = yield* seedCarryRoom;
      yield* wake("tidewater-first", "room");
      if (scenario === "sensitive") {
        const [first] = yield* carryRows;
        yield* sensitiveShown({ orgId, wakeupId: first!.wakeupId });
      }
      switch (scenario) {
        case "joined":
          yield* sql`INSERT INTO avalon_people (org_id, person_id, handle, display_name, access, created_at)
              VALUES (${orgId}, 'arjun', 'arjun', 'Arjun', 'member', '2026-11-26')`;
          yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
              VALUES ('room-arjun', ${orgId}, 'room', 'person', 'arjun', 'member', '2026-11-27')`;
          break;
        case "left":
          yield* sql`UPDATE avalon_chat_members SET left_at = '2026-11-27' WHERE member_id = 'room-meera'`;
          break;
        case "demoted":
          yield* sql`UPDATE avalon_people SET access = 'member' WHERE person_id = 'meera'`;
          break;
        case "promoted":
          yield* sql`UPDATE avalon_people SET access = 'co_owner' WHERE person_id = 'zoya'`;
          break;
        case "widened":
          yield* sql`UPDATE avalon_chats SET shared_from_seq = 0 WHERE chat_id = 'room'`;
          break;
        case "narrowed":
          yield* sql`UPDATE avalon_chats SET shared_from_seq = 2 WHERE chat_id = 'room'`;
          break;
        case "restart":
          yield* sql`UPDATE avalon_people SET sees_money = 1 WHERE person_id = 'zoya'`;
          break;
      }
      const next = wake("tidewater-second", "room");
      if (scenario === "restart")
        yield* next.pipe(
          Effect.provide(
            Layer.fresh(WakeupRunner.layer).pipe(
              Layer.provideMerge(
                Layer.merge(
                  Layer.fresh(AvalonSessionContext.layer).pipe(
                    Layer.provide(presentFixtureSession),
                  ),
                  Layer.succeed(AvalonBoot, "new-boot"),
                ),
              ),
            ),
          ),
        );
      else yield* next;
      const [, second] = yield* carryRows;
      if (scenario === "same readers" || scenario === "sensitive")
        assert.include(second, { reason: null, sent: "carried" });
      else if (scenario === "off") assert.include(second, { sent: "fresh" });
      else assert.include(second, { reason: "members", sent: "fresh" });
      if (scenario === "sensitive") assert.isTrue(yield* turnSensitive(orgId, second!.wakeupId));
    }).pipe(
      Effect.provide(carryHarness({ settings: { avalonSessionCarry: scenario !== "off" } })),
      provideDeterministicTestRuntime,
    ),
  );

  it.effect.each([
    ["mcp__avalon__list_tasks", "fresh", "standing"],
    ["ToolSearch", "carried", null],
  ] as const)("a confined room after a %s call", ([tool, sent, reason]) =>
    Effect.gen(function* () {
      yield* seedCarryRoom;
      yield* wake("tidewater-first", "room");
      yield* wake("tidewater-second", "room");
      assert.include((yield* carryRows).at(-1), { sent, reason });
    }).pipe(
      Effect.provide(carryHarness({ toolOutputs: [{ tool, output: "Invented task W-6" }] })),
      provideDeterministicTestRuntime,
    ),
  );

  // Pins J3c's restart answer: only the owner seat re-proves its saved roster before its tools
  // are listed again, so a confined chat with the same readers starts fresh after a restart.
  it.effect("after a restart a confined room has no tool-list proof and starts fresh", () => {
    let restarted = false;
    return Effect.gen(function* () {
      yield* seedCarryRoom;
      yield* wake("tidewater-first", "room");
      restarted = true;
      yield* wake("tidewater-second", "room").pipe(
        Effect.provide(
          Layer.fresh(WakeupRunner.layer).pipe(
            Layer.provideMerge(
              Layer.merge(
                Layer.fresh(AvalonSessionContext.layer).pipe(Layer.provide(presentFixtureSession)),
                Layer.succeed(AvalonBoot, "new-boot"),
              ),
            ),
          ),
        ),
      );
      const [, second] = yield* carryRows;
      assert.include(second, { reason: "tool_list", sent: "fresh" });
    }).pipe(
      Effect.provide(
        harnessWith(
          { settings: { avalonSessionCarry: true } },
          Layer.mergeAll(
            AvalonSessionContext.layer.pipe(Layer.provide(presentFixtureSession)),
            Layer.succeed(AvalonBoot, "fixture-boot"),
            Layer.mock(AvalonAgentSessions)({
              recordToolList: () => {},
              lastToolList: () => (restarted ? null : "a".repeat(64)),
            }),
            Layer.mock(AvalonWorkspace)({ recipes: () => Effect.succeed([]) }),
          ),
        ),
      ),
      provideDeterministicTestRuntime,
    );
  });

  it.effect.each([
    "interleave",
    "join",
    "member join",
    "outside",
    "outside join",
    "mixed",
    "steer",
    "restart",
    "legacy",
    "fallback",
  ] as const)("isolates owner chat sessions: %s", (scenario) =>
    Effect.gen(function* () {
      const hold = yield* Deferred.make<void>();
      let current: AvalonSessionContext["Service"] | undefined;
      let block = false;
      const steers = yield* Queue.unbounded<{ runId: string; messageId: string }>();
      yield* Effect.gen(function* () {
        current = yield* AvalonSessionContext;
        const sql = yield* seedCarry;
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, title, last_seq, created_at, team_id)
            VALUES ('private', ${orgId}, 'team_group', 'Dispatch', 0, '2026-11-26', NULL),
                   ('team', ${orgId}, 'team_group', 'Team', 0, '2026-11-26', NULL)`;
        const latest = carryRows.pipe(Effect.map((rows) => rows.at(-1)!));
        if (scenario === "legacy") {
          yield* (yield* ThreadLaunch.ThreadLaunchService).launch({
            commandId: CommandId.make("legacy-thread"),
            threadId: ThreadId.make(`${STORED_ID.prefix}legacy`),
            projectId: ProjectId.make(`${STORED_ID.prefix}org`),
            title: "Legacy lead",
            modelSelection: selection,
            runtimeMode: "full-access",
            interactionMode: "default",
            workspaceStrategy: { type: "root" },
            createdBy: "system",
            creationSource: "server",
          });
          yield* sql`INSERT INTO avalon_agent_threads (org_id, agent_id, thread_id, started_at)
              VALUES (${orgId}, ${agentId}, ${`${STORED_ID.prefix}legacy`}, '2026-11-26')`;
        }
        yield* wake("dispatch-1");
        const direct = yield* latest;
        yield* wake("dispatch-2", "private");
        const group = yield* latest;
        const groupRequest =
          scenario === "member join" ? carriedSend(yield* carryProjection) : undefined;
        if (scenario === "legacy") {
          assert.notEqual(direct.threadId, `${STORED_ID.prefix}legacy`);
          assert.notEqual(group.threadId, `${STORED_ID.prefix}legacy`);
          return;
        }
        if (scenario === "outside" || scenario === "outside join")
          yield* markOutside({ orgId, wakeupId: group.wakeupId }, "file");
        if (scenario === "mixed") {
          const mixed = yield* ownerSays("dispatch-mixed", "private");
          if (mixed._tag !== "chat.message") throw new Error("Expected a chat event");
          yield* queue.enqueue({
            ...mixed,
            origin: { agentId, chatId: AvalonChatId.make("direct") },
          });
          yield* Fiber.join(yield* run());
          const row = yield* latest;
          assert.include(row, { sent: "fresh", reason: "other_chat" });
          assert.notEqual(row.threadId, group.threadId);
          assert.notEqual(row.threadId, direct.threadId);
        }
        if (scenario === "steer") {
          assert.notEqual(direct.threadId, group.threadId);
          block = true;
          yield* queue.enqueue(yield* ownerSays("dispatch-live", "direct"));
          const threads = yield* ThreadManagement.ThreadManagementService;
          const running = yield* threads.streamDomainEvents.pipe(
            Stream.filter(
              (event) =>
                event.type === "provider-turn.updated" && event.payload.status === "running",
            ),
            Stream.take(1),
            Stream.runDrain,
            Effect.forkScoped,
          );
          const fiber = yield* run();
          yield* Fiber.join(running);
          yield* queue.enqueue(yield* ownerSays("dispatch-foreign", "private"));
          yield* queue.enqueue(yield* ownerSays("dispatch-local", "direct"));
          const steer = yield* Queue.take(steers);
          yield* Deferred.succeed(hold, undefined);
          yield* Fiber.join(fiber);
          block = false;
          const answered = yield* latest;
          assert.include(
            answered,
            { sent: "carried", reason: null, threadId: direct.threadId },
            JSON.stringify(answered),
          );
          const events = yield* sql<{ event_id: string }>`SELECT event_id FROM avalon_events
              WHERE wakeup_id = ${(yield* latest).wakeupId} ORDER BY event_id`;
          assert.deepStrictEqual(
            events.map((row) => row.event_id),
            ["dispatch-live", "dispatch-local"],
          );
          assert.include(steer.messageId, STORED_ID.steerMsg);
          yield* Fiber.join(yield* run());
          assert.include(yield* latest, { sent: "carried", threadId: group.threadId });
          return;
        }
        if (scenario === "fallback") {
          yield* queue.enqueue(event("dispatch-routine"));
          yield* Fiber.join(yield* run());
          assert.include(yield* latest, { sent: "carried", threadId: direct.threadId });
          yield* queue.enqueue({
            ...event("dispatch-crossed"),
            _tag: "pulse",
            factKeys: [],
            origin: { agentId, chatId: AvalonChatId.make("private") },
          });
          yield* Fiber.join(yield* run());
          assert.include(yield* latest, { reason: "other_chat", sent: "fresh" });
        }
        if (scenario === "restart") yield* wake("dispatch-team-before-restart", "team");
        const joins =
          scenario === "join" || scenario === "member join" || scenario === "outside join";
        if (joins) {
          const chatId = AvalonChatId.make("private");
          const personId = AvalonPersonId.make(scenario === "join" ? "meera" : "zoya");
          yield* sql.withTransaction(
            Effect.gen(function* () {
              yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
                VALUES ('private-new-reader', ${orgId}, ${chatId}, 'person', ${personId}, 'member', '2026-11-26')`;
              yield* recordJoin(sql, { orgId, chatId, memberId: "private-new-reader" });
              yield* onPersonJoined({ orgId, chatId, personId });
            }),
          );
        }
        const team = scenario === "restart" ? yield* latest : undefined;
        const repeat = Effect.gen(function* () {
          current = yield* AvalonSessionContext;
          yield* wake("dispatch-3");
          assert.include(yield* latest, { sent: "carried", threadId: direct.threadId });
          if (scenario === "interleave" || scenario === "restart") {
            yield* wake("dispatch-team", "team");
            if (team !== undefined)
              assert.include(yield* latest, { sent: "carried", threadId: team.threadId });
          }
          yield* wake("dispatch-4", "private");
          const next = yield* latest;
          if (joins) {
            // What the session read, outside text included, stays with its old readers.
            assert.include(next, { sent: "fresh", reason: "members" });
            assert.notEqual(next.threadId, group.threadId);
            if (scenario === "member join") {
              const [audience] =
                yield* sql`SELECT audience FROM avalon_wakeups WHERE wakeup_id = ${next.wakeupId}`;
              assert.deepStrictEqual(audience, { audience: "shared" });
              const [old] = yield* sql<{
                ended_at: string | null;
              }>`SELECT ended_at FROM avalon_agent_threads WHERE thread_id = ${group.threadId}`;
              assert.isString(old?.ended_at);
              const request = carriedSend(yield* carryProjection);
              assert.include(groupRequest!.text, "Invented owner-only dispatch rule.");
              assert.notInclude(request.text, "Invented owner-only dispatch rule.");
              assert.notInclude(request.text, CARRIED_TURN_NOTE);
              assert.notEqual(request.run.providerThreadId, groupRequest!.run.providerThreadId);
              return;
            }
            yield* sql`UPDATE avalon_chat_members SET left_at = '2026-11-29' WHERE member_id = 'private-new-reader'`;
            yield* wake("dispatch-after-leave", "private");
            assert.notEqual((yield* latest).threadId, group.threadId);
            return;
          }
          // An earlier outside read keeps the chat's own session; its next turn starts clean.
          assert.include(next, { threadId: group.threadId, sent: "carried", reason: null });
          if (scenario === "outside")
            assert.isFalse(yield* outsideRead({ orgId, wakeupId: next.wakeupId }));
          yield* wake("dispatch-5");
          assert.include(yield* latest, { sent: "carried", threadId: direct.threadId });
        });
        if (scenario === "join" || scenario === "restart")
          yield* repeat.pipe(
            Effect.provide(
              Layer.fresh(WakeupRunner.layer).pipe(
                Layer.provideMerge(
                  Layer.merge(
                    Layer.fresh(AvalonSessionContext.layer).pipe(
                      Layer.provide(presentFixtureSession),
                    ),
                    Layer.succeed(AvalonBoot, "owner-chat-restart"),
                  ),
                ),
              ),
            ),
          );
        else yield* repeat;
        assert.notEqual(direct.threadId, group.threadId);
        if (scenario === "interleave") {
          const saved = yield* sql<{
            chat_id: string;
            native_session_id: string;
            audience: string | null;
          }>`
              SELECT chat_id, native_session_id, json_extract(snapshot_json, '$.audience') AS audience FROM avalon_session_seen ORDER BY chat_id`;
          assert.deepStrictEqual(
            saved.map(({ chat_id }) => chat_id),
            ["direct", "private", "team"],
          );
          assert.lengthOf(new Set(saved.map(({ native_session_id }) => native_session_id)), 3);
          assert.isString(saved[1]?.audience);
          assert.isString(saved[2]?.audience);
        }
      }).pipe(
        Effect.provide(
          carryHarness({
            ...(scenario === "member join"
              ? { includeRulebook: true, standingRules: () => "Invented owner-only dispatch rule." }
              : {}),
            beforeTurn: ({ threadId }) => readCarryHook(threadId, current).pipe(Effect.asVoid),
            providerSteers: steers,
            holdRunning: () => (block ? hold : undefined),
          }),
        ),
      );
    }).pipe(provideDeterministicTestRuntime),
  );

  it.effect(
    "an in-flight ask above a returning reader’s floor is answered once on a fresh session",
    () =>
      Effect.gen(function* () {
        const hold = yield* Deferred.make<void>();
        const privateRule = "Invented owner-only dispatch rule.";
        const reply = "The dispatch plan is ready.";
        yield* Effect.gen(function* () {
          const sql = yield* seedCarry;
          const queue = yield* AvalonEventQueue.AvalonEventQueue;
          const chats = yield* ChatService.AvalonChatService;
          const chatId = AvalonChatId.make("private");
          const identity = yield* AvalonIdentity.AvalonIdentity;
          const owner = { _tag: "person" as const, orgId, personId: AvalonPersonId.make("owner") };
          const meera = AvalonPersonId.make("meera");
          const ownerSession = {
            sessionId: AuthSessionId.make("owner-fixture"),
            subject: "browser",
            method: "browser-session-cookie" as const,
            scopes: AuthStandardClientScopes,
          };
          const people = yield* People.make.pipe(
            Effect.provideService(AvalonIdentity.AvalonIdentity, {
              ...identity,
              owner,
              resolve: () => Effect.succeed([owner]),
            }),
            Effect.provide(
              Layer.merge(
                ChatHub.layer,
                Layer.mock(SessionStore)({
                  cookieName: "fixture-session",
                  legacyCookieName: undefined,
                  issue: (input) =>
                    Effect.succeed({
                      sessionId: AuthSessionId.make("returning-device"),
                      token: "fixture-token",
                      method: "bearer-access-token",
                      client: {
                        ...input?.client,
                        deviceType: input?.client?.deviceType ?? "mobile",
                      },
                      scopes: input?.scopes ?? [],
                      expiresAt: DateTime.makeUnsafe(Date.UTC(2027, 0, 1)),
                    }),
                  revoke: () => Effect.succeed(true),
                }),
              ),
            ),
          );
          yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, title, last_seq, created_at)
          VALUES ('private', ${orgId}, 'team_group', 'Dispatch', 0, '2026-11-26')`;
          yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind,
            person_id, role, joined_at) VALUES ('private-owner', ${orgId}, ${chatId},
            'person', ${owner.personId}, 'owner', '2026-11-26')`;
          yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind,
            agent_id, role, joined_at) VALUES ('private-lead', ${orgId}, ${chatId},
            'agent', ${agentId}, 'member', '2026-11-26')`;
          const say = (clientMessageId: string, body = "Invented dispatch question.") =>
            chats.send(owner, { chatId, body, clientMessageId });
          yield* say("dispatch-before-removal");
          yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
          VALUES ('private-meera', ${orgId}, 'private', 'person', ${meera}, 'member', '2026-11-26')`;
          yield* recordJoin(sql, { orgId, chatId: "private", memberId: "private-meera" });
          yield* people.removeAccess(ownerSession, { orgId, personId: meera });
          for (const id of ["dispatch-owner-alone", "dispatch-owner-continued"]) {
            yield* queue.enqueue(wakeEvent(yield* say(id), agentId, undefined));
            yield* Fiber.join(yield* run());
          }
          const prior = (yield* carryRows).at(-1)!;
          assert.include(prior, { sent: "carried" });

          const ask = yield* say("dispatch-in-flight");
          const event = wakeEvent(ask, agentId, undefined);
          yield* queue.enqueue(event);
          const threads = yield* ThreadManagement.ThreadManagementService;
          const running = yield* threads.streamDomainEvents.pipe(
            Stream.filter(
              (update) =>
                update.type === "provider-turn.updated" && update.payload.status === "running",
            ),
            Stream.take(1),
            Stream.runDrain,
            Effect.forkScoped,
          );
          const active = yield* run();
          yield* Fiber.join(running);
          const inflight = (yield* carryRows).at(-1)!;
          assert.include(inflight, {
            sent: "carried",
            status: "running",
            threadId: prior.threadId,
          });
          const invite = yield* people.createInvite(ownerSession, {
            orgId,
            displayName: "Meera",
            personId: meera,
          });
          yield* people.accept({ secret: invite.secret });
          const history = yield* chats.history(
            { ...owner, personId: meera },
            { chatId, beforeSeq: ask.seq + 1, limit: 1 },
          );
          assert.deepStrictEqual(
            history.messages.map(({ messageId }) => messageId),
            [ask.messageId],
          );
          const [fenced] = yield* sql<{ ended_at: string | null; aborted_at: number | null }>`
          SELECT t.ended_at, w.aborted_at FROM avalon_wakeups w JOIN avalon_agent_threads t USING (org_id, agent_id, thread_id)
          WHERE w.org_id = ${orgId} AND w.wakeup_id = ${inflight.wakeupId}`;
          yield* Deferred.succeed(hold, undefined);
          yield* Fiber.join(active);
          assert.isString(fenced?.ended_at);
          assert.isNumber(fenced?.aborted_at);
          assert.include((yield* carryRows).at(-1), { status: "released" });
          const eventState = sql`SELECT state, wakeup_id, replied_at IS NOT NULL AS replied
            FROM avalon_events WHERE org_id = ${orgId} AND event_id = ${event.eventId}`;
          assert.deepStrictEqual(yield* eventState, [
            { state: "queued", wakeup_id: null, replied: 0 },
          ]);
          yield* Fiber.join(yield* run());
          const next = (yield* carryRows).at(-1)!;
          assert.include(next, { sent: "fresh", reason: "members", status: "completed" });
          assert.notEqual(next.threadId, prior.threadId);
          assert.notInclude(carriedSend(yield* carryProjection).text, privateRule);
          assert.notInclude(carriedSend(yield* carryProjection).text, CARRIED_TURN_NOTE);
          assert.deepStrictEqual(yield* eventState, [
            { state: "done", wakeup_id: next.wakeupId, replied: 1 },
          ]);
          assert.deepStrictEqual(
            yield* sql`SELECT author_kind, body, source_wakeup_id FROM avalon_messages
              WHERE org_id = ${orgId} AND chat_id = ${chatId} AND seq > ${ask.seq} ORDER BY seq`,
            [{ author_kind: "agent", body: reply, source_wakeup_id: next.wakeupId }],
          );
        }).pipe(
          Effect.provide(
            harnessWith(
              {
                settings: { avalonSessionCarry: true, avalonSessionFork: true },
                beforeTurn: ({ threadId }) => readCarryHook(threadId).pipe(Effect.asVoid),
                holdRunning: (ordinal) => (ordinal === 3 ? hold : undefined),
                includeRulebook: true,
                standingRules: () => privateRule,
                replyText: reply,
              },
              Layer.merge(carryServices(), ReplyBridge.layer.pipe(Layer.provideMerge(chatLayers))),
            ),
          ),
        );
      }).pipe(provideDeterministicTestRuntime),
  );

  it.effect("a task from an ended owner group reports direct without adopting the old run", () =>
    Effect.gen(function* () {
      const held = yield* Deferred.make<void>();
      yield* Effect.gen(function* () {
        const sql = yield* seedCarry;
        yield* wake("dispatch-direct");
        const direct = (yield* carryRows).at(-1)!;
        yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, title, last_seq, created_at)
          VALUES ('private', ${orgId}, 'team_group', 'Dispatch', 0, '2026-11-26')`;
        yield* wake("dispatch-group", "private");
        const asked = yield* carryProjection;
        const task = yield* taskNotice(asked.thread.id, asked.runs[0]!, "dispatch");
        yield* sql`UPDATE avalon_agent_threads SET ended_at = '2026-11-29' WHERE thread_id = ${asked.thread.id}`;
        const lane = yield* TaskWake.taskChat(asked.thread.id);
        assert.strictEqual(lane?.chatId, "direct");
        const { run: notice, message } = yield* task.dispatch;
        yield* (yield* TaskWake.make).enqueue(message);
        yield* Fiber.join(yield* run());
        yield* Deferred.succeed(held, undefined);
        const last = (yield* carryRows).at(-1)!;
        assert.include(last, { sent: "fresh", reason: "other_chat" });
        assert.notEqual(last.threadId, asked.thread.id);
        assert.notEqual(last.threadId, direct.threadId);
        const [answer] = yield* sql`SELECT w.run_id, json_extract(e.json, '$.chatId') AS chat
          FROM avalon_wakeups w JOIN avalon_events e USING (org_id, wakeup_id)
          WHERE w.wakeup_id = ${last.wakeupId}`;
        assert.strictEqual(answer?.["chat"], "direct");
        assert.isString(answer?.["run_id"]);
        assert.notEqual(answer?.["run_id"], notice.id);
      }).pipe(
        Effect.provide(
          carryHarness({
            holdRunning: (ordinal) => (ordinal === 2 ? held : undefined),
          }),
        ),
      );
    }).pipe(provideDeterministicTestRuntime),
  );

  const forkPrefix = `${STORED_ID.prefix}owner-fork:`;
  const forkEvent = (id: string) => ({
    ...event(id),
    _tag: "github" as const,
    deliveryId: id,
    eventName: "push",
    repo: "invented/dispatch",
    summary: "SENTINEL-JUNIPER-7731",
  });
  const outsideFixture = () => {
    let sql: SqlClient.SqlClient;
    const prepare: Memory.Memory["Service"]["prepareWakeup"] = (orgId, wakeupId) =>
      Effect.gen(function* () {
        if (wakeupId !== undefined) {
          const claimed = yield* sql<{
            eventId: string;
            tag: string;
          }>`SELECT event_id AS "eventId", tag
            FROM avalon_events WHERE org_id = ${orgId} AND wakeup_id = ${wakeupId}`;
          yield* inheritOutside({
            orgId,
            wakeupId,
            eventIds: claimed.map(({ eventId }) => eventId),
            shows: claimed.some(({ tag }) => tag === "github") ? "github" : undefined,
          }).pipe(Effect.provideService(SqlClient.SqlClient, sql));
        }
        return { head: "abc", indexAsOf: DateTime.makeUnsafe(0), read: "/private/tmp" };
      }).pipe(Effect.orDie);
    return {
      prepare,
      use: (database: SqlClient.SqlClient) => {
        sql = database;
      },
    };
  };

  it.effect(
    "an outside-marked owner wake forks the clean session and leaves it carried for the next chat turn",
    () => {
      const fixture = outsideFixture();
      const notes = new Map<ThreadId, string>();
      const sources = new Map<ThreadId, string | undefined>();
      let sessions: AvalonSessionContext["Service"];
      return Effect.gen(function* () {
        const sql = yield* seedCarry;
        fixture.use(sql);
        sessions = yield* AvalonSessionContext;
        yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, agent_id, role, joined_at)
        VALUES ('direct-lead', ${orgId}, 'direct', 'agent', ${agentId}, 'member', '2026-11-26')`;
        yield* wake("clean");
        const [clean] = yield* carryRows;
        const cleanKey = { orgId, agentId, threadId: clean!.threadId };
        const cleanSeen = yield* sessions.previous(cleanKey);
        assert.isDefined(cleanSeen);
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        yield* queue.enqueue(forkEvent("outside-one"));
        yield* Fiber.join(yield* run());
        const fork = (yield* carryRows).at(-1)!;
        assert.isTrue(fork.threadId.startsWith(forkPrefix));
        assert.include(fork, { sent: "fork", carriedFrom: clean!.threadId, outsideAtBuild: 1 });
        assert.strictEqual(sources.get(fork.threadId), cleanSeen?.nativeSessionId);
        assert.deepEqual(yield* sessions.previous(cleanKey), cleanSeen);
        assert.isTrue(yield* outsideRead({ orgId, wakeupId: fork.wakeupId }));
        const own = yield* carryProjection;
        assert.include(carriedSend(own).text, "SENTINEL-JUNIPER-7731");
        assert.isTrue(
          own.turnItems.some(
            (item) => item.type === "dynamic_tool" && item.output === "SENTINEL-JUNIPER-7731",
          ),
        );
        const posted = "I summarized the dispatch change.";
        yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, change_seq, author_kind,
        author_agent_id, author_thread_id, author_owner_person_id, author_member_id, source_wakeup_id,
        author_role, kind, body, mentions_json, status, created_at)
        SELECT 'fork-post', ${orgId}, 'direct', MAX(seq) + 1, MAX(change_seq) + 1, 'agent',
          ${agentId}, ${fork.threadId}, 'owner', 'direct-lead', ${fork.wakeupId},
          'member', 'text', ${posted}, '[]', 'posted', '2026-11-26'
        FROM avalon_messages WHERE chat_id = 'direct'`;
        yield* sql`UPDATE avalon_chats SET last_seq = (SELECT MAX(seq) FROM avalon_messages WHERE chat_id = 'direct')
        WHERE chat_id = 'direct'`;
        assert.deepEqual(yield* sql`SELECT thread_id FROM avalon_leads`, [
          { thread_id: clean!.threadId },
        ]);
        yield* queue.enqueue(forkEvent("outside-two"));
        yield* Fiber.join(yield* run());
        const nextFork = (yield* carryRows).at(-1)!;
        assert.include(
          nextFork,
          { sent: "fork", carriedFrom: clean!.threadId },
          JSON.stringify(nextFork),
        );
        assert.notEqual(nextFork.threadId, fork.threadId);
        assert.deepStrictEqual(yield* sql`SELECT thread_id FROM avalon_session_seen`, [
          { thread_id: clean!.threadId },
        ]);
        const ended = yield* sql<{
          ended: number;
        }>`SELECT ended_at IS NOT NULL AS ended FROM avalon_agent_threads
        WHERE thread_id IN (${fork.threadId}, ${nextFork.threadId})`;
        assert.deepStrictEqual(ended, [{ ended: 1 }, { ended: 1 }]);
        yield* wake("clean-next");
        const next = (yield* carryRows).at(-1)!;
        assert.include(next, { sent: "carried", threadId: clean!.threadId });
        assert.include(notes.get(clean!.threadId), posted);
        assert.notInclude(notes.get(clean!.threadId), "SENTINEL-JUNIPER-7731");
        assert.notInclude(carriedSend(yield* carryProjection).text, "SENTINEL-JUNIPER-7731");
        assert.notInclude(
          JSON.stringify(yield* sessions.previous(cleanKey)),
          "SENTINEL-JUNIPER-7731",
        );
        assert.isUndefined(sessions.forThread(clean!.threadId));
        assert.isFalse(yield* outsideRead({ orgId, wakeupId: next.wakeupId }));
      }).pipe(
        Effect.provide(
          carryHarness({
            prepare: fixture.prepare,
            recentChat: true,
            turnText: (input) => input.events.find((entry) => entry._tag === "github")?.summary,
            toolOutputs: (id) =>
              id.startsWith(forkPrefix)
                ? [{ tool: "avalon_github_diff", output: "SENTINEL-JUNIPER-7731" }]
                : [],
            beforeTurn: ({ threadId }) =>
              Effect.gen(function* () {
                sources.set(threadId, sessions.disposable(threadId)?.source);
                notes.set(threadId, yield* readCarryHook(threadId, sessions));
              }),
          }),
        ),
        provideDeterministicTestRuntime,
      );
    },
  );

  it.effect.each([
    ["cold large", "cold_large", 10_000],
    ["already marked (old rule)", "marked", 10_000],
    ["outside-read", null, 10_000],
    ["membership changed", "members", 10_000],
    ["right at the fork bound", null, 120_000],
  ] as const)(
    "an outside wake against a %s clean session uses the right disposable mode",
    ([scenario, reason, tokens]) => {
      const fixture = outsideFixture();
      return Effect.gen(function* () {
        const sql = yield* seedCarry;
        fixture.use(sql);
        yield* wake("clean");
        const [clean] = yield* carryRows;
        yield* sql`UPDATE avalon_wakeups SET context_tokens = ${tokens}, cache_measurement = '{"read":500,"written":0}'
        WHERE wakeup_id = ${clean!.wakeupId}`;
        if (scenario === "cold large") yield* TestClock.adjust(WARM_SESSION_MS + 1);
        const read = scenario === "already marked (old rule)" || scenario === "outside-read";
        if (read)
          yield* markOutside({ orgId, wakeupId: clean!.wakeupId }, "web:invented-host.example");
        if (scenario === "membership changed")
          yield* sql`UPDATE avalon_chat_members SET joined_at = '2026-11-30'
          WHERE chat_id = 'direct' AND member_id = 'direct-owner'`;
        const existing = yield* sql`SELECT * FROM avalon_session_seen`;
        yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(forkEvent("outside"));
        yield* Fiber.join(yield* run());
        const last = (yield* carryRows).at(-1)!;
        assert.isTrue(last.threadId.startsWith(forkPrefix));
        assert.include(last, {
          sent: reason === null ? "fork" : "fresh",
          reason,
          throwaway: reason === null ? null : 1,
        });
        assert.deepEqual(yield* sql`SELECT * FROM avalon_session_seen`, existing);
        assert.strictEqual(yield* outsideRead({ orgId, wakeupId: clean!.wakeupId }), read);
        // A copy takes its own read only, never the parent's.
        if (scenario === "outside-read") {
          const stamp = yield* outsideStamp({ orgId, wakeupId: last.wakeupId });
          assert.include(stamp, "github");
          assert.notInclude(stamp, "invented-host.example");
        }
        assert.strictEqual(
          carriedSend(yield* carryProjection).text,
          reason === null ? "Tidewater message" : "Wake up",
        );
      }).pipe(
        Effect.provide(
          carryHarness({
            prepare: fixture.prepare,
            settings: scenario === "already marked (old rule)" ? OLD_RULE : {},
            beforeTurn: ({ threadId }) =>
              Effect.gen(function* () {
                // The dedicated isolation case exercises the SDK hook with the runner's context.
                if (!threadId.startsWith(forkPrefix)) yield* readCarryHook(threadId);
              }),
          }),
        ),
        provideDeterministicTestRuntime,
      );
    },
  );

  it.effect.each([
    ["over the fork bound", 120_001],
    ["without a native id", 10_000],
  ] as const)(
    "an outside wake whose fork would cost more than carrying takes today's road: %s",
    ([scenario, tokens]) => {
      const fixture = outsideFixture();
      const road = Effect.fn("test.road")(function* (fork: boolean) {
        const sql = yield* seedCarry;
        fixture.use(sql);
        yield* wake("clean");
        const [clean] = yield* carryRows;
        yield* sql`UPDATE avalon_wakeups SET context_tokens = ${tokens}, cache_measurement = '{"read":500,"written":0}'
          WHERE wakeup_id = ${clean!.wakeupId}`;
        if (scenario === "without a native id")
          yield* sql`UPDATE avalon_session_seen SET native_session_id = ''`;
        yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(forkEvent("outside"));
        yield* Fiber.join(yield* run());
        const outside = (yield* carryRows).at(-1)!;
        const sent = carriedSend(yield* carryProjection);
        yield* wake("clean-next");
        const next = (yield* carryRows).at(-1)!;
        return {
          fork,
          outside: {
            onClean: outside.threadId === clean!.threadId,
            sent: outside.sent,
            reason: outside.reason,
            throwaway: outside.throwaway,
            text: sent.text,
            fresh: sent.run.freshContext,
          },
          next: {
            onClean: next.threadId === clean!.threadId,
            sent: next.sent,
            reason: next.reason,
          },
        };
      });
      const withFork = (fork: boolean) =>
        road(fork).pipe(
          Effect.provide(
            carryHarness({
              prepare: fixture.prepare,
              settings: { avalonSessionFork: fork, ...OLD_RULE },
              beforeTurn: ({ threadId }) => readCarryHook(threadId).pipe(Effect.asVoid),
            }),
          ),
          provideDeterministicTestRuntime,
        );
      return Effect.gen(function* () {
        const today = yield* withFork(false);
        const forked = yield* withFork(true);
        // The same wake costs exactly what it costs today: the same session, send and reset.
        assert.deepStrictEqual({ ...forked, fork: false }, today);
        assert.include(today.outside, { onClean: true, sent: "carried", throwaway: null });
        assert.include(today.next, { onClean: true, sent: "fresh", reason: "marked" });
      });
    },
  );

  it.effect("a fresh wake that refuses a marked parent takes none of its outside stamps", () => {
    const fixture = outsideFixture();
    const road = (fork: boolean) =>
      Effect.gen(function* () {
        const sql = yield* seedCarry;
        fixture.use(sql);
        yield* wake("clean");
        const [clean] = yield* carryRows;
        yield* markOutside({ orgId, wakeupId: clean!.wakeupId }, "web:invented-host.example");
        yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(forkEvent("outside"));
        yield* Fiber.join(yield* run());
        const outside = (yield* carryRows).at(-1)!;
        return {
          fork: outside.threadId.startsWith(forkPrefix),
          sent: outside.sent,
          reason: outside.reason,
          stamp: yield* outsideStamp({ orgId, wakeupId: outside.wakeupId }),
        };
      }).pipe(
        Effect.provide(
          carryHarness({
            prepare: fixture.prepare,
            settings: { avalonSessionFork: fork, ...OLD_RULE },
          }),
        ),
        provideDeterministicTestRuntime,
      );
    return Effect.gen(function* () {
      const today = yield* road(false);
      const forked = yield* road(true);
      assert.include(forked, { fork: true, sent: "fresh", reason: "marked" });
      // Its own outside read stays; the refused parent's source does not ride along.
      assert.strictEqual(forked.stamp, today.stamp);
      assert.notInclude(forked.stamp, "invented-host.example");
    });
  });

  it.effect("two outside wakes after a saved summary send it no more often than today", () => {
    const fixture = outsideFixture();
    const road = (fork: boolean) =>
      Effect.gen(function* () {
        const sql = yield* seedCarry;
        fixture.use(sql);
        yield* wake("clean-with-summary");
        yield* sql`UPDATE avalon_session_seen SET summary = 'Invented safe same-chat summary', summary_at = 1`;
        const sends = [];
        for (const id of ["outside-one", "outside-two"]) {
          yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(forkEvent(id));
          yield* Fiber.join(yield* run());
          const row = (yield* carryRows).at(-1)!;
          const send = carriedSend(yield* carryProjection);
          sends.push({ sent: row.sent, reason: row.reason, text: send.text });
        }
        return sends;
      }).pipe(
        Effect.provide(
          carryHarness({
            prepare: fixture.prepare,
            settings: { avalonSessionFork: fork, ...OLD_RULE },
          }),
        ),
        provideDeterministicTestRuntime,
      );
    return Effect.gen(function* () {
      const today = yield* road(false);
      assert.deepStrictEqual(yield* road(true), today);
      assert.include(today[0]?.text, "Invented safe same-chat summary");
      assert.notInclude(today[1]?.text, "Invented safe same-chat summary");
    });
  });

  it.effect(
    "after a forked outside wake, idle compaction and the next wake cost no more than today",
    () => {
      const fixture = outsideFixture();
      const road = (fork: boolean) => {
        let sessions: AvalonSessionContext["Service"];
        return Effect.gen(function* () {
          const sql = yield* seedCarry;
          fixture.use(sql);
          sessions = yield* AvalonSessionContext;
          yield* wake("tidewater-first");
          yield* wake("tidewater-work");
          const [first] = yield* carryRows;
          yield* sql`UPDATE avalon_wakeups SET cache_measurement = '{"read":30000,"written":3000}'
            WHERE wakeup_id = ${first!.wakeupId}`;
          yield* sql`UPDATE avalon_wakeups SET carry_json = json_set(carry_json, '$.missed', json('false'))
            WHERE kind = 'turn'`;
          yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(forkEvent("outside-one"));
          yield* Fiber.join(yield* run());
          const outside = (yield* carryRows).at(-1)!;
          // A real copy, not a throwaway fresh.
          if (fork) assert.strictEqual(outside.sent, "fork");
          // Whichever turn the chat's saved session now names is the one compaction may summarize.
          const fingerprint = "fixed-part";
          const [seen] = yield* sql<{ wakeupId: string }>`SELECT wakeup_id AS "wakeupId"
            FROM avalon_session_seen`;
          const [latest] = yield* sql<{ last: number }>`SELECT last_request_at AS last
            FROM avalon_wakeups WHERE wakeup_id = ${seen!.wakeupId}`;
          yield* sql`INSERT INTO avalon_cache_parts VALUES (${fingerprint}, ${orgId}, 'owner', ${agentId},
            ${selection.model}, ${latest!.last}, ${latest!.last})`;
          yield* sql`UPDATE avalon_wakeups SET context_tokens = 46000, cache_part = ${fingerprint}
            WHERE wakeup_id = ${seen!.wakeupId}`;
          yield* TestClock.adjust("52 minutes");
          let requests = 0;
          const compact = SessionCompaction.check({
            now: Clock.currentTimeMillis,
            settings: (yield* ServerSettings.ServerSettingsService).getSettings,
            roster: () => "a".repeat(64),
            request: Effect.fn("test.compact")(function* (_candidate, _session, stillDue) {
              assert.isTrue(yield* stillDue);
              requests++;
              return {
                status: "completed" as const,
                summary: "PROBE-SUMMARY dispatch has an open rate question.",
                usage: { read: 46000, written: 34, input: 5, output: 310, cost: 0.012 },
              };
            }),
          });
          yield* compact;
          yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(forkEvent("outside-two"));
          yield* Fiber.join(yield* run());
          const second = (yield* carryRows).at(-1)!;
          return {
            forked: outside.threadId.startsWith(forkPrefix),
            compactions: requests,
            second: {
              sent: second.sent,
              summary: carriedSend(yield* carryProjection).text?.includes("PROBE-SUMMARY") ?? false,
            },
          };
        }).pipe(
          Effect.provide(
            carryHarness({
              prepare: fixture.prepare,
              settings: { avalonSessionFork: fork, avalonSessionUpkeep: true },
              toolOutputs: [{ tool: "memory_search", output: "Invented record key W-6" }],
              beforeTurn: ({ threadId }) => readCarryHook(threadId, sessions).pipe(Effect.asVoid),
            }),
          ),
          provideDeterministicTestRuntime,
        );
      };
      return Effect.gen(function* () {
        const today = yield* road(false);
        const forked = yield* road(true);
        assert.isFalse(today.forked);
        assert.isTrue(forked.forked);
        // Same events: X may not add a maintenance request, nor a summary to the next send. The
        // next send is today's, or a copy of the still-warm parent, which reads what today writes.
        assert.strictEqual(forked.compactions, today.compactions);
        assert.strictEqual(forked.second.summary, today.second.summary);
        assert.include([today.second.sent, "fork"], forked.second.sent);
      });
    },
  );

  it.effect(
    "a copy that ends while compaction works another chat leaves its parent unsummarized",
    () => {
      const fixture = outsideFixture();
      const road = (fork: boolean) => {
        let sessions: AvalonSessionContext["Service"];
        return Effect.gen(function* () {
          const sql = yield* seedCarry;
          fixture.use(sql);
          sessions = yield* AvalonSessionContext;
          yield* wake("other-first", "other-direct");
          yield* wake("other-work", "other-direct");
          yield* wake("tidewater-first");
          yield* wake("tidewater-work");
          // The fixture's provider reports each carried turn as a miss; these read warm.
          yield* sql`UPDATE avalon_wakeups SET carry_json = json_set(carry_json, '$.missed', json('false'))
            WHERE kind = 'turn'`;
          const rows = yield* carryRows;
          for (const start of [rows[0]!, rows[2]!])
            yield* sql`UPDATE avalon_wakeups SET cache_measurement = '{"read":30000,"written":3000}'
              WHERE wakeup_id = ${start.wakeupId}`;
          const seen = yield* sql<{ wakeupId: string; threadId: string }>`SELECT
            wakeup_id AS "wakeupId", thread_id AS "threadId" FROM avalon_session_seen ORDER BY thread_id`;
          assert.lengthOf(seen, 2);
          for (const [index, one] of seen.entries()) {
            const part = `part-${index}`;
            const [latest] = yield* sql<{ last: number }>`SELECT last_request_at AS last
              FROM avalon_wakeups WHERE wakeup_id = ${one.wakeupId}`;
            yield* sql`INSERT INTO avalon_cache_parts VALUES (${part}, ${orgId}, 'owner', ${agentId},
              ${selection.model}, ${latest!.last}, ${latest!.last})`;
            yield* sql`UPDATE avalon_wakeups SET context_tokens = 46000, cache_part = ${part}
              WHERE wakeup_id = ${one.wakeupId}`;
          }
          const directThread = rows[3]!.threadId;
          const services = yield* Effect.context<
            AvalonEventQueue.AvalonEventQueue | WakeupRunner.WakeupRunner
          >();
          yield* TestClock.adjust("52 minutes");
          const requests: Array<string> = [];
          yield* SessionCompaction.check({
            now: Clock.currentTimeMillis,
            settings: (yield* ServerSettings.ServerSettingsService).getSettings,
            roster: () => "a".repeat(64),
            request: Effect.fn("test.compact")(function* (candidate, _session, stillDue) {
              if (!(yield* stillDue)) return { status: "skipped" as const };
              requests.push(candidate.threadId === directThread ? "direct" : "other");
              // While another chat's compaction is in flight, an outside wake runs for this one.
              if (candidate.threadId !== directThread)
                yield* Effect.gen(function* () {
                  yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(
                    forkEvent("outside-one"),
                  );
                  yield* Fiber.join(yield* run());
                }).pipe(Effect.provideContext(services), Effect.orDie);
              return {
                status: "completed" as const,
                summary: "PROBE-SUMMARY dispatch has an open rate question.",
                usage: { read: 46000, written: 34, input: 5, output: 310, cost: 0.012 },
              };
            }),
          });
          const all = yield* carryRows;
          if (fork)
            assert.include(
              all.find((one) => one.threadId?.startsWith(forkPrefix)),
              { sent: "fork" },
            );
          const outside = all.findLast((one) => one.threadId !== null)!;
          return { forked: outside.threadId.startsWith(forkPrefix), requests, all };
        }).pipe(
          Effect.provide(
            carryHarness({
              prepare: fixture.prepare,
              settings: { avalonSessionFork: fork, avalonSessionUpkeep: true, ...OLD_RULE },
              toolOutputs: [{ tool: "memory_search", output: "Invented record key W-6" }],
              beforeTurn: ({ threadId }) => readCarryHook(threadId, sessions).pipe(Effect.asVoid),
            }),
          ),
          provideDeterministicTestRuntime,
        );
      };
      return Effect.gen(function* () {
        const today = yield* road(false);
        const forked = yield* road(true);
        assert.isFalse(today.forked);
        assert.isTrue(forked.forked, JSON.stringify(forked.all));
        assert.deepStrictEqual(forked.requests, today.requests);
      });
    },
  );

  it.effect.each(["a person's wake", "an outside wake"] as const)(
    "%s hours after a forked outside wake costs no more than today",
    (late) => {
      const fixture = outsideFixture();
      const road = (fork: boolean) => {
        let sessions: AvalonSessionContext["Service"];
        return Effect.gen(function* () {
          const sql = yield* seedCarry;
          fixture.use(sql);
          sessions = yield* AvalonSessionContext;
          yield* wake("tidewater-first");
          yield* wake("tidewater-work");
          const [first, work] = yield* carryRows;
          // A small conversation: 3,000 tokens past the session's first request.
          yield* sql`UPDATE avalon_wakeups SET cache_measurement = '{"read":30000,"written":3000}'
            WHERE wakeup_id = ${first!.wakeupId}`;
          yield* sql`UPDATE avalon_wakeups SET context_tokens = 36000 WHERE wakeup_id = ${work!.wakeupId}`;
          yield* sql`UPDATE avalon_wakeups SET carry_json = json_set(carry_json, '$.missed', json('false'))
            WHERE kind = 'turn'`;
          yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(forkEvent("outside-one"));
          yield* Fiber.join(yield* run());
          const outside = (yield* carryRows).at(-1)!;
          if (fork) assert.strictEqual(outside.sent, "fork");
          yield* sql`UPDATE avalon_wakeups SET context_tokens = 36000 WHERE wakeup_id = ${outside.wakeupId}`;
          yield* sql`UPDATE avalon_wakeups SET carry_json = json_set(carry_json, '$.missed', json('false'))
            WHERE kind = 'turn'`;
          yield* TestClock.adjust("2 hours");
          if (late === "a person's wake") yield* wake("tidewater-later");
          else {
            yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(forkEvent("outside-later"));
            yield* Fiber.join(yield* run());
          }
          const later = (yield* carryRows).at(-1)!;
          return {
            forked: outside.threadId.startsWith(forkPrefix),
            later: { sent: later.sent, reason: later.reason, gapMs: later.gapMs },
          };
        }).pipe(
          Effect.provide(
            carryHarness({
              prepare: fixture.prepare,
              settings: { avalonSessionFork: fork, ...OLD_RULE },
              toolOutputs: [{ tool: "memory_search", output: "Invented record key W-6" }],
              beforeTurn: ({ threadId }) => readCarryHook(threadId, sessions).pipe(Effect.asVoid),
            }),
          ),
          provideDeterministicTestRuntime,
        );
      };
      return Effect.gen(function* () {
        const today = yield* road(false);
        const forked = yield* road(true);
        assert.isFalse(today.forked);
        assert.isTrue(forked.forked);
        // Today the outside read resets the chat, so the late turn sends the fresh briefing. A cold
        // carry re-writes that briefing plus the whole old conversation, which today never sends.
        assert.strictEqual(forked.later.sent, today.later.sent, JSON.stringify({ today, forked }));
      });
    },
  );

  it.effect(
    "a clean turn on the parent after a forked outside wake restores idle compaction",
    () => {
      const fixture = outsideFixture();
      let sessions: AvalonSessionContext["Service"];
      return Effect.gen(function* () {
        const sql = yield* seedCarry;
        fixture.use(sql);
        sessions = yield* AvalonSessionContext;
        yield* wake("tidewater-first");
        yield* wake("tidewater-work");
        const [first] = yield* carryRows;
        yield* sql`UPDATE avalon_wakeups SET cache_measurement = '{"read":30000,"written":3000}'
          WHERE wakeup_id = ${first!.wakeupId}`;
        yield* sql`UPDATE avalon_wakeups SET carry_json = json_set(carry_json, '$.missed', json('false'))
            WHERE kind = 'turn'`;
        yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(forkEvent("outside-one"));
        yield* Fiber.join(yield* run());
        assert.include(
          (yield* carryRows).at(-1)!,
          { sent: "fork" },
          JSON.stringify(yield* carryRows),
        );
        yield* sql`UPDATE avalon_wakeups SET carry_json = json_set(carry_json, '$.missed', json('false'))
            WHERE kind = 'turn'`;
        yield* wake("tidewater-after");
        const after = (yield* carryRows).at(-1)!;
        assert.strictEqual(after.sent, "carried", JSON.stringify(yield* carryRows));
        const [seen] = yield* sql<{ wakeupId: string }>`SELECT wakeup_id AS "wakeupId"
          FROM avalon_session_seen`;
        assert.strictEqual(seen!.wakeupId, after.wakeupId);
        yield* sql`UPDATE avalon_wakeups SET carry_json = json_set(carry_json, '$.missed', json('false'))
            WHERE kind = 'turn'`;
        const [latest] = yield* sql<{ last: number }>`SELECT last_request_at AS last
          FROM avalon_wakeups WHERE wakeup_id = ${seen!.wakeupId}`;
        yield* sql`INSERT INTO avalon_cache_parts VALUES ('fixed-part', ${orgId}, 'owner', ${agentId},
          ${selection.model}, ${latest!.last}, ${latest!.last})`;
        yield* sql`UPDATE avalon_wakeups SET context_tokens = 46000, cache_part = 'fixed-part'
          WHERE wakeup_id = ${seen!.wakeupId}`;
        yield* TestClock.adjust("52 minutes");
        let requests = 0;
        yield* SessionCompaction.check({
          now: Clock.currentTimeMillis,
          settings: (yield* ServerSettings.ServerSettingsService).getSettings,
          roster: () => "a".repeat(64),
          request: Effect.fn("test.compact")(function* (_candidate, _session, stillDue) {
            assert.isTrue(yield* stillDue);
            requests++;
            return {
              status: "completed" as const,
              summary: "PROBE-SUMMARY dispatch has an open rate question.",
              usage: { read: 46000, written: 34, input: 5, output: 310, cost: 0.012 },
            };
          }),
        });
        assert.strictEqual(requests, 1);
      }).pipe(
        Effect.provide(
          carryHarness({
            prepare: fixture.prepare,
            settings: { avalonSessionFork: true, avalonSessionUpkeep: true },
            toolOutputs: [{ tool: "memory_search", output: "Invented record key W-6" }],
            beforeTurn: ({ threadId }) => readCarryHook(threadId, sessions).pipe(Effect.asVoid),
          }),
        ),
        provideDeterministicTestRuntime,
      );
    },
  );

  it.effect(
    "a summary written while an outside wake waits for the chat goes out no more often than today",
    () => {
      const fixture = outsideFixture();
      const road = (fork: boolean) => {
        let sessions: AvalonSessionContext["Service"];
        let waiting: Deferred.Deferred<void> | undefined;
        // The real session context; its lock tells the probe when a wake starts waiting for the chat.
        const context = Layer.effect(
          AvalonSessionContext,
          AvalonSessionContext.pipe(
            Effect.map((ctx) => ({
              ...ctx,
              withMaintenance: <A, E, R>(thread: ThreadId, effect: Effect.Effect<A, E, R>) =>
                waiting === undefined
                  ? ctx.withMaintenance(thread, effect)
                  : Deferred.succeed(waiting, undefined).pipe(
                      Effect.andThen(ctx.withMaintenance(thread, effect)),
                    ),
            })),
          ),
        ).pipe(Layer.provide(AvalonSessionContext.layer), Layer.provide(presentFixtureSession));
        const text = (threadId: ThreadId) =>
          Effect.gen(function* () {
            const projection =
              yield* (yield* ThreadManagement.ThreadManagementService).getThreadProjection(
                threadId,
              );
            return carriedSend(projection).text ?? "";
          });
        return Effect.gen(function* () {
          const sql = yield* seedCarry;
          fixture.use(sql);
          sessions = yield* AvalonSessionContext;
          yield* wake("tidewater-first");
          yield* wake("tidewater-work");
          yield* sql`UPDATE avalon_wakeups SET carry_json = json_set(carry_json, '$.missed', json('false'))
            WHERE kind = 'turn'`;
          const [first] = yield* carryRows;
          yield* sql`UPDATE avalon_wakeups SET cache_measurement = '{"read":30000,"written":3000}'
            WHERE wakeup_id = ${first!.wakeupId}`;
          const [seen] = yield* sql<{ wakeupId: string }>`SELECT wakeup_id AS "wakeupId"
            FROM avalon_session_seen`;
          const [latest] = yield* sql<{ last: number }>`SELECT last_request_at AS last
            FROM avalon_wakeups WHERE wakeup_id = ${seen!.wakeupId}`;
          yield* sql`INSERT INTO avalon_cache_parts VALUES ('fixed-part', ${orgId}, 'owner', ${agentId},
            ${selection.model}, ${latest!.last}, ${latest!.last})`;
          yield* sql`UPDATE avalon_wakeups SET context_tokens = 46000, cache_part = 'fixed-part'
            WHERE wakeup_id = ${seen!.wakeupId}`;
          const services = yield* Effect.context<
            AvalonEventQueue.AvalonEventQueue | WakeupRunner.WakeupRunner
          >();
          yield* TestClock.adjust("52 minutes");
          let joinOutside: Effect.Effect<void> = Effect.void;
          let requests = 0;
          yield* SessionCompaction.check({
            now: Clock.currentTimeMillis,
            settings: (yield* ServerSettings.ServerSettingsService).getSettings,
            roster: () => "a".repeat(64),
            request: Effect.fn("test.compact")(function* (_candidate, _session, stillDue) {
              if (!(yield* stillDue)) return { status: "skipped" as const };
              requests++;
              // The request is in flight: an outside wake is claimed, picks its road, then waits
              // for the chat's lock, which compaction holds until it has saved the summary.
              const reached = yield* Deferred.make<void>();
              waiting = reached;
              const outside = yield* Effect.gen(function* () {
                yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(forkEvent("outside-one"));
                return yield* run();
              }).pipe(Effect.provideContext(services), Effect.orDie);
              joinOutside = Fiber.join(outside).pipe(Effect.asVoid, Effect.orDie);
              yield* Deferred.await(reached);
              waiting = undefined;
              return {
                status: "completed" as const,
                summary: "PROBE-SUMMARY dispatch has an open rate question.",
                usage: { read: 46000, written: 34, input: 5, output: 310, cost: 0.012 },
              };
            }),
          });
          yield* joinOutside;
          const outsideRow = (yield* carryRows).findLast((one) => one.threadId !== null)!;
          const outsideText = yield* text(outsideRow.threadId);
          yield* sql`UPDATE avalon_wakeups SET carry_json = json_set(carry_json, '$.missed', json('false'))
            WHERE kind = 'turn'`;
          yield* TestClock.adjust("2 minutes");
          yield* wake("tidewater-after");
          const nextRow = (yield* carryRows).findLast((one) => one.threadId !== null)!;
          const nextText = yield* text(nextRow.threadId);
          return {
            requests,
            forked: outsideRow.threadId.startsWith(forkPrefix),
            outside: {
              sent: outsideRow.sent,
              reason: outsideRow.reason,
              summary: outsideText.includes("PROBE-SUMMARY"),
            },
            next: {
              sent: nextRow.sent,
              reason: nextRow.reason,
              summary: nextText.includes("PROBE-SUMMARY"),
            },
          };
        }).pipe(
          Effect.provide(
            harnessWith(
              {
                prepare: fixture.prepare,
                settings: {
                  avalonSessionCarry: true,
                  avalonSessionFork: fork,
                  avalonSessionUpkeep: true,
                },
                toolOutputs: [{ tool: "memory_search", output: "Invented record key W-6" }],
                beforeTurn: ({ threadId }) => readCarryHook(threadId, sessions).pipe(Effect.asVoid),
              },
              Layer.mergeAll(
                context,
                Layer.succeed(AvalonBoot, "fixture-boot"),
                Layer.mock(AvalonAgentSessions)({
                  recordToolList: () => {},
                  lastToolList: () => "a".repeat(64),
                }),
                Layer.mock(AvalonWorkspace)({ recipes: () => Effect.succeed([]) }),
              ),
            ),
          ),
          provideDeterministicTestRuntime,
        );
      };
      return Effect.gen(function* () {
        const today = yield* road(false);
        const forked = yield* road(true);
        const all = JSON.stringify({ today, forked });
        assert.isFalse(today.forked, all);
        assert.isTrue(forked.forked, all);
        assert.strictEqual(today.requests, 1, all);
        assert.strictEqual(forked.requests, 1, all);
        // Today the summary goes once, with the outside wake; the outside read then resets the chat.
        assert.deepStrictEqual(
          [forked.outside.summary, forked.next.summary],
          [today.outside.summary, today.next.summary],
          all,
        );
      });
    },
  );

  it.effect.each(["a person's wake", "an outside wake"] as const)(
    "%s after a throwaway outside wake, once the parent is cold, costs no more than today",
    (late) => {
      const fixture = outsideFixture();
      const road = (fork: boolean) => {
        let sessions: AvalonSessionContext["Service"];
        let broken = false;
        return Effect.gen(function* () {
          const sql = yield* seedCarry;
          fixture.use(sql);
          sessions = yield* AvalonSessionContext;
          yield* wake("tidewater-first");
          yield* wake("tidewater-work");
          const [first, work] = yield* carryRows;
          // A small conversation: 3,000 tokens past the session's first request.
          yield* sql`UPDATE avalon_wakeups SET cache_measurement = '{"read":30000,"written":3000}'
            WHERE wakeup_id = ${first!.wakeupId}`;
          yield* sql`UPDATE avalon_wakeups SET context_tokens = 36000 WHERE wakeup_id = ${work!.wakeupId}`;
          yield* sql`UPDATE avalon_wakeups SET carry_json = json_set(carry_json, '$.missed', json('false'))
            WHERE kind = 'turn'`;
          // Warm: the outside wake would copy, but its preparation breaks once.
          yield* TestClock.adjust("50 minutes");
          broken = true;
          yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(forkEvent("outside-one"));
          yield* Fiber.await(yield* run());
          broken = false;
          const outside = (yield* carryRows).at(-1)!;
          yield* sql`UPDATE avalon_wakeups SET carry_json = json_set(carry_json, '$.missed', json('false'))
            WHERE kind = 'turn'`;
          // Past the hour since the parent's last request; the throwaway never read that session.
          yield* TestClock.adjust("12 minutes");
          if (late === "a person's wake") yield* wake("tidewater-later");
          else {
            yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(forkEvent("outside-later"));
            yield* Fiber.join(yield* run());
          }
          const later = (yield* carryRows).at(-1)!;
          return {
            outside: {
              throwaway: outside.threadId.startsWith(forkPrefix),
              sent: outside.sent,
              reason: outside.reason,
            },
            later: { sent: later.sent, reason: later.reason, gapMs: later.gapMs },
          };
        }).pipe(
          Effect.provide(
            carryHarness(
              {
                prepare: fixture.prepare,
                settings: { avalonSessionFork: fork, ...OLD_RULE },
                toolOutputs: [{ tool: "memory_search", output: "Invented record key W-6" }],
                beforeTurn: ({ threadId }) => readCarryHook(threadId, sessions).pipe(Effect.asVoid),
              },
              undefined,
              undefined,
              Layer.succeed(AvalonSessionFileProbe, {
                present: () =>
                  broken ? Effect.die("fixture preparation broke") : Effect.succeed(true),
              }),
            ),
          ),
          provideDeterministicTestRuntime,
        );
      };
      return Effect.gen(function* () {
        const today = yield* road(false);
        const forked = yield* road(true);
        const all = JSON.stringify({ today, forked });
        assert.isFalse(today.outside.throwaway, all);
        assert.include(
          forked.outside,
          { throwaway: true, sent: "fresh", reason: "fork_prepare" },
          all,
        );
        // Today the outside read reset the chat, so the late wake sends the fresh briefing. Carrying
        // or copying the cold parent re-writes its old briefing and conversation instead.
        assert.strictEqual(forked.later.sent, today.later.sent, all);
      });
    },
  );

  // pass-xon-3 probe: the outside wake's request is refused before any frame (overloaded after
  // the CLI's own retries). Nothing read the parent's prefix after its own last turn, so its cache
  // ends an hour after that turn, whichever road the wake took.
  it.effect.each(["a person's wake", "an outside wake"] as const)(
    "%s after an outside wake refused before any frame costs no more than today",
    (late) => {
      const fixture = outsideFixture();
      const road = (fork: boolean) => {
        let sessions: AvalonSessionContext["Service"];
        let refused = false;
        return Effect.gen(function* () {
          const sql = yield* seedCarry;
          fixture.use(sql);
          sessions = yield* AvalonSessionContext;
          yield* wake("tidewater-first");
          yield* wake("tidewater-work");
          const [first, work] = yield* carryRows;
          // A small conversation: 3,000 tokens past the session's first request.
          yield* sql`UPDATE avalon_wakeups SET cache_measurement = '{"read":30000,"written":3000}'
            WHERE wakeup_id = ${first!.wakeupId}`;
          yield* sql`UPDATE avalon_wakeups SET context_tokens = 36000 WHERE wakeup_id = ${work!.wakeupId}`;
          yield* sql`UPDATE avalon_wakeups SET carry_json = json_set(carry_json, '$.missed', json('false'))
            WHERE kind = 'turn'`;
          // Warm: the outside wake copies on ON and runs on the parent today; its request is refused.
          yield* TestClock.adjust("50 minutes");
          refused = true;
          yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(forkEvent("outside-one"));
          yield* Fiber.await(yield* run());
          refused = false;
          const outside = (yield* carryRows).at(-1)!;
          yield* sql`UPDATE avalon_wakeups SET carry_json = json_set(carry_json, '$.missed', json('false'))
            WHERE kind = 'turn'`;
          // Past the hour since the parent's last request; the refused request read nothing.
          yield* TestClock.adjust("12 minutes");
          if (late === "a person's wake") yield* wake("tidewater-later");
          else {
            yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(forkEvent("outside-later"));
            yield* Fiber.join(yield* run());
          }
          const later = (yield* carryRows).at(-1)!;
          return {
            outside: {
              copy: outside.threadId.startsWith(forkPrefix),
              sent: outside.sent,
              status: outside.status,
              requested: outside.lastRequestAt !== null,
            },
            later: { sent: later.sent, reason: later.reason, gapMs: later.gapMs },
          };
        }).pipe(
          Effect.provide(
            harnessWith(
              {
                prepare: fixture.prepare,
                settings: { avalonSessionCarry: true, avalonSessionFork: fork, ...OLD_RULE },
                toolOutputs: [{ tool: "memory_search", output: "Invented record key W-6" }],
                beforeTurn: ({ threadId }) => readCarryHook(threadId, sessions).pipe(Effect.asVoid),
                get failed() {
                  return refused;
                },
              },
              carryServices(),
            ),
          ),
          provideDeterministicTestRuntime,
        );
      };
      return Effect.gen(function* () {
        const today = yield* road(false);
        const forked = yield* road(true);
        const all = JSON.stringify({ today, forked });
        assert.isFalse(today.outside.copy, all);
        assert.include(
          forked.outside,
          { copy: true, sent: "fork", status: "failed", requested: true },
          all,
        );
        // Today the outside wake resets the chat, so the late wake sends the fresh briefing, which
        // reads the shared opening. Carrying or copying the parent re-writes its whole history cold.
        assert.strictEqual(forked.later.sent, today.later.sent, all);
      });
    },
  );

  it.effect(
    "a cold parent's fresh start after a copy, under the old rule, carries no outside marks",
    () => {
      const fixture = outsideFixture();
      let sessions: AvalonSessionContext["Service"];
      return Effect.gen(function* () {
        const sql = yield* seedCarry;
        fixture.use(sql);
        sessions = yield* AvalonSessionContext;
        yield* wake("tidewater-first");
        yield* wake("tidewater-work");
        const [first, work] = yield* carryRows;
        yield* sql`UPDATE avalon_wakeups SET cache_measurement = '{"read":30000,"written":3000}'
          WHERE wakeup_id = ${first!.wakeupId}`;
        yield* sql`UPDATE avalon_wakeups SET context_tokens = 36000 WHERE wakeup_id = ${work!.wakeupId}`;
        yield* sql`UPDATE avalon_wakeups SET carry_json = json_set(carry_json, '$.missed', json('false'))
          WHERE kind = 'turn'`;
        yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(forkEvent("outside-one"));
        yield* Fiber.join(yield* run());
        const copy = (yield* carryRows).at(-1)!;
        assert.include(copy, { sent: "fork" });
        yield* sql`UPDATE avalon_wakeups SET carry_json = json_set(carry_json, '$.missed', json('false'))
          WHERE kind = 'turn'`;
        yield* TestClock.adjust("2 hours");
        yield* wake("tidewater-later");
        const later = (yield* carryRows).at(-1)!;
        assert.include(later, { sent: "fresh", reason: "copied_cold", threadId: work!.threadId });
        assert.isFalse(yield* outsideRead({ orgId, wakeupId: later.wakeupId }));
        assert.notOk(yield* outsideStamp({ orgId, wakeupId: later.wakeupId }));
        const sent = carriedSend(yield* carryProjection).text ?? "";
        assert.notInclude(sent, "SENTINEL-JUNIPER-7731");
        // A clean turn after it carries as usual.
        yield* sql`UPDATE avalon_wakeups SET carry_json = json_set(carry_json, '$.missed', json('false'))
          WHERE kind = 'turn'`;
        yield* wake("tidewater-again");
        assert.include((yield* carryRows).at(-1)!, { sent: "carried" });
      }).pipe(
        Effect.provide(
          carryHarness({
            prepare: fixture.prepare,
            toolOutputs: [{ tool: "memory_search", output: "Invented record key W-6" }],
            beforeTurn: ({ threadId }) => readCarryHook(threadId, sessions).pipe(Effect.asVoid),
            settings: OLD_RULE,
          }),
        ),
        provideDeterministicTestRuntime,
      );
    },
  );

  it.effect(
    "with copying off, rows an earlier copy left change no carry, compaction or text",
    () => {
      const fixture = outsideFixture();
      const road = (copyRows: boolean, context: number) => {
        let sessions: AvalonSessionContext["Service"];
        return Effect.gen(function* () {
          const sql = yield* seedCarry;
          fixture.use(sql);
          sessions = yield* AvalonSessionContext;
          yield* wake("tidewater-first");
          yield* wake("tidewater-work");
          const [first, work] = yield* carryRows;
          yield* sql`UPDATE avalon_wakeups SET cache_measurement = '{"read":30000,"written":3000}'
          WHERE wakeup_id = ${first!.wakeupId}`;
          yield* sql`UPDATE avalon_wakeups SET context_tokens = ${context}, cache_part = 'parent-part'
          WHERE wakeup_id = ${work!.wakeupId}`;
          yield* sql`UPDATE avalon_wakeups SET carry_json = json_set(carry_json, '$.missed', json('false'))
          WHERE kind = 'turn'`;
          const last = work!.lastRequestAt!;
          yield* sql`INSERT INTO avalon_cache_parts VALUES ('parent-part', ${orgId}, 'owner', ${agentId},
          ${selection.model}, ${last}, ${last})`;
          if (copyRows) {
            // What a copy made while the host had copying on: its thread and its sent turn.
            const at = last + 60_000;
            yield* sql`INSERT INTO avalon_agent_threads (thread_id, org_id, agent_id, chat_id, started_at, ended_at)
            VALUES (${`${STORED_ID.prefix}owner-fork:earlier`}, ${orgId}, ${agentId}, 'direct',
              ${DateTime.formatIso(DateTime.makeUnsafe(at))}, ${DateTime.formatIso(DateTime.makeUnsafe(at))})`;
            yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, model, started_at, ended_at,
              status, event_ids, kind, thread_id, last_request_at, carry_json)
            VALUES ('earlier-copy', ${orgId}, ${agentId}, ${selection.model}, ${at}, ${at}, 'completed',
              '[]', 'turn', ${`${STORED_ID.prefix}owner-fork:earlier`}, ${at},
              '{"sent":"fork","outsideAtBuild":true,"carriedFrom":"parent"}')`;
          }
          yield* TestClock.adjust("52 minutes");
          let requests = 0;
          yield* SessionCompaction.check({
            now: Clock.currentTimeMillis,
            settings: (yield* ServerSettings.ServerSettingsService).getSettings,
            roster: () => "a".repeat(64),
            request: Effect.fn("test.compact")(function* (_candidate, _session, stillDue) {
              assert.isTrue(yield* stillDue);
              requests++;
              return {
                status: "completed" as const,
                summary: "OFF-PARITY summary of the work.",
                usage: { read: 36000, written: 34, input: 5, output: 310, cost: 0.012 },
              };
            }),
          });
          yield* TestClock.adjust("2 hours");
          yield* wake("tidewater-later");
          const later = (yield* carryRows).at(-1)!;
          return {
            compactions: requests,
            later: { sent: later.sent, reason: later.reason, threadId: later.threadId },
            text: carriedSend(yield* carryProjection).text,
          };
        }).pipe(
          Effect.provide(
            carryHarness({
              prepare: fixture.prepare,
              settings: { avalonSessionFork: false, avalonSessionUpkeep: true },
              toolOutputs: [{ tool: "memory_search", output: "Invented record key W-6" }],
              beforeTurn: ({ threadId }) => readCarryHook(threadId, sessions).pipe(Effect.asVoid),
            }),
          ),
          provideDeterministicTestRuntime,
        );
      };
      return Effect.gen(function* () {
        // 13,000 conversation tokens are worth compacting; 3,000 are carried even when cold.
        for (const [context, compactions, sent] of [
          [46_000, 1, "fresh"],
          [36_000, 0, "carried"],
        ] as const) {
          const base = yield* road(false, context);
          assert.include(base, { compactions });
          assert.strictEqual(base.later.sent, sent);
          // The same state plus an earlier copy's rows: with the switch off, nothing X added reads them.
          assert.deepStrictEqual(yield* road(true, context), base);
        }
      });
    },
  );

  it.effect("a saved summary is kept when the outside wake fails before it is dispatched", () =>
    Effect.gen(function* () {
      const f = outsideFixture();
      let waiter: Deferred.Deferred<void> | undefined;
      let ctx: AvalonSessionContext["Service"];
      let reject = false;
      const context = Layer.effect(
        AvalonSessionContext,
        Effect.map(AvalonSessionContext, (s) => ({
          ...s,
          withMaintenance: <A, E, R>(thread: ThreadId, effect: Effect.Effect<A, E, R>) =>
            (waiter === undefined ? Effect.void : Deferred.succeed(waiter, undefined)).pipe(
              Effect.andThen(s.withMaintenance(thread, effect)),
            ),
        })),
      ).pipe(Layer.provide(AvalonSessionContext.layer), Layer.provide(presentFixtureSession));
      const offers: string[] = [];
      yield* Effect.gen(function* () {
        const sql = yield* seedCarry;
        f.use(sql);
        ctx = yield* AvalonSessionContext;
        yield* wake("first");
        yield* wake("work");
        const [first, work] = yield* carryRows;
        yield* sql`UPDATE avalon_wakeups SET cache_measurement = '{"read":30000,"written":3000}'
        WHERE wakeup_id = ${first!.wakeupId}`;
        yield* sql`UPDATE avalon_wakeups SET carry_json = json_set(carry_json, '$.missed', json('false'))
        WHERE kind = 'turn'`;
        yield* sql`INSERT INTO avalon_cache_parts SELECT 'review-part', org_id, 'owner', agent_id,
        model, last_request_at, last_request_at FROM avalon_wakeups WHERE wakeup_id = ${work!.wakeupId}`;
        yield* sql`UPDATE avalon_wakeups SET context_tokens = 46000, cache_part = 'review-part'
        WHERE wakeup_id = ${work!.wakeupId}`;
        yield* TestClock.adjust("52 minutes");
        const services = yield* Effect.context<
          AvalonEventQueue.AvalonEventQueue | WakeupRunner.WakeupRunner
        >();
        let joinOutside = Effect.void;
        let requests = 0;
        yield* SessionCompaction.check({
          now: Clock.currentTimeMillis,
          settings: (yield* ServerSettings.ServerSettingsService).getSettings,
          roster: () => "a".repeat(64),
          request: (_candidate, _prior, due) =>
            Effect.gen(function* () {
              assert.isTrue(yield* due);
              requests++;
              const queued = yield* Deferred.make<void>();
              waiter = queued;
              const outside = yield* Effect.gen(function* () {
                yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(forkEvent("outside-one"));
                return yield* run();
              }).pipe(Effect.provideContext(services), Effect.orDie);
              joinOutside = Fiber.await(outside).pipe(Effect.asVoid);
              yield* Deferred.await(queued);
              waiter = undefined;
              reject = true;
              return {
                status: "completed",
                summary: "REVIEW-ONCE stored work.",
                usage: { read: 46000, written: 34, input: 5, output: 310, cost: 0.012 },
              } as const;
            }),
        });
        yield* joinOutside;
        reject = false;
        const beforeNext = yield* sql`SELECT summary FROM avalon_session_seen`;
        const outside = (yield* carryRows).findLast((r) => r.threadId !== null)!;
        assert.strictEqual(requests, 1);
        assert.isTrue(outside.threadId.startsWith(forkPrefix));
        assert.isFalse(offers.some((s) => s.includes("REVIEW-ONCE")));
        // An abandoned preparation never offered the summary; the original clean parent can
        // retain it without retaining the failed outside request.
        assert.deepStrictEqual(beforeNext, [{ summary: "REVIEW-ONCE stored work." }]);
      }).pipe(
        Effect.provide(
          harnessWith(
            {
              prepare: f.prepare,
              settings: {
                avalonSessionCarry: true,
                avalonSessionFork: true,
                avalonSessionUpkeep: true,
              },
              toolOutputs: [{ tool: "memory_search", output: "invented work" }],
              prepareContent: (input) =>
                reject && input.text.includes("REVIEW-ONCE")
                  ? Effect.die("fixture failed before dispatch")
                  : Effect.succeed(input),
              beforeTurn: ({ threadId, message }) =>
                readCarryHook(threadId, ctx).pipe(
                  Effect.tap(() => Effect.sync(() => offers.push(message?.text ?? ""))),
                  Effect.asVoid,
                ),
            },
            Layer.mergeAll(
              context,
              Layer.succeed(AvalonBoot, "fixture-boot"),
              Layer.mock(AvalonAgentSessions)({
                recordToolList: () => {},
                lastToolList: () => "a".repeat(64),
              }),
              Layer.mock(AvalonWorkspace)({ recipes: () => Effect.succeed([]) }),
            ),
          ),
        ),
      );
    }).pipe(provideDeterministicTestRuntime),
  );

  it.effect(
    "a copy that never sent its request does not hold off compaction of the clean parent",
    () =>
      Effect.gen(function* () {
        const f = outsideFixture();
        let ctx: AvalonSessionContext["Service"];
        let reject = false;
        const offers: string[] = [];
        yield* Effect.gen(function* () {
          const sql = yield* seedCarry;
          f.use(sql);
          ctx = yield* AvalonSessionContext;
          yield* wake("first");
          yield* wake("work");
          const [first, work] = yield* carryRows;
          yield* sql`UPDATE avalon_wakeups SET cache_measurement = '{"read":30000,"written":3000}'
        WHERE wakeup_id = ${first!.wakeupId}`;
          yield* sql`UPDATE avalon_wakeups SET carry_json = json_set(carry_json, '$.missed', json('false'))
        WHERE kind = 'turn'`;
          yield* sql`INSERT INTO avalon_cache_parts SELECT 'review-part', org_id, 'owner', agent_id,
        model, last_request_at, last_request_at FROM avalon_wakeups WHERE wakeup_id = ${work!.wakeupId}`;
          yield* sql`UPDATE avalon_wakeups SET context_tokens = 46000, cache_part = 'review-part'
        WHERE wakeup_id = ${work!.wakeupId}`;
          reject = true;
          yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(forkEvent("outside-one"));
          yield* Fiber.await(yield* run());
          reject = false;
          const outside = (yield* carryRows).at(-1)!;
          assert.isTrue(outside.threadId.startsWith(forkPrefix));
          assert.include(outside, { status: "failed", sent: "fork", lastRequestAt: null });
          assert.lengthOf(offers, 2);
          yield* TestClock.adjust("51 minutes");
          let requests = 0;
          const input = {
            now: Clock.currentTimeMillis,
            settings: (yield* ServerSettings.ServerSettingsService).getSettings,
            roster: () => "a".repeat(64),
            request: (
              ...[_candidate, _prior, due]: Parameters<
                Parameters<typeof SessionCompaction.check>[0]["request"]
              >
            ) =>
              Effect.gen(function* () {
                assert.isTrue(yield* due);
                requests++;
                return { status: "completed", summary: "Clean work notes.", usage: null } as const;
              }),
          };
          yield* SessionCompaction.check(input);
          assert.strictEqual(requests, 1);
        }).pipe(
          Effect.provide(
            carryHarness({
              prepare: f.prepare,
              settings: { avalonSessionFork: true, avalonSessionUpkeep: true },
              toolOutputs: [{ tool: "memory_search", output: "invented work" }],
              prepareContent: (input) =>
                reject ? Effect.die("fixture failed before dispatch") : Effect.succeed(input),
              beforeTurn: ({ threadId, message }) =>
                readCarryHook(threadId, ctx).pipe(
                  Effect.tap(() => Effect.sync(() => offers.push(message?.text ?? ""))),
                  Effect.asVoid,
                ),
            }),
          ),
        );
      }).pipe(provideDeterministicTestRuntime),
  );

  it.effect("a saved summary is kept when the throwaway's provider fails to start", () =>
    Effect.gen(function* () {
      const f = outsideFixture();
      let waiter: Deferred.Deferred<void> | undefined;
      let ctx: AvalonSessionContext["Service"];
      let reject = false;
      const context = Layer.effect(
        AvalonSessionContext,
        Effect.map(AvalonSessionContext, (s) => ({
          ...s,
          withMaintenance: <A, E, R>(thread: ThreadId, effect: Effect.Effect<A, E, R>) =>
            (waiter === undefined ? Effect.void : Deferred.succeed(waiter, undefined)).pipe(
              Effect.andThen(s.withMaintenance(thread, effect)),
            ),
        })),
      ).pipe(Layer.provide(AvalonSessionContext.layer), Layer.provide(presentFixtureSession));
      const offers: string[] = [];
      yield* Effect.gen(function* () {
        const sql = yield* seedCarry;
        f.use(sql);
        ctx = yield* AvalonSessionContext;
        yield* wake("first");
        yield* wake("work");
        const [first, work] = yield* carryRows;
        yield* sql`UPDATE avalon_wakeups SET cache_measurement = '{"read":30000,"written":3000}'
        WHERE wakeup_id = ${first!.wakeupId}`;
        yield* sql`UPDATE avalon_wakeups SET carry_json = json_set(carry_json, '$.missed', json('false'))
        WHERE kind = 'turn'`;
        yield* sql`INSERT INTO avalon_cache_parts SELECT 'review-part', org_id, 'owner', agent_id,
        model, last_request_at, last_request_at FROM avalon_wakeups WHERE wakeup_id = ${work!.wakeupId}`;
        yield* sql`UPDATE avalon_wakeups SET context_tokens = 46000, cache_part = 'review-part'
        WHERE wakeup_id = ${work!.wakeupId}`;
        yield* TestClock.adjust("52 minutes");
        const services = yield* Effect.context<
          AvalonEventQueue.AvalonEventQueue | WakeupRunner.WakeupRunner
        >();
        let joinOutside = Effect.void;
        let requests = 0;
        yield* SessionCompaction.check({
          now: Clock.currentTimeMillis,
          settings: (yield* ServerSettings.ServerSettingsService).getSettings,
          roster: () => "a".repeat(64),
          request: (_candidate, _prior, due) =>
            Effect.gen(function* () {
              assert.isTrue(yield* due);
              requests++;
              const queued = yield* Deferred.make<void>();
              waiter = queued;
              const outside = yield* Effect.gen(function* () {
                yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(forkEvent("outside-one"));
                return yield* run();
              }).pipe(Effect.provideContext(services), Effect.orDie);
              joinOutside = Fiber.await(outside).pipe(Effect.asVoid);
              yield* Deferred.await(queued);
              waiter = undefined;
              reject = true;
              return {
                status: "completed",
                summary: "REVIEW-ONCE stored work.",
                usage: { read: 46000, written: 34, input: 5, output: 310, cost: 0.012 },
              } as const;
            }),
        });
        yield* joinOutside;
        reject = false;
        const beforeNext = yield* sql`SELECT summary FROM avalon_session_seen`;
        const outside = (yield* carryRows).findLast((r) => r.threadId !== null)!;
        assert.strictEqual(requests, 1);
        assert.isTrue(outside.threadId.startsWith(forkPrefix));
        // The provider never started: no request, so nothing was offered and no request time.
        assert.include(outside, { status: "failed", lastRequestAt: null });
        assert.isFalse(offers.some((s) => s.includes("REVIEW-ONCE")));
        assert.deepStrictEqual(beforeNext, [{ summary: "REVIEW-ONCE stored work." }]);
      }).pipe(
        Effect.provide(
          harnessWith(
            {
              prepare: f.prepare,
              settings: {
                avalonSessionCarry: true,
                avalonSessionFork: true,
                avalonSessionUpkeep: true,
              },
              toolOutputs: [{ tool: "memory_search", output: "invented work" }],
              beforeTurn: (input) =>
                Effect.gen(function* () {
                  if (reject && input.threadId.startsWith(forkPrefix))
                    return yield* new ProviderAdapterTurnStartError({
                      cause: "fixture startup failure",
                      driver: ProviderDriverKind.make("claudeAgent"),
                      runId: input.runId,
                      threadId: input.threadId,
                      providerThreadId: input.providerThread.id,
                    });
                  yield* readCarryHook(input.threadId, ctx);
                  offers.push(input.message?.text ?? "");
                }),
            },
            Layer.mergeAll(
              context,
              Layer.succeed(AvalonBoot, "fixture-boot"),
              Layer.mock(AvalonAgentSessions)({
                recordToolList: () => {},
                lastToolList: () => "a".repeat(64),
              }),
              Layer.mock(AvalonWorkspace)({ recipes: () => Effect.succeed([]) }),
            ),
          ),
        ),
      );
    }).pipe(provideDeterministicTestRuntime),
  );

  it.effect.each(["a miss, then a failed miss", "two failed misses"] as const)(
    "a copy that sent its request and then failed still counts its miss (%s)",
    (scenario) => {
      const fixture = outsideFixture();
      let context: AvalonSessionContext["Service"];
      let firstRead = 0;
      let failing = false;
      return Effect.gen(function* () {
        const sql = yield* seedCarry;
        context = yield* AvalonSessionContext;
        fixture.use(sql);
        yield* wake("clean");
        const [clean] = yield* carryRows;
        yield* sql`UPDATE avalon_wakeups SET context_tokens = 1000 WHERE wakeup_id = ${clean!.wakeupId}`;
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        const outside = Effect.fn("test.outside")(function* (id: string) {
          yield* queue.enqueue(forkEvent(id));
          yield* Fiber.await(yield* run());
          return (yield* carryRows).at(-1)!;
        });
        const failedMiss = Effect.fn("test.failedMiss")(function* (id: string) {
          failing = true;
          const row = yield* outside(id);
          failing = false;
          // Its request went out and read nothing of the parent: a miss, then the turn failed.
          assert.include(row, { sent: "fork", status: "failed" });
          assert.isNotNull(row.lastRequestAt);
          return row;
        });
        if (scenario === "a miss, then a failed miss") {
          assert.include(yield* outside("miss-one"), { sent: "fork", missed: 1 });
          assert.include(yield* failedMiss("failed-miss"), { missed: 1 });
        } else {
          yield* failedMiss("failed-miss-one");
          yield* failedMiss("failed-miss-two");
        }
        firstRead = 1000;
        const next = yield* outside("probe");
        // Every copy here sent a request that missed: copying pauses, as after two misses.
        assert.include(next, { sent: "carried", threadId: clean!.threadId, outsideAtBuild: 1 });
      }).pipe(
        Effect.provide(
          harnessWith(
            {
              prepare: fixture.prepare,
              settings: { avalonSessionCarry: true, avalonSessionFork: true },
              beforeTurn: ({ threadId }) => readCarryHook(threadId, context).pipe(Effect.asVoid),
              get failed() {
                return failing;
              },
            },
            Layer.merge(
              carryServices(),
              Layer.effect(
                AvalonCacheSessions,
                AvalonCacheSessions.pipe(
                  Effect.map((cache) => ({
                    ...cache,
                    recordTurn: ({ threadId }) =>
                      Effect.succeed(threadId.startsWith(forkPrefix) ? firstRead : undefined),
                  })),
                ),
              ).pipe(Layer.provide(AvalonCacheSessions.layer)),
            ),
          ),
        ),
        provideDeterministicTestRuntime,
      );
    },
  );

  it.effect.each([
    "a miss, then an unmeasured failed copy",
    "two unmeasured failed copies",
  ] as const)(
    "a sent copy with no measured read that then failed counts as a miss (%s)",
    (scenario) => {
      const fixture = outsideFixture();
      let context: AvalonSessionContext["Service"];
      let firstRead: number | undefined = 0;
      let failing = false;
      return Effect.gen(function* () {
        const sql = yield* seedCarry;
        context = yield* AvalonSessionContext;
        fixture.use(sql);
        yield* wake("clean");
        const [clean] = yield* carryRows;
        yield* sql`UPDATE avalon_wakeups SET context_tokens = 1000 WHERE wakeup_id = ${clean!.wakeupId}`;
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        const outside = Effect.fn("test.outside")(function* (id: string) {
          yield* queue.enqueue(forkEvent(id));
          yield* Fiber.await(yield* run());
          return (yield* carryRows).at(-1)!;
        });
        const unmeasured = Effect.fn("test.unmeasured")(function* (id: string) {
          failing = true;
          firstRead = undefined;
          const row = yield* outside(id);
          failing = false;
          firstRead = 0;
          assert.include(row, { sent: "fork", status: "failed" });
          assert.isNotNull(row.lastRequestAt);
          return row;
        });
        if (scenario === "a miss, then an unmeasured failed copy")
          assert.include(yield* outside("miss-one"), { sent: "fork", missed: 1 });
        else assert.include(yield* unmeasured("unmeasured-zero"), { missed: 1 });
        // Sent and never measured, then failed: it may have written the whole history, so it is
        // a miss, never a hit.
        assert.include(yield* unmeasured("unmeasured-one"), { missed: 1 });
        firstRead = 1000;
        const next = yield* outside("probe");
        // Two misses in a row: copying pauses.
        assert.include(next, { sent: "carried", threadId: clean!.threadId, outsideAtBuild: 1 });
      }).pipe(
        Effect.provide(
          harnessWith(
            {
              prepare: fixture.prepare,
              settings: { avalonSessionCarry: true, avalonSessionFork: true },
              beforeTurn: ({ threadId }) => readCarryHook(threadId, context).pipe(Effect.asVoid),
              get failed() {
                return failing;
              },
            },
            Layer.merge(
              carryServices(),
              Layer.effect(
                AvalonCacheSessions,
                AvalonCacheSessions.pipe(
                  Effect.map((cache) => ({
                    ...cache,
                    recordTurn: ({ threadId }) =>
                      Effect.succeed(threadId.startsWith(forkPrefix) ? firstRead : undefined),
                  })),
                ),
              ).pipe(Layer.provide(AvalonCacheSessions.layer)),
            ),
          ),
        ),
        provideDeterministicTestRuntime,
      );
    },
  );

  it.effect("a copy that sent nothing does not break the fork miss streak", () => {
    const fixture = outsideFixture();
    let context: AvalonSessionContext["Service"];
    let firstRead = 0;
    let reject = false;
    return Effect.gen(function* () {
      const sql = yield* seedCarry;
      context = yield* AvalonSessionContext;
      fixture.use(sql);
      yield* wake("clean");
      const [clean] = yield* carryRows;
      yield* sql`UPDATE avalon_wakeups SET context_tokens = 1000 WHERE wakeup_id = ${clean!.wakeupId}`;
      const queue = yield* AvalonEventQueue.AvalonEventQueue;
      const outside = Effect.fn("test.outside")(function* (id: string) {
        yield* queue.enqueue(forkEvent(id));
        yield* Fiber.await(yield* run());
        return (yield* carryRows).at(-1)!;
      });
      assert.include(yield* outside("miss-one"), { sent: "fork", missed: 1 });
      reject = true;
      // Failed before dispatch: a copy row with no request, neither a hit nor a miss.
      assert.include(yield* outside("never-sent"), {
        sent: "fork",
        status: "failed",
        lastRequestAt: null,
      });
      reject = false;
      assert.include(yield* outside("miss-two"), { sent: "fork", missed: 1 });
      firstRead = 1000;
      const next = yield* outside("probe");
      // Two recorded misses and no hit between them: paused, the wake takes today's road.
      assert.include(next, { sent: "carried", threadId: clean!.threadId, outsideAtBuild: 1 });
    }).pipe(
      Effect.provide(
        harnessWith(
          {
            prepare: fixture.prepare,
            settings: { avalonSessionCarry: true, avalonSessionFork: true },
            prepareContent: (input) =>
              reject ? Effect.die("fixture failed before dispatch") : Effect.succeed(input),
            beforeTurn: ({ threadId }) => readCarryHook(threadId, context).pipe(Effect.asVoid),
          },
          Layer.merge(
            carryServices(),
            Layer.effect(
              AvalonCacheSessions,
              AvalonCacheSessions.pipe(
                Effect.map((cache) => ({
                  ...cache,
                  recordTurn: ({ threadId }) =>
                    Effect.succeed(threadId.startsWith(forkPrefix) ? firstRead : undefined),
                })),
              ),
            ).pipe(Layer.provide(AvalonCacheSessions.layer)),
          ),
        ),
      ),
      provideDeterministicTestRuntime,
    );
  });

  it.effect.each([
    ["was answered", "answered"],
    ["was refused before any frame", "refused"],
    ["failed before sending", "unsent"],
  ] as const)(
    "a copy that %s moves its parent's keep-warm clock as today's wake would, or not at all",
    ([, outcome]) => {
      const fixture = outsideFixture();
      let reject = false;
      let refused = false;
      return Effect.gen(function* () {
        const sql = yield* seedCarry;
        fixture.use(sql);
        yield* wake("clean");
        const [clean] = yield* carryRows;
        const at = clean!.lastRequestAt!;
        yield* sql`UPDATE avalon_wakeups SET context_tokens = 1000, cache_part = 'parent-part'
          WHERE wakeup_id = ${clean!.wakeupId}`;
        yield* sql`INSERT INTO avalon_cache_parts VALUES ('parent-part', ${orgId}, 'owner', ${agentId},
          ${selection.model}, ${at}, ${at})`;
        yield* TestClock.adjust("10 minutes");
        reject = outcome === "unsent";
        refused = outcome === "refused";
        yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(forkEvent("outside"));
        yield* Fiber.await(yield* run());
        reject = false;
        refused = false;
        const copy = (yield* carryRows).at(-1)!;
        assert.include(copy, { sent: "fork" });
        assert.strictEqual(copy.lastRequestAt === null, outcome === "unsent");
        // Today the same wake runs on the parent and is recorded on its part once answered; a copy
        // sends the same opening, so an answered one does too. Any other moves nothing.
        const read = outcome === "answered";
        assert.deepStrictEqual(
          yield* sql`SELECT cache_part, json_extract(carry_json, '$.forkRead') AS "forkRead"
            FROM avalon_wakeups WHERE wakeup_id = ${copy.wakeupId}`,
          [{ cache_part: read ? "parent-part" : null, forkRead: read ? 900 : null }],
        );
        const moved = read ? copy.lastRequestAt : at;
        assert.deepStrictEqual(
          yield* sql`SELECT last_turn_at, last_request_at FROM avalon_cache_parts`,
          [{ last_turn_at: moved, last_request_at: moved }],
        );
      }).pipe(
        Effect.provide(
          harnessWith(
            {
              prepare: fixture.prepare,
              settings: { avalonSessionCarry: true, avalonSessionFork: true },
              prepareContent: (input) =>
                reject ? Effect.die("fixture failed before dispatch") : Effect.succeed(input),
              get failed() {
                return refused;
              },
            },
            Layer.merge(
              carryServices(),
              Layer.effect(
                AvalonCacheSessions,
                AvalonCacheSessions.pipe(
                  Effect.map((cache) => ({
                    ...cache,
                    // The provider measures a copy's first read only when a frame came back.
                    recordTurn: ({ threadId }) =>
                      Effect.succeed(threadId.startsWith(forkPrefix) && !refused ? 900 : undefined),
                  })),
                ),
              ).pipe(Layer.provide(AvalonCacheSessions.layer)),
            ),
          ),
        ),
        provideDeterministicTestRuntime,
      );
    },
  );

  it.effect(
    "with the host's own defaults, an outside wake runs on a copy of the clean chat",
    () => {
      const fixture = outsideFixture();
      return Effect.gen(function* () {
        const sql = yield* seedCarry;
        fixture.use(sql);
        yield* wake("clean");
        const [clean] = yield* carryRows;
        yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(forkEvent("outside"));
        yield* Fiber.join(yield* run());
        // Copying is on by default: live captures showed every copy reading its parent's cache.
        const copy = (yield* carryRows).at(-1)!;
        assert.include(copy, { sent: "fork", carriedFrom: clean!.threadId });
        assert.isTrue(copy.threadId.startsWith(forkPrefix));
      }).pipe(
        Effect.provide(
          harnessWith(
            { prepare: fixture.prepare, settings: { avalonSessionCarry: true } },
            carryServices(),
          ),
        ),
        provideDeterministicTestRuntime,
      );
    },
  );

  it.effect.each([false, true])(
    "a same-chat compaction summary survives an outside wake (fork %s)",
    (enabled) => {
      const fixture = outsideFixture();
      return Effect.gen(function* () {
        const sql = yield* seedCarry;
        fixture.use(sql);
        yield* wake("clean-with-summary");
        const [clean] = yield* carryRows;
        yield* sql`UPDATE avalon_session_seen SET summary = 'Invented safe same-chat summary', summary_at = 1`;
        yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(
          forkEvent("outside-after-summary"),
        );
        yield* Fiber.join(yield* run());
        const turn = (yield* carryRows).at(-1)!;
        // A chat holding a summary takes today's road either way: the summary goes once.
        assert.include(turn, { sent: "fresh", reason: "summary", threadId: clean!.threadId });
        assert.include(carriedSend(yield* carryProjection).text, "Invented safe same-chat summary");
      }).pipe(
        Effect.provide(
          carryHarness({ prepare: fixture.prepare, settings: { avalonSessionFork: enabled } }),
        ),
        provideDeterministicTestRuntime,
      );
    },
  );

  it.effect("an unlaunched inherited-mark wake forks", () => {
    const fixture = outsideFixture();
    return Effect.gen(function* () {
      const sql = yield* seedCarry;
      fixture.use(sql);
      yield* wake("clean");
      const [clean] = yield* carryRows;
      const parent = yield* carryProjection;
      const queue = yield* AvalonEventQueue.AvalonEventQueue;
      yield* queue.enqueue({
        ...event("inherited-task"),
        _tag: "task.finished",
        threadId: clean!.threadId,
        messageId: MessageId.make("notice-not-dispatched"),
        taskIds: [NodeId.make("dispatch-task")],
        chatId: AvalonChatId.make("direct"),
        askedIn: [clean!.wakeupId],
      });
      yield* sql`INSERT INTO avalon_event_outside (org_id, event_id, outside_from) VALUES
        (${orgId}, 'inherited-task', 'github')`;
      yield* Fiber.join(yield* run());
      const last = (yield* carryRows).at(-1)!;
      assert.include(last, { sent: "fork", outsideAtBuild: 1, carriedFrom: clean!.threadId });
      assert.isTrue(last.threadId.startsWith(forkPrefix));
      const threads = yield* ThreadManagement.ThreadManagementService;
      // The parent's own first run may get its checkpoint from T3's effect worker meanwhile.
      const runs = (projection: typeof parent) =>
        projection.runs.map(({ checkpointId: _checkpointId, ...run }) => run);
      assert.deepEqual(runs(yield* threads.getThreadProjection(clean!.threadId)), runs(parent));
    }).pipe(
      Effect.provide(carryHarness({ prepare: fixture.prepare })),
      provideDeterministicTestRuntime,
    );
  });

  it.effect.each([
    ["outside", "github", "fork"],
    ["company", undefined, "carried"],
  ] as const)(
    "the answer to an %s ask wakes its home chat on the matching session",
    ([, stamp, sent]) => {
      const fixture = outsideFixture();
      return Effect.gen(function* () {
        const sql = yield* seedCarry;
        fixture.use(sql);
        yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, agent_id, role, joined_at)
          VALUES ('direct-lead', ${orgId}, 'direct', 'agent', ${agentId}, 'member', '2026-11-26')`;
        yield* wake("clean");
        const [clean] = yield* carryRows;
        const cleanKey = { orgId, agentId, threadId: clean!.threadId };
        const cleanSeen = yield* (yield* AvalonSessionContext).previous(cleanKey);
        yield* sql`INSERT INTO avalon_asks (org_id, ask_id, serial, agent_id, asker_chat_id, person_id,
          recipient, chat_id, widget_id, request_key, about_json, question, due_at, expires_at,
          asked_at, agent_name, person_name, chat_name, buttons_json, protected, ending, ended_at)
          VALUES (${orgId}, 'ASK-1', 1, ${agentId}, 'direct', 'owner', 'person', 'direct',
            'ask-card', 'ask-key', '[]', 'Invented question?', 1, 2, 0, 'Lead', 'Rhea', 'Rhea',
            '[]', 0, 'answered', 0)`;
        // As `AvalonAsks.outbox` publishes it: the ask's stamp rides on the answer event.
        const eventId = `${orgId}:ask:ASK-1:answered`;
        if (stamp !== undefined)
          yield* sql`INSERT INTO avalon_event_outside (org_id, event_id, outside_from)
            VALUES (${orgId}, ${eventId}, ${stamp})`;
        yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue({
          ...event(eventId),
          _tag: "deferral.due",
          dedupeKey: "ask:ASK-1:answered",
          chatId: AvalonChatId.make("direct"),
          subject: { type: "ask", askId: AvalonAskId.make("ASK-1"), ending: "answered" },
          lateByMs: 0,
        });
        yield* Fiber.join(yield* run());
        const answer = (yield* carryRows).at(-1)!;
        assert.strictEqual(answer.status, "completed");
        assert.include(answer, { sent, outsideAtBuild: stamp === undefined ? 0 : 1 });
        assert.strictEqual(answer.threadId.startsWith(forkPrefix), stamp !== undefined);
        if (stamp === undefined) {
          assert.strictEqual(answer.threadId, clean!.threadId);
          return;
        }
        assert.include(answer, { carriedFrom: clean!.threadId });
        assert.deepEqual(yield* (yield* AvalonSessionContext).previous(cleanKey), cleanSeen);
        yield* wake("after-answer");
        const after = (yield* carryRows).at(-1)!;
        assert.include(after, { sent: "carried", threadId: clean!.threadId });
        assert.isFalse(yield* outsideRead({ orgId, wakeupId: after.wakeupId }));
      }).pipe(
        Effect.provide(carryHarness({ prepare: fixture.prepare })),
        provideDeterministicTestRuntime,
      );
    },
  );

  it.effect(
    "a fork of a compacted clean session is sent the full prompt its refill would get",
    () => {
      const fixture = outsideFixture();
      return Effect.gen(function* () {
        const sql = yield* seedCarry;
        fixture.use(sql);
        yield* wake("compacted");
        const [clean] = yield* carryRows;
        assert.strictEqual(clean?.compacted, 1);
        yield* harborviewChanged();
        yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(forkEvent("outside"));
        yield* Fiber.join(yield* run());
        const fork = (yield* carryRows).at(-1)!;
        assert.isTrue(fork.threadId.startsWith(forkPrefix));
        assert.include(fork, { sent: "fork", carriedFrom: clean!.threadId });
        const { text } = carriedSend(yield* carryProjection);
        assert.match(text!, /^Wake up\n\n/);
        assert.include(text, "Harborview Cold Storage");
        assert.notInclude(text, "This turn continues your session");
      }).pipe(
        Effect.provide(carryHarness({ prepare: fixture.prepare, compactsOn: 1 })),
        provideDeterministicTestRuntime,
      );
    },
  );

  it.effect.each([
    ["carries the owner's next message, its own stamp clean", false],
    ["starts it fresh under the host's old rule", true],
  ] as const)("after a wake marked only mid-turn, the next one %s", ([, oldRule]) => {
    const fixture = outsideFixture();
    let mark = Effect.void;
    let context: AvalonSessionContext["Service"];
    return Effect.gen(function* () {
      context = yield* AvalonSessionContext;
      const sql = yield* seedCarry;
      fixture.use(sql);
      yield* wake("clean");
      const [clean] = yield* carryRows;
      mark = Effect.gen(function* () {
        const [live] = yield* sql<{ wakeupId: AvalonWakeupId }>`SELECT wakeup_id AS "wakeupId"
          FROM avalon_wakeups WHERE status = 'running'`;
        yield* markOutside({ orgId, wakeupId: live!.wakeupId }, "file");
      }).pipe(Effect.provideService(SqlClient.SqlClient, sql), Effect.orDie);
      yield* wake("mid-turn");
      mark = Effect.void;
      const [, read] = yield* carryRows;
      assert.include(read, { sent: "carried", threadId: clean!.threadId, outsideAtBuild: 0 });
      assert.isTrue(yield* outsideRead({ orgId, wakeupId: read!.wakeupId }));
      yield* wake("after-mid-turn");
      const after = (yield* carryRows).at(-1)!;
      if (oldRule) {
        assert.include(after, {
          sent: "fresh",
          reason: "marked",
          threadId: clean!.threadId,
          markSource: "earlier_outside_mid_turn",
        });
        return;
      }
      assert.include(after, {
        sent: "carried",
        reason: null,
        threadId: clean!.threadId,
        markSource: null,
        outsideAtBuild: 0,
      });
      const turn = { orgId, agentId, wakeupId: after.wakeupId };
      assert.isUndefined(yield* outsideStamp(turn));
      // Cloning a repo, refused after outside text, stays free on the turn that read none.
      assert.isTrue(yield* outsideToolAllowed(turn, "t3_project_clone", {}));
      assert.isFalse(
        yield* outsideToolAllowed({ ...turn, wakeupId: read!.wakeupId }, "t3_project_clone", {}),
      );
    }).pipe(
      Effect.provide(
        carryHarness({
          prepare: fixture.prepare,
          onTurn: () => mark,
          beforeTurn: ({ threadId }) => readCarryHook(threadId, context).pipe(Effect.asVoid),
          settings: { avalonSessionOutsideEndsCarry: oldRule },
        }),
      ),
      provideDeterministicTestRuntime,
    );
  });

  it.effect.each(["mixed", "co-owner", "room", "confined"] as const)(
    "an outside wake on the %s road never forks",
    (lane) => {
      const fixture = outsideFixture();
      return Effect.gen(function* () {
        const sql = yield* seedCarryRoom;
        fixture.use(sql);
        yield* wake("clean");
        const [clean] = yield* carryRows;
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        if (lane === "confined") {
          yield* sql`INSERT INTO avalon_bill_reads (org_id, sha256, attachment_id, chat_id, message_id,
            name, file_type, mime_type, size_bytes, batch_id, position, agent_id, card_chat_id,
            widget_id, added_by_person_id, added_at, state, event_id, reads)
          VALUES (${orgId}, ${"a".repeat(64)}, ${`${STORED_ID.attachmentDash}00000000-0000-4000-8000-000000000001`},
            'direct', 'bills:fixture', 'IMG_0001.png', 'image', 'image/png', 68, 'fixture', 0, ${agentId},
            'direct', 'bills:fixture', 'owner', 0, 'reading', 'outside', 1)`;
          yield* queue.enqueue({
            ...event("outside"),
            _tag: "bills.read",
            chatId: AvalonChatId.make("direct"),
            batchId: "fixture",
            bills: ["a".repeat(64)],
          });
        } else {
          if (lane === "co-owner")
            yield* sql`UPDATE avalon_people SET access = 'co_owner' WHERE person_id = 'zoya'`;
          const ask = yield* ownerSays("outside", lane === "mixed" ? "direct" : "room");
          if (ask._tag !== "chat.message") throw new Error("Expected a chat event");
          yield* queue.enqueue(
            lane === "mixed"
              ? { ...ask, origin: { agentId, chatId: AvalonChatId.make("room") } }
              : ask,
          );
        }
        yield* sql`INSERT INTO avalon_event_outside (org_id, event_id, outside_from) VALUES (${orgId}, 'outside', 'github')`;
        yield* Fiber.join(yield* run());
        const last = (yield* carryRows).at(-1)!;
        assert.include(last, { outsideAtBuild: 1, sent: "fresh" });
        assert.isFalse(last.threadId.startsWith(forkPrefix));
        if (lane === "confined") assert.isTrue(last.threadId.startsWith(BILLS_THREAD_PREFIX));
        assert.notEqual(last.threadId, clean!.threadId);
        assert.isFalse(yield* outsideRead({ orgId, wakeupId: clean!.wakeupId }));
      }).pipe(
        Effect.provide(carryHarness({ prepare: fixture.prepare })),
        provideDeterministicTestRuntime,
      );
    },
  );

  it.effect.each([
    [499, 1],
    [500, 0],
  ] as const)(
    "a fork's first request reading %d of 1,000 parent tokens has missed=%d",
    ([firstRead, missed]) => {
      const fixture = outsideFixture();
      let context: AvalonSessionContext["Service"];
      return Effect.gen(function* () {
        const sql = yield* seedCarry;
        fixture.use(sql);
        context = yield* AvalonSessionContext;
        yield* wake("clean");
        const [clean] = yield* carryRows;
        yield* sql`UPDATE avalon_wakeups SET context_tokens = 1000 WHERE wakeup_id = ${clean!.wakeupId}`;
        yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(forkEvent("outside"));
        yield* Fiber.join(yield* run());
        assert.include((yield* carryRows).at(-1), { sent: "fork", missed });
        yield* wake("clean-next");
        assert.include((yield* carryRows).at(-1), { sent: "carried", threadId: clean!.threadId });
      }).pipe(
        Effect.provide(
          harnessWith(
            {
              prepare: fixture.prepare,
              settings: { avalonSessionCarry: true, avalonSessionFork: true },
              beforeTurn: ({ threadId }) => readCarryHook(threadId, context).pipe(Effect.asVoid),
            },
            Layer.merge(
              carryServices(),
              Layer.effect(
                AvalonCacheSessions,
                AvalonCacheSessions.pipe(
                  Effect.map((cache) => ({
                    ...cache,
                    recordTurn: ({ threadId }) =>
                      Effect.succeed(threadId.startsWith(forkPrefix) ? firstRead : undefined),
                  })),
                ),
              ).pipe(Layer.provide(AvalonCacheSessions.layer)),
            ),
          ),
        ),
        provideDeterministicTestRuntime,
      );
    },
  );

  it.effect.each(["two misses", "hit between misses", "24 hours later", "another agent"] as const)(
    "limits the fork miss streak: %s",
    (scenario) => {
      const fixture = outsideFixture();
      let context: AvalonSessionContext["Service"];
      let firstRead = 0;
      return Effect.gen(function* () {
        const sql = yield* seedCarry;
        context = yield* AvalonSessionContext;
        fixture.use(sql);
        yield* wake("clean");
        const [clean] = yield* carryRows;
        yield* sql`UPDATE avalon_wakeups SET context_tokens = 1000 WHERE wakeup_id = ${clean!.wakeupId}`;
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        const outside = Effect.fn("test.outside")(function* (id: string) {
          yield* queue.enqueue(forkEvent(id));
          yield* Fiber.join(yield* run());
          return (yield* carryRows).at(-1)!;
        });
        assert.include(yield* outside("miss-one"), { sent: "fork", missed: 1 });
        if (scenario === "hit between misses") {
          firstRead = 1000;
          assert.include(yield* outside("hit"), { sent: "fork", missed: 0 });
          firstRead = 0;
        }
        if (scenario !== "another agent")
          assert.include(yield* outside("miss-two"), { sent: "fork", missed: 1 });
        if (scenario === "another agent") {
          // History belongs to an agent, not to the shared host or company.
          yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
            VALUES ('another-agent', ${orgId}, 'Another lead', 'lead', 'owner', '2026-11-26')`;
          yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level_since, models_json, worker_projects_json, owner_chat_id)
            SELECT 'another-agent', org_id, 'Another lead', 0, models_json, '[]', owner_chat_id
            FROM avalon_leads WHERE agent_id = ${agentId}`;
          yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, model, started_at, status, event_ids, carry_json)
            SELECT 'another-' || n || '-' || wakeup_id, org_id, 'another-agent', model, started_at, status, '[]', carry_json
            FROM avalon_wakeups CROSS JOIN (SELECT 1 AS n UNION ALL SELECT 2)
            WHERE org_id = ${orgId} AND agent_id = ${agentId} AND json_extract(carry_json, '$.sent') = 'fork'`;
        }
        const shouldPause = scenario === "two misses";
        if (scenario === "24 hours later") {
          yield* TestClock.adjust("24 hours");
          // Only the streak's clock is under test: the clean session reads warm again, as if
          // read a minute ago, so a cold parent's fresh start doesn't stand in for the pause.
          const at = yield* Clock.currentTimeMillis;
          yield* sql`UPDATE avalon_wakeups SET last_request_at = ${at - 60_000},
            last_request_avalon_at = ${at - 60_000} WHERE wakeup_id = ${clean!.wakeupId}`;
        }
        firstRead = 1000;
        const next = yield* outside("probe");
        if (shouldPause) {
          // Paused, the wake carries on the chat's own session, and so does the next turn.
          assert.include(next, { sent: "carried", threadId: clean!.threadId, outsideAtBuild: 1 });
          yield* wake("clean-next");
          const after = (yield* carryRows).at(-1)!;
          assert.include(after, { sent: "carried", reason: null, threadId: clean!.threadId });
          assert.isFalse(yield* outsideRead({ orgId, wakeupId: after.wakeupId }));
          return;
        }
        assert.include(next, { sent: "fork", missed: 0 });
        assert.isTrue(next.threadId.startsWith(forkPrefix));
        if (scenario === "24 hours later") {
          firstRead = 0;
          assert.include(yield* outside("after-probe"), { sent: "fork", missed: 1 });
        }
        yield* wake("clean-next");
        assert.include((yield* carryRows).at(-1), { sent: "carried", threadId: clean!.threadId });
      }).pipe(
        Effect.provide(
          harnessWith(
            {
              prepare: fixture.prepare,
              settings: { avalonSessionCarry: true, avalonSessionFork: true },
              beforeTurn: ({ threadId }) => readCarryHook(threadId, context).pipe(Effect.asVoid),
            },
            Layer.merge(
              carryServices(),
              Layer.effect(
                AvalonCacheSessions,
                AvalonCacheSessions.pipe(
                  Effect.map((cache) => ({
                    ...cache,
                    recordTurn: ({ threadId }) =>
                      Effect.succeed(threadId.startsWith(forkPrefix) ? firstRead : undefined),
                  })),
                ),
              ).pipe(Layer.provide(AvalonCacheSessions.layer)),
            ),
          ),
        ),
        provideDeterministicTestRuntime,
      );
    },
  );

  it.effect("a fork preparation defect sends the whole wake on a fresh disposable thread", () => {
    const fixture = outsideFixture();
    let broken = false;
    return Effect.gen(function* () {
      const sql = yield* seedCarry;
      fixture.use(sql);
      yield* wake("clean");
      const [clean] = yield* carryRows;
      const parent = yield* sql`SELECT * FROM avalon_session_seen`;
      broken = true;
      yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(forkEvent("outside"));
      yield* Fiber.await(yield* run());
      const next = (yield* carryRows).at(-1)!;
      assert.include(next, {
        sent: "fresh",
        reason: "fork_prepare",
        throwaway: 1,
        status: "completed",
      });
      assert.isTrue(next.threadId.startsWith(forkPrefix));
      assert.strictEqual(carriedSend(yield* carryProjection).text, "Wake up");
      assert.deepStrictEqual(yield* sql`SELECT * FROM avalon_session_seen`, parent);
      assert.isFalse(yield* outsideRead({ orgId, wakeupId: clean!.wakeupId }));
      broken = false;
      yield* wake("clean-next");
      assert.include((yield* carryRows).at(-1), { sent: "carried", threadId: clean!.threadId });
    }).pipe(
      Effect.provide(
        carryHarness(
          { prepare: fixture.prepare },
          undefined,
          undefined,
          Layer.succeed(AvalonSessionFileProbe, {
            present: () =>
              broken ? Effect.die("fixture fork preparation broke") : Effect.succeed(true),
          }),
        ),
      ),
      provideDeterministicTestRuntime,
    );
  });

  it.effect(
    "an owner's message and reaction steer into the fork, and only posted lines reach the clean note",
    () =>
      Effect.gen(function* () {
        const fixture = outsideFixture();
        const hold = yield* Deferred.make<void>();
        const steers = yield* Queue.unbounded<{ runId: string; messageId: string }>();
        let holdFork = false;
        let context: AvalonSessionContext["Service"];
        let cleanNote = "";
        const posted = "Dispatch is confirmed for four.";
        const ownerText = "Please confirm dispatch at four.";
        const sentinel = "SENTINEL-JUNIPER-7731";
        yield* Effect.gen(function* () {
          const sql = yield* seedCarry;
          fixture.use(sql);
          context = yield* AvalonSessionContext;
          const queue = yield* AvalonEventQueue.AvalonEventQueue;
          const chat = yield* ChatService.AvalonChatService;
          const owner = { _tag: "person", orgId, personId: AvalonPersonId.make("owner") } as const;
          const chatId = AvalonChatId.make("direct");
          yield* sql`UPDATE avalon_chats SET direct_key = 'owner:lead' WHERE org_id = ${orgId} AND chat_id = ${chatId}`;
          yield* sql`INSERT INTO avalon_chat_members
          (member_id, org_id, chat_id, principal_kind, person_id, agent_id, role, joined_at)
          VALUES ('direct-owner', ${orgId}, ${chatId}, 'person', 'owner', NULL, 'owner', '2026-11-26'),
            ('direct-lead', ${orgId}, ${chatId}, 'agent', NULL, ${agentId}, 'member', '2026-11-26')`;
          const say = (body: string, clientMessageId: string) =>
            chat.send(owner, { chatId, body, clientMessageId });
          yield* queue.enqueue(
            wakeEvent(yield* say("Check the dispatch schedule.", "clean"), agentId, undefined),
          );
          yield* Fiber.join(yield* run());
          const [clean] = yield* carryRows;
          const [reply] = yield* sql<{
            id: AvalonMessageId;
          }>`SELECT message_id AS id FROM avalon_messages
          WHERE org_id = ${orgId} AND source_wakeup_id = ${clean!.wakeupId} AND author_kind = 'agent'`;
          assert.isDefined(reply);
          holdFork = true;
          const threads = yield* ThreadManagement.ThreadManagementService;
          const running = yield* threads.streamDomainEvents.pipe(
            Stream.filter(
              (update) =>
                update.type === "provider-turn.updated" && update.payload.status === "running",
            ),
            Stream.take(1),
            Stream.runDrain,
            Effect.forkScoped,
          );
          yield* queue.enqueue(forkEvent("outside"));
          const active = yield* run();
          yield* Fiber.join(running);
          const fork = (yield* carryRows).at(-1)!;
          assert.include(fork, { status: "running", sent: "fork" });
          yield* sql.withTransaction(
            Effect.gen(function* () {
              yield* queue.enqueue(wakeEvent(yield* say(ownerText, "during"), agentId, undefined));
              yield* queue.enqueue({
                ...event("during-reaction"),
                _tag: "chat.reaction",
                chatId,
                messageId: reply!.id,
                emoji: "👍",
                provenance: {
                  _tag: "human",
                  personId: owner.personId,
                  memberId: AvalonMemberId.make("direct-owner"),
                },
              });
            }),
          );
          const steer = yield* Queue.take(steers);
          const forkRequest = carriedSend(yield* carryProjection);
          assert.strictEqual(steer.runId, forkRequest.run.id);
          assert.include(forkRequest.text, sentinel);
          yield* Deferred.succeed(hold, undefined);
          yield* Fiber.join(active);
          assert.deepStrictEqual(
            yield* sql`SELECT tag, state FROM avalon_events
          WHERE wakeup_id = ${fork.wakeupId} ORDER BY tag`,
            [
              { tag: "chat.message", state: "done" },
              { tag: "chat.reaction", state: "done" },
              { tag: "github", state: "done" },
            ],
          );
          assert.deepStrictEqual(
            yield* sql`SELECT body FROM avalon_messages
          WHERE source_wakeup_id = ${fork.wakeupId} AND author_kind = 'agent'`,
            [{ body: posted }],
          );
          holdFork = false;
          yield* queue.enqueue(
            wakeEvent(yield* say("Anything else?", "after"), agentId, undefined),
          );
          yield* Fiber.join(yield* run());
          assert.include((yield* carryRows).at(-1), { sent: "carried", threadId: clean!.threadId });
          assert.include(cleanNote, ownerText);
          assert.include(cleanNote, posted);
          assert.notInclude(cleanNote, sentinel);
        }).pipe(
          Effect.provide(
            harnessWith(
              {
                settings: {
                  avalonSessionCarry: true,
                  avalonSessionFork: true,
                  avalonBackgroundModelSelection: null,
                  avalonTriggerSendOnly: false,
                },
                prepare: fixture.prepare,
                recentChat: true,
                replyText: posted,
                turnText: (input) => input.events.find((item) => item._tag === "github")?.summary,
                toolOutputs: (threadId) =>
                  threadId.startsWith(forkPrefix)
                    ? [{ tool: "avalon_github_diff", output: sentinel }]
                    : [],
                holdRunning: () => (holdFork ? hold : undefined),
                providerSteers: steers,
                beforeTurn: ({ threadId }) =>
                  Effect.gen(function* () {
                    const note = yield* readCarryHook(threadId, context);
                    if (!threadId.startsWith(forkPrefix)) cleanNote = note;
                  }),
              },
              Layer.merge(carryServices(), ReplyBridge.layer.pipe(Layer.provideMerge(chatLayers))),
            ),
          ),
        );
      }).pipe(provideDeterministicTestRuntime),
  );

  it.effect("a fork has the outside-content tool refusal before its first call", () => {
    const fixture = outsideFixture();
    let sql: SqlClient.SqlClient;
    let refusal: string | undefined;
    let denied: ReadonlyArray<string> = [];
    const refusedTools = Object.entries(OUTSIDE_TOOLS).flatMap(([name, policy]) =>
      policy === "refused" ? [name] : [],
    );
    return Effect.gen(function* () {
      sql = yield* seedCarry;
      fixture.use(sql);
      yield* wake("clean");
      yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(forkEvent("outside"));
      yield* Fiber.join(yield* run());
      assert.include((yield* carryRows).at(-1), { sent: "fork", status: "completed" });
      assert.strictEqual(refusal, SESSION_REFUSAL.outside);
      assert.deepStrictEqual(denied, refusedTools);
    }).pipe(
      Effect.provide(
        carryHarness({
          prepare: fixture.prepare,
          beforeTurn: ({ threadId }) =>
            Effect.gen(function* () {
              if (!threadId.startsWith(forkPrefix)) return;
              const [turn] = yield* sql<{
                wakeupId: AvalonWakeupId;
              }>`SELECT wakeup_id AS "wakeupId" FROM avalon_wakeups
            WHERE org_id = ${orgId} AND thread_id = ${threadId} AND status = 'running'`;
              refusal = yield* fullSessionRefusal(threadId);
              denied = yield* Effect.filter(refusedTools, (name) =>
                outsideToolAllowed({ orgId, agentId, wakeupId: turn!.wakeupId }, name, {}).pipe(
                  Effect.map((allowed) => !allowed),
                ),
              );
            }).pipe(Effect.provideService(SqlClient.SqlClient, sql), Effect.orDie),
        }),
      ),
      provideDeterministicTestRuntime,
    );
  });

  it.effect(
    "restart interrupts an in-flight fork and requeues it without adopting or changing its parent",
    () =>
      Effect.gen(function* () {
        const started = yield* Deferred.make<void>();
        const rebound = yield* Deferred.make<void>();
        let leaveRunning = false;
        const fixture = outsideFixture();
        yield* Effect.gen(function* () {
          const sql = yield* seedCarry;
          fixture.use(sql);
          yield* wake("clean");
          const [clean] = yield* carryRows;
          yield* recordUse(
            {
              orgId,
              agentId,
              seat: "owner",
              model: selection.model,
              fingerprint: "clean-part",
            },
            { wakeupId: clean!.wakeupId, startedAt: 0, lastRequestAt: 0 },
          );
          const untouched = Effect.all([
            sql`SELECT carry_json, context_tokens, cache_part FROM avalon_wakeups WHERE wakeup_id = ${clean!.wakeupId}`,
            sql`SELECT * FROM avalon_session_seen WHERE thread_id = ${clean!.threadId}`,
            sql`SELECT * FROM avalon_cache_parts WHERE fingerprint = 'clean-part'`,
          ]);
          const parent = yield* untouched;
          const queue = yield* AvalonEventQueue.AvalonEventQueue;
          const identity = yield* AvalonIdentity.AvalonIdentity;
          const fork = ThreadId.make(`${forkPrefix}left-running`);
          const wakeupId = AvalonWakeupId.make("left-running");
          yield* queue.enqueue(forkEvent("outside"));
          yield* TestClock.adjust("20 seconds");
          yield* Effect.scoped(queue.claim({ orgId, agentId, wakeupId, model: selection.model }));
          yield* markOutside({ orgId, wakeupId }, "github");
          yield* identity.registerAgentThread({
            orgId,
            agentId,
            threadId: fork,
            chatId: AvalonChatId.make("direct"),
          });
          leaveRunning = true;
          const sent = yield* (yield* ThreadLaunch.ThreadLaunchService).launch({
            commandId: CommandId.make("avalon-fork-in-flight"),
            threadId: fork,
            title: "Dispatch",
            projectId: ProjectId.make(`${STORED_ID.prefix}org`),
            modelSelection: selection,
            runtimeMode: "full-access",
            interactionMode: "default",
            workspaceStrategy: { type: "root" },
            createdBy: "system",
            creationSource: "server",
            initialMessage: {
              messageId: MessageId.make(AvalonIdentity.wakeupMessageId(wakeupId)),
              text: "Only the turn",
              attachments: [],
            },
          });
          yield* Deferred.await(started);
          yield* sql`UPDATE avalon_wakeups SET thread_id = ${fork}, run_id = ${sent.projection.runs[0]!.id},
          carry_json = '{"sent":"fork","outsideAtBuild":true}' WHERE wakeup_id = ${wakeupId}`;
          const registry = yield* AvalonLeadRegistry.AvalonLeadRegistry;
          const restart = WakeupRunner.WakeupRunner.pipe(
            Effect.flatMap((runner) => runner.recover),
            Effect.provide(
              Layer.fresh(WakeupRunner.layer).pipe(Layer.provideMerge(carryServices("restarted"))),
            ),
            Effect.provideService(AvalonLeadRegistry.AvalonLeadRegistry, {
              ...registry,
              register: (id, caller) =>
                registry
                  .register(id, caller)
                  .pipe(Effect.tap(() => Deferred.succeed(rebound, undefined))),
            }),
          );
          const result = yield* Effect.raceFirst(
            restart.pipe(Effect.as("requeued")),
            Deferred.await(rebound).pipe(Effect.as("adopted")),
          );
          assert.strictEqual(result, "requeued");
          assert.deepStrictEqual(
            yield* sql`SELECT status FROM avalon_wakeups WHERE wakeup_id = ${wakeupId}`,
            [{ status: "failed" }],
          );
          assert.deepStrictEqual(
            yield* sql`SELECT state, attempts FROM avalon_events WHERE event_id = 'outside'`,
            [{ state: "queued", attempts: 1 }],
          );
          assert.deepStrictEqual(
            yield* sql`SELECT ended_at IS NOT NULL AS ended FROM avalon_agent_threads WHERE thread_id = ${fork}`,
            [{ ended: 1 }],
          );
          assert.deepStrictEqual(yield* untouched, parent);
          assert.isFalse(yield* outsideRead({ orgId, wakeupId: clean!.wakeupId }));
          const [retry] = yield* sql<{
            not_before: number;
          }>`SELECT not_before FROM avalon_events WHERE event_id = 'outside'`;
          yield* TestClock.adjust(retry!.not_before - (yield* Clock.currentTimeMillis));
          leaveRunning = false;
          yield* Fiber.join(yield* run());
          const retried = (yield* carryRows).at(-1)!;
          assert.notStrictEqual(retried.threadId, fork);
          assert.strictEqual(retried.status, "completed");
          const [wakeAfter, seenAfter, partAfter] = yield* untouched;
          assert.deepStrictEqual([wakeAfter, seenAfter], [parent[0], parent[1]]);
          // The retried copy was answered, so keep-warm times the parent's part from it.
          assert.deepStrictEqual(partAfter, [
            {
              ...parent[2][0],
              last_request_at: retried.lastRequestAt,
              last_turn_at: retried.lastRequestAt,
            },
          ]);
        }).pipe(
          Effect.provide(
            harnessWith(
              {
                prepare: fixture.prepare,
                settings: { avalonSessionCarry: true, avalonSessionFork: true },
                untilInterrupted: () => leaveRunning,
                onTurn: () =>
                  leaveRunning
                    ? Deferred.succeed(started, undefined).pipe(Effect.asVoid)
                    : Effect.void,
              },
              Layer.merge(
                carryServices(),
                Layer.effect(
                  AvalonCacheSessions,
                  AvalonCacheSessions.pipe(
                    Effect.map((cache) => ({
                      ...cache,
                      // The retried copy is answered, so its first read is measured.
                      recordTurn: ({ threadId }) =>
                        Effect.succeed(threadId.startsWith(forkPrefix) ? 900 : undefined),
                    })),
                  ),
                ).pipe(Layer.provide(AvalonCacheSessions.layer)),
              ),
            ),
          ),
        );
      }).pipe(provideDeterministicTestRuntime),
  );

  it.effect("with avalonSessionFork off, outside wakes run as today", () => {
    let database: SqlClient.SqlClient | undefined;
    const prepare: Memory.Memory["Service"]["prepareWakeup"] = (org, wakeupId) =>
      Effect.gen(function* () {
        if (database !== undefined && wakeupId !== undefined) {
          const [github] = yield* database`SELECT 1 FROM avalon_events
            WHERE org_id = ${org} AND wakeup_id = ${wakeupId} AND tag = 'github'`;
          // The real prompt marks a GitHub wake without a trusted trigger.
          if (github !== undefined)
            yield* inheritOutside({
              orgId: org,
              wakeupId,
              eventIds: [],
              shows: "github",
            }).pipe(Effect.provideService(SqlClient.SqlClient, database));
        }
        return { head: "abc", indexAsOf: DateTime.makeUnsafe(0), read: "/private/tmp" };
      }).pipe(Effect.orDie);
    return Effect.gen(function* () {
      const sql = yield* seedCarry;
      database = sql;
      yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, title, last_seq, created_at)
        VALUES ('private', ${orgId}, 'team_group', 'Dispatch', 0, '2026-11-26')`;
      yield* wake("dispatch-direct");
      yield* wake("dispatch-group", "private");
      const [direct, group] = yield* carryRows;
      yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue({
        ...event("dispatch-github"),
        _tag: "github",
        deliveryId: "dispatch-delivery",
        dedupeKey: "dispatch-delivery",
        eventName: "push",
        repo: "invented/dispatch",
        summary: "Invented external change",
      });
      yield* Fiber.join(yield* run());
      const github = (yield* carryRows).at(-1)!;
      assert.include(github, { sent: "carried", threadId: direct!.threadId, outsideAtBuild: 1 });
      assert.isTrue(yield* outsideRead({ orgId, wakeupId: github.wakeupId }));
      yield* wake("dispatch-group-next", "private");
      assert.include((yield* carryRows).at(-1), { sent: "carried", threadId: group!.threadId });
      // The GitHub text stays in the direct chat's session; its next turn starts unstamped.
      yield* wake("dispatch-direct-next");
      const next = (yield* carryRows).at(-1)!;
      assert.include(next, { sent: "carried", reason: null, threadId: direct!.threadId });
      assert.isFalse(yield* outsideRead({ orgId, wakeupId: next.wakeupId }));
    }).pipe(
      Effect.provide(
        carryHarness({
          prepare,
          settings: { avalonSessionFork: false },
          beforeTurn: ({ threadId }) => readCarryHook(threadId).pipe(Effect.asVoid),
        }),
      ),
      provideDeterministicTestRuntime,
    );
  });

  it.effect("a task an owner's mixed wake delegated is answered in the run T3 started", () =>
    Effect.gen(function* () {
      const held = yield* Deferred.make<void>();
      yield* Effect.gen(function* () {
        const sql = yield* seedCarry;
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, title, last_seq, created_at)
            VALUES ('private', ${orgId}, 'team_group', 'Dispatch', 0, '2026-11-26')`;
        const mixed = yield* ownerSays("dispatch-mixed", "private");
        if (mixed._tag !== "chat.message") throw new Error("Expected a chat event");
        yield* queue.enqueue({
          ...mixed,
          origin: { agentId, chatId: AvalonChatId.make("direct") },
        });
        yield* Fiber.join(yield* run());
        const asked = yield* carryProjection;
        const task = yield* taskNotice(asked.thread.id, asked.runs[0]!, "dispatch");
        const { run: notice, message } = yield* task.dispatch;
        yield* (yield* TaskWake.make).enqueue(message);
        yield* (yield* ThreadManagement.ThreadManagementService)
          .streamStoredEventsFrom({
            threadId: asked.thread.id,
            afterSequence: 0,
            eventType: "provider-turn.updated",
          })
          .pipe(
            Stream.filter(
              ({ event }) =>
                event.type === "provider-turn.updated" &&
                event.payload.ordinal === notice.ordinal &&
                event.payload.status === "running",
            ),
            Stream.take(1),
            Stream.runDrain,
          );
        const answering = yield* run();
        yield* Deferred.succeed(held, undefined);
        yield* Fiber.join(answering);
        const last = (yield* carryRows).at(-1)!;
        const [answer] = yield* sql<{ runId: string | null }>`SELECT run_id AS "runId"
            FROM avalon_wakeups WHERE wakeup_id = ${last.wakeupId}`;
        // One run answers the finished task: the wake takes over T3's, never starts its own beside it.
        assert.strictEqual(answer?.runId, notice.id);
        // Still a mixed wake: no chat continues it or stores it as a session.
        assert.include(last, { threadId: asked.thread.id, reason: "other_chat" });
        assert.deepStrictEqual(yield* sql`SELECT thread_id FROM avalon_session_seen`, []);
      }).pipe(
        Effect.provide(
          carryHarness({ holdRunning: (ordinal) => (ordinal === 2 ? held : undefined) }),
        ),
      );
    }).pipe(provideDeterministicTestRuntime),
  );

  it.effect(
    "teammates carry only their own chat; a co-owner seat with file tools starts fresh",
    () =>
      Effect.gen(function* () {
        const sql = yield* seedCarry;
        const send = Effect.fn("test.teammateSays")(function* (
          id: string,
          person: string,
          chatId: string,
        ) {
          const member = `${chatId}-${person}`;
          yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind,
          author_person_id, author_member_id, author_role, kind, body, mentions_json, status, created_at)
          VALUES (${id}, ${orgId}, ${chatId},
            (SELECT COALESCE(MAX(seq), 0) + 1 FROM avalon_messages WHERE chat_id = ${chatId}),
            'human', ${person}, ${member}, 'member', 'text', 'Invented question', '[]', 'posted', '2026-11-26')`;
          yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(
            laneMessage(id, chatId, person, member),
          );
          yield* Fiber.join(yield* run());
        });
        yield* sql`INSERT INTO avalon_people (org_id, person_id, handle, display_name, access, created_at)
        VALUES (${orgId}, 'arjun', 'arjun', 'Arjun', 'member', '2026-11-26')`;
        for (const person of ["zoya", "arjun", "meera"]) {
          const chatId = `direct-${person}`;
          yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, direct_key, shared_at, shared_from_seq,
          last_seq, created_at) VALUES (${chatId}, ${orgId}, 'direct', ${`${person}:lead`}, 1, 0, 0, '2026-11-26')`;
          yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id,
          role, joined_at) VALUES (${`${chatId}-${person}`}, ${orgId}, ${chatId}, 'person', ${person}, 'member', '2026-11-26')`;
        }
        yield* send("zoya-first", "zoya", "direct-zoya");
        yield* send("arjun-first", "arjun", "direct-arjun");
        yield* send("zoya-second", "zoya", "direct-zoya");
        yield* send("arjun-second", "arjun", "direct-arjun");
        yield* send("meera-first", "meera", "direct-meera");
        yield* send("meera-second", "meera", "direct-meera");
        const [z1, a1, z2, a2, m1, m2] = yield* carryRows;
        assert.notEqual(z1?.threadId, a1?.threadId);
        assert.include(z2, { sent: "carried", threadId: z1!.threadId });
        assert.include(a2, { sent: "carried", threadId: a1!.threadId });
        assert.include(m1, { sent: "fresh", reason: "thread" });
        assert.include(m2, { sent: "fresh", reason: "thread" });
        const saved = yield* sql`SELECT chat_id FROM avalon_session_seen ORDER BY chat_id`;
        assert.deepStrictEqual(saved, [{ chat_id: "direct-arjun" }, { chat_id: "direct-zoya" }]);
      }).pipe(Effect.provide(carryHarness()), provideDeterministicTestRuntime),
  );

  it.effect.each(["standing", "edited", "other_chat", "marked (old rule)", "compacted"] as const)(
    "a confined transcript finishes when its safe briefing no longer proves it: %s",
    (reason) => {
      let current = "Invented team briefing";
      let mark: Effect.Effect<void> = Effect.void;
      return Effect.gen(function* () {
        const sql = yield* seedCarryRoom;
        yield* wake("tidewater-first", "room");
        if (reason === "marked (old rule)") {
          mark = Effect.gen(function* () {
            const [active] = yield* sql<{ wakeupId: AvalonWakeupId }>`SELECT wakeup_id AS "wakeupId"
              FROM avalon_wakeups WHERE status = 'running' LIMIT 1`;
            yield* markOutside({ orgId, wakeupId: active!.wakeupId }, "file");
          }).pipe(Effect.provideService(SqlClient.SqlClient, sql), Effect.orDie);
          yield* wake("tidewater-marked", "room");
          assert.include((yield* carryRows).at(-1), { sent: "carried" });
          assert.deepStrictEqual(yield* sql`SELECT * FROM avalon_session_seen`, []);
          mark = Effect.void;
        }
        if (reason === "compacted") assert.strictEqual((yield* carryRows)[0]?.compacted, 1);
        if (reason === "standing") current = "Different audience-safe briefing";
        if (reason === "edited")
          yield* sql`UPDATE avalon_messages SET edited_at = '2026-11-29', change_seq = 9 WHERE message_id = 'tidewater-first'`;
        if (reason === "other_chat")
          yield* sql`UPDATE avalon_events SET json = json_set(json, '$.origin.chatId', 'other-direct') WHERE event_id = 'tidewater-first'`;
        yield* wake("tidewater-second", "room");
        assert.include((yield* carryRows).at(-1), {
          sent: "fresh",
          reason:
            reason === "edited" || reason === "compacted"
              ? "standing"
              : reason === "marked (old rule)"
                ? "marked"
                : reason,
        });
      }).pipe(
        Effect.provide(
          carryHarness({
            standingParts: () => [current],
            ...(reason === "compacted" ? { compactsOn: 1 } : {}),
            ...(reason === "marked (old rule)" ? { settings: OLD_RULE } : {}),
            beforeTurn: () => mark,
          }),
        ),
        provideDeterministicTestRuntime,
      );
    },
  );

  it.effect.each([
    ["warm large", 10_000, 0, "carried", null],
    ["cold large", 10_000, WARM_SESSION_MS + 1, "fresh", "cold_large"],
    ["cold small", 530, WARM_SESSION_MS + 1, "carried", null],
  ] as const)(
    "confined carry has no compaction or refill: %s",
    ([_name, tokens, gap, sent, reason]) =>
      Effect.gen(function* () {
        const sql = yield* seedCarryRoom;
        yield* wake("tidewater-first", "room");
        yield* sql`UPDATE avalon_wakeups SET context_tokens = ${tokens},
        cache_measurement = '{"read":500,"written":0}' WHERE org_id = ${orgId}`;
        if (gap !== 0) yield* TestClock.adjust(gap);
        yield* wake("tidewater-second", "room");
        assert.include((yield* carryRows).at(-1), { sent, reason });
      }).pipe(Effect.provide(carryHarness()), provideDeterministicTestRuntime),
  );

  it.effect("a restart and three-hour gap continue a small session", () => {
    let current: AvalonSessionContext["Service"] | undefined;
    return Effect.gen(function* () {
      current = yield* AvalonSessionContext;
      yield* seedCarry;
      yield* wake("tidewater-first");
      yield* TestClock.adjust("5 minutes");
      yield* wake("tidewater-second");
      const [, beforeRestart] = yield* carryRows;
      assert.strictEqual(beforeRestart?.sent, "carried");
      yield* Effect.gen(function* () {
        current = yield* AvalonSessionContext;
        yield* TestClock.adjust("3 hours");
        yield* wake("tidewater-after-restart");
        yield* TestClock.adjust("5 minutes");
        yield* wake("tidewater-after-boot");
      }).pipe(
        Effect.provide(
          Layer.fresh(WakeupRunner.layer).pipe(
            Layer.provideMerge(
              Layer.merge(
                Layer.fresh(AvalonSessionContext.layer).pipe(Layer.provide(presentFixtureSession)),
                Layer.succeed(AvalonBoot, "new-boot"),
              ),
            ),
          ),
        ),
      );
      const [, , afterRestart, afterBoot] = yield* carryRows;
      assert.include(afterRestart, { reason: null, sent: "carried" });
      assert.include(afterBoot, { reason: null, sent: "carried" });
      assert.deepStrictEqual(yield* sessions(), [1, 1, 1, 1]);
    }).pipe(
      Effect.provide(
        carryHarness({
          settings: { avalonSessionCarry: true, avalonSessionFork: true },
          beforeTurn: ({ threadId }) => readCarryHook(threadId, current).pipe(Effect.asVoid),
        }),
      ),
      provideDeterministicTestRuntime,
    );
  });

  it.effect("a released carried turn with a failed cursor capture ends the session", () => {
    const started = Deferred.makeUnsafe<void>();
    return Effect.gen(function* () {
      const sql = yield* seedCarry;
      yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, agent_id, role, joined_at)
        VALUES ('direct-lead', ${orgId}, 'direct', 'agent', ${agentId}, 'member', '2026-11-26')`;
      yield* wake("tidewater-first");
      const [first] = yield* carryRows;
      assert.strictEqual(first?.captured, 1);
      yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(
        yield* ownerSays("tidewater-capture", "direct"),
      );
      const active = yield* run();
      yield* Deferred.await(started);
      const [, carrying] = yield* carryRows;
      assert.strictEqual(carrying?.reason, null);
      assert.strictEqual(carrying?.sent, "carried");
      const threads = yield* ThreadManagement.ThreadManagementService;
      const projection = yield* carryProjection;
      yield* threads
        .streamStoredEventsFrom({
          threadId: carrying!.threadId,
          afterSequence: 0,
          eventType: "provider-turn.updated",
        })
        .pipe(
          Stream.filter(
            ({ event }) =>
              event.type === "provider-turn.updated" &&
              event.payload.ordinal === 2 &&
              event.payload.status === "running",
          ),
          Stream.take(1),
          Stream.runDrain,
        );
      yield* sql`WITH RECURSIVE held(seq) AS (
        SELECT 100 UNION ALL SELECT seq + 1 FROM held WHERE seq < ${100 + SESSION_CHANGES_CAP * 4}
      )
      INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind, author_agent_id,
        author_thread_id, author_owner_person_id, author_member_id, source_wakeup_id,
        posting_wakeup_id, author_role, kind, body, mentions_json, status, created_at)
      SELECT 'held-' || seq, ${orgId}, 'direct', seq, 'agent', ${agentId}, ${carrying!.threadId},
        'owner', 'direct-lead', ${carrying!.wakeupId}, ${carrying!.wakeupId}, 'member', 'text',
        'Invented', '[]', 'posted', '2026-11-26' FROM held`;
      yield* sql`INSERT INTO avalon_org_state (org_id, paused, paused_at, paused_by) VALUES (${orgId}, 1, 1000, 'owner')`;
      yield* threads.interruptThread({
        projectId: projection.thread.projectId,
        threadId: carrying!.threadId,
        runId: projection.runs.at(-1)!.id,
        commandId: CommandId.make("fixture-pause"),
      });
      yield* Fiber.join(active);
      const [, released] = yield* carryRows;
      assert.strictEqual(released?.status, "released");
      assert.strictEqual(released?.captured, 0);
      yield* sql`UPDATE avalon_org_state SET paused = 0, paused_at = NULL, paused_by = NULL WHERE org_id = ${orgId}`;
      yield* TestClock.adjust(AvalonStop.PAUSE_POLL_INTERVAL_MS);
      yield* wake("tidewater-after-release");
      const [, , next] = yield* carryRows;
      assert.strictEqual(next?.reason, "ended");
      assert.deepStrictEqual(yield* sessions(), [1, 1, 2]);
    }).pipe(
      Effect.provide(
        carryHarness({
          untilInterrupted: (ordinal) => ordinal === 2,
          beforeTurn: (input) =>
            input.runOrdinal === 2
              ? readCarryHook(input.threadId).pipe(
                  Effect.andThen(Deferred.succeed(started, undefined)),
                  Effect.asVoid,
                )
              : Effect.void,
        }),
      ),
      provideDeterministicTestRuntime,
    );
  });

  it.effect(
    "a carried beside delta lost across boots counts as missed when recovery completes",
    () =>
      Effect.gen(function* () {
        const sql = yield* seedCarry;
        yield* wake("tidewater-first");
        yield* harborviewChanged();
        yield* wake("tidewater-carried");
        const [, sent] = yield* carryRows;
        assert.strictEqual(sent?.sent, "carried");
        assert.strictEqual(sent?.missed, 0);
        assert.isTrue((yield* decodeDeltaStats(sent?.delta)).beside);
        // The provider completion survived the crash, but the wake-up had not been captured.
        yield* sql`UPDATE avalon_wakeups SET status = 'running', settled_at = NULL,
        carry_json = json_set(carry_json, '$.cursorCaptured', json('false'))
        WHERE wakeup_id = ${sent!.wakeupId}`;
        yield* Effect.gen(function* () {
          const recovered = yield* WakeupRunner.WakeupRunner;
          yield* recovered.recover;
        }).pipe(
          Effect.provide(
            Layer.fresh(WakeupRunner.layer).pipe(
              Layer.provide(
                Layer.mergeAll(
                  Layer.fresh(AvalonSessionContext.layer),
                  Layer.succeed(AvalonBoot, "new-boot"),
                ),
              ),
            ),
          ),
        );
        const [, completed] = yield* carryRows;
        assert.strictEqual(completed?.status, "completed");
        assert.strictEqual(completed?.missed, 1);
      }).pipe(
        Effect.provide(
          carryHarness(
            {
              beforeTurn: (input) => readCarryHook(input.threadId).pipe(Effect.asVoid),
            },
            "old-boot",
          ),
        ),
        provideDeterministicTestRuntime,
      ),
  );

  it.effect("the runner's context is the one the Claude hook reads", () => {
    const received: string[] = [];
    const beforeTurn = (input: ProviderAdapterTurnInput) =>
      input.runOrdinal === 1
        ? Effect.void
        : readCarryHook(input.threadId).pipe(
            Effect.tap((text) => Effect.sync(() => received.push(text))),
          );
    return Effect.gen(function* () {
      yield* seedCarry;
      yield* wake("tidewater-first");
      yield* harborviewChanged();
      yield* wake("tidewater-second");
      assert.include(received[0], "Harborview Cold Storage");
      assert.strictEqual((yield* carryRows).at(-1)?.missed, 0);
    }).pipe(Effect.provide(carryHarness({ beforeTurn })), provideDeterministicTestRuntime);
  });

  it.effect("a live provider without a beside-message hook carries its delta inline", () =>
    Effect.gen(function* () {
      const sql = yield* seedCarry;
      const models = JSON.stringify({ ...selection, instanceId: "codex" });
      yield* sql`UPDATE avalon_leads SET models_json = ${models} WHERE org_id = ${orgId}`;
      yield* wake("tidewater-first");
      yield* harborviewChanged();
      yield* wake("tidewater-second");
      const sent = carriedSend(yield* carryProjection);
      assert.include((yield* carryRows).at(-1), { sent: "carried", missed: 0 });
      assert.notStrictEqual(sent.run.freshContext, true);
      assert.include(sent.text, "Harborview Cold Storage");
      assert.deepStrictEqual(yield* sessions(), [1, 1]);
    }).pipe(Effect.provide(carryHarness({ claude: false })), provideDeterministicTestRuntime),
  );

  it.effect.each(["shared", "co_owner", "owner_first_elsewhere", "codex"] as const)(
    "a %s turn never sends a private delta when changes are unavailable",
    (seat) => {
      let rules = "Invented standing";
      const context: string[] = [];
      const beforeTurn = ({ threadId }: ProviderAdapterTurnInput) =>
        readCarryHook(threadId).pipe(Effect.tap((text) => Effect.sync(() => context.push(text))));
      return Effect.gen(function* () {
        const sql = yield* seedCarry;
        if (seat === "codex") {
          const models = JSON.stringify({ ...selection, instanceId: "codex" });
          yield* sql`UPDATE avalon_leads SET models_json = ${models} WHERE org_id = ${orgId}`;
        }
        yield* wake("tidewater-first");
        rules = "Private dispatch rule";
        if (seat === "shared" || seat === "co_owner") {
          const person = seat === "shared" ? "zoya" : "meera";
          yield* sql`INSERT INTO avalon_chat_members
          (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
          VALUES ('other-member', ${orgId}, 'other-direct', 'person', ${person}, 'member', '2026-11-26')`;
        }
        yield* sql`DROP TABLE avalon_doc_comments`;
        yield* wake("tidewater-second", seat === "codex" ? "direct" : "other-direct");
        const sent = carriedSend(yield* carryProjection);
        const [first, row] = yield* carryRows;
        if (seat !== "codex") {
          assert.notStrictEqual(row?.threadId, first?.threadId);
        } else {
          assert.isTrue(sent.run.freshContext);
        }
        assert.strictEqual(sent.text, "Wake up");
        assert.notInclude(context.at(-1), "Private dispatch rule");
        assert.isNull(row?.delta);
        assert.strictEqual(row?.sent, "fresh");
        assert.strictEqual(
          row?.reason,
          seat === "codex"
            ? "changes"
            : seat === "shared" || seat === "owner_first_elsewhere"
              ? "ended"
              : "thread",
        );
        assert.strictEqual(
          row?.lane,
          seat === "codex" || seat === "owner_first_elsewhere" ? "owner" : seat,
        );
        if (seat === "shared") {
          rules = "Changed private dispatch rule";
          yield* wake("tidewater-third", "other-direct");
          assert.include((yield* carryRows).at(-1), { sent: "carried", delta: null });
          const carried = carriedSend(yield* carryProjection).text;
          assert.notInclude(carried, "Private dispatch rule");
          assert.notInclude(carried, "Changed private dispatch rule");
          assert.notInclude(carried, "# Standing rules changed since your previous turn");
        }
      }).pipe(
        Effect.provide(
          carryHarness({
            claude: seat !== "codex",
            standingRules: () => rules,
            beforeTurn,
          }),
        ),
        provideDeterministicTestRuntime,
      );
    },
  );

  it.effect("a carried turn with an unread hook starts fresh on the next turn", () =>
    Effect.gen(function* () {
      yield* seedCarry;
      yield* wake("tidewater-first");
      yield* harborviewChanged();
      yield* wake("tidewater-unread");
      yield* wake("tidewater-next");
      assert.deepStrictEqual(yield* sessions(), [1, 1, 2]);
      const [, unread, next] = yield* carryRows;
      assert.strictEqual(unread?.missed, 1);
      assert.strictEqual(next?.reason, "missed");
      assert.isUndefined((yield* AvalonSessionContext).forThread(next!.threadId)?.delta);
    }).pipe(Effect.provide(carryHarness()), provideDeterministicTestRuntime),
  );

  it.effect(
    "a carried turn that rewrites its context is marked missed and the next starts fresh",
    () =>
      Effect.gen(function* () {
        yield* seedCarry;
        yield* wake("tidewater-first");
        yield* wake("tidewater-miss");
        yield* wake("tidewater-next");
        assert.deepStrictEqual(yield* sessions(), [1, 1, 2]);
        const [, missed, next] = yield* carryRows;
        assert.strictEqual(missed?.sent, "carried");
        assert.strictEqual(missed?.missed, 1);
        assert.strictEqual(next?.reason, "missed");
      }).pipe(
        Effect.provide(
          carryHarness({
            beforeTurn: (input) => readCarryHook(input.threadId).pipe(Effect.asVoid),
            cacheWrites: new Map([[2, 16]]),
          }),
        ),
        provideDeterministicTestRuntime,
      ),
  );

  it.effect(
    "after a compaction the next turn re-sends the full prompt with the change list in the same session",
    () =>
      Effect.gen(function* () {
        const sql = yield* seedCarry;
        yield* wake("tidewater-compacted");
        const [first] = yield* carryRows;
        yield* sql`INSERT INTO avalon_wakeup_sensitive_reads (org_id, wakeup_id, read_at)
          VALUES (${orgId}, ${first!.wakeupId}, 1)`;
        yield* harborviewChanged();
        yield* wake("tidewater-refill");
        const [previous, next] = yield* carryRows;
        assert.strictEqual(previous?.compacted, 1);
        assert.strictEqual(next?.sent, "refill");
        assert.deepStrictEqual(yield* sessions(), [1, 1]);
        assert.isTrue(yield* turnSensitive(orgId, next!.wakeupId));
        const { run, text } = carriedSend(yield* carryProjection);
        assert.notStrictEqual(run.freshContext, true);
        assert.match(text!, /^Wake up\n\n/);
        assert.include(text, "Harborview Cold Storage");
        assert.notInclude(text, "This turn continues your session");
      }).pipe(Effect.provide(carryHarness({ compactsOn: 1 })), provideDeterministicTestRuntime),
  );

  it.effect("a finished task taken in the same session gets its change list in the steer", () =>
    Effect.gen(function* () {
      const held = yield* Deferred.make<void>();
      yield* Effect.gen(function* () {
        yield* seedCarry;
        yield* wake("tidewater-first");
        yield* harborviewChanged();
        const first = yield* carryProjection;
        const task = yield* taskNotice(first.thread.id, first.runs[0]!, "tidewater");
        const { run: notice, message } = yield* task.dispatch;
        yield* (yield* TaskWake.make).enqueue(message);
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        yield* queue.enqueue(yield* ownerSays("tidewater-task-question", "direct"));
        const threads = yield* ThreadManagement.ThreadManagementService;
        yield* threads
          .streamStoredEventsFrom({
            threadId: first.thread.id,
            afterSequence: 0,
            eventType: "provider-turn.updated",
          })
          .pipe(
            Stream.filter(
              ({ event }) =>
                event.type === "provider-turn.updated" &&
                event.payload.ordinal === notice.ordinal &&
                event.payload.status === "running",
            ),
            Stream.take(1),
            Stream.runDrain,
          );
        const active = yield* run();
        yield* Deferred.succeed(held, undefined);
        yield* Fiber.join(active);
        const result = yield* carryProjection;
        assert.deepStrictEqual(yield* sessions(), [1, 1]);
        const row = (yield* carryRows).at(-1);
        const steer = result.messages.find(
          (message) => message.id === AvalonIdentity.steerMessageId(row!.wakeupId, 1),
        );
        assert.strictEqual(steer?.runId, notice.id);
        const sent = steer?.text;
        assert.match(sent!, /^Tidewater message/);
        assert.include(sent, "Harborview Cold Storage");
        assert.strictEqual(row?.sent, "carried");
        assert.strictEqual(row?.missed, 0);
      }).pipe(
        Effect.provide(
          carryHarness({
            holdRunning: (ordinal) => (ordinal === 2 ? held : undefined),
          }),
        ),
      );
    }).pipe(provideDeterministicTestRuntime),
  );

  it.effect("a person's Stop before prompt submit records no miss and ends carry", () => {
    const started = Deferred.makeUnsafe<void>();
    const misses: unknown[] = [];
    return Effect.gen(function* () {
      yield* seedCarry;
      yield* wake("tidewater-first");
      const queue = yield* AvalonEventQueue.AvalonEventQueue;
      yield* queue.enqueue(yield* ownerSays("tidewater-stop", "direct"));
      const active = yield* run();
      yield* Deferred.await(started);
      const [, row] = yield* carryRows;
      const stop = yield* AvalonStop.AvalonStop;
      yield* stop.attach(yield* AvalonStop.makeFanOut(Option.none()));
      const threads = yield* ThreadManagement.ThreadManagementService;
      yield* threads
        .streamStoredEventsFrom({
          threadId: row!.threadId,
          afterSequence: 0,
          eventType: "provider-turn.updated",
        })
        .pipe(
          Stream.filter(
            ({ event }) =>
              event.type === "provider-turn.updated" &&
              event.payload.ordinal === 2 &&
              event.payload.status === "running",
          ),
          Stream.take(1),
          Stream.runDrain,
        );
      assert.deepStrictEqual(
        yield* stop.interrupt([{ _tag: "person", orgId, personId: AvalonPersonId.make("owner") }], {
          orgId,
          wakeupId: row!.wakeupId,
        }),
        { interrupted: true },
      );
      yield* Fiber.join(active);
      const [, stopped] = yield* carryRows;
      assert.strictEqual(stopped?.sent, "carried");
      assert.strictEqual(stopped?.status, "interrupted");
      assert.strictEqual(stopped?.missed, 0);
      assert.isEmpty(misses);
      assert.isUndefined((yield* AvalonSessionContext).forThread(row!.threadId)?.delta);
      yield* wake("tidewater-next");
      assert.include((yield* carryRows).at(-1), { reason: "ended", endedDetail: "stopped" });
      assert.isTrue(carriedSend(yield* carryProjection).run.freshContext);
    }).pipe(
      Effect.provide(
        Layer.merge(
          carryHarness({
            untilInterrupted: (ordinal) => ordinal === 2,
            beforeTurn: (input) =>
              input.runOrdinal === 2
                ? Deferred.succeed(started, undefined).pipe(Effect.asVoid)
                : Effect.void,
          }),
          Logger.layer([
            Logger.make(({ message }) => {
              if (Array.isArray(message) && message[0] === "Avalon carried turn context not read")
                misses.push(message[1]);
            }),
          ]),
        ),
      ),
      provideDeterministicTestRuntime,
    );
  });

  it.effect("records a carry decision but still starts fresh while carrying is off", () => {
    const logs: unknown[] = [];
    const toolHash = "a".repeat(64);
    return Effect.gen(function* () {
      yield* seed;
      yield* seedDirectChats;
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE avalon_leads SET owner_chat_id = 'direct' WHERE agent_id = ${agentId}`;
      yield* wake("shadow-first");
      yield* wake("shadow-second");
      assert.deepStrictEqual(yield* sessions(), [1, 2]);
      const rows = yield* sql<{
        wakeup_id: AvalonWakeupId;
        thread_id: ThreadId;
        carry_json: string;
        standing_key: string;
        context_tokens: number;
        last_request_at: number;
      }>`SELECT * FROM avalon_wakeups ORDER BY started_at, wakeup_id`;
      const [first, second] = rows;
      assert.isString(first?.carry_json, "first fresh turn records its shadow decision");
      const started = decodeCarryStamp(first!.carry_json);
      assert.include(started, { carry: false, reason: "ended", lane: "owner" });
      assert.isString(second?.carry_json, "second fresh turn records its shadow decision");
      assert.include(decodeCarryStamp(second!.carry_json), {
        carry: true,
        reason: null,
        carriedFrom: started.sessionStart,
        sessionStart: second!.wakeup_id,
      });
      assert.strictEqual(first?.context_tokens, 30);
      assert.isNumber(first?.last_request_at);
      const toolResults = [
        { tool: "lookup", results: 2, chars: 19 },
        ...Array.from({ length: 11 }, (_, i) => ({
          tool: `tool_${13 - i}`,
          results: 1,
          chars: 13 - i,
        })),
      ];
      assert.strictEqual(logs.length, 2);
      assert.deepInclude(logs[1], { toolResults, carry: { carry: true, reason: null } });

      const refreshAt = second!.last_request_at + 10_000;
      yield* sql`UPDATE avalon_wakeups SET carry_json = json_set(carry_json, '$.sessionStart', ${started.sessionStart})
        WHERE wakeup_id = ${second!.wakeup_id}`;
      yield* sql`INSERT INTO avalon_wakeups
        (wakeup_id, org_id, agent_id, thread_id, model, started_at, status, event_ids, kind, carry_json, last_request_at, last_request_avalon_at, context_tokens)
        VALUES ('shadow-refresh', ${orgId}, ${agentId}, ${second!.thread_id}, ${selection.model}, ${refreshAt},
          'completed', '[]', 'upkeep', ${first!.carry_json}, ${refreshAt}, ${refreshAt}, 120)`;
      const storedKey = decodeStandingInstructions(second!.standing_key);
      const compare = (outsideEndsCarry = false) =>
        carryFacts(
          { orgId, agentId, wakeupId: AvalonWakeupId.make("candidate") },
          {
            outsideEndsCarry,
            threadId: second!.thread_id,
            ownerThread: true,
            ownerChat: { chatId: "direct", audience: null, authorized: true },
            driver: "claudeAgent",
            model: selection,
            instructionsSha: storedKey.instructions,
            toolListSha: toolHash,
            standing: storedKey.standing,
            seenStanding: {
              key: storedKey.standing,
              wakeupId: AvalonWakeupId.make(second!.wakeup_id),
            },
            enabled: true,
            now: refreshAt + WARM_SESSION_MS - 1,
            wallNow: refreshAt + WARM_SESSION_MS + 1,
            stopRevision: 0,
          },
        );
      const refreshed = yield* compare();
      assert.strictEqual(refreshed.facts.gapMs, WARM_SESSION_MS + 1);
      assert.strictEqual(refreshed.facts.companyGapMs, WARM_SESSION_MS - 1);
      assert.strictEqual(refreshed.contextTokens, 120);
      assert.deepStrictEqual(decideCarry(refreshed.facts), { carry: true });
      yield* sql`INSERT INTO avalon_wakeup_sensitive_reads (org_id, wakeup_id, read_at)
        VALUES (${orgId}, ${first!.wakeup_id}, 1)`;
      assert.deepStrictEqual(decideCarry((yield* compare()).facts), {
        carry: true,
      });
      yield* sql`INSERT INTO avalon_wakeup_outside_reads (org_id, wakeup_id, read_at, source)
        VALUES (${orgId}, ${first!.wakeup_id}, 1, 'mail')`;
      // A warm session of the same chat carries past an earlier mail read; the old rule ends it.
      assert.deepStrictEqual(decideCarry((yield* compare()).facts), { carry: true });
      assert.deepStrictEqual(decideCarry((yield* compare(true)).facts), {
        carry: false,
        reason: "marked",
      });
    }).pipe(
      Effect.provide(
        Layer.merge(
          harnessWith(
            {
              settings: { avalonSessionCarry: false },
              toolOutputs: [
                { tool: "lookup", output: "invented" },
                { tool: "lookup", output: "result only" },
                ...Array.from({ length: 13 }, (_, i) => ({
                  tool: `tool_${i + 1}`,
                  output: "x".repeat(i + 1),
                })),
              ],
            },
            Layer.mock(AvalonAgentSessions)({
              recordToolList: () => {},
              lastToolList: (_threadId, sessionId?: string) =>
                sessionId === undefined || sessionId === "invented-mcp-credential"
                  ? toolHash
                  : null,
            }),
          ),
          Logger.layer([
            Logger.make(({ message }) => {
              if (Array.isArray(message) && message[0] === "Avalon wake-up context.")
                logs.push(message[1]);
            }),
          ]),
        ),
      ),
      provideDeterministicTestRuntime,
    );
  });

  it.effect("stamps a missing cursor and still captures the context tokens and tool list", () =>
    Effect.gen(function* () {
      yield* seed;
      yield* seedDirectChats;
      const sql = yield* SqlClient.SqlClient;
      yield* sql`DROP TABLE avalon_doc_changes`;
      yield* wake("tidewater-missing-cursor");
      const [stamp] = yield* sql<{
        cursor: string;
        captured: number;
        contextTokens: number;
        toolList: string;
      }>`SELECT json_type(carry_json, '$.cursor') AS cursor,
        json_extract(carry_json, '$.cursorCaptured') AS captured, context_tokens AS "contextTokens",
        json_extract(carry_json, '$.toolListSha') AS "toolList"
        FROM avalon_wakeups WHERE org_id = ${orgId} LIMIT 1`;
      assert.deepStrictEqual(stamp, {
        cursor: "null",
        captured: 0,
        contextTokens: 30,
        toolList: "a".repeat(64),
      });
    }).pipe(
      Effect.provide(
        harnessWith(
          {},
          Layer.mock(AvalonAgentSessions)({
            recordToolList: () => {},
            lastToolList: () => "a".repeat(64),
          }),
        ),
      ),
      provideDeterministicTestRuntime,
    ),
  );

  it.effect("starts every wake-up in a fresh session with the full prompt, committing each", () =>
    Effect.gen(function* () {
      let commits = 0;
      const prompts: Array<AvalonLeadPromptInput> = [];
      const writer = Layer.mock(Writer.MemoryWriter)({
        appendJournal: () => Effect.void,
        commitWakeup: () => Effect.sync(() => (commits++, { commit: "fixture" })),
        discard: () => Effect.void,
      });
      yield* Effect.gen(function* () {
        yield* seed;
        yield* seedDirectChats;
        // Back to back in one direct chat, at one level and model: still no session carries over.
        for (const id of ["m1", "m2", "m3"]) {
          yield* wake(id);
          yield* TestClock.adjust("1 minute");
        }
        assert.deepStrictEqual(yield* sessions(), [1, 2, 3]);
        assert.lengthOf(prompts, 3);
        assert.strictEqual(commits, 3);
      }).pipe(Effect.provide(harness({ writer, prompts })));
    }).pipe(provideDeterministicTestRuntime),
  );

  it.effect("an asked review starts its turn only while its asker can still see the repo", () =>
    Effect.gen(function* () {
      const prompts: Array<AvalonLeadPromptInput> = [];
      const github = new FakeGitHub(emptyWorld("rhea-gh", 0));
      github.addRepo({ full_name: "tidewater/ledger", collaborators: ["zoya-gh"] });
      const login = Layer.mock(AvalonGitHubLogin)({
        connected: () => Effect.succeed(true),
        account: () =>
          Effect.succeed({
            login: "rhea-gh",
            orgs: ["tidewater"],
            scopes: ["repo"],
            problem: null,
          }),
        ghDirectory: "/nonexistent",
        gh: (args, stdin) =>
          Effect.sync(() => {
            const answer = runGh(github, args, stdin ?? "");
            return { code: answer.code, ...cappedOutput(answer.out + (answer.err ?? "")) };
          }),
      });
      const asked = (number: number) =>
        decodeEvent({
          _tag: "github",
          orgId,
          agentId,
          eventId: `asked-${number}`,
          receivedAt: "2026-11-08T00:00:00.000Z",
          dedupeKey: `asked:tidewater/ledger#${number}`,
          provenance: { _tag: "system" },
          deliveryId: `asked:tidewater/ledger#${number}`,
          eventName: "review_request",
          repo: "tidewater/ledger",
          summary: `review asked on tidewater/ledger#${number}`,
          trigger: {
            key: `review:tidewater/ledger#${number}`,
            kind: "review_request",
            item: "pull",
            number,
            url: `https://github.com/tidewater/ledger/pull/${number}`,
            title: "Round a total",
            author: "zoya-gh",
            association: "COLLABORATOR",
            inside: true,
            text: "Invented",
          },
          askedBy: "zoya",
          chatId: "dm-zoya",
        });
      yield* Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, github_login,
            created_at, access)
          VALUES ('zoya', 'org', 'zoya', 'Zoya', 'zoya-gh', '2026-11-08T00:00:00.000Z', 'member')`;
        yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, direct_key, last_seq, created_at)
          VALUES ('dm-zoya', 'org', 'direct', 'zoya:lead', 0, '2026-11-08T00:00:00.000Z')`;
        yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id,
            role, joined_at)
          VALUES ('zoya-member', 'org', 'dm-zoya', 'person', 'zoya', 'member', '2026-11-08T00:00:00.000Z')`;
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        yield* queue.enqueue(asked(1));
        yield* Fiber.join(yield* run());
        assert.lengthOf(prompts, 1);
        // Taken off the repo after asking: the queued excerpt never reaches a prompt.
        github.world.repos.find((repo) => repo.full_name === "tidewater/ledger")!.collaborators =
          [];
        yield* queue.enqueue(asked(2));
        yield* Fiber.join(yield* run());
        assert.lengthOf(prompts, 1);
        const [refused] = yield* sql<{ refused: number }>`SELECT
            json_extract(json, '$._reviewAccessRefusedIn') IS wakeup_id AS refused
          FROM avalon_events WHERE event_id = 'asked-2'`;
        assert.strictEqual(refused?.refused, 1);
      }).pipe(Effect.provide(harness({ prompts }).pipe(Layer.provide(login))));
    }).pipe(provideDeterministicTestRuntime),
  );

  it.effect("interrupts mid-wake-up without counting an attempt and admits the next claim", () =>
    Effect.gen(function* () {
      const entered = yield* Deferred.make<void>();
      // What the agent staged before the server stopped lands; it is never dropped.
      const memory: Array<string> = [];
      let staged = true;
      const writer = Layer.mock(Writer.MemoryWriter)({
        appendJournal: () => Effect.void,
        staged: () => Effect.sync(() => staged),
        commitWakeup: (_org, _wakeup, outcome) =>
          Effect.sync(() => {
            staged = false;
            memory.push(`commit ${outcome}`);
            return { commit: "landed" };
          }),
        discard: () => Effect.sync(() => void memory.push("discard")),
      });
      yield* Effect.gen(function* () {
        yield* seed;
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        const runner = yield* WakeupRunner.WakeupRunner;
        const sql = yield* SqlClient.SqlClient;
        yield* queue.enqueue(event("interrupt"));
        const fiber = yield* run();
        yield* Deferred.await(entered);
        yield* Fiber.interrupt(fiber);
        assert.deepStrictEqual(
          yield* sql`SELECT status, memory_commit FROM avalon_wakeups ORDER BY wakeup_id`,
          [{ status: "interrupted", memory_commit: "landed" }],
        );
        assert.deepStrictEqual(memory, ["commit completed", "discard"]);
        assert.deepStrictEqual(yield* sql`SELECT state, attempts FROM avalon_events`, [
          { state: "queued", attempts: 0 },
        ]);
        yield* queue.enqueue(event("next"));
        yield* TestClock.adjust("20 seconds");
        const events = yield* Effect.scoped(
          queue.claim({ orgId, agentId, wakeupId: AvalonWakeupId.make("next"), model: "test" }),
        );
        assert.deepStrictEqual(
          events.map((item) => item.eventId),
          [event("interrupt").eventId, event("next").eventId],
        );
        yield* queue.finish({ orgId, wakeupId: AvalonWakeupId.make("next"), status: "completed" });
        assert.isDefined(runner);
      }).pipe(
        Effect.provide(
          harness({
            writer,
            prepare: () => Deferred.succeed(entered, undefined).pipe(Effect.andThen(Effect.never)),
          }),
        ),
      );
    }).pipe(provideDeterministicTestRuntime),
  );

  it.effect("backs off a cross-process busy claim on TestClock instead of spinning", () =>
    Effect.gen(function* () {
      yield* seed;
      const queue = yield* AvalonEventQueue.AvalonEventQueue;
      const sql = yield* SqlClient.SqlClient;
      yield* queue.enqueue(event("blocker"));
      yield* TestClock.adjust("20 seconds");
      yield* Effect.scoped(
        queue.claim({ orgId, agentId, wakeupId: AvalonWakeupId.make("blocker"), model: "test" }),
      );
      yield* queue.enqueue(event("waiting"));
      const fiber = yield* run();
      // The claim waits for the other turn, looking again every few seconds, never spinning.
      yield* TestClock.adjust("12 seconds");
      assert.isUndefined(fiber.pollUnsafe());
      assert.strictEqual((yield* sql`SELECT * FROM avalon_wakeups`).length, 1);
      yield* queue.finish({ orgId, wakeupId: AvalonWakeupId.make("blocker"), status: "completed" });
      yield* TestClock.adjust("5 seconds");
      yield* Fiber.join(fiber);
      assert.deepStrictEqual(yield* sql`SELECT state FROM avalon_events ORDER BY event_id`, [
        { state: "done" },
        { state: "done" },
      ]);
    }).pipe(Effect.provide(harness()), provideDeterministicTestRuntime),
  );

  it.effect.each([
    [
      "an owner-only run's quiet card is not readable by a member who joins later",
      "completed",
      "Finished",
      "Lead finished.",
      "owner_only",
    ],
    [
      "shows the last note on the quiet card of a shared run",
      "completed",
      "Finished",
      "Lead finished.",
      "shared",
    ],
    [
      "closes the quiet card when a person interrupts a run",
      "interrupted",
      "Stopped",
      "Nothing it hadn't finished was sent. Ask again to start fresh.",
      "owner_only",
    ],
    [
      "closes the quiet card when a quiet run fails",
      "failed",
      "Ended",
      "Lead stopped working on it.",
      "owner_only",
    ],
    [
      "asks at fifteen and sixty quiet minutes without ending the run",
      "quiet",
      "Finished",
      "Lead finished.",
      "owner_only",
    ],
  ] as const)("%s", ([, status, title, text, audience]) =>
    Effect.gen(function* () {
      const entered = yield* Deferred.make<void>();
      const hold = yield* Deferred.make<void>();
      const work = yield* Queue.unbounded<void>();
      const completions: Array<Parameters<AvalonReplyBridge["Service"]["complete"]>[0]> = [];
      const bridge = Layer.mock(AvalonReplyBridge)({
        lane: () =>
          Effect.succeedSome({
            chatId: AvalonChatId.make("direct"),
            mode: "reply" as const,
            owed: true,
            voice: "text",
            leadName: "Lead",
          }),
        preparing: () => Effect.void,
        begin: () => Effect.void,
        complete: (input) =>
          Effect.sync(() => {
            completions.push(input);
          }),
        end: () => Effect.void,
        failed: () => Effect.void,
      });
      yield* Effect.gen(function* () {
        yield* privateRequest("quiet-ask", audience === "shared");
        const sql = yield* SqlClient.SqlClient;
        const threads = yield* ThreadManagement.ThreadManagementService;
        const fiber = yield* run();
        yield* Deferred.await(entered);
        const [wake] = yield* sql<{ id: string; threadId: ThreadId; audience: string }>`
          SELECT wakeup_id AS id, thread_id AS "threadId", audience FROM avalon_wakeups
          WHERE org_id = ${orgId}`;
        assert.strictEqual(wake?.audience, audience);
        yield* toolCall(work, wake!.threadId);
        if (status === "completed") {
          const projection = yield* threads.getThreadProjection(wake!.threadId);
          const providerTurn = projection.providerTurns[0]!;
          const now = yield* DateTime.now;
          const ordinal = projection.turnItems.at(-1)!.ordinal;
          const base = {
            threadId: wake!.threadId,
            runId: projection.runs[0]!.id,
            nodeId: providerTurn.nodeId,
            providerThreadId: providerTurn.providerThreadId,
            providerTurnId: providerTurn.id,
            nativeItemRef: null,
            parentItemId: null,
            status: "completed" as const,
            title: null,
            startedAt: now,
            completedAt: now,
            updatedAt: now,
          };
          const segment = (id: string, ordinal: number, text: string) => ({
            ...base,
            id: TurnItemId.make(id),
            ordinal,
            type: "assistant_message" as const,
            messageId: MessageId.make(id),
            text,
            streaming: false,
          });
          yield* (yield* EventSink.EventSinkV2).write({
            events: [
              segment("progress-note", ordinal + 1, "Checking the quote."),
              {
                ...base,
                id: TurnItemId.make("quote-tool"),
                ordinal: ordinal + 2,
                type: "dynamic_tool" as const,
                toolName: "fixture_tool",
                input: {},
              },
              segment("pending-reply", ordinal + 3, "The quote is ready."),
            ].map((payload) => ({
              id: EventId.make(payload.id),
              threadId: base.threadId,
              occurredAt: now,
              type: "turn-item.updated" as const,
              payload,
            })),
          });
        }
        const cards = sql`SELECT substr(m.client_message_id, 6) AS id, w.chat_id AS chat, w.type,
          json_extract(w.state_json, '$.outcome.title') AS outcome, json_extract(w.state_json, '$.outcome.text') AS text,
          CASE WHEN json_extract(w.state_json, '$.detail') LIKE 'Last note:%'
            THEN substr(json_extract(w.state_json, '$.detail'), 1,
              instr(json_extract(w.state_json, '$.detail'), char(10)) - 1) END AS detail
          FROM avalon_widgets w JOIN avalon_messages m ON m.org_id = w.org_id AND m.message_id = w.message_id
          WHERE w.org_id = ${orgId} ORDER BY m.seq`;
        const first = {
          id: `${STORED_ID.quietRun}${wake!.id}:1`,
          chat: "direct",
          type: "choice",
          outcome: null,
          text: null,
          detail: audience === "shared" ? "Last note: “Checking the quote.”" : null,
        };
        yield* TestClock.adjust("14 minutes");
        assert.deepStrictEqual(yield* cards, []);
        yield* TestClock.adjust("1 minute");
        assert.deepStrictEqual(yield* cards, [first]);
        // Each card names its agent, so two stacked in a group don't read alike.
        assert.deepStrictEqual(
          yield* sql`SELECT json_extract(state_json, '$.question') AS question FROM avalon_widgets
            WHERE org_id = ${orgId}`,
          [
            {
              question:
                "Lead is still working on “Invented question”: no sign of progress for 15 minutes. Keep going or stop?",
            },
          ],
        );
        assert.deepStrictEqual(
          yield* sql`SELECT status FROM avalon_wakeups WHERE org_id = ${orgId}`,
          [{ status: "running" }],
        );
        assert.deepStrictEqual(
          (yield* threads.getThreadProjection(wake!.threadId)).runs.map((entry) => entry.status),
          ["running"],
        );
        if (status === "interrupted") {
          const projection = yield* threads.getThreadProjection(wake!.threadId);
          yield* threads.interruptThread({
            projectId: projection.thread.projectId,
            threadId: wake!.threadId,
            runId: projection.runs[0]!.id,
            commandId: CommandId.make("stop-quiet-run"),
          });
          yield* (yield* EffectWorker.OrchestrationEffectWorkerV2).drain();
        } else if (status === "quiet") {
          const marks = sql`SELECT status, quiet_since IS NOT NULL AS quiet FROM avalon_wakeups`;
          assert.deepStrictEqual(yield* marks, [{ status: "running", quiet: 1 }]);
          yield* TestClock.adjust("45 minutes");
          const second = { ...first, id: `${STORED_ID.quietRun}${wake!.id}:2` };
          const replaced = { ...first, outcome: "No answer", text: "It kept going." };
          assert.deepStrictEqual(yield* cards, [replaced, second]);
          yield* TestClock.adjust("15 minutes");
          assert.deepStrictEqual(yield* cards, [replaced, second]);
          assert.deepStrictEqual(yield* marks, [{ status: "running", quiet: 1 }]);
          assert.strictEqual(
            (yield* threads.getThreadProjection(wake!.threadId)).runs[0]?.status,
            "running",
          );
          yield* Deferred.succeed(hold, undefined);
          yield* Fiber.join(fiber);
          assert.deepStrictEqual(yield* marks, [{ status: "completed", quiet: 0 }]);
          assert.deepStrictEqual(yield* cards, [replaced, { ...second, outcome: title, text }]);
          return;
        } else yield* Deferred.succeed(hold, undefined);
        yield* Fiber.join(fiber);
        assert.deepStrictEqual(yield* cards, [{ ...first, outcome: title, text }]);
        if (status === "completed") {
          if (audience === "owner_only") yield* joinQuietRunChat();
          const chat = yield* ChatService.AvalonChatService;
          const history = yield* chat.history(quietRunTeammate, {
            chatId: AvalonChatId.make("direct"),
            beforeSeq: 10,
            limit: 10,
          });
          assert.lengthOf(history.widgets, audience === "owner_only" ? 0 : 1);
          for (const widget of history.widgets)
            assert.include(
              (widget.state as { detail: string }).detail,
              "Last note: “Checking the quote.”",
            );
        }
        assert.lengthOf(completions, 1);
        assert.strictEqual(completions[0]?.stopped, status === "interrupted");
      }).pipe(
        Effect.provide(
          harnessWith(
            {
              entered,
              holdRunning: hold,
              work,
              failed: status === "failed",
              untilInterrupted: status === "interrupted",
            },
            chatLayers.pipe(Layer.provideMerge(bridge)),
          ),
        ),
      );
    }).pipe(provideDeterministicTestRuntime),
  );

  it.effect("posts only the answer to a message sent while a stopped run is winding down", () =>
    Effect.gen(function* () {
      const holdInterrupt = yield* Deferred.make<void>();
      const checked = yield* Deferred.make<void>();
      const continueSteer = yield* Deferred.make<void>();
      const holdRunning = yield* Deferred.make<void>();
      const entered = yield* Queue.unbounded<ThreadId>();
      const steered = yield* Queue.unbounded<{ runId: string; messageId: string }>();
      const journal: Array<string> = [];
      const oldReply = "The Tidewater Freight invoice is ready at 48,000.";
      const newReply = "The Tidewater Freight invoice is ready at 42,000.";
      const writer = Layer.mock(Writer.MemoryWriter)({
        appendJournal: (_org, _wakeup, lines) =>
          Effect.sync(() => {
            journal.push(...lines);
          }),
        staged: () => Effect.succeed(false),
        commitWakeup: () => Effect.succeed({ commit: "none" }),
        discard: () => Effect.void,
      });
      let afterSteerClaim = Effect.void;
      yield* Effect.gen(function* () {
        yield* privateRequest("first");
        const sql = yield* SqlClient.SqlClient;
        yield* sql`UPDATE avalon_orgs SET name = 'Tidewater Freight' WHERE org_id = ${orgId}`;
        yield* sql`UPDATE avalon_people SET display_name = 'Rhea' WHERE org_id = ${orgId}`;
        yield* sql`UPDATE avalon_leads SET name = 'Ada' WHERE org_id = ${orgId}`;
        yield* sql`UPDATE avalon_agents SET display_name = 'Ada' WHERE org_id = ${orgId}`;
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        const threads = yield* ThreadManagement.ThreadManagementService;
        const stop = yield* AvalonStop.AvalonStop;
        yield* stop.attach(yield* AvalonStop.makeFanOut(Option.none()));

        const first = yield* run();
        const threadId = yield* Queue.take(entered);
        const [wake] = yield* sql<{ wakeupId: AvalonWakeupId }>`SELECT wakeup_id AS "wakeupId"
          FROM avalon_wakeups WHERE org_id = ${orgId}`;
        const running = yield* threads
          .streamStoredEventsFrom({
            threadId,
            afterSequence: 0,
            eventType: "provider-turn.updated",
          })
          .pipe(
            Stream.map(({ event }) => event),
            Stream.filter(
              (event) =>
                event.type === "provider-turn.updated" && event.payload.status === "running",
            ),
            Stream.take(1),
            Stream.runCollect,
            Effect.map((events) => events[0]!),
          );
        assert(running.type === "provider-turn.updated");
        const say = Effect.fn("test.say")(function* (id: string) {
          const message = yield* ownerSays(id, "direct");
          yield* sql`UPDATE avalon_chats SET last_seq = (
            SELECT MAX(seq) FROM avalon_messages WHERE org_id = ${orgId} AND chat_id = 'direct')
            WHERE org_id = ${orgId} AND chat_id = 'direct'`;
          yield* queue.enqueue(message);
        });
        yield* say("before-stop");
        yield* Queue.take(steered);
        const projection = yield* threads.getThreadProjection(threadId);
        const root = projection.runs[0]!;
        const now = yield* DateTime.now;
        const item = {
          id: TurnItemId.make("tidewater-held"),
          threadId,
          runId: root.id,
          nodeId: running.payload.nodeId,
          providerThreadId: running.payload.providerThreadId,
          providerTurnId: running.payload.id,
          nativeItemRef: null,
          parentItemId: null,
          ordinal: projection.turnItems.at(-1)!.ordinal + 1,
          status: "completed" as const,
          title: null,
          startedAt: now,
          completedAt: now,
          updatedAt: now,
          type: "assistant_message" as const,
          messageId: MessageId.make("tidewater-held"),
          text: oldReply,
          streaming: false,
        };
        yield* (yield* EventSink.EventSinkV2).write({
          events: [
            {
              id: EventId.make(item.id),
              threadId,
              occurredAt: now,
              type: "turn-item.updated",
              payload: item,
            },
          ],
        });

        assert.deepStrictEqual(
          yield* stop.interrupt(
            [{ _tag: "person", orgId, personId: AvalonPersonId.make("owner") }],
            {
              orgId,
              wakeupId: wake!.wakeupId,
            },
          ),
          { interrupted: true },
        );
        const posted = sql`SELECT author_kind, body FROM avalon_messages
          WHERE org_id = ${orgId} AND chat_id = 'direct' AND author_kind <> 'human' ORDER BY seq`;
        const receipt = { author_kind: "system", body: "Rhea stopped Ada." };
        assert.deepStrictEqual(yield* posted, []);
        afterSteerClaim = Effect.gen(function* () {
          const rows =
            yield* sql`SELECT 1 FROM avalon_events WHERE org_id = ${orgId} AND event_id = 'after-stop'`.pipe(
              Effect.orDie,
            );
          if (rows.length === 0) return;
          yield* Deferred.succeed(checked, undefined);
          yield* Deferred.await(continueSteer);
        });
        yield* say("after-stop");
        yield* Deferred.await(checked);
        yield* Deferred.succeed(holdInterrupt, undefined);
        yield* threads
          .streamStoredEventsFrom({ threadId, afterSequence: 0, eventType: "run.updated" })
          .pipe(
            Stream.filter(
              ({ event }) =>
                event.type === "run.updated" &&
                event.payload.id === root.id &&
                event.payload.status === "interrupted",
            ),
            Stream.take(1),
            Stream.runDrain,
          );
        afterSteerClaim = Effect.void;
        yield* Deferred.succeed(continueSteer, undefined);
        yield* Effect.raceFirst(Queue.take(entered), Fiber.join(first));
        yield* Deferred.succeed(holdRunning, undefined);
        yield* Fiber.join(first);

        if ((yield* queue.readyLeads(orgId)).length > 0) yield* Fiber.join(yield* run());
        assert.deepStrictEqual(yield* posted, [receipt, { author_kind: "agent", body: newReply }]);
        assert.deepStrictEqual(journal, [`Not sent: ${cutLabel(oldReply)}`]);
        const [fresh] = yield* sql<{ wakeupId: string }>`SELECT wakeup_id AS "wakeupId"
          FROM avalon_wakeups WHERE org_id = ${orgId} AND status = 'completed'`;
        assert.isDefined(fresh);
        assert.notStrictEqual(fresh?.wakeupId, wake!.wakeupId);
        assert.deepStrictEqual(
          yield* sql`SELECT event_id, state, wakeup_id, replied_at IS NOT NULL AS answered
            FROM avalon_events WHERE org_id = ${orgId} ORDER BY event_id`,
          [
            { event_id: "after-stop", state: "done", wakeup_id: fresh?.wakeupId, answered: 1 },
            { event_id: "before-stop", state: "done", wakeup_id: wake!.wakeupId, answered: 0 },
            { event_id: "first", state: "done", wakeup_id: wake!.wakeupId, answered: 0 },
          ],
        );
      }).pipe(
        Effect.provide(
          harnessWith(
            {
              untilInterrupted: (ordinal) => ordinal === 1,
              holdInterrupt,
              holdRunning,
              replyText: newReply,
              providerSteers: steered,
              onTurn: ({ threadId }) => Queue.offer(entered, threadId).pipe(Effect.asVoid),
              afterSteerClaim: Effect.suspend(() => afterSteerClaim),
              writer,
            },
            ReplyBridge.layer.pipe(Layer.provideMerge(chatLayers)),
          ),
        ),
      );
    }).pipe(provideDeterministicTestRuntime),
  );

  it.effect("marks a quiet notice run and clears the mark when it finishes", () =>
    Effect.gen(function* () {
      const holdRunning = yield* Deferred.make<void>();
      const work = yield* Queue.unbounded<void>();
      yield* Effect.gen(function* () {
        yield* seed;
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        const sql = yield* SqlClient.SqlClient;
        yield* queue.enqueue(event("quiet-notice"));
        const fiber = yield* run();
        const [wake] = yield* sql<{ threadId: ThreadId }>`
          SELECT thread_id AS "threadId" FROM avalon_wakeups`;
        yield* toolCall(work, wake!.threadId);
        const lastActivity = yield* Clock.currentTimeMillis;
        yield* TestClock.adjust("15 minutes");
        assert.deepStrictEqual(
          yield* sql`SELECT status, quiet_since FROM avalon_wakeups WHERE org_id = ${orgId}`,
          [{ status: "running", quiet_since: lastActivity }],
        );
        assert.deepStrictEqual(
          yield* sql`SELECT type FROM avalon_widgets WHERE org_id = ${orgId}`,
          [],
        );
        yield* TestClock.adjust("4 minutes");
        yield* toolCall(work, wake!.threadId);
        yield* Deferred.succeed(holdRunning, undefined);
        yield* Fiber.join(fiber);
        assert.deepStrictEqual(
          yield* sql`SELECT status, quiet_since FROM avalon_wakeups WHERE org_id = ${orgId}`,
          [{ status: "completed", quiet_since: null }],
        );
      }).pipe(Effect.provide(harness({ holdRunning, work })));
    }).pipe(provideDeterministicTestRuntime),
  );

  it.effect(
    "stops a run stuck on failing tool calls and frees the agent; a success in between resets the count",
    () =>
      Effect.gen(function* () {
        const domainEvents = yield* Queue.unbounded<OrchestrationV2DomainEvent>();
        yield* Effect.gen(function* () {
          yield* seed;
          const sql = yield* SqlClient.SqlClient;
          yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(event("refused-loop"));
          const fiber = yield* run();
          const [wake] = yield* sql<{ threadId: string }>`
            SELECT thread_id AS "threadId" FROM avalon_wakeups WHERE org_id = ${orgId}`;
          const threadId = ThreadId.make(wake!.threadId);
          let calls = 0;
          const tool = (status: "failed" | "completed", repeats = 1) =>
            Effect.gen(function* () {
              for (let index = 0; index < repeats; index++) {
                const now = yield* DateTime.now;
                const id = TurnItemId.make(`refused-${++calls}`);
                // A provider updates an item more than once; each call counts once.
                for (const update of [1, 2])
                  yield* Queue.offer(domainEvents, {
                    id: EventId.make(`${id}-${update}`),
                    threadId,
                    occurredAt: now,
                    type: "turn-item.updated",
                    payload: {
                      id,
                      threadId,
                      runId: null,
                      nodeId: null,
                      providerThreadId: null,
                      providerTurnId: null,
                      nativeItemRef: null,
                      parentItemId: null,
                      ordinal: 100 + calls,
                      status,
                      title: null,
                      startedAt: now,
                      completedAt: now,
                      updatedAt: now,
                      type: "dynamic_tool",
                      toolName: "avalon_send",
                      input: {},
                    },
                  });
              }
              yield* TestClock.adjust("1 second");
            });
          yield* tool("failed", AVALON_MAX_CONSECUTIVE_REFUSALS - 1);
          yield* tool("completed");
          yield* tool("failed", AVALON_MAX_CONSECUTIVE_REFUSALS - 1);
          assert.isUndefined(fiber.pollUnsafe(), "a success between keeps normal work running");
          yield* tool("failed");
          yield* Fiber.join(fiber);
          assert.deepStrictEqual(
            yield* sql`SELECT status FROM avalon_wakeups WHERE org_id = ${orgId}`,
            [{ status: "interrupted" }],
          );
          // Settled, not requeued: the loop doesn't start again on the next wake-up.
          assert.deepStrictEqual(
            yield* sql`SELECT state FROM avalon_events WHERE event_id = 'refused-loop'`,
            [{ state: "done" }],
          );
        }).pipe(Effect.provide(harness({ untilInterrupted: true, domainEvents })));
      }).pipe(provideDeterministicTestRuntime),
  );

  it.effect.each(["mark", "clear"] as const)(
    "finishes when the advisory quiet %s write fails",
    (write) =>
      Effect.gen(function* () {
        const holdRunning = yield* Deferred.make<void>();
        const work = yield* Queue.unbounded<void>();
        yield* Effect.gen(function* () {
          yield* seed;
          const sql = yield* SqlClient.SqlClient;
          yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(event("quiet-write-failure"));
          const fiber = yield* run();
          const [wakeup] = yield* sql<{ threadId: string }>`
            SELECT thread_id AS "threadId" FROM avalon_wakeups WHERE org_id = ${orgId}`;
          const threadId = ThreadId.make(wakeup!.threadId);
          yield* toolCall(work, threadId);
          if (write === "clear") yield* TestClock.adjust("15 minutes");
          yield* sql`CREATE TEMP TRIGGER reject_quiet_write BEFORE UPDATE OF quiet_since ON avalon_wakeups
            WHEN NEW.quiet_since IS ${sql.literal(write === "mark" ? "NOT NULL" : "NULL")}
            BEGIN SELECT RAISE(ABORT, 'fixture quiet write failed'); END`;
          if (write === "mark") yield* TestClock.adjust("15 minutes");
          assert.isUndefined(fiber.pollUnsafe());
          yield* Deferred.succeed(holdRunning, undefined);
          yield* Fiber.join(fiber);
          assert.deepStrictEqual(
            yield* sql`SELECT status, quiet_since IS NOT NULL AS marked FROM avalon_wakeups
              WHERE org_id = ${orgId}`,
            [{ status: "completed", marked: write === "clear" ? 1 : 0 }],
          );
          yield* sql`DROP TRIGGER reject_quiet_write`;
        }).pipe(Effect.provide(harness({ holdRunning, work })));
      }).pipe(provideDeterministicTestRuntime),
  );

  it.effect.each([
    { continuationLink: "restartContinuationOfRunId", turnStarted: true },
    { continuationLink: "usageLimitContinuationOfRunId", turnStarted: true },
    { continuationLink: "restartContinuationOfRunId", turnStarted: false },
  ] as const)(
    "recovers wake-ups without relaunching ($continuationLink, turn started: $turnStarted)",
    ({ continuationLink, turnStarted }) =>
      Effect.gen(function* () {
        yield* seed;
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        const sql = yield* SqlClient.SqlClient;
        yield* queue.enqueue(event("abandoned"));
        yield* TestClock.adjust("20 seconds");
        yield* Effect.scoped(
          queue.claim({
            orgId,
            agentId,
            wakeupId: AvalonWakeupId.make("abandoned"),
            model: "test",
          }),
        );
        const missingThread = ThreadId.make("provisional-thread");
        yield* (yield* AvalonIdentity.AvalonIdentity).registerAgentThread({
          orgId,
          agentId,
          threadId: missingThread,
        });
        yield* sql`UPDATE avalon_leads SET thread_id = ${missingThread} WHERE org_id = ${orgId} AND agent_id = ${agentId}`;
        yield* sql`UPDATE avalon_wakeups SET thread_id = ${missingThread} WHERE org_id = ${orgId} AND wakeup_id = 'abandoned'`;
        yield* sql`INSERT INTO avalon_lead_tool_calls (org_id, wakeup_id, call_key, request_hash) VALUES (${orgId}, 'abandoned', 'item:test', 'hash')`;
        const recoveryWriter = Layer.mock(Writer.MemoryWriter)({
          commitWakeup: () =>
            Effect.fail(new Writer.MemoryWriteRejected({ reason: "fixture commit failure" })),
          discard: () => Effect.void,
        });
        yield* WakeupRunner.WakeupRunner.pipe(
          Effect.flatMap((recovery) => recovery.recover),
          Effect.provide(Layer.fresh(WakeupRunner.layer).pipe(Layer.provide(recoveryWriter))),
        );
        assert.deepStrictEqual(yield* sql`SELECT attempts, not_before FROM avalon_events`, [
          { attempts: 0, not_before: null },
        ]);
        assert.deepStrictEqual(yield* sql`SELECT thread_id FROM avalon_leads`, [
          { thread_id: null },
        ]);
        assert.deepStrictEqual(yield* sql`SELECT status FROM avalon_wakeups`, [
          { status: "interrupted" },
        ]);
        yield* Fiber.join(yield* run());
        // Reconstruct a crash before the atomic usage capture and charge committed.
        yield* sql`DELETE FROM avalon_budget_charges WHERE org_id = ${orgId}`;
        yield* sql`UPDATE avalon_budget SET lead_units = 0 WHERE org_id = ${orgId}`;
        yield* sql`UPDATE avalon_wakeups SET status = 'running', ended_at = NULL, tokens_json = NULL, quiet_since = 1 WHERE status = 'completed'`;
        yield* sql`UPDATE avalon_events SET state = 'claimed' WHERE state = 'done'`;
        const continuationRoute = {
          instanceId: ProviderInstanceId.make("fixture-continuation-account"),
          model: "fixture-continuation-model",
        };
        yield* TestClock.adjust("1 second");
        const startedAt = yield* Clock.currentTimeMillis;
        const checkedAt = DateTime.formatIso(DateTime.makeUnsafe(startedAt));
        const resetsAt = DateTime.formatIso(
          DateTime.makeUnsafe(startedAt + 7 * 24 * 60 * 60 * 1000),
        );
        const [root] = yield* sql<{ runId: string }>`
          SELECT run_id AS "runId" FROM orchestration_v2_projection_runs ORDER BY ordinal`;
        yield* sql`INSERT INTO orchestration_v2_projection_runs (run_id, thread_id, ordinal, provider,
            provider_thread_id, status, requested_at, completed_at, payload_json, provider_instance_id)
          SELECT 'restart-continuation', thread_id, ordinal + 1, provider, provider_thread_id, status,
            requested_at, completed_at, json_set(payload_json, '$.id', 'restart-continuation',
              '$.ordinal', ordinal + 1, ${`$.${continuationLink}`}, run_id,
              '$.activeAttemptId', 'restart-attempt',
              '$.providerInstanceId', ${continuationRoute.instanceId},
              '$.modelSelection.instanceId', ${continuationRoute.instanceId},
              '$.modelSelection.model', ${continuationRoute.model}), ${continuationRoute.instanceId}
          FROM orchestration_v2_projection_runs WHERE run_id = ${root!.runId}`;
        yield* sql`INSERT INTO orchestration_v2_projection_run_attempts (attempt_id, thread_id, run_id,
            attempt_ordinal, root_node_id, provider, provider_thread_id, provider_turn_id, status,
            payload_json, provider_instance_id)
          SELECT 'restart-attempt', thread_id, 'restart-continuation', attempt_ordinal, root_node_id,
            provider, provider_thread_id, 'restart-turn', status, json_set(payload_json,
              '$.id', 'restart-attempt', '$.runId', 'restart-continuation',
              '$.providerTurnId', 'restart-turn',
              '$.providerInstanceId', ${continuationRoute.instanceId}), ${continuationRoute.instanceId}
          FROM orchestration_v2_projection_run_attempts WHERE run_id = ${root!.runId}`;
        yield* sql`INSERT INTO orchestration_v2_projection_provider_turns (provider_turn_id, thread_id,
            provider_thread_id, node_id, run_attempt_id, ordinal, status, started_at, completed_at,
            payload_json)
          SELECT 'restart-turn', thread_id, provider_thread_id, node_id, 'restart-attempt', ordinal + 1,
            status, ${startedAt}, completed_at, json_set(payload_json, '$.id', 'restart-turn',
              '$.runAttemptId', 'restart-attempt', '$.ordinal', ordinal + 1, '$.startedAt', ${checkedAt})
          FROM orchestration_v2_projection_provider_turns WHERE run_attempt_id IN (
            SELECT attempt_id FROM orchestration_v2_projection_run_attempts
            WHERE run_id = ${root!.runId})`;
        const [stale] = yield* sql<{ wakeupId: AvalonWakeupId; threadId: ThreadId; runId: RunId }>`
          SELECT wakeup_id AS "wakeupId", thread_id AS "threadId", run_id AS "runId"
          FROM avalon_wakeups WHERE org_id = ${orgId} AND status = 'running'`;
        yield* sql`INSERT INTO avalon_chat_members
          (member_id, org_id, chat_id, principal_kind, agent_id, role, joined_at)
          VALUES ('owner-chat-lead', ${orgId}, 'owner-chat', 'agent', ${agentId}, 'member',
            '2026-11-08T00:00:00.000Z')`;
        yield* postQuietRunCard(
          {
            ...stale!,
            orgId,
            agentId,
            ask: 1,
            lane: {
              chatId: AvalonChatId.make("owner-chat"),
              mode: "reply",
              owed: true,
              voice: "text",
              leadName: "Lead",
            },
          },
          yield* ThreadManagement.ThreadManagementService,
          stale!,
        );
        const provider = {
          ...backgroundProvider,
          auth: { status: "authenticated", email: "continuation@example.invalid" },
          displayName: "Continuation account",
          checkedAt,
          instanceId: continuationRoute.instanceId,
          usageLimits: {
            checkedAt,
            windows: [
              {
                id: "seven_day",
                kind: "weekly",
                label: "Weekly",
                modelIds: [continuationRoute.model],
                usedPercent: 85,
                resetsAt,
              },
            ],
          },
        } satisfies ServerProvider;
        const recoveredRunner = yield* WakeupRunner.WakeupRunner.pipe(
          Effect.provide(
            Layer.fresh(WakeupRunner.layer).pipe(
              Layer.provide(ProviderRegistryMock.layer([provider])),
            ),
          ),
        );
        if (!turnStarted) {
          yield* sql`UPDATE orchestration_v2_projection_provider_turns
            SET started_at = NULL, payload_json = json_set(payload_json, '$.startedAt', NULL)
            WHERE thread_id = ${stale!.threadId}`;
        }
        yield* recoveredRunner.recover;
        yield* recoveredRunner.recover;
        assert.deepStrictEqual(
          yield* sql`SELECT json_extract(state_json, '$.outcome.title') AS title FROM avalon_widgets
            WHERE org_id = ${orgId} AND chat_id = 'owner-chat' AND type = 'choice'`,
          [{ title: "Finished" }],
        );
        const [usageRow] = yield* sql<{
          tokens_json: string;
        }>`SELECT tokens_json FROM avalon_wakeups WHERE status = 'completed'`;
        assert.strictEqual((yield* decodeUsage(usageRow!.tokens_json)).length, 2);
        assert.deepStrictEqual(
          yield* sql`SELECT quiet_since FROM avalon_wakeups WHERE org_id = ${orgId} AND status = 'completed'`,
          [{ quiet_since: null }],
        );
        assert.strictEqual((yield* (yield* Budget.AvalonBudget).get(orgId)).leadUnits, 111);
        const planStatus = yield* sql<{ state: string; source: string; sentence: string }>`
          SELECT state, source, sentence FROM avalon_host_status
          WHERE org_id = ${orgId} AND area = 'provider_plan'`;
        if (turnStarted) {
          assert.lengthOf(planStatus, 1);
          assert.include(planStatus[0], { state: "needs_attention" });
          assert.match(planStatus[0]!.source, /^fixture-continuation-account:/);
          assert.match(
            planStatus[0]!.sentence,
            /^Continuation account has used 85% of this week's plan/,
          );
        } else {
          assert.isEmpty(planStatus);
        }
        const planNotices = yield* sql<{ body: string }>`SELECT body FROM avalon_messages
          WHERE org_id = ${orgId} AND message_id LIKE ${`${STORED_ID.planWarning}%`}`;
        if (turnStarted) {
          assert.lengthOf(planNotices, 1);
          assert.match(
            planNotices[0]!.body,
            /^Continuation account has used 85% of this week's plan\./,
          );
        } else {
          assert.isEmpty(planNotices);
        }
        assert.deepStrictEqual(yield* sql`SELECT status FROM avalon_wakeups ORDER BY status`, [
          { status: "completed" },
          { status: "interrupted" },
        ]);
        const [row] = yield* sql<{ thread_id: string }>`SELECT thread_id FROM avalon_leads`;
        const projection =
          yield* (yield* ThreadManagement.ThreadManagementService).getThreadProjection(
            ThreadId.make(row!.thread_id),
          );
        // The wake-up's run and its continuation: recovery launched nothing.
        assert.strictEqual(projection.runs.length, 2);
        assert.deepStrictEqual(yield* sql`SELECT state, attempts FROM avalon_events`, [
          { state: "done", attempts: 0 },
        ]);
      }).pipe(Effect.provide(harnessWith({}, chatLayers)), provideDeterministicTestRuntime),
  );

  it.effect.each(["interrupted", "cancelled"] as const)(
    "keeps an unanswered human message when the previous run is %s at recovery",
    (status) =>
      Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        yield* queue.enqueue(event("machine"));
        yield* Fiber.join(yield* run());
        for (const id of ["answered", "waiting"]) yield* queue.enqueue(yield* ownerSays(id));
        // The runtime reconciled the interrupted run before Avalon recovered its claim.
        yield* sql`UPDATE orchestration_v2_projection_runs SET status = ${status},
        payload_json = json_set(payload_json, '$.status', ${status})`;
        yield* sql`UPDATE avalon_wakeups SET status = 'running', ended_at = NULL, settled_at = NULL`;
        yield* sql`UPDATE avalon_events SET state = 'claimed',
        wakeup_id = (SELECT wakeup_id FROM avalon_wakeups WHERE org_id = ${orgId}),
        replied_at = CASE WHEN event_id = 'answered' THEN 1 ELSE NULL END`;
        yield* TestClock.adjust("25 hours");
        const recovery = yield* WakeupRunner.WakeupRunner;
        yield* recovery.recover;
        yield* recovery.recover;
        assert.deepStrictEqual(
          yield* sql`SELECT event_id, state, attempts FROM avalon_events ORDER BY event_id`,
          [
            { event_id: "answered", state: "done", attempts: 0 },
            {
              event_id: "machine",
              state: status === "cancelled" ? "queued" : "done",
              attempts: status === "cancelled" ? 1 : 0,
            },
            { event_id: "waiting", state: "queued", attempts: 0 },
          ],
        );
      }).pipe(Effect.provide(harness()), provideDeterministicTestRuntime),
  );

  it.effect.each(["projection", "decode"] as const)(
    "finalizes recovery after a %s failure instead of retrying forever",
    (failure) =>
      Effect.gen(function* () {
        yield* seed;
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        const sql = yield* SqlClient.SqlClient;
        yield* queue.enqueue(event("recovery-failure"));
        yield* Fiber.join(yield* run());
        yield* sql`UPDATE avalon_wakeups SET status = 'running', ended_at = NULL`;
        yield* sql`UPDATE avalon_events SET state = 'claimed'`;
        if (failure === "decode") yield* sql`UPDATE avalon_wakeups SET run_id = ''`;
        const threads = yield* ThreadManagement.ThreadManagementService;
        const runner = yield* WakeupRunner.WakeupRunner.pipe(
          Effect.provide(Layer.fresh(WakeupRunner.layer)),
          Effect.provideService(ThreadManagement.ThreadManagementService, {
            ...threads,
            getThreadRecords: () => Effect.die("projection unavailable"),
          }),
        );
        yield* runner.recover;
        yield* runner.recover;
        assert.deepStrictEqual(yield* sql`SELECT status FROM avalon_wakeups`, [
          { status: "failed" },
        ]);
        assert.deepStrictEqual(yield* sql`SELECT state, attempts FROM avalon_events`, [
          { state: "queued", attempts: 1 },
        ]);
      }).pipe(Effect.provide(harness()), provideDeterministicTestRuntime),
  );

  it.effect("wakes another lead while the first has a held queued run", () =>
    Effect.gen(function* () {
      yield* seed;
      const queue = yield* AvalonEventQueue.AvalonEventQueue;
      const sql = yield* SqlClient.SqlClient;
      yield* queue.enqueue(event("first"));
      yield* Fiber.join(yield* run());
      const [lead] = yield* sql<{ thread_id: string }>`SELECT thread_id FROM avalon_leads`;
      const threadId = ThreadId.make(lead!.thread_id);
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      yield* orchestrator.dispatch({
        type: "thread.stop",
        commandId: CommandId.make("hold"),
        threadId,
      });
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make("held-message"),
        threadId,
        messageId: MessageId.make("held-message"),
        text: "Held",
        attachments: [],
        dispatchMode: { type: "queue_after_active" },
        createdBy: "user",
        creationSource: "web",
      });
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make("held-second"),
        threadId,
        messageId: MessageId.make("held-second"),
        text: "Held",
        attachments: [],
        dispatchMode: { type: "queue_after_active" },
        createdBy: "user",
        creationSource: "web",
      });
      yield* orchestrator.dispatch({
        type: "thread.stop",
        commandId: CommandId.make("hold-queue"),
        threadId,
      });
      assert.strictEqual(
        (yield* orchestrator.getThreadProjection(threadId)).runs.at(-1)!.status,
        "queued",
      );
      yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
        SELECT 'lead-z', org_id, display_name, role, owner_person_id, created_at FROM avalon_agents WHERE agent_id = 'lead'`;
      yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level_since, models_json, worker_projects_json, owner_chat_id)
        SELECT 'lead-z', org_id, name, level_since, models_json, worker_projects_json, owner_chat_id FROM avalon_leads WHERE agent_id = 'lead'`;
      yield* queue.enqueue(event("busy"));
      yield* queue.enqueue({ ...event("other"), agentId: AvalonAgentId.make("lead-z") });
      yield* TestClock.adjust("20 seconds");
      const next = (yield* queue.readyLeads(orgId))[0];
      assert.strictEqual(next?.agentId, "lead-z");
      yield* Fiber.join(
        yield* (yield* WakeupRunner.WakeupRunner)
          .runOnce(orgId, next!.agentId)
          .pipe(Effect.forkChild),
      );
      assert.deepStrictEqual(yield* sql`SELECT state FROM avalon_events WHERE event_id = 'other'`, [
        { state: "done" },
      ]);
      assert.deepStrictEqual(yield* sql`SELECT state FROM avalon_events WHERE event_id = 'busy'`, [
        { state: "queued" },
      ]);
    }).pipe(Effect.provide(harness()), provideDeterministicTestRuntime),
  );

  it.effect("runs two leads' wake-ups at the same time", () =>
    Effect.gen(function* () {
      const holdRunning = yield* Deferred.make<void>();
      const enteredThreads = yield* Queue.unbounded<ThreadId>();
      yield* Effect.gen(function* () {
        yield* seed;
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        const runner = yield* WakeupRunner.WakeupRunner;
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
          SELECT 'lead-z', org_id, display_name, role, owner_person_id, created_at FROM avalon_agents WHERE agent_id = 'lead'`;
        yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level_since, models_json, worker_projects_json, owner_chat_id)
          SELECT 'lead-z', org_id, name, level_since, models_json, worker_projects_json, owner_chat_id FROM avalon_leads WHERE agent_id = 'lead'`;
        yield* queue.enqueue(event("first"));
        yield* queue.enqueue({ ...event("other"), agentId: AvalonAgentId.make("lead-z") });
        yield* runner.start;
        yield* TestClock.adjust("20 seconds");
        const entered = [yield* Queue.take(enteredThreads), yield* Queue.take(enteredThreads)];
        assert.notStrictEqual(entered[0], entered[1]);
        assert.deepStrictEqual(
          yield* sql`SELECT agent_id FROM avalon_wakeups WHERE org_id = ${orgId} AND status = 'running' ORDER BY agent_id`,
          [{ agent_id: "lead" }, { agent_id: "lead-z" }],
        );
        yield* Deferred.succeed(holdRunning, undefined);
        while (true) {
          const changed = yield* queue.changes(orgId);
          const running =
            yield* sql`SELECT wakeup_id FROM avalon_wakeups WHERE org_id = ${orgId} AND status = 'running' ORDER BY wakeup_id`;
          if (running.length === 0) break;
          yield* changed;
        }
        assert.deepStrictEqual(yield* sql`SELECT state FROM avalon_events ORDER BY event_id`, [
          { state: "done" },
          { state: "done" },
        ]);
      }).pipe(
        Effect.provide(
          harness({
            holdRunning,
            onTurn: ({ threadId }) => Queue.offer(enteredThreads, threadId).pipe(Effect.asVoid),
          }),
        ),
      );
    }).pipe(provideDeterministicTestRuntime),
  );

  it.effect("reads running spend from the wake-up's projected T3 attempts", () =>
    Effect.gen(function* () {
      yield* seed;
      const chatId = "owner-chat";
      const message = yield* ownerSays("spend", chatId);
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE avalon_chats SET last_seq = 1 WHERE org_id = ${orgId} AND chat_id = ${chatId}`;
      yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(message);
      yield* Fiber.join(yield* run());
      // T3 has persisted the last usage, but Avalon has not yet settled its wake-up.
      yield* sql`UPDATE avalon_wakeups SET status = 'running', ended_at = NULL WHERE org_id = ${orgId}`;
      yield* sql`INSERT INTO avalon_budget_limits (org_id, limits_json)
        VALUES (${orgId}, '{"leadUnits":100,"workerUnits":null}')`;
      yield* Layer.build(
        RunningSpend.layer.pipe(
          Layer.provide(Layer.succeed(Scheduler, { register: (_name, job) => Effect.orDie(job) })),
        ),
      );
      const notices = yield* sql`SELECT 1 FROM avalon_messages
        WHERE org_id = ${orgId} AND message_id LIKE ${`${STORED_ID.runningSpend}%:quarter`}`;
      assert.lengthOf(notices, 1);
    }).pipe(Effect.provide(harnessWith({}, chatLayers)), provideDeterministicTestRuntime),
  );

  it.effect("steers a second message in the lane into the running turn, in the same wake-up", () =>
    Effect.gen(function* () {
      const wholeThreadReads: Array<ThreadId> = [];
      const holdRunning = yield* Deferred.make<void>();
      const providerSteers = yield* Queue.unbounded<{ runId: string; messageId: string }>();
      yield* Effect.gen(function* () {
        yield* seed;
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        const threads = yield* ThreadManagement.ThreadManagementService;
        const sql = yield* SqlClient.SqlClient;
        yield* queue.enqueue(yield* ownerSays("ask"));
        const running = yield* threads.streamDomainEvents.pipe(
          Stream.filter(
            (event) => event.type === "provider-turn.updated" && event.payload.status === "running",
          ),
          Stream.take(1),
          Stream.runDrain,
          Effect.forkScoped,
        );
        const fiber = yield* run();
        yield* Fiber.join(running);
        yield* queue.enqueue(yield* ownerSays("again"));
        const steered = yield* Queue.take(providerSteers);
        yield* Deferred.succeed(holdRunning, undefined);
        yield* Fiber.join(fiber);
        assert.deepStrictEqual(wholeThreadReads, [], "the wake-up read no thread's whole history");
        const [wakeup, ...others] = yield* sql<{
          wakeupId: string;
          runId: string;
          threadId: string;
          status: string;
        }>`
          SELECT wakeup_id AS "wakeupId", run_id AS "runId", thread_id AS "threadId", status
          FROM avalon_wakeups ORDER BY wakeup_id`;
        assert.lengthOf(others, 0);
        assert.strictEqual(wakeup!.status, "completed");
        assert.deepStrictEqual(steered, {
          runId: wakeup!.runId,
          messageId: AvalonIdentity.steerMessageId(AvalonWakeupId.make(wakeup!.wakeupId), 1),
        });
        // One turn answered both: the steer started no run of its own.
        const runs = (yield* threads.getThreadProjection(ThreadId.make(wakeup!.threadId))).runs;
        assert.deepStrictEqual(
          runs.map((entry) => entry.id),
          [wakeup!.runId],
        );
        assert.deepStrictEqual(
          yield* sql`SELECT event_id, state, wakeup_id FROM avalon_events ORDER BY event_id`,
          ["again", "ask"].map((id) => ({
            event_id: id,
            state: "done",
            wakeup_id: wakeup!.wakeupId,
          })),
        );
        // Answered, so no later wake-up is owed it.
        assert.deepStrictEqual(yield* queue.readyLeads(orgId), []);
      }).pipe(
        Effect.scoped,
        Effect.provide(harness({ holdRunning, providerSteers, wholeThreadReads })),
      );
    }).pipe(provideDeterministicTestRuntime),
  );

  it.effect.each(["replies", "stops"] as const)(
    "a working run owns its lane for 45 minutes, then %s",
    (ending) =>
      Effect.gen(function* () {
        const work = yield* Queue.unbounded<void>();
        const holdRunning = yield* Deferred.make<void>();
        const providerSteers = yield* Queue.unbounded<{ runId: string; messageId: string }>();
        const prompts: AvalonLeadPromptInput[] = [];
        const replyText = "The requested work is complete.";
        yield* Effect.gen(function* () {
          yield* privateRequest("long-run");
          const queue = yield* AvalonEventQueue.AvalonEventQueue;
          const sql = yield* SqlClient.SqlClient;
          const threads = yield* ThreadManagement.ThreadManagementService;
          const fiber = yield* run();
          const [wake] = yield* sql<{ id: AvalonWakeupId; threadId: ThreadId; startedAt: number }>`
            SELECT wakeup_id AS id, thread_id AS "threadId", started_at AS "startedAt" FROM avalon_wakeups`;
          assert.isDefined(wake);
          yield* toolCall(work, wake!.threadId);
          const later = ["z-first-late", "a-second-late"];
          const received: Array<{ runId: string; messageId: string }> = [];
          for (let minute = 5; minute <= 45; minute += 5) {
            yield* TestClock.setTime(wake!.startedAt + minute * 60_000);
            assert.deepStrictEqual(
              yield* sql`SELECT status FROM avalon_wakeups`,
              [{ status: "running" }],
              `wake-up status at minute ${minute}`,
            );
            yield* toolCall(work, wake!.threadId);
            if (ending === "replies" && (minute === 25 || minute === 30)) {
              const next = yield* ownerSays(later[minute === 25 ? 0 : 1]!, "direct");
              yield* sql`UPDATE avalon_chats SET last_seq = (
                SELECT MAX(seq) FROM avalon_messages WHERE org_id = ${orgId} AND chat_id = 'direct')
                WHERE org_id = ${orgId} AND chat_id = 'direct'`;
              yield* queue.enqueue({ ...next, receivedAt: yield* DateTime.now });
              received.push(yield* Queue.take(providerSteers));
            }
          }
          assert.isUndefined(fiber.pollUnsafe());
          const now = yield* Clock.currentTimeMillis;
          if (ending === "stops") {
            const stop = yield* AvalonStop.AvalonStop;
            yield* stop.attach(yield* AvalonStop.makeFanOut(Option.none()));
            assert.deepStrictEqual(
              yield* stop.interrupt(
                [{ _tag: "person", orgId, personId: AvalonPersonId.make("owner") }],
                {
                  orgId,
                  wakeupId: wake!.id,
                },
              ),
              { interrupted: true },
            );
            yield* Fiber.join(fiber);
            assert.strictEqual(yield* Clock.currentTimeMillis, now);
            assert.deepStrictEqual(yield* sql`SELECT status, ended_at FROM avalon_wakeups`, [
              { status: "interrupted", ended_at: now },
            ]);
            assert.strictEqual(
              (yield* threads.getThreadProjection(wake!.threadId)).runs[0]?.status,
              "interrupted",
            );
            return;
          }
          const projection = yield* threads.getThreadProjection(wake!.threadId);
          assert.deepStrictEqual(
            received,
            later.map((_, index) => ({
              runId: projection.runs[0]!.id,
              messageId: AvalonIdentity.steerMessageId(wake!.id, index + 1),
            })),
          );
          assert.deepStrictEqual(
            yield* sql`SELECT state, wakeup_id FROM avalon_events WHERE event_id IN ${sql.in(later)}`,
            later.map(() => ({ state: "claimed", wakeup_id: wake!.id })),
          );
          yield* Deferred.succeed(holdRunning, undefined);
          yield* Fiber.join(fiber);
          assert.deepStrictEqual(yield* sql`SELECT status, ended_at FROM avalon_wakeups`, [
            { status: "completed", ended_at: now },
          ]);
          assert.deepStrictEqual(
            yield* sql`SELECT body FROM avalon_messages WHERE org_id = ${orgId}
              AND chat_id = 'direct' AND author_kind = 'agent' AND status = 'posted' ORDER BY seq`,
            [{ body: replyText }],
          );
          assert.deepStrictEqual(
            yield* sql`SELECT state, replied_at IS NOT NULL AS answered FROM avalon_events WHERE event_id = 'long-run'`,
            [{ state: "done", answered: 1 }],
          );
          assert.deepStrictEqual(
            prompts.map((prompt) => prompt.events.map((event) => event.eventId)),
            [["long-run"]],
          );
          assert.deepStrictEqual(
            yield* sql`SELECT state FROM avalon_events WHERE event_id IN ${sql.in(later)}`,
            later.map(() => ({ state: "done" })),
          );
        }).pipe(
          Effect.provide(
            harnessWith(
              {
                work,
                prompts,
                providerSteers,
                replyText,
                ...(ending === "stops"
                  ? { untilInterrupted: true }
                  : { holdRunning: (ordinal) => (ordinal === 1 ? holdRunning : undefined) }),
              },
              ReplyBridge.layer.pipe(Layer.provideMerge(chatLayers)),
            ),
          ),
        );
      }).pipe(provideDeterministicTestRuntime),
  );

  it.effect("answers three people in their own direct chats with one agent at the same time", () =>
    Effect.gen(function* () {
      const holdOwner = yield* Deferred.make<void>();
      const ownerRunning = yield* Deferred.make<void>();
      const teammateRunning = yield* Deferred.make<void>();
      const coOwnerRunning = yield* Deferred.make<void>();
      const prompts: AvalonLeadPromptInput[] = [];
      const chatOf = new Map<ThreadId, string>();
      // Provider sessions open only in a folder that exists.
      const fs = yield* FileSystem.FileSystem;
      const folders = yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
      const leadFolder = `${folders}/memory-read-lead`;
      const teammateFolder = `${folders}/memory-read-lead-cteammate`;
      yield* fs.makeDirectory(leadFolder);
      yield* fs.makeDirectory(teammateFolder);
      const coOwnerFolder = `${folders}/memory-read-lead-ccoowner`;
      yield* fs.makeDirectory(coOwnerFolder);
      const emptied: boolean[] = [];
      const cwds = yield* Queue.unbounded<string | null>();
      const folderChats: string[] = [];
      const answer = (chat: string | undefined) =>
        chat === "teammate-direct"
          ? "Invented answer for the teammate."
          : chat === "co-owner-direct"
            ? "Invented answer for the co-owner."
            : "Invented answer for the owner.";
      yield* Effect.gen(function* () {
        yield* privateRequest("owner-ask");
        const sql = yield* SqlClient.SqlClient;
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        const at = "2026-11-08T00:00:00.000Z";
        yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
          VALUES ('teammate', ${orgId}, 'teammate', 'Teammate', ${at}, 'member'),
            ('co-owner', ${orgId}, 'co-owner', 'Co-owner', ${at}, 'co_owner')`;
        yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, direct_key, last_seq, created_at)
          VALUES ('teammate-direct', ${orgId}, 'direct', 'teammate:lead', 1, ${at}),
            ('co-owner-direct', ${orgId}, 'direct', 'co-owner:lead', 1, ${at})`;
        yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, agent_id, role, joined_at)
          VALUES ('teammate-in-direct', ${orgId}, 'teammate-direct', 'person', 'teammate', NULL, 'member', ${at}),
            ('agent-in-teammate-direct', ${orgId}, 'teammate-direct', 'agent', NULL, ${agentId}, 'member', ${at}),
            ('co-owner-in-direct', ${orgId}, 'co-owner-direct', 'person', 'co-owner', NULL, 'member', ${at}),
            ('agent-in-co-owner-direct', ${orgId}, 'co-owner-direct', 'agent', NULL, ${agentId}, 'member', ${at})`;
        yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind, author_person_id,
            author_member_id, author_role, kind, body, mentions_json, status, created_at)
          VALUES ('teammate-ask', ${orgId}, 'teammate-direct', 1, 'human', 'teammate', 'teammate-in-direct',
            'member', 'text', 'Invented teammate question', '[]', 'posted', ${at}),
          ('co-owner-ask', ${orgId}, 'co-owner-direct', 1, 'human', 'co-owner', 'co-owner-in-direct',
            'member', 'text', 'Invented co-owner question', '[]', 'posted', ${at})`;
        yield* (yield* WakeupRunner.WakeupRunner).start;
        yield* TestClock.adjust("20 seconds");
        yield* Deferred.await(ownerRunning);
        // The teammate and the co-owner write while the owner's turn runs.
        const repo = yield* AvalonChatRepository.AvalonChatRepository;
        for (const who of ["teammate", "co-owner"]) {
          yield* (yield* Floor.AvalonFloor).open(
            Option.getOrThrow(
              yield* repo.getMessage({ orgId, messageId: AvalonMessageId.make(`${who}-ask`) }),
            ),
            Option.getOrThrow(
              yield* repo.getChat({ orgId, chatId: AvalonChatId.make(`${who}-direct`) }),
            ),
          );
          yield* queue.enqueue({
            ...laneMessage(`${who}-ask`, `${who}-direct`, who, `${who}-in-direct`),
            receivedAt: yield* DateTime.now,
          });
        }
        yield* TestClock.adjust("3 seconds");
        const wakeups = () =>
          sql<{
            eventId: string;
            status: string;
            threadId: string;
            chatId: string;
            audience: string;
          }>`
            SELECT e.event_id AS "eventId", w.status, w.thread_id AS "threadId",
              w.reply_chat_id AS "chatId", w.audience
            FROM avalon_wakeups w JOIN avalon_events e ON e.why_wakeup_id = w.wakeup_id
            ORDER BY e.event_id`;
        // Within three seconds each one's turn runs beside the owner's, on its own thread, the
        // teammate's read only by them (a shared turn has no file tools).
        // Their provider starts read their folders from disk (the real project service and
        // runtime policy), which no clock step waits for: await both turns, then only timers remain.
        yield* Deferred.await(teammateRunning);
        yield* Deferred.await(coOwnerRunning);
        const both = yield* wakeups();
        assert.deepStrictEqual(
          both.map(({ eventId, status, chatId, audience }) => ({
            eventId,
            status,
            chatId,
            audience,
          })),
          [
            {
              eventId: "co-owner-ask",
              status: "running",
              chatId: "co-owner-direct",
              audience: "owner_only",
            },
            { eventId: "owner-ask", status: "running", chatId: "direct", audience: "owner_only" },
            {
              eventId: "teammate-ask",
              status: "running",
              chatId: "teammate-direct",
              audience: "shared",
            },
          ],
        );
        assert.strictEqual(new Set(both.map(({ threadId }) => threadId)).size, 3);
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        const passUntil = (statuses: ReadonlyArray<string>) =>
          Effect.gen(function* () {
            for (let second = 0; second < 120; second++) {
              const now = (yield* wakeups()).map(({ status }) => status);
              if (now.join() === statuses.join()) break;
              yield* TestClock.adjust("1 second");
              yield* worker.drain();
            }
            assert.deepStrictEqual(
              (yield* wakeups()).map(({ status }) => status),
              statuses,
            );
          });
        yield* passUntil(["completed", "running", "completed"]);
        const replies = () =>
          sql<{
            chatId: string;
            body: string;
          }>`SELECT chat_id AS "chatId", body FROM avalon_messages
            WHERE org_id = ${orgId} AND author_kind = 'agent' AND status = 'posted' ORDER BY seq, chat_id`;
        assert.sameDeepMembers(
          [...(yield* replies())],
          [
            { chatId: "teammate-direct", body: answer("teammate-direct") },
            { chatId: "co-owner-direct", body: answer("co-owner-direct") },
          ],
        );
        yield* Deferred.succeed(holdOwner, undefined);
        yield* passUntil(["completed", "completed", "completed"]);
        assert.sameDeepMembers(
          [...(yield* replies())],
          [
            { chatId: "teammate-direct", body: answer("teammate-direct") },
            { chatId: "co-owner-direct", body: answer("co-owner-direct") },
            { chatId: "direct", body: answer("direct") },
          ],
        );
        // Each turn was built from its own person's message only.
        assert.sameDeepMembers(
          prompts.map((prompt) => prompt.events.map((event) => event.eventId)),
          [["owner-ask"], ["teammate-ask"], ["co-owner-ask"]],
        );
        const chat = yield* ChatService.AvalonChatService;
        const teammate = {
          _tag: "person" as const,
          orgId,
          personId: AvalonPersonId.make("teammate"),
        };
        const peek = yield* Effect.result(
          chat.history(teammate, { chatId: AvalonChatId.make("direct"), beforeSeq: 10, limit: 10 }),
        );
        assert.isTrue(Result.isFailure(peek));
        const own = yield* chat.history(teammate, {
          chatId: AvalonChatId.make("teammate-direct"),
          beforeSeq: 10,
          limit: 10,
        });
        assert.notInclude(JSON.stringify(own), "Invented question");
        assert.notInclude(JSON.stringify(own), answer("direct"));
        // The owner's turn runs in the lead's own folder, emptied once, for it; each other turn
        // in its chat's folder, which its thread keeps and its provider session opens in.
        const threads = yield* sql<{ chatId: string; folder: string | null }>`
          SELECT w.reply_chat_id AS "chatId", json_extract(t.payload_json, '$.worktreePath') AS "folder"
          FROM avalon_wakeups w JOIN orchestration_v2_projection_threads t ON t.thread_id = w.thread_id
          ORDER BY w.reply_chat_id`;
        assert.deepStrictEqual(threads, [
          { chatId: "co-owner-direct", folder: coOwnerFolder },
          { chatId: "direct", folder: null },
          { chatId: "teammate-direct", folder: teammateFolder },
        ]);
        assert.deepStrictEqual(emptied, [true, false, false]);
        assert.sameMembers(
          [...new Set(yield* Queue.clear(cwds))],
          [leadFolder, teammateFolder, coOwnerFolder],
        );
        assert.sameMembers(folderChats, ["teammate-direct", "co-owner-direct"]);
      }).pipe(
        Effect.provide(
          harnessWith(
            {
              prompts,
              realProjects: cwds,
              prepare: (_orgId, _wakeupId, _view, turn) =>
                Effect.sync(() => {
                  emptied.push(turn?.files === true);
                  return { head: "abc", indexAsOf: DateTime.makeUnsafe(0), read: leadFolder };
                }),
              chatCheckout: (_orgId, _lead, chat) =>
                Effect.sync(() => {
                  folderChats.push(chat);
                  return chat === "teammate-direct" ? teammateFolder : coOwnerFolder;
                }),
              // A teammate's turn is shared and runs on a shared thread; the owner's started first.
              beforeTurn: (input) =>
                Effect.sync(() => {
                  if (chatOf.has(input.threadId)) return;
                  chatOf.set(
                    input.threadId,
                    input.threadId.startsWith(SHARED_THREAD_PREFIX)
                      ? "teammate-direct"
                      : chatOf.size === 0
                        ? "direct"
                        : "co-owner-direct",
                  );
                }),
              holdRunning: (_ordinal, threadId) =>
                chatOf.get(threadId) === "direct" ? holdOwner : undefined,
              onTurn: ({ threadId }) =>
                Deferred.succeed(
                  chatOf.get(threadId) === "direct"
                    ? ownerRunning
                    : chatOf.get(threadId) === "teammate-direct"
                      ? teammateRunning
                      : coOwnerRunning,
                  undefined,
                ).pipe(Effect.asVoid),
              replyText: (_ordinal, threadId) => answer(chatOf.get(threadId)),
            },
            ReplyBridge.layer.pipe(Layer.provideMerge(chatLayers)),
          ),
        ),
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer), provideDeterministicTestRuntime),
  );

  it.effect("a turn works in a folder holding only what everyone in its chat may read", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const folders = yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
      const leadFolder = `${folders}/memory-read-lead`;
      yield* fs.makeDirectory(leadFolder);
      const cwds = yield* Queue.unbounded<string | null>();
      const checkoutCalls: Array<{
        readonly chat: string;
        readonly reset: boolean;
        readonly audienceKey: string | undefined;
      }> = [];
      const filesIn = (folder: string) =>
        fs
          .readDirectory(folder, { recursive: true })
          .pipe(
            Effect.map((all) =>
              all.filter((file) => file !== ".git" && !file.startsWith(".git/")).toSorted(),
            ),
          );
      yield* Effect.gen(function* () {
        yield* privateRequest("owner-ask");
        const sql = yield* SqlClient.SqlClient;
        const at = "2026-11-08T00:00:00.000Z";
        yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
          VALUES ('teammate', ${orgId}, 'teammate', 'Teammate', ${at}, 'member')`;
        yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, direct_key, last_seq, created_at)
          VALUES ('teammate-direct', ${orgId}, 'direct', 'teammate:lead', 0, ${at})`;
        yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, title, last_seq, created_at)
          VALUES ('team-room', ${orgId}, 'team_group', 'Invented room', 0, ${at})`;
        yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, title, last_seq, created_at, task_record_id)
          VALUES ('task-room', ${orgId}, 'team_group', 'Invented task', 0, ${at}, 'invented-task')`;
        for (const chat of ["teammate-direct", "team-room", "task-room"]) {
          yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, agent_id, role, joined_at)
            VALUES (${`teammate-in-${chat}`}, ${orgId}, ${chat}, 'person', 'teammate', NULL, 'member', ${at}),
              (${`agent-in-${chat}`}, ${orgId}, ${chat}, 'agent', NULL, ${agentId}, 'member', ${at})`;
          if (chat !== "teammate-direct")
            yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, agent_id, role, joined_at)
              VALUES (${`owner-in-${chat}`}, ${orgId}, ${chat}, 'person', 'owner', NULL, 'owner', ${at})`;
        }
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        const repo = yield* AvalonChatRepository.AvalonChatRepository;
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        const settle = (done: number) =>
          Effect.gen(function* () {
            yield* TestClock.adjust("20 seconds");
            yield* (yield* WakeupRunner.WakeupRunner).runOnce(orgId, agentId);
            yield* worker.drain();
            const [row] = yield* sql<{ n: number }>`SELECT COUNT(*) AS n FROM avalon_wakeups
              WHERE org_id = ${orgId} AND status = 'completed'`;
            assert.strictEqual(row?.n ?? 0, done);
            return [...new Set(yield* Queue.clear(cwds))];
          });
        const ownFolder = yield* settle(1);
        assert.deepStrictEqual(ownFolder, [leadFolder]);
        assert.deepStrictEqual(yield* filesIn(leadFolder), ["claims", "claims/private.md"]);
        const turnFolders = new Set([leadFolder]);
        for (const [index, chat] of ["teammate-direct", "team-room", "task-room"].entries()) {
          const id = `teammate-ask-${chat}`;
          yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind, author_person_id,
              author_member_id, author_role, kind, body, mentions_json, status, created_at)
            VALUES (${id}, ${orgId}, ${chat}, 1, 'human', 'teammate', ${`teammate-in-${chat}`},
              'member', 'text', 'Invented teammate question', '[]', 'posted', ${at})`;
          yield* sql`UPDATE avalon_chats SET last_seq = 1 WHERE org_id = ${orgId} AND chat_id = ${chat}`;
          yield* (yield* Floor.AvalonFloor).open(
            Option.getOrThrow(
              yield* repo.getMessage({ orgId, messageId: AvalonMessageId.make(id) }),
            ),
            Option.getOrThrow(yield* repo.getChat({ orgId, chatId: AvalonChatId.make(chat) })),
          );
          yield* queue.enqueue({
            ...laneMessage(id, chat, "teammate", `teammate-in-${chat}`),
            receivedAt: yield* DateTime.now,
          });
          const [folder, ...more] = yield* settle(index + 2);
          assert.deepStrictEqual(more, [], chat);
          assert.isDefined(folder, chat);
          // Its own folder, made for it, with none of the owner's memory in it.
          assert.isFalse(turnFolders.has(folder!), chat);
          turnFolders.add(folder!);
          assert.deepStrictEqual(yield* filesIn(folder!), [], chat);
        }
        // Bills read on a card: outside text, so never the lead's folder, even on the owner's own
        // card; on a card a teammate reads, the turn is theirs as well as the owner's.
        for (const [index, card] of ["direct", "teammate-direct"].entries()) {
          const hash = String(index + 1).repeat(64);
          const eventId = `bills-${card}`;
          yield* sql`INSERT INTO avalon_bill_reads (org_id, sha256, attachment_id, chat_id, message_id,
              name, file_type, mime_type, size_bytes, batch_id, position, agent_id, card_chat_id,
              widget_id, added_by_person_id, added_at, state, event_id, reads)
            VALUES (${orgId}, ${hash}, ${`${STORED_ID.attachmentDash}00000000-0000-4000-8000-00000000000${index + 1}`},
              ${card}, ${`bills:${card}`}, 'IMG_0001.png', 'image', 'image/png', 68, ${card}, 0,
              ${agentId}, ${card}, ${`bills:${card}`}, 'owner', 0, 'reading', ${eventId}, 1)`;
          yield* queue.enqueue(
            decodeEvent({
              _tag: "bills.read",
              orgId,
              agentId,
              eventId,
              receivedAt: DateTime.formatIso(yield* DateTime.now),
              dedupeKey: null,
              provenance: { _tag: "system" },
              chatId: card,
              batchId: card,
              bills: [hash],
            }),
          );
          const [folder, ...more] = yield* settle(index + 5);
          assert.deepStrictEqual(more, [], card);
          assert.isDefined(folder, card);
          // The card's chat's own folder, made fresh, as that chat's other turns get.
          assert.notStrictEqual(folder, leadFolder, card);
          assert.deepStrictEqual(yield* filesIn(folder!), [], card);
        }
        // The owner's own message or reaction in a room a teammate reads is shared: the turn
        // answers there, so it gets that room's folder, never the lead's.
        const ownerId = "owner-ask-team-room";
        const [room] = yield* sql<{ seq: number }>`SELECT last_seq + 1 AS seq FROM avalon_chats
          WHERE org_id = ${orgId} AND chat_id = 'team-room'`;
        yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind, author_person_id,
            author_member_id, author_role, kind, body, mentions_json, status, created_at)
          VALUES (${ownerId}, ${orgId}, 'team-room', ${room!.seq}, 'human', 'owner', 'owner-in-team-room',
            'owner', 'text', 'Invented owner question', '[]', 'posted', ${at})`;
        yield* sql`UPDATE avalon_chats SET last_seq = ${room!.seq} WHERE org_id = ${orgId} AND chat_id = 'team-room'`;
        yield* (yield* Floor.AvalonFloor).open(
          Option.getOrThrow(
            yield* repo.getMessage({ orgId, messageId: AvalonMessageId.make(ownerId) }),
          ),
          Option.getOrThrow(yield* repo.getChat({ orgId, chatId: AvalonChatId.make("team-room") })),
        );
        yield* queue.enqueue({
          ...laneMessage(ownerId, "team-room", "owner", "owner-in-team-room"),
          receivedAt: yield* DateTime.now,
        });
        const [ownerFolder, ...moreOwner] = yield* settle(7);
        assert.deepStrictEqual(moreOwner, []);
        assert.notStrictEqual(ownerFolder, leadFolder);
        assert.deepStrictEqual(yield* filesIn(ownerFolder!), []);
        yield* queue.enqueue(
          decodeEvent({
            _tag: "chat.reaction",
            orgId,
            agentId,
            eventId: "owner-reaction",
            receivedAt: DateTime.formatIso(yield* DateTime.now),
            dedupeKey: "owner-reaction",
            provenance: { _tag: "human", personId: "owner", memberId: "owner-in-task-room" },
            chatId: "task-room",
            messageId: "teammate-ask-task-room",
            emoji: "👍",
          }),
        );
        const [reactionFolder, ...moreReaction] = yield* settle(8);
        assert.deepStrictEqual(moreReaction, []);
        assert.notStrictEqual(reactionFolder, leadFolder);
        assert.deepStrictEqual(yield* filesIn(reactionFolder!), []);
        const ownerTurns = yield* sql<{
          events: string;
          audience: string;
        }>`SELECT event_ids AS events,
            audience FROM avalon_wakeups WHERE org_id = ${orgId}
            AND (event_ids LIKE '%owner-ask-team-room%' OR event_ids LIKE '%owner-reaction%')
          ORDER BY started_at`;
        assert.deepStrictEqual(
          ownerTurns.map(({ audience }) => audience),
          ["shared", "shared"],
        );
        const audiences = yield* sql<{
          events: string;
          audience: string;
        }>`SELECT event_ids AS events,
            audience FROM avalon_wakeups WHERE org_id = ${orgId} AND event_ids LIKE '%bills-%'
          ORDER BY event_ids`;
        assert.deepStrictEqual(
          audiences.map(({ audience }) => audience),
          ["owner_only", "shared"],
        );
        const [shared] = yield* sql<{ n: number }>`SELECT COUNT(*) AS n
          FROM avalon_wakeups WHERE org_id = ${orgId} AND audience = 'shared'`;
        assert.strictEqual(shared?.n, 6);
        // Shared chat turns pass the sorted active readers and their level; bills turns get a
        // fresh folder of their own with no key.
        const bothReaders = "owner:owner,teammate:teammate";
        assert.deepStrictEqual(checkoutCalls, [
          { chat: "teammate-direct", reset: false, audienceKey: "teammate:teammate" },
          { chat: "team-room", reset: false, audienceKey: bothReaders },
          { chat: "task-room", reset: false, audienceKey: bothReaders },
          { chat: "direct#outside", reset: true, audienceKey: undefined },
          { chat: "teammate-direct#outside", reset: true, audienceKey: undefined },
          { chat: "team-room", reset: false, audienceKey: bothReaders },
          { chat: "task-room", reset: false, audienceKey: bothReaders },
        ]);
        // A teammate made co-owner, then removed from the company: each changes the readers.
        const reactAgain = (eventId: string, done: number, personId = "owner") =>
          Effect.gen(function* () {
            yield* queue.enqueue(
              decodeEvent({
                _tag: "chat.reaction",
                orgId,
                agentId,
                eventId,
                receivedAt: DateTime.formatIso(yield* DateTime.now),
                dedupeKey: eventId,
                provenance: { _tag: "human", personId, memberId: `${personId}-in-task-room` },
                chatId: "task-room",
                messageId: "teammate-ask-task-room",
                emoji: "👍",
              }),
            );
            yield* settle(done);
            return checkoutCalls.at(-1)?.audienceKey;
          });
        yield* sql`UPDATE avalon_people SET access = 'co_owner' WHERE org_id = ${orgId} AND person_id = 'teammate'`;
        assert.strictEqual(yield* reactAgain("promoted", 9), "owner:owner,teammate:owner");
        yield* sql`UPDATE avalon_people SET access = 'member' WHERE org_id = ${orgId} AND person_id = 'teammate'`;
        assert.strictEqual(yield* reactAgain("demoted", 10), bothReaders);
        yield* sql`UPDATE avalon_people SET removed_at = ${at} WHERE org_id = ${orgId} AND person_id = 'teammate'`;
        // Removed, they stay behind its turns at their own narrower sight: never the owner's folder.
        assert.strictEqual(yield* reactAgain("removed", 11), "owner:owner,teammate:removed");
        // Someone not in the chat whose act the turn carries out is behind it too (`peopleBehind`).
        yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
          VALUES ('outsider', ${orgId}, 'outsider', 'Outsider', ${at}, 'member')`;
        assert.strictEqual(
          yield* reactAgain("outsider-reacts", 12, "outsider"),
          "outsider:teammate,owner:owner,teammate:removed",
        );
      }).pipe(
        Effect.provide(
          harnessWith(
            {
              realProjects: cwds,
              // The owner's memory, as the lead's own checkout holds it.
              prepare: () =>
                fs
                  .makeDirectory(`${leadFolder}/claims`, { recursive: true })
                  .pipe(
                    Effect.andThen(
                      fs.writeFileString(`${leadFolder}/claims/private.md`, "Invented owner note"),
                    ),
                    Effect.as({ head: "abc", indexAsOf: DateTime.makeUnsafe(0), read: leadFolder }),
                    Effect.orDie,
                  ),
              chatCheckout: (_orgId, _lead, chat, options) =>
                Effect.gen(function* () {
                  checkoutCalls.push({
                    chat: "outside" in options ? `${chat}#outside` : chat,
                    reset: "reset" in options,
                    audienceKey: "audienceKey" in options ? options.audienceKey : undefined,
                  });
                  const folder = `${folders}/memory-read-lead-c${chat}`;
                  yield* fs.remove(folder, { recursive: true, force: true });
                  yield* fs.makeDirectory(folder);
                  return folder;
                }).pipe(Effect.orDie),
            },
            ReplyBridge.layer.pipe(Layer.provideMerge(chatLayers)),
          ),
        ),
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer), provideDeterministicTestRuntime),
  );

  it.effect.each(["fails", "never returns"] as const)(
    "returns an undelivered steer to the queue when its send %s",
    (sendOutcome) =>
      Effect.gen(function* () {
        const sending = yield* Deferred.make<void>();
        const holdRunning = yield* Deferred.make<void>();
        const prompts: AvalonLeadPromptInput[] = [];
        const failSend = yield* Deferred.make<void>();
        const heldSender = Layer.effect(
          ThreadManagement.ThreadManagementService,
          Effect.map(ThreadManagement.ThreadManagementService, (threads) => ({
            ...threads,
            sendToThread: (input: Parameters<typeof threads.sendToThread>[0]) =>
              input.mode === "steer"
                ? Deferred.succeed(sending, undefined).pipe(
                    Effect.andThen(Deferred.await(failSend)),
                    Effect.andThen(
                      Effect.fail(
                        new ThreadManagement.ThreadManagementThreadArchivedError({
                          threadId: input.threadId,
                        }),
                      ),
                    ),
                  )
                : threads.sendToThread(input),
          })),
        );
        yield* Effect.gen(function* () {
          yield* seed;
          const queue = yield* AvalonEventQueue.AvalonEventQueue;
          const sql = yield* SqlClient.SqlClient;
          yield* queue.enqueue(yield* ownerSays("ask"));
          const fiber = yield* run();
          const later = ["z-first-refused", "a-second-refused"];
          yield* queue.enqueue({
            ...(yield* ownerSays(later[0]!)),
            receivedAt: yield* DateTime.now,
          });
          yield* Deferred.await(sending);
          yield* TestClock.adjust("1 second");
          yield* queue.enqueue({
            ...(yield* ownerSays(later[1]!)),
            receivedAt: yield* DateTime.now,
          });
          const steer = sql`SELECT state, attempts, wakeup_id FROM avalon_events WHERE event_id IN ${sql.in(later)}`;
          if (sendOutcome === "fails") yield* Deferred.succeed(failSend, undefined);
          yield* Deferred.succeed(holdRunning, undefined);
          yield* Fiber.join(fiber);
          assert.deepStrictEqual(yield* sql`SELECT status FROM avalon_wakeups`, [
            { status: "completed" },
          ]);
          assert.deepStrictEqual(
            yield* steer,
            later.map(() => ({ state: "queued", attempts: 0, wakeup_id: null })),
          );
          yield* Fiber.join(yield* run());
          assert.deepStrictEqual(
            prompts.map((prompt) => prompt.events.map((event) => event.eventId)),
            [["ask"], later],
          );
          assert.deepStrictEqual(
            yield* sql`SELECT state FROM avalon_events WHERE event_id IN ${sql.in(later)}`,
            later.map(() => ({ state: "done" })),
          );
        }).pipe(
          Effect.provide(
            harnessWith(
              { prompts, holdRunning: (ordinal) => (ordinal === 1 ? holdRunning : undefined) },
              heldSender,
            ),
          ),
        );
      }).pipe(provideDeterministicTestRuntime),
  );

  it.effect(
    "keeps steering the same chat after ten steers without inserting other chats or triggers",
    () =>
      Effect.gen(function* () {
        const holdRunning = yield* Deferred.make<void>();
        const providerSteers = yield* Queue.unbounded<{ runId: string; messageId: string }>();
        yield* Effect.gen(function* () {
          yield* seed;
          yield* seedDirectChats;
          const queue = yield* AvalonEventQueue.AvalonEventQueue;
          const sql = yield* SqlClient.SqlClient;
          const threads = yield* ThreadManagement.ThreadManagementService;
          yield* queue.enqueue(yield* ownerSays("ask"));
          const fiber = yield* run();
          const [wake] = yield* sql<{
            wakeupId: AvalonWakeupId;
            runId: string;
            threadId: ThreadId;
          }>`
          SELECT wakeup_id AS "wakeupId", run_id AS "runId", thread_id AS "threadId" FROM avalon_wakeups`;
          yield* threads
            .streamStoredEventsFrom({ threadId: wake!.threadId, afterSequence: 0 })
            .pipe(
              Stream.filter(
                ({ event }) =>
                  event.type === "provider-turn.updated" && event.payload.status === "running",
              ),
              Stream.take(1),
              Stream.runDrain,
            );
          const waiting = [
            yield* ownerSays("other-chat", "other-direct"),
            forkEvent("repo"),
            ...(["reminder", "scheduled_task"] as const).map((type) =>
              decodeEvent({
                ...event(type),
                _tag: "deferral.due",
                receivedAt: "2026-11-08T00:00:00.000Z",
                subject:
                  type === "reminder"
                    ? { type, itemId: type }
                    : { type, itemId: type, runId: "fire" },
                lateByMs: 0,
              }),
            ),
          ];
          for (const pending of waiting) yield* queue.enqueue(pending);
          for (let n = 1; n <= 12; n++) {
            yield* queue.enqueue(yield* ownerSays(`steer-${n}`));
            assert.deepStrictEqual(yield* Queue.take(providerSteers), {
              runId: wake!.runId,
              messageId: AvalonIdentity.steerMessageId(wake!.wakeupId, n),
            });
          }
          assert.deepStrictEqual(
            yield* sql`SELECT state, attempts, wakeup_id FROM avalon_events
          WHERE event_id IN ${sql.in(waiting.map((pending) => pending.eventId))}`,
            waiting.map(() => ({ state: "queued", attempts: 0, wakeup_id: null })),
          );
          yield* Deferred.succeed(holdRunning, undefined);
          yield* Fiber.join(fiber);
          assert.deepStrictEqual(yield* sql`SELECT status FROM avalon_wakeups`, [
            { status: "completed" },
          ]);
        }).pipe(Effect.provide(harness({ holdRunning, providerSteers })));
      }).pipe(provideDeterministicTestRuntime),
  );

  it.effect.each([
    ["takes over T3's run for a finished task instead of starting its own", true, false, false],
    ["keeps an adopted run when a silent notice is batched with it", true, false, false, "silent"],
    [
      "a finished task's run on a session that read outside text starts outside-read (old rule)",
      true,
      true,
      false,
    ],
    [
      "a finished task's run on a session that read outside text starts with no outside stamp",
      true,
      true,
      false,
      "carry",
    ],
    ["a finished task's run inherits a sensitive entry mark", true, false, true],
    ["answers a finished task whose run already ended in a fresh turn", false, true, true],
    [
      "requeues a finished task if its marked run ends during preparation (old rule)",
      true,
      true,
      false,
      "ends",
    ],
    [
      "a finished task started during preparation inherits its marks at the second claim (old rule)",
      true,
      true,
      false,
      "late",
    ],
    [
      "requeues a finished task marked by its own run during preparation",
      true,
      false,
      false,
      "local-marks",
    ],
    ["fails a finished task at the run attempt limit (old rule)", true, true, false, "exhausted"],
    [
      "a finished task whose own run read outside text is outside-read from its claim",
      true,
      false,
      false,
      "child-read",
    ],
    [
      "a finished task started during preparation whose own run read outside text is outside-read from the second claim",
      true,
      false,
      false,
      "late-child-read",
    ],
  ] as const)("%s", ([, live, outside, sensitive, timing]) =>
    Effect.gen(function* () {
      const startsDuringPreparation = timing === "late" || timing === "late-child-read";
      const childRead = timing === "child-read" || timing === "late-child-read";
      const endsDuringPreparation =
        timing === "ends" || timing === "local-marks" || timing === "exhausted";
      const wholeThreadReads: Array<ThreadId> = [];
      const started = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      const registered = yield* Deferred.make<void>();
      const steered = yield* Deferred.make<string>();
      let turns = 0;
      let prepares = 0;
      const calls: Array<string> = [];
      const refusals: Array<string | undefined> = [];
      const outcomes: Array<string> = [];
      const failureBridge =
        timing === "exhausted"
          ? Layer.mock(AvalonReplyBridge)({
              lane: () =>
                Effect.succeedSome({
                  chatId: AvalonChatId.make("owner-chat"),
                  mode: "notice",
                  owed: true,
                  voice: "text",
                  leadName: "Lead",
                }),
              preparing: () => Effect.void,
              begin: () => Effect.void,
              complete: () => Effect.void,
              end: () => Effect.void,
              failed: (input) => Effect.sync(() => void outcomes.push(input.outcome)),
            })
          : Layer.empty;
      let mark: Effect.Effect<void> = Effect.void;
      let inspectEarly: Effect.Effect<void> = Effect.void;
      let inspectAtGate: Effect.Effect<void> = Effect.void;
      let check: (threadId: ThreadId) => Effect.Effect<void> = () => Effect.void;
      const onTurn = ({ threadId }: { readonly threadId: ThreadId }) =>
        Effect.suspend(() => {
          if (++turns === 1) return mark;
          if (timing === "silent") return Deferred.succeed(started, undefined).pipe(Effect.asVoid);
          if ((live && turns === 2) || (!live && turns === 3))
            return Deferred.succeed(started, undefined).pipe(
              Effect.andThen(Deferred.await(release)),
              Effect.andThen(endsDuringPreparation ? Effect.void : check(threadId)),
            );
          return Effect.void;
        });
      const prepare = () =>
        Effect.gen(function* () {
          if (++prepares === 2 && live) yield* inspectEarly;
          return { head: "abc", indexAsOf: DateTime.makeUnsafe(0), read: "/private/tmp" };
        });
      yield* Effect.gen(function* () {
        yield* seed;
        const services = yield* Effect.context<
          | AvalonIdentity.AvalonIdentity
          | McpSessionRegistry.McpSessionRegistry
          | SqlClient.SqlClient
        >();
        check = (threadId) =>
          Effect.gen(function* () {
            yield* inspectAtGate;
            refusals.push(yield* fullSessionRefusal(threadId));
            yield* resolveAgent(threadId).pipe(
              Effect.match({
                onFailure: (error) => calls.push(error.message),
                onSuccess: () => calls.push("allowed"),
              }),
            );
          }).pipe(Effect.provideContext(services));
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        const threads = yield* ThreadManagement.ThreadManagementService;
        const sql = yield* SqlClient.SqlClient;
        const marks = (wakeupId: string) =>
          Effect.gen(function* () {
            const turn = { orgId, wakeupId };
            return {
              outsideRead: yield* outsideRead(turn),
              stamp: yield* outsideStamp(turn),
              sensitive: yield* turnSensitive(orgId, wakeupId),
            };
          });
        mark = Effect.gen(function* () {
          const [turn] = yield* sql<{ wakeupId: string }>`
            SELECT wakeup_id AS "wakeupId" FROM avalon_wakeups WHERE status = 'running'`;
          const input = { orgId, wakeupId: turn!.wakeupId };
          if (outside) yield* markOutside(input, "web:example.invalid");
          if (sensitive) yield* sensitiveShown(input);
        }).pipe(Effect.provideContext(services), Effect.orDie);
        yield* queue.enqueue(yield* ownerSays("ask"));
        yield* Fiber.join(yield* run());
        const [first] = yield* sql<{ threadId: string; wakeupId: string }>`
          SELECT thread_id AS "threadId", wakeup_id AS "wakeupId" FROM avalon_wakeups`;
        const threadId = ThreadId.make(first!.threadId);
        const projection = yield* threads.getThreadProjection(threadId);
        const { projectId } = projection.thread;
        const parent = projection.runs[0]!;
        const source = yield* marks(first!.wakeupId);
        assert.strictEqual(source.outsideRead, outside);
        assert.strictEqual(source.sensitive, sensitive);
        const task = yield* taskNotice(threadId, parent, "1");
        // The task's own run read a web page: its finish carries that mark to whoever answers it.
        if (childRead)
          yield* sql`INSERT INTO avalon_wakeup_outside_reads (org_id, wakeup_id, read_at, source)
            VALUES (${orgId}, 'task:child-task-1', 0, 'web:child.example.com')`;
        let noticeRunId: RunId | undefined;
        const dispatch = Effect.gen(function* () {
          const { run: noticeRun, message } = yield* task.dispatch;
          assert.isNotNull(parent.providerThreadId);
          assert.strictEqual(noticeRun.providerThreadId, parent.providerThreadId);
          noticeRunId = noticeRun.id;
          if (timing === "silent")
            yield* threads
              .streamStoredEventsFrom({
                threadId,
                afterSequence: 0,
                eventType: "provider-turn.updated",
              })
              .pipe(
                Stream.filter(
                  ({ event }) =>
                    event.type === "provider-turn.updated" &&
                    event.payload.ordinal === noticeRun.ordinal &&
                    event.payload.status === "running",
                ),
                Stream.take(1),
                Stream.runDrain,
              );
          else if (live) yield* Deferred.await(started);
          else
            yield* threads.waitForThread({
              projectId,
              threadId,
              runId: noticeRun.id,
              timeoutMs: 60_000,
            });
          return message;
        });
        let early: typeof source | undefined;
        const readClaim = Effect.gen(function* () {
          const [claim] = yield* sql<{ wakeupId: string }>`
            SELECT wakeup_id AS "wakeupId" FROM avalon_wakeups
            WHERE status = 'running' AND run_id = ${noticeRunId!}`;
          early = yield* marks(claim!.wakeupId);
          if (timing === "local-marks") yield* sensitiveShown({ orgId, wakeupId: claim!.wakeupId });
        }).pipe(Effect.provideContext(services), Effect.orDie);
        if (startsDuringPreparation) {
          yield* queue.enqueue({
            _tag: "task.finished",
            orgId,
            agentId,
            eventId: event("late-task").eventId,
            receivedAt: yield* DateTime.now,
            dedupeKey: task.notice,
            provenance: { _tag: "system" },
            threadId,
            messageId: task.notice,
            taskIds: task.taskIds,
            chatId: AvalonChatId.make("owner-chat"),
          });
          // Stamped as TaskWake stamps a finished task's event: with the task's own run's mark.
          if (childRead)
            yield* stampEvent(
              orgId,
              event("late-task").eventId,
              yield* finishedTasksStamp(orgId, threadId, task.taskIds),
            );
          inspectEarly = Effect.gen(function* () {
            assert.deepStrictEqual(
              yield* sql`SELECT run_id FROM avalon_wakeups WHERE status = 'running'`,
              [{ run_id: null }],
            );
            yield* dispatch;
          }).pipe(Effect.asVoid, Effect.orDie);
          inspectAtGate = readClaim;
        } else {
          const taskWake = yield* TaskWake.make;
          yield* taskWake.enqueue(yield* dispatch);
          if (timing === "ends") yield* queue.enqueue(yield* ownerSays("batched-request"));
          if (timing === "silent")
            yield* queue.enqueue(
              decodeEvent({
                ...event("silent-notice"),
                receivedAt: DateTime.formatIso(yield* DateTime.now),
                _tag: "deferral.due",
                chatId: "owner-chat",
                subject: { type: "question", questionId: "missing-question", lapsed: true },
                lateByMs: 0,
              }),
            );
          if (timing === "exhausted")
            yield* sql`UPDATE avalon_events SET attempts = 3 WHERE tag = 'task.finished'`;
          inspectEarly = readClaim;
          if (endsDuringPreparation) {
            inspectEarly = readClaim.pipe(
              Effect.andThen(Deferred.succeed(release, undefined)),
              Effect.andThen(
                Effect.suspend(() =>
                  threads.waitForThread({
                    projectId,
                    threadId,
                    runId: noticeRunId!,
                    timeoutMs: 60_000,
                  }),
                ),
              ),
              Effect.asVoid,
              Effect.orDie,
            );
          }
        }
        const readsBefore = wholeThreadReads.length;
        const fiber = yield* run();
        if (!live) yield* Deferred.await(started);
        if (startsDuringPreparation) yield* Deferred.await(registered);
        const steerRunId =
          timing === "silent"
            ? yield* Effect.raceFirst(
                Deferred.await(steered),
                Fiber.await(fiber).pipe(Effect.as(null)),
              )
            : null;
        if (timing === "silent" && steerRunId === noticeRunId) yield* check(threadId);
        if (!endsDuringPreparation) yield* Deferred.succeed(release, undefined);
        yield* Fiber.join(fiber);
        if (timing === "silent") assert.strictEqual(steerRunId, noticeRunId);
        assert.strictEqual(wholeThreadReads.length, readsBefore, "no whole-history read");
        const wakeupRows = sql<{
          wakeupId: string;
          runId: string;
          status: string;
          carryJson: string;
        }>`
          SELECT wakeup_id AS "wakeupId", run_id AS "runId", status, carry_json AS "carryJson"
          FROM avalon_wakeups
          ORDER BY started_at, wakeup_id`;
        const wakeups = yield* wakeupRows;
        if (endsDuringPreparation) {
          const pending = sql<{
            eventId: string;
            state: string;
            attempts: number;
            wakeupId: string | null;
          }>`
            SELECT event_id AS "eventId", state, attempts, wakeup_id AS "wakeupId" FROM avalon_events
            WHERE tag = 'task.finished' OR event_id = 'batched-request' ORDER BY event_id`;
          const released = yield* pending;
          const exhausted = timing === "exhausted";
          assert.lengthOf(released, timing === "ends" ? 2 : 1);
          assert.deepStrictEqual(
            released.map(({ state, attempts, wakeupId }) => ({ state, attempts, wakeupId })),
            released.map(() => ({
              state: exhausted ? "failed" : "queued",
              attempts: exhausted ? 4 : 1,
              wakeupId: null,
            })),
          );
          assert.deepStrictEqual(early, source);
          assert.strictEqual(wakeups[1]!.status, "failed");
          if (exhausted) assert.deepStrictEqual(outcomes, ["gave_up"]);
          assert.strictEqual(wakeups[1]!.runId, noticeRunId);
          if (timing === "local-marks")
            assert.isTrue(yield* turnSensitive(orgId, wakeups[1]!.wakeupId));
          assert.lengthOf((yield* threads.getThreadProjection(threadId)).runs, 2);
          const eventIds = released.map(({ eventId }) => eventId);
          const eventStamps = yield* sql`
            SELECT outside_from FROM avalon_event_outside WHERE org_id = ${orgId}
              AND event_id IN ${sql.in(eventIds)}`;
          const stamp = yield* inheritOutside({
            orgId,
            wakeupId: "fresh-probe",
            eventIds,
          });
          assert.deepStrictEqual({ eventStamps, stamp }, { eventStamps: [], stamp: undefined });
          if (timing === "ends") {
            yield* Fiber.join(yield* run());
            const retry = (yield* wakeupRows).at(-1)!;
            assert.strictEqual(retry.status, "completed");
            const result = yield* threads.getThreadProjection(threadId);
            const fresh = result.runs.find((run) => run.id === retry.runId)!;
            assert.isTrue(fresh.freshContext);
            assert.notStrictEqual(fresh.providerThreadId, parent.providerThreadId);
            assert.isFalse(yield* outsideRead({ orgId, wakeupId: retry.wakeupId }));
            assert.isTrue(
              result.turnItems.some(
                (item) =>
                  item.runId === fresh.id &&
                  item.type === "assistant_message" &&
                  item.text === "Completed the request.",
              ),
            );
            assert.deepStrictEqual(
              yield* pending,
              released.map(({ eventId }) => ({
                eventId,
                state: "done",
                attempts: 1,
                wakeupId: retry.wakeupId,
              })),
            );
          }
          return;
        }
        assert.deepStrictEqual(
          wakeups.map((row) => row.status),
          ["completed", "completed"],
        );
        const runs = (yield* threads.getThreadProjection(threadId)).runs.toSorted(
          (a, b) => a.ordinal - b.ordinal,
        );
        assert.deepStrictEqual(
          runs.map((entry) => entry.userMessageId),
          [
            AvalonIdentity.wakeupMessageId(AvalonWakeupId.make(wakeups[0]!.wakeupId)),
            task.notice,
            ...(live
              ? []
              : [AvalonIdentity.wakeupMessageId(AvalonWakeupId.make(wakeups[1]!.wakeupId))]),
          ],
        );
        assert.strictEqual(wakeups[1]!.runId, live ? noticeRunId : runs[2]!.id);
        if (startsDuringPreparation)
          assert.strictEqual(
            decodeCarryStamp(wakeups[1]!.carryJson).sessionStart,
            decodeCarryStamp(wakeups[0]!.carryJson).sessionStart,
          );
        if (!live) {
          assert.isTrue(runs[2]!.freshContext);
          assert.notStrictEqual(runs[2]!.providerThreadId, parent.providerThreadId);
        }
        assert.deepStrictEqual(calls, ["allowed"]);
        if (childRead) {
          // Marked at the claim, before preparation finished and before the prompt was built.
          assert.isTrue(early!.outsideRead);
          assert.include(early!.stamp, "web:child.example.com");
          assert.isTrue((yield* marks(wakeups[1]!.wakeupId)).outsideRead);
          assert.deepStrictEqual(refusals, [SESSION_REFUSAL.outside]);
          return;
        }
        const clean = { outsideRead: false, stamp: undefined, sensitive: false };
        // Carrying after outside text, the run keeps its session but takes none of its stamps.
        const kept = timing === "carry" ? clean : source;
        assert.deepStrictEqual(
          { early, marks: yield* marks(wakeups[1]!.wakeupId), refusals },
          {
            early: live ? kept : undefined,
            marks: live ? kept : clean,
            refusals: [live && outside && timing !== "carry" ? SESSION_REFUSAL.outside : undefined],
          },
        );
        assert.deepStrictEqual(
          yield* sql`SELECT state FROM avalon_events WHERE tag = 'task.finished'`,
          [{ state: "done" }],
        );
        if (timing === "silent")
          assert.deepStrictEqual(
            yield* sql`SELECT ending, launched_at IS NOT NULL AS launched FROM avalon_wakeups
              WHERE wakeup_id = ${wakeups[1]!.wakeupId}`,
            [{ ending: null, launched: 1 }],
          );
      }).pipe(
        Effect.scoped,
        Effect.provide(
          harnessWith(
            {
              onTurn,
              ...(timing === "silent"
                ? {
                    holdRunning: (ordinal: number) => (ordinal === 2 ? release : undefined),
                    onSteer: ({ runId }: { runId: string }) =>
                      Deferred.succeed(steered, runId).pipe(Effect.asVoid),
                  }
                : {}),
              prepare,
              wholeThreadReads,
              ...(timing === "ends" ? { replyText: "Completed the request." } : {}),
              ...(live && outside && timing !== "carry" ? { settings: OLD_RULE } : {}),
            },
            Layer.mergeAll(
              failureBridge,
              timing === "silent"
                ? Layer.effect(
                    AvalonLeadPrompt,
                    Effect.map(AvalonLeadPrompt, (prompt) => {
                      // The task notice is actionable in the real prompt, so isolate the runner's guard.
                      const silent = (input: AvalonLeadPromptInput) =>
                        input.skipSilent &&
                        input.events.some((event) => event.eventId === "silent-notice")
                          ? new AvalonLeadPromptError({
                              orgId,
                              reason: "Silent fixture",
                              silent: true,
                            })
                          : undefined;
                      return {
                        ...prompt,
                        build: (input) => silent(input) ?? prompt.build(input),
                        buildSession: (input) => silent(input) ?? prompt.buildSession(input),
                      };
                    }),
                  )
                : Layer.empty,
              Layer.effect(
                AvalonLeadRegistry.AvalonLeadRegistry,
                Effect.map(AvalonLeadRegistry.AvalonLeadRegistry, (registry) => ({
                  ...registry,
                  register: (threadId, turn) =>
                    registry
                      .register(threadId, turn)
                      .pipe(
                        Effect.tap(() =>
                          turns === 2 ? Deferred.succeed(registered, undefined) : Effect.void,
                        ),
                      ),
                })),
              ).pipe(Layer.provide(AvalonLeadRegistry.layer)),
            ),
          ),
        ),
      );
    }).pipe(provideDeterministicTestRuntime),
  );

  it.effect.each(["chain", "fresh", "steer", "other agent"] as const)(
    "finished task history, under the old rule: %s",
    (scenario) =>
      Effect.gen(function* () {
        let onTurn: Effect.Effect<void> = Effect.void;
        yield* Effect.gen(function* () {
          yield* seed;
          const sql = yield* SqlClient.SqlClient;
          const threads = yield* ThreadManagement.ThreadManagementService;
          const sink = yield* EventSink.EventSinkV2;
          const taskWake = yield* TaskWake.make;
          yield* wake("first", "owner-chat");
          const [first] = yield* sql<{ wakeupId: AvalonWakeupId; threadId: ThreadId }>`
            SELECT wakeup_id AS "wakeupId", thread_id AS "threadId" FROM avalon_wakeups`;
          const { wakeupId, threadId } = first!;
          const thread = yield* threads.getThreadProjection(threadId);
          const firstRun = thread.runs[0]!;
          const projectId = thread.thread.projectId;
          const mark = markOutside({ orgId, wakeupId }, "web:example.invalid");
          const changeBinding = Effect.fn("test.changeBinding")(function* (
            run: OrchestrationV2Run,
            providerThreadId: OrchestrationV2Run["providerThreadId"],
          ) {
            yield* sink.write({
              events: [
                {
                  id: EventId.make(`binding:${run.id}`),
                  type: "run.updated",
                  threadId,
                  runId: run.id,
                  occurredAt: yield* DateTime.now,
                  payload: { ...run, providerThreadId },
                },
              ],
            });
          });
          const take = Effect.fn("test.take")(function* (
            parent: OrchestrationV2Run,
            key: string,
            expected: boolean,
          ) {
            const started = yield* Deferred.make<void>();
            const release = yield* Deferred.make<void>();
            onTurn = Deferred.succeed(started, undefined).pipe(
              Effect.andThen(Deferred.await(release)),
            );
            const task = yield* taskNotice(threadId, parent, key);
            const { run: noticeRun, message } = yield* task.dispatch;
            yield* Deferred.await(started);
            yield* taskWake.enqueue(message);
            const fiber = yield* run();
            yield* Deferred.succeed(release, undefined);
            yield* Fiber.join(fiber);
            onTurn = Effect.void;
            const [claim] = yield* sql<{ wakeupId: string }>`
              SELECT wakeup_id AS "wakeupId" FROM avalon_wakeups WHERE run_id = ${noticeRun.id}`;
            assert.isDefined(claim, "the finished-task run was claimed");
            assert.strictEqual(yield* outsideRead({ orgId, wakeupId: claim!.wakeupId }), expected);
            return (yield* threads.getThreadProjection(threadId)).runs.find(
              (run) => run.id === noticeRun.id,
            )!;
          });
          if (scenario === "chain") {
            yield* mark;
            const second = yield* take(firstRun, "one", true);
            // Historical provider bindings can be absent; the resumed history still owns both runs.
            yield* changeBinding(firstRun, null);
            yield* changeBinding(second, null);
            yield* take({ ...second, providerThreadId: null }, "two", true);
          } else if (scenario === "fresh" || scenario === "steer") {
            if (scenario === "fresh") yield* mark;
            yield* wake("fresh", "owner-chat");
            const fresh = (yield* threads.getThreadProjection(threadId)).runs.at(-1)!;
            assert.isTrue(fresh.freshContext);
            if (scenario === "fresh") {
              yield* changeBinding(firstRun, fresh.providerThreadId);
              yield* take(fresh, "after-fresh", false);
            } else {
              // A late steer is attributed to its old wake-up even after another root started.
              onTurn = mark.pipe(Effect.provideService(SqlClient.SqlClient, sql), Effect.orDie);
              const steer = yield* threads.sendToThread({
                commandId: CommandId.make("late-steer"),
                projectId,
                threadId,
                mode: "queue",
                messageId: MessageId.make(AvalonIdentity.steerMessageId(wakeupId, 1)),
                text: "Late steer",
                attachments: [],
                createdBy: "system",
                creationSource: "server",
              });
              yield* threads.waitForThread({
                projectId,
                threadId,
                runId: steer.run.id,
                timeoutMs: 60_000,
              });
              assert.isTrue(yield* outsideRead({ orgId, wakeupId }));
              yield* take(steer.run, "after-steer", true);
            }
          } else {
            const otherAgent = AvalonAgentId.make("other-lead");
            const otherWake = AvalonWakeupId.make("other-wake");
            const other = yield* (yield* ThreadLaunch.ThreadLaunchService).launch({
              commandId: CommandId.make("other-launch"),
              projectId,
              title: "Other lead",
              modelSelection: thread.thread.modelSelection,
              runtimeMode: "full-access",
              interactionMode: "default",
              workspaceStrategy: { type: "root" },
              initialMessage: {
                messageId: MessageId.make(AvalonIdentity.wakeupMessageId(otherWake)),
                text: "Other wake",
                attachments: [],
              },
              createdBy: "system",
              creationSource: "server",
            });
            yield* sql`INSERT INTO avalon_agents
              (agent_id, org_id, display_name, role, owner_person_id, created_at)
              SELECT ${otherAgent}, org_id, 'Other Lead', role, owner_person_id, created_at
              FROM avalon_agents WHERE org_id = ${orgId} AND agent_id = ${agentId}`;
            yield* sql`INSERT INTO avalon_leads
              (agent_id, org_id, name, level_since, models_json, worker_projects_json, owner_chat_id)
              SELECT ${otherAgent}, org_id, 'Other Lead', level_since, models_json,
                worker_projects_json, owner_chat_id
              FROM avalon_leads WHERE org_id = ${orgId} AND agent_id = ${agentId}`;
            yield* sql`INSERT INTO avalon_wakeups
              (wakeup_id, org_id, agent_id, thread_id, run_id, model, started_at, status, event_ids)
              VALUES (${otherWake}, ${orgId}, ${otherAgent}, ${other.threadId},
                ${other.projection.runs[0]!.id}, 'test', 0, 'completed', '[]')`;
            yield* markOutside({ orgId, wakeupId: otherWake }, "web:example.invalid");
            yield* take(firstRun, "foreign", false);
          }
        }).pipe(
          Effect.scoped,
          Effect.provide(
            harness({ onTurn: () => Effect.suspend(() => onTurn), settings: OLD_RULE }),
          ),
        );
      }).pipe(provideDeterministicTestRuntime),
  );

  it.effect(
    "two tasks finish together, the marked one steered into the clean one's run before the claim: the claimer is outside-read from the claim",
    () =>
      Effect.gen(function* () {
        let onTurn: Effect.Effect<void> = Effect.void;
        let atClaim: Effect.Effect<void> = Effect.void;
        let prepares = 0;
        yield* Effect.gen(function* () {
          yield* seed;
          const sql = yield* SqlClient.SqlClient;
          const threads = yield* ThreadManagement.ThreadManagementService;
          const taskWake = yield* TaskWake.make;
          yield* wake("first", "owner-chat");
          const [first] = yield* sql<{ threadId: ThreadId }>`
            SELECT thread_id AS "threadId" FROM avalon_wakeups`;
          const threadId = first!.threadId;
          const parent = (yield* threads.getThreadProjection(threadId)).runs[0]!;
          yield* sql`INSERT INTO avalon_wakeup_outside_reads (org_id, wakeup_id, read_at, source)
            VALUES (${orgId}, 'task:child-task-marked', 0, 'web:news.example.com')`;
          const started = yield* Deferred.make<void>();
          const release = yield* Deferred.make<void>();
          onTurn = Deferred.succeed(started, undefined).pipe(
            Effect.andThen(Deferred.await(release)),
          );
          // The clean task's notice starts its run at once; the marked one is steered into it.
          const clean = yield* taskNotice(threadId, parent, "clean");
          const { run: noticeRun, message: cleanNotice } = yield* clean.dispatch;
          yield* Deferred.await(started);
          const marked = yield* taskNotice(threadId, parent, "marked");
          // As T3 records a notice it steered into a running turn: the message, in that run.
          const now = yield* DateTime.now;
          const markedNotice = {
            id: marked.notice,
            threadId,
            runId: noticeRun.id,
            nodeId: null,
            role: "user" as const,
            text: "A delegated task finished.",
            attachments: [],
            streaming: false,
            createdAt: now,
            updatedAt: now,
            createdBy: "agent" as const,
            creationSource: "server" as const,
            delegatedCompletion: { parentRunId: parent.id, generation: 1, taskIds: marked.taskIds },
          };
          yield* (yield* EventSink.EventSinkV2).write({
            events: [
              {
                id: EventId.make("steered-notice:marked"),
                type: "message.updated",
                threadId,
                runId: noticeRun.id,
                occurredAt: now,
                payload: markedNotice,
              },
            ],
          });
          // Avalon hears both before it claims the run: nobody owns it yet, so nothing is marked.
          yield* taskWake.enqueue(cleanNotice);
          yield* taskWake.enqueue(markedNotice);
          let claimRead: boolean | undefined;
          atClaim = Effect.gen(function* () {
            const [claim] = yield* sql<{ wakeupId: string }>`
              SELECT wakeup_id AS "wakeupId" FROM avalon_wakeups
              WHERE status = 'running' AND run_id = ${noticeRun.id}`;
            claimRead = yield* outsideRead({ orgId, wakeupId: claim!.wakeupId });
          }).pipe(Effect.provideService(SqlClient.SqlClient, sql), Effect.orDie);
          const fiber = yield* run();
          yield* Deferred.succeed(release, undefined);
          yield* Fiber.join(fiber);
          onTurn = Effect.void;
          // Read during preparation, after the claim and before any page decision.
          assert.isTrue(claimRead, "outside-read from the claim");
        }).pipe(
          Effect.scoped,
          Effect.provide(
            harness({
              onTurn: () => Effect.suspend(() => onTurn),
              prepare: () =>
                Effect.gen(function* () {
                  if (++prepares === 2) yield* atClaim;
                  return { head: "abc", indexAsOf: DateTime.makeUnsafe(0), read: "/private/tmp" };
                }),
            }),
          ),
        );
      }).pipe(provideDeterministicTestRuntime),
  );

  it.effect(
    "a marked notice T3 starts with no wake-up behind the turn's run, then a rescue: the turn is outside-read once it takes up the rescue",
    () =>
      Effect.gen(function* () {
        let turns = 0;
        let atRescue: boolean | undefined;
        let db: SqlClient.SqlClient | undefined;
        let threadsRef: ThreadManagement.ThreadManagementService["Service"] | undefined;
        const ownStarted = yield* Deferred.make<void>();
        const ownRelease = yield* Deferred.make<void>();
        const noticeStarted = yield* Deferred.make<void>();
        const noticeRelease = yield* Deferred.make<void>();
        const onTurn = () =>
          Effect.suspend(() => {
            const turn = ++turns;
            if (turn === 1)
              return Deferred.succeed(ownStarted, undefined).pipe(
                Effect.andThen(Deferred.await(ownRelease)),
              );
            if (turn === 2)
              return Deferred.succeed(noticeStarted, undefined).pipe(
                Effect.andThen(Deferred.await(noticeRelease)),
              );
            // The rescue's first step: what every outside check in it reads.
            return Effect.gen(function* () {
              const sql = yield* SqlClient.SqlClient;
              const [turnRow] = yield* sql<{ wakeupId: string }>`
                SELECT wakeup_id AS "wakeupId" FROM avalon_wakeups`;
              atRescue = yield* outsideRead({ orgId, wakeupId: turnRow!.wakeupId });
            }).pipe(Effect.provideService(SqlClient.SqlClient, db!), Effect.orDie);
          });
        // The turn ended owing a reply: Avalon sends a rescue, queued behind T3's notice run.
        const bridge = Layer.mock(AvalonReplyBridge)({
          lane: () =>
            Effect.succeedSome({
              chatId: AvalonChatId.make("owner-chat"),
              mode: "reply" as const,
              owed: true,
              voice: "text",
              leadName: "Lead",
            }),
          preparing: () => Effect.void,
          begin: () => Effect.void,
          complete: (input) =>
            Effect.gen(function* () {
              yield* Deferred.await(noticeStarted);
              const [turnRow] = yield* db!<{ threadId: ThreadId }>`
                SELECT thread_id AS "threadId" FROM avalon_wakeups`;
              const sent = yield* threadsRef!.sendToThread({
                commandId: CommandId.make(`avalon-rescue:${input.wakeupId}`),
                projectId: input.projectId,
                threadId: turnRow!.threadId,
                messageId: MessageId.make(`${STORED_ID.rescueMsg}${input.wakeupId}`),
                text: "Invented: answer the owner",
                attachments: [],
                mode: "queue",
                createdBy: "system",
                creationSource: "server",
              });
              yield* Deferred.succeed(noticeRelease, undefined);
              yield* input.waitForFollowUp!(sent.run.id);
            }).pipe(Effect.orDie),
          end: () => Effect.void,
          failed: () => Effect.void,
        });
        yield* Effect.gen(function* () {
          yield* seed;
          const sql = yield* SqlClient.SqlClient;
          const threads = yield* ThreadManagement.ThreadManagementService;
          db = sql;
          threadsRef = threads;
          yield* sql`INSERT INTO avalon_wakeup_outside_reads (org_id, wakeup_id, read_at, source)
            VALUES (${orgId}, 'task:child-task-marked', 0, 'web:news.example.com')`;
          yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(yield* ownerSays("ask"));
          const fiber = yield* run();
          yield* Deferred.await(ownStarted);
          const [turnRow] = yield* sql<{ threadId: ThreadId }>`
            SELECT thread_id AS "threadId" FROM avalon_wakeups`;
          const parent = (yield* threads.getThreadProjection(turnRow!.threadId)).runs[0]!;
          // T3 queues the marked task's notice as a run of its own behind the turn's run.
          const notice = yield* taskNotice(turnRow!.threadId, parent, "marked");
          const { run: noticeRun } = yield* notice.dispatch;
          assert.strictEqual(noticeRun.status, "queued");
          yield* Deferred.succeed(ownRelease, undefined);
          yield* Fiber.join(fiber);
          assert.strictEqual(turns, 3);
          assert.isTrue(atRescue, "outside-read before the rescue's first step");
        }).pipe(Effect.provide(harness({ onTurn }).pipe(Layer.provide(bridge))));
      }).pipe(provideDeterministicTestRuntime),
  );

  it.effect("answers a steer the provider rejects once, in a run the same wake-up adopts", () =>
    Effect.gen(function* () {
      const holdRunning = yield* Deferred.make<void>();
      let onSteer: (input: {
        readonly providerTurnId: string;
      }) => Effect.Effect<void, ProviderAdapterSteerRunError> = () => Effect.void;
      yield* Effect.gen(function* () {
        yield* seed;
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        const threads = yield* ThreadManagement.ThreadManagementService;
        const sql = yield* SqlClient.SqlClient;
        // The turn ends as the steer reaches the provider, which then refuses it.
        onSteer = (input) =>
          Effect.gen(function* () {
            const ended = yield* threads.streamDomainEvents.pipe(
              Stream.filter(
                (event) =>
                  event.type === "provider-turn.updated" &&
                  event.payload.id === input.providerTurnId &&
                  event.payload.completedAt !== null,
              ),
              Stream.take(1),
              Stream.runDrain,
              Effect.orDie,
              Effect.forkChild,
            );
            yield* Deferred.succeed(holdRunning, undefined);
            yield* Fiber.join(ended);
            return yield* new ProviderAdapterSteerRunError({
              driver: ProviderDriverKind.make("claudeAgent"),
              providerThreadId: ProviderThreadId.make("native-1"),
              providerTurnId: ProviderTurnId.make(input.providerTurnId),
            });
          });
        yield* queue.enqueue(yield* ownerSays("ask"));
        const running = yield* threads.streamDomainEvents.pipe(
          Stream.filter(
            (event) => event.type === "provider-turn.updated" && event.payload.status === "running",
          ),
          Stream.take(1),
          Stream.runDrain,
          Effect.forkScoped,
        );
        const fiber = yield* run();
        yield* Fiber.join(running);
        yield* queue.enqueue(yield* ownerSays("again"));
        yield* Fiber.join(fiber);
        const [wakeup, ...others] = yield* sql<{
          wakeupId: string;
          threadId: string;
          status: string;
        }>`SELECT wakeup_id AS "wakeupId", thread_id AS "threadId", status FROM avalon_wakeups`;
        assert.lengthOf(others, 0);
        assert.strictEqual(wakeup!.status, "completed");
        const wakeupId = AvalonWakeupId.make(wakeup!.wakeupId);
        const runs = (yield* threads.getThreadProjection(ThreadId.make(wakeup!.threadId))).runs;
        assert.deepStrictEqual(
          runs.map((entry) => [entry.userMessageId, entry.status]),
          [
            [AvalonIdentity.wakeupMessageId(wakeupId), "completed"],
            [AvalonIdentity.steerMessageId(wakeupId, 1), "completed"],
          ],
        );
        assert.deepStrictEqual(
          yield* sql`SELECT event_id, state, wakeup_id FROM avalon_events ORDER BY event_id`,
          ["again", "ask"].map((id) => ({ event_id: id, state: "done", wakeup_id: wakeupId })),
        );
      }).pipe(
        Effect.scoped,
        Effect.provide(harness({ holdRunning, onSteer: (input) => onSteer(input) })),
      );
    }).pipe(provideDeterministicTestRuntime),
  );

  it.effect("queues two provider-declined steers as distinct next turns in order", () =>
    Effect.gen(function* () {
      const holdRunning = yield* Deferred.make<void>();
      yield* Effect.gen(function* () {
        yield* seed;
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        const threads = yield* ThreadManagement.ThreadManagementService;
        const sql = yield* SqlClient.SqlClient;
        yield* queue.enqueue(yield* ownerSays("ask"));
        const fiber = yield* run();
        const [wake] = yield* sql<{ wakeupId: AvalonWakeupId; threadId: ThreadId }>`
          SELECT wakeup_id AS "wakeupId", thread_id AS "threadId" FROM avalon_wakeups`;
        const ids = ["z-declined-first", "a-declined-second"];
        for (const [index, id] of ids.entries()) {
          const messageId = AvalonIdentity.steerMessageId(wake!.wakeupId, index + 1);
          yield* queue.enqueue({ ...(yield* ownerSays(id)), receivedAt: yield* DateTime.now });
          yield* threads
            .streamStoredEventsFrom({ threadId: wake!.threadId, afterSequence: 0 })
            .pipe(
              Stream.filter(
                ({ event }) =>
                  (event.type === "run.created" || event.type === "run.updated") &&
                  event.payload.userMessageId === messageId &&
                  event.payload.status === "queued",
              ),
              Stream.take(1),
              Stream.runDrain,
            );
          yield* TestClock.adjust("1 second");
        }
        yield* Deferred.succeed(holdRunning, undefined);
        yield* Fiber.join(fiber);
        const runs = (yield* threads.getThreadProjection(wake!.threadId)).runs;
        assert.deepStrictEqual(
          runs.map((entry) => [entry.userMessageId, entry.status]),
          [
            [AvalonIdentity.wakeupMessageId(wake!.wakeupId), "completed"],
            ...ids.map((_, index) => [
              AvalonIdentity.steerMessageId(wake!.wakeupId, index + 1),
              "completed",
            ]),
          ],
        );
        assert.deepStrictEqual(
          yield* sql`SELECT state FROM avalon_events`,
          ids.concat("ask").map(() => ({ state: "done" })),
        );
      }).pipe(
        Effect.provide(
          harness({
            holdRunning: (ordinal) => (ordinal === 1 ? holdRunning : undefined),
            onSteer: ({ providerTurnId }) =>
              Effect.fail(
                new ProviderAdapterSteerDeclinedError({
                  driver: ProviderDriverKind.make("claudeAgent"),
                  providerThreadId: ProviderThreadId.make("native-1"),
                  providerTurnId: ProviderTurnId.make(providerTurnId),
                }),
              ),
          }),
        ),
      );
    }).pipe(provideDeterministicTestRuntime),
  );

  // A server stop cuts the wake-up off before it cancels its queued steer; T3's restart then holds
  // that steer for a person, and the thread reads as busy for good unless recovery cancels it.
  it.effect.each([
    "once",
    "twice",
    "agent paused",
    "stop switch on",
    "fork ended",
    "killed",
  ] as const)(
    "a restart cancels a cut-off wake-up's held steer, and its messages wake once (stopped %s)",
    (stop) =>
      Effect.gen(function* () {
        const holdRunning = yield* Deferred.make<void>();
        yield* Effect.gen(function* () {
          yield* seed;
          const queue = yield* AvalonEventQueue.AvalonEventQueue;
          const threads = yield* ThreadManagement.ThreadManagementService;
          const runtime = yield* ProviderRuntimeRecovery.ProviderRuntimeRecoveryService;
          const runner = yield* WakeupRunner.WakeupRunner;
          const sql = yield* SqlClient.SqlClient;
          yield* queue.enqueue(yield* ownerSays("ask"));
          const fiber = yield* run();
          const [wake] = yield* sql<{ wakeupId: AvalonWakeupId; threadId: ThreadId }>`
          SELECT wakeup_id AS "wakeupId", thread_id AS "threadId" FROM avalon_wakeups`;
          const steerId = AvalonIdentity.steerMessageId(wake!.wakeupId, 1);
          yield* queue.enqueue({
            ...(yield* ownerSays("follow-up")),
            receivedAt: yield* DateTime.now,
          });
          yield* threads
            .streamStoredEventsFrom({ threadId: wake!.threadId, afterSequence: 0 })
            .pipe(
              Stream.filter(
                ({ event }) =>
                  (event.type === "run.created" || event.type === "run.updated") &&
                  event.payload.userMessageId === steerId &&
                  event.payload.status === "queued",
              ),
              Stream.take(1),
              Stream.runDrain,
            );
          // The stop, in the server's order: T3 settles the run while it refuses new commands, the
          // wake-up is cut off, and the next start holds the queue for a person.
          yield* runtime.prepareForShutdown;
          yield* runtime.reconcile("shutdown");
          yield* Fiber.interrupt(fiber);
          yield* runtime.reconcile("startup");
          // A second stop before any repair, as a host an older build left stuck went through.
          if (stop === "twice") {
            yield* runtime.prepareForShutdown;
            yield* runtime.reconcile("shutdown");
            yield* runtime.reconcile("startup");
          }
          if (stop === "agent paused")
            yield* sql`UPDATE avalon_agents SET paused_at = '2026-11-08T00:00:00.000Z' WHERE agent_id = ${agentId}`;
          if (stop === "stop switch on")
            yield* sql`INSERT INTO avalon_org_state (org_id, paused, paused_at, paused_by)
            VALUES (${orgId}, 1, 0, 'owner')
            ON CONFLICT (org_id) DO UPDATE SET paused = 1, paused_at = 0, paused_by = 'owner'`;
          const steerOf = () =>
            threads
              .getThreadProjection(wake!.threadId)
              .pipe(Effect.map(({ runs }) => runs.find((one) => one.userMessageId === steerId)));
          assert.deepInclude(yield* steerOf(), { status: "queued", queueHeld: true });
          // A hard kill: the wake-up never cleaned up, and the run left held is its own.
          if (stop === "killed") {
            yield* sql`UPDATE avalon_wakeups SET status = 'running', ended_at = NULL, why_code = NULL,
              run_id = ${(yield* steerOf())!.id} WHERE wakeup_id = ${wake!.wakeupId}`;
            yield* sql`UPDATE avalon_events SET state = 'claimed', wakeup_id = ${wake!.wakeupId}`;
          }
          // A disposable fork ends with its turn, so its thread is no longer a lead's live one.
          if (stop === "fork ended") {
            yield* sql`UPDATE avalon_agent_threads SET ended_at = 1 WHERE thread_id = ${wake!.threadId}`;
            yield* sql`UPDATE avalon_leads SET thread_id = NULL WHERE agent_id = ${agentId}`;
          }
          // Up again, T3's worker runs the continuation the stop left pending, before Avalon's
          // recovery has looked: on a lead's thread it starts nothing.
          const root = (yield* threads.getThreadProjection(wake!.threadId)).runs.find(
            (one) => one.userMessageId === AvalonIdentity.wakeupMessageId(wake!.wakeupId),
          )!;
          yield* RestartContinuation.continueRestartedRun({
            threadId: wake!.threadId,
            sourceRunId: root.id,
          });
          yield* runner.recover;
          assert.strictEqual((yield* steerOf())?.status, "cancelled");
          // A second start finds nothing left to cancel.
          yield* runner.recover;
          if (stop === "fork ended") {
            yield* sql`UPDATE avalon_agent_threads SET ended_at = NULL WHERE thread_id = ${wake!.threadId}`;
            yield* sql`UPDATE avalon_leads SET thread_id = ${wake!.threadId} WHERE agent_id = ${agentId}`;
          }
          // Nothing runs on the thread until Avalon wakes the agent, and not while it's held back.
          assert.isTrue(
            (yield* threads.getThreadProjection(wake!.threadId)).runs.every(
              (one) => one.status === "cancelled",
            ),
          );
          // Held back, the messages wait in the queue; nothing is dropped.
          assert.deepStrictEqual(yield* sql`SELECT state FROM avalon_events ORDER BY event_id`, [
            { state: "queued" },
            { state: "queued" },
          ]);
          if (stop === "agent paused") {
            assert.deepStrictEqual(yield* queue.readyLeads(orgId), []);
            yield* sql`UPDATE avalon_agents SET paused_at = NULL WHERE agent_id = ${agentId}`;
          }
          if (stop === "stop switch on")
            yield* sql`UPDATE avalon_org_state SET paused = 0, paused_at = NULL, paused_by = NULL`;
          yield* Fiber.join(yield* run());
          assert.deepStrictEqual(yield* sql`SELECT state FROM avalon_events ORDER BY event_id`, [
            { state: "done" },
            { state: "done" },
          ]);
          assert.deepStrictEqual(
            yield* sql`SELECT status FROM avalon_wakeups ORDER BY started_at, wakeup_id`,
            [{ status: "interrupted" }, { status: "completed" }],
          );
          // The steer never reached the provider; the one later turn saw both messages.
          const { runs, providerTurns } = yield* threads.getThreadProjection(wake!.threadId);
          assert.deepStrictEqual(
            runs.map((entry) => entry.status),
            ["cancelled", "cancelled", "completed"],
          );
          const steer = runs.find((entry) => entry.userMessageId === steerId)!;
          assert.isFalse(providerTurns.some((turn) => turn.runAttemptId === steer.activeAttemptId));
        }).pipe(
          Effect.provide(
            harness({
              holdRunning: (ordinal) => (ordinal === 1 ? holdRunning : undefined),
              onSteer: ({ providerTurnId }) =>
                Effect.fail(
                  new ProviderAdapterSteerDeclinedError({
                    driver: ProviderDriverKind.make("claudeAgent"),
                    providerThreadId: ProviderThreadId.make("native-1"),
                    providerTurnId: ProviderTurnId.make(providerTurnId),
                  }),
                ),
            }),
          ),
        );
      }).pipe(provideDeterministicTestRuntime),
  );

  it.effect("answers the queued steer when completion wins against Stop", () =>
    Effect.gen(function* () {
      const firstRun = yield* Deferred.make<{ threadId: ThreadId; runId: RunId }>();
      const finishFirst = yield* Deferred.make<void>();
      const holdInterrupt = yield* Deferred.make<void>();
      const followupRunning = yield* Deferred.make<void>();
      const adopted = yield* Deferred.make<void>();
      const finishFollowup = yield* Deferred.make<void>();
      const initialReply = "The original invoice is ready.";
      const followupReply = "I also updated the billing address.";
      const waiter = Layer.effect(
        ThreadManagement.ThreadManagementService,
        Effect.map(ThreadManagement.ThreadManagementService, (threads) => ({
          ...threads,
          sendToThread: (input: Parameters<typeof threads.sendToThread>[0]) =>
            input.mode === "steer"
              ? Effect.fail(
                  new ThreadManagement.ThreadManagementNoSteerableRunError({
                    threadId: input.threadId,
                    mode: input.mode,
                  }),
                )
              : threads.sendToThread(input),
          waitForThread: (input: Parameters<typeof threads.waitForThread>[0]) =>
            Effect.gen(function* () {
              const root = yield* Deferred.await(firstRun);
              if (input.runId !== root.runId) yield* Deferred.succeed(adopted, undefined);
              const result = yield* threads.waitForThread(input);
              if (input.runId === root.runId) yield* Deferred.await(followupRunning);
              return result;
            }),
        })),
      );
      yield* Effect.gen(function* () {
        yield* privateRequest("first");
        const sql = yield* SqlClient.SqlClient;
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        const threads = yield* ThreadManagement.ThreadManagementService;
        const stop = yield* AvalonStop.AvalonStop;
        yield* stop.attach(yield* AvalonStop.makeFanOut(Option.none()));

        const wake = yield* run();
        const { threadId, runId } = yield* Deferred.await(firstRun);
        const [row] = yield* sql<{ wakeupId: AvalonWakeupId }>`SELECT wakeup_id AS "wakeupId"
          FROM avalon_wakeups WHERE org_id = ${orgId} ORDER BY wakeup_id`;
        const wakeupId = row!.wakeupId;
        const persistedRun = Effect.fn("test.persistedRun")(function* (
          matches: (candidate: OrchestrationV2Run) => boolean,
        ) {
          return yield* threads.streamStoredEventsFrom({ threadId, afterSequence: 0 }).pipe(
            Stream.filterMap(({ event }) =>
              (event.type === "run.created" || event.type === "run.updated") &&
              matches(event.payload)
                ? Result.succeed(event.payload)
                : Result.failVoid,
            ),
            Stream.runHead,
            Effect.map(Option.getOrThrow),
          );
        });
        yield* persistedRun(
          (candidate) => candidate.id === runId && candidate.status === "running",
        );
        const followup = yield* ownerSays("follow-up", "direct");
        yield* sql`UPDATE avalon_chats SET last_seq = (SELECT MAX(seq) FROM avalon_messages
          WHERE org_id = ${orgId} AND chat_id = 'direct')
          WHERE org_id = ${orgId} AND chat_id = 'direct'`;
        yield* queue.enqueue(followup);
        const queued = yield* persistedRun(
          (candidate) =>
            candidate.userMessageId === AvalonIdentity.steerMessageId(wakeupId, 1) &&
            candidate.status === "queued",
        );
        assert.deepStrictEqual(
          yield* stop.interrupt(
            [{ _tag: "person", orgId, personId: AvalonPersonId.make("owner") }],
            {
              orgId,
              wakeupId,
            },
          ),
          { interrupted: true },
        );
        assert.strictEqual(yield* AvalonStop.requestedStopRun(orgId, wakeupId), runId);
        yield* Deferred.succeed(finishFirst, undefined);
        yield* persistedRun(
          (candidate) => candidate.id === runId && candidate.status === "completed",
        );
        yield* Deferred.succeed(holdInterrupt, undefined);
        yield* persistedRun(
          (candidate) => candidate.id === queued.id && candidate.status === "running",
        );

        yield* Deferred.succeed(followupRunning, undefined);
        // Keep the follow-up open until the waiter adopts it or the wake-up closes.
        yield* Effect.raceFirst(Deferred.await(adopted), Fiber.join(wake));
        yield* Deferred.succeed(finishFollowup, undefined);
        yield* worker.drain();
        yield* Fiber.join(wake);

        assert.deepStrictEqual(
          yield* sql`SELECT author_kind, body FROM avalon_messages
            WHERE org_id = ${orgId} AND chat_id = 'direct' AND author_kind <> 'human' ORDER BY seq`,
          [
            { author_kind: "agent", body: initialReply },
            { author_kind: "agent", body: followupReply },
          ],
        );
        assert.deepStrictEqual(
          yield* sql`SELECT state, wakeup_id, replied_at IS NOT NULL AS answered FROM avalon_events
            WHERE org_id = ${orgId} AND event_id = 'follow-up' ORDER BY event_id`,
          [{ state: "done", wakeup_id: wakeupId, answered: 1 }],
        );
      }).pipe(
        Effect.provide(
          harnessWith(
            {
              beforeTurn: ({ runOrdinal, threadId, runId }) =>
                runOrdinal === 1
                  ? Deferred.succeed(firstRun, { threadId, runId }).pipe(Effect.asVoid)
                  : Effect.void,
              holdInterrupt,
              holdRunning: (ordinal) => [finishFirst, finishFollowup][ordinal - 1],
              replyText: (ordinal) => [initialReply, followupReply][ordinal - 1],
            },
            Layer.mergeAll(waiter, ReplyBridge.layer.pipe(Layer.provideMerge(chatLayers))),
          ),
        ),
      );
    }).pipe(provideDeterministicTestRuntime),
  );

  it.effect(
    "answers a message whose steer never reached the thread in exactly one later wake-up",
    () =>
      Effect.gen(function* () {
        const holdRunning = yield* Deferred.make<void>();
        const steering = yield* Deferred.make<void>();
        const fixture = { holdRunning, steering, steerFails: true };
        yield* Effect.gen(function* () {
          yield* seed;
          const queue = yield* AvalonEventQueue.AvalonEventQueue;
          const threads = yield* ThreadManagement.ThreadManagementService;
          const sql = yield* SqlClient.SqlClient;
          yield* queue.enqueue(yield* ownerSays("ask"));
          const running = yield* threads.streamDomainEvents.pipe(
            Stream.filter(
              (event) =>
                event.type === "provider-turn.updated" && event.payload.status === "running",
            ),
            Stream.take(1),
            Stream.runDrain,
            Effect.forkScoped,
          );
          const fiber = yield* run();
          yield* Fiber.join(running);
          yield* queue.enqueue(yield* ownerSays("again"));
          yield* Deferred.await(steering);
          yield* Deferred.succeed(holdRunning, undefined);
          yield* Fiber.join(fiber);
          const [first] = yield* sql<{ wakeupId: string; threadId: string }>`
          SELECT wakeup_id AS "wakeupId", thread_id AS "threadId" FROM avalon_wakeups`;
          assert.deepStrictEqual(
            yield* sql`SELECT event_id, state FROM avalon_events ORDER BY event_id`,
            [
              { event_id: "again", state: "queued" },
              { event_id: "ask", state: "done" },
            ],
          );
          yield* Fiber.join(yield* run());
          const wakeups = yield* sql<{ wakeupId: string; status: string }>`
          SELECT wakeup_id AS "wakeupId", status FROM avalon_wakeups ORDER BY started_at, wakeup_id`;
          assert.deepStrictEqual(
            wakeups.map((entry) => entry.status),
            ["completed", "completed"],
          );
          assert.deepStrictEqual(
            yield* sql`SELECT event_id, wakeup_id FROM avalon_events WHERE state = 'done' ORDER BY event_id`,
            [
              { event_id: "again", wakeup_id: wakeups[1]!.wakeupId },
              { event_id: "ask", wakeup_id: first!.wakeupId },
            ],
          );
          const runs = (yield* threads.getThreadProjection(ThreadId.make(first!.threadId))).runs;
          assert.isFalse(
            runs.some((entry) => entry.userMessageId.startsWith(STORED_ID.steerMsg)),
            "no steer reached the thread",
          );
          assert.deepStrictEqual(yield* queue.readyLeads(orgId), []);
        }).pipe(Effect.scoped, Effect.provide(harness(fixture)));
      }).pipe(provideDeterministicTestRuntime),
  );

  it.effect(
    "adopts a steer that lands after the turn, and lets its Avalon tool calls through",
    () =>
      Effect.gen(function* () {
        const wholeThreadReads: Array<ThreadId> = [];
        const entered = yield* Deferred.make<void>();
        const hold = yield* Deferred.make<void>();
        const steering = yield* Deferred.make<void>();
        const calls: Array<string> = [];
        let check: (threadId: ThreadId) => Effect.Effect<void> = () => Effect.void;
        yield* Effect.gen(function* () {
          yield* seed;
          const queue = yield* AvalonEventQueue.AvalonEventQueue;
          const threads = yield* ThreadManagement.ThreadManagementService;
          const sql = yield* SqlClient.SqlClient;
          const services = yield* Effect.context<
            AvalonIdentity.AvalonIdentity | McpSessionRegistry.McpSessionRegistry
          >();
          check = (threadId) =>
            resolveAgent(threadId).pipe(
              Effect.provideContext(services),
              Effect.match({
                onFailure: (error) => calls.push(error.message),
                onSuccess: () => calls.push("allowed"),
              }),
            );
          yield* queue.enqueue(yield* ownerSays("ask"));
          const fiber = yield* run();
          yield* Deferred.await(entered);
          // The turn has not started streaming, so the steer cannot join it.
          yield* queue.enqueue(yield* ownerSays("again"));
          yield* Deferred.await(steering);
          yield* Deferred.succeed(hold, undefined);
          yield* Fiber.join(fiber);
          assert.deepStrictEqual(
            wholeThreadReads,
            [],
            "the wake-up read no thread's whole history",
          );
          const [wakeup, ...others] = yield* sql<{
            wakeupId: string;
            threadId: string;
            status: string;
          }>`
          SELECT wakeup_id AS "wakeupId", thread_id AS "threadId", status FROM avalon_wakeups ORDER BY wakeup_id`;
          assert.lengthOf(others, 0);
          assert.strictEqual(wakeup!.status, "completed");
          const wakeupId = AvalonWakeupId.make(wakeup!.wakeupId);
          const runs = (yield* threads.getThreadProjection(ThreadId.make(wakeup!.threadId))).runs;
          assert.deepStrictEqual(
            runs.map((entry) => [entry.userMessageId, entry.status]),
            [
              [AvalonIdentity.wakeupMessageId(wakeupId), "completed"],
              [AvalonIdentity.steerMessageId(wakeupId, 1), "completed"],
            ],
          );
          // Both runs' Avalon MCP calls resolve to the lead; before adoption the second was refused.
          assert.deepStrictEqual(calls, ["allowed", "allowed"]);
          assert.deepStrictEqual(
            yield* sql`SELECT event_id, state FROM avalon_events ORDER BY event_id`,
            [
              { event_id: "again", state: "done" },
              { event_id: "ask", state: "done" },
            ],
          );
        }).pipe(
          Effect.provide(
            harness({
              entered,
              hold,
              steering,
              onTurn: ({ threadId }) => check(threadId),
              wholeThreadReads,
            }),
          ),
        );
      }).pipe(provideDeterministicTestRuntime),
  );

  it.effect(
    "settles a turn that fails at start while a burst steers in, then answers each separately",
    () =>
      Effect.gen(function* () {
        const fixture = {
          entered: yield* Deferred.make<void>(),
          hold: yield* Deferred.make<void>(),
          failed: true,
        };
        const ids = Array.from({ length: 11 }, (_, n) => `m${String(n).padStart(2, "0")}`);
        const allSteered = yield* Deferred.make<void>();
        const steered = new Set<string>();
        const ended: Array<string> = [];
        const outcomes: Array<string> = [];
        const bridge = Layer.mock(AvalonReplyBridge)({
          lane: () =>
            Effect.succeedSome({
              chatId: AvalonChatId.make("owner-chat"),
              mode: "reply" as const,
              owed: true,
              voice: "text",
              leadName: "Lead",
            }),
          preparing: () => Effect.void,
          begin: () => Effect.void,
          complete: () => Effect.void,
          steered: Effect.fn("test.steered")(function* (_orgId, _wakeupId, steer) {
            for (const id of steer?.eventIds ?? []) steered.add(id);
            if (steered.size === ids.length - 1) yield* Deferred.succeed(allSteered, undefined);
          }),
          end: (input) => Effect.sync(() => void ended.push(input.wakeupId)),
          failed: (input) => Effect.sync(() => void outcomes.push(input.outcome)),
        });
        yield* Effect.gen(function* () {
          yield* seed;
          const queue = yield* AvalonEventQueue.AvalonEventQueue;
          const threads = yield* ThreadManagement.ThreadManagementService;
          const sql = yield* SqlClient.SqlClient;
          yield* queue.enqueue(yield* ownerSays("m00"));
          const fiber = yield* run();
          yield* Deferred.await(fixture.entered);
          for (const id of ids.slice(1)) yield* queue.enqueue(yield* ownerSays(id));
          yield* Deferred.await(allSteered);
          yield* Deferred.succeed(fixture.hold, undefined);
          yield* Fiber.join(fiber);
          const [first] = yield* sql<{ wakeupId: string; threadId: string; status: string }>`
          SELECT wakeup_id AS "wakeupId", thread_id AS "threadId", status FROM avalon_wakeups`;
          assert.strictEqual(first!.status, "failed");
          assert.deepStrictEqual([...new Set(ended)], [first!.wakeupId]);
          assert.deepStrictEqual(outcomes, ["retrying"]);
          const projection = yield* threads.getThreadProjection(ThreadId.make(first!.threadId));
          assert.isFalse(projection.runs.some((entry) => entry.status === "queued"));
          assert.deepStrictEqual(
            yield* sql`SELECT DISTINCT state FROM avalon_events ORDER BY state`,
            [{ state: "queued" }],
          );

          fixture.failed = false;
          yield* TestClock.adjust("15 seconds");
          for (const _id of ids) yield* Fiber.join(yield* run());
          assert.deepStrictEqual(
            yield* sql`SELECT status, event_ids FROM avalon_wakeups
            WHERE org_id = ${orgId} ORDER BY started_at, wakeup_id`,
            [
              { status: "failed", event_ids: JSON.stringify(ids) },
              ...ids.map((id) => ({ status: "completed", event_ids: JSON.stringify([id]) })),
            ],
          );
          assert.deepStrictEqual(
            yield* sql`SELECT event_id, state FROM avalon_events WHERE org_id = ${orgId} ORDER BY event_id`,
            ids.map((id) => ({ event_id: id, state: "done" })),
          );
          assert.lengthOf(new Set(ended), ids.length + 1);
        }).pipe(Effect.scoped, Effect.provide(harness(fixture).pipe(Layer.provide(bridge))));
      }).pipe(provideDeterministicTestRuntime),
  );

  // One turn at a time keeps main's rule: the agent's last thread. With more, each direct chat's
  // own threads count, so a cleared lead pointer no longer hides an unfinished provider turn.
  it.effect.each(["direct", "team_group"] as const)(
    "defers claims in a %s chat while an interrupted run's provider turn is unfinished",
    (kind) =>
      Effect.gen(function* () {
        yield* seed;
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        const runner = yield* WakeupRunner.WakeupRunner;
        const sql = yield* SqlClient.SqlClient;
        if (kind === "direct")
          yield* sql`UPDATE avalon_chats SET kind = 'direct', direct_key = 'owner:lead'
          WHERE org_id = ${orgId} AND chat_id = 'owner-chat'`;
        yield* queue.enqueue(event("first"));
        yield* Fiber.join(yield* run());
        const threads = yield* ThreadManagement.ThreadManagementService;
        const [lead] = yield* sql<{ thread_id: string }>`SELECT thread_id FROM avalon_leads`;
        const projection = yield* threads.getThreadProjection(ThreadId.make(lead!.thread_id));
        const sink = yield* EventSink.EventSinkV2;
        const turn = projection.providerTurns[0]!;
        const occurredAt = yield* DateTime.now;
        yield* sink.write({
          events: [
            {
              id: EventId.make("unfinished-run"),
              type: "run.updated",
              threadId: projection.thread.id,
              occurredAt,
              payload: { ...projection.runs[0]!, status: "interrupted" },
            },
            {
              id: EventId.make("unfinished-turn"),
              type: "provider-turn.updated",
              threadId: projection.thread.id,
              occurredAt,
              payload: { ...turn, status: "running", completedAt: null },
            },
          ],
        });
        if (kind === "direct")
          yield* sql`UPDATE avalon_leads SET thread_id = NULL WHERE org_id = ${orgId} AND agent_id = ${agentId}`;
        yield* queue.enqueue(event("next"));
        const deferred = yield* runner.runOnce(orgId, agentId).pipe(Effect.forkChild);
        yield* TestClock.adjust("60 seconds");
        yield* Fiber.join(deferred);
        assert.deepStrictEqual(yield* sql`SELECT status FROM avalon_wakeups`, [
          { status: "completed" },
        ]);
        assert.deepStrictEqual(
          yield* sql`SELECT state, attempts FROM avalon_events WHERE event_id = 'next'`,
          [{ state: "queued", attempts: 0 }],
        );
        yield* sink.write({
          events: [
            {
              id: EventId.make("finished-turn"),
              type: "provider-turn.updated",
              threadId: projection.thread.id,
              occurredAt: yield* DateTime.now,
              payload: turn,
            },
          ],
        });
        yield* Fiber.join(yield* run());
        assert.lengthOf(yield* sql`SELECT 1 FROM avalon_wakeups`, 2);
      }).pipe(Effect.provide(harness()), provideDeterministicTestRuntime),
  );

  it.effect(
    "holds a memory failure behind one notice and runs the held turn after memory returns",
    () =>
      Effect.gen(function* () {
        let blocked = true;
        const invalid = new Memory.MemoryCheckoutInvalid({
          orgId,
          operation: "sync",
          reason: "Unfinished Git operation",
        });
        const program = Effect.gen(function* () {
          yield* privateRequest("memory-held");
          const sql = yield* SqlClient.SqlClient;
          for (const _attempt of [1, 2, 3]) {
            assert.strictEqual((yield* Fiber.await(yield* run()))._tag, "Failure");
            assert.deepStrictEqual(
              yield* sql`SELECT state, attempts FROM avalon_events WHERE org_id = ${orgId}`,
              [{ state: "queued", attempts: 0 }],
            );
          }
          const notices = sql`SELECT m.body FROM avalon_messages m JOIN avalon_widgets w
          ON w.org_id = m.org_id AND w.message_id = m.message_id
          WHERE m.org_id = ${orgId} AND w.type = 'host_trouble' ORDER BY m.message_id`;
          assert.deepStrictEqual(yield* notices, [
            { body: "Avalon Flow couldn't load saved memory, so Lead couldn't work." },
          ]);
          assert.deepStrictEqual(
            yield* sql`SELECT cause FROM avalon_troubles WHERE org_id = ${orgId} AND closed_at IS NULL`,
            [{ cause: "memory" }],
          );
          blocked = false;
          yield* Fiber.join(yield* run());
          assert.deepStrictEqual(
            yield* sql`SELECT state FROM avalon_events WHERE org_id = ${orgId}`,
            [{ state: "done" }],
          );
          assert.lengthOf(yield* notices, 1);
          assert.deepStrictEqual(
            yield* sql`SELECT cause FROM avalon_troubles WHERE org_id = ${orgId} AND closed_at IS NOT NULL`,
            [{ cause: "memory" }],
          );
        });
        yield* program.pipe(
          Effect.provide(
            harnessWith(
              {
                prepare: () =>
                  blocked
                    ? Effect.fail(invalid)
                    : Effect.succeed({
                        head: "abc",
                        indexAsOf: DateTime.makeUnsafe(0),
                        read: "/private/tmp",
                      }),
              },
              hostCare,
            ),
          ),
        );
      }).pipe(provideDeterministicTestRuntime),
  );

  it.effect(
    "answers a cold Claude wake-up once when its first CLI exits before prompt delivery",
    () =>
      Effect.gen(function* () {
        const cli = makeFakeClaudeCli(true, true);
        const query = yield* ClaudeAdapter.ClaudeAgentSdkQueryRunner;
        const beforeTurn = Effect.fn("test.coldClaudeStart")(
          function* (input: ProviderAdapterTurnInput) {
            const opened = yield* query.open({
              threadId: input.threadId,
              providerSessionId: input.providerThread.providerSessionId!,
              options: {
                ...ClaudeAdapter.makeClaudeQueryOptions({
                  modelSelection: input.modelSelection,
                  nativeThreadId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
                  title: "Lead",
                  resume: false,
                  cwd: null,
                  environment: { PATH: "/usr/bin" },
                  mcpServers: { "t3-code": { type: "http", url: "http://127.0.0.1:43123/mcp" } },
                }),
                pathToClaudeCodeExecutable: "/opt/claude/cli.js",
                spawnClaudeCodeProcess: cli.spawn,
              },
            });
            yield* opened
              .setModel(input.modelSelection.model)
              .pipe(Effect.ensuring(opened.close.pipe(Effect.ignore)));
          },
          (effect, input) =>
            effect.pipe(
              Effect.mapError(
                (cause) =>
                  new ProviderAdapterTurnStartError({
                    cause,
                    driver: ProviderDriverKind.make("claudeAgent"),
                    runId: input.runId,
                    threadId: input.threadId,
                    providerThreadId: input.providerThread.id,
                  }),
              ),
            ),
        );
        yield* Effect.gen(function* () {
          yield* privateRequest("cold");
          const sql = yield* SqlClient.SqlClient;
          yield* Fiber.join(yield* run());
          assert.deepStrictEqual(
            yield* sql`SELECT status FROM avalon_wakeups WHERE org_id = ${orgId}`,
            [{ status: "completed" }],
          );
          assert.deepStrictEqual(
            yield* sql`SELECT author_kind, body FROM avalon_messages WHERE org_id = ${orgId} AND author_kind IN ('agent', 'system') ORDER BY seq`,
            [{ author_kind: "agent", body: "The fixture is ready." }],
          );
          assert.deepStrictEqual(
            yield* sql`SELECT cause FROM avalon_troubles WHERE org_id = ${orgId}`,
            [],
          );
          assert.lengthOf(cli.spawns, 2);
        }).pipe(
          Effect.provide(
            harnessWith(
              { beforeTurn, replyText: "The fixture is ready." },
              ReplyBridge.layer.pipe(Layer.provide(chatLayers), Layer.provideMerge(hostCare)),
            ),
          ),
        );
      }).pipe(
        Effect.provide(ClaudeAdapter.layerQueryRunner.pipe(Layer.provide(PortScanner.layerTest))),
        Effect.provideService(
          ProviderEventLoggers.ProviderEventLoggers,
          ProviderEventLoggers.NoOpProviderEventLoggers,
        ),
        Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
        provideDeterministicTestRuntime,
      ),
  );

  it.effect.each(["MemorySyncConflict", "MemoryCheckoutInvalid"] as const)(
    "fails and backs off %s without launching a provider",
    (tag) =>
      Effect.gen(function* () {
        const error =
          tag === "MemorySyncConflict"
            ? new Memory.MemorySyncConflict({ orgId, operation: "sync", reason: "fixture" })
            : new Memory.MemoryCheckoutInvalid({ orgId, operation: "checkout", reason: "fixture" });
        let notified = 0;
        yield* Effect.gen(function* () {
          yield* seed;
          const queue = yield* AvalonEventQueue.AvalonEventQueue;
          yield* queue.enqueue(event("memory-failure"));
          const result = yield* Fiber.await(yield* run());
          assert.strictEqual(result._tag, "Failure");
          const sql = yield* SqlClient.SqlClient;
          assert.deepStrictEqual(yield* sql`SELECT state, attempts FROM avalon_events`, [
            { state: "queued", attempts: 1 },
          ]);
          assert.deepStrictEqual(yield* sql`SELECT status, thread_id FROM avalon_wakeups`, [
            { status: "failed", thread_id: null },
          ]);
          assert.strictEqual(notified, tag === "MemoryCheckoutInvalid" ? 1 : 0);
        }).pipe(
          Effect.provide(
            harness({ prepare: () => Effect.fail(error) }).pipe(
              Layer.provide(
                Layer.succeed(WakeupRunner.AvalonWakeupHooks, {
                  memoryCheckoutInvalid: () =>
                    Effect.sync(() => {
                      notified++;
                    }),
                }),
              ),
            ),
          ),
        );
      }).pipe(provideDeterministicTestRuntime),
  );

  it.effect(
    "clears temporary files at once when a wake-up fails for space and retries it once, telling the owner only when that fails too",
    () =>
      Effect.gen(function* () {
        const told: Array<string> = [];
        const full = new Memory.MemoryError({
          orgId,
          operation: "prepareWakeup",
          cause: PlatformError.systemError({
            _tag: "Unknown",
            module: "FileSystem",
            method: "writeFile",
            pathOrDescriptor: "/tmp/avalon-x/config",
            cause: Object.assign(new Error("ENOSPC"), { errno: -28, code: "ENOSPC" }),
          }),
        });
        const care = Layer.succeed(
          AvalonHostCare,
          AvalonHostCare.of({
            host: true,
            clean: () => Effect.die("cleaned through spaceFailed"),
            spaceFailed: () =>
              Effect.sync(() => {
                const first = !told.includes("clean out_of_space");
                if (first) told.push("clean out_of_space");
                return first;
              }),
            storageFailed: () => Effect.void,
            storageRecovered: () => Effect.void,
            devFullDisk: Effect.void,
            failed: (input) =>
              Effect.sync(() => {
                told.push(`notice ${input.cause} ${input.eventIds.join(",")}`);
                return true;
              }),
            succeeded: () => Effect.void,
            troubleOpen: () => Effect.succeed(false),
            causeFor: () => Effect.undefined,
            refresh: () => Effect.void,
            checkBackup: () => Effect.void,
            postOfflineNotice: () => Effect.die("no startup pass here"),
            status: () => Effect.die("not read here"),
            statusList: () => Effect.die("not read here"),
            restartHandled: () => Effect.die("not used here"),
            freeSpace: () => Effect.die("not tapped here"),
            backUpNow: () => Effect.die("not tapped here"),
            retry: () => Effect.die("not tapped here"),
          }),
        );
        yield* Effect.gen(function* () {
          yield* seed;
          const queue = yield* AvalonEventQueue.AvalonEventQueue;
          const sql = yield* SqlClient.SqlClient;
          yield* queue.enqueue(event("space"));
          assert.strictEqual((yield* Fiber.await(yield* run()))._tag, "Failure");
          // Cleared, back in the queue at once, no attempt spent, nobody told.
          const firstAt = yield* Clock.currentTimeMillis;
          assert.deepStrictEqual(told, ["clean out_of_space"]);
          assert.deepStrictEqual(yield* sql`SELECT state, attempts FROM avalon_events`, [
            { state: "queued", attempts: 0 },
          ]);
          assert.isAtMost(
            (yield* sql<{
              notBefore: number;
            }>`SELECT not_before AS "notBefore" FROM avalon_events`)[0]!.notBefore,
            firstAt,
          );
          // Still full: the owner's notice, and the turn held for when there is space.
          assert.strictEqual((yield* Fiber.await(yield* run()))._tag, "Failure");
          const heldAt = yield* Clock.currentTimeMillis;
          assert.deepStrictEqual(told, ["clean out_of_space", "notice space space"]);
          assert.deepStrictEqual(
            yield* sql`SELECT state, attempts, not_before > ${heldAt} AS later FROM avalon_events`,
            [{ state: "queued", attempts: 0, later: 1 }],
          );
        }).pipe(
          Effect.provide(harness({ prepare: () => Effect.fail(full) }).pipe(Layer.provide(care))),
        );
      }).pipe(provideDeterministicTestRuntime),
  );

  it.effect.each(["released", "shared", "releasing"] as const)(
    "expires retired leads' queued events and ends their durable thread registration (%s)",
    (outcome) =>
      Effect.gen(function* () {
        const entered = yield* Deferred.make<void>();
        const hold = yield* Deferred.make<void>();
        const releaseEntered = yield* Deferred.make<void>();
        const releaseHold = yield* Deferred.make<void>();
        const releaseDone = yield* Deferred.make<void>();
        yield* Effect.gen(function* () {
          yield* seed;
          const queue = yield* AvalonEventQueue.AvalonEventQueue;
          const sql = yield* SqlClient.SqlClient;
          yield* queue.enqueue(event("first"));
          const active = yield* run();
          yield* Deferred.await(entered);
          yield* queue.enqueue(event("retired"));
          const identity = yield* AvalonIdentity.AvalonIdentity;
          const threads = yield* ThreadManagement.ThreadManagementService;
          const sessions = yield* ProviderSessionManager.ProviderSessionManagerV2;
          const [lead] = yield* sql<{ thread_id: string }>`SELECT thread_id FROM avalon_leads`;
          const threadId = ThreadId.make(lead!.thread_id);
          const projection = yield* threads.getThreadProjection(threadId);
          const credentials = yield* McpSessionRegistry.McpSessionRegistry;
          const issued = yield* credentials.issue({
            threadId,
            providerInstanceId: ProviderInstanceId.make("codex"),
          });
          const token = issued.config.authorizationHeader.slice(7);
          const caller = yield* credentials.resolve(token);
          assert.isDefined(caller);
          yield* identity.resolveAgent(caller!);
          yield* sql`UPDATE avalon_agents SET retired_at = '2026-11-08T00:00:00.000Z' WHERE org_id = ${orgId} AND agent_id = ${agentId}`;
          let stops = 0;
          let again = false;
          const retiringRunner = yield* WakeupRunner.WakeupRunner.pipe(
            Effect.provide(Layer.fresh(WakeupRunner.layer)),
            Effect.provideService(ThreadManagement.ThreadManagementService, {
              ...threads,
              forceStopThread: Effect.fn("test.forceStopThread")(function* (input) {
                stops++;
                const result = yield* threads.forceStopThread(input);
                if (!again) assert.strictEqual(result.outcome, stops === 1 ? outcome : "released");
                return result;
              }),
            }),
            Effect.provideService(AvalonIdentity.AvalonIdentity, {
              ...identity,
              endAgentThread: Effect.fn("test.endAgentThread")(function* (
                input: Parameters<typeof identity.endAgentThread>[0],
              ) {
                const projection = yield* threads
                  .getThreadProjection(input.threadId)
                  .pipe(Effect.orDie);
                assert.isTrue(identity.isAgentThread(input.threadId));
                for (const providerThread of projection.providerThreads)
                  if (providerThread.providerSessionId !== null)
                    assert.strictEqual(
                      yield* sessions.isLive(providerThread.providerSessionId),
                      outcome === "shared",
                    );
                return yield* identity.endAgentThread(input);
              }),
            }),
          );
          const firstPass = yield* retiringRunner.runOnce(orgId, agentId).pipe(Effect.forkChild);
          if (outcome === "releasing") {
            yield* Deferred.await(releaseEntered);
            yield* TestClock.adjust("10 seconds");
          }
          yield* Fiber.join(firstPass);
          assert.strictEqual(identity.isAgentThread(threadId), outcome === "releasing");
          if (outcome === "releasing") {
            assert.isTrue(identity.isAgentThread(threadId));
            assert.lengthOf(
              yield* sql`SELECT 1 FROM avalon_agent_threads WHERE ended_at IS NULL`,
              1,
            );
            yield* Deferred.succeed(releaseHold, undefined);
            yield* Deferred.await(releaseDone);
          }
          yield* retiringRunner.runOnce(orgId, agentId);
          assert.strictEqual(stops, outcome === "releasing" ? 2 : 1);
          if (outcome === "shared") {
            assert.isTrue(
              yield* sessions.isLive(projection.providerThreads[0]!.providerSessionId!),
            );
            assert.isDefined(yield* credentials.resolve(token));
            const denied = yield* identity.resolveAgent(caller!).pipe(Effect.flip);
            assert.propertyVal(denied, "reason", "not_allowed");
            assert.strictEqual(denied.message, "Avalon Flow agent thread is not active.");
          }
          yield* Deferred.succeed(hold, undefined);
          yield* Fiber.join(active);
          assert.deepStrictEqual(
            yield* sql`SELECT state FROM avalon_events WHERE event_id = 'retired'`,
            [{ state: "expired" }],
          );
          assert.strictEqual(
            (yield* sql`SELECT 1 FROM avalon_agent_threads WHERE ended_at IS NULL AND org_id = ${orgId}`)
              .length,
            0,
          );
          assert.strictEqual((yield* sql`SELECT 1 FROM avalon_wakeups`).length, 1);
          if (outcome === "releasing") return;
          // Restored, its next turn starts a fresh thread, since the ended one can't be
          // registered again, and the same runner retires it again on a second retirement.
          yield* sql`UPDATE avalon_agents SET retired_at = NULL WHERE org_id = ${orgId} AND agent_id = ${agentId}`;
          yield* queue.enqueue(event("restored"));
          yield* TestClock.adjust("20 seconds");
          yield* retiringRunner.runOnce(orgId, agentId);
          const [fresh] = yield* sql<{ thread_id: string }>`SELECT thread_id FROM avalon_leads`;
          assert.notStrictEqual(fresh?.thread_id, threadId);
          assert.deepStrictEqual(
            yield* sql`SELECT state FROM avalon_events WHERE event_id = 'restored'`,
            [{ state: "done" }],
          );
          again = true;
          yield* sql`UPDATE avalon_agents SET retired_at = '2026-11-09T00:00:00.000Z' WHERE org_id = ${orgId} AND agent_id = ${agentId}`;
          yield* retiringRunner.runOnce(orgId, agentId);
          assert.strictEqual(
            (yield* sql`SELECT 1 FROM avalon_agent_threads WHERE ended_at IS NULL AND org_id = ${orgId}`)
              .length,
            0,
          );
        }).pipe(
          Effect.provide(
            harness({
              entered,
              hold,
              ...(outcome === "shared" ? { sharedWith: [ThreadId.make("sibling")] } : {}),
              ...(outcome === "releasing" ? { releaseEntered, releaseHold, releaseDone } : {}),
            }),
          ),
        );
      }).pipe(provideDeterministicTestRuntime),
  );

  it.effect.each(["another organization", "the same lead"] as const)(
    "recovers a wake-up for %s while keeping a 45-minute active run claimed until completion",
    (other) =>
      Effect.gen(function* () {
        const entered = yield* Deferred.make<void>();
        const holdRunning = yield* Deferred.make<void>();
        const work = yield* Queue.unbounded<void>();
        yield* Effect.gen(function* () {
          yield* seed;
          const queue = yield* AvalonEventQueue.AvalonEventQueue;
          const sql = yield* SqlClient.SqlClient;
          const wakeupId = AvalonWakeupId.make("recovery-active");
          yield* queue.enqueue(event("active"));
          yield* TestClock.adjust("20 seconds");
          yield* Effect.scoped(queue.claim({ orgId, agentId, wakeupId, model: "test" }));
          const launch = yield* ThreadLaunch.ThreadLaunchService;
          const sent = yield* launch.launch({
            commandId: CommandId.make(`${STORED_ID.wakeup}${wakeupId}`),
            projectId: ProjectId.make(`${STORED_ID.prefix}org`),
            title: "Lead",
            modelSelection: {
              instanceId: ProviderInstanceId.make("claudeAgent"),
              model: "claude-opus-4-6",
            },
            runtimeMode: "full-access",
            interactionMode: "default",
            workspaceStrategy: { type: "root" },
            initialMessage: {
              messageId: MessageId.make(`${STORED_ID.wakeupMsg}${wakeupId}`),
              text: "Wake up",
              attachments: [],
            },
            createdBy: "system",
            creationSource: "server",
          });
          yield* sql`UPDATE avalon_leads SET thread_id = ${sent.threadId} WHERE org_id = ${orgId} AND agent_id = ${agentId}`;
          yield* sql`UPDATE avalon_wakeups SET thread_id = ${sent.threadId} WHERE org_id = ${orgId} AND wakeup_id = ${wakeupId}`;
          yield* Deferred.await(entered);
          yield* toolCall(work, sent.threadId);
          for (let i = 0; i < 9; i++) {
            yield* TestClock.adjust("5 minutes");
            yield* toolCall(work, sent.threadId);
          }
          const sameLead = other === "the same lead";
          const otherOrgId = sameLead ? orgId : "other-org";
          const otherAgentId = sameLead ? agentId : "other-lead";
          if (!sameLead) {
            yield* sql`INSERT INTO avalon_orgs VALUES ('other-org', 'Other', '2026-11-08T00:00:00.000Z')`;
            yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at)
              VALUES ('other-owner', 'other-org', 'owner', 'Owner', '2026-11-08T00:00:00.000Z')`;
            yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
              VALUES ('other-lead', 'other-org', 'Lead', 'lead', 'other-owner', '2026-11-08T00:00:00.000Z')`;
            yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, last_seq, created_at)
              VALUES ('other-chat', 'other-org', 'team_group', 0, '2026-11-08T00:00:00.000Z')`;
            yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level_since, models_json, worker_projects_json, owner_chat_id)
              SELECT 'other-lead', 'other-org', 'Lead', 0, models_json, '[]', 'other-chat' FROM avalon_leads WHERE agent_id = ${agentId}`;
          }
          yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, model, started_at, status, event_ids)
            VALUES ('other-abandoned', ${otherOrgId}, ${otherAgentId}, 'test', 0, 'running', '[]')`;
          const reconciled = yield* Deferred.make<void>();
          const runner = yield* WakeupRunner.WakeupRunner.pipe(
            Effect.provide(Layer.fresh(WakeupRunner.layer)),
            Effect.provideService(AvalonEventQueue.AvalonEventQueue, {
              ...queue,
              requeueUnfinished: Effect.fn("test.requeueUnfinished")(function* (org, wakeup) {
                const count = yield* queue.requeueUnfinished(org, wakeup);
                yield* Deferred.succeed(reconciled, undefined);
                return count;
              }),
            }),
          );
          const recovered = yield* runner.recover.pipe(Effect.forkChild);
          yield* Deferred.await(reconciled);
          assert.deepStrictEqual(
            yield* sql`SELECT status FROM avalon_wakeups WHERE wakeup_id = 'other-abandoned'`,
            [{ status: "interrupted" }],
          );
          yield* TestClock.adjust("1 second");
          assert.deepStrictEqual(
            yield* sql`SELECT status FROM avalon_wakeups WHERE wakeup_id = ${wakeupId}`,
            [{ status: "running" }],
          );
          yield* sql`DELETE FROM avalon_wakeups WHERE wakeup_id = 'other-abandoned'`;
          if (sameLead) {
            yield* runner.recover;
            assert.deepStrictEqual(
              yield* sql`SELECT status FROM avalon_wakeups WHERE wakeup_id = ${wakeupId}`,
              [{ status: "running" }],
            );
          }
          assert.deepStrictEqual(yield* sql`SELECT state FROM avalon_events`, [
            { state: "claimed" },
          ]);
          assert.isUndefined(recovered.pollUnsafe());
          yield* Deferred.succeed(holdRunning, undefined);
          yield* (yield* EffectWorker.OrchestrationEffectWorkerV2).drain();
          yield* Fiber.join(recovered);
          assert.deepStrictEqual(yield* sql`SELECT status FROM avalon_wakeups`, [
            { status: "completed" },
          ]);
          yield* runner.recover;
          assert.deepStrictEqual(yield* sql`SELECT state FROM avalon_events`, [{ state: "done" }]);
        }).pipe(Effect.provide(harness({ entered, holdRunning, work })));
      }).pipe(provideDeterministicTestRuntime),
  );

  it.effect("launches other leads while the org loop still waits on a recovered run", () =>
    Effect.gen(function* () {
      const holdRunning = yield* Deferred.make<void>();
      const enteredThreads = yield* Queue.unbounded<ThreadId>();
      yield* Effect.gen(function* () {
        yield* seed;
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        const sql = yield* SqlClient.SqlClient;
        const wakeupId = AvalonWakeupId.make("left-running");
        yield* queue.enqueue(event("recovered"));
        yield* TestClock.adjust("20 seconds");
        // A wake-up a previous process left running, its provider run still going.
        yield* Effect.scoped(queue.claim({ orgId, agentId, wakeupId, model: "test" }));
        const sent = yield* (yield* ThreadLaunch.ThreadLaunchService).launch({
          commandId: CommandId.make(`${STORED_ID.wakeup}${wakeupId}`),
          projectId: ProjectId.make(`${STORED_ID.prefix}org`),
          title: "Lead",
          modelSelection: {
            instanceId: ProviderInstanceId.make("claudeAgent"),
            model: "claude-opus-4-6",
          },
          runtimeMode: "full-access",
          interactionMode: "default",
          workspaceStrategy: { type: "root" },
          initialMessage: {
            messageId: MessageId.make(`${STORED_ID.wakeupMsg}${wakeupId}`),
            text: "Wake up",
            attachments: [],
          },
          createdBy: "system",
          creationSource: "server",
        });
        yield* sql`UPDATE avalon_leads SET thread_id = ${sent.threadId} WHERE org_id = ${orgId} AND agent_id = ${agentId}`;
        yield* sql`UPDATE avalon_wakeups SET thread_id = ${sent.threadId} WHERE org_id = ${orgId} AND wakeup_id = ${wakeupId}`;
        assert.strictEqual(yield* Queue.take(enteredThreads), sent.threadId);
        yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
          SELECT 'lead-z', org_id, display_name, role, owner_person_id, created_at FROM avalon_agents WHERE agent_id = 'lead'`;
        yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level_since, models_json, worker_projects_json, owner_chat_id)
          SELECT 'lead-z', org_id, name, level_since, models_json, worker_projects_json, owner_chat_id FROM avalon_leads WHERE agent_id = 'lead'`;
        yield* queue.enqueue({ ...event("other"), agentId: AvalonAgentId.make("lead-z") });
        yield* (yield* WakeupRunner.WakeupRunner).start;
        yield* TestClock.adjust("20 seconds");
        assert.notStrictEqual(yield* Queue.take(enteredThreads), sent.threadId);
        assert.deepStrictEqual(
          yield* sql`SELECT agent_id FROM avalon_wakeups WHERE org_id = ${orgId} AND status = 'running' ORDER BY agent_id`,
          [{ agent_id: "lead" }, { agent_id: "lead-z" }],
        );
      }).pipe(
        Effect.provide(
          harness({
            holdRunning,
            onTurn: ({ threadId }) => Queue.offer(enteredThreads, threadId).pipe(Effect.asVoid),
          }),
        ),
      );
    }).pipe(provideDeterministicTestRuntime),
  );

  it.effect(
    "releases an organization paused during the quiet window without consuming an attempt",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        const runner = yield* WakeupRunner.WakeupRunner;
        const sql = yield* SqlClient.SqlClient;
        yield* queue.enqueue(event("paused"));
        const fiber = yield* runner.runOnce(orgId, agentId).pipe(Effect.forkChild);
        yield* TestClock.adjust("1 second");
        yield* sql`INSERT INTO avalon_org_state (org_id, paused, paused_at, paused_by) VALUES (${orgId}, 1, 1000, 'owner')`;
        yield* TestClock.adjust("19 seconds");
        yield* Fiber.join(fiber);
        assert.deepStrictEqual(yield* sql`SELECT state, attempts FROM avalon_events`, [
          { state: "queued", attempts: 0 },
        ]);
        assert.deepStrictEqual(yield* sql`SELECT status, thread_id FROM avalon_wakeups`, [
          { status: "released", thread_id: null },
        ]);
        yield* sql`UPDATE avalon_org_state SET paused = 0, paused_at = NULL, paused_by = NULL WHERE org_id = ${orgId}`;
        yield* Fiber.join(yield* run());
        assert.deepStrictEqual(yield* sql`SELECT state FROM avalon_events`, [{ state: "done" }]);
      }).pipe(Effect.provide(harness()), provideDeterministicTestRuntime),
  );

  it.effect("keeps an org loop alive after a one-shot defect", () =>
    Effect.gen(function* () {
      const failed = yield* Deferred.make<void>();
      const continued = yield* Deferred.make<void>();
      let calls = 0;
      yield* Effect.gen(function* () {
        yield* seed;
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        const runner = yield* WakeupRunner.WakeupRunner;
        yield* runner.start;
        yield* queue.enqueue(event("defect"));
        yield* TestClock.adjust("20 seconds");
        yield* Deferred.await(failed);
        yield* queue.enqueue(event("after-defect"));
        yield* TestClock.adjust("21 seconds");
        yield* Deferred.await(continued);
        assert.strictEqual(calls, 2);
      }).pipe(
        Effect.provide(
          harness({
            prepare: () =>
              Effect.gen(function* () {
                if (++calls === 1) {
                  yield* Deferred.succeed(failed, undefined);
                  return yield* Effect.die("one-shot defect");
                }
                yield* Deferred.succeed(continued, undefined);
                return yield* Effect.never;
              }),
          }),
        ),
      );
    }).pipe(provideDeterministicTestRuntime),
  );

  it.effect("contains Avalon startup failures while building the non-Avalon server runtime", () => {
    class Core extends Context.Service<Core, { readonly ready: boolean }>()(
      "t3/avalon/lead/WakeupRunner.test/Core",
    ) {}
    return Effect.gen(function* () {
      yield* seed;
      const failing = AvalonLead.layer.pipe(
        Layer.provide(
          Layer.mock(AvalonIdentity.AvalonIdentity)({
            owner: { _tag: "person", orgId, personId: AvalonPersonId.make("owner") },
            isAgentThread: () => false,
            isLeadThread: () => false,
          }),
        ),
        Layer.provide(
          Layer.mergeAll(
            Layer.mock(ChatService.AvalonChatService)({}),
            Layer.mock(ChatHub.AvalonChatHub)({}),
            Layer.mock(LevelGate.AvalonLevelGate)({}),
            Layer.mock(Presence.AvalonPresence)({
              snapshot: () => Effect.succeed({ presence: [], drafts: [] }),
              lines: () => [],
            }),
            Layer.mock(Budget.AvalonBudget)({}),
            Layer.mock(AvalonStop.AvalonStop)({}),
            Layer.mock(AvalonEventQueue.AvalonEventQueue)({}),
            Layer.mock(ThreadLaunch.ThreadLaunchService)({}),
            Layer.mock(ThreadManagement.ThreadManagementService)({}),
            Layer.mock(ScheduledTaskService.ScheduledTaskService)({}),
            Layer.mock(ProviderSessionManager.ProviderSessionManagerV2)({}),
            Layer.mock(ProjectService.ProjectService)({}),
            Layer.mock(ServerSettings.ServerSettingsService)({}),
            Layer.mock(UsageService.UsageService)({}),
            Layer.mock(AvalonIssuedTokens.AvalonIssuedTokens)({}),
            Layer.mock(AvalonLeadPrompt)({ build: () => Effect.succeed("unused") }),
            Layer.mock(DocumentText.DocumentText)({}),
            ServerConfig.layerTest(process.cwd(), { prefix: "avalon-startup-" }).pipe(
              Layer.provide(NodeServices.layer),
            ),
            Layer.effect(MemoryConfig.MemoryConfig, Effect.die("invalid memory config")),
            RoutineModel.layer,
            Layer.mock(VcsProcess.VcsProcess)({}),
            NodeServices.layer,
          ),
        ),
      );
      assert.strictEqual((yield* Layer.build(failing).pipe(Effect.exit))._tag, "Failure");
      const runtime = Layer.mergeAll(
        Layer.succeed(Core, { ready: true }),
        AvalonLead.containStartup(failing),
      );
      const context = yield* Layer.build(runtime);
      assert.isTrue(Context.get(context, Core).ready);
      const defect = Layer.mergeAll(
        Layer.succeed(Core, { ready: true }),
        AvalonLead.containStartup(Layer.effectDiscard(Effect.die("Avalon Flow layer defect"))),
      );
      assert.isTrue(Context.get(yield* Layer.build(defect), Core).ready);
    }).pipe(Effect.provide(Layer.mergeAll(McpSessionRegistryTestkit.layer, database)));
  });
});
