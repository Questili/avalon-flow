// oxlint-disable effecttsgo/node-builtin-import -- tests inspect migration imports and temporary directories to verify cache fingerprint invalidation.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import {
  collectMigrationDependencyFiles,
  computeMigrationFingerprint,
  getMigratedSqliteTemplateBytes,
  isValidSqliteImage,
  makeMigratedSqliteLayer,
} from "./migratedSqlite.testkit.ts";

const sharedMemory = makeMigratedSqliteLayer();
const sharedFile = makeMigratedSqliteLayer({ storage: "file" });

const serverSrcDir = NodePath.resolve(
  NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)),
  "../..",
);
const repoRootDir = NodePath.resolve(serverSrcDir, "../../..");

const listTsFilesRecursive = (dir: string): Array<string> => {
  const out: Array<string> = [];
  for (const entry of NodeFS.readdirSync(dir, { withFileTypes: true })) {
    const full = NodePath.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listTsFilesRecursive(full));
    else if (
      entry.isFile() &&
      entry.name.endsWith(".ts") &&
      !/\.(?:test|spec)\.ts$/.test(entry.name)
    )
      out.push(NodePath.resolve(full));
  }
  return out;
};

describe("migratedSqlite.testkit", () => {
  it.effect("isolates writes across tests sharing one layer: writer case", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      assert.deepStrictEqual(yield* sql`SELECT org_id FROM avalon_orgs`, []);
      yield* sql`INSERT INTO avalon_orgs (org_id, name, created_at)
        VALUES ('isolation-sentinel', 'Sentinel Org', '2026-11-01T00:00:00.000Z')`;
      assert.deepStrictEqual(yield* sql`SELECT org_id FROM avalon_orgs`, [
        { org_id: "isolation-sentinel" },
      ]);
    }).pipe(Effect.provide(sharedMemory)),
  );

  it.effect("isolates writes across tests sharing one layer: reader case sees empty tables", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      // Fails immediately if the previous test's database was shared rather than copied.
      assert.deepStrictEqual(yield* sql`SELECT org_id FROM avalon_orgs`, []);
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
            yield* sql`INSERT INTO avalon_orgs (org_id, name, created_at)
              VALUES ('branch-a', 'Branch A', '2026-11-01T00:00:00.000Z')`;
            assert.deepStrictEqual(yield* sql`SELECT org_id FROM avalon_orgs`, [
              { org_id: "branch-a" },
            ]);
          }).pipe(Effect.provide(sharedMemory)),
          Effect.gen(function* () {
            const sql = yield* SqlClient.SqlClient;
            yield* sql`INSERT INTO avalon_orgs (org_id, name, created_at)
              VALUES ('branch-b', 'Branch B', '2026-11-01T00:00:00.000Z')`;
            assert.deepStrictEqual(yield* sql`SELECT org_id FROM avalon_orgs`, [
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
        yield* sql`INSERT INTO avalon_orgs (org_id, name, created_at)
          VALUES ('file-sentinel', 'File Org', '2026-11-01T00:00:00.000Z')`;
        return db!.file;
      }).pipe(Effect.provide(sharedFile));

      const second = yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const [db] = yield* sql<{ file: string }>`PRAGMA database_list`;
        const rows = yield* sql`SELECT org_id FROM avalon_orgs`;
        return { file: db!.file, rows };
      }).pipe(Effect.provide(sharedFile));

      assert.isTrue(firstPath.length > 0);
      assert.isTrue(second.file.length > 0);
      assert.notStrictEqual(firstPath, second.file);
      assert.deepStrictEqual(second.rows, []);
    }),
  );

  it.effect("rejects truncated or non-SQLite cache images", () =>
    Effect.gen(function* () {
      const valid = yield* getMigratedSqliteTemplateBytes();
      assert.isTrue(isValidSqliteImage(valid));
      assert.isFalse(isValidSqliteImage(valid.subarray(0, valid.byteLength - 1)));
      assert.isFalse(isValidSqliteImage(valid.subarray(0, 64)));
      assert.isFalse(isValidSqliteImage(new Uint8Array(valid.byteLength)));
    }),
  );

  it("covers every migration subfolder file and transitive import in the fingerprint", () => {
    const graph = collectMigrationDependencyFiles();
    assert.deepStrictEqual(graph.unresolved, []);
    const hashed = new Set(graph.files);
    const relativeHashed = new Set(graph.files.map((file) => NodePath.relative(repoRootDir, file)));

    // Guard: every .ts file under both migration folders (including subfolders like OrchestrationV2)
    // and every relative import any of them references must be inside the hashed dependency graph.
    const migrationFiles = [
      ...listTsFilesRecursive(NodePath.join(serverSrcDir, "persistence/Migrations")),
      ...listTsFilesRecursive(NodePath.join(serverSrcDir, "avalon/persistence/migrations")),
    ];
    for (const file of migrationFiles) {
      assert.isTrue(hashed.has(file), `Migration file missing from fingerprint: ${file}`);
      const source = NodeFS.readFileSync(file, "utf8");
      for (const match of source.matchAll(
        /(?:from\s+|import\s*\(\s*|import\s+)["'](\.[^"'\n]+)["']/g,
      )) {
        const spec = match[1]!;
        const base = NodePath.resolve(NodePath.dirname(file), spec);
        const target = [base, `${base}.ts`, NodePath.join(base, "index.ts")].find(
          (candidate) => NodeFS.existsSync(candidate) && NodeFS.statSync(candidate).isFile(),
        );
        assert.isDefined(target, `Could not resolve relative import ${spec} from ${file}`);
        assert.isTrue(
          hashed.has(NodePath.resolve(target!)),
          `Imported file ${target} (from ${file}) is missing from fingerprint`,
        );
      }
    }

    // Spot-check critical subfolder and transitive files that shape the migrated database.
    for (const expected of [
      "apps/server/src/persistence/Sqlite.ts",
      "apps/server/src/persistence/Migrations/OrchestrationV2/Foundation.ts",
      "apps/server/src/orchestration-v2/messageSearchIndex.ts",
      "apps/server/src/avalon/spaceEngine/movein/old/searchIndex.ts",
      "apps/server/src/avalon/people/AvalonAccess.ts",
      "apps/server/src/avalon/scheduled/personal.ts",
      "packages/shared/src/nodeSqliteClient.ts",
    ]) {
      assert.isTrue(
        relativeHashed.has(expected),
        `Expected migration dependency missing from fingerprint: ${expected}`,
      );
    }
  });

  it.effect(
    "rebuilds the cache when a nested migration file or a transitively imported helper changes",
    () =>
      Effect.gen(function* () {
        const dir = yield* Effect.acquireRelease(
          Effect.sync(() => NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "avalon-mig-fp-"))),
          (path) => Effect.sync(() => NodeFS.rmSync(path, { recursive: true, force: true })),
        );
        const migrationsDir = NodePath.join(dir, "Migrations");
        const nestedDir = NodePath.join(migrationsDir, "OrchestrationV2");
        const helperDir = NodePath.join(dir, "shared");
        NodeFS.mkdirSync(nestedDir, { recursive: true });
        NodeFS.mkdirSync(helperDir, { recursive: true });

        const helperFile = NodePath.join(helperDir, "ddlHelper.ts");
        const nestedFile = NodePath.join(nestedDir, "Foundation.ts");
        const topFile = NodePath.join(migrationsDir, "001_Top.ts");
        NodeFS.writeFileSync(helperFile, 'export const DDL = "CREATE TABLE a (id TEXT)";\n');
        NodeFS.writeFileSync(
          nestedFile,
          'import { DDL } from "../../shared/ddlHelper.ts";\nexport const sql = DDL;\n',
        );
        NodeFS.writeFileSync(topFile, 'export { sql } from "./OrchestrationV2/Foundation.ts";\n');

        const firstFp = computeMigrationFingerprint([migrationsDir], [[1, "Top"]]);
        assert.strictEqual(firstFp, computeMigrationFingerprint([migrationsDir], [[1, "Top"]]));

        // Editing a subfolder migration file (like OrchestrationV2/Foundation.ts) invalidates the key.
        NodeFS.writeFileSync(
          nestedFile,
          'import { DDL } from "../../shared/ddlHelper.ts";\nexport const sql = DDL + "; -- v2";\n',
        );
        const nestedEditedFp = computeMigrationFingerprint([migrationsDir], [[1, "Top"]]);
        assert.notStrictEqual(firstFp, nestedEditedFp);

        // Editing a transitively imported helper outside Migrations/ also invalidates the key.
        NodeFS.writeFileSync(
          helperFile,
          'export const DDL = "CREATE TABLE a (id TEXT, extra TEXT)";\n',
        );
        const helperEditedFp = computeMigrationFingerprint([migrationsDir], [[1, "Top"]]);
        assert.notStrictEqual(nestedEditedFp, helperEditedFp);

        // Adding a migration manifest entry also invalidates the key.
        const addedFp = computeMigrationFingerprint(
          [migrationsDir],
          [
            [1, "Top"],
            [2, "Extra"],
          ],
        );
        assert.notStrictEqual(helperEditedFp, addedFp);

        // Cache reuses for the same key and rebuilds whenever the key changes.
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
          templateKey: `test-fp-${nestedEditedFp}`,
          buildTemplate: build,
        });
        const layerV3 = makeMigratedSqliteLayer({
          templateKey: `test-fp-${helperEditedFp}`,
          buildTemplate: build,
        });
        yield* Effect.void.pipe(Effect.provide(layerV1));
        yield* Effect.void.pipe(Effect.provide(layerV1));
        assert.strictEqual(builds, 1);
        yield* Effect.void.pipe(Effect.provide(layerV2));
        assert.strictEqual(builds, 2);
        yield* Effect.void.pipe(Effect.provide(layerV3));
        assert.strictEqual(builds, 3);
      }).pipe(Effect.scoped),
  );
});
