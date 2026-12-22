// oxlint-disable effecttsgo/node-builtin-import -- content-addressed storage needs O_NOFOLLOW, O_EXCL, lstat, and fsync, which Effect's FileSystem lacks.
import { STORED_ID } from "@t3tools/contracts";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import { ServerConfig } from "../../config.ts";

const SHA256_PATTERN = /^[0-9a-f]{64}$/;
const SHARD_PATTERN = /^[0-9a-f]{2}$/;
const TEMP_PREFIX = ".blob-tmp-";
const DEFAULT_GC_MIN_AGE_MS = 5 * 60_000;
const GC_LOCK_PERMITS = 64;

const { O_CREAT, O_EXCL, O_NOFOLLOW, O_NONBLOCK, O_RDONLY, O_WRONLY } = NodeFS.constants;

export class BlobInvalidHashError extends Schema.TaggedError<BlobInvalidHashError>()(
  "BlobInvalidHashError",
  {
    sha256Length: Schema.Number,
  },
) {
  override get message(): string {
    return `Invalid SHA-256 blob hash (expected 64 lowercase hex characters, got length ${this.sha256Length}).`;
  }
}

export class BlobNotFoundError extends Schema.TaggedError<BlobNotFoundError>()(
  "BlobNotFoundError",
  {
    sha256: Schema.String,
  },
) {
  override get message(): string {
    return `Blob not found: ${this.sha256}`;
  }
}

export class BlobCorruptError extends Schema.TaggedError<BlobCorruptError>()("BlobCorruptError", {
  sha256: Schema.String,
  reason: Schema.Literals(["digest_mismatch", "symlink", "not_regular_file"]),
}) {
  override get message(): string {
    return `Blob ${this.sha256} is corrupt (${this.reason}).`;
  }
}

export class BlobStorageError extends Schema.TaggedError<BlobStorageError>()("BlobStorageError", {
  operation: Schema.Literals(["put", "putFile", "get", "stat", "pathFor", "deleteUnreferenced"]),
  cause: Schema.Defect(),
}) {
  override get message(): string {
    return `Blob store ${this.operation} operation failed.`;
  }
}

export type BlobStoreError =
  | BlobInvalidHashError
  | BlobNotFoundError
  | BlobCorruptError
  | BlobStorageError;

export interface BlobPutResult {
  readonly sha256: string;
  readonly bytes: number;
  readonly created: boolean;
}

export interface BlobStatResult {
  readonly sha256: string;
  readonly bytes: number;
  readonly mtimeMs: number;
}

export interface BlobGcResult {
  readonly deletedBlobs: number;
  readonly deletedTemps: number;
  readonly reclaimedBytes: number;
  readonly skippedYoung: number;
}

export class BlobStore extends Context.Service<
  BlobStore,
  {
    readonly put: (
      bytes: Uint8Array,
    ) => Effect.Effect<BlobPutResult, BlobCorruptError | BlobStorageError>;
    /** `put` for a regular file on disk, hashed while it streams in: never whole in memory. */
    readonly putFile: (
      sourcePath: string,
    ) => Effect.Effect<BlobPutResult, BlobCorruptError | BlobStorageError>;
    readonly get: (
      sha256: string,
      options?: { readonly verify?: boolean },
    ) => Effect.Effect<Uint8Array, BlobStoreError>;
    readonly has: (
      sha256: string,
    ) => Effect.Effect<boolean, BlobInvalidHashError | BlobCorruptError | BlobStorageError>;
    readonly stat: (sha256: string) => Effect.Effect<BlobStatResult, BlobStoreError>;
    readonly pathFor: (sha256: string) => Effect.Effect<string, BlobStoreError>;
    readonly deleteUnreferenced: (
      referencedHashes: ReadonlySet<string>,
      options?: { readonly minAgeMs?: number },
    ) => Effect.Effect<BlobGcResult, BlobStorageError>;
  }
