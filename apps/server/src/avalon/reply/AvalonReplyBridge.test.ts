import { repoRouting, setRepo } from "../github/githubWatchStore.ts";
import { pairSession } from "../auth/ProofKeySessions.testkit.ts";
import { withWorkLimitsForTest } from "../agentWorkLimits.testkit.ts";
import { avalonSecretsTest } from "../lead/layer.testkit.ts";
import { assert, describe, it, vi } from "@effect/vitest";
import {
  AuthSessionId,
  EnvironmentId,
  AVALON_DOC_CARD,
  AvalonWidgetId,
  ProviderInstanceId,
  AVALON_CHOICE_CARD_ACTION,
  AuthStandardClientScopes,
  EventId,
  AvalonAgentId,
  AvalonChatId,
  AvalonChatError,
  AvalonEventId,
  AvalonMessageId,
  AvalonOrgId,
  AvalonPersonId,
  AvalonWakeupId,
  MessageId,
  NodeId,
  ProviderThreadId,
  ProviderTurnId,
  RunId,
  ThreadId,
  TurnItemId,
  AvalonMemberId,
  AvalonMemoryItemId,
  AvalonRecordId,
  ScheduledTaskId,
  ScheduledTaskWebhookDeliveryId,
  avalonIsBrief,
  DEFAULT_SERVER_SETTINGS,
  type AvalonEvent,
  type AvalonMessage,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2TurnItem,
  STORED_ID,
} from "@t3tools/contracts";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import { markAsked } from "../connections/keyCardUses.ts";
import * as TestClock from "effect/testing/TestClock";

import { CLAUDE_PROVIDER } from "../../orchestration-v2/Adapters/ClaudeAdapter.ts";
import * as Orchestrator from "../../orchestration-v2/Orchestrator.ts";
import {
  encodeTurnItemPayload,
  type ProjectionRecordFilter,
} from "../../orchestration-v2/ProjectionStore.ts";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import { AvalonChatHub, type AvalonChatHubEvent } from "../chat/AvalonChatHub.ts";
import { AvalonChatRepository } from "../chat/AvalonChatRepository.ts";
import { AvalonGroups } from "../chat/AvalonGroups.ts";
import { AvalonChatService } from "../chat/AvalonChatService.ts";
import {
  AvalonIdentity,
  steerMessageId,
  wakeupMessageId,
  type PersonIdentity,
} from "../chat/AvalonIdentity.ts";
import { environment } from "../chat/TaskCard.testkit.ts";
import {
  authorityLayerWithDatabase,
  startAgentWakeup,
  type WakeupEventBase,
} from "../chat/WakeupAuthority.testkit.ts";
import * as Avalon from "../layer.ts";
import * as AvalonPersistence from "../persistence/AvalonPersistence.ts";
import * as LeadDocs from "../docs/leadDocs.ts";
import { addRecord, openStudio } from "../access/studio.testkit.ts";
import { spaceStore } from "../spaceEngine/service/SpaceRecords.ts";
import * as AvalonEventQueue from "../lead/AvalonEventQueue.ts";
import * as LeadDelivery from "../lead/LeadDelivery.ts";
import { ServerSettingsService } from "../../serverSettings.ts";
import * as Scheduler from "../../scheduling/Scheduler.ts";
import { MemoryWriter } from "../memory/MemoryWriter.ts";
import { leftOpen } from "../pulse/leftForCheckIn.ts";
import { AvalonLevelGate } from "../lead/LevelGate.ts";
import { CAPTION_PROMPT, cutLabel, RESCUE_PROMPT } from "./classify.ts";
import { claudeThinkingItemId } from "./claudeThinkingItem.ts";
import { AvalonPresence } from "./AvalonPresence.ts";
import * as ToolStarts from "./ToolBlockStarts.ts";
import * as ReplyBridge from "./AvalonReplyBridge.ts";
import { laneFor } from "./replyLane.ts";
import { WEEK_FIGURES_TITLE } from "../pulse/weekly.ts";
import { markPrivate } from "../connections/privateTurn.ts";
import { AvalonHostCare } from "../host/AvalonHostCare.ts";
import { personHoldNow } from "../triggers/quietHold.ts";
import { deliverHeld } from "../triggers/heldDelivery.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import * as SecretRequests from "../../secrets/SecretRequests.ts";

const threadId = ThreadId.make("lead-thread");
const agentId = AvalonAgentId.make("lead");
const rescueRunId = RunId.make("rescue-run");

const database = AvalonPersistence.layer.pipe(Layer.provideMerge(makeMigratedSqliteLayer()));
const layer = Avalon.layer.pipe(
  Layer.provide(avalonSecretsTest),
  Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ AVALON_ENABLED: true }))),
  Layer.provideMerge(environment),
  Layer.provideMerge(authorityLayerWithDatabase(database)),
);

type Fake = {
  readonly live: Queue.Queue<OrchestrationV2DomainEvent>;
  items: ReadonlyArray<OrchestrationV2TurnItem>;
  rescueItems: ReadonlyArray<OrchestrationV2TurnItem>;
  rescues: number;
  onFollowUp?: Effect.Effect<void>;
  prompts: Array<string>;
  /** Set to hold the rescue run until it completes, waiting as T3 does, on the clock. */
  rescueRun?: Deferred.Deferred<void>;
  rescueSent?: Deferred.Deferred<void>;
  interrupts: Array<RunId | undefined>;
};

// The lead thread as the bridge sees it: the real wake-up run, with turn items the test scripts.
const fakeThreads = (fake: Fake, wakeupId: AvalonWakeupId) =>
  Layer.unwrap(
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const projection = Effect.gen(function* () {
        const real = yield* orchestrator.getThreadProjection(threadId).pipe(Effect.orDie);
        const root = real.runs.at(-1)!;
        const rescue = {
          ...root,
          id: rescueRunId,
          ordinal: root.ordinal + 1,
          userMessageId: MessageId.make(ReplyBridge.rescueMessageId(wakeupId)),
        };
        return {
          ...real,
          runs: fake.rescues === 0 ? real.runs : [...real.runs, rescue],
          turnItems: [...fake.items, ...(fake.rescues === 0 ? [] : fake.rescueItems)],
        };
      });
      // The filters the bridge's reads use, as the projection store applies them.
      const records = (filter: ProjectionRecordFilter = {}) =>
        Effect.map(projection, (current) => {
          const newest = current.runs
            .toSorted((a, b) => b.ordinal - a.ordinal)
            .slice(0, filter.latestRunLimit);
          return {
            ...current,
            runs: newest.filter((run) => filter.runIds?.includes(run.id) ?? true),
            turnItems: current.turnItems.filter(
              (item) =>
                (filter.turnItemRunIds?.includes(item.runId) ?? true) &&
                (filter.turnItemTypes?.includes(item.type) ?? true) &&
                (filter.turnItemStatuses?.includes(item.status) ?? true),
            ),
            messages: current.messages.filter(
              (message) => filter.messageIds?.includes(message.id) ?? true,
            ),
          };
        });
      return Layer.mock(ThreadManagement.ThreadManagementService)({
        streamDomainEvents: Stream.fromQueue(fake.live),
        getThreadProjection: () => projection,
        getThreadRecords: (_threadId, _fields, filter) => records(filter),
        sendToThread: (input) =>
          Effect.gen(function* () {
            fake.rescues++;
            fake.prompts.push(input.text);
            if (fake.onFollowUp !== undefined) yield* fake.onFollowUp;
            if (fake.rescueSent !== undefined) yield* Deferred.succeed(fake.rescueSent, undefined);
            const current = yield* projection;
            return {
              dispatch: { sequence: 0, storedEvents: [] },
              projection: current,
              message: current.messages[0]!,
              run: current.runs.at(-1)!,
              turnItem: null,
              delivery: "queued" as const,
            };
          }),
        waitForThread: (input) =>
          input.runId !== rescueRunId || fake.rescueRun === undefined
            ? Effect.succeed({ threadId, run: null, timedOut: false })
            : Deferred.await(fake.rescueRun).pipe(
                Effect.timeoutOption(Duration.millis(Math.max(1, input.timeoutMs))),
                Effect.map((done) => ({ threadId, run: null, timedOut: Option.isNone(done) })),
              ),
        interruptThread: (input) =>
          Effect.sync(() => {
            fake.interrupts.push(input.runId);
            return { type: "no_active_run" as const };
          }),
      });
    }),
  );

const at = DateTime.makeUnsafe(0);
const base = (id: string, ordinal: number, runId: RunId) => ({
  id: TurnItemId.make(id),
  threadId,
  runId,
  nodeId: null,
  providerThreadId: null,
  providerTurnId: null,
  nativeItemRef: null,
  parentItemId: null,
  ordinal,
  status: "completed" as const,
  title: null,
  startedAt: at,
  completedAt: at,
  updatedAt: at,
});
const text = (
  id: string,
  ordinal: number,
  body: string,
  runId: RunId,
): OrchestrationV2TurnItem => ({
  ...base(id, ordinal, runId),
  type: "assistant_message",
  messageId: MessageId.make(`assistant:${id}`),
  text: body,
  streaming: false,
});
const tool = (
  id: string,
  ordinal: number,
  name: string,
  runId: RunId,
  input: unknown = {},
): OrchestrationV2TurnItem => ({
  ...base(id, ordinal, runId),
  type: "dynamic_tool",
  toolName: name,
  input,
});
const failure = (
  id: string,
  ordinal: number,
  code: string,
  runId: RunId,
  message = "Claude could not authenticate.",
): OrchestrationV2TurnItem => ({
  ...base(id, ordinal, runId),
  status: "failed",
  type: "error",
  failure: {
    class: "provider_error",
    message,
    code,
    retryable: null,
  },
});
const itemEvent = (item: OrchestrationV2TurnItem): OrchestrationV2DomainEvent => ({
  id: EventId.make(`event:${item.id}`),
  threadId,
  occurredAt: at,
  type: "turn-item.updated",
  payload: item,
});

const turnEvent = (id: string): OrchestrationV2DomainEvent => ({
  id: EventId.make(`event:turn:${id}`),
  threadId,
  occurredAt: at,
  type: "provider-turn.updated",
  payload: {
    id: ProviderTurnId.make("turn"),
    providerThreadId: ProviderThreadId.make("provider-thread"),
    nodeId: NodeId.make("node"),
    runAttemptId: null,
    nativeTurnRef: null,
    ordinal: 1,
    status: "running",
    startedAt: at,
    completedAt: null,
  },
});

/** A lead at `level` with its direct chat; `ask` is an owner message that wakes it. */
const setup = Effect.fn("test.setup")(function* (input: {
  readonly level?: "L0" | "L1" | "L2";
  readonly ask?: string;
  /**
   * `own-group`: a group the owner owns, with no one else in it yet; `shared-group`: the same,
   * shared with `mate` before the ask, and the wake-up a shared turn begun after.
   */
  readonly lane?: "direct" | "group" | "own-group" | "shared-group" | "teammate";
  readonly reaction?: "👍";
  readonly changedFrom?: "👎";
  /** Runs as the agent's reply is written onto a message it already posted, before the write. */
  readonly beforeReply?: Effect.Effect<void>;
  readonly beforeExtend?: Effect.Effect<void>;
  readonly afterExtend?: Effect.Effect<void>;
  readonly journalLines?: Array<string>;
  /** T3's secret requests whose values the bridge deleted, by turn item. */
  readonly removedSecrets?: Array<string>;
  readonly sendOnly?: true | "default";
  readonly postError?: AvalonChatError;
  /** Posting the reply's follow-on figures fails once, or every time. */
  readonly settleFigures?: "once" | "always";
  readonly onNotice?: () => void;
  readonly leadName?: string;
  /** What the turn was given, as the runner says it on begin. */
  readonly opening?: { readonly attachments?: boolean; readonly bills?: boolean };
  /** Wakes on this event instead, given the org and the lead's direct chat. */
  readonly event?: (context: {
    readonly owner: PersonIdentity;
    readonly direct: AvalonChatId;
    readonly message: AvalonMessage | undefined;
    readonly ownerMember: AvalonMemberId;
  }) => Effect.Effect<
    (base: WakeupEventBase) => AvalonEvent,
    never,
    Avalon.AvalonServer | SqlClient.SqlClient | Orchestrator.OrchestratorV2
  >;
}) {
  const avalon = yield* Avalon.AvalonServer;
  const services = Option.getOrThrow(avalon.services);
  const identity = Context.get(services, AvalonIdentity);
  const chats = Context.get(services, AvalonChatService);
  const sql = yield* SqlClient.SqlClient;
  yield* pairSession(AuthSessionId.make("owner"));
  const [person] = yield* identity.resolve({
    sessionId: AuthSessionId.make("owner"),
    subject: "browser",
    method: "browser-session-cookie",
    scopes: AuthStandardClientScopes,
  });
  const owner = person!;
  yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at) VALUES (${agentId}, ${owner.orgId}, 'Lead', 'lead', ${owner.personId}, '1970-01-01T00:00:00.000Z')`;
  yield* identity.registerAgentThread({ orgId: owner.orgId, agentId, threadId });
  const direct = yield* chats.createDirect(owner, { orgId: owner.orgId, agentId });
  yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level, level_since, models_json, worker_projects_json, owner_chat_id)
    VALUES (${agentId}, ${owner.orgId}, ${input.leadName ?? "Ada"}, ${input.level ?? "L1"}, 0, '{}', '[]', ${direct.chatId})`;
  let chatId = direct.chatId;
  if (input.lane === "group") {
    chatId = AvalonChatId.make("group");
    yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, last_seq, created_at) VALUES ('group', ${owner.orgId}, 'team_group', 0, '1970-01-01T00:00:00.000Z')`;
    // Someone else's group: the lead's owner is only a member, so the owner did not place it.
    yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at) VALUES ('other', ${owner.orgId}, 'other', 'Other', '1970-01-01T00:00:00.000Z')`;
    yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at) VALUES ('group-other', ${owner.orgId}, 'group', 'person', 'other', 'owner', '1970-01-01T00:00:00.000Z')`;
    yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at) VALUES ('group-owner', ${owner.orgId}, 'group', 'person', ${owner.personId}, 'member', '1970-01-01T00:00:00.000Z')`;
    yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, agent_id, role, joined_at) VALUES ('group-lead', ${owner.orgId}, 'group', 'agent', ${agentId}, 'member', '1970-01-01T00:00:00.000Z')`;
  }
  if (input.lane === "own-group" || input.lane === "shared-group") {
    chatId = AvalonChatId.make("group");
    yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, title, last_seq, created_at) VALUES ('group', ${owner.orgId}, 'team_group', 'Launch', 0, '1970-01-01T00:00:00.000Z')`;
    yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at) VALUES ('mate', ${owner.orgId}, 'mate', 'Mate', '1970-01-01T00:00:00.000Z')`;
    yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at) VALUES ('group-owner', ${owner.orgId}, 'group', 'person', ${owner.personId}, 'owner', '1970-01-01T00:00:00.000Z')`;
    yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, agent_id, role, joined_at) VALUES ('group-lead', ${owner.orgId}, 'group', 'agent', ${agentId}, 'member', '1970-01-01T00:00:00.000Z')`;
  }
  // A teammate's own direct chat with the lead: no access row, no group with it.
  const mate = {
    _tag: "person" as const,
    orgId: owner.orgId,
    personId: AvalonPersonId.make("mate"),
  };
  if (input.lane === "teammate") {
    yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at) VALUES ('mate', ${owner.orgId}, 'mate', 'Mate', '1970-01-01T00:00:00.000Z')`;
    chatId = (yield* chats.createDirect(mate, { orgId: owner.orgId, agentId })).chatId;
  }
  if (input.lane === "shared-group") {
    yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at, joined_seq) VALUES ('group-mate', ${owner.orgId}, 'group', 'person', 'mate', 'member', '1970-01-01T00:00:00.000Z', 1)`;
    yield* sql`UPDATE avalon_chats SET shared_at = -1, shared_from_seq = 1 WHERE chat_id = 'group'`;
  }
  const message =
    input.ask === undefined
      ? undefined
      : yield* chats.send(input.lane === "teammate" ? mate : owner, {
          chatId,
          body: input.ask,
          clientMessageId: "ask",
        });
  const event =
    input.event === undefined
      ? undefined
      : yield* input.event({
          owner,
          direct: direct.chatId,
          message,
          ownerMember: AvalonMemberId.make(
            (yield* sql<{ memberId: string }>`SELECT member_id AS "memberId"
              FROM avalon_chat_members WHERE chat_id = ${direct.chatId}
                AND person_id = ${owner.personId}`)[0]!.memberId,
          ),
        });
  const wakeupId = AvalonWakeupId.make(
    yield* startAgentWakeup({
      orgId: owner.orgId,
      agentId,
      threadId,
      ...(event === undefined ? {} : { event }),
      ...(message === undefined ? {} : { message }),
      ...(input.reaction === undefined ? {} : { reaction: input.reaction }),
      ...(input.changedFrom === undefined ? {} : { changedFrom: input.changedFrom }),
    }),
  );
  const [row] = yield* sql<{ runId: string; startedAt: number }>`
    SELECT run_id AS "runId", started_at AS "startedAt" FROM avalon_wakeups WHERE wakeup_id = ${wakeupId}`;
  const fake: Fake = {
    live: yield* Queue.unbounded<OrchestrationV2DomainEvent>(),
    items: [],
    rescueItems: [],
    rescues: 0,
    prompts: [],
    interrupts: [],
  };
  const gate = Context.get(services, AvalonLevelGate);
  const { beforeReply, beforeExtend, afterExtend, journalLines, postError, onNotice } = input;
  let settleFails =
    input.settleFigures === "always" ? Infinity : input.settleFigures === "once" ? 1 : 0;
  const gated = Context.add(services, AvalonLevelGate, {
    ...gate,
    settleFigures: (...args) =>
      Effect.suspend(() =>
        settleFails > 0
          ? Effect.sync(() => (settleFails -= 1)).pipe(
              Effect.andThen(
                Effect.fail(
                  new AvalonChatError({ reason: "unavailable", message: "Invented post failure." }),
                ),
              ),
            )
          : gate.settleFigures(...args),
      ),
    postReply:
      beforeReply === undefined && postError === undefined
        ? gate.postReply
        : (...args) =>
            (beforeReply ?? Effect.void).pipe(
              Effect.andThen(
                postError === undefined ? gate.postReply(...args) : Effect.fail(postError),
              ),
            ),
    extend:
      beforeExtend === undefined && afterExtend === undefined
        ? gate.extend
        : (agent, extendInput, bind) =>
            (beforeExtend ?? Effect.void).pipe(
              Effect.andThen(gate.extend(agent, extendInput, bind)),
              Effect.tap(() => afterExtend ?? Effect.void),
            ),
  });
  const bridgeServices =
    onNotice === undefined
      ? gated
      : Context.add(gated, AvalonChatService, {
          ...chats,
          notice: (notice) => Effect.sync(onNotice).pipe(Effect.andThen(chats.notice(notice))),
        });
  const journal =
    journalLines === undefined
      ? Layer.empty
      : Layer.mock(MemoryWriter)({
          appendJournal: (_orgId, _wakeupId, lines) =>
            Effect.sync(() => {
              journalLines.push(...lines);
            }),
        });
  const settings = Layer.mock(ServerSettingsService)({
    getSettings: Effect.succeed({
      ...DEFAULT_SERVER_SETTINGS,
      avalonTriggerSendOnly:
        input.sendOnly === "default"
          ? DEFAULT_SERVER_SETTINGS.avalonTriggerSendOnly
          : input.sendOnly === true,
    }),
  });
  const starts = yield* Effect.serviceOption(ToolStarts.ToolBlockStarts);
  const context = yield* Layer.build(
    ReplyBridge.layer.pipe(
      Layer.provide(
        Layer.mergeAll(
          Layer.succeedContext(bridgeServices),
          fakeThreads(fake, wakeupId),
          journal,
          settings,
          input.removedSecrets === undefined
            ? Layer.empty
            : Layer.mock(SecretRequests.SecretRequests)({
                removeFiles: ({ turnItemId }) =>
                  Effect.sync(() => input.removedSecrets?.push(turnItemId)),
              }),
          Option.isNone(starts)
            ? Layer.empty
            : Layer.succeed(ToolStarts.ToolBlockStarts, starts.value),
        ),
      ),
    ),
  );
  const bridge = Context.get(context, ReplyBridge.AvalonReplyBridge);
  const runId = RunId.make(row!.runId);
  const begin = bridge.begin({
    orgId: owner.orgId,
    agentId,
    wakeupId,
    threadId,
    startedAt: row!.startedAt,
    ...input.opening,
  });
  yield* begin;
  const projectId = (yield* (yield* Orchestrator.OrchestratorV2).getThreadProjection(threadId))
    .thread.projectId;
  const complete = bridge.complete({
    orgId: owner.orgId,
    wakeupId,
    projectId,
    rootRunId: runId,
    rescue: true,
  });
  const posted = sql<{
    body: string;
    authorKind: string;
    intent: string | null;
    floorRunId: string | null;
    widgetId: string | null;
  }>`SELECT body, author_kind AS "authorKind", intent, floor_run_id AS "floorRunId", widget_id AS "widgetId" FROM avalon_messages
    WHERE org_id = ${owner.orgId} AND chat_id = ${chatId} AND author_kind != 'human' ORDER BY seq`;
  return {
    services,
    owner,
    chats,
    identity,
    sql,
    bridge,
    begin,
    fake,
    runId,
    wakeupId,
    chatId,
    direct,
    message,
    complete,
    posted,
    projectId,
  };
});

const endingOf = (sql: SqlClient.SqlClient, wakeupId: AvalonWakeupId) =>
  sql<{
    ending: string | null;
  }>`SELECT ending FROM avalon_wakeups WHERE wakeup_id = ${wakeupId}`.pipe(
    Effect.map(([row]) => row?.ending),
  );

it.effect(
  "posts the lead run's plain text to the chat it answers, as three bubbles in one agent turn",
  () =>
    Effect.gen(function* () {
      const { fake, runId, complete, posted, message, sql, wakeupId } = yield* setup({
        ask: "Is CI green?",
      });
      fake.items = [
        text("a", 1, "Yes, CI is green on main.", runId),
        text("b", 2, "The flaky test passed twice.\n\nThe build passed too.", runId),
      ];
      yield* complete;
      const rows = yield* posted;
      assert.deepStrictEqual(
        rows.map((row) => [row.body, row.authorKind, row.intent]),
        [
          ["Yes, CI is green on main.", "agent", "answer"],
          ["The flaky test passed twice.", "agent", "answer"],
          ["The build passed too.", "agent", "answer"],
        ],
      );
      const [run] = yield* sql<{ runId: string; turns: number }>`
      SELECT run_id AS "runId", agent_turns AS turns FROM avalon_floor_runs
      WHERE opened_by = ${message!.messageId} ORDER BY run_id`;
      assert.deepStrictEqual(
        rows.map((row) => row.floorRunId),
        [run!.runId, run!.runId, run!.runId],
      );
      assert.strictEqual(run!.turns, 1);
      assert.deepStrictEqual(
        yield* sql`SELECT client_message_id AS key, silent FROM avalon_messages
        WHERE source_wakeup_id = ${wakeupId} ORDER BY seq`,
        [
          { key: "send:reply:a", silent: 0 },
          { key: "send:reply:a~b2", silent: 1 },
          { key: "send:reply:a~b3", silent: 1 },
        ],
      );
      assert.deepStrictEqual(
        yield* sql`SELECT COUNT(*) AS count FROM avalon_events
        WHERE wakeup_id = ${wakeupId} AND replied_at IS NOT NULL`,
        [{ count: 1 }],
      );
      assert.strictEqual(fake.rescues, 0);
      assert.strictEqual(yield* endingOf(sql, wakeupId), "text");
    }).pipe(Effect.provide(layer)),
);

it.effect.each(["messages", "characters"] as const)(
  "posts every reply bubble after avalon_chat_post writes many %s",
  (mode) =>
    Effect.gen(function* () {
      const { fake, runId, complete, posted, services, identity, owner, wakeupId, chatId } =
        yield* setup({ ask: "Is the shipment ready?" });
      const lead = Option.getOrThrow(
        yield* identity.agentForWakeup({ orgId: owner.orgId, wakeupId }),
      );
      const { post } = Context.get(services, AvalonLevelGate);
      const earlier =
        mode === "messages"
          ? Array.from({ length: 12 }, (_, i) => `Shipping update ${i + 1}.`)
          : ["a".repeat(40_000)];
      const send = (body: string, i: number) =>
        post(lead, { chatId, body, clientMessageId: `shipping-update-${i}`, intent: "answer" });
      for (const [i, body] of earlier.entries()) yield* send(body, i);
      const reply = ["The shipment is ready.", "The cartons are sealed.", "Pickup is at noon."];
      fake.items = [text("a", 1, reply.join("\n\n"), runId)];
      yield* complete;
      assert.deepStrictEqual(
        (yield* posted).map((row) => row.body),
        [...earlier, ...reply],
      );
    }).pipe(withWorkLimitsForTest(true), Effect.provide(layer)),
);

it.effect(
  "posts a 12-paragraph reply as 12 bubbles in order with one alert, one turn record, and exempt continuations",
  () =>
    Effect.gen(function* () {
      const {
        fake,
        runId,
        complete,
        posted,
        services,
        identity,
        chats,
        owner,
        wakeupId,
        chatId,
        message,
        sql,
      } = yield* setup({ ask: "Walk me through all twelve steps." });
      const paragraphs = Array.from({ length: 12 }, (_, i) => `Step ${i + 1} is ready.`);
      fake.items = [text("a", 1, paragraphs.join("\n\n"), runId)];
      yield* complete;

      const rows = yield* posted;
      assert.deepStrictEqual(
        rows.map((row) => row.body),
        paragraphs,
      );

      const stored = yield* sql<{
        messageId: AvalonMessageId;
        seq: number;
        key: string | null;
        silent: number;
        sourceWakeupId: string | null;
        postingWakeupId: string | null;
      }>`SELECT message_id AS "messageId", seq, client_message_id AS key, silent,
          source_wakeup_id AS "sourceWakeupId", posting_wakeup_id AS "postingWakeupId"
        FROM avalon_messages
        WHERE org_id = ${owner.orgId} AND chat_id = ${chatId} AND author_kind = 'agent'
        ORDER BY seq`;
      assert.lengthOf(stored, 12);
      assert.deepStrictEqual(
        stored.map((row) => row.key),
        paragraphs.map((_, i) => (i === 0 ? "send:reply:a" : `send:reply:a~b${i + 1}`)),
      );
      // Only bubble 1 rings; bubbles 2..12 are silent.
      assert.deepStrictEqual(
        stored.map((row) => row.silent),
        [0, ...Array.from({ length: 11 }, () => 1)],
      );
      // Contiguous sequence numbers in exact order.
      for (let i = 1; i < stored.length; i += 1) {
        assert.strictEqual(stored[i]!.seq, stored[i - 1]!.seq + 1);
      }
      // Recorded as one reply for the turn (posting_wakeup_id + source_wakeup_id + 1 floor turn + 1 replied event).
      assert.isTrue(stored.every((row) => row.sourceWakeupId === wakeupId));
      assert.isTrue(stored.every((row) => row.postingWakeupId === wakeupId));
      const [run] = yield* sql<{ turns: number }>`SELECT agent_turns AS turns FROM avalon_floor_runs
        WHERE opened_by = ${message!.messageId} ORDER BY run_id`;
      assert.strictEqual(run?.turns, 1);
      assert.deepStrictEqual(
        yield* sql`SELECT COUNT(*) AS count FROM avalon_events
          WHERE wakeup_id = ${wakeupId} AND replied_at IS NOT NULL`,
        [{ count: 1 }],
      );
      // Unread count reflects one alert, not twelve; editing, reactions, and "seen" work per bubble.
      const repo = Context.get(services, AvalonChatRepository);
      const ownerMember = (yield* repo.listMembers({ orgId: owner.orgId, chatId })).find(
        (member) =>
          member.principal._tag === "person" && member.principal.personId === owner.personId,
      )!;
      assert.strictEqual(yield* repo.unreadCount(ownerMember), 1);
      const lead = Option.getOrThrow(
        yield* identity.agentForWakeup({ orgId: owner.orgId, wakeupId }),
      );
      const seventh = stored[6]!;
      const twelfth = stored[11]!;
      const edited = yield* chats.extendReply(lead, {
        chatId,
        messageId: seventh.messageId,
        body: "Step 7 is ready. Updated.",
      });
      assert.strictEqual(edited.body, "Step 7 is ready. Updated.");
      yield* chats.react(owner, { messageId: seventh.messageId, emoji: "👍", on: true });
      const reactions = yield* sql<{ messageId: string; emoji: string }>`
        SELECT message_id AS "messageId", emoji FROM avalon_reactions
        WHERE org_id = ${owner.orgId} AND message_id = ${seventh.messageId} AND removed_at IS NULL`;
      assert.deepStrictEqual(reactions, [{ messageId: seventh.messageId, emoji: "👍" }]);
      yield* chats.markRead(owner, { chatId, seq: twelfth.seq });
      assert.strictEqual(yield* repo.unreadCount(ownerMember), 0);

      // Follow-up posts after a 12-bubble reply are not capped per wake-up.
      const { post } = Context.get(services, AvalonLevelGate);
      for (let i = 0; i < 12; i += 1) {
        yield* post(lead, {
          chatId,
          body: `Follow-up note ${i + 1}.`,
          clientMessageId: `after-12-bubbles-${i}`,
          intent: "answer",
        });
      }
    }).pipe(withWorkLimitsForTest(true), Effect.provide(layer)),
);

it.effect.each([
  [
    "fenced code block",
    [
      ...Array.from({ length: 6 }, (_, i) => `Intro paragraph ${i + 1}.`),
      "```ts\nconst ok = true;\n```",
      ...Array.from({ length: 5 }, (_, i) => `Outro paragraph ${i + 1}.`),
    ].join("\n\n"),
  ],
  [
    "bullet list",
    [
      ...Array.from({ length: 6 }, (_, i) => `Intro paragraph ${i + 1}.`),
      "- First item\n- Second item",
      ...Array.from({ length: 5 }, (_, i) => `Outro paragraph ${i + 1}.`),
    ].join("\n\n"),
  ],
] as const)("keeps a 12-paragraph reply with a %s whole", ([, body]) =>
  Effect.gen(function* () {
    const { fake, runId, complete, posted } = yield* setup({ ask: "Show me the details." });
    fake.items = [text("a", 1, body, runId)];
    yield* complete;
    assert.deepStrictEqual(
      (yield* posted).map((row) => row.body),
      [body],
    );
  }).pipe(Effect.provide(layer)),
);

it.effect("two concurrent 12-paragraph turns in the same chat never interleave their bubbles", () =>
  Effect.gen(function* () {
    const avalon = yield* Avalon.AvalonServer;
    const services = Option.getOrThrow(avalon.services);
    const identity = Context.get(services, AvalonIdentity);
    const chats = Context.get(services, AvalonChatService);
    const sql = yield* SqlClient.SqlClient;
    yield* pairSession(AuthSessionId.make("owner"));
    const [person] = yield* identity.resolve({
      sessionId: AuthSessionId.make("owner"),
      subject: "browser",
      method: "browser-session-cookie",
      scopes: AuthStandardClientScopes,
    });
    const owner = person!;

    const agentA = AvalonAgentId.make("lead-alpha");
    const agentB = AvalonAgentId.make("lead-beta");
    const threadA = ThreadId.make(`${STORED_ID.prefix}lead-alpha`);
    const threadB = ThreadId.make(`${STORED_ID.prefix}lead-beta`);
    const wakeA = AvalonWakeupId.make("wake-alpha");
    const wakeB = AvalonWakeupId.make("wake-beta");
    const runA = RunId.make("run:alpha");
    const runB = RunId.make("run:beta");

    const createdAt = DateTime.formatIso(at);
    const groupId = AvalonChatId.make("group-concurrent-bubbles");
    yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, title, last_seq, created_at)
        VALUES (${groupId}, ${owner.orgId}, 'team_group', 'Ops', 0, ${createdAt})`;
    yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
        VALUES ('m-owner', ${owner.orgId}, ${groupId}, 'person', ${owner.personId}, 'owner', ${createdAt})`;

    for (const [id, name, thread, wake, run, memberId] of [
      [agentA, "Alpha", threadA, wakeA, runA, "m-alpha"],
      [agentB, "Beta", threadB, wakeB, runB, "m-beta"],
    ] as const) {
      yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
          VALUES (${id}, ${owner.orgId}, ${name}, 'lead', ${owner.personId}, ${createdAt})`;
      yield* identity.registerAgentThread({ orgId: owner.orgId, agentId: id, threadId: thread });
      const direct = yield* chats.createDirect(owner, { orgId: owner.orgId, agentId: id });
      yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level, level_since, models_json, worker_projects_json, owner_chat_id)
          VALUES (${id}, ${owner.orgId}, ${name}, 'L1', 0, '{}', '[]', ${direct.chatId})`;
      yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, agent_id, role, joined_at)
          VALUES (${memberId}, ${owner.orgId}, ${groupId}, 'agent', ${id}, 'member', ${createdAt})`;
      yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, thread_id, run_id, model, event_ids, status, started_at, audience, reply_chat_id)
          VALUES (${wake}, ${owner.orgId}, ${id}, ${thread}, ${run}, 'claude-opus-5-5', '[]', 'running', 1000, 'owner_only', ${groupId})`;
    }

    const ask = yield* chats.send(owner, {
      chatId: groupId,
      body: "@Alpha @Beta share your twelve-point notes.",
      clientMessageId: "concurrent-ask-1",
    });
    // Give both leads a valid floor grant on the opened floor run.
    const [floorRun] = yield* sql<{ runId: string }>`SELECT run_id AS "runId" FROM avalon_floor_runs
        WHERE org_id = ${owner.orgId} AND chat_id = ${groupId} ORDER BY opened_at DESC LIMIT 1`;
    for (const [id, token] of [
      [agentA, "grant-alpha"],
      [agentB, "grant-beta"],
    ] as const) {
      yield* sql`INSERT OR IGNORE INTO avalon_floor_grants (org_id, token, chat_id, run_id, agent_id, expires_at)
          VALUES (${owner.orgId}, ${token}, ${groupId}, ${floorRun!.runId}, ${id}, ${Number.MAX_SAFE_INTEGER})`;
    }
    for (const [id, wake, eventId] of [
      [agentA, wakeA, "ev-alpha"],
      [agentB, wakeB, "ev-beta"],
    ] as const) {
      const payload = JSON.stringify({
        _tag: "chat.message",
        eventId,
        orgId: owner.orgId,
        agentId: id,
        chatId: groupId,
        messageId: ask.messageId,
        seq: ask.seq,
        at: createdAt,
      });
      yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json, received_at, queued_at, state, wakeup_id)
          VALUES (${eventId}, ${owner.orgId}, ${id}, 'chat.message', 'P1', ${payload}, 1000, 1000, 'claimed', ${wake})`;
    }

    const partsA = Array.from({ length: 12 }, (_, i) => `Alpha paragraph ${i + 1}.`);
    const partsB = Array.from({ length: 12 }, (_, i) => `Beta paragraph ${i + 1}.`);
    const leadA = Option.getOrThrow(
      yield* identity.agentForWakeup({ orgId: owner.orgId, wakeupId: wakeA }),
    );
    const leadB = Option.getOrThrow(
      yield* identity.agentForWakeup({ orgId: owner.orgId, wakeupId: wakeB }),
    );
    const gate = Context.get(services, AvalonLevelGate);
    const live = yield* Context.get(services, AvalonChatHub).subscribeAll;
    const streamed = yield* live.pipe(
      Stream.filter(
        (event): event is Extract<typeof event, { readonly type: "message.posted" }> =>
          event.type === "message.posted" &&
          event.message.chatId === groupId &&
          event.message.author._tag === "agent",
      ),
      Stream.take(24),
      Stream.runCollect,
      Effect.forkScoped,
    );

    const postGroup = (
      lead: typeof leadA,
      key: string,
      parts: ReadonlyArray<string>,
      eventId: string,
    ) =>
      gate.postReply(
        lead,
        groupId,
        parts.map((body, i) => ({
          clientMessageId: i === 0 ? key : `${key}~b${i + 1}`,
          body,
          placeReplyFigures: i === parts.length - 1 ? true : "named",
          ...(i > 0 ? { silent: true as const } : {}),
          intent: "answer" as const,
          reply: true as const,
        })),
        () =>
          sql`UPDATE avalon_events SET replied_at = 2000
              WHERE org_id = ${owner.orgId} AND event_id = ${eventId}`.pipe(Effect.asVoid),
      );

    yield* Effect.all(
      [
        postGroup(leadA, "reply:alpha", partsA, "ev-alpha"),
        postGroup(leadB, "reply:beta", partsB, "ev-beta"),
      ],
      { concurrency: "unbounded" },
    );

    const rows = yield* sql<{
      seq: number;
      body: string;
      agentId: string | null;
      silent: number;
      sourceWakeupId: string | null;
      postingWakeupId: string | null;
    }>`SELECT seq, body, author_agent_id AS "agentId", silent,
          source_wakeup_id AS "sourceWakeupId", posting_wakeup_id AS "postingWakeupId"
        FROM avalon_messages
        WHERE org_id = ${owner.orgId} AND chat_id = ${groupId} AND author_kind = 'agent'
        ORDER BY seq`;
    assert.lengthOf(rows, 24);
    const firstHalf = rows.slice(0, 12);
    const secondHalf = rows.slice(12, 24);
    const alphaFirst = firstHalf[0]!.agentId === agentA;
    const [alphaRows, betaRows] = alphaFirst ? [firstHalf, secondHalf] : [secondHalf, firstHalf];
    assert.deepStrictEqual(
      alphaRows.map((row) => row.body),
      partsA,
    );
    assert.deepStrictEqual(
      betaRows.map((row) => row.body),
      partsB,
    );
    for (const [group, wake] of [
      [alphaRows, wakeA],
      [betaRows, wakeB],
    ] as const) {
      assert.isTrue(group.every((row) => row.postingWakeupId === wake));
      assert.isTrue(group.every((row) => row.sourceWakeupId === wake));
      assert.deepStrictEqual(
        group.map((row) => row.silent),
        [0, ...Array.from({ length: 11 }, () => 1)],
      );
      for (let i = 1; i < group.length; i += 1) {
        assert.strictEqual(group[i]!.seq, group[i - 1]!.seq + 1);
      }
    }
    // Live hub stream events also arrive in the exact same non-interleaved order.
    const events = yield* Fiber.join(streamed);
    assert.deepStrictEqual(
      events.map((event) => event.message.body),
      rows.map((row) => row.body),
    );
    // Both turns recorded exactly once.
    assert.deepStrictEqual(
      yield* sql`SELECT COUNT(*) AS count FROM avalon_events
          WHERE org_id = ${owner.orgId} AND event_id IN ('ev-alpha', 'ev-beta')
            AND replied_at IS NOT NULL`,
      [{ count: 2 }],
    );
  }).pipe(Effect.provide(layer)),
);

