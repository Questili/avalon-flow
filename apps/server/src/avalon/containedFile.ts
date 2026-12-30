// oxlint-disable effecttsgo/node-builtin-import -- opens directories and files with O_NOFOLLOW/O_DIRECTORY/O_NONBLOCK descriptors and verifies fstat dev/ino identity.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import {
  type AssetResource,
  AssetProjectFaviconNotFoundError,
  AssetWorkspaceAssetNotFoundError,
} from "@t3tools/contracts/assets";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import {
  isWorkspaceAudioPreviewPath,
  isWorkspaceVideoPreviewPath,
} from "@t3tools/shared/filePreview";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { MCP_APP_MAX_HTML_BYTES } from "@t3tools/shared/mcpApp";
import { isNetworkPath } from "@t3tools/shared/path";
import * as ByteSize from "effect/ByteSize";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as HttpPlatform from "effect/http/HttpPlatform";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import { base64UrlDecodeUtf8 } from "../auth/utils.ts";
import { openMediaFile, type OpenMediaFile } from "../assets/MediaFile.ts";
import * as ServerConfig from "../config.ts";
import { agentFenceSwitchedOn } from "./fence/switch.ts";
import { descriptorBackend, descriptorPath, openRelative } from "./openBeneath.ts";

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

export type AllowedRoot =
  | {
      /**
       * A root owned by the server/OS that no agent can replace (for example `/tmp`, `os.tmpdir()`,
       * or `browserArtifactsDir`). Resolved with `realpath` and opened following the root link.
       */
      readonly kind: "server";
      readonly path: string;
    }
  | {
      /**
       * A root an agent can replace with a symlink (worktree, Scratch task, memory checkout).
       * Never followed on its own name: walks from `trustedParent` (or `dirname(path)`) with
       * `O_DIRECTORY | O_NOFOLLOW` on every segment including `path`'s final segment.
       */
      readonly kind: "agent";
      readonly path: string;
      readonly trustedParent?: string | undefined;
    };

export interface ReadContainedFileOptions {
  /**
   * Required allowed roots, each explicitly declared `"server"` or `"agent"` (no default).
   * Passing an empty list throws `RangeError`.
   */
  readonly allowedRoots: ReadonlyArray<AllowedRoot>;
  /**
   * Directories or files refused when they sit within the matched allowed root (so a more specific
   * allowed folder can sit under a broader denied ancestor while secrets stay blocked).
   */
  readonly deniedRoots?: ReadonlyArray<string> | undefined;
  /** Maximum byte length to read; refuses with `too_large` if exceeded. */
  readonly maxBytes?: number | undefined;
  /**
   * Require `nlink === 1` (reject hard links). Defaults to `true`, and is always `true` under an
   * `"agent"` root while the agent sandbox is on: a sandboxed agent could link a file it may not
   * read into a folder it writes.
   */
  readonly singleLink?: boolean | undefined;
  /**
   * Whether the agent sandbox is on. Left out, it counts as on. `readContained` passes the switch
   * from the provided host environment.
   */
  readonly agentSandbox?: boolean | undefined;
}

