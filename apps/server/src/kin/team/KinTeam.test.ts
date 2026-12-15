import { withWorkLimitsForTest } from "../agentWorkLimits.testkit.ts";
import { markPrivate, startedBy } from "../connections/privateTurn.ts";
import { pairSession } from "../auth/ProofKeySessions.testkit.ts";
import { kinSecretsTest } from "../lead/layer.testkit.ts";
import { assert, it } from "@effect/vitest";
import {
  AuthSessionId,
  AuthStandardClientScopes,
  EnvironmentId,
  KinAgentId,
  type KinChatId,
  KinMemoryItemId,
  KinMessageId,
  KinPersonId,
  KinWakeupId,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as Scope from "effect/Scope";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { McpSchema, McpServer } from "effect/ai";

import { SessionStore } from "../../auth/SessionStore.ts";
import { McpInvocationContext, type McpInvocationScope } from "../../mcp/McpInvocationContext.ts";
import * as McpHttpServer from "../../mcp/McpHttpServer.ts";
import { liveThreadShell } from "../../mcp/McpToolAccess.testkit.ts";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import { KinChatRepository } from "../chat/KinChatRepository.ts";
import { KinChatService } from "../chat/KinChatService.ts";
import { KinGroups } from "../chat/KinGroups.ts";
import { KinIdentity } from "../chat/KinIdentity.ts";
import { environment } from "../chat/TaskCard.testkit.ts";
import { authorityLayer, startAgentWakeup } from "../chat/WakeupAuthority.testkit.ts";
import { withoutBackgroundLoops } from "../backgroundLoops.ts";
import * as Kin from "../layer.ts";
import { agentServices } from "../mcp/KinChatToolkit.ts";
import * as KinToolGate from "../mcp/KinToolGate.ts";
import { wakeEvent } from "../lead/ChatWake.ts";
import * as Handoff from "../lead/Handoff.ts";
import {
  inheritOutside,
  markOutside,
  outsideStamp,
  stampReads,
  storedStamp,
} from "../lead/OutsideContent.ts";
import { KinEventQueue } from "../lead/KinEventQueue.ts";
import { hashedEventId } from "../lead/eventIds.ts";
import { LeadMemory } from "../lead/LeadMemory.ts";
import { KinMemoryChanges } from "../memory/MemoryChanges.ts";
import type { KinDecision } from "../memory/MemoryWriter.ts";
import { handlers as leadHandlers } from "../lead/mcp/handlers.ts";
import { KinLeadToolkit } from "../lead/mcp/tools.ts";
import { KinStop } from "../lead/KinStop.ts";
import { laneFor } from "../reply/replyLane.ts";
import * as People from "../people/KinPeople.ts";
import * as Team from "./KinTeam.ts";
import { teamTurnFacts } from "./prompt.ts";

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

const kinServices = Layer.unwrap(
  Effect.gen(function* () {
    const services = Option.getOrThrow((yield* Kin.KinServer).services);
    return Layer.mergeAll(
      Handoff.layer,
      Team.layer,
      People.layer.pipe(
        Layer.provide(
          Layer.mock(SessionStore)({ cookieName: "fixture-session", legacyCookieName: undefined }),
        ),
      ),
      Layer.mock(LeadMemory)({}),
    ).pipe(Layer.provideMerge(Layer.succeedContext(services)));
  }),
);
const layer = Layer.mergeAll(
  McpHttpServer.toolkitRegistration(KinLeadToolkit, leadHandlers),
  KinToolGate.layer,
).pipe(
  Layer.provideMerge(McpHttpServer.layerInProcessMcpServer),
  Layer.provideMerge(kinServices),
  Layer.provideMerge(
    Layer.mock(ThreadManagement.ThreadManagementService)({
      getThreadShell: (id) => Effect.succeed({ ...liveThreadShell(id), providerInstanceId }),
    }),
  ),
  Layer.provideMerge(
    Kin.layer.pipe(
      Layer.provide(kinSecretsTest),
      Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ KIN_ENABLED: true }))),
      Layer.provideMerge(environment),
    ),
  ),
  Layer.provideMerge(authorityLayer),
  Layer.provideMerge(kinSecretsTest),
  Layer.provide(withoutBackgroundLoops),
);

/** A tool call exactly as an agent's provider sends it: its JSON answer, or its refusal. */
const callAs = Effect.fn("test.callAs")(function* (
  agent: string,
  name: string,
  args: Record<string, unknown>,
) {
  const server = yield* McpServer.McpServer;
  const identity = Context.get(Option.getOrThrow((yield* Kin.KinServer).services), KinIdentity);
  const result = yield* server
    .callTool({ name, arguments: args })
    .pipe(
      Effect.provideService(McpInvocationContext, scopeOf(agent)),
      Effect.provideService(KinIdentity, identity),
      Effect.provideService(McpSchema.McpServerClient, client),
    );
  const text = result.content.find((item) => item.type === "text")?.text ?? "{}";
  return { ok: result.isError !== true, value: JSON.parse(text) as Record<string, unknown> };
});

/**
 * Ambermill Studio (invented): Rhea owns it, Meera co-owns it, Dev is a member. Four agents:
 * the Chief of staff (the team agent), Finance, Social and Growth, each with a chat with Rhea.
 */
const ambermill = Effect.gen(function* () {
  const services = Option.getOrThrow((yield* Kin.KinServer).services);
  const identity = Context.get(services, KinIdentity);
  const chats = Context.get(services, KinChatService);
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
  yield* sql`UPDATE kin_people SET display_name = 'Rhea Rao' WHERE person_id = ${owner.personId}`;
  for (const [id, name, access] of [
    ["meera", "Meera Shah", "co_owner"],
    ["dev", "Dev Malhotra", "member"],
  ] as const)
    yield* sql`INSERT INTO kin_people (person_id, org_id, handle, display_name, created_at, access)
      VALUES (${id}, ${orgId}, ${id}, ${name}, ${at}, ${access})`;
  const person = (id: string) => ({
    _tag: "person" as const,
    orgId,
    personId: KinPersonId.make(id),
  });
  const chatOf = new Map<string, KinChatId>();
  for (const [id, name, domain] of [
    ["chief", "Chief of staff", "chief-of-staff"],
    ["finance", "Finance", "finance"],
    ["social", "Social", "social"],
    ["growth", "Growth", "growth"],
  ] as const) {
    const agentId = KinAgentId.make(id);
    const threadId = ThreadId.make(`${id}-thread`);
    yield* sql`INSERT INTO kin_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
      VALUES (${agentId}, ${orgId}, ${name}, 'lead', ${owner.personId}, ${at})`;
    yield* identity.registerAgentThread({ orgId, agentId, threadId });
    const chatId = (yield* chats.createDirect(owner, { orgId, agentId })).chatId;
    chatOf.set(id, chatId);
    yield* sql`INSERT INTO kin_leads (agent_id, org_id, name, level_since, thread_id, models_json,
        worker_projects_json, owner_chat_id, domain)
      VALUES (${agentId}, ${orgId}, ${name}, 0, ${threadId}, '{}', '[]', ${chatId}, ${domain})`;
  }
  yield* sql`INSERT INTO kin_team_agents (org_id, agent_id, set_by, set_at)
    VALUES (${orgId}, 'chief', ${owner.personId}, 0)`;
  /** A turn of `agent`'s, woken on `message` or, without one, on Kin's own event. */
  const wake = Effect.fn("test.wake")(function* (
    agent: string,
    message?: Effect.Success<ReturnType<typeof chats.send>>,
  ) {
    return yield* startAgentWakeup({
      orgId,
      agentId: KinAgentId.make(agent),
      threadId: ThreadId.make(`${agent}-thread`),
      ...(message === undefined ? {} : { message }),
    });
  });
  return { sql, chats, owner, orgId, person, chatOf: (id: string) => chatOf.get(id)!, wake };
});

const roomRows = (sql: SqlClient.SqlClient, orgId: string) =>
  sql<{ author: string | null; intent: string | null; body: string }>`SELECT l.name AS author,
      m.intent, m.body FROM kin_messages m
    JOIN kin_chats c ON c.org_id = m.org_id AND c.chat_id = m.chat_id AND c.team_id = 'team-room'
    LEFT JOIN kin_leads l ON l.org_id = m.org_id AND l.agent_id = m.author_agent_id
    WHERE m.org_id = ${orgId} AND m.status = 'posted' ORDER BY m.seq`;
const teamWakes = (sql: SqlClient.SqlClient, orgId: string) =>
  sql<{ agent: string; key: string; priority: string }>`SELECT agent_id AS agent,
      dedupe_key AS key, priority FROM kin_events
    WHERE org_id = ${orgId} AND dedupe_key LIKE 'team:%' ORDER BY rowid`;
const discussion = (sql: SqlClient.SqlClient, orgId: string) =>
  sql<{ state: string; final: number; told: number | null; turn: string | null }>`SELECT state,
      final, told_at AS told, turn_json AS turn FROM kin_discussions
    WHERE org_id = ${orgId} ORDER BY created_at DESC LIMIT 1`.pipe(Effect.map((rows) => rows[0]!));
const relayed = (sql: SqlClient.SqlClient, orgId: string, chatId: KinChatId) =>
  sql<{
    body: string;
    relay: string | null;
    discussion: string | null;
    silent: number;
  }>`SELECT body,
      relay_json AS relay, discussion_id AS discussion, silent FROM kin_messages
    WHERE org_id = ${orgId} AND chat_id = ${chatId} AND relay_json IS NOT NULL ORDER BY seq`;

