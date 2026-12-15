import { assert, describe, it } from "@effect/vitest";
import {
  AuthAdministrativeClientScopes,
  AuthKinChatScope,
  AuthSessionId,
  EnvironmentId,
  KinAgentId,
  KinChatError,
  KinChatId,
  KinMemberId,
  KinOrgId,
  KinPersonId,
  KinRecordKey,
  KinWidgetId,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import * as PlatformCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";

import { ServerConfig } from "../../config.ts";
import type { AuthenticatedSession } from "../../auth/EnvironmentAuth.ts";
import type { McpInvocationScope } from "../../mcp/McpInvocationContext.ts";
import { OrchestratorV2 } from "../../orchestration-v2/Orchestrator.ts";
import * as DocumentText from "../../provider/DocumentText.ts";
import * as Sqlite from "../../persistence/Sqlite.ts";
import * as KinAttachmentStore from "../chat/KinAttachmentStore.ts";
import { KinIdentity, KinIdentityConfig } from "../chat/KinIdentity.ts";
import { KinChatService } from "../chat/KinChatServiceKey.ts";
import * as KinChatLayer from "../chat/layer.ts";
import { KinServer, type Services } from "../KinServer.ts";
import { KinConnections } from "../connections/ConnectionsService.ts";
import * as KinShell from "../shell/KinShell.ts";
import { makeKinWorkHandlers } from "../work/rpcHandlers.ts";
import * as Work from "../work/ownerWork.ts";
import * as LeadWork from "../work/leadWork.ts";
import { KinRecords } from "../work/KinRecords.ts";
import { setStateMine, updateTask } from "../tasksKey/tasks.ts";
import type { LiveTasksKey } from "../tasksKey/TasksKeys.ts";
import * as ActionCatalogue from "../widgets/actionCatalogue.ts";
import * as CardActions from "../widgets/cardActions.ts";
import * as Operations from "./Operations.ts";

const at = "2026-11-15T09:00:00.000Z";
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

const baseLayer = Layer.mergeAll(Operations.layer, KinShell.layer).pipe(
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
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "kin-ops-test-" })),
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, PlatformCrypto.layer)),
);

type OpRow = {
  readonly opId: string;
  readonly operation: string;
  readonly mark: string;
  readonly actorKind: string;
  readonly actorId: string | null;
  readonly via: string;
  readonly target: string | null;
  readonly status: string;
  readonly tappedBy: string | null;
  readonly privateTo: string | null;
  readonly error: string | null;
};

const readOps = Effect.fn("OperationsTest.readOps")(function* (orgId: KinOrgId) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<OpRow>`SELECT op_id AS "opId", operation, mark, actor_kind AS "actorKind",
      actor_id AS "actorId", via, target, status, tapped_by AS "tappedBy",
      private_to AS "privateTo", error
    FROM kin_operations WHERE org_id = ${orgId} ORDER BY rowid`;
});

