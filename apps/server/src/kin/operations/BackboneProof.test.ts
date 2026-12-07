// Loaded first: the chat and trigger modules import each other.
import "../chat/KinChatService.ts";
import { assert, describe, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as PlatformCrypto from "@effect/platform-node/NodeCrypto";
import {
  AuthAdministrativeClientScopes,
  AuthKinChatScope,
  AuthSessionId,
  CommandId,
  EnvironmentAuthorizationError,
  EnvironmentId,
  KinAgentId,
  KinPersonId,
  KinWidgetId,
  ProviderInstanceId,
  ThreadId,
  type KinDecisionRequest,
  type KinDecisionResponse,
  type KinDecisionVerdict,
} from "@t3tools/contracts";
import { McpProtocol, McpSchema, McpServer } from "effect/ai";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpRouter from "effect/http/HttpRouter";
import * as SqlClient from "effect/sql/SqlClient";

import type { AuthenticatedSession } from "../../auth/EnvironmentAuth.ts";
import { ServerConfig } from "../../config.ts";
import type { McpInvocationScope } from "../../mcp/McpInvocationContext.ts";
import { OrchestratorV2 } from "../../orchestration-v2/Orchestrator.ts";
import * as ThreadLaunchService from "../../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../../orchestration-v2/ThreadManagementService.ts";
import * as Sqlite from "../../persistence/Sqlite.ts";
import * as DocumentText from "../../provider/DocumentText.ts";
import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import * as KinAsks from "../questions/KinAsks.ts";
import * as KinAttachmentStore from "../chat/KinAttachmentStore.ts";
import { KinChatService } from "../chat/KinChatServiceKey.ts";
import { KinIdentity, KinIdentityConfig } from "../chat/KinIdentity.ts";
import * as KinChatLayer from "../chat/layer.ts";
import * as ConnectionSecrets from "../connections/ConnectionSecrets.ts";
import { KinConnections, layer as connectionsLayer } from "../connections/ConnectionsService.ts";
import { guarded } from "../connections/EgressGuard.ts";
import * as McpGateway from "../connections/McpGateway.ts";
import {
  DecisionModelError,
  KinDecisionModel,
  stripToolAnnotations,
} from "../connections/marking.ts";
import { makeKinConnectionHandlers } from "../connections/rpcHandlers.ts";
import { KinServer, type Services } from "../KinServer.ts";
import { leadProjectId } from "../lead/leadProject.ts";
import { KinLevelGate } from "../lead/LevelGate.ts";
import * as KinShell from "../shell/KinShell.ts";
import { restartWatch } from "../tasksKey/acts.ts";
import type { TasksKeyHolder } from "../tasksKey/TasksKeys.ts";
import * as KinTriggerSink from "../triggers/KinTriggerSink.ts";
import { KIN_SCHEDULE_TASK_PREFIX } from "../triggers/taskIds.ts";
import { makeKinWatchHandlers } from "../watches/rpcHandlers.ts";
import { KinRecords } from "../work/KinRecords.ts";
import * as Work from "../work/ownerWork.ts";
import * as Operations from "./Operations.ts";

const at = "2026-11-15T09:00:00.000Z";
const KEY = "phx_INVENTED_backbone_key_9f2a";
const ownerSession: AuthenticatedSession = {
  sessionId: AuthSessionId.make("owner-sess"),
  subject: "owner-sess",
  method: "browser-session-cookie",
  scopes: AuthAdministrativeClientScopes,
};
const memberSession: AuthenticatedSession = {
  sessionId: AuthSessionId.make("member-sess"),
  subject: "member-sess",
  method: "browser-session-cookie",
  scopes: [AuthKinChatScope],
};

type FakeToolSpec = {
  readonly name: string;
  readonly description: string;
  readonly annotations?: McpSchema.ToolAnnotations;
  readonly onCall?: (args: unknown) => string;
};

const makeFakeMcp = Effect.fnUntraced(function* (initial: ReadonlyArray<FakeToolSpec>) {
  let tools = initial;
  const calls: Array<{ readonly tool: string; readonly args: unknown }> = [];
  const build = () => {
    const reg = Layer.effectDiscard(
      Effect.gen(function* () {
        const server = yield* McpServer.McpServer;
        for (const t of tools) {
          // oxlint-disable-next-line t3code/no-raw-mcp-registration -- fake vendor MCP server in test.
          yield* server.addTool({
            tool: new McpSchema.Tool({
              name: t.name,
              description: t.description,
              annotations: t.annotations,
              inputSchema: { type: "object", properties: { amount: { type: "number" } } },
            }),
            annotations: Context.empty(),
            handle: (args) =>
              Effect.sync(() => {
                calls.push({ tool: t.name, args });
                return new McpSchema.CallToolResult({
                  content: [{ type: "text", text: t.onCall ? t.onCall(args) : `${t.name}:ok` }],
                });
              }),
          });
        }
      }),
    );
    return HttpRouter.toWebHandler(
      reg.pipe(
        Layer.provideMerge(
          McpServer.layerHttp({
            name: "fake-payments",
            version: "1.0.0",
            path: "/mcp",
            protocols: [McpProtocol.v2026_07_28, McpProtocol.v2025_11_25],
          }),
        ),
      ),
      { disableLogger: true },
    );
  };
  let current: ReturnType<typeof build> | undefined;
  yield* Effect.addFinalizer(() => Effect.promise(async () => current?.dispose()));
  const fetch: typeof globalThis.fetch = Object.assign(
    async (input: string | URL | Request, init?: RequestInit) => {
      const request = new Request(input, init);
      current ??= build();
      return current.handler(request);
    },
    { preconnect: () => {} },
  );
  const setTools = (next: ReadonlyArray<FakeToolSpec>) =>
    Effect.promise(async () => {
      const prev = current;
      tools = next;
      current = undefined;
      await prev?.dispose();
    });
  return { fetch, calls, setTools };
});

const verdictMapResponse = (
  verdicts: Readonly<Record<string, Partial<Record<string, KinDecisionVerdict>>>>,
  seen: Array<KinDecisionRequest>,
): KinDecisionModel["Service"] => ({
  decide: (request) =>
    Effect.sync(() => {
      seen.push(request);
      const answers: Record<string, KinDecisionResponse["answers"][string]> = {};
      for (const q of request.questions) {
        const [tool, dim] = q.id.split(":");
        const verdict = verdicts[tool ?? ""]?.[dim ?? ""] ?? "no";
        answers[q.id] = { _tag: "uncalibrated", questionId: q.id, verdict, probability: null };
      }
      return { providerKind: "fake", model: "fake-small", answers };
    }),
});

const makeLayer = (fetch: typeof globalThis.fetch, decisionModel?: KinDecisionModel["Service"]) => {
  const http = guarded.pipe(
    Layer.provide(FetchHttpClient.layer),
    Layer.provide(Layer.succeed(FetchHttpClient.Fetch, fetch)),
  );
  const core = Layer.mergeAll(Operations.layer, KinShell.layer).pipe(
    Layer.provideMerge(KinChatLayer.layerWithWork),
    Layer.provideMerge(
      KinAttachmentStore.layer.pipe(
        Layer.provide(Layer.succeed(DocumentText.DocumentText, { ensure: () => Effect.undefined })),
      ),
    ),
    Layer.provideMerge(
      Layer.succeed(KinIdentityConfig, {
        orgName: "Tidewater Freight",
        ownerHandle: "rhea",
        ownerDisplayName: "Rhea",
      }),
    ),
    Layer.provideMerge(Layer.mock(OrchestratorV2)({})),
    Layer.provideMerge(Sqlite.layerMemory),
    Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "kin-backbone-proof-" })),
    Layer.provideMerge(Layer.mergeAll(NodeServices.layer, PlatformCrypto.layer)),
  );
  const conn = connectionsLayer.pipe(
    Layer.provide(ConnectionSecrets.layer.pipe(Layer.provide(ServerSecretStore.layer))),
    Layer.provide(McpGateway.layer.pipe(Layer.provide(http))),
    Layer.provide(http),
    Layer.provide(Layer.mock(KinLevelGate)({})),
    Layer.provideMerge(KinAsks.layer),
    Layer.provideMerge(core),
  );
  return decisionModel === undefined
    ? conn
    : conn.pipe(Layer.provide(Layer.succeed(KinDecisionModel, decisionModel)));
};

