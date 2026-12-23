import { assert, describe, it } from "@effect/vitest";
import {
  AvalonAgentId,
  AvalonOrgId,
  AvalonPersonId,
  AvalonWakeupId,
  STORED_ID,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as SqlClient from "effect/sql/SqlClient";
import * as Statement from "effect/sql/Statement";
import * as TestClock from "effect/testing/TestClock";

import * as ArrivalStore from "../arrivals/ArrivalStore.ts";
import { AvalonChatService } from "../chat/AvalonChatService.ts";
import { AvalonRefreshObserver } from "../chat/AvalonRefreshHub.ts";
import * as Chat from "../chat/layer.ts";
import { withFixtureClock } from "../fixtureClock.testkit.ts";
import * as AvalonEventQueue from "../lead/AvalonEventQueue.ts";
import * as AvalonPersistence from "../persistence/AvalonPersistence.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import { addJob, editJob, finishJob, publishJobs } from "../spaceEngine/waits/jobs.testkit.ts";
import { deliverHeld } from "../triggers/heldDelivery.ts";
import { wordOf } from "./holds.ts";
import * as AvalonPulse from "./AvalonPulse.ts";
import { senseAfresh } from "./lastTick.ts";
import { RoutineHasNowState } from "./nowState.ts";
import { screenFacts } from "./people.ts";
import { buildPulseSection } from "./prompt.ts";
import { markTold, untold } from "./told.ts";

// Invented org, people and jobs only; nothing here reads a real database.
const orgId = AvalonOrgId.make("org");
const owner = AvalonPersonId.make("owner");
const mate = AvalonPersonId.make("mate");
const other = AvalonPersonId.make("other");
const chief = AvalonAgentId.make("cos");
const finance = AvalonAgentId.make("fin");
/** Sunday 1 November 2026, 00:00 UTC. */
const B = Date.UTC(2026, 10, 1);
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const stamp = "2026-10-01T00:00:00.000Z";

const sqlite = makeMigratedSqliteLayer();
const layer = AvalonEventQueue.layer.pipe(
  Layer.provideMerge(AvalonPersistence.layer),
  Layer.provideMerge(sqlite),
);
/** Chat services too, for the pages and notices Avalon Flow posts itself. */
const chatLayer = Chat.layer.pipe(Layer.provideMerge(sqlite), withFixtureClock(B));

const seed = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO avalon_orgs VALUES (${orgId}, 'Invented Studio', ${stamp})`;
  // Unset, the host's zone would stand in; these lines are drawn in UTC.
  yield* sql`INSERT INTO avalon_trigger_settings (org_id, time_zone, morning_brief, evening_summary,
      dream, full_rebuild_weekday, owner_check_weekday, owner_check, quiet_hours_json)
    VALUES (${orgId}, 'UTC', '08:30', '18:00', '02:00', 0, 1, '09:00', '{}')`;
  yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, access, created_at)
    VALUES (${owner}, ${orgId}, 'owner', 'Arjun', 'owner', ${stamp}),
      (${mate}, ${orgId}, 'mate', 'Meera', 'member', ${stamp}),
      (${other}, ${orgId}, 'other', 'Other', 'member', ${stamp})`;
  for (const [agent, domain] of [
    [chief, "chief-of-staff"],
    [finance, "finance"],
  ] as const) {
    yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
      VALUES (${agent}, ${orgId}, ${agent}, 'lead', ${owner}, ${stamp})`;
    yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, last_seq, created_at)
      VALUES (${`chat-${agent}`}, ${orgId}, 'team_group', 0, ${stamp})`;
    yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level_since, models_json,
        worker_projects_json, owner_chat_id, domain)
      VALUES (${agent}, ${orgId}, ${agent}, 0, '{}', '[]', ${`chat-${agent}`}, ${domain})`;
  }
  yield* publishJobs(orgId, owner, { [mate]: "hand", [other]: "crew" });
});

const job = (what: string, holder: AvalonPersonId, due?: string) =>
  addJob(orgId, owner, { what, holder, ...(due === undefined ? {} : { due }) });

/** A task Finance gave a coding agent, waiting on a decision: what wakes an agent at once. */
const stuckTask = Effect.fn("test.stuckTask")(function* (id: string) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT OR IGNORE INTO avalon_wakeups (wakeup_id, org_id, agent_id, thread_id, model,
      started_at, status, event_ids)
    VALUES ('w-old', ${orgId}, ${finance}, 'thread-fin', 'test', 0, 'completed', '[]')`;
  // The card alone: its chat member and thread rows add nothing here.
  yield* sql`PRAGMA foreign_keys = OFF`;
  yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind, author_agent_id,
      author_owner_person_id, author_thread_id, author_member_id, author_role, kind, body,
      mentions_json, status, created_at)
    VALUES (${`m-${id}`}, ${orgId}, ${`chat-${finance}`},
      (SELECT COUNT(*) + 1 FROM avalon_messages WHERE chat_id = ${`chat-${finance}`}), 'agent',
      ${finance}, ${owner}, 'thread-fin', 'member-fin', 'member', 'text', '', '[]', 'posted',
      ${stamp})`;
  yield* sql`INSERT INTO avalon_widgets (widget_id, org_id, chat_id, message_id, widget_class, type,
      revision, state_json, awaiting_json, closed_at, updated_at)
    VALUES (${id}, ${orgId}, ${`chat-${finance}`}, ${`m-${id}`}, 'native', 'task', 1,
      ${JSON.stringify({ threadId: `thread-${id}`, title: "Invented export", status: "needs_decision" })},
      '[]', NULL, ${DateTime.formatIso(DateTime.makeUnsafe(B))})`;
  yield* sql`PRAGMA foreign_keys = ON`;
});
const closeTask = (id: string, closed: boolean) =>
  SqlClient.SqlClient.pipe(
    Effect.flatMap(
      (sql) =>
        sql`UPDATE avalon_widgets SET closed_at = ${closed ? stamp : null} WHERE widget_id = ${id}`,
    ),
  );

const read = (at: number, viewer: AvalonPulse.Viewer = { _tag: "owner" }) =>
  AvalonPulse.read({ orgId, at, viewer, includeHandled: true, limit: 200 });
const only = (...people: ReadonlyArray<AvalonPersonId>): AvalonPulse.Viewer => ({
  _tag: "people",
  people,
});
/** The records a viewer still has something to do about. */
const open = (at: number, viewer: AvalonPulse.Viewer = { _tag: "owner" }) =>
  AvalonPulse.read({ orgId, at, viewer }).pipe(
    Effect.map(({ facts }) => facts.map((fact) => fact.subject.key).toSorted()),
  );
const factOn = (id: string, at: number, viewer?: AvalonPulse.Viewer) =>
  read(at, viewer).pipe(Effect.map(({ facts }) => facts.find((fact) => fact.subject.key === id)!));

describe("AvalonPulse", () => {
  it.effect("tells a recent mailbox gap once, only to readers who can see the mailbox", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      const zone = "Asia/Kolkata";
      yield* sql`UPDATE avalon_trigger_settings SET time_zone = ${zone} WHERE org_id = ${orgId}`;
      yield* sql`INSERT INTO avalon_connections (org_id, connection_id, preset, label, kind,
          url_host, auth, reach, state, account_label, created_at, updated_at, person_id, removed_at)
        VALUES (${orgId}, 'company', 'google', 'Company mail', 'builtin', 'google.example',
          'oauth', 'closed', 'active', 'rhea@tidewater.example', 1, 1, NULL, NULL),
          (${orgId}, 'own', 'google', 'Own mail', 'builtin', 'google.example',
          'oauth', 'closed', 'active', NULL, 1, 1, ${mate}, NULL),
          (${orgId}, 'removed', 'google', 'Removed mail', 'builtin', 'google.example',
          'oauth', 'closed', 'active', NULL, 1, 1, ${mate}, 2)`;
      const from = Date.UTC(2026, 10, 25, 3, 30);
      const to = from + 5 * HOUR;
      const at = to + MINUTE;
      for (const connection of ["company", "own", "removed"])
        yield* ArrivalStore.gap(orgId, connection, { from, to }, "Feed gap");
      yield* ArrivalStore.gap(
        orgId,
        "company",
        { from: from - 7 * DAY, to: to - 7 * DAY },
        "Old gap",
      );
      const [stored] = yield* sql<{ id: string }>`SELECT arrival_id AS id FROM avalon_arrivals
        WHERE org_id = ${orgId} AND connection_id = 'company' AND noticed_at = ${to}
        ORDER BY arrival_id`;

      const gaps = (viewer?: AvalonPulse.Viewer) =>
        read(at, viewer).pipe(
          Effect.map(({ facts }) => facts.filter((fact) => fact.key.startsWith("mail_gap:"))),
        );
      const ownerGaps = yield* gaps();
      assert.lengthOf(ownerGaps, 2);
      const line =
        "Not read 25 Nov, 09:00–14:00. Checking approved senders' mail now; other mail from then hasn't been looked at.";
      const company = ownerGaps.find((fact) => fact.key === `mail_gap:${stored!.id}`)!;
      assert.include(company, {
        sense: "mail_gap",
        family: "system",
        wake: "brief",
        consequence: line,
      });
      assert.deepStrictEqual(company.actor, { _tag: "owner" });
      assert.strictEqual(DateTime.toEpochMillis(company.since), to);

      const personal = yield* gaps({ _tag: "people", people: [mate] });
      assert.lengthOf(personal, 1);
      assert.deepStrictEqual(personal[0]!.actor, { _tag: "person", personId: mate });
      assert.strictEqual(personal[0]!.subject.title, "Own mail");
      assert.includeDeepMembers(ownerGaps, personal);
      assert.isEmpty(yield* gaps({ _tag: "people", people: [AvalonPersonId.make("zoya")] }));
      assert.isEmpty(yield* gaps({ _tag: "people", people: [mate, owner] }));
      assert.isEmpty(yield* gaps({ _tag: "people", people: [mate], excludeOwnMail: true }));
      assert.isEmpty(screenFacts(ownerGaps, undefined));
      assert.lengthOf(screenFacts(ownerGaps, ["mail_gap"]), 2);

      const checkIn = yield* buildPulseSection({
        orgId,
        agentId: chief,
        now: at,
        wokeFor: [],
        checkIn: new Set([company.key]),
      });
      assert.strictEqual(checkIn?.byProject[0]?.facts[0]?.consequence, line);
      const told = { orgId, personId: owner, at, zone, facts: [company], anyState: true };
      assert.lengthOf(yield* untold(told), 1);
      yield* markTold({ ...told, eventId: "mail-gap-checkin" });
      const next = (yield* read(at + DAY)).facts.filter((fact) => fact.key === company.key);
      assert.lengthOf(next, 1);
      assert.isEmpty(yield* untold({ ...told, at: at + DAY, facts: next }));

      // "I've got it" holds for as long as the gap is shown, not the usual 3 days.
      const handled = yield* AvalonPulse.handle({
        orgId,
        at,
        viewer: { _tag: "owner" },
        by: { _tag: "person", personId: owner },
        factKey: company.key,
        action: "got_it",
      });
      assert.strictEqual(DateTime.toEpochMillis(handled.handled!.until!), to + 7 * DAY);
      const later = (yield* read(at + AvalonPulse.GOT_IT_MS)).facts.find(
        (fact) => fact.key === company.key,
      );
      assert.isNotNull(later?.handled);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("an afternoon check-in has live state while an ordinary pulse turn has none", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      const input = { orgId, agentId: chief, now: Date.parse("2026-11-09T15:00:00Z"), wokeFor: [] };
      assert.isUndefined(yield* buildPulseSection({ ...input, checkIn: new Set() }));
      yield* sql`INSERT INTO avalon_connections (org_id, connection_id, preset, label, kind, url_host,
          auth, reach, state, account_label, created_at, updated_at, person_id)
        VALUES (${orgId}, 'accounts', 'google', 'Accounts', 'builtin', 'gmail.googleapis.com',
          'oauth', 'closed', 'active', 'accounts@tidewater.example', 0, 0, NULL)`;
      const now = {
        at: "Mon 9 Nov, 15:00",
        lines: ["Accounts (accounts@tidewater.example): signed in"],
      };
      const quiet = yield* buildPulseSection({ ...input, checkIn: new Set() });
      assert.deepStrictEqual(quiet?.now, now);
      // The company's connections are the owner's to see.
      yield* sql`UPDATE avalon_people SET access = 'member' WHERE org_id = ${orgId} AND person_id = ${owner}`;
      assert.isUndefined(yield* buildPulseSection({ ...input, checkIn: new Set() }));
      yield* sql`UPDATE avalon_people SET access = 'owner' WHERE org_id = ${orgId} AND person_id = ${owner}`;

      const shown = yield* factOn(yield* job("Send the deck", mate, "2026-11-08"), input.now);
      const section = buildPulseSection({ ...input, checkIn: new Set([shown.key]) });
      const afternoon = yield* section;
      assert.deepStrictEqual(afternoon?.now, now);
      const morning = yield* section.pipe(Effect.provideService(RoutineHasNowState, true));
      assert.deepStrictEqual(morning?.byProject, afternoon?.byProject);
      assert.notProperty(morning, "now");
      const ordinary = yield* buildPulseSection({ ...input, wokeFor: [shown.key] });
      assert.isDefined(ordinary);
      assert.notProperty(ordinary, "now");
    }).pipe(Effect.provide(layer)),
  );

  it.effect("ticking twice wakes each agent once, and one agent's facts claim as one batch", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      const queue = yield* AvalonEventQueue.AvalonEventQueue;
      const at = B + DAY + 12 * HOUR;
      yield* stuckTask("task-1");
      yield* stuckTask("task-2");
      // What waits on a person is told to them. It wakes no agent.
      yield* job("Send the deck", mate, "2026-11-01");
      const first = yield* AvalonPulse.tick(orgId, at);
      assert.lengthOf(first.woken, 2);
      assert.isTrue(first.woken.every((key) => key.startsWith("task_stuck:")));
      assert.lengthOf((yield* AvalonPulse.tick(orgId, at + MINUTE)).woken, 0);
      const wakes = sql<{ agent: string }>`SELECT agent_id AS agent FROM avalon_events
        WHERE org_id = ${orgId} AND tag = 'pulse' ORDER BY event_id`;
      assert.deepStrictEqual(
        (yield* wakes).map((event) => event.agent),
        [finance, finance],
      );
      const claim = yield* Effect.scoped(
        queue.claim({
          orgId,
          agentId: finance,
          wakeupId: AvalonWakeupId.make("w-pulse"),
          model: "test",
        }),
      ).pipe(Effect.forkChild);
      yield* TestClock.adjust("30 seconds");
      assert.lengthOf(yield* Fiber.join(claim), 2);

      // A fact that stops being true is cleared. Back under the same key: a new wake, once.
      yield* closeTask("task-1", true);
      assert.strictEqual((yield* AvalonPulse.tick(orgId, at + 2 * MINUTE)).cleared, 1);
      yield* closeTask("task-1", false);
      const back = (yield* AvalonPulse.tick(orgId, at + 3 * MINUTE)).woken;
      assert.lengthOf(back, 1);
      assert.lengthOf((yield* AvalonPulse.tick(orgId, at + 4 * MINUTE)).woken, 0);
      assert.lengthOf(yield* wakes, 3);
      // A wake that failed is tried again, three times in all.
      for (const [minute, retries] of [
        [3, 1],
        [5, 1],
        [7, 0],
      ] as const) {
        yield* sql`UPDATE avalon_events SET state = 'failed' WHERE org_id = ${orgId}
          AND dedupe_key = ${`${back[0]}:${at + minute * MINUTE}`}`;
        const again = yield* AvalonPulse.tick(orgId, at + (minute + 2) * MINUTE);
        assert.lengthOf(again.woken, retries);
      }
    }).pipe(Effect.provide(layer)),
  );

  it.effect("a held notice whose facts all settled overnight is never posted", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      const chats = yield* AvalonChatService;
      const at = B + 3 * DAY + 12 * HOUR;
      const back = B + 5 * DAY + 12 * HOUR;
      yield* TestClock.setTime(at);
      const { chatId } = yield* chats.createDirect(
        { _tag: "person", orgId, personId: mate },
        { orgId, agentId: chief },
      );
      yield* sql`INSERT INTO avalon_lead_access (org_id, agent_id, person_id, granted_by, granted_at)
        VALUES (${orgId}, ${chief}, ${mate}, ${owner}, 0)`;
      const settled = yield* job("Send the deck", mate, "2026-11-02");
      const standing = yield* job("Call the tile shop", mate, "2026-11-02");
      for (const id of [settled, standing]) {
        const { key } = yield* factOn(id, at);
        yield* sql`INSERT INTO avalon_held_posts (hold_id, org_id, chat_id, person_id, kind, body,
            audience, held_at, deliver_at)
          VALUES (${`hold-${id}`}, ${orgId}, ${chatId}, ${mate}, ${`${STORED_ID.holderDash}${id}`},
            ${`${id} was due.`}, 'chat', ${at}, ${back})`;
        yield* sql`INSERT INTO avalon_push_about (org_id, ref, key, at)
          VALUES (${orgId}, ${`${STORED_ID.holderDash}${id}`}, ${`fact:${key}`}, ${at})`;
      }
      yield* AvalonPulse.tick(orgId, at);
      yield* finishJob(orgId, owner, settled);
      yield* AvalonPulse.tick(orgId, at + HOUR);
      yield* TestClock.setTime(back);
      yield* deliverHeld(orgId, chats);
      const posted = yield* sql<{ body: string }>`SELECT body FROM avalon_messages
        WHERE chat_id = ${chatId} AND body LIKE '%was due.' ORDER BY seq`;
      assert.deepStrictEqual(posted, [{ body: `${standing} was due.` }]);
    }).pipe(Effect.provide(chatLayer)),
  );

  it.effect("a tick moves screens' pulse for a fact whose words changed, and not for nothing", () =>
    Effect.gen(function* () {
      yield* seed;
      const touched: Array<string> = [];
      const observed = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
        effect.pipe(
          Effect.provideService(AvalonRefreshObserver, {
            touch: (_org, topic) => Effect.sync(() => void touched.push(topic)),
          }),
        );
      const at = B + 5 * DAY + 7 * MINUTE;
      const id = yield* job("Send the deck", mate, "2026-11-02");
      yield* observed(AvalonPulse.tick(orgId, at));
      touched.length = 0;
      yield* observed(AvalonPulse.tick(orgId, at));
      assert.deepStrictEqual(touched, []);
      yield* editJob(orgId, owner, id, { what: "Send the new deck" });
      const renamed = yield* observed(AvalonPulse.tick(orgId, at));
      assert.strictEqual(renamed.cleared, 0);
      assert.deepStrictEqual(touched, ["pulse"]);
      // A handling running out moves it too: it counts again on screens.
      yield* AvalonPulse.handle({
        orgId,
        at,
        viewer: { _tag: "owner" },
        by: { _tag: "agent", agentId: finance },
        factKey: (yield* factOn(id, at)).key,
        action: "got_it",
        until: at + 2 * MINUTE,
      });
      yield* observed(AvalonPulse.tick(orgId, at + MINUTE));
      touched.length = 0;
      yield* observed(AvalonPulse.tick(orgId, at + 2 * MINUTE));
      assert.deepStrictEqual(touched, ["pulse"]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("a handled fact hides until its date, or for three days, and undo brings it back", () =>
    Effect.gen(function* () {
      yield* seed;
      const at = B + 5 * DAY;
      const id = yield* job("Send the deck", mate, "2026-11-02");
      const { key } = yield* factOn(id, at);
      const handle = (action: "got_it" | "undo", until?: number) =>
        AvalonPulse.handle({
          orgId,
          at,
          viewer: { _tag: "owner" },
          by: { _tag: "agent", agentId: finance },
          factKey: key,
          action,
          until,
        });
      const handled = yield* handle("got_it", at + DAY);
      assert.strictEqual(DateTime.toEpochMillis(handled.handled!.until!), at + DAY);
      // No turn is given a fact in hand, a check-in's included.
      const shown = (when: number, checkIn: ReadonlySet<string> | undefined) =>
        buildPulseSection({ orgId, agentId: chief, now: when, wokeFor: [], checkIn }).pipe(
          Effect.map((section) =>
            section?.byProject.flatMap((group) => group.facts).find((one) => one.key === key),
          ),
        );
      assert.isUndefined(yield* shown(at, undefined));
      assert.isUndefined(yield* shown(at, new Set([key])));
      assert.isDefined(yield* shown(at + DAY, new Set([key])));
      assert.deepStrictEqual(yield* open(at + DAY - MINUTE), []);
      assert.deepStrictEqual(yield* open(at + DAY), [id]);
      yield* handle("got_it");
      assert.deepStrictEqual(yield* open(at + AvalonPulse.GOT_IT_MS - MINUTE), []);
      assert.deepStrictEqual(yield* open(at + AvalonPulse.GOT_IT_MS), [id]);
      yield* handle("undo");
      assert.deepStrictEqual(yield* open(at), [id]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("the company sets a record aside for everyone; a teammate, only for themselves", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      const at = B + 5 * DAY;
      const ours = yield* job("Send the deck", mate, "2026-11-05");
      const hers = yield* job("Call the tile shop", mate, "2026-11-02");
      const aside = (
        recordKey: string,
        by: AvalonPersonId,
        action: "set" | "lift",
        until: number | null = null,
        when = at,
      ) =>
        AvalonPulse.aside({
          orgId,
          at: when,
          viewer: by === owner ? { _tag: "owner" } : only(by),
          by: { _tag: "person", personId: by },
          recordKey,
          action,
          until,
          note: null,
          holding: { _tag: "may", forPersonId: by === owner ? null : by, onWordOf: null },
        });
      // Set aside before there is anything to say about it: what comes later is born held.
      yield* aside(ours, owner, "set", at + 8 * DAY, B);
      assert.deepStrictEqual(yield* open(at), [hers]);
      assert.deepStrictEqual(yield* open(at + 8 * DAY), [ours, hers].toSorted());
      // A new date is a new fact, and still held.
      yield* editJob(orgId, owner, ours, { due: "2026-11-03" });
      assert.deepStrictEqual(yield* open(at), [hers]);
      // Hers hides it from her alone.
      assert.include(yield* aside(hers, mate, "set"), { mine: true, liftable: true });
      assert.deepStrictEqual(yield* open(at, only(mate)), []);
      assert.deepStrictEqual(yield* open(at), [hers]);
      assert.deepStrictEqual(
        (yield* read(at)).setAside?.map((one) => one.record.key),
        [ours],
      );
      // The company's hides it from her too, and she can't lift it.
      const held = yield* factOn(ours, at, only(mate));
      assert.include(held.aside ?? {}, { mine: false, liftable: false });
      const undone = yield* AvalonPulse.handle({
        orgId,
        at,
        viewer: only(mate),
        by: { _tag: "person", personId: mate },
        factKey: held.key,
        action: "undo",
        holding: { _tag: "may", forPersonId: mate, onWordOf: null },
      }).pipe(Effect.flip);
      assert.include(undone, { reason: "not_allowed" });
      // An agent with no person's word in its turn changes nothing.
      const refused = yield* AvalonPulse.aside({
        orgId,
        at,
        viewer: { _tag: "owner" },
        by: { _tag: "agent", agentId: chief },
        recordKey: ours,
        action: "lift",
        until: null,
        note: null,
        holding: { _tag: "refused", message: "Only a person can." },
      }).pipe(Effect.flip);
      assert.strictEqual(refused.message, "Only a person can.");
      assert.deepStrictEqual(yield* open(at), [hers]);
      // Lifted, it is back, and the next check-in is told whose word that was.
      yield* aside(ours, owner, "lift");
      assert.deepStrictEqual(yield* open(at), [ours, hers].toSorted());
      yield* sql`UPDATE avalon_holds SET on_word_of = ${mate}, set_by_kind = 'agent', set_by_id = ${finance}
        WHERE org_id = ${orgId} AND for_person_id IS NULL`;
      const ended = yield* buildPulseSection({
        orgId,
        agentId: chief,
        now: at,
        wokeFor: [],
        checkIn: new Set([held.key]),
        checkInEvents: [],
      });
      assert.match(
        ended?.byProject.flatMap((group) => group.facts)[0]?.setAsideEnded ?? "",
        /^set aside by fin \(fin\) on Meera's word on \S+ until \S+; lifted by the owner on \S+$/,
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "an agent holds on a person's own word in its turn, beside Avalon's own events only",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        const event = (id: string, wakeupId: string, tag: string, json: Record<string, unknown>) =>
          sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json, received_at,
            queued_at, state, wakeup_id)
          VALUES (${id}, ${orgId}, ${chief}, ${tag}, 'P0', ${JSON.stringify(json)}, 0, 0,
            'claimed', ${wakeupId})`;
        const message = (id: string, person: AvalonPersonId, seq: number, kind = "text") =>
          sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind,
            author_person_id, author_member_id, author_role, kind, body, mentions_json, status,
            created_at)
          VALUES (${id}, ${orgId}, ${`chat-${chief}`}, ${seq}, 'human', ${person}, ${`m-${person}`},
            'member', ${kind}, 'Invented: leave it for a month', '[]', 'posted', 0)`;
        const said = (id: string, wakeupId: string, extra: Record<string, unknown> = {}) =>
          event(id, wakeupId, "chat.message", {
            _tag: "chat.message",
            chatId: `chat-${chief}`,
            messageId: id,
            ...extra,
          });
        for (const person of [owner, mate])
          yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind,
            person_id, role, joined_at)
          VALUES (${`m-${person}`}, ${orgId}, ${`chat-${chief}`}, 'person', ${person}, 'member', 0)`;
        for (const wakeupId of [
          "w-owner",
          "w-mate",
          "w-check",
          "w-passed",
          "w-mixed",
          "w-handoff",
          "w-two",
          "w-outside",
          "w-tap",
          "w-mate-check",
          "w-mate-assigned",
        ])
          yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, thread_id, model,
            started_at, status, event_ids, audience)
          VALUES (${wakeupId}, ${orgId}, ${chief}, 'thread', 'test', 0, 'completed', '[]',
            'owner_only')`;
        yield* message("own", owner, 1);
        yield* said("own", "w-owner");
        yield* message("hers", mate, 2);
        yield* said("hers", "w-mate");
        yield* event("check", "w-check", "pulse", { _tag: "pulse", checkIn: {} });
        yield* message("passed", owner, 3);
        yield* said("passed", "w-passed", { origin: { personId: owner } });
        yield* message("mixed", owner, 4);
        yield* said("mixed", "w-mixed");
        yield* event("mixed-check", "w-mixed", "pulse", { _tag: "pulse", checkIn: {} });
        const human = (person: AvalonPersonId) => ({
          provenance: { _tag: "human", personId: person, memberId: `m-${person}` },
        });
        yield* message("handoff-own", owner, 5);
        yield* said("handoff-own", "w-handoff");
        yield* message("handoff", owner, 6);
        yield* said("handoff", "w-handoff", {
          origin: { agentId: finance, chatId: `chat-${finance}` },
        });
        yield* message("two-own", owner, 7);
        yield* said("two-own", "w-two");
        yield* message("two-hers", mate, 8);
        yield* said("two-hers", "w-two");
        yield* message("outside", owner, 9);
        yield* said("outside", "w-outside");
        yield* sql`INSERT INTO avalon_wakeup_outside_reads (org_id, wakeup_id, read_at, source)
        VALUES (${orgId}, 'w-outside', 0, 'mail')`;
        yield* message("tap", owner, 10, "widget_action");
        yield* event("tap", "w-tap", "widget.action", {
          _tag: "widget.action",
          chatId: `chat-${chief}`,
          messageId: "tap",
          actionId: "hold",
        });
        yield* event("tap-record", "w-tap", "record.changed", {
          _tag: "record.changed",
          reason: "handed_back",
          provenance: { _tag: "system" },
        });
        yield* message("mate-check", mate, 11);
        yield* said("mate-check", "w-mate-check");
        yield* event("mate-check-pulse", "w-mate-check", "pulse", { _tag: "pulse", checkIn: {} });
        yield* message("mate-assigned", mate, 12);
        yield* said("mate-assigned", "w-mate-assigned");
        yield* event("mate-assigned-by-owner", "w-mate-assigned", "record.changed", {
          _tag: "record.changed",
          reason: "assigned",
          ...human(owner),
        });
        const word = (wakeupId: string) => wordOf({ orgId, agentId: chief, wakeupId });
        const ownersWord = { personId: owner, ownerLevel: true };
        assert.deepStrictEqual(yield* word("w-owner"), ownersWord);
        assert.deepStrictEqual(yield* word("w-mate"), { personId: mate, ownerLevel: false });
        assert.isNull(yield* word("w-check"));
        assert.isNull(yield* word("w-passed"));
        // Avalon's own check-in or record change beside the person's word leaves it theirs.
        assert.deepStrictEqual(yield* word("w-mixed"), ownersWord);
        assert.deepStrictEqual(yield* word("w-tap"), ownersWord);
        assert.isNull(yield* word("w-handoff"));
        assert.isNull(yield* word("w-two"));
        assert.isNull(yield* word("w-outside"));
        // A teammate's word stays theirs: a hold on it is their own, never the company's.
        assert.deepStrictEqual(yield* word("w-mate-check"), { personId: mate, ownerLevel: false });
        assert.isNull(yield* word("w-mate-assigned"));
      }).pipe(Effect.provide(layer)),
  );

  it.effect("people see only what every one of them may open, and only their own handling", () =>
    Effect.gen(function* () {
      yield* seed;
      const at = B + 5 * DAY;
      const hers = yield* job("Send the deck", mate, "2026-11-02");
      const theirs = yield* job("Call the tile shop", other, "2026-11-02");
      const hidden = yield* addJob(orgId, owner, {
        what: "Quiet talk",
        holder: mate,
        due: "2026-11-02",
        hidden: "yes",
      });
      // Meera opens only her own, Other opens everyone's, and neither the hidden one.
      assert.deepStrictEqual(yield* open(at), [hers, theirs, hidden].toSorted());
      assert.deepStrictEqual(yield* open(at, only(mate)), [hers]);
      assert.deepStrictEqual(yield* open(at, only(other)), [hers, theirs].toSorted());
      assert.deepStrictEqual(yield* open(at, only(mate, other)), [hers]);
      const { key } = yield* factOn(hers, at, only(mate));
      const gotIt = (viewer: AvalonPulse.Viewer) =>
        AvalonPulse.handle({
          orgId,
          at,
          viewer,
          by:
            viewer._tag === "owner"
              ? { _tag: "agent", agentId: chief }
              : { _tag: "person", personId: mate },
          factKey: key,
          action: "got_it",
        });
      // The owner's check-in taking it in hand leaves it with her, and hers is hers alone.
      yield* gotIt({ _tag: "owner" });
      assert.notInclude(yield* open(at), hers);
      assert.deepStrictEqual(yield* open(at, only(mate)), [hers]);
      yield* gotIt(only(mate));
      assert.deepStrictEqual(yield* open(at, only(mate)), []);
      assert.isNull((yield* factOn(hers, at)).handled);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("a second tick over the same facts writes none, and a changed one keeps the rest", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      const at = B + 5 * DAY;
      const kept = yield* job("Send the deck", mate, "2026-11-02");
      const finished = yield* job("Call the tile shop", mate, "2026-11-02");
      const first = yield* AvalonPulse.tick(orgId, at);
      assert.strictEqual(first.facts, 2);
      const writes: Array<string> = [];
      const transformer: Statement.Transformer = (statement) =>
        Effect.sync(() => {
          const text = statement.compile()[0].replace(/\s+/g, " ");
          if (/\b(?:INSERT|UPDATE|DELETE)\b/i.test(text) && /\bkin_pulse_facts\b/i.test(text))
            writes.push(text);
          return statement;
        });
      const second = yield* AvalonPulse.tick(orgId, at + 5_000).pipe(
        Effect.provideService(Statement.CurrentTransformer, transformer),
      );
      assert.include(second, { facts: 2, cleared: 0 });
      assert.deepStrictEqual(writes, []);

      yield* AvalonPulse.handle({
        orgId,
        factKey: (yield* factOn(kept, at)).key,
        action: "got_it",
        by: { _tag: "person", personId: owner },
        viewer: { _tag: "owner" },
        at: at + 6_000,
      });
      yield* finishJob(orgId, owner, finished);
      const fresh = yield* job("Book the room", mate, "2026-11-04");
      assert.strictEqual((yield* AvalonPulse.tick(orgId, at + 10_000)).cleared, 1);
      assert.deepStrictEqual(
        yield* sql`SELECT subject_record_id AS id, cleared_at AS cleared, handled_at AS handled
          FROM avalon_pulse_facts WHERE org_id = ${orgId} ORDER BY subject_record_id`,
        [
          { id: kept, cleared: null, handled: at + 6_000 },
          { id: finished, cleared: at + 10_000, handled: null },
          { id: fresh, cleared: null, handled: null },
        ],
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "unreadable mailbox sender checks wake Chief of staff once, stay clear on failed or no-DMARC mail after recovery, and wake again only if stamps turn unreadable again",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        const t1 = B + DAY + 12 * HOUR;
        const t2 = t1 + HOUR;
        const t3 = t2 + HOUR;
        const t4 = t3 + HOUR;
        const t5 = t4 + HOUR;
        yield* sql`INSERT INTO avalon_connections (org_id, connection_id, preset, label, account_label, kind, url_host, auth,
          reach, state, created_at, updated_at, person_id)
          VALUES (${orgId}, 'mb-outlook', 'microsoft', 'Outlook', 'accounts@ambermill.example', 'builtin', 'graph.microsoft.com', 'oauth', 'closed', 'active', 1, 1, NULL)`;
        for (let i = 0; i < 20; i++)
          yield* sql`INSERT INTO avalon_arrivals (org_id, arrival_id, connection_id, message_id, noticed_at, class, state, sender_check, sender_check_reason)
            VALUES (${orgId}, ${`sc-${i}`}, 'mb-outlook', ${`m-sc-${i}`}, ${t1 - (25 - i) * MINUTE}, 'other', 'settled', 'not checked', 'unknown_stamp')`;

        yield* TestClock.setTime(t1);
        const first = yield* AvalonPulse.tick(orgId, t1);
        assert.include(first.woken, "mail_sender_checks:mb-outlook");
        const fact = (yield* AvalonPulse.sense(orgId, t1)).find(
          (one) => one.key === "mail_sender_checks:mb-outlook",
        );
        assert.strictEqual(
          fact?.consequence,
          "accounts@ambermill.example (Outlook): Avalon Flow couldn't read the mail server's sender check on 20 of 20 mails this week. Bank mail and bills from it wait for you to confirm them.",
        );
        // Chief of staff finished telling the owner about the first wake.
        yield* sql`UPDATE avalon_events SET state = 'done'
          WHERE org_id = ${orgId} AND tag = 'pulse'
            AND dedupe_key LIKE 'mail_sender_checks:mb-outlook:%'`;

        // One more unreadable mail updates the count but does not wake Chief of staff a second time.
        yield* sql`INSERT INTO avalon_arrivals (org_id, arrival_id, connection_id, message_id, noticed_at, class, state, sender_check, sender_check_reason)
          VALUES (${orgId}, 'sc-20', 'mb-outlook', 'm-sc-20', ${t2 - MINUTE}, 'other', 'settled', 'not checked', 'unknown_stamp')`;
        yield* TestClock.setTime(t2);
        const second = yield* AvalonPulse.tick(orgId, t2);
        assert.notInclude(second.woken, "mail_sender_checks:mb-outlook");

        // Once 3 new mails carry readable stamps, the pulse fact clears on the next tick.
        for (let i = 0; i < 3; i++)
          yield* sql`INSERT INTO avalon_arrivals (org_id, arrival_id, connection_id, message_id, noticed_at, class, state, sender_check, sender_check_reason)
            VALUES (${orgId}, ${`sc-ok-${i}`}, 'mb-outlook', ${`m-sc-ok-${i}`}, ${t3 - (3 - i) * MINUTE}, 'other', 'settled', 'passed', NULL)`;
        yield* TestClock.setTime(t3);
        const third = yield* AvalonPulse.tick(orgId, t3);
        assert.isUndefined(
          (yield* AvalonPulse.sense(orgId, t3)).find(
            (one) => one.key === "mail_sender_checks:mb-outlook",
          ),
        );
        assert.isAtLeast(third.cleared, 1);

        // After recovery, failed spam and readable no_dmarc_for_domain mail keep it clear and do not wake again.
        yield* sql`INSERT INTO avalon_arrivals (org_id, arrival_id, connection_id, message_id, noticed_at, class, state, sender_check, sender_check_reason)
          VALUES (${orgId}, 'sc-spam', 'mb-outlook', 'm-sc-spam', ${t4 - 2 * MINUTE}, 'other', 'settled', 'failed', NULL),
          (${orgId}, 'sc-nodmarc', 'mb-outlook', 'm-sc-nodmarc', ${t4 - MINUTE}, 'other', 'settled', 'not checked', 'no_dmarc_for_domain')`;
        yield* TestClock.setTime(t4);
        const fourth = yield* AvalonPulse.tick(orgId, t4);
        assert.notInclude(fourth.woken, "mail_sender_checks:mb-outlook");
        assert.isUndefined(
          (yield* AvalonPulse.sense(orgId, t4)).find(
            (one) => one.key === "mail_sender_checks:mb-outlook",
          ),
        );

        // Only when an unreadable stamp returns does the fact reopen and wake Chief of staff again.
        yield* sql`INSERT INTO avalon_arrivals (org_id, arrival_id, connection_id, message_id, noticed_at, class, state, sender_check, sender_check_reason)
          VALUES (${orgId}, 'sc-again', 'mb-outlook', 'm-sc-again', ${t5 - MINUTE}, 'other', 'settled', 'not checked', 'unknown_stamp')`;
        yield* TestClock.setTime(t5);
        const fifth = yield* AvalonPulse.tick(orgId, t5);
        assert.include(fifth.woken, "mail_sender_checks:mb-outlook");
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "personal mailbox sender-check alert is shown only to its own person and never wakes Chief of staff",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        const t1 = B + DAY + 12 * HOUR;
        yield* sql`INSERT INTO avalon_connections (org_id, connection_id, preset, label, account_label, kind, url_host, auth,
          reach, state, created_at, updated_at, person_id)
          VALUES (${orgId}, 'mb-mate', 'microsoft', 'Outlook', 'mate@ambermill.example', 'builtin', 'graph.microsoft.com', 'oauth', 'closed', 'active', 1, 1, ${mate})`;
        for (let i = 0; i < 10; i++)
          yield* sql`INSERT INTO avalon_arrivals (org_id, arrival_id, connection_id, message_id, noticed_at, class, state, sender_check, sender_check_reason)
            VALUES (${orgId}, ${`pm-${i}`}, 'mb-mate', ${`m-pm-${i}`}, ${t1 - (15 - i) * MINUTE}, 'other', 'settled', 'not checked', 'unknown_stamp')`;

        yield* TestClock.setTime(t1);
        const tick = yield* AvalonPulse.tick(orgId, t1);
        assert.notInclude(tick.woken, "mail_sender_checks:mb-mate");

        const checksFor = (viewer: AvalonPulse.Viewer, personId?: string) =>
          AvalonPulse.read({ orgId, at: t1, viewer, personId }).pipe(
            Effect.map(({ facts }) => facts.filter((fact) => fact.sense === "mail_sender_checks")),
          );

        const own = yield* checksFor({ _tag: "people", people: [mate] });
        assert.lengthOf(own, 1);
        assert.deepStrictEqual(own[0]!.actor, { _tag: "person", personId: mate });
        assert.strictEqual(own[0]!.wake, "brief");
        assert.strictEqual(
          own[0]!.consequence,
          "mate@ambermill.example (Outlook): Avalon Flow couldn't read the mail server's sender check on 10 of 10 mails this week.",
        );
        assert.isEmpty(yield* checksFor({ _tag: "owner" }, owner));
        assert.isEmpty(yield* checksFor({ _tag: "owner" }));
        assert.isEmpty(yield* checksFor({ _tag: "people", people: [AvalonPersonId.make("zoya")] }));
        assert.isEmpty(yield* checksFor({ _tag: "people", people: [mate, owner] }));
        assert.isEmpty(yield* checksFor({ _tag: "people", people: [mate], excludeOwnMail: true }));
      }).pipe(Effect.provide(layer)),
  );
});

describe("scheduler pass retries", () => {
  it.effect("a failed pass undoes what it told, retries, then tells each thing once", () =>
    Effect.gen(function* () {
      yield* seed;
      yield* senseAfresh(orgId);
      const sql = yield* SqlClient.SqlClient;
      // Monday 08:00: a stuck task wakes Finance and Meera's page goes, in one pass.
      const at = B + DAY + 8 * HOUR;
      yield* stuckTask("task-1");
      yield* job("Send the deck", mate, "2026-11-01");

      const last: AvalonPulse.Passes = new Map();
      let sawTold = false;
      let failedOnce = false;
      const failAfterTell: Statement.Transformer = (statement) =>
        Effect.sync(() => {
          const text = statement.compile()[0];
          if (sawTold && !failedOnce) {
            failedOnce = true;
            return sql.unsafe("SELECT * FROM missing_pulse_retry_fixture");
          }
          if (/INSERT INTO avalon_pulse_told\b/i.test(text)) sawTold = true;
          return statement;
        });
      const said = Effect.gen(function* () {
        const [row] = yield* sql<{
          facts: number;
          wakes: number;
          told: number;
          pages: number;
        }>`SELECT
          (SELECT COUNT(*) FROM avalon_pulse_facts) AS facts,
          (SELECT COUNT(*) FROM avalon_events WHERE tag = 'pulse') AS wakes,
          (SELECT COUNT(*) FROM avalon_pulse_told) AS told,
          (SELECT COUNT(*) FROM avalon_messages WHERE form = 'brief') AS pages`;
        return row!;
      });
      yield* TestClock.setTime(at);
      yield* AvalonPulse.pass(last).pipe(
        Effect.provideService(Statement.CurrentTransformer, failAfterTell),
      );
      assert.isTrue(failedOnce);
      assert.isUndefined(AvalonPulse.lastTick(orgId));
      assert.deepStrictEqual(yield* said, { facts: 0, wakes: 0, told: 0, pages: 0 });

      // Five seconds later it tries again, without waiting for the next quarter hour.
      const retryAt = at + 5_000;
      yield* TestClock.setTime(retryAt);
      yield* AvalonPulse.pass(last);
      assert.strictEqual(AvalonPulse.lastTick(orgId)?.at, retryAt);
      const once = yield* said;
      assert.include(once, { facts: 2, wakes: 1, pages: 1 });
      for (const delta of [5_000, MINUTE, 14 * MINUTE]) {
        yield* TestClock.setTime(retryAt + delta);
        yield* AvalonPulse.pass(last);
        assert.strictEqual(AvalonPulse.lastTick(orgId)?.at, retryAt);
      }
      yield* TestClock.setTime(retryAt + 15 * MINUTE);
      yield* AvalonPulse.pass(last);
      assert.strictEqual(AvalonPulse.lastTick(orgId)?.at, retryAt + 15 * MINUTE);
      assert.deepStrictEqual(yield* said, once);
    }).pipe(Effect.provide(chatLayer)),
  );

  it.effect(
    "repeated failures back off between 5s and 60s, throttle warnings after three in a row, isolate other orgs, and reset after recovery",
    () => {
      const warnings: Array<{
        readonly at: number;
        readonly orgId: string;
        readonly errorTag: string;
        readonly failures: number;
      }> = [];
      let currentAt = B + DAY + 12 * HOUR;
      const captureLogger = Logger.layer(
        [
          Logger.make(({ logLevel, message }) => {
            if (
              logLevel === "Warn" &&
              Array.isArray(message) &&
              message[0] === "Avalon pulse failed" &&
              typeof message[1] === "object" &&
              message[1] !== null
            ) {
              const payload = message[1] as {
                orgId?: string;
                errorTag?: string;
                failures?: number;
              };
              warnings.push({
                at: currentAt,
                orgId: payload.orgId ?? "",
                errorTag: payload.errorTag ?? "",
                failures: payload.failures ?? 0,
              });
            }
          }),
        ],
        { mergeWithExisting: false },
      );

      return Effect.gen(function* () {
        yield* seed;
        yield* senseAfresh(orgId);
        const sql = yield* SqlClient.SqlClient;
        const otherOrg = AvalonOrgId.make("org-healthy");
        yield* senseAfresh(otherOrg);
        yield* sql`INSERT INTO avalon_orgs VALUES (${otherOrg}, 'Healthy Studio', ${stamp})`;
        yield* sql`INSERT INTO avalon_trigger_settings (org_id, time_zone, morning_brief, evening_summary,
            dream, full_rebuild_weekday, owner_check_weekday, owner_check, quiet_hours_json)
          VALUES (${otherOrg}, 'UTC', '08:30', '18:00', '02:00', 0, 1, '09:00', '{}')`;
        // While broken, every tick of orgId fails with SqlError and otherOrg stays healthy.
        let broken = true;

        const attempts: Array<number> = [];
        const observeTickStart: Statement.Transformer = (statement) =>
          Effect.sync(() => {
            const [text, params] = statement.compile();
            if (
              /SELECT l\.agent_id AS "agentId",\s*l\.domain FROM avalon_leads l/i.test(text) &&
              params.includes(orgId)
            ) {
              attempts.push(currentAt);
              if (broken) return sql.unsafe("SELECT * FROM missing_pulse_retry_fixture");
            }
            return statement;
          });

        const last: AvalonPulse.Passes = new Map();
        const runPassAt = (at: number) =>
          Effect.gen(function* () {
            currentAt = at;
            yield* TestClock.setTime(at);
            yield* AvalonPulse.pass(last).pipe(
              Effect.provideService(Statement.CurrentTransformer, observeTickStart),
            );
          });

        const t0 = B + DAY + 12 * HOUR;
        yield* runPassAt(t0);
        // Healthy org succeeds on pass 1; failing org does not retry faster than the 5s normal pass.
        assert.strictEqual(AvalonPulse.lastTick(otherOrg)?.at, t0);
        assert.isUndefined(AvalonPulse.lastTick(orgId));
        yield* runPassAt(t0 + 1_000);

        for (let elapsed = 5_000; elapsed <= 210_000; elapsed += 5_000)
          yield* runPassAt(t0 + elapsed);

        // Backoff: 5s, 10s, 20s, 40s, 60s, 60s -> attempts at 0, 5, 15, 35, 75, 135, 195s.
        assert.deepStrictEqual(
          attempts.map((at) => (at - t0) / 1_000),
          [0, 5, 15, 35, 75, 135, 195],
        );
        // Healthy org was never delayed or re-run early during orgId's failures.
        assert.strictEqual(AvalonPulse.lastTick(otherOrg)?.at, t0);
        // First 3 failures warn; 4th (at 35s, 20s after 3rd) is throttled; 5th/6th/7th warn once/min.
        assert.deepStrictEqual(
          warnings.map((w) => ({
            sec: (w.at - t0) / 1_000,
            orgId: w.orgId,
            errorTag: w.errorTag,
            failures: w.failures,
          })),
          [
            { sec: 0, orgId, errorTag: "SqlError", failures: 1 },
            { sec: 5, orgId, errorTag: "SqlError", failures: 2 },
            { sec: 15, orgId, errorTag: "SqlError", failures: 3 },
            { sec: 75, orgId, errorTag: "SqlError", failures: 5 },
            { sec: 135, orgId, errorTag: "SqlError", failures: 6 },
            { sec: 195, orgId, errorTag: "SqlError", failures: 7 },
          ],
        );

        // Repaired: the next scheduled retry at 255s succeeds and restores the 15-minute schedule.
        broken = false;
        yield* runPassAt(t0 + 255_000);
        assert.strictEqual(AvalonPulse.lastTick(orgId)?.at, t0 + 255_000);
        yield* runPassAt(t0 + 260_000);
        yield* runPassAt(t0 + 315_000);
        assert.strictEqual(AvalonPulse.lastTick(orgId)?.at, t0 + 255_000);

        // Failure count and warning budget reset after recovery.
        broken = true;
        const nextDue = t0 + 255_000 + 15 * MINUTE;
        yield* runPassAt(nextDue);
        assert.deepStrictEqual(warnings.at(-1), {
          at: nextDue,
          orgId,
          errorTag: "SqlError",
          failures: 1,
        });
        yield* runPassAt(nextDue + 5_000);
        assert.deepStrictEqual(warnings.at(-1), {
          at: nextDue + 5_000,
          orgId,
          errorTag: "SqlError",
          failures: 2,
        });
      }).pipe(Effect.provide(Layer.merge(layer, captureLogger)));
    },
  );
});
