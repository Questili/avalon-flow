import { assert, describe, it } from "@effect/vitest";
import {
  AvalonAgentId,
  AvalonChatId,
  AvalonPersonId,
  AvalonWakeupId,
} from "@t3tools/contracts/avalonChat";
import { AvalonMemoryItemId } from "@t3tools/contracts/avalonLead";
import type { AvalonPulseFact } from "@t3tools/contracts/avalonPulse";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import { leadWakeup } from "../lead/LeadDelivery.testkit.ts";
import { addJob, publishJobs } from "../spaceEngine/waits/jobs.testkit.ts";
import { deliverHeld } from "../triggers/heldDelivery.ts";
import { holdLine } from "../triggers/quietHold.ts";
import { addLead, fixture, orgId, seed } from "../triggers/routines.testkit.ts";
import { queueCheckIn } from "./checkIn.ts";
import { leftGiven, leftKind } from "./leftForCheckIn.ts";
import * as AvalonPulse from "./AvalonPulse.ts";
import {
  factSig,
  lateReminders,
  markCounted,
  markTold,
  settleCheckInTold,
  toldBy,
  untold,
} from "./told.ts";

// Invented facts only.
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const MONDAY = Date.UTC(2026, 10, 16, 9);
const iso = (ms: number) => DateTime.makeUnsafe(ms);
const fact = (over: Partial<AvalonPulseFact>): AvalonPulseFact => ({
  sense: "invoice_overdue",
  family: "money",
  key: "invoice_overdue:INV-9",
  subject: { kind: "record", key: "INV-9", title: "Invented invoice" },
  scope: {},
  since: iso(MONDAY - 10 * DAY),
  consequence: "Invented amount owed",
  actor: { _tag: "owner" },
  sensitive: true,
  wake: "sweep",
  handled: null,
  ...over,
});

