// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-json-in-effect -- The fixture drives the stdio agent in process without opening sockets.
import * as NodePath from "node:path";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert } from "@effect/vitest";
import {
  AvalonAgentId,
  AvalonMemberId,
  AvalonPersonId,
  type AvalonChatId,
  type AvalonOrgId,
} from "@t3tools/contracts/avalonChat";
import type { AvalonConnectionToolMode } from "@t3tools/contracts/avalonConnections";
import type { AvalonConnectionToolAudience } from "@t3tools/contracts/avalonDecisionModel";
import type { AvalonHandoverThing } from "@t3tools/contracts/avalonHandovers";
import { AvalonMemoryItemId, githubWakeHasShell } from "@t3tools/contracts/avalonLead";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { NodeId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  type OrchestratorMcpDelegateTaskResult,
  OrchestratorMcpFailure,
} from "@t3tools/contracts/orchestratorMcp";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Scope from "effect/Scope";
import * as NetAddress from "effect/net/NetAddress";
import * as HttpEffect from "effect/http/HttpEffect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServer from "effect/http/HttpServer";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import type * as AcpSchema from "effect-acp/compat";
import { createScriptAgent } from "../../../../../../scripts/avalon-verify/script-agent.ts";
import { ServerConfig, layerTest } from "../../../config.ts";
import { McpInvocationContext } from "../../../mcp/McpInvocationContext.ts";
import * as McpSessions from "../../../mcp/McpSessionRegistry.ts";
import * as McpToolAccess from "../../../mcp/McpToolAccess.ts";
import { liveThreadShell } from "../../../mcp/McpToolAccess.testkit.ts";
import { toolkitRegistration } from "../../../mcp/McpHttpServer.ts";
import * as PreviewAutomationBroker from "../../../mcp/PreviewAutomationBroker.ts";
import * as HtmlHandlers from "../../../mcp/toolkits/html/handlers.ts";
import { HtmlRenderToolkit } from "../../../mcp/toolkits/html/tools.ts";
import * as PreviewHandlers from "../../../mcp/toolkits/preview/handlers.ts";
import { PreviewStandardToolkit } from "../../../mcp/toolkits/preview/tools.ts";
import * as HtmlRender from "../../../htmlRender/HtmlRender.ts";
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
import { AvalonConnections } from "../../connections/ConnectionsService.ts";
import { AvalonGitHubLogin } from "../../connections/GitHubLogin.ts";
import { AvalonDevFakes } from "../../connections/DevFakes.ts";
import { avalonDevFakes } from "../../connections/DevFakeVendors.ts";
import { fileStore, makeFakeMail } from "../../connections/FakeMail.ts";
import type { FakeTool } from "../../connections/FakeTools.ts";
import { handlers as docHandlers } from "../../docs/mcp/docHandlers.ts";
import { AvalonDocsToolkit } from "../../docs/mcp/docTools.ts";
import * as FilesRead from "../../files/mcp/readHandlers.ts";
import * as FilesSave from "../../files/mcp/saveHandler.ts";
import { AvalonDocumentToolkit, handlers as documentHandlers } from "../../gendocs/mcp.ts";
import { setRepo } from "../../github/githubWatchStore.ts";
import { AvalonGitHubApp } from "../../github/AvalonGitHubApp.ts";
import * as GitHubWatch from "../../github/GitHubWatch.ts";
import { headKey } from "../../github/boundReview.ts";
import * as Avalon from "../../layer.ts";
import { AvalonChatToolkit, handlers as chatHandlers } from "../../mcp/AvalonChatToolkit.ts";
import * as AvalonMcp from "../../mcp/layer.ts";
import * as Handovers from "../../people/AvalonHandovers.ts";
import { AvalonPulseToolkit, handlers as pulseHandlers } from "../../pulse/mcp.ts";
import { registerLeadToolkit, registerToolkit } from "../../mcp/registerToolkit.ts";
import { AvalonWebPageToolkit } from "../mcp/webPageTool.ts";
import { webPage } from "../../sales/read.ts";
import { AvalonWebPages } from "../../sales/webPage.ts";
import { AvalonBillToolkit } from "../../bills/mcp/billTools.ts";
import { handlers as billHandlers } from "../../bills/mcp/billHandlers.ts";
import { BILLS_THREAD_PREFIX } from "../billsOnly.ts";
import * as Handoff from "../Handoff.ts";
import type { SaveInput } from "../../triggers/avalonSchedules.ts";
import { LeadMemory } from "../LeadMemory.ts";
import { emptyLeadMemory } from "../leadMemory.testkit.ts";
import { markOutside, snapshotSource } from "../OutsideContent.ts";
import { isOutsideReview, REVIEW_THREAD_PREFIX } from "../outsideReview.ts";
import { isOutsideTriage, TRIAGE_THREAD_PREFIX } from "../outsideTriage.ts";
import { AvalonCompanyToolkit, handlers as companyHandlers } from "../mcp/companyTools.ts";
import { handlers as leadHandlers } from "../mcp/handlers.ts";
import { AvalonLeadToolkit } from "../mcp/tools.ts";
import {
  githubWake,
  JourneyGitHub,
  journeyGitHubApp,
  journeyGitHubLogin,
  type JourneyGitHubOptions,
  type JourneyGitHubWake,
  journeyVendors,
  journeyWatchApi,
  makeJourneyGitHub,
  vendorDevFakes,
  vendorUrl,
} from "./journeyFakes.testkit.ts";
import { acpFake } from "./providers/acp.testkit.ts";

