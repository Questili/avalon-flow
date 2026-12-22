import { legacyAskCall } from "../questions/legacyAsk.testkit.ts";
import { pairSession } from "../auth/ProofKeySessions.testkit.ts";
import { avalonSecretsTest } from "../lead/layer.testkit.ts";
import { assert, it } from "@effect/vitest";
import {
  AuthSessionId,
  AuthStandardClientScopes,
  EnvironmentId,
  AvalonAgentId,
  type AvalonChatId,
  AvalonEvent,
  AvalonMemberId,
  type AvalonMessage,
  AvalonMessageId,
  AvalonOrgId,
  AvalonPersonId,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import { McpSchema, McpServer } from "effect/ai";

import { McpInvocationContext, type McpInvocationScope } from "../../mcp/McpInvocationContext.ts";
import * as McpHttpServer from "../../mcp/McpHttpServer.ts";
import { liveThreadShell } from "../../mcp/McpToolAccess.testkit.ts";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import { withoutBackgroundLoops } from "../backgroundLoops.ts";
import * as Avalon from "../layer.ts";
import * as AvalonToolGate from "../mcp/AvalonToolGate.ts";
import * as Handoff from "../lead/Handoff.ts";
import { LeadMemory } from "../lead/LeadMemory.ts";
import { markOutside } from "../lead/OutsideContent.ts";
import { AvalonLeadPrompt, PROMPT_HEADINGS, UNREAD_RULE } from "../lead/LeadPrompt.ts";
import { handlers as leadHandlers } from "../lead/mcp/handlers.ts";
import { AvalonLeadToolkit } from "../lead/mcp/tools.ts";
import * as Memory from "../memory/Memory.ts";
import { handlers as pulseHandlers, AvalonPulseToolkit } from "../pulse/mcp.ts";
import { tick } from "../pulse/AvalonPulse.ts";
import * as Questions from "../questions/openQuestions.ts";
import { presetDefinition } from "../work/registers.ts";
import { AvalonChatRepository } from "./AvalonChatRepository.ts";
import { AvalonChatService } from "./AvalonChatService.ts";
import { AvalonIdentity } from "./AvalonIdentity.ts";
import { withLinks } from "./messageLinks.ts";
import { OWN_MESSAGE_REFUSALS, OWN_UNREAD_SHOWN, replaceOwn } from "./ownMessages.ts";
import { environment } from "./TaskCard.testkit.ts";
import { authorityLayer, startAgentWakeup } from "./WakeupAuthority.testkit.ts";

const providerInstanceId = ProviderInstanceId.make("codex");
const at = "2026-10-01T00:00:00.000Z";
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
const scopeOf = (agent: string): McpInvocationScope => ({
  environmentId: EnvironmentId.make("environment"),
  requestNamespace: agent,
  issuedAt: 0,
  capabilities: new Set(),
  client: undefined,
  thread: {
    threadId: ThreadId.make(`${agent}-thread`),
    providerSessionId: agent,
    providerInstanceId,
  },
});

const avalonServices = Layer.unwrap(
  Effect.gen(function* () {
    const services = Option.getOrThrow((yield* Avalon.AvalonServer).services);
    return Layer.mergeAll(Handoff.layer, Layer.mock(LeadMemory)({})).pipe(
      Layer.provideMerge(Layer.succeedContext(services)),
    );
  }),
);
const layer = Layer.mergeAll(
  McpHttpServer.toolkitRegistration(AvalonLeadToolkit, leadHandlers),
  McpHttpServer.toolkitRegistration(AvalonPulseToolkit, pulseHandlers),
  AvalonToolGate.layer,
).pipe(
  Layer.provideMerge(McpHttpServer.layerInProcessMcpServer),
  Layer.provideMerge(avalonServices),
  Layer.provideMerge(
    Layer.mock(ThreadManagement.ThreadManagementService)({
      getThreadShell: (id) => Effect.succeed({ ...liveThreadShell(id), providerInstanceId }),
    }),
  ),
  Layer.provideMerge(
    Avalon.layer.pipe(
      Layer.provide(avalonSecretsTest),
      Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ AVALON_ENABLED: true }))),
      Layer.provideMerge(environment),
    ),
  ),
  Layer.provideMerge(authorityLayer),
  Layer.provideMerge(avalonSecretsTest),
  Layer.provide(withoutBackgroundLoops),
);

/** A tool call exactly as an agent's provider sends it: its JSON answer, or its refusal. */
const callAs = Effect.fn("test.callAs")(function* (
  agent: string,
  name: string,
  args: Record<string, unknown>,
) {
  if (name.startsWith("legacy_")) {
    const services = Option.getOrThrow((yield* Avalon.AvalonServer).services);
    const legacy = yield* legacyAskCall(scopeOf(agent), name, args).pipe(
      Effect.provideContext(services),
    );
    if (legacy !== undefined) return legacy;
  }
  const server = yield* McpServer.McpServer;
  const identity = Context.get(
    Option.getOrThrow((yield* Avalon.AvalonServer).services),
    AvalonIdentity,
  );
  const answer = yield* server.callTool({ name, arguments: args }).pipe(
    Effect.provideService(McpInvocationContext, scopeOf(agent)),
    Effect.provideService(AvalonIdentity, identity),
    Effect.provideService(McpSchema.McpServerClient, client),
    Effect.map((result) => ({
      isError: result.isError === true,
      text: result.content.find((item) => item.type === "text")?.text ?? "{}",
    })),
    // A gate's refusal (`ToolCallRefused`) reaches the agent as its answer.
    Effect.catch((error) =>
      Effect.succeed({
        isError: true,
        text: Predicate.hasProperty(error, "message") ? String(error.message) : String(error),
      }),
    ),
  );
  const text = answer.text;
  if (answer.isError) return { ok: false, text, value: {} };
  return { ok: true, text, value: JSON.parse(text) as Record<string, unknown> };
});

const iso = (ms: number) => DateTime.formatIso(DateTime.makeUnsafe(ms));
const IST_MON_0930 = Date.UTC(2026, 10, 16, 4);
const HOUR = 60 * 60_000;

/**
 * Ambermill Studio (invented): Rhea owns it, Meera co-owns it. Finance and the Chief of staff each
 * have a chat with Rhea; `say` posts as one of them, as a turn's reply would.
 */
