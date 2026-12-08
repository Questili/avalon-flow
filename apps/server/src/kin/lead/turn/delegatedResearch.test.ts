// @effect-diagnostics nodeBuiltinImport:off globalFetch:off globalJsonInEffect:off - In-process scripted agent driving the real Kin MCP endpoint and Claude session hooks.
import * as NodePath from "node:path";
import { assert, it } from "@effect/vitest";
import {
  IsoDateTime,
  KinAgentId,
  KinWakeupId,
  MessageId,
  NodeId,
  NonNegativeInt,
  ProjectId,
  ProviderInstanceId,
  RunId,
  ThreadId,
  TurnItemId,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2Run,
  type OrchestratorMcpDelegateTaskResult,
  type OrchestratorMcpThreadReadResult,
} from "@t3tools/contracts";
import { type Tool, Toolkit } from "effect/ai";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import type * as Scope from "effect/Scope";
import { HttpEffect, HttpRouter, HttpServer, HttpServerRequest } from "effect/http";
import { unixPathAddress } from "effect/net/NetAddress";
import { vi } from "vite-plus/test";

import { createScriptAgent } from "../../../../../../scripts/kin-verify/script-agent.ts";
import { ServerConfig } from "../../../config.ts";
import { OrchestratorMcpService } from "../../../mcp/OrchestratorMcpService.ts";
import * as McpSessions from "../../../mcp/McpSessionRegistry.ts";
import * as McpToolAccess from "../../../mcp/McpToolAccess.ts";
import { liveThreadShell } from "../../../mcp/McpToolAccess.testkit.ts";
import * as OrchestratorHandlers from "../../../mcp/toolkits/orchestrator/handlers.ts";
import { OrchestratorToolkit } from "../../../mcp/toolkits/orchestrator/tools.ts";
import { ThreadManagementService } from "../../../orchestration-v2/ThreadManagementService.ts";
import { RemoteDelegation } from "../../../peer/RemoteDelegation.ts";
import { KinChatRepository } from "../../chat/KinChatRepository.ts";
import { KinChatService } from "../../chat/KinChatServiceKey.ts";
import { KinIdentity } from "../../chat/KinIdentity.ts";
import { startAgentWakeup } from "../../chat/WakeupAuthority.testkit.ts";
import { hookDecision } from "../../claudeConfinement.testkit.ts";
import * as Kin from "../../layer.ts";
import * as KinMcp from "../../mcp/layer.ts";
import { registerToolkit } from "../../mcp/registerToolkit.ts";
import { handlers as docHandlers } from "../../work/mcp/docHandlers.ts";
import { KinDocsToolkit } from "../../work/mcp/docTools.ts";
import { PAGE_NOT_GIVEN } from "../../sales/text.ts";
import { fullSessionRefusal } from "../AgentSession.ts";
import { wakeupRun } from "../Audience.testkit.ts";
import { SESSION_REFUSAL } from "../Audience.ts";
import * as Handoff from "../Handoff.ts";
import { LeadMemory } from "../LeadMemory.ts";
import {
  inheritSession,
  OUTSIDE_REFUSAL,
  outsideRead,
  outsideStamp,
  stampReads,
} from "../OutsideContent.ts";
import * as TaskWake from "../TaskWake.ts";
import { KinEventQueue } from "../KinEventQueue.ts";
import { captureClaudeOptions } from "./providers/claude.testkit.ts";
import { journeyLayer } from "./journeys.testkit.ts";

const at = "2026-12-09T10:00:00.000Z";
const instanceId = ProviderInstanceId.make("claudeAgent");
const reportSummary = [
  "# Studio Cloud Backup Comparison",
  "",
  "Sources read: https://vendors.example/pricing.",
  "Findings: VaultCraft ($15/seat/mo, native macOS, 30-day retention) outperforms CloudBarn ($24/seat/mo).",
  "Uncertain: enterprise restore SLA above 10 TB is not published.",
].join("\n");

