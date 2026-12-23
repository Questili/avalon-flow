import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { makeMigratedSqliteLayer } from "./migratedSqlite.testkit.ts";
import UnifiedStorage from "./migrations/K294_UnifiedStorage.ts";

const SHA = "a".repeat(64);
const TABLES = [
  "avalon_blob_refs",
  "avalon_memory_chunks",
  "avalon_memory_slot_versions",
  "avalon_memory_slots",
];

it.effect("K294 makes the storage tables, and running it again keeps what they hold", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const tables = sql<{ name: string }>`SELECT name FROM sqlite_master
      WHERE type = 'table' AND name IN ${sql.in(TABLES)} ORDER BY name`;
    assert.deepStrictEqual(
      (yield* tables).map((row) => row.name),
      TABLES,
    );

    yield* sql`INSERT INTO avalon_orgs (org_id, name, created_at)
      VALUES ('org-k294', 'Larkspur Studio', '2027-01-15T00:00:00.000Z')`;
    yield* sql`INSERT INTO avalon_blob_refs (org_id, ref_kind, ref_key, sha256, scope_id, bytes, made_at)
      VALUES ('org-k294', 'file', 'F-1', ${SHA}, 'company', 3, 1)`;
    yield* sql`INSERT INTO avalon_memory_slots (org_id, scope_id, path, sha256, bytes, updated_at)
      VALUES ('org-k294', 'company', 'MEMORY.md', ${SHA}, 3, 1)`;

    yield* UnifiedStorage;
    yield* UnifiedStorage;

    assert.lengthOf(yield* sql`SELECT 1 FROM avalon_blob_refs WHERE org_id = 'org-k294'`, 1);
    assert.lengthOf(yield* sql`SELECT 1 FROM avalon_memory_slots WHERE org_id = 'org-k294'`, 1);
    // A hash that isn't one, and a kind of reference it doesn't know, are refused.
    const bad = yield* Effect.exit(
      sql`INSERT INTO avalon_blob_refs (org_id, ref_kind, ref_key, sha256, bytes, made_at)
        VALUES ('org-k294', 'file', 'F-2', 'short', 1, 1)`,
    );
    assert.isTrue(bad._tag === "Failure");
    const kind = yield* Effect.exit(
      sql`INSERT INTO avalon_blob_refs (org_id, ref_kind, ref_key, sha256, bytes, made_at)
        VALUES ('org-k294', 'thread', 'F-2', ${SHA}, 1, 1)`,
    );
    assert.isTrue(kind._tag === "Failure");
  }).pipe(Effect.provide(makeMigratedSqliteLayer())),
);