it.effect.each([
  { body: "Please SEND THE ERP FOLLOW-UP. jobs:10 is separate.", kept: ["jobs:1"] },
  { body: "Pay is too short a title, and jobs:10 is another job.", kept: [] },
  { body: "One decision is ready.", card: "Can we start jobs:1?", kept: ["jobs:1"] },
  { body: "One decision is ready.", handle: true, kept: ["jobs:1"] },
  { body: undefined, handle: true, kept: [] },
  // A line left with the agent for this check-in is told once it posts, then closed.
  { body: "jobs:1 is waiting. Meera moved the kickoff.", left: true, kept: ["jobs:1"] },
  { body: undefined, left: true, kept: [] },
])("records what a check-in tells or handles ($body, handle $handle, left $left)", (row) =>
  Effect.gen(function* () {
    yield* seed();
    yield* TestClock.setTime(MONDAY);
    const sql = yield* SqlClient.SqlClient;
    const agentId = AvalonAgentId.make("lead-a");
    const chatId = AvalonChatId.make("chat-a");
    yield* sql`INSERT INTO avalon_trigger_settings VALUES (${orgId}, 'UTC', '08:30', '18:30',
      '03:00', 0, 1, '09:00', '[]')`;
    const [lead] = yield* sql<{ owner: AvalonPersonId }>`SELECT owner_person_id AS owner
      FROM avalon_agents WHERE org_id = ${orgId} AND agent_id = ${agentId}`;
    yield* publishJobs(orgId, lead!.owner);
    for (const what of ["Send the ERP follow-up", "Pay"])
      yield* addJob(orgId, lead!.owner, { what, holder: lead!.owner, due: "2026-11-15" });
    const queue = (at: number) =>
      queueCheckIn({
        orgId,
        agentId,
        scheduleId: AvalonMemoryItemId.make("checkin-afternoon"),
        title: "Afternoon check-in",
        what: "Afternoon check-in.",
        dueAt: at,
        looseAt: null,
        at,
        zone: "UTC",
        outside: { lines: [], seen: [] },
      });
    // Meera's word, left with the agent for the owner's check-in; its own fallback time is past.
    if (row.left === true)
      yield* holdLine({
        orgId,
        chatId,
        personId: lead!.owner,
        key: leftKind("wakeup-meera", "invented"),
        body: "The kickoff moved to Tue 1 Dec, 11:00.",
        audience: "chat",
        at: MONDAY,
        agentId,
        relay: {
          kind: "sent_by",
          agentId,
          personId: AvalonPersonId.make("meera"),
          personName: "Meera Iyer",
        },
      });
    const [held] = yield* sql<{ holdId: string }>`SELECT hold_id AS "holdId" FROM avalon_held_posts
      WHERE org_id = ${orgId}`;
    const leftKey = `left:${held?.holdId}`;
    assert.include(yield* queue(MONDAY), { _tag: "queued", facts: 2 });
    const [event] = yield* sql<{ eventId: string }>`SELECT event_id AS "eventId" FROM avalon_events
      WHERE org_id = ${orgId} AND tag = 'pulse' ORDER BY queued_at`;
    const eventId = event!.eventId;
    if (row.left === true) {
      assert.isTrue((yield* toldBy(orgId, [eventId])).has(leftKey));
      assert.deepStrictEqual(yield* leftGiven(orgId, [eventId]), [
        {
          from: "Meera Iyer",
          said: "The kickoff moved to Tue 1 Dec, 11:00.",
          since: "Mon 16 Nov, 09:00",
        },
      ]);
      // Taken by the check-in, it is never also sent as a message.
      const posted: Array<string> = [];
      const chat = {
        dismissArrival: () => Effect.die("No arrival note"),
        notice: (input: { readonly body: string }) =>
          Effect.sync(() => posted.push(input.body)).pipe(Effect.as({} as never)),
      };
      assert.strictEqual(yield* deliverHeld(orgId, chat), 0);
      // Another of the owner's agents is not given it.
      yield* addLead(orgId, "lead-other", "finance", "2026-11-07T00:00:00.000Z");
      yield* queueCheckIn({
        orgId,
        agentId: AvalonAgentId.make("lead-other"),
        scheduleId: AvalonMemoryItemId.make("checkin-other"),
        title: "Afternoon check-in",
        what: "Afternoon check-in.",
        dueAt: MONDAY,
        looseAt: null,
        manualId: "run-now-other",
        at: MONDAY,
        zone: "UTC",
        outside: { lines: [], seen: [] },
      });
      const [other] = yield* sql<{ eventId: string }>`SELECT event_id AS "eventId"
        FROM avalon_events WHERE org_id = ${orgId} AND agent_id = 'lead-other'`;
      assert.isFalse((yield* toldBy(orgId, [other!.eventId])).has(leftKey));
      yield* sql`DELETE FROM avalon_pulse_told WHERE event_id = ${other!.eventId}`;
    }
    const wakeupId = AvalonWakeupId.make(`wakeup-${eventId}`);
    const factKeys = yield* toldBy(orgId, [eventId]);
    const body = row.body;
    const messageId = yield* leadWakeup({
      orgId,
      eventId,
      chatId,
      ...(body === undefined ? {} : { body }),
    });
    yield* sql`UPDATE avalon_wakeups SET thread_id = 'thread-fixture'
      WHERE org_id = ${orgId} AND wakeup_id = ${wakeupId}`;
    if (row.card !== undefined) {
      yield* sql`INSERT INTO avalon_widgets (org_id, chat_id, widget_id, message_id, widget_class,
        type, revision, state_json, awaiting_json, updated_at)
        VALUES (${orgId}, ${chatId}, 'choice', ${messageId}, 'native', 'choice', 1,
          json_object('question', ${row.card}), '[]', '2026-11-16T09:00:01.000Z')`;
    }
    const keyOf = (key: string) => [...factKeys].find((factKey) => factKey.includes(`:${key}:`))!;
    if (row.handle === true) {
      yield* sql`UPDATE avalon_wakeups SET status = 'running', ended_at = NULL
        WHERE org_id = ${orgId} AND wakeup_id = ${wakeupId}`;
      yield* sql`UPDATE avalon_events SET state = 'claimed'
        WHERE org_id = ${orgId} AND event_id = ${eventId}`;
      yield* AvalonPulse.handle({
        orgId,
        at: MONDAY + 1_000,
        viewer: { _tag: "owner" },
        by: { _tag: "agent", agentId },
        factKey: keyOf("jobs:1"),
        action: "got_it",
        wakeupId,
      });
    }
    yield* settleCheckInTold({
      orgId,
      wakeupId,
      chatId,
      completed: true,
      readFacts: (factKeys) =>
        AvalonPulse.read({
          orgId,
          at: MONDAY + 2_000,
          viewer: { _tag: "owner" },
          includeHandled: true,
          factKeys,
        }).pipe(Effect.map((result) => result.facts)),
    });
    yield* sql`UPDATE avalon_events SET state = 'done'
      WHERE org_id = ${orgId} AND event_id = ${eventId}`;
    const kept = new Set(row.kept.map(keyOf));
    if (row.left === true && row.body !== undefined) kept.add(leftKey);
    assert.deepStrictEqual(yield* toldBy(orgId, [eventId]), kept);
    const tomorrow = MONDAY + DAY;
    // Until the owner reads the check-in it posted, the next one waits, and what it would tell.
    if (body !== undefined) {
      assert.deepStrictEqual(yield* queue(tomorrow), { _tag: "unread" });
      assert.lengthOf(
        yield* sql`SELECT 1 FROM avalon_quality_events
        WHERE org_id = ${orgId} AND kind = 'unread_checkin_backoff'`,
        1,
      );
      yield* sql`INSERT INTO avalon_read_state (chat_id, member_id, org_id, last_read_seq, updated_at)
        SELECT m.chat_id, m.member_id, m.org_id,
          (SELECT MAX(seq) FROM avalon_messages WHERE org_id = ${orgId} AND chat_id = ${chatId}), ''
        FROM avalon_chat_members m WHERE m.org_id = ${orgId} AND m.chat_id = ${chatId}
          AND m.principal_kind = 'person'`;
    }
    assert.include(yield* queue(tomorrow), { _tag: "queued" });
    const next = yield* sql<{ eventId: string }>`SELECT event_id AS "eventId" FROM avalon_events
      WHERE org_id = ${orgId} AND tag = 'pulse' AND event_id <> ${eventId} ORDER BY queued_at`;
    const offered = yield* toldBy(
      orgId,
      next.map((one) => one.eventId),
    );
    assert.isTrue(offered.has(keyOf("jobs:2")));
    // Told, it is closed; a check-in that posted nothing leaves it for the next one.
    assert.strictEqual(offered.has(leftKey), row.left === true && row.body === undefined);
    if (row.left === true)
      assert.deepStrictEqual(
        yield* sql<{ closed: number }>`SELECT delivered_at IS NOT NULL AS closed
          FROM avalon_held_posts WHERE org_id = ${orgId}`,
        [{ closed: row.body === undefined ? 0 : 1 }],
      );
    assert.strictEqual(
      offered.has(keyOf("jobs:1")),
      row.handle !== true && !row.kept.some((key) => key === "jobs:1"),
    );
  }).pipe(Effect.provide(fixture())),
);
it.effect("a check-in that never went, or failed under three times, releases its fact", () =>
  Effect.gen(function* () {
    yield* seed();
    const sql = yield* SqlClient.SqlClient;
    const personId = "owner-a";
    const invoice = fact({});
    const input = { orgId, personId, at: MONDAY, zone: "UTC", facts: [invoice] };
    for (const no of [1, 2, 3]) {
      const eventId = `invented-pulse-${no}`;
      yield* sql`INSERT INTO avalon_events (org_id, event_id, agent_id, tag, priority, json,
          received_at, queued_at, state)
        VALUES (${orgId}, ${eventId}, 'lead-a', 'pulse', 'P2', '{}', ${MONDAY}, ${MONDAY}, 'queued')`;
      yield* markTold({ ...input, eventId });
      assert.isEmpty(yield* untold({ ...input, anyState: true }));
      yield* sql`UPDATE avalon_events SET state = 'failed' WHERE org_id = ${orgId} AND event_id = ${eventId}`;
      const fresh = no < 3 ? [invoice] : [];
      assert.deepStrictEqual(yield* untold({ ...input, anyState: true }), fresh);
      assert.deepStrictEqual(yield* untold(input), fresh);
    }
    assert.lengthOf(yield* untold({ ...input, facts: [overdue(8)] }), 1);
    const waiting = { ...input, facts: [overdue(8)] };
    yield* sql`INSERT INTO avalon_events (org_id, event_id, agent_id, tag, priority, json,
          received_at, queued_at, state)
        VALUES (${orgId}, 'invented-waiting', 'lead-a', 'pulse', 'P2',
          ${`{"_checkInPause":{"overAt":${MONDAY + DAY}}}`}, ${MONDAY}, ${MONDAY}, 'queued')`;
    yield* markTold({ ...waiting, eventId: "invented-waiting" });
    assert.isEmpty(yield* untold({ ...waiting, at: MONDAY + DAY - 1 }));
    assert.lengthOf(yield* untold({ ...waiting, at: MONDAY + DAY }), 1);
  }).pipe(Effect.provide(fixture())),
);

