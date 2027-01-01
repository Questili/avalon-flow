// oxlint-disable effecttsgo/node-builtin-import -- tests set up temp directories, symlinks, mtimes, and corrupt bytes on disk.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { assert, describe, it } from "@effect/vitest";
import { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as SqlClient from "effect/sql/SqlClient";
import { vi } from "vite-plus/test";

import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import { collectBlobGarbage, recordBlobRef, withBlobRefGuard } from "./BlobRefs.ts";
import * as BlobStore from "./BlobStore.ts";

const withTempStore = <A, E>(
  fn: (rootDir: string, store: BlobStore.BlobStore["Service"]) => Effect.Effect<A, E>,
) =>
  Effect.acquireUseRelease(
    Effect.promise(() =>
      NodeFS.promises.mkdtemp(NodePath.join(NodeOS.tmpdir(), "avalon-blobstore-")),
    ),
    (rootDir) =>
      Effect.gen(function* () {
        const store = yield* BlobStore.BlobStore;
        return yield* fn(rootDir, store);
      }).pipe(Effect.provide(BlobStore.layer(rootDir))),
    (rootDir) =>
      Effect.promise(() =>
        NodeFS.promises.rm(rootDir, { recursive: true, force: true }).catch(() => undefined),
      ),
  );

describe("BlobStore", () => {
  it.effect("stores content-addressed blobs, deduplicates puts, and serves stat/has/pathFor", () =>
    withTempStore((rootDir, store) =>
      Effect.gen(function* () {
        const payload = new TextEncoder().encode("immutable avalon flow blob");
        const first = yield* store.put(payload);
        assert.isTrue(first.created);
        assert.strictEqual(first.bytes, payload.byteLength);
        assert.match(first.sha256, /^[0-9a-f]{64}$/);

        const second = yield* store.put(payload);
        assert.isFalse(second.created);
        assert.strictEqual(second.sha256, first.sha256);
        assert.strictEqual(second.bytes, payload.byteLength);

        assert.isTrue(yield* store.has(first.sha256));
        const st = yield* store.stat(first.sha256);
        assert.strictEqual(st.sha256, first.sha256);
        assert.strictEqual(st.bytes, payload.byteLength);

        const resolvedPath = yield* store.pathFor(first.sha256);
        assert.strictEqual(
          resolvedPath,
          NodePath.join(NodePath.resolve(rootDir), first.sha256.slice(0, 2), first.sha256),
        );

        const loaded = yield* store.get(first.sha256, { verify: true });
        assert.deepStrictEqual(loaded, payload);

        const shardEntries = yield* Effect.promise(() =>
          NodeFS.promises.readdir(NodePath.join(rootDir, first.sha256.slice(0, 2))),
        );
        assert.deepStrictEqual(shardEntries, [first.sha256]);
      }),
    ),
  );

  it.effect("detects on-disk corruption when verify is true", () =>
    withTempStore((_rootDir, store) =>
      Effect.gen(function* () {
        const stored = yield* store.put(new TextEncoder().encode("original content"));
        const diskPath = yield* store.pathFor(stored.sha256);
        yield* Effect.promise(() => NodeFS.promises.writeFile(diskPath, "tampered content"));

        const unverified = yield* store.get(stored.sha256);
        assert.strictEqual(new TextDecoder().decode(unverified), "tampered content");

        const exit = yield* Effect.exit(store.get(stored.sha256, { verify: true }));
        assert.isTrue(Exit.isFailure(exit));
        const error = yield* Effect.flip(store.get(stored.sha256, { verify: true }));
        assert.instanceOf(error, BlobStore.BlobCorruptError);
        assert.strictEqual(error.reason, "digest_mismatch");
        const restored = yield* store.put(new TextEncoder().encode("original content"));
        assert.strictEqual(restored.sha256, stored.sha256);
        assert.strictEqual(
          new TextDecoder().decode(yield* store.get(stored.sha256, { verify: true })),
          "original content",
        );
      }),
    ),
  );

  it.effect("refuses symlinks via O_NOFOLLOW across get, stat, has, pathFor, and put", () =>
    withTempStore((rootDir, store) =>
      Effect.gen(function* () {
        const payload = new TextEncoder().encode("symlink trap payload");
        const stored = yield* store.put(payload);
        const diskPath = yield* store.pathFor(stored.sha256);
        const externalTarget = NodePath.join(rootDir, "outside.txt");

        yield* Effect.promise(async () => {
          await NodeFS.promises.writeFile(externalTarget, "secret outside file");
          await NodeFS.promises.unlink(diskPath);
          await NodeFS.promises.symlink(externalTarget, diskPath);
        });

        const ops: ReadonlyArray<Effect.Effect<void, BlobStore.BlobStoreError>> = [
          Effect.asVoid(store.get(stored.sha256)),
          Effect.asVoid(store.stat(stored.sha256)),
          Effect.asVoid(store.has(stored.sha256)),
          Effect.asVoid(store.pathFor(stored.sha256)),
          Effect.asVoid(store.put(payload)),
        ];
        for (const op of ops) {
          const err = yield* Effect.flip(op);
          assert.instanceOf(err, BlobStore.BlobCorruptError);
          assert.strictEqual(err.reason, "symlink");
        }
      }),
    ),
  );

  it.effect("rejects invalid hashes and reports missing blobs with typed errors", () =>
    withTempStore((_rootDir, store) =>
      Effect.gen(function* () {
        for (const badHash of ["", "abc", "A".repeat(64), "../".padEnd(64, "0"), "z".repeat(64)]) {
          const err = yield* Effect.flip(store.get(badHash));
          assert.instanceOf(err, BlobStore.BlobInvalidHashError);
          assert.strictEqual(err.sha256Length, badHash.length);
        }

        const missingHash = "0".repeat(64);
        assert.isFalse(yield* store.has(missingHash));

        const getErr = yield* Effect.flip(store.get(missingHash));
        assert.instanceOf(getErr, BlobStore.BlobNotFoundError);
        assert.strictEqual(getErr.sha256, missingHash);

        const statErr = yield* Effect.flip(store.stat(missingHash));
        assert.instanceOf(statErr, BlobStore.BlobNotFoundError);

        const pathErr = yield* Effect.flip(store.pathFor(missingHash));
        assert.instanceOf(pathErr, BlobStore.BlobNotFoundError);
      }),
    ),
  );

  it.effect("respects GC grace window for unreferenced blobs and stale temp files", () =>
    withTempStore((rootDir, store) =>
      Effect.gen(function* () {
        const kept = yield* store.put(new TextEncoder().encode("keep-me"));
        const oldUnref = yield* store.put(new TextEncoder().encode("delete-me-old"));
        const youngUnref = yield* store.put(new TextEncoder().encode("keep-me-young"));

        const shardDir = NodePath.join(rootDir, oldUnref.sha256.slice(0, 2));
        const staleTemp = NodePath.join(shardDir, `.blob-tmp-${oldUnref.sha256}-stale`);
        const youngTemp = NodePath.join(shardDir, `.blob-tmp-${oldUnref.sha256}-young`);

        const oldStat = yield* store.stat(oldUnref.sha256);
        const pastSec = Math.floor((oldStat.mtimeMs - 120_000) / 1000);
        yield* Effect.promise(async () => {
          await NodeFS.promises.writeFile(staleTemp, "partial-stale");
          await NodeFS.promises.writeFile(youngTemp, "partial-young");
          const oldBlobPath = NodePath.join(shardDir, oldUnref.sha256);
          const keptBlobPath = NodePath.join(rootDir, kept.sha256.slice(0, 2), kept.sha256);
          await NodeFS.promises.utimes(oldBlobPath, pastSec, pastSec);
          await NodeFS.promises.utimes(keptBlobPath, pastSec, pastSec);
          await NodeFS.promises.utimes(staleTemp, pastSec, pastSec);
        });

        const gc = yield* store.deleteUnreferenced(new Set([kept.sha256]), { minAgeMs: 60_000 });
        assert.strictEqual(gc.deletedBlobs, 1);
        assert.strictEqual(gc.deletedTemps, 1);
        assert.strictEqual(gc.skippedYoung, 2);
        assert.isAbove(gc.reclaimedBytes, 0);

        assert.isTrue(yield* store.has(kept.sha256));
        assert.isFalse(yield* store.has(oldUnref.sha256));
        assert.isTrue(yield* store.has(youngUnref.sha256));

        const remainingTemps = yield* Effect.promise(() => NodeFS.promises.readdir(shardDir));
        assert.include(remainingTemps, NodePath.basename(youngTemp));
        assert.notInclude(remainingTemps, NodePath.basename(staleTemp));
      }),
    ),
  );

  it.effect("refreshes mtime on dedup hit so concurrent GC preserves freshly re-put blobs", () =>
    withTempStore((_rootDir, store) =>
      Effect.gen(function* () {
        const payload = new TextEncoder().encode("re-put-before-gc");
        const first = yield* store.put(payload);
        const blobPath = yield* store.pathFor(first.sha256);

        const initialStat = yield* store.stat(first.sha256);
        const pastSec = Math.floor((initialStat.mtimeMs - 120_000) / 1000);
        yield* Effect.promise(() => NodeFS.promises.utimes(blobPath, pastSec, pastSec));

        const backdatedStat = yield* store.stat(first.sha256);
        assert.isBelow(backdatedStat.mtimeMs, initialStat.mtimeMs - 60_000);

        const second = yield* store.put(payload);
        assert.isFalse(second.created);
        assert.strictEqual(second.sha256, first.sha256);

        const refreshedStat = yield* store.stat(first.sha256);
        assert.isAbove(refreshedStat.mtimeMs, backdatedStat.mtimeMs + 60_000);

        const gc = yield* store.deleteUnreferenced(new Set(), { minAgeMs: 60_000 });
        assert.strictEqual(gc.deletedBlobs, 0);
        assert.strictEqual(gc.skippedYoung, 1);
        assert.isTrue(yield* store.has(first.sha256));
      }),
    ),
  );

  it.effect("stores the same content again when the stored file is read-only", () =>
    withTempStore((_rootDir, store) =>
      Effect.gen(function* () {
        // Windows refreshes a file's times only through a writable handle.
        if (yield* HostProcess.isWindows) return;
        const payload = new TextEncoder().encode("read-only after a restore");
        const first = yield* store.put(payload);
        const blobPath = yield* store.pathFor(first.sha256);
        yield* Effect.promise(async () => {
          await NodeFS.promises.utimes(blobPath, 1, 1);
          await NodeFS.promises.chmod(blobPath, 0o400);
        });

        const again = yield* store.put(payload);
        assert.deepStrictEqual(again, { ...first, created: false });
        assert.isAbove((yield* store.stat(first.sha256)).mtimeMs, 1_000);
      }),
    ),
  );

  it.effect("surfaces typed BlobStorageError when root cannot be created", () =>
    Effect.gen(function* () {
      const tmpFile = yield* Effect.promise(async () => {
        const dir = await NodeFS.promises.mkdtemp(
          NodePath.join(NodeOS.tmpdir(), "avalon-blob-err-"),
        );
        const filePath = NodePath.join(dir, "not-a-dir");
        await NodeFS.promises.writeFile(filePath, "blocking file");
        return { dir, filePath };
      });
      try {
        const err = yield* Effect.flip(
          Effect.gen(function* () {
            const store = yield* BlobStore.BlobStore;
            return yield* store.put(new TextEncoder().encode("blocked"));
          }).pipe(Effect.provide(BlobStore.layer(tmpFile.filePath))),
        );
        assert.instanceOf(err, BlobStore.BlobStorageError);
        assert.strictEqual(err.operation, "put");
      } finally {
        yield* Effect.promise(() =>
          NodeFS.promises.rm(tmpFile.dir, { recursive: true, force: true }),
        );
      }
    }),
  );
  it.effect(
    "streams a file in with putFile: same hash as put, deduped, no temp left, refuses a missing source",
    () =>
      withTempStore((rootDir, store) =>
        Effect.gen(function* () {
          const sourceDir = yield* Effect.promise(() =>
            NodeFS.promises.mkdtemp(NodePath.join(NodeOS.tmpdir(), "avalon-blobsource-")),
          );
          const source = NodePath.join(sourceDir, "big.bin");
          // Several read chunks' worth, so the hash spans more than one.
          const payload = new Uint8Array(300_000).map((_, at) => at % 251);
          yield* Effect.promise(() => NodeFS.promises.writeFile(source, payload));

          const first = yield* store.putFile(source);
          assert.isTrue(first.created);
          assert.strictEqual(first.bytes, payload.byteLength);
          const viaBytes = yield* store.put(payload);
          assert.deepStrictEqual(viaBytes, {
            sha256: first.sha256,
            bytes: payload.byteLength,
            created: false,
          });
          assert.deepStrictEqual(yield* store.get(first.sha256, { verify: true }), payload);

          const diskPath = yield* store.pathFor(first.sha256);
          yield* Effect.promise(() =>
            NodeFS.promises.writeFile(diskPath, new Uint8Array(payload.length)),
          );
          const again = yield* store.putFile(source);
          assert.deepStrictEqual(yield* store.get(first.sha256, { verify: true }), payload);
          assert.deepStrictEqual(again, {
            sha256: first.sha256,
            bytes: payload.byteLength,
            created: false,
          });
          const rootEntries = yield* Effect.promise(() => NodeFS.promises.readdir(rootDir));
          assert.deepStrictEqual(rootEntries, [first.sha256.slice(0, 2)]);

          const missing = yield* Effect.flip(store.putFile(NodePath.join(sourceDir, "gone.bin")));
          assert.instanceOf(missing, BlobStore.BlobStorageError);
          const link = NodePath.join(sourceDir, "link.bin");
          yield* Effect.promise(() => NodeFS.promises.symlink(source, link));
          assert.instanceOf(yield* Effect.flip(store.putFile(link)), BlobStore.BlobStorageError);
          assert.deepStrictEqual(yield* Effect.promise(() => NodeFS.promises.readdir(rootDir)), [
            first.sha256.slice(0, 2),
          ]);
          yield* Effect.promise(() =>
            NodeFS.promises.rm(sourceDir, { recursive: true, force: true }),
          );
        }),
      ),
  );

  // A server stop interrupts reads mid-open; Node 26 then fails the process when GC closes the handle.
  it.effect("closes a blob it was opening when a get or pathFor is interrupted", () =>
    withTempStore((_rootDir, store) =>
      Effect.gen(function* () {
        const { sha256 } = yield* store.put(new TextEncoder().encode("read while stopping"));
        for (const read of [store.get(sha256), store.pathFor(sha256)]) {
          const open = NodeFS.promises.open.bind(NodeFS.promises);
          const opened = Promise.withResolvers<NodeFS.promises.FileHandle>();
          const proceed = Promise.withResolvers<void>();
          using _open = vi.spyOn(NodeFS.promises, "open").mockImplementation((async (
            target: NodeFS.PathLike,
            flags?: string | number,
          ) => {
            const handle = await open(target, flags);
            opened.resolve(handle);
            await proceed.promise;
            return handle;
          }) as typeof NodeFS.promises.open);
          const fiber = yield* Effect.forkChild(read);
          const handle = yield* Effect.promise(() => opened.promise);
          // Interrupted while the open is still pending, as a stop finds it.
          yield* Effect.sync(() => fiber.interruptUnsafe());
          proceed.resolve();
          yield* Fiber.await(fiber);
          assert.strictEqual(handle.fd, -1);
        }
      }),
    ),
  );
});

describe("BlobRefs", () => {
  const orgId = AvalonOrgId.make("org-blob-refs");
  const withRefsEnv = <A, E>(
    fn: (
      blobs: BlobStore.BlobStore["Service"],
      sql: SqlClient.SqlClient,
    ) => Effect.Effect<A, E, BlobStore.BlobStore | SqlClient.SqlClient>,
  ) =>
    withTempStore((_rootDir, blobs) =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO avalon_orgs (org_id, name, created_at)
          VALUES (${orgId}, 'Invented Studio', '2026-01-01T00:00:00.000Z')`;
        return yield* fn(blobs, sql);
      }).pipe(
        Effect.provideService(BlobStore.BlobStore, blobs),
        Effect.provide(makeMigratedSqliteLayer()),
      ),
    );

  it.effect("a file's blob stays while the file holds it and goes once nothing does", () =>
    withRefsEnv((blobs, sql) =>
      Effect.gen(function* () {
        const brief = yield* blobs.put(new TextEncoder().encode("Harbor brief"));
        const other = yield* blobs.put(new TextEncoder().encode("name,pay\nravi,100"));
        yield* sql`INSERT INTO avalon_files (org_id, file_id, serial, kind, parent_id, name, name_key,
            disk_name, disk_key, sha256, bytes, created_at, changed_at, changed_by_kind)
          VALUES (${orgId}, 'root', 1, 'folder', NULL, '', '', '', '', NULL, NULL, 1, 1, 'system'),
            (${orgId}, 'file-brief', 2, 'file', 'root', 'brief.txt', 'brief.txt', 'brief.txt',
              'brief.txt', ${brief.sha256}, ${brief.bytes}, 1, 1, 'system'),
            (${orgId}, 'file-other', 3, 'file', 'root', 'pay.csv', 'pay.csv', 'pay.csv',
              'pay.csv', ${other.sha256}, ${other.bytes}, 1, 1, 'system')`;
        yield* recordBlobRef({
          orgId,
          kind: "file",
          key: "file-brief",
          sha256: brief.sha256,
          bytes: brief.bytes,
          scopeId: null,
        });
        yield* recordBlobRef({
          orgId,
          kind: "file",
          key: "file-other",
          sha256: other.sha256,
          bytes: other.bytes,
          scopeId: null,
        });

        yield* collectBlobGarbage({ minAgeMs: 0 });
        assert.isTrue(yield* blobs.has(brief.sha256));
        assert.isTrue(yield* blobs.has(other.sha256));

        yield* sql`UPDATE avalon_files SET sha256 = NULL WHERE org_id = ${orgId}
          AND file_id = 'file-brief'`;
        yield* collectBlobGarbage({ minAgeMs: 0 });
        assert.isFalse(yield* blobs.has(brief.sha256));
        assert.isTrue(yield* blobs.has(other.sha256));
      }),
    ),
  );

  it.effect(
    "interrupting collectBlobGarbage holds the unlink gate until the async unlink loop settles",
    () =>
      withRefsEnv((blobs, sql) =>
        Effect.gen(function* () {
          const first = yield* blobs.put(new TextEncoder().encode("interrupt-gc-blob-one"));
          const second = yield* blobs.put(new TextEncoder().encode("interrupt-gc-blob-two"));
          const firstPath = yield* blobs.pathFor(first.sha256);
          const secondPath = yield* blobs.pathFor(second.sha256);
          yield* Effect.promise(() =>
            Promise.all([
              NodeFS.promises.utimes(firstPath, 0, 0),
              NodeFS.promises.utimes(secondPath, 0, 0),
            ]),
          );

          const realLstat = NodeFS.promises.lstat.bind(NodeFS.promises);
          const targetPaths = new Set([firstPath, secondPath]);
          const lstatCounts = new Map<string, number>();
          const enteredUnlinkLstat = yield* Deferred.make<void>();
          let releaseLstat!: () => void;
          const holdLstat = new Promise<void>((resolve) => {
            releaseLstat = resolve;
          });

          const spy = vi.spyOn(NodeFS.promises, "lstat").mockImplementation(((
            target: NodeFS.PathLike,
            options?: Parameters<typeof NodeFS.promises.lstat>[1],
          ) => {
            const filePath = String(target);
            if (targetPaths.has(filePath)) {
              const seen = (lstatCounts.get(filePath) ?? 0) + 1;
              lstatCounts.set(filePath, seen);
              // Call 1 per blob is Phase 1 scan; call 2 is inside unlinkBatch while holding the gate.
              if (seen === 2) {
                Deferred.doneUnsafe(enteredUnlinkLstat, Exit.void);
                return holdLstat.then(() => realLstat(target, options as never));
              }
            }
            return realLstat(target, options as never);
          }) as typeof NodeFS.promises.lstat);

          return yield* Effect.gen(function* () {
            const gcFiber = yield* collectBlobGarbage({ minAgeMs: 0 }).pipe(
              Effect.provideService(BlobStore.BlobStore, blobs),
              Effect.provideService(SqlClient.SqlClient, sql),
              Effect.forkChild,
            );

            yield* Deferred.await(enteredUnlinkLstat);

            const interruptFiber = yield* Fiber.interrupt(gcFiber).pipe(Effect.forkChild);
            let guardEntered = false;
            const commitFiber = yield* withBlobRefGuard(
              Effect.gen(function* () {
                guardEntered = true;
                yield* recordBlobRef({
                  orgId,
                  kind: "attachment",
                  key: "k-first",
                  sha256: first.sha256,
                  bytes: first.bytes,
                  scopeId: null,
                });
                yield* recordBlobRef({
                  orgId,
                  kind: "attachment",
                  key: "k-second",
                  sha256: second.sha256,
                  bytes: second.bytes,
                  scopeId: null,
                });
              }).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
            ).pipe(Effect.forkChild);

            for (let i = 0; i < 5; i += 1) yield* Effect.yieldNow;
            assert.isFalse(guardEntered);

            releaseLstat();
            yield* Fiber.join(interruptFiber);
            yield* Fiber.join(commitFiber);

            assert.isTrue(guardEntered);
            assert.isTrue(yield* blobs.has(first.sha256));
            assert.isTrue(yield* blobs.has(second.sha256));
          }).pipe(
            Effect.ensuring(
              Effect.sync(() => {
                releaseLstat();
                spy.mockRestore();
              }),
            ),
          );
        }),
      ),
  );

  it.effect(
    "atomic activeGuards check and unlink-gate acquisition never admits a writer across a yield window",
    () =>
      withRefsEnv((blobs, sql) =>
        Effect.gen(function* () {
          for (const [round, minAgeMs] of [0, 60_000, 0, 60_000, 0, 60_000].entries()) {
            const placed = yield* blobs.put(new TextEncoder().encode(`yield-race-blob-${round}`));
            const blobPath = yield* blobs.pathFor(placed.sha256);
            yield* Effect.promise(() => NodeFS.promises.utimes(blobPath, 0, 0));

            const committed: Array<string> = [];
            const gcFiber = yield* collectBlobGarbage({ minAgeMs }).pipe(
              Effect.provideService(BlobStore.BlobStore, blobs),
              Effect.provideService(SqlClient.SqlClient, sql),
              Effect.forkChild,
            );
            const writers = yield* Effect.forEach([0, 1, 2, 3, 4], (yields) =>
              Effect.gen(function* () {
                for (let i = 0; i < yields; i += 1) yield* Effect.yieldNow;
                yield* withBlobRefGuard(
                  Effect.gen(function* () {
                    const exists = yield* blobs.has(placed.sha256);
                    if (!exists) return;
                    yield* Effect.yieldNow;
                    yield* recordBlobRef({
                      orgId,
                      kind: "attachment",
                      key: `yield-race-${round}-${yields}`,
                      sha256: placed.sha256,
                      bytes: placed.bytes,
                      scopeId: null,
                    });
                    committed.push(placed.sha256);
                  }).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
                );
              }).pipe(Effect.forkChild),
            );

            yield* Fiber.join(gcFiber);
            for (const writer of writers) yield* Fiber.join(writer);

            if (committed.length > 0) {
              assert.isTrue(
                yield* blobs.has(placed.sha256),
                `round ${round} (minAgeMs=${minAgeMs}): committed ref lost its blob`,
              );
            }
          }
        }),
      ),
  );

  it.effect(
    "interrupting explicit collectBlobGarbage while waiting for an active guard exits immediately",
    () =>
      withRefsEnv((blobs, sql) =>
        Effect.gen(function* () {
          const placed = yield* blobs.put(new TextEncoder().encode("interrupt-while-waiting"));
          const blobPath = yield* blobs.pathFor(placed.sha256);
          yield* Effect.promise(() => NodeFS.promises.utimes(blobPath, 0, 0));

          const guardEntered = Deferred.makeUnsafe<void>();
          const releaseGuard = Deferred.makeUnsafe<void>();
          const guardFiber = yield* withBlobRefGuard(
            Effect.gen(function* () {
              Deferred.doneUnsafe(guardEntered, Exit.void);
              yield* Deferred.await(releaseGuard);
            }),
          ).pipe(Effect.forkChild);

          yield* Deferred.await(guardEntered);

          const gcFiber = yield* collectBlobGarbage({ minAgeMs: 0 }).pipe(
            Effect.provideService(BlobStore.BlobStore, blobs),
            Effect.provideService(SqlClient.SqlClient, sql),
            Effect.forkChild,
          );

          for (let i = 0; i < 6; i += 1) yield* Effect.yieldNow;

          yield* Fiber.interrupt(gcFiber);

          Deferred.doneUnsafe(releaseGuard, Exit.void);
          yield* Fiber.join(guardFiber);
        }),
      ),
  );
});
