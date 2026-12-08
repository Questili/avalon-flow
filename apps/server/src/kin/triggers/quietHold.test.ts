import { assert, it } from "@effect/vitest";
import { KinChatId, KinOrgId, KinPersonId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import * as KinPersistence from "../persistence/KinPersistence.ts";
import { deliverHeld } from "./heldDelivery.ts";
import { holdFor, holdIfQuiet, holdLine, personHoldNow } from "./quietHold.ts";

it.effect(
  "never withholds messages during quiet hours, while still recording deferred check-in lines",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const orgId = KinOrgId.make("fixture");
      const personId = KinPersonId.make("member");
      const chatId = KinChatId.make("fixture-chat");
      const body = "fixture notice body";
      yield* sql`INSERT INTO kin_orgs VALUES (${orgId}, 'Fixture', '1970-01-01')`;
      yield* sql`INSERT INTO kin_people (org_id, person_id, handle, display_name, time_zone, created_at)
      VALUES (${orgId}, ${personId}, 'member', 'Fixture member', 'UTC', '1970-01-01')`;
      yield* sql`INSERT INTO kin_chats (org_id, chat_id, kind, last_seq, created_at)
        VALUES (${orgId}, ${chatId}, 'team_group', 0, '1970-01-01')`;
      const input = { orgId, personId, chatId, body, audience: "chat" } as const;
      const hits = sql`SELECT rule, attempted, place, person_id FROM kin_gate_hits ORDER BY rowid`;
      yield* TestClock.setTime(Date.parse("2026-11-16T12:00:00Z"));
      assert.isFalse(yield* holdIfQuiet({ ...input, kind: "notice" }));
      assert.isUndefined(yield* holdFor({ orgId, personId, chatId }));
      assert.isUndefined(yield* personHoldNow(orgId, personId));
      yield* TestClock.setTime(Date.parse("2026-11-16T23:00:00Z"));
      // Quiet hours mute alerts only; messages post immediately.
      assert.isFalse(yield* holdIfQuiet({ ...input, kind: "notice" }));
      assert.isUndefined(yield* holdFor({ orgId, personId, chatId }));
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
        org_id FROM kin_gate_hits ORDER BY rowid`,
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
    }).pipe(Effect.provide(Layer.provideMerge(KinPersistence.layer, makeMigratedSqliteLayer()))),
);

it.effect("pre-existing rows in kin_held_posts are delivered once even during quiet hours", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const orgId = KinOrgId.make("fixture");
    const personId = KinPersonId.make("member");
    const chatId = KinChatId.make("fixture-chat");
    yield* sql`INSERT INTO kin_orgs VALUES (${orgId}, 'Fixture', '1970-01-01')`;
    yield* sql`INSERT INTO kin_people (org_id, person_id, handle, display_name, time_zone, created_at)
      VALUES (${orgId}, ${personId}, 'member', 'Fixture member', 'UTC', '1970-01-01')`;
    yield* sql`INSERT INTO kin_chats (org_id, chat_id, kind, last_seq, created_at)
      VALUES (${orgId}, ${chatId}, 'team_group', 0, '1970-01-01')`;
    const due = Date.parse("2026-11-16T22:30:00Z");
    yield* sql`INSERT INTO kin_held_posts (hold_id, org_id, chat_id, person_id, kind, body,
        audience, held_at, deliver_at, why_code)
      VALUES ('legacy-hold-1', ${orgId}, ${chatId}, ${personId}, 'notice', 'Legacy held line',
        'chat', ${due - 60_000}, ${due}, 'quiet_hours')`;
    // Start up during quiet hours (23:00 UTC) after deliver_at has passed.
    yield* TestClock.setTime(Date.parse("2026-11-16T23:00:00Z"));
    const posted: Array<string> = [];
    const chat = {
      notice: (input: { readonly body: string }) =>
        Effect.sync(() => {
          posted.push(input.body);
          return undefined as never;
        }),
      dismissArrival: () => Effect.void,
    };
    assert.strictEqual(yield* deliverHeld(orgId, chat), 1);
    assert.deepStrictEqual(posted, ["Legacy held line"]);
    // A second pass does not re-deliver.
    assert.strictEqual(yield* deliverHeld(orgId, chat), 0);
    assert.deepStrictEqual(posted, ["Legacy held line"]);
  }).pipe(Effect.provide(Layer.provideMerge(KinPersistence.layer, makeMigratedSqliteLayer()))),
);