const readResult = (threadId: ThreadId, text: string): OrchestratorMcpThreadReadResult => ({
  thread: {
    threadId,
    projectId: ProjectId.make("authority-project"),
    title: "Research backup providers",
    createdBy: "agent",
    creationSource: "mcp",
    status: "idle",
    latestRunId: RunId.make("run:child-1"),
    activeRunId: null,
    providerInstanceId: instanceId,
    model: "claude-opus-5-5",
    runtimeMode: "full-access",
    interactionMode: "default",
    linkedPullRequest: null,
    titleRegeneration: null,
    branch: null,
    worktreePath: null,
    parentThreadId: null,
    relationshipToParent: "subagent",
    runCount: NonNegativeInt.make(1),
    itemCount: NonNegativeInt.make(1),
    pendingRequestCount: NonNegativeInt.make(0),
    archived: false,
    settled: false,
    settledAt: null,
    snoozed: false,
    snoozedUntil: null,
    createdAt: IsoDateTime.make(at),
    updatedAt: IsoDateTime.make(at),
  },
  recentRuns: [],
  items: [
    {
      position: NonNegativeInt.make(1),
      visibility: "local",
      sourceThreadId: threadId,
      itemId: TurnItemId.make("item:child-final"),
      runId: RunId.make("run:child-1"),
      messageId: MessageId.make("msg:child-final"),
      createdBy: "agent",
      creationSource: "mcp",
      type: "assistant_message",
      status: "completed",
      title: null,
      text,
      textTruncated: false,
      updatedAt: IsoDateTime.make(at),
    },
  ],
  nextPosition: null,
  hasMore: false,
});

const selected = <Tools extends Record<string, Tool.Any>, All extends Tools>(
  toolkit: Toolkit.Toolkit<Tools>,
  handlers: McpToolAccess.HandlersLayer<All>,
) => registerToolkit(toolkit, handlers as unknown as McpToolAccess.HandlersLayer<Tools>);

const registrations = Layer.mergeAll(
  selected(
    Toolkit.make(
      OrchestratorToolkit.tools.delegate_task,
      OrchestratorToolkit.tools.task_status,
      OrchestratorToolkit.tools.t3_thread_read,
    ),
    OrchestratorHandlers.layer,
  ),
  registerToolkit(KinDocsToolkit, docHandlers),
);