const ambermill = Effect.gen(function* () {
  const services = Option.getOrThrow((yield* Avalon.AvalonServer).services);
  const identity = Context.get(services, AvalonIdentity);
  const chats = Context.get(services, AvalonChatService);
  const repo = Context.get(services, AvalonChatRepository);
  const sql = yield* SqlClient.SqlClient;
  yield* pairSession(AuthSessionId.make("owner"));
  const [resolved] = yield* identity.resolve({
    sessionId: AuthSessionId.make("owner"),
    subject: "browser",
    method: "browser-session-cookie",
    scopes: AuthStandardClientScopes,
  });
  const owner = resolved!;
  const { orgId } = owner;
  yield* sql`UPDATE avalon_people SET display_name = 'Rhea Rao' WHERE person_id = ${owner.personId}`;
  yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
    VALUES ('meera', ${orgId}, 'meera', 'Meera Shah', ${at}, 'co_owner')`;
  const chatOf = new Map<string, AvalonChatId>();
  for (const [id, name, domain] of [
    ["chief", "Chief of staff", "chief-of-staff"],
    ["finance", "Finance", "finance"],
  ] as const) {
    const agentId = AvalonAgentId.make(id);
    const threadId = ThreadId.make(`${id}-thread`);
    yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
      VALUES (${agentId}, ${orgId}, ${name}, 'lead', ${owner.personId}, ${at})`;
    yield* identity.registerAgentThread({ orgId, agentId, threadId });
    const chatId = (yield* chats.createDirect(owner, { orgId, agentId })).chatId;
    chatOf.set(id, chatId);
    yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level_since, thread_id, models_json,
        worker_projects_json, owner_chat_id, domain)
      VALUES (${agentId}, ${orgId}, ${name}, 0, ${threadId}, '{}', '[]', ${chatId}, ${domain})`;
  }
  yield* sql`INSERT INTO avalon_trigger_settings (org_id, time_zone, morning_brief, evening_summary,
      dream, full_rebuild_weekday, owner_check_weekday, owner_check, quiet_hours_json)
    VALUES (${orgId}, 'Asia/Kolkata', '08:00', '18:00', '02:00', 0, 1, '09:00', '[]')
    ON CONFLICT (org_id) DO UPDATE SET time_zone = 'Asia/Kolkata'`;
  yield* sql`INSERT INTO avalon_registers (org_id, register_id, name, key_prefix, built_in,
      created_at, definition_json)
    VALUES (${orgId}, 'invoices', 'Invoices', 'INV', 0, 0, ${JSON.stringify(presetDefinition("invoices", "INR"))})`;
  const say = Effect.fn("test.say")(function* (
    agent: string,
    id: string,
    body: string,
    audience: "owner" | "chat" = "owner",
  ) {
    const chatId = chatOf.get(agent)!;
    const [member] = yield* sql<{ memberId: string }>`SELECT member_id AS "memberId"
      FROM avalon_chat_members WHERE org_id = ${orgId} AND chat_id = ${chatId} AND agent_id = ${agent}`;
    return yield* repo.insertMessage({
      audience,
      orgId,
      chatId,
      messageId: AvalonMessageId.make(id),
      author: {
        _tag: "agent",
        agentId: AvalonAgentId.make(agent),
        memberId: AvalonMemberId.make(member!.memberId),
        ownerPersonId: owner.personId,
        threadId: ThreadId.make(`${agent}-thread`),
      },
      kind: "text",
      body,
      intent: null,
      mentions: [],
      replyTo: null,
      widgetId: null,
      floorRunId: null,
      status: "posted",
      sentBy: null,
      clientMessageId: null,
      createdAt: iso(yield* Clock.currentTimeMillis),
      editedAt: null,
      serverPosted: true,
    });
  });
  const wake = (agent: string, message?: AvalonMessage) =>
    startAgentWakeup({
      orgId,
      agentId: AvalonAgentId.make(agent),
      threadId: ThreadId.make(`${agent}-thread`),
      ...(message === undefined ? {} : { message }),
    });
  return { sql, chats, repo, owner, orgId, chatOf: (id: string) => chatOf.get(id)!, say, wake };
});

const decodeEvent = Schema.decodeUnknownSync(AvalonEvent);
const promptLayer = AvalonLeadPrompt.layer.pipe(
  Layer.provide(
    Layer.mock(Memory.Memory)({
      readPromptSnapshot: () =>
        Effect.succeed({ rules: "", index: "", items: [], bodies: new Map() }),
      query: () => Effect.succeed([]),
      readItemQuietly: (org, id) => Effect.fail(new Memory.MemoryNotFound({ orgId: org, id })),
    }),
  ),
);
const unreadSection = (built: string) =>
  built.split(`${PROMPT_HEADINGS.unread}\n\n`)[1]?.split("\n\n# ")[0];

it.effect("an agent takes back or puts right only its own message that no one has read", () =>
  Effect.andThen(
    TestClock.setTime(IST_MON_0930),
    Effect.gen(function* () {
      const { sql, chats, repo, owner, orgId, chatOf, say, wake } = yield* ambermill;
      // Her reply reads all before it, so Finance's words come after it.
      const asked = yield* chats.send(owner, {
        chatId: chatOf("finance"),
        body: "ok",
        clientMessageId: "m1",
      });
      const chase = yield* say(
        "finance",
        "m-chase",
        "Lumen Grove still owes INV-14 (₹85,000), 12 days late.",
      );
      yield* say("finance", "m-gst", "The October GST return is due Thursday 26 Nov.");
      yield* wake("finance");
      const withdraw = (agent: string, messageId: string, why = "Lumen Grove paid") =>
        callAs(agent, "message_withdraw", { messageId, why });
      const refused = (result: { ok: boolean; text: string }, text: string) => {
        assert.isFalse(result.ok, result.text);
        assert.include(result.text, text);
      };

      // Nothing there to change: unknown, a person's words, another agent's.
      refused(yield* withdraw("finance", "m-none"), OWN_MESSAGE_REFUSALS.unknown);
      refused(yield* withdraw("finance", asked.messageId), OWN_MESSAGE_REFUSALS.person);
      refused(
        yield* callAs("finance", "message_replace", { messageId: asked.messageId, body: "x" }),
        OWN_MESSAGE_REFUSALS.person,
      );
      yield* wake("chief");
      const byChief = yield* withdraw("chief", "m-chase");
      assert.isFalse(byChief.ok, byChief.text);
      assert.notInclude(byChief.text, '"withdrawn":true');
      yield* wake("finance");

      // A Confirm card refuses both tools with its own words; any other card is more than words.
      for (const [widget, message, type, awaiting] of [
        ["w-confirm", "m-confirm", "approval", "[]"],
        ["w-choice", "m-choice", "choice", JSON.stringify([owner.personId])],
      ] as const) {
        yield* say(
          "finance",
          message,
          type === "approval" ? "Send INV-9 to Orbit?" : "Which first?",
        );
        yield* sql`INSERT INTO avalon_widgets (widget_id, org_id, chat_id, message_id, widget_class,
            type, revision, state_json, awaiting_json, updated_at)
          VALUES (${widget}, ${orgId}, ${chatOf("finance")}, ${message}, 'native', ${type}, 1,
            '{}', ${awaiting}, ${at})`;
      }
      refused(
        yield* withdraw("finance", "m-confirm"),
        "That message carries a Confirm card for money or mail, so nothing changed here. The card's own Cancel drops it; for mail, Cancel then asks Don't send.",
      );
      refused(
        yield* callAs("finance", "message_replace", { messageId: "m-confirm", body: "New" }),
        OWN_MESSAGE_REFUSALS.confirm,
      );
      refused(yield* withdraw("finance", "m-choice"), OWN_MESSAGE_REFUSALS.moreThanWords);

      // The turn lists what Rhea hasn't read and it may change, newest first.
      const turnOf = Effect.fn("test.turnOf")(function* () {
        const turn = yield* wake("finance");
        const stored = yield* sql<{ json: string }>`SELECT json FROM avalon_events
          WHERE org_id = ${orgId} AND wakeup_id = ${turn} ORDER BY rowid`;
        return yield* Effect.flatMap(AvalonLeadPrompt, (prompt) =>
          prompt.build({
            orgId,
            agentId: AvalonAgentId.make("finance"),
            wakeupId: turn,
            events: stored.map((row) => decodeEvent(JSON.parse(row.json))),
            memoryHead: "fixture",
            lane: { chatId: chatOf("finance"), mode: "reply" },
          }),
        ).pipe(Effect.provide(promptLayer));
      });
      const listed = unreadSection(yield* turnOf())!;
      assert.isTrue(listed.startsWith(UNREAD_RULE), listed);
      assert.include(
        listed,
        '- m-chase, 09:30: "Lumen Grove still owes INV-14 (₹85,000), 12 days late."',
      );
      assert.notInclude(listed, "m-confirm");
      assert.notInclude(listed, "m-choice");
      assert.isBelow(listed.indexOf("m-gst"), listed.indexOf("m-chase"));
      assert.notInclude(listed, "older ones");

      // Withdrawn: one quiet line for everyone, its words for the owner, out of the unread count.
      const unreadBefore = (yield* repo.unreadCounts(owner)).get(chatOf("finance"));
      const done = yield* withdraw("finance", "m-chase");
      assert.isTrue(done.ok, done.text);
      assert.deepStrictEqual(done.value, { messageId: "m-chase", withdrawn: true });
      assert.isTrue((yield* withdraw("finance", "m-chase")).ok, "the same retry answers as before");
      refused(
        yield* withdraw("finance", "m-chase", "Changed my mind"),
        OWN_MESSAGE_REFUSALS.withdrawn,
      );
      refused(
        yield* callAs("finance", "message_replace", { messageId: "m-chase", body: "New" }),
        OWN_MESSAGE_REFUSALS.withdrawn,
      );
      assert.strictEqual(
        (yield* repo.unreadCounts(owner)).get(chatOf("finance")),
        unreadBefore! - 1,
      );
      const history = yield* chats.history(owner, {
        chatId: chatOf("finance"),
        beforeSeq: 1000,
        limit: 100,
      });
      const line = history.messages.find((one) => one.messageId === chase.messageId)!;
      assert.strictEqual(line.body, "");
      assert.include(line.withdrawn!, { why: "Lumen Grove paid", said: chase.body });
      assert.notInclude(unreadSection(yield* turnOf())!, "m-chase");

      // Replaced: in place, marked updated, and named as a new post would be.
      const replaced = yield* callAs("finance", "message_replace", {
        messageId: "m-gst",
        body: "The October GST return is due Friday 27 Nov.",
      });
      assert.isTrue(replaced.ok, replaced.text);
      const replacedAt = iso(yield* Clock.currentTimeMillis);
      const [gst] = yield* sql<{ body: string; edited: string | null }>`SELECT body,
          edited_at AS edited FROM avalon_messages WHERE message_id = 'm-gst'`;
      assert.deepStrictEqual(gst, {
        body: "The October GST return is due Friday 27 Nov.",
        edited: replacedAt,
      });

      // Rhea only opening the chat leaves it Finance's to put right.
      const [latest] = yield* sql<{ seq: number; messageId: AvalonMessageId }>`SELECT seq,
          message_id AS "messageId" FROM avalon_messages WHERE chat_id = ${chatOf("finance")}
        ORDER BY seq DESC LIMIT 1`;
      yield* chats.markRead(owner, { chatId: chatOf("finance"), seq: latest!.seq });
      const again = yield* callAs("finance", "message_replace", {
        messageId: "m-gst",
        body: "The October GST return is due Friday 27 Nov, filed by Meera.",
      });
      assert.isTrue(again.ok, again.text);
      // Once Rhea reacts at or past it, it is hers as written: both tools refuse and name her.
      yield* chats.react(owner, { messageId: latest!.messageId, emoji: "❤️", on: true });
      const read = OWN_MESSAGE_REFUSALS.read("Rhea Rao");
      refused(yield* withdraw("finance", "m-gst"), read);
      refused(yield* callAs("finance", "message_replace", { messageId: "m-gst", body: "x" }), read);
      assert.isUndefined(unreadSection(yield* turnOf()), "no section once all is read");
    }).pipe(Effect.provide(layer)),
  ),
);

it.effect.each(["withdraw", "replace"] as const)(
  "can %s a whole reply from its second bubble",
  (action) =>
    Effect.gen(function* () {
      const { sql, say, wake, orgId } = yield* ambermill;
      const wakeupId = yield* wake("finance");
      yield* say("finance", "first", "The lead bubble.");
      yield* say("finance", "second", "The next bubble.");
      yield* sql`UPDATE avalon_messages SET source_wakeup_id = ${wakeupId},
      client_message_id = CASE message_id WHEN 'first' THEN 'send:reply:reply' ELSE 'send:reply:reply~b2' END,
      silent = (message_id = 'second') WHERE org_id = ${orgId} AND message_id IN ('first', 'second')`;
      const amended =
        action === "withdraw"
          ? yield* callAs("finance", "message_withdraw", {
              messageId: "second",
              why: "Now settled",
            })
          : yield* callAs("finance", "message_replace", { messageId: "second", body: "Settled." });
      assert.isTrue(amended.ok, amended.text);
      assert.deepStrictEqual(
        yield* sql`SELECT body, status, json_extract(withdrawn_json, '$.why') AS why
        FROM avalon_messages WHERE org_id = ${orgId} AND message_id IN ('first', 'second') ORDER BY seq`,
        [
          action === "withdraw"
            ? { body: "The lead bubble.", status: "deleted", why: "Now settled" }
            : { body: "Settled.", status: "posted", why: null },
          { body: "The next bubble.", status: "deleted", why: null },
        ],
      );
    }).pipe(Effect.provide(layer)),
);

it.effect("a question card goes with its message, and Waiting on you lets it go", () =>
  Effect.andThen(
    TestClock.setTime(IST_MON_0930),
    Effect.gen(function* () {
      const { sql, chats, repo, owner, orgId, chatOf, wake } = yield* ambermill;
      // Woken by Rhea's words, not a brief: a brief's messages are its page.
      const viom = yield* chats.send(owner, {
        chatId: chatOf("finance"),
        body: "VIOM?",
        clientMessageId: "m1",
      });
      yield* wake("finance", viom);
      const asked = yield* callAs("finance", "legacy_ask", {
        question: "Shall I draft VIOM's payment reminder for INV-8?",
        options: [{ label: "Draft it" }, { label: "Leave it" }],
        default: "Draft it",
        about: ["INV-8"],
        intent: "draft payment reminder",
      });
      assert.isTrue(asked.ok, asked.text);
      assert.lengthOf(yield* repo.listOpenWaiting({ orgId, personId: owner.personId }), 1);
      const [card] = yield* sql<{ messageId: string }>`SELECT COALESCE(w.message_id,
          (SELECT m.message_id FROM avalon_messages m WHERE m.widget_id = w.widget_id)) AS "messageId"
        FROM avalon_questions q JOIN avalon_widgets w ON w.widget_id = COALESCE(q.widget_id, q.raise_widget_id)
        WHERE q.question_id = ${asked.value.question as string}`;
      const gone = yield* callAs("finance", "message_withdraw", {
        messageId: card!.messageId,
        why: "VIOM paid this morning",
      });
      assert.isTrue(gone.ok, gone.text);
      const [question] = yield* sql<{ state: string }>`SELECT state FROM avalon_questions
        WHERE question_id = ${asked.value.question as string}`;
      assert.notStrictEqual(question!.state, "open");
      assert.lengthOf(yield* repo.listOpenWaiting({ orgId, personId: owner.personId }), 0);
    }).pipe(Effect.provide(layer)),
  ),
);

it.effect("a turn shows the newest unread and counts the rest", () =>
  Effect.andThen(
    TestClock.setTime(IST_MON_0930),
    Effect.gen(function* () {
      const { sql, orgId, chatOf, say, wake } = yield* ambermill;
      for (let n = 1; n <= OWN_UNREAD_SHOWN + 3; n++) yield* say("finance", `m-${n}`, `Note ${n}`);
      const turn = yield* wake("finance");
      const stored = yield* sql<{ json: string }>`SELECT json FROM avalon_events
        WHERE org_id = ${orgId} AND wakeup_id = ${turn} ORDER BY rowid`;
      const built = yield* Effect.flatMap(AvalonLeadPrompt, (prompt) =>
        prompt.build({
          orgId,
          agentId: AvalonAgentId.make("finance"),
          wakeupId: turn,
          events: stored.map((row) => decodeEvent(JSON.parse(row.json))),
          memoryHead: "fixture",
          lane: { chatId: chatOf("finance"), mode: "reply" },
        }),
      ).pipe(Effect.provide(promptLayer));
      const listed = unreadSection(built)!;
      assert.lengthOf(
        listed.split("\n").filter((one) => one.startsWith("- m-")),
        OWN_UNREAD_SHOWN,
      );
      assert.include(listed, `- m-${OWN_UNREAD_SHOWN + 3},`);
      assert.notInclude(listed, "- m-3,");
      assert.include(listed, "And 3 older ones.");
    }).pipe(Effect.provide(layer)),
  ),
);

it.effect("the pulse tick does not wake a review of unread chat", () =>
  Effect.andThen(
    TestClock.setTime(IST_MON_0930),
    Effect.gen(function* () {
      const { sql, owner, orgId, say } = yield* ambermill;
      yield* sql`INSERT INTO avalon_records (org_id, record_id, register_id, key, title, owner_kind,
        owner_id, created_by_kind, origin_key, created_at, updated_at, fields_json)
        VALUES (${orgId}, 'rec-inv12', 'invoices', 'INV-12', 'Example retainer', 'person',
          ${owner.personId}, 'person', 'inv12', 0, 0, '{}')`;
      yield* say("finance", "reply-first", "Loading slot is 11:00.");
      yield* say("finance", "reply-rest", "INV-12 is still unpaid.");
      yield* sql`UPDATE avalon_messages SET source_wakeup_id = 'unread-turn',
        client_message_id = CASE message_id WHEN 'reply-first' THEN 'send:reply:unread'
          ELSE 'send:reply:unread~b2' END,
        silent = CASE message_id WHEN 'reply-first' THEN 0 ELSE 1 END
        WHERE org_id = ${orgId} AND message_id IN ('reply-first', 'reply-rest')`;
      yield* sql`INSERT INTO avalon_record_changes (org_id, record_id, rev, at, actor_kind,
        actor_id, via, kind, fields_json)
        VALUES (${orgId}, 'rec-inv12', 2, ${IST_MON_0930 + HOUR}, 'person',
          ${owner.personId}, 'owner', 'updated', '[{"field":"state","from":"waiting","to":"done"}]')`;
      const due = IST_MON_0930 + 2 * HOUR;
      yield* TestClock.setTime(due);
      const services = Option.getOrThrow((yield* Avalon.AvalonServer).services);
      yield* tick(orgId, due).pipe(Effect.provide(services));
      assert.deepStrictEqual(
        yield* sql`SELECT 1 FROM avalon_events WHERE org_id = ${orgId} AND dedupe_key LIKE 'review:%'`,
        [],
      );
    }).pipe(Effect.provide(layer)),
  ),
);

const cardOn = (orgId: string, chatId: string, message: string, widget: string, type: string) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql`INSERT INTO avalon_widgets (widget_id, org_id, chat_id, message_id, widget_class,
        type, revision, state_json, awaiting_json, updated_at)
      VALUES (${widget}, ${orgId}, ${chatId}, ${message}, 'native', ${type}, 1, '{}', '[]', ${at})`,
  );

it.effect("an agent changes only a plain message of its own that no one has read", () =>
  Effect.andThen(
    TestClock.setTime(IST_MON_0930),
    Effect.gen(function* () {
      const { sql, owner, orgId, chatOf, say, wake } = yield* ambermill;
      const chat = chatOf("finance");
      const withdraw = (messageId: string) =>
        callAs("finance", "message_withdraw", { messageId, why: "Lumen Grove paid" });
      const replace = (messageId: string) =>
        callAs("finance", "message_replace", { messageId, body: "Lumen Grove paid on Friday." });
      const refused = (result: { ok: boolean; text: string }, text: string, what: string) => {
        assert.isFalse(result.ok, `${what}: ${result.text}`);
        assert.include(result.text, text, what);
      };
      const turn = yield* wake("finance");

      // More than words: a card that is not its own open question, a draft sent up, a file, a figure.
      for (const [message, widget, type] of [
        ["m-task", "w-task", "task"],
        ["m-worker", "w-worker", "worker"],
        ["m-chart", "w-chart", "chart"],
        ["m-statement", "w-statement", "bank_statement"],
      ] as const) {
        yield* say("finance", message, "Here it is.");
        yield* cardOn(orgId, chat, message, widget, type);
      }
      yield* say("finance", "m-draft", "Draft reminder for Lumen Grove.");
      yield* cardOn(orgId, chat, "m-draft", "w-draft", "choice");
      yield* sql`INSERT INTO avalon_questions (question_id, org_id, agent_id, person_id, chat_id, kind,
          widget_id, question, safe, asked_at, due_at, act_at, state, draft_json)
        VALUES ('q-draft', ${orgId}, 'finance', ${owner.personId}, ${chat}, 'card', 'w-draft',
          'Send this reminder?', 0, 0, 0, 0, 'open', '{"doc":"d-1"}')`;
      for (const [message, column, value] of [
        ["m-file", "attachments_json", '[{"id":"a-1"}]'],
        ["m-figure", "embeds_json", '[{"figure":"f-1"}]'],
        ["m-page", "form", "brief"],
      ] as const) {
        yield* say("finance", message, "Here it is.");
        yield* sql`UPDATE avalon_messages SET ${sql.literal(column)} = ${value}
          WHERE message_id = ${message}`;
      }
      for (const message of [
        "m-task",
        "m-worker",
        "m-chart",
        "m-statement",
        "m-draft",
        "m-file",
        "m-figure",
        "m-page",
      ]) {
        refused(
          yield* withdraw(message),
          OWN_MESSAGE_REFUSALS.moreThanWords,
          `withdraw ${message}`,
        );
        refused(yield* replace(message), OWN_MESSAGE_REFUSALS.moreThanWords, `replace ${message}`);
      }
      const [draft] = yield* sql<{ state: string }>`SELECT state FROM avalon_questions
        WHERE question_id = 'q-draft'`;
      assert.strictEqual(draft!.state, "open");

      // A teammate's words an agent carried are theirs.
      yield* say("finance", "m-relay", "Meera asks: can INV-14 wait a week?");
      yield* sql`UPDATE avalon_messages SET relay_json = '{"personId":"meera","said":"can INV-14 wait"}'
        WHERE message_id = 'm-relay'`;
      refused(yield* withdraw("m-relay"), OWN_MESSAGE_REFUSALS.person, "withdraw relay");
      refused(yield* replace("m-relay"), OWN_MESSAGE_REFUSALS.person, "replace relay");

      // A question asked in words rides on its message: replace waits, withdraw takes both.
      yield* say("finance", "m-ask", "Shall I chase Lumen Grove for INV-14 today?");
      const question = yield* Questions.recordTextQuestion({
        orgId,
        agentId: AvalonAgentId.make("finance"),
        chatId: chat,
        wakeupId: turn,
        question: "Shall I chase Lumen Grove for INV-14 today?",
        now: yield* Clock.currentTimeMillis,
      });
      refused(yield* replace("m-ask"), OWN_MESSAGE_REFUSALS.openQuestion, "replace text question");

      // Listed: only what it may change, newest first.
      const built = yield* Effect.flatMap(AvalonLeadPrompt, (prompt) =>
        prompt.build({
          orgId,
          agentId: AvalonAgentId.make("finance"),
          wakeupId: turn,
          events: [],
          memoryHead: "fixture",
          lane: { chatId: chat, mode: "reply" },
        }),
      ).pipe(Effect.provide(promptLayer));
      const listed = unreadSection(built)!;
      for (const message of ["m-task", "m-draft", "m-file", "m-page", "m-relay"])
        assert.notInclude(listed, `- ${message},`, message);
      assert.include(listed, "- m-ask,");

      const gone = yield* withdraw("m-ask");
      assert.isTrue(gone.ok, gone.text);
      const [asked] = yield* sql<{ state: string }>`SELECT state FROM avalon_questions
        WHERE question_id = ${question!}`;
      assert.strictEqual(asked!.state, "withdrawn");

      // After outside text, amending the agent's own unanswered message is allowed (inside-only);
      // the edit is marked on the message, so the edited body never counts as clean stored text.
      yield* say("finance", "m-plain", "INV-14 is 12 days late.");
      yield* say("finance", "m-plain-withdraw", "Draft update before email check.");
      yield* markOutside({ orgId, wakeupId: turn }, "mail-connection");
      const replacedAfter = yield* replace("m-plain");
      assert.isTrue(replacedAfter.ok, replacedAfter.text);
      const [editedRow] = yield* sql<{ editedAt: string | null }>`
        SELECT edited_at AS "editedAt" FROM avalon_messages
        WHERE org_id = ${orgId} AND message_id = 'm-plain'`;
      assert.isNotNull(editedRow?.editedAt ?? null);
      const withdrawnAfter = yield* withdraw("m-plain-withdraw");
      assert.isTrue(withdrawnAfter.ok, withdrawnAfter.text);

      // The writer's own check, past the gate: another agent, a system line, another company.
      yield* wake("finance");
      const services = Option.getOrThrow((yield* Avalon.AvalonServer).services);
      const direct = (agent: string, messageId: string) =>
        replaceOwn({
          orgId,
          agentId: AvalonAgentId.make(agent),
          wakeupId: turn,
          messageId: AvalonMessageId.make(messageId),
          body: "x",
          now: 0,
        }).pipe(Effect.provide(Layer.succeedContext(services)), Effect.flip);
      assert.strictEqual(
        (yield* direct("chief", "m-plain")).message,
        OWN_MESSAGE_REFUSALS.otherAuthor,
      );
      yield* Context.get(services, AvalonChatService).notice({
        audience: "chat",
        orgId,
        chatId: chat,
        messageId: AvalonMessageId.make("m-system"),
        body: "Finance joined.",
      });
      assert.strictEqual(
        (yield* direct("finance", "m-system")).message,
        OWN_MESSAGE_REFUSALS.otherAuthor,
      );
      refused(yield* withdraw("m-system"), OWN_MESSAGE_REFUSALS.otherAuthor, "system line");
      yield* sql`INSERT INTO avalon_orgs (org_id, name, created_at) VALUES ('elsewhere', 'Elsewhere', ${at})`;
      yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, last_seq, created_at)
        VALUES ('elsewhere-chat', 'elsewhere', 'team_group', 1, ${at})`;
      yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind,
          author_role, kind, body, mentions_json, status, created_at)
        VALUES ('m-elsewhere', 'elsewhere', 'elsewhere-chat', 1, 'system', 'member', 'system',
          'Elsewhere.', '[]', 'posted', ${at})`;
      refused(yield* withdraw("m-elsewhere"), OWN_MESSAGE_REFUSALS.unknown, "another company");
      assert.strictEqual(
        (yield* direct("finance", "m-elsewhere")).message,
        OWN_MESSAGE_REFUSALS.unknown,
      );
      // Out of the chat, its messages there are no longer its to change.
      yield* sql`UPDATE avalon_chat_members SET left_at = ${at} WHERE chat_id = ${chat}
        AND agent_id = 'finance'`;
      assert.strictEqual(
        (yield* direct("finance", "m-plain")).message,
        OWN_MESSAGE_REFUSALS.notMember,
      );
    }).pipe(Effect.provide(layer)),
  ),
);

it.effect(
  "a shared turn changes only what its history shows, and once answered is answered for good",
  () =>
    Effect.andThen(
      TestClock.setTime(IST_MON_0930),
      Effect.gen(function* () {
        const { sql, repo, owner, orgId, chatOf, say, wake } = yield* ambermill;
        const chat = chatOf("finance");
        const org = AvalonOrgId.make(orgId);
        yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
        VALUES ('dev', ${orgId}, 'dev', 'Dev Patel', ${at}, 'member')`;
        yield* sql`INSERT INTO avalon_records (org_id, record_id, register_id, key, title, owner_kind,
          owner_id, created_by_kind, origin_key, created_at, updated_at, fields_json)
        VALUES (${orgId}, 'rec-inv14', 'invoices', 'INV-14', 'Lumen Grove retainer', 'person',
          ${owner.personId}, 'person', 'inv14', 0, 0, '{"number":"INV/26-27/014"}')`;
        // Written for Rhea alone, before Dev joined.
        yield* say("finance", "m-old", "Rhea, your salary draft is ready.");
        const devMember = AvalonMemberId.make("dev-member");
        yield* repo.addMember({
          orgId,
          chatId: chat,
          memberId: devMember,
          principal: { _tag: "person", personId: AvalonPersonId.make("dev") },
          role: "member",
          joinedAt: at,
          leftAt: null,
          mutedUntil: null,
        });
        yield* say("finance", "m-new", "Lumen Grove still owes INV-14.", "chat");
        yield* say("finance", "m-later", "The site copy is due Friday.", "chat");
        const turn = yield* wake("finance");
        const withdraw = (messageId: string) =>
          callAs("finance", "message_withdraw", { messageId, why: "No longer so" });

        const built = yield* Effect.flatMap(AvalonLeadPrompt, (prompt) =>
          prompt.build({
            orgId,
            agentId: AvalonAgentId.make("finance"),
            wakeupId: turn,
            events: [],
            memoryHead: "fixture",
            lane: { chatId: chat, mode: "reply" },
          }),
        ).pipe(Effect.provide(promptLayer));
        const listed = unreadSection(built)!;
        assert.include(listed, "- m-new,");
        assert.notInclude(listed, "m-old");
        const old = yield* withdraw("m-old");
        assert.isFalse(old.ok, old.text);
        assert.include(old.text, OWN_MESSAGE_REFUSALS.unknown);

        // Dev sees the withdrawn line, never its words; Rhea sees both.
        const later = yield* withdraw("m-later");
        assert.isTrue(later.ok, later.text);
        const line = Option.getOrThrow(
          yield* repo.getMessage({ orgId: org, messageId: AvalonMessageId.make("m-later") }),
        );
        const [forDev] = yield* withLinks(
          org,
          { _tag: "person", personId: AvalonPersonId.make("dev") },
          [line],
        );
        assert.isUndefined(forDev!.withdrawn?.said);
        const [forRhea] = yield* withLinks(org, { _tag: "person", personId: owner.personId }, [
          line,
        ]);
        assert.strictEqual(forRhea!.withdrawn?.said, "The site copy is due Friday.");

        // Dev answered it, then left: it stays answered.
        const [mark] = yield* sql<{ seq: number }>`SELECT seq FROM avalon_messages
        WHERE message_id = 'm-new'`;
        yield* sql`INSERT INTO avalon_read_state (chat_id, member_id, org_id, last_read_seq,
          answered_seq, updated_at)
        VALUES (${chat}, ${devMember}, ${orgId}, ${mark!.seq}, ${mark!.seq}, ${at})`;
        yield* repo.leaveChat({ orgId, chatId: chat, memberId: devMember, leftAt: at });
        const left = yield* withdraw("m-new");
        assert.isFalse(left.ok, left.text);
        assert.include(left.text, OWN_MESSAGE_REFUSALS.read("Dev Patel"));
      }).pipe(Effect.provide(layer)),
    ),
);

