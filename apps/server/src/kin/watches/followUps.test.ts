import { assert, it } from "@effect/vitest";
import {
  KIN_TEAM_ROOM_TEAM_ID,
  KinAgentId,
  KinChatId,
  KinPersonId,
  KinWidgetId,
  type MemoryItemHead,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import { KinChatHub } from "../chat/KinChatHub.ts";
import * as Chat from "../chat/KinChatService.ts";
import { iso } from "../dayText.ts";
import * as Repository from "../chat/KinChatRepository.ts";
import { MemorySyncHooks } from "../memory/Memory.ts";
import { withRuns } from "../triggers/deferralRuns.ts";
import * as TriggerScheduler from "../triggers/KinTriggerScheduler.ts";
import * as TriggerService from "../triggers/KinTriggerService.ts";
import { fixture, item, orgId, otherOrg, seed } from "../triggers/routines.testkit.ts";
import * as KinShell from "../shell/KinShell.ts";
import { KIN_OWNER_LEVEL, viewerOfPeople } from "../work/teamView.ts";
import * as FollowUps from "./followUps.ts";
import { leaverChatOwn } from "../people/leaver.ts";
import { KIN_ASKER_ONLY_REFUSAL } from "@t3tools/contracts";

const reader = (name: string, ownerLevel = false) => {
  const personId = KinPersonId.make(name);
  return { personId, viewer: ownerLevel ? KIN_OWNER_LEVEL : viewerOfPeople([personId]) };
};
const rhea = reader("owner-a", true);
const meera = reader("meera", true);
const zoya = reader("zoya");
const arjun = reader("arjun");
const dueAt = "2026-11-25T08:40:00.000Z";
const deferral = (id: string, overrides: Partial<MemoryItemHead> = {}) =>
  item(id, {
    kind: "deferral",
    path: `deferrals/${id}.md`,
    title: "Check the Tidewater Freight draft",
    due: dueAt,
    on_due: "start",
    said_by: "zoya",
    chat: KinChatId.make("chat-a"),
    links: [],
    ...overrides,
  });
const own = deferral("def-1");
const other = deferral("def-2", { said_by: "arjun", due: "2026-11-25T09:40:00.000Z" });
const held = deferral("def-3", { title: "Check C-1", said_by: "arjun" });
const shared = deferral("def-4", {
  title: "Invented shared follow-up",
  said_by: "zoya",
  source: "kin:chat:chat-group:message:msg-group-1",
  on_due: "remind",
  for_chat: true,
  chat: KinChatId.make("chat-group"),
  due: "2026-11-25T10:40:00.000Z",
});
const sharedHidden = deferral("def-5", {
  title: "Check C-1 in group",
  said_by: "zoya",
  source: "kin:chat:chat-group:message:msg-group-1",
  on_due: "remind",
  for_chat: true,
  chat: KinChatId.make("chat-group"),
  due: "2026-11-25T11:40:00.000Z",
});
const sharedNamedHidden = deferral("def-6", {
  title: "Follow up with Secret Harbor Ltd",
  said_by: "zoya",
  source: "kin:chat:chat-group:message:msg-group-1",
  on_due: "remind",
  for_chat: true,
  chat: KinChatId.make("chat-group"),
  due: "2026-11-25T12:40:00.000Z",
});
const heads = [other, held, own, shared, sharedHidden, sharedNamedHidden];
const testLayer = FollowUps.rememberSnapshots.pipe(
  Layer.provide(TriggerService.syncHooksLayer),
  Layer.provideMerge(TriggerService.layer),
  Layer.provideMerge(fixture(heads)),
  Layer.provideMerge(FollowUps.itemsLayer),
);

const setup = Effect.fn("test.followUpsSetup")(function* () {
  yield* TestClock.setTime(Date.parse(dueAt));
  yield* seed();
  const sql = yield* SqlClient.SqlClient;
  yield* sql`UPDATE kin_people SET display_name = 'Rhea', access = 'owner'
    WHERE org_id = ${orgId} AND person_id = ${rhea.personId}`;
  yield* sql`UPDATE kin_agents SET display_name = 'Chief of staff'
    WHERE org_id = ${orgId} AND agent_id = 'lead-a'`;
  yield* sql`UPDATE kin_leads SET name = 'Chief of staff' WHERE org_id = ${orgId} AND agent_id = 'lead-a'`;
  for (const [person, name, access] of [
    [zoya, "Zoya", "member"],
    [arjun, "Arjun", "member"],
    [meera, "Meera", "co_owner"],
  ] as const) {
    yield* sql`INSERT INTO kin_people (person_id, org_id, handle, display_name, access, created_at)
      VALUES (${person.personId}, ${orgId}, ${person.personId}, ${name}, ${access}, ${dueAt})`;
  }
  yield* sql`INSERT INTO kin_chats (chat_id, org_id, kind, title, last_seq, created_at)
    VALUES ('chat-group', ${orgId}, 'team_group', 'Invented group', 1, '2026-11-24T00:00:00.000Z')`;
  yield* sql`INSERT INTO kin_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
    VALUES ('cg-rhea', ${orgId}, 'chat-group', 'person', ${rhea.personId}, 'owner', '2026-11-24T00:00:00.000Z'),
           ('cg-zoya', ${orgId}, 'chat-group', 'person', ${zoya.personId}, 'member', '2026-11-24T00:00:00.000Z'),
           ('cg-arjun', ${orgId}, 'chat-group', 'person', ${arjun.personId}, 'member', '2026-11-24T00:00:00.000Z')`;
  yield* sql`INSERT INTO kin_chat_members (member_id, org_id, chat_id, principal_kind, agent_id, role, joined_at)
    VALUES ('cg-lead', ${orgId}, 'chat-group', 'agent', 'lead-a', 'member', '2026-11-24T00:00:00.000Z')`;
  yield* sql`INSERT INTO kin_messages (message_id, org_id, chat_id, seq, author_kind,
      author_person_id, author_member_id, author_role, kind, body, mentions_json, status, created_at)
    VALUES ('msg-group-1', ${orgId}, 'chat-group', 1, 'human', ${zoya.personId}, 'cg-zoya',
      'member', 'text', 'Remind us later about the draft', '[]', 'posted', '2026-11-24T12:00:00.000Z')`;
  yield* sql`INSERT INTO kin_company_shell (org_id, shell_json, rev, set_by, set_at)
    VALUES (${orgId}, '[{"id":"clients","on":false}]', 1, ${rhea.personId}, 0)`;
  yield* sql`INSERT INTO kin_registers (org_id, register_id, name, key_prefix, built_in, created_at)
    VALUES (${orgId}, 'clients', 'Clients', 'C', 1, 0)`;
  yield* sql`INSERT INTO kin_records (org_id, record_id, register_id, key, title, state, owner_kind,
      owner_id, side, confirmed, created_by_kind, created_by_id, origin_key, created_at, updated_at, fields_json)
    VALUES (${orgId}, 'tidewater', 'clients', 'C-1', 'Tidewater Freight', 'open', 'person', ${rhea.personId},
      'ours', 1, 'person', ${rhea.personId}, 'invented-tidewater', 0, 0, '{}')`;
  yield* sql`INSERT INTO kin_records (org_id, record_id, register_id, key, title, state, owner_kind,
      owner_id, side, sensitive, confirmed, created_by_kind, created_by_id, origin_key, created_at, updated_at, fields_json)
    VALUES (${orgId}, 'secret-harbor', 'clients', 'C-2', 'Secret Harbor Ltd', 'open', 'person', ${rhea.personId},
      'ours', 1, 1, 'person', ${rhea.personId}, 'invented-secret-harbor', 0, 0, '{}')`;
  const hooks = yield* MemorySyncHooks;
  yield* hooks.syncItems(orgId, {
    head: "invented",
    items: heads.map((head) => ({ head, body: "" })),
    duplicateIds: new Set(),
  });
});

it.effect(
  "lists one-time follow-ups by due time, scoped to the asker, with the due section hold",
  () =>
    Effect.gen(function* () {
      yield* setup();
      const all = (yield* FollowUps.list(orgId, rhea)).followUps;
      assert.deepStrictEqual(
        all.map((one) => one.itemId),
        [own.id, held.id, other.id, shared.id, sharedHidden.id, sharedNamedHidden.id],
      );
      assert.deepInclude(all[0], {
        title: own.title,
        dueAt,
        onDue: "start",
        agent: { agentId: KinAgentId.make("lead-a"), name: "Chief of staff" },
        askedBy: { personId: zoya.personId, name: "Zoya" },
      });
      assert.deepInclude(all[1], { held: { section: "clients", sectionName: "Clients" } });
      const moneyOff = {
        ...KinShell.defaultShell(),
        sections: [{ id: "money" as const, on: false }],
      };
      assert.deepStrictEqual(
        [FollowUps.heldSwitch(moneyOff, "invoices"), FollowUps.heldSwitch(moneyOff, "docs")],
        ["money", "docs"],
      );
      assert.deepStrictEqual((yield* FollowUps.list(orgId, zoya)).followUps, [
        { ...all[0], title: "" },
        all[3],
        { ...all[4], title: "" },
        { ...all[5], title: "" },
      ]);
      // Arjun (not the asker) sees the shared follow-up with no hidden refs/words, not own, sharedHidden, or sharedNamedHidden.
      assert.deepStrictEqual(
        (yield* FollowUps.list(orgId, arjun)).followUps.map((one) => one.itemId),
        [held.id, other.id, shared.id],
      );
      assert.deepStrictEqual((yield* FollowUps.list(otherOrg, rhea)).followUps, []);
    }).pipe(Effect.provide(testLayer)),
);

it.effect(
  "stops an own, visible shared, or owner-level follow-up, records who stopped it, notifies the chat, can start again, and refuses hidden ones with not_found",
  () =>
    Effect.gen(function* () {
      yield* setup();
      const sql = yield* SqlClient.SqlClient;
      const repo = yield* Repository.KinChatRepository;
      const widget = repo.getWidget({
        orgId,
        widgetId: KinWidgetId.make(`deferral:${orgId}:${own.id}`),
      });
      const run = sql`SELECT state, updated_at FROM kin_deferral_runs WHERE org_id = ${orgId}
      AND item_id = ${own.id} ORDER BY item_id`;
      // Arjun cannot see own (private chat-a), sharedHidden (C-1 key), or sharedNamedHidden (sensitive client name in words): not_found.
      for (const hiddenId of [own.id, sharedHidden.id, sharedNamedHidden.id]) {
        assert.deepInclude(yield* FollowUps.stop(orgId, arjun, hiddenId).pipe(Effect.flip), {
          reason: "not_found",
          message: "No such follow-up here.",
        });
      }
      // Point 2: if a card's title drifts from head.title, list hides it from non-asker Arjun and stop also refuses with not_found.
      const driftWidgetId = KinWidgetId.make(`deferral:${orgId}:${shared.id}`);
      yield* sql`INSERT INTO kin_messages (message_id, org_id, chat_id, seq, author_kind,
          author_role, kind, body, mentions_json, status, created_at)
        VALUES ('drift-msg', ${orgId}, 'chat-group', 2, 'system', 'member', 'system', 'Reminder',
          '[]', 'posted', '2026-11-24T12:01:00.000Z')`;
      yield* sql`INSERT INTO kin_widgets (widget_id, org_id, chat_id, message_id, widget_class,
          type, state_json, awaiting_json, revision, updated_at)
        VALUES (${driftWidgetId}, ${orgId}, 'chat-group', 'drift-msg', 'native', 'deferral',
          ${JSON.stringify({ itemId: shared.id, title: "Different card title", text: "Reminder", dueAt: shared.due, onDue: "remind", actions: [] })},
          '[]', 1, '2026-11-24T12:01:00.000Z')`;
      assert.isFalse(
        (yield* FollowUps.list(orgId, arjun)).followUps.some((one) => one.itemId === shared.id),
      );
      assert.deepInclude(yield* FollowUps.stop(orgId, arjun, shared.id).pipe(Effect.flip), {
        reason: "not_found",
        message: "No such follow-up here.",
      });
      // Remove the drifted card so shared is back to a no-card follow-up in chat-group.
      yield* sql`DELETE FROM kin_widgets WHERE org_id = ${orgId} AND widget_id = ${driftWidgetId}`;
      yield* sql`DELETE FROM kin_messages WHERE org_id = ${orgId} AND message_id = 'drift-msg'`;

      // Arjun sees shared but didn't set it: as on its card, he can't stop it.
      assert.deepInclude(yield* FollowUps.stop(orgId, arjun, shared.id).pipe(Effect.flip), {
        reason: "not_allowed",
        message: KIN_ASKER_ONLY_REFUSAL,
      });
      // Rhea, the owner, in chat-group, can (no card yet): recorded, plain system line posted to chat-group, and can be started again.
      yield* FollowUps.stop(orgId, rhea, shared.id);
      const stoppedShared = (yield* FollowUps.list(orgId, zoya)).followUps.find(
        (one) => one.itemId === shared.id,
      );
      assert.deepInclude(stoppedShared?.stopped, {
        at: dueAt,
        by: { personId: rhea.personId, name: "Rhea", you: false },
      });
      // No card says "Cancelled", so the list says stopped.
      assert.isUndefined(stoppedShared?.stopped?.cancelled);
      // Once its card reads "Cancelled", the list uses the same word.
      yield* sql`INSERT INTO kin_messages (message_id, org_id, chat_id, seq, author_kind,
          author_role, kind, body, mentions_json, status, created_at)
        VALUES ('cancelled-msg', ${orgId}, 'chat-group', 3, 'system', 'member', 'system', 'Reminder',
          '[]', 'posted', '2026-11-24T12:02:00.000Z')`;
      yield* sql`INSERT INTO kin_widgets (widget_id, org_id, chat_id, message_id, widget_class,
          type, state_json, awaiting_json, revision, updated_at)
        VALUES (${driftWidgetId}, ${orgId}, 'chat-group', 'cancelled-msg', 'native', 'deferral',
          ${JSON.stringify({ itemId: shared.id, title: shared.title, text: "Reminder", dueAt: shared.due, onDue: "remind", actions: [], closed: "cancelled" })},
          '[]', 1, '2026-11-24T12:02:00.000Z')`;
      const cancelledShared = (yield* FollowUps.list(orgId, rhea)).followUps.find(
        (one) => one.itemId === shared.id,
      );
      assert.isTrue(cancelledShared?.stopped?.cancelled);
      yield* sql`DELETE FROM kin_widgets WHERE org_id = ${orgId} AND widget_id = ${driftWidgetId}`;
      yield* sql`DELETE FROM kin_messages WHERE org_id = ${orgId} AND message_id = 'cancelled-msg'`;
      const notices = yield* sql<{ kind: string; authorKind: string; body: string }>`
        SELECT kind, author_kind AS "authorKind", body FROM kin_messages
        WHERE org_id = ${orgId} AND chat_id = 'chat-group' AND kind = 'system' ORDER BY seq`;
      assert.lengthOf(notices, 1);
      assert.strictEqual(notices[0]?.authorKind, "system");
      assert.include(notices[0]!.body, "Rhea");
      assert.include(notices[0]!.body, "stopped");
      // Hidden member cannot start a hidden follow-up; Zoya (setter) can start shared again.
      assert.deepInclude(yield* FollowUps.start(orgId, arjun, own.id).pipe(Effect.flip), {
        reason: "not_found",
        message: "No such follow-up here.",
      });
      yield* FollowUps.start(orgId, zoya, shared.id);
      const restarted = (yield* FollowUps.list(orgId, zoya)).followUps.find(
        (one) => one.itemId === shared.id,
      );
      assert.isUndefined(restarted?.stopped);
      const events = yield* (yield* KinChatHub).subscribeAll;
      yield* FollowUps.stop(orgId, zoya, own.id);
      const closed = Option.getOrThrow(yield* widget);
      assert.equal(closed.closedAt, dueAt);
      assert.deepInclude(Option.getOrThrow(yield* Stream.runHead(events)), {
        type: "widget.updated",
        widget: closed,
      });
      // Stopped, not ended: the card offers Start again.
      assert.deepInclude(closed.state, { actions: ["start_again"] });
      const stopped = yield* run;
      assert.deepStrictEqual(stopped, [{ state: "undone", updated_at: Date.parse(dueAt) }]);
      assert.deepStrictEqual(
        yield* sql`SELECT enabled, next_run_at FROM kin_triggers WHERE org_id = ${orgId}
        AND trigger_id IN (${`deferral:${own.id}:heads_up`}, ${`deferral:${own.id}:due`}) ORDER BY trigger_id`,
        [{ enabled: 0, next_run_at: null }],
      );
      assert.equal((yield* withRuns(orgId, [own]))[0]?.status, "cancelled");
      assert.deepInclude(
        (yield* FollowUps.list(orgId, zoya)).followUps.find((one) => one.itemId === own.id)
          ?.stopped,
        { at: dueAt, by: { personId: zoya.personId, name: "Zoya", you: true } },
      );
      yield* TestClock.setTime(Date.parse(dueAt) + 1);
      yield* FollowUps.stop(orgId, zoya, own.id);
      assert.deepStrictEqual(yield* run, stopped);
      assert.deepStrictEqual(Option.getOrThrow(yield* widget), closed);
      assert.include(
        yield* FollowUps.stop(otherOrg, reader("owner-b", true), other.id).pipe(Effect.flip),
        { reason: "not_found" },
      );
      // Owner level stops what is in a chat they are in; Meera, a co-owner outside chat-a, can't.
      assert.deepInclude(yield* FollowUps.stop(orgId, meera, other.id).pipe(Effect.flip), {
        reason: "not_allowed",
      });
      yield* FollowUps.stop(orgId, rhea, other.id);
      yield* FollowUps.stop(orgId, rhea, sharedHidden.id);
      assert.deepStrictEqual(
        (yield* FollowUps.list(orgId, rhea)).followUps
          .filter((one) => one.stopped === undefined)
          .map((one) => one.itemId),
        [held.id, shared.id, sharedNamedHidden.id],
      );
    }).pipe(Effect.scoped, Effect.provide(testLayer)),
);

it.effect(
  "card-cancelled runs are restarted by their setter, not a teammate who only sees them; group stop notices omit titles while direct chats keep them; past-due restarts fire once",
  () =>
    Effect.gen(function* () {
      yield* setup();
      const sql = yield* SqlClient.SqlClient;
      const now = Date.parse(dueAt);

      // 1. Card-cancelled run (undone with no stoppedBy): Arjun sees it but didn't set it, and
      //    isn't owner level, so he can't start it again; Zoya, who set it, can.
      assert.isTrue(yield* TriggerService.cancelDeferralRun({ orgId, itemId: shared.id, now }));
      assert.deepInclude(yield* FollowUps.start(orgId, arjun, shared.id).pipe(Effect.flip), {
        reason: "not_allowed",
        message: FollowUps.START_AGAIN_REFUSAL,
      });
      yield* FollowUps.start(orgId, zoya, shared.id);
      assert.equal((yield* withRuns(orgId, [shared]))[0]?.status, "open");
      // Re-cancel and let another viewer (zoya) restart via rearmDeferralRun directly.
      assert.isTrue(yield* TriggerService.cancelDeferralRun({ orgId, itemId: shared.id, now }));
      assert.isTrue(
        yield* TriggerService.rearmDeferralRun({
          orgId,
          itemId: shared.id,
          now,
          restartedBy: zoya.personId,
        }),
      );

      // 2. Group chat stop notice omits the title even when the asker (co-owner meera) can see a sensitive client,
      //    so plain member arjun's view of chat-group never sees "Secret Harbor Ltd"; direct chat keeps the title.
      yield* sql`INSERT INTO kin_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
        VALUES ('cg-meera', ${orgId}, 'chat-group', 'person', ${meera.personId}, 'member', '2026-11-24T00:00:00.000Z')`;
      const groupFollowUp = deferral("def-7", {
        title: "Follow up with Secret Harbor Ltd",
        said_by: "meera",
        source: "kin:chat:chat-group:message:msg-group-1",
        on_due: "remind",
        for_chat: true,
        chat: KinChatId.make("chat-group"),
        due: "2026-11-25T13:40:00.000Z",
      });
      const hooks = yield* MemorySyncHooks;
      yield* hooks.syncItems(orgId, {
        head: "invented-r3",
        items: [...heads, groupFollowUp].map((head) => ({ head, body: "" })),
        duplicateIds: new Set(),
      });
      yield* FollowUps.stop(orgId, rhea, groupFollowUp.id);
      const groupNotices = yield* sql<{ body: string }>`SELECT body FROM kin_messages
        WHERE org_id = ${orgId} AND chat_id = 'chat-group' AND kind = 'system' ORDER BY seq`;
      assert.deepStrictEqual(groupNotices, [{ body: "Rhea stopped a follow-up." }]);
      assert.notInclude(groupNotices[0]!.body, "Secret Harbor Ltd");

      // Direct chat stop notice keeps the title.
      yield* FollowUps.stop(orgId, rhea, other.id);
      const directNotices = yield* sql<{ body: string }>`SELECT body FROM kin_messages
        WHERE org_id = ${orgId} AND chat_id = 'chat-a' AND kind = 'system'
          AND message_id LIKE 'kin-followup-stopped:%' ORDER BY seq`;
      assert.deepStrictEqual(directNotices, [
        { body: `Rhea stopped the follow-up: ${other.title}` },
      ]);

      // 3. Past-due restart: Stop own, seed a stale heads_up row, advance past dueAt, restart,
      //    confirm only `due` is armed (heads_up stays off), and scheduler fires it once, not twice.
      yield* FollowUps.stop(orgId, zoya, own.id);
      yield* sql`INSERT INTO kin_triggers (trigger_id, org_id, subject_json, schedule_json, time_zone,
          enabled, next_run_at, last_fire_id, created_at, updated_at)
        VALUES (${`deferral:${own.id}:heads_up`}, ${orgId},
          ${JSON.stringify({ type: "deferral", itemId: own.id, phase: "heads_up" })},
          ${JSON.stringify({ type: "once", runAt: "2026-11-25T08:10:00.000Z" })},
          'UTC', 0, NULL, NULL, ${now}, ${now})`;
      const pastDue = now + 60_000;
      yield* TestClock.setTime(pastDue);
      yield* FollowUps.start(orgId, zoya, own.id);
      assert.deepStrictEqual(
        yield* sql<{ id: string; enabled: number; next: number | null }>`
          SELECT trigger_id AS id, enabled, next_run_at AS next FROM kin_triggers
          WHERE org_id = ${orgId}
            AND trigger_id IN (${`deferral:${own.id}:heads_up`}, ${`deferral:${own.id}:due`})
          ORDER BY trigger_id`,
        [
          // Started again past its due: a new firing at the moment it was started again.
          { id: `deferral:${own.id}:due`, enabled: 1, next: pastDue },
          { id: `deferral:${own.id}:heads_up`, enabled: 0, next: null },
        ],
      );
      const scheduler = yield* TriggerScheduler.KinTriggerScheduler;
      yield* scheduler.runDue();
      yield* TestClock.setTime(pastDue + 60_000);
      yield* scheduler.runDue();
      const fires = yield* sql<{ fireId: string }>`SELECT fire_id AS "fireId" FROM kin_trigger_inbox
        WHERE org_id = ${orgId} AND json_extract(payload_json, '$.payload.triggerId') = ${`deferral:${own.id}:due`}`;
      assert.lengthOf(fires, 1);
    }).pipe(Effect.scoped, Effect.provide(testLayer)),
);

it.effect(
  "stopped and card-cancelled follow-ups stay listed past 30 days until removed or subject closed, and their setter can restart them",
  () =>
    Effect.gen(function* () {
      yield* setup();
      const sql = yield* SqlClient.SqlClient;
      const now = Date.parse(dueAt);

      // 1. Stop a shared follow-up and advance 60 days: still listed (no 30-day drop).
      yield* FollowUps.stop(orgId, rhea, shared.id);
      yield* TestClock.setTime(now + 60 * 86_400_000);
      const after60 = (yield* FollowUps.list(orgId, arjun)).followUps.find(
        (one) => one.itemId === shared.id,
      );
      assert.isDefined(after60, "stopped follow-up must stay listed past 30 days");
      assert.isDefined(after60?.stopped);

      // 2. Restarting it works even 60 days later; stopping and removing drops it from the list.
      yield* FollowUps.start(orgId, zoya, shared.id);
      assert.isUndefined(
        (yield* FollowUps.list(orgId, arjun)).followUps.find((one) => one.itemId === shared.id)
          ?.stopped,
      );
      yield* FollowUps.stop(orgId, rhea, shared.id);
      yield* FollowUps.remove(orgId, arjun, shared.id);
      assert.isUndefined(
        (yield* FollowUps.list(orgId, arjun)).followUps.find((one) => one.itemId === shared.id),
        "removed stopped follow-up should leave the list",
      );

      // 3. Card-cancelled run (undone with no stoppedBy) is listed and restartable by its setter.
      assert.isTrue(
        yield* TriggerService.cancelDeferralRun({ orgId, itemId: own.id, now: now + 1000 }),
      );
      const cardCancelled = (yield* FollowUps.list(orgId, zoya)).followUps.find(
        (one) => one.itemId === own.id,
      );
      assert.isDefined(cardCancelled?.stopped, "card-cancelled follow-up must be listed");
      yield* FollowUps.start(orgId, zoya, own.id);
      assert.isUndefined(
        (yield* FollowUps.list(orgId, zoya)).followUps.find((one) => one.itemId === own.id)
          ?.stopped,
      );

      // 4. Stopped follow-up drops off when its subject record is closed.
      yield* FollowUps.stop(orgId, rhea, held.id);
      assert.isDefined(
        (yield* FollowUps.list(orgId, rhea)).followUps.find((one) => one.itemId === held.id),
      );
      yield* sql`UPDATE kin_records SET state = 'done' WHERE org_id = ${orgId} AND key = 'C-1'`;
      assert.isUndefined(
        (yield* FollowUps.list(orgId, rhea)).followUps.find((one) => one.itemId === held.id),
        "stopped follow-up should leave the list once its subject is closed",
      );
    }).pipe(Effect.scoped, Effect.provide(testLayer)),
);

it.effect(
  "a stale Team room row below owner level can neither list nor stop a Team room follow-up",
  () =>
    Effect.gen(function* () {
      yield* setup();
      const sql = yield* SqlClient.SqlClient;
      const teamChatId = KinChatId.make("team-room-chat");
      yield* sql`INSERT INTO kin_chats (chat_id, org_id, kind, title, team_id, last_seq, created_at)
      VALUES (${teamChatId}, ${orgId}, 'team_group', 'Team', ${KIN_TEAM_ROOM_TEAM_ID}, 1, '2026-11-24T00:00:00.000Z')`;
      yield* sql`INSERT INTO kin_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
      VALUES ('tr-rhea', ${orgId}, ${teamChatId}, 'person', ${rhea.personId}, 'owner', '2026-11-24T00:00:00.000Z'),
             ('tr-meera', ${orgId}, ${teamChatId}, 'person', ${meera.personId}, 'member', '2026-11-24T00:00:00.000Z')`;
      yield* sql`INSERT INTO kin_messages (message_id, org_id, chat_id, seq, author_kind,
        author_person_id, author_member_id, author_role, kind, body, mentions_json, status, created_at)
      VALUES ('msg-team-1', ${orgId}, ${teamChatId}, 1, 'human', ${rhea.personId}, 'tr-rhea',
        'owner', 'text', 'Owner-only Team room note', '[]', 'posted', '2026-11-24T12:00:00.000Z')`;
      const teamFollowUp = deferral("team-room-marker", {
        title: "TEAM_ROOM_OWNER_ONLY_MARKER",
        said_by: "owner-a",
        source: `kin:chat:${teamChatId}:message:msg-team-1`,
        on_due: "remind",
        for_chat: true,
        chat: teamChatId,
        due: "2026-11-25T14:40:00.000Z",
      });
      const hooks = yield* MemorySyncHooks;
      yield* hooks.syncItems(orgId, {
        head: "invented-team-r1",
        items: [...heads, teamFollowUp].map((head) => ({ head, body: "" })),
        duplicateIds: new Set(),
      });
      // A row from before demotion ended Team room rows: still active, now below owner level.
      yield* sql`UPDATE kin_people SET access = 'member'
      WHERE org_id = ${orgId} AND person_id = ${meera.personId}`;
      const demotedMeera = reader("meera", false);

      const ownerListed = yield* FollowUps.list(orgId, rhea);
      assert.isDefined(
        ownerListed.followUps.find((f) => f.title === "TEAM_ROOM_OWNER_ONLY_MARKER"),
      );

      const demotedListed = yield* FollowUps.list(orgId, demotedMeera);
      assert.isUndefined(
        demotedListed.followUps.find((f) => f.title === "TEAM_ROOM_OWNER_ONLY_MARKER"),
      );

      const stopResult = yield* FollowUps.stop(orgId, demotedMeera, teamFollowUp.id).pipe(
        Effect.result,
      );
      assert.strictEqual(stopResult._tag, "Failure");
    }).pipe(Effect.scoped, Effect.provide(testLayer)),
);

it.effect(
  "Remove takes a stopped follow-up off the remover's list only; a new stop shows it to them again",
  () =>
    Effect.gen(function* () {
      yield* setup();
      const listed = (who: typeof rhea) =>
        FollowUps.list(orgId, who).pipe(
          Effect.map(({ followUps }) => followUps.find((one) => one.itemId === shared.id)),
        );
      yield* FollowUps.stop(orgId, rhea, shared.id);
      yield* FollowUps.remove(orgId, arjun, shared.id);
      yield* FollowUps.remove(orgId, arjun, shared.id);
      assert.isUndefined(yield* listed(arjun));
      // The asker and the owner still have it, stopped, to start again or remove themselves.
      for (const who of [zoya, rhea]) assert.isDefined((yield* listed(who))?.stopped);
      // Someone who can't see a follow-up can't remove it either.
      assert.include(yield* FollowUps.remove(orgId, arjun, own.id).pipe(Effect.flip), {
        reason: "not_found",
      });
      yield* FollowUps.remove(orgId, rhea, shared.id);
      assert.isUndefined(yield* listed(rhea));
      assert.isDefined(yield* listed(zoya));
      // Started again and stopped again: everyone who sees it has it back.
      yield* FollowUps.start(orgId, zoya, shared.id);
      yield* FollowUps.stop(orgId, zoya, shared.id);
      for (const who of [arjun, zoya, rhea]) assert.isDefined((yield* listed(who))?.stopped);
    }).pipe(Effect.scoped, Effect.provide(testLayer)),
);

it.effect(
  "Start again is its setter's and the owner level's in its chat: the list says so per reader, and the rest are refused",
  () =>
    Effect.gen(function* () {
      yield* setup();
      yield* FollowUps.stop(orgId, zoya, shared.id);
      const offered = (who: typeof rhea) =>
        FollowUps.list(orgId, who).pipe(
          Effect.map(
            ({ followUps }) =>
              followUps.find((one) => one.itemId === shared.id)?.startAgain === true,
          ),
        );
      // Zoya set it; Rhea is the owner and in the group. Arjun only sees it. Meera is a
      // co-owner who isn't in that group: owner level, but not in its chat.
      assert.deepStrictEqual(
        [yield* offered(zoya), yield* offered(rhea), yield* offered(arjun), yield* offered(meera)],
        [true, true, false, false],
      );
      for (const who of [arjun, meera])
        assert.deepInclude(yield* FollowUps.start(orgId, who, shared.id).pipe(Effect.flip), {
          reason: "not_allowed",
          message: FollowUps.START_AGAIN_REFUSAL,
        });
      yield* FollowUps.start(orgId, rhea, shared.id);
      assert.isUndefined(
        (yield* FollowUps.list(orgId, zoya)).followUps.find((one) => one.itemId === shared.id)
          ?.stopped,
      );
    }).pipe(Effect.scoped, Effect.provide(testLayer)),
);

it.effect(
  "a follow-up stopped by no person names nobody, and one reader's Remove moves nothing for the others",
  () =>
    Effect.gen(function* () {
      yield* setup();
      const now = Date.parse(dueAt);
      // Cancelled by its agent: no person stopped it.
      assert.isTrue(yield* TriggerService.cancelDeferralRun({ orgId, itemId: shared.id, now }));
      const stoppedFor = (who: typeof rhea) =>
        FollowUps.list(orgId, who).pipe(
          Effect.map(({ followUps }) => followUps.find((one) => one.itemId === shared.id)?.stopped),
        );
      const before = yield* stoppedFor(zoya);
      assert.isDefined(before);
      assert.isUndefined(before?.by);
      yield* TestClock.setTime(now + 3_600_000);
      yield* FollowUps.remove(orgId, arjun, shared.id);
      assert.isUndefined(yield* stoppedFor(arjun));
      assert.deepStrictEqual(yield* stoppedFor(zoya), before);
    }).pipe(Effect.scoped, Effect.provide(testLayer)),
);

it.effect(
  "a teammate restarts what they set under an owner's pause, its card says the new time and Undo works; whoever stopped it may start their own stop again",
  () =>
    Effect.gen(function* () {
      yield* setup();
      const sql = yield* SqlClient.SqlClient;
      const repo = yield* Repository.KinChatRepository;
      const widgetId = KinWidgetId.make(`deferral:${orgId}:${shared.id}`);
      // The group's own reminder, its card in the group, as arming in a shared chat posts it.
      yield* sql`INSERT INTO kin_messages (message_id, org_id, chat_id, seq, author_kind,
          author_role, kind, body, mentions_json, status, created_at)
        VALUES ('card-msg', ${orgId}, 'chat-group', 2, 'system', 'member', 'system', 'Reminder',
          '[]', 'posted', '2026-11-24T12:01:00.000Z')`;
      yield* sql`UPDATE kin_chats SET last_seq = 2 WHERE org_id = ${orgId} AND chat_id = 'chat-group'`;
      yield* sql`INSERT INTO kin_widgets (widget_id, org_id, chat_id, message_id, widget_class,
          type, state_json, awaiting_json, revision, updated_at)
        VALUES (${widgetId}, ${orgId}, 'chat-group', 'card-msg', 'native', 'deferral',
          ${JSON.stringify({ itemId: shared.id, title: shared.title, text: "Set.", dueAt: shared.due, onDue: "remind", askedBy: { personId: zoya.personId, name: "Zoya" }, actions: ["undo"] })},
          '[]', 1, '2026-11-24T12:01:00.000Z')`;
      // The owner paused it: only the owner level lifts that pause.
      yield* sql`INSERT INTO kin_scheduled_control (org_id, id, paused_at, paused_by, paused_by_owner)
        VALUES (${orgId}, ${`deferral:${shared.id}:due`}, 1, ${rhea.personId}, 1)
        ON CONFLICT (org_id, id) DO UPDATE SET paused_at = 1, paused_by = excluded.paused_by,
          paused_by_owner = 1`;
      const startAgainFor = (who: typeof rhea) =>
        FollowUps.list(orgId, who).pipe(
          Effect.map(
            ({ followUps }) =>
              followUps.find((one) => one.itemId === shared.id)?.startAgain === true,
          ),
        );
      // Zoya set it: she stops it and starts it again herself, as a teammate.
      yield* FollowUps.stop(orgId, zoya, shared.id);
      assert.isTrue(yield* startAgainFor(zoya));
      assert.isFalse(yield* startAgainFor(arjun), "Arjun neither set nor stopped it");
      const later = Date.parse(shared.due ?? "") + 3_600_000;
      yield* TestClock.setTime(later);
      yield* FollowUps.start(orgId, zoya, shared.id);
      const [control] = yield* sql<{ paused: number }>`SELECT paused_at IS NOT NULL AS paused
        FROM kin_scheduled_control WHERE org_id = ${orgId} AND id = ${`deferral:${shared.id}:due`}`;
      assert.equal(control?.paused, 1, "the owner's pause holds it");
      const card = Option.getOrThrow(yield* repo.getWidget({ orgId, widgetId }));
      assert.isNull(card.closedAt);
      assert.deepInclude(card.state, { dueAt: iso(later), actions: ["undo"] });
      // Zoya asked for it: her Undo acts on the time it now runs at.
      yield* (yield* Chat.KinChatService).act(
        { _tag: "person", orgId, personId: zoya.personId },
        {
          widgetId,
          revision: card.revision,
          actionId: "undo",
          value: shared.id,
          clientActionId: "undo-after-restart",
        },
      );
      const [run] = yield* sql<{ state: string }>`SELECT state FROM kin_deferral_runs
        WHERE org_id = ${orgId} AND item_id = ${shared.id}`;
      assert.equal(run?.state, "undone");
      // Rhea stops it, then leaves the group: still owner level, no longer in its chat, but the
      // stop is hers to undo. Meera, a co-owner outside the group, can't.
      yield* TestClock.setTime(later + 60_000);
      yield* FollowUps.start(orgId, zoya, shared.id);
      yield* FollowUps.stop(orgId, rhea, shared.id);
      yield* sql`UPDATE kin_chat_members SET left_at = '2026-11-25T12:00:00.000Z'
        WHERE org_id = ${orgId} AND member_id = 'cg-rhea'`;
      assert.isTrue(yield* startAgainFor(rhea));
      assert.isFalse(yield* startAgainFor(meera));
    }).pipe(Effect.scoped, Effect.provide(testLayer)),
);

it.effect(
  "a follow-up whose setter has left is not offered again, and can't be started again",
  () =>
    Effect.gen(function* () {
      yield* setup();
      const sql = yield* SqlClient.SqlClient;
      yield* FollowUps.stop(orgId, rhea, shared.id);
      yield* sql`UPDATE kin_people SET removed_at = '2026-11-25T09:00:00.000Z'
      WHERE org_id = ${orgId} AND person_id = ${zoya.personId}`;
      const listed = (yield* FollowUps.list(orgId, rhea)).followUps.find(
        (one) => one.itemId === shared.id,
      );
      assert.isDefined(listed?.stopped);
      assert.isUndefined(listed?.startAgain);
      assert.deepInclude(yield* FollowUps.start(orgId, rhea, shared.id).pipe(Effect.flip), {
        reason: "not_allowed",
        message: FollowUps.SETTER_LEFT_REFUSAL,
      });
    }).pipe(Effect.scoped, Effect.provide(testLayer)),
);

it.effect(
  "a teammate in a shared chat can't stop the owner's reminder or ask, so can't restart them; their own item they can",
  () =>
    Effect.gen(function* () {
      yield* setup();
      const ownersReminder = deferral("def-o1", {
        title: "Invented group reminder from the owner",
        said_by: "owner-a",
        source: "kin:chat:chat-group:message:msg-group-1",
        on_due: "remind",
        for_chat: true,
        chat: KinChatId.make("chat-group"),
        due: "2026-11-25T15:40:00.000Z",
      });
      const ownersAsk = deferral("def-o2", {
        title: "Invented question from the owner",
        said_by: "owner-a",
        source: "kin:chat:chat-group:message:msg-group-1",
        on_due: "ask",
        chat: KinChatId.make("chat-group"),
        due: "2026-11-25T16:40:00.000Z",
      });
      const arjunsOwn = deferral("def-a1", {
        title: "Invented note Arjun set",
        said_by: "arjun",
        source: "kin:chat:chat-group:message:msg-group-1",
        on_due: "remind",
        for_chat: true,
        chat: KinChatId.make("chat-group"),
        due: "2026-11-25T17:40:00.000Z",
      });
      yield* (yield* MemorySyncHooks).syncItems(orgId, {
        head: "invented-r4",
        items: [...heads, ownersReminder, ownersAsk, arjunsOwn].map((head) => ({ head, body: "" })),
        duplicateIds: new Set(),
      });
      const listedFor = (who: typeof rhea, id: string) =>
        FollowUps.list(orgId, who).pipe(
          Effect.map(({ followUps }) => followUps.find((one) => one.itemId === id)),
        );
      for (const id of [ownersReminder.id, ownersAsk.id]) {
        const seen = yield* listedFor(arjun, id);
        assert.isDefined(seen, "Arjun sees it in the group");
        assert.isUndefined(seen?.mayStop, "and isn't offered Stop");
        assert.deepInclude(yield* FollowUps.stop(orgId, arjun, id).pipe(Effect.flip), {
          reason: "not_allowed",
          message: KIN_ASKER_ONLY_REFUSAL,
        });
      }
      // His own: he stops it and starts it again.
      assert.isTrue((yield* listedFor(arjun, arjunsOwn.id))?.mayStop);
      yield* FollowUps.stop(orgId, arjun, arjunsOwn.id);
      assert.isTrue((yield* listedFor(arjun, arjunsOwn.id))?.startAgain);
      yield* FollowUps.start(orgId, arjun, arjunsOwn.id);
      assert.isUndefined((yield* listedFor(arjun, arjunsOwn.id))?.stopped);
    }).pipe(Effect.scoped, Effect.provide(testLayer)),
);

it.effect(
  "stopped, then its setter leaves: the closed card stops offering Start again and says they left",
  () =>
    Effect.gen(function* () {
      yield* setup();
      const sql = yield* SqlClient.SqlClient;
      const repo = yield* Repository.KinChatRepository;
      const widgetId = KinWidgetId.make(`deferral:${orgId}:${shared.id}`);
      yield* sql`INSERT INTO kin_messages (message_id, org_id, chat_id, seq, author_kind,
          author_role, kind, body, mentions_json, status, created_at)
        VALUES ('card-msg', ${orgId}, 'chat-group', 2, 'system', 'member', 'system', 'Reminder',
          '[]', 'posted', '2026-11-24T12:01:00.000Z')`;
      yield* sql`UPDATE kin_chats SET last_seq = 2 WHERE org_id = ${orgId} AND chat_id = 'chat-group'`;
      yield* sql`INSERT INTO kin_widgets (widget_id, org_id, chat_id, message_id, widget_class,
          type, state_json, awaiting_json, revision, updated_at)
        VALUES (${widgetId}, ${orgId}, 'chat-group', 'card-msg', 'native', 'deferral',
          ${JSON.stringify({ itemId: shared.id, title: shared.title, text: "Set.", dueAt: shared.due, onDue: "remind", askedBy: { personId: zoya.personId, name: "Zoya" }, actions: ["undo"] })},
          '[]', 1, '2026-11-24T12:01:00.000Z')`;
      yield* FollowUps.stop(orgId, rhea, shared.id);
      const stopped = Option.getOrThrow(yield* repo.getWidget({ orgId, widgetId }));
      assert.deepInclude(stopped.state, { actions: ["start_again"] });
      yield* sql`UPDATE kin_people SET removed_at = '2026-11-25T09:00:00.000Z'
        WHERE org_id = ${orgId} AND person_id = ${zoya.personId}`;
      yield* leaverChatOwn({
        orgId,
        gone: { personId: zoya.personId, displayName: "Zoya" },
        removedAt: Date.parse("2026-11-25T09:00:00.000Z"),
      });
      const after = Option.getOrThrow(yield* repo.getWidget({ orgId, widgetId }));
      assert.strictEqual(after.closedAt, stopped.closedAt);
      assert.deepInclude(after.state, { actions: [] });
      assert.deepInclude((after.state as { askedBy: object }).askedBy, { left: true });
    }).pipe(Effect.scoped, Effect.provide(testLayer)),
);