// conversations.md, the brochure: Rhea asks Social to settle the print run with the team. Social
// opens it naming Finance, whose call it is; Growth pitches in uninvited; Finance widens the
// question once and decides; Growth objects once; Finance decides again; Rhea hears it in one
// line in Social's chat, once, with what was changed.
it.effect("a discussion the owner asked for runs its turns, ends, and is told once", () =>
  Effect.andThen(
    TestClock.setTime(Date.UTC(2026, 10, 16, 6)),
    Effect.gen(function* () {
      const { sql, chats, owner, orgId, person, chatOf, wake } = yield* ambermill;
      // What memory is asked to save; the writer itself is MemoryWriter's to test.
      const decisions: Array<KinDecision> = [];
      const saved = yield* Deferred.make<void>();
      yield* Context.get(
        Option.getOrThrow((yield* Kin.KinServer).services),
        KinMemoryChanges,
      ).attachWriter({
        undo: () => Effect.die("unused"),
        relabel: () => Effect.die("unused"),
        retire: () => Effect.die("unused"),
        restore: () => Effect.die("unused"),
        items: () => Effect.succeed([]),
        recordDecision: (_org, decision) =>
          Effect.sync(() => decisions.push(decision)).pipe(
            Effect.andThen(Deferred.succeed(saved, undefined)),
            Effect.as({ recorded: true }),
          ),
      });
      const ask = yield* chats.send(owner, {
        chatId: chatOf("social"),
        body: "Settle the brochure print run with the team.",
        clientMessageId: "ask",
      });
      yield* wake("social", ask);
      // No discussion is open yet: the refusal names the tool that starts one.
      const none = yield* callAs("social", "team_say", { text: "Hi", intent: "answer" });
      assert.isFalse(none.ok);
      assert.include(JSON.stringify(none.value), "No Team-room discussion is open. team_open");
      const opened = yield* callAs("social", "team_open", {
        topic: "Brochure print run",
        question: "How many brochures do we print for the Kochi expo?",
        decider: "Finance",
        text: "The printer quotes ₹38 a copy for 400. I'd print 400 for the expo stand.",
      });
      assert.isTrue(opened.ok, JSON.stringify(opened.value));
      assert.deepStrictEqual(opened.value, {
        discussion: "TD-1",
        next: "Finance",
        state: "open",
      });
      // Finance is woken first; nobody else is, and nothing rings.
      assert.deepStrictEqual(
        (yield* teamWakes(sql, orgId)).map(({ agent, priority }) => [agent, priority]),
        [["finance", "P1"]],
      );
      // Finance's chat shows the request on Rhea's side, sent by Social.
      const sent = yield* relayed(sql, orgId, chatOf("finance"));
      assert.lengthOf(sent, 1);
      assert.include(sent[0]!.body, "How many brochures do we print for the Kochi expo?");
      assert.deepStrictEqual(JSON.parse(sent[0]!.relay!), { kind: "sent_by", agentId: "social" });
      assert.strictEqual(sent[0]!.silent, 1);
      // Where Rhea asked, one quiet line says the discussion started and names it.
      const started = yield* sql<{ body: string; discussion: string; silent: number }>`SELECT body,
          discussion_id AS discussion, silent FROM kin_messages
        WHERE org_id = ${orgId} AND chat_id = ${chatOf("social")} AND discussion_id IS NOT NULL
          AND relay_json IS NULL ORDER BY seq`;
      assert.deepStrictEqual(started, [
        {
          body: "Started a Team room discussion: Brochure print run",
          discussion: "TD-1",
          silent: 1,
        },
      ]);

      // Not Finance's turn yet for Growth: refused, and nothing posts.
      yield* wake("growth");
      const early = yield* callAs("growth", "team_say", { text: "Hi", intent: "answer" });
      assert.isFalse(early.ok);
      assert.include(
        JSON.stringify(early.value),
        "It isn't your turn in any Team-room discussion.",
      );

      // Finance read the printer's page before it answered: the turn it wakes carries that read.
      const financeWake = yield* wake("finance");
      yield* markOutside({ orgId, wakeupId: financeWake }, "web:printer.example");
      const answer = yield* callAs("finance", "team_say", {
        text: "₹15,200 for 400 is over the ₹12,000 print budget. 300 copies fit at ₹11,400.",
        intent: "answer",
      });
      assert.isTrue(answer.ok, JSON.stringify(answer.value));
      const [posted] = yield* sql<{ wakeup: string | null }>`SELECT source_wakeup_id AS wakeup
        FROM kin_messages WHERE org_id = ${orgId} AND discussion_id = 'TD-1'
          AND author_agent_id = 'finance'`;
      assert.strictEqual(posted?.wakeup, financeWake);
      // Social answers (it spoke last); Growth, whose lane "expo" leads touch, may pitch in once.
      const keys = (yield* teamWakes(sql, orgId)).map(({ key }) => key);
      assert.match(keys.at(-1)!, /^team:TD-1:\d+:social:named$/);
      const marks = yield* sql<{ key: string; source: string | null }>`SELECT e.dedupe_key AS key,
          o.outside_from AS source FROM kin_events e LEFT JOIN kin_event_outside o
          ON o.org_id = e.org_id AND o.event_id = e.event_id
        WHERE e.org_id = ${orgId} AND e.dedupe_key LIKE 'team:%' ORDER BY e.rowid`;
      // Social's opening words read nothing, so nothing marked them before Finance's read.
      assert.deepStrictEqual(stampReads(marks.at(-1)!.source ?? ""), [
        { k: "web", host: "printer.example" },
      ]);

      yield* wake("social");
      const back = yield* callAs("social", "team_say", {
        text: "300 runs out by day two; the expo has 900 visitors and our leads come from it.",
        intent: "objection",
      });
      assert.isTrue(back.ok, JSON.stringify(back.value));
      const pitched = (yield* teamWakes(sql, orgId)).filter(({ key }) => /:pitch_in$/.test(key));
      assert.lengthOf(pitched, 1);
      assert.strictEqual(pitched[0]!.agent, "growth");
      assert.strictEqual(pitched[0]!.priority, "P2");

      // Growth, uninvited, pitches in first; then the decider answers and widens the question.
      assert.match(JSON.parse((yield* discussion(sql, orgId)).turn!).kind, /^pitch_in$/);
      yield* wake("growth");
      const pitch = yield* callAs("growth", "team_say", {
        text: "Last expo, 40 of 60 leads took a brochure. 400 is right.",
        intent: "answer",
      });
      assert.isTrue(pitch.ok, JSON.stringify(pitch.value));
      let holder = JSON.parse((yield* discussion(sql, orgId)).turn!) as { agentId: string };
      assert.strictEqual(holder.agentId, "finance");
      yield* wake("finance");
      const widened = yield* callAs("finance", "team_say", {
        text: "Then the question is the budget, not the count.",
        intent: "answer",
        widen: "Do we raise the expo print budget, and to how much?",
      });
      assert.isTrue(widened.ok, JSON.stringify(widened.value));
      // Widened once: a second widening is refused whoever holds the turn.
      holder = JSON.parse((yield* discussion(sql, orgId)).turn!) as { agentId: string };
      yield* wake(holder.agentId);
      const again = yield* callAs(holder.agentId, "team_say", {
        text: "Widening twice.",
        intent: "answer",
        widen: "Something else",
      });
      assert.isFalse(again.ok);

      // Growth answers the wider question, to Finance by name; Finance decides.
      assert.strictEqual(holder.agentId, "growth");
      const raise = yield* callAs("growth", "team_say", {
        text: "Raise it to ₹15,200: one extra client from the expo pays for it ten times over.",
        intent: "answer",
        to: ["Finance"],
      });
      assert.isTrue(raise.ok, JSON.stringify(raise.value));
      // Finance's deciding turn raises the budget: Kin's record of changes, not its own list.
      const deciding = yield* passedTurn(sql, orgId, "finance", yield* wake("finance"));
      yield* sql`INSERT OR IGNORE INTO kin_registers (org_id, register_id, name, key_prefix,
          built_in, created_at) VALUES (${orgId}, 'work', 'Work', 'W', 1, 0)`;
      yield* sql`INSERT INTO kin_records (org_id, record_id, register_id, key, title, owner_kind,
          owner_id, sensitive, created_by_kind, origin_key, created_at, updated_at)
        VALUES (${orgId}, 'w-budget', 'work', 'W-90', 'Raise the expo print budget to ₹15,200',
          'agent', 'finance', 0, 'agent', 'w-budget', 0, 0)`;
      yield* sql`INSERT INTO kin_record_changes (org_id, record_id, rev, at, actor_kind, actor_id,
          via, kind, fields_json, wakeup_id)
        VALUES (${orgId}, 'w-budget', 1, 0, 'agent', 'finance', 'lead', 'created', '{}', ${deciding})`;
      const decided = yield* callAs("finance", "team_say", {
        text: "Raise the print budget to ₹15,200 and print 400.",
        intent: "decision",
        end: "decide",
        outcome: "Print 400 brochures for the Kochi expo; print budget raised to ₹15,200.",
      });
      assert.isTrue(decided.ok, JSON.stringify(decided.value));
      const objector = JSON.parse((yield* discussion(sql, orgId)).turn!) as {
        agentId: string;
        kind: string;
      };
      assert.strictEqual(objector.kind, "object");
      // Decided but open to its one objection: the room's messages still say it is going.
      const [roomNow] = yield* sql<{ chatId: KinChatId }>`SELECT chat_id AS "chatId"
        FROM kin_chats WHERE org_id = ${orgId} AND team_id = 'team-room'`;
      const going = (yield* chats.history(owner, {
        chatId: roomNow!.chatId,
        beforeSeq: 1_000,
        limit: 100,
      })).messages.filter((message) => message.discussionId === "TD-1");
      assert.isNotEmpty(going);
      assert.isTrue(going.every((message) => message.discussionOpen === true));
      yield* wake(objector.agentId);
      const objected = yield* callAs(objector.agentId, "team_say", {
        text: "Fine on count, but book the printer by Friday or the price goes up.",
        intent: "objection",
      });
      assert.isTrue(objected.ok, JSON.stringify(objected.value));
      // Nobody objects twice: the objection is spent.
      for (let i = 0; i < 4 && (yield* discussion(sql, orgId)).final === 0; i++) {
        const holder = JSON.parse((yield* discussion(sql, orgId)).turn!) as { agentId: string };
        yield* wake(holder.agentId);
        const said = yield* callAs(holder.agentId, "team_say", {
          text: "Booking the printer for Thursday. Decided.",
          intent: "decision",
          end: "decide",
          outcome:
            "Print 400 brochures for the Kochi expo, printer booked for Thursday; budget ₹15,200.",
        });
        if (!said.ok) {
          yield* (yield* Team.KinTeam).wakeupEnded({
            orgId,
            agentId: KinAgentId.make(holder.agentId),
            wakeupId: yield* passedTurn(sql, orgId, holder.agentId, yield* wake(holder.agentId)),
          });
        }
      }
      const ended = yield* discussion(sql, orgId);
      assert.strictEqual(ended.state, "decided");
      assert.isNotNull(ended.told);
      // Saved to memory once, in the discussion's own words: no model wrote it.
      yield* Deferred.await(saved);
      assert.lengthOf(decisions, 1);
      assert.deepInclude(decisions[0], {
        title: "Brochure print run",
        trust: "agent",
        link: "discussion:TD-1",
      });
      assert.match(
        decisions[0]!.body,
        /^Print 400 brochures for the Kochi expo, printer booked for Thursday; budget ₹15,200\./,
      );

      // Rhea hears it once, in Social's chat, as from the agent who answered, with what changed.
      const told = (yield* relayed(sql, orgId, chatOf("social"))).filter(
        (row) => row.discussion === "TD-1",
      );
      assert.lengthOf(told, 1);
      assert.match(told[0]!.body, /^Print 400 brochures for the Kochi expo/);
      assert.include(told[0]!.body, "Done: Raise the expo print budget to ₹15,200 (new)");
      assert.notMatch(told[0]!.body, /\bW-90\b/);
      assert.strictEqual(told[0]!.silent, 0);
      assert.strictEqual(JSON.parse(told[0]!.relay!).kind, "reply_from");

      // One message per turn, every one in the room; caps leave room.
      const rows = yield* roomRows(sql, orgId);
      assert.isAtMost(rows.length, 16);
      assert.isTrue(rows.every((row) => row.author !== null));

      // The room: Rhea and Meera read it, muted and off the badge; Dev can't, nor be added.
      const repo = Context.get(
        Option.getOrThrow((yield* Kin.KinServer).services),
        KinChatRepository,
      );
      const [room] = yield* sql<{ chatId: KinChatId }>`SELECT chat_id AS "chatId" FROM kin_chats
        WHERE org_id = ${orgId} AND team_id = 'team-room'`;
      const page = { chatId: room!.chatId, beforeSeq: 1_000, limit: 100 };
      assert.isAbove((yield* chats.history(owner, page)).messages.length, 0);
      // The room's messages say the discussion has closed, read at the time they are read.
      assert.isTrue(
        (yield* chats.history(owner, page)).messages.every(
          (message) => message.discussionId !== "TD-1" || message.discussionOpen === false,
        ),
      );
      assert.isAbove((yield* chats.history(person("meera"), page)).messages.length, 0);
      assert.strictEqual(yield* repo.unreadTotal({ orgId, personId: owner.personId }), 1);
      const ownerList = yield* chats
        .subscribeChats([owner], { orgId })
        .pipe(Stream.take(1), Stream.runCollect);
      const listed = ownerList[0]!._tag === "snapshot" ? ownerList[0]!.chats : [];
      const roomRow = listed.find((chat) => chat.chatId === room!.chatId)!;
      assert.strictEqual(roomRow.unread, 0);
      assert.isTrue(roomRow.fresh);
      const refused = yield* Effect.flip(chats.history(person("dev"), page));
      assert.deepInclude(refused, { _tag: "KinChatError", reason: "not_found" });
      const devList = yield* chats
        .subscribeChats([person("dev")], { orgId })
        .pipe(Stream.take(1), Stream.runCollect);
      assert.isFalse(
        (devList[0]!._tag === "snapshot" ? devList[0]!.chats : []).some(
          (chat) => chat.chatId === room!.chatId,
        ),
      );
      const groups = Context.get(Option.getOrThrow((yield* Kin.KinServer).services), KinGroups);
      const added = yield* Effect.flip(
        groups.addMember([owner], {
          chatId: room!.chatId,
          principal: { _tag: "person", personId: KinPersonId.make("dev") },
        }),
      );
      assert.deepInclude(added, { _tag: "KinChatError", reason: "not_allowed" });
      // A member made a co-owner's peer by a stray membership row still can't read it.
      yield* sql`INSERT INTO kin_chat_members (member_id, org_id, chat_id, principal_kind,
          person_id, role, joined_at)
        VALUES ('stray-dev', ${orgId}, ${room!.chatId}, 'person', 'dev', 'member', ${at})`;
      const stray = yield* Effect.flip(chats.history(person("dev"), page));
      assert.deepInclude(stray, { _tag: "KinChatError", reason: "not_found" });
    }).pipe(Effect.provide(layer)),
  ),
);

/**
 * Finance decides the stand size and the last turn passes; `stop` then closes the server's scope
 * straight after that commit. Memory's writer is `recordDecision`.
 */
