// Loaded first: the chat and trigger modules import each other.
import "../chat/AvalonChatService.ts";
import { assert, it } from "@effect/vitest";
import { AvalonAgentId, AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import type { AvalonOpenRead } from "@t3tools/contracts/avalonOpen";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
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
import * as AvalonPulse from "../pulse/AvalonPulse.ts";
import { addTask, writeAs } from "../spaceEngine/tasks.testkit.ts";
import { choiceCardState } from "../widgets/choiceCard.ts";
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
const layer = Layer.mergeAll(AvalonChatRepository.layer, RefreshHub.layer, identity).pipe(
  Layer.provideMerge(AvalonEventQueue.layer),
  Layer.provideMerge(AvalonPersistence.layer),
  Layer.provideMerge(makeMigratedSqliteLayer()),
);

const task = (
  title: string,
  holder: AvalonPersonId,
  dueAt: number,
  also?: Record<string, string>,
) =>
  addTask(orgId, rhea, { title, ownerId: holder, dueAt, ...(also === undefined ? {} : { also }) });

const readyCard = choiceCardState({
  question: "Ready?",
  options: [{ label: "Yes" }, { label: "No" }],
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
  yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind,
      author_agent_id, author_owner_person_id, author_thread_id, author_member_id, author_role, kind,
      body, mentions_json, status, created_at)
    VALUES (${`m-${input.id}`}, ${orgId}, ${input.chat}, (SELECT COUNT(*) + 1 FROM avalon_messages), 'agent',
      'chief', ${rhea}, 'thread', 'bot-member', 'member', 'text', '', '[]', 'posted', ${stamp})`;
  yield* sql`INSERT INTO avalon_widgets (widget_id, org_id, chat_id, message_id, widget_class, type,
      revision, state_json, awaiting_json, updated_at)
    VALUES (${`g-${input.id}`}, ${orgId}, ${input.chat}, ${`m-${input.id}`}, 'native', 'choice', 1,
      ${JSON.stringify({ ...readyCard, ...input.state })}, '[]', ${stamp})`;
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
  yield* TestClock.setTime(NOW);
  // tasks:1 and 2 are Rhea's late ones, the second private; 3 is Meera's late one.
  yield* task("Send the deck", rhea, NOW - 2 * DAY);
  yield* task("Salary talk", rhea, NOW - 2 * DAY, { private: "yes" });
  yield* task("Print the banner", meera, NOW - 2 * DAY);
  // tasks:4 is due today, 5 in Zoya's today and the company's tomorrow, 6 tomorrow.
  yield* task("Call the venue", meera, NOW + 3 * HOUR);
  yield* task("Book the caterer", zoya, NOW + 17 * HOUR);
  yield* task("Pack the van", meera, NOW + 17 * HOUR);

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
      payload_json, agent_id, wakeup_id, chat_id, widget_id, state, proposed_at)
    VALUES (${orgId}, 'ask-1', 'conn-1', 'send', 'p', '{}', ${finance}, 'wake-1', 'chat-rhea',
      'g-wait-send', 'declined', ${NOW - DAY})`;
  yield* waiting({ id: "wait-answered", person: rhea, chat: "chat-rhea" });
  yield* sql`INSERT INTO avalon_questions (question_id, org_id, agent_id, person_id, chat_id, kind,
      widget_id, question, safe, asked_at, due_at, act_at, state)
    VALUES ('q-1', ${orgId}, ${chief}, ${rhea}, 'chat-rhea', 'choice', 'g-wait-answered',
      'Invented question', 0, ${NOW - DAY}, ${NOW + DAY}, ${NOW + DAY}, 'answered')`;
  yield* sql`PRAGMA foreign_keys = ON`;
});

const open = (personId: AvalonPersonId, ownerLevel = false, rowCap?: number) =>
  AvalonOpen.compute({
    orgId,
    viewer: { personId, ownerLevel },
    at: NOW,
    rowCap,
    acceptSenses: ["entry_late", "entry_check"],
  });
const ids = (read: AvalonOpenRead) => read.rows.map((row) => row.id);
const factsOn = (read: AvalonOpenRead, key: string) =>
  read.rows.filter((row) => row.item._tag === "fact" && row.item.fact.subject.key === key);

it.effect("a late record is one row, late ones first, then what waits in chats", () =>
  Effect.gen(function* () {
    yield* seed;
    const read = yield* open(rhea, true);
    const about = read.rows.filter((row) => JSON.stringify(row.item).includes('tasks:1"'));
    assert.lengthOf(about, 1);
    assert.isTrue(about[0]!.late);
    const kinds = read.rows.map((row) => (row.item._tag === "waiting" ? "chat" : "record"));
    assert.deepStrictEqual(
      kinds.filter((kind, index) => kinds.indexOf(kind) === index),
      ["record", "chat"],
    );
    assert.strictEqual(read.counts.needsYou, read.rows.length);
  }).pipe(Effect.provide(layer)),
);

