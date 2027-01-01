import { assert, describe, expect, it, vi } from "@effect/vitest";
import {
  AvalonAgentId,
  AvalonChatId,
  AvalonOrgId,
  AvalonPersonId,
  AvalonWakeupId,
} from "@t3tools/contracts/avalonChat";
import {
  AvalonEvent,
  AvalonMemoryItemId,
  type AvalonPulseOutsideLine,
} from "@t3tools/contracts/avalonLead";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { RunId } from "@t3tools/contracts/baseSchemas";
import * as Clock from "effect/Clock";
import * as Fiber from "effect/Fiber";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import * as ArrivalStore from "../arrivals/ArrivalStore.ts";
import { inStudio, openStudio } from "../connections/studio.testkit.ts";
import { classify, type ArrivalHeaders } from "../arrivals/classify.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import { makeCheckIn } from "../handler/kinds/checkIn.ts";
import * as AvalonEventQueue from "../lead/AvalonEventQueue.ts";
import { leadWakeup } from "../lead/LeadDelivery.testkit.ts";
import { spaceStore } from "../spaceEngine/service/SpaceRecords.ts";
import {
  addJob,
  addJobs,
  editJob,
  finishJob,
  publishJobs,
} from "../spaceEngine/waits/jobs.testkit.ts";
import { clearStopRequest } from "../lead/AvalonStop.ts";
import {
  inheritOutside,
  markOutside,
  outsideRead,
  snapshotSource,
  stampReads,
  storedStamp,
} from "../lead/OutsideContent.ts";
import { runAvalonMigrations } from "../persistence/AvalonMigrations.ts";
import { coveredToday, looseOffsetMs, queueCheckIn } from "./checkIn.ts";
import { toolAdmitted } from "../lead/SharedTools.ts";
import { openDeclines } from "./declines.ts";
import { PulseHandleInput, runHandle } from "./mcp.ts";
import { buildPulseSection, checkInIndex } from "./prompt.ts";
import { toldBy, untold } from "./told.ts";
import { missedCheckIns, missedSlot } from "./checkInCatchUp.ts";
import * as Left from "./leftForCheckIn.ts";
import { turnAudience, turnChat } from "../lead/Audience.ts";
import { scheduleRows } from "../scheduled/rows.ts";
import * as AvalonSchedules from "../triggers/avalonSchedules.ts";
import { followOwnerZone, onHostClock } from "./checkInSeeds.ts";
import * as AvalonPulse from "./AvalonPulse.ts";
import { deliverHeld } from "../triggers/heldDelivery.ts";
import { raiseAt } from "../questions/rules.ts";
import { inHoursAt, nudge, teamHoursNow } from "./nudge.ts";
import { newCompanyProfileJson } from "../work/companyProfile.ts";
import {
  mailLine,
  type OutsideRead,
  type OutsideSource,
  outsideKey,
  poll,
  wakeMatches,
} from "./outside.ts";

// Invented company, people, mail and calendar only; nothing here reads a real database or service.
const orgId = AvalonOrgId.make("org");
const owner = AvalonPersonId.make("owner");
const mate = AvalonPersonId.make("mate");
const chief = AvalonAgentId.make("cos");
const finance = AvalonAgentId.make("fin");
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
// Monday 16 November 2026, 15:25 UTC: the afternoon check-in's window opens.
const MONDAY = Date.UTC(2026, 10, 16);
const SLOT = MONDAY + 15 * HOUR + 25 * MINUTE;
const stamp = "2026-10-01T00:00:00.000Z";
const afternoon = AvalonMemoryItemId.make("checkin-afternoon");
const decodeEventJson = Schema.decodeUnknownSync(Schema.fromJsonString(AvalonEvent));

const layer = AvalonEventQueue.layer.pipe(
  Layer.provideMerge(Layer.effectDiscard(runAvalonMigrations())),
  Layer.provideMerge(makeMigratedSqliteLayer()),
);
const fileLayer = AvalonEventQueue.layer.pipe(
  Layer.provideMerge(Layer.effectDiscard(runAvalonMigrations())),
  Layer.provideMerge(makeMigratedSqliteLayer({ storage: "file" })),
);

const seed = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO avalon_orgs VALUES (${orgId}, 'Invented Studio', ${stamp})`;
  // The company keeps UTC, as the host the tests pass does, whatever clock runs them.
  yield* sql`INSERT INTO avalon_trigger_settings VALUES (${orgId}, 'UTC', '08:30', '18:30', '03:00',
    0, 1, '09:00', '[]')`;
  yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at,
      time_zone, work_hours_json)
    VALUES (${owner}, ${orgId}, 'owner', 'Arjun', ${stamp}, NULL, NULL),
      (${mate}, ${orgId}, 'mate', 'Meera', ${stamp}, 'UTC',
        '{"days":[1,2,3,4,5],"start":"09:00","end":"18:00"}')`;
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
  yield* publishJobs(orgId, owner, { [mate]: "hand" });
});

const companyClock = Effect.fn("test.companyClock")(function* (zone: string, quiet = "[]") {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`UPDATE avalon_trigger_settings SET time_zone = ${zone}, quiet_hours_json = ${quiet}
    WHERE org_id = ${orgId}`;
});

/** A job that waits on someone, the owner unless said, due at a minute on the company's UTC clock. */
const job = (what: string, dueAt: number, holder: AvalonPersonId = owner) =>
  addJob(orgId, owner, {
    what,
    holder,
    due: DateTime.formatIso(DateTime.makeUnsafe(dueAt)).slice(0, 16),
  });

const mail = (id: string, who: string, subject: string): AvalonPulseOutsideLine => ({
  source: "mail",
  connection: "Google",
  id,
  at: "Mon, 16 Nov 2026 10:41:00 +0000",
  who,
  subject,
  where: null,
});
const mailbox = "company-mail";
const companyMail = "hello@tidewater.example";
const addMailbox = Effect.fn("test.addMailbox")(function* (connectionId = mailbox) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO avalon_connections (org_id, connection_id, preset, label, kind, url_host,
      auth, reach, state, created_at, updated_at)
    VALUES (${orgId}, ${connectionId}, 'google', 'Google', 'builtin', 'google.example',
      'oauth', 'closed', 'active', 0, 0)`;
});

const storeArrival = Effect.fn("test.storeArrival")(function* (
  line: AvalonPulseOutsideLine,
  fromAddress: string,
  options: {
    readonly connectionId?: string;
    readonly messageId?: string;
    readonly receivedAt?: number;
    readonly headers?: Partial<ArrivalHeaders>;
  } = {},
) {
  const connectionId = options.connectionId ?? mailbox;
  const threadId = line.thread!;
  const messageId = options.messageId ?? line.id;
  const classified = classify(
    {
      threadId,
      from: line.who,
      fromAddress,
      to: line.to === undefined ? [] : [line.to],
      cc: [],
      subject: line.subject!,
      authResults: [],
      listUnsubscribe: false,
      precedence: null,
      autoSubmitted: null,
      bulk: false,
      hasFile: false,
      ...options.headers,
    },
    yield* ArrivalStore.rowsFor(orgId, connectionId, [companyMail], [fromAddress], [line.subject!]),
  );
  assert.isTrue(
    yield* ArrivalStore.claim(
      orgId,
      {
        arrivalId: ArrivalStore.arrivalIdOf(orgId, connectionId, messageId),
        connectionId,
        messageId,
        threadId,
        mailKey: null,
        fromAddress,
        receivedAt: options.receivedAt ?? SLOT - MINUTE,
        class: classified.class,
        reason: classified.reason,
        needsLook: classified.look !== undefined,
        hasFile: null,
        senderCheck: null,
      },
      SLOT,
      false,
    ),
  );
});

const outsideMail = (id: string, who: string, subject: string, to?: string) => ({
  ...mail(id, who, subject),
  thread: id.split(":")[0]!,
  ...(to === undefined ? {} : { to }),
});

const mailOutside = (lines: ReadonlyArray<AvalonPulseOutsideLine>, identified = lines) => ({
  lines,
  seen: [],
  mailThreads: new Map(
    identified.map((line) => [line, { connectionId: mailbox, threadId: line.thread! }]),
  ),
});
const source = (lines: ReadonlyArray<AvalonPulseOutsideLine>): OutsideSource => ({
  read: () => Effect.succeed({ lines, seen: [] }),
  seen: () => Effect.void,
});
const nothingOutside: OutsideRead = { lines: [], seen: [] };
const quietOwnerCheckIn = { _tag: "nothing_new", advanceOutsideCursor: true } as const;

/**
 * The check-ins whose minute has come by `at` ran: only one still held past it (quiet hours, away)
 * is still waiting, for a later one to go instead of (`heldPast`).
 */
const ranBy = (at: number) =>
  SqlClient.SqlClient.pipe(
    Effect.flatMap(
      (sql) => sql`UPDATE avalon_events SET state = 'done' WHERE org_id = ${orgId} AND tag = 'pulse'
        AND state = 'queued' AND COALESCE(not_before, 0) <= ${at}
        AND json_extract(json, '$.checkIn') IS NOT NULL`,
    ),
  );

const checkIn = (dueAt: number, outside: OutsideRead = nothingOutside, at = dueAt) =>
  ranBy(at).pipe(
    Effect.andThen(
      queueCheckIn({
        orgId,
        agentId: chief,
        scheduleId: afternoon,
        title: "Afternoon check-in",
        what: "Afternoon check-in.",
        dueAt,
        looseAt: "15:30",
        zone: "UTC",
        at,
        outside,
      }),
    ),
  );

const checkInChat = Effect.gen(function* () {
  yield* seed;
  const sql = yield* SqlClient.SqlClient;
  const chatId = `chat-${chief}`;
  yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind,
      person_id, agent_id, role, joined_at)
    VALUES ('reader', ${orgId}, ${chatId}, 'person', ${owner}, NULL, 'owner', ${stamp}),
      ('lead', ${orgId}, ${chatId}, 'agent', NULL, ${chief}, 'member', ${stamp})`;
  const share = sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind,
      person_id, role, joined_at)
    VALUES ('guest', ${orgId}, ${chatId}, 'person', ${mate}, 'member', ${stamp})`;
  return { sql, chatId, share };
});

const checkInFeed = Effect.fn("test.checkInFeed")(function* (lines: OutsideRead["lines"]) {
  const cursor = { connectionId: mailbox, until: SLOT, cursor: "next" };
  const seen: Array<OutsideRead["seen"][number]> = [];
  const prepare = yield* makeCheckIn({
    read: () => Effect.succeed(seen.length ? nothingOutside : { lines, seen: [cursor] }),
    seen: (_, cursors) =>
      Effect.sync(() => {
        seen.push(...cursors);
      }),
  });
  const run = Effect.fn("test.runCheckIn")(function* (at: number) {
    yield* ranBy(at);
    const fire = yield* prepare(orgId, chief, afternoon, false);
    const result = yield* fire(
      {
        orgId,
        agentId: chief,
        scheduleId: afternoon,
        title: "Check in",
        what: "News",
        dueAt: at,
        looseAt: null,
        zone: "UTC",
        at,
      },
      DateTime.formatIso(DateTime.makeUnsafe(at)),
      () => Effect.void,
    );
    yield* result.afterCommit;
    return result.outcome;
  });
  return { run, seen, cursor };
});

const zoya = AvalonPersonId.make("zoya");
const arjun = AvalonPersonId.make("arjun");
const declineAt = MONDAY + 11 * HOUR;
const tomorrow = MONDAY + DAY + 12 * HOUR;
const declineTurn = { orgId, agentId: chief, wakeupId: "decline-turn" };
const handleInput = Schema.decodeUnknownOption(PulseHandleInput);
const decline = Effect.fn("test.decline")(function* (factKey: string) {
  const options = { action: "declined", factKey };
  const decoded = handleInput(options);
  assert.isTrue(Option.isSome(decoded), "pulse_handle accepts declined");
  assert.isTrue(yield* toolAdmitted(declineTurn, "pulse_handle", options));
  return yield* runHandle(declineTurn, Option.getOrThrow(decoded));
});

const chatLine = Effect.fn("test.chatLine")(function* (input: {
  id: string;
  person?: AvalonPersonId;
  to?: AvalonPersonId | AvalonAgentId;
  seq: number;
  at: number;
  replyTo?: string;
  clientId?: string;
  memberId?: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  const { id, person, seq, at, replyTo, clientId } = input;
  const recipient = input.to ?? person ?? zoya;
  yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind,
      author_person_id, author_agent_id, author_owner_person_id, author_thread_id,
      author_member_id, author_role, kind, body, mentions_json, status, created_at, reply_to, client_message_id)
    VALUES (${id}, ${orgId}, ${`chat-${recipient}`}, ${seq}, ${person ? "human" : "agent"},
      ${person ?? null}, ${person ? null : chief}, ${person ? null : owner}, ${person ? null : "thread"},
      ${input.memberId ?? (person ? `member-${person}` : `lead-${recipient}`)},
      'member', 'text', 'Invented message', '[]', 'posted',
      ${DateTime.formatIso(DateTime.makeUnsafe(at))}, ${replyTo ?? null}, ${clientId ?? null})`;
});

