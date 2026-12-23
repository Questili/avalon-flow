// Loaded first: the chat and trigger modules import each other.
import "../chat/AvalonChatService.ts";
import { assert, it } from "@effect/vitest";
import {
  AvalonAgentId,
  AvalonOrgId,
  AvalonPersonId,
  AVALON_PULSE_LATER_SENSES,
  AvalonRecordId,
  type AvalonOpenRead,
  STORED_ID,
} from "@t3tools/contracts";
import { scopesNamed } from "../access/AvalonScopes.testkit.ts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as Statement from "effect/sql/Statement";
import * as TestClock from "effect/testing/TestClock";
import * as Tracer from "effect/Tracer";

import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import * as AvalonChatRepository from "../chat/AvalonChatRepository.ts";
import { AvalonIdentity } from "../chat/AvalonIdentity.ts";
import * as RefreshHub from "../chat/AvalonRefreshHub.ts";
import * as AvalonEventQueue from "../lead/AvalonEventQueue.ts";
import * as AvalonPersistence from "../persistence/AvalonPersistence.ts";
import * as Pulse from "../pulse/people.ts";
import * as AvalonPulse from "../pulse/AvalonPulse.ts";
import { addJob, publishJobs } from "../spaceEngine/waits/jobs.testkit.ts";
import * as AvalonRecords from "../work/AvalonRecords.ts";
import { movePage } from "../work/workMoves.ts";
import * as AvalonOpen from "./AvalonOpen.ts";

// Invented company, people, tasks and money only: Ambermill.
const orgId = AvalonOrgId.make("ambermill");
const rhea = AvalonPersonId.make("rhea");
const arjun = AvalonPersonId.make("arjun");
const meera = AvalonPersonId.make("meera");
const dev = AvalonPersonId.make("dev");
const zoya = AvalonPersonId.make("zoya");
const chief = AvalonAgentId.make("chief");
const finance = AvalonAgentId.make("finance");
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NOW = Date.UTC(2026, 10, 19, 12);
const stamp = "2026-10-01T00:00:00.000Z";
const isoAt = (ms: number) => DateTime.formatIso(DateTime.makeUnsafe(ms));

const identity = Layer.mock(AvalonIdentity)({
  owner: { _tag: "person" as const, orgId, personId: rhea },
  isAgentThread: () => false,
  isLeadThread: () => false,
});
const layer = AvalonRecords.layer.pipe(
  Layer.provideMerge(Layer.mergeAll(AvalonChatRepository.layer, RefreshHub.layer, identity)),
  Layer.provideMerge(AvalonEventQueue.layer),
  Layer.provideMerge(AvalonPersistence.layer),
  Layer.provideMerge(makeMigratedSqliteLayer()),
);

const task = Effect.fn("test.task")(function* (entry: {
  readonly key: string;
  readonly owner: AvalonPersonId;
  readonly dueAt: number;
  readonly register?: string;
  readonly state?: string;
  readonly sensitive?: number;
  readonly teamShared?: number;
  readonly amount?: number;
}) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO avalon_records (org_id, record_id, register_id, key, title, state, owner_kind,
      owner_id, due_at, amount_minor, currency, sensitive, team_shared, created_by_kind,
      created_by_id, origin_key, created_at, updated_at)
    VALUES (${orgId}, ${`r-${entry.key}`}, ${entry.register ?? "work"}, ${entry.key},
      ${`Invented ${entry.key}`}, ${entry.state ?? "open"}, 'person', ${entry.owner},
      ${entry.dueAt}, ${entry.amount ?? null}, ${entry.amount === undefined ? null : "EUR"},
      ${entry.sensitive ?? 0}, ${entry.teamShared ?? 0}, 'person', ${entry.owner},
      ${`origin-${entry.key}`}, ${NOW - HOUR}, ${NOW - HOUR})`;
  yield* scopesNamed(orgId);
});

/** A card in a chat waiting on `person`; foreign keys are off while these are seeded. */
const waiting = Effect.fn("test.waiting")(function* (input: {
  readonly id: string;
  readonly person: AvalonPersonId;
  readonly chat: string;
  readonly reason?: string;
  readonly state?: object;
  readonly createdAt?: number;
}) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO avalon_widgets (widget_id, org_id, chat_id, message_id, widget_class, type,
      revision, state_json, awaiting_json, updated_at)
    VALUES (${`g-${input.id}`}, ${orgId}, ${input.chat}, ${`m-${input.id}`}, 'native', 'choice', 1,
      ${JSON.stringify(input.state ?? {})}, '[]', ${stamp})`;
  yield* sql`INSERT INTO avalon_waiting (waiting_id, org_id, person_id, chat_id, message_id,
      widget_id, reason, created_at)
    VALUES (${input.id}, ${orgId}, ${input.person}, ${input.chat}, NULL, ${`g-${input.id}`},
      ${input.reason ?? "decision"}, ${isoAt(input.createdAt ?? NOW - HOUR)})`;
});

