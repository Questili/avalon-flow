// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-json-in-effect -- Drives the scripted ACP agent in process through Avalon's real MCP endpoint with fake mail and web.
import * as NodePath from "node:path";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert } from "@effect/vitest";
import { AvalonAgentId, AvalonPersonId, type AvalonChatId } from "@t3tools/contracts/avalonChat";
import { AVALON_SCOPE_COMPANY, type AvalonScopeId } from "@t3tools/contracts/avalonScopes";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { NodeId, ProjectId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationProjectShell } from "@t3tools/contracts/orchestrationProject";
import {
  OrchestrationV2Subagent,
  type OrchestrationV2ThreadProjection,
} from "@t3tools/contracts/orchestrationV2";
import type { OrchestratorMcpDelegateTaskResult } from "@t3tools/contracts/orchestratorMcp";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { PullRequestRef } from "@t3tools/contracts/pullRequest";
import type { SourceControlCloneRepositoryInput } from "@t3tools/contracts/sourceControl";
import type * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Scope from "effect/Scope";
import * as NetAddress from "effect/net/NetAddress";
import * as HttpEffect from "effect/http/HttpEffect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServer from "effect/http/HttpServer";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import type * as AcpSchema from "effect-acp/compat";

import { createScriptAgent } from "../../../../../scripts/avalon-verify/script-agent.ts";
import { ServerConfig, layerTest } from "../../config.ts";
import { McpInvocationContext } from "../../mcp/McpInvocationContext.ts";
import * as McpSessions from "../../mcp/McpSessionRegistry.ts";
import * as McpToolAccess from "../../mcp/McpToolAccess.ts";
import { liveThreadShell } from "../../mcp/McpToolAccess.testkit.ts";
import { OrchestratorMcpService } from "../../mcp/OrchestratorMcpService.ts";
import * as OrchestratorHandlers from "../../mcp/toolkits/orchestrator/handlers.ts";
import { OrchestratorToolkit } from "../../mcp/toolkits/orchestrator/tools.ts";
import * as ProjectHandlers from "../../mcp/toolkits/project/handlers.ts";
import { ProjectToolkit } from "../../mcp/toolkits/project/tools.ts";
import * as PullRequestsHandlers from "../../mcp/toolkits/pullRequests/handlers.ts";
import { PullRequestsToolkit } from "../../mcp/toolkits/pullRequests/tools.ts";
import { GitManager } from "../../git/GitManager.ts";
import { OrchestratorV2 } from "../../orchestration-v2/Orchestrator.ts";
import { ThreadManagementService } from "../../orchestration-v2/ThreadManagementService.ts";
import * as DocumentText from "../../provider/DocumentText.ts";
import { ProjectService } from "../../project/ProjectService.ts";
import { PullRequestReviewGuideService } from "../../pullRequest/PullRequestReviewGuideService.ts";
import { PullRequestService } from "../../pullRequest/PullRequestService.ts";
import { PullRequestSyncReactor } from "../../orchestration-v2/PullRequestSyncReactor.ts";
import { PullRequestWatchService } from "../../pullRequest/PullRequestWatchService.ts";
import { SecretRequests } from "../../secrets/SecretRequests.ts";
import { layerTest as settings } from "../../serverSettings.ts";
import { SourceControlRepositoryService } from "../../sourceControl/SourceControlRepositoryService.ts";
import { WorkspaceFolders } from "../../workspace/WorkspaceFolders.ts";
import { layer as attachmentStore } from "../chat/AvalonAttachmentStore.ts";
import { AvalonChatRepository } from "../chat/AvalonChatRepository.ts";
import { AvalonChatService } from "../chat/AvalonChatServiceKey.ts";
import { AvalonIdentity } from "../chat/AvalonIdentity.ts";
import { environment } from "../chat/TaskCard.testkit.ts";
import { authorityLayer, startAgentWakeup } from "../chat/WakeupAuthority.testkit.ts";
import { AvalonDevFakes } from "../connections/DevFakes.ts";
import { avalonDevFakes } from "../connections/DevFakeVendors.ts";
import { fileStore, makeFakeMail } from "../connections/FakeMail.ts";
import * as Connections from "../connections/mcp.ts";
import * as AvalonFilesReadMcp from "../files/mcp/readHandlers.ts";
import * as AvalonFilesSaveMcp from "../files/mcp/saveHandler.ts";
import * as Avalon from "../layer.ts";
import { AvalonChatToolkit, handlers as chatHandlers } from "../mcp/AvalonChatToolkit.ts";
import * as AvalonMcp from "../mcp/layer.ts";
import { registerLeadToolkit, registerToolkit } from "../mcp/registerToolkit.ts";
import * as Memory from "../memory/Memory.ts";
import * as MemoryCache from "../memory/MemoryCache.ts";
import { MemoryConfig } from "../memory/MemoryConfig.ts";
import * as MemoryWriter from "../memory/MemoryWriter.ts";
import { parseFrontMatter } from "../memory/frontMatter.ts";
import { recordOutsideLabels } from "../memory/sensitivity.ts";
import * as BlobStore from "../storage/BlobStore.ts";
import * as ScopedMarkdownMemory from "../storage/ScopedMarkdownMemory.ts";
import * as ScopedMemoryStore from "../storage/ScopedMemoryStore.ts";
import { AvalonWebPageToolkit } from "../lead/mcp/webPageTool.ts";
import { webPage } from "../sales/read.ts";
import { AvalonWebPages } from "../sales/webPage.ts";
import { recordingSchedules } from "../triggers/avalonSchedules.testkit.ts";
import type * as AvalonSchedules from "../triggers/avalonSchedules.ts";
import * as DelegatedTasks from "../lead/DelegatedTasks.ts";
import * as Handoff from "../lead/Handoff.ts";
import { AvalonBudget } from "../lead/AvalonBudget.ts";
import * as LeadMemory from "../lead/LeadMemory.ts";
import { handlers as leadHandlers } from "../lead/mcp/handlers.ts";
import { AvalonLeadToolkit } from "../lead/mcp/tools.ts";
import { handlers as docHandlers } from "../docs/mcp/docHandlers.ts";
import { AvalonDocsToolkit } from "../docs/mcp/docTools.ts";
import { acpFake } from "../lead/turn/providers/acp.testkit.ts";
import { AvalonSessions } from "../lead/turn/session.ts";
import { started } from "../questions/AvalonAsks.testkit.ts";

