// @effect-diagnostics nodeBuiltinImport:off -- opens directories and files with O_NOFOLLOW/O_DIRECTORY/O_NONBLOCK descriptors and verifies fstat dev/ino identity.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import type { AssetResource } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import * as ServerConfig from "../config.ts";

export type ContainedFileRefusalCode =
  | "not_absolute"
  | "traversal"
  | "outside_root"
  | "symlink"
  | "not_found"
  | "not_regular_file"
  | "hard_link"
  | "too_large"
  | "changed"
  | "unreadable";

export type ContainedFileResult =
  | {
      readonly _tag: "ok";
      readonly bytes: Uint8Array;
      readonly realPath: string;
    }
  | {
      readonly _tag: "refused";
      readonly code: ContainedFileRefusalCode;
    };

export interface ReadContainedFileOptions {
  /**
   * Allowed roots; paths must stay inside one without symlinked parents or final files.
   * When omitted, anchors at the deepest OS top-level root and still refuses `..`, links, and `deniedRoots`.
   */
  readonly allowedRoots?: ReadonlyArray<string> | undefined;
  /** Directories always refused even when nested under an allowed root (e.g. server `stateDir`). */
  readonly deniedRoots?: ReadonlyArray<string> | undefined;
  /** Maximum byte length to read; refuses with `too_large` if exceeded. */
  readonly maxBytes?: number | undefined;
  /** Require `nlink === 1` (reject hard links). Defaults to `true`. */
  readonly singleLink?: boolean | undefined;
}

export interface AnchoredDirectory {
  readonly handle: NodeFS.promises.FileHandle;
  readonly path: string;
  /** Where children are opened from: `/proc/self/fd/<n>` on Linux, else `path`. */
  readonly base: string;
  readonly dev: bigint;
  readonly ino: bigint;
  readonly anchoredByFd: boolean;
}

const errorCode = (cause: unknown) =>
  typeof cause === "object" && cause !== null && "code" in cause ? String(cause.code) : "";

/** Both paths must already be normalized or real paths. */
const isWithinRealRoot = (candidate: string, root: string): boolean => {
  const relative = NodePath.relative(root, candidate);
  return (
    relative === "" ||
    (relative !== ".." &&
      !relative.startsWith(`..${NodePath.sep}`) &&
      !NodePath.isAbsolute(relative))
  );
};

const isStrictlyWithin = (candidate: string, root: string): string | null => {
  const relative = NodePath.relative(root, candidate);
  if (
    relative === "" ||
    relative === "." ||
    relative === ".." ||
    relative.startsWith(`..${NodePath.sep}`) ||
    NodePath.isAbsolute(relative)
  ) {
    return null;
  }
  return relative;
};

const realOrResolved = (value: string) =>
  NodeFS.promises.realpath(NodePath.resolve(value)).catch(() => NodePath.resolve(value));

/**
 * Whether a workspace-relative asset request may fall back to a symlink target outside the
 * workspace root: never for `disposition: "attachment"` downloads (which bypass preview-type
 * filtering and can exfiltrate arbitrary files), and never for Avalon Flow agent workspaces
 * (`<stateDir>` including `<stateDir>/kin`, or `<worktreesDir>/kin-documents`).
 */
export const mayFollowOutsideWorkspaceLink = Effect.fn(
  "KinContainedFile.mayFollowOutsideWorkspaceLink",
)(function* (workspaceRoot: string, resource: AssetResource) {
  if (resource._tag === "draft-workspace-file" && resource.disposition === "attachment") {
    return false;
  }
  const config = yield* ServerConfig.ServerConfig;
  const [resolvedRoot, stateDir, worktreesDir] = yield* Effect.promise(() =>
    Promise.all([
      realOrResolved(workspaceRoot),
      realOrResolved(config.stateDir),
      realOrResolved(config.worktreesDir),
    ]),
  );
  return (
    !isWithinRealRoot(resolvedRoot, stateDir) &&
    !isWithinRealRoot(resolvedRoot, NodePath.join(worktreesDir, "kin-documents"))
  );
});

