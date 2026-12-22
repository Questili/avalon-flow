// oxlint-disable effecttsgo/node-builtin-import -- the fixture walks migration imports and caches a SQLite template image on disk.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import * as NodeURL from "node:url";

import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Migrator from "effect/sql/Migrator";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import { migrationManifest } from "../../persistence/Migrations.ts";
import { withoutBackgroundLoops } from "../backgroundLoops.ts";
import * as Sqlite from "../../persistence/Sqlite.ts";
import { avalonMigrations, runAvalonMigrations } from "./AvalonMigrations.ts";

type TemplateError = SqlError.SqlError | Migrator.MigrationError;

interface WorkerTemplateCache {
  fingerprint?: string;
  sqliteVersion?: string;
  readonly bytes: Map<string, Uint8Array>;
  readonly inflight: Map<string, Deferred.Deferred<Uint8Array, TemplateError>>;
}

interface WorkspacePackageInfo {
  readonly dir: string;
  readonly exports: Readonly<Record<string, unknown>>;
}

const WORKER_CACHE_KEY = Symbol.for("@t3tools/avalon/migratedSqliteTemplateCache");
const SQLITE_HEADER = Buffer.from("SQLite format 3\0", "ascii");
const MAX_DISK_TEMPLATES = 4;
const BUILD_LOCK_WAIT_MS = 25;
const BUILD_LOCK_MAX_WAIT_MS = 10_000;
const BUILD_LOCK_MAX_ATTEMPTS = Math.ceil(BUILD_LOCK_MAX_WAIT_MS / BUILD_LOCK_WAIT_MS);
const IMPORT_SPECIFIER_RE = /(?:from\s+|import\s*\(\s*|import\s+)["']([^"'\n]+)["']/g;
const TEST_FILE_RE = /\.(?:test|spec)\.ts$/;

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
const repoRootDir = NodePath.resolve(serverSrcDir, "../../..");

const DEFAULT_MIGRATION_ROOTS = [
  NodePath.join(serverSrcDir, "persistence/Sqlite.ts"),
  NodePath.join(serverSrcDir, "persistence/Migrations.ts"),
  NodePath.join(serverSrcDir, "persistence/Migrations"),
  NodePath.join(serverSrcDir, "avalon/persistence/AvalonMigrations.ts"),
  NodePath.join(serverSrcDir, "avalon/persistence/migrations"),
  NodePath.join(serverSrcDir, "avalon/persistence/migratedSqlite.testkit.ts"),
] as const;

let cachedWorkspacePackages: ReadonlyMap<string, WorkspacePackageInfo> | undefined;

const loadWorkspacePackages = (): ReadonlyMap<string, WorkspacePackageInfo> => {
  if (cachedWorkspacePackages !== undefined) return cachedWorkspacePackages;
  const map = new Map<string, WorkspacePackageInfo>();
  const packagesDir = NodePath.join(repoRootDir, "packages");
  if (NodeFS.existsSync(packagesDir)) {
    for (const entry of NodeFS.readdirSync(packagesDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const dir = NodePath.join(packagesDir, entry.name);
      const manifestPath = NodePath.join(dir, "package.json");
      if (!NodeFS.existsSync(manifestPath)) continue;
      const meta = JSON.parse(NodeFS.readFileSync(manifestPath, "utf8")) as {
        readonly name?: string;
        readonly exports?: Readonly<Record<string, unknown>>;
      };
      if (typeof meta.name === "string") {
        map.set(meta.name, { dir, exports: meta.exports ?? {} });
      }
    }
  }
  cachedWorkspacePackages = map;
  return map;
};

const resolveExportTarget = (entry: unknown): string | undefined => {
  if (typeof entry === "string") return entry;
  if (entry !== null && typeof entry === "object") {
    const record = entry as Readonly<Record<string, unknown>>;
    for (const key of ["types", "import", "default"]) {
      const candidate = resolveExportTarget(record[key]);
      if (candidate !== undefined) return candidate;
    }
  }
  return undefined;
};

const resolveLocalImport = (
  fromFile: string,
  specifier: string,
  packages: ReadonlyMap<string, WorkspacePackageInfo>,
):
  | { readonly kind: "external" }
  | { readonly kind: "resolved"; readonly path: string }
  | { readonly kind: "unresolved" } => {
  if (specifier.startsWith(".")) {
    const base = NodePath.resolve(NodePath.dirname(fromFile), specifier);
    const candidates = [
      base,
      `${base}.ts`,
      `${base}.tsx`,
      NodePath.join(base, "index.ts"),
      base.replace(/\.m?js$/, ".ts"),
    ];
    for (const candidate of candidates) {
      if (NodeFS.existsSync(candidate) && NodeFS.statSync(candidate).isFile()) {
        return { kind: "resolved", path: NodePath.resolve(candidate) };
      }
    }
    return { kind: "unresolved" };
  }
  for (const [pkgName, info] of packages) {
    if (specifier !== pkgName && !specifier.startsWith(`${pkgName}/`)) continue;
    const subpath = specifier === pkgName ? "." : `./${specifier.slice(pkgName.length + 1)}`;
    const exportTarget = resolveExportTarget(info.exports[subpath]);
    if (exportTarget !== undefined) {
      const resolved = NodePath.resolve(info.dir, exportTarget);
      if (NodeFS.existsSync(resolved) && NodeFS.statSync(resolved).isFile()) {
        return { kind: "resolved", path: resolved };
      }
    }
    const fallback = NodePath.resolve(
      info.dir,
      "src",
      subpath === "." ? "index.ts" : `${subpath.slice(2)}.ts`,
    );
    if (NodeFS.existsSync(fallback) && NodeFS.statSync(fallback).isFile()) {
      return { kind: "resolved", path: fallback };
    }
    return { kind: "unresolved" };
  }
  return { kind: "external" };
};

const collectTsFilesRecursive = (root: string, out: Array<string>): void => {
  const stat = NodeFS.statSync(root);
  if (stat.isFile()) {
    out.push(NodePath.resolve(root));
    return;
  }
  for (const entry of NodeFS.readdirSync(root, { withFileTypes: true })) {
    const fullPath = NodePath.join(root, entry.name);
    if (entry.isDirectory()) {
      collectTsFilesRecursive(fullPath, out);
    } else if (entry.isFile() && entry.name.endsWith(".ts") && !TEST_FILE_RE.test(entry.name)) {
      out.push(NodePath.resolve(fullPath));
    }
  }
};

export interface MigrationDependencyGraph {
  readonly files: ReadonlyArray<string>;
  readonly unresolved: ReadonlyArray<{ readonly from: string; readonly specifier: string }>;
}

/**
 * Recursively collects every migration file under `roots` and transitively follows every relative
 * and workspace (`@t3tools/*`) import they reach so the template cache fingerprint cannot go stale.
 */
export function collectMigrationDependencyFiles(
  roots: ReadonlyArray<string> = DEFAULT_MIGRATION_ROOTS,
): MigrationDependencyGraph {
  const packages = loadWorkspacePackages();
  const seeds: Array<string> = [];
  for (const root of roots) collectTsFilesRecursive(root, seeds);

  const visited = new Set<string>();
  const unresolved: Array<{ readonly from: string; readonly specifier: string }> = [];
  const queue = [...seeds];

  while (queue.length > 0) {
    const file = queue.pop()!;
    if (visited.has(file)) continue;
    visited.add(file);
    if (!file.endsWith(".ts") && !file.endsWith(".tsx")) continue;
    const source = NodeFS.readFileSync(file, "utf8");
    for (const match of source.matchAll(IMPORT_SPECIFIER_RE)) {
      const specifier = match[1]!;
      const resolved = resolveLocalImport(file, specifier, packages);
      if (resolved.kind === "resolved") {
        if (!visited.has(resolved.path)) queue.push(resolved.path);
      } else if (resolved.kind === "unresolved") {
        unresolved.push({ from: file, specifier });
      }
    }
  }

  return { files: [...visited].toSorted(), unresolved };
}

const sqliteRuntimeVersion = (): string => {
  const cache = workerCache();
  if (cache.sqliteVersion !== undefined) return cache.sqliteVersion;
  const db = new NodeSqlite.DatabaseSync(":memory:");
  try {
    const row = db.prepare("SELECT sqlite_version() AS version").get() as
      | { readonly version?: string }
      | undefined;
    cache.sqliteVersion = row?.version ?? "unknown";
    return cache.sqliteVersion;
  } finally {
    db.close();
  }
};

export function computeMigrationFingerprint(
  roots: ReadonlyArray<string> = DEFAULT_MIGRATION_ROOTS,
  manifest: ReadonlyArray<readonly [number, string]> = [...migrationManifest, ...avalonMigrations],
): string {
  const { files, unresolved } = collectMigrationDependencyFiles(roots);
  if (unresolved.length > 0) {
    const sample = unresolved
      .slice(0, 5)
      .map((item) => `${item.from} -> ${item.specifier}`)
      .join(", ");
    throw new Error(`Unresolved migration dependency import(s): ${sample}`);
  }
  const hash = NodeCrypto.createHash("sha256");
  hash.update(`node:${process.versions.node}\0`);
  hash.update(`sqlite:${sqliteRuntimeVersion()}\0`);
  for (const [id, name] of manifest) hash.update(`${id}:${name}\0`);
  for (const file of files) {
    const label = NodePath.relative(repoRootDir, file);
    hash.update(`${label}\0`);
    hash.update(NodeFS.readFileSync(file));
  }
  return hash.digest("hex");
}

function migrationTemplateFingerprint(): string {
  const cache = workerCache();
  cache.fingerprint ??= computeMigrationFingerprint();
  return cache.fingerprint;
}

const diskCacheDir = () => NodePath.join(NodeOS.tmpdir(), "avalon-sqlite-templates");
const diskCacheFile = (key: string) => NodePath.join(diskCacheDir(), `${key}.sqlite`);
const diskBuildLockFile = (key: string) => NodePath.join(diskCacheDir(), `.${key}.lock`);

/** Verifies both the 16-byte SQLite header magic and exact page_size * page_count file length. */
export const isValidSqliteImage = (bytes: Uint8Array): boolean => {
  if (bytes.byteLength < 100) return false;
  if (
    Buffer.compare(
      Buffer.from(bytes.buffer, bytes.byteOffset, SQLITE_HEADER.byteLength),
      SQLITE_HEADER,
    ) !== 0
  ) {
    return false;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const rawPageSize = view.getUint16(16, false);
  const pageSize = rawPageSize === 1 ? 65536 : rawPageSize;
  const pageCount = view.getUint32(28, false);
  if (pageSize < 512 || (pageSize & (pageSize - 1)) !== 0 || pageCount === 0) return false;
  return pageSize * pageCount === bytes.byteLength;
};

const readDiskTemplate = (key: string): Uint8Array | undefined => {
  const file = diskCacheFile(key);
  try {
    const bytes = new Uint8Array(NodeFS.readFileSync(file));
    return isValidSqliteImage(bytes) ? bytes : undefined;
  } catch {
    return undefined;
  }
};

const pruneOldDiskTemplates = (dir: string, keepFile: string): void => {
  try {
    const entries = NodeFS.readdirSync(dir)
      .filter((name) => name.endsWith(".sqlite"))
      .map((name) => {
        const full = NodePath.join(dir, name);
        return { full, mtimeMs: NodeFS.statSync(full).mtimeMs };
      })
      .toSorted((a, b) => b.mtimeMs - a.mtimeMs);
    for (const entry of entries.slice(MAX_DISK_TEMPLATES)) {
      if (entry.full !== keepFile) NodeFS.rmSync(entry.full, { force: true });
    }
  } catch {
    // Best-effort cleanup of older cache entries.
  }
};

const writeDiskTemplate = (key: string, bytes: Uint8Array): void => {
  if (!isValidSqliteImage(bytes)) return;
  const dir = diskCacheDir();
  const target = diskCacheFile(key);
  const staging = NodePath.join(
    dir,
    `.${key}.${process.pid}.${NodeCrypto.randomBytes(6).toString("hex")}.tmp`,
  );
  let fd: number | undefined;
  try {
    NodeFS.mkdirSync(dir, { recursive: true });
    fd = NodeFS.openSync(staging, "wx", 0o600);
    NodeFS.writeFileSync(fd, bytes);
    NodeFS.fsyncSync(fd);
    NodeFS.closeSync(fd);
    fd = undefined;
    NodeFS.renameSync(staging, target);
    pruneOldDiskTemplates(dir, target);
  } catch {
    if (fd !== undefined) {
      try {
        NodeFS.closeSync(fd);
      } catch {
        // Ignore close error during cleanup.
      }
    }
    NodeFS.rmSync(staging, { force: true });
  }
};

const isPidAlive = (pid: number): boolean => {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
};

const pauseSyncMs = (ms: number): void => {
  const signal = new Int32Array(new SharedArrayBuffer(4));
  Atomics.wait(signal, 0, 0, ms);
};

/**
 * Coordinates cross-worker template builds with an O_CREAT|O_EXCL lock file so two workers never
 * race to build the same key. Returns a release callback if this worker owns the build, or
 * undefined if another worker finished and published the cache file first.
 */
const acquireCrossWorkerBuildLock = (
  key: string,
): { readonly release: () => void } | { readonly cached: Uint8Array } => {
  const dir = diskCacheDir();
  const lockPath = diskBuildLockFile(key);
  NodeFS.mkdirSync(dir, { recursive: true });

  for (let attempt = 0; attempt < BUILD_LOCK_MAX_ATTEMPTS; attempt += 1) {
    try {
      const fd = NodeFS.openSync(lockPath, "wx", 0o600);
      try {
        NodeFS.writeFileSync(fd, String(process.pid));
      } finally {
        NodeFS.closeSync(fd);
      }
      const existing = readDiskTemplate(key);
      if (existing !== undefined) {
        NodeFS.rmSync(lockPath, { force: true });
        return { cached: existing };
      }
      return {
        release: () => {
          NodeFS.rmSync(lockPath, { force: true });
        },
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
        return { release: () => {} };
      }
      const ready = readDiskTemplate(key);
      if (ready !== undefined) return { cached: ready };
      let ownerPid = 0;
      try {
        ownerPid = Number.parseInt(NodeFS.readFileSync(lockPath, "utf8").trim(), 10);
      } catch {
        // Lock disappeared or is being written; retry next iteration.
      }
      if (ownerPid > 0 && !isPidAlive(ownerPid)) {
        NodeFS.rmSync(lockPath, { force: true });
        continue;
      }
      if (attempt === BUILD_LOCK_MAX_ATTEMPTS - 1) {
        NodeFS.rmSync(lockPath, { force: true });
        break;
      }
      pauseSyncMs(BUILD_LOCK_WAIT_MS);
    }
  }
  return { release: () => {} };
};

const tempDir = Effect.acquireRelease(
  Effect.sync(() => NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "avalon-sqlite-test-"))),
  (dir) => Effect.sync(() => NodeFS.rmSync(dir, { recursive: true, force: true })),
);

const buildDefaultTemplate = Effect.scoped(
  Effect.gen(function* () {
    const file = NodePath.join(yield* tempDir, "migrated.sqlite");
    yield* Effect.gen(function* () {
      yield* runAvalonMigrations();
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
    const lock = useDiskCache ? acquireCrossWorkerBuildLock(key) : { release: () => {} };
    if ("cached" in lock) {
      cache.bytes.set(key, lock.cached);
      cache.inflight.delete(key);
      return Deferred.succeed(deferred, lock.cached).pipe(Effect.as(lock.cached));
    }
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
          lock.release();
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
  /** Off unless asked: a test that jumps the TestClock would replay every daily loop it skips. */
  readonly backgroundLoops?: boolean | undefined;
}

// One migrated template per fingerprint/worker; each layer build gets an isolated copy.
export function makeMigratedSqliteLayer(options?: MigratedSqliteLayerOptions) {
  const storage = options?.storage ?? "memory";
  const replica = Layer.unwrap(
    Effect.gen(function* () {
      const bytes = yield* getMigratedSqliteTemplateBytes({
        templateKey: options?.templateKey,
        buildTemplate: options?.buildTemplate,
      });
      if (storage === "file") {
        const file = NodePath.join(yield* tempDir, "avalon.sqlite");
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
  return options?.backgroundLoops ? replica : Layer.merge(replica, withoutBackgroundLoops);
}
