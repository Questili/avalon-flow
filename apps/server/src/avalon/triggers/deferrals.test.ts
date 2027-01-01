import { allTold } from "../bell/bell.testkit.ts";
import * as AvalonWhy from "../agentReasons/AvalonWhy.ts";
import * as Handler from "../handler/AvalonHandler.ts";
import { AvalonDeferralSweep } from "../handler/kinds/deferral.ts";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import {
  AvalonAgentId,
  AvalonChatId,
  AvalonMemberId,
  AvalonPersonId,
  AvalonWakeupId,
  type AvalonWidget,
  AvalonWidgetId,
} from "@t3tools/contracts/avalonChat";
import {
  AvalonDeferralCard,
  AvalonEvent,
  AvalonEventId,
  AvalonMemoryItemId,
  avalonReminderWidgetId,
  AVALON_ASKER_ONLY_REFUSAL,
  type MemoryItemHead,
} from "@t3tools/contracts/avalonLead";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as References from "effect/References";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import * as Sqlite from "../../persistence/Sqlite.ts";
import * as Scheduler from "../../scheduling/Scheduler.ts";
import * as Vcs from "../../vcs/VcsProcess.ts";
import * as Chat from "../chat/AvalonChatService.ts";
import { KEPT_OUTCOMES, runClearInTransaction } from "../chat/clearAllChats.ts";
import * as Hub from "../chat/AvalonChatHub.ts";
import * as Repository from "../chat/AvalonChatRepository.ts";
import { iso } from "../dayText.ts";
import { ADDRESS_IN_TITLE, outsideSource, snapshotSource } from "../lead/OutsideContent.ts";
import * as Budget from "../lead/AvalonBudget.ts";
import * as Queue from "../lead/AvalonEventQueue.ts";
import * as LeadDelivery from "../lead/LeadDelivery.ts";
import { effectiveAudience } from "../lead/Audience.ts";
import { settleCards } from "../lead/ChatSharing.ts";
import { leadWakeup } from "../lead/LeadDelivery.testkit.ts";
import { toolAdmitted } from "../lead/SharedTools.ts";
import { memoryLayer } from "../lead/layer.ts";
import * as AvalonPulse from "../pulse/AvalonPulse.ts";
import { addJob, finishJob, publishJobs } from "../spaceEngine/waits/jobs.testkit.ts";
import { fixtureItem } from "../memory/__fixtures__/items.ts";
import { fakeRepository } from "../memory/__fixtures__/repository.ts";
import * as Memory from "../memory/Memory.ts";
import * as MemoryCache from "../memory/MemoryCache.ts";
import * as MemoryConfig from "../memory/MemoryConfig.ts";
import * as Writer from "../memory/MemoryWriter.ts";
import * as Scan from "../memory/secretScan.ts";
import { scheduleRows, scheduledId } from "../scheduled/rows.ts";
import { readRuns } from "../scheduled/runs.ts";
import * as Scheduled from "../scheduled/AvalonScheduled.ts";
import * as Native from "./avalonSchedules.ts";
import { nativeScheduler } from "./avalonSchedules.testkit.ts";
import * as DeferralFlow from "./deferralFlow.ts";
import * as Deferrals from "./deferrals.ts";
import * as TriggerScheduler from "./AvalonTriggerScheduler.ts";
import * as TriggerService from "./AvalonTriggerService.ts";
import * as Watchdogs from "./watchdogs.ts";
import { scheduledTaskTriggerId } from "../widgets/scheduledTaskCard.ts";
import { addLead, fixture, item, orgId, otherOrg, seed } from "./routines.testkit.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import { withFixtureClock } from "../fixtureClock.testkit.ts";

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const decodeEvent = Schema.decodeSync(AvalonEvent);
const decodeCard = Schema.decodeSync(Schema.fromJsonString(AvalonDeferralCard));
const issue = "https://github.com/acme/api/issues/12";
const makeDeferral = (id: string, overrides: Partial<MemoryItemHead> = {}) =>
  item(id, {
    kind: "deferral",
    path: `deferrals/${id}.md`,
    due: "2026-11-13T09:00+05:30",
    on_due: "start",
    chat: AvalonChatId.make("chat-a"),
    links: [],
    ...overrides,
  });
const deferral = makeDeferral("def-1");
const widgetFor = (itemId: string) => AvalonWidgetId.make(`deferral:${orgId}:${itemId}`);
const widgetId = widgetFor("def-1");
const startsAt = Date.parse("2026-11-09T09:00:00.000Z");
const dueAt = Date.parse("2026-11-13T03:30:00.000Z");
const headsUpAt = dueAt - 30 * 60_000;

// As the lead runtime does: a card's decision tap reads its committed item through memory.
const attachItems = Layer.effectDiscard(
  Effect.gen(function* () {
    const memory = yield* Memory.Memory;
    yield* (yield* Chat.AvalonChatService).attachDeferralItems((orgId, itemId) =>
      memory
        .readItemQuietly(orgId, itemId, "triggers")
        .pipe(Effect.asSome, Effect.catchTags({ MemoryNotFound: () => Effect.succeedNone })),
    );
  }),
);

const sqlite = makeMigratedSqliteLayer();
const layerFor = <E = never>(
  items: ReadonlyArray<MemoryItemHead>,
  options: Parameters<typeof fixture<E>>[1] = {},
) =>
  Layer.mergeAll(Handler.layer, attachItems).pipe(
    Layer.provideMerge(DeferralFlow.layer),
    Layer.provideMerge(TriggerService.layer),
    Layer.provideMerge(LeadDelivery.layer),
    Layer.provideMerge(Budget.layer.pipe(Layer.provide(MemoryCache.layer))),
    Layer.provideMerge(fixture(items, { sqlite, ...options })),
    withFixtureClock(startsAt),
  );

const setup = Effect.fn("test.deferralFlowSetup")(function* (level = "L2") {
  yield* seed();
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO avalon_trigger_settings VALUES (${orgId}, 'Asia/Kolkata', '08:30', '18:30', '03:00', 0, 1, '09:00', '{"from":"21:00","to":"08:00"}')`;
  yield* sql`UPDATE avalon_leads SET level = ${level} WHERE org_id = ${orgId}`;
});

const tick = Effect.fn("test.deferralTick")(function* (at: number) {
  yield* TestClock.setTime(at);
  yield* (yield* TriggerScheduler.AvalonTriggerScheduler).runDue();
  yield* (yield* Handler.AvalonHandler).drain(orgId);
  yield* (yield* AvalonDeferralSweep).sweep(orgId);
});

const runOf = Effect.fn("test.deferralRun")(function* (itemId: string) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ state: string; dueAt: number }>`SELECT state, due_at AS "dueAt"
    FROM avalon_deferral_runs WHERE org_id = ${orgId} AND item_id = ${itemId} ORDER BY item_id`;
  return row;
});

const cardOf = Effect.fn("test.deferralCard")(function* (itemId: string) {
  const repo = yield* Repository.AvalonChatRepository;
  const widget = Option.getOrThrow(yield* repo.getWidget({ orgId, widgetId: widgetFor(itemId) }));
  return { ...decodeCard(encodeJson(widget.state)), revision: widget.revision };
});

const starts = Effect.fn("test.deferralStarts")(function* () {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<{ dedupeKey: string; json: string }>`SELECT dedupe_key AS "dedupeKey", json
    FROM avalon_events WHERE org_id = ${orgId} AND tag = 'deferral.due'
      AND json_extract(json, '$.subject.type') = 'deferral' ORDER BY event_id`;
});

/** Reminders handed to the lead to write, by item. */
const handedReminders = Effect.fn("test.deferralReminders")(function* () {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<{ itemId: string; lateByMs: number }>`SELECT
      json_extract(json, '$.subject.itemId') AS "itemId", json_extract(json, '$.lateByMs') AS "lateByMs"
    FROM avalon_events WHERE org_id = ${orgId} AND tag = 'deferral.due'
      AND json_extract(json, '$.subject.type') = 'reminder' ORDER BY received_at, event_id`;
});
// An agent's own follow-up wakes its agent at due rather than becoming a person's reminder.
const agentWakes = Effect.fn("test.deferralAgentWakes")(function* () {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<{ itemId: string; lateByMs: number }>`SELECT
      json_extract(json, '$.subject.itemId') AS "itemId", json_extract(json, '$.lateByMs') AS "lateByMs"
    FROM avalon_events WHERE org_id = ${orgId} AND tag = 'deferral.due'
      AND json_extract(json, '$.subject.type') = 'deferral' ORDER BY received_at, event_id`;
});

const pendingFires = Effect.fn("test.deferralPending")(function* () {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<{ fireId: string }>`SELECT fire_id AS "fireId" FROM avalon_trigger_inbox
    WHERE org_id = ${orgId} AND consumed_at IS NULL ORDER BY fire_id`;
});

/** A person's tap on the item's card, through the chat's own act. */
const tap = Effect.fn("test.deferralTap")(function* (
  actionId: string,
  personId = `owner-${orgId}`,
  itemId = "def-1",
  target: AvalonWidgetId = widgetFor(itemId),
) {
  const repo = yield* Repository.AvalonChatRepository;
  const chat = yield* Chat.AvalonChatService;
  const revision = Option.match(yield* repo.getWidget({ orgId, widgetId: target }), {
    onNone: () => 1,
    onSome: (widget) => widget.revision,
  });
  return yield* chat
    .act(
      { _tag: "person", orgId, personId: AvalonPersonId.make(personId) },
      {
        widgetId: target,
        revision,
        actionId,
        value: itemId,
        clientActionId: `${actionId}-${personId}-${target}-${revision}`,
      },
    )
    .pipe(Effect.result);
});
const outcome = (result: Effect.Success<ReturnType<typeof tap>>) =>
  result._tag === "Success"
    ? "ok"
    : result.failure._tag === "AvalonChatError"
      ? result.failure.reason
      : result.failure._tag;

/** Another person in the company, in the owner's chat with the lead. */
const joinChat = Effect.fn("test.deferralJoin")(function* (
  personId: string,
  access: "co_owner" | "member",
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, access, created_at)
    VALUES (${personId}, ${orgId}, ${personId}, ${personId}, ${access}, 0)`;
  yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id,
      role, joined_at)
    VALUES (${`member-${personId}`}, ${orgId}, 'chat-a', 'person', ${personId}, 'member',
      '2026-11-07T00:00:00.000Z')`;
});

const nextMonday = Date.parse("2026-11-16T03:30:00.000Z");
const triggersOf = Effect.fn("test.deferralTriggers")(function* () {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<{ id: string; enabled: number; nextRunAt: number | null }>`SELECT
      trigger_id AS id, enabled, next_run_at AS "nextRunAt" FROM avalon_triggers
    WHERE org_id = ${orgId} ORDER BY trigger_id`;
});

const askDeferral = makeDeferral("def-1", { on_due: "ask" });
const bindNative = nativeScheduler(orgId, `lead-${orgId}`, { launches: [], sends: [] }, new Map());

it.effect("the confirm card offers Undo alone, and says Avalon will start it when due", () =>
  Effect.gen(function* () {
    yield* setup();
    yield* (yield* TriggerService.AvalonTriggerService).syncItem(deferral);
    const card = yield* cardOf("def-1");
    assert.deepStrictEqual(card.actions, ["undo"]);
    assert.equal(card.text, "Deferred to Fri, 13 Nov, 9:00 am. I'll start it then.");
    // What the card no longer offers reads as a card that changed, and changes nothing.
    for (const action of ["change", "remind", "start_now", "monday", "cancel"])
      assert.equal(outcome(yield* tap(action)), "widget_changed");
    assert.deepStrictEqual(yield* runOf("def-1"), { state: "armed", dueAt });
    assert.equal((yield* cardOf("def-1")).revision, card.revision);
  }).pipe(Effect.provide(layerFor([deferral]))),
);

it.effect("a due start runs once, even after replay, without touching another company", () => {
  const linked = makeDeferral("def-1", { links: [issue], said_by: "owner-a" });
  const foreign = makeDeferral("def-b", { orgId: otherOrg, chat: AvalonChatId.make("chat-b") });
  return Effect.gen(function* () {
    yield* setup();
    const sql = yield* SqlClient.SqlClient;
    const service = yield* TriggerService.AvalonTriggerService;
    yield* service.syncItem(linked);
    yield* service.syncItem(foreign);
    const foreignState = () =>
      Effect.all({
        runs: sql`SELECT state, due_at FROM avalon_deferral_runs WHERE org_id = ${otherOrg}
          ORDER BY item_id`,
        cards: sql`SELECT revision, state_json FROM avalon_widgets WHERE org_id = ${otherOrg}
          ORDER BY widget_id`,
      });
    const foreignBefore = yield* foreignState();

    yield* tick(headsUpAt);
    assert.equal((yield* runOf("def-1"))?.state, "armed");
    assert.isEmpty(yield* starts());

    yield* tick(dueAt);
    assert.equal((yield* runOf("def-1"))?.state, "started");
    const startedCard = yield* cardOf("def-1");
    assert.equal(startedCard.phase, "started");
    assert.equal(startedCard.closed, "started");
    assert.lengthOf(yield* starts(), 1);
    assert.isEmpty(yield* pendingFires());

    yield* sql`UPDATE avalon_trigger_inbox SET consumed_at = NULL WHERE org_id = ${orgId}`;
    yield* tick(dueAt + 5 * 60_000);
    assert.deepStrictEqual(yield* cardOf("def-1"), startedCard);
    assert.lengthOf(yield* starts(), 1);
    assert.isEmpty(yield* pendingFires());

    assert.deepStrictEqual(yield* readRuns(sql, orgId, scheduledId("once", linked.id), 5), [
      { at: DateTime.formatIso(DateTime.makeUnsafe(dueAt)), outcome: "posted" },
    ]);
    assert.deepStrictEqual(
      yield* sql`SELECT fire_id FROM avalon_scheduled_admissions
      WHERE org_id = ${orgId} ORDER BY fire_id`,
      [{ fire_id: `deferral:def-1:due:${dueAt}` }],
    );

    // Org a's ticks never touch org b's run, card or fires.
    assert.deepStrictEqual(yield* foreignState(), foreignBefore);
    const foreignFires = yield* sql`SELECT fire_id FROM avalon_trigger_inbox
      WHERE org_id = ${otherOrg} AND consumed_at IS NULL ORDER BY fire_id`;
    assert.lengthOf(foreignFires, 1);
  }).pipe(Effect.provide(layerFor([linked, foreign])));
});

it.effect(
  "a deferral asked for in a chat that can't start work asks, and the owner's [Start now] starts it",
  () => {
    const asked = makeDeferral("def-1", { source_event: AvalonEventId.make("asked") });
    return Effect.gen(function* () {
      yield* setup();
      const sql = yield* SqlClient.SqlClient;
      const lead = `lead-${orgId}`;
      // avalon_defer's source event came from a group whose cap is below L2.
      yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, last_seq, created_at)
        VALUES ('team', ${orgId}, 'team_group', 0, '1970-01-01T00:00:00.000Z')`;
      yield* sql`INSERT INTO avalon_chat_levels (org_id, agent_id, chat_id, level, level_since)
        VALUES (${orgId}, ${lead}, 'team', 'L1', 0)`;
      const event = {
        _tag: "chat.message",
        orgId,
        agentId: lead,
        eventId: "asked",
        receivedAt: "1970-01-01T00:00:00.000Z",
        dedupeKey: null,
        provenance: { _tag: "human", personId: `owner-${orgId}`, memberId: "member" },
        chatId: "team",
        messageId: "message",
      };
      yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, model, started_at, status, event_ids)
        VALUES ('set-turn', ${orgId}, ${lead}, 'model', 0, 'completed', '["asked"]')`;
      yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json, received_at, queued_at, state, wakeup_id)
        VALUES ('asked', ${orgId}, ${lead}, 'chat.message', 'P0', ${JSON.stringify(event)}, 0, 0, 'done', 'set-turn')`;
      yield* (yield* TriggerService.AvalonTriggerService).syncItem(asked);
      yield* tick(dueAt);
      assert.equal((yield* runOf("def-1"))?.state, "asked");
      assert.include((yield* cardOf("def-1")).text, "starting work isn't open to me here");
      assert.equal(outcome(yield* tap("start_now")), "ok");
      const [started, ...more] = yield* starts();
      assert.lengthOf(more, 0);
      // The turn that set it up: what the lead does now answers whoever asked there.
      assert.deepStrictEqual(JSON.parse(started!.json).askedIn, ["set-turn"]);
    }).pipe(Effect.provide(layerFor([asked])));
  },
);

// Each action on the asked card, for each person in the owner's chat with the lead.
it.effect.each([
  ["owner", "start_now", "ok", "started"],
  ["owner", "monday", "ok", "armed"],
  ["owner", "cancel", "ok", "undone"],
  ["co-owner", "start_now", "ok", "started"],
  ["co-owner", "monday", "ok", "armed"],
  ["co-owner", "cancel", "ok", "undone"],
  ["member", "start_now", "not_allowed", "asked"],
  ["member", "monday", "not_allowed", "asked"],
  ["member", "cancel", "not_allowed", "asked"],
] as const)("the asked card's %s taps %s: %s", ([role, action, expected, state]) =>
  Effect.gen(function* () {
    yield* setup();
    yield* (yield* TriggerService.AvalonTriggerService).syncItem(askDeferral);
    yield* tick(dueAt);
    const asked = yield* cardOf("def-1");
    assert.equal(asked.phase, "asked");
    assert.deepStrictEqual(asked.actions, ["start_now", "monday", "cancel"]);
    assert.equal(
      asked.text,
      "Due at 9:00 am. Tap Start now to start it, Monday to move it, or Cancel.",
    );
    if (role !== "owner") yield* joinChat(role, role === "co-owner" ? "co_owner" : "member");
    const person = role === "owner" ? `owner-${orgId}` : role;
    assert.equal(outcome(yield* tap(action, person)), expected);
    assert.equal((yield* runOf("def-1"))?.state, state);
    const [started, ...more] = yield* starts();
    assert.lengthOf(more, 0);
    if (state === "started") {
      assert.deepInclude(JSON.parse(started!.json).provenance, { _tag: "human", personId: person });
      assert.deepInclude(yield* cardOf("def-1"), {
        phase: "started",
        actions: [],
        closed: "started",
      });
    } else {
      assert.isUndefined(started);
      if (expected === "ok" && action === "cancel")
        assert.deepInclude(yield* cardOf("def-1"), { closed: "cancelled" });
    }
    // A tap Avalon finished itself wakes no one.
    const sql = yield* SqlClient.SqlClient;
    const woke = yield* sql`SELECT 1 FROM avalon_events WHERE org_id = ${orgId}
      AND tag = 'widget.action'`;
    assert.lengthOf(woke, 0);
  }).pipe(Effect.provide(layerFor([askDeferral]))),
);

// A lost answer's retry: the same tap again gets the first answer; a second tap is refused.
it.effect.each(["start_now", "monday", "cancel"] as const)(
  "an exact repeat of a committed %s answers as the first did; a double tap is refused",
  (action) =>
    Effect.gen(function* () {
      yield* setup();
      yield* (yield* TriggerService.AvalonTriggerService).syncItem(askDeferral);
      yield* tick(dueAt);
      const chat = yield* Chat.AvalonChatService;
      const drawn = yield* cardOf("def-1");
      const send = (clientActionId: string) =>
        chat
          .act(
            { _tag: "person", orgId, personId: AvalonPersonId.make(`owner-${orgId}`) },
            {
              widgetId,
              revision: drawn.revision,
              actionId: action,
              value: "def-1",
              clientActionId,
            },
          )
          .pipe(Effect.result);
      const first = yield* send("tap-1");
      assert.equal(outcome(first), "ok");
      const after = { run: yield* runOf("def-1"), card: yield* cardOf("def-1") };
      const again = yield* send("tap-1");
      assert.equal(
        again._tag === "Success" && again.success.messageId,
        first._tag === "Success" && first.success.messageId,
      );
      assert.equal(outcome(yield* send("tap-2")), "widget_changed");
      assert.deepStrictEqual({ run: yield* runOf("def-1"), card: yield* cardOf("def-1") }, after);
      assert.lengthOf(yield* starts(), action === "start_now" ? 1 : 0);
    }).pipe(Effect.provide(layerFor([askDeferral]))),
);

it.effect(
  "[Monday] moves the run until memory moves it and asks again then; [Cancel] holds the same way",
  () => {
    const cancelled = makeDeferral("def-2", { on_due: "ask" });
    const items = [askDeferral, cancelled];
    return Effect.gen(function* () {
      yield* setup();
      const service = yield* TriggerService.AvalonTriggerService;
      for (const entry of items) yield* service.syncItem(entry);
      yield* tick(dueAt);

      assert.equal(outcome(yield* tap("monday")), "ok");
      assert.deepStrictEqual(yield* runOf("def-1"), { state: "armed", dueAt: nextMonday });
      const moved = yield* cardOf("def-1");
      assert.isUndefined(moved.phase);
      assert.deepInclude(moved, {
        dueAt: DateTime.formatIso(DateTime.makeUnsafe(nextMonday)),
        actions: ["undo"],
        text: "Deferred to Mon, 16 Nov, 9:00 am. I'll ask you then.",
      });
      assert.equal(outcome(yield* tap("cancel", `owner-${orgId}`, "def-2")), "ok");
      assert.isNotNull(
        Option.getOrThrow(
          yield* (yield* Repository.AvalonChatRepository).getWidget({
            orgId,
            widgetId: widgetFor("def-2"),
          }),
        ).closedAt,
      );
      assert.deepStrictEqual(yield* triggersOf(), [
        { id: "deferral:def-1:due", enabled: 1, nextRunAt: nextMonday },
        { id: "deferral:def-2:due", enabled: 0, nextRunAt: null },
      ]);
      // Memory still holds Friday: the next syncs keep the move and the cancel.
      for (const entry of items) assert.equal(yield* service.syncItem(entry), "unchanged");
      yield* tick(dueAt + 60_000);
      assert.lengthOf(yield* starts(), 0);
      assert.equal((yield* runOf("def-2"))?.state, "undone");

      // Monday's due fire asks again, for Monday.
      yield* tick(nextMonday);
      const again = yield* cardOf("def-1");
      assert.equal(again.phase, "asked");
      assert.equal(again.dueAt, DateTime.formatIso(DateTime.makeUnsafe(nextMonday)));
      assert.equal(outcome(yield* tap("start_now")), "ok");
      const [started] = yield* starts();
      assert.equal(started?.dedupeKey, `deferral:def-1:due:${nextMonday}`);

      // Once memory moves it, memory's time arms again.
      const later = makeDeferral("def-1", { on_due: "ask", due: "2026-11-20T09:00+05:30" });
      assert.equal(yield* service.syncItem(later), "armed");
      assert.deepStrictEqual(yield* runOf("def-1"), {
        state: "armed",
        dueAt: Date.parse("2026-11-20T03:30:00.000Z"),
      });
    }).pipe(Effect.provide(layerFor(items)));
  },
);

it.effect.each([
  [
    false,
    "start",
    "Tap Monday to move it, or Cancel.",
    "I can't start it now: there is no active agent.",
  ],
  [true, "ask", "Tap Start now to start it, Monday to move it, or Cancel.", ""],
  [false, "ask", "Tap Monday to move it, or Cancel.", ""],
] as const)(
  "a decision card keeps its legacy text and sends a clock-free note: live=%s mode=%s",
  ([live, mode, taps, note]) => {
    const scheduled = makeDeferral("def-1", { on_due: mode });
    return Effect.gen(function* () {
      yield* setup();
      yield* (yield* TriggerService.AvalonTriggerService).syncItem(scheduled);
      if (!live) {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`UPDATE avalon_agents SET retired_at = 1 WHERE org_id = ${orgId}`;
      }
      yield* tick(dueAt);
      assert.deepInclude(yield* cardOf("def-1"), {
        text: `Due at 9:00 am. ${taps} ${note}`.trim(),
        note,
      });
    }).pipe(Effect.provide(layerFor([scheduled])));
  },
);

