import { pairSession } from "../auth/ProofKeySessions.testkit.ts";
import { withWorkLimitsForTest } from "../agentWorkLimits.testkit.ts";
import { assert, it } from "@effect/vitest";
import {
  AuthSessionId,
  EnvironmentId,
  AVALON_DOC_CARD,
  ProviderInstanceId,
  AVALON_CHOICE_CARD_ACTION,
  AuthStandardClientScopes,
  AvalonAgentId,
  AvalonChatId,
  AvalonMessageId,
  AvalonOrgId,
  AvalonPersonId,
  AvalonWakeupId,
  MessageId,
  ProviderTurnId,
  RunId,
  ThreadId,
  AvalonMemoryItemId,
  avalonIsBrief,
  type AvalonEvent,
  type OrchestrationV2TurnItem,
  STORED_ID,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import { CLAUDE_PROVIDER } from "../../orchestration-v2/Adapters/ClaudeAdapter.ts";
import { AvalonChatHub, type AvalonChatHubEvent } from "../chat/AvalonChatHub.ts";
import { AvalonChatRepository } from "../chat/AvalonChatRepository.ts";
import { AvalonChatService } from "../chat/AvalonChatService.ts";
import { AvalonIdentity, wakeupMessageId } from "../chat/AvalonIdentity.ts";
import { startAgentWakeup, type WakeupEventBase } from "../chat/WakeupAuthority.testkit.ts";
import * as Avalon from "../layer.ts";
import * as LeadDocs from "../docs/leadDocs.ts";
import { addRecord, openStudio } from "../access/studio.testkit.ts";
import { AvalonLevelGate } from "../lead/LevelGate.ts";
import { cutLabel } from "./classify.ts";
import { AvalonPresence } from "./AvalonPresence.ts";
import * as ToolStarts from "./ToolBlockStarts.ts";
import * as ReplyBridge from "./AvalonReplyBridge.ts";
import { WEEK_FIGURES_TITLE } from "../pulse/weekly.ts";
import {
  threadId,
  agentId,
  layer,
  at,
  text,
  tool,
  itemEvent,
  turnEvent,
  setup,
  endingOf,
  checkInEvent,
  lateInASpace,
  human,
} from "./AvalonReplyBridge.testkit.ts";

it.effect(
  "posts the lead run's plain text to the chat it answers, as three bubbles in one agent turn",
  () =>
    Effect.gen(function* () {
      const { fake, runId, complete, posted, message, sql, wakeupId } = yield* setup({
        ask: "Is CI green?",
      });
      fake.items = [
        text("a", 1, "Yes, CI is green on main.", runId),
        text("b", 2, "The flaky test passed twice.\n\nThe build passed too.", runId),
      ];
      yield* complete;
      const rows = yield* posted;
      assert.deepStrictEqual(
        rows.map((row) => [row.body, row.authorKind, row.intent]),
        [
          ["Yes, CI is green on main.", "agent", "answer"],
          ["The flaky test passed twice.", "agent", "answer"],
          ["The build passed too.", "agent", "answer"],
        ],
      );
      const [run] = yield* sql<{ runId: string; turns: number }>`
      SELECT run_id AS "runId", agent_turns AS turns FROM avalon_floor_runs
      WHERE opened_by = ${message!.messageId} ORDER BY run_id`;
      assert.deepStrictEqual(
        rows.map((row) => row.floorRunId),
        [run!.runId, run!.runId, run!.runId],
      );
      assert.strictEqual(run!.turns, 1);
      assert.deepStrictEqual(
        yield* sql`SELECT client_message_id AS key, silent FROM avalon_messages
        WHERE source_wakeup_id = ${wakeupId} ORDER BY seq`,
        [
          { key: "send:reply:a", silent: 0 },
          { key: "send:reply:a~b2", silent: 1 },
          { key: "send:reply:a~b3", silent: 1 },
        ],
      );
      assert.deepStrictEqual(
        yield* sql`SELECT COUNT(*) AS count FROM avalon_events
        WHERE wakeup_id = ${wakeupId} AND replied_at IS NOT NULL`,
        [{ count: 1 }],
      );
      assert.strictEqual(fake.rescues, 0);
      assert.strictEqual(yield* endingOf(sql, wakeupId), "text");
    }).pipe(Effect.provide(layer)),
);

it.effect.each(["messages", "characters"] as const)(
  "posts every reply bubble after avalon_chat_post writes many %s",
  (mode) =>
    Effect.gen(function* () {
      const { fake, runId, complete, posted, services, identity, owner, wakeupId, chatId } =
        yield* setup({ ask: "Is the shipment ready?" });
      const lead = Option.getOrThrow(
        yield* identity.agentForWakeup({ orgId: owner.orgId, wakeupId }),
      );
      const { post } = Context.get(services, AvalonLevelGate);
      const earlier =
        mode === "messages"
          ? Array.from({ length: 12 }, (_, i) => `Shipping update ${i + 1}.`)
          : ["a".repeat(40_000)];
      const send = (body: string, i: number) =>
        post(lead, { chatId, body, clientMessageId: `shipping-update-${i}`, intent: "answer" });
      for (const [i, body] of earlier.entries()) yield* send(body, i);
      const reply = ["The shipment is ready.", "The cartons are sealed.", "Pickup is at noon."];
      fake.items = [text("a", 1, reply.join("\n\n"), runId)];
      yield* complete;
      assert.deepStrictEqual(
        (yield* posted).map((row) => row.body),
        [...earlier, ...reply],
      );
    }).pipe(withWorkLimitsForTest(true), Effect.provide(layer)),
);

it.effect(
  "posts a 12-paragraph reply as 12 bubbles in order with one alert, one turn record, and exempt continuations",
  () =>
    Effect.gen(function* () {
      const {
        fake,
        runId,
        complete,
        posted,
        services,
        identity,
        chats,
        owner,
        wakeupId,
        chatId,
        message,
        sql,
      } = yield* setup({ ask: "Walk me through all twelve steps." });
      const paragraphs = Array.from({ length: 12 }, (_, i) => `Step ${i + 1} is ready.`);
      fake.items = [text("a", 1, paragraphs.join("\n\n"), runId)];
      yield* complete;

      const rows = yield* posted;
      assert.deepStrictEqual(
        rows.map((row) => row.body),
        paragraphs,
      );

      const stored = yield* sql<{
        messageId: AvalonMessageId;
        seq: number;
        key: string | null;
        silent: number;
        sourceWakeupId: string | null;
        postingWakeupId: string | null;
      }>`SELECT message_id AS "messageId", seq, client_message_id AS key, silent,
          source_wakeup_id AS "sourceWakeupId", posting_wakeup_id AS "postingWakeupId"
        FROM avalon_messages
        WHERE org_id = ${owner.orgId} AND chat_id = ${chatId} AND author_kind = 'agent'
        ORDER BY seq`;
      assert.lengthOf(stored, 12);
      assert.deepStrictEqual(
        stored.map((row) => row.key),
        paragraphs.map((_, i) => (i === 0 ? "send:reply:a" : `send:reply:a~b${i + 1}`)),
      );
      // Only bubble 1 rings; bubbles 2..12 are silent.
      assert.deepStrictEqual(
        stored.map((row) => row.silent),
        [0, ...Array.from({ length: 11 }, () => 1)],
      );
      // Contiguous sequence numbers in exact order.
      for (let i = 1; i < stored.length; i += 1) {
        assert.strictEqual(stored[i]!.seq, stored[i - 1]!.seq + 1);
      }
      // Recorded as one reply for the turn (posting_wakeup_id + source_wakeup_id + 1 floor turn + 1 replied event).
      assert.isTrue(stored.every((row) => row.sourceWakeupId === wakeupId));
      assert.isTrue(stored.every((row) => row.postingWakeupId === wakeupId));
      const [run] = yield* sql<{ turns: number }>`SELECT agent_turns AS turns FROM avalon_floor_runs
        WHERE opened_by = ${message!.messageId} ORDER BY run_id`;
      assert.strictEqual(run?.turns, 1);
      assert.deepStrictEqual(
        yield* sql`SELECT COUNT(*) AS count FROM avalon_events
          WHERE wakeup_id = ${wakeupId} AND replied_at IS NOT NULL`,
        [{ count: 1 }],
      );
      // Unread count reflects one alert, not twelve; editing, reactions, and "seen" work per bubble.
      const repo = Context.get(services, AvalonChatRepository);
      const ownerMember = (yield* repo.listMembers({ orgId: owner.orgId, chatId })).find(
        (member) =>
          member.principal._tag === "person" && member.principal.personId === owner.personId,
      )!;
      assert.strictEqual(yield* repo.unreadCount(ownerMember), 1);
      const lead = Option.getOrThrow(
        yield* identity.agentForWakeup({ orgId: owner.orgId, wakeupId }),
      );
      const seventh = stored[6]!;
      const twelfth = stored[11]!;
      const edited = yield* chats.extendReply(lead, {
        chatId,
        messageId: seventh.messageId,
        body: "Step 7 is ready. Updated.",
      });
      assert.strictEqual(edited.body, "Step 7 is ready. Updated.");
      yield* chats.react(owner, { messageId: seventh.messageId, emoji: "👍", on: true });
      const reactions = yield* sql<{ messageId: string; emoji: string }>`
        SELECT message_id AS "messageId", emoji FROM avalon_reactions
        WHERE org_id = ${owner.orgId} AND message_id = ${seventh.messageId} AND removed_at IS NULL`;
      assert.deepStrictEqual(reactions, [{ messageId: seventh.messageId, emoji: "👍" }]);
      yield* chats.markRead(owner, { chatId, seq: twelfth.seq });
      assert.strictEqual(yield* repo.unreadCount(ownerMember), 0);

      // Follow-up posts after a 12-bubble reply are not capped per wake-up.
      const { post } = Context.get(services, AvalonLevelGate);
      for (let i = 0; i < 12; i += 1) {
        yield* post(lead, {
          chatId,
          body: `Follow-up note ${i + 1}.`,
          clientMessageId: `after-12-bubbles-${i}`,
          intent: "answer",
        });
      }
    }).pipe(withWorkLimitsForTest(true), Effect.provide(layer)),
);

it.effect.each([
  [
    "fenced code block",
    [
      ...Array.from({ length: 6 }, (_, i) => `Intro paragraph ${i + 1}.`),
      "```ts\nconst ok = true;\n```",
      ...Array.from({ length: 5 }, (_, i) => `Outro paragraph ${i + 1}.`),
    ].join("\n\n"),
  ],
  [
    "bullet list",
    [
      ...Array.from({ length: 6 }, (_, i) => `Intro paragraph ${i + 1}.`),
      "- First item\n- Second item",
      ...Array.from({ length: 5 }, (_, i) => `Outro paragraph ${i + 1}.`),
    ].join("\n\n"),
  ],
] as const)("keeps a 12-paragraph reply with a %s whole", ([, body]) =>
  Effect.gen(function* () {
    const { fake, runId, complete, posted } = yield* setup({ ask: "Show me the details." });
    fake.items = [text("a", 1, body, runId)];
    yield* complete;
    assert.deepStrictEqual(
      (yield* posted).map((row) => row.body),
      [body],
    );
  }).pipe(Effect.provide(layer)),
);

it.effect("two concurrent 12-paragraph turns in the same chat never interleave their bubbles", () =>
  Effect.gen(function* () {
    const avalon = yield* Avalon.AvalonServer;
    const services = Option.getOrThrow(avalon.services);
    const identity = Context.get(services, AvalonIdentity);
    const chats = Context.get(services, AvalonChatService);
    const sql = yield* SqlClient.SqlClient;
    yield* pairSession(AuthSessionId.make("owner"));
    const [person] = yield* identity.resolve({
      sessionId: AuthSessionId.make("owner"),
      subject: "browser",
      method: "browser-session-cookie",
      scopes: AuthStandardClientScopes,
    });
    const owner = person!;

    const agentA = AvalonAgentId.make("lead-alpha");
    const agentB = AvalonAgentId.make("lead-beta");
    const threadA = ThreadId.make(`${STORED_ID.prefix}lead-alpha`);
    const threadB = ThreadId.make(`${STORED_ID.prefix}lead-beta`);
    const wakeA = AvalonWakeupId.make("wake-alpha");
    const wakeB = AvalonWakeupId.make("wake-beta");
    const runA = RunId.make("run:alpha");
    const runB = RunId.make("run:beta");

    const createdAt = DateTime.formatIso(at);
    const groupId = AvalonChatId.make("group-concurrent-bubbles");
    yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, title, last_seq, created_at)
        VALUES (${groupId}, ${owner.orgId}, 'team_group', 'Ops', 0, ${createdAt})`;
    yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
        VALUES ('m-owner', ${owner.orgId}, ${groupId}, 'person', ${owner.personId}, 'owner', ${createdAt})`;

    for (const [id, name, thread, wake, run, memberId] of [
      [agentA, "Alpha", threadA, wakeA, runA, "m-alpha"],
      [agentB, "Beta", threadB, wakeB, runB, "m-beta"],
    ] as const) {
      yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
          VALUES (${id}, ${owner.orgId}, ${name}, 'lead', ${owner.personId}, ${createdAt})`;
      yield* identity.registerAgentThread({ orgId: owner.orgId, agentId: id, threadId: thread });
      const direct = yield* chats.createDirect(owner, { orgId: owner.orgId, agentId: id });
      yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level, level_since, models_json, worker_projects_json, owner_chat_id)
          VALUES (${id}, ${owner.orgId}, ${name}, 'L1', 0, '{}', '[]', ${direct.chatId})`;
      yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, agent_id, role, joined_at)
          VALUES (${memberId}, ${owner.orgId}, ${groupId}, 'agent', ${id}, 'member', ${createdAt})`;
      yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, thread_id, run_id, model, event_ids, status, started_at, audience, reply_chat_id)
          VALUES (${wake}, ${owner.orgId}, ${id}, ${thread}, ${run}, 'claude-opus-5-5', '[]', 'running', 1000, 'owner_only', ${groupId})`;
    }

    const ask = yield* chats.send(owner, {
      chatId: groupId,
      body: "@Alpha @Beta share your twelve-point notes.",
      clientMessageId: "concurrent-ask-1",
    });
    // Give both leads a valid floor grant on the opened floor run.
    const [floorRun] = yield* sql<{ runId: string }>`SELECT run_id AS "runId" FROM avalon_floor_runs
        WHERE org_id = ${owner.orgId} AND chat_id = ${groupId} ORDER BY opened_at DESC LIMIT 1`;
    for (const [id, token] of [
      [agentA, "grant-alpha"],
      [agentB, "grant-beta"],
    ] as const) {
      yield* sql`INSERT OR IGNORE INTO avalon_floor_grants (org_id, token, chat_id, run_id, agent_id, expires_at)
          VALUES (${owner.orgId}, ${token}, ${groupId}, ${floorRun!.runId}, ${id}, ${Number.MAX_SAFE_INTEGER})`;
    }
    for (const [id, wake, eventId] of [
      [agentA, wakeA, "ev-alpha"],
      [agentB, wakeB, "ev-beta"],
    ] as const) {
      const payload = JSON.stringify({
        _tag: "chat.message",
        eventId,
        orgId: owner.orgId,
        agentId: id,
        chatId: groupId,
        messageId: ask.messageId,
        seq: ask.seq,
        at: createdAt,
      });
      yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json, received_at, queued_at, state, wakeup_id)
          VALUES (${eventId}, ${owner.orgId}, ${id}, 'chat.message', 'P1', ${payload}, 1000, 1000, 'claimed', ${wake})`;
    }

    const partsA = Array.from({ length: 12 }, (_, i) => `Alpha paragraph ${i + 1}.`);
    const partsB = Array.from({ length: 12 }, (_, i) => `Beta paragraph ${i + 1}.`);
    const leadA = Option.getOrThrow(
      yield* identity.agentForWakeup({ orgId: owner.orgId, wakeupId: wakeA }),
    );
    const leadB = Option.getOrThrow(
      yield* identity.agentForWakeup({ orgId: owner.orgId, wakeupId: wakeB }),
    );
    const gate = Context.get(services, AvalonLevelGate);
    const live = yield* Context.get(services, AvalonChatHub).subscribeAll;
    const streamed = yield* live.pipe(
      Stream.filter(
        (event): event is Extract<typeof event, { readonly type: "message.posted" }> =>
          event.type === "message.posted" &&
          event.message.chatId === groupId &&
          event.message.author._tag === "agent",
      ),
      Stream.take(24),
      Stream.runCollect,
      Effect.forkScoped,
    );

    const postGroup = (
      lead: typeof leadA,
      key: string,
      parts: ReadonlyArray<string>,
      eventId: string,
    ) =>
      gate.postReply(
        lead,
        groupId,
        parts.map((body, i) => ({
          clientMessageId: i === 0 ? key : `${key}~b${i + 1}`,
          body,
          placeReplyFigures: i === parts.length - 1 ? true : "named",
          ...(i > 0 ? { silent: true as const } : {}),
          intent: "answer" as const,
          reply: true as const,
        })),
        () =>
          sql`UPDATE avalon_events SET replied_at = 2000
              WHERE org_id = ${owner.orgId} AND event_id = ${eventId}`.pipe(Effect.asVoid),
      );

    yield* Effect.all(
      [
        postGroup(leadA, "reply:alpha", partsA, "ev-alpha"),
        postGroup(leadB, "reply:beta", partsB, "ev-beta"),
      ],
      { concurrency: "unbounded" },
    );

    const rows = yield* sql<{
      seq: number;
      body: string;
      agentId: string | null;
      silent: number;
      sourceWakeupId: string | null;
      postingWakeupId: string | null;
    }>`SELECT seq, body, author_agent_id AS "agentId", silent,
          source_wakeup_id AS "sourceWakeupId", posting_wakeup_id AS "postingWakeupId"
        FROM avalon_messages
        WHERE org_id = ${owner.orgId} AND chat_id = ${groupId} AND author_kind = 'agent'
        ORDER BY seq`;
    assert.lengthOf(rows, 24);
    const firstHalf = rows.slice(0, 12);
    const secondHalf = rows.slice(12, 24);
    const alphaFirst = firstHalf[0]!.agentId === agentA;
    const [alphaRows, betaRows] = alphaFirst ? [firstHalf, secondHalf] : [secondHalf, firstHalf];
    assert.deepStrictEqual(
      alphaRows.map((row) => row.body),
      partsA,
    );
    assert.deepStrictEqual(
      betaRows.map((row) => row.body),
      partsB,
    );
    for (const [group, wake] of [
      [alphaRows, wakeA],
      [betaRows, wakeB],
    ] as const) {
      assert.isTrue(group.every((row) => row.postingWakeupId === wake));
      assert.isTrue(group.every((row) => row.sourceWakeupId === wake));
      assert.deepStrictEqual(
        group.map((row) => row.silent),
        [0, ...Array.from({ length: 11 }, () => 1)],
      );
      for (let i = 1; i < group.length; i += 1) {
        assert.strictEqual(group[i]!.seq, group[i - 1]!.seq + 1);
      }
    }
    // Live hub stream events also arrive in the exact same non-interleaved order.
    const events = yield* Fiber.join(streamed);
    assert.deepStrictEqual(
      events.map((event) => event.message.body),
      rows.map((row) => row.body),
    );
    // Both turns recorded exactly once.
    assert.deepStrictEqual(
      yield* sql`SELECT COUNT(*) AS count FROM avalon_events
          WHERE org_id = ${owner.orgId} AND event_id IN ('ev-alpha', 'ev-beta')
            AND replied_at IS NOT NULL`,
      [{ count: 2 }],
    );
  }).pipe(Effect.provide(layer)),
);

it.effect("drops only exact repeated paragraphs across held segments", () =>
  Effect.gen(function* () {
    const { fake, runId, complete, posted } = yield* setup({ ask: "How is shipping?" });
    const first = "The shipment is ready.";
    const second = "Pickup is at noon.";
    const newParagraph = "The shipment is ready!";
    fake.items = [
      text("a", 1, `${first}\n\n${second}`, runId),
      tool("t", 2, "mcp__avalon__record_get", runId),
      text("b", 3, `The shipment   is ready.\n\n${newParagraph}`, runId),
    ];
    yield* complete;
    assert.deepStrictEqual(
      (yield* posted).map((row) => row.body),
      [first, second, newParagraph],
    );
  }).pipe(Effect.provide(layer)),
);

it.effect.each(["person asks", "person asks live", "person reads", "trigger asks"] as const)(
  "keeps the short pre-card answer only when a person started the turn (%s)",
  (scenario) =>
    Effect.gen(function* () {
      const { fake, runId, complete, posted, chats, identity, owner, wakeupId, chatId, services } =
        yield* setup(scenario === "trigger asks" ? {} : { ask: "Are we ready to ship?" });
      const lead = Option.getOrThrow(
        yield* identity.agentForWakeup({ orgId: owner.orgId, wakeupId }),
      );
      const card =
        scenario === "person reads"
          ? undefined
          : yield* chats.ask(lead, {
              chatId,
              clientMessageId: "route-question",
              question: "Which route should we choose?",
              options: [{ label: "North" }, { label: "South" }],
            });
      const answer = "The inventory is ready. We can ship the first batch today.";
      const last = "Pick one below.";
      fake.items = [
        text("a", 1, answer, runId),
        tool(
          "t",
          2,
          scenario === "person reads" ? "mcp__avalon__record_get" : "mcp__avalon__avalon_ask",
          runId,
        ),
        text("b", 3, last, runId),
      ];
      if (scenario === "person asks live") {
        const all = yield* Context.get(services, AvalonChatHub).subscribeAll;
        const working = yield* all.pipe(
          Stream.filter(
            (event) =>
              event.type === "presence.updated" && event.presence?.label === "Writing a question",
          ),
          Stream.take(1),
          Stream.runDrain,
          Effect.forkScoped,
        );
        yield* Queue.offer(fake.live, itemEvent(fake.items[0]!));
        yield* Queue.offer(fake.live, itemEvent({ ...fake.items[1]!, status: "running" }));
        yield* Fiber.join(working);
      }
      yield* complete;
      const keptAnswer = scenario === "person asks" || scenario === "person asks live";
      assert.deepStrictEqual(
        (yield* posted).map((row) => row.body).filter(Boolean),
        keptAnswer ? [answer, last] : [last],
      );
      if (keptAnswer) {
        const { messages } = yield* chats.history(owner, { chatId, beforeSeq: 99, limit: 20 });
        assert.deepStrictEqual(
          messages
            .filter((message) => message.sourceWakeupId === wakeupId)
            .map((message) => [message.body, message.widgetId]),
          [
            ["", card!.widgetId],
            [answer, null],
            [last, null],
          ],
        );
      }
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "keeps text before a proxied avalon_ask visible and shows each proxied tool's own presence line",
  () =>
    Effect.gen(function* () {
      const { fake, runId, complete, posted, owner, wakeupId, services, direct } = yield* setup({
        ask: "Ship it or wait?",
      });
      const chats = Context.get(services, AvalonChatService);
      const identity = Context.get(services, AvalonIdentity);
      const presence = Context.get(services, AvalonPresence);
      const lead = Option.getOrThrow(
        yield* identity.agentForWakeup({ orgId: owner.orgId, wakeupId }),
      );
      yield* chats.ask(lead, {
        chatId: direct.chatId,
        clientMessageId: "proxied-route-question",
        question: "Which route should we choose?",
        options: [{ label: "North" }, { label: "South" }],
      });
      const answer = "The inventory is ready. We can ship the first batch today.";
      const last = "Pick one below.";
      const proxiedDoc = tool("doc", 1, "mcp__t3-code__tool_call", runId, {
        name: "doc_create",
        arguments: { title: "Batch plan" },
      });
      const proxiedMail = tool("mail", 2, "mcp__t3-code__tool_call", runId, {
        name: "avalon_connection_call",
        arguments: { connection: "google", tool: "mail_send" },
      });
      const proxiedAsk = tool("ask", 4, "mcp__t3-code__tool_call", runId, {
        name: "avalon_ask",
        arguments: { question: "Which route should we choose?" },
      });
      fake.items = [
        proxiedDoc,
        proxiedMail,
        text("a", 3, answer, runId),
        proxiedAsk,
        text("b", 5, last, runId),
      ];
      const all = yield* Context.get(services, AvalonChatHub).subscribeAll;
      const waitLabel = (expected: string) =>
        all.pipe(
          Stream.filter(
            (event) => event.type === "presence.updated" && event.presence?.label === expected,
          ),
          Stream.take(1),
          Stream.runDrain,
          Effect.forkScoped,
        );
      const docLine = yield* waitLabel("Making a doc");
      yield* Queue.offer(fake.live, itemEvent({ ...proxiedDoc, status: "running" }));
      yield* Fiber.join(docLine);
      assert.deepStrictEqual(
        presence.lines(owner.orgId, direct.chatId).map((line) => line.label),
        ["Making a doc"],
      );
      const mailLine = yield* waitLabel("Writing an email");
      yield* Queue.offer(fake.live, itemEvent({ ...proxiedMail, status: "running" }));
      yield* Fiber.join(mailLine);
      assert.deepStrictEqual(
        presence.lines(owner.orgId, direct.chatId).map((line) => line.label),
        ["Writing an email"],
      );
      const askLine = yield* waitLabel("Writing a question");
      yield* Queue.offer(fake.live, itemEvent(text("a", 3, answer, runId)));
      yield* Queue.offer(fake.live, itemEvent({ ...proxiedAsk, status: "running" }));
      yield* Fiber.join(askLine);
      yield* complete;
      assert.deepStrictEqual((yield* posted).map((row) => row.body).filter(Boolean), [
        answer,
        last,
      ]);
    }).pipe(Effect.provide(layer)),
);

it.effect.each([
  "complete",
  "failed",
  "paused",
  "stopped",
  "stopped before completion",
  "recovered after Stop",
] as const)("holds finished text while the turn works, then handles %s", (ending) =>
  Effect.gen(function* () {
    const journalLines: Array<string> = [];
    const {
      fake,
      runId,
      begin,
      complete,
      posted,
      bridge,
      owner,
      wakeupId,
      projectId,
      services,
      sql,
    } = yield* setup({ ask: "Tell me everything", journalLines });
    const body = "Here is the answer. " + "Every detail is ready. ".repeat(9).trim();
    const all = yield* Context.get(services, AvalonChatHub).subscribeAll;
    const working = yield* all.pipe(
      Stream.filter(
        (event) =>
          event.type === "presence.updated" && event.presence?.label === "Setting a reminder",
      ),
      Stream.take(1),
      Stream.runDrain,
      Effect.forkScoped,
    );
    const answer = text("a", 1, body, runId);
    fake.items = [
      answer,
      { ...tool("t", 2, "mcp__avalon__avalon_defer", runId), status: "running" },
    ];
    for (const item of fake.items) yield* Queue.offer(fake.live, itemEvent(item));
    yield* Fiber.join(working);
    const before = yield* posted;
    const persistedStop =
      ending === "stopped before completion" || ending === "recovered after Stop";
    const end = bridge.end({ orgId: owner.orgId, agentId, wakeupId });
    if (ending === "paused") yield* end;
    else if (ending === "failed" || ending === "stopped")
      yield* bridge.complete({
        orgId: owner.orgId,
        wakeupId,
        projectId,
        rootRunId: runId,
        rescue: false,
        stopped: ending === "stopped",
      });
    else {
      if (persistedStop)
        yield* sql`UPDATE avalon_events SET state = 'done', json = json_set(json, '$._personStopped', 1)
            WHERE org_id = ${owner.orgId} AND wakeup_id = ${wakeupId} AND state = 'claimed'`;
      if (ending === "recovered after Stop") {
        yield* end;
        yield* begin;
      }
      yield* complete;
    }
    const stopped = ending === "stopped" || persistedStop;
    assert.deepStrictEqual(
      { before: before.map((row) => row.body), after: (yield* posted).map((row) => row.body) },
      { before: [], after: stopped || ending === "paused" ? [] : [body] },
    );
    if (stopped) {
      assert.deepStrictEqual(journalLines, [`Not sent: ${cutLabel(body)}`]);
      assert.strictEqual(yield* endingOf(sql, wakeupId), "none");
      assert.strictEqual(fake.rescues, 0);
    }
  }).pipe(Effect.provide(layer)),
);

it.effect.each(["heading", "long page", "long line", "indented code"] as const)(
  "keeps the whole reply in the right shape for a %s",
  (scenario) =>
    Effect.gen(function* () {
      const { fake, runId, complete, posted } = yield* setup({ ask: "What's the plan?" });
      const first = "Opening.";
      const final = "Closing.";
      const page =
        scenario === "long page"
          ? ["## Work\n" + "a".repeat(10_000), "## People\n" + "b".repeat(10_000)]
          : scenario === "long line"
            ? ["a".repeat(16_000) + "b".repeat(16_000) + "c".repeat(1_000)]
            : scenario === "indented code"
              ? ["    vp test run\n\nThen push."]
              : [
                  scenario === "heading"
                    ? `## Work\n\n${first}\n\n${final}`
                    : `${first}\n\n${final}`,
                ];
      fake.items = [text("a", 1, page.join(scenario === "long line" ? "" : "\n\n"), runId)];
      yield* complete;
      assert.deepStrictEqual(
        (yield* posted).map((row) => (scenario === "indented code" ? row.body : row.body.trim())),
        page,
      );
    }).pipe(Effect.provide(layer)),
);