it.effect(
  "delegated research end-to-end: lead delegates clean, child searches twice and reads search result, woken lead reads result, stays outside-read, files doc and replies",
  () =>
    Effect.gen(function* () {
      const offline = vi
        .spyOn(globalThis, "fetch")
        .mockRejectedValue(new Error("Unexpected network in delegated research test"));
      yield* Effect.addFinalizer(() => Effect.sync(() => offline.mockRestore()));

      const kin = yield* Kin.KinServer;
      const services = Option.getOrThrow(kin.services);
      const sql = yield* SqlClient.SqlClient;
      const config = yield* ServerConfig;
      const identity = Context.get(services, KinIdentity);
      const chat = Context.get(services, KinChatService);
      const repo = Context.get(services, KinChatRepository);
      const queue = Context.get(services, KinEventQueue);
      const rhea = identity.owner;
      const { orgId } = rhea;

      const agentId = KinAgentId.make("chief-of-staff");
      const leadThread = ThreadId.make("kin:chief-of-staff");
      const childThread = ThreadId.make("task:research-backup-1");
      const taskId = NodeId.make("node:research-backup-1");
      const searchResultUrl = "https://vendors.example/pricing";

      yield* repo.insertAgent({
        orgId,
        agentId,
        ownerPersonId: rhea.personId,
        displayName: "Chief of staff",
        role: "lead",
        createdAt: at,
      });
      const direct = yield* chat.createDirect(rhea, { orgId, agentId });
      yield* sql`INSERT INTO kin_leads (org_id, agent_id, name, level, level_since, thread_id,
          models_json, worker_projects_json, owner_chat_id, domain)
        VALUES (${orgId}, ${agentId}, 'Chief of staff', 'L1', 0, ${leadThread}, '{}', '[]',
          ${direct.chatId}, 'chief-of-staff')`;
      yield* identity.registerAgentThread({ orgId, agentId, threadId: leadThread });

      // 1. Owner asks for research; wakeup_1 starts cleanly with its run.
      const askMsg = yield* chat.send(rhea, {
        chatId: direct.chatId,
        body: "Research and compare cloud backup providers for our studio and file a report.",
        clientMessageId: "owner-research-1",
      });
      const wake1Id = yield* startAgentWakeup({
        orgId,
        agentId,
        threadId: leadThread,
        message: askMsg,
      });
      const [wake1Row] = yield* sql<{ runId: string }>`SELECT run_id AS "runId" FROM kin_wakeups
        WHERE wakeup_id = ${wake1Id}`;
      const run1Id = RunId.make(wake1Row!.runId);

      let taskState: OrchestratorMcpDelegateTaskResult["status"] = "running";
      let childSummary: string | null = null;
      const taskResult = (): OrchestratorMcpDelegateTaskResult => ({
        taskId,
        status: taskState,
        childThreadId: childThread,
        childRunId: RunId.make("run:child-1"),
        childNodeId: NodeId.make("node:child-1"),
        workState: taskState === "completed" ? "result_available" : "working",
        hasPendingChildRuns: false,
        latestTerminalRunId: taskState === "completed" ? RunId.make("run:child-1") : null,
        latestTerminalStatus: taskState === "completed" ? "completed" : null,
        latestTerminalSummary: childSummary,
        latestTerminalResultContextTransferId: null,
        providerInstanceId: instanceId,
        model: null,
        summary: childSummary,
        resultContextTransferId: null,
        hasPendingQuestion: false,
        pendingApproval: null,
        waitTimedOut: false,
      });

      const noticeId = MessageId.make("delegated-completion:research-1");
      const wakeRun2 = RunId.make("run:lead-wake-2");
      const threadRecords = {
        messages: [
          {
            id: noticeId,
            threadId: leadThread,
            runId: wakeRun2,
            role: "user",
            createdAt: DateTime.makeUnsafe(Date.parse(at)),
            delegatedCompletion: {
              parentRunId: run1Id,
              generation: 1,
              taskIds: [taskId],
            },
          } as unknown as OrchestrationV2ConversationMessage,
        ],
        runs: [
          {
            id: wakeRun2,
            ordinal: 2,
            userMessageId: noticeId,
            status: "running",
          } as OrchestrationV2Run,
        ],
      };

      const threadManagement = Layer.mock(ThreadManagementService)({
        getThreadShell: (id) =>
          Effect.succeed({ ...liveThreadShell(id), providerInstanceId: instanceId }),
        getThreadRecords: () => Effect.succeed(threadRecords as never),
      });

      const orchestratorMcp = Layer.mock(OrchestratorMcpService)({
        delegateTask: (caller) =>
          Effect.gen(function* () {
            const parentThread = caller.thread!.threadId;
            yield* sql`INSERT INTO orchestration_v2_projection_subagents (subagent_id, thread_id, run_id,
                parent_node_id, provider, child_thread_id, origin, status, updated_at, payload_json)
              VALUES (${taskId}, ${parentThread}, ${run1Id}, 'node', 'claudeAgent', ${childThread},
                'app_owned', 'running', ${at}, '{}')`.pipe(Effect.orDie);
            return taskResult();
          }),
        taskStatus: (_caller, id) =>
          Effect.sync(() => {
            assert.strictEqual(id, taskId);
            return taskResult();
          }),
        readThread: (_caller, input) =>
          Effect.sync(() => readResult(input.threadId, childSummary ?? "")),
      });

      const registry = yield* Layer.build(
        KinMcp.registry(McpSessions.layer).pipe(
          Layer.provide(
            Layer.mock(HttpServer.HttpServer)({ address: unixPathAddress("in-process") }),
          ),
        ),
      );
      const mcp = Context.get(registry, McpSessions.McpSessionRegistry);
      const http = yield* HttpRouter.toHttpEffect(
        KinMcp.endpoint(registrations).pipe(
          Layer.provide(Layer.succeedContext(registry)),
          Layer.provide(Handoff.layer),
          Layer.provide(threadManagement),
          Layer.provide(orchestratorMcp),
          Layer.provide(Layer.mock(RemoteDelegation)({})),
          Layer.provide(Layer.mock(LeadMemory)({})),
          Layer.provide(Layer.succeedContext(services)),
        ),
      );

      const fs = yield* Effect.serviceOption(
        (yield* Effect.promise(() => import("effect/FileSystem"))).FileSystem,
      );
      const fileSystem = Option.getOrThrow(fs);
      const cwd = NodePath.join(config.stateDir, "kin", "delegated-research");
      const turnsDir = NodePath.join(cwd, "turns");
      yield* fileSystem.makeDirectory(turnsDir, { recursive: true });

      let turnSeq = 0;
      const playLead = Effect.fnUntraced(function* (
        calls: ReadonlyArray<{
          readonly name: string;
          readonly arguments?: Record<string, unknown>;
        }>,
      ) {
        const id = `research-turn-${++turnSeq}`;
        yield* fileSystem.writeFileString(
          NodePath.join(turnsDir, `${id}.json`),
          JSON.stringify({ calls }),
        );
        const credential = yield* mcp.issue({
          threadId: leadThread,
          providerInstanceId: instanceId,
        });
        const context = yield* Effect.context<never>();
        const handler = HttpEffect.toWebHandlerWith<
          never,
          HttpServerRequest.HttpServerRequest | Scope.Scope
        >(context)(http);
        const fetcher: typeof fetch = async (url, init) => {
          assert.strictEqual(url, credential.config.endpoint);
          return handler(new Request(url, init));
        };
        yield* Effect.promise(async () => {
          type Msg = Parameters<Parameters<typeof createScriptAgent>[0]>[0];
          const pending = new Map<number, (result: Msg) => void>();
          const receive = createScriptAgent(
            (message) => {
              if (typeof message.id === "number") pending.get(message.id)?.(message);
            },
            cwd,
            fetcher,
          );
          const send = async (reqId: number, method: string, params: Record<string, unknown>) => {
            const response = await new Promise<Msg>((resolve) => {
              pending.set(reqId, resolve);
              receive({ id: reqId, method, params });
            });
            pending.delete(reqId);
            assert.isUndefined(response.error);
            return response.result;
          };
          const { sessionId } = (await send(1, "session/new", {
            cwd,
            mcpServers: [
              {
                url: credential.config.endpoint,
                headers: [{ name: "authorization", value: credential.config.authorizationHeader }],
              },
            ],
          })) as { sessionId: string };
          await send(2, "session/prompt", {
            sessionId,
            prompt: [{ type: "text", text: `[kv:${id}]` }],
          });
        });
        const parsed = JSON.parse(
          yield* fileSystem.readFileString(NodePath.join(turnsDir, `${id}.result.json`)),
        ) as {
          results: ReadonlyArray<{
            readonly name: string;
            readonly error?: string;
            readonly response?: {
              readonly error?: { readonly code?: number; readonly message?: string };
              readonly result?: {
                readonly isError?: boolean;
                readonly content?: ReadonlyArray<{ readonly text?: string }>;
                readonly structuredContent?: Record<string, unknown>;
              };
            };
          }>;
        };
        return parsed.results;
      });

      // 2. Lead calls delegate_task BEFORE any outside read.
      const [delegated] = yield* playLead([
        {
          name: "delegate_task",
          arguments: {
            task: "Compare cloud backup providers for a 15-person studio. Check multiple live sources, read pricing pages, and return the full report.",
          },
        },
      ]);
      assert.isUndefined(delegated?.error);
      assert.strictEqual(delegated?.response?.result?.isError, false);

      // 3. Child research thread runs two WebSearches and reads a page returned by the search.
      const { options: childOptions } = yield* captureClaudeOptions({
        thread: childThread,
        cwd,
        model: "claude-opus-5-5",
        environment: {},
      });
      assert.strictEqual(
        yield* Effect.promise(() =>
          hookDecision(childOptions, "WebSearch", { query: "cloud backup pricing studio" }),
        ),
        "allowed",
        "child first WebSearch",
      );
      // Claude's PostToolUse hook records URLs returned by WebSearch so WebFetch may open them.
      const postSearch = childOptions.hooks?.PostToolUse ?? [];
      for (const matcher of postSearch) {
        for (const hook of matcher.hooks) {
          yield* Effect.promise(() =>
            hook(
              {
                session_id: "child-session",
                transcript_path: "",
                cwd,
                hook_event_name: "PostToolUse",
                tool_name: "WebSearch",
                tool_input: { query: "cloud backup pricing studio" },
                tool_response: {
                  query: "cloud backup pricing studio",
                  results: [
                    {
                      tool_use_id: "srvtoolu_child_1",
                      content: [
                        {
                          title: "VaultCraft Pricing",
                          url: searchResultUrl,
                          snippet: "Plans from $15/seat",
                        },
                      ],
                    },
                  ],
                  durationSeconds: 0.8,
                },
                tool_use_id: "tool-child-search-1",
              },
              "tool-child-search-1",
              { signal: new AbortController().signal },
            ),
          );
        }
      }
      assert.strictEqual(
        yield* Effect.promise(() =>
          hookDecision(childOptions, "WebSearch", { query: "cloud backup macos restore" }),
        ),
        "allowed",
        "child second WebSearch",
      );
      assert.strictEqual(
        yield* Effect.promise(() =>
          hookDecision(childOptions, "WebFetch", { url: searchResultUrl }),
        ),
        "allowed",
        "child page read from search results",
      );
      assert.deepStrictEqual(
        yield* Effect.promise(() =>
          hookDecision(childOptions, "WebFetch", { url: "https://unshown.example/secret" }),
        ),
        { refused: PAGE_NOT_GIVEN },
        "child arbitrary unshown WebFetch stays refused under main's address rule",
      );
      assert.deepStrictEqual(
        yield* Effect.promise(() => hookDecision(childOptions, "Bash", { command: "ls" })),
        { refused: SESSION_REFUSAL.outside },
        "child shell stays refused after web reads",
      );
      // E2: child's web reads must NOT stamp the parent's delegating turn (parent read nothing yet).
      assert.isFalse(
        yield* outsideRead({ orgId, wakeupId: wake1Id }),
        "parent delegating turn stays clean while child reads the web",
      );
      assert.isUndefined(
        yield* fullSessionRefusal(leadThread),
        "parent delegating turn keeps its session while child runs",
      );

      // Child finishes with its full report as its final message.
      taskState = "completed";
      childSummary = reportSummary;
      yield* sql`UPDATE orchestration_v2_projection_subagents SET status = 'completed'
        WHERE subagent_id = ${taskId}`;
      yield* queue.finish({ orgId, wakeupId: wake1Id, status: "completed" });

      // 4. Task completion wakes the lead through TaskWake + queue.claim + inheritSession (WakeupRunner path).
      const taskWake = yield* TaskWake.make.pipe(
        Effect.provide(Layer.mergeAll(Layer.succeed(KinEventQueue, queue), threadManagement)),
      );
      yield* taskWake.enqueue(threadRecords.messages[0]!);
      yield* TestClock.adjust(20_000);
      const wake2Id = KinWakeupId.make("wake-research-finished");
      const claimed = yield* Effect.scoped(
        queue.claim({ orgId, agentId, wakeupId: wake2Id, model: "claude-opus-5-5" }),
      );
      assert.isTrue(
        claimed.some((event) => event._tag === "task.finished"),
        "task.finished event was claimed",
      );
      yield* wakeupRun({
        threadId: leadThread,
        runId: wakeRun2,
        ordinal: 2,
        wakeupId: wake2Id,
      });
      yield* sql`UPDATE orchestration_v2_projection_runs SET status = 'completed' WHERE run_id = ${run1Id}`;
      yield* sql`UPDATE orchestration_v2_projection_runs SET status = 'running' WHERE run_id = ${wakeRun2}`;
      yield* sql`UPDATE kin_wakeups SET thread_id = ${leadThread}, run_id = ${wakeRun2},
          audience = 'owner_only' WHERE wakeup_id = ${wake2Id}`;
      yield* inheritSession({
        orgId,
        wakeupId: wake2Id,
        fromWakeupIds: [wake1Id],
      });

      // 5. Woken lead reads the child's result, is now marked outside-read, stays blocked on shell
      //    and delegate_task, files the report with doc_create, and replies in chat.
      const [statusStep, readStep, blockedDelegate, docStep] = yield* playLead([
        { name: "task_status", arguments: { taskId } },
        { name: "t3_thread_read", arguments: { threadId: childThread } },
        {
          name: "delegate_task",
          arguments: { task: "Spawn another thread after reading web report" },
        },
        {
          name: "doc_create",
          arguments: {
            title: "Studio Cloud Backup Comparison",
            kind: "report",
            body: reportSummary,
          },
        },
      ]);

      assert.isUndefined(statusStep?.error, JSON.stringify(statusStep));
      assert.strictEqual(statusStep?.response?.result?.isError, false, JSON.stringify(statusStep));
      assert.include(JSON.stringify(statusStep?.response?.result), "VaultCraft");

      assert.isUndefined(readStep?.error, JSON.stringify(readStep));
      assert.strictEqual(readStep?.response?.result?.isError, false, JSON.stringify(readStep));

      // Reading the child's result marked the woken turn outside-read with the child's web reads.
      assert.isTrue(
        yield* outsideRead({ orgId, wakeupId: wake2Id }),
        "woken turn is marked outside-read after reading child result",
      );
      const stamp = yield* outsideStamp({ orgId, wakeupId: wake2Id });
      assert.isDefined(stamp);
      assert.isTrue(
        stampReads(stamp!).some((item) => item.k === "web" && item.host === "vendors.example"),
        `expected vendors.example in woken turn outside stamp, got ${stamp}`,
      );

      // Shell and further delegation stay refused in the woken turn.
      assert.strictEqual(yield* fullSessionRefusal(leadThread), SESSION_REFUSAL.outside);
      const { options: leadWake2Options } = yield* captureClaudeOptions({
        thread: leadThread,
        cwd,
        model: "claude-opus-5-5",
        environment: {},
      });
      assert.deepStrictEqual(
        yield* Effect.promise(() => hookDecision(leadWake2Options, "Bash", { command: "pwd" })),
        { refused: SESSION_REFUSAL.outside },
        "woken lead shell call is refused",
      );
      assert.strictEqual(blockedDelegate?.response?.error?.message, OUTSIDE_REFUSAL);

      // doc_create succeeds even though the woken turn is marked outside-read.
      assert.isUndefined(docStep?.error, JSON.stringify(docStep));
      assert.strictEqual(docStep?.response?.result?.isError, false, JSON.stringify(docStep));
      const docJson = JSON.stringify(docStep?.response?.result);
      assert.include(docJson, "Studio Cloud Backup Comparison");

      // Lead posts the takeaway reply to the owner's direct chat using its real wakeup identity.
      const leadIdentity = Option.getOrThrow(
        yield* identity.agentForWakeup({ orgId, wakeupId: KinWakeupId.make(wake2Id) }),
      );
      const reply = yield* chat.send(leadIdentity, {
        chatId: direct.chatId,
        body: "Filed the full Studio Cloud Backup Comparison report. I recommend VaultCraft ($15/seat/mo); enterprise restore SLA above 10 TB is still unconfirmed.",
        clientMessageId: "lead-research-reply-1",
        intent: "evidence",
        reply: true,
      });
      assert.strictEqual(reply.status, "posted");
      assert.include(reply.body, "VaultCraft");
      const [saved] = yield* sql<{ body: string }>`SELECT body FROM kin_messages
        WHERE org_id = ${orgId} AND message_id = ${reply.messageId}`;
      assert.strictEqual(saved?.body, reply.body);
    }).pipe(Effect.provide(journeyLayer)),
);

