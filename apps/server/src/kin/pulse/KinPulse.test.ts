// Loaded first: the chat and trigger modules import each other.
import "../chat/KinChatService.ts";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { KinAgentId, KinOrgId, KinPersonId, type KinPulseOutsideLine } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as SqlClient from "effect/sql/SqlClient";
import * as Statement from "effect/sql/Statement";
import * as TestClock from "effect/testing/TestClock";

import { ServerConfig } from "../../config.ts";
import { scopesNamed } from "../access/KinScopes.testkit.ts";
import * as ArrivalStore from "../arrivals/ArrivalStore.ts";
import * as KinChat from "../chat/layer.ts";
import * as KinPersistence from "../persistence/KinPersistence.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import type { Cmd } from "../spaceEngine/engine.ts";
import * as SpaceRecords from "../spaceEngine/service/SpaceRecords.ts";
import { publishStarters, worksInTasks, writeAs } from "../spaceEngine/tasks.testkit.ts";
import { KinDeferralGithubReader } from "../triggers/deferralGithub.ts";
import { wordOf } from "./holds.ts";
import * as KinPulse from "./KinPulse.ts";
import { senseAfresh } from "./lastTick.ts";
import { readNowState, RoutineHasNowState } from "./nowState.ts";
import { matchLines } from "./outside.ts";
import { screenFacts } from "./people.ts";
import { buildPulseSection } from "./prompt.ts";
import { markTold, untold } from "./told.ts";

// Invented org, people and records only; nothing here reads a real database.
const orgId = KinOrgId.make("org");
const owner = KinPersonId.make("owner");
const mate = KinPersonId.make("mate");
const chief = KinAgentId.make("cos");
const finance = KinAgentId.make("fin");
const B = Date.UTC(2026, 10, 1);
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const stamp = "2026-10-01T00:00:00.000Z";

const layer = SpaceRecords.layer.pipe(
  Layer.provideMerge(
    KinChat.layerWithWork.pipe(
      Layer.provideMerge(KinPersistence.layer),
      Layer.provideMerge(makeMigratedSqliteLayer()),
      Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "kin-pulse-" })),
      Layer.provideMerge(NodeServices.layer),
    ),
  ),
);

const seed = Effect.gen(function* () {
  yield* senseAfresh(orgId);
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO kin_orgs VALUES (${orgId}, 'Invented Studio', ${stamp})`;
  // Unset, the host's zone would stand in; these lines are drawn in UTC.
  yield* sql`INSERT INTO kin_trigger_settings (org_id, time_zone, morning_brief, evening_summary,
      dream, full_rebuild_weekday, owner_check_weekday, owner_check, quiet_hours_json)
    VALUES (${orgId}, 'UTC', '08:30', '18:00', '02:00', 0, 1, '09:00', '{}')`;
  yield* sql`INSERT INTO kin_people (person_id, org_id, handle, display_name, created_at)
    VALUES (${owner}, ${orgId}, 'owner', 'Arjun', ${stamp}), (${mate}, ${orgId}, 'mate', 'Meera', ${stamp})`;
  yield* scopesNamed(orgId);
  for (const [agent, domain] of [
    [chief, "chief-of-staff"],
    [finance, "finance"],
  ] as const) {
    yield* sql`INSERT INTO kin_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
      VALUES (${agent}, ${orgId}, ${agent}, 'lead', ${owner}, ${stamp})`;
    yield* sql`INSERT INTO kin_chats (chat_id, org_id, kind, last_seq, created_at)
      VALUES (${`chat-${agent}`}, ${orgId}, 'team_group', 0, ${stamp})`;
    yield* sql`INSERT INTO kin_leads (agent_id, org_id, name, level_since, models_json,
        worker_projects_json, owner_chat_id, domain)
      VALUES (${agent}, ${orgId}, ${agent}, 0, '{}', '[]', ${`chat-${agent}`}, ${domain})`;
  }
  yield* publishStarters(orgId, owner);
});

const mateInTasks = worksInTasks(orgId, mate, owner);

/** Meera may message the Chief of staff. */
const letMate = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO kin_lead_access (org_id, agent_id, person_id, granted_by, granted_at)
    VALUES (${orgId}, ${chief}, ${mate}, ${owner}, 0)`;
});

