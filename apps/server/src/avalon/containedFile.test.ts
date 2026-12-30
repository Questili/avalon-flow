// oxlint-disable effecttsgo/node-builtin-import -- tests plant symlinks and inject swaps at the open boundary.
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeWorkerThreads from "node:worker_threads";

import * as HostProcess from "@t3tools/shared/HostProcess";
import { symlinksSupported } from "@t3tools/shared/testing/symlinks";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { vi } from "vite-plus/test";

import { readContained, readContainedFile } from "./containedFile.ts";
import { aroundChildOpen, descriptorPath, useDescriptorBackend } from "./openBeneath.ts";

const tempDir = Effect.acquireRelease(
  Effect.sync(() => NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "avalon-contained-"))),
  (root) => Effect.sync(() => NodeFS.rmSync(root, { recursive: true, force: true })),
);

/** Runs `then` each time Node's `fs.promises.realpath` has resolved `target`. */
const afterRealPathOf = (target: string, then: () => Promise<void>) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const fsp = NodeModule.createRequire(import.meta.url)("node:fs/promises") as {
        realpath: (path: NodeFS.PathLike) => Promise<string>;
      };
      const original = fsp.realpath;
      fsp.realpath = async (path) => {
        const resolved = await original(path);
        if (String(path) === target) await then();
        return resolved;
      };
      NodeModule.syncBuiltinESMExports();
      return { fsp, original };
    }),
    ({ fsp, original }) =>
      Effect.sync(() => {
        fsp.realpath = original;
        NodeModule.syncBuiltinESMExports();
      }),
  );

