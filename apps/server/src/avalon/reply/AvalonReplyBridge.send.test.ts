import { repoRouting, setRepo, withRepoChoices } from "../github/githubWatchStore.ts";
import { withWorkLimitsForTest } from "../agentWorkLimits.testkit.ts";
import { assert, describe, it } from "@effect/vitest";
import {
  AvalonWidgetId,
  AvalonAgentId,
  AvalonChatId,
  AvalonChatError,
  AvalonMessageId,
  AvalonPersonId,
  AvalonWakeupId,
  AvalonMemberId,
} from "@t3tools/contracts/avalonChat";
import { AvalonEventId, AvalonMemoryItemId, type AvalonEvent } from "@t3tools/contracts/avalonLead";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { AvalonRecordId } from "@t3tools/contracts/avalonWork";
import {
  MessageId,
  NodeId,
  RunId,
  ThreadId,
  TurnItemId,
  ScheduledTaskId,
} from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2TurnItem } from "@t3tools/contracts/orchestrationV2";
import { ScheduledTaskWebhookDeliveryId } from "@t3tools/contracts/scheduledTask";
import { readAvalonVisualPage } from "@t3tools/shared/avalonVisual";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import { markAsked } from "../connections/keyCardUses.ts";
import * as TestClock from "effect/testing/TestClock";

import { encodeTurnItemPayload } from "../../orchestration-v2/ProjectionStore.ts";
import { AvalonChatHub } from "../chat/AvalonChatHub.ts";
import { AvalonChatService } from "../chat/AvalonChatService.ts";
import { AvalonIdentity, type PersonIdentity } from "../chat/AvalonIdentity.ts";
import { type WakeupEventBase } from "../chat/WakeupAuthority.testkit.ts";
import * as Avalon from "../layer.ts";
import * as AvalonEventQueue from "../lead/AvalonEventQueue.ts";
import * as LeadDelivery from "../lead/LeadDelivery.ts";
import * as Scheduler from "../../scheduling/Scheduler.ts";
import { leftOpen } from "../pulse/leftForCheckIn.ts";
import { AvalonLevelGate } from "../lead/LevelGate.ts";
import { cutLabel, RESCUE_PROMPT } from "./classify.ts";
import { AvalonPresence } from "./AvalonPresence.ts";
import { laneFor } from "./replyLane.ts";
import { markPrivate } from "../connections/privateTurn.ts";
import { AvalonHostCare } from "../host/AvalonHostCare.ts";
import { personHoldNow } from "../triggers/quietHold.ts";
import { deliverHeld } from "../triggers/heldDelivery.ts";
import {
  threadId,
  agentId,
  layer,
  fileLayer,
  at,
  base,
  text,
  tool,
  itemEvent,
  setup,
  endingOf,
  checkInEvent,
  lateInASpace,
  steered,
  human,
  narration,
} from "./AvalonReplyBridge.testkit.ts";

const otherLead = AvalonAgentId.make("cos");
type WakeCase = {
  readonly event?: NonNullable<Parameters<typeof setup>[0]["event"]>;
  readonly ask?: string;
  readonly reaction?: "👍";
  /** Someone waits on words: silence gets one rescue, then a plain line. */
  readonly owed: boolean;
  /** Nothing the model writes reaches a chat. */
  readonly quiet?: true;
};
// Every kind of wake-up, so a new one can't ship without deciding what its silence means.
const WAKE_KINDS: Record<AvalonEvent["_tag"] | "hand-over", WakeCase> = {
  "chat.message": { ask: "What is the plan?", owed: true },
  "chat.reaction": { ask: "Ship it Friday?", reaction: "👍", owed: true },
  "widget.action": {
    ask: "Pick one",
    owed: true,
    event: ({ owner, direct, message, ownerMember }) =>
      Effect.succeed((base) => ({
        ...base,
        _tag: "widget.action",
        provenance: human(owner, ownerMember),
        chatId: direct,
        messageId: message!.messageId,
        actionId: "yes",
      })),
  },
  // What `AvalonHandoff.handOff` writes: Avalon's row in the lead's chat, woken as a passed-on request.
  "hand-over": {
    owed: true,
    event: ({ owner, direct }) =>
      Effect.gen(function* () {
        const avalon = yield* Avalon.AvalonServer;
        const services = Option.getOrThrow(avalon.services);
        const chats = Context.get(services, AvalonChatService);
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at) VALUES (${otherLead}, ${owner.orgId}, 'Chief', 'lead', ${owner.personId}, '1970-01-01T00:00:00.000Z')`;
        const asked = yield* chats.createDirect(owner, { orgId: owner.orgId, agentId: otherLead });
        const { message } = yield* chats.notice({
          orgId: owner.orgId,
          chatId: direct,
          audience: "owner",
          messageId: AvalonMessageId.make(`${STORED_ID.handoff}test`),
          body: 'Passed on by Chief\n"Can Tech estimate phase 2?"',
        });
        return (base: WakeupEventBase): AvalonEvent => ({
          ...base,
          _tag: "chat.message",
          provenance: {
            _tag: "agent",
            agentId: otherLead,
            memberId: AvalonMemberId.make("cos-member"),
            ownerPersonId: owner.personId,
            threadId: ThreadId.make("cos-thread"),
          },
          chatId: direct,
          messageId: message.messageId,
          origin: { agentId: otherLead, chatId: asked.chatId },
        });
      }).pipe(Effect.orDie),
  },
  "record.changed": {
    owed: true,
    event: ({ owner, ownerMember }) =>
      Effect.succeed((base) => ({
        ...base,
        _tag: "record.changed",
        provenance: human(owner, ownerMember),
        recordId: AvalonRecordId.make("record-19"),
        key: "W-19",
        seq: 1,
        reason: "assigned",
      })),
  },
  // T3's notice that a task the owner asked for ended: what changed, the PR, the screenshots.
  "task.finished": {
    owed: true,
    event: ({ direct }) =>
      Effect.succeed((base) => ({
        ...base,
        _tag: "task.finished",
        provenance: { _tag: "system" },
        threadId,
        messageId: MessageId.make("delegated-completion:1"),
        taskIds: [NodeId.make("task-1")],
        chatId: direct,
      })),
  },
  // Reminders, briefs and scheduled runs owe their words through `LeadDelivery`'s fallback.
  "deferral.due": {
    owed: false,
    event: () =>
      Effect.succeed((base) => ({
        ...base,
        _tag: "deferral.due",
        provenance: { _tag: "system" },
        subject: { type: "reminder", itemId: AvalonMemoryItemId.make("item-1") },
        lateByMs: 0,
      })),
  },
  routine: { owed: false },
  github: {
    owed: false,
    event: () =>
      Effect.succeed((base) => ({
        ...base,
        _tag: "github",
        provenance: { _tag: "system" },
        deliveryId: "delivery-1",
        eventName: "push",
        repo: "acme/site",
        summary: "A push to main.",
        scheduledTaskId: ScheduledTaskId.make("task-1"),
        webhookDeliveryId: ScheduledTaskWebhookDeliveryId.make("hook-1"),
      })),
  },
  watchdog: {
    owed: false,
    event: () =>
      Effect.succeed((base) => ({
        ...base,
        _tag: "watchdog",
        provenance: { _tag: "system" },
        finding: "A note is stale.",
        itemIds: [],
      })),
  },
  pulse: {
    owed: false,
    event: () =>
      Effect.succeed((base) => ({
        ...base,
        _tag: "pulse",
        provenance: { _tag: "system" },
        factKeys: ["task_late:W-1:due=0"],
      })),
  },
  "action.resolved": {
    owed: false,
    event: () =>
      Effect.succeed((base) => ({
        ...base,
        _tag: "action.resolved",
        provenance: { _tag: "system" },
        pendingActionId: "action-1",
        outcome: "executed",
      })),
  },
  // Bills read in the background: a quiet turn, owed nothing; the batch's card tells the rest.
  "bills.read": {
    owed: false,
    quiet: true,
    event: ({ direct }) =>
      Effect.succeed((base) => ({
        ...base,
        _tag: "bills.read",
        provenance: { _tag: "system" },
        chatId: direct,
        batchId: "b-1",
        bills: ["a".repeat(64)],
      })),
  },
};

const reply = "Phase 2 is about three weeks: booking first, then reports.";
// Run 4: Claude's summarised reasoning restating the answer, which its adapter shows as an
// update (`ClaudeAdapter.test.ts` makes it from the same blocks). It posted in place of the
// answer the model wrote after it. Its id is the adapter's own, so a new format still skips.
it.effect.each([
  { how: "to each other", quiet: true },
  { how: "naming the agent", mentions: true, quiet: false },
])("a group message $how may be skipped: $quiet", ({ mentions, quiet }) =>
  Effect.gen(function* () {
    const { fake, runId, complete, posted, sql, wakeupId, owner, bridge } = yield* setup({
      lane: "own-group",
      ask: "I'll bring the samples at 4 then",
    });
    if (mentions) yield* sql`UPDATE avalon_messages SET mentions_json = '["group-lead"]'`;
    const skip = bridge.skip({ orgId: owner.orgId, wakeupId });
    if (quiet) {
      yield* skip;
      fake.items = [
        text("draft", 1, "Noting this.", runId),
        tool("skip", 2, "mcp__avalon__avalon_skip", runId),
        text("after", 3, "Skipped — they're talking to each other.", runId),
      ];
    } else assert.strictEqual((yield* Effect.flip(skip)).reason, "person waiting");
    yield* complete;
    assert.strictEqual(fake.rescues, quiet ? 0 : 1);
    if (quiet) assert.deepStrictEqual(yield* posted, []);
  }).pipe(Effect.provide(layer)),
);

it.effect.each([false, true])(
  "a hand-back may skip unless the wake also has an owner message (owner message: %s)",
  (withOwnerMessage) =>
    Effect.gen(function* () {
      const handOver = WAKE_KINDS["hand-over"].event!;
      const { fake, complete, posted, sql, wakeupId, owner, bridge } = yield* setup({
        event: (context) =>
          Effect.gen(function* () {
            if (withOwnerMessage) {
              const avalon = yield* Avalon.AvalonServer;
              const services = Option.getOrThrow(avalon.services);
              const chats = Context.get(services, AvalonChatService);
              const message = yield* chats.send(context.owner, {
                chatId: context.direct,
                body: "What should we do next?",
                clientMessageId: "owner-question",
              });
              yield* Context.get(services, AvalonEventQueue.AvalonEventQueue).enqueue({
                _tag: "chat.message",
                orgId: context.owner.orgId,
                agentId,
                eventId: AvalonEventId.make("owner-question"),
                receivedAt: yield* DateTime.now,
                dedupeKey: null,
                provenance: message.author,
                chatId: message.chatId,
                messageId: message.messageId,
              });
            }
            const event = yield* handOver(context);
            return (base: WakeupEventBase) => ({
              ...event(base),
              eventId: AvalonEventId.make("handoff-back-test"),
              dedupeKey: "handoff-back:test",
            });
          }).pipe(Effect.orDie),
      });
      assert.deepStrictEqual(
        yield* sql`SELECT event_id = 'handoff-back-test' AS back FROM avalon_events
          WHERE wakeup_id = ${wakeupId} AND tag = 'chat.message' ORDER BY back DESC`,
        withOwnerMessage ? [{ back: 1 }, { back: 0 }] : [{ back: 1 }],
      );
      const skip = bridge.skip({ orgId: owner.orgId, wakeupId });
      if (withOwnerMessage) assert.strictEqual((yield* Effect.flip(skip)).reason, "person waiting");
      else yield* skip;
      yield* complete;
      assert.strictEqual(fake.rescues, withOwnerMessage ? 1 : 0);
      assert.deepStrictEqual(
        (yield* posted).filter((row) => row.body === "Ada didn't reply.").map((row) => row.body),
        withOwnerMessage ? ["Ada didn't reply."] : [],
      );
    }).pipe(Effect.provide(layer)),
);

it.effect.each(
  Object.entries(WAKE_KINDS).flatMap(([kind, wake]) =>
    (
      [
        "reply",
        "a tool then the reply",
        "a tool only",
        "reasoning, a tool, then the reply",
        "reasoning and a tool only",
      ] as const
    ).map((order) => ({
      kind,
      wake,
      order,
    })),
  ),
)(
  "every wake-up posts its one reply in its chat, or says it didn't ($kind, $order)",
  ({ wake, order }) =>
    Effect.gen(function* () {
      const { fake, runId, complete, sql, owner, direct } = yield* setup({
        ...(wake.ask === undefined ? {} : { ask: wake.ask }),
        ...(wake.reaction === undefined ? {} : { reaction: wake.reaction }),
        ...(wake.event === undefined ? {} : { event: wake.event }),
      });
      const call = tool("t", 2, "mcp__avalon__avalon_journal", runId);
      fake.items =
        order === "reply"
          ? [text("a", 1, reply, runId)]
          : order === "a tool then the reply"
            ? [{ ...call, ordinal: 1 }, text("a", 2, reply, runId)]
            : order === "reasoning, a tool, then the reply"
              ? [narration(1, runId), call, text("a", 3, reply, runId)]
              : order === "reasoning and a tool only"
                ? [narration(1, runId), call]
                : [{ ...call, ordinal: 1 }];
      const replied = !order.endsWith("only");
      for (const item of fake.items) yield* Queue.offer(fake.live, itemEvent(item));
      yield* complete;
      const said = yield* sql<{ body: string; authorKind: string }>`
      SELECT body, author_kind AS "authorKind" FROM avalon_messages
      WHERE org_id = ${owner.orgId} AND chat_id = ${direct.chatId} AND author_kind != 'human'
        AND message_id NOT LIKE ${`${STORED_ID.handoff}%`} ORDER BY seq`;
      assert.deepStrictEqual(
        said.map((row) => `${row.authorKind}:${row.body}`),
        replied && wake.quiet !== true
          ? [`agent:${reply}`]
          : wake.owed
            ? ["system:Ada didn't reply."]
            : [],
      );
      assert.deepStrictEqual(fake.prompts, !replied && wake.owed ? [RESCUE_PROMPT] : []);
    }).pipe(Effect.provide(layer)),
);

it.effect("a bills turn that fails posts nothing: the batch's card tells what wasn't read", () =>
  Effect.gen(function* () {
    const { bridge, owner, wakeupId, posted } = yield* setup({
      event: WAKE_KINDS["bills.read"].event!,
    });
    const lane = Option.getOrThrow(
      yield* laneFor({ orgId: owner.orgId, agentId, wakeupId: AvalonWakeupId.make(wakeupId) }),
    );
    for (const outcome of ["partway", "gave_up", "retrying", "signin"] as const)
      yield* bridge.failed({ orgId: owner.orgId, wakeupId, lane, outcome, cause: "unreachable" });
    assert.deepStrictEqual(yield* posted, []);
  }).pipe(Effect.provide(layer)),
);

it.effect.each([
  {
    name: "nothing it held is lost",
    said: "Afternoon check-in didn't run at 3:12 pm (Wed 25 Nov) because Avalon Flow couldn't reach the AI provider. Nothing was lost: the next check-in covers it.",
  },
  {
    name: "new mail it carried",
    mail: true,
    said: "Afternoon check-in didn't run at 3:12 pm (Wed 25 Nov) because Avalon Flow couldn't reach the AI provider. The next check-in covers it, except the new items from connections it would have listed.",
  },
  {
    name: "a fact three check-ins missed",
    missedThrice: true,
    said: "Afternoon check-in didn't run at 3:12 pm (Wed 25 Nov) because Avalon Flow couldn't reach the AI provider. The next check-in covers it, except 1 open item it has now missed three times.",
  },
  {
    name: "a standing notice",
    trouble: true,
    said: "Afternoon check-in didn't run at 3:12 pm (Wed 25 Nov) because Avalon Flow couldn't reach the AI provider. Nothing was lost: the next check-in covers it.",
  },
  {
    name: "a teammate's own check-in",
    personal: "active",
    ownerHears: true,
    said: "Afternoon check-in didn't run at 9:42 am (Wed 25 Nov) because Avalon Flow couldn't reach the AI provider. Nothing was lost: the next check-in covers it.",
  },
  {
    name: "a co-owner's own mailbox check-in without an event origin",
    personal: "co-owner",
    said: "Afternoon check-in didn't run at 9:42 am (Wed 25 Nov) because Avalon Flow couldn't reach the AI provider. Nothing was lost: the next check-in covers it.",
  },
  {
    name: "a group Space trigger names its maker but belongs to the company",
    space: true,
    said: "Afternoon check-in didn't run at 3:12 pm (Wed 25 Nov) because Avalon Flow couldn't reach the AI provider. Nothing was lost: the next check-in covers it.",
  },
  { name: "the teammate left", personal: "left", said: undefined },
  { name: "another person joined", personal: "joined", said: undefined },
  { name: "a deliberate skip", skip: true, said: undefined },
  {
    name: "quiet hours",
    quiet: true,
    said: "Afternoon check-in didn't run at 3:12 pm (Wed 25 Nov) because Avalon Flow couldn't reach the AI provider. Nothing was lost: the next check-in covers it.",
  },
  {
    name: "a run that took too long",
    outcome: "stopped" as const,
    timedOut: true,
    said: "Afternoon check-in from 3:12 pm (Wed 25 Nov) took too long and was stopped. Nothing was lost: the next check-in covers it.",
  },
  {
    name: "a run that showed something first",
    outcome: "partway" as const,
    cause: "signin" as const,
    ownerHears: true,
    said: "Afternoon check-in from 3:12 pm (Wed 25 Nov) stopped partway because Ada's AI account is signed out. Nothing was lost: the next check-in covers it.",
  },
])("a check-in that fails for good says once which one didn't run ($name)", (row) =>
  Effect.gen(function* () {
    const { bridge, owner, wakeupId, sql, services, direct, chats, projectId, runId, chatId } =
      yield* setup({
        lane: row.personal ? "teammate" : row.space ? "shared-group" : "direct",
        event: ({ chatId }) =>
          Effect.succeed((base: WakeupEventBase): AvalonEvent => ({
            ...base,
            _tag: "pulse",
            provenance: { _tag: "system" },
            factKeys: [],
            ...(row.space || (row.personal && row.personal !== "co-owner")
              ? { chatId, origin: { chatId, agentId, personId: AvalonPersonId.make("mate") } }
              : {}),
            checkIn: {
              scheduleId: AvalonMemoryItemId.make(
                row.space ? "space-trig-invoices" : "checkin-afternoon",
              ),
              title: "Afternoon check-in",
              what: "Invented: what is open.",
              slot: "2026-11-25",
            },
            ...(row.mail === true
              ? {
                  outside: [
                    {
                      source: "mail",
                      connection: "Invented mailbox",
                      id: "thread-1",
                      at: "Wed 25 Nov 14:50",
                      who: "Tidewater Freight",
                      subject: "Invented: freight quote",
                      where: null,
                    },
                  ],
                }
              : {}),
          })),
      });
    if (row.personal) {
      const mine = row.personal === "co-owner";
      yield* sql`INSERT INTO avalon_schedules (task_id, org_id, schedule_id, agent_id, chat_id,
        source_event, said_by, audience, content_sha256, inbox_thread_id, check_in, private_to, created_at, updated_at)
        VALUES ('afternoon', ${owner.orgId}, 'checkin-afternoon', ${agentId}, ${chatId}, 'set', 'mate',
          'owner_only', 'hash', 'thread', 1, ${mine ? "mate" : null}, 0, 0)`;
      if (mine) yield* sql`UPDATE avalon_people SET access='co_owner' WHERE person_id='mate'`;
      else
        yield* sql`INSERT INTO avalon_lead_tool_calls (org_id, wakeup_id, call_key, request_hash)
        VALUES (${owner.orgId}, ${wakeupId}, 'personal-schedule:checkin-afternoon:set', 'mate')`;
    }
    const quietHours =
      row.quiet === true ? { from: "05:29", to: "05:31" } : { from: "22:00", to: "04:00" };
    yield* sql`INSERT INTO avalon_trigger_settings VALUES (${owner.orgId}, 'Asia/Kolkata', '08:30',
      '18:30', '03:00', 0, 1, '09:00', ${JSON.stringify(quietHours)})`;
    yield* sql`UPDATE avalon_people SET time_zone = 'Asia/Kolkata' WHERE person_id = ${owner.personId}`;
    yield* sql`UPDATE avalon_people SET time_zone = 'Europe/London' WHERE person_id = 'mate'`;
    // It first tried at 15:12 in Kolkata, the company's and the owner's zone.
    yield* sql`UPDATE avalon_wakeups SET started_at = ${Date.UTC(2026, 10, 25, 9, 42)}
      WHERE wakeup_id = ${wakeupId}`;
    const [event] = yield* sql<{ eventId: string }>`SELECT event_id AS "eventId" FROM avalon_events
      WHERE org_id = ${owner.orgId} AND tag = 'pulse'`;
    const lane = Option.getOrThrow(yield* laneFor({ orgId: owner.orgId, agentId, wakeupId }));
    assert.isFalse(lane.owed);
    if (row.missedThrice === true)
      for (const [n, id] of ["earlier-1", "earlier-2", event!.eventId].entries()) {
        if (id !== event!.eventId)
          yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json,
              received_at, queued_at, state, attempts)
            VALUES (${id}, ${owner.orgId}, ${agentId}, 'pulse', 'P2', '{}', ${n}, ${n}, 'failed', 4)`;
        yield* sql`INSERT INTO avalon_pulse_told (org_id, person_id, fact_key, event_id, sig, told_at)
          VALUES (${owner.orgId}, ${owner.personId}, 'task_late:W-1:due=0', ${id}, '|open|', ${n})`;
      }
    if (row.trouble === true)
      yield* Context.get(services, AvalonHostCare).failed({
        orgId: owner.orgId,
        agentId,
        cause: "unreachable",
        eventIds: [AvalonEventId.make(event!.eventId)],
      });
    const before = (yield* sql`SELECT 1 FROM avalon_messages WHERE chat_id = ${direct.chatId}`)
      .length;
    const said = sql<{ body: string }>`SELECT body FROM avalon_messages
      WHERE chat_id = ${direct.chatId} AND author_kind = 'system' ORDER BY seq`;
    const fail = (id: AvalonWakeupId) =>
      bridge.failed({
        orgId: owner.orgId,
        wakeupId: id,
        lane,
        outcome: row.outcome ?? "gave_up",
        ownerHears: row.ownerHears === true,
        ...(row.timedOut === true ? {} : { cause: row.cause ?? "unreachable" }),
      });
    if (row.skip === true) {
      yield* bridge.skip({ orgId: owner.orgId, wakeupId });
      yield* bridge.complete({
        orgId: owner.orgId,
        wakeupId,
        projectId,
        rootRunId: runId,
        rescue: false,
      });
      yield* sql`UPDATE avalon_events SET attempts = 3 WHERE event_id = ${event!.eventId}`;
      const queue = Context.get(services, AvalonEventQueue.AvalonEventQueue);
      yield* queue.finish({ orgId: owner.orgId, wakeupId, status: "failed" });
      yield* fail(wakeupId);
      assert.deepStrictEqual((yield* said).slice(before), []);
      return;
    }
    yield* sql`UPDATE avalon_events SET state = 'failed', attempts = 4, wakeup_id = NULL
      WHERE org_id = ${owner.orgId} AND event_id = ${event!.eventId}`;
    if (row.timedOut === true)
      yield* sql`UPDATE avalon_wakeups SET status = 'timed_out' WHERE wakeup_id = ${wakeupId}`;
    if (row.personal === "left")
      yield* sql`UPDATE avalon_people SET removed_at = '2026-11-25T09:43:00.000Z' WHERE person_id = 'mate'`;
    if (row.personal === "joined")
      yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
        VALUES ('joined', ${owner.orgId}, ${chatId}, 'person', ${owner.personId}, 'member', '2026-11-25T09:43:00.000Z')`;
    yield* fail(wakeupId);
    const second = AvalonWakeupId.make(`${wakeupId}-second`);
    yield* sql`INSERT INTO avalon_wakeups (org_id, wakeup_id, agent_id, model, started_at, status, event_ids)
      SELECT org_id, ${second}, agent_id, model, started_at + 1, 'failed', event_ids
      FROM avalon_wakeups WHERE wakeup_id = ${wakeupId}`;
    yield* fail(second);
    if (row.personal) {
      assert.deepStrictEqual((yield* said).slice(before), []);
      const lines =
        yield* sql`SELECT body, silent FROM avalon_messages WHERE chat_id = ${chatId} AND author_kind = 'system'`;
      assert.deepStrictEqual(lines, row.said === undefined ? [] : [{ body: row.said, silent: 0 }]);
      return;
    }
    if (row.space)
      assert.isEmpty(
        yield* sql`SELECT 1 FROM avalon_messages WHERE chat_id = ${chatId} AND author_kind = 'system'`,
      );
    // It rings only when no notice of the cause rang, or is about to.
    const [line] = yield* sql<{ silent: number }>`SELECT silent FROM avalon_messages
      WHERE chat_id = ${direct.chatId} AND author_kind = 'system' ORDER BY seq DESC LIMIT 1`;
    if (row.quiet !== true)
      assert.strictEqual(line?.silent, row.ownerHears === true || row.trouble === true ? 1 : 0);
    // Quiet hours mute alerts only; the failed-check-in notice posts immediately.
    if (row.quiet === true) assert.strictEqual(yield* deliverHeld(owner.orgId, chats), 0);
    assert.deepStrictEqual((yield* said).slice(before), [{ body: row.said }]);
    yield* sql`UPDATE avalon_events SET state = 'done'
      WHERE org_id = ${owner.orgId} AND event_id = ${event!.eventId}`;
    yield* fail(second);
    assert.deepStrictEqual((yield* said).slice(before), [{ body: row.said }]);
  }).pipe(Effect.provide(fileLayer)),
);

// Review 48: ten notices this hour refused a hand-over or task reply, and it counted as answered.
it.effect.each(["hand-over", "record.changed", "task.finished", "github"] as const)(
  "the hourly notice limit holds back only unprompted notices, never an owed reply (%s)",
  (kind) =>
    Effect.gen(function* () {
      const wake = WAKE_KINDS[kind];
      const { fake, runId, complete, sql, owner, direct } = yield* setup(
        wake.event === undefined ? {} : { event: wake.event },
      );
      for (const n of Array.from({ length: 10 }, (_, index) => index)) {
        yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind,
            author_role, kind, body, mentions_json, status, created_at)
          VALUES (${`earlier-${n}`}, ${owner.orgId}, ${direct.chatId}, ${1000 + n}, 'system',
            'member', 'text', 'Earlier notice', '[]', 'posted', '1970-01-01T00:00:00.000Z')`;
        yield* sql`INSERT INTO avalon_floor_notices (org_id, message_id, chat_id, agent_id, posted_at)
          VALUES (${owner.orgId}, ${`earlier-${n}`}, ${direct.chatId}, ${agentId}, 0)`;
      }
      fake.items = [text("a", 1, reply, runId)];
      yield* complete;
      const said = yield* sql<{ body: string; authorKind: string }>`
        SELECT body, author_kind AS "authorKind" FROM avalon_messages
        WHERE org_id = ${owner.orgId} AND chat_id = ${direct.chatId} AND author_kind != 'human'
          AND message_id NOT LIKE ${`${STORED_ID.handoff}%`} AND message_id NOT LIKE 'earlier-%' ORDER BY seq`;
      assert.deepStrictEqual(
        said.map((row) => `${row.authorKind}:${row.body}`),
        wake.owed ? [`agent:${reply}`] : [],
      );
      assert.strictEqual(fake.rescues, 0);
    }).pipe(withWorkLimitsForTest(true), Effect.provide(layer)),
);