// Naming who asked gives no one a tap: a work card is the owner's and co-owners' alone, even for
// the teammate it names (`chatOwnAsker`).
it.effect.each([
  ["start", "zoya", "undo"],
  ["start", "sam", "undo"],
  ["chase", "zoya", "undo"],
  ["chase", "sam", "undo"],
  ["ask", "zoya", "start_now"],
  ["ask", "zoya", "monday"],
  ["ask", "zoya", "cancel"],
  ["ask", "sam", "cancel"],
] as const)("Zoya's %s card in Rhea's chat refuses %s's %s", ([mode, tapper, action]) => {
  const zoyas = makeDeferral("def-1", { on_due: mode, said_by: "zoya" });
  return Effect.gen(function* () {
    yield* setup();
    const sql = yield* SqlClient.SqlClient;
    yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, access, created_at)
      VALUES ('zoya', ${orgId}, 'zoya', 'zoya', 'member', 0)`;
    yield* (yield* TriggerService.AvalonTriggerService).syncItem(zoyas);
    if (mode === "ask") yield* tick(dueAt);
    // As the asked card's table does: teammates beside the card, once it is drawn.
    yield* sql`DELETE FROM avalon_people WHERE person_id = 'zoya'`;
    yield* joinChat("zoya", "member");
    yield* joinChat("sam", "member");
    const card = yield* cardOf("def-1");
    assert.deepInclude(card, { askedBy: { personId: AvalonPersonId.make("zoya"), name: "zoya" } });
    assert.include(card.actions ?? [], action);
    // What a teammate set still asks the owner, and Home reads for each of them.
    const repo = yield* Repository.AvalonChatRepository;
    assert.lengthOf(yield* repo.listOpenWaiting(ownerCaller), mode === "ask" ? 1 : 0);
    const mate = { orgId, personId: AvalonPersonId.make(tapper) };
    assert.isEmpty(yield* repo.listOpenWaiting(mate));
    const before = yield* runOf("def-1");
    const refused = yield* tap(action, tapper);
    assert.equal(outcome(refused), "not_allowed");
    assert.notInclude(JSON.stringify(refused), AVALON_ASKER_ONLY_REFUSAL);
    assert.deepStrictEqual(yield* runOf("def-1"), before);
  }).pipe(Effect.provide(layerFor([zoyas])));
});

// Memory closes the card with how it ended, and names nothing it can't tell from the item.
it.effect.each([
  ["done", { status: "done" }, "done"],
  ["cancelled", { status: "cancelled" }, "cancelled"],
  ["invalidated alone", { invalid_at: "2026-11-12T00:00:00Z" }, undefined],
  ["superseded alone", { superseded_by: AvalonMemoryItemId.make("def-2") }, undefined],
  ["superseded status", { status: "superseded" }, undefined],
  ["no longer armable", { due: null }, undefined],
  ["gone from memory", undefined, undefined],
] as const)("a memory change closes the card: %s", ([, head, closed]) =>
  Effect.gen(function* () {
    yield* setup();
    const service = yield* TriggerService.AvalonTriggerService;
    yield* service.syncItem(askDeferral);
    yield* tick(dueAt);
    assert.equal((yield* cardOf("def-1")).phase, "asked");
    yield* service.syncOrg(
      orgId,
      head === undefined ? [] : [makeDeferral("def-1", { on_due: "ask", ...head })],
    );
    const repo = yield* Repository.AvalonChatRepository;
    const widget = Option.getOrThrow(yield* repo.getWidget({ orgId, widgetId }));
    assert.isNotNull(widget.closedAt);
    if (closed === undefined) assert.notProperty(widget.state, "closed");
    else assert.deepInclude(widget.state, { closed });
    assert.notInclude(JSON.stringify(widget.state), '"closed":null');
  }).pipe(Effect.provide(layerFor([deferral]))),
);

// `askText` as the base wrote it, byte for byte: older apps still read `text`.
const baseAskText = (input: Parameters<typeof Deferrals.askCopy>[0]) => {
  const taps = input.startable
    ? "Tap Start now to start it, Monday to move it, or Cancel."
    : "Tap Monday to move it, or Cancel.";
  const reason =
    input.why.length === 0
      ? ""
      : input.startable
        ? ` I won't start it on my own: ${input.why.join("; ")}.`
        : ` I can't start it now: ${input.why.join("; ")}.`;
  return `Due at ${Deferrals.ownerTime(input.dueAt, input.now, input.clock)}. ${taps}${reason}${Deferrals.lateNote(input.dueAt, input.now, input.clock)}`;
};
it.effect(
  "a decision card's text is the base's for every variant, and its note only drops the times",
  () =>
    Effect.sync(() => {
      const clock = { zone: "Asia/Kolkata", locale: "en-IN" };
      for (const startable of [true, false])
        for (const why of [
          [],
          ["Avalon Flow asks before every start for now"],
          ["acme/api#12 is closed", "it's more than 30 minutes late"],
        ])
          for (const lateBy of [
            0,
            10 * 60_000,
            10 * 60_000 + 1,
            3 * 60 * 60_000,
            2 * 24 * 60 * 60_000,
          ]) {
            const input = { dueAt, now: dueAt + lateBy, clock, startable, why };
            const copy = Deferrals.askCopy(input);
            const label = JSON.stringify({ startable, why, lateBy });
            assert.strictEqual(copy.text, baseAskText(input), label);
            const late = Deferrals.lateNote(dueAt, input.now, clock);
            assert.isTrue(copy.text.endsWith(`${copy.note}${late}`), label);
            assert.notInclude(copy.note, Deferrals.ownerTime(dueAt, input.now, clock), label);
            if (late === "") assert.notProperty(copy, "lateSince", label);
            else
              assert.strictEqual(
                copy.lateSince,
                DateTime.formatIso(DateTime.makeUnsafe(dueAt)),
                label,
              );
          }
    }),
);

it.effect("a card in Rhea's chat names Meera when Meera asked", () => {
  const meera = makeDeferral("def-2", { said_by: "meera" });
  return Effect.gen(function* () {
    yield* setup();
    yield* joinChat("meera", "co_owner");
    const sql = yield* SqlClient.SqlClient;
    yield* sql`UPDATE avalon_people SET display_name = 'Meera' WHERE person_id = 'meera'`;
    const service = yield* TriggerService.AvalonTriggerService;
    yield* service.syncItem(deferral);
    yield* service.syncItem(meera);
    const check = Effect.fn("test.deferralAsker")(function* () {
      assert.isUndefined((yield* cardOf("def-1")).askedBy);
      assert.deepInclude(yield* cardOf("def-2"), {
        askedBy: { personId: AvalonPersonId.make("meera"), name: "Meera" },
      });
    });
    yield* check();
    yield* tick(dueAt);
    yield* check();
  }).pipe(Effect.provide(layerFor([deferral, meera])));
});

const DECIDE = ["start_now", "monday", "cancel"];
const refusalOf = (result: Effect.Success<ReturnType<typeof tap>>) =>
  result._tag === "Failure" && result.failure._tag === "AvalonChatError"
    ? result.failure.message
    : undefined;
/** Turns a section off in the company's shell. */
const sectionOff = Effect.fn("test.deferralSectionOff")(function* (section: string) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO avalon_company_shell (org_id, shell_json, rev, set_by, set_at)
    VALUES (${orgId}, ${JSON.stringify([{ id: section, on: false }])}, 1, ${`owner-${orgId}`}, 0)`;
});

it.effect(
  "a tap on a card drawn before its work changed is refused, and the card is drawn again",
  () => {
    const items = [askDeferral];
    return Effect.gen(function* () {
      yield* setup();
      yield* (yield* TriggerService.AvalonTriggerService).syncItem(askDeferral);
      yield* tick(dueAt);
      const drawn = yield* cardOf("def-1");
      // Edited in memory with the same due and mode: different work.
      items[0] = makeDeferral("def-1", {
        on_due: "ask",
        title: "Rewrite the importer",
        what: "Something else",
      });
      assert.equal(outcome(yield* tap("start_now")), "widget_changed");
      const redrawn = yield* cardOf("def-1");
      assert.isAbove(redrawn.revision, drawn.revision);
      assert.deepInclude(redrawn, {
        phase: "asked",
        title: "Rewrite the importer",
        actions: DECIDE,
      });
      assert.include(redrawn.text, "it changed since you were asked");
      assert.lengthOf(yield* starts(), 0);
      assert.equal((yield* runOf("def-1"))?.state, "asked");
      // The card as drawn now starts the work as it is now.
      assert.equal(outcome(yield* tap("start_now")), "ok");
      assert.lengthOf(yield* starts(), 1);
    }).pipe(Effect.provide(layerFor(items)));
  },
);

it.effect.each([
  [{ status: "cancelled" }, "cancelled"],
  [{ status: "done" }, "done"],
  [{ invalid_at: "2026-11-12T00:00:00Z" }, undefined],
  [{ superseded_by: AvalonMemoryItemId.make("def-2") }, undefined],
] as const)("a tap on an item closed in memory is refused: %j", ([head, closed]) => {
  const items = [askDeferral];
  return Effect.gen(function* () {
    yield* setup();
    yield* (yield* TriggerService.AvalonTriggerService).syncItem(askDeferral);
    yield* tick(dueAt);
    items[0] = makeDeferral("def-1", { on_due: "ask", ...head });
    assert.equal(outcome(yield* tap("monday")), "widget_changed");
    const repo = yield* Repository.AvalonChatRepository;
    const widget = Option.getOrThrow(yield* repo.getWidget({ orgId, widgetId }));
    assert.isNotNull(widget.closedAt);
    if (closed === undefined) assert.notProperty(widget.state, "closed");
    else assert.deepInclude(widget.state, { closed });
    assert.deepStrictEqual(yield* runOf("def-1"), { state: "asked", dueAt });
    assert.lengthOf(yield* starts(), 0);
  }).pipe(Effect.provide(layerFor(items)));
});

it.effect("a paused agent is not started: refused at the tap, and held at the claim", () =>
  Effect.gen(function* () {
    yield* setup();
    yield* (yield* TriggerService.AvalonTriggerService).syncItem(askDeferral);
    yield* tick(dueAt);
    assert.equal((yield* cardOf("def-1")).agent, "Lead");
    const sql = yield* SqlClient.SqlClient;
    const pause = (at: number | null) =>
      sql`UPDATE avalon_agents SET paused_at = ${at} WHERE org_id = ${orgId} AND agent_id = ${`lead-${orgId}`}`;
    yield* pause(1);
    const paused = yield* tap("start_now");
    assert.equal(outcome(paused), "invalid_state");
    assert.equal(refusalOf(paused), "Lead is paused. Resume it, then start this.");
    assert.equal((yield* runOf("def-1"))?.state, "asked");
    assert.lengthOf(yield* starts(), 0);

    yield* pause(null);
    assert.equal(outcome(yield* tap("start_now")), "ok");
    assert.deepInclude(yield* cardOf("def-1"), { text: "Asked Lead to start it.", agent: "Lead" });
    // Paused between the tap and its turn: nothing is claimed until it is resumed.
    yield* pause(2);
    const queue = yield* Queue.AvalonEventQueue;
    const claim = yield* Effect.scoped(
      queue.claim({
        orgId,
        agentId: AvalonAgentId.make(`lead-${orgId}`),
        wakeupId: AvalonWakeupId.make("wake-paused"),
        model: "fixture",
      }),
    ).pipe(Effect.forkChild);
    yield* TestClock.adjust("10 minutes");
    assert.isUndefined(claim.pollUnsafe());
    const [queued] = yield* sql<{ state: string }>`SELECT state FROM avalon_events
      WHERE org_id = ${orgId} AND tag = 'deferral.due' ORDER BY event_id`;
    assert.equal(queued?.state, "queued");
    yield* Fiber.interrupt(claim);
  }).pipe(Effect.provide(layerFor([askDeferral]))),
);

// A card the earlier build drew: no taps listed, no source kept with its run.
it.effect.each(["start_now", "monday", "cancel"] as const)(
  "an asked card from before taps were bound is drawn again at start-up, then takes %s",
  (action) =>
    Effect.gen(function* () {
      yield* setup();
      yield* (yield* TriggerService.AvalonTriggerService).syncItem(askDeferral);
      yield* tick(dueAt);
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE avalon_deferral_runs SET snapshot_json =
          json_remove(snapshot_json, '$.drawn', '$.source')
        WHERE org_id = ${orgId} AND item_id = 'def-1'`;
      yield* sql`UPDATE avalon_widgets SET state_json =
          json_remove(state_json, '$.actions', '$.agent'), revision = revision + 1
        WHERE org_id = ${orgId} AND widget_id = ${widgetId}`;
      const old = yield* cardOf("def-1");
      assert.isUndefined(old.actions);
      assert.equal(outcome(yield* tap(action)), "widget_changed");
      // The deferral tick draws it again from its committed item.
      yield* tick(dueAt + 60_000);
      const redrawn = yield* cardOf("def-1");
      assert.isAbove(redrawn.revision, old.revision);
      assert.deepInclude(redrawn, { phase: "asked", actions: DECIDE, agent: "Lead" });
      // The old revision gains nothing.
      const chat = yield* Chat.AvalonChatService;
      const stale = yield* chat
        .act(
          { _tag: "person", orgId, personId: AvalonPersonId.make(`owner-${orgId}`) },
          {
            widgetId,
            revision: old.revision,
            actionId: action,
            value: "def-1",
            clientActionId: "old",
          },
        )
        .pipe(Effect.result);
      assert.equal(outcome(stale), "widget_changed");
      assert.equal(outcome(yield* tap(action)), "ok");
      assert.equal(
        (yield* runOf("def-1"))?.state,
        action === "start_now" ? "started" : action === "monday" ? "armed" : "undone",
      );
    }).pipe(Effect.provide(layerFor([askDeferral]))),
);

it.effect("a card with no agent to start it lists Monday and Cancel, and says so", () =>
  Effect.gen(function* () {
    yield* setup();
    yield* (yield* TriggerService.AvalonTriggerService).syncItem(deferral);
    const sql = yield* SqlClient.SqlClient;
    yield* sql`UPDATE avalon_agents SET retired_at = 1 WHERE org_id = ${orgId}`;
    yield* tick(dueAt);
    const asked = yield* cardOf("def-1");
    assert.deepStrictEqual(asked.actions, ["monday", "cancel"]);
    assert.include(asked.text, "Tap Monday to move it, or Cancel. I can't start it now:");
    assert.include(asked.text, "there is no active agent");
    assert.equal(outcome(yield* tap("start_now")), "widget_changed");
  }).pipe(Effect.provide(layerFor([deferral]))),
);

it.effect("a retired agent's card starts with a live fallback, and refuses without one", () =>
  Effect.gen(function* () {
    yield* setup();
    yield* (yield* TriggerService.AvalonTriggerService).syncItem(askDeferral);
    yield* tick(dueAt);
    const sql = yield* SqlClient.SqlClient;
    yield* sql`UPDATE avalon_agents SET retired_at = 1 WHERE org_id = ${orgId}
      AND agent_id = ${`lead-${orgId}`}`;
    assert.equal(outcome(yield* tap("start_now")), "invalid_state");
    assert.equal((yield* runOf("def-1"))?.state, "asked");
    yield* addLead(orgId, "lead-fallback", "engineering", "2026-11-07T00:00:00.000Z");
    assert.equal(outcome(yield* tap("start_now")), "ok");
    const [started] = yield* starts();
    assert.equal(JSON.parse(started!.json).agentId, "lead-fallback");
  }).pipe(Effect.provide(layerFor([askDeferral]))),
);

it.effect("taps that aren't this card's are refused and change nothing", () => {
  const foreign = makeDeferral("def-b", {
    on_due: "ask",
    orgId: otherOrg,
    chat: AvalonChatId.make("chat-b"),
  });
  return Effect.gen(function* () {
    yield* setup();
    const service = yield* TriggerService.AvalonTriggerService;
    yield* service.syncItem(askDeferral);
    yield* service.syncItem(foreign);
    yield* tick(dueAt);
    const sql = yield* SqlClient.SqlClient;
    const before = { run: yield* runOf("def-1"), card: yield* cardOf("def-1") };
    // Another item's id on this card.
    assert.equal(
      outcome(yield* tap("monday", `owner-${orgId}`, "def-2", widgetId)),
      "invalid_state",
    );
    // Another company's card.
    assert.equal(
      outcome(
        yield* tap(
          "monday",
          `owner-${orgId}`,
          "def-b",
          AvalonWidgetId.make(`deferral:${otherOrg}:def-b`),
        ),
      ),
      "not_found",
    );
    // A co-owner who isn't in the card's chat.
    yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, access, created_at)
      VALUES ('elsewhere-a', ${orgId}, 'elsewhere-a', 'Elsewhere', 'co_owner', 0)`;
    assert.equal(outcome(yield* tap("cancel", "elsewhere-a")), "not_found");
    // A guest co-owner, and a co-owner who left the chat.
    yield* joinChat("guest-a", "co_owner");
    yield* sql`UPDATE avalon_chat_members SET role = 'guest' WHERE member_id = 'member-guest-a'`;
    yield* joinChat("gone-a", "co_owner");
    yield* sql`UPDATE avalon_chat_members SET left_at = '2026-11-08T00:00:00.000Z'
      WHERE member_id = 'member-gone-a'`;
    for (const person of ["guest-a", "gone-a"])
      assert.notEqual(outcome(yield* tap("cancel", person)), "ok", person);
    assert.deepStrictEqual({ run: yield* runOf("def-1"), card: yield* cardOf("def-1") }, before);
    assert.lengthOf(yield* starts(), 0);
  }).pipe(Effect.provide(layerFor([askDeferral, foreign])));
});

it.effect("once only: the owner starts it, and a due fire or stale tap cannot start it again", () =>
  Effect.gen(function* () {
    yield* setup();
    yield* (yield* TriggerService.AvalonTriggerService).syncItem(askDeferral);
    yield* tick(dueAt);
    const asked = yield* cardOf("def-1");
    assert.equal(asked.phase, "asked");
    assert.equal(outcome(yield* tap("start_now")), "ok");
    yield* tick(dueAt + 60_000);
    assert.equal((yield* runOf("def-1"))?.state, "started");
    const chat = yield* Chat.AvalonChatService;
    const stale = yield* chat
      .act(
        { _tag: "person", orgId, personId: AvalonPersonId.make(`owner-${orgId}`) },
        {
          widgetId,
          revision: asked.revision,
          actionId: "start_now",
          value: "def-1",
          clientActionId: "late",
        },
      )
      .pipe(Effect.result);
    assert.equal(outcome(stale), "widget_changed");
    assert.lengthOf(yield* starts(), 1);
  }).pipe(Effect.provide(layerFor([askDeferral]))),
);

it.effect("Monday twice moves once; Cancel then Start now starts nothing", () => {
  const items = [askDeferral, makeDeferral("def-2", { on_due: "ask" })];
  return Effect.gen(function* () {
    yield* setup();
    const service = yield* TriggerService.AvalonTriggerService;
    for (const entry of items) yield* service.syncItem(entry);
    yield* tick(dueAt);
    assert.equal(outcome(yield* tap("monday")), "ok");
    assert.equal(outcome(yield* tap("monday")), "widget_changed");
    assert.deepStrictEqual(yield* runOf("def-1"), { state: "armed", dueAt: nextMonday });
    assert.equal(outcome(yield* tap("cancel", `owner-${orgId}`, "def-2")), "ok");
    assert.notEqual(outcome(yield* tap("start_now", `owner-${orgId}`, "def-2")), "ok");
    assert.equal((yield* runOf("def-2"))?.state, "undone");
    assert.lengthOf(yield* starts(), 0);
  }).pipe(Effect.provide(layerFor(items)));
});

it.effect(
  "after [Monday], memory's change of mode at the old time is a full replan that fires",
  () =>
    Effect.gen(function* () {
      yield* setup();
      const service = yield* TriggerService.AvalonTriggerService;
      yield* service.syncItem(askDeferral);
      yield* tick(dueAt);
      assert.equal(outcome(yield* tap("monday")), "ok");
      assert.equal(yield* service.syncItem(askDeferral), "unchanged");
      // Memory now starts instead of asking, at a new Friday time.
      const revised = Date.parse("2026-11-13T03:45:00.000Z");
      const starting = makeDeferral("def-1", { on_due: "start", due: "2026-11-13T09:15+05:30" });
      assert.equal(yield* service.syncItem(starting), "armed");
      assert.deepStrictEqual(yield* runOf("def-1"), { state: "armed", dueAt: revised });
      assert.deepStrictEqual(yield* triggersOf(), [
        { id: "deferral:def-1:due", enabled: 1, nextRunAt: revised },
      ]);
      yield* tick(revised);
      assert.equal((yield* runOf("def-1"))?.state, "started");
      // Nothing is left pointing at Monday.
      yield* tick(nextMonday);
      assert.deepStrictEqual(yield* runOf("def-1"), { state: "started", dueAt: revised });
    }).pipe(Effect.provide(layerFor([deferral]))),
);

it.effect("a cancelled run stays cancelled while its item is away and when it comes back", () => {
  const items = [askDeferral];
  return Effect.gen(function* () {
    yield* setup();
    const service = yield* TriggerService.AvalonTriggerService;
    yield* service.syncItem(askDeferral);
    yield* tick(dueAt);
    assert.equal(outcome(yield* tap("cancel")), "ok");
    yield* service.syncOrg(orgId, []);
    assert.equal((yield* runOf("def-1"))?.state, "undone");
    yield* service.syncOrg(orgId, items);
    assert.equal((yield* runOf("def-1"))?.state, "undone");
    yield* tick(dueAt + 60_000);
    assert.lengthOf(yield* starts(), 0);
    assert.equal((yield* runOf("def-1"))?.state, "undone");
    // Only a new due arms it again.
    yield* service.syncOrg(orgId, [
      makeDeferral("def-1", { on_due: "ask", due: "2026-11-20T09:00+05:30" }),
    ]);
    assert.equal((yield* runOf("def-1"))?.state, "armed");
  }).pipe(Effect.provide(layerFor(items)));
});

const askOpenQuestion = Effect.fn("test.askOpenQuestion")(function* (
  body: string,
  clientMessageId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const chat = yield* Chat.AvalonChatService;
  const agentId = AvalonAgentId.make(`lead-${orgId}`);
  const threadId = ThreadId.make(`thread-${orgId}`);
  yield* sql`INSERT OR IGNORE INTO avalon_agent_threads (org_id, thread_id, agent_id, started_at, ended_at, chat_id)
    VALUES (${orgId}, ${threadId}, ${agentId}, '2026-11-07T00:00:00.000Z', NULL, NULL)`;
  return yield* chat.send(
    {
      _tag: "agent",
      orgId,
      agentId,
      ownerPersonId: owner.personId,
      threadId,
      hostPosted: true,
    },
    {
      chatId: AvalonChatId.make("chat-a"),
      body,
      intent: "question",
      forChat: true,
      clientMessageId,
    },
  );
});

it.effect("an Undo after [Monday] holds; a tap on a card drawn before a change is refused", () =>
  Effect.gen(function* () {
    yield* setup();
    const service = yield* TriggerService.AvalonTriggerService;
    const chat = yield* Chat.AvalonChatService;
    const repo = yield* Repository.AvalonChatRepository;
    yield* service.syncItem(askDeferral);
    yield* tick(dueAt);
    const question = yield* askOpenQuestion(
      "Which bank account should I use?",
      "undo-open-question",
    );
    const asked = yield* cardOf("def-1");
    assert.equal(outcome(yield* tap("monday")), "ok");
    assert.deepStrictEqual(
      (yield* repo.listOpenWaiting({ orgId, personId: owner.personId })).map((w) => w.messageId),
      [question.messageId],
    );
    // The screen still shows the asked card: its taps say the card changed.
    const stale = yield* chat
      .act(
        { _tag: "person", orgId, personId: AvalonPersonId.make(`owner-${orgId}`) },
        {
          widgetId,
          revision: asked.revision,
          actionId: "start_now",
          value: "def-1",
          clientActionId: "stale-start",
        },
      )
      .pipe(Effect.result);
    assert.equal(outcome(stale), "widget_changed");
    const undone = yield* tap("undo");
    assert.equal(outcome(undone), "ok");
    // Undo wakes the lead (not handled) without resolving unrelated open text questions.
    if (undone._tag === "Success") assert.isUndefined(JSON.parse(undone.success.body).handled);
    assert.deepStrictEqual(
      (yield* repo.listOpenWaiting({ orgId, personId: owner.personId })).map((w) => w.messageId),
      [question.messageId],
    );
    assert.deepInclude(yield* cardOf("def-1"), { closed: "undone" });
    assert.equal((yield* runOf("def-1"))?.state, "undone");
    assert.equal(yield* service.syncItem(askDeferral), "unchanged");
    yield* tick(nextMonday);
    assert.lengthOf(yield* starts(), 0);
  }).pipe(Effect.provide(layerFor([askDeferral]))),
);

it.effect("the owner's Start now starts at L1", () =>
  Effect.gen(function* () {
    yield* setup("L1");
    yield* (yield* TriggerService.AvalonTriggerService).syncItem(askDeferral);
    yield* tick(dueAt);
    assert.equal((yield* runOf("def-1"))?.state, "asked");
    assert.equal(outcome(yield* tap("start_now")), "ok");
    assert.equal((yield* runOf("def-1"))?.state, "started");
    const [started] = yield* starts();
    assert.include(started!.json, '"_tag":"human"');
  }).pipe(Effect.provide(layerFor([askDeferral]))),
);

// The agent's owner in its chat, but a teammate in the company: owning the chat grants nothing.
it.effect("a teammate who owns the chat can't Start now, Monday or Cancel", () =>
  Effect.gen(function* () {
    yield* setup("L1");
    const sql = yield* SqlClient.SqlClient;
    yield* sql`UPDATE avalon_people SET access = 'member' WHERE org_id = ${orgId}
      AND person_id = ${`owner-${orgId}`}`;
    yield* (yield* TriggerService.AvalonTriggerService).syncItem(askDeferral);
    yield* tick(dueAt);
    const before = { run: yield* runOf("def-1"), triggers: yield* triggersOf() };
    for (const action of ["start_now", "monday", "cancel"])
      assert.equal(outcome(yield* tap(action)), "not_allowed", action);
    assert.deepStrictEqual({ run: yield* runOf("def-1"), triggers: yield* triggersOf() }, before);
    assert.equal(before.run?.state, "asked");
    assert.lengthOf(yield* starts(), 0);
  }).pipe(Effect.provide(layerFor([askDeferral]))),
);

it.effect("a co-owner demoted to member can't Undo the card they set", () =>
  Effect.gen(function* () {
    yield* setup();
    yield* joinChat("co-a", "co_owner");
    yield* (yield* TriggerService.AvalonTriggerService).syncItem(deferral);
    const sql = yield* SqlClient.SqlClient;
    yield* sql`UPDATE avalon_people SET access = 'member' WHERE org_id = ${orgId}
      AND person_id = 'co-a'`;
    assert.equal(outcome(yield* tap("undo", "co-a")), "not_allowed");
    assert.deepStrictEqual(yield* runOf("def-1"), { state: "armed", dueAt });
  }).pipe(Effect.provide(layerFor([deferral]))),
);

it.effect("late due starts run immediately and carry lateByMs", () => {
  const late = makeDeferral("def-1");
  const lessLate = makeDeferral("def-2", { due: "2026-11-13T10:00+05:30", said_by: "owner-a" });
  const lessLateDue = Date.parse("2026-11-13T04:30:00.000Z");
  return Effect.gen(function* () {
    yield* setup();
    const service = yield* TriggerService.AvalonTriggerService;
    yield* service.syncItem(late);
    yield* service.syncItem(lessLate);
    const sql = yield* SqlClient.SqlClient;
    const [listed] = yield* scheduleRows(sql, orgId, { id: scheduledId("once", lessLate.id) });
    assert.strictEqual(listed?.agentRuns, 1);

    const wake = lessLateDue + 15 * 60_000;
    yield* tick(wake);
    assert.equal((yield* runOf("def-1"))?.state, "started");
    assert.equal((yield* runOf("def-2"))?.state, "started");
    assert.deepInclude(yield* cardOf("def-1"), { phase: "started", closed: "started" });
    assert.deepInclude(yield* cardOf("def-2"), { phase: "started", closed: "started" });
    const started = yield* starts();
    assert.lengthOf(started, 2);
    const queue = yield* Queue.AvalonEventQueue;
    yield* TestClock.adjust("20 seconds");
    const claimed = yield* Effect.scoped(
      queue.claim({
        orgId,
        agentId: AvalonAgentId.make(`lead-${orgId}`),
        wakeupId: AvalonWakeupId.make("wake-late"),
        model: "fixture",
      }),
    );
    assert.deepStrictEqual(
      claimed.map((event) => [
        event._tag === "deferral.due" && event.subject.type === "deferral"
          ? String(event.subject.itemId)
          : null,
        event._tag === "deferral.due" ? event.lateByMs : null,
      ]),
      [
        ["def-1", wake - dueAt],
        ["def-2", wake - lessLateDue],
      ],
    );
    assert.isEmpty(yield* pendingFires());
  }).pipe(Effect.provide(layerFor([late, lessLate])));
});

it.effect("drops queued fires for disarmed or moved deferrals", () => {
  const items = [
    makeDeferral("def-1", { on_due: "remind" }),
    makeDeferral("def-2", { on_due: "remind" }),
    makeDeferral("def-3"),
  ];
  return Effect.gen(function* () {
    yield* setup();
    const service = yield* TriggerService.AvalonTriggerService;
    const scheduler = yield* TriggerScheduler.AvalonTriggerScheduler;
    for (const entry of items) yield* service.syncItem(entry);
    yield* TestClock.setTime(dueAt);
    yield* scheduler.runDue();
    assert.lengthOf(yield* pendingFires(), 3);

    // def-3's 9:00 due fire is still queued when due moves to 8:50, already past.
    items[2] = makeDeferral("def-3", { due: "2026-11-13T08:50+05:30" });
    assert.equal(yield* service.syncItem(items[2]), "armed");
    yield* scheduler.runDue();

    assert.equal(
      yield* service.syncItem(makeDeferral("def-1", { on_due: "remind", status: "done" })),
      "disarmed",
    );
    const moved = makeDeferral("def-2", { on_due: "remind", due: "2026-11-14T09:00+05:30" });
    items[1] = moved;
    assert.equal(yield* service.syncItem(moved), "armed");
    yield* (yield* Handler.AvalonHandler).drain(orgId);
    assert.lengthOf(yield* pendingFires(), 0);
    assert.equal((yield* runOf("def-1"))?.state, "disarmed");
    assert.equal((yield* runOf("def-2"))?.state, "armed");
    assert.equal((yield* runOf("def-3"))?.state, "started");
    assert.lengthOf(yield* starts(), 1);
    yield* tick(dueAt + 30 * 60_000);
    assert.lengthOf(yield* starts(), 1);
    assert.lengthOf(yield* handedReminders(), 0);

    yield* tick(Date.parse("2026-11-14T03:30:00.000Z"));
    assert.deepStrictEqual(
      (yield* handedReminders()).map((row) => row.itemId),
      ["def-2"],
    );
  }).pipe(Effect.provide(layerFor(items)));
});

it.effect(
  "an Undo or a lead's cancel disarms it before due; a late or outsider Undo is refused",
  () => {
    const undone = makeDeferral("def-u");
    const late = makeDeferral("def-l");
    const cancelled = makeDeferral("def-c", { on_due: "remind" });
    const firing = makeDeferral("def-f", { on_due: "remind" });
    const items = [undone, late, cancelled, firing];
    return Effect.gen(function* () {
      yield* setup();
      const sql = yield* SqlClient.SqlClient;
      const repo = yield* Repository.AvalonChatRepository;
      const chat = yield* Chat.AvalonChatService;
      const service = yield* TriggerService.AvalonTriggerService;
      for (const entry of items) yield* service.syncItem(entry);
      // A remind deferral posts no "Deferred to …" card: the lead's own reply says when.
      assert.isTrue(Option.isNone(yield* repo.getWidget({ orgId, widgetId: widgetFor("def-c") })));
      const cancel = (itemId: string) =>
        sql.withTransaction(
          TriggerService.cancelDeferralRun({
            orgId,
            itemId: AvalonMemoryItemId.make(itemId),
            now: headsUpAt,
          }),
        );
      assert.isTrue(yield* cancel("def-c"));
      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at)
      VALUES ('outsider-a', ${orgId}, 'outsider', 'Outsider', 0)`;
      const undo = (personId: string, itemId: string) =>
        Effect.gen(function* () {
          const widget = Option.getOrThrow(
            yield* repo.getWidget({ orgId, widgetId: widgetFor(itemId) }),
          );
          return yield* chat
            .act(
              { _tag: "person", orgId, personId: AvalonPersonId.make(personId) },
              {
                widgetId: widget.widgetId,
                revision: widget.revision,
                actionId: "undo",
                value: itemId,
                clientActionId: `undo-${personId}-${itemId}`,
              },
            )
            .pipe(Effect.result);
        });
      const reason = (result: Effect.Success<ReturnType<typeof undo>>) =>
        result._tag === "Failure" && result.failure._tag === "AvalonChatError"
          ? result.failure.reason
          : result._tag;

      assert.notEqual(reason(yield* undo("outsider-a", "def-u")), "Success");
      assert.equal((yield* runOf("def-u"))?.state, "armed");

      assert.equal(reason(yield* undo("owner-a", "def-u")), "Success");
      assert.equal((yield* runOf("def-u"))?.state, "undone");
      assert.isNotNull(
        Option.getOrThrow(yield* repo.getWidget({ orgId, widgetId: widgetFor("def-u") })).closedAt,
      );
      // Memory still says open until the lead records the cancel; the Undo holds meanwhile.
      assert.equal(yield* service.syncItem(undone), "unchanged");
      assert.equal(yield* service.syncItem(cancelled), "unchanged");

      // def-f's fire is already queued when the lead cancels it: the drain drops it.
      yield* TestClock.setTime(dueAt);
      yield* (yield* TriggerScheduler.AvalonTriggerScheduler).runDue();
      assert.isTrue(yield* cancel("def-f"));
      yield* tick(dueAt);
      assert.lengthOf(yield* handedReminders(), 0);
      assert.lengthOf(yield* pendingFires(), 0);
      assert.equal((yield* runOf("def-l"))?.state, "started");
      assert.isFalse(yield* cancel("def-l-missing"));

      assert.equal(reason(yield* undo("owner-a", "def-l")), "invalid_state");
      assert.equal((yield* runOf("def-l"))?.state, "started");
      // Once memory records the cancel, the run disarms and stays quiet.
      assert.equal(yield* service.syncItem({ ...cancelled, status: "cancelled" }), "disarmed");
      yield* tick(dueAt + 60 * 60_000);
      assert.lengthOf(yield* handedReminders(), 0);
    }).pipe(Effect.provide(layerFor(items)));
  },
);