const seedPeopleAndAgent = Effect.fn("OperationsTest.seed")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const identity = yield* KinIdentity;
  const orgId = identity.owner.orgId;
  const ownerId = identity.owner.personId;
  const coOwnerId = KinPersonId.make("meera");
  const memberId = KinPersonId.make("zoya");
  const agentId = KinAgentId.make("chief");
  yield* sql`INSERT INTO kin_people (person_id, org_id, handle, display_name, created_at, access)
    VALUES (${coOwnerId}, ${orgId}, 'meera', 'Meera', ${at}, 'co_owner'),
           (${memberId}, ${orgId}, 'zoya', 'Zoya', ${at}, 'member')`;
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
      'text', 'Update the task', '[]', 'posted', ${at})`;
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
  return { orgId, ownerId, coOwnerId, memberId, agentId };
});

describe("Operations runner", () => {
  it.effect(
    "records task state changes through every door: RPC, set_task_state, update_task, agent record_update, and card tap",
    () =>
      Effect.gen(function* () {
        const { orgId, ownerId, agentId } = yield* seedPeopleAndAgent();
        const sql = yield* SqlClient.SqlClient;
        const identity = yield* KinIdentity;
        const owner = [identity.owner];
        const task = yield* Work.create(owner, {
          orgId,
          clientRequestId: "ops-task-1",
          title: "Verify operations runner doors",
        });

        // 1. Agent task tool: record_update (before a person sets state by hand)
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
        const afterAgent = yield* LeadWork.update(leadScope, {
          key: task.key,
          state: "doing",
          sourceEventId: "evt-1",
        });
        assert.strictEqual(afterAgent.state, "doing");

        // 2. Screen RPC: kin.work.update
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
        const workRpc = yield* makeKinWorkHandlers(ownerSession).pipe(Effect.provide(kinServer));
        const afterRpc = yield* workRpc["kin.work.update"]({
          orgId,
          key: task.key,
          rev: afterAgent.rev,
          state: "open",
        });
        assert.strictEqual(afterRpc.state, "open");

        // 3. Programmatic access MCP: set_task_state + update_task
        const keyId = AuthSessionId.make("key-owner-1");
        yield* sql`INSERT INTO auth_sessions (session_id, subject, scopes, method, issued_at, expires_at)
          VALUES (${keyId}, 'kin-coding-agent', '["kin:tasks"]', 'bearer-access-token', ${at}, '2099-01-01T00:00:00.000Z')`;
        yield* sql`INSERT INTO kin_tasks_keys (session_id, org_id, person_id, label, created_at, expires_at, made_by_session_id)
          VALUES (${keyId}, ${orgId}, ${ownerId}, 'Test key', 0, ${Date.parse("2099-01-01T00:00:00.000Z")}, ${ownerSession.sessionId})`;
        const holder: LiveTasksKey = {
          orgId,
          personId: ownerId,
          sessionId: keyId,
          reach: "everything",
        };
        const afterSetState = yield* setStateMine(holder, { key: task.key, state: "doing" });
        assert.strictEqual(afterSetState.state, "doing");
        const afterUpdateTask = yield* updateTask(holder, {
          key: KinRecordKey.make(task.key),
          title: "Verify operations runner doors (updated)",
        });
        assert.strictEqual(afterUpdateTask.title, "Verify operations runner doors (updated)");

        // 4. Card tap: task.done
        const latest = yield* Work.get(owner, { orgId, key: task.key });
        const prepared = yield* ActionCatalogue.prepareForCall(
          {
            _tag: "agent",
            orgId,
            agentId,
            ownerPersonId: ownerId,
            threadId: ThreadId.make("chief-thread"),
            wakeupId: "wake-1",
            startedAt: 0,
          },
          KinChatId.make("owner-chat"),
          "task.done",
          { target: task.key },
        );
        const cardRes = yield* CardActions.run(
          {
            orgId,
            personId: ownerId,
            memberId: KinMemberId.make("cm-owner"),
            now: 1_000,
            widget: {
              widgetId: KinWidgetId.make("wid-task-done"),
              chatId: KinChatId.make("owner-chat"),
              messageId: "msg-1" as never,
              type: "choice",
              state: { question: "Mark done?", options: [], answer: null },
            } as never,
          },
          prepared.plan,
          { records: yield* KinRecords, chat: yield* KinChatService },
        ).pipe(Effect.provide(Layer.mock(KinConnections)({})));
        assert.strictEqual(cardRes?.title, "Done");
        assert.strictEqual((yield* Work.get(owner, { orgId, key: task.key })).state, "done");
        assert.isAbove(latest.rev, 0);

        const rows = yield* readOps(orgId);
        assert.strictEqual(rows.length, 5);
        assert.deepStrictEqual(
          rows.map((r) => [
            r.operation,
            r.mark,
            r.actorKind,
            r.actorId,
            r.via,
            r.target,
            r.status,
            r.tappedBy,
          ]),
          [
            ["work.update", "change", "agent", agentId, "turn:wake-1", task.key, "ok", null],
            ["work.update", "change", "person", ownerId, "rpc", task.key, "ok", null],
            ["work.update", "change", "person", ownerId, `key:${keyId}`, task.key, "ok", null],
            ["work.update", "change", "person", ownerId, `key:${keyId}`, task.key, "ok", null],
            [
              "work.update",
              "change",
              "person",
              ownerId,
              "card:wid-task-done",
              task.key,
              "ok",
              ownerId,
            ],
          ],
        );
      }).pipe(Effect.scoped, Effect.provide(baseLayer)),
  );

  it.effect(
    "refuses a member on owner-level actions across RPC, agent, and programmatic-key doors, and blocks agent taps",
    () =>
      Effect.gen(function* () {
        const { orgId, ownerId, memberId, agentId } = yield* seedPeopleAndAgent();
        const ops = yield* Operations.Operations;
        let ran = false;
        const execute = () =>
          Effect.sync(() => {
            ran = true;
            return "sent";
          });

        // Member via RPC door
        const rpcExit = yield* ops
          .run(
            "mail.send",
            {
              orgId,
              actor: { kind: "person", personId: memberId },
              via: "rpc",
              rpcTag: "kin.connections.sendEdited",
              tappedBy: memberId,
            },
            { target: "ask-1", execute },
          )
          .pipe(Effect.exit);
        assert.isTrue(Exit.isFailure(rpcExit));

        // Member via agent door
        const agentExit = yield* ops
          .run(
            "mail.send",
            {
              orgId,
              actor: { kind: "agent", agentId, personId: memberId },
              via: "turn:wake-member",
            },
            { target: "ask-2", execute },
          )
          .pipe(Effect.exit);
        assert.isTrue(Exit.isFailure(agentExit));

        // Member via programmatic key door
        const keyExit = yield* ops
          .run(
            "mail.send",
            {
              orgId,
              actor: { kind: "person", personId: memberId },
              via: "key:member-key-1",
              tappedBy: memberId,
            },
            { target: "ask-3", execute },
          )
          .pipe(Effect.exit);
        assert.isTrue(Exit.isFailure(keyExit));

        // Agent trying to forge a tap on sendsMail (even backed by owner!)
        const forgedTapExit = yield* ops
          .run(
            "mail.send",
            {
              orgId,
              actor: { kind: "agent", agentId, personId: ownerId },
              via: "turn:wake-owner",
              tappedBy: ownerId,
            },
            { target: "ask-4", execute },
          )
          .pipe(Effect.exit);
        assert.isTrue(Exit.isFailure(forgedTapExit));
        assert.isFalse(ran);

        const rows = yield* readOps(orgId);
        assert.strictEqual(rows.length, 4);
        assert.isTrue(rows.every((r) => r.status === "refused"));
      }).pipe(Effect.scoped, Effect.provide(baseLayer)),
  );

  it.effect("a go-ahead on a sealed card is a person's own: no agent or key runs one", () =>
    Effect.gen(function* () {
      const { orgId, ownerId, agentId } = yield* seedPeopleAndAgent();
      const ops = yield* Operations.Operations;
      let ran = 0;
      const execute = () => Effect.sync(() => ran++);
      for (const name of [
        "social.confirm",
        "money.confirm",
        "money.own_expense",
        "bills.keep",
      ] as const) {
        const callers = [
          { actor: { kind: "agent", agentId, personId: ownerId }, via: "turn:wake-owner" },
          { actor: { kind: "person", personId: ownerId }, via: "key:owner-key-1" },
        ] as const;
        for (const caller of callers) {
          const exit = yield* ops
            .run(name, { orgId, ...caller, tappedBy: ownerId }, { target: name, execute })
            .pipe(Effect.exit);
          assert.isTrue(Exit.isFailure(exit), `${name} by ${caller.via}`);
        }
      }
      assert.strictEqual(ran, 0);
      const rows = yield* readOps(orgId);
      assert.strictEqual(rows.length, 8);
      assert.isTrue(rows.every((r) => r.status === "refused"));
    }).pipe(Effect.scoped, Effect.provide(baseLayer)),
  );

  it.effect(
    "money.confirm and bills.keep admit a books holder's own tap, refuse without it, and stop when taken back",
    () =>
      Effect.gen(function* () {
        const { orgId, ownerId, memberId, agentId } = yield* seedPeopleAndAgent();
        const ops = yield* Operations.Operations;
        const sql = yield* SqlClient.SqlClient;
        let ran = 0;
        const execute = () => Effect.sync(() => ++ran);

        for (const name of ["money.confirm", "bills.keep"] as const) {
          const denied = yield* ops
            .run(
              name,
              {
                orgId,
                actor: { kind: "person", personId: memberId },
                via: "card:1",
                tappedBy: memberId,
              },
              { target: name, execute },
            )
            .pipe(Effect.exit);
          assert.isTrue(Exit.isFailure(denied), `${name} without books`);
        }

        yield* sql`INSERT INTO kin_handovers (org_id, person_id, thing, scope, given_by, given_at)
          VALUES (${orgId}, ${memberId}, 'books', '', ${ownerId}, 1)`;

        for (const name of ["money.confirm", "bills.keep"] as const) {
          const ok = yield* ops.run(
            name,
            {
              orgId,
              actor: { kind: "person", personId: memberId },
              via: "card:2",
              tappedBy: memberId,
            },
            { target: name, execute },
          );
          assert.strictEqual(ok._tag, "done");
          const agentDenied = yield* ops
            .run(
              name,
              {
                orgId,
                actor: { kind: "agent", agentId, personId: memberId },
                via: "turn:1",
                tappedBy: memberId,
              },
              { target: name, execute },
            )
            .pipe(Effect.exit);
          assert.isTrue(Exit.isFailure(agentDenied), `${name} agent even with books`);
        }
        assert.strictEqual(ran, 2);

        yield* sql`DELETE FROM kin_handovers WHERE org_id = ${orgId} AND person_id = ${memberId} AND thing = 'books'`;

        for (const name of ["money.confirm", "bills.keep"] as const) {
          const stopped = yield* ops
            .run(
              name,
              {
                orgId,
                actor: { kind: "person", personId: memberId },
                via: "card:3",
                tappedBy: memberId,
              },
              { target: name, execute },
            )
            .pipe(Effect.exit);
          assert.isTrue(Exit.isFailure(stopped), `${name} after takeBack`);
        }
        assert.strictEqual(ran, 2);
      }).pipe(Effect.scoped, Effect.provide(baseLayer)),
  );

  it.effect("a rolled-back write leaves no row in kin_operations", () =>
    Effect.gen(function* () {
      const { orgId, ownerId } = yield* seedPeopleAndAgent();
      const ops = yield* Operations.Operations;
      const sql = yield* SqlClient.SqlClient;

      const failed = yield* sql
        .withTransaction(
          Effect.gen(function* () {
            yield* ops.run(
              "work.update",
              { orgId, actor: { kind: "person", personId: ownerId }, via: "rpc" },
              { target: "W-1", execute: () => Effect.succeed("ok") },
            );
            return yield* new KinChatError({ reason: "invalid_state", message: "Force rollback" });
          }),
        )
        .pipe(Effect.exit);

      assert.isTrue(Exit.isFailure(failed));
      assert.deepStrictEqual(yield* readOps(orgId), []);
    }).pipe(Effect.scoped, Effect.provide(baseLayer)),
  );
});
