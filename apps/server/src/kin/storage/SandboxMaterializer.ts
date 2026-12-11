// @effect-diagnostics nodeBuiltinImport:off -- sandbox materialization needs COPYFILE_FICLONE, COPYFILE_EXCL, lstat, and chmod 0o444/0o555, which Effect's FileSystem lacks.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { MAX_DEPTH, nameKey } from "../files/names.ts";
import * as BlobStore from "./BlobStore.ts";

const SEGMENT_BYTES = 255;
const FILE_READONLY_MODE = 0o444;
const DIR_READONLY_MODE = 0o555;
const DIR_WRITABLE_MODE = 0o700;

export class SandboxInvalidPathError extends Schema.TaggedError<SandboxInvalidPathError>()(
  "SandboxInvalidPathError",
  {
    virtualPath: Schema.String,
    reason: Schema.Literals([
      "empty",
      "absolute",
      "backslash",
      "null_byte",
      "control_char",
      "dot_segment",
      "empty_segment",
      "segment_too_long",
      "too_deep",
    ]),
  },
) {
  override get message(): string {
    return `Invalid sandbox virtual path (${this.reason}): ${this.virtualPath}`;
  }
}

export class SandboxPathCollisionError extends Schema.TaggedError<SandboxPathCollisionError>()(
  "SandboxPathCollisionError",
  {
    virtualPath: Schema.String,
    collidingPath: Schema.String,
    kind: Schema.Literals(["duplicate_file", "file_dir_conflict", "dir_case_mismatch"]),
  },
) {
  override get message(): string {
    return `Sandbox path collision (${this.kind}) between '${this.virtualPath}' and '${this.collidingPath}'.`;
  }
}

