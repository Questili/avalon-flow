import { withWorkLimitsForTest } from "../agentWorkLimits.testkit.ts";
import { assert, it, vi } from "@effect/vitest";
import {
  AvalonWidgetId,
  AvalonChatId,
  AvalonMessageId,
  AvalonPersonId,
  AvalonWakeupId,
} from "@t3tools/contracts/avalonChat";
import { AvalonEventId } from "@t3tools/contracts/avalonLead";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { RunId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2TurnItem } from "@t3tools/contracts/orchestrationV2";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import { AvalonChatHub, type AvalonChatHubEvent } from "../chat/AvalonChatHub.ts";
import { AvalonChatRepository } from "../chat/AvalonChatRepository.ts";
import { AvalonGroups } from "../chat/AvalonGroups.ts";
import { AvalonChatService } from "../chat/AvalonChatService.ts";
import { type PersonIdentity } from "../chat/AvalonIdentity.ts";
import { startAgentWakeup } from "../chat/WakeupAuthority.testkit.ts";
import * as AvalonEventQueue from "../lead/AvalonEventQueue.ts";
import { AvalonLevelGate } from "../lead/LevelGate.ts";
import { CAPTION_PROMPT } from "./classify.ts";
import { AvalonPresence } from "./AvalonPresence.ts";
import {
  threadId,
  agentId,
  rescueRunId,
  layer,
  base,
  text,
  tool,
  failure,
  itemEvent,
  turnEvent,
  setup,
  endingOf,
  checkInEvent,
  steered,
  narration,
} from "./AvalonReplyBridge.testkit.ts";

const openingLine = Effect.fn("test.openingLine")(function* (
  given: NonNullable<Parameters<typeof setup>[0]["opening"]>,
) {
  const { fake, owner, services, direct } = yield* setup({ ask: "Hi", opening: given });
  const presence = Context.get(services, AvalonPresence);
  const all = yield* Context.get(services, AvalonChatHub).subscribeAll;
  const first = yield* all.pipe(
    Stream.filter((event) => event.type === "presence.updated" && event.presence != null),
    Stream.take(1),
    Stream.runDrain,
    Effect.forkScoped,
  );
  yield* Queue.offer(fake.live, turnEvent("1"));
  yield* Fiber.join(first);
  return presence.lines(owner.orgId, direct.chatId).map((line) => line.label);
});

it.effect.each([
  [{}, "Thinking"],
  [{ attachments: true }, "Looking at what you sent"],
  // A quiet bills read, from mail or a photo: nobody sent anything in this turn.
  [{ attachments: true, bills: true }, "Reading bills"],
] as const)("opens a turn given %j on %j", ([given, label]) =>
  Effect.gen(function* () {
    assert.deepStrictEqual(yield* openingLine(given), [label]);
  }).pipe(Effect.provide(layer)),
);

it.effect("holds a claimed wake-up's line from its claim, and drops it if it never begins", () =>
  Effect.gen(function* () {
    const { bridge, owner, services, direct } = yield* setup({ ask: "Hi" });
    const presence = Context.get(services, AvalonPresence);
    const shown = () => presence.lines(owner.orgId, direct.chatId).map((line) => line.wakeupId);
    const next = AvalonWakeupId.make("next");
    const other = AvalonWakeupId.make("second-wakeup");
    const otherChat = AvalonChatId.make("second-private-chat");
    const otherShown = () => presence.lines(owner.orgId, otherChat).map((line) => line.wakeupId);
    const lane = {
      chatId: direct.chatId,
      mode: "reply",
      voice: "text",
      owed: true,
      leadName: "Ada",
    } as const;
    yield* bridge.preparing({ orgId: owner.orgId, agentId, wakeupId: next, lane, startedAt: 0 });
    yield* bridge.preparing({
      orgId: owner.orgId,
      agentId,
      wakeupId: other,
      lane: { ...lane, chatId: otherChat },
      startedAt: 0,
    });
    assert.deepStrictEqual(shown(), [next]);
    assert.deepStrictEqual(otherShown(), [other]);
    yield* bridge.end({ orgId: owner.orgId, agentId, wakeupId: next });
    assert.deepStrictEqual(shown(), []);
    assert.deepStrictEqual(otherShown(), [other]);
    yield* bridge.end({ orgId: owner.orgId, agentId, wakeupId: other });
    assert.deepStrictEqual(otherShown(), []);
  }).pipe(Effect.provide(layer)),
);

const thought = (id: string, ordinal: number, runId: RunId): OrchestrationV2TurnItem => ({
  ...base(id, ordinal, runId),
  type: "reasoning",
  text: "Thinking",
  streaming: false,
});
/** The owner's message the runner steered into the running turn. */
const githubAnswer =
  "GitHub access works now: GLDRoger/t3code has one open PR (#87, the live status change), its checks are green and it waits on one review. The last Actions run on avalon passed. I cancelled the old reminder to retry GitHub, since you no longer need it. Tell me if you want me to watch #87.";

// A turn's reply is the text the lead writes, wherever it falls among its tool calls: one message
// per request, never its thinking, and never the same answer twice.
it.effect.each([
  {
    name: "the reply, a tool, then the same answer again",
    items: (runId: RunId) => [
      tool("t1", 1, "mcp__avalon__avalon_github_watch", runId),
      thought("r1", 2, runId),
      tool("t2", 3, "mcp__avalon__avalon_github_review", runId),
      thought("r2", 4, runId),
      tool("t3", 5, "mcp__avalon__avalon_cancel", runId),
      text("a", 6, githubAnswer, runId),
      tool("t5", 7, "mcp__avalon__avalon_journal", runId),
      text("b", 8, githubAnswer, runId),
    ],
    expected: [githubAnswer],
  },
  {
    name: "a short reply at the run's end is the reply, not a status note",
    items: (runId: RunId) => [
      tool("t1", 1, "mcp__avalon__avalon_defer", runId),
      text("a", 2, "Done: deferred to Fri 9:00.", runId),
    ],
    expected: ["Done: deferred to Fri 9:00."],
  },
  {
    name: "a long message, a tool, then more, as two bubbles",
    items: (runId: RunId) => [
      text("a", 1, githubAnswer, runId),
      tool("t1", 2, "mcp__avalon__avalon_github_review", runId),
      text("b", 3, "And #87 has a second approval now.", runId),
    ],
    expected: [githubAnswer, "And #87 has a second approval now."],
  },
  {
    name: "a status line, a tool, then the reply",
    items: (runId: RunId) => [
      text("a", 1, "Checking CI", runId),
      tool("t1", 2, "mcp__avalon__avalon_github_review", runId),
      text("b", 3, "CI is green on main.", runId),
    ],
    expected: ["CI is green on main."],
  },
  {
    name: "one-line work announcements stay out of the reply",
    items: (runId: RunId) => [
      text("a", 1, "I'll check the deploy status.", runId),
      tool("t1", 2, "mcp__avalon__avalon_github_read", runId),
      text("b", 3, "I'll pull the records.", runId),
      tool("t2", 4, "mcp__avalon__space_find", runId),
      text("c", 5, "The deploy finished at 6:40.", runId),
    ],
    expected: ["The deploy finished at 6:40."],
  },
  {
    name: "long formatted commentary stays out of the final answer",
    items: (runId: RunId) => [
      {
        ...text("a", 1, `## Review notes\n\n- ${githubAnswer}`, runId),
        phase: "commentary" as const,
      },
      tool("t1", 2, "mcp__avalon__avalon_github_review", runId),
      {
        ...text("b", 3, "CI is green.\n\nOne review remains.", runId),
        phase: "final_answer" as const,
      },
    ],
    expected: ["CI is green.", "One review remains."],
  },
  {
    name: "a short list marked as the final answer survives a later tool",
    items: (runId: RunId) => [
      {
        ...text("a", 1, "- CI passed\n- Review approved", runId),
        phase: "final_answer" as const,
      },
      tool("t1", 2, "mcp__avalon__avalon_journal", runId),
      text("b", 3, "Ready to merge.", runId),
    ],
    expected: ["- CI passed\n- Review approved\n\nReady to merge."],
  },
  {
    name: "short formatted plans before tools leave the reply bubbles intact",
    items: (runId: RunId) => [
      text("a", 1, "The space already exists.\n\nLet me read its fields.", runId),
      tool("t1", 2, "mcp__avalon__space_map", runId),
      text("b", 3, "1. Read the doc", runId),
      tool("t2", 4, "mcp__avalon__doc_read", runId),
      text("c", 5, "Let me check:\n- invoices\n- payments", runId),
      tool("t3", 6, "mcp__avalon__space_find", runId),
      text("d", 7, "Both invoices are paid.\n\nNothing is due.", runId),
    ],
    expected: ["Both invoices are paid.", "Nothing is due."],
  },
  {
    name: "thinking, then the reply",
    items: (runId: RunId) => [
      narration(1, runId),
      tool("t1", 2, "mcp__avalon__avalon_journal", runId),
      text("a", 3, "CI is green on main.", runId),
    ],
    expected: ["CI is green on main."],
  },
  {
    // Claude 5.1+ hands back text before a tool as a short summary of it, marked as thinking.
    name: "a summary of what it wrote before a tool, then the reply",
    items: (runId: RunId) => [
      {
        ...narration(1, runId),
        text: "The March invoices are all paid except Orbit's, which is 12 days late, and Zoya's, which she disputes. I explained why each one is open, what each client said last week, and which of the two I would chase first.",
      },
      tool("t1", 2, "mcp__avalon__avalon_journal", runId),
      text("a", 3, "Two March invoices are open.", runId),
    ],
    expected: ["Two March invoices are open."],
  },
  {
    name: "a message steered in after the reply gets its own bubble group, once",
    items: (runId: RunId, wakeupId: AvalonWakeupId) => [
      text("a", 1, "Apples, red and round.\n\nThere are three.", runId),
      steered("s", 2, wakeupId, runId),
      text("b", 3, "Pears, gold and sweet.\n\nThere are two.", runId),
      tool("t1", 4, "mcp__avalon__avalon_journal", runId),
      text("c", 5, "Pears, gold and sweet.\n\nThere are two.", runId),
    ],
    expected: [
      "Apples, red and round.",
      "There are three.",
      "Pears, gold and sweet.",
      "There are two.",
    ],
  },
])("a turn's reply is the text it writes, posted once ($name)", ({ items, expected }) =>
  Effect.gen(function* () {
    const { fake, runId, complete, posted, wakeupId } = yield* setup({ ask: "Try now" });
    fake.items = items(runId, wakeupId);
    yield* complete;
    assert.deepStrictEqual(
      (yield* posted).map((row) => row.body),
      expected,
    );
    assert.strictEqual(fake.rescues, 0);
  }).pipe(Effect.provide(layer)),
);