export interface AnchoredDirectory {
  readonly handle: NodeFS.promises.FileHandle;
  readonly path: string;
  readonly dev: bigint;
  readonly ino: bigint;
  /** Children are opened relative to `handle` (see `openBeneath.ts`), else by `path`. */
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

/** Resolves the deepest existing ancestor via realpath so non-existent paths match `/private/*`. */
const realOrResolved = async (value: string): Promise<string> => {
  const resolved = NodePath.resolve(value);
  const direct = await NodeFS.promises.realpath(resolved).catch(() => null);
  if (direct !== null) return direct;
  const tail: Array<string> = [];
  let current = resolved;
  for (let depth = 0; depth < 256; depth += 1) {
    const parent = NodePath.dirname(current);
    if (parent === current) return resolved;
    tail.push(NodePath.basename(current));
    current = parent;
    const realAncestor = await NodeFS.promises.realpath(current).catch(() => null);
    if (realAncestor !== null) {
      return NodePath.join(realAncestor, ...tail.toReversed());
    }
  }
  return resolved;
};

/** Resolves only the first path segment (e.g. `/var` -> `/private/var`) without touching workspace links. */
const resolveOsTopPrefix = async (resolvedPath: string): Promise<string> => {
  const root = NodePath.parse(resolvedPath).root;
  const rest = resolvedPath.slice(root.length);
  const sepIndex = rest.indexOf(NodePath.sep);
  if (sepIndex <= 0) return resolvedPath;
  const top = NodePath.join(root, rest.slice(0, sepIndex));
  const realTop = await NodeFS.promises.realpath(top).catch(() => top);
  return realTop === top ? resolvedPath : NodePath.join(realTop, rest.slice(sepIndex + 1));
};

type VerifiedWorkspaceRoot =
  | { readonly _tag: "network" }
  | {
      readonly _tag: "dir";
      readonly rootDir: AnchoredDirectory;
      readonly openedDirs: ReadonlyArray<AnchoredDirectory>;
      readonly close: () => Promise<void>;
    };

export const boundRootClaimFields = {
  rootDevice: Schema.optionalKey(Schema.String),
  rootInode: Schema.optionalKey(Schema.String),
  rootLink: Schema.optionalKey(Schema.String),
};

interface BoundRootPin {
  readonly rootDevice?: string | undefined;
  readonly rootInode?: string | undefined;
  readonly rootLink?: string | undefined;
}

const workspaceServerParents = (config: ServerConfig.ServerConfig["Service"]) => [
  NodePath.join(config.baseDir, "scratch"),
  config.worktreesDir,
  NodePath.join(config.stateDir, STORED_ID.folder),
];

type WorkspaceRootOwner =
  | {
      readonly _tag: "agent";
      readonly realParent: string;
      readonly segments: ReadonlyArray<string>;
    }
  | { readonly _tag: "person" };

/**
 * Decides whether `workspaceRoot` lies inside the server's agent-owned areas
 * (`<baseDir>/scratch`, `config.worktreesDir`, `<stateDir>/kin`) or is a person-chosen root.
 */
const classifyWorkspaceRoot = async (
  workspaceRoot: string,
  config: ServerConfig.ServerConfig["Service"],
): Promise<WorkspaceRootOwner | null> => {
  const lexicalRoot = NodePath.resolve(workspaceRoot);
  const prefixedRoot = await resolveOsTopPrefix(lexicalRoot);

  let bestAgent: Extract<WorkspaceRootOwner, { readonly _tag: "agent" }> | null = null;
  for (const parent of workspaceServerParents(config)) {
    const lexicalParent = NodePath.resolve(parent);
    const realParent = await NodeFS.promises.realpath(lexicalParent).catch(() => null);
    if (realParent === null) continue;
    if (
      lexicalRoot === realParent ||
      prefixedRoot === realParent ||
      lexicalRoot === lexicalParent
    ) {
      if (bestAgent === null || realParent.length > bestAgent.realParent.length) {
        bestAgent = { _tag: "agent", realParent, segments: [] };
      }
      continue;
    }
    const relative =
      isStrictlyWithin(lexicalRoot, realParent) ??
      isStrictlyWithin(prefixedRoot, realParent) ??
      isStrictlyWithin(lexicalRoot, lexicalParent);
    if (relative === null) continue;
    const segments = relative.split(NodePath.sep).filter((segment) => segment.length > 0);
    if (segments.length === 0 || segments.some((segment) => segment === "." || segment === "..")) {
      return null;
    }
    if (bestAgent === null || realParent.length > bestAgent.realParent.length) {
      bestAgent = { _tag: "agent", realParent, segments };
    }
  }
  return bestAgent ?? { _tag: "person" };
};

/**
 * Opens `workspaceRoot` and keeps the verified directory handle open for callers.
 * Agent-owned roots never follow symlinks; person-chosen roots resolve once at mint time
 * (`allowPersonRootLink: true`) and open with `O_NOFOLLOW` on their real path at serve time.
 */
const openVerifiedWorkspaceRoot = async (
  workspaceRoot: string,
  config: ServerConfig.ServerConfig["Service"],
  options?: { readonly allowPersonRootLink?: boolean },
): Promise<VerifiedWorkspaceRoot | null> => {
  if (isNetworkPath(workspaceRoot)) return { _tag: "network" };
  const lexicalRoot = NodePath.resolve(workspaceRoot);
  const owner = await classifyWorkspaceRoot(workspaceRoot, config);
  if (owner === null) return null;

  const openedDirs: Array<AnchoredDirectory> = [];
  const close = async () => {
    for (const dir of openedDirs.toReversed()) {
      await dir.handle.close().catch(() => {});
    }
  };
  try {
    if (owner._tag === "agent") {
      if (owner.segments.length === 0) {
        const direct = await openAnchoredDirectory(lexicalRoot);
        if ("_tag" in direct) return null;
        openedDirs.push(direct);
        return { _tag: "dir", rootDir: direct, openedDirs, close };
      }
      const start = await openAnchoredDirectory(owner.realParent, { followFinal: true });
      if ("_tag" in start) {
        await close();
        return null;
      }
      openedDirs.push(start);
      let current = start;
      for (const segment of owner.segments) {
        const opened = await openChildDirectory(current, segment);
        if ("_tag" in opened) {
          await close();
          return null;
        }
        openedDirs.push(opened);
        current = opened;
      }
      return { _tag: "dir", rootDir: current, openedDirs, close };
    }

    const targetRoot =
      options?.allowPersonRootLink === true
        ? await NodeFS.promises.realpath(lexicalRoot).catch(() => null)
        : lexicalRoot;
    if (targetRoot === null) return null;
    const direct = await openAnchoredDirectory(targetRoot);
    if ("_tag" in direct) return null;
    openedDirs.push(direct);
    return { _tag: "dir", rootDir: direct, openedDirs, close };
  } catch {
    await close();
    return null;
  }
};

const checkBoundRootPin = async (
  verified: Extract<VerifiedWorkspaceRoot, { readonly _tag: "dir" }>,
  canonicalRoot: string,
  pin?: BoundRootPin,
): Promise<boolean> => {
  if (pin?.rootDevice !== undefined && verified.rootDir.dev.toString() !== pin.rootDevice) {
    return false;
  }
  if (pin?.rootInode !== undefined && verified.rootDir.ino.toString() !== pin.rootInode) {
    return false;
  }
  if (pin?.rootLink !== undefined) {
    const currentReal = await NodeFS.promises.realpath(pin.rootLink).catch(() => null);
    if (currentReal !== canonicalRoot) return false;
  }
  return true;
};

const checkVerifiedRootMatchesPath = async (
  verified: Extract<VerifiedWorkspaceRoot, { readonly _tag: "dir" }>,
  canonicalRoot: string,
): Promise<boolean> => {
  const rootStat = await NodeFS.promises.lstat(canonicalRoot, { bigint: true }).catch(() => null);
  if (
    rootStat === null ||
    !rootStat.isDirectory() ||
    rootStat.isSymbolicLink() ||
    rootStat.dev !== verified.rootDir.dev ||
    rootStat.ino !== verified.rootDir.ino
  ) {
    return false;
  }
  if (!verified.rootDir.anchoredByFd) {
    const dirsToCheck =
      verified.openedDirs.length > 1 ? verified.openedDirs.slice(1) : verified.openedDirs;
    for (const dir of dirsToCheck) {
      if (!(await isAnchoredDirectoryStillThere(dir))) return false;
    }
  }
  return true;
};

/**
 * Opens `relativePath` beneath a verified open workspace root handle (`openBeneath.ts`),
 * verifies `fstat` matches `canonicalFile`, and re-checks the workspace root's identity after.
 * With `singleLink`, a file with a second hard link is refused as `"hard_link"`.
 */
const openFileBoundToVerifiedRoot = async (
  verified: Extract<VerifiedWorkspaceRoot, { readonly _tag: "dir" }>,
  canonicalRoot: string,
  relativePath: string,
  canonicalFile: string,
  singleLink: boolean,
): Promise<OpenMediaFile | "hard_link" | null> => {
  if (!(await checkVerifiedRootMatchesPath(verified, canonicalRoot))) return null;
  const directExpected = NodePath.resolve(canonicalRoot, relativePath) === canonicalFile;
  const segments = relativePath.split(/[\\/]/).filter((segment) => segment.length > 0);
  if (segments.length === 0 || segments.some((segment) => segment === "." || segment === "..")) {
    return null;
  }

  const walkedDirs: Array<AnchoredDirectory> = [];
  let handle: NodeFS.promises.FileHandle | null = null;
  let leafDir: Pick<AnchoredDirectory, "handle"> | null = null;
  try {
    if (directExpected) {
      let current = verified.rootDir;
      for (const segment of segments.slice(0, -1)) {
        const opened = await openChildDirectory(current, segment);
        if ("_tag" in opened) return null;
        walkedDirs.push(opened);
        current = opened;
      }
      leafDir = current;
      handle = await openBeneathAnchor(
        current,
        segments[segments.length - 1]!,
        NodeFS.constants.O_RDONLY |
          (NodeFS.constants.O_NOFOLLOW ?? 0) |
          (NodeFS.constants.O_NONBLOCK ?? 0),
      ).catch(() => null);
    } else {
      // Links inside the root are followed here; the opened descriptor must still name canonicalFile.
      handle = await openBeneathAnchor(
        { ...verified.rootDir, path: canonicalRoot },
        relativePath,
        NodeFS.constants.O_RDONLY | (NodeFS.constants.O_NONBLOCK ?? 0),
      ).catch(() => null);
    }
    if (handle === null) return null;

    let kept = false;
    try {
      const info = await handle.stat({ bigint: true });
      if (!info.isFile() || info.ino === 0n) return null;
      // A second link may name a file outside the workspace, which a sandboxed agent could make.
      if (singleLink && info.nlink !== 1n) return "hard_link";
      const matchesCanonical = async () => {
        const canonicalStat = await NodeFS.promises
          .lstat(canonicalFile, { bigint: true })
          .catch(() => null);
        return (
          canonicalStat !== null &&
          canonicalStat.isFile() &&
          !canonicalStat.isSymbolicLink() &&
          canonicalStat.dev === info.dev &&
          canonicalStat.ino === info.ino
        );
      };
      if (!(await matchesCanonical())) return null;
      if (verified.rootDir.anchoredByFd) {
        // Proven on the descriptors themselves: the opened file and the root it was opened under.
        const [fileReal, rootReal] = await Promise.all([
          descriptorPath(handle),
          descriptorPath(verified.rootDir.handle),
        ]);
        // macOS may name a hard-linked file by another of its links. The leaf was opened as one
        // name without following a link, so the folder it was opened in names it as well.
        const named =
          fileReal === canonicalFile ||
          (info.nlink > 1n &&
            leafDir !== null &&
            (await descriptorPath(leafDir.handle)) === NodePath.dirname(canonicalFile));
        if (!named || rootReal !== canonicalRoot) return null;
      } else {
        const resolved = await NodeFS.promises
          .realpath(NodePath.join(canonicalRoot, relativePath))
          .catch(() => null);
        if (resolved !== canonicalFile) return null;
      }
      if (!(await matchesCanonical())) return null;
      if (!(await checkVerifiedRootMatchesPath(verified, canonicalRoot))) return null;
      if (!verified.rootDir.anchoredByFd) {
        for (const dir of walkedDirs) {
          if (!(await isAnchoredDirectoryStillThere(dir))) return null;
        }
      }
      kept = true;
      return { handle, info } satisfies OpenMediaFile;
    } catch {
      return null;
    } finally {
      if (!kept) await handle.close().catch(() => {});
    }
  } finally {
    for (const dir of walkedDirs.toReversed()) {
      await dir.handle.close().catch(() => {});
    }
  }
};

/**
 * Binds `resolveCanonicalWorkspaceFile`'s `canonicalRoot` and `canonicalFile` to a live
 * `O_DIRECTORY | O_NOFOLLOW` handle of `workspaceRoot`, closing swap-then-restore races.
 */
export const bindWs = Effect.fn("AvalonContainedFile.bindWs")(function* (
  input: {
    readonly workspaceRoot: string;
    readonly fromClaim?: boolean | undefined;
    readonly rootDevice?: string | undefined;
    readonly rootInode?: string | undefined;
    readonly rootLink?: string | undefined;
  },
  resolved: { readonly relativePath: string },
  canonicalRoot: Option.Option<string>,
  canonicalFile: Option.Option<string>,
) {
  if (Option.isNone(canonicalRoot) || Option.isNone(canonicalFile)) return false;
  const config = yield* ServerConfig.ServerConfig;
  // At serve, `serveBoundAsset` refuses a hard link itself, and can say why.
  const singleLink =
    input.fromClaim !== true && agentFenceSwitchedOn(yield* HostProcess.Environment);
  return yield* Effect.promise(async () => {
    const verified = await openVerifiedWorkspaceRoot(input.workspaceRoot, config, {
      allowPersonRootLink: input.fromClaim !== true,
    });
    if (verified === null) return false;
    if (verified._tag === "network") return true;
    try {
      if (!(await checkBoundRootPin(verified, canonicalRoot.value, input))) return false;
      const bound = await openFileBoundToVerifiedRoot(
        verified,
        canonicalRoot.value,
        resolved.relativePath,
        canonicalFile.value,
        singleLink,
      );
      if (bound === null || bound === "hard_link") return false;
      await bound.handle.close().catch(() => {});
      return true;
    } finally {
      await verified.close();
    }
  });
});

const resourceRequestedPath = (
  workspaceRoot: string,
  resource: AssetResource,
  fallbackRequestedPath?: string,
): string | undefined => {
  if (
    resource._tag === "workspace-file" ||
    resource._tag === "draft-workspace-file" ||
    resource._tag === "media-file"
  ) {
    const raw = resource.path;
    if (raw.startsWith("~/") || raw.startsWith("~\\")) {
      return fallbackRequestedPath !== undefined
        ? NodePath.resolve(fallbackRequestedPath)
        : undefined;
    }
    return NodePath.isAbsolute(raw) ? NodePath.resolve(raw) : NodePath.resolve(workspaceRoot, raw);
  }
  return fallbackRequestedPath !== undefined ? NodePath.resolve(fallbackRequestedPath) : undefined;
};

/**
 * Refuses outside workspace links for UNC targets, symlinked workspace roots, attachment
 * downloads, and Avalon Flow workspaces (`<stateDir>` or `<worktreesDir>/kin-documents`).
 */
export const mayFollowOutsideWorkspaceLink = Effect.fn(
  "AvalonContainedFile.mayFollowOutsideWorkspaceLink",
)(function* (
  input: { readonly workspaceRoot?: string | undefined; readonly resource: AssetResource },
  requestedPath?: string,
  canonicalFile?: string,
) {
  const { workspaceRoot, resource } = input;
  if (
    canonicalFile !== undefined &&
    isNetworkPath(canonicalFile) &&
    (workspaceRoot === undefined ||
      !isNetworkPath(workspaceRoot) ||
      !isWithinRealRoot(NodePath.resolve(canonicalFile), NodePath.resolve(workspaceRoot)))
  ) {
    return false;
  }
  if (workspaceRoot === undefined) return true;
  const config = yield* ServerConfig.ServerConfig;
  const singleLink = agentFenceSwitchedOn(yield* HostProcess.Environment);
  return yield* Effect.promise(async () => {
    const verified = await openVerifiedWorkspaceRoot(workspaceRoot, config, {
      allowPersonRootLink: true,
    });
    if (verified === null) return false;
    try {
      const lexicalRoot = NodePath.resolve(workspaceRoot);
      const [resolvedRoot, prefixedRoot, stateDir, worktreesDir] = await Promise.all([
        realOrResolved(workspaceRoot),
        resolveOsTopPrefix(lexicalRoot),
        realOrResolved(config.stateDir),
        realOrResolved(config.worktreesDir),
      ]);
      if (
        verified._tag === "dir" &&
        !(await checkVerifiedRootMatchesPath(verified, resolvedRoot))
      ) {
        return false;
      }
      const effectiveRequested = resourceRequestedPath(workspaceRoot, resource, requestedPath);
      if (effectiveRequested !== undefined && canonicalFile !== undefined) {
        const prefixedRequested = await resolveOsTopPrefix(effectiveRequested);
        const relFromWorkspace =
          isStrictlyWithin(effectiveRequested, resolvedRoot) ??
          isStrictlyWithin(prefixedRequested, resolvedRoot) ??
          isStrictlyWithin(effectiveRequested, lexicalRoot);
        if (relFromWorkspace === null) return true;
        if (verified._tag === "dir") {
          const bound = await openFileBoundToVerifiedRoot(
            verified,
            resolvedRoot,
            relFromWorkspace,
            canonicalFile,
            singleLink,
          );
          if (bound === null || bound === "hard_link") return false;
          await bound.handle.close().catch(() => {});
        }
        const canonical = await realOrResolved(canonicalFile);
        if (isWithinRealRoot(canonical, resolvedRoot)) return true;
      }
      if (
        (resource._tag === "draft-workspace-file" || resource._tag === "media-file") &&
        resource.disposition === "attachment"
      ) {
        return false;
      }
      const avalonDocumentsDir = NodePath.join(worktreesDir, STORED_ID.documents);
      return (
        !isWithinRealRoot(resolvedRoot, stateDir) &&
        !isWithinRealRoot(prefixedRoot, stateDir) &&
        !isWithinRealRoot(resolvedRoot, avalonDocumentsDir) &&
        !isWithinRealRoot(prefixedRoot, avalonDocumentsDir)
      );
    } finally {
      if (verified._tag === "dir") await verified.close();
    }
  });
});

/** Fails with `AssetWorkspaceAssetNotFoundError` when a workspace link or root is disallowed. */
export const assertWsLink = Effect.fn("AvalonContainedFile.assertWsLink")(function* (
  input: { readonly workspaceRoot?: string | undefined; readonly resource: AssetResource },
  requestedPath?: string,
  canonicalFile?: string,
) {
  if (!(yield* mayFollowOutsideWorkspaceLink(input, requestedPath, canonicalFile))) {
    return yield* new AssetWorkspaceAssetNotFoundError({ resource: input.resource });
  }
});

/**
 * Verifies right before token signing that `claims.workspaceRoot` still matches the live
 * verified directory identity of `input.workspaceRoot`, and pins its `(dev, ino)` (and link
 * path when a person-chosen root is a symlink) into the signed claims.
 */
export const assertSignedRoot = Effect.fn("AvalonContainedFile.assertSignedRoot")(function* <
  T extends { readonly kind: string },
>(
  input: { readonly workspaceRoot?: string | undefined; readonly resource: AssetResource },
  claims: T,
) {
  if (
    claims.kind !== "workspace-file" &&
    claims.kind !== "workspace-file-exact" &&
    claims.kind !== "project-favicon"
  ) {
    return claims;
  }
  const claimedRoot = (claims as unknown as { readonly workspaceRoot: string }).workspaceRoot;
  const originalRoot =
    input.workspaceRoot ??
    (input.resource._tag === "draft-workspace-file" || input.resource._tag === "project-favicon"
      ? input.resource.cwd
      : undefined);
  if (originalRoot === undefined) return claims;
  const config = yield* ServerConfig.ServerConfig;
  const pin = yield* Effect.promise(async (): Promise<BoundRootPin | "network" | null> => {
    const verified = await openVerifiedWorkspaceRoot(originalRoot, config, {
      allowPersonRootLink: true,
    });
    if (verified === null) return null;
    if (verified._tag === "network") return "network";
    try {
      if (!(await checkVerifiedRootMatchesPath(verified, claimedRoot))) return null;
      const lexicalOriginal = NodePath.resolve(originalRoot);
      const prefixedOriginal = await resolveOsTopPrefix(lexicalOriginal);
      return {
        rootDevice: verified.rootDir.dev.toString(),
        rootInode: verified.rootDir.ino.toString(),
        ...(prefixedOriginal !== claimedRoot ? { rootLink: lexicalOriginal } : {}),
      };
    } finally {
      await verified.close();
    }
  });
  if (pin === null) {
    return claims.kind === "project-favicon"
      ? yield* new AssetProjectFaviconNotFoundError({ resource: input.resource })
      : yield* new AssetWorkspaceAssetNotFoundError({ resource: input.resource });
  }
  if (pin === "network") return claims;
  return { ...claims, ...pin } as T;
});

const FILE_PREVIEW_BOUNDED_BYTES = 2 * 1024 * 1024;
const HTML_PREVIEW_BOUNDED_BYTES = MCP_APP_MAX_HTML_BYTES + 128 * 1024;

const readExactFromOpenHandle = async (
  openFile: OpenMediaFile,
  maxBytes: number,
): Promise<Uint8Array | null> => {
  if (openFile.info.size > BigInt(maxBytes)) return null;
  const size = Number(openFile.info.size);
  if (!Number.isSafeInteger(size) || size < 0) return null;
  const bytes = new Uint8Array(size);
  let offset = 0;
  while (offset < size) {
    const { bytesRead } = await openFile.handle.read(bytes, offset, size - offset, offset);
    if (bytesRead === 0) break;
    offset += bytesRead;
  }
  if (offset !== size) return null;
  const after = await openFile.handle.stat({ bigint: true });
  return after.size === openFile.info.size ? bytes : null;
};

const BoundAssetClaimsSchema = Schema.Struct({
  kind: Schema.optionalKey(Schema.String),
  workspaceRoot: Schema.optionalKey(Schema.String),
  relativePath: Schema.optionalKey(Schema.NullOr(Schema.String)),
  baseRelativePath: Schema.optionalKey(Schema.String),
  ...boundRootClaimFields,
});
const decodeBoundAssetClaims = Schema.decodeUnknownOption(
  Schema.fromJsonString(BoundAssetClaimsSchema),
);

const parseBoundAssetClaims = (encodedPayload: string) => {
  try {
    return Option.getOrNull(decodeBoundAssetClaims(base64UrlDecodeUtf8(encodedPayload)));
  } catch {
    return null;
  }
};

const decodeAssetPathSegment = (raw: string): string | null => {
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
};

type BoundStreamOptions = {
  readonly bytesToRead?: ByteSize.Input | undefined;
  readonly chunkSize?: number | undefined;
  readonly offset?: ByteSize.Input | undefined;
};

const toByteCount = (input: ByteSize.Input | undefined): bigint | undefined => {
  if (input === undefined) return undefined;
  const parsed = ByteSize.fromInput(input);
  return Option.isSome(parsed) ? ByteSize.toBigInt(parsed.value) : 0n;
};

const chunkBytes = (bytes: Uint8Array, chunkSize: number | undefined): Array<Uint8Array> => {
  if (bytes.byteLength === 0) return [];
  if (chunkSize === undefined || !Number.isFinite(chunkSize) || chunkSize < 1) return [bytes];
  const step = Math.trunc(chunkSize);
  if (step >= bytes.byteLength) return [bytes];
  const chunks: Array<Uint8Array> = [];
  for (let pos = 0; pos < bytes.byteLength; pos += step) {
    chunks.push(bytes.subarray(pos, Math.min(bytes.byteLength, pos + step)));
  }
  return chunks;
};

const sliceBoundBytes = (
  bytes: Uint8Array,
  options?: BoundStreamOptions,
): Stream.Stream<Uint8Array> => {
  const total = BigInt(bytes.byteLength);
  const rawOffset = toByteCount(options?.offset) ?? 0n;
  const start = Number(rawOffset > 0n ? (rawOffset < total ? rawOffset : total) : 0n);
  const rawLength = toByteCount(options?.bytesToRead);
  const end =
    rawLength !== undefined
      ? Math.min(bytes.byteLength, start + Number(rawLength > 0n ? rawLength : 0n))
      : bytes.byteLength;
  const slice = bytes.subarray(start, end);
  if (slice.byteLength === 0) return Stream.empty;
  return Stream.fromIterable(chunkBytes(slice, options?.chunkSize));
};

const DEFAULT_BOUND_CHUNK_BYTES = 64 * 1024;

const streamBoundHandle = (
  openFile: OpenMediaFile,
  options?: BoundStreamOptions,
): Stream.Stream<Uint8Array> => {
  const size = openFile.info.size;
  const rawOffset = toByteCount(options?.offset) ?? 0n;
  const start = rawOffset > 0n ? (rawOffset < size ? rawOffset : size) : 0n;
  const remaining = size - start;
  const rawLength = toByteCount(options?.bytesToRead) ?? remaining;
  const length = rawLength <= 0n ? 0n : rawLength < remaining ? rawLength : remaining;
  const startNum = Number(start);
  const endNum = Number(start + length);
  if (length === 0n || !Number.isSafeInteger(startNum) || !Number.isSafeInteger(endNum)) {
    return Stream.empty;
  }
  const step =
    options?.chunkSize !== undefined && Number.isFinite(options.chunkSize) && options.chunkSize >= 1
      ? Math.trunc(options.chunkSize)
      : DEFAULT_BOUND_CHUNK_BYTES;
  return Stream.unfold(startNum, (pos) =>
    pos >= endNum
      ? Effect.undefined
      : Effect.promise(async () => {
          const want = Math.min(step, endNum - pos);
          const buf = new Uint8Array(want);
          const { bytesRead } = await openFile.handle.read(buf, 0, want, pos);
          return bytesRead === 0
            ? undefined
            : ([buf.subarray(0, bytesRead), pos + bytesRead] as const);
        }),
  );
};

class OpenedFileRefusedError extends Schema.TaggedError<OpenedFileRefusedError>()(
  "OpenedFileRefusedError",
  { path: Schema.String },
) {
  override get message(): string {
    return `'${this.path}' isn't a plain file (with one link while the agent sandbox is on), or changed while it was opened.`;
  }
}

/**
 * The whole of a regular file, read through a descriptor opened without following a link and
 * without blocking, so a link or a FIFO swapped in at its path is refused, not followed. While the
 * agent sandbox is on, a file with a second hard link is refused too.
 */
export const readOpenedFile = Effect.fn("AvalonContainedFile.readOpenedFile")(function* (
  filePath: string,
) {
  const singleLink = agentFenceSwitchedOn(yield* HostProcess.Environment);
  const file = yield* openMediaFile(filePath);
  if (file === null || (singleLink && file.info.nlink !== 1n)) {
    return yield* new OpenedFileRefusedError({ path: filePath });
  }
  return new Uint8Array(yield* Effect.promise(() => file.handle.readFile()));
}, Effect.scoped);

/** The opened file's own stat, as Effect's `FileSystem.stat` reports one. */
const openedFileInfo = (info: NodeFS.BigIntStats): FileSystem.File.Info => ({
  type: "File",
  mtime: Option.some(info.mtime),
  atime: Option.some(info.atime),
  birthtime: Option.some(info.birthtime),
  dev: info.dev,
  ino: Option.some(info.ino),
  mode: Number(info.mode),
  nlink: Option.some(info.nlink),
  uid: Option.some(Number(info.uid)),
  gid: Option.some(Number(info.gid)),
  rdev: Option.some(info.rdev),
  size: ByteSize.bytes(info.size),
  blksize: Option.some(ByteSize.bytes(info.blksize)),
  blocks: Option.some(info.blocks),
});

/**
 * Runs `respond` so every read of `filePath` comes from the opened file: Effect's `stat`, `stream`
 * and `readFile`, and `HttpServerResponse.file`. A plain open of `filePath` is a defect.
 */
const withOpenedFile = Effect.fn("AvalonContainedFile.withOpenedFile")(function* <A, E, R>(
  respond: Effect.Effect<A, E, R>,
  filePath: string,
  openFile: OpenMediaFile,
  bytes?: Uint8Array,
) {
  const fs = yield* FileSystem.FileSystem;
  const platform = yield* HttpPlatform.HttpPlatform;
  const streamOpened = (options?: BoundStreamOptions) =>
    bytes === undefined ? streamBoundHandle(openFile, options) : sliceBoundBytes(bytes, options);
  const readOpened = Effect.promise(async () => {
    const read = bytes ?? (await readExactFromOpenHandle(openFile, Number(openFile.info.size)));
    if (read === null) throw new Error(`The opened file '${filePath}' changed while read.`);
    return read;
  });
  const boundFs = FileSystem.FileSystem.of({
    ...fs,
    stat: Effect.fn("AvalonContainedFile.openedStat")(function* (path) {
      return path === filePath ? openedFileInfo(openFile.info) : yield* fs.stat(path);
    }),
    stream: (path, options) =>
      path === filePath ? streamOpened(options) : fs.stream(path, options),
    readFile: Effect.fn("AvalonContainedFile.openedReadFile")(function* (path) {
      return path === filePath ? yield* readOpened : yield* fs.readFile(path);
    }),
    readFileString: Effect.fn("AvalonContainedFile.openedReadFileString")(
      function* (path, encoding) {
        return path === filePath
          ? new TextDecoder(encoding).decode(yield* readOpened)
          : yield* fs.readFileString(path, encoding);
      },
    ),
    open: Effect.fn("AvalonContainedFile.openedOpen")(function* (path, options) {
      if (path === filePath) {
        return yield* Effect.die(new Error(`'${filePath}' is served from its opened file only.`));
      }
      return yield* fs.open(path, options);
    }),
  });
  const boundPlatform = HttpPlatform.HttpPlatform.of({
    ...platform,
    fileResponse: Effect.fn("AvalonContainedFile.openedFileResponse")(function* (path, options) {
      if (path !== filePath) return yield* platform.fileResponse(path, options);
      const size = openFile.info.size;
      const requested = toByteCount(options?.offset) ?? 0n;
      const offset = requested < size ? requested : size;
      const wanted = toByteCount(options?.bytesToRead);
      const length = wanted === undefined || wanted > size - offset ? size - offset : wanted;
      return HttpServerResponse.stream(streamOpened({ offset, bytesToRead: length }), {
        status: options?.status ?? 200,
        statusText: options?.statusText,
        headers: options?.headers,
        contentType: options?.contentType,
        contentLength: Number(length),
      });
    }),
  });
  return yield* respond.pipe(
    Effect.provideService(FileSystem.FileSystem, boundFs),
    Effect.provideService(HttpPlatform.HttpPlatform, boundPlatform),
  );
});

type BoundAssetFileInput = {
  readonly path: string;
  readonly download?: boolean;
  readonly fileName?: string;
  readonly mimeType?: string;
  readonly file?: OpenMediaFile;
  readonly renderIntent?: "mcp-app" | "file-preview";
  readonly mcpAppDocumentProof?: string;
  readonly htmlRenderScript?: string;
  readonly noStore?: boolean;
};

type BoundAssetResponder<R, E> = (
  boundAsset: BoundAssetFileInput,
  rangeHeader?: string,
  ifRangeHeader?: string,
  method?: "GET" | "HEAD",
  isFrameNavigation?: boolean,
  conditionalHeaders?: {
    readonly ifNoneMatch?: string | undefined;
    readonly ifModifiedSince?: string | undefined;
  },
) => Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>;

/**
 * Wraps `assetFileResponse` so resolved workspace assets are opened through their verified open
 * workspace root handle before serving, never re-opening a swapped symlink by path.
 * Falls back to `respond` unchanged for non-workspace assets and user-chosen network roots.
 */
export const HARD_LINK_REFUSED =
  "Not Found: this file has a second hard link, and files like that aren't opened while the agent sandbox is on.";

export const serveBoundAsset = <R, E>(suffix: string, respond: BoundAssetResponder<R, E>) =>
  Effect.fn("AvalonContainedFile.serveBoundAsset")(function* (
    asset: BoundAssetFileInput,
    rangeHeader?: string,
    ifRangeHeader?: string,
    method: "GET" | "HEAD" = "GET",
    isFrameNavigation = false,
    conditionalHeaders?: {
      readonly ifNoneMatch?: string | undefined;
      readonly ifModifiedSince?: string | undefined;
    },
  ) {
    const callRespond = (next: BoundAssetFileInput) =>
      respond(next, rangeHeader, ifRangeHeader, method, isFrameNavigation, conditionalHeaders);
    if (asset.file !== undefined) {
      return yield* withOpenedFile(callRespond(asset), asset.path, asset.file);
    }
    const separatorIndex = suffix.indexOf("/");
    if (separatorIndex <= 0) return yield* callRespond(asset);
    const [encodedPayload] = suffix.slice(0, separatorIndex).split(".");
    if (!encodedPayload) return yield* callRespond(asset);
    const claims = parseBoundAssetClaims(encodedPayload);
    if (
      claims === null ||
      (claims.kind !== "workspace-file-exact" &&
        claims.kind !== "workspace-file" &&
        claims.kind !== "project-favicon")
    ) {
      return yield* callRespond(asset);
    }
    const workspaceRoot = claims.workspaceRoot;
    if (typeof workspaceRoot !== "string") return yield* callRespond(asset);
    let relativePath: string | null = null;
    if (claims.kind === "workspace-file-exact" || claims.kind === "project-favicon") {
      relativePath = typeof claims.relativePath === "string" ? claims.relativePath : null;
    } else {
      const decoded = decodeAssetPathSegment(suffix.slice(separatorIndex + 1));
      if (decoded === null) return HttpServerResponse.text("Not Found", { status: 404 });
      const base = claims.baseRelativePath ?? ".";
      relativePath = base === "." ? decoded : NodePath.join(base, decoded);
    }
    if (relativePath === null) return yield* callRespond(asset);

    const config = yield* ServerConfig.ServerConfig;
    const singleLink = agentFenceSwitchedOn(yield* HostProcess.Environment);
    const opened = yield* Effect.acquireRelease(
      Effect.promise(async () => {
        const verified = await openVerifiedWorkspaceRoot(workspaceRoot, config, {
          allowPersonRootLink: false,
        });
        if (verified === null) return { _tag: "refused" as const };
        if (verified._tag === "network") return { _tag: "network" as const };
        try {
          if (!(await checkBoundRootPin(verified, workspaceRoot, claims))) {
            return { _tag: "refused" as const };
          }
          const file = await openFileBoundToVerifiedRoot(
            verified,
            workspaceRoot,
            relativePath,
            asset.path,
            singleLink,
          );
          if (file === null) return { _tag: "refused" as const };
          if (file === "hard_link") return { _tag: "hard_link" as const };
          if (!(await checkBoundRootPin(verified, workspaceRoot, claims))) {
            await file.handle.close().catch(() => {});
            return { _tag: "refused" as const };
          }
          return { _tag: "file" as const, file };
        } finally {
          await verified.close();
        }
      }),
      (result) =>
        result._tag === "file"
          ? Effect.promise(() => result.file.handle.close().catch(() => {}))
          : Effect.void,
    );
    // Open-by-path fallback is deliberate here: the workspace root is a network share the person chose.
    if (opened._tag === "network") return yield* callRespond(asset);
    if (opened._tag === "refused") {
      return HttpServerResponse.text("Not Found", { status: 404 });
    }
    if (opened._tag === "hard_link") {
      return HttpServerResponse.text(HARD_LINK_REFUSED, { status: 404 });
    }
    const openFile = opened.file;

    const hasRangeRequest = method === "GET" && Boolean(rangeHeader) && ifRangeHeader === undefined;
    const hasIfNoneMatch = conditionalHeaders?.ifNoneMatch !== undefined;

    if (asset.renderIntent === "file-preview") {
      const ext = NodePath.extname(asset.path).toLowerCase();
      const isHtml = ext === ".html" || ext === ".htm";
      const isAudioOrVideo =
        /^(?:audio|video)\//i.test(asset.mimeType ?? "") ||
        isWorkspaceAudioPreviewPath(asset.path) ||
        isWorkspaceVideoPreviewPath(asset.path);
      const byteLimit = isHtml ? HTML_PREVIEW_BOUNDED_BYTES : FILE_PREVIEW_BOUNDED_BYTES;
      if (
        !isAudioOrVideo &&
        !asset.download &&
        openFile.info.size <= BigInt(byteLimit) &&
        (isHtml || !hasRangeRequest || hasIfNoneMatch)
      ) {
        const bytes = yield* Effect.promise(() => readExactFromOpenHandle(openFile, byteLimit));
        if (bytes === null) {
          return HttpServerResponse.text("Not Found", { status: 404 });
        }
        return yield* withOpenedFile(callRespond(asset), asset.path, openFile, bytes);
      }
    }

    return yield* withOpenedFile(callRespond({ ...asset, file: openFile }), asset.path, openFile);
  });

const DIRECTORY_FLAGS = NodeFS.constants.O_RDONLY | (NodeFS.constants.O_DIRECTORY ?? 0);
const NO_FOLLOW = NodeFS.constants.O_NOFOLLOW ?? 0;

/** Opens `relative` beneath `dir`: through its descriptor when the platform can, else by path. */
const openBeneathAnchor = (
  dir: Pick<AnchoredDirectory, "handle" | "path" | "anchoredByFd">,
  relative: string,
  flags: number,
) =>
  dir.anchoredByFd
    ? openRelative(dir.handle, relative, flags)
    : NodeFS.promises.open(NodePath.join(dir.path, relative), flags);

type RefusedOpen = { readonly _tag: "refused"; readonly code: ContainedFileRefusalCode };

const anchorDirectory = async (
  directoryPath: string,
  open: () => Promise<NodeFS.promises.FileHandle>,
): Promise<AnchoredDirectory | RefusedOpen> => {
  const handle = await open().catch((cause: unknown) => errorCode(cause));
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
    return {
      handle,
      path: directoryPath,
      dev: info.dev,
      ino: info.ino,
      anchoredByFd: (await descriptorBackend()) !== null,
    };
  } catch {
    await handle.close().catch(() => {});
    return { _tag: "refused", code: "unreadable" };
  }
};

