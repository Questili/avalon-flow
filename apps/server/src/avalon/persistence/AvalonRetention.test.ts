import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import { makeMigratedSqliteLayer } from "./migratedSqlite.testkit.ts";
import * as AvalonPersistence from "./AvalonPersistence.ts";
import * as AvalonRetention from "./AvalonRetention.ts";

const layer = Layer.provideMerge(AvalonPersistence.layer, makeMigratedSqliteLayer());
const timestamp = "2026-11-07T00:00:00.000Z";
const DAY = 24 * 60 * 60 * 1000;
const now = Date.parse("2026-11-20T09:00:00.000Z");

it.layer(layer)("Avalon retention", (it) => {
  it.effect("drops tool-call receipts of long-ended wake-ups and keeps every one still read", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO avalon_orgs VALUES ('ambermill', 'Ambermill', ${timestamp})`;
      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at) VALUES ('rhea', 'ambermill', 'rhea', 'Rhea', ${timestamp})`;
      yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at) VALUES ('chief', 'ambermill', 'Chief of staff', 'lead', 'rhea', ${timestamp})`;
      yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, direct_key, last_seq, created_at) VALUES ('rhea-chief', 'ambermill', 'direct', 'rhea-chief', 0, ${timestamp})`;
      yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level_since, models_json, worker_projects_json, owner_chat_id) VALUES ('chief', 'ambermill', 'Chief of staff', 0, '{}', '[]', 'rhea-chief')`;
      const wakeups = [
        // Started long ago and still running: its receipts are its retries' dedupe keys.
        { id: "running", status: "running", endedAt: null },
        { id: "recent", status: "completed", endedAt: now - 10 * DAY },
        { id: "edge", status: "failed", endedAt: now - 90 * DAY },
        { id: "old", status: "completed", endedAt: now - 91 * DAY },
        { id: "old-released", status: "released", endedAt: now - 200 * DAY },
      ];
      for (const wake of wakeups) {
        yield* sql`INSERT INTO avalon_wakeups (org_id, wakeup_id, agent_id, model, started_at, ended_at, status, event_ids) VALUES ('ambermill', ${wake.id}, 'chief', 'fixture', ${now - 300 * DAY}, ${wake.endedAt}, ${wake.status}, '[]')`;
        for (const key of ["item:def-1", "end"])
          yield* sql`INSERT INTO avalon_lead_tool_calls (org_id, wakeup_id, call_key, request_hash) VALUES ('ambermill', ${wake.id}, ${key}, 'hash')`;
      }
      // Held bank alert mail keeps 30 days; every other alert row stays.
      for (const [id, outcome, days] of [
        ["held-old", "held", 31],
        ["held-recent", "held", 29],
        ["unparsed-old", "unparsed", 31],
        ["sender-old", "sender", 31],
        ["recorded-old", "recorded", 31],
      ] as const)
        yield* sql`INSERT INTO avalon_bank_alerts (org_id, alert_id, connection_id, thread_id, sent_at,
          outcome, seen_at) VALUES ('ambermill', ${id}, 'inbox', ${id}, ${now - days * DAY},
          ${outcome}, ${now - days * DAY})`;
      for (const days of [8, 7, 6])
        yield* sql`INSERT INTO avalon_gate_hits (at, rule, attempted, place, org_id)
          VALUES (${now - days * DAY}, 'role', 'avalon.example', 'member', 'ambermill')`;
      for (const days of [8, 7, 6])
        yield* sql`INSERT INTO avalon_push_outcomes (at, org_id, person_id, platform, outcome, reason)
          VALUES (${now - days * DAY}, 'ambermill', 'rhea', 'ios', 'suppressed', 'watching_chat')`;
      // A Space's answers to taps and agents go after 90 days; what may be read or come again stays.
      yield* sql`INSERT INTO avalon_engine_companies (org_id) VALUES ('ambermill')`;
      for (const [source, days] of [
        ["rpc", 91],
        ["turn", 91],
        ["key", 91],
        ["undo", 91],
        ["rpc", 89],
        ["import", 400],
        ["feed", 400],
        ["card", 400],
      ] as const)
        yield* sql`INSERT INTO avalon_engine_requests (org_id, request_id, asked, seq, wrote, at)
          VALUES ('ambermill', ${`["${source}","rhea","${days}"]`}, 'hash', 1, '[]',
            ${now - days * DAY})`;
      yield* TestClock.setTime(now);
      yield* AvalonRetention.prune();
      assert.deepStrictEqual(
        (yield* sql<{ id: string }>`SELECT request_id AS id FROM avalon_engine_requests
          ORDER BY request_id`).map((row) => row.id),
        [
          '["card","rhea","400"]',
          '["feed","rhea","400"]',
          '["import","rhea","400"]',
          '["rpc","rhea","89"]',
        ],
      );
      assert.deepStrictEqual(yield* sql`SELECT at FROM avalon_gate_hits ORDER BY at`, [
        { at: now - 7 * DAY },
        { at: now - 6 * DAY },
      ]);
      assert.deepStrictEqual(
        (yield* sql<{
          id: string;
        }>`SELECT alert_id AS id FROM avalon_bank_alerts ORDER BY alert_id`).map((row) => row.id),
        ["held-recent", "recorded-old", "sender-old", "unparsed-old"],
      );
      assert.deepStrictEqual(yield* sql`SELECT at FROM avalon_push_outcomes ORDER BY at`, [
        { at: now - 7 * DAY },
        { at: now - 6 * DAY },
      ]);
      const kept = yield* sql<{ wakeupId: string; n: number }>`SELECT wakeup_id AS "wakeupId",
          COUNT(*) AS n FROM avalon_lead_tool_calls WHERE org_id = 'ambermill'
        GROUP BY wakeup_id ORDER BY wakeup_id`;
      assert.deepStrictEqual(kept, [
        { wakeupId: "edge", n: 2 },
        { wakeupId: "recent", n: 2 },
        { wakeupId: "running", n: 2 },
      ]);
      const wakeupRows = yield* sql`SELECT 1 FROM avalon_wakeups WHERE org_id = 'ambermill'`;
      assert.strictEqual(wakeupRows.length, wakeups.length);
    }),
  );
});