it.effect.each([
  { body: "The deploy finished at 6:40.", phase: "final_answer" as const },
  { body: "- Rent: 40,000\n- Payroll: 210,000" },
  { body: "- Open invoices: 2\n- Paid invoices: 7" },
  { body: "Rent is paid.\n\nI'll remind you about payroll on Friday." },
  { body: "The refund hasn't arrived.\n\nI'll check again on Friday." },
  { body: "The refund hasn't arrived.\n\nI'll look into it tomorrow morning." },
  { body: "The refund hasn't arrived.\n\nI'll check in an hour." },
  { body: "The refund hasn't arrived.\n\nI'll check at 6 pm." },
  { body: "The space already exists.\n\nI'll check Friday's invoices." },
  { body: "The refund hasn't arrived.\n\nI will check once the bank opens." },
  { body: "The invoice is overdue.\n\nI'll pass this to Finance after lunch." },
  { body: "The review is still open.\n\nI'll tell you first thing Monday." },
  { body: "- Rent: paid\n- Payroll: due Friday\n\nI'll check the refund on Monday." },
  { body: "The refund hasn't arrived.\n\nI will check the refund on January 12." },
  {
    body: "Rent is **paid**\n\nPayroll is scheduled (Friday)\n\nAll set ✅\n\nSee https://example.org/payroll",
  },
])("keeps the answer before journal bookkeeping ($body)", ({ body, phase }) =>
  Effect.gen(function* () {
    const { fake, runId, complete, posted } = yield* setup({ ask: "Any updates?" });
    const answer = { ...text("a", 1, body, runId), phase };
    fake.items = [
      answer,
      tool("t", 2, "mcp__avalon__avalon_journal", runId),
      text("b", 3, "Saved.", runId),
    ];
    yield* complete;
    assert.strictEqual((yield* posted).map((row) => row.body).join("\n\n"), `${body}\n\nSaved.`);
  }).pipe(Effect.provide(layer)),
);

it.effect.each([
  "Now let me read its fields.",
  "Reading its fields now.",
  "First, I'll check the invoices.",
  "Now I'll read its fields.",
  "I'm reading its fields.",
  "Checking the invoices now.",
  "Let me check again now.",
  "Let me check again.",
  "Let me look back at its fields.",
  "Let me read the Friday report.",
  "Next, I'll check the invoices.",
  "I'll check the invoices first.",
  "I'm reading Friday's report.",
  "Reading Friday's report.",
])("keeps inspection narration out of the reply (%s)", (step) =>
  Effect.gen(function* () {
    const { fake, runId, complete, posted } = yield* setup({ ask: "Which fields are required?" });
    fake.items = [
      text("a", 1, `The space already exists.\n\n${step}`, runId),
      tool("t", 2, "mcp__avalon__space_map", runId),
      text("b", 3, "Only the name is required.", runId),
    ];
    yield* complete;
    assert.deepStrictEqual(
      (yield* posted).map((row) => row.body),
      ["Only the name is required."],
    );
  }).pipe(Effect.provide(layer)),
);

it.effect("asks for a missing answer when a live note is finally marked as commentary", () =>
  Effect.gen(function* () {
    const { fake, runId, complete, posted, services } = yield* setup({
      ask: "Did the deploy finish?",
    });
    const note = text("a", 1, "Checking the deploy.", runId);
    const call = tool("t", 2, "mcp__avalon__avalon_github_read", runId);
    const working = yield* (yield* Context.get(services, AvalonChatHub).subscribeAll).pipe(
      Stream.filter(
        (event) => event.type === "presence.updated" && event.presence?.state === "working",
      ),
      Stream.take(1),
      Stream.runDrain,
      Effect.forkScoped,
    );
    yield* Queue.offer(fake.live, itemEvent(note));
    yield* Queue.offer(fake.live, itemEvent({ ...call, status: "running" }));
    yield* Fiber.join(working);
    const completed = { ...note, phase: "commentary" as const };
    fake.items = [completed, call];
    fake.rescueItems = [text("r", 3, "It finished.", rescueRunId)];
    yield* complete;
    assert.strictEqual(fake.rescues, 1);
    assert.deepStrictEqual(
      (yield* posted).map((row) => row.body),
      ["It finished."],
    );
  }).pipe(Effect.provide(layer)),
);