/** Opens an existing directory by its path without following a symlink on its final name. */
const openAnchoredDirectory = (
  directoryPath: string,
  options?: { readonly followFinal?: boolean },
): Promise<AnchoredDirectory | RefusedOpen> =>
  anchorDirectory(directoryPath, () =>
    NodeFS.promises.open(
      directoryPath,
      DIRECTORY_FLAGS | (options?.followFinal === true ? 0 : NO_FOLLOW),
    ),
  );

/** Opens the folder `name` inside `parent`, never following a link, relative to its descriptor. */
const openChildDirectory = (
  parent: AnchoredDirectory,
  name: string,
): Promise<AnchoredDirectory | RefusedOpen> =>
  anchorDirectory(NodePath.join(parent.path, name), () =>
    openBeneathAnchor(parent, name, DIRECTORY_FLAGS | NO_FOLLOW),
  );

/** Whether an anchored directory's path still names the exact same non-symlink directory. */
const isAnchoredDirectoryStillThere = (anchor: AnchoredDirectory): Promise<boolean> =>
  NodeFS.promises.lstat(anchor.path, { bigint: true }).then(
    (info) =>
      info.isDirectory() &&
      !info.isSymbolicLink() &&
      info.dev === anchor.dev &&
      info.ino === anchor.ino,
    () => false,
  );