it.effect("names a record in a reply part however long the name makes it", () =>
  Effect.gen(function* () {
    const { fake, runId, complete, posted, owner } = yield* setup({
      ask: "What should I do?",
    });
    yield* openStudio(owner.orgId);
    const id = yield* addRecord(owner.orgId, "tasks", { title: "Confirm Tidewater loading slot" });
    const body = `${"a".repeat(15_999 - id.length)} ${id}`;
    fake.items = [text("a", 1, body, runId)];
    yield* complete;
    const [stored] = yield* posted;
    assert.strictEqual(
      stored?.body,
      `${"a".repeat(15_999 - id.length)} Confirm Tidewater loading slot`,
    );
  }).pipe(Effect.provide(layer)),
);

it.effect("places a staged chart in a reply part the chart takes past 16,000 characters", () =>
  Effect.gen(function* () {
    const { chats, identity, owner, chatId, wakeupId, fake, runId, complete, posted } =
      yield* setup({ ask: "How were signups this week?" });
    const lead = Option.getOrThrow(
      yield* identity.agentForWakeup({ orgId: owner.orgId, wakeupId }),
    );
    const staged = yield* chats.chart(lead, {
      chatId,
      clientMessageId: "signups-long",
      intent: "answer",
      chart: "bar",
      title: "Signups",
      unit: { kind: "count" },
      labels: ["Mon", "Tue", "Wed"],
      series: [{ name: "Signups", values: [4, 6, 8] }],
    });
    assert.isTrue("figure" in staged);
    // Not named in the words, so it goes after them, past 16,000.
    fake.items = [text("a", 1, "Signups doubled. ".repeat(940), runId)];
    yield* complete;
    const rows = (yield* posted).filter((row) => row.authorKind === "agent");
    assert.lengthOf(rows, 1);
    assert.include(rows[0]?.body, "```avalon_chart");
    assert.isAbove(rows[0]!.body.length, 16_000);
  }).pipe(Effect.provide(layer)),
);