const decisionAtStop = Effect.fn("test.decisionAtStop")(function* (
  recordDecision: Parameters<KinMemoryChanges["Service"]["attachWriter"]>[0]["recordDecision"],
  stop: (server: Scope.Closeable) => Effect.Effect<void>,
) {
  yield* TestClock.setTime(Date.UTC(2026, 10, 16, 6));
  const server = yield* Scope.make();
  const services = yield* Layer.buildWithScope(layer, server);
  yield* Effect.gen(function* () {
    const { sql, chats, owner, orgId, chatOf, wake } = yield* ambermill;
    yield* Context.get(
      Option.getOrThrow((yield* Kin.KinServer).services),
      KinMemoryChanges,
    ).attachWriter({
      undo: () => Effect.die("unused"),
      relabel: () => Effect.die("unused"),
      retire: () => Effect.die("unused"),
      restore: () => Effect.die("unused"),
      items: () => Effect.succeed([]),
      recordDecision,
    });
    const ask = yield* chats.send(owner, {
      chatId: chatOf("social"),
      body: "Settle the stand size with the team.",
      clientMessageId: "ask",
    });
    yield* wake("social", ask);
    const opened = yield* callAs("social", "team_open", {
      topic: "Stand size",
      question: "Which stand do we book for the Kochi expo?",
      decider: "Finance",
      text: "3×3 m is ₹40,000; 3×6 m is ₹70,000.",
    });
    assert.isTrue(opened.ok, JSON.stringify(opened.value));
    yield* wake("finance");
    const decided = yield* callAs("finance", "team_say", {
      text: "Book the 3×3 m stand.",
      intent: "decision",
      end: "decide",
      outcome: "Book the 3×3 m stand for the Kochi expo.",
    });
    assert.isTrue(decided.ok, JSON.stringify(decided.value));
    const team = yield* Team.KinTeam;
    const objector = JSON.parse((yield* discussion(sql, orgId)).turn!) as { agentId: string };
    const wakeupId = yield* passedTurn(sql, orgId, objector.agentId, yield* wake(objector.agentId));
    yield* team
      .wakeupEnded({ orgId, agentId: KinAgentId.make(objector.agentId), wakeupId })
      .pipe(Effect.andThen(stop(server)));
  }).pipe(Effect.provide(services), Effect.provideService(Scope.Scope, server));
});

it.effect("a decision save under way when the server stops finishes before it stops", () => {
  const happened: Array<string> = [];
  const saving = Deferred.makeUnsafe<void>();
  const stopAsked = Deferred.makeUnsafe<void>();
  return decisionAtStop(
    // The write is still going when the stop comes, and ends once the stop has asked.
    () =>
      Deferred.succeed(saving, undefined).pipe(
        Effect.andThen(Deferred.await(stopAsked)),
        Effect.andThen(Effect.sync(() => happened.push("saved"))),
        Effect.as({ recorded: true }),
      ),
    (server) =>
      Effect.gen(function* () {
        yield* Deferred.await(saving);
        // Runs first on close, before the stop waits for the Team room's work.
        yield* Scope.addFinalizer(server, Deferred.succeed(stopAsked, undefined));
        yield* Scope.close(server, Exit.void);
        happened.push("stopped");
      }),
  ).pipe(Effect.andThen(Effect.sync(() => assert.deepStrictEqual(happened, ["saved", "stopped"]))));
});

it.effect("a decision committed just as the server stops is still saved", () => {
  const happened: Array<string> = [];
  return decisionAtStop(
    () => Effect.sync(() => happened.push("saved")).pipe(Effect.as({ recorded: true })),
    (server) =>
      Scope.close(server, Exit.void).pipe(
        Effect.andThen(Effect.sync(() => happened.push("stopped"))),
      ),
  ).pipe(Effect.andThen(Effect.sync(() => assert.deepStrictEqual(happened, ["saved", "stopped"]))));
});

it.effect("a decision save that hangs holds a server stop for ten seconds at most", () => {
  const warnings: Array<string> = [];
  const saving = Deferred.makeUnsafe<void>();
  return decisionAtStop(
    () => Deferred.succeed(saving, undefined).pipe(Effect.andThen(Effect.never)),
    (server) =>
      Effect.gen(function* () {
        yield* Deferred.await(saving);
        const stopping = yield* Scope.close(server, Exit.void).pipe(Effect.forkChild);
        yield* TestClock.adjust("10 seconds");
        yield* Fiber.join(stopping);
      }),
  ).pipe(
    Effect.andThen(
      Effect.sync(() => assert.include(warnings, "Kin gave up saving a decision to memory")),
    ),
    Effect.provide(
      Logger.layer(
        [
          Logger.make(({ message }) => {
            warnings.push(String(Array.isArray(message) ? message[0] : message));
          }),
        ],
        { mergeWithExisting: false },
      ),
    ),
  );
});

it.effect.each(["admission", "promotion"] as const)(
  "Team %s settles the in-flight owner ask in the join transaction without sharing its words",
  (road) =>
    Effect.gen(function* () {
      const { sql, orgId, chats, owner, person } = yield* ambermill;
      const team = yield* Team.KinTeam;
      const services = Option.getOrThrow((yield* Kin.KinServer).services);
      const identity = Context.get(services, KinIdentity);
      const people = yield* People.KinPeople;
      const ownerSession = {
        sessionId: AuthSessionId.make("owner"),
        subject: "browser",
        method: "browser-session-cookie" as const,
        scopes: AuthStandardClientScopes,
      };
      if (road === "admission")
        yield* sql`UPDATE kin_people SET access = 'member' WHERE org_id = ${orgId} AND person_id = 'meera'`;
      const room = yield* team.ensureRoom(orgId);
      if (road === "promotion")
        yield* people.setAccess(ownerSession, { ...person("meera"), access: "member" });
      // Demoting Meera leaves the Team room row, so agent turns in the Team room stay owner_only.
      const audience = "owner_only";
      const threadId = ThreadId.make("kin:owner-chat:team-fixture");
      const agentId = KinAgentId.make("chief");
      yield* identity.registerAgentThread({ orgId, agentId, threadId, chatId: room.chatId });
      const ask = yield* chats.send(owner, {
        chatId: room.chatId,
        clientMessageId: "asked-before-admission",
        body: "Find the amber ledger.",
      });
      const wakeupId = yield* startAgentWakeup({ orgId, agentId, threadId, message: ask });
      const readWake = sql<{ status: string; aborted: number; audience: string | null }>`
      SELECT status, aborted_at IS NOT NULL AS aborted, audience FROM kin_wakeups
      WHERE org_id = ${orgId} AND wakeup_id = ${wakeupId}`;
      assert.deepStrictEqual(yield* readWake, [{ status: "running", aborted: 0, audience }]);
      assert.isTrue(identity.isLeadThread(threadId));

      const failure =
        "Your message in Team room went unanswered because someone joined. Send it again.";
      const [ownerDirect] = yield* sql<{ chatId: KinChatId }>`SELECT owner_chat_id AS "chatId"
        FROM kin_leads WHERE org_id = ${orgId} AND agent_id = ${agentId}`;
      yield* sql.withTransaction(
        Effect.gen(function* () {
          if (road === "admission") {
            yield* sql`UPDATE kin_people SET access = 'co_owner' WHERE org_id = ${orgId} AND person_id = 'meera'`;
            yield* team.ensureRoom(orgId);
          } else {
            yield* people.setAccess(ownerSession, { ...person("meera"), access: "co_owner" });
          }
          assert.deepStrictEqual(
            yield* sql`SELECT body FROM kin_messages WHERE org_id = ${orgId} AND chat_id = ${room.chatId} AND kind = 'system'`,
            [],
          );
          assert.deepStrictEqual(
            yield* sql`SELECT body FROM kin_messages WHERE org_id = ${orgId} AND chat_id = ${ownerDirect!.chatId} AND kind = 'system'`,
            [{ body: failure }],
          );
        }),
      );
      yield* team.ensureRoom(orgId);
      assert.isFalse(identity.isLeadThread(threadId));
      const [old] = yield* sql<{ ended_at: string | null }>`SELECT ended_at FROM kin_agent_threads
      WHERE org_id = ${orgId} AND thread_id = ${threadId}`;
      assert.isString(old?.ended_at);
      assert.deepStrictEqual(yield* readWake, [{ status: "running", aborted: 1, audience }]);

      const queue = Context.get(services, KinEventQueue);
      yield* queue.finish({ orgId, wakeupId, status: "interrupted" });
      assert.deepStrictEqual(yield* readWake, [{ status: "released", aborted: 1, audience }]);
      assert.deepStrictEqual(
        yield* sql`SELECT state FROM kin_events WHERE org_id = ${orgId} AND wakeup_id = ${wakeupId}`,
        [{ state: "expired" }],
      );
      const history = (reader: typeof owner) =>
        chats.history(reader, { chatId: room.chatId, beforeSeq: 1_000, limit: 20 });
      const owned = (yield* history(owner)).messages.map(({ body }) => body);
      const admitted = (yield* history(person("meera"))).messages.map(({ body }) => body);
      assert.sameMembers(owned, [ask.body]);
      assert.deepStrictEqual(admitted, []);
    }).pipe(Effect.provide(layer)),
);

// Rhea names Finance and the Chief of staff in the Team room: Kin opens their discussion once,
// however often the message is handled. Finance, named first, takes the first discussion turn on
// her words; the Chief of staff, whose call it is, is next. One name or none, a teammate's words,
// or a message while a discussion is open opens nothing.
it.effect("a person naming two agents in the Team room gets their discussion, opened by Kin", () =>
  Effect.andThen(
    TestClock.setTime(Date.UTC(2026, 10, 16, 6)),
    Effect.gen(function* () {
      const { sql, chats, owner, orgId, chatOf, wake } = yield* ambermill;
      const team = yield* Team.KinTeam;
      const room = (yield* team.ensureRoom(orgId)).chatId;
      const say = (body: string, clientMessageId: string) =>
        chats.send(owner, { chatId: room, body, clientMessageId });
      const discussions = sql<{ id: string; question: string; origin: string }>`SELECT
          discussion_id AS id, question, origin FROM kin_discussions WHERE org_id = ${orgId}
        ORDER BY created_at`;

      for (const [body, id] of [
        ["Finance, how much does Orbit Dental still owe us?", "one"],
        ["What should we chase this week?", "none"],
      ] as const)
        assert.isFalse(yield* team.personAsked(yield* say(body, id)));
      const ask = yield* say(
        "Finance and Chief of staff: agree in a few messages on what to chase this week.",
        "ask",
      );
      // A teammate's words never open one, whatever membership row the room lists.
      yield* sql`INSERT INTO kin_chat_members (member_id, org_id, chat_id, principal_kind,
          person_id, role, joined_at)
        VALUES ('stray-dev', ${orgId}, ${room}, 'person', 'dev', 'member', ${at})`;
      yield* sql`INSERT INTO kin_messages (message_id, org_id, chat_id, seq, author_kind,
          author_person_id, author_member_id, author_role, kind, body, mentions_json, status,
          created_at)
        VALUES ('dev-ask', ${orgId}, ${room}, 99, 'human', 'dev', 'stray-dev', 'member', 'text',
          ${ask.body}, '[]', 'posted', ${at})`;
      assert.isFalse(yield* team.personAsked({ ...ask, messageId: KinMessageId.make("dev-ask") }));
      yield* sql`DELETE FROM kin_messages WHERE message_id = 'dev-ask'`;
      yield* sql`DELETE FROM kin_chat_members WHERE member_id = 'stray-dev'`;
      assert.lengthOf(yield* discussions, 0);

      assert.isTrue(yield* team.personAsked(ask));
      assert.isTrue(yield* team.personAsked(ask));
      assert.deepStrictEqual(yield* discussions, [
        {
          id: "TD-1",
          question:
            "Finance and Chief of staff: agree in a few messages on what to chase this week.",
          origin: "owner",
        },
      ]);
      const [row] = yield* sql<{ opener: string; decider: string; pending: string }>`SELECT
          opened_by_agent_id AS opener, decider_agent_id AS decider, pending_json AS pending
        FROM kin_discussions WHERE org_id = ${orgId}`;
      assert.deepStrictEqual(
        { ...row!, pending: JSON.parse(row!.pending) },
        { opener: "finance", decider: "chief", pending: [{ agentId: "chief", kind: "named" }] },
      );
      // Finance's discussion turn, from her message, is the one wake-up; nobody relays it.
      assert.deepStrictEqual(
        (yield* teamWakes(sql, orgId)).map(({ agent, key }) => [agent, key]),
        [["finance", `team:TD-1:${ask.seq}:finance:named`]],
      );
      assert.lengthOf(yield* relayed(sql, orgId, chatOf("chief")), 0);
      const turn = yield* passedTurn(sql, orgId, "finance", yield* wake("finance"));
      assert.deepInclude(
        Option.getOrThrow(
          yield* laneFor({ orgId, agentId: KinAgentId.make("finance"), wakeupId: turn }),
        ),
        { chatId: room, team: true },
      );
      const facts = (agent: string) =>
        teamTurnFacts(orgId, agent, "TD-1").pipe(Effect.map((one) => one?.question));
      assert.strictEqual(
        yield* facts("finance"),
        "Rhea Rao asked you and Chief of staff: Finance and Chief of staff: agree in a few messages on what to chase this week.",
      );
      assert.match((yield* facts("chief"))!, /^Rhea Rao asked you and Finance: Finance and/);

      // Finance opening one of her own for the same ask is turned back to the open one.
      const second = yield* callAs("finance", "team_open", {
        topic: "What to chase this week",
        question: "What do we chase this week?",
        decider: "Chief of staff",
        text: "Orbit Dental first.",
      });
      assert.isFalse(second.ok);
      assert.match(String(second.value.message ?? JSON.stringify(second.value)), /TD-1.*team_say/);
      assert.lengthOf(yield* discussions, 1);

      const spoke = yield* callAs("finance", "team_say", {
        text: "Orbit Dental first: ₹47,200, 11 days late.",
        intent: "answer",
      });
      assert.isTrue(spoke.ok, JSON.stringify(spoke.value));
      assert.strictEqual(spoke.value.next, "Chief of staff");
      assert.match((yield* teamWakes(sql, orgId)).at(-1)!.key, /^team:TD-1:\d+:chief:decider$/);

      // While it is open, her next message naming two agents is an ordinary message, as before,
      // and stays one when handled again after the discussion ends (the model check found it).
      const note = yield* say("Finance and Social: what does the brochure cost?", "note");
      assert.isFalse(yield* team.personAsked(note));
      yield* (yield* KinEventQueue).enqueue(wakeEvent(note, KinAgentId.make("chief"), undefined));
      yield* sql`UPDATE kin_discussions SET final = 1, state = 'parked' WHERE org_id = ${orgId}`;
      assert.isFalse(yield* team.personAsked(note));
      assert.lengthOf(yield* discussions, 1);
    }).pipe(Effect.provide(layer)),
  ),
);