// Another agent's check-in skips what the woken agent raised; what it never named comes back.
it.effect("an agent's own wake hands back to its owner's check-ins what it never named", () =>
  Effect.gen(function* () {
    yield* seed();
    yield* TestClock.setTime(MONDAY);
    const sql = yield* SqlClient.SqlClient;
    const named = fact({});
    const unnamed = fact({
      key: "invoice_overdue:INV-10",
      subject: { kind: "record", key: "INV-10", title: "Invented retainer" },
    });
    const eventId = "invented-holders";
    yield* sql`INSERT INTO avalon_events (org_id, event_id, agent_id, tag, priority, json,
        received_at, queued_at, state)
      VALUES (${orgId}, ${eventId}, 'lead-a', 'pulse', 'P2', '{}', ${MONDAY}, ${MONDAY}, 'queued')`;
    const told = { orgId, eventId, facts: [named, unnamed], at: MONDAY, zone: "UTC" };
    yield* markTold({ ...told, personId: "agent:lead-a" });
    yield* markTold({ ...told, personId: "owner-a" });
    yield* leadWakeup({ orgId, eventId, chatId: "chat-a", body: "INV-9 is still unpaid." });
    yield* settleCheckInTold({
      orgId,
      wakeupId: AvalonWakeupId.make(`wakeup-${eventId}`),
      chatId: AvalonChatId.make("chat-a"),
      completed: true,
      readFacts: () => Effect.succeed([named, unnamed]),
    });
    assert.deepStrictEqual(
      yield* sql`SELECT person_id AS "personId", fact_key AS key FROM avalon_pulse_told
        WHERE org_id = ${orgId} AND event_id = ${eventId} ORDER BY person_id, fact_key`,
      [
        { personId: "agent:lead-a", key: unnamed.key },
        { personId: "agent:lead-a", key: named.key },
        { personId: "owner-a", key: named.key },
      ],
    );
  }).pipe(Effect.provide(fixture())),
);