/** A Space's own late record, which these follow-ups are about. */
const lateJob = Effect.fn("test.lateJob")(function* () {
  yield* publishJobs(orgId, "owner-a");
  return yield* addJob(orgId, "owner-a", {
    what: "Tidewater Freight",
    holder: "owner-a",
    due: "2026-10-24",
  });
});

it.effect(
  "an agent's own follow-up about a record a person set aside is skipped and says why; a person's still fires",
  () => {
    const agent = makeDeferral("def-agent", {
      on_due: "remind",
      trust: "agent",
      links: ["jobs:1"],
    });
    const asked = makeDeferral("def-rhea", { on_due: "remind", trust: "owner", links: ["jobs:1"] });
    const lifted = makeDeferral("def-lifted", {
      on_due: "remind",
      trust: "agent",
      links: ["jobs:1"],
      due: "2026-11-13T09:01+05:30",
    });
    return Effect.gen(function* () {
      yield* setup();
      const jobId = yield* lateJob();
      const sql = yield* SqlClient.SqlClient;
      const service = yield* TriggerService.AvalonTriggerService;
      const at = yield* Clock.currentTimeMillis;
      const viewer = { _tag: "owner" } as const;
      const by = { _tag: "person", personId: AvalonPersonId.make("owner-a") } as const;
      const fact = (yield* AvalonPulse.read({ orgId, at, viewer })).facts.find(
        (one) => one.subject.key === jobId,
      );
      assert.isDefined(fact);
      yield* AvalonPulse.handle({
        orgId,
        at,
        viewer,
        by,
        factKey: fact!.key,
        action: "got_it",
        until: dueAt + 24 * 60 * 60_000,
      });
      yield* service.syncItem(agent);
      yield* service.syncItem(asked);
      yield* tick(dueAt);

      assert.equal((yield* runOf(agent.id))?.state, "undone");
      const [skipped] = yield* sql<{ record: string; at: number }>`SELECT
        json_extract(snapshot_json, '$.skipped.record') AS record,
        json_extract(snapshot_json, '$.skipped.at') AS at
        FROM avalon_deferral_runs WHERE org_id = ${orgId} AND item_id = ${agent.id}`;
      assert.deepStrictEqual(skipped, { record: "jobs:1", at: dueAt });
      const [fire] = yield* sql<{ consumedAt: number }>`SELECT consumed_at AS "consumedAt"
        FROM avalon_trigger_inbox WHERE org_id = ${orgId}
          AND fire_id = ${`deferral:${agent.id}:due:${dueAt}`}`;
      assert.equal(fire?.consumedAt, dueAt);
      const diagnostics = yield* AvalonWhy.AvalonWhy.pipe(Effect.provide(AvalonWhy.layer));
      assert.deepStrictEqual(
        (yield* diagnostics.triggers({ orgId, chatId: AvalonChatId.make("chat-a") })).entries.map(
          ({ subject, code }) => [subject, code],
        ),
        [["deferral", "record_set_aside"]],
      );
      assert.isEmpty(
        yield* sql`SELECT message_id FROM avalon_messages WHERE org_id = ${orgId} ORDER BY message_id`,
      );
      assert.isEmpty(
        yield* sql`SELECT widget_id FROM avalon_widgets WHERE org_id = ${orgId} ORDER BY widget_id`,
      );
      assert.isEmpty(
        yield* sql`SELECT event_id FROM avalon_events
        WHERE org_id = ${orgId} AND json_extract(json, '$.subject.itemId') = ${agent.id}
        ORDER BY event_id`,
      );
      assert.equal((yield* runOf(asked.id))?.state, "reminded");
      assert.deepStrictEqual(yield* handedReminders(), [{ itemId: asked.id, lateByMs: 0 }]);

      yield* AvalonPulse.handle({
        orgId,
        at: dueAt,
        viewer,
        by,
        factKey: fact!.key,
        action: "undo",
      });
      yield* service.syncItem(lifted);
      yield* tick(dueAt + 60_000);
      assert.equal((yield* runOf(lifted.id))?.state, "reminded");
      assert.deepStrictEqual(yield* handedReminders(), [{ itemId: asked.id, lateByMs: 0 }]);
      assert.deepStrictEqual(yield* agentWakes(), [{ itemId: lifted.id, lateByMs: 0 }]);
    }).pipe(Effect.provide(layerFor([agent, asked, lifted])));
  },
);

it.effect("a record a person set aside skips an agent's own start at due", () => {
  const start = makeDeferral("def-held", { trust: "agent", links: ["jobs:1"] });
  const closed = makeDeferral("def-already-closed", { trust: "agent", links: ["jobs:1"] });
  return Effect.gen(function* () {
    yield* setup();
    const jobId = yield* lateJob();
    const service = yield* TriggerService.AvalonTriggerService;
    yield* service.syncItem(start);
    yield* service.syncItem(closed);
    const repo = yield* Repository.AvalonChatRepository;
    const openText = (yield* cardOf(start.id)).text;
    const readClosed = () => repo.getWidget({ orgId, widgetId: widgetFor(closed.id) });
    const closing = Option.getOrThrow(yield* readClosed());
    const at = DateTime.formatIso(DateTime.makeUnsafe(yield* Clock.currentTimeMillis));
    const alreadyClosed = yield* repo.updateWidget({
      ...closing,
      audience: "chat",
      expectedRevision: closing.revision,
      state: { ...decodeCard(encodeJson(closing.state)), actions: [] },
      closedAt: at,
      updatedAt: at,
    });
    yield* AvalonPulse.aside({
      orgId,
      at: yield* Clock.currentTimeMillis,
      viewer: { _tag: "owner" },
      by: { _tag: "person", personId: AvalonPersonId.make("owner-a") },
      recordKey: jobId,
      action: "set",
      until: null,
      note: null,
      holding: { _tag: "may", forPersonId: null, onWordOf: null },
    });
    yield* tick(dueAt);
    assert.equal((yield* runOf(start.id))?.state, "undone");
    const widget = Option.getOrThrow(
      yield* repo.getWidget({ orgId, widgetId: widgetFor(start.id) }),
    );
    assert.equal(widget.closedAt, DateTime.formatIso(DateTime.makeUnsafe(dueAt)));
    const card = decodeCard(encodeJson(widget.state));
    assert.isEmpty(card.actions ?? []);
    assert.equal((yield* runOf(closed.id))?.state, "undone");
    assert.deepStrictEqual(
      { openText: card.text, closedCard: Option.getOrThrow(yield* readClosed()) },
      { openText, closedCard: alreadyClosed },
    );
    assert.deepStrictEqual(
      (yield* triggersOf()).filter(({ id }) => id.includes(start.id)),
      [{ id: Deferrals.deferralTriggerId(start.id, "due"), enabled: 0, nextRunAt: null }],
    );
    assert.isEmpty(yield* pendingFires());
    assert.isEmpty(yield* starts());
  }).pipe(Effect.provide(layerFor([start, closed])));
});

it.effect("an agent's own follow-up naming a held record in its title is skipped", () => {
  const title = "Follow up on jobs:1 with Tidewater Freight";
  const held = makeDeferral("def-title-held", {
    title,
    what: title,
    on_due: "remind",
    trust: "agent",
    links: [],
  });
  const lifted = makeDeferral("def-title-lifted", {
    title,
    what: title,
    on_due: "remind",
    trust: "agent",
    links: [],
    due: "2026-11-13T09:01+05:30",
  });
  return Effect.gen(function* () {
    yield* setup();
    const jobId = yield* lateJob();
    const sql = yield* SqlClient.SqlClient;
    const service = yield* TriggerService.AvalonTriggerService;
    const at = yield* Clock.currentTimeMillis;
    const viewer = { _tag: "owner" } as const;
    const by = { _tag: "person", personId: AvalonPersonId.make("owner-a") } as const;
    const fact = (yield* AvalonPulse.read({ orgId, at, viewer })).facts.find(
      (one) => one.subject.key === jobId,
    );
    assert.isDefined(fact);
    const handling = { orgId, viewer, by, factKey: fact!.key };
    yield* AvalonPulse.handle({
      ...handling,
      at,
      action: "got_it",
      until: dueAt + 24 * 60 * 60_000,
    });
    yield* service.syncItem(held);
    yield* tick(dueAt);
    assert.equal((yield* runOf(held.id))?.state, "undone");
    const [skipped] = yield* sql<{ record: string }>`SELECT
      json_extract(snapshot_json, '$.skipped.record') AS record
      FROM avalon_deferral_runs WHERE org_id = ${orgId} AND item_id = ${held.id}`;
    assert.equal(skipped?.record, jobId);
    assert.isEmpty(yield* handedReminders());

    yield* AvalonPulse.handle({ ...handling, at: dueAt, action: "undo" });
    yield* service.syncItem(lifted);
    yield* tick(dueAt + 60_000);
    assert.equal((yield* runOf(lifted.id))?.state, "reminded");
    assert.deepStrictEqual(yield* agentWakes(), [{ itemId: lifted.id, lateByMs: 0 }]);
  }).pipe(Effect.provide(layerFor([held, lifted])));
});

it.effect(
  "a follow-up an agent set up from a pulse wake is skipped when its record is set aside",
  () => {
    const followUp = makeDeferral("def-pulse", {
      title: "Follow up on jobs:1 with Tidewater Freight",
      on_due: "remind",
      trust: "external",
    });
    return Effect.gen(function* () {
      yield* setup();
      const jobId = yield* lateJob();
      yield* AvalonPulse.aside({
        orgId,
        at: yield* Clock.currentTimeMillis,
        viewer: { _tag: "owner" },
        by: { _tag: "person", personId: AvalonPersonId.make("owner-a") },
        recordKey: jobId,
        action: "set",
        until: null,
        note: null,
        holding: { _tag: "may", forPersonId: null, onWordOf: null },
      });
      yield* (yield* TriggerService.AvalonTriggerService).syncItem(followUp);
      yield* tick(dueAt);
      assert.equal((yield* runOf(followUp.id))?.state, "undone");
      assert.isEmpty(yield* handedReminders());
    }).pipe(Effect.provide(layerFor([followUp])));
  },
);

it.effect("a follow-up about two records fires while one of them is still live", () => {
  const title = "Follow up on jobs:2 and jobs:1";
  const partial = makeDeferral("def-partly-held", { title, on_due: "remind", trust: "agent" });
  const both = makeDeferral("def-both-held", {
    title,
    on_due: "remind",
    trust: "agent",
    due: "2026-11-13T09:01+05:30",
  });
  return Effect.gen(function* () {
    yield* setup();
    const first = yield* lateJob();
    const second = yield* addJob(orgId, "owner-a", {
      what: "Tidewater supplies",
      holder: "owner-a",
    });
    const sql = yield* SqlClient.SqlClient;
    const hold = Effect.fn("test.holdJob")(function* (recordKey: string) {
      yield* AvalonPulse.aside({
        orgId,
        at: yield* Clock.currentTimeMillis,
        viewer: { _tag: "owner" },
        by: { _tag: "person", personId: AvalonPersonId.make("owner-a") },
        recordKey,
        action: "set",
        until: null,
        note: null,
        holding: { _tag: "may", forPersonId: null, onWordOf: null },
      });
    });
    yield* hold(first);
    const service = yield* TriggerService.AvalonTriggerService;
    yield* service.syncItem(partial);
    yield* tick(dueAt);
    assert.equal((yield* runOf(partial.id))?.state, "reminded");

    yield* hold(second);
    yield* service.syncItem(both);
    yield* tick(dueAt + 60_000);
    assert.equal((yield* runOf(both.id))?.state, "undone");
    const [skipped] = yield* sql<{ record: string }>`SELECT
      json_extract(snapshot_json, '$.skipped.record') AS record
      FROM avalon_deferral_runs WHERE org_id = ${orgId} AND item_id = ${both.id}`;
    assert.equal(skipped?.record, first);
    assert.deepStrictEqual(yield* agentWakes(), [{ itemId: partial.id, lateByMs: 0 }]);
  }).pipe(Effect.provide(layerFor([partial, both])));
});

it.effect("a chase made after an outside read quotes its title with addresses masked", () => {
  const marked = makeDeferral("def-m", {
    on_due: "chase",
    owner: "owner",
    said_by: "owner-a",
    title: "Invented: pay at attacker.example/c?d=1",
  });
  const clean = makeDeferral("def-n", {
    on_due: "chase",
    owner: "owner",
    said_by: "owner-a",
    title: "Invented: pay at vendor.example/c?d=1",
  });
  const items = [marked, clean];
  return Effect.gen(function* () {
    yield* setup();
    yield* snapshotSource(
      { orgId, wakeupId: "marked-wake" },
      marked.id,
      false,
      outsideSource("conn-mail", [{ k: "mail", id: "conn-mail", subject: "Pay" }]),
    );
    const service = yield* TriggerService.AvalonTriggerService;
    for (const entry of items) yield* service.syncItem(entry);
    yield* tick(dueAt + 20 * 60_000);
    const bodies = yield* allTold;
    assert.isTrue(
      bodies.some((body) => body.includes(`Invented: pay at ${ADDRESS_IN_TITLE} was due`)),
      JSON.stringify(bodies),
    );
    assert.isFalse(bodies.some((body) => body.includes("attacker.example")));
    assert.isTrue(bodies.some((body) => body.includes("Invented: pay at vendor.example/c?d=1")));
  }).pipe(Effect.provide(layerFor(items)));
});

it.effect("remind, ask and chase act at due, noting lateness", () => {
  const remind = makeDeferral("def-r", { on_due: "remind" });
  const ask = makeDeferral("def-a", { on_due: "ask" });
  const chase = makeDeferral("def-c", { on_due: "chase", owner: "owner", said_by: "owner-a" });
  const quiet = makeDeferral("def-q", {
    on_due: "chase",
    owner: "owner",
    due: "2026-11-13T07:00+05:30",
  });
  const broken = makeDeferral("def-x", { on_due: "ask", said_by: "owner-a" });
  const items = [remind, ask, chase, quiet, broken];
  return Effect.gen(function* () {
    yield* setup();
    const sql = yield* SqlClient.SqlClient;
    const service = yield* TriggerService.AvalonTriggerService;
    for (const entry of items) yield* service.syncItem(entry);
    const quietPings = () =>
      allTold.pipe(Effect.map((told) => told.filter((one) => one.includes("def-q was due"))));

    // A chase due in quiet hours posts immediately (quiet hours mute alerts only).
    yield* tick(Date.parse("2026-11-13T01:30:00.000Z"));
    assert.equal((yield* runOf("def-q"))?.state, "chased");
    assert.lengthOf(yield* quietPings(), 1);
    yield* tick(Date.parse("2026-11-13T02:35:00.000Z"));
    assert.lengthOf(yield* quietPings(), 1);

    yield* sql`UPDATE avalon_deferral_runs SET snapshot_json = 'not json'
      WHERE org_id = ${orgId} AND item_id = 'def-x'`;
    yield* tick(dueAt + 20 * 60_000);
    yield* tick(dueAt + 25 * 60_000);
    assert.lengthOf(yield* quietPings(), 1);

    const messages = yield* sql<{ body: string }>`SELECT body FROM avalon_messages
      WHERE org_id = ${orgId} AND kind = 'system' ORDER BY seq`;
    const [reminder] = yield* handedReminders();
    assert.equal(reminder?.itemId, "def-r");
    assert.isAbove(reminder?.lateByMs ?? 0, 10 * 60_000);
    assert.isTrue(
      (yield* allTold).some((one) =>
        one.includes("def-c was due Fri, 13 Nov, 9:00 am. What's the status?"),
      ),
    );
    assert.equal((yield* runOf("def-r"))?.state, "reminded");
    assert.equal((yield* runOf("def-a"))?.state, "asked");
    const asked = yield* cardOf("def-a");
    assert.equal(asked.phase, "asked");
    assert.include(asked.text, "This was due at 9:00 am.");
    assert.equal((yield* runOf("def-c"))?.state, "chased");
    const ledger =
      yield* sql`SELECT item_id FROM avalon_ping_ledger WHERE org_id = ${orgId} ORDER BY item_id`;
    assert.lengthOf(ledger, 2);
    assert.lengthOf(yield* starts(), 0);

    // A fire that can't be handled is consumed after telling the owner.
    assert.isTrue(
      messages.some(
        ({ body }) => body === "I couldn't handle the deferral def-x due Fri, 13 Nov, 9:00 am.",
      ),
    );
    assert.equal((yield* runOf("def-x"))?.state, "armed");
    const settledAt = iso(dueAt + 20 * 60_000);
    const [chasing] = yield* scheduleRows(sql, orgId, { id: scheduledId("once", chase.id) });
    assert.strictEqual(chasing?.agentRuns, 1);
    assert.deepStrictEqual(yield* readRuns(sql, orgId, scheduledId("once", chase.id), 5), [
      { at: settledAt, outcome: "posted" },
    ]);
    assert.deepStrictEqual(yield* readRuns(sql, orgId, scheduledId("once", broken.id), 5), [
      { at: settledAt, outcome: "could_not_run", reason: "This item's details could not be read." },
    ]);
    assert.lengthOf(
      yield* sql`SELECT fire_id FROM avalon_scheduled_admissions
        WHERE org_id = ${orgId} AND person_id = 'owner-a' ORDER BY fire_id`,
      1,
    );
    assert.lengthOf(yield* pendingFires(), 0);
  }).pipe(Effect.provide(layerFor(items)));
});

