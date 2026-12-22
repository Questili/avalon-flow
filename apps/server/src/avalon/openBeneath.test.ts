// oxlint-disable effecttsgo/node-builtin-import -- tests plant links and swap folders at the open boundary.
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeWorkerThreads from "node:worker_threads";

import { symlinksSupported } from "@t3tools/shared/testing/symlinks";
import { assert, describe, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import { vi } from "vite-plus/test";

import { openMediaFile } from "../assets/MediaFile.ts";
import { readContainedFile } from "./containedFile.ts";
import {
  type DescriptorBackend,
  descriptorBackend,
  layerStartupProbe,
  linuxOpenatBackend,
  openCanonicalFile,
  selectBackendFrom,
  unavailableBackend,
  useDescriptorBackend,
} from "./openBeneath.ts";

const tempDir = Effect.acquireRelease(
  Effect.sync(() =>
    NodeFS.realpathSync(NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "avalon-beneath-"))),
  ),
  (root) => Effect.sync(() => NodeFS.rmSync(root, { recursive: true, force: true })),
);

/** Runs the test through a backend, then lets the platform choose again. */
const withBackend = (backend: DescriptorBackend) =>
  Effect.acquireRelease(
    Effect.sync(() => useDescriptorBackend(backend)),
    () => Effect.sync(() => useDescriptorBackend(undefined)),
  );

/** As on macOS: no `/proc/self/fd` to stat, so nothing can be opened through it by path. */
const withoutProc = Effect.acquireRelease(
  Effect.sync(() => {
    const stat = NodeFS.promises.stat.bind(NodeFS.promises);
    return vi
      .spyOn(NodeFS.promises, "stat")
      .mockImplementation(((target: NodeFS.PathLike, options?: NodeFS.StatOptions) =>
        String(target).startsWith("/proc/")
          ? Promise.reject(Object.assign(new Error("ENOENT"), { code: "ENOENT" }))
          : stat(target, options)) as typeof NodeFS.promises.stat);
  }),
  (spy) => Effect.sync(() => spy.mockRestore()),
);

/** A folder that is swapped for a link to `outside` and back, by name, as a test decides. */
const swappableFolder = (folder: string, outside: string) => {
  let isLink = false;
  return {
    toLink: () => {
      if (isLink) return;
      NodeFS.renameSync(folder, `${folder}-orig`);
      NodeFS.symlinkSync(outside, folder);
      isLink = true;
    },
    toReal: () => {
      if (!isLink) return;
      NodeFS.unlinkSync(folder);
      NodeFS.renameSync(`${folder}-orig`, folder);
      isLink = false;
    },
  };
};

const plantInsideAndOutside = (root: string) => {
  const allowed = NodePath.join(root, "allowed");
  const sub = NodePath.join(allowed, "sub");
  const outside = NodePath.join(root, "outside");
  NodeFS.mkdirSync(sub, { recursive: true });
  NodeFS.mkdirSync(outside, { recursive: true });
  NodeFS.writeFileSync(NodePath.join(sub, "data.txt"), "safe-inside");
  NodeFS.writeFileSync(NodePath.join(outside, "data.txt"), "CANARY-OUTSIDE");
  return { allowed, sub, outside, file: NodePath.join(sub, "data.txt") };
};

const readAll = async (handle: NodeFS.promises.FileHandle) => {
  try {
    return (await handle.readFile()).toString("utf8");
  } finally {
    await handle.close();
  }
};

const onMac = HostProcess.Platform.defaultValue() === "darwin";
const onLinux = NodeFS.existsSync("/proc/self/fd");

/** On Linux, the macOS code path (`openat` through libc) with glibc and `/proc` for names. */
const libcOpenat = (() => {
  if (!onLinux) return null;
  try {
    return linuxOpenatBackend();
  } catch {
    return null;
  }
})();

/** The `openat` backend: the Mac's own, or on Linux the same code through glibc. */
const openatBackend = async () => (onMac ? descriptorBackend() : libcOpenat);

const backends = [
  {
    name: onMac ? "openat and F_GETPATH (macOS)" : "/proc/self/fd (Linux)",
    make: () => descriptorBackend(),
  },
  ...(onLinux ? [{ name: "openat through libc (the macOS code path)", make: openatBackend }] : []),
];