export const mailbox = "rhea@tidewater.example";
export const supplierPage = "https://freight.example/prices";
export const pickup = "Pickup changes to Friday.";
const at = "2026-11-27T12:00:00.000Z";
export const instanceId = ProviderInstanceId.make("journey-script");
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

/** What production reached, in order: nothing else shows that a refused call read nothing. */
export interface JourneyReached {
  /** `GET https://…` for each request to a fake mailbox. */
  readonly mailRequests: string[];
  /** The path of each file read whole, which is how a connection's credential is read. */
  readonly filesRead: string[];
}

export interface JourneyOptions {
  /** Company mailboxes, each with a calendar: `google:a@x.example,microsoft:b@x.example`. */
  readonly mail?: string;
  /** Fake vendors behind the real gateway, for `connectVendor`. */
  readonly vendors?: boolean;
  /** Left out, GitHub isn't connected and none of its tools are served. */
  readonly github?: JourneyGitHubOptions;
  /** Every push goes to `<stateDir>/avalon-push-capture.jsonl` (`DevPushCapture`). */
  readonly pushes?: boolean;
  /** Filled as the journey runs; its mail requests only with `vendors`. */
  readonly reached?: JourneyReached;
}

const recordedFiles = (filesRead: string[]) =>
  Layer.effect(
    FileSystem.FileSystem,
    Effect.map(FileSystem.FileSystem, (files) => ({
      ...files,
      readFile: (path: string) =>
        Effect.suspend(() => {
          filesRead.push(path);
          return files.readFile(path);
        }),
    })),
  ).pipe(Layer.provideMerge(NodeServices.layer));

const withGitHub = (options: JourneyGitHubOptions) =>
  Layer.effect(
    Avalon.AvalonServer,
    Effect.gen(function* () {
      const server = yield* Avalon.AvalonServer;
      const github = yield* JourneyGitHub;
      if (github === undefined || Option.isNone(server.services)) return server;
      const app = yield* Layer.build(
        journeyGitHubApp(github).pipe(Layer.provide(Layer.succeedContext(server.services.value))),
      );
      return {
        ...server,
        services: Option.some(
          server.services.value.pipe(
            Context.add(
              AvalonGitHubLogin,
              journeyGitHubLogin(github, Context.get(server.services.value, AvalonGitHubLogin)),
            ),
            Context.merge(app),
          ),
        ),
      };
    }),
  ).pipe(Layer.provideMerge(Layer.sync(JourneyGitHub, () => makeJourneyGitHub(options))));