it.effect("a key event keeps the ids of every bubble from separate real reply posts", () =>
  Effect.gen(function* () {
    const { fake, runId, complete, posted, wakeupId, owner, sql, chatId } = yield* setup({
      ask: "What changed?",
    });
    yield* sql`INSERT INTO avalon_event_outside (org_id, event_id, outside_from)
      VALUES (${owner.orgId}, ${`event:${wakeupId}`}, 'coding-agent:Invented terminal')`;
    const first = "The main checks passed.";
    const last = "And the second review passed.";
    fake.items = [
      text("a", 1, first, runId),
      steered("s", 2, wakeupId, runId),
      text("b", 3, last, runId),
    ];
    yield* complete;
    assert.deepStrictEqual(
      (yield* posted).map((row) => row.body),
      [first, last],
    );
    const expected = yield* sql`SELECT message_id AS id FROM avalon_messages
      WHERE org_id = ${owner.orgId} AND chat_id = ${chatId} AND body IN (${first}, ${last}) ORDER BY seq`;
    assert.lengthOf(expected, 2);
    assert.deepStrictEqual(
      yield* sql`SELECT ids.value AS id FROM avalon_events e
      JOIN json_each(e.json, '$._keyReply') ids WHERE e.org_id = ${owner.orgId}
        AND e.event_id = ${`event:${wakeupId}`} ORDER BY ids.key`,
      expected,
    );
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "a posted reply answers what the lead had read: a restart asks again only for the rest",
  () =>
    Effect.gen(function* () {
      const { fake, runId, complete, posted, wakeupId, owner, bridge, sql, services } =
        yield* setup({
          ask: "Apples?",
        });
      yield* sql`INSERT INTO avalon_event_outside (org_id, event_id, outside_from)
        VALUES (${owner.orgId}, ${`event:${wakeupId}`}, 'coding-agent:Invented terminal'),
          (${owner.orgId}, 'pears', 'coding-agent:Invented terminal')`;
      // A second message steered in, whose answer the restart cuts off.
      yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json, received_at,
        queued_at, state, wakeup_id)
      VALUES ('pears', ${owner.orgId}, ${agentId}, 'chat.message', 'P1', '{}', 0, 0, 'claimed',
        ${wakeupId})`;
      yield* bridge.steered(owner.orgId, wakeupId, { n: 1, eventIds: ["pears"] });
      fake.items = [
        text("a", 1, "Apples, red and round.", runId),
        steered("s", 2, wakeupId, runId),
      ];
      yield* complete;
      assert.deepStrictEqual(
        (yield* posted).map((row) => row.body),
        ["Apples, red and round."],
      );
      assert.strictEqual(
        yield* Context.get(services, AvalonEventQueue.AvalonEventQueue).requeueUnfinished(
          owner.orgId,
          wakeupId,
        ),
        1,
      );
      const [reply] = yield* sql<{ id: string }>`SELECT message_id AS id
        FROM avalon_messages WHERE org_id = ${owner.orgId} AND source_wakeup_id = ${wakeupId}
          AND body = 'Apples, red and round.' ORDER BY seq`;
      assert.isDefined(reply);
      assert.deepStrictEqual(
        yield* sql`SELECT event_id AS "eventId", state,
          json_extract(json, '$._keyReply[0]') AS reply FROM avalon_events ORDER BY event_id`,
        [
          { eventId: `event:${wakeupId}`, state: "done", reply: reply?.id },
          { eventId: "pears", state: "queued", reply: null },
        ],
      );
    }).pipe(Effect.provide(layer)),
);

it.effect("a reply and its answered mark commit together: a crash between them can't re-ask", () =>
  Effect.gen(function* () {
    const { fake, runId, complete, posted, wakeupId, owner, sql, services } = yield* setup({
      ask: "Apples?",
    });
    // The process dies as the mark is written, after the reply's own insert.
    yield* sql`CREATE TRIGGER crash_at_mark BEFORE UPDATE OF replied_at ON avalon_events
      BEGIN SELECT RAISE(ABORT, 'crashed between the reply and its mark'); END`;
    fake.items = [text("a", 1, "Apples, red and round.", runId)];
    yield* complete;
    const stored = (yield* posted).some((row) => row.body === "Apples, red and round.");
    const askedAgain = yield* Context.get(
      services,
      AvalonEventQueue.AvalonEventQueue,
    ).requeueUnfinished(owner.orgId, wakeupId);
    assert.deepStrictEqual({ stored, askedAgain }, { stored: false, askedAgain: 1 });
  }).pipe(Effect.provide(layer)),
);

it.effect.each([
  {
    reply: "Here is the invoice. I've put up a card to send it.",
    after: [STORED_ID.noCard.slice(0, -1)],
  },
  { reply: "The invoice total is 59,000.", after: [] },
])(
  "a turn that fails after its reply adds a line only for a card it named ($after)",
  ({ reply, after }) =>
    Effect.gen(function* () {
      const { fake, runId, posted, wakeupId, owner, bridge, sql, projectId } = yield* setup({
        ask: "Send the invoice?",
      });
      fake.items = [text("a", 1, reply, runId)];
      yield* bridge.complete({
        orgId: owner.orgId,
        wakeupId,
        projectId,
        rootRunId: runId,
        rescue: false,
      });
      const lane = Option.getOrThrow(yield* bridge.lane({ orgId: owner.orgId, agentId, wakeupId }));
      yield* bridge.failed({ orgId: owner.orgId, wakeupId, lane, outcome: "replied" });
      assert.strictEqual(yield* endingOf(sql, wakeupId), "failed");
      assert.deepStrictEqual(
        (yield* posted).map((row) => row.body),
        [
          reply,
          ...(after.length > 0
            ? ["Ada stopped before posting the card it mentioned. Ask again for it."]
            : []),
        ],
      );
      assert.deepStrictEqual(
        (yield* sql<{ id: string }>`SELECT message_id AS id FROM avalon_messages
        WHERE author_kind = 'system' ORDER BY seq`).map((row) => row.id.split(":")[0]),
        after,
      );
    }).pipe(Effect.provide(layer)),
);

// A turn built for the owner alone streams nothing more once a teammate can read its chat.
it.effect("a teammate joining while the lead writes sees none of its text", () =>
  Effect.gen(function* () {
    const { fake, runId, complete, owner, services, chats, chatId, wakeupId, sql } = yield* setup({
      lane: "own-group",
      ask: "Plan the launch",
    });
    const hub = Context.get(services, AvalonChatHub);
    const mate = {
      _tag: "person",
      orgId: owner.orgId,
      personId: AvalonPersonId.make("mate"),
    } as const;
    const isSentinel = (event: AvalonChatHubEvent) =>
      event.type === "message.posted" && event.message.body === "Sentinel";
    const untilSentinel = <E>(stream: Stream.Stream<AvalonChatHubEvent, E>) =>
      stream.pipe(Stream.takeUntil(isSentinel), Stream.runCollect, Effect.forkScoped);
    // One subscription each: a subscription's events go to whichever consumer takes them.
    const everything = yield* untilSentinel(yield* hub.subscribeAll);
    const toMate = yield* untilSentinel(yield* hub.subscribeForViewer(mate));
    const writing = yield* (yield* hub.subscribeAll).pipe(
      Stream.filter(
        (event) => event.type === "presence.updated" && event.presence?.state === "writing",
      ),
      Stream.take(1),
      Stream.runCollect,
      Effect.forkScoped,
    );
    const labelled = yield* (yield* hub.subscribeAll).pipe(
      Stream.filter(
        (event) =>
          event.type === "presence.updated" && event.presence?.label === "Setting a reminder",
      ),
      Stream.take(1),
      Stream.runCollect,
      Effect.forkScoped,
    );
    const answer = text("a", 1, "", runId);
    const streaming = (body: string) =>
      itemEvent({ ...answer, text: body, streaming: true } as OrchestrationV2TurnItem);
    const plan = `Invented private plan: ${"step after step, ".repeat(10)}`;
    yield* Queue.offer(fake.live, streaming(plan));
    yield* Fiber.join(writing);
    const groups = Context.get(services, AvalonGroups);
    yield* groups.addMember([owner], {
      chatId,
      principal: { _tag: "person", personId: mate.personId },
    });
    assert.lengthOf(
      yield* sql`SELECT 1 FROM avalon_wakeups WHERE wakeup_id = ${wakeupId} AND aborted_at IS NOT NULL`,
      1,
    );
    yield* Queue.offer(fake.live, streaming(`${plan}with the owner's notes`));
    yield* Queue.offer(
      fake.live,
      itemEvent({ ...tool("t", 2, "mcp__avalon__avalon_defer", runId), status: "running" }),
    );
    yield* Fiber.join(labelled);
    fake.items = [text("a", 1, plan, runId)];
    yield* complete;
    yield* chats.send(owner, { chatId, body: "Sentinel", clientMessageId: "sentinel" });
    yield* Fiber.join(everything);
    const received = yield* Fiber.join(toMate);
    assert.isFalse(
      received.some(
        (event) => event.type === "message.posted" && event.message.author._tag === "agent",
      ),
    );
  }).pipe(Effect.provide(layer)),
);

// G01: a co-owner's chat is owner-level, so a reply with money in it posts there. Someone else
// joined: a turn that did nothing visible answers again by itself, once; one partway says so.
// After that line its message gets nothing more: a failed run, its retry or a restart.
it.effect.each([
  {
    access: "co_owner",
    before: "none",
    outcome: "completed",
    expected: ["agent:Draft INV-2 is ready: ₹40,000 + GST."],
  },
  { access: "member", before: "none", outcome: "completed", expected: [] },
  {
    access: "member",
    before: "a tool call",
    outcome: "completed",
    expected: [],
    privateExpected: [
      "system:A reply in Launch was interrupted when someone joined. Work already done stays. Send it again for an answer.",
    ],
  },
  {
    access: "member",
    before: "a tool call",
    outcome: "failed",
    expected: [],
    privateExpected: [
      "system:A reply in Launch was interrupted when someone joined. Work already done stays. Send it again for an answer.",
    ],
  },
  {
    access: "member",
    before: "a tool call",
    outcome: "restart",
    expected: [],
    privateExpected: [
      "system:A reply in Launch was interrupted when someone joined. Work already done stays. Send it again for an answer.",
    ],
  },
  {
    access: "member",
    before: "a join already",
    outcome: "completed",
    expected: [],
    privateExpected: [
      "system:Your message in Launch went unanswered because someone joined. Send it again.",
    ],
  },
  {
    access: "member",
    before: "a join already",
    outcome: "failed",
    expected: [],
    privateExpected: [
      "system:Your message in Launch went unanswered because someone joined. Send it again.",
    ],
  },
  {
    access: "member",
    before: "a join during refusal",
    outcome: "completed",
    expected: [],
    privateExpected: [
      "system:A reply in Launch was interrupted when someone joined. Work already done stays. Send it again for an answer.",
    ],
  },
  // The join through Add says it privately, and the turn it aborted says nothing more.
  {
    access: "member",
    before: "a join through Add",
    outcome: "completed",
    expected: [],
    privateExpected: [
      "system:Your message in Launch went unanswered because someone joined. Send it again.",
    ],
  },
  {
    access: "member",
    before: "a join through Add",
    outcome: "timed_out",
    expected: [],
    privateExpected: [
      "system:Your message in Launch went unanswered because someone joined. Send it again.",
    ],
  },
] as const)(
  "an owner-only reply posts where everyone reading is owner-level, never silently held ($access, $before, $outcome)",
  ({ access, before, outcome, expected, ...rest }) =>
    Effect.gen(function* () {
      const privateExpected = "privateExpected" in rest ? rest.privateExpected : [];
      const { fake, runId, complete, posted, sql, wakeupId, owner, services, chatId } =
        yield* setup({
          lane: "shared-group",
          ask: "Draft the December retainer invoice",
        });
      yield* sql`UPDATE avalon_people SET access = ${access} WHERE person_id = 'mate'`;
      yield* sql`UPDATE avalon_wakeups SET audience = 'owner_only' WHERE wakeup_id = ${wakeupId}`;
      if (before === "a tool call" || before === "a join during refusal")
        yield* sql`INSERT INTO avalon_lead_tool_calls (org_id, wakeup_id, call_key, request_hash) VALUES (${owner.orgId}, ${wakeupId}, 'item:task-1', 'fixture-hash')`;
      if (before === "a join already")
        yield* sql`UPDATE avalon_events SET json = json_set(json, '$._audienceMoved', 1) WHERE wakeup_id = ${wakeupId}`;
      const join = Effect.gen(function* () {
        yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at) VALUES ('pat', ${owner.orgId}, 'pat', 'Pat', '1970-01-01T00:00:00.000Z')`;
        yield* Context.get(services, AvalonGroups).addMember([owner], {
          chatId,
          principal: { _tag: "person", personId: AvalonPersonId.make("pat") },
        });
      }).pipe(Effect.orDie);
      fake.items = [text("a", 1, "Draft INV-2 is ready: ₹40,000 + GST.", runId)];
      if (before === "a join during refusal") {
        const didVisibleWork = AvalonEventQueue.didVisibleWork;
        // The bridge has read the abort mark and has not yet opened the notice transaction.
        using _join = vi
          .spyOn(AvalonEventQueue, "didVisibleWork")
          .mockImplementationOnce((wake) => didVisibleWork(wake).pipe(Effect.tap(() => join)));
        yield* complete;
        assert.isTrue(_join.mock.calls.length > 0);
      } else {
        if (before === "a join through Add") yield* join;
        yield* complete;
      }
      assert.deepStrictEqual(
        (yield* posted).map((row) => `${row.authorKind}:${row.body}`),
        [...expected],
      );
      if (privateExpected.length > 0) {
        const privatePosted = yield* sql<{ authorKind: string; body: string }>`
          SELECT m.author_kind AS "authorKind", m.body FROM avalon_messages m
          JOIN avalon_chats c ON c.org_id = m.org_id AND c.chat_id = m.chat_id
          WHERE m.org_id = ${owner.orgId} AND c.kind = 'direct' AND m.author_kind = 'system'
          ORDER BY m.seq`;
        assert.deepStrictEqual(
          privatePosted.map((row) => `${row.authorKind}:${row.body}`),
          [...privateExpected],
        );
      }
      const requeued = access === "member" && before === "none";
      const queue = Context.get(services, AvalonEventQueue.AvalonEventQueue);
      if (outcome === "restart")
        assert.strictEqual(yield* queue.requeueUnfinished(owner.orgId, wakeupId), 0);
      else {
        const finished = yield* queue.finish({
          orgId: owner.orgId,
          wakeupId,
          status: outcome,
          ...(outcome === "timed_out" ? { final: true } : {}),
        });
        if (outcome === "timed_out") {
          assert.deepInclude(finished, { stranded: 0, failedEventIds: [] });
          assert.deepStrictEqual(
            (yield* posted).map((row) => `${row.authorKind}:${row.body}`),
            [...expected],
          );
        }
        // Nothing stranded or retried: no "stopped partway", no fresh answer.
        if (outcome === "failed") assert.deepInclude(finished, { stranded: 0, retried: 0 });
      }
      assert.deepStrictEqual(
        yield* sql`SELECT state, attempts, wakeup_id AS "wakeupId", json_extract(json, '$._audienceMoved') AS moved
          FROM avalon_events WHERE org_id = ${owner.orgId} ORDER BY event_id`,
        [
          requeued
            ? { state: "queued", attempts: 0, wakeupId: null, moved: 1 }
            : {
                state:
                  before === "a join through Add" || before === "a join during refusal"
                    ? "expired"
                    : "done",
                attempts: 0,
                wakeupId,
                moved: before === "a join already" ? 1 : null,
              },
        ],
      );
    }).pipe(Effect.provide(layer)),
);

// Review of cc5b670e33: a shared turn read the group from its latest join; a later one aborts it.
it.effect(
  "someone joining a shared group while the lead writes sees none of it, and the turn is aborted",
  () =>
    Effect.gen(function* () {
      const { fake, runId, complete, owner, services, chatId, wakeupId, sql } = yield* setup({
        lane: "shared-group",
        ask: "Plan the launch",
      });
      yield* sql`UPDATE avalon_wakeups SET audience = 'shared' WHERE wakeup_id = ${wakeupId}`;
      const hub = Context.get(services, AvalonChatHub);
      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at) VALUES ('pat', ${owner.orgId}, 'pat', 'Pat', '1970-01-01T00:00:00.000Z')`;
      const pat = {
        _tag: "person",
        orgId: owner.orgId,
        personId: AvalonPersonId.make("pat"),
      } as const;
      const toPat = yield* (yield* hub.subscribeForViewer(pat)).pipe(
        Stream.takeUntil(
          (event) => event.type === "message.posted" && event.message.body === "Sentinel",
        ),
        Stream.runCollect,
        Effect.forkScoped,
      );
      const writing = yield* (yield* hub.subscribeAll).pipe(
        Stream.filter(
          (event) => event.type === "presence.updated" && event.presence?.state === "writing",
        ),
        Stream.take(1),
        Stream.runCollect,
        Effect.forkScoped,
      );
      const labelled = yield* (yield* hub.subscribeAll).pipe(
        Stream.filter(
          (event) =>
            event.type === "presence.updated" && event.presence?.label === "Setting a reminder",
        ),
        Stream.take(1),
        Stream.runCollect,
        Effect.forkScoped,
      );
      const streaming = (body: string) =>
        itemEvent({
          ...text("a", 1, "", runId),
          text: body,
          streaming: true,
        } as OrchestrationV2TurnItem);
      const plan = `Invented launch plan: ${"step after step, ".repeat(10)}`;
      yield* Queue.offer(fake.live, streaming(plan));
      yield* Fiber.join(writing);
      yield* Context.get(services, AvalonGroups).addMember([owner], {
        chatId,
        principal: { _tag: "person", personId: pat.personId },
      });
      assert.lengthOf(
        yield* sql`SELECT 1 FROM avalon_wakeups WHERE wakeup_id = ${wakeupId} AND aborted_at IS NOT NULL`,
        1,
      );
      yield* Queue.offer(fake.live, streaming(`${plan}and what was said before Pat came`));
      yield* Queue.offer(
        fake.live,
        itemEvent({ ...tool("t", 2, "mcp__avalon__avalon_defer", runId), status: "running" }),
      );
      yield* Fiber.join(labelled);
      fake.items = [text("a", 1, plan, runId)];
      yield* complete;
      yield* Context.get(services, AvalonChatService).send(owner, {
        chatId,
        body: "Sentinel",
        clientMessageId: "sentinel",
      });
      const received = yield* Fiber.join(toPat);
      assert.isFalse(
        received.some(
          (event) => event.type === "message.posted" && event.message.author._tag === "agent",
        ),
      );
    }).pipe(Effect.provide(layer)),
);

it.effect("keeps a run that couldn't sign in out of the chat, and says so once per burst", () =>
  Effect.gen(function* () {
    const { fake, runId, bridge, owner, wakeupId, posted, chats, chatId, projectId, sql } =
      yield* setup({ ask: "Is CI green?" });
    fake.items = [
      text("a", 1, "Not logged in · Please run /login", runId),
      failure("e", 2, "authentication_failed", runId),
    ];
    yield* bridge.complete({
      orgId: owner.orgId,
      wakeupId,
      projectId,
      rootRunId: runId,
      rescue: false,
    });
    const lane = {
      chatId,
      mode: "reply" as const,
      voice: "text" as const,
      owed: true,
      leadName: "Ada",
    };
    const fail = (id: AvalonWakeupId) =>
      bridge.failed({ orgId: owner.orgId, wakeupId: id, lane, outcome: "signin" });
    const retry = () =>
      startAgentWakeup({ orgId: owner.orgId, agentId, threadId }).pipe(
        Effect.map((id) => AvalonWakeupId.make(id)),
      );
    yield* fail(wakeupId);
    yield* fail(yield* retry());
    const line =
      "Ada couldn't start: its AI account is signed out. Avalon Flow is keeping this and will run it as soon as it can.";
    assert.deepStrictEqual(
      (yield* posted).map((row) => [row.body, row.authorKind]),
      [[line, "system"]],
    );
    yield* chats.send(owner, { chatId, body: "Still there?", clientMessageId: "again" });
    yield* fail(yield* retry());
    assert.deepStrictEqual(
      (yield* posted).map((row) => row.body),
      [line, line],
    );
    // QA Q3: a model the provider doesn't know names the fix too.
    yield* chats.send(owner, { chatId, body: "And now?", clientMessageId: "model" });
    yield* bridge.failed({ orgId: owner.orgId, wakeupId: yield* retry(), lane, outcome: "model" });
    assert.strictEqual(
      (yield* posted).at(-1)?.body,
      "Ada couldn't start: its AI account doesn't offer the model it's set to use. Avalon Flow is keeping this and will run it as soon as it can.",
    );
    yield* chats.send(owner, { chatId, body: "Hello?", clientMessageId: "program" });
    yield* bridge.failed({
      orgId: owner.orgId,
      wakeupId: yield* retry(),
      lane,
      outcome: "program",
    });
    assert.strictEqual(
      (yield* posted).at(-1)?.body,
      "Ada couldn't start: Avalon Flow couldn't run its AI program. Avalon Flow is keeping this and will run it as soon as it can.",
    );
    // A retry says so once; the next retry before anyone writes adds nothing. Before the long
    // wait it says when, from the wait the queue sets.
    yield* chats.send(owner, { chatId, body: "Again?", clientMessageId: "retry" });
    const before = (yield* posted).length;
    for (const outcome of ["retrying", "retrying", "retrying_later"] as const)
      yield* bridge.failed({
        orgId: owner.orgId,
        wakeupId: yield* retry(),
        lane,
        outcome,
        cause: "unreachable",
      });
    assert.deepStrictEqual(
      (yield* posted).slice(before).map((row) => row.body),
      [
        "Ada couldn't start: Avalon Flow couldn't reach the AI provider. Trying again in a moment.",
        "Ada couldn't start: Avalon Flow couldn't reach the AI provider. Trying once more in about 15 minutes.",
      ],
    );
    // Held for a cause the owner fixes: said once, why, and that the request waits.
    yield* chats.send(owner, { chatId, body: "Disk?", clientMessageId: "held" });
    yield* bridge.failed({
      orgId: owner.orgId,
      wakeupId: yield* retry(),
      lane,
      outcome: "held",
      cause: "space",
    });
    assert.strictEqual(
      (yield* posted).at(-1)?.body,
      "Ada couldn't start: Avalon Flow's computer ran out of space. Avalon Flow is keeping this and will run it as soon as it can.",
    );
    // Shown in the chat, never pushed: the owner's one notice for the cause is what rings.
    assert.deepStrictEqual(
      yield* sql<{ silent: number }>`SELECT DISTINCT silent FROM avalon_messages
        WHERE message_id LIKE ${`${STORED_ID.setup}%`} OR message_id LIKE ${`${STORED_ID.retrying}%`}`,
      [{ silent: 1 }],
    );
  }).pipe(Effect.provide(layer)),
);

it.effect("settles only the failure notices whose request ran again", () =>
  Effect.gen(function* () {
    const { bridge, owner, wakeupId, posted, chatId, sql } = yield* setup({
      ask: "Draft the Tidewater Freight quote.",
      leadName: "Chief of staff",
    });
    const { orgId } = owner;
    const lane = {
      chatId,
      mode: "reply" as const,
      voice: "text" as const,
      owed: true,
      leadName: "Chief of staff",
    };
    yield* bridge.failed({ orgId, wakeupId, lane, outcome: "retrying", cause: "unknown" });
    const original = "Chief of staff couldn't start.";
    const snapshot = (yield* posted).map((row) => row.body);
    assert.deepStrictEqual(snapshot, [`${original} Trying again in a moment.`]);
    const unrelated = AvalonWakeupId.make("unrelated");
    yield* sql`INSERT INTO avalon_wakeups (org_id, wakeup_id, agent_id, model, started_at, status,
      event_ids) VALUES (${orgId}, ${unrelated}, ${agentId}, 'test', 1, 'completed', '[]')`;
    yield* bridge.end({ orgId, agentId, wakeupId: unrelated });
    assert.deepStrictEqual(
      (yield* posted).map((row) => row.body),
      snapshot,
    );
    const later = AvalonWakeupId.make("long-wait");
    const recovered = AvalonWakeupId.make("recovered");
    yield* sql`UPDATE avalon_wakeups SET status = 'failed' WHERE wakeup_id = ${wakeupId}`;
    yield* sql`INSERT INTO avalon_wakeups (org_id, wakeup_id, agent_id, model, started_at, status,
      event_ids) SELECT org_id, ${later}, agent_id, model, started_at + 2, 'failed', event_ids
      FROM avalon_wakeups WHERE org_id = ${orgId} AND wakeup_id = ${wakeupId}`;
    yield* bridge.failed({
      orgId,
      wakeupId: later,
      lane,
      outcome: "retrying_later",
      cause: "unknown",
    });
    assert.deepStrictEqual(
      (yield* posted).map((row) => row.body),
      [`${original} Trying once more in about 15 minutes.`],
    );
    yield* sql`INSERT INTO avalon_wakeups (org_id, wakeup_id, agent_id, model, started_at, status,
      event_ids) SELECT org_id, ${recovered}, agent_id, model, started_at + 3, 'completed', event_ids
      FROM avalon_wakeups WHERE org_id = ${orgId} AND wakeup_id = ${wakeupId}`;
    yield* sql`UPDATE avalon_events SET state = 'done', attempts = 2, wakeup_id = ${recovered}
      WHERE org_id = ${orgId} AND wakeup_id = ${wakeupId}`;
    yield* bridge.end({ orgId, agentId, wakeupId: recovered });
    assert.deepStrictEqual(
      (yield* posted).map((row) => row.body),
      [`${original} Tried again and it worked.`],
    );
  }).pipe(Effect.provide(layer)),
);

it.effect("keeps one posted failure line when the same request exhausts retries", () =>
  Effect.gen(function* () {
    const { bridge, owner, chatId, wakeupId, sql } = yield* setup({
      ask: "Is the delivery booked?",
    });
    const { orgId } = owner;
    const lane = { chatId, mode: "reply", voice: "text", owed: true, leadName: "Ada" } as const;
    const attempt = (label: string) =>
      sql`INSERT INTO avalon_wakeups (org_id, wakeup_id, agent_id, model, started_at, status, event_ids)
          SELECT org_id, ${label}, agent_id, model, started_at + 1, 'failed', event_ids
          FROM avalon_wakeups WHERE org_id = ${orgId} AND wakeup_id = ${wakeupId}`;
    yield* attempt("later");
    yield* attempt("terminal");
    yield* attempt("terminal-replay");
    for (const [id, outcome, advance] of [
      [wakeupId, "retrying", "0 seconds"],
      ["later", "retrying_later", "3 minutes"],
      ["terminal", "gave_up", "15 minutes"],
      ["terminal-replay", "gave_up", "0 seconds"],
    ] as const) {
      yield* TestClock.adjust(advance);
      yield* bridge.failed({
        orgId,
        lane,
        wakeupId: AvalonWakeupId.make(id),
        outcome,
        cause: "unreachable",
      });
    }
    assert.deepStrictEqual(
      yield* sql`SELECT body FROM avalon_messages WHERE org_id = ${orgId} AND chat_id = ${chatId}
        AND author_kind = 'system' AND status = 'posted' ORDER BY seq`,
      [
        {
          body: "Ada couldn't start: Avalon Flow couldn't reach the AI provider. It won't try again on its own.",
        },
      ],
    );

    const recovered = AvalonWakeupId.make("recovered");
    yield* sql`INSERT INTO avalon_wakeups (org_id, wakeup_id, agent_id, model, started_at, status, event_ids)
      SELECT org_id, ${recovered}, agent_id, model, started_at + 2, 'completed', event_ids
      FROM avalon_wakeups WHERE org_id = ${orgId} AND wakeup_id = ${wakeupId}`;
    yield* sql`UPDATE avalon_events SET state = 'done', attempts = 4, wakeup_id = ${recovered}
      WHERE org_id = ${orgId} AND wakeup_id = ${wakeupId}`;
    yield* bridge.end({ orgId, agentId, wakeupId: recovered });
    assert.deepStrictEqual(
      yield* sql`SELECT status FROM avalon_messages WHERE org_id = ${orgId} AND chat_id = ${chatId}
        AND message_id LIKE ${`${STORED_ID.failed}subject:%`}`,
      [{ status: "dismissed" }],
    );
  }).pipe(Effect.provide(layer)),
);

const failedAsk = Effect.fn("test.failedAsk")(function* () {
  const ctx = yield* setup({ lane: "shared-group", ask: "Check the sample report" });
  const { bridge, owner, chatId, wakeupId, sql, services } = ctx;
  const { orgId } = owner;
  const queue = Context.get(services, AvalonEventQueue.AvalonEventQueue);
  const lane = { chatId, leadName: "Lead", mode: "reply", voice: "text", owed: true } as const;
  const ending = yield* queue.finish({ orgId, wakeupId, status: "failed", final: true });
  yield* bridge.failed({ orgId, wakeupId, lane, outcome: "gave_up" });
  const events = sql<{ event_id: string; state: string }>`SELECT event_id, state FROM avalon_events
    WHERE org_id = ${orgId} ORDER BY received_at, event_id`;
  const notice = sql<{ status: string }>`SELECT status FROM avalon_messages
    WHERE org_id = ${orgId} AND chat_id = ${chatId} AND message_id LIKE ${`${STORED_ID.failed}subject:%`}`;
  return { ...ctx, eventId: ending.failedEventIds[0]!, events, notice };
});

it.effect(
  "a bare try again right under a failed reply is its Retry: that request runs again, and no new ask wakes anyone",
  () =>
    Effect.gen(function* () {
      const { chats, owner, chatId, eventId, events, notice } = yield* failedAsk();
      yield* chats.send(owner, { chatId, body: "Try again please!", clientMessageId: "again" });
      assert.deepStrictEqual(yield* events, [{ event_id: eventId, state: "queued" }]);
      assert.deepStrictEqual(yield* notice, [{ status: "dismissed" }]);
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "a try again that is not right under the failure, or not the asker's, is ordinary words",
  () =>
    Effect.gen(function* () {
      const { chats, owner, chatId, eventId, events, notice } = yield* failedAsk();
      const mate = {
        _tag: "person",
        orgId: owner.orgId,
        personId: AvalonPersonId.make("mate"),
      } as const;
      // Someone else's "try again" is their own ask; after it, the owner's is too: the failure
      // is no longer the last thing said.
      yield* chats.send(mate, { chatId, body: "Try again", clientMessageId: "mate-again" });
      yield* chats.send(owner, { chatId, body: "try again", clientMessageId: "again" });
      const all = yield* events;
      assert.lengthOf(all, 3);
      assert.deepStrictEqual(all[0], { event_id: eventId, state: "failed" });
      assert.deepStrictEqual(yield* notice, [{ status: "posted" }]);
    }).pipe(Effect.provide(layer)),
);

it.effect.each([
  ["a coding agent's key sent", "key:session-1:request-1"],
  ["a take-private copy", "private:elsewhere-1"],
] as const)("a try again %s is never the person asking to retry", ([, clientMessageId]) =>
  Effect.gen(function* () {
    const { chats, owner, chatId, eventId, events, notice, sql } = yield* failedAsk();
    yield* chats.send(owner, { chatId, body: "try again", clientMessageId });
    assert.deepStrictEqual(
      yield* sql`SELECT client_message_id FROM avalon_messages WHERE body = 'try again'`,
      [{ client_message_id: `send:${clientMessageId}` }],
    );
    const all = yield* events;
    assert.deepStrictEqual(all[0], { event_id: eventId, state: "failed" });
    assert.deepStrictEqual(yield* notice, [{ status: "posted" }]);
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "a bare try again in the chat holding an open outage card runs the turns it holds, not this chat's agent",
  () =>
    Effect.gen(function* () {
      const { chats, owner, chatId, wakeupId, sql, services } = yield* setup({
        lane: "own-group",
        ask: "Check the sample report",
      });
      const { orgId } = owner;
      const queue = Context.get(services, AvalonEventQueue.AvalonEventQueue);
      const repo = Context.get(services, AvalonChatRepository);
      const ending = yield* queue.finish({ orgId, wakeupId, status: "failed", final: true });
      const [eventId] = ending.failedEventIds;
      const troubleId = "trouble-unreachable-1";
      yield* chats.notice({
        messageId: AvalonMessageId.make(troubleId),
        orgId,
        chatId,
        audience: "chat",
        body: "Avalon Flow couldn't reach the AI provider, so Lead couldn't work.",
      });
      yield* repo.insertWidget({
        orgId,
        chatId,
        messageId: AvalonMessageId.make(troubleId),
        widgetId: AvalonWidgetId.make(troubleId),
        widgetClass: "native",
        type: "host_trouble",
        state: { cause: "unreachable", agents: [], count: 1, openedAt: "1970-01-01T00:00:00.000Z" },
        source: null,
        feed: null,
        awaiting: [],
        pinnedAt: null,
        closedAt: null,
        updatedAt: "1970-01-01T00:00:00.000Z",
        audience: "owner",
      });
      yield* sql`UPDATE avalon_events SET held_by = ${troubleId} WHERE event_id = ${eventId!}`;
      yield* chats.send(owner, { chatId, body: "try again", clientMessageId: "again" });
      assert.deepStrictEqual(
        yield* sql`SELECT event_id, state FROM avalon_events WHERE org_id = ${orgId}`,
        [{ event_id: eventId, state: "queued" }],
      );
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "retries one original event for racing screens and reopens only that notice on failure",
  () =>
    Effect.gen(function* () {
      const { bridge, chats, owner, chatId, wakeupId, sql, services } = yield* setup({
        lane: "shared-group",
        ask: "Check the sample report",
      });
      const { orgId } = owner;
      const mate = { _tag: "person", orgId, personId: AvalonPersonId.make("mate") } as const;
      const queue = Context.get(services, AvalonEventQueue.AvalonEventQueue);
      const lane = { chatId, leadName: "Lead", mode: "reply", voice: "text", owed: true } as const;
      const giveUp = Effect.fnUntraced(function* (wakeupId: AvalonWakeupId) {
        const ending = yield* queue.finish({ orgId, wakeupId, status: "failed", final: true });
        assert.lengthOf(ending.failedEventIds, 1);
        yield* bridge.failed({ orgId, wakeupId, lane, outcome: "gave_up" });
        return ending.failedEventIds[0];
      });
      const eventId = yield* giveUp(wakeupId);
      const read = (who: PersonIdentity, cursor?: { lastSeq: number; lastChangeSeq: number }) =>
        chats
          .subscribe(who, {
            chatId,
            ...(cursor === undefined
              ? {}
              : {
                  afterSeq: cursor.lastSeq,
                  afterChangeSeq: cursor.lastChangeSeq,
                }),
          })
          .pipe(Stream.runHead, Effect.map(Option.getOrThrow));
      const backlog = yield* read(mate);
      if (backlog._tag !== "backlog" || backlog.lastChangeSeq === undefined)
        return assert.fail("Expected the existing chat history and its change cursor");
      const notice = backlog.messages.find((m) => m.sourceWakeupId === wakeupId);
      if (notice === undefined)
        return assert.fail("The give-up line did not identify its failed wake");
      const retry = { chatId, noticeId: notice.messageId, wakeupId };
      const events = sql`SELECT event_id, state FROM avalon_events WHERE org_id = ${orgId}`;

      // A member who can read but cannot send cannot retry, even with the correct notice identity.
      yield* sql`UPDATE avalon_chat_members SET role = 'guest' WHERE chat_id = ${chatId}
      AND person_id = ${mate.personId}`;
      const denied = yield* chats.retryReply(mate, retry).pipe(Effect.flip);
      assert.include(denied, { reason: "not_allowed" });
      yield* sql`UPDATE avalon_chat_members SET role = 'member' WHERE chat_id = ${chatId}
      AND person_id = ${mate.personId}`;
      assert.deepStrictEqual(yield* events, [{ event_id: eventId, state: "failed" }]);

      const seeing = yield* Deferred.make<void>();
      const sentinelId = AvalonMessageId.make("stream-checkpoint");
      const live = yield* chats.subscribe(mate, { chatId }).pipe(
        Stream.tap((event) =>
          event._tag === "backlog" ? Deferred.succeed(seeing, undefined) : Effect.void,
        ),
        Stream.takeUntil(
          (event) => event._tag === "message" && event.message.messageId === sentinelId,
        ),
        Stream.runCollect,
        Effect.forkScoped,
      );
      yield* Deferred.await(seeing);
      // Two independent callers race; a sequential double tap joins the same retry too.
      yield* Effect.all([chats.retryReply(mate, retry), chats.retryReply(owner, retry)], {
        concurrency: 2,
      });
      yield* chats.retryReply(owner, retry);
      assert.deepStrictEqual(yield* events, [{ event_id: eventId, state: "queued" }]);
      yield* chats.notice({
        messageId: sentinelId,
        orgId,
        chatId,
        audience: "chat",
        body: "Checkpoint",
      });
      const removal = (yield* Fiber.join(live)).find(
        (event) => event._tag === "message" && event.message.messageId === notice.messageId,
      );
      assert.include(removal?._tag === "message" ? removal.message : {}, {
        messageId: notice.messageId,
        status: "dismissed",
        body: "",
      });
      // A live notice may sit beyond the contiguous seq when an internal row leaves a gap.
      const cursor = { lastSeq: notice.seq - 1, lastChangeSeq: backlog.lastChangeSeq };
      const resumed = yield* read(mate, cursor);
      assert.include(
        resumed._tag === "backlog"
          ? resumed.messages.find((m) => m.messageId === notice.messageId)
          : {},
        {
          messageId: notice.messageId,
          status: "dismissed",
          body: "",
        },
      );
      yield* sql`UPDATE avalon_chat_members SET joined_seq = ${notice.seq + 1}
        WHERE chat_id = ${chatId} AND person_id = ${mate.personId}`;
      const late = yield* read(mate, cursor);
      assert.isFalse(
        late._tag === "backlog" && late.messages.some((m) => m.messageId === notice.messageId),
      );
      yield* sql`UPDATE avalon_chat_members SET joined_seq = 1 WHERE chat_id = ${chatId}
        AND person_id = ${mate.personId}`;
      const fresh = yield* read(owner);
      assert.isFalse(
        fresh._tag === "backlog" && fresh.messages.some((m) => m.messageId === notice.messageId),
      );

      const manualWakeup = AvalonWakeupId.make("manual");
      yield* TestClock.adjust("2 seconds");
      const claim = yield* queue.claim({ orgId, agentId, wakeupId: manualWakeup, model: "test" });
      assert.deepStrictEqual(
        claim.map((e) => e.eventId),
        [eventId],
      );
      assert.equal(yield* giveUp(manualWakeup), eventId);
      const retryLines = yield* sql`SELECT message_id, status, source_wakeup_id FROM avalon_messages
      WHERE org_id = ${orgId} AND chat_id = ${chatId} AND message_id LIKE ${`${STORED_ID.failed}%`}`;
      assert.deepStrictEqual(retryLines, [
        {
          message_id: notice.messageId,
          status: "posted",
          source_wakeup_id: manualWakeup,
        },
      ]);
      assert.include(yield* chats.retryReply(owner, retry).pipe(Effect.flip), {
        reason: "invalid_state",
      });

      // Old failed requests can still be retried without an arbitrary age cutoff.
      yield* TestClock.adjust("8 days");
      yield* chats.retryReply(owner, { ...retry, wakeupId: manualWakeup });
      assert.deepStrictEqual(yield* events, [{ event_id: eventId, state: "queued" }]);
      assert.deepStrictEqual(
        yield* sql`SELECT COUNT(*) AS count FROM avalon_messages
      WHERE org_id = ${orgId} AND chat_id = ${chatId} AND author_kind = 'human'`,
        [{ count: 1 }],
      );
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "allows the owner to retry a failed request whose sender was later demoted or muted",
  () =>
    Effect.gen(function* () {
      const { bridge, chats, owner, chatId, sql, services } = yield* setup({
        lane: "shared-group",
      });
      const { orgId } = owner;
      const mate = { _tag: "person", orgId, personId: AvalonPersonId.make("mate") } as const;
      const queue = Context.get(services, AvalonEventQueue.AvalonEventQueue);
      const lane = { chatId, leadName: "Lead", mode: "reply", voice: "text", owed: true } as const;
      const asked = yield* chats.send(mate, {
        chatId,
        body: "Check the teammate ask",
        clientMessageId: "mate-ask",
      });
      const wakeupId = AvalonWakeupId.make(
        yield* startAgentWakeup({
          orgId,
          agentId,
          threadId,
          message: asked,
        }),
      );
      const ending = yield* queue.finish({ orgId, wakeupId, status: "failed", final: true });
      assert.lengthOf(ending.failedEventIds, 1);
      const [eventId] = ending.failedEventIds;
      yield* bridge.failed({ orgId, wakeupId, lane, outcome: "gave_up" });

      const backlog = yield* chats
        .subscribe(owner, { chatId })
        .pipe(Stream.runHead, Effect.map(Option.getOrThrow));
      if (backlog._tag !== "backlog") return assert.fail("Expected chat backlog");
      const notice = backlog.messages.find((m) => m.sourceWakeupId === wakeupId);
      if (notice === undefined)
        return assert.fail("The give-up line did not identify its failed wake");
      const retry = { chatId, noticeId: notice.messageId, wakeupId };

      // Demote and mute the original sender: they can no longer retry, but the owner still can.
      yield* sql`UPDATE avalon_chat_members SET role = 'guest', muted_until = '9999-12-31T00:00:00.000Z'
        WHERE chat_id = ${chatId} AND person_id = ${mate.personId}`;
      assert.include(yield* chats.retryReply(mate, retry).pipe(Effect.flip), {
        reason: "not_allowed",
      });
      yield* chats.retryReply(owner, retry);
      assert.deepStrictEqual(
        yield* sql`SELECT event_id, state FROM avalon_events WHERE org_id = ${orgId} AND event_id = ${eventId}`,
        [{ event_id: eventId, state: "queued" }],
      );
    }).pipe(Effect.provide(layer)),
);

it.effect.each([
  'API Error: 502 {"error":"fixture_gateway_unavailable"}',
  "API Error: 502 Bad Gateway",
  "API Error: 529 Overloaded",
  "API Error: 503",
])("does not post a provider diagnostic received without a failure item: %s", (diagnostic) =>
  Effect.gen(function* () {
    const { fake, runId, complete, posted } = yield* setup({
      ask: "Can you check the loading slot?",
    });
    fake.items = [text("diagnostic", 1, diagnostic, runId)];
    yield* complete;
    assert.deepStrictEqual(
      (yield* posted).map((row) => row.body),
      ["Ada didn't reply."],
    );
  }).pipe(Effect.provide(layer)),
);

const errorExplanation =
  "API Error: 401 means the dashboard rejected the upload because its session expired.";

it.effect.each([
  ["one line", errorExplanation],
  ["after a status phrase", "API Error: 401 Unauthorized means your session expired."],
  [
    "multiple lines",
    [
      errorExplanation,
      "Sign in again in Settings and return to the draft. The draft remains saved on the device, so you can retry the upload without losing what you entered.",
    ].join("\n\n"),
  ],
] as const)(
  "posts a real answer that begins with an API error explanation (%s)",
  ([_kind, answer]) =>
    Effect.gen(function* () {
      const { fake, runId, complete, posted } = yield* setup({
        ask: "Why did my dashboard reject its upload?",
      });
      fake.items = [text("answer", 1, answer, runId)];
      yield* complete;
      assert.strictEqual((yield* posted).map((row) => row.body).join("\n\n"), answer);
    }).pipe(Effect.provide(layer)),
);

it.effect.each([
  { code: "api_error_529", diagnostic: "API Error: 529 Overloaded" },
  { code: "api_error_503", diagnostic: "503 Service Unavailable: the provider is offline." },
  {
    code: "authentication_failed",
    diagnostic: "Authentication failed.\n\nThe provider rejected the account's session.",
    live: true,
  },
  {
    code: "authentication_failed",
    diagnostic:
      "Your apiKeyHelper script is failing · This usually means you need to re-authenticate with your provider · Run /status to see the script's error output",
    detail: "Sign in to use this provider.",
    reply: "The payment is ready for your review.",
  },
])(
  "keeps provider errors out of the chat and settles events only for a real reply ($code, $reply)",
  ({ code, diagnostic, detail, live, reply }) =>
    Effect.gen(function* () {
      const { fake, runId, bridge, owner, wakeupId, posted, projectId, services, sql } =
        yield* setup({ event: checkInEvent("checkin-afternoon") });
      const finalText = text("error-text", 2, diagnostic, runId);
      fake.items = [
        ...(reply === undefined ? [] : [text("reply", 1, reply, runId)]),
        finalText,
        failure("e", 3, code, runId, detail ?? diagnostic),
      ];
      if (live === true) {
        const all = yield* Context.get(services, AvalonChatHub).subscribeAll;
        const sawFinalText = yield* all.pipe(
          Stream.filter(
            (event) => event.type === "presence.updated" && event.presence?.state === "thinking",
          ),
          Stream.take(1),
          Stream.runDrain,
          Effect.forkScoped,
        );
        yield* Queue.offer(fake.live, itemEvent(finalText));
        yield* Queue.offer(fake.live, turnEvent("after-error-text"));
        yield* Fiber.join(sawFinalText);
      }
      yield* bridge.complete({
        orgId: owner.orgId,
        wakeupId,
        projectId,
        rootRunId: runId,
        rescue: false,
      });
      const finished = yield* Context.get(services, AvalonEventQueue.AvalonEventQueue).finish({
        orgId: owner.orgId,
        wakeupId,
        status: "failed",
        ...(code === "authentication_failed" ? { holdUntil: 60_000 } : {}),
      });
      assert.deepStrictEqual(
        (yield* posted).map((row) => row.body),
        reply === undefined ? [] : [reply],
      );
      assert.include(finished, {
        replied: reply === undefined ? 0 : 1,
        retried: reply === undefined ? 1 : 0,
      });
      assert.deepStrictEqual(
        yield* sql`SELECT state, replied_at IS NOT NULL AS replied
          FROM avalon_events WHERE org_id = ${owner.orgId} ORDER BY event_id`,
        [reply === undefined ? { state: "queued", replied: 0 } : { state: "done", replied: 1 }],
      );
    }).pipe(Effect.provide(layer)),
);

it.effect.each([
  {
    told: true,
    line: "Ada is unavailable right now. Avalon Flow has told the owner, and will run this as soon as it can.",
  },
  {
    told: false,
    line: "Ada is unavailable right now. Avalon Flow will run this as soon as it can.",
  },
])(
  "tells a shared chat only that the lead is unavailable, and that the owner knows only if told (told $told)",
  ({ told, line }) =>
    Effect.gen(function* () {
      const { bridge, owner, wakeupId, posted, chatId } = yield* setup({
        ask: "Who owns launch?",
        lane: "shared-group",
      });
      yield* bridge.failed({
        orgId: owner.orgId,
        wakeupId,
        lane: { chatId, mode: "reply", voice: "text", owed: true, leadName: "Ada" },
        outcome: "access",
        told,
      });
      assert.deepStrictEqual(
        (yield* posted).map((row) => row.body),
        [line],
      );
    }).pipe(Effect.provide(layer)),
);

it.effect("a turn that stopped partway says how to go on, as Avalon Flow won't repeat it", () =>
  Effect.gen(function* () {
    const { bridge, owner, wakeupId, sql, chatId } = yield* setup({ ask: "Rates for Tidewater?" });
    const lane = {
      chatId,
      mode: "reply" as const,
      voice: "text" as const,
      owed: true,
      leadName: "Ada",
    };
    yield* bridge.failed({ orgId: owner.orgId, wakeupId, lane, outcome: "partway" });
    assert.deepStrictEqual(
      yield* sql`SELECT body FROM avalon_messages
        WHERE org_id = ${owner.orgId} AND author_kind = 'system'`,
      [{ body: "Ada stopped partway. Send a message to have it carry on." }],
    );
  }).pipe(Effect.provide(layer)),
);

it.effect("a turn that ignored Stop tells its chat once that it was stopped, with Retry", () =>
  Effect.gen(function* () {
    const { bridge, owner, wakeupId, sql, chatId } = yield* setup({ ask: "Rates for Tidewater?" });
    const lane = {
      chatId,
      mode: "reply" as const,
      voice: "text" as const,
      owed: true,
      leadName: "Ada",
    };
    yield* bridge.failed({ orgId: owner.orgId, wakeupId, lane, outcome: "stopped" });
    yield* bridge.failed({ orgId: owner.orgId, wakeupId, lane, outcome: "stopped" });
    assert.deepStrictEqual(
      yield* sql`SELECT message_id AS "messageId", body FROM avalon_messages
        WHERE org_id = ${owner.orgId} AND author_kind = 'system' ORDER BY seq`,
      [
        {
          messageId: `${STORED_ID.failed}${wakeupId}`,
          body: "Ada took too long and was stopped. Nothing it hadn't finished was sent. Ask again to start fresh.",
        },
      ],
    );
  }).pipe(Effect.provide(layer)),
);

it.effect.each([false, true])(
  "an L0 lead answers in a group a teammate runs, as in their own chat; kept from them, nothing (%s)",
  (kept) =>
    Effect.gen(function* () {
      const { fake, runId, complete, posted, sql, owner } = yield* setup({
        level: "L0",
        lane: "group",
        ask: "Team, status?",
      });
      if (kept)
        yield* sql`INSERT INTO avalon_reach_limits (limit_id, org_id, one_kind, one_id, other_kind,
          other_id, set_by_person_id, set_at)
        VALUES ('limit', ${owner.orgId}, 'agent', ${agentId}, 'person', 'other', ${owner.personId}, 0)`;
      fake.items = [text("a", 1, "Two PRs are waiting on review.", runId)];
      yield* complete;
      assert.deepStrictEqual(
        (yield* posted).map((row) => row.body),
        kept ? [] : ["Two PRs are waiting on review."],
      );
      if (!kept) return;
      assert.deepStrictEqual(
        yield* sql`SELECT entry_id FROM avalon_shadow_entries WHERE org_id = ${owner.orgId}`,
        [],
      );
      assert.strictEqual(fake.rescues, 0);
    }).pipe(Effect.provide(layer)),
);

it.effect.each([
  {
    restricted: false,
    level: "L0" as const,
    expected: ["agent:Both reviews are with Rhea's go; I've asked her."],
  },
  {
    restricted: true,
    level: "L0" as const,
    expected: ["system:Ada's reply couldn't be posted: you and Ada can't message each other here."],
  },
  // A level the owner set higher carries no reply across a restricted pair either.
  {
    restricted: true,
    level: "L2" as const,
    expected: ["system:Ada's reply couldn't be posted: you and Ada can't message each other here."],
  },
])(
  "a teammate's direct chat: the reply posts there, or one Avalon line says why it couldn't (restricted $restricted, $level)",
  ({ restricted, level, expected }) =>
    Effect.gen(function* () {
      const { fake, runId, complete, posted, sql, owner } = yield* setup({
        level,
        lane: "teammate",
        ask: "Can you review the two open pull requests?",
      });
      if (restricted)
        yield* sql`INSERT INTO avalon_reach_limits (limit_id, org_id, one_kind, one_id, other_kind,
            other_id, set_by_person_id, set_at)
          VALUES ('limit', ${owner.orgId}, 'agent', ${agentId}, 'person', 'mate', ${owner.personId}, 0)`;
      fake.items = [text("a", 1, "Both reviews are with Rhea's go; I've asked her.", runId)];
      yield* complete;
      assert.deepStrictEqual(
        (yield* posted).map((row) => `${row.authorKind}:${row.body}`),
        expected,
      );
    }).pipe(Effect.provide(layer)),
);

it.effect("posts nothing in a chat where the lead is muted", () =>
  Effect.gen(function* () {
    const { fake, runId, complete, posted, sql, owner, chatId } = yield* setup({ ask: "Hi" });
    yield* sql`UPDATE avalon_chat_members SET muted_until = '2100-01-01T00:00:00.000Z'
      WHERE org_id = ${owner.orgId} AND chat_id = ${chatId} AND agent_id = ${agentId}`;
    fake.items = [text("a", 1, "Hello!", runId)];
    yield* complete;
    assert.deepStrictEqual(yield* posted, []);
    assert.strictEqual(fake.rescues, 0);
  }).pipe(Effect.provide(layer)),
);

it.effect.each([
  { reply: "Should I take it over?", expected: [] },
  { reply: "should i  take it over", expected: [] },
  // Digits and inner punctuation are what the sentence says: they are never normalised away.
  { question: "Cost is $1.00?", reply: "Cost is $100.", expected: ["Cost is $100."] },
  { question: "Merge PR #87?", reply: "Merge PR #8-7.", expected: ["Merge PR #8-7."] },
  { question: "Cost is $1.00?", reply: "cost is $1.00", expected: [] },
  { reply: "Tech owns the API. Should I take it over?", expected: ["Tech owns the API."] },
  {
    reply: "Should I take it over?\n\nTech has been quiet for a day.",
    expected: ["Tech has been quiet for a day."],
  },
  { reply: "Tech is on it already.", expected: ["Tech is on it already."] },
  // A paraphrase of the card is the card again; it goes, and what else the reply says stays.
  {
    question: "Mark QT-1 accepted and draft the 30% advance invoice?",
    reply:
      "Meera accepted on the thread. Shall I mark QT-1 accepted and draft the 30% advance invoice now? It would be ₹3,18,600 with IGST.",
    expected: ["Meera accepted on the thread. It would be ₹3,18,600 with IGST."],
  },
  {
    reply: "Should I take it over?\nTech is out until Thursday.\nThe client wants it Friday.",
    expected: ["Tech is out until Thursday.\nThe client wants it Friday."],
  },
  {
    question: "Mark QT-1 accepted and draft the 30% advance invoice?",
    reply: "Want me to mark QT-1 as accepted and draft the advance invoice (30%)?",
    expected: [],
  },
  // The line break before the dropped question stays, so a heading keeps its own line.
  {
    reply:
      "## Needs you\n\nShould I take it over? Tech has been quiet for a day.\n\n## Work\n\n- W-1",
    expected: ["## Needs you\n\nTech has been quiet for a day.\n\n## Work\n\n- W-1"],
  },
])("a reply doesn't repeat the question its card asks ($reply)", ({ question, reply, expected }) =>
  Effect.gen(function* () {
    const { fake, runId, complete, posted, identity, chats, owner, wakeupId, chatId } =
      yield* setup({ ask: "The API is stuck" });
    const lead = Option.getOrThrow(
      yield* identity.agentForWakeup({ orgId: owner.orgId, wakeupId }),
    );
    yield* chats.ask(lead, {
      chatId,
      clientMessageId: "take-over",
      question: question ?? "Should I take it over?",
      options: [
        { label: "Yes", kind: "yes" },
        { label: "No", kind: "no" },
      ],
    });
    fake.items = [text("a", 1, reply, runId)];
    yield* complete;
    assert.strictEqual(fake.rescues, 0);
    assert.deepStrictEqual(
      (yield* posted).filter((row) => row.body !== "").map((row) => row.body),
      expected,
    );
  }).pipe(Effect.provide(layer)),
);

// Sonnet 5.5 evals: 14 of 93 turns posted a chart, statement or file and no words. A card that
// asks or shows its result answers; a chart or file alone gets one request for its line.
it.effect.each([
  { card: "question", rescue: [], prompts: [], expected: [] },
  { card: "chart", rescue: ["Signups dipped midweek."], expected: ["Signups dipped midweek."] },
  // No line came: the chart stands, and "didn't reply" under it would be false.
  { card: "chart", rescue: [], expected: [] },
] as const)("a card that only shows something asks once for its line ($card, $rescue)", (input) =>
  Effect.gen(function* () {
    const { fake, runId, complete, identity, chats, owner, wakeupId, chatId, sql } = yield* setup({
      ask: "How did signups go?",
    });
    const lead = Option.getOrThrow(
      yield* identity.agentForWakeup({ orgId: owner.orgId, wakeupId }),
    );
    if (input.card === "question")
      yield* chats.ask(lead, {
        chatId,
        clientMessageId: "which-week",
        question: "This week or last?",
        options: [{ label: "This week" }, { label: "Last week" }],
      });
    else
      yield* chats.chart(lead, {
        chatId,
        clientMessageId: "signups",
        intent: "answer",
        chart: "bar",
        title: "Signups",
        unit: { kind: "count" },
        labels: ["Mon", "Tue", "Wed"],
        series: [{ name: "This week", values: [12, 9, 14] }],
      });
    fake.items = [narration(1, runId), tool("t", 2, "mcp__avalon__avalon_chart", runId)];
    fake.rescueItems = input.rescue.map((body, n) => text(`r${n}`, 10 + n, body, rescueRunId));
    yield* complete;
    assert.deepStrictEqual(fake.prompts, input.card === "chart" ? [CAPTION_PROMPT] : []);
    if (input.card === "chart")
      assert.strictEqual(
        yield* endingOf(sql, wakeupId),
        input.rescue.length ? "rescued_text" : "rescued_none",
      );
    const said = yield* sql<{ line: string }>`SELECT author_kind || ':' || body AS line
      FROM avalon_messages WHERE chat_id = ${chatId} AND author_kind != 'human' AND body != ''
      ORDER BY seq`;
    assert.deepStrictEqual(
      said.map((row) => row.line),
      input.expected.map((body) => `agent:${body}`),
    );
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "posts a reply with five or more paragraphs as separate bubbles without capping avalon_chat_post",
  () =>
    Effect.gen(function* () {
      const { fake, runId, complete, posted, identity, chats, owner, wakeupId, chatId, services } =
        yield* setup({ ask: "Tell me everything" });
      const all = yield* Context.get(services, AvalonChatHub).subscribeAll;
      const paragraph = (n: number) => `Part ${n}. ${`Detail ${n} `.repeat(40).trim()}`;
      fake.items = Array.from({ length: 12 }, (_, n) => [
        text(`p${n}`, 2 * n + 1, paragraph(n), runId),
        tool(`t${n}`, 2 * n + 2, "mcp__avalon__avalon_journal", runId),
      ]).flat();
      const live = yield* all.pipe(
        Stream.filter(
          (event) => event.type === "message.posted" && event.message.author._tag === "agent",
        ),
        Stream.take(12),
        Stream.runCollect,
        Effect.forkScoped,
      );
      for (const item of fake.items) yield* Queue.offer(fake.live, itemEvent(item));
      yield* complete;
      const updates = yield* Fiber.join(live);
      const expected = Array.from({ length: 12 }, (_, n) => paragraph(n));
      assert.deepStrictEqual(
        (yield* posted).map((row) => row.body),
        expected,
      );
      assert.deepStrictEqual(
        updates.map((update) => (update.type === "message.posted" ? update.message.body : "")),
        expected,
      );
      const lead = Option.getOrThrow(
        yield* identity.agentForWakeup({ orgId: owner.orgId, wakeupId }),
      );
      const send = (n: number) =>
        chats.send(lead, {
          chatId,
          body: `More ${n}`,
          clientMessageId: `extra-${n}`,
          intent: "answer",
        });
      for (const n of Array.from({ length: 12 }, (_, i) => i + 1)) yield* send(n);
      assert.lengthOf(yield* posted, 24);
    }).pipe(withWorkLimitsForTest(true), Effect.provide(layer)),
);

it.effect.each([
  ["lands the reply of a rescue turn that keeps working for ten minutes", true],
  ["delivers a rescue reply after an hour of silence without interrupting the provider", false],
] as const)("%s", ([, working]) =>
  Effect.gen(function* () {
    const { fake, complete, posted, sql } = yield* setup({ ask: "Did the deploy finish?" });
    // The runner holds the unused grant while the rescue works (`WakeupRunner`); none runs here.
    yield* sql`UPDATE avalon_floor_grants SET expires_at = ${Number.MAX_SAFE_INTEGER}
      WHERE consumed_at IS NULL`;
    fake.rescueRun = yield* Deferred.make<void>();
    fake.rescueSent = yield* Deferred.make<void>();
    const fiber = yield* complete.pipe(Effect.forkChild);
    yield* Deferred.await(fake.rescueSent);
    if (working) {
      for (let minute = 1; minute <= 10; minute++) {
        yield* TestClock.adjust("1 minute");
        yield* Queue.offer(fake.live, {
          ...itemEvent(tool(`w${minute}`, 10 + minute, "Bash", rescueRunId)),
          occurredAt: yield* DateTime.now,
        });
      }
    } else {
      yield* TestClock.adjust("61 minutes");
      assert.isUndefined(fiber.pollUnsafe());
      assert.deepStrictEqual(fake.interrupts, []);
      assert.deepStrictEqual(yield* posted, []);
    }
    fake.rescueItems = [text("r", 30, "The deploy is done.", rescueRunId)];
    yield* Deferred.succeed(fake.rescueRun, undefined);
    yield* Fiber.join(fiber);
    assert.strictEqual(fake.rescues, 1);
    assert.deepStrictEqual(fake.interrupts, []);
    assert.deepStrictEqual(
      (yield* posted).map((row) => `${row.authorKind}:${row.body}`),
      ["agent:The deploy is done."],
    );
  }).pipe(Effect.provide(layer)),
);

it.effect.each([
  { rescue: [], rescues: 1, expected: ["system:Ada didn't reply."] },
  {
    rescue: ["Sorry, here it is: the deploy is done."],
    rescues: 1,
    expected: ["agent:Sorry, here it is: the deploy is done."],
  },
  // A 👍 that only acknowledged a statement may end its turn silently.
  { reaction: "👍" as const, rescue: [], rescues: 0, expected: [] },
  // A changed answer is owed words: what the lead now does about it.
  {
    reaction: "👍" as const,
    changedFrom: "👎" as const,
    rescue: [],
    rescues: 1,
    expected: ["system:Ada didn't reply."],
  },
])(
  "rescues a run that owed a reply once, then says so (%#)",
  ({ reaction, changedFrom, rescue, rescues, expected }) =>
    Effect.gen(function* () {
      const { fake, bridge, owner, wakeupId, complete, posted } = yield* setup({
        ask: reaction === undefined ? "Did the deploy finish?" : "The deploy finished.",
        ...(reaction === undefined ? {} : { reaction }),
        ...(changedFrom === undefined ? {} : { changedFrom }),
      });
      if (reaction !== undefined) {
        const skip = bridge.skip({ orgId: owner.orgId, wakeupId });
        if (changedFrom === undefined) yield* skip;
        else assert.strictEqual((yield* Effect.flip(skip)).reason, "person waiting");
      }
      fake.rescueItems = rescue.map((body, n) => text(`r${n}`, 10 + n, body, rescueRunId));
      yield* complete;
      assert.strictEqual(fake.rescues, rescues);
      assert.deepStrictEqual(
        (yield* posted).map((row) => `${row.authorKind}:${row.body}`),
        expected,
      );
    }).pipe(Effect.provide(layer)),
);

// Walk of 19 Nov: Avalon's own "Passed on to Finance" line already answered the teammate.
it.effect.each([
  {
    items: ["I'll pass this to Finance.", "avalon_hand_off"],
    rescues: 0,
    expected: [],
  },
  { items: ["avalon_hand_off"], skip: true, rescues: 0, expected: [] },
  {
    items: ["Finance has the figures.\n\nI'll check with you after lunch.", "avalon_hand_off"],
    rescues: 0,
    expected: ["agent:Finance has the figures.", "agent:I'll check with you after lunch."],
  },
  {
    items: ["avalon_hand_off", "Finance keeps the March figures."],
    rescues: 0,
    expected: ["agent:Finance keeps the March figures."],
  },
  // A second message in the same wake-up went nowhere: it is still owed words.
  { items: ["avalon_hand_off"], another: true, rescues: 1, expected: ["system:Ada didn't reply."] },
  // Cancelled before the other agent started: Avalon's two lines are the answer.
  {
    items: ["avalon_hand_off"],
    skip: true,
    route: "told",
    rescues: 0,
    expected: ["system:Cancelled."],
  },
  // A stale route Avalon said nothing about answers nobody.
  {
    items: ["avalon_hand_off"],
    route: "stale",
    rescues: 1,
    expected: ["system:Ada didn't reply."],
  },
])(
  "a request passed on is answered by Avalon's line, and only that request (%#)",
  ({ items, another, route, skip, rescues, expected }) =>
    Effect.gen(function* () {
      const { fake, runId, complete, posted, message, owner, wakeupId, sql, direct, bridge } =
        yield* setup({
          ask: "What did we spend on travel in March?",
        });
      yield* sql`INSERT INTO avalon_handoffs (org_id, message_id, from_agent_id, to_agent_id, event_id,
          created_at, route_state)
        VALUES (${owner.orgId}, ${message!.messageId}, ${agentId}, 'finance', 'forward-travel', 0,
          ${route === undefined ? "passed" : "stale"})`;
      if (route === "told")
        yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind,
            author_role, kind, body, mentions_json, status, created_at)
          VALUES (${`${STORED_ID.forwardStale}forward-travel`}, ${owner.orgId}, ${direct.chatId}, 1000,
            'system', 'member', 'text', 'Cancelled.', '[]', 'posted', '1970-01-01T00:00:00.000Z')`;
      if (another === true)
        yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json,
            received_at, queued_at, state, wakeup_id)
          VALUES ('hotels', ${owner.orgId}, ${agentId}, 'chat.message', 'P1', '{}', 0, 0, 'claimed',
            ${wakeupId})`;
      fake.items = items.map((item, n) =>
        item === "avalon_hand_off"
          ? tool(`t${n}`, n + 1, "mcp__avalon__avalon_hand_off", runId)
          : text(`a${n}`, n + 1, item, runId),
      );
      const ending = bridge.skip({ orgId: owner.orgId, wakeupId });
      if (skip === true) yield* ending;
      if (another === true || route === "stale")
        assert.strictEqual((yield* Effect.flip(ending)).reason, "person waiting");
      yield* complete;
      assert.strictEqual(fake.rescues, rescues);
      assert.deepStrictEqual(
        (yield* posted).map((row) => `${row.authorKind}:${row.body}`),
        expected,
      );
    }).pipe(Effect.provide(layer)),
);

it.effect.each(["source", "another message"] as const)(
  "a reaction-only reply to the %s ends the turn",
  (target) =>
    Effect.gen(function* () {
      const {
        identity,
        services,
        chats,
        owner,
        wakeupId,
        chatId,
        message,
        complete,
        fake,
        posted,
        sql,
      } = yield* setup({ ask: "Did the shipment arrive?" });
      const lead = Option.getOrThrow(
        yield* identity.agentForWakeup({ orgId: owner.orgId, wakeupId }),
      );
      const reactedTo =
        target === "source"
          ? message!
          : yield* chats.send(owner, {
              chatId,
              body: "The delivery arrived.",
              clientMessageId: "shipment-update",
            });
      const before = yield* posted;
      const reaction = yield* Context.get(services, AvalonLevelGate).react(lead, {
        chatId,
        messageId: reactedTo.messageId,
        emoji: "👍",
      });
      yield* complete;
      assert.strictEqual(fake.rescues, 0);
      assert.deepStrictEqual(yield* posted, before);
      assert.deepStrictEqual(Context.get(services, AvalonPresence).lines(owner.orgId, chatId), []);
      assert.strictEqual(yield* endingOf(sql, wakeupId), "reacted");
      assert.deepInclude(
        (yield* chats.history(owner, {
          chatId,
          beforeSeq: reactedTo.seq + 1,
          limit: 5,
        })).reactions ?? [],
        reaction,
      );
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "a reaction to an invisible system notice or sent_by relay row does not satisfy the turn",
  () =>
    Effect.gen(function* () {
      const { identity, services, chats, owner, wakeupId, chatId, complete, fake, sql } =
        yield* setup({ ask: "Did the shipment arrive?" });
      const lead = Option.getOrThrow(
        yield* identity.agentForWakeup({ orgId: owner.orgId, wakeupId }),
      );
      const notice = (yield* chats.notice({
        orgId: owner.orgId,
        chatId,
        audience: "chat",
        messageId: AvalonMessageId.make("system-shipment-notice"),
        body: "Shipment notice.",
      })).message;
      const relayed = yield* chats.send(lead, {
        chatId,
        body: 'Rhea asked Finance:\n"Check the shipment."',
        intent: "evidence",
        clientMessageId: "relay-sent-by",
      });
      yield* sql`UPDATE avalon_messages SET posting_wakeup_id = NULL, relay_json = ${JSON.stringify(
        {
          kind: "sent_by",
          agentId,
          personId: owner.personId,
          personName: "Rhea",
        },
      )} WHERE org_id = ${owner.orgId} AND message_id = ${relayed.messageId}`;
      yield* Context.get(services, AvalonLevelGate).react(lead, {
        chatId,
        messageId: notice.messageId,
        emoji: "👍",
      });
      yield* Context.get(services, AvalonLevelGate).react(lead, {
        chatId,
        messageId: relayed.messageId,
        emoji: "👍",
      });
      yield* complete;
      assert.strictEqual(fake.rescues, 1);
      assert.notStrictEqual(yield* endingOf(sql, wakeupId), "reacted");
    }).pipe(Effect.provide(layer)),
);

it.effect("a reaction-only ending leaves a question steered mid-turn for the next claim", () =>
  Effect.gen(function* () {
    const {
      identity,
      services,
      chats,
      owner,
      wakeupId,
      chatId,
      message,
      complete,
      fake,
      runId,
      bridge,
      sql,
      posted,
    } = yield* setup({ ask: "Did the shipment arrive?" });
    const lead = Option.getOrThrow(
      yield* identity.agentForWakeup({ orgId: owner.orgId, wakeupId }),
    );
    yield* Context.get(services, AvalonLevelGate).react(lead, {
      chatId,
      messageId: message!.messageId,
      emoji: "👍",
    });

    const later = yield* chats.send(owner, {
      chatId,
      body: "Which dock did it arrive at?",
      clientMessageId: "later-question",
    });
    assert.strictEqual(later.author._tag, "human");
    const queue = Context.get(services, AvalonEventQueue.AvalonEventQueue);
    const eventId = AvalonEventId.make("later-question");
    yield* queue.enqueue({
      _tag: "chat.message",
      orgId: owner.orgId,
      agentId,
      eventId,
      dedupeKey: eventId,
      receivedAt: DateTime.makeUnsafe(later.createdAt),
      provenance: later.author,
      chatId,
      messageId: later.messageId,
    });
    const events = yield* queue.steer({ orgId: owner.orgId, agentId, wakeupId });
    assert.deepStrictEqual(
      events.map((one) => one.eventId),
      [eventId],
    );
    yield* bridge.steered(owner.orgId, wakeupId, { n: 1, eventIds: [eventId] });
    fake.items = [steered("later", 1, wakeupId, runId)];

    yield* complete;
    yield* queue.finish({ orgId: owner.orgId, wakeupId, status: "completed" });
    assert.strictEqual(yield* endingOf(sql, wakeupId), "reacted");
    assert.strictEqual(fake.rescues, 0);
    assert.deepStrictEqual(yield* posted, []);
    assert.deepStrictEqual(
      yield* sql`SELECT state, replied_at IS NOT NULL AS replied
        FROM avalon_events WHERE org_id = ${owner.orgId} ORDER BY event_id`,
      [
        { state: "done", replied: 1 },
        { state: "queued", replied: 0 },
      ],
    );

    // The run has ended by the time its turn does; the chat's next turn waits for its thread.
    yield* sql`UPDATE orchestration_v2_projection_runs SET status = 'completed' WHERE run_id = ${runId}`;
    const next = yield* Effect.scoped(
      queue.claim({
        orgId: owner.orgId,
        agentId,
        wakeupId: AvalonWakeupId.make("follow-up-turn"),
        model: "test-model",
      }),
    ).pipe(Effect.forkChild);
    yield* TestClock.adjust("20 seconds");
    assert.deepStrictEqual(
      (yield* Fiber.join(next)).map((one) => one.eventId),
      [eventId],
    );
  }).pipe(Effect.provide(layer)),
);

it.effect.each([
  { id: (_wakeupId: string) => "pulse-nudge:person:2026-11-16", body: "Did the client pay?" },
  {
    id: (wakeupId: string) => `${STORED_ID.relay}${wakeupId}:abc`,
    body: "Asha says the deck is Friday.",
  },
])(
  "a nudge or relay Avalon sends the asker mid-turn is not the reply they are owed (%#)",
  ({ id, body }) =>
    Effect.gen(function* () {
      const { identity, chats, owner, wakeupId, complete, fake, posted, direct } = yield* setup({
        ask: "Did the deploy finish?",
      });
      const lead = Option.getOrThrow(
        yield* identity.agentForWakeup({ orgId: owner.orgId, wakeupId }),
      );
      yield* chats.send(lead, {
        chatId: direct.chatId,
        body,
        clientMessageId: id(wakeupId),
        intent: "question",
        forChat: true,
      });
      yield* complete;
      assert.strictEqual(fake.rescues, 1);
      assert.deepStrictEqual(
        (yield* posted).map((row) => `${row.authorKind}:${row.body}`),
        [`agent:${body}`, "system:Ada didn't reply."],
      );
    }).pipe(Effect.provide(layer)),
);

it.effect.each([
  "CI is red on main since 9:00.",
  "NO_REPLY",
  "No new bank alerts came in since yesterday's run, so there's nothing to log.\nNO_REPLY",
  "Nothing new since the last run. `NO_REPLY`",
])("sends a notice wake-up's literal reply text to the owner's chat (%s)", (body) =>
  Effect.gen(function* () {
    const { fake, runId, complete, sql, owner, direct } = yield* setup({});
    fake.items = [text("a", 1, body, runId)];
    yield* complete;
    const rows = yield* sql<{ body: string; intent: string | null; floorRunId: string | null }>`
        SELECT body, intent, floor_run_id AS "floorRunId" FROM avalon_messages
        WHERE org_id = ${owner.orgId} AND chat_id = ${direct.chatId} ORDER BY seq`;
    assert.deepStrictEqual(rows, [{ body, intent: "evidence", floorRunId: null }]);
    assert.strictEqual(fake.rescues, 0);
  }).pipe(Effect.provide(layer)),
);

it.effect.each([
  "Deploy is done.\n(no reply needed)",
  "Deploy is done. (Nothing To Add)",
  "Done. (silent)",
  "Deploy is done.\n(staying quiet)",
  "(nothing to add) was his reply, but CI is green.",
  "All good here (no rush).",
  "Silent mode is on.",
  "The log contains NO_REPLY.",
])("posts the complete person reply, including literal silence phrases (%s)", (body) =>
  Effect.gen(function* () {
    const { fake, runId, complete, posted } = yield* setup({ ask: "Status?" });
    fake.items = [text("a", 1, body, runId)];
    yield* complete;
    assert.deepStrictEqual(
      (yield* posted).map((row) => row.body),
      [body],
    );
    assert.strictEqual(fake.rescues, 0);
  }).pipe(Effect.provide(layer)),
);
