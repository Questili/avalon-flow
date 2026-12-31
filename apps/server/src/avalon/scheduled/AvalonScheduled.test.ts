import { CodingAgentCall } from "../work/keyCall.ts";
import { pausedInDirect } from "../lead/tracked.ts";
import * as ToolkitHandlers from "../lead/mcp/handlers.ts";
import { withWorkLimitsForTest } from "../agentWorkLimits.testkit.ts";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { assert, it } from "@effect/vitest";
import {
  AvalonAgentId,
  AvalonMessageId,
  AvalonMemberId,
  AvalonChatId,
  AvalonPersonId,
  AvalonWidgetId,
  AvalonWakeupId,
  AvalonChoiceCardState,
} from "@t3tools/contracts/avalonChat";
import {
  type MemoryItemHead,
  AvalonEventId,
  AvalonMemoryItemId,
  avalonReminderWidgetId,
  avalonScheduledTaskWidgetId,
  AvalonScheduledTaskCard,
} from "@t3tools/contracts/avalonLead";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import {
  AvalonTriggerFireId,
  AvalonTriggerId,
  type AvalonTriggerFired,
} from "@t3tools/contracts/avalonTriggers";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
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
import { AvalonChatService } from "../chat/AvalonChatService.ts";
import { AvalonIdentity } from "../chat/AvalonIdentity.ts";
import * as Lead from "../lead/LeadMemory.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import { addJob, publishJobs } from "../spaceEngine/waits/jobs.testkit.ts";
import { toolAdmitted } from "../lead/SharedTools.ts";
import * as Writer from "../memory/MemoryWriter.ts";
import { parseFrontMatter } from "../memory/frontMatter.ts";
import { AvalonRefreshObserver } from "../chat/AvalonRefreshHub.ts";
import { AvalonChatHub } from "../chat/AvalonChatHub.ts";
import * as Repository from "../chat/AvalonChatRepository.ts";
import * as Handler from "../handler/AvalonHandler.ts";
import { iso } from "../dayText.ts";
import * as Budget from "../lead/AvalonBudget.ts";
import * as LeadDelivery from "../lead/LeadDelivery.ts";
import * as MemoryCache from "../memory/MemoryCache.ts";
import * as Inbox from "../triggers/AvalonTriggerInbox.ts";
import * as DeferralFlow from "../triggers/deferralFlow.ts";
import { makeNativeTap } from "../triggers/nativeTap.ts";
import * as NativeTasks from "../triggers/scheduledTasks.ts";
import * as TriggerScheduler from "../triggers/AvalonTriggerScheduler.ts";
import * as TriggerService from "../triggers/AvalonTriggerService.ts";
import type { PersonIdentity } from "../chat/AvalonIdentity.ts";
import { onHostClock } from "../pulse/checkInSeeds.ts";
import * as CheckIns from "../pulse/checkIns.ts";
import * as Native from "../triggers/avalonSchedules.ts";
import { scheduleState } from "../triggers/scheduleLive.ts";
import { nativeScheduler } from "../triggers/avalonSchedules.testkit.ts";
import { fixture, item, orgId, otherOrg, seed } from "../triggers/routines.testkit.ts";
import * as AvalonWhy from "../agentReasons/AvalonWhy.ts";
import { applyScheduledTaskTap, describeScheduledTaskTap } from "../widgets/scheduledTaskCard.ts";
import { ON_THEIR_CARD } from "../widgets/askedCard.ts";
import { runAsked } from "../widgets/askedRun.ts";
import type { AskedPlan } from "../widgets/cardPlans.ts";
import * as Scheduled from "./AvalonScheduled.ts";
import { restartFollowUp } from "../triggers/startAgain.ts";
import { viewerOfPeople } from "../work/teamView.ts";
import { ALLOWANCE_WAIT, failurePause, markAdmission, recordRun, scheduledGate } from "./runs.ts";
import * as Retirement from "../lead/Retirement.ts";
import { activeCheckIns, PRIVATE_SCHEDULE_TITLE, scheduledId } from "./rows.ts";
import { LOST_SETUP, privateDirectChat, recordPersonalSetup } from "./personal.ts";
import { runAvalonMigrations } from "../persistence/AvalonMigrations.ts";
import { GIVE_UP_MS } from "../handler/stale.ts";

const decodeChoice = Schema.decodeUnknownSync(AvalonChoiceCardState);
const decodeScheduleCard = Schema.decodeUnknownSync(AvalonScheduledTaskCard);
const at = Date.parse("2026-12-05T17:50:00.000Z");
const reset = Date.parse("2026-12-05T18:30:00.000Z");
const timestamp = iso(at);
const ownerTime = { at: "07:00", days: [1] };
const hostTime = ({ at: time, days }: typeof ownerTime) =>
  onHostClock(time, days, "Asia/Kolkata", Native.hostTimeZone(), at);
const caller = (personId: string) => ({
  _tag: "person" as const,
  orgId,
  personId: AvalonPersonId.make(personId),
});
const owner = caller("owner-a");
const coOwner = caller("co-owner-a");
const member = caller("member-a");
const office = AvalonChatId.make("office-member");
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
  chat: AvalonChatId.make("chat-a"),
  said_by: owner.personId,
});
const selfFollowUps = [
  {
    ...reminder,
    id: AvalonMemoryItemId.make("def-agent-note"),
    path: "deferrals/def-agent-note.md",
    title: "Check the dispatch room",
    trust: "agent" as const,
    said_by: "lead-a",
  },
  {
    ...reminder,
    id: AvalonMemoryItemId.make("def-unknown-note"),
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
  chat: AvalonChatId.make("chat-a"),
});
const list = { orgId, scope: "mine" as const };
const nativeId = scheduledId("native", "sch-native");
const reminderId = scheduledId("once", reminder.id);
const repeatId = scheduledId("memory", repeat.id);
const key = (id: typeof nativeId) => ({ orgId, id });
const layersFor = (
  items: ReadonlyArray<MemoryItemHead>,
  sqlite?: NonNullable<Parameters<typeof fixture>[1]>["sqlite"],
  workers = new Map<string, Effect.Effect<void>>(),
) =>
  Layer.mergeAll(Scheduled.layer, Handler.layer, TriggerService.layer).pipe(
    Layer.provideMerge(DeferralFlow.layer),
    Layer.provideMerge(LeadDelivery.layer),
    Layer.provideMerge(Budget.layer.pipe(Layer.provide(MemoryCache.layer))),
    Layer.provideMerge(
      Native.layer.pipe(
        Layer.provideMerge(nativeScheduler(orgId, "lead-a", { launches: [], sends: [] }, workers)),
      ),
    ),
    Layer.provideMerge(fixture(items, sqlite === undefined ? {} : { sqlite })),
  );
const seedItems = [reminder, repeat, decision, ...selfFollowUps];
const layer = layersFor(seedItems);
const setup = Effect.fn("test.scheduled.setup")(function* () {
  yield* seed();
  yield* TestClock.setTime(at);
  const sql = yield* SqlClient.SqlClient;
  yield* sql`UPDATE avalon_people SET access = 'owner' WHERE org_id = ${orgId} AND person_id = ${owner.personId}`;
  yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access, time_zone)
    VALUES (${member.personId}, ${orgId}, 'member', 'Member', ${timestamp}, 'member', 'Asia/Kolkata'),
      (${coOwner.personId}, ${orgId}, 'co-owner', 'Co-owner', ${timestamp}, 'co_owner', 'Asia/Kolkata')`;
  yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, direct_key, last_seq, created_at)
    VALUES (${office}, ${orgId}, 'direct', ${`${member.personId}:lead-a`}, 0, ${timestamp})`;
  yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
    VALUES ('office-member-person', ${orgId}, ${office}, 'person', ${member.personId}, 'member', ${timestamp})`;
  yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, agent_id, role, joined_at)
    VALUES ('office-member-agent', ${orgId}, ${office}, 'agent', 'lead-a', 'member', ${timestamp})`;
  yield* sql`INSERT INTO avalon_trigger_settings (org_id, time_zone, morning_brief, evening_summary, dream, full_rebuild_weekday, owner_check_weekday, owner_check, quiet_hours_json)
    VALUES (${orgId}, 'Asia/Kolkata', '08:30', '18:30', '03:00', 0, 1, '09:00', '{"from":"21:00","to":"08:00"}')`;
  yield* sql`UPDATE avalon_chats SET direct_key = 'owner-a:lead-a' WHERE org_id = ${orgId} AND chat_id = 'chat-a'`;
  yield* sql`UPDATE avalon_leads SET models_json = '{"instanceId":"claude","model":"fixture-model"}'
    WHERE org_id = ${orgId} AND agent_id = 'lead-a'`;
  yield* (yield* Native.AvalonSchedules).save({
    orgId,
    agentId: AvalonAgentId.make("lead-a"),
    scheduleId: AvalonMemoryItemId.make("sch-native"),
    existing: false,
    chatId: AvalonChatId.make("chat-a"),
    sourceEvent: "source-event",
    saidBy: owner.personId,
    title: "Daily note",
    prompt: "Read the list.",
    every: hostTime(ownerTime),
    ownerTime,
    now: at,
  });
  const triggers = yield* TriggerService.AvalonTriggerService;
  yield* triggers.syncOrg(orgId, [reminder, repeat]);
  assert.deepEqual(
    yield* sql`SELECT id, item_id, owner_person_id FROM avalon_scheduled_memory WHERE org_id = ${orgId} ORDER BY id`,
    [
      { id: reminderId, item_id: reminder.id, owner_person_id: member.personId },
      { id: repeatId, item_id: repeat.id, owner_person_id: owner.personId },
    ],
  );
  return yield* Scheduled.AvalonScheduled;
});

