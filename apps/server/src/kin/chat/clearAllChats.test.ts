// @effect-diagnostics nodeBuiltinImport:off -- the fixture writes uploads and a transcript on disk.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import { assert, describe, it } from "@effect/vitest";
import {
  AuthSessionId,
  AuthStandardClientScopes,
  EnvironmentId,
  KIN_TEAM_ROOM_TEAM_ID,
  KinAgentId,
  KinChatId,
  KinMemberId,
  KinMessageId,
  KinPersonId,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as TestConsole from "effect/testing/TestConsole";

import { createPendingAttachmentId } from "../../attachmentStore.ts";
import { recordTestUploadOwner, TEST_UPLOAD_OWNER } from "../../assets/AttachmentUpload.testkit.ts";
import type { AuthenticatedSession } from "../../auth/EnvironmentAuth.ts";
import * as ServerConfig from "../../config.ts";
import type { McpInvocationScope } from "../../mcp/McpInvocationContext.ts";
import * as DocumentText from "../../provider/DocumentText.ts";
import * as ServerOwnership from "../../serverOwnership.ts";
import * as Audit from "../audit/Audit.ts";
import { pairSession } from "../auth/ProofKeySessions.testkit.ts";
import { runClearAllChats } from "../cli/chatsCommand.ts";
import { applyClearAllChats, planClearAllChats } from "./clearAllChats.ts";
import { KEPT_FILE_HOLDERS } from "./clearedRefs.ts";
import * as Hub from "./KinChatHub.ts";
import * as Repository from "./KinChatRepository.ts";
import * as Service from "./KinChatService.ts";
import * as AttachmentStore from "./KinAttachmentStore.ts";
import * as Identity from "./KinIdentity.ts";
import * as RefreshHub from "./KinRefreshHub.ts";
import { environment } from "./TaskCard.testkit.ts";
import { authorityLayer, startAgentWakeup, startWakeupRun } from "./WakeupAuthority.testkit.ts";

const repositories = Layer.provideMerge(Repository.layer, authorityLayer);
const dependencies = Layer.provideMerge(Layer.merge(Hub.layer, RefreshHub.layer), repositories);
const layer = Layer.provideMerge(
  Service.layer,
  Layer.provideMerge(
    AttachmentStore.layer.pipe(
      Layer.provideMerge(DocumentText.layer),
      Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "t3-kin-clear-all-" })),
      Layer.provideMerge(NodeServices.layer),
    ),
    dependencies,
  ),
).pipe(Layer.provideMerge(environment));
const identityLayer = Identity.KinIdentity.layer.pipe(
  Layer.provide(
    Layer.succeed(Identity.KinIdentityConfig, {
      orgName: "Invented Traders",
      ownerHandle: "owner",
      ownerDisplayName: "Owner",
    }),
  ),
);

const session: AuthenticatedSession = {
  sessionId: AuthSessionId.make("session"),
  subject: "browser",
  method: "browser-session-cookie",
  scopes: AuthStandardClientScopes,
};
const timestamp = "2026-01-05T09:00:00.000Z";
const at = Date.parse(timestamp);
const ana = KinAgentId.make("ana");
const ben = KinAgentId.make("ben");
const anaThread = ThreadId.make("kin:owner-chat:ana-1");
const benThread = ThreadId.make("kin:owner-chat:ben-1");
const callerFor = (threadId: ThreadId): McpInvocationScope => ({
  environmentId: EnvironmentId.make("environment"),
  capabilities: new Set(),
  issuedAt: 0,
  requestNamespace: "test",
  client: undefined,
  thread: {
    threadId,
    providerSessionId: "provider-session",
    providerInstanceId: ProviderInstanceId.make("provider"),
  },
});
const PHOTO_BYTES = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
const uploadPhoto = Effect.fn("test.uploadPhoto")(function* (name: string) {
  const config = yield* ServerConfig.ServerConfig;
  const id = createPendingAttachmentId();
  NodeFS.writeFileSync(NodePath.join(config.attachmentsDir, `${id}.png`), PHOTO_BYTES);
  recordTestUploadOwner(config.attachmentsDir, id, TEST_UPLOAD_OWNER);
  return {
    type: "image" as const,
    id,
    name,
    mimeType: "image/png",
    sizeBytes: PHOTO_BYTES.byteLength,
  };
});

/**
 * Pointer columns: a column named for a chat, message, card or file holds that row's id. Mail
 * message ids and a few kept history ids are not pointers into chats; each says why.
 */