/** A descriptor `openContainedFile` checked and left open for its caller to read and close. */
export type ContainedHandle = NodeFS.promises.FileHandle;
type AnchoredChildRefusal = { readonly _tag: "refused"; readonly code: ContainedFileRefusalCode };
type AnchorOf = Pick<AnchoredDirectory, "handle" | "path" | "anchoredByFd"> & {
  readonly dev?: bigint | undefined;
};
type ChildOptions = {
  readonly maxBytes?: number | undefined;
  readonly singleLink?: boolean | undefined;
};

/**
 * Opens one direct child file of an anchored directory through an `O_NOFOLLOW | O_NONBLOCK`
 * descriptor, checking regular-file status, single hard link, optional same-device containment,
 * and size cap on the opened descriptor itself; with a descriptor backend the kernel must name it
 * a child of the anchor's own descriptor (`realPath`). The caller owns the open handle.
 */
const openFromAnchoredDirectory = async (
  anchor: AnchorOf,
  fileName: string,
  options?: ChildOptions,
): Promise<
  | {
      readonly _tag: "ok";
      readonly handle: NodeFS.promises.FileHandle;
      readonly info: NodeFS.BigIntStats;
      readonly realPath: string | null;
    }
  | AnchoredChildRefusal
> => {
  // One name inside the anchor, never a path through or above it.
  if (fileName === "" || fileName === "." || fileName === ".." || /[\\/\0]/.test(fileName)) {
    return { _tag: "refused", code: "traversal" };
  }
  let handle: NodeFS.promises.FileHandle;
  try {
    handle = await openBeneathAnchor(
      anchor,
      fileName,
      NodeFS.constants.O_RDONLY | NO_FOLLOW | (NodeFS.constants.O_NONBLOCK ?? 0),
    );
  } catch (cause: unknown) {
    const code = errorCode(cause);
    if (code === "ENOENT") return { _tag: "refused", code: "not_found" };
    if (code === "ELOOP" || code === "EMLINK") return { _tag: "refused", code: "symlink" };
    return { _tag: "refused", code: "unreadable" };
  }
  const closeRefused = async (code: ContainedFileRefusalCode): Promise<AnchoredChildRefusal> => {
    await handle.close().catch(() => {});
    return { _tag: "refused", code };
  };
  try {
    const info = await handle.stat({ bigint: true });
    if (!info.isFile()) return await closeRefused("not_regular_file");
    if ((options?.singleLink ?? true) && info.nlink !== 1n) return await closeRefused("hard_link");
    if (anchor.dev !== undefined && info.dev !== anchor.dev)
      return await closeRefused("outside_root");
    let realPath: string | null = null;
    if (anchor.anchoredByFd) {
      const [fileReal, dirReal] = await Promise.all([
        descriptorPath(handle),
        descriptorPath(anchor.handle),
      ]);
      if (dirReal === null) return await closeRefused("changed");
      if (fileReal !== null && NodePath.dirname(fileReal) === dirReal) {
        realPath = fileReal;
      } else if (fileReal !== null && info.nlink > 1n) {
        // macOS may name a hard-linked file by another of its links. It was opened as the single
        // name `fileName` beneath this folder's descriptor without following a link, so it is here.
        realPath = NodePath.join(dirReal, fileName);
      } else {
        return await closeRefused("changed");
      }
    }
    const maxBytes = options?.maxBytes;
    if (maxBytes !== undefined && info.size > BigInt(maxBytes))
      return await closeRefused("too_large");
    const size = Number(info.size);
    if (!Number.isSafeInteger(size) || size < 0) return await closeRefused("too_large");
    return { _tag: "ok", handle, info, realPath };
  } catch {
    return await closeRefused("unreadable");
  }
};