const openFlags = (flags: number) => flags;

/**
 * Opens an existing directory without following a symlink on its final name. On Linux, children
 * can be opened through `/proc/self/fd/<fd>/` so later path swaps cannot redirect them.
 */
export const openAnchoredDirectory = async (
  directoryPath: string,
  options?: { readonly followFinal?: boolean },
): Promise<
  AnchoredDirectory | { readonly _tag: "refused"; readonly code: ContainedFileRefusalCode }
> => {
  const noFollow = options?.followFinal === true ? 0 : (NodeFS.constants.O_NOFOLLOW ?? 0);
  const handle = await NodeFS.promises
    .open(
      directoryPath,
      openFlags(NodeFS.constants.O_RDONLY | (NodeFS.constants.O_DIRECTORY ?? 0) | noFollow),
    )
    .catch((cause: unknown) => errorCode(cause));
  if (typeof handle === "string") {
    if (handle === "ENOENT") return { _tag: "refused", code: "not_found" };
    if (handle === "ELOOP" || handle === "EMLINK") return { _tag: "refused", code: "symlink" };
    if (handle === "ENOTDIR") {
      const link = await NodeFS.promises.lstat(directoryPath).then(
        (info) => info.isSymbolicLink(),
        () => false,
      );
      return { _tag: "refused", code: link ? "symlink" : "not_regular_file" };
    }
    return { _tag: "refused", code: "unreadable" };
  }
  try {
    const info = await handle.stat({ bigint: true });
    if (!info.isDirectory()) {
      await handle.close();
      return { _tag: "refused", code: "not_regular_file" };
    }
    const viaFd = `/proc/self/fd/${handle.fd}`;
    const proc = await NodeFS.promises.stat(viaFd, { bigint: true }).catch(() => undefined);
    const anchoredByFd = proc !== undefined && proc.dev === info.dev && proc.ino === info.ino;
    return {
      handle,
      path: directoryPath,
      base: anchoredByFd ? viaFd : directoryPath,
      dev: info.dev,
      ino: info.ino,
      anchoredByFd,
    };
  } catch {
    await handle.close().catch(() => {});
    return { _tag: "refused", code: "unreadable" };
  }
};

/** Whether an anchored directory's path still names the exact same non-symlink directory. */
export const isAnchoredDirectoryStillThere = (anchor: AnchoredDirectory): Promise<boolean> =>
  NodeFS.promises.lstat(anchor.path, { bigint: true }).then(
    (info) =>
      info.isDirectory() &&
      !info.isSymbolicLink() &&
      info.dev === anchor.dev &&
      info.ino === anchor.ino,
    () => false,
  );

/**
 * Reads one direct child file from an anchored directory through an `O_NOFOLLOW | O_NONBLOCK`
 * descriptor, checking regular-file status, single hard link, optional same-device containment,
 * and size cap on the opened descriptor itself.
 */
export const readFromAnchoredDirectory = async (
  anchor: Pick<AnchoredDirectory, "base"> & { readonly dev?: bigint | undefined },
  fileName: string,
  options?: { readonly maxBytes?: number | undefined; readonly singleLink?: boolean | undefined },
): Promise<
  | { readonly _tag: "ok"; readonly bytes: Uint8Array; readonly info: NodeFS.BigIntStats }
  | { readonly _tag: "refused"; readonly code: ContainedFileRefusalCode }