it.effect("each role reads what it may see, and no more", () =>
  Effect.gen(function* () {
    yield* seed;
    // A co-owner sees every fact, the sensitive one too.
    const coOwner = yield* open(arjun, true);
    assert.lengthOf(factsOn(coOwner, "tasks:1"), 1);
    assert.lengthOf(factsOn(coOwner, "tasks:2"), 1);
    // What waits on Rhea, the co-owner sees marked as hers, last and counted as nobody's here.
    const others = coOwner.rows.flatMap((row) => (row.item._tag === "waiting" ? [row] : []));
    assert.deepStrictEqual(
      others.map((row) => [row.id, row.item._tag === "waiting" && row.item.waiting.waitsFor]),
      [["waiting:wait-approval", { personId: rhea, name: "rhea" }]],
    );
    assert.strictEqual(coOwner.rows.at(-1)?.id, "waiting:wait-approval");
    assert.strictEqual(coOwner.counts.waiting, 0);
    assert.strictEqual(coOwner.counts.needsYou, coOwner.rows.length - 1);
    // Meera: her own late one and today's, not yet tomorrow's, and none of Rhea's.
    const member = yield* open(meera);
    const seen = member.rows.flatMap((row) =>
      row.item._tag === "spaceWait" ? [[row.item.wait.recordId, row.late]] : [],
    );
    assert.deepStrictEqual(seen, [
      ["tasks:3", true],
      ["tasks:4", false],
    ]);
    assert.isFalse(JSON.stringify(member).includes("Salary talk"));
    assert.isFalse(JSON.stringify(member).includes("Send the deck"));
    // Dev has no part in Tasks.
    const outsider = yield* open(dev);
    assert.isFalse(outsider.rows.some((row) => row.item._tag !== "waiting"));
    // A teammate sees nothing that waits on anyone else, owner level or not.
    for (const read of [member, outsider])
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
    // Rhea: an expired approval, a declined send and an answered question are settled.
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

it.effect("a question about one record stands for it, so the two are one row", () =>
  Effect.gen(function* () {
    yield* seed;
    const sql = yield* SqlClient.SqlClient;
    yield* sql`PRAGMA foreign_keys = OFF`;
    yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id,
        role, joined_at)
      VALUES ('chat-rhea-meera', ${orgId}, 'chat-rhea', 'person', ${meera}, 'member', ${stamp})`;
    const before = yield* open(meera);
    const ask = (id: string, about: ReadonlyArray<string>) =>
      Effect.gen(function* () {
        yield* waiting({ id, person: meera, chat: "chat-rhea", reason: "question" });
        yield* sql`INSERT INTO avalon_asks (org_id, ask_id, serial, agent_id, asker_chat_id,
            person_id, recipient, chat_id, widget_id, request_key, about_json, question, due_at,
            expires_at, asked_at, agent_name, person_name, chat_name, buttons_json, protected)
          VALUES (${orgId}, ${id}, ${about.length}, ${finance}, 'chat-finance', ${meera}, 'person',
            'chat-rhea', ${`g-${id}`}, ${id}, ${JSON.stringify(about)}, 'Still on track?',
            ${NOW + DAY}, ${NOW + 7 * DAY}, ${NOW}, 'Finance', 'Meera', 'Finance', '[]', 0)`;
      });
    yield* ask("on-track", ["tasks:4"]);
    // About two of them it is a row beside both: neither may go unseen.
    yield* ask("both", ["tasks:3", "tasks:6"]);
    const read = yield* open(meera);
    const asked = read.rows.flatMap(({ item }) =>
      item._tag === "spaceWait" && item.wait.asked !== undefined
        ? [[item.wait.recordId, item.wait.asked]]
        : [],
    );
    assert.deepStrictEqual(asked, [["tasks:4", "on-track"]]);
    assert.strictEqual(read.counts.needsYou, before.counts.needsYou + 1);
    // Answered, the record has its own row again.
    yield* sql`UPDATE avalon_waiting SET resolved_at = ${stamp} WHERE waiting_id = 'on-track'`;
    assert.notInclude(JSON.stringify((yield* open(meera)).rows), '"asked"');
  }).pipe(Effect.provide(layer)),
);

it.effect("Later and Undo change only the reader's reminders and badge, not the record", () =>
  Effect.gen(function* () {
    yield* seed;
    const record = "tasks:3";
    const about = (read: AvalonOpenRead) =>
      read.rows.filter((row) => JSON.stringify(row.item).includes(`${record}"`));
    const before = yield* open(meera);
    const ownerBefore = yield* open(rhea, true);
    // Meera's own late one is hers to do; the owners hear of it as a fact.
    assert.strictEqual(about(before)[0]!.item._tag, "spaceWait");
    const fact = factsOn(ownerBefore, record)[0]!.item;
    if (fact._tag !== "fact") return yield* Effect.die(new Error("No fact."));
    // Short of room, facts are cut first, though they rank above some of what waits on her.
    const hers = ownerBefore.rows.filter((row) => row.item._tag !== "fact");
    assert.notDeepEqual(ownerBefore.rows.slice(0, hers.length), hers);
    const cut = yield* open(rhea, true, hers.length);
    assert.deepStrictEqual(cut, { ...ownerBefore, rows: hers });
    const aside = (
      personId: AvalonPersonId,
      ownerLevel: boolean,
      action: "set" | "lift",
      until: number | null = null,
    ) =>
      AvalonPulse.aside({
        orgId,
        at: NOW,
        viewer: ownerLevel ? { _tag: "owner" } : { _tag: "people", people: [personId] },
        by: { _tag: "person", personId },
        recordKey: record,
        action,
        until,
        note: null,
        holding: { _tag: "may", forPersonId: personId, onWordOf: null },
      });
    const until = Date.UTC(2026, 10, 20);
    const held = yield* aside(arjun, true, "set", until);
    assert.include(held ?? {}, { mine: true, liftable: true, byYou: true });
    assert.lengthOf(about(yield* open(arjun, true)), 0);
    assert.deepStrictEqual(yield* open(rhea, true), ownerBefore);
    assert.deepStrictEqual(yield* open(meera), before);

    yield* aside(meera, false, "set", until);
    const mine = yield* open(meera);
    assert.lengthOf(about(mine), 0);
    assert.strictEqual(mine.counts.needsYou, before.counts.needsYou - 1);
    assert.strictEqual(mine.counts.spaceWaits, before.counts.spaceWaits! - 1);
    const service = yield* AvalonPulse.read({ orgId, at: NOW, viewer: { _tag: "owner" } });
    assert.isTrue(service.facts.some((one) => one.key === fact.fact.key));
    yield* aside(meera, false, "lift");
    assert.deepStrictEqual(yield* open(meera), before);
    // His ends on its day.
    const later = yield* AvalonOpen.compute({
      orgId,
      viewer: { personId: arjun, ownerLevel: true },
      at: NOW + DAY,
      acceptSenses: ["entry_late", "entry_check"],
    });
    assert.lengthOf(about(later), 1);
  }).pipe(Effect.provide(layer)),
);

it.effect("a handled fact leaves the owner's list, and its Undo brings it back", () =>
  Effect.gen(function* () {
    yield* seed;
    const before = yield* open(rhea, true);
    const fact = factsOn(before, "tasks:3")[0]!;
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
    const add = (count: number) =>
      writeAs(
        orgId,
        rhea,
        Array.from({ length: count }, (_, index) => ({
          do: "add" as const,
          kind: "tasks",
          with: { what: `Invented ${index}`, owner: arjun, due: "2026-11-19" },
        })),
      );
    yield* add(1);
    const small = yield* counted();
    yield* add(20);
    const some = yield* counted();
    assert.strictEqual(some.read.rows.length, small.read.rows.length + 20);
    yield* add(279);
    const many = yield* counted();
    assert.lengthOf(many.read.rows, 200);
    assert.strictEqual(many.read.counts.needsYou, small.read.counts.needsYou + 299);
    assert.strictEqual(many.read.counts.spaceWaits, small.read.counts.spaceWaits! + 299);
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

it.effect(
  "scanned bills wait on whoever added them until each is decided, and on no teammate",
  () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      const bill = (sha: string, state: string, by: AvalonPersonId, batch: string) =>
        sql`INSERT INTO avalon_bill_reads (org_id, sha256, attachment_id, chat_id, message_id, name,
          file_type, mime_type, size_bytes, batch_id, position, agent_id, card_chat_id, widget_id,
          added_by_person_id, added_at, state)
        VALUES (${orgId}, ${sha.repeat(64)}, ${`a-${sha}`}, 'chat-finance', 'm', 'Bill.jpg', 'image',
          'image/jpeg', 8, ${batch}, 0, ${finance}, 'chat-finance', ${`w-${batch}`}, ${by}, ${NOW - HOUR},
          ${state})`;
      yield* bill("a", "duplicate", rhea, "b1");
      yield* bill("b", "unreadable", rhea, "b1");
      yield* bill("c", "waiting", rhea, "b1");
      yield* bill("d", "waiting", rhea, "b2");
      const batches = (person: AvalonPersonId, ownerLevel: boolean) =>
        AvalonOpen.compute({ orgId, viewer: { personId: person, ownerLevel }, at: NOW }).pipe(
          Effect.map((open) => ({
            count: open.counts.billBatches,
            rows: open.rows.flatMap(({ item }) =>
              item._tag === "billBatch" ? [[item.batchId, item.bills]] : [],
            ),
          })),
        );
      const none = { count: undefined, rows: [] };
      assert.deepStrictEqual(yield* batches(rhea, true), { count: 1, rows: [["b1", 2]] });
      assert.deepStrictEqual(yield* batches(arjun, true), none);
      assert.deepStrictEqual(yield* batches(meera, false), none);
      // Whoever added them may no longer decide, so they wait on the owners.
      yield* sql`UPDATE avalon_bill_reads SET added_by_person_id = ${meera}`;
      assert.deepStrictEqual(yield* batches(arjun, true), { count: 1, rows: [["b1", 2]] });
      assert.deepStrictEqual(yield* batches(meera, false), none);
      yield* sql`UPDATE avalon_bill_reads SET dismissed_at = ${NOW} WHERE batch_id = 'b1'`;
      assert.deepStrictEqual(yield* batches(rhea, true), none);
    }).pipe(Effect.provide(layer)),
);