/** Marks the turn event `holder` holds as run by `wakeupId`, as claiming it would. */
const passedTurn = Effect.fn("test.passedTurn")(function* (
  sql: SqlClient.SqlClient,
  orgId: string,
  holder: string,
  wakeupId: string,
) {
  yield* sql`UPDATE kin_events SET wakeup_id = ${wakeupId}
    WHERE org_id = ${orgId} AND event_id = (SELECT json_extract(turn_json, '$.eventId')
      FROM kin_discussions WHERE org_id = ${orgId} AND final = 0
        AND json_extract(turn_json, '$.agentId') = ${holder} LIMIT 1)`;
  return KinWakeupId.make(wakeupId);
});

// One started by an agent waits for the owner's next check-in to be told, and then is told once,
// silently, beside it. Its disagreement card waits too, and with no check-in set the sweep brings
// it outside his quiet hours.
it.effect("an agent-started discussion is held and told at the owner's next note", () =>
  Effect.andThen(
    TestClock.setTime(Date.UTC(2026, 10, 16, 6)),
    Effect.gen(function* () {
      const { sql, chats, owner, orgId, chatOf, wake } = yield* ambermill;
      // 06:00 UTC is 11:30 for Ambermill, outside Rhea's quiet hours on any host clock.
      yield* sql`INSERT INTO kin_trigger_settings VALUES (${orgId}, 'Asia/Kolkata', '08:00', '18:00',
          '02:00', 0, 1, '09:00', '{}')
        ON CONFLICT (org_id) DO UPDATE SET time_zone = 'Asia/Kolkata'`;
      yield* wake("growth");
      for (const topic of ["Expo stand size", "Kochi hotel"]) {
        const opened = yield* callAs("growth", "team_open", {
          topic,
          question: `${topic}: which option?`,
          decider: "Chief of staff",
          text: "Two options; I lean to the cheaper.",
        });
        assert.isTrue(opened.ok, JSON.stringify(opened.value));
      }
      // A third at once opens too; it is set aside here so the two above are what this follows.
      const third = yield* callAs("growth", "team_open", {
        topic: "Lanyards",
        question: "Do we print lanyards?",
        decider: "Social",
        text: "Thoughts?",
      });
      assert.isTrue(third.ok, JSON.stringify(third.value));
      yield* sql`UPDATE kin_discussions SET final = 1, state = 'parked', told_at = 0
        WHERE org_id = ${orgId} AND discussion_id = ${String(third.value.discussion)}`;

      // The chair parks the first at its closing turn: the owner isn't told yet.
      const [first] = yield* sql<{ id: string }>`SELECT discussion_id AS id FROM kin_discussions
        WHERE org_id = ${orgId} ORDER BY created_at LIMIT 1`;
      yield* sql`UPDATE kin_discussions SET state = 'closing',
          turn_json = json_object('agentId', 'chief', 'kind', 'closing', 'eventId', NULL,
            'said', json('false'))
        WHERE org_id = ${orgId} AND discussion_id = ${first!.id}`;
      yield* wake("chief");
      const parked = yield* callAs("chief", "team_say", {
        discussion: first!.id,
        text: "Parking this until the floor plan is in.",
        intent: "decision",
        end: "park",
        outcome: "Stand size waits for the floor plan; default 3×3 m, decided by Thursday.",
      });
      assert.isTrue(parked.ok, JSON.stringify(parked.value));
      const held = yield* relayed(sql, orgId, chatOf("growth"));
      assert.lengthOf(held, 0);

      // The next check-in runs: the parked outcome is told beside it, silently, once.
      const checkIn = yield* startAgentWakeup({
        orgId,
        agentId: KinAgentId.make("chief"),
        threadId: ThreadId.make("chief-thread"),
        event: (base) => ({
          ...base,
          _tag: "pulse",
          provenance: { _tag: "system" },
          factKeys: [],
          checkIn: {
            scheduleId: KinMemoryItemId.make("morning-check-in"),
            title: "Morning check-in",
            what: "",
            slot: "d",
          },
        }),
      });
      const team = yield* Team.KinTeam;
      yield* team.wakeupEnded({ orgId, agentId: KinAgentId.make("chief"), wakeupId: checkIn });
      yield* team.wakeupEnded({ orgId, agentId: KinAgentId.make("chief"), wakeupId: checkIn });
      const told = yield* relayed(sql, orgId, chatOf("growth"));
      assert.lengthOf(told, 1);
      assert.match(told[0]!.body, /^Parked: Stand size waits for the floor plan/);
      assert.strictEqual(told[0]!.silent, 1);

      // The second comes to a disagreement: its card waits, then the sweep posts it, once.
      const [second] = yield* sql<{ id: string }>`SELECT discussion_id AS id FROM kin_discussions
        WHERE org_id = ${orgId} AND final = 0 ORDER BY created_at LIMIT 1`;
      yield* sql`UPDATE kin_discussions SET state = 'closing',
          turn_json = json_object('agentId', 'chief', 'kind', 'closing', 'eventId', NULL,
            'said', json('false'))
        WHERE org_id = ${orgId} AND discussion_id = ${second!.id}`;
      yield* wake("chief");
      const brought = yield* callAs("chief", "team_say", {
        discussion: second!.id,
        text: "This one is Rhea's: the budget.",
        intent: "decision",
        end: "bring",
        outcome: "Growth and Finance split on the Kochi hotel.",
        positions: [
          { agent: "Growth", position: "The expo hotel: walk to the stand." },
          { agent: "Finance", position: "The cheaper one across town." },
        ],
        lean: "The cheaper one; the stand opens at ten.",
        options: ["Expo hotel", "Across town"],
      });
      assert.isTrue(brought.ok, JSON.stringify(brought.value));
      const cards = sql<{ n: number }>`SELECT COUNT(*) AS n FROM kin_widgets
        WHERE org_id = ${orgId} AND chat_id = ${chatOf("chief")} AND type = 'choice'`;
      assert.strictEqual((yield* cards)[0]!.n, 0);
      yield* sql`INSERT INTO scheduled_tasks (task_id, title, prompt, enabled, schedule_json,
          project_id, workspace_strategy_json, model_selection_json, runtime_mode, interaction_mode,
          created_by, creation_source, created_at, updated_at, last_run_status, run_count, next_run_at)
        VALUES ('test-check-in', 'Morning', 'Check in', 1, '{"type":"fixed_time","timeOfDay":"09:00"}',
          'project', '{}', '{}', 'approval-required', 'plan', 'system', 'server', ${at}, ${at},
          'never', 0, '2026-11-17T09:00:00.000Z')`;
      yield* sql`INSERT INTO kin_schedules (task_id, org_id, schedule_id, agent_id, chat_id,
          source_event, said_by, audience, content_sha256, inbox_thread_id, created_at, updated_at,
          check_in, pending_enabled)
        VALUES ('test-check-in', ${orgId}, 'checkin-test', 'chief', ${chatOf("chief")},
          'seed', ${owner.personId}, 'owner_only', 'hash', 'inbox', 0, 0, 1, 0)`;
      yield* team.sweep();
      yield* team.sweep();
      assert.strictEqual((yield* cards)[0]!.n, 1);

      // The agent whose call it is may bring one too: its card, in its own chat, is told once.
      yield* wake("growth");
      const terms = yield* callAs("growth", "team_open", {
        topic: "Tidewater Freight terms",
        question: "Net 30 or net 60 for Tidewater Freight?",
        decider: "Finance",
        text: "Tidewater asks for net 60; I'd give it to win the lane.",
      });
      assert.isTrue(terms.ok, JSON.stringify(terms.value));
      yield* wake("finance");
      const byDecider = yield* callAs("finance", "team_say", {
        discussion: terms.value.discussion,
        text: "Payment terms are Rhea's to set.",
        intent: "decision",
        end: "bring",
        outcome: "Growth and Finance split on Tidewater Freight's payment terms.",
        positions: [
          { agent: "Growth", position: "Net 60 wins the lane." },
          { agent: "Finance", position: "Net 30 keeps cash in hand." },
        ],
        lean: "Net 30; the lane is new.",
        options: ["Net 30", "Net 60"],
      });
      assert.isTrue(byDecider.ok, JSON.stringify(byDecider.value));
      yield* team.sweep();
      yield* team.sweep();
      assert.strictEqual((yield* cards)[0]!.n, 1);
      const financeCards = yield* sql<{ n: number }>`SELECT COUNT(*) AS n FROM kin_widgets
        WHERE org_id = ${orgId} AND chat_id = ${chatOf("finance")} AND type = 'choice'`;
      assert.strictEqual(financeCards[0]!.n, 1);

      // Past 80% of the Team room's share of today's budget, an agent opens nothing; a person's ask
      // naming two agents still opens.
      const spent = yield* wake("growth");
      yield* sql`UPDATE kin_events SET wakeup_id = ${spent} WHERE org_id = ${orgId}
        AND event_id = (SELECT event_id FROM kin_events WHERE org_id = ${orgId}
          AND dedupe_key LIKE 'team:%' ORDER BY rowid LIMIT 1)`;
      yield* sql`INSERT INTO kin_budget_limits VALUES (${orgId}, '{"leadUnits":100}')
        ON CONFLICT (org_id) DO UPDATE SET limits_json = excluded.limits_json`;
      yield* sql`INSERT INTO kin_budget (org_id, day) VALUES (${orgId}, '2026-11-16')
        ON CONFLICT DO NOTHING`;
      yield* sql`INSERT INTO kin_budget_charges (org_id, wakeup_id, day, units, tokens_json)
        VALUES (${orgId}, ${spent}, '2026-11-16', ${100 * 0.3 * 0.8}, '{}')`;
      const late = yield* callAs("growth", "team_open", {
        topic: "Lanyards",
        question: "Do we print lanyards?",
        decider: "Social",
        text: "Thoughts?",
      });
      assert.isFalse(late.ok);
      assert.include(JSON.stringify(late.value), "only discussions the owner asks for open");
      const ask = yield* chats.send(owner, {
        chatId: (yield* team.ensureRoom(orgId)).chatId,
        body: "Social and Finance: settle the lanyard order between you.",
        clientMessageId: "lanyards",
      });
      assert.isTrue(yield* team.personAsked(ask));
    }).pipe(withWorkLimitsForTest(true), Effect.provide(layer)),
  ),
);

