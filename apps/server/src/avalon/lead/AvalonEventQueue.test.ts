import { withWorkLimitsForTest } from "../agentWorkLimits.testkit.ts";
import { assert, describe, it } from "@effect/vitest";
import {
  AvalonAgentId,
  AvalonChatId,
  AvalonEvent,
  AvalonEventId,
  AvalonMemberId,
  AvalonMessageId,
  AvalonOrgId,
  AvalonPersonId,
  AvalonWakeupId,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import * as SqlClient from "effect/sql/SqlClient";

import { runAvalonMigrations } from "../persistence/AvalonMigrations.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import { endOfDay } from "../work/recordRows.ts";
import * as AvalonWhy from "../agentReasons/AvalonWhy.ts";
import { holdLine } from "../triggers/quietHold.ts";
import { PHASE_LABELS } from "../reply/classify.ts";
import { queueLabel } from "../reply/AvalonPresence.ts";
import * as AvalonEventQueue from "./AvalonEventQueue.ts";

const decodeEvent = Schema.decodeUnknownEffect(AvalonEvent);
const decodeEventJson = Schema.decodeEffect(Schema.fromJsonString(AvalonEvent));

const database = makeMigratedSqliteLayer();
const layer = AvalonEventQueue.layer.pipe(Layer.provideMerge(database));

const seed = Effect.fn("test.seed")(function* (org = "a", agent = `lead-${org}`) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO avalon_orgs VALUES (${org}, 'Avalon', '2026-11-07T00:00:00.000Z') ON CONFLICT DO NOTHING`;
  yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at)
    VALUES (${`person-${agent}`}, ${org}, ${agent}, 'Owner', '2026-11-07T00:00:00.000Z')`;
  yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
    VALUES (${agent}, ${org}, 'Lead', 'lead', ${`person-${agent}`}, '2026-11-07T00:00:00.000Z')`;
  yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, last_seq, created_at)
    VALUES (${`chat-${agent}`}, ${org}, 'team_group', 0, '2026-11-07T00:00:00.000Z')`;
  yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
    VALUES (${`member-${agent}`}, ${org}, ${`chat-${agent}`}, 'person', ${`person-${agent}`}, 'owner', '2026-11-07T00:00:00.000Z')`;
  yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, agent_id, role, joined_at)
    VALUES (${`agent-member-${agent}`}, ${org}, ${`chat-${agent}`}, 'agent', ${agent}, 'member', '2026-11-07T00:00:00.000Z')`;
  yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level_since, models_json, worker_projects_json, owner_chat_id)
    VALUES (${agent}, ${org}, 'Lead', 0, '{}', '[]', ${`chat-${agent}`})`;
});

const event = Effect.fn("test.event")(function* (
  id: string,
  tag = "github",
  org = "a",
  agent = `lead-${org}`,
) {
  const now = yield* Clock.currentTimeMillis;
  return yield* decodeEvent({
    _tag: tag,
    eventId: id,
    orgId: org,
    agentId: agent,
    receivedAt: DateTime.formatIso(DateTime.makeUnsafe(now)),
    dedupeKey: tag === "github" ? null : id,
    provenance:
      tag === "chat.message" || tag === "widget.action"
        ? { _tag: "human", personId: `person-${agent}`, memberId: `member-${agent}` }
        : { _tag: "system" },
    deliveryId: `delivery-${id}`,
    eventName: "push",
    repo: "GLDRoger/t3code",
    summary: "Push",
    scheduledTaskId: "task",
    webhookDeliveryId: id,
    chatId: `chat-${agent}`,
    messageId: id,
    actionId: id,
    pendingActionId: id,
    outcome: "executed",
    finding: "Check",
    itemIds: [],
    routine: "owner_check",
    subject: { type: "reminder", itemId: "reminder" },
    lateByMs: 0,
    recordId: id,
    key: "W-1",
    seq: 1,
    reason: "assigned",
  });
});

const input = (wakeupId: string, org = "a", agent = `lead-${org}`) => ({
  orgId: AvalonOrgId.make(org),
  agentId: AvalonAgentId.make(agent),
  wakeupId: AvalonWakeupId.make(wakeupId),
  model: "test-model",
});

const finish = Effect.fn("test.finish")(function* (wakeupId: string, org = "a") {
  const queue = yield* AvalonEventQueue.AvalonEventQueue;
  yield* queue.finish({
    orgId: AvalonOrgId.make(org),
    wakeupId: AvalonWakeupId.make(wakeupId),
    status: "completed",
  });
});

/** The stored post behind a chat event: steering reads its author from here, never the event. */
const stored = Effect.fn("test.stored")(function* (
  id: string,
  chatId: string,
  personId = "person-lead-a",
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
    SELECT ${`${chatId}-${personId}`}, 'a', ${chatId}, 'person', ${personId}, 'member', '2026-11-07T00:00:00.000Z'
    WHERE NOT EXISTS (SELECT 1 FROM avalon_chat_members WHERE chat_id = ${chatId} AND person_id = ${personId})`;
  yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind,
      author_person_id, author_member_id, author_role, kind, body, mentions_json, status, created_at)
    VALUES (${id}, 'a', ${chatId},
      (SELECT COALESCE(MAX(seq), 0) + 1 FROM avalon_messages WHERE chat_id = ${chatId}), 'human',
      ${personId}, (SELECT member_id FROM avalon_chat_members WHERE chat_id = ${chatId} AND person_id = ${personId}),
      'member', 'text', 'Invented', '[]', 'posted', '2026-11-07T00:00:00.000Z')`;
});

const ONE_MINUTE = 60_000;
// Midnight after New York's 23-hour day (Sunday 8 March 2026) is 04:00 UTC.
const SHORT_DAY_ENDS = Date.UTC(2026, 2, 9, 4) - 1;
// An evening's last millisecond near the test clock's start: a jump to 2026 costs seconds.
const DAY_ENDS = 180 * ONE_MINUTE - 1;

/** A person's own post at the clock's time: a text, or the row a card tap stores. */
const ownerPosts = Effect.fn("test.ownerPosts")(function* (
  id: string,
  kind: "text" | "widget_action",
  chatId = "chat-lead-a",
  personId = "person-lead-a",
) {
  const sql = yield* SqlClient.SqlClient;
  yield* stored(id, chatId, personId);
  const at = DateTime.formatIso(DateTime.makeUnsafe(yield* Clock.currentTimeMillis));
  yield* sql`UPDATE avalon_messages SET kind = ${kind}, created_at = ${at} WHERE message_id = ${id}`;
});

/** lead-a's check-in held for a pause from `due`, while another lane's turn ("busy") runs. */
const holdCheckIn = Effect.fn("test.holdCheckIn")(function* (page: {
  readonly due: number;
  readonly until: number;
  readonly dayEndsAt?: number;
}) {
  const queue = yield* AvalonEventQueue.AvalonEventQueue;
  const sql = yield* SqlClient.SqlClient;
  const scheduleId = page.dayEndsAt === undefined ? "checkin-morning" : "checkin-evening";
  const pulse = {
    _tag: "pulse",
    orgId: "a",
    agentId: "lead-a",
    receivedAt: DateTime.formatIso(DateTime.makeUnsafe(yield* Clock.currentTimeMillis)),
    provenance: { _tag: "system" },
  };
  yield* queue.enqueue(
    yield* decodeEvent({
      ...pulse,
      eventId: "checkin",
      dedupeKey: `checkin:${scheduleId}:2026-11-01`,
      factKeys: [],
      checkIn: { scheduleId, title: "Check-in", what: "Look.", slot: "s" },
    }),
    {
      notBefore: page.due,
      checkInPause: {
        until: page.until,
        ...(page.dayEndsAt === undefined ? {} : { dayEndsAt: page.dayEndsAt }),
      },
    },
  );
  yield* queue.enqueue(
    yield* decodeEvent({
      ...pulse,
      eventId: "told",
      dedupeKey: "told",
      factKeys: ["late:tasks:1"],
      chatId: "chat-other",
    }),
  );
  yield* TestClock.adjust("20 seconds");
  assert.deepStrictEqual(
    (yield* Effect.scoped(queue.claim(input("busy")))).map((entry) => entry.eventId),
    ["told"],
  );
  yield* sql`UPDATE avalon_wakeups SET run_id = 'run' WHERE wakeup_id = 'busy'`;
});

/** The next claim and when it returned; every claim here is ready within two seconds. */
const claimAt = Effect.fn("test.claimAt")(function* (wakeupId: string) {
  const queue = yield* AvalonEventQueue.AvalonEventQueue;
  const run = yield* Effect.scoped(queue.claim(input(wakeupId))).pipe(
    Effect.zipWith(Clock.currentTimeMillis, (events, at) => ({
      at,
      ids: events.map((entry) => entry.eventId),
    })),
    Effect.forkChild,
  );
  yield* TestClock.adjust("2 seconds");
  return yield* Fiber.join(run);
});

describe("AvalonEventQueue", () => {
  it.effect("claims the next event after upgrading old resume rows", () =>
    Effect.gen(function* () {
      yield* seed();
      const sql = yield* SqlClient.SqlClient;
      const queue = yield* AvalonEventQueue.AvalonEventQueue;
      for (const state of ["queued", "claimed", "done"]) {
        const id = `resume-${state}`;
        const legacy = {
          ...(yield* event(id)),
          _tag: "resume",
          pausedAt: "2026-11-08T00:00:00.000Z",
          expired: { count: 0, events: [] },
        };
        yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json,
          received_at, queued_at, state)
          VALUES (${id}, 'a', 'lead-a', 'resume', 'P0', ${JSON.stringify(legacy)}, 0, 0, ${state})`;
      }
      yield* queue.enqueue(yield* event("next", "chat.message"));
      yield* sql`DELETE FROM avalon_sql_migrations WHERE migration_id >= 265`;
      yield* runAvalonMigrations();
      const claim = yield* Effect.scoped(queue.claim(input("after-upgrade"))).pipe(
        Effect.forkChild,
      );
      yield* TestClock.adjust("20 seconds");
      assert.deepStrictEqual(
        (yield* Fiber.join(claim)).map((one) => one.eventId),
        ["next"],
      );
      assert.deepStrictEqual(
        yield* sql`SELECT state FROM avalon_events WHERE tag = 'resume' ORDER BY event_id`,
        [{ state: "expired" }, { state: "done" }, { state: "expired" }],
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect("coalesces a quiet window and leaves later arrivals for a new batch", () =>
    Effect.gen(function* () {
      yield* seed();
      const queue = yield* AvalonEventQueue.AvalonEventQueue;
      const sql = yield* SqlClient.SqlClient;
      for (const agentId of ["unknown", "foreign-lead"]) {
        const error = yield* queue
          .enqueue({ ...(yield* event("missing")), agentId: AvalonAgentId.make(agentId) })
          .pipe(Effect.flip);
        assert.strictEqual(error._tag, "AvalonEventQueueUnknownAgent");
      }
      yield* queue.enqueue({
        ...(yield* event("first")),
        receivedAt: DateTime.makeUnsafe(-600_000),
      });
      const first = yield* Effect.scoped(queue.claim(input("first-batch"))).pipe(Effect.forkChild);
      yield* TestClock.adjust("10 seconds");
      yield* queue.enqueue(yield* event("second"));
      yield* TestClock.adjust("10 seconds");
      assert.deepStrictEqual(yield* sql`SELECT * FROM avalon_wakeups`, []);
      yield* TestClock.adjust("10 seconds");
      assert.deepStrictEqual(
        (yield* Fiber.join(first)).map((entry) => entry.eventId),
        ["first", "second"],
      );
      yield* finish("first-batch");
      yield* queue.enqueue(yield* event("colliding"));
      yield* TestClock.adjust("20 seconds");
      const collision = yield* Effect.scoped(queue.claim(input("first-batch"))).pipe(Effect.flip);
      assert.strictEqual(collision._tag, "AvalonEventQueueWakeupConflict");
      yield* sql`UPDATE avalon_events SET state = 'expired' WHERE event_id = 'colliding'`;
      yield* queue.enqueue(yield* event("later"));
      const second = yield* Effect.scoped(queue.claim(input("second-batch"))).pipe(
        Effect.forkChild,
      );
      yield* TestClock.adjust("20 seconds");
      assert.deepStrictEqual(
        (yield* Fiber.join(second)).map((entry) => entry.eventId),
        ["later"],
      );
      assert.deepStrictEqual(yield* sql`SELECT event_ids FROM avalon_wakeups ORDER BY started_at`, [
        { event_ids: '["first","second"]' },
        { event_ids: '["later"]' },
      ]);
      yield* finish("second-batch");
      // F52: 22 tasks from one bulk paste, a couple of seconds apart, wake the lead once.
      const tasks = Array.from({ length: 22 }, (_, n) => `task-${n}`);
      const bulk = yield* Effect.scoped(queue.claim(input("bulk"))).pipe(Effect.forkChild);
      for (const id of tasks) {
        yield* queue.enqueue(yield* event(id, "record.changed"));
        yield* TestClock.adjust("2 seconds");
      }
      yield* TestClock.adjust("20 seconds");
      assert.deepStrictEqual(
        (yield* Fiber.join(bulk)).map((entry) => entry.eventId),
        tasks,
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "cuts the window short for owner events and orders every priority from trusted provenance",
    () =>
      Effect.gen(function* () {
        yield* seed();
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        const sql = yield* SqlClient.SqlClient;
        for (const [id, tag] of [
          ["watch", "watchdog"],
          ["github", "github"],
          ["routine", "routine"],
          ["due", "deferral.due"],
          ["resolved", "action.resolved"],
        ])
          yield* queue.enqueue(yield* event(id!, tag!));
        const batch = yield* Effect.scoped(queue.claim(input("priority"))).pipe(Effect.forkChild);
        yield* TestClock.adjust("1 second");
        yield* queue.enqueue(yield* event("chat.message", "chat.message"));
        yield* TestClock.adjust("200 millis");
        yield* queue.enqueue(yield* event("widget.action", "widget.action"));
        yield* TestClock.adjust("200 millis");
        yield* queue.enqueue(yield* event("noisy"));
        // An owner message waits only until its burst has been quiet for 300 ms.
        yield* TestClock.adjust("299 millis");
        assert.deepStrictEqual(yield* sql`SELECT * FROM avalon_wakeups`, []);
        yield* TestClock.adjust("1 millis");
        const events = yield* Fiber.join(batch);
        assert.deepStrictEqual(
          yield* sql`SELECT started_at - enqueued_at AS waited FROM avalon_wakeups
            WHERE org_id = 'a' AND wakeup_id = 'priority' ORDER BY wakeup_id`,
          [{ waited: 1_700 }],
        );
        assert.deepStrictEqual(
          events.map((entry) => entry.eventId),
          [
            "chat.message",
            "widget.action",
            "due",
            "resolved",
            "github",
            "noisy",
            "routine",
            "watch",
          ],
        );
        assert.equal(events.find((entry) => entry.eventId === "routine")?.priority, "P3");
        yield* finish("priority");
        // A member's own words wait their turn; an owner-level person's would not.
        yield* sql`UPDATE avalon_chat_members SET role = 'member'`;
        yield* sql`UPDATE avalon_people SET access = 'member' WHERE person_id = 'person-lead-a'`;
        yield* queue.enqueue(yield* event("member", "chat.message"));
        // Their turn in the budget, not the machine window: a person's words start as an owner's do.
        const said = yield* Effect.scoped(queue.claim(input("member-said"))).pipe(Effect.forkChild);
        yield* TestClock.adjust("299 millis");
        assert.deepStrictEqual(
          yield* sql`SELECT 1 FROM avalon_wakeups WHERE wakeup_id = 'member-said'`,
          [],
        );
        yield* TestClock.adjust("1 millis");
        assert.deepStrictEqual(
          (yield* Fiber.join(said)).map((entry) => [entry.eventId, entry.priority]),
          [["member", "P2"]],
        );
        yield* finish("member-said");
        const forged = yield* event("forged", "widget.action", "a", "other");
        yield* queue.enqueue({
          ...forged,
          agentId: AvalonAgentId.make("lead-a"),
        });
        assert.deepStrictEqual(
          yield* sql`SELECT priority FROM avalon_events WHERE state = 'queued' ORDER BY event_id`,
          [{ priority: "P2" }],
        );
        yield* sql`DELETE FROM avalon_events WHERE state = 'queued'`;
        // The owner's priority goes by who is owner level now, in any chat with the agent: not by
        // the chat's role, nor by owning the agent.
        for (const [personId, access] of [
          ["person-owner", "owner"],
          ["person-co-owner", "co_owner"],
          ["person-plain", "member"],
        ] as const) {
          yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, access, created_at)
            VALUES (${personId}, 'a', ${personId}, 'Someone', ${access}, '2026-11-07T00:00:00.000Z')`;
          yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
            VALUES (${`member-${personId}`}, 'a', 'chat-lead-a', 'person', ${personId}, 'member', '2026-11-07T00:00:00.000Z')`;
        }
        // person-lead-a owns lead-a and runs its chat, but is a teammate now.
        yield* sql`UPDATE avalon_chat_members SET role = 'owner' WHERE member_id = 'member-lead-a'`;
        const owner = yield* event("owner", "chat.message");
        const from = (id: string, personId: string, memberId = `member-${personId}`) =>
          decodeEvent({
            ...owner,
            receivedAt: DateTime.formatIso(owner.receivedAt),
            eventId: id,
            dedupeKey: id,
            provenance: { _tag: "human", personId, memberId },
          });
        const priorityOf = (id: string) =>
          sql<{ priority: string }>`SELECT priority FROM avalon_events WHERE event_id = ${id}`.pipe(
            Effect.map((rows) => rows[0]?.priority),
          );
        for (const [id, personId, memberId, expected] of [
          ["from-owner", "person-owner", undefined, "P0"],
          ["from-co-owner", "person-co-owner", undefined, "P0"],
          ["from-agent-owner", "person-lead-a", "member-lead-a", "P2"],
          ["from-plain", "person-plain", undefined, "P2"],
        ] as const) {
          yield* queue.enqueue(yield* from(id, personId, memberId));
          assert.strictEqual(yield* priorityOf(id), expected, id);
        }
        // Owner level, but gone from the chat, or the agent gone from it: a teammate's priority.
        yield* sql`UPDATE avalon_chat_members SET left_at = '2026-11-07T00:00:00.000Z' WHERE member_id = 'member-person-owner'`;
        yield* queue.enqueue(yield* from("owner-left", "person-owner"));
        yield* sql`UPDATE avalon_chat_members SET left_at = NULL WHERE member_id = 'member-person-owner'`;
        yield* sql`UPDATE avalon_chat_members SET left_at = '2026-11-07T00:00:00.000Z' WHERE member_id = 'agent-member-lead-a'`;
        yield* queue.enqueue(yield* from("agent-left", "person-owner"));
        yield* sql`UPDATE avalon_chat_members SET left_at = NULL WHERE member_id = 'agent-member-lead-a'`;
        // A forged member id is nobody's.
        yield* queue.enqueue(yield* from("forged-member", "person-owner", "member-person-plain"));
        assert.deepStrictEqual(
          [
            yield* priorityOf("owner-left"),
            yield* priorityOf("agent-left"),
            yield* priorityOf("forged-member"),
          ],
          ["P2", "P2", "P2"],
        );
        // A level that can't be read is a teammate's, never the owner's.
        yield* sql`ALTER TABLE avalon_people RENAME TO avalon_people_away`;
        yield* queue.enqueue(yield* from("unread", "person-owner"));
        yield* sql`ALTER TABLE avalon_people_away RENAME TO avalon_people`;
        assert.strictEqual(yield* priorityOf("unread"), "P2");
        yield* sql`UPDATE avalon_agents SET retired_at = '2026-11-07T00:00:00.000Z' WHERE agent_id = 'lead-a'`;
        assert.strictEqual(
          (yield* queue.enqueue(yield* from("retired", "person-owner")).pipe(Effect.flip))._tag,
          "AvalonEventQueueRetiredAgent",
        );
      }).pipe(Effect.provide(layer)),
  );

  it.effect("a claim writes a waiting message's place only when it changes", () =>
    Effect.gen(function* () {
      yield* seed();
      const queue = yield* AvalonEventQueue.AvalonEventQueue;
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE avalon_people SET access = 'owner' WHERE person_id = 'person-lead-a'`;
      yield* queue.enqueue(yield* event("asks", "chat.message"));
      yield* sql`CREATE TABLE place_writes (n INTEGER)`;
      yield* sql`CREATE TRIGGER place_written AFTER UPDATE OF priority ON avalon_events
        BEGIN INSERT INTO place_writes VALUES (1); END`;
      const claimed = yield* Effect.scoped(queue.claim(input("asks"))).pipe(Effect.forkChild);
      yield* TestClock.adjust("2 seconds");
      assert.deepStrictEqual(
        (yield* Fiber.join(claimed)).map((entry) => [entry.eventId, entry.priority]),
        [["asks", "P0"]],
      );
      assert.deepStrictEqual(yield* sql`SELECT COUNT(*) AS n FROM place_writes`, [{ n: 0 }]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("selects a ready lead ahead of a deferred lead and notifies retirement", () =>
    Effect.gen(function* () {
      yield* seed();
      yield* seed("a", "lead-a2");
      const queue = yield* AvalonEventQueue.AvalonEventQueue;
      const sql = yield* SqlClient.SqlClient;
      const orgId = AvalonOrgId.make("a");
      yield* queue.enqueue(yield* event("deferred"));
      yield* queue.enqueue(yield* event("ready", "routine", "a", "lead-a2"));
      yield* sql`UPDATE avalon_events SET not_before = 300000 WHERE event_id = 'deferred'`;
      yield* TestClock.adjust("20 seconds");
      assert.deepStrictEqual(
        (yield* queue.readyLeads(orgId)).map((lead) => lead.agentId),
        ["lead-a2", "lead-a"],
      );
      // A paused agent's events wait in the queue; resuming makes it ready again.
      yield* sql`UPDATE avalon_agents SET paused_at = '2026-11-07T00:00:00.000Z' WHERE agent_id = 'lead-a2'`;
      assert.deepStrictEqual(
        (yield* queue.readyLeads(orgId)).map((lead) => lead.agentId),
        ["lead-a"],
      );
      yield* sql`UPDATE avalon_agents SET paused_at = NULL WHERE agent_id = 'lead-a2'`;
      const changed = yield* queue.changes(orgId);
      const signal = yield* changed.pipe(Effect.forkChild);
      yield* sql`UPDATE avalon_agents SET retired_at = '2026-11-07T00:00:00.000Z' WHERE agent_id = 'lead-a2'`;
      yield* queue.expireAgent(orgId, AvalonAgentId.make("lead-a2"));
      yield* Fiber.join(signal);
      yield* queue.expireAgent(orgId, AvalonAgentId.make("lead-a2"));
      assert.deepStrictEqual(yield* sql`SELECT state FROM avalon_events WHERE event_id = 'ready'`, [
        { state: "expired" },
      ]);
      assert.deepStrictEqual(
        (yield* queue.readyLeads(orgId)).map((lead) => lead.agentId),
        ["lead-a"],
      );

      // An event queued before a retirement is never claimed after it, even before anything
      // expires it: the claim waits, and takes it only once the lead is restored.
      yield* sql`UPDATE avalon_agents SET retired_at = NULL WHERE agent_id = 'lead-a2'`;
      yield* queue.enqueue(yield* event("before", "routine", "a", "lead-a2"));
      yield* sql`UPDATE avalon_agents SET retired_at = '2026-11-07T00:00:00.000Z' WHERE agent_id = 'lead-a2'`;
      const claim = yield* Effect.scoped(queue.claim(input("after-retire", "a", "lead-a2"))).pipe(
        Effect.forkChild,
      );
      yield* TestClock.adjust("2 minutes");
      assert.deepStrictEqual(
        yield* sql`SELECT wakeup_id FROM avalon_wakeups ORDER BY wakeup_id`,
        [],
      );
      yield* sql`UPDATE avalon_agents SET retired_at = NULL WHERE agent_id = 'lead-a2'`;
      yield* queue.enqueue(yield* event("restored", "routine", "a", "lead-a2"));
      yield* TestClock.adjust("20 seconds");
      assert.deepStrictEqual(
        (yield* Fiber.join(claim)).map((entry) => entry.eventId),
        ["before", "restored"],
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "dedupes per organization, normalizes github deliveries, and surfaces other constraints",
    () =>
      Effect.gen(function* () {
        yield* seed();
        yield* seed("b");
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        const sql = yield* SqlClient.SqlClient;
        for (const tag of ["github", "routine"]) {
          const original = yield* event(tag, tag);
          assert.isFalse((yield* queue.enqueue(original)).duplicate);
          const replay = yield* queue.enqueue({
            ...original,
            eventId: AvalonEventId.make(`${tag}-replay`),
          });
          assert.isTrue(replay.duplicate);
          assert.strictEqual(replay.event.eventId, original.eventId);
          const retried = yield* queue.enqueue(original);
          assert.strictEqual(retried.event.eventId, original.eventId);
          for (const changed of [
            { ...original, dedupeKey: "different" },
            { ...original, receivedAt: DateTime.makeUnsafe(1) },
            { ...original, agentId: AvalonAgentId.make("lead-b") },
            { ...(yield* event(tag, "watchdog")), dedupeKey: original.dedupeKey },
            {
              ...original,
              eventId: AvalonEventId.make(`${tag}-agent-conflict`),
              agentId: AvalonAgentId.make("lead-b"),
            },
            {
              ...(yield* event(`${tag}-tag-conflict`, "watchdog")),
              dedupeKey: tag === "github" ? `delivery-${tag}` : original.dedupeKey,
            },
          ]) {
            const conflict = yield* queue.enqueue(changed).pipe(Effect.flip);
            assert.strictEqual(
              conflict._tag,
              changed.agentId === "lead-b"
                ? "AvalonEventQueueUnknownAgent"
                : "AvalonEventQueueConflict",
            );
          }
          for (const redelivery of [
            {
              ...original,
              eventId: AvalonEventId.make(`${tag}-redelivery`),
              receivedAt: DateTime.makeUnsafe(1),
            },
            yield* decodeEvent({
              ...original,
              eventId: `${tag}-new-delivery`,
              receivedAt: "2026-11-07T01:00:00.000Z",
              webhookDeliveryId: "new-t3-delivery",
              scheduledTaskId: "new-task",
            }),
          ]) {
            const duplicate = yield* queue.enqueue(redelivery);
            assert.isTrue(duplicate.duplicate);
            assert.deepStrictEqual(duplicate.event, retried.event);
          }
          if (original._tag === "github") {
            const differentPayload = yield* queue
              .enqueue({ ...original, summary: "Changed push" })
              .pipe(Effect.flip);
            assert.instanceOf(differentPayload, AvalonEventQueue.AvalonEventQueueConflict);
            assert.isTrue(
              (yield* queue.enqueue({ ...original, dedupeKey: original.deliveryId })).duplicate,
            );
          }
          assert.isFalse(
            (yield* queue.enqueue({
              ...original,
              eventId: AvalonEventId.make(`${tag}-b`),
              orgId: AvalonOrgId.make("b"),
              agentId: AvalonAgentId.make("lead-b"),
            })).duplicate,
          );
        }
        const [row] = yield* sql<{
          dedupe_key: string;
          json: string;
        }>`SELECT dedupe_key, json FROM avalon_events WHERE event_id = 'github'`;
        assert.strictEqual(row?.dedupe_key, "delivery-github");
        assert.strictEqual((yield* decodeEventJson(row!.json)).dedupeKey, "delivery-github");
        const duplicateId = yield* queue
          .enqueue({ ...(yield* event("routine", "routine")), dedupeKey: "different-key" })
          .pipe(Effect.exit);
        assert.isTrue(Exit.isFailure(duplicateId));
        const missingLead = yield* queue
          .enqueue(yield* event("missing", "routine", "a", "missing"))
          .pipe(Effect.exit);
        assert.isTrue(Exit.isFailure(missingLead));
        yield* sql`CREATE TABLE enqueue_guard (value TEXT NOT NULL CHECK(value != 'reject-check'))`;
        yield* sql`CREATE TRIGGER reject_event AFTER INSERT ON avalon_events
          WHEN NEW.event_id IN ('reject-check', 'reject-null')
          BEGIN INSERT INTO enqueue_guard VALUES (CASE WHEN NEW.event_id = 'reject-null' THEN NULL ELSE NEW.event_id END); END`;
        for (const [id, constraint] of [
          ["reject-check", "CHECK"],
          ["reject-null", "NOT NULL"],
        ]) {
          const rejected = yield* queue.enqueue(yield* event(id!)).pipe(Effect.exit);
          assert.isTrue(Exit.isFailure(rejected));
          assert.include(String(rejected), constraint!);
        }
        assert.deepStrictEqual(
          yield* sql`SELECT event_id FROM avalon_events WHERE event_id LIKE 'reject-%'`,
          [],
        );
        for (const id of ["without-key-1", "without-key-2"]) {
          assert.isFalse(
            (yield* queue.enqueue({ ...(yield* event(id, "routine")), dedupeKey: null })).duplicate,
          );
        }
        const noKey = { ...(yield* event("without-key-1", "routine")), dedupeKey: null };
        const retriedNoKey = yield* queue.enqueue(noKey);
        assert.isTrue(retriedNoKey.duplicate);
        assert.deepStrictEqual(retriedNoKey.event, noKey);
        const invalidEvent = yield* queue
          .enqueue({
            ...(yield* event("invalid-payload")),
            dedupeKey: " ",
          })
          .pipe(Effect.flip);
        assert.strictEqual(invalidEvent._tag, "PersistenceDecodeError");
        const github = yield* event("invalid-key");
        const invalidKey = yield* queue
          .enqueue({ ...github, dedupeKey: "mismatch" })
          .pipe(Effect.flip);
        assert.instanceOf(invalidKey, AvalonEventQueue.AvalonEventQueueConflict);
        const foreign = yield* queue
          .enqueue({
            ...noKey,
            orgId: AvalonOrgId.make("b"),
            agentId: AvalonAgentId.make("lead-b"),
          })
          .pipe(Effect.flip);
        assert.instanceOf(foreign, AvalonEventQueue.AvalonEventQueueUnknownEvent);
        yield* sql`UPDATE avalon_events SET json = 'invalid-json' WHERE event_id = 'routine'`;
        yield* TestClock.adjust("20 seconds");
        const failedClaim = yield* Effect.scoped(queue.claim(input("invalid-batch"))).pipe(
          Effect.exit,
        );
        assert.isTrue(Exit.isFailure(failedClaim));
        assert.deepStrictEqual(yield* sql`SELECT * FROM avalon_wakeups`, []);
        assert.deepStrictEqual(
          yield* sql`SELECT event_id FROM avalon_events WHERE state != 'queued' OR attempts != 0`,
          [],
        );
      }).pipe(Effect.provide(layer)),
  );

  it.effect.each([false, true])("queued budget holds under limits = %s", (limited) =>
    Effect.gen(function* () {
      yield* seed();
      const queue = yield* AvalonEventQueue.AvalonEventQueue;
      const sql = yield* SqlClient.SqlClient;
      yield* queue.enqueue(yield* event("held-by-budget"));
      yield* queue.enqueue(yield* event("still-held-by-person"));
      yield* sql`UPDATE avalon_events SET not_before = 120000,
        budget_deferred = event_id = 'held-by-budget'`;
      yield* TestClock.setTime(60_000);
      const next = input("after-restart");
      const [ready] = yield* queue.readyLeads(next.orgId);
      if (limited) {
        assert.strictEqual(ready?.readyAt, 120_000);
      } else {
        assert.isAtMost(ready?.readyAt ?? Infinity, 60_000);
        const claimed = yield* Effect.scoped(queue.claim(next));
        assert.deepStrictEqual(
          claimed.map(({ eventId }) => eventId),
          ["held-by-budget"],
        );
      }
    }).pipe(withWorkLimitsForTest(limited), Effect.provide(layer)),
  );

  it.effect("holds pause and partial budget deferrals without consuming provider attempts", () =>
    Effect.gen(function* () {
      yield* seed();
      const queue = yield* AvalonEventQueue.AvalonEventQueue;
      const sql = yield* SqlClient.SqlClient;
      yield* queue.enqueue(yield* event("deferred"));
      yield* queue.enqueue(yield* event("ready"));
      yield* TestClock.adjust("20 seconds");
      yield* Effect.scoped(queue.claim(input("admission")));
      for (const invalidRelease of [
        { ...input("admission"), countAttempt: false },
        { ...input("admission"), countAttempt: false, notBefore: -1 },
      ] as const) {
        // @ts-expect-error Missing notBefore also exercises validation at the runtime boundary.
        const rejected = yield* queue.release(invalidRelease).pipe(Effect.flip);
        assert.strictEqual(rejected._tag, "PersistenceDecodeError");
      }
      assert.strictEqual(
        (yield* queue.release({
          ...input("admission", "b"),
          countAttempt: false,
          notBefore: 60_000,
        })).released,
        0,
      );
      assert.strictEqual(
        (yield* queue.release({
          ...input("admission"),
          eventIds: [AvalonEventId.make("deferred")],
          notBefore: 60_000,
          countAttempt: false,
        })).released,
        1,
      );
      assert.deepStrictEqual(yield* sql`SELECT status FROM avalon_wakeups ORDER BY wakeup_id`, [
        { status: "running" },
      ]);
      yield* finish("admission");
      const later = yield* Effect.scoped(queue.claim(input("deferred-batch"))).pipe(
        Effect.forkChild,
      );
      yield* TestClock.adjust("39 seconds");
      assert.deepStrictEqual(
        yield* sql`SELECT state, not_before, attempts FROM avalon_events WHERE event_id = 'deferred'`,
        [{ state: "queued", not_before: 60000, attempts: 0 }],
      );
      yield* TestClock.adjust("1 second");
      assert.deepStrictEqual(
        (yield* Fiber.join(later)).map((entry) => entry.eventId),
        ["deferred"],
      );
      yield* queue.release({ ...input("deferred-batch"), notBefore: 120_000, countAttempt: false });
      assert.deepStrictEqual(
        yield* sql`SELECT status FROM avalon_wakeups WHERE wakeup_id = 'deferred-batch'`,
        [{ status: "released" }],
      );
      const paused = yield* Effect.scoped(queue.claim(input("unpaused"))).pipe(Effect.forkChild);
      yield* TestClock.adjust("59 seconds");
      assert.isUndefined(paused.pollUnsafe());
      yield* TestClock.adjust("1 second");
      assert.deepStrictEqual(
        (yield* Fiber.join(paused)).map((entry) => entry.eventId),
        ["deferred"],
      );
      yield* finish("unpaused");
      assert.deepStrictEqual(
        yield* sql`SELECT state, attempts FROM avalon_events ORDER BY event_id`,
        [
          { state: "done", attempts: 0 },
          { state: "done", attempts: 0 },
        ],
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect.each([
    { scheduleId: "checkin-morning", pause: false },
    { scheduleId: "checkin-evening", pause: false },
    { scheduleId: "checkin-morning", pause: true },
  ])(
    "the $scheduleId page is a turn of its own in a quiet chat (pause enabled: $pause)",
    ({ scheduleId, pause }) =>
      Effect.gen(function* () {
        yield* seed();
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        const sql = yield* SqlClient.SqlClient;
        const message = (id: string) =>
          stored(id, "chat-lead-a").pipe(Effect.andThen(event(id, "chat.message")));
        const ids = (events: ReadonlyArray<{ readonly eventId: string }>) =>
          events.map((entry) => entry.eventId);
        yield* queue.enqueue(
          yield* decodeEvent({
            _tag: "pulse",
            eventId: "morning",
            orgId: "a",
            agentId: "lead-a",
            receivedAt: DateTime.formatIso(DateTime.makeUnsafe(yield* Clock.currentTimeMillis)),
            dedupeKey: `checkin:${scheduleId}:2026-11-09`,
            provenance: { _tag: "system" },
            factKeys: [],
            checkIn: { scheduleId, title: "Check-in", what: "Look.", slot: "s" },
          }),
          pause ? { checkInPause: { until: 60 * 60_000 } } : undefined,
        );
        yield* queue.enqueue(yield* message("owner-ask"));
        yield* TestClock.adjust("2 seconds");
        // The owner's message first, on its own; the morning brief right after, alone, though
        // the owner wrote again in the meantime.
        assert.deepStrictEqual(ids(yield* Effect.scoped(queue.claim(input("ask")))), ["owner-ask"]);
        yield* TestClock.adjust("5 seconds");
        yield* queue.enqueue(yield* message("owner-more"));
        yield* finish("ask");
        yield* TestClock.adjust("20 seconds");
        const morning = input("morning");
        assert.deepStrictEqual(ids(yield* Effect.scoped(queue.claim(morning))), ["morning"]);
        yield* sql`UPDATE avalon_wakeups SET run_id = 'run' WHERE wakeup_id = 'morning'`;
        yield* queue.enqueue(yield* message("owner-again"));
        assert.deepStrictEqual(yield* queue.steer(morning), []);
        yield* finish("morning");
        yield* TestClock.adjust("20 seconds");
        assert.deepStrictEqual(ids(yield* Effect.scoped(queue.claim(input("again")))), [
          "owner-more",
          "owner-again",
        ]);
        yield* finish("again");
        // Due in the same second as other news, a reminder still runs apart from it: beside words
        // from outside it would wait for a tap instead of reaching the person it is for.
        yield* queue.enqueue(yield* event("news"));
        yield* queue.enqueue(
          yield* decodeEvent({
            _tag: "deferral.due",
            eventId: "reminder",
            orgId: "a",
            agentId: "lead-a",
            receivedAt: DateTime.formatIso(DateTime.makeUnsafe(yield* Clock.currentTimeMillis)),
            dedupeKey: "reminder",
            provenance: { _tag: "system" },
            subject: { type: "deferral", itemId: "reminder", phase: "due" },
            lateByMs: 0,
          }),
        );
        yield* TestClock.adjust("20 seconds");
        const turns: Array<ReadonlyArray<string>> = [];
        for (const wake of ["one", "two"]) {
          turns.push(ids(yield* Effect.scoped(queue.claim(input(wake)))));
          yield* finish(wake);
        }
        assert.sameDeepMembers(turns, [["news"], ["reminder"]]);
      }).pipe(Effect.provide(layer)),
  );

  // A check-in that enqueue gave a pause waits out the owner's own text in the owner chat; every
  // other event is claimed at `COALESCE(not_before, queued_at)` as before, whoever is talking.
  it.effect.each([
    { tag: "chat.message", held: false },
    { tag: "widget.action", held: false },
    { tag: "github", held: false },
    { tag: "routine", held: false },
    { tag: "record.changed", held: false },
    { tag: "pulse", held: false },
    { tag: "pulse", held: true },
  ])("owner talk holds only a paused check-in: $tag held $held", ({ tag, held }) =>
    Effect.gen(function* () {
      yield* seed();
      const queue = yield* AvalonEventQueue.AvalonEventQueue;
      const sql = yield* SqlClient.SqlClient;
      const MINUTE = 60_000;
      const due = 5 * MINUTE;
      const base =
        tag === "pulse"
          ? yield* decodeEvent({
              _tag: "pulse",
              eventId: "checkin",
              orgId: "a",
              agentId: "lead-a",
              receivedAt: DateTime.formatIso(DateTime.makeUnsafe(0)),
              dedupeKey: "checkin:checkin-evening:2026-11-09",
              provenance: { _tag: "system" },
              factKeys: [],
              checkIn: {
                scheduleId: "checkin-evening",
                title: "Evening",
                what: "Sum up.",
                slot: "s",
              },
            })
          : yield* event(`e-${tag}`, tag);
      yield* queue.enqueue(base, {
        notBefore: due,
        ...(held ? { checkInPause: { until: due + 60 * MINUTE } } : {}),
      });
      yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind,
          author_person_id, author_member_id, author_role, kind, body, mentions_json, status, created_at)
        VALUES ('talk', 'a', 'chat-lead-a', 99, 'human', 'person-lead-a', 'member-lead-a', 'member',
          'text', 'Invented', '[]', 'posted', ${DateTime.formatIso(DateTime.makeUnsafe(due - MINUTE))})`;
      const run = yield* Effect.scoped(
        queue
          .claim(input("turn"))
          .pipe(Effect.zipWith(Clock.currentTimeMillis, (events, at) => ({ at, events }))),
      ).pipe(Effect.forkChild);
      yield* TestClock.adjust(due + 20 * MINUTE);
      const { at, events } = yield* Fiber.join(run);
      assert.strictEqual(at, held ? due + 9 * MINUTE : due);
      assert.deepStrictEqual(
        events.map((entry) => entry.eventId),
        [base.eventId],
      );
      // The pause stays a queue column in all but name: the agent's event never carries it.
      assert.notProperty(events[0], "_checkInPause");
      assert.deepStrictEqual(
        yield* sql`SELECT json_extract(json, '$._checkInPause.until') AS until FROM avalon_events`,
        [{ until: held ? due + 60 * MINUTE : null }],
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect.each([
    {
      name: "gives a message waiting at release the first turn",
      kind: "quiet",
      first: "rhea-more",
    },
    { name: "runs before a message after the cap", kind: "cap", first: "checkin" },
    { name: "uses the original minute at the evening boundary", kind: "evening", first: "checkin" },
  ])("a held check-in $name", ({ kind, first }) =>
    Effect.gen(function* () {
      yield* seed();
      const queue = yield* AvalonEventQueue.AvalonEventQueue;
      const sql = yield* SqlClient.SqlClient;
      const MINUTE = 60_000;
      const evening = kind === "evening";
      // Midnight after New York's 25-hour fall-back day is 05:00 UTC.
      const dayEndsAt = Date.UTC(2026, 10, 2, 5) - 1;
      const due = evening ? Date.UTC(2026, 10, 2, 4, 55) : 15 * MINUTE;
      const scheduleId = evening ? "checkin-evening" : "checkin-morning";
      yield* TestClock.setTime(due - 10 * MINUTE);
      const talk = Effect.fn("test.talk")(function* (id: string) {
        yield* stored(id, "chat-lead-a");
        const at = yield* Clock.currentTimeMillis;
        yield* sql`UPDATE avalon_messages SET created_at = ${DateTime.formatIso(DateTime.makeUnsafe(at))}
          WHERE message_id = ${id}`;
      });
      const claim = (id: string) =>
        Effect.scoped(queue.claim(input(id))).pipe(
          Effect.map((events) => events.map((entry) => entry.eventId)),
        );
      const pulse = {
        _tag: "pulse",
        orgId: "a",
        agentId: "lead-a",
        receivedAt: DateTime.formatIso(DateTime.makeUnsafe(due - 10 * MINUTE)),
        provenance: { _tag: "system" },
      };
      yield* queue.enqueue(
        yield* decodeEvent({
          ...pulse,
          eventId: "checkin",
          dedupeKey: `checkin:${scheduleId}:2026-11-01`,
          factKeys: [],
          checkIn: { scheduleId, title: "Check-in", what: "Look.", slot: "s" },
        }),
        {
          notBefore: due,
          checkInPause: { until: due + 60 * MINUTE, ...(evening ? { dayEndsAt } : {}) },
        },
      );
      yield* queue.enqueue(
        yield* decodeEvent({
          ...pulse,
          eventId: "told",
          dedupeKey: "told",
          factKeys: ["late:tasks:1"],
          chatId: "chat-other",
        }),
      );
      yield* TestClock.adjust(MINUTE);
      yield* talk("rhea-first");
      yield* queue.enqueue(yield* event("rhea-first", "chat.message"));
      yield* TestClock.adjust("2 seconds");
      assert.deepStrictEqual(yield* claim("early"), ["rhea-first"]);
      yield* finish("early");
      assert.deepStrictEqual(yield* claim("busy"), ["told"]);
      yield* sql`UPDATE avalon_wakeups SET run_id = 'run' WHERE wakeup_id = 'busy'`;

      if (kind === "cap") {
        yield* TestClock.setTime(due + 59 * MINUTE);
        yield* talk("rhea-at-cap");
      }
      yield* TestClock.setTime(due + (kind === "cap" ? 61 * MINUTE : 30_000));
      yield* talk("rhea-more");
      yield* queue.enqueue(yield* event("rhea-more", "chat.message"));
      assert.deepStrictEqual(yield* queue.steer(input("busy")), []);

      const claimAt = due + (kind === "cap" ? 62 : evening ? 2 : 11) * MINUTE;
      yield* TestClock.setTime(claimAt);
      yield* finish("busy");
      const run = yield* claim("first").pipe(
        Effect.zipWith(Clock.currentTimeMillis, (ids, at) => ({ at, ids })),
        Effect.forkChild,
      );
      yield* TestClock.adjust(MINUTE);
      assert.deepStrictEqual(yield* Fiber.join(run), { at: claimAt, ids: [first] });
      yield* finish("first");
      assert.deepStrictEqual(yield* claim("second"), [
        first === "checkin" ? "rhea-more" : "checkin",
      ]);
      yield* finish("second");
    }).pipe(Effect.provide(layer)),
  );

  // Each row: a held check-in whose hold released while another lane's turn ran, and the owner's
  // `posts` (a `text` is a line with no event); who goes first once that turn ends.
  it.effect.each([
    {
      name: "gives a message from inside the hold the first turn after the cap",
      due: 15 * ONE_MINUTE,
      posts: [{ id: "ask", at: 65 * ONE_MINUTE, kind: "message" }],
      claimAt: 77 * ONE_MINUTE,
      first: "ask",
    },
    {
      name: "gives a card tap made inside the hold an earlier line began the first turn",
      due: 15 * ONE_MINUTE,
      posts: [
        { id: "said", at: 10 * ONE_MINUTE, kind: "text" },
        { id: "tap", at: 17 * ONE_MINUTE, kind: "tap" },
      ],
      claimAt: 23 * ONE_MINUTE,
      first: "tap",
    },
    {
      name: "runs before a card tap made after an earlier line's pause ended",
      due: 15 * ONE_MINUTE,
      posts: [
        { id: "said", at: 10 * ONE_MINUTE, kind: "text" },
        { id: "tap", at: 21 * ONE_MINUTE, kind: "tap" },
      ],
      claimAt: 23 * ONE_MINUTE,
      first: "checkin",
    },
    {
      name: "counts a pause ending on the evening's last millisecond",
      due: DAY_ENDS - 30 * ONE_MINUTE + 1,
      dayEndsAt: DAY_ENDS,
      posts: [{ id: "ask", at: DAY_ENDS - 10 * ONE_MINUTE, kind: "message" }],
      claimAt: DAY_ENDS,
      first: "ask",
    },
    {
      name: "keeps its minute when the pause ends a millisecond into the next day",
      due: DAY_ENDS - 30 * ONE_MINUTE + 1,
      dayEndsAt: DAY_ENDS,
      posts: [{ id: "ask", at: DAY_ENDS - 10 * ONE_MINUTE + 1, kind: "message" }],
      claimAt: DAY_ENDS + 1,
      first: "checkin",
    },
    {
      name: "keeps its minute once moved past its day",
      due: DAY_ENDS + 5 * ONE_MINUTE,
      until: DAY_ENDS + 30 * ONE_MINUTE,
      dayEndsAt: DAY_ENDS,
      posts: [{ id: "ask", at: DAY_ENDS + 6 * ONE_MINUTE, kind: "message" }],
      claimAt: DAY_ENDS + 8 * ONE_MINUTE,
      first: "checkin",
    },
  ])("a check-in released during another lane's turn $name", (row) =>
    Effect.gen(function* () {
      yield* seed();
      const queue = yield* AvalonEventQueue.AvalonEventQueue;
      // The queue reads only the stored last millisecond; checkIn.ts takes it from endOfDay.
      assert.strictEqual(endOfDay("2026-03-08", "America/New_York"), SHORT_DAY_ENDS);
      yield* TestClock.setTime(row.due - 10 * ONE_MINUTE);
      yield* holdCheckIn({
        due: row.due,
        until: row.until ?? row.due + 60 * ONE_MINUTE,
        ...(row.dayEndsAt === undefined ? {} : { dayEndsAt: row.dayEndsAt }),
      });
      for (const post of row.posts) {
        yield* TestClock.setTime(post.at);
        yield* ownerPosts(post.id, post.kind === "tap" ? "widget_action" : "text");
        if (post.kind !== "text")
          yield* queue.enqueue(
            yield* event(post.id, post.kind === "tap" ? "widget.action" : "chat.message"),
          );
      }
      yield* TestClock.setTime(row.claimAt);
      yield* finish("busy");
      assert.deepStrictEqual(yield* claimAt("first"), { at: row.claimAt, ids: [row.first] });
      yield* finish("first");
      const asked = row.posts.find((post) => post.kind !== "text")!.id;
      assert.deepStrictEqual((yield* claimAt("second")).ids, [
        row.first === "checkin" ? asked : "checkin",
      ]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "a steady stream of the owner's messages holds a check-in no later than its cap and two turns",
    () =>
      Effect.gen(function* () {
        yield* seed();
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        const sql = yield* SqlClient.SqlClient;
        const due = 15 * ONE_MINUTE;
        const until = due + 60 * ONE_MINUTE;
        yield* TestClock.setTime(due - 10 * ONE_MINUTE);
        yield* holdCheckIn({ due, until });
        // A message every minute from the check-in's minute for 90 minutes; each turn takes 90
        // seconds, so one is always waiting when the next turn is claimed.
        let next = due;
        const postThrough = Effect.fn("test.postThrough")(function* (through: number) {
          for (; next <= through && next <= due + 90 * ONE_MINUTE; next += ONE_MINUTE) {
            yield* TestClock.setTime(next);
            yield* ownerPosts(`m-${next / ONE_MINUTE}`, "text");
            yield* queue.enqueue(yield* event(`m-${next / ONE_MINUTE}`, "chat.message"));
          }
        });
        yield* postThrough(due);
        yield* finish("busy");
        const turns: Array<{ at: number; ids: ReadonlyArray<string> }> = [];
        let turn = 0;
        while (
          (yield* sql<{
            n: number;
          }>`SELECT COUNT(*) AS n FROM avalon_events WHERE state = 'queued'`)[0]!.n > 0
        ) {
          const claimed = yield* claimAt(`t-${turn}`);
          turns.push(claimed);
          yield* postThrough(claimed.at + 90_000);
          yield* TestClock.setTime(Math.max(claimed.at + 90_000, yield* Clock.currentTimeMillis));
          yield* finish(`t-${turn++}`);
        }
        const page = turns.findIndex((entry) => entry.ids.includes("checkin"));
        assert.deepStrictEqual(turns[page]!.ids, ["checkin"]);
        assert.isAtMost(turns[page]!.at, until + 2 * (90_000 + ONE_MINUTE));
        // Every message claimed before it was received inside its hold or rode with one that was.
        const before = turns.slice(0, page).flatMap((entry) => entry.ids);
        assert.isTrue(
          before.every((id) => Number(id.slice(2)) * ONE_MINUTE <= until + 2 * ONE_MINUTE),
        );
        assert.isTrue(turns.slice(page + 1).every((entry) => !entry.ids.includes("checkin")));
      }).pipe(Effect.provide(layer)),
  );

  it.effect("another agent's messages neither wait for a held check-in nor move its pause", () =>
    Effect.gen(function* () {
      yield* seed();
      yield* seed("a", "lead-b");
      const queue = yield* AvalonEventQueue.AvalonEventQueue;
      const due = 15 * ONE_MINUTE;
      yield* TestClock.setTime(due - 10 * ONE_MINUTE);
      yield* holdCheckIn({ due, until: due + 60 * ONE_MINUTE });
      // The owner's last line in their own chat pauses the check-in until 17 minutes.
      yield* TestClock.setTime(due - 8 * ONE_MINUTE);
      yield* ownerPosts("said", "text");
      // The same person's text in lead-b's chat, and lead-b's owner asking lead-b.
      yield* TestClock.setTime(due + ONE_MINUTE);
      yield* ownerPosts("elsewhere", "text", "chat-lead-b");
      yield* ownerPosts("b-ask", "text", "chat-lead-b", "person-lead-b");
      yield* queue.enqueue(yield* event("b-ask", "chat.message", "a", "lead-b"));
      const other = yield* Effect.scoped(queue.claim(input("b-turn", "a", "lead-b"))).pipe(
        Effect.zipWith(Clock.currentTimeMillis, (events, at) => ({
          at,
          ids: events.map((entry) => entry.eventId),
        })),
        Effect.forkChild,
      );
      yield* TestClock.adjust("2 seconds");
      // Its own owner burst only: it never waits on lead-a.
      assert.deepStrictEqual(yield* Fiber.join(other), {
        at: due + ONE_MINUTE + 300,
        ids: ["b-ask"],
      });
      yield* TestClock.setTime(due + 3 * ONE_MINUTE);
      yield* ownerPosts("tap", "widget_action");
      yield* queue.enqueue(yield* event("tap", "widget.action"));
      yield* TestClock.setTime(due + 5 * ONE_MINUTE);
      yield* finish("busy");
      assert.deepStrictEqual((yield* claimAt("first")).ids, ["checkin"]);
      yield* finish("first");
      assert.deepStrictEqual((yield* claimAt("second")).ids, ["tap"]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "a restart mid-hold or mid-claim runs the waiting message, then the check-in, each once",
    () =>
      Effect.gen(function* () {
        yield* seed();
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        const sql = yield* SqlClient.SqlClient;
        const due = 15 * ONE_MINUTE;
        const orgId = AvalonOrgId.make("a");
        yield* TestClock.setTime(due - 10 * ONE_MINUTE);
        yield* holdCheckIn({ due, until: due + 60 * ONE_MINUTE });
        yield* TestClock.setTime(due + 30_000);
        yield* ownerPosts("ask", "text");
        yield* queue.enqueue(yield* event("ask", "chat.message"));
        yield* TestClock.setTime(due + 11 * ONE_MINUTE);
        // Restart while the other lane's turn ran: start-up recovery puts it back.
        yield* Effect.gen(function* () {
          const restarted = yield* AvalonEventQueue.AvalonEventQueue;
          assert.strictEqual(
            yield* restarted.requeueUnfinished(orgId, AvalonWakeupId.make("busy")),
            1,
          );
          assert.deepStrictEqual(
            (yield* Effect.scoped(restarted.claim(input("claimed")))).map((e) => e.eventId),
            ["ask"],
          );
        }).pipe(Effect.provide(AvalonEventQueue.layer));
        // Restart again before that turn's run started.
        yield* Effect.gen(function* () {
          const restarted = yield* AvalonEventQueue.AvalonEventQueue;
          assert.strictEqual(
            yield* restarted.requeueUnfinished(orgId, AvalonWakeupId.make("claimed")),
            1,
          );
          const ids = (id: string) =>
            Effect.scoped(restarted.claim(input(id))).pipe(
              Effect.map((events) => events.map((entry) => entry.eventId)),
            );
          assert.deepStrictEqual(yield* ids("again"), ["ask"]);
          yield* restarted.finish({
            orgId,
            wakeupId: AvalonWakeupId.make("again"),
            status: "completed",
          });
          assert.deepStrictEqual(yield* ids("page"), ["checkin"]);
          yield* restarted.finish({
            orgId,
            wakeupId: AvalonWakeupId.make("page"),
            status: "completed",
          });
          assert.deepStrictEqual(yield* ids("rest"), ["told"]);
          yield* restarted.finish({
            orgId,
            wakeupId: AvalonWakeupId.make("rest"),
            status: "completed",
          });
        }).pipe(Effect.provide(AvalonEventQueue.layer));
        assert.deepStrictEqual(
          yield* sql`SELECT event_id, state, wakeup_id FROM avalon_events ORDER BY event_id`,
          [
            { event_id: "ask", state: "done", wakeup_id: "again" },
            { event_id: "checkin", state: "done", wakeup_id: "page" },
            { event_id: "told", state: "done", wakeup_id: "rest" },
          ],
        );
      }).pipe(Effect.provide(layer)),
  );

  // Who shares a turn with whom when a held check-in has every other kind beside it in the owner's lane.
  it.effect.each([
    {
      name: "a card tap from before its minute",
      post: { id: "tap", at: 7 * ONE_MINUTE, kind: "tap" },
      claimAt: 16 * ONE_MINUTE,
      turns: [["tap", "remind", "mail", "push"], ["checkin"]],
    },
    {
      name: "a message waiting at its release",
      post: { id: "ask", at: 15 * ONE_MINUTE + 30_000, kind: "message" },
      claimAt: 26 * ONE_MINUTE,
      turns: [["ask", "remind", "mail", "push"], ["checkin"]],
    },
    {
      name: "only a message after its cap",
      post: { id: "ask", at: 76 * ONE_MINUTE, kind: "message" },
      claimAt: 77 * ONE_MINUTE,
      turns: [["remind", "checkin", "mail", "push"], ["ask"]],
    },
  ])(
    "a held check-in beside a reminder, mail and GitHub, with $name",
    ({ post, claimAt: at, turns }) =>
      Effect.gen(function* () {
        yield* seed();
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        const due = 15 * ONE_MINUTE;
        yield* TestClock.setTime(due - 10 * ONE_MINUTE);
        yield* holdCheckIn({ due, until: due + 60 * ONE_MINUTE });
        yield* TestClock.setTime(due - 9 * ONE_MINUTE);
        yield* queue.enqueue(yield* event("remind", "deferral.due"));
        yield* queue.enqueue(yield* event("push"));
        yield* queue.enqueue(
          yield* decodeEvent({
            _tag: "pulse",
            eventId: "mail",
            orgId: "a",
            agentId: "lead-a",
            receivedAt: DateTime.formatIso(DateTime.makeUnsafe(yield* Clock.currentTimeMillis)),
            dedupeKey: "mail",
            provenance: { _tag: "system" },
            factKeys: [],
            outside: [
              {
                source: "mail",
                connection: "Google",
                id: "t-1",
                thread: "t-1",
                at: "Mon, 16 Nov 2026 10:41:00 +0000",
                who: "arjun@tidewater.example",
                subject: "Invented quote",
                where: null,
              },
            ],
          }),
        );
        yield* TestClock.setTime(post.at);
        yield* ownerPosts(post.id, post.kind === "tap" ? "widget_action" : "text");
        yield* queue.enqueue(
          yield* event(post.id, post.kind === "tap" ? "widget.action" : "chat.message"),
        );
        yield* TestClock.setTime(at);
        yield* finish("busy");
        assert.deepStrictEqual((yield* claimAt("one")).ids, turns[0]);
        yield* finish("one");
        assert.deepStrictEqual((yield* claimAt("two")).ids, turns[1]);
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "a retry or quiet-hours move keeps a check-in's pause cap: held within it, never past it, run once",
    () =>
      Effect.gen(function* () {
        yield* seed();
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        const sql = yield* SqlClient.SqlClient;
        const MINUTE = 60_000;
        const talk = (id: string, at: number) =>
          sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind,
            author_person_id, author_member_id, author_role, kind, body, mentions_json, status, created_at)
          VALUES (${id}, 'a', 'chat-lead-a', (SELECT COALESCE(MAX(seq), 0) + 1 FROM avalon_messages),
            'human', 'person-lead-a', 'member-lead-a', 'member', 'text', 'Invented', '[]', 'posted',
            ${DateTime.formatIso(DateTime.makeUnsafe(at))})`;
        const claimAt = (id: string) =>
          Effect.scoped(
            queue.claim(input(id)).pipe(
              Effect.zipWith(Clock.currentTimeMillis, (events, at) => ({
                at,
                ids: events.map((entry) => entry.eventId),
              })),
            ),
          ).pipe(Effect.forkChild);
        yield* queue.enqueue(
          yield* decodeEvent({
            _tag: "pulse",
            eventId: "checkin",
            orgId: "a",
            agentId: "lead-a",
            receivedAt: DateTime.formatIso(DateTime.makeUnsafe(0)),
            dedupeKey: "checkin:checkin-morning:2026-11-09",
            provenance: { _tag: "system" },
            factKeys: [],
            checkIn: { scheduleId: "checkin-morning", title: "Morning", what: "Look.", slot: "s" },
          }),
          { checkInPause: { until: 60 * MINUTE } },
        );
        yield* TestClock.adjust(3 * MINUTE);
        const first = yield* claimAt("first");
        yield* TestClock.adjust(MINUTE);
        assert.deepStrictEqual(yield* Fiber.join(first), { at: 3 * MINUTE, ids: ["checkin"] });
        // A failed start goes back with a later `not_before`; the owner writes just before it.
        yield* queue.release({
          orgId: AvalonOrgId.make("a"),
          wakeupId: AvalonWakeupId.make("first"),
          countAttempt: true,
          notBefore: 30 * MINUTE,
        });
        yield* talk("before-retry", 29 * MINUTE);
        const retry = yield* claimAt("retry");
        yield* TestClock.adjust(40 * MINUTE);
        assert.deepStrictEqual(yield* Fiber.join(retry), { at: 39 * MINUTE, ids: ["checkin"] });
        // Moved past its cap: it runs at its new minute, live talk or not.
        yield* queue.release({
          orgId: AvalonOrgId.make("a"),
          wakeupId: AvalonWakeupId.make("retry"),
          countAttempt: true,
          notBefore: 90 * MINUTE,
        });
        yield* talk("past-cap", 89 * MINUTE);
        const late = yield* claimAt("late");
        yield* TestClock.adjust(60 * MINUTE);
        assert.deepStrictEqual(yield* Fiber.join(late), { at: 90 * MINUTE, ids: ["checkin"] });
        yield* finish("late");
        assert.deepStrictEqual(
          yield* sql`SELECT state, attempts FROM avalon_events WHERE event_id = 'checkin'`,
          [{ state: "done", attempts: 2 }],
        );
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "a teammate's own check-in is claimed and runs; the owner's check-in behind it runs too",
    () =>
      Effect.gen(function* () {
        yield* seed();
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at)
        VALUES ('mate', 'a', 'mate', 'Mate', '2026-11-07T00:00:00.000Z')`;
        yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, direct_key, last_seq, created_at)
        VALUES ('chat-mate', 'a', 'direct', 'mate:lead-a', 0, '2026-11-07T00:00:00.000Z')`;
        const checkIn = (id: string, scheduleId: string, mine: boolean) =>
          Effect.gen(function* () {
            return yield* decodeEvent({
              _tag: "pulse",
              eventId: id,
              orgId: "a",
              agentId: "lead-a",
              receivedAt: DateTime.formatIso(DateTime.makeUnsafe(yield* Clock.currentTimeMillis)),
              dedupeKey: id,
              provenance: { _tag: "system" },
              factKeys: [],
              ...(mine
                ? {
                    chatId: "chat-mate",
                    origin: { agentId: "lead-a", chatId: "chat-mate", personId: "mate" },
                  }
                : {}),
              checkIn: { scheduleId, title: "Check-in", what: "Check in.", slot: "2026-11-16" },
            });
          });
        yield* queue.enqueue(yield* checkIn("mate-check", "mate-own-check", true));
        yield* TestClock.adjust("1 second");
        yield* queue.enqueue(yield* checkIn("owner-check", "checkin-afternoon", false));
        yield* TestClock.adjust("3 minutes");
        const ids = (events: ReadonlyArray<{ readonly eventId: string }>) =>
          events.map((entry) => entry.eventId);
        assert.deepStrictEqual(ids(yield* Effect.scoped(queue.claim(input("mate-turn")))), [
          "mate-check",
        ]);
        yield* finish("mate-turn");
        yield* TestClock.adjust("20 seconds");
        assert.deepStrictEqual(ids(yield* Effect.scoped(queue.claim(input("owner-turn")))), [
          "owner-check",
        ]);
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "a teammate's check-in waits on their own chat, never on the owner typing in theirs",
    () =>
      Effect.gen(function* () {
        yield* seed();
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at)
        VALUES ('mate', 'a', 'mate', 'Mate', '2026-11-07T00:00:00.000Z')`;
        yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, direct_key, last_seq, created_at)
        VALUES ('chat-mate', 'a', 'direct', 'mate:lead-a', 0, '2026-11-07T00:00:00.000Z')`;
        const due = Date.UTC(2026, 10, 2, 9);
        yield* TestClock.setTime(due - 10 * ONE_MINUTE);
        yield* queue.enqueue(
          yield* decodeEvent({
            _tag: "pulse",
            eventId: "mate-check",
            orgId: "a",
            agentId: "lead-a",
            receivedAt: DateTime.formatIso(DateTime.makeUnsafe(yield* Clock.currentTimeMillis)),
            dedupeKey: "checkin:mate-own:2026-11-02",
            provenance: { _tag: "system" },
            factKeys: [],
            chatId: "chat-mate",
            origin: { agentId: "lead-a", chatId: "chat-mate", personId: "mate" },
            checkIn: {
              scheduleId: "mate-own",
              title: "Mine",
              what: "Mine.",
              slot: "s",
              day: "2026-11-02",
            },
          }),
          { notBefore: due, checkInPause: { until: due + 60 * ONE_MINUTE } },
        );
        yield* TestClock.setTime(due + ONE_MINUTE);
        yield* ownerPosts("owner-typing", "text");
        yield* TestClock.setTime(due + 2 * ONE_MINUTE);
        assert.deepStrictEqual(yield* claimAt("mate-turn"), {
          at: due + 2 * ONE_MINUTE,
          ids: ["mate-check"],
        });
      }).pipe(Effect.provide(layer)),
  );

  it.effect("an event no claim can take never holds up the one behind it", () =>
    Effect.gen(function* () {
      yield* seed();
      const queue = yield* AvalonEventQueue.AvalonEventQueue;
      const sql = yield* SqlClient.SqlClient;
      // Deliberately unclaimable: the claim's update silently passes this row by.
      yield* sql`CREATE TRIGGER test_stuck BEFORE UPDATE OF state ON avalon_events
        WHEN OLD.event_id = 'stuck' BEGIN SELECT RAISE(IGNORE); END`;
      yield* queue.enqueue(yield* event("stuck"));
      yield* TestClock.adjust("1 second");
      yield* queue.enqueue(
        yield* decodeEvent({
          _tag: "bills.read",
          eventId: "behind",
          orgId: "a",
          agentId: "lead-a",
          receivedAt: DateTime.formatIso(DateTime.makeUnsafe(yield* Clock.currentTimeMillis)),
          dedupeKey: "behind",
          provenance: { _tag: "system" },
          chatId: "chat-lead-a",
          batchId: "b-1",
          bills: ["a".repeat(64)],
        }),
      );
      yield* TestClock.adjust("3 minutes");
      const claimed = yield* Effect.scoped(queue.claim(input("behind-turn")));
      assert.deepStrictEqual(
        claimed.map((entry) => entry.eventId),
        ["behind"],
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "sets unreadable events aside, runs the rest and names them until someone is told",
    () =>
      Effect.gen(function* () {
        yield* seed();
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        const sql = yield* SqlClient.SqlClient;
        const { orgId, agentId } = input("first");
        const ids = (events: ReadonlyArray<{ readonly eventId: string }>) =>
          events.map((entry) => entry.eventId);
        const damage = (id: string) =>
          sql`UPDATE avalon_events SET json = json_remove(json, '$.receivedAt') WHERE event_id = ${id}`;
        const untold = Effect.map(queue.unreadable(orgId), (rows) =>
          rows.flatMap((row) => ids(row.events)),
        );

        yield* queue.enqueue(yield* event("bad-push"));
        yield* queue.enqueue(yield* event("push"));
        yield* damage("bad-push");
        yield* TestClock.adjust("20 seconds");
        assert.deepStrictEqual(ids(yield* Effect.scoped(queue.claim(input("first")))), ["push"]);
        assert.deepStrictEqual(yield* untold, ["bad-push"]);

        yield* sql`UPDATE avalon_wakeups SET run_id = 'run' WHERE wakeup_id = 'first'`;
        for (const id of ["bad-ask", "ask"]) {
          yield* stored(id, "chat-lead-a");
          yield* queue.enqueue(yield* event(id, "chat.message"));
        }
        yield* damage("bad-ask");
        // A steer joins only a turn someone asked for.
        yield* sql`UPDATE avalon_events SET tag = 'chat.message',
          json = json_set(json, '$.messageId', 'ask', '$.chatId', 'chat-lead-a') WHERE event_id = 'push'`;
        assert.deepStrictEqual(ids(yield* queue.steer(input("first"))), ["ask"]);
        assert.deepStrictEqual(yield* sql`SELECT event_ids FROM avalon_wakeups`, [
          { event_ids: '["push","ask"]' },
        ]);
        yield* sql`UPDATE avalon_events SET tag = 'github' WHERE event_id = 'push'`;

        // A restart gives back what the turn held, never what it set aside.
        yield* queue.requeueUnfinished(orgId, AvalonWakeupId.make("first"));
        assert.deepStrictEqual(yield* untold, ["bad-ask", "bad-push"]);
        yield* TestClock.adjust("20 seconds");
        assert.deepStrictEqual(ids(yield* Effect.scoped(queue.claim(input("again")))), [
          "ask",
          "push",
        ]);
        yield* finish("again");

        // Nothing readable: no turn starts, and the same claim takes the next work.
        yield* queue.enqueue(yield* event("alone"));
        yield* sql`UPDATE avalon_events SET json = 'not json' WHERE event_id = 'alone'`;
        assert.deepStrictEqual(yield* queue.readyLeads(orgId), []);
        yield* queue.enqueue(yield* event("alone-too"));
        yield* damage("alone-too");
        yield* TestClock.adjust("20 seconds");
        const waiting = yield* Effect.scoped(queue.claim(input("last"))).pipe(Effect.forkChild);
        yield* TestClock.adjust("1 second");
        assert.deepStrictEqual(
          yield* sql`SELECT 1 FROM avalon_wakeups WHERE wakeup_id = 'last'`,
          [],
        );
        yield* queue.enqueue(yield* event("next"));
        yield* TestClock.adjust("20 seconds");
        assert.deepStrictEqual(ids(yield* Fiber.join(waiting)), ["next"]);
        assert.deepStrictEqual(yield* untold, ["alone", "alone-too", "bad-ask", "bad-push"]);

        // Told once, then tried once more when someone asks, and let go.
        yield* queue.hold(orgId, agentId, "trouble", [AvalonEventId.make("bad-push")]);
        assert.deepStrictEqual(yield* untold, ["alone", "alone-too", "bad-ask"]);
        yield* finish("last");
        yield* queue.wake(orgId, [AvalonEventId.make("bad-push")]);
        yield* queue.enqueue(yield* event("after"));
        yield* TestClock.adjust("20 seconds");
        assert.deepStrictEqual(ids(yield* Effect.scoped(queue.claim(input("after")))), ["after"]);
        assert.deepStrictEqual(
          yield* sql`SELECT state FROM avalon_events WHERE event_id = 'bad-push'`,
          [{ state: "expired" }],
        );
      }).pipe(Effect.provide(layer)),
  );

  it.effect("bills to read run alone, and no message is steered into their turn", () =>
    Effect.gen(function* () {
      yield* seed();
      const queue = yield* AvalonEventQueue.AvalonEventQueue;
      const sql = yield* SqlClient.SqlClient;
      const ids = (events: ReadonlyArray<{ readonly eventId: string }>) =>
        events.map((entry) => entry.eventId);
      const system = (id: string, extra: Record<string, unknown>) =>
        Effect.gen(function* () {
          return yield* decodeEvent({
            eventId: id,
            orgId: "a",
            agentId: "lead-a",
            receivedAt: DateTime.formatIso(DateTime.makeUnsafe(yield* Clock.currentTimeMillis)),
            dedupeKey: id,
            provenance: { _tag: "system" },
            ...extra,
          });
        });
      yield* queue.enqueue(
        yield* system("bills", {
          _tag: "bills.read",
          chatId: "chat-lead-a",
          batchId: "b-1",
          bills: ["a".repeat(64)],
        }),
      );
      yield* TestClock.adjust("1 second");
      // Another notice of the same priority, for the same agent: it never rides along.
      yield* queue.enqueue(
        yield* system("stale", { _tag: "watchdog", finding: "A note is stale.", itemIds: [] }),
      );
      yield* TestClock.adjust("3 minutes");
      const turn = input("bills-turn");
      assert.deepStrictEqual(ids(yield* Effect.scoped(queue.claim(turn))), ["bills"]);
      yield* sql`UPDATE avalon_wakeups SET run_id = 'run' WHERE wakeup_id = 'bills-turn'`;
      // The owner writes to the reader meanwhile: a turn of its own, never this one.
      yield* queue.enqueue(
        yield* stored("owner-ask", "chat-lead-a").pipe(
          Effect.andThen(event("owner-ask", "chat.message")),
        ),
      );
      assert.deepStrictEqual(yield* queue.steer(turn), []);
      yield* finish("bills-turn");
      yield* TestClock.adjust("20 seconds");
      // The notice the bills turn left rides with the owner's message, as notices do.
      assert.deepStrictEqual(ids(yield* Effect.scoped(queue.claim(input("ask")))), [
        "owner-ask",
        "stale",
      ]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("claims one chat per wake-up and steers only that chat's human messages into it", () =>
    Effect.gen(function* () {
      yield* seed();
      const queue = yield* AvalonEventQueue.AvalonEventQueue;
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, last_seq, created_at)
        VALUES ('chat-other', 'a', 'team_group', 0, '2026-11-07T00:00:00.000Z')`;
      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at)
        VALUES ('teammate', 'a', 'teammate', 'Teammate', '2026-11-07T00:00:00.000Z')`;
      yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
        VALUES ('teammate-member', 'a', 'chat-lead-a', 'person', 'teammate', 'member', '2026-11-07T00:00:00.000Z')`;
      const message = (id: string, chatId: string) =>
        stored(id, chatId).pipe(
          Effect.andThen(event(id, "chat.message")),
          Effect.map((base) => ({ ...base, chatId: AvalonChatId.make(chatId) })),
        );
      const ids = (events: ReadonlyArray<{ readonly eventId: string }>) =>
        events.map((entry) => entry.eventId);
      yield* queue.enqueue(yield* message("owner-ask", "chat-lead-a"));
      yield* queue.enqueue(yield* message("other-ask", "chat-other"));
      yield* queue.enqueue(yield* event("push"));
      yield* TestClock.adjust("2 seconds");
      const first = input("lane-a");
      // The notice shares the owner's chat, so it rides along; the other chat waits.
      assert.deepStrictEqual(ids(yield* Effect.scoped(queue.claim(first))), ["owner-ask", "push"]);
      assert.deepStrictEqual(yield* queue.steer(first), [], "nothing to steer before the run");
      yield* sql`UPDATE avalon_wakeups SET run_id = 'run' WHERE wakeup_id = 'lane-a'`;
      yield* queue.enqueue(yield* message("owner-again", "chat-lead-a"));
      yield* stored("member-again", "chat-lead-a", "teammate");
      const member = {
        ...(yield* event("member-again", "chat.message")),
        provenance: {
          _tag: "human" as const,
          personId: AvalonPersonId.make("teammate"),
          memberId: AvalonMemberId.make("teammate-member"),
        },
      };
      yield* queue.enqueue(member);
      yield* queue.enqueue(yield* message("other-again", "chat-other"));
      yield* queue.enqueue(yield* event("later-push"));
      const steered = yield* queue.steer(first);
      // Only the owner asked this turn, so a teammate's message would lower what it runs as: it
      // waits for a wake-up of its own.
      assert.deepStrictEqual(ids(steered), ["owner-again"]);
      assert.strictEqual(steered[0]?.priority, "P0");
      assert.deepStrictEqual(
        yield* sql`SELECT event_ids FROM avalon_wakeups WHERE wakeup_id = 'lane-a'`,
        [{ event_ids: '["owner-ask","push","owner-again"]' }],
      );
      assert.deepStrictEqual(yield* queue.steer(first), []);
      yield* finish("lane-a");
      yield* TestClock.adjust("20 seconds");
      assert.deepStrictEqual(ids(yield* Effect.scoped(queue.claim(input("lane-b")))), [
        "other-ask",
        "other-again",
      ]);
      yield* finish("lane-b");
      const later = yield* Effect.scoped(queue.claim(input("lane-c")));
      assert.deepStrictEqual(ids(later), ["later-push", "member-again"]);
      // The member's event is claimed as it came in: a later wake-up adds no authority.
      const memberClaimed = later.find((entry) => entry.eventId === "member-again");
      assert.deepStrictEqual(memberClaimed?.provenance, member.provenance);
      assert.strictEqual(memberClaimed?.priority, "P2");
    }).pipe(Effect.provide(layer)),
  );

  it.effect.each([[false], [true]] as const)(
    "takes a teammate's queued message before an owner's later message (steering: %s)",
    ([steering]) =>
      Effect.gen(function* () {
        yield* seed();
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, last_seq, created_at)
        VALUES ('chat-teammate', 'a', 'team_group', 0, '2026-11-07T00:00:00.000Z')`;
        yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at)
        VALUES ('teammate', 'a', 'teammate', 'Teammate', '2026-11-07T00:00:00.000Z')`;
        yield* ownerPosts("busy", "text");
        yield* queue.enqueue(yield* event("busy", "chat.message"));
        yield* TestClock.adjust("300 millis");
        const active = input("busy");
        yield* Effect.scoped(queue.claim(active));
        yield* sql`UPDATE avalon_wakeups SET run_id = 'run' WHERE wakeup_id = 'busy'`;

        yield* ownerPosts("teammate-first", "text", "chat-teammate", "teammate");
        yield* queue.enqueue(
          yield* decodeEvent({
            ...(yield* event("teammate-first", "chat.message")),
            chatId: "chat-teammate",
            receivedAt: DateTime.formatIso(yield* DateTime.now),
            provenance: { _tag: "human", personId: "teammate", memberId: "chat-teammate-teammate" },
          }),
        );
        yield* TestClock.adjust("1 second");
        yield* ownerPosts("owner-second", "text");
        yield* queue.enqueue(yield* event("owner-second", "chat.message"));
        const steered = steering ? yield* queue.steer(active) : [];
        yield* finish("busy");
        yield* TestClock.adjust("300 millis");
        const next = yield* Effect.scoped(queue.claim(input("next")));
        assert.deepStrictEqual(
          {
            steers: steered.map((entry) => entry.eventId),
            next: next.map((entry) => entry.eventId),
          },
          { steers: [], next: ["teammate-first"] },
        );
        yield* finish("next");
        const owner = yield* Effect.scoped(queue.claim(input("after")));
        assert.deepStrictEqual(
          owner.map((entry) => [entry.eventId, entry.priority]),
          [["owner-second", "P0"]],
        );
      }).pipe(Effect.provide(layer)),
  );

  it.effect("leaves a later message queued after a person's Stop, including on restart", () =>
    Effect.gen(function* () {
      yield* seed();
      const queue = yield* AvalonEventQueue.AvalonEventQueue;
      const sql = yield* SqlClient.SqlClient;
      const ask = (id: string) =>
        stored(id, "chat-lead-a").pipe(Effect.andThen(event(id, "chat.message")));
      yield* queue.enqueue(yield* ask("stopped"));
      yield* TestClock.adjust("2 seconds");
      const turn = input("stopped-turn");
      yield* Effect.scoped(queue.claim(turn));
      yield* sql`UPDATE avalon_wakeups SET run_id = 'run' WHERE wakeup_id = ${turn.wakeupId}`;
      yield* sql`UPDATE avalon_events SET state = 'done', json = json_set(json, '$._personStopped', 1)
        WHERE org_id = ${turn.orgId} AND wakeup_id = ${turn.wakeupId}`;
      yield* queue.enqueue(yield* ask("after-stop"));
      yield* Effect.gen(function* () {
        const restarted = yield* AvalonEventQueue.AvalonEventQueue;
        assert.deepStrictEqual(
          (yield* restarted.steer(turn)).map((e) => e.eventId),
          [],
        );
        assert.strictEqual(yield* restarted.requeueUnfinished(turn.orgId, turn.wakeupId), 0);
        yield* TestClock.adjust("2 seconds");
        const claimed = yield* Effect.scoped(restarted.claim(input("next-turn")));
        assert.deepStrictEqual(
          claimed.map((e) => e.eventId),
          ["after-stop"],
        );
        assert.deepStrictEqual(
          yield* sql`SELECT state, wakeup_id, attempts FROM avalon_events
          WHERE event_id = 'stopped'`,
          [{ state: "done", wakeup_id: turn.wakeupId, attempts: 0 }],
        );
      }).pipe(Effect.provide(AvalonEventQueue.layer));
    }).pipe(Effect.provide(layer)),
  );

  it.effect("a split retry neither steers into an ordinary turn nor accepts a steer", () =>
    Effect.gen(function* () {
      yield* seed();
      const queue = yield* AvalonEventQueue.AvalonEventQueue;
      const sql = yield* SqlClient.SqlClient;
      const message = (id: string) =>
        stored(id, "chat-lead-a").pipe(Effect.andThen(event(id, "chat.message")));
      yield* TestClock.adjust("1 second");
      yield* queue.enqueue(yield* message("first"));
      yield* queue.enqueue(yield* message("second"));
      yield* TestClock.adjust("2 seconds");
      const batch = input("batch");
      const claimIds = (turn: ReturnType<typeof input>) =>
        Effect.scoped(queue.claim(turn)).pipe(Effect.map((events) => events.map((e) => e.eventId)));
      assert.deepStrictEqual(yield* claimIds(batch), ["first", "second"]);
      const failed = yield* queue.finish({ ...batch, status: "failed" });
      assert.strictEqual(failed.retryInMs, 15_000);
      yield* queue.enqueue({ ...(yield* message("fresh")), receivedAt: DateTime.makeUnsafe(0) });
      yield* TestClock.adjust("2 seconds");
      const ordinary = input("ordinary");
      assert.deepStrictEqual(yield* claimIds(ordinary), ["fresh"]);
      yield* sql`UPDATE avalon_wakeups SET run_id = 'ordinary-run' WHERE wakeup_id = 'ordinary'`;
      assert.deepStrictEqual(yield* queue.steer(ordinary), []);
      yield* finish("ordinary");
      const solo = input("solo");
      assert.deepStrictEqual(yield* claimIds(solo), ["first"]);
      yield* sql`UPDATE avalon_wakeups SET run_id = 'solo-run' WHERE wakeup_id = 'solo'`;
      yield* queue.enqueue(yield* message("new-request"));
      assert.deepStrictEqual(yield* queue.steer(solo), []);
      yield* finish("solo");
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "steers a teammate only into a turn a teammate asked, and nothing into an aborted one",
    () =>
      Effect.gen(function* () {
        yield* seed();
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at)
        VALUES ('teammate', 'a', 'teammate', 'Teammate', '2026-11-07T00:00:00.000Z')`;
        const ids = (events: ReadonlyArray<{ readonly eventId: string }>) =>
          events.map((entry) => entry.eventId);
        const says = (id: string, personId: string) =>
          stored(id, "chat-lead-a", personId).pipe(
            Effect.andThen(event(id, "chat.message")),
            Effect.map((base) => ({
              ...base,
              provenance: {
                _tag: "human" as const,
                personId: AvalonPersonId.make(personId),
                memberId: AvalonMemberId.make(`member-${personId}`),
              },
            })),
          );
        yield* queue.enqueue(yield* says("teammate-ask", "teammate"));
        yield* TestClock.adjust("20 seconds");
        const turn = input("shared");
        assert.deepStrictEqual(ids(yield* Effect.scoped(queue.claim(turn))), ["teammate-ask"]);
        yield* sql`UPDATE avalon_wakeups SET run_id = 'run' WHERE wakeup_id = 'shared'`;
        yield* queue.enqueue(yield* says("teammate-again", "teammate"));
        yield* queue.enqueue(yield* says("owner-adds", "person-lead-a"));
        // A passed-on request keeps its own origin, and a message no longer stored was cleared.
        const relayed = yield* says("relayed", "person-lead-a");
        if (relayed._tag !== "chat.message") return assert.fail("expected a chat message");
        yield* queue.enqueue({
          ...relayed,
          origin: {
            agentId: AvalonAgentId.make("lead-a"),
            chatId: AvalonChatId.make("chat-lead-a"),
          },
        });
        yield* queue.enqueue(yield* event("unstored", "chat.message"));
        // The turn already runs at the teammate's level: neither message lowers it.
        assert.deepStrictEqual(ids(yield* queue.steer(turn)), ["owner-adds", "teammate-again"]);
        yield* sql`UPDATE avalon_wakeups SET aborted_at = 1 WHERE wakeup_id = 'shared'`;
        yield* queue.enqueue(yield* says("after-join", "person-lead-a"));
        assert.deepStrictEqual(yield* queue.steer(turn), []);
        assert.deepStrictEqual(
          yield* sql`SELECT event_id, state FROM avalon_events WHERE state = 'queued' ORDER BY event_id`,
          ["after-join", "relayed", "unstored"].map((id) => ({
            event_id: id,
            state: "queued",
          })),
        );
      }).pipe(Effect.provide(layer)),
  );

  it.effect("who adds to a running turn goes by owner level now, never by owning the agent", () =>
    Effect.gen(function* () {
      yield* seed();
      const queue = yield* AvalonEventQueue.AvalonEventQueue;
      const sql = yield* SqlClient.SqlClient;
      // Tara owns the agent but is a teammate now; Rhea is the owner, Cora a co-owner.
      yield* sql`UPDATE avalon_people SET access = 'member' WHERE person_id = 'person-lead-a'`;
      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, access, created_at)
          VALUES ('rhea', 'a', 'rhea', 'Rhea', 'owner', '2026-11-07T00:00:00.000Z'),
            ('cora', 'a', 'cora', 'Cora', 'co_owner', '2026-11-07T00:00:00.000Z'),
            ('mate', 'a', 'mate', 'Mate', 'member', '2026-11-07T00:00:00.000Z'),
            ('mate2', 'a', 'mate2', 'Mate Two', 'member', '2026-11-07T00:00:00.000Z')`;
      const ids = (events: ReadonlyArray<{ readonly eventId: string }>) =>
        events.map((entry) => entry.eventId);
      const says = (id: string, personId: string) =>
        Effect.gen(function* () {
          yield* stored(id, "chat-lead-a", personId);
          const [member] = yield* sql<{ memberId: string }>`SELECT member_id AS "memberId"
              FROM avalon_chat_members WHERE chat_id = 'chat-lead-a' AND person_id = ${personId}`;
          return {
            ...(yield* event(id, "chat.message")),
            provenance: {
              _tag: "human" as const,
              personId: AvalonPersonId.make(personId),
              memberId: AvalonMemberId.make(member!.memberId),
            },
          };
        });
      let turns = 0;
      // One running turn started by `starter`, then each of `others` posts; what joins it.
      const joined = (starter: string, others: ReadonlyArray<string>) =>
        Effect.gen(function* () {
          turns += 1;
          const wakeupId = `turn-${turns}`;
          yield* queue.enqueue(yield* says(`${wakeupId}-ask`, starter));
          yield* TestClock.adjust("20 seconds");
          const turn = input(wakeupId);
          assert.deepStrictEqual(ids(yield* Effect.scoped(queue.claim(turn))), [`${wakeupId}-ask`]);
          yield* sql`UPDATE avalon_wakeups SET run_id = 'run' WHERE wakeup_id = ${wakeupId}`;
          for (const person of others)
            yield* queue.enqueue(yield* says(`${wakeupId}-${person}`, person));
          const steered = ids(yield* queue.steer(turn));
          yield* finish(wakeupId);
          // What didn't join waits, and is the next turn.
          const [waiting] = yield* sql<{ n: number }>`SELECT COUNT(*) AS n FROM avalon_events
            WHERE state = 'queued'`;
          if (waiting?.n === 0) return { steered, next: [] };
          yield* TestClock.adjust("20 seconds");
          const next = ids(yield* Effect.scoped(queue.claim(input(`${wakeupId}-next`))));
          yield* finish(`${wakeupId}-next`);
          return { steered, next };
        });
      // The agent's owner, now a teammate, joins nothing they didn't start; the owner joins a
      // turn that teammate started.
      const teammateOwner = yield* joined("rhea", ["person-lead-a"]);
      const owner = yield* joined("person-lead-a", ["rhea"]);
      // On a co-owner's agent, a teammate still can't join the owner's turn; the co-owner can.
      yield* sql`UPDATE avalon_agents SET owner_person_id = 'cora' WHERE agent_id = 'lead-a'`;
      const coOwnersAgent = yield* joined("rhea", ["mate", "cora"]);
      // A teammate joins their own turn, never another teammate's, whose message runs next.
      const ownTurn = yield* joined("mate", ["mate", "mate2"]);
      assert.deepStrictEqual(
        { teammateOwner, owner, coOwnersAgent, ownTurn },
        {
          teammateOwner: { steered: [], next: ["turn-1-person-lead-a"] },
          owner: { steered: ["turn-2-rhea"], next: [] },
          coOwnersAgent: { steered: ["turn-3-cora"], next: ["turn-3-mate"] },
          ownTurn: { steered: ["turn-4-mate"], next: ["turn-4-mate2"] },
        },
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect.each(["nothing", "a post"] as const)(
    "retries a failed wake-up only when nothing visible happened (%s)",
    (visible) =>
      Effect.gen(function* () {
        yield* seed();
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        const sql = yield* SqlClient.SqlClient;
        yield* queue.enqueue(yield* event("ask"));
        yield* TestClock.adjust("20 seconds");
        const claimed = input("visible");
        yield* Effect.scoped(queue.claim(claimed));
        yield* sql`UPDATE avalon_wakeups SET thread_id = 'thread', run_id = 'run' WHERE wakeup_id = 'visible'`;
        if (visible === "a post")
          yield* sql`INSERT INTO avalon_messages (org_id, chat_id, message_id, seq, author_kind, author_agent_id,
              author_owner_person_id, author_thread_id, author_member_id, author_role, kind, body, mentions_json,
              status, created_at, posting_wakeup_id)
            VALUES ('a', 'chat-lead-a', 'half-answer', 1, 'agent', 'lead-a', 'person-lead-a', 'thread',
              'agent-member-lead-a', 'member', 'text', 'Working on it', '[]', 'posted',
              ${DateTime.formatIso(DateTime.makeUnsafe(yield* Clock.currentTimeMillis))}, 'visible')`;
        const finished = yield* queue.finish({ ...claimed, status: "failed" });
        assert.strictEqual(finished.stranded, visible === "a post" ? 1 : 0);
        assert.deepStrictEqual(
          yield* sql`SELECT state, attempts FROM avalon_events WHERE event_id = 'ask'`,
          [{ state: visible === "a post" ? "failed" : "queued", attempts: 1 }],
        );
      }).pipe(Effect.provide(layer)),
  );

  it.effect.each([false, true])("transient read retry cap enabled = %s", (limited) =>
    Effect.gen(function* () {
      yield* seed();
      const queue = yield* AvalonEventQueue.AvalonEventQueue;
      const sql = yield* SqlClient.SqlClient;
      yield* queue.enqueue(yield* event("transient-read"));
      yield* TestClock.adjust("20 seconds");
      for (const attempt of [1, 2]) {
        const receipt = input(`read-${attempt}`);
        assert.lengthOf(yield* Effect.scoped(queue.claim(receipt)), 1);
        const result = yield* queue.release({
          ...receipt,
          attemptLimit: "read",
          countAttempt: true,
        });
        assert.deepStrictEqual(
          result.failedEventIds,
          attempt === 2 ? [AvalonEventId.make("transient-read")] : [],
        );
        assert.deepStrictEqual(
          yield* sql`SELECT json_extract(json, '$._readRetried') AS marker
            FROM avalon_events WHERE event_id = 'transient-read'`,
          [{ marker: 1 }],
        );
        yield* TestClock.adjust("5 minutes");
      }
    }).pipe(withWorkLimitsForTest(limited), Effect.provide(layer)),
  );

  it.effect.each([true, false])("retry caps enabled = %s", (limited) =>
    Effect.gen(function* () {
      yield* seed();
      const queue = yield* AvalonEventQueue.AvalonEventQueue;
      const sql = yield* SqlClient.SqlClient;
      for (const mode of ["release", "failed", "timed_out", "run-release"] as const) {
        const id = `failure-${mode}`;
        yield* queue.enqueue(yield* event(id));
        yield* TestClock.adjust("20 seconds");
        // A counted release still fails its third; a failed or timed-out run its fourth.
        const last = mode === "release" ? 3 : 4;
        const capped = (attempt: number) => attempt === last;
        for (let attempt = 1; attempt <= last; attempt++) {
          const claimInput = input(`${id}-${attempt}`);
          yield* Effect.scoped(queue.claim(claimInput));
          yield* queue.finish({ ...claimInput, orgId: AvalonOrgId.make("b"), status: "completed" });
          const failed =
            mode === "release" || mode === "run-release"
              ? queue.release({
                  ...claimInput,
                  countAttempt: true,
                  ...(mode === "run-release" ? { attemptLimit: "run" as const } : {}),
                })
              : queue.finish({ ...claimInput, status: mode });
          const terminal = yield* failed;
          assert.deepStrictEqual(
            terminal.failedEventIds,
            capped(attempt) ? [AvalonEventId.make(id)] : [],
          );
          if ("retried" in terminal) assert.strictEqual(terminal.retried, capped(attempt) ? 0 : 1);
          assert.deepStrictEqual((yield* failed).failedEventIds, []);
          const now = yield* Clock.currentTimeMillis;
          // A run that showed nothing retries soon; a counted release keeps its five minutes.
          const delay =
            mode === "release" || mode === "run-release"
              ? 300_000
              : attempt === 1
                ? 15_000
                : attempt === 2
                  ? 60_000
                  : 900_000;
          assert.deepStrictEqual(
            yield* sql`SELECT state, attempts, not_before FROM avalon_events WHERE event_id = ${id}`,
            [
              {
                state: capped(attempt) ? "failed" : "queued",
                attempts: attempt,
                not_before: now + delay,
              },
            ],
          );
          if (!capped(attempt)) {
            const retry = yield* Effect.scoped(queue.claim(input(`${id}-early-${attempt}`))).pipe(
              Effect.forkChild,
            );
            yield* TestClock.adjust(delay - 1_000);
            assert.isUndefined(retry.pollUnsafe());
            yield* Fiber.interrupt(retry);
            yield* TestClock.adjust("1 second");
          }
        }
      }
      // A new message from the person waiting brings their failed start forward to join it.
      yield* queue.enqueue(yield* event("asked", "chat.message"));
      yield* TestClock.adjust("20 seconds");
      yield* Effect.scoped(queue.claim(input("asked-1")));
      yield* queue.finish({ ...input("asked-1"), status: "failed" });
      yield* queue.enqueue(yield* event("asked-again", "chat.message"));
      assert.deepStrictEqual(
        yield* sql`SELECT event_id, not_before FROM avalon_events
          WHERE event_id IN ('asked', 'asked-again') ORDER BY event_id`,
        [
          { event_id: "asked", not_before: null },
          { event_id: "asked-again", not_before: null },
        ],
      );
      const invalidFinish = yield* queue
        .finish({
          ...input("invalid"),
          // @ts-expect-error Invalid status exercises decoding of untrusted runtime input.
          status: "unknown",
        })
        .pipe(Effect.flip);
      assert.strictEqual(invalidFinish._tag, "PersistenceDecodeError");
      for (const [orgId, wakeupId] of [
        [" ", "invalid"],
        ["a", " "],
      ] as const) {
        // @ts-expect-error Unbranded ids exercise decoding of untrusted runtime input.
        const invalidRecovery = yield* queue.requeueUnfinished(orgId, wakeupId).pipe(Effect.flip);
        assert.strictEqual(invalidRecovery._tag, "PersistenceDecodeError");
      }
      const invalid = yield* Effect.scoped(queue.claim({ ...input("invalid"), model: " " })).pipe(
        Effect.flip,
      );
      assert.strictEqual(invalid._tag, "PersistenceDecodeError");
    }).pipe(withWorkLimitsForTest(limited), Effect.provide(layer)),
  );

  it.effect(
    "uncounted release keeps a last-retry or manually retried request queued while still closing replied rows",
    () =>
      Effect.gen(function* () {
        yield* seed();
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        const sql = yield* SqlClient.SqlClient;
        const chatId = AvalonChatId.make("chat-lead-a");

        // 1. A request waiting for its 4th try (attempts = 3 after three failed starts).
        yield* queue.enqueue(yield* event("fourth-try", "chat.message"));
        yield* TestClock.adjust("20 seconds");
        for (const [attempt, delay] of [
          [1, "15 seconds"],
          [2, "60 seconds"],
          [3, "15 minutes"],
        ] as const) {
          const w = input(`fourth-${attempt}`);
          assert.lengthOf(yield* Effect.scoped(queue.claim(w)), 1);
          yield* queue.finish({ ...w, status: "failed" });
          yield* TestClock.adjust(delay);
        }
        const deferred = input("fourth-deferred");
        assert.lengthOf(yield* Effect.scoped(queue.claim(deferred)), 1);
        const deferredOut = yield* queue.release({
          ...deferred,
          countAttempt: false,
          budgetDeferred: true,
          notBefore: (yield* Clock.currentTimeMillis) + 60_000,
        });
        assert.deepStrictEqual(deferredOut, { released: 1, failedEventIds: [] });
        assert.deepStrictEqual(
          yield* sql`SELECT state, attempts, budget_deferred FROM avalon_events WHERE event_id = 'fourth-try'`,
          [{ state: "queued", attempts: 3, budget_deferred: 1 }],
        );

        // 2. A failed request manually retried via Try again (attempts = 4) and then paused.
        yield* TestClock.adjust("60 seconds");
        const fourthFinal = input("fourth-final");
        assert.lengthOf(yield* Effect.scoped(queue.claim(fourthFinal)), 1);
        const exhausted = yield* queue.finish({ ...fourthFinal, status: "failed" });
        assert.deepStrictEqual(exhausted.failedEventIds, [AvalonEventId.make("fourth-try")]);

        assert.isTrue(
          yield* queue.retryFailedChatRequest({
            orgId: AvalonOrgId.make("a"),
            chatId,
            eventId: AvalonEventId.make("fourth-try"),
            wakeupId: fourthFinal.wakeupId,
          }),
        );
        yield* TestClock.adjust("20 seconds");
        const manual = input("manual-paused");
        assert.lengthOf(yield* Effect.scoped(queue.claim(manual)), 1);
        const pausedOut = yield* queue.release({
          ...manual,
          countAttempt: false,
          notBefore: (yield* Clock.currentTimeMillis) + 60_000,
        });
        assert.deepStrictEqual(pausedOut, { released: 1, failedEventIds: [] });
        assert.deepStrictEqual(
          yield* sql`SELECT state, attempts FROM avalon_events WHERE event_id = 'fourth-try'`,
          [{ state: "queued", attempts: 4 }],
        );

        // 3. Replied rows released without counting an attempt still finish as 'done'.
        yield* TestClock.adjust("60 seconds");
        const repliedWake = input("manual-replied");
        assert.lengthOf(yield* Effect.scoped(queue.claim(repliedWake)), 1);
        yield* sql`UPDATE avalon_events SET replied_at = 1 WHERE event_id = 'fourth-try'`;
        const repliedOut = yield* queue.release({
          ...repliedWake,
          countAttempt: false,
          notBefore: (yield* Clock.currentTimeMillis) + 60_000,
        });
        assert.deepStrictEqual(repliedOut, { released: 0, failedEventIds: [] });
        assert.deepStrictEqual(
          yield* sql`SELECT state, attempts FROM avalon_events WHERE event_id = 'fourth-try'`,
          [{ state: "done", attempts: 4 }],
        );
      }).pipe(
        Effect.provide(
          AvalonEventQueue.layer.pipe(
            Layer.provideMerge(makeMigratedSqliteLayer({ storage: "file" })),
          ),
        ),
      ),
  );

  it.effect(
    "requeues only reconciled unfinished wakeups after restart, preserving attempts and organization isolation",
    () =>
      Effect.gen(function* () {
        yield* seed();
        yield* seed("b");
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        const sql = yield* SqlClient.SqlClient;
        yield* queue.enqueue(yield* event("unfinished"));
        yield* queue.enqueue(yield* event("completed", "routine", "b"));
        yield* TestClock.adjust("20 seconds");
        yield* Effect.scoped(queue.claim(input("unfinished")));
        yield* Effect.scoped(queue.claim(input("completed", "b")));
        yield* finish("completed", "b");
        const idle = yield* Effect.scoped(queue.claim(input("idle"))).pipe(Effect.forkChild);
        yield* TestClock.adjust("1 second");
        const recovery = yield* queue
          .requeueUnfinished(AvalonOrgId.make("a"), AvalonWakeupId.make("unfinished"))
          .pipe(Effect.forkChild);
        yield* TestClock.adjust("1 second");
        assert.isDefined(recovery.pollUnsafe());
        assert.strictEqual(yield* Fiber.join(recovery), 1);
        assert.deepStrictEqual(
          (yield* Fiber.join(idle)).map((entry) => entry.eventId),
          ["unfinished"],
        );
        yield* queue.enqueue(yield* event("waiting"));
        yield* TestClock.adjust("20 seconds");
        const recovered = yield* Effect.gen(function* () {
          const restarted = yield* AvalonEventQueue.AvalonEventQueue;
          // Another process's turn holds this one back: the claim looks again, claiming nothing.
          const overlapping = yield* restarted.claim(input("overlapping")).pipe(Effect.forkChild);
          yield* TestClock.adjust("6 seconds");
          assert.isUndefined(overlapping.pollUnsafe());
          yield* Fiber.interrupt(overlapping);
          assert.deepStrictEqual(
            yield* sql`SELECT state, attempts FROM avalon_events WHERE event_id = 'waiting'`,
            [{ state: "queued", attempts: 0 }],
          );
          assert.strictEqual(
            yield* restarted.requeueUnfinished(
              AvalonOrgId.make("b"),
              AvalonWakeupId.make("unfinished"),
            ),
            0,
          );
          assert.strictEqual(
            yield* restarted.requeueUnfinished(
              AvalonOrgId.make("b"),
              AvalonWakeupId.make("completed"),
            ),
            0,
          );
          assert.strictEqual(
            yield* restarted.requeueUnfinished(AvalonOrgId.make("a"), AvalonWakeupId.make("idle")),
            1,
          );
          assert.strictEqual(
            yield* restarted.requeueUnfinished(AvalonOrgId.make("a"), AvalonWakeupId.make("idle")),
            0,
          );
          return yield* Effect.scoped(restarted.claim(input("retried")));
        }).pipe(Effect.provide(AvalonEventQueue.layer));
        assert.deepStrictEqual(
          recovered.map((entry) => entry.eventId),
          ["unfinished", "waiting"],
        );
        assert.deepStrictEqual(
          yield* sql`SELECT state, wakeup_id, attempts FROM avalon_events ORDER BY event_id`,
          [
            { state: "done", wakeup_id: "completed", attempts: 0 },
            { state: "claimed", wakeup_id: "retried", attempts: 0 },
            { state: "claimed", wakeup_id: "retried", attempts: 0 },
          ],
        );
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "holds one writer per lead across the caller scope while other leads and organizations proceed",
    () =>
      Effect.gen(function* () {
        yield* seed();
        yield* seed("a", "lead-a2");
        yield* seed("b");
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        const sql = yield* SqlClient.SqlClient;
        const acquired = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        yield* queue.enqueue(yield* event("a-first"));
        yield* queue.enqueue(yield* event("a2-first", "github", "a", "lead-a2"));
        yield* queue.enqueue(yield* event("b-first", "github", "b"));
        yield* TestClock.adjust("20 seconds");
        const first = yield* Effect.scoped(
          Effect.gen(function* () {
            yield* queue.claim(input("a-first"));
            yield* Deferred.succeed(acquired, undefined);
            yield* Deferred.await(release);
            yield* finish("a-first");
          }),
        ).pipe(Effect.forkChild);
        yield* Deferred.await(acquired);
        yield* queue.enqueue(yield* event("a-next"));
        const next = yield* Effect.scoped(queue.claim(input("a-next"))).pipe(Effect.forkChild);
        const stale = yield* Effect.scoped(queue.claim(input("stale"))).pipe(Effect.forkChild);
        const other = yield* Effect.scoped(queue.claim(input("b-first", "b"))).pipe(
          Effect.forkChild,
        );
        assert.deepStrictEqual(
          (yield* Fiber.join(other)).map((entry) => entry.eventId),
          ["b-first"],
        );
        const otherLead = yield* Effect.scoped(queue.claim(input("a2-first", "a", "lead-a2"))).pipe(
          Effect.forkChild,
        );
        assert.deepStrictEqual(
          (yield* Fiber.join(otherLead)).map((entry) => entry.eventId),
          ["a2-first"],
        );
        yield* finish("a2-first");
        yield* TestClock.adjust("20 seconds");
        assert.deepStrictEqual(
          yield* sql`SELECT wakeup_id FROM avalon_wakeups WHERE org_id = 'a' AND status = 'running' ORDER BY wakeup_id`,
          [{ wakeup_id: "a-first" }],
        );
        yield* Deferred.succeed(release, undefined);
        yield* Fiber.join(first);
        assert.deepStrictEqual(
          (yield* Fiber.join(next)).map((entry) => entry.eventId),
          ["a-next"],
        );
        yield* finish("a-next");
        yield* TestClock.adjust("1 second");
        assert.isUndefined(stale.pollUnsafe());
        assert.deepStrictEqual(
          yield* sql`SELECT wakeup_id FROM avalon_wakeups WHERE event_ids = '[]' ORDER BY wakeup_id`,
          [],
        );
        yield* Fiber.interrupt(stale);
        assert.deepStrictEqual(yield* sql`SELECT state FROM avalon_events WHERE org_id = 'b'`, [
          { state: "claimed" },
        ]);
      }).pipe(Effect.provide(layer)),
  );

  it.effect("wakes empty queues on enqueue and releases the lead permit on interruption", () =>
    Effect.gen(function* () {
      yield* seed();
      const queue = yield* AvalonEventQueue.AvalonEventQueue;
      const cancelled = yield* Effect.scoped(queue.claim(input("cancelled"))).pipe(
        Effect.forkChild,
      );
      yield* seed("a", "lead-a2");
      yield* queue.enqueue(yield* event("other-lead", "github", "a", "lead-a2"));
      const otherLead = yield* Effect.scoped(queue.claim(input("other-lead", "a", "lead-a2"))).pipe(
        Effect.forkChild,
      );
      yield* TestClock.adjust("20 seconds");
      assert.deepStrictEqual(
        (yield* Fiber.join(otherLead)).map((entry) => entry.eventId),
        ["other-lead"],
      );
      yield* finish("other-lead");
      yield* Fiber.interrupt(cancelled);
      const waiting = yield* Effect.scoped(queue.claim(input("notified"))).pipe(Effect.forkChild);
      yield* TestClock.adjust("1 second");
      yield* queue.enqueue(yield* event("notification"));
      yield* TestClock.adjust("20 seconds");
      assert.deepStrictEqual(
        (yield* Fiber.join(waiting)).map((entry) => entry.eventId),
        ["notification"],
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "caps a continuous burst at 120 seconds, bounds batches, and uses the claim and recovery indexes",
    () =>
      Effect.gen(function* () {
        yield* seed();
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        const sql = yield* SqlClient.SqlClient;
        yield* queue.enqueue(yield* event("initial"));
        const batch = yield* Effect.scoped(queue.claim(input("capped"))).pipe(Effect.forkChild);
        for (let index = 0; index < 12; index++) {
          yield* TestClock.adjust("9 seconds");
          for (let number = 0; number < 5; number++)
            yield* queue.enqueue(yield* event(`burst-${index}-${number}`));
        }
        yield* TestClock.adjust("12 seconds");
        assert.strictEqual((yield* Fiber.join(batch)).length, 50);
        assert.deepStrictEqual(
          yield* sql`SELECT state, COUNT(*) AS count FROM avalon_events GROUP BY state ORDER BY state`,
          [
            { state: "claimed", count: 50 },
            { state: "queued", count: 11 },
          ],
        );
        const plan = yield* sql<{ detail: string }>`EXPLAIN QUERY PLAN
        UPDATE avalon_events SET state = 'claimed', wakeup_id = 'next'
        WHERE org_id = 'a' AND event_id IN (SELECT event_id FROM avalon_events
          WHERE org_id = 'a' AND agent_id = 'lead-a' AND state = 'queued' AND (not_before IS NULL OR not_before <= 120000)
          ORDER BY priority, received_at, event_id LIMIT 50) RETURNING json, priority, received_at, event_id`;
        assert.isTrue(plan.some((row) => row.detail.includes("idx_avalon_events_queue")));
        const recovery = yield* sql<{
          detail: string;
        }>`EXPLAIN QUERY PLAN UPDATE avalon_events SET state = 'queued', wakeup_id = NULL
        WHERE wakeup_id = 'capped' AND org_id = 'a' AND state = 'claimed' RETURNING event_id`;
        // Either wake-up index, searched by the wake-up itself: never a walk of the org's events.
        assert.isTrue(
          recovery.some((row) =>
            /INDEX idx_avalon_events_(wakeup|org_wakeup) \((org_id=\? AND )?wakeup_id=\?/.test(
              row.detail,
            ),
          ),
          recovery.map((row) => row.detail).join(" | "),
        );
      }).pipe(Effect.provide(layer)),
  );
});

it.effect("finds an unanswered message by chat after a failed turn gives the event back", () =>
  Effect.gen(function* () {
    const diagnostics = yield* AvalonWhy.AvalonWhy.pipe(Effect.provide(AvalonWhy.layer));
    const queue = yield* AvalonEventQueue.AvalonEventQueue;
    const sql = yield* SqlClient.SqlClient;
    const claim = input("why-wakeup");
    const { orgId, wakeupId } = claim;
    const chatId = AvalonChatId.make("chat-lead-a");
    const messageId = AvalonMessageId.make("why-message");
    yield* seed();
    yield* ownerPosts(messageId, "text");
    yield* ownerPosts("no-turn-message", "text");
    yield* queue.enqueue(yield* event(messageId, "chat.message"));
    yield* TestClock.adjust("3 seconds");
    yield* queue.claim(claim);
    yield* queue.finish({
      orgId,
      wakeupId,
      status: "failed",
      why: "usage_limit",
      holdUntil: 90_000,
    });
    assert.deepStrictEqual(
      yield* sql`SELECT wakeup_id FROM avalon_events WHERE org_id = ${orgId} AND event_id = ${messageId}`,
      [{ wakeup_id: null }],
    );
    const why = yield* diagnostics.turns({ orgId, chatId, messageId });
    assert.deepStrictEqual(
      why.entries.map(({ kind, code, wakeupId }) => [kind, code, wakeupId]),
      [
        ["turn", "usage_limit", wakeupId],
        ["event", "usage_limit", wakeupId],
      ],
    );
    assert.include(
      why.entries.find((row) => row.kind === "event"),
      {
        personName: "Owner",
        agentName: "Lead",
        messageId,
      },
    );
    const noTurn = yield* diagnostics.turns({
      orgId,
      chatId,
      messageId: AvalonMessageId.make("no-turn-message"),
    });
    assert.deepStrictEqual(
      noTurn.entries.map(({ kind, code }) => [kind, code]),
      [["message", "no_turn"]],
    );
    const blockedId = AvalonMessageId.make("no-turn-message");
    const companyMessages = function* () {
      return (yield* diagnostics.turns({ orgId })).entries
        .filter((row) => row.kind === "message")
        .map(({ messageId, code }) => [messageId, code]);
    };
    assert.isEmpty(yield* companyMessages());
    yield* sql`UPDATE avalon_messages SET why_no_turn = 'reach_restricted'
      WHERE org_id = ${orgId} AND message_id = ${blockedId}`;
    assert.deepStrictEqual(yield* companyMessages(), [[blockedId, "reach_restricted"]]);
    const codes = function* (noTurn?: true) {
      const input = noTurn === undefined ? { orgId } : { orgId, noTurn };
      return (yield* diagnostics.turns(input)).entries.map(({ kind, code }) => [kind, code]);
    };
    assert.deepInclude(yield* codes(), ["turn", "usage_limit"]);
    assert.deepStrictEqual(yield* codes(true), [["message", "reach_restricted"]]);
    assert.deepStrictEqual(
      (yield* diagnostics.turns({ orgId, messageId: blockedId })).entries.map(
        ({ kind, chatId, messageId, code }) => [kind, chatId, messageId, code],
      ),
      [["message", chatId, blockedId, "reach_restricted"]],
    );
    assert.isEmpty(
      (yield* diagnostics.turns({ orgId: AvalonOrgId.make("other"), messageId: blockedId }))
        .entries,
    );
    assert.isEmpty(
      (yield* diagnostics.turns({
        orgId,
        chatId: AvalonChatId.make("somewhere-else"),
        messageId: blockedId,
      })).entries,
    );
    const refusal = "Invented internal refusal wording";
    yield* queue.enqueue(yield* event(blockedId, "chat.message"), { refusal });
    const refused = yield* diagnostics.turns({ orgId, messageId: blockedId });
    assert.deepStrictEqual(
      refused.entries.map(({ kind, chatId, code }) => [kind, chatId, code]),
      [["event", chatId, "reach_restricted"]],
    );
    assert.notInclude(JSON.stringify(refused), refusal);
    const wrongOrg = yield* diagnostics.turns({ orgId: AvalonOrgId.make("other"), chatId });
    assert.isEmpty(wrongOrg.entries);
  }).pipe(Effect.provide(layer)),
);
it.effect("includes a quick completed turn that only succeeded on a provider retry", () =>
  Effect.gen(function* () {
    const diagnostics = yield* AvalonWhy.AvalonWhy.pipe(Effect.provide(AvalonWhy.layer));
    yield* seed();
    const queue = yield* AvalonEventQueue.AvalonEventQueue;
    const sql = yield* SqlClient.SqlClient;
    const claim = input("retried-turn");
    const { orgId, wakeupId } = claim;
    yield* queue.enqueue(yield* event("retry-example"));
    yield* TestClock.adjust("20 seconds");
    yield* queue.claim(claim);
    yield* finish(wakeupId);
    yield* sql`UPDATE avalon_wakeups SET thread_id = 'example-thread', run_id = 'example-run'
      WHERE org_id = ${orgId} AND wakeup_id = ${wakeupId}`;
    yield* sql`INSERT INTO orchestration_v2_projection_run_attempts
      (attempt_id, thread_id, run_id, attempt_ordinal, root_node_id, provider, provider_thread_id, status, payload_json)
      VALUES ('one', 'example-thread', 'example-run', 1, 'root-one', 'codex', 'provider-thread', 'failed', '{}')`;
    const filter = { orgId, chatId: AvalonChatId.make("chat-lead-a"), wakeupId };
    assert.isEmpty((yield* diagnostics.turns(filter)).entries);
    yield* sql`INSERT INTO orchestration_v2_projection_run_attempts
      (attempt_id, thread_id, run_id, attempt_ordinal, root_node_id, provider, provider_thread_id, status, payload_json)
      VALUES ('two', 'example-thread', 'example-run', 2, 'root-two', 'codex', 'provider-thread', 'completed', '{}')`;
    assert.deepStrictEqual(
      (yield* diagnostics.turns(filter)).entries.map(({ kind, code, attempts }) => [
        kind,
        code,
        attempts,
      ]),
      [["turn", "turn_retried", 2]],
    );
  }).pipe(Effect.provide(layer)),
);
it.effect(
  "shows an undelivered quiet post with its release time and removes it when delivered",
  () =>
    Effect.gen(function* () {
      const { orgId, agentId } = input("unused");
      const chatId = AvalonChatId.make("chat-lead-a");
      const personId = AvalonPersonId.make("person-lead-a");
      const sql = yield* SqlClient.SqlClient;
      yield* seed();
      const at = 90_000;
      yield* holdLine({
        orgId,
        chatId,
        personId,
        agentId,
        key: "fixture:held",
        body: "Invented private held text",
        audience: "chat",
        quiet: "quiet",
        at,
      });
      const diagnostics = yield* AvalonWhy.AvalonWhy.pipe(Effect.provide(AvalonWhy.layer));
      const first = yield* diagnostics.held({ orgId, chatId });
      assert.deepStrictEqual(
        first.entries.map((row) => [
          row.kind,
          row.code,
          row.personName,
          row.until === null ? null : DateTime.toEpochMillis(row.until),
        ]),
        [["held_post", "quiet_hours", "Owner", at]],
      );
      assert.notInclude(JSON.stringify(first), "Invented private held text");
      yield* sql`UPDATE avalon_held_posts SET delivered_at = ${at} WHERE org_id = ${orgId}`;
      const second = yield* diagnostics.held({ orgId, chatId });
      assert.isEmpty(second.entries);
    }).pipe(Effect.provide(layer)),
);

/** Direct chats of the owner and three teammates, a group, and a home chat for background work. */
const crowd = Effect.gen(function* () {
  yield* seed();
  const queue = yield* AvalonEventQueue.AvalonEventQueue;
  const sql = yield* SqlClient.SqlClient;
  const author = {
    "owner-dm": "person-lead-a",
    "mate-dm": "mate",
    "mate2-dm": "mate2",
    "co-dm": "co",
    "chat-lead-a": "mate",
  } as const;
  yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
    VALUES ('mate', 'a', 'mate', 'Mate', '2026-11-07T00:00:00.000Z', 'member'),
      ('mate2', 'a', 'mate2', 'Mate Two', '2026-11-07T00:00:00.000Z', 'member'),
      ('co', 'a', 'co', 'Co', '2026-11-07T00:00:00.000Z', 'co_owner')`;
  for (const chat of ["owner-dm", "mate-dm", "mate2-dm", "co-dm", "home"] as const)
    yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, direct_key, last_seq, created_at)
      VALUES (${chat}, 'a', 'direct', ${`${chat}:lead-a`}, 0, '2026-11-07T00:00:00.000Z')`;
  yield* sql`UPDATE avalon_leads SET owner_chat_id = 'home' WHERE agent_id = 'lead-a'`;
  const ask = Effect.fnUntraced(function* (id: string, chat: keyof typeof author) {
    yield* stored(id, chat, author[chat]);
    const [member] = yield* sql<{ memberId: string }>`SELECT member_id AS "memberId"
      FROM avalon_chat_members WHERE chat_id = ${chat} AND person_id = ${author[chat]}`;
    const asked = {
      ...(yield* event(id, "chat.message")),
      chatId: AvalonChatId.make(chat),
      provenance: {
        _tag: "human" as const,
        personId: AvalonPersonId.make(author[chat]),
        memberId: AvalonMemberId.make(member!.memberId),
      },
    };
    yield* queue.enqueue(asked);
  });
  const label = (chat: string) =>
    queueLabel(AvalonOrgId.make("a"), AvalonAgentId.make("lead-a"), AvalonChatId.make(chat));
  const claimed = sql<{
    chat: string;
    events: string;
  }>`SELECT reply_chat_id AS chat, event_ids AS events
    FROM avalon_wakeups WHERE status = 'running' ORDER BY reply_chat_id`;
  return { queue, sql, ask, label, claimed };
});

it.effect("answers three people, a group and a check-in at once, each in a turn of its own", () =>
  Effect.gen(function* () {
    const { queue, ask, label, claimed } = yield* crowd;
    // The background work came first, and takes nobody's place.
    yield* queue.enqueue(yield* event("check-in", "routine"));
    for (const chat of ["owner-dm", "mate-dm", "mate2-dm", "chat-lead-a"] as const)
      yield* ask(`${chat}-1`, chat);
    yield* TestClock.adjust("20 seconds");
    for (const chat of ["owner-dm", "mate-dm", "mate2-dm", "chat-lead-a"])
      assert.strictEqual(yield* label(chat), PHASE_LABELS.preparing);
    for (const turn of ["one", "two", "three", "four", "five"])
      assert.lengthOf(yield* queue.claim(input(turn)), 1);
    const running = [
      { chat: "chat-lead-a", events: '["chat-lead-a-1"]' },
      { chat: "home", events: '["check-in"]' },
      { chat: "mate-dm", events: '["mate-dm-1"]' },
      { chat: "mate2-dm", events: '["mate2-dm-1"]' },
      { chat: "owner-dm", events: '["owner-dm-1"]' },
    ];
    assert.deepStrictEqual(yield* claimed, running);
    // A chat with a turn going gets no second one, and a fifth person waits, told so.
    yield* ask("owner-dm-2", "owner-dm");
    yield* ask("co-dm-1", "co-dm");
    assert.strictEqual(yield* label("co-dm"), PHASE_LABELS.queued);
    const next = yield* queue.claim(input("six")).pipe(Effect.forkChild);
    yield* TestClock.adjust("20 seconds");
    assert.isUndefined(next.pollUnsafe());
    assert.deepStrictEqual(yield* claimed, running);
    // The check-in ending frees nobody's place; a person's turn ending does.
    const [background] = (yield* (yield* SqlClient.SqlClient)<{ id: string }>`SELECT wakeup_id AS id
      FROM avalon_wakeups WHERE reply_chat_id = 'home'`).map(({ id }) => id);
    yield* finish(background!);
    yield* TestClock.adjust("6 seconds");
    assert.isUndefined(next.pollUnsafe());
    const [mate] = (yield* (yield* SqlClient.SqlClient)<{ id: string }>`SELECT wakeup_id AS id
      FROM avalon_wakeups WHERE reply_chat_id = 'mate-dm'`).map(({ id }) => id);
    yield* finish(mate!);
    assert.deepStrictEqual(
      (yield* Fiber.join(next)).map(({ eventId }) => eventId),
      ["co-dm-1"],
    );
  }).pipe(Effect.provide(layer)),
);

it.effect("background work steps aside once for someone who writes in its chat", () =>
  Effect.gen(function* () {
    const { queue, sql, ask, claimed } = yield* crowd;
    yield* sql`UPDATE avalon_leads SET owner_chat_id = 'owner-dm' WHERE agent_id = 'lead-a'`;
    const wake = (id: string) => ({
      orgId: AvalonOrgId.make("a"),
      wakeupId: AvalonWakeupId.make(id),
    });
    yield* queue.enqueue(yield* event("check-in", "routine"));
    // On its own, so it can't join the message's turn.
    yield* sql`UPDATE avalon_events SET json = json_set(json, '$._retryAlone', 1)`;
    yield* TestClock.adjust("20 seconds");
    yield* queue.claim(input("quiet"));
    assert.isFalse(yield* AvalonEventQueue.giveWay(wake("quiet")));
    yield* ask("mate-1", "mate-dm");
    assert.isFalse(yield* AvalonEventQueue.giveWay(wake("quiet")));
    yield* ask("owner-1", "owner-dm");
    assert.isTrue(yield* AvalonEventQueue.giveWay(wake("quiet")));
    yield* finish("quiet");
    yield* TestClock.adjust("20 seconds");
    yield* queue.claim(input("a"));
    yield* queue.claim(input("b"));
    assert.deepStrictEqual(yield* claimed, [
      { chat: "mate-dm", events: '["mate-1"]' },
      { chat: "owner-dm", events: '["owner-1"]' },
    ]);
    // Its turn after theirs is its last word: it is never put back twice.
    for (const turn of ["a", "b"]) yield* finish(turn);
    yield* TestClock.adjust("20 seconds");
    assert.deepStrictEqual(
      (yield* queue.claim(input("again"))).map(({ eventId }) => eventId),
      ["check-in"],
    );
    yield* ask("owner-2", "owner-dm");
    assert.isFalse(yield* AvalonEventQueue.giveWay(wake("again")));
  }).pipe(Effect.provide(layer)),
);

/** What a turn left behind, as each writer stores it, and whether running it again would repeat it. */
it.effect.each([
  ["a change on a service", { mark: "change", status: "ok" }, true],
  ["a change with no answer yet", { mark: "change", status: "error" }, true],
  ["a change that was refused", { mark: "change", status: "refused" }, false],
  ["a read on a service", { mark: "read", status: "ok" }, false],
  ["a worker", { child: "worker" }, true],
  ["a research helper", { child: "helper" }, false],
  ["a record in a Space", { saved: true }, true],
  ["a comment on GitHub", { command: "cd repo && gh pr comment 4 --body Done" }, true],
  [
    "a comment through gh api",
    { command: "gh api /repos/a/b/issues/4/comments -f body=Done" },
    true,
  ],
  [
    "a comment typed over two lines",
    { command: "gh api /repos/a/b/issues/4/comments \\\n  -f body=Done" },
    true,
  ],
  [
    "a GitHub search that names its method",
    { command: "gh api -X GET search/issues -f q=bug; gh api --method=GET repos/a/b/pulls" },
    false,
  ],
  ["a merge, its flag first", { command: "gh api -XPUT repos/a/b/pulls/4/merge" }, true],
  ["a push", { command: "git -C repo push origin fix" }, true],
  [
    "GitHub reads",
    { command: "gh pr view 4; gh api repos/a/b/pulls; gh api -f query={viewer} graphql; git log" },
    false,
  ],
] as const)(
  "background work that left %s behind is run again: only if it repeats nothing",
  ([, left, acted]) =>
    Effect.gen(function* () {
      const { queue, sql, ask } = yield* crowd;
      yield* sql`UPDATE avalon_leads SET owner_chat_id = 'owner-dm' WHERE agent_id = 'lead-a'`;
      yield* queue.enqueue(yield* event("rule", "routine"));
      yield* sql`UPDATE avalon_events SET json = json_set(json, '$._retryAlone', 1)`;
      yield* TestClock.adjust("20 seconds");
      yield* queue.claim(input("quiet"));
      yield* sql`UPDATE avalon_wakeups SET thread_id = 'thread', run_id = 'run' WHERE wakeup_id = 'quiet'`;
      if ("mark" in left)
        yield* sql`INSERT INTO avalon_operations (org_id, op_id, at, operation, mark, actor_kind, via, status)
        VALUES ('a', 'op', 0, 'mcp:c/book', ${left.mark}, 'agent', 'turn:quiet', ${left.status})`;
      if ("child" in left) {
        yield* sql`INSERT INTO orchestration_v2_projection_subagents (subagent_id, thread_id, run_id,
          parent_node_id, provider, child_thread_id, origin, status, updated_at, payload_json)
        VALUES ('task', 'thread', 'run', 'node', 'test', ${left.child}, 'app_owned', 'running', '', '{}')`;
        yield* sql`INSERT INTO avalon_helper_batches (org_id, wakeup_id, agent_id, started_at, deadline_at)
        VALUES ('a', 'quiet', 'lead-a', 0, 0)`;
        yield* sql`INSERT INTO avalon_helpers (org_id, wakeup_id, ordinal, title, brief, child_thread_id)
        VALUES ('a', 'quiet', 1, '', '', 'helper')`;
      }
      if ("saved" in left)
        yield* sql`INSERT INTO avalon_engine_companies (org_id) VALUES ('a')`.pipe(
          Effect.andThen(sql`INSERT INTO avalon_engine_changes (org_id, at, by_id, via, op, definition)
        VALUES ('a', 0, 'person-lead-a', 'turn:quiet', 'roles', 1)`),
        );
      if ("command" in left)
        yield* sql`INSERT INTO orchestration_v2_projection_turn_items (turn_item_id, thread_id, run_id,
          ordinal, type, status, updated_at, payload_json)
        VALUES ('item', 'thread', 'run', 1, 'command_execution', 'running', '',
          json_object('input', ${left.command}))`;
      yield* ask("owner-1", "owner-dm");
      const wake = { orgId: AvalonOrgId.make("a"), wakeupId: AvalonWakeupId.make("quiet") };
      assert.strictEqual(yield* AvalonEventQueue.giveWay(wake), !acted);
      // Whether it steps aside or fails, the message that waited is answered next.
      const ended = yield* queue.finish({ ...wake, status: "failed" });
      assert.strictEqual(ended.stranded, acted ? 1 : 0);
      assert.deepStrictEqual(yield* sql`SELECT state FROM avalon_events WHERE event_id = 'rule'`, [
        { state: acted ? "failed" : "queued" },
      ]);
      yield* TestClock.adjust("20 seconds");
      assert.deepStrictEqual(
        (yield* queue.claim(input("next"))).map(({ eventId }) => eventId),
        ["owner-1"],
      );
    }).pipe(Effect.provide(layer)),
);

it.effect("keeps one turn per agent while overlap is off", () =>
  Effect.gen(function* () {
    yield* seed();
    const queue = yield* AvalonEventQueue.AvalonEventQueue;
    const sql = yield* SqlClient.SqlClient;
    yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
      VALUES ('mate', 'a', 'mate', 'Mate', '2026-11-07T00:00:00.000Z', 'member')`;
    for (const [chat, person] of [
      ["owner-dm", "person-lead-a"],
      ["mate-dm", "mate"],
    ] as const) {
      yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, direct_key, last_seq, created_at)
        VALUES (${chat}, 'a', 'direct', ${`${person}:lead-a`}, 0, '2026-11-07T00:00:00.000Z')`;
      yield* stored(`${chat}-ask`, chat, person);
      const [member] = yield* sql<{ memberId: string }>`SELECT member_id AS "memberId"
        FROM avalon_chat_members WHERE chat_id = ${chat} AND person_id = ${person}`;
      const ask = {
        ...(yield* event(`${chat}-ask`, "chat.message")),
        chatId: AvalonChatId.make(chat),
        provenance: {
          _tag: "human" as const,
          personId: AvalonPersonId.make(person),
          memberId: AvalonMemberId.make(member!.memberId),
        },
      };
      yield* queue.enqueue(ask);
      yield* TestClock.adjust("20 seconds");
    }
    yield* Effect.scoped(queue.claim(input("running")));
    assert.strictEqual(
      yield* queueLabel(
        AvalonOrgId.make("a"),
        AvalonAgentId.make("lead-a"),
        AvalonChatId.make("mate-dm"),
      ),
      PHASE_LABELS.queued,
    );
    const asked: string[] = [];
    const second = yield* queue
      .claim(input("second"), (asker) => Effect.sync(() => asked.push(asker)).pipe(Effect.as(true)))
      .pipe(Effect.forkChild);
    yield* TestClock.adjust("6 seconds");
    assert.isUndefined(second.pollUnsafe());
    assert.deepStrictEqual(asked, []);
    // When the running turn finishes, the waiting one starts.
    yield* finish("running");
    assert.deepStrictEqual(
      (yield* Fiber.join(second)).map(({ eventId }) => eventId),
      ["mate-dm-ask"],
    );
  }).pipe(Effect.provide(layer), Effect.provideService(AvalonEventQueue.AvalonTurnOverlap, 1)),
);

// Two turns of one agent run at once. Each takes in only what its own person writes next, and a
// crash in one gives back only its own work while the other keeps running.
it.effect(
  "with two turns running, each steers in its own chat and a crash requeues only its own",
  () =>
    Effect.gen(function* () {
      yield* seed();
      const queue = yield* AvalonEventQueue.AvalonEventQueue;
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
      VALUES ('mate', 'a', 'mate', 'Mate', '2026-11-07T00:00:00.000Z', 'member')`;
      const person = { "owner-dm": "person-lead-a", "mate-dm": "mate" } as const;
      for (const [chat, who] of Object.entries(person))
        yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, direct_key, last_seq, created_at)
        VALUES (${chat}, 'a', 'direct', ${`${who}:lead-a`}, 0, '2026-11-07T00:00:00.000Z')`;
      const ask = (id: string, chat: keyof typeof person) =>
        Effect.gen(function* () {
          yield* stored(id, chat, person[chat]);
          const [member] = yield* sql<{ memberId: string }>`SELECT member_id AS "memberId"
          FROM avalon_chat_members WHERE chat_id = ${chat} AND person_id = ${person[chat]}`;
          const asked = {
            ...(yield* event(id, "chat.message")),
            chatId: AvalonChatId.make(chat),
            provenance: {
              _tag: "human" as const,
              personId: AvalonPersonId.make(person[chat]),
              memberId: AvalonMemberId.make(member!.memberId),
            },
          };
          yield* queue.enqueue(asked);
        });
      const ids = (events: ReadonlyArray<{ readonly eventId: string }>) =>
        events.map(({ eventId }) => eventId);
      yield* ask("owner-1", "owner-dm");
      yield* TestClock.adjust("20 seconds");
      assert.deepStrictEqual(ids(yield* queue.claim(input("owner-turn"))), ["owner-1"]);
      yield* ask("mate-1", "mate-dm");
      yield* TestClock.adjust("20 seconds");
      assert.deepStrictEqual(ids(yield* queue.claim(input("mate-turn"))), ["mate-1"]);
      yield* sql`UPDATE avalon_wakeups SET run_id = 'run-' || wakeup_id`;
      yield* ask("owner-2", "owner-dm");
      yield* ask("mate-2", "mate-dm");
      assert.deepStrictEqual(ids(yield* queue.steer(input("owner-turn"))), ["owner-2"]);
      assert.deepStrictEqual(ids(yield* queue.steer(input("mate-turn"))), ["mate-2"]);
      // The teammate's turn's process died; recovery gives back only that turn's messages.
      yield* queue.requeueUnfinished(AvalonOrgId.make("a"), AvalonWakeupId.make("mate-turn"));
      assert.deepStrictEqual(
        yield* sql`SELECT event_id, state, wakeup_id FROM avalon_events ORDER BY event_id`,
        [
          { event_id: "mate-1", state: "queued", wakeup_id: null },
          { event_id: "mate-2", state: "queued", wakeup_id: null },
          { event_id: "owner-1", state: "claimed", wakeup_id: "owner-turn" },
          { event_id: "owner-2", state: "claimed", wakeup_id: "owner-turn" },
        ],
      );
      assert.deepStrictEqual(
        yield* sql`SELECT wakeup_id, status FROM avalon_wakeups ORDER BY wakeup_id`,
        [
          { wakeup_id: "mate-turn", status: "interrupted" },
          { wakeup_id: "owner-turn", status: "running" },
        ],
      );
      // The teammate's next turn starts again beside the owner's, from the same messages.
      yield* TestClock.adjust("20 seconds");
      assert.deepStrictEqual(ids(yield* queue.claim(input("mate-again"))), ["mate-1", "mate-2"]);
    }).pipe(Effect.provide(layer)),
);

// The claim alone decides; the budget is asked only beside another turn, with whose limit pays.
it.effect.each([true, false])(
  "beside a running turn, the claim starts it when the budget says %s",
  (allowed) =>
    Effect.gen(function* () {
      yield* seed();
      const queue = yield* AvalonEventQueue.AvalonEventQueue;
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
      VALUES ('mate', 'a', 'mate', 'Mate', '2026-11-07T00:00:00.000Z', 'member')`;
      for (const [chat, person] of [
        ["owner-dm", "person-lead-a"],
        ["mate-dm", "mate"],
      ] as const) {
        yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, direct_key, last_seq, created_at)
        VALUES (${chat}, 'a', 'direct', ${`${person}:lead-a`}, 0, '2026-11-07T00:00:00.000Z')`;
        yield* stored(`${chat}-ask`, chat, person);
        const [member] = yield* sql<{ memberId: string }>`SELECT member_id AS "memberId"
        FROM avalon_chat_members WHERE chat_id = ${chat} AND person_id = ${person}`;
        const ask = {
          ...(yield* event(`${chat}-ask`, "chat.message")),
          chatId: AvalonChatId.make(chat),
          provenance: {
            _tag: "human" as const,
            personId: AvalonPersonId.make(person),
            memberId: AvalonMemberId.make(member!.memberId),
          },
        };
        yield* queue.enqueue(ask);
        yield* TestClock.adjust("20 seconds");
      }
      const asked: string[] = [];
      const budget = (asker: "owner" | "teammate") =>
        Effect.sync(() => asked.push(asker)).pipe(Effect.as(allowed));
      yield* queue.claim(input("running"), budget);
      assert.deepStrictEqual(asked, []);
      const second = yield* queue.claim(input("second"), budget).pipe(Effect.forkChild);
      yield* TestClock.adjust("1 second");
      assert.strictEqual(second.pollUnsafe() !== undefined, allowed);
      assert.deepStrictEqual(asked, ["teammate"]);
      yield* Fiber.interrupt(second);
    }).pipe(Effect.provide(layer)),
);

it.effect("beside a running turn, a teammate who owns the agent asks with a teammate's limit", () =>
  Effect.gen(function* () {
    yield* seed();
    const queue = yield* AvalonEventQueue.AvalonEventQueue;
    const sql = yield* SqlClient.SqlClient;
    yield* sql`UPDATE avalon_people SET access = 'owner' WHERE person_id = 'person-lead-a'`;
    yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
      VALUES ('mate', 'a', 'mate', 'Mate', '2026-11-07T00:00:00.000Z', 'member')`;
    yield* sql`UPDATE avalon_agents SET owner_person_id = 'mate' WHERE agent_id = 'lead-a'`;
    for (const [chat, person] of [
      ["owner-dm", "person-lead-a"],
      ["mate-dm", "mate"],
    ] as const) {
      yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, direct_key, last_seq, created_at)
        VALUES (${chat}, 'a', 'direct', ${`${person}:lead-a`}, 0, '2026-11-07T00:00:00.000Z')`;
      yield* stored(`${chat}-ask`, chat, person);
      const [member] = yield* sql<{ memberId: string }>`SELECT member_id AS "memberId"
        FROM avalon_chat_members WHERE chat_id = ${chat} AND person_id = ${person}`;
      const ask = {
        ...(yield* event(`${chat}-ask`, "chat.message")),
        chatId: AvalonChatId.make(chat),
        provenance: {
          _tag: "human" as const,
          personId: AvalonPersonId.make(person),
          memberId: AvalonMemberId.make(member!.memberId),
        },
      };
      yield* queue.enqueue(ask);
      yield* TestClock.adjust("20 seconds");
    }
    const asked: string[] = [];
    const budget = (asker: "owner" | "teammate") =>
      Effect.sync(() => asked.push(asker)).pipe(Effect.as(true));
    yield* queue.claim(input("running"), budget);
    const second = yield* queue.claim(input("second"), budget).pipe(Effect.forkChild);
    yield* TestClock.adjust("1 second");
    assert.isDefined(second.pollUnsafe());
    assert.deepStrictEqual(asked, ["teammate"]);
  }).pipe(Effect.provide(layer)),
);

it.effect.each([
  ["owner-dm", "its own thread", "running", true],
  ["mate-dm", "another chat's thread", "running", false],
  // A crash after its run was stopped: T3 closes the session at the next start, never the turn.
  ["owner-dm", "its own thread", "stopped", false],
] as const)("a message in %s with a turn left on %s (%s) waits: %s", ([chat, , session, waits]) =>
  Effect.gen(function* () {
    const { queue, sql, ask, label } = yield* crowd;
    yield* sql`INSERT INTO avalon_agent_threads (thread_id, org_id, agent_id, started_at, chat_id)
      VALUES ('thread-owner', 'a', 'lead-a', 0, 'owner-dm')`;
    // The last thread launched is the busy one: another chat's turn doesn't wait for it.
    yield* sql`UPDATE avalon_leads SET thread_id = 'thread-owner' WHERE agent_id = 'lead-a'`;
    yield* sql`INSERT INTO orchestration_v2_projection_provider_turns (provider_turn_id, thread_id,
        provider_thread_id, node_id, ordinal, status, started_at, payload_json)
      VALUES ('turn', 'thread-owner', 'provider', 'node', 1, 'running', '2026-11-07T00:00:00.000Z', '{}')`;
    yield* sql`INSERT INTO orchestration_v2_projection_provider_threads (provider_thread_id, thread_id,
        provider, provider_session_id, status, updated_at, payload_json)
      VALUES ('provider', 'thread-owner', 'test', 'session', 'idle', '2026-11-07T00:00:00.000Z', '{}')`;
    yield* sql`INSERT INTO orchestration_v2_projection_provider_sessions (provider_session_id, provider,
        status, updated_at, payload_json)
      VALUES ('session', 'test', ${session}, '2026-11-07T00:00:00.000Z', '{}')`;
    yield* ask("ask", chat);
    yield* TestClock.adjust("20 seconds");
    assert.strictEqual(yield* label(chat), waits ? PHASE_LABELS.queued : PHASE_LABELS.preparing);
    assert.lengthOf(yield* queue.readyLeads(AvalonOrgId.make("a")), waits ? 0 : 1);
    const claimed = yield* Effect.result(queue.claim(input("next")));
    assert.strictEqual(
      Result.isFailure(claimed) && claimed.failure._tag === "AvalonEventQueueBusy",
      waits,
    );
  }).pipe(Effect.provide(layer)),
);

it.effect.each([false, true])(
  "a budget-held message answers its own chat when limits = %s",
  (limited) =>
    Effect.gen(function* () {
      yield* seed();
      const queue = yield* AvalonEventQueue.AvalonEventQueue;
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
        VALUES ('mate', 'a', 'mate', 'Mate', '2026-11-07T00:00:00.000Z', 'member')`;
      yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, direct_key, last_seq, created_at)
        VALUES ('mate-dm', 'a', 'direct', 'mate:lead-a', 0, '2026-11-07T00:00:00.000Z')`;
      yield* stored("held", "mate-dm", "mate");
      const [member] = yield* sql<{ memberId: string }>`SELECT member_id AS "memberId"
        FROM avalon_chat_members WHERE chat_id = 'mate-dm' AND person_id = 'mate'`;
      const message = {
        ...(yield* event("held", "chat.message")),
        chatId: AvalonChatId.make("mate-dm"),
        provenance: {
          _tag: "human" as const,
          personId: AvalonPersonId.make("mate"),
          memberId: AvalonMemberId.make(member!.memberId),
        },
      };
      yield* queue.enqueue(message);
      yield* sql`UPDATE avalon_events SET not_before = ${10 * ONE_MINUTE}, budget_deferred = 1`;
      yield* TestClock.adjust("20 seconds");
      if (limited) {
        const [ready] = yield* queue.readyLeads(AvalonOrgId.make("a"));
        assert.strictEqual(ready?.readyAt, 10 * ONE_MINUTE);
        return;
      }
      // Limits off: a budget hold no longer holds, and the turn's reply chat is the message's own.
      const claimed = yield* Effect.scoped(queue.claim(input("now")));
      assert.deepStrictEqual(
        claimed.map(({ eventId }) => eventId),
        ["held"],
      );
      assert.deepStrictEqual(yield* sql`SELECT reply_chat_id FROM avalon_wakeups`, [
        { reply_chat_id: "mate-dm" },
      ]);
    }).pipe(withWorkLimitsForTest(limited), Effect.provide(layer)),
);

it.effect("pausing an agent prevents new messages from steering into its running turn", () =>
  Effect.gen(function* () {
    yield* seed();
    const queue = yield* AvalonEventQueue.AvalonEventQueue;
    const sql = yield* SqlClient.SqlClient;
    yield* stored("first-ask", "chat-lead-a");
    yield* queue.enqueue(yield* event("first-ask", "chat.message"));
    yield* TestClock.adjust("2 seconds");
    const active = input("paused-steer");
    yield* Effect.scoped(queue.claim(active));
    yield* sql`UPDATE avalon_wakeups SET run_id = 'run-paused' WHERE wakeup_id = 'paused-steer'`;

    // Pause the agent while its turn is still running, then enqueue a new message from the owner.
    yield* sql`UPDATE avalon_agents SET paused_at = 1000 WHERE org_id = 'a' AND agent_id = 'lead-a'`;
    yield* stored("while-paused", "chat-lead-a");
    yield* queue.enqueue(yield* event("while-paused", "chat.message"));
    assert.deepStrictEqual(yield* queue.steer(active), []);

    // Once resumed (paused_at cleared), the queued message can steer into the running turn.
    yield* sql`UPDATE avalon_agents SET paused_at = NULL WHERE org_id = 'a' AND agent_id = 'lead-a'`;
    const steered = yield* queue.steer(active);
    assert.deepStrictEqual(
      steered.map((entry) => entry.eventId),
      ["while-paused"],
    );
  }).pipe(Effect.provide(layer)),
);
