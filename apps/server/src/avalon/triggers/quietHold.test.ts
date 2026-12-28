import { assert, it } from "@effect/vitest";
import { AvalonAgentId, AvalonChatId, AvalonOrgId, AvalonPersonId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import * as AvalonPersistence from "../persistence/AvalonPersistence.ts";
import { DM_NEWS, deliverHeld } from "./heldDelivery.ts";
import { cancelHeld, holdFor, holdLine, personHoldNow } from "./quietHold.ts";

it.effect(
  "never withholds messages during quiet hours, while still recording deferred check-in lines",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const orgId = AvalonOrgId.make("fixture");
      const personId = AvalonPersonId.make("member");
      const chatId = AvalonChatId.make("fixture-chat");
      const body = "fixture notice body";
      yield* sql`INSERT INTO avalon_orgs VALUES (${orgId}, 'Fixture', '1970-01-01')`;
      yield* sql`INSERT INTO avalon_people (org_id, person_id, handle, display_name, time_zone, created_at)
      VALUES (${orgId}, ${personId}, 'member', 'Fixture member', 'UTC', '1970-01-01')`;
      yield* sql`INSERT INTO avalon_chats (org_id, chat_id, kind, last_seq, created_at)
        VALUES (${orgId}, ${chatId}, 'team_group', 0, '1970-01-01')`;
      const input = { orgId, personId, chatId, body, audience: "chat" } as const;
      const hits = sql`SELECT rule, attempted, place, person_id FROM avalon_gate_hits ORDER BY rowid`;
      yield* TestClock.setTime(Date.parse("2026-11-16T12:00:00Z"));
      assert.isUndefined(yield* holdFor({ orgId, personId, chatId }));
      assert.isUndefined(yield* personHoldNow(orgId, personId));
      yield* TestClock.setTime(Date.parse("2026-11-16T23:00:00Z"));
      // Quiet hours mute alerts only; messages post immediately.
      assert.isUndefined(yield* holdFor({ orgId, personId, chatId }));
      // No quiet hours hold until someone sets them.
      assert.isUndefined(yield* personHoldNow(orgId, personId));
      yield* sql`UPDATE avalon_people SET quiet_hours_json = '{"from":"22:00","to":"07:00"}'
        WHERE person_id = ${personId}`;
      assert.strictEqual(yield* personHoldNow(orgId, personId), "quiet");
      assert.isEmpty(yield* hits);
      const heldAt = Date.parse("2026-11-17T07:00:00Z");
      yield* holdLine({ ...input, key: "later", at: heldAt, deferred: "scheduled" });
      yield* holdLine({
        ...input,
        key: "check-in",
        at: heldAt,
        deferred: "check_in",
        wakeupId: "turn-1",
      });
      assert.deepStrictEqual(
        yield* sql`SELECT rule, attempted, place, person_id, agent_id, wakeup_id,
        org_id FROM avalon_gate_hits ORDER BY rowid`,
        [
          {
            rule: "hold.scheduled",
            attempted: "notice",
            place: "chat",
            person_id: personId,
            agent_id: null,
            wakeup_id: null,
            org_id: orgId,
          },
          {
            rule: "hold.check_in",
            attempted: "notice",
            place: "chat",
            person_id: personId,
            agent_id: null,
            wakeup_id: "turn-1",
            org_id: orgId,
          },
        ],
      );
    }).pipe(Effect.provide(Layer.provideMerge(AvalonPersistence.layer, makeMigratedSqliteLayer()))),
);