/** `openFromAnchoredDirectory`, then every byte it holds, read through that same descriptor. */
const readFromAnchoredDirectory = async (
  anchor: AnchorOf,
  fileName: string,
  options?: ChildOptions,
): Promise<
  | {
      readonly _tag: "ok";
      readonly bytes: Uint8Array;
      readonly info: NodeFS.BigIntStats;
      readonly realPath: string | null;
    }
  | AnchoredChildRefusal
> => {
  const opened = await openFromAnchoredDirectory(anchor, fileName, options);
  if (opened._tag === "refused") return opened;
  const { handle, info, realPath } = opened;
  try {
    const size = Number(info.size);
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
    return { _tag: "ok", bytes, info, realPath };
  } catch {
    return { _tag: "refused", code: "unreadable" };
  } finally {
    await handle.close();
  }
};

type ResolvedAnchor = {
  readonly openStart: string;
  readonly rootSegments: ReadonlyArray<string>;
  readonly expectedRootPath: string;
  readonly relative: string;
  readonly hasTrustedParent: boolean;
  readonly agentWritable: boolean;
};

const resolveAnchor = async (
  normalizedFile: string,
  allowedRoots: ReadonlyArray<AllowedRoot>,
): Promise<ResolvedAnchor | null> => {
  let best: ResolvedAnchor | null = null;
  for (const root of allowedRoots) {
    const trimmedRoot = root.path.trim();
    if (trimmedRoot.length === 0) continue;
    const lexicalRoot = NodePath.resolve(trimmedRoot);

    if (root.kind === "server") {
      const realRoot = await NodeFS.promises.realpath(lexicalRoot).catch(() => null);
      if (realRoot === null) continue;
      const relative =
        isStrictlyWithin(normalizedFile, realRoot) ?? isStrictlyWithin(normalizedFile, lexicalRoot);
      if (relative === null) continue;
      if (best === null || realRoot.length > best.expectedRootPath.length) {
        best = {
          openStart: realRoot,
          rootSegments: [],
          expectedRootPath: realRoot,
          relative,
          hasTrustedParent: true,
          agentWritable: false,
        };
      }
      continue;
    }

    // Agent-controlled root: never follow `lexicalRoot` via `realpath`. Anchor at a server-owned
    // `trustedParent` when provided (else `dirname(lexicalRoot)`) and walk every remaining segment
    // including the root's own final name with `O_DIRECTORY | O_NOFOLLOW`.
    let openStart: string | null = null;
    let rootSegments: ReadonlyArray<string> | null = null;
    let hasTrustedParent = false;

    const trimmedParent = root.trustedParent?.trim();
    if (trimmedParent !== undefined && trimmedParent.length > 0) {
      const lexicalParent = NodePath.resolve(trimmedParent);
      const realParent = await NodeFS.promises.realpath(lexicalParent).catch(() => null);
      if (realParent !== null) {
        const rootRel =
          isStrictlyWithin(lexicalRoot, realParent) ?? isStrictlyWithin(lexicalRoot, lexicalParent);
        if (rootRel !== null) {
          const segments = rootRel.split(NodePath.sep).filter((segment) => segment.length > 0);
          if (
            segments.length > 0 &&
            !segments.some((segment) => segment === "." || segment === "..")
          ) {
            openStart = realParent;
            rootSegments = segments;
            hasTrustedParent = true;
          }
        }
      }
    }

    if (openStart === null || rootSegments === null) {
      const parentDir = NodePath.dirname(lexicalRoot);
      const rootBase = NodePath.basename(lexicalRoot);
      if (parentDir === lexicalRoot || rootBase.length === 0) continue;
      const realParentDir = await NodeFS.promises.realpath(parentDir).catch(() => null);
      if (realParentDir === null) continue;
      openStart = realParentDir;
      rootSegments = [rootBase];
      hasTrustedParent = false;
    }

    const expectedRootPath = NodePath.join(openStart, ...rootSegments);
    const relative =
      isStrictlyWithin(normalizedFile, expectedRootPath) ??
      isStrictlyWithin(normalizedFile, lexicalRoot);
    if (relative === null) continue;
    if (best === null || expectedRootPath.length > best.expectedRootPath.length) {
      best = {
        openStart,
        rootSegments,
        expectedRootPath,
        relative,
        hasTrustedParent,
        agentWritable: true,
      };
    }
  }
  return best;
};