const write = Effect.fn("test.write")(function* (at: number, commands: ReadonlyArray<Cmd>) {
  yield* TestClock.setTime(at);
  return yield* writeAs(orgId, owner, commands);
});

const read = (at: number, viewer: KinPulse.Viewer = { _tag: "owner" }) =>
  KinPulse.read({ orgId, at, viewer, includeHandled: true, limit: 200 });

const mates: KinPulse.Viewer = { _tag: "people", people: [mate] };

describe("KinPulse", () => {
  it.effect("a set-aside record is quiet for whoever set it, whatever its date becomes", () =>
    Effect.gen(function* () {
      yield* seed;
      yield* mateInTasks;
      const at = B + 3 * DAY + 12 * HOUR;
      const made = yield* write(at, [
        { do: "add", kind: "tasks", with: { what: "Send deck", owner: mate, due: "2026-11-02" } },
        { do: "add", kind: "tasks", with: { what: "Book hall", owner: mate, due: "2026-11-02" } },
      ]);
      const [deck, hall] = [made[0]!, made[1]!];
      const factOf = (viewer: KinPulse.Viewer, id: string, now = at) =>
        read(now, viewer).pipe(
          Effect.map(({ facts }) => facts.find((fact) => fact.subject.key === id)),
        );
      const late = (yield* factOf(mates, deck))!;
      assert.strictEqual(late.sense, "entry_late");
      assert.isNull(late.handled);

      const own = {
        orgId,
        viewer: mates,
        by: { _tag: "person" as const, personId: mate },
        recordKey: deck,
        note: null,
        holding: { _tag: "may" as const, forPersonId: mate, onWordOf: null },
      };
      yield* KinPulse.aside({ ...own, at, action: "set", until: at + 10 * DAY });
      assert.isDefined((yield* factOf(mates, deck))?.aside);
      // Only that record, and only for her.
      assert.isUndefined((yield* factOf(mates, hall))?.aside);
      assert.isUndefined((yield* factOf({ _tag: "owner" }, deck))?.aside);

      // A new date is a new fact on the same record: still set aside.
      yield* write(at + HOUR, [{ do: "edit", id: deck, with: { due: "2026-11-03" } }]);
      const moved = (yield* factOf(mates, deck, at + HOUR))!;
      assert.notStrictEqual(moved.key, late.key);
      assert.isDefined(moved.aside);

      // Its day comes, or she lifts it.
      assert.isUndefined((yield* factOf(mates, deck, at + 10 * DAY))?.aside);
      yield* KinPulse.aside({ ...own, at: at + HOUR, action: "lift", until: null });
      assert.isUndefined((yield* factOf(mates, deck, at + HOUR))?.aside);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("got it hides a wait for three days, undo brings it back, done ends it", () =>
    Effect.gen(function* () {
      yield* seed;
      yield* mateInTasks;
      const at = B + 3 * DAY + 12 * HOUR;
      const made = yield* write(at, [
        { do: "add", kind: "tasks", with: { what: "Send deck", owner: mate, due: "2026-11-02" } },
      ]);
      const deck = made[0]!;
      const seen = (now: number) =>
        read(now, mates).pipe(
          Effect.map(({ facts }) => facts.find((fact) => fact.subject.key === deck)),
        );
      const act = (action: "got_it" | "undo") =>
        Effect.gen(function* () {
          const fact = (yield* seen(at))!;
          return yield* KinPulse.handle({
            orgId,
            at,
            viewer: mates,
            by: { _tag: "person", personId: mate },
            factKey: fact.key,
            action,
          });
        });
      const handled = yield* act("got_it");
      assert.strictEqual(DateTime.toEpochMillis(handled.handled!.until!), at + KinPulse.GOT_IT_MS);
      assert.isNotNull((yield* seen(at + DAY))!.handled);
      assert.isNull((yield* seen(at + KinPulse.GOT_IT_MS))!.handled);
      assert.isNull((yield* act("undo")).handled);
      yield* write(at + HOUR, [{ do: "move", id: deck, by: "finish" }]);
      assert.isUndefined(yield* seen(at + HOUR));
    }).pipe(Effect.provide(layer)),
  );

  it.effect("no one's check-in names a record they may not see", () =>
    Effect.gen(function* () {
      yield* seed;
      const at = B + 3 * DAY + 12 * HOUR;
      const made = yield* write(at, [
        { do: "add", kind: "tasks", with: { what: "Salary talk", owner, private: "yes" } },
        { do: "add", kind: "tasks", with: { what: "Send deck", owner: mate, due: "2026-11-02" } },
      ]);
      const [secret, deck] = [made[0]!, made[1]!];
      const ids = (viewer: KinPulse.Viewer) =>
        read(at, viewer).pipe(Effect.map(({ facts }) => facts.map((fact) => fact.subject.key)));
      // Hers, but in a Space she has no part in.
      assert.deepStrictEqual(yield* ids(mates), []);
      yield* mateInTasks;
      yield* senseAfresh(orgId);
      assert.deepStrictEqual(yield* ids(mates), [deck]);
      // Setting aside what she can't see answers as if it weren't there.
      const refused = yield* KinPulse.aside({
        orgId,
        at,
        viewer: mates,
        by: { _tag: "person", personId: mate },
        recordKey: secret,
        action: "set",
        until: null,
        note: null,
        holding: { _tag: "may", forPersonId: mate, onWordOf: null },
      }).pipe(Effect.flip);
      assert.strictEqual(refused.message, `No record ${secret} here.`);
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "a calendar change is matched to an open record by its title, as its reader sees it",
    () =>
      Effect.gen(function* () {
        yield* seed;
        yield* mateInTasks;
        const at = B + 3 * DAY + 12 * HOUR;
        const made = yield* write(at, [
          { do: "add", kind: "tasks", as: "open", with: { what: "Lumen kickoff", owner: mate } },
          { do: "add", kind: "tasks", with: { what: "Salary talk", owner, private: "yes" } },
          { do: "add", kind: "tasks", as: "done", with: { what: "Site walk", owner: mate } },
          { do: "move", id: "$done", by: "finish" },
        ]);
        const lines = ["Moved: Lumen kickoff", "Salary talk with Ira", "Site walk", "Lunch"].map(
          (subject, index): KinPulseOutsideLine => ({
            connection: "Calendar",
            source: "calendar",
            id: `event-${index}`,
            at: "Tue 4 Nov, 12:00",
            who: null,
            subject,
            where: null,
          }),
        );
        const matched = (person: KinPersonId) =>
          matchLines(orgId, person, lines).pipe(
            Effect.map((all) => all.map(({ line }) => line.matched)),
          );
        const kickoff = `${made[0]!} Lumen kickoff`;
        assert.deepStrictEqual(yield* matched(mate), [kickoff]);
        assert.deepStrictEqual(yield* matched(owner), [kickoff, `${made[1]!} Salary talk`]);
      }).pipe(Effect.provide(layer)),
  );

  it.effect("tells a recent mailbox gap once, only to readers who can see the mailbox", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      const zone = "Asia/Kolkata";
      yield* sql`UPDATE kin_trigger_settings SET time_zone = ${zone} WHERE org_id = ${orgId}`;
      yield* sql`INSERT INTO kin_connections (org_id, connection_id, preset, label, kind,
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
      const [stored] = yield* sql<{ id: string }>`SELECT arrival_id AS id FROM kin_arrivals
        WHERE org_id = ${orgId} AND connection_id = 'company' AND noticed_at = ${to}
        ORDER BY arrival_id`;

      const gaps = (viewer?: KinPulse.Viewer) =>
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
      assert.isEmpty(yield* gaps({ _tag: "people", people: [KinPersonId.make("zoya")] }));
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
      assert.strictEqual(checkIn?.facts[0]?.consequence, line);
      const told = { orgId, personId: owner, at, zone, facts: [company], anyState: true };
      assert.lengthOf(yield* untold(told), 1);
      yield* markTold({ ...told, eventId: "mail-gap-checkin" });
      const next = (yield* read(at + DAY)).facts.filter((fact) => fact.key === company.key);
      assert.lengthOf(next, 1);
      assert.isEmpty(yield* untold({ ...told, at: at + DAY, facts: next }));

      // "I've got it" holds for as long as the gap is shown, not the usual 3 days.
      const handled = yield* KinPulse.handle({
        orgId,
        at,
        viewer: { _tag: "owner" },
        by: { _tag: "person", personId: owner },
        factKey: company.key,
        action: "got_it",
      });
      assert.strictEqual(DateTime.toEpochMillis(handled.handled!.until!), to + 7 * DAY);
      const later = (yield* read(at + KinPulse.GOT_IT_MS)).facts.find(
        (fact) => fact.key === company.key,
      );
      assert.isNotNull(later?.handled);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("an afternoon check-in has live state while an ordinary pulse turn has none", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE kin_people SET access = 'owner' WHERE org_id = ${orgId} AND person_id = ${owner}`;
      yield* scopesNamed(orgId);
      const input = { orgId, agentId: chief, now: Date.parse("2026-11-09T15:00:00Z"), wokeFor: [] };
      assert.isUndefined(yield* buildPulseSection({ ...input, checkIn: new Set() }));
      yield* sql`INSERT INTO kin_connections (org_id, connection_id, preset, label, kind, url_host,
          auth, reach, state, account_label, created_at, updated_at, person_id)
        VALUES (${orgId}, 'accounts', 'google', 'Accounts', 'builtin', 'gmail.googleapis.com',
          'oauth', 'closed', 'active', 'accounts@tidewater.example', 0, 0, NULL)`;
      yield* sql`UPDATE kin_people SET access = 'member' WHERE org_id = ${orgId} AND person_id = ${owner}`;
      yield* scopesNamed(orgId);
      assert.isUndefined(yield* buildPulseSection({ ...input, checkIn: new Set() }));
      yield* sql`UPDATE kin_people SET access = 'owner' WHERE org_id = ${orgId} AND person_id = ${owner}`;
      yield* scopesNamed(orgId);
      const quiet = yield* buildPulseSection({ ...input, checkIn: new Set() });
      assert.deepStrictEqual(quiet?.now, {
        at: "Mon 9 Nov, 15:00",
        lines: ["Accounts (accounts@tidewater.example): signed in"],
      });

      const made = yield* write(input.now, [
        {
          do: "add",
          kind: "tasks",
          with: {
            what: "Ship the export",
            owner,
            due: "2026-11-05",
            web_links: ["https://github.com/tidewater/app/pull/41"],
          },
        },
        {
          do: "add",
          kind: "tasks",
          with: {
            what: "Next week's export",
            owner,
            due: "2026-11-20",
            web_links: ["https://github.com/tidewater/app/pull/45"],
          },
        },
      ]);
      const shown = (yield* read(input.now)).facts.find((fact) => fact.subject.key === made[0]!)!;
      const section = buildPulseSection({ ...input, checkIn: new Set([shown.key]) });
      const afternoon = yield* section.pipe(
        Effect.provideService(KinDeferralGithubReader, {
          readRepo: (_org, _repo, numbers) =>
            Effect.sync(() => {
              assert.deepStrictEqual(numbers, [41]);
              return new Map([
                [41, { state: "merged", author: "zoya-dev", assignees: [], linkedPrs: [] }],
              ]);
            }),
        }),
      );
      assert.deepStrictEqual(afternoon?.now?.lines, [
        "Accounts (accounts@tidewater.example): signed in",
        "tidewater/app#41 by zoya-dev: merged",
      ]);
      // A record a check-in's own message names is read again, by its stage.
      const named = yield* readNowState({
        orgId,
        owner,
        at: input.now,
        zone: "UTC",
        links: [shown.subject.key],
      });
      assert.include(named.lines, `${shown.subject.key} Ship the export: Not started`);
      const morningPulse = yield* section.pipe(Effect.provideService(RoutineHasNowState, true));
      assert.deepStrictEqual(morningPulse?.facts, afternoon?.facts);
      assert.notProperty(morningPulse, "now");
      const ordinary = yield* buildPulseSection({ ...input, wokeFor: [shown.key] });
      assert.isDefined(ordinary);
      assert.notProperty(ordinary, "now");
    }).pipe(Effect.provide(layer)),
  );

  it.effect("an agent holds on a person's own word in its turn, beside Kin's own events only", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      const event = (id: string, wakeupId: string, tag: string, json: Record<string, unknown>) =>
        sql`INSERT INTO kin_events (event_id, org_id, agent_id, tag, priority, json, received_at,
            queued_at, state, wakeup_id)
          VALUES (${id}, ${orgId}, ${chief}, ${tag}, 'P0', ${JSON.stringify(json)}, 0, 0,
            'claimed', ${wakeupId})`;
      const message = (id: string, person: KinPersonId, seq: number, kind = "text") =>
        sql`INSERT INTO kin_messages (message_id, org_id, chat_id, seq, author_kind,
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
        yield* sql`INSERT INTO kin_chat_members (member_id, org_id, chat_id, principal_kind,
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
        yield* sql`INSERT INTO kin_wakeups (wakeup_id, org_id, agent_id, thread_id, model,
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
      const human = (person: KinPersonId) => ({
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
      yield* sql`INSERT INTO kin_wakeup_outside_reads (org_id, wakeup_id, read_at, source)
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
      // Kin's own check-in or record change beside the person's word leaves it theirs.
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
        yield* sql`INSERT INTO kin_connections (org_id, connection_id, preset, label, account_label, kind, url_host, auth,
          reach, state, created_at, updated_at, person_id)
          VALUES (${orgId}, 'mb-outlook', 'microsoft', 'Outlook', 'accounts@ambermill.example', 'builtin', 'graph.microsoft.com', 'oauth', 'closed', 'active', 1, 1, NULL)`;
        for (let i = 0; i < 20; i++)
          yield* sql`INSERT INTO kin_arrivals (org_id, arrival_id, connection_id, message_id, noticed_at, class, state, sender_check, sender_check_reason)
            VALUES (${orgId}, ${`sc-${i}`}, 'mb-outlook', ${`m-sc-${i}`}, ${t1 - (25 - i) * MINUTE}, 'other', 'settled', 'not checked', 'unknown_stamp')`;

        yield* TestClock.setTime(t1);
        const first = yield* KinPulse.tick(orgId, t1);
        assert.include(first.woken, "mail_sender_checks:mb-outlook");
        const fact = (yield* KinPulse.sense(orgId, t1)).find(
          (one) => one.key === "mail_sender_checks:mb-outlook",
        );
        assert.strictEqual(
          fact?.consequence,
          "accounts@ambermill.example (Outlook): Avalon Flow couldn't read the mail server's sender check on 20 of 20 mails this week. Bank mail and bills from it wait for you to confirm them.",
        );
        // Chief of staff finished telling the owner about the first wake.
        yield* sql`UPDATE kin_events SET state = 'done'
          WHERE org_id = ${orgId} AND tag = 'pulse'
            AND dedupe_key LIKE 'mail_sender_checks:mb-outlook:%'`;

        // One more unreadable mail updates the count but does not wake Chief of staff a second time.
        yield* sql`INSERT INTO kin_arrivals (org_id, arrival_id, connection_id, message_id, noticed_at, class, state, sender_check, sender_check_reason)
          VALUES (${orgId}, 'sc-20', 'mb-outlook', 'm-sc-20', ${t2 - MINUTE}, 'other', 'settled', 'not checked', 'unknown_stamp')`;
        yield* TestClock.setTime(t2);
        const second = yield* KinPulse.tick(orgId, t2);
        assert.notInclude(second.woken, "mail_sender_checks:mb-outlook");

        // Once 3 new mails carry readable stamps, the pulse fact clears on the next tick.
        for (let i = 0; i < 3; i++)
          yield* sql`INSERT INTO kin_arrivals (org_id, arrival_id, connection_id, message_id, noticed_at, class, state, sender_check, sender_check_reason)
            VALUES (${orgId}, ${`sc-ok-${i}`}, 'mb-outlook', ${`m-sc-ok-${i}`}, ${t3 - (3 - i) * MINUTE}, 'other', 'settled', 'passed', NULL)`;
        yield* TestClock.setTime(t3);
        const third = yield* KinPulse.tick(orgId, t3);
        assert.isUndefined(
          (yield* KinPulse.sense(orgId, t3)).find(
            (one) => one.key === "mail_sender_checks:mb-outlook",
          ),
        );
        assert.isAtLeast(third.cleared, 1);

        // After recovery, failed spam and readable no_dmarc_for_domain mail keep it clear and do not wake again.
        yield* sql`INSERT INTO kin_arrivals (org_id, arrival_id, connection_id, message_id, noticed_at, class, state, sender_check, sender_check_reason)
          VALUES (${orgId}, 'sc-spam', 'mb-outlook', 'm-sc-spam', ${t4 - 2 * MINUTE}, 'other', 'settled', 'failed', NULL),
          (${orgId}, 'sc-nodmarc', 'mb-outlook', 'm-sc-nodmarc', ${t4 - MINUTE}, 'other', 'settled', 'not checked', 'no_dmarc_for_domain')`;
        yield* TestClock.setTime(t4);
        const fourth = yield* KinPulse.tick(orgId, t4);
        assert.notInclude(fourth.woken, "mail_sender_checks:mb-outlook");
        assert.isUndefined(
          (yield* KinPulse.sense(orgId, t4)).find(
            (one) => one.key === "mail_sender_checks:mb-outlook",
          ),
        );

        // Only when an unreadable stamp returns does the fact reopen and wake Chief of staff again.
        yield* sql`INSERT INTO kin_arrivals (org_id, arrival_id, connection_id, message_id, noticed_at, class, state, sender_check, sender_check_reason)
          VALUES (${orgId}, 'sc-again', 'mb-outlook', 'm-sc-again', ${t5 - MINUTE}, 'other', 'settled', 'not checked', 'unknown_stamp')`;
        yield* TestClock.setTime(t5);
        const fifth = yield* KinPulse.tick(orgId, t5);
        assert.include(fifth.woken, "mail_sender_checks:mb-outlook");
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "personal mailbox sender-check alert is shown only to its own person and never wakes Chief of staff",
    () =>
      Effect.gen(function* () {
        yield* seed;
        yield* letMate;
        const sql = yield* SqlClient.SqlClient;
        const t1 = B + DAY + 12 * HOUR;
        yield* sql`INSERT INTO kin_connections (org_id, connection_id, preset, label, account_label, kind, url_host, auth,
          reach, state, created_at, updated_at, person_id)
          VALUES (${orgId}, 'mb-mate', 'microsoft', 'Outlook', 'mate@ambermill.example', 'builtin', 'graph.microsoft.com', 'oauth', 'closed', 'active', 1, 1, ${mate})`;
        for (let i = 0; i < 10; i++)
          yield* sql`INSERT INTO kin_arrivals (org_id, arrival_id, connection_id, message_id, noticed_at, class, state, sender_check, sender_check_reason)
            VALUES (${orgId}, ${`pm-${i}`}, 'mb-mate', ${`m-pm-${i}`}, ${t1 - (15 - i) * MINUTE}, 'other', 'settled', 'not checked', 'unknown_stamp')`;

        yield* TestClock.setTime(t1);
        const tick = yield* KinPulse.tick(orgId, t1);
        assert.notInclude(tick.woken, "mail_sender_checks:mb-mate");

        const checksFor = (viewer: KinPulse.Viewer, personId?: string) =>
          KinPulse.read({ orgId, at: t1, viewer, personId }).pipe(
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
        assert.isEmpty(yield* checksFor({ _tag: "people", people: [KinPersonId.make("zoya")] }));
        assert.isEmpty(yield* checksFor({ _tag: "people", people: [mate, owner] }));
        assert.isEmpty(yield* checksFor({ _tag: "people", people: [mate], excludeOwnMail: true }));
      }).pipe(Effect.provide(layer)),
  );
});

describe("scheduler pass retries", () => {
  it.effect("a failed pass writes nothing, and the next one wakes once", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      const at = B + DAY + 12 * HOUR;
      yield* sql`INSERT INTO kin_connections (org_id, connection_id, preset, label, account_label,
          kind, url_host, auth, reach, state, created_at, updated_at, person_id)
        VALUES (${orgId}, 'mb', 'microsoft', 'Outlook', 'accounts@ambermill.example', 'builtin',
          'graph.microsoft.com', 'oauth', 'closed', 'active', 1, 1, NULL)`;
      for (let i = 0; i < 20; i++)
        yield* sql`INSERT INTO kin_arrivals (org_id, arrival_id, connection_id, message_id,
            noticed_at, class, state, sender_check, sender_check_reason)
          VALUES (${orgId}, ${`sc-${i}`}, 'mb', ${`m-${i}`}, ${at - (25 - i) * MINUTE}, 'other',
            'settled', 'not checked', 'unknown_stamp')`;
      const last: KinPulse.Passes = new Map();
      let told = false;
      let failed = false;
      const failAfterTell: Statement.Transformer = (statement) =>
        Effect.sync(() => {
          if (told && !failed) {
            failed = true;
            return sql.unsafe("SELECT * FROM missing_pulse_retry_fixture");
          }
          if (/INSERT INTO kin_pulse_told\b/i.test(statement.compile()[0])) told = true;
          return statement;
        });
      yield* TestClock.setTime(at);
      yield* KinPulse.pass(last).pipe(
        Effect.provideService(Statement.CurrentTransformer, failAfterTell),
      );
      assert.isTrue(failed);
      assert.isUndefined(KinPulse.lastTick(orgId));
      const wakes = sql<{ n: number }>`SELECT COUNT(*) AS n FROM kin_events
        WHERE org_id = ${orgId} AND tag = 'pulse'`.pipe(Effect.map((rows) => rows[0]!.n));
      const kept = sql<{ n: number }>`SELECT COUNT(*) AS n FROM kin_pulse_facts
        WHERE org_id = ${orgId}`.pipe(Effect.map((rows) => rows[0]!.n));
      assert.deepStrictEqual([yield* wakes, yield* kept], [0, 0]);

      // Five seconds on it tries again, then keeps to every 15 minutes.
      const again = at + 5_000;
      for (const now of [again, again + MINUTE, again + 15 * MINUTE]) {
        yield* TestClock.setTime(now);
        yield* KinPulse.pass(last);
        assert.strictEqual(yield* wakes, 1);
      }
      assert.strictEqual(KinPulse.lastTick(orgId)?.at, again + 15 * MINUTE);
    }).pipe(Effect.provide(layer)),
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
              message[0] === "Kin pulse failed" &&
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
        const sql = yield* SqlClient.SqlClient;
        const otherOrg = KinOrgId.make("org-healthy");
        yield* senseAfresh(otherOrg);
        yield* sql`INSERT INTO kin_orgs VALUES (${otherOrg}, 'Healthy Studio', ${stamp})`;
        yield* sql`INSERT INTO kin_trigger_settings (org_id, time_zone, morning_brief, evening_summary,
            dream, full_rebuild_weekday, owner_check_weekday, owner_check, quiet_hours_json)
          VALUES (${otherOrg}, 'UTC', '08:30', '18:00', '02:00', 0, 1, '09:00', '{}')`;
        // Every tick of orgId fails while its reads do; otherOrg stays healthy.
        let broken = true;
        const attempts: Array<number> = [];
        const observeTickStart: Statement.Transformer = (statement) =>
          Effect.sync(() => {
            const [text, params] = statement.compile();
            if (
              /SELECT l\.agent_id AS "agentId" FROM kin_leads l/i.test(text) &&
              params.includes(orgId)
            ) {
              attempts.push(currentAt);
              if (broken) return sql.unsafe("SELECT * FROM missing_pulse_fixture");
            }
            return statement;
          });

        const last: KinPulse.Passes = new Map();
        const runPassAt = (at: number) =>
          Effect.gen(function* () {
            currentAt = at;
            yield* TestClock.setTime(at);
            yield* KinPulse.pass(last).pipe(
              Effect.provideService(Statement.CurrentTransformer, observeTickStart),
            );
          });

        const t0 = B + DAY + 12 * HOUR;
        yield* runPassAt(t0);
        // Healthy org succeeds on pass 1; failing org does not retry faster than the 5s normal pass.
        assert.strictEqual(KinPulse.lastTick(otherOrg)?.at, t0);
        assert.isUndefined(KinPulse.lastTick(orgId));
        yield* runPassAt(t0 + 1_000);

        for (let elapsed = 5_000; elapsed <= 210_000; elapsed += 5_000)
          yield* runPassAt(t0 + elapsed);

        // Backoff: 5s, 10s, 20s, 40s, 60s, 60s -> attempts at 0, 5, 15, 35, 75, 135, 195s.
        assert.deepStrictEqual(
          attempts.map((at) => (at - t0) / 1_000),
          [0, 5, 15, 35, 75, 135, 195],
        );
        // Healthy org was never delayed or re-run early during orgId's failures.
        assert.strictEqual(KinPulse.lastTick(otherOrg)?.at, t0);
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

        // Repaired: next scheduled retry at 255s succeeds and restores the 15-minute schedule.
        broken = false;
        yield* runPassAt(t0 + 255_000);
        assert.strictEqual(KinPulse.lastTick(orgId)?.at, t0 + 255_000);
        yield* runPassAt(t0 + 260_000);
        yield* runPassAt(t0 + 315_000);
        assert.strictEqual(KinPulse.lastTick(orgId)?.at, t0 + 255_000);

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
