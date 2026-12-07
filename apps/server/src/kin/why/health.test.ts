import { assert, it } from "@effect/vitest";
import { KinOrgId, KinWhyId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import { kinMigrations } from "../persistence/KinMigrations.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import { withWorkLimitsForTest } from "../agentWorkLimits.testkit.ts";
import * as KinWhy from "./KinWhy.ts";
import { whyHealthState } from "./healthState.ts";

const database = makeMigratedSqliteLayer();
const orgId = KinOrgId.make("company");
const now = Date.parse("2026-11-20T09:00:00.000Z");

it.effect(
  "reports current host failures and the next rolling release without reading raw details",
  () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(now);
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO kin_orgs VALUES (${orgId}, 'Test company', '2026-11-07T00:00:00.000Z'),
      ('other', 'Other company', '2026-11-07T00:00:00.000Z')`;
      yield* sql`INSERT INTO kin_people (person_id, org_id, handle, display_name, created_at, access, time_zone)
      VALUES ('pat', ${orgId}, 'pat', 'Pat', '2026-11-07T00:00:00.000Z', 'member', 'Asia/Kolkata'),
      ('cam', ${orgId}, 'cam', 'Cam', '2026-11-07T00:00:00.000Z', 'owner', 'UTC')`;
      yield* sql`INSERT INTO kin_scheduled_admissions (org_id, fire_id, person_id, day)
      VALUES (${orgId}, 'admitted', 'pat', '2026-11-20'),
      (${orgId}, 'previous-day', 'pat', '2026-11-19'),
      ('other', 'other-company', 'pat', '2026-11-20')`;
      yield* sql`INSERT INTO kin_memory_shared_writes (org_id, wakeup_id, item_id, person_id, bytes, written_at)
      VALUES (${orgId}, 'example', 'example', 'pat', 42, ${now - 1000})`;
      yield* sql`INSERT INTO kin_troubles (trouble_id, org_id, cause, opened_at, detail)
      VALUES ('space-one', ${orgId}, 'space', ${now - 1000}, 'Private invented trouble details'),
      ('elsewhere', 'other', 'space', ${now}, 'Not our trouble')`;
      const probe = whyHealthState(sql);
      probe.memory = new Set([orgId]);
      probe.guard = "unavailable";
      probe.handlerErrors.set(orgId, 3);
      const diagnostics = yield* KinWhy.KinWhy.pipe(Effect.provide(KinWhy.layer));
      const { entries } = yield* diagnostics.health({ orgId });
      assert.include(
        entries.find((one) => one.kind === "shared_memory_writes"),
        { used: 1, limit: 20, personName: "Pat" },
      );
      assert.include(
        entries.find((one) => one.kind === "shared_memory_bytes"),
        { used: 42, limit: 20_000 },
      );
      const scheduled = entries.filter((one) => one.kind === "scheduled_runs");
      assert.lengthOf(scheduled, 2);
      const [owner, member] = scheduled;
      assert.include(owner, { id: KinWhyId.make("cam"), used: 0, limit: 60 });
      assert.include(member, { id: KinWhyId.make("pat"), used: 1, limit: 20 });
      assert.strictEqual(
        member?.resetsAt ? DateTime.formatIso(member.resetsAt) : null,
        "2026-11-20T18:30:00.000Z",
      );
      assert.include(
        entries.find((one) => one.kind === "host_trouble"),
        { code: "space", id: KinWhyId.make("space-one") },
      );
      assert.include(
        entries.find((one) => one.kind === "migration"),
        { used: Math.max(...kinMigrations.map(([id]) => id)), code: "migration_applied" },
      );
      assert.include(
        entries.find((one) => one.kind === "github_guard"),
        { code: "guard_unavailable" },
      );
      assert.include(
        entries.find((one) => one.kind === "memory_repository"),
        { code: "memory_configured" },
      );
      assert.include(
        entries.find((one) => one.kind === "background_errors"),
        { used: 3 },
      );
      assert.notInclude(JSON.stringify(entries), "Private invented trouble details");
      assert.isFalse(entries.some((one) => one.id === "elsewhere"));
      // While the host switches limits off, each allowance shows its count and no limit.
      const off = yield* diagnostics.health({ orgId }).pipe(withWorkLimitsForTest(false));
      for (const kind of ["shared_memory_writes", "shared_memory_bytes", "scheduled_runs"])
        for (const one of off.entries.filter((entry) => entry.kind === kind))
          assert.include(one, { code: "allowance", limit: null });
      assert.include(
        off.entries.find((one) => one.kind === "scheduled_runs" && one.id === "pat"),
        { used: 1 },
      );
    }).pipe(withWorkLimitsForTest(true), Effect.provide(database)),
);