describe.skipIf(!(onMac || (onLinux && libcOpenat !== null)) || !symlinksSupported)(
  "openBeneath",
  () => {
    it.effect.each(backends)(
      "opens only a link-free path and checks the opened file, via $name",
      (backend) =>
        Effect.gen(function* () {
          const chosen = yield* Effect.promise(backend.make);
          assert.isNotNull(chosen);
          yield* withBackend(chosen!);
          const root = yield* tempDir;
          const { sub, outside, file } = plantInsideAndOutside(root);

          const opened = yield* Effect.promise(() => openCanonicalFile(file));
          assert.isOk(opened);
          assert.strictEqual(yield* Effect.promise(() => readAll(opened!.handle)), "safe-inside");

          const info = NodeFS.statSync(file, { bigint: true });
          const wrongIdentity = { device: info.dev.toString(), inode: `${info.ino + 1n}` };
          assert.isNull(yield* Effect.promise(() => openCanonicalFile(file, wrongIdentity)));

          const linkedFolder = NodePath.join(root, "linked");
          NodeFS.symlinkSync(sub, linkedFolder);
          assert.isNull(
            yield* Effect.promise(() => openCanonicalFile(NodePath.join(linkedFolder, "data.txt"))),
          );
          const linkedFile = NodePath.join(sub, "link.txt");
          NodeFS.symlinkSync(NodePath.join(outside, "data.txt"), linkedFile);
          assert.isNull(yield* Effect.promise(() => openCanonicalFile(linkedFile)));
          assert.isNull(yield* Effect.promise(() => openCanonicalFile(`${sub}/../sub/data.txt`)));
          assert.isNull(yield* Effect.promise(() => openCanonicalFile(`${file}/`)));
          assert.isNull(yield* Effect.promise(() => openCanonicalFile(`${file}\0.txt`)));
          const subDir = yield* Effect.promise(() =>
            NodeFS.promises.open(sub, NodeFS.constants.O_RDONLY | NodeFS.constants.O_DIRECTORY),
          );
          // A NUL would end libc's C string early and open `data.txt` itself.
          const truncated = yield* Effect.promise(() =>
            chosen!.openChild(subDir, "data.txt\0.txt", NodeFS.constants.O_RDONLY).then(
              (handle) => handle.close().then(() => "opened"),
              (error: NodeJS.ErrnoException) => error.code,
            ),
          );
          yield* Effect.promise(() => subDir.close());
          assert.notStrictEqual(truncated, "opened");
        }).pipe(Effect.scoped),
    );

    it.effect.skipIf(!onMac)("uses the macOS backend on a Mac", () =>
      Effect.gen(function* () {
        const chosen = yield* Effect.promise(descriptorBackend);
        assert.isNotNull(chosen);
        // macOS walks folders it can list; Linux's O_PATH is never set there.
        assert.strictEqual(chosen!.walkFlags & 0o10000000, 0);
        const root = yield* tempDir;
        const { file } = plantInsideAndOutside(root);
        const opened = yield* Effect.promise(() => openCanonicalFile(file));
        assert.isOk(opened);
        assert.strictEqual(yield* Effect.promise(() => readAll(opened!.handle)), "safe-inside");
      }).pipe(Effect.scoped),
    );

    it.effect("refuses rather than checking by path when the backend can't start on a Mac", () =>
      Effect.gen(function* () {
        yield* withBackend(unavailableBackend("no openat here"));
        const root = yield* tempDir;
        const { file } = plantInsideAndOutside(root);
        assert.isNull(yield* Effect.promise(() => openCanonicalFile(file)));
        assert.isNull(yield* openMediaFile(file));
        const read = yield* Effect.promise(() =>
          readContainedFile(file, { allowedRoots: [{ kind: "agent", path: root }] }),
        );
        assert.strictEqual(read._tag, "refused");

        const logs: Array<unknown> = [];
        yield* Layer.build(layerStartupProbe).pipe(
          Effect.provide(Logger.layer([Logger.make((entry) => void logs.push(entry.message))])),
        );
        assert.lengthOf(logs, 1);
        assert.include(
          JSON.stringify(logs),
          "File previews, downloads and agent file reads are refused on this host: no openat here.",
        );
      }).pipe(Effect.scoped),
    );

    it.effect.each(backends)(
      "opens a hard-linked file however the kernel names it, via $name",
      (backend) =>
        Effect.gen(function* () {
          const chosen = yield* Effect.promise(backend.make);
          yield* withBackend(chosen!);
          const root = yield* tempDir;
          const { sub, outside } = plantInsideAndOutside(root);
          // macOS sometimes (a few in a hundred here) names the file by the link opened last.
          const refused: Array<number> = [];
          for (let i = 0; i < 500; i += 1) {
            const original = NodePath.join(outside, `shared-${i}.txt`);
            const linked = NodePath.join(sub, `linked-${i}.txt`);
            NodeFS.writeFileSync(original, `shared-${i}`);
            NodeFS.linkSync(original, linked);
            const first = yield* Effect.promise(() => NodeFS.promises.open(original, "r"));
            yield* Effect.promise(() => chosen!.descriptorPath(first));
            yield* Effect.promise(() => first.close());
            const opened = yield* Effect.promise(() => openCanonicalFile(linked));
            if (opened === null || opened === undefined) refused.push(i);
            else
              assert.strictEqual(
                yield* Effect.promise(() => readAll(opened.handle)),
                `shared-${i}`,
              );
          }
          assert.deepStrictEqual(refused, []);
        }).pipe(Effect.scoped),
    );

    it.effect.each(backends)(
      "reads the folder it opened when the folder is swapped for a link while its file opens, via $name",
      (backend) =>
        Effect.gen(function* () {
          const chosen = yield* Effect.promise(backend.make);
          const root = yield* tempDir;
          const { sub, outside, file } = plantInsideAndOutside(root);
          const swap = swappableFolder(sub, outside);
          let swaps = 0;
          yield* withBackend({
            ...chosen!,
            openChild: async (dir, relative, flags) => {
              if (relative !== "data.txt") return chosen!.openChild(dir, relative, flags);
              swaps += 1;
              swap.toLink();
              try {
                return await chosen!.openChild(dir, relative, flags);
              } finally {
                swap.toReal();
              }
            },
          });

          const opened = yield* Effect.promise(() => openCanonicalFile(file));
          assert.strictEqual(swaps, 1);
          assert.isOk(opened);
          assert.strictEqual(yield* Effect.promise(() => readAll(opened!.handle)), "safe-inside");

          const read = yield* Effect.promise(() =>
            readContainedFile(file, { allowedRoots: [{ kind: "agent", path: root }] }),
          );
          assert.strictEqual(swaps, 2);
          assert.deepStrictEqual(
            read._tag === "ok" ? Buffer.from(read.bytes).toString("utf8") : read,
            "safe-inside",
          );
        }).pipe(Effect.scoped),
    );

    it.effect(
      "never returns an outside file when the parent is swapped out and back around every by-path check (the macOS gap)",
      () =>
        Effect.gen(function* () {
          yield* withBackend((yield* Effect.promise(openatBackend))!);
          yield* withoutProc;
          const root = yield* tempDir;
          const { sub, outside, file } = plantInsideAndOutside(root);
          const swap = swappableFolder(sub, outside);
          let byPathOpens = 0;
          // Without a descriptor-relative open, the read went: open(file) by path, realpath(file),
          // lstat(folders), lstat(file). A link during the open and the last lstat, and the real
          // folder in between, passed every check while the bytes came from outside.
          const open = NodeFS.promises.open.bind(NodeFS.promises);
          const realpath = NodeFS.promises.realpath.bind(NodeFS.promises);
          const lstat = NodeFS.promises.lstat.bind(NodeFS.promises);
          using _open = vi
            .spyOn(NodeFS.promises, "open")
            .mockImplementation(async (target: NodeFS.PathLike, flags?: string | number) => {
              if (String(target) === file) {
                byPathOpens += 1;
                swap.toLink();
              }
              return open(target, flags);
            });
          using _realpath = vi
            .spyOn(NodeFS.promises, "realpath")
            .mockImplementation(async (target: NodeFS.PathLike) => {
              if (String(target) === file) swap.toReal();
              return realpath(target);
            });
          using _lstat = vi.spyOn(NodeFS.promises, "lstat").mockImplementation((async (
            target: NodeFS.PathLike,
            options?: NodeFS.StatOptions,
          ) => {
            if (String(target) !== file) return lstat(target, options);
            swap.toLink();
            try {
              return await lstat(target, options);
            } finally {
              swap.toReal();
            }
          }) as typeof NodeFS.promises.lstat);

          const read = yield* Effect.promise(() =>
            readContainedFile(file, { allowedRoots: [{ kind: "agent", path: root }] }),
          );
          swap.toReal();
          assert.deepStrictEqual(
            read._tag === "ok" ? Buffer.from(read.bytes).toString("utf8") : read._tag,
            "safe-inside",
          );
          assert.strictEqual(byPathOpens, 0, "the file is opened through its folder's descriptor");
        }).pipe(Effect.scoped),
    );

    it.effect(
      "never returns an outside canary during a real concurrent parent swap race through openat (the macOS code path)",
      () =>
        Effect.gen(function* () {
          yield* withBackend((yield* Effect.promise(openatBackend))!);
          yield* withoutProc;
          const root = yield* tempDir;
          const { sub, outside, file } = plantInsideAndOutside(root);
          const shared = new Int32Array(new SharedArrayBuffer(8));
          const worker = new NodeWorkerThreads.Worker(
            `
            const fs = require("node:fs");
            const { parentPort, workerData } = require("node:worker_threads");
            const { sub, outside, shared } = workerData;
            const arr = new Int32Array(shared);
            let isLink = false;
            while (Atomics.load(arr, 0) === 0) {
              if (!isLink) {
                fs.renameSync(sub, sub + "-orig");
                fs.symlinkSync(outside, sub);
              } else {
                fs.unlinkSync(sub);
                fs.renameSync(sub + "-orig", sub);
              }
              isLink = !isLink;
              if (Atomics.add(arr, 1, 1) === 4) parentPort.postMessage("ready");
            }
            if (isLink) {
              fs.unlinkSync(sub);
              fs.renameSync(sub + "-orig", sub);
            }
          `,
            { eval: true, workerData: { sub, outside, shared: shared.buffer } },
          );
          const ready = new Promise<void>((resolve, reject) => {
            worker.once("message", () => resolve());
            worker.once("error", reject);
          });
          yield* Effect.ensuring(
            Effect.promise(async () => {
              await ready;
              let canaryLeaks = 0;
              for (let i = 0; i < 1000; i += 1) {
                const read = await readContainedFile(file, {
                  allowedRoots: [{ kind: "agent", path: root }],
                });
                if (
                  read._tag === "ok" &&
                  Buffer.from(read.bytes).toString("utf8") !== "safe-inside"
                ) {
                  canaryLeaks += 1;
                }
                const opened = await openCanonicalFile(file);
                if (opened && (await readAll(opened.handle)) !== "safe-inside") canaryLeaks += 1;
              }
              assert.strictEqual(canaryLeaks, 0);
              assert.isAbove(Atomics.load(shared, 1), 0);
            }),
            Effect.promise(async () => {
              Atomics.store(shared, 0, 1);
              await new Promise<void>((resolve, reject) => {
                worker.on("exit", (code) =>
                  code === 0 ? resolve() : reject(new Error(`race worker exited ${code}`)),
                );
                worker.on("error", reject);
              });
            }),
          );
        }).pipe(Effect.scoped),
    );
  },
);

