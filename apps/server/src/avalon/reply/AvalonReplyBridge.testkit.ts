import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Schema from "effect/Schema";
import { CLAUDE_PROVIDER } from "../../orchestration-v2/Adapters/ClaudeAdapter.ts";
import { claudeThinkingItemId } from "./claudeThinkingItem.ts";
import { pairSession } from "../auth/ProofKeySessions.testkit.ts";
import { avalonSecretsTest } from "../lead/layer.testkit.ts";
import { assert } from "@effect/vitest";
import { AuthStandardClientScopes } from "@t3tools/contracts/auth";
import {
  AvalonAgentId,
  AvalonChatId,
  AvalonChatError,
  AvalonOrgId,
  AvalonPersonId,
  AvalonWakeupId,
  AvalonMemberId,
  type AvalonMessage,
} from "@t3tools/contracts/avalonChat";
import { AvalonMemoryItemId, type AvalonEvent } from "@t3tools/contracts/avalonLead";
import { AVALON_SCOPE_COMPANY } from "@t3tools/contracts/avalonScopes";
import {
  AuthSessionId,
  EventId,
  MessageId,
  NodeId,
  ProviderThreadId,
  ProviderTurnId,
  RunId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2DomainEvent,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import * as Orchestrator from "../../orchestration-v2/Orchestrator.ts";
import { type ProjectionRecordFilter } from "../../orchestration-v2/ProjectionStore.ts";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import { AvalonChatService } from "../chat/AvalonChatService.ts";
import {
  AvalonIdentity,
  nudgeMessageId,
  steerMessageId,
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
import { spaceStore } from "../spaceEngine/service/SpaceRecords.ts";
import { ServerConfig } from "../../config.ts";
import * as Memory from "../memory/Memory.ts";
import * as MemoryConfig from "../memory/MemoryConfig.ts";
import * as ScopedMarkdownMemory from "../storage/ScopedMarkdownMemory.ts";
import * as ScopedMemoryStore from "../storage/ScopedMemoryStore.ts";
import { MemoryWriter } from "../memory/MemoryWriter.ts";
import { AvalonLevelGate } from "../lead/LevelGate.ts";
import * as ToolStarts from "./ToolBlockStarts.ts";
import * as ReplyBridge from "./AvalonReplyBridge.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import * as SecretRequests from "../../secrets/SecretRequests.ts";

export const threadId = ThreadId.make("lead-thread");
export const agentId = AvalonAgentId.make("lead");
export const rescueRunId = RunId.make("rescue-run");

const makeLayer = (storage: "memory" | "file" = "memory") => {
  const database = AvalonPersistence.layer.pipe(
    Layer.provideMerge(makeMigratedSqliteLayer({ storage })),
  );
  return Avalon.layer.pipe(
    Layer.provide(avalonSecretsTest),
    Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ AVALON_ENABLED: true }))),
    Layer.provideMerge(environment),
    Layer.provideMerge(authorityLayerWithDatabase(database)),
  );
};
export const layer = makeLayer("memory");
export const fileLayer = makeLayer("file");

