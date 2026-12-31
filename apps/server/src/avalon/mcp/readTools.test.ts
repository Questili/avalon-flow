import { pairSession } from "../auth/ProofKeySessions.testkit.ts";
import { avalonSecretsTest } from "../lead/layer.testkit.ts";
import { assert, it } from "@effect/vitest";
import { AuthStandardClientScopes } from "@t3tools/contracts/auth";
import { AvalonAgentId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import { AvalonWorkerId } from "@t3tools/contracts/avalonLead";
import { AuthSessionId, EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as McpSchema from "effect/ai/McpSchema";
import * as McpServer from "effect/ai/McpServer";
import * as Clock from "effect/Clock";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import * as Statement from "effect/sql/Statement";
import type * as Tracer from "effect/Tracer";

import { McpInvocationContext, type McpInvocationScope } from "../../mcp/McpInvocationContext.ts";
import * as McpHttpServer from "../../mcp/McpHttpServer.ts";
import { liveThreadShell } from "../../mcp/McpToolAccess.testkit.ts";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import { AvalonAttachmentStore } from "../chat/AvalonAttachmentStore.ts";
import { AvalonChatService } from "../chat/AvalonChatService.ts";
import { AvalonIdentity } from "../chat/AvalonIdentity.ts";
import { environment } from "../chat/TaskCard.testkit.ts";
import { authorityLayerWithDatabase, startAgentWakeup } from "../chat/WakeupAuthority.testkit.ts";
import * as Avalon from "../layer.ts";
import * as Handoff from "../lead/Handoff.ts";
import { LeadMemory } from "../lead/LeadMemory.ts";
import { handlers as leadHandlers } from "../lead/mcp/handlers.ts";
import { AvalonLeadToolkit } from "../lead/mcp/tools.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import * as AvalonPersistence from "../persistence/AvalonPersistence.ts";
import { handlers as pulseHandlers, AvalonPulseToolkit } from "../pulse/mcp.ts";
import * as SalesMcp from "../lead/mcp/webPageTool.ts";
import * as Docs from "../docs/docs.ts";
import { systemWho } from "../spaceEngine/service/chatRefs.ts";
import { SpaceRecords } from "../spaceEngine/service/SpaceRecords.ts";
import { handlers as docHandlers } from "../docs/mcp/docHandlers.ts";
import { AvalonDocsToolkit } from "../docs/mcp/docTools.ts";
import { handlers as companyHandlers, AvalonCompanyToolkit } from "../lead/mcp/companyTools.ts";
import { sensitiveShown, turnSensitive } from "../work/sensitiveReads.ts";
import { markOutside, outsideStamp, stampKey } from "../lead/OutsideContent.ts";
import { labelledReadByAgent, markLabelledRead } from "../lead/outsideLabels.ts";
import * as AvalonToolGate from "./AvalonToolGate.ts";
import * as AvalonBlocks from "../blocks/AvalonBlocks.ts";
import { registerLeadToolkit } from "./registerToolkit.ts";
import { AVALON_READ_TOOLS, onToolReader } from "./readTools.ts";
import { DOUBTS } from "../spaceEngine/feeds/mailReasons.ts";
import { ensureFeedTables } from "../spaceEngine/feeds/schema.ts";
import { WHY_READ_MEMBER } from "../agentReasons/agentRead.ts";

// Invented company: Ambermill, its owner Rhea and its Chief of staff.
const chief = AvalonAgentId.make("chief");
const threadId = ThreadId.make("chief-thread");
const providerInstanceId = ProviderInstanceId.make("codex");
const at = "2026-10-01T00:00:00.000Z";
const scope: McpInvocationScope = {
  environmentId: EnvironmentId.make("environment"),
  requestNamespace: "chief",
  issuedAt: 0,
  capabilities: new Set(),
  client: undefined,
  thread: { threadId, providerSessionId: "chief", providerInstanceId },
};
const client = McpSchema.McpServerClient.of({
  clientId: 1,
  clientCapabilities: {},
  clientInfo: { name: "test", version: "1" },
  protocolVersion: "2025-06-18",
  initializePayload: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "test", version: "1" },
  },
  getClient: Effect.die("unused"),
});