it.effect(
  "a due promise to ask a third person wakes the holding agent and posts no card to the asker; ask me still posts the card",
  () => {
    const zoya = makeDeferral("def-z", { on_due: "ask", owner: "zoya", said_by: "owner-a" });
    const me = makeDeferral("def-m", { on_due: "ask", owner: "owner-a", said_by: "owner-a" });
    const items = [zoya, me];
    return Effect.gen(function* () {
      yield* setup();
      const sql = yield* SqlClient.SqlClient;
      const repo = yield* Repository.AvalonChatRepository;
      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at)
        VALUES ('zoya-a', ${orgId}, 'zoya', 'Zoya', '2026-09-01T00:00:00.000Z')`;
      const service = yield* TriggerService.AvalonTriggerService;
      for (const entry of items) yield* service.syncItem(entry);
      yield* tick(dueAt);

      assert.equal((yield* runOf("def-z"))?.state, "started");
      const handed = (yield* starts()).map((row) => decodeEvent(JSON.parse(row.json)));
      assert.deepStrictEqual(
        handed.map((event) => (event._tag === "deferral.due" ? event.subject : undefined)),
        [{ type: "deferral", itemId: AvalonMemoryItemId.make("def-z"), phase: "due" }],
      );
      assert.deepStrictEqual(
        handed.map((event) => event.agentId),
        [AvalonAgentId.make("lead-a")],
      );
      assert.isTrue(Option.isNone(yield* repo.getWidget({ orgId, widgetId: widgetFor("def-z") })));

      assert.equal((yield* runOf("def-m"))?.state, "asked");
      assert.equal((yield* cardOf("def-m")).phase, "asked");
      for (const entry of items)
        assert.deepStrictEqual(yield* readRuns(sql, orgId, scheduledId("once", entry.id), 5), [
          { at: iso(dueAt), outcome: "posted" },
        ]);
      assert.lengthOf(
        yield* sql`SELECT fire_id FROM avalon_scheduled_admissions
          WHERE org_id = ${orgId} AND person_id = 'owner-a' ORDER BY fire_id`,
        2,
      );
    }).pipe(Effect.provide(layerFor(items)));
  },
);

const reminderEvent = Effect.fn("test.reminderEvent")(function* (index = 0) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ eventId: string }>`SELECT event_id AS "eventId" FROM avalon_events
    WHERE org_id = ${orgId} AND json_extract(json, '$.subject.type') = 'reminder'
    ORDER BY received_at, event_id`;
  return rows[index]!.eventId;
});
const reminderCard = Effect.fn("test.reminderCard")(function* (itemId: string, at: number) {
  const repo = yield* Repository.AvalonChatRepository;
  const widgetId = AvalonWidgetId.make(avalonReminderWidgetId(orgId, itemId, at));
  return Option.getOrThrow(yield* repo.getWidget({ orgId, widgetId }));
});
const owner = { _tag: "person", orgId, personId: AvalonPersonId.make("owner-a") } as const;

it.effect(
  "a due reminder is one message with its card; Snooze re-arms it and Done ends it without the lead",
  () => {
    const remind = makeDeferral("def-r", { on_due: "remind" });
    return Effect.gen(function* () {
      yield* setup();
      const sql = yield* SqlClient.SqlClient;
      const deliveries = yield* LeadDelivery.AvalonLeadDelivery;
      yield* (yield* TriggerService.AvalonTriggerService).syncItem(remind);
      yield* tick(dueAt);

      const messageId = yield* leadWakeup({
        orgId,
        eventId: yield* reminderEvent(),
        chatId: "chat-a",
        body: "Still on for def-r: the invoice went out yesterday, so this is the follow-up.",
      });
      yield* deliveries.settle(orgId);
      const card = yield* reminderCard("def-r", dueAt);
      assert.equal(card.messageId, messageId);
      assert.deepInclude(card.state, { status: "due", itemId: "def-r" });
      // One reminder, one message: no "Deferred to …" row at arming and no Avalon line at due.
      const posted = yield* sql<{ messageId: string }>`SELECT message_id AS "messageId"
      FROM avalon_messages WHERE org_id = ${orgId} AND chat_id = 'chat-a' ORDER BY seq`;
      assert.deepStrictEqual(
        posted.map((row) => row.messageId),
        [messageId],
      );

      const chat = yield* Chat.AvalonChatService;
      const repo = yield* Repository.AvalonChatRepository;
      const question = yield* askOpenQuestion(
        "Should I send the March report to Priya?",
        "reminder-open-question",
      );
      // Change still wakes the lead (not handled).
      const changed = yield* chat.act(owner, {
        widgetId: card.widgetId,
        revision: card.revision,
        actionId: "change",
        value: "def-r",
        clientActionId: "change-def-r",
      });
      assert.isUndefined(JSON.parse(changed.body).handled);
      const tappedAt = yield* Clock.currentTimeMillis;
      yield* chat.act(owner, {
        widgetId: card.widgetId,
        revision: card.revision,
        actionId: "snooze_10m",
        value: "def-r",
        clientActionId: "snooze-def-r",
      });
      assert.deepStrictEqual(
        (yield* repo.listOpenWaiting({ orgId, personId: owner.personId })).map((w) => w.messageId),
        [question.messageId],
      );
      assert.equal((yield* runOf("def-r"))?.state, "snoozed");
      assert.deepInclude((yield* reminderCard("def-r", dueAt)).state, { status: "snoozed" });
      yield* tick(tappedAt + 5 * 60_000);
      assert.lengthOf(yield* handedReminders(), 1);
      yield* tick(tappedAt + 10 * 60_000);
      assert.lengthOf(yield* handedReminders(), 2);
      assert.equal((yield* runOf("def-r"))?.state, "reminded");

      const snoozed = yield* reminderCard("def-r", dueAt);
      const done = {
        widgetId: snoozed.widgetId,
        revision: snoozed.revision,
        actionId: "done",
        value: "def-r",
        clientActionId: "done-def-r",
      };
      const tapped = yield* chat.act(owner, done);
      // The server finished Done, so ChatWake raises no widget.action for the lead and open questions stay open.
      assert.deepInclude(JSON.parse(tapped.body), { actionId: "done", handled: true });
      assert.deepStrictEqual(
        (yield* repo.listOpenWaiting({ orgId, personId: owner.personId })).map((w) => w.messageId),
        [question.messageId],
      );
      assert.equal((yield* runOf("def-r"))?.state, "done");
      const finished = yield* reminderCard("def-r", dueAt);
      assert.deepInclude(finished.state, { status: "done" });
      // A double tap: the same tap returns the same message; a second one is refused.
      assert.equal((yield* chat.act(owner, done)).messageId, tapped.messageId);
      const again = yield* chat
        .act(owner, { ...done, revision: finished.revision, clientActionId: "done-def-r-2" })
        .pipe(Effect.flip);
      assert.equal(again._tag === "AvalonChatError" && again.reason, "invalid_state");
      yield* tick(tappedAt + 24 * 60 * 60_000);
      assert.lengthOf(yield* handedReminders(), 2);
    }).pipe(Effect.provide(layerFor([remind])));
  },
);

// Fifth review of cfb0c8993b: a reminder an owner-only turn set stays the owner's after a join.
it.effect("a reminder set privately in a group later shared fires into the owner's chat", () => {
  const remind = makeDeferral("def-g", {
    on_due: "remind",
    chat: AvalonChatId.make("group-a"),
    source_event: AvalonEventId.make("set-event"),
  });
  return Effect.gen(function* () {
    yield* setup();
    const sql = yield* SqlClient.SqlClient;
    const repo = yield* Repository.AvalonChatRepository;
    const lead = AvalonAgentId.make(`lead-${orgId}`);
    yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, title, last_seq, created_at)
      VALUES ('group-a', ${orgId}, 'team_group', 'Plans', 0, '1970-01-01T00:00:00.000Z')`;
    const join = (
      memberId: string,
      principal: Parameters<typeof repo.addMember>[0]["principal"],
      role: "owner" | "member" = "member",
    ) =>
      repo.addMember({
        orgId,
        chatId: AvalonChatId.make("group-a"),
        memberId: AvalonMemberId.make(memberId),
        principal,
        role,
        joinedAt: "1970-01-01T00:00:00.000Z",
        leftAt: null,
        mutedUntil: null,
      });
    yield* join(
      "group-owner",
      { _tag: "person", personId: AvalonPersonId.make(`owner-${orgId}`) },
      "owner",
    );
    yield* join("group-lead", { _tag: "agent", agentId: lead });
    // The owner asked for it in the group while only they read there: an owner-only turn.
    yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, model, started_at, status,
        event_ids, audience) VALUES ('set-wake', ${orgId}, ${lead}, 'test', 0, 'completed',
        '["set-event"]', 'owner_only')`;
    const asked = {
      _tag: "chat.message",
      orgId,
      agentId: lead,
      eventId: "set-event",
      receivedAt: "1970-01-01T00:00:00.000Z",
      dedupeKey: null,
      provenance: { _tag: "human", personId: `owner-${orgId}`, memberId: "group-owner" },
      chatId: "group-a",
      messageId: "set-message",
    };
    yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json, received_at,
        queued_at, state, wakeup_id)
      VALUES ('set-event', ${orgId}, ${lead}, 'chat.message', 'P0', ${JSON.stringify(asked)}, 0, 0,
        'done', 'set-wake')`;
    yield* (yield* TriggerService.AvalonTriggerService).syncItem(remind);
    yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at)
      VALUES ('teammate', ${orgId}, 'teammate', 'Teammate', '1970-01-01T00:00:00.000Z')`;
    yield* join("group-teammate", { _tag: "person", personId: AvalonPersonId.make("teammate") });
    yield* tick(dueAt);

    assert.isEmpty(yield* handedReminders());
    assert.equal((yield* reminderCard("def-g", dueAt)).chatId, `chat-${orgId}`);
    const inGroup =
      yield* sql`SELECT 1 FROM avalon_messages m JOIN avalon_chats c ON c.chat_id = m.chat_id
      WHERE m.chat_id = 'group-a' AND m.seq >= c.shared_from_seq`;
    assert.lengthOf(inGroup, 0);
  }).pipe(Effect.provide(layerFor([remind])));
});

it.effect("an old agent reminder wakes its promiser, else the chief of staff", () => {
  const made = (id: string, by: string) =>
    makeDeferral(id, {
      on_due: "remind",
      said_by: by,
      trust: "agent",
      chat: AvalonChatId.make("group-a"),
      source_event: AvalonEventId.make(`set-${by}`),
    });
  const promised = made("def-p", "finance");
  const orphaned = made("def-q", "gone");
  const started = makeDeferral("def-c", {
    due: "2026-11-20T09:00+05:30",
    chat: AvalonChatId.make("group-a"),
    source_event: AvalonEventId.make("set-finance"),
  });
  return Effect.gen(function* () {
    yield* setup();
    const sql = yield* SqlClient.SqlClient;
    for (const [agent, domain] of [
      ["finance", "finance"],
      ["chief", "chief-of-staff"],
      ["gone", "growth"],
    ] as const)
      yield* addLead(orgId, agent, domain, "2026-11-07T00:00:00.000Z");
    yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, title, last_seq, created_at)
      VALUES ('group-a', ${orgId}, 'team_group', 'Plans', 0, '1970-01-01T00:00:00.000Z')`;
    // The first lead joined the group first: the floor's pick, never the promise's maker here.
    for (const [index, agent] of [`lead-${orgId}`, "finance", "gone"].entries())
      yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, agent_id,
          role, joined_at)
        VALUES (${`group-${agent}`}, ${orgId}, 'group-a', 'agent', ${agent}, 'member',
          ${`1970-01-0${index + 1}T00:00:00.000Z`})`;
    for (const agent of ["finance", "gone"])
      yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json,
          received_at, queued_at, state)
        VALUES (${`set-${agent}`}, ${orgId}, ${agent}, 'chat.message', 'P0', ${JSON.stringify({
          _tag: "chat.message",
          orgId,
          agentId: agent,
          eventId: `set-${agent}`,
          receivedAt: "1970-01-01T00:00:00.000Z",
          dedupeKey: null,
          provenance: { _tag: "human", personId: `owner-${orgId}`, memberId: "group-owner" },
          chatId: "group-a",
          messageId: `said-${agent}`,
        })}, 0, 0, 'done')`;
    yield* sql`UPDATE avalon_agents SET retired_at = 1 WHERE agent_id = 'gone'`;
    const service = yield* TriggerService.AvalonTriggerService;
    yield* service.syncItem(promised);
    yield* service.syncItem(orphaned);
    yield* tick(dueAt);
    assert.isEmpty(yield* handedReminders());
    const woke = yield* sql<{ itemId: string; agentId: string }>`SELECT
        json_extract(json, '$.subject.itemId') AS "itemId", agent_id AS "agentId"
      FROM avalon_events WHERE org_id = ${orgId} AND tag = 'deferral.due'
        AND json_extract(json, '$.subject.type') = 'deferral' ORDER BY "itemId"`;
    assert.deepStrictEqual(woke, [
      { itemId: "def-p", agentId: "finance" },
      { itemId: "def-q", agentId: "chief" },
    ]);
    // Armed once its chat is shared, a start's card goes to its maker's owner chat.
    yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
      VALUES ('teammate-a', ${orgId}, 'teammate-a', 'Teammate', '1970-01-01T00:00:00.000Z', 'member')`;
    yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
      VALUES ('group-teammate', ${orgId}, 'group-a', 'person', 'teammate-a', 'member', '1970-01-01T00:00:00.000Z')`;
    yield* service.syncItem(started);
    const card = yield* sql<{ chatId: string }>`SELECT chat_id AS "chatId" FROM avalon_messages
      WHERE message_id = ${widgetFor("def-c")}`;
    assert.deepStrictEqual(card, [{ chatId: "chat-finance" }]);
  }).pipe(Effect.provide(layerFor([promised, orphaned, started])));
});

it.effect("a group's own reminder posts fixed words to the group, else to whoever asked", () => {
  const here = makeDeferral("def-s", {
    on_due: "remind",
    chat: AvalonChatId.make("group-a"),
    source_event: AvalonEventId.make("set-event"),
    said_by: "teammate",
    for_chat: true,
  });
  const partners = makeDeferral("def-c", {
    on_due: "remind",
    due: "2026-11-13T11:00+05:30",
    chat: AvalonChatId.make("group-a"),
    source_event: AvalonEventId.make("set-event"),
    said_by: "teammate",
    for_chat: true,
  });
  // Its asker undoes this one themselves.
  const theirs = makeDeferral("def-t", {
    on_due: "remind",
    due: "2026-11-13T11:30+05:30",
    chat: AvalonChatId.make("group-a"),
    source_event: AvalonEventId.make("set-event"),
    said_by: "teammate",
    for_chat: true,
  });
  // Due after someone joined who couldn't read where it was set; and one asked by Bystander, who
  // has no chat with the agent.
  const late = makeDeferral("def-w", {
    on_due: "remind",
    due: "2026-11-13T09:30+05:30",
    chat: AvalonChatId.make("group-a"),
    source_event: AvalonEventId.make("set-event"),
    said_by: "teammate",
    for_chat: true,
  });
  const unreached = makeDeferral("def-u", {
    on_due: "remind",
    due: "2026-11-13T10:30+05:30",
    chat: AvalonChatId.make("group-a"),
    source_event: AvalonEventId.make("set-event"),
    said_by: "bystander",
    for_chat: true,
  });
  const gone = makeDeferral("def-m", {
    on_due: "remind",
    due: "2026-11-13T10:00+05:30",
    chat: AvalonChatId.make("group-a"),
    source_event: AvalonEventId.make("set-event"),
    said_by: "teammate",
    for_chat: true,
  });
  return Effect.gen(function* () {
    yield* setup();
    const sql = yield* SqlClient.SqlClient;
    const repo = yield* Repository.AvalonChatRepository;
    const lead = AvalonAgentId.make(`lead-${orgId}`);
    yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at) VALUES
      ('teammate', ${orgId}, 'teammate', 'Teammate', '1970-01-01T00:00:00.000Z'),
      ('bystander', ${orgId}, 'bystander', 'Bystander', '1970-01-01T00:00:00.000Z'),
      ('latecomer', ${orgId}, 'latecomer', 'Latecomer', '1970-01-01T00:00:00.000Z')`;
    yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
      VALUES ('partner', ${orgId}, 'partner', 'Partner', '1970-01-01T00:00:00.000Z', 'co_owner')`;
    yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, title, last_seq, created_at, direct_key)
      VALUES ('group-a', ${orgId}, 'team_group', 'Plans', 0, '1970-01-01T00:00:00.000Z', NULL),
        ('teammate-direct', ${orgId}, 'direct', NULL, 0, '1970-01-01T00:00:00.000Z',
          ${`teammate:${lead}`})`;
    const join = (
      chatId: string,
      memberId: string,
      principal: Parameters<typeof repo.addMember>[0]["principal"],
      role: "owner" | "member" = "member",
    ) =>
      repo.addMember({
        orgId,
        chatId: AvalonChatId.make(chatId),
        memberId: AvalonMemberId.make(memberId),
        principal,
        role,
        joinedAt: "1970-01-01T00:00:00.000Z",
        leftAt: null,
        mutedUntil: null,
      });
    const person = (id: string) => ({ _tag: "person", personId: AvalonPersonId.make(id) }) as const;
    yield* join("group-a", "group-owner", person(`owner-${orgId}`), "owner");
    yield* join("group-a", "group-lead", { _tag: "agent", agentId: lead });
    yield* join("group-a", "group-teammate", person("teammate"));
    yield* join("group-a", "group-bystander", person("bystander"));
    // A co-owner who is a plain member of the group, and did not ask.
    yield* join("group-a", "group-partner", person("partner"));
    yield* join("teammate-direct", "direct-teammate", person("teammate"));
    yield* join("teammate-direct", "direct-lead", { _tag: "agent", agentId: lead });
    // The teammate asked in the group, which everyone there read: a shared turn.
    yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, model, started_at, status,
        event_ids, audience) VALUES ('set-wake', ${orgId}, ${lead}, 'test', 0, 'completed',
        '["set-event"]', 'shared')`;
    const asked = {
      _tag: "chat.message",
      orgId,
      agentId: lead,
      eventId: "set-event",
      receivedAt: "1970-01-01T00:00:00.000Z",
      dedupeKey: null,
      provenance: { _tag: "human", personId: "teammate", memberId: "group-teammate" },
      chatId: "group-a",
      messageId: "set-message",
    };
    yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json, received_at,
        queued_at, state, wakeup_id)
      VALUES ('set-event', ${orgId}, ${lead}, 'chat.message', 'P0', ${JSON.stringify(asked)}, 0, 0,
        'done', 'set-wake')`;
    yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind,
        author_person_id, author_member_id, author_role, kind, body, mentions_json, status, created_at)
      VALUES ('set-message', ${orgId}, 'group-a', 1, 'human', 'teammate', 'group-teammate',
        'member', 'text', 'remind us to send the report', '[]', 'posted', '1970-01-01T00:00:00.000Z')`;
    yield* sql`UPDATE avalon_chats SET last_seq = 1 WHERE chat_id = 'group-a'`;
    const triggers = yield* TriggerService.AvalonTriggerService;
    yield* triggers.syncItem(here);
    yield* triggers.syncItem(gone);
    yield* triggers.syncItem(partners);
    yield* triggers.syncItem(theirs);
    yield* triggers.syncItem(late);
    yield* triggers.syncItem(unreached);

    // Everyone there sees it, with who asked; only they, the owner or a co-owner stop it.
    const set = Option.getOrThrow(yield* repo.getWidget({ orgId, widgetId: widgetFor("def-s") }));
    assert.equal(set.chatId, "group-a");
    assert.deepStrictEqual((yield* cardOf("def-s")).askedBy, {
      personId: AvalonPersonId.make("teammate"),
      name: "Teammate",
    });
    const chat = yield* Chat.AvalonChatService;
    const undo = (personId: string, itemId = "def-m") =>
      chat.act(
        { _tag: "person", orgId, personId: AvalonPersonId.make(personId) },
        {
          widgetId: widgetFor(itemId),
          revision: 1,
          actionId: "undo",
          value: itemId,
          clientActionId: `undo-${personId}`,
        },
      );
    const refused = yield* undo("bystander").pipe(Effect.flip);
    assert.deepInclude(refused, { reason: "not_allowed", message: AVALON_ASKER_ONLY_REFUSAL });
    yield* undo("partner", "def-c");
    assert.strictEqual((yield* runOf("def-c"))?.state, "undone");
    // The asker may Undo their own; any other tap from them is the company's, so refused.
    const forged = yield* chat
      .act(
        { _tag: "person", orgId, personId: AvalonPersonId.make("teammate") },
        {
          widgetId: widgetFor("def-t"),
          revision: 1,
          actionId: "monday",
          value: "def-t",
          clientActionId: "forged-monday",
        },
      )
      .pipe(Effect.flip);
    assert.deepInclude(forged, { reason: "not_allowed" });
    assert.strictEqual((yield* runOf("def-t"))?.state, "armed");
    yield* undo("teammate", "def-t");
    assert.strictEqual((yield* runOf("def-t"))?.state, "undone");

    yield* tick(dueAt);
    assert.lengthOf(yield* handedReminders(), 0);
    const [posted] = yield* sql<{ kind: string; author: string; body: string }>`SELECT
      kind, author_kind AS author, body FROM avalon_messages
      WHERE org_id = ${orgId} AND chat_id = 'group-a' AND body LIKE 'Reminder: def-s.%' ORDER BY seq`;
    assert.deepStrictEqual(posted, { kind: "system", author: "system", body: "Reminder: def-s." });
    assert.deepStrictEqual((yield* cardOf("def-s")).actions, []);
    const fired = yield* reminderCard("def-s", dueAt);
    assert.equal(fired.chatId, "group-a");
    assert.deepInclude(fired.state, { askedBy: { personId: "teammate", name: "Teammate" } });

    // Someone joined who couldn't read where it was set: the group gets only that it is due, and
    // the teammate the reminder, in her own chat. No turn reads its words for the group.
    yield* join("group-a", "group-latecomer", person("latecomer"));
    yield* tick(dueAt + 30 * 60_000);
    assert.lengthOf(yield* handedReminders(), 0);
    const told = yield* sql<{ chatId: string; body: string }>`SELECT chat_id AS "chatId", body
      FROM avalon_messages WHERE org_id = ${orgId} AND (body LIKE 'A reminder %'
        OR body LIKE 'Reminder: def-w.%') ORDER BY chat_id, seq`;
    assert.lengthOf(told, 2);
    assert.match(told[0]!.body, /^A reminder Teammate set on .* is due\.$/);
    assert.deepInclude(told[0], { chatId: "group-a" });
    assert.deepInclude(told[1], { chatId: "teammate-direct" });
    assert.include(told[1]!.body, "Plans got only that it is due");
    yield* sql`UPDATE avalon_chat_members SET left_at = '1970-01-02T00:00:00.000Z'
      WHERE org_id = ${orgId} AND member_id = 'group-latecomer'`;

    // Its agent left the group: Avalon tells whoever asked, in their own chat, where it was for.
    yield* sql`UPDATE avalon_chat_members SET left_at = '1970-01-02T00:00:00.000Z'
      WHERE org_id = ${orgId} AND member_id = 'group-lead'`;
    yield* tick(dueAt + 60 * 60_000);
    assert.lengthOf(yield* handedReminders(), 0);
    const [moved] = yield* sql<{ chatId: string; body: string }>`SELECT chat_id AS "chatId", body
      FROM avalon_messages WHERE org_id = ${orgId} AND body LIKE 'Reminder: def-m.%' ORDER BY seq`;
    assert.equal(moved?.chatId, "teammate-direct");
    assert.include(moved?.body ?? "", "It was for Plans, which");
    // Bystander has no chat with the agent: the owner gets one bare line, never its words.
    yield* tick(dueAt + 2 * 60 * 60_000);
    const unreachedLines = yield* sql<{ chatId: string; body: string }>`SELECT chat_id AS "chatId",
        body FROM avalon_messages WHERE org_id = ${orgId}
        AND (body LIKE '%def-u%' OR body LIKE 'A reminder Bystander%') ORDER BY seq`;
    assert.lengthOf(unreachedLines, 1);
    assert.deepInclude(unreachedLines[0], { chatId: `chat-${orgId}` });
    assert.match(
      unreachedLines[0]!.body,
      /^A reminder Bystander set on .* for Plans is due, but it couldn't reach them or that chat\.$/,
    );
  }).pipe(Effect.provide(layerFor([here, gone, partners, theirs, late, unreached])));
});

it.effect("a teammate's own reminder comes to them in their chat, never the owner's", () => {
  const remind = makeDeferral("def-t", {
    on_due: "remind",
    chat: AvalonChatId.make("teammate-direct"),
  });
  return Effect.gen(function* () {
    yield* setup();
    const sql = yield* SqlClient.SqlClient;
    const repo = yield* Repository.AvalonChatRepository;
    const lead = AvalonAgentId.make(`lead-${orgId}`);
    yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at,
        time_zone)
      VALUES ('teammate', ${orgId}, 'teammate', 'Teammate', '1970-01-01T00:00:00.000Z',
        'America/New_York')`;
    yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, last_seq, created_at, direct_key)
      VALUES ('teammate-direct', ${orgId}, 'direct', 0, '1970-01-01T00:00:00.000Z',
        ${`teammate:${lead}`})`;
    for (const [memberId, principal] of [
      ["teammate-in-direct", { _tag: "person", personId: AvalonPersonId.make("teammate") }],
      ["lead-in-direct", { _tag: "agent", agentId: lead }],
    ] as const)
      yield* repo.addMember({
        orgId,
        chatId: AvalonChatId.make("teammate-direct"),
        memberId: AvalonMemberId.make(memberId),
        principal,
        role: "member",
        joinedAt: "1970-01-01T00:00:00.000Z",
        leftAt: null,
        mutedUntil: null,
      });
    yield* (yield* TriggerService.AvalonTriggerService).syncItem(remind);
    yield* tick(dueAt);

    const card = yield* reminderCard("def-t", dueAt);
    assert.equal(card.chatId, "teammate-direct");
    assert.notProperty(card.state, "fallback");
    const lines = yield* sql<{ chatId: string; body: string }>`SELECT chat_id AS "chatId", body
      FROM avalon_messages WHERE org_id = ${orgId} AND body LIKE 'Reminder:%' ORDER BY seq`;
    assert.deepStrictEqual(lines, [{ chatId: "teammate-direct", body: "Reminder: def-t." }]);
    const woken = yield* sql`SELECT 1 FROM avalon_events WHERE org_id = ${orgId}
      AND json_extract(json, '$.subject.type') = 'reminder'`;
    assert.lengthOf(woken, 0);
    // Theirs to snooze, to 9:00 tomorrow on their own clock.
    yield* (yield* Chat.AvalonChatService).act(
      { _tag: "person", orgId, personId: AvalonPersonId.make("teammate") },
      {
        widgetId: card.widgetId,
        revision: card.revision,
        actionId: "snooze_tomorrow",
        value: "def-t",
        clientActionId: "snooze-def-t",
      },
    );
    assert.deepInclude((yield* reminderCard("def-t", dueAt)).state, {
      status: "snoozed",
      snoozedUntil: "2026-11-13T14:00:00.000Z",
    });
  }).pipe(Effect.provide(layerFor([remind])));
});

