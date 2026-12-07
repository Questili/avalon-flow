// @effect-diagnostics nodeBuiltinImport:off -- the fixture hashes migration files and caches a SQLite template image on disk.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Migrator from "effect/sql/Migrator";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import { migrationManifest } from "../../persistence/Migrations.ts";
import * as Sqlite from "../../persistence/Sqlite.ts";
import { kinMigrations, runKinMigrations } from "./KinMigrations.ts";

type TemplateError = SqlError.SqlError | Migrator.MigrationError;

interface WorkerTemplateCache {
  fingerprint?: string;
  readonly bytes: Map<string, Uint8Array>;
  readonly inflight: Map<string, Deferred.Deferred<Uint8Array, TemplateError>>;
}

const WORKER_CACHE_KEY = Symbol.for("@t3tools/kin/migratedSqliteTemplateCache");
const SQLITE_HEADER = Buffer.from("SQLite format 3\0", "ascii");

const workerCache = (): WorkerTemplateCache => {
  const holder = globalThis as Record<symbol, WorkerTemplateCache | undefined>;
  let existing = holder[WORKER_CACHE_KEY];
  if (existing === undefined) {
    existing = { bytes: new Map(), inflight: new Map() };
    holder[WORKER_CACHE_KEY] = existing;
  }
  return existing;
};

const serverSrcDir = NodePath.resolve(
  NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)),
  "../..",
);

const DEFAULT_MIGRATION_ROOTS = [
  NodePath.join(serverSrcDir, "persistence/Migrations.ts"),
  NodePath.join(serverSrcDir, "persistence/Migrations"),
  NodePath.join(serverSrcDir, "kin/persistence/KinMigrations.ts"),
  NodePath.join(serverSrcDir, "kin/persistence/migrations"),
] as const;

export function computeMigrationFingerprint(
  roots: ReadonlyArray<string> = DEFAULT_MIGRATION_ROOTS,
  manifest: ReadonlyArray<readonly [number, string]> = [...migrationManifest, ...kinMigrations],
): string {
  const hash = NodeCrypto.createHash("sha256");
  hash.update(`node:${process.versions.node}\0`);
  for (const [id, name] of manifest) hash.update(`${id}:${name}\0`);
  for (const root of roots) {
    const stat = NodeFS.statSync(root);
    if (stat.isFile()) {
      hash.update(`${root}\0`);
      hash.update(NodeFS.readFileSync(root));
      continue;
    }
    for (const entry of NodeFS.readdirSync(root).toSorted()) {
      if (!entry.endsWith(".ts")) continue;
      const fullPath = NodePath.join(root, entry);
      hash.update(`${fullPath}\0`);
      hash.update(NodeFS.readFileSync(fullPath));
    }
  }
  return hash.digest("hex");
}

function migrationTemplateFingerprint(): string {
  const cache = workerCache();
  cache.fingerprint ??= computeMigrationFingerprint();
  return cache.fingerprint;
}

const diskCacheDir = () => NodePath.join(NodeOS.tmpdir(), "kin-sqlite-templates");
const diskCacheFile = (key: string) => NodePath.join(diskCacheDir(), `${key}.sqlite`);

const isValidSqliteImage = (bytes: Uint8Array): boolean =>
  bytes.byteLength >= SQLITE_HEADER.byteLength &&
  Buffer.compare(
    Buffer.from(bytes.buffer, bytes.byteOffset, SQLITE_HEADER.byteLength),
    SQLITE_HEADER,
  ) === 0;

const readDiskTemplate = (key: string): Uint8Array | undefined => {
  const file = diskCacheFile(key);
  try {
    const bytes = new Uint8Array(NodeFS.readFileSync(file));
    return isValidSqliteImage(bytes) ? bytes : undefined;
  } catch {
    return undefined;
  }
};

const writeDiskTemplate = (key: string, bytes: Uint8Array): void => {
  const dir = diskCacheDir();
  const target = diskCacheFile(key);
  const staging = NodePath.join(
    dir,
    `.${key}.${process.pid}.${NodeCrypto.randomBytes(6).toString("hex")}.tmp`,
  );
  try {
    NodeFS.mkdirSync(dir, { recursive: true });
    NodeFS.writeFileSync(staging, bytes);
    NodeFS.renameSync(staging, target);
  } catch {
    NodeFS.rmSync(staging, { force: true });
  }
};

const tempDir = Effect.acquireRelease(
  Effect.sync(() => NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "kin-sqlite-test-"))),
  (dir) => Effect.sync(() => NodeFS.rmSync(dir, { recursive: true, force: true })),
);

