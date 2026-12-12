import {
  CommandId,
  KinOrgId,
  KinEventId,
  KinWakeupId,
  type KinEvent,
  type KinMessage,
  type KinAgentId,
  MessageId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  type KinReactionEmoji,
  ThreadId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as TestClock from "effect/testing/TestClock";
import * as SecureRandom from "effect/crypto/SecureRandom";
import { recordAudience, turnAudience } from "../lead/Audience.ts";
import * as KinEventQueue from "../lead/KinEventQueue.ts";
import * as SqlClient from "effect/sql/SqlClient";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as CheckpointStore from "../../checkpointing/CheckpointStore.ts";
import * as RuntimePolicy from "../../orchestration-v2/RuntimePolicy.ts";
import { OrchestrationEffectWorkerV2 } from "../../orchestration-v2/EffectWorker.ts";
import { EventSinkV2 } from "../../orchestration-v2/EventSink.ts";
import * as Orchestrator from "../../orchestration-v2/Orchestrator.ts";
import { ACTIVE_RUN_STATUSES } from "../../orchestration-v2/ThreadManagementService.ts";
import * as ProviderAdapterRegistry from "../../orchestration-v2/ProviderAdapterRegistry.ts";
import * as ProviderReplayHarness from "../../orchestration-v2/testkit/ProviderReplayHarness.ts";
import { CodexProviderCapabilitiesV2 } from "../../orchestration-v2/Adapters/CodexAdapterV2.ts";
import * as KinPersistence from "../persistence/KinPersistence.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";

const database = KinPersistence.layer.pipe(Layer.provideMerge(makeMigratedSqliteLayer()));
const instanceId = ProviderInstanceId.make("codex");
export const authorityLayerWithDatabase = (
  databaseLayer: NonNullable<
    NonNullable<Parameters<typeof ProviderReplayHarness.layerWithRegistry>[2]>["databaseLayer"]
  >,
) =>
  ProviderReplayHarness.layerWithRegistry(
    { name: "wakeup-authority" },
    ProviderAdapterRegistry.layerFromAdapters([
      {
        instanceId,
        driver: ProviderDriverKind.make("codex"),
        getCapabilities: () => Effect.succeed(CodexProviderCapabilitiesV2),
        planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" }),
        openSession: () => Effect.die("Authority tests do not start provider processes"),
      },
    ]),
    {
      databaseLayer,
      runEffectWorker: false,
      checkpointStoreLayer: Layer.mock(CheckpointStore.CheckpointStore)({
        isGitRepository: () => Effect.succeed(false),
      }),
      workspacePolicyLayer: Layer.succeed(RuntimePolicy.RuntimePolicyV2, {
        resolve: (input) =>
          Effect.succeed({
            runtimeMode: input.thread.runtimeMode,
            interactionMode: input.thread.interactionMode,
            cwd: input.thread.worktreePath ?? "/private/tmp",
          }),
      }),
    },
  ).pipe(
    // The replay graph also builds thread and tool services. Exporting them here replaces
    // the test host's own services when a request supplies its context to a handler.
    Layer.flatMap((context) =>
      Layer.succeedContext(
        Context.pick(
          Orchestrator.OrchestratorV2,
          OrchestrationEffectWorkerV2,
          EventSinkV2,
        )(context),
      ),
    ),
    Layer.provideMerge(databaseLayer),
  );

export const authorityLayer = authorityLayerWithDatabase(database);

export const startWakeupRun = Effect.fn("test.startWakeupRun")(function* (
  threadId: ThreadId,
  wakeupId: string,
) {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const projection = yield* orchestrator.getThreadProjection(threadId).pipe(Effect.option);
  if (projection._tag === "None")
    yield* orchestrator.dispatch({
      type: "thread.create",
      commandId: CommandId.make(`create:${threadId}`),
      threadId,
      projectId: ProjectId.make("authority-project"),
      title: "Lead",
      modelSelection: { instanceId, model: "gpt-5.1-codex" },
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
      createdBy: "system",
      creationSource: "server",
    });
  yield* orchestrator.dispatch({
    type: "message.dispatch",
    commandId: CommandId.make(`dispatch:${threadId}:${wakeupId}`),
    threadId,
    messageId: MessageId.make(`kin-wakeup-msg:${wakeupId}`),
    text: "Wake up",
    attachments: [],
    dispatchMode: { type: "start_immediately" },
    createdBy: "system",
    creationSource: "server",
  });
  return (yield* orchestrator.getThreadProjection(threadId)).runs.at(-1)!;
});

export type WakeupEventBase = {
  readonly orgId: KinOrgId;
  readonly agentId: KinAgentId;
  readonly eventId: KinEventId;
  readonly receivedAt: DateTime.Utc;
  readonly dedupeKey: null;
};

/** Stops each run a test left going after its turn ended, as the runner does at a turn's end. */
export const stopEndedRuns = Effect.fn("test.stopEndedRuns")(function* (
  orgId: KinOrgId,
  // A run's thread is its own agent's: several agents take turns in one test.
  fallbackThread: ThreadId | null = null,
) {
  const sql = yield* SqlClient.SqlClient;
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const ended = yield* sql<{ wakeup_id: string; run_id: string; thread_id: string }>`
    SELECT wakeup_id, run_id, COALESCE(thread_id, ${fallbackThread}) AS thread_id FROM kin_wakeups
    WHERE org_id = ${orgId} AND status != 'running' AND run_id IS NOT NULL
      AND COALESCE(thread_id, ${fallbackThread}) IS NOT NULL ORDER BY wakeup_id`;
  for (const wakeup of ended) {
    const threadId = ThreadId.make(wakeup.thread_id);
    const run = (yield* orchestrator.getThreadProjection(threadId)).runs.find(
      (run) => run.id === wakeup.run_id,
    );
    if (
      run !== undefined &&
      ["queued", ...ACTIVE_RUN_STATUSES].some((status) => status === run.status)
    )
      yield* orchestrator.dispatch({
        type: "run.interrupt",
        commandId: CommandId.make(`interrupt:${wakeup.wakeup_id}`),
        threadId,
        runId: run.id,
      });
  }
});

/**
 * Ends every running wake-up of the org as `status`, through the queue's own finish, and stops
 * its run, as the runner does when a turn ends.
 */
export const endAgentWakeups = Effect.fn("test.endAgentWakeups")(function* (input: {
  readonly orgId: KinOrgId;
  readonly threadId: ThreadId;
  readonly status: "completed" | "failed";
}) {
  const sql = yield* SqlClient.SqlClient;
  const queue = yield* KinEventQueue.KinEventQueue;
  const running = yield* sql<{ wakeup_id: string }>`SELECT wakeup_id FROM kin_wakeups
    WHERE org_id = ${input.orgId} AND status = 'running' ORDER BY wakeup_id`;
  for (const wakeup of running)
    yield* queue.finish({
      orgId: input.orgId,
      wakeupId: KinWakeupId.make(wakeup.wakeup_id),
      status: input.status,
    });
  yield* stopEndedRuns(input.orgId, input.threadId);
});

export const startAgentWakeup = Effect.fn("test.startAgentWakeup")(function* (input: {
  readonly orgId: KinOrgId;
  readonly agentId: KinAgentId;
  readonly threadId: ThreadId;
  readonly message?: KinMessage;
  /** Wakes on this reaction to `message` instead of the message itself. */
  readonly reaction?: KinReactionEmoji;
  /** Marks the reaction as a changed answer, from this emoji. */
  readonly changedFrom?: KinReactionEmoji;
  /** Wakes on this event instead, built on the wake-up's own base fields. */
  readonly event?: (base: WakeupEventBase) => KinEvent;
  /** Enqueues nothing: the wake-up takes what is already queued. */
  readonly queued?: true;
}) {
  const sql = yield* SqlClient.SqlClient;
  const queue = yield* KinEventQueue.KinEventQueue;
  yield* endAgentWakeups({ orgId: input.orgId, threadId: input.threadId, status: "completed" });
  const wakeupId = KinWakeupId.make(SecureRandom.uuidV4Unsafe());
  const base = {
    orgId: input.orgId,
    agentId: input.agentId,
    eventId: KinEventId.make(`event:${wakeupId}`),
    receivedAt: yield* DateTime.now,
    dedupeKey: null,
  };
  const event: KinEvent =
    input.event !== undefined
      ? input.event(base)
      : input.message === undefined
        ? { ...base, _tag: "routine", provenance: { _tag: "system" }, routine: "morning_brief" }
        : {
            ...base,
            ...(input.reaction === undefined
              ? { _tag: "chat.message" }
              : {
                  _tag: "chat.reaction",
                  emoji: input.reaction,
                  ...(input.changedFrom === undefined ? {} : { changedFrom: input.changedFrom }),
                }),
            provenance: input.message.author,
            chatId: input.message.chatId,
            messageId: input.message.messageId,
          };
  if (input.queued !== true) {
    if (input.message !== undefined)
      yield* sql`DELETE FROM kin_events
        WHERE org_id = ${input.orgId} AND agent_id = ${input.agentId}
          AND tag = 'chat.message' AND state = 'queued'
          AND json_extract(json, '$.messageId') = ${input.message.messageId}`;
    yield* queue.enqueue(event);
  }
  // The owner's message is claimed after its short burst window; anyone else's waits the full one.
  yield* TestClock.adjust(input.message?.authorRole === "owner" ? 2_000 : 20_000);
  yield* Effect.scoped(
    queue.claim({ orgId: input.orgId, agentId: input.agentId, wakeupId, model: "test" }),
  );
  const run = yield* startWakeupRun(input.threadId, wakeupId);
  yield* sql`UPDATE kin_wakeups SET thread_id = ${input.threadId}, run_id = ${run.id}
    WHERE org_id = ${input.orgId} AND wakeup_id = ${wakeupId}`;
  // What building its prompt records, before any tool runs.
  const turn = { orgId: input.orgId, agentId: input.agentId, wakeupId };
  yield* recordAudience(turn, yield* turnAudience(turn));
  return wakeupId;
}, Effect.provide(KinEventQueue.layer));