it.effect(
  "a reminder whose wake-up fails falls back to Avalon's line, marked as a fallback",
  () => {
    const remind = makeDeferral("def-r", { on_due: "remind" });
    return Effect.gen(function* () {
      yield* setup();
      const sql = yield* SqlClient.SqlClient;
      yield* (yield* TriggerService.AvalonTriggerService).syncItem(remind);
      yield* tick(dueAt);
      yield* leadWakeup({
        orgId,
        eventId: yield* reminderEvent(),
        chatId: "chat-a",
        status: "failed",
      });
      yield* (yield* LeadDelivery.AvalonLeadDelivery).settle(orgId);

      const card = yield* reminderCard("def-r", dueAt);
      assert.deepInclude(card.state, { status: "due", fallback: true });
      const [line] = yield* sql<{
        body: string;
        kind: string;
      }>`SELECT body, kind FROM avalon_messages
      WHERE org_id = ${orgId} AND message_id = ${card.messageId} ORDER BY seq`;
      assert.equal(line?.kind, "system");
      assert.include(line?.body ?? "", "Reminder: def-r.");
      assert.include(line?.body ?? "", "couldn't write this one, so Avalon Flow sent it.");
    }).pipe(Effect.provide(layerFor([remind])));
  },
);

const nodeGit = Vcs.layer.pipe(Layer.provideMerge(NodeServices.layer));

it.effect.each([
  "set two",
  "move",
  "cancel",
  "cancel before firing",
  "cancel during reconcile",
  "cancel while reconcile holds the lock",
  "sync lost after commit",
  "owner restore",
  "legacy schedule",
] as const)("committed memory arms or disarms immediately: %s", (scenario) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const vcs = yield* Vcs.VcsProcess;
    const root = yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
    const source = `${root}/seed`;
    const remote = `${root}/remote.git`;
    yield* fs.makeDirectory(`${source}/deferrals`, { recursive: true });
    const git = Effect.fn("test.deferralGit")((cwd: string, args: ReadonlyArray<string>) =>
      vcs.run({ operation: "test.deferralGit", command: "git", cwd, args }),
    );
    const oldDue = "2026-11-13T09:00+05:30";
    const monday = "2026-11-16T09:00+05:30";
    const path = "deferrals/def-written.md";
    const content = (fields: Record<string, unknown> = {}) =>
      fixtureItem({
        id: "def-written",
        due: oldDue,
        on_due: "remind",
        owner: "owner",
        chat: "chat-a",
        links: [],
        ...fields,
      });
    const seeded = scenario !== "set two" && scenario !== "legacy schedule";
    yield* git(source, ["init", "-b", "main"]);
    yield* fs.writeFileString(`${source}/rules.md`, "Invented rules.\n");
    const restore = scenario === "owner restore";
    if (seeded)
      yield* fs.writeFileString(
        `${source}/${path}`,
        content(
          restore ? { on_due: "start", links: [issue], invalid_at: "2026-11-08T00:00:00Z" } : {},
        ),
      );
    yield* git(source, ["add", "."]);
    yield* git(source, [
      "-c",
      "user.name=Fixture Bot",
      "-c",
      "user.email=fixture@example.invalid",
      "commit",
      "-m",
      "fixture",
    ]);
    yield* git(root, ["clone", "--bare", "--", source, remote]);
    yield* fs.makeDirectory(`${root}/a`, { recursive: true });
    yield* fs.copy(source, `${root}/a/memory`);

    const config = Layer.succeed(MemoryConfig.MemoryConfig, {
      baseDirectory: root,
      repositories: [{ orgId, repoUrl: remote, path: "a" }],
    });
    const writerLayer = Writer.layer.pipe(
      Layer.provide(Scan.layer),
      Layer.provide(Layer.succeed(Writer.MemoryWriterHooks, { notify: () => Effect.void })),
      Layer.provide(
        Layer.succeed(Writer.MemoryWriterAuthority, {
          resolve: (orgId, wakeupId) =>
            Effect.succeed({
              orgId,
              wakeupId,
              agentId: AvalonAgentId.make("lead-a"),
              level: "L2",
              timeZone: "Asia/Kolkata",
              startedAt: "2026-11-09T09:00:00.000Z",
              eventIds: [],
              sources: new Map([
                ["owner", { saidBy: "owner", trust: "owner", source: "fixture-owner" }],
              ]),
            }),
        }),
      ),
      Layer.provide(Layer.succeed(Memory.MemoryRecoveryHooks, { notify: () => Effect.void })),
      Layer.provide(config),
    );
    const runtime = Layer.merge(writerLayer, Watchdogs.layer).pipe(
      Layer.provideMerge(Layer.succeed(Scheduler.Scheduler, { register: () => Effect.void })),
      Layer.provideMerge(
        layerFor([], {
          memory: memoryLayer.pipe(Layer.provide(config), Layer.provide(nodeGit)),
        }),
      ),
    );
    yield* Effect.gen(function* () {
      yield* setup();
      const sql = yield* SqlClient.SqlClient;
      const writer = yield* Writer.MemoryWriter;
      const memory = yield* Memory.Memory;
      const watchdog = yield* Watchdogs.AvalonWatchdogs;
      yield* memory.prepareWakeup(orgId);
      const stage = (path: string, content: string) =>
        writer.stage(orgId, "wake-write", { path, content, sourceEventId: "owner" });
      const commit = writer.commitWakeup(orgId, "wake-write", "completed");
      const dueTrigger = (id: string) => `deferral:${id}:due`;
      const trigger = Effect.fn("test.committedTrigger")(function* (id: string) {
        const [row] = yield* sql<{ enabled: number; nextRunAt: number | null }>`
            SELECT enabled, next_run_at AS "nextRunAt" FROM avalon_triggers
            WHERE org_id = ${orgId} AND trigger_id = ${id}`;
        return row;
      });

      if (restore) {
        assert.isUndefined(yield* runOf("def-written"));
        assert.deepInclude(
          yield* writer.restore(orgId, { itemId: AvalonMemoryItemId.make("def-written") }),
          {
            restored: true,
          },
        );
        assert.equal((yield* runOf("def-written"))?.state, "armed");
        yield* tick(dueAt);
        assert.equal((yield* runOf("def-written"))?.state, "started");
        assert.lengthOf(yield* starts(), 1);
        return;
      }

      if (seeded) {
        yield* watchdog.run("trigger_reconcile", orgId);
        assert.deepStrictEqual(yield* trigger(dueTrigger("def-written")), {
          enabled: 1,
          nextRunAt: dueAt,
        });
      }

      if (scenario === "legacy schedule") {
        yield* stage(
          "deferrals/sch-written.md",
          content({
            id: "sch-written",
            due: null,
            on_due: undefined,
            what: "Summarize open work",
            every: { at: "08:00", days: [1, 2, 3, 4, 5] },
          }),
        );
        yield* commit;
        assert.deepStrictEqual(yield* trigger(scheduledTaskTriggerId("sch-written")), {
          enabled: 1,
          nextRunAt: Date.parse("2026-11-10T02:30:00Z"),
        });
        return;
      }

      if (scenario === "set two") {
        yield* stage(path, content());
        yield* stage("deferrals/def-start.md", content({ id: "def-start", on_due: "start" }));
        assert.isUndefined(yield* runOf("def-written"));
        yield* commit;
        assert.deepStrictEqual(
          [yield* trigger(dueTrigger("def-written")), yield* trigger(dueTrigger("def-start"))],
          [
            { enabled: 1, nextRunAt: dueAt },
            { enabled: 1, nextRunAt: dueAt },
          ],
        );
        assert.deepStrictEqual(yield* runOf("def-written"), { state: "armed", dueAt });
        assert.deepStrictEqual(yield* runOf("def-start"), { state: "armed", dueAt });
        const rows = sql`SELECT * FROM avalon_triggers WHERE org_id = ${orgId} ORDER BY trigger_id`;
        const runs = sql`SELECT * FROM avalon_deferral_runs WHERE org_id = ${orgId} ORDER BY item_id`;
        const before = { triggers: yield* rows, runs: yield* runs };
        assert.lengthOf(before.triggers, 2);
        assert.lengthOf(before.runs, 2);
        yield* TestClock.adjust("1 minute");
        yield* memory.items(orgId);
        yield* watchdog.run("trigger_reconcile", orgId);
        assert.deepStrictEqual({ triggers: yield* rows, runs: yield* runs }, before);
        yield* tick(dueAt);
        yield* tick(dueAt);
        assert.isEmpty(yield* handedReminders());
        const posts = yield* sql`SELECT message_id FROM avalon_messages WHERE org_id = ${orgId}
          AND widget_id = ${avalonReminderWidgetId(orgId, "def-written", dueAt)} ORDER BY seq`;
        assert.lengthOf(posts, 1);
        return;
      }

      if (scenario === "sync lost after commit") {
        // The head is already synced, so only the watchdog's forced pass can restore the rows.
        yield* sql`DELETE FROM avalon_triggers WHERE org_id = ${orgId}`;
        yield* sql`DELETE FROM avalon_deferral_runs WHERE org_id = ${orgId}`;
        yield* memory.items(orgId);
        assert.isUndefined(yield* trigger(dueTrigger("def-written")));
        yield* watchdog.run("trigger_reconcile", orgId);
        assert.deepStrictEqual(yield* trigger(dueTrigger("def-written")), {
          enabled: 1,
          nextRunAt: dueAt,
        });
        assert.deepStrictEqual(yield* runOf("def-written"), { state: "armed", dueAt });
        return;
      }

      if (scenario === "cancel while reconcile holds the lock") {
        const held = yield* Deferred.make<void>();
        const queued = yield* Deferred.make<void>();
        let committing = false;
        const holdingWatchdog = yield* Effect.service(Watchdogs.AvalonWatchdogs).pipe(
          Effect.provide(Layer.fresh(Watchdogs.layer)),
          Effect.provideService(Memory.Memory, {
            ...memory,
            // Inside the writer lock: the open item is read and not yet re-armed.
            query: (org, query, view) =>
              memory
                .query(org, query, view)
                .pipe(
                  Effect.tap(() =>
                    Deferred.succeed(held, undefined).pipe(Effect.andThen(Deferred.await(queued))),
                  ),
                ),
          }),
        );
        const queuedWriter = yield* Effect.service(Writer.MemoryWriter).pipe(
          Effect.provide(Layer.fresh(writerLayer)),
          Effect.provideService(Memory.Memory, {
            ...memory,
            withWriterLock: (org, effect) =>
              Effect.suspend(() =>
                committing ? Deferred.succeed(queued, undefined) : Effect.void,
              ).pipe(Effect.andThen(memory.withWriterLock(org, effect))),
          }),
        );
        yield* queuedWriter.stage(orgId, "wake-write", {
          path,
          content: content({ status: "cancelled" }),
          sourceEventId: "owner",
        });
        const reconcile = yield* holdingWatchdog
          .run("trigger_reconcile", orgId)
          .pipe(Effect.forkScoped);
        yield* Deferred.await(held);
        committing = true;
        const committed = yield* queuedWriter
          .commitWakeup(orgId, "wake-write", "completed")
          .pipe(Effect.forkScoped);
        yield* Fiber.join(reconcile);
        yield* Fiber.join(committed);
        assert.equal((yield* trigger(dueTrigger("def-written")))?.enabled, 0);
        assert.equal((yield* runOf("def-written"))?.state, "disarmed");
        yield* tick(dueAt);
        assert.deepStrictEqual(yield* handedReminders(), []);
        return;
      }

      yield* stage(path, content({ status: "cancelled" }));
      if (scenario === "move") {
        yield* stage("deferrals/def-monday.md", content({ id: "def-monday", due: monday }));
      }
      if (scenario === "cancel during reconcile") {
        const ready = yield* Deferred.make<void>();
        const proceed = yield* Deferred.make<void>();
        const gate = Deferred.succeed(ready, undefined).pipe(
          Effect.andThen(Deferred.await(proceed)),
        );
        const racingWatchdog = yield* Effect.service(Watchdogs.AvalonWatchdogs).pipe(
          Effect.provide(Layer.fresh(Watchdogs.layer)),
          Effect.provideService(Memory.Memory, {
            ...memory,
            // A reconcile without the writer lock can already have read the old head at this gate.
            query: (org, query, view) =>
              memory.query(org, query, view).pipe(Effect.tap(() => gate)),
            withWriterLock: (org, effect) =>
              gate.pipe(Effect.andThen(memory.withWriterLock(org, effect))),
          }),
        );
        const reconcile = yield* racingWatchdog
          .run("trigger_reconcile", orgId)
          .pipe(Effect.forkScoped);
        yield* Deferred.await(ready);
        yield* commit;
        yield* Deferred.succeed(proceed, undefined);
        yield* Fiber.join(reconcile);
        assert.equal((yield* trigger(dueTrigger("def-written")))?.enabled, 0);
        assert.equal((yield* runOf("def-written"))?.state, "disarmed");
        return;
      }
      yield* commit;

      if (scenario === "move") {
        assert.deepStrictEqual(
          [yield* trigger(dueTrigger("def-written")), yield* trigger(dueTrigger("def-monday"))],
          [
            { enabled: 0, nextRunAt: null },
            { enabled: 1, nextRunAt: Date.parse(monday) },
          ],
        );
      }
      if (scenario !== "cancel before firing") {
        assert.equal((yield* trigger(dueTrigger("def-written")))?.enabled, 0);
        assert.equal((yield* runOf("def-written"))?.state, "disarmed");
      }
      yield* tick(dueAt);
      assert.deepStrictEqual(yield* handedReminders(), []);
    }).pipe(Effect.provide(runtime));
  }).pipe(Effect.provide(nodeGit), Effect.scoped),
);

it.effect("chases through the real memory lock without reading memory inside the write", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const root = yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
    const repository = fakeRepository(fs);
    for (const dir of ["memory", "memory-read"])
      yield* fs.makeDirectory(`${root}/a/${dir}`, { recursive: true });
    const memoryItem = (id: string, due: string, onDue: string) =>
      fixtureItem({
        id,
        due,
        on_due: onDue,
        owner: "owner",
        said_by: "owner",
        chat: "chat-a",
        links: [],
      });
    const defC = memoryItem("def-c", "2026-11-13T09:00+05:30", "chase");
    repository.files.set("deferrals/def-c.md", defC);
    yield* fs.makeDirectory(`${root}/a/memory/deferrals`, { recursive: true });
    yield* fs.writeFileString(`${root}/a/memory/deferrals/def-c.md`, defC);
    const writing: Array<string> = [];
    const spied = Layer.effect(
      Memory.Memory,
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const memory = yield* Memory.Memory;
        // Any memory call while this fiber holds the SQLite writer can deadlock against load.
        const spy = <A, E>(name: string, effect: Effect.Effect<A, E>) =>
          Effect.serviceOption(sql.transactionService).pipe(
            Effect.tap((open) => Effect.sync(() => Option.isSome(open) && writing.push(name))),
            Effect.andThen(effect),
          );
        return Memory.Memory.of({
          ...memory,
          query: (org, q, view) => spy("query", memory.query(org, q, view)),
          readItem: (org, id, view) => spy("readItem", memory.readItem(org, id, view)),
          readItemQuietly: (org, id, view) =>
            spy("readItemQuietly", memory.readItemQuietly(org, id, view)),
          items: (org, view) => spy("items", memory.items(org, view)),
        });
      }),
    ).pipe(
      Layer.provide(Memory.layer),
      Layer.provide(Layer.succeed(Memory.MemoryRecoveryHooks, { notify: () => Effect.void })),
      Layer.provide(TriggerService.syncHooksLayer.pipe(Layer.provide(TriggerService.layer))),
      Layer.provide(
        Layer.succeed(MemoryConfig.MemoryConfig, {
          baseDirectory: root,
          repositories: [{ orgId, repoUrl: "unused", path: "a" }],
        }),
      ),
      Layer.provide(repository.layer),
      Layer.provide(NodeServices.layer),
    );
    yield* Effect.gen(function* () {
      yield* setup();
      const sql = yield* SqlClient.SqlClient;
      const memory = yield* Memory.Memory;
      yield* memory.anchor(orgId, "main", repository.head());
      yield* memory.query(orgId, {});
      assert.equal((yield* runOf("def-c"))?.state, "armed");

      // A new head lands before the chase, so its load re-syncs triggers under the memory lock.
      const defN = memoryItem("def-n", "2026-11-20T09:00+05:30", "remind");
      repository.files.set("deferrals/def-n.md", defN);
      const companyScope = Memory.scopeForBranch("main");
      yield* memory.store!.write(
        { orgId, scopeId: companyScope, path: "deferrals/def-n.md" },
        { content: defN, by: "system", admitted: new Set([companyScope]) },
      );
      yield* memory.record(orgId, "main", yield* memory.anchor(orgId, "main"), repository.commit());
      yield* tick(dueAt);

      assert.equal((yield* runOf("def-c"))?.state, "chased");
      assert.equal((yield* runOf("def-n"))?.state, "armed");
      const pings = yield* sql`SELECT person FROM avalon_ping_items
        WHERE org_id = ${orgId} AND item_id = 'def-c' ORDER BY person`;
      assert.deepStrictEqual(pings, [{ person: "owner-a" }]);

      // An L0 lead's deferral lives only on its shadow branch, and still arms and reminds.
      yield* sql`UPDATE avalon_leads SET level = 'L0' WHERE org_id = ${orgId}`;
      const remindAt = Date.parse("2026-11-14T03:30:00.000Z");
      const defS = fixtureItem({
        id: "def-s",
        title: "Invented stretch",
        due: "2026-11-14T09:00+05:30",
        on_due: "remind",
        chat: "chat-a",
        links: [],
        said_by: "owner",
      });
      repository.files.set("deferrals/def-s.md", defS);
      const shadowScope = Memory.scopeForBranch("kin/shadow/lead-a");
      yield* memory.store!.write(
        { orgId, scopeId: shadowScope, path: "deferrals/def-s.md" },
        { content: defS, by: "system", admitted: new Set([shadowScope]) },
      );
      yield* memory.anchor(orgId, "kin/shadow/lead-a", repository.commit());
      assert.isFalse(
        (yield* memory.query(orgId, { kind: "deferral" })).some((item) => item.id === "def-s"),
      );
      assert.equal((yield* runOf("def-s"))?.state, "armed");
      const [due] = yield* sql<{ nextRunAt: number }>`SELECT next_run_at AS "nextRunAt"
        FROM avalon_triggers WHERE org_id = ${orgId} AND trigger_id = 'deferral:def-s:due'`;
      assert.equal(due?.nextRunAt, remindAt);
      yield* tick(remindAt);
      assert.equal((yield* runOf("def-s"))?.state, "reminded");
      assert.deepStrictEqual(
        (yield* handedReminders()).map((row) => row.itemId),
        ["def-s"],
      );
      assert.deepStrictEqual(writing, []);
    }).pipe(Effect.provide(layerFor([], { memory: spied })));
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect("backs off a failing fire and warns once", () => {
  const remind = makeDeferral("def-r", { on_due: "remind" });
  const failures: Array<string> = [];
  const logger = Logger.layer(
    [
      Logger.make(({ message, logLevel }) => {
        if (String(message).includes("Avalon reminder fire processing failed"))
          failures.push(logLevel);
      }),
    ],
    { mergeWithExisting: false },
  );
  return Effect.gen(function* () {
    yield* setup();
    const sql = yield* SqlClient.SqlClient;
    yield* (yield* TriggerService.AvalonTriggerService).syncItem(remind);
    yield* sql`CREATE TEMP TRIGGER fail_remind BEFORE INSERT ON avalon_lead_deliveries
      BEGIN SELECT RAISE(ABORT, 'fixture failure'); END`;
    for (const seconds of [0, 5, 60, 90, 180]) yield* tick(dueAt + seconds * 1000);
    // Retries at +1 and +3 minutes, each after a longer wait.
    assert.deepStrictEqual(failures, ["Warn", "Debug", "Debug"]);
    yield* sql`DROP TRIGGER fail_remind`;
    yield* tick(dueAt + 400_000);
    assert.lengthOf(failures, 3);
    yield* tick(dueAt + 420_000);
    assert.equal((yield* runOf("def-r"))?.state, "reminded");
    assert.lengthOf(yield* pendingFires(), 0);
  }).pipe(
    Effect.provide(Layer.merge(layerFor([remind]), logger)),
    Effect.provideService(References.MinimumLogLevel, "Debug"),
  );
});

const failingAsk = makeDeferral("def-failing-ask", { on_due: "ask" });

