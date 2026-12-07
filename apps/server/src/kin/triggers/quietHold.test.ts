import { assert, it } from "@effect/vitest";
import { KinChatId, KinOrgId, KinPersonId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import * as KinPersistence from "../persistence/KinPersistence.ts";
import { holdIfQuiet, holdLine } from "./quietHold.ts";

it.effect(
  "records a held post once, without writing its contents or recording a post that can go",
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
      assert.isEmpty(yield* hits);
      yield* TestClock.setTime(Date.parse("2026-11-16T23:00:00Z"));
      assert.isTrue(yield* holdIfQuiet({ ...input, kind: "notice" }));
      const first = { rule: "hold.quiet", attempted: "notice", place: "chat", person_id: personId };
      assert.isTrue(yield* holdIfQuiet({ ...input, body: "a second held notice", kind: "notice" }));
      assert.deepStrictEqual(yield* hits, [first]);
      const held = {
        ...input,
        key: "invented-dedupe-key",
        at: Date.parse("2026-11-17T07:00:00Z"),
        quiet: "away",
      } as const;
      yield* holdLine(held);
      yield* holdLine(held);
      assert.deepStrictEqual(yield* hits, [first, { ...first, rule: "hold.away" }]);
      yield* holdLine({ ...input, key: "later", at: held.at, deferred: "scheduled" });
      yield* holdLine({
        ...input,
        key: "check-in",
        at: held.at,
        deferred: "check_in",
        wakeupId: "turn-1",
      });
      assert.deepStrictEqual(
        yield* sql`SELECT rule, attempted, place, person_id, agent_id, wakeup_id,
        org_id FROM kin_gate_hits ORDER BY rowid`,
        [
          ...[first, { ...first, rule: "hold.away" }, { ...first, rule: "hold.scheduled" }].map(
            (row) => ({ ...row, agent_id: null, wakeup_id: null, org_id: orgId }),
          ),
          { ...first, rule: "hold.check_in", agent_id: null, wakeup_id: "turn-1", org_id: orgId },
        ],
      );
      const times =
        yield* sql`SELECT chat_id, detail, release_at FROM kin_gate_hits ORDER BY rowid`;
      assert.deepStrictEqual(
        times,
        ["silent", "silent", "silent", "check_in_notice"].map((detail) => ({
          chat_id: chatId,
          detail,
          release_at: held.at,
        })),
      );
    }).pipe(Effect.provide(Layer.provideMerge(KinPersistence.layer, makeMigratedSqliteLayer()))),
);