export type Fake = {
  readonly live: Queue.Queue<OrchestrationV2DomainEvent>;
  items: ReadonlyArray<OrchestrationV2TurnItem>;
  rescueItems: ReadonlyArray<OrchestrationV2TurnItem>;
  rescues: number;
  onFollowUp?: Effect.Effect<void>;
  /** Sends each `sent` item as the turn reached it, with only what came before it on the thread. */
  play?: (items: ReadonlyArray<OrchestrationV2TurnItem>) => Effect.Effect<void>;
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
          userMessageId: MessageId.make(nudgeMessageId(wakeupId)),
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
            if (fake.rescueRun === undefined) yield* fake.play?.(fake.rescueItems) ?? Effect.void;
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
                Effect.andThen(Effect.suspend(() => fake.play?.(fake.rescueItems) ?? Effect.void)),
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

export const at = DateTime.makeUnsafe(0);
export const base = (id: string, ordinal: number, runId: RunId) => ({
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
export const text = (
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
export const tool = (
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
/** The turn's one message: `setup`'s `play` sends it through the bridge as the tool would. */
export const sent = (
  id: string,
  ordinal: number,
  body: string,
  runId: RunId,
  level: "now" | "quiet" | "check_in" = "now",
) => tool(id, ordinal, "mcp__avalon__avalon_send", runId, { text: body, level });
export const failure = (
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
export const itemEvent = (item: OrchestrationV2TurnItem): OrchestrationV2DomainEvent => ({
  id: EventId.make(`event:${item.id}`),
  threadId,
  occurredAt: at,
  type: "turn-item.updated",
  payload: item,
});

export const turnEvent = (id: string): OrchestrationV2DomainEvent => ({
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
export const setup = Effect.fn("test.setup")(function* (input: {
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
  readonly journalLines?: Array<string>;
  readonly journalInTransaction?: Array<string>;
  /** A promise the company's memory holds, as its file. */
  readonly promise?: string;
  /** T3's secret requests whose values the bridge deleted, by turn item. */
  readonly removedSecrets?: Array<string>;
  readonly postError?: AvalonChatError;
  /** Posting the reply's follow-on figures fails once, or every time. */
  readonly settleFigures?: "once" | "always";
  readonly onNotice?: () => void;
  readonly leadName?: string;
  /** What the turn was given, as the runner says it on begin. */
  readonly opening?: {
    readonly attachments?: boolean;
    readonly bills?: boolean;
    readonly quietMorning?: boolean;
  };
  /** Wakes on this event instead, given the org and the lead's direct chat. */
  readonly event?: (context: {
    readonly owner: PersonIdentity;
    readonly direct: AvalonChatId;
    readonly chatId: AvalonChatId;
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
          chatId,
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
  const { beforeReply, beforeExtend, journalLines, postError, onNotice } = input;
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
      beforeExtend === undefined
        ? gate.extend
        : (agent, extendInput, bind) =>
            beforeExtend.pipe(Effect.andThen(gate.extend(agent, extendInput, bind))),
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
            Effect.serviceOption(sql.transactionService).pipe(
              Effect.tap((open) =>
                Effect.sync(() => {
                  journalLines.push(...lines);
                  if (Option.isSome(open)) input.journalInTransaction?.push(...lines);
                }),
              ),
              Effect.asVoid,
            ),
        });
  const { promise } = input;
  const memory =
    promise === undefined
      ? Layer.empty
      : Layer.effect(
          Memory.Memory,
          Effect.gen(function* () {
            yield* (yield* ScopedMemoryStore.ScopedMemoryStore).writeBatch(
              [
                {
                  slot: {
                    orgId: owner.orgId,
                    scopeId: AVALON_SCOPE_COMPANY,
                    path: "commitments/promise.md",
                  },
                  content: promise,
                  by: "agent",
                },
              ],
              { admitted: new Set([AVALON_SCOPE_COMPANY]) },
            );
            const real = yield* Memory.Memory;
            // Memory's lock comes before the database's: a read in a transaction could deadlock.
            return {
              ...real,
              query: (...args) =>
                Effect.serviceOption(sql.transactionService).pipe(
                  Effect.flatMap((open) =>
                    Option.isSome(open)
                      ? Effect.die("Memory.query ran inside a transaction")
                      : real.query(...args),
                  ),
                ),
            };
          }),
        ).pipe(
          Layer.provide(Memory.layer),
          Layer.provide(MemoryConfig.layer([{ orgId: owner.orgId, repoUrl: "local" }])),
          Layer.provide(ScopedMemoryStore.layer),
          Layer.provide(ScopedMarkdownMemory.layer),
          Layer.provide(Layer.succeedContext(bridgeServices)),
          Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "avalon-bridge-memory-" })),
          Layer.provide(NodeServices.layer),
        );
  const starts = yield* Effect.serviceOption(ToolStarts.ToolBlockStarts);
  const context = yield* Layer.build(
    ReplyBridge.layer.pipe(
      Layer.provide(
        Layer.mergeAll(
          Layer.succeedContext(bridgeServices),
          fakeThreads(fake, wakeupId),
          journal,
          memory,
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
  const play = Effect.fnUntraced(function* (items: ReadonlyArray<OrchestrationV2TurnItem>) {
    const nudged = items === fake.rescueItems;
    for (const [index, item] of items.entries()) {
      if (item.type !== "dynamic_tool" || !item.toolName?.endsWith("avalon_send")) continue;
      if (nudged) fake.rescueItems = items.slice(0, index);
      else fake.items = items.slice(0, index);
      const said = item.input as { text: string; level: "now" | "quiet" | "check_in" };
      yield* bridge.send({ orgId: owner.orgId, wakeupId, ...said }).pipe(Effect.ignore);
    }
    if (nudged) fake.rescueItems = items;
    else fake.items = items;
  });
  fake.play = play;
  const complete = Effect.suspend(() => play(fake.items)).pipe(
    Effect.andThen(
      bridge.complete({
        orgId: owner.orgId,
        wakeupId,
        projectId,
        rootRunId: runId,
        rescue: true,
      }),
    ),
  );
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
    play,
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

export const endingOf = (sql: SqlClient.SqlClient, wakeupId: AvalonWakeupId) =>
  sql<{
    ending: string | null;
  }>`SELECT ending FROM avalon_wakeups WHERE wakeup_id = ${wakeupId}`.pipe(
    Effect.map(([row]) => row?.ending),
  );

export const checkInEvent =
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

/** An invented Space where each of `items` was due back from the owner 14 days before 1970. */
const encodeUnknown = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));

export const lateInASpace = Effect.fn("test.lateInASpace")(function* (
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
  assert.isTrue(published.ok, yield* encodeUnknown(published).pipe(Effect.orDie));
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
  assert.isTrue("ok" in made, yield* encodeUnknown(made).pipe(Effect.orDie));
});

export const steered = (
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

export const human = (owner: PersonIdentity, memberId: AvalonMemberId) =>
  ({ _tag: "human", personId: owner.personId, memberId }) as const;

export const narration = (ordinal: number, runId: RunId): OrchestrationV2TurnItem => ({
  ...text("narration", ordinal, "The Orbit invoice went out to Anita from hello@.", runId),
  nativeItemRef: {
    driver: CLAUDE_PROVIDER,
    nativeId: claudeThinkingItemId("msg_finance", 1),
    strength: "strong",
  },
});