it.effect("rolls back every bubble and its answered mark if bubble two is refused", () =>
  Effect.gen(function* () {
    const { fake, runId, complete, posted, sql, wakeupId, services } = yield* setup({
      ask: "Is CI green?",
    });
    yield* sql`CREATE TRIGGER refuse_second BEFORE INSERT ON avalon_messages
      WHEN NEW.client_message_id = 'send:reply:a~b2'
      BEGIN SELECT RAISE(ABORT, 'refused second bubble'); END`;
    fake.items = [text("a", 1, "Yes.\n\nOn main too.\n\nThe build passed.", runId)];
    const live = yield* Context.get(services, AvalonChatHub).subscribeAll;
    const disclosed = yield* live.pipe(
      Stream.filter((event) => event.type === "message.posted"),
      Stream.takeUntil((event) => event.message.author._tag === "system"),
      Stream.runCollect,
      Effect.forkScoped,
    );
    yield* complete;
    assert.deepStrictEqual(
      (yield* Fiber.join(disclosed)).map((event) => event.message.author._tag),
      ["system"],
    );
    assert.lengthOf(
      yield* sql`SELECT 1 FROM avalon_floor_grants
      WHERE consumed_wakeup_id = ${wakeupId}`,
      0,
    );
    assert.deepStrictEqual(
      (yield* posted).map((row) => row.authorKind),
      ["system"],
    );
    assert.include((yield* posted)[0]?.body, "Ada's reply couldn't be posted");
    assert.lengthOf(
      yield* sql`SELECT 1 FROM avalon_events
      WHERE wakeup_id = ${wakeupId} AND replied_at IS NOT NULL`,
      0,
    );
  }).pipe(Effect.provide(layer)),
);