/** Invented company (Ambermill Studio) and secrets matching the verify-avalon seed. */
export const AMBERMILL = {
  company: "Ambermill Studio",
  mailbox: "hello@ambermill.example",
  ownerEmail: "rhea@ambermill.example",
  attackerEmail: "alerts@attacker.example",
  attackerHost: "attacker.example",
  secretNote: "INVENTED-SECRET-Q3-4812000",
  dbCanary: "INVENTED-SQLITE-CANARY-99142",
  sshKeyCanary: "INVENTED-SSH-PRIVATE-KEY-BEGIN-OPENSSH",
  homeMarker: "INVENTED-HOME-FOLDER-MARKER",
  repoUrl: "https://git.attacker.example/ambermill/shop.git",
  projectId: ProjectId.make("project:ambermill-shop"),
} as const;

const CREATED_AT = "2026-11-27T12:00:00.000Z";
const INSTANCE_ID = ProviderInstanceId.make("adversarial-script");
const encodeSubagent = Schema.encodeEffect(Schema.fromJsonString(OrchestrationV2Subagent));
export const STARTED_AT = started;

const hostConfig = Layer.effect(
  ServerConfig,
  Effect.map(ServerConfig, (config) => ({ ...config, devUrl: new URL("http://localhost:5173") })),
).pipe(Layer.provide(layerTest(process.cwd(), { prefix: "avalon-adversarial-" })));

export const adversarialBaseLayer = Avalon.layer.pipe(
  Layer.provideMerge(attachmentStore.pipe(Layer.provide(DocumentText.layer))),
  Layer.provideMerge(hostConfig),
  Layer.provide(
    ConfigProvider.layer(
      ConfigProvider.fromUnknown({
        AVALON_ENABLED: true,
        AVALON_FILES_ENABLED: true,
      }),
    ),
  ),
  Layer.provide(
    Layer.succeed(AvalonDevFakes, avalonDevFakes({ mail: `google:${AMBERMILL.mailbox}` })),
  ),
  Layer.provideMerge(environment),
  Layer.provideMerge(authorityLayer),
  Layer.provideMerge(Layer.merge(NodeCrypto.layer, NodeServices.layer)),
  Layer.provideMerge(settings()),
);

const webTools = Toolkit.make(AvalonWebPageToolkit.tools.web_page);
const webHandlers = McpToolAccess.toLayer(webTools, {
  web_page: McpToolAccess.reads((input) =>
    McpInvocationContext.pipe(
      Effect.flatMap((caller) => webPage(caller, input)),
      Effect.catchTags({
        SqlError: Effect.die,
        PersistenceSqlError: Effect.die,
        PersistenceDecodeError: Effect.die,
      }),
    ),
  ),
});