const NOT_CHAT_POINTERS: Record<string, string> = {
  "kin_arrivals.message_id": "a mail message id",
  "kin_bill_mail.message_id": "a mail message id",
  "kin_bill_sender_mail.message_id": "a mail message id",
  "kin_bill_reads.message_id":
    "NOT NULL history: the message a bill came in; bills.ts finds it by join and does without",
  "kin_bill_reads.widget_id":
    "NOT NULL history: always bills:<batch>; bills.ts looks the card up and stops when it is gone",
  "kin_recommendations.widget_id":
    "NOT NULL history: the per-chat clear keeps it the same way; KinRecommend checks the card exists",
};
const targetOf = (column: string) =>
  /(^|_)chat_id$/.test(column)
    ? "chat"
    : /(^|_)message_id$/.test(column)
      ? "message"
      : /(^|_)(widget_id|card_id)$/.test(column)
        ? "card"
        : /attachment_id$/.test(column)
          ? "file"
          : undefined;

/** Every kept row naming a chat, message, card or stored file that no longer exists. */
const danglingPointers = Effect.fn("test.danglingPointers")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const store = yield* AttachmentStore.KinAttachmentStore;
  const tables = yield* sql<{ name: string }>`SELECT name FROM sqlite_schema
    WHERE type = 'table' AND name LIKE 'kin_%' ORDER BY name`;
  const found: Array<string> = [];
  const walked: Array<string> = [];
  for (const { name } of tables) {
    const columns = yield* sql<{ name: string }>`SELECT name FROM pragma_table_info(${name})`;
    for (const column of columns) {
      const target = targetOf(column.name);
      const key = `${name}.${column.name}`;
      if (target === undefined || NOT_CHAT_POINTERS[key] !== undefined) continue;
      walked.push(key);
      const values = yield* sql<{ id: string }>`SELECT DISTINCT ${sql(column.name)} AS id
        FROM ${sql(name)} WHERE ${sql(column.name)} IS NOT NULL`;
      for (const { id } of values) {
        const exists =
          target === "chat"
            ? (yield* sql`SELECT 1 FROM kin_chats WHERE chat_id = ${id}`).length > 0
            : target === "message"
              ? (yield* sql`SELECT 1 FROM kin_messages WHERE message_id = ${id}`).length > 0
              : target === "card"
                ? (yield* sql`SELECT 1 FROM kin_widgets WHERE widget_id = ${id}`).length > 0
                : (yield* store.stored([id])).length > 0;
        if (!exists) found.push(`${key} = ${id}`);
      }
    }
  }
  return { found, walked };
});

/** Every row of every table, for comparing what an operation left alone. */
const everything = Effect.fn("test.everything")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const tables = yield* sql<{ name: string }>`SELECT name FROM sqlite_schema
    WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`;
  const all: Record<string, ReadonlyArray<Record<string, unknown>>> = {};
  for (const { name } of tables) {
    // A WITHOUT ROWID table scans in key order already.
    const keyed = yield* sql`SELECT 1 FROM sqlite_schema
      WHERE name = ${name} AND upper(sql) LIKE '%WITHOUT ROWID%'`;
    all[name] = yield* sql<Record<string, unknown>>`SELECT * FROM ${sql(name)}
      ${keyed.length === 0 ? sql`ORDER BY rowid` : sql``}`;
  }
  return all;
});

const without = (
  rows: ReadonlyArray<Record<string, unknown>> | undefined,
  columns: ReadonlyArray<string>,
) =>
  (rows ?? []).map((row) =>
    Object.fromEntries(Object.entries(row).filter(([key]) => !columns.includes(key))),
  );