/**
 * Reads a regular file strictly inside an allowed root: walks every directory segment (including
 * agent-controlled root segments) with `O_DIRECTORY | O_NOFOLLOW`, opens the file with
 * `O_NOFOLLOW | O_NONBLOCK`, verifies `fstat` and `realpath` containment, and re-checks `(dev, ino)`
 * after reading to close TOCTOU swaps.
 */
export const readContainedFile = async (
  rawFilePath: string,
  options: ReadContainedFileOptions,
): Promise<ContainedFileResult> => {
  const read = await containedChild(rawFilePath, options, readFromAnchoredDirectory, () =>
    Promise.resolve(),
  );
  return read._tag === "ok"
    ? { _tag: "ok", bytes: read.taken.bytes, realPath: read.realPath }
    : read;
};

/**
 * `readContainedFile`'s every check, on a descriptor left open instead of bytes read: the caller
 * reads that same descriptor, never the path again, and closes it.
 */
export const openContainedFile = async (
  rawFilePath: string,
  options: ReadContainedFileOptions,
): Promise<
  | {
      readonly _tag: "ok";
      readonly handle: NodeFS.promises.FileHandle;
      readonly info: NodeFS.BigIntStats;
      readonly realPath: string;
    }
  | AnchoredChildRefusal
> => {
  const opened = await containedChild(rawFilePath, options, openFromAnchoredDirectory, (taken) =>
    taken.handle.close().catch(() => {}),
  );
  return opened._tag === "ok"
    ? {
        _tag: "ok",
        handle: opened.taken.handle,
        info: opened.taken.info,
        realPath: opened.realPath,
      }
    : opened;
};