const seed = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO avalon_orgs VALUES (${orgId}, 'Ambermill', ${stamp})`;
  yield* sql`INSERT INTO avalon_trigger_settings (org_id, time_zone, morning_brief, evening_summary,
      dream, full_rebuild_weekday, owner_check_weekday, owner_check, quiet_hours_json)
    VALUES (${orgId}, 'UTC', '08:30', '18:00', '02:00', 0, 1, '09:00', '[]')`;
  for (const [person, access, money, zone] of [
    [rhea, "owner", 1, null],
    [arjun, "co_owner", 0, null],
    [meera, "member", 0, null],
    [dev, "member", 1, null],
    // Fourteen hours ahead: her today is the company's tomorrow.
    [zoya, "member", 0, "Pacific/Kiritimati"],
  ] as const)
    yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access,
        sees_money, time_zone)
      VALUES (${person}, ${orgId}, ${person}, ${person}, ${stamp}, ${access}, ${money}, ${zone})`;
  yield* scopesNamed(orgId);
  for (const [agent, domain] of [
    [chief, "chief-of-staff"],
    [finance, "finance"],
  ] as const) {
    yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
      VALUES (${agent}, ${orgId}, ${agent}, 'lead', ${rhea}, ${stamp})`;
    yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, last_seq, created_at)
      VALUES (${`chat-${agent}`}, ${orgId}, 'team_group', 0, ${stamp})`;
    yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level_since, models_json,
        worker_projects_json, owner_chat_id, domain)
      VALUES (${agent}, ${orgId}, ${agent}, 0, '{}', '[]', ${`chat-${agent}`}, ${domain})`;
  }
  for (const [id, prefix] of [
    ["work", "W"],
    ["invoices", "INV"],
  ] as const)
    yield* sql`INSERT INTO avalon_registers (org_id, register_id, name, key_prefix, built_in, created_at)
      VALUES (${orgId}, ${id}, ${id}, ${prefix}, 1, 0)`;
  yield* scopesNamed(orgId);

  // Late in a Space: one of Rhea's, one of hers only owners see, and one of Meera's.
  yield* publishJobs(orgId, rhea, { [meera]: "crew" });
  yield* addJob(orgId, rhea, { what: "Invented deck", holder: rhea, due: "2026-11-17" });
  yield* addJob(orgId, rhea, {
    what: "Quiet talk",
    holder: rhea,
    due: "2026-11-17",
    hidden: "yes",
  });
  yield* addJob(orgId, rhea, { what: "Invented visit", holder: meera, due: "2026-11-17" });
  // Rhea's late task and a sensitive late one; Meera's own late task.
  yield* task({ key: "W-1", owner: rhea, dueAt: NOW - 2 * DAY });
  yield* task({ key: "W-2", owner: rhea, dueAt: NOW - 2 * DAY, sensitive: 1 });
  yield* task({ key: "W-3", owner: meera, dueAt: NOW - 2 * DAY });
  // Started an hour ago, so no due-soon or stalled fact stands for them: due later today in UTC, and due in Zoya's
  // today, the company's tomorrow.
  yield* task({ key: "W-4", owner: meera, dueAt: NOW + 3 * HOUR, state: "doing" });
  yield* task({ key: "W-5", owner: zoya, dueAt: NOW + 17 * HOUR, state: "doing" });
  yield* task({ key: "W-6", owner: meera, dueAt: NOW + 17 * HOUR, state: "doing" });
  // Overdue and shared with the team; one dropped, whose Confirm card still waits.
  yield* task({
    key: "INV-1",
    register: "invoices",
    state: "waiting",
    owner: rhea,
    dueAt: NOW - 20 * DAY,
    amount: 4_000_00,
    teamShared: 1,
  });
  yield* task({
    key: "INV-2",
    register: "invoices",
    state: "dropped",
    owner: rhea,
    dueAt: NOW - 20 * DAY,
    amount: 1_000_00,
  });

  yield* sql`PRAGMA foreign_keys = OFF`;
  for (const [chat, person, left] of [
    ["chat-rhea", rhea, null],
    ["chat-dev", dev, null],
    ["chat-team", dev, stamp],
  ] as const) {
    yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, last_seq, created_at)
      VALUES (${chat}, ${orgId}, 'team_group', 0, ${stamp}) ON CONFLICT DO NOTHING`;
    yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id,
        role, joined_at, left_at)
      VALUES (${`${chat}-${person}`}, ${orgId}, ${chat}, 'person', ${person}, 'member', ${stamp},
        ${left})`;
  }
  // Dev: one card in a chat he is in, one in a chat he left.
  yield* waiting({ id: "wait-dev", person: dev, chat: "chat-dev" });
  yield* waiting({ id: "wait-left", person: dev, chat: "chat-team" });
  // Rhea: a live approval, and three whose card settled another way.
  for (const [action, expiresAt] of [
    ["act-live", NOW + HOUR],
    ["act-expired", NOW - HOUR],
  ] as const)
    yield* sql`INSERT INTO avalon_pending_actions (action_id, org_id, idempotency_key, kind,
        target_json, resolved_json, target_digest, nonce, revision, reason, requested_by_agent_id,
        requested_by_thread_id, provenance_json, required_approvers_json, state, created_at,
        updated_at, expires_at)
      VALUES (${action}, ${orgId}, ${action}, 'invented', '{}', '{}', 'd', 'n', 0, 'r', ${chief},
        't', '{}', '[]', 'awaiting_approval', ${NOW - DAY}, ${NOW - DAY}, ${expiresAt})`;
  yield* waiting({
    id: "wait-approval",
    person: rhea,
    chat: "chat-rhea",
    reason: "approval",
    state: { actionId: "act-live" },
    createdAt: NOW - 3 * HOUR,
  });
  yield* waiting({
    id: "wait-expired",
    person: rhea,
    chat: "chat-rhea",
    reason: "approval",
    state: { actionId: "act-expired" },
  });
  yield* waiting({ id: "wait-send", person: rhea, chat: "chat-rhea", reason: "question" });
  yield* sql`INSERT INTO avalon_connection_asks (org_id, ask_id, connection_id, tool_name, pin_digest,
      payload_json, agent_id, wakeup_id, chat_id, widget_id, entry_record_id, state, proposed_at)
    VALUES (${orgId}, 'ask-1', 'conn-1', 'send', 'p',
      '{"attachments":[{"entryRecordId":"r-INV-2"}]}', ${finance}, 'wake-1', 'chat-rhea',
      'g-wait-send', 'r-INV-2', 'open', ${NOW - DAY})`;
  yield* waiting({ id: "wait-answered", person: rhea, chat: "chat-rhea" });
  yield* sql`INSERT INTO avalon_questions (question_id, org_id, agent_id, person_id, chat_id, kind,
      widget_id, question, safe, asked_at, due_at, act_at, state)
    VALUES ('q-1', ${orgId}, ${chief}, ${rhea}, 'chat-rhea', 'choice', 'g-wait-answered',
      'Invented question', 0, ${NOW - DAY}, ${NOW + DAY}, ${NOW + DAY}, 'answered')`;
  yield* sql`PRAGMA foreign_keys = ON`;
});

const [RHEAS, HIDDEN, MEERAS] = ["jobs:1", "jobs:2", "jobs:3"].map((id) =>
  AvalonRecordId.make(id),
) as [AvalonRecordId, AvalonRecordId, AvalonRecordId];
const open = (personId: AvalonPersonId, ownerLevel = false, at = NOW) =>
  AvalonOpen.compute({
    orgId,
    viewer: { personId, ownerLevel },
    at,
    acceptSenses: AVALON_PULSE_LATER_SENSES,
  });
const ids = (read: AvalonOpenRead) => read.rows.map((row) => row.id);
const factsOn = (read: AvalonOpenRead, key: string) =>
  read.rows.filter((row) => row.item._tag === "fact" && row.item.fact.subject.key === key);

it.effect("what waits in a Space is one row: hers to do, or a fact about someone else's", () =>
  Effect.gen(function* () {
    yield* seed;
    const read = yield* open(rhea, true);
    // Her own late job is a row of its own, so the pulse's fact about it is not a second one.
    assert.lengthOf(factsOn(read, RHEAS), 0);
    const own = read.rows.find((row) => row.id === `space:${RHEAS}:waits`);
    assert.isTrue(own?.late);
    assert.lengthOf(factsOn(read, MEERAS), 1);
    assert.notInclude(ids(read), `space:${MEERAS}:waits`);
    assert.strictEqual(read.counts.spaceWaits, 2);
    // Facts, then what is late, then money, then waiting.
    const kinds = read.rows.map((row) => row.item._tag);
    assert.deepStrictEqual(
      kinds.filter((kind, index) => kinds.indexOf(kind) === index),
      ["fact", "task", "spaceWait", "money", "waiting"],
    );
    assert.strictEqual(read.counts.needsYou, read.rows.length);
  }).pipe(Effect.provide(layer)),
);

it.effect("each role reads what it may see, and no more", () =>
  Effect.gen(function* () {
    yield* seed;
    // A co-owner sees every fact, the hidden one too.
    const coOwner = yield* open(arjun, true);
    for (const id of [RHEAS, HIDDEN, MEERAS]) assert.lengthOf(factsOn(coOwner, id), 1);
    // What waits on Rhea, the co-owner sees marked as hers, last and counted as nobody's here.
    const others = coOwner.rows.flatMap((row) => (row.item._tag === "waiting" ? [row] : []));
    assert.deepStrictEqual(
      others.map((row) => [row.id, row.item._tag === "waiting" && row.item.waiting.waitsFor]),
      [["waiting:wait-approval", { personId: rhea, name: "rhea" }]],
    );
    assert.strictEqual(coOwner.rows.at(-1)?.id, "waiting:wait-approval");
    assert.strictEqual(coOwner.counts.waiting, 0);
    assert.strictEqual(coOwner.counts.needsYou, coOwner.rows.length - 1);
    // Meera: her own late ones, today's and tomorrow's, and the one of Rhea's she may open.
    const member = yield* open(meera);
    assert.deepStrictEqual(
      ids(member).filter((id) => !id.startsWith("fact:")),
      ["task:W-3", `space:${MEERAS}:waits`, "task:W-4", "task:W-6"].toSorted(
        (a, b) => ids(member).indexOf(a) - ids(member).indexOf(b),
      ),
    );
    assert.lengthOf(factsOn(member, RHEAS), 1);
    assert.notInclude(JSON.stringify(member), HIDDEN);
    assert.notInclude(JSON.stringify(member), "Quiet talk");
    assert.isFalse(member.rows.some((row) => row.id.includes("INV-")));
    // Dev may read money and holds no role in Jobs: one "overdue" row, and nothing of the Space.
    const withMoney = yield* open(dev);
    const money = withMoney.rows.find((row) => row.id === "money:overdue");
    assert.deepStrictEqual(money?.item, { _tag: "money", invoices: 1 });
    assert.isFalse(withMoney.rows.some((row) => row.item._tag === "fact"));
    assert.isUndefined(withMoney.counts.spaceWaits);
    // A teammate sees nothing that waits on anyone else, owner level or not.
    for (const read of [member, withMoney])
      assert.isFalse(
        read.rows.some((row) => row.item._tag === "waiting" && row.item.waiting.waitsFor),
      );
  }).pipe(Effect.provide(layer)),
);

it.effect("computer notices stay out of Needs you without hiding a private reminder failure", () =>
  Effect.gen(function* () {
    yield* seed;
    const sql = yield* SqlClient.SqlClient;
    const before = yield* open(rhea, true);
    for (const [seq, id, message] of [
      [1, "computer", `${STORED_ID.reminderFailed}1`],
      [2, "personal", `${STORED_ID.runSkipped}2`],
    ] as const) {
      yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind,
        author_role, kind, body, mentions_json, status, created_at)
        VALUES (${message}, ${orgId}, 'chat-rhea', ${seq}, 'system', 'owner', 'system',
          'Invented reminder did not run.', '[]', 'posted', ${stamp})`;
      yield* sql`INSERT INTO avalon_waiting (waiting_id, org_id, person_id, chat_id, message_id, reason, created_at)
        VALUES (${id}, ${orgId}, ${rhea}, 'chat-rhea', ${message}, 'decision', ${stamp})`;
    }
    const read = yield* open(rhea, true);
    assert.notInclude(ids(read), "waiting:computer");
    assert.include(ids(read), "waiting:personal");
    assert.strictEqual(read.counts.waiting, before.counts.waiting + 1);
    assert.strictEqual(read.counts.needsYou, before.counts.needsYou + 1);
  }).pipe(Effect.provide(layer)),
);