it.effect("a rewrite keeps a held picture held, and decides only the addresses it adds", () =>
  Effect.andThen(
    TestClock.setTime(IST_MON_0930),
    Effect.gen(function* () {
      const { sql, orgId, say, wake } = yield* ambermill;
      const services = Option.getOrThrow((yield* Avalon.AvalonServer).services);
      const picture = (name: string) => `![${name}](https://cdn.example/${name}.png)`;
      const loads = (messageId: string) =>
        sql<{ address: string; load: string }>`SELECT address, load
          FROM avalon_message_outside_media
          WHERE org_id = ${orgId} AND message_id = ${messageId} AND kind = 'media'
          ORDER BY address`.pipe(
          Effect.map((rows) => Object.fromEntries(rows.map((row) => [row.address, row.load]))),
        );
      const turn = yield* wake("finance");
      const replace = (messageId: string, body: string) =>
        replaceOwn({
          orgId,
          agentId: AvalonAgentId.make("finance"),
          wakeupId: turn,
          messageId: AvalonMessageId.make(messageId),
          body,
          now: 0,
        }).pipe(Effect.provide(Layer.succeedContext(services)));

      // Posted by the server on a turn's behalf, so its picture waits for a tap.
      const first = `The proof: ${picture("proof")}`;
      yield* say("finance", "m-proof", first);
      assert.deepStrictEqual(yield* loads("m-proof"), {
        "https://cdn.example/proof.png": "tap",
      });

      // A clean turn rewrites it: the held picture stays held; the one it adds loads.
      yield* replace("m-proof", `${first} and the mock: ${picture("mock")}`);
      assert.deepStrictEqual(yield* loads("m-proof"), {
        "https://cdn.example/mock.png": "auto",
        "https://cdn.example/proof.png": "tap",
      });
      // Taken out, the held picture keeps its decision; put back by a later edit, it still waits.
      yield* replace("m-proof", `Only the mock: ${picture("mock")}`);
      assert.deepStrictEqual(yield* loads("m-proof"), {
        "https://cdn.example/mock.png": "auto",
        "https://cdn.example/proof.png": "tap",
      });
      yield* replace("m-proof", `${first} again`);
      assert.deepStrictEqual(yield* loads("m-proof"), {
        "https://cdn.example/proof.png": "tap",
      });
    }).pipe(Effect.provide(layer)),
  ),
);

