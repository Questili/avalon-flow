import { assert, it } from "@effect/vitest";
import { AvalonWakeupId } from "@t3tools/contracts/avalonChat";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { EnvironmentId, NodeId, ProjectId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2Subagent } from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as TestClock from "effect/testing/TestClock";

import type { McpInvocationScope } from "../../mcp/McpInvocationContext.ts";
import { OrchestratorMcpService, stableCommandId } from "../../mcp/OrchestratorMcpService.ts";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import { AvalonPresence } from "../reply/AvalonPresence.ts";
import { AvalonReplyBridge } from "../reply/AvalonReplyBridge.ts";
import {
  agentId,
  at,
  base,
  itemEvent,
  layer as bridgeLayer,
  setup,
  threadId,
  tool,
} from "../reply/AvalonReplyBridge.testkit.ts";
import { start, sweep } from "./helperBatch.ts";
import { type HelperScript, journeyTasks, offlineCatalog } from "./turn/journeys.testkit.ts";

const layer = offlineCatalog.pipe(Layer.provideMerge(bridgeLayer));

const startBatch = Effect.fn("test.startBatch")(function* (titles: string[], script: HelperScript) {
  const { bridge, services, owner, chatId, wakeupId, sql, fake, runId } = yield* setup({
    ask: "Check the records.",
  });
  const presence = Context.get(services, AvalonPresence);
  const line = () => presence.lines(owner.orgId, chatId).find((row) => row.wakeupId === wakeupId);
  const tasks = journeyTasks(sql);
  tasks.helpers.script = script;
  const batch = yield* start(
    {
      environmentId: EnvironmentId.make("environment"),
      requestNamespace: "lead",
      issuedAt: 0,
      capabilities: new Set(),
      client: undefined,
      thread: {
        threadId,
        providerSessionId: "lead",
        providerInstanceId: ProviderInstanceId.make("test"),
      },
    },
    {
      minutes: 5,
      helpers: titles.map((title) => ({ title, brief: title })),
    },
  ).pipe(
    Effect.provideService(AvalonReplyBridge, bridge),
    Effect.provide(Layer.merge(tasks.layer, Layer.succeedContext(services))),
    Effect.forkScoped,
  );
  return { batch, line, fake, runId };
});

it.effect.each([
  { ending: "failed", label: "1 of 4 helpers done · 3 failed" },
  { ending: "cancelled", label: "1 of 4 helpers done · 2 failed · 1 stopped" },
  { ending: "timed out", label: "1 of 4 helpers done · 2 failed · 1 timed out" },
] as const)(
  "counts only findings and stalls only on unchanged polls (last helper $ending)",
  ({ ending, label }) =>
    Effect.gen(function* () {
      let summary = "";
      let last: "running" | "waiting" | "failed" | "cancelled" = "running";
      const { batch, line } = yield* startBatch(["Docs", "Mail", "Archive", "Files"], {
        failedStart: 3,
        ends: (ordinal) =>
          ordinal === 1
            ? { status: "completed", summary: "The invoice is due Friday." }
            : ordinal === 2
              ? {
                  status: "completed",
                  summary:
                    ending === "failed"
                      ? "No mailbox I can read here."
                      : "I don't have access to that mailbox.",
                }
              : { status: last, summary },
      });
      yield* TestClock.adjust("1 minute");
      assert.strictEqual(line()?.label, "1 of 4 helpers done · 2 failed · 1 running");
      last = "waiting";
      yield* TestClock.adjust("1 minute");
      assert.deepInclude(line(), {
        state: "working",
        label: "1 of 4 helpers done · 2 failed · 1 waiting",
      });
      yield* TestClock.adjust("70 seconds");
      assert.strictEqual(line()?.state, "stalled");
      summary = "Read the first attachment.";
      yield* TestClock.adjust("5 seconds");
      assert.deepInclude(line(), {
        state: "working",
        label: "1 of 4 helpers done · 2 failed · 1 waiting",
      });
      if (ending !== "timed out") last = ending;
      yield* TestClock.adjust(ending === "timed out" ? "105 seconds" : "5 seconds");
      const result = yield* Fiber.join(batch);
      assert.deepInclude(line(), { state: "working", label });
      assert.deepStrictEqual(result.notCovered, ["Mail", "Archive", "Files"]);
    }).pipe(Effect.provide(layer)),
);

