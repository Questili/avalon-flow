// oxlint-disable effecttsgo/node-builtin-import -- tests verify on-disk permissions, nested directory contents, and cleanup.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as BlobStore from "./BlobStore.ts";
import * as SandboxMaterializer from "./SandboxMaterializer.ts";

const withSandboxEnv = <A, E>(
  fn: (ctx: {
    readonly baseDir: string;
    readonly store: BlobStore.BlobStore["Service"];
    readonly materializer: SandboxMaterializer.SandboxMaterializer["Service"];
  }) => Effect.Effect<A, E>,
) =>
  Effect.acquireUseRelease(
    Effect.promise(() =>
      NodeFS.promises.mkdtemp(NodePath.join(NodeOS.tmpdir(), "avalon-sandbox-")),
    ),
    (baseDir) => {
      const blobLayer = BlobStore.layer(NodePath.join(baseDir, "blobs"));
      const combinedLayer = Layer.merge(
        blobLayer,
        SandboxMaterializer.layer.pipe(Layer.provide(blobLayer)),
      );
      return Effect.gen(function* () {
        const store = yield* BlobStore.BlobStore;
        const materializer = yield* SandboxMaterializer.SandboxMaterializer;
        return yield* fn({ baseDir, store, materializer });
      }).pipe(Effect.provide(combinedLayer));
    },
    (baseDir) =>
      Effect.promise(async () => {
        const walkWritable = async (dir: string): Promise<void> => {
          await NodeFS.promises.chmod(dir, 0o700).catch(() => undefined);
          const entries = await NodeFS.promises.readdir(dir).catch(() => []);
          for (const entry of entries) {
            const p = NodePath.join(dir, entry);
            const st = await NodeFS.promises.lstat(p).catch(() => null);
            if (st && !st.isSymbolicLink() && st.isDirectory()) {
              await walkWritable(p);
            }
          }
        };
        await walkWritable(baseDir);
        await NodeFS.promises.rm(baseDir, { recursive: true, force: true }).catch(() => undefined);
      }),
  );