it.effect("a reply Avalon refused is not an answer: the owner sees that none came", () =>
  Effect.gen(function* () {
    const { fake, runId, complete, posted } = yield* setup({ ask: "Is CI green?" });
    // The message's grant lapsed before the reply landed, so the floor refuses it.
    yield* TestClock.adjust("6 minutes");
    fake.items = [text("a", 1, "Yes, CI is green on main.", runId)];
    yield* complete;
    assert.deepStrictEqual(
      (yield* posted).map((row) => `${row.authorKind}:${row.body}`),
      [
        "system:Ada's reply couldn't be posted: it came after the time to answer ran out. Send your message again.",
      ],
    );
    // The rescue's text would be refused the same way.
    assert.strictEqual(fake.rescues, 0);
  }).pipe(Effect.provide(layer)),
);

const setupSend = Effect.fn("test.setupSend")(function* (input: Parameters<typeof setup>[0]) {
  const fixture = yield* setup(input);
  const { sql, owner } = fixture;
  yield* sql`UPDATE avalon_people SET display_name = 'Rhea' WHERE org_id = ${owner.orgId} AND person_id = ${owner.personId}`;
  yield* sql`UPDATE avalon_orgs SET name = 'Tidewater Freight' WHERE org_id = ${owner.orgId}`;
  return { ...fixture, orgId: owner.orgId, text: "Tidewater Freight booked the loading slot." };
});

it.effect.each(["reply", "same reply", "rescue"] as const)(
  "shows a silent update and still owes the person a %s",
  (scenario) =>
    Effect.gen(function* () {
      const {
        bridge,
        owner,
        orgId,
        wakeupId,
        sql,
        fake,
        runId,
        complete,
        chats,
        chatId,
        services,
      } = yield* setupSend({ ask: "Is the loading slot booked?" });
      const update = "Checking the loading slot.";
      const reply = scenario === "same reply" ? update : "The loading slot is booked.";
      const presence = Context.get(services, AvalonPresence);
      const line = () => presence.lines(orgId, chatId).find((row) => row.wakeupId === wakeupId);
      const before = line()?.since;
      yield* TestClock.adjust("1 second");
      const shown = yield* bridge.send({ orgId, wakeupId, text: update, level: "update" });
      assert.include(shown, { shown: true });
      const [stored] = yield* sql<{ key: string; silent: number; body: string; wakeup: string }>`
        SELECT client_message_id AS key, silent, body, source_wakeup_id AS wakeup
        FROM avalon_messages WHERE source_wakeup_id = ${wakeupId} ORDER BY seq`;
      assert.match(stored!.key, new RegExp(`^send:${STORED_ID.update}${wakeupId}:[a-f0-9]{16}$`));
      assert.deepInclude(stored, { silent: 1, body: update, wakeup: wakeupId });
      const replied = sql`SELECT 1 FROM avalon_events
        WHERE wakeup_id = ${wakeupId} AND replied_at IS NOT NULL`;
      assert.deepStrictEqual(yield* replied, []);
      assert.notEqual(line()?.since, before);
      if (scenario === "rescue") fake.rescueItems = [text("rescue", 1, reply, runId)];
      else fake.items = [text("reply", 1, reply, runId)];
      yield* complete;
      assert.deepStrictEqual(
        fake.prompts,
        scenario === "rescue"
          ? [
              "You ended with only updates, and an update is not your reply. Write your reply now as plain text.",
            ]
          : [],
      );
      assert.lengthOf(yield* replied, 1);
      const history = yield* chats.history(owner, { chatId, beforeSeq: 99, limit: 20 });
      assert.deepStrictEqual(
        history.messages
          .filter((row) => row.author._tag === "agent")
          .map((row) => [row.body, row.progress]),
        [
          [update, true],
          [reply, undefined],
        ],
      );
    }).pipe(Effect.provide(layer)),
);