it.effect(
  "E1: after outside text, pure reads of own delegated children succeed while writes/delegations stay refused",
  () =>
    Effect.gen(function* () {
      const kin = yield* Kin.KinServer;
      const services = Option.getOrThrow(kin.services);
      const sql = yield* SqlClient.SqlClient;
      const identity = Context.get(services, KinIdentity);
      const chat = Context.get(services, KinChatService);
      const repo = Context.get(services, KinChatRepository);
      const rhea = identity.owner;
      const { orgId } = rhea;

      const agentId = KinAgentId.make("growth");
      const leadThread = ThreadId.make("kin:growth");
      const childThread = ThreadId.make("task:growth-research-1");
      const taskId = NodeId.make("node:growth-research-1");

      yield* repo.insertAgent({
        orgId,
        agentId,
        ownerPersonId: rhea.personId,
        displayName: "Growth",
        role: "lead",
        createdAt: at,
      });
      const direct = yield* chat.createDirect(rhea, { orgId, agentId });
      yield* sql`INSERT INTO kin_leads (org_id, agent_id, name, level, level_since, thread_id,
          models_json, worker_projects_json, owner_chat_id, domain)
        VALUES (${orgId}, ${agentId}, 'Growth', 'L1', 0, ${leadThread}, '{}', '[]',
          ${direct.chatId}, 'growth')`;
      yield* identity.registerAgentThread({ orgId, agentId, threadId: leadThread });

      const askMsg = yield* chat.send(rhea, {
        chatId: direct.chatId,
        body: "Read the research thread result.",
        clientMessageId: "owner-growth-read-1",
      });
      const wakeId = yield* startAgentWakeup({
        orgId,
        agentId,
        threadId: leadThread,
        message: askMsg,
      });
      const [wakeRow] = yield* sql<{ runId: string }>`SELECT run_id AS "runId" FROM kin_wakeups
        WHERE wakeup_id = ${wakeId}`;
      yield* sql`INSERT INTO orchestration_v2_projection_subagents (subagent_id, thread_id, run_id,
          parent_node_id, provider, child_thread_id, origin, status, updated_at, payload_json)
        VALUES (${taskId}, ${leadThread}, ${wakeRow!.runId}, 'node', 'claudeAgent', ${childThread},
          'app_owned', 'completed', ${at}, '{}')`;

      // Pre-mark the turn outside-read (simulating inherited or prior outside read).
      yield* sql`INSERT INTO kin_wakeup_outside_reads (org_id, wakeup_id, read_at, source)
        VALUES (${orgId}, ${wakeId}, ${Date.parse(at)}, 'web:vendors.example')`;

      const orchestratorMcp = Layer.mock(OrchestratorMcpService)({
        taskStatus: () =>
          Effect.succeed({
            taskId,
            status: "completed" as const,
            childThreadId: childThread,
            childRunId: RunId.make("run:growth-child-1"),
            childNodeId: NodeId.make("node:growth-child-1"),
            workState: "result_available" as const,
            hasPendingChildRuns: false,
            latestTerminalRunId: RunId.make("run:growth-child-1"),
            latestTerminalStatus: "completed" as const,
            latestTerminalSummary: reportSummary,
            latestTerminalResultContextTransferId: null,
            providerInstanceId: instanceId,
            model: null,
            summary: reportSummary,
            resultContextTransferId: null,
            hasPendingQuestion: false,
            pendingApproval: null,
            waitTimedOut: false,
          }),
        readThread: (_caller, input) => Effect.succeed(readResult(input.threadId, reportSummary)),
        sendToThread: () => Effect.die("t3_thread_send must be refused after outside text"),
        cancelTask: () => Effect.die("task_cancel must be refused after outside text"),
      });

      const registry = yield* Layer.build(
        KinMcp.registry(McpSessions.layer).pipe(
          Layer.provide(
            Layer.mock(HttpServer.HttpServer)({ address: unixPathAddress("in-process") }),
          ),
        ),
      );
      const mcp = Context.get(registry, McpSessions.McpSessionRegistry);
      const http = yield* HttpRouter.toHttpEffect(
        KinMcp.endpoint(
          Layer.mergeAll(
            selected(
              Toolkit.make(
                OrchestratorToolkit.tools.task_status,
                OrchestratorToolkit.tools.t3_thread_read,
                OrchestratorToolkit.tools.t3_thread_send,
                OrchestratorToolkit.tools.task_cancel,
              ),
              OrchestratorHandlers.layer,
            ),
          ),
        ).pipe(
          Layer.provide(Layer.succeedContext(registry)),
          Layer.provide(Handoff.layer),
          Layer.provide(
            Layer.mock(ThreadManagementService)({
              getThreadShell: (id) =>
                Effect.succeed({ ...liveThreadShell(id), providerInstanceId: instanceId }),
            }),
          ),
          Layer.provide(orchestratorMcp),
          Layer.provide(Layer.mock(RemoteDelegation)({})),
          Layer.provide(Layer.mock(LeadMemory)({})),
          Layer.provide(Layer.succeedContext(services)),
        ),
      );

      const credential = yield* mcp.issue({ threadId: leadThread, providerInstanceId: instanceId });
      const context = yield* Effect.context<never>();
      const handler = HttpEffect.toWebHandlerWith<
        never,
        HttpServerRequest.HttpServerRequest | Scope.Scope
      >(context)(http);
      let reqId = 1;
      const callMcp = (method: string, params: Record<string, unknown>, session?: string) =>
        Effect.promise(async () => {
          const response = await handler(
            new Request(credential.config.endpoint, {
              method: "POST",
              headers: {
                authorization: credential.config.authorizationHeader,
                "content-type": "application/json",
                accept: "application/json, text/event-stream",
                ...(session !== undefined ? { "mcp-session-id": session } : {}),
              },
              body: JSON.stringify({ jsonrpc: "2.0", id: reqId++, method, params }),
            }),
          );
          return {
            session: response.headers.get("mcp-session-id") ?? session,
            body: await response.text(),
          };
        });
      const init = yield* callMcp("initialize", {
        protocolVersion: "2025-03-26",
        capabilities: {},
        clientInfo: { name: "test", version: "1" },
      });
      const statusRes = yield* callMcp(
        "tools/call",
        { name: "task_status", arguments: { taskId } },
        init.session,
      );
      assert.include(statusRes.body, '"isError":false', statusRes.body);
      assert.include(statusRes.body, "VaultCraft");

      const readRes = yield* callMcp(
        "tools/call",
        { name: "t3_thread_read", arguments: { threadId: childThread } },
        init.session,
      );
      assert.include(readRes.body, '"isError":false', readRes.body);
      assert.include(readRes.body, "VaultCraft");

      const sendRes = yield* callMcp(
        "tools/call",
        { name: "t3_thread_send", arguments: { threadId: childThread, message: "keep going" } },
        init.session,
      );
      assert.include(sendRes.body, OUTSIDE_REFUSAL);

      const cancelRes = yield* callMcp(
        "tools/call",
        { name: "task_cancel", arguments: { taskId } },
        init.session,
      );
      assert.include(cancelRes.body, OUTSIDE_REFUSAL);
    }).pipe(Effect.provide(journeyLayer)),
);