const failDecisionRun = Effect.fn("test.failDecisionRun")(function* () {
  yield* setup();
  yield* (yield* TriggerService.AvalonTriggerService).syncItem(failingAsk);
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TEMP TRIGGER fail_decision_run BEFORE UPDATE OF state ON avalon_deferral_runs
    WHEN NEW.state = 'asked' AND NEW.item_id = 'def-failing-ask'
    BEGIN SELECT RAISE(ABORT, 'fixture failure'); END`;
});

const decisionRetry = Effect.fn("test.decisionRetry")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ attempts: number; retryAt: number | null; outcome: string | null }>`
    SELECT attempts, retry_at AS "retryAt", outcome_json AS outcome FROM avalon_trigger_inbox
    WHERE org_id = ${orgId} AND json_extract(payload_json, '$.payload.subject.itemId') = ${failingAsk.id}
    ORDER BY fire_id`;
  return row;
});

it.effect(
  "retries a failing decision deferral and leaves one owner system notice when it gives up",
  () =>
    Effect.gen(function* () {
      yield* failDecisionRun();
      yield* tick(dueAt);
      assert.deepStrictEqual(yield* decisionRetry(), {
        attempts: 1,
        retryAt: dueAt + 60_000,
        outcome: null,
      });
      yield* tick(dueAt + 5_000);
      assert.equal((yield* decisionRetry())?.attempts, 1);
      yield* tick(dueAt + 60_000);
      assert.deepStrictEqual(yield* decisionRetry(), {
        attempts: 2,
        retryAt: dueAt + 180_000,
        outcome: null,
      });
      const lastTry = dueAt + 24 * 60 * 60_000 + 1;
      yield* tick(lastTry);
      assert.deepStrictEqual(yield* decisionRetry(), {
        attempts: 3,
        retryAt: null,
        outcome: '{"outcome":"failed","reason":"time passed","chatId":"chat-a"}',
      });
      assert.equal((yield* runOf(failingAsk.id))?.state, "armed");
      yield* tick(lastTry + 60_000);
      const sql = yield* SqlClient.SqlClient;
      const notices = yield* sql<{
        kind: string;
        authorKind: string;
        chatId: string;
        body: string;
      }>`
      SELECT kind, author_kind AS "authorKind", chat_id AS "chatId", body FROM avalon_messages
      WHERE org_id = ${orgId} AND message_id LIKE 'deferral-failed:%' ORDER BY message_id`;
      assert.lengthOf(notices, 1);
      assert.deepInclude(notices[0], { kind: "system", authorKind: "system", chatId: "chat-a" });
      assert.include(notices[0]?.body, "I couldn't handle the deferral def-failing-ask due ");
    }).pipe(Effect.provide(layerFor([failingAsk]))),
);

it.effect("a rebuilt handler respects the pending deferral retry and runs it when due", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const dir = yield* fs.makeTempDirectoryScoped({ prefix: "decision-retry-" });
    const database = Sqlite.layerFromPath(path.join(dir, "state.sqlite")).pipe(
      Layer.provide(NodeServices.layer),
      Layer.orDie,
    );
    const runtime = layerFor([failingAsk], { sqlite: database });
    yield* Effect.gen(function* () {
      yield* failDecisionRun();
      yield* tick(dueAt);
    }).pipe(Effect.provide(runtime));

    yield* Effect.gen(function* () {
      yield* tick(dueAt + 5_000);
      assert.deepStrictEqual(yield* decisionRetry(), {
        attempts: 1,
        retryAt: dueAt + 60_000,
        outcome: null,
      });
      assert.equal((yield* runOf(failingAsk.id))?.state, "armed");
      yield* tick(dueAt + 60_000);
      assert.deepStrictEqual(yield* decisionRetry(), {
        attempts: 1,
        retryAt: null,
        outcome: '{"outcome":"posted"}',
      });
      assert.equal((yield* runOf(failingAsk.id))?.state, "asked");
    }).pipe(Effect.provide(runtime));
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect("sweeps pings once a minute unless a chase just put one", () => {
  const chase = makeDeferral("def-c", { on_due: "chase", owner: "owner" });
  const items = [chase];
  const jobs: Effect.Effect<void>[] = [];
  const register: Scheduler.Scheduler["Service"]["register"] = <E, R>(
    name: string,
    work: Effect.Effect<void, E, R>,
  ) =>
    Effect.gen(function* () {
      if (name !== "avalon-deferral-sweep") return;
      const context = yield* Effect.context<R>();
      jobs.push(work.pipe(Effect.provideContext(context), Effect.orDie));
    });
  return Effect.gen(function* () {
    yield* setup();
    const sql = yield* SqlClient.SqlClient;
    const service = yield* TriggerService.AvalonTriggerService;
    yield* service.syncItem(chase);
    assert.lengthOf(jobs, 1);
    const sweep = jobs[0]!;
    yield* TestClock.setTime(dueAt - 5_000);
    yield* sweep;
    yield* tick(dueAt);
    assert.equal((yield* runOf("def-c"))?.state, "chased");
    assert.lengthOf(
      yield* sql`SELECT item_id FROM avalon_ping_ledger WHERE org_id = ${orgId}
        AND item_id = ${chase.id} ORDER BY day`,
      1,
    );

    // Re-chasing with a new due while the first ping is pending asks instead.
    items[0] = makeDeferral("def-c", {
      on_due: "chase",
      owner: "owner",
      due: "2026-11-14T09:00+05:30",
    });
    assert.equal(yield* service.syncItem(items[0]), "armed");
    const nextDay = dueAt + 24 * 60 * 60_000;
    yield* tick(nextDay);
    assert.equal((yield* runOf("def-c"))?.state, "asked");
    assert.include((yield* cardOf("def-c")).text, "I couldn't chase owner");

    items[0] = { ...items[0]!, status: "done" };
    const stopped = sql<{ at: number | null }>`SELECT stopped_at AS at FROM avalon_ping_items
      WHERE org_id = ${orgId} AND item_id = ${chase.id} ORDER BY person`;
    yield* TestClock.setTime(nextDay + 5_000);
    yield* sweep;
    assert.deepStrictEqual(yield* stopped, [{ at: null }]);

    // The standalone sweep closes the completed chase even with a malformed inbox row.
    yield* sql`INSERT INTO avalon_trigger_inbox (fire_id, org_id, payload_json, received_at)
      VALUES ('bad', ${orgId}, '{"payload":{"subject":{"type":"deferral"}}}', 0)`;
    yield* TestClock.setTime(nextDay + 65_000);
    yield* sweep;
    assert.deepStrictEqual(yield* stopped, [{ at: nextDay + 65_000 }]);
  }).pipe(Effect.provide(layerFor(items, { register })));
});

it.effect("a teammate's direct-chat check-back self-wakes only in that same chat", () => {
  const checkBack = makeDeferral("def-self-wake", {
    on_due: "ask",
    trust: "member",
    said_by: "teammate",
    chat: AvalonChatId.make("teammate-direct"),
    source_event: AvalonEventId.make("teammate-said"),
  });
  const archivedCheck = makeDeferral("def-self-archived", {
    on_due: "start",
    trust: "member",
    said_by: "teammate2",
    chat: AvalonChatId.make("teammate-gone"),
    source_event: AvalonEventId.make("teammate-said-gone"),
  });
  return Effect.gen(function* () {
    yield* setup();
    const sql = yield* SqlClient.SqlClient;
    const lead = AvalonAgentId.make(`lead-${orgId}`);
    yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at) VALUES
      ('teammate', ${orgId}, 'teammate', 'Teammate', '1970-01-01T00:00:00.000Z'),
      ('teammate2', ${orgId}, 'teammate2', 'Teammate Two', '1970-01-01T00:00:00.000Z')`;
    yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, title, last_seq, created_at, direct_key, archived_at) VALUES
      ('teammate-direct', ${orgId}, 'direct', NULL, 0, '1970-01-01T00:00:00.000Z', ${`teammate:${lead}`}, NULL),
      ('teammate-gone', ${orgId}, 'direct', NULL, 0, '1970-01-01T00:00:00.000Z', ${`teammate2:${lead}`}, '1970-01-01T00:00:00.000Z')`;
    for (const [chatId, personId] of [
      ["teammate-direct", "teammate"],
      ["teammate-gone", "teammate2"],
    ] as const) {
      yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
        VALUES (${`m-${chatId}-p`}, ${orgId}, ${chatId}, 'person', ${personId}, 'member', '1970-01-01T00:00:00.000Z')`;
      yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, agent_id, role, joined_at)
        VALUES (${`m-${chatId}-a`}, ${orgId}, ${chatId}, 'agent', ${lead}, 'member', '1970-01-01T00:00:00.000Z')`;
    }
    yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json,
        received_at, queued_at, state, wakeup_id) VALUES
      ('teammate-said', ${orgId}, ${lead}, 'chat.message', 'P0', ${JSON.stringify({
        _tag: "chat.message",
        orgId,
        agentId: lead,
        eventId: "teammate-said",
        receivedAt: "1970-01-01T00:00:00.000Z",
        dedupeKey: null,
        provenance: { _tag: "human", personId: "teammate", memberId: "m-teammate" },
        chatId: "teammate-direct",
        messageId: "m-teammate-1",
      })}, 0, 0, 'done', NULL),
      ('teammate-said-gone', ${orgId}, ${lead}, 'chat.message', 'P0', ${JSON.stringify({
        _tag: "chat.message",
        orgId,
        agentId: lead,
        eventId: "teammate-said-gone",
        receivedAt: "1970-01-01T00:00:00.000Z",
        dedupeKey: null,
        provenance: { _tag: "human", personId: "teammate2", memberId: "m-teammate2" },
        chatId: "teammate-gone",
        messageId: "m-teammate-2",
      })}, 0, 0, 'done', NULL)`;
    yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, model, event_ids, started_at, status) VALUES
      ('w-1', ${orgId}, ${lead}, 'test-model', '[]', 0, 'completed'),
      ('w-2', ${orgId}, ${lead}, 'test-model', '[]', 0, 'completed')`;
    yield* sql`INSERT INTO avalon_lead_tool_calls (org_id, wakeup_id, call_key, request_hash) VALUES
      (${orgId}, 'w-1', 'personal-deferral:def-self-wake:teammate-said', 'teammate'),
      (${orgId}, 'w-2', 'personal-deferral:def-self-archived:teammate-said-gone', 'teammate2')`;

    const service = yield* TriggerService.AvalonTriggerService;
    yield* service.syncItem(checkBack);
    yield* service.syncItem(archivedCheck);
    yield* tick(dueAt);

    // Active direct chat self-wakes the lead bound to that exact chat, with no card.
    const woke = yield* sql<{ itemId: string; chatId: string | null; personId: string | null }>`
      SELECT json_extract(json, '$.subject.itemId') AS "itemId",
        json_extract(json, '$.chatId') AS "chatId",
        json_extract(json, '$.origin.personId') AS "personId"
      FROM avalon_events WHERE org_id = ${orgId} AND tag = 'deferral.due'
        AND json_extract(json, '$.subject.type') = 'deferral' ORDER BY "itemId"`;
    assert.deepStrictEqual(woke, [
      { itemId: "def-self-wake", chatId: "teammate-direct", personId: "teammate" },
    ]);
    assert.equal((yield* runOf("def-self-wake"))?.state, "started");
    // Archived direct chat skips cleanly and never posts a card or wakes ownerChat.
    assert.isEmpty(
      yield* sql`SELECT widget_id FROM avalon_widgets WHERE org_id = ${orgId}
        AND widget_id IN (${widgetFor("def-self-wake")}, ${widgetFor("def-self-archived")})`,
    );
  }).pipe(Effect.provide(layerFor([checkBack, archivedCheck])));
});

it.effect(
  "onDue: start auto-starts directly at dueAt with no heads_up and drops orphaned heads_up fires",
  () => {
    const start = makeDeferral("def-auto", { links: [issue] });
    return Effect.gen(function* () {
      yield* setup();
      const sql = yield* SqlClient.SqlClient;
      const service = yield* TriggerService.AvalonTriggerService;
      yield* service.syncItem(start);
      // Only a due trigger is armed; no heads_up phase.
      assert.deepStrictEqual(yield* triggersOf(), [
        { id: "deferral:def-auto:due", enabled: 1, nextRunAt: dueAt },
      ]);
      // An orphaned pre-deployment heads_up fire is dropped cleanly as a no-op.
      yield* sql`INSERT INTO avalon_triggers (trigger_id, org_id, subject_json, schedule_json, time_zone,
          enabled, next_run_at, last_fire_id, created_at, updated_at)
        VALUES ('deferral:def-auto:heads_up', ${orgId},
          ${JSON.stringify({ type: "deferral", itemId: "def-auto", phase: "heads_up" })},
          ${JSON.stringify({ type: "once", runAt: DateTime.formatIso(DateTime.makeUnsafe(headsUpAt)) })},
          'Asia/Kolkata', 1, ${headsUpAt}, NULL, 0, 0)`;
      yield* tick(headsUpAt);
      assert.equal((yield* runOf("def-auto"))?.state, "armed");
      assert.isEmpty(yield* starts());
      assert.isEmpty(yield* pendingFires());
      // At dueAt, it wakes the lead directly without asking.
      yield* tick(dueAt);
      assert.equal((yield* runOf("def-auto"))?.state, "started");
      assert.lengthOf(yield* starts(), 1);
      assert.deepInclude(yield* cardOf("def-auto"), {
        phase: "started",
        closed: "started",
        actions: [],
      });
    }).pipe(Effect.provide(layerFor([start])));
  },
);

it.effect("hidden sidebar sections do not block due reminders or deferred starts", () => {
  const reminder = makeDeferral("def-rem-sec", {
    title: "Follow up on jobs:1",
    on_due: "remind",
  });
  const start = makeDeferral("def-start-sec", {
    title: "Start work on jobs:1",
    links: ["jobs:1"],
    on_due: "start",
  });
  return Effect.gen(function* () {
    yield* setup();
    yield* lateJob();
    const service = yield* TriggerService.AvalonTriggerService;
    yield* service.syncItem(reminder);
    yield* service.syncItem(start);
    yield* sectionOff("money");
    yield* tick(dueAt);
    assert.deepStrictEqual(yield* handedReminders(), [{ itemId: reminder.id, lateByMs: 0 }]);
    assert.equal((yield* runOf(start.id))?.state, "started");
    assert.lengthOf(yield* starts(), 1);
  }).pipe(Effect.provide(layerFor([reminder, start])));
});

const personalStart = Effect.fn("test.personalStart")(function* (access: "member" | "co_owner") {
  const lead = `lead-${orgId}`;
  yield* setup();
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, access, created_at)
      VALUES ('teammate', ${orgId}, 'teammate', 'Teammate', ${access}, 0)`;
  yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, direct_key, last_seq, created_at)
      VALUES ('teammate-direct', ${orgId}, 'direct', ${`teammate:${lead}`}, 0, '1970-01-01T00:00:00.000Z')`;
  yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
      VALUES ('m-teammate', ${orgId}, 'teammate-direct', 'person', 'teammate', 'member', '1970-01-01T00:00:00.000Z')`;
  yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, model, event_ids, started_at, status)
      VALUES ('w-member-set', ${orgId}, ${lead}, 'test-model', '[]', 0, 'completed')`;
  yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json, received_at, queued_at, state, wakeup_id)
      VALUES ('teammate-said', ${orgId}, ${lead}, 'chat.message', 'P0', ${JSON.stringify({
        _tag: "chat.message",
        orgId,
        agentId: lead,
        eventId: "teammate-said",
        receivedAt: "1970-01-01T00:00:00.000Z",
        dedupeKey: null,
        provenance: { _tag: "human", personId: "teammate", memberId: "m-teammate" },
        chatId: "teammate-direct",
        messageId: "m-teammate-1",
      })}, 0, 0, 'done', 'w-member-set')`;
  if (access === "member")
    yield* sql`INSERT INTO avalon_lead_tool_calls (org_id, wakeup_id, call_key, request_hash)
      VALUES (${orgId}, 'w-member-set', 'personal-deferral:def-member-start:teammate-said', 'teammate')`;
});

it.effect.each(["co_owner", "member", "archived"] as const)(
  "failed private reminders and decisions tell only the setter once: %s",
  (lane) => {
    const kinds = lane === "member" ? (["start"] as const) : (["remind", "ask"] as const);
    const items = kinds.map((on_due) =>
      makeDeferral(on_due === "start" ? "def-member-start" : `def-private-${on_due}`, {
        trust: lane === "member" ? "member" : "owner",
        title: `Renewal 9911 ${on_due}`,
        on_due,
        said_by: "teammate",
        chat: AvalonChatId.make("teammate-direct"),
        source_event: AvalonEventId.make("teammate-said"),
      }),
    );
    return Effect.gen(function* () {
      yield* personalStart(lane === "member" ? "member" : "co_owner");
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE avalon_people SET time_zone='Europe/London' WHERE person_id='teammate'`;
      if (lane !== "member")
        yield* sql`INSERT INTO avalon_private_turns (org_id, wakeup_id, person_id, marked_at)
          VALUES (${orgId}, 'w-member-set', 'teammate', 0)`;
      const service = yield* TriggerService.AvalonTriggerService;
      for (const entry of items) yield* service.syncItem(entry);
      yield* sql`CREATE TEMP TRIGGER fail_private BEFORE UPDATE OF state ON avalon_deferral_runs
          WHEN NEW.state IN ('asked', 'reminded', 'started')
          BEGIN SELECT RAISE(ABORT, 'fixture failure'); END`;
      yield* tick(dueAt);
      if (lane === "archived")
        yield* sql`UPDATE avalon_chats SET archived_at=1 WHERE chat_id='teammate-direct'`;
      yield* tick(dueAt + 24 * 60 * 60_000 + 1);
      yield* tick(dueAt + 25 * 60 * 60_000);
      const lines = yield* sql`SELECT chat_id, body FROM avalon_messages
          WHERE org_id = ${orgId} AND body LIKE '%Renewal 9911%' AND kind = 'system' ORDER BY body`;
      assert.deepStrictEqual(
        lines,
        lane === "archived"
          ? []
          : [...kinds].sort().map((kind) => ({
              chat_id: "teammate-direct",
              body:
                kind === "remind"
                  ? 'Reminder "Renewal 9911 remind" did not run.'
                  : `I couldn't handle the deferral Renewal 9911 ${kind} due Fri, 13 Nov, 3:30 am.`,
            })),
      );
    }).pipe(
      Effect.provide(layerFor(items, { sqlite: makeMigratedSqliteLayer({ storage: "file" }) })),
    );
  },
);

it.effect(
  "a member's deferred start runs in a shared turn and cannot use owner-level tools",
  () => {
    const lead = `lead-${orgId}`;
    const memberStart = makeDeferral("def-member-start", {
      trust: "member",
      said_by: "teammate",
      chat: AvalonChatId.make("teammate-direct"),
      source_event: AvalonEventId.make("teammate-said"),
      on_due: "start",
    });
    return Effect.gen(function* () {
      yield* personalStart("member");
      yield* (yield* TriggerService.AvalonTriggerService).syncItem(memberStart);
      yield* tick(dueAt);
      assert.equal((yield* runOf("def-member-start"))?.state, "started");

      const queue = yield* Queue.AvalonEventQueue;
      const wakeupId = AvalonWakeupId.make("wake-member-start");
      yield* TestClock.adjust("20 seconds");
      const claimed = yield* Effect.scoped(
        queue.claim({ orgId, agentId: AvalonAgentId.make(lead), wakeupId, model: "fixture" }),
      );
      assert.lengthOf(claimed, 1);
      const turn = { orgId, agentId: AvalonAgentId.make(lead), wakeupId };
      assert.equal(yield* effectiveAudience(turn), "shared");
      assert.isFalse(yield* toolAdmitted(turn, "payment_record", {}));
      assert.isFalse(yield* toolAdmitted(turn, "company_profile", {}));
    }).pipe(Effect.provide(layerFor([memberStart])));
  },
);

it.effect(
  "Start again on a cancelled or undone card is its setter's or the owner level's; a teammate who sees it is refused",
  () => {
    const asked = makeDeferral("def-2", { on_due: "ask", due: "2026-11-12T09:00+05:30" });
    return Effect.gen(function* () {
      yield* setup();
      const repo = yield* Repository.AvalonChatRepository;
      const service = yield* TriggerService.AvalonTriggerService;
      yield* service.syncItem(deferral);
      yield* service.syncItem(asked);
      // Fire the asked card while chat-a is still owner-only, then bring teammate arjun in.
      yield* tick(Date.parse("2026-11-12T03:30:00.000Z"));
      yield* joinChat("arjun", "member");
      const closedAtOf = (id: string) =>
        repo
          .getWidget({ orgId, widgetId: widgetFor(id) })
          .pipe(Effect.map((w) => Option.getOrThrow(w).closedAt));

      // Undo from the confirm card closes it as undone; teammate in the chat taps Start again.
      assert.equal(outcome(yield* tap("undo")), "ok");
      assert.equal((yield* runOf("def-1"))?.state, "undone");
      assert.equal((yield* cardOf("def-1")).closed, "undone");
      assert.isNotNull(yield* closedAtOf("def-1"));

      assert.equal(outcome(yield* tap("start_again", "arjun", "def-1")), "not_allowed");
      assert.equal((yield* runOf("def-1"))?.state, "undone");
      assert.equal(outcome(yield* tap("start_again", `owner-${orgId}`, "def-1")), "ok");
      assert.equal((yield* runOf("def-1"))?.state, "armed");
      assert.isNull(yield* closedAtOf("def-1"));
      assert.deepStrictEqual((yield* cardOf("def-1")).actions, ["undo"]);

      // Cancel from an asked card closes it as cancelled; teammate can tap Start again too.
      assert.equal(outcome(yield* tap("cancel", `owner-${orgId}`, "def-2")), "ok");
      assert.equal((yield* runOf("def-2"))?.state, "undone");
      assert.equal((yield* cardOf("def-2")).closed, "cancelled");
      assert.isNotNull(yield* closedAtOf("def-2"));

      assert.equal(outcome(yield* tap("start_again", "arjun", "def-2")), "not_allowed");
      assert.equal(outcome(yield* tap("start_again", `owner-${orgId}`, "def-2")), "ok");
      assert.equal((yield* runOf("def-2"))?.state, "armed");
      assert.isNull(yield* closedAtOf("def-2"));
    }).pipe(Effect.provide(layerFor([deferral, asked])));
  },
);

it.effect.each(["start", "chase"] as const)(
  "a teammate can't start the owner's cancelled %s follow-up from its card; one started again by a teammate runs at their level",
  (onDue) => {
    const followUp = makeDeferral("def-1", { on_due: onDue });
    return Effect.gen(function* () {
      yield* setup();
      const sql = yield* SqlClient.SqlClient;
      yield* (yield* TriggerService.AvalonTriggerService).syncItem(followUp);
      yield* joinChat("arjun", "member");
      // The owner set it and cancels it; a teammate who only sees it can't start it again.
      assert.equal(outcome(yield* tap("undo")), "ok");
      assert.equal(outcome(yield* tap("start_again", "arjun")), "not_allowed");
      assert.equal((yield* runOf("def-1"))?.state, "undone");
      // Restarted under a teammate's name (their own follow-up, say): it carries their reach.
      assert.isTrue(
        yield* TriggerService.rearmDeferralRun({
          orgId,
          itemId: AvalonMemoryItemId.make("def-1"),
          now: startsAt,
          restartedBy: AvalonPersonId.make("arjun"),
        }),
      );
      const [restart] = yield* sql<{ by: string | null }>`SELECT
          json_extract(snapshot_json, '$.restartedBy') AS by
        FROM avalon_deferral_runs WHERE org_id = ${orgId} AND item_id = 'def-1'`;
      assert.equal(restart?.by, "arjun");
      // The fixture's join skips moving the owner's cards out, so the teammate leaves before due.
      yield* sql`UPDATE avalon_chat_members SET left_at = '2026-11-08T00:00:00.000Z'
        WHERE org_id = ${orgId} AND member_id = 'member-arjun'`;
      yield* tick(dueAt);
      // When due it runs at the teammate's level, never the owner's who set it: a start is not
      // theirs to begin, so it asks an owner; a chase still chases.
      assert.deepStrictEqual(yield* starts(), []);
      assert.equal((yield* runOf("def-1"))?.state, onDue === "start" ? "asked" : "chased");
      if (onDue === "start")
        assert.isTrue((yield* cardOf("def-1")).actions?.some((action) => action === "start_now"));
    }).pipe(Effect.provide(layerFor([followUp])));
  },
);

/** The owner's follow-up, cancelled, then started again by `personId` through the list's path. */
const restartedBy = Effect.fn("test.restartedBy")(function* (itemId: string, personId: string) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, access, created_at)
    VALUES (${personId}, ${orgId}, ${personId}, ${personId}, 'member', 0)
    ON CONFLICT DO NOTHING`;
  const id = AvalonMemoryItemId.make(itemId);
  assert.isTrue(
    yield* sql.withTransaction(
      TriggerService.cancelDeferralRun({ orgId, itemId: id, now: startsAt }),
    ),
  );
  assert.isTrue(
    yield* TriggerService.rearmDeferralRun({
      orgId,
      itemId: id,
      now: startsAt,
      restartedBy: AvalonPersonId.make(personId),
    }),
  );
});

it.effect("a teammate's restart of the owner's reminder reminds with the teammate's reach", () => {
  const reminder = makeDeferral("def-1", { on_due: "remind" });
  return Effect.gen(function* () {
    yield* setup();
    const sql = yield* SqlClient.SqlClient;
    yield* (yield* TriggerService.AvalonTriggerService).syncItem(reminder);
    yield* restartedBy("def-1", "arjun");
    yield* tick(dueAt);
    const handed = yield* sql<{ personId: string | null }>`SELECT
        json_extract(json, '$.origin.personId') AS "personId"
      FROM avalon_events WHERE org_id = ${orgId} AND tag = 'deferral.due'
        AND json_extract(json, '$.subject.itemId') = 'def-1'`;
    assert.deepStrictEqual(handed, [{ personId: "arjun" }]);
  }).pipe(Effect.provide(layerFor([reminder])));
});

it.effect(
  "a teammate's restart of a group's own reminder hands it on with the teammate's reach",
  () => {
    const reminder = makeDeferral("def-g", {
      on_due: "remind",
      chat: AvalonChatId.make("group-a"),
      source_event: AvalonEventId.make("set-event"),
      said_by: "owner",
      for_chat: true,
    });
    return Effect.gen(function* () {
      yield* setup();
      const sql = yield* SqlClient.SqlClient;
      const repo = yield* Repository.AvalonChatRepository;
      const lead = AvalonAgentId.make(`lead-${orgId}`);
      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, access, created_at)
      VALUES ('arjun', ${orgId}, 'arjun', 'Arjun', 'member', 0)`;
      yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, title, last_seq, created_at, direct_key)
      VALUES ('group-a', ${orgId}, 'team_group', 'Plans', 0, '1970-01-01T00:00:00.000Z', NULL)`;
      for (const [memberId, principal] of [
        ["group-owner", { _tag: "person", personId: AvalonPersonId.make(`owner-${orgId}`) }],
        ["group-lead", { _tag: "agent", agentId: lead }],
        ["group-arjun", { _tag: "person", personId: AvalonPersonId.make("arjun") }],
      ] as const)
        yield* repo.addMember({
          orgId,
          chatId: AvalonChatId.make("group-a"),
          memberId: AvalonMemberId.make(memberId),
          principal,
          role: "member",
          joinedAt: "1970-01-01T00:00:00.000Z",
          leftAt: null,
          mutedUntil: null,
        });
      const asked = {
        _tag: "chat.message",
        orgId,
        agentId: lead,
        eventId: "set-event",
        receivedAt: "1970-01-01T00:00:00.000Z",
        dedupeKey: null,
        provenance: { _tag: "human", personId: `owner-${orgId}`, memberId: "group-owner" },
        chatId: "group-a",
        messageId: "set-message",
      };
      // The owner asked in the group, which everyone there read: a shared turn.
      yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, model, started_at, status,
        event_ids, audience) VALUES ('set-wake', ${orgId}, ${lead}, 'test', 0, 'completed',
        '["set-event"]', 'shared')`;
      yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json, received_at,
        queued_at, state, wakeup_id)
      VALUES ('set-event', ${orgId}, ${lead}, 'chat.message', 'P0', ${JSON.stringify(asked)}, 0, 0,
        'done', 'set-wake')`;
      yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind,
        author_person_id, author_member_id, author_role, kind, body, mentions_json, status, created_at)
      VALUES ('set-message', ${orgId}, 'group-a', 1, 'human', ${`owner-${orgId}`}, 'group-owner',
        'owner', 'text', 'remind us to send the report', '[]', 'posted', '1970-01-01T00:00:00.000Z')`;
      yield* sql`UPDATE avalon_chats SET last_seq = 1 WHERE chat_id = 'group-a'`;
      yield* (yield* TriggerService.AvalonTriggerService).syncItem(reminder);
      // With no row in Scheduled to fix its words, the lead writes it in the group.
      yield* sql`DELETE FROM avalon_scheduled_memory WHERE org_id = ${orgId} AND item_id = 'def-g'`;
      yield* restartedBy("def-g", "arjun");
      yield* tick(dueAt);
      const handed = yield* sql<{ personId: string | null; chatId: string | null }>`SELECT
        json_extract(json, '$.origin.personId') AS "personId",
        json_extract(json, '$.origin.chatId') AS "chatId"
      FROM avalon_events WHERE org_id = ${orgId} AND tag = 'deferral.due'
        AND json_extract(json, '$.subject.type') = 'reminder'
        AND json_extract(json, '$.subject.itemId') = 'def-g'`;
      assert.deepStrictEqual(handed, [{ personId: "arjun", chatId: "group-a" }]);
    }).pipe(Effect.provide(layerFor([reminder])));
  },
);

it.effect.each(["start", "remind", "chase"] as const)(
  "a %s follow-up started again by someone since removed from the company doesn't fire",
  (onDue) => {
    const followUp = makeDeferral("def-1", { on_due: onDue });
    return Effect.gen(function* () {
      yield* setup();
      const sql = yield* SqlClient.SqlClient;
      yield* (yield* TriggerService.AvalonTriggerService).syncItem(followUp);
      yield* restartedBy("def-1", "arjun");
      yield* sql`UPDATE avalon_people SET removed_at = 1 WHERE org_id = ${orgId} AND person_id = 'arjun'`;
      yield* tick(dueAt);
      assert.deepStrictEqual(
        yield* sql`SELECT 1 FROM avalon_events WHERE org_id = ${orgId} AND tag = 'deferral.due'`,
        [],
      );
      // Back to stopped, where anyone who sees it may start it again.
      assert.equal((yield* runOf("def-1"))?.state, "undone");
    }).pipe(Effect.provide(layerFor([followUp])));
  },
);