it.effect.each([
  [
    "trigger",
    "Not shown: a trigger started this turn, so no one is waiting on progress. Finish the work, then send what came of it with avalon_send, or end with avalon_skip.",
  ],
  [
    "group",
    "Not shown: updates go only to a direct chat. Carry on; here your reply is the one message.",
  ],
  ["quiet", "Not shown: this turn posts to no chat."],
  ["already sent", "Not shown: this turn's reply is already sent. End the turn."],
  ["same", "Not shown: that update is already in the chat. Carry on with the work."],
  [
    "too long",
    "Not shown: an update is a line or two. The whole answer goes in your reply at the end.",
  ],
  [
    "page",
    "Not shown: an update is a line or two. The whole answer goes in your reply at the end.",
  ],
  ["not running", "Not shown: this turn is no longer running."],
] as const)("refuses a progress update in %j", ([scenario, words]) =>
  Effect.gen(function* () {
    const { bridge, orgId, wakeupId, complete, posted } = yield* setupSend(
      scenario === "trigger"
        ? { event: WAKE_KINDS["task.finished"].event! }
        : scenario === "quiet"
          ? { event: WAKE_KINDS["bills.read"].event! }
          : scenario === "group"
            ? { lane: "own-group", ask: "Is the loading slot booked?" }
            : { ask: "Is the loading slot booked?" },
    );
    const body = "Checking the loading slot.";
    const update = (text: string) => bridge.update({ orgId, wakeupId, text });
    if (scenario === "already sent")
      yield* bridge.send({ orgId, wakeupId, text: "The slot is booked.", level: "now" });
    if (scenario === "same") yield* update(body);
    if (scenario === "not running") yield* complete;
    const before = yield* posted;
    const refused = yield* Effect.flip(
      update(
        scenario === "too long"
          ? "a".repeat(601)
          : scenario === "page"
            ? "## Loading slots\n\nThe first is booked."
            : scenario === "same"
              ? "Checking   the loading slot."
              : body,
      ),
    );
    assert.strictEqual(
      refused.reason,
      scenario === "group" ? "not direct" : scenario === "page" ? "too long" : scenario,
    );
    assert.strictEqual(refused.message, words);
    assert.deepStrictEqual(yield* posted, before);
  }).pipe(Effect.provide(layer)),
);

it.effect("allows more than 8 progress updates in one turn without capping", () =>
  Effect.gen(function* () {
    const { bridge, orgId, wakeupId, complete, posted, fake, runId } = yield* setupSend({
      ask: "Is the loading slot booked?",
    });
    for (let n = 1; n <= 12; n += 1)
      yield* bridge.update({ orgId, wakeupId, text: `Checked loading slot ${n}.` });
    const reply = "The last loading slot is booked.";
    fake.items = [text("reply", 1, reply, runId)];
    yield* complete;
    assert.strictEqual((yield* posted).length, 13);
    assert.strictEqual((yield* posted).at(-1)?.body, reply);
  }).pipe(withWorkLimitsForTest(true), Effect.provide(layer)),
);

it.effect("an update refused for a reason Avalon didn't give reads the agent's own fallback", () =>
  Effect.gen(function* () {
    const { bridge, orgId, wakeupId, sql, posted } = yield* setupSend({
      ask: "Is the loading slot booked?",
    });
    // Malformed event JSON makes the stop check fail with an error that carries no reason.
    yield* sql`UPDATE avalon_events SET state = 'done', json = '{' WHERE wakeup_id = ${wakeupId}`;
    const before = yield* posted;
    const refused = yield* Effect.flip(
      bridge.update({ orgId, wakeupId, text: "Checking the loading slot." }),
    );
    assert.strictEqual(refused.reason, "withheld");
    assert.strictEqual(
      refused.message,
      "Not shown, for a reason Avalon Flow didn't give; your message stays as it was posted. Don't try the same update again.",
    );
    assert.deepStrictEqual(yield* posted, before);
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "a progress update restarts the working timer when its old deadline falls during the post",
  () =>
    Effect.gen(function* () {
      const posting = yield* Deferred.make<void>();
      const finishPost = yield* Deferred.make<void>();
      const { bridge, services, orgId, wakeupId, chatId } = yield* setupSend({
        ask: "Is the loading slot booked?",
        beforeReply: Deferred.succeed(posting, undefined).pipe(
          Effect.andThen(Deferred.await(finishPost)),
        ),
      });
      const update = yield* bridge
        .update({ orgId, wakeupId, text: "Checking the loading slot." })
        .pipe(Effect.forkScoped);
      yield* Deferred.await(posting);
      yield* TestClock.adjust("2 minutes");
      yield* Deferred.succeed(finishPost, undefined);
      yield* Fiber.join(update);
      yield* TestClock.adjust("1 second");
      const presence = Context.get(services, AvalonPresence);
      const state = () =>
        presence.lines(orgId, chatId).find((row) => row.wakeupId === wakeupId)?.state;
      assert.notStrictEqual(state(), "stalled");
      yield* TestClock.adjust("119 seconds");
      assert.strictEqual(state(), "stalled");
    }).pipe(Effect.provide(layer)),
);

it.effect("live helper output keeps the batch line and resumes it after a real stall", () =>
  Effect.gen(function* () {
    const { bridge, services, orgId, wakeupId, chatId, fake, runId, posted } = yield* setupSend({
      ask: "Check the records.",
    });
    const presence = Context.get(services, AvalonPresence);
    const line = () => presence.lines(orgId, chatId).find((row) => row.wakeupId === wakeupId);
    const child = ThreadId.make("research");
    const label = "0 of 1 helper done · 1 running";
    yield* bridge.helperProgress({ orgId, wakeupId, children: [child], label });
    const output = Effect.gen(function* () {
      yield* Queue.offer(fake.live, {
        ...itemEvent(text("private", 1, "Private findings", runId)),
        threadId: child,
        occurredAt: yield* DateTime.now,
      });
    });
    yield* TestClock.adjust("90 seconds");
    yield* output;
    yield* TestClock.adjust("119 seconds");
    assert.deepInclude(line(), { state: "working", label });
    yield* TestClock.adjust("1 second");
    assert.strictEqual(line()?.state, "stalled");
    yield* output;
    yield* TestClock.adjust("1 second");
    assert.deepInclude(line(), { state: "working", label });
    assert.isEmpty(yield* posted);
    yield* bridge.helperProgress({ orgId, wakeupId, children: [], label: "1 of 1 helper done" });
    yield* TestClock.adjust("90 seconds");
    yield* output;
    yield* TestClock.adjust("30 seconds");
    assert.strictEqual(line()?.state, "stalled");
  }).pipe(Effect.provide(layer)),
);

it.effect("a progress update retried through the post gate returns the stored message", () =>
  Effect.gen(function* () {
    const { bridge, services, identity, orgId, wakeupId, chatId, sql, posted } = yield* setupSend({
      ask: "Is the loading slot booked?",
    });
    const body = "Checking the loading slot.";
    const shown = yield* bridge.update({ orgId, wakeupId, text: body });
    const [row] = yield* sql<{ key: string }>`
      SELECT substr(client_message_id, 6) AS key FROM avalon_messages WHERE source_wakeup_id = ${wakeupId}`;
    const agent = Option.getOrThrow(yield* identity.agentForWakeup({ orgId, wakeupId }));
    const [retried] = yield* Context.get(services, AvalonLevelGate).postReply(
      agent,
      chatId,
      [
        {
          body,
          clientMessageId: row!.key,
          intent: "answer",
          placeReplyFigures: true,
          silent: true,
        },
      ],
      () => Effect.void,
    );
    assert.strictEqual(retried?.messageId, shown.messageId);
    assert.deepStrictEqual(
      (yield* posted).map((row) => row.body),
      [body],
    );
  }).pipe(Effect.provide(layer)),
);

it.effect.each([
  { kind: "reaction", ask: "The loading slot is booked.", reaction: "👍" as const },
  { kind: "question", ask: "Is the loading slot booked?" },
  { kind: "tap", ask: "Pick one", event: WAKE_KINDS["widget.action"].event! },
  { kind: "answered question", ask: "Is the loading slot booked?" },
  { kind: "trigger" },
  { kind: "private trigger" },
  { kind: "quiet", event: WAKE_KINDS["bills.read"].event! },
])("a quiet call respects the $kind lane", ({ kind, ...input }) =>
  Effect.gen(function* () {
    const journalLines: Array<string> = [];
    const {
      bridge,
      orgId,
      wakeupId,
      runId,
      complete,
      posted,
      sql,
      fake,
      owner,
      text: reply,
    } = yield* setupSend({ ...input, journalLines });
    const skip = bridge.skip({ orgId, wakeupId, note: "No update." });
    if (kind === "private trigger") yield* markPrivate({ orgId, wakeupId }, owner.personId);
    if (kind === "trigger" || kind === "private trigger") {
      fake.items = [text("draft", 1, reply, runId)];
    }
    if (kind === "answered question") {
      assert.strictEqual((yield* Effect.flip(skip)).reason, "person waiting");
      fake.items = [
        { ...tool("early", 0, "mcp__avalon__avalon_skip", runId), status: "failed" },
        text("answer", 1, reply, runId),
        tool("skip", 2, "mcp__avalon__avalon_skip", runId),
        text("after", 3, "Skipped — already answered.", runId),
      ];
    }
    const refused = kind === "question" || kind === "tap";
    if (refused) {
      assert.strictEqual(
        (yield* Effect.flip(skip)).message,
        "Not ended: someone here is waiting on your answer; write it as plain text.",
      );
      fake.items = [text("answer", 1, reply, runId)];
    } else {
      yield* skip;
      if (kind === "trigger")
        assert.strictEqual(
          (yield* Effect.flip(bridge.send({ orgId, wakeupId, text: reply, level: "now" }))).message,
          "Nothing was sent: this turn already ended with avalon_skip.",
        );
    }
    yield* complete;
    const spoken = refused || kind === "answered question";
    assert.deepStrictEqual(
      (yield* posted).map((row) => row.body),
      spoken ? [reply] : [],
    );
    assert.strictEqual(yield* endingOf(sql, wakeupId), spoken ? "text" : "skipped");
    assert.strictEqual(
      journalLines.includes("Skipped: No update."),
      !refused && kind !== "private trigger",
    );
    if (kind === "private trigger") assert.deepStrictEqual(journalLines, []);
    if (kind === "trigger") assert.include(journalLines, `Not sent: ${cutLabel(reply)}`);
    assert.strictEqual(fake.rescues, 0);
  }).pipe(Effect.provide(layer)),
);

// A stranger's issue: its seat has neither avalon_send nor avalon_skip, so a nudge could not be obeyed.
const outsideTriageEvent = () =>
  Effect.succeed((base: WakeupEventBase): AvalonEvent => ({
    ...base,
    _tag: "github",
    provenance: { _tag: "system" },
    deliveryId: "poll:triage:acme/app#9",
    eventName: "issues",
    repo: "acme/app",
    summary: "triage on acme/app#9 by stranger-gh",
    trigger: {
      key: "triage:acme/app#9",
      kind: "triage",
      item: "issue",
      number: 9,
      url: "https://github.com/acme/app/issues/9",
      title: "Typo in the README",
      author: "stranger-gh",
      association: "NONE",
      inside: false,
      text: "The README says recieve.",
    },
  }));

it.effect.each([
  { input: "empty", ending: "none" },
  { input: "failed", ending: "failed" },
  { input: "before a tool", ending: "none" },
  { input: "final draft", ending: "nudged_neither" },
  { input: "final draft", close: "skip", ending: "nudged_skipped" },
  { input: "final draft", close: "send", ending: "nudged_sent" },
  { input: "check-in", close: "send", ending: "nudged_sent" },
  { input: "skipped draft", ending: "skipped" },
  { input: "owed with text", ending: "notice" },
  { input: "owed without text", ending: "notice" },
  { input: "owed without text", close: "send", ending: "rescued_sent" },
  { input: "outside triage draft", ending: "none" },
] as const)("settles send voice from the structure of the turn ($input, $ending)", (row) =>
  Effect.gen(function* () {
    const owed = row.input.startsWith("owed");
    const {
      bridge,
      orgId,
      wakeupId,
      runId,
      sql,
      complete,
      projectId,
      posted,
      fake,
      text: body,
    } = yield* setupSend({
      sendOnly: row.input === "check-in" ? true : "default",
      ...(owed ? { event: WAKE_KINDS["task.finished"].event! } : {}),
      ...(row.input === "check-in" ? { event: checkInEvent("checkin-morning") } : {}),
      ...(row.input === "outside triage draft" ? { event: outsideTriageEvent } : {}),
    });
    const reply = row.input === "check-in" ? `## Needs you\n\n${body}` : body;
    if (row.input !== "empty" && row.input !== "owed without text")
      fake.items = [text("draft", 1, reply, runId)];
    if (row.input === "skipped draft") yield* bridge.skip({ orgId, wakeupId });
    if (row.input === "check-in")
      fake.onFollowUp = posted.pipe(
        Effect.map((rows) => assert.deepStrictEqual(rows, [])),
        Effect.orDie,
      );
    if (row.input === "before a tool")
      fake.items = [...fake.items, tool("read", 2, "mcp__avalon__record_get", runId)];
    if ("close" in row)
      fake.onFollowUp =
        row.close === "skip"
          ? bridge.skip({ orgId, wakeupId }).pipe(Effect.orDie, Effect.asVoid)
          : (fake.onFollowUp ?? Effect.void).pipe(
              Effect.andThen(
                bridge.send({ orgId, wakeupId, text: reply, level: "now" }).pipe(
                  Effect.asVoid,
                  // A check-in's text goes back once for its page; with none, it goes as written.
                  Effect.catchIf(
                    (back) => row.input === "check-in" && back.reason === "page owed",
                    () => Effect.void,
                  ),
                ),
              ),
              Effect.orDie,
            );
    if (row.input === "failed") {
      yield* bridge.complete({ orgId, wakeupId, projectId, rootRunId: runId, rescue: false });
      const lane = Option.getOrThrow(yield* bridge.lane({ orgId, agentId, wakeupId }));
      yield* bridge.failed({ orgId, wakeupId, lane, outcome: "replied" });
    } else yield* complete;
    assert.strictEqual(yield* endingOf(sql, wakeupId), row.ending);
    assert.deepStrictEqual(
      (yield* posted).map((post) => post.body),
      row.input === "failed" || ("close" in row && row.close === "send")
        ? [reply]
        : row.ending === "notice"
          ? ["Ada finished this and sent no word on it."]
          : [],
    );
    assert.lengthOf(fake.prompts, ["none", "failed", "skipped"].includes(row.ending) ? 0 : 1);
    if (owed) assert.match(fake.prompts[0]!, /is waiting on this.*avalon_send\.$/);
    else if (row.input === "final draft")
      assert.match(fake.prompts[0]!, /what you just wrote reached no one/);
  }).pipe(Effect.provide(layer)),
);

it.effect.each(["mixed", "steered"] as const)(
  "text reaches the lane once a person is part of a check-in (%s)",
  (kind) =>
    Effect.gen(function* () {
      const {
        bridge,
        orgId,
        wakeupId,
        posted,
        sql,
        fake,
        runId,
        chatId,
        owner,
        chats,
        begin,
        complete,
        text: body,
      } = yield* setupSend({ sendOnly: "default", event: checkInEvent("checkin-afternoon") });
      const lane = () =>
        bridge.lane({ orgId, agentId, wakeupId }).pipe(Effect.map(Option.getOrThrow));
      const message = yield* chats.send(owner, {
        chatId,
        clientMessageId: "loading-slot-ask",
        body: "Is it booked?",
      });
      const eventId = AvalonEventId.make(`message:${message.messageId}:${agentId}`);
      yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json, received_at, queued_at, state, wakeup_id)
        VALUES (${eventId}, ${orgId}, ${agentId}, 'chat.message', 'P1',
          ${JSON.stringify({ chatId, messageId: message.messageId, provenance: message.author })}, 0, 0, 'claimed', ${wakeupId})`;
      yield* sql`UPDATE avalon_wakeups SET event_ids = json_insert(event_ids, '$[#]', ${eventId})
        WHERE org_id = ${orgId} AND wakeup_id = ${wakeupId}`;
      if (kind === "mixed") {
        yield* bridge.end({ orgId, agentId, wakeupId });
        yield* begin;
        fake.items = [text("reply", 1, body, runId)];
      } else {
        yield* bridge.steered(orgId, wakeupId, { n: 1, eventIds: [eventId] });
        fake.items = [
          text("before", 1, "Checking the gate.", runId),
          steered("steer", 2, wakeupId, runId),
          text("reply", 3, body, runId),
        ];
      }
      assert.strictEqual((yield* lane()).voice, "text");
      yield* complete;
      assert.deepStrictEqual(
        (yield* posted).map((post) => post.body),
        [body],
      );
      assert.strictEqual(yield* endingOf(sql, wakeupId), "text");
      assert.lengthOf(fake.prompts, 0);
      // Someone spoke in it: the turn answers them, and isn't judged on a page.
    }).pipe(Effect.provide(layer)),
);

it.effect.each([
  "its page first",
  "its page on the second go",
  "text again",
  "nothing back",
  "avalon_visual refused",
  "a file with it",
  "skipped after page owed",
  "its page's own words",
  "its page's own words twice",
] as const)(
  "a check-in told to post its page: text alone goes back once, then posts as written and Health counts it (%s)",
  (go) =>
    Effect.gen(function* () {
      const { bridge, orgId, wakeupId, complete, sql, posted, chatId, fake } = yield* setupSend({
        sendOnly: "default",
        event: checkInEvent("checkin-afternoon"),
      });
      const text = "Clients: Orbit Dental went quiet.\n\nWork: two reviews wait.";
      // As `AvalonChatService.visual` stages a turn's page for the reply it goes under.
      const page = sql`INSERT INTO avalon_turn_figures (org_id, figure_id, wakeup_id, agent_id, chat_id,
          kind, embed_json, client_message_id, attachment_id, created_at)
        VALUES (${orgId}, 'f_testpage02', ${wakeupId}, ${agentId}, ${chatId}, 'visual',
          ${JSON.stringify({ _tag: "visual", title: "Afternoon", attachmentId: "avalon-page-2", height: 360 })},
          ${`${STORED_ID.visual}page2`}, 'avalon-page-2', 0)`;
      const takeaway = "Orbit Dental went quiet; two reviews wait.";
      const send = (words: string) => bridge.send({ orgId, wakeupId, text: words, level: "now" });
      if (go === "its page first") {
        yield* page;
        yield* send(text);
      } else if (go === "avalon_visual refused") {
        yield* bridge.pageFailed(threadId);
        yield* send(text);
      } else if (go === "its page's own words" || go === "its page's own words twice") {
        yield* page;
        const repeated = "Orbit Dental went quiet on us after the third reminder.";
        const { sentences } = readAvalonVisualPage(`<b>3</b><p>${repeated}</p>`);
        yield* bridge.pageMade(threadId, sentences);
        assert.strictEqual((yield* Effect.flip(send(repeated))).reason, "page repeated");
        assert.deepStrictEqual(yield* posted, []);
        yield* send(go === "its page's own words" ? takeaway : repeated);
        yield* complete;
        assert.deepStrictEqual(
          (yield* posted).map((post) => post.body),
          [
            `\`\`\`avalon_visual Afternoon\nf_testpage02\n\`\`\`\n\n${go === "its page's own words" ? takeaway : repeated}`,
          ],
        );
        return;
      } else if (go === "a file with it") {
        // A post with a file is already made: it goes as it is, file and all.
        yield* bridge.send({
          orgId,
          wakeupId,
          text,
          level: "now",
          attachments: [
            {
              type: "file",
              id: "avalon-file-report-0001",
              name: "Afternoon report.pdf",
              mimeType: "application/pdf",
              sizeBytes: 2048,
            },
          ],
        });
      } else {
        const back = yield* Effect.flip(send(text));
        assert.strictEqual(back.reason, "page owed");
        assert.deepStrictEqual(yield* posted, []);
        if (go === "its page on the second go") {
          yield* page;
          yield* send(takeaway);
        }
        if (go === "text again") {
          yield* send(text);
          // No third go: the one message is sent.
          assert.strictEqual((yield* Effect.flip(send(takeaway))).reason, "already sent");
        }
        if (go === "skipped after page owed") {
          // Its kept text would be lost to a skip: refused, and the text still posts at the end.
          const skipped = yield* Effect.flip(bridge.skip({ orgId, wakeupId }));
          assert.strictEqual(skipped.reason, "page owed");
        }
      }
      yield* complete;
      const pageLine = "```avalon_visual Afternoon\nf_testpage02\n```";
      assert.deepStrictEqual(
        (yield* posted).map((post) => post.body),
        [
          go === "its page first"
            ? `${pageLine}\n\n${text}`
            : go === "its page on the second go"
              ? `${pageLine}\n\n${takeaway}`
              : text,
        ],
      );
      assert.lengthOf(fake.prompts, 0);
    }).pipe(Effect.provide(layer)),
);