it.effect("waiting counts only cards still open, in chats the person is still in", () =>
  Effect.gen(function* () {
    yield* seed;
    // Dev left the team chat: its card is not his to answer.
    const devRead = yield* open(dev);
    assert.deepStrictEqual(
      ids(devRead).filter((id) => id.startsWith("waiting:")),
      ["waiting:wait-dev"],
    );
    assert.strictEqual(devRead.counts.waiting, 1);
    // Rhea: an expired approval, a send of a voided invoice and an answered question are settled.
    const from = yield* AvalonOpen.sources({
      orgId,
      viewer: { personId: rhea, ownerLevel: true },
      at: NOW,
    });
    assert.deepStrictEqual(
      [...from.settled].toSorted(([a], [b]) => (a < b ? -1 : 1)),
      [
        ["wait-answered", "question_settled"],
        ["wait-expired", "approval_not_live"],
        ["wait-send", "send_not_open"],
      ],
    );
    const read = AvalonOpen.rowsOf(from, NOW);
    assert.deepStrictEqual(
      ids(read).filter((id) => id.startsWith("waiting:")),
      ["waiting:wait-approval"],
    );
    assert.strictEqual(read.counts.waiting, 1);
  }).pipe(Effect.provide(layer)),
);

it.effect("its tasks are the ones Tasks counts under Needs you, in Tasks' order", () =>
  Effect.gen(function* () {
    yield* seed;
    // Due in ten days: on her list, not yet in Needs you. Undated and handed back: it is.
    yield* task({ key: "W-7", owner: meera, dueAt: NOW + 10 * DAY });
    yield* task({ key: "W-8", owner: meera, dueAt: NOW + 2 * DAY });
    const sql = yield* SqlClient.SqlClient;
    yield* sql`UPDATE avalon_records SET due_at = NULL, handed_back_at = ${NOW - HOUR}
      WHERE org_id = ${orgId} AND key = 'W-8'`;
    for (const [personId, ownerLevel] of [
      [rhea, true],
      [dev, false],
      [meera, false],
      [zoya, false],
    ] as const) {
      const read = yield* open(personId, ownerLevel);
      const tasks = yield* movePage({
        orgId,
        personId,
        ownerLevel,
        filter: { at: NOW, ...(ownerLevel ? {} : { team: personId }) },
        offset: 0,
        limit: 100,
        at: NOW,
      });
      const counted = tasks.moves.filter((move) => move.group === "needsYou" && !move.under);
      const late = (key: string) => (tasks.rows.find((row) => row.key === key)?.dueAt ?? NOW) < NOW;
      assert.strictEqual(read.counts.tasks, tasks.counts.needsYou);
      // Each is a row of its own unless its fact stands for it.
      const covered = new Set(
        read.rows.flatMap((row) =>
          row.item._tag === "fact" && row.item.fact.subject.kind === "record"
            ? [row.item.fact.subject.key]
            : [],
        ),
      );
      assert.deepStrictEqual(
        ids(read).filter((id) => id.startsWith("task:")),
        counted
          .filter((move) => !covered.has(move.key))
          // Late ones lead the list, each part in Tasks' order.
          .toSorted((a, b) => Number(late(b.key)) - Number(late(a.key)))
          .map((move) => `task:${move.key}`),
      );
    }
    const member = yield* open(meera);
    assert.notInclude(ids(member), "task:W-7");
    const undated = member.rows.find((row) => row.id === "task:W-8")?.item;
    assert.isTrue(undated?._tag === "task" && undated.dueAt === undefined);
  }).pipe(Effect.provide(layer)),
);

