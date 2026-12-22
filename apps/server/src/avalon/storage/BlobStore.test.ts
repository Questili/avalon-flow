// oxlint-disable effecttsgo/node-builtin-import -- tests set up temp directories, symlinks, mtimes, and corrupt bytes on disk.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import { vi } from "vite-plus/test";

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