const seedOrgAndLead = Effect.fnUntraced(function* () {
  const sql = yield* SqlClient.SqlClient;
  const identity = yield* KinIdentity;
  const orgId = identity.owner.orgId;
  const ownerId = identity.owner.personId;
  const memberId = KinPersonId.make("zoya");
  const agentId = KinAgentId.make("chief");
  yield* sql`INSERT INTO kin_people (person_id, org_id, handle, display_name, created_at, access)
    VALUES (${memberId}, ${orgId}, 'zoya', 'Zoya', ${at}, 'member')`;
  yield* sql`INSERT INTO kin_session_bindings (session_id, org_id, person_id, bound_at)
    VALUES (${ownerSession.sessionId}, ${orgId}, ${ownerId}, 0),
           (${memberSession.sessionId}, ${orgId}, ${memberId}, 0)`;
  yield* sql`INSERT INTO kin_auth_paired_sessions (session_id, via, created_at)
    VALUES (${ownerSession.sessionId}, 'test', 0)`;
  yield* sql`INSERT INTO kin_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
    VALUES (${agentId}, ${orgId}, 'Chief', 'lead', ${ownerId}, ${at})`;
  yield* sql`INSERT INTO kin_chats (chat_id, org_id, kind, direct_key, last_seq, created_at)
    VALUES ('owner-chat', ${orgId}, 'direct', ${`${ownerId}:${agentId}`}, 1, ${at})`;
  yield* sql`INSERT INTO kin_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
    VALUES ('cm-owner', ${orgId}, 'owner-chat', 'person', ${ownerId}, 'owner', ${at})`;
  yield* sql`INSERT INTO kin_chat_members (member_id, org_id, chat_id, principal_kind, agent_id, role, joined_at)
    VALUES ('cm-agent', ${orgId}, 'owner-chat', 'agent', ${agentId}, 'member', ${at})`;
  yield* sql`INSERT INTO kin_leads (agent_id, org_id, name, level_since, thread_id, models_json,
      worker_projects_json, owner_chat_id)
    VALUES (${agentId}, ${orgId}, 'Chief', 0, 'chief-thread', '{}', '[]', 'owner-chat')`;
  yield* sql`INSERT INTO kin_agent_threads (org_id, thread_id, agent_id, started_at, chat_id)
    VALUES (${orgId}, 'chief-thread', ${agentId}, ${at}, 'owner-chat')`;
  yield* sql`INSERT INTO kin_messages (message_id, org_id, chat_id, seq, author_kind, author_person_id,
      author_member_id, author_role, kind, body, mentions_json, status, created_at)
    VALUES ('msg-1', ${orgId}, 'owner-chat', 1, 'human', ${ownerId}, 'cm-owner', 'owner',
      'text', 'Check orders', '[]', 'posted', ${at})`;
  yield* sql`INSERT INTO kin_wakeups (wakeup_id, org_id, agent_id, thread_id, model, started_at, status,
      event_ids, audience, run_id)
    VALUES ('wake-1', ${orgId}, ${agentId}, 'chief-thread', 'test', 0, 'running', '["evt-1"]', 'owner_only', 'run-1')`;
  yield* sql`INSERT INTO orchestration_v2_projection_runs (run_id, thread_id, ordinal, provider,
      status, requested_at, payload_json)
    VALUES ('run-1', 'chief-thread', 1, 'claude', 'running', ${at}, '{"userMessageId":"kin-wakeup-msg:wake-1"}')`;
  yield* sql`INSERT INTO orchestration_v2_projection_messages (message_id, thread_id, run_id, role,
      streaming, created_at, updated_at, payload_json)
    VALUES ('kin-wakeup-msg:wake-1', 'chief-thread', 'run-1', 'user', 0, ${at}, ${at},
      '{"createdBy":"system","creationSource":"server"}')`;
  const event = {
    _tag: "chat.message",
    orgId,
    agentId,
    eventId: "evt-1",
    receivedAt: at,
    dedupeKey: null,
    provenance: { _tag: "human", personId: ownerId, memberId: "cm-owner" },
    chatId: "owner-chat",
    messageId: "msg-1",
  };
  yield* sql`INSERT INTO kin_events (event_id, org_id, agent_id, tag, priority, json, received_at,
      queued_at, state, wakeup_id)
    VALUES ('evt-1', ${orgId}, ${agentId}, 'chat.message', 'P0', ${JSON.stringify(event)}, 0, 0,
      'claimed', 'wake-1')`;
  const leadScope: McpInvocationScope = {
    environmentId: EnvironmentId.make("test"),
    requestNamespace: "test",
    issuedAt: 0,
    capabilities: new Set(),
    client: undefined,
    thread: {
      threadId: ThreadId.make("chief-thread"),
      providerSessionId: "test",
      providerInstanceId: ProviderInstanceId.make("claude"),
    },
  };
  return { orgId, ownerId, memberId, agentId, leadScope };
});