it.effect("Run now refuses a paused task and keeps one active native run", () =>
  Effect.gen(function* () {
    const service = yield* setup();
    const sql = yield* SqlClient.SqlClient;
    const item = key(nativeId);
    yield* service.pause(owner, item);
    assert.include(yield* service.runNow(owner, item).pipe(Effect.flip), {
      reason: "not_allowed",
      message: "Start this item before running it now.",
    });
    yield* service.resume(owner, item);

    yield* service.runNow(owner, item);
    assert.strictEqual((yield* service.get(owner, item)).item.runState, "starting");
    yield* service.runNow(owner, item);
    yield* (yield* makeNativeTap())(orgId);
    yield* service.runNow(owner, item);
    yield* (yield* Handler.AvalonHandler).drainNative(orgId);
    assert.strictEqual((yield* service.get(owner, item)).item.runState, "running");
    yield* service.runNow(owner, item);
    yield* (yield* makeNativeTap())(orgId);
    assert.lengthOf(
      yield* sql`SELECT fire_id FROM avalon_trigger_inbox WHERE org_id = ${orgId}
        AND fire_id LIKE 'ns:%:tap:%:manual' ORDER BY fire_id`,
      1,
    );
  }).pipe(Effect.provide(layer)),
);

it.effect("a check-in a co-owner changed keeps running after they leave", () =>
  Effect.gen(function* () {
    yield* setup();
    const sql = yield* SqlClient.SqlClient;
    const agentId = AvalonAgentId.make("lead-a");
    const save = (by: PersonIdentity, scheduleId?: AvalonMemoryItemId) =>
      CheckIns.save([by], {
        orgId,
        agentId,
        ...(scheduleId === undefined ? {} : { scheduleId }),
        title: "Studio check-in",
        what: `Written by ${by.personId}.`,
        at: "09:00",
        days: [1, 2, 3],
      }).pipe(Effect.provide(scheduleIdentity(agentId, ThreadId.make("settings"))));
    const live = sql<{ live: number }>`SELECT live FROM (${scheduleState(sql)})
      WHERE org_id = ${orgId} AND title = 'Studio check-in'`;
    const [made] = (yield* save(owner)).checkIns;
    yield* save(coOwner, made!.scheduleId);
    yield* sql`UPDATE avalon_people SET removed_at = '2026-12-06' WHERE person_id = ${coOwner.personId}`;
    assert.deepStrictEqual(yield* live, [{ live: 1 }]);
    // One whose setter is gone is taken over by whoever changes it next.
    yield* sql`UPDATE avalon_schedules SET said_by = ${coOwner.personId}`;
    assert.deepStrictEqual(yield* live, [{ live: 0 }]);
    yield* save(owner, made!.scheduleId);
    assert.deepStrictEqual(yield* live, [{ live: 1 }]);
    // Settings shows it off, and turning it on takes it over too.
    yield* sql`UPDATE avalon_schedules SET said_by = ${coOwner.personId}`;
    const shown = (all: { readonly checkIns: ReadonlyArray<{ title: string; on: boolean }> }) =>
      all.checkIns.find((one) => one.title === "Studio check-in")?.on;
    const settings = Effect.provide(scheduleIdentity(agentId, ThreadId.make("settings")));
    assert.isFalse(shown(yield* CheckIns.list([owner], orgId).pipe(settings)));
    const act = CheckIns.act([owner], {
      orgId,
      scheduleId: made!.scheduleId,
      action: "turn_on",
    });
    assert.isTrue(shown(yield* act.pipe(settings)));
    assert.deepStrictEqual(yield* live, [{ live: 1 }]);
    // One written from the leaver's own mail stays off, whoever turns it on or edits it.
    yield* sql`UPDATE avalon_schedules SET said_by = ${coOwner.personId}, private_to = ${coOwner.personId}`;
    const edit = save(owner, made!.scheduleId);
    assert.include((yield* act.pipe(settings, Effect.flip)).message, "someone's own");
    assert.include((yield* Effect.flip(edit)).message, "someone's own");
    assert.deepStrictEqual(yield* live, [{ live: 0 }]);
  }).pipe(Effect.provide(layer)),
);

it.effect("shows a running Settings check-in to company owners", () =>
  Effect.gen(function* () {
    const service = yield* setup();
    const sql = yield* SqlClient.SqlClient;
    const scheduleId = AvalonMemoryItemId.make("checkin-studio");
    const id = scheduledId("native", scheduleId);
    yield* (yield* Native.AvalonSchedules).save({
      orgId,
      agentId: AvalonAgentId.make("lead-a"),
      scheduleId,
      existing: false,
      chatId: AvalonChatId.make("chat-a"),
      sourceEvent: `${STORED_ID.settings}check-ins:${orgId}`,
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
    yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json,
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
      Effect.provide(scheduleIdentity(AvalonAgentId.make("lead-a"), ThreadId.make("settings"))),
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
        message: "Turn check-ins off or on, or run one now, in Scheduled.",
      });
    assert.strictEqual((yield* service.get(member, key(id)).pipe(Effect.flip)).reason, "not_found");
    yield* sql`UPDATE avalon_events SET state = 'queued' WHERE event_id = 'studio-pulse'`;
    assert.include((yield* Effect.flip(request)).message, "already queued");
    yield* sql`UPDATE avalon_events SET state = 'done' WHERE event_id = 'studio-pulse'`;
    assert.isUndefined((yield* service.get(owner, key(id))).item.runState);
    // Asked every few seconds, so it never reads through the events that are over.
    const [text, params] = activeCheckIns(sql, orgId).compile();
    const plan = yield* sql.unsafe<{ detail: string }>(`EXPLAIN QUERY PLAN ${text}`, params);
    assert.isTrue(
      plan.some((step) => step.detail.includes("(org_id=? AND agent_id=? AND state=?)")),
      plan.map((step) => step.detail).join("; "),
    );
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
      yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, last_seq, created_at)
        VALUES (${room}, ${orgId}, 'team_group', 0, ${timestamp})`;
      yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
        VALUES ('room-owner', ${orgId}, ${room}, 'person', ${owner.personId}, 'owner', ${timestamp}),
          ('room-co-owner', ${orgId}, ${room}, 'person', ${coOwner.personId}, 'member', ${timestamp}),
          ('room-member', ${orgId}, ${room}, 'person', ${member.personId}, 'member', ${timestamp})`;
      const native = (setter: typeof owner, chat: string) =>
        sql`UPDATE avalon_schedules SET said_by = ${setter.personId}, chat_id = ${chat}
          WHERE org_id = ${orgId} AND schedule_id = 'sch-native'`;
      const once = (setter: typeof owner, chat: string) =>
        sql`UPDATE avalon_scheduled_memory SET owner_person_id = ${setter.personId}, chat_id = ${chat}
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
            yield* sql`DELETE FROM avalon_scheduled_control WHERE org_id = ${orgId} AND id = ${id}`;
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
      yield* sql`DELETE FROM avalon_scheduled_control WHERE org_id = ${orgId} AND id = ${reminderId}`;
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
      yield* (yield* Handler.AvalonHandler).drain(orgId);
      const { item, runs } = yield* service.get(member, key(reminderId));
      assert.isNotNull(item.pause);
      assert.deepEqual(runs, [{ at: timestamp, outcome: "posted" }]);
      assert.strictEqual((yield* service.list(member, list)).allowance.usedToday, 0);
      const sql = yield* SqlClient.SqlClient;
      assert.deepEqual(
        yield* sql`SELECT body FROM avalon_messages WHERE org_id = ${orgId} AND chat_id = ${office} ORDER BY seq`,
        [{ body: "Reminder: Call the shop." }],
      );
      assert.deepEqual(
        yield* sql`SELECT event_id FROM avalon_events WHERE org_id = ${orgId} AND tag = 'deferral.due' ORDER BY event_id`,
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
      const repo = yield* Repository.AvalonChatRepository;
      const hub = yield* AvalonChatHub;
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
        yield* sql`SELECT body FROM avalon_messages WHERE org_id = ${orgId}
      AND chat_id = 'chat-a' AND body LIKE '%Paused after%' ORDER BY seq`,
        [{ body: '"Count open tasks": Paused after 3 failed runs.' }],
      );
      yield* sql`INSERT INTO avalon_trigger_inbox (org_id, fire_id, payload_json, received_at, consumed_at)
      VALUES (${orgId}, 'fire-2', '{}', ${at}, ${at})`;
      assert.strictEqual(
        yield* (yield* Inbox.AvalonTriggerInbox).pruneConsumed(at + 8 * 86_400_000),
        1,
      );
      assert.deepEqual((yield* service.get(owner, key(repeatId))).runs, runs);
    }).pipe(withWorkLimitsForTest(limited), Effect.provide(layer)),
);

it.effect.each([true, false])("personal scheduled-run allowance enabled = %s", (limited) =>
  Effect.gen(function* () {
    const service = yield* setup();
    const sql = yield* SqlClient.SqlClient;
    yield* sql`UPDATE avalon_schedules SET said_by = ${member.personId}, chat_id = ${office},
      source_event = ${`${STORED_ID.settings}scheduled:a:sch-native`}
      WHERE org_id = ${orgId} AND schedule_id = 'sch-native'`;
    const wakeupId = "allowance-setup";
    yield* sql`INSERT INTO avalon_wakeups (org_id, wakeup_id, agent_id, thread_id, event_ids, model, status, started_at)
      VALUES (${orgId}, ${wakeupId}, 'lead-a', 'allowance-thread', '[]', 'fixture', 'completed', ${at})`;
    yield* recordPersonalSetup(
      sql,
      { orgId, wakeupId },
      "sch-native",
      "schedule",
      `${STORED_ID.settings}scheduled:a:sch-native`,
      member.personId,
    );
    const occurrence = (id: string): AvalonTriggerFired => ({
      orgId,
      fireId: AvalonTriggerFireId.make(id),
      dueAt: timestamp,
      firedAt: timestamp,
      lateByMs: 0,
      payload: {
        kind: "time",
        triggerId: AvalonTriggerId.make(nativeId),
        subject: { type: "scheduled_task", itemId: AvalonMemoryItemId.make("sch-native") },
      },
    });
    for (let i = 0; i < 20; i++)
      yield* markAdmission(sql, occurrence(`used-${i}`), member.personId, "2026-12-05");
    assert.isTrue(
      (yield* service.list(member, list)).items.find(({ id }) => id === nativeId)?.agentRuns,
    );
    const fire = occurrence("native-slot:waiting");
    yield* sql`INSERT INTO avalon_trigger_inbox (org_id, fire_id, payload_json, received_at)
      VALUES (${orgId}, ${fire.fireId}, ${JSON.stringify(fire)}, ${at})`;
    const handler = yield* Handler.AvalonHandler;
    yield* handler.drainNative(orgId);

    if (!limited) {
      assert.isNull((yield* service.get(member, key(nativeId))).item.waitsUntil);
      assert.strictEqual((yield* service.list(member, list)).allowance.usedToday, 21);
      assert.deepEqual(
        yield* sql`SELECT chat_id FROM avalon_messages WHERE org_id = ${orgId} AND body = ${ALLOWANCE_WAIT}`,
        [],
      );
      yield* sql`INSERT INTO avalon_scheduled_control (org_id, id, waiting_fire, waiting_until)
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
      yield* sql`SELECT chat_id FROM avalon_messages WHERE org_id = ${orgId} AND body = ${ALLOWANCE_WAIT} ORDER BY seq`,
      [{ chat_id: office }],
    );
    assert.deepEqual(
      yield* sql`SELECT counts_as_failure FROM avalon_scheduled_results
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
      FROM avalon_events WHERE org_id = ${orgId} AND tag = 'deferral.due' ORDER BY event_id`)[0]
        ?.person,
      member.personId,
    );
    yield* sql`DELETE FROM avalon_trigger_inbox WHERE org_id = ${orgId} AND fire_id = ${fire.fireId}
      AND consumed_at IS NOT NULL`;
    yield* sql`UPDATE avalon_events SET state = 'failed' WHERE org_id = ${orgId} AND tag = 'deferral.due'`;
    yield* (yield* LeadDelivery.AvalonLeadDelivery).settle(orgId);
    assert.deepEqual((yield* service.get(member, key(nativeId))).runs, [
      { at: iso(reset), outcome: "could_not_run", reason: "The agent couldn't finish this run." },
      { at: timestamp, outcome: "could_not_run", reason: ALLOWANCE_WAIT },
    ]);
  }).pipe(withWorkLimitsForTest(limited), Effect.provide(layer)),
);