it.effect(
  "legacy quiet, off-hours, and away rows drain immediately in original order while scheduled and check-in holds stay held",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const orgId = AvalonOrgId.make("fixture");
      const personId = AvalonPersonId.make("member");
      const chatId = AvalonChatId.make("fixture-chat");
      yield* sql`INSERT INTO avalon_orgs VALUES (${orgId}, 'Fixture', '1970-01-01')`;
      yield* sql`INSERT INTO avalon_people (org_id, person_id, handle, display_name, time_zone, created_at)
      VALUES (${orgId}, ${personId}, 'member', 'Fixture member', 'UTC', '1970-01-01')`;
      yield* sql`INSERT INTO avalon_chats (org_id, chat_id, kind, last_seq, created_at)
        VALUES (${orgId}, ${chatId}, 'team_group', 0, '1970-01-01')`;
      const now = Date.parse("2026-11-16T23:00:00Z");
      const nextWeek = Date.parse("2026-11-23T09:00:00Z");
      // Legacy quiet_hours, off_hours, and away rows with future deliver_at (held under the old rule).
      yield* sql`INSERT INTO avalon_held_posts (hold_id, org_id, chat_id, person_id, kind, body,
          audience, held_at, deliver_at, why_code)
        VALUES
          ('legacy-away', ${orgId}, ${chatId}, ${personId}, 'k-away', '1. Away line',
            'chat', ${now - 300_000}, ${nextWeek}, 'away'),
          ('legacy-off', ${orgId}, ${chatId}, ${personId}, 'k-off', '2. Off-hours line',
            'chat', ${now - 200_000}, ${nextWeek}, 'off_hours'),
          ('legacy-quiet', ${orgId}, ${chatId}, ${personId}, 'k-quiet', '3. Quiet-hours line',
            'chat', ${now - 100_000}, ${nextWeek}, 'quiet_hours'),
          ('survivor', ${orgId}, ${chatId}, ${personId}, 'k-group', 'Still due',
            'chat', ${now - 80_000}, ${now}, NULL),
          ('withdrawn', ${orgId}, ${chatId}, ${personId}, 'k-group', 'Withdrawn',
            'chat', ${now - 70_000}, ${now}, NULL),
          ('keep-scheduled', ${orgId}, ${chatId}, ${personId}, 'k-sched', 'Scheduled line',
            'chat', ${now - 50_000}, ${nextWeek}, NULL),
          ('keep-checkin', ${orgId}, ${chatId}, ${personId}, 'k-ci', 'Check-in line',
            'chat', ${now - 40_000}, ${nextWeek}, 'next_check_in')`;
      yield* TestClock.setTime(now);
      const posted: Array<string> = [];
      const chat = {
        notice: (input: { readonly body: string }) =>
          Effect.gen(function* () {
            posted.push(input.body);
            // One member of a later group is withdrawn after the sweep has read both.
            if (posted.length === 1)
              yield* cancelHeld(orgId, ["withdrawn"], { dismissArrival: () => Effect.void }).pipe(
                Effect.provideService(SqlClient.SqlClient, sql),
                Effect.orDie,
              );
            return undefined as never;
          }),
        dismissArrival: () => Effect.void,
      };
      // All three legacy rows release at once in held_at order; scheduled and check-in holds stay.
      assert.strictEqual(yield* deliverHeld(orgId, chat), 3);
      assert.deepStrictEqual(posted, ["1. Away line", "2. Off-hours line", "3. Quiet-hours line"]);
      // The stale group was skipped, but its surviving line is still due exactly once.
      assert.strictEqual(yield* deliverHeld(orgId, chat), 1);
      assert.deepStrictEqual(posted.slice(3), ["Still due"]);
      assert.strictEqual(yield* deliverHeld(orgId, chat), 0);
      assert.deepStrictEqual(
        yield* sql<{ holdId: string }>`SELECT hold_id AS "holdId" FROM avalon_held_posts
          WHERE org_id = ${orgId} AND delivered_at IS NULL ORDER BY held_at`,
        [{ holdId: "keep-scheduled" }, { holdId: "keep-checkin" }],
      );
    }).pipe(Effect.provide(Layer.provideMerge(AvalonPersistence.layer, makeMigratedSqliteLayer()))),
);

it.effect(
  "rolls back the dedupe claim if deliverHeld dies mid-delivery so the next sweep still posts",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const orgId = AvalonOrgId.make("defect-org");
      const personId = AvalonPersonId.make("member");
      const chatId = AvalonChatId.make("defect-chat");
      yield* sql`INSERT INTO avalon_orgs VALUES (${orgId}, 'Defect', '1970-01-01')`;
      yield* sql`INSERT INTO avalon_people (org_id, person_id, handle, display_name, time_zone, created_at)
        VALUES (${orgId}, ${personId}, 'member', 'Member', 'UTC', '1970-01-01')`;
      yield* sql`INSERT INTO avalon_chats (org_id, chat_id, kind, last_seq, created_at)
        VALUES (${orgId}, ${chatId}, 'team_group', 0, '1970-01-01')`;
      const now = Date.parse("2026-11-16T23:00:00Z");
      yield* sql`INSERT INTO avalon_held_posts (hold_id, org_id, chat_id, person_id, kind, body,
          audience, held_at, deliver_at, why_code)
        VALUES ('crash-hold', ${orgId}, ${chatId}, ${personId}, 'k-crash', 'Recovered line',
          'chat', ${now - 60_000}, ${now - 1_000}, NULL)`;
      yield* TestClock.setTime(now);

      const posted: Array<string> = [];
      let failOnce = true;
      const chat = {
        notice: (input: { readonly body: string }) =>
          Effect.suspend(() => {
            if (failOnce) {
              failOnce = false;
              return Effect.die(new Error("simulated crash after claim"));
            }
            posted.push(input.body);
            return Effect.succeed(undefined as never);
          }),
        dismissArrival: () => Effect.void,
      };

      const firstExit = yield* Effect.exit(deliverHeld(orgId, chat));
      assert.strictEqual(firstExit._tag, "Failure");
      // Both delivered_at and the avalon_trigger_fires claim must have rolled back.
      const claims = yield* sql`SELECT fire_id FROM avalon_trigger_fires WHERE org_id = ${orgId}`;
      assert.strictEqual(claims.length, 0);

      // Next sweep posts cleanly.
      assert.strictEqual(yield* deliverHeld(orgId, chat), 1);
      assert.deepStrictEqual(posted, ["Recovered line"]);
    }).pipe(Effect.provide(Layer.provideMerge(AvalonPersistence.layer, makeMigratedSqliteLayer()))),
);