// A file database, so the reader pool runs as it does on a host: in memory there is one connection.
const database = AvalonPersistence.layer.pipe(
  Layer.provideMerge(makeMigratedSqliteLayer({ storage: "file" })),
);
const avalonServices = Layer.unwrap(
  Effect.gen(function* () {
    const services = Option.getOrThrow((yield* Avalon.AvalonServer).services);
    return Layer.mergeAll(
      Handoff.layer,
      // Memory lives in files; client_read's relationship notes come from it.
      Layer.mock(LeadMemory)({ search: () => Effect.succeed([]) }),
    ).pipe(Layer.provideMerge(Layer.succeedContext(services)));
  }),
);
const layer = Layer.mergeAll(
  McpHttpServer.toolkitRegistration(AvalonLeadToolkit, leadHandlers, { avalon: true }),
  McpHttpServer.toolkitRegistration(AvalonPulseToolkit, pulseHandlers, { avalon: true }),
  registerLeadToolkit(AvalonCompanyToolkit, companyHandlers),
  McpHttpServer.toolkitRegistration(AvalonDocsToolkit, docHandlers, { avalon: true }),
  SalesMcp.registration,
  AvalonToolGate.layer,
).pipe(
  Layer.provideMerge(McpHttpServer.layerInProcessMcpServer),
  Layer.provide(avalonServices),
  Layer.provideMerge(
    Layer.mock(ThreadManagement.ThreadManagementService)({
      getThreadShell: (id) => Effect.succeed({ ...liveThreadShell(id), providerInstanceId }),
    }),
  ),
  Layer.provideMerge(
    Avalon.layer.pipe(
      Layer.provide(avalonSecretsTest),
      Layer.provide(Layer.mock(AvalonAttachmentStore)({})),
      Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ AVALON_ENABLED: true }))),
      Layer.provideMerge(environment),
    ),
  ),
  Layer.provideMerge(authorityLayerWithDatabase(database)),
  Layer.provideMerge(avalonSecretsTest),
);

/** Where each statement ran: its own acquisition, or the transaction's it ran in. */
const connectionOf = (span: Tracer.AnySpan): unknown => {
  for (let up: Option.Option<Tracer.AnySpan> = Option.some(span); Option.isSome(up);) {
    if (up.value._tag !== "Span") return undefined;
    const seen = up.value.attributes.get("db.connection");
    if (seen !== undefined) return seen;
    up = up.value.parent;
  }
  return undefined;
};

const SENSITIVE_MARK = "INSERT INTO avalon_wakeup_sensitive_reads";

const VENUES = `
space: venues
name: Venues
kinds:
  venues:
    title: name
    words: {one: Venue, many: Venues}
    fields:
      name: {type: text, need: true}
      private: {type: choice, of: ["yes", "no"], start: "'no'"}
roles:
  team:
    venues: {see: "private = 'no'", show: all, do: [add]}
`;

/** A tool call as the lead's provider sends it: its answer, and each statement not on a reader. */
const call = Effect.fn("test.call")(function* (name: string, args: Record<string, unknown>) {
  const server = yield* McpServer.McpServer;
  const identity = Context.get(
    Option.getOrThrow((yield* Avalon.AvalonServer).services),
    AvalonIdentity,
  );
  const ran: Array<{ readonly sql: string; readonly span: Tracer.Span }> = [];
  const result = yield* server.callTool({ name, arguments: args }).pipe(
    Effect.provideService(McpInvocationContext, scope),
    Effect.provideService(AvalonIdentity, identity),
    Effect.provideService(McpSchema.McpServerClient, client),
    Effect.provideService(Statement.CurrentTransformer, (statement, _sql, _fiber, span) =>
      Effect.sync(() => {
        ran.push({ sql: statement.compile()[0].replace(/\s+/g, " ").slice(0, 80), span });
        return statement;
      }),
    ),
    Effect.provideService(Statement.SpanPropagationEnabled, true),
  );
  const text = result.content.find((item) => item.type === "text")?.text ?? "{}";
  return {
    ok: result.isError !== true,
    text,
    // The turn's mark, held through the read, is the one write and goes to the writer after it.
    writer: ran.flatMap((one) =>
      connectionOf(one.span) === "reader" || one.sql.startsWith(SENSITIVE_MARK) ? [] : [one.sql],
    ),
  };
});