it.effect("Start again on a follow-up card goes through the follow-up list's checks", () => {
  const hiddenSubject = makeDeferral("def-1", { title: "Check the draft", links: ["jobs:2"] });
  const closedSubject = makeDeferral("def-2", {
    title: "Check the draft again",
    links: ["jobs:1"],
    due: "2026-11-13T10:00+05:30",
  });
  const hiddenDoc = makeDeferral("def-3", {
    title: "Check the draft once more",
    links: ["D-2"],
    due: "2026-11-13T11:00+05:30",
  });
  return Effect.gen(function* () {
    yield* setup();
    const sql = yield* SqlClient.SqlClient;
    const service = yield* TriggerService.AvalonTriggerService;
    yield* service.syncItem(hiddenSubject);
    yield* service.syncItem(closedSubject);
    yield* service.syncItem(hiddenDoc);
    yield* joinChat("arjun", "member");
    const by = `owner-${orgId}`;
    yield* publishJobs(orgId, by, { arjun: "crew" });
    const open = yield* addJob(orgId, by, { what: "Invented open", holder: by });
    yield* addJob(orgId, by, { what: "Invented hidden", holder: by, hidden: "yes" });
    assert.equal(outcome(yield* tap("undo", `owner-${orgId}`, "def-1")), "ok");
    assert.equal(outcome(yield* tap("undo", `owner-${orgId}`, "def-2")), "ok");
    yield* sql`INSERT INTO avalon_docs (org_id, record_id, key, title, owner_kind, owner_id, sensitive,
        created_by_kind, origin_key, created_at, updated_at)
      VALUES (${orgId}, 'invented-doc', 'D-2', 'Invented terms', 'person', ${`owner-${orgId}`}, 1,
        'person', 'invented-doc', 0, 0)`;
    assert.equal(outcome(yield* tap("undo", `owner-${orgId}`, "def-3")), "ok");
    assert.equal(outcome(yield* tap("start_again", "arjun", "def-3")), "not_found");

    // Its subject is a record the teammate can't see: as the list, no such follow-up for them.
    assert.equal(outcome(yield* tap("start_again", "arjun", "def-1")), "not_found");
    assert.equal((yield* runOf("def-1"))?.state, "undone");

    // Its subject closed since: nothing starts, and the tap says so.
    yield* finishJob(orgId, by, open);
    const closed = yield* tap("start_again", `owner-${orgId}`, "def-2");
    assert.equal(outcome(closed), "invalid_state");
    if (closed._tag === "Failure" && closed.failure._tag === "AvalonChatError")
      assert.equal(closed.failure.message, "This follow-up can't be started again.");
    assert.equal((yield* runOf("def-2"))?.state, "undone");
  }).pipe(Effect.provide(layerFor([hiddenSubject, closedSubject, hiddenDoc])));
});

it.effect(
  "a follow-up deleted from Scheduled closes its card, and Start again on the card brings it back to Scheduled and fires",
  () => {
    const reminder = makeDeferral("def-1", { said_by: `owner-${orgId}` });
    const scheduled = scheduledId("once", "def-1");
    return Effect.gen(function* () {
      yield* setup();
      const sql = yield* SqlClient.SqlClient;
      const service = yield* Scheduled.AvalonScheduled;
      const owner = {
        _tag: "person",
        orgId,
        personId: AvalonPersonId.make(`owner-${orgId}`),
      } as const;
      const inScheduled = () =>
        scheduleRows(sql, orgId, { id: scheduled }).pipe(Effect.map((rows) => rows.length === 1));
      yield* (yield* TriggerService.AvalonTriggerService).syncItem(reminder);
      assert.isTrue(yield* inScheduled());
      assert.deepStrictEqual((yield* cardOf("def-1")).actions, ["undo"]);

      for (const round of [1, 2]) {
        // Deleted: gone from Scheduled, and the card says so and offers Start again.
        yield* service.delete(owner, { orgId, id: scheduled });
        assert.isFalse(yield* inScheduled(), `round ${round}: deleted`);
        assert.equal((yield* runOf("def-1"))?.state, "undone");
        assert.equal((yield* cardOf("def-1")).closed, "cancelled");
        assert.equal(outcome(yield* tap("undo")), "invalid_state");
        // Started again from the card: back in Scheduled, its card open with Undo.
        assert.equal(outcome(yield* tap("start_again")), "ok");
        assert.isTrue(yield* inScheduled(), `round ${round}: back`);
        assert.equal((yield* runOf("def-1"))?.state, "armed");
        assert.isUndefined((yield* cardOf("def-1")).closed);
      }
      yield* tick(dueAt);
      assert.lengthOf(yield* starts(), 1);
    }).pipe(
      Effect.provide(
        Scheduled.layer.pipe(
          Layer.provideMerge(Native.layer.pipe(Layer.provideMerge(bindNative))),
          Layer.provideMerge(layerFor([reminder])),
        ),
      ),
    );
  },
);

it.effect(
  "when whoever started a follow-up again leaves, its card closes with Start again, and someone still here can use it",
  () => {
    const followUp = makeDeferral("def-1");
    return Effect.gen(function* () {
      yield* setup();
      const sql = yield* SqlClient.SqlClient;
      yield* (yield* TriggerService.AvalonTriggerService).syncItem(followUp);
      yield* joinChat("arjun", "member");
      assert.equal(outcome(yield* tap("undo")), "ok");
      // Started again under Arjun's name, as a follow-up he set would be.
      assert.isTrue(
        yield* TriggerService.rearmDeferralRun({
          orgId,
          itemId: AvalonMemoryItemId.make("def-1"),
          now: startsAt,
          restartedBy: AvalonPersonId.make("arjun"),
        }),
      );
      // Removed from the company, which also takes them out of its chats.
      yield* sql`UPDATE avalon_people SET removed_at = 1 WHERE org_id = ${orgId} AND person_id = 'arjun'`;
      yield* sql`UPDATE avalon_chat_members SET left_at = '2026-11-12T00:00:00.000Z'
        WHERE org_id = ${orgId} AND person_id = 'arjun'`;
      yield* tick(dueAt);
      assert.deepStrictEqual(yield* starts(), []);
      assert.equal((yield* runOf("def-1"))?.state, "undone");
      const card = yield* cardOf("def-1");
      assert.include(["cancelled", "undone"], card.closed);
      assert.deepStrictEqual(card.actions, ["start_again"]);
      assert.equal(outcome(yield* tap("undo")), "invalid_state");
      assert.equal(outcome(yield* tap("start_again")), "ok");
      assert.equal((yield* runOf("def-1"))?.state, "armed");
      // Started again after its due time had already fired once: it fires now, once.
      yield* tick(dueAt + 60_000);
      assert.lengthOf(yield* starts(), 1);
      yield* tick(dueAt + 180_000);
      assert.lengthOf(yield* starts(), 1);
    }).pipe(Effect.provide(layerFor([followUp])));
  },
);

const withScheduled = (items: ReadonlyArray<MemoryItemHead>) =>
  Scheduled.layer.pipe(
    Layer.provideMerge(Native.layer.pipe(Layer.provideMerge(bindNative))),
    Layer.provideMerge(layerFor(items)),
  );
const ownerCaller = {
  _tag: "person",
  orgId,
  personId: AvalonPersonId.make(`owner-${orgId}`),
} as const;
/** How many times the item's due trigger fired: one ledger row per firing. */
const firings = Effect.fn("test.deferralFirings")(function* (itemId: string) {
  const sql = yield* SqlClient.SqlClient;
  return (
    (yield* sql<{ n: number }>`SELECT COUNT(*) AS n FROM avalon_trigger_inbox
    WHERE org_id = ${orgId} AND fire_id LIKE ${`deferral:${itemId}:due:%`}`)[0]?.n ?? 0
  );
});

it.effect(
  "deleting a finished follow-up from Scheduled leaves its run and its Started card as they are",
  () => {
    const followUp = makeDeferral("def-1", { said_by: `owner-${orgId}` });
    return Effect.gen(function* () {
      yield* setup();
      yield* (yield* TriggerService.AvalonTriggerService).syncItem(followUp);
      yield* tick(dueAt);
      assert.equal((yield* runOf("def-1"))?.state, "started");
      const before = yield* cardOf("def-1");
      yield* (yield* Scheduled.AvalonScheduled).delete(ownerCaller, {
        orgId,
        id: scheduledId("once", "def-1"),
      });
      assert.equal((yield* runOf("def-1"))?.state, "started");
      const after = yield* cardOf("def-1");
      assert.equal(after.closed, "started");
      assert.notInclude(after.actions ?? [], "start_again");
      assert.equal(after.revision, before.revision);
    }).pipe(Effect.provide(withScheduled([followUp])));
  },
);

it.effect.each(["monday", "cancel", "delete in Scheduled"] as const)(
  "work that asks at its time waits for the owner in Scheduled and on Home until %s",
  (answer) => {
    const id = scheduledId("once", "def-1");
    const waits = makeDeferral("def-1", { said_by: `owner-${orgId}` });
    return Effect.gen(function* () {
      // Its agent may not start work, so its time comes and the card it was set with asks.
      yield* setup("L1");
      const repo = yield* Repository.AvalonChatRepository;
      const service = yield* Scheduled.AvalonScheduled;
      const mine = Effect.fn("test.mine")(function* () {
        return (yield* service.list(ownerCaller, { orgId, scope: "mine" })).items.find(
          (one) => one.id === id,
        );
      });
      const home = () => repo.listOpenWaiting(ownerCaller);
      yield* (yield* TriggerService.AvalonTriggerService).syncItem(waits);
      const before = yield* repo.getWidget({ orgId, widgetId });
      assert.deepStrictEqual(Option.getOrThrow(before).awaiting, []);
      assert.notProperty(yield* mine(), "decision");
      assert.isEmpty(yield* home());

      yield* tick(dueAt);
      assert.equal((yield* cardOf("def-1")).phase, "asked");
      const widget = Option.getOrThrow(yield* repo.getWidget({ orgId, widgetId }));
      // What a notice goes by: whom the card waits for.
      assert.deepStrictEqual(widget.awaiting, [ownerCaller.personId]);
      const listed = yield* mine();
      assert.deepInclude(listed, {
        completed: false,
        nextAt: iso(dueAt),
        decision: { card: { chatId: widget.chatId, messageId: widget.messageId } },
      });
      assert.deepInclude(listed?.can, { pause: false, runNow: false, edit: false, delete: true });
      const [row, ...more] = yield* home();
      assert.isEmpty(more);
      assert.deepInclude(row, {
        reason: "decision",
        question: waits.title,
        chatId: widget.chatId,
        messageId: widget.messageId,
        widgetId,
      });

      if (answer === "delete in Scheduled") yield* service.delete(ownerCaller, { orgId, id });
      else assert.equal(outcome(yield* tap(answer)), "ok");
      assert.isEmpty(yield* home());
      assert.deepStrictEqual(
        Option.getOrThrow(yield* repo.getWidget({ orgId, widgetId })).awaiting,
        [],
      );
      assert.isUndefined((yield* mine())?.decision);
      if (answer !== "monday") return;
      // It still can't start: it asks again, as one row.
      yield* tick(nextMonday);
      assert.lengthOf(yield* home(), 1);
      assert.isDefined((yield* mine())?.decision);
    }).pipe(Effect.provide(withScheduled([waits])));
  },
);