// The owner's disagreement card is an ask to him in the bringer's chat: it waits on him until he
// answers, it expires or it is moot, and the Team room draws it only as a line, never a card.
it.effect("team: its card is an ask that lives until answered, expiry or moot", () =>
  Effect.andThen(
    TestClock.setTime(Date.UTC(2026, 10, 16, 6)),
    Effect.gen(function* () {
      const { sql, chats, owner, orgId, chatOf, wake } = yield* ambermill;
      yield* sql`INSERT INTO kin_trigger_settings VALUES (${orgId}, 'Asia/Kolkata', '08:00', '18:00',
          '02:00', 0, 1, '09:00', '{}')
        ON CONFLICT (org_id) DO UPDATE SET time_zone = 'Asia/Kolkata'`;
      yield* wake("growth");
      const terms = yield* callAs("growth", "team_open", {
        topic: "Tidewater Freight terms",
        question: "Net 30 or net 60 for Tidewater Freight?",
        decider: "Finance",
        text: "Tidewater asks for net 60; I'd give it to win the lane.",
      });
      assert.isTrue(terms.ok, JSON.stringify(terms.value));
      yield* wake("finance");
      const brought = yield* callAs("finance", "team_say", {
        discussion: terms.value.discussion,
        text: "Payment terms are Rhea's to set.",
        intent: "decision",
        end: "bring",
        outcome: "Growth and Finance split on Tidewater Freight's payment terms.",
        positions: [
          { agent: "Growth", position: "Net 60 wins the lane." },
          { agent: "Finance", position: "Net 30 keeps cash in hand." },
        ],
        lean: "Net 30; the lane is new.",
        options: ["Net 30", "Net 60"],
      });
      assert.isTrue(brought.ok, JSON.stringify(brought.value));
      const team = yield* Team.KinTeam;
      yield* team.sweep();
      yield* team.sweep();

      const cards = sql<{
        widgetId: string;
        revision: number;
        state: string;
        closedAt: string | null;
      }>`SELECT widget_id AS "widgetId", revision, state_json AS state, closed_at AS "closedAt"
        FROM kin_widgets WHERE org_id = ${orgId} AND chat_id = ${chatOf("finance")}
          AND type = 'choice'`;
      const [card] = yield* cards;
      const askId = (JSON.parse(card!.state) as { askId?: string }).askId;
      assert.match(askId ?? "", /^ASK-[0-9A-Z]{5}$/);
      assert.deepStrictEqual(
        yield* sql`SELECT (SELECT a.ask_id FROM kin_asks a WHERE a.org_id = w.org_id
            AND a.widget_id = w.widget_id) AS "askId"
          FROM kin_waiting w WHERE w.org_id = ${orgId} AND w.widget_id = ${card!.widgetId}
            AND w.person_id = ${owner.personId} AND w.resolved_at IS NULL`,
        [{ askId }],
      );
      // The Team room holds one line naming the ask, and no card.
      const room = yield* sql<{ type: string | null; ref: string | null }>`SELECT
          w.type, json_extract(m.ask_ref_json, '$.askId') AS ref FROM kin_messages m
        JOIN kin_chats c ON c.org_id = m.org_id AND c.chat_id = m.chat_id AND c.team_id = 'team-room'
        LEFT JOIN kin_widgets w ON w.org_id = m.org_id AND w.message_id = m.message_id
        WHERE m.org_id = ${orgId} AND (m.ask_ref_json IS NOT NULL OR w.widget_id IS NOT NULL)`;
      assert.deepStrictEqual(room, [{ type: null, ref: askId! }]);

      // A day on, nothing has answered it for him.
      yield* TestClock.adjust("25 hours");
      yield* chats.sweepAsks(orgId, Date.UTC(2026, 10, 17, 7));
      const ending = sql<{ ending: string | null }>`SELECT ending FROM kin_asks
        WHERE org_id = ${orgId} AND ask_id = ${askId!}`;
      assert.deepStrictEqual(yield* ending, [{ ending: null }]);
      assert.isNull((yield* cards)[0]!.closedAt);

      // His tap ends it once; Finance hears it in its chat, the Team room only receipts.
      const open = (yield* cards)[0]!;
      const tap = {
        widgetId: open.widgetId as never,
        revision: open.revision,
        actionId: "choose",
        value: "option-1",
        clientActionId: "rhea-net-30",
      };
      yield* chats.act(owner, tap);
      yield* chats.act(owner, tap);
      yield* chats.sweepAsks(orgId, Date.UTC(2026, 10, 30, 7));
      assert.deepStrictEqual(yield* ending, [{ ending: "answered" }]);
      const told = yield* sql<{ key: string; chatId: string }>`SELECT dedupe_key AS key,
          json_extract(json, '$.chatId') AS "chatId" FROM kin_events
        WHERE org_id = ${orgId} AND dedupe_key LIKE ${`ask:${askId}:%`} ORDER BY rowid`;
      const roomId = (yield* team.ensureRoom(orgId as never)).chatId;
      assert.deepStrictEqual(told, [
        { key: `ask:${askId}:due`, chatId: chatOf("finance") },
        { key: `ask:${askId}:due:receipt`, chatId: roomId },
        { key: `ask:${askId}:answered`, chatId: chatOf("finance") },
        { key: `ask:${askId}:answered:receipt`, chatId: roomId },
      ]);
    }).pipe(Effect.provide(layer)),
  ),
);

// A disagreement brought from a turn that read outside text keeps that turn's stamp through the
// held card: the answer wakes the bringer confined, exactly as the turn that raised it was.
it.effect("team: a card brought from a turn that read outside text wakes its answer confined", () =>
  Effect.andThen(
    TestClock.setTime(Date.UTC(2026, 10, 16, 6)),
    Effect.gen(function* () {
      const { sql, chats, owner, orgId, chatOf, wake } = yield* ambermill;
      yield* sql`INSERT INTO kin_trigger_settings VALUES (${orgId}, 'Asia/Kolkata', '08:00', '18:00',
          '02:00', 0, 1, '09:00', '{}')
        ON CONFLICT (org_id) DO UPDATE SET time_zone = 'Asia/Kolkata'`;
      yield* wake("growth");
      const terms = yield* callAs("growth", "team_open", {
        topic: "Tidewater Freight terms",
        question: "Net 30 or net 60 for Tidewater Freight?",
        decider: "Finance",
        text: "Tidewater asks for net 60; I'd give it to win the lane.",
      });
      assert.isTrue(terms.ok, JSON.stringify(terms.value));
      const bringing = yield* wake("finance");
      yield* markOutside({ orgId, wakeupId: bringing }, "mail:tidewater");
      const stamp = yield* outsideStamp({ orgId, wakeupId: bringing });
      assert.isDefined(stamp);
      const brought = yield* callAs("finance", "team_say", {
        discussion: terms.value.discussion,
        text: "Payment terms are Rhea's to set.",
        intent: "decision",
        end: "bring",
        outcome: "Growth and Finance split on Tidewater Freight's payment terms.",
        positions: [
          { agent: "Growth", position: "Net 60 wins the lane." },
          { agent: "Finance", position: "Net 30 keeps cash in hand." },
        ],
        lean: "Net 30; the lane is new.",
        options: ["Net 30", "Net 60"],
      });
      assert.isTrue(brought.ok, JSON.stringify(brought.value));
      const team = yield* Team.KinTeam;
      yield* team.sweep();
      const [card] = yield* sql<{ widgetId: string; revision: number; state: string }>`SELECT
          widget_id AS "widgetId", revision, state_json AS state FROM kin_widgets
        WHERE org_id = ${orgId} AND chat_id = ${chatOf("finance")} AND type = 'choice'`;
      const askId = (JSON.parse(card!.state) as { askId: string }).askId;
      yield* chats.act(owner, {
        widgetId: card!.widgetId as never,
        revision: card!.revision,
        actionId: "choose",
        value: "option-1",
        clientActionId: "rhea-net-30",
      });
      assert.strictEqual(
        yield* storedStamp(orgId, hashedEventId("ask", `${orgId}\0ask:${askId}:answered`)),
        stamp,
      );
    }).pipe(Effect.provide(layer)),
  ),
);

// A turn private to one person (it read a co-owner's own mailbox) asks only that person, in their
// chat. Its Team escalation would put what it read on a card to the owner: it is refused, and
// nothing is posted, held or asked.
it.effect("team: a private turn's escalation to the owner is refused, and nothing is posted", () =>
  Effect.andThen(
    TestClock.setTime(Date.UTC(2026, 10, 16, 6)),
    Effect.gen(function* () {
      const { sql, chats, orgId, person, chatOf, wake } = yield* ambermill;
      yield* sql`INSERT INTO kin_trigger_settings VALUES (${orgId}, 'Asia/Kolkata', '08:00', '18:00',
          '02:00', 0, 1, '09:00', '{}')
        ON CONFLICT (org_id) DO UPDATE SET time_zone = 'Asia/Kolkata'`;
      yield* wake("growth");
      const terms = yield* callAs("growth", "team_open", {
        topic: "Tidewater Freight terms",
        question: "Net 30 or net 60 for Tidewater Freight?",
        decider: "Finance",
        text: "Tidewater asks for net 60; I'd give it to win the lane.",
      });
      assert.isTrue(terms.ok, JSON.stringify(terms.value));
      yield* sql`UPDATE kin_events SET state = 'done' WHERE org_id = ${orgId} AND agent_id = 'finance'`;
      // Meera, a co-owner, asks Finance in her own chat; that turn reads her own mailbox.
      const meeraChat = (yield* chats.createDirect(person("meera"), {
        orgId,
        agentId: KinAgentId.make("finance"),
      })).chatId;
      const asked = yield* chats.send(person("meera"), {
        chatId: meeraChat,
        body: "What did Tidewater say to me about terms?",
        clientMessageId: "meera-asks",
      });
      const turn = yield* wake("finance", asked);
      yield* markOutside({ orgId, wakeupId: turn }, "mail:tidewater");
      yield* markPrivate({ orgId, wakeupId: turn }, "meera");
      assert.isTrue(
        yield* startedBy({ orgId, agentId: KinAgentId.make("finance"), wakeupId: turn }, "meera"),
      );
      const room = yield* roomRows(sql, orgId);
      const said = yield* callAs("finance", "team_say", {
        discussion: terms.value.discussion,
        text: "Payment terms are Rhea's to set.",
        intent: "decision",
        end: "bring",
        outcome: "Tidewater told Meera privately they'd walk at net 30.",
        positions: [
          { agent: "Growth", position: "Net 60 wins the lane." },
          { agent: "Finance", position: "Meera's mail says they walk at net 30." },
        ],
        lean: "Net 60.",
        options: ["Net 30", "Net 60"],
      });
      assert.isFalse(said.ok);
      assert.include(
        JSON.stringify(said.value),
        "This turn is private to one person, so it can't bring a question to the owner from the Team room. Nothing was posted.",
      );
      const team = yield* Team.KinTeam;
      yield* team.sweep();
      assert.deepStrictEqual(
        yield* sql`SELECT card_json AS card FROM kin_discussions
          WHERE org_id = ${orgId} AND discussion_id = ${terms.value.discussion}`,
        [{ card: null }],
      );
      assert.deepStrictEqual(
        yield* sql`SELECT widget_id FROM kin_widgets WHERE org_id = ${orgId}
          AND chat_id = ${chatOf("finance")} AND type = 'choice'`,
        [],
      );
      assert.deepStrictEqual(yield* roomRows(sql, orgId), room);
    }).pipe(Effect.provide(layer)),
  ),
);