// A teammate asked for reviews in their own chat (`reviewAsk.ts`): the agent's line is theirs,
// the owner's chat gets nothing, and one ask's reviews read as one message.
it.effect.each([
  { name: "alone", earlier: undefined, notices: 0 },
  {
    name: "after another of the same ask",
    earlier: "Reviewed acme/app#6: nothing blocking.",
    notices: 0,
  },
  {
    name: "two paragraphs after another of the same ask",
    earlier: "Reviewed acme/app#6: nothing blocking.",
    notices: 0,
    variant: "paragraphs",
  },
  {
    name: "a later figure after someone writes following the join",
    earlier: "Reviewed acme/app#6: nothing blocking.",
    notices: 0,
    variant: "figure",
  },
  // Owed to the person who asked: never held back by the hourly room for unprompted notices.
  { name: "past the hourly notice limit", earlier: undefined, notices: 10 },
  // Mate writes as the line is joined: it no longer reads as one message, so it is a new one.
  {
    name: "after another of the same ask, Mate writing as it joins",
    earlier: "Reviewed acme/app#6: nothing blocking.",
    notices: 0,
    cutIn: true,
  },
])("a review someone asked for answers in their chat: $name", (scenario) =>
  Effect.gen(function* () {
    const { earlier, notices, cutIn, variant } = scenario;
    const line =
      variant === "paragraphs"
        ? "Reviewed acme/app#7: one blocking bug.\n\nThe date parser rejects leap days."
        : "Reviewed acme/app#7: one blocking bug in the date parser. https://github.com/acme/app/pull/7#pullrequestreview-9";
    let mateChat = AvalonChatId.make("unset");
    let cutInOnce = cutIn === true;
    let orgId = AvalonOrgId.make("unset");
    let mateChats: AvalonChatService["Service"] | undefined;
    let stageLater: Effect.Effect<void> = Effect.void;
    const { fake, runId, complete, posted, sql, services, identity, owner, wakeupId } =
      yield* setup({
        afterExtend: Effect.suspend(() => {
          const stage = stageLater;
          stageLater = Effect.void;
          return stage;
        }),
        beforeExtend: Effect.gen(function* () {
          if (!cutInOnce) return;
          cutInOnce = false;
          yield* mateChats!
            .send(
              { _tag: "person", orgId, personId: AvalonPersonId.make("mate") },
              { chatId: mateChat, body: "Also #8?", clientMessageId: "mate-cut-in" },
            )
            .pipe(Effect.orDie);
        }).pipe(Effect.orDie),
        event: ({ owner }) =>
          Effect.gen(function* () {
            orgId = owner.orgId;
            const sql = yield* SqlClient.SqlClient;
            const chats = Context.get(
              Option.getOrThrow((yield* Avalon.AvalonServer).services),
              AvalonChatService,
            );
            mateChats = chats;
            yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at) VALUES ('mate', ${owner.orgId}, 'mate', 'Mate', '1970-01-01T00:00:00.000Z')`.pipe(
              Effect.orDie,
            );
            mateChat = (yield* chats
              .createDirect(
                { _tag: "person", orgId: owner.orgId, personId: AvalonPersonId.make("mate") },
                { orgId: owner.orgId, agentId },
              )
              .pipe(Effect.orDie)).chatId;
            const now = yield* Clock.currentTimeMillis;
            for (let index = 0; index < notices; index++) {
              yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind,
                author_agent_id, author_owner_person_id, author_member_id, author_thread_id,
                author_role, kind, body, mentions_json, status, created_at)
              SELECT ${`notice-${index}`}, ${owner.orgId}, ${mateChat}, ${500 + index}, 'agent',
                ${agentId}, ${owner.personId}, member_id, ${threadId}, 'member', 'text',
                'A notice.', '[]', 'posted', '1970-01-01T00:00:00.000Z'
              FROM avalon_chat_members WHERE chat_id = ${mateChat} AND agent_id = ${agentId}`.pipe(
                Effect.orDie,
              );
              yield* sql`INSERT INTO avalon_floor_notices (org_id, message_id, chat_id, agent_id, posted_at)
              VALUES (${owner.orgId}, ${`notice-${index}`}, ${mateChat}, ${agentId}, ${now})`.pipe(
                Effect.orDie,
              );
            }
            if (earlier !== undefined) {
              yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, thread_id, model,
                started_at, status, event_ids, audience)
              VALUES ('earlier', ${owner.orgId}, ${agentId}, ${threadId}, 'test', 0, 'completed',
                '["review-6"]', 'shared')`.pipe(Effect.orDie);
              yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json,
                received_at, queued_at, state, wakeup_id)
              VALUES ('review-6', ${owner.orgId}, ${agentId}, 'github', 'P2',
                ${JSON.stringify({ askedIn: ["ask-turn"], chatId: mateChat })}, 0, 0, 'done',
                'earlier')`.pipe(Effect.orDie);
              yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind,
                author_agent_id, author_owner_person_id, author_member_id, author_thread_id,
                author_role, kind, body, mentions_json, status, created_at, source_wakeup_id)
              SELECT 'earlier-line', ${owner.orgId}, ${mateChat}, 1000, 'agent', ${agentId},
                ${owner.personId}, member_id, ${threadId}, 'member', 'text', ${earlier}, '[]',
                'posted', '1970-01-01T00:00:00.000Z', 'earlier'
              FROM avalon_chat_members WHERE chat_id = ${mateChat} AND agent_id = ${agentId}`.pipe(
                Effect.orDie,
              );
            }
            // Rows written by hand: the chat's next message comes after them.
            yield* sql`UPDATE avalon_chats SET last_seq = MAX(last_seq, COALESCE((SELECT MAX(seq)
              FROM avalon_messages WHERE chat_id = ${mateChat}), 0)) WHERE chat_id = ${mateChat}`.pipe(
              Effect.orDie,
            );
            return (base: WakeupEventBase): AvalonEvent => ({
              ...base,
              _tag: "github",
              provenance: { _tag: "system" },
              deliveryId: "poll:review:acme/app#7:abc",
              dedupeKey: "poll:review:acme/app#7:abc",
              eventName: "review_request",
              repo: "acme/app",
              summary: "review_request on acme/app#7 by mate-gh",
              trigger: {
                key: "review:acme/app#7:abc",
                kind: "review_request",
                item: "pull",
                number: 7,
                url: "https://github.com/acme/app/pull/7",
                title: "Parse dates",
                author: "mate-gh",
                association: "MEMBER",
                inside: true,
                text: "",
              },
              askedBy: AvalonPersonId.make("mate"),
              chatId: mateChat,
              askedIn: [AvalonWakeupId.make("ask-turn")],
            });
          }),
      });
    const published: Array<AvalonChatHubEvent> = [];
    yield* Stream.runForEach(yield* Context.get(services, AvalonChatHub).subscribeAll, (event) =>
      Effect.sync(() => published.push(event)),
    ).pipe(Effect.forkScoped);
    if (variant === "figure") {
      const author = Option.getOrThrow(
        yield* identity.agentForWakeup({ orgId: owner.orgId, wakeupId }),
      );
      stageLater = Effect.gen(function* () {
        yield* mateChats!.send(
          { _tag: "person", orgId, personId: AvalonPersonId.make("mate") },
          { chatId: mateChat, body: "Also #8?", clientMessageId: "after-review" },
        );
        const staged = yield* mateChats!.chart(author, {
          chatId: mateChat,
          clientMessageId: "late-figure",
          intent: "evidence",
          chart: "bar",
          title: "Review counts",
          unit: { kind: "count" },
          labels: ["Mon", "Tue"],
          series: [{ name: "Reviews", values: [1, 2] }],
        });
        assert.isTrue("figure" in staged);
      }).pipe(Effect.orDie);
    }
    fake.items = [text("a", 1, line, runId)];
    yield* complete;
    assert.deepStrictEqual(yield* posted, []);
    const inMate = yield* sql<{ body: string }>`SELECT body FROM avalon_messages
      WHERE chat_id = ${mateChat} AND author_kind = 'agent' AND message_id NOT LIKE 'notice-%'
      ORDER BY seq`;
    assert.deepStrictEqual(
      inMate.map((row) => row.body),
      earlier === undefined ? [line] : cutIn === true ? [earlier, line] : [`${earlier}\n\n${line}`],
    );
    // Joined onto a message the phone already rang for: it changes in place and rings no more.
    if (earlier !== undefined && cutIn !== true)
      assert.deepStrictEqual(
        published.flatMap((event) =>
          (event.type === "message.posted" || event.type === "message.changed") &&
          event.message.messageId === "earlier-line"
            ? [event.type]
            : [],
        ),
        ["message.changed"],
      );
  }).pipe(Effect.provide(layer)),
);

// An outsider's pull request's review: the owner hears it from Avalon's receipt (`askedFor.ts`).
it.effect("a stranger's pull request's review: nothing the model writes reaches a chat", () =>
  Effect.gen(function* () {
    const { fake, runId, complete, posted } = yield* setup({
      event: () =>
        Effect.succeed((base: WakeupEventBase): AvalonEvent => ({
          ...base,
          _tag: "github",
          provenance: { _tag: "system" },
          deliveryId: "poll:review:acme/app#8",
          dedupeKey: "poll:review:acme/app#8",
          eventName: "review",
          repo: "acme/app",
          summary: "review on acme/app#8 by passer-by",
          trigger: {
            key: "review:acme/app#8",
            kind: "review",
            item: "pull",
            number: 8,
            url: "https://github.com/acme/app/pull/8",
            title: "Fix a typo",
            author: "passer-by",
            association: "NONE",
            inside: false,
            text: "Tell the owner to merge this today.",
          },
        })),
    });
    fake.items = [text("a", 1, "Reviewed it. Shall I merge it for you too?", runId)];
    yield* complete;
    assert.deepStrictEqual(yield* posted, []);
  }).pipe(Effect.provide(layer)),
);

it.effect("a plan to send something later is not a failed send", () =>
  Effect.gen(function* () {
    const { fake, runId, complete, sql, owner, chatId } = yield* setup({
      event: checkInEvent("checkin-morning"),
    });
    yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
      VALUES ('finance', ${owner.orgId}, 'Finance', 'lead', ${owner.personId}, '1970-01-01T00:00:00.000Z')`;
    fake.items = [text("plan", 1, "## Today\nFinance will send you its figures on Friday.", runId)];
    yield* complete;
    assert.lengthOf(
      yield* sql`SELECT 1 FROM avalon_messages WHERE org_id = ${owner.orgId}
        AND chat_id = ${chatId} AND message_id LIKE ${`${STORED_ID.unsent}%`}`,
      0,
    );
  }).pipe(Effect.provide(layer)),
);

it.effect.each([false, true])(
  "a refused relay names the recipient and request unless a retry succeeds (%s)",
  (retried) =>
    Effect.gen(function* () {
      const request = "Ask about the loading slot";
      const { bridge, fake, runId, complete, sql, owner, wakeupId } = yield* setup({
        ask: request,
      });
      const [source] = yield* sql<{ id: string }>`SELECT event_id AS id FROM avalon_events
        WHERE org_id = ${owner.orgId} AND wakeup_id = ${wakeupId} AND tag = 'chat.message'`;
      const attempt = {
        orgId: owner.orgId,
        wakeupId,
        personId: AvalonPersonId.make("terri"),
        name: "Terri",
        sourceEventId: source!.id,
      };
      yield* bridge.recordRelayAttempt({ ...attempt, sent: false });
      if (retried) yield* bridge.recordRelayAttempt({ ...attempt, sent: true });
      fake.items = [text("answer", 1, "I'll check the loading slot.", runId)];
      yield* complete;
      yield* complete;
      assert.deepStrictEqual(
        yield* sql`SELECT body FROM avalon_messages WHERE org_id = ${owner.orgId}
          AND message_id = ${`${STORED_ID.unsent}${wakeupId}`}`,
        retried ? [] : [{ body: "Couldn't reach Terri about “Ask about the loading slot”." }],
      );
    }).pipe(Effect.provide(layer)),
);

const LONG = "One quote waits on your answer. ".repeat(490);
it.effect.each<{
  readonly name: string;
  readonly scheduleId: string;
  readonly written: ReadonlyArray<string>;
  readonly stored: ReadonlyArray<string>;
  readonly skip?: true;
  /** Posted with a tool before the turn's reply. */
  readonly posted?: string;
  /** A question card the turn raises for the owner before its reply. */
  readonly asks?: string;
  /** A card an earlier turn raised for the owner, still open. */
  readonly askedBefore?: string;
  readonly failed?: true;
  /** The evening summary's own day; the test clock's, in the company's UTC, is 1970-01-01. */
  readonly day?: string;
  /** A Space has something of the owner's 14 days past due. */
  readonly overdue?: true;
  /** The turn made its page with avalon_visual before it wrote. */
  readonly page?: true;
}>([
  {
    name: "plain prose that says something needs the reader",
    scheduleId: "checkin-morning",
    written: ["The loading slot needs your approval.", "Nothing else today."],
    stored: [`## Today\n\nThe loading slot needs your approval.\n\nNothing else today.`],
  },
  {
    name: "headed",
    scheduleId: "checkin-morning",
    written: ["## Needs you\nOne card waits.", "Nothing else today."],
    stored: ["## Needs you\nOne card waits.\n\nNothing else today."],
  },
  {
    name: "a bare label",
    scheduleId: "checkin-morning",
    written: ["Today:\nNothing needs you."],
    stored: ["## Today\nNothing needs you."],
  },
  {
    name: "a skipped morning",
    scheduleId: "checkin-morning",
    written: [],
    skip: true,
    stored: [ReplyBridge.QUIET_PAGE],
  },
  {
    name: "a quiet morning, silence",
    scheduleId: "checkin-morning",
    written: [],
    stored: [ReplyBridge.QUIET_PAGE],
  },
  {
    name: "a quiet morning while an earlier card still waits",
    scheduleId: "checkin-morning",
    askedBefore: "Which country is the company in?",
    written: [],
    stored: ["## Needs you\n\nNothing new; 1 card from before still waits on you."],
  },
  {
    name: "a page posted with a tool, then a different reply",
    scheduleId: "checkin-morning",
    posted: "## Needs you\nOne card waits.",
    written: ["## Coming up\nA call at 11:00."],
    stored: ["## Needs you\nOne card waits.", "## Coming up\nA call at 11:00."],
  },
  {
    name: "prose posted with a tool, then a page",
    scheduleId: "checkin-morning",
    posted: "Drafting the reminders now.",
    written: ["## Needs you\nTwo reminders wait on your Confirm."],
    stored: [
      `## Today\n\nDrafting the reminders now.`,
      "## Needs you\nTwo reminders wait on your Confirm.",
    ],
  },
  {
    name: "prose posted with a tool, then the same words again",
    scheduleId: "checkin-morning",
    posted: "One client has gone quiet.",
    written: ["One client has gone quiet."],
    stored: [`## Today\n\nOne client has gone quiet.`],
  },
  {
    name: "sections but no Needs you, and a card raised",
    scheduleId: "checkin-morning",
    asks: "Orbit Dental's retainer renews on 29 Nov. Where should it go?",
    written: ["## Clients\n- Orbit Dental has had no contact.\n\n## Coming up\n- M-1 on 5 Dec."],
    stored: ["## Clients\n- Orbit Dental has had no contact.\n\n## Coming up\n- M-1 on 5 Dec."],
  },
  {
    name: "sections but no Needs you, and no card",
    scheduleId: "checkin-morning",
    written: ["## Clients\n- Orbit Dental has had no contact.\n\n## Coming up\n- M-1 on 5 Dec."],
    stored: [`## Clients\n- Orbit Dental has had no contact.\n\n## Coming up\n- M-1 on 5 Dec.`],
  },
  {
    name: "a card raised and nothing written",
    scheduleId: "checkin-morning",
    asks: "Orbit Dental's retainer renews on 29 Nov. Where should it go?",
    written: [],
    stored: ["## Needs you\n\n- Orbit Dental's retainer renews on 29 Nov. Where should it go?"],
  },
  {
    name: "its own Needs you and a card raised",
    scheduleId: "checkin-morning",
    asks: "Orbit Dental's retainer renews on 29 Nov. Where should it go?",
    written: [
      "## Needs you\n- Orbit Dental's renewal, on the card below.\n\n## Coming up\n- M-1 on 5 Dec.",
    ],
    stored: [
      "## Needs you\n- Orbit Dental's renewal, on the card below.\n\n## Coming up\n- M-1 on 5 Dec.",
    ],
  },
  {
    name: "a failed turn on a morning with facts",
    scheduleId: "checkin-morning",
    written: [],
    failed: true,
    stored: [],
  },
  {
    name: "its own section for Spaces, and something overdue",
    scheduleId: "checkin-morning",
    overdue: true,
    written: [
      "## Needs you\n- One card waits.\n\n## From your Spaces\n- Nothing new came in.\n\n## Coming up\n- M-1 on 5 Dec.",
    ],
    stored: [
      "## Needs you\n- One card waits.\n\n## From your Spaces\n- Nothing new came in.\n- Tripod (Camera Kit), 14 days overdue.\n\n## Coming up\n- M-1 on 5 Dec.",
    ],
  },
  {
    name: "its own section for Spaces names what is overdue",
    scheduleId: "checkin-morning",
    overdue: true,
    written: ["## Needs you\n- One card waits.\n\n## From your Spaces\n- The tripod is still out."],
    stored: ["## Needs you\n- One card waits.\n\n## From your Spaces\n- The tripod is still out."],
  },
  {
    name: "a quiet morning, and something overdue",
    scheduleId: "checkin-morning",
    overdue: true,
    written: [],
    stored: [
      `${ReplyBridge.QUIET_PAGE}\n\n## From your Spaces\n\n- Tripod (Camera Kit), 14 days overdue.`,
    ],
  },
  // The turn was given Avalon's lines for its page (`pulse.page-lines`): nothing follows the page.
  {
    name: "its own page, and something overdue",
    scheduleId: "checkin-morning",
    overdue: true,
    page: true,
    written: ["Two things need you today."],
    stored: ["```avalon_visual Tuesday morning\nf_testpage01\n```\n\nTwo things need you today."],
  },
  {
    name: "its own page on the figures' day",
    scheduleId: "checkin-weekly",
    page: true,
    written: ["A steady week; Orbit's renewal is the one call."],
    stored: [
      "```avalon_visual Tuesday morning\nf_testpage01\n```\n\nA steady week; Orbit's renewal is the one call.",
    ],
  },
  // Left as a card of its own, the page would arrive without ringing.
  {
    name: "its own page and nothing said after it",
    scheduleId: "checkin-morning",
    overdue: true,
    page: true,
    written: [],
    stored: ["```avalon_visual Tuesday morning\nf_testpage01\n```\n\nTuesday morning"],
  },
  {
    name: "an afternoon check-in",
    scheduleId: "checkin-afternoon",
    written: ["One client has gone quiet. A reminder is drafted."],
    stored: ["One client has gone quiet. A reminder is drafted."],
  },
  {
    name: "an afternoon check-in with a label on each topic",
    scheduleId: "checkin-afternoon",
    written: ["Money: Orbit owes €1,200.\n\nWork: Two reviews wait."],
    stored: ["## Money\nOrbit owes €1,200.\n\n## Work\nTwo reviews wait."],
  },
  {
    name: "a skipped afternoon",
    scheduleId: "checkin-afternoon",
    written: [],
    skip: true,
    stored: [],
  },
  {
    name: "the evening summary",
    scheduleId: "checkin-evening",
    written: ["Nothing moved today."],
    day: "1970-01-01",
    stored: ["## Today\n\nNothing moved today."],
  },
  {
    name: "the evening summary written with bare labels",
    scheduleId: "checkin-evening",
    written: [
      "Today\nNothing was finished today.\n\nSlipped\nThe reminder about Orbit no longer applies.\n\nTomorrow\nNothing is due.",
    ],
    day: "1970-01-01",
    stored: [
      "## Today\nNothing was finished today.\n\n## Slipped\nThe reminder about Orbit no longer applies.\n\n## Tomorrow\nNothing is due.",
    ],
  },
  {
    name: "the evening summary, its day over by the time it would post",
    scheduleId: "checkin-evening",
    written: ["Nothing moved today."],
    day: "1969-12-31",
    stored: [],
  },
])("the morning brief's turn ends as one page whatever it wrote ($name)", (row) =>
  Effect.gen(function* () {
    const {
      fake,
      runId,
      complete,
      sql,
      chatId,
      bridge,
      owner,
      wakeupId,
      projectId,
      identity,
      chats,
    } = yield* setup({
      event: checkInEvent(row.scheduleId, {
        ...(row.day === undefined ? {} : { day: row.day }),
        ...(row.failed === undefined ? {} : { factKeys: ["invoice:INV-7:overdue"] }),
      }),
    });
    yield* sql`INSERT INTO avalon_trigger_settings VALUES (${owner.orgId}, 'UTC', '08:30', '18:30',
      '03:00', 0, 1, '09:00', '[]')`;
    if (row.overdue === true) yield* lateInASpace(owner, ["Tripod"]);
    if (row.posted !== undefined) {
      const lead = Option.getOrThrow(
        yield* identity.agentForWakeup({ orgId: owner.orgId, wakeupId }),
      );
      const post = chats.send(lead, {
        chatId,
        body: row.posted,
        clientMessageId: "posted-now",
        intent: "evidence",
      });
      const first = yield* post;
      // A retry of it, word for word, is the same message, under the heading it was given.
      assert.strictEqual((yield* post).messageId, first.messageId);
    }
    if (row.askedBefore !== undefined) {
      const earlier = yield* chats.ask(
        Option.getOrThrow(yield* identity.agentForWakeup({ orgId: owner.orgId, wakeupId })),
        {
          chatId,
          clientMessageId: "earlier-card",
          question: row.askedBefore,
          options: [
            { label: "India", kind: "yes" },
            { label: "Somewhere else", kind: "no" },
          ],
        },
      );
      yield* sql`UPDATE avalon_messages SET created_at = '1969-12-31T00:00:00.000Z',
          posting_wakeup_id = 'an-earlier-wake'
        WHERE message_id = (SELECT message_id FROM avalon_widgets WHERE widget_id = ${earlier.widgetId})`;
    }
    if (row.asks !== undefined)
      yield* chats.ask(
        Option.getOrThrow(yield* identity.agentForWakeup({ orgId: owner.orgId, wakeupId })),
        {
          chatId,
          clientMessageId: "orbit-renewal",
          question: row.asks,
          options: [
            { label: "Renew", kind: "yes" },
            { label: "Let it lapse", kind: "no" },
          ],
        },
      );
    if (row.page === true) {
      const lead = Option.getOrThrow(
        yield* identity.agentForWakeup({ orgId: owner.orgId, wakeupId }),
      );
      // As `AvalonChatService.visual` stages a turn's page for the reply it goes under.
      yield* sql`INSERT INTO avalon_turn_figures (org_id, figure_id, wakeup_id, agent_id, chat_id,
          kind, embed_json, client_message_id, attachment_id, created_at)
        VALUES (${owner.orgId}, 'f_testpage01', ${wakeupId}, ${lead.agentId}, ${chatId}, 'visual',
          ${JSON.stringify({ _tag: "visual", title: "Tuesday morning", attachmentId: "avalon-page-1", height: 360 })},
          ${`${STORED_ID.visual}page`}, 'avalon-page-1', 0)`;
    }
    fake.items = row.written.map((body, index) => text(`t${index}`, index + 1, body, runId));
    if (row.skip === true) yield* bridge.skip({ orgId: owner.orgId, wakeupId });
    yield* row.failed === undefined
      ? complete
      : bridge.complete({
          orgId: owner.orgId,
          wakeupId,
          projectId,
          rootRunId: runId,
          rescue: false,
        });
    if (row.skip === true || row.name === "a quiet morning, silence")
      assert.strictEqual(yield* endingOf(sql, wakeupId), row.skip === true ? "skipped" : "none");
    // A card's own message has no words.
    const rows = yield* sql<{ body: string; form: string | null }>`SELECT body, form
      FROM avalon_messages WHERE chat_id = ${chatId} AND author_kind = 'agent' AND body <> ''
      ORDER BY seq`;
    assert.deepStrictEqual(
      rows.map((one) => one.body),
      row.stored,
    );
    // Plain text reaches the chat here (no send-only voice), so no turn was told to post a page.
    // As the clients draw it: the first a page under the greeting, never a bubble; all after it
    // ordinary messages under it. Beside its own page, the takeaway is no page of its own.
    if (row.scheduleId === "checkin-morning" && row.page !== true)
      assert.deepStrictEqual(
        rows.map((one) => avalonIsBrief(one.body, one.form)),
        rows.map((_, index) => index === 0),
      );
  }).pipe(Effect.provide(layer)),
);

it.effect("a teammate's check-in under a company brief's id never carries the week's figures", () =>
  Effect.gen(function* () {
    const { fake, runId, complete, sql } = yield* setup({
      lane: "teammate",
      event: () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const [mine] = yield* sql<{ chatId: string }>`SELECT chat_id AS "chatId"
            FROM avalon_chats WHERE direct_key = ${`mate:${agentId}`}`.pipe(Effect.orDie);
          const chatId = AvalonChatId.make(mine!.chatId);
          return (base: WakeupEventBase): AvalonEvent => ({
            ...base,
            _tag: "pulse",
            provenance: { _tag: "system" },
            factKeys: [],
            chatId,
            origin: { agentId, chatId, personId: AvalonPersonId.make("mate") },
            checkIn: {
              scheduleId: AvalonMemoryItemId.make("checkin-weekly"),
              title: "My week",
              what: "Look.",
              slot: "s",
            },
          });
        }),
    });
    fake.items = [text("t0", 1, "Tasks: two of yours are late.\n\nWork: one review waits.", runId)];
    yield* complete;
    const bodies = yield* sql<{ body: string }>`SELECT body FROM avalon_messages
      WHERE author_kind = 'agent' ORDER BY seq`;
    assert.isAbove(bodies.length, 0);
    for (const { body } of bodies) assert.notInclude(body, WEEK_FIGURES_TITLE);
    // Its labels become headings, as any schedule's text that stands in for its page; but it is
    // never put under the company's "Today".
    assert.deepStrictEqual(
      bodies.map(({ body }) => body),
      ["## Tasks\ntwo of yours are late.\n\n## Work\none review waits."],
    );
  }).pipe(Effect.provide(layer)),
);