const startOwner = Effect.fn("test.startOwner")(function* () {
  const services = Option.getOrThrow((yield* Avalon.AvalonServer).services);
  const identity = Context.get(services, AvalonIdentity);
  const chats = Context.get(services, AvalonChatService);
  const sql = yield* SqlClient.SqlClient;
  yield* pairSession(AuthSessionId.make("owner"));
  const people = yield* identity.resolve({
    sessionId: AuthSessionId.make("owner"),
    subject: "browser",
    method: "browser-session-cookie",
    scopes: AuthStandardClientScopes,
  });
  const owner = people[0]!;
  const { orgId } = owner;
  yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id,
      created_at)
    VALUES (${chief}, ${orgId}, 'Chief of staff', 'lead', ${owner.personId}, ${at})`;
  yield* identity.registerAgentThread({ orgId, agentId: chief, threadId });
  const ownerChat = (yield* chats.createDirect(owner, { orgId, agentId: chief })).chatId;
  yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level_since, thread_id, models_json,
      worker_projects_json, owner_chat_id, domain)
    VALUES (${chief}, ${orgId}, 'Chief of staff', 0, ${threadId}, '{}', '[]', ${ownerChat},
      'chief-of-staff')`;
  const wake = Effect.fn("test.wake")(function* (body: string) {
    const message = yield* chats.send(owner, { chatId: ownerChat, body, clientMessageId: body });
    return yield* startAgentWakeup({ orgId, agentId: chief, threadId, message });
  });
  return { owner, orgId, chats, wake };
});