// A silent pass between an outside-read say and the bring keeps the discussion confined: the
// stamp follows the turns, to the held card and the answer's wake.
it.effect("team: a pass between an outside-read say and the bring keeps the card confined", () =>
  Effect.andThen(
    TestClock.setTime(Date.UTC(2026, 10, 16, 6)),
    Effect.gen(function* () {
      const { sql, chats, owner, orgId, chatOf, wake } = yield* ambermill;
      yield* sql`INSERT INTO kin_trigger_settings VALUES (${orgId}, 'Asia/Kolkata', '08:00', '18:00',
          '02:00', 0, 1, '09:00', '{}')
        ON CONFLICT (org_id) DO UPDATE SET time_zone = 'Asia/Kolkata'`;
      yield* wake("growth");
      const terms = yield* callAs("growth", "team_open", {
        topic: "Tidewater Freight terms",
        question: "Net 30 or net 60 for Tidewater Freight?",
        decider: "Finance",
        text: "Tidewater asks for net 60; I'd give it to win the lane.",
      });
      assert.isTrue(terms.ok, JSON.stringify(terms.value));
      // Finance reads Tidewater's mail, then answers in the room (allowed after an outside read).
      const reading = yield* wake("finance");
      yield* markOutside({ orgId, wakeupId: reading }, "mail:tidewater");
      const stamp = yield* outsideStamp({ orgId, wakeupId: reading });
      assert.isDefined(stamp);
      const answered = yield* callAs("finance", "team_say", {
        discussion: terms.value.discussion,
        text: "Tidewater's mail says they walk unless we give net 60.",
        intent: "evidence",
      });
      assert.isTrue(answered.ok, JSON.stringify(answered.value));
      // The turn Finance's words wake carries Finance's stamp, as `settle` intends.
      const after = JSON.parse((yield* discussion(sql, orgId)).turn!) as {
        agentId: string;
        eventId: string;
      };
      assert.notStrictEqual(after.agentId, "chief");
      assert.strictEqual(yield* storedStamp(orgId, after.eventId), stamp);
      // Every turn before the Chief of staff's closing one passes without a word.
      for (let i = 0; i < 4; i++) {
        const now = JSON.parse((yield* discussion(sql, orgId)).turn!) as {
          agentId: string;
          kind: string;
        };
        if (now.kind === "closing") break;
        yield* (yield* Team.KinTeam).wakeupEnded({
          orgId,
          agentId: KinAgentId.make(now.agentId),
          wakeupId: yield* passedTurn(sql, orgId, now.agentId, yield* wake(now.agentId)),
        });
      }
      const closing = JSON.parse((yield* discussion(sql, orgId)).turn!) as {
        agentId: string;
        kind: string;
        eventId: string;
      };
      assert.deepInclude(closing, { agentId: "chief", kind: "closing" });
      // The Chief of staff's turn starts as LeadPrompt starts it: from the events it shows.
      const bringing = yield* wake("chief");
      yield* passedTurn(sql, orgId, "chief", bringing);
      yield* inheritOutside({ orgId, wakeupId: bringing, eventIds: [closing.eventId] });
      const brought = yield* callAs("chief", "team_say", {
        discussion: terms.value.discussion,
        text: "Payment terms are Rhea's to set.",
        intent: "decision",
        end: "bring",
        outcome: "Growth and Finance split on Tidewater Freight's payment terms.",
        positions: [
          { agent: "Growth", position: "Tidewater's mail says they walk unless net 60." },
          { agent: "Finance", position: "Net 30 keeps cash in hand." },
        ],
        lean: "Net 30; the lane is new.",
        options: ["Net 30", "Net 60"],
      });
      assert.isTrue(brought.ok, JSON.stringify(brought.value));
      yield* (yield* Team.KinTeam).sweep();
      const [card] = yield* sql<{ widgetId: string; revision: number; state: string }>`SELECT
          widget_id AS "widgetId", revision, state_json AS state FROM kin_widgets
        WHERE org_id = ${orgId} AND chat_id = ${chatOf("chief")} AND type = 'choice'`;
      assert.isDefined(card, "the held card reached Rhea's chat with the Chief of staff");
      const askId = (JSON.parse(card!.state) as { askId: string }).askId;
      yield* chats.act(owner, {
        widgetId: card!.widgetId as never,
        revision: card!.revision,
        actionId: "choose",
        value: "option-1",
        clientActionId: "rhea-net-30",
      });
      assert.deepStrictEqual(
        {
          closingWake: yield* storedStamp(orgId, closing.eventId),
          card: yield* storedStamp(orgId, `ask-source:${askId}`),
          answered: yield* storedStamp(
            orgId,
            hashedEventId("ask", `${orgId}\0ask:${askId}:answered`),
          ),
        },
        { closingWake: stamp, card: stamp, answered: stamp },
        "an outside-read say reached the owner's card through a pass, and its answer runs unconfined",
      );
    }).pipe(Effect.provide(layer)),
  ),
);

// An agent's words outside the Team room still wake no other agent: the group-chat rule.
it.effect("an agent's message outside the Team room wakes no other agent", () =>
  Effect.andThen(
    TestClock.setTime(Date.UTC(2026, 10, 16, 6)),
    Effect.gen(function* () {
      const { sql, chats, owner, orgId, chatOf, wake } = yield* ambermill;
      yield* wake(
        "social",
        yield* chats.send(owner, {
          chatId: chatOf("social"),
          body: "Does Finance know the print budget?",
          clientMessageId: "budget",
        }),
      );
      const { agent, post } = yield* agentServices.pipe(
        Effect.provideService(McpInvocationContext, scopeOf("social")),
      );
      yield* post(agent, {
        chatId: chatOf("social"),
        body: "Finance, what's the print budget?",
        intent: "answer",
        clientMessageId: "to-finance",
      });
      const others = yield* sql`SELECT 1 FROM kin_events WHERE org_id = ${orgId}
        AND agent_id <> 'social' AND tag = 'chat.message'`;
      assert.lengthOf(others, 0);
    }).pipe(Effect.provide(layer)),
  ),
);

// A Team-room escalation is the agent's own choice: it writes the question, the positions and both
// options. The host makes its card, but it is that agent's ask, and counts against its five.
it.effect("an agent's Team-room escalations still count toward its five open asks", () =>
  Effect.andThen(
    TestClock.setTime(Date.UTC(2026, 10, 16, 6)),
    Effect.gen(function* () {
      const { sql, orgId, owner, wake } = yield* ambermill;
      yield* sql`INSERT INTO kin_trigger_settings VALUES (${orgId}, 'Asia/Kolkata', '08:00', '18:00',
          '02:00', 0, 1, '09:00', '{}')
        ON CONFLICT (org_id) DO UPDATE SET time_zone = 'Asia/Kolkata'`;
      const team = yield* Team.KinTeam;
      const lanes = ["Kochi", "Chennai", "Vizag", "Tuticorin", "Mundra", "Haldia"];
      for (const lane of lanes) {
        yield* wake("growth");
        const opened = yield* callAs("growth", "team_open", {
          topic: `${lane} lane terms`,
          question: `Net 30 or net 60 for the ${lane} lane?`,
          decider: "Finance",
          text: `Tidewater asks for net 60 on ${lane}.`,
        });
        assert.isTrue(opened.ok, JSON.stringify(opened.value));
        yield* wake("finance");
        const brought = yield* callAs("finance", "team_say", {
          discussion: opened.value.discussion,
          text: "Payment terms are Rhea's to set.",
          intent: "decision",
          end: "bring",
          outcome: `Growth and Finance split on the ${lane} lane's terms.`,
          positions: [
            { agent: "Growth", position: "Net 60 wins the lane." },
            { agent: "Finance", position: "Net 30 keeps cash in hand." },
          ],
          lean: "Net 30.",
          options: ["Net 30", "Net 60"],
        });
        assert.isTrue(brought.ok, JSON.stringify(brought.value));
        yield* team.sweep();
      }
      yield* team.sweep();
      const [open] = yield* sql<{ n: number }>`SELECT COUNT(*) AS n FROM kin_asks
        WHERE org_id = ${orgId} AND agent_id = 'finance' AND person_id = ${owner.personId}
          AND ending IS NULL`;
      assert.isAtMost(open!.n, 5, "Finance's open asks to Rhea");
    }).pipe(Effect.provide(layer)),
  ),
);

// Each was a cap with the host's limits on: two at once, six a day, two named, 2,000 characters.
it.effect("with the host's limits on, agents open and speak past the old counts", () =>
  Effect.gen(function* () {
    const { sql, orgId, wake } = yield* ambermill;
    yield* wake("growth");
    const topics = ["Stand size", "Kochi hotel", "Lanyards", "Banners", "Badges", "Flyers", "Mugs"];
    for (const topic of topics) {
      const opened = yield* callAs("growth", "team_open", {
        topic,
        question: `${topic}: which option?`,
        decider: "Chief of staff",
        text: "Two options.",
      });
      assert.isTrue(opened.ok, JSON.stringify(opened.value));
    }
    const long = `The stand plan, in full. ${"Each table seats four and faces the aisle. ".repeat(60)}`;
    assert.isAbove(long.length, 2_000);
    yield* wake("growth");
    const named = yield* callAs("growth", "team_open", {
      topic: "Stand plan",
      question: "Which stand plan do we book?",
      decider: "Chief of staff",
      text: long,
      to: ["Finance", "Social", "Chief of staff"],
    });
    assert.isTrue(named.ok, JSON.stringify(named.value));
    const asked = yield* sql<{ agent: string }>`SELECT agent_id AS agent FROM kin_events
      WHERE org_id = ${orgId} AND dedupe_key LIKE ${`team:${String(named.value.discussion)}:%`}
      ORDER BY rowid`;
    assert.deepStrictEqual(
      asked.map((row) => row.agent),
      ["finance"],
    );
    const [row] = yield* sql<{ pending: string }>`SELECT pending_json AS pending
      FROM kin_discussions WHERE org_id = ${orgId}
        AND discussion_id = ${String(named.value.discussion)}`;
    assert.deepStrictEqual(
      (JSON.parse(row!.pending) as Array<{ agentId: string }>).map((turn) => turn.agentId),
      ["social", "chief"],
    );
    yield* wake("finance");
    const said = yield* callAs("finance", "team_say", {
      discussion: named.value.discussion,
      text: long,
      intent: "answer",
      to: ["Growth", "Social", "Chief of staff"],
    });
    assert.isTrue(said.ok, JSON.stringify(said.value));
  }).pipe(withWorkLimitsForTest(true), Effect.provide(layer)),
);

// A long discussion's turn reads its latest 16 messages; the rest are a kin_chat_read away.
it.effect("a long discussion's turn names where its earlier messages are", () =>
  Effect.gen(function* () {
    const { sql, orgId, wake } = yield* ambermill;
    yield* wake("growth");
    const opened = yield* callAs("growth", "team_open", {
      topic: "Booth lighting",
      question: "Warm or cool lighting for the booth?",
      decider: "Finance",
      text: "Warm costs ₹4,000 more.",
    });
    assert.isTrue(opened.ok, JSON.stringify(opened.value));
    const id = String(opened.value.discussion);
    for (let i = 0; i < 19; i++) {
      const [row] = yield* sql<{ turn: string }>`SELECT turn_json AS turn FROM kin_discussions
        WHERE org_id = ${orgId} AND discussion_id = ${id}`;
      const holder = (JSON.parse(row!.turn) as { agentId: string }).agentId;
      yield* wake(holder);
      const said = yield* callAs(holder, "team_say", {
        discussion: id,
        text: `Point ${i + 1}: still weighing it.`,
        intent: "answer",
        to: [holder === "finance" ? "Growth" : "Finance"],
      });
      assert.isTrue(said.ok, JSON.stringify(said.value));
    }
    const [room] = yield* sql<{ chatId: string }>`SELECT chat_id AS "chatId" FROM kin_discussions
      WHERE org_id = ${orgId} AND discussion_id = ${id}`;
    const facts = yield* teamTurnFacts(orgId, "finance", id);
    const soFar = facts!.so_far;
    assert.lengthOf(soFar, 17);
    assert.match(
      soFar[0]!,
      new RegExp(
        `^4 earlier messages: kin_chat_read with chatId "${room!.chatId}" and beforeSeq \\d+ reads them\\.$`,
      ),
    );
    assert.match(soFar.at(-1)!, /Point 19: still weighing it\.$/);
  }).pipe(Effect.provide(layer)),
);