it.effect.each([
  { given: "nothing", quiet: true },
  // The runner's gathered facts held something, or a restart lost its word that they didn't.
  { given: "gathered facts", quiet: false },
  { given: "a pulse fact", quiet: false },
  { given: "an earlier approval", quiet: false },
  { given: "a Space line", quiet: false },
  { given: "two lines", quiet: false },
  { given: "an evening", quiet: false },
  { given: "the week's figures", quiet: false },
])("a morning's one line goes without a page only when it had nothing to tell ($given)", (row) =>
  Effect.gen(function* () {
    const { bridge, orgId, owner, wakeupId, complete, sql, posted, chats, chatId, identity } =
      yield* setupSend({
        sendOnly: "default",
        opening: { quietMorning: row.given !== "gathered facts" },
        event: checkInEvent(
          row.given === "an evening" ? "checkin-evening" : "checkin-morning",
          row.given === "the week's figures" ? { figures: true } : {},
        ),
      });
    if (row.given === "a pulse fact")
      yield* sql`INSERT INTO avalon_pulse_told (org_id, person_id, fact_key, event_id, sig, told_at)
        SELECT org_id, 'owner', 'invoice:INV-7:overdue', event_id, 's', 0 FROM avalon_events
        WHERE org_id = ${orgId} AND wakeup_id = ${wakeupId}`;
    if (row.given === "a Space line") yield* lateInASpace(owner, ["Tripod"]);
    if (row.given === "an earlier approval") {
      const { widgetId } = yield* chats.ask(
        Option.getOrThrow(yield* identity.agentForWakeup({ orgId, wakeupId })),
        {
          chatId,
          clientMessageId: "earlier-card",
          question: "Send Harbour Foods the reminder?",
          options: [
            { label: "Send", kind: "yes" },
            { label: "Hold", kind: "no" },
          ],
        },
      );
      yield* sql`UPDATE avalon_messages SET created_at = '1969-12-31T00:00:00.000Z',
          posting_wakeup_id = 'an-earlier-wake'
        WHERE message_id = (SELECT message_id FROM avalon_widgets WHERE widget_id = ${widgetId})`;
      yield* sql`UPDATE avalon_waiting SET reason = 'approval' WHERE widget_id = ${widgetId}`;
    }
    const line = "Nothing needs you this morning.";
    const sent = bridge.send({
      orgId,
      wakeupId,
      text: row.given === "two lines" ? `${line}\nNothing is due.` : line,
      level: "quiet",
    });
    if (!row.quiet) {
      assert.strictEqual((yield* Effect.flip(sent)).reason, "page owed");
      return;
    }
    yield* sent;
    yield* complete;
    assert.deepStrictEqual(
      (yield* posted).map((post) => post.body),
      [line],
    );
    assert.deepStrictEqual(
      yield* sql`SELECT silent FROM avalon_messages WHERE org_id = ${orgId}
        AND posting_wakeup_id = ${wakeupId} AND kind = 'text'`,
      [{ silent: 1 }],
    );
  }).pipe(Effect.provide(layer)),
);

it.effect.each([true, false])(
  "Avalon's own line for a morning that wrote nothing rings only when it wasn't quiet (quiet %s)",
  (quiet) =>
    Effect.gen(function* () {
      const { orgId, wakeupId, complete, sql } = yield* setupSend({
        sendOnly: "default",
        opening: { quietMorning: quiet },
        event: checkInEvent("checkin-morning"),
      });
      yield* complete;
      assert.deepStrictEqual(
        yield* sql`SELECT silent FROM avalon_messages WHERE org_id = ${orgId}
          AND posting_wakeup_id = ${wakeupId} AND kind = 'text'`,
        [{ silent: quiet ? 1 : 0 }],
      );
    }).pipe(Effect.provide(layer)),
);

it.effect.each(["nothing more", "an answer"] as const)(
  "a check-in's kept text posts as when it was sent, and a message after it keeps its own answer (%s)",
  (after) =>
    Effect.gen(function* () {
      const { bridge, orgId, wakeupId, complete, sql, posted, fake, runId, chats, owner, chatId } =
        yield* setupSend({ sendOnly: "default", event: checkInEvent("checkin-afternoon") });
      const words = "Clients: Orbit Dental went quiet.\n\nWork: two reviews wait.";
      assert.strictEqual(
        (yield* Effect.flip(bridge.send({ orgId, wakeupId, text: words, level: "now" }))).reason,
        "page owed",
      );
      // The person writes while the run goes on; the agent says nothing more.
      const message = yield* chats.send(owner, {
        chatId,
        clientMessageId: "kept-text-ask",
        body: "Is it booked?",
      });
      const eventId = AvalonEventId.make(`message:${message.messageId}:${agentId}`);
      yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json, received_at, queued_at, state, wakeup_id)
      VALUES (${eventId}, ${orgId}, ${agentId}, 'chat.message', 'P1',
        ${JSON.stringify({ chatId, messageId: message.messageId, provenance: message.author })}, 0, 0, 'claimed', ${wakeupId})`;
      yield* sql`UPDATE avalon_wakeups SET event_ids = json_insert(event_ids, '$[#]', ${eventId})
      WHERE org_id = ${orgId} AND wakeup_id = ${wakeupId}`;
      yield* bridge.steered(orgId, wakeupId, { n: 1, eventIds: [eventId] });
      const answer = "Yes, the loading slot is booked for 11:00.";
      fake.items = [
        steered("steer", 2, wakeupId, runId),
        ...(after === "an answer" ? [text("answer", 3, answer, runId)] : []),
      ];
      yield* complete;
      // One message, as the check-in would have posted it then; the answer to the question after
      // it is its own, and only that answer marks the question answered.
      assert.deepStrictEqual(
        (yield* posted).map((post) => post.body),
        [
          "Clients: Orbit Dental went quiet.\n\nWork: two reviews wait.",
          ...(after === "an answer" ? [answer] : []),
        ],
      );
      const [asked] = yield* sql<{ repliedAt: number | null }>`SELECT replied_at AS "repliedAt"
      FROM avalon_events WHERE event_id = ${eventId}`;
      assert.strictEqual(asked?.repliedAt !== null, after === "an answer");
    }).pipe(Effect.provide(layer)),
);

it.effect("a turn a person typed is never sent back for a page", () =>
  Effect.gen(function* () {
    const { bridge, orgId, wakeupId, complete, posted, text } = yield* setupSend({
      sendOnly: "default",
      ask: "How did the afternoon go?",
    });
    yield* bridge.send({ orgId, wakeupId, text, level: "now" });
    yield* complete;
    assert.deepStrictEqual((yield* posted).map((post) => post.body).at(-1), text);
  }).pipe(Effect.provide(layer)),
);

it.effect.each([false, true])(
  "an accepted send still owns the wake-up after bridge recovery (later steer: %s)",
  (laterSteer) =>
    Effect.gen(function* () {
      const {
        bridge,
        orgId,
        wakeupId,
        begin,
        complete,
        posted,
        sql,
        fake,
        runId,
        text: body,
      } = yield* setupSend({ ask: "Is the loading slot booked?" });
      const request = { orgId, wakeupId, text: body, level: "now" } as const;
      const sent = yield* bridge.send(request);
      yield* bridge.end({ orgId, agentId, wakeupId });
      yield* begin;
      if (laterSteer) {
        assert.strictEqual(
          (yield* Effect.flip(bridge.send({ ...request, level: "quiet" }))).reason,
          "already sent",
        );
        assert.deepStrictEqual(yield* bridge.send(request), sent);
      }
      const reply = "There is another loading slot tomorrow.";
      fake.items = [
        text("final", 2, "The gate opens at 11:00.", runId),
        ...(laterSteer
          ? [steered("later", 3, wakeupId, runId), text("reply", 4, reply, runId)]
          : []),
      ];
      yield* complete;
      assert.deepStrictEqual(
        (yield* posted).map((post) => post.body),
        laterSteer ? [body, reply] : [body],
      );
      assert.strictEqual(yield* endingOf(sql, wakeupId), "sent");
      assert.lengthOf(fake.prompts, 0);
    }).pipe(Effect.provide(layer)),
);

it.effect.each(["group", "trigger", "answered question"] as const)(
  "an accepted skip holds across bridge recovery (%s)",
  (kind) =>
    Effect.gen(function* () {
      const turn = yield* setupSend(
        kind === "group"
          ? { lane: "own-group", ask: "I'll bring the samples at 4 then" }
          : kind === "trigger"
            ? {}
            : { ask: "Is the loading slot booked?" },
      );
      const { bridge, orgId, wakeupId, fake, runId, text: body } = turn;
      const key = { orgId, wakeupId };
      fake.items = [
        text("before", 1, body, runId),
        tool("skip", 2, "mcp__avalon__avalon_skip", runId),
        text("after", 3, "Skipped.", runId),
      ];
      yield* bridge.skip(key);
      assert.isFalse(yield* AvalonEventQueue.didVisibleWork(key));
      yield* bridge.end({ ...key, agentId });
      yield* turn.begin;
      assert.strictEqual(
        (yield* Effect.flip(bridge.send({ ...key, text: body, level: "now" }))).reason,
        "already skipped",
      );
      yield* turn.complete;
      assert.deepStrictEqual(
        (yield* turn.posted).map((post) => post.body),
        kind === "answered question" ? [body] : [],
      );
      assert.strictEqual(fake.rescues, 0);
    }).pipe(Effect.provide(layer)),
);

it.effect("a skip after a person's Stop is refused", () =>
  Effect.gen(function* () {
    const { bridge, orgId, wakeupId, sql } = yield* setupSend({});
    yield* sql`UPDATE avalon_events SET state = 'done', json = json_set(json, '$._personStopped', 1)
      WHERE wakeup_id = ${wakeupId}`;
    assert.strictEqual(
      (yield* Effect.flip(bridge.skip({ orgId, wakeupId }))).reason,
      "not running",
    );
  }).pipe(Effect.provide(layer)),
);

it.effect("a send waiting on the person's Stop fence posts nothing", () =>
  Effect.gen(function* () {
    const { bridge, orgId, wakeupId, posted, sql, text: body } = yield* setupSend({});
    const marked = yield* Deferred.make<void>();
    const started = yield* Deferred.make<void>();
    const stop = yield* sql
      .withTransaction(
        Effect.gen(function* () {
          yield* sql`UPDATE avalon_events SET state = 'done', json = json_set(json, '$._personStopped', 1)
          WHERE org_id = ${orgId} AND wakeup_id = ${wakeupId} AND state = 'claimed'`;
          yield* Deferred.succeed(marked, undefined);
          yield* Deferred.await(started);
        }),
      )
      .pipe(Effect.forkScoped);
    yield* Deferred.await(marked);
    const send = yield* Deferred.succeed(started, undefined).pipe(
      Effect.andThen(bridge.send({ orgId, wakeupId, text: body, level: "quiet" })),
      Effect.result,
      Effect.forkScoped,
    );
    yield* Fiber.join(stop);
    const outcome = yield* Fiber.join(send);
    assert.deepStrictEqual(yield* posted, []);
    assert.strictEqual(outcome._tag, "Failure");
  }).pipe(Effect.provide(layer)),
);

it.effect("an explicit send repeating an already posted message names the repeat", () =>
  Effect.gen(function* () {
    const { bridge, orgId, wakeupId, posted, services, chatId, text: body } = yield* setupSend({});
    const identity = Context.get(services, AvalonIdentity);
    const lead = Option.getOrThrow(yield* identity.agentForWakeup({ orgId, wakeupId }));
    yield* Context.get(services, AvalonLevelGate).post(lead, {
      chatId,
      clientMessageId: "tidewater-slot-update",
      intent: "evidence",
      body,
    });
    const refusal = yield* Effect.flip(bridge.send({ orgId, wakeupId, text: body, level: "now" }));
    assert.strictEqual(refusal.reason, "repeat");
    let prepareCalls = 0;
    const refusalWithFiles = yield* Effect.flip(
      bridge.send({
        orgId,
        wakeupId,
        text: body,
        level: "now",
        requestedFileIds: ["file-repeat-1"],
        prepareAttachments: () =>
          Effect.sync(() => {
            prepareCalls += 1;
            return { attachments: [], drop: () => Effect.void };
          }),
      }),
    );
    assert.strictEqual(refusalWithFiles.reason, "repeat");
    assert.strictEqual(prepareCalls, 0);
    assert.deepStrictEqual(
      (yield* posted).map((post) => post.body),
      [body],
    );
  }).pipe(Effect.provide(layer)),
);

it.effect.each(["quiet", "non-owner check-in", "no check-in"] as const)(
  "refuses an explicit send: %s",
  (reason) =>
    Effect.gen(function* () {
      const { bridge, orgId, wakeupId, posted, text } = yield* setupSend(
        reason === "quiet"
          ? { event: WAKE_KINDS["bills.read"].event! }
          : reason === "non-owner check-in"
            ? {
                lane: "own-group",
                event: () =>
                  Effect.succeed((base) => ({
                    ...base,
                    _tag: "pulse",
                    provenance: { _tag: "system" },
                    chatId: AvalonChatId.make("group"),
                    factKeys: ["task_late:W-1:due=0"],
                  })),
              }
            : {},
      );
      const send = bridge.send({
        orgId,
        wakeupId,
        text,
        level: reason.endsWith("check-in") ? "check_in" : "now",
      });
      assert.strictEqual((yield* Effect.flip(send)).reason, reason);
      assert.deepStrictEqual(yield* posted, []);
    }).pipe(Effect.provide(layer)),
);

const seedSendCheckIn = Effect.fn("test.seedSendCheckIn")(function* (
  orgId: PersonIdentity["orgId"],
  personId: PersonIdentity["personId"],
  chatId: AvalonChatId,
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO scheduled_tasks (task_id, title, prompt, enabled, schedule_json,
    project_id, workspace_strategy_json, model_selection_json, runtime_mode, interaction_mode,
    created_by, creation_source, created_at, updated_at, last_run_status, run_count, next_run_at)
    VALUES ('task-morning', 'Morning check-in', 'Check in', 1,
      '{"type":"fixed_time","timeOfDay":"09:00","weekdays":[1,2,3,4,5]}', 'project', '{}', '{}',
      'approval-required', 'plan', 'system', 'server', ${DateTime.formatIso(at)}, ${DateTime.formatIso(at)}, 'never', 0,
      '1970-01-02T09:00:00.000Z')`;
  yield* sql`INSERT INTO avalon_schedules (task_id, org_id, schedule_id, agent_id, chat_id,
    source_event, said_by, audience, content_sha256, inbox_thread_id, created_at, updated_at, check_in)
    VALUES ('task-morning', ${orgId}, 'checkin-morning', ${agentId}, ${chatId},
      'avalon-seed', ${personId}, 'owner_only', 'hash', 'inbox', 0, 0, 1)`;
});