it.effect(
  "an extension keeps a held picture held, and a turn that read outside holds what it adds",
  () =>
    Effect.andThen(
      TestClock.setTime(IST_MON_0930),
      Effect.gen(function* () {
        const { sql, repo, orgId, chatOf, say, wake } = yield* ambermill;
        const chat = chatOf("finance");
        const picture = (name: string) => `![${name}](https://cdn.example/${name}.png)`;
        const loads = (messageId: string) =>
          sql<{ address: string; load: string }>`SELECT address, load
          FROM avalon_message_outside_media
          WHERE org_id = ${orgId} AND message_id = ${messageId} AND kind = 'media'
          ORDER BY address`.pipe(
            Effect.map((rows) => Object.fromEntries(rows.map((row) => [row.address, row.load]))),
          );
        const turn = yield* wake("finance");
        const extend = (messageId: string, body: string) =>
          repo.extendAgentReply({
            orgId,
            chatId: chat,
            messageId: AvalonMessageId.make(messageId),
            agentId: AvalonAgentId.make("finance"),
            threadId: ThreadId.make("finance-thread"),
            wakeupId: turn,
            audience: "owner",
            body,
          });

        // Posted by the server on a turn's behalf, so its picture waits for a tap.
        const draft = `The draft: ${picture("draft")}`;
        yield* say("finance", "m-draft", draft);
        // One written protocol-relative is stored as `https:`, not as the words spell it.
        const longer = `${draft} and the cover: ${picture("cover")} ![early](//cdn.example/early.png)`;
        yield* extend("m-draft", longer);
        assert.deepStrictEqual(yield* loads("m-draft"), {
          "https://cdn.example/cover.png": "auto",
          "https://cdn.example/draft.png": "tap",
          "https://cdn.example/early.png": "auto",
        });

        // Once the turn has read outside content, what it adds waits for a tap.
        yield* markOutside({ orgId, wakeupId: turn }, "mail-connection");
        yield* extend("m-draft", `${longer} and the back: ${picture("back")}`);
        assert.deepStrictEqual(yield* loads("m-draft"), {
          "https://cdn.example/back.png": "tap",
          "https://cdn.example/cover.png": "auto",
          "https://cdn.example/draft.png": "tap",
          "https://cdn.example/early.png": "auto",
        });
      }).pipe(Effect.provide(layer)),
    ),
);