export class SandboxMaterializeError extends Schema.TaggedError<SandboxMaterializeError>()(
  "SandboxMaterializeError",
  {
    operation: Schema.Literals(["materialize", "cleanup"]),
    targetDir: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Sandbox ${this.operation} failed for '${this.targetDir}'.`;
  }
}

export interface SandboxEntry {
  readonly virtualPath: string;
  readonly sha256: string;
}

export interface MaterializedFile {
  readonly virtualPath: string;
  readonly diskPath: string;
  readonly sha256: string;
}

export interface SandboxMaterializeResult {
  readonly targetDir: string;
  readonly fileCount: number;
  readonly files: ReadonlyArray<MaterializedFile>;
}

export class SandboxMaterializer extends Context.Service<
  SandboxMaterializer,
  {
    readonly materialize: (input: {
      readonly targetDir: string;
      readonly entries: ReadonlyArray<SandboxEntry>;
    }) => Effect.Effect<
      SandboxMaterializeResult,
      | SandboxInvalidPathError
      | SandboxPathCollisionError
      | SandboxMaterializeError
      | BlobStore.BlobStoreError
    >;
    readonly cleanup: (targetDir: string) => Effect.Effect<void, SandboxMaterializeError>;
  }
>()("t3/kin/storage/SandboxMaterializer") {}

const errnoCode = (cause: unknown): string | undefined =>
  typeof cause === "object" && cause !== null && "code" in cause && typeof cause.code === "string"
    ? cause.code
    : undefined;

const parseVirtualPath = (
  virtualPath: string,
): Effect.Effect<ReadonlyArray<string>, SandboxInvalidPathError> => {
  if (virtualPath.length === 0) {
    return Effect.fail(new SandboxInvalidPathError({ virtualPath, reason: "empty" }));
  }
  if (virtualPath.includes("\0")) {
    return Effect.fail(new SandboxInvalidPathError({ virtualPath, reason: "null_byte" }));
  }
  if (virtualPath.includes("\\")) {
    return Effect.fail(new SandboxInvalidPathError({ virtualPath, reason: "backslash" }));
  }
  if (virtualPath.startsWith("/") || /^[A-Za-z]:/.test(virtualPath)) {
    return Effect.fail(new SandboxInvalidPathError({ virtualPath, reason: "absolute" }));
  }
  if (/\p{Cc}/u.test(virtualPath)) {
    return Effect.fail(new SandboxInvalidPathError({ virtualPath, reason: "control_char" }));
  }

  const segments = virtualPath.split("/");
  if (segments.length > MAX_DEPTH) {
    return Effect.fail(new SandboxInvalidPathError({ virtualPath, reason: "too_deep" }));
  }

  for (const segment of segments) {
    if (segment.length === 0) {
      return Effect.fail(new SandboxInvalidPathError({ virtualPath, reason: "empty_segment" }));
    }
    if (segment === "." || segment === "..") {
      return Effect.fail(new SandboxInvalidPathError({ virtualPath, reason: "dot_segment" }));
    }
    if (Buffer.byteLength(segment, "utf8") > SEGMENT_BYTES) {
      return Effect.fail(new SandboxInvalidPathError({ virtualPath, reason: "segment_too_long" }));
    }
  }

  return Effect.succeed(segments);
};

// Internal validation helper covered by SandboxMaterializer.materialize span.
const validateEntries = Effect.fnUntraced(function* (
  entries: ReadonlyArray<SandboxEntry>,
): Effect.fn.Return<
  ReadonlyArray<{
    readonly virtualPath: string;
    readonly segments: ReadonlyArray<string>;
    readonly sha256: string;
  }>,
  SandboxInvalidPathError | SandboxPathCollisionError
> {
  const fileKeys = new Map<string, string>();
  const dirKeys = new Map<string, { readonly rawPrefix: string; readonly virtualPath: string }>();
  const validated: Array<{
    readonly virtualPath: string;
    readonly segments: ReadonlyArray<string>;
    readonly sha256: string;
  }> = [];

  for (const entry of entries) {
    const segments = yield* parseVirtualPath(entry.virtualPath);
    const folded = segments.map(nameKey);

    for (let i = 0; i < folded.length - 1; i += 1) {
      const dirKey = folded.slice(0, i + 1).join("/");
      const rawPrefix = segments.slice(0, i + 1).join("/");
      const existingFile = fileKeys.get(dirKey);
      if (existingFile !== undefined) {
        return yield* new SandboxPathCollisionError({
          virtualPath: entry.virtualPath,
          collidingPath: existingFile,
          kind: "file_dir_conflict",
        });
      }
      const existingDir = dirKeys.get(dirKey);
      if (existingDir === undefined) {
        dirKeys.set(dirKey, { rawPrefix, virtualPath: entry.virtualPath });
      } else if (existingDir.rawPrefix !== rawPrefix) {
        return yield* new SandboxPathCollisionError({
          virtualPath: entry.virtualPath,
          collidingPath: existingDir.virtualPath,
          kind: "dir_case_mismatch",
        });
      }
    }

    const fileKey = folded.join("/");
    const existingFile = fileKeys.get(fileKey);
    if (existingFile !== undefined) {
      return yield* new SandboxPathCollisionError({
        virtualPath: entry.virtualPath,
        collidingPath: existingFile,
        kind: "duplicate_file",
      });
    }
    const existingDir = dirKeys.get(fileKey);
    if (existingDir !== undefined) {
      return yield* new SandboxPathCollisionError({
        virtualPath: entry.virtualPath,
        collidingPath: existingDir.virtualPath,
        kind: "file_dir_conflict",
      });
    }

    fileKeys.set(fileKey, entry.virtualPath);
    validated.push({
      virtualPath: entry.virtualPath,
      segments,
      sha256: entry.sha256,
    });
  }

  return validated;
});

const copyReadOnly = async (sourcePath: string, diskPath: string): Promise<void> => {
  await NodeFS.promises.copyFile(
    sourcePath,
    diskPath,
    NodeFS.constants.COPYFILE_EXCL | NodeFS.constants.COPYFILE_FICLONE,
  );
  await NodeFS.promises.chmod(diskPath, FILE_READONLY_MODE);
};

const restoreWritableDirs = async (dirPath: string): Promise<void> => {
  await NodeFS.promises.chmod(dirPath, DIR_WRITABLE_MODE);
  const children = await NodeFS.promises.readdir(dirPath);
  for (const child of children) {
    const childPath = NodePath.join(dirPath, child);
    let st: NodeFS.Stats;
    try {
      st = await NodeFS.promises.lstat(childPath);
    } catch (cause) {
      if (errnoCode(cause) === "ENOENT") continue;
      throw cause;
    }
    if (!st.isSymbolicLink() && st.isDirectory()) {
      await restoreWritableDirs(childPath);
    }
  }
};

const cleanupTargetDir = async (resolvedTarget: string): Promise<void> => {
  let st: NodeFS.Stats;
  try {
    st = await NodeFS.promises.lstat(resolvedTarget);
  } catch (cause) {
    if (errnoCode(cause) === "ENOENT") return;
    throw cause;
  }
  if (st.isSymbolicLink()) {
    await NodeFS.promises.unlink(resolvedTarget);
    return;
  }
  if (st.isDirectory()) {
    await restoreWritableDirs(resolvedTarget);
  }
  await NodeFS.promises.rm(resolvedTarget, { recursive: true, force: true });
};

const make = Effect.gen(function* () {
  const blobStore = yield* BlobStore.BlobStore;

  const materialize = Effect.fn("SandboxMaterializer.materialize")(function* (input: {
    readonly targetDir: string;
    readonly entries: ReadonlyArray<SandboxEntry>;
  }) {
    const resolvedTarget = NodePath.resolve(input.targetDir);
    const validated = yield* validateEntries(input.entries);

    const resolvedEntries: Array<{
      readonly virtualPath: string;
      readonly segments: ReadonlyArray<string>;
      readonly sha256: string;
      readonly sourcePath: string;
    }> = [];
    for (const entry of validated) {
      const sourcePath = yield* blobStore.pathFor(entry.sha256);
      resolvedEntries.push({ ...entry, sourcePath });
    }

    const files = yield* Effect.tryPromise({
      try: async (): Promise<ReadonlyArray<MaterializedFile>> => {
        // Require a fresh targetDir (non-recursive mkdir) so symlinks and pre-existing trees are refused.
        await NodeFS.promises.mkdir(resolvedTarget, { mode: DIR_WRITABLE_MODE });
        const createdTarget = true;

        try {
          const dirsToLock = new Set<string>();
          const materialized: Array<MaterializedFile> = [];

          for (const entry of resolvedEntries) {
            let currentDir = resolvedTarget;
            for (let i = 0; i < entry.segments.length - 1; i += 1) {
              currentDir = NodePath.join(currentDir, entry.segments[i]!);
              if (!dirsToLock.has(currentDir)) {
                await NodeFS.promises.mkdir(currentDir, { mode: DIR_WRITABLE_MODE });
                dirsToLock.add(currentDir);
              }
            }
            const diskPath = NodePath.join(currentDir, entry.segments[entry.segments.length - 1]!);
            await copyReadOnly(entry.sourcePath, diskPath);
            materialized.push({
              virtualPath: entry.virtualPath,
              diskPath,
              sha256: entry.sha256,
            });
          }

          // Lock deepest subdirectories first so parent dirs stay writable while chmodding children.
          const sortedDirs = Array.from(dirsToLock).toSorted((a, b) => b.length - a.length);
          for (const dir of sortedDirs) {
            await NodeFS.promises.chmod(dir, DIR_READONLY_MODE);
          }
          await NodeFS.promises.chmod(resolvedTarget, DIR_READONLY_MODE);

          return materialized;
        } catch (cause) {
          if (createdTarget) {
            await cleanupTargetDir(resolvedTarget).catch(() => undefined);
          }
          throw cause;
        }
      },
      catch: (cause) =>
        new SandboxMaterializeError({
          operation: "materialize",
          targetDir: resolvedTarget,
          cause,
        }),
    });

    return {
      targetDir: resolvedTarget,
      fileCount: files.length,
      files,
    };
  });

  const cleanup = Effect.fn("SandboxMaterializer.cleanup")(function* (targetDir: string) {
    const resolvedTarget = NodePath.resolve(targetDir);
    yield* Effect.tryPromise({
      try: () => cleanupTargetDir(resolvedTarget),
      catch: (cause) =>
        new SandboxMaterializeError({
          operation: "cleanup",
          targetDir: resolvedTarget,
          cause,
        }),
    });
  });

  return SandboxMaterializer.of({ materialize, cleanup });
});

export const layer = Layer.effect(SandboxMaterializer, make);