describe("readContainedFile", () => {
  it.effect("reads a hard-linked file however the kernel names it", () =>
    Effect.gen(function* () {
      const root = NodeFS.realpathSync(yield* tempDir);
      const inside = NodePath.join(root, "inside");
      const outside = NodePath.join(root, "outside");
      NodeFS.mkdirSync(inside);
      NodeFS.mkdirSync(outside);
      // macOS may name a hard-linked file by its other link when that link was looked up after the
      // root was resolved and before its folder was opened: another process can do so at any time.
      let lookUpOther: (() => Promise<void>) | undefined;
      yield* afterRealPathOf(inside, () => lookUpOther?.() ?? Promise.resolve());
      const refused: Array<string> = [];
      for (let i = 0; i < 500; i += 1) {
        const original = NodePath.join(outside, `shared-${i}.txt`);
        const linked = NodePath.join(inside, `linked-${i}.txt`);
        NodeFS.writeFileSync(original, `shared-${i}`);
        NodeFS.linkSync(original, linked);
        lookUpOther = async () => {
          const other = await NodeFS.promises.open(original, "r");
          await descriptorPath(other);
          await other.close();
        };
        const read = yield* Effect.promise(() =>
          readContainedFile(linked, {
            allowedRoots: [{ kind: "server", path: inside }],
            singleLink: false,
          }),
        );
        if (read._tag !== "ok") refused.push(`${i}:${read.code}`);
        else assert.strictEqual(new TextDecoder().decode(read.bytes), `shared-${i}`);
      }
      assert.deepStrictEqual(refused, []);
    }).pipe(Effect.scoped),
  );

  it.effect.skipIf(!symlinksSupported)(
    "refuses symlinked files, symlinked parent folders, traversal, denied roots, and hard links while allowing normal nested files",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const allowed = NodePath.join(root, "allowed");
        const outside = NodePath.join(root, "outside");
        const denied = NodePath.join(allowed, "state");
        NodeFS.mkdirSync(NodePath.join(allowed, "nested", "deep"), { recursive: true });
        NodeFS.mkdirSync(outside, { recursive: true });
        NodeFS.mkdirSync(denied, { recursive: true });

        const outsideSecret = NodePath.join(outside, "secret.json");
        NodeFS.writeFileSync(outsideSecret, '{"secret":"outside"}');
        const deniedSecret = NodePath.join(denied, "settings.json");
        NodeFS.writeFileSync(deniedSecret, '{"secret":"state"}');
        const normalFile = NodePath.join(allowed, "nested", "deep", "report.json");
        NodeFS.writeFileSync(normalFile, '{"ok":true}');

        // (a) symlinked final file -> refused
        const fileLink = NodePath.join(allowed, "link.json");
        NodeFS.symlinkSync(outsideSecret, fileLink);
        assert.deepStrictEqual(
          yield* Effect.promise(() =>
            readContainedFile(fileLink, { allowedRoots: [{ kind: "agent", path: allowed }] }),
          ),
          { _tag: "refused", code: "symlink" },
        );

        // (b) symlinked parent folder -> refused
        const dirLink = NodePath.join(allowed, "out-link");
        NodeFS.symlinkSync(outside, dirLink);
        assert.deepStrictEqual(
          yield* Effect.promise(() =>
            readContainedFile(NodePath.join(dirLink, "secret.json"), {
              allowedRoots: [{ kind: "agent", path: allowed }],
            }),
          ),
          { _tag: "refused", code: "symlink" },
        );

        // (c) `..` traversal -> refused
        assert.deepStrictEqual(
          yield* Effect.promise(() =>
            readContainedFile(`${allowed}/../outside/secret.json`, {
              allowedRoots: [{ kind: "agent", path: allowed }],
            }),
          ),
          { _tag: "refused", code: "traversal" },
        );
        assert.deepStrictEqual(
          yield* Effect.promise(() =>
            readContainedFile(`${allowed}/nested/../nested/deep/report.json`, {
              allowedRoots: [{ kind: "agent", path: allowed }],
            }),
          ),
          { _tag: "refused", code: "traversal" },
        );

        // Outside root directly -> refused
        assert.deepStrictEqual(
          yield* Effect.promise(() =>
            readContainedFile(outsideSecret, { allowedRoots: [{ kind: "agent", path: allowed }] }),
          ),
          { _tag: "refused", code: "outside_root" },
        );

        // Denied root nested inside allowed root -> refused
        assert.deepStrictEqual(
          yield* Effect.promise(() =>
            readContainedFile(deniedSecret, {
              allowedRoots: [{ kind: "agent", path: allowed }],
              deniedRoots: [denied],
            }),
          ),
          { _tag: "refused", code: "outside_root" },
        );

        // Hard link -> refused
        const hardLink = NodePath.join(allowed, "hard.json");
        NodeFS.linkSync(outsideSecret, hardLink);
        assert.deepStrictEqual(
          yield* Effect.promise(() =>
            readContainedFile(hardLink, { allowedRoots: [{ kind: "agent", path: allowed }] }),
          ),
          { _tag: "refused", code: "hard_link" },
        );

        // (d) normal file inside allowed folder -> works
        const ok = yield* Effect.promise(() =>
          readContainedFile(normalFile, {
            allowedRoots: [{ kind: "agent", path: allowed }],
            deniedRoots: [denied],
          }),
        );
        assert.strictEqual(ok._tag, "ok");
        if (ok._tag === "ok") {
          assert.strictEqual(Buffer.from(ok.bytes).toString("utf8"), '{"ok":true}');
          assert.strictEqual(ok.realPath, NodeFS.realpathSync(normalFile));
        }

        // Size cap -> refused
        assert.deepStrictEqual(
          yield* Effect.promise(() =>
            readContainedFile(normalFile, {
              allowedRoots: [{ kind: "agent", path: allowed }],
              maxBytes: 4,
            }),
          ),
          { _tag: "refused", code: "too_large" },
        );

        // S3: empty allowedRoots is an explicit error, never an anchor at `/`.
        for (const badRoots of [
          [],
          [
            { kind: "agent" as const, path: "" },
            { kind: "server" as const, path: "   " },
          ],
        ]) {
          const err = yield* Effect.promise(() =>
            readContainedFile(normalFile, { allowedRoots: badRoots }).then(
              () => null,
              (cause: unknown) => cause,
            ),
          );
          assert.instanceOf(err, RangeError);
        }
      }).pipe(Effect.scoped),
  );

  it.effect.skipIf(!symlinksSupported)(
    "applies deniedRoots only within the matched allowed root so specific allowed subdirs work while secrets stay refused",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const fakeTmp = NodePath.join(root, "tmp");
        const stateDir = NodePath.join(fakeTmp, "userdata");
        const browserArtifacts = NodePath.join(stateDir, "browser-artifacts");
        const secretsDir = NodePath.join(stateDir, "secrets");
        const avalonDir = NodePath.join(stateDir, STORED_ID.folder);
        const ownLead = NodePath.join(avalonDir, "org-1", "memory-read-lead");
        const otherLead = NodePath.join(avalonDir, "org-1", "memory-read-other");
        const dbPath = NodePath.join(stateDir, "statev2.sqlite");
        NodeFS.mkdirSync(browserArtifacts, { recursive: true });
        NodeFS.mkdirSync(secretsDir, { recursive: true });
        NodeFS.mkdirSync(ownLead, { recursive: true });
        NodeFS.mkdirSync(otherLead, { recursive: true });

        const shot = NodePath.join(browserArtifacts, "shot.png");
        const ownDoc = NodePath.join(ownLead, "report.pdf");
        const otherDoc = NodePath.join(otherLead, "private.pdf");
        const keyFile = NodePath.join(secretsDir, "signing.key");
        NodeFS.writeFileSync(shot, "png-ok");
        NodeFS.writeFileSync(ownDoc, "own-ok");
        NodeFS.writeFileSync(otherDoc, "other-secret");
        NodeFS.writeFileSync(keyFile, "key-secret");
        NodeFS.writeFileSync(dbPath, "sqlite-secret");

        const allowedRoots = [
          { kind: "server" as const, path: browserArtifacts },
          { kind: "agent" as const, path: ownLead, trustedParent: NodePath.dirname(ownLead) },
          { kind: "server" as const, path: fakeTmp },
        ];
        const deniedRoots = [secretsDir, dbPath, avalonDir];

        // Allowed subfolders nested inside a wider denied ancestor succeed.
        const okShot = yield* Effect.promise(() =>
          readContainedFile(shot, { allowedRoots, deniedRoots }),
        );
        assert.strictEqual(okShot._tag, "ok");
        const okOwn = yield* Effect.promise(() =>
          readContainedFile(ownDoc, { allowedRoots, deniedRoots }),
        );
        assert.strictEqual(okOwn._tag, "ok");

        // Secrets, DB, and other agents' folders stay refused even when nested under `fakeTmp`.
        for (const blocked of [keyFile, dbPath, otherDoc]) {
          assert.deepStrictEqual(
            yield* Effect.promise(() => readContainedFile(blocked, { allowedRoots, deniedRoots })),
            { _tag: "refused", code: "outside_root" },
          );
        }

        // A denied subdir strictly inside the matched allowed root is still refused.
        const innerDenied = NodePath.join(ownLead, "private");
        NodeFS.mkdirSync(innerDenied, { recursive: true });
        const innerSecret = NodePath.join(innerDenied, "note.txt");
        NodeFS.writeFileSync(innerSecret, "denied-inside-allowed");
        assert.deepStrictEqual(
          yield* Effect.promise(() =>
            readContainedFile(innerSecret, {
              allowedRoots: [
                { kind: "agent", path: ownLead, trustedParent: NodePath.dirname(ownLead) },
              ],
              deniedRoots: [innerDenied],
            }),
          ),
          { _tag: "refused", code: "outside_root" },
        );
      }).pipe(Effect.scoped),
  );

  it.effect.skipIf(!symlinksSupported)(
    "refuses a parent directory swapped to a symlink between directory open and file open",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const allowed = NodePath.join(root, "allowed");
        const sub = NodePath.join(allowed, "sub");
        const outside = NodePath.join(root, "outside");
        NodeFS.mkdirSync(sub, { recursive: true });
        NodeFS.mkdirSync(outside, { recursive: true });
        NodeFS.writeFileSync(NodePath.join(sub, "data.txt"), "safe-inside");
        NodeFS.writeFileSync(NodePath.join(outside, "data.txt"), "leaked-outside");
        const subStat = NodeFS.lstatSync(sub, { bigint: true });

        let swapped = false;
        const realOpen = NodeFS.promises.open.bind(NodeFS.promises);
        using _open = vi
          .spyOn(NodeFS.promises, "open")
          .mockImplementation(async (target: NodeFS.PathLike, flags?: string | number) => {
            const handle = await realOpen(target, flags);
            if (!swapped) {
              const info = await handle.stat({ bigint: true });
              if (info.dev === subStat.dev && info.ino === subStat.ino) {
                swapped = true;
                NodeFS.renameSync(sub, `${sub}-old`);
                NodeFS.symlinkSync(outside, sub);
              }
            }
            return handle;
          });

        const result = yield* Effect.promise(() =>
          readContainedFile(NodePath.join(sub, "data.txt"), {
            allowedRoots: [{ kind: "agent", path: allowed }],
          }),
        );
        assert.isTrue(swapped);
        assert.strictEqual(result._tag, "refused");
        if (result._tag === "refused") {
          assert.include(["changed", "symlink"], result.code);
        }
      }).pipe(Effect.scoped),
  );

  it.effect.skipIf(!symlinksSupported)(
    "refuses a swap-then-restore race via post-read device/inode verification",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const allowed = NodePath.join(root, "allowed");
        const sub = NodePath.join(allowed, "sub");
        const outside = NodePath.join(root, "outside");
        NodeFS.mkdirSync(sub, { recursive: true });
        NodeFS.mkdirSync(outside, { recursive: true });
        const insideFile = NodePath.join(sub, "data.txt");
        NodeFS.writeFileSync(insideFile, "safe-inside");
        NodeFS.writeFileSync(NodePath.join(outside, "data.txt"), "leaked-outside");
        const realFile = NodeFS.realpathSync(insideFile);

        let swapped = false;
        let restored = false;
        const realOpen = NodeFS.promises.open.bind(NodeFS.promises);
        const realRealpath = NodeFS.promises.realpath.bind(NodeFS.promises);
        const swapOut = () => {
          if (swapped) return;
          swapped = true;
          NodeFS.renameSync(sub, `${sub}-orig`);
          NodeFS.symlinkSync(outside, sub);
        };
        // With a descriptor backend the file is opened beneath its folder's descriptor; without
        // one, by its path.
        yield* Effect.acquireRelease(
          Effect.promise(() =>
            aroundChildOpen("data.txt", (open) => {
              swapOut();
              return open();
            }),
          ),
          () => Effect.sync(() => useDescriptorBackend(undefined)),
        );
        using _open = vi
          .spyOn(NodeFS.promises, "open")
          .mockImplementation(async (target: NodeFS.PathLike, flags?: string | number) => {
            if (String(target) === realFile) swapOut();
            return realOpen(target, flags);
          });
        using _realpath = vi
          .spyOn(NodeFS.promises, "realpath")
          .mockImplementation(async (target: NodeFS.PathLike) => {
            if (swapped && !restored && String(target) === realFile) {
              restored = true;
              NodeFS.unlinkSync(sub);
              NodeFS.renameSync(`${sub}-orig`, sub);
            }
            return realRealpath(target);
          });

        const result = yield* Effect.promise(() =>
          readContainedFile(insideFile, { allowedRoots: [{ kind: "agent", path: allowed }] }),
        );
        assert.isTrue(swapped);
        assert.isTrue(restored);
        // With a descriptor backend the open targets the pinned directory fd so the read stays on
        // the original inside file; without one, swap->read->restore is caught by post-read lstat.
        if (result._tag === "ok") {
          assert.strictEqual(Buffer.from(result.bytes).toString("utf8"), "safe-inside");
        } else {
          assert.deepStrictEqual(result, { _tag: "refused", code: "changed" });
        }
      }).pipe(Effect.scoped),
  );

  it.effect.skipIf(!symlinksSupported)(
    "never returns an outside canary during a real concurrent parent-directory swap race",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const allowed = NodePath.join(root, "allowed");
        const sub = NodePath.join(allowed, "sub");
        const subAlt = NodePath.join(allowed, "sub-orig");
        const outside = NodePath.join(root, "outside");
        NodeFS.mkdirSync(sub, { recursive: true });
        NodeFS.mkdirSync(outside, { recursive: true });
        NodeFS.writeFileSync(NodePath.join(sub, "data.txt"), "safe-inside");
        NodeFS.writeFileSync(NodePath.join(outside, "data.txt"), "CANARY-OUTSIDE-SECRET");

        const shared = new Int32Array(new SharedArrayBuffer(8));
        const workerCode = `
          const fs = require("node:fs");
          const { parentPort, workerData } = require("node:worker_threads");
          const { sub, subAlt, outside, shared } = workerData;
          const arr = new Int32Array(shared);
          let isLink = false;
          let signalled = false;
          while (Atomics.load(arr, 0) === 0) {
            if (!isLink) {
              fs.renameSync(sub, subAlt);
              fs.symlinkSync(outside, sub);
              isLink = true;
            } else {
              fs.unlinkSync(sub);
              fs.renameSync(subAlt, sub);
              isLink = false;
            }
            const swaps = Atomics.add(arr, 1, 1) + 1;
            if (!signalled && swaps >= 5) {
              signalled = true;
              parentPort.postMessage("ready");
            }
          }
          if (isLink) {
            fs.unlinkSync(sub);
            fs.renameSync(subAlt, sub);
          }
        `;
        const worker = new NodeWorkerThreads.Worker(workerCode, {
          eval: true,
          workerData: { sub, subAlt, outside, shared: shared.buffer },
        });
        const ready = new Promise<void>((resolve, reject) => {
          worker.once("message", () => resolve());
          worker.once("error", reject);
        });
        yield* Effect.ensuring(
          Effect.promise(async () => {
            await ready;
            const target = NodePath.join(sub, "data.txt");
            let canaryLeaks = 0;
            for (let i = 0; i < 1000; i += 1) {
              const res = await readContainedFile(target, {
                allowedRoots: [{ kind: "agent", path: allowed }],
              });
              if (res._tag === "ok") {
                const text = Buffer.from(res.bytes).toString("utf8");
                if (text !== "safe-inside") canaryLeaks += 1;
              }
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

  it.effect.skipIf(!symlinksSupported)(
    "refuses an agent root replaced by a symlink (with or without trustedParent) while allowing a symlinked server root",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const serverParent = NodePath.join(root, "scratch-parent");
        const outsideHome = NodePath.join(root, "outside-home");
        const realServerTarget = NodePath.join(root, "private-tmp");
        const serverRootLink = NodePath.join(root, "tmp-link");
        NodeFS.mkdirSync(serverParent, { recursive: true });
        NodeFS.mkdirSync(outsideHome, { recursive: true });
        NodeFS.mkdirSync(realServerTarget, { recursive: true });
        NodeFS.writeFileSync(NodePath.join(outsideHome, "creds.json"), '{"secret":"cloud"}');
        NodeFS.writeFileSync(NodePath.join(realServerTarget, "ok.json"), '{"ok":"server-link"}');

        // Simulate macOS `/tmp -> /private/tmp`: a server-owned root symlink is followed safely.
        NodeFS.symlinkSync(realServerTarget, serverRootLink);
        const serverOk = yield* Effect.promise(() =>
          readContainedFile(NodePath.join(serverRootLink, "ok.json"), {
            allowedRoots: [{ kind: "server", path: serverRootLink }],
          }),
        );
        assert.strictEqual(serverOk._tag, "ok");
        if (serverOk._tag === "ok") {
          assert.strictEqual(Buffer.from(serverOk.bytes).toString("utf8"), '{"ok":"server-link"}');
        }

        // An agent root replaced by a symlink is refused both with and without trustedParent.
        const swappedTask = NodePath.join(serverParent, "own-task");
        NodeFS.symlinkSync(outsideHome, swappedTask);
        assert.deepStrictEqual(
          yield* Effect.promise(() =>
            readContainedFile(NodePath.join(swappedTask, "creds.json"), {
              allowedRoots: [{ kind: "agent", path: swappedTask, trustedParent: serverParent }],
            }),
          ),
          { _tag: "refused", code: "symlink" },
        );
        assert.deepStrictEqual(
          yield* Effect.promise(() =>
            readContainedFile(NodePath.join(swappedTask, "creds.json"), {
              allowedRoots: [{ kind: "agent", path: swappedTask }],
            }),
          ),
          { _tag: "refused", code: "symlink" },
        );

        // An intermediate folder between trustedParent and the agent root replaced by a symlink is also refused.
        const repoLink = NodePath.join(serverParent, "repo-link");
        NodeFS.symlinkSync(outsideHome, repoLink);
        const nestedTarget = NodePath.join(outsideHome, "wt");
        NodeFS.mkdirSync(nestedTarget, { recursive: true });
        NodeFS.writeFileSync(NodePath.join(nestedTarget, "creds.json"), '{"secret":"nested"}');
        assert.deepStrictEqual(
          yield* Effect.promise(() =>
            readContainedFile(NodePath.join(repoLink, "wt", "creds.json"), {
              allowedRoots: [
                {
                  kind: "agent",
                  path: NodePath.join(repoLink, "wt"),
                  trustedParent: serverParent,
                },
              ],
            }),
          ),
          { _tag: "refused", code: "symlink" },
        );
      }).pipe(Effect.scoped),
  );

  it.effect.skipIf(!symlinksSupported)(
    "never returns an outside canary when an agent root itself is swapped for a symlink in a concurrent race",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const parent = NodePath.join(root, "scratch-parent");
        const taskRoot = NodePath.join(parent, "own-task");
        const taskAlt = NodePath.join(parent, "own-task-orig");
        const outside = NodePath.join(root, "outside-home");
        NodeFS.mkdirSync(taskRoot, { recursive: true });
        NodeFS.mkdirSync(outside, { recursive: true });
        NodeFS.writeFileSync(NodePath.join(taskRoot, "data.json"), '{"ok":"safe-inside"}');
        NodeFS.writeFileSync(NodePath.join(outside, "data.json"), '{"secret":"CANARY-HOME"}');

        const shared = new Int32Array(new SharedArrayBuffer(8));
        const workerCode = `
          const fs = require("node:fs");
          const { parentPort, workerData } = require("node:worker_threads");
          const { taskRoot, taskAlt, outside, shared } = workerData;
          const arr = new Int32Array(shared);
          let isLink = false;
          let signalled = false;
          while (Atomics.load(arr, 0) === 0) {
            if (!isLink) {
              fs.renameSync(taskRoot, taskAlt);
              fs.symlinkSync(outside, taskRoot);
              isLink = true;
            } else {
              fs.unlinkSync(taskRoot);
              fs.renameSync(taskAlt, taskRoot);
              isLink = false;
            }
            const swaps = Atomics.add(arr, 1, 1) + 1;
            if (!signalled && swaps >= 5) {
              signalled = true;
              parentPort.postMessage("ready");
            }
          }
          if (isLink) {
            fs.unlinkSync(taskRoot);
            fs.renameSync(taskAlt, taskRoot);
          }
        `;
        const worker = new NodeWorkerThreads.Worker(workerCode, {
          eval: true,
          workerData: { taskRoot, taskAlt, outside, shared: shared.buffer },
        });
        const ready = new Promise<void>((resolve, reject) => {
          worker.once("message", () => resolve());
          worker.once("error", reject);
        });
        yield* Effect.ensuring(
          Effect.promise(async () => {
            await ready;
            const target = NodePath.join(taskRoot, "data.json");
            let canaryLeaks = 0;
            for (let i = 0; i < 1000; i += 1) {
              const allowedRoots =
                i % 2 === 0
                  ? [{ kind: "agent" as const, path: taskRoot, trustedParent: parent }]
                  : [{ kind: "agent" as const, path: taskRoot }];
              const res = await readContainedFile(target, { allowedRoots });
              if (res._tag === "ok") {
                const text = Buffer.from(res.bytes).toString("utf8");
                if (text !== '{"ok":"safe-inside"}') canaryLeaks += 1;
              }
            }
            assert.strictEqual(canaryLeaks, 0);
            assert.isAbove(Atomics.load(shared, 1), 0);
          }),
          Effect.promise(async () => {
            Atomics.store(shared, 0, 1);
            await new Promise<void>((resolve, reject) => {
              worker.on("exit", (code) =>
                code === 0 ? resolve() : reject(new Error(`root race worker exited ${code}`)),
              );
              worker.on("error", reject);
            });
          }),
        );
      }).pipe(Effect.scoped),
  );

  it.effect(
    "refuses a hard link under an agent root, even when the caller allows them, only while the agent sandbox is on",
    () =>
      Effect.gen(function* () {
        const root = NodeFS.realpathSync(yield* tempDir);
        const agentRoot = NodePath.join(root, "agent");
        const serverRoot = NodePath.join(root, "server");
        NodeFS.mkdirSync(agentRoot);
        NodeFS.mkdirSync(serverRoot);
        const outsideSecret = NodePath.join(root, "secret.txt");
        NodeFS.writeFileSync(outsideSecret, "CANARY-OUTSIDE");
        NodeFS.linkSync(outsideSecret, NodePath.join(agentRoot, "linked.txt"));
        NodeFS.linkSync(outsideSecret, NodePath.join(serverRoot, "linked.txt"));
        // The switch comes from the provided host environment, never this process's own.
        const read = (fence: "on" | "off") =>
          Effect.gen(function* () {
            yield* Effect.acquireRelease(
              Effect.sync(() => vi.stubEnv("AVALON_AGENT_FENCE", fence === "on" ? "off" : "on")),
              () => Effect.sync(() => vi.unstubAllEnvs()),
            );
            return yield* Effect.all({
              agent: readContained(NodePath.join(agentRoot, "linked.txt"), {
                allowedRoots: [{ kind: "agent", path: agentRoot, trustedParent: root }],
                singleLink: false,
              }),
              server: readContained(NodePath.join(serverRoot, "linked.txt"), {
                allowedRoots: [{ kind: "server", path: serverRoot }],
                singleLink: false,
              }),
            }).pipe(Effect.provideService(HostProcess.Environment, { AVALON_AGENT_FENCE: fence }));
          }).pipe(Effect.scoped);

        const on = yield* read("on");
        assert.deepStrictEqual(on.agent, { _tag: "refused", code: "hard_link" });
        assert.strictEqual(on.server._tag, "ok");
        const off = yield* read("off");
        assert.strictEqual(off.agent._tag, "ok");
        assert.strictEqual(off.server._tag, "ok");
      }).pipe(Effect.scoped),
  );
});