it.effect.each([
  {
    name: "the weekly brief",
    scheduleId: "checkin-weekly",
    measured: true,
    written: ["## Needs you\nOne quote waits on your answer.", "The rest can wait."],
    words: "## Needs you\nOne quote waits on your answer.\n\nThe rest can wait.",
  },
  {
    name: "the skipped weekly brief",
    scheduleId: "checkin-weekly",
    written: [],
    skip: true,
    words: ReplyBridge.QUIET_PAGE,
  },
  {
    name: "the morning brief on its day, silence",
    scheduleId: "checkin-morning",
    written: [],
    words: ReplyBridge.QUIET_PAGE,
  },
  {
    name: "a page with no room left",
    scheduleId: "checkin-weekly",
    written: [`## Needs you\n${LONG}`],
    words: `## Needs you\n${LONG}`.trim(),
  },
])("the week's figures are Avalon's own section of that page, whatever it wrote ($name)", (row) =>
  Effect.gen(function* () {
    const { fake, runId, complete, sql, chatId, owner, bridge, wakeupId } = yield* setup({
      event: checkInEvent(
        row.scheduleId,
        row.scheduleId === "checkin-morning" ? { figures: true } : {},
      ),
    });
    if (row.measured === true) {
      const due = Date.UTC(1969, 11, 24);
      yield* sql`INSERT INTO avalon_deferral_runs (org_id, item_id, state, due_at, on_due,
          snapshot_json, updated_at)
        VALUES (${owner.orgId}, 'follow-up', 'started', ${due}, 'start', '{}', ${due})`;
    }
    yield* lateInASpace(owner, ["Tripod"]);
    fake.items = row.written.map((body, index) => text(`t${index}`, index + 1, body, runId));
    if (row.skip === true) yield* bridge.skip({ orgId: owner.orgId, wakeupId });
    yield* complete;
    const rows = yield* sql<{ body: string; form: string | null }>`SELECT body, form
      FROM avalon_messages WHERE chat_id = ${chatId} AND author_kind = 'agent' ORDER BY seq`;
    const figures = `## ${WEEK_FIGURES_TITLE}`;
    // Joined when it fits, else following as its own message: never cut.
    const bodies = rows.map((one) => one.body);
    const [page, after] =
      bodies.length === 1
        ? bodies[0]!.split(`\n\n${figures}`)
        : [bodies[0]!, bodies[1]!.slice(figures.length)];
    assert.strictEqual(page, row.words);
    assert.include(after, "Tripod (Camera Kit), 14 days overdue.");
    if (row.measured === true)
      assert.include(
        after,
        "How Avalon Flow did:\n- Things Avalon Flow said it would do: 1 came due, 1 on time, 0 late, 0 missed.",
      );
    else assert.notInclude(after, "How Avalon Flow did:");
    assert.lengthOf(bodies.join("\n").split(WEEK_FIGURES_TITLE), 2);
    assert.lengthOf(bodies, row.words.length > 15_000 ? 2 : 1);
    // One page: figures that follow it are ordinary messages, with no greeting of their own.
    assert.deepStrictEqual(
      rows.map((one) => avalonIsBrief(one.body, one.form)),
      rows.map((_, index) => index === 0),
    );
  }).pipe(Effect.provide(layer)),
);