export const journeyLayerWith = (options: JourneyOptions = {}) => {
  const mail = options.mail ?? `google:${mailbox}`;
  return (options.github === undefined ? offlineCatalog : withGitHub(options.github)).pipe(
    Layer.provideMerge(Avalon.layer),
    Layer.provideMerge(attachmentStore),
    Layer.provideMerge(DocumentText.layer),
    Layer.provideMerge(host),
    Layer.provide(
      ConfigProvider.layer(
        ConfigProvider.fromUnknown({
          AVALON_ENABLED: true,
          ...(options.pushes === true ? { AVALON_DEV_PUSH_CAPTURE: true } : {}),
        }),
      ),
    ),
    Layer.provide(
      Layer.succeed(
        AvalonDevFakes,
        options.vendors === true
          ? vendorDevFakes(mail, options.reached?.mailRequests)
          : avalonDevFakes({ mail }),
      ),
    ),
    Layer.provideMerge(environment),
    Layer.provideMerge(authorityLayer),
    Layer.provideMerge(
      Layer.merge(
        NodeCrypto.layer,
        options.reached === undefined
          ? NodeServices.layer
          : recordedFiles(options.reached.filesRead),
      ),
    ),
    Layer.provideMerge(settings()),
  );
};
export const journeyLayer = journeyLayerWith();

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

const shownPages = Layer.succeed(
  HtmlRender.HtmlRender,
  HtmlRender.HtmlRender.of({
    prepare: (html) => Effect.succeed(html),
    publish: ({ title, height }) => Effect.succeed({ attachmentId: "journey-page", title, height }),
    preview: () => Effect.die("No journey renders a screenshot"),
  }),
);
/** T3's own page and browser tools, with no browser connected. */
const pageRegistrations = Layer.mergeAll(
  toolkitRegistration(HtmlRenderToolkit, HtmlHandlers.layerRender).pipe(Layer.provide(shownPages)),
  toolkitRegistration(PreviewStandardToolkit, PreviewHandlers.layerStandard).pipe(
    Layer.provide(PreviewAutomationBroker.layer),
  ),
);

/** The toolkits `lead/layer.ts` registers for a lead, with the kit's web page and tasks. */
const companyRegistrations = Layer.mergeAll(
  registerToolkit(webTools, webHandlers),
  registerLeadToolkit(AvalonChatToolkit, chatHandlers),
  FilesRead.registration,
  FilesSave.registration,
  registerLeadToolkit(AvalonLeadToolkit, leadHandlers),
  registerLeadToolkit(AvalonCompanyToolkit, companyHandlers),
  registerLeadToolkit(AvalonPlaceToolkit, placeHandlers),
  registerLeadToolkit(AvalonDocsToolkit, docHandlers),
  registerLeadToolkit(AvalonBillToolkit, billHandlers),
  registerLeadToolkit(AvalonDocumentToolkit, documentHandlers),
  registerLeadToolkit(AvalonPulseToolkit, pulseHandlers),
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
  pageRegistrations,
);

