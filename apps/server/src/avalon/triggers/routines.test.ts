import { assert, it } from "@effect/vitest";
import { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import { AvalonTriggerId, type AvalonTriggerSettings } from "@t3tools/contracts/avalonTriggers";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import * as OwnerTimeZone from "./ownerTimeZone.ts";
import * as Routines from "./routines.ts";
import * as TriggerStore from "./AvalonTriggerStore.ts";
import { fixture, seed, orgId as orgA, otherOrg } from "./routines.testkit.ts";

const settings: AvalonTriggerSettings = {
  orgId: AvalonOrgId.make("a"),
  timeZone: "Asia/Kolkata",
  morningBrief: "08:30",
  eveningSummary: "18:30",
  dream: "03:00",
  ownerCheck: "09:00",
  ownerCheckWeekday: 1,
  fullRebuildWeekday: 0,
  quietHours: { from: "21:00", to: "08:00" },
};
it.effect("Stop pauses what is left of the routines and expires their queued runs", () =>
  Effect.gen(function* () {
    yield* seed();
    const routines = yield* Routines.AvalonRoutines;
    const sql = yield* SqlClient.SqlClient;
    assert.isTrue(yield* routines.isEnabled(orgA, "morning_brief"));
    yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json, received_at,
        queued_at) VALUES ('routine-a', ${orgA}, 'lead-a', 'routine', 'P2', '{}', 0, 0)`;
    yield* routines.pauseAll(orgA);
    assert.isFalse(yield* routines.isEnabled(orgA, "morning_brief"));
    assert.isTrue(yield* routines.isEnabled(otherOrg, "morning_brief"));
    assert.deepEqual(
      yield* sql`SELECT state FROM avalon_events WHERE org_id = ${orgA} ORDER BY event_id`,
      [{ state: "expired" }],
    );
    yield* routines.resumeAll(orgA);
    assert.isTrue(yield* routines.isEnabled(orgA, "morning_brief"));
  }).pipe(Effect.provide(fixture())),
);

it.effect("the owner's time zone reschedules the company's triggers; only he sets it", () =>
  Effect.gen(function* () {
    yield* seed();
    const routines = yield* Routines.AvalonRoutines;
    const store = yield* TriggerStore.AvalonTriggerStore;
    const sql = yield* SqlClient.SqlClient;
    // Unset, the host's zone would stand in; the defaults here are read in UTC.
    yield* sql`INSERT INTO avalon_trigger_settings (org_id, time_zone, morning_brief, evening_summary,
      dream, full_rebuild_weekday, owner_check_weekday, owner_check, quiet_hours_json)
    VALUES (${orgA}, 'UTC', '08:30', '18:30', '03:00', 0, 1, '09:00',
      '{"from":"21:00","to":"08:00"}')`;
    const zones = yield* OwnerTimeZone.AvalonOwnerTimeZone;
    yield* zones.attach(routines);
    yield* TestClock.setTime(Date.parse("2026-11-09T00:00:00.000Z"));
    const dream = AvalonTriggerId.make("routine:dream");
    yield* store.put({
      id: dream,
      orgId: orgA,
      subject: { type: "routine", routine: "dream" },
      schedule: { type: "fixed_time", timeOfDay: "03:00" },
      timeZone: "UTC",
      enabled: true,
      nextRunAt: "2026-11-09T03:00:00.000Z",
      createdAt: "2026-11-09T00:00:00.000Z",
      updatedAt: "2026-11-09T00:00:00.000Z",
    });
    const owner = [
      { _tag: "person", orgId: orgA, personId: AvalonPersonId.make("owner-a") },
    ] as const;
    const memberId = AvalonPersonId.make("member-a");
    yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at) VALUES (${memberId}, ${orgA}, 'member', 'Member', '2026-11-07T00:00:00.000Z')`;
    const member = [{ _tag: "person", orgId: orgA, personId: memberId }] as const;
    const zone = { orgId: orgA, timeZone: "Asia/Kolkata" };
    const input = { ...zone, chosen: true as const };

    assert.deepEqual(yield* zones.get(owner, input), { orgId: orgA, timeZone: "UTC" });
    assert.include(yield* zones.set(member, input).pipe(Effect.flip), { reason: "not_allowed" });
    assert.deepEqual(yield* zones.get(member, input), { orgId: orgA, timeZone: "UTC" });
    assert.include(
      yield* zones.set(owner, { ...input, timeZone: "Mars/Olympus" }).pipe(Effect.flip),
      { reason: "invalid_state" },
    );
    assert.equal((yield* store.get(orgA, dream))?.timeZone, "UTC");

    assert.deepEqual(yield* zones.set(owner, input), zone);
    assert.deepEqual(yield* zones.get(owner, input), zone);
    // 03:00 in Kolkata: today's slot has passed there.
    assert.equal((yield* store.get(orgA, dream))?.nextRunAt, "2026-11-09T21:30:00.000Z");
    const [row] = yield* sql<{
      morning_brief: string;
      quiet_hours_json: string;
    }>`SELECT morning_brief, quiet_hours_json FROM avalon_trigger_settings WHERE org_id = ${orgA}`;
    assert.deepEqual(row, {
      morning_brief: "08:30",
      quiet_hours_json: '{"from":"21:00","to":"08:00"}',
    });
  }).pipe(Effect.provide(OwnerTimeZone.layer.pipe(Layer.provideMerge(fixture())))),
);