describe("SandboxMaterializer", () => {
  it.effect(
    "materializes nested virtual paths as 0o444 files in 0o555 directories and cleans up",
    () =>
      withSandboxEnv(({ baseDir, store, materializer }) =>
        Effect.gen(function* () {
          const brief = yield* store.put(
            new TextEncoder().encode("# Project Brief\nScope details."),
          );
          const readme = yield* store.put(new TextEncoder().encode("Top-level readme."));
          const targetDir = NodePath.join(baseDir, "turn-sandbox");

          const result = yield* materializer.materialize({
            targetDir,
            entries: [
              { virtualPath: "Clients/Harbourline/Brief.md", sha256: brief.sha256 },
              { virtualPath: "README.md", sha256: readme.sha256 },
            ],
          });

          assert.strictEqual(result.fileCount, 2);
          assert.strictEqual(result.targetDir, NodePath.resolve(targetDir));

          const briefPath = NodePath.join(targetDir, "Clients", "Harbourline", "Brief.md");
          const readmePath = NodePath.join(targetDir, "README.md");

          const content = yield* Effect.promise(() => NodeFS.promises.readFile(briefPath, "utf8"));
          assert.strictEqual(content, "# Project Brief\nScope details.");

          const briefMode =
            (yield* Effect.promise(() => NodeFS.promises.lstat(briefPath))).mode & 0o777;
          const readmeMode =
            (yield* Effect.promise(() => NodeFS.promises.lstat(readmePath))).mode & 0o777;
          const rootMode =
            (yield* Effect.promise(() => NodeFS.promises.lstat(targetDir))).mode & 0o777;
          const subDirMode =
            (yield* Effect.promise(() =>
              NodeFS.promises.lstat(NodePath.join(targetDir, "Clients", "Harbourline")),
            )).mode & 0o777;

          assert.strictEqual(briefMode, 0o444);
          assert.strictEqual(readmeMode, 0o444);
          assert.strictEqual(rootMode, 0o555);
          assert.strictEqual(subDirMode, 0o555);

          yield* materializer.cleanup(targetDir);
          const existsAfterCleanup = yield* Effect.promise(() =>
            NodeFS.promises
              .lstat(targetDir)
              .then(() => true)
              .catch(() => false),
          );
          assert.isFalse(existsAfterCleanup);

          // Cleanup is idempotent on missing directories.
          yield* materializer.cleanup(targetDir);
        }),
      ),
  );

  it.effect("rejects traversal, absolute paths, backslashes, null bytes, and dot segments", () =>
    withSandboxEnv(({ baseDir, store, materializer }) =>
      Effect.gen(function* () {
        const blob = yield* store.put(new TextEncoder().encode("x"));
        const targetDir = NodePath.join(baseDir, "rejected-sandbox");

        const invalidCases: ReadonlyArray<
          readonly [string, SandboxMaterializer.SandboxInvalidPathError["reason"]]
        > = [
          ["", "empty"],
          ["../etc/passwd", "dot_segment"],
          ["docs/../secret.txt", "dot_segment"],
          ["./readme.md", "dot_segment"],
          ["/abs/path.txt", "absolute"],
          ["C:/Windows/win.ini", "absolute"],
          ["a\\b.txt", "backslash"],
          ["a/\0b.txt", "null_byte"],
          ["a//b.txt", "empty_segment"],
          ["a/b/", "empty_segment"],
          ["a/\nb.txt", "control_char"],
        ];

        for (const [virtualPath, expectedReason] of invalidCases) {
          const err = yield* Effect.flip(
            materializer.materialize({
              targetDir,
              entries: [{ virtualPath, sha256: blob.sha256 }],
            }),
          );
          assert.instanceOf(err, SandboxMaterializer.SandboxInvalidPathError);
          assert.strictEqual(err.reason, expectedReason, virtualPath);
        }
      }),
    ),
  );

  it.effect("rejects case-folded collisions and file/directory conflicts before writing", () =>
    withSandboxEnv(({ baseDir, store, materializer }) =>
      Effect.gen(function* () {
        const a = yield* store.put(new TextEncoder().encode("file a"));
        const b = yield* store.put(new TextEncoder().encode("file b"));
        const targetDir = NodePath.join(baseDir, "collision-sandbox");

        const caseCollision = yield* Effect.flip(
          materializer.materialize({
            targetDir,
            entries: [
              { virtualPath: "Report.pdf", sha256: a.sha256 },
              { virtualPath: "report.pdf", sha256: b.sha256 },
            ],
          }),
        );
        assert.instanceOf(caseCollision, SandboxMaterializer.SandboxPathCollisionError);
        assert.strictEqual(caseCollision.kind, "duplicate_file");

        const unicodeCollision = yield* Effect.flip(
          materializer.materialize({
            targetDir,
            entries: [
              { virtualPath: "Café.md", sha256: a.sha256 },
              { virtualPath: "CAFE\u0301.md", sha256: b.sha256 },
            ],
          }),
        );
        assert.instanceOf(unicodeCollision, SandboxMaterializer.SandboxPathCollisionError);
        assert.strictEqual(unicodeCollision.kind, "duplicate_file");

        const fileDirConflict = yield* Effect.flip(
          materializer.materialize({
            targetDir,
            entries: [
              { virtualPath: "Docs", sha256: a.sha256 },
              { virtualPath: "docs/plan.md", sha256: b.sha256 },
            ],
          }),
        );
        assert.instanceOf(fileDirConflict, SandboxMaterializer.SandboxPathCollisionError);
        assert.strictEqual(fileDirConflict.kind, "file_dir_conflict");

        const dirCaseMismatch = yield* Effect.flip(
          materializer.materialize({
            targetDir,
            entries: [
              { virtualPath: "Docs/a.md", sha256: a.sha256 },
              { virtualPath: "docs/b.md", sha256: b.sha256 },
            ],
          }),
        );
        assert.instanceOf(dirCaseMismatch, SandboxMaterializer.SandboxPathCollisionError);
        assert.strictEqual(dirCaseMismatch.kind, "dir_case_mismatch");

        const existsAfterCollision = yield* Effect.promise(() =>
          NodeFS.promises
            .lstat(targetDir)
            .then(() => true)
            .catch(() => false),
        );
        assert.isFalse(existsAfterCollision);
      }),
    ),
  );

  it.effect(
    "isolates materialized files from backing blobs (preserves 0o600 mode and blocks store tampering)",
    () =>
      withSandboxEnv(({ baseDir, store, materializer }) =>
        Effect.gen(function* () {
          const original = new TextEncoder().encode("immutable store payload");
          const stored = yield* store.put(original);
          const blobPath = yield* store.pathFor(stored.sha256);
          const targetDir = NodePath.join(baseDir, "isolated-sandbox");

          const result = yield* materializer.materialize({
            targetDir,
            entries: [{ virtualPath: "Brief.md", sha256: stored.sha256 }],
          });
          const diskPath = result.files[0]!.diskPath;

          const blobMode =
            (yield* Effect.promise(() => NodeFS.promises.lstat(blobPath))).mode & 0o777;
          assert.strictEqual(blobMode, 0o600);

          // Even if a same-uid sandbox process makes the materialized file writable and overwrites it,
          // the backing BlobStore object must remain untouched and pass digest verification.
          yield* Effect.promise(async () => {
            await NodeFS.promises.chmod(diskPath, 0o644);
            await NodeFS.promises.writeFile(diskPath, "tampered sandbox copy");
          });

          const verified = yield* store.get(stored.sha256, { verify: true });
          assert.deepStrictEqual(verified, original);
        }),
      ),
  );

  it.effect("refuses an existing targetDir without modifying its contents", () =>
    withSandboxEnv(({ baseDir, store, materializer }) =>
      Effect.gen(function* () {
        const blob = yield* store.put(new TextEncoder().encode("new data"));
        const existingDir = NodePath.join(baseDir, "already-exists");
        const sentinelPath = NodePath.join(existingDir, "keep.txt");
        yield* Effect.promise(async () => {
          await NodeFS.promises.mkdir(existingDir);
          await NodeFS.promises.writeFile(sentinelPath, "precious");
        });

        const err = yield* Effect.flip(
          materializer.materialize({
            targetDir: existingDir,
            entries: [{ virtualPath: "doc.txt", sha256: blob.sha256 }],
          }),
        );
        assert.instanceOf(err, SandboxMaterializer.SandboxMaterializeError);
        assert.strictEqual(err.operation, "materialize");

        const sentinel = yield* Effect.promise(() =>
          NodeFS.promises.readFile(sentinelPath, "utf8"),
        );
        assert.strictEqual(sentinel, "precious");
      }),
    ),
  );

  it.effect("fails with SandboxMaterializeError when targetDir is a symlink", () =>
    withSandboxEnv(({ baseDir, store, materializer }) =>
      Effect.gen(function* () {
        const blob = yield* store.put(new TextEncoder().encode("data"));
        const realDir = NodePath.join(baseDir, "real-dir");
        const symlinkTarget = NodePath.join(baseDir, "symlink-target");
        yield* Effect.promise(async () => {
          await NodeFS.promises.mkdir(realDir);
          await NodeFS.promises.symlink(realDir, symlinkTarget);
        });

        const err = yield* Effect.flip(
          materializer.materialize({
            targetDir: symlinkTarget,
            entries: [{ virtualPath: "doc.txt", sha256: blob.sha256 }],
          }),
        );
        assert.instanceOf(err, SandboxMaterializer.SandboxMaterializeError);
        assert.strictEqual(err.operation, "materialize");

        const linkStillExists = yield* Effect.promise(() =>
          NodeFS.promises
            .lstat(symlinkTarget)
            .then((st) => st.isSymbolicLink())
            .catch(() => false),
        );
        assert.isTrue(linkStillExists);
      }),
    ),
  );

  it.effect("cleans up partial targetDir tree if materialization fails partway through", () =>
    withSandboxEnv(({ baseDir, store }) =>
      Effect.gen(function* () {
        const first = yield* store.put(new TextEncoder().encode("first file"));
        const second = yield* store.put(new TextEncoder().encode("second file"));
        const targetDir = NodePath.join(baseDir, "partial-failure-sandbox");

        const flakyStoreLayer = Layer.succeed(
          BlobStore.BlobStore,
          BlobStore.BlobStore.of({
            ...store,
            pathFor: (sha256) =>
              sha256 === second.sha256
                ? Effect.succeed(NodePath.join(baseDir, "missing-blob-during-copy"))
                : store.pathFor(sha256),
          }),
        );
        const flakyMaterializerLayer = Layer.fresh(SandboxMaterializer.layer).pipe(
          Layer.provide(flakyStoreLayer),
        );

        const err = yield* Effect.flip(
          Effect.gen(function* () {
            const flakyMaterializer = yield* SandboxMaterializer.SandboxMaterializer;
            return yield* flakyMaterializer.materialize({
              targetDir,
              entries: [
                { virtualPath: "nested/first.txt", sha256: first.sha256 },
                { virtualPath: "nested/second.txt", sha256: second.sha256 },
              ],
            });
          }).pipe(Effect.provide(flakyMaterializerLayer)),
        );
        assert.instanceOf(err, SandboxMaterializer.SandboxMaterializeError);
        assert.strictEqual(err.operation, "materialize");

        const existsAfterFailure = yield* Effect.promise(() =>
          NodeFS.promises
            .lstat(targetDir)
            .then(() => true)
            .catch(() => false),
        );
        assert.isFalse(existsAfterFailure);
      }),
    ),
  );
});