it.effect("a system line carrying an agent's words loads only as its composer's turn would", () =>
  Effect.andThen(
    TestClock.setTime(IST_MON_0930),
    Effect.gen(function* () {
      const { sql, orgId, chatOf, wake } = yield* ambermill;
      const services = Option.getOrThrow((yield* Avalon.AvalonServer).services);
      const chats = Context.get(services, AvalonChatService);
      const load = (messageId: string) =>
        sql<{ load: string }>`SELECT load FROM avalon_message_outside_media
          WHERE org_id = ${orgId} AND message_id = ${messageId} AND kind = 'media'`.pipe(
          Effect.map((rows) => rows.map((row) => row.load)),
        );
      const notice = (
        messageId: string,
        composedIn?: { agentId: AvalonAgentId; wakeupId: string },
      ) =>
        chats.notice({
          audience: "chat",
          orgId,
          chatId: chatOf("finance"),
          messageId: AvalonMessageId.make(messageId),
          body: `Task finished: ![result](https://cdn.example/${messageId}.png)`,
          ...(composedIn === undefined ? {} : { composedIn }),
        });
      const finance = AvalonAgentId.make("finance");

      // Whose words these are is unknown: it waits.
      yield* notice("m-news");
      assert.deepStrictEqual(yield* load("m-news"), ["tap"]);
      // Named as a clean turn's words, it loads.
      const turn = yield* wake("finance");
      yield* notice("m-clean", { agentId: finance, wakeupId: turn });
      assert.deepStrictEqual(yield* load("m-clean"), ["auto"]);
      // Named as the words of a turn that read outside content, it waits.
      yield* markOutside({ orgId, wakeupId: turn }, "mail-connection");
      yield* notice("m-outside", { agentId: finance, wakeupId: turn });
      assert.deepStrictEqual(yield* load("m-outside"), ["tap"]);
    }).pipe(Effect.provide(layer)),
  ),
);