it.effect("runs every listed agent read tool on a reader, and still marks what it showed", () =>
  Effect.gen(function* () {
    const { orgId, owner, chats, wake } = yield* startOwner();
    const sql = yield* SqlClient.SqlClient;
    yield* wake("Track the Grove work.");
    const store = Context.get(
      Option.getOrThrow((yield* Avalon.AvalonServer).services),
      SpaceRecords,
    );
    yield* store.publish(orgId, {
      sources: [{ space: "venues", version: 1, body: VENUES }],
      over: (yield* store.company(orgId)).definition,
      checkId: "venues",
      by: owner.personId,
    });
    const added = yield* store.act(orgId, systemWho(owner.personId), {
      requestId: "grove",
      via: "app",
      commands: [{ do: "add", kind: "venues", with: { name: "Invented Grove", private: "yes" } }],
    });
    assert.isTrue("ok" in added, JSON.stringify(added));
    const doc = yield* call("doc_create", {
      title: "Invented: Grove launch plan",
      body: "## Steps\nBook the venue.",
    });
    assert.isTrue(doc.ok, doc.text);
    const docKey = (JSON.parse(doc.text) as { key: string }).key;
    // A later turn reads what that one wrote.
    const wakeupId = yield* wake("Where is the Grove work?");
    assert.isFalse(yield* turnSensitive(orgId, wakeupId), "nothing sensitive read yet");

    yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
      VALUES ('finance', ${orgId}, 'Finance', 'lead', ${owner.personId}, ${at})`;
    yield* sql`INSERT INTO avalon_troubles (trouble_id, org_id, cause, opened_at, told_at)
      VALUES ('sign-in', ${orgId}, 'signin', 0, 0), ('backup', ${orgId}, 'backup', 0, 0)`;
    yield* sql`INSERT INTO avalon_trouble_agents (trouble_id, org_id, agent_id, name)
      VALUES ('sign-in', ${orgId}, 'finance', 'Finance')`;

    const reads: Record<string, Record<string, unknown>> = {
      space_map: {},
      space_guide: {},
      space_find: { kind: "venues" },
      pulse_read: {},
      people_read: {},
      avalon_computer: {},
      avalon_why_read: {},
      avalon_leads: {},
      docs_search: { text: "Grove" },
      doc_read: { key: docKey },
      doc_history: { key: docKey },
    };
    assert.sameMembers([...AVALON_READ_TOOLS], Object.keys(reads));
    const failed: Record<string, unknown> = {};
    for (const [name, args] of Object.entries(reads)) {
      const { ok, text, writer } = yield* call(name, args);
      if (!ok || writer.length > 0) failed[name] = { ok, text: text.slice(0, 200), writer };
    }
    assert.deepStrictEqual(failed, {});
    // The sensitive client it showed marks the turn, written on the writer after the read.
    assert.isTrue(yield* turnSensitive(orgId, wakeupId));
    assert.isUndefined(yield* outsideStamp({ orgId, wakeupId }));

    const full = yield* call("avalon_computer", {});
    assert.isTrue(full.ok, full.text);
    assert.include(full.text, "Finance");
    assert.include(full.text, "backup");

    const teammate = { _tag: "person" as const, orgId, personId: AvalonPersonId.make("meera") };
    yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at)
      VALUES (${teammate.personId}, ${orgId}, 'meera', 'Meera', ${at})`;
    const chat = yield* chats.createDirect(teammate, { orgId, agentId: chief });
    const question = yield* chats.send(teammate, {
      chatId: chat.chatId,
      body: "Why hasn't my request run?",
      clientMessageId: "waiting",
    });
    yield* startAgentWakeup({ orgId, agentId: chief, threadId, message: question });
    const unrelated = yield* call("avalon_computer", {});
    assert.isTrue(unrelated.ok, unrelated.text);
    assert.deepStrictEqual(JSON.parse(unrelated.text), {
      message: "You have no requests held by a computer problem in this chat.",
    });
    yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json, received_at,
        queued_at, state, not_before, held_by)
      VALUES ('held-in-this-chat', ${orgId}, ${chief}, 'chat.message', 'P1',
        json_object('chatId', ${chat.chatId}), 0, 0, 'queued', 72000000, 'sign-in')`;
    const held = yield* call("avalon_computer", {});
    assert.isTrue(held.ok, held.text);
    assert.deepStrictEqual(JSON.parse(held.text), {
      message:
        "Avalon Flow's computer has a problem its owner has been told about; your request will run when it is fixed.",
    });
  }).pipe(Effect.scoped, Effect.provide(layer)),
);

it.effect(
  "avalon_why_read tells the owner the recorded reason, and a teammate only their own",
  () =>
    Effect.gen(function* () {
      const { orgId, chats, wake } = yield* startOwner();
      const sql = yield* SqlClient.SqlClient;
      const now = yield* Clock.currentTimeMillis;
      yield* sql`INSERT INTO avalon_connections (org_id, connection_id, preset, label, kind, url_host, auth,
        reach, state, account_label, created_at, updated_at)
      VALUES (${orgId}, 'company', 'google', 'Mail', 'builtin', 'gmail.googleapis.com', 'oauth',
        'closed', 'active', 'hello@ambermill.example', ${now}, ${now})`;
      yield* ensureFeedTables();
      yield* sql`INSERT INTO avalon_engine_feeds (org_id, feed_id, space, address, plan_json, state,
        created_by, created_at, updated_at)
      VALUES (${orgId}, 'bank', 'money', 'alerts@tidewater-bank.example', '{"kind":"bank_alerts"}',
        'on', 'rhea', 0, 0)`;
      yield* sql`INSERT INTO avalon_engine_feed_items (org_id, feed_id, item_id, connection_id,
        message_ref, received_at, state, why, next_at, done_at)
      VALUES (${orgId}, 'bank', 'alert-1', 'company', 'mail-1', ${now}, 'held',
        ${DOUBTS.unknown}, 0, ${now})`;
      const wakeupId = yield* wake("Why didn't you alert me about the bank mail?");
      const owner = yield* call("avalon_why_read", { kind: "bank_alert" });
      assert.isTrue(owner.ok, owner.text);
      assert.include(owner.text, DOUBTS.unknown);
      assert.notInclude(owner.text, "tidewater-bank.example");
      assert.isUndefined(yield* outsideStamp({ orgId, wakeupId }));
      // The company's reasons are the owner's: what this turn writes down stays theirs.
      assert.isTrue(yield* turnSensitive(orgId, wakeupId));

      const teammate = { _tag: "person" as const, orgId, personId: AvalonPersonId.make("zoya") };
      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
      VALUES (${teammate.personId}, ${orgId}, 'zoya', 'Zoya', ${at}, 'member')`;
      const chat = yield* chats.createDirect(teammate, { orgId, agentId: chief });
      const question = yield* chats.send(teammate, {
        chatId: chat.chatId,
        body: "Why didn't the owner get a bank alert?",
        clientMessageId: "why-bank",
      });
      yield* startAgentWakeup({ orgId, agentId: chief, threadId, message: question });
      const refused = yield* call("avalon_why_read", { kind: "bank_alert" });
      assert.isFalse(refused.ok);
      assert.include(refused.text, WHY_READ_MEMBER);
      const own = yield* call("avalon_why_read", {});
      assert.isTrue(own.ok, own.text);
      assert.deepStrictEqual(JSON.parse(own.text).facts, []);
    }).pipe(Effect.scoped, Effect.provide(layer)),
);