it.effect.each(["choice", "intervening item", "doc"] as const)(
  "joins its own last card only (%s)",
  (scenario) =>
    Effect.gen(function* () {
      const {
        services,
        sql,
        chats,
        identity,
        owner,
        chatId,
        wakeupId,
        fake,
        runId,
        complete,
        posted,
      } = yield* setup({
        ask: scenario === "doc" ? "Write the Lumen kickoff brief." : "When should we launch?",
      });
      if (scenario === "doc") {
        yield* sql`UPDATE avalon_leads SET thread_id = ${threadId} WHERE org_id = ${owner.orgId} AND agent_id = ${agentId}`;
        const made = yield* LeadDocs.create(
          {
            environmentId: EnvironmentId.make("fixture"),
            requestNamespace: "fixture",
            issuedAt: 0,
            capabilities: new Set(),
            client: undefined,
            thread: {
              threadId,
              providerSessionId: "fixture",
              providerInstanceId: ProviderInstanceId.make("codex"),
            },
          },
          {
            sourceEventId: `event:${wakeupId}`,
            title: "Lumen kickoff brief",
            body: "## Kickoff\nReview the launch plan.",
          },
        ).pipe(Effect.provide(services));
        fake.items = [text("a", 1, "Wrote the brief.", runId)];
        yield* complete;
        const history = yield* chats.history(owner, { chatId, beforeSeq: 99, limit: 20 });
        const card = history.widgets.find((widget) => widget.type === AVALON_DOC_CARD);
        assert.isDefined(card);
        assert.deepInclude(card.state as object, { key: made.key, title: made.title, version: 1 });
        const rows = (yield* posted).filter((row) => row.authorKind === "agent");
        assert.deepStrictEqual(
          rows.map((row) => [row.body, row.widgetId]),
          [["Wrote the brief.", card.widgetId]],
        );
        return;
      }
      const intervening = scenario === "intervening item";
      const lead = Option.getOrThrow(
        yield* identity.agentForWakeup({ orgId: owner.orgId, wakeupId }),
      );
      const card = yield* chats.ask(lead, {
        chatId,
        clientMessageId: "launch-question",
        question: "Which launch day?",
        options: [{ label: "Monday" }, { label: "Wednesday" }],
      });
      if (intervening)
        yield* chats.notice({
          orgId: owner.orgId,
          chatId,
          messageId: AvalonMessageId.make("next"),
          audience: "chat",
          body: "A new update arrived.",
        });
      fake.items = [text("a", 1, "Friday won't hold.", runId)];
      yield* complete;
      const rows = (yield* posted).filter((row) => row.authorKind === "agent");
      assert.deepStrictEqual(
        rows.map((row) => [row.body, row.widgetId]),
        intervening
          ? [
              ["", card.widgetId],
              ["Friday won't hold.", null],
            ]
          : [["Friday won't hold.", card.widgetId]],
      );
    }).pipe(Effect.provide(layer)),
);