it.effect(
  "words put in place after reading a mail say so to the person; a later clean edit keeps it",
  () =>
    Effect.andThen(
      TestClock.setTime(IST_MON_0930),
      Effect.gen(function* () {
        const { repo, orgId, say, wake } = yield* ambermill;
        const turn = yield* wake("finance");
        yield* say("finance", "m-terms", "Lumen Grove's terms are 30 days.");
        yield* markOutside({ orgId, wakeupId: turn }, "mail-connection", [
          {
            k: "mail",
            id: "mail-connection",
            from: "Lena Rao <lena@brightwell.example>",
            subject: "New terms",
          },
        ]);
        const replaced = yield* callAs("finance", "message_replace", {
          messageId: "m-terms",
          body: "Lumen Grove's terms are now 45 days.",
        });
        assert.isTrue(replaced.ok, replaced.text);
        const read = () =>
          repo
            .getMessage({ orgId, messageId: AvalonMessageId.make("m-terms") })
            .pipe(Effect.map(Option.getOrThrow));
        const after = yield* read();
        assert.strictEqual(
          after.body,
          "Lumen Grove's terms are now 45 days.",
          "its words are its own",
        );
        assert.strictEqual(
          after.afterReading,
          "mail from Lena Rao <lena@brightwell.example>: New terms",
        );

        // A later turn that read nothing keeps what the words still follow.
        yield* wake("finance");
        const again = yield* callAs("finance", "message_replace", {
          messageId: "m-terms",
          body: "Lumen Grove's terms are now 45 days, from December.",
        });
        assert.isTrue(again.ok, again.text);
        assert.strictEqual(
          (yield* read()).afterReading,
          "mail from Lena Rao <lena@brightwell.example>: New terms",
        );
      }).pipe(Effect.provide(layer)),
    ),
);

