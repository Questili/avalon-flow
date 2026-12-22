import { capText } from "../text.ts";
import {
  AVALON_TASK_BRIEF_MAX,
  type OrchestrationV2Subagent,
  ThreadId,
  STORED_ID,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import { reconnect } from "../followDomainEvents.ts";
import { ServerEnvironment } from "../../environment/ServerEnvironment.ts";
import { OrchestratorV2 } from "../../orchestration-v2/Orchestrator.ts";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import { forkParked } from "../../serverActivation.ts";
import * as Chat from "../chat/AvalonChatServiceKey.ts";
import { AvalonBudget } from "./AvalonBudget.ts";
import { modelNotOffered } from "./leadModels.ts";
import { AvalonRefusedModels } from "./refusedModels.ts";
import { SHARED_THREAD_PREFIX } from "./Audience.ts";
import { wakeupOfRun } from "../chat/wakeupRuns.ts";
import { taskChat } from "./TaskWake.ts";
import { isHelperRun } from "./helperTurn.ts";

const ENDED: ReadonlySet<OrchestrationV2Subagent["status"]> = new Set([
  "completed",
  "failed",
  "cancelled",
  "interrupted",
]);

const titleOf = (task: OrchestrationV2Subagent) =>
  capText(
    (task.title ?? task.prompt.split("\n").find((line) => line.trim() !== "") ?? "Task").trim(),
    120,
  );

const briefOf = (task: OrchestrationV2Subagent) =>
  capText(task.prompt.replaceAll("\0", ""), AVALON_TASK_BRIEF_MAX);

const workLink = Effect.fn("AvalonDelegatedTasks.workLink")(function* (
  lead: NonNullable<Effect.Success<ReturnType<typeof taskChat>>>,
  task: OrchestrationV2Subagent,
) {
  const sql = yield* SqlClient.SqlClient;
  if (lead.workKey !== null && lead.workRecordId !== null)
    return { workKey: lead.workKey, workRecordId: lead.workRecordId };
  if (task.runId === null) return undefined;
  const [wake] = yield* wakeupOfRun(
    sql,
    { threadId: task.threadId, runId: task.runId },
    sql`w.org_id = ${lead.orgId} AND w.agent_id = ${lead.agentId}`,
  );
  if (wake === undefined) return undefined;
  // Never guess which task a batched turn meant, or use a later wake-up on this thread.
  const links = yield* sql<{ workKey: string; workRecordId: string }>`
    SELECT DISTINCT r.key AS "workKey", r.record_id AS "workRecordId" FROM avalon_events e
      LEFT JOIN avalon_chats c ON c.org_id = e.org_id AND c.chat_id = json_extract(e.json, '$.chatId')
      JOIN avalon_records r ON r.org_id = e.org_id AND r.register_id = 'work'
        AND r.record_id = CASE WHEN e.tag = 'record.changed' THEN json_extract(e.json, '$.recordId')
          ELSE c.task_record_id END
      WHERE e.org_id = ${lead.orgId} AND e.agent_id = ${lead.agentId} AND e.wakeup_id = ${wake.wakeupId}
      LIMIT 2`;
  return links.length === 1 ? links[0] : undefined;
});

/**
 * A task an agent hands to T3 (`delegate_task`) gets a card in the chat its reply lands in
 * (`taskChat`), which `TaskCardUpdater` keeps live, and when it ends its usage counts against the
 * owner's daily limit for tasks.
 */
export const make = Effect.gen(function* () {
  const chat = yield* Chat.AvalonChatService;
  const budget = yield* AvalonBudget;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const refusals = yield* Effect.serviceOption(AvalonRefusedModels);
  const services = Effect.provideContext(
    yield* Effect.context<OrchestratorV2 | ServerEnvironment | SqlClient.SqlClient>(),
  );
  // Subagent records repeat on every progress line: a child is carded once, charged once per end.
  const carded = new Set<string>();
  const charged = new Set<string>();

  const charge = Effect.fn("AvalonDelegatedTasks.charge")(function* (
    orgId: Parameters<typeof budget.chargeTask>[0]["orgId"],
    threadId: ThreadId,
  ) {
    const records = yield* threads.getThreadRecords(threadId, ["providerTurns"]);
    yield* budget.chargeTask({
      orgId,
      threadId,
      usage: records.providerTurns.map((turn) => ({
        providerTurnId: turn.id,
        ...(turn.turnTokenUsage === undefined ? {} : { turnTokenUsage: turn.turnTokenUsage }),
        ...(turn.tokenUsage === undefined ? {} : { tokenUsage: turn.tokenUsage }),
        usedTokens: turn.tokenUsage?.usedTokens,
      })),
    });
  });

  const observe = Effect.fn("AvalonDelegatedTasks.observe")(function* (
    task: OrchestrationV2Subagent,
  ) {
    const child = task.childThreadId;
    const end = `${child}:${task.completedAt === null ? "" : DateTime.toEpochMillis(task.completedAt)}`;
    // A shared turn's only tasks are its helpers: charged, never an owner's card.
    const shared = task.threadId.startsWith(SHARED_THREAD_PREFIX);
    if (
      task.origin !== "app_owned" ||
      child === null ||
      task.remoteChild !== undefined ||
      // An agent's own threads are `kin:<ulid>`.
      (!task.threadId.startsWith(STORED_ID.prefix) && !shared) ||
      (carded.has(child) && (charged.has(end) || !ENDED.has(task.status)))
    )
      return;
    const lead = yield* taskChat(task.threadId).pipe(services);
    if (lead === undefined) return;
    // A helper's progress is its batch's one line, not a card of its own.
    if (
      !carded.has(child) &&
      (shared || (yield* isHelperRun(task.threadId, task.runId).pipe(services)))
    )
      carded.add(child);
    if (!carded.has(child)) {
      yield* chat
        .createTaskCard({
          orgId: lead.orgId,
          chatId: lead.chatId,
          audience: "owner",
          authorAgentId: lead.agentId,
          threadId: child,
          taskId: task.id,
          title: titleOf(task),
          model: task.model,
          brief: briefOf(task),
          ...(yield* workLink(lead, task).pipe(services)),
        })
        .pipe(services);
      carded.add(child);
    }
    if (ENDED.has(task.status) && !charged.has(end)) {
      yield* charge(lead.orgId, child);
      charged.add(end);
      // The provider turned the helper away for its model: Avalon stops offering that model.
      if (task.status === "failed" && Option.isSome(refusals)) {
        const shell = yield* OrchestratorV2.use((orchestrator) =>
          orchestrator.getThreadShell(child),
        ).pipe(services);
        if (
          shell !== null &&
          modelNotOffered(
            { code: shell.lastErrorCode, message: shell.lastError },
            shell.modelSelection.model,
          )
        )
          yield* refusals.value.refused({
            orgId: lead.orgId,
            selection: shell.modelSelection,
            kind: "provider",
          });
      }
    }
  });

  return { observe };
});

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const tasks = yield* make;
    const threads = yield* ThreadManagement.ThreadManagementService;
    yield* threads.streamDomainEvents.pipe(
      Stream.runForEach((event) =>
        event.type === "subagent.updated"
          ? tasks.observe(event.payload).pipe(
              // Carding and charging are safe to repeat; an end missed here is never sent again.
              Effect.sandbox,
              Effect.retry({ schedule: Schedule.exponential("1 second"), times: 2 }),
              Effect.catch((cause) =>
                Effect.logWarning("Avalon couldn't card or charge a delegated task", {
                  threadId: event.payload.threadId,
                  childThreadId: event.payload.childThreadId,
                  taskId: event.payload.id,
                  status: event.payload.status,
                  cause,
                }),
              ),
            )
          : Effect.void,
      ),
      reconnect("delegated task"),
      forkParked,
    );
  }),
);