it.effect(
  "holds due agent-authored posts while all agents are stopped, preserves human DMs and system notices, and posts on Resume",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const orgId = AvalonOrgId.make("fixture-stop");
      const personId = AvalonPersonId.make("member");
      const chatId = AvalonChatId.make("fixture-chat");
      const agentId = AvalonAgentId.make("lead");
      const now = Date.parse("2026-11-17T08:00:00Z");
      yield* TestClock.setTime(now);
      yield* sql`INSERT INTO avalon_orgs VALUES (${orgId}, 'Fixture', '1970-01-01')`;
      yield* sql`INSERT INTO avalon_people (org_id, person_id, handle, display_name, time_zone, created_at)
        VALUES (${orgId}, ${personId}, 'member', 'Fixture member', 'UTC', '1970-01-01')`;
      yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
        VALUES (${agentId}, ${orgId}, 'Chief', 'lead', ${personId}, '1970-01-01')`;
      yield* sql`INSERT INTO avalon_chats (org_id, chat_id, kind, last_seq, created_at)
        VALUES (${orgId}, ${chatId}, 'team_group', 0, '1970-01-01')`;
      yield* sql`INSERT INTO avalon_org_state (org_id, paused, paused_at, paused_by)
        VALUES (${orgId}, 1, ${now}, ${personId})`;
      yield* sql`INSERT INTO avalon_held_posts (hold_id, org_id, chat_id, person_id, kind, body,
          audience, agent_id, held_at, deliver_at, why_code)
        VALUES
          ('agent-post', ${orgId}, ${chatId}, ${personId}, 'k-agent', 'Agent morning note',
            'chat', ${agentId}, ${now - 60_000}, ${now}, 'quiet_hours'),
          ('system-notice', ${orgId}, ${chatId}, ${personId}, 'k-system', 'System line',
            'chat', NULL, ${now - 60_000}, ${now}, NULL),
          ('dm-banner', ${orgId}, ${chatId}, ${personId}, ${`${DM_NEWS}1`}, 'DM waiting',
            'chat', NULL, ${now - 60_000}, ${now}, 'quiet_hours')`;

      const posted: Array<string> = [];
      const dmNotified: Array<ReadonlyArray<string>> = [];
      const chat = {
        notice: (input: { readonly body: string }) =>
          Effect.sync(() => {
            posted.push(input.body);
          }),
        dismissArrival: () => Effect.void,
      } as unknown as Parameters<typeof deliverHeld>[1];
      const push = {
        notify: (input: { readonly _tag: string; readonly holdIds?: ReadonlyArray<string> }) =>
          Effect.sync(() => {
            if (input._tag === "dm" && input.holdIds !== undefined) dmNotified.push(input.holdIds);
          }),
      } as unknown as Parameters<typeof deliverHeld>[2];

      assert.strictEqual(yield* deliverHeld(orgId, chat, push), 1);
      assert.deepStrictEqual(posted, ["System line"]);
      assert.deepStrictEqual(dmNotified, [["dm-banner"]]);
      const [heldRow] = yield* sql<{
        deliveredAt: number | null;
      }>`SELECT delivered_at AS "deliveredAt"
        FROM avalon_held_posts WHERE org_id = ${orgId} AND hold_id = 'agent-post'`;
      assert.isNull(heldRow?.deliveredAt);
      const dedupes = yield* sql`SELECT fire_id FROM avalon_trigger_fires
        WHERE org_id = ${orgId} AND fire_id LIKE '%agent-post'`;
      assert.lengthOf(dedupes, 0);

      yield* sql`UPDATE avalon_org_state SET paused = 0, paused_at = NULL, paused_by = NULL
        WHERE org_id = ${orgId}`;
      assert.strictEqual(yield* deliverHeld(orgId, chat, push), 1);
      assert.deepStrictEqual(posted, ["System line", "Agent morning note"]);
    }).pipe(Effect.provide(Layer.provideMerge(AvalonPersistence.layer, makeMigratedSqliteLayer()))),
);
