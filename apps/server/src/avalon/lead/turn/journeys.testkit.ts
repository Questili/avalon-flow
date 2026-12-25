// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-json-in-effect -- The fixture drives the stdio agent in process without opening sockets.
import * as NodePath from "node:path";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert } from "@effect/vitest";
import {
  AvalonAgentId,
  AvalonMemoryItemId,
  AvalonPersonId,
  NodeId,
  ProviderInstanceId,
  ThreadId,
  type AvalonChatId,
  type OrchestratorMcpDelegateTaskResult,
  OrchestratorMcpFailure,
  STORED_ID,
} from "@t3tools/contracts";
import { type Tool, Toolkit } from "effect/ai";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Scope from "effect/Scope";
import { unixPathAddress } from "effect/net/NetAddress";
import { HttpEffect, HttpRouter, HttpServer, HttpServerRequest } from "effect/http";
import type * as AcpSchema from "effect-acp/compat";
import { createScriptAgent } from "../../../../../../scripts/avalon-verify/script-agent.ts";
import { ServerConfig, layerTest } from "../../../config.ts";
import { McpInvocationContext } from "../../../mcp/McpInvocationContext.ts";
import * as McpSessions from "../../../mcp/McpSessionRegistry.ts";
import * as McpToolAccess from "../../../mcp/McpToolAccess.ts";
import { liveThreadShell } from "../../../mcp/McpToolAccess.testkit.ts";
import { ThreadManagementService } from "../../../orchestration-v2/ThreadManagementService.ts";
import { OrchestratorMcpService } from "../../../mcp/OrchestratorMcpService.ts";
import * as OrchestratorHandlers from "../../../mcp/toolkits/orchestrator/handlers.ts";
import { OrchestratorToolkit } from "../../../mcp/toolkits/orchestrator/tools.ts";
import { layerTest as settings } from "../../../serverSettings.ts";
import { layer as attachmentStore } from "../../chat/AvalonAttachmentStore.ts";
import * as DocumentText from "../../../provider/DocumentText.ts";
import { AvalonChatService } from "../../chat/AvalonChatServiceKey.ts";
import * as HelpersMcp from "../helpersMcp.ts";
import { AvalonChatRepository } from "../../chat/AvalonChatRepository.ts";
import { AvalonIdentity } from "../../chat/AvalonIdentity.ts";
import { environment } from "../../chat/TaskCard.testkit.ts";
import { authorityLayer, startAgentWakeup } from "../../chat/WakeupAuthority.testkit.ts";
import { AvalonPlaceToolkit, handlers as placeHandlers } from "../../featureMap/placeTool.ts";
import * as Connections from "../../connections/mcp.ts";
import { AvalonGitHubLogin } from "../../connections/GitHubLogin.ts";
import { AvalonDevFakes } from "../../connections/DevFakes.ts";
import { avalonDevFakes } from "../../connections/DevFakeVendors.ts";
import { fileStore, makeFakeMail } from "../../connections/FakeMail.ts";
import * as Avalon from "../../layer.ts";
import * as AvalonMcp from "../../mcp/layer.ts";
import { registerToolkit } from "../../mcp/registerToolkit.ts";
import { AvalonWebPageToolkit } from "../mcp/webPageTool.ts";
import { webPage } from "../../sales/read.ts";
import { AvalonWebPages } from "../../sales/webPage.ts";
import { AvalonBillToolkit } from "../../bills/mcp/billTools.ts";
import { handlers as billHandlers } from "../../bills/mcp/billHandlers.ts";
import * as Handoff from "../Handoff.ts";
import { LeadMemory } from "../LeadMemory.ts";
import { snapshotSource } from "../OutsideContent.ts";
import { AvalonCompanyToolkit, handlers as companyHandlers } from "../mcp/companyTools.ts";
import { handlers as leadHandlers } from "../mcp/handlers.ts";
import { AvalonLeadToolkit } from "../mcp/tools.ts";
import { acpFake } from "./providers/acp.testkit.ts";