>()("t3/avalon/storage/BlobStore") {}

const errnoCode = (cause: unknown): string | undefined =>
  typeof cause === "object" && cause !== null && "code" in cause && typeof cause.code === "string"
    ? cause.code
    : undefined;

// macOS/BSD may report EMLINK instead of ELOOP when O_NOFOLLOW hits a symlink.
const isSymlinkOpenErrno = (code: string | undefined): boolean =>
  code === "ELOOP" || code === "EMLINK";

const validateSha256 = (sha256: string): Effect.Effect<string, BlobInvalidHashError> =>
  SHA256_PATTERN.test(sha256)
    ? Effect.succeed(sha256)
    : Effect.fail(new BlobInvalidHashError({ sha256Length: sha256.length }));

const blobLocations = (rootDir: string, sha256: string) => {
  const shard = sha256.slice(0, 2);
  const shardDir = NodePath.join(rootDir, shard);
  const blobPath = NodePath.join(shardDir, sha256);
  return { shard, shardDir, blobPath };
};

const fsyncDirectory = async (dirPath: string): Promise<void> => {
  let dirHandle: NodeFS.promises.FileHandle | undefined;
  try {
    dirHandle = await NodeFS.promises.open(dirPath, O_RDONLY);
    await dirHandle.sync();
  } catch (cause) {
    // Windows and some filesystems do not support fsync on directory descriptors.
    const code = errnoCode(cause);
    if (code === "EINVAL" || code === "EBADF" || code === "EPERM" || code === "EISDIR") {
      return;
    }
    throw cause;
  } finally {
    if (dirHandle !== undefined) {
      await dirHandle.close().catch(() => undefined);
    }
  }
};

// Internal helper covered by its calling operation's span.
const verifyShardDirectory = Effect.fnUntraced(function* (
  shardDir: string,
  sha256: string,
  operation: "put" | "putFile" | "get" | "stat" | "pathFor",
) {
  const st = yield* Effect.tryPromise({
    try: async () => {
      try {
        return await NodeFS.promises.lstat(shardDir);
      } catch (cause) {
        if (errnoCode(cause) === "ENOENT") return null;
        throw cause;
      }
    },
    catch: (cause) => new BlobStorageError({ operation, cause }),
  });
  if (st === null) return false;
  if (st.isSymbolicLink()) {
    return yield* new BlobCorruptError({ sha256, reason: "symlink" });
  }
  if (!st.isDirectory()) {
    return yield* new BlobCorruptError({ sha256, reason: "not_regular_file" });
  }
  return true;
});

// Internal helper covered by BlobStore.get / BlobStore.pathFor spans.
const openBlobNoFollow = Effect.fnUntraced(function* (
  rootDir: string,
  sha256: string,
  operation: "get" | "pathFor",
): Effect.fn.Return<
  {
    readonly handle: NodeFS.promises.FileHandle;
    readonly blobPath: string;
  },
  BlobStoreError
> {
  yield* validateSha256(sha256);
  const { shardDir, blobPath } = blobLocations(rootDir, sha256);
  const shardExists = yield* verifyShardDirectory(shardDir, sha256, operation);
  if (!shardExists) {
    return yield* new BlobNotFoundError({ sha256 });
  }
  const handle = yield* Effect.tryPromise({
    try: () => NodeFS.promises.open(blobPath, O_RDONLY | O_NOFOLLOW | O_NONBLOCK),
    catch: (cause) => {
      const code = errnoCode(cause);
      if (code === "ENOENT") return new BlobNotFoundError({ sha256 });
      if (isSymlinkOpenErrno(code)) {
        return new BlobCorruptError({ sha256, reason: "symlink" });
      }
      return new BlobStorageError({ operation, cause });
    },
  });
  const st = yield* Effect.tryPromise({
    try: () => handle.stat(),
    catch: (cause) => new BlobStorageError({ operation, cause }),
  }).pipe(Effect.onError(() => Effect.promise(() => handle.close().catch(() => undefined))));
  if (!st.isFile()) {
    yield* Effect.promise(() => handle.close().catch(() => undefined));
    return yield* new BlobCorruptError({ sha256, reason: "not_regular_file" });
  }
  return { handle, blobPath };
});
// Opened only as an acquire: an interrupted open still closes, and Node 26 fails the process on
// a FileHandle that garbage collection closes.
const closeBlob = ({ handle }: { readonly handle: NodeFS.promises.FileHandle }) =>
  Effect.promise(() => handle.close().catch(() => undefined));