it.effect("Later and Undo change only the reader's own list and badge", () =>
  Effect.gen(function* () {
    yield* seed;
    yield* TestClock.setTime(NOW);
    const as = (personId: AvalonPersonId) => [{ _tag: "person", orgId, personId }] as const;
    const before = yield* open(meera);
    const ownerBefore = yield* open(rhea, true);
    const fact = factsOn(ownerBefore, MEERAS)[0]!.item;
    if (fact._tag !== "fact") return yield* Effect.die(new Error("No fact."));
    const factKey = fact.fact.key;
    const until = "2026-11-20";
    const set = { orgId, action: "set", record: MEERAS, until } as const;
    const read = (id: AvalonPersonId) =>
      Pulse.read(as(id), {
        orgId,
        includeHandled: true,
        limit: 8,
        acceptSenses: AVALON_PULSE_LATER_SENSES,
      });
    // Arjun's Later is his alone, on each of his screens.
    const held = yield* Pulse.aside(as(arjun), set);
    assert.include(held.aside ?? {}, { mine: true, liftable: true, byYou: true });
    const otherDevice = yield* read(arjun);
    assert.deepStrictEqual(otherDevice.setAside, [held.aside!]);
    assert.lengthOf(factsOn(yield* open(arjun, true), MEERAS), 0);
    assert.strictEqual(otherDevice.outline?.open, (yield* read(rhea)).outline!.open - 1);
    assert.deepStrictEqual(yield* open(rhea, true), ownerBefore);
    assert.deepStrictEqual(yield* open(meera), before);
    assert.isUndefined((yield* read(rhea)).setAside);
    // Rhea's hides it from her, and the company's agents still read it.
    yield* Pulse.handle(as(rhea), { orgId, factKey, action: "set_aside", until });
    assert.lengthOf(factsOn(yield* open(rhea, true), MEERAS), 0);
    const service = yield* AvalonPulse.read({ orgId, at: NOW, viewer: { _tag: "owner" } });
    assert.isTrue(service.facts.some((one) => one.key === factKey));
    // Meera's takes the job itself off her list, until she undoes it.
    yield* Pulse.aside(as(meera), set);
    const mine = yield* open(meera);
    assert.deepStrictEqual(
      ids(mine),
      ids(before).filter((id) => id !== `space:${MEERAS}:waits`),
    );
    assert.strictEqual(mine.counts.needsYou, before.counts.needsYou - 1);
    assert.isUndefined(mine.counts.spaceWaits);
    yield* Pulse.handle(as(rhea), { orgId, factKey, action: "undo" });
    assert.deepStrictEqual(yield* open(rhea, true), ownerBefore);
    assert.deepStrictEqual(yield* open(meera), mine);
    yield* Pulse.aside(as(meera), { orgId, record: MEERAS, action: "lift" });
    assert.deepStrictEqual(yield* open(meera), before);
    // Its day comes: back on Arjun's list by itself.
    assert.lengthOf(factsOn(yield* open(arjun, true), MEERAS), 0);
    yield* TestClock.setTime(NOW + DAY);
    assert.isUndefined((yield* read(arjun)).setAside);
    assert.lengthOf(factsOn(yield* open(arjun, true, NOW + DAY), MEERAS), 1);
  }).pipe(Effect.provide(layer)),
);