const buildDefaultTemplate = Effect.scoped(
  Effect.gen(function* () {
    const file = NodePath.join(yield* tempDir, "migrated.sqlite");
    yield* Effect.gen(function* () {
      yield* runKinMigrations();
      const sql = yield* SqlClient.SqlClient;
      const statTables = yield* sql`SELECT 1 FROM sqlite_schema WHERE name = 'sqlite_stat1'`;
      if (statTables.length > 0) {
        yield* sql`DELETE FROM sqlite_stat1`;
        yield* sql`ANALYZE sqlite_schema`;
      }
      yield* sql`VACUUM INTO ${file}`;
    }).pipe(Effect.provide(Sqlite.layerMemory));
    return new Uint8Array(NodeFS.readFileSync(file));
  }),
);

export const getMigratedSqliteTemplateBytes = (options?: {
  readonly templateKey?: string | undefined;
  readonly buildTemplate?: (() => Effect.Effect<Uint8Array, TemplateError>) | undefined;
}): Effect.Effect<Uint8Array, TemplateError> =>
  Effect.suspend(() => {
    const cache = workerCache();
    const key = options?.templateKey ?? migrationTemplateFingerprint();
    const useDiskCache = options?.buildTemplate === undefined;
    const cached = cache.bytes.get(key);
    if (cached !== undefined) return Effect.succeed(cached);
    const pending = cache.inflight.get(key);
    if (pending !== undefined) return Deferred.await(pending);
    if (useDiskCache) {
      const disk = readDiskTemplate(key);
      if (disk !== undefined) {
        cache.bytes.set(key, disk);
        return Effect.succeed(disk);
      }
    }
    const deferred = Deferred.makeUnsafe<Uint8Array, TemplateError>();
    cache.inflight.set(key, deferred);
    const build = options?.buildTemplate ?? (() => buildDefaultTemplate);
    return build().pipe(
      Effect.tap((bytes) =>
        Effect.sync(() => {
          if (useDiskCache) writeDiskTemplate(key, bytes);
          cache.bytes.set(key, bytes);
        }),
      ),
      Effect.onExit((exit) =>
        Effect.sync(() => {
          cache.inflight.delete(key);
        }).pipe(Effect.andThen(Deferred.done(deferred, exit))),
      ),
    );
  });

export const seedMigratedSqliteFile = (dbPath: string): Effect.Effect<void, TemplateError> =>
  Effect.gen(function* () {
    if (NodeFS.existsSync(dbPath)) return;
    const bytes = yield* getMigratedSqliteTemplateBytes();
    NodeFS.mkdirSync(NodePath.dirname(dbPath), { recursive: true });
    NodeFS.writeFileSync(dbPath, bytes);
  });

const configureMemoryReplica = Layer.effectDiscard(
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`PRAGMA busy_timeout = 5000`;
    yield* sql`PRAGMA foreign_keys = ON`;
    yield* sql`PRAGMA temp_store = MEMORY`;
  }),
);

const configureFileReplica = Layer.effectDiscard(
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`PRAGMA busy_timeout = 5000`;
    yield* sql`PRAGMA foreign_keys = ON`;
    yield* sql`PRAGMA journal_mode = WAL`;
    yield* sql`PRAGMA synchronous = NORMAL`;
    yield* sql`PRAGMA temp_store = MEMORY`;
  }),
);

export interface MigratedSqliteLayerOptions {
  readonly storage?: "memory" | "file" | undefined;
  readonly templateKey?: string | undefined;
  readonly buildTemplate?: (() => Effect.Effect<Uint8Array, TemplateError>) | undefined;
}

// One migrated template per worker, keyed by migration hash; each layer build gets an isolated copy.
export function makeMigratedSqliteLayer(options?: MigratedSqliteLayerOptions) {
  const storage = options?.storage ?? "memory";
  return Layer.unwrap(
    Effect.gen(function* () {
      const bytes = yield* getMigratedSqliteTemplateBytes({
        templateKey: options?.templateKey,
        buildTemplate: options?.buildTemplate,
      });
      if (storage === "file") {
        const file = NodePath.join(yield* tempDir, "kin.sqlite");
        NodeFS.writeFileSync(file, bytes);
        return Layer.provideMerge(
          configureFileReplica,
          NodeSqliteClient.layer({
            filename: file,
            readerWorker: true,
            writerWorker: true,
          }),
        );
      }
      return Layer.provideMerge(
        configureMemoryReplica,
        NodeSqliteClient.layer({ filename: ":memory:", initialBytes: bytes }),
      );
    }),
  );
}