it.effect.each([
  { kind: "trigger", level: "quiet", silent: 1 },
  { kind: "person", level: "quiet", silent: 0 },
  { kind: "person", level: "check_in", silent: 0 },
  { kind: "mixed person and pulse", level: "quiet", silent: 0 },
  { kind: "person after an update", level: "quiet", silent: 0 },
] as const)(
  "a send posts once at the turn's effective level ($kind, $level)",
  ({ kind, level, silent }) =>
    Effect.gen(function* () {
      const {
        bridge,
        orgId,
        wakeupId,
        sql,
        text: body,
        complete,
        owner,
        direct,
        fake,
        runId,
        posted,
      } = yield* setupSend({
        sendOnly: "default",
        ...(kind === "trigger" ? {} : { ask: "Is the loading slot booked?" }),
        ...(kind === "mixed person and pulse"
          ? {
              event: ({ owner, message }) =>
                Effect.gen(function* () {
                  const avalon = yield* Avalon.AvalonServer;
                  const services = Option.getOrThrow(avalon.services);
                  yield* Context.get(services, AvalonEventQueue.AvalonEventQueue).enqueue({
                    _tag: "pulse",
                    eventId: AvalonEventId.make("loading-slot-pulse"),
                    orgId: owner.orgId,
                    agentId,
                    receivedAt: yield* DateTime.now,
                    dedupeKey: null,
                    provenance: { _tag: "system" },
                    factKeys: ["task_late:W-1:due=0"],
                  });
                  return (base: WakeupEventBase): AvalonEvent => ({
                    ...base,
                    _tag: "chat.message",
                    provenance: message!.author,
                    chatId: message!.chatId,
                    messageId: message!.messageId,
                  });
                }).pipe(Effect.orDie),
            }
          : {}),
      });
      if (level === "check_in") yield* seedSendCheckIn(orgId, owner.personId, direct.chatId);
      const request = { orgId, wakeupId, text: `The log contains NO_REPLY. ${body}`, level };
      const update =
        kind === "person after an update"
          ? yield* bridge.send({ orgId, wakeupId, text: "Checking the slot.", level: "update" })
          : undefined;
      const updated = update !== undefined && "shown" in update ? [update.messageId] : [];
      assert.lengthOf(updated, kind === "person after an update" ? 1 : 0);
      const first = yield* bridge.send(request);
      assert.isTrue("sent" in first);
      assert.deepStrictEqual(
        yield* sql`SELECT silent, message_id AS id FROM avalon_messages
        WHERE source_wakeup_id = ${wakeupId} AND author_kind = 'agent' ORDER BY seq`,
        [
          ...updated.map((id) => ({ silent: 1, id })),
          { silent, id: "sent" in first ? first.messageId : null },
        ],
      );
      assert.deepStrictEqual(
        yield* sql`SELECT hold_id FROM avalon_held_posts WHERE org_id = ${orgId}`,
        [],
      );
      if (kind !== "trigger") {
        assert.deepStrictEqual(
          yield* sql`SELECT tag, replied_at IS NOT NULL AS answered FROM avalon_events
            WHERE wakeup_id = ${wakeupId} ORDER BY tag`,
          kind !== "mixed person and pulse"
            ? [{ tag: "chat.message", answered: 1 }]
            : [
                { tag: "chat.message", answered: 1 },
                { tag: "pulse", answered: 1 },
              ],
        );
      }
      assert.deepStrictEqual(yield* bridge.send(request), first);
      yield* bridge.skip({ orgId, wakeupId });
      fake.items = [
        tool("send", 1, "mcp__avalon__avalon_send", runId),
        text("final", 2, "The gate opens at 11:00.", runId),
      ];
      yield* complete;
      assert.deepStrictEqual(
        (yield* posted).map((post) => post.body),
        [...(updated.length > 0 ? ["Checking the slot."] : []), request.text],
      );
      assert.strictEqual(yield* endingOf(sql, wakeupId), "sent");
      assert.strictEqual(
        (yield* Effect.flip(bridge.send({ ...request, text: "Changed." }))).reason,
        "already sent",
      );
    }).pipe(Effect.provide(layer)),
);

const personWrites = Effect.fn("test.personWrites")(function* (
  turn: Effect.Success<ReturnType<typeof setupSend>>,
  body: string,
  id: string,
  who: PersonIdentity = turn.owner,
) {
  const { services, orgId, chatId, chats } = turn;
  const queue = Context.get(services, AvalonEventQueue.AvalonEventQueue);
  const msg = yield* chats.send(who, { chatId, body, clientMessageId: id });
  const eventId = AvalonEventId.make(id);
  yield* queue.enqueue({
    _tag: "chat.message",
    orgId,
    agentId,
    eventId,
    dedupeKey: eventId,
    receivedAt: DateTime.makeUnsafe(msg.createdAt),
    provenance: msg.author,
    chatId,
    messageId: msg.messageId,
  });
  return { queue, messageId: msg.messageId };
});
const claimCorrection = Effect.fn("test.claimCorrection")(function* (
  turn: Effect.Success<ReturnType<typeof setupSend>>,
) {
  const { orgId, wakeupId } = turn;
  const written = yield* personWrites(turn, "Actually, check May.", "may");
  const claimed = yield* written.queue.steer({ orgId, agentId, wakeupId, n: 1 });
  return { ...written, eventIds: claimed.map((event) => event.eventId) };
});

it.effect.each(["sent again", "forgotten", "forgotten once read", "dropped"] as const)(
  "a triggered send held for a person's words is never lost (%s)",
  (kind) =>
    Effect.gen(function* () {
      const turn = yield* setupSend({ sendOnly: "default" });
      const { bridge, orgId, wakeupId, fake, runId, text: body, complete, posted, sql } = turn;
      const request = { orgId, wakeupId, text: body, level: "now" } as const;
      const { eventIds } =
        kind === "forgotten once read"
          ? yield* claimCorrection(turn)
          : yield* personWrites(turn, "Actually, check May.", "may").pipe(
              Effect.as({ eventIds: [] }),
            );
      if (eventIds.length > 0) yield* bridge.steered(orgId, wakeupId, { n: 1, eventIds });
      const held = yield* Effect.flip(bridge.send(request));
      assert.include(held, { reason: "person wrote" });
      assert.include(held.message, 'Rhea: "Actually, check May."');
      assert.deepStrictEqual(yield* posted, []);
      if (kind === "sent again") {
        // Once a turn: words newer still don't hold it a second time.
        yield* personWrites(turn, "And June.", "june");
        yield* bridge.send(request);
      }
      if (eventIds.length > 0) fake.items = [steered("may", 2, wakeupId, runId)];
      fake.onFollowUp =
        kind === "dropped"
          ? bridge.skip({ orgId, wakeupId }).pipe(Effect.orDie, Effect.asVoid)
          : bridge.send(request).pipe(Effect.orDie, Effect.asVoid);
      yield* complete;
      assert.strictEqual(fake.rescues, kind === "sent again" ? 0 : 1);
      assert.deepStrictEqual(
        (yield* posted).map((row) => row.body),
        kind === "dropped" ? [] : [body],
      );
      assert.strictEqual(
        yield* endingOf(sql, wakeupId),
        {
          "sent again": "sent",
          forgotten: "nudged_sent",
          "forgotten once read": "rescued_sent",
          dropped: "nudged_skipped",
        }[kind],
      );
    }).pipe(Effect.provide(layer)),
);

it.effect.each(["read by the model", "shown by a chat read", "sent by a key", "older"] as const)(
  "a send isn't held for words the turn needn't be handed (%s)",
  (kind) =>
    Effect.gen(function* () {
      const turn = yield* setupSend({ sendOnly: "default" });
      const { bridge, orgId, wakeupId, fake, runId, text: body, posted, sql } = turn;
      if (kind === "read by the model") {
        const { eventIds } = yield* claimCorrection(turn);
        yield* bridge.steered(orgId, wakeupId, { n: 1, eventIds });
        fake.items = [steered("may", 2, wakeupId, runId)];
      } else {
        const { messageId } = yield* personWrites(turn, "Actually, check May.", "may");
        yield* TestClock.adjust("1 second");
        if (kind === "shown by a chat read")
          fake.items = [
            {
              ...tool("look", 1, "mcp__avalon__avalon_chat_read", runId, { chatId: turn.chatId }),
              startedAt: yield* DateTime.now,
            },
          ];
        if (kind === "sent by a key")
          yield* sql`UPDATE avalon_messages SET client_message_id = 'send:key:s:1' WHERE message_id = ${messageId}`;
        if (kind === "older")
          yield* sql`UPDATE avalon_events SET received_at = -1 WHERE event_id = 'may'`;
      }
      yield* bridge.send({ orgId, wakeupId, text: body, level: "now" });
      assert.deepStrictEqual(
        (yield* posted).map((row) => row.body),
        [body],
      );
    }).pipe(Effect.provide(layer)),
);

it.effect("a recovered routine owes an answer only after the stored correction is complete", () =>
  Effect.gen(function* () {
    const turn = yield* setupSend({});
    const { orgId, wakeupId, sql, runId } = turn;
    yield* claimCorrection(turn);
    const item = steered("may", 2, wakeupId, runId);
    const lane = laneFor({ orgId, agentId, wakeupId }).pipe(Effect.map(Option.getOrThrow));
    yield* sql`INSERT INTO orchestration_v2_projection_turn_items (
      turn_item_id, thread_id, run_id, ordinal, type, status, updated_at, payload_json)
      VALUES ('may', ${threadId}, ${runId}, 2, 'user_message', 'pending', ${DateTime.formatIso(item.updatedAt)}, ${JSON.stringify({ ...item, status: "pending" })})`;
    assert.strictEqual((yield* lane).mode, "notice");
    yield* sql`UPDATE orchestration_v2_projection_turn_items SET status = 'completed',
      payload_json = ${JSON.stringify(item)} WHERE turn_item_id = 'may'`;
    assert.strictEqual((yield* lane).mode, "reply");
  }).pipe(Effect.provide(layer)),
);

it.effect.each(["sent", "held", "skipped"] as const)(
  "a person writing after a %s reply waits for a fresh turn",
  (kind) =>
    Effect.gen(function* () {
      const turn = yield* setupSend(kind === "sent" ? { ask: "April?" } : {});
      const { bridge, orgId, wakeupId, owner, direct, text } = turn;
      if (kind === "held") yield* seedSendCheckIn(orgId, owner.personId, direct.chatId);
      if (kind === "skipped") yield* bridge.skip({ orgId, wakeupId });
      else
        yield* bridge.send({ orgId, wakeupId, text, level: kind === "sent" ? "now" : "check_in" });
      assert.deepStrictEqual((yield* claimCorrection(turn)).eventIds, []);
      assert.isFalse(yield* AvalonEventQueue.giveWay({ orgId, wakeupId }));
    }).pipe(Effect.provide(layer)),
);