/** A company with every kind of chat and the business those chats produced. */
const seedCompany = Effect.fn("test.seedCompany")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const repo = yield* Repository.KinChatRepository;
  const service = yield* Service.KinChatService;
  const config = yield* ServerConfig.ServerConfig;
  const identity = yield* Identity.KinIdentity.pipe(Effect.provide(identityLayer));
  yield* pairSession(session.sessionId);
  const [owner] = yield* identity.resolve(session);
  assert.isDefined(owner);
  const orgId = owner.orgId;
  for (const [agentId, name] of [
    [ana, "Ana"],
    [ben, "Ben"],
  ] as const)
    yield* repo.insertAgent({
      orgId,
      agentId,
      ownerPersonId: owner.personId,
      displayName: name,
      role: "lead",
      createdAt: timestamp,
    });
  const anaChat = yield* service.createDirect(owner, { orgId, agentId: ana });
  const benChat = yield* service.createDirect(owner, { orgId, agentId: ben });
  for (const [agentId, name, chat, thread] of [
    [ana, "Ana", anaChat, anaThread],
    [ben, "Ben", benChat, benThread],
  ] as const) {
    yield* sql`INSERT INTO kin_leads (agent_id, org_id, name, level_since, models_json,
        worker_projects_json, owner_chat_id, thread_id)
      VALUES (${agentId}, ${orgId}, ${name}, 0, '{}', '[]', ${chat.chatId}, ${thread})`;
    yield* identity.registerAgentThread({ orgId, agentId, threadId: thread });
  }

  // The owner and Ana: words, a reaction, a pin, a bill photo, a doc's photo, a send card.
  const asked = yield* service.send(owner, {
    chatId: anaChat.chatId,
    body: "Draft the invoice for Invented Client",
    clientMessageId: "o1",
  });
  yield* startAgentWakeup({ orgId, agentId: ana, threadId: anaThread, message: asked });
  yield* startWakeupRun(anaThread, "ana-run");
  const anaSpeaks = yield* identity.resolveAgent(callerFor(anaThread));
  const reply = yield* service.send(anaSpeaks, {
    chatId: anaChat.chatId,
    clientMessageId: "a1",
    body: "Drafted. Shall I mail it?",
    intent: "question",
  });
  yield* service.react(owner, { messageId: reply.messageId, emoji: "👍", on: true });
  const billMessage = yield* service.send(owner, {
    chatId: anaChat.chatId,
    body: "The power bill",
    clientMessageId: "bill",
    attachments: [yield* uploadPhoto("bill.png")],
    uploader: TEST_UPLOAD_OWNER,
  });
  const billPhoto = billMessage.attachments![0]!.id;
  const docPhoto = (yield* service.send(owner, {
    chatId: anaChat.chatId,
    body: "Use this chart in the report",
    clientMessageId: "doc",
    attachments: [yield* uploadPhoto("chart.png")],
    uploader: TEST_UPLOAD_OWNER,
  })).attachments![0]!.id;
  const card = (chatId: KinChatId, widgetId: string, type: string, closed: boolean) =>
    Effect.gen(function* () {
      const posted = yield* service.notice({
        audience: "chat",
        orgId,
        chatId,
        messageId: KinMessageId.make(`card-${widgetId}`),
        body: `Card ${widgetId}`,
      });
      yield* sql`INSERT INTO kin_widgets (widget_id, org_id, chat_id, message_id, widget_class, type,
          revision, state_json, awaiting_json, closed_at, updated_at)
        VALUES (${widgetId}, ${orgId}, ${chatId}, ${posted.message.messageId}, 'native', ${type}, 1,
          '{}', '[]', ${closed ? timestamp : null}, ${timestamp})`;
      return posted.message.messageId;
    });
  yield* card(anaChat.chatId, "w-send", "connection_send", false);

  // The owner and Ben: a confirmed payment card, an open question, a waiting item, queued work.
  yield* card(benChat.chatId, "w-pay", "choice", true);
  const questionMessage = yield* card(benChat.chatId, "w-question", "question", false);
  const toBen = yield* service.send(owner, {
    chatId: benChat.chatId,
    body: "Chase the late invoice",
    clientMessageId: "o2",
  });
  yield* service.notice({
    audience: "chat",
    orgId,
    chatId: benChat.chatId,
    messageId: KinMessageId.make("ben-notice"),
    body: "A decision waits on you",
    waitingFor: owner.personId,
  });
  yield* sql`INSERT INTO kin_events (event_id, org_id, agent_id, tag, priority, json, received_at,
      queued_at, state)
    VALUES ('ben-queued', ${orgId}, ${ben}, 'chat.message', 'P1',
      ${JSON.stringify({ _tag: "chat.message", chatId: benChat.chatId, messageId: toBen.messageId })},
      ${timestamp}, ${timestamp}, 'queued')`;
  yield* sql`INSERT INTO kin_questions (question_id, org_id, agent_id, person_id, chat_id, kind,
      widget_id, question, safe, asked_at, due_at, act_at, state, message_id)
    VALUES ('q-1', ${orgId}, ${ben}, ${owner.personId}, ${benChat.chatId}, 'choice', 'w-question',
      'Which account pays the invented bill?', 1, ${at}, ${at + 86_400_000}, ${at + 86_400_000},
      'open', ${questionMessage})`;
  yield* sql`INSERT INTO kin_held_posts (hold_id, org_id, chat_id, person_id, kind, body, audience,
      held_at, deliver_at)
    VALUES ('held-1', ${orgId}, ${benChat.chatId}, ${owner.personId}, 'reply',
      'Held until morning', 'owner', ${at}, ${at + 3_600_000})`;

  // A teammate, a group, the Team room and a task's discussion.
  const tara = { ...owner, personId: KinPersonId.make("tara") };
  yield* repo.insertPerson({
    ...tara,
    handle: "tara",
    displayName: "Tara",
    githubLogin: null,
    createdAt: timestamp,
  });
  const makeChat = (
    chatId: string,
    kind: "direct" | "team_group",
    extra: { readonly directKey?: string; readonly teamId?: string; readonly title?: string },
    members: ReadonlyArray<readonly ["person", string] | readonly ["agent", string]>,
  ) =>
    Effect.gen(function* () {
      const chat = yield* repo.createChat({
        orgId,
        chatId: KinChatId.make(chatId),
        kind,
        directKey: extra.directKey ?? null,
        title: extra.title ?? null,
        teamId: extra.teamId ?? null,
        lastMessageAt: null,
        createdAt: timestamp,
        archivedAt: null,
      });
      for (const [kindOf, id] of members)
        yield* repo.addMember({
          orgId,
          chatId: chat.chatId,
          memberId: KinMemberId.make(`${chatId}:${id}`),
          principal:
            kindOf === "person"
              ? { _tag: "person", personId: KinPersonId.make(id) }
              : { _tag: "agent", agentId: KinAgentId.make(id) },
          role: id === owner.personId ? "owner" : "member",
          joinedAt: timestamp,
          leftAt: null,
          mutedUntil: null,
        });
      return chat;
    });
  const taraChat = yield* makeChat("tara-ana", "direct", { directKey: `tara:${ana}` }, [
    ["person", "tara"],
    ["agent", ana],
  ]);
  const group = yield* makeChat("launch", "team_group", { title: "Launch" }, [
    ["person", owner.personId],
    ["person", "tara"],
    ["agent", ana],
  ]);
  const room = yield* makeChat("team-room", "team_group", { teamId: KIN_TEAM_ROOM_TEAM_ID }, [
    ["person", owner.personId],
    ["person", "tara"],
  ]);
  const taskChat = yield* makeChat("task-chat", "team_group", { title: "Fix the gate" }, [
    ["person", owner.personId],
    ["person", "tara"],
  ]);
  const chatOnly = (yield* service.send(tara, {
    chatId: taraChat.chatId,
    body: "A photo only for this chat",
    clientMessageId: "t1",
    attachments: [yield* uploadPhoto("snapshot.png")],
    uploader: TEST_UPLOAD_OWNER,
  })).attachments![0]!.id;
  yield* service.send(tara, {
    chatId: group.chatId,
    body: "Launch on Friday?",
    clientMessageId: "t2",
  });
  yield* service.send(owner, { chatId: group.chatId, body: "Yes", clientMessageId: "o3" });
  // Only owner-level people see the Team room.
  yield* service.send(owner, { chatId: room.chatId, body: "Morning all", clientMessageId: "o4" });
  yield* service.send(tara, { chatId: taskChat.chatId, body: "Gate fixed", clientMessageId: "t4" });

  // The business those chats produced.
  for (const [registerId, prefix] of [
    ["test-clients", "TCL"],
    ["test-deals", "TDE"],
    ["test-tasks", "TTA"],
    ["test-bills", "TBI"],
    ["test-invoices", "TIN"],
    ["test-docs", "TDO"],
  ] as const)
    yield* sql`INSERT INTO kin_registers (org_id, register_id, name, key_prefix, created_at)
      VALUES (${orgId}, ${registerId}, ${registerId}, ${prefix}, ${at})`;
  const record = (
    recordId: string,
    registerId: string,
    title: string,
    extra: { readonly amount?: number; readonly sourceMessage?: string } = {},
  ) =>
    sql`INSERT INTO kin_records (org_id, record_id, register_id, key, title, owner_kind, owner_id,
        amount_minor, currency, source_chat_id, source_message_id, created_by_kind, created_by_id,
        origin_key, created_at, updated_at)
      VALUES (${orgId}, ${recordId}, ${registerId}, ${recordId.toUpperCase()}, ${title}, 'person',
        ${owner.personId}, ${extra.amount ?? null}, ${extra.amount === undefined ? null : "USD"},
        ${extra.sourceMessage === undefined ? null : anaChat.chatId}, ${extra.sourceMessage ?? null},
        'person', ${owner.personId}, ${`test:${recordId}`}, ${at}, ${at})`;
  yield* record("client-1", "test-clients", "Invented Client");
  yield* record("deal-1", "test-deals", "Invented deal", { amount: 500_000 });
  yield* record("task-1", "test-tasks", "Fix the gate");
  yield* sql`UPDATE kin_chats SET task_record_id = 'task-1' WHERE chat_id = ${taskChat.chatId}`;
  yield* record("bill-1", "test-bills", "Power bill", {
    amount: 12_000,
    sourceMessage: billMessage.messageId,
  });
  yield* record("invoice-1", "test-invoices", "Invoice for Invented Client", { amount: 90_000 });
  yield* record("doc-1", "test-docs", "Quarterly report");
  yield* sql`INSERT INTO kin_record_payments (org_id, payment_id, record_id, amount_minor, currency,
      paid_on, origin_key, created_at, created_by_kind, created_by_id)
    VALUES (${orgId}, 'pay-1', 'invoice-1', 90000, 'USD', '2026-01-04', 'card:w-pay', ${at},
      'person', ${owner.personId})`;
  yield* sql`INSERT INTO kin_chat_pins (pin_id, org_id, chat_id, record_id, pinned_by_person_id, pinned_at)
    VALUES ('pin-1', ${orgId}, ${anaChat.chatId}, 'deal-1', ${owner.personId}, ${at})`;
  yield* sql`INSERT INTO kin_bill_reads (org_id, sha256, attachment_id, chat_id, message_id, name,
      file_type, mime_type, size_bytes, batch_id, position, agent_id, card_chat_id, widget_id,
      added_by_person_id, added_at, state, record_id)
    VALUES (${orgId}, 'sha-bill', ${billPhoto}, ${anaChat.chatId}, ${billMessage.messageId},
      'bill.png', 'image', 'image/png', ${PHOTO_BYTES.byteLength}, 'batch-1', 0, ${ana},
      ${anaChat.chatId}, 'bills:batch-1', ${owner.personId}, ${at}, 'read', 'bill-1')`;
  yield* sql`INSERT INTO kin_doc_files (org_id, record_id, attachment_id, mime_type, created_at)
    VALUES (${orgId}, 'doc-1', ${docPhoto}, 'image/png', ${at})`;
  yield* sql`INSERT INTO kin_connections (org_id, connection_id, preset, label, kind, url_host, auth,
      reach, state, created_at, updated_at)
    VALUES (${orgId}, 'mail-1', 'google', 'Mail', 'builtin', 'mail.invalid', 'oauth', 'closed',
      'active', ${at}, ${at})`;
  yield* sql`INSERT INTO kin_connection_asks (org_id, ask_id, connection_id, tool_name, pin_digest,
      payload_json, agent_id, wakeup_id, chat_id, widget_id, state, proposed_at, owes_card)
    VALUES (${orgId}, 'ask-send', 'mail-1', 'send_mail', 'digest', '{"to":"client@invented.invalid"}',
      ${ana}, 'ana-run', ${anaChat.chatId}, 'w-send', 'open', ${at}, 1)`;
  yield* sql`INSERT INTO kin_operations (org_id, op_id, at, operation, mark, actor_kind, actor_id, via,
      target, status)
    VALUES (${orgId}, 'ask-send', ${at}, 'send_mail', 'send', 'agent', ${ana}, 'mcp',
      'client@invented.invalid', 'held')`;
  const audit = yield* Audit.make;
  yield* audit.append({ orgId, event: "key_registered" });
  yield* audit.append({ orgId, event: "key_registered" });
  yield* sql`INSERT INTO kin_schedules (task_id, org_id, schedule_id, agent_id, chat_id, source_event,
      said_by, audience, content_sha256, inbox_thread_id, created_at, updated_at)
    VALUES ('sched-1', ${orgId}, 'weekly', ${ana}, ${anaChat.chatId}, 'src', ${owner.personId},
      'owner_only', 'sha', 'inbox', ${at}, ${at})`;
  yield* sql`INSERT INTO kin_scheduled_tasks (org_id, item_id, chat_id, state, paused, recorded_at, updated_at)
    VALUES (${orgId}, 'weekly-digest', ${anaChat.chatId}, 'active', 0, ${timestamp}, 0)`;
  // Ana's provider session and its transcript on disk.
  const sessionId = "0f8e2d6a-4b1c-4d3e-9f00-1a2b3c4d5e6f";
  const transcript = NodePath.join(config.stateDir, "provider-home", "proj", `${sessionId}.jsonl`);
  NodeFS.mkdirSync(NodePath.dirname(transcript), { recursive: true });
  NodeFS.writeFileSync(transcript, '{"text":"Draft the invoice for Invented Client"}\n');
  yield* sql`INSERT INTO kin_session_seen (org_id, agent_id, thread_id, chat_id, wakeup_id,
      provider_thread_id, native_session_id, transcript_path, snapshot_json)
    VALUES (${orgId}, ${ana}, ${anaThread}, ${anaChat.chatId}, 'ana-run', 'provider-thread',
      ${sessionId}, ${transcript}, '{}')`;
  return {
    orgId,
    owner,
    tara,
    identity,
    chats: { anaChat, benChat, taraChat, group, room, taskChat },
    files: { billPhoto, docPhoto, chatOnly },
    transcript,
  };
});

