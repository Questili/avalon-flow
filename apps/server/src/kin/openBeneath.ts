// @effect-diagnostics nodeBuiltinImport:off -- opens children relative to directory descriptors, which Effect's FileSystem cannot express.
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Koffi from "koffi";

type FileHandle = NodeFS.promises.FileHandle;

/**
 * Opens a name relative to a folder's descriptor, so swapping the folder's path for a link can't
 * redirect it, and names what a descriptor is open on. Linux: `/proc/self/fd`. macOS: `openat` and
 * `fcntl(F_GETPATH)` through koffi (already shipped for read-aloud). None elsewhere (Windows).
 */
export interface DescriptorBackend {
  readonly openChild: (dir: FileHandle, relative: string, flags: number) => Promise<FileHandle>;
  readonly descriptorPath: (handle: FileHandle) => Promise<string | null>;
  /** Flags for a folder that is only walked through, never listed. */
  readonly walkFlags: number;
  /** Set when the platform needs a backend and has none: why every open is refused. */
  readonly unavailable?: string;
}

const { O_RDONLY, O_DIRECTORY = 0, O_NOFOLLOW = 0, O_NONBLOCK = 0 } = NodeFS.constants;
// Linux's O_PATH (Node doesn't export it): walks folders the server may search but not list.
const LINUX_O_PATH = 0o10000000;
const LINUX_O_CLOEXEC = 0o2000000;
const DARWIN_O_CLOEXEC = 0x1000000;
const DARWIN_F_GETPATH = 50;
const DARWIN_MAXPATHLEN = 1024;

const procDescriptorPath = (handle: FileHandle) =>
  NodeFS.promises.readlink(`/proc/self/fd/${handle.fd}`).catch(() => null);

const procBackend: DescriptorBackend = {
  openChild: (dir, relative, flags) =>
    NodeFS.promises.open(`/proc/self/fd/${dir.fd}/${relative}`, flags),
  descriptorPath: procDescriptorPath,
  walkFlags: LINUX_O_PATH | O_DIRECTORY | O_NOFOLLOW,
};

const errnoName = (errno: number) =>
  Object.entries(NodeOS.constants.errno).find(([, value]) => value === errno)?.[0] ?? "EIO";

const loadKoffi = (): typeof Koffi =>
  NodeModule.createRequire(import.meta.url)("koffi") as typeof Koffi;

/** `openat` through libc; the raw descriptor is handed to Node by reopening `/dev/fd/<n>`. */
const openatBackend = (input: {
  readonly library: string;
  readonly cloexec: number;
  readonly walkFlags: number;
  readonly descriptorPath?: DescriptorBackend["descriptorPath"];
}): DescriptorBackend => {
  const koffi = loadKoffi();
  const libc = koffi.load(input.library);
  const openat = libc.func("int openat(int fd, const char *path, int oflag, ...)");
  const fcntl = libc.func("int fcntl(int fd, int cmd, ...)");
  const close = libc.func("int close(int fd)");
  // These calls block the event loop for as long as the kernel takes; folders on a stalled
  // network mount stall the server with them.
  return {
    openChild: async (dir, relative, flags) => {
      // A C string ends at NUL, so libc would open a shorter name; Node refuses such paths too.
      if (relative.includes("\0")) {
        throw Object.assign(new Error(`EINVAL: openat '${relative}'`), { code: "EINVAL" });
      }
      const raw = openat(dir.fd, relative, flags | input.cloexec) as number;
      if (raw < 0) {
        const code = errnoName(koffi.errno());
        throw Object.assign(new Error(`${code}: openat '${relative}'`), { code });
      }
      try {
        // On macOS, opening /dev/fd/<n> duplicates <n>: the same open file, never a new lookup.
        return await NodeFS.promises.open(`/dev/fd/${raw}`, O_RDONLY | (flags & O_NONBLOCK));
      } finally {
        close(raw);
      }
    },
    descriptorPath:
      input.descriptorPath ??
      (async (handle) => {
        const buffer = koffi.alloc("char", DARWIN_MAXPATHLEN);
        try {
          if ((fcntl(handle.fd, DARWIN_F_GETPATH, "void *", buffer) as number) < 0) return null;
          return koffi.decode(buffer, "char", -1) as string;
        } finally {
          koffi.free(buffer);
        }
      }),
    walkFlags: input.walkFlags,
  };
};