it.effect(
  "a replaced message keeps its after-reading label through a clean rewrite, naming at most eight sources",
  () =>
    Effect.andThen(
      TestClock.setTime(IST_MON_0930),
      Effect.gen(function* () {
        const { chats, repo, owner, orgId, chatOf, say, wake } = yield* ambermill;
        const asked = yield* chats.send(owner, {
          chatId: chatOf("finance"),
          body: "Put the terms right when you know them.",
          clientMessageId: "ask-terms",
        });
        const read = () =>
          repo
            .getMessage({ orgId, messageId: AvalonMessageId.make("m-terms") })
            .pipe(Effect.map((one) => Option.getOrThrow(one).afterReading));
        for (const n of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]) {
          const turn = yield* wake("finance");
          if (n === 1) yield* say("finance", "m-terms", "Lumen Grove's terms are 30 days.");
          yield* markOutside({ orgId, wakeupId: turn }, "mail-connection", [
            { k: "mail", id: "mail-connection", from: "Invented Sender", subject: `Terms ${n}` },
          ]);
          const replaced = yield* callAs("finance", "message_replace", {
            messageId: "m-terms",
            body: `Lumen Grove's terms are now ${30 + n} days.`,
          });
          assert.isTrue(replaced.ok, replaced.text);
        }
        const label = (yield* read()) ?? "";
        assert.lengthOf(label.split("; "), 8, label);
        assert.include(label, "Terms 1");

        // Her own typed words wake a turn that read nothing; it rewrites every line, and the
        // label stays: those words were in front of it when it wrote.
        yield* wake("finance", asked);
        const clean = yield* callAs("finance", "message_replace", {
          messageId: "m-terms",
          body: "Ask Meera for the current payment schedule.",
        });
        assert.isTrue(clean.ok, clean.text);
        assert.strictEqual(yield* read(), label);
      }).pipe(Effect.provide(layer)),
    ),
);