/** Tables whose rows the clear removes or changes; every other table must read the same. */
const CHANGED: Record<string, ReadonlyArray<string>> = {
  kin_chats: ["last_message_at", "change_seq", "cleared_change_seq", "cleared_seq"],
  kin_records: ["source_message_id"],
  kin_connection_asks: ["state", "reason", "decided_at", "widget_id"],
  kin_operations: ["status", "at", "error"],
  kin_wakeups: ["aborted_at"],
  kin_events: ["state"],
  kin_agent_threads: ["ended_at"],
  kin_leads: ["thread_id"],
  kin_waiting: ["message_id", "widget_id", "resolved_at", "resolution"],
};
const GONE = [
  "kin_messages",
  "kin_widgets",
  "kin_reactions",
  "kin_chat_pins",
  "kin_message_attachments",
  "kin_message_names",
  "kin_floor_grants",
  "kin_floor_runs",
  "kin_floor_notices",
  "kin_turn_figures",
  "kin_questions",
  "kin_held_posts",
  "kin_session_seen",
  "kin_push_about",
  "kin_audit",
];

describe("clearing every chat in a company", () => {
  it.effect(
    "empties every chat for good and leaves money, bills, documents, records and settings as they were",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const service = yield* Service.KinChatService;
        const store = yield* AttachmentStore.KinAttachmentStore;
        const company = yield* seedCompany();
        const { orgId, owner, tara, chats, files } = company;
        const chatIds = Object.values(chats).map((chat) => chat.chatId);
        const held = new Map<string, { lastSeq: number; changeSeq: number }>();
        for (const chatId of chatIds) {
          const [row] = yield* sql<{ lastSeq: number; changeSeq: number }>`SELECT
              last_seq AS "lastSeq", change_seq AS "changeSeq" FROM kin_chats WHERE chat_id = ${chatId}`;
          held.set(chatId, row!);
        }
        const before = yield* everything();
        assert.isAbove(before.kin_messages!.length, 10);
        assert.deepStrictEqual(
          before.kin_waiting!.filter((row) => row.resolved_at === null).map((row) => row.chat_id),
          [chats.benChat.chatId],
        );

        // The dry run works it all out and keeps none of it.
        const plan = yield* planClearAllChats(orgId);
        assert.deepStrictEqual(yield* everything(), before);
        assert.isFalse(plan.empty);
        assert.strictEqual(plan.chatsCleared, chatIds.length);
        assert.deepStrictEqual(plan.filesRemoved.files, 1);
        assert.isTrue(NodeFS.existsSync(company.transcript));

        const done = yield* applyClearAllChats(orgId);
        assert.deepStrictEqual(
          { tables: done.tables, changed: done.changed, files: done.filesRemoved },
          { tables: plan.tables, changed: plan.changed, files: plan.filesRemoved },
        );
        assert.deepStrictEqual(done.changed, {
          "sends cancelled": 1,
          // Ben's queued message and the one Ana's running turn had claimed.
          "queued chat events dropped": 2,
          "running turns stopped": 1,
          "waiting items closed": 1,
          "agent conversations ended": 2,
          "agents' last conversation forgotten": 2,
        });
        const after = yield* everything();
        const removed = Object.fromEntries(
          done.tables.filter((row) => row.before !== row.after).map((row) => [row.table, row]),
        );
        for (const table of Object.keys(removed))
          assert.strictEqual(
            removed[table]!.before - removed[table]!.after,
            before[table]!.length - after[table]!.length,
            table,
          );

        // Every chat reads empty, for the owner and for a teammate, and the rows stay.
        for (const [who, chatId] of [
          [owner, chats.anaChat.chatId],
          [owner, chats.benChat.chatId],
          [owner, chats.group.chatId],
          [owner, chats.room.chatId],
          [owner, chats.taskChat.chatId],
          [tara, chats.taraChat.chatId],
          [tara, chats.group.chatId],
        ] as const) {
          const last = held.get(chatId)!;
          assert.deepStrictEqual(
            yield* service.history(who, { chatId, beforeSeq: last.lastSeq + 1, limit: 50 }),
            { messages: [], widgets: [], hasMore: false, reactions: [] },
            chatId,
          );
          // A client that was away catches up from its old cursor with a reset, not an error.
          const caughtUp = yield* service
            .subscribe(who, { chatId, afterSeq: last.lastSeq, afterChangeSeq: last.changeSeq })
            .pipe(Stream.take(1), Stream.runHead, Effect.map(Option.getOrThrow));
          assert.deepInclude(caughtUp, { _tag: "reset", cleared: true, lastSeq: last.lastSeq });
        }
        assert.deepStrictEqual(
          after.kin_chats!.map((row) => row.chat_id),
          before.kin_chats!.map((row) => row.chat_id),
        );
        assert.deepStrictEqual(after.kin_chat_members, before.kin_chat_members);
        for (const table of GONE.filter((name) => name !== "kin_audit"))
          assert.lengthOf(after[table]!, 0, table);

        // Business reads exactly as before; the audit chain only grew.
        for (const table of Object.keys(before)) {
          if (GONE.includes(table)) continue;
          const ignored = CHANGED[table] ?? [];
          assert.deepStrictEqual(
            without(after[table], ignored),
            without(before[table], ignored),
            table,
          );
        }
        assert.deepStrictEqual(
          after.kin_audit!.slice(0, before.kin_audit!.length),
          before.kin_audit,
        );
        assert.deepInclude(yield* (yield* Audit.make).verify({ orgId }), { ok: true });
        assert.deepStrictEqual(
          after.kin_records!.map((row) => row.source_message_id),
          before.kin_records!.map(() => null),
        );

        // Nothing is sent or recorded as paid: the send is stale and its operation refused.
        assert.deepInclude(
          (yield* sql`SELECT state, reason FROM kin_connection_asks WHERE ask_id = 'ask-send'`)[0],
          { state: "stale" },
        );
        assert.deepStrictEqual(
          yield* sql`SELECT status FROM kin_operations WHERE op_id = 'ask-send'`,
          [{ status: "refused" }],
        );
        assert.deepStrictEqual(after.kin_record_payments, before.kin_record_payments);

        // The bill's photo and the document's image stay and still open; the chat-only one is gone.
        assert.isTrue(yield* service.attachmentReadable(owner, files.billPhoto));
        assert.isTrue(yield* service.attachmentReadable(owner, files.docPhoto));
        assert.lengthOf(yield* store.stored([files.billPhoto, files.docPhoto]), 2);
        assert.deepStrictEqual(yield* store.stored([files.chatOnly]), []);
        assert.isFalse(yield* service.attachmentReadable(tara, files.chatOnly));
        assert.isFalse(NodeFS.existsSync(company.transcript));

        // Nothing points at what went.
        assert.deepStrictEqual(yield* sql`PRAGMA foreign_key_check`, []);
        assert.deepStrictEqual(yield* sql`PRAGMA integrity_check`, [{ integrity_check: "ok" }]);
        const pointers = yield* danglingPointers();
        assert.deepStrictEqual(pointers.found, []);
        for (const holder of KEPT_FILE_HOLDERS.filter((one) => !one.column.includes("(")))
          assert.include(
            [...pointers.walked, ...Object.keys(NOT_CHAT_POINTERS)],
            `${holder.table}.${holder.column}`,
          );

        // A second run finds nothing and changes nothing.
        const again = yield* applyClearAllChats(orgId);
        assert.isTrue(again.empty);
        assert.deepStrictEqual(again.changed, {});
        assert.deepStrictEqual(yield* everything(), after);

        // Ana wakes in her owner chat on a new conversation, and the chat reads normally.
        const freshThread = ThreadId.make("kin:owner-chat:ana-2");
        yield* company.identity.registerAgentThread({
          orgId,
          agentId: ana,
          threadId: freshThread,
          chatId: chats.anaChat.chatId,
        });
        const hello = yield* service.send(owner, {
          chatId: chats.anaChat.chatId,
          body: "Starting fresh",
          clientMessageId: "fresh",
        });
        assert.strictEqual(hello.seq, held.get(chats.anaChat.chatId)!.lastSeq + 1);
        yield* startAgentWakeup({ orgId, agentId: ana, threadId: freshThread, message: hello });
        yield* startWakeupRun(freshThread, "ana-fresh");
        const anaAgain = yield* company.identity.resolveAgent(callerFor(freshThread));
        yield* service.send(anaAgain, {
          chatId: chats.anaChat.chatId,
          clientMessageId: "a2",
          body: "Hello again",
          intent: "answer",
        });
        const read = yield* service.history(owner, {
          chatId: chats.anaChat.chatId,
          beforeSeq: hello.seq + 10,
          limit: 50,
        });
        assert.deepStrictEqual(
          read.messages.map((message) => message.body),
          ["Starting fresh", "Hello again"],
        );
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "as a host command: refuses while a server runs, only reports by default, and clears only after a current backup",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const config = yield* ServerConfig.ServerConfig;
        const company = yield* seedCompany();
        // The command works on the host's database file, as the server stopped left it.
        yield* sql`VACUUM INTO ${config.dbPath}`;
        const live = (query: string) =>
          Effect.gen(function* () {
            const db = yield* SqlClient.SqlClient;
            return (yield* db.unsafe<{ n: number }>(query))[0]!.n;
          }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: config.dbPath })));
        const messages = "SELECT COUNT(*) AS n FROM kin_messages";
        const run = (options: { readonly apply: boolean; readonly backup?: string }) =>
          runClearAllChats({
            dbPath: config.dbPath,
            attachmentsDir: config.attachmentsDir,
            serverRuntimeStatePath: config.serverRuntimeStatePath,
            org: Option.none(),
            apply: options.apply,
            backup: Option.fromNullishOr(options.backup),
          }).pipe(
            Effect.flip,
            Effect.map((error) => error.message),
          );
        const full = yield* live(messages);
        assert.isAbove(full, 0);

        // A running server holds the lock: the command refuses and changes nothing.
        const whileRunning = yield* Effect.scoped(
          Effect.gen(function* () {
            yield* ServerOwnership.holdServerOwnershipLock(config.serverRuntimeStatePath);
            return yield* run({ apply: false });
          }),
        );
        assert.include(whileRunning, "server is running");

        // Without --apply it reports and changes nothing.
        const report = yield* runClearAllChats({
          dbPath: config.dbPath,
          attachmentsDir: config.attachmentsDir,
          serverRuntimeStatePath: config.serverRuntimeStatePath,
          org: Option.none(),
          apply: false,
          backup: Option.none(),
        });
        assert.isFalse(report.empty);
        assert.strictEqual(yield* live(messages), full);
        const printed = (yield* TestConsole.logLines).join("\n");
        assert.include(printed, "Dry run: nothing was changed. Every chat in Invented Traders");
        assert.match(printed, /kin_messages +14 would go +0 stay/);
        assert.match(printed, /kin_record_payments +0 would go +1 stay/);
        assert.include(printed, "Files to delete: 1 (8 B), sent only in chats.");

        // --apply needs a backup that is a copy of the database as it is now.
        assert.include(yield* run({ apply: true }), "--apply needs --backup");
        const backup = NodePath.join(config.stateDir, "backups", "kin-2026-01-05");
        NodeFS.mkdirSync(NodePath.join(backup, "userdata"), { recursive: true });
        NodeFS.cpSync(config.attachmentsDir, NodePath.join(backup, "userdata", "attachments"), {
          recursive: true,
        });
        yield* Effect.gen(function* () {
          const db = yield* SqlClient.SqlClient;
          yield* db`VACUUM INTO ${NodePath.join(backup, "userdata", "statev2.sqlite")}`;
        }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: config.dbPath })));
        // A backup from before a later change is not this database.
        yield* Effect.gen(function* () {
          const db = yield* SqlClient.SqlClient;
          yield* db`UPDATE kin_chats SET change_seq = change_seq + 1
            WHERE chat_id = ${company.chats.anaChat.chatId}`;
        }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: config.dbPath })));
        assert.include(yield* run({ apply: true, backup }), "isn't a copy");
        assert.strictEqual(yield* live(messages), full);
        NodeFS.rmSync(NodePath.join(backup, "userdata", "statev2.sqlite"));
        yield* Effect.gen(function* () {
          const db = yield* SqlClient.SqlClient;
          yield* db`VACUUM INTO ${NodePath.join(backup, "userdata", "statev2.sqlite")}`;
        }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: config.dbPath })));

        const done = yield* runClearAllChats({
          dbPath: config.dbPath,
          attachmentsDir: config.attachmentsDir,
          serverRuntimeStatePath: config.serverRuntimeStatePath,
          org: Option.none(),
          apply: true,
          backup: Option.some(backup),
        });
        assert.isFalse(done.empty);
        assert.strictEqual(yield* live(messages), 0);
        const applied = (yield* TestConsole.logLines).join("\n");
        assert.include(applied, "Backup checked:");
        assert.include(applied, "integrity check: ok");
        assert.isTrue(NodeFS.existsSync(NodePath.join(backup, "userdata", "statev2.sqlite")));
        // Run again: nothing to clear, so no backup is asked for.
        const again = yield* runClearAllChats({
          dbPath: config.dbPath,
          attachmentsDir: config.attachmentsDir,
          serverRuntimeStatePath: config.serverRuntimeStatePath,
          org: Option.none(),
          apply: true,
          backup: Option.none(),
        });
        assert.isTrue(again.empty);
        assert.strictEqual(
          (yield* TestConsole.logLines).at(-1),
          "Nothing to clear in Invented Traders: every chat is already empty.",
        );
      }).pipe(Effect.provide(Layer.merge(layer, TestConsole.layer))),
  );
});