it.effect.each([
  "send",
  "plain",
  "restart",
  "deleted",
  "later text",
  "later after skip",
  "later second skip",
  "aborted after action",
  "routine",
  "interrupted skip",
  "release",
] as const)("only a confirmed correction belongs to this answer (%s)", (kind) =>
  Effect.gen(function* () {
    const routine = kind === "routine" || kind === "interrupted skip" || kind === "release";
    const turn = yield* setupSend(routine ? {} : { ask: "April?" });
    const { bridge, orgId, wakeupId, sql, fake, runId } = turn;
    const key = { orgId, wakeupId };
    const { queue, eventIds, messageId } = yield* claimCorrection(turn);
    assert.deepStrictEqual(eventIds, ["may"]);
    if (kind === "release") {
      yield* queue.release({ ...key, eventIds, countAttempt: false, notBefore: 0 });
      assert.deepStrictEqual(
        yield* sql`SELECT json_array_length(event_ids) AS total FROM avalon_wakeups WHERE wakeup_id=${wakeupId}`,
        [{ total: 1 }],
      );
      return;
    }
    if (kind === "send" || kind === "routine" || kind === "aborted after action")
      yield* sql`INSERT INTO avalon_operations (org_id, op_id, at, operation, mark, actor_kind, actor_id, via, status)
          VALUES (${orgId}, 'operation', 1000, 'mail.send', 'write', 'agent', ${agentId}, ${`turn:${wakeupId}`}, 'ok')`;
    yield* bridge.steered(orgId, wakeupId, { n: 1, eventIds });
    if (kind === "aborted after action") {
      yield* sql`UPDATE avalon_wakeups SET aborted_at = 1500 WHERE wakeup_id = ${wakeupId}`;
      const result = yield* queue.finish({ ...key, status: "failed" });
      assert.strictEqual(result.stranded, 2);
      assert.deepStrictEqual(yield* sql`SELECT state FROM avalon_events WHERE event_id = 'may'`, [
        { state: "failed" },
      ]);
      return;
    }
    const april = text("april", 1, "April is 19.", runId);
    const skips = kind.endsWith("skip");
    if (kind === "routine" || skips)
      fake.items = [april, tool("skip", 2, "mcp__avalon__avalon_skip", runId)];
    if (routine || skips) yield* bridge.skip(key);
    else if (kind !== "plain") {
      const april = { ...key, text: "April is 19.", level: "now" } as const;
      // Held back once for the correction it hadn't read; the second try goes as written.
      assert.include(
        (yield* Effect.flip(bridge.send(april))).message,
        'Rhea: "Actually, check May."',
      );
      yield* bridge.send(april);
    }
    if (kind === "deleted")
      yield* turn.chats.deleteMessage(turn.owner, { chatId: turn.chatId, messageId });
    if (kind === "restart") {
      yield* bridge.end({ ...key, agentId });
      yield* turn.begin;
    }
    const answered = kind.startsWith("later");
    if (kind === "interrupted skip")
      yield* queue.finish({ ...key, status: "interrupted", retryInterruptedMessages: true });
    else {
      const correction = steered("correct", 3, wakeupId, runId);
      if (kind === "plain") fake.items = [april, { ...correction, status: "pending" }];
      if (answered)
        fake.items = [...fake.items, correction, text("answer", 4, "May is 42.", runId)];
      if (kind === "later second skip") {
        fake.items = [...fake.items, tool("close", 5, "mcp__avalon__avalon_skip", runId)];
        yield* bridge.skip(key);
        fake.items = [...fake.items, text("closing", 6, "I already answered May.", runId)];
      }
      yield* turn.complete;
      yield* queue.finish({ ...key, status: "completed" });
    }
    assert.deepStrictEqual(
      (yield* turn.posted).map((row) => row.body),
      routine ? [] : answered ? ["April is 19.", "May is 42."] : ["April is 19."],
    );
    assert.deepStrictEqual(
      yield* sql`SELECT state, replied_at IS NOT NULL AS replied, attempts
          FROM avalon_events WHERE event_id = 'may'`,
      [
        {
          state: kind === "deleted" ? "expired" : answered ? "done" : "queued",
          replied: answered ? 1 : 0,
          attempts: 0,
        },
      ],
    );
    assert.strictEqual(fake.rescues, 0);
  }).pipe(Effect.provide(layer)),
);

it.effect.each([false, true])(
  "a send suppresses held text before and after it, except a later steer (%s)",
  (steer) =>
    Effect.gen(function* () {
      const {
        bridge,
        orgId,
        wakeupId,
        text: sent,
        fake,
        runId,
        complete,
        posted,
        owner,
      } = yield* setupSend({ ask: "How is the loading slot?" });
      const before = text("before", 1, "The slot had been free.\n\nThe team checked it.", runId);
      yield* Queue.offer(fake.live, itemEvent(before));
      yield* bridge.send({ orgId, wakeupId, text: sent, level: "now" });
      fake.items = [
        before,
        tool("send", 2, "mcp__avalon__avalon_send", runId),
        text("after", 3, "The gate opens at 11:00.", runId),
        ...(steer
          ? [
              steered("steer", 4, wakeupId, runId),
              text("later", 5, "Pears are fine.\n\nWe have enough.", runId),
            ]
          : []),
      ];
      if (steer) yield* bridge.steered(owner.orgId, wakeupId, { n: 1, eventIds: [] });
      yield* complete;
      assert.deepStrictEqual(
        (yield* posted).map((row) => row.body),
        steer ? [sent, "Pears are fine.", "We have enough."] : [sent],
      );
    }).pipe(Effect.provide(layer)),
);

it.effect("an explicit check-in send waits in the same queue as a relay", () =>
  Effect.gen(function* () {
    const { bridge, owner, orgId, wakeupId, direct, sql, text, posted } = yield* setupSend({});
    yield* seedSendCheckIn(orgId, owner.personId, direct.chatId);
    const first = yield* bridge.send({ orgId, wakeupId, text, level: "check_in" });
    assert.isTrue("held" in first);
    if ("held" in first) assert.include(first.when, "Rhea's next check-in");
    assert.deepStrictEqual(yield* bridge.send({ orgId, wakeupId, text, level: "check_in" }), first);
    const holds = yield* leftOpen(orgId, owner.personId, { chatId: direct.chatId, shared: false });
    assert.lengthOf(holds, 1);
    assert.deepStrictEqual(
      yield* sql`SELECT body, deliver_at AS "deliverAt" FROM avalon_held_posts WHERE hold_id = ${holds[0]!}`,
      [{ body: text, deliverAt: Date.parse("1970-01-03T09:00:00.000Z") }],
    );
    assert.deepStrictEqual(yield* posted, []);
    // Held is answered: a restart that loses the run must not requeue it for a second hold.
    assert.deepStrictEqual(
      yield* sql`SELECT COUNT(*) AS count FROM avalon_events
        WHERE wakeup_id = ${wakeupId} AND replied_at IS NOT NULL`,
      [{ count: 1 }],
    );
  }).pipe(Effect.provide(layer)),
);

it.effect.each([true, false])(
  "a routine GitHub turn's quiet line waits for a check-in that reaches the owner (one on: %s)",
  (checkInOn) =>
    Effect.gen(function* () {
      const { bridge, owner, orgId, wakeupId, direct, text, posted } = yield* setupSend({
        event: () =>
          Effect.succeed((base: WakeupEventBase): AvalonEvent => ({
            ...base,
            _tag: "github",
            provenance: { _tag: "system" },
            deliveryId: "delivery-1",
            eventName: "issue_comment",
            repo: "acme/site",
            summary: "A comment on an issue.",
          })),
      });
      if (checkInOn) yield* seedSendCheckIn(orgId, owner.personId, direct.chatId);
      const sent = yield* bridge.send({ orgId, wakeupId, text, level: "quiet" });
      assert.strictEqual("held" in sent, checkInOn);
      assert.lengthOf(
        yield* leftOpen(orgId, owner.personId, { chatId: direct.chatId, shared: false }),
        checkInOn ? 1 : 0,
      );
      assert.lengthOf(yield* posted, checkInOn ? 0 : 1);
    }).pipe(Effect.provide(layer)),
);

it.effect.each([
  { mode: null, level: "quiet", checkInOn: false, reaches: false },
  { mode: null, level: "check_in", checkInOn: true, reaches: false },
  { mode: "github_only", level: "quiet", checkInOn: true, reaches: false },
  { mode: "github_only", level: "now", checkInOn: false, reaches: true },
  { mode: "github_only", level: "now", checkInOn: true, reaches: true, quietHours: true },
  { mode: "check_in", level: "quiet", checkInOn: false, reaches: true },
] as const)(
  "a github_only repo's routine turn reaches the owner only at level now ($mode, $level, check-in: $checkInOn)",
  ({ mode, level, checkInOn, reaches, ...options }) =>
    Effect.gen(function* () {
      const { bridge, owner, orgId, wakeupId, direct, sql, text, posted } = yield* setupSend({
        event: () =>
          Effect.succeed((base: WakeupEventBase): AvalonEvent => ({
            ...base,
            _tag: "github",
            provenance: { _tag: "system" },
            deliveryId: "poll:call:acme/site#3",
            eventName: "issue_comment",
            repo: "Acme/Site",
            summary: "/avalon on acme/site#3",
            trigger: {
              key: "call:acme/site#3",
              kind: "call",
              item: "issue",
              number: 3,
              url: "https://github.com/acme/site/issues/3",
              title: "Broken footer",
              author: "rhea-gh",
              association: "OWNER",
              inside: true,
              text: "/avalon fix the footer",
            },
          })),
      });
      if ("quietHours" in options) {
        yield* sql`UPDATE avalon_people SET quiet_hours_json='{"from":"22:00","to":"08:00"}'
          WHERE org_id=${orgId} AND person_id=${owner.personId}`;
        assert.strictEqual(yield* personHoldNow(orgId, owner.personId), "quiet");
      }
      if (mode !== null)
        yield* sql`INSERT INTO avalon_github_repo_prefs (org_id, repo, watched, mentions, notify_mode, updated_at)
          VALUES (${orgId}, 'acme/site', 1, 0, ${mode}, 0)`;
      if (checkInOn) yield* seedSendCheckIn(orgId, owner.personId, direct.chatId);
      const sent = yield* bridge
        .send({ orgId, wakeupId, text, level })
        .pipe(Effect.flip, Effect.option);
      assert.strictEqual(
        Option.match(sent, { onNone: () => undefined, onSome: (error) => error.reason }),
        reaches ? undefined : "github only",
      );
      assert.lengthOf(yield* posted, reaches ? 1 : 0);
      assert.lengthOf(
        yield* leftOpen(orgId, owner.personId, { chatId: direct.chatId, shared: false }),
        0,
      );
      // Refused, the turn can still end cleanly.
      if (!reaches) assert.isString(yield* bridge.skip({ orgId, wakeupId }));
    }).pipe(Effect.provide(layer)),
);

it.effect.each([false, true])(
  "GitHub sends to owners only, including after a teammate joins (joined: %s)",
  (joined) =>
    Effect.gen(function* () {
      const { bridge, owner, orgId, wakeupId, direct, sql, text } = yield* setupSend({
        event: () =>
          Effect.succeed((base: WakeupEventBase): AvalonEvent => ({
            ...base,
            _tag: "github",
            provenance: { _tag: "system" },
            deliveryId: "delivery-1",
            eventName: "issue_comment",
            repo: "acme/site",
            summary: "An issue comment.",
          })),
      });
      const target = AvalonChatId.make("github-group");
      const at = "1970-01-01T00:00:00.000Z";
      yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, last_seq, created_at)
      VALUES (${target}, ${orgId}, 'team_group', 0, ${at})`;
      yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, agent_id, role, joined_at)
      VALUES ('gh-owner', ${orgId}, ${target}, 'person', ${owner.personId}, NULL, 'owner', ${at}),
             ('gh-lead', ${orgId}, ${target}, 'agent', NULL, ${agentId}, 'member', ${at})`;
      const prefs = { orgId, repo: "acme/site", notifyMode: "chat", notifyChatId: target } as const;
      yield* setRepo(prefs, 0);
      assert.strictEqual((yield* repoRouting(orgId, prefs.repo)).notifyChatId, target);
      if (joined) {
        yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at)
        VALUES ('mate', ${orgId}, 'mate', 'Mate', ${at})`;
        yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
        VALUES ('gh-mate', ${orgId}, ${target}, 'person', 'mate', 'member', ${at})`;
        assert.include(yield* repoRouting(orgId, prefs.repo), {
          notifyMode: "check_in",
          notifyChatId: null,
        });
        assert.include(yield* Effect.flip(setRepo(prefs, 1)), { reason: "not_allowed" });
        assert.include(
          yield* Effect.flip(setRepo({ orgId, repo: prefs.repo, notifyMode: "chat" }, 2)),
          { reason: "not_allowed" },
        );
      }
      // The person's screen says what happens, not only what was saved.
      yield* sql`UPDATE avalon_chats SET title = 'Shipping' WHERE chat_id = ${target}`;
      const stored = { ...prefs, watched: true, fork: false, mentions: false };
      const seen = yield* withRepoChoices(orgId, owner.personId, [stored]);
      assert.strictEqual(seen.repos[0]?.notifyMode, joined ? "check_in" : "chat");
      assert.deepStrictEqual(
        seen.choices.chats.map((chat) => chat.title),
        joined ? [] : ["Shipping"],
      );
      assert.include(yield* Effect.flip(setRepo({ ...prefs, agentId: "nobody" }, 3)), {
        reason: "not_found",
      });
      yield* bridge.send({ orgId, wakeupId, text, level: "now" });
      assert.deepStrictEqual(
        yield* sql`SELECT chat_id FROM avalon_messages WHERE org_id = ${orgId} AND body = ${text}`,
        [{ chat_id: joined ? direct.chatId : target }],
      );
    }).pipe(Effect.provide(layer)),
);

it.effect("a check-in send in a turn private to someone posts quietly, never held", () =>
  Effect.gen(function* () {
    const { bridge, owner, orgId, wakeupId, direct, sql, text, posted } = yield* setupSend({});
    yield* seedSendCheckIn(orgId, owner.personId, direct.chatId);
    yield* sql`INSERT INTO avalon_private_turns (org_id, wakeup_id, person_id, marked_at)
      VALUES (${orgId}, ${wakeupId}, ${owner.personId}, 0)`;
    const sent = yield* bridge.send({ orgId, wakeupId, text, level: "check_in" });
    assert.isFalse("held" in sent);
    assert.lengthOf(
      yield* leftOpen(orgId, owner.personId, { chatId: direct.chatId, shared: false }),
      0,
    );
    assert.deepStrictEqual(
      (yield* posted).map((row) => row.body),
      [text],
    );
  }).pipe(Effect.provide(layer)),
);

it.effect.each(["send", "split", "fallback"] as const)(
  "a due reminder rings even when held was requested, and attaches its card (%s)",
  (delivery) =>
    Effect.gen(function* () {
      const {
        bridge,
        orgId,
        wakeupId,
        services,
        sql,
        chatId,
        text: body,
        fake,
        runId,
        complete,
      } = yield* setupSend({
        event: WAKE_KINDS["deferral.due"].event!,
        sendOnly: "default",
      });
      const [event] = yield* sql<{
        id: AvalonEventId;
      }>`SELECT event_id AS id FROM avalon_events WHERE wakeup_id = ${wakeupId}`;
      const deliveryLayer = LeadDelivery.layer.pipe(
        Layer.provide(Layer.succeedContext(services)),
        Layer.provide(Layer.succeed(Scheduler.Scheduler, { register: () => Effect.void })),
      );
      const deliveries = Context.get(
        yield* Layer.build(deliveryLayer),
        LeadDelivery.AvalonLeadDelivery,
      );
      const widgetId = AvalonWidgetId.make("loading-slot-reminder");
      yield* deliveries.track({
        orgId,
        eventId: event!.id,
        kind: "reminder",
        agentId,
        chatId,
        widget: {
          widgetId,
          type: "avalon_reminder",
          state: {
            itemId: "item-1",
            title: "Book the loading slot",
            dueAt: DateTime.formatIso(at),
            status: "due",
          },
        },
        fallbackBody: "The loading-slot reminder is due.",
        deadlineAt: 600_000,
      });
      const split = delivery === "split";
      if (delivery !== "fallback") {
        const sent = yield* bridge.send({
          orgId,
          wakeupId,
          text: split ? `${body}\n\nWe have a driver.\n\nThey leave at noon.` : body,
          level: "check_in",
        });
        assert.isTrue("sent" in sent);
        fake.items = [text("final", 2, "The gate opens at 11:00.", runId)];
      }
      yield* complete;
      assert.strictEqual(yield* endingOf(sql, wakeupId), delivery === "fallback" ? "none" : "sent");
      assert.lengthOf(fake.prompts, 0);
      const now = yield* Clock.currentTimeMillis;
      yield* sql`UPDATE avalon_wakeups SET status = 'completed', ended_at = ${now} WHERE wakeup_id = ${wakeupId}`;
      yield* sql`UPDATE avalon_events SET state = 'done' WHERE wakeup_id = ${wakeupId}`;
      yield* deliveries.settle(orgId);
      assert.deepStrictEqual(
        yield* sql`SELECT m.silent, m.client_message_id AS key, m.body FROM avalon_messages m JOIN avalon_widgets w
        ON m.org_id = w.org_id AND m.message_id = w.message_id WHERE w.org_id = ${orgId} AND w.widget_id = ${widgetId}
        ORDER BY m.seq`,
        delivery === "fallback"
          ? [{ silent: 0, key: null, body: "The loading-slot reminder is due." }]
          : [
              {
                silent: split ? 1 : 0,
                key: `send:${STORED_ID.send}${wakeupId}${split ? "~b3" : ""}`,
                body: split ? "They leave at noon." : body,
              },
            ],
      );
    }).pipe(Effect.provide(layer)),
);