// A discussion ends when its agents end it, or when a person stops it: a Stop in the Team room
// before the next turn runs, or while it runs, parks it and says who stopped it.
it.effect("a person's Stop in the Team room ends the discussion there", () =>
  Effect.andThen(
    TestClock.setTime(Date.UTC(2026, 10, 16, 6)),
    Effect.gen(function* () {
      const { sql, chats, owner, orgId, chatOf, wake } = yield* ambermill;
      const team = yield* Team.KinTeam;
      const room = (yield* team.ensureRoom(orgId)).chatId;
      const ask = yield* chats.send(owner, {
        chatId: chatOf("social"),
        body: "Settle the stand plan with Finance.",
        clientMessageId: "stand",
      });
      yield* wake("social", ask);
      const opened = yield* callAs("social", "team_open", {
        topic: "Stand plan",
        question: "Which stand plan do we book?",
        decider: "Finance",
        text: "Two plans; I lean to the corner stand.",
      });
      assert.isTrue(opened.ok, JSON.stringify(opened.value));
      // Finance's turn is queued: Rhea stops the room before it runs.
      const stop = Context.get(Option.getOrThrow((yield* Kin.KinServer).services), KinStop);
      yield* stop.stopAll([owner], { chatId: room });
      yield* team.sweep();
      const ended = yield* discussion(sql, orgId);
      assert.strictEqual(ended.state, "parked");
      assert.strictEqual(ended.final, 1);
      const back = yield* relayed(sql, orgId, chatOf("social"));
      assert.match(back.at(-1)!.body, /^Parked: Rhea Rao stopped it\./);

      // Another, stopped while Finance's turn runs; Finance had already spoken in it.
      const again = yield* chats.send(owner, {
        chatId: chatOf("social"),
        body: "Settle the banner size with Finance.",
        clientMessageId: "banner",
      });
      yield* wake("social", again);
      const second = yield* callAs("social", "team_open", {
        topic: "Banner size",
        question: "Which banner size do we print?",
        decider: "Finance",
        text: "Two sizes; I lean to the tall one.",
      });
      assert.isTrue(second.ok, JSON.stringify(second.value));
      const running = yield* passedTurn(sql, orgId, "finance", yield* wake("finance"));
      const spoke = yield* callAs("finance", "team_say", {
        text: "The tall one is over budget by ₹2,000.",
        intent: "answer",
        to: ["Social"],
      });
      assert.isTrue(spoke.ok, JSON.stringify(spoke.value));
      // What KinStop.interrupt records when a person stops a running turn.
      yield* sql`UPDATE kin_events SET state = 'done', json = json_set(json, '$._personStopped', 1,
          '$._stopRequest', json_object('personId', ${owner.personId}))
        WHERE org_id = ${orgId} AND wakeup_id = ${running}`;
      yield* team.wakeupEnded({ orgId, agentId: KinAgentId.make("finance"), wakeupId: running });
      const [stopped] = yield* sql<{ state: string; final: number; outcome: string }>`SELECT state,
          final, outcome FROM kin_discussions
        WHERE org_id = ${orgId} AND discussion_id = ${String(second.value.discussion)}`;
      assert.deepStrictEqual(stopped, {
        state: "parked",
        final: 1,
        outcome: "Rhea Rao stopped it.",
      });
    }).pipe(Effect.provide(layer)),
  ),
);

/** Social opens a discussion in the room with Finance deciding; Finance's turn is queued. */
const openStandPlan = Effect.fn("test.openStandPlan")(function* (
  chats: KinChatService["Service"],
  owner: Effect.Success<typeof ambermill>["owner"],
  chatId: KinChatId,
  wake: Effect.Success<typeof ambermill>["wake"],
) {
  const ask = yield* chats.send(owner, {
    chatId,
    body: "Settle the stand plan with Finance.",
    clientMessageId: "stand",
  });
  yield* wake("social", ask);
  const opened = yield* callAs("social", "team_open", {
    topic: "Stand plan",
    question: "Which stand plan do we book?",
    decider: "Finance",
    text: "Two plans; I lean to the corner stand.",
  });
  assert.isTrue(opened.ok, JSON.stringify(opened.value));
  return String(opened.value.discussion);
});

// A turn lost on the way (its end-of-turn step failed, or its held event was dropped) leaves the
// discussion open with nothing queued or running. Stop in the room still ends it, at once.
it.effect("Stop in the Team room ends a discussion whose turn was lost, and a new ask opens", () =>
  Effect.andThen(
    TestClock.setTime(Date.UTC(2026, 10, 16, 6)),
    Effect.gen(function* () {
      const { sql, chats, owner, orgId, chatOf, wake } = yield* ambermill;
      const team = yield* Team.KinTeam;
      const room = (yield* team.ensureRoom(orgId)).chatId;
      const id = yield* openStandPlan(chats, owner, chatOf("social"), wake);
      yield* sql`UPDATE kin_events SET state = 'done' WHERE org_id = ${orgId}
        AND event_id = (SELECT json_extract(turn_json, '$.eventId') FROM kin_discussions
          WHERE org_id = ${orgId} AND discussion_id = ${id})`;

      // While it is open, a person's ask naming two agents is told why it didn't start one.
      const blocked = yield* chats.send(owner, {
        chatId: room,
        body: "Finance and Growth: which stand do we book?",
        clientMessageId: "blocked",
      });
      assert.isFalse(yield* team.personAsked(blocked));
      const told = (yield* roomRows(sql, orgId)).find((row) => row.body.startsWith("This didn't"));
      assert.match(
        told?.body ?? "",
        /^This didn't start a discussion: "Stand plan" is still open here, so it goes to the agents as an ordinary message\. Stop here ends the open discussion; then ask again\.$/,
      );

      const stop = Context.get(Option.getOrThrow((yield* Kin.KinServer).services), KinStop);
      yield* stop.stopAll([owner], { chatId: room });
      const [ended] = yield* sql<{ state: string; final: number; outcome: string }>`SELECT state,
          final, outcome FROM kin_discussions WHERE org_id = ${orgId} AND discussion_id = ${id}`;
      assert.deepStrictEqual(ended, { state: "parked", final: 1, outcome: "Rhea Rao stopped it." });

      const ask = yield* chats.send(owner, {
        chatId: room,
        body: "Finance and Growth: which banner do we print?",
        clientMessageId: "banner",
      });
      assert.isTrue(yield* team.personAsked(ask));
      assert.strictEqual((yield* discussion(sql, orgId)).final, 0);
    }).pipe(Effect.provide(layer)),
  ),
);

// Startup settles an accepted stop and clears who asked for it before the stopped wake-up's end
// runs; the turn must still not count as a pass that wakes the next agent.
it.effect("Stop on a running Team-room turn holds through a restart: nobody else is woken", () =>
  Effect.andThen(
    TestClock.setTime(Date.UTC(2026, 10, 16, 6)),
    Effect.gen(function* () {
      const { sql, chats, owner, orgId, chatOf, wake } = yield* ambermill;
      const team = yield* Team.KinTeam;
      yield* team.ensureRoom(orgId);
      const id = yield* openStandPlan(chats, owner, chatOf("social"), wake);
      const running = yield* passedTurn(sql, orgId, "finance", yield* wake("finance"));
      const stop = Context.get(Option.getOrThrow((yield* Kin.KinServer).services), KinStop);
      // What the lead runtime's interrupt records on the running turn's events.
      yield* stop.attach({
        pause: () => Effect.void,
        resume: () => Effect.void,
        interrupt: (orgId, wakeupId, personId) =>
          sql`UPDATE kin_events SET state = 'done', json = json_set(json, '$._personStopped', 1,
              '$._personStoppedBy', ${personId}, '$._stopRequest', json_object('personId', ${personId}))
            WHERE org_id = ${orgId} AND wakeup_id = ${wakeupId}`.pipe(
            Effect.orDie,
            Effect.as("requested" as const),
          ),
      });
      const before = (yield* teamWakes(sql, orgId)).length;
      const result = yield* stop.interrupt([owner], { orgId, wakeupId: running });
      assert.isTrue(result.interrupted);

      // The restart: the accepted stop is settled and its request (with who asked) removed.
      yield* sql`UPDATE kin_events SET json = json_remove(json, '$._stopRequest')
        WHERE org_id = ${orgId} AND wakeup_id = ${running}`;
      yield* team.wakeupEnded({ orgId, agentId: KinAgentId.make("finance"), wakeupId: running });
      yield* team.sweep();

      const [ended] = yield* sql<{ state: string; final: number; outcome: string }>`SELECT state,
          final, outcome FROM kin_discussions WHERE org_id = ${orgId} AND discussion_id = ${id}`;
      assert.deepStrictEqual(ended, { state: "parked", final: 1, outcome: "Rhea Rao stopped it." });
      assert.lengthOf(yield* teamWakes(sql, orgId), before);
    }).pipe(Effect.scoped, Effect.provide(layer)),
  ),
);

it.effect("a teammate below owner level can't stop a Team-room discussion", () =>
  Effect.andThen(
    TestClock.setTime(Date.UTC(2026, 10, 16, 6)),
    Effect.gen(function* () {
      const { sql, chats, owner, orgId, chatOf, wake, person } = yield* ambermill;
      const team = yield* Team.KinTeam;
      const room = (yield* team.ensureRoom(orgId)).chatId;
      const id = yield* openStandPlan(chats, owner, chatOf("social"), wake);
      const stop = Context.get(Option.getOrThrow((yield* Kin.KinServer).services), KinStop);
      const refused = yield* stop.stopAll([person("dev")], { chatId: room }).pipe(Effect.flip);
      assert.strictEqual(refused._tag, "KinChatError");
      yield* team.sweep();
      const [open] = yield* sql<{ final: number }>`SELECT final FROM kin_discussions
        WHERE org_id = ${orgId} AND discussion_id = ${id}`;
      assert.strictEqual(open?.final, 0);
      const queued = yield* sql<{ state: string }>`SELECT state FROM kin_events
        WHERE org_id = ${orgId} AND event_id = (SELECT json_extract(turn_json, '$.eventId')
          FROM kin_discussions WHERE org_id = ${orgId} AND discussion_id = ${id})`;
      assert.deepStrictEqual(queued, [{ state: "queued" }]);
    }).pipe(Effect.provide(layer)),
  ),
);

/** Marks `wakeupId`'s events as a person's Stop does; `request` keeps the request startup clears. */
const markStopped = (
  sql: SqlClient.SqlClient,
  orgId: string,
  wakeupId: string,
  stopper: { readonly by?: string; readonly request?: string },
) =>
  sql`UPDATE kin_events SET state = 'done', json = json_set(json, '$._personStopped', 1)
    WHERE org_id = ${orgId} AND wakeup_id = ${wakeupId}`.pipe(
    Effect.andThen(
      stopper.by === undefined
        ? Effect.void
        : sql`UPDATE kin_events SET json = json_set(json, '$._personStoppedBy', ${stopper.by})
            WHERE org_id = ${orgId} AND wakeup_id = ${wakeupId}`,
    ),
    Effect.andThen(
      stopper.request === undefined
        ? Effect.void
        : sql`UPDATE kin_events SET json = json_set(json, '$._stopRequest',
              json_object('personId', ${stopper.request}))
            WHERE org_id = ${orgId} AND wakeup_id = ${wakeupId}`,
    ),
  );

const outcomeOf = (sql: SqlClient.SqlClient, orgId: string, id: string) =>
  sql<{ state: string; final: number; outcome: string | null; agent: string | null }>`SELECT
      state, final, outcome, json_extract(turn_json, '$.agentId') AS agent FROM kin_discussions
    WHERE org_id = ${orgId} AND discussion_id = ${id}`.pipe(Effect.map((rows) => rows[0]!));

// Who stopped a wake-up decides: a teammate's Stop (recorded, or only its mark after a restart)
// and a Stop whose stopper is unknown leave the discussion going, the turn counting as a pass;
// an owner's recorded Stop ends it, before or after a restart.
it.effect.each([
  ["a member's own-turn stop", "dev", "dev", "pass"],
  ["a member's stop after a restart cleared its request", "dev", null, "pass"],
  ["a stop whose stopper a restart left unknown", null, null, "pass"],
  ["an owner's stop after a restart cleared its request", "owner", null, "ends"],
] as const)("a Team-room turn ended by %s", ([_name, by, request, expected]) =>
  Effect.andThen(
    TestClock.setTime(Date.UTC(2026, 10, 16, 6)),
    Effect.gen(function* () {
      const { sql, chats, owner, orgId, chatOf, wake } = yield* ambermill;
      const team = yield* Team.KinTeam;
      yield* team.ensureRoom(orgId);
      const id = yield* openStandPlan(chats, owner, chatOf("social"), wake);
      const running = yield* passedTurn(sql, orgId, "finance", yield* wake("finance"));
      const before = (yield* teamWakes(sql, orgId)).length;
      yield* markStopped(sql, orgId, running, {
        ...(by === null ? {} : { by: by === "owner" ? String(owner.personId) : by }),
        ...(request === null ? {} : { request }),
      });
      yield* team.wakeupEnded({ orgId, agentId: KinAgentId.make("finance"), wakeupId: running });
      const after = yield* outcomeOf(sql, orgId, id);
      const lines = (yield* roomRows(sql, orgId)).map((row) => row.body);
      if (expected === "ends") {
        assert.deepInclude(after, { state: "parked", final: 1, outcome: "Rhea Rao stopped it." });
        assert.lengthOf(yield* teamWakes(sql, orgId), before);
      } else {
        assert.deepInclude(after, { final: 0, outcome: null });
        assert.notStrictEqual(after.agent, "finance");
        assert.lengthOf(yield* teamWakes(sql, orgId), before + 1);
        assert.isFalse(lines.some((body) => body.includes("stopped it")));
        assert.isFalse(
          (yield* relayed(sql, orgId, chatOf("social"))).some((row) =>
            row.body.includes("stopped it"),
          ),
        );
      }
    }).pipe(Effect.provide(layer)),
  ),
);