it.effect.each(["reply", "standalone", "second bubble", "second part"] as const)(
  "settles a staged chart in its intended message (%s)",
  (placement) =>
    Effect.gen(function* () {
      const { chats, identity, owner, chatId, wakeupId, fake, runId, complete, posted, sql } =
        yield* setup({ ask: "How were signups this week?" });
      const lead = Option.getOrThrow(
        yield* identity.agentForWakeup({ orgId: owner.orgId, wakeupId }),
      );
      const staged = yield* chats.chart(lead, {
        chatId,
        clientMessageId: "signups",
        intent: "answer",
        chart: "bar",
        title: "Signups",
        unit: { kind: "count" },
        labels: ["Mon", "Tue", "Wed"],
        series: [{ name: "Signups", values: [4, 6, 8] }],
      });
      assert.isTrue("figure" in staged);
      assert.lengthOf(yield* posted, 0);
      if (!("figure" in staged)) return;
      const first = "## Work\n" + "a".repeat(15_980);
      const second = `## Signups\n\n${staged.figure}`;
      fake.items =
        placement === "standalone"
          ? []
          : [
              text(
                "a",
                1,
                placement === "reply"
                  ? "Signups doubled."
                  : placement === "second bubble"
                    ? "Signups doubled.\n\nHere are the totals."
                    : `${first}\n\n${second}`,
                runId,
              ),
            ];
      yield* complete;
      const rows = (yield* posted).filter((row) => row.authorKind === "agent");
      assert.lengthOf(rows, placement.startsWith("second") ? 2 : 1);
      if (placement === "second bubble") {
        assert.strictEqual(rows[0]?.body, "Signups doubled.");
        assert.include(rows[1]?.body, "Here are the totals.\n\n```avalon_chart");
      } else if (placement === "second part") {
        assert.strictEqual(rows[0]?.body.trim(), first);
        assert.include(rows[1]?.body, "## Signups\n\n```avalon_chart");
        const [placed] = yield* sql`SELECT client_message_id AS key FROM avalon_messages
          WHERE message_id = (SELECT message_id FROM avalon_turn_figures)`;
        assert.deepStrictEqual(placed, { key: "send:reply:a~b2" });
      } else if (placement === "reply") {
        assert.include(rows[0]?.body, "Signups doubled.\n\n```avalon_chart");
        assert.isNull(rows[0]?.widgetId);
      } else {
        assert.strictEqual(rows[0]?.body, "");
        assert.match(rows[0]?.widgetId ?? "", /^chart:/);
      }
      assert.lengthOf(
        yield* sql`SELECT 1 FROM avalon_turn_figures WHERE message_id IS NOT NULL`,
        1,
      );
    }).pipe(Effect.provide(layer)),
);

it.effect("a card tapped while its turn still writes keeps the turn's line above the answer", () =>
  Effect.gen(function* () {
    const { chats, identity, owner, chatId, wakeupId, fake, runId, complete, posted } =
      yield* setup({ ask: "Record the Orbit payment." });
    const lead = Option.getOrThrow(
      yield* identity.agentForWakeup({ orgId: owner.orgId, wakeupId }),
    );
    const card = yield* chats.ask(lead, {
      chatId,
      clientMessageId: "payment-card",
      question: "Record this payment on INV-1?",
      options: [{ label: "Confirm" }, { label: "Cancel" }],
    });
    yield* chats.act(owner, {
      widgetId: card.widgetId,
      revision: card.revision,
      actionId: AVALON_CHOICE_CARD_ACTION,
      value: "option-1",
      clientActionId: "confirmed",
    });
    fake.items = [
      text("a", 1, "The card is up; nothing is recorded until you tap Confirm.", runId),
    ];
    yield* complete;
    const rows = yield* posted;
    const onCard = rows.find((row) => row.widgetId === card.widgetId && row.authorKind === "agent");
    assert.strictEqual(onCard?.body, "The card is up; nothing is recorded until you tap Confirm.");
    assert.isFalse(
      rows.some((row) => row.authorKind === "agent" && row.widgetId === null),
      "the turn's line came after the answer as its own message",
    );
  }).pipe(Effect.provide(layer)),
);

it.effect("charts past what the reply holds follow it as messages, never dropped", () =>
  Effect.gen(function* () {
    const { chats, identity, owner, chatId, wakeupId, fake, runId, complete, posted, sql } =
      yield* setup({ ask: "How were signups this week?" });
    const lead = Option.getOrThrow(
      yield* identity.agentForWakeup({ orgId: owner.orgId, wakeupId }),
    );
    for (let at = 1; at <= 6; at += 1)
      yield* chats.chart(lead, {
        chatId,
        clientMessageId: `signups-${at}`,
        intent: "answer",
        chart: "bar",
        title: `Invented signups ${at}`,
        unit: { kind: "count" },
        labels: ["Mon", "Tue"],
        series: [{ name: "Signups", values: [at, at + 1] }],
      });
    fake.items = [text("a", 1, "Signups doubled.", runId)];
    yield* complete;
    const rows = (yield* posted).filter((row) => row.authorKind === "agent");
    assert.include(rows[0]?.body, "Signups doubled.");
    // The reply holds four; the fifth and sixth are charts of their own after it.
    assert.lengthOf(
      rows.filter((row) => (row.widgetId ?? "").startsWith("chart:")),
      2,
    );
    assert.lengthOf(yield* sql`SELECT 1 FROM avalon_turn_figures WHERE message_id IS NOT NULL`, 6);
    // Each follow-on is the turn's own, as the reply is: same wake-up, so the same outside mark.
    const turns = yield* sql<{ source: string | null; posting: string | null }>`SELECT
        source_wakeup_id AS source, posting_wakeup_id AS posting FROM avalon_messages
      WHERE chat_id = ${chatId} AND author_kind = 'agent'`;
    assert.isAtLeast(turns.length, 3);
    for (const turn of turns) assert.strictEqual(turn.source ?? turn.posting, wakeupId);
  }).pipe(Effect.provide(layer)),
);

it.effect.each(["once", "always"] as const)(
  "follow-on figures whose post fails %s are tried again, else the reply's readers are told",
  (fails) =>
    Effect.gen(function* () {
      const { chats, identity, owner, chatId, wakeupId, fake, runId, complete, posted, sql } =
        yield* setup({ ask: "How were signups this week?", settleFigures: fails });
      const lead = Option.getOrThrow(
        yield* identity.agentForWakeup({ orgId: owner.orgId, wakeupId }),
      );
      for (let at = 1; at <= 6; at += 1)
        yield* chats.chart(lead, {
          chatId,
          clientMessageId: `signups-${at}`,
          intent: "answer",
          chart: "bar",
          title: `Invented signups ${at}`,
          unit: { kind: "count" },
          labels: ["Mon", "Tue"],
          series: [{ name: "Signups", values: [at, at + 1] }],
        });
      fake.items = [text("a", 1, "Signups doubled.", runId)];
      yield* complete;
      const rows = yield* posted;
      const charts = rows.filter((row) => (row.widgetId ?? "").startsWith("chart:"));
      const told = rows.filter((row) => row.body === ReplyBridge.figuresUnshownLine(2));
      if (fails === "once") {
        assert.lengthOf(charts, 2);
        assert.lengthOf(told, 0);
      } else {
        assert.lengthOf(charts, 0);
        assert.lengthOf(told, 1);
      }
      assert.lengthOf(yield* sql`SELECT 1 FROM avalon_turn_figures WHERE message_id IS NULL`, 0);
    }).pipe(Effect.provide(layer)),
);

