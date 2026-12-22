import { pairSession } from "../auth/ProofKeySessions.testkit.ts";
import { avalonSecretsTest } from "../lead/layer.testkit.ts";
import { assert, it } from "@effect/vitest";
import {
  AuthSessionId,
  AuthStandardClientScopes,
  EnvironmentId,
  AvalonAgentId,
  AvalonPersonId,
  AvalonWorkerId,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import { McpSchema, McpServer } from "effect/ai";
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
import * as SalesMcp from "../sales/mcp.ts";
import { AvalonRecords } from "../work/AvalonRecords.ts";
import * as Docs from "../work/docs.ts";
import { defineList, PRESETS, presetDefinition } from "../work/registers.ts";
import { ensureBankList } from "../work/statements/bankList.ts";
import { handlers as docHandlers } from "../work/mcp/docHandlers.ts";
import { AvalonDocsToolkit } from "../work/mcp/docTools.ts";
import { handlers as workHandlers } from "../work/mcp/handlers.ts";
import { AvalonWorkToolkit } from "../work/mcp/tools.ts";
import { sensitiveShown, turnSensitive } from "../work/sensitiveReads.ts";
import { markOutside, outsideStamp, stampKey } from "../lead/OutsideContent.ts";
import { labelledReadByAgent, markLabelledRead } from "../lead/outsideLabels.ts";
import * as AvalonToolGate from "./AvalonToolGate.ts";
import * as AvalonBlocks from "../blocks/AvalonBlocks.ts";
import { setProfile } from "../work/companyProfile.ts";
import { registerLeadToolkit } from "./registerToolkit.ts";
import { AVALON_READ_TOOLS, onToolReader } from "./readTools.ts";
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
  registerLeadToolkit(AvalonWorkToolkit, workHandlers),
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
    const created = yield* call("record_create", {
      records: [
        { list: "clients", title: "Invented Grove", sensitive: true },
        {
          title: "Invented: send Grove the floor plan",
          client: "Invented Grove",
          due: "2026-11-10",
        },
      ],
    });
    assert.isTrue(created.ok, created.text);
    const [grove, task] = (JSON.parse(created.text) as { records: Array<{ key: string }> }).records;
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
      records_query: {},
      record_get: { key: task!.key },
      client_read: { key: grove!.key },
      money_summary: {},
      money_query: { view: "outlook" },
      dates_query: { from: "2026-11-01", to: "2026-11-30" },
      deal_stages: {},
      pulse_read: {},
      pipeline_read: { view: "totals" },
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
      yield* sql`INSERT INTO avalon_bank_alerts (org_id, alert_id, connection_id, thread_id, outcome,
        seen_at, sender_address)
      VALUES (${orgId}, 'alert-1', 'company', 'thread-1', 'unverified', ${now},
        'alerts@tidewater-bank.example')`;
      const wakeupId = yield* wake("Why didn't you alert me about the bank mail?");
      const owner = yield* call("avalon_why_read", { kind: "bank_alert" });
      assert.isTrue(owner.ok, owner.text);
      assert.include(owner.text, "did not confirm the sender");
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

const bankRecords = Effect.fn("test.bankRecords")(function* () {
  const turn = yield* startOwner();
  const { orgId, owner } = turn;
  const services = Option.getOrThrow((yield* Avalon.AvalonServer).services);
  const records = Context.get(services, AvalonRecords);
  const list = yield* ensureBankList(orgId, Date.parse(at));
  const details = { list: list.id, owner, amount: { minor: 1000, currency: "USD" } };
  const manual = yield* records.create(
    orgId,
    { actor: owner, via: "owner" },
    {
      ...details,
      originKey: "manual:tidewater",
      title: "Entered by Rhea",
    },
  );
  const imported = yield* records.create(
    orgId,
    { actor: owner, via: "owner" },
    {
      ...details,
      originKey: "bank:tidewater",
      title: "Tidewater Freight",
      fields: { reference: "Tidewater transfer" },
    },
  );
  const alert = yield* records.create(
    orgId,
    { actor: { _tag: "system" }, via: "import" },
    {
      ...details,
      originKey: "alert:harbor:4821:credit:4931891",
      title: "Harbor Bank deposit",
      fields: { reference: "4931891" },
    },
  );
  return { ...turn, list: list.id, manual: manual.row, imported: imported.row, alert: alert.row };
});

it.effect("record_get on a bank transaction marks the turn outside-read", () =>
  Effect.gen(function* () {
    const { orgId, manual, imported, wake } = yield* bankRecords();
    const wakeupId = yield* wake("Read the transactions.");
    const typed = yield* call("record_get", { key: manual.key });
    assert.isTrue(typed.ok, typed.text);
    assert.include(typed.text, manual.title);
    assert.isUndefined(yield* outsideStamp({ orgId, wakeupId }));

    const result = yield* call("record_get", { key: imported.key });
    assert.isTrue(result.ok, result.text);
    assert.include(result.text, imported.title);
    assert.strictEqual(
      stampKey((yield* outsideStamp({ orgId, wakeupId })) ?? ""),
      "bank-transaction",
    );

    const blockedWake = yield* wake("Read the Tidewater transfer again.");
    const sql = yield* SqlClient.SqlClient;
    yield* sql`CREATE TRIGGER refuse_outside_mark BEFORE INSERT ON avalon_wakeup_outside_reads
      BEGIN SELECT RAISE(ABORT, 'Outside mark unavailable'); END`;
    const blocked = yield* Effect.exit(call("record_get", { key: imported.key }));
    if (Exit.isSuccess(blocked)) {
      assert.isFalse(blocked.value.ok);
      assert.notInclude(blocked.value.text, imported.title);
    }
    assert.isUndefined(yield* outsideStamp({ orgId, wakeupId: blockedWake }));
  }).pipe(Effect.scoped, Effect.provide(layer)),
);

it.effect("records_query marks the turn outside-read only when it shows a bank transaction", () =>
  Effect.gen(function* () {
    const { orgId, list, manual, alert, wake } = yield* bankRecords();
    const wakeupId = yield* wake("Find the transactions.");
    const summary = yield* call("records_query", { list, keys: [alert.key], summary: true });
    assert.isTrue(summary.ok, summary.text);
    assert.include(summary.text, alert.key);
    assert.notInclude(summary.text, alert.title);
    const typed = yield* call("records_query", { list, keys: [manual.key] });
    assert.isTrue(typed.ok, typed.text);
    assert.include(typed.text, manual.title);
    assert.isUndefined(yield* outsideStamp({ orgId, wakeupId }));

    const result = yield* call("records_query", { list, keys: [manual.key, alert.key] });
    assert.isTrue(result.ok, result.text);
    assert.include(result.text, alert.title);
    assert.strictEqual(
      stampKey((yield* outsideStamp({ orgId, wakeupId })) ?? ""),
      "bank-transaction",
    );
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

it.effect("dates_query showing a bank transaction marks the turn outside-read", () =>
  Effect.gen(function* () {
    const { orgId, owner, list, wake } = yield* bankRecords();
    const records = Context.get(
      Option.getOrThrow((yield* Avalon.AvalonServer).services),
      AvalonRecords,
    );
    const dated = (originKey: string, title: string, dateAt: string) =>
      records.create(
        orgId,
        { actor: owner, via: "owner" },
        {
          list,
          owner,
          originKey,
          title,
          amount: { minor: 1000, currency: "USD" },
          dateAt: Date.parse(dateAt),
          dateAllDay: true,
        },
      );
    yield* dated("manual:harbor", "Entered by Meera", "2026-10-05T12:00:00.000Z");
    yield* dated("bank:arjun", "Arjun Tidewater refund", "2026-10-20T12:00:00.000Z");
    const wakeupId = yield* wake("What is dated this month?");
    const typed = yield* call("dates_query", { from: "2026-10-01", to: "2026-10-10" });
    assert.isTrue(typed.ok, typed.text);
    assert.include(typed.text, "Entered by Meera");
    assert.isUndefined(yield* outsideStamp({ orgId, wakeupId }));

    const result = yield* call("dates_query", { from: "2026-10-01", to: "2026-10-31" });
    assert.isTrue(result.ok, result.text);
    assert.include(result.text, "Arjun Tidewater refund");
    assert.strictEqual(
      stampKey((yield* outsideStamp({ orgId, wakeupId })) ?? ""),
      "bank-transaction",
    );
  }).pipe(Effect.scoped, Effect.provide(layer)),
);

it.effect("an expense a statement's Confirm made marks the turn outside-read where it shows", () =>
  Effect.gen(function* () {
    const { orgId, owner, wake } = yield* startOwner();
    const records = Context.get(
      Option.getOrThrow((yield* Avalon.AvalonServer).services),
      AvalonRecords,
    );
    yield* defineList(
      orgId,
      {
        _tag: "new",
        id: "expenses",
        ...PRESETS.expenses,
        definition: presetDefinition("expenses", "USD"),
      },
      Date.parse(at),
    );
    const expense = (originKey: string, title: string, notes: string) =>
      records.create(
        orgId,
        { actor: owner, via: "owner" },
        {
          list: "expenses",
          owner,
          originKey,
          title,
          notes,
          state: "done",
          amount: { minor: 1000, currency: "USD" },
          dateAt: Date.parse("2026-10-05T12:00:00.000Z"),
          dateAllDay: true,
        },
      );
    const typed = (yield* expense("manual:stationery", "Harbor stationery", "Typed by Rhea")).row;
    const confirmed = (yield* expense(
      "statement:harbor-oct:g0:3:expense",
      "Tidewater Freight haulage",
      "From Harbor Bank 4821: Tidewater Freight haulage",
    )).row;
    const checks = [
      ["record_get", { key: confirmed.key }],
      ["records_query", { list: "expenses", keys: [confirmed.key] }],
      ["dates_query", { from: "2026-10-01", to: "2026-10-31", open: false }],
      ["docs_search", { text: "Tidewater haulage", kinds: ["expenses"], closed: true }],
    ] as const;
    for (const [tool, args] of checks) {
      const wakeupId = yield* wake(`Read the expenses with ${tool}.`);
      const own = yield* call("record_get", {
        key: typed.key,
      });
      assert.isTrue(own.ok, own.text);
      assert.isUndefined(yield* outsideStamp({ orgId, wakeupId }), tool);
      const result = yield* call(tool, args);
      assert.isTrue(result.ok, result.text);
      assert.include(result.text, "Tidewater Freight haulage", tool);
      assert.strictEqual(
        stampKey((yield* outsideStamp({ orgId, wakeupId })) ?? ""),
        "bank-transaction",
        tool,
      );
    }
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

it.effect("reads entries and docs an outside-read turn wrote, and records the labelled read", () =>
  Effect.gen(function* () {
    const { orgId, wake } = yield* startOwner();
    const sql = yield* SqlClient.SqlClient;
    const writingWake = yield* wake("Note what the Tidewater page says.");
    yield* markOutside({ orgId, wakeupId: writingWake }, "web:tidewater.example");
    const created = yield* call("record_create", {
      records: [{ title: "Invented: Tidewater rate card" }],
    });
    assert.isTrue(created.ok, created.text);
    const record = (JSON.parse(created.text) as { records: Array<{ key: string }> }).records[0]!;
    const doc = yield* call("doc_create", {
      title: "Invented: Tidewater rate notes",
      body: "## Rates\nHaulage by the pallet.",
    });
    assert.isTrue(doc.ok, doc.text);
    const docKey = (JSON.parse(doc.text) as { key: string }).key;
    const [recordRow] = yield* sql<{ id: string }>`SELECT record_id AS id FROM avalon_records
      WHERE org_id = ${orgId} AND key = ${record.key}`;
    const [docRow] = yield* sql<{ id: string }>`SELECT record_id AS id FROM avalon_records
      WHERE org_id = ${orgId} AND key = ${docKey}`;

    const checks = [
      ["records_query", { keys: [record.key] }, "record", recordRow!.id],
      ["record_get", { key: record.key }, "record", recordRow!.id],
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

it.effect(
  "money_summary encodes cleanly over MCP when multi-currency about leaves sibling buckets undefined",
  () =>
    Effect.gen(function* () {
      const { orgId, owner, wake } = yield* startOwner();
      const records = Context.get(
        Option.getOrThrow((yield* Avalon.AvalonServer).services),
        AvalonRecords,
      );
      yield* setProfile(
        orgId,
        { _tag: "person", personId: owner.personId },
        {
          homeCurrency: "CAD",
          rates: [{ currency: "AUD", rate: "0.9", asOf: "2026-11-01" }],
        },
        undefined,
      );
      yield* defineList(
        orgId,
        {
          _tag: "new",
          id: "invoices",
          ...PRESETS.invoices,
          definition: presetDefinition("invoices", "CAD"),
        },
        Date.parse(at),
      );
      yield* records.create(
        orgId,
        { actor: owner, via: "owner" },
        {
          list: "invoices",
          owner,
          originKey: "manual:harbour-survey-cad",
          title: "Invented: harbour survey home",
          state: "waiting",
          amount: { minor: 200_00, currency: "CAD" },
        },
      );
      yield* records.create(
        orgId,
        { actor: owner, via: "owner" },
        {
          list: "invoices",
          owner,
          originKey: "manual:harbour-survey",
          title: "Invented: harbour survey",
          state: "waiting",
          amount: { minor: 100_00, currency: "AUD" },
        },
      );
      yield* wake("How is money looking?");
      const result = yield* call("money_summary", {});
      assert.isTrue(result.ok, result.text);
      const body = JSON.parse(result.text) as {
        summary?: { about?: Record<string, unknown> };
      };
      assert.isDefined(body.summary?.about?.owedToUs, result.text);
      assert.isFalse(Object.hasOwn(body.summary?.about ?? {}, "overdue"));
      assert.isFalse(Object.hasOwn(body.summary?.about ?? {}, "received"));
      assert.isFalse(Object.hasOwn(body.summary?.about ?? {}, "spent"));
    }).pipe(Effect.scoped, Effect.provide(layer)),
);