const githubRegistrations = selected(
  Toolkit.make(
    AvalonLeadToolkit.tools.avalon_github_comment,
    AvalonLeadToolkit.tools.avalon_github_diff,
    AvalonLeadToolkit.tools.avalon_github_link,
    AvalonLeadToolkit.tools.avalon_github_read,
    AvalonLeadToolkit.tools.avalon_github_review,
    AvalonLeadToolkit.tools.avalon_github_review_ask,
    AvalonLeadToolkit.tools.avalon_github_watch,
  ),
  leadHandlers,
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

export type Call = {
  readonly name: string;
  readonly arguments?: Record<string, unknown>;
  /** Runs in the open session as this call arrives, before Avalon's gate reads anything. */
  readonly before?: Effect.Effect<unknown, never, SqlClient.SqlClient>;
};

export interface JourneyVendorInput {
  /** Also the vendor's host; `posthog` answers as the PostHog preset. */
  readonly id: string;
  readonly label?: string;
  readonly tools: ReadonlyArray<
    FakeTool & {
      /** As the owner marked it; left out, as it came in. */
      readonly mode?: AvalonConnectionToolMode;
      readonly audience?: AvalonConnectionToolAudience;
    }
  >;
  readonly modelDown?: boolean;
  /** Theirs alone, added by them; left out, it is the company's. */
  readonly ownedBy?: Person;
  readonly teammatesAllowed?: boolean;
}
type Person = {
  readonly _tag: "person";
  readonly orgId: AvalonOrgId;
  readonly personId: AvalonPersonId;
};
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

export interface CompanyOptions {
  /**
   * `company` serves every tool a lead can have, so what a seat lists and refuses is what it would
   * in production; a tool whose service the kit doesn't build still dies if the gate lets it run.
   */
  readonly toolbox?: "journey" | "company";
}

export const company = Effect.fn("test.journeyCompany")(function* (options: CompanyOptions = {}) {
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
  const github = yield* JourneyGitHub;
  if (github !== undefined) yield* Context.get(services, AvalonGitHubApp).refresh();
  const connections = Context.get(services, AvalonConnections);
  const vendors = journeyVendors(config.stateDir);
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
      Layer.provide(
        Layer.mock(HttpServer.HttpServer)({ address: NetAddress.unixPathAddress("in-process") }),
      ),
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
  // Whether a schedule waits on a card is decided in the service, so a company that serves every
  // tool runs the real one.
  const scheduleSaves: SaveInput[] = [];
  const leadMemory = emptyLeadMemory({
    orgId,
    root: NodePath.join(config.stateDir, "journey-memory"),
    services,
    saves: scheduleSaves,
  });
  const http = yield* HttpRouter.toHttpEffect(
    AvalonMcp.endpoint(
      options.toolbox === "company"
        ? companyRegistrations
        : github === undefined
          ? registrations
          : Layer.merge(registrations, githubRegistrations),
    ).pipe(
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
      Layer.provide(options.toolbox === "company" ? leadMemory : leadMemoryMock),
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
    yield* fs.writeFileString(
      NodePath.join(turns, `${id}.json`),
      JSON.stringify({ calls: calls.map(({ before: _before, ...call }) => call) }),
    );
    // The script's own steps never reach Avalon; every other call arrives once, in order.
    const arrivals = calls.filter(({ name }) => name !== "sleep" && name !== "tools/list").values();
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
    const arrive = () =>
      run(
        (arrivals.next().value?.before ?? Effect.void).pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
        ),
      );
    const handler = HttpEffect.toWebHandlerWith<
      never,
      HttpServerRequest.HttpServerRequest | Scope.Scope
    >(context)(http);
    const fetcher: typeof fetch = async (url, init) => {
      assert.strictEqual(url, credential.config.endpoint);
      const body = JSON.parse(String(init?.body ?? "{}")) as { readonly method?: string };
      if (body.method === "tools/call") await arrive();
      return handler(new Request(url, init));
    };
    const results = yield* Effect.promise(async () => {
      type Message = Parameters<Parameters<typeof createScriptAgent>[0]>[0];
      const responses = new Map<number, (result: Message) => void>();
      const receive = createScriptAgent(
        (message) => {
          if (message.method === "session/request_permission") {
            const params = message.params as unknown as AcpSchema.RequestPermissionRequest;
            void arrive()
              .then(() => run(acp.permission(params)))
              .then(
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
  /** The MCP endpoint a task the lead handed out is given, and how Avalon's own answers its key. */
  const taskEndpoint = Effect.fnUntraced(function* (threadId: ThreadId) {
    const { config } = yield* mcp.issue({
      threadId,
      providerInstanceId: instanceId,
      subagent: true,
    });
    const context = yield* Effect.context<never>();
    const handler = HttpEffect.toWebHandlerWith<
      never,
      HttpServerRequest.HttpServerRequest | Scope.Scope
    >(context)(http);
    const answer = yield* Effect.promise(() =>
      handler(
        new Request(new URL("/avalon/mcp", config.endpoint), {
          method: "POST",
          headers: {
            authorization: config.authorizationHeader,
            "content-type": "application/json",
          },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
        }),
      ),
    );
    return { path: new URL(config.endpoint).pathname, avalonStatus: answer.status };
  });
  /** The lead on the thread its wake-up runner would open for such a turn. */
  const confine = Effect.fnUntraced(function* <
    Lead extends Effect.Success<ReturnType<typeof agent>>,
  >(lead: Lead, seat: "shared" | "triage" | "review" | "bills") {
    const prefix = {
      shared: STORED_ID.shared,
      triage: TRIAGE_THREAD_PREFIX,
      review: REVIEW_THREAD_PREFIX,
      bills: BILLS_THREAD_PREFIX,
    }[seat];
    const threadId = ThreadId.make(`${prefix}${lead.agentId}`);
    yield* identity.registerAgentThread({ orgId, agentId: lead.agentId, threadId });
    return { ...lead, threadId };
  });
  const join = Effect.fnUntraced(function* (
    chatId: AvalonChatId,
    principal: Person | { readonly _tag: "agent"; readonly agentId: AvalonAgentId },
  ) {
    yield* repo.addMember({
      orgId,
      chatId,
      memberId: AvalonMemberId.make(
        `${chatId}:${principal._tag === "person" ? principal.personId : principal.agentId}`,
      ),
      principal,
      role: "member",
      joinedAt: at,
      leftAt: null,
      mutedUntil: null,
    });
  }, Effect.orDie);
  /** What the owner hands a member (Team page), or takes back. */
  const handover = Effect.fnUntraced(function* (
    who: Person,
    thing: AvalonHandoverThing,
    held: boolean,
    scope?: string,
  ) {
    const handovers = yield* Handovers.make.pipe(Effect.provideContext(services));
    yield* handovers[held ? "give" : "takeBack"](
      { orgId, personId: rhea.personId, via: "rpc" },
      { orgId, personId: who.personId, thing, ...(scope === undefined ? {} : { scope }) },
    );
  }, Effect.orDie);
  /** The thread's running turn has read something from outside. */
  const taint = Effect.fnUntraced(function* (threadId: ThreadId, source: string) {
    const [wake] = yield* sql<{ wakeupId: string }>`SELECT wakeup_id AS "wakeupId"
      FROM avalon_wakeups WHERE org_id = ${orgId} AND thread_id = ${threadId}
        AND status = 'running' ORDER BY started_at DESC LIMIT 1`;
    if (wake === undefined) return yield* Effect.die(`${threadId} has no running turn`);
    yield* markOutside({ orgId, wakeupId: wake.wakeupId }, source).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
    );
  }, Effect.orDie);
  /** Connects a fake vendor as its owner would, through the real gateway. */
  const connectVendor = Effect.fnUntraced(function* (input: JourneyVendorInput) {
    // As `rpcHandlers.ts` does at start; without it every tool comes in not looked at.
    yield* connections.attachDecisionModel(vendors.decisionModel);
    vendors.update(input.id, {
      tools: input.tools.map(({ mode: _mode, audience: _audience, ...tool }) => tool),
      modelDown: input.modelDown === true,
    });
    const label = input.label ?? input.id;
    const added = {
      orgId,
      label,
      key: Redacted.make(`invented-${input.id}-key`),
      ...(input.id === "posthog"
        ? { service: "posthog" as const }
        : { service: "custom" as const, url: vendorUrl(input.id), auth: "key" as const }),
    };
    if (input.ownedBy !== undefined) {
      const mine = yield* connections.mineAdd([input.ownedBy], added);
      return mine.keyConnections!.find((one) => one.label === label)!.connectionId;
    }
    const { connection, tools } = yield* connections.add([rhea], added);
    const { connectionId } = connection;
    const digest = (name: string) => tools.find((tool) => tool.name === name)!.pinDigest;
    const modes = input.tools.flatMap(({ name, mode }) =>
      mode === undefined ? [] : [{ tool: name, mode, digest: digest(name) }],
    );
    if (modes.length > 0) yield* connections.setToolModes([rhea], { orgId, connectionId, modes });
    for (const { name, audience } of input.tools)
      if (audience !== undefined)
        yield* connections.setToolAudience([rhea], {
          orgId,
          connectionId,
          tool: name,
          audience,
          digest: digest(name),
        });
    if (input.teammatesAllowed !== undefined)
      yield* connections.setTeammatesAllowed([rhea], {
        orgId,
        connectionId,
        teammatesAllowed: input.teammatesAllowed,
      });
    return connectionId;
  }, Effect.orDie);
  /** A person signs in to their own mailbox, and so their own calendar. */
  const connectOwnMailbox = Effect.fnUntraced(function* (
    who: Person,
    address: string,
    service: "google" | "microsoft" = "google",
  ) {
    mail.addAccount({ provider: service, address, name: address.split("@")[0]! });
    const started = yield* connections.mineSignInStart([who], {
      orgId,
      service,
      returnTo: "web",
      another: true,
    });
    const mine = yield* connections.mineSignInFinish([who], {
      orgId,
      response: mail.approve(started.authorizationUrl, address),
    });
    return mine.mailboxes!.find((one) => one.account === address)!.connectionId;
  }, Effect.orDie);
  /** What Avalon knows of GitHub: the company's repos, and which of them it watches. */
  const watchRepos = Effect.fnUntraced(function* (watched: ReadonlyArray<string>) {
    if (github === undefined) return yield* Effect.die("this journey has no GitHub");
    const watch = yield* GitHubWatch.make.pipe(
      Effect.provideService(
        GitHubWatch.AvalonGitHubApi,
        journeyWatchApi(github, Context.get(services, AvalonGitHubLogin)),
      ),
      Effect.provideContext(services),
    );
    yield* watch.poll(orgId, { force: true });
    for (const { full_name } of github.fake.world.repos)
      yield* setRepo({ orgId, repo: full_name, watched: watched.includes(full_name) }, 0).pipe(
        Effect.provideContext(services),
      );
    return watch;
  }, Effect.orDie);
  /** The owner installs Avalon's GitHub App on every repo, or takes it off. */
  const installGitHubApp = Effect.fnUntraced(function* (installed: boolean) {
    if (github === undefined) return yield* Effect.die("this journey has no GitHub");
    github.setAppInstalled(installed);
    yield* Context.get(services, AvalonGitHubApp).lookAgain();
  });
  /** Wakes the lead on what happened on GitHub, on the thread that wake gets. */
  const wakeOnGitHub = Effect.fnUntraced(function* (
    lead: Effect.Success<ReturnType<typeof agent>>,
    wake: JourneyGitHubWake,
    input: Parameters<typeof githubWake>[2],
  ) {
    if (github === undefined) return yield* Effect.die("this journey has no GitHub");
    const trigger = githubWake(github, wake, input);
    const seated = isOutsideTriage(trigger)
      ? yield* confine(lead, "triage")
      : isOutsideReview(trigger)
        ? yield* confine(lead, "review")
        : githubWakeHasShell(trigger)
          ? lead
          : yield* confine(lead, "shared");
    yield* sql`INSERT INTO avalon_github_handled (org_id, trigger_key, repo, number, agent_id, outcome, at)
      VALUES (${orgId}, ${trigger.key}, ${input.repo}, ${trigger.number}, ${lead.agentId}, 'woke', 0)`;
    // A review's one post is claimed on its head's row.
    if (trigger.pull?.headSha !== undefined)
      yield* sql`INSERT INTO avalon_github_handled (org_id, trigger_key, repo, number, agent_id, outcome, at)
        VALUES (${orgId}, ${headKey(input.repo, trigger.number, trigger.pull.headSha)}, ${input.repo},
          ${trigger.number}, ${lead.agentId}, ${GitHubWatch.FIRST_REVIEW_HEAD}, 0)`;
    yield* startAgentWakeup({
      orgId,
      agentId: lead.agentId,
      threadId: seated.threadId,
      event: (base) => ({
        ...base,
        _tag: "github",
        provenance: { _tag: "system" },
        deliveryId: base.eventId,
        eventName: trigger.item === "pull" ? "pull_request" : "issues",
        repo: input.repo,
        summary: trigger.title,
        trigger,
      }),
    });
    return { ...seated, trigger };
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
    taskEndpoint,
    confine,
    join,
    handover,
    taint,
    connections,
    vendors,
    connectVendor,
    connectOwnMailbox,
    github,
    watchRepos,
    installGitHubApp,
    wakeOnGitHub,
    tap,
    taps: () => taps,
    buildStatus: build.status,
    helperTasks: build.helpers,
    savedSchedules,
    scheduleSaves,
    attachmentsDir: config.attachmentsDir,
    stateDir: config.stateDir,
  };
});
