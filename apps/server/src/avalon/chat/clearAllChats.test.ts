// oxlint-disable effecttsgo/node-builtin-import -- the fixture writes uploads and backups on disk.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import { assert, describe, it } from "@effect/vitest";
import {
  AuthSessionId,
  AuthStandardClientScopes,
  CommandId,
  EnvironmentId,
  AvalonAgentId,
  AvalonChatId,
  AvalonMemberId,
  AvalonMessageId,
  AvalonPersonId,
  MessageId,
  ProviderInstanceId,
  ThreadId,
  STORED_ID,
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
import * as EffectWorker from "../../orchestration-v2/EffectWorker.ts";
import * as Orchestrator from "../../orchestration-v2/Orchestrator.ts";
import * as ProcessRunner from "../../processRunner.ts";
import * as DocumentText from "../../provider/DocumentText.ts";
import * as ServerOwnership from "../../serverOwnership.ts";
import { pairSession } from "../auth/ProofKeySessions.testkit.ts";
import { managedRoots, runClearAllChats } from "../cli/chatsCommand.ts";
import * as AvalonEventQueue from "../lead/AvalonEventQueue.ts";
import * as Bills from "../bills/bills.ts";
import * as SpaceRecords from "../spaceEngine/service/SpaceRecords.ts";
import * as AvalonRecords from "../work/AvalonRecords.ts";
import { chatColumns, knownChatColumn, runClearInTransaction } from "./clearAllChats.ts";
import { CARD_POINTERS, MESSAGE_POINTERS } from "./clearedRefs.ts";
import { fileHolder } from "./keptFiles.ts";
import * as Hub from "./AvalonChatHub.ts";
import * as Repository from "./AvalonChatRepository.ts";
import * as Service from "./AvalonChatService.ts";
import * as AttachmentStore from "./AvalonAttachmentStore.ts";
import * as Identity from "./AvalonIdentity.ts";
import * as RefreshHub from "./AvalonRefreshHub.ts";
import { applySweep, planSweep } from "./sweepFiles.ts";
import { environment } from "./TaskCard.testkit.ts";
import { authorityLayer, startAgentWakeup, startWakeupRun } from "./WakeupAuthority.testkit.ts";

const repositories = Layer.provideMerge(Repository.layer, authorityLayer);
const dependencies = Layer.provideMerge(Layer.merge(Hub.layer, RefreshHub.layer), repositories);
const layer = Layer.provideMerge(
  Service.layer,
  Layer.provideMerge(
    AttachmentStore.layer.pipe(
      Layer.provideMerge(DocumentText.layer),
      Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "t3-avalon-clear-all-" })),
      Layer.provideMerge(NodeServices.layer),
    ),
    dependencies,
  ),
).pipe(
  Layer.provideMerge(environment),
  Layer.provideMerge(ProcessRunner.layer),
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
);
const identityLayer = Identity.AvalonIdentity.layer.pipe(
  Layer.provide(
    Layer.succeed(Identity.AvalonIdentityConfig, {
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
const ana = AvalonAgentId.make("ana");
const ben = AvalonAgentId.make("ben");
const anaThread = ThreadId.make(`${STORED_ID.prefix}owner-chat:ana-1`);
const benThread = ThreadId.make(`${STORED_ID.prefix}owner-chat:ben-1`);
const codingThread = ThreadId.make("owner-coding-thread");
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

/** Inserts a row, filling each required column the test doesn't care about. */
const row = Effect.fn("test.row")(function* (
  table: string,
  values: Readonly<Record<string, string | number | null>>,
) {
  const sql = yield* SqlClient.SqlClient;
  const columns = yield* sql<{ name: string; type: string; notnull: number; dflt: unknown }>`
    SELECT name, type, "notnull", dflt_value AS dflt FROM pragma_table_info(${table})`;
  const filled: Record<string, string | number | null> = { ...values };
  for (const column of columns)
    if (column.notnull === 1 && column.dflt === null && !(column.name in filled))
      filled[column.name] = /INT/i.test(column.type) ? 0 : "x";
  yield* sql`INSERT INTO ${sql(table)} ${sql.insert(filled)}`.pipe(
    Effect.tapError(() => Effect.logError(`seeding ${table}`)),
  );
});

/**
 * Pointer columns: a column named for a chat, message, card or file holds that row's id. Mail
 * message ids and a few NOT NULL history ids are not pointers into chats; each says why.
 */
const NOT_CHAT_POINTERS: Record<string, string> = {
  "avalon_arrivals.message_id": "a mail message id",
  "avalon_bill_mail.message_id": "a mail message id",
  "avalon_bill_sender_mail.message_id": "a mail message id",
  "avalon_bill_reads.message_id":
    "NOT NULL history: the message a bill came in; bills.ts finds it by join and does without",
  "avalon_bill_reads.widget_id":
    "NOT NULL history: always bills:<batch>; bills.ts looks the card up and stops when it is gone",
  "avalon_recommendations.widget_id":
    "NOT NULL history of retired recommendations; nothing reads it",
  "avalon_kept_files.attachment_id": "the kept names of files, checked by the text walk below",
  "avalon_file_changes.chat_id":
    "kept as written: Files' record of where a change was made; nothing reads it",
  "avalon_kept_file_readers.chat_id":
    "the chat a kept file opened through, kept as it was when a deleted group still stood",
  "avalon_connection_asks.chat_id":
    "NOT NULL history: a decided send keeps the chat it was asked in; nothing opens it through this",
};
const targetOf = (column: string) =>
  /(^|_)chat_id$/.test(column)
    ? "chat"
    : /(^|_)message_id$/.test(column)
      ? "message"
      : /(^|_)(widget_id|card_id)$/.test(column)
        ? "card"
        : /(attachment_id|preview_id)$/.test(column)
          ? "file"
          : undefined;

/**
 * Every kept row naming a chat, message, card or stored file that no longer exists, by column;
 * and every kept text naming a chat file whose bytes are gone, in any column of any Avalon table.
 */
const danglingPointers = Effect.fn("test.danglingPointers")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const store = yield* AttachmentStore.AvalonAttachmentStore;
  const tables = yield* sql<{ name: string }>`SELECT name FROM sqlite_schema
    WHERE type = 'table' AND name LIKE 'avalon_%' ORDER BY name`;
  const found: Array<string> = [];
  const walked: Array<string> = [];
  for (const { name } of tables) {
    const columns = yield* sql<{ name: string; type: string }>`SELECT name, type
      FROM pragma_table_info(${name})`;
    for (const column of columns) {
      const key = `${name}.${column.name}`;
      const target = targetOf(column.name);
      if (target !== undefined && NOT_CHAT_POINTERS[key] === undefined) {
        walked.push(key);
        const values = yield* sql<{ id: string }>`SELECT DISTINCT ${sql(column.name)} AS id
          FROM ${sql(name)} WHERE ${sql(column.name)} IS NOT NULL`;
        for (const { id } of values) {
          const exists =
            target === "chat"
              ? (yield* sql`SELECT 1 FROM avalon_chats WHERE chat_id = ${id}`).length > 0
              : target === "message"
                ? (yield* sql`SELECT 1 FROM avalon_messages WHERE message_id = ${id}`).length > 0
                : target === "card"
                  ? (yield* sql`SELECT 1 FROM avalon_widgets WHERE widget_id = ${id}`).length > 0
                  : (yield* store.stored([id])).length > 0;
          if (!exists) found.push(`${key} = ${id}`);
        }
      }
      if (/INT|REAL/i.test(column.type)) continue;
      const texts = yield* sql<{ text: string }>`SELECT CAST(${sql(column.name)} AS TEXT) AS text
        FROM ${sql(name)} WHERE ${sql(column.name)} LIKE ${`%${STORED_ID.attachmentDash}%`}`;
      for (const { text } of texts)
        for (const id of text.match(
          new RegExp(String.raw`${STORED_ID.attachmentDash}[0-9a-f-]{36}-png`, "g"),
        ) ?? [])
          if ((yield* store.stored([id])).length === 0) found.push(`${key} names ${id}`);
    }
  }
  // Work still queued never answers a chat that is gone.
  const queued = yield* sql<{ id: string; chatId: string }>`SELECT event_id AS id,
      json_extract(json, '$.chatId') AS "chatId" FROM avalon_events
    WHERE state IN ('queued', 'claimed') AND json_extract(json, '$.chatId') IS NOT NULL`;
  for (const event of queued)
    if ((yield* sql`SELECT 1 FROM avalon_chats WHERE chat_id = ${event.chatId}`).length === 0)
      found.push(`avalon_events ${event.id} answers ${event.chatId}`);
  return { found, walked };
});

/** Every row of every Avalon table, for comparing what an operation left alone. */
const everything = Effect.fn("test.everything")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const tables = yield* sql<{ name: string }>`SELECT name FROM sqlite_schema
    WHERE type = 'table' AND name LIKE 'avalon_%' ORDER BY name`;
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

/** Every row of every table that isn't Avalon's: T3's own, which the clear never writes. */
const t3Tables = Effect.fn("test.t3Tables")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const tables = yield* sql<{ name: string }>`SELECT name FROM sqlite_schema
    WHERE type = 'table' AND name NOT LIKE 'avalon_%' AND name NOT LIKE 'sqlite_%'
      AND sql NOT LIKE 'CREATE VIRTUAL%' ORDER BY name`;
  const all: Record<string, ReadonlyArray<Record<string, unknown>>> = {};
  for (const { name } of tables)
    all[name] = yield* sql<Record<string, unknown>>`SELECT * FROM ${sql(name)}`;
  return all;
});

