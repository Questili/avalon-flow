import { withWorkLimitsForTest } from "../agentWorkLimits.testkit.ts";
import * as ServerConfig from "../../config.ts";
import * as McpSessionRegistry from "../../mcp/McpSessionRegistry.ts";
import { assert } from "@effect/vitest";
import {
  AvalonWakeupId,
  AvalonChatId,
  AvalonMemberId,
  AvalonMessageId,
  AvalonPersonId,
} from "@t3tools/contracts/avalonChat";
import { AvalonEvent, MemoryItemHead } from "@t3tools/contracts/avalonLead";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import {
  CommandId,
  EventId,
  MessageId,
  NodeId,
  ThreadId,
  ProviderSessionId,
} from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2Run } from "@t3tools/contracts/orchestrationV2";
import { ProviderInstanceId, ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import * as ChatService from "../chat/AvalonChatService.ts";
import * as ChatHub from "../chat/AvalonChatHub.ts";
import * as Presence from "../reply/AvalonPresence.ts";
import * as LevelGate from "./LevelGate.ts";
import * as AvalonChatRepository from "../chat/AvalonChatRepository.ts";
import * as Floor from "../floor/AvalonFloor.ts";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as AvalonIdentity from "../chat/AvalonIdentity.ts";
import * as Memory from "../memory/Memory.ts";
import { AvalonAgentSessions } from "../mcp/AvalonAgentSessions.ts";
import * as AvalonEventQueue from "./AvalonEventQueue.ts";
import { inheritOutside } from "./OutsideContent.ts";
import { AvalonSessionContext, AvalonSessionFileProbe } from "./turn/sessionContext.ts";
import { claude } from "./turn/providers/claude.ts";
import { AvalonServer, type Services as AvalonServerServices } from "../AvalonServer.ts";
import { AvalonAgentSessionPolicy, workOfId } from "./sessionPolicy.ts";
import { AvalonWorkspace, type StoredRecipe } from "../gendocs/workspace.ts";
import { AvalonBoot } from "./sessionCarry.ts";
import * as ClaudeAdapter from "../../orchestration-v2/Adapters/ClaudeAdapter.ts";
import * as AvalonPersistence from "../persistence/AvalonPersistence.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import * as DateTime from "effect/DateTime";
import * as EventSink from "../../orchestration-v2/EventSink.ts";
import { provideDeterministicTestRuntime as provideRuntime } from "../../../testkit/DeterministicRuntime.ts";
import {
  harness as makeHarness,
  harnessWith as makeHarnessWith,
  orchestrationHarness as makeOrchestrationHarness,
  ownerSays,
  seedCarry,
  seedDirectChats,
  seed,
  orgId,
  agentId,
  event,
  selection,
} from "./WakeupRunner.testkit.ts";

export const provideDeterministicTestRuntime: typeof provideRuntime = (effect, options) =>
  provideRuntime(effect.pipe(withWorkLimitsForTest(true)), options);

const sqlite = makeMigratedSqliteLayer();
export const database = AvalonPersistence.layer.pipe(Layer.provideMerge(sqlite));
export const harness = (options?: Parameters<typeof makeHarness>[0]) =>
  makeHarness(options, database);
export const harnessWith = <A, E, R>(
  options: Parameters<typeof makeHarnessWith>[0],
  extra: Layer.Layer<A, E, R>,
) => makeHarnessWith(options, extra, database);
export const orchestrationHarness = (options?: Parameters<typeof makeOrchestrationHarness>[0]) =>
  makeOrchestrationHarness(options, database);
export const decodeEvent = Schema.decodeSync(AvalonEvent);
export const backgroundSelection = { ...selection, model: "invented-background" };
export const blockedBackgroundSelection = {
  ...backgroundSelection,
  instanceId: ProviderInstanceId.make("codex"),
};
export const backgroundProvider = {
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
export const decodeCarryStamp = Schema.decodeUnknownSync(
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
export const decodeDeltaStats = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Struct({
      chars: Schema.Number,
      lines: Schema.Number,
      overflow: Schema.Boolean,
      beside: Schema.Boolean,
    }),
  ),
);
export const decodeStandingInstructions = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Struct({ instructions: Schema.String, standing: Schema.String })),
);
const decodeHead = Schema.decodeUnknownSync(MemoryItemHead);
export const fixtureHead = (orgId: string, id: string, title: string) =>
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
export const decodeUsage = Schema.decodeEffect(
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
export const resolveAgent = Effect.fn("test.resolveAgent")(function* (threadId: ThreadId) {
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
export const taskNotice = Effect.fn("test.taskNotice")(function* (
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
export const sessions = Effect.fn("test.sessions")(function* () {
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

export const quietRunTeammate = {
  _tag: "person" as const,
  orgId,
  personId: AvalonPersonId.make("zoya"),
};
export const joinQuietRunChat = Effect.fn("test.joinQuietRunChat")(function* () {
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

export const privateRequest = Effect.fn("test.privateRequest")(function* (
  id: string,
  shared = false,
) {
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

export const chatLayers = Layer.mergeAll(
  LevelGate.layer.pipe(Layer.provideMerge(ChatService.layer)),
  Presence.layer,
).pipe(Layer.provideMerge(ChatHub.layer), Layer.provideMerge(AvalonChatRepository.layer));

export const readCarryHook = (threadId: ThreadId, current?: AvalonSessionContext["Service"]) => {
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
export const presentFixtureSession = Layer.succeed(AvalonSessionFileProbe, {
  present: () => Effect.succeed(true),
});
export const carryServices = (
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
export const carryHarness = (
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
export const OLD_RULE = { avalonSessionOutsideEndsCarry: true } as const;
export const seedCarryRoom = Effect.gen(function* () {
  const sql = yield* seedCarry;
  yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, title, last_seq, created_at, shared_at, shared_from_seq)
    VALUES ('room', ${orgId}, 'team_group', 'Tidewater dispatch', 0, '2026-11-26', 1, 1)`;
  yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
    VALUES ('room-zoya', ${orgId}, 'room', 'person', 'zoya', 'member', '2026-11-26'),
      ('room-meera', ${orgId}, 'room', 'person', 'meera', 'member', '2026-11-26')`;
  return sql;
});
export const carryRows = Effect.gen(function* () {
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
    store: string | null;
    delta: string | null;
  }>`SELECT wakeup_id AS "wakeupId", thread_id AS "threadId", status, delta_json AS delta,
    json_extract(carry_json, '$.reason') AS reason, json_extract(carry_json, '$.sent') AS sent,
    json_extract(carry_json, '$.markSource') AS "markSource",
    json_extract(carry_json, '$.outsideAtBuild') AS "outsideAtBuild",
    json_extract(carry_json, '$.carriedFrom') AS "carriedFrom",
    json_extract(carry_json, '$.throwaway') AS throwaway,
    json_extract(carry_json, '$.store') AS store,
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
export const carryProjection = Effect.gen(function* () {
  const rows = yield* carryRows;
  return yield* (yield* ThreadManagement.ThreadManagementService).getThreadProjection(
    rows.at(-1)!.threadId,
  );
});
export const carriedSend = (projection: Effect.Success<typeof carryProjection>) => {
  const run = projection.runs.at(-1)!;
  return {
    run,
    text: projection.messages.find((message) => message.id === run.userMessageId)?.text,
  };
};

export const longStanding = "Quote amounts with the currency code. ".repeat(140).trimEnd();
export const forkPrefix = `${STORED_ID.prefix}owner-fork:`;
export const forkEvent = (id: string) => ({
  ...event(id),
  _tag: "github" as const,
  deliveryId: id,
  eventName: "push",
  repo: "invented/dispatch",
  summary: "SENTINEL-JUNIPER-7731",
});
export const outsideFixture = () => {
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