const matchesContent = async (
  handle: NodeFS.promises.FileHandle,
  sha256: string,
  bytes: number,
) => {
  const stat = await handle.stat();
  if (!stat.isFile() || stat.size !== bytes) return false;
  const hash = NodeCrypto.createHash("sha256");
  for await (const chunk of handle.createReadStream({ autoClose: false }))
    hash.update(chunk as Buffer);
  return hash.digest("hex") === sha256;
};

/** Verify an existing store file without buffering the attachment or following a replacement link. */
export const matchesStoredFile = (path: string, sha256: string, bytes: number) =>
  Effect.tryPromise({
    try: async () => {
      const handle = await NodeFS.promises.open(path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
      try {
        return await matchesContent(handle, sha256, bytes);
      } finally {
        await handle.close();
      }
    },
    catch: (cause) => new BlobStorageError({ operation: "get", cause }),
  }).pipe(Effect.orElseSucceed(() => false));

const make = Effect.fnUntraced(function* (rootDir: string) {
  const resolvedRoot = NodePath.resolve(rootDir);
  const gcLock = yield* Semaphore.make(GC_LOCK_PERMITS);

  const put = Effect.fn("BlobStore.put")(function* (bytes: Uint8Array) {
    return yield* gcLock.withPermits(1)(
      Effect.gen(function* () {
        const sha256 = NodeCrypto.createHash("sha256").update(bytes).digest("hex");
        const { shardDir, blobPath } = blobLocations(resolvedRoot, sha256);

        const shardExists = yield* verifyShardDirectory(shardDir, sha256, "put");
        if (!shardExists) {
          yield* Effect.tryPromise({
            try: async () => {
              await NodeFS.promises.mkdir(shardDir, { recursive: true, mode: 0o700 });
              await fsyncDirectory(resolvedRoot);
              await fsyncDirectory(shardDir);
            },
            catch: (cause) => new BlobStorageError({ operation: "put", cause }),
          });
        }

        const existing = yield* Effect.tryPromise({
          try: async () => {
            try {
              return await NodeFS.promises.lstat(blobPath);
            } catch (cause) {
              if (errnoCode(cause) === "ENOENT") return null;
              throw cause;
            }
          },
          catch: (cause) => new BlobStorageError({ operation: "put", cause }),
        });

        if (existing !== null) {
          if (existing.isSymbolicLink()) {
            return yield* new BlobCorruptError({ sha256, reason: "symlink" });
          }
          if (!existing.isFile()) {
            return yield* new BlobCorruptError({ sha256, reason: "not_regular_file" });
          }
          // A pathname is not proof of content. Only extend the GC grace period on a verified hit.
          const valid = yield* Effect.tryPromise({
            try: async () => {
              const handle = await NodeFS.promises.open(
                blobPath,
                O_RDONLY | O_NOFOLLOW | O_NONBLOCK,
              );
              try {
                if (!(await matchesContent(handle, sha256, bytes.byteLength))) return false;
                // oxlint-disable-next-line effecttsgo/global-date-in-effect -- GC compares host filesystem mtimes.
                const now = new Date(Date.now());
                await handle.utimes(now, now);
                return true;
              } finally {
                await handle.close();
              }
            },
            catch: (cause) =>
              isSymlinkOpenErrno(errnoCode(cause))
                ? new BlobCorruptError({ sha256, reason: "symlink" })
                : new BlobStorageError({ operation: "put", cause }),
          });
          if (valid) return { sha256, bytes: bytes.byteLength, created: false };
        }

        const tempPath = NodePath.join(
          shardDir,
          `${TEMP_PREFIX}${sha256}-${NodeCrypto.randomBytes(8).toString("hex")}`,
        );

        yield* Effect.tryPromise({
          try: async () => {
            let handle: NodeFS.promises.FileHandle | undefined;
            let renamed = false;
            try {
              handle = await NodeFS.promises.open(tempPath, O_WRONLY | O_CREAT | O_EXCL, 0o600);
              await handle.writeFile(bytes);
              await handle.sync();
              await handle.close();
              handle = undefined;
              await NodeFS.promises.rename(tempPath, blobPath);
              renamed = true;
              await fsyncDirectory(shardDir);
            } finally {
              if (handle !== undefined) {
                await handle.close().catch(() => undefined);
              }
              if (!renamed) {
                await NodeFS.promises.unlink(tempPath).catch(() => undefined);
              }
            }
          },
          catch: (cause) => new BlobStorageError({ operation: "put", cause }),
        });

        return { sha256, bytes: bytes.byteLength, created: true };
      }),
    );
  });

  const putFile = Effect.fn("BlobStore.putFile")(function* (sourcePath: string) {
    const fail = (cause: unknown) => new BlobStorageError({ operation: "putFile", cause });
    return yield* gcLock.withPermits(1)(
      Effect.gen(function* () {
        yield* Effect.tryPromise({
          try: () => NodeFS.promises.mkdir(resolvedRoot, { recursive: true, mode: 0o700 }),
          catch: fail,
        });
        // In the root, not a shard: the hash is known only once every byte has streamed through.
        const tempPath = NodePath.join(
          resolvedRoot,
          `${TEMP_PREFIX}${NodeCrypto.randomBytes(8).toString("hex")}`,
        );
        const dropTemp = Effect.promise(() =>
          NodeFS.promises.unlink(tempPath).catch(() => undefined),
        );
        const streamed = yield* Effect.tryPromise({
          try: async () => {
            let source: NodeFS.promises.FileHandle | undefined;
            let temp: NodeFS.promises.FileHandle | undefined;
            try {
              source = await NodeFS.promises.open(sourcePath, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
              if (!(await source.stat()).isFile())
                throw Object.assign(new Error("Not a regular file."), { code: "EINVAL" });
              temp = await NodeFS.promises.open(tempPath, O_WRONLY | O_CREAT | O_EXCL, 0o600);
              const hash = NodeCrypto.createHash("sha256");
              let bytes = 0;
              for await (const chunk of source.createReadStream({ autoClose: false })) {
                const data = chunk as Buffer;
                hash.update(data);
                for (let at = 0; at < data.byteLength;) {
                  at += (await temp.write(data, at, data.byteLength - at)).bytesWritten;
                }
                bytes += data.byteLength;
              }
              await temp.sync();
              return { sha256: hash.digest("hex"), bytes };
            } finally {
              await temp?.close().catch(() => undefined);
              await source?.close().catch(() => undefined);
            }
          },
          catch: fail,
        }).pipe(Effect.onError(() => dropTemp));
        const { sha256 } = streamed;
        const { shardDir, blobPath } = blobLocations(resolvedRoot, sha256);
        const placed = yield* Effect.gen(function* () {
          if (!(yield* verifyShardDirectory(shardDir, sha256, "putFile")))
            yield* Effect.tryPromise({
              try: async () => {
                await NodeFS.promises.mkdir(shardDir, { recursive: true, mode: 0o700 });
                await fsyncDirectory(resolvedRoot);
              },
              catch: fail,
            });
          const existing = yield* Effect.tryPromise({
            try: () =>
              NodeFS.promises.lstat(blobPath).catch((cause: unknown) => {
                if (errnoCode(cause) === "ENOENT") return null;
                throw cause;
              }),
            catch: fail,
          });
          if (existing !== null) {
            if (existing.isSymbolicLink())
              return yield* new BlobCorruptError({ sha256, reason: "symlink" });
            if (!existing.isFile())
              return yield* new BlobCorruptError({ sha256, reason: "not_regular_file" });
          }
          // The streamed temp is already hashed and synced. Publish it atomically even on a hit:
          // this repairs same-size corruption without reading either large file a second time.
          yield* Effect.tryPromise({
            try: async () => {
              await NodeFS.promises.rename(tempPath, blobPath);
              await fsyncDirectory(shardDir);
            },
            catch: fail,
          });
          return { sha256, bytes: streamed.bytes, created: existing === null };
        }).pipe(Effect.onError(() => dropTemp));
        return placed;
      }),
    );
  });

  const get = Effect.fn("BlobStore.get")(function* (
    sha256: string,
    options?: { readonly verify?: boolean },
  ) {
    const buffer = yield* Effect.acquireUseRelease(
      openBlobNoFollow(resolvedRoot, sha256, "get"),
      ({ handle }) =>
        Effect.tryPromise({
          try: () => handle.readFile(),
          catch: (cause) => new BlobStorageError({ operation: "get", cause }),
        }),
      closeBlob,
    );

    const bytes = new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
    if (options?.verify === true) {
      const actual = NodeCrypto.createHash("sha256").update(bytes).digest("hex");
      if (actual !== sha256) {
        return yield* new BlobCorruptError({ sha256, reason: "digest_mismatch" });
      }
    }
    return bytes;
  });

  const stat = Effect.fn("BlobStore.stat")(function* (sha256: string) {
    yield* validateSha256(sha256);
    const { shardDir, blobPath } = blobLocations(resolvedRoot, sha256);
    const shardExists = yield* verifyShardDirectory(shardDir, sha256, "stat");
    if (!shardExists) {
      return yield* new BlobNotFoundError({ sha256 });
    }
    const st = yield* Effect.tryPromise({
      try: () => NodeFS.promises.lstat(blobPath),
      catch: (cause) =>
        errnoCode(cause) === "ENOENT"
          ? new BlobNotFoundError({ sha256 })
          : new BlobStorageError({ operation: "stat", cause }),
    });
    if (st.isSymbolicLink()) {
      return yield* new BlobCorruptError({ sha256, reason: "symlink" });
    }
    if (!st.isFile()) {
      return yield* new BlobCorruptError({ sha256, reason: "not_regular_file" });
    }
    return { sha256, bytes: st.size, mtimeMs: st.mtimeMs };
  });

  const has = Effect.fn("BlobStore.has")(function* (sha256: string) {
    return yield* stat(sha256).pipe(
      Effect.as(true),
      Effect.catchTags({
        BlobNotFoundError: () => Effect.succeed(false),
      }),
    );
  });

  const pathFor = Effect.fn("BlobStore.pathFor")(function* (sha256: string) {
    return yield* Effect.acquireUseRelease(
      openBlobNoFollow(resolvedRoot, sha256, "pathFor"),
      ({ blobPath }) => Effect.succeed(blobPath),
      closeBlob,
    );
  });

  const deleteUnreferenced = Effect.fn("BlobStore.deleteUnreferenced")(function* (
    referencedHashes: ReadonlySet<string>,
    options?: { readonly minAgeMs?: number },
  ) {
    return yield* gcLock.withPermits(GC_LOCK_PERMITS)(
      Effect.gen(function* () {
        const minAgeMs = Math.max(0, options?.minAgeMs ?? DEFAULT_GC_MIN_AGE_MS);
        // oxlint-disable-next-line effecttsgo/global-date-in-effect -- host filesystem mtimeMs uses host wall clock, not Effect TestClock.
        const nowMs = Date.now();

        return yield* Effect.tryPromise({
          try: async (): Promise<BlobGcResult> => {
            let deletedBlobs = 0;
            let deletedTemps = 0;
            let reclaimedBytes = 0;
            let skippedYoung = 0;

            let shards: ReadonlyArray<string>;
            try {
              shards = await NodeFS.promises.readdir(resolvedRoot);
            } catch (cause) {
              if (errnoCode(cause) === "ENOENT") {
                return { deletedBlobs, deletedTemps, reclaimedBytes, skippedYoung };
              }
              throw cause;
            }

            for (const shard of shards) {
              // A streamed put stages in the root: collected once old, like a shard's temps.
              if (shard.startsWith(TEMP_PREFIX)) {
                const tempPath = NodePath.join(resolvedRoot, shard);
                let tempStat: NodeFS.Stats;
                try {
                  tempStat = await NodeFS.promises.lstat(tempPath);
                } catch (cause) {
                  if (errnoCode(cause) === "ENOENT") continue;
                  throw cause;
                }
                if (!tempStat.isFile()) continue;
                if (nowMs - tempStat.mtimeMs < minAgeMs) {
                  skippedYoung += 1;
                  continue;
                }
                try {
                  await NodeFS.promises.unlink(tempPath);
                } catch (cause) {
                  if (errnoCode(cause) === "ENOENT") continue;
                  throw cause;
                }
                deletedTemps += 1;
                reclaimedBytes += tempStat.size;
                continue;
              }
              if (!SHARD_PATTERN.test(shard)) continue;
              const shardDir = NodePath.join(resolvedRoot, shard);
              let shardStat: NodeFS.Stats;
              try {
                shardStat = await NodeFS.promises.lstat(shardDir);
              } catch (cause) {
                if (errnoCode(cause) === "ENOENT") continue;
                throw cause;
              }
              if (shardStat.isSymbolicLink() || !shardStat.isDirectory()) continue;

              const entries = await NodeFS.promises.readdir(shardDir);
              for (const entry of entries) {
                const entryPath = NodePath.join(shardDir, entry);
                let entryStat: NodeFS.Stats;
                try {
                  entryStat = await NodeFS.promises.lstat(entryPath);
                } catch (cause) {
                  if (errnoCode(cause) === "ENOENT") continue;
                  throw cause;
                }
                if (entryStat.isSymbolicLink() || !entryStat.isFile()) continue;

                const ageMs = nowMs - entryStat.mtimeMs;
                const isTemp = entry.startsWith(TEMP_PREFIX);
                const isBlob = SHA256_PATTERN.test(entry) && entry.startsWith(shard);

                if (!isTemp && !isBlob) continue;
                if (isBlob && referencedHashes.has(entry)) continue;

                if (ageMs < minAgeMs) {
                  skippedYoung += 1;
                  continue;
                }

                try {
                  await NodeFS.promises.unlink(entryPath);
                } catch (cause) {
                  if (errnoCode(cause) === "ENOENT") continue;
                  throw cause;
                }

                if (isTemp) {
                  deletedTemps += 1;
                } else {
                  deletedBlobs += 1;
                }
                reclaimedBytes += entryStat.size;
              }
            }

            return { deletedBlobs, deletedTemps, reclaimedBytes, skippedYoung };
          },
          catch: (cause) => new BlobStorageError({ operation: "deleteUnreferenced", cause }),
        });
      }),
    );
  });

  return BlobStore.of({ put, putFile, get, has, stat, pathFor, deleteUnreferenced });
});

export const layer = (rootDir: string) => Layer.effect(BlobStore, make(rootDir));

/** The host's one blob store, under its state folder. */
export const hostBlobsDir = (stateDir: string) =>
  NodePath.join(stateDir, STORED_ID.folder, "blobs");
export const hostLayer = Layer.unwrap(
  Effect.map(ServerConfig, (config) => layer(hostBlobsDir(config.stateDir))),
);
