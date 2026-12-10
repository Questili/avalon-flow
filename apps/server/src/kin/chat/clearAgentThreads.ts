import { CommandId, type KinOrgId, ThreadId } from "@t3tools/contracts";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import * as CommandReceiptStore from "../../orchestration-v2/CommandReceiptStore.ts";
import * as EffectOutbox from "../../orchestration-v2/EffectOutbox.ts";
import * as EventSink from "../../orchestration-v2/EventSink.ts";
import * as EventStore from "../../orchestration-v2/EventStore.ts";
import * as LegacyV1ThreadImporter from "../../orchestration-v2/legacy/LegacyV1ThreadImporter.ts";
import * as ProjectionMaintenance from "../../orchestration-v2/ProjectionMaintenance.ts";
import { DELETED_THREAD_TITLE } from "../../orchestration-v2/ProjectionMaintenance.ts";
import * as ProjectionStore from "../../orchestration-v2/ProjectionStore.ts";
import * as ProjectStore from "../../orchestration-v2/ProjectStore.ts";
import { planThreadDeletion } from "../../orchestration-v2/ThreadDeletion.ts";
import * as ThreadViewers from "../../orchestration-v2/ThreadViewers.ts";
import * as TurnItemPositionStore from "../../orchestration-v2/TurnItemPositionStore.ts";
import * as OrchestrationCommandReceipts from "../../persistence/OrchestrationCommandReceipts.ts";
import * as OrchestrationEventStore from "../../persistence/OrchestrationEventStore.ts";

/**
 * The agents' T3 threads, deleted as `ProjectService.deleteChildThread` does. T3 queues its own
 * cleanups ahead of the content purge, so offline a thread is deleted (hidden from lists, reads
 * and search) and its content goes when the server next starts and runs them.
 */

export class AgentThreadDeleteError extends Schema.TaggedError<AgentThreadDeleteError>()(
  "AgentThreadDeleteError",
  { threadId: Schema.String, message: Schema.String },
) {}

/** The stores a thread deletion commits through, as the server composes them (`runtimeLayer.ts`). */
export const agentThreadStoresLayer = (() => {
  const events = Layer.mergeAll(OrchestrationEventStore.layer, OrchestrationCommandReceipts.layer);
  const stores = Layer.mergeAll(
    events,
    EventStore.layerFromOrchestrationEventStore.pipe(Layer.provide(events)),
    ProjectionStore.layer,
    ProjectStore.layer,
    CommandReceiptStore.layerFromApplicationReceipts.pipe(Layer.provide(events)),
    EffectOutbox.layer,
    TurnItemPositionStore.layer,
  );
  const sink = EventSink.layerFromStores.pipe(
    Layer.provide(Layer.merge(stores, ThreadViewers.layer)),
  );
  return Layer.mergeAll(
    sink,
    ProjectionStore.layer,
    ProjectionMaintenance.layer,
    LegacyV1ThreadImporter.layer.pipe(Layer.provide(sink)),
    IdAllocator.layer,
  );
})();

/**
 * The org's agent threads not yet deleted, newest first (a source deleted while its fork lives
 * keeps the pages that fork shows): every lead's and turn's thread, the dream runs' and the
 * threads their delegated tasks started.
 */
export const agentThreadIds = Effect.fn("KinClearAgentThreads.ids")(function* (orgId: KinOrgId) {
  const sql = yield* SqlClient.SqlClient;
  const tables = yield* sql<{ name: string }>`SELECT name FROM sqlite_schema
    WHERE type = 'table' AND name IN ('orchestration_v2_projection_threads',
      'orchestration_v2_projection_subagents')`;
  if (tables.length < 2) return [];
  const rows = yield* sql<{ threadId: string }>`WITH RECURSIVE owned(thread_id) AS (
      SELECT thread_id FROM kin_agent_threads WHERE org_id = ${orgId}
      UNION SELECT thread_id FROM kin_leads WHERE org_id = ${orgId} AND thread_id IS NOT NULL
      UNION SELECT thread_id FROM kin_wakeups WHERE org_id = ${orgId} AND thread_id IS NOT NULL
      UNION SELECT thread_id FROM kin_dream_runs WHERE org_id = ${orgId} AND thread_id IS NOT NULL
      UNION SELECT task.child_thread_id FROM orchestration_v2_projection_subagents task
        JOIN owned ON owned.thread_id = task.thread_id
        WHERE task.child_thread_id IS NOT NULL
    )
    SELECT t.thread_id AS "threadId" FROM orchestration_v2_projection_threads t
    JOIN owned ON owned.thread_id = t.thread_id
    WHERE t.deleted_at IS NULL
    ORDER BY t.created_at DESC, t.thread_id`;
  return rows.map((row) => ThreadId.make(row.threadId));
});

/** Deletes each thread in the caller's transaction; returns how many had their content purged now. */
export const deleteAgentThreads = Effect.fn("KinClearAgentThreads.delete")(function* (
  orgId: KinOrgId,
  threadIds: ReadonlyArray<ThreadId>,
) {
  const sql = yield* SqlClient.SqlClient;
  const eventSink = yield* EventSink.EventSinkV2;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const maintenance = yield* ProjectionMaintenance.ProjectionMaintenanceV2;
  const legacy = yield* LegacyV1ThreadImporter.LegacyV1ThreadImporter;
  const idAllocator = yield* IdAllocator.IdAllocatorV2;
  let purged = 0;
  for (const threadId of threadIds) {
    yield* legacy.ensureTranscript(threadId);
    const projection = yield* projections.getThreadRecords(threadId, [
      "runs",
      "attempts",
      "nodes",
      "runtimeRequests",
      "subagents",
      "providerSessions",
    ]);
    if (projection.thread.deletedAt !== null) continue;
    const command = {
      type: "thread.delete" as const,
      commandId: CommandId.make(`kin-clear-all:${orgId}:delete-thread:${threadId}`),
      threadId,
    };
    const now = yield* DateTime.now;
    const plan = yield* planThreadDeletion({
      command,
      projection,
      attachmentIds: yield* projections.getThreadAttachmentIds(threadId),
      now,
      idAllocator,
    });
    const committed = yield* eventSink.commitCommand({
      commandId: command.commandId,
      commandType: command.type,
      threadId,
      acceptedAt: now,
      events: plan.events,
      effects: plan.effects,
      // As the Orchestrator's own delete: a continuation would hold off the purge, a late title
      // would bring text back, and a start still opening would attach after the detach.
      cancelUnsettledEffects: {
        effectTypes: [
          "provider-runtime.continue",
          "thread-title.generate",
          "provider-turn.start",
          "provider-turn.restart",
        ],
        reason: "Thread deleted.",
      },
    });
    if (committed.receipt.status === "rejected")
      return yield* new AgentThreadDeleteError({
        threadId,
        message: committed.receipt.error ?? "T3 refused to delete it.",
      });
    yield* maintenance.purgeDeletedThread(threadId);
    // The purge's last step names the tombstone; one still waiting on an effect is purged later.
    const [row] = yield* sql<{
      title: string;
    }>`SELECT title FROM orchestration_v2_projection_threads
      WHERE thread_id = ${threadId}`;
    if (row?.title === DELETED_THREAD_TITLE) purged += 1;
  }
  return { deleted: threadIds.length, purged };
});
