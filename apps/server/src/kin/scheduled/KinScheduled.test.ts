import { assert, it } from "@effect/vitest";
import {
  KinAgentId,
  KinChatId,
  KinEventId,
  KinMemoryItemId,
  KinPersonId,
  KinTriggerFireId,
  KinTriggerId,
  KinWidgetId,
  kinReminderWidgetId,
  kinScheduledTaskWidgetId,
  KinScheduledTaskCard,
  type KinTriggerFired,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import { KinChatService } from "../chat/KinChatService.ts";
import { KinRefreshObserver } from "../chat/KinRefreshHub.ts";
import { KinChatHub } from "../chat/KinChatHub.ts";
import * as Repository from "../chat/KinChatRepository.ts";
import { KinIdentity } from "../chat/KinIdentity.ts";
import * as Handler from "../handler/KinHandler.ts";
import { iso } from "../dayText.ts";
import * as Budget from "../lead/KinBudget.ts";
import * as LeadDelivery from "../lead/LeadDelivery.ts";
import * as MemoryCache from "../memory/MemoryCache.ts";
import * as Inbox from "../triggers/KinTriggerInbox.ts";
import * as DeferralFlow from "../triggers/deferralFlow.ts";
import * as TriggerScheduler from "../triggers/KinTriggerScheduler.ts";
import * as TriggerService from "../triggers/KinTriggerService.ts";
import { onHostClock } from "../pulse/checkInSeeds.ts";
import { KinSealed } from "../replay/sealed.ts";
import * as CheckIns from "../pulse/checkIns.ts";
import * as Native from "../triggers/kinSchedules.ts";
import { nativeScheduler } from "../triggers/kinSchedules.testkit.ts";
import { fixture, item, orgId, otherOrg, seed } from "../triggers/routines.testkit.ts";
import * as KinWhy from "../why/KinWhy.ts";
import { applyScheduledTaskTap, describeScheduledTaskTap } from "../widgets/scheduledTaskCard.ts";
import * as Scheduled from "./KinScheduled.ts";
import { failurePause, markAdmission, recordRun, scheduledGate } from "./runs.ts";
import { scheduledId } from "./rows.ts";

const at = Date.parse("2026-12-05T17:50:00.000Z");
const reset = Date.parse("2026-12-05T18:30:00.000Z");
const timestamp = iso(at);
const ownerTime = { at: "07:00", days: [1] };
const hostTime = ({ at: time, days }: typeof ownerTime) =>
  onHostClock(time, days, "Asia/Kolkata", Native.hostTimeZone(), at);
const caller = (personId: string) => ({
  _tag: "person" as const,
  orgId,
  personId: KinPersonId.make(personId),
});
const owner = caller("owner-a");
const coOwner = caller("co-owner-a");
const member = caller("member-a");
const office = KinChatId.make("office-member");
const reminder = item("def-fixture", {
  kind: "deferral",
  path: "deferrals/def-fixture.md",
  title: "Call the shop",
  due: "2026-12-05T23:25+05:30",
  on_due: "remind",
  said_by: member.personId,
  chat: office,
});
const decision = item("def-decision", {
  kind: "deferral",
  due: reminder.due,
  path: "deferrals/def-decision.md",
  title: "Check the dispatch",
  on_due: "ask",
  owner: "member",
  chat: KinChatId.make("chat-a"),
  said_by: owner.personId,
});
const selfFollowUps = [
  {
    ...reminder,
    id: KinMemoryItemId.make("def-agent-note"),
    path: "deferrals/def-agent-note.md",
    title: "Check the dispatch room",
    trust: "agent" as const,
    said_by: "lead-a",
  },
  {
    ...reminder,
    id: KinMemoryItemId.make("def-unknown-note"),
    path: "deferrals/def-unknown-note.md",
    title: "Check missing dispatch slips",
    said_by: "unknown",
  },
];
const decisionId = scheduledId("once", decision.id);
const repeat = item("sch-member", {
  kind: "deferral",
  path: "deferrals/sch-member.md",
  title: "Count open tasks",
  every: { at: "23:55", days: [0, 1, 2, 3, 4, 5, 6] },
  said_by: owner.personId,
  chat: KinChatId.make("chat-a"),
});
const list = { orgId, scope: "mine" as const };
const nativeId = scheduledId("native", "sch-native");
const reminderId = scheduledId("once", reminder.id);
const repeatId = scheduledId("memory", repeat.id);
const key = (id: typeof nativeId) => ({ orgId, id });
const bindNative = nativeScheduler(orgId, "lead-a", { launches: [], sends: [] }, new Map());
const layer = Layer.mergeAll(Scheduled.layer, Handler.layer, TriggerService.layer).pipe(
  Layer.provideMerge(DeferralFlow.layer),
  Layer.provideMerge(LeadDelivery.layer),
  Layer.provideMerge(Budget.layer.pipe(Layer.provide(MemoryCache.layer))),
  Layer.provideMerge(Native.layer.pipe(Layer.provideMerge(bindNative))),
  Layer.provideMerge(fixture([reminder, repeat, decision, ...selfFollowUps])),
);
const setup = Effect.fn("test.scheduled.setup")(function* () {
  yield* seed();
  yield* TestClock.setTime(at);
  const sql = yield* SqlClient.SqlClient;
  yield* sql`UPDATE kin_people SET access = 'owner' WHERE org_id = ${orgId} AND person_id = ${owner.personId}`;
  yield* sql`INSERT INTO kin_people (person_id, org_id, handle, display_name, created_at, access, time_zone)
    VALUES (${member.personId}, ${orgId}, 'member', 'Member', ${timestamp}, 'member', 'Asia/Kolkata'),
      (${coOwner.personId}, ${orgId}, 'co-owner', 'Co-owner', ${timestamp}, 'co_owner', 'Asia/Kolkata')`;
  yield* sql`INSERT INTO kin_chats (chat_id, org_id, kind, direct_key, last_seq, created_at)
    VALUES (${office}, ${orgId}, 'direct', ${`${member.personId}:lead-a`}, 0, ${timestamp})`;
  yield* sql`INSERT INTO kin_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
    VALUES ('office-member-person', ${orgId}, ${office}, 'person', ${member.personId}, 'member', ${timestamp})`;
  yield* sql`INSERT INTO kin_chat_members (member_id, org_id, chat_id, principal_kind, agent_id, role, joined_at)
    VALUES ('office-member-agent', ${orgId}, ${office}, 'agent', 'lead-a', 'member', ${timestamp})`;
  yield* sql`INSERT INTO kin_trigger_settings (org_id, time_zone, morning_brief, evening_summary, dream, full_rebuild_weekday, owner_check_weekday, owner_check, quiet_hours_json)
    VALUES (${orgId}, 'Asia/Kolkata', '08:30', '18:30', '03:00', 0, 1, '09:00', '{"from":"21:00","to":"08:00"}')`;
  yield* sql`UPDATE kin_chats SET direct_key = 'owner-a:lead-a' WHERE org_id = ${orgId} AND chat_id = 'chat-a'`;
  yield* sql`UPDATE kin_leads SET models_json = '{"instanceId":"claude","model":"fixture-model"}'
    WHERE org_id = ${orgId} AND agent_id = 'lead-a'`;
  yield* (yield* Native.KinSchedules).save({
    orgId,
    agentId: KinAgentId.make("lead-a"),
    scheduleId: KinMemoryItemId.make("sch-native"),
    existing: false,
    chatId: KinChatId.make("chat-a"),
    sourceEvent: "source-event",
    saidBy: owner.personId,
    title: "Daily note",
    prompt: "Read the list.",
    every: hostTime(ownerTime),
    ownerTime,
    now: at,
  });
  const triggers = yield* TriggerService.KinTriggerService;
  yield* triggers.syncOrg(orgId, [reminder, repeat]);
  assert.deepEqual(
    yield* sql`SELECT id, item_id, owner_person_id FROM kin_scheduled_memory WHERE org_id = ${orgId} ORDER BY id`,
    [
      { id: reminderId, item_id: reminder.id, owner_person_id: member.personId },
      { id: repeatId, item_id: repeat.id, owner_person_id: owner.personId },
    ],
  );
  return yield* Scheduled.KinScheduled;
});

it.effect("lists a sealed native slot but refuses Run now and leaves due fires untouched", () =>
  Effect.gen(function* () {
    const service = yield* setup();
    const sql = yield* SqlClient.SqlClient;
    yield* sql`CREATE TABLE kin_replay_native_schedules AS
      SELECT task_id,title,enabled,schedule_json,next_run_at,last_run_at,'' AS prompt FROM scheduled_tasks`;
    yield* sql`UPDATE kin_replay_native_schedules SET schedule_json = '{"type":"fixed_time","timeOfDay":"12:00"}'`;
    yield* sql`DELETE FROM scheduled_tasks`;
    const fire: KinTriggerFired = {
      orgId,
      fireId: KinTriggerFireId.make("existing-native-fire"),
      dueAt: timestamp,
      firedAt: timestamp,
      lateByMs: 0,
      payload: {
        kind: "time",
        triggerId: KinTriggerId.make(nativeId),
        subject: { type: "scheduled_task", itemId: KinMemoryItemId.make("sch-native") },
      },
    };
    yield* sql`INSERT INTO kin_trigger_inbox (org_id,fire_id,payload_json,received_at)
      VALUES (${orgId},${fire.fireId},${JSON.stringify(fire)},${at})`;
    yield* TestClock.setTime(at + 360_000);
    const { item } = yield* service.get(owner, key(nativeId));
    assert.strictEqual(item.id, nativeId);
    assert.isFalse(item.can.runNow);
    for (const [actor, id] of [
      [owner, nativeId],
      [owner, repeatId],
      [member, reminderId],
    ] as const)
      assert.strictEqual(
        (yield* Effect.flip(service.runNow(actor, key(id)))).message,
        "Scheduled is read-only in a sealed replay.",
      );
    const inbox = sql`SELECT fire_id, consumed_at FROM kin_trigger_inbox WHERE org_id = ${orgId} ORDER BY fire_id`;
    const before = yield* inbox;
    const handler = yield* Handler.KinHandler;
    yield* (yield* TriggerScheduler.KinTriggerScheduler).runDue();
    yield* handler.drainNative(orgId);
    yield* handler.drain(orgId);
    assert.deepEqual(yield* inbox, before);
    assert.strictEqual(
      (yield* Effect.flip(
        CheckIns.act([owner], {
          orgId,
          scheduleId: KinMemoryItemId.make("sch-native"),
          action: "run_now",
        }).pipe(
          Effect.provide(
            Layer.mock(KinIdentity)({
              owner,
              isAgentThread: () => false,
              isLeadThread: () => false,
            }),
          ),
        ),
      )).message,
      "Scheduled is read-only in a sealed replay.",
    );
    assert.isEmpty(yield* sql`SELECT 1 FROM kin_events WHERE org_id = ${orgId}`);
    assert.isEmpty(
      yield* sql`SELECT 1 FROM kin_schedules WHERE org_id = ${orgId} AND run_now_at IS NOT NULL`,
    );
  }).pipe(Effect.provide(layer), Effect.provideService(KinSealed, { takenAt: at })),
);

it.effect(
  "lists mine for a member and everyone's for either owner; hides foreign and private IDs",
  () =>
    Effect.gen(function* () {
      const service = yield* setup();
      const mine = yield* service.list(member, list);
      assert.deepEqual(
        mine.items.map(({ id }) => id),
        [reminderId],
      );
      assert.isFalse(mine.canListEveryone);
      assert.strictEqual(mine.allowance.cap, 20);
      assert.strictEqual(mine.allowance.resetsAt, iso(reset));
      assert.deepInclude(
        mine.items.find(({ id }) => id === reminderId),
        {
          agentRuns: false,
          timeZone: "Asia/Kolkata",
          nextAt: iso(at + 300_000),
        },
      );
      const everyone = { orgId, scope: "everyone" as const };
      assert.include(
        (yield* Effect.flip(service.list(member, everyone))).message,
        "Only the owner or a co-owner",
      );
      for (const actor of [owner, coOwner]) {
        const all = yield* service.list(actor, everyone);
        assert.lengthOf(all.items, 3);
        assert.strictEqual(all.allowance.cap, 60);
        assert.isTrue(all.canListEveryone);
      }
      assert.strictEqual(
        (yield* Effect.flip(service.get(member, key(nativeId)))).reason,
        "not_found",
      );
      assert.strictEqual(
        (yield* Effect.flip(service.list(member, { ...list, orgId: otherOrg }))).reason,
        "not_found",
      );
    }).pipe(Effect.provide(layer)),
);

it.effect("records the pauser, locks a member out of owner pauses, but lets them delete", () =>
  Effect.gen(function* () {
    const service = yield* setup();
    yield* service.pause(coOwner, { ...key(reminderId), note: "Until Friday" });
    const { item } = yield* service.get(member, key(reminderId));
    assert.deepEqual(item.pause, {
      by: { personId: coOwner.personId, name: "Co-owner" },
      note: "Until Friday",
    });
    assert.isFalse(item.can.resume);
    assert.isFalse(item.can.runNow);
    assert.isTrue(item.can.delete);
    assert.include(
      (yield* Effect.flip(service.resume(member, key(reminderId)))).message,
      "Only the owner or a co-owner",
    );
    assert.include(
      (yield* Effect.flip(service.runNow(member, key(reminderId)))).message,
      "Only the owner or a co-owner",
    );
    assert.include(
      (yield* Effect.flip(service.runNow(coOwner, key(reminderId)))).message,
      "Only the person",
    );
    yield* service.resume(coOwner, key(reminderId));
    assert.isNull((yield* service.get(member, key(reminderId))).item.pause);
    yield* service.pause(owner, key(reminderId));
    yield* service.delete(member, key(reminderId));
    assert.strictEqual(
      (yield* Effect.flip(service.get(member, key(reminderId)))).reason,
      "not_found",
    );
    yield* service.pause(owner, key(nativeId));
    assert.include(
      (yield* Effect.flip(service.resume(coOwner, key(nativeId)))).message,
      "Only the owner",
    );
    yield* service.resume(owner, key(nativeId));
    const sql = yield* SqlClient.SqlClient;
    yield* sql`UPDATE kin_schedules SET said_by = ${coOwner.personId}
      WHERE org_id = ${orgId} AND schedule_id = 'sch-native'`;
    yield* service.pause(owner, key(nativeId));
    assert.include(
      (yield* Effect.flip(service.resume(coOwner, key(nativeId)))).message,
      "another co-owner",
    );
    yield* service.resume(owner, key(nativeId));
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "runs a member's own paused fixed reminder without starting an agent, and leaves the pause alone",
  () =>
    Effect.gen(function* () {
      const service = yield* setup();
      assert.isFalse((yield* service.list(member, list)).items[0]?.agentRuns);
      yield* service.pause(member, key(reminderId));
      yield* service.runNow(member, key(reminderId));
      yield* (yield* Handler.KinHandler).drain(orgId);
      const { item, runs } = yield* service.get(member, key(reminderId));
      assert.isNotNull(item.pause);
      assert.deepEqual(runs, [{ at: timestamp, outcome: "posted" }]);
      assert.strictEqual((yield* service.list(member, list)).allowance.usedToday, 0);
      const sql = yield* SqlClient.SqlClient;
      assert.deepEqual(
        yield* sql`SELECT body FROM kin_messages WHERE org_id = ${orgId} AND chat_id = ${office} ORDER BY seq`,
        [{ body: "Reminder: Call the shop." }],
      );
      assert.deepEqual(
        yield* sql`SELECT event_id FROM kin_events WHERE org_id = ${orgId} AND tag = 'deferral.due' ORDER BY event_id`,
        [],
      );
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "keeps five results past inbox pruning and pauses and tells the setter once after three failures",
  () =>
    Effect.gen(function* () {
      const service = yield* setup();
      const sql = yield* SqlClient.SqlClient;
      const repo = yield* Repository.KinChatRepository;
      const hub = yield* KinChatHub;
      const deps = { sql, repo, hub: Option.some(hub) };
      for (let index = 0; index < 7; index++) {
        const reason = index >= 3 ? "The agent couldn't finish this run." : null;
        yield* sql.withTransaction(
          recordRun(deps, orgId, repeatId, `fire-${index}`, at + index, reason),
        );
      }
      const { item, runs } = yield* service.get(owner, key(repeatId));
      assert.deepInclude(item.pause, { by: null, note: failurePause });
      assert.lengthOf(runs, 5);
      assert.deepEqual(
        runs.map((run) => run.at),
        [6, 5, 4, 3, 2].map((index) => iso(at + index)),
      );
      assert.deepEqual(
        yield* sql`SELECT body FROM kin_messages WHERE org_id = ${orgId}
      AND chat_id = 'chat-a' AND body LIKE '%Paused after%' ORDER BY seq`,
        [{ body: '"Count open tasks": Paused after 3 failed runs.' }],
      );
      yield* sql`INSERT INTO kin_trigger_inbox (org_id, fire_id, payload_json, received_at, consumed_at)
      VALUES (${orgId}, 'fire-2', '{}', ${at}, ${at})`;
      assert.strictEqual(
        yield* (yield* Inbox.KinTriggerInbox).pruneConsumed(at + 8 * 86_400_000),
        1,
      );
      assert.deepEqual((yield* service.get(owner, key(repeatId))).runs, runs);
    }).pipe(Effect.provide(layer)),
);

it.effect("holds a capped agent run until local midnight while fixed reminders still post", () =>
  Effect.gen(function* () {
    const service = yield* setup();
    const sql = yield* SqlClient.SqlClient;
    yield* sql`UPDATE kin_schedules SET said_by = ${member.personId}, chat_id = ${office},
      source_event = 'kin-settings:scheduled:a:sch-native'
      WHERE org_id = ${orgId} AND schedule_id = 'sch-native'`;
    const occurrence = (id: string): KinTriggerFired => ({
      orgId,
      fireId: KinTriggerFireId.make(id),
      dueAt: timestamp,
      firedAt: timestamp,
      lateByMs: 0,
      payload: {
        kind: "time",
        triggerId: KinTriggerId.make(nativeId),
        subject: { type: "scheduled_task", itemId: KinMemoryItemId.make("sch-native") },
      },
    });
    for (let i = 0; i < 20; i++)
      yield* markAdmission(sql, occurrence(`used-${i}`), member.personId, "2026-12-05");
    assert.isTrue(
      (yield* service.list(member, list)).items.find(({ id }) => id === nativeId)?.agentRuns,
    );
    const fire = occurrence("native-slot:waiting");
    yield* sql`INSERT INTO kin_trigger_inbox (org_id, fire_id, payload_json, received_at)
      VALUES (${orgId}, ${fire.fireId}, ${JSON.stringify(fire)}, ${at})`;
    const handler = yield* Handler.KinHandler;
    yield* handler.drainNative(orgId);
    const waited = yield* service.get(member, key(nativeId));
    assert.strictEqual(waited.item.waitsUntil, iso(reset));
    assert.lengthOf(waited.runs, 0);
    assert.strictEqual((yield* service.list(member, list)).allowance.usedToday, 20);
    yield* service.runNow(member, key(reminderId));
    yield* handler.drain(orgId);
    assert.strictEqual((yield* service.get(member, key(reminderId))).runs[0]?.outcome, "posted");
    yield* TestClock.setTime(reset);
    assert.strictEqual((yield* service.list(member, list)).allowance.usedToday, 0);
    assert.strictEqual((yield* scheduledGate(sql, fire, reset)).kind, "run");
    yield* handler.drainNative(orgId);
    assert.isNull((yield* service.get(member, key(nativeId))).item.waitsUntil);
    assert.strictEqual((yield* service.list(member, list)).allowance.usedToday, 1);
    assert.strictEqual(
      (yield* sql<{ person: string }>`SELECT json_extract(json, '$.origin.personId') AS person
      FROM kin_events WHERE org_id = ${orgId} AND tag = 'deferral.due' ORDER BY event_id`)[0]
        ?.person,
      member.personId,
    );
    yield* sql`DELETE FROM kin_trigger_inbox WHERE org_id = ${orgId} AND fire_id = ${fire.fireId}
      AND consumed_at IS NOT NULL`;
    yield* sql`UPDATE kin_events SET state = 'failed' WHERE org_id = ${orgId} AND tag = 'deferral.due'`;
    yield* (yield* LeadDelivery.KinLeadDelivery).settle(orgId);
    assert.deepEqual((yield* service.get(member, key(nativeId))).runs, [
      { at: iso(reset), outcome: "could_not_run", reason: "The agent couldn't finish this run." },
    ]);
  }).pipe(Effect.provide(layer)),
);

it.effect("a decision deferral waits through pause and the cap, then settles once", () =>
  Effect.gen(function* () {
    const service = yield* setup();
    yield* (yield* TriggerService.KinTriggerService).syncItem(decision);
    assert.isTrue(
      (yield* service.list(owner, list)).items.find(({ id }) => id === decisionId)?.agentRuns,
    );
    yield* service.pause(owner, key(decisionId));

    const sql = yield* SqlClient.SqlClient;
    yield* sql`UPDATE kin_people SET time_zone = 'Asia/Kolkata'
      WHERE org_id = ${orgId} AND person_id = ${owner.personId}`;
    const cap = (yield* service.list(owner, list)).allowance.cap;
    yield* sql`WITH RECURSIVE used(slot) AS (SELECT 1 UNION ALL SELECT slot + 1 FROM used WHERE slot < ${cap})
      INSERT INTO kin_scheduled_admissions (org_id, fire_id, person_id, day)
      SELECT ${orgId}, 'used-' || slot, ${owner.personId}, '2026-12-05' FROM used`;
    yield* TestClock.setTime(at + 300_000);
    yield* (yield* TriggerScheduler.KinTriggerScheduler).runDue();
    const handler = yield* Handler.KinHandler;
    yield* handler.drain(orgId);
    const paused = yield* service.get(owner, key(decisionId));
    assert.isNotNull(paused.item.pause);
    assert.isNull(paused.item.waitsUntil);
    assert.isEmpty(paused.runs);
    const whyInput = { orgId, chatId: KinChatId.make("chat-a") };
    const diagnostics = yield* KinWhy.KinWhy.pipe(Effect.provide(KinWhy.layer));
    const pausedWhy = (yield* diagnostics.chat(whyInput)).entries.find(
      ({ code }) => code === "schedule_paused",
    );
    assert.include(pausedWhy, { subject: "deferral", until: null });

    yield* service.resume(owner, key(decisionId));
    yield* handler.drain(orgId);
    const held = yield* service.get(owner, key(decisionId));
    assert.strictEqual(held.item.waitsUntil, iso(reset));
    assert.isEmpty(held.runs);
    const heldWhy = (yield* diagnostics.chat(whyInput)).entries.find(
      ({ id }) => id === pausedWhy?.id,
    );
    assert.include(heldWhy, { code: "scheduled_limit", subject: "deferral" });
    assert.strictEqual(heldWhy?.until ? DateTime.toEpochMillis(heldWhy.until) : null, reset);
    assert.strictEqual((yield* service.list(owner, list)).allowance.usedToday, cap);

    yield* TestClock.setTime(reset);
    yield* handler.drain(orgId);
    yield* handler.drain(orgId);
    const settled = yield* service.get(owner, key(decisionId));
    assert.isTrue(settled.item.completed);
    assert.isNull(settled.item.waitsUntil);
    assert.deepStrictEqual(settled.runs, [{ at: iso(reset), outcome: "posted" }]);
    assert.strictEqual((yield* service.list(owner, list)).allowance.usedToday, 1);
    assert.deepEqual(
      yield* sql`SELECT json_extract(json, '$.subject.type') AS type
      FROM kin_events WHERE org_id = ${orgId}
        AND json_extract(json, '$.subject.itemId') = ${decision.id} ORDER BY event_id`,
      [{ type: "deferral" }],
    );
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "only the setter can edit a native item's words and timing, without lifting a pause",
  () =>
    Effect.gen(function* () {
      const service = yield* setup();
      yield* service.attach(yield* Native.KinSchedules);
      const edit = {
        ...key(nativeId),
        title: "Friday note",
        words: "List what shipped.",
        every: { at: "12:00", days: [5] },
      };
      assert.include((yield* Effect.flip(service.edit(coOwner, edit))).message, "Only the person");
      yield* service.pause(coOwner, key(nativeId));
      const sql = yield* SqlClient.SqlClient;
      const readOwnerTime = Effect.gen(function* () {
        const source = yield* Native.readSchedule(sql, orgId, "sch-native");
        return Option.getOrThrow(Native.decodeOwnerTime(source?.ownerTime));
      });
      assert.deepInclude((yield* service.get(owner, key(nativeId))).item, {
        schedule: { type: "fixed_time", timeOfDay: ownerTime.at, weekdays: ownerTime.days },
        timeZone: "Asia/Kolkata",
      });
      yield* service.edit(owner, { ...edit, every: ownerTime });
      assert.deepEqual(yield* readOwnerTime, { ...ownerTime, host: hostTime(ownerTime) });
      yield* service.edit(owner, edit);
      assert.deepEqual(yield* readOwnerTime, { ...edit.every, host: hostTime(edit.every) });
      const detail = yield* service.get(owner, key(nativeId));
      assert.strictEqual(detail.words, edit.words);
      assert.strictEqual(detail.item.title, edit.title);
      assert.strictEqual(detail.item.pause?.by?.personId, coOwner.personId);
      assert.deepInclude(detail.item, {
        schedule: { type: "fixed_time", timeOfDay: edit.every.at, weekdays: edit.every.days },
        timeZone: "Asia/Kolkata",
      });
    }).pipe(Effect.provide(layer)),
);

it.effect("retains a leaver's scheduled item for the owner to delete without running it", () =>
  Effect.gen(function* () {
    const service = yield* setup();
    const sql = yield* SqlClient.SqlClient;
    yield* sql`UPDATE kin_people SET removed_at = ${timestamp}
      WHERE org_id = ${orgId} AND person_id = ${member.personId}`;
    assert.strictEqual(
      (yield* Effect.flip(service.get(member, key(reminderId)))).reason,
      "not_found",
    );
    const { item } = yield* service.get(owner, key(reminderId));
    assert.deepInclude(item.can, { resume: false, runNow: false, delete: true });
    assert.include(item.pause?.note ?? "", "has left");
    assert.include((yield* Effect.flip(service.resume(owner, key(reminderId)))).message, "No one");
    yield* service.delete(owner, key(reminderId));
    assert.strictEqual(
      (yield* Effect.flip(service.get(owner, key(reminderId)))).reason,
      "not_found",
    );
  }).pipe(Effect.provide(layer)),
);

const decodeCard = Schema.decodeUnknownEffect(KinScheduledTaskCard);
const standingCard = Effect.fn("test.scheduled.standingCard")(function* (itemId: string) {
  const repo = yield* Repository.KinChatRepository;
  const widgetId = KinWidgetId.make(kinScheduledTaskWidgetId(orgId, itemId));
  const widget = Option.getOrThrow(yield* repo.getWidget({ orgId, widgetId }));
  const card = yield* decodeCard(widget.state);
  return { widget, card };
});

it.effect("the existing chat card shows an automatic pause and can resume it", () =>
  Effect.gen(function* () {
    const service = yield* setup();
    const sql = yield* SqlClient.SqlClient;
    const repo = yield* Repository.KinChatRepository;
    const hub = yield* KinChatHub;
    const chat = yield* KinChatService;
    for (let n = 1; n <= 3; n++)
      yield* sql.withTransaction(
        recordRun(
          { sql, repo, hub: Option.some(hub) },
          orgId,
          repeatId,
          `failed-${n}`,
          at + n,
          "The agent couldn't finish this run.",
        ),
      );
    yield* (yield* TriggerService.KinTriggerService).syncOrg(orgId, [reminder, repeat]);
    const { widget, card } = yield* standingCard(repeat.id);
    assert.deepInclude(card, { status: "paused", pauseNote: failurePause, nextRunAt: null });
    const tap = yield* describeScheduledTaskTap(widget, "resume", card.itemId);
    const refused = yield* sql
      .withTransaction(applyScheduledTaskTap(widget, tap, at, coOwner.personId))
      .pipe(Effect.flip);
    assert.deepInclude(refused, { reason: "not_allowed" });
    assert.isNotNull((yield* service.get(owner, key(repeatId))).item.pause);
    yield* chat.act(owner, {
      widgetId: widget.widgetId,
      revision: widget.revision,
      actionId: "resume",
      value: card.itemId,
      clientActionId: "resume-after-failures",
    });
    assert.isNull((yield* service.get(owner, key(repeatId))).item.pause);
    assert.strictEqual((yield* standingCard(repeat.id)).card.status, "active");
    yield* sql.withTransaction(
      recordRun(
        { sql, repo, hub: Option.some(hub) },
        orgId,
        repeatId,
        "failed-again",
        at + 4,
        "The agent couldn't finish this run.",
      ),
    );
    assert.isNull((yield* service.get(owner, key(repeatId))).item.pause);
  }).pipe(Effect.provide(layer)),
);

it.effect("a blocked memory Run now clears its own tap so a later Run now wakes the agent", () =>
  Effect.gen(function* () {
    const service = yield* setup();
    const sql = yield* SqlClient.SqlClient;
    const handler = yield* Handler.KinHandler;
    assert.isTrue(
      (yield* service.list(owner, list)).items.find(({ id }) => id === repeatId)?.agentRuns,
    );
    yield* service.runNow(owner, key(repeatId));
    yield* service.pause(coOwner, key(repeatId));
    yield* handler.drain(orgId);
    const taps = sql`SELECT run_now_at AS "runNowAt" FROM kin_scheduled_tasks
      WHERE org_id = ${orgId} AND item_id = ${repeat.id} ORDER BY item_id`;
    assert.deepEqual(yield* taps, [{ runNowAt: null }]);
    yield* service.resume(owner, key(repeatId));
    yield* TestClock.setTime(at + 1);
    yield* service.runNow(owner, key(repeatId));
    yield* handler.drain(orgId);
    assert.deepEqual(
      yield* sql`SELECT json_extract(json, '$.subject.type') AS type FROM kin_events
      WHERE org_id = ${orgId} AND json_extract(json, '$.subject.itemId') = ${repeat.id} ORDER BY event_id`,
      [{ type: "scheduled_task" }],
    );
  }).pipe(Effect.provide(layer)),
);

it.effect("Run now delivers the snoozed reminder occurrence once, before its timer", () =>
  Effect.gen(function* () {
    const service = yield* setup();
    const handler = yield* Handler.KinHandler;
    const repo = yield* Repository.KinChatRepository;
    const chat = yield* KinChatService;
    yield* service.runNow(member, key(reminderId));
    yield* handler.drain(orgId);
    const widgetId = KinWidgetId.make(kinReminderWidgetId(orgId, reminder.id, at + 300_000));
    const widget = Option.getOrThrow(yield* repo.getWidget({ orgId, widgetId }));
    yield* chat.act(member, {
      widgetId,
      revision: widget.revision,
      actionId: "snooze_1h",
      value: reminder.id,
      clientActionId: "snooze",
    });
    yield* TestClock.setTime(at + 60_000);
    yield* service.runNow(member, key(reminderId));
    yield* handler.drain(orgId);
    assert.deepEqual((yield* service.get(member, key(reminderId))).runs, [
      { at: iso(at + 60_000), outcome: "posted" },
      { at: timestamp, outcome: "posted" },
    ]);
    yield* TestClock.setTime(at + 3_600_000);
    yield* (yield* TriggerScheduler.KinTriggerScheduler).runDue();
    yield* handler.drain(orgId);
    const sql = yield* SqlClient.SqlClient;
    assert.lengthOf(
      yield* sql`SELECT message_id FROM kin_messages WHERE org_id = ${orgId}
      AND chat_id = ${office} AND body LIKE 'Reminder: Call the shop.%' ORDER BY seq`,
      2,
    );
  }).pipe(Effect.provide(layer)),
);

it.effect("chat reminders indexed by owner role and member handle appear in their own Mine", () =>
  Effect.gen(function* () {
    const service = yield* setup();
    const sql = yield* SqlClient.SqlClient;
    const triggers = yield* TriggerService.KinTriggerService;
    yield* sql`UPDATE kin_people SET handle = 'manager' WHERE org_id = ${orgId} AND person_id = ${owner.personId}`;
    const personal = {
      ...reminder,
      id: KinMemoryItemId.make("def-owner"),
      path: "deferrals/def-owner.md",
      said_by: "owner",
      source_event: KinEventId.make("owner-chat-source"),
      chat: KinChatId.make("chat-a"),
    };
    yield* triggers.syncItem(personal);
    yield* triggers.syncOrg(orgId, [
      personal,
      { ...reminder, said_by: "member", source_event: KinEventId.make("member-chat-source") },
      repeat,
    ]);
    const ownerReminderId = scheduledId("once", personal.id);
    const remindersOf = (actor: typeof owner, scope: "mine" | "everyone") =>
      service.list(actor, { orgId, scope }).pipe(
        Effect.map(({ items }) =>
          items
            .filter((row) => !row.agentRuns)
            .map((row) => row.id)
            .toSorted(),
        ),
      );
    assert.deepEqual(yield* remindersOf(owner, "mine"), [ownerReminderId]);
    assert.deepEqual(yield* remindersOf(member, "mine"), [reminderId]);
    assert.deepEqual(yield* remindersOf(owner, "everyone"), [reminderId, ownerReminderId]);
  }).pipe(Effect.provide(layer)),
);

it.effect("a completed turn without a post settles as nothing new, not a pause failure", () =>
  Effect.gen(function* () {
    const service = yield* setup();
    const sql = yield* SqlClient.SqlClient;
    const handler = yield* Handler.KinHandler;
    const deliveries = yield* LeadDelivery.KinLeadDelivery;
    for (let n = 0; n < 3; n++) {
      yield* TestClock.setTime(at + n);
      yield* service.runNow(owner, key(repeatId));
      yield* handler.drain(orgId);
      yield* sql`UPDATE kin_events SET state = 'done' WHERE org_id = ${orgId} AND tag = 'deferral.due'`;
      yield* deliveries.settle(orgId);
    }
    const detail = yield* service.get(owner, key(repeatId));
    assert.deepEqual(
      detail.runs,
      [2, 1, 0].map((n) => ({ at: iso(at + n), outcome: "nothing_new" })),
    );
    assert.isNull(detail.item.pause);
    assert.deepEqual(
      yield* sql`SELECT counts_as_failure AS failed FROM kin_scheduled_results
      WHERE org_id = ${orgId} AND id = ${repeatId} ORDER BY at`,
      [{ failed: 0 }, { failed: 0 }, { failed: 0 }],
    );
  }).pipe(Effect.provide(layer)),
);

it.effect("agent follow-ups are agent runs and never post a reminder card to a person", () =>
  Effect.gen(function* () {
    const service = yield* setup();
    const sql = yield* SqlClient.SqlClient;
    const messages = sql`SELECT message_id FROM kin_messages WHERE org_id = ${orgId} ORDER BY seq`;
    const existing = yield* messages;
    const triggers = yield* TriggerService.KinTriggerService;
    for (const note of selfFollowUps) yield* triggers.syncItem(note);
    const mine = yield* service.list(owner, list);
    for (const note of selfFollowUps) {
      const id = scheduledId("once", note.id);
      assert.deepInclude(
        mine.items.find((entry) => entry.id === id),
        {
          agentRuns: true,
          agent: { agentId: KinAgentId.make("lead-a"), name: "Lead" },
        },
      );
      yield* service.runNow(owner, key(id));
    }
    yield* (yield* Handler.KinHandler).drain(orgId);
    assert.deepEqual(
      yield* sql`SELECT json_extract(json, '$.subject.itemId') AS item, agent_id AS agent,
      json_extract(json, '$.subject.type') AS type FROM kin_events
      WHERE org_id = ${orgId} AND tag = 'deferral.due' ORDER BY item`,
      selfFollowUps.map((note) => ({ item: note.id, agent: "lead-a", type: "deferral" })),
    );
    assert.deepEqual(yield* messages, existing);
    for (const note of selfFollowUps)
      assert.deepEqual((yield* service.get(owner, key(scheduledId("once", note.id)))).runs, [
        { at: timestamp, outcome: "handed_off" },
      ]);
    assert.strictEqual(
      (yield* service.list(owner, list)).allowance.usedToday,
      selfFollowUps.length,
    );
  }).pipe(Effect.provide(layer)),
);

it.effect("moves the Scheduled topic on a pause and on a run's outcome, once per outcome", () =>
  Effect.gen(function* () {
    const service = yield* setup();
    const moved: Array<string> = [];
    const watching = Effect.provideService(KinRefreshObserver, {
      touch: (touchedOrg, topic) => Effect.sync(() => moved.push(`${touchedOrg}:${topic}`)),
    });
    yield* service.pause(owner, key(repeatId)).pipe(watching);
    assert.deepEqual(moved, [`${orgId}:scheduled`]);
    moved.length = 0;
    const sql = yield* SqlClient.SqlClient;
    const deps = {
      sql,
      repo: yield* Repository.KinChatRepository,
      hub: Option.some(yield* KinChatHub),
    };
    const outcome = sql.withTransaction(
      recordRun(deps, orgId, repeatId, "fire-outcome", at, "The agent couldn't finish this run."),
    );
    yield* outcome.pipe(watching);
    assert.deepEqual(moved, [`${orgId}:scheduled`]);
    yield* outcome.pipe(watching);
    assert.lengthOf(moved, 1);
    moved.length = 0;
    yield* service.runNow(member, key(reminderId)).pipe(watching);
    yield* (yield* Handler.KinHandler).drain(orgId).pipe(watching);
    assert.include(moved, `${orgId}:scheduled`);
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "lists a fired one-off under Finished with its outcome for 30 days, only to whom it belongs",
  () =>
    Effect.gen(function* () {
      const service = yield* setup();
      yield* (yield* TriggerService.KinTriggerService).syncItem(decision);
      yield* TestClock.setTime(at + 300_000);
      yield* (yield* TriggerScheduler.KinTriggerScheduler).runDue();
      yield* (yield* Handler.KinHandler).drain(orgId);
      const finished = (
        rows: ReadonlyArray<{ readonly completed: boolean; readonly id: string }>,
      ) =>
        rows
          .filter((row) => row.completed)
          .map((row) => row.id)
          .toSorted();
      const memberMine = yield* service.list(member, list);
      assert.deepEqual(finished(memberMine.items), [reminderId]);
      assert.deepInclude(
        memberMine.items.find((row) => row.id === reminderId),
        {
          completed: true,
          nextAt: null,
          lastRun: { at: iso(at + 300_000), outcome: "posted" },
          can: { pause: false, resume: false, delete: true, runNow: false, edit: false },
        },
      );
      assert.deepEqual(finished((yield* service.list(owner, list)).items), [decisionId]);
      assert.deepEqual(
        finished((yield* service.list(owner, { orgId, scope: "everyone" })).items),
        [decisionId, reminderId].toSorted(),
      );
      const opened = yield* service.get(member, key(reminderId));
      assert.deepEqual(opened.runs, [{ at: iso(at + 300_000), outcome: "posted" }]);
      yield* TestClock.setTime(at + 300_000 + 29 * 86_400_000);
      assert.deepEqual(finished((yield* service.list(member, list)).items), [reminderId]);
      yield* TestClock.setTime(at + 300_000 + 31 * 86_400_000);
      assert.deepEqual(finished((yield* service.list(member, list)).items), []);
      assert.deepEqual(finished((yield* service.list(owner, list)).items), []);
    }).pipe(Effect.provide(layer)),
);

it.effect("lists at most the 50 most recently finished items", () =>
  Effect.gen(function* () {
    const service = yield* setup();
    yield* TestClock.setTime(at + 300_000);
    yield* (yield* TriggerScheduler.KinTriggerScheduler).runDue();
    yield* (yield* Handler.KinHandler).drain(orgId);
    const sql = yield* SqlClient.SqlClient;
    // 55 more finished reminders like the one that fired, each settled a minute apart.
    const copy = (table: string, key: string, value: string) =>
      Effect.gen(function* () {
        yield* sql.unsafe(`CREATE TEMP TABLE copies AS WITH RECURSIVE c(i) AS
          (SELECT 1 UNION ALL SELECT i + 1 FROM c WHERE i < 55)
          SELECT c.i AS i, t.* FROM c, ${table} t WHERE t.org_id = '${orgId}' AND t.${key} = '${value}'`);
        yield* sql.unsafe(
          `UPDATE copies SET ${key} = replace(${key}, '${reminder.id}', 'def-cap-' || i)`,
        );
        yield* sql.unsafe("ALTER TABLE copies DROP COLUMN i");
        yield* sql.unsafe(`INSERT INTO ${table} SELECT * FROM copies`);
        yield* sql.unsafe("DROP TABLE copies");
      });
    yield* copy("kin_scheduled_memory", "id", reminderId);
    yield* sql`UPDATE kin_scheduled_memory SET item_id = substr(id, 10, length(id) - 13)
      WHERE org_id = ${orgId} AND id LIKE 'deferral:def-cap-%'`;
    yield* copy("kin_triggers", "trigger_id", reminderId);
    yield* copy("kin_deferral_runs", "item_id", reminder.id);
    yield* sql`WITH RECURSIVE c(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM c WHERE i < 55)
      INSERT INTO kin_scheduled_results (org_id, id, fire_id, at, reason, counts_as_failure)
      SELECT ${orgId}, 'deferral:def-cap-' || i || ':due', 'cap-' || i, ${at} + i * 60000, NULL, 0 FROM c`;
    const finished = (yield* service.list(member, list)).items.filter((row) => row.completed);
    assert.lengthOf(finished, 50);
    assert.deepEqual(
      finished.map((row) => row.id),
      Array.from({ length: 50 }, (_, n) => scheduledId("once", `def-cap-${55 - n}`)),
    );
  }).pipe(Effect.provide(layer)),
);