/** A backend is used only once it has opened `/usr` relative to `/` and named it correctly. */
const probe = async (backend: DescriptorBackend): Promise<DescriptorBackend | null> => {
  const root = await NodeFS.promises.open("/", O_RDONLY | O_DIRECTORY);
  try {
    const child = await backend.openChild(root, "usr", O_RDONLY | O_DIRECTORY | O_NOFOLLOW);
    try {
      const [opened, byPath, named] = await Promise.all([
        child.stat({ bigint: true }),
        NodeFS.promises.lstat("/usr", { bigint: true }),
        backend.descriptorPath(child),
      ]);
      return opened.dev === byPath.dev && opened.ino === byPath.ino && named === "/usr"
        ? backend
        : null;
    } finally {
      await child.close();
    }
  } finally {
    await root.close();
  }
};

/**
 * A host without a backend, Windows aside: every descriptor-relative open fails with `reason`, so
 * the reads this protects are refused instead of falling back to path checks a folder swap can race.
 */
export const unavailableBackend = (reason: string): DescriptorBackend => ({
  openChild: () => Promise.reject(Object.assign(new Error(reason), { code: "ENOTSUP" })),
  descriptorPath: async () => null,
  walkFlags: O_RDONLY | O_DIRECTORY | O_NOFOLLOW,
  unavailable: reason,
});

const platformCandidates: ReadonlyArray<() => DescriptorBackend> = [
  () => procBackend,
  () =>
    openatBackend({
      library: "/usr/lib/libSystem.B.dylib",
      cloexec: DARWIN_O_CLOEXEC,
      walkFlags: O_RDONLY | O_DIRECTORY | O_NOFOLLOW,
    }),
];

// Chosen by what works rather than by platform name: a Linux without /proc, or any other
// system, falls through to macOS's libc. Only Windows, which has neither, checks by path.
const selectBackend = async (
  candidates = platformCandidates,
  platform: string = HostProcess.Platform.defaultValue(),
): Promise<DescriptorBackend | null> => {
  let failure: unknown;
  for (const candidate of candidates) {
    failure = "its probe named /usr wrongly";
    const chosen = await Promise.resolve()
      .then(() => probe(candidate()))
      .catch((cause: unknown) => {
        failure = cause;
        return null;
      });
    if (chosen !== null) return chosen;
  }
  if (platform === "win32") return null;
  return unavailableBackend(`its safe way of opening files could not start (${String(failure)})`);
};

let selected: Promise<DescriptorBackend | null> | undefined;

/**
 * The platform's backend, or null on Windows, which has none: callers there check by path. Never
 * null elsewhere (see `unavailableBackend`).
 */
export const descriptorBackend = (): Promise<DescriptorBackend | null> =>
  (selected ??= selectBackend());

/**
 * Chooses the backend when the server starts, through its logger, so a host that refuses these
 * reads says so once at start rather than failing quietly at the first preview.
 */
export const layerStartupProbe = Layer.effectDiscard(
  Effect.gen(function* () {
    const backend = yield* Effect.promise(descriptorBackend);
    if (backend?.unavailable !== undefined) {
      yield* Effect.logError(
        `File previews, downloads and agent file reads are refused on this host: ${backend.unavailable}.`,
      );
    }
  }),
);

// Vitest sets VITEST; outside a test run the backend can't be swapped.
const testsOnly = (name: string) => {
  if (process.env.VITEST === undefined) throw new Error(`${name} is for tests only.`);
};

/** Tests only: how the backend is chosen, from `candidates`, on `platform`. */
export const selectBackendFrom = (
  candidates: ReadonlyArray<() => DescriptorBackend>,
  platform: string,
) => {
  testsOnly("selectBackendFrom");
  return selectBackend(candidates, platform);
};

/** Tests only: run every caller through a given backend (null: as if the platform had none). */
export const useDescriptorBackend = (backend: DescriptorBackend | null | undefined) => {
  testsOnly("useDescriptorBackend");
  selected = backend === undefined ? undefined : Promise.resolve(backend);
};