it.effect("a morning send makes the page, tells only named facts, and leaves text voice on", () =>
  Effect.gen(function* () {
    const keys = [1, 2].map((n) => `space_wait:kit:loans:${n}:waits:due=1969-12-18`);
    const { bridge, owner, orgId, wakeupId, chatId, sql, fake, runId, complete } = yield* setupSend(
      {
        event: checkInEvent("checkin-morning", { factKeys: keys }),
      },
    );
    // The second was given back since, so nothing says it and it isn't told.
    yield* lateInASpace(owner, ["Loading slot"]);
    for (const key of keys)
      yield* sql`INSERT INTO avalon_pulse_told (org_id, person_id, event_id, fact_key, sig, told_at)
        SELECT ${orgId}, ${owner.personId}, event_id, ${key}, 'late', 0
        FROM avalon_events WHERE wakeup_id = ${wakeupId}`;
    const lane = Option.getOrThrow(yield* bridge.lane({ orgId, agentId, wakeupId }));
    assert.strictEqual(lane.voice, "text");
    const sent = yield* bridge.send({
      orgId,
      wakeupId,
      level: "now",
      text: "## Needs you\n\nLoading slot is overdue.",
    });
    fake.items = [text("final", 2, "## Coming up\n\nA call at 11:00.", runId)];
    yield* complete;
    assert.deepStrictEqual(
      yield* sql`SELECT body, source_wakeup_id AS wakeup FROM avalon_messages
        WHERE chat_id = ${chatId} AND author_kind = 'agent' ORDER BY seq`,
      [{ body: "## Needs you\n\nLoading slot is overdue.", wakeup: wakeupId }],
    );
    assert.isTrue("sent" in sent);
    assert.deepStrictEqual(
      yield* sql`SELECT fact_key AS key FROM avalon_pulse_told WHERE org_id = ${orgId}
        AND fact_key IN ${sql.in(keys)} ORDER BY fact_key`,
      [{ key: keys[0] }],
    );
  }).pipe(Effect.provide(layer)),
);

const failureAsk = "Has Tidewater Freight paid the deposit?";
const failureReply = "Tidewater Freight paid the deposit on Tuesday.";

const expectWithheldNotice = Effect.fn("test.expectWithheldNotice")(function* (
  turn: Effect.Success<ReturnType<typeof setup>>,
  prefix: typeof STORED_ID.noReply | typeof STORED_ID.notPosted,
  body: string,
) {
  const { sql, owner, chatId, wakeupId } = turn;
  assert.deepStrictEqual(
    yield* sql<{ id: string; body: string }>`SELECT message_id AS id, body FROM avalon_messages
      WHERE org_id = ${owner.orgId} AND chat_id = ${chatId} AND author_kind = 'system'
      ORDER BY seq`,
    [{ id: `${prefix}${wakeupId}`, body }],
  );
});

it.effect(
  "a reply that can't be posted says why, and offers Retry only where sending again helps",
  () =>
    Effect.gen(function* () {
      const turn = yield* setup({ ask: failureAsk, leadName: "Finance" });
      const { fake, runId, complete, sql, owner, wakeupId } = turn;
      yield* sql`UPDATE avalon_agents SET retired_at = ${DateTime.formatIso(at)}
      WHERE org_id = ${owner.orgId} AND agent_id = ${agentId}`;
      yield* sql`UPDATE avalon_wakeups SET status = 'failed'
      WHERE org_id = ${owner.orgId} AND wakeup_id = ${wakeupId}`;
      fake.items = [text("a", 1, failureReply, runId)];
      yield* complete;
      yield* expectWithheldNotice(
        turn,
        STORED_ID.notPosted,
        "Finance's reply couldn't be posted: Finance has been retired, so nothing more will come from it here.",
      );
    }).pipe(Effect.provide(layer)),
);

it.effect("an ended lead thread tells the chat to send the message again", () =>
  Effect.gen(function* () {
    const turn = yield* setup({ ask: failureAsk, leadName: "Finance" });
    const { fake, runId, complete, sql, owner } = turn;
    yield* sql`UPDATE avalon_agent_threads SET ended_at = ${DateTime.formatIso(at)}
      WHERE org_id = ${owner.orgId} AND agent_id = ${agentId} AND thread_id = ${threadId}`;
    fake.items = [text("a", 1, failureReply, runId)];
    yield* complete;
    yield* expectWithheldNotice(
      turn,
      STORED_ID.noReply,
      "Finance's reply couldn't be posted: Finance was stopped before it finished. Send your message again.",
    );
  }).pipe(Effect.provide(layer)),
);

it.effect("a lead removed from a chat tells the chat to add Finance back", () =>
  Effect.gen(function* () {
    const turn = yield* setup({ ask: failureAsk, leadName: "Finance", lane: "own-group" });
    const { fake, runId, complete, sql, owner, chatId } = turn;
    yield* sql`UPDATE avalon_chat_members SET left_at = ${DateTime.formatIso(at)}
      WHERE org_id = ${owner.orgId} AND chat_id = ${chatId} AND agent_id = ${agentId}`;
    fake.items = [text("a", 1, failureReply, runId)];
    yield* complete;
    yield* expectWithheldNotice(
      turn,
      STORED_ID.notPosted,
      "Finance's reply couldn't be posted: Finance is no longer in this chat. Add Finance back to ask here.",
    );
  }).pipe(Effect.provide(layer)),
);

it.effect("a reply deleted while Finance writes gets a notice without Retry", () =>
  Effect.gen(function* () {
    let deleteReply = Effect.void;
    const turn = yield* setup({
      ask: failureAsk,
      leadName: "Finance",
      beforeExtend: Effect.suspend(() => deleteReply),
    });
    const { fake, runId, complete, sql, owner, chatId, wakeupId, identity, chats } = turn;
    const lead = Option.getOrThrow(
      yield* identity.agentForWakeup({ orgId: owner.orgId, wakeupId }),
    );
    const card = yield* chats.ask(lead, {
      chatId,
      clientMessageId: "deposit-card",
      question: "Where should I file the receipt?",
      options: [{ label: "Finance" }, { label: "Dispatch" }],
    });
    deleteReply = sql`UPDATE avalon_messages SET status = 'deleted'
      WHERE org_id = ${owner.orgId} AND chat_id = ${chatId}
        AND source_wakeup_id = ${wakeupId} AND widget_id = ${card.widgetId}
      RETURNING message_id`.pipe(
      Effect.map((rows) => assert.strictEqual(rows.length, 1)),
      Effect.asVoid,
      Effect.orDie,
    );
    fake.items = [text("a", 1, failureReply, runId)];
    yield* complete;
    yield* expectWithheldNotice(
      turn,
      STORED_ID.notPosted,
      "Finance's reply couldn't be posted: someone deleted it while Finance was still writing.",
    );
  }).pipe(Effect.provide(layer)),
);

it.effect("a rejected database write tells the chat to send the message again", () =>
  Effect.gen(function* () {
    const turn = yield* setup({ ask: failureAsk, leadName: "Finance" });
    const { fake, runId, complete, sql } = turn;
    yield* sql`CREATE TRIGGER refuse_agent_reply BEFORE INSERT ON avalon_messages
      WHEN NEW.author_kind = 'agent'
      BEGIN SELECT RAISE(ABORT, 'test write failure'); END`;
    fake.items = [text("a", 1, failureReply, runId)];
    yield* complete;
    yield* expectWithheldNotice(
      turn,
      STORED_ID.noReply,
      "Finance's reply couldn't be posted: Avalon Flow couldn't save it just now. Send your message again.",
    );
  }).pipe(Effect.provide(layer)),
);

it.effect.each(["retry", "replacement", "restart", "later question", "later replacement"] as const)(
  "a refused send is explained unless its own question gets an answer (%s)",
  (mode) =>
    Effect.gen(function* () {
      const turn = yield* setupSend({ ask: failureAsk, leadName: "Finance" });
      const { bridge, orgId, wakeupId, complete, sql, fake, runId, posted } = turn;
      const key = { orgId, wakeupId };
      const later = mode.startsWith("later");
      if (later) {
        const { eventIds } = yield* claimCorrection(turn);
        yield* bridge.steered(orgId, wakeupId, { n: 1, eventIds });
        const april = {
          ...text("april", 1, "April is 19.", runId),
          phase: "final_answer" as const,
        };
        fake.items = [april, steered("may", 2, wakeupId, runId)];
      }
      yield* sql`CREATE TRIGGER refuse_agent_send BEFORE INSERT ON avalon_messages
        WHEN NEW.author_kind = 'agent' BEGIN SELECT RAISE(ABORT, 'test send failure'); END`;
      const send = bridge.send({ ...key, text: failureReply, level: "now" });
      assert.strictEqual((yield* Effect.flip(send)).reason, "not posted");
      yield* sql`DROP TRIGGER refuse_agent_send`;
      if (mode === "restart" || mode === "later question") {
        yield* bridge.end({ ...key, agentId });
        yield* turn.begin;
      }
      if (mode === "retry") yield* send;
      if (mode.endsWith("replacement"))
        fake.items = [...fake.items, text("answer", 3, failureReply, runId)];
      yield* complete;
      assert.strictEqual(fake.rescues, 0);
      assert.deepStrictEqual(
        (yield* posted).map((row) => row.body),
        [
          ...(later ? ["April is 19."] : []),
          mode === "later question" || mode === "restart"
            ? "Finance's reply couldn't be posted: Avalon Flow couldn't save it just now. Send your message again."
            : failureReply,
        ],
      );
    }).pipe(Effect.provide(layer)),
);

it.effect("a floor that already gave another agent a turn gets a notice without Retry", () =>
  Effect.gen(function* () {
    const turn = yield* setup({ ask: failureAsk, leadName: "Finance", lane: "own-group" });
    const { fake, runId, complete, sql, owner, chatId, message, identity, chats } = turn;
    const dispatchId = AvalonAgentId.make("dispatch");
    const dispatchThread = ThreadId.make("dispatch-thread");
    const dispatchWakeup = AvalonWakeupId.make("dispatch-wakeup");
    yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
      VALUES (${dispatchId}, ${owner.orgId}, 'Dispatch', 'lead', ${owner.personId}, ${DateTime.formatIso(at)})`;
    yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, agent_id, role, joined_at)
      VALUES ('group-dispatch', ${owner.orgId}, ${chatId}, 'agent', ${dispatchId}, 'member', ${DateTime.formatIso(at)})`;
    yield* identity.registerAgentThread({
      orgId: owner.orgId,
      agentId: dispatchId,
      threadId: dispatchThread,
    });
    const dispatchDirect = yield* chats.createDirect(owner, {
      orgId: owner.orgId,
      agentId: dispatchId,
    });
    yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level, level_since, models_json, worker_projects_json, owner_chat_id)
      VALUES (${dispatchId}, ${owner.orgId}, 'Dispatch', 'L1', 0, '{}', '[]', ${dispatchDirect.chatId})`;
    yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, thread_id, model, started_at, status, event_ids, audience)
      VALUES (${dispatchWakeup}, ${owner.orgId}, ${dispatchId}, ${dispatchThread}, 'test', 0, 'running', '[]', 'owner_only')`;
    yield* sql`UPDATE avalon_floor_grants SET agent_id = ${dispatchId}
      WHERE org_id = ${owner.orgId} AND chat_id = ${chatId} AND agent_id = ${agentId}`;
    yield* sql`UPDATE avalon_floor_runs SET mention_queue = ${JSON.stringify([dispatchId])}
      WHERE org_id = ${owner.orgId} AND chat_id = ${chatId} AND opened_by = ${message!.messageId}`;
    yield* chats.send(
      Option.getOrThrow(
        yield* identity.agentForWakeup({ orgId: owner.orgId, wakeupId: dispatchWakeup }),
      ),
      {
        chatId,
        body: "The deposit cleared this morning.",
        clientMessageId: "dispatch-answer",
        intent: "answer",
      },
    );
    fake.items = [text("a", 1, failureReply, runId)];
    yield* complete;
    yield* expectWithheldNotice(
      turn,
      STORED_ID.notPosted,
      "Finance's reply couldn't be posted: another agent had already answered here.",
    );
  }).pipe(Effect.provide(layer)),
);

it.effect("a deleted chat keeps the failure warning and receives no attempted notice", () =>
  Effect.gen(function* () {
    let notices = 0;
    const logs: unknown[] = [];
    const { fake, runId, complete, sql, owner, chatId } = yield* setup({
      ask: failureAsk,
      leadName: "Finance",
      lane: "own-group",
      onNotice: () => notices++,
    });
    yield* sql.withTransaction(
      Effect.gen(function* () {
        yield* sql`DELETE FROM avalon_floor_grants WHERE org_id = ${owner.orgId} AND chat_id = ${chatId}`;
        yield* sql`DELETE FROM avalon_floor_runs WHERE org_id = ${owner.orgId} AND chat_id = ${chatId}`;
        yield* sql`DELETE FROM avalon_messages WHERE org_id = ${owner.orgId} AND chat_id = ${chatId}`;
        yield* sql`DELETE FROM avalon_read_state WHERE org_id = ${owner.orgId} AND chat_id = ${chatId}`;
        yield* sql`DELETE FROM avalon_chat_members WHERE org_id = ${owner.orgId} AND chat_id = ${chatId}`;
        yield* sql`DELETE FROM avalon_chats WHERE org_id = ${owner.orgId} AND chat_id = ${chatId}`;
      }),
    );
    fake.items = [text("a", 1, failureReply, runId)];
    yield* complete.pipe(
      Effect.provide(Logger.layer([Logger.make((entry) => logs.push(entry.message))])),
    );
    assert.deepStrictEqual(
      {
        notices,
        failures: logs.filter(
          (message) => Array.isArray(message) && message[0] === "Avalon reply completion failed",
        ).length,
      },
      { notices: 0, failures: 1 },
    );
  }).pipe(Effect.provide(layer)),
);

it.effect("NUL is removed from both the first and later parts of a reply", () =>
  Effect.gen(function* () {
    const { fake, runId, complete, posted } = yield* setup({ ask: failureAsk });
    fake.items = [
      text("a", 1, "Tidewater Freight paid the de\u0000posit on Tuesday.", runId),
      text("b", 2, "The total was 420 eu\u0000ros.", runId),
    ];
    yield* complete;
    assert.deepStrictEqual(
      (yield* posted).map(({ body, authorKind }) => ({ body, authorKind })),
      [
        { body: failureReply, authorKind: "agent" },
        { body: "The total was 420 euros.", authorKind: "agent" },
      ],
    );
  }).pipe(Effect.provide(layer)),
);