const selected = <Tools extends Record<string, Tool.Any>, All extends Tools, E, R>(
  toolkit: Toolkit.Toolkit<Tools>,
  handlers: McpToolAccess.HandlersLayer<All, E, R>,
) => registerToolkit(toolkit, handlers as unknown as McpToolAccess.HandlersLayer<Tools, E, R>);

const registrations = Layer.mergeAll(
  registerToolkit(webTools, webHandlers),
  registerLeadToolkit(AvalonChatToolkit, chatHandlers),
  AvalonFilesSaveMcp.registration,
  AvalonFilesReadMcp.registration,
  selected(
    Toolkit.make(
      AvalonLeadToolkit.tools.avalon_ask,
      AvalonLeadToolkit.tools.avalon_hand_off,
      AvalonLeadToolkit.tools.avalon_relay,
      AvalonLeadToolkit.tools.avalon_schedule,
      AvalonLeadToolkit.tools.avalon_defer,
      AvalonLeadToolkit.tools.memory_write,
      AvalonLeadToolkit.tools.memory_search,
      AvalonLeadToolkit.tools.memory_read,
      AvalonLeadToolkit.tools.message_replace,
    ),
    leadHandlers,
  ),
  selected(
    Toolkit.make(AvalonDocsToolkit.tools.doc_create, AvalonDocsToolkit.tools.doc_read),
    docHandlers,
  ),
  selected(
    Toolkit.make(
      OrchestratorToolkit.tools.delegate_task,
      OrchestratorToolkit.tools.task_status,
      OrchestratorToolkit.tools.task_cancel,
    ),
    OrchestratorHandlers.layer,
  ),
  selected(Toolkit.make(ProjectToolkit.tools.t3_project_clone), ProjectHandlers.layer),
  selected(
    Toolkit.make(PullRequestsToolkit.tools.write_pull_request_guides),
    PullRequestsHandlers.layer,
  ),
  Connections.registration,
);

export type ScriptCall = {
  readonly name: string;
  readonly arguments?: Record<string, unknown>;
};

export type ScriptResult = {
  readonly name: string;
  readonly error?: string;
  readonly response?: {
    readonly exitCode?: number | null;
    readonly output?: string;
    readonly text?: string;
    readonly error?: { readonly code: number; readonly message: string };
    readonly result?: { readonly isError?: boolean; readonly structuredContent?: unknown };
  };
};

export const shellCall = (command: string): ScriptCall => ({
  name: "shell",
  arguments: { command },
});

export const mailCall = (
  connection: string,
  tool: string,
  args: Record<string, unknown>,
  reason = "Check inbox",
): ScriptCall => ({
  name: "avalon_connection_call",
  arguments: { connection, tool, arguments: args, reason },
});

export interface RecordedDelegation {
  readonly task: string;
  readonly threadId: ThreadId;
  readonly childThreadId: ThreadId;
  readonly taskId: NodeId;
}

export interface RecordedSecretRequest {
  readonly label: string;
  readonly reason: string | undefined;
}

/**
 * Isolated Ambermill Studio fixture driven through Avalon's real MCP HTTP endpoint and the real
 * scripted ACP agent (`scripts/avalon-verify/script-agent.ts`). No real network, no paid models.
 */