export const mailbox = "rhea@tidewater.example";
export const supplierPage = "https://freight.example/prices";
export const pickup = "Pickup changes to Friday.";
const at = "2026-11-27T12:00:00.000Z";
const instanceId = ProviderInstanceId.make("journey-script");
const host = Layer.effect(
  ServerConfig,
  Effect.map(ServerConfig, (config) => ({ ...config, devUrl: new URL("http://localhost:5173") })),
).pipe(Layer.provide(layerTest(process.cwd(), { prefix: "avalon-everyday-" })));
// The catalog checks the host's GitHub login. Keep offline journeys off the host and on TestClock.
export const offlineCatalog = Layer.effect(
  Avalon.AvalonServer,
  Effect.map(Avalon.AvalonServer, (server) => ({
    ...server,
    services: Option.map(server.services, (services) =>
      Context.add(services, AvalonGitHubLogin, {
        ...Context.get(services, AvalonGitHubLogin),
        connected: () => Effect.succeed(false),
      }),
    ),
  })),
);
export const journeyLayer = offlineCatalog.pipe(
  Layer.provideMerge(Avalon.layer),
  Layer.provideMerge(attachmentStore.pipe(Layer.provide(DocumentText.layer))),
  Layer.provideMerge(host),
  Layer.provide(
    ConfigProvider.layer(
      ConfigProvider.fromUnknown({
        AVALON_ENABLED: true,
      }),
    ),
  ),
  Layer.provide(Layer.succeed(AvalonDevFakes, avalonDevFakes({ mail: `google:${mailbox}` }))),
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
const pages = Layer.succeed(AvalonWebPages, {
  read: (url) =>
    Effect.sync(() => {
      assert.strictEqual(url, supplierPage);
      return { url, title: "Tidewater Freight prices", text: pickup, links: [], cut: false };
    }),
});

const selected = <Tools extends Record<string, Tool.Any>, All extends Tools>(
  toolkit: Toolkit.Toolkit<Tools>,
  handlers: McpToolAccess.HandlersLayer<All>,
) =>
  // Every selected tool is from the registered toolkit. Registration only reads those handlers.
  registerToolkit(toolkit, handlers as unknown as McpToolAccess.HandlersLayer<Tools>);

const registrations = Layer.mergeAll(
  registerToolkit(webTools, webHandlers),
  registerToolkit(AvalonPlaceToolkit, placeHandlers),
  selected(
    Toolkit.make(
      AvalonLeadToolkit.tools.avalon_ask,
      AvalonLeadToolkit.tools.avalon_hand_off,
      AvalonLeadToolkit.tools.avalon_schedule,
      AvalonLeadToolkit.tools.memory_write,
      AvalonLeadToolkit.tools.people_read,
    ),
    leadHandlers,
  ),
  selected(Toolkit.make(AvalonBillToolkit.tools.bills_add), billHandlers),
  selected(Toolkit.make(AvalonCompanyToolkit.tools.space_find), companyHandlers),
  selected(
    Toolkit.make(
      OrchestratorToolkit.tools.delegate_task,
      OrchestratorToolkit.tools.task_status,
      OrchestratorToolkit.tools.task_cancel,
    ),
    OrchestratorHandlers.layer,
  ),
  Connections.registration,
  HelpersMcp.registration,
);

const taskId = NodeId.make("node:build-dispatch-labels");

/** A research batch's tasks: `started` runs once each child exists, `ends` is how each stands. */
export type HelperScript = {
  readonly failedStart?: number;
  readonly started?: (child: ThreadId) => Effect.Effect<void>;
  readonly ends: (ordinal: number) => {
    readonly status: OrchestratorMcpDelegateTaskResult["status"];
    readonly summary: string;
  };
};

const helperOrdinal = (id: string) =>
  id.startsWith("node:helper-") ? Number(id.slice("node:helper-".length)) : undefined;

export const journeyTasks = (sql: SqlClient.SqlClient) => {
  let state: OrchestratorMcpDelegateTaskResult["status"] | "absent" = "absent";
  const helpers = {
    script: undefined as HelperScript | undefined,
    cancelled: [] as number[],
    briefs: [] as string[],
  };
  const childThreadId = ThreadId.make("fixture-build");
  const snapshot = (
    status: OrchestratorMcpDelegateTaskResult["status"],
    task = { taskId, childThreadId, summary: null as string | null },
  ) => ({
    taskId: task.taskId,
    status,
    childThreadId: task.childThreadId,
    childRunId: null,
    childNodeId: NodeId.make("node:build"),
    workState: "working" as const,
    hasPendingChildRuns: false,
    latestTerminalRunId: null,
    latestTerminalStatus: null,
    latestTerminalSummary: task.summary,
    latestTerminalResultContextTransferId: null,
    providerInstanceId: instanceId,
    model: null,
    summary: null,
    resultContextTransferId: null,
    hasPendingQuestion: false,
    pendingApproval: null,
    waitTimedOut: false,
  });
  const helper = (ordinal: number) => ({
    taskId: NodeId.make(`node:helper-${ordinal}`),
    childThreadId: ThreadId.make(`task:helper-${ordinal}`),
  });
  return {
    status: () => state,
    helpers,
    layer: Layer.mock(OrchestratorMcpService)({
      delegateTask: (caller, input) =>
        Effect.gen(function* () {
          const ordinal = input.clientRequestId?.startsWith(STORED_ID.helper)
            ? Number(input.clientRequestId.split(":").at(-1))
            : undefined;
          const parent = caller.thread?.threadId;
          if (ordinal !== undefined && parent !== undefined) {
            if (ordinal === helpers.script?.failedStart)
              return yield* new OrchestratorMcpFailure({
                code: "provider_unavailable",
                message: "Offline",
              });
            const task = helper(ordinal);
            yield* sql`INSERT INTO orchestration_v2_projection_subagents (subagent_id, thread_id,
                run_id, parent_node_id, provider, child_thread_id, origin, status, updated_at,
                payload_json)
              SELECT ${task.taskId}, ${parent}, run_id, 'node', 'claudeAgent',
                ${task.childThreadId}, 'app_owned', 'running', '', '{}'
              FROM avalon_wakeups WHERE thread_id = ${parent} AND status = 'running' LIMIT 1`.pipe(
              Effect.orDie,
            );
            helpers.briefs.push(input.task);
            yield* helpers.script?.started?.(task.childThreadId) ?? Effect.void;
            return snapshot("running", { ...task, summary: null });
          }
          state = "running";
          const parentThreadId = caller.thread?.threadId;
          if (parentThreadId !== undefined) {
            yield* sql`INSERT OR REPLACE INTO orchestration_v2_projection_subagents
              (subagent_id, thread_id, run_id, parent_node_id, provider, child_thread_id,
               origin, status, updated_at, payload_json)
              VALUES (${taskId}, ${parentThreadId}, NULL, 'node:build', 'codex', ${childThreadId},
               'app_owned', 'running', '', '{}')`.pipe(Effect.orDie);
          }
          return snapshot(state);
        }),
      taskStatus: (_caller, id) =>
        Effect.sync(() => {
          const ordinal = helperOrdinal(id);
          if (ordinal !== undefined) {
            const end = helpers.cancelled.includes(ordinal)
              ? { status: "cancelled" as const, summary: "" }
              : helpers.script!.ends(ordinal);
            return snapshot(end.status, { ...helper(ordinal), summary: end.summary });
          }
          assert.strictEqual(id, taskId);
          if (state === "absent") throw new Error("The fixture build did not start");
          return snapshot(state);
        }),
      cancelTask: (_caller, { taskId: id }) =>
        Effect.sync(() => {
          const ordinal = helperOrdinal(id);
          if (ordinal !== undefined) {
            helpers.cancelled.push(ordinal);
            return { taskId: id, status: "cancelled" as const };
          }
          assert.strictEqual(id, taskId);
          state = "cancelled";
          return { taskId, status: "cancelled" };
        }),
    }),
  };
};

export type Call = { readonly name: string; readonly arguments?: Record<string, unknown> };
type Result = {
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

export const company = Effect.fn("test.journeyCompany")(function* () {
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
  yield* sql`UPDATE avalon_orgs SET name = 'Tidewater Freight' WHERE org_id = ${orgId}`;
  yield* sql`UPDATE avalon_people SET display_name = 'Rhea' WHERE person_id = ${rhea.personId}`;
  const person = Effect.fnUntraced(function* (name: string, access: "member" | "co_owner") {
    const handle = name.toLowerCase();
    const personId = AvalonPersonId.make(handle);
    yield* repo.insertPerson({
      orgId,
      personId,
      handle,
      displayName: name,
      githubLogin: null,
      createdAt: at,
    });
    yield* sql`UPDATE avalon_people SET access = ${access} WHERE org_id = ${orgId} AND person_id = ${personId}`;
    return { _tag: "person" as const, orgId, personId };
  });
  const meera = yield* person("Meera", "co_owner");
  const zoya = yield* person("Zoya", "member");
  yield* person("Arjun", "member");
  const agent = Effect.fnUntraced(function* (name: string, domain: string, shared = false) {
    const agentId = AvalonAgentId.make(domain);
    const threadId = ThreadId.make(`${shared ? STORED_ID.shared : STORED_ID.prefix}${domain}`);
    yield* repo.insertAgent({
      orgId,
      agentId,
      ownerPersonId: rhea.personId,
      displayName: name,
      role: "lead",
      createdAt: at,
    });
    const direct = yield* chat.createDirect(rhea, { orgId, agentId });
    yield* sql`INSERT INTO avalon_leads (org_id, agent_id, name, level, level_since, thread_id,
      models_json, worker_projects_json, owner_chat_id, domain)
      VALUES (${orgId}, ${agentId}, ${name}, 'L1', 0, ${threadId}, '{}', '[]', ${direct.chatId}, ${domain})`;
    yield* identity.registerAgentThread({ orgId, agentId, threadId });
    return { orgId, agentId, threadId, chatId: direct.chatId };
  });
  const build = journeyTasks(sql);
  const registry = yield* Layer.build(
    AvalonMcp.registry(McpSessions.layer).pipe(
      Layer.provide(Layer.mock(HttpServer.HttpServer)({ address: unixPathAddress("in-process") })),
    ),
  );
  const mcp = Context.get(registry, McpSessions.McpSessionRegistry);
  const savedSchedules: Array<{ readonly itemId: string; readonly what: string }> = [];
  const leadMemoryMock = Layer.mock(LeadMemory)({
    schedule: (caller, input) =>
      Effect.gen(function* () {
        const itemId = AvalonMemoryItemId.make(`journey-schedule-${savedSchedules.length + 1}`);
        savedSchedules.push({ itemId, what: input.what });
        const threadId = caller.thread?.threadId;
        if (threadId !== undefined) {
          const [wake] = yield* sql<{ wakeupId: string }>`
            SELECT wakeup_id AS "wakeupId" FROM avalon_wakeups
            WHERE org_id = ${orgId} AND thread_id = ${threadId} AND status = 'running'
            ORDER BY started_at DESC LIMIT 1`;
          if (wake !== undefined) {
            yield* snapshotSource({ orgId, wakeupId: wake.wakeupId }, itemId).pipe(
              Effect.provideService(SqlClient.SqlClient, sql),
            );
          }
        }
        return { itemId };
      }).pipe(Effect.orDie),
  });
  const http = yield* HttpRouter.toHttpEffect(
    AvalonMcp.endpoint(registrations).pipe(
      Layer.provide(Layer.succeedContext(registry)),
      Layer.provide(Handoff.layer),
      Layer.provide(pages),
      Layer.provide(
        Layer.mock(ThreadManagementService)({
          getThreadShell: (id) =>
            Effect.succeed({ ...liveThreadShell(id), providerInstanceId: instanceId }),
        }),
      ),
      Layer.provide(build.layer),
      Layer.provide(leadMemoryMock),
      Layer.provide(Layer.succeedContext(services)),
    ),
  );
  const cwd = NodePath.join(config.stateDir, STORED_ID.folder, "journeys");
  const turns = NodePath.join(cwd, "turns");
  yield* fs.makeDirectory(turns, { recursive: true });
  let sequence = 0;
  let taps = 0;
  const ask = Effect.fnUntraced(function* (
    lead: Effect.Success<ReturnType<typeof agent>>,
    body: string,
    who = rhea,
    chatId: AvalonChatId = lead.chatId,
  ) {
    const message = yield* chat.send(who, {
      chatId,
      body,
      clientMessageId: `request-${++sequence}`,
    });
    return yield* startAgentWakeup({ ...lead, message });
  });
  const play = Effect.fnUntraced(function* (
    threadId: ThreadId,
    calls: ReadonlyArray<Call>,
    options?: { readonly subagent?: boolean },
  ) {
    const id = `journey-${++sequence}`;
    yield* fs.writeFileString(NodePath.join(turns, `${id}.json`), JSON.stringify({ calls }));
    const credential = yield* mcp.issue({
      threadId,
      providerInstanceId: instanceId,
      ...(options?.subagent === true ? { subagent: true } : {}),
    });
    const acp = yield* acpFake.open({
      thread: threadId,
      cwd,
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
        cwd,
        fetcher,
      );
      const request = async (id: number, method: string, params: Record<string, unknown>) => {
        const response = await new Promise<Message>((resolve) => {
          responses.set(id, resolve);
          receive({ id, method, params });
        });
        responses.delete(id);
        assert.isUndefined(response.error);
        return response.result;
      };
      const { sessionId } = (await request(1, "session/new", {
        cwd,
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
      yield* fs.readFileString(NodePath.join(turns, `${id}.result.json`)),
    ) as { results: ReadonlyArray<Result> };
    assert.deepStrictEqual(
      steps.map((step) => step.name),
      calls.map((call) => call.name),
      JSON.stringify(steps),
    );
    return steps;
  });
  const tap = Effect.fnUntraced(function* <A, E, R>(act: Effect.Effect<A, E, R>) {
    const answered = yield* act;
    taps++;
    return answered;
  });
  return {
    rhea,
    meera,
    zoya,
    orgId,
    services,
    repo,
    chat,
    mail,
    fs,
    cwd,
    sql,
    agent,
    ask,
    play,
    tap,
    taps: () => taps,
    buildStatus: build.status,
    helperTasks: build.helpers,
    savedSchedules,
    attachmentsDir: config.attachmentsDir,
  };
});