it.effect(
  "a replaced message in a chat that can later show its history to others names only the kind of read",
  () =>
    Effect.andThen(
      TestClock.setTime(IST_MON_0930),
      Effect.gen(function* () {
        const { sql, repo, orgId, chatOf, say, wake } = yield* ambermill;
        // Only the owner is in it now, but a group or task chat may show earlier messages to
        // someone added later (`recordJoin`): its label can't name the mail.
        yield* sql`UPDATE avalon_chats SET kind = 'team_group', direct_key = NULL
          WHERE org_id = ${orgId} AND chat_id = ${chatOf("finance")}`;
        const turn = yield* wake("finance");
        yield* say("finance", "m-group", "Lumen Grove's terms are 30 days.");
        yield* markOutside({ orgId, wakeupId: turn }, "mail-connection", [
          { k: "mail", id: "mail-connection", from: "Invented Sender", subject: "New terms" },
        ]);
        const replaced = yield* callAs("finance", "message_replace", {
          messageId: "m-group",
          body: "Lumen Grove's terms are now 45 days.",
        });
        assert.isTrue(replaced.ok, replaced.text);
        const after = Option.getOrThrow(
          yield* repo.getMessage({ orgId, messageId: AvalonMessageId.make("m-group") }),
        );
        assert.strictEqual(after.afterReading, "a mail");
      }).pipe(Effect.provide(layer)),
    ),
);
