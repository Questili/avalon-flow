import { CodingAgentCall } from "../work/keyCall.ts";
import { pausedInDirect } from "../lead/tracked.ts";
import * as ToolkitHandlers from "../lead/mcp/handlers.ts";
import { withWorkLimitsForTest } from "../agentWorkLimits.testkit.ts";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { assert, it } from "@effect/vitest";
import {
  EnvironmentId,
  KIN_TEAM_ROOM_TEAM_ID,
  KinAgentId,
  KinMessageId,
  KinMemberId,
  ThreadId,
  type MemoryItemHead,
  KinChatId,
  KinEventId,
  KinMemoryItemId,
  KinPersonId,
  KinTriggerFireId,
  KinTriggerId,
  KinWidgetId,
  KinWakeupId,
  kinReminderWidgetId,
  kinScheduledTaskWidgetId,
  KinScheduledTaskCard,
  type KinTriggerFired,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { stringify } from "yaml";
import * as Sqlite from "../../persistence/Sqlite.ts";
import * as VcsProcess from "../../vcs/VcsProcess.ts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import { KinChatService } from "../chat/KinChatService.ts";
import { KinIdentity } from "../chat/KinIdentity.ts";
import * as Lead from "../lead/LeadMemory.ts";
import { toolAdmitted } from "../lead/SharedTools.ts";
import * as Writer from "../memory/MemoryWriter.ts";
import { parseFrontMatter } from "../memory/frontMatter.ts";
import { KinRefreshObserver } from "../chat/KinRefreshHub.ts";
import { KinChatHub } from "../chat/KinChatHub.ts";
import * as Repository from "../chat/KinChatRepository.ts";
import * as Handler from "../handler/KinHandler.ts";
import { iso } from "../dayText.ts";
import * as Budget from "../lead/KinBudget.ts";
import * as LeadDelivery from "../lead/LeadDelivery.ts";
import * as MemoryCache from "../memory/MemoryCache.ts";
import * as Inbox from "../triggers/KinTriggerInbox.ts";
import * as DeferralFlow from "../triggers/deferralFlow.ts";
import { makeNativeTap } from "../triggers/nativeTap.ts";
import * as NativeTasks from "../triggers/scheduledTasks.ts";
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
import * as FollowUps from "../watches/followUps.ts";
import { viewerOfPeople } from "../work/teamView.ts";
import { ALLOWANCE_WAIT, failurePause, markAdmission, recordRun, scheduledGate } from "./runs.ts";
import { PRIVATE_SCHEDULE_TITLE, scheduledId } from "./rows.ts";
import { LOST_SETUP, privateDirectChat, recordPersonalSetup } from "./personal.ts";
import { runKinMigrations } from "../persistence/KinMigrations.ts";
import { GIVE_UP_MS } from "../handler/stale.ts";

const decodeScheduleCard = Schema.decodeUnknownSync(KinScheduledTaskCard);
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
const layersFor = (
  items: ReadonlyArray<MemoryItemHead>,
  sqlite?: NonNullable<Parameters<typeof fixture>[1]>["sqlite"],
) =>
  Layer.mergeAll(Scheduled.layer, Handler.layer, TriggerService.layer).pipe(
    Layer.provideMerge(DeferralFlow.layer),
    Layer.provideMerge(LeadDelivery.layer),
    Layer.provideMerge(Budget.layer.pipe(Layer.provide(MemoryCache.layer))),
    Layer.provideMerge(Native.layer.pipe(Layer.provideMerge(bindNative))),
    Layer.provideMerge(fixture(items, sqlite === undefined ? {} : { sqlite })),
  );
const seedItems = [reminder, repeat, decision, ...selfFollowUps];
const layer = layersFor(seedItems);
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

it.effect("Run now refuses a paused task and keeps one active native run", () =>
  Effect.gen(function* () {
    const service = yield* setup();
    const sql = yield* SqlClient.SqlClient;
    const item = key(nativeId);
    yield* service.pause(owner, item);
    assert.include(yield* service.runNow(owner, item).pipe(Effect.flip), {
      reason: "not_allowed",
      message: "Resume this item before running it now.",
    });
    yield* service.resume(owner, item);

    yield* service.runNow(owner, item);
    assert.strictEqual((yield* service.get(owner, item)).item.runState, "starting");
    yield* service.runNow(owner, item);
    yield* (yield* makeNativeTap())(orgId);
    yield* service.runNow(owner, item);
    yield* (yield* Handler.KinHandler).drainNative(orgId);
    assert.strictEqual((yield* service.get(owner, item)).item.runState, "running");
    yield* service.runNow(owner, item);
    yield* (yield* makeNativeTap())(orgId);
    assert.lengthOf(
      yield* sql`SELECT fire_id FROM kin_trigger_inbox WHERE org_id = ${orgId}
        AND fire_id LIKE 'ns:%:tap:%:manual' ORDER BY fire_id`,
      1,
    );
  }).pipe(Effect.provide(layer)),
);

it.effect("shows a running Settings check-in to company owners", () =>
  Effect.gen(function* () {
    const service = yield* setup();
    const sql = yield* SqlClient.SqlClient;
    const scheduleId = KinMemoryItemId.make("checkin-studio");
    const id = scheduledId("native", scheduleId);
    yield* (yield* Native.KinSchedules).save({
      orgId,
      agentId: KinAgentId.make("lead-a"),
      scheduleId,
      existing: false,
      chatId: KinChatId.make("chat-a"),
      sourceEvent: `kin-settings:check-ins:${orgId}`,
      saidBy: owner.personId,
      title: "Studio check-in",
      prompt: "Review the work in progress.",
      every: hostTime(ownerTime),
      ownerTime,
      around: true,
      checkIn: true,
      now: at,
    });
    const body = JSON.stringify({ checkIn: { scheduleId } });
    yield* sql`INSERT INTO kin_events (event_id, org_id, agent_id, tag, priority, json,
      received_at, queued_at, state) VALUES ('studio-pulse', ${orgId}, 'lead-a', 'pulse', 'P2',
      ${body}, ${at}, ${at}, 'claimed')`;
    assert.include(
      (yield* service.list(owner, list)).items.find((row) => row.id === id),
      {
        title: "Studio check-in",
        around: true,
        runState: "running",
      },
    );
    const request = CheckIns.act([owner], { orgId, scheduleId, action: "run_now" }).pipe(
      Effect.provide(scheduleIdentity(KinAgentId.make("lead-a"), ThreadId.make("settings"))),
    );
    assert.include((yield* Effect.flip(request)).message, "already running");
    const detail = yield* service.get(coOwner, key(id));
    assert.deepInclude(detail.item, {
      runState: "running",
      around: true,
      schedule: { type: "fixed_time", timeOfDay: ownerTime.at, weekdays: ownerTime.days },
      timeZone: "Asia/Kolkata",
    });
    assert.isFalse(detail.item.can.pause);
    assert.isFalse(detail.item.can.runNow);
    // Its setter, the owner, is told where a check-in is turned off rather than who may pause it.
    for (const refused of [
      service.pause(owner, key(id)),
      service.delete(owner, key(id)),
      service.runNow(owner, key(id)),
    ])
      assert.include(yield* Effect.flip(refused), {
        reason: "not_allowed",
        message: "Turn check-ins off or on, or run one now, in Settings → Check-ins.",
      });
    assert.strictEqual((yield* service.get(member, key(id)).pipe(Effect.flip)).reason, "not_found");
    yield* sql`UPDATE kin_events SET state = 'queued' WHERE event_id = 'studio-pulse'`;
    assert.include((yield* Effect.flip(request)).message, "already queued");
    yield* sql`UPDATE kin_events SET state = 'done' WHERE event_id = 'studio-pulse'`;
    assert.isUndefined((yield* service.get(owner, key(id))).item.runState);
  }).pipe(Effect.provide(layer)),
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
      // Run ceilings are off unless the host turns them on, so clients don't show one.
      assert.isFalse(mine.allowance.limited);
      assert.deepInclude(
        mine.items.find(({ id }) => id === reminderId),
        {
          agentRuns: false,
          timeZone: "Asia/Kolkata",
          nextAt: iso(at + 300_000),
        },
      );
      const everyone = { orgId, scope: "everyone" as const };
      assert.include((yield* Effect.flip(service.list(member, everyone))).message, "Only an owner");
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
      "Only an owner",
    );
    assert.include(
      (yield* Effect.flip(service.runNow(member, key(reminderId)))).message,
      "Only an owner",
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
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "lets a co-owner resume company items and lift owner pauses, but leaves the owner's own to him",
  () =>
    Effect.gen(function* () {
      const service = yield* setup();
      const sql = yield* SqlClient.SqlClient;
      const room = "company-room";
      yield* sql`INSERT INTO kin_chats (chat_id, org_id, kind, last_seq, created_at)
        VALUES (${room}, ${orgId}, 'team_group', 0, ${timestamp})`;
      yield* sql`INSERT INTO kin_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
        VALUES ('room-owner', ${orgId}, ${room}, 'person', ${owner.personId}, 'owner', ${timestamp}),
          ('room-co-owner', ${orgId}, ${room}, 'person', ${coOwner.personId}, 'member', ${timestamp}),
          ('room-member', ${orgId}, ${room}, 'person', ${member.personId}, 'member', ${timestamp})`;
      const native = (setter: typeof owner, chat: string) =>
        sql`UPDATE kin_schedules SET said_by = ${setter.personId}, chat_id = ${chat}
          WHERE org_id = ${orgId} AND schedule_id = 'sch-native'`;
      const once = (setter: typeof owner, chat: string) =>
        sql`UPDATE kin_scheduled_memory SET owner_person_id = ${setter.personId}, chat_id = ${chat}
          WHERE org_id = ${orgId} AND id = ${reminderId}`;
      // Viewers in order owner, co-owner, member; "-" is an item the viewer can't see.
      const cells = [
        [
          "owner's private routine",
          nativeId,
          owner,
          native(owner, "chat-a"),
          "yes yes -",
          "yes no -",
        ],
        [
          "owner's reminder to himself",
          reminderId,
          owner,
          once(owner, room),
          "yes yes -",
          "yes no -",
        ],
        ["company routine", nativeId, owner, native(owner, room), "yes yes -", "yes yes -"],
        ["co-owner's routine", nativeId, coOwner, native(coOwner, room), "yes yes -", "yes yes -"],
        [
          "teammate's reminder",
          reminderId,
          member,
          once(member, office),
          "yes yes no",
          "yes yes yes",
        ],
      ] as const;
      const got: Array<string> = [];
      const want: Array<string> = [];
      for (const [name, id, setter, place, byOtherOwner, bySetter] of cells) {
        yield* place;
        for (const [pause, expected] of [
          ["owner-level pause", byOtherOwner],
          ["own pause", bySetter],
        ] as const) {
          const pauser = pause === "own pause" ? setter : setter === owner ? coOwner : owner;
          const cells: Array<string> = [];
          for (const viewer of [owner, coOwner, member]) {
            yield* sql`DELETE FROM kin_scheduled_control WHERE org_id = ${orgId} AND id = ${id}`;
            yield* service.pause(pauser, key(id));
            const shown = yield* service.get(viewer, key(id)).pipe(Effect.option);
            const refusal = yield* service.resume(viewer, key(id)).pipe(Effect.flip, Effect.option);
            if (Option.isNone(shown)) cells.push("-");
            else if (Option.isNone(refusal)) cells.push(shown.value.item.can.resume ? "yes" : "?");
            else {
              assert.include(
                refusal.value.message,
                viewer === member ? "Only an owner" : "the owner's own",
              );
              cells.push(shown.value.item.can.resume ? "?" : "no");
            }
          }
          got.push(`${name}, ${pause}: ${cells.join(" ")}`);
          want.push(`${name}, ${pause}: ${expected}`);
        }
      }
      assert.deepEqual(got, want);
      yield* once(owner, room);
      yield* sql`DELETE FROM kin_scheduled_control WHERE org_id = ${orgId} AND id = ${reminderId}`;
      yield* service.pause(owner, key(reminderId));
      const card = yield* service.get(coOwner, key(reminderId));
      assert.deepInclude(card.item.can, { pause: false, resume: false, delete: true });
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "runs a member's own paused fixed reminder without starting an agent, and leaves the pause alone",
  () =>
    Effect.gen(function* () {
      const service = yield* setup();
      assert.isFalse((yield* service.list(member, list)).items[0]?.agentRuns);
      yield* service.pause(member, key(reminderId));
      assert.isTrue((yield* service.get(member, key(reminderId))).item.can.runNow);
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

it.effect.each([true, false])(
  "keeps five results and automatically pauses after three failures only when enabled = %s",
  (limited) =>
    Effect.gen(function* () {
      const service = yield* setup();
      const sql = yield* SqlClient.SqlClient;
      const repo = yield* Repository.KinChatRepository;
      const hub = yield* KinChatHub;
      const deps = { sql, repo, hub: Option.some(hub) };
      for (let index = 0; index < 7; index++) {
        const reason = index >= 3 ? "The agent couldn't finish this run." : null;
        yield* sql.withTransaction(
          recordRun(
            deps,
            orgId,
            repeatId,
            `fire-${index}`,
            at + index,
            reason === null ? { kind: "posted" } : { kind: "failed", reason },
          ),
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
    }).pipe(withWorkLimitsForTest(limited), Effect.provide(layer)),
);

it.effect.each([true, false])("personal scheduled-run allowance enabled = %s", (limited) =>
  Effect.gen(function* () {
    const service = yield* setup();
    const sql = yield* SqlClient.SqlClient;
    yield* sql`UPDATE kin_schedules SET said_by = ${member.personId}, chat_id = ${office},
      source_event = 'kin-settings:scheduled:a:sch-native'
      WHERE org_id = ${orgId} AND schedule_id = 'sch-native'`;
    const wakeupId = "allowance-setup";
    yield* sql`INSERT INTO kin_wakeups (org_id, wakeup_id, agent_id, thread_id, event_ids, model, status, started_at)
      VALUES (${orgId}, ${wakeupId}, 'lead-a', 'allowance-thread', '[]', 'fixture', 'completed', ${at})`;
    yield* recordPersonalSetup(
      sql,
      { orgId, wakeupId },
      "sch-native",
      "schedule",
      "kin-settings:scheduled:a:sch-native",
      member.personId,
    );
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

    if (!limited) {
      assert.isNull((yield* service.get(member, key(nativeId))).item.waitsUntil);
      assert.strictEqual((yield* service.list(member, list)).allowance.usedToday, 21);
      assert.deepEqual(
        yield* sql`SELECT chat_id FROM kin_messages WHERE org_id = ${orgId} AND body = ${ALLOWANCE_WAIT}`,
        [],
      );
      yield* sql`INSERT INTO kin_scheduled_control (org_id, id, waiting_fire, waiting_until)
        VALUES (${orgId}, ${nativeId}, 'prior-wait', ${reset})
        ON CONFLICT (org_id, id) DO UPDATE SET waiting_fire = excluded.waiting_fire,
          waiting_until = excluded.waiting_until`;
      assert.strictEqual(
        (yield* scheduledGate(sql, occurrence("native-slot:after-hold"), at)).kind,
        "run",
      );
      return;
    }
    const waited = yield* service.get(member, key(nativeId));
    assert.strictEqual(waited.item.waitsUntil, iso(reset));
    assert.strictEqual(
      (yield* scheduledGate(sql, occurrence("native-slot:later-while-waiting"), at)).kind,
      "drop",
    );
    assert.deepEqual(waited.runs, [
      { at: timestamp, outcome: "could_not_run", reason: ALLOWANCE_WAIT },
    ]);
    assert.deepEqual(
      yield* sql`SELECT chat_id FROM kin_messages WHERE org_id = ${orgId} AND body = ${ALLOWANCE_WAIT} ORDER BY seq`,
      [{ chat_id: office }],
    );
    assert.deepEqual(
      yield* sql`SELECT counts_as_failure FROM kin_scheduled_results
      WHERE org_id = ${orgId} AND id = ${nativeId} ORDER BY fire_id`,
      [{ counts_as_failure: 0 }],
    );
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
      { at: timestamp, outcome: "could_not_run", reason: ALLOWANCE_WAIT },
    ]);
  }).pipe(withWorkLimitsForTest(limited), Effect.provide(layer)),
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
  }).pipe(withWorkLimitsForTest(true), Effect.provide(layer)),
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
      // Kept with the zone it is said in: its person's own.
      const zone = "Asia/Kolkata";
      assert.deepEqual(yield* readOwnerTime, { ...ownerTime, zone, host: hostTime(ownerTime) });
      yield* service.edit(owner, edit);
      assert.deepEqual(yield* readOwnerTime, { ...edit.every, zone, host: hostTime(edit.every) });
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

it.effect.each([false, true])("automatic pause and resume with limits enabled = %s", (limited) =>
  Effect.gen(function* () {
    const service = yield* setup();
    const sql = yield* SqlClient.SqlClient;
    const repo = yield* Repository.KinChatRepository;
    const hub = yield* KinChatHub;
    const chat = yield* KinChatService;
    for (let n = 1; n <= 3; n++)
      yield* sql.withTransaction(
        recordRun({ sql, repo, hub: Option.some(hub) }, orgId, repeatId, `failed-${n}`, at + n, {
          kind: "failed",
          reason: "The agent couldn't finish this run.",
        }),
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
      recordRun({ sql, repo, hub: Option.some(hub) }, orgId, repeatId, "failed-again", at + 4, {
        kind: "failed",
        reason: "The agent couldn't finish this run.",
      }),
    );
    assert.isNull((yield* service.get(owner, key(repeatId))).item.pause);
  }).pipe(withWorkLimitsForTest(limited), Effect.provide(layer)),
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
    yield* sql`UPDATE kin_scheduled_results SET reason = 'nothing to report.'
      WHERE org_id = ${orgId} AND id = ${repeatId} AND at = ${at}`;
    const detail = yield* service.get(owner, key(repeatId));
    assert.deepEqual(
      detail.runs,
      [2, 1, 0].map((n) => ({ at: iso(at + n), outcome: "nothing_new" })),
    );
    assert.isNull(detail.item.pause);
    assert.deepEqual(
      yield* sql`SELECT counts_as_failure AS failed, reason FROM kin_scheduled_results
      WHERE org_id = ${orgId} AND id = ${repeatId} ORDER BY at`,
      [
        { failed: 0, reason: "nothing to report." },
        { failed: 0, reason: "Nothing new to report" },
        { failed: 0, reason: "Nothing new to report" },
      ],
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

const scheduleIdentity = (agentId: KinAgentId, threadId: ThreadId) =>
  Layer.mock(KinIdentity)({
    owner,
    isAgentThread: () => true,
    isLeadThread: () => true,
    resolveAgent: () =>
      Effect.succeed({
        _tag: "agent",
        orgId,
        agentId,
        ownerPersonId: owner.personId,
        threadId,
      }),
  });

it.effect.each([
  "runs both there",
  "pauses, resumes and finally cancels the schedule in chat",
  "stops both when their setup records are missing",
  "gives up and notices only the setter",
  "skips when the company is paused and notices only the setter",
  "settles without a notice when the chat is no longer private",
  "replaces a reminder with work limits on, past the old item cap",
  "admits a reminder beyond the old item cap",
] as const)(
  "creates a teammate’s recurring run and fixed reminder from their own chat and %s",
  (scenario) => {
    const limited = scenario !== "admits a reminder beyond the old item cap";
    const atCap =
      scenario === "replaces a reminder with work limits on, past the old item cap" || !limited;
    const items = [...seedItems];
    const agentId = KinAgentId.make("lead-a");
    const threadId = ThreadId.make("member-schedules-thread");
    const invocation = {
      environmentId: EnvironmentId.make("fixture"),
      requestNamespace: "fixture",
      issuedAt: 0,
      capabilities: new Set<never>(),
      client: undefined,
      thread: undefined,
    };
    const identity = scheduleIdentity(agentId, threadId);
    const staged: string[] = [];
    const leadLayer = Lead.layer.pipe(
      Layer.provide(Lead.authority.pipe(Layer.provide(MemoryCache.layer))),
      Layer.provide(identity),
      Layer.provide(NodeCrypto.layer),
      Layer.provide(
        Layer.mock(Writer.MemoryWriter)({
          stage: (_org, _wake, change) =>
            change.createOnly && change.content.includes("Cannot stage this test reminder")
              ? Effect.fail(
                  new Writer.MemoryConflict({
                    existingId: KinMemoryItemId.make("fixture-conflict"),
                  }),
                )
              : Effect.sync(() => void staged.push(change.content)),
        }),
      ),
      Layer.provideMerge(NativeTasks.layer.pipe(Layer.provideMerge(layersFor(items)))),
    );
    return Effect.gen(function* () {
      const service = yield* setup();
      yield* service.attach(yield* Native.KinSchedules);
      const sql = yield* SqlClient.SqlClient;
      const chats = yield* KinChatService;
      const lead = yield* Lead.LeadMemory;
      const handler = yield* Handler.KinHandler;
      const startTurn = (source: string, wakeup: string, body: string) =>
        Effect.gen(function* () {
          const message = yield* chats.send(member, {
            chatId: office,
            body,
            clientMessageId: source,
          });

          yield* sql`UPDATE kin_leads SET thread_id = ${threadId} WHERE org_id = ${orgId} AND agent_id = ${agentId}`;
          yield* sql`INSERT INTO kin_wakeups (org_id, wakeup_id, agent_id, thread_id, event_ids, model, status, started_at, audience)
      VALUES (${orgId}, ${wakeup}, ${agentId}, ${threadId}, ${JSON.stringify([source])}, 'fixture', 'running', ${at}, 'shared')`;
          yield* sql`INSERT INTO kin_events (org_id, event_id, agent_id, tag, priority, json, received_at, queued_at, state, wakeup_id)
      VALUES (${orgId}, ${source}, ${agentId}, 'chat.message', 'P0', ${JSON.stringify({
        _tag: "chat.message",
        orgId,
        agentId,
        eventId: source,
        receivedAt: timestamp,
        dedupeKey: null,
        provenance: message.author,
        chatId: office,
        messageId: message.messageId,
      })}, ${at}, ${at}, 'claimed', ${wakeup})`;
        });
      const source = "member-asks";
      const wakeup = "member-creation";
      yield* startTurn(
        source,
        wakeup,
        "Every Monday at 9 list my open tasks, and remind me to file the brief.",
      );

      const scheduleInput = {
        chatId: office,
        sourceEventId: source,
        at: "09:00",
        days: [1],
        what: "List my open tasks",
      } as const;
      const schedule = yield* lead.schedule(invocation, scheduleInput);
      const scheduleId = scheduledId("native", schedule.itemId);
      if (scenario === "pauses, resumes and finally cancels the schedule in chat") {
        const control = (action: "pause" | "resume", target: string) =>
          ToolkitHandlers.controlSchedule(invocation, { action, target }).pipe(
            Effect.provide(identity),
          );
        const read = service.get(member, key(scheduleId));
        const next = (yield* read).item.nextAt;
        assert.isNotNull(next);
        const elsewhere = yield* Effect.flip(control("pause", nativeId));
        assert.strictEqual(elsewhere.reason, "not_found");
        assert.include(elsewhere.message, "space_shape");
        assert.isNull((yield* service.get(owner, key(nativeId))).item.pause);
        yield* service.pause(owner, key(scheduleId));
        const held = yield* control("pause", schedule.itemId);
        assert.include(held.receipt, "already paused");
        assert.notInclude(held.receipt, "start it again");
        yield* Effect.flip(control("resume", schedule.itemId));
        yield* service.resume(owner, key(scheduleId));
        const paused = yield* control("pause", schedule.itemId);
        assert.strictEqual(
          paused.receipt,
          "Paused “List my open tasks” in Scheduled (set by Member, Sat 5 Dec, 23:20). Say “start it again” in chat.",
        );
        assert.isNull((yield* read).item.nextAt);
        yield* sql`UPDATE kin_wakeups SET status='completed' WHERE org_id=${orgId} AND wakeup_id=${wakeup}`;
        const again = "ask-again";
        yield* startTurn(again, "later-turn", "Start it again");
        const context = pausedInDirect(orgId, office, member.personId, agentId);
        assert.include((yield* context) ?? "", schedule.itemId);
        assert.isUndefined(yield* pausedInDirect(orgId, office, owner.personId, agentId));
        yield* control("resume", schedule.itemId);
        assert.isUndefined(yield* context);
        yield* service.pause(member, key(scheduleId));
        assert.include((yield* context) ?? "", "Paused");
        yield* control("resume", "List my open tasks");
        assert.strictEqual((yield* read).item.nextAt, next);
        yield* lead.cancel(invocation, { itemId: schedule.itemId, sourceEventId: again });
        assert.strictEqual((yield* Effect.flip(read)).reason, "not_found");
        return;
      }
      const fixed = yield* lead.defer(invocation, {
        chatId: office,
        sourceEventId: source,
        onDue: "remind",
        due: "2026-12-05T23:26:00+05:30",
        what: "File the brief",
      });
      const fixedId = scheduledId("once", fixed.itemId);
      if (atCap)
        yield* (yield* TriggerService.KinTriggerService).syncItem({
          ...decision,
          on_due: "remind",
        });
      assert.lengthOf(staged, 1);
      const path = `deferrals/${fixed.itemId}.md`;
      const parsed = yield* parseFrontMatter(orgId, path, staged[0]!, true);
      const committed = { ...parsed.frontMatter, orgId, path };
      items.push(committed);
      yield* (yield* TriggerService.KinTriggerService).syncItem(committed);

      if (atCap) {
        const request = {
          chatId: office,
          sourceEventId: source,
          onDue: "remind",
          due: "2026-12-05T23:29:00+05:30",
        } as const;
        yield* service.delete(member, key(reminderId));
        yield* sql`DELETE FROM kin_lead_tool_calls WHERE org_id = ${orgId}
          AND wakeup_id = ${wakeup} AND call_key IN (${`setup:${fixed.itemId}`}, ${`item:${fixed.itemId}`})`;
        for (let i = 0; i < 18; i++)
          yield* lead.defer(invocation, { ...request, what: `Extra reminder ${i}` });
        const reserved = () => sql`SELECT call_key FROM kin_lead_tool_calls
          WHERE org_id = ${orgId} AND request_hash = ${member.personId}
            AND call_key LIKE 'personal-deferral:%' AND wakeup_id = ${wakeup}
          ORDER BY call_key`;
        assert.lengthOf(yield* reserved(), 19);
        if (!limited) {
          yield* lead.defer(invocation, { ...request, what: "Beyond the old cap" });
          assert.lengthOf(yield* reserved(), 20);
          return;
        }
        // Work limits on as well: a teammate's own items have no count cap.
        yield* lead.defer(invocation, { ...request, what: "Past the old cap" });
        assert.lengthOf(yield* reserved(), 20);
        const other = yield* Effect.flip(
          lead.defer(invocation, {
            ...request,
            what: "Someone else's reminder",
            replaces: decision.id,
          }),
        );
        assert.strictEqual(other.reason, "not_allowed");
        const state = () => sql`SELECT state FROM kin_deferral_runs WHERE org_id = ${orgId}
          AND item_id = ${fixed.itemId} ORDER BY item_id`;
        const failed = yield* Effect.flip(
          lead.defer(invocation, {
            ...request,
            what: "Cannot stage this test reminder",
            replaces: fixed.itemId,
          }),
        );
        assert.include(failed.message, "fixture-conflict");
        assert.deepEqual(yield* state(), [{ state: "armed" }]);
        assert.lengthOf(yield* reserved(), 20);
        const changed = yield* lead.defer(invocation, {
          ...request,
          what: "File the brief at the new time",
          replaces: fixed.itemId,
        });
        assert.notStrictEqual(changed.itemId, fixed.itemId);
        assert.deepEqual(yield* state(), [{ state: "undone" }]);
        assert.lengthOf(yield* reserved(), 21);
        return;
      }

      if (scenario === "skips when the company is paused and notices only the setter") {
        yield* (yield* NativeTasks.KinScheduledTasks).reconcile(orgId);
        const fire: KinTriggerFired = {
          orgId,
          fireId: KinTriggerFireId.make("native-slot:company-pause"),
          dueAt: timestamp,
          firedAt: timestamp,
          lateByMs: 0,
          payload: {
            kind: "time",
            triggerId: KinTriggerId.make(scheduleId),
            subject: { type: "scheduled_task", itemId: schedule.itemId },
          },
        };
        yield* sql`INSERT INTO kin_trigger_inbox (org_id, fire_id, payload_json, received_at)
          VALUES (${orgId}, ${fire.fireId}, ${JSON.stringify(fire)}, ${at})`;
        yield* sql`INSERT INTO kin_org_state (org_id, paused, paused_at, paused_by)
          VALUES (${orgId}, 1, ${at}, ${owner.personId})`;
        yield* handler.drainNative(orgId);
        const note = "Avalon Flow is paused.";
        assert.deepEqual((yield* service.get(member, key(scheduleId))).runs, [
          { at: timestamp, outcome: "could_not_run", reason: note },
        ]);
        assert.deepEqual(
          yield* sql`SELECT chat_id FROM kin_messages
            WHERE org_id = ${orgId} AND body LIKE ${`%${note}`} ORDER BY seq`,
          [{ chat_id: office }],
        );
        assert.deepEqual(
          yield* sql`SELECT counts_as_failure FROM kin_scheduled_results WHERE org_id = ${orgId}
            AND id = ${scheduleId} ORDER BY fire_id`,
          [{ counts_as_failure: 0 }],
        );
        const card = yield* (yield* Repository.KinChatRepository).getWidget({
          orgId,
          widgetId: KinWidgetId.make(kinScheduledTaskWidgetId(orgId, schedule.itemId)),
        });
        assert.deepInclude(decodeScheduleCard(Option.getOrThrow(card).state).lastRun, {
          status: "skipped",
          note,
        });
        return;
      }

      if (scenario === "gives up and notices only the setter") {
        const reconciliation = yield* NativeTasks.KinScheduledTasks;
        yield* reconciliation.reconcile(orgId);
        yield* sql`CREATE TEMP TRIGGER fixture_refuse_delivery BEFORE INSERT ON kin_lead_deliveries
          BEGIN SELECT RAISE(ABORT, 'fixture hand-off unavailable'); END`;
        yield* service.runNow(member, key(scheduleId));
        yield* reconciliation.reconcile(orgId);
        assert.deepEqual(
          yield* sql`SELECT attempts, consumed_at FROM kin_trigger_inbox WHERE org_id = ${orgId}
          AND fire_id LIKE 'ns:%' ORDER BY fire_id`,
          [{ attempts: 1, consumed_at: null }],
        );
        yield* TestClock.adjust(GIVE_UP_MS + 1);
        yield* reconciliation.reconcile(orgId);
        assert.deepEqual((yield* service.get(member, key(scheduleId))).runs, [
          {
            at: iso(at + GIVE_UP_MS + 1),
            outcome: "could_not_run",
            reason: "It could not run in time.",
          },
        ]);
        assert.deepEqual(
          yield* sql`SELECT chat_id FROM kin_messages WHERE org_id = ${orgId}
          AND body LIKE '%couldn''t finish "List my open tasks"%' ORDER BY seq`,
          [{ chat_id: office }],
        );
        const widget = yield* (yield* Repository.KinChatRepository).getWidget({
          orgId,
          widgetId: KinWidgetId.make(kinScheduledTaskWidgetId(orgId, schedule.itemId)),
        });
        assert.deepInclude(decodeScheduleCard(Option.getOrThrow(widget).state).lastRun, {
          status: "failed",
          note: "It could not run in time.",
        });
        return;
      }

      if (scenario === "stops both when their setup records are missing") {
        yield* service.runNow(member, key(scheduleId));
        yield* service.runNow(member, key(fixedId));
        yield* sql`DELETE FROM kin_lead_tool_calls WHERE org_id = ${orgId}
          AND call_key IN (${`personal-schedule:${schedule.itemId}:${source}`}, ${`personal-deferral:${fixed.itemId}:${source}`})`;
        yield* (yield* NativeTasks.KinScheduledTasks).reconcile(orgId);
        yield* handler.drain(orgId);
        assert.deepEqual(
          yield* sql`SELECT event_id FROM kin_events WHERE org_id = ${orgId}
          AND tag = 'deferral.due' ORDER BY event_id`,
          [],
        );
        assert.deepEqual(
          yield* sql`SELECT body FROM kin_messages WHERE org_id = ${orgId}
          AND (body LIKE '%List my open tasks%' OR body LIKE '%File the brief%')
          AND chat_id <> ${office} ORDER BY seq`,
          [],
        );
        assert.deepEqual(
          yield* sql`SELECT body FROM kin_messages WHERE org_id = ${orgId}
          AND body LIKE 'Reminder: File the brief%' ORDER BY seq`,
          [],
        );
        for (const id of [scheduleId, fixedId]) {
          const { item } = yield* service.get(member, key(id));
          assert.strictEqual(
            item.pause?.note,
            "This item lost its setup record, so it will not run. Delete it and set it again.",
          );
          assert.isFalse(item.can.runNow);
          assert.isFalse(item.can.resume);
          assert.isTrue(item.can.delete);
          assert.isTrue((yield* service.get(owner, key(id))).item.can.delete);
          assert.strictEqual(
            (yield* Effect.flip(service.runNow(member, key(id)))).reason,
            "not_allowed",
          );
        }
        yield* service.delete(member, key(scheduleId));
        yield* service.delete(owner, key(fixedId));
        assert.strictEqual(
          (yield* Effect.flip(service.get(owner, key(scheduleId)))).reason,
          "not_found",
        );
        assert.strictEqual(
          (yield* Effect.flip(service.get(owner, key(fixedId)))).reason,
          "not_found",
        );
        assert.deepEqual(
          yield* sql`SELECT call_key FROM kin_lead_tool_calls WHERE org_id = ${orgId}
          AND call_key LIKE 'personal-schedule:sch-native:%' ORDER BY call_key`,
          [],
        );
        yield* service.runNow(owner, key(nativeId));
        yield* (yield* NativeTasks.KinScheduledTasks).reconcile(orgId);
        assert.deepEqual(
          yield* sql`SELECT chat_id FROM kin_lead_deliveries WHERE org_id = ${orgId}
          AND kind = 'scheduled_task' ORDER BY event_id`,
          [{ chat_id: "chat-a" }],
        );
        return;
      }

      const mine = yield* service.list(member, list);
      assert.deepInclude(
        mine.items.find(({ id }) => id === scheduleId),
        {
          owner: { personId: member.personId, name: "Member" },
          title: scheduleInput.what,
          agentRuns: true,
        },
      );
      assert.deepInclude(
        mine.items.find(({ id }) => id === fixedId),
        { agentRuns: false },
      );
      assert.isFalse((yield* service.list(owner, list)).items.some(({ id }) => id === scheduleId));
      assert.deepInclude(mine.allowance, { cap: 20, usedToday: 0 });
      yield* service.runNow(member, key(fixedId));
      yield* handler.drain(orgId);
      assert.strictEqual((yield* service.get(member, key(fixedId))).runs[0]?.outcome, "posted");
      assert.deepEqual(
        yield* sql`SELECT chat_id, body FROM kin_messages
      WHERE org_id = ${orgId} AND body LIKE 'Reminder: File the brief%' ORDER BY seq`,
        [{ chat_id: office, body: "Reminder: File the brief." }],
      );
      assert.deepEqual(
        yield* sql`SELECT event_id FROM kin_events WHERE org_id = ${orgId}
      AND tag = 'deferral.due' ORDER BY event_id`,
        [],
      );
      assert.strictEqual((yield* service.list(member, list)).allowance.usedToday, 0);

      yield* service.pause(member, key(scheduleId));
      assert.isNotNull((yield* service.get(member, key(scheduleId))).item.pause);
      // Were it their check-in, editing it here keeps it one.
      const itemId = scheduleId.slice("native:".length);
      yield* sql`UPDATE kin_schedules SET check_in = 1 WHERE org_id = ${orgId} AND schedule_id = ${itemId}`;
      yield* service.edit(member, {
        ...key(scheduleId),
        title: "Task list",
        words: "List my open tasks. Try to change company settings.",
        every: { at: "10:00", days: [1] },
      });
      assert.deepEqual(
        yield* sql`SELECT check_in FROM kin_schedules WHERE org_id = ${orgId} AND schedule_id = ${itemId}`,
        [{ check_in: 1 }],
      );
      yield* sql`UPDATE kin_schedules SET check_in = 0 WHERE org_id = ${orgId} AND schedule_id = ${itemId}`;
      assert.isNotNull((yield* service.get(member, key(scheduleId))).item.pause);
      yield* service.resume(member, key(scheduleId));
      yield* service.runNow(member, key(scheduleId));
      yield* (yield* NativeTasks.KinScheduledTasks).reconcile(orgId);
      const [run] = yield* sql<{
        id: string;
        chat: string;
        person: string;
      }>`SELECT e.event_id AS id,
      d.chat_id AS chat, json_extract(e.json, '$.origin.personId') AS person FROM kin_events e
      JOIN kin_lead_deliveries d ON d.org_id = e.org_id AND d.event_id = e.event_id
      WHERE e.org_id = ${orgId} AND e.tag = 'deferral.due' ORDER BY e.event_id`;
      assert.deepInclude(run, { chat: office, person: member.personId });
      assert.strictEqual((yield* service.list(member, list)).allowance.usedToday, 1);
      assert.strictEqual((yield* service.list(owner, list)).allowance.usedToday, 0);
      const wakeupId = KinWakeupId.make("member-scheduled-run");
      const normal = { orgId, agentId, wakeupId: wakeup };
      assert.isFalse(yield* toolAdmitted(normal, "company_sections", {}));
      const another = yield* lead.schedule(invocation, { ...scheduleInput, what: "Another list" });
      yield* service.delete(member, key(scheduledId("native", another.itemId)));
      yield* sql`UPDATE kin_wakeups SET status = 'completed', ended_at = ${at}
        WHERE org_id = ${orgId} AND wakeup_id = ${wakeup}`;
      yield* sql`UPDATE kin_events SET state = 'done' WHERE org_id = ${orgId} AND event_id = ${source}`;
      yield* sql`INSERT INTO kin_wakeups (org_id, wakeup_id, agent_id, thread_id, event_ids, model, status, started_at, audience)
      VALUES (${orgId}, ${wakeupId}, ${agentId}, ${threadId}, ${JSON.stringify([run!.id])}, 'fixture', 'running', ${at}, 'shared')`;
      yield* sql`UPDATE kin_events SET wakeup_id = ${wakeupId}, state = 'claimed' WHERE org_id = ${orgId} AND event_id = ${run!.id}`;
      const turn = { orgId, agentId, wakeupId };
      if (scenario === "settles without a notice when the chat is no longer private") {
        yield* sql`INSERT INTO kin_chat_members (org_id, chat_id, member_id, principal_kind, person_id, role, joined_at)
          VALUES (${orgId}, ${office}, 'joined-after-fire', 'person', ${coOwner.personId}, 'member', ${timestamp})`;
        yield* sql`UPDATE kin_events SET state = 'failed' WHERE org_id = ${orgId} AND event_id = ${run!.id}`;
        yield* (yield* LeadDelivery.KinLeadDelivery).settle(orgId);
        const widget = yield* (yield* Repository.KinChatRepository).getWidget({
          orgId,
          widgetId: KinWidgetId.make(kinScheduledTaskWidgetId(orgId, schedule.itemId)),
        });
        assert.deepInclude(decodeScheduleCard(Option.getOrThrow(widget).state).lastRun, {
          status: "failed",
          note: "The schedule can't reach its original chat.",
        });
        assert.deepEqual(
          yield* sql`SELECT message_id FROM kin_messages WHERE org_id = ${orgId}
          AND message_id = ${`kin-run-failed:${run!.id}`} ORDER BY seq`,
          [],
        );
        return;
      }
      // A personal scheduled run goes through the same gate as a typed turn: same tools, same walls.
      for (const [name, args] of [
        ["kin_connection_call", { connection: "mine", tool: "mail_search" }],
        ["kin_visual", { title: "Summary", html: "<p>Open tasks</p>" }],
        ["kin_chart", { title: "Tasks", data: [] }],
        ["kin_ask", { question: "Send this?" }],
        ["kin_relay", { to: "Co-Owner", text: "Please review" }],
        ["record_create", { records: [{ title: "My task", owner: "me" }] }],
        ["record_assign", { key: "W-1", to: "Co-Owner" }],
        ["record_hand_back", { key: "W-1", note: "Take it back" }],
        ["record_comment", {}],
        ["doc_edit", {}],
        ["files_save", {}],
        ["social_draft", {}],
        ["project_note", {}],
        ["number_record", {}],
        ["kin_send", { text: "My results", level: "quiet" }],
        ["records_query", {}],
        ["space_read", { space: "prospects" }],
        ["space_shape", { space: "prospects", ops: [{ op: "name", name: "Mine" }] }],
      ] as const)
        assert.isTrue(yield* toolAdmitted(turn, name, args), name);
      for (const [name, args] of [
        ["company_sections", {}],
        ["money_query", {}],
        ["payment_record", {}],
        ["kin_chat_post", { chatId: "chat-a" }],
        ["new_unclassified_tool", {}],
      ] as const)
        assert.isFalse(yield* toolAdmitted(turn, name, args), name);
      // Deleting the schedule mid-run closes the run's gate.
      yield* sql`UPDATE kin_schedules SET deleted_at = ${at} WHERE org_id = ${orgId} AND schedule_id = ${itemId}`;
      assert.isFalse(yield* toolAdmitted(turn, "records_query", {}));
      yield* sql`UPDATE kin_schedules SET deleted_at = NULL WHERE org_id = ${orgId} AND schedule_id = ${itemId}`;

      const repo = yield* Repository.KinChatRepository;
      yield* repo.registerAgentThread({
        orgId,
        agentId,
        threadId,
        startedAt: timestamp,
        endedAt: null,
        chatId: office,
      });
      yield* repo.insertMessage({
        orgId,
        chatId: office,
        audience: "chat",
        wakeupId,
        messageId: KinMessageId.make("scripted-result"),
        author: {
          _tag: "agent",
          agentId,
          memberId: KinMemberId.make("office-member-agent"),
          ownerPersonId: owner.personId,
          threadId,
        },
        kind: "text",
        body: "Two open tasks.",
        intent: "answer",
        mentions: [],
        replyTo: null,
        widgetId: null,
        floorRunId: null,
        status: "posted",
        sentBy: null,
        clientMessageId: null,
        createdAt: timestamp,
        editedAt: null,
      });
      yield* sql`UPDATE kin_events SET state = 'done' WHERE org_id = ${orgId} AND event_id = ${run!.id}`;
      yield* (yield* LeadDelivery.KinLeadDelivery).settle(orgId);
      assert.strictEqual((yield* service.get(member, key(scheduleId))).runs[0]?.outcome, "posted");

      yield* TestClock.adjust(1);
      yield* service.runNow(member, key(scheduleId));
      yield* sql`UPDATE kin_people SET removed_at = ${timestamp}
      WHERE org_id = ${orgId} AND person_id = ${member.personId}`;
      yield* (yield* NativeTasks.KinScheduledTasks).reconcile(orgId);
      assert.lengthOf(
        yield* sql`SELECT event_id FROM kin_events WHERE org_id = ${orgId}
      AND tag = 'deferral.due' ORDER BY event_id`,
        1,
      );
      yield* service.delete(owner, key(scheduleId));
      assert.strictEqual(
        (yield* Effect.flip(service.get(owner, key(scheduleId)))).reason,
        "not_found",
      );
    }).pipe(withWorkLimitsForTest(limited), Effect.provide(leadLayer));
  },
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
      recordRun(deps, orgId, repeatId, "fire-outcome", at, {
        kind: "failed",
        reason: "The agent couldn't finish this run.",
      }),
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

const legacySource = KinEventId.make("legacy-member-request");
const legacy = item("def-legacy", {
  ...reminder,
  id: KinMemoryItemId.make("def-legacy"),
  path: "deferrals/def-legacy.md",
  title: "Bring the sample",
  what: "Bring the sample",
  recorded_at: timestamp,
  trust: "member",
  said_by: "member",
  source_event: legacySource,
});
const legacyId = scheduledId("once", legacy.id);

const withLegacyHost = <A, E, R>(
  test: Effect.Effect<A, E, R>,
  extra: readonly MemoryItemHead[] = [],
  sourceChat = office,
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const vcs = yield* VcsProcess.VcsProcess;
    const state = yield* fs.makeTempDirectoryScoped({ prefix: "kin-k264-" });
    const repo = path.join(state, "kin", orgId, "memory");
    yield* fs.makeDirectory(path.join(repo, "deferrals"), { recursive: true });
    const git = (args: readonly string[]) =>
      vcs.run({ operation: "K264 test", command: "git", cwd: repo, args });
    yield* git(["init", "-b", "main"]);
    for (const { orgId: _org, path: file, ...frontMatter } of [legacy, ...extra])
      yield* fs.writeFileString(
        path.join(repo, file),
        `---\n${stringify(frontMatter)}---\nFixture\n`,
      );
    yield* git(["add", "--", "deferrals"]);
    yield* git([
      "-c",
      "user.name=Fixture",
      "-c",
      "user.email=fixture@example.invalid",
      "-c",
      "core.hooksPath=/dev/null",
      "-c",
      "commit.gpgsign=false",
      "commit",
      "-m",
      "Legacy memory",
    ]);
    const { stdout } = yield* git(["rev-parse", "HEAD"]);
    const sqlite = Sqlite.layerFromPath(path.join(state, "statev2.sqlite")).pipe(
      Layer.provide(NodeServices.layer),
    );
    return yield* Effect.gen(function* () {
      const service = yield* setup();
      const sql = yield* SqlClient.SqlClient;
      // K264 is data-only; with no rows on first boot, dropping its journal entry models a pre-K264 host.
      yield* sql`DELETE FROM kin_sql_migrations WHERE migration_id >= 264`;
      yield* sql`INSERT INTO kin_memory_heads (org_id, branch, head) VALUES (${orgId}, 'main', ${stdout.trim()})`;
      const wake = "legacy-member-wake";
      yield* sql`INSERT INTO kin_wakeups (org_id, wakeup_id, agent_id, event_ids, model, status, started_at, audience)
        VALUES (${orgId}, ${wake}, 'lead-a', ${JSON.stringify([legacySource, "another-message"])},
          'fixture', 'completed', ${at}, 'shared')`;
      yield* sql`INSERT INTO kin_events (org_id, event_id, agent_id, tag, priority, json, received_at, queued_at, state, wakeup_id)
        VALUES (${orgId}, ${legacySource}, 'lead-a', 'chat.message', 'P0',
          ${JSON.stringify({ provenance: { _tag: "human", personId: member.personId }, chatId: sourceChat })},
          ${at}, ${at}, 'done', ${wake})`;
      const triggers = yield* TriggerService.KinTriggerService;
      if (sourceChat === legacyGroup || extra.some(({ chat }) => chat === legacyGroup))
        yield* sql`INSERT INTO kin_chats (chat_id, org_id, kind, last_seq, created_at)
          VALUES (${legacyGroup}, ${orgId}, 'team_group', 0, ${timestamp})`;
      yield* triggers.syncOrg(orgId, [...seedItems, legacy, ...extra]);
      yield* sql`UPDATE kin_deferral_runs SET snapshot_json = json_remove(snapshot_json, '$.source')
        WHERE org_id = ${orgId}`;
      assert.isEmpty(
        yield* sql`SELECT call_key FROM kin_lead_tool_calls WHERE call_key LIKE 'personal-%'`,
      );
      return yield* test.pipe(Effect.provideService(Scheduled.KinScheduled, service));
    }).pipe(Effect.provide(layersFor([...seedItems, legacy, ...extra], sqlite)));
  }).pipe(Effect.provide(VcsProcess.layer.pipe(Layer.provideMerge(NodeServices.layer))));

const legacyGroup = KinChatId.make("legacy-group");
const sharedLegacy = {
  ...legacy,
  id: KinMemoryItemId.make("def-legacy-shared"),
  path: "deferrals/def-legacy-shared.md",
  chat: legacyGroup,
  for_chat: true as const,
};
const ownerLegacy = {
  ...legacy,
  id: KinMemoryItemId.make("def-legacy-owner"),
  path: "deferrals/def-legacy-owner.md",
  chat: KinChatId.make("chat-a"),
  said_by: "owner",
  trust: "owner" as const,
  source_event: KinEventId.make("legacy-owner-source"),
};
const legacyScheduleId = scheduledId("native", "sch-legacy");

it.effect(
  "K264 binds only eligible pre-change items, agrees with the private-chat check, and is idempotent",
  () =>
    withLegacyHost(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const save = (id: string, chatId: KinChatId, personId: KinPersonId) =>
          Effect.flatMap(Native.KinSchedules, (schedules) =>
            schedules.save({
              orgId,
              agentId: KinAgentId.make("lead-a"),
              scheduleId: KinMemoryItemId.make(id),
              existing: false,
              chatId,
              sourceEvent: legacySource,
              saidBy: personId,
              title: id,
              prompt: "Count the samples.",
              every: hostTime(ownerTime),
              ownerTime,
              now: at,
            }),
          );
        yield* save("sch-legacy", office, member.personId);
        yield* save("sch-legacy-shared", legacyGroup, member.personId);

        const chats = [
          { chat: office, person: member.personId, expected: true },
          { chat: legacyGroup, person: member.personId, expected: false },
          { chat: KinChatId.make("chat-a"), person: owner.personId, expected: true },
        ];
        for (const { chat, person, expected } of chats)
          assert.strictEqual(
            yield* privateDirectChat(sql, orgId, chat, person, "lead-a"),
            expected,
          );

        const calls = () => sql`SELECT call_key, request_hash, wakeup_id FROM kin_lead_tool_calls
      WHERE call_key LIKE 'personal-%' ORDER BY call_key`;
        yield* runKinMigrations();
        const bindings = [
          {
            call_key: `personal-deferral:${legacy.id}:${legacySource}`,
            request_hash: member.personId,
            wakeup_id: "legacy-member-wake",
          },
          {
            call_key: `personal-schedule:sch-legacy:${legacySource}`,
            request_hash: member.personId,
            wakeup_id: "legacy-member-wake",
          },
        ];
        assert.deepEqual(yield* calls(), bindings);
        assert.deepEqual(yield* runKinMigrations(), []);
        yield* sql`DELETE FROM kin_sql_migrations WHERE migration_id >= 264`;
        yield* runKinMigrations();
        assert.deepEqual(yield* calls(), bindings);
        yield* (yield* TriggerService.KinTriggerService).syncItem(legacy);
        const scheduled = yield* Scheduled.KinScheduled;
        for (const id of [legacyId, legacyScheduleId]) {
          const { item } = yield* scheduled.get(member, key(id));
          assert.isNull(item.pause);
          assert.isTrue(item.can.runNow);
        }
        assert.strictEqual(
          (yield* scheduled.get(member, key(scheduledId("native", "sch-legacy-shared")))).item.pause
            ?.note,
          LOST_SETUP,
        );
        assert.isNull((yield* scheduled.get(owner, key(nativeId))).item.pause);

        yield* sql`INSERT INTO kin_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
          VALUES ('extra-person', ${orgId}, ${office}, 'person', ${coOwner.personId}, 'member', ${timestamp})`;
        assert.isFalse(yield* privateDirectChat(sql, orgId, office, member.personId, "lead-a"));
        yield* save("sch-legacy-joined", office, member.personId);
        yield* sql`DELETE FROM kin_sql_migrations WHERE migration_id >= 264`;
        yield* runKinMigrations();
        assert.deepEqual(yield* calls(), bindings);
      }),
      [sharedLegacy, ownerLegacy],
    ),
);

it.effect.each(["missing", "not human", "from another person", "without a wake-up"] as const)(
  "K264 leaves a pre-change schedule stopped when its source event is %s",
  (provenance) =>
    withLegacyHost(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const source = KinEventId.make("legacy-unverified-request");
        if (provenance !== "missing")
          yield* sql`INSERT INTO kin_events (org_id, event_id, agent_id, tag, priority, json, received_at, queued_at, state, wakeup_id)
            VALUES (${orgId}, ${source}, 'lead-a', 'chat.message', 'P0', ${JSON.stringify({
              provenance: {
                _tag: provenance === "not human" ? "system" : "human",
                personId: provenance === "from another person" ? owner.personId : member.personId,
              },
              chatId: office,
            })}, ${at}, ${at}, 'done', ${provenance === "without a wake-up" ? null : "legacy-member-wake"})`;
        yield* (yield* Native.KinSchedules).save({
          orgId,
          agentId: KinAgentId.make("lead-a"),
          scheduleId: KinMemoryItemId.make("sch-legacy"),
          existing: false,
          chatId: office,
          sourceEvent: source,
          saidBy: member.personId,
          title: "Count the samples",
          prompt: "Count the samples.",
          every: hostTime(ownerTime),
          ownerTime,
          now: at,
        });

        yield* runKinMigrations();
        assert.isEmpty(
          yield* sql`SELECT wakeup_id FROM kin_lead_tool_calls
          WHERE org_id = ${orgId} AND call_key = ${`personal-schedule:sch-legacy:${source}`}`,
        );
        const { item } = yield* (yield* Scheduled.KinScheduled).get(member, key(legacyScheduleId));
        assert.strictEqual(item.pause?.note, LOST_SETUP);
        assert.isFalse(item.can.runNow);
      }),
    ),
);

it.effect.each([
  "posts only to the setter after K264",
  "posts only to the setter after K264 when first asked in a group",
  "skips with LOST_SETUP without K264",
] as const)("a pre-change direct reminder %s", (scenario) =>
  withLegacyHost(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const migrated = scenario !== "skips with LOST_SETUP without K264";
      if (migrated) yield* runKinMigrations();
      const service = yield* Scheduled.KinScheduled;
      yield* TestClock.setTime(Date.parse(legacy.due!));
      yield* (yield* TriggerScheduler.KinTriggerScheduler).runDue();
      yield* (yield* Handler.KinHandler).drain(orgId);
      assert.deepEqual(
        yield* sql`SELECT chat_id FROM kin_messages WHERE org_id = ${orgId}
        AND body LIKE '%Bring the sample%' ORDER BY chat_id, seq`,
        migrated ? [{ chat_id: office }] : [],
      );
      assert.deepInclude(
        (yield* service.get(member, key(legacyId))).runs[0],
        migrated ? { outcome: "posted" } : { outcome: "could_not_run", reason: LOST_SETUP },
      );
    }),
    [],
    scenario.endsWith("asked in a group") ? legacyGroup : office,
  ),
);

it.effect(
  "fails a memory scheduled run into the Team room whose setter keeps only a stale row there",
  () => {
    const teamChatId = KinChatId.make("team-room-sched");
    const teamMemoryItem = item("sch-team-room", {
      kind: "deferral",
      path: "deferrals/sch-team-room.md",
      title: "Team room scheduled check",
      every: { at: "23:55", days: [0, 1, 2, 3, 4, 5, 6] },
      chat: teamChatId,
      said_by: coOwner.personId,
    });
    return Effect.gen(function* () {
      yield* seed();
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO kin_people (person_id, org_id, handle, display_name, access, created_at)
      VALUES (${coOwner.personId}, ${orgId}, 'co-owner', 'Co-Owner', 'co_owner', ${timestamp})`;
      yield* sql`INSERT INTO kin_chats (chat_id, org_id, kind, title, team_id, last_seq, created_at)
      VALUES (${teamChatId}, ${orgId}, 'team_group', 'Team', ${KIN_TEAM_ROOM_TEAM_ID}, 0, ${timestamp})`;
      yield* sql`INSERT INTO kin_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
      VALUES ('tr-co', ${orgId}, ${teamChatId}, 'person', ${coOwner.personId}, 'member', ${timestamp})`;
      const triggers = yield* TriggerService.KinTriggerService;
      yield* triggers.syncOrg(orgId, [teamMemoryItem]);
      const fire: KinTriggerFired = {
        orgId,
        fireId: KinTriggerFireId.make(`schedule:${teamMemoryItem.id}:1`),
        dueAt: timestamp,
        firedAt: timestamp,
        lateByMs: 0,
        payload: {
          kind: "time",
          triggerId: KinTriggerId.make(`schedule:${teamMemoryItem.id}`),
          subject: { type: "scheduled_task", itemId: KinMemoryItemId.make(teamMemoryItem.id) },
        },
      };
      assert.strictEqual((yield* scheduledGate(sql, fire, at)).kind, "run");

      // A row from before demotion ended Team room rows: still active, now below owner level.
      yield* sql`UPDATE kin_people SET access = 'member'
      WHERE org_id = ${orgId} AND person_id = ${coOwner.personId}`;
      const gated = yield* scheduledGate(sql, fire, at);
      assert.strictEqual(gated.kind, "failed");
      if (gated.kind === "failed") {
        assert.strictEqual(gated.reason, "The person who set it can no longer use its chat.");
      }
    }).pipe(Effect.provide(layersFor([teamMemoryItem])));
  },
);

it.effect(
  "a reminder deleted from Scheduled shows as stopped by who deleted it, comes back with Start again, and fires once",
  () =>
    Effect.gen(function* () {
      const service = yield* setup();
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO kin_people (person_id, org_id, handle, display_name, created_at, access)
        VALUES ('outsider-a', ${orgId}, 'outsider', 'Outsider', ${timestamp}, 'member')`;
      (yield* FollowUps.KinFollowUpItems).remember(orgId, {
        head: "invented",
        items: seedItems.map((head) => ({ head, body: "" })),
        duplicateIds: new Set(),
      });
      const readerOf = (personId: string) => ({
        personId: KinPersonId.make(personId),
        viewer: viewerOfPeople([KinPersonId.make(personId)]),
      });
      const setter = readerOf(member.personId);
      const shown = () =>
        service
          .list(member, list)
          .pipe(Effect.map(({ items }) => items.some(({ id }) => id === reminderId)));
      for (const round of [1, 2]) {
        yield* service.delete(member, key(reminderId));
        assert.isFalse(yield* shown(), `round ${round}: deleted`);
        const listed = (yield* FollowUps.list(orgId, setter)).followUps.find(
          ({ itemId }) => itemId === reminder.id,
        );
        assert.deepInclude(listed?.stopped?.by, { personId: member.personId, you: true });
        // Someone who never could see it can't start it again.
        assert.include(
          yield* FollowUps.start(orgId, readerOf("outsider-a"), reminder.id).pipe(Effect.flip),
          { reason: "not_found" },
        );
        assert.isFalse(yield* shown());
        yield* FollowUps.start(orgId, setter, reminder.id);
        assert.isTrue(yield* shown(), `round ${round}: Start again brings it back to Scheduled`);
      }
      yield* TestClock.setTime(at + 600_000);
      yield* (yield* TriggerScheduler.KinTriggerScheduler).runDue();
      yield* (yield* Handler.KinHandler).drain(orgId);
      assert.deepEqual(
        yield* sql`SELECT body FROM kin_messages WHERE org_id = ${orgId} AND chat_id = ${office}
          AND body LIKE 'Reminder:%' ORDER BY seq`,
        [{ body: "Reminder: Call the shop." }],
      );
    }).pipe(Effect.provide(Layer.merge(layer, FollowUps.itemsLayer))),
);

it.effect(
  "chat schedule controls resolve one visible item and use Check-ins for company routines",
  () =>
    Effect.gen(function* () {
      const service = yield* setup();
      const sql = yield* SqlClient.SqlClient;
      const agentId = KinAgentId.make("lead-a");
      const chatId = KinChatId.make("chat-a");
      const threadId = ThreadId.make("controls");
      const scheduleId = KinMemoryItemId.make("checkin-am");
      yield* (yield* Native.KinSchedules).save({
        orgId,
        agentId,
        scheduleId,
        existing: false,
        chatId,
        sourceEvent: "kin-settings:check-ins:a",
        saidBy: owner.personId,
        title: "Daily brief",
        prompt: "Review the work.",
        every: hostTime(ownerTime),
        ownerTime,
        checkIn: true,
        now: at,
      });
      const message = yield* (yield* KinChatService).send(owner, {
        chatId,
        body: "Pause the daily note",
        clientMessageId: "request",
      });
      yield* sql`INSERT INTO kin_wakeups (org_id, wakeup_id, agent_id, thread_id, event_ids, model, status, started_at, audience)
      VALUES (${orgId}, 'control', ${agentId}, ${threadId}, '["ask"]', 'fixture', 'running', ${at}, 'owner_only')`;
      yield* sql`INSERT INTO kin_events (org_id, event_id, agent_id, tag, priority, json, received_at, queued_at, state, wakeup_id)
      VALUES (${orgId}, 'ask', ${agentId}, 'chat.message', 'P0', ${JSON.stringify({
        _tag: "chat.message",
        orgId,
        agentId,
        eventId: "ask",
        receivedAt: timestamp,
        dedupeKey: null,
        provenance: message.author,
        chatId,
        messageId: message.messageId,
      })}, ${at}, ${at}, 'claimed', 'control')`;
      const act = (action: "pause" | "resume" | "runNow", target: string) =>
        ToolkitHandlers.controlSchedule(
          {
            environmentId: EnvironmentId.make("fixture"),
            requestNamespace: "fixture",
            issuedAt: 0,
            capabilities: new Set(),
            client: undefined,
            thread: undefined,
          },
          { action, target },
        ).pipe(Effect.provide(scheduleIdentity(agentId, threadId)));
      const reject = act("pause", nativeId);
      yield* sql`UPDATE kin_chats SET kind='team_group',direct_key=NULL WHERE chat_id=${chatId}`;
      yield* Effect.flip(reject);
      yield* sql`UPDATE kin_chats SET kind='direct',direct_key='owner-a:lead-a' WHERE chat_id=${chatId}`;
      yield* sql`UPDATE kin_events SET tag='pulse' WHERE event_id='ask'`;
      yield* Effect.flip(reject);
      yield* sql`UPDATE kin_events SET tag='chat.message' WHERE event_id='ask'`;
      yield* sql`INSERT INTO kin_wakeup_outside_reads(org_id,wakeup_id,read_at,source) VALUES(${orgId},'control',0,'mail')`;
      yield* Effect.flip(reject);
      yield* sql`DELETE FROM kin_wakeup_outside_reads WHERE wakeup_id='control'`;
      yield* Effect.flip(reject.pipe(Effect.provideService(CodingAgentCall, "agent-key")));
      assert.isNull((yield* service.get(owner, key(nativeId))).item.pause);
      const ambiguous = yield* Effect.flip(act("pause", "daily"));
      assert.include(ambiguous.message, "Daily note");
      assert.include(ambiguous.message, "Daily brief");
      assert.isNull((yield* service.get(owner, key(nativeId))).item.pause);
      yield* Effect.flip(act("pause", "unknown"));
      yield* Effect.flip(act("pause", "aily"));
      yield* Effect.flip(act("pause", "Dailx"));
      assert.include((yield* act("resume", nativeId)).receipt, "already on");
      const before = (yield* service.get(owner, key(nativeId))).item.nextAt;
      assert.isNotNull(before);
      assert.strictEqual(
        (yield* act("pause", "Daily note")).receipt,
        "Paused “Daily note” in Scheduled (set by Owner, Sat 5 Dec, 23:20). Say “start it again” in chat.",
      );
      assert.strictEqual(
        (yield* act("pause", repeatId)).receipt,
        "Paused “Count open tasks” in Scheduled (set by Owner, Sat 5 Dec, 23:20). Say “start it again” in chat.",
      );
      yield* act("resume", repeatId);
      assert.strictEqual(
        (yield* act("pause", reminderId)).receipt,
        "Paused “Call the shop” in Scheduled (set by Member, Sat 5 Dec, 23:20). Say “start it again” in chat.",
      );
      yield* act("resume", reminderId);
      assert.isNull((yield* service.get(owner, key(nativeId))).item.nextAt);
      assert.isNotNull((yield* service.get(owner, key(nativeId))).item.pause);
      assert.include((yield* act("pause", nativeId)).receipt, "already paused");
      yield* Effect.flip(act("runNow", nativeId));
      yield* act("resume", nativeId);
      assert.strictEqual((yield* service.get(owner, key(nativeId))).item.nextAt, before);
      yield* sql`UPDATE kin_scheduled_control SET waiting_until=${at + 10000},waiting_fire='held' WHERE id=${nativeId}`;
      assert.include((yield* act("runNow", nativeId)).receipt, "already waiting");
      yield* sql`UPDATE kin_scheduled_control SET waiting_until=NULL,waiting_fire=NULL WHERE id=${nativeId}`;
      yield* act("runNow", nativeId);
      assert.strictEqual((yield* service.get(owner, key(nativeId))).item.runState, "starting");
      assert.include((yield* act("runNow", nativeId)).receipt, "already queued");
      yield* (yield* makeNativeTap())(orgId);
      yield* (yield* Handler.KinHandler).drainNative(orgId);
      assert.include((yield* act("runNow", nativeId)).receipt, "already running");
      assert.strictEqual(
        (yield* act("pause", "Daily brief")).receipt,
        "Paused “Daily brief” in Check-ins (set by Owner, Sat 5 Dec, 23:20). Say “start it again” in chat.",
      );
      for (const seeded of [
        {
          id: "checkin-morning",
          sourceEvent: "kin-seed:check-ins:a",
          title: "Morning check-in",
        },
        {
          id: "checkin-afternoon",
          sourceEvent: "kin-settings:check-ins:a",
          title: "Afternoon check-in",
        },
      ]) {
        yield* (yield* Native.KinSchedules).save({
          orgId,
          agentId,
          scheduleId: KinMemoryItemId.make(seeded.id),
          existing: false,
          chatId,
          sourceEvent: seeded.sourceEvent,
          saidBy: owner.personId,
          title: seeded.title,
          prompt: "Check in.",
          every: hostTime(ownerTime),
          ownerTime,
          checkIn: true,
          now: at,
        });
        assert.strictEqual(
          (yield* act("pause", seeded.title)).receipt,
          `Paused “${seeded.title}” in Check-ins (it was on). Say “start it again” in chat.`,
        );
      }
      yield* sql`UPDATE kin_trigger_settings SET time_zone = 'America/New_York' WHERE org_id = ${orgId}`;
      assert.strictEqual(
        (yield* act("pause", repeatId)).receipt,
        "Paused “Count open tasks” in Scheduled (set by Owner, Sat 5 Dec, 12:50). Say “start it again” in chat.",
      );
      yield* act("resume", repeatId);
      yield* sql`UPDATE kin_trigger_settings SET time_zone = 'Asia/Kolkata' WHERE org_id = ${orgId}`;
      assert.include((yield* act("pause", scheduleId)).receipt, "already paused");
      assert.include((yield* Effect.flip(act("runNow", scheduleId))).message, "paused");
      assert.isNotNull(
        (yield* service.get(owner, key(scheduledId("native", scheduleId)))).item.pause,
      );
      yield* act("resume", scheduleId);
      assert.include((yield* act("resume", scheduleId)).receipt, "already on");
      yield* act("runNow", scheduleId);
      assert.include((yield* Effect.flip(act("runNow", scheduleId))).message, "already queued");
      assert.lengthOf(
        yield* sql`SELECT 1 FROM kin_schedules WHERE schedule_id=${scheduleId} AND pending_enabled=1 AND run_now_at IS NOT NULL`,
        1,
      );
      yield* sql`UPDATE kin_messages SET author_person_id=${member.personId} WHERE message_id=${message.messageId}`;
      yield* Effect.flip(act("pause", nativeId));
      assert.isNull((yield* service.get(owner, key(nativeId))).item.pause);
    }).pipe(Effect.provide(layer)),
);

// Set in a turn that read the member's own mailbox: owners see that it exists, whose it is and
// when it runs, never its title or words; she sees all of it.
it.effect("a schedule set in a private turn shows its words only to its person", () =>
  Effect.gen(function* () {
    const service = yield* setup();
    const scheduleId = KinMemoryItemId.make("sch-private");
    const id = scheduledId("native", scheduleId);
    yield* (yield* Native.KinSchedules).save({
      orgId,
      agentId: KinAgentId.make("lead-a"),
      scheduleId,
      existing: false,
      chatId: office,
      sourceEvent: "member-source",
      saidBy: member.personId,
      title: "Chase the Lumen refund from my inbox",
      prompt: "Look in my mail for the Lumen refund and tell me where it stands.",
      every: hostTime(ownerTime),
      ownerTime,
      privateTo: member.personId,
      now: at,
    });
    for (const reader of [owner, coOwner]) {
      const { item, words } = yield* service.get(reader, key(id));
      assert.deepInclude(item, {
        title: PRIVATE_SCHEDULE_TITLE,
        owner: { personId: member.personId, name: "Member" },
      });
      assert.strictEqual(words, "");
      assert.include(
        (yield* service.list(reader, { orgId, scope: "everyone" })).items.find(
          (row) => row.id === id,
        ),
        { title: PRIVATE_SCHEDULE_TITLE },
      );
    }
    const own = yield* service.get(member, key(id));
    assert.strictEqual(own.item.title, "Chase the Lumen refund from my inbox");
    assert.include(own.words, "Lumen refund");
  }).pipe(Effect.provide(layer)),
);