it.effect("a handled fact leaves the list, and its Undo brings it back", () =>
  Effect.gen(function* () {
    yield* seed;
    const before = yield* open(rhea, true);
    const fact = factsOn(before, MEERAS)[0]!;
    if (fact.item._tag !== "fact") return yield* Effect.die(new Error("No fact."));
    const factKey = fact.item.fact.key;
    const handle = (action: "not_a_problem" | "undo") =>
      AvalonPulse.handle({
        orgId,
        at: NOW,
        viewer: { _tag: "owner" },
        by: { _tag: "person", personId: rhea },
        factKey,
        action,
      });
    yield* handle("not_a_problem");
    const handled = yield* open(rhea, true);
    assert.notInclude(ids(handled), fact.id);
    assert.strictEqual(handled.counts.needsYou, before.counts.needsYou - 1);
    yield* handle("undo");
    assert.deepStrictEqual(ids(yield* open(rhea, true)), ids(before));
  }).pipe(Effect.provide(layer)),
);

it.effect("counts stay whole past the 200 rows sent, in the same number of queries", () =>
  Effect.gen(function* () {
    yield* seed;
    const statements: Array<string> = [];
    const tracer = Tracer.make({
      span(options) {
        const span = new Tracer.NativeSpan(options);
        const end = span.end.bind(span);
        span.end = (endTime, exit) => {
          end(endTime, exit);
          const query = span.attributes.get("db.query.text");
          if (typeof query === "string") statements.push(query);
        };
        return span;
      },
    });
    const counted = Effect.fn("test.counted")(function* () {
      statements.length = 0;
      const read = yield* open(arjun, true).pipe(Effect.withTracer(tracer));
      return { read, queries: statements.length };
    });
    const small = yield* counted();
    // 21 of Arjun's tasks due later today, with no cap of 20 on them.
    for (let index = 0; index < 21; index += 1)
      yield* task({
        key: `W-${100 + index}`,
        owner: arjun,
        dueAt: NOW + HOUR + index,
        state: "doing",
      });
    const some = yield* counted();
    assert.strictEqual(
      some.read.rows.filter((row) => row.item._tag === "task").length,
      21 + small.read.rows.filter((row) => row.item._tag === "task").length,
    );
    for (let index = 21; index < 300; index += 1)
      yield* task({
        key: `W-${100 + index}`,
        owner: arjun,
        dueAt: NOW + HOUR + index,
        state: "doing",
      });
    const many = yield* counted();
    assert.lengthOf(many.read.rows, 200);
    assert.strictEqual(many.read.counts.needsYou, small.read.counts.needsYou + 300);
    assert.strictEqual(many.read.counts.tasks, small.read.counts.tasks! + 300);
    assert.strictEqual(many.queries, some.queries);
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "settledWaiting settles widget_id and raise_widget_id questions using covering indexes",
  () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      yield* sql`PRAGMA foreign_keys = OFF`;
      for (const id of ["w-none", "w-direct-closed", "w-raise-closed", "w-raise-mixed"])
        yield* waiting({ id, person: dev, chat: "chat-dev", reason: "question" });
      const insertQ = (
        qid: string,
        widgetId: string | null,
        raiseWidgetId: string | null,
        state: string,
      ) =>
        sql`INSERT INTO avalon_questions (question_id, org_id, agent_id, person_id, chat_id, kind,
          widget_id, raise_widget_id, question, safe, asked_at, due_at, act_at, state)
        VALUES (${qid}, ${orgId}, ${chief}, ${dev}, 'chat-dev', 'choice',
          ${widgetId}, ${raiseWidgetId}, 'Invented?', 1, ${NOW - HOUR}, ${NOW + DAY}, ${NOW + DAY}, ${state})`;
      yield* insertQ("q-idx-1", "g-w-direct-closed", null, "answered");
      yield* insertQ("q-idx-2", null, "g-w-raise-closed", "withdrawn");
      yield* insertQ("q-idx-3", null, "g-w-raise-mixed", "answered");
      yield* insertQ("q-idx-4", null, "g-w-raise-mixed", "open");
      yield* sql`PRAGMA foreign_keys = ON`;

      const queries: Array<readonly [string, ReadonlyArray<unknown>]> = [];
      const result = yield* AvalonOpen.openWaiting(orgId, dev, NOW).pipe(
        Effect.provideService(Statement.CurrentTransformer, (statement) =>
          Effect.sync(() => {
            const [text, params] = statement.compile();
            if (text.includes("q_by_widget")) queries.push([text, params]);
            return statement;
          }),
        ),
      );
      assert.deepStrictEqual(
        result
          .map((row) => row.waitingId)
          .filter((id) => id.startsWith("w-"))
          .toSorted(),
        ["w-none", "w-raise-mixed"],
      );

      assert.lengthOf(queries, 1);
      const [text, params] = queries[0]!;
      const plan = yield* sql.unsafe<{ detail: string }>(`EXPLAIN QUERY PLAN ${text}`, params);
      const details = plan.map((row) => row.detail).join("\n");
      assert.include(details, "avalon_questions_org_widget_state");
      assert.include(details, "avalon_questions_org_raise_widget_state");
      assert.notMatch(details, /SCAN\s+q\b/);
    }).pipe(Effect.provide(layer)),
);