const seedDecline = Effect.fn("test.seedDecline")(function* (recipient = zoya) {
  yield* seed;
  yield* TestClock.setTime(declineAt);
  const sql = yield* SqlClient.SqlClient;
  yield* sql`UPDATE avalon_people SET display_name = 'Rhea' WHERE org_id = ${orgId} AND person_id = ${owner}`;
  for (const [person, name] of [
    [zoya, "Zoya"],
    [arjun, "Arjun"],
  ] as const) {
    const chat = `chat-${person}`;
    yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, time_zone)
      VALUES (${person}, ${orgId}, ${person}, ${name}, ${stamp}, 'UTC')`;
    yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, direct_key, last_seq, created_at)
      VALUES (${chat}, ${orgId}, 'direct', ${`${person}:${chief}`}, 0, ${stamp})`;
    yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id,
        agent_id, role, joined_at)
      VALUES (${`member-${person}`}, ${orgId}, ${chat}, 'person', ${person}, NULL, 'member', ${stamp}),
        (${`lead-${person}`}, ${orgId}, ${chat}, 'agent', NULL, ${chief}, 'member', ${stamp})`;
  }
  const store = yield* spaceStore();
  for (const [person, role] of [
    [zoya, "hand"],
    [arjun, "crew"],
  ] as const)
    yield* store.setRoles(orgId, { space: "jobs", person, roles: [role], by: owner });
  const id = yield* job("Freight mock-up", MONDAY - 4 * DAY, zoya);
  const factKey = yield* freightFact(declineAt);
  const day = "2026-11-16";
  yield* sql`INSERT INTO avalon_pulse_nudges (org_id, person_id, day, agent_id, chat_id, fact_key, sent_at)
    VALUES (${orgId}, ${recipient}, ${day}, ${chief}, ${`chat-${recipient}`}, ${factKey}, ${declineAt - HOUR})`;
  yield* chatLine({
    id: "nudge",
    to: recipient,
    seq: 1,
    at: declineAt - HOUR,
    clientId: `send:pulse-nudge:${recipient}:${day}`,
  });
  yield* chatLine({
    id: "answer",
    person: zoya,
    seq: 2,
    at: declineAt,
    ...(recipient === zoya ? { replyTo: "nudge" } : {}),
  });
  yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, model, started_at, status,
      event_ids, audience)
    VALUES (${declineTurn.wakeupId}, ${orgId}, ${chief}, 'test', ${declineAt}, 'running', '[]', 'shared')`;
  yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json, received_at,
      queued_at, state, wakeup_id)
    VALUES ('decline-event', ${orgId}, ${chief}, 'chat.message', 'P0',
    '{"_tag":"chat.message","chatId":"chat-zoya","messageId":"answer"}',
    ${declineAt}, ${declineAt}, 'claimed', ${declineTurn.wakeupId})`;
  return { sql, factKey, id };
});

const freightFact = Effect.fn("test.freightFact")(function* (at: number) {
  const { facts } = yield* AvalonPulse.read({
    orgId,
    at,
    viewer: { _tag: "people", people: [zoya] },
  });
  const fact = facts.find((item) => item.subject.title === "Freight mock-up");
  assert.isDefined(fact);
  return fact!.key;
});

const nudgeFreight = Effect.fn("test.nudgeFreight")(function* (
  at: number,
  person = "Zoya",
  alsoSeenBy?: ReadonlyArray<AvalonPersonId>,
) {
  const factKey = yield* freightFact(at);
  return yield* nudge({
    orgId,
    agentId: chief,
    at,
    person,
    ...(alsoSeenBy === undefined ? {} : { alsoSeenBy }),
    factKey,
    text: "The mock-up was due. The freight review depends on it.",
    chatFor: (id) => Effect.succeed(AvalonChatId.make(`chat-${id}`)),
    post: () => Effect.undefined,
  }).pipe(
    Effect.as("sent"),
    Effect.catchTags({ AvalonChatError: (error) => Effect.succeed(error.message) }),
  );
});

it.effect("a nudge the person declined is not repeated until the thing changes", () =>
  Effect.gen(function* () {
    const { sql, factKey, id } = yield* seedDecline();
    yield* decline(factKey);
    assert.include(yield* nudgeFreight(tomorrow), "Zoya turned down a nudge about this.");
    assert.lengthOf(
      yield* sql`SELECT 1 FROM avalon_pulse_nudges WHERE org_id = ${orgId}
      AND person_id = ${zoya} AND day = '2026-11-17'`,
      0,
    );
    yield* editJob(orgId, owner, id, { due: "2026-11-12T01:00" });
    assert.include(yield* nudgeFreight(tomorrow), "Zoya turned down a nudge about this.");
    yield* editJob(orgId, owner, id, { due: "2026-11-13" });
    assert.strictEqual(yield* nudgeFreight(tomorrow), "sent");
  }).pipe(Effect.provide(layer)),
);

it.effect("a third nudge about the same thing waits until the first two are read", () =>
  Effect.gen(function* () {
    const { sql } = yield* seedDecline();
    assert.strictEqual(yield* nudgeFreight(tomorrow), "sent");
    yield* chatLine({
      id: "nudge-2",
      to: zoya,
      seq: 3,
      at: tomorrow,
      clientId: `send:pulse-nudge:${zoya}:2026-11-17`,
    });
    assert.include(yield* nudgeFreight(tomorrow + DAY), "Zoya hasn't read the last two reminders");
    yield* sql`INSERT INTO avalon_read_state (org_id, chat_id, member_id, last_read_seq, updated_at)
      VALUES (${orgId}, 'chat-zoya', 'member-zoya', 3, ${stamp})`;
    assert.strictEqual(yield* nudgeFreight(tomorrow + DAY), "sent");
  }).pipe(Effect.provide(layer)),
);

it.effect("in a turn others read, a nudge goes only about a fact every one of them sees", () =>
  Effect.gen(function* () {
    yield* seedDecline();
    // Meera can't see Zoya's fact: answered exactly as a fact Zoya has none of, so a guessed key
    // never tells her that a colleague has one.
    const hidden = yield* nudgeFreight(tomorrow, "Zoya", [mate]);
    const none = yield* nudge({
      orgId,
      agentId: chief,
      at: tomorrow,
      person: "Zoya",
      alsoSeenBy: [mate],
      factKey: "space_wait:jobs:jobs:999:waits:due=2026-11-12",
      text: "That was due.",
      chatFor: (id) => Effect.succeed(AvalonChatId.make(`chat-${id}`)),
      post: () => Effect.undefined,
    }).pipe(
      Effect.as("sent"),
      Effect.catchTags({ AvalonChatError: (error) => Effect.succeed(error.message) }),
    );
    assert.strictEqual(hidden, none);
    assert.include(hidden, "Zoya can't see that fact, or it no longer needs attention.");
    assert.strictEqual(yield* nudgeFreight(tomorrow, "Zoya", [arjun]), "sent");
  }).pipe(Effect.provide(layer)),
);

it.effect("another person can still be nudged about a declined thing", () =>
  Effect.gen(function* () {
    const { factKey } = yield* seedDecline();
    yield* decline(factKey);
    assert.strictEqual(yield* nudgeFreight(tomorrow, "Arjun"), "sent");
    assert.include(yield* nudgeFreight(tomorrow), "Zoya turned down a nudge about this.");
  }).pipe(Effect.provide(layer)),
);

it.effect.each(["comment", "reply", "undo"] as const)(
  "the person raising it ends the decline (%s)",
  (raises) =>
    Effect.gen(function* () {
      const { sql, factKey, id } = yield* seedDecline();
      if (raises === "reply")
        yield* sql`UPDATE avalon_messages SET reply_to = NULL WHERE org_id = ${orgId} AND message_id = 'answer'`;
      yield* decline(factKey);
      assert.include(yield* nudgeFreight(tomorrow), "Zoya turned down a nudge about this.");
      if (raises === "comment")
        yield* sql`INSERT INTO avalon_engine_record_notes (org_id, note_id, record_id, seq, author_kind,
          author_id, body, request_hash, created_at)
          VALUES (${orgId}, 'comment', ${id}, 1, 'person', ${zoya}, 'Invented note', 'test', ${declineAt + HOUR})`;
      else if (raises === "reply") {
        yield* chatLine({ id: "linked", seq: 3, at: declineAt + HOUR });
        yield* sql`INSERT INTO avalon_message_names (org_id, message_id, names_json)
          VALUES (${orgId}, 'linked', ${JSON.stringify([{ key: id, text: "Freight mock-up" }])})`;
        yield* chatLine({
          id: "raised",
          person: zoya,
          seq: 4,
          at: declineAt + 2 * HOUR,
          replyTo: "linked",
        });
      } else yield* runHandle(declineTurn, { factKey, action: "undo" });
      assert.strictEqual(yield* nudgeFreight(tomorrow), "sent");
    }).pipe(Effect.provide(layer)),
);

it.effect("a check-in lists a standing decline once, with whose word it was", () =>
  Effect.gen(function* () {
    const { sql, factKey, id } = yield* seedDecline();
    yield* decline(factKey);
    const section = Effect.fn("test.declineSection")(function* (at: number) {
      const [event] = yield* sql<{
        id: string;
      }>`SELECT event_id AS id FROM avalon_events WHERE org_id = ${orgId}
        AND received_at = ${at} AND tag = 'pulse' ORDER BY event_id`;
      const checkInEvents = event === undefined ? [] : [event.id];
      return yield* buildPulseSection({
        orgId,
        agentId: chief,
        now: at,
        wokeFor: [],
        checkIn: yield* toldBy(orgId, checkInEvents),
        checkInEvents,
      });
    });
    assert.include(yield* checkIn(SLOT), { _tag: "queued" });
    const first = yield* section(SLOT);
    assert.deepStrictEqual(first?.setAside, [
      "jobs:1 Freight mock-up: Zoya turned down a nudge about it, so no more nudges to Zoya about it until it changes or Zoya brings it up.",
    ]);
    assert.isTrue(first?.facts.some(({ about }) => about.includes("Freight mock-up")));
    const open = (at: number) => openDeclines({ orgId, personId: owner, at, replacing: [] });
    assert.lengthOf(yield* open(SLOT), 0);
    // A check-in the host slept past its day told nobody.
    assert.lengthOf(yield* open(SLOT + DAY), 1);
    yield* checkIn(SLOT + DAY);
    assert.isUndefined((yield* section(SLOT + DAY))?.setAside);
    yield* finishJob(orgId, owner, id);
    assert.isUndefined((yield* section(SLOT))?.setAside);
  }).pipe(Effect.provide(layer)),
);

it.effect("only the person who answered can decline", () =>
  Effect.gen(function* () {
    const { factKey } = yield* seedDecline(arjun);
    assert.isFalse(
      yield* toolAdmitted(declineTurn, "pulse_handle", { factKey, action: "set_aside" }),
    );
    const error = yield* Effect.flip(decline(factKey));
    assert.include(error.message, "only their own answer to that nudge counts");
  }).pipe(Effect.provide(layer)),
);

const pulseEvents = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<{ agent: string; key: string; notBefore: number | null; json: string }>`
    SELECT agent_id AS agent, dedupe_key AS key, not_before AS "notBefore", json
    FROM avalon_events WHERE org_id = ${orgId} AND tag = 'pulse' ORDER BY queued_at, event_id`;
});

/** A seeded check-in's row and native task, as `AvalonSchedules.save` writes them. */
const scheduleRow = Effect.fn("test.scheduleRow")(function* (row: {
  readonly slug: string;
  readonly at: string;
  readonly days: ReadonlyArray<number>;
  readonly source?: string;
  readonly looseAt?: string | null;
  readonly enabled?: boolean;
  readonly words?: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  const taskId = AvalonSchedules.scheduleTaskId(orgId, `checkin-${row.slug}`);
  yield* sql`INSERT INTO scheduled_tasks (task_id, title, prompt, enabled, schedule_json,
      project_id, workspace_strategy_json, model_selection_json, runtime_mode,
      interaction_mode, created_by, creation_source, created_at, updated_at,
      last_run_status, run_count)
    VALUES (${taskId}, ${row.slug}, ${row.words ?? "Check in"}, ${row.enabled === false ? 0 : 1}, ${JSON.stringify(
      {
        type: "fixed_time",
        timeOfDay: row.at,
        weekdays: row.days,
      },
    )}, 'project', '{}', '{}', 'approval-required', 'plan', 'system', 'server', ${stamp},
      ${stamp}, 'never', 0)`;
  yield* sql`INSERT INTO avalon_schedules (task_id, org_id, schedule_id, agent_id, chat_id,
      source_event, said_by, audience, content_sha256, inbox_thread_id, created_at,
      updated_at, loose_at, check_in)
    VALUES (${taskId}, ${orgId}, ${`checkin-${row.slug}`}, ${chief}, ${`chat-${chief}`},
      ${row.source ?? `${STORED_ID.seed}check-ins:${orgId}`}, ${owner}, 'owner_only', 'hash', 'inbox', 0, 0,
      ${row.looseAt ?? null}, 1)`;
});

describe("pulse check-ins", () => {
  it.effect("a loose slot queues once at its own minute, and another day at another", () =>
    Effect.gen(function* () {
      yield* seed;
      // Nothing open and nothing new: no event, so no model starts.
      assert.deepStrictEqual(yield* checkIn(SLOT), quietOwnerCheckIn);
      assert.lengthOf(yield* pulseEvents, 0);

      yield* job("Invented site copy", MONDAY - DAY);
      const first = yield* checkIn(SLOT);
      // The same slot fired again, as after a restart: the stored event and its minute stand.
      const again = yield* checkIn(SLOT);
      const offset = looseOffsetMs(afternoon, "2026-11-16");
      assert.strictEqual(first._tag, "queued");
      assert.strictEqual(again._tag, "duplicate");
      const sql = yield* SqlClient.SqlClient;
      assert.lengthOf(
        yield* sql`SELECT 1 FROM avalon_quality_events
        WHERE org_id = ${orgId} AND kind = 'checkin_duplicate'`,
        1,
      );
      assert.strictEqual(first._tag === "queued" ? first.notBefore : 0, SLOT + offset);
      // The site copy was told Monday; Tuesday's check-in runs for a task late since.
      yield* job("Invented flyer", MONDAY + HOUR);
      const tuesday = yield* checkIn(SLOT + DAY);
      const events = yield* pulseEvents;
      assert.deepStrictEqual(
        events.map((event) => [event.key, event.notBefore]),
        [
          ["checkin:checkin-afternoon:2026-11-16", SLOT + offset],
          [
            "checkin:checkin-afternoon:2026-11-17",
            SLOT + DAY + looseOffsetMs(afternoon, "2026-11-17"),
          ],
        ],
      );
      assert.strictEqual(tuesday._tag, "queued");
      assert.notStrictEqual(looseOffsetMs(afternoon, "2026-11-17"), offset);
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "a check-in made after reading mail is queued with that read even without new mail",
    () =>
      Effect.gen(function* () {
        yield* seed;
        yield* job("Invented site copy", MONDAY - DAY);
        const making = { orgId, wakeupId: "check-in-owner-turn" };
        yield* markOutside(making, "invented-mail", [{ k: "mail" }]);
        yield* snapshotSource(making, afternoon);
        assert.equal((yield* checkIn(SLOT))._tag, "queued");
        const [event] = yield* pulseEvents;
        const pulse = decodeEventJson(event!.json);
        assert(pulse._tag === "pulse");
        assert.isUndefined(pulse.outside);
        assert.equal(
          yield* storedStamp(orgId, pulse.eventId),
          yield* storedStamp(orgId, `memory-item:${afternoon}`),
        );
      }).pipe(Effect.provide(layer)),
  );

  it.effect.each([
    { name: "waits for ten quiet minutes", expected: 7 * MINUTE, activity: "single" },
    { name: "waits at most an hour", expected: HOUR, activity: "continuous" },
    { name: "ignores other writes", expected: 0, activity: "other" },
    { name: "stays in the evening's day", expected: 0, activity: "evening" },
    { name: "keeps the usual loose minute in a quiet chat", expected: 0, activity: "quiet" },
    { name: "survives restart once", expected: 7 * MINUTE, activity: "restart" },
    { name: "holds from the end of quiet hours", expected: 7 * MINUTE, activity: "after-quiet" },
    { name: "holds late on a long DST evening", expected: 7 * MINUTE, activity: "evening-dst" },
  ])("a scheduled check-in $name", ({ expected, activity }) =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      const chat = `chat-${chief}`;
      yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind,
          person_id, agent_id, role, joined_at)
        VALUES (${`member-${owner}`}, ${orgId}, ${chat}, 'person', ${owner}, NULL, 'owner', ${stamp}),
          (${`lead-${chief}`}, ${orgId}, ${chat}, 'agent', NULL, ${chief}, 'member', ${stamp}),
          ('member-owner-finance', ${orgId}, ${`chat-${finance}`}, 'person', ${owner}, NULL, 'owner', ${stamp})`;
      const dst = activity === "evening-dst";
      const evening = activity === "evening" || dst;
      if (evening)
        yield* companyClock(dst ? "America/New_York" : "UTC", '{"from":"02:00","to":"03:00"}');
      // Quiet hours mute alerts only: the check-in runs at its scheduled slot without waiting.
      if (activity === "after-quiet") yield* companyClock("UTC", '{"from":"14:00","to":"17:00"}');
      // 23:40 in New York on Sunday 1 November 2026, a 25-hour day: 04:40 UTC the next day.
      const opens = dst ? Date.UTC(2026, 10, 2, 4, 40) : evening ? MONDAY + DAY - 3 * MINUTE : SLOT;
      const due = evening ? opens + 20_000 : SLOT + looseOffsetMs(afternoon, "2026-11-16");
      const personWrites = (seq: number, at: number) =>
        chatLine({ id: `owner-${seq}`, to: chief, person: owner, seq, at });
      yield* TestClock.setTime(opens);
      // In "other" Meera reads this chat too, so it is hers: a check-in tells only what all may see.
      yield* job("Invented site copy", MONDAY - DAY, activity === "other" ? mate : owner);
      if (activity === "other") {
        yield* chatLine({ id: "agent", to: chief, seq: 1, at: due - 3 * MINUTE });
        yield* chatLine({ id: "card", to: chief, person: owner, seq: 2, at: due - 2 * MINUTE });
        yield* sql`UPDATE avalon_messages SET kind = 'widget_action' WHERE message_id = 'card'`;
        yield* chatLine({
          id: "key",
          to: chief,
          person: owner,
          seq: 3,
          at: due - MINUTE,
          clientId: "send:key:test:one",
        });
        yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind,
            author_role, kind, body, mentions_json, status, created_at)
          VALUES ('notice', ${orgId}, ${chat}, 4, 'system', 'member', 'system', 'Invented notice',
            '[]', 'posted', ${DateTime.formatIso(DateTime.makeUnsafe(due - MINUTE))})`;
        yield* chatLine({
          id: "elsewhere",
          to: finance,
          person: owner,
          seq: 1,
          at: due - MINUTE,
          memberId: "member-owner-finance",
        });
        // Forwarded, deleted or only suggested text, and a co-owner's, is not the owner talking.
        for (const [seq, id] of [
          [5, "forwarded"],
          [6, "deleted"],
          [7, "suggested"],
        ] as const)
          yield* chatLine({ id, to: chief, person: owner, seq, at: due - MINUTE });
        yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind,
            person_id, agent_id, role, joined_at)
          VALUES (${`member-${mate}`}, ${orgId}, ${chat}, 'person', ${mate}, NULL, 'member', ${stamp})`;
        yield* chatLine({ id: "co-owner", to: chief, person: mate, seq: 8, at: due - MINUTE });
        yield* sql`UPDATE avalon_messages SET origin_json = '{"chatId":"elsewhere"}'
          WHERE message_id = 'forwarded'`;
        yield* sql`UPDATE avalon_messages SET status = message_id
          WHERE message_id IN ('deleted', 'suggested')`;
      }
      const enqueue = evening
        ? queueCheckIn({
            orgId,
            agentId: chief,
            scheduleId: AvalonMemoryItemId.make("checkin-evening"),
            title: "Evening check-in",
            what: "Sum up today.",
            dueAt: opens,
            looseAt: null,
            zone: "UTC",
            at: opens,
            outside: nothingOutside,
            sumUp: true,
          })
        : checkIn(opens);
      assert.strictEqual((yield* enqueue)._tag, "queued");
      const queue = yield* AvalonEventQueue.AvalonEventQueue;
      const claim = (current: typeof queue, id: string) =>
        Effect.scoped(
          Effect.gen(function* () {
            const wakeupId = AvalonWakeupId.make(id);
            const events = yield* current.claim({ orgId, agentId: chief, wakeupId, model: "test" });
            const started = yield* Clock.currentTimeMillis;
            yield* current.finish({ orgId, wakeupId, status: "completed" });
            return { started, events };
          }),
        );
      if (activity !== "quiet" && activity !== "other") yield* personWrites(1, due - 3 * MINUTE);
      const elapsed = due - opens;
      if (activity === "restart") {
        const first = yield* claim(queue, "before-restart").pipe(
          Effect.timeoutOption(elapsed + 2 * MINUTE),
          Effect.forkChild,
        );
        yield* TestClock.adjust(elapsed + 2 * MINUTE);
        assert.isTrue(Option.isNone(yield* Fiber.join(first)), "no turn before restart");
        yield* Effect.gen(function* () {
          assert.strictEqual((yield* enqueue)._tag, "duplicate");
          const restarted = yield* AvalonEventQueue.AvalonEventQueue;
          const run = yield* claim(restarted, "after-restart").pipe(Effect.forkChild);
          yield* TestClock.adjust(5 * MINUTE);
          const { started, events } = yield* Fiber.join(run);
          assert.strictEqual(started, due + expected);
          assert.lengthOf(events, 1);
        }).pipe(Effect.provide(AvalonEventQueue.layer));
        const [count] = yield* sql<{ n: number }>`SELECT COUNT(*) AS n FROM avalon_wakeups`;
        assert.strictEqual(count?.n, 1);
      } else {
        const run = yield* claim(queue, "page").pipe(
          Effect.timeoutOption(elapsed + expected + 2 * MINUTE),
          Effect.forkChild,
        );
        yield* TestClock.adjust(elapsed);
        if (activity === "continuous") {
          for (let offset = 2; offset < 60; offset += 5) {
            const at = due + offset * MINUTE;
            yield* TestClock.adjust(at - (yield* Clock.currentTimeMillis));
            yield* personWrites(2 + (offset - 2) / 5, at);
          }
        }
        yield* TestClock.adjust(due + expected - (yield* Clock.currentTimeMillis));
        yield* TestClock.adjust(2 * MINUTE);
        const result = yield* Fiber.join(run);
        assert(Option.isSome(result), "check-in claimed by deadline");
        const { started, events } = result.value;
        assert.strictEqual(started, due + expected);
        assert.lengthOf(events, 1);
      }
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "a late start picks its minute inside the window; a catch-up after it fires at once",
    () =>
      Effect.gen(function* () {
        yield* seed;
        yield* job("Invented site copy", MONDAY - DAY);
        const ends: Array<number> = [];
        for (let day = 0; day < 7; day++) {
          const opens = SLOT + day * DAY;
          // Something untold each day, so each day's check-in runs.
          yield* job("Invented poster", opens - HOUR);
          // The host woke ten minutes into the window, inside T3's grace: the run starts late.
          const late = yield* checkIn(opens + 10 * MINUTE);
          if (late._tag !== "queued") return assert.fail("not queued");
          assert.isAtLeast(late.notBefore, opens + 10 * MINUTE);
          ends.push(late.notBefore - opens);
        }
        assert.isTrue(ends.every((minute) => minute <= 25 * MINUTE));
        yield* job("Invented card", SLOT + 6 * DAY);
        // 17:25 on the owner's UTC clock: before his quiet hours, so nothing holds it.
        yield* companyClock("UTC", '{"from":"22:00","to":"08:00"}');
        // Noticed two hours late, after the window closed: at once, not a further offset.
        const caught = yield* checkIn(SLOT + 7 * DAY, nothingOutside, SLOT + 7 * DAY + 2 * HOUR);
        assert.strictEqual(
          caught._tag === "queued" ? caught.notBefore : 0,
          SLOT + 7 * DAY + 2 * HOUR,
        );
      }).pipe(Effect.provide(layer)),
  );

  // Monday 15:25 UTC opens the window; T3 has moved on to Tuesday unless a row says otherwise.
  it.each([
    { name: "twelve minutes in", now: SLOT + 12 * MINUTE, fires: true },
    { name: "past three hours", now: SLOT + 3 * HOUR, fires: false },
    {
      name: "past three hours with no work limits",
      now: SLOT + 3 * HOUR,
      limited: false,
      fires: true,
    },
    { name: "before it opens", now: SLOT - MINUTE, fires: false },
    { name: "already ran today", now: SLOT + HOUR, lastRunAt: SLOT + MINUTE, fires: false },
    { name: "T3 still has it due", now: SLOT + 5 * MINUTE, nextRunAt: SLOT, fires: false },
    { name: "not a day it runs", now: SLOT + HOUR, weekdays: [2, 3], fires: false },
  ])("a slept-through check-in catches up only that day, once ($name)", (row) => {
    const opens = missedSlot(
      {
        since: SLOT - DAY,
        timeOfDay: "15:25",
        weekdays: row.weekdays ?? [1, 2, 3, 4, 5],
        nextRunAt: row.nextRunAt ?? SLOT + DAY,
        lastRunAt: row.lastRunAt ?? SLOT - DAY,
      },
      row.now,
      "UTC",
      row.limited ?? true,
    );
    assert.strictEqual(opens, row.fires ? SLOT : undefined);
  });

  const nextAfternoon = Effect.gen(function* () {
    yield* seed;
    const sql = yield* SqlClient.SqlClient;
    yield* scheduleRow({ slug: "afternoon", at: "15:25", days: [0, 1, 2, 3, 4, 5, 6] });
    yield* sql`UPDATE scheduled_tasks SET next_run_at = ${DateTime.formatIso(DateTime.makeUnsafe(SLOT + DAY))}`;
    yield* TestClock.setTime(SLOT);
    return sql;
  });

  it.effect.each([-1, 0, 1])(
    "at 15:30, catch up the 15:25 slot only if it existed at opening (saved %i min)",
    (offset) =>
      Effect.gen(function* () {
        const sql = yield* nextAfternoon;
        const opens = AvalonSchedules.timeOnDayOf(SLOT, AvalonSchedules.hostTimeZone(), "15:25");
        const saved = opens + offset * MINUTE;
        yield* sql`UPDATE avalon_schedules SET created_at=${saved}, updated_at=${saved}
          WHERE schedule_id=${afternoon}`;
        yield* sql`UPDATE scheduled_tasks SET next_run_at=${DateTime.formatIso(DateTime.makeUnsafe(opens + DAY))}`;
        yield* sql`UPDATE avalon_people SET work_hours_json =
          '{"days":[0,1,2,3,4,5,6],"start":"00:00","end":"23:59"}' WHERE person_id=${owner}`;
        const fires = yield* missedCheckIns(orgId, opens + 5 * MINUTE);
        assert.deepStrictEqual(
          fires.map((fire) => fire.dueAt),
          offset > 0 ? [] : [DateTime.formatIso(DateTime.makeUnsafe(opens))],
        );
      }).pipe(Effect.provide(layer)),
  );

  it.effect("two check-ins missed for one person catch up as the latest alone", () =>
    Effect.gen(function* () {
      const sql = yield* nextAfternoon;
      yield* scheduleRow({ slug: "early", at: "15:00", days: [0, 1, 2, 3, 4, 5, 6] });
      const host = AvalonSchedules.hostTimeZone();
      const early = AvalonSchedules.timeOnDayOf(SLOT, host, "15:00");
      const later = AvalonSchedules.timeOnDayOf(SLOT, host, "15:25");
      yield* sql`UPDATE avalon_schedules SET created_at = ${early - HOUR}, updated_at = ${early - HOUR}`;
      yield* sql`UPDATE scheduled_tasks SET next_run_at = ${DateTime.formatIso(
        DateTime.makeUnsafe(early + DAY),
      )}`;
      yield* sql`UPDATE avalon_people SET work_hours_json =
        '{"days":[0,1,2,3,4,5,6],"start":"00:00","end":"23:59"}' WHERE person_id=${owner}`;
      const due = Effect.map(missedCheckIns(orgId, later + 5 * MINUTE), (fires) =>
        fires.map((fire) => fire.dueAt),
      );
      assert.deepStrictEqual(yield* due, [DateTime.formatIso(DateTime.makeUnsafe(later))]);
      // The earlier one stays folded into it on the next pass.
      assert.deepStrictEqual(yield* due, [DateTime.formatIso(DateTime.makeUnsafe(later))]);
      assert.deepStrictEqual(
        yield* sql`SELECT reason FROM avalon_offline_skips WHERE org_id = ${orgId}
          AND ref = ${`ns:${AvalonSchedules.scheduleTaskId(orgId, "checkin-early")}:${early}`}`,
        [{ reason: "folded" }],
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect.each(["due now", "ran just now", "not looked at yet"] as const)(
    "a missed check-in gives way to a later one the scheduler has itself (%s)",
    (native) =>
      Effect.gen(function* () {
        const sql = yield* nextAfternoon;
        yield* scheduleRow({ slug: "early", at: "09:25", days: [0, 1, 2, 3, 4, 5, 6] });
        const host = AvalonSchedules.hostTimeZone();
        const early = AvalonSchedules.timeOnDayOf(SLOT, host, "09:25");
        const later = AvalonSchedules.timeOnDayOf(SLOT, host, "15:25");
        const iso = (at: number) => DateTime.formatIso(DateTime.makeUnsafe(at));
        yield* sql`UPDATE avalon_schedules SET created_at = ${early - HOUR}, updated_at = ${early - HOUR}`;
        yield* sql`UPDATE avalon_people SET work_hours_json =
          '{"days":[0,1,2,3,4,5,6],"start":"00:00","end":"23:59"}' WHERE person_id=${owner}`;
        yield* sql`UPDATE scheduled_tasks SET next_run_at = ${iso(early + DAY)} WHERE title = 'early'`;
        const now = later + (native === "not looked at yet" ? 11 : 3) * MINUTE;
        yield* sql`UPDATE scheduled_tasks SET
            next_run_at = ${iso(native === "ran just now" ? later + DAY : later)},
            last_run_at = ${native === "ran just now" ? iso(now) : null}
          WHERE title = 'afternoon'`;
        assert.deepStrictEqual(yield* missedCheckIns(orgId, now), []);
      }).pipe(Effect.provide(layer)),
  );

  it.effect.each([
    { name: "the next day", at: SLOT + DAY, next: "checkin-afternoon" },
    { name: "past a later one that day", at: SLOT + 4 * HOUR, next: "checkin-evening" },
  ])("a queued check-in the host slept through goes inside the next one ($name)", (row) =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      yield* scheduleRow({ slug: "evening", at: "18:25", days: [0, 1, 2, 3, 4, 5, 6] });
      yield* sql`UPDATE scheduled_tasks SET next_run_at = ${DateTime.formatIso(
        DateTime.makeUnsafe(MONDAY + 18 * HOUR + 25 * MINUTE),
      )}`;
      yield* job("Invented site copy", MONDAY - DAY);
      const ask = (scheduleId: string, dueAt: number, outside: OutsideRead) =>
        queueCheckIn({
          orgId,
          agentId: chief,
          scheduleId: AvalonMemoryItemId.make(scheduleId),
          title: "Check-in",
          what: "Check-in.",
          dueAt,
          looseAt: null,
          zone: "UTC",
          at: dueAt,
          outside,
        });
      yield* TestClock.setTime(SLOT);
      const line = mail("m-1", "Zoya", "Invented brief");
      yield* sql`INSERT INTO avalon_held_posts (hold_id,org_id,chat_id,person_id,kind,body,audience,agent_id,held_at,deliver_at)
        VALUES ('left',${orgId},'chat-cos',${owner},${Left.leftKind("turn", "test")},'Invented tables expected Wednesday.','chat',${chief},${SLOT - DAY},${SLOT + 2 * DAY})`;
      yield* ask("checkin-afternoon", SLOT, { lines: [line], seen: [] });
      yield* TestClock.setTime(row.at);
      const queue = yield* AvalonEventQueue.AvalonEventQueue;
      const claimed = yield* Effect.scoped(
        queue.claim({
          orgId,
          agentId: chief,
          wakeupId: AvalonWakeupId.make("turn"),
          model: "test",
        }),
      ).pipe(Effect.forkChild);
      yield* Effect.yieldNow;
      assert.include(yield* ask(row.next, row.at, nothingOutside), {
        _tag: "queued",
        facts: 1,
        outside: 1,
      });
      yield* TestClock.adjust(2 * MINUTE);
      assert.lengthOf(yield* Fiber.join(claimed), 1);
      assert.deepStrictEqual(
        yield* sql`SELECT state FROM avalon_events WHERE tag = 'pulse' ORDER BY received_at`,
        [{ state: "expired" }, { state: "claimed" }],
      );
      const [next] = yield* sql<{ id: string }>`SELECT event_id AS id FROM avalon_events
        WHERE tag = 'pulse' AND state = 'claimed'`;
      assert.lengthOf(yield* Left.leftGiven(orgId, [next!.id]), 1);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("does not promise a next check-in while the company is stopped", () =>
    Effect.gen(function* () {
      const sql = yield* nextAfternoon;
      assert.equal((yield* Left.nextCheckIn(orgId, owner))?.title, "afternoon");
      yield* sql`INSERT INTO avalon_org_state (org_id, paused, paused_at, paused_by)
        VALUES (${orgId}, 1, ${SLOT}, ${owner})`;
      assert.isUndefined(yield* Left.nextCheckIn(orgId, owner));
    }).pipe(Effect.provide(layer)),
  );

  it.effect("a teammate's own check-in is never taken for the owner's next one", () =>
    Effect.gen(function* () {
      const sql = yield* nextAfternoon;
      yield* scheduleRow({ slug: "meera", at: "15:00", days: [0, 1, 2, 3, 4, 5, 6] });
      yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, direct_key, last_seq, created_at)
        VALUES ('chat-meera', ${orgId}, 'direct', ${`${mate}:${chief}`}, 0, ${stamp})`;
      yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, thread_id, model, started_at,
          status, event_ids)
        VALUES ('meera-turn', ${orgId}, ${chief}, 'thread', 'test', 0, 'completed', '[]')`;
      yield* sql`UPDATE avalon_schedules SET said_by = ${mate}, chat_id = 'chat-meera',
          source_event = 'meera-asked'
        WHERE schedule_id = 'checkin-meera'`;
      yield* sql`INSERT INTO avalon_lead_tool_calls (org_id, wakeup_id, call_key, request_hash)
        VALUES (${orgId}, 'meera-turn', 'personal-schedule:checkin-meera:meera-asked', ${mate})`;
      yield* sql`UPDATE scheduled_tasks SET next_run_at = ${DateTime.formatIso(
        DateTime.makeUnsafe(SLOT + HOUR),
      )} WHERE title = 'meera'`;
      assert.equal((yield* Left.nextCheckIn(orgId, owner))?.title, "afternoon");
      // Theirs is the next one that reaches them.
      assert.equal((yield* Left.nextCheckIn(orgId, mate))?.title, "meera");
      // It is theirs in Scheduled, as their routine; the owner's check-in isn't listed there.
      const theirs = yield* scheduleRows(sql, orgId, { owner: mate });
      assert.deepStrictEqual(
        theirs.map((row) => [row.itemId, row.checkIn]),
        [["checkin-meera", 0]],
      );
      assert.lengthOf(yield* scheduleRows(sql, orgId, { owner }), 0);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("the schedule index marks a stopped check-in paused without changing its wording", () =>
    Effect.gen(function* () {
      const sql = yield* nextAfternoon;
      const before = yield* checkInIndex(orgId, chief);
      assert.lengthOf(before, 1);
      yield* sql`INSERT INTO avalon_org_state (org_id, paused, paused_at, paused_by)
        VALUES (${orgId}, 1, ${SLOT}, ${owner})`;
      assert.deepEqual(yield* checkInIndex(orgId, chief), [`${before[0]} (paused)`]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("catch-up skips a retired lead's check-in even if its native switch is on", () =>
    Effect.gen(function* () {
      const sql = yield* nextAfternoon;
      const zone = AvalonSchedules.hostTimeZone();
      const opens = AvalonSchedules.timeOnDayOf(SLOT, zone, "15:25");
      yield* sql`UPDATE scheduled_tasks SET next_run_at = ${DateTime.formatIso(DateTime.makeUnsafe(opens + DAY))}`;
      yield* sql`UPDATE avalon_people SET work_hours_json =
        '{"days":[0,1,2,3,4,5,6],"start":"00:00","end":"23:59"}' WHERE person_id = ${owner}`;
      assert.lengthOf(yield* missedCheckIns(orgId, opens + MINUTE), 1);
      yield* sql`UPDATE avalon_agents SET retired_at = ${stamp} WHERE agent_id = ${chief}`;
      assert.deepEqual(yield* missedCheckIns(orgId, opens + MINUTE), []);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("someone's own quiet hours hold a missed check-in and tell agents they are off", () =>
    Effect.gen(function* () {
      const sql = yield* nextAfternoon;
      const opens = AvalonSchedules.timeOnDayOf(SLOT, AvalonSchedules.hostTimeZone(), "15:25");
      yield* sql`UPDATE scheduled_tasks SET next_run_at = ${DateTime.formatIso(DateTime.makeUnsafe(opens + DAY))}`;
      yield* sql`INSERT INTO avalon_session_bindings (session_id, org_id, person_id, bound_at)
        VALUES ('mate-phone', ${orgId}, ${mate}, ${stamp})`;
      yield* sql`UPDATE avalon_people SET work_hours_json = NULL`;
      const quiet = (hours: string | null) =>
        sql`UPDATE avalon_people SET quiet_hours_json = ${hours}`;
      const now = opens + MINUTE;
      const inside = Effect.map(teamHoursNow(orgId, now), (team) =>
        team.map((one) => one.insideTheirHoursNow),
      );
      yield* quiet(null);
      assert.lengthOf(yield* missedCheckIns(orgId, now), 1);
      assert.deepStrictEqual(yield* inside, [true]);
      yield* quiet('{"from":"00:00","to":"23:59"}');
      assert.lengthOf(yield* missedCheckIns(orgId, now), 0);
      assert.deepStrictEqual(yield* inside, [false]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("a private owner snooze does not suppress the same fact in a shared check-in", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      const brochure = yield* job("Invented brochure", MONDAY - DAY, mate);
      yield* AvalonPulse.aside({
        orgId,
        at: SLOT - HOUR,
        viewer: { _tag: "owner" },
        by: { _tag: "person", personId: owner },
        recordKey: brochure,
        action: "set",
        until: SLOT + 2 * DAY,
        note: null,
        holding: { _tag: "may", forPersonId: owner, onWordOf: null },
      });
      assert.deepStrictEqual(yield* checkIn(SLOT), quietOwnerCheckIn);
      const brief = (personId?: string) =>
        buildPulseSection({ orgId, agentId: chief, now: SLOT, wokeFor: [], personId });
      assert.isUndefined(yield* brief(owner));
      assert.isDefined(yield* brief());
      yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id,
        role, joined_at) VALUES ('other-reader', ${orgId}, ${`chat-${chief}`}, 'person', ${mate}, 'member', ${stamp})`;
      const shared = yield* checkIn(SLOT + DAY);
      assert.strictEqual(shared._tag === "queued" ? shared.facts : 0, 1);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("an owner can ask the agent to undo a dismissal made in the app", () =>
    Effect.gen(function* () {
      yield* seed;
      yield* TestClock.setTime(SLOT);
      const sql = yield* SqlClient.SqlClient;
      yield* job("Invented brochure", MONDAY - DAY);
      const viewer = { _tag: "owner" } as const;
      const read = () => AvalonPulse.read({ orgId, at: SLOT, viewer });
      const [fact] = (yield* read()).facts;
      if (!fact) return assert.fail("no fact");
      yield* AvalonPulse.handle({
        orgId,
        at: SLOT,
        viewer,
        by: { _tag: "person", personId: owner },
        action: "not_a_problem",
        factKey: fact.key,
      });
      assert.isFalse((yield* read()).facts.some((row) => row.key === fact.key));
      yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, model, started_at, status,
        event_ids, audience)
        VALUES ('undo-turn', ${orgId}, ${chief}, 'test', ${SLOT}, 'running', '[]', 'owner_only')`;
      const chat = `chat-${chief}`;
      yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind,
          person_id, agent_id, role, joined_at)
        VALUES (${`member-${owner}`}, ${orgId}, ${chat}, 'person', ${owner}, NULL, 'owner', ${stamp}),
          (${`lead-${chief}`}, ${orgId}, ${chat}, 'agent', NULL, ${chief}, 'member', ${stamp})`;
      yield* chatLine({ id: "undo", to: chief, person: owner, seq: 1, at: SLOT });
      yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json, received_at,
          queued_at, state, wakeup_id)
        VALUES ('undo-event', ${orgId}, ${chief}, 'chat.message', 'P0',
          ${JSON.stringify({ _tag: "chat.message", chatId: chat, messageId: "undo" })},
          ${SLOT}, ${SLOT}, 'claimed', 'undo-turn')`;
      yield* runHandle(
        { orgId, agentId: chief, wakeupId: "undo-turn" },
        { action: "undo", factKey: fact.key },
      );
      assert.isTrue((yield* read()).facts.some((row) => row.key === fact.key));
    }).pipe(Effect.provide(layer)),
  );

  it.effect("a fact someone has in hand brings no check-in, and is told once when it is back", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      yield* job("Invented brochure", MONDAY - DAY, mate);
      const [fact] = (yield* AvalonPulse.read({ orgId, at: SLOT, viewer: { _tag: "owner" } }))
        .facts;
      if (fact === undefined) return assert.fail("no fact");
      yield* sql`INSERT INTO avalon_pulse_facts (org_id, fact_key, sense, subject_record_id, scope_json,
          first_seen_at, last_seen_at, handled_by_kind, handled_by_id, handled_at, handled_until)
        VALUES (${orgId}, ${fact.key}, ${fact.sense}, ${fact.subject.recordId ?? null}, '{}',
          ${SLOT - HOUR}, ${SLOT - HOUR}, 'agent', ${chief}, ${SLOT - HOUR}, ${SLOT + 2 * DAY})`;
      assert.deepStrictEqual(yield* checkIn(SLOT), quietOwnerCheckIn);
      const back = yield* checkIn(SLOT + 2 * DAY);
      assert.strictEqual(back._tag === "queued" ? back.facts : 0, 1);
      // Marked not a problem, it has no end: on its own it starts no check-in.
      yield* sql`UPDATE avalon_pulse_facts SET handled_until = NULL WHERE fact_key = ${fact.key}`;
      yield* sql`DELETE FROM avalon_pulse_told WHERE fact_key = ${fact.key}`;
      assert.deepStrictEqual(yield* checkIn(SLOT + 3 * DAY), quietOwnerCheckIn);
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "a record set aside is told nothing while held, whatever moves, and once when it ends",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const id = yield* job("Invented site build", MONDAY - DAY);
        const told = (day: number) =>
          checkIn(SLOT + day * DAY).pipe(
            Effect.map((result) => (result._tag === "queued" ? result.facts : 0)),
          );
        assert.strictEqual(yield* told(0), 1);
        const hold = (agentId: AvalonAgentId, until: number) =>
          AvalonPulse.aside({
            orgId,
            at: SLOT + HOUR,
            viewer: { _tag: "owner" },
            by: { _tag: "agent", agentId },
            recordKey: id,
            action: "set",
            until,
            note: null,
            holding: { _tag: "may", forPersonId: null, onWordOf: owner },
          });
        yield* hold(finance, SLOT + 30 * DAY);
        assert.strictEqual(yield* told(1), 0);
        // Another agent takes the hold over on the owner's word: nothing to tell.
        yield* hold(chief, SLOT + 30 * DAY);
        assert.strictEqual(yield* told(2), 0);
        // A new day is a new fact, late again by then, and still held: nothing.
        yield* editJob(orgId, owner, id, { due: "2026-11-20" });
        assert.strictEqual(yield* told(9), 0);
        // Its day comes: told once, then not again.
        assert.strictEqual(yield* told(30), 1);
        assert.strictEqual(yield* told(31), 0);
        // Set aside again and lifted: told once more.
        yield* hold(finance, SLOT + 60 * DAY);
        assert.strictEqual(yield* told(32), 0);
        yield* AvalonPulse.aside({
          orgId,
          at: SLOT + 32 * DAY + HOUR,
          viewer: { _tag: "owner" },
          by: { _tag: "person", personId: owner },
          recordKey: id,
          action: "lift",
          until: null,
          note: null,
          holding: { _tag: "may", forPersonId: null, onWordOf: null },
        });
        assert.strictEqual(yield* told(33), 1);
      }).pipe(Effect.provide(layer)),
  );

  it.effect("a check-in and a wake find fresh work behind more than 200 told open facts", () =>
    Effect.gen(function* () {
      yield* seed;
      yield* addJobs(
        orgId,
        owner,
        Array.from({ length: 201 }, (_, i) => ({
          what: `Old job ${i}`,
          holder: owner,
          due: "2026-11-13",
        })),
      );
      assert.include(yield* checkIn(SLOT), { _tag: "queued", facts: 200 });
      assert.include(yield* checkIn(SLOT + DAY), { _tag: "queued", facts: 1 });
      const now = SLOT + 2 * DAY;
      const fresh = yield* job("New shipment", now - HOUR);
      assert.include(yield* checkIn(now), { _tag: "queued", facts: 1 });
      const row = (yield* pulseEvents).find((event) => event.key.endsWith("2026-11-18"));
      const event = decodeEventJson(row!.json);
      const keys = yield* toldBy(orgId, [event.eventId]);
      const input = { orgId, agentId: chief, now };
      const brief = yield* buildPulseSection({ ...input, wokeFor: [], checkIn: keys });
      assert.deepStrictEqual(
        brief?.facts.map((fact) => fact.about),
        [`${fresh} New shipment`],
      );
      const wake = yield* buildPulseSection({ ...input, wokeFor: [...keys] });
      assert.isUndefined(wake?.wokeForButHandledOrNoLongerTrue);
      assert.deepStrictEqual(
        wake?.facts.map((fact) => fact.key),
        [...keys],
      );
      assert.equal(wake?.total, 202);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("a fact is told once; only a change, a failed turn or Run now tells it again", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      const told = (key: string) =>
        sql<{ key: string }>`SELECT DISTINCT t.fact_key AS key FROM avalon_pulse_told t
          JOIN avalon_events e ON e.event_id = t.event_id WHERE e.dedupe_key = ${key}
          ORDER BY t.fact_key`.pipe(Effect.map((rows) => rows.map((row) => row.key)));
      yield* job("Invented site copy", MONDAY - DAY);
      assert.strictEqual((yield* checkIn(SLOT))._tag, "queued");
      const [w1] = yield* told("checkin:checkin-afternoon:2026-11-16");
      assert.match(w1 ?? "", /:jobs:1:/);
      // The next day it is still open and unchanged: no turn, so no "still" message.
      assert.deepStrictEqual(yield* checkIn(SLOT + DAY), quietOwnerCheckIn);
      // The first slot fired again after a restart is still that slot's own event.
      assert.strictEqual((yield* checkIn(SLOT))._tag, "duplicate");
      // Run now is someone asking: it runs, with everything open.
      const asked = yield* queueCheckIn({
        orgId,
        agentId: chief,
        scheduleId: afternoon,
        title: "Afternoon check-in",
        what: "Afternoon check-in.",
        dueAt: SLOT + DAY,
        looseAt: null,
        manualId: "run-now-1",
        zone: "UTC",
        at: SLOT + DAY,
        outside: nothingOutside,
      });
      assert.strictEqual(asked._tag, "queued");
      assert.deepStrictEqual(yield* told("checkin:checkin-afternoon:run-now-1"), [w1]);
      // The menu is new and told; Finance has the site copy in hand until Friday, so it is not.
      yield* job("Invented menu", MONDAY);
      yield* sql`INSERT INTO avalon_pulse_facts (org_id, fact_key, sense, subject_record_id, scope_json,
          first_seen_at, last_seen_at, handled_by_kind, handled_by_id, handled_at, handled_until)
        VALUES (${orgId}, ${w1!}, 'entry_late', 'jobs:1', '{}', ${SLOT}, ${SLOT}, 'agent', ${finance},
          ${SLOT + DAY}, ${SLOT + 4 * DAY})`;
      yield* sql`DELETE FROM avalon_pulse_told WHERE fact_key = ${w1!}`;
      assert.strictEqual((yield* checkIn(SLOT + 2 * DAY))._tag, "queued");
      const wednesday = yield* told("checkin:checkin-afternoon:2026-11-18");
      assert.lengthOf(wednesday, 1);
      assert.notInclude(wednesday, w1);
      // A check-in whose turn failed told nothing: the next one tells it again.
      yield* sql`UPDATE avalon_events SET state = 'failed'
        WHERE dedupe_key = 'checkin:checkin-afternoon:2026-11-18'`;
      assert.strictEqual((yield* checkIn(SLOT + 3 * DAY))._tag, "queued");
      assert.deepStrictEqual(yield* told("checkin:checkin-afternoon:2026-11-19"), wednesday);
      // Friday it is out of Finance's hands: told once more.
      assert.strictEqual((yield* checkIn(SLOT + 4 * DAY))._tag, "queued");
      assert.deepStrictEqual(yield* told("checkin:checkin-afternoon:2026-11-20"), [w1]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "a teammate's own check-in tells what they see, to them, in their chat, with no company mail",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        const chat = AvalonChatId.make("chat-meera");
        yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, direct_key, last_seq, created_at)
          VALUES (${chat}, ${orgId}, 'direct', ${`${mate}:${chief}`}, 0, ${stamp})`;
        yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind,
            person_id, agent_id, role, joined_at)
          VALUES ('mate', ${orgId}, ${chat}, 'person', ${mate}, NULL, 'member', ${stamp}),
            ('agent', ${orgId}, ${chat}, 'agent', NULL, ${chief}, 'member', ${stamp})`;
        yield* job("Invented site copy", MONDAY - DAY, mate);
        yield* job("Invented board pack", MONDAY - DAY);
        const toldTo = (person: AvalonPersonId) =>
          sql<{ key: string }>`SELECT fact_key AS key FROM avalon_pulse_told
            WHERE person_id = ${person} ORDER BY fact_key`.pipe(
            Effect.map((rows) => rows.map((row) => row.key)),
          );
        yield* TestClock.setTime(SLOT);
        yield* sql`INSERT INTO avalon_held_posts (hold_id, org_id, chat_id, person_id, kind, body,
            audience, agent_id, held_at, deliver_at)
          VALUES ('left', ${orgId}, ${chat}, ${mate}, ${Left.leftKind("turn", "test")},
            'The kickoff moved to Tuesday.', 'chat', ${chief}, ${SLOT - DAY}, ${SLOT + DAY})`;
        const queued = yield* queueCheckIn({
          orgId,
          agentId: chief,
          scheduleId: AvalonMemoryItemId.make("meera-check-in"),
          title: "My check-in",
          what: "Check in on my day.",
          dueAt: SLOT,
          looseAt: null,
          zone: "UTC",
          at: SLOT,
          outside: { lines: [mail("m-1:1", "Invented Client", "Invented invoice")], seen: [] },
          forPerson: { personId: mate, chatId: chat },
        });
        assert.include(queued, { _tag: "queued", facts: 1, outside: 0 });
        const [event] = yield* sql<{ json: string }>`SELECT json FROM avalon_events
          WHERE dedupe_key = 'checkin:meera-check-in:2026-11-16'`;
        const stored = decodeEventJson(event!.json);
        assert.deepInclude(stored, {
          chatId: chat,
          origin: { agentId: chief, chatId: chat, personId: mate },
        });
        assert.notProperty(stored, "outside");
        // Its turn is one they read, and answers in their chat.
        yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, thread_id, model,
            started_at, status, event_ids)
          VALUES ('meera-check-in-turn', ${orgId}, ${chief}, 'thread', 'test', 0, 'running', '[]')`;
        yield* sql`UPDATE avalon_events SET wakeup_id = 'meera-check-in-turn', state = 'claimed'
          WHERE dedupe_key = 'checkin:meera-check-in:2026-11-16'`;
        const turn = { orgId, agentId: chief, wakeupId: "meera-check-in-turn" };
        assert.strictEqual(yield* turnAudience(turn), "shared");
        assert.deepStrictEqual(yield* turnChat(turn), { chatId: chat, asked: true });
        const posted: Array<string> = [];
        const sink = {
          dismissArrival: () => Effect.die("No arrival note"),
          notice: (line: { readonly chatId: string; readonly body: string }) =>
            Effect.sync(() => posted.push(`${line.chatId}: ${line.body}`)).pipe(
              Effect.as({} as never),
            ),
        };
        yield* deliverHeld(orgId, sink);
        yield* deliverHeld(orgId, sink);
        assert.deepStrictEqual(posted, ["chat-meera: The kickoff moved to Tuesday."]);
        const mine = yield* toldTo(mate);
        assert.lengthOf(mine, 1);
        assert.match(mine[0]!, /:jobs:1:/);
        // Nothing was told to the owner: their own check-in still has both.
        assert.deepStrictEqual(yield* toldTo(owner), []);
        assert.include(yield* checkIn(SLOT), { _tag: "queued", facts: 2 });
        // Told once to them too: the next slot has nothing new and wakes no one.
        const next = yield* queueCheckIn({
          orgId,
          agentId: chief,
          scheduleId: AvalonMemoryItemId.make("meera-check-in"),
          title: "My check-in",
          what: "Check in on my day.",
          dueAt: SLOT + DAY,
          looseAt: null,
          zone: "UTC",
          at: SLOT + DAY,
          outside: nothingOutside,
          forPerson: { personId: mate, chatId: chat },
        });
        assert.deepStrictEqual(next, { _tag: "nothing_new", advanceOutsideCursor: false });
        // While the last check-in is unread, what was left waits with it instead of piling up.
        yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind,
            author_agent_id, author_owner_person_id, author_thread_id, author_member_id,
            author_role, kind, body, intent, mentions_json, status, created_at, posting_wakeup_id)
          VALUES ('unread', ${orgId}, ${chat}, 1, 'agent', ${chief}, ${owner}, 'thread', 'agent',
            'member', 'text', 'Invented check-in', 'evidence', '[]', 'posted', ${stamp},
            'meera-check-in-turn')`;
        yield* sql`INSERT INTO avalon_held_posts (hold_id, org_id, chat_id, person_id, kind, body,
            audience, agent_id, held_at, deliver_at)
          VALUES ('later', ${orgId}, ${chat}, ${mate}, ${Left.leftKind("turn", "later")},
            'The venue changed.', 'chat', ${chief}, ${SLOT + DAY}, ${SLOT + 4 * DAY})`;
        const backedOff = yield* queueCheckIn({
          orgId,
          agentId: chief,
          scheduleId: AvalonMemoryItemId.make("meera-check-in"),
          title: "My check-in",
          what: "Check in on my day.",
          dueAt: SLOT + 2 * DAY,
          looseAt: null,
          zone: "UTC",
          at: SLOT + 2 * DAY,
          outside: nothingOutside,
          forPerson: { personId: mate, chatId: chat },
        });
        assert.deepStrictEqual(backedOff, { _tag: "unread" });
        assert.deepStrictEqual(
          yield* sql`SELECT deliver_at AS at FROM avalon_held_posts WHERE hold_id = 'later'`,
          [{ at: SLOT + 4 * DAY }],
        );
      }).pipe(Effect.provide(layer)),
  );

  it.effect("on the weekly brief's day one page: the first brief carries the figures", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      yield* job("Invented site copy", MONDAY - DAY);
      yield* scheduleRow({ slug: "weekly", at: "09:00", days: [1] });
      const run = (scheduleId: string, at: number) =>
        queueCheckIn({
          orgId,
          agentId: chief,
          scheduleId: AvalonMemoryItemId.make(scheduleId),
          title: scheduleId,
          what: "Check-in.",
          dueAt: at,
          looseAt: null,
          zone: "UTC",
          at,
          outside: nothingOutside,
        });
      const figures = Effect.map(pulseEvents, (events) =>
        events
          .map((event) => [event.key, JSON.parse(event.json).checkIn.figures ?? false])
          .toSorted(([a], [b]) => String(a.slice(-10)).localeCompare(b.slice(-10))),
      );
      // The weekly brief first: it carries the figures, and the morning brief is folded into it.
      assert.strictEqual((yield* run("checkin-weekly", MONDAY + 9 * HOUR))._tag, "queued");
      yield* job("Invented flyer", MONDAY + HOUR);
      assert.deepStrictEqual(yield* run("checkin-morning", MONDAY + 9 * HOUR + 30 * MINUTE), {
        _tag: "folded",
        into: "checkin-weekly",
      });
      // Settings says why: from the skipped slot until the company's day ends, and not before.
      const covered = (
        scheduleId: string,
        days: ReadonlyArray<number>,
        now: number,
        next: number,
      ) =>
        coveredToday({
          orgId,
          scheduleId,
          days,
          on: true,
          nextRunAt: DateTime.formatIso(DateTime.makeUnsafe(next)),
          zone: "UTC",
          now,
        });
      const everyDay = [0, 1, 2, 3, 4, 5, 6];
      const morningAt = MONDAY + 9 * HOUR + 30 * MINUTE;
      assert.isUndefined(yield* covered("checkin-morning", everyDay, morningAt - HOUR, morningAt));
      assert.strictEqual(
        yield* covered("checkin-morning", everyDay, morningAt + MINUTE, morningAt + DAY),
        "weekly",
      );
      assert.strictEqual(
        yield* covered("checkin-morning", everyDay, MONDAY + DAY - MINUTE, morningAt + DAY),
        "weekly",
      );
      assert.isUndefined(
        yield* covered("checkin-morning", everyDay, MONDAY + DAY, morningAt + DAY),
      );
      assert.isUndefined(
        yield* covered("checkin-weekly", [1], morningAt + MINUTE, MONDAY + 7 * DAY + 9 * HOUR),
      );
      assert.isUndefined(
        yield* covered("checkin-morning", [2, 3], morningAt + MINUTE, morningAt + DAY),
      );
      // Tuesday has no weekly brief: the morning brief runs, with no figures.
      assert.strictEqual((yield* run("checkin-morning", MONDAY + DAY + 9 * HOUR))._tag, "queued");
      // The next Monday the morning brief comes first: it carries them, and the weekly is folded.
      const next = MONDAY + 7 * DAY;
      assert.strictEqual((yield* run("checkin-morning", next + 8 * HOUR))._tag, "queued");
      assert.deepStrictEqual(yield* run("checkin-weekly", next + 9 * HOUR), {
        _tag: "folded",
        into: "checkin-morning",
      });
      assert.strictEqual(
        yield* covered("checkin-weekly", [1], next + 9 * HOUR + MINUTE, next + 7 * DAY + 9 * HOUR),
        "morning",
      );
      // The weekly brief switched off: that Monday's morning brief is a morning like any other.
      yield* sql`UPDATE avalon_schedules SET pending_enabled = 0 WHERE schedule_id = 'checkin-weekly'`;
      assert.strictEqual((yield* run("checkin-morning", next + 7 * DAY + 8 * HOUR))._tag, "queued");
      // With the morning brief off on Mondays, the weekly comes by its own setting, with them.
      yield* sql`UPDATE avalon_schedules SET pending_enabled = NULL WHERE schedule_id = 'checkin-weekly'`;
      assert.strictEqual((yield* run("checkin-weekly", next + 14 * DAY + 9 * HOUR))._tag, "queued");
      assert.deepStrictEqual(yield* figures, [
        ["checkin:checkin-weekly:2026-11-16", true],
        ["checkin:checkin-morning:2026-11-17", false],
        ["checkin:checkin-morning:2026-11-23", true],
        ["checkin:checkin-morning:2026-11-30", false],
        ["checkin:checkin-weekly:2026-12-07", true],
      ]);
      // A company in Tokyo on a UTC host: its Monday 07:00 morning is Sunday 22:00 here, its
      // Monday 09:15 weekly Monday 00:15. Its Monday is still one page.
      yield* companyClock("Asia/Tokyo");
      yield* sql`UPDATE scheduled_tasks SET schedule_json = json_set(schedule_json, '$.timeOfDay', '00:15')
        WHERE task_id = ${AvalonSchedules.scheduleTaskId(orgId, "checkin-weekly")}`;
      const tokyo = MONDAY + 28 * DAY;
      assert.strictEqual((yield* run("checkin-morning", tokyo - 2 * HOUR))._tag, "queued");
      assert.deepStrictEqual(yield* run("checkin-weekly", tokyo + 15 * MINUTE), {
        _tag: "folded",
        into: "checkin-morning",
      });
      // Its slot is its Monday on the company's clock, not the host's Sunday.
      assert.deepStrictEqual((yield* figures).at(-1), ["checkin:checkin-morning:2026-12-14", true]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "quiet evening and nonworking morning slots skip unless there is work due or news",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const run = (scheduleId: string, at: number, outside = nothingOutside) =>
          ranBy(at).pipe(
            Effect.andThen(
              queueCheckIn({
                orgId,
                agentId: chief,
                scheduleId: AvalonMemoryItemId.make(scheduleId),
                title: scheduleId,
                what: "Check-in.",
                dueAt: at,
                looseAt: null,
                zone: "UTC",
                at,
                outside,
              }),
            ),
          );
        const sql = yield* SqlClient.SqlClient;
        yield* sql`UPDATE avalon_people SET work_hours_json = '{"days":[0,1,2,4,5],"start":"09:00","end":"18:00"}'
        WHERE org_id = ${orgId} AND person_id = ${owner}`;
        // The owner's Wednesday is off, and Sunday is a working day.
        const TUESDAY = MONDAY + DAY;
        assert.deepStrictEqual(
          yield* run("checkin-afternoon", TUESDAY + 15 * HOUR),
          quietOwnerCheckIn,
        );
        assert.deepStrictEqual(
          yield* run("checkin-evening", TUESDAY + 18 * HOUR),
          quietOwnerCheckIn,
        );
        assert.deepStrictEqual(
          yield* run("checkin-morning", TUESDAY + DAY + 9 * HOUR),
          quietOwnerCheckIn,
        );
        assert.include(
          yield* run("checkin-evening", TUESDAY + DAY + 18 * HOUR, {
            lines: [mail("new", "Meera", "A change")],
            seen: [],
          }),
          { _tag: "queued", facts: 0, outside: 1 },
        );
        // Already told, a late thing still belongs in a working morning's brief and the weekly.
        const late = yield* job("Invented site copy", MONDAY);
        assert.include(yield* run("checkin-early", TUESDAY + 8 * HOUR), { facts: 1 });
        for (const [scheduleId, at] of [
          ["checkin-morning", TUESDAY + 9 * HOUR],
          ["checkin-morning", MONDAY + 6 * DAY + 9 * HOUR],
          ["checkin-weekly", MONDAY + 7 * DAY + 9 * HOUR],
        ] as const)
          assert.include(yield* run(scheduleId, at), { _tag: "queued", outside: 0 });
        for (const [scheduleId, at] of [
          ["checkin-afternoon", TUESDAY + 16 * HOUR],
          ["checkin-evening", TUESDAY + 19 * HOUR],
          ["checkin-morning", TUESDAY + DAY + 10 * HOUR],
        ] as const)
          assert.deepStrictEqual(yield* run(scheduleId, at), quietOwnerCheckIn, scheduleId);
        assert.deepStrictEqual((yield* pulseEvents).map((event) => event.key).toSorted(), [
          "checkin:checkin-early:2026-11-17",
          "checkin:checkin-evening:2026-11-18",
          "checkin:checkin-morning:2026-11-17",
          "checkin:checkin-morning:2026-11-22",
          "checkin:checkin-weekly:2026-11-23",
        ]);
        const thursday = MONDAY + 3 * DAY;
        yield* finishJob(orgId, owner, late);
        yield* job("Invented launch", thursday + 20 * HOUR);
        assert.include(yield* run("checkin-noon", thursday + 12 * HOUR), { facts: 1 });
        assert.include(yield* run("checkin-evening", thursday + 18 * HOUR), {
          _tag: "queued",
          facts: 0,
          outside: 0,
        });
        // Quiet hours mute alerts only; an evening summary at 22:30 Tokyo queues immediately.
        yield* companyClock("Asia/Tokyo", '{"from":"22:00","to":"08:00"}');
        assert.include(
          yield* run("checkin-evening", MONDAY + 4 * DAY + 13 * HOUR + 30 * MINUTE, {
            lines: [mail("late", "Dev", "Another change")],
            seen: [],
          }),
          { _tag: "queued", outside: 1 },
        );
      }).pipe(Effect.provide(layer)),
  );

  it.effect("a check-in in the owner's quiet hours waits for 08:00; Run now never does", () =>
    Effect.gen(function* () {
      yield* seed;
      yield* companyClock("UTC", '{"from":"22:00","to":"08:00"}');
      yield* job("Invented site copy", MONDAY - DAY);
      const night = MONDAY + 23 * HOUR + 30 * MINUTE;
      const at = (scheduleId: string, manualId?: string) =>
        queueCheckIn({
          orgId,
          agentId: chief,
          scheduleId: AvalonMemoryItemId.make(scheduleId),
          title: scheduleId,
          what: "Check-in.",
          dueAt: night,
          looseAt: null,
          manualId,
          zone: "UTC",
          at: night,
          outside: nothingOutside,
        });
      const held = yield* at("checkin-late");
      assert.strictEqual(held._tag, "queued");
      assert.strictEqual(held._tag === "queued" ? held.notBefore : 0, night);
      const again = yield* at("checkin-late");
      assert.strictEqual(again._tag, "duplicate");
      const asked = yield* at("checkin-late", "run-now-2");
      assert.strictEqual(asked._tag === "queued" ? asked.notBefore : 0, night);
      // Away no longer holds check-ins; each morning brief queues for its own day.
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE avalon_people SET away_until = '2026-11-20' WHERE person_id = ${owner}`;
      yield* job("Invented brochure", MONDAY - DAY);
      const morning = (day: number, outside: OutsideRead = nothingOutside) =>
        ranBy(MONDAY + day * DAY + 9 * HOUR).pipe(
          Effect.andThen(
            queueCheckIn({
              orgId,
              agentId: chief,
              scheduleId: AvalonMemoryItemId.make("checkin-morning"),
              title: "Morning brief",
              what: "Check-in.",
              dueAt: MONDAY + day * DAY + 9 * HOUR,
              looseAt: null,
              zone: "UTC",
              at: MONDAY + day * DAY + 9 * HOUR,
              outside,
            }),
          ),
        );
      assert.include(
        yield* morning(1, { lines: [mail("m-1", "Zoya", "Invented brief")], seen: [] }),
        {
          _tag: "queued",
          facts: 1,
        },
      );
      assert.include(yield* morning(2), { _tag: "queued", facts: 2, outside: 0 });
      assert.include(yield* morning(3), { _tag: "queued", facts: 0, outside: 0 });
    }).pipe(Effect.provide(layer)),
  );

  it.effect("lines held before now post once at their hour, merged per chat", () =>
    Effect.gen(function* () {
      yield* seed;
      yield* companyClock("UTC", '{"from":"22:00","to":"08:00"}');
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, agent_id, role, joined_at)
        VALUES ('m-owner-cos', ${orgId}, 'chat-cos', 'person', ${owner}, NULL, 'owner', ${stamp}),
          ('m-agent-cos', ${orgId}, 'chat-cos', 'agent', NULL, ${chief}, 'member', ${stamp})`;
      const posted: Array<{ messageId: string; body: string }> = [];
      const chat = {
        dismissArrival: () => Effect.die("No arrival note"),
        notice: (input: { readonly messageId: string; readonly body: string }) =>
          Effect.sync(() => {
            if (!posted.some((one) => one.messageId === input.messageId)) posted.push(input);
          }).pipe(Effect.as({} as never)),
      };
      const due = MONDAY + DAY + 8 * HOUR;
      yield* sql`INSERT INTO avalon_held_posts (hold_id, org_id, chat_id, person_id, kind, body,
          audience, held_at, deliver_at)
        VALUES ('h1', ${orgId}, 'chat-cos', ${owner}, 'memory', 'Invented first night line.',
            'owner', ${MONDAY + 23 * HOUR}, ${due}),
          ('h2', ${orgId}, 'chat-cos', ${owner}, 'memory', 'Invented second night line.',
            'owner', ${MONDAY + DAY + 3 * HOUR}, ${due})`;
      assert.strictEqual(yield* deliverHeld(orgId, chat), 0);
      yield* TestClock.setTime(due);
      assert.strictEqual(yield* deliverHeld(orgId, chat), 1);
      assert.strictEqual(yield* deliverHeld(orgId, chat), 0);
      assert.deepStrictEqual(
        posted.map((one) => one.body),
        ["Invented first night line.\n\nInvented second night line."],
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect.each([
    "posted",
    "said nothing",
    "relayed elsewhere",
    "never ran",
    "held, then stopped",
  ] as const)(
    "a check-in that ended without settling still tells its left line once, and its unsaid fact next (%s)",
    (ending) =>
      Effect.gen(function* () {
        yield* seed;
        yield* TestClock.setTime(SLOT);
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, agent_id, role, joined_at)
          VALUES ('m-owner-cos', ${orgId}, 'chat-cos', 'person', ${owner}, NULL, 'owner', ${stamp}),
            ('m-agent-cos', ${orgId}, 'chat-cos', 'agent', NULL, ${chief}, 'member', ${stamp})`;
        const words = "Invented tables expected Wednesday.";
        yield* sql`INSERT INTO avalon_held_posts (hold_id,org_id,chat_id,person_id,kind,body,audience,agent_id,held_at,deliver_at)
          VALUES ('left',${orgId},'chat-cos',${owner},${Left.leftKind("turn", "test")},${words},'chat',${chief},${SLOT - DAY},${SLOT})`;
        yield* job("Invented site copy", MONDAY - DAY);
        assert.include(yield* checkIn(SLOT), { _tag: "queued", facts: 1 });
        // Its turn ends before settling: a restart after it posted marks the event done.
        yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, model, started_at, status,
            event_ids, audience)
          VALUES ('w-left', ${orgId}, ${chief}, 'test', ${SLOT}, 'interrupted', '[]', 'owner_only')`;
        // One the host slept through past its day never gets a turn at all.
        if (ending === "never ran") yield* TestClock.setTime(SLOT + DAY);
        else if (ending === "held, then stopped") {
          yield* sql`UPDATE avalon_events SET json = json_set(json, '$._heldFrom', 'w-left')
            WHERE org_id = ${orgId} AND state = 'queued'`;
          const queue = yield* AvalonEventQueue.AvalonEventQueue;
          assert.strictEqual(yield* queue.dropHeld(orgId, AvalonWakeupId.make("w-left")), 1);
        } else
          yield* sql`UPDATE avalon_events SET state = 'done', wakeup_id = 'w-left'
            WHERE org_id = ${orgId} AND state = 'queued'`;
        // A relay to someone else is no telling in the check-in's own chat.
        const where = ending === "relayed elsewhere" ? `chat-${finance}` : "chat-cos";
        if (ending === "posted" || ending === "relayed elsewhere")
          yield* sql`INSERT OR IGNORE INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind,
              person_id, agent_id, role, joined_at)
            VALUES ('lead-cos', ${orgId}, ${where}, 'agent', NULL, ${chief}, 'member', ${SLOT})`.pipe(
            Effect.andThen(sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind,
              author_agent_id, author_owner_person_id, author_thread_id, author_member_id, author_role,
              kind, body, mentions_json, status, created_at, posting_wakeup_id)
            VALUES ('told', ${orgId}, ${where}, 9, 'agent', ${chief}, ${owner}, 'thread',
              ${where === "chat-cos" ? "m-agent-cos" : "lead-cos"}, 'member', 'text',
              ${`Afternoon. ${words}`}, '[]', 'posted', ${DateTime.formatIso(DateTime.makeUnsafe(SLOT))},
              'w-left')`),
          );
        const posted: string[] = [];
        const chat = {
          dismissArrival: () => Effect.die("No arrival note"),
          notice: ({ body }: { body: string }) =>
            Effect.sync(() => posted.push(body)).pipe(Effect.as({} as never)),
        };
        yield* deliverHeld(orgId, chat);
        yield* deliverHeld(orgId, chat);
        assert.deepStrictEqual(posted, ending === "posted" ? [] : [words]);
        const [row] = yield* sql<{ delivered: number | null }>`SELECT delivered_at AS delivered
          FROM avalon_held_posts WHERE hold_id = 'left'`;
        assert.isNotNull(row?.delivered);
        const at = SLOT + DAY;
        const { facts } = yield* AvalonPulse.read({ orgId, at, viewer: { _tag: "owner" } });
        assert.lengthOf(yield* untold({ orgId, personId: owner, facts, at, zone: "UTC" }), 1);
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "a check-in cut off before more than a week offline still releases its unsaid fact within 30 days",
    () =>
      Effect.gen(function* () {
        yield* seed;
        yield* TestClock.setTime(SLOT);
        const sql = yield* SqlClient.SqlClient;
        // A due-later / timeless fact whose signature stays unchanged across a 10-day shutdown.
        yield* job("Invented site copy", MONDAY - DAY);
        const { facts: initial } = yield* AvalonPulse.read({
          orgId,
          at: SLOT,
          viewer: { _tag: "owner" },
        });
        assert.include(yield* checkIn(SLOT), { _tag: "queued", facts: 1 });
        yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, model, started_at, status,
            event_ids, audience)
          VALUES ('w-away', ${orgId}, ${chief}, 'test', ${SLOT}, 'interrupted', '[]', 'owner_only')`;
        yield* sql`UPDATE avalon_events SET state = 'done', wakeup_id = 'w-away'
          WHERE org_id = ${orgId} AND state = 'queued'`;
        const backAt = SLOT + 10 * DAY;
        yield* TestClock.setTime(backAt);
        const chat = {
          dismissArrival: () => Effect.die("No arrival note"),
          notice: () => Effect.succeed({} as never),
        };
        yield* deliverHeld(orgId, chat);
        // The interrupted check-in's reservation must be released so an unchanged fact is untold again.
        assert.lengthOf(yield* sql`SELECT 1 FROM avalon_pulse_told WHERE org_id = ${orgId}`, 0);
        assert.lengthOf(
          yield* untold({ orgId, personId: owner, facts: initial, at: backAt, zone: "UTC" }),
          1,
        );
      }).pipe(Effect.provide(layer)),
  );

  it.effect("a check-in that takes a waiting one's place tells what that one would have", () =>
    Effect.gen(function* () {
      yield* seed;
      yield* TestClock.setTime(SLOT);
      const slot = (scheduleId: string, at: number) =>
        queueCheckIn({
          orgId,
          agentId: chief,
          scheduleId: AvalonMemoryItemId.make(scheduleId),
          title: "Check-in",
          what: "Check-in.",
          dueAt: at,
          looseAt: null,
          zone: "UTC",
          at,
          outside: nothingOutside,
        });
      yield* job("Invented site copy", MONDAY - DAY);
      assert.include(yield* slot("checkin-one", SLOT), { _tag: "queued", facts: 1 });
      yield* job("Invented flyer", MONDAY - DAY);
      assert.include(yield* slot("checkin-two", SLOT + HOUR), { _tag: "queued", facts: 2 });
      const sql = yield* SqlClient.SqlClient;
      const states = yield* sql<{ state: string }>`SELECT state FROM avalon_events
        WHERE org_id = ${orgId} AND tag = 'pulse' ORDER BY queued_at`;
      assert.deepStrictEqual(
        states.map((row) => row.state),
        ["expired", "queued"],
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect("what a second agent's check-in told, the first one's next check-in leaves out", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      const of = (agentId: AvalonAgentId, at: number) =>
        TestClock.setTime(at).pipe(
          Effect.andThen(
            queueCheckIn({
              orgId,
              agentId,
              scheduleId: AvalonMemoryItemId.make(`checkin-${agentId}`),
              title: "Afternoon check-in",
              what: "Afternoon check-in.",
              dueAt: at,
              looseAt: "15:30",
              zone: "UTC",
              at,
              outside: nothingOutside,
            }),
          ),
        );
      yield* job("Invented site copy", MONDAY - DAY);
      assert.include(yield* of(chief, SLOT), { _tag: "queued", facts: 1 });
      // The host sleeps through the first one, so the second takes its fact and tells it.
      const second = yield* of(finance, SLOT + DAY);
      assert.include(second, { _tag: "queued", facts: 1 });
      yield* sql`UPDATE avalon_events SET state = 'done'
        WHERE org_id = ${orgId} AND agent_id = ${finance} AND tag = 'pulse'`;
      assert.strictEqual((yield* of(chief, SLOT + DAY + HOUR))._tag, "nothing_new");
    }).pipe(Effect.provide(layer)),
  );

  it.effect("a stopped check-in whose interrupt fails keeps its left line", () =>
    Effect.gen(function* () {
      yield* seed;
      yield* TestClock.setTime(SLOT);
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, agent_id, role, joined_at)
        VALUES ('m-owner-cos', ${orgId}, 'chat-cos', 'person', ${owner}, NULL, 'owner', ${stamp}),
          ('m-agent-cos', ${orgId}, 'chat-cos', 'agent', NULL, ${chief}, 'member', ${stamp})`;
      yield* sql`INSERT INTO avalon_held_posts (hold_id,org_id,chat_id,person_id,kind,body,audience,agent_id,held_at,deliver_at)
        VALUES ('left',${orgId},'chat-cos',${owner},${Left.leftKind("turn", "test")},'Invented tables expected Wednesday.','chat',${chief},${SLOT - DAY},${SLOT})`;
      assert.strictEqual((yield* checkIn(SLOT))._tag, "queued");
      // A stop marks the event done before it interrupts the turn, which is still running.
      yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, model, started_at, status,
          event_ids, audience)
        VALUES ('w-left', ${orgId}, ${chief}, 'test', ${SLOT}, 'running', '[]', 'owner_only')`;
      yield* sql`UPDATE avalon_events SET state = 'done', wakeup_id = 'w-left',
          json = json_set(json, '$._stopRequest', json_object('runId', 'run-left'))
        WHERE org_id = ${orgId} AND state = 'queued'`;
      const posted: string[] = [];
      const chat = {
        dismissArrival: () => Effect.die("No arrival note"),
        notice: ({ body }: { body: string }) =>
          Effect.sync(() => posted.push(body)).pipe(Effect.as({} as never)),
      };
      yield* deliverHeld(orgId, chat);
      yield* deliverHeld(orgId, chat);
      // The interrupt failed: the turn has its event back and goes on to tell the line itself.
      yield* clearStopRequest(orgId, AvalonWakeupId.make("w-left"), RunId.make("run-left"));
      assert.deepStrictEqual(posted, []);
      assert.deepStrictEqual(
        yield* sql`SELECT e.state, h.delivered_at AS delivered FROM avalon_pulse_told t
          JOIN avalon_events e ON e.event_id = t.event_id
          JOIN avalon_held_posts h ON t.fact_key = 'left:' || h.hold_id`,
        [{ state: "claimed", delivered: null }],
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect.each([
    "before sweep",
    "during sweep",
    "after sweep",
    "during check-in",
    "during check-in with another line",
  ] as const)("only one route gets a held line (%s)", (order) =>
    Effect.gen(function* () {
      yield* seed;
      yield* TestClock.setTime(SLOT);
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, agent_id, role, joined_at)
        VALUES ('m-owner-cos', ${orgId}, 'chat-cos', 'person', ${owner}, NULL, 'owner', ${stamp}),
          ('m-agent-cos', ${orgId}, 'chat-cos', 'agent', NULL, ${chief}, 'member', ${stamp})`;
      const words = "Invented tables expected Wednesday.";
      yield* sql`INSERT INTO avalon_held_posts (hold_id,org_id,chat_id,person_id,kind,body,audience,agent_id,held_at,deliver_at)
          VALUES ('earlier',${orgId},'chat-cos',${owner},'memory','Earlier notice','owner',NULL,${SLOT - 2 * DAY},${SLOT}),
            ('left',${orgId},'chat-cos',${owner},${Left.leftKind("turn", "test")},${words},'chat',${chief},${SLOT - DAY},${SLOT})`;
      const posted: string[] = [];
      const run = checkIn(SLOT).pipe(
        Effect.provideService(
          AvalonEventQueue.AvalonEventQueue,
          yield* AvalonEventQueue.AvalonEventQueue,
        ),
        Effect.provideService(SqlClient.SqlClient, sql),
        Effect.orDie,
        Effect.asVoid,
      );
      const chat = {
        dismissArrival: () => Effect.die("No arrival note"),
        notice: ({ body }: { body: string }) =>
          Effect.gen(function* () {
            posted.push(body);
            if (body === "Earlier notice" && order === "during sweep") yield* sql.afterCommit(run);
            return {} as never;
          }),
      };
      const checkInFirst = order === "before sweep" || order === "during sweep";
      const another = order === "during check-in with another line";
      if (checkInFirst || order === "after sweep") {
        if (order === "before sweep") yield* run;
        yield* deliverHeld(orgId, chat);
        if (order === "after sweep") assert.strictEqual((yield* checkIn(SLOT))._tag, "nothing_new");
      } else {
        if (another)
          yield* sql`INSERT INTO avalon_held_posts (hold_id,org_id,chat_id,person_id,kind,body,audience,agent_id,held_at,deliver_at)
              VALUES ('later',${orgId},'chat-cos',${owner},${Left.leftKind("turn", "later")},'Next day','chat',${chief},${SLOT},${SLOT + DAY})`;
        const read = Left.leftOpen;
        using _during = vi
          .spyOn(Left, "leftOpen")
          .mockImplementationOnce((...args) =>
            read(...args).pipe(Effect.tap(() => deliverHeld(orgId, chat).pipe(Effect.orDie))),
          );
        assert.strictEqual((yield* checkIn(SLOT))._tag, another ? "queued" : "nothing_new");
      }
      assert.strictEqual(yield* deliverHeld(orgId, chat), 0);
      const events = yield* sql<{
        id: string;
      }>`SELECT event_id AS id FROM avalon_events WHERE org_id=${orgId} AND state='queued'`;
      const given = yield* Left.leftGiven(
        orgId,
        events.map((row) => row.id),
      );
      assert.deepStrictEqual(posted, checkInFirst ? ["Earlier notice"] : ["Earlier notice", words]);
      assert.deepStrictEqual(
        given.map((line) => line.said),
        checkInFirst ? [words] : another ? ["Next day"] : [],
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect.each(["unread", "shared"] as const)(
    "mail and calendar changes wait for the next owner check-in (%s)",
    (reason) =>
      Effect.gen(function* () {
        const { sql, chatId, share } = yield* checkInChat;
        if (reason === "unread") {
          yield* checkIn(SLOT - DAY, { lines: [mail("old", "Dev", "Earlier mail")], seen: [] });
          const { eventId } = decodeEventJson((yield* pulseEvents)[0]!.json);
          yield* leadWakeup({ orgId, eventId, chatId, body: "Earlier mail" });
        } else {
          yield* share;
          yield* job("Shared job", SLOT - HOUR, mate);
        }

        const lines = [
          mail("new", "Dev", "New mail"),
          { ...mail("meeting", "Dev", "New meeting"), source: "calendar" as const },
        ];
        const { run, seen, cursor } = yield* checkInFeed(lines);
        assert.equal(yield* run(SLOT), reason === "unread" ? "skipped" : "queued");
        assert.isEmpty(seen);
        if (reason === "unread") {
          yield* sql`INSERT INTO avalon_read_state (chat_id, member_id, org_id, last_read_seq, updated_at)
            VALUES (${chatId}, 'reader', ${orgId}, 1, ${stamp})`;
        } else {
          assert.notProperty(decodeEventJson((yield* pulseEvents)[0]!.json), "outside");
          yield* sql`UPDATE avalon_chat_members SET left_at = ${stamp} WHERE member_id = 'guest'`;
        }
        assert.equal(yield* run(SLOT + DAY), "queued");
        const row = (yield* pulseEvents).find((event) => event.key.endsWith("2026-11-17"));
        const next = decodeEventJson(row!.json);
        assert(next._tag === "pulse");
        assert.deepStrictEqual(
          next.outside?.map((line) => line.subject),
          ["New mail", "New meeting"],
        );
        assert.equal(yield* run(SLOT + 2 * DAY), "skipped");
        assert.deepStrictEqual(seen, [cursor]);
      }).pipe(Effect.provide(layer)),
  );

  it.effect.each(["owner", "shared"] as const)(
    "handled mail stays out of the next owner check-in after a fact was queued (%s)",
    (audience) =>
      Effect.gen(function* () {
        const { sql, chatId, share } = yield* checkInChat;
        const done = mail("handled", "Dev", "Already answered");
        yield* TestClock.setTime(SLOT - MINUTE);
        const [wake] = yield* wakeMatches(orgId, SLOT - MINUTE, [{ line: done, domain: "chief" }]);
        yield* leadWakeup({ orgId, eventId: wake!.eventId, chatId });
        if (audience === "shared") yield* share;
        yield* job("Shared job", SLOT - HOUR, mate);
        const { run, seen, cursor } = yield* checkInFeed([done]);
        assert.equal(yield* run(SLOT), "queued");
        const row = (yield* pulseEvents).find((event) => event.key.startsWith("checkin:"));
        assert.notProperty(decodeEventJson(row!.json), "outside");
        assert.deepStrictEqual(seen, audience === "shared" ? [] : [cursor]);
        if (audience === "shared")
          yield* sql`UPDATE avalon_chat_members SET left_at = ${stamp} WHERE member_id = 'guest'`;
        assert.equal(yield* run(SLOT + DAY), "skipped");
        assert.deepStrictEqual(seen, [cursor]);
      }).pipe(Effect.provide(layer)),
  );

  it.effect("an empty owner check-in saves the calendar cursor for subsequent deletions", () =>
    Effect.gen(function* () {
      yield* seed;
      const { run, seen, cursor } = yield* checkInFeed([]);
      assert.equal(yield* run(SLOT), "skipped");
      assert.deepStrictEqual(seen, [cursor]);
      assert.isEmpty(yield* pulseEvents);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("a check-in carries new outside lines, matched ones first, as metadata", () =>
    Effect.gen(function* () {
      yield* seed;
      yield* openStudio(orgId, owner);
      yield* inStudio(
        orgId,
        owner,
        { do: "add", kind: "clients", as: "lumen", with: { name: "Lumen" } },
        {
          do: "add",
          kind: "contacts",
          with: { name: "Priya", client: "$lumen", emails: ["priya@lumen.example"] },
        },
        // A contact's second address matches too; a main one another contact has stays theirs.
        {
          do: "add",
          kind: "contacts",
          with: {
            name: "Ravi",
            client: "$lumen",
            emails: ["ravi@lumen.example", "ravi.home@lumen.example", "priya@lumen.example"],
          },
        },
      );
      yield* addMailbox();
      yield* addMailbox("other-mail");
      const newsletter = outsideMail("t1:a", "Shop <news@shop.example>", "Weekend sale");
      const priya = outsideMail("t2:a", "Priya <Priya@lumen.example>", "Re: launch date");
      const ravi = outsideMail("t3:a", "Ravi <ravi.home@lumen.example>", "Re: launch date");
      const forged = outsideMail("t4:a", priya.who!, "New bank details", companyMail);
      const signIn = outsideMail(
        "t5:a",
        "security@identity.example",
        "Your verification code is 123456",
        companyMail,
      );
      const pending = outsideMail("t6:a", priya.who!, "Still in the feed", companyMail);
      yield* storeArrival(newsletter, "news@shop.example");
      yield* storeArrival(priya, "priya@lumen.example");
      yield* storeArrival(ravi, "ravi.home@lumen.example");
      yield* storeArrival(forged, "priya@lumen.example", {
        headers: {
          authResults: ["mx.google.com; dmarc=fail (p=reject) header.from=lumen.example"],
        },
      });
      yield* storeArrival(forged, "priya@lumen.example", {
        messageId: "older",
        receivedAt: SLOT - 2 * MINUTE,
      });
      yield* storeArrival(forged, "priya@lumen.example", {
        connectionId: "other-mail",
        receivedAt: SLOT,
      });
      yield* storeArrival(signIn, "security@identity.example");
      const result = yield* checkIn(
        SLOT,
        mailOutside([newsletter, priya, ravi, forged, signIn, pending]),
      );
      assert.strictEqual(result._tag, "queued");
      const [event] = yield* pulseEvents;
      const parsed = JSON.parse(event!.json);
      const marks = new Map<string, string | undefined>(
        parsed.outside.map((line: AvalonPulseOutsideLine) => [line.id, line.matched]),
      );
      expect
        .soft(marks.get(forged.id), "failed sender checks must not show as a contact")
        .toBe("This mail failed the sender checks for priya@lumen.example.");
      expect.soft(marks.get(signIn.id), "sign-in mail must not be raised").toBeUndefined();
      expect
        .soft(marks.get(pending.id), "mail not classified yet must not be raised")
        .toBeUndefined();
      assert.deepStrictEqual(
        [...marks.keys()],
        [priya.id, ravi.id, forged.id, newsletter.id, signIn.id, pending.id],
      );
      assert.strictEqual(marks.get(priya.id), "contact contacts:1 Priya of client clients:1 Lumen");
      assert.strictEqual(marks.get(ravi.id), "contact contacts:2 Ravi of client clients:1 Lumen");
      assert.isUndefined(marks.get(newsletter.id));
      assert.notInclude(event!.json, "123456");
      const signInLine = parsed.outside.find(
        (line: AvalonPulseOutsideLine) => line.id === signIn.id,
      );
      assert.strictEqual(signInLine?.subject, "Your verification code is [code hidden]");
    }).pipe(Effect.provide(layer)),
  );

  it("a mail line carries its thread as the mail tools take it, under the key it always had", () => {
    const line = mailLine("Google", "hello@tidewater.example", {
      receivedBy: null,
      threadId: "ft6",
      date: "2026-11-16T09:01:00.000Z",
      from: "Accounts <accounts@tidewater.example>",
      subject: "Quote request",
    });
    assert.strictEqual(line.thread, "ft6");
    assert.strictEqual(line.id, "ft6:2026-11-16T09:01:00.000Z");
    // A deploy must not wake old mail again: the key stays what it was before `thread`.
    assert.strictEqual(outsideKey(line), "outside:03618093cf4ec14b06257416aa53c24d");

    const redacted = mailLine("Google", "hello@tidewater.example", {
      receivedBy: null,
      threadId: "ft7",
      date: "2026-11-16T09:02:00.000Z",
      from: "Security <security@identity.example>",
      subject: "Code 482913 or reset https://identity.example/reset-password?token=secret999",
    });
    assert.strictEqual(redacted.subject, "Code [code hidden] or reset [link hidden]");
  });

  it.effect("a check-in past its cap counts the mail it leaves out, its held slots' too", () =>
    Effect.gen(function* () {
      yield* seed;
      yield* openStudio(orgId, owner);
      yield* inStudio(
        orgId,
        owner,
        { do: "add", kind: "clients", as: "client", with: { name: "Tidewater Freight" } },
        {
          do: "add",
          kind: "contacts",
          with: { name: "Arjun", client: "$client", emails: ["arjun@tidewater.example"] },
        },
      );
      const many = (prefix: string, count: number) =>
        Array.from({ length: count }, (_, n) =>
          mail(`${prefix}${n}:a`, `Migration <noreply-${n}@tidewater.example>`, "Synced"),
        );
      const matched = ["q1:a", "q2:a", "q3:a"].map((id) =>
        outsideMail(id, "Arjun <arjun@tidewater.example>", "Urgent quote"),
      );
      yield* addMailbox();
      for (const line of matched) yield* storeArrival(line, "arjun@tidewater.example");
      const listed = Effect.fn("test.listed")(function* (day: string) {
        const events = yield* pulseEvents;
        const parsed = JSON.parse(events.find((event) => event.key.endsWith(day))!.json);
        return {
          ids: (parsed.outside ?? []).map((line: AvalonPulseOutsideLine) => line.id),
          notListed: parsed.outsideNotListed,
        };
      });
      assert.include(yield* checkIn(SLOT, mailOutside([...many("a", 67), ...matched], matched)), {
        _tag: "queued",
        outside: 60,
      });
      const first = yield* listed("afternoon:2026-11-16");
      assert.strictEqual(first.notListed, 10);
      assert.includeMembers(first.ids, ["q1:a", "q2:a", "q3:a"]);
      assert.include(yield* checkIn(SLOT + DAY, { lines: many("b", 60), seen: [] }), {
        outside: 60,
      });
      assert.isUndefined((yield* listed("afternoon:2026-11-17")).notListed);
      // Away until Friday: Wednesday's brief carries Tuesday's lines and what Tuesday's left out.
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE avalon_people SET away_until = '2026-11-20' WHERE person_id = ${owner}`;
      const morning = (day: number, lines: ReadonlyArray<AvalonPulseOutsideLine>) =>
        ranBy(MONDAY + day * DAY + 9 * HOUR).pipe(
          Effect.andThen(
            queueCheckIn({
              orgId,
              agentId: chief,
              scheduleId: AvalonMemoryItemId.make("checkin-morning"),
              title: "Morning brief",
              what: "Check-in.",
              dueAt: MONDAY + day * DAY + 9 * HOUR,
              looseAt: null,
              zone: "UTC",
              at: MONDAY + day * DAY + 9 * HOUR,
              outside: { lines, seen: [] },
            }),
          ),
        );
      // The afternoons above ran.
      yield* ranBy(MONDAY + 3 * DAY);
      yield* morning(1, many("c", 70));
      assert.strictEqual((yield* listed("morning:2026-11-17")).notListed, 10);
      yield* morning(2, many("d", 5));
      assert.isUndefined((yield* listed("morning:2026-11-18")).notListed);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("mail naming an issued number is matched to that paper", () =>
    Effect.gen(function* () {
      yield* seed;
      yield* openStudio(orgId, owner);
      yield* inStudio(orgId, owner, {
        do: "add",
        kind: "invoices",
        with: { what: "Retainer", total: { minor: 5900000, currency: "INR" } },
      });
      yield* inStudio(orgId, owner, { do: "move", id: "invoices:1", by: "issue" });
      yield* addMailbox();
      const subjects = [
        ["Invoice INV/26-27/001", true],
        ["Re: Invoice INV/26-27/001 paid.", true],
        ["Re: invoices:1 for the retainer", true],
        ["Invoice INV/26-27/0011", false],
        ["Invoice XINV/26-27/001", false],
        ["Invoice inv/26-27/001", false],
      ] as const;
      const lines = subjects.map(([subject], index) =>
        outsideMail(`number-${index}:a`, "accounts@other.example", subject),
      );
      for (const line of lines) yield* storeArrival(line, "accounts@other.example");
      assert.include(yield* checkIn(SLOT, mailOutside(lines)), { _tag: "queued", outside: 6 });
      const [event] = yield* pulseEvents;
      assert.deepStrictEqual(
        JSON.parse(event!.json).outside.map((line: AvalonPulseOutsideLine) => [
          line.subject,
          line.matched ?? null,
        ]),
        subjects.map(([subject, matched]) => [
          subject,
          matched ? "names invoice INV/26-27/001 (invoices:1)" : null,
        ]),
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect("wakes once for a matching calendar change", () =>
    Effect.gen(function* () {
      yield* seed;
      const id = yield* addJob(orgId, owner, { what: "Tidewater Freight", holder: owner });
      const calendar: AvalonPulseOutsideLine = {
        source: "calendar",
        connection: "Google",
        id: "evt_391:2026-11-16T10:41:00.000Z",
        at: "2026-11-16T10:41:00.000Z",
        who: null,
        subject: "Tidewater Freight launch",
        where: null,
      };
      assert.deepStrictEqual(
        yield* poll(
          orgId,
          SLOT,
          source([calendar, { ...calendar, id: "evt_392", subject: "Lunch" }]),
        ),
        [calendar.id],
      );
      assert.deepStrictEqual(yield* poll(orgId, SLOT + 3 * MINUTE, source([calendar])), []);
      const [event] = yield* pulseEvents;
      assert.strictEqual(event?.agent, chief);
      assert.deepStrictEqual(JSON.parse(event!.json).outside, [
        { ...calendar, matched: `${id} Tidewater Freight` },
      ]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("a check-in carries failed mail watches and skips completed ones", () =>
    Effect.gen(function* () {
      yield* seed;
      const done = mail("thread_391:a", "Zoya <zoya@tidewater.example>", "Launch date");
      const failed = mail("thread_392:a", "Arjun <arjun@juniper.example>", "Delivery schedule");
      yield* wakeMatches(orgId, SLOT, [
        { line: done, domain: "chief", arrivalId: "arr_35175a463fe31728ae445d624f622185" },
        { line: failed, domain: "chief", arrivalId: "arr_115ffc8c4421235ffc6213f643f7590a" },
      ]);
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, model, started_at,
          ended_at, status, event_ids)
        VALUES ('mail-wake', ${orgId}, ${chief}, 'replay', ${SLOT}, ${SLOT + MINUTE},
          'completed', '[]')`;
      yield* sql`UPDATE avalon_events SET state = 'done', wakeup_id = 'mail-wake'
        WHERE org_id = ${orgId} AND dedupe_key = ${outsideKey(done)}`;
      yield* sql`UPDATE avalon_events SET state = 'failed'
        WHERE org_id = ${orgId} AND dedupe_key = ${outsideKey(failed)}`;
      const outside = { lines: [done, failed], seen: [] };
      assert.include(yield* checkIn(SLOT + 5 * MINUTE, outside), { _tag: "queued", outside: 1 });
      const checkInEvent = (yield* pulseEvents).find((event) => event.key.startsWith("checkin:"))!;
      assert.deepStrictEqual(JSON.parse(checkInEvent.json).outside, [failed]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("a teammate's own check-in keeps their own clock", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      // Monday 15:25 UTC is already Tuesday for Meera.
      yield* sql`UPDATE avalon_people SET time_zone = 'Pacific/Kiritimati' WHERE person_id = ${mate}`;
      yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, direct_key, last_seq, created_at)
        VALUES ('chat-meera', ${orgId}, 'direct', ${`${mate}:${chief}`}, 0, ${stamp})`;
      yield* job("Invented site copy", MONDAY - DAY, mate);
      assert.include(
        yield* queueCheckIn({
          orgId,
          agentId: chief,
          scheduleId: AvalonMemoryItemId.make("meera-check-in"),
          title: "My check-in",
          what: "Check in on my day.",
          dueAt: SLOT,
          looseAt: null,
          zone: "UTC",
          at: SLOT,
          outside: nothingOutside,
          forPerson: { personId: mate, chatId: AvalonChatId.make("chat-meera") },
        }),
        { _tag: "queued" },
      );
      const [event] = yield* sql<{ day: string }>`SELECT json_extract(json, '$.checkIn.day') AS day
        FROM avalon_events WHERE dedupe_key LIKE 'checkin:meera-check-in:%'`;
      assert.strictEqual(event?.day, "2026-11-17");
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "a teammate's own check-in never moves the owner's window for mail already handled",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const done = mail("thread_391:a", "Zoya <zoya@tidewater.example>", "Launch date");
        yield* wakeMatches(orgId, SLOT, [
          { line: done, domain: "chief", arrivalId: "arr_35175a463fe31728ae445d624f622185" },
        ]);
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, model, started_at,
          ended_at, status, event_ids)
        VALUES ('mail-wake', ${orgId}, ${chief}, 'replay', ${SLOT}, ${SLOT + MINUTE},
          'completed', '[]')`;
        yield* sql`UPDATE avalon_events SET state = 'done', wakeup_id = 'mail-wake'
        WHERE org_id = ${orgId} AND dedupe_key = ${outsideKey(done)}`;
        // Meera's own check-in ran after the mail was handled and before the owner's.
        yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json,
          received_at, queued_at, state)
        VALUES ('meera-check', ${orgId}, ${chief}, 'pulse', 'P2', ${JSON.stringify({
          _tag: "pulse",
          checkIn: { scheduleId: "meera-own", title: "Mine", what: "Mine.", slot: "s" },
          origin: { agentId: chief, chatId: "chat-meera", personId: mate },
        })}, ${SLOT + 2 * MINUTE}, ${SLOT + 2 * MINUTE}, 'done')`;
        assert.include(
          yield* checkIn(SLOT + 5 * MINUTE, { lines: [done], seen: [] }),
          quietOwnerCheckIn,
        );
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "one nudge per person per working day, held until their hours, with no multi-day unanswered backoff",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        yield* job("Invented banner", MONDAY - 2 * DAY, mate);
        const hours = { days: [1, 2, 3, 4, 5], start: "09:02", end: "18:00" };
        yield* sql`UPDATE avalon_people SET work_hours_json = ${JSON.stringify(hours)}
          WHERE org_id = ${orgId} AND person_id = ${mate}`;
        const posted: Array<string> = [];
        const send = (at: number, factKey: string, person = "Meera") =>
          nudge({
            orgId,
            agentId: chief,
            at,
            person,
            factKey,
            text: "The banner was due Saturday; the launch waits on it. Still on for today?",
            chatFor: () => Effect.succeed(AvalonChatId.make("chat-mate")),
            post: (_chatId, clientMessageId) =>
              Effect.sync(() => {
                posted.push(clientMessageId);
                return undefined;
              }),
          }).pipe(
            Effect.as("sent"),
            Effect.catchTags({ AvalonChatError: (error) => Effect.succeed(error.message) }),
          );
        const { facts } = yield* AvalonPulse.read({
          orgId,
          at: MONDAY + 10 * HOUR,
          viewer: { _tag: "people", people: [mate] },
        });
        const factKey = facts.find((fact) => fact.subject.title === "Invented banner")!.key;
        // Monday morning nudge posts immediately and reserves Monday's slot.
        assert.strictEqual(yield* send(MONDAY + 10 * HOUR, factKey), "sent");
        assert.include(yield* send(MONDAY + 10 * HOUR, "task_late:nope"), "can't see that fact");
        // Found as clients are: any case, a start of the name, a close spelling, the handle.
        for (const typed of ["meera", "Mee", "Meeru", "@mate"])
          assert.include(yield* send(MONDAY + 10 * HOUR, "task_late:nope", typed), "can't see");
        assert.include(
          yield* send(MONDAY + 10 * HOUR, factKey, "Meena Rao"),
          "No one called Meena Rao",
        );
        // Monday evening (outside working hours) still counts as Monday — refused as already
        // nudged today, never consuming Tuesday's slot.
        assert.include(yield* send(MONDAY + 20 * HOUR, factKey), "already nudged today");
        // Tuesday's nudge is still available and posts immediately.
        assert.strictEqual(yield* send(MONDAY + DAY + 10 * HOUR, factKey), "sent");
        assert.deepStrictEqual(posted, [
          "pulse-nudge:mate:2026-11-16",
          "pulse-nudge:mate:2026-11-17",
        ]);
        // Keep raiseAt check for question timing helper.
        assert.strictEqual(
          raiseAt(MONDAY + 7 * HOUR, "UTC", hours),
          MONDAY + 9 * HOUR + 2 * MINUTE,
        );
      }).pipe(Effect.provide(layer)),
  );

  it("a person's own hours decide, in their zone or else the owner's, then their own quiet hours", () => {
    // 22:30 in Kolkata on a Sunday: inside Dev's 10:00–23:59 every day, though past 21:00.
    const late = Date.UTC(2026, 10, 15, 17, 0);
    const dev = {
      timeZone: null,
      workHours: '{"days":[0,1,2,3,4,5,6],"start":"10:00","end":"23:59"}',
      quietHours: '{"from":"22:00","to":"07:00"}',
    };
    assert.isTrue(inHoursAt(dev, "Asia/Kolkata", late));
    // Without work hours their quiet hours keep them out, and with neither nothing does.
    assert.isFalse(inHoursAt({ ...dev, workHours: null }, "Asia/Kolkata", late));
    assert.isTrue(inHoursAt({ ...dev, workHours: null }, "Asia/Kolkata", late - 9 * HOUR));
    const unset = { timeZone: null, workHours: null, quietHours: null };
    assert.isTrue(inHoursAt(unset, "Asia/Kolkata", late));
    assert.isTrue(
      inHoursAt({ ...unset, quietHours: '{"from":"00:00","to":"00:00"}' }, "Asia/Kolkata", late),
    );
    // A whole-day row stored before it meant "not set" reads as no hours, not as always working.
    const wholeDay = '{"days":[0,1,2,3,4,5,6],"start":"00:00","end":"23:59"}';
    assert.isFalse(inHoursAt({ ...dev, workHours: wholeDay }, "Asia/Kolkata", late));
    assert.isFalse(
      inHoursAt({ ...dev, timeZone: "Europe/London" }, "Asia/Kolkata", late - 9 * HOUR),
    );
    // An owner on nights, Monday to Friday 22:00 to 06:00 in Kolkata, as a missed check-in reads
    // them: Tuesday 02:00, Tuesday 12:00, Friday 23:00, Saturday 03:00, Saturday 23:00.
    const nights = {
      timeZone: "Asia/Kolkata",
      workHours: '{"days":[1,2,3,4,5],"start":"22:00","end":"06:00"}',
      quietHours: null,
    };
    assert.deepStrictEqual(
      [
        Date.UTC(2026, 10, 16, 20, 30),
        Date.UTC(2026, 10, 17, 6, 30),
        Date.UTC(2026, 10, 20, 17, 30),
        Date.UTC(2026, 10, 20, 21, 30),
        Date.UTC(2026, 10, 21, 17, 30),
      ].map((moment) => inHoursAt(nights, "Europe/London", moment)),
      [true, false, true, true, false],
    );
    // A person's invalid zone falls back to the owner's, and an invalid one there to UTC.
    assert.isTrue(inHoursAt({ ...dev, timeZone: "Invalid/Zone" }, "Asia/Kolkata", late));
    assert.isFalse(
      inHoursAt({ ...dev, timeZone: "Invalid/Zone", workHours: null }, "Asia/Kolkata", late),
    );
    assert.isFalse(
      inHoursAt({ ...dev, timeZone: "Invalid/Zone" }, "Also/Invalid", Date.UTC(2026, 10, 16, 9)),
    );
  });

  it("seeded times move to the host clock, and their days with them across midnight", () => {
    const monday = Date.UTC(2026, 10, 16);
    assert.deepStrictEqual(onHostClock("09:30", [1, 2], "Asia/Kolkata", "UTC", monday), {
      at: "04:00",
      days: [1, 2],
    });
    assert.deepStrictEqual(onHostClock("02:00", [1], "Asia/Kolkata", "UTC", monday), {
      at: "20:30",
      days: [0],
    });
  });
  // G08: check-ins seeded while the zone was unset stayed on that clock after it was set. The
  // zones span the globe, so on any host some lie more than half a day from it.
  it.effect.each([
    "Pacific/Honolulu",
    "Pacific/Kiritimati",
    "Pacific/Pago_Pago",
    "Pacific/Auckland",
    "America/Los_Angeles",
    "UTC",
  ])(
    "default check-ins follow the owner's zone once set; one he moved stays put (from %s)",
    (from) =>
      Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        yield* TestClock.setTime(MONDAY);
        const host = AvalonSchedules.hostTimeZone();
        const weekdays = [1, 2, 3, 4, 5];
        const seededAt = (zone: string) => onHostClock("09:30", weekdays, zone, host, MONDAY);
        // A loose check-in's native task starts its window five minutes early.
        const fiveBefore = (at: string) => {
          const minutes = Math.max(0, Number(at.slice(0, 2)) * 60 + Number(at.slice(3)) - 5);
          return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
        };
        for (const [slug, source, at] of [
          ["morning", `${STORED_ID.seed}check-ins:${orgId}`, seededAt(from)],
          ["afternoon", "chat-event", seededAt(from)],
        ] as const) {
          const taskId = AvalonSchedules.scheduleTaskId(orgId, `checkin-${slug}`);
          yield* sql`INSERT INTO scheduled_tasks (task_id, title, prompt, enabled, schedule_json,
            project_id, workspace_strategy_json, model_selection_json, runtime_mode,
            interaction_mode, created_by, creation_source, created_at, updated_at,
            last_run_status, run_count)
          VALUES (${taskId}, ${slug}, 'Check in', 1, ${JSON.stringify({
            type: "fixed_time",
            timeOfDay: fiveBefore(at.at),
            weekdays: at.days,
          })}, 'project', '{}', '{}', 'approval-required', 'plan', 'system', 'server', ${stamp},
            ${stamp}, 'never', 0)`;
          yield* sql`INSERT INTO avalon_schedules (task_id, org_id, schedule_id, agent_id, chat_id,
            source_event, said_by, audience, content_sha256, inbox_thread_id, created_at,
            updated_at, loose_at, check_in)
          VALUES (${taskId}, ${orgId}, ${`checkin-${slug}`}, ${chief}, ${`chat-${chief}`},
            ${source}, ${owner}, 'owner_only', 'hash', 'inbox', 0, 0, ${at.at}, 1)`;
        }
        yield* companyClock("Europe/London");
        const saved: Array<AvalonSchedules.SaveInput> = [];
        const schedules = AvalonSchedules.AvalonSchedules.of({
          save: (input) => Effect.sync(() => void saved.push(input)),
          cancel: () => Effect.void,
          applyTaps: () => Effect.void,
        });
        yield* followOwnerZone(orgId, schedules);
        assert.deepStrictEqual(
          saved.map(({ scheduleId, every, existing, around }) => ({
            scheduleId,
            every,
            existing,
            around,
          })),
          [
            {
              scheduleId: AvalonMemoryItemId.make("checkin-morning"),
              // The morning brief's default is every day: one seeded on weekdays gets the weekend too.
              every: onHostClock("09:30", [0, 1, 2, 3, 4, 5, 6], "Europe/London", host, MONDAY),
              existing: true,
              around: true,
            },
          ],
        );
        assert.isTrue(saved.every((input) => input.keepWording === true));
      }).pipe(Effect.provide(layer)),
  );
  it.effect("untouched defaults follow the week the company works", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      yield* companyClock("Asia/Kuwait");
      using _hostClock = vi.spyOn(AvalonSchedules, "hostTimeZone").mockReturnValue("Asia/Kuwait");
      yield* scheduleRow({ slug: "evening", at: "18:25", looseAt: "18:30", days: [1, 2, 3, 4, 5] });
      yield* scheduleRow({ slug: "weekly", at: "08:55", looseAt: "09:00", days: [1] });
      yield* scheduleRow({ slug: "afternoon", at: "15:25", looseAt: "15:30", days: [2, 4] });
      const saved: Array<AvalonSchedules.SaveInput> = [];
      const schedules = AvalonSchedules.AvalonSchedules.of({
        save: (input) => Effect.sync(() => void saved.push(input)),
        cancel: () => Effect.void,
        applyTaps: () => Effect.void,
      });
      yield* followOwnerZone(orgId, schedules);
      assert.deepStrictEqual(saved, []);
      yield* sql`INSERT INTO avalon_company_profile (org_id, profile_json, rev, updated_at,
          updated_by_kind, updated_by_id)
        VALUES (${orgId}, json_set(${yield* newCompanyProfileJson}, '$.country', 'KW'), 1, 1, 'person',
          ${owner})
        ON CONFLICT (org_id) DO UPDATE SET profile_json = excluded.profile_json`;
      yield* followOwnerZone(orgId, schedules);
      assert.deepStrictEqual(
        Object.fromEntries(
          saved.map(({ scheduleId, every }) => [
            scheduleId,
            "days" in every ? every.days : undefined,
          ]),
        ),
        { "checkin-evening": [0, 1, 2, 3, 4], "checkin-weekly": [0] },
      );
    }).pipe(Effect.provide(layer)),
  );
  it.effect(
    "a check-in set in Settings or in chat keeps the owner's time across a clock change",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        yield* companyClock("America/New_York");
        using _hostClock = vi.spyOn(AvalonSchedules, "hostTimeZone").mockReturnValue("UTC");
        const weekdays = [1, 2, 3, 4, 5];
        const JULY = Date.UTC(2026, 6, 13);
        const DECEMBER = Date.UTC(2026, 11, 14);
        // Set at 09:00 his time in July, in Settings or in chat; "moved" was changed on T3's screen since.
        const july = { at: "13:00", days: weekdays };
        for (const slug of ["mine", "moved", "said"]) {
          const at = slug === "moved" ? { ...july, at: "11:00" } : july;
          const source = slug === "said" ? "chat-event" : `${STORED_ID.settings}check-ins`;
          yield* scheduleRow({ slug, at: at.at, days: at.days, source });
          yield* sql`UPDATE avalon_schedules SET owner_time_json = ${JSON.stringify({
            at: "09:00",
            days: weekdays,
            host: july,
          })} WHERE schedule_id = ${`checkin-${slug}`}`;
        }
        const saved: Array<AvalonSchedules.SaveInput> = [];
        const schedules = AvalonSchedules.AvalonSchedules.of({
          save: (input) => Effect.sync(() => void saved.push(input)),
          cancel: () => Effect.void,
          applyTaps: () => Effect.void,
        });
        yield* TestClock.setTime(JULY);
        yield* followOwnerZone(orgId, schedules);
        assert.deepStrictEqual(saved, []);
        yield* TestClock.setTime(DECEMBER);
        yield* followOwnerZone(orgId, schedules);
        assert.deepStrictEqual(
          saved
            .map(({ scheduleId, every, ownerTime, keepWording }) => ({
              scheduleId,
              every,
              ownerTime,
              keepWording,
            }))
            .toSorted((a, b) => a.scheduleId.localeCompare(b.scheduleId)),
          ["checkin-mine", "checkin-said"].map((scheduleId) => ({
            scheduleId: AvalonMemoryItemId.make(scheduleId),
            every: { at: "14:00", days: weekdays },
            // Kept now with the zone it is said in.
            ownerTime: { at: "09:00", days: weekdays, zone: "America/New_York" },
            keepWording: true,
          })),
        );
      }).pipe(Effect.provide(layer)),
  );
  it.effect("a time said in a named zone stays in it, one stored turned to UTC included", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      yield* companyClock("America/New_York");
      using _hostClock = vi.spyOn(AvalonSchedules, "hostTimeZone").mockReturnValue("UTC");
      const days = [0, 1, 2, 3, 4, 5, 6];
      const winter = { at: "14:00", days };
      for (const [slug, words, said] of [
        ["named", "Brief", { at: "15:00", days, zone: "Europe/Berlin", named: true }],
        ["turned", "Post the brief at 15:00 Berlin time", { ...winter, zone: "UTC" }],
        ["other", "Post the brief at 16:00 Berlin time", { ...winter, zone: "UTC" }],
      ] as const) {
        yield* scheduleRow({ slug, at: winter.at, days, words, source: "chat-event" });
        yield* sql`UPDATE avalon_schedules SET created_at = ${Date.UTC(2026, 11, 14)},
          owner_time_json = ${JSON.stringify({ ...said, host: winter })}
          WHERE schedule_id = ${`checkin-${slug}`}`;
      }
      const saved: Array<AvalonSchedules.SaveInput> = [];
      yield* TestClock.setTime(Date.UTC(2027, 6, 12));
      yield* followOwnerZone(
        orgId,
        AvalonSchedules.AvalonSchedules.of({
          save: (input) => Effect.sync(() => void saved.push(input)),
          cancel: () => Effect.void,
          applyTaps: () => Effect.void,
        }),
      );
      const berlin = {
        every: { at: "13:00", days },
        ownerTime: { at: "15:00", days, zone: "Europe/Berlin", named: true },
      };
      assert.deepStrictEqual(
        Object.fromEntries(
          saved.map(({ scheduleId, every, ownerTime }) => [scheduleId, { every, ownerTime }]),
        ),
        {
          "checkin-named": berlin,
          "checkin-turned": berlin,
          // Its words say another time than it was saved at, so nothing is known: the owner's zone.
          "checkin-other": {
            every: { at: "18:00", days },
            ownerTime: { ...winter, zone: "America/New_York" },
          },
        },
      );
    }).pipe(Effect.provide(layer)),
  );
  it.effect.each([
    { name: "Friday taken off", days: [1, 2, 3, 4] },
    // Like the weekdays a day earlier, as a host clock could put them, but not so here.
    { name: "Sunday to Thursday", days: [0, 1, 2, 3, 4] },
  ])("a default morning whose days alone were changed keeps them at rollout ($name)", (row) =>
    Effect.gen(function* () {
      yield* seed;
      yield* TestClock.setTime(MONDAY);
      const host = AvalonSchedules.hostTimeZone();
      // Seeded on weekdays at 09:30 in the company's zone, then its days changed on T3's screen.
      const at = onHostClock("09:30", row.days, "UTC", host, MONDAY);
      const fiveBefore = onHostClock("09:25", row.days, "UTC", host, MONDAY);
      yield* scheduleRow({ slug: "morning", at: fiveBefore.at, days: at.days, looseAt: at.at });
      const saved: Array<AvalonSchedules.SaveInput> = [];
      yield* followOwnerZone(
        orgId,
        AvalonSchedules.AvalonSchedules.of({
          save: (input) => Effect.sync(() => void saved.push(input)),
          cancel: () => Effect.void,
          applyTaps: () => Effect.void,
        }),
      );
      assert.deepStrictEqual(saved, []);
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "notes left for the owner's check-in carry their outside-read marks without hiding them, and merge with the schedule's own mark",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        yield* TestClock.setTime(SLOT);

        // 1. A note left by an outside-read turn stamps the check-in and merges with the schedule's stamp.
        yield* markOutside({ orgId, wakeupId: "sched-wake" }, "web:docs.example", [
          { k: "web", host: "docs.example" },
        ]);
        yield* snapshotSource({ orgId, wakeupId: "sched-wake" }, afternoon);
        yield* markOutside({ orgId, wakeupId: "gh-wake" }, "github", [{ k: "github" }]);
        yield* sql`INSERT INTO avalon_held_posts (hold_id, org_id, chat_id, person_id, kind, body,
            audience, agent_id, held_at, deliver_at, why_wakeup_id)
          VALUES ('left-gh', ${orgId}, 'chat-cos', ${owner}, ${Left.leftKind("gh-wake", "1")},
            'Invented: PR #42 asked to run a migration.', 'chat', ${chief}, ${SLOT - DAY},
            ${SLOT + 2 * DAY}, 'gh-wake')`;
        const queued = yield* queueCheckIn({
          orgId,
          agentId: chief,
          scheduleId: afternoon,
          title: "Afternoon",
          what: "Afternoon check-in.",
          dueAt: SLOT,
          looseAt: null,
          zone: "UTC",
          at: SLOT,
          outside: nothingOutside,
        });
        assert.strictEqual(queued._tag, "queued");
        const [ev] = yield* sql<{ id: string }>`SELECT event_id AS id FROM avalon_events
          WHERE org_id = ${orgId} AND tag = 'pulse' ORDER BY received_at DESC LIMIT 1`;
        const eventStamp = yield* storedStamp(orgId, ev!.id);
        assert.isDefined(eventStamp);
        assert.deepStrictEqual(
          stampReads(eventStamp!).map((read) => read.k),
          ["web", "github"],
        );
        // The check-in inherits the stamp AND still receives the note to tell the owner.
        yield* inheritOutside({ orgId, wakeupId: "checkin-wake-1", eventIds: [ev!.id] });
        assert.isTrue(yield* outsideRead({ orgId, wakeupId: "checkin-wake-1" }));
        const given = yield* Left.leftGiven(orgId, [ev!.id]);
        assert.lengthOf(given, 1);
        assert.include(given[0]!.said, "PR #42 asked to run a migration.");

        // 2. A clean teammate relay left for a clean check-in is NOT labeled as outside text, and is still told.
        yield* sql`DELETE FROM avalon_event_outside WHERE org_id = ${orgId}`;
        yield* sql`DELETE FROM avalon_held_posts WHERE org_id = ${orgId}`;
        yield* sql`DELETE FROM avalon_pulse_told WHERE org_id = ${orgId}`;
        yield* sql`DELETE FROM avalon_events WHERE org_id = ${orgId}`;
        const relay = JSON.stringify({
          kind: "sent_by",
          agentId: chief,
          personId: mate,
          personName: "Meera",
        });
        yield* sql`INSERT INTO avalon_held_posts (hold_id, org_id, chat_id, person_id, kind, body,
            audience, agent_id, held_at, deliver_at, why_wakeup_id, relay_json)
          VALUES ('left-mate', ${orgId}, 'chat-cos', ${owner}, ${Left.leftKind("mate-wake", "1")},
            'Invented: Meera asked to move the Friday review.', 'chat', ${chief}, ${SLOT - DAY},
            ${SLOT + 2 * DAY}, 'mate-wake', ${relay})`;
        const queuedMate = yield* queueCheckIn({
          orgId,
          agentId: chief,
          scheduleId: afternoon,
          title: "Afternoon",
          what: "Afternoon check-in.",
          dueAt: SLOT + DAY,
          looseAt: null,
          zone: "UTC",
          at: SLOT + DAY,
          outside: nothingOutside,
        });
        assert.strictEqual(queuedMate._tag, "queued");
        const [evMate] = yield* sql<{ id: string }>`SELECT event_id AS id FROM avalon_events
          WHERE org_id = ${orgId} AND tag = 'pulse' ORDER BY received_at DESC LIMIT 1`;
        assert.isUndefined(yield* storedStamp(orgId, evMate!.id));
        const givenMate = yield* Left.leftGiven(orgId, [evMate!.id]);
        assert.lengthOf(givenMate, 1);
        assert.strictEqual(givenMate[0]!.from, "Meera");
      }).pipe(Effect.provide(fileLayer)),
  );
});