> => {
  let handle: NodeFS.promises.FileHandle;
  try {
    handle = await NodeFS.promises.open(
      NodePath.join(anchor.base, fileName),
      NodeFS.constants.O_RDONLY |
        (NodeFS.constants.O_NOFOLLOW ?? 0) |
        (NodeFS.constants.O_NONBLOCK ?? 0),
    );
  } catch (cause: unknown) {
    const code = errorCode(cause);
    if (code === "ENOENT") return { _tag: "refused", code: "not_found" };
    if (code === "ELOOP" || code === "EMLINK") return { _tag: "refused", code: "symlink" };
    return { _tag: "refused", code: "unreadable" };
  }
  try {
    const info = await handle.stat({ bigint: true });
    if (!info.isFile()) return { _tag: "refused", code: "not_regular_file" };
    if ((options?.singleLink ?? true) && info.nlink !== 1n)
      return { _tag: "refused", code: "hard_link" };
    if (anchor.dev !== undefined && info.dev !== anchor.dev)
      return { _tag: "refused", code: "outside_root" };
    const maxBytes = options?.maxBytes;
    if (maxBytes !== undefined && info.size > BigInt(maxBytes))
      return { _tag: "refused", code: "too_large" };
    const size = Number(info.size);
    if (!Number.isSafeInteger(size) || size < 0) return { _tag: "refused", code: "too_large" };
    const bytes = new Uint8Array(size);
    let offset = 0;
    while (offset < size) {
      const { bytesRead } = await handle.read(bytes, offset, size - offset, offset);
      if (bytesRead === 0) break;
      offset += bytesRead;
    }
    if (offset !== size) return { _tag: "refused", code: "changed" };
    const after = await handle.stat({ bigint: true });
    if (after.size !== info.size) return { _tag: "refused", code: "changed" };
    return { _tag: "ok", bytes, info };
  } catch {
    return { _tag: "refused", code: "unreadable" };
  } finally {
    await handle.close();
  }
};

const defaultAnchorRoots = async (): Promise<ReadonlyArray<string>> => {
  const candidates = [NodeOS.tmpdir(), "/tmp", "/var"];
  const unique: Array<string> = [];
  for (const candidate of candidates) {
    if (!unique.includes(candidate)) unique.push(candidate);
  }
  return unique;
};

const resolveAnchor = async (
  normalizedFile: string,
  allowedRoots: ReadonlyArray<string> | undefined,
): Promise<{ readonly realRoot: string; readonly relative: string } | null> => {
  const roots = allowedRoots ?? (await defaultAnchorRoots());
  let best: { readonly realRoot: string; readonly relative: string } | null = null;
  for (const root of roots) {
    const lexicalRoot = NodePath.resolve(root);
    const realRoot = await NodeFS.promises.realpath(lexicalRoot).catch(() => null);
    if (realRoot === null) continue;
    const relative =
      isStrictlyWithin(normalizedFile, realRoot) ?? isStrictlyWithin(normalizedFile, lexicalRoot);
    if (relative === null) continue;
    if (best === null || realRoot.length > best.realRoot.length) {
      best = { realRoot, relative };
    }
  }
  if (best !== null || allowedRoots !== undefined) return best;
  const fsRoot = NodePath.parse(normalizedFile).root;
  const relative = isStrictlyWithin(normalizedFile, fsRoot);
  return relative === null ? null : { realRoot: fsRoot, relative };
};

/**
 * Reads a regular file strictly inside an allowed root: walks every directory segment with
 * `O_DIRECTORY | O_NOFOLLOW`, opens the file with `O_NOFOLLOW | O_NONBLOCK`, verifies `fstat`
 * and `realpath` containment, and re-checks `(dev, ino)` after reading to close TOCTOU swaps.
 */