it.effect("an unknown refusal shows Retry and logs the rejecting error once", () =>
  Effect.gen(function* () {
    const logs: unknown[] = [];
    const turn = yield* setup({
      ask: failureAsk,
      leadName: "Finance",
      postError: new AvalonChatError({ reason: "invalid_state", message: "Invalid chat input." }),
    });
    const { fake, runId, complete, owner, wakeupId, chatId } = turn;
    fake.items = [
      text("a", 1, failureReply, runId),
      text("b", 2, "The total was 420 euros.", runId),
    ];
    yield* complete.pipe(
      Effect.andThen(complete),
      Effect.provide(
        Logger.layer([
          Logger.make((entry) => {
            if (entry.logLevel === "Warn") logs.push(entry.message);
          }),
        ]),
      ),
    );
    yield* expectWithheldNotice(
      turn,
      STORED_ID.noReply,
      "Finance's reply couldn't be posted: Avalon Flow couldn't post it for a reason it didn't expect, and logged why. Ask again, and if this line comes back, tell whoever looks after Avalon Flow.",
    );
    assert.deepStrictEqual(
      logs.filter(
        (message) =>
          Array.isArray(message) && message[0] === "Avalon reply withheld for an unknown reason",
      ),
      [
        [
          "Avalon reply withheld for an unknown reason",
          {
            orgId: owner.orgId,
            agentId,
            wakeupId,
            chatId,
            mode: "reply",
            reason: "invalid_state",
            message: "Invalid chat input.",
          },
        ],
      ],
    );
  }).pipe(Effect.provide(layer)),
);

describe("T3's secret request in a company chat", () => {
  const secretItem = (
    runId: RunId,
    secretStatus: "pending" | "saved" | "cancelled",
  ): OrchestrationV2TurnItem => ({
    ...base("secret-1", 2, runId),
    status: secretStatus === "pending" ? "waiting" : "completed",
    type: "secret_request",
    label: "GST portal password",
    reason: "To file this month's return.",
    secretStatus,
  });
  const cardOf = (sql: SqlClient.SqlClient) =>
    sql<{ type: string; awaiting: string; closed: string | null; state: string; body: string }>`
      SELECT w.type, w.awaiting_json AS awaiting, w.closed_at AS closed, w.state_json AS state,
        m.body FROM avalon_widgets w JOIN avalon_messages m ON m.message_id = w.message_id
      WHERE w.type = 'secret_request'`;
  const settled = (hub: AvalonChatHub["Service"], closed: boolean) =>
    Effect.gen(function* () {
      const all = yield* hub.subscribeAll;
      return yield* all.pipe(
        Stream.filter(
          (event) =>
            event.type === "widget.updated" &&
            event.widget.type === "secret_request" &&
            (event.widget.closedAt !== null) === closed,
        ),
        Stream.take(1),
        Stream.runDrain,
        Effect.forkScoped,
      );
    });

  it.effect(
    "a turn waiting on the owner's secret says it waits for them, never that it stalled",
    () =>
      Effect.gen(function* () {
        const { fake, runId, services, chatId, wakeupId, owner } = yield* setup({
          ask: "File the GST return.",
        });
        fake.items = [text("a", 3, "Filed.", runId)];
        const presence = Context.get(services, AvalonPresence);
        const line = () =>
          presence.lines(owner.orgId, chatId).find((row) => row.wakeupId === wakeupId);
        const opened = yield* settled(Context.get(services, AvalonChatHub), false);
        yield* Queue.offer(fake.live, itemEvent(secretItem(runId, "pending")));
        yield* Fiber.join(opened);
        // The owner may take most of an hour to find the password.
        yield* TestClock.adjust("10 minutes");
        assert.deepInclude(line(), { state: "working", label: "Waiting for you" });
        // Answered, the agent's own silence counts again.
        const closed = yield* settled(Context.get(services, AvalonChatHub), true);
        yield* Queue.offer(fake.live, itemEvent(secretItem(runId, "saved")));
        yield* Fiber.join(closed);
        yield* TestClock.adjust("119 seconds");
        assert.notStrictEqual(line()?.state, "stalled");
        yield* TestClock.adjust("2 seconds");
        assert.strictEqual(line()?.state, "stalled");
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "draws T3's card in the owner's chat waiting on them; answered, it says so and holds no value",
    () =>
      Effect.gen(function* () {
        const { fake, runId, complete, sql, services, owner, chatId, wakeupId } = yield* setup({
          ask: "File the GST return.",
        });
        const secret = "Invented-Pa55-7731";
        fake.items = [text("a", 3, "Filed.", runId)];
        const opened = yield* settled(Context.get(services, AvalonChatHub), false);
        yield* Queue.offer(fake.live, itemEvent(secretItem(runId, "pending")));
        yield* Fiber.join(opened);
        const [pending] = yield* cardOf(sql);
        assert.deepInclude(pending, { type: "secret_request", closed: null });
        assert.deepStrictEqual(JSON.parse(pending!.awaiting), [owner.personId]);
        // The chat list and the push read the card's message: what is asked, nothing typed.
        assert.strictEqual(pending!.body, "Asked for: GST portal password");
        assert.deepInclude(JSON.parse(pending!.state), {
          type: "secret_request",
          threadId,
          id: "secret-1",
          secretStatus: "pending",
        });
        const [row] = yield* sql<{ chatId: string }>`SELECT chat_id AS "chatId" FROM avalon_widgets
          WHERE type = 'secret_request'`;
        assert.strictEqual(row!.chatId, chatId);
        // Its message names the turn, so a push in quiet hours rings as that turn's answer does.
        const [source] = yield* sql<{ wakeupId: string | null }>`
          SELECT m.source_wakeup_id AS "wakeupId" FROM avalon_widgets w
          JOIN avalon_messages m ON m.message_id = w.message_id WHERE w.type = 'secret_request'`;
        assert.strictEqual(source!.wakeupId, wakeupId);

        // Even a request that somehow carried its value would not bring it here.
        const done = yield* settled(Context.get(services, AvalonChatHub), true);
        yield* Queue.offer(
          fake.live,
          itemEvent(Object.assign(secretItem(runId, "saved"), { secret })),
        );
        yield* Fiber.join(done);
        yield* complete;
        const [answered] = yield* cardOf(sql);
        assert.isNotNull(answered!.closed);
        assert.deepStrictEqual(JSON.parse(answered!.awaiting), []);
        assert.strictEqual(JSON.parse(answered!.state).secretStatus, "saved");
        // Nothing the company keeps holds it: messages, cards, events, search, push, records.
        const tables = yield* sql<{ name: string }>`SELECT name FROM sqlite_master
          WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`;
        for (const { name } of tables) {
          const rows = yield* sql.unsafe<Record<string, unknown>>(`SELECT * FROM "${name}"`);
          assert.notInclude(JSON.stringify(rows), secret, name);
        }
      }).pipe(Effect.provide(layer)),
  );

  it.effect("a request still waiting when the turn ends says it ended, and waits on no one", () =>
    Effect.gen(function* () {
      const { fake, runId, complete, sql, services } = yield* setup({ ask: "Log in for me." });
      fake.items = [text("a", 3, "I'll wait for it.", runId)];
      const opened = yield* settled(Context.get(services, AvalonChatHub), false);
      yield* Queue.offer(fake.live, itemEvent(secretItem(runId, "pending")));
      yield* Fiber.join(opened);
      yield* complete;
      const [card] = yield* cardOf(sql);
      assert.isNotNull(card!.closed);
      assert.deepStrictEqual(JSON.parse(card!.awaiting), []);
      assert.strictEqual(JSON.parse(card!.state).secretStatus, "cancelled");
    }).pipe(Effect.provide(layer)),
  );

  it.effect("a teammate's turn draws no card, and anything it was given goes when it ends", () =>
    Effect.gen(function* () {
      const removedSecrets: Array<string> = [];
      const { fake, runId, complete, sql } = yield* setup({
        ask: "Book the courier pickup.",
        lane: "teammate",
        removedSecrets,
      });
      fake.items = [text("a", 3, "Booked.", runId)];
      yield* Queue.offer(fake.live, itemEvent(secretItem(runId, "pending")));
      yield* complete;
      assert.lengthOf(yield* cardOf(sql), 0);
      assert.deepStrictEqual(removedSecrets, ["secret-1"]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "a teammate's own key card is drawn for them alone; one marked for anyone else isn't drawn",
    () =>
      Effect.gen(function* () {
        const { fake, runId, services, sql, owner, complete } = yield* setup({
          ask: "My ShipBob key expired.",
          lane: "teammate",
        });
        fake.items = [text("a", 3, "Saved.", runId)];
        const theirs = secretItem(runId, "pending");
        const use = {
          kind: "connection_key" as const,
          label: "ShipBob",
          connectionId: "conn-mate-shipbob",
        };
        const release = markAsked(
          theirs.threadId,
          "GST portal password",
          use,
          AvalonPersonId.make("mate"),
        );
        const opened = yield* settled(Context.get(services, AvalonChatHub), false);
        yield* Queue.offer(fake.live, itemEvent(theirs));
        yield* Fiber.join(opened);
        release();
        const [card] = yield* cardOf(sql);
        assert.deepStrictEqual(JSON.parse(card!.awaiting), ["mate"]);
        assert.deepStrictEqual(JSON.parse(card!.state).use, use);
        // T3's saved event can land after avalon_connection_key let go: it is still their answer.
        const answered = yield* settled(Context.get(services, AvalonChatHub), true);
        yield* Queue.offer(fake.live, itemEvent(secretItem(runId, "saved")));
        yield* Fiber.join(answered);
        const [saved] = yield* cardOf(sql);
        assert.strictEqual(JSON.parse(saved!.state).secretStatus, "saved");
        assert.deepStrictEqual(JSON.parse(saved!.state).use, use);
        // Marked as the owner's while only the teammate is in this chat: nothing is drawn.
        const owners = { ...secretItem(runId, "pending"), id: "secret-2" };
        const releaseOwner = markAsked(
          owners.threadId,
          "GST portal password",
          { kind: "connection_key", label: "Stripe", connectionId: "conn-stripe" },
          owner.personId,
        );
        yield* Queue.offer(fake.live, itemEvent(owners as OrchestrationV2TurnItem));
        yield* complete;
        releaseOwner();
        assert.lengthOf(yield* cardOf(sql), 1);
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "a key card says what Avalon Flow uses it for; a file card, that it goes with the reply",
    () =>
      Effect.gen(function* () {
        const { fake, runId, services, sql, owner } = yield* setup({
          ask: "Renew the Ledgerline key.",
        });
        fake.items = [text("a", 3, "Done.", runId)];
        const keyItem = secretItem(runId, "pending");
        const use = {
          kind: "connection_key" as const,
          label: "Ledgerline",
          connectionId: "conn-ledgerline",
        };
        const release = markAsked(keyItem.threadId, "GST portal password", use, owner.personId);
        const opened = yield* settled(Context.get(services, AvalonChatHub), false);
        yield* Queue.offer(fake.live, itemEvent(keyItem));
        yield* Fiber.join(opened);
        release();
        const [card] = yield* cardOf(sql);
        const state = JSON.parse(card!.state);
        assert.deepStrictEqual(state.use, use);
        assert.notProperty(state, "lifetime");
        // T3's saved event can land after avalon_connection_key let go: the answer keeps its use.
        const answered = yield* settled(Context.get(services, AvalonChatHub), true);
        yield* Queue.offer(fake.live, itemEvent(secretItem(runId, "saved")));
        yield* Fiber.join(answered);
        const [saved] = yield* cardOf(sql);
        assert.strictEqual(JSON.parse(saved!.state).secretStatus, "saved");
        assert.deepStrictEqual(JSON.parse(saved!.state).use, use);
        const fileItem = {
          ...secretItem(runId, "pending"),
          id: "secret-2",
          delivery: "file" as const,
        };
        const second = yield* settled(Context.get(services, AvalonChatHub), false);
        yield* Queue.offer(fake.live, itemEvent(fileItem as OrchestrationV2TurnItem));
        yield* Fiber.join(second);
        const states = (yield* cardOf(sql)).map((one) => JSON.parse(one.state));
        const file = states.find((one) => one.id === "secret-2");
        assert.strictEqual(file?.lifetime, "reply");
        assert.notProperty(file, "use");
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "every company card's file of the last day goes at start, even one whose turn reads as running",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const item = (id: string, thread: string) =>
          Effect.gen(function* () {
            const now = DateTime.formatIso(DateTime.makeUnsafe(yield* Clock.currentTimeMillis));
            yield* sql`INSERT INTO orchestration_v2_projection_turn_items (
              turn_item_id, thread_id, run_id, ordinal, type, status, updated_at, payload_json)
            VALUES (${id}, ${thread}, NULL, 1, 'secret_request', 'completed', ${now}, '{}')`;
          });
        // Only the sweep reads these rows, so they stand alone, without an org or agent.
        const running = (id: string, thread: string) =>
          sql`PRAGMA foreign_keys = OFF`.pipe(
            Effect.andThen(sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, thread_id,
              model, started_at, status, event_ids) VALUES (${id}, 'sweep-org', ${id}, ${thread},
              'fixture', 0, 'running', '[]')`),
            Effect.ensuring(sql`PRAGMA foreign_keys = ON`.pipe(Effect.orDie)),
          );
        yield* item("left-company", `${STORED_ID.prefix}owner-chat:old`);
        yield* item("left-coding", "t3-coding-thread");
        // A restart killed this turn mid-reply, but its row still reads as running.
        yield* item("left-mid-turn", `${STORED_ID.prefix}owner-chat:crashed`);
        yield* running("crashed-turn", `${STORED_ID.prefix}owner-chat:crashed`);
        const removedSecrets: Array<string> = [];
        yield* setup({ ask: "Anything.", removedSecrets });
        // T3's coding threads keep T3's own rules.
        assert.sameMembers(removedSecrets, ["left-company", "left-mid-turn"]);
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "the owner's own card's value goes when the turn ends, even one whose event was missed",
    () =>
      Effect.gen(function* () {
        const removedSecrets: Array<string> = [];
        const { fake, runId, complete, services, sql } = yield* setup({
          ask: "File the GST return.",
          removedSecrets,
        });
        fake.items = [text("a", 3, "Filed.", runId)];
        const done = yield* settled(Context.get(services, AvalonChatHub), true);
        yield* Queue.offer(fake.live, itemEvent(secretItem(runId, "pending")));
        yield* Queue.offer(fake.live, itemEvent(secretItem(runId, "saved")));
        yield* Fiber.join(done);
        // A request whose event a reconnect missed, and one from a turn before this one.
        const now = yield* Clock.currentTimeMillis;
        for (const [id, at, ordinal] of [
          ["secret-missed", now, 9],
          ["secret-earlier", now - 3_600_000, 10],
        ] as const) {
          const payload = yield* encodeTurnItemPayload({
            ...secretItem(runId, "saved"),
            id: TurnItemId.make(id),
            ordinal,
          });
          yield* sql`INSERT INTO orchestration_v2_projection_turn_items (
            turn_item_id, thread_id, run_id, ordinal, type, status, updated_at, payload_json)
            VALUES (${id}, ${threadId}, ${runId}, ${ordinal}, 'secret_request', 'completed',
              ${DateTime.formatIso(DateTime.makeUnsafe(at))}, ${payload})`;
        }
        yield* complete;
        assert.sameMembers(removedSecrets, ["secret-1", "secret-missed"]);
      }).pipe(Effect.provide(layer)),
  );

  it.effect("no card is drawn where no one person started the turn in their own chat", () =>
    Effect.gen(function* () {
      const removedSecrets: Array<string> = [];
      const { fake, runId, complete, sql } = yield* setup({
        ask: "Log in for the team.",
        lane: "group",
        removedSecrets,
      });
      fake.items = [text("a", 3, "Done.", runId)];
      yield* Queue.offer(fake.live, itemEvent(secretItem(runId, "pending")));
      yield* complete;
      assert.lengthOf(yield* cardOf(sql), 0);
      assert.deepStrictEqual(removedSecrets, ["secret-1"]);
    }).pipe(Effect.provide(layer)),
  );
});