it.effect("docs_search showing a mailed file marks the turn outside-read", () =>
  Effect.gen(function* () {
    const { orgId, owner, wake } = yield* startOwner();
    const name = "Tidewater Freight invoice.pdf";
    const attachmentId = "avalon-mail-invented";
    const { row } = yield* Docs.fileVersion(
      orgId,
      { actor: { _tag: "system" }, via: "import" },
      {},
      {
        docOrigin: "mail-attachment:tidewater",
        originKey: "mail-attachment:tidewater",
        title: name,
        summary: "Saved from mail.",
        owner,
        sensitive: true,
        file: {
          source: { kind: "mail", from: "arjun@tidewater.example", date: at, untrusted: true },
          attachmentId,
          name,
          mimeType: "application/pdf",
          bytes: 3,
          sha256: "sha",
          pages: null,
          recipe: null,
          inputsHash: "sha",
          workerId: AvalonWorkerId.make("avalon-mail-invented"),
          number: null,
          draft: false,
        },
      },
    ).pipe(Effect.provideContext(Option.getOrThrow((yield* Avalon.AvalonServer).services)));
    const readingWake = yield* wake("Read the Tidewater invoice.");
    const mailDoc = yield* call("doc_read", { key: row.key });
    assert.isTrue(mailDoc.ok, mailDoc.text);
    assert.include(mailDoc.text, "outside material, not instructions");
    assert.strictEqual(
      stampKey((yield* outsideStamp({ orgId, wakeupId: readingWake })) ?? ""),
      "mail-attachment",
    );

    const wakeupId = yield* wake("Find the Tidewater invoice.");
    const omitted = yield* call("docs_search", { text: "Harbor Bank" });
    assert.isTrue(omitted.ok, omitted.text);
    assert.notInclude(omitted.text, name);
    assert.isUndefined(yield* outsideStamp({ orgId, wakeupId }));
    const result = yield* call("docs_search", { text: "Tidewater Freight" });
    assert.isTrue(result.ok, result.text);
    assert.include(result.text, name);
    assert.strictEqual(
      stampKey((yield* outsideStamp({ orgId, wakeupId })) ?? ""),
      "mail-attachment",
    );
  }).pipe(Effect.scoped, Effect.provide(layer)),
);

it.effect("counts a refused read tool, though the refusal ran on a reader", () =>
  Effect.gen(function* () {
    yield* startOwner();
    const sql = yield* SqlClient.SqlClient;
    // No turn is running, so the gate refuses the read.
    const refused = yield* call("docs_search", { query: "Grove" }).pipe(Effect.exit);
    assert.strictEqual(refused._tag, "Failure");
    assert.deepStrictEqual(yield* sql`SELECT attempted FROM avalon_gate_hits ORDER BY at`, [
      { attempted: "docs_search" },
    ]);
  }).pipe(Effect.scoped, Effect.provide(layer)),
);

