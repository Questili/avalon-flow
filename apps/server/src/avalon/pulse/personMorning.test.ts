import { assert, describe, it } from "@effect/vitest";
import { AvalonAgentId, AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import { allTold } from "../bell/bell.testkit.ts";
import { markBellRead, tell } from "../bell/bell.ts";
import { AvalonChatService } from "../chat/AvalonChatServiceKey.ts";
import * as Chat from "../chat/layer.ts";
import { withFixtureClock } from "../fixtureClock.testkit.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import {
  addAsk,
  addJob,
  editJob,
  finishJob,
  publishJobs,
} from "../spaceEngine/waits/jobs.testkit.ts";
import { spaceStore } from "../spaceEngine/service/SpaceRecords.ts";
import { sweepOrg } from "../spaceEngine/waits/sweep.ts";
import * as AvalonSchedules from "../triggers/avalonSchedules.ts";
import { newCompanyProfileJson } from "../work/companyProfile.ts";
import * as CheckIns from "./checkIns.ts";
import * as AvalonPulse from "./AvalonPulse.ts";
import { morningDue, morningOf } from "./personMorning.ts";
import { stoppedFor } from "./unread.ts";

// Invented company, people and jobs only; nothing here reads a real database.
const orgId = AvalonOrgId.make("org");
const rhea = AvalonPersonId.make("rhea");
const zoya = AvalonPersonId.make("zoya");
const arjun = AvalonPersonId.make("arjun");
const dev = AvalonPersonId.make("dev");
const chief = AvalonAgentId.make("cos");
/** Sunday 1 November 2026, 00:00 UTC. */
const B = Date.UTC(2026, 10, 1);
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** Monday 2 November, 08:00 UTC: Zoya's day starts. */
const MONDAY = B + DAY + 8 * HOUR;
const stamp = "2026-10-01T00:00:00.000Z";

const chatLayer = Chat.layer.pipe(
  Layer.provideMerge(makeMigratedSqliteLayer()),
  withFixtureClock(B),
);