export const readContainedFile = async (
  rawFilePath: string,
  options: ReadContainedFileOptions = {},
): Promise<ContainedFileResult> => {
  const trimmed = rawFilePath.trim();
  if (trimmed.length === 0 || trimmed.includes("\0")) {
    return { _tag: "refused", code: "traversal" };
  }
  if (!NodePath.isAbsolute(trimmed)) {
    return { _tag: "refused", code: "not_absolute" };
  }
  const rawSegments = trimmed.split(/[\\/]/);
  if (rawSegments.includes("..")) {
    return { _tag: "refused", code: "traversal" };
  }
  const normalizedFile = NodePath.resolve(trimmed);
  const deniedRoots =
    options.deniedRoots === undefined || options.deniedRoots.length === 0
      ? []
      : await Promise.all(options.deniedRoots.map(realOrResolved));

  const anchor = await resolveAnchor(normalizedFile, options.allowedRoots);
  if (anchor === null) {
    return { _tag: "refused", code: "outside_root" };
  }
  const { realRoot, relative } = anchor;
  const segments = relative.split(NodePath.sep).filter((segment) => segment.length > 0);
  if (segments.length === 0 || segments.some((segment) => segment === "." || segment === "..")) {
    return { _tag: "refused", code: "traversal" };
  }
  const dirSegments = segments.slice(0, -1);
  const fileName = segments[segments.length - 1]!;

  const openedDirs: Array<AnchoredDirectory> = [];
  try {
    const rootDir = await openAnchoredDirectory(realRoot, { followFinal: true });
    if ("_tag" in rootDir) return rootDir;
    openedDirs.push(rootDir);

    let current = rootDir;
    for (const segment of dirSegments) {
      const nextLogicalPath = NodePath.join(current.path, segment);
      if (deniedRoots.some((denied) => isWithinRealRoot(nextLogicalPath, denied))) {
        return { _tag: "refused", code: "outside_root" };
      }
      const nextOpenTarget = current.anchoredByFd
        ? NodePath.join(current.base, segment)
        : nextLogicalPath;
      const opened = await openAnchoredDirectory(nextOpenTarget);
      if ("_tag" in opened) return opened;
      const recorded: AnchoredDirectory = {
        ...opened,
        path: nextLogicalPath,
      };
      openedDirs.push(recorded);
      current = recorded;
    }

    const finalLogicalPath = NodePath.join(current.path, fileName);
    if (deniedRoots.some((denied) => isWithinRealRoot(finalLogicalPath, denied))) {
      return { _tag: "refused", code: "outside_root" };
    }

    const read = await readFromAnchoredDirectory(
      { base: current.base, dev: current.dev },
      fileName,
      { maxBytes: options.maxBytes, singleLink: options.singleLink },
    );
    if (read._tag === "refused") return read;

    // Re-verify realpath containment and non-symlink identity after reading through the fd.
    const realFinal = await NodeFS.promises.realpath(finalLogicalPath).catch(() => null);
    if (realFinal === null) return { _tag: "refused", code: "changed" };
    if (realFinal !== finalLogicalPath) return { _tag: "refused", code: "symlink" };
    if (!isWithinRealRoot(realFinal, realRoot)) {
      return { _tag: "refused", code: "outside_root" };
    }
    if (deniedRoots.some((denied) => isWithinRealRoot(realFinal, denied))) {
      return { _tag: "refused", code: "outside_root" };
    }

    if (!current.anchoredByFd) {
      // Skip index 0 (`realRoot`) for lstat symlink check only when it is `/` (not a symlink anyway).
      for (const dir of openedDirs.slice(1)) {
        if (!(await isAnchoredDirectoryStillThere(dir))) {
          return { _tag: "refused", code: "changed" };
        }
      }
      const afterFile = await NodeFS.promises
        .lstat(finalLogicalPath, { bigint: true })
        .catch(() => null);
      if (
        afterFile === null ||
        !afterFile.isFile() ||
        afterFile.isSymbolicLink() ||
        afterFile.dev !== read.info.dev ||
        afterFile.ino !== read.info.ino
      ) {
        return { _tag: "refused", code: "changed" };
      }
    }

    return { _tag: "ok", bytes: read.bytes, realPath: realFinal };
  } finally {
    for (const dir of openedDirs.toReversed()) {
      await dir.handle.close().catch(() => {});
    }
  }
};