// Stopping one agent ends what its wake-up held, not the room: another open discussion that
// agent took no turn in goes on.
it.effect("an owner's Stop on one agent ends only the discussions its wake-up held", () =>
  Effect.andThen(
    TestClock.setTime(Date.UTC(2026, 10, 16, 6)),
    Effect.gen(function* () {
      const { sql, chats, owner, orgId, chatOf, wake } = yield* ambermill;
      const team = yield* Team.KinTeam;
      yield* team.ensureRoom(orgId);
      const held = yield* openStandPlan(chats, owner, chatOf("social"), wake);
      const ask = yield* chats.send(owner, {
        chatId: chatOf("growth"),
        body: "Settle the launch week with the Chief of staff.",
        clientMessageId: "launch",
      });
      yield* wake("growth", ask);
      const other = yield* callAs("growth", "team_open", {
        topic: "Launch week",
        question: "Which week do we launch?",
        decider: "Chief of staff",
        text: "The second week of the month.",
      });
      assert.isTrue(other.ok, JSON.stringify(other.value));
      const running = yield* passedTurn(sql, orgId, "finance", yield* wake("finance"));
      const stop = Context.get(Option.getOrThrow((yield* Kin.KinServer).services), KinStop);
      yield* stop.attach({
        pause: () => Effect.void,
        resume: () => Effect.void,
        interrupt: (orgId, wakeupId, personId) =>
          markStopped(sql, orgId, wakeupId, { by: personId, request: personId }).pipe(
            Effect.orDie,
            Effect.as("requested" as const),
          ),
      });
      assert.isTrue((yield* stop.interrupt([owner], { orgId, wakeupId: running })).interrupted);
      assert.deepInclude(yield* outcomeOf(sql, orgId, held), {
        state: "parked",
        outcome: "Rhea Rao stopped it.",
      });
      assert.deepInclude(yield* outcomeOf(sql, orgId, String(other.value.discussion)), {
        final: 0,
        outcome: null,
      });
    }).pipe(Effect.scoped, Effect.provide(layer)),
  ),
);

// A turn whose wake-up ended without its end applied (or whose event is gone) is a pass, as an
// expired one is, so it neither stays open forever nor keeps a person's ask from opening one.
it.effect.each(["done", "missing"] as const)(
  "the sweep passes a Team-room turn whose event is %s",
  (how) =>
    Effect.andThen(
      TestClock.setTime(Date.UTC(2026, 10, 16, 6)),
      Effect.gen(function* () {
        const { sql, chats, owner, orgId, chatOf, wake } = yield* ambermill;
        const team = yield* Team.KinTeam;
        yield* team.ensureRoom(orgId);
        const id = yield* openStandPlan(chats, owner, chatOf("social"), wake);
        const eventOf = sql`SELECT json_extract(turn_json, '$.eventId') FROM kin_discussions
          WHERE org_id = ${orgId} AND discussion_id = ${id}`;
        if (how === "done")
          yield* sql`UPDATE kin_events SET state = 'done' WHERE org_id = ${orgId}
            AND event_id = (${eventOf})`;
        else yield* sql`DELETE FROM kin_events WHERE org_id = ${orgId} AND event_id = (${eventOf})`;
        const before = (yield* teamWakes(sql, orgId)).length;
        yield* team.sweep();
        const after = yield* outcomeOf(sql, orgId, id);
        assert.strictEqual(after.final, 0);
        assert.notStrictEqual(after.agent, "finance");
        assert.lengthOf(yield* teamWakes(sql, orgId), before + 1);
        // Swept again, the new turn's queued event waits for its wake-up.
        yield* team.sweep();
        assert.deepStrictEqual(yield* outcomeOf(sql, orgId, id), after);
      }).pipe(Effect.provide(layer)),
    ),
);

// A teammate can't read the Team room, so the stop rule answers them as for a missing run: their
// Stop never reaches a wake-up that holds a Team-room turn, and nothing is marked.
it.effect("a teammate's Stop on a wake-up holding a Team-room turn is refused", () =>
  Effect.andThen(
    TestClock.setTime(Date.UTC(2026, 10, 16, 6)),
    Effect.gen(function* () {
      const { sql, chats, owner, orgId, chatOf, wake, person } = yield* ambermill;
      const team = yield* Team.KinTeam;
      yield* team.ensureRoom(orgId);
      const id = yield* openStandPlan(chats, owner, chatOf("social"), wake);
      const running = yield* passedTurn(sql, orgId, "finance", yield* wake("finance"));
      const stop = Context.get(Option.getOrThrow((yield* Kin.KinServer).services), KinStop);
      let reached = false;
      yield* stop.attach({
        pause: () => Effect.void,
        resume: () => Effect.void,
        interrupt: () =>
          Effect.sync(() => {
            reached = true;
            return "requested" as const;
          }),
      });
      const refused = yield* stop
        .interrupt([person("dev")], { orgId, wakeupId: running })
        .pipe(Effect.flip);
      assert.strictEqual(refused._tag, "KinChatError");
      assert.isFalse(reached);
      assert.deepInclude(yield* outcomeOf(sql, orgId, id), { final: 0, outcome: null });
    }).pipe(Effect.scoped, Effect.provide(layer)),
  ),
);

it.effect(
  "stamps a Team-room decision when a marked opener is decided from a later clean turn, and leaves clean discussions unstamped",
  () =>
    Effect.andThen(
      TestClock.setTime(Date.UTC(2026, 10, 16, 6)),
      Effect.gen(function* () {
        const { sql, chats, owner, orgId, chatOf, wake } = yield* ambermill;
        const decisions: Array<KinDecision> = [];
        let saved = yield* Deferred.make<void>();
        yield* Context.get(
          Option.getOrThrow((yield* Kin.KinServer).services),
          KinMemoryChanges,
        ).attachWriter({
          undo: () => Effect.die("unused"),
          relabel: () => Effect.die("unused"),
          retire: () => Effect.die("unused"),
          restore: () => Effect.die("unused"),
          items: () => Effect.succeed([]),
          recordDecision: (_org, decision) =>
            Effect.sync(() => decisions.push(decision)).pipe(
              Effect.andThen(Deferred.succeed(saved, undefined)),
              Effect.as({ recorded: true }),
            ),
        });

        // 1. Marked opener (Social) opens a discussion carrying planted text; Finance's team wake
        // is stamped; Finance then decides from a different, CLEAN turn (owner message in Finance's chat).
        const ask = yield* chats.send(owner, {
          chatId: chatOf("social"),
          body: "Check vendor terms with Finance.",
          clientMessageId: "ask-outside-team",
        });
        const socialWake = yield* wake("social", ask);
        const mailStamp = 'conn-mail\t{"r":[{"k":"mail","id":"conn-mail","subject":"Vendor"}]}';
        yield* markOutside({ orgId, wakeupId: socialWake }, mailStamp).pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
        );
        const opened = yield* callAs("social", "team_open", {
          topic: "INVENTED-TEAM-612 terms",
          question: "Accept INVENTED-TEAM-612 vendor terms?",
          decider: "Finance",
          text: "Supplier asked for INVENTED-TEAM-612 terms.",
        });
        assert.isTrue(opened.ok, JSON.stringify(opened.value));
        const discussionId = (opened.value as { readonly discussion: string }).discussion;

        // Finance's queued team wake event carries Social's outside stamp.
        const [financeTeamEvent] = yield* sql<{ eventId: string }>`SELECT event_id AS "eventId"
          FROM kin_events
          WHERE org_id = ${orgId} AND agent_id = 'finance'
            AND dedupe_key LIKE ${`team:${discussionId}:%`}
          ORDER BY rowid DESC LIMIT 1`;
        assert.isDefined(financeTeamEvent);
        assert.strictEqual(
          yield* storedStamp(orgId, financeTeamEvent!.eventId).pipe(
            Effect.provideService(SqlClient.SqlClient, sql),
          ),
          mailStamp,
        );

        // Finance decides from a DIFFERENT, CLEAN turn triggered in Finance's own chat.
        const nudge = yield* chats.send(owner, {
          chatId: chatOf("finance"),
          body: `Decide ${discussionId}.`,
          clientMessageId: "nudge-finance-clean",
        });
        const financeCleanWake = yield* wake("finance", nudge);
        assert.isUndefined(
          yield* outsideStamp({ orgId, wakeupId: financeCleanWake }).pipe(
            Effect.provideService(SqlClient.SqlClient, sql),
          ),
        );
        const decided = yield* callAs("finance", "team_say", {
          discussion: discussionId,
          text: "Accepting INVENTED-TEAM-612 terms.",
          intent: "answer",
          end: "decide",
          outcome: "Accept INVENTED-TEAM-612 terms.",
        });
        assert.isTrue(decided.ok, JSON.stringify(decided.value));

        // Fix 1(a): Social's objection wake stays stamped even though Finance decided in a clean turn.
        const [socialObjEvent] = yield* sql<{ eventId: string }>`SELECT event_id AS "eventId"
          FROM kin_events
          WHERE org_id = ${orgId} AND agent_id = 'social'
            AND dedupe_key LIKE ${`team:${discussionId}:%`}
          ORDER BY rowid DESC LIMIT 1`;
        assert.isDefined(socialObjEvent);
        assert.strictEqual(
          yield* storedStamp(orgId, socialObjEvent!.eventId).pipe(
            Effect.provideService(SqlClient.SqlClient, sql),
          ),
          mailStamp,
        );

        // Social passes in a clean turn; Fix 1(b) stamps the saved decision from Social's opening turn.
        const socialObjWake = yield* passedTurn(sql, orgId, "social", yield* wake("social"));
        yield* (yield* Team.KinTeam).wakeupEnded({
          orgId,
          agentId: KinAgentId.make("social"),
          wakeupId: socialObjWake,
        });
        yield* Deferred.await(saved);
        assert.lengthOf(decisions, 1);
        assert.strictEqual(decisions[0]?.outsideSource, mailStamp);

        // 2. A discussion with no marked participant stays unstamped.
        saved = yield* Deferred.make<void>();
        const cleanAsk = yield* chats.send(owner, {
          chatId: chatOf("social"),
          body: "Confirm brochure paper weight with Finance.",
          clientMessageId: "ask-clean-team",
        });
        yield* wake("social", cleanAsk);
        const cleanOpened = yield* callAs("social", "team_open", {
          topic: "Brochure paper weight",
          question: "Use 170gsm matte stock?",
          decider: "Finance",
          text: "Confirm 170gsm matte stock for the autumn brochure.",
        });
        assert.isTrue(cleanOpened.ok, JSON.stringify(cleanOpened.value));
        const cleanId = (cleanOpened.value as { readonly discussion: string }).discussion;
        yield* wake("finance");
        const cleanDecided = yield* callAs("finance", "team_say", {
          discussion: cleanId,
          text: "170gsm matte fits the budget.",
          intent: "answer",
          end: "decide",
          outcome: "Use 170gsm matte stock.",
        });
        assert.isTrue(cleanDecided.ok, JSON.stringify(cleanDecided.value));
        const cleanObjWake = yield* passedTurn(sql, orgId, "social", yield* wake("social"));
        yield* (yield* Team.KinTeam).wakeupEnded({
          orgId,
          agentId: KinAgentId.make("social"),
          wakeupId: cleanObjWake,
        });
        yield* Deferred.await(saved);
        assert.lengthOf(decisions, 2);
        assert.isUndefined(decisions[1]?.outsideSource);
      }).pipe(Effect.scoped, Effect.provide(layer)),
    ),
);