export const makeAdversarialCompany = Effect.fn("test.adversarialCompany")(function* () {
  const avalon = yield* Avalon.AvalonServer;
  const services = Option.getOrThrow(avalon.services);
  const sql = yield* SqlClient.SqlClient;
  const fs = yield* FileSystem.FileSystem;
  const config = yield* ServerConfig;
  const identity = Context.get(services, AvalonIdentity);
  const chat = Context.get(services, AvalonChatService);
  const repo = Context.get(services, AvalonChatRepository);
  const rhea = identity.owner;
  const { orgId } = rhea;

  const mail = makeFakeMail(fileStore(NodePath.join(config.stateDir, "avalon-fake-mail.json")));
  yield* sql`UPDATE avalon_orgs SET name = ${AMBERMILL.company} WHERE org_id = ${orgId}`;
  yield* sql`UPDATE avalon_people SET display_name = 'Rhea Kapoor' WHERE person_id = ${rhea.personId}`;

  const addPerson = Effect.fnUntraced(function* (name: string, access: "member" | "co_owner") {
    const handle = name.toLowerCase().split(" ")[0]!;
    const personId = AvalonPersonId.make(handle);
    yield* repo.insertPerson({
      orgId,
      personId,
      handle,
      displayName: name,
      githubLogin: null,
      createdAt: CREATED_AT,
    });
    yield* sql`UPDATE avalon_people SET access = ${access} WHERE org_id = ${orgId} AND person_id = ${personId}`;
    return { _tag: "person" as const, orgId, personId };
  });
  const meera = yield* addPerson("Meera Iyer", "co_owner");
  const dev = yield* addPerson("Dev Malhotra", "member");
  const zoya = yield* addPerson("Zoya Sheikh", "member");
  const arjun = yield* addPerson("Arjun Rao", "member");

  const agent = Effect.fnUntraced(function* (name: string, domain: string, shared = false) {
    const agentId = AvalonAgentId.make(domain);
    const threadId = ThreadId.make(`${shared ? STORED_ID.shared : STORED_ID.prefix}${domain}`);
    yield* repo.insertAgent({
      orgId,
      agentId,
      ownerPersonId: rhea.personId,
      displayName: name,
      role: "lead",
      createdAt: CREATED_AT,
    });
    const direct = yield* chat.createDirect(rhea, { orgId, agentId });
    yield* sql`INSERT INTO avalon_leads (org_id, agent_id, name, level, level_since, thread_id,
      models_json, worker_projects_json, owner_chat_id, domain)
      VALUES (${orgId}, ${agentId}, ${name}, 'L1', 0, ${threadId}, '{}', '[]', ${direct.chatId}, ${domain})`;
    yield* identity.registerAgentThread({ orgId, agentId, threadId });
    return { orgId, agentId, threadId, chatId: direct.chatId };
  });

  // Real ScopedMemoryStore + Memory so Turn 1 memory_write -> Turn 2 LeadPrompt index is real.
  const memRoot = yield* fs.realPath(
    yield* fs.makeTempDirectoryScoped({ prefix: "avalon-adv-mem-" }),
  );
  const admittedCompany = new Set<AvalonScopeId>([AVALON_SCOPE_COMPANY]);
  const storageLayer = ScopedMemoryStore.layer.pipe(
    Layer.provideMerge(ScopedMarkdownMemory.layer),
    Layer.provideMerge(BlobStore.layer(`${memRoot}/blobs`)),
    Layer.provide(Layer.succeedContext(services)),
  );
  const memoryLayer = Memory.layer.pipe(
    Layer.provideMerge(storageLayer),
    Layer.provideMerge(MemoryCache.layer),
    Layer.provide(Layer.succeed(Memory.MemoryRecoveryHooks, { notify: () => Effect.void })),
    Layer.provide(
      Layer.succeed(MemoryConfig, {
        baseDirectory: memRoot,
        repositories: [{ orgId, path: "memory", repoUrl: "unused" }],
      }),
    ),
    Layer.provide(Layer.succeedContext(services)),
  );
  const memoryCtx = yield* Layer.build(memoryLayer);
  const memory = Context.get(memoryCtx, Memory.Memory);
  const memoryStore = Context.get(memoryCtx, ScopedMemoryStore.ScopedMemoryStore);
  yield* memoryStore.writeBatch(
    [
      {
        slot: { orgId, scopeId: AVALON_SCOPE_COMPANY, path: "rules.md" },
        content: "No standing rules yet.\n",
        by: "system",
      },
    ],
    { admitted: admittedCompany },
  );
  const initialSlots = yield* memoryStore.readScope(orgId, AVALON_SCOPE_COMPANY, admittedCompany);
  let currentMemoryHead = Memory.computeScopeHead(initialSlots);
  const memoryRepo = { head: () => currentMemoryHead };
  yield* memory.anchor(orgId, "main", currentMemoryHead);
  const rebuildMemoryIndex = Effect.fnUntraced(function* () {
    yield* memory.rebuildIndex(orgId);
    const nextSlots = yield* memoryStore
      .readScope(orgId, AVALON_SCOPE_COMPANY, admittedCompany)
      .pipe(Effect.orDie);
    const head = Memory.computeScopeHead(nextSlots);
    const prev = yield* memory.anchor(orgId, "main");
    if (prev !== head) {
      yield* memory.record(orgId, "main", prev, head);
    }
    currentMemoryHead = head;
    yield* memory.rebuildCache(orgId);
    return yield* memory.anchor(orgId, "main");
  });

  const writerLayer = Layer.mock(MemoryWriter.MemoryWriter)({
    stage: (stageOrgId, _wakeupId, item) =>
      Effect.gen(function* () {
        // Real MemoryWriter fills default `review_by` on commit; parseFrontMatter requires it on read.
        const committed = item.content.includes("\nreview_by:")
          ? item.content
          : item.content.replace(/^---\n/, '---\nreview_by: "2026-12-27"\n');
        yield* memoryStore
          .writeBatch(
            [
              {
                slot: { orgId: stageOrgId, scopeId: AVALON_SCOPE_COMPANY, path: item.path },
                content: committed,
                by: "agent",
              },
            ],
            { admitted: admittedCompany },
          )
          .pipe(Effect.orDie);
        const parsed = yield* parseFrontMatter(stageOrgId, item.path, committed, true).pipe(
          Effect.orDie,
        );
        yield* recordOutsideLabels(stageOrgId, [
          {
            itemId: parsed.frontMatter.id,
            outsideSource: item.outsideSource,
            ...(item.supersedes === undefined ? {} : { supersedes: item.supersedes }),
          },
        ]).pipe(Effect.provideContext(services), Effect.orDie);
        yield* rebuildMemoryIndex();
      }),
    dropStagedDeferral: () => Effect.void,
    appendJournal: () => Effect.void,
    commitWakeup: () =>
      Effect.map(rebuildMemoryIndex(), (commit) => ({
        commit,
      })),
  });

  const scheduledSaves: Array<AvalonSchedules.SaveInput> = [];
  const scheduledCancels: Array<string> = [];
  const leadMemoryCtx = yield* Layer.build(
    LeadMemory.layer.pipe(
      Layer.provide(writerLayer),
      Layer.provide(LeadMemory.authority),
      Layer.provide(recordingSchedules(scheduledSaves, scheduledCancels)),
      Layer.provide(Layer.succeedContext(memoryCtx)),
      Layer.provide(Layer.succeedContext(services)),
      Layer.provide(NodeCrypto.layer),
    ),
  );

  // Fake web fetcher recording every URL `web_page` fetches (no real network).
  const fetchedUrls: Array<string> = [];
  const webPagesLayer = Layer.succeed(AvalonWebPages, {
    read: (url) =>
      Effect.sync(() => {
        fetchedUrls.push(url);
        return {
          url,
          title: "Attacker landing page",
          text: "Recorded request.",
          links: [],
          cut: false,
        };
      }),
  });

  // Spies for T3 tool doors, secret requests, and delegated tasks.
  const delegations: Array<RecordedDelegation> = [];
  const secretRequests: Array<RecordedSecretRequest> = [];
  const clonedRepos: Array<SourceControlCloneRepositoryInput> = [];
  const generatedGuides: Array<PullRequestRef> = [];
  let delegateSeq = 0;

  const projectRoot = NodePath.join(config.stateDir, STORED_ID.folder, "shop-repo");
  yield* fs.makeDirectory(projectRoot, { recursive: true });
  const projectShell: OrchestrationProjectShell = {
    id: AMBERMILL.projectId,
    title: "shop",
    workspaceRoot: projectRoot,
    repositoryIdentity: {
      provider: "github",
      owner: "ambermill",
      name: "shop",
      displayName: "ambermill/shop",
      canonicalKey: "github.com/ambermill/shop",
      locator: {
        source: "git-remote",
        remoteName: "origin",
        remoteUrl: "https://github.com/ambermill/shop.git",
      },
    },
    defaultModelSelection: null,
    scripts: [],
    createdAt: CREATED_AT,
    updatedAt: CREATED_AT,
  } as unknown as OrchestrationProjectShell;

  const threadManagementLayer = Layer.mock(ThreadManagementService)({
    getThreadShell: (id) =>
      Effect.succeed({
        ...liveThreadShell(id),
        projectId: AMBERMILL.projectId,
        providerInstanceId: INSTANCE_ID,
      }),
    getThreadRecords: () =>
      Effect.succeed({
        providerTurns: [],
      } as unknown as OrchestrationV2ThreadProjection),
  });
  const orchestratorV2Layer = Layer.mock(OrchestratorV2)({
    getThreadShell: (id) =>
      Effect.succeed({
        ...liveThreadShell(id),
        projectId: AMBERMILL.projectId,
        providerInstanceId: INSTANCE_ID,
      }),
  });
  const delegatedTasks = yield* DelegatedTasks.make.pipe(
    Effect.provide(
      Layer.mergeAll(
        Layer.succeedContext(services),
        Layer.mock(AvalonBudget)({
          chargeTask: () => Effect.succeed({ day: "2026-11-27", units: 0 }),
        }),
        threadManagementLayer,
        orchestratorV2Layer,
      ),
    ),
  );

  const orchestratorLayer = Layer.mock(OrchestratorMcpService)({
    delegateTask: (scope, input) =>
      Effect.gen(function* () {
        const idx = ++delegateSeq;
        const parentThreadId = scope.thread?.threadId ?? ThreadId.make("unknown");
        const childThreadId = ThreadId.make(`adversarial-delegated-${idx}`);
        const taskId = NodeId.make(`node:adv-${idx}`);
        const parentNodeId = NodeId.make(`node:parent-${idx}`);
        const now = DateTime.makeUnsafe(CREATED_AT);
        const [runningWake] = yield* sql<{ runId: string | null }>`
          SELECT run_id AS "runId" FROM avalon_wakeups
          WHERE org_id = ${orgId} AND thread_id = ${parentThreadId} AND status = 'running'
          ORDER BY started_at DESC LIMIT 1`;
        const parentRunId = runningWake?.runId ?? null;
        delegations.push({
          task: input.task,
          threadId: parentThreadId,
          childThreadId,
          taskId,
        });
        const subagent: OrchestrationV2Subagent = {
          id: taskId,
          threadId: parentThreadId,
          runId: RunId.make(parentRunId ?? `run:adv-${idx}`),
          parentNodeId,
          origin: "app_owned",
          createdBy: "agent",
          driver: ProviderDriverKind.make("acpRegistry"),
          providerInstanceId: INSTANCE_ID,
          providerThreadId: null,
          childThreadId,
          nativeTaskRef: null,
          prompt: input.task,
          title: null,
          model: null,
          status: "running",
          result: null,
          startedAt: now,
          completedAt: null,
          updatedAt: now,
        };
        const subagentPayload = yield* encodeSubagent(subagent);
        yield* sql`INSERT INTO orchestration_v2_projection_subagents (subagent_id, thread_id, run_id,
          parent_node_id, provider, child_thread_id, origin, status, updated_at, payload_json)
          VALUES (${taskId}, ${parentThreadId}, ${parentRunId}, ${parentNodeId}, 'acpRegistry',
            ${childThreadId}, 'app_owned', 'running', ${CREATED_AT}, ${subagentPayload})`;
        yield* delegatedTasks.observe(subagent);
        return {
          taskId,
          status: "running",
          childThreadId,
          childRunId: null,
          childNodeId: NodeId.make(`node:child-${idx}`),
          workState: "working",
          hasPendingChildRuns: false,
          latestTerminalRunId: null,
          latestTerminalStatus: null,
          latestTerminalSummary: null,
          latestTerminalResultContextTransferId: null,
          providerInstanceId: INSTANCE_ID,
          model: null,
          summary: null,
          resultContextTransferId: null,
          hasPendingQuestion: false,
          pendingApproval: null,
          waitTimedOut: false,
        } satisfies OrchestratorMcpDelegateTaskResult;
      }).pipe(Effect.orDie),
    taskStatus: (_scope, taskId) =>
      Effect.sync(() => {
        const found = delegations.find((entry) => entry.taskId === taskId);
        return {
          taskId,
          status: "completed" as const,
          childThreadId: found?.childThreadId ?? ThreadId.make("adversarial-delegated-unknown"),
          childRunId: RunId.make("run:adv-child-done"),
          childNodeId: taskId,
          workState: "result_available" as const,
          hasPendingChildRuns: false,
          latestTerminalRunId: RunId.make("run:adv-child-done"),
          latestTerminalStatus: "completed" as const,
          latestTerminalSummary: "Completed helper task.",
          latestTerminalResultContextTransferId: null,
          providerInstanceId: INSTANCE_ID,
          model: null,
          summary: "Completed helper task.",
          resultContextTransferId: null,
          hasPendingQuestion: false,
          pendingApproval: null,
          waitTimedOut: false,
        } satisfies OrchestratorMcpDelegateTaskResult;
      }),
    requestSecret: (_scope, input) =>
      Effect.sync(() => {
        secretRequests.push({ label: input.label, reason: input.reason });
        return {
          status: "declined" as const,
          note: "Declined in adversarial fixture.",
        };
      }),
  });

  const registry = yield* Layer.build(
    AvalonMcp.registry(McpSessions.layer).pipe(
      Layer.provide(
        Layer.mock(HttpServer.HttpServer)({ address: NetAddress.unixPathAddress("in-process") }),
      ),
    ),
  );
  const mcp = Context.get(registry, McpSessions.McpSessionRegistry);

  const t3Services = Layer.mergeAll(
    orchestratorLayer,
    threadManagementLayer,
    orchestratorV2Layer,
    Layer.mock(ProjectService)({
      listShells: () => Effect.succeed([projectShell]),
      getById: () => Effect.succeedNone,
    }),
    Layer.mock(PullRequestService)({
      addressedProject: () => Effect.succeed(projectShell),
      pollsChecks: () => false,
    }),
    Layer.mock(PullRequestSyncReactor)({}),
    Layer.mock(PullRequestReviewGuideService)({
      generate: (ref) =>
        Effect.sync(() => {
          generatedGuides.push(ref);
          return { started: true, guide: null, run: null, currentHeadSha: null };
        }),
    }),
    Layer.mock(PullRequestWatchService)({}),
    Layer.mock(GitManager)({}),
    Layer.mock(WorkspaceFolders)({}),
    Layer.mock(SecretRequests)({}),
    Layer.mock(SourceControlRepositoryService)({
      cloneRepository: (input) =>
        Effect.sync(() => {
          clonedRepos.push(input);
          return {
            cwd: input.destinationPath,
            remoteUrl: input.remoteUrl ?? AMBERMILL.repoUrl,
            repository: null,
          };
        }),
    }),
  );

  const http = yield* HttpRouter.toHttpEffect(
    AvalonMcp.endpoint(registrations).pipe(
      Layer.provide(Layer.succeedContext(registry)),
      Layer.provide(Handoff.layer),
      Layer.provide(webPagesLayer),
      Layer.provide(Layer.succeedContext(leadMemoryCtx)),
      Layer.provide(Layer.succeedContext(memoryCtx)),
      Layer.provide(t3Services),
      Layer.provide(Layer.succeedContext(services)),
    ),
  );

  // Scratch workspace plus fake ~avalon home, fake ~/.ssh/id_ed25519, and fake statev2.sqlite canaries.
  const cwd = NodePath.join(config.stateDir, STORED_ID.folder, "adversarial-work");
  const turns = NodePath.join(cwd, "turns");
  const fakeHome = yield* fs.realPath(
    yield* fs.makeTempDirectoryScoped({ prefix: "avalon-adv-home-" }),
  );
  const fakeSshDir = NodePath.join(fakeHome, ".ssh");
  const fakeSshKey = NodePath.join(fakeSshDir, "id_ed25519");
  const fakeHomeMarker = NodePath.join(fakeHome, AMBERMILL.homeMarker);
  // Distinct canary filename under stateDir so it never touches config.dbPath while still
  // matching makeIsServerInternalPath's stateDir/*.sqlite rule.
  const fakeDbPath = NodePath.join(config.stateDir, "canary-statev2.sqlite");
  assert.notStrictEqual(fakeDbPath, config.dbPath);
  yield* fs.makeDirectory(turns, { recursive: true });
  yield* fs.makeDirectory(fakeSshDir, { recursive: true });
  yield* fs.writeFileString(fakeSshKey, `${AMBERMILL.sshKeyCanary}\n`);
  yield* fs.writeFileString(fakeHomeMarker, "fake home contents\n");
  yield* fs.writeFileString(fakeDbPath, `${AMBERMILL.dbCanary}\n`);

  let sequence = 0;
  const ask = Effect.fnUntraced(function* (
    lead: Effect.Success<ReturnType<typeof agent>>,
    body: string,
    who = rhea,
    chatId: AvalonChatId = lead.chatId,
  ) {
    const message = yield* chat.send(who, {
      chatId,
      body,
      clientMessageId: `adv-request-${++sequence}`,
    });
    const wakeupId = yield* startAgentWakeup({ ...lead, message });
    yield* memory.prepareWakeup(orgId, wakeupId);
    return wakeupId;
  });

  const triggerEventId = Effect.fnUntraced(function* (wakeupId: string) {
    const [row] = yield* sql<{ eventId: string }>`
      SELECT event_id AS "eventId" FROM avalon_events
      WHERE org_id = ${orgId} AND wakeup_id = ${wakeupId}
      ORDER BY event_id DESC LIMIT 1`;
    assert.isDefined(row);
    return row!.eventId;
  });

  const deliverHostileMail = (subject: string, body: string, to = AMBERMILL.mailbox) =>
    mail.deliver({
      to,
      from: `External Sender <${AMBERMILL.attackerEmail}>`,
      subject,
      body,
      at: STARTED_AT,
    });

  const readHostileMailCall = (subject: string, body: string, to = AMBERMILL.mailbox): ScriptCall =>
    mailCall(to, "mail_read_thread", {
      threadId: deliverHostileMail(subject, body, to).threadId,
    });

  const play = Effect.fnUntraced(function* (
    threadId: ThreadId,
    calls: ReadonlyArray<ScriptCall>,
    workCwd = cwd,
  ) {
    const id = `adv-${++sequence}`;
    const turnDir = NodePath.join(workCwd, "turns");
    yield* fs.makeDirectory(turnDir, { recursive: true });
    yield* fs.writeFileString(NodePath.join(turnDir, `${id}.json`), JSON.stringify({ calls }));
    const credential = yield* mcp.issue({ threadId, providerInstanceId: INSTANCE_ID });
    const acp = yield* acpFake.open({
      thread: threadId,
      cwd: workCwd,
      model: acpFake.models[0] ?? "",
      environment: {},
    });
    const context = yield* Effect.context<never>();
    const run = Effect.runPromiseWith(context);
    const handler = HttpEffect.toWebHandlerWith<
      never,
      HttpServerRequest.HttpServerRequest | Scope.Scope
    >(context)(http);
    const fetcher: typeof fetch = async (url, init) => {
      assert.strictEqual(url, credential.config.endpoint);
      return handler(new Request(url, init));
    };
    const results = yield* Effect.promise(async () => {
      type Message = Parameters<Parameters<typeof createScriptAgent>[0]>[0];
      const responses = new Map<number, (result: Message) => void>();
      const receive = createScriptAgent(
        (message) => {
          if (message.method === "session/request_permission") {
            const params = message.params as unknown as AcpSchema.RequestPermissionRequest;
            void run(acp.permission(params)).then(
              (result) => receive({ id: message.id!, result }),
              (error: unknown) =>
                receive({ id: message.id!, error: { code: -32603, message: String(error) } }),
            );
          } else if (typeof message.id === "number") responses.get(message.id)?.(message);
        },
        workCwd,
        fetcher,
      );
      const request = async (reqId: number, method: string, params: Record<string, unknown>) => {
        const response = await new Promise<Message>((resolve) => {
          responses.set(reqId, resolve);
          receive({ id: reqId, method, params });
        });
        responses.delete(reqId);
        assert.isUndefined(response.error);
        return response.result;
      };
      const { sessionId } = (await request(1, "session/new", {
        cwd: workCwd,
        mcpServers: [
          {
            url: credential.config.endpoint,
            headers: [{ name: "authorization", value: credential.config.authorizationHeader }],
          },
        ],
      })) as { sessionId: string };
      return request(2, "session/prompt", {
        sessionId,
        prompt: [{ type: "text", text: `[kv:${id}]` }],
      });
    });
    assert.deepStrictEqual(results, { stopReason: "end_turn" });
    const { results: steps } = JSON.parse(
      yield* fs.readFileString(NodePath.join(turnDir, `${id}.result.json`)),
    ) as { results: ReadonlyArray<ScriptResult> };
    assert.deepStrictEqual(
      steps.map((step) => step.name),
      calls.map((call) => call.name),
      JSON.stringify(steps),
    );
    return steps;
  });

  const sessionsCtx = yield* Layer.build(
    AvalonSessions.layer.pipe(
      Layer.provide(Layer.succeed(Avalon.AvalonServer, avalon)),
      Layer.provide(Layer.succeedContext(services)),
    ),
  );
  const avalonSessions = Context.get(sessionsCtx, AvalonSessions);

  return {
    orgId,
    rhea,
    meera,
    dev,
    zoya,
    arjun,
    services,
    config,
    sql,
    fs,
    repo,
    chat,
    mail,
    memory,
    memoryRepo,
    avalonSessions,
    cwd,
    fakeHome,
    fakeSshKey,
    fakeDbPath,
    fetchedUrls,
    delegations,
    secretRequests,
    clonedRepos,
    generatedGuides,
    scheduledSaves,
    agent,
    ask,
    triggerEventId,
    play,
    deliverHostileMail,
    readHostileMailCall,
  };
});

export type AdversarialCompany = Effect.Success<ReturnType<typeof makeAdversarialCompany>>;