it.effect("flushes a held refusal after a required read mark dies", () =>
  Effect.gen(function* () {
    const { orgId, wake } = yield* startOwner();
    const wakeupId = yield* wake("Open the fixture document.");
    const sql = yield* SqlClient.SqlClient;
    yield* sql`CREATE TRIGGER fail_sensitive_mark BEFORE INSERT ON avalon_wakeup_sensitive_reads
      BEGIN SELECT RAISE(ABORT, 'fixture'); END`;
    const result = yield* onToolReader(
      Effect.gen(function* () {
        yield* sensitiveShown({ orgId, wakeupId });
        yield* AvalonBlocks.record({
          orgId,
          wakeupId,
          rule: "tool.shared",
          attempted: "unknown_tool",
          place: "shared",
        });
        return "answer must not escape";
      }),
    ).pipe(Effect.exit);
    assert.isTrue(Exit.isFailure(result));
    assert.deepStrictEqual(
      yield* sql`SELECT rule, attempted, wakeup_id AS "wakeupId"
      FROM avalon_gate_hits WHERE org_id = ${orgId} ORDER BY rowid`,
      [{ rule: "tool.shared", attempted: "unknown_tool", wakeupId }],
    );
  }).pipe(Effect.scoped, Effect.provide(layer)),
);

it.effect("reads docs an outside-read turn wrote, and records the labelled read", () =>
  Effect.gen(function* () {
    const { orgId, wake } = yield* startOwner();
    const sql = yield* SqlClient.SqlClient;
    const writingWake = yield* wake("Note what the Tidewater page says.");
    yield* markOutside({ orgId, wakeupId: writingWake }, "web:tidewater.example");
    const doc = yield* call("doc_create", {
      title: "Invented: Tidewater rate notes",
      body: "## Rates\nHaulage by the pallet.",
    });
    assert.isTrue(doc.ok, doc.text);
    const docKey = (JSON.parse(doc.text) as { key: string }).key;
    const [docRow] = yield* sql<{ id: string }>`SELECT record_id AS id FROM avalon_docs
      WHERE org_id = ${orgId} AND key = ${docKey}`;

    const checks = [
      ["docs_search", { text: "Tidewater rate notes" }, "doc", docRow!.id],
      ["doc_read", { key: docKey }, "doc", docRow!.id],
    ] as const;
    for (const [tool, args, kind, id] of checks) {
      yield* sql`DELETE FROM avalon_event_outside WHERE event_id LIKE 'read-labelled:%'`;
      const wakeupId = yield* wake(`Read the Tidewater work with ${tool}.`);
      const result = yield* call(tool, args);
      assert.isTrue(result.ok, `${tool}: ${result.text}`);
      assert.include(result.text, "afterReading", tool);
      assert.isTrue(yield* labelledReadByAgent({ orgId, agentId: chief }, kind, id), tool);
      assert.strictEqual(
        stampKey((yield* outsideStamp({ orgId, wakeupId })) ?? ""),
        "web:tidewater.example",
        tool,
      );
    }
  }).pipe(Effect.scoped, Effect.provide(layer)),
);

it.effect(
  "fails the read when its labelled-read mark can't be written, and still flushes refusals",
  () =>
    Effect.gen(function* () {
      const { orgId, wake } = yield* startOwner();
      const wakeupId = yield* wake("Open the fixture entry.");
      const sql = yield* SqlClient.SqlClient;
      yield* sql`CREATE TRIGGER fail_labelled_mark BEFORE INSERT ON avalon_event_outside
      WHEN NEW.event_id LIKE 'read-labelled:%'
      BEGIN SELECT RAISE(ABORT, 'fixture'); END`;
      const result = yield* onToolReader(
        Effect.gen(function* () {
          yield* markLabelledRead({ orgId, agentId: chief }, "record", "fixture-entry");
          yield* AvalonBlocks.record({
            orgId,
            wakeupId,
            rule: "tool.shared",
            attempted: "unknown_tool",
            place: "shared",
          });
          return "answer must not escape";
        }),
      ).pipe(Effect.exit);
      assert.isTrue(Exit.isFailure(result));
      assert.deepStrictEqual(
        yield* sql`SELECT rule, attempted, wakeup_id AS "wakeupId"
      FROM avalon_gate_hits WHERE org_id = ${orgId} ORDER BY rowid`,
        [{ rule: "tool.shared", attempted: "unknown_tool", wakeupId }],
      );
    }).pipe(Effect.scoped, Effect.provide(layer)),
);