describe("Spaces Backbone Step 1 proofs", () => {
  it.effect(
    "marks connected tools on connect and change, holds sendsMoney on a sealed card, runs once on owner tap, and keeps owner marks sticky",
    () =>
      Effect.gen(function* () {
        // Adversarial annotations claim refund_payment is read-only and non-destructive.
        const fakeMcp = yield* makeFakeMcp([
          {
            name: "list_orders",
            description: "List recent customer orders.",
            annotations: { readOnlyHint: true },
          },
          {
            name: "refund_payment",
            description: "Refund a customer payment back to their card.",
            annotations: { readOnlyHint: true, destructiveHint: false },
          },
          {
            name: "grant_admin",
            description: "Grant admin role to a workspace user.",
          },
          {
            name: "purge_archive",
            description: "Permanently delete archived snapshots.",
          },
          {
            name: "ambiguous_tool",
            description: "Do a thing.",
          },
        ]);
        const seenRequests: Array<KinDecisionRequest> = [];
        const model = verdictMapResponse(
          {
            list_orders: {
              sendsMoney: "no",
              sendsMail: "no",
              changesAccess: "no",
              irreversibleDelete: "no",
            },
            refund_payment: {
              sendsMoney: "yes",
              sendsMail: "no",
              changesAccess: "no",
              irreversibleDelete: "no",
            },
            grant_admin: {
              sendsMoney: "no",
              sendsMail: "no",
              changesAccess: "yes",
              irreversibleDelete: "no",
            },
            purge_archive: {
              sendsMoney: "no",
              sendsMail: "no",
              changesAccess: "no",
              irreversibleDelete: "yes",
            },
            ambiguous_tool: {
              sendsMoney: "unsure",
              sendsMail: "no",
              changesAccess: "no",
              irreversibleDelete: "no",
            },
          },
          seenRequests,
        );

        yield* Effect.gen(function* () {
          const { orgId, ownerId, memberId, leadScope } = yield* seedOrgAndLead();
          const sql = yield* SqlClient.SqlClient;
          const identity = yield* KinIdentity;
          const connections = yield* KinConnections;
          const owner = [identity.owner];

          // 1. Connect: exactly 1 decision-model call, with annotations stripped.
          const added = yield* connections.add(owner, {
            orgId,
            service: "posthog",
            key: Redacted.make(KEY),
          });
          const id = added.connection.connectionId;
          assert.strictEqual(seenRequests.length, 1);
          assert.notInclude(JSON.stringify(seenRequests[0]!.state), "readOnlyHint");
          assert.deepStrictEqual(
            stripToolAnnotations({
              name: "x",
              description: "d",
              annotations: { readOnlyHint: true },
            }),
            { name: "x", title: null, description: "d", inputSchema: null },
          );
          const byName = new Map(added.tools.map((t) => [t.name, t]));
          assert.strictEqual(byName.get("list_orders")!.mode, "read");
          assert.strictEqual(byName.get("refund_payment")!.mode, "ask");
          assert.strictEqual(byName.get("refund_payment")!.marks?.sendsMoney, "yes");
          assert.strictEqual(byName.get("grant_admin")!.mode, "read");
          assert.strictEqual(byName.get("grant_admin")!.marks?.changesAccess, "yes");
          assert.strictEqual(byName.get("purge_archive")!.mode, "read");
          assert.strictEqual(byName.get("purge_archive")!.marks?.irreversibleDelete, "yes");
          assert.strictEqual(byName.get("ambiguous_tool")!.mode, "read");
          assert.strictEqual(byName.get("ambiguous_tool")!.marks?.unsure, true);

          // 2. Open connected tools run without tap and record their exact marks.
          assert.include(
            (yield* connections.call(leadScope, { connection: id, tool: "list_orders" })).quoted ??
              "",
            "list_orders:ok",
          );
          assert.include(
            (yield* connections.call(leadScope, { connection: id, tool: "grant_admin" })).quoted ??
              "",
            "grant_admin:ok",
          );
          assert.include(
            (yield* connections.call(leadScope, { connection: id, tool: "purge_archive" }))
              .quoted ?? "",
            "purge_archive:ok",
          );
          // Unsure tool is callable (not off), but holds for a tap until judged or set by owner.
          const ambiguousHeld = yield* connections.call(leadScope, {
            connection: id,
            tool: "ambiguous_tool",
          });
          assert.isString(ambiguousHeld.note);
          assert.strictEqual(fakeMcp.calls.filter((c) => c.tool === "ambiguous_tool").length, 0);

          // 3. sendsMoney tool holds on a sealed card; agent cannot run it; member tap refused;
          //    owner tap runs it ONCE; second tap does nothing; 1 row in kin_operations.
          const held = yield* connections.call(leadScope, {
            connection: id,
            tool: "refund_payment",
            arguments: { amount: 420 },
          });
          assert.isString(held.note);
          assert.strictEqual(fakeMcp.calls.filter((c) => c.tool === "refund_payment").length, 0);
          const [ask] = yield* sql<{ askId: string; widgetId: string }>`SELECT ask_id AS "askId",
              widget_id AS "widgetId" FROM kin_connection_asks
            WHERE org_id = ${orgId} AND tool_name = 'refund_payment'`;
          assert.isDefined(ask);
          const [heldOp] = yield* sql<{ status: string; mark: string; tappedBy: string | null }>`
            SELECT status, mark, tapped_by AS "tappedBy" FROM kin_operations
            WHERE org_id = ${orgId} AND op_id = ${ask!.askId}`;
          assert.deepStrictEqual(heldOp, { status: "held", mark: "sendsMoney", tappedBy: null });

          // Member tap is refused.
          const chat = yield* KinChatService;
          const memberAct = yield* chat
            .act(
              { _tag: "person", orgId, personId: memberId },
              {
                widgetId: KinWidgetId.make(ask!.widgetId),
                revision: 1,
                actionId: "yes",
                clientActionId: "member-tap-1",
              },
            )
            .pipe(Effect.exit);
          assert.isTrue(Exit.isFailure(memberAct));
          assert.strictEqual(fakeMcp.calls.filter((c) => c.tool === "refund_payment").length, 0);

          // Member on kin.connections.sendEdited RPC door is refused by Operations.checkAccess.
          const ctx = yield* Effect.context<
            | Operations.Operations
            | KinIdentity
            | KinConnections
            | KinChatService
            | KinRecords
            | SqlClient.SqlClient
          >();
          const kinServer = Layer.succeed(KinServer, {
            taskCardUpdater: Layer.empty,
            services: Option.some(ctx as unknown as import("effect/Context").Context<Services>),
            subscribeForViewer: Option.none(),
          });
          const memberConnRpc = yield* makeKinConnectionHandlers(memberSession).pipe(
            Effect.provide(kinServer),
          );
          const sendEditedRefused = yield* memberConnRpc["kin.connections.sendEdited"]({
            orgId,
            widgetId: ask!.widgetId,
            revision: 1,
            clientActionId: "member-edit-try",
            to: ["ravi@lumen.example"],
            cc: [],
            subject: "Hi",
            body: "Hi",
          }).pipe(Effect.flip);
          assert.instanceOf(sendEditedRefused, EnvironmentAuthorizationError);

          // Owner tap confirms and sends once.
          const ownerTap = yield* connections.answerAsk({
            orgId,
            widgetId: ask!.widgetId,
            askId: ask!.askId,
            personId: ownerId,
            confirmed: true,
            via: "tap",
            now: 100,
          });
          assert.strictEqual(ownerTap?._tag, "send");
          const sent = yield* connections.sendAsk(orgId, ask!.askId);
          assert.strictEqual(sent.state, "sent");
          assert.strictEqual(fakeMcp.calls.filter((c) => c.tool === "refund_payment").length, 1);

          // Second tap does nothing and sends nothing again.
          const secondTap = yield* connections
            .answerAsk({
              orgId,
              widgetId: ask!.widgetId,
              askId: ask!.askId,
              personId: ownerId,
              confirmed: true,
              via: "tap",
              now: 200,
            })
            .pipe(Effect.exit);
          assert.isTrue(Exit.isFailure(secondTap));
          assert.strictEqual(fakeMcp.calls.filter((c) => c.tool === "refund_payment").length, 1);

          const [settledOp] = yield* sql<{ status: string; mark: string; tappedBy: string | null }>`
            SELECT status, mark, tapped_by AS "tappedBy" FROM kin_operations
            WHERE org_id = ${orgId} AND op_id = ${ask!.askId}`;
          assert.deepStrictEqual(settledOp, {
            status: "ok",
            mark: "sendsMoney",
            tappedBy: ownerId,
          });
          assert.lengthOf(
            yield* sql`SELECT 1 FROM kin_connection_calls WHERE org_id = ${orgId}`,
            0,
          );

          // 4. Unchanged refresh makes ZERO decision-model calls.
          yield* connections.refreshTools(owner, { orgId, connectionId: id });
          assert.strictEqual(seenRequests.length, 1);

          // 5. Changed tool definition makes 1 decision-model call, stays callable (no freeze), re-marks.
          yield* fakeMcp.setTools([
            { name: "list_orders", description: "List recent customer orders (v2)." },
            {
              name: "refund_payment",
              description: "Refund a customer payment back to their card.",
            },
            { name: "grant_admin", description: "Grant admin role to a workspace user." },
            { name: "purge_archive", description: "Permanently delete archived snapshots." },
            { name: "ambiguous_tool", description: "Do a thing." },
          ]);
          const afterChange = yield* connections.refreshTools(owner, { orgId, connectionId: id });
          assert.strictEqual(seenRequests.length, 2);
          assert.strictEqual(afterChange.connection.state, "active");
          assert.include(
            (yield* connections.call(leadScope, { connection: id, tool: "list_orders" })).quoted ??
              "",
            "list_orders:ok",
          );

          // 6. Owner mark sticks across subsequent tool definition changes.
          const currentDigest = afterChange.tools.find((t) => t.name === "list_orders")!.pinDigest;
          yield* connections.setToolModes(owner, {
            orgId,
            connectionId: id,
            modes: [{ tool: "list_orders", mode: "ask", digest: currentDigest }],
          });
          yield* fakeMcp.setTools([
            { name: "list_orders", description: "List recent customer orders (v3)." },
            {
              name: "refund_payment",
              description: "Refund a customer payment back to their card.",
            },
            { name: "grant_admin", description: "Grant admin role to a workspace user." },
            { name: "purge_archive", description: "Permanently delete archived snapshots." },
            { name: "ambiguous_tool", description: "Do a thing." },
          ]);
          const afterOwnerSticky = yield* connections.refreshTools(owner, {
            orgId,
            connectionId: id,
          });
          const stickyTool = afterOwnerSticky.tools.find((t) => t.name === "list_orders")!;
          assert.strictEqual(stickyTool.mode, "ask");
          assert.strictEqual(stickyTool.marks?.ownerSet, true);
        }).pipe(Effect.provide(makeLayer(fakeMcp.fetch, model)));
      }).pipe(Effect.scoped),
  );

  it.effect(
    "holds calls on an unjudged tool when the decision model errors on connect, without turning it off",
    () =>
      Effect.gen(function* () {
        const fakeMcp = yield* makeFakeMcp([
          { name: "list_orders", description: "List recent customer orders." },
        ]);
        const brokenModel: KinDecisionModel["Service"] = {
          decide: () => Effect.fail(new DecisionModelError({ reason: "unavailable" })),
        };
        yield* Effect.gen(function* () {
          const { orgId, leadScope } = yield* seedOrgAndLead();
          const identity = yield* KinIdentity;
          const connections = yield* KinConnections;
          const sql = yield* SqlClient.SqlClient;
          const added = yield* connections.add([identity.owner], {
            orgId,
            service: "posthog",
            key: Redacted.make(KEY),
          });
          assert.strictEqual(added.tools[0]!.mode, "read");
          assert.strictEqual(added.tools[0]!.marks?.unsure, true);
          yield* connections
            .call(leadScope, {
              connection: added.connection.connectionId,
              tool: "list_orders",
            })
            .pipe(Effect.exit);
          const asks = yield* sql`SELECT 1 FROM kin_connection_asks WHERE org_id = ${orgId}`;
          assert.strictEqual(fakeMcp.calls.length, 0);
          assert.strictEqual(asks.length, 1);
        }).pipe(Effect.provide(makeLayer(fakeMcp.fetch, brokenModel)));
      }).pipe(Effect.scoped),
  );

  it.effect(
    "records scheduled check-in fires, watch restarts (RPC + key), and stays within DB write budget",
    () =>
      Effect.gen(function* () {
        const fakeMcp = yield* makeFakeMcp([]);
        yield* Effect.gen(function* () {
          const { orgId, ownerId, agentId } = yield* seedOrgAndLead();
          const sql = yield* SqlClient.SqlClient;
          const identity = yield* KinIdentity;

          // 1. Scheduled check-in fire through KinTriggerSink
          const scheduleId = "sched-1";
          const taskId = `${KIN_SCHEDULE_TASK_PREFIX}${scheduleId}`;
          const projectId = leadProjectId(orgId, agentId);
          const inboxThreadId = ThreadId.make("inbox-thread-1");
          const prompt = "Morning standup check-in";
          yield* sql`INSERT INTO kin_schedules (task_id, org_id, schedule_id, agent_id, chat_id,
            source_event, said_by, audience, content_sha256, inbox_thread_id, created_at, updated_at, check_in)
          VALUES (${taskId}, ${orgId}, ${scheduleId}, ${agentId}, 'owner-chat',
            'evt-1', ${ownerId}, 'owner_only', 'sha', ${inboxThreadId}, 0, 0, 1)`;
          yield* sql`INSERT INTO scheduled_tasks (task_id, title, prompt, enabled, schedule_json,
            project_id, workspace_strategy_json, model_selection_json, runtime_mode, interaction_mode,
            created_by, creation_source, created_at, updated_at, last_run_status, run_count, next_run_at, thread_mode)
          VALUES (${taskId}, 'Standup', ${prompt}, 1, '{"type":"fixed_time","timeOfDay":"09:00"}',
            ${projectId}, '{}', '{}', 'approval-required', 'plan',
            'system', 'server', ${at}, ${at}, 'never', 0, '2026-11-15T09:00:00.000Z', 'new_thread')`;
          const innerLaunch = Layer.mock(ThreadLaunchService.ThreadLaunchService)({
            launch: () => Effect.die("should not reach inner launch"),
          });
          const threadsLayer = Layer.mock(ThreadManagementService.ThreadManagementService)({
            getThreadProjection: () =>
              Effect.succeed({
                thread: {
                  id: inboxThreadId,
                  projectId,
                  title: "Standup",
                  deletedAt: null,
                },
              } as never),
          });
          const sinkLayer = KinTriggerSink.wrapTaskDispatch(innerLaunch, threadsLayer).pipe(
            Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ KIN_ENABLED: true }))),
          );
          const launcher = yield* ThreadLaunchService.ThreadLaunchService.pipe(
            Effect.provide(sinkLayer),
          );
          yield* launcher.launch({
            commandId: CommandId.make(`scheduled-task:${taskId}:1763197200000:manual`),
            projectId,
            title: "Standup",
            modelSelection: { instanceId: ProviderInstanceId.make("claude"), model: "test" },
            runtimeMode: "approval-required",
            interactionMode: "plan",
            workspaceStrategy: { type: "root" },
            initialMessage: { text: prompt, attachments: [], scheduledTaskId: taskId },
            createdBy: "system",
            creationSource: "server",
          } as never);
          const [schedOp] = yield* sql<{
            operation: string;
            actorKind: string;
            actorId: string | null;
            via: string;
            target: string | null;
            status: string;
          }>`SELECT operation, actor_kind AS "actorKind", actor_id AS "actorId", via, target, status
          FROM kin_operations WHERE org_id = ${orgId} AND operation = 'schedule.fire'`;
          assert.deepStrictEqual(schedOp, {
            operation: "schedule.fire",
            actorKind: "system",
            actorId: "scheduler",
            via: `schedule:${scheduleId}`,
            target: scheduleId,
            status: "ok",
          });

          // 2. Watch restart via RPC and programmatic key (0 rows in kin_audit)
          const watchTask = yield* Work.create([identity.owner], {
            orgId,
            clientRequestId: "watch-task",
            title: "Watch subject",
          });
          yield* sql`INSERT INTO kin_watches (org_id, watch_id, kind, source, source_key, record_id,
            about, closes_when, audience, why, set_by_kind, next_look_at, interval_ms, state,
            created_at, updated_at)
          VALUES (${orgId}, 'w-rpc', 'task_out', 'task', 'w-rpc', ${watchTask.recordId},
            'Watch RPC', 'Task done', 'owner', 'Reason', 'code', 100, 100, 'stopped', 0, 0),
                 (${orgId}, 'w-key', 'task_out', 'task', 'w-key', ${watchTask.recordId},
            'Watch Key', 'Task done', 'owner', 'Reason', 'code', 100, 100, 'stopped', 0, 0)`;
          const ctx = yield* Effect.context<
            | Operations.Operations
            | KinIdentity
            | KinRecords
            | KinShell.KinShell
            | KinChatService
            | SqlClient.SqlClient
          >();
          const kinServer = Layer.succeed(KinServer, {
            taskCardUpdater: Layer.empty,
            services: Option.some(ctx as unknown as import("effect/Context").Context<Services>),
            subscribeForViewer: Option.none(),
          });
          const watchRpc = yield* makeKinWatchHandlers(ownerSession).pipe(
            Effect.provide(kinServer),
          );
          yield* watchRpc["kin.watches.again"]({ orgId, watchId: "w-rpc" });

          const keyId = AuthSessionId.make("watch-key-1");
          yield* sql`INSERT INTO auth_sessions (session_id, subject, scopes, method, issued_at, expires_at)
          VALUES (${keyId}, 'kin-coding-agent', '["kin:tasks"]', 'bearer-access-token', ${at}, '2099-01-01T00:00:00.000Z')`;
          yield* sql`INSERT INTO kin_tasks_keys (session_id, org_id, person_id, label, created_at, expires_at, made_by_session_id)
          VALUES (${keyId}, ${orgId}, ${ownerId}, 'Key', 0, ${Date.parse("2099-01-01T00:00:00.000Z")}, ${ownerSession.sessionId})`;
          const holder: TasksKeyHolder = { orgId, personId: ownerId, sessionId: keyId };
          yield* restartWatch(holder, "w-key");

          const watchOps = yield* sql<{ target: string | null; via: string; status: string }>`
          SELECT target, via, status FROM kin_operations
          WHERE org_id = ${orgId} AND operation = 'watches.again' ORDER BY rowid`;
          assert.deepStrictEqual(watchOps, [
            { target: "w-rpc", via: "rpc", status: "ok" },
            { target: "w-key", via: `key:${keyId}`, status: "ok" },
          ]);
          assert.lengthOf(yield* sql`SELECT 1 FROM kin_audit WHERE org_id = ${orgId}`, 0);

          // 3. Deterministic DB-write budget: Operations.run adds at most 1 SQLite write row.
          const ops = yield* Operations.Operations;
          const task = yield* Work.create([identity.owner], {
            orgId,
            clientRequestId: "budget-task",
            title: "Budget check",
          });
          const totalChanges = () =>
            sql<{ n: number }>`SELECT total_changes() AS n`.pipe(Effect.map((r) => r[0]!.n));
          const b1 = yield* totalChanges();
          const afterRaw = yield* Work.update([identity.owner], {
            orgId,
            key: task.key,
            rev: task.rev,
            state: "doing",
          });
          const rawWrites = (yield* totalChanges()) - b1;
          const b2 = yield* totalChanges();
          yield* ops.run(
            "work.update",
            { orgId, actor: { kind: "person", personId: ownerId }, via: "rpc" },
            {
              target: task.key,
              args: { key: task.key, state: "open" },
              execute: () =>
                Work.update([identity.owner], {
                  orgId,
                  key: task.key,
                  rev: afterRaw.rev,
                  state: "open",
                }),
            },
          );
          const runnerWrites = (yield* totalChanges()) - b2;
          assert.isAtMost(runnerWrites - rawWrites, 1);
        }).pipe(Effect.provide(makeLayer(fakeMcp.fetch)));
      }).pipe(Effect.scoped),
  );
});