const seed = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO avalon_orgs VALUES (${orgId}, 'Ambermill', ${stamp})`;
  yield* sql`INSERT INTO avalon_trigger_settings (org_id, time_zone, morning_brief, evening_summary,
      dream, full_rebuild_weekday, owner_check_weekday, owner_check, quiet_hours_json)
    VALUES (${orgId}, 'UTC', '08:30', '18:00', '02:00', 0, 1, '09:00', '{}')`;
  yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, access, created_at)
    VALUES (${rhea}, ${orgId}, 'rhea', 'Rhea', 'owner', ${stamp}),
      (${zoya}, ${orgId}, 'zoya', 'Zoya', 'member', ${stamp}),
      (${arjun}, ${orgId}, 'arjun', 'Arjun', 'member', ${stamp}),
      (${dev}, ${orgId}, 'dev', 'Dev', 'member', ${stamp})`;
  yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
    VALUES (${chief}, ${orgId}, ${chief}, 'lead', ${rhea}, ${stamp})`;
  yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, last_seq, created_at)
    VALUES ('chat-cos', ${orgId}, 'team_group', 0, ${stamp})`;
  yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level_since, models_json,
      worker_projects_json, owner_chat_id, domain)
    VALUES (${chief}, ${orgId}, ${chief}, 0, '{}', '[]', 'chat-cos', 'chief-of-staff')`;
  for (const person of [zoya, arjun, dev])
    yield* sql`INSERT INTO avalon_lead_access (org_id, agent_id, person_id, granted_by, granted_at)
      VALUES (${orgId}, ${chief}, ${person}, ${rhea}, 0)`;
  yield* publishJobs(orgId, rhea, { [zoya]: "hand", [arjun]: "hand" });
});

/** Something of Zoya's to do by `due`; with no day it is an ask, which waits on her now. */
const job = (what: string, due?: string) =>
  due === undefined
    ? addAsk(orgId, rhea, { what, holder: zoya })
    : addJob(orgId, rhea, { what, holder: zoya, due });
const samples = (count: number) => Array.from({ length: count }, (_, i) => `Sample ${i + 10}`);

/** The pages Avalon posted in someone's direct chat with the Chief of staff, oldest first. */
const pagesTo = Effect.fn("test.pagesTo")(function* (personId: AvalonPersonId) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<{ body: string }>`SELECT m.body
    FROM avalon_messages m JOIN avalon_chats c ON c.org_id = m.org_id AND c.chat_id = m.chat_id
    WHERE m.org_id = ${orgId} AND c.direct_key = ${`${personId}:${chief}`}
      AND m.author_kind = 'system' AND m.status = 'posted'
      AND m.message_id LIKE ${`${STORED_ID.holderDash}%`}
    ORDER BY m.seq`;
});
const as = (personId: AvalonPersonId) => [{ _tag: "person", orgId, personId } as const];
const pageOf = (personId: AvalonPersonId) => CheckIns.briefs(as(personId), orgId);
const setPage = (
  personId: AvalonPersonId,
  at: number,
  input: Omit<Parameters<typeof CheckIns.saveBrief>[1], "orgId" | "kind">,
) =>
  TestClock.setTime(at).pipe(
    Effect.andThen(CheckIns.saveBrief(as(personId), { orgId, kind: "morning", ...input })),
    // A page's save never moves a schedule.
    Effect.provide(Layer.mock(AvalonSchedules.AvalonSchedules)({})),
  );
const tickAt = (at: number) =>
  TestClock.setTime(at).pipe(Effect.andThen(AvalonPulse.tick(orgId, at)));
/**
 * The scheduler's pass once a minute from `from` to `to`, as a server that stays up runs it; the
 * minute Zoya's page count first grew, or undefined.
 */
const passes = Effect.fn("test.passes")(function* (
  last: AvalonPulse.Passes,
  from: number,
  to: number,
) {
  const before = (yield* pagesTo(zoya)).length;
  for (let at = from; at <= to; at += MINUTE) {
    yield* TestClock.setTime(at);
    yield* AvalonPulse.pass(last);
    if ((yield* pagesTo(zoya)).length > before) return at;
  }
  return undefined;
});
const toldDays = Effect.fn("test.toldDays")(function* (personId: AvalonPersonId) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ key: string }>`SELECT fact_key AS key FROM avalon_pulse_told
    WHERE org_id = ${orgId} AND person_id = ${personId} AND fact_key LIKE 'person-morning:%'
    ORDER BY fact_key`;
  return rows.map((row) => row.key.slice("person-morning:".length));
});

/** They open every chat they are in and the bell. */
const readsAll = Effect.fn("test.readsAll")(function* (personId: AvalonPersonId) {
  const sql = yield* SqlClient.SqlClient;
  const at = DateTime.formatIso(DateTime.makeUnsafe(yield* Clock.currentTimeMillis));
  yield* sql`INSERT INTO avalon_read_state (org_id, chat_id, member_id, last_read_seq, updated_at)
    SELECT m.org_id, m.chat_id, m.member_id, c.last_seq, ${at} FROM avalon_chat_members m
      JOIN avalon_chats c ON c.chat_id = m.chat_id WHERE m.person_id = ${personId}
    ON CONFLICT (chat_id, member_id) DO UPDATE SET last_read_seq = excluded.last_read_seq,
      updated_at = excluded.updated_at`;
  yield* markBellRead(orgId, personId, Number.MAX_SAFE_INTEGER);
});
const bodies = pagesTo(zoya).pipe(Effect.map((pages) => pages.map((page) => page.body)));

describe("a teammate's morning message", () => {
  it.effect(
    "comes once at the start of her day, and tells a thing again only when it changes",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const call = yield* job("Call the tile shop", "2026-11-02");
        yield* job("Fennick quote");
        yield* job("Intro call", "2026-11-05");
        yield* job("Showroom plan", "2026-11-08");
        // It could have a day and has none yet: it stays in its Space, never on her page.
        yield* addJob(orgId, rhea, { what: "Someday shelf", holder: zoya });
        yield* tickAt(MONDAY - MINUTE);
        assert.lengthOf(yield* pagesTo(zoya), 0);
        yield* tickAt(MONDAY);
        assert.deepStrictEqual(yield* pagesTo(zoya), [
          {
            body: [
              "Needs you:",
              "- Call the tile shop (Jobs), due today.",
              "- Fennick quote (Jobs), waiting on you.",
              "",
              "Coming up:",
              "- Intro call (Jobs), due Thu, 5 Nov.",
              "- Showroom plan (Jobs), due Sun, 8 Nov.",
            ].join("\n"),
          },
        ]);
        // The same morning again, and the next one with only the same things coming up: no more.
        yield* finishJob(orgId, rhea, call);
        yield* tickAt(MONDAY + 15 * MINUTE);
        yield* tickAt(MONDAY + DAY);
        assert.lengthOf(yield* pagesTo(zoya), 1);
        // Arjun has nothing, Dev sees nothing here, and Rhea's own agent has her check-in.
        for (const person of [arjun, dev, rhea]) assert.lengthOf(yield* pagesTo(person), 0, person);
        // The day before, on the day, once late, and again only at three days late.
        for (const day of [2, 3, 4, 7, 8]) {
          yield* tickAt(MONDAY + day * DAY);
          yield* readsAll(zoya);
        }
        const later = (yield* bodies).slice(1);
        assert.deepStrictEqual(
          later.map((body) => body.split("\n\n")[0]),
          [
            "Coming up:\n- Intro call (Jobs), due Thu, 5 Nov.\n- Showroom plan (Jobs), due Sun, 8 Nov.",
            "Needs you:\n- Intro call (Jobs), due today.",
            "Needs you:\n- Intro call (Jobs), 1 day overdue.",
            "Needs you:\n- Intro call (Jobs), 4 days overdue.\n- Showroom plan (Jobs), 1 day overdue.",
          ],
        );
        assert.isFalse(later.some((body) => body.includes("Fennick")));
      }).pipe(Effect.provide(chatLayer)),
  );

  it.effect("leaves off what she set aside, until she takes it back", () =>
    Effect.gen(function* () {
      yield* seed;
      const held = yield* job("Corran tiles");
      const coming = yield* job("Quillon call", "2026-11-04");
      yield* job("Fennick quote");
      const aside = (recordKey: string, action: "set" | "lift", at: number) =>
        AvalonPulse.aside({
          orgId,
          at,
          viewer: { _tag: "people", people: [zoya] },
          by: { _tag: "person", personId: zoya },
          recordKey,
          action,
          until: null,
          note: null,
          holding: { _tag: "may", forPersonId: zoya, onWordOf: zoya },
        });
      for (const id of [held, coming]) yield* aside(id, "set", MONDAY - HOUR);
      yield* tickAt(MONDAY);
      assert.deepStrictEqual(yield* bodies, [
        "Needs you:\n- Fennick quote (Jobs), waiting on you.",
      ]);
      // Taken back after her minute: the next morning's page has it.
      yield* aside(held, "lift", MONDAY + HOUR);
      yield* tickAt(MONDAY + HOUR);
      assert.lengthOf(yield* bodies, 1);
      yield* tickAt(MONDAY + DAY);
      assert.deepStrictEqual((yield* bodies).slice(1), [
        "Needs you:\n- Corran tiles (Jobs), waiting on you.",
      ]);
    }).pipe(Effect.provide(chatLayer)),
  );

  it.effect("keeps her own time, days and zone, and waits for her quiet hours to end", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      // Auckland, working Monday and Wednesday from 09:00: Monday 09:00 there is Sunday 20:00 UTC.
      yield* sql`UPDATE avalon_people SET time_zone = 'Pacific/Auckland',
          work_hours_json = ${JSON.stringify({ days: [1, 3], start: "09:00", end: "17:00" })},
          quiet_hours_json = ${JSON.stringify({ from: "09:00", to: "09:30" })}
        WHERE person_id = ${zoya}`;
      const monday = Date.UTC(2026, 10, 1, 20);
      yield* job("Fennick quote", "2026-11-02");
      yield* tickAt(monday - MINUTE);
      yield* tickAt(monday);
      assert.lengthOf(yield* bodies, 0);
      yield* tickAt(monday + 30 * MINUTE);
      // Her own Monday, while the company is still on Sunday.
      assert.deepStrictEqual(yield* bodies, ["Needs you:\n- Fennick quote (Jobs), due today."]);
      yield* tickAt(monday + HOUR);
      assert.lengthOf(yield* bodies, 1);
      // Tuesday is not one of her days; a new job waits for Wednesday.
      yield* job("Saltvik samples");
      yield* tickAt(monday + DAY + 30 * MINUTE);
      assert.lengthOf(yield* bodies, 1);
      yield* tickAt(monday + 2 * DAY + 30 * MINUTE);
      assert.lengthOf(yield* bodies, 2);
      assert.deepStrictEqual(morningOf(null, null, [1, 2, 3, 4, 5]), {
        at: "08:00",
        days: [1, 2, 3, 4, 5],
        on: true,
      });
      // Six hours past her start it no longer comes that day.
      assert.isUndefined(morningDue({ at: "08:00", days: [1] }, "UTC", MONDAY + 6 * HOUR));
      assert.strictEqual(morningDue({ at: "08:00", days: [1] }, "UTC", MONDAY), "2026-11-02");
    }).pipe(Effect.provide(chatLayer)),
  );

  it.effect("is hers to set in Settings: its time and days in her zone, and nobody else's", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE avalon_people SET time_zone = 'Pacific/Auckland' WHERE person_id = ${zoya}`;
      yield* TestClock.setTime(B);
      yield* job("Fennick quote");
      const weekdays = [1, 2, 3, 4, 5];
      const page = { kind: "morning", around: false, page: true } as const;
      assert.deepStrictEqual(yield* pageOf(zoya), {
        zone: "Pacific/Auckland",
        briefs: [{ ...page, at: "08:00", days: weekdays, on: true }],
      });
      // Someone with an agent of their own has its check-in, and no page to set.
      assert.deepStrictEqual((yield* pageOf(rhea)).briefs, []);
      const refused = yield* setPage(rhea, B, { at: "07:00", days: [1], on: true }).pipe(
        Effect.flip,
      );
      assert.include(refused, { _tag: "AvalonChatError", reason: "not_allowed" });
      const saved = yield* setPage(zoya, B, { at: "07:15", days: [2], on: true });
      assert.deepStrictEqual(saved.briefs, [{ ...page, at: "07:15", days: [2], on: true }]);
      assert.deepStrictEqual(yield* pageOf(arjun), {
        zone: "UTC",
        briefs: [{ ...page, at: "08:00", days: weekdays, on: true }],
      });
      // Monday 08:00 in Auckland is not one of her days; Tuesday 07:15 there is Monday 18:15 UTC.
      yield* tickAt(Date.UTC(2026, 10, 1, 19));
      yield* tickAt(Date.UTC(2026, 10, 2, 18, 14));
      assert.lengthOf(yield* pagesTo(zoya), 0);
      yield* tickAt(Date.UTC(2026, 10, 2, 18, 15));
      assert.lengthOf(yield* pagesTo(zoya), 1);
    }).pipe(Effect.provide(chatLayer)),
  );

  it.effect("off sends nothing; on again, what is untold goes at the next set morning", () =>
    Effect.gen(function* () {
      yield* seed;
      yield* job("Fennick quote");
      const last: AvalonPulse.Passes = new Map();
      const off = yield* setPage(zoya, B, { at: "08:00", days: [1], on: false, changed: ["on"] });
      assert.include(off.briefs[0], { at: "08:00", on: false });
      assert.deepStrictEqual(off.briefs[0]?.days, [1, 2, 3, 4, 5]);
      assert.isUndefined(yield* passes(last, MONDAY - 10 * MINUTE, MONDAY + 30 * MINUTE));
      yield* TestClock.setTime(MONDAY + DAY);
      yield* job("Cedar order");
      yield* setPage(zoya, MONDAY + DAY + 4 * HOUR, {
        at: "08:00",
        days: [1],
        on: true,
        changed: ["on"],
      });
      yield* tickAt(MONDAY + DAY + 4 * HOUR + MINUTE);
      assert.lengthOf(yield* bodies, 0);
      const wednesday = MONDAY + 2 * DAY;
      assert.strictEqual(
        yield* passes(last, wednesday - 10 * MINUTE, wednesday + 30 * MINUTE),
        wednesday,
      );
      assert.deepStrictEqual(yield* bodies, [
        "Needs you:\n- Fennick quote (Jobs), waiting on you.\n- Cedar order (Jobs), waiting on you.",
      ]);
    }).pipe(Effect.provide(chatLayer)),
  );

  it.effect(
    "a time moved later the same morning goes at the new time, once; after it went, tomorrow",
    () =>
      Effect.gen(function* () {
        yield* seed;
        yield* job("Fennick quote");
        const all = { days: [1, 2, 3, 4, 5], on: true };
        yield* setPage(zoya, MONDAY - 30 * MINUTE, { at: "09:00", ...all });
        yield* tickAt(MONDAY);
        assert.lengthOf(yield* pagesTo(zoya), 0);
        yield* tickAt(MONDAY + HOUR);
        yield* tickAt(MONDAY + HOUR + 15 * MINUTE);
        assert.lengthOf(yield* pagesTo(zoya), 1);
        // Moved after it went: nothing more today, the new time from tomorrow.
        yield* setPage(zoya, MONDAY + 2 * HOUR, { at: "11:00", ...all });
        yield* job("Saltvik samples");
        yield* tickAt(MONDAY + 3 * HOUR);
        yield* tickAt(MONDAY + DAY + 3 * HOUR - MINUTE);
        assert.lengthOf(yield* pagesTo(zoya), 1);
        yield* tickAt(MONDAY + DAY + 3 * HOUR);
        assert.lengthOf(yield* pagesTo(zoya), 2);
        // Moved to a time already past, before it went: it starts the next morning.
        yield* setPage(zoya, MONDAY + 2 * DAY + 2 * HOUR, { at: "09:30", ...all });
        yield* job("Halden visit");
        yield* tickAt(MONDAY + 2 * DAY + 2 * HOUR + MINUTE);
        yield* tickAt(MONDAY + 2 * DAY + 3 * HOUR);
        assert.lengthOf(yield* pagesTo(zoya), 2);
        yield* tickAt(MONDAY + 3 * DAY + 90 * MINUTE);
        assert.lengthOf(yield* pagesTo(zoya), 3);
      }).pipe(Effect.provide(chatLayer)),
  );

  it.effect("names what didn't fit the next morning, and what comes up never crowds it out", () =>
    Effect.gen(function* () {
      yield* seed;
      const names = samples(11);
      for (const name of names) yield* job(name);
      for (let n = 0; n < 7; n++) yield* job(`Later ${n}`, "2026-11-08");
      for (let day = 0; day < 4; day++) yield* tickAt(MONDAY + day * DAY);
      const pages = yield* bodies;
      // Each named once, over two mornings. The seven coming up never send a page alone.
      assert.deepStrictEqual(
        pages.map((body) => names.filter((name) => body.includes(name)).length),
        [8, 3],
      );
      assert.deepStrictEqual(
        names.filter((name) => pages.some((body) => body.includes(name))),
        names,
      );
      assert.include(pages[0], "- and 3 more");
      assert.include(pages[1], "- Later 6 (Jobs), due Sun, 8 Nov.");
    }).pipe(Effect.provide(chatLayer)),
  );

  it.effect("what the page only counts gets no reminder that morning, and is named the next", () =>
    Effect.gen(function* () {
      yield* seed;
      for (const name of samples(8)) yield* job(name, "2026-11-01");
      yield* job("Promise 60", "2026-11-02");
      const messages = Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const rows = yield* sql<{ body: string }>`SELECT body FROM avalon_messages
          WHERE author_kind = 'system' ORDER BY rowid`;
        return rows.map((row) => row.body);
      });
      for (const minutes of [0, 15, 30, 45]) {
        yield* tickAt(MONDAY + minutes * MINUTE);
        yield* sweepOrg(orgId, MONDAY + minutes * MINUTE);
      }
      const [page] = yield* messages;
      assert.include(page, "- and 1 more");
      assert.notInclude(page, "Promise 60");
      assert.lengthOf(yield* messages, 1);
      yield* tickAt(MONDAY + DAY);
      yield* sweepOrg(orgId, MONDAY + DAY);
      assert.deepStrictEqual((yield* messages).slice(1), [
        "Needs you:\n- Promise 60 (Jobs), 1 day overdue.",
      ]);
    }).pipe(Effect.provide(chatLayer)),
  );

  it.effect("a morning with nothing untold sends no page, so no push and no unread", () =>
    Effect.gen(function* () {
      yield* seed;
      const id = yield* job("Fennick quote", "2026-11-04");
      const result = yield* tickAt(MONDAY);
      assert.deepStrictEqual(result.pages, []);
      // Decided at its minute: what waits on her later that morning is for the next one.
      yield* job("Maple order");
      yield* tickAt(MONDAY + HOUR);
      assert.lengthOf(yield* bodies, 0);
      // A new day is new to her.
      yield* editJob(orgId, rhea, id, { due: "2026-11-03" });
      yield* tickAt(MONDAY + DAY);
      assert.deepStrictEqual(yield* bodies, [
        "Needs you:\n- Fennick quote (Jobs), due today.\n- Maple order (Jobs), waiting on you.",
      ]);
    }).pipe(Effect.provide(chatLayer)),
  );

  it.effect("a set 09:30 on Tuesday and Thursday goes at 09:30 on Tuesday, never at 08:00", () =>
    Effect.gen(function* () {
      yield* seed;
      yield* job("Fennick quote");
      yield* setPage(zoya, B, { at: "09:30", days: [2, 4], on: true });
      const last: AvalonPulse.Passes = new Map();
      assert.isUndefined(yield* passes(last, MONDAY - 10 * MINUTE, MONDAY + 2 * HOUR));
      const tuesday = MONDAY + DAY;
      assert.strictEqual(
        yield* passes(last, tuesday - 10 * MINUTE, tuesday + 2 * HOUR),
        tuesday + 90 * MINUTE,
      );
      assert.deepStrictEqual(yield* toldDays(zoya), ["2026-11-03"]);
    }).pipe(Effect.provide(chatLayer)),
  );

  it.effect("goes at its minute; a server down then sends it once, late", () =>
    Effect.gen(function* () {
      yield* seed;
      yield* job("Fennick quote");
      // Down from 07:59; back at 08:20 with nothing remembered: it goes then, once.
      assert.isUndefined(yield* passes(new Map(), MONDAY - 10 * MINUTE, MONDAY - MINUTE));
      const back: AvalonPulse.Passes = new Map();
      assert.strictEqual(
        yield* passes(back, MONDAY + 20 * MINUTE, MONDAY + HOUR),
        MONDAY + 20 * MINUTE,
      );
      assert.isUndefined(yield* passes(back, MONDAY + HOUR, MONDAY + 2 * HOUR));
      assert.lengthOf(yield* pagesTo(zoya), 1);
    }).pipe(Effect.provide(chatLayer)),
  );

  it.effect("a server back the next morning never sends yesterday's page", () =>
    Effect.gen(function* () {
      yield* seed;
      yield* job("Fennick quote");
      assert.isUndefined(yield* passes(new Map(), MONDAY - 10 * MINUTE, MONDAY - MINUTE));
      // Down through Monday's minute and its window; back on Tuesday before her minute.
      const tuesday = MONDAY + DAY;
      const back: AvalonPulse.Passes = new Map();
      assert.isUndefined(yield* passes(back, tuesday - 30 * MINUTE, tuesday - MINUTE));
      assert.strictEqual(yield* passes(back, tuesday, tuesday + 10 * MINUTE), tuesday);
      assert.deepStrictEqual(yield* toldDays(zoya), ["2026-11-03"]);
      assert.lengthOf(yield* pagesTo(zoya), 1);
    }).pipe(Effect.provide(chatLayer)),
  );

  it.effect(
    "toggling a teammate's morning page or editing only its time keeps live company and personal day defaults",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        // Toggle off and back on with changed: ["on"] -> must not freeze Mon-Fri or 08:00.
        yield* setPage(zoya, MONDAY, {
          at: "08:00",
          days: [1, 2, 3, 4, 5],
          on: false,
          changed: ["on"],
        });
        yield* setPage(zoya, MONDAY, {
          at: "08:00",
          days: [1, 2, 3, 4, 5],
          on: true,
          changed: ["on"],
        });
        // Company changes working week to Sun-Thu (daysOff [5, 6]).
        const baseProfile = yield* newCompanyProfileJson;
        yield* sql`INSERT INTO avalon_company_profile (org_id, profile_json, rev, updated_at, updated_by_kind, updated_by_id)
          VALUES (${orgId}, json_set(${baseProfile}, '$.daysOff', json('[5,6]')), 1, ${MONDAY}, 'person', ${rhea})
          ON CONFLICT (org_id) DO UPDATE SET profile_json = excluded.profile_json, rev = rev + 1`;
        const afterCompany = (yield* pageOf(zoya)).briefs[0]!;
        assert.deepStrictEqual(afterCompany.days, [0, 1, 2, 3, 4]);
        // Personal working hours also stay live after a toggle-only save.
        yield* sql`UPDATE avalon_people SET work_hours_json = ${JSON.stringify({
          days: [1, 2, 3],
          start: "09:00",
          end: "17:00",
        })} WHERE org_id = ${orgId} AND person_id = ${zoya}`;
        const afterHours = (yield* pageOf(zoya)).briefs[0]!;
        assert.strictEqual(afterHours.at, "09:00");
        assert.deepStrictEqual(afterHours.days, [1, 2, 3]);
        // Time-only edit keeps live working days and delivers at that explicit minute even before work hours start.
        yield* setPage(zoya, MONDAY, {
          at: "07:30",
          days: [1, 2, 3],
          on: true,
          changed: ["at"],
        });
        yield* sql`UPDATE avalon_people SET work_hours_json = ${JSON.stringify({
          days: [1, 3, 4],
          start: "09:00",
          end: "17:00",
        })} WHERE org_id = ${orgId} AND person_id = ${zoya}`;
        const afterTime = (yield* pageOf(zoya)).briefs[0]!;
        assert.strictEqual(afterTime.at, "07:30");
        assert.deepStrictEqual(afterTime.days, [1, 3, 4]);
        yield* job("Fennick quote");
        const wednesday = MONDAY + 2 * DAY;
        assert.strictEqual(
          yield* passes(new Map(), wednesday - 40 * MINUTE, wednesday - 20 * MINUTE),
          wednesday - 30 * MINUTE,
        );
      }).pipe(Effect.provide(chatLayer)),
  );
});