it.effect(
  "a device's own report never moves a company that has a zone; a person's choice does",
  () =>
    Effect.gen(function* () {
      yield* seed();
      const zones = yield* OwnerTimeZone.AvalonOwnerTimeZone;
      yield* zones.attach(yield* Routines.AvalonRoutines);
      const owner = [
        { _tag: "person", orgId: orgA, personId: AvalonPersonId.make("owner-a") },
      ] as const;
      const at = (timeZone: string) => ({ orgId: orgA, timeZone });
      // None stored: the first device to open the app gives it.
      assert.deepEqual(yield* zones.set(owner, at("America/New_York")), at("America/New_York"));
      // The owner lands in London, or another owner opens the app in India.
      for (const zone of ["Europe/London", "Asia/Kolkata"])
        assert.deepEqual(yield* zones.set(owner, at(zone)), at("America/New_York"));
      assert.deepEqual(
        yield* zones.set(owner, { ...at("America/Chicago"), chosen: true }),
        at("America/Chicago"),
      );
    }).pipe(Effect.provide(OwnerTimeZone.layer.pipe(Layer.provideMerge(fixture())))),
);

it.effect("an invalid saved company zone reads as unset and the owner can replace it", () =>
  Effect.gen(function* () {
    yield* seed();
    const routines = yield* Routines.AvalonRoutines;
    const zones = yield* OwnerTimeZone.AvalonOwnerTimeZone;
    const sql = yield* SqlClient.SqlClient;
    yield* zones.attach(routines);
    const owner = [
      { _tag: "person", orgId: orgA, personId: AvalonPersonId.make("owner-a") },
    ] as const;
    const input = { orgId: orgA, timeZone: "Asia/Kolkata" };
    const unset = yield* zones.get(owner, input);
    yield* sql`INSERT INTO avalon_trigger_settings (org_id, time_zone, morning_brief, evening_summary,
      dream, full_rebuild_weekday, owner_check_weekday, owner_check, quiet_hours_json)
    VALUES (${orgA}, 'Mars/Olympus', '08:30', '18:30', '03:00', 0, 1, '09:00',
      '{"from":"22:00","to":"07:00"}')`;

    const read = yield* zones.get(owner, input).pipe(Effect.result);
    const save = yield* zones.set(owner, input).pipe(Effect.result);
    assert.deepEqual({ read, save }, { read: Result.succeed(unset), save: Result.succeed(input) });
    assert.deepEqual(
      yield* sql`SELECT time_zone, quiet_hours_json FROM avalon_trigger_settings WHERE org_id = ${orgA}`,
      [{ time_zone: "Asia/Kolkata", quiet_hours_json: '{"from":"22:00","to":"07:00"}' }],
    );
  }).pipe(Effect.provide(OwnerTimeZone.layer.pipe(Layer.provideMerge(fixture())))),
);

