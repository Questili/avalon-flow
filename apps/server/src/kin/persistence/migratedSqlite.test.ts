// @effect-diagnostics nodeBuiltinImport:off -- tests create temporary migration directories to verify fingerprint invalidation.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import {
  computeMigrationFingerprint,
  getMigratedSqliteTemplateBytes,
  makeMigratedSqliteLayer,
} from "./migratedSqlite.testkit.ts";

const sharedMemory = makeMigratedSqliteLayer();
const sharedFile = makeMigratedSqliteLayer({ storage: "file" });

describe("migratedSqlite.testkit", () => {
  it.effect("isolates writes across tests sharing one layer: writer case", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      assert.deepStrictEqual(yield* sql`SELECT org_id FROM kin_orgs`, []);
      yield* sql`INSERT INTO kin_orgs (org_id, name, created_at)
        VALUES ('isolation-sentinel', 'Sentinel Org', '2026-11-01T00:00:00.000Z')`;
      assert.deepStrictEqual(yield* sql`SELECT org_id FROM kin_orgs`, [
        { org_id: "isolation-sentinel" },
      ]);
    }).pipe(Effect.provide(sharedMemory)),
  );

  it.effect("isolates writes across tests sharing one layer: reader case sees empty tables", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      // Fails immediately if the previous test's database was shared rather than copied.
      assert.deepStrictEqual(yield* sql`SELECT org_id FROM kin_orgs`, []);
      const [fk] = yield* sql<{ foreign_keys: number }>`PRAGMA foreign_keys`;
      assert.strictEqual(fk?.foreign_keys, 1);
      assert.lengthOf(yield* sql`SELECT 1 FROM sqlite_schema WHERE name = 'sqlite_stat1'`, 0);
    }).pipe(Effect.provide(sharedMemory)),
  );

  it.effect("isolates concurrent builds and never mutates the cached template bytes", () =>
    Effect.gen(function* () {
      const before = Buffer.from(yield* getMigratedSqliteTemplateBytes());
      yield* Effect.all(
        [
          Effect.gen(function* () {
            const sql = yield* SqlClient.SqlClient;
            yield* sql`INSERT INTO kin_orgs (org_id, name, created_at)
              VALUES ('branch-a', 'Branch A', '2026-11-01T00:00:00.000Z')`;
            assert.deepStrictEqual(yield* sql`SELECT org_id FROM kin_orgs`, [
              { org_id: "branch-a" },
            ]);
          }).pipe(Effect.provide(sharedMemory)),
          Effect.gen(function* () {
            const sql = yield* SqlClient.SqlClient;
            yield* sql`INSERT INTO kin_orgs (org_id, name, created_at)
              VALUES ('branch-b', 'Branch B', '2026-11-01T00:00:00.000Z')`;
            assert.deepStrictEqual(yield* sql`SELECT org_id FROM kin_orgs`, [
              { org_id: "branch-b" },
            ]);
          }).pipe(Effect.provide(sharedMemory)),
        ],
        { concurrency: "unbounded" },
      );
      const after = Buffer.from(yield* getMigratedSqliteTemplateBytes());
      assert.strictEqual(Buffer.compare(before, after), 0);
    }),
  );

  it.effect("file storage mode exposes an isolated on-disk database per build", () =>
    Effect.gen(function* () {
      const firstPath = yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const [db] = yield* sql<{ file: string }>`PRAGMA database_list`;
        yield* sql`INSERT INTO kin_orgs (org_id, name, created_at)
          VALUES ('file-sentinel', 'File Org', '2026-11-01T00:00:00.000Z')`;
        return db!.file;
      }).pipe(Effect.provide(sharedFile));

      const second = yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const [db] = yield* sql<{ file: string }>`PRAGMA database_list`;
        const rows = yield* sql`SELECT org_id FROM kin_orgs`;
        return { file: db!.file, rows };
      }).pipe(Effect.provide(sharedFile));

      assert.isTrue(firstPath.length > 0);
      assert.isTrue(second.file.length > 0);
      assert.notStrictEqual(firstPath, second.file);
      assert.deepStrictEqual(second.rows, []);
    }),
  );

  it.effect(
    "rebuilds the template when the migration key changes and reuses it when unchanged",
    () =>
      Effect.gen(function* () {
        const dir = yield* Effect.acquireRelease(
          Effect.sync(() => NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "kin-mig-fp-"))),
          (path) => Effect.sync(() => NodeFS.rmSync(path, { recursive: true, force: true })),
        );
        const migFile = NodePath.join(dir, "K001_Sample.ts");
        NodeFS.writeFileSync(migFile, "export default 'CREATE TABLE sample (id TEXT)';\n");
        const firstFp = computeMigrationFingerprint([dir], [[1, "Sample"]]);
        const sameFp = computeMigrationFingerprint([dir], [[1, "Sample"]]);
        assert.strictEqual(firstFp, sameFp);

        // Editing a migration file body invalidates the fingerprint.
        NodeFS.writeFileSync(
          migFile,
          "export default 'CREATE TABLE sample (id TEXT, note TEXT)';\n",
        );
        const editedFp = computeMigrationFingerprint([dir], [[1, "Sample"]]);
        assert.notStrictEqual(firstFp, editedFp);

        // Adding a migration entry invalidates the fingerprint.
        const addedFp = computeMigrationFingerprint(
          [dir],
          [
            [1, "Sample"],
            [2, "Extra"],
          ],
        );
        assert.notStrictEqual(editedFp, addedFp);

        // Cache reuses for the same key and rebuilds for a new key.
        const baseBytes = yield* getMigratedSqliteTemplateBytes();
        let builds = 0;
        const build = () =>
          Effect.sync(() => {
            builds += 1;
            return new Uint8Array(baseBytes);
          });
        const layerV1 = makeMigratedSqliteLayer({
          templateKey: `test-fp-${firstFp}`,
          buildTemplate: build,
        });
        const layerV2 = makeMigratedSqliteLayer({
          templateKey: `test-fp-${editedFp}`,
          buildTemplate: build,
        });
        yield* Effect.void.pipe(Effect.provide(layerV1));
        yield* Effect.void.pipe(Effect.provide(layerV1));
        assert.strictEqual(builds, 1);
        yield* Effect.void.pipe(Effect.provide(layerV2));
        assert.strictEqual(builds, 2);
      }).pipe(Effect.scoped),
  );
});