it.effect("refuses where no backend starts on Linux or a Mac; only Windows checks by path", () =>
  Effect.gen(function* () {
    const broken = (): DescriptorBackend => ({
      openChild: () => Promise.reject(Object.assign(new Error("ENOENT"), { code: "ENOENT" })),
      descriptorPath: async () => null,
      walkFlags: NodeFS.constants.O_RDONLY,
    });
    for (const platform of ["linux", "darwin", "freebsd"]) {
      const chosen = yield* Effect.promise(() => selectBackendFrom([broken], platform));
      assert.isString(chosen?.unavailable, platform);
    }
    assert.isNull(yield* Effect.promise(() => selectBackendFrom([broken], "win32")));
  }),
);

describe.skipIf(!onLinux || !symlinksSupported)("a Linux host without /proc/self/fd", () => {
  it.effect(
    "refuses a media file rather than checking it by path, which a folder swapped out and back wins",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const { sub, outside, file } = plantInsideAndOutside(root);
        const swap = swappableFolder(sub, outside);
        // `openMediaFile`'s path checks were: lstat, open, realpath, lstat. A link at the first
        // lstat and the open, the real folder at the realpath, and a link again at the last lstat
        // pass every one of them while the descriptor is open on the outside file.
        const open = NodeFS.promises.open.bind(NodeFS.promises);
        const lstat = NodeFS.promises.lstat.bind(NodeFS.promises);
        yield* Effect.acquireRelease(
          Effect.sync(() => {
            const spies = [
              vi.spyOn(NodeFS.promises, "open").mockImplementation((async (
                target: NodeFS.PathLike,
                flags?: string | number,
              ) => {
                // No working /proc/self/fd: nothing opens through it.
                if (String(target).startsWith("/proc/"))
                  throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
                if (String(target) !== file) return open(target, flags);
                const opened = await open(target, flags);
                swap.toReal();
                return opened;
              }) as typeof NodeFS.promises.open),
              vi.spyOn(NodeFS.promises, "lstat").mockImplementation((async (
                target: NodeFS.PathLike,
                options?: NodeFS.StatOptions,
              ) => {
                if (String(target) === file) swap.toLink();
                return lstat(target, options);
              }) as typeof NodeFS.promises.lstat),
            ];
            NodeModule.syncBuiltinESMExports();
            useDescriptorBackend(undefined);
            return spies;
          }),
          (spies) =>
            Effect.sync(() => {
              for (const spy of spies) spy.mockRestore();
              NodeModule.syncBuiltinESMExports();
              swap.toReal();
              useDescriptorBackend(undefined);
            }),
        );
        const read = yield* openMediaFile(file).pipe(
          Effect.flatMap((opened) =>
            opened === null
              ? Effect.succeed(null)
              : Effect.promise(() => opened.handle.readFile({ encoding: "utf8" })),
          ),
          Effect.scoped,
        );
        swap.toReal();
        assert.isNull(read);
        assert.isString((yield* Effect.promise(descriptorBackend))?.unavailable);
      }).pipe(Effect.scoped),
  );
});