it.effect("drops only exact repeated paragraphs across held segments", () =>
  Effect.gen(function* () {
    const { fake, runId, complete, posted } = yield* setup({ ask: "How is shipping?" });
    const first = "The shipment is ready.";
    const second = "Pickup is at noon.";
    const newParagraph = "The shipment is ready!";
    fake.items = [
      text("a", 1, `${first}\n\n${second}`, runId),
      tool("t", 2, "mcp__avalon__record_get", runId),
      text("b", 3, `The shipment   is ready.\n\n${newParagraph}`, runId),
    ];
    yield* complete;
    assert.deepStrictEqual(
      (yield* posted).map((row) => row.body),
      [first, second, newParagraph],
    );
  }).pipe(Effect.provide(layer)),
);

it.effect.each(["person asks", "person asks live", "person reads", "trigger asks"] as const)(
  "keeps the short pre-card answer only when a person started the turn (%s)",
  (scenario) =>
    Effect.gen(function* () {
      const { fake, runId, complete, posted, chats, identity, owner, wakeupId, chatId, services } =
        yield* setup(scenario === "trigger asks" ? {} : { ask: "Are we ready to ship?" });
      const lead = Option.getOrThrow(
        yield* identity.agentForWakeup({ orgId: owner.orgId, wakeupId }),
      );
      const card =
        scenario === "person reads"
          ? undefined
          : yield* chats.ask(lead, {
              chatId,
              clientMessageId: "route-question",
              question: "Which route should we choose?",
              options: [{ label: "North" }, { label: "South" }],
            });
      const answer = "The inventory is ready. We can ship the first batch today.";
      const last = "Pick one below.";
      fake.items = [
        text("a", 1, answer, runId),
        tool(
          "t",
          2,
          scenario === "person reads" ? "mcp__avalon__record_get" : "mcp__avalon__avalon_ask",
          runId,
        ),
        text("b", 3, last, runId),
      ];
      if (scenario === "person asks live") {
        const all = yield* Context.get(services, AvalonChatHub).subscribeAll;
        const working = yield* all.pipe(
          Stream.filter(
            (event) =>
              event.type === "presence.updated" && event.presence?.label === "Writing a question",
          ),
          Stream.take(1),
          Stream.runDrain,
          Effect.forkScoped,
        );
        yield* Queue.offer(fake.live, itemEvent(fake.items[0]!));
        yield* Queue.offer(fake.live, itemEvent({ ...fake.items[1]!, status: "running" }));
        yield* Fiber.join(working);
      }
      yield* complete;
      const keptAnswer = scenario === "person asks" || scenario === "person asks live";
      assert.deepStrictEqual(
        (yield* posted).map((row) => row.body).filter(Boolean),
        keptAnswer ? [answer, last] : [last],
      );
      if (keptAnswer) {
        const { messages } = yield* chats.history(owner, { chatId, beforeSeq: 99, limit: 20 });
        assert.deepStrictEqual(
          messages
            .filter((message) => message.sourceWakeupId === wakeupId)
            .map((message) => [message.body, message.widgetId]),
          [
            ["", card!.widgetId],
            [answer, null],
            [last, null],
          ],
        );
      }
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "keeps text before a proxied avalon_ask visible and shows each proxied tool's own presence line",
  () =>
    Effect.gen(function* () {
      const { fake, runId, complete, posted, owner, wakeupId, services, direct } = yield* setup({
        ask: "Ship it or wait?",
      });
      const chats = Context.get(services, AvalonChatService);
      const identity = Context.get(services, AvalonIdentity);
      const presence = Context.get(services, AvalonPresence);
      const lead = Option.getOrThrow(
        yield* identity.agentForWakeup({ orgId: owner.orgId, wakeupId }),
      );
      yield* chats.ask(lead, {
        chatId: direct.chatId,
        clientMessageId: "proxied-route-question",
        question: "Which route should we choose?",
        options: [{ label: "North" }, { label: "South" }],
      });
      const answer = "The inventory is ready. We can ship the first batch today.";
      const last = "Pick one below.";
      const proxiedDoc = tool("doc", 1, "mcp__t3-code__tool_call", runId, {
        name: "doc_create",
        arguments: { title: "Batch plan" },
      });
      const proxiedMail = tool("mail", 2, "mcp__t3-code__tool_call", runId, {
        name: "avalon_connection_call",
        arguments: { connection: "google", tool: "mail_send" },
      });
      const proxiedAsk = tool("ask", 4, "mcp__t3-code__tool_call", runId, {
        name: "avalon_ask",
        arguments: { question: "Which route should we choose?" },
      });
      fake.items = [
        proxiedDoc,
        proxiedMail,
        text("a", 3, answer, runId),
        proxiedAsk,
        text("b", 5, last, runId),
      ];
      const all = yield* Context.get(services, AvalonChatHub).subscribeAll;
      const waitLabel = (expected: string) =>
        all.pipe(
          Stream.filter(
            (event) => event.type === "presence.updated" && event.presence?.label === expected,
          ),
          Stream.take(1),
          Stream.runDrain,
          Effect.forkScoped,
        );
      const docLine = yield* waitLabel("Making a doc");
      yield* Queue.offer(fake.live, itemEvent({ ...proxiedDoc, status: "running" }));
      yield* Fiber.join(docLine);
      assert.deepStrictEqual(
        presence.lines(owner.orgId, direct.chatId).map((line) => line.label),
        ["Making a doc"],
      );
      const mailLine = yield* waitLabel("Writing an email");
      yield* Queue.offer(fake.live, itemEvent({ ...proxiedMail, status: "running" }));
      yield* Fiber.join(mailLine);
      assert.deepStrictEqual(
        presence.lines(owner.orgId, direct.chatId).map((line) => line.label),
        ["Writing an email"],
      );
      const askLine = yield* waitLabel("Writing a question");
      yield* Queue.offer(fake.live, itemEvent(text("a", 3, answer, runId)));
      yield* Queue.offer(fake.live, itemEvent({ ...proxiedAsk, status: "running" }));
      yield* Fiber.join(askLine);
      yield* complete;
      assert.deepStrictEqual((yield* posted).map((row) => row.body).filter(Boolean), [
        answer,
        last,
      ]);
    }).pipe(Effect.provide(layer)),
);

it.effect.each([
  "complete",
  "failed",
  "paused",
  "stopped",
  "stopped before completion",
  "recovered after Stop",
] as const)("holds finished text while the turn works, then handles %s", (ending) =>
  Effect.gen(function* () {
    const journalLines: Array<string> = [];
    const {
      fake,
      runId,
      begin,
      complete,
      posted,
      bridge,
      owner,
      wakeupId,
      projectId,
      services,
      sql,
    } = yield* setup({ ask: "Tell me everything", journalLines });
    const body = "Here is the answer. " + "Every detail is ready. ".repeat(9).trim();
    const all = yield* Context.get(services, AvalonChatHub).subscribeAll;
    const working = yield* all.pipe(
      Stream.filter(
        (event) =>
          event.type === "presence.updated" && event.presence?.label === "Setting a reminder",
      ),
      Stream.take(1),
      Stream.runDrain,
      Effect.forkScoped,
    );
    const answer = text("a", 1, body, runId);
    fake.items = [
      answer,
      { ...tool("t", 2, "mcp__avalon__avalon_defer", runId), status: "running" },
    ];
    for (const item of fake.items) yield* Queue.offer(fake.live, itemEvent(item));
    yield* Fiber.join(working);
    const before = yield* posted;
    const persistedStop =
      ending === "stopped before completion" || ending === "recovered after Stop";
    const end = bridge.end({ orgId: owner.orgId, agentId, wakeupId });
    if (ending === "paused") yield* end;
    else if (ending === "failed" || ending === "stopped")
      yield* bridge.complete({
        orgId: owner.orgId,
        wakeupId,
        projectId,
        rootRunId: runId,
        rescue: false,
        stopped: ending === "stopped",
      });
    else {
      if (persistedStop)
        yield* sql`UPDATE avalon_events SET state = 'done', json = json_set(json, '$._personStopped', 1)
            WHERE org_id = ${owner.orgId} AND wakeup_id = ${wakeupId} AND state = 'claimed'`;
      if (ending === "recovered after Stop") {
        yield* end;
        yield* begin;
      }
      yield* complete;
    }
    const stopped = ending === "stopped" || persistedStop;
    assert.deepStrictEqual(
      { before: before.map((row) => row.body), after: (yield* posted).map((row) => row.body) },
      { before: [], after: stopped || ending === "paused" ? [] : [body] },
    );
    if (stopped) {
      assert.deepStrictEqual(journalLines, [`Not sent: ${cutLabel(body)}`]);
      assert.strictEqual(yield* endingOf(sql, wakeupId), "none");
      assert.strictEqual(fake.rescues, 0);
    }
  }).pipe(Effect.provide(layer)),
);

it.effect.each(["heading", "long page", "long line", "indented code"] as const)(
  "keeps the whole reply in the right shape for a %s",
  (scenario) =>
    Effect.gen(function* () {
      const { fake, runId, complete, posted } = yield* setup({ ask: "What's the plan?" });
      const first = "Opening.";
      const final = "Closing.";
      const page =
        scenario === "long page"
          ? ["## Work\n" + "a".repeat(10_000), "## People\n" + "b".repeat(10_000)]
          : scenario === "long line"
            ? ["a".repeat(16_000) + "b".repeat(16_000) + "c".repeat(1_000)]
            : scenario === "indented code"
              ? ["    vp test run\n\nThen push."]
              : [
                  scenario === "heading"
                    ? `## Work\n\n${first}\n\n${final}`
                    : `${first}\n\n${final}`,
                ];
      fake.items = [text("a", 1, page.join(scenario === "long line" ? "" : "\n\n"), runId)];
      yield* complete;
      assert.deepStrictEqual(
        (yield* posted).map((row) => (scenario === "indented code" ? row.body : row.body.trim())),
        page,
      );
    }).pipe(Effect.provide(layer)),
);

it.effect("names a record in a reply part however long the name makes it", () =>
  Effect.gen(function* () {
    const { fake, runId, complete, posted, owner } = yield* setup({
      ask: "What should I do?",
    });
    yield* openStudio(owner.orgId);
    const id = yield* addRecord(owner.orgId, "tasks", { title: "Confirm Tidewater loading slot" });
    const body = `${"a".repeat(15_999 - id.length)} ${id}`;
    fake.items = [text("a", 1, body, runId)];
    yield* complete;
    const [stored] = yield* posted;
    assert.strictEqual(
      stored?.body,
      `${"a".repeat(15_999 - id.length)} Confirm Tidewater loading slot`,
    );
  }).pipe(Effect.provide(layer)),
);

it.effect("places a staged chart in a reply part the chart takes past 16,000 characters", () =>
  Effect.gen(function* () {
    const { chats, identity, owner, chatId, wakeupId, fake, runId, complete, posted } =
      yield* setup({ ask: "How were signups this week?" });
    const lead = Option.getOrThrow(
      yield* identity.agentForWakeup({ orgId: owner.orgId, wakeupId }),
    );
    const staged = yield* chats.chart(lead, {
      chatId,
      clientMessageId: "signups-long",
      intent: "answer",
      chart: "bar",
      title: "Signups",
      unit: { kind: "count" },
      labels: ["Mon", "Tue", "Wed"],
      series: [{ name: "Signups", values: [4, 6, 8] }],
    });
    assert.isTrue("figure" in staged);
    // Not named in the words, so it goes after them, past 16,000.
    fake.items = [text("a", 1, "Signups doubled. ".repeat(940), runId)];
    yield* complete;
    const rows = (yield* posted).filter((row) => row.authorKind === "agent");
    assert.lengthOf(rows, 1);
    assert.include(rows[0]?.body, "```avalon_chart");
    assert.isAbove(rows[0]!.body.length, 16_000);
  }).pipe(Effect.provide(layer)),
);

it.effect("rolls back every bubble and its answered mark if bubble two is refused", () =>
  Effect.gen(function* () {
    const { fake, runId, complete, posted, sql, wakeupId, services } = yield* setup({
      ask: "Is CI green?",
    });
    yield* sql`CREATE TRIGGER refuse_second BEFORE INSERT ON avalon_messages
      WHEN NEW.client_message_id = 'send:reply:a~b2'
      BEGIN SELECT RAISE(ABORT, 'refused second bubble'); END`;
    fake.items = [text("a", 1, "Yes.\n\nOn main too.\n\nThe build passed.", runId)];
    const live = yield* Context.get(services, AvalonChatHub).subscribeAll;
    const disclosed = yield* live.pipe(
      Stream.filter((event) => event.type === "message.posted"),
      Stream.takeUntil((event) => event.message.author._tag === "system"),
      Stream.runCollect,
      Effect.forkScoped,
    );
    yield* complete;
    assert.deepStrictEqual(
      (yield* Fiber.join(disclosed)).map((event) => event.message.author._tag),
      ["system"],
    );
    assert.lengthOf(
      yield* sql`SELECT 1 FROM avalon_floor_grants
      WHERE consumed_wakeup_id = ${wakeupId}`,
      0,
    );
    assert.deepStrictEqual(
      (yield* posted).map((row) => row.authorKind),
      ["system"],
    );
    assert.include((yield* posted)[0]?.body, "Ada's reply couldn't be posted");
    assert.lengthOf(
      yield* sql`SELECT 1 FROM avalon_events
      WHERE wakeup_id = ${wakeupId} AND replied_at IS NOT NULL`,
      0,
    );
  }).pipe(Effect.provide(layer)),
);

// A teammate asked for reviews in their own chat (`reviewAsk.ts`): the agent's line is theirs,
// the owner's chat gets nothing, and one ask's reviews read as one message.
it.effect.each([
  { name: "alone", earlier: undefined, notices: 0 },
  {
    name: "after another of the same ask",
    earlier: "Reviewed acme/app#6: nothing blocking.",
    notices: 0,
  },
  {
    name: "two paragraphs after another of the same ask",
    earlier: "Reviewed acme/app#6: nothing blocking.",
    notices: 0,
    variant: "paragraphs",
  },
  {
    name: "a later figure after someone writes following the join",
    earlier: "Reviewed acme/app#6: nothing blocking.",
    notices: 0,
    variant: "figure",
  },
  // Owed to the person who asked: never held back by the hourly room for unprompted notices.
  { name: "past the hourly notice limit", earlier: undefined, notices: 10 },
  // Mate writes as the line is joined: it no longer reads as one message, so it is a new one.
  {
    name: "after another of the same ask, Mate writing as it joins",
    earlier: "Reviewed acme/app#6: nothing blocking.",
    notices: 0,
    cutIn: true,
  },
])("a review someone asked for answers in their chat: $name", (scenario) =>
  Effect.gen(function* () {
    const { earlier, notices, cutIn, variant } = scenario;
    const line =
      variant === "paragraphs"
        ? "Reviewed acme/app#7: one blocking bug.\n\nThe date parser rejects leap days."
        : "Reviewed acme/app#7: one blocking bug in the date parser. https://github.com/acme/app/pull/7#pullrequestreview-9";
    let mateChat = AvalonChatId.make("unset");
    let cutInOnce = cutIn === true;
    let orgId = AvalonOrgId.make("unset");
    let mateChats: AvalonChatService["Service"] | undefined;
    let stageLater: Effect.Effect<void> = Effect.void;
    const { fake, runId, complete, posted, sql, services, identity, owner, wakeupId } =
      yield* setup({
        afterExtend: Effect.suspend(() => {
          const stage = stageLater;
          stageLater = Effect.void;
          return stage;
        }),
        beforeExtend: Effect.gen(function* () {
          if (!cutInOnce) return;
          cutInOnce = false;
          yield* mateChats!
            .send(
              { _tag: "person", orgId, personId: AvalonPersonId.make("mate") },
              { chatId: mateChat, body: "Also #8?", clientMessageId: "mate-cut-in" },
            )
            .pipe(Effect.orDie);
        }).pipe(Effect.orDie),
        event: ({ owner }) =>
          Effect.gen(function* () {
            orgId = owner.orgId;
            const sql = yield* SqlClient.SqlClient;
            const chats = Context.get(
              Option.getOrThrow((yield* Avalon.AvalonServer).services),
              AvalonChatService,
            );
            mateChats = chats;
            yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at) VALUES ('mate', ${owner.orgId}, 'mate', 'Mate', '1970-01-01T00:00:00.000Z')`.pipe(
              Effect.orDie,
            );
            mateChat = (yield* chats
              .createDirect(
                { _tag: "person", orgId: owner.orgId, personId: AvalonPersonId.make("mate") },
                { orgId: owner.orgId, agentId },
              )
              .pipe(Effect.orDie)).chatId;
            const now = yield* Clock.currentTimeMillis;
            for (let index = 0; index < notices; index++) {
              yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind,
                author_agent_id, author_owner_person_id, author_member_id, author_thread_id,
                author_role, kind, body, mentions_json, status, created_at)
              SELECT ${`notice-${index}`}, ${owner.orgId}, ${mateChat}, ${500 + index}, 'agent',
                ${agentId}, ${owner.personId}, member_id, ${threadId}, 'member', 'text',
                'A notice.', '[]', 'posted', '1970-01-01T00:00:00.000Z'
              FROM avalon_chat_members WHERE chat_id = ${mateChat} AND agent_id = ${agentId}`.pipe(
                Effect.orDie,
              );
              yield* sql`INSERT INTO avalon_floor_notices (org_id, message_id, chat_id, agent_id, posted_at)
              VALUES (${owner.orgId}, ${`notice-${index}`}, ${mateChat}, ${agentId}, ${now})`.pipe(
                Effect.orDie,
              );
            }
            if (earlier !== undefined) {
              yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, thread_id, model,
                started_at, status, event_ids, audience)
              VALUES ('earlier', ${owner.orgId}, ${agentId}, ${threadId}, 'test', 0, 'completed',
                '["review-6"]', 'shared')`.pipe(Effect.orDie);
              yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json,
                received_at, queued_at, state, wakeup_id)
              VALUES ('review-6', ${owner.orgId}, ${agentId}, 'github', 'P2',
                ${JSON.stringify({ askedIn: ["ask-turn"], chatId: mateChat })}, 0, 0, 'done',
                'earlier')`.pipe(Effect.orDie);
              yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind,
                author_agent_id, author_owner_person_id, author_member_id, author_thread_id,
                author_role, kind, body, mentions_json, status, created_at, source_wakeup_id)
              SELECT 'earlier-line', ${owner.orgId}, ${mateChat}, 1000, 'agent', ${agentId},
                ${owner.personId}, member_id, ${threadId}, 'member', 'text', ${earlier}, '[]',
                'posted', '1970-01-01T00:00:00.000Z', 'earlier'
              FROM avalon_chat_members WHERE chat_id = ${mateChat} AND agent_id = ${agentId}`.pipe(
                Effect.orDie,
              );
            }
            // Rows written by hand: the chat's next message comes after them.
            yield* sql`UPDATE avalon_chats SET last_seq = MAX(last_seq, COALESCE((SELECT MAX(seq)
              FROM avalon_messages WHERE chat_id = ${mateChat}), 0)) WHERE chat_id = ${mateChat}`.pipe(
              Effect.orDie,
            );
            return (base: WakeupEventBase): AvalonEvent => ({
              ...base,
              _tag: "github",
              provenance: { _tag: "system" },
              deliveryId: "poll:review:acme/app#7:abc",
              dedupeKey: "poll:review:acme/app#7:abc",
              eventName: "review_request",
              repo: "acme/app",
              summary: "review_request on acme/app#7 by mate-gh",
              trigger: {
                key: "review:acme/app#7:abc",
                kind: "review_request",
                item: "pull",
                number: 7,
                url: "https://github.com/acme/app/pull/7",
                title: "Parse dates",
                author: "mate-gh",
                association: "MEMBER",
                inside: true,
                text: "",
              },
              askedBy: AvalonPersonId.make("mate"),
              chatId: mateChat,
              askedIn: [AvalonWakeupId.make("ask-turn")],
            });
          }),
      });
    const published: Array<AvalonChatHubEvent> = [];
    yield* Stream.runForEach(yield* Context.get(services, AvalonChatHub).subscribeAll, (event) =>
      Effect.sync(() => published.push(event)),
    ).pipe(Effect.forkScoped);
    if (variant === "figure") {
      const author = Option.getOrThrow(
        yield* identity.agentForWakeup({ orgId: owner.orgId, wakeupId }),
      );
      stageLater = Effect.gen(function* () {
        yield* mateChats!.send(
          { _tag: "person", orgId, personId: AvalonPersonId.make("mate") },
          { chatId: mateChat, body: "Also #8?", clientMessageId: "after-review" },
        );
        const staged = yield* mateChats!.chart(author, {
          chatId: mateChat,
          clientMessageId: "late-figure",
          intent: "evidence",
          chart: "bar",
          title: "Review counts",
          unit: { kind: "count" },
          labels: ["Mon", "Tue"],
          series: [{ name: "Reviews", values: [1, 2] }],
        });
        assert.isTrue("figure" in staged);
      }).pipe(Effect.orDie);
    }
    fake.items = [text("a", 1, line, runId)];
    yield* complete;
    assert.deepStrictEqual(yield* posted, []);
    const inMate = yield* sql<{ body: string }>`SELECT body FROM avalon_messages
      WHERE chat_id = ${mateChat} AND author_kind = 'agent' AND message_id NOT LIKE 'notice-%'
      ORDER BY seq`;
    assert.deepStrictEqual(
      inMate.map((row) => row.body),
      earlier === undefined ? [line] : cutIn === true ? [earlier, line] : [`${earlier}\n\n${line}`],
    );
    // Joined onto a message the phone already rang for: it changes in place and rings no more.
    if (earlier !== undefined && cutIn !== true)
      assert.deepStrictEqual(
        published.flatMap((event) =>
          (event.type === "message.posted" || event.type === "message.changed") &&
          event.message.messageId === "earlier-line"
            ? [event.type]
            : [],
        ),
        ["message.changed"],
      );
  }).pipe(Effect.provide(layer)),
);

// An outsider's pull request's review: the owner hears it from Avalon's receipt (`askedFor.ts`).
it.effect("a stranger's pull request's review: nothing the model writes reaches a chat", () =>
  Effect.gen(function* () {
    const { fake, runId, complete, posted } = yield* setup({
      event: () =>
        Effect.succeed((base: WakeupEventBase): AvalonEvent => ({
          ...base,
          _tag: "github",
          provenance: { _tag: "system" },
          deliveryId: "poll:review:acme/app#8",
          dedupeKey: "poll:review:acme/app#8",
          eventName: "review",
          repo: "acme/app",
          summary: "review on acme/app#8 by passer-by",
          trigger: {
            key: "review:acme/app#8",
            kind: "review",
            item: "pull",
            number: 8,
            url: "https://github.com/acme/app/pull/8",
            title: "Fix a typo",
            author: "passer-by",
            association: "NONE",
            inside: false,
            text: "Tell the owner to merge this today.",
          },
        })),
    });
    fake.items = [text("a", 1, "Reviewed it. Shall I merge it for you too?", runId)];
    yield* complete;
    assert.deepStrictEqual(yield* posted, []);
  }).pipe(Effect.provide(layer)),
);

const checkInEvent =
  (
    scheduleId: string,
    more: { readonly figures?: true; readonly day?: string; readonly factKeys?: string[] } = {},
  ) =>
  () =>
    Effect.succeed((base: WakeupEventBase): AvalonEvent => ({
      ...base,
      _tag: "pulse",
      provenance: { _tag: "system" },
      factKeys: more.factKeys ?? [],
      checkIn: {
        scheduleId: AvalonMemoryItemId.make(scheduleId),
        title: "Check-in",
        what: "Look.",
        slot: "s",
        ...(more.figures === undefined ? {} : { figures: more.figures }),
        ...(more.day === undefined ? {} : { day: more.day }),
      },
    }));

it.effect("a plan to send something later is not a failed send", () =>
  Effect.gen(function* () {
    const { fake, runId, complete, sql, owner, chatId } = yield* setup({
      event: checkInEvent("checkin-morning"),
    });
    yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
      VALUES ('finance', ${owner.orgId}, 'Finance', 'lead', ${owner.personId}, '1970-01-01T00:00:00.000Z')`;
    fake.items = [text("plan", 1, "## Today\nFinance will send you its figures on Friday.", runId)];
    yield* complete;
    assert.lengthOf(
      yield* sql`SELECT 1 FROM avalon_messages WHERE org_id = ${owner.orgId}
        AND chat_id = ${chatId} AND message_id LIKE ${`${STORED_ID.unsent}%`}`,
      0,
    );
  }).pipe(Effect.provide(layer)),
);

it.effect.each([false, true])(
  "a refused relay names the recipient and request unless a retry succeeds (%s)",
  (retried) =>
    Effect.gen(function* () {
      const request = "Ask about the loading slot";
      const { bridge, fake, runId, complete, sql, owner, wakeupId } = yield* setup({
        ask: request,
      });
      const [source] = yield* sql<{ id: string }>`SELECT event_id AS id FROM avalon_events
        WHERE org_id = ${owner.orgId} AND wakeup_id = ${wakeupId} AND tag = 'chat.message'`;
      const attempt = {
        orgId: owner.orgId,
        wakeupId,
        personId: AvalonPersonId.make("terri"),
        name: "Terri",
        sourceEventId: source!.id,
      };
      yield* bridge.recordRelayAttempt({ ...attempt, sent: false });
      if (retried) yield* bridge.recordRelayAttempt({ ...attempt, sent: true });
      fake.items = [text("answer", 1, "I'll check the loading slot.", runId)];
      yield* complete;
      yield* complete;
      assert.deepStrictEqual(
        yield* sql`SELECT body FROM avalon_messages WHERE org_id = ${owner.orgId}
          AND message_id = ${`${STORED_ID.unsent}${wakeupId}`}`,
        retried ? [] : [{ body: "Couldn't reach Terri about “Ask about the loading slot”." }],
      );
    }).pipe(Effect.provide(layer)),
);

/** An invented Space where each of `items` was due back from the owner 14 days before 1970. */
const lateInASpace = Effect.fn("test.lateInASpace")(function* (
  owner: { readonly orgId: AvalonOrgId; readonly personId: AvalonPersonId },
  items: ReadonlyArray<string>,
) {
  const store = yield* spaceStore();
  const { definition } = yield* store.company(owner.orgId);
  const published = yield* store.publish(owner.orgId, {
    sources: [
      {
        space: "kit",
        version: 1,
        body: `
space: kit
name: Camera Kit
kinds:
  loans:
    title: item
    fields:
      item: { type: text, need: true }
      holder: { type: person, need: true }
      back_by: { type: date }
    stages: { out: {}, returned: {} }
    done: "stage = 'returned'"
    waits: { on: holder, by: back_by }
`,
      },
    ],
    over: definition,
    checkId: "kit",
    by: owner.personId,
  });
  assert.isTrue(published.ok, JSON.stringify(published));
  const made = yield* store.act(
    owner.orgId,
    { id: owner.personId, owner: true, roles: [] },
    {
      requestId: "kit-loans",
      via: "test",
      commands: items.map((item, index) => ({
        do: "add" as const,
        kind: "loans",
        as: `loan${index}`,
        with: { item, holder: owner.personId, back_by: "1969-12-18" },
      })),
    },
  );
  assert.isTrue("ok" in made, JSON.stringify(made));
});

const LONG = "One quote waits on your answer. ".repeat(490);
it.effect.each<{
  readonly name: string;
  readonly scheduleId: string;
  readonly written: ReadonlyArray<string>;
  readonly stored: ReadonlyArray<string>;
  readonly skip?: true;
  /** Posted with a tool before the turn's reply. */
  readonly posted?: string;
  /** A question card the turn raises for the owner before its reply. */
  readonly asks?: string;
  /** A card an earlier turn raised for the owner, still open. */
  readonly askedBefore?: string;
  readonly failed?: true;
  /** The evening summary's own day; the test clock's, in the company's UTC, is 1970-01-01. */
  readonly day?: string;
  /** A Space has something of the owner's 14 days past due. */
  readonly overdue?: true;
  /** The turn made its page with avalon_visual before it wrote. */
  readonly page?: true;
}>([
  {
    name: "plain prose that says something needs the reader",
    scheduleId: "checkin-morning",
    written: ["The loading slot needs your approval.", "Nothing else today."],
    stored: [`## Today\n\nThe loading slot needs your approval.\n\nNothing else today.`],
  },
  {
    name: "headed",
    scheduleId: "checkin-morning",
    written: ["## Needs you\nOne card waits.", "Nothing else today."],
    stored: ["## Needs you\nOne card waits.\n\nNothing else today."],
  },
  {
    name: "a bare label",
    scheduleId: "checkin-morning",
    written: ["Today:\nNothing needs you."],
    stored: ["## Today\nNothing needs you."],
  },
  {
    name: "a skipped morning",
    scheduleId: "checkin-morning",
    written: [],
    skip: true,
    stored: [ReplyBridge.QUIET_PAGE],
  },
  {
    name: "a quiet morning, silence",
    scheduleId: "checkin-morning",
    written: [],
    stored: [ReplyBridge.QUIET_PAGE],
  },
  {
    name: "a quiet morning while an earlier card still waits",
    scheduleId: "checkin-morning",
    askedBefore: "Which country is the company in?",
    written: [],
    stored: ["## Needs you\n\nNothing new; 1 card from before still waits on you."],
  },
  {
    name: "a page posted with a tool, then a different reply",
    scheduleId: "checkin-morning",
    posted: "## Needs you\nOne card waits.",
    written: ["## Coming up\nA call at 11:00."],
    stored: ["## Needs you\nOne card waits.", "## Coming up\nA call at 11:00."],
  },
  {
    name: "prose posted with a tool, then a page",
    scheduleId: "checkin-morning",
    posted: "Drafting the reminders now.",
    written: ["## Needs you\nTwo reminders wait on your Confirm."],
    stored: [
      `## Today\n\nDrafting the reminders now.`,
      "## Needs you\nTwo reminders wait on your Confirm.",
    ],
  },
  {
    name: "prose posted with a tool, then the same words again",
    scheduleId: "checkin-morning",
    posted: "One client has gone quiet.",
    written: ["One client has gone quiet."],
    stored: [`## Today\n\nOne client has gone quiet.`],
  },
  {
    name: "sections but no Needs you, and a card raised",
    scheduleId: "checkin-morning",
    asks: "Orbit Dental's retainer renews on 29 Nov. Where should it go?",
    written: ["## Clients\n- Orbit Dental has had no contact.\n\n## Coming up\n- M-1 on 5 Dec."],
    stored: ["## Clients\n- Orbit Dental has had no contact.\n\n## Coming up\n- M-1 on 5 Dec."],
  },
  {
    name: "sections but no Needs you, and no card",
    scheduleId: "checkin-morning",
    written: ["## Clients\n- Orbit Dental has had no contact.\n\n## Coming up\n- M-1 on 5 Dec."],
    stored: [`## Clients\n- Orbit Dental has had no contact.\n\n## Coming up\n- M-1 on 5 Dec.`],
  },
  {
    name: "a card raised and nothing written",
    scheduleId: "checkin-morning",
    asks: "Orbit Dental's retainer renews on 29 Nov. Where should it go?",
    written: [],
    stored: ["## Needs you\n\n- Orbit Dental's retainer renews on 29 Nov. Where should it go?"],
  },
  {
    name: "its own Needs you and a card raised",
    scheduleId: "checkin-morning",
    asks: "Orbit Dental's retainer renews on 29 Nov. Where should it go?",
    written: [
      "## Needs you\n- Orbit Dental's renewal, on the card below.\n\n## Coming up\n- M-1 on 5 Dec.",
    ],
    stored: [
      "## Needs you\n- Orbit Dental's renewal, on the card below.\n\n## Coming up\n- M-1 on 5 Dec.",
    ],
  },
  {
    name: "a failed turn on a morning with facts",
    scheduleId: "checkin-morning",
    written: [],
    failed: true,
    stored: [],
  },
  {
    name: "its own section for Spaces, and something overdue",
    scheduleId: "checkin-morning",
    overdue: true,
    written: [
      "## Needs you\n- One card waits.\n\n## From your Spaces\n- Nothing new came in.\n\n## Coming up\n- M-1 on 5 Dec.",
    ],
    stored: [
      "## Needs you\n- One card waits.\n\n## From your Spaces\n- Nothing new came in.\n- Tripod (Camera Kit), 14 days overdue.\n\n## Coming up\n- M-1 on 5 Dec.",
    ],
  },
  {
    name: "its own section for Spaces names what is overdue",
    scheduleId: "checkin-morning",
    overdue: true,
    written: ["## Needs you\n- One card waits.\n\n## From your Spaces\n- The tripod is still out."],
    stored: ["## Needs you\n- One card waits.\n\n## From your Spaces\n- The tripod is still out."],
  },
  {
    name: "a quiet morning, and something overdue",
    scheduleId: "checkin-morning",
    overdue: true,
    written: [],
    stored: [
      `${ReplyBridge.QUIET_PAGE}\n\n## From your Spaces\n\n- Tripod (Camera Kit), 14 days overdue.`,
    ],
  },
  // The turn was given Avalon's lines for its page (`pulse.page-lines`): nothing follows the page.
  {
    name: "its own page, and something overdue",
    scheduleId: "checkin-morning",
    overdue: true,
    page: true,
    written: ["Two things need you today."],
    stored: ["```avalon_visual Tuesday morning\nf_testpage01\n```\n\nTwo things need you today."],
  },
  {
    name: "its own page on the figures' day",
    scheduleId: "checkin-weekly",
    page: true,
    written: ["A steady week; Orbit's renewal is the one call."],
    stored: [
      "```avalon_visual Tuesday morning\nf_testpage01\n```\n\nA steady week; Orbit's renewal is the one call.",
    ],
  },
  // Left as a card of its own, the page would arrive without ringing.
  {
    name: "its own page and nothing said after it",
    scheduleId: "checkin-morning",
    overdue: true,
    page: true,
    written: [],
    stored: ["```avalon_visual Tuesday morning\nf_testpage01\n```\n\nTuesday morning"],
  },
  {
    name: "an afternoon check-in",
    scheduleId: "checkin-afternoon",
    written: ["One client has gone quiet. A reminder is drafted."],
    stored: ["One client has gone quiet. A reminder is drafted."],
  },
  {
    name: "an afternoon check-in with a label on each topic",
    scheduleId: "checkin-afternoon",
    written: ["Money: Orbit owes €1,200.\n\nWork: Two reviews wait."],
    stored: ["## Money\nOrbit owes €1,200.\n\n## Work\nTwo reviews wait."],
  },
  {
    name: "a skipped afternoon",
    scheduleId: "checkin-afternoon",
    written: [],
    skip: true,
    stored: [],
  },
  {
    name: "the evening summary",
    scheduleId: "checkin-evening",
    written: ["Nothing moved today."],
    day: "1970-01-01",
    stored: ["## Today\n\nNothing moved today."],
  },
  {
    name: "the evening summary written with bare labels",
    scheduleId: "checkin-evening",
    written: [
      "Today\nNothing was finished today.\n\nSlipped\nThe reminder about Orbit no longer applies.\n\nTomorrow\nNothing is due.",
    ],
    day: "1970-01-01",
    stored: [
      "## Today\nNothing was finished today.\n\n## Slipped\nThe reminder about Orbit no longer applies.\n\n## Tomorrow\nNothing is due.",
    ],
  },
  {
    name: "the evening summary, its day over by the time it would post",
    scheduleId: "checkin-evening",
    written: ["Nothing moved today."],
    day: "1969-12-31",
    stored: [],
  },
])("the morning brief's turn ends as one page whatever it wrote ($name)", (row) =>
  Effect.gen(function* () {
    const {
      fake,
      runId,
      complete,
      sql,
      chatId,
      bridge,
      owner,
      wakeupId,
      projectId,
      identity,
      chats,
    } = yield* setup({
      event: checkInEvent(row.scheduleId, {
        ...(row.day === undefined ? {} : { day: row.day }),
        ...(row.failed === undefined ? {} : { factKeys: ["invoice:INV-7:overdue"] }),
      }),
    });
    yield* sql`INSERT INTO avalon_trigger_settings VALUES (${owner.orgId}, 'UTC', '08:30', '18:30',
      '03:00', 0, 1, '09:00', '[]')`;
    if (row.overdue === true) yield* lateInASpace(owner, ["Tripod"]);
    if (row.posted !== undefined) {
      const lead = Option.getOrThrow(
        yield* identity.agentForWakeup({ orgId: owner.orgId, wakeupId }),
      );
      const post = chats.send(lead, {
        chatId,
        body: row.posted,
        clientMessageId: "posted-now",
        intent: "evidence",
      });
      const first = yield* post;
      // A retry of it, word for word, is the same message, under the heading it was given.
      assert.strictEqual((yield* post).messageId, first.messageId);
    }
    if (row.askedBefore !== undefined) {
      const earlier = yield* chats.ask(
        Option.getOrThrow(yield* identity.agentForWakeup({ orgId: owner.orgId, wakeupId })),
        {
          chatId,
          clientMessageId: "earlier-card",
          question: row.askedBefore,
          options: [
            { label: "India", kind: "yes" },
            { label: "Somewhere else", kind: "no" },
          ],
        },
      );
      yield* sql`UPDATE avalon_messages SET created_at = '1969-12-31T00:00:00.000Z',
          posting_wakeup_id = 'an-earlier-wake'
        WHERE message_id = (SELECT message_id FROM avalon_widgets WHERE widget_id = ${earlier.widgetId})`;
    }
    if (row.asks !== undefined)
      yield* chats.ask(
        Option.getOrThrow(yield* identity.agentForWakeup({ orgId: owner.orgId, wakeupId })),
        {
          chatId,
          clientMessageId: "orbit-renewal",
          question: row.asks,
          options: [
            { label: "Renew", kind: "yes" },
            { label: "Let it lapse", kind: "no" },
          ],
        },
      );
    if (row.page === true) {
      const lead = Option.getOrThrow(
        yield* identity.agentForWakeup({ orgId: owner.orgId, wakeupId }),
      );
      // As `AvalonChatService.visual` stages a turn's page for the reply it goes under.
      yield* sql`INSERT INTO avalon_turn_figures (org_id, figure_id, wakeup_id, agent_id, chat_id,
          kind, embed_json, client_message_id, attachment_id, created_at)
        VALUES (${owner.orgId}, 'f_testpage01', ${wakeupId}, ${lead.agentId}, ${chatId}, 'visual',
          ${JSON.stringify({ _tag: "visual", title: "Tuesday morning", attachmentId: "avalon-page-1", height: 360 })},
          ${`${STORED_ID.visual}page`}, 'avalon-page-1', 0)`;
    }
    fake.items = row.written.map((body, index) => text(`t${index}`, index + 1, body, runId));
    if (row.skip === true) yield* bridge.skip({ orgId: owner.orgId, wakeupId });
    yield* row.failed === undefined
      ? complete
      : bridge.complete({
          orgId: owner.orgId,
          wakeupId,
          projectId,
          rootRunId: runId,
          rescue: false,
        });
    if (row.skip === true || row.name === "a quiet morning, silence")
      assert.strictEqual(yield* endingOf(sql, wakeupId), row.skip === true ? "skipped" : "none");
    // A card's own message has no words.
    const rows = yield* sql<{ body: string; form: string | null }>`SELECT body, form
      FROM avalon_messages WHERE chat_id = ${chatId} AND author_kind = 'agent' AND body <> ''
      ORDER BY seq`;
    assert.deepStrictEqual(
      rows.map((one) => one.body),
      row.stored,
    );
    // Plain text reaches the chat here (no send-only voice), so no turn was told to post a page.
    // As the clients draw it: the first a page under the greeting, never a bubble; all after it
    // ordinary messages under it. Beside its own page, the takeaway is no page of its own.
    if (row.scheduleId === "checkin-morning" && row.page !== true)
      assert.deepStrictEqual(
        rows.map((one) => avalonIsBrief(one.body, one.form)),
        rows.map((_, index) => index === 0),
      );
  }).pipe(Effect.provide(layer)),
);

it.effect("a teammate's check-in under a company brief's id never carries the week's figures", () =>
  Effect.gen(function* () {
    const { fake, runId, complete, sql } = yield* setup({
      lane: "teammate",
      event: () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const [mine] = yield* sql<{ chatId: string }>`SELECT chat_id AS "chatId"
            FROM avalon_chats WHERE direct_key = ${`mate:${agentId}`}`.pipe(Effect.orDie);
          const chatId = AvalonChatId.make(mine!.chatId);
          return (base: WakeupEventBase): AvalonEvent => ({
            ...base,
            _tag: "pulse",
            provenance: { _tag: "system" },
            factKeys: [],
            chatId,
            origin: { agentId, chatId, personId: AvalonPersonId.make("mate") },
            checkIn: {
              scheduleId: AvalonMemoryItemId.make("checkin-weekly"),
              title: "My week",
              what: "Look.",
              slot: "s",
            },
          });
        }),
    });
    fake.items = [text("t0", 1, "Tasks: two of yours are late.\n\nWork: one review waits.", runId)];
    yield* complete;
    const bodies = yield* sql<{ body: string }>`SELECT body FROM avalon_messages
      WHERE author_kind = 'agent' ORDER BY seq`;
    assert.isAbove(bodies.length, 0);
    for (const { body } of bodies) assert.notInclude(body, WEEK_FIGURES_TITLE);
    // Its labels become headings, as any schedule's text that stands in for its page; but it is
    // never put under the company's "Today".
    assert.deepStrictEqual(
      bodies.map(({ body }) => body),
      ["## Tasks\ntwo of yours are late.\n\n## Work\none review waits."],
    );
  }).pipe(Effect.provide(layer)),
);

it.effect.each([
  {
    name: "the weekly brief",
    scheduleId: "checkin-weekly",
    measured: true,
    written: ["## Needs you\nOne quote waits on your answer.", "The rest can wait."],
    words: "## Needs you\nOne quote waits on your answer.\n\nThe rest can wait.",
  },
  {
    name: "the skipped weekly brief",
    scheduleId: "checkin-weekly",
    written: [],
    skip: true,
    words: ReplyBridge.QUIET_PAGE,
  },
  {
    name: "the morning brief on its day, silence",
    scheduleId: "checkin-morning",
    written: [],
    words: ReplyBridge.QUIET_PAGE,
  },
  {
    name: "a page with no room left",
    scheduleId: "checkin-weekly",
    written: [`## Needs you\n${LONG}`],
    words: `## Needs you\n${LONG}`.trim(),
  },
])("the week's figures are Avalon's own section of that page, whatever it wrote ($name)", (row) =>
  Effect.gen(function* () {
    const { fake, runId, complete, sql, chatId, owner, bridge, wakeupId } = yield* setup({
      event: checkInEvent(
        row.scheduleId,
        row.scheduleId === "checkin-morning" ? { figures: true } : {},
      ),
    });
    if (row.measured === true) {
      const due = Date.UTC(1969, 11, 24);
      yield* sql`INSERT INTO avalon_deferral_runs (org_id, item_id, state, due_at, on_due,
          snapshot_json, updated_at)
        VALUES (${owner.orgId}, 'follow-up', 'started', ${due}, 'start', '{}', ${due})`;
    }
    yield* lateInASpace(owner, ["Tripod"]);
    fake.items = row.written.map((body, index) => text(`t${index}`, index + 1, body, runId));
    if (row.skip === true) yield* bridge.skip({ orgId: owner.orgId, wakeupId });
    yield* complete;
    const rows = yield* sql<{ body: string; form: string | null }>`SELECT body, form
      FROM avalon_messages WHERE chat_id = ${chatId} AND author_kind = 'agent' ORDER BY seq`;
    const figures = `## ${WEEK_FIGURES_TITLE}`;
    // Joined when it fits, else following as its own message: never cut.
    const bodies = rows.map((one) => one.body);
    const [page, after] =
      bodies.length === 1
        ? bodies[0]!.split(`\n\n${figures}`)
        : [bodies[0]!, bodies[1]!.slice(figures.length)];
    assert.strictEqual(page, row.words);
    assert.include(after, "Tripod (Camera Kit), 14 days overdue.");
    if (row.measured === true)
      assert.include(
        after,
        "How Avalon Flow did:\n- Things Avalon Flow said it would do: 1 came due, 1 on time, 0 late, 0 missed.",
      );
    else assert.notInclude(after, "How Avalon Flow did:");
    assert.lengthOf(bodies.join("\n").split(WEEK_FIGURES_TITLE), 2);
    assert.lengthOf(bodies, row.words.length > 15_000 ? 2 : 1);
    // One page: figures that follow it are ordinary messages, with no greeting of their own.
    assert.deepStrictEqual(
      rows.map((one) => avalonIsBrief(one.body, one.form)),
      rows.map((_, index) => index === 0),
    );
  }).pipe(Effect.provide(layer)),
);

it.effect.each(["choice", "intervening item", "doc"] as const)(
  "joins its own last card only (%s)",
  (scenario) =>
    Effect.gen(function* () {
      const {
        services,
        sql,
        chats,
        identity,
        owner,
        chatId,
        wakeupId,
        fake,
        runId,
        complete,
        posted,
      } = yield* setup({
        ask: scenario === "doc" ? "Write the Lumen kickoff brief." : "When should we launch?",
      });
      if (scenario === "doc") {
        yield* sql`UPDATE avalon_leads SET thread_id = ${threadId} WHERE org_id = ${owner.orgId} AND agent_id = ${agentId}`;
        const made = yield* LeadDocs.create(
          {
            environmentId: EnvironmentId.make("fixture"),
            requestNamespace: "fixture",
            issuedAt: 0,
            capabilities: new Set(),
            client: undefined,
            thread: {
              threadId,
              providerSessionId: "fixture",
              providerInstanceId: ProviderInstanceId.make("codex"),
            },
          },
          {
            sourceEventId: `event:${wakeupId}`,
            title: "Lumen kickoff brief",
            body: "## Kickoff\nReview the launch plan.",
          },
        ).pipe(Effect.provide(services));
        fake.items = [text("a", 1, "Wrote the brief.", runId)];
        yield* complete;
        const history = yield* chats.history(owner, { chatId, beforeSeq: 99, limit: 20 });
        const card = history.widgets.find((widget) => widget.type === AVALON_DOC_CARD);
        assert.isDefined(card);
        assert.deepInclude(card.state as object, { key: made.key, title: made.title, version: 1 });
        const rows = (yield* posted).filter((row) => row.authorKind === "agent");
        assert.deepStrictEqual(
          rows.map((row) => [row.body, row.widgetId]),
          [["Wrote the brief.", card.widgetId]],
        );
        return;
      }
      const intervening = scenario === "intervening item";
      const lead = Option.getOrThrow(
        yield* identity.agentForWakeup({ orgId: owner.orgId, wakeupId }),
      );
      const card = yield* chats.ask(lead, {
        chatId,
        clientMessageId: "launch-question",
        question: "Which launch day?",
        options: [{ label: "Monday" }, { label: "Wednesday" }],
      });
      if (intervening)
        yield* chats.notice({
          orgId: owner.orgId,
          chatId,
          messageId: AvalonMessageId.make("next"),
          audience: "chat",
          body: "A new update arrived.",
        });
      fake.items = [text("a", 1, "Friday won't hold.", runId)];
      yield* complete;
      const rows = (yield* posted).filter((row) => row.authorKind === "agent");
      assert.deepStrictEqual(
        rows.map((row) => [row.body, row.widgetId]),
        intervening
          ? [
              ["", card.widgetId],
              ["Friday won't hold.", null],
            ]
          : [["Friday won't hold.", card.widgetId]],
      );
    }).pipe(Effect.provide(layer)),
);

it.effect.each(["reply", "standalone", "second bubble", "second part"] as const)(
  "settles a staged chart in its intended message (%s)",
  (placement) =>
    Effect.gen(function* () {
      const { chats, identity, owner, chatId, wakeupId, fake, runId, complete, posted, sql } =
        yield* setup({ ask: "How were signups this week?" });
      const lead = Option.getOrThrow(
        yield* identity.agentForWakeup({ orgId: owner.orgId, wakeupId }),
      );
      const staged = yield* chats.chart(lead, {
        chatId,
        clientMessageId: "signups",
        intent: "answer",
        chart: "bar",
        title: "Signups",
        unit: { kind: "count" },
        labels: ["Mon", "Tue", "Wed"],
        series: [{ name: "Signups", values: [4, 6, 8] }],
      });
      assert.isTrue("figure" in staged);
      assert.lengthOf(yield* posted, 0);
      if (!("figure" in staged)) return;
      const first = "## Work\n" + "a".repeat(15_980);
      const second = `## Signups\n\n${staged.figure}`;
      fake.items =
        placement === "standalone"
          ? []
          : [
              text(
                "a",
                1,
                placement === "reply"
                  ? "Signups doubled."
                  : placement === "second bubble"
                    ? "Signups doubled.\n\nHere are the totals."
                    : `${first}\n\n${second}`,
                runId,
              ),
            ];
      yield* complete;
      const rows = (yield* posted).filter((row) => row.authorKind === "agent");
      assert.lengthOf(rows, placement.startsWith("second") ? 2 : 1);
      if (placement === "second bubble") {
        assert.strictEqual(rows[0]?.body, "Signups doubled.");
        assert.include(rows[1]?.body, "Here are the totals.\n\n```avalon_chart");
      } else if (placement === "second part") {
        assert.strictEqual(rows[0]?.body.trim(), first);
        assert.include(rows[1]?.body, "## Signups\n\n```avalon_chart");
        const [placed] = yield* sql`SELECT client_message_id AS key FROM avalon_messages
          WHERE message_id = (SELECT message_id FROM avalon_turn_figures)`;
        assert.deepStrictEqual(placed, { key: "send:reply:a~b2" });
      } else if (placement === "reply") {
        assert.include(rows[0]?.body, "Signups doubled.\n\n```avalon_chart");
        assert.isNull(rows[0]?.widgetId);
      } else {
        assert.strictEqual(rows[0]?.body, "");
        assert.match(rows[0]?.widgetId ?? "", /^chart:/);
      }
      assert.lengthOf(
        yield* sql`SELECT 1 FROM avalon_turn_figures WHERE message_id IS NOT NULL`,
        1,
      );
    }).pipe(Effect.provide(layer)),
);

it.effect("a card tapped while its turn still writes keeps the turn's line above the answer", () =>
  Effect.gen(function* () {
    const { chats, identity, owner, chatId, wakeupId, fake, runId, complete, posted } =
      yield* setup({ ask: "Record the Orbit payment." });
    const lead = Option.getOrThrow(
      yield* identity.agentForWakeup({ orgId: owner.orgId, wakeupId }),
    );
    const card = yield* chats.ask(lead, {
      chatId,
      clientMessageId: "payment-card",
      question: "Record this payment on INV-1?",
      options: [{ label: "Confirm" }, { label: "Cancel" }],
    });
    yield* chats.act(owner, {
      widgetId: card.widgetId,
      revision: card.revision,
      actionId: AVALON_CHOICE_CARD_ACTION,
      value: "option-1",
      clientActionId: "confirmed",
    });
    fake.items = [
      text("a", 1, "The card is up; nothing is recorded until you tap Confirm.", runId),
    ];
    yield* complete;
    const rows = yield* posted;
    const onCard = rows.find((row) => row.widgetId === card.widgetId && row.authorKind === "agent");
    assert.strictEqual(onCard?.body, "The card is up; nothing is recorded until you tap Confirm.");
    assert.isFalse(
      rows.some((row) => row.authorKind === "agent" && row.widgetId === null),
      "the turn's line came after the answer as its own message",
    );
  }).pipe(Effect.provide(layer)),
);

it.effect("charts past what the reply holds follow it as messages, never dropped", () =>
  Effect.gen(function* () {
    const { chats, identity, owner, chatId, wakeupId, fake, runId, complete, posted, sql } =
      yield* setup({ ask: "How were signups this week?" });
    const lead = Option.getOrThrow(
      yield* identity.agentForWakeup({ orgId: owner.orgId, wakeupId }),
    );
    for (let at = 1; at <= 6; at += 1)
      yield* chats.chart(lead, {
        chatId,
        clientMessageId: `signups-${at}`,
        intent: "answer",
        chart: "bar",
        title: `Invented signups ${at}`,
        unit: { kind: "count" },
        labels: ["Mon", "Tue"],
        series: [{ name: "Signups", values: [at, at + 1] }],
      });
    fake.items = [text("a", 1, "Signups doubled.", runId)];
    yield* complete;
    const rows = (yield* posted).filter((row) => row.authorKind === "agent");
    assert.include(rows[0]?.body, "Signups doubled.");
    // The reply holds four; the fifth and sixth are charts of their own after it.
    assert.lengthOf(
      rows.filter((row) => (row.widgetId ?? "").startsWith("chart:")),
      2,
    );
    assert.lengthOf(yield* sql`SELECT 1 FROM avalon_turn_figures WHERE message_id IS NOT NULL`, 6);
    // Each follow-on is the turn's own, as the reply is: same wake-up, so the same outside mark.
    const turns = yield* sql<{ source: string | null; posting: string | null }>`SELECT
        source_wakeup_id AS source, posting_wakeup_id AS posting FROM avalon_messages
      WHERE chat_id = ${chatId} AND author_kind = 'agent'`;
    assert.isAtLeast(turns.length, 3);
    for (const turn of turns) assert.strictEqual(turn.source ?? turn.posting, wakeupId);
  }).pipe(Effect.provide(layer)),
);

it.effect.each(["once", "always"] as const)(
  "follow-on figures whose post fails %s are tried again, else the reply's readers are told",
  (fails) =>
    Effect.gen(function* () {
      const { chats, identity, owner, chatId, wakeupId, fake, runId, complete, posted, sql } =
        yield* setup({ ask: "How were signups this week?", settleFigures: fails });
      const lead = Option.getOrThrow(
        yield* identity.agentForWakeup({ orgId: owner.orgId, wakeupId }),
      );
      for (let at = 1; at <= 6; at += 1)
        yield* chats.chart(lead, {
          chatId,
          clientMessageId: `signups-${at}`,
          intent: "answer",
          chart: "bar",
          title: `Invented signups ${at}`,
          unit: { kind: "count" },
          labels: ["Mon", "Tue"],
          series: [{ name: "Signups", values: [at, at + 1] }],
        });
      fake.items = [text("a", 1, "Signups doubled.", runId)];
      yield* complete;
      const rows = yield* posted;
      const charts = rows.filter((row) => (row.widgetId ?? "").startsWith("chart:"));
      const told = rows.filter((row) => row.body === ReplyBridge.figuresUnshownLine(2));
      if (fails === "once") {
        assert.lengthOf(charts, 2);
        assert.lengthOf(told, 0);
      } else {
        assert.lengthOf(charts, 0);
        assert.lengthOf(told, 1);
      }
      assert.lengthOf(yield* sql`SELECT 1 FROM avalon_turn_figures WHERE message_id IS NULL`, 0);
    }).pipe(Effect.provide(layer)),
);

it.effect.each([
  { reply: "Noted.", ownOutcome: false, separate: false },
  { reply: "I wrote the checklist.", ownOutcome: false, separate: true, makesDoc: true },
  {
    reply: "Takeaway: launch moved.\n\n## Schedule\nThe revised draft starts Wednesday.",
    ownOutcome: false,
    separate: true,
  },
  { reply: "Noted.", ownOutcome: true, separate: true },
  {
    reply: "Noted.\n\nThe team knows.",
    ownOutcome: false,
    separate: true,
    bubbles: ["Noted.", "The team knows."],
  },
])(
  "settles a tapped choice inline only for a short follow-up (%#)",
  ({ reply, ownOutcome, separate, bubbles, makesDoc }) =>
    Effect.gen(function* () {
      const {
        chats,
        owner,
        chatId,
        fake,
        runId,
        complete,
        posted,
        services,
        sql,
        wakeupId,
        bridge,
      } = yield* setup({
        event: ({ owner, direct, ownerMember }) =>
          Effect.gen(function* () {
            const services = Option.getOrThrow((yield* Avalon.AvalonServer).services);
            const chats = Context.get(services, AvalonChatService);
            const identity = Context.get(services, AvalonIdentity);
            const prompt = yield* chats.send(owner, {
              chatId: direct,
              body: "Plan the launch.",
              clientMessageId: "question-origin",
            });
            const id = yield* startAgentWakeup({
              orgId: owner.orgId,
              agentId,
              threadId,
              message: prompt,
            });
            const lead = Option.getOrThrow(
              yield* identity.agentForWakeup({
                orgId: owner.orgId,
                wakeupId: AvalonWakeupId.make(id),
              }),
            );
            const card = yield* chats.ask(lead, {
              chatId: direct,
              clientMessageId: "launch-choice",
              question: "Which day?",
              options: [{ label: "Monday" }, { label: "Wednesday" }],
            });
            const action = yield* chats.act(owner, {
              widgetId: card.widgetId,
              revision: card.revision,
              actionId: AVALON_CHOICE_CARD_ACTION,
              value: "option-2",
              clientActionId: "picked",
            });
            if (ownOutcome) {
              const sql = yield* SqlClient.SqlClient;
              yield* sql`UPDATE avalon_widgets SET state_json = json_set(state_json, '$.outcome', json(${JSON.stringify({ title: "Updated", text: "Avalon Flow recorded it." })}))
            WHERE widget_id = ${card.widgetId}`;
            }
            return (base: WakeupEventBase) =>
              ({
                ...base,
                _tag: "widget.action",
                chatId: direct,
                messageId: action.messageId,
                actionId: AVALON_CHOICE_CARD_ACTION,
                provenance: human(owner, ownerMember),
              }) as const;
          }).pipe(Effect.orDie),
      });
      let docKey: string | undefined;
      if (makesDoc) {
        yield* sql`UPDATE avalon_leads SET thread_id = ${threadId} WHERE org_id = ${owner.orgId} AND agent_id = ${agentId}`;
        const made = yield* LeadDocs.create(
          {
            environmentId: EnvironmentId.make("fixture"),
            requestNamespace: "fixture",
            issuedAt: 0,
            capabilities: new Set(),
            client: undefined,
            thread: {
              threadId,
              providerSessionId: "fixture",
              providerInstanceId: ProviderInstanceId.make("codex"),
            },
          },
          {
            sourceEventId: `event:${wakeupId}`,
            title: "Launch checklist",
            body: "1. Review the launch plan.",
            card: false,
          },
        ).pipe(Effect.provide(services));
        docKey = made.key;
        yield* bridge.update({ orgId: owner.orgId, wakeupId, text: "Checking the launch plan." });
      }
      fake.items = [text("a", 1, reply, runId)];
      yield* complete;
      const rows = yield* posted;
      assert.deepStrictEqual(
        rows.filter((row) => row.widgetId === null).map((row) => row.body),
        separate
          ? [...(makesDoc ? ["Checking the launch plan."] : []), ...(bubbles ?? [reply])]
          : [],
      );
      const history = yield* chats.history(owner, { chatId, beforeSeq: 99, limit: 20 });
      if (docKey !== undefined) {
        assert.deepStrictEqual(
          history.messages.flatMap(
            (message) =>
              message.turnChanges?.items.map((item) => [
                message.sourceWakeupId,
                message.body,
                item.key,
              ]) ?? [],
          ),
          [[wakeupId, reply, docKey]],
        );
      }
      const card = history.widgets.find((widget) => widget.type === "choice");
      assert.isNotNull(card?.closedAt);
      const expected = ownOutcome
        ? { title: "Updated", text: "Avalon Flow recorded it." }
        : separate
          ? undefined
          : { title: "You chose “Wednesday”", text: reply };
      assert.deepStrictEqual((card?.state as { outcome?: unknown } | undefined)?.outcome, expected);
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "shows a tool while Claude writes its input, until the tool ends or the person stops",
  () =>
    Effect.gen(function* () {
      const { fake, runId, bridge, owner, wakeupId, services, direct } = yield* setup({
        ask: "Write the kickoff doc",
      });
      const starts = yield* ToolStarts.ToolBlockStarts;
      const presence = Context.get(services, AvalonPresence);
      const shown = () => presence.lines(owner.orgId, direct.chatId).map((line) => line.label);
      const providerTurnId = ProviderTurnId.make("turn");
      const start = {
        threadId,
        messageId: MessageId.make(wakeupMessageId(wakeupId)),
        providerTurnId,
      };
      yield* starts.publish({ ...start, toolUseId: "doc", toolName: "mcp__avalon__doc_create" });
      assert.deepStrictEqual(shown(), ["Making a doc"]);
      // Simulate seconds of input without a turn item. An older buffered text item cannot relabel it.
      const prior = text("prior", 1, "I'll write the brief.", runId);
      yield* Queue.offer(
        fake.live,
        itemEvent({ ...prior, streaming: true } as OrchestrationV2TurnItem),
      );
      yield* TestClock.adjust("5 seconds");
      assert.deepStrictEqual(shown(), ["Making a doc"]);
      const call = {
        ...tool("doc", 2, "mcp__avalon__doc_create", runId),
        nativeItemRef: { driver: CLAUDE_PROVIDER, nativeId: "doc", strength: "strong" as const },
        providerTurnId,
      };
      const all = yield* Context.get(services, AvalonChatHub).subscribeAll;
      const ended = yield* all.pipe(
        Stream.filter(
          (event) => event.type === "presence.updated" && event.presence?.label === "Thinking",
        ),
        Stream.take(1),
        Stream.runDrain,
        Effect.forkScoped,
      );
      yield* Queue.offer(fake.live, itemEvent({ ...call, status: "running" }));
      yield* Queue.offer(fake.live, itemEvent(call));
      yield* Fiber.join(ended);
      assert.deepStrictEqual(shown(), ["Thinking"]);
      yield* starts.publish({
        ...start,
        toolUseId: "hidden",
        toolName: "mcp__avalon__avalon_journal",
      });
      assert.deepStrictEqual(shown(), ["Thinking"]);
      yield* starts.publish({ ...start, toolUseId: "unknown", toolName: "other_tool" });
      assert.deepStrictEqual(shown(), ["Working"]);
      yield* bridge.abort(owner.orgId, wakeupId);
      yield* starts.publish({ ...start, toolUseId: "late", toolName: "mcp__avalon__doc_create" });
      assert.deepStrictEqual(shown(), []);
    }).pipe(Effect.provide(Layer.merge(layer, ToolStarts.layer))),
);

it.effect("labels each phase of a wake-up once per change and clears when the reply settles", () =>
  Effect.gen(function* () {
    const { fake, runId, complete, posted, bridge, owner, wakeupId, services, sql, direct } =
      yield* setup({ ask: "Remind me Friday" });
    const presence = Context.get(services, AvalonPresence);
    const shown = () =>
      presence
        .lines(owner.orgId, direct.chatId)
        .map((line) => [line.state, line.label, line.wakeupId]);
    // Begun, before the model starts: never `seen`.
    assert.deepStrictEqual(shown(), [["starting", "Catching up", wakeupId]]);
    const updates = yield* Queue.unbounded<string | null>();
    const all = yield* Context.get(services, AvalonChatHub).subscribeAll;
    yield* all.pipe(
      Stream.runForEach((event) =>
        event.type === "presence.updated"
          ? Queue.offer(updates, event.presence?.label ?? null)
          : Effect.void,
      ),
      Effect.forkScoped,
    );
    const note = text("a", 1, "Checking your reminders", runId);
    const call = tool("b", 2, "mcp__avalon__avalon_defer", runId);
    const calling = { ...call, status: "running" } as OrchestrationV2TurnItem;
    const answer = text("c", 3, "Done: I'll remind you Friday at 9:00.", runId);
    const streaming = (body: string) =>
      ({ ...answer, text: body, streaming: true }) as OrchestrationV2TurnItem;
    // Repeats of a phase (a second turn update, the tool's progress, each text delta) send nothing.
    for (const event of [
      turnEvent("1"),
      turnEvent("2"),
      itemEvent(note),
      itemEvent(calling),
      itemEvent(calling),
      itemEvent(call),
      itemEvent(streaming("Done:")),
      itemEvent(streaming("Done: I'll remind")),
    ])
      yield* Queue.offer(fake.live, event);
    // The model's own note before the call is never the label: the table's words are.
    assert.deepStrictEqual(yield* Queue.takeN(updates, 4), [
      "Thinking",
      "Setting a reminder",
      "Thinking",
      "Writing a reply",
    ]);
    fake.items = [note, call, answer];
    yield* complete;
    // The reply is settled: what the wake-up does next isn't work on the owner's message.
    assert.strictEqual(yield* Queue.take(updates), null);
    // A late event after settle doesn't bring the line back.
    yield* Queue.offer(fake.live, itemEvent(calling));
    yield* Queue.offer(fake.live, turnEvent("3"));
    assert.deepStrictEqual(
      (yield* posted).map((row) => row.body),
      ["Done: I'll remind you Friday at 9:00."],
    );
    assert.deepStrictEqual(
      yield* sql`SELECT first_token_at IS NOT NULL AS "firstToken", posted_at IS NOT NULL AS posted
        FROM avalon_wakeups WHERE org_id = ${owner.orgId} AND wakeup_id = ${wakeupId} ORDER BY wakeup_id`,
      [{ firstToken: 1, posted: 1 }],
    );
    yield* bridge.end({ orgId: owner.orgId, agentId, wakeupId });
    assert.deepStrictEqual(shown(), []);
    // A wake-up's line wins over a queue line, and a queue line's relabel keeps its start.
    yield* presence.queued(owner.orgId, direct.chatId, agentId, "Catching up", 0);
    yield* presence.queued(owner.orgId, direct.chatId, agentId, "Finishing something else", 5_000);
    assert.deepStrictEqual(
      presence.lines(owner.orgId, direct.chatId).map((line) => [line.label, line.startedAt]),
      [["Finishing something else", "1970-01-01T00:00:00.000Z"]],
    );
    // A wake-up that ends before it begins drops the queue line where no message waits any more.
    yield* bridge.end({
      orgId: owner.orgId,
      agentId,
      wakeupId: AvalonWakeupId.make("never-began"),
    });
    assert.deepStrictEqual(shown(), []);
    assert.strictEqual(yield* Queue.size(updates), 3);
  }).pipe(Effect.provide(layer)),
);

const openingLine = Effect.fn("test.openingLine")(function* (
  given: NonNullable<Parameters<typeof setup>[0]["opening"]>,
) {
  const { fake, owner, services, direct } = yield* setup({ ask: "Hi", opening: given });
  const presence = Context.get(services, AvalonPresence);
  const all = yield* Context.get(services, AvalonChatHub).subscribeAll;
  const first = yield* all.pipe(
    Stream.filter((event) => event.type === "presence.updated" && event.presence != null),
    Stream.take(1),
    Stream.runDrain,
    Effect.forkScoped,
  );
  yield* Queue.offer(fake.live, turnEvent("1"));
  yield* Fiber.join(first);
  return presence.lines(owner.orgId, direct.chatId).map((line) => line.label);
});

it.effect.each([
  [{}, "Thinking"],
  [{ attachments: true }, "Looking at what you sent"],
  // A quiet bills read, from mail or a photo: nobody sent anything in this turn.
  [{ attachments: true, bills: true }, "Reading bills"],
] as const)("opens a turn given %j on %j", ([given, label]) =>
  Effect.gen(function* () {
    assert.deepStrictEqual(yield* openingLine(given), [label]);
  }).pipe(Effect.provide(layer)),
);

it.effect("holds a claimed wake-up's line from its claim, and drops it if it never begins", () =>
  Effect.gen(function* () {
    const { bridge, owner, services, direct } = yield* setup({ ask: "Hi" });
    const presence = Context.get(services, AvalonPresence);
    const shown = () => presence.lines(owner.orgId, direct.chatId).map((line) => line.wakeupId);
    const next = AvalonWakeupId.make("next");
    const other = AvalonWakeupId.make("second-wakeup");
    const otherChat = AvalonChatId.make("second-private-chat");
    const otherShown = () => presence.lines(owner.orgId, otherChat).map((line) => line.wakeupId);
    const lane = {
      chatId: direct.chatId,
      mode: "reply",
      voice: "text",
      owed: true,
      leadName: "Ada",
    } as const;
    yield* bridge.preparing({ orgId: owner.orgId, agentId, wakeupId: next, lane, startedAt: 0 });
    yield* bridge.preparing({
      orgId: owner.orgId,
      agentId,
      wakeupId: other,
      lane: { ...lane, chatId: otherChat },
      startedAt: 0,
    });
    assert.deepStrictEqual(shown(), [next]);
    assert.deepStrictEqual(otherShown(), [other]);
    yield* bridge.end({ orgId: owner.orgId, agentId, wakeupId: next });
    assert.deepStrictEqual(shown(), []);
    assert.deepStrictEqual(otherShown(), [other]);
    yield* bridge.end({ orgId: owner.orgId, agentId, wakeupId: other });
    assert.deepStrictEqual(otherShown(), []);
  }).pipe(Effect.provide(layer)),
);

const thought = (id: string, ordinal: number, runId: RunId): OrchestrationV2TurnItem => ({
  ...base(id, ordinal, runId),
  type: "reasoning",
  text: "Thinking",
  streaming: false,
});
/** The owner's message the runner steered into the running turn. */
const steered = (
  id: string,
  ordinal: number,
  wakeupId: AvalonWakeupId,
  runId: RunId,
): OrchestrationV2TurnItem => ({
  ...base(id, ordinal, runId),
  type: "user_message",
  createdBy: "system",
  creationSource: "server",
  messageId: MessageId.make(steerMessageId(wakeupId, 1)),
  inputIntent: "steer",
  text: "Sorry, I meant pears.",
  attachments: [],
});
const githubAnswer =
  "GitHub access works now: GLDRoger/t3code has one open PR (#87, the live status change), its checks are green and it waits on one review. The last Actions run on avalon passed. I cancelled the old reminder to retry GitHub, since you no longer need it. Tell me if you want me to watch #87.";

// A turn's reply is the text the lead writes, wherever it falls among its tool calls: one message
// per request, never its thinking, and never the same answer twice.
it.effect.each([
  {
    name: "the reply, a tool, then the same answer again",
    items: (runId: RunId) => [
      tool("t1", 1, "mcp__avalon__avalon_github_watch", runId),
      thought("r1", 2, runId),
      tool("t2", 3, "mcp__avalon__avalon_github_review", runId),
      thought("r2", 4, runId),
      tool("t3", 5, "mcp__avalon__avalon_cancel", runId),
      text("a", 6, githubAnswer, runId),
      tool("t5", 7, "mcp__avalon__avalon_journal", runId),
      text("b", 8, githubAnswer, runId),
    ],
    expected: [githubAnswer],
  },
  {
    name: "a short reply at the run's end is the reply, not a status note",
    items: (runId: RunId) => [
      tool("t1", 1, "mcp__avalon__avalon_defer", runId),
      text("a", 2, "Done: deferred to Fri 9:00.", runId),
    ],
    expected: ["Done: deferred to Fri 9:00."],
  },
  {
    name: "a long message, a tool, then more, as two bubbles",
    items: (runId: RunId) => [
      text("a", 1, githubAnswer, runId),
      tool("t1", 2, "mcp__avalon__avalon_github_review", runId),
      text("b", 3, "And #87 has a second approval now.", runId),
    ],
    expected: [githubAnswer, "And #87 has a second approval now."],
  },
  {
    name: "a status line, a tool, then the reply",
    items: (runId: RunId) => [
      text("a", 1, "Checking CI", runId),
      tool("t1", 2, "mcp__avalon__avalon_github_review", runId),
      text("b", 3, "CI is green on main.", runId),
    ],
    expected: ["CI is green on main."],
  },
  {
    name: "thinking, then the reply",
    items: (runId: RunId) => [
      narration(1, runId),
      tool("t1", 2, "mcp__avalon__avalon_journal", runId),
      text("a", 3, "CI is green on main.", runId),
    ],
    expected: ["CI is green on main."],
  },
  {
    name: "a message steered in after the reply gets its own bubble group, once",
    items: (runId: RunId, wakeupId: AvalonWakeupId) => [
      text("a", 1, "Apples, red and round.\n\nThere are three.", runId),
      steered("s", 2, wakeupId, runId),
      text("b", 3, "Pears, gold and sweet.\n\nThere are two.", runId),
      tool("t1", 4, "mcp__avalon__avalon_journal", runId),
      text("c", 5, "Pears, gold and sweet.\n\nThere are two.", runId),
    ],
    expected: [
      "Apples, red and round.",
      "There are three.",
      "Pears, gold and sweet.",
      "There are two.",
    ],
  },
])("a turn's reply is the text it writes, posted once ($name)", ({ items, expected }) =>
  Effect.gen(function* () {
    const { fake, runId, complete, posted, wakeupId } = yield* setup({ ask: "Try now" });
    fake.items = items(runId, wakeupId);
    yield* complete;
    assert.deepStrictEqual(
      (yield* posted).map((row) => row.body),
      expected,
    );
    assert.strictEqual(fake.rescues, 0);
  }).pipe(Effect.provide(layer)),
);

it.effect("a key event keeps the ids of every bubble from separate real reply posts", () =>
  Effect.gen(function* () {
    const { fake, runId, complete, posted, wakeupId, owner, sql, chatId } = yield* setup({
      ask: "What changed?",
    });
    yield* sql`INSERT INTO avalon_event_outside (org_id, event_id, outside_from)
      VALUES (${owner.orgId}, ${`event:${wakeupId}`}, 'coding-agent:Invented terminal')`;
    const first = "The main checks passed.";
    const last = "And the second review passed.";
    fake.items = [
      text("a", 1, first, runId),
      steered("s", 2, wakeupId, runId),
      text("b", 3, last, runId),
    ];
    yield* complete;
    assert.deepStrictEqual(
      (yield* posted).map((row) => row.body),
      [first, last],
    );
    const expected = yield* sql`SELECT message_id AS id FROM avalon_messages
      WHERE org_id = ${owner.orgId} AND chat_id = ${chatId} AND body IN (${first}, ${last}) ORDER BY seq`;
    assert.lengthOf(expected, 2);
    assert.deepStrictEqual(
      yield* sql`SELECT ids.value AS id FROM avalon_events e
      JOIN json_each(e.json, '$._keyReply') ids WHERE e.org_id = ${owner.orgId}
        AND e.event_id = ${`event:${wakeupId}`} ORDER BY ids.key`,
      expected,
    );
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "a posted reply answers what the lead had read: a restart asks again only for the rest",
  () =>
    Effect.gen(function* () {
      const { fake, runId, complete, posted, wakeupId, owner, bridge, sql, services } =
        yield* setup({
          ask: "Apples?",
        });
      yield* sql`INSERT INTO avalon_event_outside (org_id, event_id, outside_from)
        VALUES (${owner.orgId}, ${`event:${wakeupId}`}, 'coding-agent:Invented terminal'),
          (${owner.orgId}, 'pears', 'coding-agent:Invented terminal')`;
      // A second message steered in, whose answer the restart cuts off.
      yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json, received_at,
        queued_at, state, wakeup_id)
      VALUES ('pears', ${owner.orgId}, ${agentId}, 'chat.message', 'P1', '{}', 0, 0, 'claimed',
        ${wakeupId})`;
      yield* bridge.steered(owner.orgId, wakeupId, { n: 1, eventIds: ["pears"] });
      fake.items = [
        text("a", 1, "Apples, red and round.", runId),
        steered("s", 2, wakeupId, runId),
      ];
      yield* complete;
      assert.deepStrictEqual(
        (yield* posted).map((row) => row.body),
        ["Apples, red and round."],
      );
      assert.strictEqual(
        yield* Context.get(services, AvalonEventQueue.AvalonEventQueue).requeueUnfinished(
          owner.orgId,
          wakeupId,
        ),
        1,
      );
      const [reply] = yield* sql<{ id: string }>`SELECT message_id AS id
        FROM avalon_messages WHERE org_id = ${owner.orgId} AND source_wakeup_id = ${wakeupId}
          AND body = 'Apples, red and round.' ORDER BY seq`;
      assert.isDefined(reply);
      assert.deepStrictEqual(
        yield* sql`SELECT event_id AS "eventId", state,
          json_extract(json, '$._keyReply[0]') AS reply FROM avalon_events ORDER BY event_id`,
        [
          { eventId: `event:${wakeupId}`, state: "done", reply: reply?.id },
          { eventId: "pears", state: "queued", reply: null },
        ],
      );
    }).pipe(Effect.provide(layer)),
);

it.effect("a reply and its answered mark commit together: a crash between them can't re-ask", () =>
  Effect.gen(function* () {
    const { fake, runId, complete, posted, wakeupId, owner, sql, services } = yield* setup({
      ask: "Apples?",
    });
    // The process dies as the mark is written, after the reply's own insert.
    yield* sql`CREATE TRIGGER crash_at_mark BEFORE UPDATE OF replied_at ON avalon_events
      BEGIN SELECT RAISE(ABORT, 'crashed between the reply and its mark'); END`;
    fake.items = [text("a", 1, "Apples, red and round.", runId)];
    yield* complete;
    const stored = (yield* posted).some((row) => row.body === "Apples, red and round.");
    const askedAgain = yield* Context.get(
      services,
      AvalonEventQueue.AvalonEventQueue,
    ).requeueUnfinished(owner.orgId, wakeupId);
    assert.deepStrictEqual({ stored, askedAgain }, { stored: false, askedAgain: 1 });
  }).pipe(Effect.provide(layer)),
);

it.effect.each([
  {
    reply: "Here is the invoice. I've put up a card to send it.",
    after: [STORED_ID.noCard.slice(0, -1)],
  },
  { reply: "The invoice total is 59,000.", after: [] },
])(
  "a turn that fails after its reply adds a line only for a card it named ($after)",
  ({ reply, after }) =>
    Effect.gen(function* () {
      const { fake, runId, posted, wakeupId, owner, bridge, sql, projectId } = yield* setup({
        ask: "Send the invoice?",
      });
      fake.items = [text("a", 1, reply, runId)];
      yield* bridge.complete({
        orgId: owner.orgId,
        wakeupId,
        projectId,
        rootRunId: runId,
        rescue: false,
      });
      const lane = Option.getOrThrow(yield* bridge.lane({ orgId: owner.orgId, agentId, wakeupId }));
      yield* bridge.failed({ orgId: owner.orgId, wakeupId, lane, outcome: "replied" });
      assert.strictEqual(yield* endingOf(sql, wakeupId), "failed");
      assert.deepStrictEqual(
        (yield* posted).map((row) => row.body),
        [
          reply,
          ...(after.length > 0
            ? ["Ada stopped before posting the card it mentioned. Ask again for it."]
            : []),
        ],
      );
      assert.deepStrictEqual(
        (yield* sql<{ id: string }>`SELECT message_id AS id FROM avalon_messages
        WHERE author_kind = 'system' ORDER BY seq`).map((row) => row.id.split(":")[0]),
        after,
      );
    }).pipe(Effect.provide(layer)),
);

// A turn built for the owner alone streams nothing more once a teammate can read its chat.
it.effect("a teammate joining while the lead writes sees none of its text", () =>
  Effect.gen(function* () {
    const { fake, runId, complete, owner, services, chats, chatId, wakeupId, sql } = yield* setup({
      lane: "own-group",
      ask: "Plan the launch",
    });
    const hub = Context.get(services, AvalonChatHub);
    const presence = Context.get(services, AvalonPresence);
    const mate = {
      _tag: "person",
      orgId: owner.orgId,
      personId: AvalonPersonId.make("mate"),
    } as const;
    const isSentinel = (event: AvalonChatHubEvent) =>
      event.type === "message.posted" && event.message.body === "Sentinel";
    const untilSentinel = <E>(stream: Stream.Stream<AvalonChatHubEvent, E>) =>
      stream.pipe(Stream.takeUntil(isSentinel), Stream.runCollect, Effect.forkScoped);
    // One subscription each: a subscription's events go to whichever consumer takes them.
    const everything = yield* untilSentinel(yield* hub.subscribeAll);
    const toMate = yield* untilSentinel(yield* hub.subscribeForViewer(mate));
    const writing = yield* (yield* hub.subscribeAll).pipe(
      Stream.filter(
        (event) => event.type === "presence.updated" && event.presence?.state === "writing",
      ),
      Stream.take(1),
      Stream.runCollect,
      Effect.forkScoped,
    );
    const labelled = yield* (yield* hub.subscribeAll).pipe(
      Stream.filter(
        (event) =>
          event.type === "presence.updated" && event.presence?.label === "Setting a reminder",
      ),
      Stream.take(1),
      Stream.runCollect,
      Effect.forkScoped,
    );
    const answer = text("a", 1, "", runId);
    const streaming = (body: string) =>
      itemEvent({ ...answer, text: body, streaming: true } as OrchestrationV2TurnItem);
    const plan = `Invented private plan: ${"step after step, ".repeat(10)}`;
    yield* Queue.offer(fake.live, streaming(plan));
    yield* Fiber.join(writing);
    assert.deepStrictEqual((yield* presence.snapshot(owner.orgId, chatId)).drafts, []);
    const groups = Context.get(services, AvalonGroups);
    yield* groups.addMember([owner], {
      chatId,
      principal: { _tag: "person", personId: mate.personId },
    });
    assert.lengthOf(
      yield* sql`SELECT 1 FROM avalon_wakeups WHERE wakeup_id = ${wakeupId} AND aborted_at IS NOT NULL`,
      1,
    );
    yield* Queue.offer(fake.live, streaming(`${plan}with the owner's notes`));
    yield* Queue.offer(
      fake.live,
      itemEvent({ ...tool("t", 2, "mcp__avalon__avalon_defer", runId), status: "running" }),
    );
    yield* Fiber.join(labelled);
    assert.deepStrictEqual((yield* presence.snapshot(owner.orgId, chatId)).drafts, []);
    fake.items = [text("a", 1, plan, runId)];
    yield* complete;
    yield* chats.send(owner, { chatId, body: "Sentinel", clientMessageId: "sentinel" });
    assert.isFalse((yield* Fiber.join(everything)).some((event) => event.type === "draft.updated"));
    const received = yield* Fiber.join(toMate);
    assert.isFalse(received.some((event) => event.type === "draft.updated"));
    assert.isFalse(
      received.some(
        (event) => event.type === "message.posted" && event.message.author._tag === "agent",
      ),
    );
  }).pipe(Effect.provide(layer)),
);

// G01: a co-owner's chat is owner-level, so a reply with money in it posts there. Someone else
// joined: a turn that did nothing visible answers again by itself, once; one partway says so.
// After that line its message gets nothing more: a failed run, its retry or a restart.
it.effect.each([
  {
    access: "co_owner",
    before: "none",
    outcome: "completed",
    expected: ["agent:Draft INV-2 is ready: ₹40,000 + GST."],
  },
  { access: "member", before: "none", outcome: "completed", expected: [] },
  {
    access: "member",
    before: "a tool call",
    outcome: "completed",
    expected: [],
    privateExpected: [
      "system:A reply in Launch was interrupted when someone joined. Work already done stays. Send it again for an answer.",
    ],
  },
  {
    access: "member",
    before: "a tool call",
    outcome: "failed",
    expected: [],
    privateExpected: [
      "system:A reply in Launch was interrupted when someone joined. Work already done stays. Send it again for an answer.",
    ],
  },
  {
    access: "member",
    before: "a tool call",
    outcome: "restart",
    expected: [],
    privateExpected: [
      "system:A reply in Launch was interrupted when someone joined. Work already done stays. Send it again for an answer.",
    ],
  },
  {
    access: "member",
    before: "a join already",
    outcome: "completed",
    expected: [],
    privateExpected: [
      "system:Your message in Launch went unanswered because someone joined. Send it again.",
    ],
  },
  {
    access: "member",
    before: "a join already",
    outcome: "failed",
    expected: [],
    privateExpected: [
      "system:Your message in Launch went unanswered because someone joined. Send it again.",
    ],
  },
  {
    access: "member",
    before: "a join during refusal",
    outcome: "completed",
    expected: [],
    privateExpected: [
      "system:A reply in Launch was interrupted when someone joined. Work already done stays. Send it again for an answer.",
    ],
  },
  // The join through Add says it privately, and the turn it aborted says nothing more.
  {
    access: "member",
    before: "a join through Add",
    outcome: "completed",
    expected: [],
    privateExpected: [
      "system:Your message in Launch went unanswered because someone joined. Send it again.",
    ],
  },
  {
    access: "member",
    before: "a join through Add",
    outcome: "timed_out",
    expected: [],
    privateExpected: [
      "system:Your message in Launch went unanswered because someone joined. Send it again.",
    ],
  },
] as const)(
  "an owner-only reply posts where everyone reading is owner-level, never silently held ($access, $before, $outcome)",
  ({ access, before, outcome, expected, ...rest }) =>
    Effect.gen(function* () {
      const privateExpected = "privateExpected" in rest ? rest.privateExpected : [];
      const { fake, runId, complete, posted, sql, wakeupId, owner, services, chatId } =
        yield* setup({
          lane: "shared-group",
          ask: "Draft the December retainer invoice",
        });
      yield* sql`UPDATE avalon_people SET access = ${access} WHERE person_id = 'mate'`;
      yield* sql`UPDATE avalon_wakeups SET audience = 'owner_only' WHERE wakeup_id = ${wakeupId}`;
      if (before === "a tool call" || before === "a join during refusal")
        yield* sql`INSERT INTO avalon_lead_tool_calls (org_id, wakeup_id, call_key, request_hash) VALUES (${owner.orgId}, ${wakeupId}, 'item:task-1', 'fixture-hash')`;
      if (before === "a join already")
        yield* sql`UPDATE avalon_events SET json = json_set(json, '$._audienceMoved', 1) WHERE wakeup_id = ${wakeupId}`;
      const join = Effect.gen(function* () {
        yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at) VALUES ('pat', ${owner.orgId}, 'pat', 'Pat', '1970-01-01T00:00:00.000Z')`;
        yield* Context.get(services, AvalonGroups).addMember([owner], {
          chatId,
          principal: { _tag: "person", personId: AvalonPersonId.make("pat") },
        });
      }).pipe(Effect.orDie);
      fake.items = [text("a", 1, "Draft INV-2 is ready: ₹40,000 + GST.", runId)];
      if (before === "a join during refusal") {
        const didVisibleWork = AvalonEventQueue.didVisibleWork;
        // The bridge has read the abort mark and has not yet opened the notice transaction.
        using _join = vi
          .spyOn(AvalonEventQueue, "didVisibleWork")
          .mockImplementationOnce((wake) => didVisibleWork(wake).pipe(Effect.tap(() => join)));
        yield* complete;
        assert.isTrue(_join.mock.calls.length > 0);
      } else {
        if (before === "a join through Add") yield* join;
        yield* complete;
      }
      assert.deepStrictEqual(
        (yield* posted).map((row) => `${row.authorKind}:${row.body}`),
        [...expected],
      );
      if (privateExpected.length > 0) {
        const privatePosted = yield* sql<{ authorKind: string; body: string }>`
          SELECT m.author_kind AS "authorKind", m.body FROM avalon_messages m
          JOIN avalon_chats c ON c.org_id = m.org_id AND c.chat_id = m.chat_id
          WHERE m.org_id = ${owner.orgId} AND c.kind = 'direct' AND m.author_kind = 'system'
          ORDER BY m.seq`;
        assert.deepStrictEqual(
          privatePosted.map((row) => `${row.authorKind}:${row.body}`),
          [...privateExpected],
        );
      }
      const requeued = access === "member" && before === "none";
      const queue = Context.get(services, AvalonEventQueue.AvalonEventQueue);
      if (outcome === "restart")
        assert.strictEqual(yield* queue.requeueUnfinished(owner.orgId, wakeupId), 0);
      else {
        const finished = yield* queue.finish({
          orgId: owner.orgId,
          wakeupId,
          status: outcome,
          ...(outcome === "timed_out" ? { final: true } : {}),
        });
        if (outcome === "timed_out") {
          assert.deepInclude(finished, { stranded: 0, failedEventIds: [] });
          assert.deepStrictEqual(
            (yield* posted).map((row) => `${row.authorKind}:${row.body}`),
            [...expected],
          );
        }
        // Nothing stranded or retried: no "stopped partway", no fresh answer.
        if (outcome === "failed") assert.deepInclude(finished, { stranded: 0, retried: 0 });
      }
      assert.deepStrictEqual(
        yield* sql`SELECT state, attempts, wakeup_id AS "wakeupId", json_extract(json, '$._audienceMoved') AS moved
          FROM avalon_events WHERE org_id = ${owner.orgId} ORDER BY event_id`,
        [
          requeued
            ? { state: "queued", attempts: 0, wakeupId: null, moved: 1 }
            : {
                state:
                  before === "a join through Add" || before === "a join during refusal"
                    ? "expired"
                    : "done",
                attempts: 0,
                wakeupId,
                moved: before === "a join already" ? 1 : null,
              },
        ],
      );
    }).pipe(Effect.provide(layer)),
);

// Review of cc5b670e33: a shared turn read the group from its latest join; a later one aborts it.
it.effect(
  "someone joining a shared group while the lead writes sees none of it, and the turn is aborted",
  () =>
    Effect.gen(function* () {
      const { fake, runId, complete, owner, services, chatId, wakeupId, sql } = yield* setup({
        lane: "shared-group",
        ask: "Plan the launch",
      });
      yield* sql`UPDATE avalon_wakeups SET audience = 'shared' WHERE wakeup_id = ${wakeupId}`;
      const hub = Context.get(services, AvalonChatHub);
      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at) VALUES ('pat', ${owner.orgId}, 'pat', 'Pat', '1970-01-01T00:00:00.000Z')`;
      const pat = {
        _tag: "person",
        orgId: owner.orgId,
        personId: AvalonPersonId.make("pat"),
      } as const;
      const toPat = yield* (yield* hub.subscribeForViewer(pat)).pipe(
        Stream.takeUntil(
          (event) => event.type === "message.posted" && event.message.body === "Sentinel",
        ),
        Stream.runCollect,
        Effect.forkScoped,
      );
      const writing = yield* (yield* hub.subscribeAll).pipe(
        Stream.filter(
          (event) => event.type === "presence.updated" && event.presence?.state === "writing",
        ),
        Stream.take(1),
        Stream.runCollect,
        Effect.forkScoped,
      );
      const labelled = yield* (yield* hub.subscribeAll).pipe(
        Stream.filter(
          (event) =>
            event.type === "presence.updated" && event.presence?.label === "Setting a reminder",
        ),
        Stream.take(1),
        Stream.runCollect,
        Effect.forkScoped,
      );
      const streaming = (body: string) =>
        itemEvent({
          ...text("a", 1, "", runId),
          text: body,
          streaming: true,
        } as OrchestrationV2TurnItem);
      const plan = `Invented launch plan: ${"step after step, ".repeat(10)}`;
      yield* Queue.offer(fake.live, streaming(plan));
      yield* Fiber.join(writing);
      yield* Context.get(services, AvalonGroups).addMember([owner], {
        chatId,
        principal: { _tag: "person", personId: pat.personId },
      });
      assert.lengthOf(
        yield* sql`SELECT 1 FROM avalon_wakeups WHERE wakeup_id = ${wakeupId} AND aborted_at IS NOT NULL`,
        1,
      );
      yield* Queue.offer(fake.live, streaming(`${plan}and what was said before Pat came`));
      yield* Queue.offer(
        fake.live,
        itemEvent({ ...tool("t", 2, "mcp__avalon__avalon_defer", runId), status: "running" }),
      );
      yield* Fiber.join(labelled);
      fake.items = [text("a", 1, plan, runId)];
      yield* complete;
      yield* Context.get(services, AvalonChatService).send(owner, {
        chatId,
        body: "Sentinel",
        clientMessageId: "sentinel",
      });
      const received = yield* Fiber.join(toPat);
      assert.isFalse(received.some((event) => event.type === "draft.updated"));
      assert.isFalse(
        received.some(
          (event) => event.type === "message.posted" && event.message.author._tag === "agent",
        ),
      );
    }).pipe(Effect.provide(layer)),
);

it.effect("keeps a run that couldn't sign in out of the chat, and says so once per burst", () =>
  Effect.gen(function* () {
    const { fake, runId, bridge, owner, wakeupId, posted, chats, chatId, projectId, sql } =
      yield* setup({ ask: "Is CI green?" });
    fake.items = [
      text("a", 1, "Not logged in · Please run /login", runId),
      failure("e", 2, "authentication_failed", runId),
    ];
    yield* bridge.complete({
      orgId: owner.orgId,
      wakeupId,
      projectId,
      rootRunId: runId,
      rescue: false,
    });
    const lane = {
      chatId,
      mode: "reply" as const,
      voice: "text" as const,
      owed: true,
      leadName: "Ada",
    };
    const fail = (id: AvalonWakeupId) =>
      bridge.failed({ orgId: owner.orgId, wakeupId: id, lane, outcome: "signin" });
    const retry = () =>
      startAgentWakeup({ orgId: owner.orgId, agentId, threadId }).pipe(
        Effect.map((id) => AvalonWakeupId.make(id)),
      );
    yield* fail(wakeupId);
    yield* fail(yield* retry());
    const line =
      "Ada couldn't start: its AI account is signed out. Avalon Flow is keeping this and will run it as soon as it can.";
    assert.deepStrictEqual(
      (yield* posted).map((row) => [row.body, row.authorKind]),
      [[line, "system"]],
    );
    yield* chats.send(owner, { chatId, body: "Still there?", clientMessageId: "again" });
    yield* fail(yield* retry());
    assert.deepStrictEqual(
      (yield* posted).map((row) => row.body),
      [line, line],
    );
    // QA Q3: a model the provider doesn't know names the fix too.
    yield* chats.send(owner, { chatId, body: "And now?", clientMessageId: "model" });
    yield* bridge.failed({ orgId: owner.orgId, wakeupId: yield* retry(), lane, outcome: "model" });
    assert.strictEqual(
      (yield* posted).at(-1)?.body,
      "Ada couldn't start: its AI account doesn't offer the model it's set to use. Avalon Flow is keeping this and will run it as soon as it can.",
    );
    yield* chats.send(owner, { chatId, body: "Hello?", clientMessageId: "program" });
    yield* bridge.failed({
      orgId: owner.orgId,
      wakeupId: yield* retry(),
      lane,
      outcome: "program",
    });
    assert.strictEqual(
      (yield* posted).at(-1)?.body,
      "Ada couldn't start: Avalon Flow couldn't run its AI program. Avalon Flow is keeping this and will run it as soon as it can.",
    );
    // A retry says so once; the next retry before anyone writes adds nothing. Before the long
    // wait it says when, from the wait the queue sets.
    yield* chats.send(owner, { chatId, body: "Again?", clientMessageId: "retry" });
    const before = (yield* posted).length;
    for (const outcome of ["retrying", "retrying", "retrying_later"] as const)
      yield* bridge.failed({
        orgId: owner.orgId,
        wakeupId: yield* retry(),
        lane,
        outcome,
        cause: "unreachable",
      });
    assert.deepStrictEqual(
      (yield* posted).slice(before).map((row) => row.body),
      [
        "Ada couldn't start: Avalon Flow couldn't reach the AI provider. Trying again in a moment.",
        "Ada couldn't start: Avalon Flow couldn't reach the AI provider. Trying once more in about 15 minutes.",
      ],
    );
    // Held for a cause the owner fixes: said once, why, and that the request waits.
    yield* chats.send(owner, { chatId, body: "Disk?", clientMessageId: "held" });
    yield* bridge.failed({
      orgId: owner.orgId,
      wakeupId: yield* retry(),
      lane,
      outcome: "held",
      cause: "space",
    });
    assert.strictEqual(
      (yield* posted).at(-1)?.body,
      "Ada couldn't start: Avalon Flow's computer ran out of space. Avalon Flow is keeping this and will run it as soon as it can.",
    );
    // Shown in the chat, never pushed: the owner's one notice for the cause is what rings.
    assert.deepStrictEqual(
      yield* sql<{ silent: number }>`SELECT DISTINCT silent FROM avalon_messages
        WHERE message_id LIKE ${`${STORED_ID.setup}%`} OR message_id LIKE ${`${STORED_ID.retrying}%`}`,
      [{ silent: 1 }],
    );
  }).pipe(Effect.provide(layer)),
);

it.effect("settles only the failure notices whose request ran again", () =>
  Effect.gen(function* () {
    const { bridge, owner, wakeupId, posted, chatId, sql } = yield* setup({
      ask: "Draft the Tidewater Freight quote.",
      leadName: "Chief of staff",
    });
    const { orgId } = owner;
    const lane = {
      chatId,
      mode: "reply" as const,
      voice: "text" as const,
      owed: true,
      leadName: "Chief of staff",
    };
    yield* bridge.failed({ orgId, wakeupId, lane, outcome: "retrying", cause: "unknown" });
    const original = "Chief of staff couldn't start.";
    const snapshot = (yield* posted).map((row) => row.body);
    assert.deepStrictEqual(snapshot, [`${original} Trying again in a moment.`]);
    const unrelated = AvalonWakeupId.make("unrelated");
    yield* sql`INSERT INTO avalon_wakeups (org_id, wakeup_id, agent_id, model, started_at, status,
      event_ids) VALUES (${orgId}, ${unrelated}, ${agentId}, 'test', 1, 'completed', '[]')`;
    yield* bridge.end({ orgId, agentId, wakeupId: unrelated });
    assert.deepStrictEqual(
      (yield* posted).map((row) => row.body),
      snapshot,
    );
    const later = AvalonWakeupId.make("long-wait");
    const recovered = AvalonWakeupId.make("recovered");
    yield* sql`UPDATE avalon_wakeups SET status = 'failed' WHERE wakeup_id = ${wakeupId}`;
    yield* sql`INSERT INTO avalon_wakeups (org_id, wakeup_id, agent_id, model, started_at, status,
      event_ids) SELECT org_id, ${later}, agent_id, model, started_at + 2, 'failed', event_ids
      FROM avalon_wakeups WHERE org_id = ${orgId} AND wakeup_id = ${wakeupId}`;
    yield* bridge.failed({
      orgId,
      wakeupId: later,
      lane,
      outcome: "retrying_later",
      cause: "unknown",
    });
    assert.deepStrictEqual(
      (yield* posted).map((row) => row.body),
      [`${original} Trying once more in about 15 minutes.`],
    );
    yield* sql`INSERT INTO avalon_wakeups (org_id, wakeup_id, agent_id, model, started_at, status,
      event_ids) SELECT org_id, ${recovered}, agent_id, model, started_at + 3, 'completed', event_ids
      FROM avalon_wakeups WHERE org_id = ${orgId} AND wakeup_id = ${wakeupId}`;
    yield* sql`UPDATE avalon_events SET state = 'done', attempts = 2, wakeup_id = ${recovered}
      WHERE org_id = ${orgId} AND wakeup_id = ${wakeupId}`;
    yield* bridge.end({ orgId, agentId, wakeupId: recovered });
    assert.deepStrictEqual(
      (yield* posted).map((row) => row.body),
      [`${original} Tried again and it worked.`],
    );
  }).pipe(Effect.provide(layer)),
);

it.effect("keeps one posted failure line when the same request exhausts retries", () =>
  Effect.gen(function* () {
    const { bridge, owner, chatId, wakeupId, sql } = yield* setup({
      ask: "Is the delivery booked?",
    });
    const { orgId } = owner;
    const lane = { chatId, mode: "reply", voice: "text", owed: true, leadName: "Ada" } as const;
    const attempt = (label: string) =>
      sql`INSERT INTO avalon_wakeups (org_id, wakeup_id, agent_id, model, started_at, status, event_ids)
          SELECT org_id, ${label}, agent_id, model, started_at + 1, 'failed', event_ids
          FROM avalon_wakeups WHERE org_id = ${orgId} AND wakeup_id = ${wakeupId}`;
    yield* attempt("later");
    yield* attempt("terminal");
    yield* attempt("terminal-replay");
    for (const [id, outcome, advance] of [
      [wakeupId, "retrying", "0 seconds"],
      ["later", "retrying_later", "3 minutes"],
      ["terminal", "gave_up", "15 minutes"],
      ["terminal-replay", "gave_up", "0 seconds"],
    ] as const) {
      yield* TestClock.adjust(advance);
      yield* bridge.failed({
        orgId,
        lane,
        wakeupId: AvalonWakeupId.make(id),
        outcome,
        cause: "unreachable",
      });
    }
    assert.deepStrictEqual(
      yield* sql`SELECT body FROM avalon_messages WHERE org_id = ${orgId} AND chat_id = ${chatId}
        AND author_kind = 'system' AND status = 'posted' ORDER BY seq`,
      [
        {
          body: "Ada couldn't start: Avalon Flow couldn't reach the AI provider. It won't try again on its own.",
        },
      ],
    );

    const recovered = AvalonWakeupId.make("recovered");
    yield* sql`INSERT INTO avalon_wakeups (org_id, wakeup_id, agent_id, model, started_at, status, event_ids)
      SELECT org_id, ${recovered}, agent_id, model, started_at + 2, 'completed', event_ids
      FROM avalon_wakeups WHERE org_id = ${orgId} AND wakeup_id = ${wakeupId}`;
    yield* sql`UPDATE avalon_events SET state = 'done', attempts = 4, wakeup_id = ${recovered}
      WHERE org_id = ${orgId} AND wakeup_id = ${wakeupId}`;
    yield* bridge.end({ orgId, agentId, wakeupId: recovered });
    assert.deepStrictEqual(
      yield* sql`SELECT status FROM avalon_messages WHERE org_id = ${orgId} AND chat_id = ${chatId}
        AND message_id LIKE ${`${STORED_ID.failed}subject:%`}`,
      [{ status: "dismissed" }],
    );
  }).pipe(Effect.provide(layer)),
);

const failedAsk = Effect.fn("test.failedAsk")(function* () {
  const ctx = yield* setup({ lane: "shared-group", ask: "Check the sample report" });
  const { bridge, owner, chatId, wakeupId, sql, services } = ctx;
  const { orgId } = owner;
  const queue = Context.get(services, AvalonEventQueue.AvalonEventQueue);
  const lane = { chatId, leadName: "Lead", mode: "reply", voice: "text", owed: true } as const;
  const ending = yield* queue.finish({ orgId, wakeupId, status: "failed", final: true });
  yield* bridge.failed({ orgId, wakeupId, lane, outcome: "gave_up" });
  const events = sql<{ event_id: string; state: string }>`SELECT event_id, state FROM avalon_events
    WHERE org_id = ${orgId} ORDER BY received_at, event_id`;
  const notice = sql<{ status: string }>`SELECT status FROM avalon_messages
    WHERE org_id = ${orgId} AND chat_id = ${chatId} AND message_id LIKE ${`${STORED_ID.failed}subject:%`}`;
  return { ...ctx, eventId: ending.failedEventIds[0]!, events, notice };
});

it.effect(
  "a bare try again right under a failed reply is its Retry: that request runs again, and no new ask wakes anyone",
  () =>
    Effect.gen(function* () {
      const { chats, owner, chatId, eventId, events, notice } = yield* failedAsk();
      yield* chats.send(owner, { chatId, body: "Try again please!", clientMessageId: "again" });
      assert.deepStrictEqual(yield* events, [{ event_id: eventId, state: "queued" }]);
      assert.deepStrictEqual(yield* notice, [{ status: "dismissed" }]);
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "a try again that is not right under the failure, or not the asker's, is ordinary words",
  () =>
    Effect.gen(function* () {
      const { chats, owner, chatId, eventId, events, notice } = yield* failedAsk();
      const mate = {
        _tag: "person",
        orgId: owner.orgId,
        personId: AvalonPersonId.make("mate"),
      } as const;
      // Someone else's "try again" is their own ask; after it, the owner's is too: the failure
      // is no longer the last thing said.
      yield* chats.send(mate, { chatId, body: "Try again", clientMessageId: "mate-again" });
      yield* chats.send(owner, { chatId, body: "try again", clientMessageId: "again" });
      const all = yield* events;
      assert.lengthOf(all, 3);
      assert.deepStrictEqual(all[0], { event_id: eventId, state: "failed" });
      assert.deepStrictEqual(yield* notice, [{ status: "posted" }]);
    }).pipe(Effect.provide(layer)),
);

it.effect.each([
  ["a coding agent's key sent", "key:session-1:request-1"],
  ["a take-private copy", "private:elsewhere-1"],
] as const)("a try again %s is never the person asking to retry", ([, clientMessageId]) =>
  Effect.gen(function* () {
    const { chats, owner, chatId, eventId, events, notice, sql } = yield* failedAsk();
    yield* chats.send(owner, { chatId, body: "try again", clientMessageId });
    assert.deepStrictEqual(
      yield* sql`SELECT client_message_id FROM avalon_messages WHERE body = 'try again'`,
      [{ client_message_id: `send:${clientMessageId}` }],
    );
    const all = yield* events;
    assert.deepStrictEqual(all[0], { event_id: eventId, state: "failed" });
    assert.deepStrictEqual(yield* notice, [{ status: "posted" }]);
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "a bare try again in the chat holding an open outage card runs the turns it holds, not this chat's agent",
  () =>
    Effect.gen(function* () {
      const { chats, owner, chatId, wakeupId, sql, services } = yield* setup({
        lane: "own-group",
        ask: "Check the sample report",
      });
      const { orgId } = owner;
      const queue = Context.get(services, AvalonEventQueue.AvalonEventQueue);
      const repo = Context.get(services, AvalonChatRepository);
      const ending = yield* queue.finish({ orgId, wakeupId, status: "failed", final: true });
      const [eventId] = ending.failedEventIds;
      const troubleId = "trouble-unreachable-1";
      yield* chats.notice({
        messageId: AvalonMessageId.make(troubleId),
        orgId,
        chatId,
        audience: "chat",
        body: "Avalon Flow couldn't reach the AI provider, so Lead couldn't work.",
      });
      yield* repo.insertWidget({
        orgId,
        chatId,
        messageId: AvalonMessageId.make(troubleId),
        widgetId: AvalonWidgetId.make(troubleId),
        widgetClass: "native",
        type: "host_trouble",
        state: { cause: "unreachable", agents: [], count: 1, openedAt: "1970-01-01T00:00:00.000Z" },
        source: null,
        feed: null,
        awaiting: [],
        pinnedAt: null,
        closedAt: null,
        updatedAt: "1970-01-01T00:00:00.000Z",
        audience: "owner",
      });
      yield* sql`UPDATE avalon_events SET held_by = ${troubleId} WHERE event_id = ${eventId!}`;
      yield* chats.send(owner, { chatId, body: "try again", clientMessageId: "again" });
      assert.deepStrictEqual(
        yield* sql`SELECT event_id, state FROM avalon_events WHERE org_id = ${orgId}`,
        [{ event_id: eventId, state: "queued" }],
      );
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "retries one original event for racing screens and reopens only that notice on failure",
  () =>
    Effect.gen(function* () {
      const { bridge, chats, owner, chatId, wakeupId, sql, services } = yield* setup({
        lane: "shared-group",
        ask: "Check the sample report",
      });
      const { orgId } = owner;
      const mate = { _tag: "person", orgId, personId: AvalonPersonId.make("mate") } as const;
      const queue = Context.get(services, AvalonEventQueue.AvalonEventQueue);
      const lane = { chatId, leadName: "Lead", mode: "reply", voice: "text", owed: true } as const;
      const giveUp = Effect.fnUntraced(function* (wakeupId: AvalonWakeupId) {
        const ending = yield* queue.finish({ orgId, wakeupId, status: "failed", final: true });
        assert.lengthOf(ending.failedEventIds, 1);
        yield* bridge.failed({ orgId, wakeupId, lane, outcome: "gave_up" });
        return ending.failedEventIds[0];
      });
      const eventId = yield* giveUp(wakeupId);
      const read = (who: PersonIdentity, cursor?: { lastSeq: number; lastChangeSeq: number }) =>
        chats
          .subscribe(who, {
            chatId,
            ...(cursor === undefined
              ? {}
              : {
                  afterSeq: cursor.lastSeq,
                  afterChangeSeq: cursor.lastChangeSeq,
                }),
          })
          .pipe(Stream.runHead, Effect.map(Option.getOrThrow));
      const backlog = yield* read(mate);
      if (backlog._tag !== "backlog" || backlog.lastChangeSeq === undefined)
        return assert.fail("Expected the existing chat history and its change cursor");
      const notice = backlog.messages.find((m) => m.sourceWakeupId === wakeupId);
      if (notice === undefined)
        return assert.fail("The give-up line did not identify its failed wake");
      const retry = { chatId, noticeId: notice.messageId, wakeupId };
      const events = sql`SELECT event_id, state FROM avalon_events WHERE org_id = ${orgId}`;

      // A member who can read but cannot send cannot retry, even with the correct notice identity.
      yield* sql`UPDATE avalon_chat_members SET role = 'guest' WHERE chat_id = ${chatId}
      AND person_id = ${mate.personId}`;
      const denied = yield* chats.retryReply(mate, retry).pipe(Effect.flip);
      assert.include(denied, { reason: "not_allowed" });
      yield* sql`UPDATE avalon_chat_members SET role = 'member' WHERE chat_id = ${chatId}
      AND person_id = ${mate.personId}`;
      assert.deepStrictEqual(yield* events, [{ event_id: eventId, state: "failed" }]);

      const seeing = yield* Deferred.make<void>();
      const sentinelId = AvalonMessageId.make("stream-checkpoint");
      const live = yield* chats.subscribe(mate, { chatId }).pipe(
        Stream.tap((event) =>
          event._tag === "backlog" ? Deferred.succeed(seeing, undefined) : Effect.void,
        ),
        Stream.takeUntil(
          (event) => event._tag === "message" && event.message.messageId === sentinelId,
        ),
        Stream.runCollect,
        Effect.forkScoped,
      );
      yield* Deferred.await(seeing);
      // Two independent callers race; a sequential double tap joins the same retry too.
      yield* Effect.all([chats.retryReply(mate, retry), chats.retryReply(owner, retry)], {
        concurrency: 2,
      });
      yield* chats.retryReply(owner, retry);
      assert.deepStrictEqual(yield* events, [{ event_id: eventId, state: "queued" }]);
      yield* chats.notice({
        messageId: sentinelId,
        orgId,
        chatId,
        audience: "chat",
        body: "Checkpoint",
      });
      const removal = (yield* Fiber.join(live)).find(
        (event) => event._tag === "message" && event.message.messageId === notice.messageId,
      );
      assert.include(removal?._tag === "message" ? removal.message : {}, {
        messageId: notice.messageId,
        status: "dismissed",
        body: "",
      });
      // A live notice may sit beyond the contiguous seq when an internal row leaves a gap.
      const cursor = { lastSeq: notice.seq - 1, lastChangeSeq: backlog.lastChangeSeq };
      const resumed = yield* read(mate, cursor);
      assert.include(
        resumed._tag === "backlog"
          ? resumed.messages.find((m) => m.messageId === notice.messageId)
          : {},
        {
          messageId: notice.messageId,
          status: "dismissed",
          body: "",
        },
      );
      yield* sql`UPDATE avalon_chat_members SET joined_seq = ${notice.seq + 1}
        WHERE chat_id = ${chatId} AND person_id = ${mate.personId}`;
      const late = yield* read(mate, cursor);
      assert.isFalse(
        late._tag === "backlog" && late.messages.some((m) => m.messageId === notice.messageId),
      );
      yield* sql`UPDATE avalon_chat_members SET joined_seq = 1 WHERE chat_id = ${chatId}
        AND person_id = ${mate.personId}`;
      const fresh = yield* read(owner);
      assert.isFalse(
        fresh._tag === "backlog" && fresh.messages.some((m) => m.messageId === notice.messageId),
      );

      const manualWakeup = AvalonWakeupId.make("manual");
      yield* TestClock.adjust("2 seconds");
      const claim = yield* queue.claim({ orgId, agentId, wakeupId: manualWakeup, model: "test" });
      assert.deepStrictEqual(
        claim.map((e) => e.eventId),
        [eventId],
      );
      assert.equal(yield* giveUp(manualWakeup), eventId);
      const retryLines = yield* sql`SELECT message_id, status, source_wakeup_id FROM avalon_messages
      WHERE org_id = ${orgId} AND chat_id = ${chatId} AND message_id LIKE ${`${STORED_ID.failed}%`}`;
      assert.deepStrictEqual(retryLines, [
        {
          message_id: notice.messageId,
          status: "posted",
          source_wakeup_id: manualWakeup,
        },
      ]);
      assert.include(yield* chats.retryReply(owner, retry).pipe(Effect.flip), {
        reason: "invalid_state",
      });

      // Old failed requests can still be retried without an arbitrary age cutoff.
      yield* TestClock.adjust("8 days");
      yield* chats.retryReply(owner, { ...retry, wakeupId: manualWakeup });
      assert.deepStrictEqual(yield* events, [{ event_id: eventId, state: "queued" }]);
      assert.deepStrictEqual(
        yield* sql`SELECT COUNT(*) AS count FROM avalon_messages
      WHERE org_id = ${orgId} AND chat_id = ${chatId} AND author_kind = 'human'`,
        [{ count: 1 }],
      );
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "allows the owner to retry a failed request whose sender was later demoted or muted",
  () =>
    Effect.gen(function* () {
      const { bridge, chats, owner, chatId, sql, services } = yield* setup({
        lane: "shared-group",
      });
      const { orgId } = owner;
      const mate = { _tag: "person", orgId, personId: AvalonPersonId.make("mate") } as const;
      const queue = Context.get(services, AvalonEventQueue.AvalonEventQueue);
      const lane = { chatId, leadName: "Lead", mode: "reply", voice: "text", owed: true } as const;
      const asked = yield* chats.send(mate, {
        chatId,
        body: "Check the teammate ask",
        clientMessageId: "mate-ask",
      });
      const wakeupId = AvalonWakeupId.make(
        yield* startAgentWakeup({
          orgId,
          agentId,
          threadId,
          message: asked,
        }),
      );
      const ending = yield* queue.finish({ orgId, wakeupId, status: "failed", final: true });
      assert.lengthOf(ending.failedEventIds, 1);
      const [eventId] = ending.failedEventIds;
      yield* bridge.failed({ orgId, wakeupId, lane, outcome: "gave_up" });

      const backlog = yield* chats
        .subscribe(owner, { chatId })
        .pipe(Stream.runHead, Effect.map(Option.getOrThrow));
      if (backlog._tag !== "backlog") return assert.fail("Expected chat backlog");
      const notice = backlog.messages.find((m) => m.sourceWakeupId === wakeupId);
      if (notice === undefined)
        return assert.fail("The give-up line did not identify its failed wake");
      const retry = { chatId, noticeId: notice.messageId, wakeupId };

      // Demote and mute the original sender: they can no longer retry, but the owner still can.
      yield* sql`UPDATE avalon_chat_members SET role = 'guest', muted_until = '9999-12-31T00:00:00.000Z'
        WHERE chat_id = ${chatId} AND person_id = ${mate.personId}`;
      assert.include(yield* chats.retryReply(mate, retry).pipe(Effect.flip), {
        reason: "not_allowed",
      });
      yield* chats.retryReply(owner, retry);
      assert.deepStrictEqual(
        yield* sql`SELECT event_id, state FROM avalon_events WHERE org_id = ${orgId} AND event_id = ${eventId}`,
        [{ event_id: eventId, state: "queued" }],
      );
    }).pipe(Effect.provide(layer)),
);

it.effect.each([
  'API Error: 502 {"error":"fixture_gateway_unavailable"}',
  "API Error: 502 Bad Gateway",
  "API Error: 529 Overloaded",
  "API Error: 503",
])("does not post a provider diagnostic received without a failure item: %s", (diagnostic) =>
  Effect.gen(function* () {
    const { fake, runId, complete, posted } = yield* setup({
      ask: "Can you check the loading slot?",
    });
    fake.items = [text("diagnostic", 1, diagnostic, runId)];
    yield* complete;
    assert.deepStrictEqual(
      (yield* posted).map((row) => row.body),
      ["Ada didn't reply."],
    );
  }).pipe(Effect.provide(layer)),
);

const errorExplanation =
  "API Error: 401 means the dashboard rejected the upload because its session expired.";

it.effect.each([
  ["one line", errorExplanation],
  ["after a status phrase", "API Error: 401 Unauthorized means your session expired."],
  [
    "multiple lines",
    [
      errorExplanation,
      "Sign in again in Settings and return to the draft. The draft remains saved on the device, so you can retry the upload without losing what you entered.",
    ].join("\n\n"),
  ],
] as const)(
  "posts a real answer that begins with an API error explanation (%s)",
  ([_kind, answer]) =>
    Effect.gen(function* () {
      const { fake, runId, complete, posted } = yield* setup({
        ask: "Why did my dashboard reject its upload?",
      });
      fake.items = [text("answer", 1, answer, runId)];
      yield* complete;
      assert.strictEqual((yield* posted).map((row) => row.body).join("\n\n"), answer);
    }).pipe(Effect.provide(layer)),
);

it.effect.each([
  { code: "api_error_529", diagnostic: "API Error: 529 Overloaded" },
  { code: "api_error_503", diagnostic: "503 Service Unavailable: the provider is offline." },
  {
    code: "authentication_failed",
    diagnostic: "Authentication failed.\n\nThe provider rejected the account's session.",
    live: true,
  },
  {
    code: "authentication_failed",
    diagnostic:
      "Your apiKeyHelper script is failing · This usually means you need to re-authenticate with your provider · Run /status to see the script's error output",
    detail: "Sign in to use this provider.",
    reply: "The payment is ready for your review.",
  },
])(
  "keeps provider errors out of the chat and settles events only for a real reply ($code, $reply)",
  ({ code, diagnostic, detail, live, reply }) =>
    Effect.gen(function* () {
      const { fake, runId, bridge, owner, wakeupId, posted, projectId, services, sql } =
        yield* setup({ event: checkInEvent("checkin-afternoon") });
      const finalText = text("error-text", 2, diagnostic, runId);
      fake.items = [
        ...(reply === undefined ? [] : [text("reply", 1, reply, runId)]),
        finalText,
        failure("e", 3, code, runId, detail ?? diagnostic),
      ];
      if (live === true) {
        const all = yield* Context.get(services, AvalonChatHub).subscribeAll;
        const sawFinalText = yield* all.pipe(
          Stream.filter(
            (event) => event.type === "presence.updated" && event.presence?.state === "thinking",
          ),
          Stream.take(1),
          Stream.runDrain,
          Effect.forkScoped,
        );
        yield* Queue.offer(fake.live, itemEvent(finalText));
        yield* Queue.offer(fake.live, turnEvent("after-error-text"));
        yield* Fiber.join(sawFinalText);
      }
      yield* bridge.complete({
        orgId: owner.orgId,
        wakeupId,
        projectId,
        rootRunId: runId,
        rescue: false,
      });
      const finished = yield* Context.get(services, AvalonEventQueue.AvalonEventQueue).finish({
        orgId: owner.orgId,
        wakeupId,
        status: "failed",
        ...(code === "authentication_failed" ? { holdUntil: 60_000 } : {}),
      });
      assert.deepStrictEqual(
        (yield* posted).map((row) => row.body),
        reply === undefined ? [] : [reply],
      );
      assert.include(finished, {
        replied: reply === undefined ? 0 : 1,
        retried: reply === undefined ? 1 : 0,
      });
      assert.deepStrictEqual(
        yield* sql`SELECT state, replied_at IS NOT NULL AS replied
          FROM avalon_events WHERE org_id = ${owner.orgId} ORDER BY event_id`,
        [reply === undefined ? { state: "queued", replied: 0 } : { state: "done", replied: 1 }],
      );
    }).pipe(Effect.provide(layer)),
);

it.effect.each([
  {
    told: true,
    line: "Ada is unavailable right now. Avalon Flow has told the owner, and will run this as soon as it can.",
  },
  {
    told: false,
    line: "Ada is unavailable right now. Avalon Flow will run this as soon as it can.",
  },
])(
  "tells a shared chat only that the lead is unavailable, and that the owner knows only if told (told $told)",
  ({ told, line }) =>
    Effect.gen(function* () {
      const { bridge, owner, wakeupId, posted, chatId } = yield* setup({
        ask: "Who owns launch?",
        lane: "shared-group",
      });
      yield* bridge.failed({
        orgId: owner.orgId,
        wakeupId,
        lane: { chatId, mode: "reply", voice: "text", owed: true, leadName: "Ada" },
        outcome: "access",
        told,
      });
      assert.deepStrictEqual(
        (yield* posted).map((row) => row.body),
        [line],
      );
    }).pipe(Effect.provide(layer)),
);

it.effect("a turn that stopped partway says how to go on, as Avalon Flow won't repeat it", () =>
  Effect.gen(function* () {
    const { bridge, owner, wakeupId, sql, chatId } = yield* setup({ ask: "Rates for Tidewater?" });
    const lane = {
      chatId,
      mode: "reply" as const,
      voice: "text" as const,
      owed: true,
      leadName: "Ada",
    };
    yield* bridge.failed({ orgId: owner.orgId, wakeupId, lane, outcome: "partway" });
    assert.deepStrictEqual(
      yield* sql`SELECT body FROM avalon_messages
        WHERE org_id = ${owner.orgId} AND author_kind = 'system'`,
      [{ body: "Ada stopped partway. Send a message to have it carry on." }],
    );
  }).pipe(Effect.provide(layer)),
);

it.effect("a turn that ignored Stop tells its chat once that it was stopped, with Retry", () =>
  Effect.gen(function* () {
    const { bridge, owner, wakeupId, sql, chatId } = yield* setup({ ask: "Rates for Tidewater?" });
    const lane = {
      chatId,
      mode: "reply" as const,
      voice: "text" as const,
      owed: true,
      leadName: "Ada",
    };
    yield* bridge.failed({ orgId: owner.orgId, wakeupId, lane, outcome: "stopped" });
    yield* bridge.failed({ orgId: owner.orgId, wakeupId, lane, outcome: "stopped" });
    assert.deepStrictEqual(
      yield* sql`SELECT message_id AS "messageId", body FROM avalon_messages
        WHERE org_id = ${owner.orgId} AND author_kind = 'system' ORDER BY seq`,
      [
        {
          messageId: `${STORED_ID.failed}${wakeupId}`,
          body: "Ada took too long and was stopped. Nothing it hadn't finished was sent. Ask again to start fresh.",
        },
      ],
    );
  }).pipe(Effect.provide(layer)),
);

it.effect.each([false, true])(
  "an L0 lead answers in a group a teammate runs, as in their own chat; kept from them, nothing (%s)",
  (kept) =>
    Effect.gen(function* () {
      const { fake, runId, complete, posted, sql, owner } = yield* setup({
        level: "L0",
        lane: "group",
        ask: "Team, status?",
      });
      if (kept)
        yield* sql`INSERT INTO avalon_reach_limits (limit_id, org_id, one_kind, one_id, other_kind,
          other_id, set_by_person_id, set_at)
        VALUES ('limit', ${owner.orgId}, 'agent', ${agentId}, 'person', 'other', ${owner.personId}, 0)`;
      fake.items = [text("a", 1, "Two PRs are waiting on review.", runId)];
      yield* complete;
      assert.deepStrictEqual(
        (yield* posted).map((row) => row.body),
        kept ? [] : ["Two PRs are waiting on review."],
      );
      if (!kept) return;
      assert.deepStrictEqual(
        yield* sql`SELECT entry_id FROM avalon_shadow_entries WHERE org_id = ${owner.orgId}`,
        [],
      );
      assert.strictEqual(fake.rescues, 0);
    }).pipe(Effect.provide(layer)),
);

it.effect.each([
  {
    restricted: false,
    level: "L0" as const,
    expected: ["agent:Both reviews are with Rhea's go; I've asked her."],
  },
  {
    restricted: true,
    level: "L0" as const,
    expected: ["system:Ada's reply couldn't be posted: you and Ada can't message each other here."],
  },
  // A level the owner set higher carries no reply across a restricted pair either.
  {
    restricted: true,
    level: "L2" as const,
    expected: ["system:Ada's reply couldn't be posted: you and Ada can't message each other here."],
  },
])(
  "a teammate's direct chat: the reply posts there, or one Avalon line says why it couldn't (restricted $restricted, $level)",
  ({ restricted, level, expected }) =>
    Effect.gen(function* () {
      const { fake, runId, complete, posted, sql, owner } = yield* setup({
        level,
        lane: "teammate",
        ask: "Can you review the two open pull requests?",
      });
      if (restricted)
        yield* sql`INSERT INTO avalon_reach_limits (limit_id, org_id, one_kind, one_id, other_kind,
            other_id, set_by_person_id, set_at)
          VALUES ('limit', ${owner.orgId}, 'agent', ${agentId}, 'person', 'mate', ${owner.personId}, 0)`;
      fake.items = [text("a", 1, "Both reviews are with Rhea's go; I've asked her.", runId)];
      yield* complete;
      assert.deepStrictEqual(
        (yield* posted).map((row) => `${row.authorKind}:${row.body}`),
        expected,
      );
    }).pipe(Effect.provide(layer)),
);

it.effect("posts nothing in a chat where the lead is muted", () =>
  Effect.gen(function* () {
    const { fake, runId, complete, posted, sql, owner, chatId } = yield* setup({ ask: "Hi" });
    yield* sql`UPDATE avalon_chat_members SET muted_until = '2100-01-01T00:00:00.000Z'
      WHERE org_id = ${owner.orgId} AND chat_id = ${chatId} AND agent_id = ${agentId}`;
    fake.items = [text("a", 1, "Hello!", runId)];
    yield* complete;
    assert.deepStrictEqual(yield* posted, []);
    assert.strictEqual(fake.rescues, 0);
  }).pipe(Effect.provide(layer)),
);

it.effect.each([
  { reply: "Should I take it over?", expected: [] },
  { reply: "should i  take it over", expected: [] },
  // Digits and inner punctuation are what the sentence says: they are never normalised away.
  { question: "Cost is $1.00?", reply: "Cost is $100.", expected: ["Cost is $100."] },
  { question: "Merge PR #87?", reply: "Merge PR #8-7.", expected: ["Merge PR #8-7."] },
  { question: "Cost is $1.00?", reply: "cost is $1.00", expected: [] },
  { reply: "Tech owns the API. Should I take it over?", expected: ["Tech owns the API."] },
  {
    reply: "Should I take it over?\n\nTech has been quiet for a day.",
    expected: ["Tech has been quiet for a day."],
  },
  { reply: "Tech is on it already.", expected: ["Tech is on it already."] },
  // A paraphrase of the card is the card again; it goes, and what else the reply says stays.
  {
    question: "Mark QT-1 accepted and draft the 30% advance invoice?",
    reply:
      "Meera accepted on the thread. Shall I mark QT-1 accepted and draft the 30% advance invoice now? It would be ₹3,18,600 with IGST.",
    expected: ["Meera accepted on the thread. It would be ₹3,18,600 with IGST."],
  },
  {
    reply: "Should I take it over?\nTech is out until Thursday.\nThe client wants it Friday.",
    expected: ["Tech is out until Thursday.\nThe client wants it Friday."],
  },
  {
    question: "Mark QT-1 accepted and draft the 30% advance invoice?",
    reply: "Want me to mark QT-1 as accepted and draft the advance invoice (30%)?",
    expected: [],
  },
  // The line break before the dropped question stays, so a heading keeps its own line.
  {
    reply:
      "## Needs you\n\nShould I take it over? Tech has been quiet for a day.\n\n## Work\n\n- W-1",
    expected: ["## Needs you\n\nTech has been quiet for a day.\n\n## Work\n\n- W-1"],
  },
])("a reply doesn't repeat the question its card asks ($reply)", ({ question, reply, expected }) =>
  Effect.gen(function* () {
    const { fake, runId, complete, posted, identity, chats, owner, wakeupId, chatId } =
      yield* setup({ ask: "The API is stuck" });
    const lead = Option.getOrThrow(
      yield* identity.agentForWakeup({ orgId: owner.orgId, wakeupId }),
    );
    yield* chats.ask(lead, {
      chatId,
      clientMessageId: "take-over",
      question: question ?? "Should I take it over?",
      options: [
        { label: "Yes", kind: "yes" },
        { label: "No", kind: "no" },
      ],
    });
    fake.items = [text("a", 1, reply, runId)];
    yield* complete;
    assert.strictEqual(fake.rescues, 0);
    assert.deepStrictEqual(
      (yield* posted).filter((row) => row.body !== "").map((row) => row.body),
      expected,
    );
  }).pipe(Effect.provide(layer)),
);

// Sonnet 5.5 evals: 14 of 93 turns posted a chart, statement or file and no words. A card that
// asks or shows its result answers; a chart or file alone gets one request for its line.
it.effect.each([
  { card: "question", rescue: [], prompts: [], expected: [] },
  { card: "chart", rescue: ["Signups dipped midweek."], expected: ["Signups dipped midweek."] },
  // No line came: the chart stands, and "didn't reply" under it would be false.
  { card: "chart", rescue: [], expected: [] },
] as const)("a card that only shows something asks once for its line ($card, $rescue)", (input) =>
  Effect.gen(function* () {
    const { fake, runId, complete, identity, chats, owner, wakeupId, chatId, sql } = yield* setup({
      ask: "How did signups go?",
    });
    const lead = Option.getOrThrow(
      yield* identity.agentForWakeup({ orgId: owner.orgId, wakeupId }),
    );
    if (input.card === "question")
      yield* chats.ask(lead, {
        chatId,
        clientMessageId: "which-week",
        question: "This week or last?",
        options: [{ label: "This week" }, { label: "Last week" }],
      });
    else
      yield* chats.chart(lead, {
        chatId,
        clientMessageId: "signups",
        intent: "answer",
        chart: "bar",
        title: "Signups",
        unit: { kind: "count" },
        labels: ["Mon", "Tue", "Wed"],
        series: [{ name: "This week", values: [12, 9, 14] }],
      });
    fake.items = [narration(1, runId), tool("t", 2, "mcp__avalon__avalon_chart", runId)];
    fake.rescueItems = input.rescue.map((body, n) => text(`r${n}`, 10 + n, body, rescueRunId));
    yield* complete;
    assert.deepStrictEqual(fake.prompts, input.card === "chart" ? [CAPTION_PROMPT] : []);
    if (input.card === "chart")
      assert.strictEqual(
        yield* endingOf(sql, wakeupId),
        input.rescue.length ? "rescued_text" : "rescued_none",
      );
    const said = yield* sql<{ line: string }>`SELECT author_kind || ':' || body AS line
      FROM avalon_messages WHERE chat_id = ${chatId} AND author_kind != 'human' AND body != ''
      ORDER BY seq`;
    assert.deepStrictEqual(
      said.map((row) => row.line),
      input.expected.map((body) => `agent:${body}`),
    );
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "posts a reply with five or more paragraphs as separate bubbles without capping avalon_chat_post",
  () =>
    Effect.gen(function* () {
      const { fake, runId, complete, posted, identity, chats, owner, wakeupId, chatId, services } =
        yield* setup({ ask: "Tell me everything" });
      const all = yield* Context.get(services, AvalonChatHub).subscribeAll;
      const paragraph = (n: number) => `Part ${n}. ${`Detail ${n} `.repeat(40).trim()}`;
      fake.items = Array.from({ length: 12 }, (_, n) => [
        text(`p${n}`, 2 * n + 1, paragraph(n), runId),
        tool(`t${n}`, 2 * n + 2, "mcp__avalon__avalon_journal", runId),
      ]).flat();
      const live = yield* all.pipe(
        Stream.filter(
          (event) => event.type === "message.posted" && event.message.author._tag === "agent",
        ),
        Stream.take(12),
        Stream.runCollect,
        Effect.forkScoped,
      );
      for (const item of fake.items) yield* Queue.offer(fake.live, itemEvent(item));
      yield* complete;
      const updates = yield* Fiber.join(live);
      const expected = Array.from({ length: 12 }, (_, n) => paragraph(n));
      assert.deepStrictEqual(
        (yield* posted).map((row) => row.body),
        expected,
      );
      assert.deepStrictEqual(
        updates.map((update) => (update.type === "message.posted" ? update.message.body : "")),
        expected,
      );
      const lead = Option.getOrThrow(
        yield* identity.agentForWakeup({ orgId: owner.orgId, wakeupId }),
      );
      const send = (n: number) =>
        chats.send(lead, {
          chatId,
          body: `More ${n}`,
          clientMessageId: `extra-${n}`,
          intent: "answer",
        });
      for (const n of Array.from({ length: 12 }, (_, i) => i + 1)) yield* send(n);
      assert.lengthOf(yield* posted, 24);
    }).pipe(withWorkLimitsForTest(true), Effect.provide(layer)),
);

it.effect.each([
  ["lands the reply of a rescue turn that keeps working for ten minutes", true],
  ["delivers a rescue reply after an hour of silence without interrupting the provider", false],
] as const)("%s", ([, working]) =>
  Effect.gen(function* () {
    const { fake, complete, posted, sql } = yield* setup({ ask: "Did the deploy finish?" });
    // The runner holds the unused grant while the rescue works (`WakeupRunner`); none runs here.
    yield* sql`UPDATE avalon_floor_grants SET expires_at = ${Number.MAX_SAFE_INTEGER}
      WHERE consumed_at IS NULL`;
    fake.rescueRun = yield* Deferred.make<void>();
    fake.rescueSent = yield* Deferred.make<void>();
    const fiber = yield* complete.pipe(Effect.forkChild);
    yield* Deferred.await(fake.rescueSent);
    if (working) {
      for (let minute = 1; minute <= 10; minute++) {
        yield* TestClock.adjust("1 minute");
        yield* Queue.offer(fake.live, {
          ...itemEvent(tool(`w${minute}`, 10 + minute, "Bash", rescueRunId)),
          occurredAt: yield* DateTime.now,
        });
      }
    } else {
      yield* TestClock.adjust("61 minutes");
      assert.isUndefined(fiber.pollUnsafe());
      assert.deepStrictEqual(fake.interrupts, []);
      assert.deepStrictEqual(yield* posted, []);
    }
    fake.rescueItems = [text("r", 30, "The deploy is done.", rescueRunId)];
    yield* Deferred.succeed(fake.rescueRun, undefined);
    yield* Fiber.join(fiber);
    assert.strictEqual(fake.rescues, 1);
    assert.deepStrictEqual(fake.interrupts, []);
    assert.deepStrictEqual(
      (yield* posted).map((row) => `${row.authorKind}:${row.body}`),
      ["agent:The deploy is done."],
    );
  }).pipe(Effect.provide(layer)),
);

it.effect.each([
  { rescue: [], rescues: 1, expected: ["system:Ada didn't reply."] },
  {
    rescue: ["Sorry, here it is: the deploy is done."],
    rescues: 1,
    expected: ["agent:Sorry, here it is: the deploy is done."],
  },
  // A 👍 that only acknowledged a statement may end its turn silently.
  { reaction: "👍" as const, rescue: [], rescues: 0, expected: [] },
  // A changed answer is owed words: what the lead now does about it.
  {
    reaction: "👍" as const,
    changedFrom: "👎" as const,
    rescue: [],
    rescues: 1,
    expected: ["system:Ada didn't reply."],
  },
])(
  "rescues a run that owed a reply once, then says so (%#)",
  ({ reaction, changedFrom, rescue, rescues, expected }) =>
    Effect.gen(function* () {
      const { fake, bridge, owner, wakeupId, complete, posted } = yield* setup({
        ask: reaction === undefined ? "Did the deploy finish?" : "The deploy finished.",
        ...(reaction === undefined ? {} : { reaction }),
        ...(changedFrom === undefined ? {} : { changedFrom }),
      });
      if (reaction !== undefined) {
        const skip = bridge.skip({ orgId: owner.orgId, wakeupId });
        if (changedFrom === undefined) yield* skip;
        else assert.strictEqual((yield* Effect.flip(skip)).reason, "person waiting");
      }
      fake.rescueItems = rescue.map((body, n) => text(`r${n}`, 10 + n, body, rescueRunId));
      yield* complete;
      assert.strictEqual(fake.rescues, rescues);
      assert.deepStrictEqual(
        (yield* posted).map((row) => `${row.authorKind}:${row.body}`),
        expected,
      );
    }).pipe(Effect.provide(layer)),
);

// Walk of 19 Nov: Avalon's own "Passed on to Finance" line already answered the teammate.
it.effect.each([
  {
    items: ["I'll pass this to Finance.", "avalon_hand_off"],
    rescues: 0,
    expected: [],
  },
  { items: ["avalon_hand_off"], skip: true, rescues: 0, expected: [] },
  {
    items: ["avalon_hand_off", "Finance keeps the March figures."],
    rescues: 0,
    expected: ["agent:Finance keeps the March figures."],
  },
  // A second message in the same wake-up went nowhere: it is still owed words.
  { items: ["avalon_hand_off"], another: true, rescues: 1, expected: ["system:Ada didn't reply."] },
  // Cancelled before the other agent started: Avalon's two lines are the answer.
  {
    items: ["avalon_hand_off"],
    skip: true,
    route: "told",
    rescues: 0,
    expected: ["system:Cancelled."],
  },
  // A stale route Avalon said nothing about answers nobody.
  {
    items: ["avalon_hand_off"],
    route: "stale",
    rescues: 1,
    expected: ["system:Ada didn't reply."],
  },
])(
  "a request passed on is answered by Avalon's line, and only that request (%#)",
  ({ items, another, route, skip, rescues, expected }) =>
    Effect.gen(function* () {
      const { fake, runId, complete, posted, message, owner, wakeupId, sql, direct, bridge } =
        yield* setup({
          ask: "What did we spend on travel in March?",
        });
      yield* sql`INSERT INTO avalon_handoffs (org_id, message_id, from_agent_id, to_agent_id, event_id,
          created_at, route_state)
        VALUES (${owner.orgId}, ${message!.messageId}, ${agentId}, 'finance', 'forward-travel', 0,
          ${route === undefined ? "passed" : "stale"})`;
      if (route === "told")
        yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind,
            author_role, kind, body, mentions_json, status, created_at)
          VALUES (${`${STORED_ID.forwardStale}forward-travel`}, ${owner.orgId}, ${direct.chatId}, 1000,
            'system', 'member', 'text', 'Cancelled.', '[]', 'posted', '1970-01-01T00:00:00.000Z')`;
      if (another === true)
        yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json,
            received_at, queued_at, state, wakeup_id)
          VALUES ('hotels', ${owner.orgId}, ${agentId}, 'chat.message', 'P1', '{}', 0, 0, 'claimed',
            ${wakeupId})`;
      fake.items = items.map((item, n) =>
        item === "avalon_hand_off"
          ? tool(`t${n}`, n + 1, "mcp__avalon__avalon_hand_off", runId)
          : text(`a${n}`, n + 1, item, runId),
      );
      const ending = bridge.skip({ orgId: owner.orgId, wakeupId });
      if (skip === true) yield* ending;
      if (another === true || route === "stale")
        assert.strictEqual((yield* Effect.flip(ending)).reason, "person waiting");
      yield* complete;
      assert.strictEqual(fake.rescues, rescues);
      assert.deepStrictEqual(
        (yield* posted).map((row) => `${row.authorKind}:${row.body}`),
        expected,
      );
    }).pipe(Effect.provide(layer)),
);

it.effect.each(["source", "another message"] as const)(
  "a reaction-only reply to the %s ends the turn",
  (target) =>
    Effect.gen(function* () {
      const {
        identity,
        services,
        chats,
        owner,
        wakeupId,
        chatId,
        message,
        complete,
        fake,
        posted,
        sql,
      } = yield* setup({ ask: "Did the shipment arrive?" });
      const lead = Option.getOrThrow(
        yield* identity.agentForWakeup({ orgId: owner.orgId, wakeupId }),
      );
      const reactedTo =
        target === "source"
          ? message!
          : (yield* chats.notice({
              orgId: owner.orgId,
              chatId,
              audience: "chat",
              messageId: AvalonMessageId.make("shipment-update"),
              body: "The delivery arrived.",
            })).message;
      const before = yield* posted;
      const reaction = yield* Context.get(services, AvalonLevelGate).react(lead, {
        chatId,
        messageId: reactedTo.messageId,
        emoji: "👍",
      });
      yield* complete;
      assert.strictEqual(fake.rescues, 0);
      assert.deepStrictEqual(yield* posted, before);
      assert.deepStrictEqual(Context.get(services, AvalonPresence).lines(owner.orgId, chatId), []);
      assert.strictEqual(yield* endingOf(sql, wakeupId), "reacted");
      assert.deepInclude(
        (yield* chats.history(owner, {
          chatId,
          beforeSeq: reactedTo.seq + 1,
          limit: 5,
        })).reactions ?? [],
        reaction,
      );
    }).pipe(Effect.provide(layer)),
);

it.effect("a reaction-only ending leaves a question steered mid-turn for the next claim", () =>
  Effect.gen(function* () {
    const {
      identity,
      services,
      chats,
      owner,
      wakeupId,
      chatId,
      message,
      complete,
      fake,
      runId,
      bridge,
      sql,
      posted,
    } = yield* setup({ ask: "Did the shipment arrive?" });
    const lead = Option.getOrThrow(
      yield* identity.agentForWakeup({ orgId: owner.orgId, wakeupId }),
    );
    yield* Context.get(services, AvalonLevelGate).react(lead, {
      chatId,
      messageId: message!.messageId,
      emoji: "👍",
    });

    const later = yield* chats.send(owner, {
      chatId,
      body: "Which dock did it arrive at?",
      clientMessageId: "later-question",
    });
    assert.strictEqual(later.author._tag, "human");
    const queue = Context.get(services, AvalonEventQueue.AvalonEventQueue);
    const eventId = AvalonEventId.make("later-question");
    yield* queue.enqueue({
      _tag: "chat.message",
      orgId: owner.orgId,
      agentId,
      eventId,
      dedupeKey: eventId,
      receivedAt: DateTime.makeUnsafe(later.createdAt),
      provenance: later.author,
      chatId,
      messageId: later.messageId,
    });
    const events = yield* queue.steer({ orgId: owner.orgId, agentId, wakeupId });
    assert.deepStrictEqual(
      events.map((one) => one.eventId),
      [eventId],
    );
    yield* bridge.steered(owner.orgId, wakeupId, { n: 1, eventIds: [eventId] });
    fake.items = [steered("later", 1, wakeupId, runId)];

    yield* complete;
    yield* queue.finish({ orgId: owner.orgId, wakeupId, status: "completed" });
    assert.strictEqual(yield* endingOf(sql, wakeupId), "reacted");
    assert.strictEqual(fake.rescues, 0);
    assert.deepStrictEqual(yield* posted, []);
    assert.deepStrictEqual(
      yield* sql`SELECT state, replied_at IS NOT NULL AS replied
        FROM avalon_events WHERE org_id = ${owner.orgId} ORDER BY event_id`,
      [
        { state: "done", replied: 1 },
        { state: "queued", replied: 0 },
      ],
    );

    // The run has ended by the time its turn does; the chat's next turn waits for its thread.
    yield* sql`UPDATE orchestration_v2_projection_runs SET status = 'completed' WHERE run_id = ${runId}`;
    const next = yield* Effect.scoped(
      queue.claim({
        orgId: owner.orgId,
        agentId,
        wakeupId: AvalonWakeupId.make("follow-up-turn"),
        model: "test-model",
      }),
    ).pipe(Effect.forkChild);
    yield* TestClock.adjust("20 seconds");
    assert.deepStrictEqual(
      (yield* Fiber.join(next)).map((one) => one.eventId),
      [eventId],
    );
  }).pipe(Effect.provide(layer)),
);

it.effect.each([
  { id: (_wakeupId: string) => "pulse-nudge:person:2026-11-16", body: "Did the client pay?" },
  {
    id: (wakeupId: string) => `${STORED_ID.relay}${wakeupId}:abc`,
    body: "Asha says the deck is Friday.",
  },
])(
  "a nudge or relay Avalon sends the asker mid-turn is not the reply they are owed (%#)",
  ({ id, body }) =>
    Effect.gen(function* () {
      const { identity, chats, owner, wakeupId, complete, fake, posted, direct } = yield* setup({
        ask: "Did the deploy finish?",
      });
      const lead = Option.getOrThrow(
        yield* identity.agentForWakeup({ orgId: owner.orgId, wakeupId }),
      );
      yield* chats.send(lead, {
        chatId: direct.chatId,
        body,
        clientMessageId: id(wakeupId),
        intent: "question",
        forChat: true,
      });
      yield* complete;
      assert.strictEqual(fake.rescues, 1);
      assert.deepStrictEqual(
        (yield* posted).map((row) => `${row.authorKind}:${row.body}`),
        [`agent:${body}`, "system:Ada didn't reply."],
      );
    }).pipe(Effect.provide(layer)),
);

it.effect.each([
  "CI is red on main since 9:00.",
  "NO_REPLY",
  "No new bank alerts came in since yesterday's run, so there's nothing to log.\nNO_REPLY",
  "Nothing new since the last run. `NO_REPLY`",
])("sends a notice wake-up's literal reply text to the owner's chat (%s)", (body) =>
  Effect.gen(function* () {
    const { fake, runId, complete, sql, owner, direct } = yield* setup({});
    fake.items = [text("a", 1, body, runId)];
    yield* complete;
    const rows = yield* sql<{ body: string; intent: string | null; floorRunId: string | null }>`
        SELECT body, intent, floor_run_id AS "floorRunId" FROM avalon_messages
        WHERE org_id = ${owner.orgId} AND chat_id = ${direct.chatId} ORDER BY seq`;
    assert.deepStrictEqual(rows, [{ body, intent: "evidence", floorRunId: null }]);
    assert.strictEqual(fake.rescues, 0);
  }).pipe(Effect.provide(layer)),
);

it.effect.each([
  "Deploy is done.\n(no reply needed)",
  "Deploy is done. (Nothing To Add)",
  "Done. (silent)",
  "Deploy is done.\n(staying quiet)",
  "(nothing to add) was his reply, but CI is green.",
  "All good here (no rush).",
  "Silent mode is on.",
  "The log contains NO_REPLY.",
])("posts the complete person reply, including literal silence phrases (%s)", (body) =>
  Effect.gen(function* () {
    const { fake, runId, complete, posted } = yield* setup({ ask: "Status?" });
    fake.items = [text("a", 1, body, runId)];
    yield* complete;
    assert.deepStrictEqual(
      (yield* posted).map((row) => row.body),
      [body],
    );
    assert.strictEqual(fake.rescues, 0);
  }).pipe(Effect.provide(layer)),
);

const otherLead = AvalonAgentId.make("cos");
type WakeCase = {
  readonly event?: NonNullable<Parameters<typeof setup>[0]["event"]>;
  readonly ask?: string;
  readonly reaction?: "👍";
  /** Someone waits on words: silence gets one rescue, then a plain line. */
  readonly owed: boolean;
  /** Nothing the model writes reaches a chat. */
  readonly quiet?: true;
};
const human = (owner: PersonIdentity, memberId: AvalonMemberId) =>
  ({ _tag: "human", personId: owner.personId, memberId }) as const;
// Every kind of wake-up, so a new one can't ship without deciding what its silence means.
const WAKE_KINDS: Record<AvalonEvent["_tag"] | "hand-over", WakeCase> = {
  "chat.message": { ask: "What is the plan?", owed: true },
  "chat.reaction": { ask: "Ship it Friday?", reaction: "👍", owed: true },
  "widget.action": {
    ask: "Pick one",
    owed: true,
    event: ({ owner, direct, message, ownerMember }) =>
      Effect.succeed((base) => ({
        ...base,
        _tag: "widget.action",
        provenance: human(owner, ownerMember),
        chatId: direct,
        messageId: message!.messageId,
        actionId: "yes",
      })),
  },
  // What `AvalonHandoff.handOff` writes: Avalon's row in the lead's chat, woken as a passed-on request.
  "hand-over": {
    owed: true,
    event: ({ owner, direct }) =>
      Effect.gen(function* () {
        const avalon = yield* Avalon.AvalonServer;
        const services = Option.getOrThrow(avalon.services);
        const chats = Context.get(services, AvalonChatService);
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at) VALUES (${otherLead}, ${owner.orgId}, 'Chief', 'lead', ${owner.personId}, '1970-01-01T00:00:00.000Z')`;
        const asked = yield* chats.createDirect(owner, { orgId: owner.orgId, agentId: otherLead });
        const { message } = yield* chats.notice({
          orgId: owner.orgId,
          chatId: direct,
          audience: "owner",
          messageId: AvalonMessageId.make(`${STORED_ID.handoff}test`),
          body: 'Passed on by Chief\n"Can Tech estimate phase 2?"',
        });
        return (base: WakeupEventBase): AvalonEvent => ({
          ...base,
          _tag: "chat.message",
          provenance: {
            _tag: "agent",
            agentId: otherLead,
            memberId: AvalonMemberId.make("cos-member"),
            ownerPersonId: owner.personId,
            threadId: ThreadId.make("cos-thread"),
          },
          chatId: direct,
          messageId: message.messageId,
          origin: { agentId: otherLead, chatId: asked.chatId },
        });
      }).pipe(Effect.orDie),
  },
  "record.changed": {
    owed: true,
    event: ({ owner, ownerMember }) =>
      Effect.succeed((base) => ({
        ...base,
        _tag: "record.changed",
        provenance: human(owner, ownerMember),
        recordId: AvalonRecordId.make("record-19"),
        key: "W-19",
        seq: 1,
        reason: "assigned",
      })),
  },
  // T3's notice that a task the owner asked for ended: what changed, the PR, the screenshots.
  "task.finished": {
    owed: true,
    event: ({ direct }) =>
      Effect.succeed((base) => ({
        ...base,
        _tag: "task.finished",
        provenance: { _tag: "system" },
        threadId,
        messageId: MessageId.make("delegated-completion:1"),
        taskIds: [NodeId.make("task-1")],
        chatId: direct,
      })),
  },
  // Reminders, briefs and scheduled runs owe their words through `LeadDelivery`'s fallback.
  "deferral.due": {
    owed: false,
    event: () =>
      Effect.succeed((base) => ({
        ...base,
        _tag: "deferral.due",
        provenance: { _tag: "system" },
        subject: { type: "reminder", itemId: AvalonMemoryItemId.make("item-1") },
        lateByMs: 0,
      })),
  },
  routine: { owed: false },
  github: {
    owed: false,
    event: () =>
      Effect.succeed((base) => ({
        ...base,
        _tag: "github",
        provenance: { _tag: "system" },
        deliveryId: "delivery-1",
        eventName: "push",
        repo: "acme/site",
        summary: "A push to main.",
        scheduledTaskId: ScheduledTaskId.make("task-1"),
        webhookDeliveryId: ScheduledTaskWebhookDeliveryId.make("hook-1"),
      })),
  },
  watchdog: {
    owed: false,
    event: () =>
      Effect.succeed((base) => ({
        ...base,
        _tag: "watchdog",
        provenance: { _tag: "system" },
        finding: "A note is stale.",
        itemIds: [],
      })),
  },
  pulse: {
    owed: false,
    event: () =>
      Effect.succeed((base) => ({
        ...base,
        _tag: "pulse",
        provenance: { _tag: "system" },
        factKeys: ["task_late:W-1:due=0"],
      })),
  },
  "action.resolved": {
    owed: false,
    event: () =>
      Effect.succeed((base) => ({
        ...base,
        _tag: "action.resolved",
        provenance: { _tag: "system" },
        pendingActionId: "action-1",
        outcome: "executed",
      })),
  },
  // Bills read in the background: a quiet turn, owed nothing; the batch's card tells the rest.
  "bills.read": {
    owed: false,
    quiet: true,
    event: ({ direct }) =>
      Effect.succeed((base) => ({
        ...base,
        _tag: "bills.read",
        provenance: { _tag: "system" },
        chatId: direct,
        batchId: "b-1",
        bills: ["a".repeat(64)],
      })),
  },
};

const reply = "Phase 2 is about three weeks: booking first, then reports.";
// Run 4: Claude's summarised reasoning restating the answer, which its adapter shows as an
// update (`ClaudeAdapter.test.ts` makes it from the same blocks). It posted in place of the
// answer the model wrote after it. Its id is the adapter's own, so a new format still skips.
const narration = (ordinal: number, runId: RunId): OrchestrationV2TurnItem => ({
  ...text("narration", ordinal, "The Orbit invoice went out to Anita from hello@.", runId),
  nativeItemRef: {
    driver: CLAUDE_PROVIDER,
    nativeId: claudeThinkingItemId("msg_finance", 1),
    strength: "strong",
  },
});
it.effect.each([
  { how: "to each other", quiet: true },
  { how: "naming the agent", mentions: true, quiet: false },
])("a group message $how may be skipped: $quiet", ({ mentions, quiet }) =>
  Effect.gen(function* () {
    const { fake, complete, posted, sql, wakeupId, owner, bridge } = yield* setup({
      lane: "own-group",
      ask: "I'll bring the samples at 4 then",
    });
    if (mentions) yield* sql`UPDATE avalon_messages SET mentions_json = '["group-lead"]'`;
    const skip = bridge.skip({ orgId: owner.orgId, wakeupId });
    if (quiet) yield* skip;
    else assert.strictEqual((yield* Effect.flip(skip)).reason, "person waiting");
    yield* complete;
    assert.strictEqual(fake.rescues, quiet ? 0 : 1);
    if (quiet) assert.deepStrictEqual(yield* posted, []);
  }).pipe(Effect.provide(layer)),
);

it.effect.each([false, true])(
  "a hand-back may skip unless the wake also has an owner message (owner message: %s)",
  (withOwnerMessage) =>
    Effect.gen(function* () {
      const handOver = WAKE_KINDS["hand-over"].event!;
      const { fake, complete, posted, sql, wakeupId, owner, bridge } = yield* setup({
        event: (context) =>
          Effect.gen(function* () {
            if (withOwnerMessage) {
              const avalon = yield* Avalon.AvalonServer;
              const services = Option.getOrThrow(avalon.services);
              const chats = Context.get(services, AvalonChatService);
              const message = yield* chats.send(context.owner, {
                chatId: context.direct,
                body: "What should we do next?",
                clientMessageId: "owner-question",
              });
              yield* Context.get(services, AvalonEventQueue.AvalonEventQueue).enqueue({
                _tag: "chat.message",
                orgId: context.owner.orgId,
                agentId,
                eventId: AvalonEventId.make("owner-question"),
                receivedAt: yield* DateTime.now,
                dedupeKey: null,
                provenance: message.author,
                chatId: message.chatId,
                messageId: message.messageId,
              });
            }
            const event = yield* handOver(context);
            return (base: WakeupEventBase) => ({
              ...event(base),
              eventId: AvalonEventId.make("handoff-back-test"),
              dedupeKey: "handoff-back:test",
            });
          }).pipe(Effect.orDie),
      });
      assert.deepStrictEqual(
        yield* sql`SELECT event_id = 'handoff-back-test' AS back FROM avalon_events
          WHERE wakeup_id = ${wakeupId} AND tag = 'chat.message' ORDER BY back DESC`,
        withOwnerMessage ? [{ back: 1 }, { back: 0 }] : [{ back: 1 }],
      );
      const skip = bridge.skip({ orgId: owner.orgId, wakeupId });
      if (withOwnerMessage) assert.strictEqual((yield* Effect.flip(skip)).reason, "person waiting");
      else yield* skip;
      yield* complete;
      assert.strictEqual(fake.rescues, withOwnerMessage ? 1 : 0);
      assert.deepStrictEqual(
        (yield* posted).filter((row) => row.body === "Ada didn't reply.").map((row) => row.body),
        withOwnerMessage ? ["Ada didn't reply."] : [],
      );
    }).pipe(Effect.provide(layer)),
);

it.effect.each(
  Object.entries(WAKE_KINDS).flatMap(([kind, wake]) =>
    (
      [
        "reply",
        "a tool then the reply",
        "a tool only",
        "reasoning, a tool, then the reply",
        "reasoning and a tool only",
      ] as const
    ).map((order) => ({
      kind,
      wake,
      order,
    })),
  ),
)(
  "every wake-up posts its one reply in its chat, or says it didn't ($kind, $order)",
  ({ wake, order }) =>
    Effect.gen(function* () {
      const { fake, runId, complete, sql, owner, direct } = yield* setup({
        ...(wake.ask === undefined ? {} : { ask: wake.ask }),
        ...(wake.reaction === undefined ? {} : { reaction: wake.reaction }),
        ...(wake.event === undefined ? {} : { event: wake.event }),
      });
      const call = tool("t", 2, "mcp__avalon__avalon_journal", runId);
      fake.items =
        order === "reply"
          ? [text("a", 1, reply, runId)]
          : order === "a tool then the reply"
            ? [{ ...call, ordinal: 1 }, text("a", 2, reply, runId)]
            : order === "reasoning, a tool, then the reply"
              ? [narration(1, runId), call, text("a", 3, reply, runId)]
              : order === "reasoning and a tool only"
                ? [narration(1, runId), call]
                : [{ ...call, ordinal: 1 }];
      const replied = !order.endsWith("only");
      for (const item of fake.items) yield* Queue.offer(fake.live, itemEvent(item));
      yield* complete;
      const said = yield* sql<{ body: string; authorKind: string }>`
      SELECT body, author_kind AS "authorKind" FROM avalon_messages
      WHERE org_id = ${owner.orgId} AND chat_id = ${direct.chatId} AND author_kind != 'human'
        AND message_id NOT LIKE ${`${STORED_ID.handoff}%`} ORDER BY seq`;
      assert.deepStrictEqual(
        said.map((row) => `${row.authorKind}:${row.body}`),
        replied && wake.quiet !== true
          ? [`agent:${reply}`]
          : wake.owed
            ? ["system:Ada didn't reply."]
            : [],
      );
      assert.deepStrictEqual(fake.prompts, !replied && wake.owed ? [RESCUE_PROMPT] : []);
    }).pipe(Effect.provide(layer)),
);

it.effect("a bills turn that fails posts nothing: the batch's card tells what wasn't read", () =>
  Effect.gen(function* () {
    const { bridge, owner, wakeupId, posted } = yield* setup({
      event: WAKE_KINDS["bills.read"].event!,
    });
    const lane = Option.getOrThrow(
      yield* laneFor({ orgId: owner.orgId, agentId, wakeupId: AvalonWakeupId.make(wakeupId) }),
    );
    for (const outcome of ["partway", "gave_up", "retrying", "signin"] as const)
      yield* bridge.failed({ orgId: owner.orgId, wakeupId, lane, outcome, cause: "unreachable" });
    assert.deepStrictEqual(yield* posted, []);
  }).pipe(Effect.provide(layer)),
);

it.effect.each([
  {
    name: "nothing it held is lost",
    said: "Afternoon check-in didn't run at 3:12 pm (Wed 25 Nov) because Avalon Flow couldn't reach the AI provider. Nothing was lost: the next check-in covers it.",
  },
  {
    name: "new mail it carried",
    mail: true,
    said: "Afternoon check-in didn't run at 3:12 pm (Wed 25 Nov) because Avalon Flow couldn't reach the AI provider. The next check-in covers it, except the new items from connections it would have listed.",
  },
  {
    name: "a fact three check-ins missed",
    missedThrice: true,
    said: "Afternoon check-in didn't run at 3:12 pm (Wed 25 Nov) because Avalon Flow couldn't reach the AI provider. The next check-in covers it, except 1 open item it has now missed three times.",
  },
  {
    name: "a standing notice",
    trouble: true,
    said: "Afternoon check-in didn't run at 3:12 pm (Wed 25 Nov) because Avalon Flow couldn't reach the AI provider. Nothing was lost: the next check-in covers it.",
  },
  { name: "a deliberate skip", skip: true, said: undefined },
  {
    name: "quiet hours",
    quiet: true,
    said: "Afternoon check-in didn't run at 3:12 pm (Wed 25 Nov) because Avalon Flow couldn't reach the AI provider. Nothing was lost: the next check-in covers it.",
  },
  {
    name: "a run that took too long",
    outcome: "stopped" as const,
    timedOut: true,
    said: "Afternoon check-in from 3:12 pm (Wed 25 Nov) took too long and was stopped. Nothing was lost: the next check-in covers it.",
  },
  {
    name: "a run that showed something first",
    outcome: "partway" as const,
    cause: "signin" as const,
    ownerHears: true,
    said: "Afternoon check-in from 3:12 pm (Wed 25 Nov) stopped partway because Ada's AI account is signed out. Nothing was lost: the next check-in covers it.",
  },
])("a check-in that fails for good says once which one didn't run ($name)", (row) =>
  Effect.gen(function* () {
    const { bridge, owner, wakeupId, sql, services, direct, chats, projectId, runId } =
      yield* setup({
        event: () =>
          Effect.succeed((base: WakeupEventBase): AvalonEvent => ({
            ...base,
            _tag: "pulse",
            provenance: { _tag: "system" },
            factKeys: [],
            checkIn: {
              scheduleId: AvalonMemoryItemId.make("checkin-afternoon"),
              title: "Afternoon check-in",
              what: "Invented: what is open.",
              slot: "2026-11-25",
            },
            ...(row.mail === true
              ? {
                  outside: [
                    {
                      source: "mail",
                      connection: "Invented mailbox",
                      id: "thread-1",
                      at: "Wed 25 Nov 14:50",
                      who: "Tidewater Freight",
                      subject: "Invented: freight quote",
                      where: null,
                    },
                  ],
                }
              : {}),
          })),
      });
    const quietHours =
      row.quiet === true ? { from: "05:29", to: "05:31" } : { from: "22:00", to: "04:00" };
    yield* sql`INSERT INTO avalon_trigger_settings VALUES (${owner.orgId}, 'Asia/Kolkata', '08:30',
      '18:30', '03:00', 0, 1, '09:00', ${JSON.stringify(quietHours)})`;
    yield* sql`UPDATE avalon_people SET time_zone = 'Asia/Kolkata' WHERE person_id = ${owner.personId}`;
    // It first tried at 15:12 in Kolkata, the company's and the owner's zone.
    yield* sql`UPDATE avalon_wakeups SET started_at = ${Date.UTC(2026, 10, 25, 9, 42)}
      WHERE wakeup_id = ${wakeupId}`;
    const [event] = yield* sql<{ eventId: string }>`SELECT event_id AS "eventId" FROM avalon_events
      WHERE org_id = ${owner.orgId} AND tag = 'pulse'`;
    const lane = Option.getOrThrow(yield* laneFor({ orgId: owner.orgId, agentId, wakeupId }));
    assert.isFalse(lane.owed);
    if (row.missedThrice === true)
      for (const [n, id] of ["earlier-1", "earlier-2", event!.eventId].entries()) {
        if (id !== event!.eventId)
          yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json,
              received_at, queued_at, state, attempts)
            VALUES (${id}, ${owner.orgId}, ${agentId}, 'pulse', 'P2', '{}', ${n}, ${n}, 'failed', 4)`;
        yield* sql`INSERT INTO avalon_pulse_told (org_id, person_id, fact_key, event_id, sig, told_at)
          VALUES (${owner.orgId}, ${owner.personId}, 'task_late:W-1:due=0', ${id}, '|open|', ${n})`;
      }
    if (row.trouble === true)
      yield* Context.get(services, AvalonHostCare).failed({
        orgId: owner.orgId,
        agentId,
        cause: "unreachable",
        eventIds: [AvalonEventId.make(event!.eventId)],
      });
    const before = (yield* sql`SELECT 1 FROM avalon_messages WHERE chat_id = ${direct.chatId}`)
      .length;
    const said = sql<{ body: string }>`SELECT body FROM avalon_messages
      WHERE chat_id = ${direct.chatId} AND author_kind = 'system' ORDER BY seq`;
    const fail = (id: AvalonWakeupId) =>
      bridge.failed({
        orgId: owner.orgId,
        wakeupId: id,
        lane,
        outcome: row.outcome ?? "gave_up",
        ownerHears: row.ownerHears === true,
        ...(row.timedOut === true ? {} : { cause: row.cause ?? "unreachable" }),
      });
    if (row.skip === true) {
      yield* bridge.skip({ orgId: owner.orgId, wakeupId });
      yield* bridge.complete({
        orgId: owner.orgId,
        wakeupId,
        projectId,
        rootRunId: runId,
        rescue: false,
      });
      yield* sql`UPDATE avalon_events SET attempts = 3 WHERE event_id = ${event!.eventId}`;
      const queue = Context.get(services, AvalonEventQueue.AvalonEventQueue);
      yield* queue.finish({ orgId: owner.orgId, wakeupId, status: "failed" });
      yield* fail(wakeupId);
      assert.deepStrictEqual((yield* said).slice(before), []);
      return;
    }
    yield* sql`UPDATE avalon_events SET state = 'failed', attempts = 4, wakeup_id = NULL
      WHERE org_id = ${owner.orgId} AND event_id = ${event!.eventId}`;
    if (row.timedOut === true)
      yield* sql`UPDATE avalon_wakeups SET status = 'timed_out' WHERE wakeup_id = ${wakeupId}`;
    yield* fail(wakeupId);
    const second = AvalonWakeupId.make(`${wakeupId}-second`);
    yield* sql`INSERT INTO avalon_wakeups (org_id, wakeup_id, agent_id, model, started_at, status, event_ids)
      SELECT org_id, ${second}, agent_id, model, started_at + 1, 'failed', event_ids
      FROM avalon_wakeups WHERE wakeup_id = ${wakeupId}`;
    yield* fail(second);
    // It rings only when no notice of the cause rang, or is about to.
    const [line] = yield* sql<{ silent: number }>`SELECT silent FROM avalon_messages
      WHERE chat_id = ${direct.chatId} AND author_kind = 'system' ORDER BY seq DESC LIMIT 1`;
    if (row.quiet !== true)
      assert.strictEqual(line?.silent, row.ownerHears === true || row.trouble === true ? 1 : 0);
    // Quiet hours mute alerts only; the failed-check-in notice posts immediately.
    if (row.quiet === true) assert.strictEqual(yield* deliverHeld(owner.orgId, chats), 0);
    assert.deepStrictEqual((yield* said).slice(before), [{ body: row.said }]);
    yield* sql`UPDATE avalon_events SET state = 'done'
      WHERE org_id = ${owner.orgId} AND event_id = ${event!.eventId}`;
    yield* fail(second);
    assert.deepStrictEqual((yield* said).slice(before), [{ body: row.said }]);
  }).pipe(Effect.provide(layer)),
);

// Review 48: ten notices this hour refused a hand-over or task reply, and it counted as answered.
it.effect.each(["hand-over", "record.changed", "task.finished", "github"] as const)(
  "the hourly notice limit holds back only unprompted notices, never an owed reply (%s)",
  (kind) =>
    Effect.gen(function* () {
      const wake = WAKE_KINDS[kind];
      const { fake, runId, complete, sql, owner, direct } = yield* setup(
        wake.event === undefined ? {} : { event: wake.event },
      );
      for (const n of Array.from({ length: 10 }, (_, index) => index)) {
        yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind,
            author_role, kind, body, mentions_json, status, created_at)
          VALUES (${`earlier-${n}`}, ${owner.orgId}, ${direct.chatId}, ${1000 + n}, 'system',
            'member', 'text', 'Earlier notice', '[]', 'posted', '1970-01-01T00:00:00.000Z')`;
        yield* sql`INSERT INTO avalon_floor_notices (org_id, message_id, chat_id, agent_id, posted_at)
          VALUES (${owner.orgId}, ${`earlier-${n}`}, ${direct.chatId}, ${agentId}, 0)`;
      }
      fake.items = [text("a", 1, reply, runId)];
      yield* complete;
      const said = yield* sql<{ body: string; authorKind: string }>`
        SELECT body, author_kind AS "authorKind" FROM avalon_messages
        WHERE org_id = ${owner.orgId} AND chat_id = ${direct.chatId} AND author_kind != 'human'
          AND message_id NOT LIKE ${`${STORED_ID.handoff}%`} AND message_id NOT LIKE 'earlier-%' ORDER BY seq`;
      assert.deepStrictEqual(
        said.map((row) => `${row.authorKind}:${row.body}`),
        wake.owed ? [`agent:${reply}`] : [],
      );
      assert.strictEqual(fake.rescues, 0);
    }).pipe(withWorkLimitsForTest(true), Effect.provide(layer)),
);

it.effect("a reply Avalon refused is not an answer: the owner sees that none came", () =>
  Effect.gen(function* () {
    const { fake, runId, complete, posted } = yield* setup({ ask: "Is CI green?" });
    // The message's grant lapsed before the reply landed, so the floor refuses it.
    yield* TestClock.adjust("6 minutes");
    fake.items = [text("a", 1, "Yes, CI is green on main.", runId)];
    yield* complete;
    assert.deepStrictEqual(
      (yield* posted).map((row) => `${row.authorKind}:${row.body}`),
      [
        "system:Ada's reply couldn't be posted: it came after the time to answer ran out. Send your message again.",
      ],
    );
    // The rescue's text would be refused the same way.
    assert.strictEqual(fake.rescues, 0);
  }).pipe(Effect.provide(layer)),
);

const setupSend = Effect.fn("test.setupSend")(function* (input: Parameters<typeof setup>[0]) {
  const fixture = yield* setup(input);
  const { sql, owner } = fixture;
  yield* sql`UPDATE avalon_people SET display_name = 'Rhea' WHERE org_id = ${owner.orgId} AND person_id = ${owner.personId}`;
  yield* sql`UPDATE avalon_orgs SET name = 'Tidewater Freight' WHERE org_id = ${owner.orgId}`;
  return { ...fixture, orgId: owner.orgId, text: "Tidewater Freight booked the loading slot." };
});

it.effect.each(["reply", "same reply", "rescue"] as const)(
  "shows a silent update and still owes the person a %s",
  (scenario) =>
    Effect.gen(function* () {
      const {
        bridge,
        owner,
        orgId,
        wakeupId,
        sql,
        fake,
        runId,
        complete,
        chats,
        chatId,
        services,
      } = yield* setupSend({ ask: "Is the loading slot booked?" });
      const update = "Checking the loading slot.";
      const reply = scenario === "same reply" ? update : "The loading slot is booked.";
      const presence = Context.get(services, AvalonPresence);
      const line = () => presence.lines(orgId, chatId).find((row) => row.wakeupId === wakeupId);
      const before = line()?.since;
      yield* TestClock.adjust("1 second");
      const shown = yield* bridge.send({ orgId, wakeupId, text: update, level: "update" });
      assert.include(shown, { shown: true });
      const [stored] = yield* sql<{ key: string; silent: number; body: string; wakeup: string }>`
        SELECT client_message_id AS key, silent, body, source_wakeup_id AS wakeup
        FROM avalon_messages WHERE source_wakeup_id = ${wakeupId} ORDER BY seq`;
      assert.match(stored!.key, new RegExp(`^send:${STORED_ID.update}${wakeupId}:[a-f0-9]{16}$`));
      assert.deepInclude(stored, { silent: 1, body: update, wakeup: wakeupId });
      const replied = sql`SELECT 1 FROM avalon_events
        WHERE wakeup_id = ${wakeupId} AND replied_at IS NOT NULL`;
      assert.deepStrictEqual(yield* replied, []);
      assert.notEqual(line()?.since, before);
      if (scenario === "rescue") fake.rescueItems = [text("rescue", 1, reply, runId)];
      else fake.items = [text("reply", 1, reply, runId)];
      yield* complete;
      assert.deepStrictEqual(
        fake.prompts,
        scenario === "rescue"
          ? [
              "You ended with only updates, and an update is not your reply. Write your reply now as plain text.",
            ]
          : [],
      );
      assert.lengthOf(yield* replied, 1);
      const history = yield* chats.history(owner, { chatId, beforeSeq: 99, limit: 20 });
      assert.deepStrictEqual(
        history.messages
          .filter((row) => row.author._tag === "agent")
          .map((row) => [row.body, row.progress]),
        [
          [update, true],
          [reply, undefined],
        ],
      );
    }).pipe(Effect.provide(layer)),
);

it.effect.each([
  [
    "trigger",
    "Not shown: a trigger started this turn, so no one is waiting on progress. Finish the work, then send what came of it with avalon_send, or end with avalon_skip.",
  ],
  [
    "group",
    "Not shown: updates go only to a direct chat. Carry on; here your reply is the one message.",
  ],
  ["quiet", "Not shown: this turn posts to no chat."],
  ["already sent", "Not shown: this turn's reply is already sent. End the turn."],
  ["same", "Not shown: that update is already in the chat. Carry on with the work."],
  [
    "too long",
    "Not shown: an update is a line or two. The whole answer goes in your reply at the end.",
  ],
  [
    "page",
    "Not shown: an update is a line or two. The whole answer goes in your reply at the end.",
  ],
  ["not running", "Not shown: this turn is no longer running."],
] as const)("refuses a progress update in %j", ([scenario, words]) =>
  Effect.gen(function* () {
    const { bridge, orgId, wakeupId, complete, posted } = yield* setupSend(
      scenario === "trigger"
        ? { event: WAKE_KINDS["task.finished"].event! }
        : scenario === "quiet"
          ? { event: WAKE_KINDS["bills.read"].event! }
          : scenario === "group"
            ? { lane: "own-group", ask: "Is the loading slot booked?" }
            : { ask: "Is the loading slot booked?" },
    );
    const body = "Checking the loading slot.";
    const update = (text: string) => bridge.update({ orgId, wakeupId, text });
    if (scenario === "already sent")
      yield* bridge.send({ orgId, wakeupId, text: "The slot is booked.", level: "now" });
    if (scenario === "same") yield* update(body);
    if (scenario === "not running") yield* complete;
    const before = yield* posted;
    const refused = yield* Effect.flip(
      update(
        scenario === "too long"
          ? "a".repeat(601)
          : scenario === "page"
            ? "## Loading slots\n\nThe first is booked."
            : scenario === "same"
              ? "Checking   the loading slot."
              : body,
      ),
    );
    assert.strictEqual(
      refused.reason,
      scenario === "group" ? "not direct" : scenario === "page" ? "too long" : scenario,
    );
    assert.strictEqual(refused.message, words);
    assert.deepStrictEqual(yield* posted, before);
  }).pipe(Effect.provide(layer)),
);

it.effect("allows more than 8 progress updates in one turn without capping", () =>
  Effect.gen(function* () {
    const { bridge, orgId, wakeupId, complete, posted, fake, runId } = yield* setupSend({
      ask: "Is the loading slot booked?",
    });
    for (let n = 1; n <= 12; n += 1)
      yield* bridge.update({ orgId, wakeupId, text: `Checked loading slot ${n}.` });
    const reply = "The last loading slot is booked.";
    fake.items = [text("reply", 1, reply, runId)];
    yield* complete;
    assert.strictEqual((yield* posted).length, 13);
    assert.strictEqual((yield* posted).at(-1)?.body, reply);
  }).pipe(withWorkLimitsForTest(true), Effect.provide(layer)),
);

it.effect("an update refused for a reason Avalon didn't give reads the agent's own fallback", () =>
  Effect.gen(function* () {
    const { bridge, orgId, wakeupId, sql, posted } = yield* setupSend({
      ask: "Is the loading slot booked?",
    });
    // Malformed event JSON makes the stop check fail with an error that carries no reason.
    yield* sql`UPDATE avalon_events SET state = 'done', json = '{' WHERE wakeup_id = ${wakeupId}`;
    const before = yield* posted;
    const refused = yield* Effect.flip(
      bridge.update({ orgId, wakeupId, text: "Checking the loading slot." }),
    );
    assert.strictEqual(refused.reason, "withheld");
    assert.strictEqual(
      refused.message,
      "Not shown, for a reason Avalon Flow didn't give; your message stays as it was posted. Don't try the same update again.",
    );
    assert.deepStrictEqual(yield* posted, before);
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "a progress update restarts the working timer when its old deadline falls during the post",
  () =>
    Effect.gen(function* () {
      const posting = yield* Deferred.make<void>();
      const finishPost = yield* Deferred.make<void>();
      const { bridge, services, orgId, wakeupId, chatId } = yield* setupSend({
        ask: "Is the loading slot booked?",
        beforeReply: Deferred.succeed(posting, undefined).pipe(
          Effect.andThen(Deferred.await(finishPost)),
        ),
      });
      const update = yield* bridge
        .update({ orgId, wakeupId, text: "Checking the loading slot." })
        .pipe(Effect.forkScoped);
      yield* Deferred.await(posting);
      yield* TestClock.adjust("2 minutes");
      yield* Deferred.succeed(finishPost, undefined);
      yield* Fiber.join(update);
      yield* TestClock.adjust("1 second");
      const presence = Context.get(services, AvalonPresence);
      const state = () =>
        presence.lines(orgId, chatId).find((row) => row.wakeupId === wakeupId)?.state;
      assert.notStrictEqual(state(), "stalled");
      yield* TestClock.adjust("119 seconds");
      assert.strictEqual(state(), "stalled");
    }).pipe(Effect.provide(layer)),
);

it.effect("a progress update retried through the post gate returns the stored message", () =>
  Effect.gen(function* () {
    const { bridge, services, identity, orgId, wakeupId, chatId, sql, posted } = yield* setupSend({
      ask: "Is the loading slot booked?",
    });
    const body = "Checking the loading slot.";
    const shown = yield* bridge.update({ orgId, wakeupId, text: body });
    const [row] = yield* sql<{ key: string }>`
      SELECT substr(client_message_id, 6) AS key FROM avalon_messages WHERE source_wakeup_id = ${wakeupId}`;
    const agent = Option.getOrThrow(yield* identity.agentForWakeup({ orgId, wakeupId }));
    const [retried] = yield* Context.get(services, AvalonLevelGate).postReply(
      agent,
      chatId,
      [
        {
          body,
          clientMessageId: row!.key,
          intent: "answer",
          placeReplyFigures: true,
          silent: true,
        },
      ],
      () => Effect.void,
    );
    assert.strictEqual(retried?.messageId, shown.messageId);
    assert.deepStrictEqual(
      (yield* posted).map((row) => row.body),
      [body],
    );
  }).pipe(Effect.provide(layer)),
);

it.effect.each([
  { kind: "reaction", ask: "The loading slot is booked.", reaction: "👍" as const },
  { kind: "question", ask: "Is the loading slot booked?" },
  { kind: "tap", ask: "Pick one", event: WAKE_KINDS["widget.action"].event! },
  { kind: "answered question", ask: "Is the loading slot booked?" },
  { kind: "trigger" },
  { kind: "private trigger" },
  { kind: "quiet", event: WAKE_KINDS["bills.read"].event! },
])("a quiet call respects the $kind lane", ({ kind, ...input }) =>
  Effect.gen(function* () {
    const journalLines: Array<string> = [];
    const {
      bridge,
      orgId,
      wakeupId,
      runId,
      complete,
      posted,
      sql,
      fake,
      owner,
      text: reply,
    } = yield* setupSend({ ...input, journalLines });
    const skip = bridge.skip({ orgId, wakeupId, note: "No update." });
    if (kind === "private trigger") yield* markPrivate({ orgId, wakeupId }, owner.personId);
    if (kind === "trigger" || kind === "private trigger") {
      fake.items = [text("draft", 1, reply, runId)];
    }
    if (kind === "answered question") {
      fake.items = [
        text("answer", 1, reply, runId),
        tool("skip", 2, "mcp__avalon__avalon_skip", runId),
      ];
    }
    const refused = kind === "question" || kind === "tap";
    if (refused) {
      assert.strictEqual(
        (yield* Effect.flip(skip)).message,
        "Not ended: someone here is waiting on your answer; write it as plain text.",
      );
      fake.items = [text("answer", 1, reply, runId)];
    } else {
      yield* skip;
      if (kind === "trigger")
        assert.strictEqual(
          (yield* Effect.flip(bridge.send({ orgId, wakeupId, text: reply, level: "now" }))).message,
          "Nothing was sent: this turn already ended with avalon_skip.",
        );
    }
    yield* complete;
    const spoken = refused || kind === "answered question";
    assert.deepStrictEqual(
      (yield* posted).map((row) => row.body),
      spoken ? [reply] : [],
    );
    assert.strictEqual(yield* endingOf(sql, wakeupId), spoken ? "text" : "skipped");
    assert.strictEqual(
      journalLines.includes("Skipped: No update."),
      !refused && kind !== "private trigger",
    );
    if (kind === "private trigger") assert.deepStrictEqual(journalLines, []);
    if (kind === "trigger") assert.include(journalLines, `Not sent: ${cutLabel(reply)}`);
    assert.strictEqual(fake.rescues, 0);
  }).pipe(Effect.provide(layer)),
);

// A stranger's issue: its seat has neither avalon_send nor avalon_skip, so a nudge could not be obeyed.
const outsideTriageEvent = () =>
  Effect.succeed((base: WakeupEventBase): AvalonEvent => ({
    ...base,
    _tag: "github",
    provenance: { _tag: "system" },
    deliveryId: "poll:triage:acme/app#9",
    eventName: "issues",
    repo: "acme/app",
    summary: "triage on acme/app#9 by stranger-gh",
    trigger: {
      key: "triage:acme/app#9",
      kind: "triage",
      item: "issue",
      number: 9,
      url: "https://github.com/acme/app/issues/9",
      title: "Typo in the README",
      author: "stranger-gh",
      association: "NONE",
      inside: false,
      text: "The README says recieve.",
    },
  }));

it.effect.each([
  { input: "empty", ending: "none" },
  { input: "failed", ending: "failed" },
  { input: "before a tool", ending: "none" },
  { input: "final draft", ending: "nudged_neither" },
  { input: "final draft", close: "skip", ending: "nudged_skipped" },
  { input: "final draft", close: "send", ending: "nudged_sent" },
  { input: "check-in", close: "send", ending: "nudged_sent" },
  { input: "skipped draft", ending: "skipped" },
  { input: "owed with text", ending: "notice" },
  { input: "owed without text", ending: "notice" },
  { input: "owed without text", close: "send", ending: "rescued_sent" },
  { input: "outside triage draft", ending: "none" },
] as const)("settles send voice from the structure of the turn ($input, $ending)", (row) =>
  Effect.gen(function* () {
    const owed = row.input.startsWith("owed");
    const {
      bridge,
      orgId,
      wakeupId,
      runId,
      sql,
      complete,
      projectId,
      posted,
      fake,
      text: body,
    } = yield* setupSend({
      sendOnly: row.input === "check-in" ? true : "default",
      ...(owed ? { event: WAKE_KINDS["task.finished"].event! } : {}),
      ...(row.input === "check-in" ? { event: checkInEvent("checkin-morning") } : {}),
      ...(row.input === "outside triage draft" ? { event: outsideTriageEvent } : {}),
    });
    const reply = row.input === "check-in" ? `## Needs you\n\n${body}` : body;
    if (row.input !== "empty" && row.input !== "owed without text")
      fake.items = [text("draft", 1, reply, runId)];
    if (row.input === "skipped draft") yield* bridge.skip({ orgId, wakeupId });
    if (row.input === "check-in")
      fake.onFollowUp = posted.pipe(
        Effect.map((rows) => assert.deepStrictEqual(rows, [])),
        Effect.orDie,
      );
    if (row.input === "before a tool")
      fake.items = [...fake.items, tool("read", 2, "mcp__avalon__record_get", runId)];
    if ("close" in row)
      fake.onFollowUp =
        row.close === "skip"
          ? bridge.skip({ orgId, wakeupId }).pipe(Effect.orDie, Effect.asVoid)
          : (fake.onFollowUp ?? Effect.void).pipe(
              Effect.andThen(
                bridge.send({ orgId, wakeupId, text: reply, level: "now" }).pipe(
                  Effect.asVoid,
                  // A check-in's text goes back once for its page; with none, it goes as written.
                  Effect.catchIf(
                    (back) => row.input === "check-in" && back.reason === "page owed",
                    () => Effect.void,
                  ),
                ),
              ),
              Effect.orDie,
            );
    if (row.input === "failed") {
      yield* bridge.complete({ orgId, wakeupId, projectId, rootRunId: runId, rescue: false });
      const lane = Option.getOrThrow(yield* bridge.lane({ orgId, agentId, wakeupId }));
      yield* bridge.failed({ orgId, wakeupId, lane, outcome: "replied" });
    } else yield* complete;
    assert.strictEqual(yield* endingOf(sql, wakeupId), row.ending);
    assert.deepStrictEqual(
      (yield* posted).map((post) => post.body),
      row.input === "failed" || ("close" in row && row.close === "send")
        ? [reply]
        : row.ending === "notice"
          ? ["Ada finished this and sent no word on it."]
          : [],
    );
    if (row.input === "check-in") {
      assert.deepStrictEqual(
        yield* sql`SELECT form FROM avalon_messages
        WHERE org_id = ${orgId} AND source_wakeup_id = ${wakeupId} AND author_kind = 'agent' ORDER BY seq`,
        [{ form: "brief" }],
      );
    }
    assert.lengthOf(fake.prompts, ["none", "failed", "skipped"].includes(row.ending) ? 0 : 1);
    if (owed) assert.match(fake.prompts[0]!, /is waiting on this.*avalon_send\.$/);
    else if (row.input === "final draft")
      assert.match(fake.prompts[0]!, /what you just wrote reached no one/);
  }).pipe(Effect.provide(layer)),
);

it.effect.each(["mixed", "steered"] as const)(
  "text reaches the lane once a person is part of a check-in (%s)",
  (kind) =>
    Effect.gen(function* () {
      const {
        bridge,
        orgId,
        wakeupId,
        posted,
        sql,
        fake,
        runId,
        chatId,
        owner,
        chats,
        begin,
        complete,
        text: body,
      } = yield* setupSend({ sendOnly: "default", event: checkInEvent("checkin-afternoon") });
      const lane = () =>
        bridge.lane({ orgId, agentId, wakeupId }).pipe(Effect.map(Option.getOrThrow));
      const message = yield* chats.send(owner, {
        chatId,
        clientMessageId: "loading-slot-ask",
        body: "Is it booked?",
      });
      const eventId = AvalonEventId.make(`message:${message.messageId}:${agentId}`);
      yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json, received_at, queued_at, state, wakeup_id)
        VALUES (${eventId}, ${orgId}, ${agentId}, 'chat.message', 'P1',
          ${JSON.stringify({ chatId, messageId: message.messageId, provenance: message.author })}, 0, 0, 'claimed', ${wakeupId})`;
      yield* sql`UPDATE avalon_wakeups SET event_ids = json_insert(event_ids, '$[#]', ${eventId})
        WHERE org_id = ${orgId} AND wakeup_id = ${wakeupId}`;
      if (kind === "mixed") {
        yield* bridge.end({ orgId, agentId, wakeupId });
        yield* begin;
        fake.items = [text("reply", 1, body, runId)];
      } else {
        yield* bridge.steered(orgId, wakeupId, { n: 1, eventIds: [eventId] });
        fake.items = [
          text("before", 1, "Checking the gate.", runId),
          steered("steer", 2, wakeupId, runId),
          text("reply", 3, body, runId),
        ];
      }
      assert.strictEqual((yield* lane()).voice, "text");
      yield* complete;
      assert.deepStrictEqual(
        (yield* posted).map((post) => post.body),
        [body],
      );
      assert.strictEqual(yield* endingOf(sql, wakeupId), "text");
      assert.lengthOf(fake.prompts, 0);
      // Someone spoke in it: the turn answers them, and isn't judged on a page.
    }).pipe(Effect.provide(layer)),
);

it.effect.each([
  "its page first",
  "its page on the second go",
  "text again",
  "nothing back",
  "avalon_visual refused",
  "a file with it",
  "skipped after page owed",
] as const)(
  "a check-in told to post its page: text alone goes back once, then stands in with headings and Health counts it (%s)",
  (go) =>
    Effect.gen(function* () {
      const { bridge, orgId, wakeupId, complete, sql, posted, chatId, fake } = yield* setupSend({
        sendOnly: "default",
        event: checkInEvent("checkin-afternoon"),
      });
      const text = "Clients: Orbit Dental went quiet.\n\nWork: two reviews wait.";
      const headed = "## Clients\nOrbit Dental went quiet.\n\n## Work\ntwo reviews wait.";
      // As `AvalonChatService.visual` stages a turn's page for the reply it goes under.
      const page = sql`INSERT INTO avalon_turn_figures (org_id, figure_id, wakeup_id, agent_id, chat_id,
          kind, embed_json, client_message_id, attachment_id, created_at)
        VALUES (${orgId}, 'f_testpage02', ${wakeupId}, ${agentId}, ${chatId}, 'visual',
          ${JSON.stringify({ _tag: "visual", title: "Afternoon", attachmentId: "avalon-page-2", height: 360 })},
          ${`${STORED_ID.visual}page2`}, 'avalon-page-2', 0)`;
      const takeaway = "Orbit Dental went quiet; two reviews wait.";
      const send = (words: string) => bridge.send({ orgId, wakeupId, text: words, level: "now" });
      if (go === "its page first") {
        yield* page;
        yield* send(text);
      } else if (go === "avalon_visual refused") {
        yield* bridge.pageFailed(threadId);
        yield* send(text);
      } else if (go === "a file with it") {
        // A post with a file is already made: it goes as it is, file and all.
        yield* bridge.send({
          orgId,
          wakeupId,
          text,
          level: "now",
          attachments: [
            {
              type: "file",
              id: "avalon-file-report-0001",
              name: "Afternoon report.pdf",
              mimeType: "application/pdf",
              sizeBytes: 2048,
            },
          ],
        });
      } else {
        const back = yield* Effect.flip(send(text));
        assert.strictEqual(back.reason, "page owed");
        assert.deepStrictEqual(yield* posted, []);
        if (go === "its page on the second go") {
          yield* page;
          yield* send(takeaway);
        }
        if (go === "text again") {
          yield* send(text);
          // No third go: the one message is sent.
          assert.strictEqual((yield* Effect.flip(send(takeaway))).reason, "already sent");
        }
        if (go === "skipped after page owed") {
          // Its kept text would be lost to a skip: refused, and the text still posts at the end.
          const skipped = yield* Effect.flip(bridge.skip({ orgId, wakeupId }));
          assert.strictEqual(skipped.reason, "page owed");
        }
      }
      yield* complete;
      const pageLine = "```avalon_visual Afternoon\nf_testpage02\n```";
      assert.deepStrictEqual(
        (yield* posted).map((post) => post.body),
        [
          go === "its page first"
            ? `${pageLine}\n\n${text}`
            : go === "its page on the second go"
              ? `${pageLine}\n\n${takeaway}`
              : headed,
        ],
      );
      assert.lengthOf(fake.prompts, 0);
    }).pipe(Effect.provide(layer)),
);

it.effect.each(["nothing more", "an answer"] as const)(
  "a check-in's kept text posts as when it was sent, and a message after it keeps its own answer (%s)",
  (after) =>
    Effect.gen(function* () {
      const { bridge, orgId, wakeupId, complete, sql, posted, fake, runId, chats, owner, chatId } =
        yield* setupSend({ sendOnly: "default", event: checkInEvent("checkin-afternoon") });
      const words = "Clients: Orbit Dental went quiet.\n\nWork: two reviews wait.";
      assert.strictEqual(
        (yield* Effect.flip(bridge.send({ orgId, wakeupId, text: words, level: "now" }))).reason,
        "page owed",
      );
      // The person writes while the run goes on; the agent says nothing more.
      const message = yield* chats.send(owner, {
        chatId,
        clientMessageId: "kept-text-ask",
        body: "Is it booked?",
      });
      const eventId = AvalonEventId.make(`message:${message.messageId}:${agentId}`);
      yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json, received_at, queued_at, state, wakeup_id)
      VALUES (${eventId}, ${orgId}, ${agentId}, 'chat.message', 'P1',
        ${JSON.stringify({ chatId, messageId: message.messageId, provenance: message.author })}, 0, 0, 'claimed', ${wakeupId})`;
      yield* sql`UPDATE avalon_wakeups SET event_ids = json_insert(event_ids, '$[#]', ${eventId})
      WHERE org_id = ${orgId} AND wakeup_id = ${wakeupId}`;
      yield* bridge.steered(orgId, wakeupId, { n: 1, eventIds: [eventId] });
      const answer = "Yes, the loading slot is booked for 11:00.";
      fake.items = [
        steered("steer", 2, wakeupId, runId),
        ...(after === "an answer" ? [text("answer", 3, answer, runId)] : []),
      ];
      yield* complete;
      // One message, as the check-in would have posted it then; the answer to the question after
      // it is its own, and only that answer marks the question answered.
      assert.deepStrictEqual(
        (yield* posted).map((post) => post.body),
        [
          "## Clients\nOrbit Dental went quiet.\n\n## Work\ntwo reviews wait.",
          ...(after === "an answer" ? [answer] : []),
        ],
      );
      const [asked] = yield* sql<{ repliedAt: number | null }>`SELECT replied_at AS "repliedAt"
      FROM avalon_events WHERE event_id = ${eventId}`;
      assert.strictEqual(asked?.repliedAt !== null, after === "an answer");
    }).pipe(Effect.provide(layer)),
);

it.effect("a turn a person typed is never sent back for a page", () =>
  Effect.gen(function* () {
    const { bridge, orgId, wakeupId, complete, posted, text } = yield* setupSend({
      sendOnly: "default",
      ask: "How did the afternoon go?",
    });
    yield* bridge.send({ orgId, wakeupId, text, level: "now" });
    yield* complete;
    assert.deepStrictEqual((yield* posted).map((post) => post.body).at(-1), text);
  }).pipe(Effect.provide(layer)),
);

it.effect.each([false, true])(
  "an accepted send still owns the wake-up after bridge recovery (later steer: %s)",
  (laterSteer) =>
    Effect.gen(function* () {
      const {
        bridge,
        orgId,
        wakeupId,
        begin,
        complete,
        posted,
        sql,
        fake,
        runId,
        text: body,
      } = yield* setupSend({ ask: "Is the loading slot booked?" });
      const request = { orgId, wakeupId, text: body, level: "now" } as const;
      const sent = yield* bridge.send(request);
      yield* bridge.end({ orgId, agentId, wakeupId });
      yield* begin;
      if (laterSteer) {
        assert.strictEqual(
          (yield* Effect.flip(bridge.send({ ...request, level: "quiet" }))).reason,
          "already sent",
        );
        assert.deepStrictEqual(yield* bridge.send(request), sent);
      }
      const reply = "There is another loading slot tomorrow.";
      fake.items = [
        text("final", 2, "The gate opens at 11:00.", runId),
        ...(laterSteer
          ? [steered("later", 3, wakeupId, runId), text("reply", 4, reply, runId)]
          : []),
      ];
      yield* complete;
      assert.deepStrictEqual(
        (yield* posted).map((post) => post.body),
        laterSteer ? [body, reply] : [body],
      );
      assert.strictEqual(yield* endingOf(sql, wakeupId), "sent");
      assert.lengthOf(fake.prompts, 0);
    }).pipe(Effect.provide(layer)),
);

it.effect("a send waiting on the person's Stop fence posts nothing", () =>
  Effect.gen(function* () {
    const { bridge, orgId, wakeupId, posted, sql, text: body } = yield* setupSend({});
    const marked = yield* Deferred.make<void>();
    const started = yield* Deferred.make<void>();
    const stop = yield* sql
      .withTransaction(
        Effect.gen(function* () {
          yield* sql`UPDATE avalon_events SET state = 'done', json = json_set(json, '$._personStopped', 1)
          WHERE org_id = ${orgId} AND wakeup_id = ${wakeupId} AND state = 'claimed'`;
          yield* Deferred.succeed(marked, undefined);
          yield* Deferred.await(started);
        }),
      )
      .pipe(Effect.forkScoped);
    yield* Deferred.await(marked);
    const send = yield* Deferred.succeed(started, undefined).pipe(
      Effect.andThen(bridge.send({ orgId, wakeupId, text: body, level: "quiet" })),
      Effect.result,
      Effect.forkScoped,
    );
    yield* Fiber.join(stop);
    const outcome = yield* Fiber.join(send);
    assert.deepStrictEqual(yield* posted, []);
    assert.strictEqual(outcome._tag, "Failure");
  }).pipe(Effect.provide(layer)),
);

it.effect("an explicit send repeating an already posted message names the repeat", () =>
  Effect.gen(function* () {
    const { bridge, orgId, wakeupId, posted, services, chatId, text: body } = yield* setupSend({});
    const identity = Context.get(services, AvalonIdentity);
    const lead = Option.getOrThrow(yield* identity.agentForWakeup({ orgId, wakeupId }));
    yield* Context.get(services, AvalonLevelGate).post(lead, {
      chatId,
      clientMessageId: "tidewater-slot-update",
      intent: "evidence",
      body,
    });
    const refusal = yield* Effect.flip(bridge.send({ orgId, wakeupId, text: body, level: "now" }));
    assert.strictEqual(refusal.reason, "repeat");
    let prepareCalls = 0;
    const refusalWithFiles = yield* Effect.flip(
      bridge.send({
        orgId,
        wakeupId,
        text: body,
        level: "now",
        requestedFileIds: ["file-repeat-1"],
        prepareAttachments: () =>
          Effect.sync(() => {
            prepareCalls += 1;
            return { attachments: [], drop: () => Effect.void };
          }),
      }),
    );
    assert.strictEqual(refusalWithFiles.reason, "repeat");
    assert.strictEqual(prepareCalls, 0);
    assert.deepStrictEqual(
      (yield* posted).map((post) => post.body),
      [body],
    );
  }).pipe(Effect.provide(layer)),
);

it.effect.each(["quiet", "non-owner check-in", "no check-in"] as const)(
  "refuses an explicit send: %s",
  (reason) =>
    Effect.gen(function* () {
      const { bridge, orgId, wakeupId, posted, text } = yield* setupSend(
        reason === "quiet"
          ? { event: WAKE_KINDS["bills.read"].event! }
          : reason === "non-owner check-in"
            ? {
                lane: "own-group",
                event: () =>
                  Effect.succeed((base) => ({
                    ...base,
                    _tag: "pulse",
                    provenance: { _tag: "system" },
                    chatId: AvalonChatId.make("group"),
                    factKeys: ["task_late:W-1:due=0"],
                  })),
              }
            : {},
      );
      const send = bridge.send({
        orgId,
        wakeupId,
        text,
        level: reason.endsWith("check-in") ? "check_in" : "now",
      });
      assert.strictEqual((yield* Effect.flip(send)).reason, reason);
      assert.deepStrictEqual(yield* posted, []);
    }).pipe(Effect.provide(layer)),
);

const seedSendCheckIn = Effect.fn("test.seedSendCheckIn")(function* (
  orgId: PersonIdentity["orgId"],
  personId: PersonIdentity["personId"],
  chatId: AvalonChatId,
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO scheduled_tasks (task_id, title, prompt, enabled, schedule_json,
    project_id, workspace_strategy_json, model_selection_json, runtime_mode, interaction_mode,
    created_by, creation_source, created_at, updated_at, last_run_status, run_count, next_run_at)
    VALUES ('task-morning', 'Morning check-in', 'Check in', 1,
      '{"type":"fixed_time","timeOfDay":"09:00","weekdays":[1,2,3,4,5]}', 'project', '{}', '{}',
      'approval-required', 'plan', 'system', 'server', ${DateTime.formatIso(at)}, ${DateTime.formatIso(at)}, 'never', 0,
      '1970-01-02T09:00:00.000Z')`;
  yield* sql`INSERT INTO avalon_schedules (task_id, org_id, schedule_id, agent_id, chat_id,
    source_event, said_by, audience, content_sha256, inbox_thread_id, created_at, updated_at, check_in)
    VALUES ('task-morning', ${orgId}, 'checkin-morning', ${agentId}, ${chatId},
      'avalon-seed', ${personId}, 'owner_only', 'hash', 'inbox', 0, 0, 1)`;
});

it.effect.each([
  { kind: "trigger", level: "quiet", silent: 1 },
  { kind: "person", level: "quiet", silent: 0 },
  { kind: "person", level: "check_in", silent: 0 },
  { kind: "mixed person and pulse", level: "quiet", silent: 0 },
  { kind: "person after an update", level: "quiet", silent: 0 },
] as const)(
  "a send posts once at the turn's effective level ($kind, $level)",
  ({ kind, level, silent }) =>
    Effect.gen(function* () {
      const {
        bridge,
        orgId,
        wakeupId,
        sql,
        text: body,
        complete,
        owner,
        direct,
        fake,
        runId,
        posted,
      } = yield* setupSend({
        sendOnly: "default",
        ...(kind === "trigger" ? {} : { ask: "Is the loading slot booked?" }),
        ...(kind === "mixed person and pulse"
          ? {
              event: ({ owner, message }) =>
                Effect.gen(function* () {
                  const avalon = yield* Avalon.AvalonServer;
                  const services = Option.getOrThrow(avalon.services);
                  yield* Context.get(services, AvalonEventQueue.AvalonEventQueue).enqueue({
                    _tag: "pulse",
                    eventId: AvalonEventId.make("loading-slot-pulse"),
                    orgId: owner.orgId,
                    agentId,
                    receivedAt: yield* DateTime.now,
                    dedupeKey: null,
                    provenance: { _tag: "system" },
                    factKeys: ["task_late:W-1:due=0"],
                  });
                  return (base: WakeupEventBase): AvalonEvent => ({
                    ...base,
                    _tag: "chat.message",
                    provenance: message!.author,
                    chatId: message!.chatId,
                    messageId: message!.messageId,
                  });
                }).pipe(Effect.orDie),
            }
          : {}),
      });
      if (level === "check_in") yield* seedSendCheckIn(orgId, owner.personId, direct.chatId);
      const request = { orgId, wakeupId, text: `The log contains NO_REPLY. ${body}`, level };
      const update =
        kind === "person after an update"
          ? yield* bridge.send({ orgId, wakeupId, text: "Checking the slot.", level: "update" })
          : undefined;
      const updated = update !== undefined && "shown" in update ? [update.messageId] : [];
      assert.lengthOf(updated, kind === "person after an update" ? 1 : 0);
      const first = yield* bridge.send(request);
      assert.isTrue("sent" in first);
      assert.deepStrictEqual(
        yield* sql`SELECT silent, message_id AS id FROM avalon_messages
        WHERE source_wakeup_id = ${wakeupId} AND author_kind = 'agent' ORDER BY seq`,
        [
          ...updated.map((id) => ({ silent: 1, id })),
          { silent, id: "sent" in first ? first.messageId : null },
        ],
      );
      assert.deepStrictEqual(
        yield* sql`SELECT hold_id FROM avalon_held_posts WHERE org_id = ${orgId}`,
        [],
      );
      if (kind !== "trigger") {
        assert.deepStrictEqual(
          yield* sql`SELECT tag, replied_at IS NOT NULL AS answered FROM avalon_events
            WHERE wakeup_id = ${wakeupId} ORDER BY tag`,
          kind !== "mixed person and pulse"
            ? [{ tag: "chat.message", answered: 1 }]
            : [
                { tag: "chat.message", answered: 1 },
                { tag: "pulse", answered: 1 },
              ],
        );
      }
      assert.deepStrictEqual(yield* bridge.send(request), first);
      yield* bridge.skip({ orgId, wakeupId });
      fake.items = [
        tool("send", 1, "mcp__avalon__avalon_send", runId),
        text("final", 2, "The gate opens at 11:00.", runId),
      ];
      yield* complete;
      assert.deepStrictEqual(
        (yield* posted).map((post) => post.body),
        [...(updated.length > 0 ? ["Checking the slot."] : []), request.text],
      );
      assert.strictEqual(yield* endingOf(sql, wakeupId), "sent");
      assert.strictEqual(
        (yield* Effect.flip(bridge.send({ ...request, text: "Changed." }))).reason,
        "already sent",
      );
    }).pipe(Effect.provide(layer)),
);

it.effect.each([false, true])(
  "a send suppresses held text before and after it, except a later steer (%s)",
  (steer) =>
    Effect.gen(function* () {
      const {
        bridge,
        orgId,
        wakeupId,
        text: sent,
        fake,
        runId,
        complete,
        posted,
        owner,
      } = yield* setupSend({ ask: "How is the loading slot?" });
      const before = text("before", 1, "The slot had been free.\n\nThe team checked it.", runId);
      yield* Queue.offer(fake.live, itemEvent(before));
      yield* bridge.send({ orgId, wakeupId, text: sent, level: "now" });
      fake.items = [
        before,
        tool("send", 2, "mcp__avalon__avalon_send", runId),
        text("after", 3, "The gate opens at 11:00.", runId),
        ...(steer
          ? [
              steered("steer", 4, wakeupId, runId),
              text("later", 5, "Pears are fine.\n\nWe have enough.", runId),
            ]
          : []),
      ];
      if (steer) yield* bridge.steered(owner.orgId, wakeupId, { n: 1, eventIds: [] });
      yield* complete;
      assert.deepStrictEqual(
        (yield* posted).map((row) => row.body),
        steer ? [sent, "Pears are fine.", "We have enough."] : [sent],
      );
    }).pipe(Effect.provide(layer)),
);

it.effect("an explicit check-in send waits in the same queue as a relay", () =>
  Effect.gen(function* () {
    const { bridge, owner, orgId, wakeupId, direct, sql, text, posted } = yield* setupSend({});
    yield* seedSendCheckIn(orgId, owner.personId, direct.chatId);
    const first = yield* bridge.send({ orgId, wakeupId, text, level: "check_in" });
    assert.isTrue("held" in first);
    if ("held" in first) assert.include(first.when, "Rhea's next check-in");
    assert.deepStrictEqual(yield* bridge.send({ orgId, wakeupId, text, level: "check_in" }), first);
    const holds = yield* leftOpen(orgId, owner.personId, { chatId: direct.chatId, shared: false });
    assert.lengthOf(holds, 1);
    assert.deepStrictEqual(
      yield* sql`SELECT body, deliver_at AS "deliverAt" FROM avalon_held_posts WHERE hold_id = ${holds[0]!}`,
      [{ body: text, deliverAt: Date.parse("1970-01-03T09:00:00.000Z") }],
    );
    assert.deepStrictEqual(yield* posted, []);
    // Held is answered: a restart that loses the run must not requeue it for a second hold.
    assert.deepStrictEqual(
      yield* sql`SELECT COUNT(*) AS count FROM avalon_events
        WHERE wakeup_id = ${wakeupId} AND replied_at IS NOT NULL`,
      [{ count: 1 }],
    );
  }).pipe(Effect.provide(layer)),
);

it.effect.each([true, false])(
  "a routine GitHub turn's quiet line waits for a check-in that reaches the owner (one on: %s)",
  (checkInOn) =>
    Effect.gen(function* () {
      const { bridge, owner, orgId, wakeupId, direct, text, posted } = yield* setupSend({
        event: () =>
          Effect.succeed((base: WakeupEventBase): AvalonEvent => ({
            ...base,
            _tag: "github",
            provenance: { _tag: "system" },
            deliveryId: "delivery-1",
            eventName: "issue_comment",
            repo: "acme/site",
            summary: "A comment on an issue.",
          })),
      });
      if (checkInOn) yield* seedSendCheckIn(orgId, owner.personId, direct.chatId);
      const sent = yield* bridge.send({ orgId, wakeupId, text, level: "quiet" });
      assert.strictEqual("held" in sent, checkInOn);
      assert.lengthOf(
        yield* leftOpen(orgId, owner.personId, { chatId: direct.chatId, shared: false }),
        checkInOn ? 1 : 0,
      );
      assert.lengthOf(yield* posted, checkInOn ? 0 : 1);
    }).pipe(Effect.provide(layer)),
);

it.effect.each([
  { mode: null, level: "quiet", checkInOn: false, reaches: false },
  { mode: null, level: "check_in", checkInOn: true, reaches: false },
  { mode: "github_only", level: "quiet", checkInOn: true, reaches: false },
  { mode: "github_only", level: "now", checkInOn: false, reaches: true },
  { mode: "github_only", level: "now", checkInOn: true, reaches: true, quietHours: true },
  { mode: "check_in", level: "quiet", checkInOn: false, reaches: true },
] as const)(
  "a github_only repo's routine turn reaches the owner only at level now ($mode, $level, check-in: $checkInOn)",
  ({ mode, level, checkInOn, reaches, ...options }) =>
    Effect.gen(function* () {
      const { bridge, owner, orgId, wakeupId, direct, sql, text, posted } = yield* setupSend({
        event: () =>
          Effect.succeed((base: WakeupEventBase): AvalonEvent => ({
            ...base,
            _tag: "github",
            provenance: { _tag: "system" },
            deliveryId: "poll:call:acme/site#3",
            eventName: "issue_comment",
            repo: "Acme/Site",
            summary: "/avalon on acme/site#3",
            trigger: {
              key: "call:acme/site#3",
              kind: "call",
              item: "issue",
              number: 3,
              url: "https://github.com/acme/site/issues/3",
              title: "Broken footer",
              author: "rhea-gh",
              association: "OWNER",
              inside: true,
              text: "/avalon fix the footer",
            },
          })),
      });
      if ("quietHours" in options) {
        yield* sql`UPDATE avalon_people SET quiet_hours_json='{"from":"22:00","to":"08:00"}'
          WHERE org_id=${orgId} AND person_id=${owner.personId}`;
        assert.strictEqual(yield* personHoldNow(orgId, owner.personId), "quiet");
      }
      if (mode !== null)
        yield* sql`INSERT INTO avalon_github_repo_prefs (org_id, repo, watched, mentions, notify_mode, updated_at)
          VALUES (${orgId}, 'acme/site', 1, 0, ${mode}, 0)`;
      if (checkInOn) yield* seedSendCheckIn(orgId, owner.personId, direct.chatId);
      const sent = yield* bridge
        .send({ orgId, wakeupId, text, level })
        .pipe(Effect.flip, Effect.option);
      assert.strictEqual(
        Option.match(sent, { onNone: () => undefined, onSome: (error) => error.reason }),
        reaches ? undefined : "github only",
      );
      assert.lengthOf(yield* posted, reaches ? 1 : 0);
      assert.lengthOf(
        yield* leftOpen(orgId, owner.personId, { chatId: direct.chatId, shared: false }),
        0,
      );
      // Refused, the turn can still end cleanly.
      if (!reaches) assert.isString(yield* bridge.skip({ orgId, wakeupId }));
    }).pipe(Effect.provide(layer)),
);

it.effect.each([false, true])(
  "GitHub sends to owners only, including after a teammate joins (joined: %s)",
  (joined) =>
    Effect.gen(function* () {
      const { bridge, owner, orgId, wakeupId, direct, sql, text } = yield* setupSend({
        event: () =>
          Effect.succeed((base: WakeupEventBase): AvalonEvent => ({
            ...base,
            _tag: "github",
            provenance: { _tag: "system" },
            deliveryId: "delivery-1",
            eventName: "issue_comment",
            repo: "acme/site",
            summary: "An issue comment.",
          })),
      });
      const target = AvalonChatId.make("github-group");
      const at = "1970-01-01T00:00:00.000Z";
      yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, last_seq, created_at)
      VALUES (${target}, ${orgId}, 'team_group', 0, ${at})`;
      yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, agent_id, role, joined_at)
      VALUES ('gh-owner', ${orgId}, ${target}, 'person', ${owner.personId}, NULL, 'owner', ${at}),
             ('gh-lead', ${orgId}, ${target}, 'agent', NULL, ${agentId}, 'member', ${at})`;
      const prefs = { orgId, repo: "acme/site", notifyMode: "chat", notifyChatId: target } as const;
      yield* setRepo(prefs, 0);
      assert.strictEqual((yield* repoRouting(orgId, prefs.repo)).notifyChatId, target);
      if (joined) {
        yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at)
        VALUES ('mate', ${orgId}, 'mate', 'Mate', ${at})`;
        yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
        VALUES ('gh-mate', ${orgId}, ${target}, 'person', 'mate', 'member', ${at})`;
        assert.include(yield* repoRouting(orgId, prefs.repo), {
          notifyMode: "check_in",
          notifyChatId: null,
        });
        assert.include(yield* Effect.flip(setRepo(prefs, 1)), { reason: "not_allowed" });
        assert.include(
          yield* Effect.flip(setRepo({ orgId, repo: prefs.repo, notifyMode: "chat" }, 2)),
          { reason: "not_allowed" },
        );
      }
      yield* bridge.send({ orgId, wakeupId, text, level: "now" });
      assert.deepStrictEqual(
        yield* sql`SELECT chat_id FROM avalon_messages WHERE org_id = ${orgId} AND body = ${text}`,
        [{ chat_id: joined ? direct.chatId : target }],
      );
    }).pipe(Effect.provide(layer)),
);

it.effect("a check-in send in a turn private to someone posts quietly, never held", () =>
  Effect.gen(function* () {
    const { bridge, owner, orgId, wakeupId, direct, sql, text, posted } = yield* setupSend({});
    yield* seedSendCheckIn(orgId, owner.personId, direct.chatId);
    yield* sql`INSERT INTO avalon_private_turns (org_id, wakeup_id, person_id, marked_at)
      VALUES (${orgId}, ${wakeupId}, ${owner.personId}, 0)`;
    const sent = yield* bridge.send({ orgId, wakeupId, text, level: "check_in" });
    assert.isFalse("held" in sent);
    assert.lengthOf(
      yield* leftOpen(orgId, owner.personId, { chatId: direct.chatId, shared: false }),
      0,
    );
    assert.deepStrictEqual(
      (yield* posted).map((row) => row.body),
      [text],
    );
  }).pipe(Effect.provide(layer)),
);

it.effect.each(["send", "split", "fallback"] as const)(
  "a due reminder rings even when held was requested, and attaches its card (%s)",
  (delivery) =>
    Effect.gen(function* () {
      const {
        bridge,
        orgId,
        wakeupId,
        services,
        sql,
        chatId,
        text: body,
        fake,
        runId,
        complete,
      } = yield* setupSend({
        event: WAKE_KINDS["deferral.due"].event!,
        sendOnly: "default",
      });
      const [event] = yield* sql<{
        id: AvalonEventId;
      }>`SELECT event_id AS id FROM avalon_events WHERE wakeup_id = ${wakeupId}`;
      const deliveryLayer = LeadDelivery.layer.pipe(
        Layer.provide(Layer.succeedContext(services)),
        Layer.provide(Layer.succeed(Scheduler.Scheduler, { register: () => Effect.void })),
      );
      const deliveries = Context.get(
        yield* Layer.build(deliveryLayer),
        LeadDelivery.AvalonLeadDelivery,
      );
      const widgetId = AvalonWidgetId.make("loading-slot-reminder");
      yield* deliveries.track({
        orgId,
        eventId: event!.id,
        kind: "reminder",
        agentId,
        chatId,
        widget: {
          widgetId,
          type: "avalon_reminder",
          state: {
            itemId: "item-1",
            title: "Book the loading slot",
            dueAt: DateTime.formatIso(at),
            status: "due",
          },
        },
        fallbackBody: "The loading-slot reminder is due.",
        deadlineAt: 600_000,
      });
      const split = delivery === "split";
      if (delivery !== "fallback") {
        const sent = yield* bridge.send({
          orgId,
          wakeupId,
          text: split ? `${body}\n\nWe have a driver.\n\nThey leave at noon.` : body,
          level: "check_in",
        });
        assert.isTrue("sent" in sent);
        fake.items = [text("final", 2, "The gate opens at 11:00.", runId)];
      }
      yield* complete;
      assert.strictEqual(yield* endingOf(sql, wakeupId), delivery === "fallback" ? "none" : "sent");
      assert.lengthOf(fake.prompts, 0);
      const now = yield* Clock.currentTimeMillis;
      yield* sql`UPDATE avalon_wakeups SET status = 'completed', ended_at = ${now} WHERE wakeup_id = ${wakeupId}`;
      yield* sql`UPDATE avalon_events SET state = 'done' WHERE wakeup_id = ${wakeupId}`;
      yield* deliveries.settle(orgId);
      assert.deepStrictEqual(
        yield* sql`SELECT m.silent, m.client_message_id AS key, m.body FROM avalon_messages m JOIN avalon_widgets w
        ON m.org_id = w.org_id AND m.message_id = w.message_id WHERE w.org_id = ${orgId} AND w.widget_id = ${widgetId}
        ORDER BY m.seq`,
        delivery === "fallback"
          ? [{ silent: 0, key: null, body: "The loading-slot reminder is due." }]
          : [
              {
                silent: split ? 1 : 0,
                key: `send:${STORED_ID.send}${wakeupId}${split ? "~b3" : ""}`,
                body: split ? "They leave at noon." : body,
              },
            ],
      );
    }).pipe(Effect.provide(layer)),
);

it.effect("a morning send makes the page, tells only named facts, and leaves text voice on", () =>
  Effect.gen(function* () {
    const keys = [1, 2].map((n) => `space_wait:kit:loans:${n}:waits:due=1969-12-18`);
    const { bridge, owner, orgId, wakeupId, chatId, sql, fake, runId, complete } = yield* setupSend(
      {
        event: checkInEvent("checkin-morning", { factKeys: keys }),
      },
    );
    // The second was given back since, so nothing says it and it isn't told.
    yield* lateInASpace(owner, ["Loading slot"]);
    for (const key of keys)
      yield* sql`INSERT INTO avalon_pulse_told (org_id, person_id, event_id, fact_key, sig, told_at)
        SELECT ${orgId}, ${owner.personId}, event_id, ${key}, 'late', 0
        FROM avalon_events WHERE wakeup_id = ${wakeupId}`;
    const lane = Option.getOrThrow(yield* bridge.lane({ orgId, agentId, wakeupId }));
    assert.strictEqual(lane.voice, "text");
    const sent = yield* bridge.send({
      orgId,
      wakeupId,
      level: "now",
      text: "## Needs you\n\nLoading slot is overdue.",
    });
    fake.items = [text("final", 2, "## Coming up\n\nA call at 11:00.", runId)];
    yield* complete;
    assert.deepStrictEqual(
      yield* sql`SELECT body, form, source_wakeup_id AS wakeup FROM avalon_messages
        WHERE chat_id = ${chatId} AND author_kind = 'agent' ORDER BY seq`,
      [{ body: "## Needs you\n\nLoading slot is overdue.", form: "brief", wakeup: wakeupId }],
    );
    assert.isTrue("sent" in sent);
    assert.deepStrictEqual(
      yield* sql`SELECT fact_key AS key FROM avalon_pulse_told WHERE org_id = ${orgId}
        AND fact_key IN ${sql.in(keys)} ORDER BY fact_key`,
      [{ key: keys[0] }],
    );
  }).pipe(Effect.provide(layer)),
);

const failureAsk = "Has Tidewater Freight paid the deposit?";
const failureReply = "Tidewater Freight paid the deposit on Tuesday.";

const expectWithheldNotice = Effect.fn("test.expectWithheldNotice")(function* (
  turn: Effect.Success<ReturnType<typeof setup>>,
  prefix: typeof STORED_ID.noReply | typeof STORED_ID.notPosted,
  body: string,
) {
  const { sql, owner, chatId, wakeupId } = turn;
  assert.deepStrictEqual(
    yield* sql<{ id: string; body: string }>`SELECT message_id AS id, body FROM avalon_messages
      WHERE org_id = ${owner.orgId} AND chat_id = ${chatId} AND author_kind = 'system'
      ORDER BY seq`,
    [{ id: `${prefix}${wakeupId}`, body }],
  );
});

it.effect(
  "a reply that can't be posted says why, and offers Retry only where sending again helps",
  () =>
    Effect.gen(function* () {
      const turn = yield* setup({ ask: failureAsk, leadName: "Finance" });
      const { fake, runId, complete, sql, owner, wakeupId } = turn;
      yield* sql`UPDATE avalon_agents SET retired_at = ${DateTime.formatIso(at)}
      WHERE org_id = ${owner.orgId} AND agent_id = ${agentId}`;
      yield* sql`UPDATE avalon_wakeups SET status = 'failed'
      WHERE org_id = ${owner.orgId} AND wakeup_id = ${wakeupId}`;
      fake.items = [text("a", 1, failureReply, runId)];
      yield* complete;
      yield* expectWithheldNotice(
        turn,
        STORED_ID.notPosted,
        "Finance's reply couldn't be posted: Finance has been retired, so nothing more will come from it here.",
      );
    }).pipe(Effect.provide(layer)),
);

it.effect("an ended lead thread tells the chat to send the message again", () =>
  Effect.gen(function* () {
    const turn = yield* setup({ ask: failureAsk, leadName: "Finance" });
    const { fake, runId, complete, sql, owner } = turn;
    yield* sql`UPDATE avalon_agent_threads SET ended_at = ${DateTime.formatIso(at)}
      WHERE org_id = ${owner.orgId} AND agent_id = ${agentId} AND thread_id = ${threadId}`;
    fake.items = [text("a", 1, failureReply, runId)];
    yield* complete;
    yield* expectWithheldNotice(
      turn,
      STORED_ID.noReply,
      "Finance's reply couldn't be posted: Finance was stopped before it finished. Send your message again.",
    );
  }).pipe(Effect.provide(layer)),
);

it.effect("a lead removed from a chat tells the chat to add Finance back", () =>
  Effect.gen(function* () {
    const turn = yield* setup({ ask: failureAsk, leadName: "Finance", lane: "own-group" });
    const { fake, runId, complete, sql, owner, chatId } = turn;
    yield* sql`UPDATE avalon_chat_members SET left_at = ${DateTime.formatIso(at)}
      WHERE org_id = ${owner.orgId} AND chat_id = ${chatId} AND agent_id = ${agentId}`;
    fake.items = [text("a", 1, failureReply, runId)];
    yield* complete;
    yield* expectWithheldNotice(
      turn,
      STORED_ID.notPosted,
      "Finance's reply couldn't be posted: Finance is no longer in this chat. Add Finance back to ask here.",
    );
  }).pipe(Effect.provide(layer)),
);

it.effect("a reply deleted while Finance writes gets a notice without Retry", () =>
  Effect.gen(function* () {
    let deleteReply = Effect.void;
    const turn = yield* setup({
      ask: failureAsk,
      leadName: "Finance",
      beforeExtend: Effect.suspend(() => deleteReply),
    });
    const { fake, runId, complete, sql, owner, chatId, wakeupId, identity, chats } = turn;
    const lead = Option.getOrThrow(
      yield* identity.agentForWakeup({ orgId: owner.orgId, wakeupId }),
    );
    const card = yield* chats.ask(lead, {
      chatId,
      clientMessageId: "deposit-card",
      question: "Where should I file the receipt?",
      options: [{ label: "Finance" }, { label: "Dispatch" }],
    });
    deleteReply = sql`UPDATE avalon_messages SET status = 'deleted'
      WHERE org_id = ${owner.orgId} AND chat_id = ${chatId}
        AND source_wakeup_id = ${wakeupId} AND widget_id = ${card.widgetId}
      RETURNING message_id`.pipe(
      Effect.map((rows) => assert.strictEqual(rows.length, 1)),
      Effect.asVoid,
      Effect.orDie,
    );
    fake.items = [text("a", 1, failureReply, runId)];
    yield* complete;
    yield* expectWithheldNotice(
      turn,
      STORED_ID.notPosted,
      "Finance's reply couldn't be posted: someone deleted it while Finance was still writing.",
    );
  }).pipe(Effect.provide(layer)),
);

it.effect("a rejected database write tells the chat to send the message again", () =>
  Effect.gen(function* () {
    const turn = yield* setup({ ask: failureAsk, leadName: "Finance" });
    const { fake, runId, complete, sql } = turn;
    yield* sql`CREATE TRIGGER refuse_agent_reply BEFORE INSERT ON avalon_messages
      WHEN NEW.author_kind = 'agent'
      BEGIN SELECT RAISE(ABORT, 'test write failure'); END`;
    fake.items = [text("a", 1, failureReply, runId)];
    yield* complete;
    yield* expectWithheldNotice(
      turn,
      STORED_ID.noReply,
      "Finance's reply couldn't be posted: Avalon Flow couldn't save it just now. Send your message again.",
    );
  }).pipe(Effect.provide(layer)),
);

it.effect("a floor that already gave another agent a turn gets a notice without Retry", () =>
  Effect.gen(function* () {
    const turn = yield* setup({ ask: failureAsk, leadName: "Finance", lane: "own-group" });
    const { fake, runId, complete, sql, owner, chatId, message, identity, chats } = turn;
    const dispatchId = AvalonAgentId.make("dispatch");
    const dispatchThread = ThreadId.make("dispatch-thread");
    const dispatchWakeup = AvalonWakeupId.make("dispatch-wakeup");
    yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
      VALUES (${dispatchId}, ${owner.orgId}, 'Dispatch', 'lead', ${owner.personId}, ${DateTime.formatIso(at)})`;
    yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, agent_id, role, joined_at)
      VALUES ('group-dispatch', ${owner.orgId}, ${chatId}, 'agent', ${dispatchId}, 'member', ${DateTime.formatIso(at)})`;
    yield* identity.registerAgentThread({
      orgId: owner.orgId,
      agentId: dispatchId,
      threadId: dispatchThread,
    });
    const dispatchDirect = yield* chats.createDirect(owner, {
      orgId: owner.orgId,
      agentId: dispatchId,
    });
    yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level, level_since, models_json, worker_projects_json, owner_chat_id)
      VALUES (${dispatchId}, ${owner.orgId}, 'Dispatch', 'L1', 0, '{}', '[]', ${dispatchDirect.chatId})`;
    yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, thread_id, model, started_at, status, event_ids, audience)
      VALUES (${dispatchWakeup}, ${owner.orgId}, ${dispatchId}, ${dispatchThread}, 'test', 0, 'running', '[]', 'owner_only')`;
    yield* sql`UPDATE avalon_floor_grants SET agent_id = ${dispatchId}
      WHERE org_id = ${owner.orgId} AND chat_id = ${chatId} AND agent_id = ${agentId}`;
    yield* sql`UPDATE avalon_floor_runs SET mention_queue = ${JSON.stringify([dispatchId])}
      WHERE org_id = ${owner.orgId} AND chat_id = ${chatId} AND opened_by = ${message!.messageId}`;
    yield* chats.send(
      Option.getOrThrow(
        yield* identity.agentForWakeup({ orgId: owner.orgId, wakeupId: dispatchWakeup }),
      ),
      {
        chatId,
        body: "The deposit cleared this morning.",
        clientMessageId: "dispatch-answer",
        intent: "answer",
      },
    );
    fake.items = [text("a", 1, failureReply, runId)];
    yield* complete;
    yield* expectWithheldNotice(
      turn,
      STORED_ID.notPosted,
      "Finance's reply couldn't be posted: another agent had already answered here.",
    );
  }).pipe(Effect.provide(layer)),
);

it.effect("a deleted chat keeps the failure warning and receives no attempted notice", () =>
  Effect.gen(function* () {
    let notices = 0;
    const logs: unknown[] = [];
    const { fake, runId, complete, sql, owner, chatId } = yield* setup({
      ask: failureAsk,
      leadName: "Finance",
      lane: "own-group",
      onNotice: () => notices++,
    });
    yield* sql.withTransaction(
      Effect.gen(function* () {
        yield* sql`DELETE FROM avalon_floor_grants WHERE org_id = ${owner.orgId} AND chat_id = ${chatId}`;
        yield* sql`DELETE FROM avalon_floor_runs WHERE org_id = ${owner.orgId} AND chat_id = ${chatId}`;
        yield* sql`DELETE FROM avalon_messages WHERE org_id = ${owner.orgId} AND chat_id = ${chatId}`;
        yield* sql`DELETE FROM avalon_read_state WHERE org_id = ${owner.orgId} AND chat_id = ${chatId}`;
        yield* sql`DELETE FROM avalon_chat_members WHERE org_id = ${owner.orgId} AND chat_id = ${chatId}`;
        yield* sql`DELETE FROM avalon_chats WHERE org_id = ${owner.orgId} AND chat_id = ${chatId}`;
      }),
    );
    fake.items = [text("a", 1, failureReply, runId)];
    yield* complete.pipe(
      Effect.provide(Logger.layer([Logger.make((entry) => logs.push(entry.message))])),
    );
    assert.deepStrictEqual(
      {
        notices,
        failures: logs.filter(
          (message) => Array.isArray(message) && message[0] === "Avalon reply completion failed",
        ).length,
      },
      { notices: 0, failures: 1 },
    );
  }).pipe(Effect.provide(layer)),
);

it.effect("NUL is removed from both the first and later parts of a reply", () =>
  Effect.gen(function* () {
    const { fake, runId, complete, posted } = yield* setup({ ask: failureAsk });
    fake.items = [
      text("a", 1, "Tidewater Freight paid the de\u0000posit on Tuesday.", runId),
      text("b", 2, "The total was 420 eu\u0000ros.", runId),
    ];
    yield* complete;
    assert.deepStrictEqual(
      (yield* posted).map(({ body, authorKind }) => ({ body, authorKind })),
      [
        { body: failureReply, authorKind: "agent" },
        { body: "The total was 420 euros.", authorKind: "agent" },
      ],
    );
  }).pipe(Effect.provide(layer)),
);

it.effect("an unknown refusal shows Retry and logs the rejecting error once", () =>
  Effect.gen(function* () {
    const logs: unknown[] = [];
    const turn = yield* setup({
      ask: failureAsk,
      leadName: "Finance",
      postError: new AvalonChatError({ reason: "invalid_state", message: "Invalid chat input." }),
    });
    const { fake, runId, complete, owner, wakeupId, chatId } = turn;
    fake.items = [
      text("a", 1, failureReply, runId),
      text("b", 2, "The total was 420 euros.", runId),
    ];
    yield* complete.pipe(
      Effect.andThen(complete),
      Effect.provide(
        Logger.layer([
          Logger.make((entry) => {
            if (entry.logLevel === "Warn") logs.push(entry.message);
          }),
        ]),
      ),
    );
    yield* expectWithheldNotice(
      turn,
      STORED_ID.noReply,
      "Finance's reply couldn't be posted: Avalon Flow couldn't post it for a reason it didn't expect, and logged why. Ask again, and if this line comes back, tell whoever looks after Avalon Flow.",
    );
    assert.deepStrictEqual(
      logs.filter(
        (message) =>
          Array.isArray(message) && message[0] === "Avalon reply withheld for an unknown reason",
      ),
      [
        [
          "Avalon reply withheld for an unknown reason",
          {
            orgId: owner.orgId,
            agentId,
            wakeupId,
            chatId,
            mode: "reply",
            reason: "invalid_state",
            message: "Invalid chat input.",
          },
        ],
      ],
    );
  }).pipe(Effect.provide(layer)),
);

describe("T3's secret request in a company chat", () => {
  const secretItem = (
    runId: RunId,
    secretStatus: "pending" | "saved" | "cancelled",
  ): OrchestrationV2TurnItem => ({
    ...base("secret-1", 2, runId),
    status: secretStatus === "pending" ? "waiting" : "completed",
    type: "secret_request",
    label: "GST portal password",
    reason: "To file this month's return.",
    secretStatus,
  });
  const cardOf = (sql: SqlClient.SqlClient) =>
    sql<{ type: string; awaiting: string; closed: string | null; state: string; body: string }>`
      SELECT w.type, w.awaiting_json AS awaiting, w.closed_at AS closed, w.state_json AS state,
        m.body FROM avalon_widgets w JOIN avalon_messages m ON m.message_id = w.message_id
      WHERE w.type = 'secret_request'`;
  const settled = (hub: AvalonChatHub["Service"], closed: boolean) =>
    Effect.gen(function* () {
      const all = yield* hub.subscribeAll;
      return yield* all.pipe(
        Stream.filter(
          (event) =>
            event.type === "widget.updated" &&
            event.widget.type === "secret_request" &&
            (event.widget.closedAt !== null) === closed,
        ),
        Stream.take(1),
        Stream.runDrain,
        Effect.forkScoped,
      );
    });

  it.effect(
    "a turn waiting on the owner's secret says it waits for them, never that it stalled",
    () =>
      Effect.gen(function* () {
        const { fake, runId, services, chatId, wakeupId, owner } = yield* setup({
          ask: "File the GST return.",
        });
        fake.items = [text("a", 3, "Filed.", runId)];
        const presence = Context.get(services, AvalonPresence);
        const line = () =>
          presence.lines(owner.orgId, chatId).find((row) => row.wakeupId === wakeupId);
        const opened = yield* settled(Context.get(services, AvalonChatHub), false);
        yield* Queue.offer(fake.live, itemEvent(secretItem(runId, "pending")));
        yield* Fiber.join(opened);
        // The owner may take most of an hour to find the password.
        yield* TestClock.adjust("10 minutes");
        assert.deepInclude(line(), { state: "working", label: "Waiting for you" });
        // Answered, the agent's own silence counts again.
        const closed = yield* settled(Context.get(services, AvalonChatHub), true);
        yield* Queue.offer(fake.live, itemEvent(secretItem(runId, "saved")));
        yield* Fiber.join(closed);
        yield* TestClock.adjust("119 seconds");
        assert.notStrictEqual(line()?.state, "stalled");
        yield* TestClock.adjust("2 seconds");
        assert.strictEqual(line()?.state, "stalled");
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "draws T3's card in the owner's chat waiting on them; answered, it says so and holds no value",
    () =>
      Effect.gen(function* () {
        const { fake, runId, complete, sql, services, owner, chatId, wakeupId } = yield* setup({
          ask: "File the GST return.",
        });
        const secret = "Invented-Pa55-7731";
        fake.items = [text("a", 3, "Filed.", runId)];
        const opened = yield* settled(Context.get(services, AvalonChatHub), false);
        yield* Queue.offer(fake.live, itemEvent(secretItem(runId, "pending")));
        yield* Fiber.join(opened);
        const [pending] = yield* cardOf(sql);
        assert.deepInclude(pending, { type: "secret_request", closed: null });
        assert.deepStrictEqual(JSON.parse(pending!.awaiting), [owner.personId]);
        // The chat list and the push read the card's message: what is asked, nothing typed.
        assert.strictEqual(pending!.body, "Asked for: GST portal password");
        assert.deepInclude(JSON.parse(pending!.state), {
          type: "secret_request",
          threadId,
          id: "secret-1",
          secretStatus: "pending",
        });
        const [row] = yield* sql<{ chatId: string }>`SELECT chat_id AS "chatId" FROM avalon_widgets
          WHERE type = 'secret_request'`;
        assert.strictEqual(row!.chatId, chatId);
        // Its message names the turn, so a push in quiet hours rings as that turn's answer does.
        const [source] = yield* sql<{ wakeupId: string | null }>`
          SELECT m.source_wakeup_id AS "wakeupId" FROM avalon_widgets w
          JOIN avalon_messages m ON m.message_id = w.message_id WHERE w.type = 'secret_request'`;
        assert.strictEqual(source!.wakeupId, wakeupId);

        // Even a request that somehow carried its value would not bring it here.
        const done = yield* settled(Context.get(services, AvalonChatHub), true);
        yield* Queue.offer(
          fake.live,
          itemEvent(Object.assign(secretItem(runId, "saved"), { secret })),
        );
        yield* Fiber.join(done);
        yield* complete;
        const [answered] = yield* cardOf(sql);
        assert.isNotNull(answered!.closed);
        assert.deepStrictEqual(JSON.parse(answered!.awaiting), []);
        assert.strictEqual(JSON.parse(answered!.state).secretStatus, "saved");
        // Nothing the company keeps holds it: messages, cards, events, search, push, records.
        const tables = yield* sql<{ name: string }>`SELECT name FROM sqlite_master
          WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`;
        for (const { name } of tables) {
          const rows = yield* sql.unsafe<Record<string, unknown>>(`SELECT * FROM "${name}"`);
          assert.notInclude(JSON.stringify(rows), secret, name);
        }
      }).pipe(Effect.provide(layer)),
  );

  it.effect("a request still waiting when the turn ends says it ended, and waits on no one", () =>
    Effect.gen(function* () {
      const { fake, runId, complete, sql, services } = yield* setup({ ask: "Log in for me." });
      fake.items = [text("a", 3, "I'll wait for it.", runId)];
      const opened = yield* settled(Context.get(services, AvalonChatHub), false);
      yield* Queue.offer(fake.live, itemEvent(secretItem(runId, "pending")));
      yield* Fiber.join(opened);
      yield* complete;
      const [card] = yield* cardOf(sql);
      assert.isNotNull(card!.closed);
      assert.deepStrictEqual(JSON.parse(card!.awaiting), []);
      assert.strictEqual(JSON.parse(card!.state).secretStatus, "cancelled");
    }).pipe(Effect.provide(layer)),
  );

  it.effect("a teammate's turn draws no card, and anything it was given goes when it ends", () =>
    Effect.gen(function* () {
      const removedSecrets: Array<string> = [];
      const { fake, runId, complete, sql } = yield* setup({
        ask: "Book the courier pickup.",
        lane: "teammate",
        removedSecrets,
      });
      fake.items = [text("a", 3, "Booked.", runId)];
      yield* Queue.offer(fake.live, itemEvent(secretItem(runId, "pending")));
      yield* complete;
      assert.lengthOf(yield* cardOf(sql), 0);
      assert.deepStrictEqual(removedSecrets, ["secret-1"]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "a teammate's own key card is drawn for them alone; one marked for anyone else isn't drawn",
    () =>
      Effect.gen(function* () {
        const { fake, runId, services, sql, owner, complete } = yield* setup({
          ask: "My ShipBob key expired.",
          lane: "teammate",
        });
        fake.items = [text("a", 3, "Saved.", runId)];
        const theirs = secretItem(runId, "pending");
        const use = {
          kind: "connection_key" as const,
          label: "ShipBob",
          connectionId: "conn-mate-shipbob",
        };
        const release = markAsked(
          theirs.threadId,
          "GST portal password",
          use,
          AvalonPersonId.make("mate"),
        );
        const opened = yield* settled(Context.get(services, AvalonChatHub), false);
        yield* Queue.offer(fake.live, itemEvent(theirs));
        yield* Fiber.join(opened);
        release();
        const [card] = yield* cardOf(sql);
        assert.deepStrictEqual(JSON.parse(card!.awaiting), ["mate"]);
        assert.deepStrictEqual(JSON.parse(card!.state).use, use);
        // T3's saved event can land after avalon_connection_key let go: it is still their answer.
        const answered = yield* settled(Context.get(services, AvalonChatHub), true);
        yield* Queue.offer(fake.live, itemEvent(secretItem(runId, "saved")));
        yield* Fiber.join(answered);
        const [saved] = yield* cardOf(sql);
        assert.strictEqual(JSON.parse(saved!.state).secretStatus, "saved");
        assert.deepStrictEqual(JSON.parse(saved!.state).use, use);
        // Marked as the owner's while only the teammate is in this chat: nothing is drawn.
        const owners = { ...secretItem(runId, "pending"), id: "secret-2" };
        const releaseOwner = markAsked(
          owners.threadId,
          "GST portal password",
          { kind: "connection_key", label: "Stripe", connectionId: "conn-stripe" },
          owner.personId,
        );
        yield* Queue.offer(fake.live, itemEvent(owners as OrchestrationV2TurnItem));
        yield* complete;
        releaseOwner();
        assert.lengthOf(yield* cardOf(sql), 1);
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "a key card says what Avalon Flow uses it for; a file card, that it goes with the reply",
    () =>
      Effect.gen(function* () {
        const { fake, runId, services, sql, owner } = yield* setup({
          ask: "Renew the Ledgerline key.",
        });
        fake.items = [text("a", 3, "Done.", runId)];
        const keyItem = secretItem(runId, "pending");
        const use = {
          kind: "connection_key" as const,
          label: "Ledgerline",
          connectionId: "conn-ledgerline",
        };
        const release = markAsked(keyItem.threadId, "GST portal password", use, owner.personId);
        const opened = yield* settled(Context.get(services, AvalonChatHub), false);
        yield* Queue.offer(fake.live, itemEvent(keyItem));
        yield* Fiber.join(opened);
        release();
        const [card] = yield* cardOf(sql);
        const state = JSON.parse(card!.state);
        assert.deepStrictEqual(state.use, use);
        assert.notProperty(state, "lifetime");
        // T3's saved event can land after avalon_connection_key let go: the answer keeps its use.
        const answered = yield* settled(Context.get(services, AvalonChatHub), true);
        yield* Queue.offer(fake.live, itemEvent(secretItem(runId, "saved")));
        yield* Fiber.join(answered);
        const [saved] = yield* cardOf(sql);
        assert.strictEqual(JSON.parse(saved!.state).secretStatus, "saved");
        assert.deepStrictEqual(JSON.parse(saved!.state).use, use);
        const fileItem = {
          ...secretItem(runId, "pending"),
          id: "secret-2",
          delivery: "file" as const,
        };
        const second = yield* settled(Context.get(services, AvalonChatHub), false);
        yield* Queue.offer(fake.live, itemEvent(fileItem as OrchestrationV2TurnItem));
        yield* Fiber.join(second);
        const states = (yield* cardOf(sql)).map((one) => JSON.parse(one.state));
        const file = states.find((one) => one.id === "secret-2");
        assert.strictEqual(file?.lifetime, "reply");
        assert.notProperty(file, "use");
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "every company card's file of the last day goes at start, even one whose turn reads as running",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const item = (id: string, thread: string) =>
          Effect.gen(function* () {
            const now = DateTime.formatIso(DateTime.makeUnsafe(yield* Clock.currentTimeMillis));
            yield* sql`INSERT INTO orchestration_v2_projection_turn_items (
              turn_item_id, thread_id, run_id, ordinal, type, status, updated_at, payload_json)
            VALUES (${id}, ${thread}, NULL, 1, 'secret_request', 'completed', ${now}, '{}')`;
          });
        // Only the sweep reads these rows, so they stand alone, without an org or agent.
        const running = (id: string, thread: string) =>
          sql`PRAGMA foreign_keys = OFF`.pipe(
            Effect.andThen(sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, thread_id,
              model, started_at, status, event_ids) VALUES (${id}, 'sweep-org', ${id}, ${thread},
              'fixture', 0, 'running', '[]')`),
            Effect.ensuring(sql`PRAGMA foreign_keys = ON`.pipe(Effect.orDie)),
          );
        yield* item("left-company", `${STORED_ID.prefix}owner-chat:old`);
        yield* item("left-coding", "t3-coding-thread");
        // A restart killed this turn mid-reply, but its row still reads as running.
        yield* item("left-mid-turn", `${STORED_ID.prefix}owner-chat:crashed`);
        yield* running("crashed-turn", `${STORED_ID.prefix}owner-chat:crashed`);
        const removedSecrets: Array<string> = [];
        yield* setup({ ask: "Anything.", removedSecrets });
        // T3's coding threads keep T3's own rules.
        assert.sameMembers(removedSecrets, ["left-company", "left-mid-turn"]);
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "the owner's own card's value goes when the turn ends, even one whose event was missed",
    () =>
      Effect.gen(function* () {
        const removedSecrets: Array<string> = [];
        const { fake, runId, complete, services, sql } = yield* setup({
          ask: "File the GST return.",
          removedSecrets,
        });
        fake.items = [text("a", 3, "Filed.", runId)];
        const done = yield* settled(Context.get(services, AvalonChatHub), true);
        yield* Queue.offer(fake.live, itemEvent(secretItem(runId, "pending")));
        yield* Queue.offer(fake.live, itemEvent(secretItem(runId, "saved")));
        yield* Fiber.join(done);
        // A request whose event a reconnect missed, and one from a turn before this one.
        const now = yield* Clock.currentTimeMillis;
        for (const [id, at, ordinal] of [
          ["secret-missed", now, 9],
          ["secret-earlier", now - 3_600_000, 10],
        ] as const) {
          const payload = yield* encodeTurnItemPayload({
            ...secretItem(runId, "saved"),
            id: TurnItemId.make(id),
            ordinal,
          });
          yield* sql`INSERT INTO orchestration_v2_projection_turn_items (
            turn_item_id, thread_id, run_id, ordinal, type, status, updated_at, payload_json)
            VALUES (${id}, ${threadId}, ${runId}, ${ordinal}, 'secret_request', 'completed',
              ${DateTime.formatIso(DateTime.makeUnsafe(at))}, ${payload})`;
        }
        yield* complete;
        assert.sameMembers(removedSecrets, ["secret-1", "secret-missed"]);
      }).pipe(Effect.provide(layer)),
  );

  it.effect("no card is drawn where no one person started the turn in their own chat", () =>
    Effect.gen(function* () {
      const removedSecrets: Array<string> = [];
      const { fake, runId, complete, sql } = yield* setup({
        ask: "Log in for the team.",
        lane: "group",
        removedSecrets,
      });
      fake.items = [text("a", 3, "Done.", runId)];
      yield* Queue.offer(fake.live, itemEvent(secretItem(runId, "pending")));
      yield* complete;
      assert.lengthOf(yield* cardOf(sql), 0);
      assert.deepStrictEqual(removedSecrets, ["secret-1"]);
    }).pipe(Effect.provide(layer)),
  );
});

it("the quiet line names no time of day, since the brief's greeting follows the reader's clock", () => {
  assert.notMatch(ReplyBridge.QUIET_PAGE, /morning|evening|afternoon|tonight/i);
});