/**
 * Tests only: the platform's backend, with each open of a child called `name` run through
 * `around`, so a test can swap folders at the call the backend really makes. Undo with
 * `useDescriptorBackend(undefined)`. False when the platform has no backend.
 */
export const aroundChildOpen = async (
  name: string,
  around: (open: () => Promise<FileHandle>) => Promise<FileHandle>,
): Promise<boolean> => {
  testsOnly("aroundChildOpen");
  const platform = await descriptorBackend();
  if (platform === null) return false;
  useDescriptorBackend({
    ...platform,
    openChild: (dir, relative, flags) =>
      relative === name
        ? around(() => platform.openChild(dir, relative, flags))
        : platform.openChild(dir, relative, flags),
  });
  return true;
};

/** Linux's libc `openat`, so the macOS code path can be exercised on Linux. */
export const linuxOpenatBackend = () =>
  openatBackend({
    library: "libc.so.6",
    cloexec: LINUX_O_CLOEXEC,
    walkFlags: O_RDONLY | O_DIRECTORY | O_NOFOLLOW,
    descriptorPath: procDescriptorPath,
  });

/** Opens `relative` beneath the folder `dir` is open on. Throws when there is no backend. */
export const openRelative = async (
  dir: FileHandle,
  relative: string,
  flags: number,
): Promise<FileHandle> => {
  const backend = await descriptorBackend();
  if (backend === null) throw new Error("No descriptor-relative open on this platform.");
  return backend.openChild(dir, relative, flags);
};

/** The path the kernel records for an open descriptor, or null when it can't say. */
export const descriptorPath = async (handle: FileHandle): Promise<string | null> => {
  const backend = await descriptorBackend();
  return backend === null ? null : backend.descriptorPath(handle);
};

/**
 * Opens an absolute path that has no links in it, one name at a time from `/`, each relative to
 * the folder opened before it and never following a link, then checks the opened file itself:
 * a regular file, the expected identity when given, and named by the kernel as `filePath`.
 * Undefined when the platform has no backend, so the caller keeps its own checks.
 */
export const openCanonicalFile = async (
  filePath: string,
  identity?: { readonly device: string; readonly inode: string },
): Promise<
  { readonly handle: FileHandle; readonly info: NodeFS.BigIntStats } | null | undefined
> => {
  const backend = await descriptorBackend();
  if (backend === null) return undefined;
  if (!NodePath.isAbsolute(filePath) || NodePath.resolve(filePath) !== filePath) return null;
  const names = filePath.split(NodePath.sep).filter((name) => name.length > 0);
  const leaf = names.pop();
  if (leaf === undefined) return null;
  const root = await NodeFS.promises
    .open(NodePath.parse(filePath).root, O_RDONLY | O_DIRECTORY)
    .catch(() => null);
  if (root === null) return null;
  let dir: FileHandle = root;
  try {
    for (const name of names) {
      const next = await backend.openChild(dir, name, backend.walkFlags).catch(() => null);
      if (next === null) return null;
      await dir.close().catch(() => {});
      dir = next;
      const info = await dir.stat().catch(() => null);
      if (info === null || !info.isDirectory()) return null;
    }
    const handle = await backend
      .openChild(dir, leaf, O_RDONLY | O_NOFOLLOW | O_NONBLOCK)
      .catch(() => null);
    if (handle === null) return null;
    let kept = false;
    try {
      const info = await handle.stat({ bigint: true });
      if (!info.isFile() || info.ino === 0n) return null;
      if (
        identity !== undefined &&
        (info.dev.toString() !== identity.device || info.ino.toString() !== identity.inode)
      ) {
        return null;
      }
      // macOS may name a hard-linked file by another of its links. The leaf was opened as one
      // name without following a link, so the folder it was opened in names it as well.
      if (
        (await backend.descriptorPath(handle)) !== filePath &&
        (info.nlink === 1n || (await backend.descriptorPath(dir)) !== NodePath.dirname(filePath))
      ) {
        return null;
      }
      kept = true;
      return { handle, info };
    } finally {
      if (!kept) await handle.close().catch(() => {});
    }
  } finally {
    await dir.close().catch(() => {});
  }
};