/** The walk both share; `release` lets go of what `take` got when a check after it refuses. */
const containedChild = async <
  T extends { readonly info: NodeFS.BigIntStats; readonly realPath: string | null },
>(
  rawFilePath: string,
  options: ReadContainedFileOptions,
  take: (
    anchor: AnchoredDirectory,
    fileName: string,
    options: ChildOptions,
  ) => Promise<({ readonly _tag: "ok" } & T) | AnchoredChildRefusal>,
  release: (taken: T) => Promise<void>,
): Promise<
  { readonly _tag: "ok"; readonly taken: T; readonly realPath: string } | AnchoredChildRefusal
> => {
  const nonEmptyAllowedRoots = options.allowedRoots.filter((root) => root.path.trim().length > 0);
  if (nonEmptyAllowedRoots.length === 0) {
    throw new RangeError("readContainedFile requires at least one allowed root");
  }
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

  const anchor = await resolveAnchor(normalizedFile, nonEmptyAllowedRoots);
  if (anchor === null) {
    return { _tag: "refused", code: "outside_root" };
  }
  const { openStart, rootSegments, expectedRootPath, relative, hasTrustedParent, agentWritable } =
    anchor;
  const activeDeniedRoots = deniedRoots.filter((denied) =>
    isWithinRealRoot(denied, expectedRootPath),
  );
  const segments = relative.split(NodePath.sep).filter((segment) => segment.length > 0);
  if (segments.length === 0 || segments.some((segment) => segment === "." || segment === "..")) {
    return { _tag: "refused", code: "traversal" };
  }
  const fileDirSegments = segments.slice(0, -1);
  const fileName = segments[segments.length - 1]!;

  const openedDirs: Array<AnchoredDirectory> = [];
  let verifyFirstOpenedDir = false;
  try {
    const startDir = await openAnchoredDirectory(openStart, { followFinal: true });
    let walkSegments: ReadonlyArray<string>;
    if ("_tag" in startDir) {
      // Under an execute-only (0711) unowned parent, open the agent root itself with O_NOFOLLOW.
      if (!hasTrustedParent && startDir.code === "unreadable") {
        const directRoot = await openAnchoredDirectory(expectedRootPath);
        if ("_tag" in directRoot) return directRoot;
        openedDirs.push({ ...directRoot, path: expectedRootPath });
        verifyFirstOpenedDir = true;
        walkSegments = fileDirSegments;
      } else {
        return startDir;
      }
    } else {
      openedDirs.push(startDir);
      walkSegments = [...rootSegments, ...fileDirSegments];
    }

    let current = openedDirs[0]!;
    if (
      verifyFirstOpenedDir &&
      activeDeniedRoots.some((denied) => isWithinRealRoot(current.path, denied))
    ) {
      return { _tag: "refused", code: "outside_root" };
    }
    for (const segment of walkSegments) {
      const nextLogicalPath = NodePath.join(current.path, segment);
      if (activeDeniedRoots.some((denied) => isWithinRealRoot(nextLogicalPath, denied))) {
        return { _tag: "refused", code: "outside_root" };
      }
      const opened = await openChildDirectory(current, segment);
      if ("_tag" in opened) return opened;
      openedDirs.push(opened);
      current = opened;
    }

    const finalLogicalPath = NodePath.join(current.path, fileName);
    if (activeDeniedRoots.some((denied) => isWithinRealRoot(finalLogicalPath, denied))) {
      return { _tag: "refused", code: "outside_root" };
    }

    const read = await take(current, fileName, {
      maxBytes: options.maxBytes,
      singleLink: (agentWritable && (options.agentSandbox ?? true)) || options.singleLink,
    });
    if (read._tag === "refused") return read;
    let kept = false;
    try {
      // Re-verify realpath containment and non-symlink identity after reading through the fd.
      const realFinal = await NodeFS.promises.realpath(finalLogicalPath).catch(() => null);
      if (realFinal === null) return { _tag: "refused", code: "changed" };
      if (realFinal !== finalLogicalPath) return { _tag: "refused", code: "symlink" };
      if (!isWithinRealRoot(realFinal, expectedRootPath)) {
        return { _tag: "refused", code: "outside_root" };
      }
      if (activeDeniedRoots.some((denied) => isWithinRealRoot(realFinal, denied))) {
        return { _tag: "refused", code: "outside_root" };
      }

      if (current.anchoredByFd) {
        // Proven on the descriptors: the kernel names the file the bytes came from (or, for a hard
        // link, the folder it was opened in) at the requested path, and its root as the expected root.
        const rootReal = await descriptorPath(
          openedDirs[verifyFirstOpenedDir ? 0 : rootSegments.length]!.handle,
        );
        if (read.realPath !== realFinal || rootReal !== expectedRootPath) {
          return { _tag: "refused", code: "changed" };
        }
      } else {
        // Check every walked directory (including the agent root itself) via lstat (dev, ino).
        for (const dir of verifyFirstOpenedDir ? openedDirs : openedDirs.slice(1)) {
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

      kept = true;
      return { _tag: "ok", taken: read, realPath: realFinal };
    } finally {
      if (!kept) await release(read);
    }
  } finally {
    for (const dir of openedDirs.toReversed()) {
      await dir.handle.close().catch(() => {});
    }
  }
};

/** `readContainedFile`, with the agent sandbox switch read from the provided host environment. */
export const readContained = Effect.fn("AvalonContainedFile.readContained")(function* (
  rawFilePath: string,
  options: Omit<ReadContainedFileOptions, "agentSandbox">,
) {
  const agentSandbox = agentFenceSwitchedOn(yield* HostProcess.Environment);
  return yield* Effect.promise(() => readContainedFile(rawFilePath, { ...options, agentSandbox }));
});