it.effect.each([
  {
    summary:
      "I couldn't open the second attachment, but the invoice total is 4,200, due Friday (ops mailbox, 3 Dec).",
    done: true,
  },
  { summary: "**Blocked:** The supplier confirmed delivery for Friday.", done: true },
  { summary: "I can't read the archive.\n\nThe invoice is due Friday.", done: true },
  { summary: "Blocked invoices: INV-12 and INV-19…", done: true },
  { summary: "No access issues found: all five accounts signed in", done: true },
  { summary: "No permission slips are missing", done: true },
  { summary: "Permission denied errors appear 14 times in the log…", done: true },
  { summary: "I'm unable to access that mailbox", done: false },
  { summary: "Unfortunately, I don't have access to that mailbox.", done: false },
  { summary: "**Blocked:** I can't open the mailbox.", done: false },
  { summary: "## Findings\n\nI don't have access to that mailbox.", done: false },
])("recognizes a standalone refusal without losing findings in $summary", ({ summary, done }) =>
  Effect.gen(function* () {
    const { batch, line } = yield* startBatch(["Mail"], {
      ends: () => ({ status: "completed", summary }),
    });
    const result = yield* Fiber.join(batch);
    assert.deepStrictEqual(result.notCovered, done ? [] : ["Mail"]);
    assert.strictEqual(
      line()?.label,
      done ? "1 of 1 helper done" : "0 of 1 helper done · 1 failed",
    );
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "keeps the active batch visible through lead tool completions until two minutes of silence",
  () =>
    Effect.gen(function* () {
      let finished = false;
      const { batch, line, fake, runId } = yield* startBatch(["Docs", "Mail"], {
        ends: (ordinal) =>
          ordinal === 1 || finished
            ? { status: "completed", summary: "The invoice is due Friday." }
            : { status: "running", summary: "" },
      });
      const progress = { state: "working", label: "1 of 2 helpers done · 1 running" } as const;
      yield* TestClock.adjust("5 seconds");
      assert.deepInclude(line(), progress);
      yield* Queue.offer(
        fake.live,
        itemEvent({
          ...base("helper", 1, runId),
          type: "subagent",
          subagentId: NodeId.make("node:helper-1"),
          origin: "app_owned",
          driver: ProviderDriverKind.make("test"),
          providerInstanceId: ProviderInstanceId.make("test"),
          childThreadId: ThreadId.make("task:helper-1"),
          prompt: "Docs",
          result: "The invoice is due Friday.",
        }),
      );
      yield* TestClock.adjust("1 second");
      assert.deepInclude(line(), progress);
      yield* Queue.offer(fake.live, itemEvent(tool("parallel", 2, "files_read", runId)));
      yield* TestClock.adjust("119 seconds");
      assert.deepInclude(line(), progress);
      yield* TestClock.adjust("1 second");
      assert.strictEqual(line()?.state, "stalled");
      finished = true;
      yield* TestClock.adjust("5 seconds");
      yield* Fiber.join(batch);
      assert.strictEqual(line()?.label, "2 of 2 helpers done");
      yield* Queue.offer(fake.live, itemEvent(tool("batch", 3, "avalon_helpers", runId)));
      yield* TestClock.adjust("1 second");
      assert.strictEqual(line()?.state, "thinking");
    }).pipe(Effect.provide(layer)),
);

it.effect("releases the batch label when the helper call is interrupted", () =>
  Effect.gen(function* () {
    const { batch, line, fake, runId } = yield* startBatch(["Mail"], {
      ends: () => ({ status: "running", summary: "" }),
    });
    yield* TestClock.adjust("5 seconds");
    assert.strictEqual(line()?.label, "0 of 1 helper done · 1 running");
    yield* Fiber.interrupt(batch);
    yield* Queue.offer(fake.live, itemEvent(tool("parallel", 2, "files_read", runId)));
    yield* TestClock.adjust("1 second");
    assert.strictEqual(line()?.state, "thinking");
  }).pipe(Effect.provide(layer)),
);

const leadScope: McpInvocationScope = {
  environmentId: EnvironmentId.make("environment"),
  requestNamespace: "lead",
  issuedAt: 0,
  capabilities: new Set(),
  client: undefined,
  thread: {
    threadId,
    providerSessionId: "lead",
    providerInstanceId: ProviderInstanceId.make("test"),
  },
};

const subagentRecord = (input: {
  readonly id: string;
  readonly runId: RunId;
  readonly childThreadId: string;
  readonly title: string;
  readonly status: OrchestrationV2Subagent["status"];
  readonly result: string | null;
  readonly prompt?: string;
  readonly startedAt?: DateTime.Utc;
}): OrchestrationV2Subagent => {
  const startedAt = input.startedAt ?? at;
  return {
    id: NodeId.make(input.id),
    threadId,
    runId: input.runId,
    parentNodeId: NodeId.make("node:root"),
    origin: "app_owned",
    createdBy: "agent",
    driver: ProviderDriverKind.make("test"),
    providerInstanceId: ProviderInstanceId.make("test"),
    providerThreadId: null,
    childThreadId: ThreadId.make(input.childThreadId),
    nativeTaskRef: null,
    prompt: input.prompt ?? input.title,
    title: input.title,
    model: null,
    status: input.status,
    result: input.result,
    startedAt,
    completedAt:
      input.status === "completed" ||
      input.status === "failed" ||
      input.status === "cancelled" ||
      input.status === "interrupted"
        ? startedAt
        : null,
    updatedAt: startedAt,
  };
};

const helperDerivedTaskId = (wakeupId: string, ordinal: number) =>
  `node:delegated-task:${encodeURIComponent(
    stableCommandId({
      scope: leadScope,
      requestKey: `${STORED_ID.helper}${wakeupId}:${ordinal}`,
      operation: "delegate-task",
    }),
  )}`;

const threadsForSweep = (
  subagents: ReadonlyArray<OrchestrationV2Subagent>,
  activeChildren: ReadonlyMap<ThreadId, RunId>,
  interrupted: Array<{ readonly threadId: ThreadId; readonly runId?: RunId }>,
) =>
  Layer.succeed(ThreadManagement.ThreadManagementService, {
    getThreadRecords: (id: ThreadId) =>
      Effect.succeed({
        subagents: id === threadId ? subagents : [],
        runs: activeChildren.has(id)
          ? [{ id: activeChildren.get(id)!, threadId: id, status: "running" as const }]
          : [],
      }),
    getThreadShell: (id: ThreadId) =>
      Effect.succeed(
        activeChildren.has(id) ? { id, projectId: ProjectId.make("project:test") } : null,
      ),
    interruptThread: (input: { readonly threadId: ThreadId; readonly runId?: RunId }) =>
      Effect.sync(() => {
        interrupted.push({
          threadId: input.threadId,
          ...(input.runId === undefined ? {} : { runId: input.runId }),
        });
        return { type: "no_active_run" as const };
      }),
  } as never);

it.effect(
  "sweep reconciles starting rows, preserves failed/cancelled results, and posts notice once",
  () =>
    Effect.gen(function* () {
      const { services, owner, chatId, wakeupId, sql, runId } = yield* setup({
        ask: "Check the records.",
      });
      yield* sql`INSERT INTO avalon_helper_batches (org_id, wakeup_id, agent_id, chat_id,
          started_at, deadline_at)
        VALUES (${owner.orgId}, ${wakeupId}, ${agentId}, ${chatId}, 0, 1200000)`;
      yield* sql`INSERT INTO avalon_helpers (org_id, wakeup_id, ordinal, title, brief, task_id,
          child_thread_id, state)
        VALUES (${owner.orgId}, ${wakeupId}, 1, 'Mail 2025', 'Read 2025', NULL, NULL, 'starting'),
          (${owner.orgId}, ${wakeupId}, 2, 'Mail 2026', 'Read 2026', NULL, NULL, 'starting'),
          (${owner.orgId}, ${wakeupId}, 3, 'Archive', 'Read archive', 'node:h3', 'task:h3', 'running'),
          (${owner.orgId}, ${wakeupId}, 4, 'Files', 'Read files', 'node:h4', 'task:h4', 'running')`;
      yield* sql`UPDATE avalon_wakeups SET status = 'interrupted' WHERE wakeup_id = ${wakeupId}`;

      const orphanChild = ThreadId.make("task:orphan-2");
      const orphanRun = RunId.make("run:orphan-2");
      const interrupted: Array<{ readonly threadId: ThreadId; readonly runId?: RunId }> = [];
      const derivedId1 = helperDerivedTaskId(wakeupId, 1);
      const derivedId2 = helperDerivedTaskId(wakeupId, 2);
      const threads = threadsForSweep(
        [
          subagentRecord({
            id: derivedId1,
            runId,
            childThreadId: "task:h1",
            title: "Mail 2025",
            status: "completed",
            result: "Bank asked for Q4 accounts.",
          }),
          subagentRecord({
            id: derivedId2,
            runId,
            childThreadId: orphanChild,
            title: "Mail 2026",
            status: "running",
            result: null,
          }),
          subagentRecord({
            id: "node:h3",
            runId,
            childThreadId: "task:h3",
            title: "Archive",
            status: "failed",
            result: "Provider timed out.",
          }),
          subagentRecord({
            id: "node:h4",
            runId,
            childThreadId: "task:h4",
            title: "Files",
            status: "cancelled",
            result: "Partial file notes.",
          }),
        ],
        new Map([[orphanChild, orphanRun]]),
        interrupted,
      );
      const env = Layer.merge(Layer.succeedContext(services), threads);

      yield* sweep().pipe(Effect.provide(env));
      yield* sweep().pipe(Effect.provide(env));

      assert.deepStrictEqual(interrupted, [{ threadId: orphanChild, runId: orphanRun }]);
      const rows = yield* sql<{
        ordinal: number;
        taskId: string | null;
        childThreadId: string | null;
        state: string;
        findings: string | null;
      }>`SELECT ordinal, task_id AS "taskId", child_thread_id AS "childThreadId", state, findings
        FROM avalon_helpers WHERE org_id = ${owner.orgId} AND wakeup_id = ${wakeupId}
        ORDER BY ordinal`;
      assert.deepStrictEqual(rows, [
        {
          ordinal: 1,
          taskId: derivedId1,
          childThreadId: "task:h1",
          state: "done",
          findings: "Bank asked for Q4 accounts.",
        },
        {
          ordinal: 2,
          taskId: derivedId2,
          childThreadId: orphanChild,
          state: "stopped",
          findings: null,
        },
        {
          ordinal: 3,
          taskId: "node:h3",
          childThreadId: "task:h3",
          state: "failed",
          findings: "Provider timed out.",
        },
        {
          ordinal: 4,
          taskId: "node:h4",
          childThreadId: "task:h4",
          state: "stopped",
          findings: "Partial file notes.",
        },
      ]);
      const notices = yield* sql<{ body: string }>`SELECT body FROM avalon_messages
        WHERE org_id = ${owner.orgId} AND chat_id = ${chatId} AND message_id = ${`helpers:${wakeupId}`}`;
      assert.deepStrictEqual(
        notices.map((row) => row.body),
        [
          "The helpers stopped when Avalon Flow restarted. Covered: Mail 2025. Not covered: Mail 2026, Archive, Files. What they found is saved; ask me to pick it up.",
        ],
      );
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "pickUp reconciles an unswept crashed batch and suppresses a later redundant restart notice",
  () =>
    Effect.gen(function* () {
      const {
        services,
        owner,
        chatId,
        wakeupId: nextWakeupId,
        sql,
      } = yield* setup({
        ask: "Pick up what the helpers found.",
      });
      const deadWakeupId = AvalonWakeupId.make("wakeup:crashed-batch");
      const deadRunId = RunId.make("run:crashed-batch");
      const childRunning = ThreadId.make("task:still-running");
      const childRun = RunId.make("run:still-running");
      yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, model, started_at,
          ended_at, status, event_ids, thread_id, run_id, audience)
        VALUES (${deadWakeupId}, ${owner.orgId}, ${agentId}, 'test', 0, 10, 'interrupted', '[]',
          ${threadId}, ${deadRunId}, 'owner_only')`;
      yield* sql`INSERT INTO avalon_helper_batches (org_id, wakeup_id, agent_id, chat_id,
          started_at, deadline_at)
        VALUES (${owner.orgId}, ${deadWakeupId}, ${agentId}, ${chatId}, 1, 1200000)`;
      yield* sql`INSERT INTO avalon_helpers (org_id, wakeup_id, ordinal, title, brief, task_id,
          child_thread_id, state, findings)
        VALUES (${owner.orgId}, ${deadWakeupId}, 1, 'Mail 2025', 'Read 2025', 'node:done-1',
            'task:done-1', 'running', NULL),
          (${owner.orgId}, ${deadWakeupId}, 2, 'Mail 2026', 'Read 2026', 'node:run-2',
            ${childRunning}, 'running', NULL)`;

      const interrupted: Array<{ readonly threadId: ThreadId; readonly runId?: RunId }> = [];
      const threads = threadsForSweep(
        [
          subagentRecord({
            id: "node:done-1",
            runId: deadRunId,
            childThreadId: "task:done-1",
            title: "Mail 2025",
            status: "completed",
            result: "Invoice INV-9 is due Friday.",
          }),
          subagentRecord({
            id: "node:run-2",
            runId: deadRunId,
            childThreadId: childRunning,
            title: "Mail 2026",
            status: "running",
            result: null,
          }),
        ],
        new Map([[childRunning, childRun]]),
        interrupted,
      );
      const env = Layer.merge(Layer.succeedContext(services), threads);

      const picked = yield* start(leadScope, {}).pipe(Effect.provide(env));
      assert.notStrictEqual(nextWakeupId, deadWakeupId);
      assert.deepStrictEqual(interrupted, [{ threadId: childRunning, runId: childRun }]);
      assert.include(picked.helpers[0]?.findings, "Invoice INV-9 is due Friday.");
      assert.strictEqual(picked.helpers[0]?.state, "done");
      assert.strictEqual(picked.helpers[1]?.state, "stopped");
      assert.deepStrictEqual(picked.notCovered, ["Mail 2026"]);

      // A delayed sweepLayer run after pickup must not post a stale restart notice.
      yield* sweep().pipe(Effect.provide(env));
      const notices = yield* sql<{ body: string }>`SELECT body FROM avalon_messages
        WHERE org_id = ${owner.orgId} AND chat_id = ${chatId}
          AND message_id = ${`helpers:${deadWakeupId}`}`;
      assert.deepStrictEqual(notices, []);
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "normal completion leaves no spurious sweep notice and sweep isolates a missing-chat batch",
  () =>
    Effect.gen(function* () {
      const { bridge, services, owner, chatId, wakeupId, sql } = yield* setup({
        ask: "Check the records.",
      });
      const tasks = journeyTasks(sql);
      tasks.helpers.script = {
        ends: () => ({ status: "completed", summary: "All records reconciled." }),
      };
      const done = yield* start(leadScope, {
        minutes: 5,
        helpers: [{ title: "Mail", brief: "Read mail" }],
      }).pipe(
        Effect.provideService(AvalonReplyBridge, bridge),
        Effect.provide(Layer.merge(tasks.layer, Layer.succeedContext(services))),
      );
      assert.deepStrictEqual(done.notCovered, []);
      yield* sql`UPDATE avalon_wakeups SET status = 'completed' WHERE wakeup_id = ${wakeupId}`;

      // Earlier batch pointing at a deleted chat plus a second valid crashed batch.
      const missingChatWake = AvalonWakeupId.make("wakeup:deleted-chat");
      const validCrashedWake = AvalonWakeupId.make("wakeup:valid-crashed");
      yield* sql`INSERT INTO avalon_helper_batches (org_id, wakeup_id, agent_id, chat_id,
          started_at, deadline_at)
        VALUES (${owner.orgId}, ${missingChatWake}, ${agentId}, 'deleted-chat', 1, 1200000),
          (${owner.orgId}, ${validCrashedWake}, ${agentId}, ${chatId}, 2, 1200000)`;
      yield* sql`INSERT INTO avalon_helpers (org_id, wakeup_id, ordinal, title, brief, state)
        VALUES (${owner.orgId}, ${missingChatWake}, 1, 'Ghost', 'Ghost', 'running'),
          (${owner.orgId}, ${validCrashedWake}, 1, 'Bank', 'Read bank', 'running')`;

      yield* sweep().pipe(Effect.provide(Layer.succeedContext(services)));

      const notices = yield* sql<{ messageId: string }>`SELECT message_id AS "messageId"
        FROM avalon_messages WHERE org_id = ${owner.orgId} AND message_id LIKE 'helpers:%'
        ORDER BY message_id`;
      assert.deepStrictEqual(
        notices.map((row) => row.messageId),
        [`helpers:${validCrashedWake}`],
      );
      const closed = yield* sql<{ wakeupId: string; reported: number }>`SELECT
          wakeup_id AS "wakeupId", reported_at IS NOT NULL AS reported
        FROM avalon_helper_batches WHERE org_id = ${owner.orgId}
          AND wakeup_id IN (${wakeupId}, ${missingChatWake}, ${validCrashedWake})
        ORDER BY wakeup_id`;
      assert.deepStrictEqual(closed, [
        { wakeupId, reported: 1 },
        { wakeupId: missingChatWake, reported: 1 },
        { wakeupId: validCrashedWake, reported: 1 },
      ]);
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "sweep and pickUp never match or interrupt earlier non-helper delegated tasks on the same run",
  () =>
    Effect.gen(function* () {
      const { services, owner, chatId, sql } = yield* setup({
        ask: "Pick up what the helpers found.",
      });
      const deadWake = AvalonWakeupId.make("wakeup:mixed-run");
      const sharedRun = RunId.make("run:mixed-run");
      const batchStartedAt = 5_000;
      yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, model, started_at,
          ended_at, status, event_ids, thread_id, run_id, audience)
        VALUES (${deadWake}, ${owner.orgId}, ${agentId}, 'test', 0, 6000, 'interrupted', '[]',
          ${threadId}, ${sharedRun}, 'owner_only')`;
      yield* sql`INSERT INTO avalon_helper_batches (org_id, wakeup_id, agent_id, chat_id,
          started_at, deadline_at)
        VALUES (${owner.orgId}, ${deadWake}, ${agentId}, ${chatId}, ${batchStartedAt}, 1200000)`;
      yield* sql`INSERT INTO avalon_helpers (org_id, wakeup_id, ordinal, title, brief, state,
          findings)
        VALUES (${owner.orgId}, ${deadWake}, 1, 'Build report', 'Check mail', 'starting', NULL),
          (${owner.orgId}, ${deadWake}, 2, 'Docs', 'Check docs', 'done', 'Docs look good.')`;

      const earlierSameTitleChild = ThreadId.make("task:non-helper-same-title");
      const earlierOtherChild = ThreadId.make("task:non-helper-build");
      const sameMsOtherChild = ThreadId.make("task:non-helper-same-ms");
      const interrupted: Array<{ readonly threadId: ThreadId; readonly runId?: RunId }> = [];
      const threads = threadsForSweep(
        [
          subagentRecord({
            id: "node:non-helper-1",
            runId: sharedRun,
            childThreadId: earlierSameTitleChild,
            title: "Build report",
            prompt: "Run the build pipeline and generate the release bundle.",
            startedAt: DateTime.makeUnsafe(1_000),
            status: "running",
            result: null,
          }),
          subagentRecord({
            id: "node:non-helper-2",
            runId: sharedRun,
            childThreadId: earlierOtherChild,
            title: "Deploy preview",
            prompt: "Deploy the staging branch.",
            startedAt: DateTime.makeUnsafe(1_000),
            status: "running",
            result: null,
          }),
          subagentRecord({
            id: "node:non-helper-3",
            runId: sharedRun,
            childThreadId: sameMsOtherChild,
            title: "Build report",
            prompt: "Compile the report without helper instructions.",
            startedAt: DateTime.makeUnsafe(batchStartedAt),
            status: "running",
            result: null,
          }),
        ],
        new Map([
          [earlierSameTitleChild, RunId.make("run:nh-1")],
          [earlierOtherChild, RunId.make("run:nh-2")],
          [sameMsOtherChild, RunId.make("run:nh-3")],
        ]),
        interrupted,
      );
      const env = Layer.merge(Layer.succeedContext(services), threads);

      // pickUp reconciles the unswept batch first; none of the non-helper tasks may be touched.
      const picked = yield* start(leadScope, {}).pipe(Effect.provide(env));
      assert.deepStrictEqual(interrupted, []);
      assert.strictEqual(picked.helpers[0]?.state, "stopped");
      assert.strictEqual(picked.helpers[1]?.state, "done");

      // Re-open reported_at to prove sweep also leaves every non-helper task untouched.
      yield* sql`UPDATE avalon_helper_batches SET reported_at = NULL WHERE wakeup_id = ${deadWake}`;
      yield* sql`UPDATE avalon_helpers SET state = 'starting', task_id = NULL, child_thread_id = NULL
        WHERE wakeup_id = ${deadWake} AND ordinal = 1`;
      yield* sweep().pipe(Effect.provide(env));
      assert.deepStrictEqual(interrupted, []);
      const [row1] = yield* sql<{ taskId: string | null; state: string }>`SELECT
          task_id AS "taskId", state FROM avalon_helpers
        WHERE org_id = ${owner.orgId} AND wakeup_id = ${deadWake} AND ordinal = 1`;
      assert.deepStrictEqual(row1, { taskId: null, state: "stopped" });
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "interrupting start while delegateTask yields after commit records and cancels the child with zero orphans",
  () =>
    Effect.gen(function* () {
      const { bridge, services, owner, chatId, wakeupId, sql } = yield* setup({
        ask: "Check the records.",
      });
      const dispatched = yield* Deferred.make<void>();
      const releaseRead = yield* Deferred.make<void>();
      const liveChildren = new Set<string>();
      const cancelled: Array<string> = [];
      let delegateCalls = 0;

      const stubTasks = Layer.succeed(OrchestratorMcpService, {
        delegateTask: (_scope: McpInvocationScope, input: { readonly title?: string }) =>
          Effect.gen(function* () {
            delegateCalls += 1;
            const taskId = NodeId.make(`node:helper-yield-${delegateCalls}`);
            const childThreadId = ThreadId.make(`task:helper-yield-${delegateCalls}`);
            liveChildren.add(taskId);
            yield* Deferred.succeed(dispatched, undefined);
            // Mirrors real delegateTask calling restore(readTask(...)) after committing the child.
            yield* Deferred.await(releaseRead);
            return {
              taskId,
              childThreadId,
              title: input.title ?? null,
              status: "running" as const,
              workState: "working" as const,
              hasPendingQuestion: false,
              pendingApproval: null,
              summary: "",
              latestTerminalSummary: null,
            };
          }),
        cancelTask: (_scope: McpInvocationScope, input: { readonly taskId: NodeId }) =>
          Effect.sync(() => {
            liveChildren.delete(input.taskId);
            cancelled.push(input.taskId);
            return { taskId: input.taskId, status: "cancelled" as const };
          }),
        taskStatus: (_scope: McpInvocationScope, taskId: NodeId) =>
          Effect.succeed({
            taskId,
            childThreadId: ThreadId.make("task:helper-yield-1"),
            title: "Mail",
            status: "cancelled" as const,
            workState: "result_available" as const,
            hasPendingQuestion: false,
            pendingApproval: null,
            summary: "",
            latestTerminalSummary: null,
          }),
      } as never);

      const batch = yield* start(leadScope, {
        minutes: 5,
        helpers: [
          { title: "Mail", brief: "Read mail" },
          { title: "Docs", brief: "Read docs" },
        ],
      }).pipe(
        Effect.provideService(AvalonReplyBridge, bridge),
        Effect.provide(Layer.merge(stubTasks, Layer.succeedContext(services))),
        Effect.forkScoped,
      );

      yield* Deferred.await(dispatched);
      const interrupting = yield* Fiber.interrupt(batch).pipe(Effect.forkScoped);
      yield* Effect.yieldNow;
      yield* Deferred.succeed(releaseRead, undefined);
      yield* Fiber.join(interrupting);

      assert.strictEqual(delegateCalls, 1);
      assert.deepStrictEqual(cancelled, ["node:helper-yield-1"]);
      assert.strictEqual(liveChildren.size, 0);
      const rows = yield* sql<{
        ordinal: number;
        taskId: string | null;
        state: string;
      }>`SELECT ordinal, task_id AS "taskId", state FROM avalon_helpers
        WHERE org_id = ${owner.orgId} AND wakeup_id = ${wakeupId} ORDER BY ordinal`;
      assert.deepStrictEqual(rows, [
        { ordinal: 1, taskId: "node:helper-yield-1", state: "stopped" },
        { ordinal: 2, taskId: null, state: "stopped" },
      ]);
      const notices = yield* sql<{ body: string }>`SELECT body FROM avalon_messages
        WHERE org_id = ${owner.orgId} AND chat_id = ${chatId}
          AND message_id = ${`helpers:${wakeupId}`}`;
      assert.lengthOf(notices, 1);
    }).pipe(Effect.provide(layer)),
);