describe("a teammate who isn't reading", () => {
  /** One day at 08:00, as the scheduler runs it: the pulse, then the reminders. */
  const day = (offset: number) =>
    tickAt(MONDAY + offset * DAY).pipe(
      Effect.andThen(sweepOrg(orgId, MONDAY + offset * DAY)),
      Effect.andThen(tickAt(MONDAY + offset * DAY + HOUR)),
    );
  /** How many things went to Zoya in all: pages and reminders. */
  const sentToZoya = Effect.gen(function* () {
    const bell = (yield* allTold).filter((line) => line.startsWith(`${zoya}:`));
    return bell.length + (yield* bodies).length;
  });

  it.effect(
    "gets two reminders, then whoever gave them the work is told once, until they read again",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        const store = yield* spaceStore();
        yield* store.setRoles(orgId, { space: "jobs", person: arjun, roles: ["lead"], by: rhea });
        yield* store.setRoles(orgId, { space: "jobs", person: dev, roles: ["asker"], by: rhea });
        const tiles = yield* addJob(orgId, arjun, {
          what: "Call the tile shop",
          holder: zoya,
          due: "2026-11-03",
        });
        yield* addJob(orgId, arjun, { what: "Send the swatches", holder: zoya, due: "2026-11-03" });
        // Dev may not give it to anyone, so an owner hears of it.
        yield* addJob(orgId, dev, { what: "Book the van", holder: zoya, due: "2026-11-03" });
        yield* day(0);
        yield* day(1);
        const sent = yield* sentToZoya;
        for (const person of [arjun, dev, rhea]) assert.lengthOf(yield* pagesTo(person), 0, person);

        yield* day(2);
        assert.strictEqual(yield* sentToZoya, sent);
        assert.deepStrictEqual(yield* pagesTo(arjun), [
          {
            body: [
              "Zoya hasn't read the last two reminders about these, so Avalon Flow stopped sending them:",
              "",
              "- Call the tile shop (Jobs) is past due (was due 3 Nov).",
              "- Send the swatches (Jobs) is past due (was due 3 Nov).",
              "",
              "Open one to give it to someone else, set a new date or drop it, or say here what you want done. Their dates stay as they are, and reminders start again once Zoya is back.",
            ].join("\n"),
          },
        ]);
        assert.lengthOf(yield* pagesTo(dev), 0);
        const [toRhea, ...more] = yield* pagesTo(rhea);
        assert.lengthOf(more, 0);
        assert.include(toRhea!.body, "Book the van");
        assert.notInclude(toRhea!.body, "tile shop");

        // Days go by: nothing more to Zoya, nothing said twice, and the job is as it was.
        for (const offset of [3, 4, 7, 8]) yield* day(offset);
        assert.strictEqual(yield* sentToZoya, sent);
        assert.lengthOf(yield* pagesTo(arjun), 1);
        assert.lengthOf(yield* pagesTo(rhea), 1);
        const job = yield* store.record(orgId, { id: rhea, owner: true, roles: [] }, tiles);
        assert.deepInclude(job!.cells, { due: "2026-11-03", holder: zoya });

        // A new date is a new thing to remind Zoya of.
        yield* editJob(orgId, arjun, tiles, { due: "2026-11-12" });
        yield* day(9);
        assert.strictEqual(yield* sentToZoya, sent + 1);

        yield* readsAll(zoya);
        yield* day(10);
        assert.include((yield* bodies).at(-1)!, "Send the swatches");
        assert.lengthOf(yield* sql`SELECT 1 FROM avalon_waiting`, 0);
      }).pipe(Effect.provide(chatLayer)),
  );

  it.effect("isn't taken for quiet over a weekend or leave, nor once they answer", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      const at = MONDAY + 14 * DAY;
      const told = Effect.fnUntraced(function* (days: ReadonlyArray<number>) {
        yield* sql`DELETE FROM avalon_bell`;
        for (const offset of days) {
          yield* TestClock.setTime(MONDAY + offset * DAY);
          yield* tell({
            orgId,
            personId: zoya,
            news: [
              {
                id: `wait:space_wait:jobs:jobs:1:waits:soon=2026-11-1${offset}`,
                about: "jobs:1:waits",
                title: "Tiles",
                line: "Due",
                records: ["jobs:1"],
                wait: "waits",
              },
            ],
          });
        }
        yield* sql`UPDATE avalon_bell SET news_id = seq || ':soon=2026-11-10'`;
        return (yield* stoppedFor(orgId, zoya, at))("jobs:1", "2026-11-10") !== undefined;
      });
      assert.isTrue(yield* told([3, 4]));
      // Two on one day are one; Saturday and Sunday are none.
      assert.isFalse(yield* told([3, 3.1]));
      assert.isFalse(yield* told([4, 5, 6]));
      yield* sql`UPDATE avalon_people SET away_from = '2026-11-06', away_until = '2026-11-20'
        WHERE person_id = ${zoya}`;
      assert.isFalse(yield* told([3, 4]));
      yield* sql`UPDATE avalon_people SET away_from = NULL, away_until = NULL`;
      assert.isTrue(yield* told([3, 4]));
      // Answering from a notification opens nothing, and still counts as being there.
      yield* TestClock.setTime(MONDAY + 5 * DAY);
      const chat = yield* AvalonChatService;
      const { chatId } = yield* chat.createDirect(
        { _tag: "person", orgId, personId: zoya },
        { orgId, agentId: chief },
      );
      yield* chat.send(
        { _tag: "person", orgId, personId: zoya },
        { chatId, clientMessageId: "from-a-notification", body: "On it" },
      );
      assert.isUndefined((yield* stoppedFor(orgId, zoya, at))("jobs:1", "2026-11-10"));
    }).pipe(Effect.provide(chatLayer)),
  );
});