it.effect("a late task a notice only counted is new when first named, not still open", () =>
  Effect.gen(function* () {
    yield* seed();
    const sql = yield* SqlClient.SqlClient;
    const input = { orgId, personId: "owner-a", zone: "UTC" };
    yield* markCounted({ ...input, eventId: "invented-notice", facts: [lateTask(1)], at: MONDAY });
    yield* sql`INSERT INTO avalon_events (org_id, event_id, agent_id, tag, priority, json,
        received_at, queued_at, state)
      VALUES (${orgId}, 'invented-pulse', 'lead-a', 'pulse', 'P2', '{}', ${MONDAY + DAY},
        ${MONDAY + DAY}, 'done')`;
    yield* markTold({
      ...input,
      eventId: "invented-pulse",
      facts: [lateTask(3)],
      at: MONDAY + DAY,
    });
    assert.deepStrictEqual(
      [...(yield* lateReminders(orgId, ["invented-pulse"], [lateTask(3)], "UTC")).keys()],
      [],
    );
  }).pipe(Effect.provide(fixture())),
);

const overdue = (days: number) =>
  fact({ measure: { value: days, unit: "days", threshold: 7, from: { _tag: "default" } } });
const lateTask = (days: number) =>
  fact({
    sense: "task_late",
    measure: { value: days * 24, unit: "hours", threshold: 0, from: { _tag: "default" } },
  });