/** A company with every kind of chat, and the business those chats produced. */
const seedCompany = Effect.fn("test.seedCompany")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const repo = yield* Repository.AvalonChatRepository;
  const service = yield* Service.AvalonChatService;
  const identity = yield* Identity.AvalonIdentity.pipe(Effect.provide(identityLayer));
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
    yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level_since, models_json,
        worker_projects_json, owner_chat_id, thread_id)
      VALUES (${agentId}, ${orgId}, ${name}, 0, '{}', '[]', ${chat.chatId}, ${thread})`;
    yield* identity.registerAgentThread({ orgId, agentId, threadId: thread });
  }

  // The owner and Ana: words, a reaction, a bill, a receipt kept on an expense, a doc's photo.
  const asked = yield* service.send(owner, {
    chatId: anaChat.chatId,
    body: "Draft the invoice for Invented Client",
    clientMessageId: "o1",
  });
  const anaRun = yield* startAgentWakeup({
    orgId,
    agentId: ana,
    threadId: anaThread,
    message: asked,
  });
  // The owner's own coding thread lives in the same T3 tables and must not be touched.
  yield* startWakeupRun(codingThread, "coding-run");
  const anaSpeaks = yield* identity.resolveAgent(callerFor(anaThread));
  const reply = yield* service.send(anaSpeaks, {
    chatId: anaChat.chatId,
    clientMessageId: "a1",
    body: "Drafted. Shall I mail it?",
    intent: "question",
  });
  yield* service.react(owner, { messageId: reply.messageId, emoji: "👍", on: true });
  const sendWith = (chatId: AvalonChatId, who: typeof owner, id: string, name: string) =>
    Effect.gen(function* () {
      const message = yield* service.send(who, {
        chatId,
        body: `Here is ${name}`,
        clientMessageId: id,
        attachments: [yield* uploadPhoto(name)],
        uploader: TEST_UPLOAD_OWNER,
      });
      return { message, id: message.attachments![0]!.id };
    });
  const bill = yield* sendWith(anaChat.chatId, owner, "bill", "bill.png");
  const reading = yield* sendWith(anaChat.chatId, owner, "reading", "second-bill.png");
  const receipt = yield* sendWith(anaChat.chatId, owner, "receipt", "receipt.png");
  const docPhoto = yield* sendWith(anaChat.chatId, owner, "doc", "chart.png");
  const statement = yield* sendWith(benChat.chatId, owner, "statement", "statement.png");
  const copyPhoto = yield* sendWith(benChat.chatId, owner, "copy", "restored.png");
  const avatar = yield* sendWith(benChat.chatId, owner, "avatar", "me.png");
  const logo = yield* sendWith(benChat.chatId, owner, "logo", "logo.png");
  const picture = yield* sendWith(benChat.chatId, owner, "picture", "picture.png");
  // Handed to Ana's conversation below and named by nothing else: it goes with the chat.
  const talkedOnly = yield* sendWith(anaChat.chatId, owner, "sketch", "sketch.png");
  const card = (chatId: AvalonChatId, widgetId: string, type: string, closed: boolean) =>
    Effect.gen(function* () {
      const posted = yield* service.notice({
        audience: "chat",
        orgId,
        chatId,
        messageId: AvalonMessageId.make(`card-${widgetId}`),
        body: `Card ${widgetId}`,
      });
      yield* sql`INSERT INTO avalon_widgets (widget_id, org_id, chat_id, message_id, widget_class, type,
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
    messageId: AvalonMessageId.make("ben-notice"),
    body: "A decision waits on you",
    waitingFor: owner.personId,
  });
  const event = (
    eventId: string,
    agentId: AvalonAgentId,
    tag: string,
    json: Record<string, unknown>,
    state = "queued",
  ) =>
    sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json, received_at,
        queued_at, state)
      VALUES (${eventId}, ${orgId}, ${agentId}, ${tag}, 'P1', ${JSON.stringify({ _tag: tag, ...json })},
        ${at}, ${at}, ${state})`;
  yield* event("ben-queued", ben, "chat.message", {
    chatId: benChat.chatId,
    messageId: toBen.messageId,
  });
  yield* sql`INSERT INTO avalon_questions (question_id, org_id, agent_id, person_id, chat_id, kind,
      widget_id, question, safe, asked_at, due_at, act_at, state, message_id)
    VALUES ('q-1', ${orgId}, ${ben}, ${owner.personId}, ${benChat.chatId}, 'choice', 'w-question',
      'Which account pays the invented bill?', 1, ${at}, ${at + 86_400_000}, ${at + 86_400_000},
      'open', ${questionMessage})`;
  yield* event("question-due", ben, "deferral.due", {
    subject: { type: "question", questionId: "q-1" },
  });
  yield* event("reminder-due", ana, "deferral.due", {
    subject: { type: "reminder", itemId: "memory-1" },
    chatId: anaChat.chatId,
  });
  yield* sql`INSERT INTO avalon_held_posts (hold_id, org_id, chat_id, person_id, kind, body, audience,
      held_at, deliver_at)
    VALUES ('held-1', ${orgId}, ${benChat.chatId}, ${owner.personId}, 'reply',
      'Held until morning', 'owner', ${at}, ${at + 3_600_000})`;

  // A teammate, a group a mail rule posts to, another group and a task's chat.
  const tara = { ...owner, personId: AvalonPersonId.make("tara") };
  yield* repo.insertPerson({
    ...tara,
    handle: "tara",
    displayName: "Tara",
    githubLogin: null,
    createdAt: timestamp,
  });
  const uma = { ...owner, personId: AvalonPersonId.make("uma") };
  yield* repo.insertPerson({
    ...uma,
    handle: "uma",
    displayName: "Uma",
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
        chatId: AvalonChatId.make(chatId),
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
          memberId: AvalonMemberId.make(`${chatId}:${id}`),
          principal:
            kindOf === "person"
              ? { _tag: "person", personId: AvalonPersonId.make(id) }
              : { _tag: "agent", agentId: AvalonAgentId.make(id) },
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
  const routed = yield* makeChat("invoices-group", "team_group", { title: "Invoices" }, [
    ["person", owner.personId],
    ["agent", ana],
  ]);
  const group = yield* makeChat("launch", "team_group", { title: "Launch plans" }, [
    ["person", owner.personId],
    ["person", "tara"],
    ["agent", ana],
  ]);
  const taskChat = yield* makeChat("task-chat", "team_group", { title: "Fix the gate" }, [
    ["person", owner.personId],
    ["person", "tara"],
  ]);
  const chatOnly = yield* sendWith(taraChat.chatId, tara, "t1", "snapshot.png");
  const groupPhoto = yield* sendWith(group.chatId, owner, "g1", "launch-photo.png");
  const poster = yield* sendWith(group.chatId, owner, "g2", "poster.png");
  const commentPhoto = yield* sendWith(taskChat.chatId, tara, "t3", "gate.png");
  // Kept files from the task's chat, which goes, and from Tara's chat, which stays.
  const taskFile = yield* sendWith(taskChat.chatId, tara, "t5", "gate-receipt.png");
  const taraKept = yield* sendWith(taraChat.chatId, tara, "t6", "fuel.png");
  yield* service.send(tara, {
    chatId: group.chatId,
    body: "Launch on Friday?",
    clientMessageId: "t2",
  });
  yield* service.send(owner, {
    chatId: routed.chatId,
    body: "Invoices go here",
    clientMessageId: "o5",
  });
  yield* service.send(tara, { chatId: taskChat.chatId, body: "Gate fixed", clientMessageId: "t4" });
  // Text that names a group only keeps it where the row will still post there: a reminder, an
  // open ping and a GitHub delivery still to run do; a handled event, a stopped ping and a
  // finished tidy-up run's positions only remember it.
  yield* event(
    "github-task",
    ana,
    "github",
    { deliveryId: "d-1", chatId: taskChat.chatId },
    "done",
  );
  const standup = yield* makeChat("standup", "team_group", { title: "Standup" }, [
    ["person", owner.personId],
    ["agent", ana],
  ]);
  yield* service.send(owner, {
    chatId: standup.chatId,
    body: "Notes at nine",
    clientMessageId: "s1",
  });
  yield* event("standup-reminder", ana, "deferral.due", {
    subject: { type: "reminder", itemId: "memory-2" },
    chatId: standup.chatId,
  });
  const releaseChat = yield* makeChat("release-task", "team_group", { title: "Ship it" }, [
    ["person", owner.personId],
    ["agent", ana],
  ]);
  yield* service.send(owner, {
    chatId: releaseChat.chatId,
    body: "Release on Friday",
    clientMessageId: "r1",
  });
  yield* event("github-release", ana, "github", {
    deliveryId: "d-2",
    chatId: releaseChat.chatId,
  });
  const ping = (person: string, itemId: string, chatId: string, stoppedAt: number | null) =>
    sql`INSERT INTO avalon_ping_items (org_id, person, item_id, request_json, stopped_at)
      VALUES (${orgId}, ${person}, ${itemId}, ${JSON.stringify({ orgId, person, itemId, chatId })},
        ${stoppedAt})`;
  yield* ping("tara", "memory-3", group.chatId, at);
  yield* ping(owner.personId, "memory-4", standup.chatId, null);
  const marks = JSON.stringify({
    chats: { [group.chatId]: 3, [taskChat.chatId]: 2, [standup.chatId]: 1 },
    docs: {},
  });
  yield* sql`INSERT INTO avalon_dream_runs (org_id, owner_date, dream_id, full, status, branch, head,
      material_from, material_until, material_from_seqs, material_until_seqs, started_at, ended_at)
    VALUES (${orgId}, '2026-01-04', 'dream-1', 0, 'succeeded', 'dream/1', 'abc', 0, ${at},
      ${marks}, ${marks}, ${at}, ${at})`;
  // Two people's own chat stays, emptied.
  const pair = yield* makeChat(
    "owner-tara",
    "team_group",
    { teamId: `people:${[owner.personId, "tara"].toSorted().join(":")}` },
    [
      ["person", owner.personId],
      ["person", "tara"],
    ],
  );
  yield* service.send(tara, { chatId: pair.chatId, body: "Just us", clientMessageId: "p1" });

  // The business those chats produced.
  for (const [registerId, prefix] of [
    ["test-clients", "TCL"],
    ["test-deals", "TDE"],
    ["test-tasks", "TTA"],
    ["test-bills", "TBI"],
    ["test-invoices", "TIN"],
    ["work", "WK"],
  ] as const)
    yield* sql`INSERT OR IGNORE INTO avalon_registers (org_id, register_id, name, key_prefix, created_at)
      VALUES (${orgId}, ${registerId}, ${registerId}, ${prefix}, ${at})`;
  const record = (
    recordId: string,
    registerId: string,
    title: string,
    extra: {
      readonly amount?: number;
      readonly sourceMessage?: string;
      readonly fields?: Record<string, unknown>;
    } = {},
  ) =>
    sql`INSERT INTO avalon_records (org_id, record_id, register_id, key, title, owner_kind, owner_id,
        amount_minor, currency, source_chat_id, source_message_id, created_by_kind, created_by_id,
        origin_key, created_at, updated_at, fields_json)
      VALUES (${orgId}, ${recordId}, ${registerId}, ${recordId.toUpperCase()}, ${title}, 'person',
        ${owner.personId}, ${extra.amount ?? null}, ${extra.amount === undefined ? null : "USD"},
        ${extra.sourceMessage === undefined ? null : anaChat.chatId}, ${extra.sourceMessage ?? null},
        'person', ${owner.personId}, ${`test:${recordId}`}, ${at}, ${at},
        ${JSON.stringify(extra.fields ?? {})})`;
  yield* record("client-1", "test-clients", "Invented Client");
  yield* record("deal-1", "test-deals", "Invented deal", { amount: 500_000 });
  yield* record("task-1", "test-tasks", "Fix the gate");
  yield* record("task-2", "work", "Paint the gate");
  yield* record("project-1", "work", "Gate project");
  // Tara's own task: she sees it, and its chat, while it is hers.
  yield* record("task-3", "work", "Fix the gate");
  yield* sql`UPDATE avalon_records SET owner_id = 'tara' WHERE record_id = 'task-3'`;
  yield* sql`UPDATE avalon_chats SET task_record_id = 'task-3' WHERE chat_id = ${taskChat.chatId}`;
  yield* sql`UPDATE avalon_chats SET task_record_id = 'task-2' WHERE chat_id = ${releaseChat.chatId}`;
  yield* record("bill-1", "test-bills", "Power bill", {
    amount: 12_000,
    sourceMessage: bill.message.messageId,
    fields: { receipt: [bill.id] },
  });
  yield* record("expense-gate", "test-bills", "Gate parts", {
    amount: 3_000,
    fields: { receipt: [taskFile.id, taraKept.id] },
  });
  yield* record("expense-1", "test-bills", "Taxi", {
    amount: 2_000,
    fields: { receipt: [receipt.id], note: "airport" },
  });
  yield* record("invoice-1", "test-invoices", "Invoice for Invented Client", { amount: 90_000 });
  yield* row("avalon_docs", {
    org_id: orgId,
    record_id: "doc-1",
    key: "DOC-1",
    title: "Quarterly report",
    owner_kind: "person",
    owner_id: owner.personId,
    created_by_kind: "person",
    created_by_id: owner.personId,
    origin_key: "test:doc-1",
    created_at: at,
    updated_at: at,
  });
  yield* sql`INSERT INTO avalon_record_payments (org_id, payment_id, record_id, amount_minor, currency,
      paid_on, origin_key, created_at, created_by_kind, created_by_id)
    VALUES (${orgId}, 'pay-1', 'invoice-1', 90000, 'USD', '2026-01-04', 'card:w-pay', ${at},
      'person', ${owner.personId})`;
  yield* sql`INSERT INTO avalon_chat_pins (pin_id, org_id, chat_id, record_id, pinned_by_person_id, pinned_at)
    VALUES ('pin-1', ${orgId}, ${anaChat.chatId}, 'deal-1', ${owner.personId}, ${at})`;
  const billRead = (sha: string, file: typeof bill, state: string, eventId: string | null) =>
    sql`INSERT INTO avalon_bill_reads (org_id, sha256, attachment_id, chat_id, message_id, name,
        file_type, mime_type, size_bytes, batch_id, position, agent_id, card_chat_id, widget_id,
        added_by_person_id, added_at, state, record_id, event_id)
      VALUES (${orgId}, ${sha}, ${file.id}, ${anaChat.chatId}, ${file.message.messageId},
        'bill.png', 'image', 'image/png', ${PHOTO_BYTES.byteLength}, 'batch-1', 0, ${ana},
        ${anaChat.chatId}, 'bills:batch-1', ${owner.personId}, ${at}, ${state},
        ${state === "read" ? "bill-1" : null}, ${eventId})`;
  yield* billRead("sha-bill", bill, "read", null);
  yield* billRead("sha-reading", reading, "reading", "bills-read");
  yield* event("bills-read", ana, "bills.read", {
    chatId: anaChat.chatId,
    batchId: "batch-1",
    bills: ["sha-reading"],
  });
  yield* sql`INSERT INTO avalon_doc_files (org_id, record_id, attachment_id, mime_type, created_at)
    VALUES (${orgId}, 'doc-1', ${docPhoto.id}, 'image/png', ${at})`;
  yield* sql`INSERT INTO avalon_connections (org_id, connection_id, preset, label, kind, url_host, auth,
      reach, state, created_at, updated_at)
    VALUES (${orgId}, 'mail-1', 'google', 'Mail', 'builtin', 'mail.invalid', 'oauth', 'closed',
      'active', ${at}, ${at})`;
  const draft = (subject: string, body: string) =>
    JSON.stringify({
      _tag: "email",
      to: ["client@invented.invalid"],
      cc: [],
      subject,
      body,
      threadId: null,
      inReplyTo: null,
      references: null,
      quoted: "Earlier mail quoted from the chat",
      attachments: [],
    });
  yield* sql`INSERT INTO avalon_connection_asks (org_id, ask_id, connection_id, tool_name, pin_digest,
      payload_json, agent_id, wakeup_id, chat_id, widget_id, state, proposed_at, owes_card)
    VALUES (${orgId}, 'ask-send', 'mail-1', 'send_mail', 'digest',
      ${draft("Invoice for Invented Client", "Drafted from the chat")}, ${ana}, ${anaRun},
      ${anaChat.chatId}, 'w-send', 'open', ${at}, 1)`;
  // A send decided in the launch group long ago: history, which keeps no group.
  yield* sql`INSERT INTO avalon_connection_asks (org_id, ask_id, connection_id, tool_name, pin_digest,
      payload_json, agent_id, wakeup_id, chat_id, state, proposed_at, decided_at, owes_card)
    VALUES (${orgId}, 'ask-sent', 'mail-1', 'send_mail', 'digest',
      ${draft("Launch date", "Sent and kept")}, ${ana}, ${anaRun}, ${group.chatId}, 'sent', ${at},
      ${at}, 0)`;
  yield* sql`INSERT INTO avalon_operations (org_id, op_id, at, operation, mark, actor_kind, actor_id, via,
      target, status)
    VALUES (${orgId}, 'ask-send', ${at}, 'send_mail', 'send', 'agent', ${ana}, 'mcp',
      'client@invented.invalid', 'held')`;
  yield* sql`INSERT INTO avalon_schedules (task_id, org_id, schedule_id, agent_id, chat_id, source_event,
      said_by, audience, content_sha256, inbox_thread_id, created_at, updated_at)
    VALUES ('sched-1', ${orgId}, 'weekly', ${ana}, ${anaChat.chatId}, 'src', ${owner.personId},
      'owner_only', 'sha', 'inbox', ${at}, ${at})`;
  yield* sql`INSERT INTO avalon_scheduled_tasks (org_id, item_id, chat_id, state, paused, recorded_at, updated_at)
    VALUES (${orgId}, 'weekly-digest', ${anaChat.chatId}, 'active', 0, ${timestamp}, 0)`;

  // Every other place a business row keeps a chat's file or names its cards and messages.
  yield* row("avalon_mail_rules", {
    org_id: orgId,
    rule_id: "rule-1",
    connection_id: "mail-1",
    agent_id: ana,
    chat_id: routed.chatId,
    state: "on",
    monthly_cap: 10,
    what: "Invoices from vendors",
    created_at: at,
    updated_at: at,
  });
  yield* row("avalon_bank_statements", {
    org_id: orgId,
    statement_id: "stmt-1",
    attachment_id: statement.id,
    file_name: "statement.png",
    chat_id: benChat.chatId,
    agent_id: ben,
    status: "read",
    review_widget_id: "w-question",
    password_widget_id: "w-pay",
    created_at: at,
  });
  yield* row("avalon_bill_senders", {
    org_id: orgId,
    address: "bills@invented.invalid",
    state: "candidate",
    widget_id: "w-pay",
    created_at: at,
  });
  for (const [id, decided] of [
    ["lp-decided", at],
    ["lp-open", null],
  ] as const) {
    yield* card(anaChat.chatId, `w-${id}`, "choice", decided !== null);
    yield* row("avalon_list_proposals", {
      org_id: orgId,
      proposal_id: id,
      agent_id: ana,
      chat_id: anaChat.chatId,
      register_id: `reg-${id}`,
      extends_existing: 0,
      definition_json: "{}",
      chat_seq: 1,
      proposed_at: at,
      defined_at: decided,
      widget_id: `w-${id}`,
    });
  }
  for (const [id, state] of [
    ["rp-made", "made"],
    ["rp-open", "open"],
  ] as const) {
    yield* card(benChat.chatId, `w-${id}`, "choice", state === "made");
    yield* row("avalon_receipt_proposals", {
      org_id: orgId,
      proposal_id: id,
      agent_id: ben,
      chat_id: benChat.chatId,
      request_json: "{}",
      snapshot_json: "{}",
      proposed_at: at,
      state,
      widget_id: `w-${id}`,
    });
  }
  for (const [id, applied] of [
    ["pc-applied", at],
    ["pc-open", null],
  ] as const) {
    yield* card(benChat.chatId, `w-${id}`, "choice", applied !== null);
    yield* row("avalon_profile_changes", {
      org_id: orgId,
      change_id: id,
      agent_id: ben,
      patch_json: "{}",
      base_rev: 1,
      proposed_at: at,
      applied_at: applied,
      widget_id: `w-${id}`,
    });
  }
  for (const [id, state] of [
    ["pr-posted", "posted"],
    ["pr-open", "open"],
  ] as const) {
    yield* card(anaChat.chatId, `w-${id}`, "choice", state === "posted");
    yield* row("avalon_pr_review_posts", {
      org_id: orgId,
      post_id: id,
      agent_id: ana,
      repo: "invented/repo",
      number: 1,
      review_json: "{}",
      state,
      proposed_at: at,
      widget_id: `w-${id}`,
    });
  }
  yield* row("avalon_social_posts", {
    org_id: orgId,
    post_id: "post-1",
    kind: "post",
    caption: "We launch on Friday",
    at_ms: at + 86_400_000,
    state: "scheduled",
    agent_id: ana,
    card_id: "w-send",
    media_json: JSON.stringify({
      attachmentId: groupPhoto.id,
      mimeType: "image/png",
      name: "launch-photo.png",
      bytes: PHOTO_BYTES.byteLength,
    }),
    created_at: at,
    updated_at: at,
  });
  yield* row("avalon_workers", {
    org_id: orgId,
    worker_id: "worker-retired",
    agent_id: ana,
    wakeup_id: anaRun,
    thread_id: "worker-thread",
    kind: "build",
    status: "retired",
    chat_id: taskChat.chatId,
    started_at: at,
  });
  yield* row("avalon_worker_attempts", {
    org_id: orgId,
    worker_id: "worker-1",
    agent_id: ana,
    started_at: at,
    ready_card_id: "w-send",
  });
  yield* row("avalon_doc_versions", {
    org_id: orgId,
    record_id: "doc-1",
    version: 1,
    title: "Quarterly report",
    kind: "created",
    summary: "First draft",
    operations_json: "[]",
    actor_kind: "agent",
    via: "mcp",
    origin_key: "doc-1:1",
    created_at: at,
    answered_message_id: reply.messageId,
  });
  yield* row("avalon_doc_jobs", {
    org_id: orgId,
    worker_id: "job-1",
    agent_id: ana,
    mode: "document",
    sensitive: 0,
    audience: "owner_only",
    created_at: at,
    answered_message_id: reply.messageId,
  });
  yield* row("avalon_key_pushes", {
    org_id: orgId,
    thumbprint: "thumb",
    change: "added",
    body: "A coding agent key was added.",
    owed_at: at,
    message_id: asked.messageId,
  });
  yield* row("avalon_picture_images", {
    org_id: orgId,
    record_id: "doc-1",
    version: 1,
    attachment_id: picture.id,
  });
  // A picture made in the launch group and not shared with Docs: its image opens for whom the
  // reply it was posted on does.
  yield* row("avalon_docs", {
    org_id: orgId,
    record_id: "picture-1",
    key: "D-POSTER",
    title: "Launch poster",
    owner_kind: "person",
    owner_id: owner.personId,
    created_by_kind: "person",
    created_by_id: owner.personId,
    origin_key: "picture:launch-poster",
    created_at: at,
    updated_at: at,
    team_shared: 0,
  });
  yield* row("avalon_doc_versions", {
    org_id: orgId,
    record_id: "picture-1",
    version: 1,
    title: "Launch poster",
    kind: "created",
    summary: "A poster",
    operations_json: "[]",
    actor_kind: "agent",
    via: "mcp",
    origin_key: "picture-1:1",
    created_at: at,
    audience: "shared",
    file_attachment_id: poster.id,
  });
  yield* row("avalon_picture_images", {
    org_id: orgId,
    record_id: "picture-1",
    version: 1,
    attachment_id: poster.id,
  });
  yield* row("avalon_file_copies", {
    org_id: orgId,
    sha256: "sha-copy",
    attachment_id: copyPhoto.id,
    bytes: PHOTO_BYTES.byteLength,
    made_at: at,
  });
  yield* sql`UPDATE avalon_people SET avatar_attachment_id = ${avatar.id}
    WHERE person_id = ${owner.personId}`;
  yield* row("avalon_company_profile", {
    org_id: orgId,
    // A new company with no country yet: Ana's write refused in the release chat waits on it.
    profile_json: JSON.stringify({
      logo: { attachmentId: logo.id },
      countryPending: true,
      countryWaiting: [{ agentId: ana, chatId: releaseChat.chatId, wakeupId: anaRun }],
    }),
    rev: 1,
    updated_at: at,
    updated_by_kind: "person",
    updated_by_id: owner.personId,
  });
  // Task discussion from before task chats goes; a project's note and a deal's note stay.
  for (const [commentId, recordId, body] of [
    ["c-task", "task-2", "Paint it green"],
    ["pnote_1", "project-1", "The gate project's note"],
    ["c-deal", "deal-1", "They asked for net 30"],
  ] as const)
    yield* row("avalon_record_comments", {
      org_id: orgId,
      comment_id: commentId,
      record_id: recordId,
      seq: 1,
      author_kind: "person",
      author_id: owner.personId,
      body,
      request_hash: commentId,
      created_at: at,
    });
  yield* row("avalon_record_comment_files", {
    org_id: orgId,
    attachment_id: commentPhoto.id,
    comment_id: "c-task",
  });
  yield* row("avalon_gate_hits", {
    at,
    rule: "outside",
    attempted: "chat_send",
    place: "chat",
    org_id: orgId,
    chat_id: anaChat.chatId,
    detail: "Draft the invoice for Invented Client",
  });
  yield* row("avalon_shadow_entries", {
    entry_id: "shadow-1",
    org_id: orgId,
    agent_id: ana,
    wakeup_id: anaRun,
    level: "L0",
    unlocks_level: "L1",
    tool: "chat_send",
    input_json: '{"body":"Drafted. Shall I mail it?"}',
    would_target: "owner",
    created_at: at,
  });

  yield* sql`INSERT INTO avalon_session_seen (org_id, agent_id, thread_id, chat_id, wakeup_id,
      provider_thread_id, native_session_id, transcript_path, snapshot_json)
    VALUES (${orgId}, ${ana}, ${anaThread}, ${anaChat.chatId}, ${anaRun}, 'provider-thread',
      'native-session', '/invented/transcript.jsonl', '{}')`;
  // A bills turn hands the bill's photo, and a sketch, to Ana's T3 conversation, which keeps
  // naming them.
  yield* (yield* Orchestrator.OrchestratorV2).dispatch({
    type: "message.dispatch",
    commandId: CommandId.make("dispatch:bills-turn"),
    threadId: anaThread,
    messageId: MessageId.make(`${STORED_ID.wakeupMsg}bills-turn`),
    text: "Read B1",
    attachments: [
      {
        type: "image",
        id: bill.id,
        name: "B1.png",
        mimeType: "image/png",
        sizeBytes: PHOTO_BYTES.byteLength,
      },
      {
        type: "image",
        id: talkedOnly.id,
        name: "sketch.png",
        mimeType: "image/png",
        sizeBytes: PHOTO_BYTES.byteLength,
      },
    ],
    dispatchMode: { type: "start_immediately" },
    createdBy: "system",
    creationSource: "server",
  });
  return {
    orgId,
    owner,
    tara,
    uma,
    identity,
    chats: {
      anaChat,
      benChat,
      taraChat,
      routed,
      group,
      taskChat,
      standup,
      releaseChat,
      pair,
    },
    files: {
      bill: bill.id,
      reading: reading.id,
      receipt: receipt.id,
      docPhoto: docPhoto.id,
      statement: statement.id,
      copyPhoto: copyPhoto.id,
      avatar: avatar.id,
      logo: logo.id,
      picture: picture.id,
      groupPhoto: groupPhoto.id,
      poster: poster.id,
      chatOnly: chatOnly.id,
      talkedOnly: talkedOnly.id,
      commentPhoto: commentPhoto.id,
      taskFile: taskFile.id,
      taraKept: taraKept.id,
    },
  };
});

/** T3's tables outside its agent conversations, whose text still keeps a file the sweep finds. */
const T3_TABLES_THAT_NAME_FILES: ReadonlyArray<string> = [
  "agent_feedback",
  "auth_connect_devices",
  "auth_pairing_links",
  "auth_sessions",
  "effect_sql_migrations",
  "home_widgets",
  "issue_tracker_accounts",
  "issue_tracker_bindings",
  "layout_command_approvals",
  "mcp_app_model_context",
  "peer_environment_links",
  "pending_settle_scripts",
  "projection_projects",
  "projection_thread_messages",
  "projection_thread_pull_requests",
  "projection_thread_sessions",
  "projection_threads",
  "provider_auto_update_releases",
  "provider_session_runtime",
  "pull_request_files_viewed",
  "pull_request_review_guides",
  "scheduled_task_webhook_deliveries",
  "scheduled_task_webhook_pending",
  "scheduled_task_webhook_relay_deliveries",
  "scheduled_task_webhook_replay_keys",
  "scheduled_tasks",
  "task_folders",
  "workflow_hooks",
  "workflow_mail",
  "workflow_marks",
  "workflow_opened_run_receipts",
  "workflow_pool_places",
  "workflow_run_references",
  "workflow_run_result_previews",
  "workflow_runs",
  "workflow_signals",
  "workflow_steps",
  "workflow_store",
  "workflow_triggers",
  "workflow_waits",
];

/** Tables the clear writes; every other Avalon table must read exactly as before. */
const WRITTEN = new Set([
  "avalon_chats",
  "avalon_chat_members",
  "avalon_read_state",
  "avalon_chat_levels",
  "avalon_messages",
  "avalon_widgets",
  "avalon_reactions",
  "avalon_chat_pins",
  "avalon_message_attachments",
  "avalon_message_names",
  "avalon_floor_grants",
  "avalon_floor_runs",
  "avalon_floor_notices",
  "avalon_turn_figures",
  "avalon_questions",
  "avalon_held_posts",
  "avalon_session_seen",
  "avalon_push_about",
  "avalon_push_sent",
  "avalon_records",
  "avalon_connection_asks",
  "avalon_operations",
  "avalon_wakeups",
  "avalon_events",
  "avalon_agent_threads",
  "avalon_leads",
  "avalon_waiting",
  "avalon_bill_reads",
  "avalon_kept_files",
  "avalon_kept_file_readers",
  "avalon_workers",
  "avalon_gate_hits",
  "avalon_shadow_entries",
  "avalon_record_comments",
  "avalon_record_comment_files",
  "avalon_mail_rules",
  "avalon_github_repo_prefs",
  ...CARD_POINTERS.map((one) => one.table),
  ...MESSAGE_POINTERS.map((one) => one.table),
]);

describe("clearing every chat in a company", () => {
  it.effect(
    "empties every chat for good and leaves money, bills, documents, records and settings as they were",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const service = yield* Service.AvalonChatService;
        const store = yield* AttachmentStore.AvalonAttachmentStore;
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const config = yield* ServerConfig.ServerConfig;
        const company = yield* seedCompany();
        const { orgId, owner, tara, uma, chats, files } = company;
        const people = [owner, tara, uma];
        const opens = Effect.fn("test.opens")(function* () {
          const all: Record<string, ReadonlyArray<boolean>> = {};
          for (const id of Object.values(files))
            all[id] = yield* Effect.forEach(people, (person) =>
              service.attachmentReadable(person, id),
            );
          return all;
        });
        const opensBefore = yield* opens();
        const held = new Map<string, { lastSeq: number; changeSeq: number }>();
        for (const chat of Object.values(chats)) {
          const [one] = yield* sql<{ lastSeq: number; changeSeq: number }>`SELECT
              last_seq AS "lastSeq", change_seq AS "changeSeq" FROM avalon_chats
            WHERE chat_id = ${chat.chatId}`;
          held.set(chat.chatId, one!);
        }
        yield* sql`INSERT INTO avalon_github_repo_prefs
            (org_id, repo, notify_mode, notify_chat_id, updated_at)
          VALUES (${orgId}, 'team/app', 'chat', ${chats.routed.chatId}, 0),
            (${orgId}, 'team/other', 'check_in', ${chats.group.chatId}, 0)`;
        const before = yield* everything();
        const t3Before = yield* t3Tables();
        const coding = yield* orchestrator.getThreadProjection(codingThread);

        const done = yield* runClearInTransaction(orgId, () => Effect.void);
        const sweep = yield* planSweep(config.attachmentsDir);
        yield* applySweep(sweep, {
          present: () => Effect.succeed(true),
          same: () => Effect.succeed(true),
        });
        assert.isFalse(done.empty);
        assert.strictEqual(done.sending, 0);
        assert.deepStrictEqual(done.changed, {
          "sends cancelled": 1,
          "waiting items closed": 1,
          // Ben's message, the question's and the bills' events, and the message Ana's running
          // turn had claimed (put back, then dropped). The GitHub delivery still runs.
          "queued events dropped": 4,
          "running turns stopped": 1,
          "bills to read again": 1,
          "agent conversations ended": 2,
          "agents' last conversation forgotten": 2,
          "block details blanked": 1,
        });
        // Only rows that post there keep a group; history names a deleted one, or stops naming it.
        assert.strictEqual(done.groupsDeleted, 2);
        assert.deepStrictEqual(done.groupsKept, [
          {
            chatId: "invoices-group",
            title: "Invoices",
            namedBy: ["avalon_github_repo_prefs.notify_chat_id", "avalon_mail_rules.chat_id"],
          },
          {
            chatId: "release-task",
            title: "Ship it",
            namedBy: ["avalon_company_profile.profile_json (text)", "avalon_events.json (text)"],
          },
          {
            chatId: "standup",
            title: "Standup",
            namedBy: ["avalon_events.json (text)", "avalon_ping_items.request_json (text)"],
          },
        ]);
        assert.deepStrictEqual(done.groupPointersLeft, {
          "avalon_connection_asks.chat_id": 1,
          "avalon_dream_runs.material_from_seqs (text)": 2,
          "avalon_dream_runs.material_until_seqs (text)": 2,
          "avalon_events.json (text)": 1,
          "avalon_ping_items.request_json (text)": 1,
        });
        assert.deepStrictEqual(
          yield* sql`SELECT chat_id AS "chatId" FROM avalon_workers WHERE worker_id = 'worker-retired'`,
          [{ chatId: null }],
        );
        assert.strictEqual(done.oldAgentConversations, 2);
        const after = yield* everything();
        // The sweep after the commit forgets what was kept of the files it removed.
        const swept = new Set(["avalon_kept_files", "avalon_kept_file_readers"]);
        for (const table of done.tables.filter(
          (one) => one.table.startsWith("avalon_") && !swept.has(one.table),
        ))
          assert.strictEqual(
            table.before - table.after,
            before[table.table]!.length - after[table.table]!.length,
            table.table,
          );

        // Every chat that stays reads empty, for the owner and a teammate; old cursors reset.
        for (const [who, chatId] of [
          [owner, chats.anaChat.chatId],
          [owner, chats.benChat.chatId],
          [owner, chats.routed.chatId],
          [tara, chats.taraChat.chatId],
        ] as const) {
          const last = held.get(chatId)!;
          assert.deepStrictEqual(
            yield* service.history(who, { chatId, beforeSeq: last.lastSeq + 1, limit: 50 }),
            { messages: [], widgets: [], hasMore: false, reactions: [] },
            chatId,
          );
          const caughtUp = yield* service
            .subscribe(who, { chatId, afterSeq: last.lastSeq, afterChangeSeq: last.changeSeq })
            .pipe(Stream.take(1), Stream.runHead, Effect.map(Option.getOrThrow));
          assert.deepInclude(caughtUp, { _tag: "reset", cleared: true, lastSeq: last.lastSeq });
        }
        // Groups go with their names and members; one a mail rule posts to stays, empty.
        assert.deepStrictEqual(
          after.avalon_chats!.map((one) => one.chat_id).toSorted(),
          [
            chats.anaChat,
            chats.benChat,
            chats.taraChat,
            chats.routed,
            chats.standup,
            chats.releaseChat,
            chats.pair,
          ]
            .map((chat) => chat.chatId)
            .toSorted(),
        );
        for (const gone of [chats.group.chatId, chats.taskChat.chatId])
          assert.isTrue(
            (yield* service
              .history(owner, { chatId: gone, beforeSeq: 100, limit: 50 })
              .pipe(Effect.flip)) !== undefined,
          );
        assert.isFalse(
          after.avalon_chat_members!.some((one) => one.chat_id === chats.group.chatId),
        );
        // Two people's own chat stays with both of them, empty, and still reads.
        assert.deepStrictEqual(
          yield* sql`SELECT member_id AS id FROM avalon_chat_members
            WHERE chat_id = ${chats.pair.chatId} AND left_at IS NULL ORDER BY member_id`,
          [{ id: `owner-tara:${owner.personId}` }, { id: "owner-tara:tara" }],
        );
        assert.deepStrictEqual(
          (yield* service.history(tara, { chatId: chats.pair.chatId, beforeSeq: 100, limit: 50 }))
            .messages,
          [],
        );

        // Business reads exactly as before: every table the clear doesn't write is unchanged.
        for (const table of Object.keys(before))
          if (!WRITTEN.has(table)) assert.deepStrictEqual(after[table], before[table], table);
        assert.deepStrictEqual(
          after.avalon_records!.map((one) => ({
            ...one,
            source_message_id: null,
            source_chat_id: null,
          })),
          before.avalon_records!.map((one) => ({
            ...one,
            source_message_id: null,
            source_chat_id: null,
          })),
        );
        assert.deepStrictEqual(after.avalon_mail_rules, before.avalon_mail_rules);
        assert.deepStrictEqual(
          after.avalon_github_repo_prefs,
          before.avalon_github_repo_prefs!.map((row) =>
            row.notify_mode === "chat" ? row : { ...row, notify_chat_id: null },
          ),
        );
        // Decided proposals stay without their card; undecided ones went with it.
        for (const [table, key, kept] of [
          ["avalon_list_proposals", "proposal_id", ["lp-decided"]],
          ["avalon_receipt_proposals", "proposal_id", ["rp-made"]],
          ["avalon_profile_changes", "change_id", ["pc-applied"]],
          ["avalon_pr_review_posts", "post_id", ["pr-posted"]],
        ] as const)
          assert.deepStrictEqual(
            after[table]!.map((one) => one[key]),
            [...kept],
            table,
          );
        // Task discussion went; a project's note and a deal's note stay.
        assert.deepStrictEqual(
          after.avalon_record_comments!.map((one) => one.comment_id),
          ["pnote_1", "c-deal"],
        );
        assert.deepStrictEqual(after.avalon_shadow_entries, []);
        assert.deepStrictEqual(
          after.avalon_gate_hits!.map((one) => [one.rule, one.detail]),
          [["outside", null]],
        );

        // Nothing is sent or recorded as paid; the read bill can be read again. The cancelled
        // send keeps who it was to and loses what the agent drafted; a sent one stays whole.
        assert.deepStrictEqual(
          yield* sql`SELECT ask_id AS id, state, json_extract(payload_json, '$.to') AS "to",
              json_extract(payload_json, '$.subject') AS subject,
              json_extract(payload_json, '$.body') AS body,
              json_extract(payload_json, '$.quoted') AS quoted
            FROM avalon_connection_asks ORDER BY ask_id`,
          [
            {
              id: "ask-send",
              state: "stale",
              to: '["client@invented.invalid"]',
              subject: "",
              body: "",
              quoted: null,
            },
            {
              id: "ask-sent",
              state: "sent",
              to: '["client@invented.invalid"]',
              subject: "Launch date",
              body: "Sent and kept",
              quoted: "Earlier mail quoted from the chat",
            },
          ],
        );
        assert.deepStrictEqual(
          yield* sql`SELECT status FROM avalon_operations WHERE op_id = 'ask-send'`,
          [{ status: "refused" }],
        );
        assert.deepStrictEqual(after.avalon_record_payments, before.avalon_record_payments);
        assert.deepStrictEqual(
          yield* sql`SELECT sha256, state FROM avalon_bill_reads ORDER BY sha256`,
          [
            { sha256: "sha-bill", state: "read" },
            { sha256: "sha-reading", state: "unreadable" },
          ],
        );
        // No work is left that answers what went; a reminder still runs.
        assert.deepStrictEqual(
          yield* sql`SELECT event_id AS id FROM avalon_events WHERE state IN ('queued', 'claimed')
            ORDER BY event_id`,
          [{ id: "github-release" }, { id: "reminder-due" }, { id: "standup-reminder" }],
        );
        assert.deepStrictEqual(
          yield* sql`SELECT COUNT(*) AS n FROM avalon_wakeups WHERE status = 'running'`,
          [{ n: 0 }],
        );

        // Files a row that stays names keep their bytes; the rest are gone. Each kept file
        // opens for exactly the people it opened for before, and no one else.
        const kept = [
          files.taskFile,
          files.taraKept,
          files.bill,
          files.reading,
          files.receipt,
          files.docPhoto,
          files.statement,
          files.copyPhoto,
          files.avatar,
          files.logo,
          files.picture,
          files.groupPhoto,
          files.poster,
        ];
        assert.lengthOf(yield* store.stored(kept), kept.length);
        assert.deepStrictEqual(
          yield* store.stored([files.chatOnly, files.commentPhoto, files.talkedOnly]),
          [],
        );
        assert.deepStrictEqual(
          sweep.remove.map((one) => one.id).toSorted(),
          [files.chatOnly, files.commentPhoto, files.talkedOnly].toSorted(),
        );
        // Ana's old conversation names the sketch and the bill: that alone keeps neither, and
        // the bill stays because its read does.
        assert.strictEqual(sweep.onlyOldConversations, 1);
        assert.isUndefined(sweep.namedBy["orchestration_v2_projection_messages.payload_json"]);
        assert.deepStrictEqual(
          yield* sql`SELECT attachment_id FROM avalon_kept_files WHERE attachment_id IN
            ${sql.in([files.talkedOnly, files.bill])}`,
          [{ attachment_id: files.bill }],
        );
        assert.deepStrictEqual(
          yield* sql`SELECT COUNT(*) AS n FROM avalon_kept_file_readers
            WHERE attachment_id = ${files.talkedOnly}`,
          [{ n: 0 }],
        );
        const opensAfter = yield* opens();
        for (const id of kept) assert.deepStrictEqual(opensAfter[id], opensBefore[id], id);
        // Owner, Tara, Uma: the group's photo for its members, chat files for their chat.
        assert.deepStrictEqual(opensAfter[files.groupPhoto], [true, true, false]);
        // A picture not shared with Docs, made in the group: Tara still opens it as she read it
        // there, and only while the picture's own rule lets her (a label takes it away).
        assert.deepStrictEqual(opensBefore[files.poster], [true, true, false]);
        assert.deepStrictEqual(opensAfter[files.poster], [true, true, false]);
        yield* sql`UPDATE avalon_docs SET sensitive = 1 WHERE record_id = 'picture-1'`;
        assert.isFalse(yield* service.attachmentReadable(tara, files.poster));
        assert.isTrue(yield* service.attachmentReadable(owner, files.poster));
        yield* sql`UPDATE avalon_docs SET sensitive = 0 WHERE record_id = 'picture-1'`;
        assert.deepStrictEqual(opensAfter[files.receipt], [true, false, false]);
        assert.deepStrictEqual(opensAfter[files.avatar], [true, true, true]);
        assert.deepStrictEqual(opensAfter[files.chatOnly], [false, false, false]);
        assert.deepStrictEqual(opensBefore[files.talkedOnly], [true, false, false]);
        assert.deepStrictEqual(opensAfter[files.talkedOnly], [false, false, false]);
        // Removed from the team, Tara opens none of it, as she couldn't open the group then.
        yield* sql`UPDATE avalon_people SET removed_at = ${at} WHERE person_id = ${tara.personId}`;
        assert.isFalse(yield* service.attachmentReadable(tara, files.groupPhoto));
        yield* sql`UPDATE avalon_people SET removed_at = NULL WHERE person_id = ${tara.personId}`;
        // Tara opened the task chat's file through the task; once the task is out of her
        // sight she can't, though its chat is gone. Owner level still sees every task.
        assert.isTrue(yield* service.attachmentReadable(tara, files.taskFile));
        yield* sql`UPDATE avalon_records SET owner_id = ${owner.personId} WHERE record_id = 'task-3'`;
        assert.isFalse(yield* service.attachmentReadable(tara, files.taskFile));
        assert.isTrue(yield* service.attachmentReadable(owner, files.taskFile));
        yield* sql`UPDATE avalon_records SET owner_id = 'tara' WHERE record_id = 'task-3'`;
        // Leaving her chat and joining again, she reads from the new join on (`recordJoin`).
        assert.isTrue(yield* service.attachmentReadable(tara, files.taraKept));
        const [rejoined] = yield* sql<{ joinedSeq: number | null }>`SELECT joined_seq AS "joinedSeq"
          FROM avalon_chat_members WHERE chat_id = ${chats.taraChat.chatId} AND person_id = 'tara'`;
        yield* sql`UPDATE avalon_chat_members SET joined_seq = (SELECT last_seq + 1 FROM avalon_chats
            WHERE chat_id = ${chats.taraChat.chatId})
          WHERE chat_id = ${chats.taraChat.chatId} AND person_id = 'tara'`;
        assert.isFalse(yield* service.attachmentReadable(tara, files.taraKept));
        yield* sql`UPDATE avalon_chat_members SET joined_seq = ${rejoined!.joinedSeq}
          WHERE chat_id = ${chats.taraChat.chatId} AND person_id = 'tara'`;
        assert.deepStrictEqual(
          yield* sql`SELECT attachment_id AS id, name FROM avalon_kept_files
            WHERE attachment_id = ${files.receipt}`,
          [{ id: files.receipt, name: "receipt.png" }],
        );

        // T3's tables are not touched: the agents' old conversations stay as they were, and
        // T3's own cleanups, run as a server start runs them, leave the bill's photo.
        assert.deepStrictEqual(yield* t3Tables(), t3Before);
        const codingAfter = yield* orchestrator.getThreadProjection(codingThread);
        assert.deepStrictEqual(codingAfter.messages, coding.messages);
        assert.isNull((yield* orchestrator.getThreadProjection(anaThread)).thread.deletedAt);
        assert.deepStrictEqual(
          yield* sql`SELECT COUNT(*) AS n FROM orchestration_v2_projection_messages
            WHERE thread_id = ${anaThread} AND payload_json LIKE ${`%${files.bill}%`}
              AND payload_json LIKE ${`%${files.talkedOnly}%`}`,
          [{ n: 1 }],
        );
        // Ana's old thread still opens; the sketch it names is a missing file, not an error.
        const anaOld = yield* orchestrator.getThreadProjection(anaThread);
        assert.isTrue(
          anaOld.messages.some((one) =>
            (one.attachments ?? []).some((file) => file.id === files.talkedOnly),
          ),
        );
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        yield* worker.runRecoveryOnce;
        yield* worker.drain();
        assert.lengthOf(yield* store.stored([files.bill]), 1);
        assert.isTrue(yield* service.attachmentReadable(owner, files.bill));

        // Nothing points at what went.
        assert.deepStrictEqual(yield* sql`PRAGMA foreign_key_check`, []);
        assert.deepStrictEqual(yield* sql`PRAGMA integrity_check`, [{ integrity_check: "ok" }]);
        const pointers = yield* danglingPointers();
        assert.deepStrictEqual(pointers.found, []);
        for (const one of [...CARD_POINTERS, ...MESSAGE_POINTERS])
          assert.include(pointers.walked, `${one.table}.${one.column}`);

        // A second run finds nothing and changes nothing.
        const again = yield* runClearInTransaction(orgId, () => Effect.void);
        assert.isTrue(again.empty);
        assert.deepStrictEqual(yield* everything(), after);
        assert.deepStrictEqual((yield* planSweep(config.attachmentsDir)).remove, []);

        // A deleted group's id left in a NOT NULL history column opens nothing: not its words,
        // not a send, and a bill read there long ago is not read into it again.
        const dead = chats.group.chatId;
        assert.deepStrictEqual(
          yield* sql`SELECT ask_id AS id FROM avalon_connection_asks WHERE chat_id = ${dead}`,
          [{ id: "ask-sent" }],
        );
        yield* sql`UPDATE avalon_bill_reads SET chat_id = ${dead}, card_chat_id = ${dead}
          WHERE sha256 = 'sha-bill'`;
        for (const person of [owner, tara]) {
          yield* service
            .history(person, { chatId: dead, beforeSeq: 100, limit: 50 })
            .pipe(Effect.flip);
          yield* service
            .send(person, {
              chatId: dead,
              body: "Anyone?",
              clientMessageId: `dead-${person.personId}`,
            })
            .pipe(Effect.flip);
        }
        const readAgain = Bills.readAgain([owner], { orgId, sha256: "sha-bill" }).pipe(
          Effect.provideService(Identity.AvalonIdentity, company.identity),
          Effect.provide(
            Layer.merge(
              Layer.provideMerge(AvalonRecords.layer, AvalonEventQueue.layer),
              SpaceRecords.layer,
            ),
          ),
        );
        assert.deepStrictEqual(yield* readAgain, { queued: 0 });
        assert.deepStrictEqual(
          yield* sql`SELECT COUNT(*) AS n FROM avalon_events WHERE json_extract(json, '$.chatId') = ${dead}`,
          [{ n: 0 }],
        );
        assert.deepStrictEqual(
          yield* sql`SELECT chat_id FROM avalon_chats WHERE chat_id = ${dead}`,
          [],
        );
        yield* sql`UPDATE avalon_bill_reads SET chat_id = ${chats.anaChat.chatId},
            card_chat_id = ${chats.anaChat.chatId}
          WHERE sha256 = 'sha-bill'`;
        assert.deepStrictEqual(yield* everything(), after);

        // Ana wakes in her owner chat on a new conversation, and the chat reads normally.
        const freshThread = ThreadId.make(`${STORED_ID.prefix}owner-chat:ana-2`);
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
    "techlead round three: after the clear, a chat-only picture opens by Files' rule for who read it, and nobody new",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const service = yield* Service.AvalonChatService;
        const { orgId, owner, tara, uma, chats } = yield* seedCompany();
        // A picture made in Tara's task chat, never shared with the team: its image is on the
        // reply there, its version's file stands apart from any message.
        const sketch = yield* service.send(owner, {
          chatId: chats.taskChat.chatId,
          body: "Here is the sketch",
          clientMessageId: "sketch",
          attachments: [yield* uploadPhoto("sketch.png")],
          uploader: TEST_UPLOAD_OWNER,
        });
        const image = sketch.attachments![0]!.id;
        const versionFile = `${STORED_ID.attachmentDash}5ce7c401-0000-4000-8000-000000000f11-png`;
        yield* row("avalon_docs", {
          org_id: orgId,
          record_id: "picture-2",
          key: "D-SKETCH",
          title: "Gate sketch",
          owner_kind: "person",
          owner_id: owner.personId,
          created_by_kind: "agent",
          origin_key: "picture:gate-sketch",
          created_at: at,
          updated_at: at,
          team_shared: 0,
          sensitive: 0,
        });
        yield* row("avalon_doc_versions", {
          org_id: orgId,
          record_id: "picture-2",
          version: 1,
          title: "Gate sketch",
          kind: "created",
          summary: "A sketch",
          operations_json: "[]",
          actor_kind: "agent",
          via: "mcp",
          origin_key: "picture-2:1",
          created_at: at,
          audience: "shared",
          file_attachment_id: versionFile,
        });
        yield* row("avalon_picture_images", {
          org_id: orgId,
          record_id: "picture-2",
          version: 1,
          attachment_id: image,
        });
        const opens = (person: typeof owner) =>
          Effect.forEach([image, versionFile], (id) => service.attachmentReadable(person, id));
        // Tara read it in her task's chat; Uma was never in it.
        assert.deepStrictEqual(yield* opens(tara), [true, true]);
        assert.deepStrictEqual(yield* opens(uma), [false, false]);

        yield* runClearInTransaction(orgId, () => Effect.void);
        assert.lengthOf(
          yield* sql`SELECT 1 FROM avalon_message_attachments WHERE attachment_id = ${image}`,
          0,
        );
        // Tara still opens the picture and its file, as the reader she was; Uma still can't
        // (the route answers her not found), and the owner level as ever.
        assert.deepStrictEqual(yield* opens(tara), [true, true]);
        assert.deepStrictEqual(yield* opens(uma), [false, false]);
        assert.deepStrictEqual(yield* opens(owner), [true, true]);
        // The task out of her sight: its chat is out of her sight, and so is the picture.
        yield* sql`UPDATE avalon_records SET owner_id = ${owner.personId} WHERE record_id = 'task-3'`;
        assert.deepStrictEqual(yield* opens(tara), [false, false]);
        yield* sql`UPDATE avalon_records SET owner_id = 'tara' WHERE record_id = 'task-3'`;
        assert.deepStrictEqual(yield* opens(tara), [true, true]);
        // Off the team: nothing.
        yield* sql`UPDATE avalon_people SET removed_at = ${at} WHERE person_id = ${tara.personId}`;
        assert.deepStrictEqual(yield* opens(tara), [false, false]);
        yield* sql`UPDATE avalon_people SET removed_at = NULL WHERE person_id = ${tara.personId}`;
        // A label of the owner's takes it from her, as the picture's own rule says.
        yield* sql`UPDATE avalon_docs SET sensitive = 1 WHERE record_id = 'picture-2'`;
        assert.deepStrictEqual(yield* opens(tara), [false, false]);
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "knows every column that names a chat, so a new one can't empty a group it posts to",
    () =>
      Effect.gen(function* () {
        const unknown = (yield* chatColumns())
          .map((one) => `${one.table}.${one.column}`)
          .filter((at) => !knownChatColumn(at));
        assert.deepStrictEqual(unknown, []);
      }).pipe(Effect.provide(layer)),
  );

  it.effect("counts no T3 table as naming a file unless it is listed here", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const tables = yield* sql<{ name: string }>`SELECT name FROM sqlite_schema
        WHERE type = 'table' AND name NOT LIKE 'avalon\\_%' ESCAPE '\\' AND name NOT LIKE 'sqlite_%'
        ORDER BY name`;
      // A new T3 table holding agents' words would keep the files they name: class it first.
      assert.deepStrictEqual(
        tables.flatMap(({ name }) => (fileHolder(name) === "holds" ? [name] : [])),
        T3_TABLES_THAT_NAME_FILES,
      );
      assert.strictEqual(fileHolder("orchestration_v2_projection_messages"), "old conversation");
      assert.strictEqual(fileHolder("orchestration_events"), "old conversation");
      assert.strictEqual(fileHolder("avalon_bill_reads"), "holds");
      assert.strictEqual(fileHolder("avalon_kept_files"), "never");
    }).pipe(Effect.provide(layer)),
  );

  it.effect("keeps the backup out of every temp folder the hourly clean empties", () =>
    Effect.gen(function* () {
      const roots = yield* managedRoots("/srv/avalon").pipe(
        Effect.provideService(HostProcess.HomeDirectory, "/home/avalon"),
        Effect.provideService(HostProcess.Environment, { TMPDIR: "/scratch/avalon" }),
      );
      assert.deepStrictEqual(
        roots.filter((root) => root.label.includes("temp folder")).map((root) => root.path),
        ["/tmp", "/home/avalon/.cache/avalon-tmp", "/scratch/avalon"],
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "keeps a file sent under a mixed-case id by one lowercase key, found whatever case asks for it",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const service = yield* Service.AvalonChatService;
        const config = yield* ServerConfig.ServerConfig;
        const company = yield* seedCompany();
        const { orgId, owner, files } = company;
        // The message holds the id in capitals; the expense that keeps it, in another case.
        const upper = files.receipt.toUpperCase();
        const onRecord = `Kin-Chat-${files.receipt.slice(STORED_ID.attachmentDash.length)}`;
        yield* sql`UPDATE avalon_message_attachments SET attachment_id = ${upper}
          WHERE attachment_id = ${files.receipt}`;
        yield* sql`UPDATE avalon_messages SET attachments_json = replace(attachments_json,
            ${files.receipt}, ${upper})
          WHERE attachments_json LIKE ${`%${files.receipt}%`}`;
        yield* sql`UPDATE avalon_records SET fields_json = replace(fields_json, ${files.receipt},
            ${onRecord})
          WHERE record_id = 'expense-1'`;

        yield* runClearInTransaction(orgId, () => Effect.void);
        const sweep = yield* planSweep(config.attachmentsDir);
        assert.notInclude(
          sweep.remove.map((one) => one.id),
          files.receipt,
        );
        yield* applySweep(sweep, {
          present: () => Effect.succeed(true),
          same: () => Effect.succeed(true),
        });

        assert.deepStrictEqual(
          yield* sql`SELECT attachment_id AS id, name FROM avalon_kept_files
            WHERE lower(attachment_id) = ${files.receipt}`,
          [{ id: files.receipt, name: "receipt.png" }],
        );
        assert.deepStrictEqual(
          yield* sql`SELECT DISTINCT attachment_id AS id FROM avalon_kept_file_readers
            WHERE lower(attachment_id) = ${files.receipt}`,
          [{ id: files.receipt }],
        );
        for (const id of [upper, onRecord, files.receipt])
          assert.isTrue(yield* service.attachmentReadable(owner, id), id);
        const detail = yield* Effect.gen(function* () {
          const records = yield* AvalonRecords.AvalonRecords;
          return yield* records.detail((yield* records.getById(orgId, "expense-1"))!);
        }).pipe(
          Effect.provideService(Identity.AvalonIdentity, company.identity),
          Effect.provide(Layer.provideMerge(AvalonRecords.layer, AvalonEventQueue.layer)),
        );
        assert.deepStrictEqual(detail.files, [
          { attachmentId: onRecord, name: "receipt.png", mimeType: "image/png" },
        ]);
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "as a host command: dry run on a copy beside the backup, refuses a managed or stale backup, finishes after a stop, and restores",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const config = yield* ServerConfig.ServerConfig;
        const company = yield* seedCompany();
        // The command works on the host's database file, as the server stopped left it.
        yield* sql`VACUUM INTO ${config.dbPath}`;
        const onFile = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
          effect.pipe(
            Effect.provide(Layer.fresh(NodeSqliteClient.layer({ filename: config.dbPath }))),
          );
        const count = (query: string) =>
          onFile(
            Effect.gen(function* () {
              const db = yield* SqlClient.SqlClient;
              return (yield* db.unsafe<{ n: number }>(query))[0]!.n;
            }),
          );
        const outside = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "avalon-clear-backup-"));
        const nightly = NodePath.join(outside, "nightly");
        NodeFS.mkdirSync(nightly);
        const backup = NodePath.join(outside, "avalon-clear-all-backup");
        const command = (options: {
          readonly apply: boolean;
          readonly backup?: string;
          readonly sweepFiles?: boolean;
        }) =>
          runClearAllChats({
            dbPath: config.dbPath,
            attachmentsDir: config.attachmentsDir,
            serverRuntimeStatePath: config.serverRuntimeStatePath,
            org: Option.none(),
            apply: options.apply,
            sweepFiles: options.sweepFiles ?? false,
            backup: options.backup ?? backup,
            managedRoots: [
              { label: "the state folder", path: config.baseDir },
              { label: "the nightly backup's folder (AVALON_BACKUP_DEST)", path: nightly },
            ],
          });
        const refusal = (options: {
          readonly apply: boolean;
          readonly backup?: string;
          readonly sweepFiles?: boolean;
        }) =>
          command(options).pipe(
            Effect.flip,
            Effect.map((error) => error.message),
          );
        const messages = "SELECT COUNT(*) AS n FROM avalon_messages";
        const full = yield* count(messages);
        assert.isAbove(full, 0);
        const chatOnly = NodePath.join(config.attachmentsDir, `${company.files.chatOnly}.png`);
        // Files keeps a restore copy as a hard link beside the file it copies.
        const restoreCopy = NodePath.join(config.attachmentsDir, `${company.files.copyPhoto}.png`);
        NodeFS.rmSync(restoreCopy);
        NodeFS.linkSync(
          NodePath.join(config.attachmentsDir, `${company.files.bill}.png`),
          restoreCopy,
        );
        const folder = () =>
          NodeFS.readdirSync(config.stateDir)
            .toSorted()
            .map((name) => {
              const info = NodeFS.lstatSync(NodePath.join(config.stateDir, name));
              return [name, info.isFile() ? info.size : -1, info.isFile() ? info.mtimeMs : 0];
            });

        // A running server holds the lock; one from before the lock left only its record.
        const whileRunning = yield* Effect.scoped(
          Effect.gen(function* () {
            yield* ServerOwnership.holdServerOwnershipLock(config.serverRuntimeStatePath);
            return yield* refusal({ apply: false });
          }),
        );
        assert.include(whileRunning, "server is running");
        NodeFS.rmSync(NodePath.join(config.stateDir, "server-owner.sqlite"), { force: true });
        NodeFS.writeFileSync(
          config.serverRuntimeStatePath,
          JSON.stringify({
            version: 1,
            pid: process.pid,
            host: "127.0.0.1",
            port: 3773,
            origin: "http://127.0.0.1:3773",
            startedAt: "2099-01-01T00:00:00.000Z",
          }),
        );
        assert.include(yield* refusal({ apply: false }), "server is running");
        NodeFS.rmSync(config.serverRuntimeStatePath);

        // The dry run reads the live files and writes none of them, nor the lock file; its copy
        // goes beside the backup and is gone when it ends.
        const untouched = folder();
        // A dry run stopped before it ended left its copy, with every chat; the next run removes it.
        const stopped = NodePath.join(outside, "avalon-clear-all-dry-run-stopped");
        NodeFS.mkdirSync(stopped);
        NodeFS.writeFileSync(NodePath.join(stopped, "avalon-clear-all-dry-run"), "");
        NodeFS.writeFileSync(NodePath.join(stopped, "statev2.sqlite"), "every chat");
        NodeFS.writeFileSync(NodePath.join(stopped, "statev2.sqlite-wal"), "");
        // Only a folder a dry run marked as its own, holding nothing else, is taken for one.
        const unmarked = NodePath.join(outside, "avalon-clear-all-dry-run-older-backup");
        NodeFS.mkdirSync(unmarked);
        NodeFS.writeFileSync(NodePath.join(unmarked, "statev2.sqlite"), "an older backup");
        const markedAndMore = NodePath.join(outside, "avalon-clear-all-dry-run-and-more");
        NodeFS.mkdirSync(markedAndMore);
        NodeFS.writeFileSync(NodePath.join(markedAndMore, "avalon-clear-all-dry-run"), "");
        NodeFS.writeFileSync(NodePath.join(markedAndMore, "notes.txt"), "kept by someone");
        const plan = yield* command({ apply: false });
        assert.deepStrictEqual(folder(), untouched);
        assert.deepStrictEqual(NodeFS.readdirSync(outside).toSorted(), [
          "avalon-clear-all-dry-run-and-more",
          "avalon-clear-all-dry-run-older-backup",
          "nightly",
        ]);
        assert.strictEqual(
          NodeFS.readFileSync(NodePath.join(unmarked, "statev2.sqlite"), "utf8"),
          "an older backup",
        );
        NodeFS.rmSync(unmarked, { recursive: true });
        NodeFS.rmSync(markedAndMore, { recursive: true });
        assert.isFalse(plan?.empty);
        assert.strictEqual(yield* count(messages), full);
        const printed = (yield* TestConsole.logLines).join("\n");
        assert.include(printed, `Removing a stopped dry run's copy of the database: ${stopped}`);
        assert.match(printed, /Copying the database \(.+\) into .+ for the dry run/);
        assert.include(printed, "Dry run: nothing was changed. Every chat in Invented Traders");
        assert.match(printed, /avalon_messages +\d+ would go +0 stay/);
        assert.match(printed, /avalon_record_payments +0 would go +1 stay/);
        assert.include(printed, "Files to delete: 3 (24 B), of 3 attachments that no row");
        assert.include(printed, "Of these, 1 only an agent's old conversation names");
        assert.include(printed, "those conversations stay on disk, their attachments don't");
        assert.include(printed, "named in avalon_records.fields_json: 4");
        assert.include(
          printed,
          "Kept empty: Invoices, because avalon_mail_rules.chat_id will post",
        );
        assert.include(
          printed,
          "Still naming a deleted group: 1 in avalon_connection_asks.chat_id",
        );
        assert.include(
          printed,
          "Kept empty: Standup, because avalon_events.json (text), avalon_ping_items.request_json (text) will post",
        );
        assert.include(
          printed,
          "Kept empty: Ship it, because avalon_company_profile.profile_json (text), avalon_events.json (text) will post",
        );
        assert.include(printed, "Not looked at: a reminder or routine an agent set on its own");
        assert.include(printed, "Still naming a deleted group: 1 in avalon_events.json (text)");
        assert.include(
          printed,
          "Still naming a deleted group: 1 in avalon_ping_items.request_json (text)",
        );
        assert.include(
          printed,
          "Still naming a deleted group: 2 in avalon_dream_runs.material_from_seqs (text)",
        );
        assert.include(printed, "Agents' old conversations: 2, left as they are");
        assert.include(printed, "transcripts in the providers' session folders, on disk");
        assert.include(printed, `No backup at ${backup} yet.`);
        assert.include(printed, `cp -a "${config.stateDir}" "${backup}/"`);

        // Mail already confirmed and going out holds the real run back.
        const writeBackup = (target: string) =>
          Effect.sync(() => {
            // A plain copy of the state folder, made with the server stopped, keeping the links
            // between its own files as GNU `cp -a` does.
            NodeFS.rmSync(target, { recursive: true, force: true });
            NodeFS.mkdirSync(target, { recursive: true });
            NodeFS.cpSync(config.stateDir, NodePath.join(target, "userdata"), { recursive: true });
            const first = new Map<number, string>();
            for (const name of NodeFS.readdirSync(config.attachmentsDir).toSorted()) {
              const info = NodeFS.statSync(NodePath.join(config.attachmentsDir, name));
              if (info.nlink < 2) continue;
              const copy = NodePath.join(target, "userdata", "attachments", name);
              const linked = first.get(info.ino);
              if (linked === undefined) first.set(info.ino, copy);
              else {
                NodeFS.rmSync(copy);
                NodeFS.linkSync(linked, copy);
              }
            }
          });
        yield* writeBackup(backup);
        yield* onFile(
          Effect.gen(function* () {
            const db = yield* SqlClient.SqlClient;
            yield* db`UPDATE avalon_connection_asks SET state = 'sending' WHERE ask_id = 'ask-send'`;
          }),
        );
        assert.include(yield* refusal({ apply: true }), "mail is still going out");
        yield* onFile(
          Effect.gen(function* () {
            const db = yield* SqlClient.SqlClient;
            yield* db`UPDATE avalon_connection_asks SET state = 'open' WHERE ask_id = 'ask-send'`;
          }),
        );

        // The backup must be a folder of its own: not in the state folder or the nightly one,
        // nor linking back into the live state; and a copy of the host as it is now.
        const inState = NodePath.join(config.stateDir, "backups", "copy");
        assert.include(yield* refusal({ apply: true, backup: inState }), "inside the state folder");
        const inNightly = NodePath.join(nightly, "avalon-2026-01-05");
        yield* writeBackup(inNightly);
        assert.include(
          yield* refusal({ apply: true, backup: inNightly }),
          "inside the nightly backup's folder",
        );
        const linked = NodePath.join(outside, "linked");
        NodeFS.mkdirSync(linked);
        NodeFS.symlinkSync(config.stateDir, NodePath.join(linked, "userdata"));
        assert.include(yield* refusal({ apply: true, backup: linked }), "inside the state folder");
        yield* onFile(
          Effect.gen(function* () {
            const db = yield* SqlClient.SqlClient;
            yield* db`UPDATE avalon_records SET title = 'Renamed' WHERE record_id = 'deal-1'`;
            yield* db`INSERT INTO avalon_record_payments (org_id, payment_id, record_id, amount_minor,
              currency, paid_on, origin_key, created_at, created_by_kind, created_by_id)
            VALUES (${company.orgId}, 'pay-2', 'invoice-1', 1, 'USD', '2026-01-05', 'late', 0,
              'person', ${company.owner.personId})`;
          }),
        );
        assert.include(yield* refusal({ apply: true }), "isn't a copy");
        yield* writeBackup(backup);
        NodeFS.rmSync(
          NodePath.join(backup, "userdata", "attachments", NodePath.basename(chatOnly)),
        );
        assert.include(yield* refusal({ apply: true }), "doesn't hold this host's attachments");
        assert.strictEqual(yield* count(messages), full);
        yield* writeBackup(backup);
        // Its restore copy and the file it copies are one file with two names, both inside it.
        assert.strictEqual(
          NodeFS.statSync(
            NodePath.join(backup, "userdata", "attachments", NodePath.basename(restoreCopy)),
          ).nlink,
          2,
        );
        assert.include(
          (yield* command({ apply: false }).pipe(Effect.andThen(TestConsole.logLines))).join("\n"),
          "matches this host as it is now",
        );
        // A backup named like a dry run's copy is the backup, never taken for a leftover.
        const namedLikeCopy = NodePath.join(outside, "avalon-clear-all-dry-run-mine");
        yield* writeBackup(namedLikeCopy);
        yield* command({ apply: false, backup: namedLikeCopy });
        assert.isTrue(
          NodeFS.existsSync(NodePath.join(namedLikeCopy, "userdata", "statev2.sqlite")),
        );
        NodeFS.rmSync(namedLikeCopy, { recursive: true });

        // A hard link is not a copy: the backup's database can't be the live one under another
        // name, nor have other names that may change it.
        const linkedDb = NodePath.join(outside, "hard-linked");
        NodeFS.mkdirSync(NodePath.join(linkedDb, "userdata"), { recursive: true });
        NodeFS.linkSync(config.dbPath, NodePath.join(linkedDb, "userdata", "statev2.sqlite"));
        assert.include(
          yield* refusal({ apply: true, backup: linkedDb }),
          "is the live database under another name (a hard link)",
        );
        NodeFS.rmSync(linkedDb, { recursive: true });
        const twin = NodePath.join(outside, "twin.sqlite");
        NodeFS.linkSync(NodePath.join(backup, "userdata", "statev2.sqlite"), twin);
        assert.include(yield* refusal({ apply: true }), "has other names on disk (hard links)");
        NodeFS.rmSync(twin);
        assert.strictEqual(yield* count(messages), full);

        // The one command, for real: backup checked, chats cleared, unnamed files swept, the
        // database compacted and checked.
        const attachments = () => NodeFS.readdirSync(config.attachmentsDir).toSorted();
        const filesBefore = attachments();
        const cleared = yield* command({ apply: true });
        assert.isFalse(cleared?.empty);
        const run = (yield* TestConsole.logLines).join("\n");
        assert.include(run, "Backup checked: ");
        assert.include(run, "Cleared. Every chat in Invented Traders");
        // What the dry run counted is what goes.
        assert.include(run, "Files to delete now: 3 (24 B)");
        assert.include(run, "Of these, 1 only an agent's old conversation names");
        assert.include(
          run,
          `Files kept because a row names them, or the file they belong to: ${filesBefore.length - 3} `,
        );
        assert.include(run, "Files deleted: 3.");
        assert.include(run, "integrity check: ok");
        assert.strictEqual(yield* count(messages), 0);
        assert.strictEqual(
          yield* count("SELECT COUNT(*) AS n FROM avalon_chats WHERE chat_id = 'launch'"),
          0,
        );
        assert.strictEqual(
          yield* count(
            "SELECT COUNT(*) AS n FROM avalon_chats WHERE chat_id IN ('invoices-group', 'standup', 'release-task', 'owner-tara')",
          ),
          4,
        );
        assert.strictEqual(yield* count("SELECT COUNT(*) AS n FROM avalon_kept_files"), 13);
        assert.lengthOf(attachments(), filesBefore.length - 3);
        assert.isFalse(NodeFS.existsSync(chatOnly));
        assert.deepStrictEqual(
          yield* onFile(
            Effect.gen(function* () {
              return yield* (yield* SqlClient.SqlClient)`PRAGMA integrity_check`;
            }),
          ),
          [{ integrity_check: "ok" }],
        );

        // Undo, as ops/avalon/host/restore.md says; then the same run meets a backup that isn't
        // a copy of a file it would delete.
        const restore = () => {
          for (const name of NodeFS.readdirSync(config.stateDir))
            NodeFS.rmSync(NodePath.join(config.stateDir, name), { recursive: true, force: true });
          NodeFS.cpSync(NodePath.join(backup, "userdata"), config.stateDir, { recursive: true });
        };
        restore();
        assert.strictEqual(yield* count(messages), full);
        assert.deepStrictEqual(attachments(), filesBefore);

        // Before anything commits, the backup must hold each attachment as a plain file of its
        // own at the same path and size, and each file the sweep would delete with the same bytes.
        const copyOfChatOnly = NodePath.join(
          backup,
          "userdata",
          "attachments",
          NodePath.basename(chatOnly),
        );
        const original = NodeFS.readFileSync(copyOfChatOnly);
        const elsewhere = NodePath.join(outside, "elsewhere.png");
        NodeFS.writeFileSync(elsewhere, original);
        const refusedBeforeCommit = (expected: string) =>
          Effect.gen(function* () {
            assert.include(yield* refusal({ apply: true }), expected);
            assert.strictEqual(yield* count(messages), full);
            assert.isTrue(NodeFS.existsSync(chatOnly));
          });
        const holds = "doesn't hold this host's attachments";
        const replaceCopy = (make: () => void) => {
          NodeFS.rmSync(copyOfChatOnly);
          make();
        };
        // The same name and size, other bytes.
        NodeFS.writeFileSync(copyOfChatOnly, Buffer.alloc(original.byteLength, 7));
        yield* refusedBeforeCommit(
          `Nothing was changed: the backup's copy of ${chatOnly} isn't the same file`,
        );
        // A link to a file elsewhere with the same bytes, a second name of one, or the live file.
        replaceCopy(() => NodeFS.symlinkSync(elsewhere, copyOfChatOnly));
        yield* refusedBeforeCommit(holds);
        replaceCopy(() => NodeFS.linkSync(elsewhere, copyOfChatOnly));
        yield* refusedBeforeCommit(holds);
        replaceCopy(() => NodeFS.linkSync(chatOnly, copyOfChatOnly));
        yield* refusedBeforeCommit(holds);
        replaceCopy(() => NodeFS.writeFileSync(copyOfChatOnly, original));

        // A stop right after the commit, and the backup changed since: the sweep checks each
        // file again right before deleting it, and stops at the first it can't vouch for.
        yield* runClearInTransaction(company.orgId, () => Effect.void).pipe(
          Effect.provide(
            Layer.fresh(Repository.layer).pipe(
              Layer.provideMerge(Layer.fresh(NodeSqliteClient.layer({ filename: config.dbPath }))),
            ),
          ),
        );
        assert.strictEqual(yield* count(messages), 0);
        NodeFS.writeFileSync(copyOfChatOnly, Buffer.alloc(original.byteLength, 7));
        const differs = yield* refusal({ apply: true, sweepFiles: true });
        assert.include(differs, `${NodePath.basename(chatOnly)} isn't the same file`);
        assert.include(differs, "so the sweep stopped before deleting it");
        assert.isTrue(NodeFS.existsSync(chatOnly));
        replaceCopy(() => NodeFS.symlinkSync(elsewhere, copyOfChatOnly));
        assert.include(
          yield* refusal({ apply: true, sweepFiles: true }),
          "lacks 1 of the files to delete",
        );
        assert.isTrue(NodeFS.existsSync(chatOnly));
        replaceCopy(() => NodeFS.writeFileSync(copyOfChatOnly, original));

        // A dry sweep shows what is left; the next run finds nothing to clear and finishes.
        yield* command({ apply: false, sweepFiles: true });
        assert.match((yield* TestConsole.logLines).join("\n"), /Files to delete: [123] \(/);
        const finished = yield* command({ apply: true });
        assert.isTrue(finished?.empty);
        const applied = (yield* TestConsole.logLines).join("\n");
        assert.include(
          applied,
          "Nothing to clear in Invented Traders: every chat is already empty.",
        );
        assert.include(applied, "integrity check: ok");
        assert.isFalse(NodeFS.existsSync(chatOnly));
        assert.lengthOf(attachments(), filesBefore.length - 3);
        assert.isFalse(
          NodeFS.existsSync(`${config.dbPath}-wal`) &&
            NodeFS.statSync(`${config.dbPath}-wal`).size > 0,
        );
        // Again: nothing left, and nothing asked of the backup it can't give.
        yield* command({ apply: true, sweepFiles: true });
        assert.include((yield* TestConsole.logLines).join("\n"), "Files deleted: 0.");

        // Restore again: the backup still holds every chat and file.
        restore();
        assert.strictEqual(yield* count(messages), full);
        assert.isTrue(NodeFS.existsSync(chatOnly));
        assert.strictEqual(
          yield* count(`SELECT COUNT(*) AS n FROM avalon_message_attachments
            WHERE attachment_id = '${company.files.chatOnly}'`),
          1,
        );
        NodeFS.rmSync(outside, { recursive: true, force: true });
      }).pipe(Effect.provide(Layer.merge(layer, TestConsole.layer))),
  );
});