it.effect("a change to the company's quiet hours updates settings without re-holding posts", () =>
  Effect.gen(function* () {
    yield* seed();
    const routines = yield* Routines.AvalonRoutines;
    const sql = yield* SqlClient.SqlClient;
    yield* TestClock.setTime(Date.parse("2026-11-09T01:00:00.000Z"));
    const night = { ...settings, timeZone: "UTC", quietHours: { from: "22:00", to: "07:00" } };
    yield* routines.configure(night);
    yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at,
      hold_outside_hours) VALUES ('zoya-a', ${orgA}, 'zoya', 'Zoya', '2026-11-07T00:00:00.000Z', 0)`;
    for (const [id, at] of [
      ["quiet", "2026-11-09T07:00:00.000Z"],
      ["own", "2026-11-09T09:00:00.000Z"],
    ] as const)
      yield* sql`INSERT INTO avalon_held_posts (hold_id, org_id, chat_id, person_id, kind, body,
        audience, held_at, deliver_at)
      VALUES (${id}, ${orgA}, ${`chat-${orgA}`}, 'zoya-a', ${id}, 'Invented line', 'chat',
        ${Date.parse("2026-11-09T01:00:00.000Z")}, ${Date.parse(at)})`;
    const held = sql<{ id: string; at: string }>`SELECT hold_id AS id, deliver_at AS at
      FROM avalon_held_posts WHERE org_id = ${orgA} ORDER BY hold_id`;
    yield* routines.configure({ ...night, quietHours: { from: "22:00", to: "05:00" } });
    assert.deepStrictEqual(
      yield* sql<{ hours: string }>`SELECT quiet_hours_json AS hours FROM avalon_trigger_settings
        WHERE org_id = ${orgA}`,
      [{ hours: '{"from":"22:00","to":"05:00"}' }],
    );
    assert.deepStrictEqual(
      (yield* held).map((row) => [row.id, Number(row.at)]),
      [
        ["own", Date.parse("2026-11-09T09:00:00.000Z")],
        ["quiet", Date.parse("2026-11-09T07:00:00.000Z")],
      ],
    );
  }).pipe(Effect.provide(fixture())),
);

it.effect(
  "changing the company time zone releases budget-deferred events and cap-deferred schedule retries without clearing unrelated waits",
  () =>
    Effect.gen(function* () {
      yield* seed();
      const routines = yield* Routines.AvalonRoutines;
      const sql = yield* SqlClient.SqlClient;
      const now = Date.parse("2026-12-28T18:00:00.000Z");
      const oldMidnight = Date.parse("2026-12-29T16:00:00.000Z");
      yield* TestClock.setTime(now);
      yield* routines.configure({ ...settings, timeZone: "Asia/Singapore" });
      yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json,
          received_at, queued_at, state, not_before, budget_deferred)
        VALUES ('ev-budget', ${orgA}, 'lead-a', 'chat.message', 'P0', '{}',
          ${now}, ${now}, 'queued', ${oldMidnight}, 1)`;
      yield* sql`INSERT INTO avalon_scheduled_control (org_id, id, waiting_fire, waiting_until)
        VALUES (${orgA}, 'native:s1', 'fire-cap', ${oldMidnight}),
          (${orgA}, 'native:s2', 'fire-backoff', ${oldMidnight})`;
      yield* sql`INSERT INTO avalon_trigger_inbox (fire_id, org_id, payload_json, received_at, retry_at)
        VALUES ('fire-cap', ${orgA}, '{}', ${now}, ${oldMidnight}),
          ('fire-backoff', ${orgA}, '{}', ${now}, ${oldMidnight + 60_000})`;

      yield* routines.setTimeZone(orgA, "Asia/Dubai");

      const [ev] = yield* sql<{ notBefore: number | null; deferred: number }>`
        SELECT not_before AS "notBefore", budget_deferred AS deferred
        FROM avalon_events WHERE event_id = 'ev-budget'`;
      assert.deepStrictEqual(ev, { notBefore: null, deferred: 0 });
      const inbox = yield* sql<{ fireId: string; retryAt: number | null }>`
        SELECT fire_id AS "fireId", retry_at AS "retryAt" FROM avalon_trigger_inbox
        WHERE org_id = ${orgA} ORDER BY fire_id`;
      assert.deepStrictEqual(inbox, [
        { fireId: "fire-backoff", retryAt: oldMidnight + 60_000 },
        { fireId: "fire-cap", retryAt: null },
      ]);
      // Wait anchor stays intact for scheduledGate to re-evaluate on next drain.
      const [ctrl] = yield* sql<{ fire: string | null; until: number | null }>`
        SELECT waiting_fire AS fire, waiting_until AS until FROM avalon_scheduled_control
        WHERE org_id = ${orgA} AND id = 'native:s1'`;
      assert.deepStrictEqual(ctrl, { fire: "fire-cap", until: oldMidnight });
    }).pipe(Effect.provide(fixture())),
);