const lateEntry = (days: number) =>
  fact({
    sense: "entry_late",
    key: "entry_late:LIC-4:due=1",
    measure: { value: days * 24, unit: "hours", threshold: 24, from: { _tag: "default" } },
  });
const entrySoon = (hours: number) =>
  fact({
    sense: "entry_late",
    key: "entry_late:LIC-4:soon=1",
    measure: { value: hours, unit: "hours", threshold: 72, from: { _tag: "default" } },
  });
const offCheck = (days: number) =>
  fact({
    sense: "entry_check",
    key: "entry_check:STK-2",
    measure: { value: days * 24, unit: "hours", threshold: 24, from: { _tag: "default" } },
  });
const dueIn = (hours: number) =>
  fact({
    sense: "task_due_soon",
    measure: { value: hours, unit: "hours", threshold: 24, from: { _tag: "default" } },
  });

const held = (agentId: string) => ({
  by: { _tag: "agent" as const, agentId: AvalonAgentId.make(agentId) },
  at: iso(MONDAY),
  until: iso(MONDAY + DAY),
  note: null,
});

describe("what a told fact is compared on", () => {
  it.each([
    { name: "a late list entry from day one to two", a: lateEntry(1), b: lateEntry(2), same: true },
    { name: "a late list entry reaches day three", a: lateEntry(2), b: lateEntry(3), same: false },
    { name: "a late list entry reaches day seven", a: lateEntry(6), b: lateEntry(7), same: false },
    { name: "a late list entry a week on", a: lateEntry(13), b: lateEntry(14), same: false },
    { name: "a late list entry within its week", a: lateEntry(8), b: lateEntry(13), same: true },
    { name: "a list entry coming due, a day on", a: entrySoon(60), b: entrySoon(36), same: true },
    { name: "a list entry off its check for days", a: offCheck(1), b: offCheck(9), same: true },
    { name: "a day older, same chase interval", a: overdue(8), b: overdue(13), same: true },
    { name: "past another chase interval", a: overdue(13), b: overdue(14), same: false },
    { name: "due tomorrow, then due today", a: dueIn(30), b: dueIn(5), same: false },
    { name: "due later today, an hour on", a: dueIn(6), b: dueIn(5), same: true },
    {
      name: "a hold changing hands",
      a: fact({
        measure: { value: 8, unit: "days", threshold: 7, from: { _tag: "default" } },
        handled: held("fin"),
      }),
      b: fact({
        measure: { value: 8, unit: "days", threshold: 7, from: { _tag: "default" } },
        handled: held("chief"),
      }),
      same: true,
    },
    {
      name: "a renewal into the days to draft it",
      a: fact({ sense: "renewal_due", stage: "heads_up" }),
      b: fact({ sense: "renewal_due", stage: "draft" }),
      same: false,
    },
  ])("$name", ({ a, b, same }) => {
    const at = MONDAY - (a.sense === "task_due_soon" && same === false ? DAY : 0);
    assert.strictEqual(factSig(a, at, "UTC") === factSig(b, MONDAY, "UTC"), same);
  });

  it("a hold that ran out reads as open again", () => {
    const held = fact({
      handled: {
        by: { _tag: "agent", agentId: AvalonAgentId.make("fin") },
        at: iso(MONDAY - DAY),
        until: iso(MONDAY - HOUR),
        note: null,
      },
    });
    assert.strictEqual(factSig(held, MONDAY, "UTC"), factSig(fact({}), MONDAY, "UTC"));
  });
});