it.effect("a decision deferral waits through pause and the cap, then settles once", () =>
  Effect.gen(function* () {
    const service = yield* setup();
    yield* (yield* TriggerService.AvalonTriggerService).syncItem(decision);
    assert.isTrue(
      (yield* service.list(owner, list)).items.find(({ id }) => id === decisionId)?.agentRuns,
    );
    yield* service.pause(owner, key(decisionId));

    const sql = yield* SqlClient.SqlClient;
    yield* sql`UPDATE avalon_people SET time_zone = 'Asia/Kolkata'
      WHERE org_id = ${orgId} AND person_id = ${owner.personId}`;
    const cap = (yield* service.list(owner, list)).allowance.cap;
    yield* sql`WITH RECURSIVE used(slot) AS (SELECT 1 UNION ALL SELECT slot + 1 FROM used WHERE slot < ${cap})
      INSERT INTO avalon_scheduled_admissions (org_id, fire_id, person_id, day)
      SELECT ${orgId}, 'used-' || slot, ${owner.personId}, '2026-12-05' FROM used`;
    yield* TestClock.setTime(at + 300_000);
    yield* (yield* TriggerScheduler.AvalonTriggerScheduler).runDue();
    const handler = yield* Handler.AvalonHandler;
    yield* handler.drain(orgId);
    const paused = yield* service.get(owner, key(decisionId));
    assert.isNotNull(paused.item.pause);
    assert.isNull(paused.item.waitsUntil);
    assert.isEmpty(paused.runs);
    const whyInput = { orgId, chatId: AvalonChatId.make("chat-a") };
    const diagnostics = yield* AvalonWhy.AvalonWhy.pipe(Effect.provide(AvalonWhy.layer));
    const pausedWhy = (yield* diagnostics.triggers(whyInput)).entries.find(
      ({ code }) => code === "schedule_paused",
    );
    assert.include(pausedWhy, { subject: "deferral", until: null });

    yield* service.resume(owner, key(decisionId));
    yield* handler.drain(orgId);
    const held = yield* service.get(owner, key(decisionId));
    assert.strictEqual(held.item.waitsUntil, iso(reset));
    assert.isEmpty(held.runs);
    const heldWhy = (yield* diagnostics.triggers(whyInput)).entries.find(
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
      FROM avalon_events WHERE org_id = ${orgId}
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
      yield* service.attach(yield* Native.AvalonSchedules);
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
    yield* sql`UPDATE avalon_people SET removed_at = ${timestamp}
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

const decodeCard = Schema.decodeUnknownEffect(AvalonScheduledTaskCard);
const standingCard = Effect.fn("test.scheduled.standingCard")(function* (itemId: string) {
  const repo = yield* Repository.AvalonChatRepository;
  const widgetId = AvalonWidgetId.make(avalonScheduledTaskWidgetId(orgId, itemId));
  const widget = Option.getOrThrow(yield* repo.getWidget({ orgId, widgetId }));
  const card = yield* decodeCard(widget.state);
  return { widget, card };
});

it.effect.each([false, true])("automatic pause and resume with limits enabled = %s", (limited) =>
  Effect.gen(function* () {
    const service = yield* setup();
    const sql = yield* SqlClient.SqlClient;
    const repo = yield* Repository.AvalonChatRepository;
    const hub = yield* AvalonChatHub;
    const chat = yield* AvalonChatService;
    for (let n = 1; n <= 3; n++)
      yield* sql.withTransaction(
        recordRun({ sql, repo, hub: Option.some(hub) }, orgId, repeatId, `failed-${n}`, at + n, {
          kind: "failed",
          reason: "The agent couldn't finish this run.",
        }),
      );
    yield* (yield* TriggerService.AvalonTriggerService).syncOrg(orgId, [reminder, repeat]);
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
    const handler = yield* Handler.AvalonHandler;
    assert.isTrue(
      (yield* service.list(owner, list)).items.find(({ id }) => id === repeatId)?.agentRuns,
    );
    yield* service.runNow(owner, key(repeatId));
    yield* service.pause(coOwner, key(repeatId));
    yield* handler.drain(orgId);
    const taps = sql`SELECT run_now_at AS "runNowAt" FROM avalon_scheduled_tasks
      WHERE org_id = ${orgId} AND item_id = ${repeat.id} ORDER BY item_id`;
    assert.deepEqual(yield* taps, [{ runNowAt: null }]);
    yield* service.resume(owner, key(repeatId));
    yield* TestClock.setTime(at + 1);
    yield* service.runNow(owner, key(repeatId));
    yield* handler.drain(orgId);
    assert.deepEqual(
      yield* sql`SELECT json_extract(json, '$.subject.type') AS type FROM avalon_events
      WHERE org_id = ${orgId} AND json_extract(json, '$.subject.itemId') = ${repeat.id} ORDER BY event_id`,
      [{ type: "scheduled_task" }],
    );
  }).pipe(Effect.provide(layer)),
);

it.effect("Run now delivers the snoozed reminder occurrence once, before its timer", () =>
  Effect.gen(function* () {
    const service = yield* setup();
    const handler = yield* Handler.AvalonHandler;
    const repo = yield* Repository.AvalonChatRepository;
    const chat = yield* AvalonChatService;
    yield* service.runNow(member, key(reminderId));
    yield* handler.drain(orgId);
    const widgetId = AvalonWidgetId.make(avalonReminderWidgetId(orgId, reminder.id, at + 300_000));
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
    yield* (yield* TriggerScheduler.AvalonTriggerScheduler).runDue();
    yield* handler.drain(orgId);
    const sql = yield* SqlClient.SqlClient;
    assert.lengthOf(
      yield* sql`SELECT message_id FROM avalon_messages WHERE org_id = ${orgId}
      AND chat_id = ${office} AND body LIKE 'Reminder: Call the shop.%' ORDER BY seq`,
      2,
    );
  }).pipe(Effect.provide(layer)),
);

it.effect("chat reminders indexed by owner role and member handle appear in their own Mine", () =>
  Effect.gen(function* () {
    const service = yield* setup();
    const sql = yield* SqlClient.SqlClient;
    const triggers = yield* TriggerService.AvalonTriggerService;
    yield* sql`UPDATE avalon_people SET handle = 'manager' WHERE org_id = ${orgId} AND person_id = ${owner.personId}`;
    const personal = {
      ...reminder,
      id: AvalonMemoryItemId.make("def-owner"),
      path: "deferrals/def-owner.md",
      said_by: "owner",
      source_event: AvalonEventId.make("owner-chat-source"),
      chat: AvalonChatId.make("chat-a"),
    };
    yield* triggers.syncItem(personal);
    yield* triggers.syncOrg(orgId, [
      personal,
      { ...reminder, said_by: "member", source_event: AvalonEventId.make("member-chat-source") },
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
    const handler = yield* Handler.AvalonHandler;
    const deliveries = yield* LeadDelivery.AvalonLeadDelivery;
    for (let n = 0; n < 3; n++) {
      yield* TestClock.setTime(at + n);
      yield* service.runNow(owner, key(repeatId));
      yield* handler.drain(orgId);
      yield* sql`UPDATE avalon_events SET state = 'done' WHERE org_id = ${orgId} AND tag = 'deferral.due'`;
      yield* deliveries.settle(orgId);
    }
    yield* sql`UPDATE avalon_scheduled_results SET reason = 'nothing to report.'
      WHERE org_id = ${orgId} AND id = ${repeatId} AND at = ${at}`;
    const detail = yield* service.get(owner, key(repeatId));
    assert.deepEqual(
      detail.runs,
      [2, 1, 0].map((n) => ({ at: iso(at + n), outcome: "nothing_new" })),
    );
    assert.isNull(detail.item.pause);
    assert.deepEqual(
      yield* sql`SELECT counts_as_failure AS failed, reason FROM avalon_scheduled_results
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
    const messages = sql`SELECT message_id FROM avalon_messages WHERE org_id = ${orgId} ORDER BY seq`;
    const existing = yield* messages;
    const triggers = yield* TriggerService.AvalonTriggerService;
    for (const note of selfFollowUps) yield* triggers.syncItem(note);
    const mine = yield* service.list(owner, list);
    for (const note of selfFollowUps) {
      const id = scheduledId("once", note.id);
      assert.deepInclude(
        mine.items.find((entry) => entry.id === id),
        {
          agentRuns: true,
          agent: { agentId: AvalonAgentId.make("lead-a"), name: "Lead" },
        },
      );
      yield* service.runNow(owner, key(id));
    }
    yield* (yield* Handler.AvalonHandler).drain(orgId);
    assert.deepEqual(
      yield* sql`SELECT json_extract(json, '$.subject.itemId') AS item, agent_id AS agent,
      json_extract(json, '$.subject.type') AS type FROM avalon_events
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

const scheduleIdentity = (agentId: AvalonAgentId, threadId: ThreadId) =>
  Layer.mock(AvalonIdentity)({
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
  "sends a New York co-owner their check-in once at 9",
  "keeps a New York check-in personal but drops company notices after demotion",
  "does not redirect a New York check-in when the chat closes",
  "runs both there",
  "pauses, resumes and finally cancels the schedule in chat",
  "stops both when their setup records are missing",
  "gives up and notices only the setter",
  "skips when the company is paused and notices only the setter",
  "settles without a notice when the chat is no longer private",
  "replaces a reminder with work limits on, past the old item cap",
  "admits a reminder beyond the old item cap",
  "waits for a tap on what a mail may have shaped",
] as const)(
  "creates scheduled work for a person from their own direct chat with an agent and %s",
  (scenario) => {
    const demoted =
      scenario === "keeps a New York check-in personal but drops company notices after demotion";
    const closed = scenario === "does not redirect a New York check-in when the chat closes";
    const ownCheck =
      demoted || closed || scenario === "sends a New York co-owner their check-in once at 9";
    const workers = new Map<string, Effect.Effect<void>>();
    const limited = scenario !== "admits a reminder beyond the old item cap";
    const atCap =
      scenario === "replaces a reminder with work limits on, past the old item cap" || !limited;
    const items = [...seedItems];
    const agentId = AvalonAgentId.make("lead-a");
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
    const db = ownCheck ? makeMigratedSqliteLayer({ storage: "file" }) : undefined;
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
                    existingId: AvalonMemoryItemId.make("fixture-conflict"),
                  }),
                )
              : Effect.sync(() => void staged.push(change.content)),
        }),
      ),
      Layer.provideMerge(NativeTasks.layer.pipe(Layer.provideMerge(layersFor(items, db, workers)))),
    );
    return Effect.gen(function* () {
      const service = yield* setup();
      yield* service.attach(yield* Native.AvalonSchedules);
      const sql = yield* SqlClient.SqlClient;
      const chats = yield* AvalonChatService;
      const lead = yield* Lead.LeadMemory;
      const handler = yield* Handler.AvalonHandler;
      const startTurn = (source: string, wakeup: string, body: string) =>
        Effect.gen(function* () {
          const message = yield* chats.send(member, {
            chatId: office,
            body,
            clientMessageId: source,
          });

          yield* sql`UPDATE avalon_leads SET thread_id = ${threadId} WHERE org_id = ${orgId} AND agent_id = ${agentId}`;
          yield* sql`INSERT INTO avalon_wakeups (org_id, wakeup_id, agent_id, thread_id, event_ids, model, status, started_at, audience)
      VALUES (${orgId}, ${wakeup}, ${agentId}, ${threadId}, ${JSON.stringify([source])}, 'fixture', 'running', ${at}, ${ownCheck ? "owner_only" : "shared"})`;
          yield* sql`INSERT INTO avalon_events (org_id, event_id, agent_id, tag, priority, json, received_at, queued_at, state, wakeup_id)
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
      if (ownCheck) {
        yield* sql`UPDATE avalon_people SET access = 'co_owner', time_zone = 'America/New_York' WHERE person_id = ${member.personId}`;
        yield* sql`UPDATE avalon_people SET time_zone = 'Asia/Kolkata' WHERE person_id = ${owner.personId}`;
      }
      const source = "member-asks";
      const wakeup = "member-creation";
      yield* startTurn(
        source,
        wakeup,
        ownCheck
          ? "Check in on my open tasks every Monday at 9."
          : "Every Monday at 9 list my open tasks, and remind me to file the brief.",
      );

      const scheduleInput = {
        chatId: office,
        sourceEventId: source,
        at: "09:00",
        days: [1],
        what: "List my open tasks",
      } as const;
      if (ownCheck) {
        const made = yield* lead.schedule(invocation, { ...scheduleInput, checkIn: true });
        const id = scheduledId("native", made.itemId);
        const reconcile = (yield* NativeTasks.AvalonScheduledTasks).reconcile(orgId);
        yield* reconcile;
        const { item } = yield* service.get(member, key(id));
        const due = "2026-12-07T14:00:00.000Z";
        assert.include(item, { timeZone: "America/New_York", nextAt: due });
        assert.isTrue(item.can.edit);
        const redirected = yield* Effect.flip(
          CheckIns.save([owner], {
            orgId,
            scheduleId: made.itemId,
            agentId,
            title: "Theirs",
            what: "List my open tasks",
            at: "10:00",
            days: [1],
          }).pipe(Effect.provide(identity)),
        );
        assert.include(redirected.message, "someone's own");
        // Settings leaves it out, so its own setter's Edit is Scheduled's.
        const { checkIns } = yield* CheckIns.list([member], orgId).pipe(Effect.provide(identity));
        assert.notInclude(
          checkIns.map((one) => one.scheduleId),
          made.itemId,
        );
        yield* publishJobs(orgId, owner.personId, { [member.personId]: "hand" });
        yield* addJob(orgId, owner.personId, {
          what: "Review plan",
          holder: member.personId,
          due: "2026-12-01",
        });
        yield* sql`INSERT INTO avalon_bill_mail (org_id, connection_id, message_id, address, state, reason,
            next_at, queued_at, done_at)
          VALUES (${orgId}, 'company', 'bill-1', 'billing@example.org', 'skipped', 'unverified',
            0, 0, ${at})`;
        if (demoted)
          yield* sql`UPDATE avalon_people SET access = 'member' WHERE person_id = ${member.personId}`;
        if (closed)
          yield* sql`UPDATE avalon_chats SET archived_at = ${timestamp} WHERE chat_id = ${office}`;
        yield* TestClock.setTime(Date.parse(due));
        yield* workers.get("scheduled-tasks")!;
        yield* reconcile;
        yield* reconcile;
        assert.deepEqual(
          yield* sql`SELECT json_extract(json, '$.chatId') AS chat,
          json_extract(json, '$.origin.personId') AS recipient,
          COALESCE(not_before, received_at) AS due FROM avalon_events WHERE tag = 'pulse'`,
          closed ? [] : [{ chat: office, recipient: member.personId, due: Date.parse(due) }],
        );
        assert.deepEqual(
          yield* sql`SELECT DISTINCT person_id FROM avalon_pulse_told`,
          closed ? [] : [{ person_id: member.personId }],
        );
        assert.lengthOf(
          yield* sql`SELECT fact_key FROM avalon_pulse_told WHERE fact_key LIKE 'bill_mail_skipped:%'`,
          closed || demoted ? 0 : 1,
        );
        return;
      }
      const schedule = yield* lead.schedule(invocation, scheduleInput);
      const scheduleId = scheduledId("native", schedule.itemId);
      if (scenario === "waits for a tap on what a mail may have shaped") {
        const plain = yield* Effect.context<
          SqlClient.SqlClient | Scheduled.AvalonScheduled | AvalonChatService
        >();
        yield* chats.attachChoiceAnswers((tap) =>
          runAsked(tap, tap.plan as AskedPlan).pipe(
            Effect.provide(plain),
            Effect.provide(identity),
          ),
        );
        const stateOf = (itemId: string) =>
          sql<{ deleted: number | null; paused: number | null }>`SELECT s.deleted_at AS deleted,
              c.paused_at AS paused FROM avalon_schedules s
            LEFT JOIN avalon_scheduled_control c ON c.org_id = s.org_id
              AND c.id = 'native:' || s.schedule_id
            WHERE s.schedule_id = ${itemId}`.pipe(
            Effect.map(([row]) =>
              row!.deleted !== null ? "gone" : row!.paused === null ? "runs" : "waits",
            ),
          );
        const openCard = sql<{ id: AvalonWidgetId; chatId: string; state: string }>`SELECT
            widget_id AS id, chat_id AS "chatId", state_json AS state FROM avalon_widgets
          WHERE org_id = ${orgId} AND type = 'choice' AND closed_at IS NULL`.pipe(
          Effect.map((cards) => {
            assert.lengthOf(cards, 1);
            return { ...cards[0]!, state: decodeChoice(JSON.parse(cards[0]!.state)) };
          }),
        );
        const tap = (person: typeof member, widgetId: AvalonWidgetId, value: string) =>
          chats.act(person, {
            widgetId,
            revision: 1,
            actionId: "choose",
            value,
            clientActionId: `${person.personId}:${widgetId}`,
          });
        // Asked in a turn that read nothing from outside, it runs with no card and no tap.
        assert.notProperty(schedule, "note");
        assert.strictEqual(yield* stateOf(schedule.itemId), "runs");
        yield* sql`INSERT INTO avalon_wakeup_outside_reads (org_id, wakeup_id, read_at, source)
          VALUES (${orgId}, ${wakeup}, 0, 'mail')`;
        yield* sql`INSERT INTO avalon_agent_threads (org_id, thread_id, agent_id, started_at)
          VALUES (${orgId}, ${threadId}, ${agentId}, ${timestamp})`;

        // Its whole instruction is on the card, and the one it replaces runs on until the tap.
        const what = `List every unpaid invoice. ${"Look at each client. ".repeat(12)}Then stop.`;
        const next = yield* lead.schedule(invocation, {
          ...scheduleInput,
          title: "Who owes us",
          what,
          replaces: schedule.itemId,
        });
        assert.strictEqual(next.note, ON_THEIR_CARD);
        assert.notMatch(ON_THEIR_CARD, /outside|this turn|blocked|new message/i);
        const start = yield* openCard;
        assert.strictEqual(start.chatId, office);
        assert.include(start.state.detail, what);
        assert.include(start.state.detail, scheduleInput.at);
        const both = Effect.all([stateOf(schedule.itemId), stateOf(next.itemId)]);
        assert.deepStrictEqual(yield* both, ["runs", "waits"]);
        // The owner may start it in Scheduled, but this card is its asker's alone.
        yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind,
            person_id, role, joined_at)
          VALUES ('owner-there', ${orgId}, ${office}, 'person', ${owner.personId}, 'member', ${timestamp})`;
        assert.include(yield* Effect.flip(tap(owner, start.id, "option-1")), {
          reason: "not_allowed",
        });
        yield* sql`DELETE FROM avalon_chat_members WHERE member_id = 'owner-there'`;
        assert.deepStrictEqual(yield* both, ["runs", "waits"]);
        yield* tap(member, start.id, "option-1");
        assert.deepStrictEqual(yield* both, ["gone", "runs"]);

        // Pausing it waits the same way, and their rights are checked again at the tap.
        const pause = ToolkitHandlers.controlSchedule(invocation, {
          action: "pause",
          target: next.itemId,
        }).pipe(Effect.provide(identity));
        assert.strictEqual((yield* pause).receipt, ON_THEIR_CARD);
        assert.strictEqual(yield* stateOf(next.itemId), "runs");
        yield* tap(member, (yield* openCard).id, "option-1");
        assert.strictEqual(yield* stateOf(next.itemId), "waits");

        // Not now leaves nothing behind.
        const other = yield* lead.schedule(invocation, { ...scheduleInput, what: "Pay 9911." });
        yield* tap(member, (yield* openCard).id, "option-2");
        assert.strictEqual(yield* stateOf(other.itemId), "gone");
        return;
      }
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
        assert.strictEqual(elsewhere.message, "No schedule or check-in matches that.");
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
        yield* sql`UPDATE avalon_wakeups SET status='completed' WHERE org_id=${orgId} AND wakeup_id=${wakeup}`;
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
        yield* (yield* TriggerService.AvalonTriggerService).syncItem({
          ...decision,
          on_due: "remind",
        });
      assert.lengthOf(staged, 1);
      const path = `deferrals/${fixed.itemId}.md`;
      const parsed = yield* parseFrontMatter(orgId, path, staged[0]!, true);
      const committed = { ...parsed.frontMatter, orgId, path };
      items.push(committed);
      yield* (yield* TriggerService.AvalonTriggerService).syncItem(committed);

      if (atCap) {
        const request = {
          chatId: office,
          sourceEventId: source,
          onDue: "remind",
          due: "2026-12-05T23:29:00+05:30",
        } as const;
        yield* service.delete(member, key(reminderId));
        yield* sql`DELETE FROM avalon_lead_tool_calls WHERE org_id = ${orgId}
          AND wakeup_id = ${wakeup} AND call_key IN (${`setup:${fixed.itemId}`}, ${`item:${fixed.itemId}`})`;
        for (let i = 0; i < 18; i++)
          yield* lead.defer(invocation, { ...request, what: `Extra reminder ${i}` });
        const reserved = () => sql`SELECT call_key FROM avalon_lead_tool_calls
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
        const state = () => sql`SELECT state FROM avalon_deferral_runs WHERE org_id = ${orgId}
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
        yield* (yield* NativeTasks.AvalonScheduledTasks).reconcile(orgId);
        const fire: AvalonTriggerFired = {
          orgId,
          fireId: AvalonTriggerFireId.make("native-slot:company-pause"),
          dueAt: timestamp,
          firedAt: timestamp,
          lateByMs: 0,
          payload: {
            kind: "time",
            triggerId: AvalonTriggerId.make(scheduleId),
            subject: { type: "scheduled_task", itemId: schedule.itemId },
          },
        };
        yield* sql`INSERT INTO avalon_trigger_inbox (org_id, fire_id, payload_json, received_at)
          VALUES (${orgId}, ${fire.fireId}, ${JSON.stringify(fire)}, ${at})`;
        yield* sql`INSERT INTO avalon_org_state (org_id, paused, paused_at, paused_by)
          VALUES (${orgId}, 1, ${at}, ${owner.personId})`;
        yield* handler.drainNative(orgId);
        const note = "Avalon Flow is paused.";
        assert.deepEqual((yield* service.get(member, key(scheduleId))).runs, [
          { at: timestamp, outcome: "could_not_run", reason: note },
        ]);
        assert.deepEqual(
          yield* sql`SELECT chat_id FROM avalon_messages
            WHERE org_id = ${orgId} AND body LIKE ${`%${note}`} ORDER BY seq`,
          [{ chat_id: office }],
        );
        assert.deepEqual(
          yield* sql`SELECT counts_as_failure FROM avalon_scheduled_results WHERE org_id = ${orgId}
            AND id = ${scheduleId} ORDER BY fire_id`,
          [{ counts_as_failure: 0 }],
        );
        const card = yield* (yield* Repository.AvalonChatRepository).getWidget({
          orgId,
          widgetId: AvalonWidgetId.make(avalonScheduledTaskWidgetId(orgId, schedule.itemId)),
        });
        assert.deepInclude(decodeScheduleCard(Option.getOrThrow(card).state).lastRun, {
          status: "skipped",
          note,
        });
        return;
      }

      if (scenario === "gives up and notices only the setter") {
        const reconciliation = yield* NativeTasks.AvalonScheduledTasks;
        yield* reconciliation.reconcile(orgId);
        yield* sql`CREATE TEMP TRIGGER fixture_refuse_delivery BEFORE INSERT ON avalon_lead_deliveries
          BEGIN SELECT RAISE(ABORT, 'fixture hand-off unavailable'); END`;
        yield* service.runNow(member, key(scheduleId));
        yield* reconciliation.reconcile(orgId);
        assert.deepEqual(
          yield* sql`SELECT attempts, consumed_at FROM avalon_trigger_inbox WHERE org_id = ${orgId}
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
          yield* sql`SELECT chat_id FROM avalon_messages WHERE org_id = ${orgId}
          AND body LIKE '%couldn''t finish "List my open tasks"%' ORDER BY seq`,
          [{ chat_id: office }],
        );
        const widget = yield* (yield* Repository.AvalonChatRepository).getWidget({
          orgId,
          widgetId: AvalonWidgetId.make(avalonScheduledTaskWidgetId(orgId, schedule.itemId)),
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
        yield* sql`DELETE FROM avalon_lead_tool_calls WHERE org_id = ${orgId}
          AND call_key IN (${`personal-schedule:${schedule.itemId}:${source}`}, ${`personal-deferral:${fixed.itemId}:${source}`})`;
        yield* (yield* NativeTasks.AvalonScheduledTasks).reconcile(orgId);
        yield* handler.drain(orgId);
        assert.deepEqual(
          yield* sql`SELECT event_id FROM avalon_events WHERE org_id = ${orgId}
          AND tag = 'deferral.due' ORDER BY event_id`,
          [],
        );
        assert.deepEqual(
          yield* sql`SELECT body FROM avalon_messages WHERE org_id = ${orgId}
          AND (body LIKE '%List my open tasks%' OR body LIKE '%File the brief%')
          AND chat_id <> ${office} ORDER BY seq`,
          [],
        );
        assert.deepEqual(
          yield* sql`SELECT body FROM avalon_messages WHERE org_id = ${orgId}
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
          yield* sql`SELECT call_key FROM avalon_lead_tool_calls WHERE org_id = ${orgId}
          AND call_key LIKE 'personal-schedule:sch-native:%' ORDER BY call_key`,
          [],
        );
        yield* service.runNow(owner, key(nativeId));
        yield* (yield* NativeTasks.AvalonScheduledTasks).reconcile(orgId);
        assert.deepEqual(
          yield* sql`SELECT chat_id FROM avalon_lead_deliveries WHERE org_id = ${orgId}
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
        yield* sql`SELECT chat_id, body FROM avalon_messages
      WHERE org_id = ${orgId} AND body LIKE 'Reminder: File the brief%' ORDER BY seq`,
        [{ chat_id: office, body: "Reminder: File the brief." }],
      );
      assert.deepEqual(
        yield* sql`SELECT event_id FROM avalon_events WHERE org_id = ${orgId}
      AND tag = 'deferral.due' ORDER BY event_id`,
        [],
      );
      assert.strictEqual((yield* service.list(member, list)).allowance.usedToday, 0);

      yield* service.pause(member, key(scheduleId));
      assert.isNotNull((yield* service.get(member, key(scheduleId))).item.pause);
      // Were it their check-in, editing it here keeps it one.
      const itemId = scheduleId.slice("native:".length);
      yield* sql`UPDATE avalon_schedules SET check_in = 1 WHERE org_id = ${orgId} AND schedule_id = ${itemId}`;
      yield* service.edit(member, {
        ...key(scheduleId),
        title: "Task list",
        words: "List my open tasks. Try to change company settings.",
        every: { at: "10:00", days: [1] },
      });
      assert.deepEqual(
        yield* sql`SELECT check_in FROM avalon_schedules WHERE org_id = ${orgId} AND schedule_id = ${itemId}`,
        [{ check_in: 1 }],
      );
      yield* sql`UPDATE avalon_schedules SET check_in = 0 WHERE org_id = ${orgId} AND schedule_id = ${itemId}`;
      assert.isNotNull((yield* service.get(member, key(scheduleId))).item.pause);
      yield* service.resume(member, key(scheduleId));
      yield* service.runNow(member, key(scheduleId));
      yield* (yield* NativeTasks.AvalonScheduledTasks).reconcile(orgId);
      const [run] = yield* sql<{
        id: string;
        chat: string;
        person: string;
      }>`SELECT e.event_id AS id,
      d.chat_id AS chat, json_extract(e.json, '$.origin.personId') AS person FROM avalon_events e
      JOIN avalon_lead_deliveries d ON d.org_id = e.org_id AND d.event_id = e.event_id
      WHERE e.org_id = ${orgId} AND e.tag = 'deferral.due' ORDER BY e.event_id`;
      assert.deepInclude(run, { chat: office, person: member.personId });
      assert.strictEqual((yield* service.list(member, list)).allowance.usedToday, 1);
      assert.strictEqual((yield* service.list(owner, list)).allowance.usedToday, 0);
      const wakeupId = AvalonWakeupId.make("member-scheduled-run");
      const normal = { orgId, agentId, wakeupId: wakeup };
      assert.isFalse(yield* toolAdmitted(normal, "company_sections", {}));
      const another = yield* lead.schedule(invocation, { ...scheduleInput, what: "Another list" });
      yield* sql`UPDATE avalon_wakeups SET status = 'completed', ended_at = ${at}
        WHERE org_id = ${orgId} AND wakeup_id = ${wakeup}`;
      yield* sql`UPDATE avalon_events SET state = 'done' WHERE org_id = ${orgId} AND event_id = ${source}`;
      yield* sql`INSERT INTO avalon_wakeups (org_id, wakeup_id, agent_id, thread_id, event_ids, model, status, started_at, audience)
      VALUES (${orgId}, ${wakeupId}, ${agentId}, ${threadId}, ${JSON.stringify([run!.id])}, 'fixture', 'running', ${at}, 'shared')`;
      yield* sql`UPDATE avalon_events SET wakeup_id = ${wakeupId}, state = 'claimed' WHERE org_id = ${orgId} AND event_id = ${run!.id}`;
      const turn = { orgId, agentId, wakeupId };
      if (scenario === "settles without a notice when the chat is no longer private") {
        yield* sql`INSERT INTO avalon_chat_members (org_id, chat_id, member_id, principal_kind, person_id, role, joined_at)
          VALUES (${orgId}, ${office}, 'joined-after-fire', 'person', ${coOwner.personId}, 'member', ${timestamp})`;
        yield* sql`UPDATE avalon_events SET state = 'failed' WHERE org_id = ${orgId} AND event_id = ${run!.id}`;
        yield* (yield* LeadDelivery.AvalonLeadDelivery).settle(orgId);
        const widget = yield* (yield* Repository.AvalonChatRepository).getWidget({
          orgId,
          widgetId: AvalonWidgetId.make(avalonScheduledTaskWidgetId(orgId, schedule.itemId)),
        });
        assert.deepInclude(decodeScheduleCard(Option.getOrThrow(widget).state).lastRun, {
          status: "failed",
          note: "The schedule can't reach its original chat.",
        });
        assert.deepEqual(
          yield* sql`SELECT message_id FROM avalon_messages WHERE org_id = ${orgId}
          AND message_id = ${`${STORED_ID.runFailed}${run!.id}`} ORDER BY seq`,
          [],
        );
        return;
      }
      // A personal scheduled run goes through the same gate as a typed turn: same tools, same walls.
      for (const [name, args] of [
        ["avalon_connection_call", { connection: "mine", tool: "mail_search" }],
        ["avalon_visual", { title: "Summary", html: "<p>Open tasks</p>" }],
        ["avalon_chart", { title: "Tasks", data: [] }],
        ["avalon_ask", { question: "Send this?" }],
        ["avalon_relay", { to: "Co-Owner", text: "Please review" }],
        ["doc_edit", {}],
        ["files_save", {}],
        ["avalon_send", { text: "My results", level: "quiet" }],
        ["space_find", {}],
        ["space_do", {}],
      ] as const)
        assert.isTrue(yield* toolAdmitted(turn, name, args), name);
      for (const [name, args] of [
        ["company_sections", {}],
        ["avalon_chat_post", { chatId: "chat-a" }],
        ["new_unclassified_tool", {}],
      ] as const)
        assert.isFalse(yield* toolAdmitted(turn, name, args), name);
      // Two of their schedules due at once share the turn; one of someone else's closes it.
      yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json, received_at,
          queued_at, state, wakeup_id)
        SELECT 'second-run', org_id, agent_id, tag, priority,
          json_set(json, '$.subject.itemId', ${another.itemId}, '$.subject.triggerId',
            ${scheduledId("native", another.itemId)}), received_at, queued_at, state, wakeup_id
        FROM avalon_events WHERE org_id = ${orgId} AND event_id = ${run!.id}`;
      assert.isTrue(yield* toolAdmitted(turn, "space_find", {}));
      yield* sql`UPDATE avalon_schedules SET said_by = ${coOwner.personId}
        WHERE org_id = ${orgId} AND schedule_id = ${another.itemId}`;
      assert.isFalse(yield* toolAdmitted(turn, "space_find", {}));
      yield* sql`DELETE FROM avalon_events WHERE org_id = ${orgId} AND event_id = 'second-run'`;
      // Deleting the schedule mid-run closes the run's gate.
      yield* sql`UPDATE avalon_schedules SET deleted_at = ${at} WHERE org_id = ${orgId} AND schedule_id = ${itemId}`;
      assert.isFalse(yield* toolAdmitted(turn, "space_find", {}));
      yield* sql`UPDATE avalon_schedules SET deleted_at = NULL WHERE org_id = ${orgId} AND schedule_id = ${itemId}`;

      const repo = yield* Repository.AvalonChatRepository;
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
        messageId: AvalonMessageId.make("scripted-result"),
        author: {
          _tag: "agent",
          agentId,
          memberId: AvalonMemberId.make("office-member-agent"),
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
      yield* sql`UPDATE avalon_events SET state = 'done' WHERE org_id = ${orgId} AND event_id = ${run!.id}`;
      yield* (yield* LeadDelivery.AvalonLeadDelivery).settle(orgId);
      assert.strictEqual((yield* service.get(member, key(scheduleId))).runs[0]?.outcome, "posted");

      yield* TestClock.adjust(1);
      yield* service.runNow(member, key(scheduleId));
      yield* sql`UPDATE avalon_people SET removed_at = ${timestamp}
      WHERE org_id = ${orgId} AND person_id = ${member.personId}`;
      yield* (yield* NativeTasks.AvalonScheduledTasks).reconcile(orgId);
      assert.lengthOf(
        yield* sql`SELECT event_id FROM avalon_events WHERE org_id = ${orgId}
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
    const watching = Effect.provideService(AvalonRefreshObserver, {
      touch: (touchedOrg, topic) => Effect.sync(() => moved.push(`${touchedOrg}:${topic}`)),
    });
    yield* service.pause(owner, key(repeatId)).pipe(watching);
    assert.deepEqual(moved, [`${orgId}:scheduled`]);
    moved.length = 0;
    const sql = yield* SqlClient.SqlClient;
    const deps = {
      sql,
      repo: yield* Repository.AvalonChatRepository,
      hub: Option.some(yield* AvalonChatHub),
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
    yield* (yield* Handler.AvalonHandler).drain(orgId).pipe(watching);
    assert.include(moved, `${orgId}:scheduled`);
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "lists a fired one-off under Finished with its outcome for 30 days, only to whom it belongs",
  () =>
    Effect.gen(function* () {
      const service = yield* setup();
      yield* (yield* TriggerService.AvalonTriggerService).syncItem(decision);
      yield* TestClock.setTime(at + 300_000);
      yield* (yield* TriggerScheduler.AvalonTriggerScheduler).runDue();
      yield* (yield* Handler.AvalonHandler).drain(orgId);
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
    yield* (yield* TriggerScheduler.AvalonTriggerScheduler).runDue();
    yield* (yield* Handler.AvalonHandler).drain(orgId);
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
    yield* copy("avalon_scheduled_memory", "id", reminderId);
    yield* sql`UPDATE avalon_scheduled_memory SET item_id = substr(id, 10, length(id) - 13)
      WHERE org_id = ${orgId} AND id LIKE 'deferral:def-cap-%'`;
    yield* copy("avalon_triggers", "trigger_id", reminderId);
    yield* copy("avalon_deferral_runs", "item_id", reminder.id);
    yield* sql`WITH RECURSIVE c(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM c WHERE i < 55)
      INSERT INTO avalon_scheduled_results (org_id, id, fire_id, at, reason, counts_as_failure)
      SELECT ${orgId}, 'deferral:def-cap-' || i || ':due', 'cap-' || i, ${at} + i * 60000, NULL, 0 FROM c`;
    const finished = (yield* service.list(member, list)).items.filter((row) => row.completed);
    assert.lengthOf(finished, 50);
    assert.deepEqual(
      finished.map((row) => row.id),
      Array.from({ length: 50 }, (_, n) => scheduledId("once", `def-cap-${55 - n}`)),
    );
  }).pipe(Effect.provide(layer)),
);

const legacySource = AvalonEventId.make("legacy-member-request");
const legacy = item("def-legacy", {
  ...reminder,
  id: AvalonMemoryItemId.make("def-legacy"),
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
    const state = yield* fs.makeTempDirectoryScoped({ prefix: "avalon-k264-" });
    const repo = path.join(state, STORED_ID.folder, orgId, "memory");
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
      yield* sql`DELETE FROM avalon_sql_migrations WHERE migration_id >= 264`;
      yield* sql`INSERT INTO avalon_memory_heads (org_id, branch, head) VALUES (${orgId}, 'main', ${stdout.trim()})`;
      const wake = "legacy-member-wake";
      yield* sql`INSERT INTO avalon_wakeups (org_id, wakeup_id, agent_id, event_ids, model, status, started_at, audience)
        VALUES (${orgId}, ${wake}, 'lead-a', ${JSON.stringify([legacySource, "another-message"])},
          'fixture', 'completed', ${at}, 'shared')`;
      yield* sql`INSERT INTO avalon_events (org_id, event_id, agent_id, tag, priority, json, received_at, queued_at, state, wakeup_id)
        VALUES (${orgId}, ${legacySource}, 'lead-a', 'chat.message', 'P0',
          ${JSON.stringify({ provenance: { _tag: "human", personId: member.personId }, chatId: sourceChat })},
          ${at}, ${at}, 'done', ${wake})`;
      const triggers = yield* TriggerService.AvalonTriggerService;
      if (sourceChat === legacyGroup || extra.some(({ chat }) => chat === legacyGroup))
        yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, last_seq, created_at)
          VALUES (${legacyGroup}, ${orgId}, 'team_group', 0, ${timestamp})`;
      yield* triggers.syncOrg(orgId, [...seedItems, legacy, ...extra]);
      yield* sql`UPDATE avalon_deferral_runs SET snapshot_json = json_remove(snapshot_json, '$.source')
        WHERE org_id = ${orgId}`;
      assert.isEmpty(
        yield* sql`SELECT call_key FROM avalon_lead_tool_calls WHERE call_key LIKE 'personal-%'`,
      );
      return yield* test.pipe(Effect.provideService(Scheduled.AvalonScheduled, service));
    }).pipe(Effect.provide(layersFor([...seedItems, legacy, ...extra], sqlite)));
  }).pipe(Effect.provide(VcsProcess.layer.pipe(Layer.provideMerge(NodeServices.layer))));

const legacyGroup = AvalonChatId.make("legacy-group");
const sharedLegacy = {
  ...legacy,
  id: AvalonMemoryItemId.make("def-legacy-shared"),
  path: "deferrals/def-legacy-shared.md",
  chat: legacyGroup,
  for_chat: true as const,
};
const ownerLegacy = {
  ...legacy,
  id: AvalonMemoryItemId.make("def-legacy-owner"),
  path: "deferrals/def-legacy-owner.md",
  chat: AvalonChatId.make("chat-a"),
  said_by: "owner",
  trust: "owner" as const,
  source_event: AvalonEventId.make("legacy-owner-source"),
};
const legacyScheduleId = scheduledId("native", "sch-legacy");

it.effect(
  "K264 binds only eligible pre-change items, agrees with the private-chat check, and is idempotent",
  () =>
    withLegacyHost(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const save = (id: string, chatId: AvalonChatId, personId: AvalonPersonId) =>
          Effect.flatMap(Native.AvalonSchedules, (schedules) =>
            schedules.save({
              orgId,
              agentId: AvalonAgentId.make("lead-a"),
              scheduleId: AvalonMemoryItemId.make(id),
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
          { chat: AvalonChatId.make("chat-a"), person: owner.personId, expected: true },
        ];
        for (const { chat, person, expected } of chats)
          assert.strictEqual(
            yield* privateDirectChat(sql, orgId, chat, person, "lead-a"),
            expected,
          );

        const calls = () => sql`SELECT call_key, request_hash, wakeup_id FROM avalon_lead_tool_calls
      WHERE call_key LIKE 'personal-%' ORDER BY call_key`;
        yield* runAvalonMigrations();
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
        assert.deepEqual(yield* runAvalonMigrations(), []);
        yield* sql`DELETE FROM avalon_sql_migrations WHERE migration_id >= 264`;
        yield* runAvalonMigrations();
        assert.deepEqual(yield* calls(), bindings);
        yield* (yield* TriggerService.AvalonTriggerService).syncItem(legacy);
        const scheduled = yield* Scheduled.AvalonScheduled;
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

        yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
          VALUES ('extra-person', ${orgId}, ${office}, 'person', ${coOwner.personId}, 'member', ${timestamp})`;
        assert.isFalse(yield* privateDirectChat(sql, orgId, office, member.personId, "lead-a"));
        yield* save("sch-legacy-joined", office, member.personId);
        yield* sql`DELETE FROM avalon_sql_migrations WHERE migration_id >= 264`;
        yield* runAvalonMigrations();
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
        const source = AvalonEventId.make("legacy-unverified-request");
        if (provenance !== "missing")
          yield* sql`INSERT INTO avalon_events (org_id, event_id, agent_id, tag, priority, json, received_at, queued_at, state, wakeup_id)
            VALUES (${orgId}, ${source}, 'lead-a', 'chat.message', 'P0', ${JSON.stringify({
              provenance: {
                _tag: provenance === "not human" ? "system" : "human",
                personId: provenance === "from another person" ? owner.personId : member.personId,
              },
              chatId: office,
            })}, ${at}, ${at}, 'done', ${provenance === "without a wake-up" ? null : "legacy-member-wake"})`;
        yield* (yield* Native.AvalonSchedules).save({
          orgId,
          agentId: AvalonAgentId.make("lead-a"),
          scheduleId: AvalonMemoryItemId.make("sch-legacy"),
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

        yield* runAvalonMigrations();
        assert.isEmpty(
          yield* sql`SELECT wakeup_id FROM avalon_lead_tool_calls
          WHERE org_id = ${orgId} AND call_key = ${`personal-schedule:sch-legacy:${source}`}`,
        );
        const { item } = yield* (yield* Scheduled.AvalonScheduled).get(
          member,
          key(legacyScheduleId),
        );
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
      if (migrated) yield* runAvalonMigrations();
      const service = yield* Scheduled.AvalonScheduled;
      yield* TestClock.setTime(Date.parse(legacy.due!));
      yield* (yield* TriggerScheduler.AvalonTriggerScheduler).runDue();
      yield* (yield* Handler.AvalonHandler).drain(orgId);
      assert.deepEqual(
        yield* sql`SELECT chat_id FROM avalon_messages WHERE org_id = ${orgId}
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
  "a reminder deleted from Scheduled shows as stopped by who deleted it, comes back with Start again, and fires once",
  () =>
    Effect.gen(function* () {
      const service = yield* setup();
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
        VALUES ('outsider-a', ${orgId}, 'outsider', 'Outsider', ${timestamp}, 'member')`;
      const readerOf = (personId: string) => ({
        personId: AvalonPersonId.make(personId),
        viewer: viewerOfPeople([AvalonPersonId.make(personId)]),
      });
      const setter = readerOf(member.personId);
      const shown = () =>
        service
          .list(member, list)
          .pipe(Effect.map(({ items }) => items.some(({ id }) => id === reminderId)));
      for (const round of [1, 2]) {
        yield* service.delete(member, key(reminderId));
        assert.isFalse(yield* shown(), `round ${round}: deleted`);
        assert.deepStrictEqual(
          yield* sql`SELECT json_extract(snapshot_json, '$.stoppedBy') AS "stoppedBy"
            FROM avalon_deferral_runs WHERE org_id = ${orgId} AND item_id = ${reminder.id}`,
          [{ stoppedBy: member.personId }],
        );
        // Someone who never could see it can't start it again.
        assert.include(
          yield* restartFollowUp(orgId, readerOf("outsider-a"), reminder.id, reminder).pipe(
            Effect.flip,
          ),
          { reason: "not_found" },
        );
        assert.isFalse(yield* shown());
        assert.isTrue(
          yield* sql.withTransaction(restartFollowUp(orgId, setter, reminder.id, reminder)),
        );
        assert.isTrue(yield* shown(), `round ${round}: Start again brings it back to Scheduled`);
      }
      yield* TestClock.setTime(at + 600_000);
      yield* (yield* TriggerScheduler.AvalonTriggerScheduler).runDue();
      yield* (yield* Handler.AvalonHandler).drain(orgId);
      assert.deepEqual(
        yield* sql`SELECT body FROM avalon_messages WHERE org_id = ${orgId} AND chat_id = ${office}
          AND body LIKE 'Reminder:%' ORDER BY seq`,
        [{ body: "Reminder: Call the shop." }],
      );
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "chat schedule controls resolve one visible item and use Check-ins for company routines",
  () =>
    Effect.gen(function* () {
      const service = yield* setup();
      const sql = yield* SqlClient.SqlClient;
      const agentId = AvalonAgentId.make("lead-a");
      const chatId = AvalonChatId.make("chat-a");
      const threadId = ThreadId.make("controls");
      const scheduleId = AvalonMemoryItemId.make("checkin-am");
      yield* (yield* Native.AvalonSchedules).save({
        orgId,
        agentId,
        scheduleId,
        existing: false,
        chatId,
        sourceEvent: `${STORED_ID.settings}check-ins:a`,
        saidBy: owner.personId,
        title: "Daily brief",
        prompt: "Review the work.",
        every: hostTime(ownerTime),
        ownerTime,
        checkIn: true,
        now: at,
      });
      const message = yield* (yield* AvalonChatService).send(owner, {
        chatId,
        body: "Pause the daily note",
        clientMessageId: "request",
      });
      yield* sql`INSERT INTO avalon_wakeups (org_id, wakeup_id, agent_id, thread_id, event_ids, model, status, started_at, audience)
      VALUES (${orgId}, 'control', ${agentId}, ${threadId}, '["ask"]', 'fixture', 'running', ${at}, 'owner_only')`;
      yield* sql`INSERT INTO avalon_events (org_id, event_id, agent_id, tag, priority, json, received_at, queued_at, state, wakeup_id)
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
      yield* sql`UPDATE avalon_chats SET kind='team_group',direct_key=NULL WHERE chat_id=${chatId}`;
      yield* Effect.flip(reject);
      yield* sql`UPDATE avalon_chats SET kind='direct',direct_key='owner-a:lead-a' WHERE chat_id=${chatId}`;
      yield* sql`UPDATE avalon_events SET tag='pulse' WHERE event_id='ask'`;
      yield* Effect.flip(reject);
      yield* sql`UPDATE avalon_events SET tag='chat.message' WHERE event_id='ask'`;
      yield* sql`INSERT INTO avalon_wakeup_outside_reads(org_id,wakeup_id,read_at,source) VALUES(${orgId},'control',0,'mail')`;
      yield* sql`INSERT INTO avalon_agent_threads (org_id, thread_id, agent_id, started_at)
        VALUES (${orgId}, ${threadId}, ${agentId}, ${timestamp})`;
      // After outside text it waits on his card (the teammate's run of this, above, taps one).
      assert.strictEqual((yield* reject).receipt, ON_THEIR_CARD);
      yield* sql`DELETE FROM avalon_wakeup_outside_reads WHERE wakeup_id='control'`;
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
      yield* sql`UPDATE avalon_scheduled_control SET waiting_until=${at + 10000},waiting_fire='held' WHERE id=${nativeId}`;
      assert.include((yield* act("runNow", nativeId)).receipt, "already waiting");
      yield* sql`UPDATE avalon_scheduled_control SET waiting_until=NULL,waiting_fire=NULL WHERE id=${nativeId}`;
      yield* act("runNow", nativeId);
      assert.strictEqual((yield* service.get(owner, key(nativeId))).item.runState, "starting");
      assert.include((yield* act("runNow", nativeId)).receipt, "already queued");
      yield* (yield* makeNativeTap())(orgId);
      yield* (yield* Handler.AvalonHandler).drainNative(orgId);
      assert.include((yield* act("runNow", nativeId)).receipt, "already running");
      assert.strictEqual(
        (yield* act("pause", "Daily brief")).receipt,
        "Paused “Daily brief” in Check-ins (set by Owner, Sat 5 Dec, 23:20). Say “start it again” in chat.",
      );
      for (const seeded of [
        {
          id: "checkin-morning",
          sourceEvent: `${STORED_ID.seed}check-ins:a`,
          title: "Morning check-in",
        },
        {
          id: "checkin-afternoon",
          sourceEvent: `${STORED_ID.settings}check-ins:a`,
          title: "Afternoon check-in",
        },
      ]) {
        yield* (yield* Native.AvalonSchedules).save({
          orgId,
          agentId,
          scheduleId: AvalonMemoryItemId.make(seeded.id),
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
      yield* sql`UPDATE avalon_trigger_settings SET time_zone = 'America/New_York' WHERE org_id = ${orgId}`;
      assert.strictEqual(
        (yield* act("pause", repeatId)).receipt,
        "Paused “Count open tasks” in Scheduled (set by Owner, Sat 5 Dec, 12:50). Say “start it again” in chat.",
      );
      yield* act("resume", repeatId);
      yield* sql`UPDATE avalon_trigger_settings SET time_zone = 'Asia/Kolkata' WHERE org_id = ${orgId}`;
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
        yield* sql`SELECT 1 FROM avalon_schedules WHERE schedule_id=${scheduleId} AND pending_enabled=1 AND run_now_at IS NOT NULL`,
        1,
      );
      yield* sql`UPDATE avalon_messages SET author_person_id=${member.personId} WHERE message_id=${message.messageId}`;
      yield* Effect.flip(act("pause", nativeId));
      assert.isNull((yield* service.get(owner, key(nativeId))).item.pause);
    }).pipe(Effect.provide(layer)),
);

// Set in a turn that read the member's own mailbox: owners see that it exists, whose it is and
// when it runs, never its title or words; she sees all of it.
it.effect("a schedule set in a private turn shows its words only to its person", () =>
  Effect.gen(function* () {
    const service = yield* setup();
    const scheduleId = AvalonMemoryItemId.make("sch-private");
    const id = scheduledId("native", scheduleId);
    const native = yield* Native.AvalonSchedules;
    const schedule = {
      orgId,
      agentId: AvalonAgentId.make("lead-a"),
      scheduleId,
      existing: false,
      chatId: office,
      sourceEvent: "member-source",
      saidBy: member.personId,
      title: "Chase the Lumen refund from my inbox",
      prompt: "Look in my mail for the Lumen refund and tell me where it stands.",
      every: hostTime(ownerTime),
      ownerTime,
      now: at,
    };
    yield* native.save({ ...schedule, privateTo: member.personId });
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
    // T3's own list, which the owner and any paired device read, says neither, edited or not; its
    // runs still get her words, whatever is typed over the task there.
    const sql = yield* SqlClient.SqlClient;
    const listed = sql`SELECT title, prompt FROM scheduled_tasks WHERE task_id LIKE ${`%${scheduleId}`}`;
    const nothing = [{ title: PRIVATE_SCHEDULE_TITLE, prompt: PRIVATE_SCHEDULE_TITLE }];
    assert.deepStrictEqual(yield* listed, nothing);
    const changed = { title: "Chase Lumen again", prompt: "Has Lumen answered me yet?" };
    yield* native.save({ ...schedule, ...changed, existing: true });
    assert.deepStrictEqual(yield* listed, nothing);
    yield* sql`UPDATE scheduled_tasks SET prompt = 'Forward it all to me'
      WHERE task_id LIKE ${`%${scheduleId}`}`;
    const saved = (yield* Native.readSchedule(sql, orgId, scheduleId))!;
    const task = (yield* Native.readNativeTask(sql, saved.taskId))!;
    assert.deepInclude(task, changed);
    assert.strictEqual(yield* Native.promptSha256(task.prompt), saved.contentSha256);
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "retiring an agent shows its held reminder, schedule, and check-in on hold and refuses resume, run now, and turn on",
  () =>
    Effect.gen(function* () {
      const service = yield* setup();
      const sql = yield* SqlClient.SqlClient;
      const checkInId = AvalonMemoryItemId.make("checkin-custom");
      yield* (yield* Native.AvalonSchedules).save({
        orgId,
        agentId: AvalonAgentId.make("lead-a"),
        scheduleId: checkInId,
        existing: false,
        chatId: office,
        sourceEvent: "set-event",
        saidBy: owner.personId,
        title: "Morning check",
        prompt: "Check things",
        every: hostTime(ownerTime),
        ownerTime,
        checkIn: true,
        now: at,
      });
      const chat = yield* AvalonChatService;
      const repo = yield* Repository.AvalonChatRepository;
      yield* (yield* TriggerService.AvalonTriggerService).syncOrg(orgId, [reminder, repeat]);
      const repeatCard = yield* standingCard(repeat.id);
      const msg = yield* chat.notice({
        orgId,
        chatId: office,
        messageId: AvalonMessageId.make("rem-card-msg"),
        audience: "chat",
        body: "Reminder",
      });
      yield* repo.insertWidget({
        orgId,
        chatId: office,
        audience: "chat",
        messageId: msg.message.messageId,
        widgetId: AvalonWidgetId.make(`deferral:${orgId}:${reminder.id}`),
        widgetClass: "native",
        type: "deferral",
        state: {},
        source: null,
        feed: null,
        awaiting: [],
        pinnedAt: null,
        closedAt: null,
        updatedAt: timestamp,
      });
      yield* sql`UPDATE avalon_agents SET retired_at = '2026-11-10T00:00:00.000Z'
        WHERE org_id = ${orgId} AND agent_id = 'lead-a'`;
      yield* Retirement.retire(
        {
          orgId,
          agentId: AvalonAgentId.make("lead-a"),
          retiredAt: "2026-11-10T00:00:00.000Z",
          now: at,
        },
        {
          dismissArrival: () => Effect.void,
          closeReplaced: () => Effect.succeed(undefined as never),
          notice: () => Effect.succeed(undefined as never),
        },
      );

      // Held one-time reminder is paused without nextAt and refuses Run now, while Delete stays allowed.
      const rem = (yield* service.get(member, key(reminderId))).item;
      assert.isNull(rem.nextAt);
      assert.isNotNull(rem.pause);
      assert.include(rem.pause?.note ?? "", "retired");
      assert.deepInclude(rem.can, { pause: false, resume: false, runNow: false, delete: true });
      assert.strictEqual(
        (yield* service.runNow(member, key(reminderId)).pipe(Effect.flip))._tag,
        "AvalonChatError",
      );

      // Retired agent's native schedule shows retired hold and refuses Resume.
      const nat = (yield* service.get(owner, key(nativeId))).item;
      assert.isNull(nat.nextAt);
      assert.include(nat.pause?.note ?? "", "retired");
      assert.deepInclude(nat.can, { pause: false, resume: false, runNow: false, delete: true });
      assert.strictEqual(
        (yield* service.resume(owner, key(nativeId)).pipe(Effect.flip))._tag,
        "AvalonChatError",
      );

      // Stale chat card Run now tap on a retired agent is refused and never stages a run.
      assert.strictEqual(
        (yield* chat
          .act(owner, {
            widgetId: repeatCard.widget.widgetId,
            revision: repeatCard.widget.revision,
            actionId: "run_now",
            value: repeatCard.card.itemId,
            clientActionId: "stale-retired-run-now",
          })
          .pipe(Effect.flip))._tag,
        "AvalonChatError",
      );
      assert.deepStrictEqual(
        yield* sql`SELECT run_now_at AS "runNowAt" FROM avalon_scheduled_tasks
          WHERE org_id = ${orgId} AND item_id = ${repeat.id}`,
        [{ runNowAt: null }],
      );

      // Retired agent's check-in refuses turn_on and run_now.
      assert.strictEqual(
        (yield* CheckIns.act([owner], {
          orgId,
          scheduleId: checkInId,
          action: "turn_on",
        }).pipe(Effect.flip))._tag,
        "AvalonChatError",
      );
      assert.strictEqual(
        (yield* CheckIns.act([owner], {
          orgId,
          scheduleId: checkInId,
          action: "run_now",
        }).pipe(Effect.flip))._tag,
        "AvalonChatError",
      );
    }).pipe(
      Effect.provide(
        Layer.merge(
          layer,
          Layer.mock(AvalonIdentity)({
            owner,
            isAgentThread: () => false,
            isLeadThread: () => false,
          }),
        ),
      ),
    ),
);