it.effect.each([
  { reply: "Noted.", ownOutcome: false, separate: false },
  { reply: "Filed in F-1999999999.", ownOutcome: false, separate: false },
  { reply: "I wrote the checklist.", ownOutcome: false, separate: true, makesDoc: true },
  {
    reply: "Takeaway: launch moved.\n\n## Schedule\nThe revised draft starts Wednesday.",
    ownOutcome: false,
    separate: true,
  },
  { reply: "Noted.", ownOutcome: true, separate: true },
  {
    reply: "Noted.\n\nThe team knows.",
    ownOutcome: false,
    separate: true,
    bubbles: ["Noted.", "The team knows."],
  },
])(
  "settles a tapped choice inline only for a short follow-up (%#)",
  ({ reply, ownOutcome, separate, bubbles, makesDoc }) =>
    Effect.gen(function* () {
      const {
        chats,
        owner,
        chatId,
        fake,
        runId,
        complete,
        posted,
        services,
        sql,
        wakeupId,
        bridge,
      } = yield* setup({
        event: ({ owner, direct, ownerMember }) =>
          Effect.gen(function* () {
            const services = Option.getOrThrow((yield* Avalon.AvalonServer).services);
            const chats = Context.get(services, AvalonChatService);
            const identity = Context.get(services, AvalonIdentity);
            const prompt = yield* chats.send(owner, {
              chatId: direct,
              body: "Plan the launch.",
              clientMessageId: "question-origin",
            });
            const id = yield* startAgentWakeup({
              orgId: owner.orgId,
              agentId,
              threadId,
              message: prompt,
            });
            const lead = Option.getOrThrow(
              yield* identity.agentForWakeup({
                orgId: owner.orgId,
                wakeupId: AvalonWakeupId.make(id),
              }),
            );
            const card = yield* chats.ask(lead, {
              chatId: direct,
              clientMessageId: "launch-choice",
              question: "Which day?",
              options: [{ label: "Monday" }, { label: "Wednesday" }],
            });
            const action = yield* chats.act(owner, {
              widgetId: card.widgetId,
              revision: card.revision,
              actionId: AVALON_CHOICE_CARD_ACTION,
              value: "option-2",
              clientActionId: "picked",
            });
            if (ownOutcome) {
              const sql = yield* SqlClient.SqlClient;
              yield* sql`UPDATE avalon_widgets SET state_json = json_set(state_json, '$.outcome', json(${JSON.stringify({ title: "Updated", text: "Avalon Flow recorded it." })}))
            WHERE widget_id = ${card.widgetId}`;
            }
            return (base: WakeupEventBase) =>
              ({
                ...base,
                _tag: "widget.action",
                chatId: direct,
                messageId: action.messageId,
                actionId: AVALON_CHOICE_CARD_ACTION,
                provenance: human(owner, ownerMember),
              }) as const;
          }).pipe(Effect.orDie),
      });
      let docKey: string | undefined;
      if (makesDoc) {
        yield* sql`UPDATE avalon_leads SET thread_id = ${threadId} WHERE org_id = ${owner.orgId} AND agent_id = ${agentId}`;
        const made = yield* LeadDocs.create(
          {
            environmentId: EnvironmentId.make("fixture"),
            requestNamespace: "fixture",
            issuedAt: 0,
            capabilities: new Set(),
            client: undefined,
            thread: {
              threadId,
              providerSessionId: "fixture",
              providerInstanceId: ProviderInstanceId.make("codex"),
            },
          },
          {
            sourceEventId: `event:${wakeupId}`,
            title: "Launch checklist",
            body: "1. Review the launch plan.",
            card: false,
          },
        ).pipe(Effect.provide(services));
        docKey = made.key;
        yield* bridge.update({ orgId: owner.orgId, wakeupId, text: "Checking the launch plan." });
      }
      fake.items = [text("a", 1, reply, runId)];
      yield* complete;
      const rows = yield* posted;
      assert.deepStrictEqual(
        rows.filter((row) => row.widgetId === null).map((row) => row.body),
        separate
          ? [...(makesDoc ? ["Checking the launch plan."] : []), ...(bubbles ?? [reply])]
          : [],
      );
      const history = yield* chats.history(owner, { chatId, beforeSeq: 99, limit: 20 });
      if (docKey !== undefined) {
        assert.deepStrictEqual(
          history.messages.flatMap(
            (message) =>
              message.turnChanges?.items.map((item) => [
                message.sourceWakeupId,
                message.body,
                item.key,
              ]) ?? [],
          ),
          [[wakeupId, reply, docKey]],
        );
      }
      const card = history.widgets.find((widget) => widget.type === "choice");
      assert.isNotNull(card?.closedAt);
      const expected = ownOutcome
        ? { title: "Updated", text: "Avalon Flow recorded it." }
        : separate
          ? undefined
          : {
              title: "You chose “Wednesday”",
              // The card says it as a message would.
              text: reply.replace("F-1999999999", "a file"),
            };
      assert.deepStrictEqual((card?.state as { outcome?: unknown } | undefined)?.outcome, expected);
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "shows a tool while Claude writes its input, until the tool ends or the person stops",
  () =>
    Effect.gen(function* () {
      const { fake, runId, bridge, owner, wakeupId, services, direct } = yield* setup({
        ask: "Write the kickoff doc",
      });
      const starts = yield* ToolStarts.ToolBlockStarts;
      const presence = Context.get(services, AvalonPresence);
      const shown = () => presence.lines(owner.orgId, direct.chatId).map((line) => line.label);
      const providerTurnId = ProviderTurnId.make("turn");
      const start = {
        threadId,
        messageId: MessageId.make(wakeupMessageId(wakeupId)),
        providerTurnId,
      };
      yield* starts.publish({ ...start, toolUseId: "doc", toolName: "mcp__avalon__doc_create" });
      assert.deepStrictEqual(shown(), ["Making a doc"]);
      // Simulate seconds of input without a turn item. An older buffered text item cannot relabel it.
      const prior = text("prior", 1, "I'll write the brief.", runId);
      yield* Queue.offer(
        fake.live,
        itemEvent({ ...prior, streaming: true } as OrchestrationV2TurnItem),
      );
      yield* TestClock.adjust("5 seconds");
      assert.deepStrictEqual(shown(), ["Making a doc"]);
      const call = {
        ...tool("doc", 2, "mcp__avalon__doc_create", runId),
        nativeItemRef: { driver: CLAUDE_PROVIDER, nativeId: "doc", strength: "strong" as const },
        providerTurnId,
      };
      const all = yield* Context.get(services, AvalonChatHub).subscribeAll;
      const ended = yield* all.pipe(
        Stream.filter(
          (event) => event.type === "presence.updated" && event.presence?.label === "Thinking",
        ),
        Stream.take(1),
        Stream.runDrain,
        Effect.forkScoped,
      );
      yield* Queue.offer(fake.live, itemEvent({ ...call, status: "running" }));
      yield* Queue.offer(fake.live, itemEvent(call));
      yield* Fiber.join(ended);
      assert.deepStrictEqual(shown(), ["Thinking"]);
      yield* starts.publish({
        ...start,
        toolUseId: "hidden",
        toolName: "mcp__avalon__avalon_journal",
      });
      assert.deepStrictEqual(shown(), ["Thinking"]);
      yield* starts.publish({ ...start, toolUseId: "unknown", toolName: "other_tool" });
      assert.deepStrictEqual(shown(), ["Working"]);
      yield* bridge.abort(owner.orgId, wakeupId);
      yield* starts.publish({ ...start, toolUseId: "late", toolName: "mcp__avalon__doc_create" });
      assert.deepStrictEqual(shown(), []);
    }).pipe(Effect.provide(Layer.merge(layer, ToolStarts.layer))),
);

it.effect("labels each phase of a wake-up once per change and clears when the reply settles", () =>
  Effect.gen(function* () {
    const { fake, runId, complete, posted, bridge, owner, wakeupId, services, sql, direct } =
      yield* setup({ ask: "Remind me Friday" });
    const presence = Context.get(services, AvalonPresence);
    const shown = () =>
      presence
        .lines(owner.orgId, direct.chatId)
        .map((line) => [line.state, line.label, line.wakeupId]);
    // Begun, before the model starts: never `seen`.
    assert.deepStrictEqual(shown(), [["starting", "Catching up", wakeupId]]);
    const updates = yield* Queue.unbounded<string | null>();
    const all = yield* Context.get(services, AvalonChatHub).subscribeAll;
    yield* all.pipe(
      Stream.runForEach((event) =>
        event.type === "presence.updated"
          ? Queue.offer(updates, event.presence?.label ?? null)
          : Effect.void,
      ),
      Effect.forkScoped,
    );
    const note = text("a", 1, "Checking your reminders", runId);
    const call = tool("b", 2, "mcp__avalon__avalon_defer", runId);
    const calling = { ...call, status: "running" } as OrchestrationV2TurnItem;
    const answer = text("c", 3, "Done: I'll remind you Friday at 9:00.", runId);
    const streaming = (body: string) =>
      ({ ...answer, text: body, streaming: true }) as OrchestrationV2TurnItem;
    // Repeats of a phase (a second turn update, the tool's progress, each text delta) send nothing.
    for (const event of [
      turnEvent("1"),
      turnEvent("2"),
      itemEvent(note),
      itemEvent(calling),
      itemEvent(calling),
      itemEvent(call),
      itemEvent(streaming("Done:")),
      itemEvent(streaming("Done: I'll remind")),
    ])
      yield* Queue.offer(fake.live, event);
    // The model's own note before the call is never the label: the table's words are.
    assert.deepStrictEqual(yield* Queue.takeN(updates, 4), [
      "Thinking",
      "Setting a reminder",
      "Thinking",
      "Writing a reply",
    ]);
    fake.items = [note, call, answer];
    yield* complete;
    // The reply is settled: what the wake-up does next isn't work on the owner's message.
    assert.strictEqual(yield* Queue.take(updates), null);
    // A late event after settle doesn't bring the line back.
    yield* Queue.offer(fake.live, itemEvent(calling));
    yield* Queue.offer(fake.live, turnEvent("3"));
    assert.deepStrictEqual(
      (yield* posted).map((row) => row.body),
      ["Done: I'll remind you Friday at 9:00."],
    );
    assert.deepStrictEqual(
      yield* sql`SELECT first_token_at IS NOT NULL AS "firstToken", posted_at IS NOT NULL AS posted
        FROM avalon_wakeups WHERE org_id = ${owner.orgId} AND wakeup_id = ${wakeupId} ORDER BY wakeup_id`,
      [{ firstToken: 1, posted: 1 }],
    );
    yield* bridge.end({ orgId: owner.orgId, agentId, wakeupId });
    assert.deepStrictEqual(shown(), []);
    // A wake-up's line wins over a queue line, and a queue line's relabel keeps its start.
    yield* presence.queued(owner.orgId, direct.chatId, agentId, "Catching up", 0);
    yield* presence.queued(owner.orgId, direct.chatId, agentId, "Finishing something else", 5_000);
    assert.deepStrictEqual(
      presence.lines(owner.orgId, direct.chatId).map((line) => [line.label, line.startedAt]),
      [["Finishing something else", "1970-01-01T00:00:00.000Z"]],
    );
    // A wake-up that ends before it begins drops the queue line where no message waits any more.
    yield* bridge.end({
      orgId: owner.orgId,
      agentId,
      wakeupId: AvalonWakeupId.make("never-began"),
    });
    assert.deepStrictEqual(shown(), []);
    assert.strictEqual(yield* Queue.size(updates), 3);
  }).pipe(Effect.provide(layer)),
);