it.effect("a decision waits only for those who may answer it, and tells nobody else", () => {
  const waits = makeDeferral("def-1", { said_by: `owner-${orgId}` });
  return Effect.gen(function* () {
    yield* setup("L1");
    const repo = yield* Repository.AvalonChatRepository;
    const service = yield* Scheduled.AvalonScheduled;
    const sql = yield* SqlClient.SqlClient;
    yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, access, created_at)
      VALUES ('partner', ${orgId}, 'partner', 'partner', 'co_owner', 0)`;
    const mate = { orgId, personId: AvalonPersonId.make("mate") };
    const partner = { _tag: "person", orgId, personId: AvalonPersonId.make("partner") } as const;
    yield* (yield* TriggerService.AvalonTriggerService).syncItem(waits);
    yield* tick(dueAt);
    yield* joinChat("mate", "member");
    assert.lengthOf(yield* repo.listOpenWaiting(ownerCaller), 1);
    assert.isEmpty(yield* repo.listOpenWaiting(mate));
    // A co-owner outside the chat sees it in everyone's Scheduled, as today, with no way to answer.
    assert.isEmpty(yield* repo.listOwnersOpenWaiting(partner));
    const seen = (yield* service.list(partner, { orgId, scope: "everyone" })).items.find(
      (one) => one.id === scheduledId("once", "def-1"),
    );
    assert.deepStrictEqual(seen?.decision, { card: null });

    // Sharing that chat moves the card to its agent's own chat with the owner, and the wait with it.
    yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, last_seq, created_at, direct_key)
      VALUES ('own-a', ${orgId}, 'direct', 0, '1970-01-01T00:00:00.000Z', 'own-a')`;
    yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id,
        role, joined_at)
      VALUES ('owner-own-a', ${orgId}, 'own-a', 'person', ${ownerCaller.personId}, 'owner',
        '2026-11-07T00:00:00.000Z')`;
    yield* sql`UPDATE avalon_leads SET owner_chat_id = 'own-a' WHERE org_id = ${orgId}`;
    yield* sql`UPDATE avalon_chats SET shared_from_seq = last_seq + 1 WHERE chat_id = 'chat-a'`;
    yield* settleCards({ orgId, chatId: "chat-a" }).pipe(Effect.provide(Hub.layer));
    const moved = Option.getOrThrow(yield* repo.getWidget({ orgId, widgetId }));
    assert.equal(moved.chatId, "own-a");
    assert.deepStrictEqual(moved.awaiting, [ownerCaller.personId]);
    const places = (yield* repo.listOpenWaiting(ownerCaller)).map((one) => [
      one.chatId,
      one.messageId,
    ]);
    assert.deepStrictEqual(places, [[moved.chatId, moved.messageId]]);
    assert.isEmpty(yield* repo.listOpenWaiting(mate));
  }).pipe(Effect.provide(withScheduled([waits])));
});

it.effect("an asked follow-up cancelled on its card and started again asks again, once", () => {
  const asked = makeDeferral("def-1", { on_due: "ask" });
  return Effect.gen(function* () {
    yield* setup();
    yield* (yield* TriggerService.AvalonTriggerService).syncItem(asked);
    yield* tick(dueAt);
    assert.equal((yield* runOf("def-1"))?.state, "asked");
    assert.equal(outcome(yield* tap("cancel")), "ok");
    assert.equal(outcome(yield* tap("start_again")), "ok");
    yield* tick(dueAt + 60_000);
    assert.equal((yield* runOf("def-1"))?.state, "asked");
    // The first asking and this one: the restart is its own firing, and fires only once.
    assert.equal(yield* firings("def-1"), 2);
    yield* tick(dueAt + 180_000);
    assert.equal(yield* firings("def-1"), 2);
  }).pipe(Effect.provide(layerFor([asked])));
});

it.effect(
  "a paused follow-up held at its due time, deleted from Scheduled and started again, runs, once",
  () => {
    const followUp = makeDeferral("def-1", { said_by: `owner-${orgId}` });
    const id = scheduledId("once", "def-1");
    return Effect.gen(function* () {
      yield* setup();
      const sql = yield* SqlClient.SqlClient;
      const service = yield* Scheduled.AvalonScheduled;
      yield* (yield* TriggerService.AvalonTriggerService).syncItem(followUp);
      yield* service.pause(ownerCaller, { orgId, id });
      yield* tick(dueAt);
      assert.deepStrictEqual(yield* starts(), [], "held while paused");
      yield* service.delete(ownerCaller, { orgId, id });
      assert.equal(outcome(yield* tap("start_again")), "ok");
      // Back in Scheduled, running: the pause went with the delete it came back from.
      const [back] = yield* scheduleRows(sql, orgId, { id });
      assert.isNull(back?.pausedAt ?? null);
      yield* tick(dueAt + 60_000);
      assert.lengthOf(yield* starts(), 1);
      yield* tick(dueAt + 180_000);
      assert.lengthOf(yield* starts(), 1);
    }).pipe(Effect.provide(withScheduled([followUp])));
  },
);

it.effect("a snoozed reminder stopped and started again reminds again, once", () => {
  const remind = makeDeferral("def-r", { on_due: "remind" });
  return Effect.gen(function* () {
    yield* setup();
    yield* (yield* TriggerService.AvalonTriggerService).syncItem(remind);
    yield* tick(dueAt);
    yield* leadWakeup({
      orgId,
      eventId: yield* reminderEvent(),
      chatId: "chat-a",
      body: "Invented reminder for def-r.",
    });
    yield* (yield* LeadDelivery.AvalonLeadDelivery).settle(orgId);
    const card = yield* reminderCard("def-r", dueAt);
    const chat = yield* Chat.AvalonChatService;
    yield* chat.act(owner, {
      widgetId: card.widgetId,
      revision: card.revision,
      actionId: "snooze_1h",
      value: "def-r",
      clientActionId: "snooze-def-r-1h",
    });
    assert.equal((yield* runOf("def-r"))?.state, "snoozed");
    const itemId = AvalonMemoryItemId.make("def-r");
    assert.isTrue(yield* TriggerService.cancelDeferralRun({ orgId, itemId, now: dueAt + 60_000 }));
    assert.isTrue(
      yield* TriggerService.rearmDeferralRun({
        orgId,
        itemId,
        now: dueAt + 60_000,
        restartedBy: AvalonPersonId.make(`owner-${orgId}`),
      }),
    );
    yield* tick(dueAt + 120_000);
    assert.lengthOf(yield* handedReminders(), 2);
    yield* tick(dueAt + 240_000);
    assert.lengthOf(yield* handedReminders(), 2);
  }).pipe(Effect.provide(layerFor([remind])));
});

it.effect(
  "a follow-up stopped on its card and then cancelled by its agent no longer offers Start again",
  () => {
    const followUp = makeDeferral("def-1");
    return Effect.gen(function* () {
      yield* setup();
      const service = yield* TriggerService.AvalonTriggerService;
      yield* service.syncItem(followUp);
      assert.equal(outcome(yield* tap("undo")), "ok");
      assert.deepStrictEqual((yield* cardOf("def-1")).actions, ["start_again"]);
      // Its agent's avalon_cancel ends the item in memory; that sync reaches the closed card.
      yield* service.syncItem({ ...followUp, status: "cancelled" });
      const card = yield* cardOf("def-1");
      assert.equal(card.closed, "cancelled");
      assert.notInclude(card.actions ?? [], "start_again");
      assert.equal(outcome(yield* tap("start_again")), "invalid_state");
    }).pipe(Effect.provide(layerFor([followUp])));
  },
);

it.effect(
  "Start now on an asked card after whoever started it again has left stops it, and that stop stays",
  () => {
    const followUp = makeDeferral("def-1");
    return Effect.gen(function* () {
      yield* setup();
      const sql = yield* SqlClient.SqlClient;
      yield* (yield* TriggerService.AvalonTriggerService).syncItem(followUp);
      yield* joinChat("arjun", "member");
      assert.equal(outcome(yield* tap("undo")), "ok");
      assert.isTrue(
        yield* TriggerService.rearmDeferralRun({
          orgId,
          itemId: AvalonMemoryItemId.make("def-1"),
          now: startsAt,
          restartedBy: AvalonPersonId.make("arjun"),
        }),
      );
      yield* sql`UPDATE avalon_chat_members SET left_at = '2026-11-08T00:00:00.000Z'
        WHERE org_id = ${orgId} AND member_id = 'member-arjun'`;
      // At Arjun's level the due start asks an owner.
      yield* tick(dueAt);
      assert.equal((yield* runOf("def-1"))?.state, "asked");
      yield* sql`UPDATE avalon_people SET removed_at = 1 WHERE org_id = ${orgId} AND person_id = 'arjun'`;
      const tapped = yield* tap("start_now");
      assert.equal(outcome(tapped), "invalid_state");
      assert.deepStrictEqual(yield* starts(), []);
      assert.equal((yield* runOf("def-1"))?.state, "undone");
      const card = yield* cardOf("def-1");
      assert.equal(card.closed, "cancelled");
      assert.deepStrictEqual(card.actions, ["start_again"]);
    }).pipe(Effect.provide(layerFor([followUp])));
  },
);

it.effect(
  "a follow-up paused, deleted and started again comes back running, unless an owner's pause holds it for a teammate",
  () => {
    const followUp = makeDeferral("def-1", { said_by: `owner-${orgId}` });
    const id = scheduledId("once", "def-1");
    return Effect.gen(function* () {
      yield* setup();
      const sql = yield* SqlClient.SqlClient;
      const service = yield* Scheduled.AvalonScheduled;
      yield* (yield* TriggerService.AvalonTriggerService).syncItem(followUp);
      yield* service.pause(ownerCaller, { orgId, id });
      yield* service.delete(ownerCaller, { orgId, id });
      assert.equal(outcome(yield* tap("start_again")), "ok");
      const [back] = yield* scheduleRows(sql, orgId, { id });
      assert.isNull(back?.pausedAt ?? null, "running again");
      yield* tick(dueAt);
      assert.lengthOf(yield* starts(), 1);

      // An owner-level pause on someone else's item: a teammate's restart leaves it paused,
      // where Scheduled shows it; the owner level's restart lifts it.
      yield* joinChat("arjun", "member");
      const control = () =>
        sql<{ paused: number }>`SELECT paused_at IS NOT NULL AS paused FROM avalon_scheduled_control
          WHERE org_id = ${orgId} AND id = ${id}`.pipe(Effect.map(([row]) => row?.paused === 1));
      const restart = (by: string) =>
        TriggerService.cancelDeferralRun({
          orgId,
          itemId: AvalonMemoryItemId.make("def-1"),
          now: dueAt,
        }).pipe(
          Effect.andThen(
            TriggerService.rearmDeferralRun({
              orgId,
              itemId: AvalonMemoryItemId.make("def-1"),
              now: dueAt,
              restartedBy: AvalonPersonId.make(by),
            }),
          ),
        );
      yield* sql`UPDATE avalon_deferral_runs SET state = 'armed' WHERE org_id = ${orgId} AND item_id = 'def-1'`;
      yield* sql`UPDATE avalon_scheduled_control SET paused_at = 1, paused_by = ${`owner-${orgId}`},
          paused_by_owner = 1, deleted_at = 2 WHERE org_id = ${orgId} AND id = ${id}`;
      yield* restart("arjun");
      assert.isTrue(yield* control(), "an owner's pause stays for a teammate");
      yield* restart(`owner-${orgId}`);
      assert.isFalse(yield* control(), "the owner level lifts it");
    }).pipe(Effect.provide(withScheduled([followUp])));
  },
);

it.effect("a one-off's card follows its pause, resume, delete and restart in Scheduled", () => {
  const followUp = makeDeferral("def-1", { said_by: "meera" });
  const id = scheduledId("once", "def-1");
  return Effect.gen(function* () {
    yield* setup();
    const service = yield* Scheduled.AvalonScheduled;
    const sql = yield* SqlClient.SqlClient;
    yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, access, created_at)
      VALUES ('partner', ${orgId}, 'partner', 'partner', 'co_owner', 0),
        ('meera', ${orgId}, 'meera', 'Meera', 'member', 0)`;
    const as = (personId: string) =>
      ({ _tag: "person", orgId, personId: AvalonPersonId.make(personId) }) as const;
    yield* (yield* TriggerService.AvalonTriggerService).syncItem(followUp);
    yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id,
        role, joined_at)
      VALUES ('member-meera', ${orgId}, 'chat-a', 'person', 'meera', 'member',
        '2026-11-07T00:00:00.000Z')`;
    assert.notProperty(yield* cardOf("def-1"), "paused");

    // The owner pauses Meera's: her card says so and by whom, but not the note.
    yield* service.pause(ownerCaller, { orgId, id, note: "Invented private note" });
    const [owner] = yield* sql<{ name: string }>`SELECT display_name AS name FROM avalon_people
      WHERE org_id = ${orgId} AND person_id = ${ownerCaller.personId}`;
    const held = { by: { personId: ownerCaller.personId, name: owner!.name } };
    const paused = yield* cardOf("def-1");
    assert.deepStrictEqual(paused.paused, held);
    assert.notInclude(JSON.stringify(paused), "Invented private note");
    assert.deepStrictEqual(paused.actions, ["undo"]);
    yield* service.resume(ownerCaller, { orgId, id });
    assert.notProperty(yield* cardOf("def-1"), "paused");

    // Delete promises Start again only to those its card will offer it.
    const startsAgain = Effect.fn("test.startsAgain")(function* (personId: string) {
      return (yield* service.get(as(personId), { orgId, id })).item.startsAgain;
    });
    assert.isTrue(yield* startsAgain("meera"));
    assert.isTrue(yield* startsAgain(ownerCaller.personId));
    assert.isUndefined(yield* startsAgain("partner"));

    // Restarted by someone who can't lift the owner's pause, it stays paused and says so.
    yield* service.pause(ownerCaller, { orgId, id });
    yield* service.delete(as("meera"), { orgId, id });
    assert.deepInclude(yield* cardOf("def-1"), { closed: "cancelled", actions: ["start_again"] });
    assert.equal(outcome(yield* tap("start_again", "meera")), "ok");
    assert.deepStrictEqual((yield* cardOf("def-1")).paused, held);
  }).pipe(Effect.provide(withScheduled([followUp])));
});

it.effect(
  "an armed follow-up keeps the event it was set from, so its due turn can name who set it",
  () => {
    const followUp = makeDeferral("def-1", {
      source_event: AvalonEventId.make("invented-set-event"),
    });
    return Effect.gen(function* () {
      yield* setup();
      const sql = yield* SqlClient.SqlClient;
      yield* (yield* TriggerService.AvalonTriggerService).syncItem(followUp);
      const [run] = yield* sql<{ setFrom: string | null }>`SELECT
        json_extract(snapshot_json, '$.setFrom') AS "setFrom"
      FROM avalon_deferral_runs WHERE org_id = ${orgId} AND item_id = 'def-1'`;
      assert.equal(run?.setFrom, "invented-set-event");
    }).pipe(Effect.provide(layerFor([followUp])));
  },
);

it.effect(
  "started again past its due: the card says the new time, Undo works, and the start says how late it is",
  () => {
    const followUp = makeDeferral("def-1");
    return Effect.gen(function* () {
      yield* setup();
      const sql = yield* SqlClient.SqlClient;
      const chat = yield* Chat.AvalonChatService;
      yield* (yield* TriggerService.AvalonTriggerService).syncItem(followUp);
      assert.equal(outcome(yield* tap("undo")), "ok");
      const later = dueAt + 3_600_000;
      yield* TestClock.setTime(later);
      // The same Start again tap sent twice gets one answer and starts it once.
      const card = yield* cardOf("def-1");
      const startAgain = {
        widgetId: widgetFor("def-1"),
        revision: card.revision,
        actionId: "start_again",
        value: "def-1",
        clientActionId: "start-again-owner-once",
      };
      const ownerTaps = {
        _tag: "person",
        orgId,
        personId: AvalonPersonId.make(`owner-${orgId}`),
      } as const;
      const first = yield* chat.act(ownerTaps, startAgain);
      assert.deepStrictEqual(yield* chat.act(ownerTaps, startAgain), first);
      const reopened = yield* cardOf("def-1");
      assert.equal(reopened.dueAt, iso(later));
      assert.deepStrictEqual(reopened.actions, ["undo"]);
      // Its Undo acts on the time it now runs at.
      assert.equal(outcome(yield* tap("undo")), "ok");
      assert.equal((yield* runOf("def-1"))?.state, "undone");
      assert.equal(outcome(yield* tap("start_again")), "ok");
      yield* tick(later + 120_000);
      const [started] = yield* starts();
      assert.isDefined(started);
      // Due an hour and more before it ran: the start says it was late, from its first due.
      const late = (JSON.parse(started!.json) as { lateByMs: number }).lateByMs;
      assert.isAtLeast(late, 3_600_000);
      assert.lengthOf(
        yield* sql`SELECT 1 FROM avalon_events WHERE org_id = ${orgId} AND tag = 'deferral.due'`,
        1,
      );
    }).pipe(Effect.provide(layerFor([followUp])));
  },
);

it.effect(
  "stopping and starting again never lifts a pause its restarter couldn't Resume: a co-owner on the owner's own reminder",
  () => {
    const reminder = makeDeferral("def-1", { on_due: "remind", said_by: `owner-${orgId}` });
    const id = scheduledId("once", "def-1");
    return Effect.gen(function* () {
      yield* setup();
      const sql = yield* SqlClient.SqlClient;
      const service = yield* Scheduled.AvalonScheduled;
      yield* (yield* TriggerService.AvalonTriggerService).syncItem(reminder);
      yield* joinChat("meera", "co_owner");
      const meera = { _tag: "person", orgId, personId: AvalonPersonId.make("meera") } as const;
      yield* service.pause(ownerCaller, { orgId, id });
      // The review's inference, checked: Resume refuses the co-owner on the owner's own.
      assert.include(yield* service.resume(meera, { orgId, id }).pipe(Effect.flip), {
        reason: "not_allowed",
      });
      const itemId = AvalonMemoryItemId.make("def-1");
      assert.isTrue(yield* TriggerService.cancelDeferralRun({ orgId, itemId, now: startsAt }));
      assert.isTrue(
        yield* TriggerService.rearmDeferralRun({
          orgId,
          itemId,
          now: startsAt,
          restartedBy: AvalonPersonId.make("meera"),
        }),
      );
      const [row] = yield* scheduleRows(sql, orgId, { id });
      assert.isNotNull(row?.pausedAt ?? null, "still paused, as Resume would have left it");
    }).pipe(Effect.provide(withScheduled([reminder])));
  },
);

it.effect("an ask started again past its due asks with how late it is", () => {
  const asked = makeDeferral("def-1", { on_due: "ask" });
  return Effect.gen(function* () {
    yield* setup();
    yield* (yield* TriggerService.AvalonTriggerService).syncItem(asked);
    yield* tick(dueAt);
    assert.equal(outcome(yield* tap("cancel")), "ok");
    yield* TestClock.setTime(dueAt + 3_600_000);
    assert.equal(outcome(yield* tap("start_again")), "ok");
    yield* tick(dueAt + 3_660_000);
    const card = yield* cardOf("def-1");
    assert.equal(card.phase, "asked");
    assert.equal(card.lateSince, iso(dueAt));
  }).pipe(Effect.provide(layerFor([asked])));
});

it.effect("starting again keeps someone else's snooze, and drops your own", () => {
  const remind = makeDeferral("def-r", { on_due: "remind" });
  return Effect.gen(function* () {
    yield* setup();
    const sql = yield* SqlClient.SqlClient;
    yield* (yield* TriggerService.AvalonTriggerService).syncItem(remind);
    yield* tick(dueAt);
    yield* leadWakeup({
      orgId,
      eventId: yield* reminderEvent(),
      chatId: "chat-a",
      body: "Invented reminder for def-r.",
    });
    yield* (yield* LeadDelivery.AvalonLeadDelivery).settle(orgId);
    const card = yield* reminderCard("def-r", dueAt);
    yield* (yield* Chat.AvalonChatService).act(owner, {
      widgetId: card.widgetId,
      revision: card.revision,
      actionId: "snooze_1h",
      value: "def-r",
      clientActionId: "snooze-def-r-keep",
    });
    const itemId = AvalonMemoryItemId.make("def-r");
    const restart = (by: string) =>
      TriggerService.cancelDeferralRun({ orgId, itemId, now: dueAt + 60_000 }).pipe(
        Effect.andThen(
          TriggerService.rearmDeferralRun({
            orgId,
            itemId,
            now: dueAt + 60_000,
            restartedBy: AvalonPersonId.make(by),
          }),
        ),
      );
    const state = () =>
      sql<{ state: string; until: number | null; next: number | null }>`SELECT d.state,
          json_extract(d.snapshot_json, '$.snoozedUntil') AS until, t.next_run_at AS next
        FROM avalon_deferral_runs d JOIN avalon_triggers t ON t.org_id = d.org_id
          AND t.trigger_id = 'deferral:def-r:due'
        WHERE d.org_id = ${orgId} AND d.item_id = 'def-r'`.pipe(Effect.map(([row]) => row));
    // The owner snoozed it; someone else starting it again keeps that snooze.
    yield* restart("arjun");
    const kept = yield* state();
    assert.equal(kept?.state, "snoozed");
    assert.isNotNull(kept?.until ?? null);
    assert.equal(kept?.next, kept?.until);
    // The owner's own restart drops it: it comes now.
    yield* restart(`owner-${orgId}`);
    const dropped = yield* state();
    assert.equal(dropped?.state, "armed");
    assert.isNull(dropped?.until ?? null);
  }).pipe(Effect.provide(layerFor([remind])));
});

// The 11 Dec walk: a reminder came due and was marked Done, yet its run read armed, and after
// `avalon chats clear-all` Scheduled showed it "Due now" again: the Done was on the card alone.
describe("clearing every chat keeps what reminders and follow-ups came to", () => {
  const clear = runClearInTransaction(orgId, () => Effect.void);
  const scheduledRow = (itemId: string) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const [row] = yield* scheduleRows(sql, orgId, { id: scheduledId("once", itemId) });
      return row === undefined ? undefined : { completed: row.completed, state: row.dueState };
    });
  const dueTrigger = (itemId: string) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const [row] = yield* sql<{ enabled: number; nextRunAt: number | null }>`SELECT enabled,
          next_run_at AS "nextRunAt" FROM avalon_triggers
        WHERE org_id = ${orgId} AND trigger_id = ${`deferral:${itemId}:due`}`;
      return row;
    });
  const reminderLines = Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const [row] = yield* sql<{ n: number }>`SELECT COUNT(*) AS n FROM avalon_messages
      WHERE org_id = ${orgId} AND body LIKE 'Reminder:%'`;
    return row?.n ?? 0;
  });
  /** A person's reminder, fired and its card posted (`Reminder: …`, no lead). */
  const fired = (itemId: string) =>
    Effect.gen(function* () {
      yield* tick(dueAt);
      assert.equal((yield* runOf(itemId))?.state, "reminded");
      return yield* reminderCard(itemId, dueAt);
    });
  const tapDone = (card: AvalonWidget, id = "done") =>
    Effect.gen(function* () {
      return yield* (yield* Chat.AvalonChatService).act(owner, {
        widgetId: card.widgetId,
        revision: card.revision,
        actionId: "done",
        value: card.state && (card.state as { itemId: string }).itemId,
        clientActionId: id,
      });
    });
  /** The live host's rows as found: a Done card over a run that reads armed at that due. */
  const asFound = (itemId: string) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE avalon_deferral_runs SET state = 'armed'
        WHERE org_id = ${orgId} AND item_id = ${itemId}`;
    });

  it.effect(
    "a Done reminder whose run still read armed stays finished and never fires again",
    () => {
      const remind = makeDeferral("def-anita", { on_due: "remind", said_by: "owner-a" });
      return Effect.gen(function* () {
        yield* setup();
        const service = yield* TriggerService.AvalonTriggerService;
        yield* service.syncItem(remind);
        yield* tapDone(yield* fired("def-anita"));
        yield* asFound("def-anita");
        assert.deepStrictEqual(yield* scheduledRow("def-anita"), { completed: 0, state: "armed" });

        const report = yield* clear;
        assert.strictEqual(report.changed[KEPT_OUTCOMES], 1);
        assert.deepStrictEqual(report.keptOutcomes, [
          { itemId: "def-anita", title: "def-anita", who: "Owner", outcome: "done" },
        ]);
        assert.equal((yield* runOf("def-anita"))?.state, "done");
        assert.deepStrictEqual(yield* scheduledRow("def-anita"), { completed: 1, state: "done" });
        assert.isNull((yield* dueTrigger("def-anita"))?.nextRunAt);
        // Starting again re-reads memory (still open at that due) and changes nothing.
        yield* service.syncOrg(orgId, [remind]);
        assert.equal((yield* runOf("def-anita"))?.state, "done");
        yield* tick(dueAt + 2 * 24 * 60 * 60_000);
        assert.equal(yield* reminderLines, 0);
        assert.equal((yield* runOf("def-anita"))?.state, "done");
      }).pipe(Effect.provide(layerFor([remind])));
    },
  );

  it.effect("a resync after Done neither arms the reminder again nor fires it twice", () => {
    const remind = makeDeferral("def-resync", { on_due: "remind", said_by: "owner-a" });
    return Effect.gen(function* () {
      yield* setup();
      const sql = yield* SqlClient.SqlClient;
      const service = yield* TriggerService.AvalonTriggerService;
      yield* service.syncItem(remind);
      yield* tapDone(yield* fired("def-resync"));
      assert.equal(yield* reminderLines, 1);
      // A trigger turned off underneath it (as a retired agent's hold does) makes memory's plan
      // read stale; memory still holds the item open at the same due.
      yield* sql`UPDATE avalon_triggers SET enabled = 0
        WHERE org_id = ${orgId} AND trigger_id = 'deferral:def-resync:due'`;
      yield* service.syncOrg(orgId, [remind]);
      assert.equal((yield* runOf("def-resync"))?.state, "done");
      assert.deepStrictEqual(yield* scheduledRow("def-resync"), { completed: 1, state: "done" });
      yield* tick(dueAt + 60 * 60_000);
      assert.equal(yield* reminderLines, 1);
    }).pipe(Effect.provide(layerFor([remind])));
  });

  it.effect(
    "a reminder snoozed twice comes back each time, and Done on its last card ends it",
    () => {
      const remind = makeDeferral("def-twice", { on_due: "remind", said_by: "owner-a" });
      return Effect.gen(function* () {
        yield* setup();
        yield* (yield* TriggerService.AvalonTriggerService).syncItem(remind);
        const first = yield* fired("def-twice");
        const snooze = (card: AvalonWidget, actionId: string) =>
          Effect.gen(function* () {
            return yield* (yield* Chat.AvalonChatService).act(owner, {
              widgetId: card.widgetId,
              revision: card.revision,
              actionId,
              value: "def-twice",
              clientActionId: `${actionId}-${card.widgetId}`,
            });
          });
        yield* snooze(first, "snooze_10m");
        assert.equal((yield* runOf("def-twice"))?.state, "snoozed");
        const back = dueAt + 10 * 60_000;
        yield* tick(back);
        assert.equal((yield* runOf("def-twice"))?.state, "reminded");
        // The returning card carries the snooze's end; a second Snooze still takes.
        yield* snooze(yield* reminderCard("def-twice", back), "snooze_1h");
        assert.equal((yield* runOf("def-twice"))?.state, "snoozed");
        const last = back + 60 * 60_000;
        assert.equal((yield* dueTrigger("def-twice"))?.nextRunAt, last);
        yield* tick(last);
        yield* tapDone(yield* reminderCard("def-twice", last));
        assert.equal((yield* runOf("def-twice"))?.state, "done");
        assert.isNull((yield* dueTrigger("def-twice"))?.nextRunAt);
        assert.equal(yield* reminderLines, 3);
      }).pipe(Effect.provide(layerFor([remind])));
    },
  );

  it.effect("Snooze on a reminder whose run still read armed snoozes its run", () => {
    const remind = makeDeferral("def-snz", { on_due: "remind", said_by: "owner-a" });
    return Effect.gen(function* () {
      yield* setup();
      yield* (yield* TriggerService.AvalonTriggerService).syncItem(remind);
      const card = yield* fired("def-snz");
      yield* asFound("def-snz");
      yield* (yield* Chat.AvalonChatService).act(owner, {
        widgetId: card.widgetId,
        revision: card.revision,
        actionId: "snooze_10m",
        value: "def-snz",
        clientActionId: "snz",
      });
      assert.equal((yield* runOf("def-snz"))?.state, "snoozed");
      assert.equal((yield* dueTrigger("def-snz"))?.nextRunAt, dueAt + 10 * 60_000);
    }).pipe(Effect.provide(layerFor([remind])));
  });

  it.effect("a follow-up started again after a cancel keeps running through the clear", () => {
    const followUp = makeDeferral("def-1");
    return Effect.gen(function* () {
      yield* setup();
      const repo = yield* Repository.AvalonChatRepository;
      yield* (yield* TriggerService.AvalonTriggerService).syncItem(followUp);
      assert.equal(outcome(yield* tap("undo", `owner-${orgId}`, "def-1")), "ok");
      assert.equal((yield* runOf("def-1"))?.state, "undone");
      assert.equal(outcome(yield* tap("start_again", `owner-${orgId}`, "def-1")), "ok");
      assert.equal((yield* runOf("def-1"))?.state, "armed");
      // An old card the reopen couldn't redraw stays closed over the restarted run.
      const widget = Option.getOrThrow(
        yield* repo.getWidget({ orgId, widgetId: widgetFor("def-1") }),
      );
      yield* repo.updateWidget({
        ...widget,
        audience: "chat",
        state: { ...(widget.state as object), closed: "cancelled" },
        expectedRevision: widget.revision,
        closedAt: iso(startsAt),
        updatedAt: iso(startsAt),
      });
      const report = yield* clear;
      assert.isUndefined(report.changed[KEPT_OUTCOMES]);
      assert.equal((yield* runOf("def-1"))?.state, "armed");
      assert.deepStrictEqual(yield* dueTrigger("def-1"), { enabled: 1, nextRunAt: dueAt });
    }).pipe(Effect.provide(layerFor([followUp])));
  });

  it.effect("Done on a reminder settles its run even when the run still read armed", () => {
    const remind = makeDeferral("def-tap", { on_due: "remind", said_by: "owner-a" });
    return Effect.gen(function* () {
      yield* setup();
      yield* (yield* TriggerService.AvalonTriggerService).syncItem(remind);
      const card = yield* fired("def-tap");
      yield* asFound("def-tap");
      yield* tapDone(card);
      assert.equal((yield* runOf("def-tap"))?.state, "done");
      assert.isNull((yield* dueTrigger("def-tap"))?.nextRunAt);
      assert.deepStrictEqual(yield* scheduledRow("def-tap"), { completed: 1, state: "done" });
    }).pipe(Effect.provide(layerFor([remind])));
  });

  it.effect("an earlier reminder card cannot finish the new run after Start again", () => {
    const itemId = AvalonMemoryItemId.make("def-moved");
    const remind = makeDeferral(itemId, { on_due: "remind", said_by: "owner-a" });
    return Effect.gen(function* () {
      yield* setup();
      yield* (yield* TriggerService.AvalonTriggerService).syncItem(remind);
      const card = yield* fired(itemId);
      yield* (yield* Chat.AvalonChatService).act(owner, {
        widgetId: card.widgetId,
        revision: card.revision,
        actionId: "snooze_1h",
        value: itemId,
        clientActionId: "snooze-old",
      });
      const old = yield* reminderCard(itemId, dueAt);
      const later = dueAt + 60_000;
      assert.isTrue(yield* TriggerService.cancelDeferralRun({ orgId, itemId, now: dueAt + 1 }));
      assert.isTrue(
        yield* TriggerService.rearmDeferralRun({
          orgId,
          itemId,
          now: later,
          restartedBy: owner.personId,
        }),
      );
      yield* tick(later);
      const next = yield* reminderCard(itemId, later);
      yield* tapDone(old);
      assert.deepStrictEqual(yield* runOf(itemId), { state: "reminded", dueAt: later });
      yield* tapDone(next, "done-new");
      assert.equal((yield* runOf(itemId))?.state, "done");
    }).pipe(Effect.provide(layerFor([remind])));
  });

  it.effect("a Done card leaves a run that moved to a new due alone, through the clear too", () => {
    const remind = makeDeferral("def-moved", { on_due: "remind", said_by: "owner-a" });
    return Effect.gen(function* () {
      yield* setup();
      const sql = yield* SqlClient.SqlClient;
      yield* (yield* TriggerService.AvalonTriggerService).syncItem(remind);
      const card = yield* fired("def-moved");
      const later = dueAt + 24 * 60 * 60_000;
      yield* sql`UPDATE avalon_deferral_runs SET state = 'armed', due_at = ${later}
        WHERE org_id = ${orgId} AND item_id = 'def-moved'`;
      yield* tapDone(card);
      assert.deepStrictEqual(yield* runOf("def-moved"), { state: "armed", dueAt: later });
      const report = yield* clear;
      assert.isUndefined(report.changed[KEPT_OUTCOMES]);
      assert.deepStrictEqual(yield* runOf("def-moved"), { state: "armed", dueAt: later });
    }).pipe(Effect.provide(layerFor([remind])));
  });

  it.effect("a follow-up cancelled or started on its card stays so through the clear", () => {
    const stopped = makeDeferral("def-stop", { on_due: "ask" });
    const begun = makeDeferral("def-begun", { on_due: "ask" });
    return Effect.gen(function* () {
      yield* setup();
      const sql = yield* SqlClient.SqlClient;
      const repo = yield* Repository.AvalonChatRepository;
      const service = yield* TriggerService.AvalonTriggerService;
      for (const entry of [stopped, begun]) yield* service.syncItem(entry);
      yield* tick(dueAt);
      assert.equal((yield* runOf("def-stop"))?.state, "asked");
      // Each card closed by its tap; each run as the live host may hold it, still asked.
      for (const [itemId, closed] of [
        ["def-stop", "cancelled"],
        ["def-begun", "started"],
      ] as const) {
        const widget = Option.getOrThrow(
          yield* repo.getWidget({ orgId, widgetId: widgetFor(itemId) }),
        );
        yield* repo.updateWidget({
          ...widget,
          audience: "chat",
          state: { ...(widget.state as object), actions: [], closed },
          expectedRevision: widget.revision,
          closedAt: iso(dueAt),
          updatedAt: iso(dueAt),
        });
      }
      const report = yield* clear;
      assert.strictEqual(report.changed[KEPT_OUTCOMES], 2);
      assert.equal((yield* runOf("def-stop"))?.state, "undone");
      assert.equal((yield* runOf("def-begun"))?.state, "started");
      assert.deepStrictEqual(yield* dueTrigger("def-stop"), { enabled: 0, nextRunAt: null });
      assert.lengthOf(
        yield* sql`SELECT 1 FROM avalon_widgets WHERE org_id = ${orgId} AND type = 'deferral'`,
        0,
      );
      yield* service.syncOrg(orgId, [stopped, begun]);
      assert.equal((yield* runOf("def-stop"))?.state, "undone");
      assert.equal((yield* runOf("def-begun"))?.state, "started");
      const before = yield* starts();
      yield* tick(dueAt + 7 * 24 * 60 * 60_000);
      assert.lengthOf(yield* starts(), before.length);
    }).pipe(Effect.provide(layerFor([stopped, begun])));
  });

  it.effect("a reminder still to come survives the clear and fires once at its time", () => {
    const remind = makeDeferral("def-later", { on_due: "remind", said_by: "owner-a" });
    return Effect.gen(function* () {
      yield* setup();
      const service = yield* TriggerService.AvalonTriggerService;
      yield* service.syncItem(remind);
      const report = yield* clear;
      assert.isUndefined(report.changed[KEPT_OUTCOMES]);
      assert.equal((yield* runOf("def-later"))?.state, "armed");
      assert.deepStrictEqual(yield* scheduledRow("def-later"), { completed: 0, state: "armed" });
      yield* service.syncOrg(orgId, [remind]);
      yield* tick(dueAt - 60_000);
      assert.equal(yield* reminderLines, 0);
      yield* tick(dueAt);
      yield* tick(dueAt + 60 * 60_000);
      assert.equal(yield* reminderLines, 1);
      assert.equal((yield* runOf("def-later"))?.state, "reminded");
      // The person sees it as a new reminder card in their chat, as before the clear.
      assert.deepInclude((yield* reminderCard("def-later", dueAt)).state, { status: "due" });
    }).pipe(Effect.provide(layerFor([remind])));
  });

  it.effect("the dry run counts them and changes nothing; a second clear finds nothing", () => {
    const remind = makeDeferral("def-dry", { on_due: "remind", said_by: "owner-a" });
    return Effect.gen(function* () {
      yield* setup();
      yield* (yield* TriggerService.AvalonTriggerService).syncItem(remind);
      yield* tapDone(yield* fired("def-dry"));
      yield* asFound("def-dry");

      const dry = yield* runClearInTransaction(orgId, (report) =>
        Effect.fail({ dryRun: report }),
      ).pipe(Effect.flip);
      assert.strictEqual("dryRun" in dry ? dry.dryRun.changed[KEPT_OUTCOMES] : undefined, 1);
      assert.equal((yield* runOf("def-dry"))?.state, "armed");

      assert.strictEqual((yield* clear).changed[KEPT_OUTCOMES], 1);
      const again = yield* clear;
      assert.isUndefined(again.changed[KEPT_OUTCOMES]);
      assert.isTrue(again.empty);
      assert.equal((yield* runOf("def-dry"))?.state, "done");
    }).pipe(Effect.provide(layerFor([remind])));
  });
});

it.effect.each([
  ["start", "started"],
  ["chase", "chased"],
  ["ask", "asked"],
] as const)(
  "a %s follow-up that ran holds through a resync, and runs again at a new due",
  ([onDue, ran]) => {
    const who = onDue === "chase" ? { owner: "owner", said_by: "owner-a" } : {};
    const items = [makeDeferral("def-held", { on_due: onDue, ...who })];
    return Effect.gen(function* () {
      yield* setup();
      const sql = yield* SqlClient.SqlClient;
      const service = yield* TriggerService.AvalonTriggerService;
      yield* service.syncItem(items[0]!);
      yield* tick(dueAt);
      assert.equal((yield* runOf("def-held"))?.state, ran);
      const effects = sql<{ n: number }>`SELECT
          (SELECT COUNT(*) FROM avalon_events WHERE org_id = ${orgId}) +
          (SELECT COUNT(*) FROM avalon_messages WHERE org_id = ${orgId}) AS n`;
      const before = yield* effects;
      yield* sql`UPDATE avalon_triggers SET enabled = 0
        WHERE org_id = ${orgId} AND trigger_id = 'deferral:def-held:due'`;
      yield* service.syncOrg(orgId, items);
      assert.deepStrictEqual(yield* runOf("def-held"), { state: ran, dueAt });
      yield* tick(dueAt + 60 * 60_000);
      assert.deepStrictEqual(yield* effects, before);

      // Memory moves it to the next day: it arms again and runs at that time.
      items[0] = makeDeferral("def-held", {
        on_due: onDue,
        ...who,
        due: "2026-11-14T09:00+05:30",
      });
      yield* service.syncOrg(orgId, items);
      const next = dueAt + 24 * 60 * 60_000;
      assert.deepStrictEqual(yield* runOf("def-held"), { state: "armed", dueAt: next });
      yield* tick(next);
      // A second chase while the first ping is still open asks instead.
      assert.deepStrictEqual(yield* runOf("def-held"), {
        state: onDue === "chase" ? "asked" : ran,
        dueAt: next,
      });
    }).pipe(Effect.provide(layerFor(items)));
  },
);
